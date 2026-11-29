// The Calendar time layout (web/src/layouts/calendar.ts): a band per local year, newest in front, a column per week and
// a row per weekday, each day's entries stacked on its cell. These are the checks every time layout owes, then the
// calendar's own.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalClock } from '../../src/server/questions.ts';
import { rng, type LayoutPoint } from '../../web/src/layout.ts';
import { BANDS, calendar, calendarFrame, CELL, cellOf, LEFT, TOP, weeksIn, type Band } from '../../web/src/layouts/calendar.ts';

const DAY = 86_400_000;
const UTC = new LocalClock('UTC');

function pt(id: number, time: number, extra: Partial<LayoutPoint> = {}): LayoutPoint {
  return { id, kind: 0, time, cluster: 0, strand: 0, group: 0, ...extra };
}

/** n entries spread at random over `years` years from 1 January of `from`, in UTC. */
function record(n: number, seed = 1, from = 2024, years = 3): LayoutPoint[] {
  const r = rng(seed);
  const start = Date.UTC(from, 0, 1);
  return Array.from({ length: n }, (_, i) =>
    pt(i + 1, start + Math.floor(r() * years * 365 * DAY), {
      kind: (r() < 0.15 ? 1 : 0) as 0 | 1,
      cluster: Math.floor(r() * 6),
      strand: Math.floor(r() * 4),
      group: Math.floor(r() * 5),
    }),
  );
}

function at(pos: Float32Array, i: number): [number, number, number] {
  return [pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!];
}

/** Whether a position lies on the given week column and weekday row of a band. */
function onCell(p: [number, number, number], band: Band, col: number, row: number): boolean {
  const [x, , z] = p;
  return (
    x >= LEFT + col * CELL && x <= LEFT + (col + 1) * CELL && z >= band.back + row * CELL && z <= band.back + (row + 1) * CELL
  );
}

/** The local day number of a calendar date. */
const dayOf = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / DAY;

afterEach(() => vi.restoreAllMocks());

describe('the calendar layout, as every time layout', () => {
  it('gives the same array, byte for byte, for the same points, whatever their order, and never calls Math.random', () => {
    vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('a time layout must not call Math.random');
    });
    const pts = record(3000);
    const a = calendar.place(pts, UTC);
    const b = calendar.place(pts, new LocalClock('UTC'));
    expect(Buffer.from(b.buffer)).toEqual(Buffer.from(a.buffer));
    expect(calendar.guides(pts, new LocalClock('UTC'))).toEqual(calendar.guides(pts, UTC));

    const shuffled = [...pts].reverse();
    const c = calendar.place(shuffled, UTC);
    pts.forEach((p, i) => expect(at(c, shuffled.length - 1 - i)).toEqual(at(a, i)));
  });

  it('gives nothing for no points, and works for one point and for a record of a single day', () => {
    expect(calendar.place([], UTC)).toEqual(new Float32Array(0));
    const none = calendar.guides([], UTC);
    expect(none.lines.length).toBe(0);
    expect(none.labels).toEqual([]);

    const one = calendar.place([pt(1, Date.UTC(2026, 10, 28, 9))], UTC);
    expect(one.length).toBe(3);
    expect(one.every(Number.isFinite)).toBe(true);
    const oneGuides = calendar.guides([pt(1, Date.UTC(2026, 10, 28, 9))], UTC);
    // One band: its outline (4 segments) and 11 month lines, six numbers a segment; its year and 12 month initials.
    expect(oneGuides.lines.length).toBe((4 + 11) * 6);
    expect(oneGuides.labels.map((l) => l.text)).toEqual(['2026', 'J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']);
    // The month initials are for the eye alone: a screen reader skips them and reads the year.
    expect(oneGuides.labels.map((l) => l.hidden === true)).toEqual([false, ...Array<boolean>(12).fill(true)]);

    const day = Array.from({ length: 40 }, (_, i) => pt(i + 1, Date.UTC(2026, 10, 28, 8) + i * 60_000));
    const pos = calendar.place(day, UTC);
    const [band] = calendarFrame(2026, 2026, false).bands;
    const { col, row } = cellOf(dayOf(2026, 11, 28));
    day.forEach((_, i) => {
      expect(onCell(at(pos, i), band!, col, row)).toBe(true);
      if (i) expect(pos[i * 3 + 1]!).toBeGreaterThan(pos[(i - 1) * 3 + 1]!); // oldest at the bottom
    });
  });

  it('keeps every coordinate finite, and everything inside a box about 4.4 wide', () => {
    // Nine years, so all seven bands, with hubs and undated entries too: the widest frame there is.
    const pts = [
      ...record(4000, 3, 2012, 9),
      pt(-1, Date.UTC(2020, 5, 1), { kind: 1 }),
      pt(9001, Number.NaN),
      pt(9002, null as unknown as number),
    ];
    const pos = calendar.place(pts, UTC);
    const { lines, labels } = calendar.guides(pts, UTC);
    const all = [...pos, ...lines, ...labels.flatMap((l) => l.at)];
    expect(all.every(Number.isFinite)).toBe(true);
    const span = (k: number) => {
      const v = all.filter((_, i) => i % 3 === k);
      return [Math.min(...v), Math.max(...v)] as const;
    };
    const [x0, x1] = span(0);
    const [y0, y1] = span(1);
    const [z0, z1] = span(2);
    expect(x1 - x0).toBeLessThanOrEqual(4.45);
    expect(z1 - z0).toBeLessThanOrEqual(4.45);
    expect(Math.max(-x0, x1, -z0, z1)).toBeLessThanOrEqual(2.25);
    expect(y0).toBeGreaterThanOrEqual(0);
    expect(y1).toBeLessThanOrEqual(TOP);
  });

  it('places a hub (a negative id, a note, the time of its newest entry) like any other point', () => {
    const t = Date.UTC(2026, 6, 14, 15, 20);
    const pts = [pt(7, t), pt(-3, t, { kind: 1 }), pt(8, Date.UTC(2026, 0, 2))];
    const pos = calendar.place(pts, UTC);
    const [band] = calendarFrame(2026, 2026, false).bands;
    const { col, row } = cellOf(dayOf(2026, 7, 14));
    expect(onCell(at(pos, 0), band!, col, row)).toBe(true);
    expect(onCell(at(pos, 1), band!, col, row)).toBe(true);
    expect(at(pos, 1).every(Number.isFinite)).toBe(true);
    // Same time, so the id decides: the hub's -3 sits under the entry's 7.
    expect(pos[1 * 3 + 1]!).toBeLessThan(pos[0 * 3 + 1]!);
  });

  it('honours local time: a Sunday 23:30 UTC entry is on Monday in Tokyo and on Sunday in UTC', () => {
    const t = Date.UTC(2026, 10, 22, 23, 30); // Sunday 22 November 2026, 23:30 UTC
    const [band] = calendarFrame(2026, 2026, false).bands;
    const sunday = cellOf(dayOf(2026, 11, 22));
    const monday = cellOf(dayOf(2026, 11, 23));
    expect(sunday.row).toBe(6);
    expect(monday.row).toBe(0);
    expect(monday.col).toBe(sunday.col + 1);
    expect(onCell(at(calendar.place([pt(1, t)], UTC), 0), band!, sunday.col, 6)).toBe(true);
    expect(onCell(at(calendar.place([pt(1, t)], new LocalClock('Asia/Tokyo')), 0), band!, monday.col, 0)).toBe(true);
  });

  it('puts no entry on the wrong day across a daylight-saving change in Europe/London', () => {
    const london = new LocalClock('Europe/London');
    const cases: [number, [number, number, number]][] = [
      [Date.UTC(2026, 2, 29, 0, 30), [2026, 3, 29]], // 00:30 GMT, before the clocks go forward at 01:00 UTC
      [Date.UTC(2026, 2, 29, 23, 30), [2026, 3, 30]], // 00:30 BST on Monday
      [Date.UTC(2026, 9, 24, 23, 30), [2026, 10, 25]], // 00:30 BST on Sunday, before the clocks go back
      [Date.UTC(2026, 9, 25, 23, 30), [2026, 10, 25]], // 23:30 GMT, still Sunday
    ];
    const pts = cases.map(([t], i) => pt(i + 1, t));
    const pos = calendar.place(pts, london);
    const [band] = calendarFrame(2026, 2026, false).bands;
    cases.forEach(([, [y, m, d]], i) => {
      const { col, row } = cellOf(dayOf(y, m, d));
      expect(onCell(at(pos, i), band!, col, row)).toBe(true);
    });
  });

  it('places 20,000 points in under 150 ms (twice that on CI)', () => {
    calendar.place(record(1000, 9), new LocalClock('Europe/London'));
    const pts = record(20_000, 5);
    const clock = new LocalClock('Europe/London');
    const t0 = performance.now();
    const pos = calendar.place(pts, clock);
    const ms = performance.now() - t0;
    expect(pos.length).toBe(60_000);
    expect(ms).toBeLessThan(process.env.CI ? 300 : 150);
  });

  it('caps the stacks: a day holding 5,000 entries rises no higher than the top', () => {
    const busy = Array.from({ length: 5000 }, (_, i) => pt(i + 1, Date.UTC(2026, 4, 5, 0, 0, i * 15)));
    const quiet = Array.from({ length: 30 }, (_, i) => pt(10_000 + i, Date.UTC(2026, 5, 1 + i, 12)));
    const pos = calendar.place([...busy, ...quiet], UTC);
    let top = 0;
    for (let i = 0; i < busy.length + quiet.length; i++) top = Math.max(top, pos[i * 3 + 1]!);
    expect(top).toBeLessThanOrEqual(TOP);
    expect(top).toBeGreaterThan(TOP * 0.99);
  });
});

describe('the calendar layout, as a calendar', () => {
  it('puts 1 January in the first week column and 31 December in the last, every day on a cell of its own', () => {
    expect(weeksIn(2026)).toBe(53);
    expect(weeksIn(2024)).toBe(53); // a leap year that starts on a Monday
    expect(weeksIn(2012)).toBe(54); // a leap year that starts on a Sunday
    for (const year of [2012, 2024, 2026]) {
      expect(cellOf(dayOf(year, 1, 1)).col).toBe(0);
      expect(cellOf(dayOf(year, 12, 31)).col).toBe(weeksIn(year) - 1);
      const seen = new Set<number>();
      for (let d = dayOf(year, 1, 1); d <= dayOf(year, 12, 31); d++) {
        const c = cellOf(d);
        expect(c.year).toBe(year);
        expect(c.col).toBeLessThan(weeksIn(year));
        seen.add(c.col * 7 + c.row);
      }
      expect(seen.size).toBe(dayOf(year, 12, 31) - dayOf(year, 1, 1) + 1);

      const pos = calendar.place([pt(1, Date.UTC(year, 0, 1, 10)), pt(2, Date.UTC(year, 11, 31, 10))], UTC);
      const [band] = calendarFrame(year, year, false).bands;
      expect(onCell(at(pos, 0), band!, 0, cellOf(dayOf(year, 1, 1)).row)).toBe(true);
      expect(onCell(at(pos, 1), band!, weeksIn(year) - 1, cellOf(dayOf(year, 12, 31)).row)).toBe(true);
    }
  });

  it('puts a Monday behind the Sunday of the same week', () => {
    const pts = [pt(1, Date.UTC(2026, 10, 23, 12)), pt(2, Date.UTC(2026, 10, 29, 12))]; // Monday 23, Sunday 29
    const pos = calendar.place(pts, UTC);
    const mon = cellOf(dayOf(2026, 11, 23));
    const sun = cellOf(dayOf(2026, 11, 29));
    expect(mon.col).toBe(sun.col);
    expect(pos[2]!).toBeLessThan(pos[5]!); // +z is the front
    expect(pos[5]! - pos[2]!).toBeGreaterThan(5 * CELL);
  });

  it("makes a busier day's column taller, oldest entry at the bottom", () => {
    const busy = Array.from({ length: 12 }, (_, i) => pt(i + 1, Date.UTC(2026, 2, 10, 9 + i)));
    const quiet = Array.from({ length: 3 }, (_, i) => pt(100 + i, Date.UTC(2026, 2, 11, 9 + i)));
    const pos = calendar.place([...quiet, ...busy], UTC);
    const heights = (from: number, n: number) => Array.from({ length: n }, (_, i) => pos[(from + i) * 3 + 1]!);
    const q = heights(0, 3);
    const b = heights(3, 12);
    expect(Math.max(...b)).toBeGreaterThan(Math.max(...q));
    for (let i = 1; i < b.length; i++) expect(b[i]!).toBeGreaterThan(b[i - 1]!);
  });

  it('shows six bands and one older one for a nine-year record, and places every entry', () => {
    const pts = record(6000, 11, 2017, 9).filter((p) => new Date(p.time).getUTCFullYear() <= 2025);
    pts.push(pt(-1, Date.UTC(2017, 0, 1, 1)), pt(-2, Date.UTC(2025, 11, 31, 23)));
    const { labels, lines } = calendar.guides(pts, UTC);
    const bandLabels = labels.filter((l) => l.text.length > 1).map((l) => l.text);
    expect(bandLabels).toEqual(['2025', '2024', '2023', '2022', '2021', '2020', '2017–2019']);
    expect(lines.length).toBe((BANDS + 1) * (4 + 11) * 6);

    const { bands } = calendarFrame(2017, 2025, false);
    expect(bands.length).toBe(BANDS + 1);
    for (let k = 1; k < bands.length; k++) expect(bands[k]!.front).toBeLessThan(bands[k - 1]!.back); // newest in front
    const pos = calendar.place(pts, UTC);
    pts.forEach((p, i) => {
      const year = new Date(p.time).getUTCFullYear();
      const band = bands[Math.min(2025 - year, BANDS)]!;
      const { col, row } = cellOf(UTC.dayNumber(p.time));
      const q = at(pos, i);
      expect(q.every(Number.isFinite)).toBe(true);
      expect(onCell(q, band, col, row)).toBe(true);
      expect(q[1]).toBeLessThanOrEqual(TOP);
    });
  });

  it('labels the older band with a single year when only one year is folded into it', () => {
    const pts = [pt(1, Date.UTC(2019, 3, 1)), pt(2, Date.UTC(2025, 3, 1))];
    expect(calendar.guides(pts, UTC).labels.filter((l) => l.text.length > 1).map((l) => l.text)).toEqual([
      '2025',
      '2024',
      '2023',
      '2022',
      '2021',
      '2020',
      '2019',
    ]);
  });

  it('stacks undated entries behind the back band, with a label', () => {
    const pts = [pt(1, Date.UTC(2026, 0, 5)), pt(2, Number.NaN), pt(3, null as unknown as number)];
    const pos = calendar.place(pts, UTC);
    const { bands, undatedZ } = calendarFrame(2026, 2026, true);
    expect(undatedZ).not.toBeNull();
    expect(pos[5]!).toBeLessThan(bands[0]!.back);
    expect(pos[8]!).toBeLessThan(bands[0]!.back);
    expect(pos[7]!).toBeGreaterThan(pos[4]!);
    expect(calendar.guides(pts, UTC).labels.at(-1)!.text).toBe('Undated');
    expect(calendar.place([pt(2, Number.NaN)], UTC).every(Number.isFinite)).toBe(true);
  });

  it('needs nothing new after a regroup: colour groups play no part', () => {
    const pts = record(800);
    const regrouped = pts.map((p) => ({ ...p, group: (p.group + 3) % 7 }));
    expect(Buffer.from(calendar.place(regrouped, UTC).buffer)).toEqual(Buffer.from(calendar.place(pts, UTC).buffer));
  });

  it('looks from the front and above, holds still, and says what its place means', () => {
    expect(calendar.view).toEqual({ yaw: 0, pitch: 0.7, turns: false });
    expect(calendar.reading).toMatch(/band is a year/);
    expect(calendar.reading).toMatch(/column is one day, as tall as that day was busy/);
  });
});
