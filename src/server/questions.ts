// The Questions tab's counting. Each question about the record has one pure function that turns the visible entries
// into what its chart draws, the numbers its one-line answer needs, and whether there is enough to answer at all. The
// page words the answer (web/src/questions.ts); this file only counts. It reads the same rows as the Workbench, so it
// counts the whole record, not the brain's sample.

import type { EntryRow } from './buckets.ts';

export const QUESTION_KEYS = ['when', 'days', 'rose', 'back', 'lifespan', 'alone', 'whose'] as const;
export type QuestionKey = (typeof QUESTION_KEYS)[number];

export function isQuestionKey(value: unknown): value is QuestionKey {
  return typeof value === 'string' && (QUESTION_KEYS as readonly string[]).includes(value);
}

/** Whether there is enough to answer: `have` of `want`, counted in `unit`. */
export interface Need {
  have: number;
  want: number;
  unit: string;
}

/** The least each question needs before it answers. Below it, the page says so instead of drawing a guess. */
export const NEEDS = {
  when: { want: 14, unit: 'days with your entries' },
  days: { want: 7, unit: 'days with entries in the last year' },
  rose: { want: 3, unit: 'months with entries' },
  back: { want: 60, unit: 'days between the first entry and the last' },
  lifespan: { want: 10, unit: 'threads' },
  alone: { want: 2, unit: 'projects or folders' },
  whose: { want: 20, unit: 'entries' },
} as const satisfies Record<QuestionKey, { want: number; unit: string }>;

const DAY = 86_400_000;
const HOUR = 3_600_000;
const QUARTER = 900_000;
/** A thread or project that went this many days without an entry, then had one, came back. */
export const COMEBACK_DAYS = 30;
/** Survival is read at these lifetimes, in days. */
export const SURVIVAL_DAYS = [0, 1, 2, 3, 7, 14, 30, 60, 90, 180, 365] as const;
/** The stream keeps this many keys and folds the rest into Other. */
export const STREAM_KEYS = 6;
/** Charts by month show at most this many months, the newest. */
export const MONTHS_SHOWN = 24;
const MAX_ARCS = 120;
const MAX_LIFELINES = 60;
const MAX_ALONE = 12;

export const STREAM_BY = ['source', 'project', 'folder', 'speaker'] as const;
export type StreamBy = (typeof STREAM_BY)[number];
export const NO_PROJECT = 'No project';
export const OTHER_KEY = 'Other';

// Local time

/** Turns UTC moments into the person's wall-clock time in one IANA time zone, daylight saving included. */
export class LocalClock {
  private readonly parts: Intl.DateTimeFormat;
  private readonly byDay = new Map<number, number>();
  private readonly byHour = new Map<number, number>();
  private readonly days = new Map<number, string>();

  /** Throws a RangeError for a zone the runtime doesn't know. */
  constructor(zone: string) {
    this.parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    });
  }

  private lookup(at: number): number {
    const p: Record<string, number> = {};
    for (const { type, value } of this.parts.formatToParts(at)) if (type !== 'literal') p[type] = Number(value);
    return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!) - at;
  }

  /** The offset over [from, from + span), or NaN when it changes inside: one lookup at each end. */
  private settled(cache: Map<number, number>, key: number, span: number): number {
    let o = cache.get(key);
    if (o === undefined) {
      const start = this.lookup(key * span);
      o = start === this.lookup((key + 1) * span - QUARTER) ? start : Number.NaN;
      cache.set(key, o);
    }
    return o;
  }

  /**
   * The zone's offset from UTC at this moment, in ms. Every zone's offsets, and the moments they change, fall on quarter
   * hours, and no zone changes more than once in a day. So a lookup at each end of a UTC day settles the whole day when
   * they agree; the rare day that holds a change is settled by the hour, and its one changing hour by the quarter. A
   * 50k-entry record takes a few thousand lookups, not 50k.
   */
  private offset(t: number): number {
    const day = this.settled(this.byDay, Math.floor(t / DAY), DAY);
    if (!Number.isNaN(day)) return day;
    const hour = this.settled(this.byHour, Math.floor(t / HOUR), HOUR);
    return Number.isNaN(hour) ? this.lookup(Math.floor(t / QUARTER) * QUARTER) : hour;
  }

  /** The wall-clock time as a Date whose UTC fields read as local ones. */
  local(t: number): Date {
    return new Date(t + this.offset(t));
  }

  /** The local day holding this moment, as days since 1970-01-01. */
  dayNumber(t: number): number {
    return Math.floor((t + this.offset(t)) / DAY);
  }

  /** YYYY-MM-DD of the local day holding this moment. */
  day(t: number): string {
    const n = this.dayNumber(t);
    let s = this.days.get(n);
    if (s === undefined) {
      s = dayString(n);
      this.days.set(n, s);
    }
    return s;
  }
}

/** The zone the server runs in: the person's own, since Skeinwise runs on their machine. */
export function serverZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

function dayNumber(day: string): number {
  return Date.parse(`${day}T00:00:00Z`) / DAY;
}

function dayString(n: number): string {
  return new Date(n * DAY).toISOString().slice(0, 10);
}

function monthsFrom(first: string, last: string): string[] {
  const out: string[] = [];
  let [y, m] = first.split('-').map(Number) as [number, number];
  const [ly, lm] = last.split('-').map(Number) as [number, number];
  while (y < ly || (y === ly && m <= lm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/** The newest `n` months up to and including the month holding `now`, from the record's first month at the earliest. */
function lastMonths(firstMonth: string | null, nowMonth: string, n: number): string[] {
  if (!firstMonth) return [];
  return monthsFrom(firstMonth <= nowMonth ? firstMonth : nowMonth, nowMonth).slice(-n);
}

interface Timed<R> {
  row: R;
  t: number;
}

function timed<R extends EntryRow>(rows: readonly R[]): Timed<R>[] {
  const out: Timed<R>[] = [];
  for (const row of rows) {
    const t = Date.parse(row.createdAt);
    if (!Number.isNaN(t)) out.push({ row, t });
  }
  return out;
}

// 1. When do I write? A week by hour clock of the person's own entries.

export interface ClockAnswer {
  key: 'when';
  need: Need;
  /** cells[weekday][hour], Monday = 0, local time. */
  cells: number[][];
  total: number;
  /** The busiest weekday, Monday = 0, or null with no entries. */
  peakDay: number | null;
  /** The start of the busiest two-hour window across the week (it may wrap past midnight), or null. */
  peakHour: number | null;
  /** The share of the person's entries in that two-hour window, 0 to 1. */
  peakShare: number;
}

export function clockAnswer(rows: readonly EntryRow[], clock: LocalClock): ClockAnswer {
  const cells = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const days = new Set<string>();
  let total = 0;
  for (const { row, t } of timed(rows)) {
    if (row.speaker !== 'you') continue;
    const d = clock.local(t);
    cells[(d.getUTCDay() + 6) % 7]![d.getUTCHours()]! += 1;
    days.add(d.toISOString().slice(0, 10));
    total += 1;
  }
  let peakDay: number | null = null;
  let peakHour: number | null = null;
  let peakShare = 0;
  if (total) {
    const dayTotals = cells.map((r) => r.reduce((a, b) => a + b, 0));
    peakDay = dayTotals.indexOf(Math.max(...dayTotals));
    const hourTotals = Array.from({ length: 24 }, (_, h) => cells.reduce((a, r) => a + r[h]!, 0));
    let best = -1;
    for (let h = 0; h < 24; h++) {
      const two = hourTotals[h]! + hourTotals[(h + 1) % 24]!;
      if (two > best) {
        best = two;
        peakHour = h;
      }
    }
    peakShare = best / total;
  }
  return { key: 'when', need: { have: days.size, ...NEEDS.when }, cells, total, peakDay, peakHour, peakShare };
}

// 2. Which days was I here? A calendar of the last year.

export interface DaysAnswer {
  key: 'days';
  need: Need;
  /** The Monday that starts the calendar's first column (YYYY-MM-DD, local). */
  start: string;
  /** Entries on each local day from `start` to today, in order. */
  counts: number[];
  /** Days in the last 365 with any entry. */
  active: number;
  /** The longest run of days in a row with entries, and the day it ended on. */
  longest: number;
  longestEnd: string | null;
}

export function daysAnswer(rows: readonly EntryRow[], clock: LocalClock, now: string): DaysAnswer {
  const today = clock.dayNumber(Date.parse(now));
  const yearStart = today - 364;
  const weekday = (new Date(yearStart * DAY).getUTCDay() + 6) % 7;
  const start = yearStart - weekday;
  const counts = new Array<number>(today - start + 1).fill(0);
  for (const { t } of timed(rows)) {
    const n = clock.dayNumber(t);
    if (n >= start && n <= today) counts[n - start]! += 1;
  }
  let active = 0;
  let run = 0;
  let longest = 0;
  let longestEnd: string | null = null;
  for (let i = 0; i < counts.length; i++) {
    const inYear = start + i >= yearStart;
    if (counts[i]! > 0) {
      if (inYear) active += 1;
      run += 1;
      if (run > longest) {
        longest = run;
        longestEnd = dayString(start + i);
      }
    } else run = 0;
  }
  return { key: 'days', need: { have: active, ...NEEDS.days }, start: dayString(start), counts, active, longest, longestEnd };
}

// 3. What rose and fell? Monthly bands by one property.

export interface StreamSeries {
  key: string;
  counts: number[];
}

export interface StreamAnswer {
  key: 'rose';
  need: Need;
  by: StreamBy;
  months: string[];
  series: StreamSeries[];
  /**
   * The key that grew most from the three months before the last three finished months to those three, and the one
   * that shrank most. The month under way is left out: it is part-counted. `through` is the last month compared, null
   * until there are six finished months to compare.
   */
  rose: { key: string; before: number; after: number } | null;
  fell: { key: string; before: number; after: number } | null;
  through: string | null;
}

function streamValue(row: EntryRow, by: StreamBy): string {
  if (by === 'project') return row.project ?? NO_PROJECT;
  if (by === 'speaker') return row.speaker === 'you' ? 'you' : row.speaker;
  return row[by];
}

export function streamAnswer(rows: readonly EntryRow[], clock: LocalClock, now: string, by: StreamBy): StreamAnswer {
  const all = timed(rows);
  const monthOf = (t: number) => clock.day(t).slice(0, 7);
  let first: string | null = null;
  const withEntries = new Set<string>();
  for (const { t } of all) {
    const m = monthOf(t);
    withEntries.add(m);
    if (!first || m < first) first = m;
  }
  const months = lastMonths(first, monthOf(Date.parse(now)), MONTHS_SHOWN);
  const index = new Map(months.map((m, i) => [m, i]));
  const totals = new Map<string, number>();
  for (const { row, t } of all) if (index.has(monthOf(t))) totals.set(streamValue(row, by), (totals.get(streamValue(row, by)) ?? 0) + 1);
  const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
  // When the rest is folded into Other, a value that is itself called Other goes into that band too, rather than
  // drawing a second band of the same name.
  const kept = ranked.length > STREAM_KEYS ? ranked.filter((k) => k !== OTHER_KEY).slice(0, STREAM_KEYS - 1) : ranked;
  const keys = ranked.length > STREAM_KEYS ? [...kept, OTHER_KEY] : kept;
  const keyIndex = new Map(keys.map((k, i) => [k, i]));
  const series: StreamSeries[] = keys.map((key) => ({ key, counts: new Array<number>(months.length).fill(0) }));
  for (const { row, t } of all) {
    const mi = index.get(monthOf(t));
    if (mi === undefined) continue;
    const v = streamValue(row, by);
    series[keyIndex.get(v) ?? keyIndex.get(OTHER_KEY)!]!.counts[mi]! += 1;
  }
  let rose: StreamAnswer['rose'] = null;
  let fell: StreamAnswer['fell'] = null;
  // The months end with the one under way, which is part-counted: compare up to the month before it.
  const n = months.at(-1) === monthOf(Date.parse(now)) ? months.length - 1 : months.length;
  const through = n >= 6 ? months[n - 1]! : null;
  if (through) {
    const sum = (c: number[], from: number, to: number) => c.slice(from, to).reduce((a, b) => a + b, 0);
    for (const s of series) {
      const before = sum(s.counts, n - 6, n - 3);
      const after = sum(s.counts, n - 3, n);
      const change = after - before;
      if (change > 0 && (!rose || change > rose.after - rose.before)) rose = { key: s.key, before, after };
      if (change < 0 && (!fell || change < fell.after - fell.before)) fell = { key: s.key, before, after };
    }
  }
  return { key: 'rose', need: { have: withEntries.size, ...NEEDS.rose }, by, months, series, rose, fell, through };
}

// 4. What came back? Threads or projects that went quiet for a month or more, then had a new entry.

export interface Comeback {
  /** The thread id, or the project's name. */
  id: string;
  title: string;
  /** The last day before the quiet and the day it came back (YYYY-MM-DD, local). */
  left: string;
  back: string;
  days: number;
}

export interface ComebackAnswer {
  key: 'back';
  need: Need;
  by: 'thread' | 'project';
  /** The record's first and last day, for the axis. */
  first: string | null;
  last: string | null;
  /** The newest comebacks, newest first. */
  arcs: Comeback[];
  /** Every comeback, and how many threads or projects came back at least once. */
  count: number;
  groups: number;
}

type ThreadRow = EntryRow & { threadTitle?: string | null };

export function comebackAnswer(rows: readonly ThreadRow[], clock: LocalClock, by: 'thread' | 'project'): ComebackAnswer {
  const groups = new Map<string, { title: string; times: number[] }>();
  let first = Infinity;
  let last = -Infinity;
  for (const { row, t } of timed(rows)) {
    first = Math.min(first, t);
    last = Math.max(last, t);
    const id = by === 'thread' ? (row.threadId === null ? null : String(row.threadId)) : row.project;
    if (id === null) continue;
    let g = groups.get(id);
    if (!g) {
      g = { title: by === 'thread' ? row.threadTitle?.trim() || row.title : id, times: [] };
      groups.set(id, g);
    }
    g.times.push(t);
  }
  const arcs: Comeback[] = [];
  const cameBack = new Set<string>();
  for (const [id, g] of groups) {
    g.times.sort((a, b) => a - b);
    for (let i = 1; i < g.times.length; i++) {
      const left = clock.day(g.times[i - 1]!);
      const back = clock.day(g.times[i]!);
      const days = dayNumber(back) - dayNumber(left);
      if (days >= COMEBACK_DAYS) {
        arcs.push({ id, title: g.title, left, back, days });
        cameBack.add(id);
      }
    }
  }
  arcs.sort((a, b) => b.back.localeCompare(a.back) || b.days - a.days);
  const span = Number.isFinite(first) ? Math.floor((last - first) / DAY) : 0;
  return {
    key: 'back',
    need: { have: span, ...NEEDS.back },
    by,
    first: Number.isFinite(first) ? clock.day(first) : null,
    last: Number.isFinite(last) ? clock.day(last) : null,
    arcs: arcs.slice(0, MAX_ARCS),
    count: arcs.length,
    groups: cameBack.size,
  };
}

// 5. How long do ideas live? Lifelines of threads and a survival curve.

export interface Lifeline {
  id: number;
  title: string;
  first: string;
  last: string;
  /** Days from the first entry to the last, with fractions. */
  life: number;
  count: number;
}

export interface LifespanAnswer {
  key: 'lifespan';
  need: Need;
  /** The threads with the newest last entry, oldest first entry first. */
  lines: Lifeline[];
  /** For each day in SURVIVAL_DAYS, the share of threads that lived at least that long. */
  survival: { days: number; share: number }[];
  /** The median life in days, or null with no threads. */
  median: number | null;
  threads: number;
}

export function lifespanAnswer(rows: readonly ThreadRow[]): LifespanAnswer {
  const threads = new Map<number, { title: string; first: number; last: number; count: number }>();
  for (const { row, t } of timed(rows)) {
    if (row.threadId === null) continue;
    const th = threads.get(row.threadId);
    if (th) {
      th.first = Math.min(th.first, t);
      th.last = Math.max(th.last, t);
      th.count += 1;
    } else threads.set(row.threadId, { title: row.threadTitle?.trim() || row.title, first: t, last: t, count: 1 });
  }
  const all = [...threads.entries()].map(([id, th]) => ({ id, ...th, life: (th.last - th.first) / DAY }));
  const lives = all.map((a) => a.life).sort((a, b) => a - b);
  const median = lives.length ? (lives.length % 2 ? lives[(lives.length - 1) / 2]! : (lives[lives.length / 2 - 1]! + lives[lives.length / 2]!) / 2) : null;
  const survival = SURVIVAL_DAYS.map((days) => ({ days, share: lives.length ? lives.filter((l) => l >= days).length / lives.length : 0 }));
  const lines = all
    .sort((a, b) => b.last - a.last || b.id - a.id)
    .slice(0, MAX_LIFELINES)
    .sort((a, b) => a.first - b.first || a.id - b.id)
    .map((a) => ({
      id: a.id,
      title: a.title,
      first: new Date(a.first).toISOString(),
      last: new Date(a.last).toISOString(),
      life: a.life,
      count: a.count,
    }));
  return { key: 'lifespan', need: { have: all.length, ...NEEDS.lifespan }, lines, survival, median, threads: all.length };
}

// 6. What have I left alone? The projects (or, with none, the folders) quiet the longest.

export interface AloneGroup {
  name: string;
  count: number;
  last: string;
  /** Whole days from the last entry to now. */
  quiet: number;
}

export interface AloneAnswer {
  key: 'alone';
  need: Need;
  by: 'project' | 'folder';
  groups: AloneGroup[];
}

export function aloneAnswer(rows: readonly EntryRow[], clock: LocalClock, now: string): AloneAnswer {
  const by = rows.some((r) => r.project !== null) ? 'project' : 'folder';
  const groups = new Map<string, { count: number; last: number }>();
  for (const { row, t } of timed(rows)) {
    const name = by === 'project' ? row.project : row.folder;
    if (name === null) continue;
    const g = groups.get(name);
    if (g) {
      g.count += 1;
      g.last = Math.max(g.last, t);
    } else groups.set(name, { count: 1, last: t });
  }
  // Quiet days are local calendar days: an entry last night counts as one day ago this morning, not none.
  const today = clock.dayNumber(Date.parse(now));
  const list = [...groups.entries()]
    .map(([name, g]) => ({ name, count: g.count, last: new Date(g.last).toISOString(), quiet: Math.max(0, today - clock.dayNumber(g.last)) }))
    .sort((a, b) => b.quiet - a.quiet || b.count - a.count || a.name.localeCompare(b.name));
  return { key: 'alone', need: { have: groups.size, ...NEEDS.alone }, by, groups: list.slice(0, MAX_ALONE) };
}

// 7. Who did the talking? The person's entries against everyone else's, by month.

export interface WhoseAnswer {
  key: 'whose';
  need: Need;
  months: string[];
  mine: number[];
  theirs: number[];
  /** The person's share of the entries in the last 365 days, 0 to 1, or null with none. */
  share: number | null;
}

export function whoseAnswer(rows: readonly EntryRow[], clock: LocalClock, now: string): WhoseAnswer {
  const all = timed(rows);
  const monthOf = (t: number) => clock.day(t).slice(0, 7);
  let first: string | null = null;
  for (const { t } of all) if (!first || monthOf(t) < first) first = monthOf(t);
  const at = Date.parse(now);
  const months = lastMonths(first, monthOf(at), MONTHS_SHOWN);
  const index = new Map(months.map((m, i) => [m, i]));
  const mine = new Array<number>(months.length).fill(0);
  const theirs = new Array<number>(months.length).fill(0);
  let yearMine = 0;
  let yearAll = 0;
  for (const { row, t } of all) {
    const mi = index.get(monthOf(t));
    const yours = row.speaker === 'you';
    if (mi !== undefined) (yours ? mine : theirs)[mi]! += 1;
    if (t <= at && t > at - 365 * DAY) {
      yearAll += 1;
      if (yours) yearMine += 1;
    }
  }
  return { key: 'whose', need: { have: all.length, ...NEEDS.whose }, months, mine, theirs, share: yearAll ? yearMine / yearAll : null };
}

export type QuestionAnswer = ClockAnswer | DaysAnswer | StreamAnswer | ComebackAnswer | LifespanAnswer | AloneAnswer | WhoseAnswer;

export interface QuestionOptions {
  now: string;
  /** An IANA time zone; the server's own when absent. */
  zone?: string;
  /** For 'rose', which property the bands follow; for 'back', 'thread' or 'project'. */
  by?: string | null;
}

/** Answers one question about the record. Throws a RangeError for a time zone the runtime doesn't know. */
export function answerQuestion(key: QuestionKey, rows: readonly ThreadRow[], options: QuestionOptions): QuestionAnswer {
  const clock = new LocalClock(options.zone || serverZone());
  const { now, by } = options;
  switch (key) {
    case 'when':
      return clockAnswer(rows, clock);
    case 'days':
      return daysAnswer(rows, clock, now);
    case 'rose':
      return streamAnswer(rows, clock, now, streamBy(by));
    case 'back':
      return comebackAnswer(rows, clock, by === 'project' ? 'project' : 'thread');
    case 'lifespan':
      return lifespanAnswer(rows);
    case 'alone':
      return aloneAnswer(rows, clock, now);
    case 'whose':
      return whoseAnswer(rows, clock, now);
  }
}

// The entries behind one mark, so a click on a chart can list them and light them in the brain.

function streamBy(by: string | null | undefined): StreamBy {
  return (STREAM_BY as readonly string[]).includes(by ?? '') ? (by as StreamBy) : 'source';
}

/** A two-part mark, `left|right`, split at the first bar. */
function pair(mark: string): [string, string] | null {
  const at = mark.indexOf('|');
  return at > 0 ? [mark.slice(0, at), mark.slice(at + 1)] : null;
}

const MONTH = /^\d{4}-\d{2}$/;

/** Which rows a mark covers, or null for a mark the question doesn't draw. It counts exactly as the answer does. */
function markTest(key: QuestionKey, mark: string, rows: readonly ThreadRow[], clock: LocalClock, options: QuestionOptions): ((row: ThreadRow, t: number) => boolean) | null {
  const monthOf = (t: number) => clock.day(t).slice(0, 7);
  switch (key) {
    case 'when': {
      const m = /^d([0-6])h(\d{1,2})$/.exec(mark);
      if (!m || Number(m[2]) > 23) return null;
      const day = Number(m[1]);
      const hour = Number(m[2]);
      return (row, t) => {
        if (row.speaker !== 'you') return false;
        const d = clock.local(t);
        return (d.getUTCDay() + 6) % 7 === day && d.getUTCHours() === hour;
      };
    }
    case 'days':
      return /^\d{4}-\d{2}-\d{2}$/.test(mark) ? (_row, t) => clock.day(t) === mark : null;
    case 'rose': {
      const p = pair(mark);
      if (!p || !MONTH.test(p[0])) return null;
      const [month, band] = p;
      const by = streamBy(options.by);
      const keys = new Set(streamAnswer(rows, clock, options.now, by).series.map((s) => s.key));
      if (!keys.has(band)) return null;
      return (row, t) => {
        if (monthOf(t) !== month) return false;
        const v = streamValue(row, by);
        // The Other band holds a value called Other, and everything folded into it.
        return band === OTHER_KEY ? v === OTHER_KEY || !keys.has(v) : v === band;
      };
    }
    case 'back':
      if (options.by === 'project') return (row) => row.project === mark;
      return /^\d+$/.test(mark) ? (row) => row.threadId === Number(mark) : null;
    case 'lifespan':
      return /^\d+$/.test(mark) ? (row) => row.threadId === Number(mark) : null;
    case 'alone': {
      const by = rows.some((r) => r.project !== null) ? 'project' : 'folder';
      return (row) => (by === 'project' ? row.project : row.folder) === mark;
    }
    case 'whose': {
      const p = pair(mark);
      if (!p || !MONTH.test(p[0]) || (p[1] !== 'you' && p[1] !== 'others')) return null;
      const [month, who] = p;
      return (row, t) => monthOf(t) === month && (row.speaker === 'you') === (who === 'you');
    }
  }
}

/**
 * The entries behind one mark of a question's chart, newest first, or null for a mark the question doesn't draw.
 *
 * Marks, with days and months local to the zone: when `d<weekday>h<hour>` (Monday = 0; the person's own entries); days
 * `YYYY-MM-DD`; rose `YYYY-MM|<band>` (the band as the answer names it, Other included); back a thread id, or a
 * project's name with by=project; lifespan a thread id; alone a project's name, or a folder's when no entry has a
 * project; whose `YYYY-MM|you` or `YYYY-MM|others`. Throws a RangeError for a time zone the runtime doesn't know.
 */
export function questionEntries(key: QuestionKey, mark: string, rows: readonly ThreadRow[], options: QuestionOptions): ThreadRow[] | null {
  const clock = new LocalClock(options.zone || serverZone());
  const test = markTest(key, mark, rows, clock, options);
  if (!test) return null;
  return timed(rows)
    .filter(({ row, t }) => test(row, t))
    .sort((a, b) => b.t - a.t)
    .map(({ row }) => row);
}
