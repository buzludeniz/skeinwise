// Framing the lit points (web/src/brain/frame.ts): the camera looks at the middle of their bounds, from far enough back
// that their sphere fits the narrower side of the view, and never from closer than the least distance.

import { describe, expect, it } from 'vitest';
import { frameOf, MIN_FRAME_DIST } from '../../web/src/brain/frame.ts';

// Four points: two lit far apart on x, one as usual and one dimmed, both of them far away.
const pos = new Float32Array([-2, 1, 0, 2, 1, 0, 50, 50, 50, -50, -50, -50]);
const lit = new Float32Array([2, 2, 1, 0]);

describe('framing the lit points', () => {
  it('looks at the middle of the lit points alone', () => {
    const f = frameOf(pos, lit, 38, 1.6)!;
    expect(f.target).toEqual([0, 1, 0]);
    // A sphere of radius 2, a quarter more for room, seen through 19° above and below the middle.
    expect(f.dist).toBeCloseTo((2 * 1.25) / Math.sin((19 * Math.PI) / 180), 5);
  });

  it('stands further back in a window taller than it is wide', () => {
    expect(frameOf(pos, lit, 38, 0.5)!.dist).toBeGreaterThan(frameOf(pos, lit, 38, 1.6)!.dist);
    // A window with no size yet is framed as a square one.
    expect(frameOf(pos, lit, 38, Number.NaN)!.dist).toBeCloseTo(frameOf(pos, lit, 38, 1)!.dist, 5);
  });

  it('frames one point from the least distance, and nothing when none is lit', () => {
    expect(frameOf(pos, new Float32Array([1, 2, 1, 1]), 38, 1.6)).toEqual({ target: [2, 1, 0], dist: MIN_FRAME_DIST });
    expect(frameOf(pos, new Float32Array([1, 1, 1, 0]), 38, 1.6)).toBeNull();
  });
});
