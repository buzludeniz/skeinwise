import { describe, expect, it } from 'vitest';
import { contrast, THEMES, themeVars } from '../../web/src/themes.ts';
import { foldYears, idsByMonth, monthLabel, monthOf, monthTotals } from '../../web/src/timeList.ts';
import type { BrainPoint } from '../../web/src/types.ts';

// As /api/table?x=time&y=speaker sends it: a column per month with the gaps kept, a row per speaker.
const TABLE = {
  xs: ['2024-11', '2024-12', '2025-01', '2025-02', '2025-03', '2026-10', '2026-11'],
  cells: [
    [3, 0, 1, 0, 0, 2, 10],
    [1, 0, 0, 0, 4, 0, 2],
  ],
};

const at = (iso: string) => Date.parse(iso);
const point = (id: number, time: number): BrainPoint => [id, 0, 0, 1, 0, 0, -1, time, `Entry ${id}`];

describe('the time list', () => {
  it('sums each month over its speakers', () => {
    expect(monthTotals(TABLE)).toEqual([4, 0, 1, 0, 4, 2, 12]);
  });

  it('folds the months into years, newest first, with the counts summed', () => {
    const years = foldYears(TABLE);
    expect(years.map((y) => [y.year, y.count])).toEqual([
      ['2026', 14],
      ['2025', 5],
      ['2024', 4],
    ]);
    expect(years[0]!.months.map((m) => [m.key, m.name, m.label, m.count])).toEqual([
      ['2026-11', 'November', 'November 2026', 12],
      ['2026-10', 'October', 'October 2026', 2],
    ]);
    // The empty months the server keeps between others have nothing to light, so they aren't listed.
    expect(years[1]!.months.map((m) => m.key)).toEqual(['2025-03', '2025-01']);
    expect(years[2]!.months.map((m) => m.key)).toEqual(['2024-11']);
  });

  it('opens only the newest year', () => {
    expect(foldYears(TABLE).map((y) => y.open)).toEqual([true, false, false]);
  });

  it('lists nothing for an empty record', () => {
    expect(monthTotals({ xs: [], cells: [] })).toEqual([]);
    expect(foldYears({ xs: [], cells: [] })).toEqual([]);
    // A record whose every month is empty, as a table with no rows sends it.
    expect(foldYears({ xs: ['2026-01', '2026-02'], cells: [] })).toEqual([]);
  });

  it('names a month in words', () => {
    expect(monthLabel('2026-11')).toBe('November 2026');
    expect(monthLabel('1999-01')).toBe('January 1999');
  });

  it('puts a time in its UTC month, as the server counts it', () => {
    expect(monthOf(at('2026-11-30T23:59:59.999Z'))).toBe('2026-11');
    expect(monthOf(at('2026-12-01T00:00:00.000Z'))).toBe('2026-12');
    // Late on New Year's Eve west of Greenwich is already the new year in UTC.
    expect(monthOf(at('2025-12-31T22:00:00-05:00'))).toBe('2026-01');
    const iso = '2024-02-29T12:00:00.000Z';
    expect(monthOf(at(iso))).toBe(iso.slice(0, 7));
  });

  it('finds the sample’s points in a month, and none in a month the sample missed', () => {
    const points = [
      point(1, at('2026-11-03T10:00:00Z')),
      point(2, at('2026-10-31T23:00:00Z')),
      point(3, at('2026-11-29T08:00:00Z')),
      point(4, Number.NaN),
      point(5, at('2024-11-15T00:00:00Z')),
    ];
    const months = idsByMonth(points);
    expect(months.get('2026-11')).toEqual([1, 3]);
    expect(months.get('2026-10')).toEqual([2]);
    expect(months.get('2024-11')).toEqual([5]);
    // 2025-03 holds 4 entries on the server, but none of them is in this sample.
    expect(months.get('2025-03')).toBeUndefined();
    // The point without a date is in no month.
    expect([...months.values()].flat()).not.toContain(4);
  });
});

describe('the card and the list on the canvas (styles/s6.css)', () => {
  it.each(THEMES.map((t) => [t.name, t] as const))('%s keeps their text at AA', (_, t) => {
    const vars = themeVars(t);
    // The card's sentence and the list's names on the panel, a row under the pointer, and the lit month.
    for (const bg of [t.panel, vars['--hover']!, vars['--accent-wash']!]) {
      expect(contrast(t.ink, bg)).toBeGreaterThanOrEqual(4.5);
      // The counts and the list's notes.
      expect(contrast(t.inkSoft, bg)).toBeGreaterThanOrEqual(4.5);
    }
    // The card's button.
    expect(contrast(t.onAccent, t.accent)).toBeGreaterThanOrEqual(4.5);
  });
});
