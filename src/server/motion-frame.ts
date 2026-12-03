import type { AssetRecord } from '../core/schema/asset.js';
import { CONFIG_ELEMENT } from '../tools/motion/preview.js';

/**
 * The tool whose output the studio page plays as a live motion preview.
 */
export const MOTION_PREVIEW_TOOL = 'motion.preview';

/**
 * The Content-Security-Policy of a motion preview frame (`/motion/:run/:asset`) served from
 * `origin`. The preview bundle is code the agent wrote, so it runs sandboxed like an html block,
 * with less: only its own bundle from this server's `/media/` (no inline script, no CDN and no
 * `unsafe-eval`: the Remotion Player needs none), inline styles, data: fonts and images, media
 * from this server, and no request that can send data (no connect-src). The `sandbox` directive
 * gives it an opaque origin, so the page guard refuses any POST from it; it talks to the page
 * with postMessage only. Only the studio page may frame it.
 */
export function motionFrameCsp(origin: string): string {
  return (
    'sandbox allow-scripts; ' +
    "frame-ancestors 'self'; " +
    "default-src 'none'; " +
    `script-src ${origin}/media/; ` +
    "style-src 'unsafe-inline'; " +
    `img-src ${origin}/media/ data: blob:; media-src ${origin}/media/ data: blob:; font-src data:`
  );
}

/**
 * Tells whether an asset is a motion preview bundle that the page can play.
 */
export function isMotionPreview(record: AssetRecord): boolean {
  return record.made.tool === MOTION_PREVIEW_TOOL;
}

function attribute(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/**
 * The frame document of a motion preview: the composition id and props as JSON (data, never
 * run), then the preview bundle as a classic script from `/media/` (a classic script needs no
 * CORS from the frame's opaque origin), which mounts the Remotion Player full size.
 */
export function motionFrameDocument(record: AssetRecord, origin: string): string {
  const settings = record.made.settings ?? {};
  const config = { composition: settings['composition'], props: settings['props'] ?? null };
  // `<` as < keeps the JSON from ending its element.
  const json = JSON.stringify(config).replace(/</g, '\\u003c');
  const src = `${origin}/media/${record.path.split('/').map(encodeURIComponent).join('/')}`;
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<style>html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;background:#000}</style>' +
    '</head><body><div id="root"></div>' +
    `<script type="application/json" id="${CONFIG_ELEMENT}">${json}</script>` +
    `<script src="${attribute(src)}"></script></body></html>`
  );
}
