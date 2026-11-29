// The Week clock (web/src/layouts/clock.ts): every entry at its local hour (the angle) and weekday (the ring), rising
// with how full its cell is. The shared rules every time layout keeps, then the clock's own.

import { describe, expect, it } from 'vitest';
import { LAYOUTS } from '../../src/server/config.ts';
import { LocalClock } from '../../src/server/questions.ts';
import { CLOCK_INNER, CLOCK_OUTER, CLOCK_PLACE, CLOCK_TOP, clock } from '../../web/src/layouts/clock.ts';
import { isTimeKey, TIME_LAYOUTS } from '../../web/src/layouts/index.ts';
import { layoutFor, type LayoutPoint, rng } from '../../web/src/layout.ts';

const RING = (CLOCK_OUTER - CLOCK_INNER) / 7;
const UTC = new LocalClock('UTC');
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function entry(id: number, at: string | number, extra: Partial<LayoutPoint> = {}): LayoutPoint {
  return { id, kind: 0, time: typeof at === 'number' ? at : Date.parse(at), cluster: 0, strand: 0, group: 0, ...extra };
}

/** n entries over three years from 2024, then `hubs` hub points, each at the time of the newest of a slice of entries. */
function record(n: number, seed = 1, hubs = 0): LayoutPoint[] {
  const r = rng(seed);
  const start = Date.UTC(2024, 0, 1);
  const points: LayoutPoint[] = Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    kind: (r() < 0.15 ? 1 : 0) as 0 | 1,
    time: start + Math.floor(r() * 3 * 365 * 86_400_000),
    cluster: Math.floor(r() * 6),
    strand: Math.floor(r() * 4),
    group: Math.floor(r() * 5),
  }));
  for (let k = 0; k < hubs; k++) {
    let time = -Infinity;
    for (let i = k; i < n; i += hubs) time = Math.max(time, points[i]!.time);
    points.push({ id: -(k + 1), kind: 1, time, cluster: 0, strand: 0, group: k % 5 });
  }
  return points;
}

/** Which weekday ring (Monday = 0) and which hour a placed point is in, read back from where it sits. */
function cellAt(pos: Float32Array, i: number): { day: number; hour: number; turn: number; r: number } {
  const x = pos[i * 3]!;
  const z = pos[i * 3 + 2]!;
  const r = Math.hypot(x, z);
  // A quarter turn back, so midnight (-z) reads 0, and the day runs clockwise seen from above.
  const turn = ((((Math.atan2(z, x) + Math.PI / 2) / (Math.PI * 2)) % 1) + 1) % 1;
  return { day: Math.floor((r - CLOCK_INNER) / RING), hour: Math.floor(turn * 24), turn, r };
}

/** The weekday (Monday = 0) and hour the runtime itself gives for a moment in a zone: the oracle for local time. */
function wallClock(zone: string): (t: number) => { day: number; hour: number } {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' });
  return (t) => {
    const parts = f.formatToParts(t);
    return {
      day: DAYS.indexOf(parts.find((p) => p.type === 'weekday')!.value),
      hour: Number(parts.find((p) => p.type === 'hour')!.value),
    };
  };
}

function ys(pos: Float32Array, indices: number[]): number[] {
  return indices.map((i) => pos[i * 3 + 1]!);
}

describe('the week clock, as every time layout', () => {
  it('gives the same array, byte for byte, for the same points, whatever their order', () => {
    const pts = record(2_000, 1, 12);
    const a = clock.place(pts, new LocalClock('Europe/Berlin'));
    const b = clock.place(pts, new LocalClock('Europe/Berlin'));
    expect(new Uint8Array(b.buffer)).toEqual(new Uint8Array(a.buffer));
    const shuffled = [...pts].reverse();
    const c = clock.place(shuffled, new LocalClock('Europe/Berlin'));
    shuffled.forEach((p, j) => {
      const i = pts.indexOf(p);
      expect([c[j * 3], c[j * 3 + 1], c[j * 3 + 2]]).toEqual([a[i * 3], a[i * 3 + 1], a[i * 3 + 2]]);
    });
    expect(clock.guides(pts, UTC)).toEqual(clock.guides(shuffled, UTC));
  });

  it('gives nothing for no points, and works for one point and for a record of a single day', () => {
    expect(clock.place([], UTC)).toHaveLength(0);
    const empty = clock.guides([], UTC);
    expect(empty.lines).toHaveLength(0);
    expect(empty.labels).toEqual([]);

    const one = clock.place([entry(7, '2026-11-25T14:20:00Z')], UTC);
    expect([...one].every(Number.isFinite)).toBe(true);
    expect(cellAt(one, 0)).toMatchObject({ day: 2, hour: 14 });

    // Monday 23 November 2026, every half hour.
    const day = Array.from({ length: 48 }, (_, i) => entry(i + 1, Date.UTC(2026, 10, 23) + i * 1_800_000));
    const pos = clock.place(day, UTC);
    expect([...pos].every(Number.isFinite)).toBe(true);
    day.forEach((_, i) => expect(cellAt(pos, i)).toMatchObject({ day: 0, hour: Math.floor(i / 2) }));
    expect(clock.guides(day, UTC).labels.length).toBeGreaterThan(0);
  });

  it('keeps every coordinate finite and everything inside a box about 4.4 wide, entries with no time included', () => {
    const pts = [...record(3_000, 2, 8), entry(90_001, Number.NaN), entry(90_002, null as unknown as number)];
    const pos = clock.place(pts, new LocalClock('America/New_York'));
    const { lines, labels } = clock.guides(pts, new LocalClock('America/New_York'));
    const all = [...pos, ...lines, ...labels.flatMap((l) => l.at)];
    expect(all.every(Number.isFinite)).toBe(true);
    for (let i = 0; i < all.length; i += 3) {
      expect(Math.abs(all[i]!)).toBeLessThanOrEqual(2.2);
      expect(all[i + 1]!).toBeGreaterThanOrEqual(-0.05);
      expect(all[i + 1]!).toBeLessThanOrEqual(CLOCK_TOP + 1e-6);
      expect(Math.abs(all[i + 2]!)).toBeLessThanOrEqual(2.2);
    }
    // An entry with no time waits in the hole in the middle, inside Monday's ring.
    for (const i of [pts.length - 2, pts.length - 1]) expect(cellAt(pos, i).r).toBeLessThan(CLOCK_INNER);
  });

  it('places a hub like any other point, at the time of its newest entry', () => {
    const t = Date.parse('2026-11-26T19:45:00Z');
    const pts = [entry(1, t), entry(2, t - 86_400_000), { ...entry(-4, t), kind: 1 as const }];
    const pos = clock.place(pts, UTC);
    expect([...pos].every(Number.isFinite)).toBe(true);
    expect(cellAt(pos, 2)).toMatchObject({ day: 3, hour: 19 });
    expect(cellAt(pos, 2)).toMatchObject({ day: cellAt(pos, 0).day, hour: cellAt(pos, 0).hour });
  });

  it('honours local time: 23:30 UTC on a Sunday is Monday morning in Tokyo, and still Sunday in UTC', () => {
    const sunday = [entry(1, '2026-11-22T23:30:00Z')];
    expect(cellAt(clock.place(sunday, new LocalClock('Asia/Tokyo')), 0)).toMatchObject({ day: 0, hour: 8 });
    expect(cellAt(clock.place(sunday, UTC), 0)).toMatchObject({ day: 6, hour: 23 });
  });

  it('moves no entry to the wrong hour across a daylight-saving change in London', () => {
    const london = new LocalClock('Europe/London');
    const wall = wallClock('Europe/London');
    // Every seven minutes through both of 2026's nights that change: 29 March (forward) and 25 October (back).
    const times: number[] = [];
    for (const night of [Date.parse('2026-03-28T20:00:00Z'), Date.parse('2026-10-24T20:00:00Z')]) {
      for (let t = night; t < night + 10 * 3_600_000; t += 7 * 60_000) times.push(t);
    }
    const pts = times.map((t, i) => entry(i + 1, t));
    const pos = clock.place(pts, london);
    times.forEach((t, i) => expect(cellAt(pos, i)).toMatchObject(wall(t)));
    // Spot checks: 01:30 UTC is 02:30 summer time on the Sunday in March; in October 00:30 and 01:30 UTC are both 01:xx.
    const spot = (iso: string) => cellAt(clock.place([entry(1, iso)], london), 0);
    expect(spot('2026-03-29T00:30:00Z')).toMatchObject({ day: 6, hour: 0 });
    expect(spot('2026-03-29T01:30:00Z')).toMatchObject({ day: 6, hour: 2 });
    expect(spot('2026-10-25T00:30:00Z')).toMatchObject({ day: 6, hour: 1 });
    expect(spot('2026-10-25T01:30:00Z')).toMatchObject({ day: 6, hour: 1 });
    expect(spot('2026-07-01T23:30:00Z')).toMatchObject({ day: 3, hour: 0 });
  });

  it('places 20,000 points quickly', () => {
    const pts = record(20_000, 3, 40);
    // A fresh clock, so the zone lookups it caches are counted too.
    const fresh = new LocalClock('Europe/London');
    const t = performance.now();
    const pos = clock.place(pts, fresh);
    clock.guides(pts, fresh);
    const ms = performance.now() - t;
    expect(pos).toHaveLength(pts.length * 3);
    expect(ms).toBeLessThan(process.env.CI ? 300 : 150);
  });

  it('caps a stack: an hour holding 5,000 entries rises no higher than the top', () => {
    const monday = Date.parse('2026-11-23T09:00:00Z');
    const busy = Array.from({ length: 5_000 }, (_, i) => entry(i + 1, monday + (i % 3_600) * 1_000));
    const rest = Array.from({ length: 50 }, (_, i) => entry(10_000 + i, monday + (i + 2) * 3_600_000));
    const pos = clock.place([...busy, ...rest], UTC);
    const top = Math.max(...ys(pos, busy.map((_, i) => i)));
    expect(top).toBeLessThanOrEqual(CLOCK_TOP + 1e-6);
    expect(top).toBeGreaterThan(CLOCK_TOP * 0.9);
    // The quiet hours stay low beside it.
    expect(Math.max(...ys(pos, rest.map((_, i) => busy.length + i)))).toBeLessThan(0.06);
  });
});

describe('the week clock, as a clock', () => {
  it('puts a Monday 09:00 entry on the innermost ring at the 9 o’clock angle', () => {
    const pos = clock.place([entry(1, '2026-11-23T09:00:00Z')], UTC);
    const c = cellAt(pos, 0);
    expect(c).toMatchObject({ day: 0, hour: 9 });
    expect(c.r).toBeGreaterThan(CLOCK_INNER);
    expect(c.r).toBeLessThan(CLOCK_INNER + RING);
  });

  it('puts a Sunday 23:59 entry on the outermost ring, just before the top', () => {
    const pos = clock.place([entry(1, '2026-11-29T23:59:00Z')], UTC);
    const c = cellAt(pos, 0);
    expect(c).toMatchObject({ day: 6, hour: 23 });
    expect(c.r).toBeGreaterThan(CLOCK_OUTER - RING);
    expect(c.r).toBeLessThan(CLOCK_OUTER);
    // Just left of midnight at the top (-z), since the day runs clockwise.
    expect(pos[0]!).toBeLessThan(0);
    expect(pos[2]!).toBeLessThan(-(CLOCK_OUTER - RING) * 0.95);
  });

  it('runs the day clockwise seen from above: 06:00 to the right, noon at the front, 18:00 to the left', () => {
    const pts = ['2026-11-23T06:00:00Z', '2026-11-23T12:00:00Z', '2026-11-23T18:00:00Z'].map((t, i) => entry(i + 1, t));
    const pos = clock.place(pts, UTC);
    expect(pos[0]!).toBeGreaterThan(0.3);
    expect(pos[5]!).toBeGreaterThan(0.3);
    expect(pos[6]!).toBeLessThan(-0.3);
  });

  it('draws seven ring edges, 24 spokes with every third one longer, the four hour labels and the weekdays', () => {
    const { lines, labels } = clock.guides(record(10), UTC);
    expect(lines.length % 6).toBe(0);
    const edges = new Set<string>();
    const spokes = new Map<number, number>();
    for (let s = 0; s < lines.length; s += 6) {
      const [x0, y0, z0, x1, y1, z1] = lines.subarray(s, s + 6);
      expect(y0).toBe(y1);
      const r0 = Math.hypot(x0!, z0!);
      const r1 = Math.hypot(x1!, z1!);
      if (Math.abs(r0 - r1) < 1e-4) edges.add(r0.toFixed(3));
      else {
        // A spoke is radial: both ends on the same hour, which is a whole one.
        const hourOf = (i: number) => (cellAt(lines, i).turn * 24 + 0.5) % 24;
        const hour = Math.floor(hourOf(s / 3));
        expect(hourOf(s / 3) - hour).toBeCloseTo(0.5, 4);
        expect(Math.floor(hourOf(s / 3 + 1))).toBe(hour);
        expect(Math.min(r0, r1)).toBeCloseTo(CLOCK_INNER, 4);
        spokes.set(hour, Math.max(r0, r1));
      }
    }
    expect([...edges].map(Number).sort((a, b) => a - b)).toEqual(Array.from({ length: 7 }, (_, k) => Number((CLOCK_INNER + (k + 1) * RING).toFixed(3))));
    expect([...spokes.keys()].sort((a, b) => a - b)).toEqual(Array.from({ length: 24 }, (_, h) => h));
    for (const [hour, reach] of spokes) {
      if (hour % 3 === 0) expect(reach).toBeGreaterThan(CLOCK_OUTER + 0.02);
      else expect(reach).toBeCloseTo(CLOCK_OUTER, 4);
    }

    const at = new Map(labels.map((l) => [l.text, l.at]));
    expect([...at.keys()]).toEqual(['00', '06', '12', '18', ...DAYS]);
    // The hours at the rim, 00 at the top and 06 to the right.
    for (const h of ['00', '06', '12', '18']) expect(Math.hypot(at.get(h)![0], at.get(h)![2])).toBeGreaterThan(CLOCK_OUTER);
    expect(at.get('00')![2]).toBeLessThan(-CLOCK_OUTER);
    expect(at.get('06')![0]).toBeGreaterThan(CLOCK_OUTER);
    // The weekdays along the midnight spoke, Monday nearest the centre, each inside its own ring.
    DAYS.forEach((d, k) => {
      const [x, , z] = at.get(d)!;
      expect(x).toBeCloseTo(0, 6);
      expect(-z).toBeGreaterThan(CLOCK_INNER + k * RING);
      expect(-z).toBeLessThan(CLOCK_INNER + (k + 1) * RING);
    });
  });

  it('raises a fuller cell higher than an emptier one', () => {
    const mon = Date.parse('2026-11-23T09:00:00Z');
    const tue = Date.parse('2026-11-24T14:00:00Z');
    const full = Array.from({ length: 40 }, (_, i) => entry(i + 1, mon + i * 60_000));
    const thin = Array.from({ length: 8 }, (_, i) => entry(100 + i, tue + i * 60_000));
    const pos = clock.place([...full, ...thin], UTC);
    const high = ys(pos, full.map((_, i) => i));
    const low = ys(pos, thin.map((_, i) => full.length + i));
    expect(Math.max(...high)).toBeGreaterThan(Math.max(...low));
    const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
    expect(mean(high)).toBeGreaterThan(mean(low));
  });

  it('looks down and holds still, and says how to read it', () => {
    expect(clock.view.yaw).toBe(0);
    expect(clock.view.pitch).toBeCloseTo(1.2, 5);
    expect(clock.view.turns).toBe(false);
    expect(clock.reading).toBe(CLOCK_PLACE);
    expect(clock.reading).toMatch(/hour of the day/);
    expect(clock.reading).toMatch(/day of the week, Monday nearest the centre/);
  });

  it('is one of the time layouts and the settings, and layoutFor hands it the points', () => {
    expect(LAYOUTS).toContain('clock');
    expect(isTimeKey('clock')).toBe(true);
    expect(TIME_LAYOUTS.clock).toBe(clock);
    const pts = record(300);
    expect(layoutFor('clock', pts, UTC)).toEqual(clock.place(pts, UTC));
  });
});
