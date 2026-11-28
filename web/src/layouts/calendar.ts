// Calendar: a floor of days, seen from in front and above. Each local year is one band along z, newest at the front;
// inside a band, x is the week of the year (Monday to Sunday weeks, so 53 columns, or 54 when a leap year starts on a
// Sunday) and z the weekday, Monday at the back of the band and Sunday at its front. A day's entries stack up from the
// floor in a small column on that day's cell, oldest at the bottom. A record of more than six years keeps its newest six
// bands and folds the older entries into one band at the back, laid out by week and weekday the same way. Pure: the
// same points always give the same picture, and a regroup changes nothing (colour groups play no part here).

import type { LocalClock } from '../../../src/server/questions.ts';
import { hash01, type LayoutPoint } from '../layout.ts';
import type { Guides, TimeLayout } from './time.ts';

const DAY = 86_400_000;

/** One week column, and one weekday row: square cells, 53 of them over 4 wide. */
export const CELL = 4 / 53;
/** The left edge of every band: week 1 starts here. */
export const LEFT = -2;
/** The highest a day's column rises, on the busiest day. */
export const TOP = 0.8;
/** The most one entry adds to its column, so a record of quiet days lies low rather than in tall sparse towers. */
export const STEP = 0.04;
/** Bands of their own; older years share one band at the back. */
export const BANDS = 6;
/** The gap between two bands: one cell. */
const GAP = CELL;
/** Room in front of the front band for the month initials. */
const LABEL_ROW = 0.12;
/** Where the band labels sit: left of week 1, far enough that a span such as 2012–2019 clears the first column. */
const LABEL_X = LEFT - 0.25;
/** How far a point may stray from its cell's centre, as a share of the cell: enough that a column isn't a line. */
const JIGGLE = 0.6;
const MONTH_INITIALS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];

/** Monday 0 to Sunday 6, for a day number (days since 1970-01-01, a Thursday). */
function weekday(day: number): number {
  return (((day + 3) % 7) + 7) % 7;
}

/** The year, week column and weekday row of a local day number. Week 0 holds 1 January, whatever its weekday. */
export function cellOf(day: number): { year: number; col: number; row: number } {
  const year = new Date(day * DAY).getUTCFullYear();
  const jan1 = Date.UTC(year, 0, 1) / DAY;
  return { year, col: Math.floor((day - jan1 + weekday(jan1)) / 7), row: weekday(day) };
}

/** The week columns a year spans: 53, or 54 for a leap year that starts on a Sunday (2012, 2040). */
export function weeksIn(year: number): number {
  return cellOf(Date.UTC(year, 11, 31) / DAY).col + 1;
}

/** The week column holding the first of each month, and the year's column count after them: 13 numbers. */
function monthColumns(year: number): number[] {
  return [...Array.from({ length: 12 }, (_, m) => cellOf(Date.UTC(year, m, 1) / DAY).col), weeksIn(year)];
}

export interface Band {
  /** The years it holds: one for a year's own band, several for the older band at the back. */
  from: number;
  to: number;
  /** The year, or the older band's span ("2012–2019"). */
  label: string;
  /** Its back edge (Monday's side) and front edge (Sunday's side) along z. */
  back: number;
  front: number;
  /** Its week columns: the most of any year it holds. */
  weeks: number;
}

export interface CalendarFrame {
  /** Newest first, so bands[0] is the front band. */
  bands: Band[];
  /** Where undated entries stack, behind the back band, or null when every entry has a time. */
  undatedZ: number | null;
}

/**
 * The bands for a record whose local years run from first to last, every year between included, so a quiet year shows
 * as an empty band. The whole floor, the month row in front and the undated row behind, is centred on z = 0.
 */
export function calendarFrame(first: number, last: number, undated: boolean): CalendarFrame {
  const depth = 7 * CELL;
  const span = Number.isFinite(first) ? last - first + 1 : 0;
  const own = Math.min(span, BANDS);
  const count = own + (span > BANDS ? 1 : 0);
  const extent = (count ? LABEL_ROW + count * depth + (count - 1) * GAP : 0) + (undated ? (count ? GAP : 0) + CELL : 0);
  const front0 = extent / 2 - (count ? LABEL_ROW : 0);
  const bands: Band[] = [];
  for (let k = 0; k < count; k++) {
    const front = front0 - k * (depth + GAP);
    const older = k === BANDS;
    const from = older ? first : last - k;
    const to = older ? last - BANDS : last - k;
    let weeks = 0;
    for (let y = from; y <= to; y++) weeks = Math.max(weeks, weeksIn(y));
    bands.push({ from, to, label: from === to ? String(from) : `${from}–${to}`, back: front - depth, front, weeks });
  }
  const undatedZ = undated ? (count ? bands[count - 1]!.back - GAP - CELL / 2 : 0) : null;
  return { bands, undatedZ };
}

/** Each point's local day (NaN when it has no time) and the record's first and last local years. */
function readDays(points: readonly LayoutPoint[], clock: LocalClock) {
  const days = new Float64Array(points.length);
  let first = Infinity;
  let last = -Infinity;
  let undated = 0;
  // Days come in runs, so remember the last day's year rather than making a Date for every entry.
  let seenDay = Number.NaN;
  let seenYear = 0;
  points.forEach((p, i) => {
    if (!Number.isFinite(p.time)) {
      days[i] = Number.NaN;
      undated++;
      return;
    }
    const day = clock.dayNumber(p.time);
    days[i] = day;
    if (day !== seenDay) {
      seenDay = day;
      seenYear = new Date(day * DAY).getUTCFullYear();
      if (seenYear < first) first = seenYear;
      if (seenYear > last) last = seenYear;
    }
  });
  return { days, first, last, undated };
}

/** The cells a frame can hold: seven bands of up to 54 weeks of 7 days, then one for the undated stack. */
const ROWS_PER_BAND = 54 * 7;
const UNDATED = (BANDS + 1) * ROWS_PER_BAND;

function place(points: readonly LayoutPoint[], clock: LocalClock): Float32Array {
  const n = points.length;
  const out = new Float32Array(n * 3);
  if (!n) return out;
  const { days, first, last, undated } = readDays(points, clock);
  const frame = calendarFrame(first, last, undated > 0);
  const olderYears = frame.bands.length > BANDS ? frame.bands[BANDS]!.to - frame.bands[BANDS]!.from + 1 : 1;

  const key = new Int32Array(n);
  const col = new Int8Array(n);
  const row = new Int8Array(n);
  const band = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    const day = days[i]!;
    if (Number.isNaN(day)) {
      key[i] = UNDATED;
      continue;
    }
    const c = cellOf(day);
    const b = Math.min(last - c.year, BANDS);
    col[i] = c.col;
    row[i] = c.row;
    band[i] = b;
    key[i] = b * ROWS_PER_BAND + c.col * 7 + c.row;
  }

  // Oldest at the bottom of each column: rank each entry within its cell by time, then id.
  const time = new Float64Array(n);
  points.forEach((p, i) => (time[i] = Number.isFinite(p.time) ? p.time : 0));
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => time[a]! - time[b]! || points[a]!.id - points[b]!.id);
  const counts = new Int32Array(UNDATED + 1);
  const rank = new Int32Array(n);
  for (const i of order) rank[i] = counts[key[i]!]!++;

  // Scale by the tallest column, so the busiest day reaches TOP. The older band's cells hold the same day of several
  // years, so they rise by their average per year: a day there is as tall as a day of that week and weekday was, on
  // the average year, and never taller than TOP.
  let tallest = 0;
  for (let k = 0; k < UNDATED; k++) {
    if (!counts[k]) continue;
    const per = Math.floor(k / ROWS_PER_BAND) === BANDS ? olderYears : 1;
    tallest = Math.max(tallest, counts[k]! / per);
  }
  const step = tallest ? Math.min(STEP, TOP / tallest) : STEP;
  const undatedStep = undated ? Math.min(step, TOP / undated) : step;

  for (let i = 0; i < n; i++) {
    const id = points[i]!.id;
    const jx = (hash01(id, 41) - 0.5) * JIGGLE;
    const jz = (hash01(id, 42) - 0.5) * JIGGLE;
    if (key[i] === UNDATED) {
      out[i * 3] = LEFT + (0.5 + jx) * CELL;
      out[i * 3 + 1] = (rank[i]! + 0.5) * undatedStep;
      out[i * 3 + 2] = frame.undatedZ! + jz * CELL;
      continue;
    }
    const b = band[i]!;
    out[i * 3] = LEFT + (col[i]! + 0.5 + jx) * CELL;
    out[i * 3 + 1] = ((rank[i]! + 0.5) * step) / (b === BANDS ? olderYears : 1);
    out[i * 3 + 2] = frame.bands[b]!.back + (row[i]! + 0.5 + jz) * CELL;
  }
  return out;
}

function guides(points: readonly LayoutPoint[], clock: LocalClock): Guides {
  if (!points.length) return { lines: new Float32Array(0), labels: [] };
  const { first, last, undated } = readDays(points, clock);
  const frame = calendarFrame(first, last, undated > 0);
  const v: number[] = [];
  const labels: Guides['labels'] = [];
  const seg = (x0: number, z0: number, x1: number, z1: number) => v.push(x0, 0, z0, x1, 0, z1);
  for (const b of frame.bands) {
    const right = LEFT + b.weeks * CELL;
    seg(LEFT, b.back, right, b.back);
    seg(right, b.back, right, b.front);
    seg(right, b.front, LEFT, b.front);
    seg(LEFT, b.front, LEFT, b.back);
    // A faint line where each month's first week starts, February to December (January's is the band's left edge).
    // The older band takes its newest year's months: they move by a column at most from year to year.
    const months = monthColumns(b.to);
    for (let m = 1; m < 12; m++) {
      const x = LEFT + months[m]! * CELL;
      seg(x, b.back, x, b.front);
    }
    labels.push({ text: b.label, at: [LABEL_X, 0, (b.back + b.front) / 2] });
  }
  const front = frame.bands[0];
  if (front) {
    // The month initials along the front band, each centred on the weeks its month spans. A screen reader skips them:
    // twelve letters say nothing heard, and the reading line says the weeks run left to right.
    const months = monthColumns(front.to);
    const lastCol = (m: number) => cellOf(Date.UTC(front.to, m + 1, 1) / DAY - 1).col;
    for (let m = 0; m < 12; m++) {
      const x = LEFT + ((months[m]! + lastCol(m) + 1) / 2) * CELL;
      labels.push({ text: MONTH_INITIALS[m]!, at: [x, 0, front.front + LABEL_ROW * 0.6], hidden: true });
    }
  }
  if (frame.undatedZ !== null) labels.push({ text: 'Undated', at: [LABEL_X, 0, frame.undatedZ] });
  return { lines: new Float32Array(v), labels };
}

export const calendar: TimeLayout = {
  place,
  guides,
  view: { yaw: 0, pitch: 0.7, turns: false },
  reading: 'Each band is a year, newest in front, with its weeks running left to right. Each column is one day, as tall as that day was busy.',
};
