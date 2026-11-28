import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../../src/cli.ts';
import { loadConfig, saveConfig } from '../../src/config.ts';
import { DEMO_NOW, writeDemo } from '../../src/demo/demo.ts';
import { readImports } from '../../src/importers/detect.ts';
import { deleteHub } from '../../src/organiser/corrections.ts';
import { type RunOptions, runSteps, steps } from '../../src/organiser/organise.ts';
import { RecordView } from '../../src/organiser/record.ts';
import type { Run } from '../../src/organiser/runs.ts';
import { hubEntryIds, liveHubs } from '../../src/organiser/views.ts';
import { monthKeys, PROJECT_MONTHS, type ProjectRow, projectCard, projects } from '../../src/server/projects.ts';
import { LocalClock } from '../../src/server/questions.ts';
import { type Running, startServer } from '../../src/server/serve.ts';
import { openDb } from '../../src/store/db.ts';
import { Store } from '../../src/store/store.ts';

const FIELDS = ['id', 'name', 'entries', 'first', 'last', 'months', 'sources', 'openEnds', 'run'];
const UTC = new LocalClock('UTC');
const item = (entryId: number) => ({ text: 'x', entryId, date: '2026-01-01' });

function hub(id: number, openEnds = 0) {
  return { id, name: `Hub ${id}`, sections: { in_short: [], what_you_found: [], open_ends: Array.from({ length: openEnds }, (_, i) => item(i + 1)) } };
}

function rows(list: [number, string, string][]): Map<number, ProjectRow> {
  return new Map(list.map(([id, createdAt, source]) => [id, { id, createdAt, source }]));
}

const RUN: Run = {
  id: 41,
  task: 'hub',
  engine: 'local',
  model: 'qwen3-4b',
  scope: 'all',
  schemaId: null,
  status: 'done',
  counts: {},
  message: null,
  detail: null,
  mark: 0,
  tokensIn: 10,
  tokensOut: 5,
  startedAt: '2026-11-01T10:00:00.000Z',
  finishedAt: '2026-11-01T10:05:00.000Z',
};

describe('monthKeys', () => {
  it('gives twelve months ending with this one, across a year', () => {
    const months = monthKeys('2026-02-10T12:00:00Z', UTC);
    expect(months).toHaveLength(PROJECT_MONTHS);
    expect(months[0]).toBe('2025-03');
    expect(months.at(-1)).toBe('2026-02');
  });

  it('takes this month in the zone: the last evening of a month in New York is already the next in Berlin', () => {
    expect(monthKeys('2026-10-31T23:30:00Z', new LocalClock('America/New_York')).at(-1)).toBe('2026-10');
    expect(monthKeys('2026-10-31T23:30:00Z', new LocalClock('Europe/Berlin')).at(-1)).toBe('2026-11');
  });
});

describe('projectCard', () => {
  const months = monthKeys('2026-11-20T18:00:00Z', UTC);

  it('keeps the fields in their fixed order', () => {
    const card = projectCard(hub(1, 2), [1], rows([[1, '2026-11-02T09:00:00Z', 'Notes']]), RUN, months, UTC);
    expect(Object.keys(card)).toEqual(FIELDS);
    expect(card).toEqual({
      id: 1,
      name: 'Hub 1',
      entries: 1,
      first: '2026-11-02',
      last: '2026-11-02',
      months: [...new Array(11).fill(0), 1],
      sources: [{ label: 'Notes', entries: 1 }],
      openEnds: 2,
      run: { id: 41, engine: 'local', model: 'qwen3-4b', finishedAt: '2026-11-01T10:05:00.000Z' },
    });
  });

  it('counts each month and day in the zone', () => {
    const held = rows([
      [1, '2026-10-31T23:30:00Z', 'Notes'],
      [2, '2026-10-15T12:00:00Z', 'Notes'],
    ]);
    const utc = projectCard(hub(1), [1, 2], held, RUN, months, UTC);
    const berlin = new LocalClock('Europe/Berlin');
    const local = projectCard(hub(1), [1, 2], held, RUN, monthKeys('2026-11-20T18:00:00Z', berlin), berlin);
    expect(utc.months.slice(-2)).toEqual([2, 0]);
    expect(local.months.slice(-2)).toEqual([1, 1]);
    expect([utc.first, utc.last]).toEqual(['2026-10-15', '2026-10-31']);
    expect([local.first, local.last]).toEqual(['2026-10-15', '2026-11-01']);
  });

  it('counts every entry but draws only the last twelve months', () => {
    const card = projectCard(
      hub(1),
      [1, 2, 3],
      rows([
        [1, '2023-05-01T10:00:00Z', 'Notes'],
        [2, '2025-12-01T10:00:00Z', 'Notes'],
        [3, '2026-11-01T10:00:00Z', 'Notes'],
      ]),
      RUN,
      months,
      UTC,
    );
    expect(card.entries).toBe(3);
    expect(card.months.reduce((a, b) => a + b, 0)).toBe(2);
    expect(card.months[0]).toBe(1);
    expect(card.first).toBe('2023-05-01');
  });

  it('names the top three sources, most first and ties by label', () => {
    const list: [number, string, string][] = [
      [1, '2026-01-01T00:00:00Z', 'Claude'],
      [2, '2026-01-02T00:00:00Z', 'Notes'],
      [3, '2026-01-03T00:00:00Z', 'Notes'],
      [4, '2026-01-04T00:00:00Z', 'ChatGPT'],
      [5, '2026-01-05T00:00:00Z', 'Codex'],
      [6, '2026-01-06T00:00:00Z', 'Codex'],
      [7, '2026-01-07T00:00:00Z', 'Notes'],
    ];
    const card = projectCard(hub(1), [1, 2, 3, 4, 5, 6, 7], rows(list), RUN, months, UTC);
    expect(card.sources).toEqual([
      { label: 'Notes', entries: 3 },
      { label: 'Codex', entries: 2 },
      { label: 'ChatGPT', entries: 1 },
    ]);
  });

  it('gives a hub with no visible entries empty fields, not made-up ones', () => {
    // Entry 9 is held but hidden (not among the visible rows), so it doesn't count.
    const card = projectCard(hub(3, 1), [9], rows([[1, '2026-01-01T00:00:00Z', 'Notes']]), undefined, months, UTC);
    expect(card).toMatchObject({ entries: 0, first: null, last: null, sources: [], openEnds: 1, run: null });
    expect(card.months).toEqual(new Array(12).fill(0));
  });
});

describe('projects on the demo record', () => {
  let dir: string;
  let store: Store;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'skeinwise-projects-'));
    writeDemo(dir);
    store = new Store(openDb(':memory:'), () => DEMO_NOW);
    for (const p of ['chatgpt', 'claude', 'claude-code', 'notes']) for (const b of readImports(join(dir, p))) store.ingest(b);
    const none: Omit<RunOptions, 'task'> = { scope: { kind: 'all' }, engine: 'none', yes: false, budget: 0, progress: () => {} };
    await runSteps(store, new RecordView(store), steps(store, 'all'), none);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const now = () => ({ now: DEMO_NOW, zone: 'UTC' });

  it('gives one card per live hub, largest first, each counting the entries it holds', () => {
    const hubs = liveHubs(store.db);
    expect(hubs.length).toBeGreaterThanOrEqual(2);
    const got = projects(store.db, now());
    expect(got.months.at(-1)).toBe('2026-11');
    expect(got.projects.map((p) => p.id).sort((a, b) => a - b)).toEqual(hubs.map((h) => h.id).sort((a, b) => a - b));
    for (const p of got.projects) {
      expect(Object.keys(p)).toEqual(FIELDS);
      expect(p.entries).toBe(hubEntryIds(store.db, p.id).length);
      expect(p.run).toMatchObject({ engine: 'none', id: hubs.find((h) => h.id === p.id)!.runId });
      expect(p.months.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(p.entries);
      expect(p.sources.length).toBeGreaterThan(0);
    }
    const sizes = got.projects.map((p) => p.entries);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
  });

  it('leaves out a deleted hub and a replaced one, and shows the hub that replaced it', () => {
    const [gone, old] = liveHubs(store.db);
    deleteHub(store, gone!.id);
    const made = store.db
      .prepare('INSERT INTO hubs (name, sections, run_id, replaces) VALUES (?, ?, ?, ?)')
      .run('A newer reading', JSON.stringify(hub(0).sections), old!.runId, old!.id);
    const newer = Number(made.lastInsertRowid);
    const ids = projects(store.db, now()).projects.map((p) => p.id);
    expect(ids).not.toContain(gone!.id);
    expect(ids).not.toContain(old!.id);
    expect(ids).toContain(newer);
    // The new hub holds nothing yet: it is still a card, with empty fields.
    expect(projects(store.db, now()).projects.find((p) => p.id === newer)).toMatchObject({ name: 'A newer reading', entries: 0, first: null, sources: [] });
  });

  it('stops counting entries from a thread marked not mine', () => {
    const card = projects(store.db, now()).projects.find((p) => p.entries > 0)!;
    const threads = new Set(hubEntryIds(store.db, card.id).map((id) => store.getEntry(id)?.threadId ?? null));
    const thread = [...threads].find((t): t is number => t !== null)!;
    const hidden = hubEntryIds(store.db, card.id).filter((id) => store.getEntry(id)?.threadId === thread).length;
    store.setNotMine(thread, true);
    try {
      expect(projects(store.db, now()).projects.find((p) => p.id === card.id)!.entries).toBe(card.entries - hidden);
    } finally {
      store.setNotMine(thread, false);
    }
  });

  it('refuses a time zone the runtime does not know', () => {
    expect(() => projects(store.db, { now: DEMO_NOW, zone: 'Mars/Olympus_Mons' })).toThrow(RangeError);
  });
});

describe('GET /api/projects', () => {
  let dir: string;
  let home: string;
  let app: Running;

  const get = async (path: string, token: string | null = app.token) => {
    const res = await fetch(`http://127.0.0.1:${app.port}/api/${path}`, { headers: token === null ? {} : { 'X-Skeinwise-Token': token } });
    return { status: res.status, body: (await res.json()) as any };
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'skeinwise-projects-api-'));
    home = join(dir, 'home');
    const io = { out: () => undefined, err: () => undefined, env: { SKEINWISE_HOME: home } };
    expect(await main(['demo'], io)).toBe(0);
    saveConfig(home, { ...loadConfig(home), engine: 'none' });
    expect(await main(['run', 'all', '--engine', 'none'], io)).toBe(0);
    app = await startServer({ home, port: 0, webDir: null, scanRoot: join(dir, 'scan') });
  });

  afterAll(async () => {
    await app?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('answers with the cards, in the zone the page sends', async () => {
    const { status, body } = await get('projects?tz=Europe%2FBerlin');
    expect(status).toBe(200);
    expect(body.months).toHaveLength(PROJECT_MONTHS);
    expect(body.projects.length).toBeGreaterThanOrEqual(2);
    expect(Object.keys(body.projects[0])).toEqual(FIELDS);
  });

  it('refuses a bad time zone with 400', async () => {
    expect((await get('projects?tz=Mars%2FOlympus_Mons')).status).toBe(400);
    expect((await get('projects?tz=not%20a%20zone')).status).toBe(400);
  });

  it('sits behind the token and the lock', async () => {
    expect((await get('projects', null)).status).toBe(401);
    expect((await get('projects', 'wrong')).status).toBe(401);
    const post = (path: string) => fetch(`http://127.0.0.1:${app.port}/api/${path}`, { method: 'POST', headers: { 'X-Skeinwise-Token': app.token } });
    expect((await post('lock')).status).toBe(200);
    try {
      expect((await get('projects')).status).toBe(423);
    } finally {
      expect((await post('unlock')).status).toBe(200);
    }
    expect((await get('projects')).status).toBe(200);
  });
});
