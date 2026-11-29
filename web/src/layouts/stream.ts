// Stream: the record left to right in time, oldest on the left. Each column is a local month (a local day when the
// record is under three months long, so a short record still spreads across the width), and in each column every
// colour group stacks into a band, in the legend's order from the top, with the whole column centred on y = 0. A busy
// month is a thick column and a quiet one thin; the busiest reaches STREAM_TOP. Inside its band a point sits at a hashed
// spot with a little hashed depth, so the stream reads as 3D when turned. Undated entries wait in a thin column of
// their own just left of the oldest.

import type { LocalClock } from '../../../src/server/questions.ts';
import { hash01, type LayoutPoint } from '../layout.ts';
import type { Guides, TimeLayout } from './time.ts';

/** How wide the stream runs along x, centred on 0. */
export const STREAM_WIDTH = 4;
/** The busiest column reaches this far above and below y = 0, and no column goes further. */
export const STREAM_TOP = 1.1;
/** A record spanning fewer local days than this is binned by day. */
export const STREAM_SHORT_DAYS = 92;
/** Where the baseline runs, under the stream. */
export const STREAM_BASELINE = -(STREAM_TOP + 0.1);

const DAY = 86_400_000;
const LEFT = -STREAM_WIDTH / 2;
/** The hashed depth, front to back. */
const DEPTH = 0.28;
/** The share of a column's width, and of a band's height, that its points spread over: a gap keeps columns apart. */
const SPREAD = 0.8;
/** The undated column: its gap from the oldest column, and its width. */
const UNDATED_GAP = 0.04;
const UNDATED_WIDTH = 0.12;
/** At most this many columns get a tick of their own; past it only the years (or months) are marked. */
const MAX_TICKS = 240;
/** At most about this many labels, so years don't crowd a long record. */
const MAX_LABELS = 12;
const LABEL_STEPS = [1, 2, 5, 10, 20, 50, 100];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

interface Columns {
  /** True when a column is a local day, false when it is a local month. */
  byDay: boolean;
  /** The first column's key: a local day number, or a local month as year * 12 + month. */
  first: number;
  /** How many columns from the oldest to the newest, empty ones included; 0 when nothing is dated. */
  count: number;
  /** Each point's column, or -1 when it has no date. */
  of: Int32Array;
}

/** The local month (year * 12 + month) of a local day number. */
function monthOfDay(day: number): number {
  const d = new Date(day * DAY);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
}

function columnsOf(points: readonly LayoutPoint[], clock: LocalClock): Columns {
  const n = points.length;
  const day = new Float64Array(n);
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < n; i++) {
    const t = points[i]!.time;
    if (!Number.isFinite(t)) {
      day[i] = Number.NaN;
      continue;
    }
    const d = clock.dayNumber(t);
    day[i] = d;
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  const of = new Int32Array(n).fill(-1);
  if (lo === Infinity) return { byDay: true, first: 0, count: 0, of };
  if (hi - lo + 1 < STREAM_SHORT_DAYS) {
    for (let i = 0; i < n; i++) if (!Number.isNaN(day[i]!)) of[i] = day[i]! - lo;
    return { byDay: true, first: lo, count: hi - lo + 1, of };
  }
  const months = new Map<number, number>();
  const monthOf = (d: number) => {
    let m = months.get(d);
    if (m === undefined) {
      m = monthOfDay(d);
      months.set(d, m);
    }
    return m;
  };
  const first = monthOf(lo);
  for (let i = 0; i < n; i++) if (!Number.isNaN(day[i]!)) of[i] = monthOf(day[i]!) - first;
  return { byDay: false, first, count: monthOf(hi) - first + 1, of };
}

function place(points: readonly LayoutPoint[], clock: LocalClock): Float32Array {
  const n = points.length;
  const out = new Float32Array(n * 3);
  if (!n) return out;
  const cols = columnsOf(points, clock);
  // The undated column is the last one counted, after the dated ones.
  const columnOf = (i: number) => (cols.of[i]! >= 0 ? cols.of[i]! : cols.count);
  const total = new Int32Array(cols.count + 1);
  let groups = 1;
  for (let i = 0; i < n; i++) {
    total[columnOf(i)]!++;
    groups = Math.max(groups, points[i]!.group + 1);
  }
  let busiest = 1;
  for (const c of total) busiest = Math.max(busiest, c);
  const unit = (2 * STREAM_TOP) / busiest;

  // Each band, keyed by column and group: how many points it holds, then how many sit above it in its column.
  const bandKey = (i: number) => columnOf(i) * groups + Math.max(0, points[i]!.group);
  const size = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const k = bandKey(i);
    size.set(k, (size.get(k) ?? 0) + 1);
  }
  const above = new Map<number, number>();
  let column = -1;
  let filled = 0;
  for (const k of [...size.keys()].sort((a, b) => a - b)) {
    const c = Math.floor(k / groups);
    if (c !== column) {
      column = c;
      filled = 0;
    }
    above.set(k, filled);
    filled += size.get(k)!;
  }

  const width = cols.count ? STREAM_WIDTH / cols.count : STREAM_WIDTH;
  for (let i = 0; i < n; i++) {
    const p = points[i]!;
    const c = columnOf(i);
    const k = bandKey(i);
    const top = (total[c]! * unit) / 2 - above.get(k)! * unit;
    const height = size.get(k)! * unit;
    const across = hash01(p.id, 41);
    out[i * 3] = c < cols.count ? LEFT + (c + (1 - SPREAD) / 2 + SPREAD * across) * width : LEFT - UNDATED_GAP - UNDATED_WIDTH * across;
    out[i * 3 + 1] = top - ((1 - SPREAD) / 2 + SPREAD * hash01(p.id, 42)) * height;
    out[i * 3 + 2] = (hash01(p.id, 43) - 0.5) * DEPTH;
  }
  return out;
}

function guides(points: readonly LayoutPoint[], clock: LocalClock): Guides {
  const cols = points.length ? columnsOf(points, clock) : null;
  if (!cols?.count) return { lines: new Float32Array(0), labels: [] };
  const width = STREAM_WIDTH / cols.count;
  const y = STREAM_BASELINE;
  const lines: number[] = [LEFT, y, 0, -LEFT, y, 0];
  // What each column's tick and label belong to: its month in a short record, its year otherwise.
  const unitOf = (c: number) => (cols.byDay ? monthOfDay(cols.first + c) : Math.floor((cols.first + c) / 12));
  const runs: { unit: number; from: number; to: number }[] = [];
  for (let c = 0; c < cols.count; c++) {
    const unit = unitOf(c);
    const last = runs[runs.length - 1];
    if (last?.unit === unit) last.to = c + 1;
    else runs.push({ unit, from: c, to: c + 1 });
  }
  // A tick at the start of every column and at the end of the last: longer where a year (or a month) begins.
  const starts = new Set(runs.map((r) => r.from));
  for (let c = 0; c <= cols.count; c++) {
    const major = c === cols.count || starts.has(c);
    if (!major && cols.count > MAX_TICKS) continue;
    const x = LEFT + c * width;
    lines.push(x, y, 0, x, y - (major ? 0.09 : 0.035), 0);
  }
  const step = LABEL_STEPS.find((s) => runs.length / s <= MAX_LABELS) ?? LABEL_STEPS[LABEL_STEPS.length - 1]!;
  const labels = runs
    .filter((r) => cols.byDay || step === 1 || r.unit % step === 0)
    .map((r) => ({
      text: cols.byDay ? `${MONTH_NAMES[r.unit % 12]} ${Math.floor(r.unit / 12)}` : String(r.unit),
      at: [LEFT + ((r.from + r.to) / 2) * width, y - 0.2, 0] as [number, number, number],
    }));
  return { lines: new Float32Array(lines), labels };
}

export const stream: TimeLayout = {
  place,
  guides,
  view: { yaw: 0, pitch: 0.15, turns: false },
  reading:
    'Left to right is time, oldest on the left: a column for each month, or for each day when the record is under three months long. Each band is one group, and its thickness is how much that group wrote then.',
};
