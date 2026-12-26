// The page follows the agents' window messages (web/src/agentWindow.ts): each one moves the view and is captioned,
// Back puts the view as it was before the agent's first move, a search that answers late changes nothing, the person's
// own input ends the agent's turn, and the stream connects again after a growing wait, but not while the app is locked.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WindowRequest } from '../../src/mcp/window.ts';

type Listener = (e: { isTrusted: boolean }) => void;
let listeners: Map<string, Listener>;
let asked: string[];

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  listeners = new Map();
  asked = [];
  vi.stubGlobal('location', { hash: '', pathname: '/', search: '' });
  vi.stubGlobal('history', { replaceState: () => {} });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('window', {
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
    clearTimeout: (id: number) => clearTimeout(id),
    addEventListener: (t: string, f: Listener) => listeners.set(t, f),
    removeEventListener: (t: string) => listeners.delete(t),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Answers the search with `hits`, and every stream with one that ends at once. */
function server(hits: number[] = []): void {
  vi.stubGlobal('fetch', async (url: string, init?: { method?: string }) => {
    asked.push(`${init?.method ?? 'GET'} ${url}`);
    if (url.startsWith('/api/window/stream')) return new Response(': open\n\n', { status: 200 });
    if (url.startsWith('/api/search')) return new Response(JSON.stringify({ hits: hits.map((id) => ({ id })) }), { status: 200 });
    return new Response('{}', { status: 200 });
  });
}

/** Holds every search until the function returned lets the one for `q` answer with `hits`, or fail. */
function heldServer(): (q: string, hits: number[] | 'fails') => void {
  const waiting = new Map<string, (res: Response) => void>();
  vi.stubGlobal('fetch', (url: string) => new Promise<Response>((resolve) => waiting.set(new URL(url, 'http://x').searchParams.get('q')!, resolve)));
  return (q, hits) =>
    waiting.get(q)!(hits === 'fails' ? new Response('{"error":"down"}', { status: 500 }) : new Response(JSON.stringify({ hits: hits.map((id) => ({ id })) }), { status: 200 }));
}

async function load() {
  const w = await import('../../web/src/agentWindow.ts');
  const store = await import('../../web/src/store.ts');
  const { startSearch } = await import('../../web/src/actions.ts');
  store.setState({
    view: 'threads',
    layout: 'brain',
    grouping: 'source',
    brain: { hubs: [{ id: 4, name: 'Garden', entries: [10, 11] }] } as never,
  });
  return { ...w, ...store, startSearch };
}

const said = (m: Partial<WindowRequest> & { type: WindowRequest['type'] }) => ({ agent: 'Claude Code', ...m }) as WindowRequest;

describe('applying an agent’s message', () => {
  it('lights entries and a hub’s spokes in the brain, under the agent’s own line, and Back puts the view as it was', async () => {
    server();
    const s = await load();
    await s.applyWindow(said({ type: 'show_in_brain', entryIds: [1, 10], hubIds: [4], reason: 'The garden, start to finish' }));
    expect(s.getState().view).toBe('brain');
    expect([...s.getState().lit!.ids].sort((a, b) => a - b)).toEqual([1, 10, 11]);
    expect(s.getState().driven).toMatchObject({ agent: 'Claude Code', caption: 'The garden, start to finish', chips: ['Garden', '3 entries'], driving: true });
    // The brain frames what was lit once it has the points (useBrain.ts).
    expect(s.getState().frameLit).toBe(true);

    // A second move keeps the view from before the first, so Back goes all the way back.
    await s.applyWindow(said({ type: 'set_layout', layout: 'rings', grouping: 'project' }));
    expect(s.getState()).toMatchObject({ layout: 'rings', grouping: 'project' });
    expect(s.getState().driven?.caption).toBe('Showing the rings layout, coloured by project');
    s.backFromAgent();
    expect(s.getState()).toMatchObject({ view: 'threads', layout: 'brain', grouping: 'source', lit: null, driven: null, frameLit: false });
    // The agent's layout was never saved as the person's own.
    expect(asked).toEqual([]);
  });

  it('lights what a search finds without closing what is open or framing it, and clears with neither', async () => {
    server([7, 8]);
    const s = await load();
    s.setState({ panel: { kind: 'hub', id: 4 }, isolate: 'Notes' });
    await s.applyWindow(said({ type: 'highlight', query: 'sourdough' }));
    expect(asked).toEqual(['GET /api/search?q=sourdough&limit=500']);
    expect([...s.getState().lit!.ids]).toEqual([7, 8]);
    expect(s.getState()).toMatchObject({ view: 'brain', panel: { kind: 'hub', id: 4 }, isolate: 'Notes', frameLit: false });
    // No reason given: the page makes up the caption.
    expect(s.getState().driven).toMatchObject({ caption: 'Lighting “sourdough”', chips: ['“sourdough”', '2 entries'] });

    await s.applyWindow(said({ type: 'highlight' }));
    expect(s.getState().lit).toBeNull();
    expect(s.getState().driven).toMatchObject({ caption: 'Clearing the lit points', chips: [] });
  });

  it('clears the lit points for good: a search still on its way, the person’s or an agent’s, lights nothing after it', async () => {
    const answer = heldServer();
    const s = await load();
    s.setState({ lit: { ids: new Set([1]), label: '“pla”' } });
    // A search typed in one of the brain's views (LitPanel.tsx, BrainView.tsx) asks this before it lights its answer.
    const typed = s.startSearch();
    await s.applyWindow(said({ type: 'highlight' }));
    expect(s.getState().lit).toBeNull();
    expect(typed()).toBe(false);

    // Nothing is lit now, and an agent's own search is dropped all the same.
    const search = s.applyWindow(said({ type: 'highlight', query: 'sourdough' }));
    await s.applyWindow(said({ type: 'highlight' }));
    answer('sourdough', [7, 8]);
    await search;
    expect(s.getState().lit).toBeNull();
    expect(s.getState().driven?.caption).toBe('Clearing the lit points');

    // Words typed with nothing lit are still in the field, so their search goes on.
    const kept = s.startSearch();
    await s.applyWindow(said({ type: 'highlight' }));
    expect(kept()).toBe(true);
  });

  it('lights only the newest search: an agent’s that answers after another was asked changes nothing', async () => {
    const answer = heldServer();
    const s = await load();
    const older = s.applyWindow(said({ type: 'highlight', query: 'rye' }));
    const newer = s.applyWindow(said({ type: 'highlight', query: 'sourdough' }));
    answer('sourdough', [7, 8]);
    await newer;
    answer('rye', [3]);
    await older;
    expect([...s.getState().lit!.ids]).toEqual([7, 8]);
    expect(s.getState().driven?.caption).toBe('Lighting “sourdough”');

    // Nor does it take the view back from what the person has typed since.
    const agents = s.applyWindow(said({ type: 'highlight', query: 'bread' }));
    const typed = s.startSearch();
    answer('bread', [4]);
    await agents;
    expect(typed()).toBe(true);
    expect([...s.getState().lit!.ids]).toEqual([7, 8]);
  });

  it('leaves the person’s own search alone until it has points to light: not when its search fails, or was cleared', async () => {
    const answer = heldServer();
    const s = await load();
    // The person's words are in the field and their search on its way when the agent asks for its own.
    let typed = s.startSearch();
    let agents = s.applyWindow(said({ type: 'highlight', query: 'rye' }));
    answer('rye', 'fails');
    await agents;
    expect(s.getState().toasts.map((t) => t.text)).toEqual([expect.stringContaining('Claude Code asked to light “rye”, but the search failed')]);
    expect(typed()).toBe(true);

    typed = s.startSearch();
    agents = s.applyWindow(said({ type: 'highlight', query: 'bread' }));
    await s.applyWindow(said({ type: 'highlight' }));
    answer('bread', [4]);
    await agents;
    expect(s.getState().lit).toBeNull();
    expect(typed()).toBe(true);

    // Once it lights points, it is the newest, and the person's earlier search lights nothing over them.
    agents = s.applyWindow(said({ type: 'highlight', query: 'sourdough' }));
    answer('sourdough', [7, 8]);
    await agents;
    expect([...s.getState().lit!.ids]).toEqual([7, 8]);
    expect(typed()).toBe(false);
    // Points an agent names need no search, and light at once.
    typed = s.startSearch();
    await s.applyWindow(said({ type: 'highlight', entryIds: [3] }));
    expect([...s.getState().lit!.ids]).toEqual([3]);
    expect(typed()).toBe(false);
  });

  it('stays where Back went when an agent’s search answers after it', async () => {
    const answer = heldServer();
    const s = await load();
    await s.applyWindow(said({ type: 'show_in_brain', entryIds: [5], hubIds: [] }));
    const late = s.applyWindow(said({ type: 'highlight', query: 'rye' }));
    s.backFromAgent();
    expect(s.getState()).toMatchObject({ view: 'threads', lit: null, driven: null });
    answer('rye', [9]);
    await late;
    expect(s.getState()).toMatchObject({ view: 'threads', lit: null, driven: null });
  });

  it('opens a question, a hub or an entry; Close keeps the view and drops the caption', async () => {
    server();
    const s = await load();
    await s.applyWindow(said({ type: 'open_question', question: 'rose' }));
    expect(s.getState()).toMatchObject({ view: 'workbench', workbenchTab: 'questions', question: 'rose' });
    expect(s.getState().driven?.caption).toBe('Asking What rose and fell?');
    await s.applyWindow(said({ type: 'open_hub', hubId: 4, reason: 'Your garden hub' }));
    expect(s.getState().panel).toEqual({ kind: 'hub', id: 4 });
    expect(s.getState().driven).toMatchObject({ caption: 'Your garden hub', chips: ['Garden'] });
    await s.applyWindow(said({ type: 'open_entry', entryId: 9 }));
    expect(s.getState().panel).toEqual({ kind: 'entry', id: 9 });
    s.closeCaption();
    expect(s.getState()).toMatchObject({ panel: { kind: 'entry', id: 9 }, driven: null });
  });
});

describe('following the agents', () => {
  it('connects again after a wait that doubles, waits while locked, and connects at once on unlock', async () => {
    server();
    const s = await load();
    const stop = s.followAgents();
    const streams = () => asked.filter((a) => a === 'GET /api/window/stream').length;
    await vi.advanceTimersByTimeAsync(0);
    expect(streams()).toBe(1);
    await vi.advanceTimersByTimeAsync(s.RETRY_MS);
    expect(streams()).toBe(2);
    await vi.advanceTimersByTimeAsync(s.RETRY_MS);
    expect(streams()).toBe(2);
    await vi.advanceTimersByTimeAsync(s.RETRY_MS);
    expect(streams()).toBe(3);

    s.setState({ locked: true });
    await vi.advanceTimersByTimeAsync(s.MAX_RETRY_MS * 2);
    expect(streams()).toBe(3);
    s.setState({ locked: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(streams()).toBe(4);

    stop();
    await vi.advanceTimersByTimeAsync(s.MAX_RETRY_MS * 2);
    expect(streams()).toBe(4);
    expect(listeners.size).toBe(0);
  });

  it('ends the agent’s turn on the person’s own input, not on a script’s', async () => {
    server();
    const s = await load();
    const stop = s.followAgents();
    await s.applyWindow(said({ type: 'open_entry', entryId: 9 }));
    listeners.get('keydown')!({ isTrusted: false });
    expect(s.getState().driven?.driving).toBe(true);
    listeners.get('pointerdown')!({ isTrusted: true });
    expect(s.getState().driven).toMatchObject({ driving: false, caption: 'Opening an entry' });
    stop();
  });
});
