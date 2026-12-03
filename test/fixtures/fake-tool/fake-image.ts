import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { TOOL_RUNS } from '../../../src/tools/index.js';
import { makeCutout, makeUpscale } from '../../../src/tools/image/local-edit.js';
import type { ImageRunner } from '../../../src/tools/image/python.js';
import { fakeDevices, fakeEngine } from './fake-devices.js';

/**
 * The environment variable that names a file where the fake image runner writes the request it
 * got.
 */
export const FAKE_IMAGE_REQUEST_ENV = 'MYCS_FAKE_IMAGE_REQUEST';

/*
 * In the test bundle, image.cutout and image.upscale run the real tools around a fake runner: it
 * starts no uv and downloads no model. With ffmpeg, the cutout keeps a centred ellipse of the
 * source opaque and makes the rest transparent; the upscale scales with Lanczos. It writes the
 * request it got to MYCS_FAKE_IMAGE_REQUEST, when set.
 */
const fakeRunner: ImageRunner = async (request) => {
  const requestFile = process.env[FAKE_IMAGE_REQUEST_ENV];
  if (requestFile !== undefined) writeFileSync(requestFile, JSON.stringify(request));
  const filter =
    request.command === 'cutout'
      ? "format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(pow((X-W/2)/(W/4),2)+pow((Y-H/2)/(H/4),2),1),255,0)'"
      : `scale=iw*${request.scale}:ih*${request.scale}:flags=lanczos`;
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-i',
    request.image,
    '-vf',
    filter,
    '-frames:v',
    '1',
    '-update',
    '1',
    request.out,
  ]);
  return fakeEngine(request.device);
};

TOOL_RUNS['image.cutout'] = makeCutout(fakeRunner, fakeDevices);
TOOL_RUNS['image.upscale'] = makeUpscale(fakeRunner, fakeDevices);
