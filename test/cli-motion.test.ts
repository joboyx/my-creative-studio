import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hostFacts } from '../src/core/devices.js';
import { readAssets, readEvents } from '../src/core/index.js';
import { renderConcurrency } from '../src/core/machine-profile.js';
import { REMOTION_VERSION, motionStatus } from '../src/tools/motion/cache.js';
import { WITH_BUDGET, approveFinal, cliRunner, outputEvents } from './cli/bundle.js';
import { seedMachineEncoder } from './cli/media.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * Motion from code through the bundle users run: mycs motion init writes a Remotion project,
 * motion.preview bundles it for the live preview, motion.render renders and checks it. The
 * preview runs for real against the repo's own node_modules, which hold the Remotion Player and
 * esbuild as dev dependencies. The render's steps run against a fake motion cache (a bundler and
 * a renderer that make a test video with ffmpeg), so the wrapper's checks and records are tested
 * in a second; one real render runs where a full motion cache is installed (not on CI).
 */

const repo = fileURLToPath(new URL('..', import.meta.url));
let project: string;
let home: string;
let cache: string;
let made: string[];

beforeEach(() => {
  project = makeTempDir('mycs-motion-');
  home = makeTempDir('mycs-home-');
  cache = repo;
  made = [];
});

afterEach(() => {
  for (const dir of [project, home, ...made]) removeTempDir(dir);
});

function tempCache(): string {
  const dir = makeTempDir('mycs-cache-');
  made.push(dir);
  return dir;
}

/**
 * Runs a render and expects exit 0; stderr may hold its progress lines. Returns the contract.
 */
function render(runner: typeof cli, ...args: string[]): Record<string, unknown> {
  const result = runner.json(...RENDER, ...args);
  expect(result.status, result.stderr).toBe(0);
  return result.json!;
}

const cli = cliRunner({
  project: () => project,
  home: () => home,
  env: () => ({ MYCS_REMOTION_DIR: cache }),
});

const PREVIEW = [
  ...['run', 'motion.preview', '--code', 'work/motion/title-card'],
  ...['--composition', 'TitleCard', '--deliverable', 'title-card'],
];
const RENDER = [
  ...['run', 'motion.render', '--code', 'work/motion/title-card'],
  ...['--composition', 'TitleCard', '--deliverable', 'title-card'],
];

function start(): void {
  cli.ok('init');
  cli.ok('run', 'start', '--title', 'Title card', '--size', 'quick', ...WITH_BUDGET);
  cli.ok('motion', 'init', 'title-card');
}

function error(stderr: string): { error: string; hint: string } {
  return JSON.parse(stderr.trim().split('\n').at(-1)!) as { error: string; hint: string };
}

/**
 * Brings in a still under `licence` (the bytes are not a real image; the fake renderer reads
 * none) and returns its contract, with `asset_id` and `path`.
 */
function addStill(name: string, licence: string): Record<string, unknown> {
  writeFileSync(join(project, 'sources', name), `not really ${name}`);
  return cli.ok('asset', 'add', `sources/${name}`, '--licence', licence, '--source', 'test');
}

/**
 * Writes a fake motion cache: the packages a render needs, where `@remotion/bundler` returns its
 * folder and `@remotion/renderer` makes the composition's size and length as a test video with
 * ffmpeg. `FAKE_RENDER` in the environment changes what it makes: `short` drops the last second,
 * `silent` leaves out the audio track, `black` draws black frames, `tone` plays a tone that no
 * props entry names, `hw-fails` fails a render that requires hardware acceleration.
 * `FAKE_RENDER_LOG` names a file that gets the encode, concurrency and frame cache options of
 * each render call. `FAKE_DEFAULT_PROPS` holds the composition's default props as JSON. The
 * render plays the sound that the props (over the defaults) name in `sound`, else in `window`,
 * else silence.
 */
function fakeCache(): string {
  const dir = tempCache();
  const write = (name: string, version: string, code: string) => {
    const folder = join(dir, 'node_modules', ...name.split('/'));
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, 'package.json'),
      JSON.stringify({ name, version, main: 'index.mjs' }),
    );
    writeFileSync(join(folder, 'index.mjs'), code);
  };
  for (const name of ['remotion', 'react', 'react-dom']) {
    write(name, name === 'remotion' ? REMOTION_VERSION : '19.3.1', 'export {};\n');
  }
  write(
    '@remotion/bundler',
    REMOTION_VERSION,
    `import { mkdirSync } from 'node:fs';
export async function bundle({ outDir }) { mkdirSync(outDir, { recursive: true }); return outDir; }
`,
  );
  write(
    '@remotion/renderer',
    REMOTION_VERSION,
    `import { spawnSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
const composition ={ id: 'TitleCard', width: 1080, height: 1920, fps: 30, durationInFrames: 90 };
// As Remotion does: the props a composition renders with are the input props over its defaults.
const defaultProps = JSON.parse(process.env.FAKE_DEFAULT_PROPS ?? '{}');
export async function selectComposition({ id, inputProps }) {
  if (id !== composition.id) throw new Error('Could not find composition with ID ' + id);
  return { ...composition, defaultProps, props: { ...defaultProps, ...inputProps } };
}
export async function renderMedia({ outputLocation, composition: c, onProgress, inputProps, envVariables, crf, hardwareAcceleration, videoBitrate, chromiumOptions, concurrency, offthreadVideoCacheSizeInBytes }) {
  const mode = process.env.FAKE_RENDER ?? '';
  // Each render's draw, encode and load options, one JSON line per call; Remotion has no hardware encoder here when asked to fail.
  if (process.env.FAKE_RENDER_LOG) {
    appendFileSync(process.env.FAKE_RENDER_LOG, JSON.stringify({ gl: chromiumOptions?.gl, crf, hardwareAcceleration, videoBitrate, concurrency, offthreadVideoCacheSizeInBytes }) + '\\n');
  }
  if (mode === 'hw-fails' && hardwareAcceleration === 'required') {
    throw new Error('Hardware acceleration was required, but no hardware encoder is available');
  }
  // As a composition's projectFile() does: load each file the props name from the media base.
  for (const path of inputProps.files ?? []) {
    const response = await fetch(envVariables.MYCS_MEDIA_BASE + path);
    if (!response.ok) throw new Error('could not load ' + path + ': ' + response.status);
    await response.arrayBuffer();
  }
  const seconds = c.durationInFrames / c.fps - (mode === 'short' ? 1 : 0);
  const colour = mode === 'black' ? 'black' : '0x1d3a5f';
  const video = ['-f', 'lavfi', '-i', 'color=c=' + colour + ':s=' + c.width + 'x' + c.height + ':r=' + c.fps + ':d=' + seconds];
  // The composition plays the sound its props name (props.sound, else props.window), else silence.
  // Loaded from the media base first: spawnSync below blocks the media server in this process.
  const played = { ...defaultProps, ...inputProps };
  const sound = played.sound ?? played.window;
  // A tone stands for a sound file the code plays that no props entry names.
  let input = ['-f', 'lavfi', '-i', mode === 'tone' ? 'sine=frequency=440:sample_rate=48000' : 'anullsrc=r=48000:cl=stereo'];
  if (sound !== undefined) {
    const response = await fetch(envVariables.MYCS_MEDIA_BASE + sound);
    if (!response.ok) throw new Error('could not load ' + sound + ': ' + response.status);
    const local = outputLocation + '.sound' + sound.slice(sound.lastIndexOf('.'));
    writeFileSync(local, Buffer.from(await response.arrayBuffer()));
    input = ['-i', local];
  }
  const audio = mode === 'silent' ? [] : [...input, '-map', '0:v', '-map', '1:a', '-shortest', '-c:a', 'aac'];
  const result = spawnSync('ffmpeg', ['-v', 'error', '-y', ...video, ...audio, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', outputLocation]);
  if (result.status !== 0) throw new Error(String(result.stderr));
  onProgress({ progress: 1 });
}
export async function ensureBrowser() {}
`,
  );
  return dir;
}

describe('mycs motion init', SLOW, () => {
  it('writes a Remotion project with a title card, its props and the bundled font', () => {
    cli.ok('init');
    const made = cli.ok('motion', 'init', 'title-card');
    expect(made).toEqual({
      code: 'work/motion/title-card',
      compositions: 'work/motion/title-card/src/compositions.tsx',
      props: 'work/motion/title-card/props.json',
      remotion: REMOTION_VERSION,
    });
    const dir = join(project, 'work', 'motion', 'title-card');
    for (const file of [
      'src/compositions.tsx',
      'src/Root.tsx',
      'src/index.ts',
      'src/TitleCard.tsx',
      'src/font.ts',
      'src/media.ts',
      'props.json',
      'fonts/IBMPlexSans-Bold.ttf',
      'fonts/OFL.txt',
    ]) {
      expect(existsSync(join(dir, file)), file).toBe(true);
    }
    expect(readEvents(project)).toEqual([]);
  });

  it('never writes over a motion project, and takes only a plain name', () => {
    cli.ok('init');
    cli.ok('motion', 'init', 'title-card');
    const again = cli.text('motion', 'init', 'title-card');
    expect(again.status).toBe(1);
    expect(error(again.stderr).error).toBe('work/motion/title-card exists');
    const bad = cli.text('motion', 'init', '../escape');
    expect(bad.status).toBe(1);
    expect(error(bad.stderr).error).toBe('"../escape" is not a motion project name');
  });

  it('says that Remotion is not installed yet', () => {
    cache = tempCache();
    cli.ok('init');
    expect(cli.ok('motion', 'init', 'title-card')['remotion']).toBeNull();
  });
});

describe('mycs run motion.preview', SLOW, () => {
  it('bundles the composition for the page and records it as the next version, with its size, length and props', () => {
    start();
    const contract = cli.ok(...PREVIEW, '--props', 'work/motion/title-card/props.json');
    const id = contract['asset_id'] as string;
    expect(contract).toMatchObject({
      path: `assets/motion.preview/${id}.js`,
      type: 'other',
      cost_usd: 0,
      parents: [],
      checks: [],
      version: { deliverable: 'title-card', version: 1, path: 'renders/title-card/v1.js' },
    });
    const record = readAssets(project).find((asset) => asset.id === id)!;
    expect(record.made).toEqual({
      tool: 'motion.preview',
      deterministic: true,
      settings: {
        code: 'work/motion/title-card',
        composition: 'TitleCard',
        deliverable: 'title-card',
        props: JSON.parse(
          readFileSync(join(project, 'work/motion/title-card/props.json'), 'utf8'),
        ) as unknown,
        width: 1080,
        height: 1920,
        fps: 30,
        duration_in_frames: 90,
        source_hash: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
        bytes: expect.any(Number),
      },
    });
    // The bundle mounts the Remotion Player; it is a classic script, not a module.
    const bundle = readFileSync(join(project, record.path), 'utf8');
    expect(bundle).toContain('mycs-motion-config');
    expect(bundle).not.toMatch(/^\s*(import|export)\s/m);
  });

  it('records a new source hash when the code changes, and null props without a props file', () => {
    start();
    const first = cli.ok(...PREVIEW);
    const titleCard = join(project, 'work/motion/title-card/src/TitleCard.tsx');
    writeFileSync(
      titleCard,
      readFileSync(titleCard, 'utf8').replace('fontSize: 120', 'fontSize: 96'),
    );
    const second = cli.ok(...PREVIEW);
    const [a, b] = [first, second].map(
      (contract) =>
        readAssets(project).find((asset) => asset.id === contract['asset_id'])!.made.settings!,
    );
    expect(a!['props']).toBeNull();
    expect(a!['source_hash']).not.toBe(b!['source_hash']);
    expect((second['version'] as { version: number }).version).toBe(2);
  });

  it('records a preview with no media in the props as the run own work, made from its code', () => {
    start();

    const preview = cli.ok(...PREVIEW);

    expect(readAssets(project).find((r) => r.id === preview['asset_id'])?.rights).toEqual({
      source: 'work/motion/title-card',
      licence: 'own',
      ai_made: false,
      people: [],
    });
  });

  it('records the assets the props name as parents, and fails on an id that names none', () => {
    start();
    const still = addStill('still.png', 'public-domain');
    const props = join(project, 'work', 'props.json');
    writeFileSync(props, JSON.stringify({ title: 'Maps that lied', background: still['path'] }));

    const named = cli.ok(...PREVIEW, '--props', 'work/props.json');
    expect(named['parents']).toEqual([still['asset_id']]);
    expect(readAssets(project).find((r) => r.id === named['asset_id'])?.rights.licence).toBe(
      'public-domain',
    );

    writeFileSync(props, JSON.stringify({ background: 'as_01M90NOSUCHASSET0000000000' }));
    const result = cli.text(...PREVIEW, '--props', 'work/props.json');
    expect(result.status).toBe(1);
    expect(error(result.stderr).error).toBe(
      '--props work/props.json names as_01M90NOSUCHASSET0000000000, which is not an asset of this project',
    );
  });

  it('records an asset that the default props name and the props file leaves out as a parent', () => {
    start();
    const still = addStill('still.png', 'public-domain');
    const compositions = join(project, 'work/motion/title-card/src/compositions.tsx');
    const code = readFileSync(compositions, 'utf8');
    const defaults = 'defaultProps: { ...titleCardDefaults },';
    expect(code).toContain(defaults);
    writeFileSync(
      compositions,
      code.replace(
        defaults,
        `defaultProps: { ...titleCardDefaults, logo: ${JSON.stringify(still['path'])} },`,
      ),
    );
    writeFileSync(join(project, 'work', 'props.json'), JSON.stringify({ title: 'Maps that lied' }));

    const preview = cli.ok(...PREVIEW, '--props', 'work/props.json');

    expect(preview['parents']).toEqual([still['asset_id']]);
    expect(readAssets(project).find((r) => r.id === preview['asset_id'])?.rights.licence).toBe(
      'public-domain',
    );
  });

  it('names the ids when the composition does not exist', () => {
    start();
    const result = cli.text(...PREVIEW.slice(0, 4), '--composition', 'Outro', '--deliverable', 'x');
    expect(result.status).toBe(1);
    expect(error(result.stderr)).toEqual({
      error: 'no composition "Outro" in work/motion/title-card/src/compositions.tsx',
      hint: 'pass --composition with one of: TitleCard',
    });
  });

  it('names the file and line of a build error and records nothing', () => {
    start();
    const titleCard = join(project, 'work/motion/title-card/src/TitleCard.tsx');
    writeFileSync(titleCard, `${readFileSync(titleCard, 'utf8')}\nexport const broken = ;\n`);
    const before = outputEvents(project).length;
    const result = cli.text(...PREVIEW);
    expect(result.status).toBe(1);
    expect(error(result.stderr).error).toMatch(
      /^the motion code in work\/motion\/title-card does not build: .* at src\/TitleCard\.tsx:\d+:\d+$/,
    );
    expect(outputEvents(project)).toHaveLength(before);
  });

  it('takes code only from a folder inside work/', () => {
    start();
    const result = cli.text(...PREVIEW.slice(0, 2), '--code', 'sources', ...PREVIEW.slice(4));
    expect(result.status).toBe(1);
    expect(error(result.stderr)).toEqual({
      error: '--code sources is not a folder inside work/ of the project',
      hint: 'make one with mycs motion init <name>, then pass --code work/motion/<name>',
    });
  });

  it('asks for mycs motion install, with the licence, when the cache lacks Remotion', () => {
    start();
    cache = tempCache();
    const result = cli.text(...PREVIEW);
    expect(result.status).toBe(1);
    const { error: message, hint } = error(result.stderr);
    expect(message).toContain('Remotion is not ready for the motion preview');
    expect(hint).toContain('mycs motion install');
    expect(hint).toContain('companies of up to 3 people');
  });
});

describe('mycs snapshot of a motion run', SLOW, () => {
  it('leaves the preview bundle out unless --include-internals, and ships the render', () => {
    start();
    cli.ok(...PREVIEW);
    cache = fakeCache();
    const v2 = render(cli)['asset_id'];
    const { hash } = readAssets(project).find((asset) => asset.id === v2)!;
    const media = (dir: string) => readdirSync(join(project, dir, 'media'));

    const plain = cli.ok('snapshot', '--out', 'plain');
    const full = cli.ok('snapshot', '--out', 'full', '--include-internals');

    expect(plain).toMatchObject({ media: 1, previews_left_out: 1, sources_left_out: 0 });
    expect(media('plain')).toEqual([`${hash.slice('sha256:'.length)}.mp4`]);
    expect(full).toMatchObject({ media: 2, previews_left_out: 0 });
    expect(media('full').filter((name) => name.endsWith('.js'))).toHaveLength(1);
  });
});

describe('mycs run motion.render (fake renderer)', SLOW, () => {
  it('records the render as the next version with passing checks on duration, size, black frames and audio', () => {
    start();
    cache = fakeCache();
    const contract = render(cli, '--props', 'work/motion/title-card/props.json');
    expect(contract).toMatchObject({
      type: 'video',
      version: { deliverable: 'title-card', version: 1, path: 'renders/title-card/v1.mp4' },
    });
    const checks = contract['checks'] as { name: string; verdict: string }[];
    expect(checks.map(({ name, verdict }) => [name, verdict])).toEqual([
      ['duration', 'pass'],
      ['size', 'pass'],
      ['black_frames', 'pass'],
      ['audio', 'pass'],
      ['sound-source', 'pass'],
    ]);
    const record = readAssets(project).find((asset) => asset.id === contract['asset_id'])!;
    expect(record.made.settings).toMatchObject({
      composition: 'TitleCard',
      width: 1080,
      height: 1920,
      fps: 30,
      duration_in_frames: 90,
      codec: 'h264',
    });
    expect(record.made.settings?.['encoder']).toMatch(/^(h264_videotoolbox|libx264)$/);
    expect(existsSync(join(project, 'renders/title-card/v1.mp4'))).toBe(true);
  });

  it.each([
    [
      'GPU drawing and VideoToolbox at a bit rate for the frame size',
      'h264_videotoolbox',
      '',
      [{ gl: 'angle', hardwareAcceleration: 'required', videoBitrate: '8087k' }],
      { encoder: 'h264_videotoolbox', video_bitrate: '8087k', gl: 'angle' },
    ],
    [
      'Chrome default drawing and libx264 again when the hardware render fails',
      'h264_videotoolbox',
      'hw-fails',
      [
        { gl: 'angle', hardwareAcceleration: 'required', videoBitrate: '8087k' },
        { crf: 18, hardwareAcceleration: 'disable' },
      ],
      {
        encoder: 'libx264',
        encoder_fallback:
          'the hardware render failed: Hardware acceleration was required, but no hardware encoder is available',
        crf: 18,
      },
    ],
    [
      'libx264 at CRF 18 when the machine has no hardware encoder',
      null,
      '',
      [{ crf: 18, hardwareAcceleration: 'disable' }],
      {
        encoder: 'libx264',
        encoder_fallback: 'no hardware H.264 encoder on this machine',
        crf: 18,
      },
    ],
  ])('renders with %s', (_name, h264, mode, calls, settings) => {
    start();
    cache = fakeCache();
    seedMachineEncoder(home, h264);
    const log = join(home, 'render-calls.jsonl');
    const contract = render(
      cliRunner({
        project: () => project,
        home: () => home,
        env: () => ({ MYCS_REMOTION_DIR: cache, FAKE_RENDER: mode, FAKE_RENDER_LOG: log }),
      }),
    );

    const record = readAssets(project).find((asset) => asset.id === contract['asset_id'])!;
    const lines = readFileSync(log, 'utf8').trim().split('\n');
    // Every render call, also the software retry, caps its tabs and its frame cache (2 GiB).
    const caps = {
      concurrency: renderConcurrency(hostFacts()),
      offthreadVideoCacheSizeInBytes: 2_147_483_648,
    };
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual(
      calls.map((call) => ({ ...call, ...caps })),
    );
    expect(record.made.settings).toMatchObject(settings);
  });

  it.each([
    ['short', 'duration'],
    ['silent', 'audio'],
    ['black', 'black_frames'],
  ])('fails the %s render on its %s check', (mode, failed) => {
    start();
    cache = fakeCache();
    const result = render(
      cliRunner({
        project: () => project,
        home: () => home,
        env: () => ({ MYCS_REMOTION_DIR: cache, FAKE_RENDER: mode }),
      }),
    );
    const checks = result['checks'] as { name: string; verdict: string }[];
    expect(checks.filter((check) => check.verdict !== 'pass').map((check) => check.name)).toEqual([
      failed,
    ]);
  });

  /**
   * Brings in `sources/<name>`: pink noise from `seed` (each seed sounds different), 4 s, in a
   * WAV file or, for a `.mp4`, under a small colour video. Returns its asset path.
   */
  function addSound(name: string, seed: number): string {
    const noise = ['-f', 'lavfi', '-i', `anoisesrc=d=4:c=pink:seed=${seed}:a=0.3`];
    const video = name.endsWith('.mp4')
      ? ['-f', 'lavfi', '-i', 'color=c=0x1d3a5f:s=320x240:r=30:d=4', '-c:v', 'libx264']
      : [];
    const made = spawnSync('ffmpeg', [
      '-v',
      'error',
      ...noise,
      ...video,
      join(project, 'sources', name),
    ]);
    expect(made.status, String(made.stderr)).toBe(0);
    return cli.ok('asset', 'add', `sources/${name}`, '--licence', 'own', '--source', 'test')[
      'path'
    ] as string;
  }

  /**
   * The recorded `sound-source` check of the render `asset`.
   */
  function soundCheck(asset: unknown): {
    verdict: string;
    value?: number;
    metric?: string;
    threshold?: number;
    evidence?: string;
  } {
    const found = readEvents(project).find((event) => {
      const data = event.data as { name?: string; asset?: string };
      return event.type === 'check' && data.name === 'sound-source' && data.asset === asset;
    });
    return found!.data as { verdict: string };
  }

  it('passes the sound-source check when the render plays the sound of the file its props name', () => {
    start();
    cache = fakeCache();
    const window = addSound('window.mp4', 2);
    writeFileSync(join(project, 'work', 'props.json'), JSON.stringify({ window }));

    const contract = render(cli, '--props', 'work/props.json');

    const sound = soundCheck(contract['asset_id']);
    expect(sound).toMatchObject({ verdict: 'pass', metric: 'correlation', threshold: 0.5 });
    expect(sound.value).toBeGreaterThan(0.9);
  });

  it('fails the sound-source check when the composition plays the sound of its default props, and names the prop', () => {
    start();
    cache = fakeCache();
    const window = addSound('window.mp4', 2);
    const other = addSound('other.wav', 1);
    writeFileSync(join(project, 'work', 'props.json'), JSON.stringify({ window }));

    const contract = render(
      cliRunner({
        project: () => project,
        home: () => home,
        env: () => ({
          MYCS_REMOTION_DIR: cache,
          FAKE_DEFAULT_PROPS: JSON.stringify({ sound: other }),
        }),
      }),
      '--props',
      'work/props.json',
    );

    const sound = soundCheck(contract['asset_id']);
    expect(sound.verdict).toBe('fail');
    expect(sound.value).toBeLessThan(0.2);
    expect(sound.evidence).toContain(
      'The composition took sound from its default props, since the props file leaves it out (Remotion merges the props file over the default props): set it in the props file',
    );
  });

  it('passes the sound-source check of a silent render whose props name no file with sound', () => {
    start();
    cache = fakeCache();
    const contract = render(cli, '--props', 'work/motion/title-card/props.json');
    expect(soundCheck(contract['asset_id'])).toEqual({
      id: expect.any(String) as string,
      asset: contract['asset_id'],
      kind: 'measured',
      name: 'sound-source',
      verdict: 'pass',
      evidence: 'no sound file in the props; the render is silent',
    });
  });

  it('fails the sound-source check when a sound plays that no props entry names', () => {
    start();
    cache = fakeCache();
    const contract = render(
      cliRunner({
        project: () => project,
        home: () => home,
        env: () => ({ MYCS_REMOTION_DIR: cache, FAKE_RENDER: 'tone' }),
      }),
      '--props',
      'work/motion/title-card/props.json',
    );
    const sound = soundCheck(contract['asset_id']);
    expect(sound.verdict).toBe('fail');
    expect(sound.evidence).toMatch(
      /^a sound plays \(-?[\d.]+ LUFS\) that no props entry names: the props name no file with sound\. /,
    );
  });

  it('records an asset that the default props name and the props file leaves out as a parent, with its licence', () => {
    start();
    cache = fakeCache();
    const still = addStill('still.png', 'public-domain');
    writeFileSync(join(project, 'work', 'props.json'), JSON.stringify({ title: 'Maps that lied' }));

    const contract = render(
      cliRunner({
        project: () => project,
        home: () => home,
        env: () => ({
          MYCS_REMOTION_DIR: cache,
          FAKE_DEFAULT_PROPS: JSON.stringify({ title: 'Default', background: still['path'] }),
        }),
      }),
      '--props',
      'work/props.json',
    );

    expect(contract['parents']).toEqual([still['asset_id']]);
    const record = readAssets(project).find((asset) => asset.id === contract['asset_id'])!;
    expect(record.rights.licence).toBe('public-domain');
  });

  it('serves the project files of asset records to the render, and no other file', () => {
    start();
    cache = fakeCache();
    writeFileSync(join(project, 'sources', 'still.png'), 'not really a png');
    const still = cli.ok(
      ...['asset', 'add', 'sources/still.png', '--licence', 'own', '--source', 'test'],
    );
    const props = (files: string[]) => {
      writeFileSync(join(project, 'work', 'props.json'), JSON.stringify({ files }));
      return cli.text(...RENDER, '--props', 'work/props.json');
    };

    expect(props([String(still['path'])]).status).toBe(0);
    const outside = props(['.my-creative-studio/events.jsonl']);
    expect(outside.status).toBe(1);
    expect(error(outside.stderr).error).toBe(
      'the render of "TitleCard" failed: could not load .my-creative-studio/events.jsonl: 404',
    );
  });

  it('records every asset the props name, at any depth, as a parent with its licence', () => {
    start();
    cache = fakeCache();
    const still = addStill('still.png', 'public-domain');
    const logo = addStill('logo.png', 'CC0-1.0');
    cli.ok('version', 'add', 'cover', '--asset', logo['asset_id'] as string);
    writeFileSync(
      join(project, 'work', 'props.json'),
      JSON.stringify({
        title: 'Maps that lied',
        shots: [{ src: still['path'], at: 0.3 }, { image: { id: still['asset_id'] } }],
        cover: 'renders/cover/v1.png',
      }),
    );

    const contract = render(cli, '--props', 'work/props.json');

    expect(contract['parents']).toEqual([still['asset_id'], logo['asset_id']]);
    const record = readAssets(project).find((asset) => asset.id === contract['asset_id'])!;
    expect(record.parents).toEqual([still['asset_id'], logo['asset_id']]);
    expect(record.rights.licence).toBe('public-domain AND CC0-1.0');
  });

  it('passes the rights log of a delivered render made from code alone, as the run own work', () => {
    start();
    cache = fakeCache();
    const made = render(cli)['asset_id'] as string;
    approveFinal(cli, made);
    cli.ok(
      ...['run', 'deliver.file', '--kind', 'video', '--source', made],
      ...['--deliverable', 'title-card'],
    );

    const rights = cli.ok(
      ...['run', 'deliver.file', '--kind', 'rights', '--deliverable', 'rights-log'],
    );

    const checks = rights['checks'] as { name: string; verdict: string }[];
    expect(checks.find((check) => check.name === 'spec')).toMatchObject({ verdict: 'pass' });
    const log = readFileSync(join(project, 'deliver/rights/rights-log.md'), 'utf8');
    expect(log).toContain(
      `| \`${made}\` | video | own | – | work/motion/title-card | – | \`deliver/master/title-card.mp4\` |`,
    );
  });

  it('keeps the licence unknown, with a notice, when the motion project holds a picture file', () => {
    start();
    cache = fakeCache();
    writeFileSync(join(project, 'work/motion/title-card/src/logo.png'), 'not really a png');

    const contract = render(cli);

    const record = readAssets(project).find((asset) => asset.id === contract['asset_id'])!;
    expect(record.rights.licence).toBe('unknown');
    expect(contract['notices']).toEqual([
      'work/motion/title-card holds media files that are not assets of the run (src/logo.png): the run has no licence for them, so the licence of this output is unknown and a rights log of a delivery made from it fails. Bring each file in with its licence (mycs asset add <file> --licence <id> --source <where>) and name it in the props by its asset path, then run the step again.',
    ]);
  });

  it('lists the sources the props name in the rights log of a delivered render', () => {
    start();
    cache = fakeCache();
    const still = addStill('still.png', 'public-domain');
    const logo = addStill('logo.png', 'CC0-1.0');
    writeFileSync(
      join(project, 'work', 'props.json'),
      JSON.stringify({ background: still['path'], logo: logo['asset_id'] }),
    );
    const made = render(cli, '--props', 'work/props.json')['asset_id'] as string;
    approveFinal(cli, made);
    cli.ok(
      ...['run', 'deliver.file', '--kind', 'video', '--source', made],
      ...['--deliverable', 'title-card'],
    );

    const rights = cli.ok(
      ...['run', 'deliver.file', '--kind', 'rights', '--deliverable', 'rights-log'],
    );

    const checks = rights['checks'] as { name: string; verdict: string; evidence?: string }[];
    expect(checks.find((check) => check.name === 'spec')).toMatchObject({ verdict: 'pass' });
    const log = readFileSync(join(project, 'deliver/rights/rights-log.md'), 'utf8');
    expect(log).toContain('1 delivered file, made from 2 media sources.');
    for (const [source, licence] of [
      [still['asset_id'], 'public-domain'],
      [logo['asset_id'], 'CC0-1.0'],
    ]) {
      expect(log).toContain(
        `| \`${String(source)}\` | image | ${String(licence)} | – | test | – | \`deliver/master/title-card.mp4\` |`,
      );
    }
  });

  it('fails on a props path that names no asset, with the fix, and records nothing', () => {
    start();
    cache = fakeCache();
    writeFileSync(
      join(project, 'work', 'props.json'),
      JSON.stringify({ shots: [{ src: 'assets/source/as_01M90NOSUCHASSET0000000000.mp4' }] }),
    );

    const result = cli.text(...RENDER, '--props', 'work/props.json');

    expect(result.status).toBe(1);
    expect(error(result.stderr)).toEqual({
      error:
        '--props work/props.json names assets/source/as_01M90NOSUCHASSET0000000000.mp4, which is not an asset of this project',
      hint: 'name each media file by the path or asset_id of an asset record (mycs asset add <file> brings a file in, mycs run <tool> prints the path of what it made, a version is renders/<deliverable>/v<N>.<ext>)',
    });
    expect(readAssets(project)).toEqual([]);
  });

  it('names the composition the renderer did not find and records nothing', () => {
    start();
    cache = fakeCache();
    const result = cli.text(...RENDER.slice(0, 4), '--composition', 'Outro', '--deliverable', 'x');
    expect(result.status).toBe(1);
    expect(error(result.stderr).error).toBe(
      'no composition "Outro" to render in work/motion/title-card: Could not find composition with ID Outro',
    );
    expect(readAssets(project)).toEqual([]);
  });
});

/*
 * One real render, where a full motion cache is installed: set MYCS_REMOTION_DIR to it (mycs
 * motion install fills one). CI has none, since the install is about 250 MB and a headless
 * browser; the fake renderer above covers the wrapper there.
 */
const realCache = process.env['MYCS_REMOTION_DIR'];
const canRender =
  !process.env['CI'] &&
  realCache !== undefined &&
  motionStatus(realCache).missing.render.length === 0;

describe.skipIf(!canRender)('mycs run motion.render (real Remotion)', SLOW, () => {
  it('renders the scaffold title card to a checked 1080x1920 version', { timeout: 180_000 }, () => {
    start();
    cache = realCache!;
    const contract = render(cli, '--props', 'work/motion/title-card/props.json');
    const checks = contract['checks'] as { name: string; verdict: string; value?: unknown }[];
    expect(checks.map(({ name, verdict }) => [name, verdict])).toEqual([
      ['duration', 'pass'],
      ['size', 'pass'],
      ['black_frames', 'pass'],
      ['audio', 'pass'],
      ['sound-source', 'pass'],
    ]);
    const size = readEvents(project).find(
      (event) => event.type === 'check' && (event.data as { name?: string }).name === 'size',
    );
    expect(size?.data).toMatchObject({ value: '1080x1920', threshold: '1080x1920' });
  });
});
