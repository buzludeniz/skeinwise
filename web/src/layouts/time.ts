// The time layouts of 1.1.3: the record laid out by when each entry was written, in the person's own time zone. Stream
// (layouts/stream.ts) runs the record left to right with a band per colour group; Week clock (layouts/clock.ts) puts
// each entry at its hour of the day and its day of the week; Calendar (layouts/calendar.ts) stacks each day's entries
// on that day. Each is a TimeLayout: pure, seeded by the points' ids, so the same record always gives the same picture.
// Units follow layout.ts: the brain is about 2.4 wide, y is up, +z is the front.

import type { LocalClock } from '../../../src/server/questions.ts';
import type { LayoutPoint } from '../layout.ts';

/** What a time layout draws besides its points: faint lines, and a few labels for the eye and the screen reader. */
export interface Guides {
  /** Line segments as pairs of points, [x0, y0, z0, x1, y1, z1, …], in the layout's own units. */
  lines: Float32Array;
  /**
   * Short labels (a year, an hour, a weekday) and where each sits in the layout's space. `hidden` keeps a label out of
   * the accessibility tree, for marks that only make sense seen, such as a row of month initials; the Place line says
   * in words what they mark.
   */
  labels: { text: string; at: [number, number, number]; hidden?: boolean }[];
}

/** How the camera first looks at a time layout. The scene fits the distance to the points and the guides. */
export interface TimeView {
  /** Turn about the vertical axis, in radians; 0 looks along -z from the front. */
  yaw: number;
  /** Tilt down from level, in radians; π/2 looks straight down. */
  pitch: number;
  /** Whether the layout turns slowly while motion is allowed. A chart that is read, not toured, holds still. */
  turns: boolean;
}

export interface TimeLayout {
  /** Where each point sits: x, y, z per point, in the order given. Empty points give an empty array. */
  place(points: readonly LayoutPoint[], clock: LocalClock): Float32Array;
  /** The guides for the same points and clock. */
  guides(points: readonly LayoutPoint[], clock: LocalClock): Guides;
  view: TimeView;
  /**
   * The "How to read this" box's first line, after "Place": one or two plain sentences on what the position means.
   * Colour, size and lines read as they do in the other layouts. (Named apart from `place`, the function above.)
   */
  reading: string;
}
