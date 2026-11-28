// The one thing worth doing next, for the card on the brain's canvas (ui/NextStepCard.tsx): bring files into an
// empty record, organise a record the organiser hasn't run on, review the notes it flagged, or nothing at all. The
// first of these, ADD_STEP, is shown by the brain's own empty state (views/BrainView.tsx) rather than by the card, with
// these same words. Pure, so the unit tests can run it without a page.

import { fmtNum, plural } from './format.ts';
import type { ReviewItem, Run } from './types.ts';

export type StepKind = 'add' | 'organise' | 'review';

export interface NextStep {
  kind: StepKind;
  /** Names the step for the card's close button: a closed card stays away until the key changes. */
  key: string;
  /** The card's one sentence. */
  sentence: string;
  /** The button's words. */
  action: string;
  /** True while an organising run started from this page is going: the button waits. */
  busy: boolean;
}

export interface StepState {
  /** How many entries the record holds. */
  entries: number;
  /** The organiser's runs (organiserState). */
  runs: readonly Pick<Run, 'task'>[];
  /** The notes waiting for review (organiserState's open review items). */
  review: readonly Pick<ReviewItem, 'id'>[];
  /** Whether an organising run started from this page is going (the store's job, not finished). */
  going: boolean;
}

/**
 * Whether the organiser has run on the record. The Organiser screen's own button (OrganiseButton in
 * views/Organiser.tsx) asks the same, so the card offers a first run exactly where that button reads "Organise the
 * record", and starts it with the same scope.
 */
export function hasOrganised(runs: readonly Pick<Run, 'task'>[]): boolean {
  return runs.some((r) => r.task !== 'correction' && r.task !== 'ask');
}

/**
 * The step for an empty record. The brain's empty state shows it in place of the card (which draws nothing on an empty
 * brain), so its sentence and its button's words are written here once, for both.
 */
export const ADD_STEP: Readonly<NextStep> = Object.freeze({
  kind: 'add',
  key: 'add',
  sentence: 'Your record is empty: bring in a chat export, a note folder or your agent history.',
  action: 'Add your first files',
  busy: false,
});

/** The step, first match wins: an empty record, then a record not organised yet, then notes waiting for review. */
export function nextStep(s: StepState): NextStep | null {
  if (s.entries <= 0) return ADD_STEP;
  if (!hasOrganised(s.runs)) {
    return {
      kind: 'organise',
      key: 'organise',
      sentence: `Your record holds ${s.entries === 1 ? '1 entry' : `${fmtNum(s.entries)} entries`} that the organiser hasn’t sorted yet.`,
      action: s.going ? 'Organising…' : 'Organise my record',
      busy: s.going,
    };
  }
  if (s.review.length) {
    const n = s.review.length;
    return {
      kind: 'review',
      // The count names the step, as the button says it: a closed card comes back when the number changes.
      key: `review:${n}`,
      sentence: `The organiser has a change ready for ${plural(n, 'note')} that newer entries may have overtaken.`,
      action: `Review ${plural(n, 'change')}`,
      busy: false,
    };
  }
  return null;
}

/** Where the closed step's key is kept: for this tab's session only, not in the settings. */
export const CLOSED_KEY = 'skeinwise.nextStep.closed';

/** Whether the card shows: there is a step, and it isn't the one the person closed. */
export function shows(step: NextStep | null, closed: string | null): step is NextStep {
  return step !== null && step.key !== closed;
}
