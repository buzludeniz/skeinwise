// The Galaxy view's model: the record as two galaxies falling into each other, and the physics that moves them. Every
// drawn entry is one star. The record splits in two: chats in one galaxy and notes (and files) in the other when it has
// enough of both, else its earlier half and its later half. A record too small for two galaxies of a few stars each is
// one galaxy, turning on its own. In each galaxy the spiral arms are its areas (folders).
// Newer entries shine brighter and sit close along their arm's crest; older ones are fainter and spread through the
// disk, as a real galaxy's young stars trace its arms and its old ones fill the rest.
//
// The physics is a restricted N-body simulation, the kind Toomre and Toomre used for the first tidal-tail pictures in
// 1972: each star is a test particle in the softened potentials of the two galaxies (a compact bulge with a black hole
// at its centre, and a wider halo), and only the two cores feel each other. Dynamical friction drags on the cores while
// their halos overlap, so instead of passing and parting for good they swing back and spiral in; the tails and the
// bridge between the galaxies come out of the arithmetic, not from a drawing. Integrated with leapfrog (drift, kick,
// drift) at a fixed step, so a cycle runs the same at any frame rate, and every cycle starts from a seeded random
// encounter: the same seed, the same collision.
//
// A cycle: the galaxies fall together, the first close pass throws out tails (about 7 s in), they swing out and back,
// the black holes spiral into one (30 to 50 s in), the merged galaxy settles for 24 s, and the cycle fades and a new
// encounter begins at another angle: a cycle runs 60 to 84 s. Pure data and arithmetic, no three.js, so it is tested on its own
// (test/web/galaxy-model.test.ts).

import type { BrainData } from '../types.ts';

// ---------------------------------------------------------------------------------------------------------------
// The record as two galaxies.

/** How the record was split: chats and notes, its earlier and later halves, or not at all (one galaxy). */
export type GalaxySplit = 'kind' | 'time' | 'one';

/** The most named arms a galaxy has; past it, the smallest areas share the last arm, as Other. */
export const ARMS = 5;
/** The smaller side of a chats and notes split must hold at least this share of the entries, else time splits it. */
export const MIN_SHARE = 0.08;
/** The fewest stars a galaxy of two may have: a record that can't give both this many is one galaxy. */
export const MIN_GALAXY = 3;

export interface GalaxyArm {
  name: string;
  /** Stars on this arm. */
  count: number;
}

export interface GalaxySide {
  name: string;
  /** Stars in this galaxy. */
  count: number;
  /** Its areas, biggest first, as arms. */
  arms: GalaxyArm[];
}

export interface GalaxyModel {
  split: GalaxySplit;
  /** For a time split: the time (ms) the later galaxy starts at. */
  splitAt: number;
  /** The two galaxies; for one galaxy, the second is empty (no name, no stars, no arms). */
  galaxies: [GalaxySide, GalaxySide];
  /** Per star, in the record's order: the entry's id, its galaxy (0 or 1), its arm, and its age (0 newest to 1 oldest
   * in its galaxy). */
  ids: number[];
  galaxy: Uint8Array;
  arm: Uint8Array;
  age: Float32Array;
  /** Entry id to star. */
  starOf: Map<number, number>;
  /** Entries in the record (more than the stars when the record is past the 20,000 drawn). */
  total: number;
}

/** Splits the record into two galaxies (or keeps it as one) and its areas into their arms. */
export function buildGalaxyModel(brain: BrainData): GalaxyModel {
  const pts = brain.points;
  const n = pts.length;
  const chats = pts.reduce((k, p) => k + (p[1] === 0 ? 1 : 0), 0);
  const notes = pts.reduce((k, p) => k + (p[1] === 1 ? 1 : 0), 0);
  const files = n - chats - notes;
  const split: GalaxySplit = Math.min(chats, n - chats) >= Math.max(MIN_GALAXY, Math.ceil(MIN_SHARE * n)) ? 'kind' : n >= 2 * MIN_GALAXY ? 'time' : 'one';
  const galaxy = new Uint8Array(n);
  let splitAt = 0;
  if (split === 'kind') for (let i = 0; i < n; i++) galaxy[i] = pts[i]![1] === 0 ? 0 : 1;
  else if (split === 'time') {
    // The earlier half and the later half, by rank: oldest first (an entry without a time first of all), ties by id,
    // so entries that share a time still split evenly. The later galaxy starts at its first entry's time.
    const order = pts.map((_, i) => i).sort((a, b) => timeOf(pts[a]!) - timeOf(pts[b]!) || pts[a]![0] - pts[b]![0]);
    const half = Math.floor(n / 2);
    for (let r = half; r < n; r++) galaxy[order[r]!] = 1;
    splitAt = timeOf(pts[order[half]!]!);
    if (!Number.isFinite(splitAt)) splitAt = 0;
  }
  const kinds = files === 0 ? 'Notes' : notes === 0 ? 'Files' : 'Notes and files';
  const names: [string, string] = split === 'kind' ? ['Chats', kinds] : split === 'time' ? ['Earlier', 'Later'] : ['The record', ''];

  const arm = new Uint8Array(n);
  const age = new Float32Array(n);
  const sides = names.map((name, g) => {
    const mine: number[] = [];
    for (let i = 0; i < n; i++) if (galaxy[i] === g) mine.push(i);
    // Arms: the galaxy's biggest areas; past ARMS, the smallest share the last arm as Other.
    const counts = new Map<number, number>();
    for (const i of mine) counts.set(pts[i]![5], (counts.get(pts[i]![5]) ?? 0) + 1);
    const areaName = (f: number) => brain.folders[f] ?? 'No area';
    const ranked = [...counts].sort((a, b) => b[1] - a[1] || areaName(a[0]).localeCompare(areaName(b[0])));
    const armOfFolder = new Map<number, number>();
    const arms: GalaxyArm[] = [];
    ranked.forEach(([f, count], rank) => {
      const a = Math.min(rank, ARMS - 1);
      armOfFolder.set(f, a);
      if (rank < ARMS - 1 || ranked.length === ARMS) arms.push({ name: areaName(f), count });
      else if (rank === ARMS - 1) arms.push({ name: 'Other', count });
      else arms[a]!.count += count;
    });
    for (const i of mine) arm[i] = armOfFolder.get(pts[i]![5]) ?? 0;
    // Age: the newest entry 0, the oldest 1.
    const order = [...mine].sort((a, b) => pts[b]![7] - pts[a]![7] || pts[b]![0] - pts[a]![0]);
    order.forEach((i, rank) => (age[i] = order.length > 1 ? rank / (order.length - 1) : 0));
    return { name, count: mine.length, arms };
  }) as [GalaxySide, GalaxySide];

  const ids = pts.map((p) => p[0]);
  return {
    split,
    splitAt,
    galaxies: sides,
    ids,
    galaxy,
    arm,
    age,
    starOf: new Map(ids.map((id, i) => [id, i])),
    total: brain.total ?? n,
  };
}

/** An entry's time for ordering; one without a time (sent as null) comes first. */
const timeOf = (p: BrainData['points'][number]) => (typeof p[7] === 'number' && Number.isFinite(p[7]) ? p[7] : -Infinity);

/**
 * What changed between two models of the record, for the scene: 'shape' when the stars are not the same entries in
 * the same order in the same galaxies (an entry added or removed, a new sample past the cap, an entry moving galaxy),
 * so the collision must start again; 'places' when they are, but an entry's area or age moved (organising, a hub's
 * edit, an entry's date), which changes where its star starts and its colour; 'none' when nothing the physics or the
 * colours read changed (a title, a label).
 */
export function modelChange(a: GalaxyModel, b: GalaxyModel): 'none' | 'places' | 'shape' {
  const n = a.ids.length;
  if (a.split !== b.split || n !== b.ids.length) return 'shape';
  for (let i = 0; i < n; i++) if (a.ids[i] !== b.ids[i] || a.galaxy[i] !== b.galaxy[i]) return 'shape';
  for (let g = 0; g < 2; g++) if (a.galaxies[g as 0 | 1].arms.length !== b.galaxies[g as 0 | 1].arms.length) return 'places';
  for (let g = 0; g < 2; g++) {
    const x = a.galaxies[g as 0 | 1].arms;
    const y = b.galaxies[g as 0 | 1].arms;
    for (let k = 0; k < x.length; k++) if (x[k]!.count !== y[k]!.count) return 'places';
  }
  for (let i = 0; i < n; i++) if (a.arm[i] !== b.arm[i] || a.age[i] !== b.age[i]) return 'places';
  return 'none';
}

export interface GalaxyLight {
  /** Lit stars in each galaxy. */
  perGalaxy: [number, number];
  /** Lit stars on each arm, per galaxy. */
  perArm: [number[], number[]];
  /** The lit entries that are drawn as stars. */
  stars: number;
}

/** What a set of lit entries lights: how many stars in each galaxy and on each arm. */
export function lightGalaxy(model: GalaxyModel, ids: Set<number> | null): GalaxyLight {
  const perGalaxy: [number, number] = [0, 0];
  const perArm: [number[], number[]] = [model.galaxies[0].arms.map(() => 0), model.galaxies[1].arms.map(() => 0)];
  let stars = 0;
  if (ids) {
    for (const id of ids) {
      const s = model.starOf.get(id);
      if (s === undefined) continue;
      const g = model.galaxy[s]! as 0 | 1;
      perGalaxy[g] += 1;
      const row = perArm[g];
      row[model.arm[s]!] = (row[model.arm[s]!] ?? 0) + 1;
      stars++;
    }
  }
  return { perGalaxy, perArm, stars };
}

// ---------------------------------------------------------------------------------------------------------------
// Seeded randomness.

/** A small, fast seeded generator (mulberry32): the same seed gives the same numbers. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A well-mixed 32-bit hash of an integer, for numbers that belong to one entry whatever the cycle. */
export function hash32(x: number): number {
  let h = (x | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** A standard normal number from two uniform ones (Box and Muller). */
const gauss = (u: number, v: number) => Math.sqrt(-2 * Math.log(Math.max(1e-9, u))) * Math.cos(2 * Math.PI * v);

// ---------------------------------------------------------------------------------------------------------------
// The physics. Units: G = 1; a galaxy is about 2 across and weighs about 1.6.

/** Each galaxy's bulge and black hole: a Plummer sphere this heavy and this soft. */
export const BULGE_M = 0.38;
export const BULGE_EPS = 0.2;
/** Each galaxy's halo: a wider Plummer sphere. */
export const HALO_M = 1.2;
export const HALO_A = 1.45;
/** The cores attract each other as Plummer spheres of the whole galaxy's mass, this soft. */
export const CORE_A = 0.75;
/** Dynamical friction: how hard the halos drag on the cores' relative motion where they overlap, and over what size. */
export const DRAG = 0.38;
export const DRAG_A = 2.0;
/** Simulation time per second of real time, and steps per real second. */
export const SIM_RATE = 0.95;
export const STEPS_PER_SECOND = 120;
export const DT = SIM_RATE / STEPS_PER_SECOND;
/** A cycle, in real seconds: the collision, then the merged galaxy settles for SETTLE_SECONDS, fades out, and a new
 * one fades in. However the encounter goes, a cycle lasts between the shortest and the longest. */
export const SETTLE_SECONDS = 24;
export const CYCLE_MIN_SECONDS = 60;
export const CYCLE_MAX_SECONDS = 84;
export const FADE_IN_SECONDS = 2;
export const FADE_OUT_SECONDS = 3;
export const CYCLE_STEPS = CYCLE_MAX_SECONDS * STEPS_PER_SECOND;
/** Where the galaxies start apart. */
export const START_APART = 7.2;
/** Closer than this, the two black holes are drawn as one. */
export const MERGED_APART = 0.09;
/** The still frame shown with Reduce motion on, or on a software renderer: this far into the first cycle, a few
 * seconds after the first close pass, when the tails are long and the bridge still joins the two. */
export const STILL_SECONDS = 12.5;

export interface Encounter {
  seed: number;
  /** Each core's bulge and halo masses (heavier for the bigger galaxy), and its disk's radius. */
  bulge: [number, number];
  halo: [number, number];
  radius: [number, number];
  /** Each disk's spin axis (unit vector). */
  spin: [[number, number, number], [number, number, number]];
  /** The cores' positions and velocities: x, y, z, vx, vy, vz for core 0 then core 1. */
  cores: Float64Array;
  /** The planned closest approach. */
  pericentre: number;
}

const cross = (a: number[], b: number[]): [number, number, number] => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
const norm = (a: number[]): [number, number, number] => {
  const l = Math.hypot(a[0]!, a[1]!, a[2]!) || 1;
  return [a[0]! / l, a[1]! / l, a[2]! / l];
};

/**
 * A seeded encounter: the orbit's orientation, how close the first pass comes, and how each disk is tilted to it. One
 * disk always turns the same way as the orbit (prograde), which throws out the long tails; the other is tilted steeply,
 * or now and then turns against it, which spreads it into a fan instead.
 * The orbit lies in the y = 0 plane (the view looks down on it at an angle) but starts from a different side each time.
 * With one galaxy (a share of 0 on one side), there is no encounter: the empty side weighs nothing and both cores sit
 * still at the centre, so the one galaxy turns on its own, its disk tilted as a prograde one would be.
 */
export function encounter(seed: number, shares: [number, number] = [0.5, 0.5]): Encounter {
  const r = seeded(hash32(seed + 1013));
  const lone = shares[0] <= 0 ? 1 : shares[1] <= 0 ? 0 : -1;
  const mass = shares.map((s, g) => (lone < 0 ? 0.78 + 0.44 * Math.min(1, Math.max(0, s)) : g === lone ? 1.22 : 0)) as [number, number];
  const bulge: [number, number] = [BULGE_M * mass[0], BULGE_M * mass[1]];
  const halo: [number, number] = [HALO_M * mass[0], HALO_M * mass[1]];
  const disk = (s: number) => Math.min(2.1, Math.max(1.15, 1.2 + 0.62 * Math.sqrt(Math.max(0, s) / 0.5)));
  const radius = shares.map((s) => disk(lone < 0 ? s : 1)) as [number, number];
  const M = bulge[0] + bulge[1] + halo[0] + halo[1];
  const pericentre = 1.55 + r() * 0.55;
  // A nearly parabolic orbit in the softened potential, slightly bound so the second pass comes back in time.
  const D = START_APART;
  const v = Math.sqrt((2 * M) / Math.sqrt(D * D + CORE_A * CORE_A)) * 0.97;
  const vt = Math.min(v * 0.98, Math.sqrt(2 * M * pericentre) / D);
  const vr = -Math.sqrt(Math.max(0, v * v - vt * vt));
  const phi = r() * Math.PI * 2;
  const sense = r() < 0.5 ? 1 : -1; // which way round the orbit runs
  const ux = Math.cos(phi);
  const uz = Math.sin(phi);
  // Relative position (core 1 from core 0) and velocity, in the y = 0 plane; the tangent turns the orbit by `sense`.
  const rel = [D * ux, 0, D * uz, vr * ux - sense * vt * uz, 0, vr * uz + sense * vt * ux];
  const orbitAxis = norm(cross([rel[0]!, 0, rel[2]!], [rel[3]!, 0, rel[5]!]));
  const m0 = bulge[0] + halo[0];
  const m1 = bulge[1] + halo[1];
  const f0 = -m1 / (m0 + m1);
  const f1 = m0 / (m0 + m1);
  const cores = new Float64Array(12);
  for (let k = 0; k < 6; k++) {
    cores[k] = rel[k]! * f0;
    cores[6 + k] = rel[k]! * f1;
  }
  // Disk tilts: one prograde within 35 degrees of the orbit's plane, the other steep, or retrograde one time in four.
  const pro = r() < 0.5 ? 0 : 1;
  const tilt = (deg: number, around: number): [number, number, number] => {
    const i = (deg * Math.PI) / 180;
    // Rotate the orbit's axis by i about a line in the orbit's plane at angle `around`.
    const k = [Math.cos(around), 0, Math.sin(around)];
    const a = orbitAxis;
    const kxa = cross(k, a);
    const kda = k[0]! * a[0] + k[1]! * a[1] + k[2]! * a[2];
    return norm([0, 1, 2].map((j) => a[j]! * Math.cos(i) + kxa[j]! * Math.sin(i) + k[j]! * kda * (1 - Math.cos(i))));
  };
  const spinPro = tilt(8 + r() * 27, r() * Math.PI * 2);
  const other = r() < 0.25 ? 122 + r() * 28 : 38 + r() * 26;
  const spinOther = tilt(other, r() * Math.PI * 2);
  const spin: Encounter['spin'] = pro === 0 ? [spinPro, spinOther] : [spinOther, spinPro];
  if (lone >= 0) {
    cores.fill(0);
    return { seed, bulge, halo, radius, spin: [spinPro, spinPro], cores, pericentre: 0 };
  }
  return { seed, bulge, halo, radius, spin, cores, pericentre };
}

/** The pull on a test particle at (dx, dy, dz) from a core, as a factor of (dx, dy, dz): bulge plus halo. */
const pull = (r2: number, mb: number, mh: number) => {
  const s1 = r2 + BULGE_EPS * BULGE_EPS;
  const s2 = r2 + HALO_A * HALO_A;
  return mb / (s1 * Math.sqrt(s1)) + mh / (s2 * Math.sqrt(s2));
};

/** The speed of a circular orbit at radius r in one galaxy's own potential. */
export const circularSpeed = (r: number, mb: number, mh: number) => r * Math.sqrt(pull(r * r, mb, mh));

export interface GalaxySim {
  enc: Encounter;
  n: number;
  pos: Float32Array;
  vel: Float32Array;
  cores: Float64Array;
  steps: number;
  /** The step the black holes became one, or -1. */
  mergedAt: number;
}

/**
 * The stars' starting places and speeds for an encounter. A star's own numbers (its radius, its place across its arm,
 * its height) come from its entry's id, so it sits in the same place in its galaxy every cycle; the encounter turns
 * and moves the galaxies.
 */
export function startSim(model: Pick<GalaxyModel, 'ids' | 'galaxy' | 'arm' | 'age' | 'galaxies'>, enc: Encounter): GalaxySim {
  const n = model.ids.length;
  const pos = new Float32Array(n * 3);
  const vel = new Float32Array(n * 3);
  const frames = enc.spin.map((s) => {
    const helper = Math.abs(s[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const e1 = norm(cross(helper, s));
    const e2 = cross(s, e1);
    return { e1, e2, s };
  });
  const pitch = Math.tan((24 * Math.PI) / 180);
  for (let i = 0; i < n; i++) {
    const g = model.galaxy[i]!;
    const R = enc.radius[g]!;
    const slots = Math.max(2, model.galaxies[g]!.arms.length);
    const h = hash32(model.ids[i]!);
    const r = seeded(h);
    const age = model.age[i]!;
    const single = model.galaxies[g]!.arms.length < 2;
    const slot = single ? (r() < 0.5 ? 0 : 1) : model.arm[i]!;
    // An exponential disk, cut at R, kept off the black hole.
    const sc = 0.34;
    const u = r();
    const x = -sc * Math.log(1 - u * (1 - Math.exp(-1 / sc)));
    const rad = R * (0.1 + 0.9 * x);
    // Along a logarithmic spiral from the arm's root, spread across it more for older entries.
    const spread = (0.1 + 0.55 * age * age) * gauss(r(), r());
    const theta = (2 * Math.PI * slot) / slots + Math.log(rad / (0.25 * R)) / pitch + spread;
    const height = 0.035 * R * (0.6 + age) * gauss(r(), r());
    const { e1, e2, s } = frames[g]!;
    const c = Math.cos(theta);
    const sn = Math.sin(theta);
    const o = g * 6;
    for (let k = 0; k < 3; k++) pos[i * 3 + k] = enc.cores[o + k]! + rad * (c * e1[k]! + sn * e2[k]!) + height * s[k]!;
    // A circular orbit about its own core, the way the disk turns, with a little scatter.
    const vc = circularSpeed(rad, enc.bulge[g]!, enc.halo[g]!) * (1 + 0.04 * gauss(r(), r()));
    const vz = 0.03 * vc * gauss(r(), r());
    for (let k = 0; k < 3; k++) vel[i * 3 + k] = enc.cores[o + 3 + k]! + vc * (-sn * e1[k]! + c * e2[k]!) + vz * s[k]!;
  }
  // Cores that start as one (a lone galaxy) are merged from the first step, so nothing flashes as they "meet".
  return { enc, n, pos, vel, cores: Float64Array.from(enc.cores), steps: 0, mergedAt: apart(enc.cores) < MERGED_APART ? 0 : -1 };
}

/** How far apart the two cores are. */
export const apart = (cores: Float64Array) => Math.hypot(cores[6]! - cores[0]!, cores[7]! - cores[1]!, cores[8]! - cores[2]!);

/** Moves the two cores by one step: their pull on each other and the drag while their halos overlap. */
function stepCores(c: Float64Array, enc: Encounter, mid: Float64Array) {
  const h = DT / 2;
  for (let k = 0; k < 3; k++) {
    c[k] = c[k]! + c[3 + k]! * h;
    c[6 + k] = c[6 + k]! + c[9 + k]! * h;
  }
  mid.set(c);
  const dx = c[6]! - c[0]!;
  const dy = c[7]! - c[1]!;
  const dz = c[8]! - c[2]!;
  const r2 = dx * dx + dy * dy + dz * dz;
  const s = r2 + CORE_A * CORE_A;
  const f = 1 / (s * Math.sqrt(s));
  const m0 = enc.bulge[0] + enc.halo[0];
  const m1 = enc.bulge[1] + enc.halo[1];
  // Dynamical friction slows the relative motion in proportion to how much the halos overlap; both cores share it by
  // mass, so the pair's centre stays put.
  const rho = (1 + r2 / (DRAG_A * DRAG_A)) ** -2.5;
  const drag = DRAG * rho * DT;
  const rv = [c[9]! - c[3]!, c[10]! - c[4]!, c[11]! - c[5]!];
  const d = [dx, dy, dz];
  for (let k = 0; k < 3; k++) {
    c[3 + k] = c[3 + k]! + m1 * f * d[k]! * DT + (m1 / (m0 + m1)) * drag * rv[k]!;
    c[9 + k] = c[9 + k]! - m0 * f * d[k]! * DT - (m0 / (m0 + m1)) * drag * rv[k]!;
  }
  for (let k = 0; k < 3; k++) {
    c[k] = c[k]! + c[3 + k]! * h;
    c[6 + k] = c[6 + k]! + c[9 + k]! * h;
  }
}

const midCores = new Float64Array(12);

/** Advances the cores only (no stars), for the tests and for finding a cycle's moments. */
export function stepCoresOnly(c: Float64Array, enc: Encounter, steps: number) {
  for (let k = 0; k < steps; k++) stepCores(c, enc, midCores);
}

/** Advances the simulation by some steps: drift, kick, drift, each star in the pull of both cores. */
export function stepSim(sim: GalaxySim, steps: number) {
  const { pos, vel, n, enc } = sim;
  const h = DT / 2;
  const mb0 = enc.bulge[0];
  const mh0 = enc.halo[0];
  const mb1 = enc.bulge[1];
  const mh1 = enc.halo[1];
  for (let k = 0; k < steps; k++) {
    stepCores(sim.cores, enc, midCores);
    const ax = midCores[0]!;
    const ay = midCores[1]!;
    const az = midCores[2]!;
    const bx = midCores[6]!;
    const by = midCores[7]!;
    const bz = midCores[8]!;
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      let x = pos[j]!;
      let y = pos[j + 1]!;
      let z = pos[j + 2]!;
      let vx = vel[j]!;
      let vy = vel[j + 1]!;
      let vz = vel[j + 2]!;
      x += vx * h;
      y += vy * h;
      z += vz * h;
      let dx = x - ax;
      let dy = y - ay;
      let dz = z - az;
      let f = pull(dx * dx + dy * dy + dz * dz, mb0, mh0) * DT;
      vx -= dx * f;
      vy -= dy * f;
      vz -= dz * f;
      dx = x - bx;
      dy = y - by;
      dz = z - bz;
      f = pull(dx * dx + dy * dy + dz * dz, mb1, mh1) * DT;
      vx -= dx * f;
      vy -= dy * f;
      vz -= dz * f;
      pos[j] = x + vx * h;
      pos[j + 1] = y + vy * h;
      pos[j + 2] = z + vz * h;
      vel[j] = vx;
      vel[j + 1] = vy;
      vel[j + 2] = vz;
    }
    sim.steps++;
    if (sim.mergedAt < 0 && apart(sim.cores) < MERGED_APART) sim.mergedAt = sim.steps;
  }
}

/** A cycle's moments, in real seconds from its start: the first close pass and when the black holes become one. */
export function cycleMoments(enc: Encounter): { firstPass: number; merged: number; closest: number } {
  const c = Float64Array.from(enc.cores);
  let prev = apart(c);
  let falling = true;
  let firstPass = -1;
  let merged = -1;
  let closest = prev;
  for (let s = 1; s <= CYCLE_STEPS; s++) {
    stepCores(c, enc, midCores);
    const d = apart(c);
    if (firstPass < 0) {
      if (falling && d > prev) {
        firstPass = (s - 1) / STEPS_PER_SECOND;
        closest = prev;
      }
      falling = d <= prev;
    }
    if (merged < 0 && d < MERGED_APART) merged = s / STEPS_PER_SECOND;
    prev = d;
  }
  return { firstPass, merged, closest };
}

/** The seed of a cycle: the record's size and the cycle's number, so a record replays the same collisions. */
export const cycleSeed = (cycle: number, stars: number) => hash32(cycle * 7919 + stars);

/** Each galaxy's share of the stars, which sets its size and weight. */
export const sharesOf = (model: Pick<GalaxyModel, 'galaxies'>): [number, number] => {
  const a = model.galaxies[0].count;
  const b = model.galaxies[1].count;
  return a + b ? [a / (a + b), b / (a + b)] : [0.5, 0.5];
};

/** How long a cycle runs, in real seconds: until the merged galaxy has settled, within the shortest and longest. */
export function cycleSeconds(enc: Encounter): number {
  const { merged } = cycleMoments(enc);
  return Math.round(Math.min(CYCLE_MAX_SECONDS, Math.max(CYCLE_MIN_SECONDS, (merged < 0 ? CYCLE_MAX_SECONDS : merged) + SETTLE_SECONDS)));
}

/** The stars a galaxy's model gives startSim: an entry's id, galaxy, arm and age. */
export type StarSource = Pick<GalaxyModel, 'ids' | 'galaxy' | 'arm' | 'age' | 'galaxies'>;

/**
 * The glow between the stars: as many test particles as asked, not entries, in the same disks and on the same arms (by
 * each arm's share of its galaxy), moved by the same physics, so the disks and the tails show as light rather than as
 * scattered points. Each galaxy gets a share by the square root of its stars', so a small galaxy still glows. Ids are
 * negative, so they never meet an entry's.
 */
export function buildGas(model: StarSource, count: number): StarSource {
  const [s0, s1] = sharesOf(model);
  const w0 = model.galaxies[0].count ? Math.sqrt(s0) : 0;
  const w1 = model.galaxies[1].count ? Math.sqrt(s1) : 0;
  const n0 = w0 + w1 ? Math.round((count * w0) / (w0 + w1)) : 0;
  const n = w0 + w1 ? count : 0;
  const ids: number[] = [];
  const galaxy = new Uint8Array(n);
  const arm = new Uint8Array(n);
  const age = new Float32Array(n);
  const r = seeded(0x6a5);
  for (let i = 0; i < n; i++) {
    // Spread evenly, so any first part of the gas (a lower quality draws half) holds both galaxies in their shares.
    const g = Math.floor(((i + 1) * n0) / n) > Math.floor((i * n0) / n) ? 0 : 1;
    ids.push(-(i + 1));
    galaxy[i] = g;
    // An arm by its share of the galaxy's stars.
    const arms = model.galaxies[g].arms;
    const total = arms.reduce((k, a) => k + a.count, 0);
    let pick = r() * total;
    let a = 0;
    while (a < arms.length - 1 && pick >= arms[a]!.count) pick -= arms[a++]!.count;
    arm[i] = a;
    // Most of the gas lies along the arms; some fills the disk between them.
    age[i] = r() ** 1.6;
  }
  return { ids, galaxy, arm, age, galaxies: model.galaxies };
}
