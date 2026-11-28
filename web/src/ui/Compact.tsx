// The compact window's tabs: Brain, Threads, Write, Add and More. Below 700 px wide they replace the rail. The rail's
// AI status goes with it, so here it leads More's sheet and opens the same work drawer, and while a run goes or Live
// capture is on the More tab carries a dot.

import type { Ref } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { LucideIcon } from 'lucide-preact';
import {
  Activity,
  Brain,
  CalendarRange,
  Ellipsis,
  FlaskConical,
  FolderTree,
  GraduationCap,
  Hash,
  LayoutDashboard,
  ListChecks,
  ListTodo,
  NotebookText,
  PenLine,
  Plus,
  Search,
  Settings as SettingsIcon,
  Undo2,
  UserRound,
  Workflow,
} from 'lucide-preact';
import { canUndo, go, openCommand, openEditor, openNav, undo } from '../actions.ts';
import { setState, useApp } from '../store.ts';
import '../styles/s9.css';
import { statusSentence } from '../work.ts';
import { useWork, WorkDrawer } from './WorkDrawer.tsx';

interface TabProps {
  icon: LucideIcon;
  label: string;
  on?: boolean;
  onClick: () => void;
  badge?: number;
  /** Work going on: a dot, and these words after the label for a screen reader, so the name still starts with it. */
  busy?: string;
  tabRef?: Ref<HTMLButtonElement>;
}

function Tab({ icon: Icon, label, on, onClick, badge, busy, tabRef }: TabProps) {
  return (
    <button type="button" ref={tabRef} class={`tab${on ? ' on' : ''}`} aria-current={on ? 'page' : undefined} onClick={onClick}>
      <Icon size={20} aria-hidden="true" />
      <span>{label}</span>
      {busy ? (
        <>
          {/* "More (Live)": the tab's items are flex boxes, so the name puts a space before the bracket. */}
          <span class="sr-only">({busy})</span>
          <span class="tab-dot" aria-hidden="true" />
        </>
      ) : null}
      {badge ? <span class="badge">{badge}</span> : null}
    </button>
  );
}

const MORE: [LucideIcon, string, () => void][] = [
  [ListChecks, 'Review', () => openNav({ kind: 'review' })],
  [FolderTree, 'Folders', () => openNav({ kind: 'folders' })],
  [Workflow, 'Runs', () => openNav({ kind: 'runs' })],
  [Undo2, 'Undo', () => void undo()],
  [CalendarRange, 'Timeline', () => go('timeline')],
  [FlaskConical, 'Workbench', () => go('workbench')],
  [LayoutDashboard, 'Views', () => go('views')],
  [ListTodo, 'Assistant', () => go('assistant')],
  [UserRound, 'Profile', () => go('profile')],
  [Hash, 'Stats', () => go('stats')],
  [GraduationCap, 'Guide', () => go('guide')],
  [Search, 'Search', () => openCommand()],
  [SettingsIcon, 'Settings', () => setState({ settingsOpen: true })],
];

export function CompactTabs() {
  const view = useApp((s) => s.view);
  const panel = useApp((s) => s.panel?.kind);
  const editor = useApp((s) => s.editor !== null);
  const review = useApp((s) => s.organiser.review.filter((r) => r.status === 'open').length);
  const sentence = statusSentence(useWork());
  const [more, setMore] = useState(false);
  const [workOpen, setWorkOpen] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const moreTab = useRef<HTMLButtonElement>(null);
  // As the rail's closeWork: focus goes back to the More tab, from the drawer or from the sheet's item that closed it,
  // unless the person has moved it elsewhere in the meantime.
  const closeWork = useCallback(() => {
    setWorkOpen(false);
    const now = document.activeElement;
    if (!now || now === document.body || now.closest('#work-drawer, .sheet')) moreTab.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!more) return;
    sheet.current?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMore(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [more]);

  const pick = (fn: () => void) => () => {
    setMore(false);
    fn();
  };

  return (
    <>
      {more && (
        // modal-open: the sheet takes Escape before the work drawer under it, as the dialogs do (WorkDrawer's escapeTaken).
        <div class="overlay sheet-overlay modal-open" onPointerDown={(e) => e.target === e.currentTarget && setMore(false)}>
          <div class="sheet" role="menu" aria-label="More" ref={sheet}>
            <button
              type="button"
              role="menuitem"
              class={`sheet-item sheet-status${sentence.active ? ' active' : ''}`}
              aria-expanded={workOpen}
              aria-controls={workOpen ? 'work-drawer' : undefined}
              onClick={pick(() => (workOpen ? closeWork() : setWorkOpen(true)))}
            >
              <Activity size={18} aria-hidden="true" />
              <span>{sentence.full}</span>
            </button>
            {MORE.map(([Icon, label, fn]) => (
              <button key={label} type="button" role="menuitem" class="sheet-item" onClick={pick(fn)}>
                <Icon size={18} aria-hidden="true" />
                <span>{label === 'Undo' && canUndo() ? `Undo: ${canUndo()}` : label}</span>
                {label === 'Review' && review ? <span class="badge">{review}</span> : null}
              </button>
            ))}
          </div>
        </div>
      )}
      <nav class="compact-tabs" aria-label="Views">
        <Tab icon={Brain} label="Brain" on={!editor && view === 'brain' && panel !== 'add'} onClick={() => go('brain')} />
        <Tab icon={NotebookText} label="Threads" on={!editor && view === 'threads' && panel !== 'add'} onClick={() => go('threads')} />
        <Tab icon={PenLine} label="Write" on={editor} onClick={() => openEditor(null)} />
        <Tab icon={Plus} label="Add" on={panel === 'add'} onClick={() => go('add')} />
        <Tab
          icon={Ellipsis}
          label="More"
          on={more}
          badge={review || undefined}
          busy={sentence.active ? sentence.short : undefined}
          tabRef={moreTab}
          onClick={() => setMore(!more)}
        />
      </nav>
      {workOpen && <WorkDrawer onClose={closeWork} />}
    </>
  );
}
