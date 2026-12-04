import type { ToolQuote, ToolRun } from '../core/tools/contract.js';
import { audioBeats } from './audio/beats.js';
import { audioClean } from './audio/clean.js';
import { audioMix } from './audio/mix.js';
import { audioSeparate } from './audio/separate.js';
import { captionsBurn } from './captions-burn.js';
import { paidQuote, paidRun } from './paid/generate.js';
import { captionsMake } from './captions-make.js';
import { deliverFile } from './deliver-file.js';
import { deliverPlatform } from './deliver-platform.js';
import { designRender } from './design/render.js';
import { framesContact } from './frames-contact.js';
import { imageCrop } from './image/crop.js';
import { imageFormat } from './image/format.js';
import { makeCutout, makeUpscale } from './image/local-edit.js';
import { uvImageRunner } from './image/python.js';
import { motionPreview } from './motion/preview.js';
import { motionRender } from './motion/render.js';
import { sceneDetect } from './scene-detect.js';
import { scene3dBuild } from './scene3d/build.js';
import { scene3dRender, scene3dStill } from './scene3d/render.js';
import { sourceGet, sourceSearch } from './sources/source-tools.js';
import { subtitlesMake } from './subtitles-make.js';
import { transcribeTool } from './transcribe.js';
import { videoAssemble } from './video-assemble.js';
import { videoCut } from './video-cut.js';
import { videoProbe } from './video-probe.js';
import { videoReframe } from './video-reframe.js';
import { videoSearch } from './video-search.js';
import { videoZoom } from './video-zoom.js';

/**
 * The implementation of each local tool, by tool id. Each tool also has a registry entry,
 * `data/tools/<id>.json`, which the build bundles into the CLI; `pairTools` fails when an entry
 * and an implementation do not match. Add one line per tool.
 */
export const TOOL_RUNS: Record<string, ToolRun> = {
  'captions.burn': captionsBurn,
  'captions.make': captionsMake,
  'deliver.file': deliverFile,
  'deliver.platform': deliverPlatform,
  'design.render': designRender,
  'frames.contact': framesContact,
  'image.crop': imageCrop,
  'image.cutout': makeCutout(uvImageRunner),
  'image.format': imageFormat,
  'image.upscale': makeUpscale(uvImageRunner),
  'motion.preview': motionPreview,
  'motion.render': motionRender,
  'scene.detect': sceneDetect,
  'scene3d.build': scene3dBuild,
  'scene3d.render': scene3dRender,
  'scene3d.still': scene3dStill,
  'source.get': sourceGet,
  'source.search': sourceSearch,
  'speech.transcribe': transcribeTool,
  'subtitles.make': subtitlesMake,
  'video.assemble': videoAssemble,
  'video.cut': videoCut,
  'video.probe': videoProbe,
  'video.reframe': videoReframe,
  'video.search': videoSearch,
  'video.zoom': videoZoom,
  'image.generate': paidRun('image.generate'),
  'image.edit': paidRun('image.edit'),
  'video.generate': paidRun('video.generate'),
  'speech.generate': paidRun('speech.generate'),
  'audio.clean': audioClean,
  'audio.mix': audioMix,
  'audio.separate': audioSeparate,
  'audio.beats': audioBeats,
  'music.generate': paidRun('music.generate'),
  'sfx.generate': paidRun('sfx.generate'),
  'speech.design': paidRun('speech.design'),
  'speech.dub': paidRun('speech.dub'),
  'avatar.generate': paidRun('avatar.generate'),
  'video.lipsync': paidRun('video.lipsync'),
};

/**
 * The quote step of each paid tool (`"paid": true` in its registry entry), by tool id: the
 * runtime reserves its worst case before the tool runs.
 */
export const TOOL_QUOTES: Record<string, ToolQuote> = {
  'image.generate': paidQuote('image.generate'),
  'image.edit': paidQuote('image.edit'),
  'video.generate': paidQuote('video.generate'),
  'speech.generate': paidQuote('speech.generate'),
  'music.generate': paidQuote('music.generate'),
  'sfx.generate': paidQuote('sfx.generate'),
  'speech.design': paidQuote('speech.design'),
  'speech.dub': paidQuote('speech.dub'),
  'avatar.generate': paidQuote('avatar.generate'),
  'video.lipsync': paidQuote('video.lipsync'),
};
