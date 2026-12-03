import type { AssetRecord } from './schema/asset.js';

/**
 * The project path of the preview of an asset: `assets/<capability>/<asset_id>.preview.mp4`.
 */
export function previewPath(capability: string, assetId: string): string {
  return `assets/${capability}/${assetId}.preview.mp4`;
}

/**
 * The project path of the file the page plays for an asset: its preview (a light H.264 copy of a
 * ProRes intermediate, `made.settings.preview`) when it has one, else its own file.
 */
export function playablePath(record: AssetRecord): string {
  const preview = record.made.settings?.['preview'];
  return typeof preview === 'string' && preview.startsWith('assets/') ? preview : record.path;
}
