// What the AI is doing, for the status sentence at the foot of the rail and the work drawer: worked out from the
// organising job this page follows, the organiser's runs and Live capture's status. Pure, so the tests run it without a
// page. Every figure comes from the job or the runs as the server reports them; nothing here is estimated.

import { engineLabel } from '../../src/format.ts';
import { fmtNum, modelName } from './format.ts';
import type { LiveState, OrganiseJob, Run } from './types.ts';

/** How many runs the organiser's list holds, newest first (organiserState in src/server/organiser.ts). */
export const RUNS_LISTED = 100;

type Task = Run['task'];

/** A run's task, as the Runs list in Threads names it. */
const TASK_NAMES: Record<Task, string> = {
  tag: 'Tagging',
  file: 'Filing',
  link: 'Linking',
  hub: 'Hubs',
  layer: 'Layers',
  review: 'Review',
  ask: 'Question',
  correction: 'Your correction',
  note: 'Agent note',
};

/** What a task is doing while it runs, at the start of the status sentence. Its first word is the rail's short form. */
const DOING: Record<Task, string> = {
  tag: 'Tagging',
  file: 'Filing',
  link: 'Linking',
  hub: 'Building hubs',
  layer: 'Writing layers',
  review: 'Reviewing notes',
  ask: 'Answering a question',
  correction: 'Saving your correction',
  note: 'Saving an agent’s note',
};

/** The models the settings name, for a step whose run hasn't said which model it used yet. */
export interface Models {
  local: string;
  remote: string;
}

export interface WorkInput {
  /** The organising run this page started and follows, while it runs. */
  job: OrganiseJob | null;
  /** The organiser's runs, newest first, as the page last loaded them. */
  runs: Run[];
  /** Live capture's status. */
  live: LiveState | null;
  models: Models;
}

/** "No-AI", "local model qwen3-4b", "by you". */
export function engineText(engine: string, model: string | null): string {
  return engineLabel(engine, model && modelName(model));
}

// The job.

/** The step a job is on, from its newest progress line: `hub: naming hubs (3/12)`, or `tag (Topics): batch 2 (2/9)`. */
export interface Step {
  /** The task the line names, else the job's own task when it has one. */
  task: Task | null;
  /** The request being sent and how many the step sends, when the line counts them. */
  at: number | null;
  of: number | null;
}

const LINE_TASK = /^(tag|file|link|hub|layer|review)\b/;
const LINE_COUNT = /\((\d+)\/(\d+)\)$/;

export function jobStep(job: OrganiseJob): Step {
  const line = job.line?.trim() ?? '';
  const named = LINE_TASK.exec(line)?.[1] as Task | undefined;
  const task = named ?? (job.task === 'all' ? null : job.task);
  const count = LINE_COUNT.exec(line);
  const at = count ? Number(count[1]) : 0;
  const of = count ? Number(count[2]) : 0;
  return of > 0 && at >= 1 && at <= of ? { task, at, of } : { task, at: null, of: null };
}

export function jobGoing(job: OrganiseJob | null): job is OrganiseJob {
  return job !== null && !job.finished;
}

/**
 * The engine and model of the step a job is on. The link task never uses a model (src/organiser/organise.ts). The
 * model is the one the job's last finished run used with that engine, else the one the settings name; a local
 * server's first model, when the settings name none, is only known once a run has used it.
 */
function stepEngine(job: OrganiseJob, step: Step, models: Models): { engine: string; model: string | null } {
  if (job.engine === 'none' || step.task === 'link') return { engine: 'none', model: null };
  const used = [...job.runs].reverse().find((r) => r.engine === job.engine && r.model)?.model;
  return { engine: job.engine, model: used ?? (models[job.engine] || null) };
}

// The status sentence.

export interface Sentence {
  /** The whole sentence: the button's accessible name and title. */
  full: string;
  /** What fits in the 76 px rail: always words of `full`, so the name holds the label a person sees (WCAG 2.5.3). */
  short: string;
  /** True while a run goes or Live capture is on: the rail marks it in the accent. */
  active: boolean;
}

/** "Organiser idle", "Building hubs: request 3 of 12 · local model qwen3-4b", "Live capture on". */
export function statusSentence(input: WorkInput): Sentence {
  const { job, runs, live, models } = input;
  if (jobGoing(job)) {
    const step = jobStep(job);
    const { engine, model } = stepEngine(job, step, models);
    const what = step.task ? DOING[step.task] : 'Organising';
    const count = step.at !== null ? `${fmtNum(step.at)} of ${fmtNum(step.of!)}` : null;
    return {
      full: `${what}${count ? `: request ${count}` : ''} · ${engineText(engine, model)}`,
      short: count ?? firstWord(what),
      active: true,
    };
  }
  const running = runs.find((r) => r.status === 'running');
  if (running) {
    const what = DOING[running.task];
    return { full: `${what} · ${engineText(running.engine, running.model)}`, short: firstWord(what), active: true };
  }
  if (live?.on) return { full: 'Live capture on', short: 'Live', active: true };
  if (live?.error) return { full: 'Live off: capture stopped after an error', short: 'Live off', active: false };
  return { full: 'Organiser idle', short: 'Idle', active: false };
}

function firstWord(text: string): string {
  return text.split(' ')[0]!;
}

// The drawer's rows.

export type RowStatus = Run['status'];

export interface WorkRow {
  key: string;
  task: string;
  engine: string;
  status: RowStatus;
  /** Only while the job counts its requests. */
  progress: { at: number; of: number } | null;
  /** "12 s so far", "took 3 min 4 s", or '' when the run has no end time. */
  time: string;
  /** "1,234 in · 567 out", "No tokens", or that they're counted at the end. */
  tokens: string;
}

/** 4 s, 3 min 4 s, 1 h 12 min. */
export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

const STATUS_WORDS: Record<RowStatus, string> = { running: 'Running', done: 'Done', failed: 'Failed', undone: 'Undone' };

export function statusWord(status: RowStatus): string {
  return STATUS_WORDS[status];
}

function runTime(run: Run, now: number): string {
  const start = Date.parse(run.startedAt);
  if (Number.isNaN(start)) return '';
  if (run.status === 'running') return `${duration(now - start)} so far`;
  const end = run.finishedAt ? Date.parse(run.finishedAt) : Number.NaN;
  return Number.isNaN(end) ? '' : `took ${duration(end - start)}`;
}

/** A run's tokens are written when it ends (src/organiser/runs.ts finishRun and failRun). */
const COUNTED_AT_END = 'Counted when it ends';

function runTokens(run: Run): string {
  if (run.status === 'running') return COUNTED_AT_END;
  const tin = Math.max(run.tokensIn, 0);
  const tout = Math.max(run.tokensOut, 0);
  return tin || tout ? `${fmtNum(tin)} in · ${fmtNum(tout)} out` : 'No tokens';
}

function runRow(run: Run, now: number): WorkRow {
  return {
    key: `run-${run.id}`,
    task: TASK_NAMES[run.task],
    engine: engineText(run.engine, run.model),
    status: run.status,
    progress: null,
    time: runTime(run, now),
    tokens: runTokens(run),
  };
}

/**
 * The job's finished runs and the organiser's list, newest first and each run once. The job's runs come first: the
 * page loads the list again only when the job ends, so until then the list doesn't have them.
 */
export function allRuns(job: OrganiseJob | null, runs: Run[]): Run[] {
  const fromJob = job ? [...job.runs].reverse() : [];
  const seen = new Set(fromJob.map((r) => r.id));
  return [...fromJob, ...runs.filter((r) => !seen.has(r.id))];
}

/**
 * One row per run, newest first. While the job runs, its step leads with the job's own progress, and the run the list
 * holds for that step as running is left out, since the step's row stands for it.
 */
export function workRows(input: WorkInput, now: number): WorkRow[] {
  const { job, models } = input;
  const going = jobGoing(job);
  const runs = allRuns(job, input.runs).filter((r) => !(going && r.status === 'running'));
  const rows = runs.map((r) => runRow(r, now));
  if (!going) return rows;
  const step = jobStep(job);
  const { engine, model } = stepEngine(job, step, models);
  // The step began when the job's last run ended, or with the job.
  const began = Date.parse(job.runs.at(-1)?.finishedAt ?? job.startedAt);
  rows.unshift({
    key: 'job',
    task: step.task ? TASK_NAMES[step.task] : 'Organising',
    engine: engineText(engine, model),
    status: 'running',
    progress: step.at !== null ? { at: step.at, of: step.of! } : null,
    time: Number.isNaN(began) ? '' : `${duration(now - began)} so far`,
    tokens: COUNTED_AT_END,
  });
  return rows;
}

// The token meter.

export interface Meter {
  /** The month counted, "2026-11": the server's, from the UTC date (remoteTokensThisMonth in src/organiser/runs.ts). */
  month: string;
  /** The outside model's tokens this month, which the cap applies to. */
  remote: number;
  /** The local model's tokens this month. */
  local: number;
  cap: number;
  /** remote over the cap, from 0 to 1. */
  share: number;
  /** True when the list may not reach back to the month's start, so both sums are lower bounds. */
  atLeast: boolean;
}

/** The first moment of `now`'s month as the server writes times: "2026-11-01". */
export function monthStart(now: number): string {
  return `${new Date(now).toISOString().slice(0, 7)}-01`;
}

/**
 * The month's tokens, counted as checkBudget counts them (src/organiser/organise.ts, remoteTokensThisMonth): every run
 * that started this month, whatever its status, each count below zero taken as zero. Only the outside model has a cap.
 */
export function tokenMeter(job: OrganiseJob | null, runs: Run[], cap: number, now: number): Meter {
  const start = monthStart(now);
  let remote = 0;
  let local = 0;
  for (const r of allRuns(job, runs)) {
    if (r.startedAt < start) continue;
    const n = Math.max(r.tokensIn, 0) + Math.max(r.tokensOut, 0);
    if (r.engine === 'remote') remote += n;
    else if (r.engine === 'local') local += n;
  }
  // A full list whose oldest run is from this month may have left out older runs of the same month.
  const oldest = runs.reduce<string | null>((min, r) => (min === null || r.startedAt < min ? r.startedAt : min), null);
  const atLeast = runs.length >= RUNS_LISTED && oldest !== null && oldest >= start;
  const share = cap > 0 ? Math.min(1, remote / cap) : remote > 0 ? 1 : 0;
  return { month: start.slice(0, 7), remote, local, cap, share, atLeast };
}

/** "1,200 of 1,000,000 tokens", "At least 1,200 of 1,000,000 tokens". */
export function remoteText(m: Meter): string {
  return `${m.atLeast ? 'At least ' : ''}${fmtNum(m.remote)} of ${fmtNum(m.cap)} tokens`;
}

/** "5,400 tokens, no cap", "At least 5,400 tokens, no cap". */
export function localText(m: Meter): string {
  return `${m.atLeast ? 'At least ' : ''}${fmtNum(m.local)} ${m.local === 1 ? 'token' : 'tokens'}, no cap`;
}
