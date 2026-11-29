// The Neural view's model (web/src/neural/model.ts): which lobe each area takes, which nerve each hub takes, what a
// search lights, and which entries a nerve's points show.

import { describe, expect, it } from 'vitest';
import type { BrainData, BrainPoint } from '../../src/server/queries.ts';
import { buildNeuralModel, fillSlots, lightModel, NERVES, nerveIndex, nerveLevel, nerveSide, RANK_ORDER } from '../../web/src/neural/model.ts';

const t = (iso: string) => Date.parse(iso);

const record: BrainData = {
  kinds: ['message', 'note', 'file'],
  speakers: ['you', 'assistant'],
  sources: [
    { id: 7, label: 'Chat export', kind: 'chat' },
    { id: 9, label: 'notes', kind: 'notes' },
  ],
  folders: ['Garden', 'Inbox', 'Work'],
  projects: [],
  threads: {},
  points: [
    [1, 0, 0, 7, 3, 0, -1, t('2025-03-02T10:00:00Z'), 'How deep?'],
    [2, 0, 1, 7, 3, 0, -1, t('2025-03-02T10:01:00Z'), 'About 3 cm'],
    [3, 0, 0, 7, 3, 0, -1, t('2025-03-01T09:00:00Z'), 'Beans'],
    [4, 1, 0, 9, 0, 1, -1, t('2025-04-01T00:00:00Z'), 'Garden plan'],
    [5, 1, 0, 9, 0, 1, -1, t('2025-05-01T00:00:00Z'), 'Seeds'],
    [6, 2, 0, 9, 0, 2, -1, t('2025-06-01T00:00:00Z'), 'Invoice'],
  ] satisfies BrainPoint[],
  links: [],
  hubs: [
    { id: 11, name: 'Sowing depth', size: 3, entries: [1, 2, 99] },
    { id: 12, name: 'Planning', size: 40, entries: [4, 5, 1] },
  ],
  organiser: true,
};

describe('the Neural model', () => {
  it('numbers the nerves by level and side', () => {
    expect(nerveIndex(0, 1)).toBe(0);
    expect(nerveIndex(0, -1)).toBe(1);
    expect(nerveIndex(14, -1)).toBe(NERVES - 1);
    for (let i = 0; i < NERVES; i++) expect(nerveIndex(nerveLevel(i), nerveSide(i))).toBe(i);
  });

  it('gives the biggest groups the long nerves first, each nerve once', () => {
    expect(RANK_ORDER.slice(0, 4)).toEqual([nerveIndex(0, 1), nerveIndex(0, -1), nerveIndex(11, 1), nerveIndex(11, -1)]);
    expect(new Set(RANK_ORDER).size).toBe(NERVES);
  });

  it('puts the biggest folders in the lobes and the biggest hubs on the nerves', () => {
    const m = buildNeuralModel(record);
    expect(m.kind).toBe('hub');
    expect(m.areas.map((a) => a.name)).toEqual(['Garden', 'Inbox', 'Work']);
    // Planning is the bigger hub (40 in the record), so it takes the first nerve; Sowing depth the second.
    expect(m.nerves[RANK_ORDER[0]!]!.name).toBe('Planning');
    expect(m.nerves[RANK_ORDER[1]!]!.name).toBe('Sowing depth');
    // An entry in two hubs sits on the bigger one's nerve; an id not drawn (99) sits on none.
    expect(m.nerveOf.get(1)).toBe(RANK_ORDER[0]);
    expect(m.nerveOf.has(99)).toBe(false);
    expect(m.nerves[RANK_ORDER[0]!]!.entries).toEqual([5, 4, 1]); // newest first
    expect(m.nerves[RANK_ORDER[1]!]!.entries).toEqual([2]);
    expect(m.placed).toBe(4);
    expect(m.nerves.filter((n) => n.name).length).toBe(2);
  });

  it('falls back to sources for the nerves before the organiser has run', () => {
    const m = buildNeuralModel({ ...record, hubs: [] });
    expect(m.kind).toBe('source');
    expect(m.nerves.filter((n) => n.name).map((n) => n.name)).toEqual(['Chat export', 'notes']); // three each, so by name
    expect(m.placed).toBe(6);
  });

  it('keeps five lobes, the fifth holding the rest as Other', () => {
    const folders = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const points = folders.flatMap((_, f) =>
      Array.from({ length: 10 - f }, (_, k): BrainPoint => [f * 100 + k, 0, 0, 7, 0, f, -1, t('2025-01-01T00:00:00Z'), 'x']),
    );
    const m = buildNeuralModel({ ...record, folders, points, hubs: [] });
    expect(m.areas.map((a) => a.name)).toEqual(['a', 'b', 'c', 'd', 'Other']);
    expect(m.areas[4]!.count).toBe(6 + 5 + 4);
    expect(m.lobeOf.get(600)).toBe(4);
  });

  it('lights the nerves, the lobes and the cord down to the lowest lit nerve', () => {
    const m = buildNeuralModel(record);
    const lit = lightModel(m, new Set([2, 6]));
    expect([...lit.nerves.keys()].filter((i) => lit.nerves[i])).toEqual([RANK_ORDER[1]]);
    expect(lit.lobes).toEqual([1, 0, 1, 0, 0]);
    expect(lit.areaNames).toEqual(['Garden', 'Work']);
    expect(lit.onNerves).toBe(1);
    expect(lit.deepest).toBe(nerveLevel(RANK_ORDER[1]!));
    expect(lightModel(m, null).deepest).toBe(-1);
  });

  it('spreads a nerve’s entries along its points, lit ones first', () => {
    expect(fillSlots([1, 2, 3], null, 6)).toEqual([1, -1, 2, -1, 3, -1]);
    const lit = fillSlots([1, 2, 3, 4, 5, 6, 7, 8], new Set([7, 8]), 4);
    expect(lit.filter((id) => id === 7 || id === 8).length).toBe(2);
    expect(lit.includes(-1)).toBe(false);
    expect(fillSlots([], null, 3)).toEqual([-1, -1, -1]);
    expect(fillSlots([1], null, 0)).toEqual([]);
  });
});
