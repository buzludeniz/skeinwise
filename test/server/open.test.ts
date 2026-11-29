import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../../src/cli.ts';
import { loadConfig, saveConfig } from '../../src/config.ts';
import { CODE_RUN_OUT } from '../../src/server/app.ts';
import { recordId } from '../../src/server/browsers.ts';
import { CODE_SECONDS, identityProof, OpenCodes, provesToken } from '../../src/server/open-codes.ts';
import { openFromArgs, readServerFile, writeServerFile } from '../../src/server/open.ts';
import { type Running, startServer } from '../../src/server/serve.ts';
import { expectMode } from '../modes.ts';

// `skeinwise open` (src/server/open.ts) and the server.json it reads, against a server on a throwaway record. The
// browser is never opened: the opener is a fake that notes the address, and the page's side (trading the one-time code
// for the token) is a POST the test makes as the page would.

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

/** Trades a one-time code for the token, as the page does: a same-origin POST. */
async function trade(code: string | null, port = app.port): Promise<{ status: number; body: { token?: string; error?: string } }> {
  const base = `http://127.0.0.1:${port}`;
  const res = await fetch(`${base}/api/code`, {
    method: 'POST',
    headers: { Origin: base, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  return { status: res.status, body: (await res.json()) as { token?: string; error?: string } };
}

const codeOf = (url: string) => new URL(url).searchParams.get('code');

/** A closed port: one that was just free. */
async function closedPort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address() as AddressInfo;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

describe('skeinwise open', () => {
  const io = () => {
    const said = { out: '', err: '' };
    return { said, io: { out: (t: string) => (said.out += t), err: (t: string) => (said.err += t), env: { SKEINWISE_HOME: home } } };
  };
  const NOT_RUNNING = () => `No Skeinwise server is running for ${home}. Start one with: skeinwise serve\n`;

  it('finds the running server through server.json, owner-only, and opens it with a one-time code, never the token', async () => {
    const file = join(home, 'server.json');
    expectMode(file, 0o600);
    expect(readServerFile(home)).toEqual({ port: app.port, pid: process.pid });

    const printed = io();
    expect(await main(['open', '--print'], printed.io)).toBe(0);
    const [url, note] = printed.said.out.split('\n');
    expect(url).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${app.port}/\\?code=[0-9a-f]{64}$`));
    expect(note).toBe('This address opens Skeinwise once, within a minute.');
    expect(printed.said.out).not.toContain(app.token);

    const opened: string[] = [];
    const quiet = io();
    expect(await openFromArgs([], quiet.io, { open: (u) => opened.push(u) })).toBe(0);
    expect(opened).toHaveLength(1);
    // What goes on the opener's command line is the code, not the token.
    expect(opened[0]).not.toContain(app.token);
    expect(quiet.said.out).not.toContain(app.token);
    expect(codeOf(opened[0]!)).not.toBe(codeOf(url!));

    // The page trades the code for the token once; the second try, and a made-up code, get nothing.
    expect(await trade(codeOf(opened[0]!))).toEqual({ status: 200, body: { token: app.token } });
    const again = await trade(codeOf(opened[0]!));
    expect(again.status).toBe(403);
    expect(again.body.token).toBeUndefined();
    expect(again.body.error).toBe(CODE_RUN_OUT);
    expect(CODE_RUN_OUT).toContain('without --keep-token');
    expect((await trade('0'.repeat(64))).status).toBe(403);
    expect((await trade(null)).status).toBe(403);
    // Only a page's POST trades it: no Origin, or another page's, gets nothing and uses nothing up.
    const code = codeOf(url!)!;
    const plain = await fetch(`http://127.0.0.1:${app.port}/api/code`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
    expect(plain.status).toBe(403);
    const elsewhere = await fetch(`http://127.0.0.1:${app.port}/api/code`, {
      method: 'POST',
      headers: { Origin: `http://127.0.0.1:${app.port}`, 'Sec-Fetch-Site': 'same-site', 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    expect(elsewhere.status).toBe(403);
    expect((await trade(code)).body.token).toBe(app.token);
  });

  it('keeps each code for 60 seconds, and once', () => {
    const codes = new OpenCodes();
    const t = 1_000_000;
    const a = codes.mint(t);
    const b = codes.mint(t);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
    expect(CODE_SECONDS).toBe(60);
    expect(codes.take(a, t + 59_999)).toBe(true);
    expect(codes.take(a, t + 59_999)).toBe(false);
    expect(codes.take(b, t + 60_000)).toBe(false);
    expect(codes.take('A'.repeat(64), t)).toBe(false);
    expect(codes.take(42, t)).toBe(false);
  });

  it('answers who it is without the token, and proves it holds the token without giving it', async () => {
    const nonce = 'ab'.repeat(16);
    const res = await fetch(`http://127.0.0.1:${app.port}/api/identity?nonce=${nonce}`);
    expect(res.status).toBe(200);
    const who = (await res.json()) as { record: string; pid: number; proof: string };
    expect(who.record).toBe(recordId(home));
    expect(who.pid).toBe(process.pid);
    expect(provesToken(app.token, nonce, who.proof)).toBe(true);
    expect(who.proof).not.toContain(app.token);
    expect(provesToken('f'.repeat(64), nonce, who.proof)).toBe(false);
    expect(identityProof(app.token, 'not-a-nonce')).toBeNull();
  });

  it('counts a stale server.json, a pid someone else has, or another program on the port as no server', async () => {
    // A server that crashed: server.json names a port nothing listens on, and pid 1, which this user can't signal.
    writeFileSync(join(home, 'server.json'), JSON.stringify({ port: await closedPort(), pid: 1 }));
    const crashed = io();
    expect(await openFromArgs([], crashed.io, { open: () => expect.unreachable() })).toBe(1);
    expect(crashed.said.err).toBe(NOT_RUNNING());

    // The port answers, but for another pid: the server that wrote server.json is gone, its pid reused.
    writeFileSync(join(home, 'server.json'), JSON.stringify({ port: app.port, pid: process.pid + 100_000 }));
    const reused = io();
    expect(await openFromArgs([], reused.io, { open: () => expect.unreachable() })).toBe(1);
    expect(reused.said.err).toBe(NOT_RUNNING());

    // Another program took the port and copies the record id and pid, but can't make the proof: it never sees the token.
    const seen: IncomingHttpHeaders[] = [];
    const squatter = createServer((req, res) => {
      seen.push(req.headers);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(req.url?.startsWith('/api/identity') ? { record: recordId(home), pid: process.pid, proof: 'f'.repeat(64) } : { code: 'a'.repeat(64) }));
    });
    await new Promise<void>((r) => squatter.listen(0, '127.0.0.1', r));
    try {
      writeServerFile(home, (squatter.address() as AddressInfo).port);
      const fooled = io();
      expect(await openFromArgs(['--print'], fooled.io, { open: () => expect.unreachable() })).toBe(1);
      expect(fooled.said.err).toBe(NOT_RUNNING());
      expect(seen.length).toBe(1);
      for (const headers of seen) {
        expect(headers['x-skeinwise-token']).toBeUndefined();
        expect(JSON.stringify(headers)).not.toContain(app.token);
      }
    } finally {
      await new Promise<void>((r) => squatter.close(() => r()));
      writeServerFile(home, app.port);
    }
  });

  it('says plainly when no server is running, and removes server.json when the server stops', async () => {
    await app.close();
    expect(existsSync(join(home, 'server.json'))).toBe(false);
    const none = io();
    expect(await main(['open'], none.io)).toBe(1);
    expect(none.said.err).toBe(NOT_RUNNING());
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
