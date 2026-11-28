// The Questions tab's words and figures (web/src/questions.ts): the one-line answers, the too-little-data line, the
// layouts' keys and marks, and moving between marks with the arrow keys. The counting is in
// test/server/questions.test.ts, and the browser side in e2e/smoke.e2e.ts.

import { describe, expect, it } from 'vitest';
import type { AloneAnswer, ClockAnswer, ComebackAnswer, DaysAnswer, LifespanAnswer, StreamAnswer, WhoseAnswer } from '../../src/server/questions.ts';
import {
  aloneLayout,
  answerLine,
  clockLayout,
  comebackLayout,
  daysLayout,
  enough,
  figureFor,
  firstMark,
  lastMark,
  lifespanLayout,
  nearest,
  needLine,
  QUESTION_ORDER,
  QUESTIONS,
  stepMark,
  streamLayout,
  whoseLayout,
  type Box,
} from '../../web/src/questions.ts';

const need = (have: number, want = 14) => ({ have, want, unit: 'days with your entries' });

function clock(cells: Record<string, number>): ClockAnswer {
  const grid = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  let total = 0;
  for (const [at, v] of Object.entries(cells)) {
    const [d, h] = at.split(':').map(Number) as [number, number];
    grid[d]![h] = v;
    total += v;
  }
  return { key: 'when', need: need(20), cells: grid, total, peakDay: 2, peakHour: 22, peakShare: 0.4 };
}

const stream: StreamAnswer = {
  key: 'rose',
  need: need(3, 3),
  by: 'speaker',
  months: ['2026-09', '2026-10', '2026-11'],
  series: [
    { key: 'you', counts: [4, 0, 2] },
    { key: 'Ada', counts: [2, 2, 0] },
  ],
  through: null,
  rose: null,
  fell: null,
};

const comeback: ComebackAnswer = {
  key: 'back',
  need: need(365, 60),
  by: 'thread',
  first: '2025-01-01',
  last: '2026-01-01',
  arcs: [
    { id: '7', title: 'Garden', left: '2025-09-01', back: '2025-11-30', days: 90 },
    { id: '3', title: 'Kiln', left: '2025-02-01', back: '2025-03-03', days: 30 },
  ],
  count: 2,
  groups: 2,
};

const lifespan: LifespanAnswer = {
  key: 'lifespan',
  need: need(12, 10),
  lines: [
    { id: 1, title: 'One', first: '2026-01-01T00:00:00.000Z', last: '2026-03-02T00:00:00.000Z', life: 60, count: 9 },
    { id: 2, title: 'Two', first: '2026-02-01T10:00:00.000Z', last: '2026-02-01T12:00:00.000Z', life: 2 / 24, count: 2 },
  ],
  survival: [0, 1, 2, 3, 7, 14, 30, 60, 90, 180, 365].map((days, i) => ({ days, share: Math.max(0, 1 - i * 0.1) })),
  median: 3,
  threads: 12,
};

const alone: AloneAnswer = {
  key: 'alone',
  need: need(3, 2),
  by: 'folder',
  groups: [
    { name: 'Old letters from a folder with a long name', count: 4, last: '2026-01-01T00:00:00.000Z', quiet: 300 },
    { name: 'Work', count: 9, last: '2026-11-27T00:00:00.000Z', quiet: 1 },
    { name: 'Today', count: 2, last: '2026-11-28T00:00:00.000Z', quiet: 0 },
  ],
};

describe('the questions', () => {
  it('lists each question once, with its words', () => {
    expect(QUESTION_ORDER).toHaveLength(7);
    expect(new Set(QUESTION_ORDER).size).toBe(QUESTION_ORDER.length);
    for (const k of QUESTION_ORDER) {
      expect(QUESTIONS[k].title).toMatch(/\?$/);
      expect(QUESTIONS[k].answers.length).toBeGreaterThan(10);
    }
  });

  it('says what a question needs when the record has too little', () => {
    expect(enough(need(14))).toBe(true);
    expect(enough(need(13))).toBe(false);
    expect(needLine(need(3))).toBe('This needs 14 days with your entries; the record has 3 so far.');
  });
});

describe('answerLine', () => {
  it('reads the clock, wrapping the two-hour window past midnight', () => {
    expect(answerLine(clock({ '2:22': 4 }))).toBe('You write most on Wednesdays, and 40% of your entries land between 22:00 and 00:00.');
    expect(answerLine({ ...clock({}), peakDay: null, peakHour: null })).toBe('None of your own entries yet.');
  });

  it('reads the calendar, with and without a run of days', () => {
    const days: DaysAnswer = { key: 'days', need: need(9, 7), start: '2025-12-01', counts: [], active: 9, longest: 3, longestEnd: '2026-11-20' };
    expect(answerLine(days)).toMatch(/^You were here on 9 of the last 365 days\. Your longest run was 3 days in a row, ending .+\.$/);
    expect(answerLine({ ...days, longest: 1 })).toBe('You were here on 9 of the last 365 days. No two days in a row yet.');
    expect(answerLine({ ...days, active: 0 })).toBe('No entries in the last year.');
  });

  it('reads what rose and fell, under the names the bands go by', () => {
    expect(answerLine(stream)).toBe('Rises and falls need six finished months of entries to compare.');
    const six = { ...stream, through: '2026-10', rose: { key: 'you', before: 2, after: 9 }, fell: { key: 'Ada', before: 5, after: 1 } };
    expect(answerLine(six)).toBe('In the three months to the end of Oct 2026, You rose most (from 2 to 9 entries) and Ada fell most (from 5 to 1), against the three before.');
    expect(answerLine({ ...six, rose: null, fell: null })).toBe('In the three months to the end of Oct 2026, nothing rose or fell against the three before.');
  });

  it('reads the latest comeback, how long ideas live and what was left alone', () => {
    expect(answerLine(comeback)).toBe('2 threads came back after 30 days or more of quiet. The latest, “Garden”, returned on 30 Nov 2025 after 90 days.');
    expect(answerLine(lifespan)).toBe('Half your threads stay alive for 3 days or longer, and 40% last a month or more.');
    expect(answerLine(alone)).toBe('“Old letters from a folder with a long name” has gone longest without a new entry: 300 days, since 1 Jan 2026.');
  });

  it('reads whose words', () => {
    const whose: WhoseAnswer = { key: 'whose', need: need(40, 20), months: [], mine: [], theirs: [], share: 0.625 };
    expect(answerLine(whose)).toBe('63% of the last year’s entries are your own words.');
    expect(answerLine({ ...whose, share: null })).toBe('No entries in the last year.');
  });
});

describe('clockLayout', () => {
  const a = clock({ '0:9': 2, '0:10': 4, '6:23': 1 });
  const fig = clockLayout(a, 640);

  it('has a box for every weekday and hour, keyed the same at any width', () => {
    expect(fig.boxes).toHaveLength(168);
    expect(new Set(fig.boxes.map((b) => b.key)).size).toBe(168);
    expect(clockLayout(a, 320).boxes.map((b) => b.key)).toEqual(fig.boxes.map((b) => b.key));
  });

  it('keeps every box inside the width and the height', () => {
    for (const b of fig.boxes) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(640);
      expect(b.y + b.h).toBeLessThanOrEqual(fig.height);
    }
  });

  it('marks only the hours with entries, shaded against the busiest', () => {
    const marked = fig.boxes.filter((b) => b.mark);
    expect(marked.map((b) => b.mark)).toEqual(['d0h9', 'd0h10', 'd6h23']);
    expect(marked.map((b) => b.heat)).toEqual([0.5, 1, 0.25]);
    expect(marked[1]).toMatchObject({ name: 'Monday, 10:00 to 11:00', label: 'Monday, 10:00 to 11:00: 4 entries' });
    expect(fig.boxes.find((b) => b.key === 'd3h3')).toMatchObject({ mark: null, heat: undefined, label: 'Thursday, 03:00 to 04:00: none' });
  });

  it('labels fewer hours when the columns are narrow', () => {
    const hours = (f: ReturnType<typeof clockLayout>) => f.labels.filter((l) => l.key.startsWith('col')).length;
    expect(hours(fig)).toBe(8);
    expect(hours(clockLayout(a, 320))).toBe(4);
  });
});

describe('daysLayout', () => {
  const counts = Array<number>(21).fill(0);
  counts[0] = 1;
  counts[8] = 3;
  const a: DaysAnswer = { key: 'days', need: need(2, 7), start: '2026-11-02', counts, active: 2, longest: 1, longestEnd: '2026-11-10' };
  const fig = daysLayout(a, 700);

  it('keys each day by its date, a column per week from Monday', () => {
    expect(fig.boxes).toHaveLength(21);
    expect(fig.boxes[0]!.key).toBe('2026-11-02');
    expect(fig.boxes[8]!.key).toBe('2026-11-10');
    expect(fig.boxes[7]!.x).toBeGreaterThan(fig.boxes[0]!.x);
    expect(fig.boxes[7]!.y).toBe(fig.boxes[0]!.y);
    expect(fig.boxes[1]!.x).toBe(fig.boxes[0]!.x);
  });

  it('marks the days with entries by their date', () => {
    expect(fig.boxes.filter((b) => b.mark).map((b) => [b.mark, b.heat])).toEqual([
      ['2026-11-02', 1 / 3],
      ['2026-11-10', 1],
    ]);
  });

  it('crosses months on the right days, keys and all', () => {
    const across: DaysAnswer = { ...a, start: '2026-02-23', counts: Array<number>(14).fill(1) };
    expect(daysLayout(across, 700).boxes.map((b) => b.key).slice(5, 8)).toEqual(['2026-02-28', '2026-03-01', '2026-03-02']);
  });
});

describe('whoseLayout', () => {
  const a: WhoseAnswer = { key: 'whose', need: need(30, 20), months: ['2026-09', '2026-10', '2026-11'], mine: [4, 0, 8], theirs: [2, 6, 0], share: 0.6 };
  const fig = whoseLayout(a, 480);

  it('puts your entries above the line and everyone else’s below, a pair a month', () => {
    expect(fig.boxes.map((b) => b.key)).toEqual(['2026-09|you', '2026-09|others', '2026-10|you', '2026-10|others', '2026-11|you', '2026-11|others']);
    const base = fig.rules[0]!.y1;
    for (const b of fig.boxes) {
      if (b.series === 0) expect(b.y + b.h).toBeCloseTo(base);
      else expect(b.y).toBeCloseTo(base);
    }
    expect(fig.legend).toEqual(['You', 'Others']);
  });

  it('marks only the bars with entries, by month and whose', () => {
    expect(fig.boxes.filter((b) => b.mark).map((b) => b.mark)).toEqual(['2026-09|you', '2026-09|others', '2026-10|others', '2026-11|you']);
  });
});

describe('streamLayout', () => {
  const fig = streamLayout(stream, 480);
  const mid = 8 + (260 - 8 - 26) / 2;

  it('keys a box for every month and band, marked where the band has entries', () => {
    expect(fig.boxes.map((b) => b.key)).toEqual(['2026-09|you', '2026-09|Ada', '2026-10|you', '2026-10|Ada', '2026-11|you', '2026-11|Ada']);
    expect(fig.boxes.filter((b) => b.mark).map((b) => b.mark)).toEqual(['2026-09|you', '2026-09|Ada', '2026-10|Ada', '2026-11|you']);
    expect(fig.boxes[0]).toMatchObject({ series: 0, name: 'Sep 2026, You', label: 'Sep 2026, You: 4 entries' });
  });

  it('stacks each month about the middle line, the busiest filling the height', () => {
    for (const month of stream.months) {
      const col = fig.boxes.filter((b) => b.key.startsWith(month) && b.mark);
      const top = col[0]!.y;
      const bottom = col.at(-1)!.y + col.at(-1)!.h + 1;
      expect((top + bottom) / 2).toBeCloseTo(mid);
    }
    expect(fig.boxes[0]!.y).toBeCloseTo(8);
  });

  it('names the bands in colour order for the legend', () => {
    expect(fig.legend).toEqual(['You', 'Ada']);
    expect(fig.summary).toBe('Entries each month, by speaker');
  });
});

describe('comebackLayout', () => {
  const fig = comebackLayout(comeback, 740);
  const x = (day: string) => 8 + ((Date.parse(day) - Date.parse('2025-01-01')) / (365 * 86_400_000)) * 724;

  it('draws each comeback as an arc over its quiet, oldest first, marked by its thread', () => {
    expect(fig.boxes.map((b) => [b.key, b.mark, b.arc])).toEqual([
      ['3|2025-02-01', '3', true],
      ['7|2025-09-01', '7', true],
    ]);
    const garden = fig.boxes[1]!;
    expect(garden.x).toBeCloseTo(x('2025-09-01'));
    expect(garden.x + garden.w).toBeCloseTo(x('2025-11-30'));
    expect(garden).toMatchObject({ name: 'Garden', label: 'Garden: came back on 30 Nov 2025 after 90 days of quiet' });
  });

  it('raises the longer quiet higher, the longest to the top', () => {
    expect(fig.boxes[1]!.h).toBeGreaterThan(fig.boxes[0]!.h);
    expect(fig.boxes[1]!.y).toBeCloseTo(10);
    expect(fig.boxes[0]!.y + fig.boxes[0]!.h).toBeCloseTo(fig.rules[0]!.y1);
  });

  it('says when it shows only the newest, and draws an empty span without arcs', () => {
    expect(comebackLayout({ ...comeback, count: 5 }, 740).summary).toBe('Threads that came back after 30 days or more of quiet, the newest 2 of 5');
    const none = comebackLayout({ ...comeback, arcs: [], count: 0, groups: 0 }, 600);
    expect(none.boxes).toEqual([]);
    for (const l of none.labels) expect(Number.isFinite(l.x)).toBe(true);
  });
});

describe('lifespanLayout', () => {
  const fig = lifespanLayout(lifespan, 640);
  const lines = fig.boxes.filter((b) => b.mark);
  const dots = fig.boxes.filter((b) => !b.mark);

  it('draws a line a thread, oldest at the top, marked by its id', () => {
    expect(lines.map((b) => b.mark)).toEqual(['1', '2']);
    expect(lines[1]!.y).toBeGreaterThan(lines[0]!.y);
    expect(lines[0]!.w).toBeGreaterThan(lines[1]!.w);
    expect(lines[1]!.w).toBeGreaterThan(0);
    expect(lines[0]!.label).toBe('One: alive 2 months, 9 entries, 1 Jan 2026 to 2 Mar 2026');
    expect(lines[1]!.label).toBe('Two: all in one day, 2 entries, 1 Feb 2026 to 1 Feb 2026');
  });

  it('draws the survival curve under the lines, falling from all of them', () => {
    expect(fig.paths?.map((p) => p.key)).toEqual(['area', 'curve']);
    expect(dots.map((b) => b.key)).toEqual(lifespan.survival.map((s) => `s${s.days}`));
    expect(dots[0]!.y).toBeLessThan(dots.at(-1)!.y);
    for (const d of dots) expect(d.y).toBeGreaterThan(lines[1]!.y + lines[1]!.h);
    expect(dots[1]!.label).toBe('90% lived at least 1 day');
    expect(fig.labels.map((l) => l.text)).toEqual(expect.arrayContaining(['100%', '0%', '1d', '1w', '1y']));
  });

  it('steps through the lines in order with the arrow keys', () => {
    expect(fig.nav).toBe('rows');
    expect(stepMark(fig, 0, 'down')).toBe(1);
    expect(stepMark(fig, 0, 'right')).toBe(1);
    expect(stepMark(fig, 1, 'down')).toBe(1);
    expect(stepMark(fig, 1, 'up')).toBe(0);
  });
});

describe('aloneLayout', () => {
  const fig = aloneLayout(alone, 600);
  const now = fig.rules[0]!.x1;

  it('ends every bar at today, the longest quiet the widest and at the top', () => {
    for (const b of fig.boxes) expect(b.x + b.w).toBeCloseTo(now);
    expect(fig.boxes.map((b) => b.mark)).toEqual(alone.groups.map((g) => g.name));
    expect(fig.boxes[0]!.w).toBeGreaterThan(fig.boxes[1]!.w);
    expect(fig.boxes[2]!.w).toBe(3);
    expect(fig.nav).toBe('rows');
  });

  it('labels each bar with its name, cut to fit, and its days', () => {
    const text = fig.labels.map((l) => l.text);
    expect(text).toEqual(expect.arrayContaining(['Today', 'Work', '300 days', '1 day', '0 days']));
    expect(text.find((t) => t.startsWith('Old letters'))).toMatch(/…$/);
    expect(fig.boxes[1]!.label).toBe('Work: no new entry for 1 day, since 27 Nov 2026');
    expect(fig.boxes[2]!.label).toBe('Today: a new entry today');
    expect(fig.summary).toBe('Folders by how long since their last entry');
  });
});

describe('figureFor', () => {
  it('draws every question', () => {
    expect(figureFor(clock({ '1:1': 1 }), 600).boxes).toHaveLength(168);
    expect(figureFor(stream, 600).legend).toHaveLength(2);
    expect(figureFor({ ...alone, groups: [] }, 600).boxes).toEqual([]);
  });
});

describe('moving between marks', () => {
  // A 3 by 3 grid; the centre and one corner have nothing behind them.
  const grid: Box[] = [];
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) {
      const key = `r${r}c${c}`;
      grid.push({ key, x: c * 10, y: r * 10, w: 8, h: 8, mark: key === 'r1c1' || key === 'r2c2' ? null : key, name: key, label: key });
    }
  const at = (key: string) => grid.findIndex((b) => b.key === key);
  const go = (from: string, dir: 'left' | 'right' | 'up' | 'down') => grid[nearest(grid, at(from), dir)]!.key;

  it('finds the first and last boxes with entries', () => {
    expect(grid[firstMark(grid)]!.key).toBe('r0c0');
    expect(grid[lastMark(grid)]!.key).toBe('r2c1');
    expect(firstMark([])).toBe(-1);
    expect(lastMark(grid.map((b) => ({ ...b, mark: null })))).toBe(-1);
  });

  it('moves along a row and down a column', () => {
    expect(go('r0c0', 'right')).toBe('r0c1');
    expect(go('r0c1', 'down')).toBe('r2c1');
    expect(go('r2c1', 'up')).toBe('r0c1');
    expect(go('r1c2', 'left')).toBe('r1c0');
  });

  it('steps over empty boxes, preferring one in line', () => {
    expect(go('r1c0', 'right')).toBe('r1c2');
    expect(go('r0c2', 'down')).toBe('r1c2');
    expect(go('r1c2', 'down')).toBe('r2c1');
  });

  it('reaches every one of the boxes drawn on the same spot, in list order', () => {
    // Three identical comeback arcs, and one further right.
    const arc = (key: string, x: number): Box => ({ key, x, y: 0, w: 40, h: 20, mark: key, arc: true, name: key, label: key });
    const arcs = [arc('a', 0), arc('b', 0), arc('c', 0), arc('d', 60)];
    const step = (from: number, dir: 'left' | 'right' | 'up' | 'down') => arcs[nearest(arcs, from, dir)]!.key;
    expect([step(0, 'right'), step(1, 'right'), step(2, 'right')]).toEqual(['b', 'c', 'd']);
    expect([step(0, 'down'), step(1, 'down'), step(2, 'down')]).toEqual(['b', 'c', 'c']);
    expect([step(3, 'left'), step(2, 'left'), step(1, 'left'), step(0, 'left')]).toEqual(['a', 'b', 'a', 'a']);
    expect([step(2, 'up'), step(1, 'up'), step(0, 'up')]).toEqual(['b', 'a', 'a']);
  });

  it('steps over the figure by position unless it is a list', () => {
    expect(stepMark({ boxes: grid }, at('r1c0'), 'right')).toBe(at('r1c2'));
    expect(stepMark({ boxes: grid, nav: 'rows' }, at('r1c0'), 'right')).toBe(at('r1c2'));
    expect(stepMark({ boxes: grid, nav: 'rows' }, at('r0c2'), 'down')).toBe(at('r1c0'));
  });

  it('stays put when there is nothing that way', () => {
    expect(go('r0c0', 'left')).toBe('r0c0');
    expect(go('r0c0', 'up')).toBe('r0c0');
    expect(go('r2c1', 'down')).toBe('r2c1');
  });
});
