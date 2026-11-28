// Project cards: the sparkline's maths, each field's words and the Compare choice. Pure, so the tests can run it
// without a page; ProjectCards.tsx draws it.

import { engineLabel } from '../../src/format.ts';
import type { Project, ProjectRun, ProjectSource } from '../../src/server/projects.ts';
import { fmtDate, fmtMonth, fmtNum, modelName, plural } from './format.ts';

export type { Project, ProjectRun, ProjectSource, Projects } from '../../src/server/projects.ts';

/** How many cards Compare sets side by side: at least two, at most four. */
export const COMPARE_MIN = 2;
export const COMPARE_MAX = 4;

/** The card's fields, in the order the server sends them and every card shows them. */
export const FIELD_NAMES = ['Entries', 'First and last', 'By month', 'Sources', 'Open ends', 'Made by'] as const;

const round = (v: number) => Math.round(v * 100) / 100;

/**
 * The sparkline's points in a `width` × `height` box, `pad` in from each edge. Heights are scaled to `max` (the
 * largest count, unless a shared scale is passed, as Compare does), so 0 sits on the bottom edge and `max` on the top.
 * With nothing above 0, every point lies on the bottom edge.
 */
export function sparkPoints(counts: readonly number[], width: number, height: number, max = Math.max(0, ...counts), pad = 2): [number, number][] {
  const n = counts.length;
  if (!n) return [];
  const step = n > 1 ? (width - 2 * pad) / (n - 1) : 0;
  const span = height - 2 * pad;
  return counts.map((c, i) => {
    const x = n > 1 ? pad + i * step : width / 2;
    const y = max > 0 ? pad + (1 - Math.min(c, max) / max) * span : height - pad;
    return [round(x), round(y)];
  });
}

/** The sparkline as an SVG path: a line through each month. One month is drawn as a level line across the box. */
export function sparkPath(counts: readonly number[], width: number, height: number, max?: number, pad = 2): string {
  const pts = sparkPoints(counts, width, height, max, pad);
  if (!pts.length) return '';
  if (pts.length === 1) return `M${round(pad)} ${pts[0]![1]}L${round(width - pad)} ${pts[0]![1]}`;
  return pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');
}

/** The area under the sparkline, closed along the bottom edge, for a wash beneath the line. */
export function sparkArea(counts: readonly number[], width: number, height: number, max?: number, pad = 2): string {
  const line = sparkPath(counts, width, height, max, pad);
  if (!line) return '';
  const pts = sparkPoints(counts, width, height, max, pad);
  const left = pts.length === 1 ? round(pad) : pts[0]![0];
  const right = pts.length === 1 ? round(width - pad) : pts.at(-1)![0];
  const floor = round(height - pad);
  return `${line}L${right} ${floor}L${left} ${floor}Z`;
}

/** The largest monthly count among the cards, so cards side by side share one scale. */
export function sharedMax(cards: readonly Pick<Project, 'months'>[]): number {
  return Math.max(0, ...cards.flatMap((c) => c.months));
}

/** What the sparkline shows, in words, for a screen reader: the months it covers, its busiest month and this one. */
export function sparkText(months: readonly string[], counts: readonly number[]): string {
  if (!months.length) return 'No months to show.';
  const span = `${fmtMonth(months[0]!)} to ${fmtMonth(months.at(-1)!)}`;
  const top = counts.reduce((best, c, i) => (c > counts[best]! ? i : best), 0);
  if (!counts[top]) return `No entries from ${span}.`;
  return `Entries by month from ${span}. The most, ${fmtNum(counts[top]!)}, in ${fmtMonth(months[top]!)}. This month, ${fmtNum(counts.at(-1) ?? 0)}.`;
}

export function entriesText(n: number): string {
  return n ? plural(n, 'entry', 'entries') : 'No entries yet';
}

/** "3 Mar 2025 to 18 Nov 2026", or the one day when both are the same. */
export function spanText(first: string | null, last: string | null): string {
  if (!first || !last) return 'No dates yet';
  return first === last ? `On ${fmtDate(first)}` : `${fmtDate(first)} to ${fmtDate(last)}`;
}

/** "Notes (8), Claude (3) and ChatGPT (1)". */
export function sourcesText(sources: readonly ProjectSource[]): string {
  if (!sources.length) return 'None yet';
  const parts = sources.map((s) => `${s.label} (${fmtNum(s.entries)})`);
  return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

export function openEndsText(n: number): string {
  return n ? plural(n, 'open end', 'open ends') : 'None';
}

/** "No-AI in run 7 on 20 Nov 2026"; a hub a correction of yours made reads "Your correction in run 12 on …". */
export function runText(run: ProjectRun | null): string {
  if (!run) return 'Not known';
  const who = run.engine === 'you' ? 'Your correction' : engineLabel(run.engine, run.model && modelName(run.model));
  const when = run.finishedAt ? ` on ${fmtDate(run.finishedAt)}` : ', still running';
  return `${who.charAt(0).toUpperCase()}${who.slice(1)} in run ${run.id}${when}`;
}

/** Each field's words in the order of FIELD_NAMES, with the sparkline's description standing for the chart. */
export function cardText(p: Project, months: readonly string[]): string[] {
  return [entriesText(p.entries), spanText(p.first, p.last), sparkText(months, p.months), sourcesText(p.sources), openEndsText(p.openEnds), runText(p.run)];
}

/** Adds a card to the ones chosen for Compare, or takes it out. A fifth is refused: the choice comes back as it was. */
export function toggleChoice(chosen: readonly number[], id: number, max = COMPARE_MAX): number[] {
  if (chosen.includes(id)) return chosen.filter((c) => c !== id);
  return chosen.length >= max ? [...chosen] : [...chosen, id];
}

/** The chosen cards that still exist, in the order they were chosen. */
export function keepChoice(chosen: readonly number[], ids: readonly number[]): number[] {
  const live = new Set(ids);
  return chosen.filter((c) => live.has(c));
}

/** The line beside the Compare switch. */
export function compareNote(chosen: number, total: number): string {
  if (total < COMPARE_MIN) return 'Compare needs two projects or more.';
  if (chosen === 0) return 'Choose two to four projects to set side by side.';
  if (chosen < COMPARE_MIN) return 'Choose one more to set them side by side.';
  if (chosen >= COMPARE_MAX) return 'Four side by side, the most there is room for. Take one out to choose another.';
  return `${fmtNum(chosen)} side by side.`;
}
