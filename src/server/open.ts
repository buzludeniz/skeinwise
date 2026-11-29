// `skeinwise open`: opens the running app at its full address, token and all, so nobody has to find that address in
// the terminal `skeinwise serve` runs in. serve writes server.json (its port and pid, owner-only) beside the token file
// when it starts, and removes it when it stops.

import { spawn } from 'node:child_process';
import { readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { homeDir } from '../home.ts';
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

/** Whether a process with this id runs. One run by another user still counts: it exists, it just isn't ours to signal. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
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
  running: (pid: number) => boolean;
}

/** Runs `skeinwise open [--print]`. */
export function openFromArgs(argv: string[], io: Io, deps: OpenDeps = { open: openBrowser, running }): number {
  const { values } = parseArgs({ args: argv, options: { print: { type: 'boolean' } } });
  const home = homeDir(io.env);
  const server = readServerFile(home);
  if (!server || !deps.running(server.pid)) {
    io.err(`No Skeinwise server is running for ${home}. Start one with: skeinwise serve\n`);
    return 1;
  }
  let token: string;
  try {
    token = readFileSync(join(home, 'token'), 'utf8').trim();
  } catch {
    token = '';
  }
  if (!/^[0-9a-f]{64}$/.test(token)) {
    io.err(`The server's token file in ${home} is missing. Stop the server and start it again with: skeinwise serve\n`);
    return 1;
  }
  const url = `http://127.0.0.1:${server.port}/#token=${token}`;
  if (values.print) {
    io.out(`${url}\n`);
    return 0;
  }
  deps.open(url);
  // The address stays out of the terminal unless asked for: it opens the record.
  io.out(`Opening Skeinwise in your browser. If nothing opens, skeinwise open --print gives the address.\n`);
  return 0;
}
