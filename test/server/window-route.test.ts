// The window server's app side through the app (src/server/window.ts): an agent's message, posted with the token,
// reaches every page following GET /api/window/stream; a bad one is refused with what is wrong; the lock stops both and
// ends the streams. The last part drives it from the agent's end, through the window tools (src/mcp/window.ts). The
// record is the demo, with No-AI: nothing reaches a model server.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../../src/cli.ts';
import { loadConfig, saveConfig } from '../../src/config.ts';
import { WINDOW_TOOLS, type WindowCtx } from '../../src/mcp/window.ts';
import { type Running, startServer } from '../../src/server/serve.ts';
import { MAX_WINDOWS } from '../../src/server/window.ts';

let dir: string;
let home: string;
let app: Running;
/** An entry the record shows. */
let entryId: number;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'skeinwise-window-route-'));
  home = join(dir, 'home');
  expect(await main(['demo'], { out: () => undefined, err: () => undefined, env: { SKEINWISE_HOME: home } })).toBe(0);
  saveConfig(home, { ...loadConfig(home), engine: 'none' });
  app = await startServer({ home, port: 0, webDir: null, scanRoot: join(dir, 'scan') });
  const found = (await (await call('GET', 'search?q=sqlite')).json()) as { hits: { id: number }[] };
  entryId = found.hits[0]!.id;
});
afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

function call(method: string, path: string, body?: unknown, token: string | null = app.token, signal?: AbortSignal): Promise<Response> {
  const headers: Record<string, string> = token ? { 'X-Skeinwise-Token': token } : {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(`http://127.0.0.1:${app.port}/api/${path}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), ...(signal ? { signal } : {}) });
}

/** A page following the agents: `next` gives each message as it arrives, or null once the stream has ended. */
async function follow() {
  const stop = new AbortController();
  const res = await call('GET', 'window/stream', undefined, app.token, stop.signal);
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const next = async (): Promise<Record<string, unknown> | null> => {
    for (;;) {
      const end = buffer.indexOf('\n\n');
      if (end >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (block.startsWith('data: ')) return JSON.parse(block.slice(6)) as Record<string, unknown>;
        continue; // a comment: the opening line or a beat
      }
      const { value, done } = await reader.read();
      if (done) return null;
      buffer += decoder.decode(value, { stream: true });
    }
  };
  return { next, stop: () => stop.abort() };
}

/** Waits until the server has heard every stopped page go: a message then reaches no one. */
async function quiet(): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    const res = await call('POST', 'window', { type: 'highlight', agent: 'probe' });
    if (((await res.json()) as { reached: number }).reached === 0) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('A stopped page still follows the agents after a second');
}

describe('POST /api/window and GET /api/window/stream', () => {
  it('passes a message to every page following, with the agent and its reason as one plain line each', async () => {
    const [a, b] = [await follow(), await follow()];
    const res = await call('POST', 'window', {
      type: 'show_in_brain',
      entryIds: [entryId, entryId],
      agent: '  Claude‮ Code\n',
      reason: 'The notes\tthat mention\u0007 sqlite',
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reached: 2, message: 'The Skeinwise window shows it.' });
    const sent = { type: 'show_in_brain', entryIds: [entryId], hubIds: [], agent: 'Claude Code', reason: 'The notes that mention sqlite' };
    expect(await a.next()).toEqual(sent);
    expect(await b.next()).toEqual(sent);
    a.stop();
    b.stop();
  });

  it('carries every kind of message, the question one included', async () => {
    const page = await follow();
    const messages = [
      { type: 'open_entry', entryId, agent: 'Codex' },
      { type: 'set_layout', layout: 'rings', grouping: 'speaker', agent: 'Codex' },
      { type: 'highlight', query: 'garden', agent: 'Codex' },
      { type: 'highlight', agent: 'Codex' },
      { type: 'open_question', question: 'back', agent: 'Codex', reason: 'What you picked up again' },
    ];
    for (const m of messages) {
      expect((await call('POST', 'window', m)).status).toBe(200);
      expect(await page.next()).toEqual(m);
    }
    page.stop();
  });

  it('says so when no page is following, so the agent can tell the person', async () => {
    await quiet();
    const res = await call('POST', 'window', { type: 'open_question', question: 'when', agent: 'Codex' });
    expect(await res.json()).toEqual({ reached: 0, message: 'No Skeinwise window is open, so nothing moved. Ask the person to open the app.' });
  });

  it('refuses a message that is not one, saying what is wrong, and moves nothing', async () => {
    const page = await follow();
    const cases: [unknown, RegExp][] = [
      [['show_in_brain'], /not a JSON object/],
      [{ type: 'run_command', agent: 'x' }, /type must be one of: show_in_brain, open_entry, open_hub, set_layout, highlight, open_question/],
      [{ type: 'open_entry', entryId }, /agent must be text/],
      [{ type: 'open_entry', entryId, agent: ' \n ' }, /Name the agent/],
      [{ type: 'open_entry', entryId, agent: 'x'.repeat(61) }, /agent must be at most 60 characters/],
      [{ type: 'open_entry', entryId, agent: 'Codex', reason: 'x'.repeat(141) }, /reason must be at most 140 characters/],
      [{ type: 'open_entry', entryId: '1', agent: 'Codex' }, /Give entryId as a whole number/],
      [{ type: 'open_entry', entryId: 99_999_999, agent: 'Codex' }, /There is no entry 99999999 in the record/],
      [{ type: 'open_hub', hubId: 99_999_999, agent: 'Codex' }, /There is no hub 99999999/],
      [{ type: 'show_in_brain', entryIds: [], hubIds: [], agent: 'Codex' }, /at least one entry or hub id/],
      [{ type: 'show_in_brain', entryIds: [0], agent: 'Codex' }, /Entry ids must be a list of ids/],
      [{ type: 'show_in_brain', entryIds: Array.from({ length: 501 }, (_, i) => i + 1), agent: 'Codex' }, /at most 500/],
      [{ type: 'set_layout', layout: 'grid', agent: 'Codex' }, /layout must be one of: brain, rings, clusters, stream, clock, calendar/],
      [{ type: 'highlight', query: 'x'.repeat(201), agent: 'Codex' }, /query must be at most 200 characters/],
      [{ type: 'open_question', question: 'why', agent: 'Codex' }, /question must be one of: when, days, rose, back, lifespan, alone, whose/],
    ];
    for (const [body, error] of cases) {
      const res = await call('POST', 'window', body);
      expect([JSON.stringify(body).slice(0, 60), res.status]).toEqual([JSON.stringify(body).slice(0, 60), 400]);
      expect(((await res.json()) as { error: string }).error).toMatch(error);
    }
    // Nothing reached the page: the next message it hears is this one.
    await call('POST', 'window', { type: 'open_question', question: 'days', agent: 'Codex' });
    expect(await page.next()).toEqual({ type: 'open_question', question: 'days', agent: 'Codex' });
    page.stop();
  });

  it('is refused without the token, and lets only so many pages follow at once', async () => {
    expect((await call('POST', 'window', { type: 'open_question', question: 'when', agent: 'x' }, null)).status).toBe(401);
    expect((await call('GET', 'window/stream', undefined, null)).status).toBe(401);
    await quiet();
    const pages = [];
    for (let i = 0; i < MAX_WINDOWS; i += 1) pages.push(await follow());
    const over = await call('GET', 'window/stream');
    expect(over.status).toBe(429);
    expect(((await over.json()) as { error: string }).error).toMatch(/Close a Skeinwise tab/);
    for (const p of pages) p.stop();
  });

  it('ends every stream when the app locks, and refuses both until it is unlocked', async () => {
    await quiet();
    const page = await follow();
    expect((await call('POST', 'lock')).status).toBe(200);
    expect(await page.next()).toBeNull();
    expect((await call('GET', 'window/stream')).status).toBe(423);
    expect((await call('POST', 'window', { type: 'open_question', question: 'when', agent: 'x' })).status).toBe(423);
    expect((await call('POST', 'unlock')).status).toBe(200);
    const again = await follow();
    await call('POST', 'window', { type: 'open_question', question: 'whose', agent: 'x' });
    expect(await again.next()).toMatchObject({ question: 'whose' });
    again.stop();
  });
});

describe('the window tools, from the agent end', () => {
  const ctx = (): WindowCtx => ({ home, port: app.port, fetch, store: app.store, agent: 'Claude Code' });
  const tool = (name: string) => WINDOW_TOOLS.find((t) => t.name === name)!;

  it('moves the page through the app, with the agent named by its access and the reason it gave', async () => {
    const page = await follow();
    expect(await tool('open_question').run(ctx(), { question: 'alone', reason: 'Projects you have not touched' })).toBe('Done. The Skeinwise window shows it.');
    expect(await page.next()).toEqual({ type: 'open_question', question: 'alone', agent: 'Claude Code', reason: 'Projects you have not touched' });
    expect(await tool('open_entry').run(ctx(), { entry_id: entryId })).toBe('Done. The Skeinwise window shows it.');
    expect(await page.next()).toEqual({ type: 'open_entry', entryId, agent: 'Claude Code' });
    page.stop();
  });

  it('refuses a question the Workbench does not ask, before anything is sent', async () => {
    await expect(Promise.resolve().then(() => tool('open_question').run(ctx(), { question: 'why' }))).rejects.toThrow(/question must be one of/);
  });
});
