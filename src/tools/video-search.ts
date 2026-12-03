import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { findInstalledFile } from '../core/installed-file.js';
import { transcript } from '../core/schema/transcript.js';
import { valid } from '../core/tools/assets.js';
import { ToolFailure, type ToolRun } from '../core/tools/contract.js';
import { probeMedia, runMedia } from './ffmpeg.js';
import { numberValue } from './inputs.js';
import { round3 } from './measure.js';
import { type ShotList, detectCuts, shotList, shotsFromCuts } from './scene-detect.js';
import { type UvPython, runHelper, uvArgs, uvMissing } from './helper.js';

/**
 * The pinned Python packages of the frame scorer: ONNX Runtime and the CLIP tokenizer, and the
 * Hugging Face client that fetches the pinned model once.
 */
export const FRAME_SEARCH_PYTHON: UvPython = {
  python: '3.12',
  packages: [
    'onnxruntime==1.23.2',
    'tokenizers==0.22.1',
    'numpy==2.3.5',
    'pillow==12.0.0',
    'huggingface_hub==0.36.0',
  ],
};

/**
 * The CLIP similarity under which a frame is not a hit: unrelated frames score about 0.15 to
 * 0.22, a frame that shows the query about 0.25 to 0.35.
 */
export const FRAME_MIN_SCORE = 0.22;

/**
 * The longest a frame stands for: a shot longer than this is sampled every this many seconds.
 */
const FRAME_STEP_S = 4;

/**
 * Words a transcript search skips: they match almost every line.
 */
const STOP_WORDS = new Set(
  'a an and are as at be but by for from has have he her his i in is it its of on or our she that the their them they this to was we were with you your'.split(
    ' ',
  ),
);

/**
 * The lowercase words of a text, without punctuation and stop words.
 */
export function searchTerms(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .split(/\s+/)
    .map((word) => word.replace(/^'+|'+$/g, ''))
    .filter((word) => word !== '' && !STOP_WORDS.has(word));
}

/**
 * One hit of a search: the stretch of the video, the score (0 to 1), what matched (`speech`: the
 * transcript; `picture`: the frame content) and the matching text or frame time.
 */
export interface SearchHit {
  start: number;
  end: number;
  score: number;
  by: 'speech' | 'picture';
  match: string;
}

/**
 * The transcript hits of a query: each segment that holds at least one query term, scored by the
 * share of the query terms it holds (the whole phrase scores 1).
 */
export function transcriptHits(text: z.infer<typeof transcript>, query: string): SearchHit[] {
  const terms = [...new Set(searchTerms(query))];
  if (terms.length === 0) return [];
  const phrase = query.toLowerCase().trim();
  return text.segments.flatMap((segment) => {
    const words = new Set(searchTerms(segment.text));
    const found = terms.filter((term) => words.has(term)).length;
    if (found === 0) return [];
    const score = segment.text.toLowerCase().includes(phrase) ? 1 : found / terms.length;
    return [
      {
        start: segment.start,
        end: segment.end,
        score: round3(score),
        by: 'speech' as const,
        match: segment.text.trim(),
      },
    ];
  });
}

/**
 * The frames a picture search scores: the middle of each shot, and every 4 s through a long
 * shot, each standing for its stretch of the shot.
 */
export function searchFrames(
  shots: ShotList['shots'],
): { t: number; start: number; end: number }[] {
  return shots.flatMap((item) => {
    const length = item.end - item.start;
    const count = Math.max(1, Math.ceil(length / FRAME_STEP_S));
    return Array.from({ length: count }, (_, index) => {
      const start = item.start + (length * index) / count;
      const end = item.start + (length * (index + 1)) / count;
      return { t: round3((start + end) / 2), start: round3(start), end: round3(end) };
    });
  });
}

/**
 * One request to the frame scorer.
 */
export interface FrameSearchRequest {
  /**
   * The JSON array of {t, file} of the frames to score.
   */
  frames: string;
  /**
   * The text query.
   */
  query: string;
  /**
   * The scores JSON to write.
   */
  out: string;
}

/**
 * Runs the frame scorer: it writes {model, scores[{t, score}]} to `request.out`, or throws. The
 * shipped runner starts `python/frame_search.py` through uv; the test bundle passes a fake one.
 */
export type FrameSearchRunner = (request: FrameSearchRequest) => Promise<void>;

/**
 * The shipped frame scorer: CLIP ViT-B/32 (quantized ONNX) through uv.
 */
export const uvFrameSearch: FrameSearchRunner = ({ frames, query, out }) =>
  runHelper(
    'uv',
    uvArgs(
      FRAME_SEARCH_PYTHON,
      findInstalledFile(import.meta.url, join('python', 'frame_search.py')),
      ['--frames', frames, '--query', query, '--out', out],
    ),
    {
      missing: () => uvMissing('video.search runs CLIP (ONNX Runtime) through uv'),
      failed: (code, last) =>
        new ToolFailure(
          `the frame search failed (exit ${String(code)}): ${last}`,
          'the lines above on stderr show the full error; the first run needs the network to fetch the model',
        ),
    },
  );

const scores = z.object({
  model: z.string(),
  scores: z.array(z.object({ t: z.number(), score: z.number() })),
});

/**
 * Makes the `video.search` tool around a frame scorer. It searches one video for a text query in
 * two ways and writes the hits, best first (JSON: `{query, source, searched, hits[{start, end,
 * score, by, match}]}`): what is said, in a transcript of the video (`--transcript`; words of the
 * query in a segment), and what is shown, by the similarity of a frame per shot (and every 4 s
 * in a long shot) to the query in CLIP's picture and text space. It finds things and scenes CLIP
 * knows from the web (a rocket, a crowd, a beach at sunset); not names of people, small text on
 * screen or anything only the sound shows.
 */
export function makeVideoSearch(runner: FrameSearchRunner): ToolRun {
  return async (input) => {
    const source = input.assets['source'];
    if (source === undefined) throw new Error('the source input is required');
    const query = String(input.values['query']).trim();
    if (query === '') throw new ToolFailure('--query is empty', 'pass what to look for');
    const limit = numberValue(input, 'limit');
    const info = await probeMedia(source.file);
    if (info.video === undefined) {
      throw new ToolFailure('the source has no video stream', 'pass a video asset as --source');
    }
    const hits: SearchHit[] = [];
    const searched: Record<string, unknown> = {};

    const text = input.assets['transcript'];
    if (text !== undefined) {
      const parsed = valid(transcript, 'transcript', JSON.parse(readFileSync(text.file, 'utf8')));
      hits.push(...transcriptHits(parsed, query));
      searched['speech'] = `${parsed.segments.length} transcript segments of ${text.record.id}`;
    } else {
      searched['speech'] = 'not searched: pass --transcript <asset_id> from speech.transcribe';
    }

    const shotsAsset = input.assets['shots'];
    const shots =
      shotsAsset === undefined
        ? shotsFromCuts(await detectCuts(source.file, 0.3, 0.5), info.duration_s)
        : valid(shotList, 'shot list', JSON.parse(readFileSync(shotsAsset.file, 'utf8'))).shots;
    const frames = searchFrames(shots);
    const files = [];
    for (const [index, frame] of frames.entries()) {
      const file = join(input.outDir, `frame-${String(index).padStart(4, '0')}.png`);
      await runMedia('ffmpeg', [
        '-v',
        'error',
        '-ss',
        String(frame.t),
        '-i',
        source.file,
        '-frames:v',
        '1',
        '-vf',
        'scale=448:-2',
        '-update',
        '1',
        file,
      ]);
      files.push({ t: frame.t, file });
    }
    const list = join(input.outDir, 'frames.json');
    writeFileSync(list, JSON.stringify(files));
    const out = join(input.outDir, 'scores.json');
    await runner({ frames: list, query, out });
    const scored = valid(scores, 'frame scores', JSON.parse(readFileSync(out, 'utf8')));
    for (const [index, frame] of frames.entries()) {
      const score = scored.scores[index]?.score ?? 0;
      if (score < FRAME_MIN_SCORE) continue;
      hits.push({
        start: frame.start,
        end: frame.end,
        score: round3(score),
        by: 'picture',
        match: `frame at ${frame.t} s`,
      });
    }
    searched['picture'] =
      `${frames.length} frames of ${shots.length} shots, ${scored.model}; a hit scores at least ${FRAME_MIN_SCORE}`;

    // Speech scores are term shares and picture scores CLIP similarities: rank each kind on its own, then interleave.
    const rank = (by: SearchHit['by']) =>
      hits.filter((hit) => hit.by === by).sort((a, b) => b.score - a.score);
    const speech = rank('speech');
    const picture = rank('picture');
    const merged: SearchHit[] = [];
    for (
      let index = 0;
      merged.length < limit && index < Math.max(speech.length, picture.length);
      index++
    ) {
      const one = speech[index];
      const two = picture[index];
      if (one !== undefined) merged.push(one);
      if (two !== undefined && merged.length < limit) merged.push(two);
    }
    const file = join(input.outDir, 'search.json');
    writeFileSync(
      file,
      `${JSON.stringify({ query, source: source.record.id, searched, hits: merged }, null, 2)}\n`,
    );
    return { file, checks: [], settings: { hits: merged.length } };
  };
}

/**
 * The `video.search` tool users run.
 */
export const videoSearch: ToolRun = makeVideoSearch(uvFrameSearch);
