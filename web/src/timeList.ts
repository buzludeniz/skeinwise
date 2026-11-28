// The time list docked on the brain's left edge (ui/TimeList.tsx): the record's years, newest first, each folding open
// to its months and how many entries each holds, and the brain's points that fall in a month. The counts come from the
// server's table by month (/api/table?x=time), so they are the whole record's: past 20,000 entries the brain draws a
// sample, and its points would undercount. The points a month lights are the sample's. Pure, so the unit tests can run
// it without a page.

import type { BrainPoint, Table } from './types.ts';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export interface MonthRow {
  /** "2026-11", as the server names a month. */
  key: string;
  /** "November". */
  name: string;
  /** "November 2026": the lit chip's label. */
  label: string;
  count: number;
}

export interface YearRow {
  year: string;
  count: number;
  /** Newest first. */
  months: MonthRow[];
  /** Only the newest year starts open. */
  open: boolean;
}

/** Each month's entries: the sum of its column. The rows split a month by speaker, and every entry is in one row. */
export function monthTotals(table: Pick<Table, 'xs' | 'cells'>): number[] {
  return table.xs.map((_, xi) => table.cells.reduce((n, row) => n + (row[xi] ?? 0), 0));
}

/** "2026-11" → "November 2026". */
export function monthLabel(key: string): string {
  return `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
}

/**
 * The record's years, newest first, each with its months newest first. The server keeps the empty months between the
 * first and the last, so the axis has no gaps; the list leaves them out, as there is nothing in them to light.
 */
export function foldYears(table: Pick<Table, 'xs' | 'cells'>): YearRow[] {
  const totals = monthTotals(table);
  const years = new Map<string, YearRow>();
  table.xs.forEach((key, i) => {
    const count = totals[i] ?? 0;
    if (count <= 0) return;
    const year = key.slice(0, 4);
    let row = years.get(year);
    if (!row) years.set(year, (row = { year, count: 0, months: [], open: false }));
    row.count += count;
    row.months.push({ key, name: MONTH_NAMES[Number(key.slice(5, 7)) - 1]!, label: monthLabel(key), count });
  });
  const rows = [...years.values()].sort((a, b) => b.year.localeCompare(a.year));
  for (const row of rows) row.months.sort((a, b) => b.key.localeCompare(a.key));
  if (rows[0]) rows[0].open = true;
  return rows;
}

/** A time's month as the server counts it (the first seven characters of the UTC date): "2026-11". */
export function monthOf(time: number): string {
  const d = new Date(time);
  return `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The brain's entry ids by month. A point without a time is in no month; a month the sample missed has no key. */
export function idsByMonth(points: readonly BrainPoint[]): Map<string, number[]> {
  const months = new Map<string, number[]>();
  for (const p of points) {
    const time = p[7];
    // An entry without a date comes as NaN (Date.parse) or null.
    if (!Number.isFinite(time)) continue;
    const key = monthOf(time);
    const ids = months.get(key);
    if (ids) ids.push(p[0]);
    else months.set(key, [p[0]]);
  }
  return months;
}
