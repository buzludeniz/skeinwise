// How a question chart glides from one answer to the next (web/src/ui/glide.ts): where each box starts, which boxes
// leave, the easing and the boxes partway there. The hook itself, and the instant landing under less motion, are
// covered in e2e/smoke.e2e.ts.

import { describe, expect, it } from 'vitest';
import type { Box } from '../../web/src/questions.ts';
import { between, ease, fading, glideFrom, leaving } from '../../web/src/ui/glide.ts';

const box = (key: string, x: number, y: number, w: number, h: number): Box => ({ key, x, y, w, h, mark: key, name: key, label: key });

describe('ease', () => {
  it('starts at 0, ends at 1, passes the middle at the middle and is slow at both ends', () => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.5)).toBeCloseTo(0.5);
    expect(ease(0.1)).toBeLessThan(0.1);
    expect(ease(0.9)).toBeGreaterThan(0.9);
  });
});

describe('glideFrom', () => {
  it('starts a box that stays where it was, and a new box flat on its own baseline', () => {
    const prev = [box('a', 0, 10, 20, 30), box('gone', 50, 0, 5, 5)];
    const next = [box('a', 40, 20, 10, 10), box('new', 60, 30, 8, 12)];
    const from = glideFrom(prev, next);
    expect(from.map((b) => b.key)).toEqual(['a', 'new']);
    expect(from[0]).toMatchObject({ x: 0, y: 10, w: 20, h: 30, mark: 'a', fade: 1 });
    expect(from[1]).toMatchObject({ x: 60, y: 42, w: 8, h: 0, fade: 0 });
  });
});

describe('leaving and fading', () => {
  it('lets go of the boxes the next answer drops, fading them out where they stand', () => {
    const prev = [box('a', 0, 10, 20, 30), box('gone', 50, 0, 5, 5)];
    const out = leaving(prev, [box('a', 1, 1, 1, 1)]);
    expect(out.map((b) => b.key)).toEqual(['gone']);
    expect(fading(out, 0)[0]).toMatchObject({ x: 50, fade: 1 });
    expect(fading(out, 0.5)[0]!.fade).toBeCloseTo(0.5);
    expect(fading(out, 1)[0]!.fade).toBe(0);
  });
});

describe('between', () => {
  const from = [box('a', 0, 0, 10, 0)];
  const to = [box('a', 100, 50, 30, 20)];

  it('is the start at 0, the end at 1 and the end past 1', () => {
    expect(between(from, to, 0)[0]).toMatchObject({ x: 0, y: 0, w: 10, h: 0, fade: 1 });
    expect(between([{ ...from[0]!, fade: 0 }], to, 0.5)[0]!.fade).toBeCloseTo(0.5);
    expect(between(from, to, 1)[0]).toMatchObject({ x: 100, y: 50, w: 30, h: 20 });
    expect(between(from, to, 2)[0]).toMatchObject({ x: 100, y: 50, w: 30, h: 20 });
  });

  it('is halfway at the middle, and keeps the target box’s mark and words', () => {
    const half = between(from, [{ ...to[0]!, label: 'new words' }], 0.5)[0]!;
    expect(half.x).toBeCloseTo(50);
    expect(half.h).toBeCloseTo(10);
    expect(half.label).toBe('new words');
  });
});
