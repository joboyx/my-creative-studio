import { atom, read, update } from 'claude-code';
import type { EngineInterface, Register } from 'claude-code';

import type { StudioProject } from '../types';

// The studio's own folder in a project folder: the CLI counts a folder as a project only when
// it holds this one.
const STUDIO_DIR = '.my-creative-studio';
// What `mycs serve` writes while its server runs, and removes on a clean stop.
const SERVE_FILE = `${STUDIO_DIR}/serve.json`;
const PROBE_MS = 15_000;
const PROBE_TIMEOUT_MS = 1_000;

// Where one command of a Bash line ends and the next begins.
const COMMAND_SEPARATOR = /&&|\|\||[;|\n(`]/;
// Shell keywords that can open a command inside a loop or branch (`do`, `then`, …).
const KEYWORDS = String.raw`(?:(?:do|then|else|elif|if|while|until|time|exec|!|\{)\s+)*`;
// A command's program word, after any shell keywords and `NAME=value` prefixes, and the rest.
const COMMAND = new RegExp(String.raw`^\s*${KEYWORDS}(?:\w+=\S*\s+)*(\S+)(.*)$`, 's');
// A program that is the studio CLI by name, or a launcher path to it (`…/bin/mycs`).
const LAUNCHER = /^(?:[^\s"']*\/)?(?:mycs|my-creative-studio)$/;
// The value of a launcher variable: only its ending counts, as `$HOME` or `~` stay unexpanded.
const LAUNCHER_VALUE = /(?:^|\/)(?:mycs|my-creative-studio)$/;
// A statement that only sets shell variables: `M=/x/mycs` or `export M="$HOME/…/mycs"`.
const ASSIGNMENTS = new RegExp(
  String.raw`^\s*${KEYWORDS}(?:export\s+)?(?:\w+=(?:"[^"]*"|'[^']*'|[^\s"']*)(?:\s+|$))+$`,
);
const ASSIGNMENT = /(\w+)=("[^"]*"|'[^']*'|[^\s"']*)/g;
// A whole word that is one variable: `$NAME` or `${NAME}`.
const VARIABLE = /^\$(?:\{(\w+)\}|(\w+))$/;

const ARGUMENT_HINT = '[list | refresh | open <project> | add <dir>]';
const NO_PROJECTS = 'No studio projects used in this session yet.';

const projects = atom({ plugin: 'my-creative-studio-links', key: 'projects' } as const, []);
const isHidden = atom({ plugin: 'my-creative-studio-links', key: 'isHidden' } as const, false);

type $ = EngineInterface;

// What a live studio page reports about itself, from `/api/bootstrap`.
type Live = Required<Pick<StudioProject, 'name' | 'url'>> &
  Pick<StudioProject, 'runId' | 'runTitle'>;
type Bootstrap = {
  project?: { dir?: string; name?: string };
  runs?: { id: string; title: string }[];
};

/**
 * Registers `/my-creative-studio-links` (the band toggle, `list`, `refresh`, `open <project>`
 * and `add <dir>`), the tracking of the studio projects this session used (Bash calls of the
 * `mycs` CLI and the session folder), the 15 s probe of each project's studio page, and the
 * band above the prompt.
 */
export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'my-creative-studio-links',
      description:
        "Show or hide the band of this session's studio pages; list prints them all; refresh probes them now; open <project> opens one in the browser; add <dir> tracks a project by hand",
      argumentHint: ARGUMENT_HINT,
    });
    $.clock.every(PROBE_MS, () => void probeAll($));
    await track($, e.cwd);

    return next(e);
  });

  on('tool.call', async ($, e, next) => {
    // The cwd the command starts in: a `cd` in the line moves the session's after it ran.
    const cwd = e.tool === 'Bash' ? await $.session.cwd() : '';
    const ran = await next(e);
    if (e.tool !== 'Bash' || ran.deny !== undefined) {
      return ran;
    }

    for (const dir of studioDirs(e.command, cwd)) {
      await track($, dir);
    }

    return ran;
  }).catch(($, e, next) => next(e));

  on('command.run', { command: 'my-creative-studio-links' }, async ($, e) => {
    const [, verb = '', arg = ''] = /^(\S*)\s*(.*)$/s.exec(e.args.trim()) ?? [];

    if (verb === 'list') {
      return { text: await listText($) };
    }

    if (verb === 'refresh') {
      return { text: await refreshText($) };
    }

    if (verb === 'open') {
      return { text: await openText($, arg) };
    }

    if (verb === 'add') {
      return { text: await addText($, arg) };
    }

    if (verb) {
      return {
        text: `Unknown subcommand ${verb}. Usage: /my-creative-studio-links ${ARGUMENT_HINT}`,
      };
    }

    const hidden = await update($, isHidden, (was) => !was);
    return {
      text: hidden
        ? 'Studio links band hidden. /my-creative-studio-links shows it again.'
        : 'Studio links band shown above the prompt.',
    };
  });

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const list = await read($, projects);
    if (e.props.hasSurvey || list.length === 0 || (await read($, isHidden))) {
      return next(e);
    }

    // Only one tree shows, and other bands draw here too: stack on what is below.
    const below = await next(e);
    const band = drawBand($, e, list);
    const { Box } = $.ui.resolve(e);

    return below.type === 'engine' ? (
      band
    ) : (
      <Box flexDirection="column">
        {band}
        {below}
      </Box>
    );
  });
};

// ---- band ----

function drawBand($: $, e: Parameters<$['ui']['resolve']>[0], list: StudioProject[]) {
  const { Box, Text, Markdown } = $.ui.resolve(e);

  const link = (key: string, label: string, url: string) => (
    <Box flexShrink={0} height={1} overflow="hidden">
      <Markdown
        key={key}
        text={`[${escapeLabel(label)}](${url})`}
        onLinkPress={(pressed) => void openUrl($, pressed.href)}
      />
    </Box>
  );

  // One line per project, also in a narrow pane: the name and the link keep their width, and
  // only the run title is cut with an ellipsis.
  const row = (project: StudioProject) => {
    if (!project.isLive || project.url === undefined) {
      return (
        <Text key={project.dir} dimColor wrap="truncate-end">
          {stoppedText(project)}
        </Text>
      );
    }

    return (
      <Box key={project.dir} gap={1} height={1} overflow="hidden">
        <Box flexShrink={0}>
          <Text>🎬</Text>
        </Box>
        {link(`name-${project.dir}`, nameOf(project), project.url)}
        {link(`link-${project.dir}`, hostOf(project.url), project.url)}
        {project.runId !== undefined && (
          <Box flexShrink={1} minWidth={0}>
            <Text dimColor wrap="truncate-end">
              {runText(project)}
            </Text>
          </Box>
        )}
      </Box>
    );
  };

  return <Box flexDirection="column">{list.map(row)}</Box>;
}

// `· run <id> · <title>` of the newest run.
function runText(project: StudioProject): string {
  return `· run ${project.runId} · ${project.runTitle ?? ''}`.trimEnd();
}

function stoppedText(project: StudioProject): string {
  return `🎬 ${baseName(project.dir)} · studio stopped · start it: mycs serve --project ${project.dir}`;
}

/**
 * Opens a URL in the host's default browser: `open` on macOS, else `$BROWSER` when set (WSL
 * sets it to the Windows browser), else `xdg-open`.
 */
async function openUrl($: $, url: string): Promise<void> {
  const kernel = await $.process.run(['uname', '-s']);
  const browser = (await $.env.get('BROWSER'))?.trim();
  const argv = kernel.stdout.toLowerCase().includes('darwin')
    ? ['open', url]
    : [browser || 'xdg-open', url];
  await $.process.run(argv, { timeoutMs: 10_000 });
}

// ---- command ----

// `list`: each tracked project with its state, as text.
async function listText($: $): Promise<string> {
  const list = await read($, projects);
  if (list.length === 0) {
    return NO_PROJECTS;
  }

  return list
    .map((project) =>
      project.isLive && project.url !== undefined
        ? [
            `🎬 ${nameOf(project)}`,
            project.runId === undefined ? '' : runText(project).slice(2),
            project.url,
            project.dir,
          ]
            .filter(Boolean)
            .join(' · ')
        : `🎬 ${baseName(project.dir)} · studio stopped · ${project.dir}`,
    )
    .join('\n');
}

// `refresh`: the 15 s probe, now.
async function refreshText($: $): Promise<string> {
  if ((await read($, projects)).length === 0) {
    return NO_PROJECTS;
  }

  await probeAll($);
  const list = await read($, projects);
  const live = list.filter((project) => project.isLive).length;
  return `Probed ${list.length} ${list.length === 1 ? 'project' : 'projects'}: ${live} live, ${list.length - live} stopped.`;
}

// `open <project>`: a tracked project by its name or folder name, in the host browser.
async function openText($: $, arg: string): Promise<string> {
  if (!arg) {
    return 'Usage: /my-creative-studio-links open <project>';
  }

  const project = (await read($, projects)).find(
    (one) => one.dir === arg || one.name === arg || baseName(one.dir) === arg,
  );
  if (project === undefined) {
    return `No project ${arg} in the band.`;
  }
  if (!project.isLive || project.url === undefined) {
    return `The studio of ${baseName(project.dir)} is stopped. Start it: mycs serve --project ${project.dir}`;
  }

  await openUrl($, project.url);
  return `Opened ${nameOf(project)} in the browser.`;
}

// `add <dir>`: tracks a project by hand, such as one whose studio another terminal started.
async function addText($: $, arg: string): Promise<string> {
  if (!arg) {
    return 'Usage: /my-creative-studio-links add <dir>';
  }

  const dir = resolvePath(await $.session.cwd(), arg);
  if ((await read($, projects)).some((one) => one.dir === dir)) {
    return `${dir} is already in the band.`;
  }
  const project = await track($, dir);
  if (project === undefined) {
    return `${dir} is not a studio project (no ${STUDIO_DIR} folder).`;
  }

  return project.isLive && project.url !== undefined
    ? `Added ${nameOf(project)} to the band: ${project.url}`
    : `Added ${baseName(dir)} to the band: studio stopped.`;
}

// ---- tracking ----

// The project folders a Bash line runs the studio CLI on: only a command whose program is the
// CLI, never a word in another command's arguments (`git -C /x/my-creative-studio status`). A
// `cd` earlier in the line moves the folder that relative paths resolve against. Agents call the
// launcher by its full path through a variable (`M=/x/scripts/mycs; $M status`), so the line's
// assignments are read in order: a use sees only the ones before it.
function studioDirs(command: string, sessionCwd: string): string[] {
  let cwd = sessionCwd;
  const launchers = new Set<string>();

  return command.split(COMMAND_SEPARATOR).flatMap((segment) => {
    if (ASSIGNMENTS.test(segment)) {
      for (const [, name = '', value = ''] of segment.matchAll(ASSIGNMENT)) {
        if (LAUNCHER_VALUE.test(unquote(value))) {
          launchers.add(name);
        } else {
          launchers.delete(name);
        }
      }
      return [];
    }

    const found = COMMAND.exec(segment);
    const program = unquote(found?.[1] ?? '');
    const words = wordsOf(found?.[2] ?? '');

    if (program === 'cd') {
      const target = words[0];
      if (target !== undefined && target !== '-') {
        cwd = resolvePath(cwd, target);
      }
      return [];
    }

    return isLauncher(program, launchers) ? [resolvePath(cwd, projectArg(words))] : [];
  });
}

// True when a program word is the CLI, by name or path or through a launcher variable.
function isLauncher(program: string, launchers: Set<string>): boolean {
  const variable = VARIABLE.exec(program);
  return variable === null
    ? LAUNCHER.test(program)
    : launchers.has(variable[1] ?? variable[2] ?? '');
}

// The folder a CLI call works on, as the CLI picks it: `init <dir>`, else `--project <dir>`,
// else the current folder.
function projectArg(words: string[]): string {
  let project: string | undefined;
  let verb: string | undefined;
  let initDir: string | undefined;

  for (let at = 0; at < words.length; at += 1) {
    const word = words[at] ?? '';
    if (word === '--project' || word === '--run') {
      project = word === '--project' ? words[at + 1] : project;
      at += 1;
    } else if (word.startsWith('--project=')) {
      project = word.slice('--project='.length);
    } else if (!word.startsWith('-') && verb === undefined) {
      verb = word;
    } else if (!word.startsWith('-') && verb === 'init' && initDir === undefined) {
      initDir = word;
    }
  }

  return initDir ?? project ?? '.';
}

// A command's words, quotes removed.
function wordsOf(rest: string): string[] {
  return (rest.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(unquote);
}

function unquote(word: string): string {
  return word.replace(/^["']|["']$/g, '');
}

// Adds a folder to the band when it is a studio project (it holds `.my-creative-studio/`), and
// probes its page. Returns the project as probed, or undefined for a folder that is no project.
async function track($: $, dir: string): Promise<StudioProject | undefined> {
  if (!(await $.fs.exists(`${dir}/${STUDIO_DIR}`))) {
    return undefined;
  }

  await update($, projects, (list) =>
    list.some((one) => one.dir === dir) ? list : [{ dir, isLive: false }, ...list],
  );
  return probeProject($, dir);
}

// ---- probe ----

async function probeAll($: $) {
  for (const project of await read($, projects)) {
    await probeProject($, project.dir);
  }
}

// Probes one project's page and stores what it found; a page that went from live to stopped
// gets one toast.
async function probeProject($: $, dir: string): Promise<StudioProject> {
  const live = await probe($, dir);
  const before = (await read($, projects)).find((one) => one.dir === dir);
  const probed: StudioProject =
    live === undefined ? { dir, isLive: false } : { dir, isLive: true, ...live };

  if (before?.isLive && !probed.isLive) {
    $.ui.toast(`🎬 ${nameOf(before)} studio stopped`);
  }
  await update($, projects, (list) => list.map((one) => (one.dir === dir ? probed : one)));

  return probed;
}

// What the project's live page reports, as the CLI's `runningServer` decides it: the server in
// `serve.json` answers `/api/bootstrap` within 1 s for this very project; else undefined.
async function probe($: $, dir: string): Promise<Live | undefined> {
  try {
    const { url } = JSON.parse(await $.fs.read(`${dir}/${SERVE_FILE}`)) as { url: string };
    const response = await $.http.fetch(`${url}/api/bootstrap`, { timeoutMs: PROBE_TIMEOUT_MS });
    const body: Bootstrap = response.ok ? (JSON.parse(response.text) as Bootstrap) : {};
    const reported = body.project?.dir;
    if (reported === undefined || !(await isSameDir($, dir, reported))) {
      return undefined;
    }

    const run = body.runs?.at(-1);
    const name = body.project?.name ?? baseName(dir);
    return run === undefined ? { name, url } : { name, url, runId: run.id, runTitle: run.title };
  } catch {
    // No serve.json (the studio stopped cleanly) or nothing answers at its URL (a crash, a
    // reboot): the studio is stopped.
    return undefined;
  }
}

// True when the tracked folder and the folder a page reports are one folder. A server started
// inside the project reports Node's physical cwd (on macOS `/tmp/x` is `/private/tmp/x`), while
// the band keeps the path as the session spelled it, so a mismatch compares the real paths.
async function isSameDir($: $, tracked: string, reported: string): Promise<boolean> {
  if (tracked === reported) {
    return true;
  }

  const own = await $.fs.stat(tracked, { resolve: true });
  const page = await $.fs.stat(reported, { resolve: true });
  return own.realPath !== undefined && own.realPath === page.realPath;
}

// ---- names ----

// An absolute POSIX path from a base folder and a path, with `.` and `..` folded.
function resolvePath(base: string, path: string): string {
  const parts: string[] = [];
  for (const part of (path.startsWith('/') ? path : `${base}/${path}`).split('/')) {
    if (part === '..') {
      parts.pop();
    } else if (part !== '' && part !== '.') {
      parts.push(part);
    }
  }

  return `/${parts.join('/')}`;
}

function baseName(dir: string): string {
  return dir.split('/').filter(Boolean).at(-1) ?? dir;
}

function nameOf(project: Pick<StudioProject, 'dir' | 'name'>): string {
  return project.name ?? baseName(project.dir);
}

// `host:port` of an origin URL.
function hostOf(url: string): string {
  return url.replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
}

function escapeLabel(label: string): string {
  return label.replace(/[[\]\\]/g, (char) => `\\${char}`);
}
