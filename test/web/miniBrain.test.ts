// The mini-brain's marks (web/src/miniBrain.ts): the sample it keeps, the hubs it leaves out, and the box it fits in.

import { describe, expect, it } from 'vitest';
import type { BrainData, BrainPoint } from '../../src/server/queries.ts';
import { buildModel } from '../../web/src/brain/input.ts';
import { type LayoutPoint, rng } from '../../web/src/layout.ts';
import { MINI_POINTS, miniMarks, type MiniModel, miniSample } from '../../web/src/miniBrain.ts';
import { palette, theme } from '../../web/src/themes.ts';

/** n entry points over `groups` groups of uneven size, the bigger groups first, then `hubs` hub points after them. */
function model(n: number, groups: number[], hubs = 0, seed = 1): MiniModel {
  const r = rng(seed);
  const total = groups.reduce((a, b) => a + b, 0);
  const points: LayoutPoint[] = Array.from({ length: n }, (_, i) => {
    // Each group by its weight, and the groups mixed through the record rather than in runs.
    let pick = r() * total;
    let group = 0;
    while (group < groups.length - 1 && pick >= groups[group]!) pick -= groups[group++]!;
    return { id: i + 1, kind: (r() < 0.2 ? 1 : 0) as 0 | 1, time: Date.UTC(2025, 0, 1) + i * 3_600_000, cluster: 0, strand: 0, group };
  });
  for (let k = 0; k < hubs; k++) points.push({ id: -(k + 1), kind: 1, time: Date.UTC(2025, 6, 1), cluster: 0, strand: 0, group: k % groups.length });
  const colors = new Float32Array(points.length * 3);
  points.forEach((p, i) => colors.set([((p.group * 40) % 256) / 255, 0.5, p.id < 0 ? 1 : 0.25], i * 3));
  return { input: { points, colors }, hubs: Array.from({ length: hubs }, (_, k) => ({ index: n + k, id: k + 1, name: `Hub ${k + 1}`, count: 3 })) };
}

function counts(points: readonly LayoutPoint[], indices: number[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const i of indices) out.set(points[i]!.group, (out.get(points[i]!.group) ?? 0) + 1);
  return out;
}

describe('the sample', () => {
  it('keeps every entry point of a small record, in record order', () => {
    const m = model(120, [5, 3, 1]);
    expect(miniSample(m.input.points, new Set())).toEqual(Array.from({ length: 120 }, (_, i) => i));
  });

  const BIG: [number, number[]][] = [
    [401, [1, 1]],
    [5_000, [9, 5, 3, 1, 1]],
    [20_000, [40, 20, 10, 5, 2, 1, 1, 1]],
    [1_237, [7, 1]],
  ];
  it.each(BIG)('keeps at most 400 of %i points, each group within one point of its share', (n, weights) => {
    const m = model(n, weights);
    const { points } = m.input;
    const keep = miniSample(points, new Set());
    expect(keep.length).toBeLessThanOrEqual(MINI_POINTS);
    expect(keep.length).toBe(MINI_POINTS);
    // In record order, each point once.
    expect(keep).toEqual([...new Set(keep)].sort((a, b) => a - b));
    const all = counts(points, points.map((_, i) => i));
    const kept = counts(points, keep);
    for (const [group, count] of all) {
      const share = (count * MINI_POINTS) / n;
      expect(Math.abs((kept.get(group) ?? 0) - share)).toBeLessThan(1);
    }
  });

  it('takes a group at an even stride, so a group keeps its spread over the record', () => {
    const points: LayoutPoint[] = Array.from({ length: 1_000 }, (_, i) => ({ id: i + 1, kind: 0, time: i, cluster: 0, strand: 0, group: 0 }));
    const keep = miniSample(points, new Set(), 100);
    expect(keep).toEqual(Array.from({ length: 100 }, (_, k) => k * 10));
  });

  it('leaves the hub points out, and counts the room without them', () => {
    const m = model(600, [3, 1], 12);
    const hubs = new Set(m.hubs.map((h) => h.index));
    const keep = miniSample(m.input.points, hubs);
    expect(keep.length).toBe(MINI_POINTS);
    expect(keep.some((i) => hubs.has(i))).toBe(false);
    // A record of exactly 400 entries and some hubs keeps every entry.
    const fits = model(400, [1], 5);
    expect(miniSample(fits.input.points, new Set(fits.hubs.map((h) => h.index)))).toEqual(Array.from({ length: 400 }, (_, i) => i));
  });
});

describe('the marks', () => {
  const BOXES: [number, number, number][] = [
    [7, 64, 72],
    [400, 64, 72],
    [8_000, 64, 72],
    [8_000, 200, 40],
  ];
  it.each(BOXES)('sit inside the box with %i points in %i × %i', (n, w, h) => {
    const marks = miniMarks(model(n, [6, 3, 2, 1], 4), w, h);
    expect(marks.length).toBe(Math.min(n, MINI_POINTS));
    for (const m of marks) {
      expect(m.r).toBeGreaterThan(0);
      expect(m.x - m.r).toBeGreaterThanOrEqual(0);
      expect(m.x + m.r).toBeLessThanOrEqual(w);
      expect(m.y - m.r).toBeGreaterThanOrEqual(0);
      expect(m.y + m.r).toBeLessThanOrEqual(h);
    }
  });

  it('fill the box along one side at least, keeping the aspect', () => {
    const marks = miniMarks(model(400, [5, 4, 3, 2, 1]), 64, 72, 4);
    const left = Math.min(...marks.map((m) => m.x - m.r));
    const right = Math.max(...marks.map((m) => m.x + m.r));
    const top = Math.min(...marks.map((m) => m.y - m.r));
    const bottom = Math.max(...marks.map((m) => m.y + m.r));
    // The cloud reaches the margin on its longer side and is centred on both.
    expect(Math.min(left, top)).toBeLessThan(4 + 3);
    expect(Math.abs(left - (64 - right))).toBeLessThan(1);
    expect(Math.abs(top - (72 - bottom))).toBeLessThan(1);
  });

  it('put a single point in the middle', () => {
    const [mark, ...rest] = miniMarks(model(1, [1]), 64, 72);
    expect(rest).toEqual([]);
    expect(mark!.x).toBe(32);
    expect(mark!.y).toBe(36);
  });

  it("take each point's own colour, and never a hub's", () => {
    const m = model(50, [2, 1], 3);
    const marks = miniMarks(m, 64, 72);
    expect(marks.length).toBe(50);
    // Hubs are the only points coloured with a full blue channel here.
    expect(marks.some((mark) => mark.color.endsWith(', 255)'))).toBe(false);
    for (const mark of marks) expect(mark.color).toMatch(/^rgb\(\d{1,3}, 128, 64\)$/);
  });

  it('are none for an empty record, a record of hubs only, no model or an empty box', () => {
    expect(miniMarks(model(0, [1]), 64, 72)).toEqual([]);
    const hubsOnly = model(0, [1], 3);
    expect(miniMarks(hubsOnly, 64, 72)).toEqual([]);
    expect(miniMarks(null, 64, 72)).toEqual([]);
    expect(miniMarks(model(10, [1]), 0, 72)).toEqual([]);
  });

  it('are the same every time for the same model and box', () => {
    const m = model(3_000, [4, 2, 1], 2);
    expect(miniMarks(m, 64, 72)).toEqual(miniMarks(m, 64, 72));
  });

  it("leave out a real model's concept hubs, and keep its group colours", () => {
    const t = (iso: string) => Date.parse(iso);
    const record: BrainData = {
      kinds: ['message', 'note', 'file'],
      speakers: ['you', 'assistant'],
      sources: [
        { id: 7, label: 'Chat export', kind: 'chat' },
        { id: 9, label: 'notes', kind: 'notes' },
      ],
      folders: ['notes'],
      projects: [],
      threads: { '3': 'Beans' },
      points: [
        [1, 0, 0, 7, 3, 1, -1, t('2025-03-02T10:00:00Z'), 'How deep?'],
        [2, 0, 1, 7, 3, 1, -1, t('2025-03-02T10:01:00Z'), 'About 3 cm'],
        [3, 0, 0, 7, 3, 1, -1, t('2025-03-01T09:00:00Z'), 'Beans'],
        [4, 1, 0, 9, 0, 0, -1, t('2025-04-01T00:00:00Z'), 'Garden plan'],
        [5, 1, 0, 9, 0, 0, -1, t('2025-05-01T00:00:00Z'), 'Seeds'],
      ] satisfies BrainPoint[],
      links: [],
      hubs: [{ id: 11, name: 'Sowing depth', entries: [1, 2] }],
      organiser: true,
    };
    const real = buildModel(record, 'source', palette('ember'), theme('dusk'));
    expect(real.input.points).toHaveLength(6);
    const marks = miniMarks(real, 64, 72);
    expect(marks).toHaveLength(5);
    const legend = new Set(real.legend.map((g) => g.color));
    const hex = (css: string) => `#${css.match(/\d+/g)!.map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`;
    for (const mark of marks) expect(legend.has(hex(mark.color))).toBe(true);
  });
});
