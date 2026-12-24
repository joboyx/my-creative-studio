import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, openHood, recordedEvents, test } from './studio.js';

/*
 * A shared snapshot follows the live run: the built CLI pushes the recorded run to a dir target
 * with `mycs share push --follow`, a plain static web server (no headers of its own, as a bucket
 * or a web host) serves that folder, and a phone opens the share link. The milestone's check:
 * a snapshot opened on a phone follows a live run within 30 s.
 */

const repo = fileURLToPath(new URL('..', import.meta.url));
const firstTake = recordedEvents.find(
  (event) => event.type === 'asset.add' && 'slot' in event.data,
)!.data.asset as string;
const firstNote = recordedEvents.find((event) => event.type === 'note.add')!.data.note as string;
const FOLLOW_MS = 30_000;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.mp4': 'video/mp4',
};

/*
 * A static web host over a folder: GET of its files, nothing else.
 */
async function staticHost(root: string): Promise<{ url: string; server: Server }> {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://host').pathname);
    const file = resolve(root, `.${path}`);
    if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'content-length': statSync(file).size,
    });
    createReadStream(file).pipe(res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

function follow(project: string, home: string): Promise<{ child: ChildProcess; share: string }> {
  const child = spawn(join(repo, 'bin', 'mycs'), ['share', 'push', '--follow'], {
    cwd: project,
    env: { ...process.env, MY_CREATIVE_STUDIO_HOME: home },
  });
  let out = '';
  let err = '';
  child.stderr?.on('data', (chunk: Buffer) => (err += chunk.toString()));
  return new Promise((done, fail) => {
    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      if (!out.includes('\n')) return;
      done({ child, share: (JSON.parse(out.split('\n')[0]!) as { share: string }).share });
    });
    child.once('exit', (code) =>
      fail(new Error(`mycs share push --follow exited ${code}: ${err}`)),
    );
  });
}

test('a snapshot opened on a phone follows the live run within 30 s', async ({
  page,
  studio,
  isMobile,
}, testInfo) => {
  test.skip(!isMobile, 'The check is the phone; the page is the same snapshot on a desktop.');
  test.setTimeout(150_000);
  const home = join(dirname(studio.project), 'home');
  const shares = join(dirname(studio.project), 'public');
  mkdirSync(shares, { recursive: true });
  writeFileSync(
    join(home, 'settings.json'),
    JSON.stringify({ share: { target: 'dir', path: shares } }),
  );
  const host = await staticHost(shares);
  const { child, share } = await follow(studio.project, home);
  try {
    await openHood(page, `${host.url}/${share}/index.html`);

    // Read-only: the mark, the waiting gate with no answer buttons, no run controls.
    await expect(page.getByTestId('snapshot-mark')).toContainText('Read-only snapshot');
    const banner = page.getByTestId('gate-banner');
    await expect(banner).toContainText(
      'Read-only snapshot: the gate is answered on the studio page.',
    );
    await expect(banner.getByRole('button')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Pause' })).toHaveCount(0);

    // The review room, read-only: the notes and their answers, the version toggle, and no way
    // to pin or send a note.
    const room = page.getByTestId('review-room');
    await expect(room).toBeVisible();
    const note = room.getByTestId(`note-${firstNote}`);
    await expect(note.getByTestId('note-answer')).toContainText('agent:');
    await room.getByRole('group', { name: 'Version' }).getByRole('button', { name: 'v1' }).click();
    await expect(
      room.getByRole('group', { name: 'Version' }).getByRole('button', { name: 'v1' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(room.getByTestId('review-read-only')).toBeVisible();
    await expect(room.getByRole('button', { name: /^Send/ })).toHaveCount(0);
    await room.getByTestId('review-hit').tap();
    await expect(room.getByTestId('note-form')).toHaveCount(0);
    await expect(room).toContainText('Read-only snapshot: notes are pinned on the studio page.');

    // A take plays from the snapshot's copy; the talk it was cut from is not in the snapshot.
    await page
      .getByTestId('stages')
      .getByRole('button', { name: /^Production/ })
      .click();
    const take = page.getByTestId(`take-${firstTake}`);
    await expect(take.locator('video')).toHaveAttribute('src', /^media\/[0-9a-f]{64}\.mp4/);
    await take.getByRole('button', { name: 'take 1' }).click();
    // On a phone the take goes on stage; its details open on request.
    await page.getByRole('button', { name: 'Show or hide details' }).click();
    await expect(page.getByText('Made from', { exact: true })).toBeVisible();
    await expect(page.getByText('Not in this snapshot').first()).toBeVisible();

    // The user passes the final gate on the live page: a gate pushes at once.
    studio.mycs('gate', 'resolve', 'final', 'approve', '--by', 'user');
    const resolvedAt = Date.parse(studio.events().at(-1)!.at);
    await expect(banner).toHaveCount(0, { timeout: FOLLOW_MS });
    const gateMs = Date.now() - resolvedAt;

    /*
     * A feed line is no reason to push at once: the follower pushes at most every 30 s. In a
     * quiet run (no push in the last 30 s) it goes out at once, so the line shows within 30 s.
     */
    const pushedAt = () =>
      Date.parse(
        (
          JSON.parse(
            readFileSync(join(studio.project, '.my-creative-studio', 'shares.json'), 'utf8'),
          ) as { shares: { pushed_at: string }[] }
        ).shares[0]!.pushed_at,
      );
    await page.waitForTimeout(Math.max(0, pushedAt() + 30_000 - Date.now() + 500));
    const text = 'Follow probe: clip-2 recut.';
    studio.mycs('say', text);
    const saidAt = Date.parse(studio.events().at(-1)!.at);
    await expect(page.getByTestId('latest')).toContainText(text, { timeout: FOLLOW_MS });
    const sayMs = Date.now() - saidAt;
    // The copy is not live: the line shows its time, not "now".
    await expect(page.getByTestId('latest')).not.toContainText(/\bnow\b/);

    console.log(
      `snapshot follow: gate ${gateMs} ms, feed line ${sayMs} ms (budget ${FOLLOW_MS} ms)`,
    );
    testInfo.annotations.push({ type: 'snapshot follow', description: `${gateMs} / ${sayMs} ms` });
    expect(gateMs).toBeLessThan(FOLLOW_MS);
    expect(sayMs).toBeLessThan(FOLLOW_MS);
  } finally {
    child.kill('SIGTERM');
    host.server.close();
  }
});
