import { describe, expect, it } from 'vitest';
import type { EntryRow } from '../../src/server/buckets.ts';
import {
  aloneAnswer,
  answerQuestion,
  clockAnswer,
  comebackAnswer,
  daysAnswer,
  isQuestionKey,
  lifespanAnswer,
  LocalClock,
  NO_PROJECT,
  OTHER_KEY,
  QUESTION_KEYS,
  questionEntries,
  streamAnswer,
  whoseAnswer,
} from '../../src/server/questions.ts';

let next = 1;
function row(createdAt: string, extra: Partial<EntryRow & { threadTitle: string | null }> = {}): EntryRow & { threadTitle: string | null } {
  return {
    id: next++,
    kind: 'message',
    speaker: 'you',
    sourceId: 1,
    source: 'ChatGPT',
    sourceKind: 'chatgpt',
    threadId: 1,
    threadTitle: 'Garden plans',
    folder: 'Inbox',
    project: null,
    hub: null,
    tag: null,
    createdAt,
    title: 'x',
    ...extra,
  };
}

const utc = new LocalClock('UTC');

describe('LocalClock', () => {
  it('reads wall-clock time in a zone, daylight saving included', () => {
    const berlin = new LocalClock('Europe/Berlin');
    // Winter: UTC+1. Summer: UTC+2.
    expect(berlin.local(Date.parse('2026-01-15T22:30:00Z')).toISOString()).toBe('2026-01-15T23:30:00.000Z');
    expect(berlin.local(Date.parse('2026-07-15T22:30:00Z')).toISOString()).toBe('2026-07-16T00:30:00.000Z');
    expect(berlin.day(Date.parse('2026-07-15T22:30:00Z'))).toBe('2026-07-16');
  });

  it('is exact in the hour that holds a change, also for a zone that changes on the half hour', () => {
    const berlin = new LocalClock('Europe/Berlin');
    // Berlin springs forward at 01:00 UTC on 2026-03-29.
    expect(berlin.local(Date.parse('2026-03-29T00:59:00Z')).toISOString()).toBe('2026-03-29T01:59:00.000Z');
    expect(berlin.local(Date.parse('2026-03-29T01:00:00Z')).toISOString()).toBe('2026-03-29T03:00:00.000Z');
    // Lord Howe Island moves by half an hour, at 02:00 local, which is 15:30 UTC on 2026-10-03.
    const howe = new LocalClock('Australia/Lord_Howe');
    expect(howe.local(Date.parse('2026-10-03T15:29:00Z')).toISOString()).toBe('2026-10-04T01:59:00.000Z');
    expect(howe.local(Date.parse('2026-10-03T15:30:00Z')).toISOString()).toBe('2026-10-04T02:30:00.000Z');
  });

  it('refuses a zone it does not know', () => {
    expect(() => new LocalClock('Mars/Olympus')).toThrow(RangeError);
  });
});

describe('the questions', () => {
  it('knows its keys', () => {
    for (const k of QUESTION_KEYS) expect(isQuestionKey(k)).toBe(true);
    expect(isQuestionKey('nope')).toBe(false);
    expect(isQuestionKey(3)).toBe(false);
  });

  it('when: counts only your own entries by local weekday and hour, and finds the busiest two hours', () => {
    const rows = [
      row('2026-11-24T20:10:00Z'), // Tuesday 20:00
      row('2026-11-24T21:40:00Z'), // Tuesday 21:00
      row('2026-11-17T20:05:00Z'), // Tuesday 20:00
      row('2026-11-21T08:00:00Z'), // Saturday 08:00
      row('2026-11-24T20:30:00Z', { speaker: 'ChatGPT' }), // not yours
    ];
    const a = clockAnswer(rows, utc);
    expect(a.total).toBe(4);
    expect(a.cells[1]![20]).toBe(2);
    expect(a.cells[1]![21]).toBe(1);
    expect(a.cells[5]![8]).toBe(1);
    expect(a.peakDay).toBe(1);
    expect(a.peakHour).toBe(20);
    expect(a.peakShare).toBe(3 / 4);
    expect(a.need).toEqual({ have: 3, want: 14, unit: 'days with your entries' });
  });

  it('when: moves an entry to the local day and hour', () => {
    // 23:30 UTC on a Monday is 00:30 on Tuesday in Berlin in winter.
    const a = clockAnswer([row('2026-11-23T23:30:00Z')], new LocalClock('Europe/Berlin'));
    expect(a.cells[1]![0]).toBe(1);
  });

  it('when: has no peak without entries', () => {
    const a = clockAnswer([], utc);
    expect(a).toMatchObject({ total: 0, peakDay: null, peakHour: null, peakShare: 0 });
  });

  it('days: lays the last year out from a Monday and finds the longest run', () => {
    const now = '2026-11-28T12:00:00Z'; // a Saturday
    const rows = [
      row('2026-11-25T10:00:00Z'),
      row('2026-11-26T10:00:00Z'),
      row('2026-11-26T11:00:00Z'),
      row('2026-11-27T10:00:00Z'),
      row('2026-10-01T10:00:00Z'),
      row('2024-01-01T10:00:00Z'), // before the year
      row('2026-12-30T10:00:00Z'), // after today
    ];
    const a = daysAnswer(rows, utc, now);
    expect(new Date(`${a.start}T00:00:00Z`).getUTCDay()).toBe(1);
    expect(a.counts.at(-1)).toBe(0); // today
    expect(a.counts.at(-2)).toBe(1); // the 27th
    expect(a.counts.at(-3)).toBe(2); // the 26th
    expect(a.counts.reduce((x, y) => x + y, 0)).toBe(5);
    expect(a.active).toBe(4);
    expect(a.longest).toBe(3);
    expect(a.longestEnd).toBe('2026-11-27');
  });

  it('rose: keeps the biggest keys, folds the rest into Other, and finds what rose and fell', () => {
    const rows: EntryRow[] = [];
    const months = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];
    months.forEach((m, i) => {
      for (let k = 0; k < (i < 3 ? 1 : 5); k++) rows.push(row(`${m}-10T10:00:00Z`, { source: 'Notes' }));
      for (let k = 0; k < (i < 3 ? 4 : 1); k++) rows.push(row(`${m}-10T10:00:00Z`, { source: 'Mail' }));
    });
    for (const s of ['A', 'B', 'C', 'D', 'E', 'F']) rows.push(row('2026-11-01T10:00:00Z', { source: s }));
    const a = streamAnswer(rows, utc, '2026-12-02T12:00:00Z', 'source');
    expect(a.months).toEqual([...months, '2026-12']);
    expect(a.series.map((s) => s.key)).toEqual(['Notes', 'Mail', 'A', 'B', 'C', OTHER_KEY]);
    expect(a.series.find((s) => s.key === OTHER_KEY)!.counts.at(-2)).toBe(3);
    expect(a.through).toBe('2026-11');
    expect(a.rose).toEqual({ key: 'Notes', before: 3, after: 15 });
    expect(a.fell).toEqual({ key: 'Mail', before: 12, after: 3 });
    expect(a.need.have).toBe(6);
  });

  it('rose: folds a source that is itself called Other into the one Other band, and lists it there', () => {
    const rows: EntryRow[] = [];
    for (const [s, n] of [['Notes', 9], ['Other', 8], ['Mail', 7], ['A', 6], ['B', 5], ['C', 4], ['D', 3]] as const) {
      for (let k = 0; k < n; k++) rows.push(row('2026-11-10T10:00:00Z', { source: s }));
    }
    const a = streamAnswer(rows, utc, '2026-11-28T12:00:00Z', 'source');
    expect(a.series.map((s) => s.key)).toEqual(['Notes', 'Mail', 'A', 'B', 'C', OTHER_KEY]);
    expect(a.series.at(-1)!.counts.at(-1)).toBe(8 + 3);
    const opts = { now: '2026-11-28T12:00:00Z', zone: 'UTC', by: 'source' };
    expect(questionEntries('rose', `2026-11|${OTHER_KEY}`, rows, opts)).toHaveLength(11);
    // With nothing to fold, Other is a source like any other.
    const few = rows.filter((r) => r.source === 'Other' || r.source === 'Notes');
    expect(streamAnswer(few, utc, '2026-11-28T12:00:00Z', 'source').series.map((s) => s.key)).toEqual(['Notes', 'Other']);
    expect(questionEntries('rose', `2026-11|${OTHER_KEY}`, few, opts)).toHaveLength(8);
  });

  it('rose: leaves the month under way out of the comparison, since it is part-counted', () => {
    const rows: EntryRow[] = [];
    for (const m of ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10']) {
      rows.push(row(`${m}-10T10:00:00Z`, { source: 'Notes' }), row(`${m}-10T10:00:00Z`, { source: 'Mail' }));
    }
    // Two days into November, Mail has a burst and Notes has nothing yet: neither is a rise or a fall.
    for (let k = 0; k < 9; k++) rows.push(row('2026-11-01T10:00:00Z', { source: 'Mail' }));
    const a = streamAnswer(rows, utc, '2026-11-02T12:00:00Z', 'source');
    expect(a.months.at(-1)).toBe('2026-11');
    expect(a.through).toBe('2026-10');
    expect([a.rose, a.fell]).toEqual([null, null]);
    // With only five finished months there is nothing to compare yet.
    const short = streamAnswer(rows.filter((r) => !r.createdAt.startsWith('2026-05')), utc, '2026-11-02T12:00:00Z', 'source');
    expect([short.through, short.rose, short.fell]).toEqual([null, null, null]);
  });

  it('rose: names entries without a project, and keeps to the newest 24 months', () => {
    const rows = [row('2020-01-05T10:00:00Z'), row('2026-11-05T10:00:00Z', { project: 'Garden' })];
    const a = streamAnswer(rows, utc, '2026-11-28T12:00:00Z', 'project');
    expect(a.months).toHaveLength(24);
    expect(a.months.at(-1)).toBe('2026-11');
    expect(a.series.map((s) => s.key)).toEqual(['Garden']);
    expect(a.through).toBe('2026-10');
    expect(a.rose).toBeNull(); // Garden's one entry is in the month under way
    const b = streamAnswer([row('2026-11-05T10:00:00Z')], utc, '2026-11-28T12:00:00Z', 'project');
    expect(b.series.map((s) => s.key)).toEqual([NO_PROJECT]);
  });

  it('back: finds threads that went quiet for 30 days or more and came back', () => {
    const rows = [
      row('2026-01-01T10:00:00Z', { threadId: 1 }),
      row('2026-01-20T10:00:00Z', { threadId: 1 }), // 19 days: not a comeback
      row('2026-03-01T10:00:00Z', { threadId: 1 }), // 40 days: a comeback
      row('2026-02-01T10:00:00Z', { threadId: 2, threadTitle: null, title: 'Taxes' }),
      row('2026-08-01T10:00:00Z', { threadId: 2, threadTitle: null, title: 'Taxes' }),
      row('2026-05-01T10:00:00Z', { threadId: null }),
    ];
    const a = comebackAnswer(rows, utc, 'thread');
    expect(a.count).toBe(2);
    expect(a.groups).toBe(2);
    expect(a.arcs[0]).toEqual({ id: '2', title: 'Taxes', left: '2026-02-01', back: '2026-08-01', days: 181 });
    expect(a.arcs[1]).toEqual({ id: '1', title: 'Garden plans', left: '2026-01-20', back: '2026-03-01', days: 40 });
    expect(a.first).toBe('2026-01-01');
    expect(a.need.have).toBe(212);
  });

  it('back: by project skips entries in none', () => {
    const rows = [row('2026-01-01T10:00:00Z', { project: 'Garden' }), row('2026-04-01T10:00:00Z', { project: 'Garden' }), row('2026-04-02T10:00:00Z')];
    const a = comebackAnswer(rows, utc, 'project');
    expect(a.arcs).toEqual([{ id: 'Garden', title: 'Garden', left: '2026-01-01', back: '2026-04-01', days: 90 }]);
  });

  it('lifespan: draws lifelines and a survival curve, with the median life', () => {
    const rows = [
      row('2026-01-01T10:00:00Z', { threadId: 1 }),
      row('2026-01-11T10:00:00Z', { threadId: 1 }), // 10 days
      row('2026-02-01T10:00:00Z', { threadId: 2 }), // 0 days
      row('2026-03-01T10:00:00Z', { threadId: 3 }),
      row('2026-03-03T10:00:00Z', { threadId: 3 }), // 2 days
      row('2026-03-03T10:00:00Z', { threadId: null }),
    ];
    const a = lifespanAnswer(rows);
    expect(a.threads).toBe(3);
    expect(a.median).toBe(2);
    expect(a.lines.map((l) => l.id)).toEqual([1, 2, 3]);
    expect(a.lines[0]).toMatchObject({ life: 10, count: 2, title: 'Garden plans' });
    expect(a.survival.find((s) => s.days === 0)!.share).toBe(1);
    expect(a.survival.find((s) => s.days === 2)!.share).toBeCloseTo(2 / 3);
    expect(a.survival.find((s) => s.days === 14)!.share).toBe(0);
    expect(lifespanAnswer([]).median).toBeNull();
  });

  it('alone: ranks projects by how long they have been quiet, or folders when there are no projects', () => {
    const now = '2026-11-28T12:00:00Z';
    const byProject = aloneAnswer([row('2026-03-01T12:00:00Z', { project: 'Garden' }), row('2026-11-20T12:00:00Z', { project: 'Taxes' }), row('2026-11-27T12:00:00Z')], utc, now);
    expect(byProject.by).toBe('project');
    expect(byProject.groups.map((g) => [g.name, g.quiet])).toEqual([
      ['Garden', 272],
      ['Taxes', 8],
    ]);
    const byFolder = aloneAnswer([row('2026-11-01T12:00:00Z', { folder: 'Work' }), row('2026-11-27T12:00:00Z')], utc, now);
    expect(byFolder.by).toBe('folder');
    expect(byFolder.groups[0]!.name).toBe('Work');
  });

  it('alone: counts quiet days as local calendar days', () => {
    // Last night at 23:00 in Berlin is yesterday there, though under 24 hours before this morning's 08:00.
    const rows = [row('2026-11-27T22:00:00Z', { project: 'Garden' }), row('2026-11-28T06:30:00Z', { project: 'Taxes' })];
    const berlin = new LocalClock('Europe/Berlin');
    expect(aloneAnswer(rows, berlin, '2026-11-28T07:00:00Z').groups.map((g) => [g.name, g.quiet])).toEqual([
      ['Garden', 1],
      ['Taxes', 0],
    ]);
  });

  it('whose: splits your entries from everyone else\'s, and your share of the last year', () => {
    const now = '2026-11-28T12:00:00Z';
    const rows = [
      row('2026-11-01T10:00:00Z'),
      row('2026-11-01T10:01:00Z', { speaker: 'ChatGPT' }),
      row('2026-10-01T10:00:00Z'),
      row('2026-10-01T10:01:00Z'),
      row('2024-01-01T10:00:00Z', { speaker: 'Claude' }), // outside the year
    ];
    const a = whoseAnswer(rows, utc, now);
    expect(a.months.at(-1)).toBe('2026-11');
    expect(a.mine.at(-1)).toBe(1);
    expect(a.theirs.at(-1)).toBe(1);
    expect(a.mine.at(-2)).toBe(2);
    expect(a.share).toBe(3 / 4);
    expect(whoseAnswer([], utc, now)).toMatchObject({ months: [], share: null });
  });

  it('answers every key, and reads `by` only where it is allowed', () => {
    const rows = [row('2026-11-01T10:00:00Z')];
    for (const key of QUESTION_KEYS) expect(answerQuestion(key, rows, { now: '2026-11-28T12:00:00Z', zone: 'UTC' }).key).toBe(key);
    expect(answerQuestion('rose', rows, { now: '2026-11-28T12:00:00Z', zone: 'UTC', by: 'title' })).toMatchObject({ by: 'source' });
    expect(answerQuestion('back', rows, { now: '2026-11-28T12:00:00Z', zone: 'UTC', by: 'project' })).toMatchObject({ by: 'project' });
  });
});

describe('questionEntries', () => {
  const now = '2026-11-28T12:00:00Z';
  const ids = (rows: readonly EntryRow[] | null) => rows?.map((r) => r.id) ?? null;

  it('when: lists your own entries at a local weekday and hour, as the clock counts them', () => {
    const mine = row('2026-11-02T09:30:00Z'); // Monday 10:30 in Berlin
    const theirs = row('2026-11-02T09:40:00Z', { speaker: 'Claude' });
    const later = row('2026-11-09T09:10:00Z'); // the next Monday, same hour
    const other = row('2026-11-03T09:30:00Z'); // Tuesday
    const rows = [mine, theirs, later, other];
    const opts = { now, zone: 'Europe/Berlin' };
    expect(ids(questionEntries('when', 'd0h10', rows, opts))).toEqual([later.id, mine.id]);
    const clock = clockAnswer(rows, new LocalClock('Europe/Berlin'));
    clock.cells.forEach((hours, d) => hours.forEach((n, h) => expect(questionEntries('when', `d${d}h${h}`, rows, opts)!.length).toBe(n)));
    expect(questionEntries('when', 'd0h24', rows, opts)).toBeNull();
    expect(questionEntries('when', 'd7h1', rows, opts)).toBeNull();
    expect(questionEntries('when', 'Monday', rows, opts)).toBeNull();
  });

  it('days: lists a local day, newest first', () => {
    const a = row('2026-11-01T23:30:00Z'); // 2 Nov in Berlin
    const b = row('2026-11-02T08:00:00Z');
    const c = row('2026-11-01T10:00:00Z');
    expect(ids(questionEntries('days', '2026-11-02', [a, b, c], { now, zone: 'Europe/Berlin' }))).toEqual([b.id, a.id]);
    expect(questionEntries('days', '2 Nov', [a], { now, zone: 'UTC' })).toBeNull();
  });

  it('rose: lists one band in one month, Other as everything the answer folded into it', () => {
    const rows: EntryRow[] = [];
    for (let k = 0; k < 5; k++) rows.push(row('2026-11-10T10:00:00Z', { source: 'Notes' }));
    for (const s of ['A', 'B', 'C', 'D', 'E', 'F']) rows.push(row('2026-11-01T10:00:00Z', { source: s }));
    rows.push(row('2026-10-01T10:00:00Z', { source: 'F' }));
    const opts = { now, zone: 'UTC', by: 'source' };
    const bands = streamAnswer(rows, utc, now, 'source').series.map((s) => s.key);
    expect(bands.at(-1)).toBe(OTHER_KEY);
    const folded = ['A', 'B', 'C', 'D', 'E', 'F'].filter((s) => !bands.includes(s));
    expect(questionEntries('rose', `2026-11|${OTHER_KEY}`, rows, opts)!.map((r) => r.source).sort()).toEqual(folded);
    expect(questionEntries('rose', '2026-11|Notes', rows, opts)).toHaveLength(5);
    expect(questionEntries('rose', '2026-10|F', rows, { ...opts, by: 'folder' })).toBeNull();
    expect(questionEntries('rose', '2026-11|Nope', rows, opts)).toBeNull();
    expect(questionEntries('rose', 'Notes', rows, opts)).toBeNull();
  });

  it('back and lifespan: list a thread, or with by=project a project', () => {
    const a = row('2026-09-01T10:00:00Z', { threadId: 7, project: 'Garden' });
    const b = row('2026-11-01T10:00:00Z', { threadId: 7, project: 'Garden' });
    const c = row('2026-11-02T10:00:00Z', { threadId: 8, project: 'Garden' });
    const rows = [a, b, c];
    expect(ids(questionEntries('back', '7', rows, { now }))).toEqual([b.id, a.id]);
    expect(ids(questionEntries('lifespan', '8', rows, { now }))).toEqual([c.id]);
    expect(ids(questionEntries('back', 'Garden', rows, { now, by: 'project' }))).toEqual([c.id, b.id, a.id]);
    expect(questionEntries('lifespan', 'Garden', rows, { now })).toBeNull();
  });

  it('alone: lists a project, or a folder when no entry has a project', () => {
    const a = row('2026-11-01T10:00:00Z', { folder: 'Work' });
    const b = row('2026-11-02T10:00:00Z', { folder: 'Home' });
    expect(ids(questionEntries('alone', 'Work', [a, b], { now }))).toEqual([a.id]);
    const c = row('2026-11-03T10:00:00Z', { folder: 'Work', project: 'Garden' });
    expect(ids(questionEntries('alone', 'Work', [a, b, c], { now }))).toEqual([]);
    expect(ids(questionEntries('alone', 'Garden', [a, b, c], { now }))).toEqual([c.id]);
  });

  it('whose: lists your entries or everyone else\'s in one month', () => {
    const a = row('2026-11-01T10:00:00Z');
    const b = row('2026-11-02T10:00:00Z', { speaker: 'Claude' });
    const opts = { now, zone: 'UTC' };
    expect(ids(questionEntries('whose', '2026-11|you', [a, b], opts))).toEqual([a.id]);
    expect(ids(questionEntries('whose', '2026-11|others', [a, b], opts))).toEqual([b.id]);
    expect(questionEntries('whose', '2026-11|them', [a, b], opts)).toBeNull();
  });
});
