/**
 * The browser-safe part of the core: the schemas, the projection of events into a run state, the
 * rules, money and the status summary. Nothing in its import graph may use a Node built-in, so
 * the studio page can import it; `test/core/pure.test.ts` bundles it for the browser to prove
 * it. The page imports the core only through this file. A module exported here must only declare
 * things and never act on load: the page build drops each one the page uses nothing of.
 *
 * @module
 */
export * from './schema/ids.js';
export * from './schema/event.js';
export * from './schema/asset.js';
export * from './schema/blocks.js';
export * from './schema/transcript.js';
export * from './schema/edit-list.js';
export * from './schema/beats.js';
export * from './schema/models.js';
export * from './run-state.js';
export * from './projection.js';
export * from './money.js';
export * from './contact-sheet.js';
export * from './sources.js';
export * from './rules/index.js';
export * from './status-summary.js';
export * from './share/frame-path.js';
export * from './review.js';
export * from './wrap.js';
export * from './library-view.js';
export * from './playable.js';
