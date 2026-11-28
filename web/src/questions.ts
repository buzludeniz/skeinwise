// The Questions tab's words and shapes. Each question has its text and a line on what it answers; each answer from the
// server (src/server/questions.ts) gets a one-line answer in plain words and a figure: keyed boxes, labels and rules
// laid out for a width. Everything here is pure, so the tests can read it, and the boxes keep their keys from one
// drawing to the next, so a chart can move between answers instead of jumping.

import { niceMax, sparseLabels } from './chart.ts';
import { COMEBACK_DAYS } from '../../src/server/questions.ts';
import { QUESTION_BUILTINS } from '../../src/viewspec/builtins.ts';
import { fmtDate, fmtMonth, fmtNum, plural, speakerName } from './format.ts';
import type { AloneAnswer, ClockAnswer, ComebackAnswer, DaysAnswer, LifespanAnswer, Need, QuestionAnswer, QuestionKey, StreamAnswer, WhoseAnswer } from './types.ts';

/** The questions the tab lists, in order. Their names, titles and words are built-in views (src/viewspec/builtins.ts). */
export const QUESTION_ORDER: readonly QuestionKey[] = QUESTION_BUILTINS.map((q) => q.question);

const ANSWERS: Record<QuestionKey, string> = {
  when: 'The weekdays and hours your own entries land on, in your time zone.',
  days: 'Every day of the last year, shaded by how much came in.',
  rose: 'Month by month, how each source, project, folder or speaker grew or faded.',
  back: 'Threads or projects that went quiet for a month or more, then picked up again.',
  lifespan: 'How long each thread stayed alive, from its first entry to its last.',
  alone: 'Projects or folders, by how long they have gone without a new entry.',
  whose: 'Your own words against everyone else’s, month by month.',
};

export const QUESTIONS = Object.fromEntries(QUESTION_BUILTINS.map((q) => [q.question, { title: q.title, answers: ANSWERS[q.question] }])) as Record<
  QuestionKey,
  { title: string; answers: string }
>;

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
      if (!a.through) return 'Rises and falls need six finished months of entries to compare.';
      const name = (k: string) => (a.by === 'speaker' ? speakerName(k) : k);
      const parts: string[] = [];
      if (a.rose) parts.push(`${name(a.rose.key)} rose most (from ${fmtNum(a.rose.before)} to ${fmtNum(a.rose.after)} entries)`);
      if (a.fell) parts.push(`${name(a.fell.key)} fell most (from ${fmtNum(a.fell.before)} to ${fmtNum(a.fell.after)})`);
      const span = `In the three months to the end of ${fmtMonth(a.through)}`;
      if (!parts.length) return `${span}, nothing rose or fell against the three before.`;
      return `${span}, ${parts.join(' and ')}, against the three before.`;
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
  /** Drawn as an arc over the box, rising from its bottom corners to its top, rather than as the box itself. */
  arc?: boolean;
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

/** A line with nothing behind it, in series colour `series`: a curve, or the area under one. */
export interface Path {
  key: string;
  d: string;
  kind: 'curve' | 'area';
  series: number;
}

export interface Figure {
  height: number;
  boxes: Box[];
  labels: Label[];
  rules: Rule[];
  paths?: Path[];
  /** What the figure shows, for people who can't see it. */
  summary: string;
  /** Series names, in colour order, for the legend; empty for shaded figures. */
  legend: string[];
  /** 'rows' when the boxes are a list read from the top down, so the arrows step through it in order. */
  nav?: 'rows';
}

const dayStart = (s: string) => Date.parse(`${s.slice(0, 10)}T00:00:00Z`);

/** Up to `room` dates spread evenly from `t0` to `t1` along the bottom, as months over a long span and days over a short one. */
function timeLabels(t0: number, t1: number, x: (t: number) => number, y: number, room: number): Label[] {
  const n = Math.max(2, Math.min(room, 8));
  const long = t1 - t0 > 120 * DAY;
  const out: Label[] = [];
  for (let i = 0; i < n; i++) {
    const t = t0 + ((t1 - t0) * i) / (n - 1);
    const text = long ? fmtMonth(t) : fmtDate(t);
    if (out.at(-1)?.text === text) continue;
    out.push({ key: `t${i}`, x: x(t), y, text, anchor: i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle' });
  }
  return out;
}

/** A name cut to `chars` characters, with an ellipsis when it was longer. */
function cut(name: string, chars: number): string {
  return name.length > chars ? `${name.slice(0, Math.max(1, chars - 1))}…` : name;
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

/** A band's name as the person reads it: their own entries under their own name. */
export function bandName(a: StreamAnswer, key: string): string {
  return a.by === 'speaker' ? speakerName(key) : key;
}

/** What rose and fell? A column a month, its bands stacked about the middle line, so the months read as one stream. */
export function streamLayout(a: StreamAnswer, width: number): Figure {
  const H = 260;
  const pad = { l: 4, r: 4, t: 8, b: 26 };
  const n = a.months.length;
  const pw = width - pad.l - pad.r;
  const band = pw / Math.max(1, n);
  const bw = Math.max(2, band * 0.82);
  const tall = H - pad.t - pad.b;
  const mid = pad.t + tall / 2;
  const totals = a.months.map((_, i) => a.series.reduce((sum, s) => sum + (s.counts[i] ?? 0), 0));
  const scale = tall / Math.max(1, ...totals);
  const boxes: Box[] = [];
  a.months.forEach((m, i) => {
    const x = pad.l + i * band + (band - bw) / 2;
    let y = mid - (totals[i]! * scale) / 2;
    const month = fmtMonth(m);
    a.series.forEach((s, j) => {
      const v = s.counts[i] ?? 0;
      const h = v * scale;
      const name = `${month}, ${bandName(a, s.key)}`;
      // A hairline between bands; a band with entries keeps at least two pixels, so it can be seen and clicked.
      boxes.push({ key: `${m}|${s.key}`, x, y, w: bw, h: v ? Math.max(2, h - 1) : 0, mark: v ? `${m}|${s.key}` : null, series: j, name, label: `${name}: ${v ? plural(v, 'entry', 'entries') : 'none'}` });
      y += h;
    });
  });
  const labels: Label[] = [];
  for (const i of sparseLabels(n, Math.floor(pw / 70))) labels.push({ key: `m${a.months[i]}`, x: pad.l + i * band + band / 2, y: H - 6, text: fmtMonth(a.months[i]!), anchor: 'middle' });
  return { height: H, boxes, labels, rules: [], summary: `Entries each month, by ${a.by}`, legend: a.series.map((s) => bandName(a, s.key)) };
}

/**
 * What came back? Each comeback is an arc over its quiet, from the last entry before it to the day it came back, along
 * the record's whole span; the longer the quiet, the higher the arc. Oldest first, so the newest draw on top.
 */
export function comebackLayout(a: ComebackAnswer, width: number): Figure {
  const H = 240;
  const pad = { l: 8, r: 8, t: 10, b: 26 };
  const base = H - pad.b;
  const arcs = [...a.arcs].sort((p, q) => p.left.localeCompare(q.left) || p.back.localeCompare(q.back));
  const t0 = a.first ? dayStart(a.first) : arcs.length ? Math.min(...arcs.map((c) => dayStart(c.left))) : 0;
  const t1 = Math.max(t0 + DAY, a.last ? dayStart(a.last) : 0, ...arcs.map((c) => dayStart(c.back)));
  const pw = width - pad.l - pad.r;
  const x = (t: number) => pad.l + ((t - t0) / (t1 - t0)) * pw;
  const longest = Math.max(COMEBACK_DAYS, ...arcs.map((c) => c.days));
  const boxes: Box[] = arcs.map((c) => {
    const x1 = x(dayStart(c.left));
    const h = Math.max(6, (c.days / longest) * (base - pad.t));
    return {
      key: `${c.id}|${c.left}`,
      x: x1,
      y: base - h,
      w: Math.max(2, x(dayStart(c.back)) - x1),
      h,
      mark: c.id,
      series: 0,
      arc: true,
      name: c.title,
      label: `${c.title}: came back on ${fmtDate(c.back)} after ${plural(c.days, 'day')} of quiet`,
    };
  });
  const what = a.by === 'thread' ? 'Threads' : 'Projects';
  const shown = a.count > arcs.length ? `, the newest ${fmtNum(arcs.length)} of ${fmtNum(a.count)}` : '';
  return {
    height: H,
    boxes,
    labels: timeLabels(t0, t1, x, H - 6, Math.floor(pw / 90)),
    rules: [{ key: 'base', x1: pad.l, y1: base, x2: width - pad.r, y2: base }],
    summary: `${what} that came back after ${COMEBACK_DAYS} days or more of quiet${shown}`,
    legend: [],
  };
}

/** A span of days, short, for an axis: "3d", "2w", "6m", "1y". */
function shortSpan(days: number): string {
  if (days < 7) return `${days}d`;
  if (days < 30) return `${Math.round(days / 7)}w`;
  if (days < 365) return `${Math.round(days / 30)}m`;
  return `${Math.round(days / 365)}y`;
}

/**
 * How long do ideas live? A line per thread from its first entry to its last, the oldest at the top; below, a curve of
 * the share of all threads that lived at least each span.
 */
export function lifespanLayout(a: LifespanAnswer, width: number): Figure {
  const pad = { l: 44, r: 8 };
  const pw = width - pad.l - pad.r;
  const n = a.lines.length;
  const row = Math.max(5, Math.min(10, 300 / Math.max(1, n)));
  const thick = Math.max(3, row * 0.6);
  const t0 = n ? Math.min(...a.lines.map((l) => Date.parse(l.first))) : 0;
  const t1 = Math.max(t0 + DAY, ...a.lines.map((l) => Date.parse(l.last)));
  const x = (t: number) => pad.l + ((t - t0) / (t1 - t0)) * pw;
  const boxes: Box[] = a.lines.map((l, i) => {
    const x1 = x(Date.parse(l.first));
    const alive = l.life < 1 ? 'all in one day' : `alive ${span(l.life)}`;
    return {
      key: String(l.id),
      x: x1,
      y: i * row + (row - thick) / 2,
      w: Math.max(thick, x(Date.parse(l.last)) - x1),
      h: thick,
      mark: String(l.id),
      series: 0,
      name: l.title,
      label: `${l.title}: ${alive}, ${plural(l.count, 'entry', 'entries')}, ${fmtDate(l.first)} to ${fmtDate(l.last)}`,
    };
  });
  const labels = timeLabels(t0, t1, x, n * row + 14, Math.floor(pw / 90));
  // The survival curve, under the lines.
  const top = n * row + 50;
  const tall = 110;
  const floor = top + tall;
  const step = pw / (a.survival.length - 1);
  const points = a.survival.map((s, i) => ({ ...s, x: pad.l + i * step, y: floor - s.share * tall }));
  const curve = points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  for (const p of points)
    boxes.push({ key: `s${p.days}`, x: p.x - 3, y: p.y - 3, w: 6, h: 6, mark: null, series: 0, name: shortSpan(p.days), label: `${pct(p.share)} lived ${p.days ? `at least ${plural(p.days, 'day')}` : 'at all'}` });
  labels.push({ key: 'caption', x: pad.l, y: top - 14, text: 'Share of threads still going after…', anchor: 'start' });
  for (const [share, key] of [[1, 'y100'], [0.5, 'y50'], [0, 'y0']] as const) labels.push({ key, x: pad.l - 8, y: floor - share * tall + 4, text: pct(share), anchor: 'end' });
  const every = step < 30 ? 2 : 1;
  points.forEach((p, i) => {
    if (i % every === 0 || i === points.length - 1) labels.push({ key: `x${p.days}`, x: p.x, y: floor + 16, text: shortSpan(p.days), anchor: 'middle' });
  });
  const rules: Rule[] = [0, 0.5, 1].map((share) => ({ key: `g${share}`, x1: pad.l, y1: floor - share * tall, x2: width - pad.r, y2: floor - share * tall }));
  const last = points.at(-1)!;
  return {
    height: floor + 24,
    boxes,
    labels,
    rules,
    paths: [
      { key: 'area', d: `${curve} L${last.x.toFixed(1)} ${floor} L${pad.l} ${floor} Z`, kind: 'area', series: 0 },
      { key: 'curve', d: curve, kind: 'curve', series: 0 },
    ],
    summary: `How long each of ${plural(n, 'thread')} stayed alive, and the share of all ${fmtNum(a.threads)} that lived at least each span`,
    legend: [],
    nav: 'rows',
  };
}

/** What have I left alone? A bar per project or folder, from its last entry to today, the longest quiet at the top. */
export function aloneLayout(a: AloneAnswer, width: number): Figure {
  const gutter = Math.round(Math.min(180, Math.max(90, width * 0.3)));
  const right = 76;
  const head = 20;
  const row = 28;
  const bar = 16;
  const now = width - right;
  const pw = now - gutter;
  const longest = Math.max(1, ...a.groups.map((g) => g.quiet));
  const boxes: Box[] = [];
  const labels: Label[] = [{ key: 'today', x: now, y: 12, text: 'Today', anchor: 'middle' }];
  a.groups.forEach((g, i) => {
    const w = Math.max(3, (g.quiet / longest) * pw);
    const y = head + i * row;
    const quiet = g.quiet < 1 ? 'a new entry today' : `no new entry for ${plural(g.quiet, 'day')}, since ${fmtDate(g.last)}`;
    boxes.push({ key: g.name, x: now - w, y: y + (row - bar) / 2, w, h: bar, mark: g.name, series: 0, name: g.name, label: `${g.name}: ${quiet}` });
    labels.push({ key: `n${i}`, x: gutter - 10, y: y + row / 2 + 4, text: cut(g.name, Math.floor((gutter - 14) / 6.5)), anchor: 'end' });
    labels.push({ key: `d${i}`, x: now + 8, y: y + row / 2 + 4, text: plural(g.quiet, 'day'), anchor: 'start' });
  });
  const height = head + a.groups.length * row + 4;
  return {
    height,
    boxes,
    labels,
    rules: [{ key: 'now', x1: now, y1: head - 4, x2: now, y2: height }],
    summary: `${a.by === 'project' ? 'Projects' : 'Folders'} by how long since their last entry`,
    legend: [],
    nav: 'rows',
  };
}

/** The figure for an answer. */
export function figureFor(a: QuestionAnswer, width: number): Figure {
  switch (a.key) {
    case 'when':
      return clockLayout(a, width);
    case 'days':
      return daysLayout(a, width);
    case 'rose':
      return streamLayout(a, width);
    case 'back':
      return comebackLayout(a, width);
    case 'lifespan':
      return lifespanLayout(a, width);
    case 'alone':
      return aloneLayout(a, width);
    case 'whose':
      return whoseLayout(a, width);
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
 * Where an arrow key goes from box `from`: in a list, to the box with entries before or after it; otherwise to the
 * nearest one that way on the figure. `from` itself when there is none.
 */
export function stepMark(fig: Pick<Figure, 'boxes' | 'nav'>, from: number, dir: Direction): number {
  if (fig.nav !== 'rows') return nearest(fig.boxes, from, dir);
  const by = dir === 'left' || dir === 'up' ? -1 : 1;
  for (let i = from + by; i >= 0 && i < fig.boxes.length; i += by) if (fig.boxes[i]!.mark !== null) return i;
  return from;
}

/**
 * The nearest box with entries in a direction from box `from`, preferring one in line with it; `from` itself when
 * there is none that way. Boxes drawn on the same spot (two comebacks over the same days) come next in list order:
 * right and down step forward through them, left and up back.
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
    let s: number;
    if (Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5) {
      if (dir === 'right' || dir === 'down' ? i < from : i > from) return;
      s = Math.abs(i - from) * 1e-6; // nearer than any box apart
    } else {
      const along = dir === 'right' ? dx : dir === 'left' ? -dx : dir === 'down' ? dy : -dy;
      if (along <= 0.5) return;
      s = along + 2 * (dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx));
    }
    if (s < score) {
      score = s;
      best = i;
    }
  });
  return best;
}
