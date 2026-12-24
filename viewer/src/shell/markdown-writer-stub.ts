/**
 * Stands in for `mdast-util-to-markdown` in the page build (see `viewer/vite.config.ts`): the
 * writer that turns a Markdown tree back into Markdown text. The page only reads Markdown, but
 * remark-gfm registers a writer beside its reader and pulls the module into the page script. The
 * table writer names these defaults and runs only when a tree is written, which the page never
 * does.
 */
export const defaultHandlers = {};
