import { describe, expect, it } from 'vitest';
import {
  cardText,
  COMPARE_MAX,
  compareNote,
  entriesText,
  FIELD_NAMES,
  keepChoice,
  openEndsText,
  type Project,
  runText,
  sharedMax,
  sourcesText,
  spanText,
  sparkArea,
  sparkPath,
  sparkPoints,
  sparkText,
  toggleChoice,
} from '../../web/src/projects.ts';
import { contrast, THEMES, themeVars } from '../../web/src/themes.ts';

const MONTHS = ['2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];

const project = (over: Partial<Project> = {}): Project => ({
  id: 4,
  name: 'Garden plans',
  entries: 12,
  first: '2025-03-03',
  last: '2026-11-18',
  months: [0, 0, 1, 14, 0, 0, 0, 0, 0, 0, 2, 3],
  sources: [
    { label: 'Notes', entries: 8 },
    { label: 'Claude', entries: 3 },
    { label: 'ChatGPT', entries: 1 },
  ],
  openEnds: 2,
  run: { id: 7, engine: 'none', model: null, finishedAt: '2026-11-20T18:00:00.000Z' },
  ...over,
});

describe('sparkline', () => {
  it('spreads the months across the box and puts 0 on the bottom edge, the largest on the top', () => {
    expect(sparkPoints([0, 5, 10], 104, 24)).toEqual([
      [2, 22],
      [52, 12],
      [102, 2],
    ]);
  });

  it('draws the line as one path through every point', () => {
    expect(sparkPath([0, 5, 10], 104, 24)).toBe('M2 22L52 12L102 2');
  });

  it('closes the area along the bottom edge', () => {
    expect(sparkArea([0, 5, 10], 104, 24)).toBe('M2 22L52 12L102 2L102 22L2 22Z');
  });

  it('lays a record with no entries flat on the bottom edge, never dividing by zero', () => {
    const pts = sparkPoints([0, 0, 0, 0], 100, 20);
    expect(pts.every(([, y]) => y === 18)).toBe(true);
    expect(sparkPath([0, 0, 0, 0], 100, 20)).not.toMatch(/NaN|Infinity/);
  });

  it('scales to a shared largest count, so cards side by side can be read against each other', () => {
    expect(sparkPoints([5], 100, 24, 10)).toEqual([[50, 12]]);
    expect(sparkPoints([0, 5], 100, 24, 10).map(([, y]) => y)).toEqual([22, 12]);
    // A count above the shared scale stops at the top edge.
    expect(sparkPoints([0, 20], 100, 24, 10).at(-1)).toEqual([98, 2]);
    expect(sharedMax([{ months: [1, 4] }, { months: [9, 0] }])).toBe(9);
    expect(sharedMax([])).toBe(0);
  });

  it('draws one month as a level line, and nothing for no months', () => {
    expect(sparkPath([3], 100, 20)).toBe('M2 2L98 2');
    expect(sparkArea([3], 100, 20)).toBe('M2 2L98 2L98 18L2 18Z');
    expect(sparkPath([], 100, 20)).toBe('');
    expect(sparkArea([], 100, 20)).toBe('');
  });

  it('says in words what the line shows', () => {
    expect(sparkText(MONTHS, project().months)).toBe('Entries by month from Dec 2025 to Nov 2026. The most, 14, in Mar 2026. This month, 3.');
    expect(sparkText(MONTHS, new Array(12).fill(0))).toBe('No entries from Dec 2025 to Nov 2026.');
  });
});

describe('card text', () => {
  it('gives every field in the fixed order', () => {
    expect(FIELD_NAMES).toEqual(['Entries', 'First and last', 'By month', 'Sources', 'Open ends', 'Made by']);
    expect(cardText(project(), MONTHS)).toEqual([
      '12 entries',
      '3 Mar 2025 to 18 Nov 2026',
      'Entries by month from Dec 2025 to Nov 2026. The most, 14, in Mar 2026. This month, 3.',
      'Notes (8), Claude (3) and ChatGPT (1)',
      '2 open ends',
      'No-AI in run 7 on 20 Nov 2026',
    ]);
  });

  it('reads plainly for a hub with nothing in it yet', () => {
    expect(cardText(project({ entries: 0, first: null, last: null, months: new Array(12).fill(0), sources: [], openEnds: 0, run: null }), MONTHS)).toEqual([
      'No entries yet',
      'No dates yet',
      'No entries from Dec 2025 to Nov 2026.',
      'None yet',
      'None',
      'Not known',
    ]);
  });

  it('counts in the singular and names one day once', () => {
    expect(entriesText(1)).toBe('1 entry');
    expect(entriesText(1200)).toMatch(/^1.200 entries$/);
    expect(spanText('2026-11-02', '2026-11-02')).toBe('On 2 Nov 2026');
    expect(openEndsText(1)).toBe('1 open end');
    expect(sourcesText([{ label: 'Notes', entries: 1 }])).toBe('Notes (1)');
    expect(sourcesText([{ label: 'Notes', entries: 2 }, { label: 'Codex', entries: 1 }])).toBe('Notes (2) and Codex (1)');
  });

  it('names the run that made the hub, in sentence case', () => {
    expect(runText({ id: 9, engine: 'local', model: '/models/qwen3-4b.gguf', finishedAt: '2026-11-01T10:05:00.000Z' })).toBe('Local model qwen3-4b in run 9 on 1 Nov 2026');
    expect(runText({ id: 12, engine: 'you', model: null, finishedAt: '2026-11-02T10:00:00.000Z' })).toBe('Your correction in run 12 on 2 Nov 2026');
    expect(runText({ id: 13, engine: 'agent', model: null, finishedAt: null })).toBe('An agent in run 13, still running');
  });
});

describe('Compare', () => {
  it('adds and takes out a card, and refuses a fifth', () => {
    expect(toggleChoice([], 3)).toEqual([3]);
    expect(toggleChoice([3, 5], 3)).toEqual([5]);
    const four = [1, 2, 3, 4];
    expect(four).toHaveLength(COMPARE_MAX);
    expect(toggleChoice(four, 9)).toEqual(four);
    expect(toggleChoice(four, 2)).toEqual([1, 3, 4]);
  });

  it('drops a chosen card that is gone after the record changes', () => {
    expect(keepChoice([7, 3, 5], [3, 5, 8])).toEqual([3, 5]);
  });

  it('says what to do next', () => {
    expect(compareNote(0, 1)).toBe('Compare needs two projects or more.');
    expect(compareNote(0, 6)).toBe('Choose two to four projects to set side by side.');
    expect(compareNote(1, 6)).toBe('Choose one more to set them side by side.');
    expect(compareNote(3, 6)).toBe('3 side by side.');
    expect(compareNote(4, 6)).toMatch(/^Four side by side/);
  });
});

describe('project card colours', () => {
  it.each(THEMES.map((t) => [t.name, t] as const))('%s keeps the cards readable', (_, t) => {
    // The section sits on the panel and each card on the raised ground: names and values in ink, field names, the
    // month axis and the Compare note in soft ink.
    for (const bg of [t.panel, t.raised]) {
      expect(contrast(t.ink, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.inkSoft, bg)).toBeGreaterThanOrEqual(4.5);
      // The sparkline's stroke is a graphic: 3:1 against the card is the bar for it.
      expect(contrast(t.accent, bg)).toBeGreaterThanOrEqual(3);
    }
    // The line stays clear of the wash under it.
    expect(contrast(t.accent, themeVars(t)['--accent-wash']!)).toBeGreaterThanOrEqual(3);
  });
});
