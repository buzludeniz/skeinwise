import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalClock } from '../../src/server/questions.ts';
import { layoutFor, type LayoutPoint, rng } from '../../web/src/layout.ts';
import { isTimeKey, TIME_LAYOUTS } from '../../web/src/layouts/index.ts';
import { STREAM_BASELINE, STREAM_TOP, STREAM_WIDTH, stream } from '../../web/src/layouts/stream.ts';

// Stream (web/src/layouts/stream.ts): time left to right, a band per colour group in each local month (or day).

const DAY = 86_400_000;
const UTC = new LocalClock('UTC');
const LEFT = -STREAM_WIDTH / 2;

function record(n: number, seed = 1, from = Date.UTC(2024, 0, 1), days = 3 * 365, groups = 5): LayoutPoint[] {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    kind: (r() < 0.15 ? 1 : 0) as 0 | 1,
    time: from + Math.floor(r() * days * DAY),
    cluster: Math.floor(r() * 6),
    strand: Math.floor(r() * 4),
    group: Math.floor(r() * groups),
  }));
}

const at = (pos: Float32Array, i: number) => [pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!] as const;

/** The column a placed x falls in, when the stream has `count` columns. */
const columnAt = (x: number, count: number) => Math.floor((x - LEFT) / (STREAM_WIDTH / count));

/** A point's local month or day, read with Intl alone, so the test doesn't lean on LocalClock to check it. */
function localParts(t: number, zone: string): { year: number; month: number; day: number } {
  const p: Record<string, number> = {};
  for (const { type, value } of new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(t)) {
    if (type !== 'literal') p[type] = Number(value);
  }
  return { year: p.year!, month: p.month! - 1, day: p.day! };
}
const monthKey = (t: number, zone: string) => {
  const p = localParts(t, zone);
  return p.year * 12 + p.month;
};

afterEach(() => vi.restoreAllMocks());

describe('the Stream layout', () => {
  it('is one of the time layouts, and layoutFor hands it the points', () => {
    expect(isTimeKey('stream')).toBe(true);
    expect(isTimeKey('clusters')).toBe(false);
    expect(TIME_LAYOUTS.stream).toBe(stream);
    const pts = record(300);
    expect(layoutFor('stream', pts, UTC)).toEqual(stream.place(pts, UTC));
    expect(stream.view).toEqual({ yaw: 0, pitch: 0.15, turns: false });
    expect(stream.reading).toMatch(/^Left to right is time/);
    expect(stream.reading).toMatch(/thickness is how much that group wrote/);
  });

  it('is the same byte for byte every time, whatever the input order, and never draws a random number', () => {
    const random = vi.spyOn(Math, 'random');
    const pts = record(2000);
    const a = stream.place(pts, UTC);
    const b = stream.place(pts, new LocalClock('UTC'));
    expect(Buffer.from(b.buffer).equals(Buffer.from(a.buffer))).toBe(true);
    const shuffled = [...pts].reverse();
    const c = stream.place(shuffled, UTC);
    shuffled.forEach((p, i) => expect(at(c, i)).toEqual(at(a, p.id - 1)));
    expect(stream.guides(pts, UTC)).toEqual(stream.guides(shuffled, UTC));
    expect(random).not.toHaveBeenCalled();
  });

  it('gives nothing for no points, and copes with one point and with a record of one day', () => {
    expect(stream.place([], UTC)).toEqual(new Float32Array(0));
    expect(stream.guides([], UTC)).toEqual({ lines: new Float32Array(0), labels: [] });

    const one = record(1);
    const pos = stream.place(one, UTC);
    expect(pos.length).toBe(3);
    expect([...pos].every(Number.isFinite)).toBe(true);
    expect(Math.abs(pos[1]!)).toBeLessThanOrEqual(STREAM_TOP);
    expect(stream.guides(one, UTC).labels).toHaveLength(1);

    const day = record(400, 2, Date.UTC(2025, 4, 6, 1), 0.9);
    const dayPos = stream.place(day, UTC);
    expect([...dayPos].every(Number.isFinite)).toBe(true);
    const g = stream.guides(day, UTC);
    expect(g.labels.map((l) => l.text)).toEqual(['May 2025']);
    expect([...g.lines].every(Number.isFinite)).toBe(true);
  });

  it('keeps every coordinate finite and inside a box about 4.4 wide', () => {
    for (const [pts, label] of [
      [record(3000), 'three years'],
      [record(3000, 4, Date.UTC(2026, 0, 1), 40), 'forty days'],
      [[...record(500), { id: 9_999, kind: 1, time: Number.NaN, cluster: 0, strand: 0, group: 2 }], 'with an undated entry'],
    ] as const) {
      const pos = stream.place(pts, UTC);
      for (let i = 0; i < pts.length; i++) {
        const [x, y, z] = at(pos, i);
        expect([label, Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)]).toEqual([label, true]);
        expect(Math.abs(x)).toBeLessThanOrEqual(2.2);
        expect(Math.abs(y)).toBeLessThanOrEqual(STREAM_TOP);
        expect(Math.abs(z)).toBeLessThanOrEqual(0.2);
      }
    }
  });

  it('places a hub like any other point: by its time and its group', () => {
    const pts = record(800);
    const member = pts[10]!;
    const hub: LayoutPoint = { id: -7, kind: 1, time: member.time, cluster: member.cluster, strand: 0, group: member.group };
    const pos = stream.place([...pts, hub], UTC);
    const count = monthKey(Math.max(...pts.map((p) => p.time)), 'UTC') - monthKey(Math.min(...pts.map((p) => p.time)), 'UTC') + 1;
    const [hx] = at(pos, pts.length);
    const [mx] = at(pos, 10);
    expect(columnAt(hx, count)).toBe(columnAt(mx, count));
    // In its group's band, whose members spread over the middle of it: within a quarter of its height of them.
    const band = pts.flatMap((p, i) => (p.group === member.group && monthKey(p.time, 'UTC') === monthKey(member.time, 'UTC') ? [at(pos, i)[1]] : []));
    const [, hy, hz] = at(pos, pts.length);
    const pad = (Math.max(...band) - Math.min(...band)) / 4 + 1e-6;
    expect(hy).toBeLessThanOrEqual(Math.max(...band) + pad);
    expect(hy).toBeGreaterThanOrEqual(Math.min(...band) - pad);
    expect(Number.isFinite(hz)).toBe(true);
  });

  it('bins by local time: Sunday 23:30 UTC is Monday in Tokyo and stays Sunday in UTC', () => {
    // Saturday 21 November 2026 at noon UTC is Saturday in both zones; Monday 23 November at noon is Monday in both.
    const saturday = Date.UTC(2026, 10, 21, 12);
    const sunday = Date.UTC(2026, 10, 22, 23, 30);
    const monday = Date.UTC(2026, 10, 23, 12);
    const pts: LayoutPoint[] = [saturday, sunday, monday].map((time, i) => ({ id: i + 1, kind: 0, time, cluster: 0, strand: 0, group: 0 }));
    const inUtc = stream.place(pts, UTC);
    const inTokyo = stream.place(pts, new LocalClock('Asia/Tokyo'));
    // Three local days either way: Saturday, Sunday and Monday.
    expect([0, 1, 2].map((i) => columnAt(at(inUtc, i)[0], 3))).toEqual([0, 1, 2]);
    expect([0, 1, 2].map((i) => columnAt(at(inTokyo, i)[0], 3))).toEqual([0, 2, 2]);
  });

  it('moves no entry to the wrong month or day across Europe/London clock changes', () => {
    const london = new LocalClock('Europe/London');
    // Around both 2026 changes (29 March, 25 October) and the month ends next to them, at every half hour.
    const times: number[] = [];
    for (const start of [Date.UTC(2026, 2, 28, 20), Date.UTC(2026, 2, 31, 20), Date.UTC(2026, 9, 24, 20), Date.UTC(2026, 9, 31, 20)]) {
      for (let k = 0; k < 16; k++) times.push(start + k * 30 * 60_000);
    }
    // A long record, so it bins by month: an anchor in January and one in December.
    const months = [Date.UTC(2026, 0, 10), Date.UTC(2026, 11, 10), ...times];
    const pts: LayoutPoint[] = months.map((time, i) => ({ id: i + 1, kind: 0, time, cluster: 0, strand: 0, group: 0 }));
    const pos = stream.place(pts, london);
    pts.forEach((p, i) => expect([new Date(p.time).toISOString(), columnAt(at(pos, i)[0], 12)]).toEqual([new Date(p.time).toISOString(), monthKey(p.time, 'Europe/London') - 2026 * 12]));

    // A short record, so it bins by day: the days around the October change.
    const days = times.slice(32);
    const short: LayoutPoint[] = days.map((time, i) => ({ id: i + 1, kind: 0, time, cluster: 0, strand: 0, group: 0 }));
    const dayOf = (t: number) => {
      const p = localParts(t, 'Europe/London');
      return Date.UTC(p.year, p.month, p.day) / DAY;
    };
    const first = Math.min(...days.map(dayOf));
    const count = Math.max(...days.map(dayOf)) - first + 1;
    const dayPos = stream.place(short, london);
    short.forEach((p, i) => expect([new Date(p.time).toISOString(), columnAt(at(dayPos, i)[0], count)]).toEqual([new Date(p.time).toISOString(), dayOf(p.time) - first]));
  });

  it('places 20,000 points in under 150 ms', () => {
    const pts = record(20_000, 3);
    stream.place(record(500, 9), new LocalClock('UTC'));
    const clock = new LocalClock('Europe/London');
    const t = performance.now();
    const pos = stream.place(pts, clock);
    const took = performance.now() - t;
    expect(pos.length).toBe(60_000);
    expect(took).toBeLessThan(process.env.CI ? 300 : 150);
  });

  it('keeps 5,000 entries within the top, even when one month holds most of them', () => {
    const busy = record(4000, 5, Date.UTC(2025, 6, 1), 30);
    const rest = record(1000, 6).map((p) => ({ ...p, id: p.id + 4000 }));
    const pts = [...busy, ...rest];
    const pos = stream.place(pts, UTC);
    let top = 0;
    for (let i = 0; i < pts.length; i++) top = Math.max(top, Math.abs(at(pos, i)[1]));
    expect(top).toBeLessThanOrEqual(STREAM_TOP);
    // The busiest column reaches near the top: the scale is set by it.
    expect(top).toBeGreaterThan(STREAM_TOP * 0.9);
  });

  it('puts older months left of newer ones', () => {
    const pts = record(4000, 7);
    const pos = stream.place(pts, UTC);
    const byMonth = new Map<number, number[]>();
    pts.forEach((p, i) => {
      const m = monthKey(p.time, 'UTC');
      byMonth.set(m, [...(byMonth.get(m) ?? []), at(pos, i)[0]]);
    });
    const months = [...byMonth.keys()].sort((a, b) => a - b);
    for (let k = 1; k < months.length; k++) {
      expect(Math.max(...byMonth.get(months[k - 1]!)!)).toBeLessThan(Math.min(...byMonth.get(months[k]!)!));
    }
  });

  it('centres each column on y = 0', () => {
    const pts = record(6000, 8);
    const pos = stream.place(pts, UTC);
    const ys = new Map<number, number[]>();
    pts.forEach((p, i) => {
      const m = monthKey(p.time, 'UTC');
      ys.set(m, [...(ys.get(m) ?? []), at(pos, i)[1]]);
    });
    let busiest = 0;
    for (const list of ys.values()) busiest = Math.max(busiest, list.length);
    const unit = (2 * STREAM_TOP) / busiest;
    for (const list of ys.values()) {
      const half = (list.length * unit) / 2;
      const hi = Math.max(...list);
      const lo = Math.min(...list);
      expect(hi).toBeLessThanOrEqual(half + 1e-6);
      expect(lo).toBeGreaterThanOrEqual(-half - 1e-6);
      expect(Math.abs(hi + lo) / 2).toBeLessThan(half * 0.1);
    }
  });

  it('draws a busier group as a thicker band, with the legend order from the top', () => {
    const month = Date.UTC(2025, 2, 1);
    const pts: LayoutPoint[] = Array.from({ length: 400 }, (_, i) => ({
      id: i + 1,
      kind: 0,
      time: month + (i % 28) * DAY,
      cluster: 0,
      strand: 0,
      group: i < 300 ? 0 : 1,
    }));
    // A second month far enough away that the record bins by month.
    pts.push({ id: 401, kind: 0, time: Date.UTC(2025, 8, 1), cluster: 0, strand: 0, group: 0 });
    const pos = stream.place(pts, UTC);
    const band = (group: number) => pts.slice(0, 400).flatMap((p, i) => (p.group === group ? [at(pos, i)[1]] : []));
    const thick = band(0);
    const thin = band(1);
    expect(Math.max(...thick) - Math.min(...thick)).toBeGreaterThan(2 * (Math.max(...thin) - Math.min(...thin)));
    expect(Math.min(...thick)).toBeGreaterThan(Math.max(...thin));
  });

  it('changes only the bands when the points are regrouped', () => {
    const pts = record(3000, 10);
    const regrouped = pts.map((p) => ({ ...p, group: (p.group * 3 + 1) % 7 }));
    const a = stream.place(pts, UTC);
    const b = stream.place(regrouped, UTC);
    let moved = 0;
    for (let i = 0; i < pts.length; i++) {
      expect(at(b, i)[0]).toBe(at(a, i)[0]);
      expect(at(b, i)[2]).toBe(at(a, i)[2]);
      if (at(b, i)[1] !== at(a, i)[1]) moved++;
    }
    expect(moved).toBeGreaterThan(pts.length / 2);
    expect(stream.guides(regrouped, UTC)).toEqual(stream.guides(pts, UTC));
  });

  it('draws a baseline under the stream, a tick per month, and one label per year', () => {
    const pts = record(3000, 11);
    const g = stream.guides(pts, UTC);
    expect(g.labels.map((l) => l.text)).toEqual(['2024', '2025', '2026']);
    expect(g.labels.every((l) => !l.hidden)).toBe(true);
    // The baseline, then a tick at each of the 36 months' starts and one at the end.
    expect(g.lines.length / 6).toBe(1 + 36 + 1);
    expect(g.lines[1]).toBe(Math.fround(STREAM_BASELINE));
    expect(g.lines[0]).toBe(LEFT);
    expect(g.lines[3]).toBe(-LEFT);
    // The ticks where a year begins are longer than the rest.
    const ticks = Array.from({ length: g.lines.length / 6 - 1 }, (_, k) => g.lines[(k + 1) * 6 + 1]! - g.lines[(k + 1) * 6 + 4]!);
    expect(ticks[0]).toBeGreaterThan(ticks[1]!);
    expect(ticks[12]).toBeCloseTo(ticks[0]!, 5);
    // Labels sit under the baseline, left to right.
    const xs = g.labels.map((l) => l.at[0]);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    expect(g.labels.every((l) => l.at[1] < STREAM_BASELINE)).toBe(true);
  });

  it('labels each month for a short record, and thins the years for a long one', () => {
    const short = stream.guides(record(500, 12, Date.UTC(2026, 6, 20), 60), UTC);
    expect(short.labels.map((l) => l.text)).toEqual(['July 2026', 'August 2026', 'September 2026']);
    const long = stream.guides(record(2000, 13, Date.UTC(1990, 0, 1), 35 * 365), UTC);
    expect(long.labels.length).toBeLessThanOrEqual(12);
    expect(long.labels.length).toBeGreaterThan(3);
    expect(long.labels.every((l) => Number(l.text) % 5 === 0)).toBe(true);
  });
});
