/**
 * The most frames on one row of a contact sheet (`frames.contact`).
 */
const COLUMNS = 4;

/**
 * The grid of a contact sheet with `count` frames: up to 4 per row, filled left to right and top
 * to bottom. The tool draws with it, and the page reads one frame out of a sheet with it.
 */
export function sheetGrid(count: number): { columns: number; rows: number } {
  const columns = Math.min(count, COLUMNS);
  return { columns, rows: Math.ceil(count / columns) };
}
