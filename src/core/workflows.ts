import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { type DropInRoots, loadDropIns } from './settings/drop-ins.js';

/**
 * What the studio page reads of one workflow: the page layout its header names for the stages
 * W3 to W5 (`batch`, `storyboard`, `clock`, `edit-room` or `rounds`), when it names one.
 */
export interface WorkflowLayout {
  /**
   * The `layout:` value of the workflow header.
   */
  layout?: string;
}

/**
 * Reads the top-level `key: value` lines of the header of a workflow file: the block between a
 * first line `---` and the next `---`, as in a skill file. A comment line (`#`), an indented line
 * and a list item are skipped, so only plain values come back; quotes around a value are removed.
 * A file with no header has no values.
 */
export function workflowHeader(text: string): Record<string, string> {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return {};
  const header: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    if (line.trim() === '---') break;
    const match = /^([a-z][a-z0-9_-]*):\s*(.*)$/.exec(line);
    if (match === null) continue;
    const value = (match[2] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2');
    if (value !== '') header[match[1] as string] = value;
  }
  return header;
}

/**
 * Returns the layout of each workflow, by workflow name: the Markdown files in the shipped
 * `workflows/` folder and in the studio home's `workflows/` folder (a home file with the same name
 * replaces the shipped one). The name is the file name without `.md`, the name that
 * `mycs run start --workflow <name>` records.
 */
export function workflowLayouts(roots: DropInRoots): Record<string, WorkflowLayout> {
  const layouts: Record<string, WorkflowLayout> = {};
  for (const item of loadDropIns('workflows', roots).values()) {
    if (extname(item.path).toLowerCase() !== '.md') continue;
    const { layout } = workflowHeader(readFileSync(item.path, 'utf8'));
    layouts[item.id] = layout === undefined ? {} : { layout };
  }
  return layouts;
}
