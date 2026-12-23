import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { main } from '../src/cli.ts';
import { loadConfig, setConfigValue } from '../src/config.ts';
import { DEMO_NOW, writeDemo } from '../src/demo/demo.ts';
import { openHome } from '../src/home.ts';
import { readImports } from '../src/importers/detect.ts';
import { readStatus, statusLines } from '../src/live/capture.ts';
import { Background, type BackgroundOptions, type Exec, parsePmset, passExecArgv, passReply, PMSET, readBattery } from '../src/live/organise.ts';
import { startLive } from '../src/live/run.ts';
import { type PollReport, pollConnectors } from '../src/connectors/poll.ts';
import { type RunOptions, runSteps, steps } from '../src/organiser/organise.ts';
import { serverKeyPath } from '../src/organiser/model.ts';
import { RecordView } from '../src/organiser/record.ts';
import { listRuns, startRun } from '../src/organiser/runs.ts';
import type { Store } from '../src/store/store.ts';

const NONE: Omit<RunOptions, 'task'> = { scope: { kind: 'all' }, engine: 'none', yes: false, budget: 0, progress: () => {} };
const LATER = '2026-11-21T09:00:00.000Z'; // after the demo's today, so new entries sort last

let dir: string;
let home: string;
let store: Store;
let clock: string;

function background(extra: Partial<BackgroundOptions> = {}): Background {
  return new Background({ store, home, statusFile: join(home, 'live.json'), fetch, env: {}, busy: null, ...extra });
}

/** Adds one note about sourdough, as a capture would. */
function addNote(name: string, text: string): void {
  const vault = join(dir, 'vault');
  mkdirSync(vault, { recursive: true });
  writeFileSync(join(vault, name), text);
  for (const batch of readImports(vault)) store.ingest(batch);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'skeinwise-bg-'));
  home = join(dir, 'home');
  clock = DEMO_NOW;
  store = openHome(home, () => clock);
  const exports = join(dir, 'exports');
  writeDemo(exports);
  for (const p of ['chatgpt', 'claude', 'claude-code', 'notes']) for (const b of readImports(join(exports, p))) store.ingest(b);
  setConfigValue(home, 'engine', 'none');
});
afterEach(() => {
  vi.useRealTimers();
  store.db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('background organising', () => {
  it('leaves a record that was never organised to a first full run', async () => {
    const result = await background().pass();
    expect(result.runs).toEqual([]);
    expect(result.notStarted).toEqual(['tag', 'file', 'link', 'hub', 'review']);
    expect(listRuns(store.db)).toEqual([]);
    expect(statusLines(readStatus(join(home, 'live.json')))[1]).toBe('up to date · not organised yet: run "skeinwise run all" once to start');
  });

  it('organises only what is new, as ordinary runs over scope new', async () => {
    await runSteps(store, new RecordView(store), steps(store, 'all'), NONE);
    const before = listRuns(store.db).length;
    clock = LATER;
    addNote('starter.md', 'Fed the sourdough starter twice today; the rye flour made it rise faster.');

    const result = await background().pass();
    const runs = listRuns(store.db).slice(0, result.runs.length);
    expect(result.entries).toBe(1);
    expect(result.runs.length).toBeGreaterThan(0);
    expect(listRuns(store.db)).toHaveLength(before + result.runs.length);
    expect(runs.every((r) => r.scope === 'new' && r.engine === 'none' && r.status === 'done')).toBe(true);
    expect(new Set(runs.map((r) => r.task))).toEqual(new Set(['tag', 'file', 'link', 'hub', 'review']));
    expect(statusLines(readStatus(join(home, 'live.json')))[1]).toBe('up to date · organised 1 new entry');

    // Nothing new: no runs, and the last useful line stays.
    expect((await background().pass()).runs).toEqual([]);
    expect(statusLines(readStatus(join(home, 'live.json')))[1]).toBe('up to date · organised 1 new entry');
  });

  it('waits while the computer is busy, then tries again', async () => {
    await runSteps(store, new RecordView(store), steps(store, 'all'), NONE);
    addNote('loaf.md', 'The spelt loaf collapsed; shorter proof next time.');
    let reason: string | null = 'the battery is at 12%';
    const passes: string[] = [];
    const bg = background({ busy: () => reason, retryMs: 20, onDone: (o) => passes.push(o.waiting ?? `ran ${o.runs.length}`) });
    bg.trigger();
    await bg.idle();
    expect(passes).toEqual(['the battery is at 12%']);
    expect(statusLines(readStatus(join(home, 'live.json')))[1]).toBe('up to date · organising waits: the battery is at 12%');

    reason = null;
    const deadline = Date.now() + 3000;
    while (passes.length < 2 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    await bg.idle();
    bg.stop();
    expect(passes[1]).toMatch(/^ran [1-9]/);
  });

  it('runs one more pass, not one per trigger, when captures arrive during a pass', async () => {
    await runSteps(store, new RecordView(store), steps(store, 'all'), NONE);
    let passes = 0;
    const bg = background({ onDone: () => (passes += 1) });
    bg.trigger();
    bg.trigger();
    bg.trigger();
    await bg.idle();
    expect(passes).toBe(2);
  });

  it('keeps an outside model out of the background unless liveRemote is on', async () => {
    await runSteps(store, new RecordView(store), steps(store, 'all'), NONE);
    setConfigValue(home, 'engine', 'remote');
    const result = await background().pass();
    expect(result.waiting).toMatch(/skeinwise config liveRemote on/);
    expect(result.runs).toEqual([]);
  });

  it('stops and says so when the local model server does not answer', async () => {
    await runSteps(store, new RecordView(store), steps(store, 'all'), NONE);
    addNote('crumb.md', 'Open crumb on the third bake.');
    setConfigValue(home, 'engine', 'local');
    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    const result = await background({ fetch: down }).pass();
    expect(result.error).toMatch(/No model server answers at http:\/\/127\.0\.0\.1:8731\/v1/);
    expect(statusLines(readStatus(join(home, 'live.json')))[1]).toBe(
      'up to date · organising stopped: No model server answers at http://127.0.0.1:8731/v1',
    );
    expect(listRuns(store.db).every((r) => r.status === 'done')).toBe(true);
  });
});

describe('a pass in a child process (isolate)', () => {
  it('organises what is new there, and never reads the record into this process', async () => {
    await runSteps(store, new RecordView(store), steps(store, 'all'), NONE);
    const before = listRuns(store.db).length;
    clock = LATER;
    addNote('starter.md', 'Fed the sourdough starter twice today; the rye flour made it rise faster.');
    // RecordView reads every entry through the store it is given: the child's own, never this one.
    const read = vi.spyOn(store, 'allEntries');

    const bg = background({ isolate: true });
    expect(bg.isolated).toBe(true);
    const result = await bg.pass();
    expect(result.error).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
    expect(result.entries).toBe(1);
    const runs = listRuns(store.db).slice(0, result.runs.length);
    expect(listRuns(store.db)).toHaveLength(before + result.runs.length);
    expect(runs.every((r) => r.scope === 'new' && r.engine === 'none' && r.status === 'done')).toBe(true);
    expect(new Set(runs.map((r) => r.task))).toEqual(new Set(['tag', 'file', 'link', 'hub', 'review']));
    expect(statusLines(readStatus(join(home, 'live.json')))[1]).toBe('up to date · organised 1 new entry');
  }, 60_000);

  it('reports what stopped the pass there', async () => {
    await runSteps(store, new RecordView(store), steps(store, 'all'), NONE);
    addNote('crumb.md', 'Open crumb on the third bake.');
    // A fake model server on a port of its own, which refuses everything.
    const server = createServer((_req, res) => res.writeHead(503).end('{"error": "loading model"}'));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    try {
      setConfigValue(home, 'engine', 'local');
      setConfigValue(home, 'localUrl', url);
      const result = await background({ isolate: true }).pass();
      expect(result.error).toContain(url);
      expect(statusLines(readStatus(join(home, 'live.json')))[1]).toMatch(/^up to date · organising stopped: .*127\.0\.0\.1/);
    } finally {
      server.close();
    }
  }, 60_000);

  it('is how a watching live organises; --once and a fetch of the caller\'s own stay in this process', () => {
    const userHome = join(dir, 'me');
    // Busy, so no pass starts while the test looks.
    const busy = () => 'busy in this test';
    const lives = [
      startLive(store, home, { userHome, env: {}, busy }),
      startLive(store, home, { userHome, env: {}, busy, fetch }),
      startLive(store, home, { once: true, userHome, env: {}, busy }),
      startLive(store, home, { userHome, env: {}, busy, fetch: (async () => new Response('{}')) as typeof fetch }),
      startLive(store, home, { userHome, env: {}, busy, isolate: false }),
    ];
    try {
      expect(lives.map((l) => l.background?.isolated)).toEqual([true, true, false, false, false]);
    } finally {
      for (const l of lives) l.stop();
    }
  });
});

describe('a pass process that goes wrong', () => {
  const FAKE = fileURLToPath(new URL('./fixtures/pass-child.mjs', import.meta.url));
  // The silence timer starts when the child is forked, before Node has started in it, and on a busy computer that start
  // alone can outlast a short window: the child was ended before it wrote its pid, or before its first progress line.
  // So the three tests of the window hold this process's timers still, and let time pass only once the child has
  // started, or has said something. The child is a real process, as slow as the computer makes it.
  const realTimeout = setTimeout; // pid() waits in real time, also while the timers are held
  const holdTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  /** A Background whose pass process is the scripted stand-in, sending these messages. */
  function scripted(replies: unknown[], extra: { exit?: boolean } & Partial<BackgroundOptions> = {}) {
    const { exit = false, ...options } = extra;
    const pidFile = join(dir, `pass-${randomBytes(4).toString('hex')}.pid`);
    const env = { FAKE_PASS_PID: pidFile, FAKE_PASS_REPLIES: JSON.stringify(replies), ...(exit ? { FAKE_PASS_EXIT: '1' } : {}) };
    const bg = background({ isolate: true, passScript: FAKE, env, ...options });
    return { bg, pid: async () => {
      const deadline = Date.now() + 10_000;
      while (!existsSync(pidFile) || !readFileSync(pidFile, 'utf8')) {
        if (Date.now() > deadline) throw new Error('the pass process never started');
        await new Promise((r) => realTimeout(r, 10));
      }
      return Number(readFileSync(pidFile, 'utf8'));
    } };
  }
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0); // signal 0: only asks whether the process is there
      return true;
    } catch {
      return false;
    }
  };
  /** A run left running, as the pass process's own run would be while it works. */
  const running = () => startRun(store.db, { task: 'tag', engine: 'local', model: 'fake-4b', scope: 'new', mark: 0, now: DEMO_NOW });

  it('is ended when it goes quiet for too long, and the run it was on is marked failed', async () => {
    holdTimers();
    const silenceMs = 300;
    const went = `The background pass went ${silenceMs / 1000} seconds without a word`;
    // Its one line is the last it says, and then the whole window goes by.
    const { bg, pid } = scripted([{ type: 'progress', line: 'tags: sending (1/3)' }], { silenceMs, progress: () => vi.advanceTimersByTime(silenceMs) });
    const id = running();
    const result = await bg.pass();
    expect(result.error).toBe(`${went}, so it was ended. Nothing it was doing was saved; the next capture tries again.`);
    expect(alive(await pid())).toBe(false);
    expect(listRuns(store.db).find((r) => r.id === id)).toMatchObject({ status: 'failed', message: `Stopped: ${result.error}` });
    expect(statusLines(readStatus(join(home, 'live.json')))[1]).toContain(`organising stopped: ${went}`);
  }, 30_000);

  it('is ended when it never says a word at all', async () => {
    holdTimers();
    const silenceMs = 300;
    const { bg, pid } = scripted([], { silenceMs });
    const pass = bg.pass();
    const child = await pid();
    vi.advanceTimersByTime(silenceMs);
    expect((await pass).error).toBe(`The background pass went ${silenceMs / 1000} seconds without a word, so it was ended. Nothing it was doing was saved; the next capture tries again.`);
    expect(alive(child)).toBe(false);
  }, 30_000);

  it('is left alone while it keeps reporting, however long the pass', async () => {
    holdTimers();
    const silenceMs = 400;
    const lines: string[] = [];
    const progress = [1, 2, 3, 4, 5].map((i) => ({ type: 'progress', line: `tags: sending (${i}/5)` }));
    const done = { type: 'done', result: { entries: 5, runs: [7, 8] } };
    // Each gap is just inside the window, and the whole pass is longer than it.
    const heard = (l: string) => {
      lines.push(l);
      vi.advanceTimersByTime(silenceMs - 1);
    };
    const { bg } = scripted([...progress, done], { silenceMs, exit: true, progress: heard });
    const result = await bg.pass();
    expect(result.error).toBeUndefined();
    expect(result).toMatchObject({ entries: 5, runs: [7, 8] });
    expect(lines).toEqual(progress.map((p) => p.line));
  }, 30_000);

  it('is ended when it sends something that is not a reply, and nothing in it is used', async () => {
    const { bg, pid } = scripted([{ type: 'done', result: { entries: 'all of them', runs: [] } }]);
    const id = running();
    const result = await bg.pass();
    expect(result.error).toBe("The background pass sent something that isn't a reply, so it was ended. Nothing it was doing was saved.");
    expect(result.entries).toBe(0);
    expect(alive(await pid())).toBe(false);
    expect(listRuns(store.db).find((r) => r.id === id)?.status).toBe('failed');
  }, 30_000);

  it('frees the run it was on when it exits without a reply', async () => {
    const { bg } = scripted([], { exit: true });
    const id = running();
    const result = await bg.pass();
    expect(result.error).toBe('The background pass stopped (exit 0).');
    expect(listRuns(store.db).find((r) => r.id === id)).toMatchObject({ status: 'failed', message: 'Stopped: The background pass stopped (exit 0).' });
  }, 30_000);

  it('is ended by stop(), which resolves once it has gone', async () => {
    const { bg, pid } = scripted([{ type: 'progress', line: 'tags: sending (1/3)' }]);
    bg.trigger();
    const child = await pid();
    expect(alive(child)).toBe(true);
    const id = running();
    await bg.stop();
    expect(alive(child)).toBe(false);
    expect(bg.active).toBe(false);
    expect(listRuns(store.db).find((r) => r.id === id)).toMatchObject({ status: 'failed', message: 'Stopped: skeinwise live was closed while this ran. Nothing was saved.' });
  }, 30_000);

  it('has each message checked: only a reply, and only the fields a reply has', () => {
    expect(passReply({ type: 'progress', line: 'tags (1/2)' })).toEqual({ type: 'progress', line: 'tags (1/2)' });
    expect(passReply({ type: 'error', message: 'No model server answers' })).toEqual({ type: 'error', message: 'No model server answers' });
    // What the pass process sends is all it can change: never the time, an error of its own making, or anything else.
    expect(passReply({ type: 'done', result: { entries: 2, runs: [4], notStarted: ['hub'], waiting: 'busy', at: 'then', error: 'x', extra: 1 } })).toEqual({
      type: 'done',
      result: { entries: 2, runs: [4], notStarted: ['hub'], waiting: 'busy' },
    });
    for (const bad of [
      null,
      'done',
      { type: 'stop' },
      { type: 'progress', line: 3 },
      { type: 'error' },
      { type: 'done' },
      { type: 'done', result: { entries: -1, runs: [] } },
      { type: 'done', result: { entries: 1.5, runs: [] } },
      { type: 'done', result: { entries: 1, runs: ['4'] } },
      { type: 'done', result: { entries: 1, runs: {} } },
      { type: 'done', result: { entries: 1, runs: [], waiting: 5 } },
      { type: 'done', result: { entries: 1, runs: [], notStarted: [1] } },
    ]) {
      expect(passReply(bad)).toBeNull();
    }
  });
});

describe("the pass process's Node flags", () => {
  it('keeps the parent\'s own, less --input-type and the inspector\'s', () => {
    expect(
      passExecArgv([
        '--experimental-sqlite',
        '--inspect',
        '--inspect-brk=127.0.0.1:9230',
        '--inspect-port',
        '9231',
        '--inspect-wait',
        '--debug-port=9232',
        '--inspect-publish-uid=http',
        '--input-type=module',
        '--input-type',
        'module',
        '--max-old-space-size=512',
      ]),
    ).toEqual(['--experimental-sqlite', '--max-old-space-size=512']);
  });
});

describe('the local model server', () => {
  it('gets the key kept in this record folder, however bare the environment', async () => {
    await runSteps(store, new RecordView(store), steps(store, 'all'), NONE);
    addNote('crumb.md', 'Open crumb on the third bake.');
    setConfigValue(home, 'engine', 'local');
    setConfigValue(home, 'localUrl', 'http://127.0.0.1:9/v1'); // nothing is sent: the fetch below is a fake
    const key = randomBytes(16).toString('hex');
    mkdirSync(join(home, 'models'), { recursive: true });
    writeFileSync(serverKeyPath(home), `${key}\n`, { mode: 0o600 });
    const sent: (string | null)[] = [];
    const locked = (async (_url: string | URL | Request, init?: RequestInit) => {
      sent.push(new Headers(init?.headers).get('authorization'));
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    await background({ fetch: locked, env: {} }).pass();
    expect(sent.length).toBeGreaterThan(0);
    expect(new Set(sent)).toEqual(new Set([`Bearer ${key}`]));
  });
});

describe('stopping live mid-run', () => {
  it('marks the cut-off run failed, so the next run is not blocked', async () => {
    await runSteps(store, new RecordView(store), steps(store, 'all'), NONE);
    clock = LATER;
    // Close enough to the sourdough hub that refreshing its summary needs the model.
    addNote('levain.md', 'My sourdough starter doubled overnight after I switched to rye flour; the levain is ready in six hours now.');
    setConfigValue(home, 'engine', 'local');
    let asked = false;
    const hanging = (async (input: string | URL | Request) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'models/fake-4b.gguf' }] });
      asked = true;
      return new Promise<Response>(() => {}); // the model never answers
    }) as typeof fetch;
    const bg = background({ fetch: hanging });
    bg.trigger();
    const deadline = Date.now() + 3000;
    while (!asked && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    expect(asked).toBe(true);
    expect(listRuns(store.db)[0]!.status).toBe('running');
    bg.stop();
    expect(listRuns(store.db)[0]).toMatchObject({ status: 'failed', message: expect.stringMatching(/^Stopped: skeinwise live was closed/) });
  });
});

describe('the battery reading', () => {
  it('reads pmset', () => {
    expect(parsePmset("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=4653155)\t15%; discharging; 1:02 remaining present: true")).toEqual({
      percent: 15,
      discharging: true,
    });
    expect(parsePmset("Now drawing from 'AC Power'\n -InternalBattery-0 (id=4653155)\t100%; charged; 0:00 remaining present: true")).toEqual({
      percent: 100,
      discharging: false,
    });
    expect(parsePmset("Now drawing from 'AC Power'")).toBeNull();
  });

  it('runs pmset by its absolute path with an empty environment, never one found on PATH (L15)', () => {
    const calls: { file: string; env: Record<string, string> }[] = [];
    const exec: Exec = (file, _args, options) => {
      calls.push({ file, env: options.env });
      return " -InternalBattery-0 (id=1)\t45%; discharging; 3:10 remaining present: true";
    };
    expect(readBattery('darwin', exec)).toEqual({ percent: 45, discharging: true });
    expect(calls).toEqual([{ file: PMSET, env: {} }]);
    expect(PMSET).toBe('/usr/bin/pmset');
    expect(
      readBattery('darwin', () => {
        throw new Error('spawn /usr/bin/pmset ENOENT');
      }),
    ).toBeNull();
  });
});

describe('live settings', () => {
  it('takes folders as paths or JSON, and switches as on or off', () => {
    setConfigValue(home, 'liveFolders', 'notes, mara');
    expect(loadConfig(home).liveFolders).toEqual([{ path: join(process.cwd(), 'notes') }, { path: join(process.cwd(), 'mara') }]);
    setConfigValue(home, 'liveFolders', '[{"path": "mara", "owner": "Mara"}]');
    expect(loadConfig(home).liveFolders).toEqual([{ path: join(process.cwd(), 'mara'), owner: 'Mara' }]);
    expect(() => setConfigValue(home, 'liveFolders', '[{"owner": "Mara"}]')).toThrow(/a list of folders/);
    setConfigValue(home, 'liveOrganise', 'off');
    setConfigValue(home, 'liveRemote', 'yes');
    expect(loadConfig(home)).toMatchObject({ liveOrganise: false, liveRemote: true });
    expect(() => setConfigValue(home, 'liveRemote', 'maybe')).toThrow(/true or false/);
  });
});

describe('skeinwise live --once', () => {
  it('catches up, organises what is new, and reports both', async () => {
    const userHome = join(dir, 'me');
    const projects = join(userHome, '.claude', 'projects', '-home-me-bread');
    mkdirSync(projects, { recursive: true });
    const session = join(projects, 's1.jsonl');
    const line = (i: number, text: string) =>
      JSON.stringify({ type: 'user', sessionId: 's1', uuid: `u${i}`, timestamp: `2026-11-21T10:0${i}:00.000Z`, message: { role: 'user', content: text } }) + '\n';
    writeFileSync(session, line(1, 'Should the sourdough starter live in the fridge between bakes?'));
    store.db.close();

    let out = '';
    const live = () =>
      main(['live', '--once'], { out: (t) => (out += t), err: () => {}, env: { SKEINWISE_HOME: home, HOME: userHome }, now: () => LATER });
    expect(await live()).toBe(0);
    expect(out).toMatch(/caught up 1 chat from Claude Code · not organised yet/);

    store = openHome(home, () => LATER);
    await runSteps(store, new RecordView(store), steps(store, 'all'), NONE);
    store.db.close();

    out = '';
    appendFileSync(session, line(2, 'Kept it in the fridge; it needs two feeds to wake up.'));
    expect(await live()).toBe(0);
    expect(out).toMatch(/caught up 1 chat from Claude Code · organised 1 new entry/);
    expect(JSON.parse(readFileSync(join(home, 'live.json'), 'utf8')).organised.runs.length).toBeGreaterThan(0);
    store = openHome(home, () => LATER); // for afterEach
  });
});

describe('connectors in live', () => {
  const report = (extra: Partial<PollReport> = {}): PollReport => ({
    service: 'todoist',
    account: 'me',
    pulled: true,
    ok: true,
    added: 0,
    versioned: 0,
    deleted: 0,
    line: 'Todoist (me): nothing new',
    ...extra,
  });

  it('reports the start-up pull and organises what it brought', async () => {
    await runSteps(store, new RecordView(store), steps(store, 'all'), NONE);
    clock = LATER;
    const lines: string[] = [];
    const live = startLive(store, home, {
      once: true,
      userHome: join(dir, 'me'),
      env: {},
      onPulled: (l) => lines.push(...l),
      poll: async () => {
        addNote('todo.md', 'Buy rye flour for the sourdough starter before the weekend bake.'); // as a pull's ingest would
        return [report({ added: 1, line: 'Todoist (me): 1 new task' }), report({ service: 'gmail', pulled: false, line: 'Gmail (me): next pull in 4 minutes' })];
      },
    });
    await live.pulled;
    await live.background?.idle();
    live.stop();
    expect(lines).toEqual(['Todoist (me): 1 new task']);
    expect(statusLines(readStatus(join(home, 'live.json')))[1]).toBe('up to date · organised 1 new entry');
  });

  it('never reads connections.json unless the caller passes a poll (connectors are off in v1.0)', async () => {
    writeFileSync(join(home, 'connections.json'), '{ not json');
    const lines: string[] = [];
    const live = startLive(store, home, { once: true, userHome: join(dir, 'me'), env: {}, onPulled: (l) => lines.push(...l) });
    await live.pulled;
    await live.background?.idle();
    live.stop();
    expect(lines).toEqual([]);
  });

  it('says when connections.json cannot be read, and keeps going', async () => {
    writeFileSync(join(home, 'connections.json'), '{ not json');
    const lines: string[] = [];
    const live = startLive(store, home, {
      once: true,
      userHome: join(dir, 'me'),
      env: {},
      onPulled: (l) => lines.push(...l),
      poll: (s, h) => pollConnectors(s, h),
    });
    await live.pulled;
    await live.background?.idle();
    live.stop();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^connectors: .*connections\.json is not valid JSON/);
  });

  it('after start-up, tells only pulls that brought something or failed', async () => {
    setConfigValue(home, 'liveOrganise', 'off');
    const replies = [report(), report(), report({ ok: false, failure: 'failed', line: 'Todoist (me): the service did not answer; trying again in 5 minutes' })];
    let calls = 0;
    const lines: string[] = [];
    const live = startLive(store, home, {
      userHome: join(dir, 'me'),
      env: {},
      pollSeconds: 0.01,
      onPulled: (l) => lines.push(...l),
      poll: async () => [replies[Math.min(calls++, replies.length - 1)]!],
    });
    const deadline = Date.now() + 3000;
    while (calls < 3 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));
    live.stop();
    const after = calls;
    await new Promise((r) => setTimeout(r, 40));
    expect(calls).toBe(after); // stopped means no more pulls
    expect(lines.slice(0, 2)).toEqual(['Todoist (me): nothing new', 'Todoist (me): the service did not answer; trying again in 5 minutes']);
  });
});
