// How a hub's page changed, run by run (S5): what each version's sections gained and let go against the one before,
// in one sentence, and the lines the version slider shows. Pure, so the unit tests reach it without a page.

import type { HubVersion } from '../../src/server/hub-versions.ts';
import { fmtDate, fmtNum, plural } from './format.ts';
import type { HubItem, HubSections } from './types.ts';

export type { HubVersion };

export type SectionKey = keyof HubSections;

/** The hub panel's sections, in the order it shows them. */
export const HUB_SECTIONS: readonly (readonly [SectionKey, string])[] = [
  ['in_short', 'In short'],
  ['what_you_found', 'What you found'],
  ['open_ends', 'Open ends'],
];

/** Two points are the same point when their words match once trimmed, whatever their case. */
export function sameKey(text: string): string {
  return text.trim().toLowerCase();
}

export interface SectionChange {
  /** Points the later version has and the earlier one didn't. */
  gained: HubItem[];
  /** Points the earlier version had and the later one doesn't. */
  lost: HubItem[];
}

export type HubDiff = Record<SectionKey, SectionChange>;

/** The points of `from` whose words `against` lacks, each once. */
function missing(from: readonly HubItem[], against: readonly HubItem[]): HubItem[] {
  const there = new Set(against.map((p) => sameKey(p.text)));
  const met = new Set<string>();
  return from.filter((p) => {
    const key = sameKey(p.text);
    if (there.has(key) || met.has(key)) return false;
    met.add(key);
    return true;
  });
}

/** Section by section, which points `after` gained over `before` and which it let go. */
export function diffSections(before: HubSections, after: HubSections): HubDiff {
  const diff = {} as HubDiff;
  for (const [key] of HUB_SECTIONS) diff[key] = { gained: missing(after[key], before[key]), lost: missing(before[key], after[key]) };
  return diff;
}

/** How many points a change gained and let go, across the sections. */
export function totals(diff: HubDiff): { gained: number; lost: number } {
  let gained = 0;
  let lost = 0;
  for (const [key] of HUB_SECTIONS) {
    gained += diff[key].gained.length;
    lost += diff[key].lost.length;
  }
  return { gained, lost };
}

/**
 * The change in one sentence: "Run 41 added 3 points and let 1 go." Without a diff, the version is the first one, and
 * the sentence says which run wrote it.
 */
export function changeSentence(runId: number, diff: HubDiff | null): string {
  if (!diff) return `Run ${runId} wrote the first version.`;
  const { gained, lost } = totals(diff);
  if (gained && lost) return `Run ${runId} added ${plural(gained, 'point')} and let ${fmtNum(lost)} go.`;
  if (gained) return `Run ${runId} added ${plural(gained, 'point')}.`;
  if (lost) return `Run ${runId} let ${plural(lost, 'point')} go.`;
  return 'Nothing changed in the sections.';
}

/** What version `index` changed against the version before it (index counts from 0, oldest first). */
export function versionSentence(versions: readonly HubVersion[], index: number): string {
  const v = versions[index]!;
  return changeSentence(v.runId, index > 0 ? diffSections(versions[index - 1]!.sections, v.sections) : null);
}

/** The slider's visible line: "Version 2 of 4 · run 38 · 12 Nov 2026". */
export function versionLine(versions: readonly HubVersion[], index: number): string {
  return versionParts(versions, index).join(' · ');
}

/** The same line for a screen reader's reading of the slider's value. */
export function versionText(versions: readonly HubVersion[], index: number): string {
  return versionParts(versions, index).join(', ');
}

function versionParts(versions: readonly HubVersion[], index: number): string[] {
  const v = versions[index]!;
  const date = v.finishedAt ? fmtDate(v.finishedAt) : '';
  return [`Version ${index + 1} of ${versions.length}`, `run ${v.runId}`, ...(date ? [date] : [])];
}

/** A point of an earlier version, with the run that let it go when the next version doesn't have it. */
export interface EarlierPoint {
  item: HubItem;
  lostIn: number | null;
}

/** Version `index`'s points, section by section, each marked with the run of the next version if that one let it go. */
export function earlierPoints(versions: readonly HubVersion[], index: number): Record<SectionKey, EarlierPoint[]> {
  const v = versions[index]!;
  const next = versions[index + 1];
  const out = {} as Record<SectionKey, EarlierPoint[]>;
  for (const [key] of HUB_SECTIONS) {
    const kept = new Set(next ? next.sections[key].map((p) => sameKey(p.text)) : []);
    out[key] = v.sections[key].map((item) => ({ item, lostIn: next && !kept.has(sameKey(item.text)) ? next.runId : null }));
  }
  return out;
}

/** The short label on a point the next run let go. */
export function lostLabel(runId: number): string {
  return `Let go in run ${runId}`;
}

/** The band's line on an earlier version: its run's line, then how many entries it read then. */
export function earlierBandLine(added: string, entries: number): string {
  return `${added}. It read ${plural(entries, 'entry', 'entries')} of yours then.`;
}

/** The line above an earlier version: which one it is, and that it can't be changed. */
export function earlierNote(version: HubVersion, currentName: string): string {
  const called = version.name.trim() && version.name !== currentName ? `, then called “${version.name}”` : '';
  const when = version.finishedAt ? `, from ${fmtDate(version.finishedAt)}` : '';
  return `An earlier version of this hub${called}${when}. It is read only.`;
}
