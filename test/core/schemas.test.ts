import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { parseEventLine, renderJsonSchemas } from '../../src/core/index.js';
import { ev, unknownEv } from './builders.js';

const schemasDir = fileURLToPath(new URL('../../schemas', import.meta.url));

describe('committed JSON Schema files', () => {
  const rendered = renderJsonSchemas();

  it('are exactly the files the zod schemas render', () => {
    expect(readdirSync(schemasDir).sort()).toEqual(Object.keys(rendered).sort());
  });

  it.each(Object.keys(rendered))('%s matches the zod schemas (run npm run schemas)', (name) => {
    expect(readFileSync(join(schemasDir, name), 'utf8')).toBe(rendered[name]);
  });
});

describe('published settings schema', () => {
  const validate = new Ajv2020().compile(
    JSON.parse(readFileSync(join(schemasDir, 'settings.schema.json'), 'utf8')),
  );

  it('accepts a full settings file and rejects an unknown key', () => {
    const settings = {
      $schema: 'https://example.com/settings.schema.json',
      gates: { preset: 'checkpoints', overrides: { 'pilot-take': 'ask' } },
      budget_usd: 20,
      spend_caps: { 'example-video': 5 },
      keys_command: 'print-keys',
      reviewer_command: 'review-it',
      checks: { duration_s: 30, loudness: '-14 LUFS' },
      share: { target: 'dir', path: '/srv/shares' },
      hooks: { 'gate.open': 'notify-me', '*': 'log-event' },
      hook_timeout_s: 5,
    };

    expect(validate(settings)).toBe(true);
    expect(validate({ ...settings, budget: 20 })).toBe(false);
    expect(validate({ hooks: { 'gate.opne': 'notify-me' } })).toBe(false);
  });
});

describe('published event schema', () => {
  // `at` is checked by the schema's pattern; ajv needs a plugin to check the date-time format too.
  const validate = new Ajv2020({ validateFormats: false }).compile(
    JSON.parse(readFileSync(join(schemasDir, 'event.schema.json'), 'utf8')),
  );

  it('accepts what the reader accepts and rejects what it rejects', () => {
    const known = ev('say', { text: 'Pilot take is ready' });
    const unknown = unknownEv('shot.plan', { shots: [1, 2] });
    const badData = { ...ev('stage.enter', { stage: 'W1' }), data: { stage: 'W9' } };

    expect(validate(known)).toBe(true);
    expect(validate(unknown)).toBe(true);
    expect(validate(badData)).toBe(false);
    expect(parseEventLine(JSON.stringify(unknown), 1)).toEqual(unknown);
    expect(() => parseEventLine(JSON.stringify(badData), 1)).toThrow(/stage\.enter/);
  });
});
