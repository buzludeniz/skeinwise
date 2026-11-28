// The entries behind one cell or mark of a chart, newest first, with a way to light them in the brain.

import { useEffect, useState } from 'preact/hooks';
import { Brain, X } from 'lucide-preact';
import { go, light, message, openEntry, openThread, toast } from '../actions.ts';
import { api, qs } from '../api.ts';
import { fmtDate, plural, speakerName } from '../format.ts';
import type { EntryRow } from '../types.ts';
import { Button } from '../ui/common.tsx';

/** `path` answers `{ total, entries }` for the query `q`: the table builder's cells, or a question's marks. */
export function CellEntries({ path = 'table/cell', q, label, onClose }: { path?: string; q: Record<string, string>; label: string; onClose: () => void }) {
  const [data, setData] = useState<{ total: number; entries: EntryRow[] } | null>(null);
  useEffect(() => {
    let live = true;
    setData(null);
    api.get<{ total: number; entries: EntryRow[] }>(`${path}${qs(q)}`).then(
      (d) => live && setData(d),
      (e: unknown) => live && toast(message(e), { tone: 'error' }),
    );
    return () => {
      live = false;
    };
  }, [path, JSON.stringify(q)]);
  return (
    <section class="card cell-entries" aria-label={`Entries: ${label}`}>
      <header class="row">
        <h3>{label}</h3>
        {data && <span class="soft">{plural(data.total, 'entry', 'entries')}</span>}
        {data && data.total > 0 && (
          <Button icon={Brain} small onClick={() => {
            light(data.entries.map((e) => e.id), label);
            go('brain');
          }}>
            Light in the brain
          </Button>
        )}
        <Button icon={X} small kind="quiet" aria-label="Close the list" onClick={onClose} />
      </header>
      {!data ? (
        <p class="soft">Gathering…</p>
      ) : (
        <ul class="item-list">
          {data.entries.map((e) => (
            <li key={e.id}>
              <button type="button" class="item" onClick={() => (e.threadId ? openThread(e.threadId, e.id) : openEntry(e.id))}>
                <span class="item-title">{e.title || 'Untitled'}</span>
                <span class="item-meta">
                  {fmtDate(e.createdAt)} · {speakerName(e.speaker)} · {e.source}
                </span>
              </button>
            </li>
          ))}
          {data.total > data.entries.length && <li class="soft small pad">The first {data.entries.length} are shown.</li>}
        </ul>
      )}
    </section>
  );
}
