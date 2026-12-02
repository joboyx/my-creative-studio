import { build as buildViewer } from 'vite';
import { bundleCli } from './cli-bundle.mjs';

// The CLI with the tool registry of data/tools.
await bundleCli({ entry: 'src/cli/main.ts', outfile: 'dist/mycs.mjs', toolDirs: ['data/tools'] });

// The studio page ships beside the CLI bundle, in dist/viewer.
await buildViewer({ configFile: 'viewer/vite.config.ts', logLevel: 'warn' });
