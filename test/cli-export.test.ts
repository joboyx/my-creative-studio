import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FAKE_TOOL_BUNDLE, cliRunner } from './cli/bundle.js';
import { makeSource } from './cli/media.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * `mycs export` on real media made here with lavfi: an edit list that video.assemble renders,
 * then the same edit as OpenTimelineIO and FCPXML. The checks read the files back with
 * OpenTimelineIO through uv when uv is on the machine (else they are not_run), and validate the
 * FCPXML against Apple's DTD when iMovie or Final Cut Pro is installed.
 */

let project: string;
let home: string;

beforeEach(() => {
  project = makeTempDir('mycs-export-');
  home = makeTempDir('mycs-home-');
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

const cli = cliRunner({
  project: () => project,
  home: () => home,
  bundle: FAKE_TOOL_BUNDLE,
  env: () => ({ MYCS_HW_VIDEO: '0' }),
});

const hasUv = spawnSync('uv', ['--version'], { stdio: 'ignore' }).status === 0;

function add(path: string, type?: string): string {
  const args = ['asset', 'add', path, '--licence', 'public-domain', '--source', 'lavfi'];
  return cli.ok(...args, ...(type === undefined ? [] : ['--type', type]))['asset_id'] as string;
}

/**
 * Starts a run with a 6 s test pattern, a still and an edit list of a title card, a crossfade
 * into the pattern and a dip into the still: 2 + 3 + 2 s with two 0.5 s overlaps, 6 s long.
 */
function editList(): { clip: string; still: string; list: string } {
  cli.ok('init');
  cli.ok('run', 'start', '--title', 'Export', '--size', 'quick');
  const clip = add(
    makeSource(
      project,
      'pattern.mp4',
      6,
      ['testsrc2=duration=6:size=1280x720:rate=30'],
      '[0:v]null[v]',
    ),
  );
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0xc02020:size=800x600'],
    ...['-frames:v', '1', join(project, 'sources', 'still.png')],
  ]);
  const still = add('sources/still.png');
  writeFileSync(
    join(project, 'sources', 'cut.json'),
    JSON.stringify({
      size: { width: 640, height: 360 },
      fps: 30,
      clips: [
        { title: 'Field notes', duration: 2 },
        { asset: clip, in: 1, out: 4, transition: { type: 'crossfade', duration: 0.5 } },
        { asset: still, duration: 2, transition: { type: 'dip', duration: 0.5 } },
      ],
    }),
  );
  return { clip, still, list: add('sources/cut.json', 'text') };
}

function names(result: Record<string, unknown>): string[] {
  return (result['checks'] as { name: string }[]).map((check) => check.name);
}

describe('mycs export', SLOW, () => {
  it('exports the latest version of a deliverable with its note as a marker, media bundled beside', () => {
    const { clip, still, list } = editList();
    const version = cli.ok('run', 'video.assemble', '--list', list, '--deliverable', 'cut-16x9')[
      'asset_id'
    ] as string;
    cli.ok(
      'note',
      'add',
      'Hold the shot longer',
      '--asset',
      version,
      '--at',
      '2.2',
      '--by',
      'user',
    );

    const result = cli.ok('export', '--deliverable', 'cut-16x9', '--bundle');

    const dir = join(project, 'work', 'export', 'cut-16x9-v1');
    expect(result).toMatchObject({
      source: { kind: 'edit', deliverable: 'cut-16x9', version: 1, asset: version, list },
      dir,
      files: { otio: join(dir, 'cut-16x9-v1.otio'), fcpxml: join(dir, 'cut-16x9-v1.fcpxml') },
      bundle: true,
      duration_s: 6,
      fps: 30,
      size: '640x360',
      clips: 3,
      transitions: 2,
      markers: 1,
      notes_skipped: 0,
      captions: 0,
    });
    expect(names(result)).toEqual(['fcpxml_dtd', 'otio_roundtrip', 'fcpxml_read']);
    // The media keep the names of their asset files; the title card is drawn there.
    expect(readdirSync(join(dir, 'media')).sort()).toEqual([
      `${clip}.mp4`,
      `${still}.png`,
      'title-1.png',
    ]);
    const otio = JSON.parse(readFileSync(join(dir, 'cut-16x9-v1.otio'), 'utf8')) as {
      tracks: { markers: { name: string; color: string; marked_range: unknown }[] };
    };
    expect(otio.tracks.markers).toEqual([
      expect.objectContaining({
        name: 'Hold the shot longer',
        color: 'RED',
        marked_range: {
          OTIO_SCHEMA: 'TimeRange.1',
          duration: { OTIO_SCHEMA: 'RationalTime.1', rate: 30, value: 1 },
          start_time: { OTIO_SCHEMA: 'RationalTime.1', rate: 30, value: 66 },
        },
      }),
    ]);
    const fcpxml = readFileSync(join(dir, 'cut-16x9-v1.fcpxml'), 'utf8');
    expect(fcpxml).toContain(`<media-rep kind="original-media" src="media/${clip}.mp4"/>`);
    expect(fcpxml).toContain('value="Hold the shot longer" completed="0"');
  });

  it('writes the captions as a caption lane and an .srt beside the files', () => {
    const { clip, list } = editList();
    writeFileSync(
      join(project, 'sources', 'cut.srt'),
      '1\n00:00:00,200 --> 00:00:01,400\nField notes\n\n2\n00:00:03,000 --> 00:00:04,500\nThe pattern\n',
    );
    const srt = add('sources/cut.srt', 'text');

    const result = cli.ok('export', '--list', list, '--captions', srt);

    const dir = join(project, 'work', 'export', 'edit-list');
    expect(result).toMatchObject({
      source: { kind: 'list', list },
      bundle: false,
      captions: 2,
      captions_from: srt,
      files: { srt: join(dir, 'edit-list.srt') },
    });
    expect(readFileSync(join(dir, 'edit-list.srt'), 'utf8')).toBe(
      '1\n00:00:00,200 --> 00:00:01,400\nField notes\n\n2\n00:00:03,000 --> 00:00:04,500\nThe pattern\n',
    );
    const fcpxml = readFileSync(join(dir, 'edit-list.fcpxml'), 'utf8');
    // Without --bundle, the files point at the project media by file URL.
    expect(fcpxml).toContain(
      `src="${pathToFileURL(join(project, 'assets', 'source', `${clip}.mp4`)).href}"`,
    );
    expect(fcpxml.match(/<caption /g)).toHaveLength(2);
  });

  it.skipIf(!hasUv)('reads both files back with OpenTimelineIO (needs uv)', () => {
    const { list } = editList();

    const result = cli.ok('export', '--list', list);

    const checks = result['checks'] as { name: string; verdict: string; evidence: string }[];
    expect(checks.find((check) => check.name === 'otio_roundtrip')).toMatchObject({
      verdict: 'pass',
    });
    expect(checks.find((check) => check.name === 'fcpxml_read')).toMatchObject({
      verdict: 'pass',
    });
  });

  it('writes only the format asked for', () => {
    const { list } = editList();

    const result = cli.ok('export', '--list', list, '--format', 'otio', '--out', 'handoff');

    expect(result).toMatchObject({
      dir: join(project, 'handoff'),
      files: { otio: join(project, 'handoff', 'edit-list.otio') },
      formats: { fcpxml: { written: false } },
    });
    expect(existsSync(join(project, 'handoff', 'edit-list.fcpxml'))).toBe(false);
    expect(names(result)).toEqual(['otio_roundtrip']);
  });

  it('fails with the deliverables of the run when no source is named', () => {
    editList();

    const result = cli.json('export');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toEqual({
      error: 'name what to export: --list <asset_id>, --deliverable <name> or --selects',
      hint: 'the run has no versions yet: pass the edit list asset with --list',
    });
  });

  it('fails on a deliverable the run does not have', () => {
    editList();

    const result = cli.json('export', '--deliverable', 'cut-9x16');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toEqual({
      error: 'the run has no deliverable cut-9x16',
      hint: 'deliverables of this run: none',
    });
  });
});
