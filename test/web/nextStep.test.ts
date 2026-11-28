import { describe, expect, it } from 'vitest';
import { hasOrganised, nextStep, shows, type StepState } from '../../web/src/nextStep.ts';

const ORGANISED = [{ task: 'tag' }, { task: 'hub' }] as const;
const base: StepState = { entries: 612, runs: ORGANISED, review: [], going: false };

describe('nextStep', () => {
  it('asks for files when the record is empty', () => {
    const step = nextStep({ ...base, entries: 0, runs: [] });
    expect(step).toMatchObject({ kind: 'add', key: 'add', action: 'Add your first files', busy: false });
  });

  it('asks for a first organiser run when no organising run is in the record', () => {
    const step = nextStep({ ...base, runs: [] });
    expect(step).toMatchObject({ kind: 'organise', key: 'organise', action: 'Organise my record', busy: false });
    expect(step!.sentence).toBe('Your record holds 612 entries that the organiser hasn’t sorted yet.');
    expect(nextStep({ ...base, entries: 1, runs: [] })!.sentence).toBe('Your record holds 1 entry that the organiser hasn’t sorted yet.');
    expect(nextStep({ ...base, entries: 12_345, runs: [] })!.sentence).toContain('12,345 entries');
  });

  it('counts only organising runs: a correction or a question is not a first run', () => {
    expect(hasOrganised([{ task: 'correction' }, { task: 'ask' }])).toBe(false);
    expect(nextStep({ ...base, runs: [{ task: 'correction' }, { task: 'ask' }] })!.kind).toBe('organise');
    expect(hasOrganised([{ task: 'ask' }, { task: 'review' }])).toBe(true);
  });

  it('waits while a run started from the page is going', () => {
    const step = nextStep({ ...base, runs: [], going: true });
    expect(step).toMatchObject({ kind: 'organise', action: 'Organising…', busy: true });
  });

  it('offers the review list when changes wait for review, with their number', () => {
    const twelve = Array.from({ length: 12 }, (_, i) => ({ id: i + 1 }));
    expect(nextStep({ ...base, review: twelve })).toMatchObject({ kind: 'review', key: 'review:12', action: 'Review 12 changes' });
    const one = nextStep({ ...base, review: [{ id: 7 }] })!;
    expect(one.action).toBe('Review 1 change');
    expect(one.sentence).toBe('The organiser has a change ready for 1 note that newer entries may have overtaken.');
  });

  it('offers nothing when the record is organised and nothing waits for review', () => {
    expect(nextStep(base)).toBeNull();
  });

  it('takes the steps in order: files, then a first run, then review', () => {
    const review = [{ id: 1 }, { id: 2 }];
    expect(nextStep({ entries: 0, runs: [], review, going: false })!.kind).toBe('add');
    expect(nextStep({ entries: 0, runs: ORGANISED, review, going: false })!.kind).toBe('add');
    expect(nextStep({ entries: 5, runs: [], review, going: false })!.kind).toBe('organise');
    expect(nextStep({ entries: 5, runs: ORGANISED, review, going: false })!.kind).toBe('review');
  });
});

describe('shows', () => {
  it('hides a closed step until the step changes', () => {
    const twelve = nextStep({ ...base, review: Array.from({ length: 12 }, (_, i) => ({ id: i + 1 })) });
    expect(shows(twelve, null)).toBe(true);
    expect(shows(twelve, 'review:12')).toBe(false);
    const eleven = nextStep({ ...base, review: Array.from({ length: 11 }, (_, i) => ({ id: i + 1 })) });
    expect(shows(eleven, 'review:12')).toBe(true);
    expect(shows(nextStep({ ...base, runs: [] }), 'review:12')).toBe(true);
    expect(shows(null, null)).toBe(false);
  });
});
