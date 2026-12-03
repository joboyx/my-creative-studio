import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { ARCHIVES, ARCHIVE_URLS } from '../../../src/tools/sources/archives.js';
import { TOOL_RUNS } from '../../../src/tools/index.js';
import { makeReframe, makeSubjectsRunner } from '../../../src/tools/video-reframe.js';
import { VisionUnavailable } from '../../../src/tools/vision-subjects.js';
import { FAKE_UNAVAILABLE_ENV, fakeDevices } from './fake-devices.js';
import { makeVideoSearch } from '../../../src/tools/video-search.js';

/**
 * The environment variable that names the subjects JSON the fake subject finder returns.
 */
export const FAKE_SUBJECTS_ENV = 'MYCS_FAKE_SUBJECTS';

/**
 * The environment variable that holds the frame scores (a JSON array, by frame order) the fake
 * frame scorer returns; a frame past the end scores 0.1.
 */
export const FAKE_FRAME_SCORES_ENV = 'MYCS_FAKE_FRAME_SCORES';

/*
 * In the test bundle, video.reframe and video.search run the real tools around fake model
 * runners: they start no uv and download no model. The archives of source.search and source.get
 * point at the fake server of the test (MYCS_TEST_ARCHIVE_URL, one path prefix per archive), or
 * at a closed local port, so the test bundle never reaches a real archive.
 */
const copySubjects = async (request: { out: string }): Promise<void> => {
  const fixture = process.env[FAKE_SUBJECTS_ENV];
  if (fixture === undefined) throw new Error(`${FAKE_SUBJECTS_ENV} is not set`);
  copyFileSync(fixture, request.out);
};

/*
 * The real choice between the two subject finder paths, around fake paths: both copy the
 * subjects fixture; the Vision path cannot run when MYCS_FAKE_UNAVAILABLE is mps.
 */
TOOL_RUNS['video.reframe'] = makeReframe(
  makeSubjectsRunner({
    vision: async (request) => {
      if (process.env[FAKE_UNAVAILABLE_ENV] === 'mps') {
        throw new VisionUnavailable('swiftc is not installed (xcode-select --install)');
      }
      await copySubjects(request);
    },
    opencv: copySubjects,
  }),
  fakeDevices,
);

TOOL_RUNS['video.search'] = makeVideoSearch(async (request) => {
  const given = JSON.parse(process.env[FAKE_FRAME_SCORES_ENV] ?? '[]') as number[];
  const frames = JSON.parse(readFileSync(request.frames, 'utf8')) as { t: number }[];
  const scores = frames.map((frame, index) => ({ t: frame.t, score: given[index] ?? 0.1 }));
  writeFileSync(request.out, JSON.stringify({ model: 'fake-clip', scores }));
});

const base = process.env['MYCS_TEST_ARCHIVE_URL'] ?? 'http://127.0.0.1:9';
for (const archive of ARCHIVES) ARCHIVE_URLS[archive] = `${base}/${archive}`;
