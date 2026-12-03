import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ASSETS_FILE,
  EVENTS_FILE,
  REDACTED,
  appendAsset,
  appendEvent,
  redactText,
  redactValue,
  rememberSecret,
} from '../../src/core/index.js';
import { assetInput } from './builders.js';
import { makeTempDir, removeTempDir } from '../temp-dir.js';

// A made-up value, joined at run time so secret scanners do not read it as a key.
const KEY = ['fake', 'provider', 'value', 'for', 'redaction'].join('-');

let dir: string;
beforeEach(() => {
  dir = makeTempDir('mycs-secrets-');
  rememberSecret(KEY);
});
afterEach(() => removeTempDir(dir));

describe('redaction of provider keys', () => {
  it('replaces a key in text and in nested values', () => {
    expect(redactText(`Authorization: Key ${KEY}`)).toBe(`Authorization: Key ${REDACTED}`);
    expect(redactValue({ a: [`x${KEY}y`], n: 3 })).toEqual({ a: [`x${REDACTED}y`], n: 3 });
  });

  it('never writes a key to the event log or the asset records', () => {
    appendEvent(dir, {
      run: 'r1',
      by: 'agent',
      type: 'say',
      data: { text: `the key is ${KEY}` },
    });
    appendAsset(
      dir,
      assetInput({ made: { tool: 'image.generate', prompt: KEY, deterministic: false } }),
    );

    const events = readFileSync(join(dir, EVENTS_FILE), 'utf8');
    const assets = readFileSync(join(dir, ASSETS_FILE), 'utf8');
    expect(events).not.toContain(KEY);
    expect(events).toContain(`the key is ${REDACTED}`);
    expect(assets).not.toContain(KEY);
  });

  it('replaces the masked echo of a key that a provider puts in its error', () => {
    expect(
      redactText(
        'Incorrect API key provided: sk-test0*****************************cdef. See docs.',
      ),
    ).toBe(`Incorrect API key provided: ${REDACTED}. See docs.`);
  });

  it('ignores a value too short to be a key', () => {
    rememberSecret('abc');

    expect(redactText('abc')).toBe('abc');
  });
});
