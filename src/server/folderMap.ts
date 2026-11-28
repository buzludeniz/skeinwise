// The folder map in Threads (web/src/ui/FolderMap.tsx): each folder's size, first and last entry, and where it sits in
// its life: new, active, quiet or left alone.
//
// It counts the rows /api/brain draws from (entryRows), so a box's number is what the folder's row in the side list
// shows when it's clicked. After a file run those rows sit in the organiser's live folders (liveFolders, each entry in
// the first that holds it); before one, a note sits in the folder it came in and everything else in the Inbox. The
// Inbox holds what no folder took, so it isn't on the map.
//
// The lifecycle counts whole elapsed days from the server's clock, the way question 6 ("What have I left alone?")
// does, so it needs no time zone: a folder is quiet 90 days after its last entry wherever the page is.

import type { EntryRow } from './buckets.ts';

export const LIFECYCLES = ['new', 'active', 'quiet', 'alone'] as const;
export type Lifecycle = (typeof LIFECYCLES)[number];

/** A folder whose first entry is younger than this many days is new. */
export const NEW_DAYS = 30;
/** No entry for this many days: quiet. */
export const QUIET_DAYS = 90;
/** No entry for this many days: left alone. */
export const ALONE_DAYS = 365;

/** The folder the rows put unfiled entries in (src/server/queries.ts). */
const INBOX = 'Inbox';
const DAY = 86_400_000;

export interface MapFolder {
  name: string;
  entries: number;
  /** The first and the last entry's time, ISO. */
  first: string;
  last: string;
  lifecycle: Lifecycle;
}

/**
 * Where a folder is in its life, from its first and last entry (ms) and now. New wins while the first entry is under
 * NEW_DAYS old; otherwise the time since the last entry decides. A date ahead of now counts as today.
 */
export function lifecycle(first: number, last: number, now: number): Lifecycle {
  if (now - first < NEW_DAYS * DAY) return 'new';
  const idle = now - last;
  if (idle >= ALONE_DAYS * DAY) return 'alone';
  if (idle >= QUIET_DAYS * DAY) return 'quiet';
  return 'active';
}

/** Every folder but the Inbox, biggest first, then by name. A row whose date can't be read is left out. */
export function folderMap(rows: readonly Pick<EntryRow, 'folder' | 'createdAt'>[], now: string): MapFolder[] {
  const at = Date.parse(now);
  if (Number.isNaN(at)) throw new Error(`Not a date: ${now}`);
  const folders = new Map<string, { entries: number; first: number; last: number }>();
  for (const row of rows) {
    if (row.folder === INBOX) continue;
    const t = Date.parse(row.createdAt);
    if (Number.isNaN(t)) continue;
    const f = folders.get(row.folder);
    if (f) {
      f.entries += 1;
      f.first = Math.min(f.first, t);
      f.last = Math.max(f.last, t);
    } else folders.set(row.folder, { entries: 1, first: t, last: t });
  }
  return [...folders.entries()]
    .map(([name, f]) => ({
      name,
      entries: f.entries,
      first: new Date(f.first).toISOString(),
      last: new Date(f.last).toISOString(),
      lifecycle: lifecycle(f.first, f.last, at),
    }))
    .sort((a, b) => b.entries - a.entries || a.name.localeCompare(b.name));
}
