// The app's HTTP handler: a JSON API over the record, and the built page. Every API call needs the per-install token
// in the X-Skeinwise-Token header, or the key of a browser the person chose to remember (./browsers.ts), which reaches
// only the routes COOKIE_ROUTES lists; requests must name this server's own host, so pages from other sites can't
// reach it.

import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, isAbsolute, join, normalize, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { UsageError } from '../errors.ts';
import { readImportsInWorker } from '../importers/detect.ts';
import { deleteHub, mergeFolders, REVIEW_ACTIONS, type ReviewAction, renameHub, resolveReview } from '../organiser/corrections.ts';
import { isLocked, readAccess, setLocked } from '../mcp/access.ts';
import { confirmRequest, pendingRequests, refuseRequest } from '../mcp/requests.ts';
import { type ModelDeps, readServerKey } from '../organiser/model.ts';
import { undoRun } from '../organiser/runs.ts';
import type { Store } from '../store/store.ts';
import { connectFromPage, connectRows, NotOnThisComputer, type PanelDeps } from './agent-connect.ts';
import { browserOfCookie, forgetAllBrowsers, forgetBrowser, forgetCookie, listBrowsers, recordId, rememberBrowser, rememberCookie } from './browsers.ts';
import { streamAsk } from './ask-stream.ts';
import { backup } from './backup.ts';
import { cellEntries, parseFilter, tableCounts, type TableProp, tides, timelineBuckets } from './buckets.ts';
import { CliOnly, ConfigError, readConfig, TABLE_PROPS, writeConfig } from './config.ts';
import { findAgents, findSources, preview } from './found.ts';
import { hubVersions } from './hub-versions.ts';
import type { AppLive } from './live.ts';
import { appendDaily, createNote, NoteError, noteTitles, ownFile, saveEntry } from './notes.ts';
import { CODE_SECONDS, identityProof, OpenCodes } from './open-codes.ts';
import { paRoutes } from './pa.ts';
import { projects } from './projects.ts';
import { answerQuestion, isQuestionKey, questionEntries, type QuestionKey } from './questions.ts';
import { sampleRows } from './questionSample.ts';
import {
  askQuestion,
  entryLines,
  entryOrganised,
  hubDetail,
  lineCounts,
  type OrganiseJob,
  organiserState,
  previewOrganise,
  startOrganise,
} from './organiser.ts';
import {
  aboutYou,
  brainData,
  brief,
  entryDetail,
  entryRows,
  isQuestion,
  lastSaved,
  numbers,
  organiserReady,
  packBrain,
} from './queries.ts';
import { sameToken } from './token.ts';
import { BATCH_ID, CutOff, saveUpload, TooLarge, UPLOAD_LIMIT } from './uploads.ts';
import { viewRoutes } from './viewspec.ts';
import { postWindow, windowStreams } from './window.ts';

export interface AppContext {
  home: string;
  store: Store;
  token: string;
  /** The built page (dist/web), or null when it hasn't been built. */
  webDir: string | null;
  version: string;
  /** Where to look for sources and agents: the home directory unless SKEINWISE_SCAN_ROOT says otherwise. */
  scanRoot: string;
  /** Live capture: the update stream, run in this server while the app menu's switch is on. */
  live: AppLive;
  /** The port the server listens on, for the Host check. */
  port: () => number;
  onQuit?: () => void;
  /** For the model engines: the environment that holds an outside key, and the network. Tests pass fakes. */
  env?: Record<string, string | undefined>;
  fetch?: typeof fetch;
  /** The most one uploaded file may hold, in bytes: 1 GB unless a test sets less. */
  uploadLimit?: number;
  /** How the Connect buttons start Skeinwise and find claude; this process and the usual folders unless a test says. */
  connectDeps?: PanelDeps;
  /** The one-time codes `skeinwise open` and `serve --open` hand the page (./open-codes.ts); the handler's own if not given. */
  codes?: OpenCodes;
}

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface Req {
  method: string;
  url: URL;
  params: string[];
  raw: IncomingMessage;
  /** For a handler that writes its own answer (a stream): it returns STREAMED. */
  res: ServerResponse;
  json: () => Promise<Record<string, unknown>>;
  /** How the request got in: the run token in its header, or a remembered browser's cookie. */
  via: 'token' | 'browser';
  /** The remembered browser whose cookie came with the request, either way in; the page marks it "this browser". */
  browser: string | null;
}

/** A handler's answer when it has written the response itself. */
const STREAMED = Symbol('streamed');

type Handler = (req: Req) => unknown;

const JSON_LIMIT = 2 * 1024 * 1024;

/**
 * What a remembered browser's cookie opens: reading the record and using it as the page does. Whatever changes who can
 * reach the record needs the run token in the header: connecting an agent, unlocking, remembering, listing or
 * forgetting other browsers, a code for `skeinwise open`, and the settings COOKIE_SETTINGS leaves out. It is an
 * allow-list, so a route added later is token-only until it is named here. In a path, :n is a number, :key a
 * question's key, :loop a loop's id and :name a saved view's name.
 *
 * The cookie can be replayed outside a browser by anything that got it (docs/security.md says how), so this list,
 * not the Sec-Fetch-Site check, is what limits it.
 */
export const COOKIE_ROUTES: readonly string[] = [
  // The app itself. Locking only takes access away. Quitting needs the token: a key that could stop the server could
  // then wait on its port for the next page opened with the token.
  'GET /api/status',
  'POST /api/lock',
  'GET /api/settings',
  'PUT /api/settings',
  'GET /api/stats',
  // Reading the record.
  'GET /api/sources',
  'GET /api/brain',
  'GET /api/entries/:n',
  'GET /api/threads/:n',
  'GET /api/search',
  'GET /api/ask',
  'GET /api/ask/stream',
  'GET /api/window/stream',
  'GET /api/claim',
  'GET /api/timeline',
  'GET /api/table',
  'GET /api/table/cell',
  'GET /api/tides',
  'GET /api/questions/:key',
  'GET /api/questions/:key/entries',
  'GET /api/you',
  'GET /api/notes',
  'GET /api/found',
  'GET /api/agents',
  'GET /api/agents/connect',
  'GET /api/model/test',
  'GET /api/organiser',
  'GET /api/hubs/:n',
  'GET /api/hubs/:n/versions',
  'GET /api/projects',
  'GET /api/requests',
  'GET /api/folders/map',
  'GET /api/organise',
  'GET /api/links',
  'GET /api/links/:n',
  'GET /api/views',
  'GET /api/pa/today',
  'GET /api/pa/loops',
  'GET /api/pa/tasks',
  'GET /api/pa/reminders',
  // Using it: notes, imports, the organiser and its corrections, agents' waiting requests, the assistant, views.
  // A source's status is token-only: it would bring back one left out with `skeinwise exclude`.
  'PUT /api/entries/:n',
  // Marking a thread not mine, but not taking that back: the handler checks.
  'POST /api/threads/:n/not-mine',
  'POST /api/notes',
  'POST /api/daily',
  'POST /api/found/preview',
  'POST /api/import',
  'POST /api/upload',
  'POST /api/upload/finish',
  'POST /api/backup',
  'POST /api/hubs/:n/rename',
  'POST /api/hubs/:n/delete',
  'POST /api/review/:n',
  'POST /api/runs/:n/undo',
  'POST /api/requests/:n/confirm',
  'POST /api/requests/:n/refuse',
  'POST /api/folders/merge',
  'POST /api/organise/preview',
  'POST /api/organise',
  'POST /api/pa/brief',
  'POST /api/pa/loops/find',
  'POST /api/pa/loops/:loop',
  'POST /api/pa/loops/:loop/task',
  'POST /api/pa/tasks',
  'PUT /api/pa/tasks/:n',
  'POST /api/pa/tasks/:n/delete',
  'POST /api/pa/reminders/:n/dismiss',
  'POST /api/pa/reminders/:n/snooze',
  'POST /api/views/draw',
  'POST /api/views/data',
  'POST /api/views',
  'POST /api/views/:name/delete',
  // This browser, and forgetting it.
  'GET /api/browser',
  'POST /api/browser/forget',
];

/**
 * The settings a remembered browser may change: how the page looks and what it shows. The rest (the model and where
 * words go, the usage cap, exclusions, Live capture (`recordLive`), sync, proof of date) needs the token.
 */
export const COOKIE_SETTINGS: readonly string[] = ['firstRunDone', 'appearance', 'brain', 'agents', 'bringIn', 'lab', 'backup'];

/**
 * A one-time code that was used or is over a minute old. If it wasn't you, something else traded it for the token, which
 * works until serve makes a new one: `--keep-token` keeps it.
 */
export const CODE_RUN_OUT =
  "This address worked once and has run out. Run skeinwise open again. If you didn't open it yourself, restart skeinwise serve without --keep-token, so the token something else may hold stops working.";

/** The answer to a remembered browser asking for something only the token may do; the page shows the same line. */
export const TOKEN_ONLY = 'To change this, open Skeinwise with `skeinwise open`.';

const PARAMS: Record<string, string> = { ':n': '\\d+', ':key': '[a-z]+', ':loop': '\\d+-[0-9a-f]{10}', ':name': '[^/]{1,80}' };
const COOKIE_PATTERNS = COOKIE_ROUTES.map((route) => {
  const [method, path] = route.split(' ') as [string, string];
  const source = path
    .split('/')
    .map((part) => PARAMS[part] ?? part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('/');
  return { method, path: new RegExp(`^${source}$`) };
});

/** Whether a remembered browser's cookie opens this method and path. */
export function cookieMay(method: string, path: string): boolean {
  return COOKIE_PATTERNS.some((r) => r.method === method && r.path.test(path));
}

async function readJson(raw: IncomingMessage): Promise<Record<string, unknown>> {
  const type = raw.headers['content-type'] ?? '';
  if (!type.startsWith('application/json')) throw new HttpError(415, 'Send JSON');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of raw) {
    size += (chunk as Buffer).length;
    if (size > JSON_LIMIT) throw new HttpError(413, 'Too large');
    chunks.push(chunk as Buffer);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as unknown;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('not an object');
    return value as Record<string, unknown>;
  } catch {
    throw new HttpError(400, 'The body is not a JSON object');
  }
}

function id(value: string | undefined): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'Not an id');
  return n;
}

function text(value: unknown, what: string, max = 100_000): string {
  if (typeof value !== 'string') throw new HttpError(400, `${what} must be text`);
  if (value.length > max) throw new HttpError(413, `${what} is too long`);
  return value;
}

function questionKey(value: string | undefined): QuestionKey {
  if (!isQuestionKey(value)) throw new HttpError(404, 'No such question');
  return value;
}

/** Runs `f` with the page's time zone, checked: a name like Europe/Berlin, and one the runtime knows. */
function inZone<T>(tz: string | null, f: (zone: string | undefined) => T): T {
  const zone = tz ?? undefined;
  if (zone !== undefined && !/^[A-Za-z0-9_+\-/]{1,64}$/.test(zone)) throw new HttpError(400, 'tz is a time zone name, such as Europe/Berlin');
  // Checked before `f` runs, so a RangeError of its own stays a fault of ours rather than becoming the page's.
  if (zone !== undefined) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: zone });
    } catch {
      throw new HttpError(400, `Unknown time zone: ${zone}`);
    }
  }
  return f(zone);
}

function prop(value: string | null, fallback: TableProp): TableProp {
  if (!value) return fallback;
  if (!(TABLE_PROPS as readonly string[]).includes(value)) throw new HttpError(400, `Unknown property: ${value}`);
  return value as TableProp;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const PAGE_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};

const NOT_BUILT = `<!doctype html><meta charset="utf-8"><title>Skeinwise</title>
<body style="font:15px system-ui;background:#0f1219;color:#e9e4d8;padding:40px">
<p>The app isn't built yet. Run <code>pnpm build</code>, then start <code>skeinwise serve</code> again.</p>`;

export function createHandler(ctx: AppContext): (req: IncomingMessage, res: ServerResponse) => void {
  const { store, home } = ctx;
  // One lock for the page and the agents: the one `skeinwise mcp lock` sets, kept in agents.json, so it outlasts a
  // restart (L7) and locking here stops the agent servers too. It hides the record; it is not encryption, and anything
  // running as you can still read record.db. A file that can't be read keeps everything locked.
  const locked = (): boolean => {
    try {
      return isLocked(home);
    } catch {
      return true;
    }
  };
  // The pages following the agents' window tools (./window.ts). A lock ends their streams.
  const windows = windowStreams(locked);
  const lock = (on: boolean) => {
    setLocked(home, on);
    if (on) windows.close();
    return { locked: readAccess(home).locked };
  };
  const uploads = resolve(home, 'imports');
  const codes = ctx.codes ?? new OpenCodes();
  // The open answers of each remembered browser that came in on its cookie: its streams above all. Forgetting the
  // browser ends them, so a forgotten key stops reading at once, not at its next request.
  const opened = new Map<string, Set<ServerResponse>>();
  const follow = (browser: string, res: ServerResponse) => {
    const set = opened.get(browser) ?? new Set<ServerResponse>();
    opened.set(browser, set);
    set.add(res);
    res.once('close', () => {
      set.delete(res);
      if (!set.size && opened.get(browser) === set) opened.delete(browser);
    });
  };
  /** Ends the open answers of these browsers (all of them for null), except the one asking. */
  const cut = (browsers: string[] | null, asking: ServerResponse) => {
    for (const [browser, set] of opened) {
      if (browsers && !browsers.includes(browser)) continue;
      for (const res of set) if (res !== asking) res.destroy();
    }
  };
  /** An agent request's number when it is waiting, else a 404 decided from the list, never from an error's text. */
  const waitingRequest = (n: number): number => {
    if (!pendingRequests(home, new Date().toISOString()).some((r) => r.id === n)) throw new HttpError(404, `No agent request ${n} is waiting`);
    return n;
  };
  // The record folder goes in too, so asks and the model test send the key of the server `model serve --run` locked for
  // this record (<home>/models/.key), whatever SKEINWISE_HOME the process happens to hold.
  const deps = (): ModelDeps => ({ fetch: ctx.fetch ?? fetch, env: ctx.env ?? process.env, home });
  /**
   * A path the page sent, when its real path lies under the scan root (M2). Anything else, missing, unreadable or
   * elsewhere (a symlink out included), gets the same 403, so the answer says nothing about the rest of the computer.
   * Files from elsewhere come in through an upload. The path goes on as sent, since /api/found matches sources by it.
   */
  const scanned = (path: string): string => {
    try {
      const root = realpathSync(ctx.scanRoot);
      const real = isAbsolute(path) ? realpathSync(path) : '';
      if (real === root || real.startsWith(root + sep)) return resolve(path);
    } catch {
      // Missing or unreadable: the same answer as outside.
    }
    throw new HttpError(403, OUTSIDE_SCAN);
  };
  /** The run the page started last; the page follows it until it finishes. */
  let job: OrganiseJob | null = null;

  const routes: [string, RegExp, Handler][] = [
    ['GET', /^\/api\/status$/, () => ({
      version: ctx.version,
      locked: locked(),
      entries: store.stats().entries,
      lastSaved: lastSaved(store.db),
      organiser: organiserReady(store.db),
      live: ctx.live.state(),
    })],
    ['POST', /^\/api\/lock$/, () => lock(true)],
    ['POST', /^\/api\/unlock$/, () => lock(false)],
    ['POST', /^\/api\/quit$/, () => {
      setTimeout(() => ctx.onQuit?.(), 50);
      return { stopping: true };
    }],

    ['GET', /^\/api\/settings$/, () => readConfig(home)],
    ['PUT', /^\/api\/settings$/, async (req) => {
      const patch = await req.json();
      if (req.via === 'browser' && Object.keys(patch).some((key) => !COOKIE_SETTINGS.includes(key))) throw new HttpError(403, TOKEN_ONLY);
      const saved = writeConfig(home, patch);
      ctx.live.set(saved.recordLive);
      return saved;
    }],

    ['GET', /^\/api\/stats$/, () => numbers(store)],
    ['GET', /^\/api\/sources$/, () => store.sources()],
    ['POST', /^\/api\/sources\/(\d+)$/, async (req) => {
      const { status } = await req.json();
      if (status !== 'in' && status !== 'out' && status !== 'later') throw new HttpError(400, 'status is in, out or later');
      store.setSourceStatus(id(req.params[0]), status);
      return store.sources();
    }],

    ['GET', /^\/api\/brain$/, () => packBrain(brainData(store.db))],

    ['GET', /^\/api\/entries\/(\d+)$/, (req) => {
      const detail = entryDetail(store, id(req.params[0]));
      if (!detail) throw new HttpError(404, 'No such entry');
      return { ...detail, ownFile: ownFile(home, store, detail.entry.id) !== null, ...entryOrganised(store.db, detail.entry.id) };
    }],
    ['PUT', /^\/api\/entries\/(\d+)$/, async (req) => {
      const { body } = await req.json();
      return await saveEntry(home, store, id(req.params[0]), text(body, 'body'));
    }],

    ['GET', /^\/api\/threads\/(\d+)$/, (req) => {
      const t = store.getThread(id(req.params[0]));
      if (!t) throw new HttpError(404, 'No such thread');
      return { thread: t, entries: store.threadEntries(t.id) };
    }],
    ['POST', /^\/api\/threads\/(\d+)\/not-mine$/, async (req) => {
      const { notMine } = await req.json();
      if (typeof notMine !== 'boolean') throw new HttpError(400, 'notMine must be true or false');
      // A key may leave a thread out, never bring one back: that would show words its owner kept from agents.
      if (req.via === 'browser' && !notMine) throw new HttpError(403, TOKEN_ONLY);
      store.setNotMine(id(req.params[0]), notMine);
      return store.getThread(id(req.params[0]));
    }],

    ['GET', /^\/api\/search$/, (req) => {
      const q = req.url.searchParams.get('q')?.trim() ?? '';
      const limit = Math.min(1000, Math.max(1, Number(req.url.searchParams.get('limit') ?? 20) || 20));
      if (!q) return { query: q, question: false, hits: [] };
      const p = req.url.searchParams;
      const to = p.get('to');
      const hits = store.search(q, {
        limit,
        speaker: p.get('speaker') ?? undefined,
        sourceKind: p.get('source') ?? undefined,
        from: p.get('from') ?? undefined,
        to: to ? `${to}￿` : undefined,
      });
      return { query: q, question: isQuestion(q), hits: hits.map((h) => ({ ...brief(h), snippet: h.snippet, threadId: h.threadId })) };
    }],
    // The same question, answered as server-sent events: the entries at once, then the answer as it is written
    // (src/server/ask-stream.ts). An empty question or an unknown engine is refused before the stream starts.
    ['GET', /^\/api\/ask\/stream$/, async (req) => {
      const q = req.url.searchParams.get('q')?.trim() ?? '';
      if (!q) throw new HttpError(400, 'Ask a question');
      if (q.length > 2000) throw new HttpError(413, 'The question is too long');
      await streamAsk(req.res, { store, home, question: q, engine: req.url.searchParams.get('engine') ?? undefined, deps: deps() });
      return STREAMED;
    }],
    // The agents' window tools (src/mcp/window.ts) post here; each open page follows them on the stream.
    ['POST', /^\/api\/window$/, async (req) => postWindow(store, windows, await req.json())],
    ['GET', /^\/api\/window\/stream$/, (req) => {
      windows.open(req.res);
      return STREAMED;
    }],
    ['GET', /^\/api\/ask$/, (req) => {
      const q = req.url.searchParams.get('q')?.trim() ?? '';
      if (!q) throw new HttpError(400, 'Ask a question');
      if (q.length > 2000) throw new HttpError(413, 'The question is too long');
      return askQuestion(store, home, q, req.url.searchParams.get('engine') ?? undefined, deps());
    }],
    ...paRoutes({ store, home, deps }),
    ['GET', /^\/api\/claim$/, (req) => {
      const q = req.url.searchParams.get('q')?.trim() ?? '';
      if (!q) throw new HttpError(400, 'Give a sentence to check');
      return { claim: q, entries: store.search(q, { limit: 12 }).map((h) => ({ ...brief(h), snippet: h.snippet })) };
    }],

    ['GET', /^\/api\/timeline$/, (req) => {
      const by = req.url.searchParams.get('by') === 'speaker' ? 'speaker' : 'source';
      return timelineBuckets(entryRows(store.db), by);
    }],
    ['GET', /^\/api\/table$/, (req) => {
      const p = req.url.searchParams;
      return tableCounts(entryRows(store.db), prop(p.get('x'), 'time'), prop(p.get('y'), 'source'), parseFilter(p.get('filter')));
    }],
    ['GET', /^\/api\/table\/cell$/, (req) => {
      const p = req.url.searchParams;
      const rows = cellEntries(
        entryRows(store.db),
        prop(p.get('x'), 'time'),
        p.get('xv') ?? '',
        prop(p.get('y'), 'source'),
        p.get('yv') ?? '',
        parseFilter(p.get('filter')),
      );
      return { total: rows.length, entries: rows.slice(0, 200) };
    }],
    ['GET', /^\/api\/tides$/, (req) => {
      const by = req.url.searchParams.get('by');
      return tides(entryRows(store.db), by === 'speaker' || by === 'folder' ? by : 'source');
    }],
    ['GET', /^\/api\/questions\/([a-z]+)$/, (req) => {
      const key = questionKey(req.params[0]);
      const p = req.url.searchParams;
      // ?sample=1 answers from the made-up sample record, for the "Show with sample data" switch.
      const rows = p.get('sample') === '1' ? sampleRows(store.now()) : entryRows(store.db);
      return inZone(p.get('tz'), (zone) => answerQuestion(key, rows, { now: store.now(), zone, by: p.get('by') }));
    }],
    ['GET', /^\/api\/questions\/([a-z]+)\/entries$/, (req) => {
      const key = questionKey(req.params[0]);
      const p = req.url.searchParams;
      // A mark can carry a folder path, and an imported path may be up to 4096 characters, plus a month and a bar.
      const mark = text(p.get('mark'), 'mark', 4200);
      const rows = inZone(p.get('tz'), (zone) => questionEntries(key, mark, entryRows(store.db), { now: store.now(), zone, by: p.get('by') }));
      if (!rows) throw new HttpError(400, `This question draws no mark ${JSON.stringify(mark)}`);
      return { total: rows.length, entries: rows.slice(0, 200) };
    }],
    ['GET', /^\/api\/you$/, () => aboutYou(store)],

    ['GET', /^\/api\/notes$/, () => noteTitles(store)],
    ['POST', /^\/api\/notes$/, async (req) => {
      const { title, body } = await req.json();
      return { id: await createNote(home, store, text(title, 'title', 300), body === undefined ? '' : text(body, 'body')) };
    }],
    ['POST', /^\/api\/daily$/, async (req) => {
      const { text: line } = await req.json();
      return { id: await appendDaily(home, store, text(line, 'text', 5000)) };
    }],

    ['GET', /^\/api\/found$/, () => {
      const decisions = readConfig(home).bringIn;
      return findSources(ctx.scanRoot, store.sources()).map((f) => ({ ...f, decision: decisions[f.path] ?? null }));
    }],
    ['POST', /^\/api\/found\/preview$/, async (req) => {
      const { path } = await req.json();
      const where = scanned(text(path, 'path', 4096));
      try {
        return await preview(where);
      } catch (error) {
        throw new HttpError(422, error instanceof Error ? error.message : String(error));
      }
    }],
    ['POST', /^\/api\/import$/, async (req) => {
      const { path, owner } = await req.json();
      return await importPath(store, scanned(text(path, 'path', 4096)), owner);
    }],
    ['POST', /^\/api\/upload$/, async (req) => {
      const batch = req.url.searchParams.get('batch') ?? '';
      const rel = req.url.searchParams.get('path') ?? '';
      if (!BATCH_ID.test(batch)) throw new HttpError(400, 'Bad batch id');
      const dir = join(uploads, batch);
      const file = resolve(dir, normalize(rel).replace(/^(\.\.(\/|\\|$))+/, ''));
      if (!rel || !file.startsWith(dir + sep)) throw new HttpError(400, 'Bad file path');
      mkdirSync(resolve(file, '..'), { recursive: true, mode: 0o700 });
      try {
        await saveUpload(req.raw, file, ctx.uploadLimit ?? UPLOAD_LIMIT);
      } catch (error) {
        throw error instanceof TooLarge ? new HttpError(413, error.message) : error instanceof CutOff ? new HttpError(400, error.message) : error;
      }
      return { saved: rel };
    }],
    ['POST', /^\/api\/upload\/finish$/, async (req) => {
      const { batch, owner } = await req.json();
      if (typeof batch !== 'string' || !BATCH_ID.test(batch)) throw new HttpError(400, 'Bad batch id');
      const dir = join(uploads, batch);
      if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new HttpError(404, 'Nothing was uploaded');
      // Each zip and each folder at the top is imported on its own, so a folder keeps its name as the source's.
      // The page puts loose files in a folder of their own. One at a time, so one worker reads at once.
      const results: Imported[] = [];
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory() || (e.isFile() && e.name.toLowerCase().endsWith('.zip'))) results.push(...(await importPath(store, join(dir, e.name), owner)));
      }
      return results;
    }],
    ['GET', /^\/api\/agents$/, () => findAgents(ctx.scanRoot)],
    // The Connect buttons (Settings, AI agents). Never a token: see ./agent-connect.ts.
    ['GET', /^\/api\/agents\/connect$/, () => ({ agents: connectRows(home, ctx.env ?? process.env) })],
    // Remembered browsers (./browsers.ts). Only the token opens a new one, so a remembered browser can't keep itself
    // remembered past its 30 days, and only the token lists or forgets the others. A browser that already holds a key
    // gives it up for the new one, so each browser has one key at a time.
    ['POST', /^\/api\/browser\/remember$/, (req) => {
      if (req.browser) {
        forgetBrowser(home, req.browser, new Date());
        cut([req.browser], req.res);
      }
      const { key, browser } = rememberBrowser(home, new Date());
      req.res.setHeader('Set-Cookie', rememberCookie(home, key));
      return { browser };
    }],
    ['GET', /^\/api\/browser$/, (req) => ({ browser: req.browser ? (listBrowsers(home, new Date(), req.browser).find((b) => b.current) ?? null) : null })],
    ['POST', /^\/api\/browser\/forget$/, (req) => {
      if (!req.browser) throw new HttpError(404, 'This browser isn\'t remembered');
      forgetBrowser(home, req.browser, new Date());
      cut([req.browser], req.res);
      req.res.setHeader('Set-Cookie', forgetCookie(home));
      return { browser: null };
    }],
    ['GET', /^\/api\/browsers$/, (req) => ({ browsers: listBrowsers(home, new Date(), req.browser) })],
    ['POST', /^\/api\/browsers\/([0-9a-f]{16})\/forget$/, (req) => {
      const id = req.params[0]!;
      if (!forgetBrowser(home, id, new Date())) throw new HttpError(404, 'No such remembered browser');
      cut([id], req.res);
      if (id === req.browser) req.res.setHeader('Set-Cookie', forgetCookie(home));
      return { browsers: listBrowsers(home, new Date(), req.browser) };
    }],
    ['POST', /^\/api\/browsers\/forget$/, (req) => {
      forgetAllBrowsers(home);
      cut(null, req.res);
      req.res.setHeader('Set-Cookie', forgetCookie(home));
      return { browsers: [] };
    }],
    // `skeinwise open` and `serve --open`: a one-time code for the address, so the token stays off the command line.
    ['POST', /^\/api\/open-code$/, () => ({ code: codes.mint(), seconds: CODE_SECONDS })],
    ['POST', /^\/api\/agents\/connect$/, async (req) => {
      try {
        return await connectFromPage(home, ctx.env ?? process.env, await req.json(), ctx.connectDeps);
      } catch (error) {
        if (error instanceof NotOnThisComputer) throw new HttpError(409, error.message);
        // claude itself refusing is the agent's answer, not this server failing.
        if (error instanceof Error && error.message.startsWith('claude mcp add failed')) throw new HttpError(502, error.message);
        throw error;
      }
    }],

    ['GET', /^\/api\/model\/test$/, async () => {
      const { ai } = readConfig(home);
      const address = ai.local.address.replace(/\/+$/, '');
      let host: string;
      try {
        host = new URL(address).hostname;
      } catch {
        return { ok: false, message: `${address} is not an address` };
      }
      if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host)) {
        return { ok: false, message: 'The local model must be on this computer (127.0.0.1 or localhost)' };
      }
      const key = readServerKey(deps());
      try {
        const res = await deps().fetch(`${address}/models`, {
          signal: AbortSignal.timeout(2500),
          redirect: 'error',
          headers: key ? { authorization: `Bearer ${key}` } : {},
        });
        if (res.status === 401 || res.status === 403) {
          return {
            ok: false,
            message: key
              ? `The server at ${address} refused this record's key. Restart it with: skeinwise model serve --run`
              : `The server at ${address} wants a key. Start it with skeinwise model serve --run, which gives it the key Skeinwise sends.`,
          };
        }
        if (!res.ok) return { ok: false, message: `The server answered ${res.status}` };
        const data = (await res.json()) as { data?: { id?: string }[] };
        const models = (data.data ?? []).map((m) => m.id).filter(Boolean);
        return { ok: true, message: models.length ? `Running: ${models.join(', ')}` : 'The server is running' };
      } catch {
        return { ok: false, message: `Nothing answered at ${address}. Start llama-server or Ollama, then test again.` };
      }
    }],
    ['POST', /^\/api\/backup$/, () => backup(home, store.db)],

    // The organiser: what its runs made, your corrections, and runs started from here.
    ['GET', /^\/api\/organiser$/, () => organiserState(store.db)],
    ['GET', /^\/api\/hubs\/(\d+)$/, (req) => {
      const found = hubDetail(store, id(req.params[0]));
      if (!found) throw new HttpError(404, 'No such hub');
      return found;
    }],
    // Each live hub as a project card (./projects.ts), its months counted in the page's time zone.
    ['GET', /^\/api\/projects$/, (req) => inZone(req.url.searchParams.get('tz'), (zone) => projects(store.db, { now: store.now(), zone }))],
    // A live hub's versions, oldest first, for the hub panel's version slider (src/server/hub-versions.ts).
    ['GET', /^\/api\/hubs\/(\d+)\/versions$/, (req) => {
      const versions = hubVersions(store.db, id(req.params[0]));
      if (!versions) throw new HttpError(404, 'No such hub');
      return { versions };
    }],
    ['POST', /^\/api\/hubs\/(\d+)\/rename$/, async (req) => {
      const { name } = await req.json();
      return renameHub(store, id(req.params[0]), text(name, 'name', 200));
    }],
    ['POST', /^\/api\/hubs\/(\d+)\/delete$/, (req) => deleteHub(store, id(req.params[0]))],
    ['POST', /^\/api\/review\/(\d+)$/, async (req) => {
      const { action, yes } = await req.json();
      if (!(REVIEW_ACTIONS as readonly unknown[]).includes(action)) throw new HttpError(400, `action is ${REVIEW_ACTIONS.join(', ')}`);
      return resolveReview(store, home, id(req.params[0]), action as ReviewAction, yes === true);
    }],
    ['POST', /^\/api\/runs\/(\d+)\/undo$/, (req) => undoRun(store.db, id(req.params[0]), home)],

    // The agents' requests that wait for the person's yes (src/mcp/requests.ts): the same list, confirm and refuse as
    // `skeinwise mcp pending`, `confirm` and `refuse`, on the same file, so either side sees what the other did.
    ['GET', /^\/api\/requests$/, () => pendingRequests(home, new Date().toISOString())],
    ['POST', /^\/api\/requests\/(\d+)\/confirm$/, (req) => {
      const n = waitingRequest(id(req.params[0]));
      try {
        return confirmRequest(home, store, n, new Date().toISOString());
      } catch (error) {
        // The request is dropped either way: a change that can no longer be made (the thread gone or left out, the
        // run already undone) says why.
        if (error instanceof UsageError) throw new HttpError(409, error.message);
        throw error;
      }
    }],
    ['POST', /^\/api\/requests\/(\d+)\/refuse$/, (req) => ({ refused: refuseRequest(home, waitingRequest(id(req.params[0])), new Date().toISOString()) })],
    // Threads' folder map: each folder's size, first and last entry, and lifecycle (./folderMap.ts, loaded on first use).
    ['GET', /^\/api\/folders\/map$/, async () => ({ folders: (await import('./folderMap.ts')).folderMap(entryRows(store.db), store.now()) })],
    ['POST', /^\/api\/folders\/merge$/, async (req) => {
      const { from, into } = await req.json();
      const ref = (v: unknown, what: string) => (typeof v === 'number' ? String(v) : text(v, what, 300));
      return mergeFolders(store, ref(from, 'from'), ref(into, 'into'));
    }],
    ['GET', /^\/api\/organise$/, () => ({ job })],
    ['POST', /^\/api\/organise\/preview$/, async (req) => previewOrganise(store, home, await req.json(), deps())],
    ['POST', /^\/api\/organise$/, async (req) => {
      if (job && !job.finished) throw new HttpError(409, 'A run is already going. Wait for it to finish.');
      const started = startOrganise(store, home, await req.json(), deps());
      job = started.job;
      // A small run finishes here and answers at once; a model run answers while it works, and the page follows it.
      await Promise.race([started.done, new Promise((r) => setTimeout(r, 1500))]);
      return { job };
    }],
    ['GET', /^\/api\/links$/, () => lineCounts(store)],
    ['GET', /^\/api\/links\/(\d+)$/, (req) => entryLines(store, id(req.params[0]))],
    ...viewRoutes({ home, store, deps }),
  ];

  const allowedHosts = () => {
    const port = ctx.port();
    return new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  };

  /** Sec-Fetch-Site says this page made the request; a browser sets it, so it is missing only outside one (`needed`). */
  const fromThisPage = (raw: IncomingMessage, needed = false): boolean => {
    const site = raw.headers['sec-fetch-site'];
    return site === 'same-origin' || (!needed && site === undefined);
  };

  /** GET /api/identity: which record this server keeps, its pid, and, for a nonce, proof that it holds the token. */
  const identity = (nonce: string | null) => ({
    record: recordId(home),
    pid: process.pid,
    proof: nonce === null ? null : identityProof(ctx.token, nonce),
  });

  const send = (raw: IncomingMessage, res: ServerResponse, status: number, value: unknown) => {
    let body: Buffer = Buffer.from(JSON.stringify(value));
    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    };
    if (body.length > 16_384 && /\bgzip\b/.test(String(raw.headers['accept-encoding'] ?? ''))) {
      body = gzipSync(body);
      headers['Content-Encoding'] = 'gzip';
    }
    headers['Content-Length'] = String(body.length);
    res.writeHead(status, headers).end(body);
  };

  const serveStatic = (url: URL, res: ServerResponse) => {
    if (!ctx.webDir) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...PAGE_HEADERS }).end(NOT_BUILT);
      return;
    }
    const root = ctx.webDir;
    let path: string;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    let file = resolve(root, `.${path}`);
    if (file !== root && !file.startsWith(root + sep)) {
      res.writeHead(404).end();
      return;
    }
    const isFile = existsSync(file) && statSync(file).isFile();
    if (!isFile) {
      // Unknown paths get the page, so links like /?view=lab work; unknown files under assets/ are a 404.
      if (path.startsWith('/assets/')) {
        res.writeHead(404).end();
        return;
      }
      file = join(root, 'index.html');
    }
    const type = TYPES[extname(file)] ?? 'application/octet-stream';
    const immutable = file.includes(`${sep}assets${sep}`);
    res
      .writeHead(200, {
        'Content-Type': type,
        'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
        ...PAGE_HEADERS,
      })
      .end(readFileSync(file));
  };

  const handle = async (raw: IncomingMessage, res: ServerResponse) => {
    const host = raw.headers.host ?? '';
    if (!allowedHosts().has(host)) {
      res.writeHead(421, { 'Content-Type': 'text/plain' }).end('Skeinwise only answers on 127.0.0.1');
      return;
    }
    // A request line Node accepts can still be no URL at all ("GET http://[", M3): that is the client's mistake.
    let url: URL;
    try {
      url = new URL(raw.url ?? '/', `http://${host}`);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain' }).end('Bad request');
      return;
    }
    if (!url.pathname.startsWith('/api/')) {
      if (raw.method !== 'GET' && raw.method !== 'HEAD') {
        res.writeHead(405).end();
        return;
      }
      serveStatic(url, res);
      return;
    }
    try {
      const origin = raw.headers.origin;
      if (origin && !allowedHosts().has(origin.replace(/^https?:\/\//, ''))) throw new HttpError(403, 'Wrong origin');
      const method = raw.method ?? 'GET';
      // The two calls that need no token: who answers on this port, and trading a one-time code for the token.
      if (url.pathname === '/api/identity' && method === 'GET') {
        send(raw, res, 200, identity(url.searchParams.get('nonce')));
        return;
      }
      if (url.pathname === '/api/code' && method === 'POST') {
        // Only the page trades a code: a browser sends an Origin with every POST, and it matched above.
        if (!origin || !fromThisPage(raw)) throw new HttpError(403, FROM_PAGE);
        if (!codes.take((await readJson(raw)).code)) throw new HttpError(403, CODE_RUN_OUT);
        send(raw, res, 200, { token: ctx.token });
        return;
      }
      const given = raw.headers['x-skeinwise-token'];
      const browser = browserOfCookie(home, raw.headers.cookie, new Date())?.id ?? null;
      let via: Req['via'] = 'token';
      if (!sameToken(Array.isArray(given) ? given[0] : given, ctx.token)) {
        if (!browser) throw new HttpError(401, 'Missing or wrong token');
        // A browser sends the cookie with any request to this address, whichever page made it, and SameSite doesn't
        // help: every port of 127.0.0.1 is the same site, so a page another program serves here counts as one. So a
        // request on the cookie must show it came from this page: Sec-Fetch-Site, which browsers set themselves, must
        // say same-origin, and a request that can change something must carry an Origin, which matched above. Neither
        // stops a program that replays the cookie with headers of its own: COOKIE_ROUTES is what limits that.
        if (!fromThisPage(raw, true)) throw new HttpError(403, FROM_PAGE);
        if (method !== 'GET' && method !== 'HEAD' && !origin) throw new HttpError(403, FROM_PAGE);
        via = 'browser';
      }
      let pathMatched = false;
      for (const [m, re, handler] of routes) {
        const match = re.exec(url.pathname);
        if (!match) continue;
        pathMatched = true;
        if (m !== method) continue;
        if (via === 'browser' && !cookieMay(method, url.pathname)) throw new HttpError(403, TOKEN_ONLY);
        if (!/^\/api\/(status|unlock|quit)$/.test(url.pathname) && locked()) throw new HttpError(423, 'Skeinwise is locked');
        if (via === 'browser') follow(browser!, res);
        let body: Promise<Record<string, unknown>> | undefined;
        const req: Req = { method, url, params: match.slice(1), raw, res, json: () => (body ??= readJson(raw)), via, browser };
        const answer = await handler(req);
        if (answer !== STREAMED) send(raw, res, 200, answer);
        return;
      }
      throw new HttpError(pathMatched ? 405 : 404, pathMatched ? 'Method not allowed' : 'No such API');
    } catch (error) {
      const status =
        error instanceof HttpError
          ? error.status
          : error instanceof CliOnly
            ? 403
            : error instanceof ConfigError || error instanceof NoteError || error instanceof UsageError
            ? 400
            : /^No (entry|source|thread) \d+/.test(error instanceof Error ? error.message : '')
              ? 404
              : 500;
      const message = error instanceof Error ? error.message : String(error);
      if (status === 500) process.stderr.write(`skeinwise serve: ${error instanceof Error ? (error.stack ?? message) : message}\n`);
      // The page gets no paths outside the record folder (M2, L10); the terminal keeps the whole message.
      // A terminal-only setting also names the command, so the page can offer to copy it (SETTINGS-1).
      const extra = error instanceof CliOnly ? { command: error.command } : {};
      if (!res.headersSent) send(raw, res, status, { error: publicMessage(message, home), ...extra });
      else res.end();
    }
  };

  return (raw, res) => {
    handle(raw, res).catch((error: unknown) => {
      // Nothing a request does may stop the server: the last word is a bare 500.
      process.stderr.write(`skeinwise serve: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' }).end('Internal error');
      else res.destroy();
    });
  };
}

const OUTSIDE_SCAN = 'Skeinwise brings in only what it found for you. To add something else, upload it.';
const FROM_PAGE = "Only the Skeinwise page can use this browser's key";

/** Absolute paths in a message: POSIX ones and Windows drive paths, each starting a word or a quoted part. */
const ABSOLUTE_PATH = /(?<=^|[\s'"`(=])(?:\/|[A-Za-z]:\\)[^\s'"`),;]*/g;

/**
 * A message as the page may see it: any absolute path outside the record folder becomes its last part, so an error
 * can't tell a token holder what exists elsewhere on this computer.
 */
export function publicMessage(message: string, home: string): string {
  const root = resolve(home);
  return message.replace(ABSOLUTE_PATH, (path) => {
    const clean = path.replace(/[.:]+$/, '');
    const rest = path.slice(clean.length);
    if (clean === root || clean.startsWith(root + sep)) return path;
    const name = clean.split(/[\\/]/).filter(Boolean).at(-1);
    return `${name ? `…/${name}` : '…'}${rest}`;
  });
}

/**
 * What an import did, per source. `proposed` and `pendingId` come only when the batch went to pending (an export from
 * another account than its source's): then nothing was imported, and the changes wait for a yes.
 */
interface Imported {
  source: string;
  kind: string;
  added: number;
  versioned: number;
  unchanged: number;
  threads: number;
  proposed?: number;
  pendingId?: number | null;
}

/**
 * Reads a path through part A's reader in a worker thread (S4, H3's server half): a link, a FIFO or a zip bomb is
 * refused before anything is inflated, and a large export never blocks the event loop, so the page keeps its answers.
 */
async function importPath(store: Store, path: string, owner: unknown): Promise<Imported[]> {
  const who = typeof owner === 'string' && owner.trim() && owner.trim().toLowerCase() !== 'you' ? owner.trim().slice(0, 100) : undefined;
  let batches;
  try {
    batches = await readImportsInWorker(path, { owner: who });
  } catch (error) {
    throw new HttpError(422, error instanceof Error ? error.message : String(error));
  }
  return batches.map((batch) => {
    const r = store.ingest(batch);
    const done: Imported = { source: batch.source.label, kind: batch.source.kind, added: r.added, versioned: r.versioned, unchanged: r.unchanged, threads: r.threads };
    if (r.proposed !== undefined) Object.assign(done, { proposed: r.proposed, pendingId: r.pendingId ?? null });
    return done;
  });
}
