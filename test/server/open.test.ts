import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../../src/cli.ts';
import { loadConfig, saveConfig } from '../../src/config.ts';
import { openFromArgs, readServerFile } from '../../src/server/open.ts';
import { type Running, startServer } from '../../src/server/serve.ts';
import { expectMode } from '../modes.ts';

// `skeinwise open` (src/server/open.ts) and the server.json it reads, against a server on a throwaway record. The
// browser is never opened: the opener is a fake that notes the address.

let dir: string;
let home: string;
let app: Running;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'skeinwise-open-'));
  home = join(dir, 'home');
  expect(await main(['demo'], { out: () => undefined, err: () => undefined, env: { SKEINWISE_HOME: home } })).toBe(0);
  // No-AI, so no test ever reaches a model server, even one running on this machine.
  saveConfig(home, { ...loadConfig(home), engine: 'none' });
  app = await startServer({ home, port: 0, webDir: null, scanRoot: dir });
});

afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('skeinwise open', () => {
  const io = () => {
    const said = { out: '', err: '' };
    return { said, io: { out: (t: string) => (said.out += t), err: (t: string) => (said.err += t), env: { SKEINWISE_HOME: home } } };
  };

  it('finds the running server through server.json, owner-only, and prints or opens its address', async () => {
    const file = join(home, 'server.json');
    expectMode(file, 0o600);
    expect(readServerFile(home)).toEqual({ port: app.port, pid: process.pid });

    const printed = io();
    expect(await main(['open', '--print'], printed.io)).toBe(0);
    expect(printed.said.out).toBe(`${app.url}\n`);

    const opened: string[] = [];
    const quiet = io();
    expect(openFromArgs([], quiet.io, { open: (url) => opened.push(url), running: () => true })).toBe(0);
    expect(opened).toEqual([app.url]);
    // The address opens the record, so it stays out of the terminal unless asked for.
    expect(quiet.said.out).not.toContain(app.token);
  });

  it('says plainly when no server is running, and removes server.json when the server stops', async () => {
    const stale = io();
    expect(openFromArgs([], stale.io, { open: () => expect.unreachable(), running: () => false })).toBe(1);
    expect(stale.said.err).toBe(`No Skeinwise server is running for ${home}. Start one with: skeinwise serve\n`);

    await app.close();
    expect(existsSync(join(home, 'server.json'))).toBe(false);
    const none = io();
    expect(await main(['open'], none.io)).toBe(1);
    expect(none.said.err).toContain('No Skeinwise server is running');
    app = await startServer({ home, port: 0, webDir: null, scanRoot: dir });
  });

  it("leaves another server's server.json alone when it stops", async () => {
    const second = await startServer({ home, port: 0, webDir: null, scanRoot: dir });
    expect(readServerFile(home)?.port).toBe(second.port);
    await app.close();
    expect(readServerFile(home)?.port).toBe(second.port);
    app = second;
  });
});
