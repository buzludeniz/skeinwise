// The loose thread: Skeinwise's one flourish, taken from its own logo, where a thread runs out from a node. On the
// Questions tab it runs from the active question in the list, across the gap, and along under the current question's
// title. When the list sits above the title (a narrow window), the node sits at the title's start and the thread only
// underlines it. It is decoration: hidden from assistive tech, never clicked, and it draws itself in only when the system
// allows motion.

import { useLayoutEffect, useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import { threadPath, type Rect, type ThreadPath } from './threadPath.ts';

function inside(r: DOMRect, origin: DOMRect): Rect {
  return { left: r.left - origin.left, top: r.top - origin.top, right: r.right - origin.left, bottom: r.bottom - origin.top };
}

/**
 * Draws the thread inside `within` (positioned, so the drawing lines up with it), from its element marked
 * aria-current="true" to under `title`. It measures again when `cause` changes, when `within` resizes and once the
 * fonts have loaded.
 */
export function LooseThread({ within, title, cause }: { within: RefObject<HTMLElement | null>; title: RefObject<HTMLElement | null>; cause: string }) {
  const [path, setPath] = useState<ThreadPath | null>(null);
  useLayoutEffect(() => {
    const box = within.current;
    const text = title.current;
    if (!box || !text) return;
    let live = true;
    const measure = () => {
      if (!live) return;
      const origin = box.getBoundingClientRect();
      const lines = text.getClientRects();
      const last = lines[lines.length - 1];
      if (!last || last.width === 0) return setPath(null);
      const item = box.querySelector<HTMLElement>('[aria-current="true"]');
      setPath(threadPath(item ? inside(item.getBoundingClientRect(), origin) : null, inside(last, origin)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    void document.fonts?.ready.then(measure);
    return () => {
      live = false;
      ro.disconnect();
    };
  }, [cause]);
  if (!path) return null;
  return (
    <svg class="loose-thread" aria-hidden="true" focusable="false">
      {/* Keyed by the question, so the thread draws itself in again for each one. */}
      <path key={cause} class="loose-thread-line" d={path.d} pathLength={1} />
      <circle class="loose-thread-node" cx={path.node.x} cy={path.node.y} r={3} />
    </svg>
  );
}
