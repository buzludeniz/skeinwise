// A remembered browser across restarts: the case of opening Skeinwise at its bare address day after day. The test runs
// its own server, on a record of its own, because it stops and starts it: with the same token (--keep-token), then
// with a new one. The browser opens the record with the token once and is remembered; after that only the bare
// address, until it forgets itself. A page opened on the key alone shows Connect disabled, with the way to the token.
//
// The server's HOME is an empty folder in the run folder, with only ~/.cursor in it, so the Connect rows read no agent's
// real config, and its local model address is a closed port, so nothing reaches a model server running here.

import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { quietAgents } from './agents.ts';
import { runFolder } from './run.ts';

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');

let dir = '';
let home = '';
let env: NodeJS.ProcessEnv = {};
let port = 0;
let server: ChildProcess | null = null;

const token = () => readFileSync(join(home, 'token'), 'utf8').trim();
const bare = () => `http://127.0.0.1:${port}/`;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  dir = mkdtempSync(join(runFolder(), 'remember-'));
  home = join(dir, 'record');
  const user = join(dir, 'user');
  const scan = join(dir, 'scan');
  mkdirSync(join(user, '.cursor'), { recursive: true });
  mkdirSync(scan);
  env = {
    HOME: user,
    SKEINWISE_HOME: home,
    SKEINWISE_SCAN_ROOT: scan,
    PATH: [dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
    TMPDIR: process.env.TMPDIR,
    LANG: process.env.LANG,
  };
  execFileSync(process.execPath, [CLI, 'demo'], { env, stdio: 'ignore' });
  execFileSync(process.execPath, [CLI, 'config', 'localUrl', `http://127.0.0.1:${await closedPort()}/v1`], { env, stdio: 'ignore' });
  execFileSync(process.execPath, [CLI, 'run', 'all', '--engine', 'none'], { env, stdio: 'ignore' });
  // A port the system picks from its range for short-lived ones (from 32768 up on Linux, 49152 on macOS), so never the
  // fixed port of the app or a model server running here, nor the other e2e tests' port.
  port = await closedPort();
});

test.afterAll(async () => {
  await stop();
});

test('a remembered browser opens the bare address across restarts, until it forgets itself', async ({ page, context }) => {
  test.setTimeout(180_000);
  await quietAgents(page);
  await start();

  // 1. The full address, with the token, opens the record.
  await page.goto(`${bare()}#token=${token()}`);
  await opened(page);

  // 2. The page offers to remember the browser, and the offer is taken.
  const toasts = page.locator('.toasts');
  await toasts.getByRole('button', { name: 'Remember', exact: true }).click();
  await expect(toasts).toContainText('This browser now opens your record for 30 days');
  expect((await context.cookies(bare())).some((c) => c.name.startsWith('skeinwise_browser_') && c.httpOnly)).toBe(true);

  // With the token, Connect works for an agent on this computer.
  const settings = await openSettings(page);
  const cursor = settings.locator('.connect-agents li').filter({ hasText: 'Cursor' });
  await expect(cursor.getByRole('button', { name: 'Connect', exact: true })).toBeEnabled();
  await expect(settings.locator('.connect-agents .token-only-note')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();

  // 3. The bare address opens the record on the key alone.
  await page.goto(bare());
  await opened(page);

  // A page opened on the key shows Connect disabled, with the line that says how to get the token.
  const keyed = await openSettings(page);
  const agents = keyed.getByRole('region', { name: 'AI agents' });
  await expect(agents.locator('.connect-agents li').filter({ hasText: 'Cursor' }).getByRole('button', { name: 'Connect', exact: true })).toBeDisabled();
  await expect(agents.locator('.connect-agents .token-only-note')).toHaveText('To change this, open Skeinwise with skeinwise open.');
  await page.keyboard.press('Escape');

  // 4. A restart that keeps the token: the bare address still opens the record.
  const kept = token();
  await stop();
  await start('--keep-token');
  expect(token()).toBe(kept);
  await page.reload();
  await opened(page);

  // 5. A restart with a new token: the key still opens the record.
  await stop();
  await start();
  expect(token()).not.toBe(kept);
  await page.reload();
  await opened(page);

  // 6. Forget this browser, from the page opened on its key: the next load is refused, with the way back.
  const browsers = (await openSettings(page)).getByRole('region', { name: 'Browsers' });
  await expect(browsers).toContainText('This browser');
  await browsers.getByRole('button', { name: 'Forget', exact: true }).click();
  await expect(toasts).toContainText('Forgot this browser.');
  await page.reload();
  const refused = page.getByRole('alert').filter({ has: page.getByRole('heading', { name: "Can't open the record" }) });
  await expect(refused).toBeVisible();
  await expect(refused).toContainText('run skeinwise open in a terminal');
  await expect(page.getByRole('navigation', { name: 'Views' })).toHaveCount(0);
});

/** The record is open: the rail shows, past the first run, and the page never said it can't open the record. */
async function opened(page: Page): Promise<void> {
  await expect(page.getByRole('navigation', { name: 'Views' })).toBeVisible();
  const firstRun = page.getByRole('dialog', { name: 'First run' });
  if (await firstRun.isVisible()) await firstRun.getByRole('button', { name: 'Skip for now' }).click();
  await expect(firstRun).toBeHidden();
  await expect(page.getByRole('heading', { name: "Can't open the record" })).toHaveCount(0);
}

async function openSettings(page: Page) {
  await page.keyboard.press('ControlOrMeta+,');
  const settings = page.locator('.settings[role="dialog"]');
  await expect(settings).toBeVisible();
  await expect(settings.locator('.connect-agents li').first()).toBeVisible();
  return settings;
}

/** Starts `skeinwise serve` on the test's port, and waits until it says it is running. */
function start(...flags: string[]): Promise<void> {
  const child = spawn(process.execPath, [CLI, 'serve', '--port', String(port), ...flags], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  server = child;
  let said = '';
  return new Promise((resolve, reject) => {
    const hear = (chunk: Buffer) => {
      said += chunk.toString('utf8');
      if (said.includes('Skeinwise is running')) resolve();
    };
    child.stdout!.on('data', hear);
    child.stderr!.on('data', hear);
    child.once('exit', (code) => reject(new Error(`skeinwise serve stopped (${code}) before it was running: ${said}`)));
  });
}

/** Stops the server, and waits for it to exit: it closes its port first. */
async function stop(): Promise<void> {
  const child = server;
  server = null;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const gone = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  child.kill('SIGTERM');
  await gone;
}

/** A port on 127.0.0.1 that was free a moment ago and is closed now: the system hands one out, and it is let go. */
function closedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => (typeof address === 'object' && address ? resolve(address.port) : reject(new Error('no port'))));
    });
  });
}
