import { Command } from 'commander';

/**
 * The package.json version. scripts/build.mjs replaces it with a string literal at build time.
 */
declare const __MYCS_VERSION__: string;

const program = new Command('mycs')
  .description(
    'my-creative-studio: run a creative job the way a studio runs one, from brief to delivery.',
  )
  .version(__MYCS_VERSION__);

await program.parseAsync(process.argv);
