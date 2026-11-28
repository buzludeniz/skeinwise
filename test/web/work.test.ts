import { describe, expect, it } from 'vitest';
import { contrast, THEMES, themeVars } from '../../web/src/themes.ts';
import type { LiveState, OrganiseJob, Run } from '../../web/src/types.ts';
import {
  allRuns,
  duration,
  jobStep,
  localText,
  monthStart,
  RUNS_LISTED,
  remoteText,
  statusSentence,
  tokenMeter,
  type WorkInput,
  workRows,
} from '../../web/src/work.ts';

const NOW = Date.parse('2026-11-28T12:00:00.000Z');
const MODELS = { local: '/models/qwen3-4b.gguf', remote: 'big-1' };
const OFF: LiveState = { on: false, lines: null, error: null };

let nextId = 1;
function run(over: Partial<Run> = {}): Run {
  return {
    id: nextId++,
    task: 'tag',
    engine: 'none',
    model: null,
    scope: 'all',
    schemaId: null,
    status: 'done',
    counts: {},
    message: null,
    detail: null,
    mark: null,
    tokensIn: 0,
    tokensOut: 0,
    startedAt: '2026-11-28T11:00:00.000Z',
    finishedAt: '2026-11-28T11:03:04.000Z',
    ...over,
  } as Run;
}

function job(over: Partial<OrganiseJob> = {}): OrganiseJob {
  return {
    task: 'all',
    engine: 'local',
    scope: 'all',
    startedAt: '2026-11-28T11:59:30.000Z',
    finished: false,
    runs: [],
    error: null,
    needsYes: false,
    line: null,
    ...over,
  };
}

function input(over: Partial<WorkInput> = {}): WorkInput {
  return { job: null, runs: [], live: OFF, models: MODELS, ...over };
}

describe('the status sentence', () => {
  it('says the organiser is idle when nothing runs', () => {
    expect(statusSentence(input({ runs: [run()] }))).toEqual({ full: 'Organiser idle', short: 'Idle', active: false });
    expect(statusSentence(input({ live: null }))).toMatchObject({ full: 'Organiser idle' });
  });

  it('names the step, its request count and the model while a job runs', () => {
    const s = statusSentence(input({ job: job({ line: 'hub: naming hubs (3/12)' }) }));
    expect(s).toEqual({ full: 'Building hubs: request 3 of 12 · local model qwen3-4b', short: '3 of 12', active: true });
  });

  it('reads a tag step whose schema name is in brackets, and writes big counts with commas', () => {
    const s = statusSentence(input({ job: job({ engine: 'remote', line: 'tag (Topics (v2)): batch 1,200 (1200/2000)' }) }));
    expect(s.full).toBe('Tagging: request 1,200 of 2,000 · remote model big-1');
    expect(s.short).toBe('1,200 of 2,000');
  });

  it('takes the model the job last used over the one the settings name', () => {
    const done = run({ task: 'tag', engine: 'local', model: 'gemma-3', status: 'done' });
    const s = statusSentence(input({ job: job({ runs: [done], line: 'file: filing (1/4)' }) }));
    expect(s.full).toBe('Filing: request 1 of 4 · local model gemma-3');
  });

  it('names no model when neither the job nor the settings name one', () => {
    const s = statusSentence(input({ job: job({ line: 'layer: writing (2/5)' }), models: { local: '', remote: '' } }));
    expect(s.full).toBe('Writing layers: request 2 of 5 · local model');
  });

  it('says No-AI for the link step, which never uses a model, and for a No-AI job', () => {
    expect(statusSentence(input({ job: job({ line: 'link: linking (1/1)' }) })).full).toBe('Linking: request 1 of 1 · No-AI');
    expect(statusSentence(input({ job: job({ engine: 'none', task: 'review' }) })).full).toBe('Reviewing notes · No-AI');
  });

  it('shows no count before the first progress line, or when the line has none', () => {
    expect(statusSentence(input({ job: job({ engine: 'remote' }) }))).toEqual({
      full: 'Organising · remote model big-1',
      short: 'Organising',
      active: true,
    });
    const without = statusSentence(input({ job: job({ line: 'tag (Topics): a batch is done without the model, 4 entries' }) }));
    expect(without.full).toBe('Tagging · local model qwen3-4b');
    expect(without.short).toBe('Tagging');
  });

  it('never makes up a count from a line that does not add up', () => {
    for (const line of ['hub: x (0/3)', 'hub: x (4/3)', 'hub: x (1/0)', 'hub: x (2/3) and more']) {
      expect(jobStep(job({ line }))).toMatchObject({ at: null, of: null });
    }
  });

  it('falls back to a run the list holds as running, when this page follows no job', () => {
    const going = run({ task: 'layer', engine: 'remote', model: 'big-1', status: 'running', finishedAt: null });
    expect(statusSentence(input({ runs: [going, run()] }))).toEqual({
      full: 'Writing layers · remote model big-1',
      short: 'Writing',
      active: true,
    });
  });

  it('ignores a job that has finished', () => {
    expect(statusSentence(input({ job: job({ finished: true, line: 'hub: x (3/3)' }) })).full).toBe('Organiser idle');
  });

  it('says Live capture is on, and that it stopped after an error', () => {
    expect(statusSentence(input({ live: { on: true, lines: ['a', 'b'], error: null } }))).toEqual({
      full: 'Live capture on',
      short: 'Live',
      active: true,
    });
    expect(statusSentence(input({ live: { on: false, lines: null, error: 'port in use' } }))).toEqual({
      full: 'Live off: capture stopped after an error',
      short: 'Live off',
      active: false,
    });
  });

  it('puts the organiser before Live capture', () => {
    const s = statusSentence(input({ job: job({ line: 'hub: x (1/2)' }), live: { on: true, lines: null, error: null } }));
    expect(s.full).toMatch(/^Building hubs/);
  });

  it('keeps the short form within the rail, and inside the sentence that names the button', () => {
    const tasks = ['tag', 'file', 'link', 'hub', 'layer', 'review', 'ask', 'correction', 'note'] as const;
    const all = [
      statusSentence(input()),
      statusSentence(input({ job: job() })),
      statusSentence(input({ job: job({ line: 'tag (T): b (12345/67890)' }) })),
      ...tasks.map((task) => statusSentence(input({ runs: [run({ task, status: 'running', finishedAt: null })] }))),
      statusSentence(input({ live: { on: true, lines: null, error: null } })),
      statusSentence(input({ live: { on: false, lines: null, error: 'x' } })),
    ];
    for (const s of all) {
      expect(s.short.length).toBeLessThanOrEqual(16);
      expect(s.full.toLowerCase()).toContain(s.short.toLowerCase());
    }
  });
});

describe('the drawer rows', () => {
  it('lists each run with its task, engine, time, tokens and status, newest first as the list has them', () => {
    const tagged = run({ task: 'tag', engine: 'remote', model: 'big-1', tokensIn: 1234, tokensOut: 56 });
    const linked = run({ task: 'link', engine: 'none', startedAt: '2026-11-28T10:00:00.000Z', finishedAt: '2026-11-28T10:00:04.000Z' });
    const rows = workRows(input({ runs: [tagged, linked] }), NOW);
    expect(rows).toEqual([
      { key: `run-${tagged.id}`, task: 'Tagging', engine: 'remote model big-1', status: 'done', progress: null, time: 'took 3 min 4 s', tokens: '1,234 in · 56 out' },
      { key: `run-${linked.id}`, task: 'Linking', engine: 'No-AI', status: 'done', progress: null, time: 'took 4 s', tokens: 'No tokens' },
    ]);
  });

  it('names every task, and an agent or you as the engine', () => {
    const tasks = ['tag', 'file', 'link', 'hub', 'layer', 'review', 'ask', 'correction', 'note'] as const;
    const rows = workRows(input({ runs: tasks.map((task) => run({ task })) }), NOW);
    expect(rows.map((r) => r.task)).toEqual(['Tagging', 'Filing', 'Linking', 'Hubs', 'Layers', 'Review', 'Question', 'Your correction', 'Agent note']);
    expect(workRows(input({ runs: [run({ engine: 'you' }), run({ engine: 'agent', model: 'claude' })] }), NOW).map((r) => r.engine)).toEqual([
      'by you',
      'agent claude',
    ]);
  });

  it('counts a running run’s time so far and leaves its tokens to the end', () => {
    const going = run({ status: 'running', startedAt: '2026-11-28T11:59:48.000Z', finishedAt: null, tokensIn: 0 });
    expect(workRows(input({ runs: [going] }), NOW)[0]).toMatchObject({ status: 'running', time: '12 s so far', tokens: 'Counted when it ends' });
  });

  it('leads with the job’s step and its own progress, then the job’s runs, then the list without repeats', () => {
    const older = run({ task: 'review', startedAt: '2026-11-27T09:00:00.000Z', finishedAt: '2026-11-27T09:00:02.000Z' });
    const first = run({ task: 'tag', engine: 'local', model: 'qwen3-4b', tokensIn: 900, tokensOut: 100, finishedAt: '2026-11-28T11:59:50.000Z' });
    const second = run({ task: 'file', engine: 'local', model: 'qwen3-4b', tokensIn: 10, tokensOut: 2, finishedAt: '2026-11-28T11:59:55.000Z' });
    // The list was loaded while the job ran: it holds the first run and the step in hand as running.
    const stepInList = run({ task: 'hub', status: 'running', finishedAt: null });
    const j = job({ runs: [first, second], line: 'hub: naming hubs (3/12)' });
    const rows = workRows(input({ job: j, runs: [stepInList, first, older] }), NOW);
    expect(rows.map((r) => r.key)).toEqual(['job', `run-${second.id}`, `run-${first.id}`, `run-${older.id}`]);
    expect(rows[0]).toEqual({
      key: 'job',
      task: 'Hubs',
      engine: 'local model qwen3-4b',
      status: 'running',
      progress: { at: 3, of: 12 },
      time: '5 s so far',
      tokens: 'Counted when it ends',
    });
  });

  it('times a job’s first step from the job’s start, and shows no bar without counts', () => {
    const rows = workRows(input({ job: job({ engine: 'remote' }) }), NOW);
    expect(rows).toEqual([
      { key: 'job', task: 'Organising', engine: 'remote model big-1', status: 'running', progress: null, time: '30 s so far', tokens: 'Counted when it ends' },
    ]);
  });

  it('keeps a finished job’s runs until the list is loaded again', () => {
    const done = run({ task: 'layer' });
    const rows = workRows(input({ job: job({ finished: true, runs: [done] }), runs: [] }), NOW);
    expect(rows.map((r) => r.key)).toEqual([`run-${done.id}`]);
    expect(allRuns(job({ runs: [done] }), [done])).toEqual([done]);
  });

  it('shows the status as the list has it', () => {
    const rows = workRows(input({ runs: [run({ status: 'failed' }), run({ status: 'undone' })] }), NOW);
    expect(rows.map((r) => r.status)).toEqual(['failed', 'undone']);
  });

  it('writes durations in seconds, minutes and hours', () => {
    expect([0, 4_000, 59_400, 59_600, 60_000, 184_000, 3_600_000, 4_320_000, -5].map(duration)).toEqual([
      '0 s',
      '4 s',
      '59 s',
      '1 min',
      '1 min',
      '3 min 4 s',
      '1 h',
      '1 h 12 min',
      '0 s',
    ]);
  });
});

describe('the token meter', () => {
  const CAP = 1_000_000;

  it('sums this month’s outside-model tokens against the cap, and the local model’s with no cap', () => {
    const runs = [
      run({ engine: 'remote', tokensIn: 200_000, tokensOut: 50_000 }),
      run({ engine: 'remote', status: 'failed', tokensIn: 1_000, tokensOut: 0 }),
      run({ engine: 'remote', status: 'undone', tokensIn: 0, tokensOut: 500 }),
      run({ engine: 'local', tokensIn: 5_000, tokensOut: 400 }),
      run({ engine: 'none' }),
      run({ engine: 'agent', tokensIn: 9_999 }),
      run({ engine: 'you', tokensIn: 7 }),
    ];
    const m = tokenMeter(null, runs, CAP, NOW);
    expect(m).toEqual({ month: '2026-11', remote: 251_500, local: 5_400, cap: CAP, share: 0.2515, atLeast: false });
    expect(remoteText(m)).toBe('251,500 of 1,000,000 tokens');
    expect(localText(m)).toBe('5,400 tokens, no cap');
  });

  it('takes a count below zero as zero, as the server does', () => {
    expect(tokenMeter(null, [run({ engine: 'remote', tokensIn: -40, tokensOut: 10 })], CAP, NOW).remote).toBe(10);
  });

  it('starts the month at midnight UTC on the first, as the server does', () => {
    const now = Date.parse('2026-12-01T00:00:05.000Z');
    const runs = [
      run({ engine: 'remote', tokensIn: 100, startedAt: '2026-12-01T00:00:01.000Z' }),
      run({ engine: 'remote', tokensIn: 999, startedAt: '2026-11-30T23:59:59.000Z' }),
      run({ engine: 'local', tokensIn: 50, startedAt: '2026-11-30T23:59:59.999Z' }),
    ];
    expect(tokenMeter(null, runs, CAP, now)).toMatchObject({ month: '2026-12', remote: 100, local: 0 });
    // Evening of Nov 30 in New York is already December in UTC.
    expect(monthStart(Date.parse('2026-11-30T23:30:00-05:00'))).toBe('2026-12-01');
    expect(monthStart(Date.parse('2026-11-30T23:30:00Z'))).toBe('2026-11-01');
  });

  it('counts the job’s finished runs once, whether or not the list has them yet', () => {
    const a = run({ engine: 'remote', tokensIn: 100 });
    const b = run({ engine: 'remote', tokensIn: 20 });
    expect(tokenMeter(job({ runs: [a, b] }), [a], CAP, NOW).remote).toBe(120);
  });

  it('says "at least" when a full list may not reach back to the month’s start', () => {
    const full = Array.from({ length: RUNS_LISTED }, () => run({ engine: 'remote', tokensIn: 10, startedAt: '2026-11-02T00:00:00.000Z' }));
    const m = tokenMeter(null, full, CAP, NOW);
    expect(m.atLeast).toBe(true);
    expect(remoteText(m)).toBe('At least 1,000 of 1,000,000 tokens');
    expect(localText(m)).toBe('At least 0 tokens, no cap');
    // A full list that reaches back into last month holds all of this month.
    const reaching = [...full.slice(1), run({ startedAt: '2026-10-31T23:00:00.000Z' })];
    expect(tokenMeter(null, reaching, CAP, NOW).atLeast).toBe(false);
    // A list that isn't full holds every run there is.
    expect(tokenMeter(null, full.slice(1), CAP, NOW).atLeast).toBe(false);
  });

  it('fills the bar to the cap and no further', () => {
    expect(tokenMeter(null, [run({ engine: 'remote', tokensIn: 3_000_000 })], CAP, NOW).share).toBe(1);
    expect(tokenMeter(null, [], CAP, NOW).share).toBe(0);
    expect(tokenMeter(null, [run({ engine: 'remote', tokensIn: 1 })], 0, NOW).share).toBe(1);
  });
});

describe('the work drawer’s colours', () => {
  it.each(THEMES.map((t) => [t.name, t] as const))('%s keeps AA on the drawer, the rail and the bars', (_, t) => {
    const wash = themeVars(t)['--accent-wash']!;
    // Text on the drawer and the rail (both on --panel), on a hovered row or button (--raised), and on the open
    // button (--accent-wash).
    for (const bg of [t.panel, t.raised, wash]) {
      expect(contrast(t.ink, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.inkSoft, bg)).toBeGreaterThanOrEqual(4.5);
    }
    // "Running" and the busy rail's short form are accent text on the panel.
    expect(contrast(t.accent, t.panel)).toBeGreaterThanOrEqual(4.5);
    // The bars: an accent fill on a --ground track, set in the panel; non-text needs 3:1.
    expect(contrast(t.accent, t.ground)).toBeGreaterThanOrEqual(3);
    expect(contrast(t.accent, t.panel)).toBeGreaterThanOrEqual(3);
  });
});
