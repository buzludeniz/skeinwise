// The Week clock: every entry at its hour of the day and its day of the week, in the person's own time zone, so their
// rhythm shows. Seen from above, like Activity: the angle is the local hour, 24 around, midnight at the top (-z) and
// the day running clockwise (06:00 at +x, noon at +z); the ring is the local weekday, Monday innermost and Sunday
// outermost. Each weekday-and-hour cell holds its entries at hashed spots, and they rise with how full the cell is, so
// the busy hours stand up as low mounds when the view is turned. Pure and seeded by the points' ids (time.ts).

import type { LocalClock } from '../../../src/server/questions.ts';
import { hash01, type LayoutPoint } from '../layout.ts';
import type { Guides, TimeLayout } from './time.ts';

/** The inner edge of Monday's ring and the outer edge of Sunday's, in the layout's units. */
export const CLOCK_INNER = 0.35;
export const CLOCK_OUTER = 1.9;
/** The highest a point rises: the hashed lift, plus the rise of the fullest cell. */
export const CLOCK_TOP = 0.6;

const RING = (CLOCK_OUTER - CLOCK_INNER) / 7;
const LIFT = 0.04;
const RISE = CLOCK_TOP - LIFT;
/** How far into its cell a point may sit, from each edge, as a share of the cell: it keeps clear of the guide lines. */
const MARGIN = 0.08;
/** An entry with no time waits in the hole in the middle, inside this radius. */
const UNDATED = 0.25;
/** Where the guide lines lie: a little under the points, as Activity's do. */
const FLOOR = -0.02;
/** The longer spokes (every third hour) reach past the rim by this much, and the hour labels sit beyond them. */
const LONG = 0.1;
const HOUR_LABEL = CLOCK_OUTER + LONG + 0.12;
/** Segments per ring edge: four an hour, so the circle meets each spoke at a corner. */
const STEPS = 96;

const HOUR = 3_600_000;
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** The angle of a moment `h` hours into the day (0 ≤ h ≤ 24): midnight at -z, clockwise seen from above. */
function angle(h: number): number {
  return (h / 24) * Math.PI * 2 - Math.PI / 2;
}

/** The cell of each point, weekday × 24 + hour (Monday = 0), or -1 for a point with no time. */
function cells(points: readonly LayoutPoint[], clock: LocalClock): Int16Array {
  const out = new Int16Array(points.length);
  points.forEach((p, i) => {
    if (!Number.isFinite(p.time)) {
      out[i] = -1;
      return;
    }
    const d = clock.local(p.time);
    out[i] = ((d.getUTCDay() + 6) % 7) * 24 + d.getUTCHours();
  });
  return out;
}

function place(points: readonly LayoutPoint[], clock: LocalClock): Float32Array {
  const out = new Float32Array(points.length * 3);
  if (!points.length) return out;
  const cell = cells(points, clock);
  const counts = new Uint32Array(7 * 24);
  for (const c of cell) if (c >= 0) counts[c]! += 1;
  let busiest = 1;
  for (const n of counts) busiest = Math.max(busiest, n);
  points.forEach((p, i) => {
    const c = cell[i]!;
    let r: number;
    let a: number;
    let y = LIFT * hash01(p.id, 41);
    if (c < 0) {
      r = UNDATED * Math.sqrt(hash01(p.id, 42));
      a = hash01(p.id, 43) * Math.PI * 2;
    } else {
      const day = Math.floor(c / 24);
      const hour = c % 24;
      // Even over the cell's area, so an outer ring's cell isn't sparser than an inner one's holding as many.
      const r0 = CLOCK_INNER + day * RING;
      const r1 = r0 + RING;
      const u = MARGIN + (1 - 2 * MARGIN) * hash01(p.id, 42);
      r = Math.sqrt(r0 * r0 + u * (r1 * r1 - r0 * r0));
      a = angle(hour + MARGIN + (1 - 2 * MARGIN) * hash01(p.id, 43));
      // Scaled by the fullest cell, so 5,000 entries in one hour rise no higher than CLOCK_TOP.
      y += RISE * (counts[c]! / busiest) * hash01(p.id, 44);
    }
    out[i * 3] = Math.cos(a) * r;
    out[i * 3 + 1] = y;
    out[i * 3 + 2] = Math.sin(a) * r;
  });
  return out;
}

function guides(points: readonly LayoutPoint[]): Guides {
  if (!points.length) return { lines: new Float32Array(0), labels: [] };
  const v: number[] = [];
  // The seven ring edges: each weekday's outer edge. Monday's inner edge is where the spokes start.
  for (let day = 1; day <= 7; day++) {
    const r = CLOCK_INNER + day * RING;
    for (let k = 0; k < STEPS; k++) {
      const a0 = angle((24 * k) / STEPS);
      const a1 = angle((24 * (k + 1)) / STEPS);
      v.push(Math.cos(a0) * r, FLOOR, Math.sin(a0) * r, Math.cos(a1) * r, FLOOR, Math.sin(a1) * r);
    }
  }
  // A spoke at the start of each hour, every third one longer.
  for (let h = 0; h < 24; h++) {
    const a = angle(h);
    const end = CLOCK_OUTER + (h % 3 === 0 ? LONG : 0);
    v.push(Math.cos(a) * CLOCK_INNER, FLOOR, Math.sin(a) * CLOCK_INNER, Math.cos(a) * end, FLOOR, Math.sin(a) * end);
  }
  const labels: Guides['labels'] = [0, 6, 12, 18].map((h) => {
    const a = angle(h);
    return { text: String(h).padStart(2, '0'), at: [Math.cos(a) * HOUR_LABEL, 0, Math.sin(a) * HOUR_LABEL] };
  });
  // The weekdays along the midnight spoke, each at the middle of its ring.
  DAYS.forEach((text, day) => labels.push({ text, at: [0, 0, -(CLOCK_INNER + (day + 0.5) * RING)] }));
  return { lines: new Float32Array(v), labels };
}

/** The "How to read this" box's Place line. */
export const CLOCK_PLACE =
  'The angle is the hour of the day in your time zone, midnight at the top and running clockwise, and the ring is the day of the week, Monday nearest the centre. The busier an hour, the higher its points rise.';

export const clock: TimeLayout = {
  place,
  guides,
  view: { yaw: 0, pitch: 1.2, turns: false },
  reading: CLOCK_PLACE,
};
