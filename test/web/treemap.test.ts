// The folder map's layout (web/src/treemap.ts): the squarified treemap, the nesting by name, reading order, the labels
// and the box colours' contrast.

import { describe, expect, it } from 'vitest';
import type { Lifecycle, MapFolder } from '../../src/server/folderMap.ts';
import { contrast, PALETTES, pointColors, THEMES } from '../../web/src/themes.ts';
import {
  BOX_TINT,
  boxCount,
  boxFill,
  boxName,
  boxTitle,
  folderTree,
  FULL_BOX,
  labelTier,
  layoutMap,
  LIFECYCLE_LABEL,
  type MapCell,
  type MapNode,
  NAME_BOX,
  nameParts,
  readingOrder,
  type Rect,
  squarify,
} from '../../web/src/treemap.ts';

const EPS = 1e-6;
const size = (n: number) => n;

/** A small, repeatable stream of numbers, so the property checks below see the same cases every run. */
function numbers(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

function inside(r: Rect, box: Rect): boolean {
  return r.x >= box.x - EPS && r.y >= box.y - EPS && r.x + r.w <= box.x + box.w + EPS && r.y + r.h <= box.y + box.h + EPS && r.w >= 0 && r.h >= 0;
}

function folder(name: string, entries: number, lifecycle: Lifecycle = 'active'): MapFolder {
  return { name, entries, first: '2025-01-03T10:00:00.000Z', last: '2026-11-10T10:00:00.000Z', lifecycle };
}

describe('squarify', () => {
  const box: Rect = { x: 10, y: 20, w: 600, h: 400 };
  // The paper's own example: 6, 6, 4, 3, 2, 2, 1 in a 6 by 4 box.
  const sizes = [6, 6, 4, 3, 2, 2, 1];

  it('gives each item an area in proportion to its size, filling the box', () => {
    const placed = squarify(sizes, size, box);
    expect(placed).toHaveLength(sizes.length);
    const total = sizes.reduce((s, n) => s + n, 0);
    for (const p of placed) expect(p.w * p.h).toBeCloseTo((p.item / total) * box.w * box.h, 6);
    expect(placed.reduce((s, p) => s + p.w * p.h, 0)).toBeCloseTo(box.w * box.h, 6);
  });

  it('keeps every rectangle inside the box, with none overlapping another', () => {
    const placed = squarify(sizes, size, box);
    for (const p of placed) expect(inside(p, box)).toBe(true);
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) expect(overlap(placed[i]!, placed[j]!)).toBeLessThan(EPS);
  });

  it('keeps the boxes near square', () => {
    const ratio = (r: Rect) => Math.max(r.w / r.h, r.h / r.w);
    expect(Math.max(...squarify(sizes, size, box).map(ratio))).toBeLessThan(3);
  });

  it('holds on many sizes and boxes', () => {
    const next = numbers(7);
    for (let run = 0; run < 200; run++) {
      const n = 1 + Math.floor(next() * 40);
      const items = Array.from({ length: n }, () => 1 + Math.floor(next() ** 3 * 500));
      const b: Rect = { x: next() * 50, y: next() * 50, w: 20 + next() * 900, h: 20 + next() * 700 };
      const placed = squarify(items, size, b);
      const total = items.reduce((s, x) => s + x, 0);
      expect(placed).toHaveLength(n);
      for (const p of placed) {
        expect(inside(p, b)).toBe(true);
        expect(Math.abs(p.w * p.h - (p.item / total) * b.w * b.h)).toBeLessThan(1e-6 * b.w * b.h);
      }
      for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) expect(overlap(placed[i]!, placed[j]!)).toBeLessThan(1e-6 * b.w * b.h);
    }
  });

  it('puts the biggest first, keeps equal sizes in the order they came, and lands the same way every time', () => {
    const items = [
      { key: 'b', n: 3 },
      { key: 'a', n: 5 },
      { key: 'c', n: 3 },
      { key: 'd', n: 1 },
    ];
    const once = squarify(items, (i) => i.n, box);
    expect(once.map((p) => p.item.key)).toEqual(['a', 'b', 'c', 'd']);
    expect(squarify(items, (i) => i.n, box)).toEqual(once);
    // Shuffled, the distinct sizes land where they did.
    const again = squarify([items[3]!, items[0]!, items[2]!, items[1]!], (i) => i.n, box);
    const at = (list: typeof once, key: string) => list.find((p) => p.item.key === key);
    for (const key of ['a', 'd']) expect(at(again, key)).toEqual(at(once, key));
  });

  it('leaves out sizes that are not positive numbers, and gives an empty box empty rectangles', () => {
    expect(squarify([3, 0, -2, Number.NaN, Infinity, 1], size, box).map((p) => p.item)).toEqual([3, 1]);
    expect(squarify([], size, box)).toEqual([]);
    expect(squarify([2, 1], size, { x: 5, y: 6, w: 0, h: 100 })).toEqual([
      { item: 2, x: 5, y: 6, w: 0, h: 100 },
      { item: 1, x: 5, y: 6, w: 0, h: 100 },
    ]);
  });
});

describe('readingOrder', () => {
  it('goes top to bottom, then left to right, to the nearest pixel', () => {
    const cells = [
      { k: 'c', x: 0, y: 200, w: 10, h: 10 },
      { k: 'b', x: 300, y: 0.3, w: 10, h: 10 },
      { k: 'a', x: 0, y: 0, w: 10, h: 300 },
      { k: 'd', x: 300, y: 150, w: 10, h: 10 },
    ];
    expect(readingOrder(cells).map((c) => c.k)).toEqual(['a', 'b', 'd', 'c']);
  });
});

describe('folderTree', () => {
  const shape = (nodes: MapNode[]): unknown[] => nodes.map((n) => (n.kind === 'leaf' ? `${n.label} ${n.size}` : { [n.label]: shape(n.children) }));

  it('lays folders without a "/" out flat, biggest first, then by name', () => {
    expect(shape(folderTree([folder('Garden', 4), folder('Bread', 9), folder('Allotment', 4), folder('Empty', 0)]))).toEqual(['Bread 9', 'Allotment 4', 'Garden 4']);
  });

  it('nests folders by the parts of their names, sized by all they hold', () => {
    const tree = folderTree([
      folder('Notes/garden', 5),
      folder('Notes/thesis/drafts', 4),
      folder('Notes/thesis/sources', 2),
      folder('Bread', 4),
      folder('Notes', 1),
    ]);
    expect(shape(tree)).toEqual([{ Notes: [{ thesis: ['drafts 4', 'sources 2'] }, 'garden 5', 'Notes 1'] }, 'Bread 4']);
    const notes = tree[0]!;
    expect(notes).toMatchObject({ kind: 'group', key: 'group:Notes', size: 12 });
    // The box for the folder named like its group keeps its own name and key.
    const own = notes.kind === 'group' ? notes.children.find((n) => n.kind === 'leaf' && n.folder.name === 'Notes') : undefined;
    expect(own).toMatchObject({ key: 'folder:Notes', label: 'Notes' });
  });

  it('folds a group of one into its folder, and reads a stray "/" as nothing', () => {
    expect(shape(folderTree([folder('Obsidian/Projects/garden', 3), folder('Bread', 2)]))).toEqual(['Obsidian/Projects/garden 3', 'Bread 2']);
    expect(nameParts('/Notes//thesis/ ')).toEqual(['Notes', 'thesis']);
    expect(nameParts('/')).toEqual(['/']);
    expect(shape(folderTree([folder('/', 2), folder('a/b', 1), folder('a//c', 1)]))).toEqual(['/ 2', { a: ['b 1', 'c 1'] }]);
  });
});

describe('layoutMap', () => {
  const box: Rect = { x: 0, y: 0, w: 800, h: 500 };
  const folders = [
    folder('Notes/garden', 40),
    folder('Notes/thesis', 25),
    folder('Notes', 5),
    folder('Bread', 30),
    folder('Cycling', 12),
    folder('Work/plans', 9),
    folder('Work/review', 6),
    folder('Tiny', 1),
  ];
  const cells = layoutMap(folderTree(folders), box);
  const leaves = cells.filter((c) => c.kind === 'leaf');
  const groups = cells.filter((c) => c.kind === 'group');

  it('draws every folder once, as a box inside the map', () => {
    expect(leaves.map((c) => c.folder!.name).sort()).toEqual(folders.map((f) => f.name).sort());
    for (const c of cells) expect(inside(c, box)).toBe(true);
  });

  it("keeps each group's boxes inside its frame, under its name, and no two boxes overlap", () => {
    for (const g of groups) {
      const prefix = `${g.label}/`;
      const own = leaves.filter((l) => l.folder!.name.startsWith(prefix) || l.folder!.name === g.label);
      expect(own.length).toBeGreaterThan(1);
      for (const l of own) {
        expect(inside(l, g)).toBe(true);
        if (g.named) expect(l.y).toBeGreaterThanOrEqual(g.y + 22 - EPS);
        expect(l.depth).toBe(g.depth + 1);
        expect(l.series).toBe(g.series);
      }
    }
    for (let i = 0; i < leaves.length; i++) for (let j = i + 1; j < leaves.length; j++) expect(overlap(leaves[i]!, leaves[j]!)).toBeLessThan(EPS);
  });

  it("lists the cells in reading order, a group's boxes right after its frame", () => {
    const top = cells.filter((c) => c.depth === 0);
    expect(top).toEqual(readingOrder(top));
    for (const g of groups) {
      const at = cells.indexOf(g);
      const run: MapCell[] = [];
      for (let i = at + 1; i < cells.length && cells[i]!.depth > g.depth; i++) run.push(cells[i]!);
      expect(run.length).toBeGreaterThan(1);
      expect(run).toEqual(readingOrder(run));
    }
    expect(cells[0]).toMatchObject({ x: 0, y: 0 });
  });

  it('gives each top-level folder or group its own colour, in map order', () => {
    const series = cells.filter((c) => c.depth === 0).map((c) => c.series);
    expect(new Set(series).size).toBe(series.length);
    expect([...series].sort((a, b) => a - b)).toEqual(series.map((_, i) => i));
  });

  it('is empty with no folders, and the same every time', () => {
    expect(layoutMap(folderTree([]), box)).toEqual([]);
    expect(layoutMap(folderTree(folders), box)).toEqual(cells);
  });
});

describe('the labels', () => {
  it('shows name, count and badge on a big box, the name on a smaller one, and nothing on a tiny one', () => {
    expect(labelTier(FULL_BOX.w, FULL_BOX.h)).toBe('full');
    expect(labelTier(FULL_BOX.w - 1, FULL_BOX.h)).toBe('name');
    expect(labelTier(FULL_BOX.w, FULL_BOX.h - 1)).toBe('name');
    expect(labelTier(NAME_BOX.w, NAME_BOX.h)).toBe('name');
    expect(labelTier(NAME_BOX.w - 1, 500)).toBe('none');
    expect(labelTier(500, NAME_BOX.h - 1)).toBe('none');
  });

  it('names every box in full, whatever it shows', () => {
    expect(boxName(folder('Notes/thesis', 1, 'quiet'))).toBe('Notes/thesis, 1 entry, quiet');
    expect(boxName(folder('Bread', 1234, 'alone'))).toBe('Bread, 1,234 entries, left alone');
    expect(Object.values(LIFECYCLE_LABEL)).toEqual(['New', 'Active', 'Quiet', 'Left alone']);
    expect(boxTitle(folder('Bread', 3))).toBe('Bread: 3 Jan 2025 to 10 Nov 2026');
    expect(boxTitle({ ...folder('Bread', 1), last: '2025-01-03T18:00:00.000Z' })).toBe('Bread: one day, 3 Jan 2025');
  });

  it("shows words of a box's name, in the order the name says them", () => {
    const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ');
    for (const [f, label] of [
      [folder('Bread', 1234, 'alone'), 'Bread'],
      [folder('Notes/drafts', 1, 'new'), 'drafts'],
      [folder('Notes/thesis', 7, 'quiet'), 'Notes/thesis'],
    ] as const) {
      expect(boxCount(f)).toBe(f.entries === 1 ? '1 entry' : `${f.entries.toLocaleString('en')} entries`);
      expect(words(boxName(f))).toContain(words(`${label} ${boxCount(f)} ${LIFECYCLE_LABEL[f.lifecycle]}`));
    }
  });
});

describe('the colours', () => {
  it.each(THEMES.map((t) => [t.name, t] as const))('%s keeps ink at AA on every box, in every palette', (_, t) => {
    expect(BOX_TINT).toBeGreaterThan(0);
    for (const p of PALETTES) for (const c of pointColors(p, t)) expect(contrast(t.ink, boxFill(t, c))).toBeGreaterThanOrEqual(4.5);
    // The badge is ink on the panel; the legend and a group's name are soft ink on the page.
    expect(contrast(t.ink, t.panel)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.inkSoft, t.ground)).toBeGreaterThanOrEqual(4.5);
  });
});
