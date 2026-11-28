// The rail, in three tiers: the places (Brain, Threads, Questions), the verbs (Write, Add), then More, which folds the
// rest. Over them sit the mark (opening the app menu) and Search; under them the "Woven from N entries" footer, and
// under that the AI's status, which opens the work drawer. Keys 1 to 9 open the places and the first six of More.

import type { LucideIcon } from 'lucide-preact';
import {
  Activity,
  Brain,
  CalendarRange,
  ChevronDown,
  Compass,
  FlaskConical,
  GraduationCap,
  Hash,
  LayoutDashboard,
  ListTodo,
  MessageCircleQuestionMark,
  PenLine,
  Plus,
  Search,
  UserRound,
} from 'lucide-preact';
import { useCallback, useRef, useState } from 'preact/hooks';
import { go, openCommand, openEditor } from '../actions.ts';
import { fmtNum } from '../format.ts';
import { type AppState, getState, setState, type Target, useApp } from '../store.ts';
import { statusSentence } from '../work.ts';
import { Logo, MOD } from './common.tsx';
import { MiniBrain } from './MiniBrain.tsx';
import { useWork, WorkDrawer } from './WorkDrawer.tsx';

/** What a rail item opens: a view or side panel, the Questions tab, or a new note. */
export type RailTarget = Target | 'questions' | 'write';
type Tier = 'place' | 'verb' | 'more';

export const RAIL: { target: RailTarget; label: string; icon: LucideIcon; hint: string; tier: Tier }[] = [
  { target: 'brain', label: 'Brain', icon: Brain, hint: 'The 3D view of the record', tier: 'place' },
  { target: 'threads', label: 'Threads', icon: Compass, hint: 'Folders, hubs, threads and notes', tier: 'place' },
  { target: 'questions', label: 'Questions', icon: MessageCircleQuestionMark, hint: 'Plain questions about the record, answered with charts', tier: 'place' },
  { target: 'write', label: 'Write', icon: PenLine, hint: 'A new note', tier: 'verb' },
  { target: 'add', label: 'Add', icon: Plus, hint: 'Add files, a note or a source', tier: 'verb' },
  { target: 'stats', label: 'Stats', icon: Hash, hint: 'Plain figures about the record', tier: 'more' },
  { target: 'timeline', label: 'Timeline', icon: CalendarRange, hint: 'Activity over time', tier: 'more' },
  { target: 'profile', label: 'Profile', icon: UserRound, hint: 'What the record says about you', tier: 'more' },
  { target: 'workbench', label: 'Workbench', icon: FlaskConical, hint: 'The table builder and Activity', tier: 'more' },
  { target: 'views', label: 'Views', icon: LayoutDashboard, hint: 'Charts and lists you pick or describe', tier: 'more' },
  { target: 'assistant', label: 'Assistant', icon: ListTodo, hint: 'Your brief, open loops and tasks', tier: 'more' },
  { target: 'guide', label: 'Guide', icon: GraduationCap, hint: 'How to read the brain', tier: 'more' },
];

/** The items keys 1 to 9 open, in key order: the places, then More's first six. The verbs have no key. */
export const RAIL_KEYS: RailTarget[] = ['brain', 'threads', 'questions', 'stats', 'timeline', 'profile', 'workbench', 'views', 'assistant'];

/** Opens a rail item. Questions is the Workbench's first tab; Workbench itself opens on its tables, not on Questions. */
export function openRail(target: RailTarget): void {
  if (target === 'write') {
    openEditor(null);
    return;
  }
  if (target === 'questions' || target === 'workbench') {
    go('workbench');
    if (target === 'questions') setState({ workbenchTab: 'questions' });
    else if (getState().workbenchTab === 'questions') setState({ workbenchTab: 'table' });
    return;
  }
  go(target);
}

export function isActive(target: RailTarget, s: Pick<AppState, 'view' | 'panel' | 'editor' | 'workbenchTab'>): boolean {
  const panel = s.panel?.kind;
  if (target === 'guide' || target === 'add') return panel === target;
  if (target === 'write') return s.editor !== null && s.editor.id === null;
  if (panel === 'guide') return false;
  if (target === 'questions') return s.view === 'workbench' && s.workbenchTab === 'questions';
  if (target === 'workbench') return s.view === 'workbench' && s.workbenchTab !== 'questions';
  return s.view === target;
}

export function Rail() {
  const view = useApp((s) => s.view);
  const panel = useApp((s) => s.panel);
  const editor = useApp((s) => s.editor);
  const workbenchTab = useApp((s) => s.workbenchTab);
  const entries = useApp((s) => s.status?.entries ?? 0);
  const review = useApp((s) => s.organiser.review.filter((r) => r.status === 'open').length);
  const menuOpen = useApp((s) => s.menuOpen);
  const sentence = statusSentence(useWork());
  const [moreOpen, setMoreOpen] = useState(false);
  const [workOpen, setWorkOpen] = useState(false);
  const workButton = useRef<HTMLButtonElement>(null);
  const closeWork = useCallback(() => {
    setWorkOpen(false);
    // Focus goes back to the button, unless the person has moved it out of the drawer in the meantime.
    const now = document.activeElement;
    if (!now || now === document.body || now.closest('#work-drawer')) workButton.current?.focus({ preventScroll: true });
  }, []);
  const on = (target: RailTarget) => isActive(target, { view, panel, editor, workbenchTab });

  const item = ({ target, label, icon: Icon, hint, tier }: (typeof RAIL)[number]) => {
    const active = on(target);
    const n = RAIL_KEYS.indexOf(target);
    const key = n >= 0 ? String(n + 1) : null;
    return (
      <button
        key={target}
        type="button"
        class={`rail-item${active ? ' on' : ''}${tier === 'verb' ? ' rail-verb' : ''}`}
        aria-current={active ? 'page' : undefined}
        title={key ? `${hint} (${key})` : hint}
        onClick={() => openRail(target)}
      >
        <Icon size={20} aria-hidden="true" />
        <span>{label}</span>
        {key && (
          <span class="rail-key" aria-hidden="true">
            {key}
          </span>
        )}
        {target === 'threads' && review > 0 && (
          <span class="badge" aria-label={`${review} notes to review`}>
            {review}
          </span>
        )}
      </button>
    );
  };
  const tier = (t: Tier) => RAIL.filter((r) => r.tier === t);
  // Folded, More still shows the item that is open, so the rail always says where the person is.
  const more = tier('more').filter((r) => moreOpen || on(r.target));

  return (
    <>
      <nav class="rail" aria-label="Views">
        <button
          type="button"
          class="rail-mark"
          aria-label="Skeinwise menu"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setState({ menuOpen: !menuOpen })}
        >
          <Logo size={30} />
        </button>
        <button type="button" class="rail-item" onClick={() => openCommand()} title={`Search (${MOD}K)`}>
          <Search size={20} aria-hidden="true" />
          <span>Search</span>
          <span class="rail-key" aria-hidden="true">
            {MOD}K
          </span>
        </button>
        <div class="rail-sep" />
        {tier('place').map(item)}
        <div class="rail-sep" />
        {tier('verb').map(item)}
        <div class="rail-sep" />
        <button
          type="button"
          class={`rail-item rail-more${moreOpen ? ' open' : ''}`}
          aria-expanded={moreOpen}
          aria-controls="rail-more"
          title={moreOpen ? 'Fold the other views away' : 'Stats, Timeline, Profile, Workbench, Views, Assistant and Guide'}
          onClick={() => setMoreOpen(!moreOpen)}
        >
          <ChevronDown size={20} aria-hidden="true" />
          <span>More</span>
        </button>
        <div id="rail-more" class="rail-more-list">
          {more.map(item)}
        </div>
        <MiniBrain />
        <button type="button" class="rail-foot" onClick={() => go('stats')} title="Open Stats">
          Woven from <strong>{fmtNum(entries)}</strong> {entries === 1 ? 'entry' : 'entries'}
        </button>
        <button
          type="button"
          ref={workButton}
          class={`rail-work${sentence.active ? ' active' : ''}`}
          aria-label={sentence.full}
          title={sentence.full}
          aria-expanded={workOpen}
          aria-controls={workOpen ? 'work-drawer' : undefined}
          onClick={() => (workOpen ? closeWork() : setWorkOpen(true))}
        >
          <Activity size={16} aria-hidden="true" />
          <span>{sentence.short}</span>
        </button>
      </nav>
      {/* Outside the nav, so the drawer is a landmark of its own. */}
      {workOpen && <WorkDrawer onClose={closeWork} />}
    </>
  );
}
