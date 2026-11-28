// The next-step card on the brain's canvas, top right under the brain's own controls: one sentence and one button for
// the one thing worth doing next (nextStep.ts), and a close button that keeps the card away until the step changes, for
// this tab's session only (sessionStorage, not the settings). It draws nothing while the brain is empty: the brain's
// own empty state shows the first step itself, with the same sentence and button words (ADD_STEP in nextStep.ts), so
// the canvas doesn't say it twice. And nothing in the strip: only BrainView mounts it, and BrainView always draws the
// full brain (the Timeline's strip never mounts BrainView).

import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ListChecks, type LucideIcon, Plus, Sparkles, X } from 'lucide-preact';
import { go, message, openNav, organise, toast } from '../actions.ts';
import { CLOSED_KEY, nextStep, type NextStep, shows, type StepKind } from '../nextStep.ts';
import { useApp } from '../store.ts';
import { Button } from './common.tsx';
import '../styles/s6.css';

const ICONS: Record<StepKind, LucideIcon> = { add: Plus, organise: Sparkles, review: ListChecks };

function act(step: NextStep): void {
  if (step.kind === 'add') go('add');
  // A first run, so the whole record, as the Organiser screen's own button starts it (OrganiseButton).
  else if (step.kind === 'organise') void organise({ task: 'all', scope: 'all' }).catch((error: unknown) => toast(message(error), { tone: 'error' }));
  else openNav({ kind: 'review' });
}

/** The gap between the brain's controls and the card, in px. */
const GAP = 8;

export function NextStepCard() {
  const brain = useApp((s) => s.brain);
  const runs = useApp((s) => s.organiser.runs);
  const review = useApp((s) => s.organiser.review);
  const going = useApp((s) => s.job !== null && !s.job.finished);
  const [closed, setClosed] = useState(() => sessionStorage.getItem(CLOSED_KEY));
  const ref = useRef<HTMLElement>(null);
  const [top, setTop] = useState<number | null>(null);

  const empty = !brain || brain.points.length === 0;
  const step = empty ? null : nextStep({ entries: brain.total ?? brain.points.length, runs, review, going });
  const visible = shows(step, closed);

  // The card sits under the brain's controls, whose height changes with the lit chip above them: it follows them.
  useLayoutEffect(() => {
    const card = ref.current;
    const controls = card?.parentElement?.querySelector<HTMLElement>(':scope > .brain-top');
    if (!card || !controls) return;
    const place = () => setTop(controls.offsetTop + controls.offsetHeight + GAP);
    place();
    const watch = new ResizeObserver(place);
    watch.observe(controls);
    return () => watch.disconnect();
  }, [visible]);

  if (!visible) return null;
  const close = () => {
    sessionStorage.setItem(CLOSED_KEY, step.key);
    setClosed(step.key);
  };
  return (
    <aside ref={ref} class="s6-next" aria-label="Next step" style={top === null ? undefined : { top: `${top}px` }}>
      <p>{step.sentence}</p>
      <Button icon={ICONS[step.kind]} kind="primary" small disabled={step.busy} onClick={() => act(step)}>
        {step.action}
      </Button>
      <Button icon={X} kind="quiet" small class="s6-next-close" aria-label="Hide this step" title="Hide until the next step" onClick={close} />
    </aside>
  );
}
