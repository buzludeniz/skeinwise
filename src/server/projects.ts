// Projects: each live organiser hub as a card of the same fields in the same order, so the page can set them side by
// side. Entries count only when they are visible (an included source, a thread that isn't "not mine"), as everywhere
// else in the app, and months and days are the person's own, in the time zone the page sends.

import type { DatabaseSync } from 'node:sqlite';
import { getRun, type Run, type RunEngine } from '../organiser/runs.ts';
import { type Hub, hubEntryIds, liveHubs } from '../organiser/views.ts';
import { entryRows } from './queries.ts';
import { LocalClock, serverZone } from './questions.ts';

/** How many months each card's sparkline covers, ending with this month. */
export const PROJECT_MONTHS = 12;
/** How many sources each card names. */
export const TOP_SOURCES = 3;

export interface ProjectSource {
  label: string;
  entries: number;
}

export interface ProjectRun {
  id: number;
  engine: RunEngine;
  model: string | null;
  finishedAt: string | null;
}

/** One card. The fields after the name keep this order, and the page shows them in it. */
export interface Project {
  id: number;
  name: string;
  /** Visible entries the hub holds. */
  entries: number;
  /** The local day (YYYY-MM-DD) of its first and last visible entry, or null with none. */
  first: string | null;
  last: string | null;
  /** Entries per month, oldest first, one for each of Projects.months. */
  months: number[];
  /** The sources most of its entries come from, most first; ties go by label. */
  sources: ProjectSource[];
  /** How many open ends the hub's own page lists. */
  openEnds: number;
  /** The run that wrote the hub. */
  run: ProjectRun | null;
}

export interface Projects {
  /** The months the sparklines cover (YYYY-MM, local), oldest first, ending with this month. */
  months: string[];
  /** Largest first; ties go by hub id. */
  projects: Project[];
}

/** The rows a card is counted from: one visible entry each. */
export interface ProjectRow {
  id: number;
  createdAt: string;
  source: string;
}

/** The `n` local months ending with the one that holds `now`, oldest first. */
export function monthKeys(now: string, clock: LocalClock, n = PROJECT_MONTHS): string[] {
  const at = clock.local(Date.parse(now));
  const out: string[] = [];
  for (let back = n - 1; back >= 0; back--) {
    const d = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - back, 1));
    out.push(d.toISOString().slice(0, 7));
  }
  return out;
}

function projectRun(run: Run | undefined): ProjectRun | null {
  return run ? { id: run.id, engine: run.engine, model: run.model, finishedAt: run.finishedAt } : null;
}

/** One hub's card, from the visible rows it holds (rows it doesn't hold, or without a date, are skipped). */
export function projectCard(
  hub: Pick<Hub, 'id' | 'name' | 'sections'>,
  held: readonly number[],
  rows: ReadonlyMap<number, ProjectRow>,
  run: Run | undefined,
  months: readonly string[],
  clock: LocalClock,
): Project {
  const slot = new Map(months.map((m, i) => [m, i]));
  const perMonth = new Array<number>(months.length).fill(0);
  const bySource = new Map<string, number>();
  let entries = 0;
  let first: number | null = null;
  let last: number | null = null;
  for (const id of held) {
    const row = rows.get(id);
    if (!row) continue;
    const t = Date.parse(row.createdAt);
    if (Number.isNaN(t)) continue;
    entries += 1;
    if (first === null || t < first) first = t;
    if (last === null || t > last) last = t;
    const i = slot.get(clock.local(t).toISOString().slice(0, 7));
    if (i !== undefined) perMonth[i]! += 1;
    bySource.set(row.source, (bySource.get(row.source) ?? 0) + 1);
  }
  const sources = [...bySource]
    .map(([label, n]) => ({ label, entries: n }))
    .sort((a, b) => b.entries - a.entries || a.label.localeCompare(b.label))
    .slice(0, TOP_SOURCES);
  return {
    id: hub.id,
    name: hub.name,
    entries,
    first: first === null ? null : clock.day(first),
    last: last === null ? null : clock.day(last),
    months: perMonth,
    sources,
    openEnds: hub.sections.open_ends.length,
    run: projectRun(run),
  };
}

export interface ProjectOptions {
  /** The record's "now", as an ISO moment. */
  now: string;
  /** An IANA time zone; the server's own when absent. */
  zone?: string;
}

/**
 * Every live hub as a card: deleted hubs and hubs a newer run replaced are left out (liveHubs). Throws a RangeError
 * for a time zone the runtime doesn't know.
 */
export function projects(db: DatabaseSync, options: ProjectOptions): Projects {
  const clock = new LocalClock(options.zone || serverZone());
  const months = monthKeys(options.now, clock);
  const rows = new Map<number, ProjectRow>(entryRows(db).map((r) => [r.id, { id: r.id, createdAt: r.createdAt, source: r.source }]));
  const runs = new Map<number, Run | undefined>();
  const runOf = (id: number) => {
    if (!runs.has(id)) runs.set(id, getRun(db, id));
    return runs.get(id);
  };
  const cards = liveHubs(db).map((hub) => projectCard(hub, hubEntryIds(db, hub.id), rows, runOf(hub.runId), months, clock));
  return { months, projects: cards.sort((a, b) => b.entries - a.entries || a.id - b.id) };
}
