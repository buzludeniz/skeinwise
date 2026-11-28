// The mini-brain in the rail (ui/MiniBrain.tsx): a small flat sketch of the record's clusters, on every view but Brain.
// Pure (no DOM), so the tests can check it: at most MINI_POINTS entry points, each colour group keeping its share, laid
// out the way the brain's Clusters layout lays them out, then fitted into the sketch's box.

import type { BrainModel, SceneInput } from './brain/input.ts';
import { clustersLayout, type LayoutPoint } from './layout.ts';

/** The most entry points the sketch draws. */
export const MINI_POINTS = 400;

/** One dot of the sketch, in CSS pixels from the box's top left. */
export interface MiniMark {
  x: number;
  y: number;
  r: number;
  /** A CSS colour: the point's own colour in the brain. */
  color: string;
}

/** The parts of the brain model the sketch reads. */
export type MiniModel = Pick<BrainModel, 'hubs'> & { input: Pick<SceneInput, 'points' | 'colors'> };

/**
 * The indices of the entry points to draw, in record order, leaving out the hub points. All of them when they fit;
 * past `max`, the room is shared between the colour groups by size (largest remainder, so each group is within one point
 * of its exact share), and each group's points are taken at an even stride.
 */
export function miniSample(points: readonly LayoutPoint[], hubs: ReadonlySet<number>, max = MINI_POINTS): number[] {
  const entries: number[] = [];
  for (let i = 0; i < points.length; i++) if (!hubs.has(i)) entries.push(i);
  if (entries.length <= max) return entries;
  const groups = new Map<number, number[]>();
  for (const i of entries) {
    const g = points[i]!.group;
    const members = groups.get(g);
    if (members) members.push(i);
    else groups.set(g, [i]);
  }
  const shares = [...groups.values()].map((members) => {
    const exact = (members.length * max) / entries.length;
    return { members, take: Math.floor(exact), rest: exact - Math.floor(exact) };
  });
  // The points left over go to the largest remainders: on a tie, the bigger group, then the one that comes first.
  let left = max - shares.reduce((n, s) => n + s.take, 0);
  const byRest = [...shares].sort((a, b) => b.rest - a.rest || b.members.length - a.members.length || a.members[0]! - b.members[0]!);
  for (const share of byRest) {
    if (left <= 0) break;
    share.take++;
    left--;
  }
  const out: number[] = [];
  for (const { members, take } of shares) for (let k = 0; k < take; k++) out.push(members[Math.floor((k * members.length) / take)]!);
  return out.sort((a, b) => a - b);
}

/** A point's colour from the model's 0 to 1 channels, as a CSS colour. */
function cssColor(colors: Float32Array, i: number): string {
  const channel = (k: number) => Math.round(Math.min(1, Math.max(0, colors[i * 3 + k] ?? 0)) * 255);
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
}

/**
 * The sketch's dots for a `w` × `h` box: the sample laid out by `clustersLayout`, scaled evenly (keeping the aspect) to
 * fit inside the box less `margin` on every side, and centred. The layout's y runs up and the box's down, so it flips.
 * Notes are a little bigger, as in the brain. An empty record, or no model yet, gives no marks.
 */
export function miniMarks(model: MiniModel | null, w: number, h: number, margin = 4): MiniMark[] {
  if (!model || !(w > 0) || !(h > 0)) return [];
  const { points, colors } = model.input;
  const keep = miniSample(points, new Set(model.hubs.map((hub) => hub.index)));
  if (!keep.length) return [];
  const pos = clustersLayout(keep.map((i) => points[i]!));
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let k = 0; k < keep.length; k++) {
    const x = pos[k * 3]!;
    const y = pos[k * 3 + 1]!;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  // Dots shrink as the sample grows, so a full sketch stays a cloud rather than a blot.
  const base = Math.min(2.2, Math.max(0.9, 0.3 * Math.sqrt((w * h) / keep.length)));
  const big = base * 1.35;
  const half = Math.min(w, h) / 2;
  const pad = Math.min(margin + big, half);
  const room = (span: number, size: number) => (span > 0 ? (size - 2 * pad) / span : Infinity);
  const fit = Math.min(room(x1 - x0, w), room(y1 - y0, h));
  const scale = Number.isFinite(fit) ? Math.max(0, fit) : 0;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return keep.map((i, k) => ({
    x: w / 2 + (pos[k * 3]! - cx) * scale,
    y: h / 2 - (pos[k * 3 + 1]! - cy) * scale,
    r: Math.min(points[i]!.kind === 1 ? big : base, half),
    color: cssColor(colors, i),
  }));
}
