// `skeinwise open`: opens the running app, so nobody has to find its address in the terminal `skeinwise serve` runs
// in. serve writes server.json (its port and pid, owner-only) beside the token file when it starts, and removes it when
// it stops. open checks the server on that port is this record's before it sends the token, then opens the page with a
// one-time code in place of the token (./open-codes.ts).

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { homeDir } from '../home.ts';
import { recordId } from './browsers.ts';
import { provesToken } from './open-codes.ts';
import { replaceOwnerOnly } from './token.ts';

interface Io {
  out: (text: string) => void;
  err: (text: string) => void;
  env: NodeJS.ProcessEnv;
}

/** What server.json says about the server running for a record. */
export interface ServerFile {
  port: number;
  pid: number;
}

const serverFile = (home: string) => join(home, 'server.json');

export function writeServerFile(home: string, port: number): void {
  replaceOwnerOnly(serverFile(home), `${JSON.stringify({ port, pid: process.pid } satisfies ServerFile)}\n`);
}

/** Removes server.json when it is this server's, so a second server for the same record keeps its own. */
export function removeServerFile(home: string, port: number): void {
  const now = readServerFile(home);
  if (now?.port !== port || now.pid !== process.pid) return;
  try {
    unlinkSync(serverFile(home));
  } catch {
    // Gone already.
  }
}

export function readServerFile(home: string): ServerFile | null {
  try {
    const data = JSON.parse(readFileSync(serverFile(home), 'utf8')) as Partial<ServerFile>;
    if (Number.isInteger(data.port) && Number.isInteger(data.pid)) return { port: data.port!, pid: data.pid! };
  } catch {
    // No file, or not one serve wrote: no server.
  }
  return null;
}

export function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
  child.on('error', () => undefined);
  child.unref();
}

export interface OpenDeps {
  open: (url: string) => void;
  /** How it reaches the server; tests may pass their own. */
  fetch?: typeof fetch;
}

const NOT_RUNNING = (home: string) => `No Skeinwise server is running for ${home}. Start one with: skeinwise serve\n`;

/**
 * Whether the server on server.json's port is this record's, started by server.json's pid, and holds the token, asked
 * before the token goes anywhere. server.json outlives a server that crashed, and its pid can be reused or belong to
 * someone else, so neither says on its own that the server runs. Anything else on the port fails the check.
 */
async function isOurs(home: string, server: ServerFile, token: string, get: typeof fetch): Promise<boolean> {
  const nonce = randomBytes(16).toString('hex');
  try {
    const res = await get(`http://127.0.0.1:${server.port}/api/identity?nonce=${nonce}`, { signal: AbortSignal.timeout(2000), redirect: 'error' });
    if (!res.ok) return false;
    const who = (await res.json()) as { record?: unknown; pid?: unknown; proof?: unknown };
    return who.record === recordId(home) && who.pid === server.pid && provesToken(token, nonce, who.proof);
  } catch {
    return false;
  }
}

/** Runs `skeinwise open [--print]`. */
export async function openFromArgs(argv: string[], io: Io, deps: OpenDeps = { open: openBrowser }): Promise<number> {
  const { values } = parseArgs({ args: argv, options: { print: { type: 'boolean' } } });
  const home = homeDir(io.env);
  const get = deps.fetch ?? fetch;
  const server = readServerFile(home);
  if (!server) {
    io.err(NOT_RUNNING(home));
    return 1;
  }
  let token: string;
  try {
    token = readFileSync(join(home, 'token'), 'utf8').trim();
  } catch {
    token = '';
  }
  if (!/^[0-9a-f]{64}$/.test(token) || !(await isOurs(home, server, token, get))) {
    io.err(NOT_RUNNING(home));
    return 1;
  }
  let code: unknown;
  try {
    const res = await get(`http://127.0.0.1:${server.port}/api/open-code`, {
      method: 'POST',
      headers: { 'X-Skeinwise-Token': token },
      signal: AbortSignal.timeout(2000),
      redirect: 'error',
    });
    code = res.ok ? ((await res.json()) as { code?: unknown }).code : undefined;
  } catch {
    code = undefined;
  }
  if (typeof code !== 'string' || !/^[0-9a-f]{64}$/.test(code)) {
    io.err(`The Skeinwise server for ${home} didn't give an address to open. Stop it and start it again with: skeinwise serve\n`);
    return 1;
  }
  // A one-time code, good for a minute, not the token: the opener's command line is in the process list for anyone to
  // read. The page trades it for the token and takes it out of the address bar.
  const url = `http://127.0.0.1:${server.port}/?code=${code}`;
  if (values.print) {
    io.out(`${url}\nThis address opens Skeinwise once, within a minute.\n`);
    return 0;
  }
  deps.open(url);
  io.out(`Opening Skeinwise in your browser. If nothing opens, skeinwise open --print gives the address.\n`);
  return 0;
}
