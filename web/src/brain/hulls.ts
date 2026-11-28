// Soft hulls for the clusters layout: around each colour group's disc, a rounded shape in the group's colour whose rim
// is strongest and fades to nothing a little way out, so each group reads as a region. Pure (no WebGL), so the tests
// can check it; BrainScene draws the mesh, and the legend's Outlines switch turns it on and off.

/** How far the rim sits outside the outermost points, and how far past it the fade runs, in world units. */
export const HULL_PAD = 0.04;
export const HULL_FEATHER = 0.07;
/** Alpha at the middle of a shape, at its rim and at the end of the fade: a soft outline with a lighter inside. */
export const HULL_CENTRE_ALPHA = 0.55;
/** The most radians between two points on a rounded corner. */
const ARC_STEP = 0.3;
/** Drawn just behind the discs, whose points sit within ±0.02 of the plane. */
const HULL_Z = -0.03;

type P = [number, number];

const cross = (o: P, a: P, b: P) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** The convex hull, counter-clockwise, without points on its edges (Andrew's monotone chain). One or two points come back as they are, less repeats. */
export function convexHull(points: readonly P[]): P[] {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]).filter((p, i, all) => i === 0 || p[0] !== all[i - 1]![0] || p[1] !== all[i - 1]![1]);
  if (pts.length < 3) return pts;
  const lower: P[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower.at(-2)!, lower.at(-1)!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: P[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]!;
    while (upper.length >= 2 && cross(upper.at(-2)!, upper.at(-1)!, p) <= 0) upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/**
 * The hull grown outward with round corners, as each ring point's base on the hull and its outward direction: the
 * point at distance r out is base + r × direction. Every r gives the same number of points, so two rings pair up.
 */
export function roundedRing(hull: readonly P[]): { base: P; dir: P }[] {
  const n = hull.length;
  if (!n) return [];
  const out: { base: P; dir: P }[] = [];
  if (n === 1) {
    const steps = Math.ceil((2 * Math.PI) / ARC_STEP);
    for (let k = 0; k < steps; k++) {
      const a = (k / steps) * 2 * Math.PI;
      out.push({ base: hull[0]!, dir: [Math.cos(a), Math.sin(a)] });
    }
    return out;
  }
  // The outward normal of the edge from hull[i] to the next point: to the right of a counter-clockwise walk.
  const normal = (i: number): number => {
    const a = hull[i]!;
    const b = hull[(i + 1) % n]!;
    return Math.atan2(-(b[0] - a[0]), b[1] - a[1]);
  };
  for (let i = 0; i < n; i++) {
    const from = normal((i - 1 + n) % n);
    let sweep = normal(i) - from;
    while (sweep < 0) sweep += 2 * Math.PI;
    while (sweep >= 2 * Math.PI) sweep -= 2 * Math.PI;
    const steps = Math.max(1, Math.ceil(sweep / ARC_STEP));
    for (let k = 0; k <= steps; k++) {
      const a = from + (sweep * k) / steps;
      out.push({ base: hull[i]!, dir: [Math.cos(a), Math.sin(a)] });
    }
  }
  return out;
}

export interface HullMesh {
  positions: Float32Array;
  colors: Float32Array;
  alphas: Float32Array;
  indices: Uint32Array;
}

/**
 * One soft shape per group: `group[i]` is point i's group, `pos` its place (three numbers a point, on the x–y plane)
 * and `colors` its colour (three numbers a point). A shape takes its group's average colour.
 */
export function hullMesh(pos: ArrayLike<number>, group: ArrayLike<number>, colors: ArrayLike<number>, pad = HULL_PAD, feather = HULL_FEATHER): HullMesh {
  const members = new Map<number, number[]>();
  for (let i = 0; i < group.length; i++) {
    const list = members.get(group[i]!) ?? [];
    list.push(i);
    members.set(group[i]!, list);
  }
  const positions: number[] = [];
  const cols: number[] = [];
  const alphas: number[] = [];
  const indices: number[] = [];
  for (const [, list] of [...members].sort((a, b) => a[0] - b[0])) {
    let cx = 0;
    let cy = 0;
    const rgb = [0, 0, 0];
    for (const i of list) {
      cx += pos[i * 3]!;
      cy += pos[i * 3 + 1]!;
      for (let c = 0; c < 3; c++) rgb[c]! += colors[i * 3 + c]!;
    }
    cx /= list.length;
    cy /= list.length;
    for (let c = 0; c < 3; c++) rgb[c]! /= list.length;
    const ring = roundedRing(convexHull(list.map((i) => [pos[i * 3]!, pos[i * 3 + 1]!] as P)));
    const m = ring.length;
    const start = positions.length / 3;
    const vertex = (x: number, y: number, a: number) => {
      positions.push(x, y, HULL_Z);
      cols.push(rgb[0]!, rgb[1]!, rgb[2]!);
      alphas.push(a);
    };
    vertex(cx, cy, HULL_CENTRE_ALPHA);
    for (const { base, dir } of ring) vertex(base[0] + dir[0] * pad, base[1] + dir[1] * pad, 1);
    for (const { base, dir } of ring) vertex(base[0] + dir[0] * (pad + feather), base[1] + dir[1] * (pad + feather), 0);
    for (let k = 0; k < m; k++) {
      const inA = start + 1 + k;
      const inB = start + 1 + ((k + 1) % m);
      const outA = inA + m;
      const outB = inB + m;
      indices.push(start, inA, inB, inA, outA, outB, inA, outB, inB);
    }
  }
  return { positions: new Float32Array(positions), colors: new Float32Array(cols), alphas: new Float32Array(alphas), indices: new Uint32Array(indices) };
}
