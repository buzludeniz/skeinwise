// The folder map's layout (web/src/ui/FolderMap.tsx): a squarified treemap, folders nested by the parts of their
// names, the reading order the boxes take the Tab key in, and what each box says. Pure, so test/web/treemap.test.ts
// checks it without a page.

import type { Lifecycle, MapFolder } from '../../src/server/folderMap.ts';
import { fmtDate, plural } from './format.ts';
import { mix, type Theme } from './themes.ts';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Placed<T> = Rect & { item: T };

/** How well a row of areas laid along a side of length `side` keeps its boxes square: the worst aspect ratio in it. */
function worst(areas: readonly number[], side: number): number {
  if (side <= 0) return Infinity;
  let sum = 0;
  let most = 0;
  let least = Infinity;
  for (const a of areas) {
    sum += a;
    most = Math.max(most, a);
    least = Math.min(least, a);
  }
  const s2 = side * side;
  return Math.max((s2 * most) / (sum * sum), (sum * sum) / (s2 * least));
}

/**
 * A squarified treemap (Bruls, Huizing and van Wijk, 2000): each item gets a rectangle in `box` whose area is its
 * share of the sizes, kept as near square as the greedy rows allow. Biggest first; equal sizes keep the order they came
 * in, so the same items always land in the same places. An item whose size isn't a positive number gets no rectangle.
 */
export function squarify<T>(items: readonly T[], sizeOf: (item: T) => number, box: Rect): Placed<T>[] {
  const kept = items
    .map((item, i) => ({ item, size: sizeOf(item), i }))
    .filter((e) => Number.isFinite(e.size) && e.size > 0)
    .sort((a, b) => b.size - a.size || a.i - b.i);
  if (!kept.length) return [];
  const w = Math.max(0, box.w);
  const h = Math.max(0, box.h);
  if (w === 0 || h === 0) return kept.map((e) => ({ item: e.item, x: box.x, y: box.y, w, h }));

  const total = kept.reduce((s, e) => s + e.size, 0);
  const areas = kept.map((e) => (e.size / total) * w * h);
  const out: Placed<T>[] = [];
  let free: Rect = { x: box.x, y: box.y, w, h };

  /** Lays the row `from`..`to` (exclusive) along the free space's short side; the last row takes all that is left. */
  const place = (from: number, to: number, last: boolean) => {
    let sum = 0;
    for (let i = from; i < to; i++) sum += areas[i]!;
    if (free.w >= free.h) {
      // A column down the left edge.
      const cw = last ? free.w : Math.min(free.w, sum / free.h);
      let y = free.y;
      for (let i = from; i < to; i++) {
        const ih = i === to - 1 ? free.y + free.h - y : areas[i]! / cw;
        out.push({ item: kept[i]!.item, x: free.x, y, w: cw, h: ih });
        y += ih;
      }
      free = { x: free.x + cw, y: free.y, w: free.w - cw, h: free.h };
    } else {
      // A row along the top edge.
      const rh = last ? free.h : Math.min(free.h, sum / free.w);
      let x = free.x;
      for (let i = from; i < to; i++) {
        const iw = i === to - 1 ? free.x + free.w - x : areas[i]! / rh;
        out.push({ item: kept[i]!.item, x, y: free.y, w: iw, h: rh });
        x += iw;
      }
      free = { x: free.x, y: free.y + rh, w: free.w, h: free.h - rh };
    }
  };

  let start = 0;
  for (let i = 1; i < areas.length; i++) {
    const side = Math.min(free.w, free.h);
    const row = areas.slice(start, i);
    if (worst([...row, areas[i]!], side) > worst(row, side)) {
      place(start, i, false);
      start = i;
    }
  }
  place(start, areas.length, true);
  return out;
}

/**
 * Boxes in reading order: top to bottom by their top edge, then left to right, to the nearest pixel. Equal places keep
 * the order they came in.
 */
export function readingOrder<T extends Rect>(cells: readonly T[]): T[] {
  return [...cells].sort((a, b) => Math.round(a.y) - Math.round(b.y) || Math.round(a.x) - Math.round(b.x));
}

/** A folder on the map. `label` is its name below the group it sits in. */
export interface MapLeaf {
  kind: 'leaf';
  key: string;
  label: string;
  size: number;
  folder: MapFolder;
}

/** The folders that share the first parts of their names ("Notes/garden" and "Notes/thesis" in "Notes"). */
export interface MapGroup {
  kind: 'group';
  key: string;
  label: string;
  size: number;
  children: MapNode[];
}

export type MapNode = MapLeaf | MapGroup;

/** A folder name's path parts. Empty parts (a leading, trailing or doubled "/") are dropped; a name of none is whole. */
export function nameParts(name: string): string[] {
  const parts = name
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length ? parts : [name];
}

const bySize = (a: MapNode, b: MapNode) => b.size - a.size || a.label.localeCompare(b.label) || a.key.localeCompare(b.key);

/**
 * The folders as the map nests them. Names without a "/" stay flat. Names with one nest by their parts; a group with
 * one thing in it folds into that thing ("Notes/thesis" alone is one box, not a group of one), and a folder that is
 * also a group's name ("Notes" beside "Notes/thesis") is a box inside that group. Folders with no entries are left out.
 */
export function folderTree(folders: readonly MapFolder[]): MapNode[] {
  interface Draft {
    path: string;
    label: string;
    folders: MapFolder[];
    children: Map<string, Draft>;
  }
  const root: Draft = { path: '', label: '', folders: [], children: new Map() };
  for (const f of folders) {
    if (!(f.entries > 0)) continue;
    let at = root;
    for (const part of nameParts(f.name)) {
      let next = at.children.get(part);
      if (!next) {
        next = { path: at.path ? `${at.path}/${part}` : part, label: part, folders: [], children: new Map() };
        at.children.set(part, next);
      }
      at = next;
    }
    at.folders.push(f);
  }

  const leaf = (f: MapFolder, label: string): MapLeaf => ({ kind: 'leaf', key: `folder:${f.name}`, label, size: f.entries, folder: f });
  const build = (d: Draft): MapNode[] => {
    const own = d.folders.map((f) => leaf(f, d.label));
    if (!d.children.size) return own;
    const inside = [...own, ...[...d.children.values()].flatMap(build)].sort(bySize);
    if (inside.length === 1) {
      const only = inside[0]!;
      return [{ ...only, label: `${d.label}/${only.label}` }];
    }
    return [{ kind: 'group', key: `group:${d.path}`, label: d.label, size: inside.reduce((s, n) => s + n.size, 0), children: inside }];
  };
  return [...root.children.values()].flatMap(build).sort(bySize);
}

/** Room a group keeps for its name above its boxes, and around them, in pixels. */
export const GROUP_HEAD = 22;
export const GROUP_PAD = 4;
/** The smallest group that shows its name: smaller ones are a thin frame round their boxes. */
const GROUP_NAMED = { w: 72, h: GROUP_HEAD + GROUP_PAD + 28 };

/** A box or a group's frame, placed. `series` is its top-level folder's place on the map, for its colour. */
export interface MapCell extends Rect {
  kind: 'leaf' | 'group';
  key: string;
  label: string;
  depth: number;
  series: number;
  /** A group shows its name. */
  named: boolean;
  /** The folder, for a box. */
  folder: MapFolder | null;
}

/**
 * The map in `box`: every group's frame, then the boxes inside it, each level in reading order, so the list is the order
 * the page draws them and Tab walks them.
 */
export function layoutMap(nodes: readonly MapNode[], box: Rect): MapCell[] {
  const out: MapCell[] = [];
  const series = new Map(nodes.map((n, i) => [n.key, i]));
  const walk = (list: readonly MapNode[], into: Rect, depth: number, top: number | null) => {
    for (const p of readingOrder(squarify(list, (n) => n.size, into))) {
      const n = p.item;
      const s = top ?? series.get(n.key) ?? 0;
      const rect = { x: p.x, y: p.y, w: p.w, h: p.h };
      if (n.kind === 'leaf') {
        out.push({ ...rect, kind: 'leaf', key: n.key, label: n.label, depth, series: s, named: false, folder: n.folder });
        continue;
      }
      const named = p.w >= GROUP_NAMED.w && p.h >= GROUP_NAMED.h;
      out.push({ ...rect, kind: 'group', key: n.key, label: n.label, depth, series: s, named, folder: null });
      const pad = named ? GROUP_PAD : Math.min(2, p.w / 4, p.h / 4);
      const head = named ? GROUP_HEAD : pad;
      walk(n.children, { x: p.x + pad, y: p.y + head, w: Math.max(0, p.w - 2 * pad), h: Math.max(0, p.h - head - pad) }, depth + 1, s);
    }
  };
  walk(nodes, box, 0, null);
  return out;
}

/** How much a box shows: its name, count and badge; its name; or nothing, when it is too small to read. */
export type LabelTier = 'full' | 'name' | 'none';

export const FULL_BOX = { w: 112, h: 60 } as const;
export const NAME_BOX = { w: 48, h: 30 } as const;

export function labelTier(w: number, h: number): LabelTier {
  if (w >= FULL_BOX.w && h >= FULL_BOX.h) return 'full';
  if (w >= NAME_BOX.w && h >= NAME_BOX.h) return 'name';
  return 'none';
}

export const LIFECYCLE_LABEL: Record<Lifecycle, string> = { new: 'New', active: 'Active', quiet: 'Quiet', alone: 'Left alone' };

/** What each badge means, for the legend. The day counts are the server's (src/server/folderMap.ts). */
export const LIFECYCLE_NOTE: Record<Lifecycle, string> = {
  new: 'First entry in the last 30 days',
  active: 'An entry in the last 90 days',
  quiet: 'Nothing for 90 days',
  alone: 'Nothing for a year',
};

/** A box's count as it shows it: the same words as in its name. */
export function boxCount(f: MapFolder): string {
  return plural(f.entries, 'entry', 'entries');
}

/**
 * A box's accessible name, which holds all it shows, so a box too small to label still says what it is. What a box
 * shows (its label, count and badge, in that order) is words of this name in the same order, so a person who says what
 * they see reaches the box by voice.
 */
export function boxName(f: MapFolder): string {
  return `${f.name}, ${boxCount(f)}, ${LIFECYCLE_LABEL[f.lifecycle].toLowerCase()}`;
}

/** A box's tooltip: when the folder's entries begin and end. */
export function boxTitle(f: MapFolder): string {
  const first = fmtDate(f.first);
  const last = fmtDate(f.last);
  return first === last ? `${f.name}: one day, ${first}` : `${f.name}: ${first} to ${last}`;
}

/** How much of its folder's colour a box takes over the panel. Ink stays at AA on it in every theme and palette. */
export const BOX_TINT = 0.18;

export function boxFill(t: Theme, color: string): string {
  return mix(t.panel, color, BOX_TINT);
}
