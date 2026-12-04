import type { AssetRecord } from './schema/asset.js';

/**
 * How the rights of a file are read from the media it was made from: the walk to its media
 * sources and the rights those sources give it. The rights log, the wrap report and a library
 * reuse all read rights this way, so they say the same thing about one file. Browser-safe: the
 * wrap report on the page uses it.
 *
 * @module
 */

/**
 * The media sources of a file: a media asset with no media parent is a source (a file brought
 * in, fetched from an archive with its search result as a text parent, or generated); a text
 * asset (subtitles, a caption plan, an edit list) leads to the media it was made from. A media
 * file made from media and text (an assembly from an edit list) leads only to its media parents:
 * the text holds no picture or sound. A parent with no record ends the walk there.
 */
export function mediaSources(
  start: AssetRecord,
  records: ReadonlyMap<string, AssetRecord>,
): AssetRecord[] {
  const seen = new Set<string>();
  const found: AssetRecord[] = [];
  const walk = (asset: AssetRecord): void => {
    if (seen.has(asset.id)) return;
    seen.add(asset.id);
    const parents = asset.parents.flatMap((id) => {
      const parent = records.get(id);
      return parent === undefined ? [] : [parent];
    });
    if (asset.type === 'text') {
      parents.forEach(walk);
      return;
    }
    const media = parents.filter((parent) => parent.type !== 'text');
    if (media.length > 0) {
      media.forEach(walk);
      return;
    }
    found.push(asset);
  };
  walk(start);
  return found;
}

/**
 * The rights of a file as its media sources give them: their licences (each one once, joined with
 * `AND`; `unknown` when there is no source), their authors, origins and credit lines
 * (joined when they differ, left out when no source has one), every person in them, and AI-made
 * when any source is.
 */
export function sourceRights(sources: readonly AssetRecord[]): AssetRecord['rights'] {
  const distinct = (values: (string | null | undefined)[]): string[] => [
    ...new Set(values.flatMap((value) => (value === null || value === undefined ? [] : [value]))),
  ];
  // A source's licence can itself be a joined one (`own AND CC0`): each licence counts once.
  const licences = distinct(sources.flatMap((source) => source.rights.licence.split(' AND ')));
  const origins = distinct(sources.map((source) => source.rights.source));
  const authors = distinct(sources.map((source) => source.rights.author));
  const credits = distinct(sources.map((source) => source.rights.attribution));
  return {
    source: origins.length === 0 ? null : origins.join('; '),
    licence: licences.length === 0 ? 'unknown' : licences.join(' AND '),
    ai_made: sources.some((source) => source.rights.ai_made),
    people: distinct(sources.flatMap((source) => source.rights.people)),
    ...(authors.length === 0 ? {} : { author: authors.join(', ') }),
    ...(credits.length === 0 ? {} : { attribution: credits.join('; ') }),
  };
}
