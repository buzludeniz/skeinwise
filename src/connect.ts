// `skeinwise connect <agent>`: gives an AI agent your record as its memory in one step (LS-12). It allows the agent
// with a new token (read scope unless --write), then prints the exact command or config that starts `skeinwise mcp`
// for that agent. With --yes, or a yes to its question, it writes that config itself: Claude Code's through Claude
// Code's own `claude mcp add`, the others by editing their config file, each time keeping a copy of the file as it was.
// A config file it can't edit safely (JSON that doesn't parse, a Codex entry in a shape it doesn't know, a link to
// another file) is refused before the agent's token changes. The new token reaches agents.json only once the config
// holds it: a write that fails puts the config back as it was and leaves the agent's old token working.
//
// Every path comes from the environment the command was given (HOME, APPDATA, CODEX_HOME, CLAUDE_CONFIG_DIR), never
// from the process's own, so a test's throwaway HOME is all it ever reads or writes.
//
// `connect --yes` and the app's Connect button run the same connectAgent, so the two can't drift apart. Its answer
// never holds the token: only the command line prints that, from inside the call, before anything is written.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Io } from './cli.ts';
import { UsageError } from './errors.ts';
import { type Allowed, newGrant, readAccess, saveGrant, type Scope, TOKEN_ENV } from './mcp/access.ts';
import { onPath } from './model-commands.ts';
import { safeLine } from './safe-text.ts';
import { replaceOwnerOnly } from './server/token.ts';

/** What the setup commands get: the CLI's context without an open record, which `setup` opens itself. */
export interface SetupCtx {
  io: Io;
  /** The record folder. */
  home: string;
  values: { json?: boolean; yes?: boolean; write?: boolean };
  /** The words after the command. */
  args: string[];
  json: (value: unknown) => void;
}

export type ClientKey = 'claude-code' | 'codex' | 'cursor' | 'claude-desktop';

export interface AgentClient {
  key: ClientKey;
  label: string;
  /** The file that holds its MCP servers. */
  configFile: (env: NodeJS.ProcessEnv, platform?: NodeJS.Platform) => string;
}

export function userHome(env: NodeJS.ProcessEnv): string {
  return env.HOME || env.USERPROFILE || homedir();
}

export const AGENT_CLIENTS: readonly AgentClient[] = [
  {
    key: 'claude-code',
    label: 'Claude Code',
    configFile: (env) => (env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, '.claude.json') : join(userHome(env), '.claude.json')),
  },
  { key: 'codex', label: 'Codex', configFile: (env) => join(env.CODEX_HOME || join(userHome(env), '.codex'), 'config.toml') },
  { key: 'cursor', label: 'Cursor', configFile: (env) => join(userHome(env), '.cursor', 'mcp.json') },
  {
    key: 'claude-desktop',
    label: 'Claude desktop',
    configFile: (env, platform = process.platform) => {
      if (platform === 'darwin') return join(userHome(env), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
      if (platform === 'win32') return join(env.APPDATA || join(userHome(env), 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json');
      return join(env.XDG_CONFIG_HOME || join(userHome(env), '.config'), 'Claude', 'claude_desktop_config.json');
    },
  },
];

export const SERVER_NAME = 'skeinwise';

export function findClient(key: string | undefined): AgentClient {
  const client = AGENT_CLIENTS.find((c) => c.key === key?.toLowerCase());
  if (!client) {
    throw new UsageError(`Name the agent to connect: ${AGENT_CLIENTS.map((c) => `skeinwise connect ${c.key}`).join(', ')}.`);
  }
  return client;
}

/** The longest name agents.json takes (checkAgentName). */
const NAME_MAX = 64;

/**
 * The name a connect allows the agent under in agents.json. Each Claude Code account gets its own, so connecting a
 * second account gives it a token of its own instead of replacing the first account's: `claude-code` is the default
 * account (no CLAUDE_CONFIG_DIR, or ~/.claude), as it always has been, and any other config folder adds a word from
 * that folder's name: ~/.claude-2 is `claude-code-2`, ~/.claude-work `claude-code-work`. A folder whose name gives no
 * such word (a .claude folder somewhere else) gets eight letters of its path's hash, which stay the same run to run.
 */
export function agentName(client: AgentClient, env: NodeJS.ProcessEnv): string {
  if (client.key !== 'claude-code' || !env.CLAUDE_CONFIG_DIR) return client.key;
  const dir = resolve(env.CLAUDE_CONFIG_DIR);
  if (dir === resolve(userHome(env), '.claude')) return client.key;
  const word = basename(dir)
    .replace(/^\.+/, '')
    .replace(/^claude(?:[-_.]|$)/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9._@+-]+/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '');
  const tail = word || createHash('sha256').update(dir).digest('hex').slice(0, 8);
  return `${client.key}-${tail}`.slice(0, NAME_MAX).replace(/[-._]+$/, '');
}

/** How this computer starts `skeinwise mcp`. */
export interface Launch {
  command: string;
  args: string[];
}

/** Where the running CLI came from, which decides how an agent should start it. Tests give their own. */
export interface ConnectDeps {
  /** The CLI file this process runs. */
  script: string;
  /** The node that runs it. */
  node: string;
  /** The platform the config paths and commands are for (tests set it). */
  platform?: NodeJS.Platform;
}

const defaultDeps = (): ConnectDeps => ({ script: process.argv[1] ?? '', node: process.execPath });

/**
 * The command an agent runs to start the memory server: `npx -y skeinwise@1 mcp` when this CLI came from npx (its
 * cache may be cleared), the `skeinwise` on PATH by its full path (apps started from the Dock don't see the shell's
 * PATH), or else this very node and CLI file.
 */
export function launchCommand(env: NodeJS.ProcessEnv, deps: ConnectDeps): Launch {
  const script = deps.script ? resolve(deps.script) : '';
  const platform = deps.platform ?? process.platform;
  if (script.includes(`${sep}_npx${sep}`)) {
    return { command: onPath(platform === 'win32' ? 'npx.cmd' : 'npx', env.PATH) ?? 'npx', args: ['-y', 'skeinwise@1', 'mcp'] };
  }
  const onPathFile = onPath(platform === 'win32' ? 'skeinwise.cmd' : 'skeinwise', env.PATH);
  if (onPathFile) return { command: onPathFile, args: ['mcp'] };
  if (!script) throw new UsageError("Skeinwise can't tell how it was started, so it can't write a command that starts it. See docs/mcp.md.");
  return { command: deps.node, args: [script, 'mcp'] };
}

/** One word for a POSIX shell, quoted only when it has to be. */
export function shellWord(word: string): string {
  return /^[A-Za-z0-9._@%+=:,/-]+$/.test(word) ? word : `'${word.replace(/'/g, "'\\''")}'`;
}

/**
 * One word for PowerShell, Windows' own shell, quoted only when it has to be. Double quotes when nothing inside is
 * special to PowerShell or to cmd.exe, so a path with spaces reads the same in both; otherwise PowerShell's single
 * quotes, which take everything as it is, with each quote mark doubled (PowerShell counts the curly ones as quotes
 * too). `--` is quoted as well: bare, PowerShell takes it as the end of its own parameters and drops it before a
 * script such as npm's claude.ps1 sees it. A quoted first word would need `&` before it in PowerShell; the commands
 * printed with this start with `claude` or `skeinwise`, which are never quoted.
 */
export function windowsWord(word: string): string {
  if (word === '--') return '"--"';
  if (/^[A-Za-z0-9._+=:\\/-]+$/.test(word)) return word;
  if (!/["$`%\u201c\u201d\u201e]/.test(word)) return `"${word}"`;
  return `'${word.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`;
}

/** One word of a command printed for the person to paste: PowerShell's form on Windows, a POSIX shell's elsewhere. */
export function commandWord(word: string, platform: NodeJS.Platform): string {
  return platform === 'win32' ? windowsWord(word) : shellWord(word);
}

/**
 * The variables the server needs: the token, and the record folder when it isn't the default. On Windows, SystemRoot
 * too: an agent may start the server with only the variables its config names, and Windows child processes and
 * networking fail without it.
 */
function serverEnv(env: NodeJS.ProcessEnv, token: string, platform: NodeJS.Platform): Record<string, string> {
  const out: Record<string, string> = { [TOKEN_ENV]: token };
  if (env.SKEINWISE_HOME) out.SKEINWISE_HOME = resolve(env.SKEINWISE_HOME);
  const root = env.SystemRoot ?? env.SYSTEMROOT;
  if (platform === 'win32' && root) out.SystemRoot = root;
  return out;
}

/** The arguments to `claude` that add the server for this user, in every project. */
export function claudeAddArgs(launch: Launch, env: Record<string, string>): string[] {
  return ['mcp', 'add', '--scope', 'user', SERVER_NAME, ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), '--', launch.command, ...launch.args];
}

function tomlString(s: string): string {
  return JSON.stringify(s).replace(/\x7f/g, '\\u007F');
}

export function codexBlock(launch: Launch, env: Record<string, string>): string {
  const vars = Object.entries(env).map(([k, v]) => `${k} = ${tomlString(v)}`);
  return [
    `[mcp_servers.${SERVER_NAME}]`,
    '# Added by skeinwise connect: your record as this agent\'s memory. The token works like a password.',
    `command = ${tomlString(launch.command)}`,
    `args = [${launch.args.map(tomlString).join(', ')}]`,
    `env = { ${vars.join(', ')} }`,
    '',
  ].join('\n');
}

export function jsonEntry(launch: Launch, env: Record<string, string>): Record<string, unknown> {
  return { command: launch.command, args: launch.args, env };
}

// Editing the config files

const OUR_TABLE = /^\s*\[\s*mcp_servers\s*\.\s*(?:skeinwise|"skeinwise")\s*(?:\.[^\]]*)?\]\s*(?:#.*)?$/;
const ANY_TABLE = /^\s*\[/;

/** The Codex config with any skeinwise table taken out, or a reason it can't be edited safely. */
export function withoutCodexEntry(text: string): { text: string } | { refused: string } {
  const lines = text.split('\n');
  const kept: string[] = [];
  let inOurs = false;
  for (const line of lines) {
    if (OUR_TABLE.test(line)) inOurs = true;
    else if (ANY_TABLE.test(line)) inOurs = false;
    if (!inOurs) kept.push(line);
  }
  const rest = kept.join('\n');
  if (/^\s*mcp_servers\s*=/m.test(rest) || /^\s*(?:mcp_servers\s*\.\s*)?"?skeinwise"?\s*[.=]/m.test(rest)) {
    return { refused: 'it sets up a skeinwise server in a form Skeinwise doesn\'t edit. Take that part out by hand, then run this again' };
  }
  return { text: rest };
}

type Plan = { kind: 'claude'; file: string; claude: string } | { kind: 'json'; file: string; data: Record<string, unknown> } | { kind: 'toml'; file: string; text: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Reads the agent's config file and checks Skeinwise can edit it; throws a UsageError naming the file if not. `found` is
 * a claude command the caller found off PATH (the app, started from the Dock, has a short PATH).
 */
function planWrite(client: AgentClient, env: NodeJS.ProcessEnv, platform: NodeJS.Platform, found?: string): Plan {
  const file = client.configFile(env, platform);
  if (client.key === 'claude-code') {
    // claude is a .cmd on Windows, and Node won't start one without a shell, whose quoting rules differ: print it there.
    if (platform === 'win32') {
      throw new UsageError("On Windows, Skeinwise doesn't run claude mcp add for you. Run the command skeinwise connect claude-code prints, in a terminal where claude works.");
    }
    const claude = found ?? onPath('claude', env.PATH);
    if (!claude) throw new UsageError(
        "Claude Code's claude command isn't on your PATH here, so Skeinwise can't run claude mcp add for you. Run it where claude works: skeinwise connect claude-code prints it.",
      );
    return { kind: 'claude', file, claude };
  }
  const refuse = (why: string) => new UsageError(`Skeinwise won't edit ${file}: ${why}. Nothing was changed.`);
  // The new file is renamed into place, which would put a plain file where the link was.
  if (isLink(file)) throw refuse('it is a link to another file. Edit that file yourself, or put a plain file in its place, then run this again');
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (client.key === 'codex') {
    const edited = withoutCodexEntry(text);
    if ('refused' in edited) throw refuse(edited.refused);
    return { kind: 'toml', file, text: edited.text };
  }
  if (!text.trim()) return { kind: 'json', file, data: {} };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    // Not the parser's own message: it quotes the file, which may hold other tokens.
    throw refuse("it isn't valid JSON. Fix it or move it away, then run this again");
  }
  if (!isObject(data) || (data.mcpServers !== undefined && !isObject(data.mcpServers))) {
    throw refuse('it isn\'t shaped like an MCP config ({"mcpServers": {...}})');
  }
  return { kind: 'json', file, data };
}

function stamp(now: string): string {
  return now.replace(/\.\d+Z$/, 'Z').replace(/[-:]/g, '');
}

/**
 * Copies the file as it is now beside itself (owner-only: it may hold other tokens) and returns the copy's path. The copy
 * is always a new file: an earlier backup from the same second gets a -2, -3… after it, and a link left at the path is
 * never written through.
 */
function backup(file: string, now: string): string | null {
  if (!existsSync(file)) return null;
  const text = readFileSync(file);
  for (let n = 1; ; n++) {
    const copy = `${file}.skeinwise-backup-${stamp(now)}${n > 1 ? `-${n}` : ''}`;
    try {
      // Written owner-only from the start, never copied at the original's mode first. 'wx' refuses any existing path,
      // a link included, even one to nowhere.
      writeFileSync(copy, text, { mode: 0o600, flag: 'wx' });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw err;
    }
    chmodSync(copy, 0o600);
    return copy;
  }
}

function isLink(file: string): boolean {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}

/**
 * Writes the agent's config owner-only (it holds the token) as a new file renamed over the old one: never written
 * through, and never half written. A link at its name is refused, as planWrite refuses it, in case one came since.
 */
function writeOwnerOnly(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  if (isLink(file)) throw new UsageError(`${file} became a link to another file while Skeinwise was connecting, so it wasn't written.`);
  replaceOwnerOnly(file, text);
}

/** How long claude gets for each of `mcp remove` and `mcp add`. */
const CLAUDE_MS = 60_000;

/**
 * Runs claude without holding up anything else (the app's server answers other requests meanwhile), and never for
 * longer than CLAUDE_MS. What went wrong is told without the arguments, which hold the token.
 */
function runOnce(env: NodeJS.ProcessEnv, claude: string, args: string[]): Promise<{ ok: boolean; why: string | null; said: string }> {
  return new Promise((done) => {
    execFile(claude, args, { env, encoding: 'utf8', timeout: CLAUDE_MS, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      const said = safeLine(`${stderr ?? ''} ${stdout ?? ''}`.trim()).slice(0, 500);
      if (!error) return done({ ok: true, why: null, said });
      const e = error as { killed?: boolean; code?: unknown };
      done({ ok: false, why: e.killed ? `it ran longer than ${CLAUDE_MS / 1000} seconds` : typeof e.code === 'string' ? e.code : null, said });
    });
  });
}

// Reached only through a 'claude' plan, which planWrite never makes on Windows: claude is a .cmd there. It runs with
// the connect's own environment, so CLAUDE_CONFIG_DIR picks the account it adds to.
async function runClaude(env: NodeJS.ProcessEnv, claude: string, args: string[]): Promise<void> {
  // An entry left from an earlier connect holds a token that stops working now, so it goes first. It fails when there
  // is none, which is fine.
  await runOnce(env, claude, ['mcp', 'remove', '--scope', 'user', SERVER_NAME]);
  const added = await runOnce(env, claude, args);
  if (!added.ok) throw new Error(`claude mcp add failed${added.why ? ` (${added.why})` : ''}${added.said ? `: ${added.said}` : ''}`);
}

/** The JSON or TOML config with the Skeinwise entry in it. */
function configText(plan: Exclude<Plan, { kind: 'claude' }>, launch: Launch, env: Record<string, string>): string {
  if (plan.kind === 'toml') {
    const base = plan.text.replace(/\s*$/, '');
    return `${base ? `${base}\n\n` : ''}${codexBlock(launch, env)}`;
  }
  const servers = isObject(plan.data.mcpServers) ? plan.data.mcpServers : {};
  return `${JSON.stringify({ ...plan.data, mcpServers: { ...servers, [SERVER_NAME]: jsonEntry(launch, env) } }, null, 2)}\n`;
}

/** Puts an agent's config back as it was before a connect that failed: the copy kept beside it, or no file if there was none. */
function putBack(file: string, saved: string | null): void {
  if (saved) replaceOwnerOnly(file, readFileSync(saved));
  else if (existsSync(file)) unlinkSync(file);
}

/**
 * After a failed `claude mcp add`, puts back the Skeinwise entry in Claude Code's config as the copy had it, and leaves
 * the rest of the file as it is now: Claude Code writes that file itself, often, and the whole copy would undo whatever
 * it wrote while claude ran. The file is replaced where a link points, so a link stays a link. When either file isn't a
 * JSON object, the whole copy goes back.
 */
function putBackClaudeEntry(file: string, saved: string | null): void {
  const read = (f: string): Record<string, unknown> | null => {
    try {
      const data: unknown = JSON.parse(readFileSync(f, 'utf8'));
      return isObject(data) ? data : null;
    } catch {
      return null;
    }
  };
  const now = existsSync(file) ? read(file) : null;
  const before = saved ? read(saved) : {};
  if (!now || !before) return putBack(file, saved);
  const servers = isObject(now.mcpServers) ? { ...now.mcpServers } : {};
  const old = isObject(before.mcpServers) ? before.mcpServers[SERVER_NAME] : undefined;
  if (old === undefined) delete servers[SERVER_NAME];
  else servers[SERVER_NAME] = old;
  const merged = isObject(now.mcpServers) || Object.keys(servers).length > 0 ? { ...now, mcpServers: servers } : now;
  const target = realpathSync(file);
  // Nothing else changed meanwhile: the copy's own bytes.
  if (saved && isDeepStrictEqual(merged, before)) replaceOwnerOnly(target, readFileSync(saved));
  else replaceOwnerOnly(target, `${JSON.stringify(merged, null, 2)}\n`);
}

export interface Connected {
  agent: string;
  scope: Scope;
  token: string;
  replaced: boolean;
  /** The agent's config file. */
  config: string;
  /** What to run (Claude Code) or put in the file (the others). */
  setup: string;
  written: boolean;
  backup: string | null;
}

/** One connect: which agent, for which record, from which environment. */
export interface ConnectOptions {
  /** The record folder. */
  home: string;
  /** One of AGENT_CLIENTS' keys. */
  client: string;
  /** Where the agent's config, the commands and the account (CLAUDE_CONFIG_DIR) come from; `claude` runs with it. */
  env: NodeJS.ProcessEnv;
  /** Allow the agent to write (notes, tags), not only read. */
  write: boolean;
  now: string;
  deps?: ConnectDeps;
  /** Claude Code's claude command when the caller found it off PATH; otherwise PATH is searched. */
  claude?: string;
}

/** What connectAgent did, without the token or the setup that holds it. */
export interface ConnectResult {
  client: ClientKey;
  label: string;
  agent: string;
  scope: Scope;
  /** The agent was allowed before, and its earlier token stopped working. */
  replaced: boolean;
  config: string;
  written: true;
  /** Where the config file as it was is kept, or null when there was no file. */
  backup: string | null;
}

/** A connect checked but not yet allowed: nothing has changed. */
interface Checked {
  client: AgentClient;
  launch: Launch;
  plan: Plan | null;
  /** Why the config can't be written, when the caller let that pass (it only prints the setup). */
  unwritable: string | null;
  /** The name it allows the agent under. */
  agent: string;
  file: string;
  platform: NodeJS.Platform;
}

/** A connect up to the moment before writing: the agent's new token is made and in `setup`, but not saved yet. */
interface Prepared extends Checked {
  allowed: Allowed;
  serverEnv: Record<string, string>;
  setup: string;
}

/** Everything a connect checks before the token changes. With `mustWrite`, a config it can't write stops it here. */
function check(options: ConnectOptions, mustWrite: boolean): Checked {
  const client = findClient(options.client);
  const deps = options.deps ?? defaultDeps();
  const platform = deps.platform ?? process.platform;
  const launch = launchCommand(options.env, deps);
  let plan: Plan | null = null;
  let unwritable: string | null = null;
  try {
    plan = planWrite(client, options.env, platform, options.claude);
  } catch (err) {
    if (mustWrite || !(err instanceof UsageError)) throw err;
    unwritable = err.message;
  }
  return { client, launch, plan, unwritable, agent: agentName(client, options.env), file: client.configFile(options.env, platform), platform };
}

/** Makes the agent a new token and builds the setup that carries it. Nothing is saved: agents.json is as it was. */
function prepare(options: ConnectOptions, c: Checked): Prepared {
  const allowed = newGrant(options.home, c.agent, options.write ? 'write' : 'read');
  const env = serverEnv(options.env, allowed.token, c.platform);
  const setup =
    c.client.key === 'claude-code'
      ? `claude ${claudeAddArgs(c.launch, env).map((w) => commandWord(w, c.platform)).join(' ')}`
      : c.client.key === 'codex'
        ? codexBlock(c.launch, env)
        : `${JSON.stringify({ mcpServers: { [SERVER_NAME]: jsonEntry(c.launch, env) } }, null, 2)}\n`;
  return { ...c, allowed, serverEnv: env, setup };
}

/** Saves the new token in agents.json: from now it works, and any token the agent had doesn't. */
function save(options: ConnectOptions, p: Prepared): void {
  mkdirSync(options.home, { recursive: true, mode: 0o700 });
  saveGrant(options.home, p.allowed, options.now);
}

/**
 * Writes the agent's config with the new token, keeping a copy of the file as it was, then saves the token in
 * agents.json. Either both happen or neither: when the config can't be written, or the token can't be saved after
 * it, the config is put back from that copy (or taken away, if there was no file; for Claude Code, only the Skeinwise
 * entry goes back, see putBackClaudeEntry), agents.json is as it was, and the error says so. Answers with the copy's
 * path.
 */
async function writeThenSave(options: ConnectOptions, p: Prepared): Promise<string | null> {
  const plan = p.plan!;
  const saved = backup(plan.file, options.now);
  let touched = false;
  try {
    if (plan.kind === 'claude') {
      // claude mcp remove changes the file even when the add after it fails.
      touched = true;
      await runClaude(options.env, plan.claude, claudeAddArgs(p.launch, p.serverEnv));
    } else {
      writeOwnerOnly(plan.file, configText(plan, p.launch, p.serverEnv));
      touched = true;
    }
    save(options, p);
  } catch (err) {
    let back = true;
    if (touched) {
      try {
        if (plan.kind === 'claude') putBackClaudeEntry(plan.file, saved);
        else putBack(plan.file, saved);
      } catch {
        back = false;
      }
    }
    if (err instanceof Error) {
      const { name, replaced } = p.allowed;
      if (!/[.!?]$/.test(err.message)) err.message += '.';
      err.message += back
        ? ` ${plan.kind === 'claude' ? `The Skeinwise entry in ${plan.file}` : plan.file} is as it was, and ${replaced ? `the token ${name} has still works` : `${name} isn't allowed`}.`
        : ` ${plan.file} couldn't be put back as it was${saved ? `: copy ${saved} over it` : ''}, and the token in it doesn't work.`;
    }
    throw err;
  }
  return saved;
}

function connected(p: Prepared): Connected {
  const { name, scope, token, replaced } = p.allowed;
  return { agent: name, scope, token, replaced, config: p.file, setup: p.setup, written: false, backup: null };
}

/** Whether agents.json already allows this name (ignoring case, as allowAgent does): a connect replaces its token. */
function allowedAlready(home: string, agent: string): boolean {
  return Object.keys(readAccess(home).agents).some((k) => k.toLowerCase() === agent.toLowerCase());
}

/**
 * What `skeinwise connect <agent> --yes [--write]` does: writes the config that starts `skeinwise mcp` with a new token,
 * keeping a copy of the file as it was, then allows the agent with that token (writeThenSave). A config it can't edit
 * safely is refused before anything changes. `shown` sees the token and the setup once both are done, for the command
 * line to print; the answer never holds either.
 */
export async function connectAgent(options: ConnectOptions, shown?: (connected: Connected) => void): Promise<ConnectResult> {
  const p = prepare(options, check(options, true));
  const saved = await writeThenSave(options, p);
  shown?.({ ...connected(p), written: true, backup: saved });
  const { name, scope, replaced } = p.allowed;
  return { client: p.client.key, label: p.client.label, agent: name, scope, replaced, config: p.file, written: true, backup: saved };
}

/**
 * `skeinwise connect <agent> [--write] [--yes] [--json]`. At a terminal it asks before anything changes, even when it
 * can only print the setup (a config it can't write, no claude): a no keeps the agent's working token. Only when
 * nobody can be asked (--json, no terminal) does it make the token to print without asking, and it says first, on
 * stderr with --json, when that replaces the one the agent has.
 */
export async function connect(ctx: SetupCtx, deps: ConnectDeps = defaultDeps()): Promise<number> {
  const { io } = ctx;
  const options: ConnectOptions = {
    home: ctx.home,
    client: findClient(ctx.args.length === 1 ? ctx.args[0] : undefined).key,
    env: io.env,
    write: Boolean(ctx.values.write),
    now: (io.now ?? (() => new Date().toISOString()))(),
    deps,
  };
  const say = (t: string) => {
    if (!ctx.values.json) io.out(t);
  };
  const intro = (result: Connected, client: AgentClient) => {
    const can = result.scope === 'write' ? 'read and write' : 'read';
    say(`Allowed ${result.agent} to ${can} your record${result.replaced ? '; the token it had before stops working now' : ''}.\n\n`);
    if (client.key === 'claude-code') say(`Add Skeinwise to Claude Code with:\n\n  ${result.setup}\n\n`);
    else say(`Add this to ${result.config}${client.key === 'claude-desktop' ? ', then restart Claude' : ''}:\n\n${result.setup}\n`);
    say(`The token in it (${TOKEN_ENV}) works like a password: don't commit it or paste it anywhere else.\n`);
  };
  const written = (result: Connected, client: AgentClient) => {
    say(client.key === 'claude-code' ? '\nAdded to Claude Code.' : `\nWrote ${result.config}.`);
    say(result.backup ? ` The file as it was is kept at ${result.backup}.\n` : '\n');
    say(`Start a new ${client.label} session${client.key === 'claude-desktop' ? ' (restart Claude)' : ''} and ask it something about your notes.\n`);
  };
  const footer = (agent: string) => say(`What ${agent} asks for and gets: skeinwise mcp log. Take its token back: skeinwise mcp deny ${agent}\n`);
  /** The --yes path, which a yes to the question takes too. */
  const runAll = async (client: AgentClient): Promise<Connected> => {
    let shown: Connected | undefined;
    await connectAgent(options, (c) => {
      shown = c;
    });
    intro(shown!, client);
    written(shown!, client);
    return shown!;
  };
  const isYes = (answer: string) => /^y(es)?$/i.test(answer.trim());

  const checked = check(options, Boolean(ctx.values.yes));
  const { client } = checked;
  const had = allowedAlready(ctx.home, checked.agent);
  const can = options.write ? 'read and write' : 'read';
  const kept = () => `\nNothing was changed${had ? `: ${checked.agent} keeps the token it has` : ''}.\n`;
  let result: Connected;
  /** Someone at a terminal said yes to a new token that is only printed: the warning was in the question. */
  let agreed = false;
  if (ctx.values.yes) {
    result = await runAll(client);
  } else {
    if (!ctx.values.json && io.ask) {
      // Nothing changes before the answer: the token is made only on a yes.
      if (checked.plan) {
        const does = client.key === 'claude-code' ? `runs claude mcp add for Claude Code` : `writes it to ${checked.file}`;
        say(`Skeinwise can connect ${checked.agent} for you: it makes a new token that lets it ${can} your record and ${does}.\n`);
        if (had) say(`The token ${checked.agent} has now stops working when it does.\n`);
        const question = client.key === 'claude-code' ? 'Run it now?' : `Write it to ${checked.file}? A copy of the file as it is now is kept beside it.`;
        const answer = await io.ask(`${question} (y/N) `);
        if (answer !== null && isYes(answer)) {
          result = await runAll(client);
          footer(result.agent);
          return 0;
        }
        if (answer !== null) {
          say(kept());
          say(`skeinwise connect ${client.key} --yes${options.write ? ' --write' : ''} does it without asking; --json prints the setup to paste yourself, with a new token.\n`);
          return 0;
        }
      } else {
        // It can't write the config (or run claude) here, so all it can do is print the setup with a new token.
        say(`${checked.unwritable}\n\n`);
        say(`Skeinwise can print the setup for you to ${client.key === 'claude-code' ? 'run where claude works' : 'put in yourself'}, with a new token that lets ${checked.agent} ${can} your record.\n`);
        if (had) say(`The token ${checked.agent} has now stops working when it does.\n`);
        const answer = await io.ask('Make the new token and print the setup? (y/N) ');
        if (answer !== null && !isYes(answer)) {
          say(kept());
          return 0;
        }
        agreed = answer !== null;
      }
      // Nobody can answer (no terminal): print the setup instead, as below.
    }
    // Printing the setup needs a token, so this path allows the agent; it says so first when that replaces one.
    if (had && !agreed) {
      const warning = `This replaces the token ${checked.agent} has: the one in its config stops working now. Put the new one in its place.\n`;
      if (ctx.values.json) io.err(warning);
      else say(`${warning}\n`);
    }
    const p = prepare(options, checked);
    save(options, p);
    result = connected(p);
    intro(result, client);
    if (p.unwritable && !agreed) say(`\n${p.unwritable}\n`);
    else if (!p.unwritable) say(`\nOr let Skeinwise ${client.key === 'claude-code' ? 'run it' : 'write it'} for you: skeinwise connect ${client.key} --yes${ctx.values.write ? ' --write' : ''}\n`);
  }
  footer(result.agent);
  if (ctx.values.json) ctx.json(result);
  return 0;
}
