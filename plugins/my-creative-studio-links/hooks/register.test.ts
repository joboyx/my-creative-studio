import { expect, mock, test } from 'claude-code/testing';
import type { Engine } from 'claude-code/testing';
import type { HttpResponse, On } from 'claude-code';

const CWD = '/work';
const DEMO = '/work/demo-project';
const DEMO_URL = 'http://127.0.0.1:4321';
const TEASER = '/work/teaser';
const TEASER_URL = 'http://127.0.0.1:4400';
const LIVE_ROW = '· run r2 · Launch cut';
const STOPPED_ROW = `🎬 demo-project · studio stopped · start it: mycs serve --project ${DEMO}`;
const COMPOSER = {
  origin: { kind: 'composer' },
  presentation: { isFullscreen: false, columns: 120 },
} as const;
const BAND = {
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const;

type Bootstrap = {
  project: { dir: string; name: string };
  runs: { id: string; title: string; started_at: string }[];
};

type World = {
  toasts: string[];
  runs: (readonly string[])[];
  // Every path the plugin read or checked, and every URL it fetched.
  files: string[];
  fetched: string[];
  commands: { name: string; argumentHint?: string }[];
  // The folders that hold `.my-creative-studio/`.
  projectDirs: Set<string>;
  // The `serve.json` text of each project folder that has one.
  serveFiles: Map<string, string>;
  // What `/api/bootstrap` answers at each origin; a missing origin refuses the connection.
  pages: Map<string, Bootstrap>;
  // The session folder `$.session.cwd()` answers.
  cwd: string;
  // Symbolic links to folders: the link's path and the real path it leads to.
  links: Map<string, string>;
};

type Options = { kernel?: string; env?: Record<string, string> };

// The engine beneath the plugin: a disk with project folders and serve files, the studio
// pages by origin, and Bash that prints nothing.
function world(on: On, options: Options = {}): World {
  const seen: World = {
    toasts: [],
    runs: [],
    files: [],
    fetched: [],
    commands: [],
    projectDirs: new Set([DEMO, TEASER]),
    serveFiles: new Map(),
    pages: new Map(),
    cwd: CWD,
    links: new Map(),
  };
  mock.env(on, options.env ?? {});
  on('session.cwd', () => ({ value: seen.cwd }));
  on('tool.call', { tool: 'Bash' }, () => {
    const result = { stdout: '', stderr: '', interrupted: false };
    return { result, text: '' };
  });
  on('fs.exists', ($, e) => {
    seen.files.push(e.path);
    return { value: seen.projectDirs.has(e.path.replace(/\/\.my-creative-studio$/, '')) };
  });
  on('fs.read', ($, e) => {
    seen.files.push(e.path);
    const text = seen.serveFiles.get(e.path.replace(/\/\.my-creative-studio\/serve\.json$/, ''));
    return text === undefined ? { deny: `${e.path}: ENOENT` } : { value: text };
  });
  on('fs.stat', ($, e) => {
    seen.files.push(e.path);
    const link = [...seen.links].find(([from]) => e.path === from || e.path.startsWith(`${from}/`));
    const realPath = link === undefined ? e.path : `${link[1]}${e.path.slice(link[0].length)}`;
    const stat = { kind: 'dir', size: 0, mtimeMs: 0, isLink: link !== undefined } as const;
    return { value: e.resolve ? { ...stat, realPath } : stat };
  });
  on('http.fetch', ($, e) => {
    seen.fetched.push(e.url);
    const page = seen.pages.get(e.url.replace(/\/api\/bootstrap$/, ''));
    if (page === undefined) {
      return { deny: 'connect ECONNREFUSED' };
    }
    const response: HttpResponse = {
      status: 200,
      ok: true,
      headers: {},
      text: JSON.stringify({ ...page, events: [], assets: [], workflows: {}, version: '0.1.4' }),
    };
    return { value: response };
  });
  on('ui.toast', ($, e) => {
    seen.toasts.push(e.text);
    return { value: undefined };
  });
  on('process.run', ($, e) => {
    seen.runs.push(e.argv);
    return {
      value: {
        exitCode: 0,
        stdout: e.argv[0] === 'uname' ? (options.kernel ?? 'Linux') : '',
        stderr: '',
        isStdoutTruncated: false,
        isStderrTruncated: false,
      },
    };
  });
  // The band below the plugin's: another mod's band, or the engine's own.
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Text } = $.ui.resolve(e);
    return Text({ children: 'band below' });
  });
  on('command.register', ($, e) => {
    seen.commands.push({ name: e.name, argumentHint: e.argumentHint });
    return { value: { command: e.name } };
  });
  on('session.start', ($, e) => ({ cwd: e.cwd }));
  return seen;
}

// The demo project's studio page runs at DEMO_URL with two runs.
function serveDemo(seen: World) {
  seen.serveFiles.set(DEMO, JSON.stringify({ url: DEMO_URL, pid: 4242, started_at: 'x' }));
  seen.pages.set(DEMO_URL, {
    project: { dir: DEMO, name: 'demo-project' },
    runs: [
      { id: 'r1', title: 'First pass', started_at: '2026-01-01T09:00:00.000Z' },
      { id: 'r2', title: 'Launch cut', started_at: '2026-01-02T09:00:00.000Z' },
    ],
  });
}

async function bash($: Engine, command: string) {
  return $.tool.call({ tool: 'Bash', command });
}

async function runLinks($: Engine, args: string) {
  return (await $.command.run({ command: 'my-creative-studio-links', args, ...COMPOSER })).text;
}

async function mountBand($: Engine) {
  return $.ui.mount({ plugin: 'my-creative-studio-links', surface: 'terminal', ...BAND });
}

// The band's rows as text, top to bottom: a live row's parts joined by spaces.
async function bandRows($: Engine): Promise<string[]> {
  const ui = await mountBand($);
  const rows = await ui.findAll({ type: 'Text', text: /🎬/ });
  const links = await ui.findAll({ type: 'Markdown' });
  const runs = await ui.findAll({ type: 'Text', text: /^· run / });
  await ui.unmount();
  return [
    ...rows.filter((row) => row.text !== '🎬').map((row) => row.text ?? ''),
    ...links.map((link) => link.text ?? ''),
    ...runs.map((run) => run.text ?? ''),
  ];
}

test('a mycs call with --project draws the live row of that project', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on);
  serveDemo(seen);

  await bash($, `mycs status --project ${DEMO}`);
  await clock.settle();

  const ui = await mountBand($);
  expect((await ui.find({ type: 'Markdown', key: `name-${DEMO}` }))?.text).toBe(
    `[demo-project](${DEMO_URL})`,
  );
  expect((await ui.find({ type: 'Text', text: /^· run / }))?.text).toBe(LIVE_ROW);
  expect((await ui.find({ type: 'Markdown', key: `link-${DEMO}` }))?.text).toBe(
    `[127.0.0.1:4321](${DEMO_URL})`,
  );
  expect(await ui.find({ text: 'band below' })).toBeDefined();
  expect(seen.fetched).toEqual([`${DEMO_URL}/api/bootstrap`]);
  expect(seen.toasts).toEqual([]);
});

test('a live row stays one line: the link follows the name and only the run title is cut', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on);
  serveDemo(seen);

  await bash($, `mycs status --project ${DEMO}`);
  await clock.settle();

  const ui = await mountBand($);
  const links = await ui.findAll({ type: 'Markdown' });
  expect(links.map((link) => link.text)).toEqual([
    `[demo-project](${DEMO_URL})`,
    `[127.0.0.1:4321](${DEMO_URL})`,
  ]);
  const run = await ui.find({ type: 'Text', text: /^· run / });
  expect(run?.props.wrap).toBe('truncate-end');
  await ui.unmount();
});

test('--project=<dir>, a relative --project and an env prefix track the project', async ($, on) => {
  const clock = mock.clock(on);
  world(on);

  await bash($, `mycs gate wait --project=${DEMO} --timeout 1`);
  await clock.settle();
  expect(await bandRows($)).toEqual([STOPPED_ROW]);

  await bash($, 'MY_CREATIVE_STUDIO_HOME=/tmp/home mycs status --project teaser --json');
  await clock.settle();
  expect(await bandRows($)).toEqual([
    `🎬 teaser · studio stopped · start it: mycs serve --project ${TEASER}`,
    STOPPED_ROW,
  ]);
});

test('cd <dir> && mycs status tracks the folder it moved to', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on);
  serveDemo(seen);
  seen.cwd = '/home/someone';

  await bash($, `cd ${DEMO} && mycs status`);
  await clock.settle();

  expect(await bandRows($)).toEqual([
    `[demo-project](${DEMO_URL})`,
    `[127.0.0.1:4321](${DEMO_URL})`,
    LIVE_ROW,
  ]);
});

test('a relative cd resolves against the session folder, and a plain mycs uses the cwd', async ($, on) => {
  const clock = mock.clock(on);
  world(on);

  await bash($, 'cd demo-project/sources/.. && mycs say "cut ready"');
  await clock.settle();
  expect(await bandRows($)).toEqual([STOPPED_ROW]);

  const seen2 = await runLinks($, 'list');
  expect(seen2).toBe(`🎬 demo-project · studio stopped · ${DEMO}`);
});

test('a launcher path, also after a shell keyword, tracks the project', async ($, on) => {
  const clock = mock.clock(on);
  world(on);

  await bash($, `/opt/tools/my-creative-studio/bin/mycs status --project ${DEMO}`);
  await bash(
    $,
    `if true; then "$HOME/skills/my-creative-studio/scripts/mycs" run video.probe --project ${TEASER}; fi`,
  );
  await clock.settle();

  expect(await runLinks($, 'list')).toBe(
    [`🎬 teaser · studio stopped · ${TEASER}`, `🎬 demo-project · studio stopped · ${DEMO}`].join(
      '\n',
    ),
  );
});

test('a launcher held in a variable set earlier in the line tracks the project', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on);
  seen.cwd = '/home/dev';
  const launcher = '/home/dev/.agent/skills/my-creative-studio/scripts/mycs';

  await bash(
    $,
    `cd ${DEMO}; M=${launcher}; $M stage W2 >/dev/null; $M run speech.transcribe --source as_1`,
  );
  await clock.settle();
  expect(await runLinks($, 'list')).toBe(`🎬 demo-project · studio stopped · ${DEMO}`);

  await bash($, `M=${launcher}; "$M" status --project ${TEASER}`);
  await clock.settle();
  expect(await runLinks($, 'list')).toBe(
    [`🎬 teaser · studio stopped · ${TEASER}`, `🎬 demo-project · studio stopped · ${DEMO}`].join(
      '\n',
    ),
  );
  expect(seen.files).not.toContain('/home/dev/.my-creative-studio');
});

test('the ${NAME} form of a launcher variable tracks the project', async ($, on) => {
  const clock = mock.clock(on);
  world(on);

  await bash(
    $,
    `M="/opt/skills/my-creative-studio/scripts/mycs" && "\${M}" status --project ${DEMO}`,
  );
  await clock.settle();

  expect(await bandRows($)).toEqual([STOPPED_ROW]);
});

test('a bare launcher assignment, or a variable that holds a folder, tracks nothing', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on);
  seen.cwd = DEMO;

  await bash($, 'M=/opt/skills/my-creative-studio/scripts/mycs');
  await bash($, `P=${DEMO}; ls $P`);
  await clock.settle();

  expect(seen.files).toEqual([]);
  expect(await runLinks($, 'list')).toBe('No studio projects used in this session yet.');
});

test('mycs init <dir> tracks the new folder', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on);
  seen.projectDirs.add('/work/launch-cut');

  await bash($, 'mycs init launch-cut --project /work/other');
  await clock.settle();

  expect(await runLinks($, 'list')).toBe('🎬 launch-cut · studio stopped · /work/launch-cut');
});

test('mycs as a word in another command, or a folder with no project, tracks nothing', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on);

  await bash($, 'git -C /x/my-creative-studio status');
  await bash($, 'grep mycs notes.txt');
  await bash($, `echo mycs status --project ${DEMO}`);
  await clock.settle();
  expect(seen.files).toEqual([]);

  await bash($, 'mycs status --project /work/not-a-project');
  await clock.settle();

  expect(await bandRows($)).toEqual([]);
  expect(await runLinks($, 'list')).toBe('No studio projects used in this session yet.');
});

test('a serve.json whose server is gone, or answers for another project, draws the stopped row', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on);
  seen.serveFiles.set(DEMO, JSON.stringify({ url: DEMO_URL, pid: 4242, started_at: 'x' }));

  await bash($, `mycs status --project ${DEMO}`);
  await clock.settle();
  expect(await bandRows($)).toEqual([STOPPED_ROW]);

  seen.pages.set(DEMO_URL, { project: { dir: TEASER, name: 'teaser' }, runs: [] });
  await clock.advance(15_000);
  expect(await bandRows($)).toEqual([STOPPED_ROW]);
  expect(seen.toasts).toEqual([]);
});

test('a live page with no run leaves out the run part', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on);
  seen.serveFiles.set(TEASER, JSON.stringify({ url: TEASER_URL, pid: 1, started_at: 'x' }));
  seen.pages.set(TEASER_URL, { project: { dir: TEASER, name: 'teaser' }, runs: [] });

  await bash($, `mycs status --project ${TEASER}`);
  await clock.settle();

  expect(await bandRows($)).toEqual([`[teaser](${TEASER_URL})`, `[127.0.0.1:4400](${TEASER_URL})`]);
  expect(await runLinks($, 'list')).toBe(`🎬 teaser · ${TEASER_URL} · ${TEASER}`);
});

test('a page that reports the real path of a symlinked project folder draws the live row', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on);
  const linked = '/tmp/demo-project';
  seen.links.set('/tmp', '/private/tmp');
  seen.projectDirs.add(linked);
  seen.serveFiles.set(linked, JSON.stringify({ url: DEMO_URL, pid: 4242, started_at: 'x' }));
  seen.pages.set(DEMO_URL, {
    project: { dir: '/private/tmp/other-project', name: 'other' },
    runs: [],
  });

  await bash($, `mycs status --project ${linked}`);
  await clock.settle();
  expect(await bandRows($)).toEqual([
    `🎬 demo-project · studio stopped · start it: mycs serve --project ${linked}`,
  ]);

  seen.pages.set(DEMO_URL, {
    project: { dir: '/private/tmp/demo-project', name: 'demo-project' },
    runs: [],
  });
  expect(await runLinks($, 'refresh')).toBe('Probed 1 project: 1 live, 0 stopped.');
  expect(await bandRows($)).toEqual([
    `[demo-project](${DEMO_URL})`,
    `[127.0.0.1:4321](${DEMO_URL})`,
  ]);
  expect(await runLinks($, 'list')).toBe(`🎬 demo-project · ${DEMO_URL} · ${linked}`);
});

test('a studio that goes from live to stopped toasts once', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on);
  serveDemo(seen);
  await $.session.start({ cwd: '/home/someone', surface: 'terminal', isInteractive: true });
  await bash($, `mycs status --project ${DEMO}`);
  await clock.settle();

  await clock.advance(15_000);
  expect(seen.toasts).toEqual([]);

  seen.serveFiles.delete(DEMO);
  await clock.advance(15_000);
  expect(seen.toasts).toEqual(['🎬 demo-project studio stopped']);
  expect(await bandRows($)).toEqual([STOPPED_ROW]);

  await clock.advance(45_000);
  expect(seen.toasts).toEqual(['🎬 demo-project studio stopped']);

  // Started again, the next probe draws the live row.
  serveDemo(seen);
  await clock.advance(15_000);
  expect((await bandRows($))[0]).toBe(`[demo-project](${DEMO_URL})`);
});

test('with no tracked project there is no band and no file or network access', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on);
  await $.session.start({ cwd: '/home/someone', surface: 'terminal', isInteractive: true });
  await clock.settle();
  // The one check whether the session folder is a project.
  expect(seen.files).toEqual(['/home/someone/.my-creative-studio']);

  await bash($, 'ls -la');
  await clock.advance(60_000);
  expect(await runLinks($, 'refresh')).toBe('No studio projects used in this session yet.');

  expect(seen.files).toEqual(['/home/someone/.my-creative-studio']);
  expect(seen.fetched).toEqual([]);
  const ui = await mountBand($);
  expect(await ui.find({ text: /🎬/ })).toBeUndefined();
  expect(await ui.find({ text: 'band below' })).toBeDefined();
});

test('a session that starts inside a project tracks it and registers the command', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on);
  serveDemo(seen);

  await $.session.start({ cwd: DEMO, surface: 'terminal', isInteractive: true });
  await clock.settle();

  expect(seen.commands).toEqual([
    {
      name: 'my-creative-studio-links',
      argumentHint: '[list | refresh | open <project> | add <dir>]',
    },
  ]);
  expect((await bandRows($))[0]).toBe(`[demo-project](${DEMO_URL})`);
});

test('a plain click on the name or the link opens the page in the host browser', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on, { kernel: 'Darwin' });
  serveDemo(seen);
  await bash($, `mycs status --project ${DEMO}`);
  await clock.settle();

  const ui = await mountBand($);
  await ui.press({ key: `name-${DEMO}`, link: { href: DEMO_URL } });
  await ui.press({ key: `link-${DEMO}`, link: { href: DEMO_URL } });

  expect(seen.runs).toEqual([
    ['uname', '-s'],
    ['open', DEMO_URL],
    ['uname', '-s'],
    ['open', DEMO_URL],
  ]);
});

test('on Linux the click uses $BROWSER when set, else xdg-open', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on, { env: { BROWSER: 'wslview' } });
  serveDemo(seen);
  await bash($, `mycs status --project ${DEMO}`);
  await clock.settle();

  expect(await runLinks($, 'open demo-project')).toBe('Opened demo-project in the browser.');
  expect(seen.runs).toEqual([
    ['uname', '-s'],
    ['wslview', DEMO_URL],
  ]);
});

test('open finds a project by name or folder name; a stopped one names the start command', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on);
  serveDemo(seen);
  await bash($, `mycs status --project ${DEMO} && mycs status --project ${TEASER}`);
  await clock.settle();

  expect(await runLinks($, `open ${DEMO}`)).toBe('Opened demo-project in the browser.');
  expect(seen.runs).toEqual([
    ['uname', '-s'],
    ['xdg-open', DEMO_URL],
  ]);
  seen.runs.length = 0;

  expect(await runLinks($, 'open teaser')).toBe(
    `The studio of teaser is stopped. Start it: mycs serve --project ${TEASER}`,
  );
  expect(await runLinks($, 'open other')).toBe('No project other in the band.');
  expect(await runLinks($, 'open')).toBe('Usage: /my-creative-studio-links open <project>');
  expect(seen.runs).toEqual([]);
});

test('add tracks a project by hand, once, and only a studio project', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on);
  serveDemo(seen);

  expect(await runLinks($, 'add demo-project')).toBe(`Added demo-project to the band: ${DEMO_URL}`);
  expect(await runLinks($, `add ${TEASER}`)).toBe('Added teaser to the band: studio stopped.');
  expect(await runLinks($, `add ${DEMO}/`)).toBe(`${DEMO} is already in the band.`);
  expect(await runLinks($, 'add /work/plain')).toBe(
    '/work/plain is not a studio project (no .my-creative-studio folder).',
  );
  expect(await runLinks($, 'add')).toBe('Usage: /my-creative-studio-links add <dir>');
  await clock.settle();

  expect(await runLinks($, 'list')).toBe(
    [
      `🎬 teaser · studio stopped · ${TEASER}`,
      `🎬 demo-project · run r2 · Launch cut · ${DEMO_URL} · ${DEMO}`,
    ].join('\n'),
  );
});

test('refresh probes now and counts live and stopped projects', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on);
  await runLinks($, `add ${DEMO}`);
  await runLinks($, `add ${TEASER}`);
  expect(await bandRows($)).toContain(STOPPED_ROW);

  serveDemo(seen);
  expect(await runLinks($, 'refresh')).toBe('Probed 2 projects: 1 live, 1 stopped.');
  await clock.settle();
  expect(await bandRows($)).toContain(`[demo-project](${DEMO_URL})`);
});

test('the bare command hides and shows the band; an unknown subcommand prints the usage', async ($, on) => {
  const clock = mock.clock(on);
  const seen = world(on);
  serveDemo(seen);
  await bash($, `mycs status --project ${DEMO}`);
  await clock.settle();

  expect(await runLinks($, '  ')).toBe(
    'Studio links band hidden. /my-creative-studio-links shows it again.',
  );
  let ui = await mountBand($);
  expect(await ui.find({ type: 'Markdown' })).toBeUndefined();
  expect(await ui.find({ text: 'band below' })).toBeDefined();
  await ui.unmount();

  expect(await runLinks($, 'close demo')).toBe(
    'Unknown subcommand close. Usage: /my-creative-studio-links [list | refresh | open <project> | add <dir>]',
  );

  expect(await runLinks($, '')).toBe('Studio links band shown above the prompt.');
  ui = await mountBand($);
  expect((await ui.find({ type: 'Markdown', key: `name-${DEMO}` }))?.text).toBe(
    `[demo-project](${DEMO_URL})`,
  );
});
