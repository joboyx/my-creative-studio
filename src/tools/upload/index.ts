import type { UploadPlatform } from '../../core/rules/upload.js';
import type { UploadAdapter } from './adapter.js';
import { youtube } from './youtube.js';

/**
 * The upload adapters by platform.
 */
export const UPLOAD_ADAPTERS: Record<UploadPlatform, UploadAdapter> = { youtube };
