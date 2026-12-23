// What the Neural and Galaxy views share: the search that lights matching entries, and the inspector that lists what
// is lit, with the search's matches marked. Each view says how to name an entry's area and what to say about the lit
// entries in its own picture; the look is neural.css's, for both views.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Search, X } from 'lucide-preact';
import { clearLight, light, message, openEntry, startSearch, toast } from '../actions.ts';
import { api, qs } from '../api.ts';
import { KIND_NAMES } from '../brain/parts.ts';
import { fmtDate, fmtNum, plural } from '../format.ts';
import { useApp } from '../store.ts';
import type { BrainData, Hit } from '../types.ts';
import { Button } from '../ui/common.tsx';

/** A search snippet, with its matches (marked [ and ] by the server) as <mark>. */
export function Snippet({ text }: { text: string }) {
  const parts = text.split(/(\[[^\]]*\])/g);
  return <>{parts.map((p, i) => (p.startsWith('[') && p.endsWith(']') ? <mark key={i}>{p.slice(1, -1)}</mark> : p))}</>;
}

/** The words of a lit search, from its label (“words”), or null when what is lit is not a search. */
export const quoted = (label: string): string | null => /^“(.+)”$/.exec(label)?.[1] ?? null;

/** "In Garden, Work and Inbox." for a list of area names, or nothing. */
export const inAreas = (areas: string[]): string =>
  areas.length ? `In ${areas.length > 1 ? `${areas.slice(0, -1).join(', ')} and ${areas[areas.length - 1]}` : areas[0]}.` : '';

/** The search field over a 3D view: typing lights the matching entries, Esc or an empty field clears them. */
export function LightSearch() {
  const lit = useApp((s) => s.lit);
  const [text, setText] = useState(() => (lit ? (quoted(lit.label) ?? '') : ''));
  const timer = useRef(0);
  // The field follows what is lit: empty when nothing is, and the words of a search lit from elsewhere (a seed, an agent).
  // A layout effect, so it follows in the moment a search lights its matches: an effect waits for the next frame, and a
  // letter typed before then was lost.
  useLayoutEffect(() => {
    if (!lit) setText('');
    else {
      const q = quoted(lit.label);
      if (q !== null) setText((t) => (t.trim() === q ? t : q));
    }
  }, [lit]);
  const run = (q: string) => {
    window.clearTimeout(timer.current);
    // An earlier search may answer after this one, and that answer is dropped.
    const counts = startSearch();
    if (!q.trim()) {
      clearLight();
      return;
    }
    timer.current = window.setTimeout(async () => {
      try {
        const res = await api.get<{ hits: Hit[] }>(`search${qs({ q, limit: 500 })}`);
        if (!counts()) return;
        light(
          res.hits.map((h) => h.id),
          `“${q.trim()}”`,
        );
      } catch (error) {
        if (counts()) toast(`Search failed: ${message(error)}`, { tone: 'error' });
      }
    }, 180);
  };
  return (
    <label class="brain-search">
      <Search size={15} aria-hidden="true" />
      <span class="sr-only">Light up matching entries</span>
      <input
        type="search"
        placeholder="Light up…"
        value={text}
        onInput={(e) => {
          const v = (e.currentTarget as HTMLInputElement).value;
          setText(v);
          run(v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setText('');
            run('');
            (e.currentTarget as HTMLInputElement).blur();
          }
        }}
      />
    </label>
  );
}

const ROWS = 8;

export interface LitInspectorProps {
  refEl: { current: HTMLElement | null };
  brain: BrainData;
  /** The area an entry is drawn in, for its row. */
  areaOf(id: number): string | undefined;
  /** What the view says about the lit entries, after the count: where they are in its picture. */
  note: string;
  /** The panel attribute the view's scene looks for, to keep its labels clear of the panel. */
  panel?: Record<string, string>;
}

/** What is lit: how many, where, and the entries, newest first, with the search's matches marked. */
export function LitInspector({ refEl, brain, areaOf, note, panel }: LitInspectorProps) {
  const lit = useApp((s) => s.lit)!;
  const [all, setAll] = useState(false);
  const [hits, setHits] = useState<{ q: string; byId: Map<number, Hit> } | null>(null);
  const q = quoted(lit.label);
  useEffect(() => setAll(false), [lit]);
  // The search's snippets, when what is lit is a search (the person's, a seed's or an agent's).
  useEffect(() => {
    if (!q || hits?.q === q) return;
    let gone = false;
    api
      .get<{ hits: Hit[] }>(`search${qs({ q, limit: 500 })}`)
      .then((res) => !gone && setHits({ q, byId: new Map(res.hits.map((h) => [h.id, h])) }))
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [q]);
  const byId = useMemo(() => new Map(brain.points.map((p) => [p[0], p])), [brain]);
  const sources = useMemo(() => new Map(brain.sources.map((s) => [s.id, s.label])), [brain]);
  const ids = [...lit.ids];
  ids.sort((a, b) => (byId.get(b)?.[7] ?? 0) - (byId.get(a)?.[7] ?? 0));
  const rows = all ? ids : ids.slice(0, ROWS);
  const n = lit.ids.size;
  const snip = hits && hits.q === q ? hits.byId : null;
  return (
    <aside class="neural-insp glass" aria-label="What is lit" ref={refEl} {...panel}>
      <header>
        <div>
          <h2>{q ? `${plural(n, 'entry', 'entries')} match “${q}”` : `${plural(n, 'entry', 'entries')} lit`}</h2>
          <p>
            {!q && `${lit.label}. `}
            {note}
          </p>
        </div>
        <Button icon={X} kind="quiet" small aria-label="Clear the lit entries" title="Clear (Esc)" onClick={clearLight} />
      </header>
      <ul class="neural-hits">
        {rows.map((id) => {
          const p = byId.get(id);
          const h = snip?.get(id);
          const title = h?.title || p?.[8] || 'Untitled';
          return (
            <li key={id}>
              <button type="button" onClick={() => openEntry(id)}>
                <span class="neural-hit-title">{title}</span>
                {h?.snippet && (
                  <span class="neural-hit-snippet">
                    <Snippet text={h.snippet} />
                  </span>
                )}
                <span class="neural-hit-meta">
                  {[p ? KIND_NAMES[p[1]] : h?.kind, p ? sources.get(p[3]) : h?.sourceLabel, p ? fmtDate(p[7]) : h ? fmtDate(h.createdAt) : null, areaOf(id)]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {n > ROWS && (
        <Button kind="quiet" small onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? 'Show fewer' : `Show all ${fmtNum(n)}`}
        </Button>
      )}
    </aside>
  );
}
