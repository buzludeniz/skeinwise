// Where the camera looks, and from how far, to frame the lit points (BrainScene.frameLit): the middle of their bounds,
// far enough back that the sphere around them fits the narrower side of the view, with a margin. An agent's
// show_in_brain asks for it (web/src/agentWindow.ts). Kept apart from the scene, which needs three.js, so it can be tested.

/** The closest the camera comes, so one point alone is framed from a little way off rather than from inside it. */
export const MIN_FRAME_DIST = 1.6;
/** Room around the lit points, as a share of their sphere. */
const MARGIN = 1.25;

export interface Frame {
  target: [number, number, number];
  dist: number;
}

/**
 * Frames the points whose `lit` value is above 1.5 (lit, as BrainScene.setLit reads it) at `pos`'s positions, three
 * numbers a point. Null when none is lit.
 */
export function frameOf(pos: ArrayLike<number>, lit: ArrayLike<number>, fovDeg: number, aspect: number): Frame | null {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < lit.length; i++) {
    if (!(lit[i]! > 1.5)) continue;
    const k = i * 3;
    minX = Math.min(minX, pos[k]!);
    maxX = Math.max(maxX, pos[k]!);
    minY = Math.min(minY, pos[k + 1]!);
    maxY = Math.max(maxY, pos[k + 1]!);
    minZ = Math.min(minZ, pos[k + 2]!);
    maxZ = Math.max(maxZ, pos[k + 2]!);
  }
  if (minX === Infinity) return null;
  const target: [number, number, number] = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
  let radius = 0;
  for (let i = 0; i < lit.length; i++) {
    if (!(lit[i]! > 1.5)) continue;
    const k = i * 3;
    radius = Math.max(radius, Math.hypot(pos[k]! - target[0], pos[k + 1]! - target[1], pos[k + 2]! - target[2]));
  }
  // The half-angle of the narrower side: the height's, or the width's in a window taller than it is wide.
  const tanV = Math.tan(((fovDeg / 2) * Math.PI) / 180);
  const half = Math.atan(tanV * Math.min(1, Number.isFinite(aspect) && aspect > 0 ? aspect : 1));
  return { target, dist: Math.max(MIN_FRAME_DIST, (radius * MARGIN) / Math.sin(half)) };
}
