import { mkdirSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

/*
 * Writes the JSON Schema files of the run format to schemas/. The schemas live in TypeScript
 * (src/core/schema/), so esbuild bundles the renderer in memory and this script imports it.
 */
const result = await build({
  entryPoints: ['src/core/schema/json-schema.ts'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  write: false,
  logLevel: 'warning',
});
const code = result.outputFiles[0].text;
const { renderJsonSchemas } = await import(
  `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
);

mkdirSync('schemas', { recursive: true });
for (const [name, text] of Object.entries(renderJsonSchemas())) {
  writeFileSync(`schemas/${name}`, text);
  console.log(`wrote schemas/${name}`);
}
