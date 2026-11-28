// The Questions tab's words and shapes. Each question has its text and a line on what it answers; each answer from the
// server (src/server/questions.ts) gets a one-line answer in plain words and a figure: keyed boxes, labels and rules
// laid out for a width. Everything here is pure, so the tests can read it, and the boxes keep their keys from one
// drawing to the next, so a chart can move between answers instead of jumping.

import { niceMax, sparseLabels } from './chart.ts';
import { COMEBACK_DAYS } from '../../src/server/questions.ts';
import { fmtDate, fmtMonth, fmtNum, plural, speakerName } from './format.ts';
import type { ClockAnswer, DaysAnswer, Need, QuestionAnswer, QuestionKey, WhoseAnswer } from './types.ts';

/** The questions the tab lists, in order. */
export const QUESTION_ORDER: readonly QuestionKey[] = ['when', 'days', 'whose'];

export const QUESTIONS: Record<QuestionKey, { title: string; answers: string }> = {
  when: { title: 'When do I write?', answers: 'The weekdays and hours your own entries land on, in your time zone.' },
  days: { title: 'Which days was I here?', answers: 'Every day of the last year, shaded by how much came in.' },
  rose: { title: 'What rose and fell?', answers: 'Month by month, how each source, project, folder or speaker grew or faded.' },
  back: { title: 'What came back?', answers: 'Threads or projects that went quiet for a month or more, then picked up again.' },
  lifespan: { title: 'How long do ideas live?', answers: 'How long each thread stayed alive, from its first entry to its last.' },
  alone: { title: 'What have I left alone?', answers: 'Projects or folders, by how long they have gone without a new entry.' },
  whose: { title: 'Who did the talking?', answers: 'Your own words against everyone else’s, month by month.' },
};

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = 86_400_000;

const pct = (share: number) => `${Math.round(share * 100)}%`;
const clockHour = (h: number) => `${String(h % 24).padStart(2, '0')}:00`;

/** A span of days in words: "3 days", "5 months". */
function span(days: number): string {
  return days < 60 ? plural(Math.round(days), 'day') : plural(Math.round(days / 30), 'month');
}

/** Whether the record holds enough to answer the question. */
export function enough(need: Need): boolean {
  return need.have >= need.want;
}

/** What a question needs and what the record has, for the too-little-data state. */
export function needLine(need: Need): string {
  return `This needs ${fmtNum(need.want)} ${need.unit}; the record has ${fmtNum(need.have)} so far.`;
}

/** The answer in one plain line. */
export function answerLine(a: QuestionAnswer): string {
  switch (a.key) {
    case 'when':
      if (a.peakDay === null || a.peakHour === null) return 'None of your own entries yet.';
      return `You write most on ${WEEKDAYS[a.peakDay]}s, and ${pct(a.peakShare)} of your entries land between ${clockHour(a.peakHour)} and ${clockHour(a.peakHour + 2)}.`;
    case 'days': {
      if (!a.active) return 'No entries in the last year.';
      const here = `You were here on ${fmtNum(a.active)} of the last 365 days.`;
      return a.longest >= 2 && a.longestEnd ? `${here} Your longest run was ${fmtNum(a.longest)} days in a row, ending ${fmtDate(a.longestEnd)}.` : `${here} No two days in a row yet.`;
    }
    case 'rose': {
      if (a.months.length < 6) return 'Rises and falls need six months of entries to compare.';
      const name = (k: string) => (a.by === 'speaker' ? speakerName(k) : k);
      const parts: string[] = [];
      if (a.rose) parts.push(`${name(a.rose.key)} rose most (from ${fmtNum(a.rose.before)} to ${fmtNum(a.rose.after)} entries)`);
      if (a.fell) parts.push(`${name(a.fell.key)} fell most (from ${fmtNum(a.fell.before)} to ${fmtNum(a.fell.after)})`);
      if (!parts.length) return 'Nothing rose or fell in the last three months, against the three before.';
      return `In the last three months, ${parts.join(' and ')}, against the three before.`;
    }
    case 'back': {
      const latest = a.arcs[0];
      if (!latest) return `Nothing has come back after ${COMEBACK_DAYS} days or more of quiet.`;
      const what = plural(a.groups, a.by === 'thread' ? 'thread' : 'project');
      return `${what} came back after ${COMEBACK_DAYS} days or more of quiet. The latest, “${latest.title}”, returned on ${fmtDate(latest.back)} after ${fmtNum(latest.days)} days.`;
    }
    case 'lifespan': {
      if (a.median === null) return 'No threads yet.';
      const month = a.survival.find((s) => s.days === 30)?.share ?? 0;
      const half = a.median < 1 ? 'Half your threads are over within a day' : `Half your threads stay alive for ${span(a.median)} or longer`;
      return `${half}, and ${pct(month)} last a month or more.`;
    }
    case 'alone': {
      const g = a.groups[0];
      if (!g) return a.by === 'project' ? 'No projects yet.' : 'No folders yet.';
      if (g.quiet < 1) return `Every ${a.by} had a new entry today.`;
      return `“${g.name}” has gone longest without a new entry: ${plural(g.quiet, 'day')}, since ${fmtDate(g.last)}.`;
    }
    case 'whose':
      if (a.share === null) return 'No entries in the last year.';
      return `${pct(a.share)} of the last year’s entries are your own words.`;
  }
}

// Figures.

export interface Box {
  /** Stable from one drawing to the next, so a box can move rather than jump. */
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** The mark the server lists entries for, or null for a box with nothing behind it. */
  mark: string | null;
  /** Shaded by its share of the busiest box (0 to 1), or coloured as series `series`, or else a faint empty box. */
  heat?: number;
  series?: number;
  /** What the box stands for ("Monday, 09:00 to 10:00"), and that with its count, for its tooltip and screen readers. */
  name: string;
  label: string;
}

export interface Label {
  key: string;
  x: number;
  y: number;
  text: string;
  anchor: 'start' | 'middle' | 'end';
}

export interface Rule {
  key: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface Figure {
  height: number;
  boxes: Box[];
  labels: Label[];
  rules: Rule[];
  /** What the figure shows, for people who can't see it. */
  summary: string;
  /** Series names, in colour order, for the legend; empty for shaded figures. */
  legend: string[];
}

/** When do I write? Seven rows of weekdays, 24 columns of hours, shaded by entries. */
export function clockLayout(a: ClockAnswer, width: number): Figure {
  const gutter = 40;
  const foot = 22;
  const cw = (width - gutter) / 24;
  const ch = Math.max(14, Math.min(28, cw));
  const max = Math.max(1, ...a.cells.flat());
  const boxes: Box[] = [];
  a.cells.forEach((hours, d) =>
    hours.forEach((v, h) => {
      const key = `d${d}h${h}`;
      const name = `${WEEKDAYS[d]}, ${clockHour(h)} to ${clockHour(h + 1)}`;
      boxes.push({
        key,
        x: gutter + h * cw + 1,
        y: d * ch + 1,
        w: Math.max(1, cw - 2),
        h: ch - 2,
        mark: v ? key : null,
        heat: v ? v / max : undefined,
        name,
        label: `${name}: ${v ? plural(v, 'entry', 'entries') : 'none'}`,
      });
    }),
  );
  const labels: Label[] = WEEKDAYS.map((name, d) => ({ key: `row${d}`, x: gutter - 6, y: d * ch + ch / 2 + 4, text: name.slice(0, 3), anchor: 'end' }));
  const every = cw < 20 ? 6 : 3;
  for (let h = 0; h < 24; h += every) labels.push({ key: `col${h}`, x: gutter + h * cw + cw / 2, y: 7 * ch + 15, text: clockHour(h), anchor: 'middle' });
  return { height: 7 * ch + foot, boxes, labels, rules: [], summary: 'Your own entries by weekday and hour', legend: [] };
}

/** Which days was I here? A calendar of the last year, a column per week from Monday. */
export function daysLayout(a: DaysAnswer, width: number): Figure {
  const gutter = 30;
  const head = 16;
  const weeks = Math.ceil(a.counts.length / 7);
  const cell = Math.max(6, Math.min(18, (width - gutter) / Math.max(1, weeks)));
  const start = Date.parse(`${a.start}T00:00:00Z`);
  const max = Math.max(1, ...a.counts);
  const boxes: Box[] = [];
  const labels: Label[] = [];
  let lastMonthCol = -3;
  a.counts.forEach((v, i) => {
    const day = new Date(start + i * DAY).toISOString().slice(0, 10);
    const col = Math.floor(i / 7);
    boxes.push({
      key: day,
      x: gutter + col * cell + 1,
      y: head + (i % 7) * cell + 1,
      w: Math.max(1, cell - 2),
      h: Math.max(1, cell - 2),
      mark: v ? day : null,
      heat: v ? v / max : undefined,
      name: fmtDate(day),
      label: `${fmtDate(day)}: ${v ? plural(v, 'entry', 'entries') : 'no entries'}`,
    });
    if (day.endsWith('-01') && col - lastMonthCol >= 3) {
      labels.push({ key: `m${day}`, x: gutter + col * cell, y: 11, text: SHORT_MONTHS[Number(day.slice(5, 7)) - 1]!, anchor: 'start' });
      lastMonthCol = col;
    }
  });
  for (const d of [0, 2, 4]) labels.push({ key: `row${d}`, x: gutter - 5, y: head + d * cell + cell / 2 + 4, text: WEEKDAYS[d]!.slice(0, 3), anchor: 'end' });
  return { height: head + 7 * cell, boxes, labels, rules: [], summary: 'Entries on each day of the last year', legend: [] };
}

/** Who did the talking? Your entries rise above the line, everyone else's hang below it, a pair of bars a month. */
export function whoseLayout(a: WhoseAnswer, width: number): Figure {
  const H = 240;
  const pad = { l: 52, r: 8, t: 12, b: 26 };
  const n = a.months.length;
  const half = (H - pad.t - pad.b) / 2;
  const y0 = pad.t + half;
  const pw = width - pad.l - pad.r;
  const band = pw / Math.max(1, n);
  const bw = Math.max(2, band * 0.64);
  const max = niceMax(Math.max(1, ...a.mine, ...a.theirs));
  const boxes: Box[] = [];
  a.months.forEach((m, i) => {
    const x = pad.l + i * band + (band - bw) / 2;
    const mine = a.mine[i]!;
    const theirs = a.theirs[i]!;
    const hm = (mine / max) * half;
    const ht = (theirs / max) * half;
    const month = fmtMonth(m);
    boxes.push({ key: `${m}|you`, x, y: y0 - hm, w: bw, h: hm, mark: mine ? `${m}|you` : null, series: 0, name: `${month}, your own`, label: `${month}: ${plural(mine, 'entry', 'entries')} of yours` });
    boxes.push({ key: `${m}|others`, x, y: y0, w: bw, h: ht, mark: theirs ? `${m}|others` : null, series: 1, name: `${month}, by others`, label: `${month}: ${plural(theirs, 'entry', 'entries')} by others` });
  });
  const labels: Label[] = [
    { key: 'you', x: pad.l - 8, y: y0 - half / 2 + 4, text: speakerName('you'), anchor: 'end' },
    { key: 'others', x: pad.l - 8, y: y0 + half / 2 + 4, text: 'Others', anchor: 'end' },
    { key: 'top', x: pad.l - 8, y: pad.t + 4, text: fmtNum(max), anchor: 'end' },
    { key: 'bottom', x: pad.l - 8, y: y0 + half + 4, text: fmtNum(max), anchor: 'end' },
  ];
  for (const i of sparseLabels(n, Math.floor(pw / 70))) labels.push({ key: `m${a.months[i]}`, x: pad.l + i * band + band / 2, y: H - 6, text: fmtMonth(a.months[i]!), anchor: 'middle' });
  const rules: Rule[] = [{ key: 'base', x1: pad.l, y1: y0, x2: width - pad.r, y2: y0 }];
  return { height: H, boxes, labels, rules, summary: 'Your entries and everyone else’s, by month', legend: [speakerName('you'), 'Others'] };
}

/** The figure for an answer, or null for a question this tab doesn't draw yet. */
export function figureFor(a: QuestionAnswer, width: number): Figure | null {
  switch (a.key) {
    case 'when':
      return clockLayout(a, width);
    case 'days':
      return daysLayout(a, width);
    case 'whose':
      return whoseLayout(a, width);
    default:
      return null;
  }
}

// Moving between marks with the keyboard.

export type Direction = 'left' | 'right' | 'up' | 'down';

/** The first and last boxes with entries behind them, or -1 with none. */
export function firstMark(boxes: readonly Box[]): number {
  return boxes.findIndex((b) => b.mark !== null);
}

export function lastMark(boxes: readonly Box[]): number {
  return boxes.findLastIndex((b) => b.mark !== null);
}

/**
 * The nearest box with entries in a direction from box `from`, preferring one in line with it; `from` itself when
 * there is none that way.
 */
export function nearest(boxes: readonly Box[], from: number, dir: Direction): number {
  const a = boxes[from];
  if (!a) return from;
  const ax = a.x + a.w / 2;
  const ay = a.y + a.h / 2;
  let best = from;
  let score = Infinity;
  boxes.forEach((b, i) => {
    if (i === from || b.mark === null) return;
    const dx = b.x + b.w / 2 - ax;
    const dy = b.y + b.h / 2 - ay;
    const along = dir === 'right' ? dx : dir === 'left' ? -dx : dir === 'down' ? dy : -dy;
    if (along <= 0.5) return;
    const s = along + 2 * (dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx));
    if (s < score) {
      score = s;
      best = i;
    }
  });
  return best;
}
