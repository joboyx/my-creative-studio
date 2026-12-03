import { copyFileSync, writeFileSync } from 'node:fs';
import { TOOL_RUNS } from '../../../src/tools/index.js';
import { makeTranscribe } from '../../../src/tools/transcribe.js';
import { fakeDevices, fakeEngine } from './fake-devices.js';

/**
 * The environment variable that names the transcript JSON the fake runner returns.
 */
export const FAKE_TRANSCRIPT_ENV = 'MYCS_FAKE_TRANSCRIPT';

/**
 * The environment variable that names a file where the fake runner writes the request it got.
 */
export const FAKE_TRANSCRIBE_REQUEST_ENV = 'MYCS_FAKE_TRANSCRIBE_REQUEST';

/*
 * In the test bundle, speech.transcribe runs the real tool around a fake runner and the fake
 * device list (see fake-devices.ts): it starts no uv and downloads no model. It copies the file
 * named by MYCS_FAKE_TRANSCRIPT as the transcript, writes the request it got to
 * MYCS_FAKE_TRANSCRIBE_REQUEST, when set, and reports the fake engine.
 */
TOOL_RUNS['speech.transcribe'] = makeTranscribe(async (request) => {
  const fixture = process.env[FAKE_TRANSCRIPT_ENV];
  if (fixture === undefined) throw new Error(`${FAKE_TRANSCRIPT_ENV} is not set`);
  const requestFile = process.env[FAKE_TRANSCRIBE_REQUEST_ENV];
  if (requestFile !== undefined) writeFileSync(requestFile, JSON.stringify(request));
  copyFileSync(fixture, request.out);
  return fakeEngine(request.device, request.model === 'auto' ? 'small' : request.model);
}, fakeDevices);
