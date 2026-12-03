import { join } from 'node:path';
import { FCPXML_VERSION } from './fcpxml.js';

/**
 * The environment variable that names an FCPXML DTD file to validate against, for a machine
 * where it is not in an app the studio knows.
 */
export const FCPXML_DTD_ENV = 'MYCS_FCPXML_DTD';

/**
 * The file name of the DTD of the FCPXML version that `mycs export` writes.
 */
export const FCPXML_DTD_NAME = `FCPXMLv${FCPXML_VERSION.replace('.', '_')}.dtd`;

/**
 * The places Apple's FCPXML DTD is found: the file `MYCS_FCPXML_DTD` names, else the Interchange
 * framework of Final Cut Pro or iMovie (free) in `/Applications` or `~/Applications` on a Mac.
 * Apple does not publish the DTD on its own, and the studio does not ship it.
 */
export function fcpxmlDtdCandidates(env: NodeJS.ProcessEnv, homedir: string): string[] {
  const inApps = ['Final Cut Pro.app', 'iMovie.app'].flatMap((app) =>
    ['/Applications', join(homedir, 'Applications')].map((dir) =>
      join(
        dir,
        app,
        'Contents/Frameworks/Interchange.framework/Versions/A/Resources',
        FCPXML_DTD_NAME,
      ),
    ),
  );
  const named = env[FCPXML_DTD_ENV];
  return named === undefined || named === '' ? inApps : [named, ...inApps];
}
