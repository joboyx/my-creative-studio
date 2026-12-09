import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MACHINE_COMMANDS, REQUIREMENTS, usersOf } from '../src/core/doctor/requirements.js';
import { shippedTools } from './core/registry.js';

/*
 * The studio must declare every program it starts and every model a helper downloads in
 * src/core/doctor/requirements.ts, so mycs doctor, mycs tools and mycs workflow show can say
 * what this machine misses. These tests read the source: a new program, a new start site or a
 * new model download fails here until it is declared.
 */

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

function filesUnder(dir: string, extension: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return filesUnder(path, extension);
    return name.endsWith(extension) ? [path] : [];
  });
}

/*
 * The functions of the studio that start the program named by their first argument, besides the
 * node:child_process functions themselves.
 */
const WRAPPERS = ['runMedia', 'runMediaBytes', 'runHelper', 'spawnTool'];

/*
 * Every start site whose program is not a literal, by `<file>: <first argument>`: the
 * requirements it can start, `wrapper` for a function whose callers name the program (their
 * calls are checked), or `user` for a command the user wrote in the settings.
 */
const DYNAMIC: Record<string, readonly string[] | 'wrapper' | 'user'> = {
  'src/tools/children.ts: command': 'wrapper',
  'src/tools/ffmpeg.ts: command': 'wrapper',
  'src/tools/helper.ts: command': 'wrapper',
  'src/tools/c2pa.ts: command': 'wrapper',
  'src/tools/scene3d/blender.ts: line.command': ['blender'],
  'src/server/tunnel.ts: kind': ['cloudflared', 'tailscale'],
  'src/core/doctor/probe.ts: command': 'wrapper',
  'src/core/accel.ts: command': 'wrapper',
  'src/core/devices.ts: command': 'wrapper',
  'src/tools/timeline-check.ts: command': 'wrapper',
  'src/tools/vision-subjects.ts: swiftc': ['swiftc'],
  'src/tools/vision-subjects.ts: binary': ['vision-subjects'],
  'src/core/hooks/start.ts: process.execPath': ['node'],
  'src/cli/commands/batch.ts: process.execPath': ['node'],
  'src/tools/bench/video.ts: line.command': ['blender'],
  'src/core/hooks/runner.ts: job.command': 'user',
  'src/core/share/targets.ts: command': 'user',
  'src/core/keys.ts: sources.keysCommand': 'user',
};

interface StartSite {
  file: string;
  /**
   * The program name of a literal first argument, else undefined.
   */
  program?: string;
  /**
   * The first argument as written.
   */
  argument: string;
}

/*
 * The start sites of one source file: the calls of the node:child_process functions it imports
 * and of the wrappers, and the literal calls of a command runner (`run('ffmpeg', …)`,
 * `probe.run(…)`), whose non-literal calls are the runner's own plumbing.
 */
function startSites(path: string): StartSite[] {
  const text = readFileSync(path, 'utf8');
  const file = relative(repoRoot, path).split('\\').join('/');
  const imported = [
    ...text.matchAll(/import\s*\{([^}]*)\}\s*from\s*'node:child_process'/g),
  ].flatMap((match) =>
    (match[1] ?? '')
      .split(',')
      .map((name) => name.replace(/\btype\b/, '').trim())
      .filter((name) => name !== '' && !/^[A-Z]/.test(name)),
  );
  const names = [...imported, ...WRAPPERS].join('|');
  const sites: StartSite[] = [];
  for (const match of text.matchAll(
    new RegExp(`(?<![.\\w])(?:${names})\\(\\s*([^,)]+?)\\s*[,)]`, 'g'),
  )) {
    const argument = (match[1] ?? '').trim();
    if (/^function\b|^\w+:/.test(argument)) continue;
    const literal = /^'([^']+)'$/.exec(argument)?.[1];
    sites.push({ file, argument, ...(literal === undefined ? {} : { program: literal }) });
  }
  for (const match of text.matchAll(/\brun\(\s*'([^']+)'/g)) {
    sites.push({ file, argument: `'${match[1]}'`, program: match[1] });
  }
  return sites;
}

const SOURCES = filesUnder(join(repoRoot, 'src'), '.ts');
const SITES = SOURCES.flatMap(startSites);
const COMMANDS = new Map(
  REQUIREMENTS.flatMap((item) =>
    item.program === undefined ? [] : [[item.program.command, item.id] as const],
  ),
);
const IDS = new Set(REQUIREMENTS.map((item) => item.id));

describe('every program the code starts is a declared requirement', () => {
  it('finds the start sites it checks', () => {
    // A scan that finds nothing proves nothing: these are known start sites.
    const programs = new Set(
      SITES.flatMap((site) => (site.program === undefined ? [] : [site.program])),
    );
    expect([...programs].sort()).toEqual([
      'c2patool',
      'ffmpeg',
      'ffprobe',
      'npm',
      'nvidia-smi',
      'say',
      'sysctl',
      'taskkill',
      'uv',
      'xmllint',
    ]);
  });

  it('declares each literal program as a requirement or a machine command', () => {
    const undeclared = SITES.filter(
      (site) =>
        site.program !== undefined &&
        !COMMANDS.has(site.program) &&
        MACHINE_COMMANDS[site.program] === undefined,
    ).map((site) => `${site.file}: ${site.program}`);

    expect(undeclared).toEqual([]);
  });

  it('lists each start site of a program that is not a literal, and no site that is gone', () => {
    const dynamic = [
      ...new Set(
        SITES.filter((site) => site.program === undefined).map(
          (site) => `${site.file}: ${site.argument}`,
        ),
      ),
    ];

    expect(dynamic.filter((key) => DYNAMIC[key] === undefined)).toEqual([]);
    expect(Object.keys(DYNAMIC).filter((key) => !dynamic.includes(key))).toEqual([]);
    for (const value of Object.values(DYNAMIC)) {
      if (Array.isArray(value)) for (const id of value) expect(IDS).toContain(id);
    }
  });

  it('starts every declared program somewhere', () => {
    const started = new Set([
      ...SITES.flatMap((site) =>
        site.program === undefined ? [] : [COMMANDS.get(site.program) ?? site.program],
      ),
      ...Object.values(DYNAMIC).flatMap((value) => (Array.isArray(value) ? value : [])),
    ]);
    const programs = REQUIREMENTS.filter((item) => item.kind === 'program').map((item) => item.id);

    expect(programs.filter((id) => !started.has(id))).toEqual([]);
  });

  it('declares the programs the Python helpers start', () => {
    const programs = filesUnder(join(repoRoot, 'python'), '.py').flatMap((path) => [
      ...[
        ...readFileSync(path, 'utf8').matchAll(
          /subprocess\.(?:run|Popen|call|check_call|check_output)\(\s*\[\s*"([^"]+)"/g,
        ),
      ].map((match) => match[1] ?? ''),
    ]);

    expect([...new Set(programs)].sort()).toEqual(['ffmpeg']);
    expect(programs.filter((program) => !COMMANDS.has(program))).toEqual([]);
  });
});

describe('every model a helper downloads is a declared requirement', () => {
  const DOWNLOAD = /hf_hub_download|download_model|urlretrieve|get_model\(|new_session\(/;

  it('names each downloading Python helper in a model requirement', () => {
    const downloading = filesUnder(join(repoRoot, 'python'), '.py')
      .filter((path) => DOWNLOAD.test(readFileSync(path, 'utf8')))
      .map((path) => relative(join(repoRoot, 'python'), path).split('\\').join('/'))
      .sort();
    const declared = new Set(
      REQUIREMENTS.flatMap((item) => (item.cache === undefined ? [] : [item.cache.script])),
    );

    expect(downloading).toEqual([
      'frame_search.py',
      'image_tools.py',
      'separate.py',
      'transcribe.py',
    ]);
    expect(downloading.filter((script) => !declared.has(script))).toEqual([]);
    expect([...declared].filter((script) => !downloading.includes(script))).toEqual([]);
  });
});

describe('the registry names only declared requirements, and each requirement has a user', () => {
  const tools = shippedTools();

  it('names a declared requirement in every requires and optional of the registry', () => {
    const unknown = tools.flatMap((tool) =>
      [...tool.requires, ...(tool.optional ?? [])]
        .filter((id) => !IDS.has(id))
        .map((id) => `${tool.id}: ${id}`),
    );
    const both = tools.flatMap((tool) =>
      tool.requires
        .filter((id) => (tool.optional ?? []).includes(id))
        .map((id) => `${tool.id}: ${id}`),
    );

    expect(unknown).toEqual([]);
    expect(both).toEqual([]);
  });

  it('gives every requirement a tool or a command that uses it', () => {
    const unused = REQUIREMENTS.filter((item) => {
      const users = usersOf(item, tools);
      return users.needed_by.length === 0 && users.optional_for.length === 0;
    }).map((item) => item.id);

    expect(unused).toEqual([]);
  });

  it('keeps requirement ids unique', () => {
    expect(IDS.size).toBe(REQUIREMENTS.length);
  });
});
