// How a hub's page changed (S5): the diff between two versions' sections (gained, lost, unchanged, and points that
// differ only in case or spaces), its one sentence, the slider's lines, the marks on an earlier version's points, and
// the version slider's words at AA in every theme.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  changeSentence,
  diffSections,
  earlierBandLine,
  earlierNote,
  earlierPoints,
  HUB_SECTIONS,
  type HubVersion,
  lostLabel,
  sameKey,
  totals,
  versionLine,
  versionSentence,
  versionText,
} from '../../web/src/hubVersions.ts';
import { contrast, THEMES, themeVars } from '../../web/src/themes.ts';
import type { HubSections } from '../../web/src/types.ts';

const p = (text: string, entryId = 1) => ({ text, entryId, date: '2026-11-01' });
const S = (s: Partial<Record<keyof HubSections, string[]>>): HubSections => ({
  in_short: (s.in_short ?? []).map((t) => p(t)),
  what_you_found: (s.what_you_found ?? []).map((t) => p(t)),
  open_ends: (s.open_ends ?? []).map((t) => p(t)),
});
const V = (runId: number, sections: HubSections, extra: Partial<HubVersion> = {}): HubVersion => ({
  hubId: runId * 10,
  name: 'Bread',
  runId,
  engine: 'none',
  model: null,
  finishedAt: '2026-11-12T08:00:00.000Z',
  sections,
  entries: 4,
  ...extra,
});
const texts = (xs: { text: string }[]) => xs.map((x) => x.text);

describe('diffSections', () => {
  it('finds what each section gained and let go, and leaves out what stayed', () => {
    const before = S({ in_short: ['Rye needs a long rise.', 'The oven runs hot.'], open_ends: ['Which flour?'] });
    const after = S({ in_short: ['The oven runs hot.', 'Salt late.'], what_you_found: ['A starter keeps a week.'], open_ends: ['Which flour?'] });
    const d = diffSections(before, after);
    expect(texts(d.in_short.gained)).toEqual(['Salt late.']);
    expect(texts(d.in_short.lost)).toEqual(['Rye needs a long rise.']);
    expect(texts(d.what_you_found.gained)).toEqual(['A starter keeps a week.']);
    expect(d.what_you_found.lost).toEqual([]);
    expect(d.open_ends).toEqual({ gained: [], lost: [] });
    expect(totals(d)).toEqual({ gained: 2, lost: 1 });
  });

  it('treats points as the same when only their case or the spaces around them differ', () => {
    expect(sameKey('  The Oven Runs HOT. ')).toBe('the oven runs hot.');
    const d = diffSections(S({ in_short: ['The oven runs hot.', 'rye needs a long rise.'] }), S({ in_short: ['  the OVEN runs hot.', 'Rye needs a long rise.  '] }));
    expect(totals(d)).toEqual({ gained: 0, lost: 0 });
  });

  it('still tells points apart that differ inside their words', () => {
    const d = diffSections(S({ in_short: ['The oven runs hot.'] }), S({ in_short: ['The oven runs  hot.'] }));
    expect(totals(d)).toEqual({ gained: 1, lost: 1 });
  });

  it('counts a point once when a version repeats it', () => {
    const d = diffSections(S({}), S({ in_short: ['Salt late.', 'salt late.', 'Salt late. '] }));
    expect(texts(d.in_short.gained)).toEqual(['Salt late.']);
  });

  it('counts a point that moved to another section as let go from one and gained in the other', () => {
    const d = diffSections(S({ open_ends: ['Which flour?'] }), S({ what_you_found: ['Which flour?'] }));
    expect(texts(d.open_ends.lost)).toEqual(['Which flour?']);
    expect(texts(d.what_you_found.gained)).toEqual(['Which flour?']);
  });

  it('gives every section the hub panel shows, in its order', () => {
    expect(HUB_SECTIONS.map(([, label]) => label)).toEqual(['In short', 'What you found', 'Open ends']);
    expect(Object.keys(diffSections(S({}), S({})))).toEqual(['in_short', 'what_you_found', 'open_ends']);
  });
});

describe('the sentence', () => {
  const change = (before: string[], after: string[]) => changeSentence(41, diffSections(S({ in_short: before }), S({ in_short: after })));

  it('says what the run added and let go', () => {
    expect(change(['a', 'b'], ['b', 'c', 'd', 'e'])).toBe('Run 41 added 3 points and let 1 go.');
    expect(change(['a', 'b', 'c'], ['d'])).toBe('Run 41 added 1 point and let 3 go.');
    expect(change(['a'], ['a', 'b'])).toBe('Run 41 added 1 point.');
    expect(change(['a', 'b'], ['a'])).toBe('Run 41 let 1 point go.');
    expect(change(['a', 'b', 'c'], [])).toBe('Run 41 let 3 points go.');
  });

  it('says nothing changed when only case and spaces did', () => {
    expect(change(['Salt late.'], [' salt LATE.'])).toBe('Nothing changed in the sections.');
    expect(change([], [])).toBe('Nothing changed in the sections.');
  });

  it('names the run that wrote the first version', () => {
    expect(changeSentence(7, null)).toBe('Run 7 wrote the first version.');
    const versions = [V(7, S({ in_short: ['a'] })), V(9, S({ in_short: ['a', 'b'] }))];
    expect(versionSentence(versions, 0)).toBe('Run 7 wrote the first version.');
    expect(versionSentence(versions, 1)).toBe('Run 9 added 1 point.');
  });
});

describe('the slider’s lines', () => {
  const versions = [
    V(30, S({}), { finishedAt: '2026-11-02T08:00:00.000Z' }),
    V(38, S({}), { finishedAt: '2026-11-12T23:30:00.000Z' }),
    V(40, S({}), { finishedAt: null }),
    V(41, S({})),
  ];

  it('gives the version, its run and the day the run finished', () => {
    expect(versionLine(versions, 1)).toBe('Version 2 of 4 · run 38 · 12 Nov 2026');
    expect(versionText(versions, 1)).toBe('Version 2 of 4, run 38, 12 Nov 2026');
    expect(versionLine(versions, 0)).toBe('Version 1 of 4 · run 30 · 2 Nov 2026');
  });

  it('leaves the day out for a run that never finished', () => {
    expect(versionLine(versions, 2)).toBe('Version 3 of 4 · run 40');
  });
});

describe('an earlier version', () => {
  const versions = [
    V(30, S({ in_short: ['Rye needs a long rise.', 'The oven runs hot.'], open_ends: ['Which flour?'] })),
    V(38, S({ in_short: ['the oven runs hot.', 'Salt late.'], open_ends: ['Which flour?'] })),
  ];

  it('marks the points the next run let go with that run, and only those', () => {
    const points = earlierPoints(versions, 0);
    expect(points.in_short.map((x) => [x.item.text, x.lostIn])).toEqual([
      ['Rye needs a long rise.', 38],
      ['The oven runs hot.', null],
    ]);
    expect(points.open_ends.map((x) => x.lostIn)).toEqual([null]);
    expect(points.what_you_found).toEqual([]);
  });

  it('shows the points it had, not the ones the next version gained', () => {
    expect(earlierPoints(versions, 0).in_short.map((x) => x.item.text)).not.toContain('Salt late.');
  });

  it('marks nothing on the newest version', () => {
    expect(earlierPoints(versions, 1).in_short.map((x) => x.lostIn)).toEqual([null, null]);
  });

  it('says in words what was let go, and which version the band shows', () => {
    expect(lostLabel(38)).toBe('Let go in run 38');
    expect(earlierBandLine('Added by the organiser in run 30, No-AI', 1)).toBe('Added by the organiser in run 30, No-AI. It read 1 entry of yours then.');
    expect(earlierBandLine('Added by the organiser in run 30, No-AI', 1200)).toBe('Added by the organiser in run 30, No-AI. It read 1,200 entries of yours then.');
  });

  it('names the version above the band, with its old name when the hub has since been renamed', () => {
    expect(earlierNote(versions[0]!, 'Bread')).toBe('An earlier version of this hub, from 12 Nov 2026. It is read only.');
    expect(earlierNote(versions[0]!, 'Baking')).toBe('An earlier version of this hub, then called “Bread”, from 12 Nov 2026. It is read only.');
    expect(earlierNote({ ...versions[0]!, finishedAt: null }, 'Bread')).toBe('An earlier version of this hub. It is read only.');
  });
});

describe('the version slider’s look', () => {
  it.each(THEMES.map((t) => [t.name, t] as const))('%s keeps the slider’s words, the lost label and the slider at AA', (_, t) => {
    const wash = themeVars(t)['--accent-wash']!;
    // The slider's line, sentence and the earlier version's note, and the lost label's chip: ink and soft ink on the
    // panel's colour.
    expect(contrast(t.ink, t.panel)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.inkSoft, t.panel)).toBeGreaterThanOrEqual(4.5);
    // The earlier version's points and band line, on the band's wash.
    expect(contrast(t.ink, wash)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.inkSoft, wash)).toBeGreaterThanOrEqual(4.5);
    // The range input's accent-coloured track and thumb are a control's parts: 3:1 against the panel.
    expect(contrast(t.accent, t.panel)).toBeGreaterThanOrEqual(3);
  });

  it('uses theme tokens only, and moves only when motion is welcome', () => {
    const css = readFileSync(join(import.meta.dirname, '../../web/src/styles/s5.css'), 'utf8');
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    for (const v of css.match(/var\(--[a-z-]+\)/g) ?? []) {
      expect(['--ground', '--panel', '--raised', '--line', '--ink', '--ink-soft', '--accent', '--accent-wash', '--radius', '--radius-small', '--text-small']).toContain(
        v.slice(4, -1),
      );
    }
    if (/transition|animation/.test(css)) expect(css).toMatch(/prefers-reduced-motion: reduce/);
  });
});
