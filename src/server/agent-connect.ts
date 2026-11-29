// The Connect buttons in the app's Settings (AI agents): one row per agent, and one per Claude Code account, saying
// whether the agent is on this computer, whether its config starts Skeinwise and whether the token there still works;
// and the connect itself, which is connectAgent, the same one `skeinwise connect <agent> --yes` runs.
//
// The page never gets a token or a token's hash: the rows say live, dead or missing, worked out here. Paths go to the
// page in ~/ form, which says where to look without spelling out the user's name.
//
// Every path comes from the environment the server was given (HOME, CODEX_HOME, …), so tests use a throwaway HOME.

import { existsSync, readdirSync, statSync } from 'node:fs';
import { delimiter, dirname, join, resolve, sep } from 'node:path';
import {
  AGENT_CLIENTS,
  type AgentClient,
  agentName,
  type ClientKey,
  type ConnectDeps,
  type ConnectResult,
  connectAgent,
  findClient,
  userHome,
} from '../connect.ts';
import { readEntry } from '../doctor.ts';
import { UsageError } from '../errors.ts';
import { agentOfToken, readAccess, type Scope, TOKEN_ENV } from '../mcp/access.ts';
import { onPath } from '../model-commands.ts';

/**
 * What the token in an agent's config does for this record: live (agents.json knows it), dead (taken back or replaced
 * by a later connect), missing (no Skeinwise entry, or one without a token), or elsewhere (the entry serves another
 * record, so this one can't judge its token).
 */
export type TokenState = 'live' | 'dead' | 'missing' | 'elsewhere';

export interface ConnectRow {
  client: ClientKey;
  label: string;
  /** A Claude Code account other than the default: its folder's name in the home folder, such as ".claude-2". */
  account: string | null;
  /** Claude Code's account folder, ~/ form; null for the other agents. */
  accountDir: string | null;
  /** The file that holds the agent's MCP servers, ~/ form. */
  config: string;
  /** The agent's own folder is on this computer. */
  found: boolean;
  /** The config has a Skeinwise entry. */
  configured: boolean;
  /** Why the config can't be read, when it can't. */
  problem: string | null;
  tokenState: TokenState;
  /** A live token under another agent's name: a second Claude Code account set up before each had its own. */
  liveAs: string | null;
  /** The name a connect allows it under. */
  agent: string;
  /** What agents.json allows that name, if anything. */
  allowed: { scope: Scope; since: string } | null;
}

/** What a connect from the page did, paths in ~/ form, and the row as it is now. */
export interface PageConnected extends ConnectResult {
  account: string | null;
  row: ConnectRow;
}

/** The server's ways to start things: tests give their own. */
export interface PanelDeps extends Partial<ConnectDeps> {
  /** Folders to look in for claude after PATH; the installers' usual places when not given. */
  claudeDirs?: string[];
}

/** A connect the page asked for an agent the rows say isn't on this computer: answered 409, and nothing is written. */
export class NotOnThisComputer extends Error {}

/** A Claude Code account folder: .claude-<something> directly in the home folder. */
const ACCOUNT = /^\.claude-[^/\\]+$/;

/** A path under the home folder as ~/…, for the page. Anything else stays as it is. */
export function tilde(text: string, env: NodeJS.ProcessEnv): string {
  const home = resolve(userHome(env));
  if (home === sep) return text;
  return text.split(home + sep).join(`~${sep}`);
}

/** The usual places Claude Code's installers put claude: an app started from the Dock has none of them on PATH. */
function claudeDirs(env: NodeJS.ProcessEnv, deps: PanelDeps): string[] {
  const home = userHome(env);
  return deps.claudeDirs ?? [join(home, '.local', 'bin'), join(home, '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin'];
}

/** The account folders in the home folder that hold a Claude Code config, by name. */
function claudeAccounts(env: NodeJS.ProcessEnv): string[] {
  const home = userHome(env);
  let names: string[];
  try {
    names = readdirSync(home);
  } catch {
    return [];
  }
  return names
    .filter((name) => ACCOUNT.test(name) && isDir(join(home, name)) && existsSync(join(home, name, '.claude.json')))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The environment one row's connect runs with. Claude Code's default account is the one without CLAUDE_CONFIG_DIR, so
 * a server started from another account's shell still connects the default one there. SKEINWISE_HOME is this server's
 * record, so the agent's entry serves the record this page shows.
 */
function rowEnv(base: NodeJS.ProcessEnv, home: string, client: AgentClient, account: string | null): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, SKEINWISE_HOME: resolve(home) };
  if (client.key === 'claude-code') {
    delete env.CLAUDE_CONFIG_DIR;
    if (account) env.CLAUDE_CONFIG_DIR = join(userHome(base), account);
  }
  return env;
}

function row(home: string, base: NodeJS.ProcessEnv, client: AgentClient, account: string | null): ConnectRow {
  const env = rowEnv(base, home, client, account);
  const file = client.configFile(env);
  const userDir = userHome(env);
  const accountDir = client.key === 'claude-code' ? join(userDir, account ?? '.claude') : null;
  const found =
    client.key === 'claude-code'
      ? existsSync(accountDir!) || existsSync(file)
      : client.key === 'cursor'
        ? existsSync(join(userDir, '.cursor'))
        : existsSync(dirname(file));
  const agent = agentName(client, env);
  const access = readAccess(home);
  const known = Object.keys(access.agents).find((k) => k.toLowerCase() === agent.toLowerCase());
  const grant = known ? access.agents[known]! : null;
  const out: ConnectRow = {
    client: client.key,
    label: client.label,
    account,
    accountDir: accountDir && tilde(accountDir, env),
    config: tilde(file, env),
    found,
    configured: false,
    problem: null,
    tokenState: 'missing',
    liveAs: null,
    agent: known ?? agent,
    allowed: grant ? { scope: grant.scope, since: grant.since } : null,
  };
  if (!existsSync(file)) return out;
  let entry: ReturnType<typeof readEntry>;
  try {
    entry = readEntry(client, file);
  } catch (err) {
    // The error's code (EACCES, EISDIR…), never its message, which can carry more than the page needs.
    const code = (err as NodeJS.ErrnoException).code;
    return { ...out, problem: `can't be read${typeof code === 'string' ? ` (${code})` : ''}` };
  }
  if (!entry) return out;
  if ('unreadable' in entry) return { ...out, problem: entry.unreadable };
  out.configured = true;
  // The entry serves the record its SKEINWISE_HOME names, or the default one without it.
  const serves = resolve(entry.env.SKEINWISE_HOME ?? join(userDir, '.skeinwise'));
  if (serves !== resolve(home)) return { ...out, tokenState: 'elsewhere' };
  const token = entry.env[TOKEN_ENV];
  if (!token) return out;
  const holder = agentOfToken(access, token);
  if (!holder) return { ...out, tokenState: 'dead' };
  return { ...out, tokenState: 'live', liveAs: holder.toLowerCase() === out.agent.toLowerCase() ? null : holder };
}

/** GET /api/agents/connect: every agent Skeinwise can connect, and each Claude Code account found. */
export function connectRows(home: string, env: NodeJS.ProcessEnv): ConnectRow[] {
  return AGENT_CLIENTS.flatMap((client) =>
    client.key === 'claude-code'
      ? [row(home, env, client, null), ...claudeAccounts(env).map((account) => row(home, env, client, account))]
      : [row(home, env, client, null)],
  );
}

/**
 * POST /api/agents/connect {client, account?, write?}: connects one row as `skeinwise connect <client> --yes [--write]`
 * would, with CLAUDE_CONFIG_DIR set for the account. The account must be one connectRows lists, so the page can't point
 * the connect at any other folder, and the agent must be one its row found on this computer, so the page can't make a
 * config, and a token, for an agent that isn't here.
 */
export async function connectFromPage(home: string, base: NodeJS.ProcessEnv, body: Record<string, unknown>, deps: PanelDeps = {}): Promise<PageConnected> {
  const client = findClient(typeof body.client === 'string' ? body.client : undefined);
  const account = body.account ?? null;
  if (account !== null) {
    if (client.key !== 'claude-code') throw new UsageError('Only Claude Code has accounts here.');
    if (typeof account !== 'string' || !claudeAccounts(base).includes(account)) {
      throw new UsageError(`No Claude Code account ${typeof account === 'string' ? `~/${account} ` : ''}holds a .claude.json here.`);
    }
  }
  if (body.write !== undefined && typeof body.write !== 'boolean') throw new UsageError('write is true or false.');
  if (!row(home, base, client, account).found) {
    throw new NotOnThisComputer(`${client.label} isn't on this computer, so there is nothing to connect. Install it, open it once, then try again.`);
  }
  const env = rowEnv(base, home, client, account);
  const claude = client.key === 'claude-code' ? (onPath('claude', [env.PATH ?? '', ...claudeDirs(env, deps)].join(delimiter)) ?? undefined) : undefined;
  const defaults: ConnectDeps = { script: process.argv[1] ?? '', node: process.execPath };
  let done: ConnectResult;
  try {
    done = await connectAgent({
      home,
      client: client.key,
      env,
      write: body.write === true,
      now: new Date().toISOString(),
      deps: { ...defaults, ...deps },
      claude,
    });
  } catch (err) {
    // The messages name the agent's files; the page gets them in ~/ form, like the rows.
    if (err instanceof UsageError) throw new UsageError(tilde(err.message, env));
    if (err instanceof Error) err.message = tilde(err.message, env);
    throw err;
  }
  return {
    ...done,
    config: tilde(done.config, env),
    backup: done.backup && tilde(done.backup, env),
    account,
    row: row(home, base, client, account),
  };
}
