// The Questions tab's words and figures (web/src/questions.ts): the one-line answers, the too-little-data line, the
// layouts' keys and marks, and moving between marks with the arrow keys. The counting is in
// test/server/questions.test.ts, and the browser side in e2e/smoke.e2e.ts.

import { describe, expect, it } from 'vitest';
import type { ClockAnswer, DaysAnswer, WhoseAnswer } from '../../src/server/questions.ts';
import { answerLine, clockLayout, daysLayout, enough, figureFor, firstMark, lastMark, nearest, needLine, QUESTION_ORDER, QUESTIONS, whoseLayout, type Box } from '../../web/src/questions.ts';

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

describe('the questions', () => {
  it('lists each question it draws once, with its words', () => {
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

describe('figureFor', () => {
  it('draws the questions the tab lists, and nothing yet for the rest', () => {
    expect(figureFor(clock({ '1:1': 1 }), 600)?.boxes).toHaveLength(168);
    expect(figureFor({ key: 'alone', need: need(3, 2), by: 'project', groups: [] }, 600)).toBeNull();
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

  it('stays put when there is nothing that way', () => {
    expect(go('r0c0', 'left')).toBe('r0c0');
    expect(go('r0c0', 'up')).toBe('r0c0');
    expect(go('r2c1', 'down')).toBe('r2c1');
  });
});
