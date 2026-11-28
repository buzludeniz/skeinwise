// Charts glide from one answer to the next: a box both answers share moves and resizes into its new place, a new box
// grows up from its own baseline as it fades in, and a box the new answer drops fades out where it stood. Under the
// system's request for less motion, the new figure lands at once.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Box } from '../questions.ts';

/** How long a glide takes, in milliseconds. */
export const GLIDE_MS = 420;

/** Slow at both ends. */
export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** A box partway through a glide; `fade` is its opacity, 1 when absent. */
export type Glided = Box & { fade?: number };

/** Where each of `next`'s boxes starts its glide: where the box with its key was in `prev`, or flat on its own baseline and unseen. */
export function glideFrom(prev: readonly Glided[], next: readonly Box[]): Glided[] {
  const was = new Map(prev.map((b) => [b.key, b]));
  return next.map((b) => {
    const p = was.get(b.key);
    return p ? { ...b, x: p.x, y: p.y, w: p.w, h: p.h, fade: p.fade ?? 1 } : { ...b, y: b.y + b.h, h: 0, fade: 0 };
  });
}

/** The boxes in `prev` that `next` drops, to fade out where they stand. */
export function leaving(prev: readonly Glided[], next: readonly Box[]): Glided[] {
  const keys = new Set(next.map((b) => b.key));
  return prev.filter((b) => !keys.has(b.key));
}

/** The boxes a share `t` of the way from `from` to `to`, which list the same boxes in the same order. */
export function between(from: readonly Glided[], to: readonly Box[], t: number): Glided[] {
  const k = ease(Math.max(0, Math.min(1, t)));
  const mix = (a: number, b: number) => a + (b - a) * k;
  return to.map((b, i) => {
    const a: Glided = from[i] ?? b;
    return { ...b, x: mix(a.x, b.x), y: mix(a.y, b.y), w: mix(a.w, b.w), h: mix(a.h, b.h), fade: mix(a.fade ?? 1, 1) };
  });
}

/** Leaving boxes a share `t` of the way out. */
export function fading(gone: readonly Glided[], t: number): Glided[] {
  const k = 1 - ease(Math.max(0, Math.min(1, t)));
  return gone.map((b) => ({ ...b, fade: (b.fade ?? 1) * k }));
}

/** Whether the system asks for less motion, followed live. */
export function useLessMotion(): boolean {
  const [less, setLess] = useState(() => motionQuery()?.matches ?? false);
  useEffect(() => {
    const query = motionQuery();
    if (!query) return;
    const on = () => setLess(query.matches);
    on(); // in case it changed between the first drawing and now
    query.addEventListener('change', on);
    return () => query.removeEventListener('change', on);
  }, []);
  return less;
}

let reducedMotion: MediaQueryList | null | undefined;
/** The system's less-motion setting, asked once a page. */
function motionQuery(): MediaQueryList | null {
  if (reducedMotion === undefined) reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  return reducedMotion;
}

interface Frame {
  boxes: Glided[];
  gone: Glided[];
}

const NONE: Glided[] = [];

/**
 * What to draw now: `boxes` (in the same order, partway through a glide) and the boxes on their way out. When `cause`
 * changes (a new answer, not a new width) they glide from what was on screen; otherwise, and always under less motion,
 * `boxes` stand as they are and nothing is leaving.
 */
export function useGlide(boxes: Box[], cause: unknown): Frame {
  const less = useLessMotion();
  const shown = useRef<Glided[]>(boxes);
  const last = useRef(cause);
  const [frame, setFrame] = useState<Frame | null>(null);

  // Before paint, so the new figure never flashes up ahead of its glide.
  useLayoutEffect(() => {
    const changed = last.current !== cause;
    last.current = cause;
    if (!changed || less || typeof requestAnimationFrame !== 'function') {
      shown.current = boxes;
      setFrame(null);
      return;
    }
    const from = glideFrom(shown.current, boxes);
    const out = leaving(shown.current, boxes);
    const start = performance.now();
    let id = 0;
    const step = (now: number) => {
      const t = (now - start) / GLIDE_MS;
      if (t >= 1) {
        shown.current = boxes;
        setFrame(null);
        return;
      }
      const at = between(from, boxes, t);
      shown.current = at;
      setFrame({ boxes: at, gone: fading(out, t) });
      id = requestAnimationFrame(step);
    };
    shown.current = from;
    setFrame({ boxes: from, gone: out });
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [boxes, cause, less]);

  return frame && frame.boxes.length === boxes.length ? frame : { boxes, gone: NONE };
}
