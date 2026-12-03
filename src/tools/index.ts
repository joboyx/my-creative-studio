import type { ToolQuote, ToolRun } from '../core/tools/contract.js';
import { audioBeats } from './audio/beats.js';
import { audioClean } from './audio/clean.js';
import { audioMix } from './audio/mix.js';
import { audioSeparate } from './audio/separate.js';
import { captionsBurn } from './captions-burn.js';
import { paidQuote, paidRun } from './paid/generate.js';
import { captionsMake } from './captions-make.js';
import { deliverPlatform } from './deliver-platform.js';
import { framesContact } from './frames-contact.js';
import { motionPreview } from './motion/preview.js';
import { motionRender } from './motion/render.js';
import { transcribeTool } from './transcribe.js';
import { videoCut } from './video-cut.js';
import { videoProbe } from './video-probe.js';

/**
 * The implementation of each local tool, by tool id. Each tool also has a registry entry,
 * `data/tools/<id>.json`, which the build bundles into the CLI; `pairTools` fails when an entry
 * and an implementation do not match. Add one line per tool.
 */
export const TOOL_RUNS: Record<string, ToolRun> = {
  'captions.burn': captionsBurn,
  'captions.make': captionsMake,
  'deliver.platform': deliverPlatform,
  'frames.contact': framesContact,
  'motion.preview': motionPreview,
  'motion.render': motionRender,
  'speech.transcribe': transcribeTool,
  'video.cut': videoCut,
  'video.probe': videoProbe,
  'image.generate': paidRun('image.generate'),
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
};

/**
 * The quote step of each paid tool (`"paid": true` in its registry entry), by tool id: the
 * runtime reserves its worst case before the tool runs.
 */
export const TOOL_QUOTES: Record<string, ToolQuote> = {
  'image.generate': paidQuote('image.generate'),
  'video.generate': paidQuote('video.generate'),
  'speech.generate': paidQuote('speech.generate'),
  'music.generate': paidQuote('music.generate'),
  'sfx.generate': paidQuote('sfx.generate'),
  'speech.design': paidQuote('speech.design'),
  'speech.dub': paidQuote('speech.dub'),
};
