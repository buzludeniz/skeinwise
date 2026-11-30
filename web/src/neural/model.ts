// The Neural view's model: the record mapped onto the nervous system the scene draws. Lobes are areas (the record's
// biggest folders), nerves are hubs (or, before the organiser has run, projects, then sources), and points along a
// nerve are its entries. Pure data, no three.js, so it is tested on its own (test/web/neural-model.test.ts).

import type { BrainData } from '../types.ts';

/** Levels down the cord, one pair of nerves at each: 0 to 3 run out like arms, 4 to 10 wrap the chest, 11 to 14 run down like legs. */
export const LEVELS = 15;
export const NERVES = LEVELS * 2;
/** The four lobes of the cerebrum, then the cerebellum. */
export const LOBES = ['frontal', 'parietal', 'temporal', 'occipital', 'cerebellum'] as const;

/** A nerve's index from its level and side (1 = the body's left, drawn on the right from the front). */
export const nerveIndex = (level: number, side: 1 | -1): number => level * 2 + (side > 0 ? 0 : 1);
export const nerveLevel = (index: number): number => index >> 1;
export const nerveSide = (index: number): 1 | -1 => (index & 1 ? -1 : 1);

/** The order hubs take the nerves in, biggest first: the long nerves of the arms and legs, then the chest's short ones. */
const RANK_LEVELS = [0, 11, 1, 12, 2, 13, 3, 14, 4, 5, 6, 7, 8, 9, 10];
export const RANK_ORDER: number[] = RANK_LEVELS.flatMap((level) => [nerveIndex(level, 1), nerveIndex(level, -1)]);

export type NerveKind = 'hub' | 'project' | 'source';

export interface NeuralNerve {
  index: number;
  level: number;
  side: 1 | -1;
  /** The group drawn as this nerve, or null for a nerve that only completes the figure. */
  name: string | null;
  /** The hub's id, when the nerve is a hub. */
  hubId: number | null;
  /** How many entries the group holds in the whole record (a hub's size), not only those drawn. */
  count: number;
  /** The entry ids that sit on this nerve, newest first. */
  entries: number[];
  /** The lobe most of its entries' areas fall in, or -1. */
  lobe: number;
}

export interface NeuralArea {
  name: string;
  count: number;
}

export interface NeuralModel {
  kind: NerveKind;
  /** Up to five, in lobe order: frontal, parietal, temporal, occipital, cerebellum. */
  areas: NeuralArea[];
  nerves: NeuralNerve[];
  /** Entry id to the nerve it sits on. Entries in no drawn group are absent. */
  nerveOf: Map<number, number>;
  /** Entry id to its area's lobe. */
  lobeOf: Map<number, number>;
  /** Entries the record holds, and how many sit on a nerve. */
  total: number;
  placed: number;
  /** Groups past the 30 nerves, not drawn here (the Graph view has them all). */
  hiddenGroups: number;
}

interface Group {
  name: string;
  hubId: number | null;
  count: number;
  entries: number[];
}

/** The groups to draw as nerves: hubs once the organiser has made some, else projects, else sources. */
function groupsOf(brain: BrainData): { kind: NerveKind; groups: Group[] } {
  if (brain.hubs.length) {
    return {
      kind: 'hub',
      groups: brain.hubs.map((h) => ({ name: h.name, hubId: h.id, count: h.size ?? h.entries.length, entries: h.entries })),
    };
  }
  const byIndex = (names: string[], at: (p: BrainData['points'][number]) => number): Group[] => {
    const groups = names.map((name) => ({ name, hubId: null, count: 0, entries: [] as number[] }));
    for (const p of brain.points) {
      const g = groups[at(p)];
      if (g) {
        g.count++;
        g.entries.push(p[0]);
      }
    }
    return groups.filter((g) => g.count);
  };
  if (brain.projects.length) {
    const groups = byIndex(brain.projects, (p) => p[6]);
    brain.counts?.project.forEach((n, i) => {
      const g = groups.find((x) => x.name === brain.projects[i]);
      if (g) g.count = Math.max(g.count, n);
    });
    return { kind: 'project', groups };
  }
  const sourceAt = new Map(brain.sources.map((s, i) => [s.id, i]));
  return { kind: 'source', groups: byIndex(brain.sources.map((s) => s.label), (p) => sourceAt.get(p[3]) ?? -1) };
}

/** Builds the model for a record. Entries in more than one hub sit on the biggest one's nerve. */
export function buildNeuralModel(brain: BrainData): NeuralModel {
  const time = new Map(brain.points.map((p) => [p[0], p[7]]));

  // Areas: the four biggest folders take the cerebrum's lobes and the fifth the cerebellum; past five, the fifth lobe
  // holds the rest, as Other.
  const folderCounts = brain.counts?.folder ?? brain.folders.map((_, i) => brain.points.filter((p) => p[5] === i).length);
  const byCount = brain.folders.map((name, i) => ({ name, i, count: folderCounts[i] ?? 0 })).filter((f) => f.count > 0);
  byCount.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const lobeOfFolder = new Map<number, number>();
  const areas: NeuralArea[] = [];
  byCount.forEach((f, rank) => {
    const lobe = Math.min(rank, LOBES.length - 1);
    lobeOfFolder.set(f.i, lobe);
    if (rank < LOBES.length - 1 || byCount.length === LOBES.length) areas.push({ name: f.name, count: f.count });
    else if (rank === LOBES.length - 1) areas.push({ name: 'Other', count: f.count });
    else areas[lobe]!.count += f.count;
  });
  const lobeOf = new Map<number, number>();
  for (const p of brain.points) {
    const lobe = lobeOfFolder.get(p[5]);
    if (lobe !== undefined) lobeOf.set(p[0], lobe);
  }

  const { kind, groups } = groupsOf(brain);
  const shown = new Set(brain.points.map((p) => p[0]));
  const ranked = [...groups].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, NERVES);
  const nerves: NeuralNerve[] = Array.from({ length: NERVES }, (_, index) => ({
    index,
    level: nerveLevel(index),
    side: nerveSide(index),
    name: null,
    hubId: null,
    count: 0,
    entries: [],
    lobe: -1,
  }));
  const nerveOf = new Map<number, number>();
  ranked.forEach((g, rank) => {
    const n = nerves[RANK_ORDER[rank]!]!;
    n.name = g.name;
    n.hubId = g.hubId;
    n.count = g.count;
    for (const id of g.entries) {
      if (!shown.has(id) || nerveOf.has(id)) continue;
      nerveOf.set(id, n.index);
      n.entries.push(id);
    }
    n.entries.sort((a, b) => (time.get(b) ?? 0) - (time.get(a) ?? 0) || b - a);
    const votes = new Array<number>(LOBES.length).fill(0);
    for (const id of n.entries) {
      const lobe = lobeOf.get(id);
      if (lobe !== undefined) votes[lobe]!++;
    }
    const best = Math.max(...votes);
    n.lobe = best > 0 ? votes.indexOf(best) : -1;
  });

  return {
    kind,
    areas,
    nerves,
    nerveOf,
    lobeOf,
    total: brain.total ?? brain.points.length,
    placed: nerveOf.size,
    hiddenGroups: Math.max(0, groups.length - NERVES),
  };
}

export interface NeuralLight {
  /** 1 for each lit nerve. */
  nerves: Uint8Array;
  /** 1 for each lit lobe, in LOBES order. */
  lobes: [number, number, number, number, number];
  /** The lowest lit nerve's level, which the cord is lit down to; -1 when no nerve is lit. */
  deepest: number;
  /** The lit entries that sit on a nerve. */
  onNerves: number;
  /** The lit areas' names, biggest lobe first. */
  areaNames: string[];
}

/** What a set of lit entries lights: their nerves, the lobes of their areas, and the cord down to the lowest nerve. */
export function lightModel(model: NeuralModel, ids: Set<number> | null): NeuralLight {
  const nerves = new Uint8Array(NERVES);
  const lobes: NeuralLight['lobes'] = [0, 0, 0, 0, 0];
  let deepest = -1;
  let onNerves = 0;
  if (ids) {
    for (const id of ids) {
      const n = model.nerveOf.get(id);
      if (n !== undefined) {
        nerves[n] = 1;
        deepest = Math.max(deepest, nerveLevel(n));
        onNerves++;
      }
      const lobe = model.lobeOf.get(id);
      if (lobe !== undefined) lobes[lobe] = 1;
    }
  }
  const areaNames = model.areas.filter((_, i) => lobes[i]).map((a) => a.name);
  return { nerves, lobes, deepest, onNerves, areaNames };
}

/**
 * Which entry each of a nerve's `slots` points shows, or -1 for none. Lit entries come first and are spread evenly
 * along the nerve, so they never bunch at its root; the rest fill the gaps, newest first.
 */
export function fillSlots(entries: readonly number[], lit: Set<number> | null, slots: number): number[] {
  const out = new Array<number>(slots).fill(-1);
  if (!slots || !entries.length) return out;
  const matches = lit ? entries.filter((id) => lit.has(id)) : [];
  const rest = lit ? entries.filter((id) => !lit.has(id)) : entries;
  const m = Math.min(matches.length, slots);
  for (let k = 0; k < m; k++) out[Math.min(slots - 1, Math.floor(((k + 0.5) * slots) / m))] = matches[k]!;
  let r = 0;
  // Spread the others too, so a small hub's few points run the length of its nerve rather than only its root.
  const free = out.map((v, i) => (v < 0 ? i : -1)).filter((i) => i >= 0);
  const take = Math.min(rest.length, free.length);
  for (let k = 0; k < take; k++) out[free[Math.floor((k * free.length) / take)]!] = rest[r++]!;
  return out;
}
