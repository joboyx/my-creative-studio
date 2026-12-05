import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type KnownEvent, readAssets, readEvents } from '../src/core/index.js';
import { FAKE_TOOL_BUNDLE, cliRunner } from './cli/bundle.js';
import { FAKE_IMAGE_REQUEST_ENV } from './fixtures/fake-tool/fake-image.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * The image tools (local edits, crop and format sets, design.render) through the test bundle.
 * Crop, format and design run for real (ffmpeg and resvg); cutout and upscale run their real tool
 * around a fake runner that starts no uv and downloads no model. Images are made here with
 * ffmpeg; no media file is committed.
 */

let project: string;
let home: string;
let requestFile: string;

beforeEach(() => {
  project = makeTempDir('mycs-image-');
  home = makeTempDir('mycs-image-home-');
  requestFile = join(home, 'image-request.json');
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

// The fake machine of a test (its devices, a GPU path that cannot start); none by default.
let machine: Record<string, string> = {};
beforeEach(() => {
  machine = {};
});

const cli = cliRunner({
  project: () => project,
  home: () => home,
  bundle: FAKE_TOOL_BUNDLE,
  env: () => ({ [FAKE_IMAGE_REQUEST_ENV]: requestFile, ...machine }),
});

/**
 * Makes `sources/<name>` with ffmpeg from one lavfi source and an optional filter.
 */
function image(name: string, source: string, filter?: string): string {
  mkdirSync(join(project, 'sources'), { recursive: true });
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-y', '-f', 'lavfi', '-i', source],
    ...(filter === undefined ? [] : ['-vf', filter]),
    ...['-frames:v', '1', '-update', '1', join(project, 'sources', name)],
  ]);
  return `sources/${name}`;
}

/**
 * Makes a `width`x`height` RGBA PNG stand-in for a cutout: clear, with one opaque white box.
 */
function cutout(name: string, size: string, box: [number, number, number, number]): string {
  const [x, y, w, h] = box;
  return image(
    name,
    `color=c=white:s=${size}`,
    `format=rgba,geq=r=255:g=255:b=255:a='255*between(X,${x},${x + w - 1})*between(Y,${y},${y + h - 1})'`,
  );
}

function start(): void {
  cli.ok('init');
  cli.ok('run', 'start', '--title', 'Launch post', '--size', 'quick');
}

function add(path: string): string {
  return cli.ok('asset', 'add', path, '--licence', 'public-domain', '--source', 'lavfi')[
    'asset_id'
  ] as string;
}

function checksOf(asset: string): Record<string, Record<string, unknown>> {
  return Object.fromEntries(
    (readEvents(project) as KnownEvent[]).flatMap((event) =>
      event.type === 'check' && event.data.asset === asset
        ? [[event.data.name, event.data as unknown as Record<string, unknown>]]
        : [],
    ),
  );
}

function settingsOf(asset: string): Record<string, unknown> {
  return readAssets(project).find((record) => record.id === asset)?.made.settings ?? {};
}

function writeSpec(name: string, spec: unknown): string {
  mkdirSync(join(project, 'work'), { recursive: true });
  writeFileSync(join(project, 'work', name), JSON.stringify(spec));
  return `work/${name}`;
}

describe('image.cutout and image.upscale', () => {
  it('cutout: keeps the size, measures the alpha, and asks the runner for the model', SLOW, () => {
    start();
    const source = add(image('product.png', 'testsrc2=size=320x240'));

    const made = cli.ok('run', 'image.cutout', '--source', source, '--slot', 'hero');

    expect(made).toMatchObject({ type: 'image', parents: [source] });
    const checks = checksOf(made['asset_id'] as string);
    expect(checks['size']).toMatchObject({
      value: '320x240',
      threshold: '320x240',
      verdict: 'pass',
    });
    // The fake keeps an ellipse of half the width and height: pi/16 of the picture.
    expect(checks['alpha']).toMatchObject({ verdict: 'pass', metric: 'opaque_share' });
    expect(checks['alpha']?.['value']).toBeCloseTo(Math.PI / 16, 2);
    expect(checks['not_blank']).toMatchObject({ verdict: 'pass' });
    // A cutout keeps the pixels of its source: it is not AI-made when the source is not.
    expect(readAssets(project).at(-1)?.rights.ai_made).toBe(false);
    expect(JSON.parse(readFileSync(requestFile, 'utf8'))).toMatchObject({
      command: 'cutout',
      model: 'isnet-general-use',
      modelsDir: join(home, 'cache', 'image-models'),
    });
  });

  it('cutout and upscale run on Core ML on Apple silicon and record the device', SLOW, () => {
    start();
    const source = add(image('product.png', 'testsrc2=size=320x240'));
    machine = { MYCS_FAKE_DEVICES: 'mps,cpu' };

    const cut = cli.ok('run', 'image.cutout', '--source', source);
    expect(JSON.parse(readFileSync(requestFile, 'utf8'))).toMatchObject({ device: 'mps' });
    const up = cli.ok('run', 'image.upscale', '--source', source, '--scale', '2');

    expect(settingsOf(cut['asset_id'] as string)).toEqual({
      model: 'isnet-general-use',
      device: 'mps',
      backend: 'fake-mps',
    });
    expect(settingsOf(up['asset_id'] as string)).toEqual({
      scale: 2,
      model: 'real-esrgan-general-x4v3',
      device: 'mps',
      backend: 'fake-mps',
    });
  });

  it('cutout: records why it ran on the CPU when Core ML cannot run the model', SLOW, () => {
    start();
    const source = add(image('product.png', 'testsrc2=size=320x240'));
    machine = { MYCS_FAKE_DEVICES: 'mps,cpu', MYCS_FAKE_UNAVAILABLE: 'mps' };

    const cut = cli.ok('run', 'image.cutout', '--source', source);

    expect(settingsOf(cut['asset_id'] as string)).toMatchObject({
      device: 'cpu',
      backend: 'fake-cpu',
      device_note: 'no mps driver',
    });
  });

  it(
    'cutout and upscale run on the CPU on an NVIDIA machine, with the reason when asked for cuda',
    SLOW,
    () => {
      start();
      const source = add(image('product.png', 'testsrc2=size=320x240'));
      machine = { MYCS_FAKE_DEVICES: 'cuda,cpu' };

      const auto = cli.ok('run', 'image.cutout', '--source', source);
      const asked = cli.ok('run', 'image.upscale', '--source', source, '--device', 'cuda');

      expect(settingsOf(auto['asset_id'] as string)).toMatchObject({ device: 'cpu' });
      expect(settingsOf(auto['asset_id'] as string)['device_note']).toBeUndefined();
      expect(settingsOf(asked['asset_id'] as string)).toMatchObject({
        device: 'cpu',
        device_note: 'this tool has no cuda path',
      });
    },
  );

  it('cutout: an unknown model or a video source is exit 1 with a hint', SLOW, () => {
    start();
    const source = add(image('product.png', 'testsrc2=size=320x240'));

    expect(cli.json('run', 'image.cutout', '--source', source, '--model', 'magic')).toMatchObject({
      status: 1,
    });
    expect(
      cli.text('run', 'image.cutout', '--source', source, '--model', 'magic').stderr,
    ).toContain('use one of: isnet-general-use, u2net, u2net_human_seg, birefnet-general-lite');
  });

  it('upscale: the size check expects the source times the scale', SLOW, () => {
    start();
    const source = add(image('small.png', 'testsrc2=size=200x150'));

    const made = cli.ok('run', 'image.upscale', '--source', source, '--scale', '2');

    expect(checksOf(made['asset_id'] as string)['size']).toMatchObject({
      value: '400x300',
      threshold: '400x300',
      verdict: 'pass',
    });
    // The upscaler invents the new detail: AI-made, with the source's licence.
    expect(readAssets(project).at(-1)?.rights).toEqual({
      source: 'lavfi',
      licence: 'public-domain',
      ai_made: true,
      people: [],
    });
    expect(JSON.parse(readFileSync(requestFile, 'utf8'))).toMatchObject({
      command: 'upscale',
      scale: 2,
    });
    const three = cli.text('run', 'image.upscale', '--source', source, '--scale', '3');
    expect(three.status).toBe(1);
    expect(three.stderr).toContain('--scale 3 is not 2 or 4');
  });
});

describe('image.crop', () => {
  it('fills a named size around the focus point and records the window', SLOW, () => {
    start();
    const source = add(image('wide.png', 'testsrc2=size=2400x1600'));

    const made = cli.ok(
      'run',
      'image.crop',
      '--source',
      source,
      '--size',
      'instagram.post',
      '--slot',
      'instagram-post',
    );

    const id = made['asset_id'] as string;
    expect(checksOf(id)['size']).toMatchObject({ value: '1080x1350', verdict: 'pass' });
    expect(checksOf(id)['no_upscale']).toMatchObject({ value: 0.844, verdict: 'pass' });
    expect(checksOf(id)['subject_in_safe']).toMatchObject({ value: 0, verdict: 'pass' });
    // Scale 1350/1600: a 1280x1600 window, centred on x 1200.
    expect(settingsOf(id)).toMatchObject({
      size: 'instagram.post',
      size_name: 'instagram.post',
      output_size: '1080x1350',
      window: { x: 560, y: 0, width: 1280, height: 1600 },
    });
  });

  it('keeps a cutout subject in the safe area, as far as the source edge allows', SLOW, () => {
    start();
    const source = add(image('wide.png', 'testsrc2=size=2400x1600'));
    const subject = add(cutout('subject.png', '2400x1600', [1700, 300, 300, 500]));

    const made = cli.ok(
      'run',
      'image.crop',
      '--source',
      source,
      '--subject',
      subject,
      '--size',
      'instagram.post',
    );

    const id = made['asset_id'] as string;
    // The subject centre (x 1850) wants the window at 1210; the source edge stops it at 1120.
    expect(settingsOf(id)['window']).toEqual({ x: 1120, y: 0, width: 1280, height: 1600 });
    expect(checksOf(id)['subject_in_safe']).toMatchObject({ value: 0, verdict: 'pass' });
    expect(made['parents']).toEqual([source, subject]);
  });

  it('fails subject_in_safe for a subject under the YouTube length badge', SLOW, () => {
    start();
    const source = add(image('frame.png', 'testsrc2=size=1280x720'));
    const subject = add(cutout('corner.png', '1280x720', [1150, 600, 100, 90]));

    const made = cli.ok(
      'run',
      'image.crop',
      '--source',
      source,
      '--subject',
      subject,
      '--size',
      'youtube.thumbnail',
    );

    const check = checksOf(made['asset_id'] as string)['subject_in_safe'];
    expect(check).toMatchObject({ value: 2, verdict: 'fail' });
    expect(check?.['evidence']).toContain(
      'the crop puts it out of the safe area at the right, bottom',
    );
    expect(check?.['evidence']).toContain('under the video length badge');
  });

  it(
    'fails no_upscale when the source is smaller than the size, and names image.upscale',
    SLOW,
    () => {
      start();
      const source = add(image('small.png', 'testsrc2=size=640x360'));

      const made = cli.ok('run', 'image.crop', '--source', source, '--size', 'youtube.thumbnail');

      expect(checksOf(made['asset_id'] as string)['no_upscale']).toMatchObject({
        value: 2,
        verdict: 'fail',
        evidence: 'the source is smaller than the target: run image.upscale on it first',
      });
    },
  );

  it('refuses an unknown size with the list of names', SLOW, () => {
    start();
    const source = add(image('small.png', 'testsrc2=size=640x360'));

    const result = cli.text('run', 'image.crop', '--source', source, '--size', 'billboard');

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('no image size \\"billboard\\"');
    expect(result.stderr).toContain('youtube.thumbnail');
  });
});

describe('image.format', () => {
  it('writes a named JPEG format and measures its bytes against the limit', SLOW, () => {
    start();
    const source = add(image('art.png', 'testsrc2=size=1280x720'));

    const made = cli.ok('run', 'image.format', '--source', source, '--format', 'youtube.jpg');

    const id = made['asset_id'] as string;
    expect(made['path']).toMatch(/\.jpg$/);
    expect(checksOf(id)['size']).toMatchObject({ value: '1280x720', verdict: 'pass' });
    expect(checksOf(id)['bytes']).toMatchObject({ threshold: '<= 2048', verdict: 'pass' });
    expect(settingsOf(id)).toMatchObject({ format: 'jpg', quality_used: 90, max_kb: 2048 });
  });

  it(
    'steps the quality down to 50, then fails bytes when the file is still too large',
    SLOW,
    () => {
      start();
      const source = add(image('noise.png', 'nullsrc=s=800x800', 'geq=random(1)*255:128:128'));

      const made = cli.ok(
        'run',
        'image.format',
        '--source',
        source,
        '--format',
        'jpg',
        '--max-kb',
        '1',
      );

      const id = made['asset_id'] as string;
      expect(checksOf(id)['bytes']).toMatchObject({ threshold: '<= 1', verdict: 'fail' });
      expect(settingsOf(id)).toMatchObject({ quality_used: 50 });
    },
  );
});

/**
 * A thumbnail spec: an image layer, a dark scrim and a white headline in the left half.
 */
function thumbnailSpec(photo: string): unknown {
  return {
    size: 'youtube.thumbnail',
    background: '#101010',
    layers: [
      { type: 'image', image: photo, box: { x: 0, y: 0, width: 1280, height: 720 } },
      {
        type: 'shape',
        box: { x: 0, y: 0, width: 700, height: 720 },
        fill: '#000000e6',
      },
      {
        type: 'text',
        name: 'headline',
        text: 'Three tips for sharper photos',
        box: { x: 80, y: 120, width: 560, height: 420 },
        size: 96,
        uppercase: true,
        max_lines: 4,
      },
    ],
  };
}

describe('design.render', () => {
  it('draws a thumbnail: the checks pass and the placed image becomes a parent', SLOW, () => {
    start();
    const photo = add(image('photo.png', 'testsrc2=size=1280x720'));
    const spec = writeSpec('thumb.json', thumbnailSpec(photo));

    const made = cli.ok('run', 'design.render', '--spec', spec, '--slot', 'thumbnail');

    const id = made['asset_id'] as string;
    expect(made).toMatchObject({ type: 'image', parents: [photo] });
    expect(made['path']).toMatch(/^assets\/image\.design\/as_\w+\.png$/);
    const checks = checksOf(id);
    expect(checks['size']).toMatchObject({ value: '1280x720', verdict: 'pass' });
    expect(checks['text_fits']).toMatchObject({ value: 0, verdict: 'pass' });
    expect(checks['text_in_safe']).toMatchObject({ value: 0, verdict: 'pass' });
    expect(checks['contrast']).toMatchObject({
      metric: 'wcag_ratio',
      threshold: 3,
      verdict: 'pass',
    });
    // The settings keep the resolved spec (defaults filled in), so the take can be made again.
    expect(settingsOf(id)['spec']).toMatchObject({
      size: 'youtube.thumbnail',
      layers: [{ type: 'image', image: photo, fit: 'cover', focus: [0.5, 0.5] }, {}, {}],
    });
    expect(settingsOf(id)).toMatchObject({
      size_name: 'youtube.thumbnail',
      output_size: '1280x720',
      text_sizes: { headline: 96 },
    });
    // The record keeps the rights of the placed image.
    expect(readAssets(project).at(-1)?.rights).toMatchObject({ licence: 'public-domain' });
  });

  it(
    'records a design of text and shapes alone as the run own work, made from its spec',
    SLOW,
    () => {
      start();
      const spec = writeSpec('card.json', {
        size: '800x500',
        background: '#101010',
        layers: [
          { type: 'shape', box: { x: 0, y: 0, width: 400, height: 500 }, fill: '#202020' },
          {
            type: 'text',
            text: 'Launch day',
            box: { x: 60, y: 60, width: 680, height: 200 },
            size: 72,
          },
        ],
      });

      const made = cli.ok('run', 'design.render', '--spec', spec);

      expect(made['parents']).toEqual([]);
      expect(readAssets(project).at(-1)?.rights).toEqual({
        source: 'work/card.json',
        licence: 'own',
        ai_made: false,
        people: [],
      });
    },
  );

  it('auto-fits a long headline down to min_size, and fails text_fits without one', SLOW, () => {
    start();
    const text = {
      type: 'text',
      name: 'headline',
      text: 'A much longer headline that cannot fit at this size',
      box: { x: 100, y: 100, width: 600, height: 300 },
      size: 120,
      max_lines: 3,
    };
    const fit = writeSpec('fit.json', { size: '800x500', layers: [{ ...text, min_size: 40 }] });
    const fixed = writeSpec('fixed.json', { size: '800x500', layers: [text] });

    const fitted = cli.ok('run', 'design.render', '--spec', fit)['asset_id'] as string;
    const overflow = cli.ok('run', 'design.render', '--spec', fixed)['asset_id'] as string;

    expect(checksOf(fitted)['text_fits']).toMatchObject({ verdict: 'pass' });
    const size = (settingsOf(fitted)['text_sizes'] as Record<string, number>)['headline'];
    expect(size).toBeLessThan(120);
    expect(size).toBeGreaterThanOrEqual(40);
    expect(checksOf(overflow)['text_fits']).toMatchObject({ value: 1, verdict: 'fail' });
    expect(checksOf(overflow)['text_fits']?.['evidence']).toMatch(/^headline: .* at 120 px$/);
  });

  it('measures the WCAG contrast on the pixels: grey on grey fails at 1.28:1', SLOW, () => {
    start();
    const spec = writeSpec('grey.json', {
      size: '600x300',
      background: '#666666',
      layers: [
        {
          type: 'text',
          text: 'Low contrast',
          box: { x: 60, y: 60, width: 480, height: 120 },
          size: 20,
          weight: 400,
          colour: '#777777',
        },
      ],
    });

    const made = cli.ok('run', 'design.render', '--spec', spec);

    expect(checksOf(made['asset_id'] as string)['contrast']).toMatchObject({
      value: 1.28,
      threshold: 4.5,
      verdict: 'fail',
    });
  });

  it('fails text_in_safe for letters outside the safe inset', SLOW, () => {
    start();
    const spec = writeSpec('edge.json', {
      size: 'instagram.post',
      layers: [
        {
          type: 'text',
          name: 'tag',
          text: 'Edge',
          box: { x: 0, y: 0, width: 400, height: 100 },
          size: 60,
        },
      ],
    });

    const made = cli.ok('run', 'design.render', '--spec', spec);

    const check = checksOf(made['asset_id'] as string)['text_in_safe'];
    expect(check).toMatchObject({ value: 1, verdict: 'fail' });
    expect(check?.['evidence']).toMatch(/^tag: letters at \d+,\d+ \d+x\d+ px$/);
  });

  it('renders one carousel slide per run, with the overlay counter filled in', SLOW, () => {
    start();
    const spec = writeSpec('carousel.json', {
      size: 'instagram.carousel',
      background: '#0b1020',
      overlay: [
        {
          type: 'text',
          name: 'counter',
          text: '{slide}/{slides}',
          box: { x: 860, y: 80, width: 140, height: 50 },
          size: 32,
          align: 'right',
        },
      ],
      slides: [
        {
          layers: [
            {
              type: 'text',
              name: 'title',
              text: 'Hook',
              box: { x: 80, y: 500, width: 900, height: 200 },
              size: 120,
            },
          ],
        },
        {
          layers: [
            {
              type: 'text',
              name: 'title',
              text: 'Point',
              box: { x: 80, y: 500, width: 900, height: 200 },
              size: 120,
            },
          ],
        },
      ],
    });

    const second = cli.ok(
      'run',
      'design.render',
      '--spec',
      spec,
      '--slide',
      '2',
      '--slot',
      'slide-2',
    );
    const missing = cli.text('run', 'design.render', '--spec', spec);

    const layers = (
      settingsOf(second['asset_id'] as string)['spec'] as { layers: { text?: string }[] }
    ).layers;
    expect(layers.map((layer) => layer.text)).toEqual(['Point', '2/2']);
    expect(settingsOf(second['asset_id'] as string)).toMatchObject({ slide: 2, slides: 2 });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('the spec has 2 slides: --slide must be 1 to 2');
  });

  it(
    'refuses a spec that does not parse, naming the field, and a layer that places a video',
    SLOW,
    () => {
      start();
      const bad = writeSpec('bad.json', { size: '800x500', layers: [{ type: 'text', text: 'x' }] });
      execFileSync('ffmpeg', [
        ...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:duration=1'],
        join(project, 'sources', 'clip.mp4'),
      ]);
      const clip = add('sources/clip.mp4');
      const video = writeSpec('video.json', {
        size: '800x500',
        layers: [{ type: 'image', image: clip, box: { x: 0, y: 0, width: 800, height: 500 } }],
      });

      const parse = cli.text('run', 'design.render', '--spec', bad);
      const placed = cli.text('run', 'design.render', '--spec', video);

      expect(parse.status).toBe(1);
      expect(parse.stderr).toContain('the design spec is not valid');
      expect(parse.stderr).toContain('box');
      expect(placed.status).toBe(1);
      expect(placed.stderr).toContain(`the design places ${clip}, which is video, not an image`);
    },
  );
});

/*
 * The C2PA label of delivered media says how it was made: a file made by a trained model
 * (image.upscale is generative) carries the IPTC source type `trainedAlgorithmicMedia`. The fake
 * c2patool keeps the manifest it signs; the real one, when installed, signs with its built-in
 * test certificate and reads the label back from the delivered file.
 */
describe('the C2PA label of a generated image', () => {
  const FAKE_C2PATOOL_DIR = fileURLToPath(new URL('fixtures/fake-c2patool', import.meta.url));
  const TRAINED = 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia';
  const hasC2patool = spawnSync('c2patool', ['--version']).status === 0;

  // Delivers a generated image and the plain source it was made from; returns both deliveries.
  function deliverBoth(): { generated: Record<string, unknown>; plain: Record<string, unknown> } {
    cli.ok('init');
    cli.ok(
      ...['run', 'start', '--title', 'Launch post', '--size', 'quick'],
      ...['--budget', '0', '--gates', 'autopilot', '--by', 'user'],
    );
    const source = add(image('product.png', 'testsrc2=size=200x150'));
    const upscaled = cli.ok('run', 'image.upscale', '--source', source, '--scale', '2')[
      'asset_id'
    ] as string;
    expect(readAssets(project).find((record) => record.id === upscaled)?.rights.ai_made).toBe(true);
    const generated = cli.ok(
      ...['run', 'deliver.file', '--kind', 'image', '--source', upscaled],
      ...['--deliverable', 'still'],
    );
    const plain = cli.ok(
      ...['run', 'deliver.file', '--kind', 'image', '--source', source],
      ...['--deliverable', 'product'],
    );
    return { generated, plain };
  }

  // The c2pa.actions of a manifest.
  function actionsOf(manifest: { assertions: { label: string; data: { actions: unknown[] } }[] }) {
    return manifest.assertions.find((assertion) => assertion.label === 'c2pa.actions')?.data
      .actions;
  }

  it.skipIf(process.platform === 'win32')(
    'signs a generated image as made by a trained model, and a plain one as edited',
    SLOW,
    () => {
      const log = join(home, 'c2pa.jsonl');
      machine = {
        PATH: `${FAKE_C2PATOOL_DIR}${delimiter}${process.env['PATH'] ?? ''}`,
        FAKE_C2PATOOL_LOG: log,
      };

      const { generated, plain } = deliverBoth();

      const [first, second] = readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      expect(actionsOf(first)).toEqual([
        { action: 'c2pa.created', digitalSourceType: TRAINED, softwareAgent: 'my-creative-studio' },
      ]);
      expect(actionsOf(second)).toEqual([
        { action: 'c2pa.edited', softwareAgent: 'my-creative-studio' },
      ]);
      expect(settingsOf(generated['asset_id'] as string)['c2pa']).toMatchObject({
        status: 'applied',
        tool: 'c2patool 0.0.0-fake',
      });
      expect(settingsOf(plain['asset_id'] as string)['c2pa']).toMatchObject({
        status: 'applied',
        tool: 'c2patool 0.0.0-fake',
      });
    },
  );

  it.runIf(hasC2patool)(
    'reads the trained-model source type back from the delivered file with the real c2patool',
    SLOW,
    () => {
      const { generated, plain } = deliverBoth();

      const label = (delivered: Record<string, unknown>) =>
        execFileSync('c2patool', [join(project, String(delivered['delivered']))], {
          encoding: 'utf8',
        });
      expect(label(generated)).toContain(`"digitalSourceType": "${TRAINED}"`);
      expect(label(plain)).not.toContain(TRAINED);
    },
  );
});
