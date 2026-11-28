// Provenance you can see: whose words a thing is, and which run added it. The person's own words sit on the plain
// panel; what the organiser or an assistant added sits on the accent wash with a Lucide Sparkles mark and one line
// naming the run (Reader.tsx, Hub.tsx, styles/s1.css). The Guide's line list says who made each kind of line.
// Pure, so the unit tests can run it without a page.

import { plural } from './format.ts';
import type { Run } from './types.ts';

/** Who added something: the person, the organiser's own run, or an agent's run through the memory server. */
export type Adder = 'you' | 'organiser' | 'agent';

/** A run's engine names who added what it made: `you` for a correction, `agent` for an agent, else the organiser. */
export function adderOf(engine: string | null | undefined): Adder {
  if (engine === 'you') return 'you';
  if (engine === 'agent') return 'agent';
  return 'organiser';
}

/**
 * The band's line for something a run added: "Added by the organiser in run 41, local model qwen2.5". `engineText` is
 * the run's engine and model as `engineName` (actions.ts) words them, or null when the run itself is gone. An agent's
 * name is already in that text ("agent Claude Code"), so it stands as the one who added it. Null for the person's own
 * words, which take no band.
 */
export function addedLine(runId: number, engine: string | null | undefined, engineText: string | null): string | null {
  const by = adderOf(engine);
  if (by === 'you') return null;
  if (by === 'agent') return `Added by ${engineText ?? 'an agent'} in run ${runId}`;
  return `Added by the organiser in run ${runId}${engineText ? `, ${engineText}` : ''}`;
}

/** The hub band's line: the run's line, then how many of the person's entries the hub reads. */
export function hubLine(added: string, entries: number): string {
  return `${added}. It reads ${plural(entries, 'entry', 'entries')} of yours.`;
}

/**
 * Whether a hub's name is the person's: the newest rename of this hub that still stands, among the runs the page
 * holds, gave it the name it has now. A rename that was undone doesn't count, and a refreshed hub is a new hub with a
 * name of the organiser's. The page holds the newest 100 runs (organiserState), so a rename older than those reads as
 * the organiser's name.
 */
export function namedByYou(runs: readonly Pick<Run, 'task' | 'status' | 'detail'>[], hub: { id: number; name: string }): boolean {
  for (const run of runs) {
    if (run.task !== 'correction' || run.status !== 'done') continue;
    const d = run.detail;
    if (d?.op === 'rename-hub' && d.hub === hub.id) return d.after === hub.name;
  }
  return false;
}

// The lines between points, as the Guide lists them.

export type LineKind = 'threadLine' | 'crossLink' | 'noteLink' | 'hubSpoke' | 'timeChain' | 'labelSpark' | 'labelLeader';

/** Who makes a line: the record itself, the person, the organiser, or the view, which only draws it. */
export type LineMaker = 'record' | 'you' | 'organiser' | 'view';

/**
 * Who makes each kind of line. Thread lines come from your record and note links from you; cross links and hub spokes
 * come from the organiser. The time chain follows your record's dates, and the label lines are the view's own.
 */
export const LINE_MAKERS: Record<LineKind, LineMaker> = {
  threadLine: 'record',
  crossLink: 'organiser',
  noteLink: 'you',
  hubSpoke: 'organiser',
  timeChain: 'record',
  labelSpark: 'view',
  labelLeader: 'view',
};

/** The Guide's "Made by" words for each maker. */
export const MAKER_WORDS: Record<LineMaker, string> = {
  record: 'Your record',
  // Not the bare pronoun, which was a screen's old name (test/web/names.test.ts); the links are made in your notes.
  you: 'Your notes',
  organiser: 'The organiser',
  view: 'The view',
};

/** The one line the brain's legend gives the same makers in. */
export const LINE_MAKERS_LINE = 'Thread lines come from your record and note links from you; cross links and hub spokes come from the organiser.';

/**
 * How the brain draws each kind of line it draws between points (web/src/brain/scene.ts, its line materials): in the
 * colours of the points it joins, at this opacity on a dark theme and on a light one, times `lit` while its entries are
 * lit. test/web/provenance.test.ts reads those numbers out of scene.ts, so the two can't drift apart.
 */
export const LINE_STRENGTH: Partial<Record<LineKind, { dark: number; light: number; lit: number }>> = {
  threadLine: { dark: 0.12, light: 0.16, lit: 2.2 },
  noteLink: { dark: 0.34, light: 0.4, lit: 2.2 },
  crossLink: { dark: 0.08, light: 0.12, lit: 4 },
  hubSpoke: { dark: 0.05, light: 0.08, lit: 7 },
};

/**
 * A swatch's opacity: the line's own as the brain draws it with its entries lit. Unlit, a hub spoke is 5% and would
 * not show in a swatch at all; lit, every kind keeps its place relative to the others. Null for a kind the brain
 * doesn't draw.
 */
export function swatchOpacity(kind: LineKind, light: boolean): number | null {
  const s = LINE_STRENGTH[kind];
  if (!s) return null;
  return Math.min(1, Math.round((light ? s.light : s.dark) * s.lit * 100) / 100);
}

/** The swatch's shape in a 28 by 12 box: straight for thread lines and spokes (a spoke starts at its hub's dot), an
 * arc for note links, a slight bow for cross links, as the brain bends them. */
export const SWATCH_PATH: Partial<Record<LineKind, string>> = {
  threadLine: 'M2 6 L26 6',
  noteLink: 'M2 10 Q14 -2 26 10',
  crossLink: 'M2 8 Q14 4 26 8',
  hubSpoke: 'M7 6 L26 6',
};
