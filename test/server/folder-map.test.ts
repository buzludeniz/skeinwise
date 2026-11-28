// The folder map's counting (src/server/folderMap.ts) and its route, GET /api/folders/map.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../../src/cli.ts';
import { loadConfig, saveConfig } from '../../src/config.ts';
import { ALONE_DAYS, folderMap, lifecycle, LIFECYCLES, type MapFolder, NEW_DAYS, QUIET_DAYS } from '../../src/server/folderMap.ts';
import { type Running, startServer } from '../../src/server/serve.ts';
import { unpackBrain } from '../../web/src/brain/unpack.ts';

const DAY = 86_400_000;
const NOW = '2026-11-28T12:00:00.000Z';
const now = Date.parse(NOW);
const ago = (days: number) => now - days * DAY;
const iso = (days: number) => new Date(ago(days)).toISOString();

describe('lifecycle', () => {
  it('is new while the first entry is under 30 days old, whatever the last', () => {
    expect(lifecycle(ago(NEW_DAYS) + 1, ago(1), now)).toBe('new');
    expect(lifecycle(ago(0), ago(0), now)).toBe('new');
    // A date ahead of the clock counts as today.
    expect(lifecycle(now + DAY, now + DAY, now)).toBe('new');
  });

  it('is active from day 30 until 90 days pass without an entry', () => {
    expect(lifecycle(ago(NEW_DAYS), ago(NEW_DAYS), now)).toBe('active');
    expect(lifecycle(ago(400), ago(QUIET_DAYS) + 1, now)).toBe('active');
  });

  it('is quiet at 90 days without an entry, and left alone at 365', () => {
    expect(lifecycle(ago(400), ago(QUIET_DAYS), now)).toBe('quiet');
    expect(lifecycle(ago(400), ago(ALONE_DAYS) + 1, now)).toBe('quiet');
    expect(lifecycle(ago(400), ago(ALONE_DAYS), now)).toBe('alone');
    expect(lifecycle(ago(4000), ago(3000), now)).toBe('alone');
  });
});

describe('folderMap', () => {
  const row = (folder: string, days: number) => ({ folder, createdAt: iso(days) });

  it('counts each folder with its first and last entry, biggest first, then by name', () => {
    const map = folderMap(
      [row('Garden', 200), row('Garden', 10), row('Bread', 500), row('Garden', 100), row('Bread', 400), row('Allotment', 5)],
      NOW,
    );
    expect(map).toEqual<MapFolder[]>([
      { name: 'Garden', entries: 3, first: iso(200), last: iso(10), lifecycle: 'active' },
      { name: 'Bread', entries: 2, first: iso(500), last: iso(400), lifecycle: 'alone' },
      { name: 'Allotment', entries: 1, first: iso(5), last: iso(5), lifecycle: 'new' },
    ]);
  });

  it('leaves out the Inbox and rows whose date it cannot read', () => {
    const map = folderMap([row('Inbox', 3), row('Inbox', 4), row('Notes/thesis', 120), { folder: 'Notes/thesis', createdAt: 'not a date' }], NOW);
    expect(map).toEqual([{ name: 'Notes/thesis', entries: 1, first: iso(120), last: iso(120), lifecycle: 'quiet' }]);
  });

  it('gives nothing for a record with no folders', () => {
    expect(folderMap([], NOW)).toEqual([]);
    expect(folderMap([row('Inbox', 1)], NOW)).toEqual([]);
  });

  it('refuses a clock it cannot read', () => {
    expect(() => folderMap([], 'soon')).toThrow(/Not a date/);
  });
});

describe('GET /api/folders/map', () => {
  let dir: string;
  let app: Running;

  async function api(path: string, init: { body?: unknown; token?: string | null } = {}) {
    const headers: Record<string, string> = {};
    if (init.token !== null) headers['X-Skeinwise-Token'] = init.token ?? app.token;
    if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`http://127.0.0.1:${app.port}/api/${path}`, {
      method: init.body === undefined ? 'GET' : 'POST',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    return { status: res.status, body: (await res.json()) as any };
  }

  /** The map's folders beside the brain's own counts, which the side list shows. */
  async function mapAndBrain() {
    const folders = (await api('folders/map')).body.folders as MapFolder[];
    const brain = unpackBrain((await api('brain')).body);
    const counted = new Map(brain.folders.map((name, i) => [name, brain.counts!.folder[i]!]));
    return { folders, counted };
  }

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'skeinwise-folder-map-'));
    const home = join(dir, 'home');
    expect(await main(['demo'], { out: () => undefined, err: () => undefined, env: { SKEINWISE_HOME: home } })).toBe(0);
    // No-AI, so no test reaches a model server, even one running on this machine.
    saveConfig(home, { ...loadConfig(home), engine: 'none' });
    app = await startServer({ home, port: 0, webDir: null, scanRoot: join(dir, 'scan') });
  });

  afterAll(async () => {
    await app?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('wants the token', async () => {
    expect((await api('folders/map', { token: null })).status).toBe(401);
  });

  it('before a file run, maps the folders the notes came in, with the counts the side list shows', async () => {
    const { folders, counted } = await mapAndBrain();
    expect(folders.length).toBeGreaterThan(0);
    expect(folders.map((f) => f.name)).not.toContain('Inbox');
    expect(new Set(folders.map((f) => f.name))).toEqual(new Set([...counted.keys()].filter((n) => n !== 'Inbox')));
    for (const f of folders) {
      expect(f.entries).toBe(counted.get(f.name));
      expect(LIFECYCLES).toContain(f.lifecycle);
      expect(Date.parse(f.first)).toBeLessThanOrEqual(Date.parse(f.last));
    }
  });

  it("after a file run, maps the organiser's live folders, biggest first", async () => {
    let job = (await api('organise', { body: { task: 'file', engine: 'none' } })).body.job;
    for (let i = 0; i < 200 && !job.finished; i++) {
      await new Promise((r) => setTimeout(r, 50));
      job = (await api('organise')).body.job;
    }
    expect(job).toMatchObject({ finished: true, error: null });

    const { folders, counted } = await mapAndBrain();
    const live = ((await api('organiser')).body.folders as { name: string }[]).map((f) => f.name);
    expect(folders.length).toBeGreaterThan(1);
    for (const f of folders) {
      expect(live).toContain(f.name);
      expect(f.entries).toBe(counted.get(f.name));
    }
    expect(folders.map((f) => f.name)).not.toContain('Inbox');
    const sizes = folders.map((f) => f.entries);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
  });
});
