// A made-up record for the Questions tab's "Show with sample data" switch, so a new record can see what each chart
// shows before it has enough of its own. About a year of entries across four projects, three sources and sixty
// threads, seeded so it is the same on every visit. Every name and title here is invented for it.

import type { EntryRow } from './buckets.ts';

const DAY = 86_400_000;
const HOUR = 3_600_000;

/** A small seeded generator (mulberry32): the same numbers in the same order every time. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface SampleProject {
  name: string;
  folder: string;
  /** How busy it is at the start of the year and at the end, so one rises and another fades. */
  from: number;
  to: number;
  /** Days before now that it went quiet, if it did. */
  quiet?: number;
  topics: string[];
}

const PROJECTS: SampleProject[] = [
  { name: 'Garden plans', folder: 'Home', from: 0.3, to: 1.6, topics: ['Raised beds', 'Seed order', 'Watering rota', 'Compost bins', 'Frost dates'] },
  { name: 'Kiln firing log', folder: 'Workshop', from: 1.5, to: 0.4, topics: ['Glaze tests', 'Cone 6 schedule', 'Shelf layout', 'Cracked bowls'] },
  { name: 'Reading list', folder: 'Reading', from: 0.8, to: 0.9, topics: ['Essays on maps', 'Book club picks', 'Notes on rivers', 'Short stories'] },
  { name: 'Bike repairs', folder: 'Workshop', from: 1, to: 1, quiet: 140, topics: ['Brake pads', 'Wheel truing', 'Chain wear'] },
];

const SOURCES = [
  { id: 1, name: 'Sample notes', kind: 'notes', chat: false },
  { id: 2, name: 'Sample chat', kind: 'chat', chat: true },
  { id: 3, name: 'Sample journal', kind: 'notes', chat: false },
];

/** Hours people tend to write at: weekday mornings and evenings, weekend afternoons. */
function hourFor(rand: () => number, weekday: number): number {
  const weekend = weekday === 0 || weekday === 6;
  const r = rand();
  if (weekend) return 11 + Math.floor(r * 6);
  return r < 0.35 ? 7 + Math.floor(rand() * 2) : r < 0.85 ? 19 + Math.floor(rand() * 3) : 12 + Math.floor(rand() * 5);
}

export type SampleRow = EntryRow & { threadTitle: string };

/** The sample record's entries, ending at `now`. */
export function sampleRows(now: string): SampleRow[] {
  const end = Date.parse(now);
  const start = end - 365 * DAY;
  const rand = seeded(20261128);
  const rows: SampleRow[] = [];
  let id = 1;

  for (let thread = 1; thread <= 60; thread++) {
    const project = PROJECTS[thread % PROJECTS.length]!;
    const latest = end - (project.quiet ?? 0) * DAY;
    // Busier projects start more threads: pick the start by the project's rise or fade over the year.
    const u = rand();
    const lean = project.to / (project.from + project.to);
    const at = start + (latest - start) * Math.min(0.98, Math.pow(u, lean < 0.5 ? 1.6 : 1 / (1.2 + lean)));
    // Most threads are short; a few run for weeks.
    const life = rand() < 0.75 ? rand() * 6 * DAY : (10 + rand() * 50) * DAY;
    // Every seventh thread goes quiet for over a month and then comes back.
    const back = thread % 7 === 0 ? (35 + rand() * 60) * DAY : 0;
    const count = 2 + Math.floor(rand() * 9);
    const source = SOURCES[thread % SOURCES.length]!;
    const title = `${project.topics[thread % project.topics.length]!}${thread > PROJECTS.length * project.topics.length ? ' again' : ''}`;
    for (let i = 0; i < count; i++) {
      const share = count === 1 ? 0 : i / (count - 1);
      let t = at + life * share + (back && i >= count / 2 ? back : 0);
      if (t > latest) t = latest - rand() * DAY;
      const day = new Date(t);
      const hour = hourFor(rand, day.getUTCDay());
      t = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()) + hour * HOUR + Math.floor(rand() * 60) * 60_000;
      if (t > end) t = end - HOUR;
      const speaker = source.chat && i % 2 === 1 ? 'assistant' : 'you';
      rows.push({
        id: id++,
        kind: source.chat ? 'message' : 'note',
        speaker,
        sourceId: source.id,
        source: source.name,
        sourceKind: source.kind,
        threadId: thread,
        folder: project.folder,
        project: project.name,
        hub: null,
        tag: null,
        createdAt: new Date(t).toISOString(),
        title,
        threadTitle: title,
      });
    }
  }
  return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id);
}
