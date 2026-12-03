import type { ToolRun } from '../core/tools/contract.js';
import { captionsBurn } from './captions-burn.js';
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
};
