// The page's start: the token from the address (or a one-time code traded for it), the clip and seed-view switches, then
// the app.

import { render } from 'preact';
import { boot, openCommand, openEditor, openEntry, openNav, openPanel, light, message, toast } from './actions.ts';
import { api, initToken, qs } from './api.ts';
import { App } from './App.tsx';
import { offerToRemember } from './ui/Browsers.tsx';
import { growOnNextLoad } from './brain/useBrain.ts';
import { linkDegree } from './groups.ts';
import { getState, setState, type View } from './store.ts';
import type { Hit } from './types.ts';
import './styles.css';

const params = new URLSearchParams(location.search);
const clip = params.get('clip') === '1';
const seed = params.get('seedview');
const entry = Number(params.get('entry'));
const query = params.get('q');

if (clip) document.documentElement.classList.add('clip');
if (seed === 'grow') growOnNextLoad();

const narrow = window.matchMedia('(max-width: 699px)');
setState({ clip, compact: narrow.matches });
narrow.addEventListener('change', () => setState({ compact: narrow.matches }));

// The page waits for the token (a one-time code is traded for it first), so what only the token may change shows enabled.
// Seed views and clips are pictures of the app, so they get no offer to remember the browser.
void initToken()
  .then(() => {
    render(<App />, document.getElementById('app')!);
    return boot();
  })
  .then(applySeed)
  .then(() => (seed || clip ? undefined : offerAfterBoot()));

/** Offers to remember this browser once the record is open, when the page came in with the token. */
async function offerAfterBoot(): Promise<void> {
  const s = getState();
  if (s.ready && !s.fatal && !s.locked) await offerToRemember();
}

/** The note with the most links, for seed views that need an entry to show. */
function showcaseNote(): { id: number; title: string } | null {
  const brain = getState().brain;
  if (!brain?.points.length) return null;
  const degree = linkDegree(brain);
  let best = -1;
  brain.points.forEach((p, i) => {
    if (p[1] === 1 && (best < 0 || degree[i]! > degree[best]!)) best = i;
  });
  const p = brain.points[best < 0 ? 0 : best]!;
  return { id: p[0], title: p[8] };
}

async function applySeed(): Promise<void> {
  const s = getState();
  if (!s.ready || s.locked || s.fatal) return;
  if (seed && seed !== 'firstrun') setState({ firstRun: false });
  const views: Record<string, View> = { brain: 'brain', threads: 'threads', stats: 'stats', timeline: 'timeline', profile: 'profile', workbench: 'workbench', views: 'views' };
  if (seed && views[seed]) setState({ view: views[seed] });
  switch (seed) {
    // The Brain opens on the Neural view; the brain seed (and the e2e checks that use it) keep the Graph.
    case 'brain':
      setState({ brainMode: 'graph' });
      break;
    case 'neural':
      setState({ view: 'brain', brainMode: 'neural' });
      break;
    // The Neural view with a search lit and the newest entry landed as a spark, for screenshots and checks.
    case 'neural-lit': {
      const brain = getState().brain;
      const newest = brain?.points.reduce<(typeof brain.points)[number] | null>((a, p) => (!a || p[7] > a[7] ? p : a), null);
      setState({ view: 'brain', brainMode: 'neural', spark: newest ? newest[0] : null });
      break;
    }
    // The Galaxy view, and the same with something lit, for screenshots and checks.
    case 'galaxy':
      setState({ view: 'brain', brainMode: 'galaxy' });
      break;
    case 'galaxy-lit': {
      setState({ view: 'brain', brainMode: 'galaxy' });
      // Without a search of its own (&q=...), the biggest hub's entries are lit.
      const hubs = getState().brain?.hubs ?? [];
      const biggest = hubs.reduce<(typeof hubs)[number] | null>((a, h) => (!a || h.entries.length > a.entries.length ? h : a), null);
      if (!query && biggest) light(biggest.entries, biggest.name);
      break;
    }
    case 'rings':
    case 'clusters':
    case 'stream':
    case 'clock':
    case 'calendar':
      setState({ view: 'brain', brainMode: 'graph', layout: seed });
      break;
    // The brain opens on Clusters, so the Brain layout has a seed of its own.
    case 'brain-layout':
      setState({ view: 'brain', brainMode: 'graph', layout: 'brain' });
      break;
    case 'activity':
    case 'table':
      setState({ view: 'workbench', workbenchTab: seed });
      break;
    case 'guide':
      openPanel({ kind: 'guide' });
      break;
    case 'add':
      openPanel({ kind: 'add' });
      break;
    case 'reader': {
      const note = showcaseNote();
      if (note) openEntry(note.id);
      break;
    }
    case 'editor': {
      const note = showcaseNote();
      if (note) openEditor(note.id, note.title);
      break;
    }
    case 'settings':
      setState({ settingsOpen: true });
      break;
    case 'firstrun':
      setState({ firstRun: true });
      break;
    case 'menu':
      setState({ menuOpen: true });
      break;
    case 'command':
      openCommand(query ?? '');
      break;
    case 'hub': {
      const hubs = getState().brain?.hubs ?? [];
      const biggest = hubs.reduce<(typeof hubs)[number] | null>((a, h) => (!a || h.entries.length > a.entries.length ? h : a), null);
      if (biggest) openPanel({ kind: 'hub', id: biggest.id });
      break;
    }
    case 'review':
    case 'runs':
    case 'hubs':
    case 'folders':
    case 'inbox':
      openNav({ kind: seed });
      break;
  }
  if (Number.isInteger(entry) && entry > 0) openEntry(entry);
  if (query && seed !== 'command') {
    try {
      const res = await api.get<{ hits: Hit[] }>(`search${qs({ q: query, limit: 500 })}`);
      light(
        res.hits.map((h) => h.id),
        `“${query}”`,
      );
    } catch (error) {
      toast(`Search failed: ${message(error)}`, { tone: 'error' });
    }
  }
}
