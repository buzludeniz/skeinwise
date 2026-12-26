// The page follows the agents. It reads their window messages from GET /api/window/stream (src/server/window.ts) and
// applies each one: lighting and framing entries in the brain, opening an entry, a hub or a question, or changing the
// layout. A
// caption bar says which agent moved the view and why, in the agent's own line or one the page makes up. Back puts the
// view as it was before the agent started, and the person's own click, key or scroll ends the agent's turn: the
// "Driven by" chip goes, and the caption stays until Back or Close.
//
// An agent never changes what the person saved: a layout or a colouring it sets lasts only until the person sets one.
// The stream connects again when it ends, after a wait that grows with each failure, except while the app is locked;
// unlocking connects it at once.

import type { WindowRequest } from '../../src/mcp/window.ts';
import { clearLight, light, message, openEntry, openPanel, startSearch, toast, watchSearches } from './actions.ts';
import { api, ApiError, qs } from './api.ts';
import { plural } from './format.ts';
import { type AppState, getState, setState, subscribe } from './store.ts';

/** What Back puts back: the view as it was before the agent's first move. */
export type Before = Pick<AppState, 'view' | 'panel' | 'layout' | 'brainMode' | 'grouping' | 'lit' | 'isolate' | 'workbenchTab' | 'question'>;

export interface Driven {
  agent: string;
  caption: string;
  /** Names of what the agent showed: hubs, a count, a question. */
  chips: string[];
  /** True from the agent's move until the person's own click, key or scroll. */
  driving: boolean;
  before: Before;
}

const QUESTION_TITLES: Record<string, string> = {
  when: 'When do I write?',
  days: 'Which days was I here?',
  rose: 'What rose and fell?',
  back: 'What came back?',
  lifespan: 'How long do ideas live?',
  alone: 'What have I left alone?',
  whose: 'Who did the talking?',
};

function before(s: AppState): Before {
  return {
    view: s.view,
    panel: s.panel,
    layout: s.layout,
    brainMode: s.brainMode,
    grouping: s.grouping,
    lit: s.lit,
    isolate: s.isolate,
    workbenchTab: s.workbenchTab,
    question: s.question,
  };
}

/** Counts the agents' highlights: a search one of them asked for is dropped by a newer one, and by Back. */
let asks = 0;

/** Applies one message and captions it. A run of messages keeps the view from before the first, for Back. */
export async function applyWindow(m: WindowRequest): Promise<void> {
  const s = getState();
  const was = s.driven?.before ?? before(s);
  const caption = (made: string, chips: string[]) =>
    setState({ driven: { agent: m.agent, caption: m.reason || made, chips, driving: true, before: was } });
  switch (m.type) {
    case 'show_in_brain': {
      const hubs = (s.brain?.hubs ?? []).filter((h) => m.hubIds.includes(h.id));
      const ids = new Set([...m.entryIds, ...hubs.flatMap((h) => h.entries)]);
      const count = plural(ids.size, 'entry', 'entries');
      setState({ view: 'brain', panel: null, editor: null, isolate: null, frameLit: true });
      light(ids, m.reason || `${m.agent}: ${count}`);
      caption(`Showing ${count}`, [...hubs.map((h) => h.name), count]);
      return;
    }
    case 'highlight': {
      // Lights points without moving the camera or closing what is open; with neither a query nor ids, it clears them.
      const ask = ++asks;
      if (!m.query && !m.entryIds?.length) {
        clearLight();
        caption('Clearing the lit points', []);
        return;
      }
      // Words the person types meanwhile are newer, and it lights nothing over them. Until it has points to light, their
      // own search goes on: this one may still fail, or be cleared.
      const newest = watchSearches();
      const counts = () => ask === asks && newest();
      let ids = m.entryIds ?? [];
      if (m.query) {
        try {
          const res = await api.get<{ hits: { id: number }[] }>(`search${qs({ q: m.query, limit: 500 })}`);
          if (!counts()) return;
          ids = [...ids, ...res.hits.map((h) => h.id)];
        } catch (error) {
          if (counts()) toast(`${m.agent} asked to light “${m.query}”, but the search failed: ${message(error)}`, { tone: 'error' });
          return;
        }
      }
      const count = plural(new Set(ids).size, 'entry', 'entries');
      const what = m.query ? `“${m.query}”` : count;
      // Lit now, it is the newest: a search typed before it lights nothing over it.
      startSearch();
      // The points are in the brain, so a person reading elsewhere is taken there to see them.
      setState({ view: 'brain' });
      light(ids, m.reason || what);
      caption(`Lighting ${what}`, m.query ? [what, count] : [count]);
      return;
    }
    case 'open_entry':
      openEntry(m.entryId);
      caption('Opening an entry', []);
      return;
    case 'open_hub': {
      const hub = s.brain?.hubs.find((h) => h.id === m.hubId);
      openPanel({ kind: 'hub', id: m.hubId });
      caption(hub ? `Opening the hub ${hub.name}` : 'Opening a hub', hub ? [hub.name] : []);
      return;
    }
    case 'set_layout': {
      setState({ view: 'brain', brainMode: 'graph', editor: null, isolate: null, layout: m.layout, ...(m.grouping ? { grouping: m.grouping } : {}) });
      caption(`Showing the ${m.layout} layout${m.grouping ? `, coloured by ${m.grouping}` : ''}`, [m.layout, ...(m.grouping ? [`by ${m.grouping}`] : [])]);
      return;
    }
    case 'open_question': {
      setState({ view: 'workbench', workbenchTab: 'questions', question: m.question, panel: null, editor: null });
      const title = QUESTION_TITLES[m.question] ?? m.question;
      caption(`Asking ${title}`, [title]);
      return;
    }
  }
}

/** Back: the view as it was before the agent's first move, and no caption. An agent's search on its way is dropped. */
export function backFromAgent(): void {
  asks++;
  const d = getState().driven;
  if (d) setState({ ...d.before, driven: null, frameLit: false });
}

/** Close: the view stays as the agent left it, without the caption. */
export function closeCaption(): void {
  setState({ driven: null, frameLit: false });
}

/** The person's own input, never a script's, ends the agent's turn. */
function touched(e: Event): void {
  if (!e.isTrusted) return;
  const d = getState().driven;
  if (d?.driving) setState({ driven: { ...d, driving: false } });
}

/** The first wait before connecting again, and the longest. */
export const RETRY_MS = 1_000;
export const MAX_RETRY_MS = 30_000;
/** A stream that stayed up this long was working: the next wait starts small again. */
const STEADY_MS = 20_000;

/** Follows the agents until the returned function is called. */
export function followAgents(): () => void {
  let stopped = false;
  let running = false;
  let ctrl: AbortController | null = null;
  let timer = 0;
  let wait = RETRY_MS;
  let wasLocked = getState().locked;

  const run = async () => {
    if (stopped || running || getState().locked) return;
    running = true;
    ctrl = new AbortController();
    const at = Date.now();
    try {
      await api.stream<WindowRequest>('window/stream', (m) => void applyWindow(m), ctrl.signal);
    } catch (error) {
      // No token: the page already says so, and nothing would follow anyway.
      if (error instanceof ApiError && error.status === 401) stopped = true;
    }
    running = false;
    if (stopped || getState().locked) return;
    if (Date.now() - at > STEADY_MS) wait = RETRY_MS;
    timer = window.setTimeout(() => void run(), wait);
    wait = Math.min(wait * 2, MAX_RETRY_MS);
  };

  const unsubscribe = subscribe(() => {
    const locked = getState().locked;
    if (wasLocked && !locked) {
      window.clearTimeout(timer);
      wait = RETRY_MS;
      void run();
    }
    wasLocked = locked;
  });
  const events = ['pointerdown', 'keydown', 'wheel'] as const;
  for (const t of events) window.addEventListener(t, touched, { capture: true, passive: true });
  void run();

  return () => {
    stopped = true;
    ctrl?.abort();
    window.clearTimeout(timer);
    unsubscribe();
    for (const t of events) window.removeEventListener(t, touched, { capture: true });
  };
}
