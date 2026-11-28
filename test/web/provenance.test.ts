// Provenance you can see: the band's line for what a run added, whose name a hub has, who makes each kind of line,
// the swatches read from the brain's own numbers, and the band's contrast in every theme.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  addedLine,
  adderOf,
  hubLine,
  LINE_MAKERS,
  LINE_MAKERS_LINE,
  LINE_STRENGTH,
  type LineKind,
  MAKER_WORDS,
  namedByYou,
  SWATCH_PATH,
  swatchOpacity,
} from '../../web/src/provenance.ts';
import { contrast, THEMES, themeVars } from '../../web/src/themes.ts';
import type { Run } from '../../web/src/types.ts';

describe('the band line', () => {
  it('names the organiser, the run, and the engine and model as engineName words them', () => {
    expect(addedLine(41, 'local', 'local model qwen2.5')).toBe('Added by the organiser in run 41, local model qwen2.5');
    expect(addedLine(7, 'remote', 'remote model gpt-x')).toBe('Added by the organiser in run 7, remote model gpt-x');
    expect(addedLine(3, 'none', 'No-AI')).toBe('Added by the organiser in run 3, No-AI');
  });

  it('names the run alone when the run itself is gone', () => {
    expect(addedLine(12, undefined, null)).toBe('Added by the organiser in run 12');
  });

  it('names an agent as the one who added it', () => {
    expect(addedLine(9, 'agent', 'agent Claude Code')).toBe('Added by agent Claude Code in run 9');
    expect(addedLine(9, 'agent', null)).toBe('Added by an agent in run 9');
  });

  it('gives no line for words of the person’s own, which stay plain', () => {
    expect(addedLine(5, 'you', 'by you')).toBeNull();
    expect(adderOf('you')).toBe('you');
    expect(adderOf('agent')).toBe('agent');
    for (const engine of ['local', 'remote', 'none', null, undefined]) expect(adderOf(engine)).toBe('organiser');
  });

  it('adds how many entries a hub reads', () => {
    expect(hubLine('Added by the organiser in run 41, No-AI', 14)).toBe('Added by the organiser in run 41, No-AI. It reads 14 entries of yours.');
    expect(hubLine('Added by the organiser in run 2', 1)).toBe('Added by the organiser in run 2. It reads 1 entry of yours.');
    expect(hubLine('Added by the organiser in run 2', 1200)).toContain('1,200 entries');
  });
});

describe('whose name a hub has', () => {
  const hub = { id: 5, name: 'Garden plans' };
  const rename = (id: number, hubId: number, after: string, status: Run['status'] = 'done') =>
    ({ id, task: 'correction', status, detail: { op: 'rename-hub', targets: [`hub:${hubId}`], hub: hubId, before: 'old', after } }) as Pick<
      Run,
      'id' | 'task' | 'status' | 'detail'
    >;
  const organised = { id: 1, task: 'hub', status: 'done', detail: null } as Pick<Run, 'id' | 'task' | 'status' | 'detail'>;

  it('is the organiser’s until you rename it', () => {
    expect(namedByYou([], hub)).toBe(false);
    expect(namedByYou([organised], hub)).toBe(false);
  });

  it('is yours once a rename that stands gave it the name it has (the runs come newest first)', () => {
    expect(namedByYou([rename(8, 5, 'Garden plans'), organised], hub)).toBe(true);
    // A later rename to something else, then the name came back some other way: the newest rename decides.
    expect(namedByYou([rename(9, 5, 'Allotment'), rename(8, 5, 'Garden plans')], hub)).toBe(false);
  });

  it('ignores an undone rename, a rename of another hub, and a deletion', () => {
    expect(namedByYou([rename(8, 5, 'Garden plans', 'undone')], hub)).toBe(false);
    expect(namedByYou([rename(8, 6, 'Garden plans')], hub)).toBe(false);
    const deleted = { id: 10, task: 'correction', status: 'done', detail: { op: 'delete-hub', targets: ['hub:5'], hub: 5, name: 'Garden plans' } };
    expect(namedByYou([deleted as Pick<Run, 'task' | 'status' | 'detail'>], hub)).toBe(false);
  });

  it('falls back to an earlier rename that stands when the newest was undone', () => {
    expect(namedByYou([rename(9, 5, 'Allotment', 'undone'), rename(8, 5, 'Garden plans')], hub)).toBe(true);
  });
});

describe('who makes each line', () => {
  it('says thread lines are your record, note links yours, cross links and hub spokes the organiser’s', () => {
    expect(LINE_MAKERS.threadLine).toBe('record');
    expect(LINE_MAKERS.noteLink).toBe('you');
    expect(LINE_MAKERS.crossLink).toBe('organiser');
    expect(LINE_MAKERS.hubSpoke).toBe('organiser');
    expect(MAKER_WORDS[LINE_MAKERS.threadLine]).toBe('Your record');
    expect(MAKER_WORDS[LINE_MAKERS.noteLink]).toBe('Your notes');
    expect(MAKER_WORDS[LINE_MAKERS.crossLink]).toBe('The organiser');
  });

  it('gives the legend one line that agrees', () => {
    expect(LINE_MAKERS_LINE).toBe('Thread lines come from your record and note links from you; cross links and hub spokes come from the organiser.');
  });

  it('has the same line kinds the server counts, and the label lines the view draws', () => {
    // src/server/organiser.ts lineCounts: the lines that join entries.
    for (const kind of ['threadLine', 'crossLink', 'noteLink', 'hubSpoke', 'timeChain'] as const) expect(LINE_MAKERS[kind]).not.toBe('view');
    expect(LINE_MAKERS.labelSpark).toBe('view');
    expect(LINE_MAKERS.labelLeader).toBe('view');
  });
});

describe('the swatches', () => {
  const scene = readFileSync(join(import.meta.dirname, '..', '..', 'web', 'src', 'brain', 'scene.ts'), 'utf8');
  const material: Record<string, string> = { threadLine: 'threadMat', noteLink: 'linkMat', crossLink: 'crossMat', hubSpoke: 'spokeMat' };

  it('reads each line’s opacity and lit gain from the brain itself', () => {
    const defaultGain = Number(/const lineMat = \(alpha: number, litGain = ([\d.]+)\)/.exec(scene)?.[1]);
    expect(defaultGain).toBeGreaterThan(0);
    expect(Object.keys(LINE_STRENGTH).sort()).toEqual(Object.keys(material).sort());
    for (const [kind, mat] of Object.entries(material)) {
      const made = new RegExp(`this\\.${mat} = lineMat\\(([\\d.]+)(?:, ([\\d.]+))?\\);`).exec(scene);
      const themed = new RegExp(`this\\.${mat}\\.uniforms\\.uAlpha!\\.value = theme\\.light \\? ([\\d.]+) : ([\\d.]+);`).exec(scene);
      expect(made, `${mat} in scene.ts`).not.toBeNull();
      expect(themed, `${mat}'s theme opacities in scene.ts`).not.toBeNull();
      const s = LINE_STRENGTH[kind as LineKind]!;
      expect(s.lit).toBe(made![2] === undefined ? defaultGain : Number(made![2]));
      expect(s.light).toBe(Number(themed![1]));
      expect(s.dark).toBe(Number(themed![2]));
      expect(s.dark).toBe(Number(made![1]));
    }
  });

  it('shows every drawn kind, keeps their order of strength, and none for a kind the brain doesn’t draw', () => {
    for (const light of [false, true]) {
      const op = (k: LineKind) => swatchOpacity(k, light)!;
      for (const k of ['threadLine', 'noteLink', 'crossLink', 'hubSpoke'] as const) {
        expect(op(k)).toBeGreaterThanOrEqual(0.25);
        expect(op(k)).toBeLessThanOrEqual(1);
        expect(SWATCH_PATH[k]).toMatch(/^M/);
      }
      expect(op('noteLink')).toBeGreaterThan(op('threadLine'));
    }
    expect(swatchOpacity('hubSpoke', false)).toBe(0.35);
    for (const k of ['timeChain', 'labelSpark', 'labelLeader'] as const) {
      expect(swatchOpacity(k, false)).toBeNull();
      expect(SWATCH_PATH[k]).toBeUndefined();
    }
  });
});

describe('the band', () => {
  it.each(THEMES.map((t) => [t.name, t] as const))('%s keeps the band’s words and its mark at AA', (_, t) => {
    const wash = themeVars(t)['--accent-wash']!;
    // The layer's text is ink and the run line soft ink. The accent colours the links, the hub names, the quotes' edge
    // and the Sparkles mark: a graphic needs 3:1, links need 4.5:1, so the accent is held to the higher bar.
    expect(contrast(t.ink, wash)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.inkSoft, wash)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.accent, wash)).toBeGreaterThanOrEqual(4.5);
  });
});
