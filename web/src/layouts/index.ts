// The time layouts, by key. layoutFor (layout.ts) hands a time key here with a clock for the browser's own time zone;
// the scene draws each one's guides and takes its view; the "How to read this" box shows its reading. Adding one takes a
// getter here and its key in src/server/config.ts's LAYOUTS; its label in BrainView.tsx, its seed in main.tsx and its
// CommandBar entry are listed by hand.

import { LocalClock, serverZone } from '../../../src/server/questions.ts';
import type { Layout } from '../layout.ts';
import { calendar } from './calendar.ts';
// Renamed here: `clock` below is the browser's LocalClock.
import { clock as weekClock } from './clock.ts';
import { stream } from './stream.ts';
import type { TimeLayout } from './time.ts';

// Getters, not values: layout.ts imports this file and every layout imports hash01 from layout.ts, so this object must
// not read a layout while the modules load. Read when asked for, it works whichever file a test imports first.
export const TIME_LAYOUTS = {
  get stream(): TimeLayout {
    return stream;
  },
  get clock(): TimeLayout {
    return weekClock;
  },
  get calendar(): TimeLayout {
    return calendar;
  },
} satisfies Record<string, TimeLayout>;

export type TimeKey = keyof typeof TIME_LAYOUTS;

/** Whether a layout is one of the time layouts. Its type also checks that every time key is one of LAYOUTS. */
export function isTimeKey(layout: Layout): layout is TimeKey {
  return Object.hasOwn(TIME_LAYOUTS, layout);
}

let clock: LocalClock | null = null;
let clockZone = '';

/** A clock for the browser's own time zone, kept while the zone stays the same, so its offset cache carries over. */
export function browserClock(): LocalClock {
  const zone = serverZone();
  if (!clock || zone !== clockZone) {
    clock = new LocalClock(zone);
    clockZone = zone;
  }
  return clock;
}
