// The Galaxy view's model (web/src/galaxy/model.ts): how the record splits into two galaxies (or stays one), which arm
// each area takes, that an encounter is the same for the same seed, that the physics brings the two cores together
// inside a cycle, the glow's particles that ride along with the stars, and what a new copy of the record changed.

import { describe, expect, it } from 'vitest';
import type { BrainData, BrainPoint } from '../../src/server/queries.ts';
import {
  apart,
  ARMS,
  buildGalaxyModel,
  buildGas,
  CYCLE_MAX_SECONDS,
  CYCLE_MIN_SECONDS,
  cycleMoments,
  cycleSeconds,
  cycleSeed,
  encounter,
  lightGalaxy,
  MERGED_APART,
  MIN_GALAXY,
  modelChange,
  seeded,
  sharesOf,
  startSim,
  START_APART,
  STEPS_PER_SECOND,
  stepSim,
} from '../../web/src/galaxy/model.ts';

const t = (iso: string) => Date.parse(iso);
const brain = (points: BrainPoint[], folders: string[]): BrainData => ({
  kinds: ['message', 'note', 'file'],
  speakers: ['you', 'assistant'],
  sources: [{ id: 1, label: 'Chats', kind: 'chat' }],
  folders,
  projects: [],
  threads: {},
  points,
  links: [],
  hubs: [],
  organiser: true,
});

const mixed = brain(
  [
    [1, 0, 0, 1, 3, 0, -1, t('2025-03-02T10:00:00Z'), 'How deep?'],
    [2, 0, 1, 1, 3, 0, -1, t('2025-03-02T10:01:00Z'), 'About 3 cm'],
    [3, 0, 0, 1, 3, 2, -1, t('2025-03-01T09:00:00Z'), 'Invoices'],
    [4, 1, 0, 1, 0, 0, -1, t('2025-04-01T00:00:00Z'), 'Garden plan'],
    [5, 1, 0, 1, 0, 0, -1, t('2025-05-01T00:00:00Z'), 'Seeds'],
    [6, 2, 0, 1, 0, 1, -1, t('2025-06-01T00:00:00Z'), 'Scan'],
  ],
  ['Garden', 'Inbox', 'Work'],
);

/** A record of n entries over the given folders, chats every `chatEvery`th (0 for none), a day apart. */
function many(n: number, folders: number, chatEvery: number): BrainData {
  const pts: BrainPoint[] = [];
  for (let i = 0; i < n; i++) {
    const kind = chatEvery && i % chatEvery === 0 ? 0 : 1;
    pts.push([i + 1, kind, 0, 1, -1, i % folders, -1, t('2024-01-01T00:00:00Z') + i * 86_400_000, `Entry ${i + 1}`]);
  }
  return brain(
    pts,
    Array.from({ length: folders }, (_, k) => `Area ${k + 1}`),
  );
}

describe('the Galaxy model', () => {
  it('splits chats from notes and files when the record has enough of both', () => {
    const m = buildGalaxyModel(mixed);
    expect(m.split).toBe('kind');
    expect(m.galaxies.map((g) => g.name)).toEqual(['Chats', 'Notes and files']);
    expect(m.galaxies.map((g) => g.count)).toEqual([3, 3]);
    expect([...m.galaxy]).toEqual([0, 0, 0, 1, 1, 1]);
    expect(m.ids).toEqual([1, 2, 3, 4, 5, 6]);
    expect(m.starOf.get(5)).toBe(4);
    expect(m.total).toBe(6);
  });

  it('names the second galaxy for what it holds', () => {
    const notesOnly = brain(
      [...mixed.points.filter((p) => p[1] !== 2), [7, 1, 0, 1, 0, 0, -1, t('2025-07-01T00:00:00Z'), 'Beds']],
      mixed.folders,
    );
    expect(buildGalaxyModel(notesOnly).galaxies[1].name).toBe('Notes');
  });

  it('splits by time when one kind is too small a share', () => {
    // 1 chat in 40: under the 8% the smaller side needs.
    const m = buildGalaxyModel(many(40, 3, 40));
    expect(m.split).toBe('time');
    expect(m.galaxies.map((g) => g.name)).toEqual(['Earlier', 'Later']);
    expect(m.galaxies[0].count + m.galaxies[1].count).toBe(40);
    expect(m.galaxies[0].count).toBe(20);
    // Everything in the later galaxy is on or after the split, everything in the earlier before it.
    for (let i = 0; i < 40; i++) expect(m.galaxy[i]).toBe(many(40, 3, 40).points[i]![7] >= m.splitAt ? 1 : 0);
    // With no chats at all, the same.
    expect(buildGalaxyModel(many(40, 3, 0)).split).toBe('time');
  });

  it('splits by rank, so entries that share a time still make two even halves', () => {
    // Ten notes at one moment: a split at the median time put all ten in the later galaxy.
    const same = many(10, 2, 0);
    for (const p of same.points) p[7] = t('2025-01-01T00:00:00Z');
    const m = buildGalaxyModel(same);
    expect(m.split).toBe('time');
    expect(m.galaxies.map((g) => g.count)).toEqual([5, 5]);
    expect(m.splitAt).toBe(t('2025-01-01T00:00:00Z'));
    // Ties go by id: the five oldest ids are the earlier galaxy.
    expect([...m.galaxy]).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1, 1]);
    // An odd number gives the later galaxy the extra one, and an entry without a time counts as oldest.
    const odd = many(9, 2, 0);
    odd.points[8]![7] = null as unknown as number;
    const o = buildGalaxyModel(odd);
    expect(o.galaxies.map((g) => g.count)).toEqual([4, 5]);
    expect(o.galaxy[8]).toBe(0);
    expect(o.splitAt).toBe(odd.points[3]![7]);
  });

  it('draws a record too small for two galaxies as one', () => {
    for (const n of [1, 2, 2 * MIN_GALAXY - 1]) {
      const m = buildGalaxyModel(many(n, 2, 0));
      expect(m.split, `${n} entries`).toBe('one');
      expect(m.galaxies[0].count).toBe(n);
      expect(m.galaxies[1]).toEqual({ name: '', count: 0, arms: [] });
      expect([...m.galaxy].every((g) => g === 0)).toBe(true);
      expect(sharesOf(m)).toEqual([1, 0]);
    }
    // Enough for two of MIN_GALAXY each: a time split.
    const two = buildGalaxyModel(many(2 * MIN_GALAXY, 2, 0));
    expect(two.split).toBe('time');
    expect(two.galaxies.map((g) => g.count)).toEqual([MIN_GALAXY, MIN_GALAXY]);
    // A kind split needs MIN_GALAXY on each side too: 2 chats and 3 notes are one galaxy.
    expect(buildGalaxyModel(brain(mixed.points.slice(1, 6), mixed.folders)).split).toBe('one');
    expect(buildGalaxyModel(mixed).split).toBe('kind');
  });

  it('turns one galaxy on its own: no second core, no collision, merged from the start', () => {
    const m = buildGalaxyModel(many(5, 2, 0));
    const enc = encounter(cycleSeed(0, 5), sharesOf(m));
    expect([...enc.cores].every((v) => v === 0)).toBe(true);
    expect(enc.bulge[1] + enc.halo[1]).toBe(0);
    const sim = startSim(m, enc);
    expect(sim.mergedAt).toBe(0);
    stepSim(sim, Math.round(20 * STEPS_PER_SECOND));
    expect(apart(sim.cores)).toBe(0);
    expect(Math.hypot(sim.cores[0]!, sim.cores[1]!, sim.cores[2]!)).toBe(0);
    for (const v of sim.pos) expect(Number.isFinite(v)).toBe(true);
    // Its stars stay in their disk round the one core.
    for (let i = 0; i < sim.n; i++) expect(Math.hypot(sim.pos[i * 3]!, sim.pos[i * 3 + 1]!, sim.pos[i * 3 + 2]!)).toBeLessThan(4);
    // And all of the glow is in it.
    expect(buildGas(m, 200).galaxy.every((g) => g === 0)).toBe(true);
  });

  it('tells the scene whether a new copy of the record changed its stars', () => {
    const base = many(60, 4, 3);
    const a = buildGalaxyModel(base);
    const copy = (f: (p: BrainPoint, i: number) => BrainPoint) => buildGalaxyModel(brain(base.points.map(f), base.folders));
    // The same record again, or only titles changed: nothing the scene draws.
    expect(modelChange(a, buildGalaxyModel(base))).toBe('none');
    expect(modelChange(a, copy((p) => [...p.slice(0, 8), `${p[8]} (renamed)`] as BrainPoint))).toBe('none');
    // An entry moved to another area: the same stars, in new places.
    expect(modelChange(a, copy((p, i) => (i === 5 ? ([...p.slice(0, 5), (p[5] + 1) % 4, ...p.slice(6)] as BrainPoint) : p)))).toBe('places');
    // An entry added, or one changing galaxy (a note made a chat): new stars.
    const added = brain([...base.points, [999, 1, 0, 1, -1, 0, -1, t('2026-01-01T00:00:00Z'), 'New']], base.folders);
    expect(modelChange(a, buildGalaxyModel(added))).toBe('shape');
    expect(modelChange(a, copy((p, i) => (i === 1 ? ([p[0], 0, ...p.slice(2)] as BrainPoint) : p)))).toBe('shape');
  });

  it('makes each galaxy’s biggest areas its arms, the rest sharing Other', () => {
    // 70 notes over 8 areas, no chats: a time split, each half over all 8 areas.
    const m = buildGalaxyModel(many(70, 8, 0));
    for (const g of m.galaxies) {
      expect(g.arms).toHaveLength(ARMS);
      expect(g.arms.at(-1)!.name).toBe('Other');
      expect(g.arms.reduce((k, a) => k + a.count, 0)).toBe(g.count);
      for (let a = 1; a < ARMS - 1; a++) expect(g.arms[a - 1]!.count).toBeGreaterThanOrEqual(g.arms[a]!.count);
    }
    for (let i = 0; i < m.ids.length; i++) expect(m.arm[i]).toBeLessThan(ARMS);
    // Exactly ARMS areas: no Other.
    const five = buildGalaxyModel(many(50, ARMS, 0));
    expect(five.galaxies[0].arms.map((a) => a.name)).not.toContain('Other');
    // In the mixed record, the chats' arms are Garden (2) and Work (1).
    expect(buildGalaxyModel(mixed).galaxies[0].arms).toEqual([
      { name: 'Garden', count: 2 },
      { name: 'Work', count: 1 },
    ]);
  });

  it('ages each galaxy from its newest entry (0) to its oldest (1)', () => {
    const m = buildGalaxyModel(mixed);
    // Chats: 2 is newest, 3 oldest. Notes and files: 6 newest, 4 oldest.
    expect(m.age[1]).toBe(0);
    expect(m.age[2]).toBe(1);
    expect(m.age[5]).toBe(0);
    expect(m.age[3]).toBe(1);
  });

  it('counts what a search lights in each galaxy and on each arm', () => {
    const m = buildGalaxyModel(mixed);
    const lit = lightGalaxy(m, new Set([1, 2, 5, 99]));
    expect(lit.stars).toBe(3);
    expect(lit.perGalaxy).toEqual([2, 1]);
    expect(lit.perArm[0]).toEqual([2, 0]);
    expect(lightGalaxy(m, null).stars).toBe(0);
  });

  it('starts the same encounter from the same seed, and another from another', () => {
    const m = buildGalaxyModel(many(600, 4, 3));
    const a = startSim(m, encounter(cycleSeed(0, 600), sharesOf(m)));
    const b = startSim(m, encounter(cycleSeed(0, 600), sharesOf(m)));
    expect([...a.pos]).toEqual([...b.pos]);
    stepSim(a, 300);
    stepSim(b, 300);
    expect([...a.pos]).toEqual([...b.pos]);
    const c = startSim(m, encounter(cycleSeed(1, 600), sharesOf(m)));
    expect([...c.cores]).not.toEqual([...startSim(m, encounter(cycleSeed(0, 600), sharesOf(m))).cores]);
    // The two cores start far apart, in their centre-of-mass frame, and every star starts near its own core.
    expect(apart(a.cores)).toBeGreaterThan(0);
    const fresh = startSim(m, encounter(cycleSeed(0, 600), sharesOf(m)));
    expect(apart(fresh.cores)).toBeCloseTo(START_APART, 5);
    for (let i = 0; i < fresh.n; i++) {
      const g = m.galaxy[i]! * 6;
      const d = Math.hypot(fresh.pos[i * 3]! - fresh.cores[g]!, fresh.pos[i * 3 + 1]! - fresh.cores[g + 1]!, fresh.pos[i * 3 + 2]! - fresh.cores[g + 2]!);
      expect(d).toBeLessThan(2.6);
    }
  });

  it('keeps a star in its galaxy until the galaxies meet', () => {
    const m = buildGalaxyModel(many(400, 3, 2));
    const enc = encounter(7, sharesOf(m));
    const sim = startSim(m, enc);
    const r0 = Array.from({ length: sim.n }, (_, i) => {
      const g = m.galaxy[i]! * 6;
      return Math.hypot(sim.pos[i * 3]! - sim.cores[g]!, sim.pos[i * 3 + 1]! - sim.cores[g + 1]!, sim.pos[i * 3 + 2]! - sim.cores[g + 2]!);
    });
    stepSim(sim, Math.round(2 * STEPS_PER_SECOND));
    let drifted = 0;
    for (let i = 0; i < sim.n; i++) {
      const g = m.galaxy[i]! * 6;
      const r = Math.hypot(sim.pos[i * 3]! - sim.cores[g]!, sim.pos[i * 3 + 1]! - sim.cores[g + 1]!, sim.pos[i * 3 + 2]! - sim.cores[g + 2]!);
      if (Math.abs(r - r0[i]!) > 0.5) drifted++;
    }
    // Two seconds in, the disks still turn as disks: almost no star has left its orbit.
    expect(drifted / sim.n).toBeLessThan(0.05);
  });

  it('brings the cores through a first pass within 10 s and into one within a cycle, for every seed', () => {
    const rand = seeded(42);
    for (let k = 0; k < 16; k++) {
      const share = 0.5 + 0.42 * rand();
      const enc = encounter(cycleSeed(k, 1000 + k), [share, 1 - share]);
      const { firstPass, merged, closest } = cycleMoments(enc);
      expect(firstPass, `seed ${k}`).toBeGreaterThan(3);
      expect(firstPass, `seed ${k}`).toBeLessThanOrEqual(10);
      expect(closest, `seed ${k}`).toBeLessThan(2.5);
      expect(merged, `seed ${k}`).toBeGreaterThan(firstPass);
      expect(merged, `seed ${k}`).toBeLessThan(CYCLE_MAX_SECONDS);
      const len = cycleSeconds(enc);
      expect(len).toBeGreaterThanOrEqual(CYCLE_MIN_SECONDS);
      expect(len).toBeLessThanOrEqual(CYCLE_MAX_SECONDS);
      expect(len).toBeGreaterThan(merged);
    }
  });

  it('merges the black holes in the full simulation too', () => {
    const m = buildGalaxyModel(many(300, 3, 2));
    const enc = encounter(cycleSeed(0, 300), sharesOf(m));
    const sim = startSim(m, enc);
    stepSim(sim, Math.round(cycleSeconds(enc) * STEPS_PER_SECOND));
    expect(sim.mergedAt).toBeGreaterThan(0);
    expect(apart(sim.cores)).toBeLessThan(MERGED_APART * 2);
    for (const v of sim.pos) expect(Number.isFinite(v)).toBe(true);
  });

  it('spreads the glow over both galaxies and their arms, apart from the entries', () => {
    const m = buildGalaxyModel(many(600, 4, 3));
    const gas = buildGas(m, 3000);
    expect(gas.ids).toHaveLength(3000);
    // Never an entry's id: the glow can't be picked or lit.
    expect(gas.ids.every((id) => id < 0)).toBe(true);
    expect(new Set(gas.ids).size).toBe(3000);
    const count = (from: number, to: number, g: number) => gas.galaxy.subarray(from, to).reduce((k, v) => k + (v === g ? 1 : 0), 0);
    const all0 = count(0, 3000, 0);
    expect(all0).toBeGreaterThan(0);
    expect(all0).toBeLessThan(3000);
    // The first half (what a lower quality draws) holds both galaxies in the same shares.
    expect(Math.abs(count(0, 1500, 0) / 1500 - all0 / 3000)).toBeLessThan(0.01);
    for (let i = 0; i < 3000; i++) {
      expect(gas.arm[i]).toBeLessThan(m.galaxies[gas.galaxy[i] as 0 | 1].arms.length);
      expect(gas.age[i]).toBeGreaterThanOrEqual(0);
      expect(gas.age[i]).toBeLessThanOrEqual(1);
    }
    // The same every time, and its own physics starts like the stars'.
    expect([...buildGas(m, 3000).arm]).toEqual([...gas.arm]);
    const sim = startSim(gas, encounter(cycleSeed(0, 600), sharesOf(m)));
    expect(sim.n).toBe(3000);
    // A record of one entry has one galaxy, and all the glow goes to it.
    const one = buildGalaxyModel(brain(mixed.points.slice(0, 1), mixed.folders));
    expect(one.galaxies.map((g) => g.count)).toEqual([1, 0]);
    expect(buildGas(one, 100).galaxy.every((g) => g === 0)).toBe(true);
  });
});
