import { statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ToolFailure, type ToolRun, type ToolRunInput } from '../../core/tools/contract.js';
import { DELIVERABLE_NAME } from '../../core/versions.js';
import { motionDir, loadMotionPackage, requireMotion } from './cache.js';
import {
  COMPOSITIONS_FILE,
  type Esbuild,
  buildFailure,
  bundleOptions,
  motionCode,
  motionRights,
  playedAssets,
  propsAssets,
  readComposition,
  readProps,
  sourceHash,
} from './code.js';
import { MEDIA_BASE_ENV, PREVIEW_MEDIA_BASE } from './media.js';

/**
 * The id of the element that holds the preview frame's config (`MotionFrameConfig` as JSON).
 */
export const CONFIG_ELEMENT = 'mycs-motion-config';

/**
 * What the studio server gives the preview bundle in its frame document.
 */
export interface MotionFrameConfig {
  /**
   * The composition id.
   */
  composition: string;
  /**
   * The input props of the composition, merged over its `defaultProps`; null for the defaults
   * alone.
   */
  props: Record<string, unknown> | null;
}

/*
 * The browser entry of a preview bundle: it mounts the Remotion Player with the composition and
 * talks to the studio page over postMessage only, since the frame is sandboxed. To the page it
 * posts `{mycs: 'motion', kind: 'ready' | 'time', frame, playing, ...}`; from the page it takes
 * `{mycs: 'motion', cmd: 'play' | 'pause' | 'seek', frame}`. The page draws the controls and the
 * note pins, so the Player shows none.
 */
function previewEntry(compositionsFile: string): string {
  return `import { createElement as h, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { Player } from '@remotion/player';
import { compositions } from ${JSON.stringify(compositionsFile)};

const config = JSON.parse(document.getElementById(${JSON.stringify(CONFIG_ELEMENT)}).textContent);
const entry = compositions.find((item) => item.id === config.composition);
const post = (message) => parent.postMessage({ mycs: 'motion', ...message }, '*');

function Preview() {
  const player = useRef(null);
  useEffect(() => {
    const current = player.current;
    const state = () =>
      post({ kind: 'time', frame: current.getCurrentFrame(), playing: current.isPlaying() });
    for (const name of ['frameupdate', 'seeked', 'play', 'pause', 'ended']) {
      current.addEventListener(name, state);
    }
    current.addEventListener('error', (event) =>
      post({ kind: 'error', message: String(event.detail?.error?.message ?? 'the preview failed') }),
    );
    const onMessage = (event) => {
      if (event.source !== parent || event.data?.mycs !== 'motion') return;
      const { cmd, frame } = event.data;
      if (cmd === 'play') current.play();
      else if (cmd === 'pause') current.pause();
      else if (cmd === 'seek') current.seekTo(Math.round(frame));
    };
    window.addEventListener('message', onMessage);
    post({
      kind: 'ready',
      fps: entry.fps,
      durationInFrames: entry.durationInFrames,
      width: entry.width,
      height: entry.height,
    });
    return () => window.removeEventListener('message', onMessage);
  }, []);
  return h(Player, {
    ref: player,
    component: entry.component,
    // The props file over the default props, as Remotion merges them for the render.
    inputProps: { ...entry.defaultProps, ...config.props },
    durationInFrames: entry.durationInFrames,
    fps: entry.fps,
    compositionWidth: entry.width,
    compositionHeight: entry.height,
    controls: false,
    clickToPlay: false,
    doubleClickToFullscreen: false,
    acknowledgeRemotionLicense: true,
    style: { width: '100%', height: '100%' },
  });
}

if (entry === undefined) post({ kind: 'error', message: 'no composition ' + config.composition });
else createRoot(document.getElementById('root')).render(h(Preview));
`;
}

function value(input: ToolRunInput, name: string): string | undefined {
  const found = input.values[name];
  return found === undefined ? undefined : String(found);
}

/**
 * `motion.preview`: bundles a composition of a motion project (`mycs motion init`) with the
 * Remotion Player for the studio page, in about a second, and records the bundle as the next
 * version of `deliverable`. The review room plays it at once in a sandboxed frame, before any
 * render; notes pin on it as on a video. The record keeps the code path, the composition, its
 * size, frame rate and length, the props and the source hash. The Player plays the props file
 * over the composition's default props, as the render does, and every asset of those merged props
 * is a parent of the record (`playedAssets`); with none it is the code's own work
 * (`motionRights`). It renders no frame and records no check: `motion.render` makes the video and
 * checks it.
 */
export const motionPreview: ToolRun = async (input) => {
  const deliverable = String(input.values['deliverable']);
  if (!DELIVERABLE_NAME.test(deliverable)) {
    throw new ToolFailure(
      `"${deliverable}" is not a deliverable name`,
      'use lowercase letters, digits and -, such as title-card',
    );
  }
  const cacheDir = motionDir();
  requireMotion(cacheDir, 'preview');
  const code = motionCode(input.projectDir, String(input.values['code']));
  const props = readProps(input.projectDir, value(input, 'props'));
  const where = `--props ${value(input, 'props') ?? ''}`;
  // The props file alone first, so a wrong path fails before the build.
  propsAssets(input.projectDir, props, where);
  const composition = String(input.values['composition']);
  const meta = await readComposition(cacheDir, code, composition, input.outDir);
  const played = { ...meta.defaultProps, ...props };
  const parents = playedAssets(input.projectDir, props, played, where, composition);

  const entry = join(input.outDir, 'preview-entry.mjs');
  writeFileSync(entry, previewEntry(join(code.dir, COMPOSITIONS_FILE)));
  const out = join(input.outDir, 'preview.js');
  const esbuild = await loadMotionPackage<Esbuild>(cacheDir, 'esbuild');
  try {
    await esbuild.build({
      ...bundleOptions(cacheDir, code.dir),
      entryPoints: [entry],
      outfile: out,
      platform: 'browser',
      // A classic script: the sandboxed frame loads it with no CORS request.
      format: 'iife',
      target: 'es2022',
      minify: true,
      define: {
        'process.env.NODE_ENV': '"production"',
        // projectFile() in the motion code: the studio page server's /media/.
        [`process.env.${MEDIA_BASE_ENV}`]: JSON.stringify(PREVIEW_MEDIA_BASE),
      },
    });
  } catch (error) {
    throw buildFailure(error, code.path);
  }
  const source = sourceHash(code.dir);
  return {
    file: out,
    settings: {
      composition,
      code: code.path,
      props: props ?? null,
      width: meta.width,
      height: meta.height,
      fps: meta.fps,
      duration_in_frames: meta.duration_in_frames,
      source_hash: source.hash,
      bytes: statSync(out).size,
    },
    checks: [],
    parents,
    ...motionRights(code, parents),
    version: deliverable,
  };
};
