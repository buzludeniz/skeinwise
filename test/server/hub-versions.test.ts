// A hub's versions (src/server/hub-versions.ts): the chain of hubs a refresh replaced, walked back from a live hub and
// given oldest first; a single version; a cycle and a missing link, where the walk stops; the cap of 50; a hub that
// isn't live. Then the route, GET /api/hubs/:id/versions, with its 404 in the existing error shape.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { HubSections } from '../../src/organiser/views.ts';
import { hubVersions, MAX_VERSIONS } from '../../src/server/hub-versions.ts';
import { type Running, startServer } from '../../src/server/serve.ts';
import { openDb } from '../../src/store/db.ts';
import { Store } from '../../src/store/store.ts';

const NOW = '2026-11-28T12:00:00.000Z';

const point = (text: string, entryId: number) => ({ text, entryId, date: '2026-11-01' });
const sections = (inShort: string[], entryId: number): HubSections => ({
  in_short: inShort.map((t) => point(t, entryId)),
  what_you_found: [],
  open_ends: [],
});

/** Rows written the way the organiser writes them: a run, then its hubs, then the entries each one holds. */
function rows(db: DatabaseSync) {
  return {
    run: (scope: string, finishedAt: string | null = NOW, status = 'done', engine = 'none') =>
      Number(
        db
          .prepare('INSERT INTO runs (task, engine, scope, status, started_at, finished_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run('hub', engine, scope, status, NOW, finishedAt).lastInsertRowid,
      ),
    hub: (name: string, runId: number, replaces: number | null = null, s: HubSections | string = sections([], 0)) =>
      Number(
        db
          .prepare('INSERT INTO hubs (name, sections, run_id, replaces) VALUES (?, ?, ?, ?)')
          .run(name, typeof s === 'string' ? s : JSON.stringify(s), runId, replaces).lastInsertRowid,
      ),
    hold: (hubId: number, entryId: number, runId: number) =>
      db.prepare('INSERT INTO hub_entries (hub_id, entry_id, run_id, score) VALUES (?, ?, ?, 1)').run(hubId, entryId, runId),
  };
}

/** Three entries of the person's own, for hubs to hold. */
function entries(store: Store): number[] {
  store.ingest({
    source: { kind: 'notes', label: 'notes', location: '/n' },
    threads: [],
    entries: ['one', 'two', 'three'].map((n, i) => ({
      externalId: `${n}.md`,
      kind: 'note' as const,
      speaker: 'you',
      title: n,
      createdAt: `2026-11-0${i + 1}T09:00:00.000Z`,
      body: `The ${n} note about the garden and the oven.`,
    })),
  });
  return store.allEntries().map((e) => e.id);
}

describe('hubVersions', () => {
  let db: DatabaseSync;
  let ids: number[];
  let r: ReturnType<typeof rows>;

  beforeEach(() => {
    const store = new Store(openDb(':memory:'), () => NOW);
    db = store.db;
    ids = entries(store);
    r = rows(db);
  });

  it('walks a refreshed hub back to its first version and gives the chain oldest first', () => {
    const first = r.run('all', '2026-11-10T08:00:00.000Z');
    const second = r.run('new', '2026-11-12T08:00:00.000Z', 'done', 'local');
    db.prepare("UPDATE runs SET model = 'qwen2.5' WHERE id = ?").run(second);
    const third = r.run('new', '2026-11-20T08:00:00.000Z');
    const a = r.hub('Bread', first, null, sections(['Rye needs a long rise.'], ids[0]!));
    r.hold(a, ids[0]!, first);
    const b = r.hub('Bread', second, a, sections(['Rye needs a long rise.', 'The oven runs hot.'], ids[1]!));
    r.hold(b, ids[0]!, second);
    r.hold(b, ids[1]!, second);
    const c = r.hub('Bread and ovens', third, b, sections(['The oven runs hot.'], ids[2]!));
    for (const e of ids) r.hold(c, e, third);
    // A later run listing an entry again: it is still one entry the hub holds.
    r.hold(c, ids[0]!, second);

    const versions = hubVersions(db, c)!;
    expect(versions.map((v) => v.hubId)).toEqual([a, b, c]);
    expect(versions.map((v) => v.runId)).toEqual([first, second, third]);
    expect(versions.map((v) => v.name)).toEqual(['Bread', 'Bread', 'Bread and ovens']);
    expect(versions.map((v) => v.finishedAt)).toEqual(['2026-11-10T08:00:00.000Z', '2026-11-12T08:00:00.000Z', '2026-11-20T08:00:00.000Z']);
    expect(versions.map((v) => v.entries)).toEqual([1, 2, 3]);
    expect(versions[1]).toMatchObject({ engine: 'local', model: 'qwen2.5' });
    expect(versions[0]).toMatchObject({ engine: 'none', model: null });
    expect(versions[1]!.sections.in_short.map((p) => p.text)).toEqual(['Rye needs a long rise.', 'The oven runs hot.']);
    expect(versions[2]!.sections).toEqual(sections(['The oven runs hot.'], ids[2]!));
  });

  it('gives a hub that was never refreshed as its one version', () => {
    const run = r.run('all');
    const hub = r.hub('Garden', run, null, sections(['Beans by the fence.'], ids[0]!));
    r.hold(hub, ids[0]!, run);
    const versions = hubVersions(db, hub)!;
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ hubId: hub, name: 'Garden', runId: run, finishedAt: NOW, entries: 1 });
  });

  it('stops at a cycle, giving each hub once', () => {
    const run = r.run('all');
    const later = r.run('new');
    const y = r.hub('Y', run);
    const x = r.hub('X', run, y);
    // Y now names X as the hub it replaced: X and Y replace each other.
    db.prepare('UPDATE hubs SET replaces = ? WHERE id = ?').run(x, y);
    const live = r.hub('Live', later, x);
    expect(hubVersions(db, live)!.map((v) => v.hubId)).toEqual([y, x, live]);
  });

  it('stops at a link to a hub that is gone', () => {
    const run = r.run('new');
    db.exec('PRAGMA foreign_keys = OFF');
    const hub = r.hub('Orphan', run, 999_999);
    db.exec('PRAGMA foreign_keys = ON');
    expect(hubVersions(db, hub)!.map((v) => v.hubId)).toEqual([hub]);
  });

  it(`keeps the newest ${MAX_VERSIONS} versions of a longer chain, ending with the live hub`, () => {
    const made: number[] = [];
    let before: number | null = null;
    for (let i = 0; i < MAX_VERSIONS + 10; i++) {
      before = r.hub(`v${i}`, r.run(i === 0 ? 'all' : 'new'), before);
      made.push(before);
    }
    const versions = hubVersions(db, made.at(-1)!)!;
    expect(versions).toHaveLength(MAX_VERSIONS);
    expect(versions.map((v) => v.hubId)).toEqual(made.slice(-MAX_VERSIONS));
  });

  it('gives undefined for a hub that isn’t live: replaced, deleted, from an undone run, or never there', () => {
    const run = r.run('all');
    const later = r.run('new');
    const old = r.hub('Old', run);
    r.hub('New', later, old);
    expect(hubVersions(db, old)).toBeUndefined();

    const correction = Number(
      db.prepare("INSERT INTO runs (task, engine, scope, status, started_at) VALUES ('correction', 'you', 'hub', 'done', ?)").run(NOW).lastInsertRowid,
    );
    const deleted = r.hub('Deleted', run);
    db.prepare('UPDATE hubs SET deleted_by = ? WHERE id = ?').run(correction, deleted);
    expect(hubVersions(db, deleted)).toBeUndefined();

    const undone = r.hub('Undone', r.run('new', NOW, 'undone'));
    expect(hubVersions(db, undone)).toBeUndefined();
    expect(hubVersions(db, 999_999)).toBeUndefined();
  });

  it('gives an empty list for a section an odd row lacks, and for a run that is gone', () => {
    const run = r.run('all', null);
    const hub = r.hub('Odd', run, null, '{}');
    const [v] = hubVersions(db, hub)!;
    expect(v!.sections).toEqual({ in_short: [], what_you_found: [], open_ends: [] });
    expect(v!.finishedAt).toBeNull();
  });
});

describe('GET /api/hubs/:id/versions', () => {
  let dir: string;
  let app: Running;
  let live: number;
  let first: number;
  let replaced: number;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'skeinwise-hub-versions-'));
    app = await startServer({ home: join(dir, 'home'), port: 0, webDir: null, scanRoot: join(dir, 'scan') });
    const ids = entries(app.store);
    const r = rows(app.store.db);
    const all = r.run('all', '2026-11-10T08:00:00.000Z');
    const fresh = r.run('new', '2026-11-12T08:00:00.000Z');
    first = r.hub('Bread', all, null, sections(['Rye needs a long rise.'], ids[0]!));
    r.hold(first, ids[0]!, all);
    replaced = first;
    live = r.hub('Bread', fresh, first, sections(['The oven runs hot.'], ids[1]!));
    r.hold(live, ids[0]!, fresh);
    r.hold(live, ids[1]!, fresh);
  });

  afterAll(async () => {
    await app?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const get = async (path: string, token: string | null = app.token) => {
    const res = await fetch(`http://127.0.0.1:${app.port}/api/${path}`, { headers: token ? { 'X-Skeinwise-Token': token } : {} });
    return { status: res.status, body: (await res.json()) as any };
  };

  it('answers with the versions, oldest first', async () => {
    const { status, body } = await get(`hubs/${live}/versions`);
    expect(status).toBe(200);
    expect(body.versions.map((v: { hubId: number }) => v.hubId)).toEqual([first, live]);
    expect(body.versions[0]).toMatchObject({ name: 'Bread', entries: 1, finishedAt: '2026-11-10T08:00:00.000Z', engine: 'none' });
    expect(body.versions[1].sections.in_short[0].text).toBe('The oven runs hot.');
  });

  it('answers 404 in the existing error shape for a hub that isn’t live, and 400 for a bad id', async () => {
    expect(await get(`hubs/${replaced}/versions`)).toEqual({ status: 404, body: { error: 'No such hub' } });
    expect(await get('hubs/999999/versions')).toEqual({ status: 404, body: { error: 'No such hub' } });
    expect((await get('hubs/0/versions')).status).toBe(400);
  });

  it('is behind the token, as its neighbours are', async () => {
    expect((await get(`hubs/${live}/versions`, null)).status).toBe(401);
  });
});
