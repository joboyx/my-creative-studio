import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { findInstalledFile } from '../../core/installed-file.js';
import { valid } from '../../core/tools/assets.js';
import { ToolFailure } from '../../core/tools/contract.js';
import { runHelper, uvArgs, uvMissing } from '../helper.js';
import { UNVERIFIED } from '../rights-log.js';
import {
  PEXELS_LICENCE,
  PIXABAY_LICENCE,
  type SoundArchive,
  type SoundKind,
  type SourceResult,
} from './archives.js';

/**
 * The Python of the sound finder. It needs no package: the script uses the standard library only.
 */
export const SOUNDS_PYTHON = { python: '3.12', packages: [] } as const;

/**
 * Runs `python/sounds.py` with `args`, which name the JSON file it writes. The shipped runner
 * starts it through uv; the test bundle passes a fake one.
 */
export type SoundsRunner = (args: readonly string[]) => Promise<void>;

/**
 * The shipped runner: the finder through uv.
 */
export const uvSounds: SoundsRunner = async (args) => {
  const script = findInstalledFile(import.meta.url, join('python', 'sounds.py'));
  await runHelper('uv', uvArgs(SOUNDS_PYTHON, script, args), {
    missing: () => uvMissing('the search for sounds, memes and music runs through uv'),
    failed: (code, last) =>
      new ToolFailure(
        `the sound finder failed (exit ${String(code)}): ${last.replace(/^(error|source down): /, '')}`,
        code === 2
          ? 'change the option the message names'
          : 'check the network connection and try again; the lines above on stderr show the full error',
      ),
  });
};

/*
 * The archive and the name of each ref prefix of the finder.
 */
const SOURCES: Record<string, { archive: SoundArchive; label: string }> = {
  dank: { archive: 'dankmachine', label: 'DankMachine' },
  green: { archive: 'soupup-greenscreen', label: 'soupup.ai green screen' },
  pack: { archive: 'soupup-sfx', label: 'soupup.ai sound effects' },
  mint: { archive: 'sfxmint', label: 'SFXMint' },
  inco: { archive: 'incompetech', label: 'Incompetech' },
};

/*
 * One pick of `sounds.py find --out`.
 */
const pick = z.object({
  ref: z.string().regex(/^(dank|green|pack|mint|inco):./),
  kind: z.enum(['sfx', 'meme', 'music']),
  title: z.string(),
  about: z.string().nullable(),
  plays: z.number().nullable(),
  seconds: z.number().nullable(),
  rights: z.enum(['cleared', 'free licence', 'credit needed', 'unverified']),
  licence: z.string().nullable(),
  credit: z.string().nullable(),
  chroma: z.string().nullable(),
  page: z.string().url(),
  file: z.string().url(),
  on_shelf: z.boolean(),
  use_when: z.string().nullable(),
  avoid_when: z.string().nullable(),
});

const findFile = z.object({ notes: z.array(z.string()), picks: z.array(pick) });

/**
 * What `sounds.py measure` finds in a file: its length, its loudness, and the seconds where the
 * sound starts and where its loudest hit is. Null for what the file does not have.
 */
export const soundFacts = z.object({
  seconds: z.number(),
  hit_s: z.number().nullable(),
  sound_from_s: z.number().nullable(),
  lufs: z.number().nullable(),
  peak_db: z.number().nullable(),
});

/*
 * The licence record of a pick, by the rights its source states.
 */
function licenceOf(item: z.infer<typeof pick>): { licence: string; licence_url?: string } {
  if (item.rights === 'unverified') return { licence: UNVERIFIED };
  if (item.rights === 'cleared') {
    return {
      licence: 'CC0-1.0',
      licence_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
    };
  }
  if (item.licence?.startsWith('Pixabay') === true) return PIXABAY_LICENCE;
  if (item.licence?.startsWith('Pexels') === true) return PEXELS_LICENCE;
  if (item.licence?.startsWith('Mixkit') === true) {
    return { licence: 'Mixkit-License', licence_url: 'https://mixkit.co/license/' };
  }
  if (item.licence === 'CC BY 4.0') {
    return { licence: item.licence, licence_url: 'https://creativecommons.org/licenses/by/4.0/' };
  }
  return { licence: item.licence ?? UNVERIFIED };
}

function toResult(item: z.infer<typeof pick>): SourceResult {
  const [prefix = ''] = item.ref.split(':', 1);
  const source = SOURCES[prefix];
  if (source === undefined) throw new Error(`the ref ${item.ref} names no source`);
  return {
    archive: source.archive,
    id: item.ref,
    kind: item.kind,
    title: item.title,
    page_url: item.page,
    download_url: item.file,
    ...(item.seconds === null ? {} : { duration_s: item.seconds }),
    ...licenceOf(item),
    attribution: item.credit ?? `"${item.title}", via ${source.label}`,
    ...(item.about === null ? {} : { about: item.about }),
    ...(item.plays === null ? {} : { plays: item.plays }),
    ...(item.chroma === null ? {} : { key_color: item.chroma }),
    ...(item.on_shelf ? { on_shelf: true } : {}),
    ...(item.use_when === null ? {} : { use_when: item.use_when }),
    ...(item.avoid_when === null ? {} : { avoid_when: item.avoid_when }),
  };
}

/**
 * What one search for sounds asks.
 */
export interface SoundRequest {
  /**
   * What happens in the moment, in plain words.
   */
  moment: string;
  /**
   * The kind to find.
   */
  kind: SoundKind;
  /**
   * What the item does there, one or more jobs with commas, the main one first.
   */
  job?: string;
  /**
   * The viewer country, or WORLD.
   */
  region: string;
  /**
   * True to keep items whose rights nobody has verified.
   */
  unverified: boolean;
  /**
   * The most results.
   */
  limit: number;
}

/**
 * Finds sound effects, meme clips or music for a moment, best first, each with its licence
 * record. `notes` holds what the finder says besides its picks: a source that is down, or that
 * it left out the items with unverified rights.
 */
export async function findSounds(
  runner: SoundsRunner,
  request: SoundRequest,
  outDir: string,
): Promise<{ notes: string[]; results: SourceResult[] }> {
  const out = join(outDir, 'picks.json');
  await runner([
    ...['find', request.moment, '--kind', request.kind, '--region', request.region],
    ...['--limit', String(request.limit), '--out', out],
    ...(request.job === undefined ? [] : ['--job', request.job]),
    ...(request.unverified ? [] : ['--cleared']),
  ]);
  const found = valid(findFile, 'sound finder result', JSON.parse(readFileSync(out, 'utf8')));
  return {
    notes: [
      ...found.notes,
      ...(request.unverified
        ? []
        : [
            'items with unverified rights are left out, which is most known memes: when the user accepts that risk, search again with --rights any',
          ]),
    ],
    results: found.picks.map(toResult),
  };
}

/**
 * Measures a downloaded file: its length, loudness and loudest hit.
 */
export async function measureSound(
  runner: SoundsRunner,
  file: string,
  outDir: string,
): Promise<z.infer<typeof soundFacts>> {
  const out = join(outDir, 'facts.json');
  await runner(['measure', file, '--out', out]);
  return valid(soundFacts, 'sound measurement', JSON.parse(readFileSync(out, 'utf8')));
}
