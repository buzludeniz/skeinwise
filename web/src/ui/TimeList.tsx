// The time list docked on the brain's left edge, under the layout switch: one "Time" button that unfolds the record's
// years, newest first, each folding open to its months and their entry counts (timeList.ts). Choosing a month lights
// the brain's points from that month, and choosing it again clears the light. The counts are the server's, the whole
// record's; the points are the brain's, which past 20,000 entries are a sample. It hides in compact windows and draws
// nothing while the brain is empty. It is never in the strip: only BrainView mounts it, and BrainView always draws the
// full brain (the Timeline's strip never mounts BrainView).

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { CalendarDays, ChevronRight } from 'lucide-preact';
import { clearLight, light, message, toast } from '../actions.ts';
import { api, qs } from '../api.ts';
import { useBrainModel } from '../brain/useBrain.ts';
import { fmtNum, plural } from '../format.ts';
import { useApp } from '../store.ts';
import { foldYears, idsByMonth, type MonthRow, type YearRow } from '../timeList.ts';
import type { Table } from '../types.ts';
import { Button } from './common.tsx';
import '../styles/s6.css';

const LIST_ID = 's6-time-list';

export function TimeList() {
  const brain = useApp((s) => s.brain);
  const compact = useApp((s) => s.compact);
  const revision = useApp((s) => s.revision);
  const lit = useApp((s) => s.lit);
  const model = useBrainModel();
  const [open, setOpen] = useState(false);
  const [years, setYears] = useState<{ revision: number; rows: YearRow[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  /** The years folded open; null until the person folds one, when the newest year is the open one. */
  const [unfolded, setUnfolded] = useState<Set<string> | null>(null);
  const wrap = useRef<HTMLDivElement>(null);

  // The counts load when the list first opens, and again when the record changes while it is open.
  useEffect(() => {
    if (!open || years?.revision === revision) return;
    let live = true;
    setFailed(null);
    api.get<Table>(`table${qs({ x: 'time', y: 'speaker' })}`).then(
      (table) => live && setYears({ revision, rows: foldYears(table) }),
      (error: unknown) => live && setFailed(message(error)),
    );
    return () => {
      live = false;
    };
  }, [open, revision]);

  const byMonth = useMemo(() => (model ? idsByMonth(model.data.points) : new Map<string, number[]>()), [model]);

  if (compact || !brain || brain.points.length === 0) return null;

  const isOpen = (y: YearRow) => (unfolded ? unfolded.has(y.year) : y.open);
  const fold = (y: YearRow) => {
    const next = new Set((years?.rows ?? []).filter(isOpen).map((r) => r.year));
    if (next.has(y.year)) next.delete(y.year);
    else next.add(y.year);
    setUnfolded(next);
  };
  const choose = (m: MonthRow) => {
    if (lit?.label === m.label) return clearLight();
    const ids = byMonth.get(m.key);
    // The month is on the server but the brain's sample holds none of it: nothing to light.
    if (!ids?.length) return toast(`The brain shows a sample, and none of ${m.label}’s ${plural(m.count, 'entry', 'entries')} is in it.`);
    light(ids, m.label);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !open) return;
    // The list closes; the brain's own Escape (which clears the light) waits for the next press.
    e.stopPropagation();
    setOpen(false);
    wrap.current?.querySelector<HTMLButtonElement>('.s6-time-toggle')?.focus();
  };

  return (
    <div ref={wrap} class="s6-time" onKeyDown={onKeyDown}>
      <Button
        icon={CalendarDays}
        small
        class="s6-time-toggle"
        aria-expanded={open}
        aria-controls={open ? LIST_ID : undefined}
        title="Entries by month"
        onClick={() => setOpen(!open)}
      >
        Time
      </Button>
      {open && (
        <div id={LIST_ID} class="s6-time-list" role="group" aria-label="Entries by month">
          {failed ? (
            <p class="s6-time-note">{failed}</p>
          ) : !years ? (
            <p class="s6-time-note">Counting…</p>
          ) : !years.rows.length ? (
            <p class="s6-time-note">No entry has a date.</p>
          ) : (
            <ul>
              {years.rows.map((y) => (
                <li key={y.year}>
                  {/* The names say in words what the row shows: "2026, 256 entries", "November 2026, 1 entry". A year
                      takes a label, as a hidden comma would read with a space before it; the label holds its visible
                      text, "2026 256", word for word. */}
                  <button
                    type="button"
                    class="s6-year"
                    aria-label={`${y.year}, ${plural(y.count, 'entry', 'entries')}`}
                    aria-expanded={isOpen(y)}
                    onClick={() => fold(y)}
                  >
                    <ChevronRight size={14} aria-hidden="true" />
                    <span class="s6-name">{y.year}</span>{' '}
                    <span class="s6-count">{fmtNum(y.count)}</span>
                  </button>
                  {isOpen(y) && (
                    <ul class="s6-months">
                      {y.months.map((m) => (
                        <li key={m.key}>
                          <button type="button" class="s6-month" aria-pressed={lit?.label === m.label} onClick={() => choose(m)}>
                            <span class="s6-name">{m.name}</span>
                            <span class="sr-only">{` ${y.year}, `}</span>
                            <span class="s6-count">{fmtNum(m.count)}</span>
                            <span class="sr-only"> {m.count === 1 ? 'entry' : 'entries'}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
