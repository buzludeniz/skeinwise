import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../../src/cli.ts';
import { loadConfig, saveConfig } from '../../src/config.ts';
import { COOKIE_ROUTES, COOKIE_SETTINGS, cookieMay, TOKEN_ONLY } from '../../src/server/app.ts';
import { cookieName } from '../../src/server/browsers.ts';
import { type Running, startServer } from '../../src/server/serve.ts';
import { expectMode } from '../modes.ts';

// Remembered browsers (src/server/browsers.ts), against a server on a throwaway record. Requests go out through node:http, so the Cookie, Origin and Sec-Fetch-Site headers are exactly
// what each test says, as a browser would set them.

let dir: string;
let home: string;
let app: Running;
/** Every response body, so the last test can say none of them held a browser's key or its hash. */
const bodies: string[] = [];
const keys: string[] = [];

interface Answer {
  status: number;
  body: any;
  cookies: string[];
}

function call(method: string, path: string, headers: Record<string, string> = {}, body?: unknown): Promise<Answer> {
  const data = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: app.port,
        method,
        path: `/api/${path}`,
        headers: { Host: `127.0.0.1:${app.port}`, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          bodies.push(text);
          // The Host check answers in plain text.
          const json = (res.headers['content-type'] ?? '').startsWith('application/json');
          resolve({ status: res.statusCode ?? 0, body: json ? JSON.parse(text) : text, cookies: res.headers['set-cookie'] ?? [] });
        });
      },
    );
    req.on('error', reject);
    req.end(data);
  });
}

const withToken = () => ({ 'X-Skeinwise-Token': app.token });
const origin = () => ({ Origin: `http://127.0.0.1:${app.port}` });
/** The cookie alone, as a program replaying it would send it. */
const bare = (key: string) => ({ Cookie: `other=1; ${cookieName(home)}=${key}` });
/** The cookie as this page's own requests carry it: the browser adds Sec-Fetch-Site itself. */
const cookie = (key: string) => ({ ...bare(key), 'Sec-Fetch-Site': 'same-origin' });
const FROM_PAGE = "Only the Skeinwise page can use this browser's key";

/** Opens a GET that streams (window/stream): `closed` settles when the server ends it, and `stop` ends it from this side. */
function openStream(path: string, headers: Record<string, string>): Promise<{ status: number; closed: Promise<void>; stop: () => void }> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port: app.port, method: 'GET', path: `/api/${path}`, headers: { Host: `127.0.0.1:${app.port}`, ...headers } },
      (res) => {
        res.resume();
        const closed = new Promise<void>((done) => {
          res.on('close', () => done());
          res.on('error', () => done());
        });
        resolve({ status: res.statusCode ?? 0, closed, stop: () => req.destroy() });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

const within = (p: Promise<void>, ms: number) =>
  Promise.race([p.then(() => 'closed'), new Promise((r) => setTimeout(() => r('still open'), ms))]);

/** Remembers this "browser" with the run token and hands back its key, as the cookie would hold it. */
async function remember(): Promise<{ key: string; id: string; answer: Answer }> {
  const answer = await call('POST', 'browser/remember', { ...withToken(), ...origin() }, {});
  expect(answer.status).toBe(200);
  const set = answer.cookies.find((c) => c.startsWith(`${cookieName(home)}=`))!;
  const key = /=([0-9a-f]{64});/.exec(set)![1]!;
  keys.push(key);
  return { key, id: answer.body.browser.id, answer };
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'skeinwise-browsers-'));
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

describe('remembering a browser', () => {
  it('needs the run token in the header, and hands back an HttpOnly, SameSite=Strict cookie for 30 days', async () => {
    expect((await call('POST', 'browser/remember', origin(), {})).status).toBe(401);

    const before = Date.now();
    const { key, answer } = await remember();
    expect(answer.cookies).toEqual([`${cookieName(home)}=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`]);
    const { browser } = answer.body;
    expect(browser).toMatchObject({ id: expect.stringMatching(/^[0-9a-f]{16}$/), current: true });
    const days = (Date.parse(browser.expires) - Date.parse(browser.created)) / 86_400_000;
    expect(days).toBe(30);
    expect(Date.parse(browser.created)).toBeGreaterThanOrEqual(before - 1000);

    // The record folder keeps the key's hash only, owner-only.
    const file = join(home, 'browsers.json');
    expectMode(file, 0o600);
    const kept = readFileSync(file, 'utf8');
    expect(kept).not.toContain(key);
    expect(kept).toContain(createHash('sha256').update(key).digest('hex'));

    // A remembered browser can't remember itself again, so it can't stretch its 30 days.
    const again = await call('POST', 'browser/remember', { ...cookie(key), ...origin() }, {});
    expect(again.status).toBe(403);
    expect(again.body.error).toBe(TOKEN_ONLY);
    expect(again.cookies).toEqual([]);
  });

  it('opens the record with the cookie from this page, and refuses the cookie without Sec-Fetch-Site', async () => {
    const { key } = await remember();
    expect((await call('GET', 'status', cookie(key))).status).toBe(200);
    expect((await call('GET', 'entries/1', cookie(key))).status).not.toBe(403);
    // A browser sets Sec-Fetch-Site on every request, so a cookie without it came from something else.
    const replayed = await call('GET', 'status', bare(key));
    expect(replayed.status).toBe(403);
    expect(replayed.body.error).toBe(FROM_PAGE);
    expect((await call('POST', 'lock', { ...bare(key), ...origin() }, {})).status).toBe(403);
  });

  it('refuses the cookie from any other page: no Origin on a change, a wrong Origin, or another site', async () => {
    const { key } = await remember();
    const noOrigin = await call('POST', 'notes', cookie(key), {});
    expect(noOrigin.status).toBe(403);
    expect(noOrigin.body.error).toBe(FROM_PAGE);
    expect((await call('POST', 'notes', { ...cookie(key), Origin: 'http://127.0.0.1:8080' }, {})).status).toBe(403);
    expect((await call('POST', 'notes', { ...cookie(key), Origin: 'null' }, {})).status).toBe(403);
    // Every port of 127.0.0.1 is the same site, so a page another program serves there still sends the cookie.
    expect((await call('GET', 'status', { ...cookie(key), 'Sec-Fetch-Site': 'same-site' })).status).toBe(403);
    expect((await call('GET', 'status', { ...cookie(key), 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
    expect((await call('GET', 'status', { ...cookie(key), 'Sec-Fetch-Site': 'none' })).status).toBe(403);
    // The Host check stays: the cookie doesn't get past it either.
    expect((await call('GET', 'status', { ...cookie(key), Host: `evil.example:${app.port}` })).status).toBe(421);
  });

  it('refuses a wrong, malformed, expired or forgotten key', async () => {
    expect((await call('GET', 'status', cookie('0'.repeat(64)))).status).toBe(401);
    expect((await call('GET', 'status', cookie('not-a-key'))).status).toBe(401);
    // The right key under another record's cookie name opens nothing here.
    const { key, id } = await remember();
    expect((await call('GET', 'status', { Cookie: `skeinwise_browser_000000000000=${key}` })).status).toBe(401);

    // Expired: the same key, kept with a date in the past.
    const file = join(home, 'browsers.json');
    const kept = JSON.parse(readFileSync(file, 'utf8'));
    const saved = readFileSync(file, 'utf8');
    for (const b of kept.browsers) if (b.id === id) b.expires = new Date(Date.now() - 1000).toISOString();
    writeFileSync(file, JSON.stringify(kept));
    expect((await call('GET', 'status', cookie(key))).status).toBe(401);
    writeFileSync(file, saved);
    expect((await call('GET', 'status', cookie(key))).status).toBe(200);

    // Forgotten, by the page on its own key: the answer takes the cookie back too.
    expect((await call('GET', 'browser', cookie(key))).body.browser).toMatchObject({ id, current: true });
    const forgot = await call('POST', 'browser/forget', { ...cookie(key), ...origin() }, {});
    expect(forgot.status).toBe(200);
    expect(forgot.cookies).toEqual([`${cookieName(home)}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`]);
    expect(forgot.body).toEqual({ browser: null });
    expect((await call('GET', 'status', cookie(key))).status).toBe(401);
    expect((await call('GET', 'browsers', withToken())).body.browsers.map((b: { id: string }) => b.id)).not.toContain(id);
    expect((await call('POST', `browsers/${id}/forget`, withToken(), {})).status).toBe(404);
    expect((await call('POST', 'browser/forget', withToken(), {})).status).toBe(404);
  });

  it('leaves the token header as it was', async () => {
    expect((await call('GET', 'status', withToken())).status).toBe(200);
    expect((await call('GET', 'status', { 'X-Skeinwise-Token': 'f'.repeat(64) })).status).toBe(401);
    expect((await call('GET', 'status')).status).toBe(401);
    // The header needs no Origin, as before; a wrong Origin is still refused.
    expect((await call('POST', 'unlock', withToken(), {})).status).toBe(200);
    expect((await call('POST', 'unlock', { ...withToken(), Origin: 'http://localhost:1' }, {})).status).toBe(403);
  });

  it('lists the remembered browsers with the token, marks this one, and forgets them all', async () => {
    const { key, id } = await remember();
    const listed = await call('GET', 'browsers', { ...withToken(), ...cookie(key) });
    expect(listed.status).toBe(200);
    expect(listed.body.browsers.length).toBeGreaterThan(1);
    expect(listed.body.browsers.filter((b: { current: boolean }) => b.current).map((b: { id: string }) => b.id)).toEqual([id]);
    for (const b of listed.body.browsers) expect(Object.keys(b).sort()).toEqual(['created', 'current', 'expires', 'id']);
    // With the header and no cookie, none of them is this one.
    expect((await call('GET', 'browsers', withToken())).body.browsers.some((b: { current: boolean }) => b.current)).toBe(false);

    const all = await call('POST', 'browsers/forget', { ...withToken(), ...cookie(key), ...origin() }, {});
    expect(all.status).toBe(200);
    expect(all.body).toEqual({ browsers: [] });
    expect(all.cookies[0]).toMatch(/; Max-Age=0$/);
    expect((await call('GET', 'status', cookie(key))).status).toBe(401);
  });

  it('lets the cookie read and use the record, and nothing that changes who reaches it (an allow-list)', async () => {
    const { key, id } = await remember();
    const other = await remember();
    const asCookie = { ...cookie(key), ...origin() };
    for (const [method, path, body] of [
      ['POST', 'agents/connect', { client: 'cursor', write: true }],
      ['POST', 'unlock', {}],
      ['POST', 'window', {}],
      ['POST', 'browser/remember', {}],
      ['GET', 'browsers', undefined],
      ['POST', `browsers/${other.id}/forget`, {}],
      ['POST', 'browsers/forget', {}],
      ['POST', 'open-code', {}],
      // Stopping the app would let something else wait on its port for the token; a source's status would bring back
      // one left out with skeinwise exclude.
      ['POST', 'quit', {}],
      ['POST', 'sources/1', { status: 'in' }],
    ] as const) {
      const answer = await call(method, path, method === 'GET' ? cookie(key) : asCookie, body);
      expect([path, answer.status, answer.body.error]).toEqual([path, 403, TOKEN_ONLY]);
    }
    // The other browser is still remembered, and this one too.
    expect((await call('GET', 'status', cookie(other.key))).status).toBe(200);
    expect((await call('GET', 'browser', cookie(key))).body.browser.id).toBe(id);

    // Settings: how the page looks, yes; the cap, the model, exclusions, no, and nothing of a refused patch is saved.
    const before = (await call('GET', 'settings', cookie(key))).body;
    const refused = await call('PUT', 'settings', asCookie, { firstRunDone: true, usageCap: { monthlyTokens: 1 } });
    expect([refused.status, refused.body.error]).toEqual([403, TOKEN_ONLY]);
    for (const patch of [{ exclusions: { rules: [] } }, { ai: { local: { address: 'http://127.0.0.1:1', model: 'x' } } }, { proofOfDate: true }, { sync: { folder: '/x' } }, { live: { organise: true } }, { recordLive: true }]) {
      expect((await call('PUT', 'settings', asCookie, patch)).status).toBe(403);
    }
    expect((await call('GET', 'settings', cookie(key))).body).toEqual(before);
    const looks = await call('PUT', 'settings', asCookie, { brain: { labels: !before.brain.labels } });
    expect(looks.status).toBe(200);
    expect(looks.body.brain.labels).toBe(!before.brain.labels);
    expect(COOKIE_SETTINGS).not.toContain('usageCap');
    expect(COOKIE_SETTINGS).not.toContain('recordLive');
  });

  it('lets the cookie mark a thread not mine, and only the token take it back', async () => {
    const { key } = await remember();
    const asCookie = { ...cookie(key), ...origin() };
    const left = await call('POST', 'threads/1/not-mine', asCookie, { notMine: true });
    expect([left.status, left.body.notMine]).toEqual([200, true]);
    const back = await call('POST', 'threads/1/not-mine', asCookie, { notMine: false });
    expect([back.status, back.body.error]).toEqual([403, TOKEN_ONLY]);
    expect((await call('GET', 'threads/1', cookie(key))).body.thread.notMine).toBe(true);
    const mine = await call('POST', 'threads/1/not-mine', { ...withToken(), ...origin() }, { notMine: false });
    expect([mine.status, mine.body.notMine]).toEqual([200, false]);
  });

  it('names its routes in a list a new route is not on', () => {
    for (const route of COOKIE_ROUTES) expect(route).toMatch(/^(GET|POST|PUT) \/api\/[a-z/:-]+$/);
    expect(cookieMay('GET', '/api/entries/12')).toBe(true);
    expect(cookieMay('GET', '/api/entries/x')).toBe(false);
    expect(cookieMay('PUT', '/api/entries/12')).toBe(true);
    expect(cookieMay('POST', '/api/entries/12')).toBe(false);
    expect(cookieMay('POST', '/api/pa/loops/12-0123456789')).toBe(true);
    expect(cookieMay('POST', '/api/pa/loops/12-0123456789/task')).toBe(true);
    expect(cookieMay('POST', '/api/pa/loops/12-0123456789a')).toBe(false);
    expect(cookieMay('POST', '/api/pa/loops/x/task')).toBe(false);
    expect(cookieMay('POST', '/api/browser/forget')).toBe(true);
    for (const route of ['POST /api/agents/connect', 'POST /api/unlock', 'POST /api/quit', 'POST /api/sources/1', 'POST /api/browser/remember', 'GET /api/browsers', 'POST /api/browsers/forget', 'POST /api/open-code', 'GET /api/something-new']) {
      const [method, path] = route.split(' ') as [string, string];
      expect([route, cookieMay(method, path)]).toEqual([route, false]);
    }
  });

  it('gives a browser that is remembered again one key: the old one stops working', async () => {
    const first = await remember();
    const again = await call('POST', 'browser/remember', { ...withToken(), ...cookie(first.key), ...origin() }, {});
    expect(again.status).toBe(200);
    const key = /=([0-9a-f]{64});/.exec(again.cookies[0]!)![1]!;
    keys.push(key);
    expect(key).not.toBe(first.key);
    expect((await call('GET', 'status', cookie(first.key))).status).toBe(401);
    expect((await call('GET', 'status', cookie(key))).status).toBe(200);
    const ids = (await call('GET', 'browsers', withToken())).body.browsers.map((b: { id: string }) => b.id);
    expect(ids).not.toContain(first.id);
    expect(ids).toContain(again.body.browser.id);
  });

  it("closes a forgotten browser's open streams, and leaves the token's and other browsers' open", async () => {
    const mine = await remember();
    const other = await remember();
    const a = await openStream('window/stream', cookie(mine.key));
    const b = await openStream('window/stream', cookie(mine.key));
    const theirs = await openStream('window/stream', cookie(other.key));
    const token = await openStream('window/stream', withToken());
    expect([a.status, b.status, theirs.status, token.status]).toEqual([200, 200, 200, 200]);

    expect((await call('POST', 'browser/forget', { ...cookie(mine.key), ...origin() }, {})).status).toBe(200);
    expect(await within(a.closed, 2000)).toBe('closed');
    expect(await within(b.closed, 2000)).toBe('closed');
    expect(await within(theirs.closed, 300)).toBe('still open');
    expect(await within(token.closed, 300)).toBe('still open');

    // Forgetting by id, with the token, closes that browser's too.
    expect((await call('POST', `browsers/${other.id}/forget`, { ...withToken(), ...origin() }, {})).status).toBe(200);
    expect(await within(theirs.closed, 2000)).toBe('closed');
    expect(await within(token.closed, 300)).toBe('still open');
    token.stop();
  });

  it('lets no cookie in while browsers.json cannot be read, and forget all mends it', async () => {
    const { key } = await remember();
    writeFileSync(join(home, 'browsers.json'), '{ not json');
    expect((await call('GET', 'status', cookie(key))).status).toBe(401);
    expect((await call('GET', 'status', withToken())).status).toBe(200);
    expect((await call('POST', 'browsers/forget', withToken(), {})).status).toBe(200);
    expect((await call('GET', 'browsers', withToken())).body).toEqual({ browsers: [] });
  });

  it('keeps remembered browsers across a restart, with a new token or the kept one', async () => {
    const { key } = await remember();
    const firstToken = app.token;
    for (const keepToken of [false, true]) {
      await app.close();
      app = await startServer({ home, port: 0, webDir: null, scanRoot: dir, keepToken });
      if (!keepToken) expect(app.token).not.toBe(firstToken);
      expect((await call('GET', 'status', cookie(key))).status).toBe(200);
    }
  });

  it('gives each record its own cookie name, since every port of 127.0.0.1 gets every cookie', () => {
    expect(cookieName(home)).toMatch(/^skeinwise_browser_[0-9a-f]{12}$/);
    expect(cookieName(join(dir, 'other'))).not.toBe(cookieName(home));
    expect(cookieName(`${home}/`)).toBe(cookieName(home));
  });

  it('never puts a key or its hash in a response body', () => {
    expect(keys.length).toBeGreaterThan(3);
    for (const text of bodies) {
      for (const key of keys) {
        expect(text).not.toContain(key);
        expect(text).not.toContain(createHash('sha256').update(key).digest('hex'));
      }
    }
  });
});
