// The loose thread's path, apart from its drawing (thread.tsx), so the tests can check it without a page.

/** A box in the container's own coordinates. */
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ThreadPath {
  d: string;
  node: { x: number; y: number };
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * The thread from `item` (the active question in the list) to under `line` (the last line of the title). With the item
 * to the left of the title, it leaves the item's right edge level, turns in the gap and lands level on the title's
 * baseline, then runs to the end of the title. Otherwise it is the underline alone, with the node at its start.
 */
export function threadPath(item: Rect | null, line: Rect): ThreadPath {
  const y = r1(line.bottom + 2);
  const left = r1(line.left);
  const right = r1(line.right);
  if (item && item.right <= line.left) {
    const sx = r1(item.right);
    const sy = r1((item.top + item.bottom) / 2);
    const mid = r1((item.right + line.left) / 2);
    return { d: `M${sx} ${sy} C${mid} ${sy} ${mid} ${y} ${left} ${y} L${right} ${y}`, node: { x: sx, y: sy } };
  }
  return { d: `M${left} ${y} L${right} ${y}`, node: { x: left, y } };
}
