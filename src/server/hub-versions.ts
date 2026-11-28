// A hub's versions, for the hub panel's version slider (web/src/views/HubVersions.tsx). A run over new entries writes a
// fresh copy of each hub they touch, and the copy's `replaces` holds the hub it replaced (src/organiser/hubs.ts
// saveHub); the older rows stay in the table, sections and all. This walks that chain back from a live hub.

import type { DatabaseSync } from 'node:sqlite';
import { getLiveHub, type HubSections } from '../organiser/views.ts';

/** The most versions a hub gives: the newest ones, so the live hub is always among them. */
export const MAX_VERSIONS = 50;

export interface HubVersion {
  hubId: number;
  name: string;
  runId: number;
  /** The run's engine and model, for the band's line (web/src/provenance.ts addedLine); null if the run is gone. */
  engine: string | null;
  model: string | null;
  /** When the run that wrote this version finished; null if it is gone or never finished. */
  finishedAt: string | null;
  sections: HubSections;
  /** How many entries this version held. */
  entries: number;
}

interface Row {
  hubId: number;
  name: string;
  runId: number;
  replaces: number | null;
  sections: string;
  engine: string | null;
  model: string | null;
  finishedAt: string | null;
  entries: number;
}

const EMPTY: HubSections = { in_short: [], what_you_found: [], open_ends: [] };

/** A version's sections as saved, with any section an older or odd row lacks given as empty. */
function readSections(json: string): HubSections {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { ...EMPTY };
  }
  const s = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as Partial<HubSections>;
  return {
    in_short: Array.isArray(s.in_short) ? s.in_short : [],
    what_you_found: Array.isArray(s.what_you_found) ? s.what_you_found : [],
    open_ends: Array.isArray(s.open_ends) ? s.open_ends : [],
  };
}

/**
 * A live hub's versions, oldest first, ending with the live hub itself. The walk follows `replaces` back and stops at a
 * row that is missing, at a hub it has already met (a cycle), and after MAX_VERSIONS. Undefined when the hub isn't live
 * (deleted, replaced by a newer copy, from an undone run, or never there).
 */
export function hubVersions(db: DatabaseSync, id: number): HubVersion[] | undefined {
  if (!getLiveHub(db, id)) return undefined;
  const read = db.prepare(
    `SELECT h.id AS hubId, h.name, h.run_id AS runId, h.replaces, h.sections, r.engine, r.model, r.finished_at AS finishedAt,
            (SELECT COUNT(DISTINCT he.entry_id) FROM hub_entries he WHERE he.hub_id = h.id) AS entries
     FROM hubs h LEFT JOIN runs r ON r.id = h.run_id WHERE h.id = ?`,
  );
  const newestFirst: HubVersion[] = [];
  const seen = new Set<number>();
  let at: number | null = id;
  while (at !== null && newestFirst.length < MAX_VERSIONS && !seen.has(at)) {
    seen.add(at);
    const row = read.get(at) as Row | undefined;
    if (!row) break;
    newestFirst.push({
      hubId: row.hubId,
      name: row.name,
      runId: row.runId,
      engine: row.engine,
      model: row.model,
      finishedAt: row.finishedAt,
      sections: readSections(row.sections),
      entries: Number(row.entries),
    });
    at = row.replaces;
  }
  return newestFirst.reverse();
}
