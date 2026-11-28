// The clusters layout's soft hulls (web/src/brain/hulls.ts): the hull itself, the rounded ring around it, and one
// feathered shape per colour group that holds every point of the group.

import { describe, expect, it } from 'vitest';
import { convexHull, HULL_CENTRE_ALPHA, HULL_FEATHER, HULL_PAD, hullMesh, roundedRing } from '../../web/src/brain/hulls.ts';
import { clustersLayout, type LayoutPoint } from '../../web/src/layout.ts';

type P = [number, number];

/** True when p is inside the counter-clockwise convex polygon, or on its edge. */
function inside(poly: readonly P[], p: P): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) < -1e-9) return false;
  }
  return true;
}

describe('convexHull', () => {
  it('keeps the corners, counter-clockwise, and drops inside points, edge points and repeats', () => {
    const hull = convexHull([[0, 0], [1, 0], [0.5, 0], [1, 1], [0, 1], [0.5, 0.5], [1, 1]]);
    expect(hull).toEqual([[0, 0], [1, 0], [1, 1], [0, 1]]);
  });

  it('gives one or two points back as they are', () => {
    expect(convexHull([[2, 3], [2, 3]])).toEqual([[2, 3]]);
    expect(convexHull([[1, 0], [0, 0], [0.5, 0]])).toEqual([[0, 0], [1, 0]]);
  });
});

describe('roundedRing', () => {
  it('rings one point with a circle', () => {
    const ring = roundedRing([[1, 2]]);
    expect(ring.length).toBeGreaterThan(16);
    for (const { base, dir } of ring) {
      expect(base).toEqual([1, 2]);
      expect(Math.hypot(dir[0], dir[1])).toBeCloseTo(1, 9);
    }
  });

  it('grows a square with round corners that hold the square', () => {
    const square: P[] = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const ring = roundedRing(square);
    const at = (r: number) => ring.map(({ base, dir }) => [base[0] + dir[0] * r, base[1] + dir[1] * r] as P);
    for (const p of at(0.1)) {
      // Every ring point is 0.1 from the square: on a side's line, or round a corner.
      const dx = Math.max(0 - p[0], 0, p[0] - 1);
      const dy = Math.max(0 - p[1], 0, p[1] - 1);
      expect(Math.hypot(dx, dy)).toBeCloseTo(0.1, 9);
    }
    for (const p of square) expect(inside(at(0.1), p)).toBe(true);
  });
});

describe('hullMesh', () => {
  const points: LayoutPoint[] = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, kind: 0, time: i, cluster: 0, strand: 0, group: i % 3 }));
  const pos = clustersLayout(points);
  const groups = points.map((p) => p.group);
  const colors = new Float32Array(points.flatMap((p) => [[1, 0, 0], [0, 1, 0], [0, 0, 1]][p.group]!));

  it('draws one shape per group, centre, rim and fade, in the group’s colour', () => {
    const mesh = hullMesh(pos, groups, colors);
    const n = mesh.alphas.length;
    expect(mesh.positions.length).toBe(n * 3);
    expect(mesh.colors.length).toBe(n * 3);
    expect([...mesh.alphas].filter((a) => a === Math.fround(HULL_CENTRE_ALPHA))).toHaveLength(3);
    expect(Math.max(...mesh.indices)).toBeLessThan(n);
    expect(mesh.indices.length % 3).toBe(0);
    // The first shape is group 0's, all red.
    expect([...mesh.colors.slice(0, 3)]).toEqual([1, 0, 0]);
  });

  it('holds every point of a group inside its rim, behind the discs', () => {
    const mesh = hullMesh(pos, groups, colors);
    let at = 0;
    for (let g = 0; g < 3; g++) {
      // A shape: its centre, then the rim's m points, then the fade's m points.
      let m = 0;
      while (mesh.alphas[at + 1 + m] === 1) m++;
      const rim: P[] = [];
      for (let k = 0; k < m; k++) rim.push([mesh.positions[(at + 1 + k) * 3]!, mesh.positions[(at + 1 + k) * 3 + 1]!]);
      for (let k = 0; k < m; k++) expect(mesh.alphas[at + 1 + m + k]).toBe(0);
      points.forEach((p, i) => {
        if (p.group === g) expect(inside(rim, [pos[i * 3]!, pos[i * 3 + 1]!])).toBe(true);
      });
      at += 1 + 2 * m;
    }
    expect(at).toBe(mesh.alphas.length);
    for (let i = 2; i < mesh.positions.length; i += 3) expect(mesh.positions[i]).toBeLessThan(-0.02);
  });

  it('fades out HULL_FEATHER past the rim, and rings a lone point', () => {
    const mesh = hullMesh([0, 0, 0], [5], [0.2, 0.4, 0.6]);
    const m = (mesh.alphas.length - 1) / 2;
    expect(Math.hypot(mesh.positions[3]!, mesh.positions[4]!)).toBeCloseTo(HULL_PAD, 6);
    expect(Math.hypot(mesh.positions[(1 + m) * 3]!, mesh.positions[(1 + m) * 3 + 1]!)).toBeCloseTo(HULL_PAD + HULL_FEATHER, 6);
    expect([...mesh.colors.slice(0, 3)].map((v) => Math.round(v * 10) / 10)).toEqual([0.2, 0.4, 0.6]);
  });

  it('draws nothing for no points', () => {
    const mesh = hullMesh([], [], []);
    expect(mesh.alphas.length).toBe(0);
    expect(mesh.indices.length).toBe(0);
  });
});
