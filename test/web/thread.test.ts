// The loose thread's path (web/src/ui/threadPath.ts): from the active question in the list to under the title when the
// list sits beside it, and the underline alone when it doesn't. Its drawing on the page is covered in e2e/smoke.e2e.ts.

import { describe, expect, it } from 'vitest';
import { threadPath } from '../../web/src/ui/threadPath.ts';

const title = { left: 236, top: 10, right: 420.25, bottom: 38 };

describe('threadPath', () => {
  it('leaves the item level, turns in the gap and runs along under the title', () => {
    const item = { left: 0, top: 120, right: 220, bottom: 152 };
    const p = threadPath(item, title);
    expect(p.node).toEqual({ x: 220, y: 136 });
    expect(p.d).toBe('M220 136 C228 136 228 40 236 40 L420.3 40');
  });

  it('is the underline alone, with the node at its start, when the item is not to the left of the title', () => {
    const above = { left: 0, top: -200, right: 800, bottom: -170 };
    expect(threadPath(above, title)).toEqual({ d: 'M236 40 L420.3 40', node: { x: 236, y: 40 } });
    expect(threadPath(null, title)).toEqual({ d: 'M236 40 L420.3 40', node: { x: 236, y: 40 } });
  });
});
