// The work drawer: what the organiser is doing and has done, one row per run, newest first, and this month's tokens.
// It opens from the status button at the foot of the rail (Rail.tsx) and sits over the right edge. There is no Stop or
// Pause here: a run is left to finish. The figures come from work.ts.

import { X } from 'lucide-preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { refreshStatus } from '../actions.ts';
import { api } from '../api.ts';
import { getState, type Organiser, setState, useApp } from '../store.ts';
import '../styles/s3.css';
import { localText, remoteText, statusSentence, statusWord, tokenMeter, type WorkInput, type WorkRow, workRows } from '../work.ts';
import { Button } from './common.tsx';

/** The store's slices the sentence and the drawer are worked out from. */
export function useWork(): WorkInput {
  const job = useApp((s) => s.job);
  const runs = useApp((s) => s.organiser.runs);
  const live = useApp((s) => s.status?.live ?? null);
  const config = useApp((s) => s.config);
  return { job, runs, live, models: { local: config?.ai.local.model ?? '', remote: config?.ai.remote.model ?? '' } };
}

/** True while something that takes Escape for itself is open over the page. */
function escapeTaken(): boolean {
  const s = getState();
  return s.command.open || s.settingsOpen || s.menuOpen || s.firstRun || !!document.querySelector('.modal-open');
}

/** Loads the runs and Live capture's status again, so the drawer opens on what is true now. */
async function refresh(): Promise<void> {
  void refreshStatus();
  try {
    const organiser = await api.get<Organiser>('organiser');
    setState({ organiser });
  } catch {
    // The list the page already has stays; the next load of the record brings a new one.
  }
}

export function WorkDrawer({ onClose }: { onClose: () => void }) {
  const input = useWork();
  const cap = useApp((s) => s.config?.usageCap.monthlyTokens ?? null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const rows = workRows(input, now);
  const ticking = rows.some((r) => r.status === 'running');

  // A layout effect, as for Escape below: an effect waits for the next frame, and took back the focus a quick Tab had
  // moved on to the Close button.
  useLayoutEffect(() => heading.current?.focus({ preventScroll: true }), []);
  useEffect(() => void refresh(), []);

  // "12 s so far" counts up while a run goes. Text, not motion.
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);

  // The drawer sits over everything but the dialogs, so it takes Escape first: before a side panel under it, or the
  // brain's lit points. A layout effect, so the listener is there as soon as the drawer shows: an effect waits for the
  // next frame, and an Escape pressed before then went to the panel under it.
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || escapeTaken()) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const meter = tokenMeter(input.job, input.runs, cap ?? 0, now);
  return (
    <aside class="work-drawer" id="work-drawer" aria-label="Work">
      <header class="work-head">
        <h2 class="work-title" tabIndex={-1} ref={heading}>
          Work
        </h2>
        <Button icon={X} kind="quiet" aria-label="Close" title="Close (Esc)" onClick={onClose} />
      </header>
      {/* Focusable, so a keyboard can scroll a list that holds no link or button (WCAG 2.1.1). */}
      <div class="work-body" tabIndex={0}>
        <p class="work-now">{statusSentence(input).full}</p>
        {rows.length ? (
          <ol class="work-rows">
            {rows.map((row) => (
              <Row key={row.key} row={row} />
            ))}
          </ol>
        ) : (
          <p class="work-soft">No runs yet. Organising a record lists its runs here.</p>
        )}
      </div>
      <footer class="work-foot">
        <h3 class="work-foot-title">Tokens this month</h3>
        {cap !== null && (
          <>
            <p class="work-meter-line">
              <span>Remote model</span>
              <span class="work-figure">{remoteText(meter)}</span>
            </p>
            <div
              class="work-bar"
              role="meter"
              aria-label="Remote model tokens this month"
              aria-valuemin={0}
              aria-valuemax={meter.cap}
              aria-valuenow={Math.min(meter.remote, meter.cap)}
              aria-valuetext={remoteText(meter)}
            >
              <span class="work-bar-fill" style={{ width: `${meter.share * 100}%` }} />
            </div>
          </>
        )}
        <p class="work-meter-line">
          <span>Local model</span>
          <span class="work-figure">{localText(meter)}</span>
        </p>
        {meter.atLeast && <p class="work-soft work-note">The list holds the newest 100 runs, so this month may hold more.</p>}
      </footer>
    </aside>
  );
}

function Row({ row }: { row: WorkRow }) {
  const { progress } = row;
  return (
    <li class={`work-row${row.status === 'running' ? ' running' : ''}`}>
      <p class="work-row-top">
        <span class="work-task">{row.task}</span>
        <span class={`work-status s-${row.status}`}>{statusWord(row.status)}</span>
      </p>
      <p class="work-soft">{row.engine}</p>
      {progress && (
        // The line names the request being sent, so the ones before it are the ones answered.
        <div
          class="work-bar"
          role="progressbar"
          aria-label={`${row.task}: requests answered`}
          aria-valuemin={0}
          aria-valuemax={progress.of}
          aria-valuenow={progress.at - 1}
          aria-valuetext={`Sending request ${progress.at} of ${progress.of}`}
        >
          <span class="work-bar-fill" style={{ width: `${((progress.at - 1) / progress.of) * 100}%` }} />
        </div>
      )}
      <p class="work-meta work-soft">
        {row.time && <span>{row.time}</span>}
        <span>{row.tokens}</span>
      </p>
    </li>
  );
}
