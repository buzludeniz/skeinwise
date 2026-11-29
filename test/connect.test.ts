import { spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AGENT_CLIENTS,
  agentName,
  type ConnectDeps,
  commandWord,
  connect,
  connectAgent,
  findClient,
  launchCommand,
  type SetupCtx,
  shellWord,
  windowsWord,
  withoutCodexEntry,
} from '../src/connect.ts';
import { writeDemo } from '../src/demo/demo.ts';
import { UsageError } from '../src/errors.ts';
import { openHome } from '../src/home.ts';
import { agentOfToken, readAccess } from '../src/mcp/access.ts';
import { FRAME_OPEN, unframe } from '../src/mcp/frame.ts';
import { SETUP_COMMANDS, SETUP_HELP, setup } from '../src/setup.ts';
import { demoRecord, LEGACY_VERSION } from './mcp/helpers.ts';
import { expectMode } from './modes.ts';

// `skeinwise connect` and `skeinwise setup` (LS-12), each in a throwaway HOME made here: the agents' config files,
// histories and record all sit under it, and `claude` is a fake script that writes down how it was called.

const NOW = '2026-11-25T10:00:00.000Z';
const DEPS: ConnectDeps = { script: resolve('src/cli.ts'), node: process.execPath };

let dir: string;
let user: string;
let home: string;
let bin: string;
let calls: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'skeinwise-connect-'));
  user = join(dir, 'user');
  home = join(dir, 'record');
  bin = join(dir, 'bin');
  calls = join(dir, 'claude-calls.txt');
  mkdirSync(user);
  mkdirSync(bin);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A fake `claude` on PATH: it notes its arguments, fails `mcp remove` (nothing there yet) and does what `script` says. */
function fakeClaude(script = 'exit 0'): void {
  const file = join(bin, 'claude');
  writeFileSync(file, `#!/bin/sh\nprintf '%s\\n' "$*" >> "$CLAUDE_CALLS"\n[ "$2" = remove ] && exit 1\n${script}\n`);
  chmodSync(file, 0o755);
}

function setupCtx(args: string[], values: SetupCtx['values'] = {}, ask?: (q: string) => Promise<string | null>) {
  const output = { out: '', err: '', json: [] as unknown[], asked: [] as string[] };
  const ctx: SetupCtx = {
    io: {
      out: (t) => (output.out += t),
      err: (t) => (output.err += t),
      env: { HOME: user, SKEINWISE_HOME: home, PATH: [bin, '/usr/bin', '/bin'].join(delimiter), CLAUDE_CALLS: calls },
      now: () => NOW,
      ...(ask
        ? {
            ask: (q: string) => {
              output.asked.push(q);
              return ask(q);
            },
          }
        : {}),
    },
    home,
    values,
    args,
    json: (v) => output.json.push(v),
  };
  return { ctx, output };
}

/** Splits a POSIX shell line as `sh` would, for plain words, single quotes and backslashes. */
function shellSplit(line: string): string[] {
  const words: string[] = [];
  let word: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === "'") {
      const end = line.indexOf("'", i + 1);
      word = (word ?? '') + line.slice(i + 1, end);
      i = end;
    } else if (c === '\\') word = (word ?? '') + line[++i];
    else if (/\s/.test(c)) {
      if (word !== null) words.push(word);
      word = null;
    } else word = (word ?? '') + c;
  }
  if (word !== null) words.push(word);
  return words;
}

/** Runs a server command with its environment and sends one search: what an agent would do with the printed config. */
function search(command: string, args: string[], env: Record<string, string>): Promise<Record<string, any>[]> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { env: { PATH: '/usr/bin:/bin', HOME: user, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    child.stdout.setEncoding('utf8').on('data', (c: string) => (stdout += c));
    child.on('error', fail);
    child.on('close', () => done(stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, any>)));
    for (const m of [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: LEGACY_VERSION, capabilities: {}, clientInfo: { name: 'claude-code', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'search', arguments: { query: 'starter', limit: 2 } } },
    ]) {
      child.stdin.write(`${JSON.stringify(m)}\n`);
    }
    child.stdin.end();
  });
}

describe('skeinwise connect', () => {
  beforeEach(() => demoRecord(dir, home).db.close());

  // Skeinwise runs claude itself only off Windows, and the line it prints is split as a POSIX shell splits it. What
  // Windows does instead is the test 'prints the Claude Code command on Windows but never runs it there'.
  it.skipIf(process.platform === 'win32')('connect claude-code writes nothing without --yes and prints a command that works', async () => {
    fakeClaude();
    const { ctx, output } = setupCtx(['claude-code']);
    expect(await connect(ctx, DEPS)).toBe(0);

    expect(readdirSync(user)).toEqual([]);
    expect(existsSync(calls)).toBe(false);
    expect(output.out).toContain('Or let Skeinwise run it for you: skeinwise connect claude-code --yes');
    expect(readAccess(home).agents['claude-code']).toMatchObject({ scope: 'read', since: NOW });

    const line = output.out.split('\n').find((l) => l.startsWith('  claude mcp add'))!;
    const words = shellSplit(line.trim());
    expect(words.slice(0, 6)).toEqual(['claude', 'mcp', 'add', '--scope', 'user', 'skeinwise']);
    const dash = words.indexOf('--');
    const env: Record<string, string> = {};
    for (let i = 6; i < dash; i += 2) {
      expect(words[i]).toBe('-e');
      const [k, ...v] = words[i + 1]!.split('=');
      env[k!] = v.join('=');
    }
    expect(env).toEqual({ SKEINWISE_AGENT_TOKEN: expect.stringMatching(/^swa_[A-Za-z0-9_-]{43}$/), SKEINWISE_HOME: home });
    expect(words.slice(dash + 1)).toEqual([process.execPath, resolve('src/cli.ts'), 'mcp']);

    const replies = await search(words[dash + 1]!, words.slice(dash + 2), env);
    expect(replies.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(replies[1]!.result.tools).toHaveLength(7);
    const text = replies[2]!.result.content[0].text as string;
    expect(replies[2]!.result.isError).toBeFalsy();
    expect(text.startsWith(FRAME_OPEN)).toBe(true);
    expect((unframe(text) as { entries: unknown[] }).entries.length).toBeGreaterThan(0);
  }, 60_000);

  // The fake claude is a shell script, and Windows never runs claude (see above).
  it.skipIf(process.platform === 'win32')('runs claude mcp add with --yes, after keeping a copy of .claude.json', async () => {
    fakeClaude();
    writeFileSync(join(user, '.claude.json'), '{"numStartups": 3}\n');
    const { ctx, output } = setupCtx(['claude-code'], { yes: true, write: true });
    expect(await connect(ctx, DEPS)).toBe(0);

    const token = readAccess(home).agents['claude-code']!;
    expect(token.scope).toBe('write');
    const ran = readFileSync(calls, 'utf8').trim().split('\n');
    expect(ran[0]).toBe('mcp remove --scope user skeinwise');
    expect(ran[1]).toMatch(new RegExp(`^mcp add --scope user skeinwise -e SKEINWISE_AGENT_TOKEN=swa_\\S+ -e SKEINWISE_HOME=${home} -- ${process.execPath} \\S+cli\\.ts mcp$`));
    const sent = /SKEINWISE_AGENT_TOKEN=(\S+)/.exec(ran[1]!)![1]!;
    expect(agentOfToken(readAccess(home), sent)).toBe('claude-code');

    const copy = join(user, '.claude.json.skeinwise-backup-20261125T100000Z');
    expect(readFileSync(copy, 'utf8')).toBe('{"numStartups": 3}\n');
    expectMode(copy, 0o600);
    expect(output.out).toContain('Added to Claude Code.');
    expect(output.out).toContain(`kept at ${copy}`);
  });

  // As above: a shell-script fake, and Windows never runs claude.
  it.skipIf(process.platform === 'win32')('says what went wrong when claude mcp add fails', async () => {
    fakeClaude('echo "boom: config locked" >&2; exit 1');
    await expect(connect(setupCtx(['claude-code'], { yes: true }).ctx, DEPS)).rejects.toThrow(/claude mcp add failed: boom: config locked/);
  });

  it('refuses --yes without claude on PATH, before the token changes', async () => {
    // Off Windows; on Windows connect refuses --yes for Claude Code before it looks (the next test).
    const posix = { ...DEPS, platform: 'linux' as const };
    const { ctx } = setupCtx(['claude-code'], { yes: true });
    await expect(connect(ctx, posix)).rejects.toThrow(UsageError);
    await expect(connect(ctx, posix)).rejects.toThrow(/claude command isn't on your PATH/);
    expect(readAccess(home).agents['claude-code']).toBeUndefined();
  });

  it('prints the Claude Code command on Windows but never runs it there', async () => {
    fakeClaude();
    const win = { ...DEPS, platform: 'win32' as const };
    await expect(connect(setupCtx(['claude-code'], { yes: true }).ctx, win)).rejects.toThrow(/On Windows, Skeinwise doesn't run claude mcp add for you/);
    expect(readAccess(home).agents['claude-code']).toBeUndefined();

    const asked = setupCtx(['claude-code'], {}, async () => 'y');
    expect(await connect(asked.ctx, win)).toBe(0);
    // It can only print the command there, and asks before it makes the token for it.
    expect(asked.output.asked).toEqual(['Make the new token and print the setup? (y/N) ']);
    expect(asked.output.out).toContain('  claude mcp add --scope user skeinwise -e SKEINWISE_AGENT_TOKEN=swa_');
    expect(asked.output.out).toContain("On Windows, Skeinwise doesn't run claude mcp add for you.");
    expect(existsSync(calls)).toBe(false);
  });

  it('prints the Claude Code command in PowerShell form on Windows, with SystemRoot for the server', async () => {
    const win = { ...DEPS, node: 'C:\\Program Files\\nodejs\\node.exe', platform: 'win32' as const };
    const { ctx, output } = setupCtx(['claude-code']);
    ctx.io.env.SystemRoot = 'C:\\Windows';
    expect(await connect(ctx, win)).toBe(0);
    const line = output.out.split('\n').find((l) => l.startsWith('  claude mcp add'))!;
    const token = /SKEINWISE_AGENT_TOKEN=(\S+)/.exec(line)![1]!;
    expect(agentOfToken(readAccess(home), token)).toBe('claude-code');
    // `--` quoted, or PowerShell drops it before claude.ps1 sees it; paths with spaces in double quotes.
    expect(line).toBe(
      `  claude mcp add --scope user skeinwise -e SKEINWISE_AGENT_TOKEN=${token} -e ${windowsWord(`SKEINWISE_HOME=${home}`)} ` +
        `-e SystemRoot=C:\\Windows "--" "C:\\Program Files\\nodejs\\node.exe" ${windowsWord(DEPS.script)} mcp`,
    );

    // Elsewhere SystemRoot means nothing, so it stays out.
    const posix = setupCtx(['cursor'], { yes: true });
    posix.ctx.io.env.SystemRoot = 'C:\\Windows';
    mkdirSync(join(user, '.cursor'));
    expect(await connect(posix.ctx, { ...DEPS, platform: 'linux' })).toBe(0);
    const linux = JSON.parse(readFileSync(join(user, '.cursor', 'mcp.json'), 'utf8')).mcpServers.skeinwise.env;
    expect(Object.keys(linux)).toEqual(['SKEINWISE_AGENT_TOKEN', 'SKEINWISE_HOME']);

    // An agent that starts the server with only its config's variables still gives it SystemRoot.
    const winCursor = setupCtx(['cursor'], { yes: true });
    winCursor.ctx.io.env.SYSTEMROOT = 'C:\\Windows';
    expect(await connect(winCursor.ctx, { ...DEPS, platform: 'win32' })).toBe(0);
    const windows = JSON.parse(readFileSync(join(user, '.cursor', 'mcp.json'), 'utf8')).mcpServers.skeinwise.env;
    expect(windows).toEqual({ SKEINWISE_AGENT_TOKEN: expect.stringMatching(/^swa_/), SKEINWISE_HOME: home, SystemRoot: 'C:\\Windows' });
  });

  it('adds itself to Cursor next to the servers already there, owner-only', async () => {
    const file = join(user, '.cursor', 'mcp.json');
    mkdirSync(join(user, '.cursor'));
    const before = `${JSON.stringify({ mcpServers: { other: { command: 'other-mcp' } }, theme: 'dark' })}\n`;
    writeFileSync(file, before);
    const { ctx, output } = setupCtx(['cursor'], { yes: true });
    expect(await connect(ctx, DEPS)).toBe(0);

    const after = JSON.parse(readFileSync(file, 'utf8'));
    expect(after.theme).toBe('dark');
    expect(after.mcpServers.other).toEqual({ command: 'other-mcp' });
    expect(after.mcpServers.skeinwise).toEqual({
      command: process.execPath,
      args: [resolve('src/cli.ts'), 'mcp'],
      env: { SKEINWISE_AGENT_TOKEN: expect.stringMatching(/^swa_/), SKEINWISE_HOME: home },
    });
    expect(agentOfToken(readAccess(home), after.mcpServers.skeinwise.env.SKEINWISE_AGENT_TOKEN)).toBe('cursor');
    expectMode(file, 0o600);
    expect(readFileSync(`${file}.skeinwise-backup-20261125T100000Z`, 'utf8')).toBe(before);
    expect(output.out).toContain(`Wrote ${file}.`);
  });

  // Windows makes links only with Developer Mode or an administrator's rights.
  it.skipIf(process.platform === 'win32')('keeps every backup as a new file, and never writes through a link left at its path', async () => {
    const file = join(user, '.cursor', 'mcp.json');
    mkdirSync(join(user, '.cursor'));
    writeFileSync(file, '{"mcpServers": {}}\n');
    const stamp = `${file}.skeinwise-backup-20261125T100000Z`;
    const elsewhere = join(dir, 'elsewhere.json');
    writeFileSync(elsewhere, 'not yours\n');
    symlinkSync(elsewhere, stamp);
    symlinkSync(join(dir, 'nowhere.json'), `${stamp}-2`);

    const first = setupCtx(['cursor'], { yes: true });
    expect(await connect(first.ctx, DEPS)).toBe(0);
    expect(first.output.out).toContain(`The file as it was is kept at ${stamp}-3.`);
    expect(readFileSync(`${stamp}-3`, 'utf8')).toBe('{"mcpServers": {}}\n');
    expectMode(`${stamp}-3`, 0o600);
    expect(readFileSync(elsewhere, 'utf8')).toBe('not yours\n');
    expect(existsSync(join(dir, 'nowhere.json'))).toBe(false);

    // Connecting again in the same second keeps the first backup as it was.
    const written = readFileSync(file, 'utf8');
    const again = setupCtx(['cursor'], { yes: true });
    expect(await connect(again.ctx, DEPS)).toBe(0);
    expect(readFileSync(`${stamp}-3`, 'utf8')).toBe('{"mcpServers": {}}\n');
    expect(readFileSync(`${stamp}-4`, 'utf8')).toBe(written);
  });

  it("refuses a config that isn't valid JSON, and leaves the file and the token as they were", async () => {
    const file = join(user, '.cursor', 'mcp.json');
    mkdirSync(join(user, '.cursor'));
    writeFileSync(file, '{"mcpServers": {,}');
    const refused = connect(setupCtx(['cursor'], { yes: true }).ctx, DEPS);
    await expect(refused).rejects.toThrow(/won't edit .*mcp\.json: it isn't valid JSON\. Fix it or move it away/);
    // The parser's own message quotes the file, which may hold other tokens: the refusal never does.
    await expect(refused).rejects.not.toThrow(/\{,\}|position|Unexpected/);
    expect(readFileSync(file, 'utf8')).toBe('{"mcpServers": {,}');
    expect(readAccess(home).agents.cursor).toBeUndefined();
    expect(readdirSync(join(user, '.cursor'))).toEqual(['mcp.json']);

    writeFileSync(file, '{"mcpServers": []}');
    await expect(connect(setupCtx(['cursor'], { yes: true }).ctx, DEPS)).rejects.toThrow(/isn't shaped like an MCP config/);
  });

  it('asks before it changes anything: a no keeps the token and agents.json as they were', async () => {
    const file = join(user, '.cursor', 'mcp.json');
    // A connect that only printed its setup, so there is a token a no must leave working.
    const first = setupCtx(['cursor'], { json: true });
    expect(await connect(first.ctx, DEPS)).toBe(0);
    const token = (first.output.json[0] as { token: string }).token;
    const before = readFileSync(join(home, 'agents.json'));

    const no = setupCtx(['cursor'], {}, async () => 'n');
    expect(await connect(no.ctx, DEPS)).toBe(0);
    expect(no.output.asked[0]).toMatch(/^Write it to .*mcp\.json\? A copy of the file as it is now is kept beside it\. \(y\/N\) $/);
    expect(no.output.out).toContain('The token cursor has now stops working when it does.');
    expect(no.output.out).toContain('Nothing was changed: cursor keeps the token it has.');
    expect(no.output.out).not.toContain('swa_');
    expect(readFileSync(join(home, 'agents.json'))).toEqual(before);
    expect(agentOfToken(readAccess(home), token)).toBe('cursor');
    expect(existsSync(file)).toBe(false);

    // Nobody to answer (no terminal): it prints the setup, and says first that the token it has stops working.
    const nobody = setupCtx(['cursor'], {}, async () => null);
    expect(await connect(nobody.ctx, DEPS)).toBe(0);
    expect(nobody.output.out).toContain('"SKEINWISE_AGENT_TOKEN": "swa_');
    const warned = nobody.output.out.indexOf('This replaces the token cursor has: the one in its config stops working now.');
    expect(warned).toBeGreaterThan(-1);
    expect(warned).toBeLessThan(nobody.output.out.indexOf('Allowed cursor'));
    expect(agentOfToken(readAccess(home), token)).toBeUndefined();
    expect(existsSync(file)).toBe(false);

    const yes = setupCtx(['cursor'], {}, async () => 'yes');
    expect(await connect(yes.ctx, DEPS)).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8')).mcpServers.skeinwise.command).toBe(process.execPath);
    expect(yes.output.out).toContain(`Wrote ${file}.`);
  });

  // The fake claude is a shell script, and Windows never runs claude.
  it.skipIf(process.platform === 'win32')('runs nothing for Claude Code on a no, and everything on a yes', async () => {
    fakeClaude();
    const no = setupCtx(['claude-code'], {}, async () => 'no');
    expect(await connect(no.ctx, DEPS)).toBe(0);
    expect(no.output.asked).toEqual(['Run it now? (y/N) ']);
    expect(no.output.out).toContain('Skeinwise can connect claude-code for you: it makes a new token that lets it read your record and runs claude mcp add for Claude Code.');
    expect(no.output.out).toContain('Nothing was changed.');
    expect(existsSync(join(home, 'agents.json'))).toBe(false);
    expect(existsSync(calls)).toBe(false);

    const yes = setupCtx(['claude-code'], { write: true }, async () => 'y');
    expect(await connect(yes.ctx, DEPS)).toBe(0);
    expect(yes.output.out).toContain('Allowed claude-code to read and write your record.');
    expect(yes.output.out).toContain('Added to Claude Code.');
    expect(readFileSync(calls, 'utf8')).toMatch(/^mcp add --scope user skeinwise /m);
  });

  it('warns on stderr when --json replaces a token', async () => {
    await connect(setupCtx(['cursor'], { json: true }).ctx, DEPS);
    const again = setupCtx(['cursor'], { json: true });
    expect(await connect(again.ctx, DEPS)).toBe(0);
    expect(again.output.out).toBe('');
    expect(again.output.err).toContain('This replaces the token cursor has: the one in its config stops working now.');
    expect(again.output.json[0]).toMatchObject({ replaced: true });
  });

  it('asks at a terminal even when it can only print the setup, and a no changes nothing', async () => {
    const file = join(user, '.cursor', 'mcp.json');
    const first = setupCtx(['cursor'], { json: true });
    expect(await connect(first.ctx, DEPS)).toBe(0);
    const token = (first.output.json[0] as { token: string }).token;
    mkdirSync(join(user, '.cursor'));
    writeFileSync(file, '{ not json');
    const before = readFileSync(join(home, 'agents.json'), 'utf8');

    const no = setupCtx(['cursor'], {}, async () => 'n');
    expect(await connect(no.ctx, DEPS)).toBe(0);
    expect(no.output.asked).toEqual(['Make the new token and print the setup? (y/N) ']);
    expect(no.output.out).toMatch(/won't edit .*mcp\.json: it isn't valid JSON/);
    expect(no.output.out).toContain('The token cursor has now stops working when it does.');
    expect(no.output.out).toContain('Nothing was changed: cursor keeps the token it has.');
    expect(no.output.out).not.toContain('swa_');
    expect(readFileSync(join(home, 'agents.json'), 'utf8')).toBe(before);
    expect(agentOfToken(readAccess(home), token)).toBe('cursor');

    const yes = setupCtx(['cursor'], {}, async () => 'y');
    expect(await connect(yes.ctx, DEPS)).toBe(0);
    const printed = /"SKEINWISE_AGENT_TOKEN": "(swa_[^"]+)"/.exec(yes.output.out)![1]!;
    expect(agentOfToken(readAccess(home), printed)).toBe('cursor');
    expect(agentOfToken(readAccess(home), token)).toBeUndefined();
    // Said once, in the question, not again after it.
    expect(yes.output.out.match(/isn't valid JSON/g)).toHaveLength(1);
    expect(readFileSync(file, 'utf8')).toBe('{ not json');
  });

  it('asks at a terminal when claude is missing, too', async () => {
    const posix = { ...DEPS, platform: 'linux' as const };
    const no = setupCtx(['claude-code'], {}, async () => 'no');
    expect(await connect(no.ctx, posix)).toBe(0);
    expect(no.output.out).toContain("claude command isn't on your PATH");
    expect(no.output.asked).toEqual(['Make the new token and print the setup? (y/N) ']);
    expect(existsSync(join(home, 'agents.json'))).toBe(false);
  });

  it('refuses a config that is a link to another file, before anything changes', async () => {
    const real = join(dir, 'dotfiles-mcp.json');
    writeFileSync(real, '{"mcpServers": {}}\n');
    mkdirSync(join(user, '.cursor'));
    symlinkSync(real, join(user, '.cursor', 'mcp.json'));
    await expect(connect(setupCtx(['cursor'], { yes: true }).ctx, DEPS)).rejects.toThrow(/won't edit .*mcp\.json: it is a link to another file/);
    expect(readFileSync(real, 'utf8')).toBe('{"mcpServers": {}}\n');
    expect(readdirSync(join(user, '.cursor'))).toEqual(['mcp.json']);
    expect(existsSync(join(home, 'agents.json'))).toBe(false);
  });

  // A fake claude that behaves like the real one, a node script behind a shell line; Windows never runs claude.
  it.skipIf(process.platform === 'win32')('keeps agents.json and the old entry when claude mcp add fails', async () => {
    const js = join(dir, 'claude.cjs');
    writeFileSync(
      js,
      `const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const file = path.join(process.env.CLAUDE_CONFIG_DIR || process.env.HOME, '.claude.json');
const data = JSON.parse(fs.readFileSync(file, 'utf8') || '{}');
if (args[1] === 'remove') {
  if (!data.mcpServers || !data.mcpServers.skeinwise) process.exit(1);
  delete data.mcpServers.skeinwise;
  fs.writeFileSync(file, JSON.stringify(data));
  process.exit(0);
}
if (fs.existsSync(process.env.CLAUDE_FAIL)) { console.error('boom: config locked'); process.exit(1); }
const env = {};
for (let i = 0; i < args.length; i++) if (args[i] === '-e') { const [k, ...v] = args[++i].split('='); env[k] = v.join('='); }
const dash = args.indexOf('--');
data.mcpServers = { ...data.mcpServers, skeinwise: { command: args[dash + 1], args: args.slice(dash + 2), env } };
fs.writeFileSync(file, JSON.stringify(data));
`,
    );
    writeFileSync(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`);
    chmodSync(join(bin, 'claude'), 0o755);
    const config = join(user, '.claude.json');
    writeFileSync(config, '{"numStartups": 3}\n');
    const fail = join(dir, 'fail');
    const ctx = () => {
      const made = setupCtx(['claude-code'], { yes: true });
      made.ctx.io.env.CLAUDE_FAIL = fail;
      return made.ctx;
    };
    expect(await connect(ctx(), DEPS)).toBe(0);
    const entryText = readFileSync(config, 'utf8');
    const token = JSON.parse(entryText).mcpServers.skeinwise.env.SKEINWISE_AGENT_TOKEN as string;
    expect(agentOfToken(readAccess(home), token)).toBe('claude-code');
    const access = readFileSync(join(home, 'agents.json'), 'utf8');

    writeFileSync(fail, '');
    await expect(connect(ctx(), DEPS)).rejects.toThrow(/^claude mcp add failed: boom: config locked\. .*\.claude\.json is as it was, and the token claude-code has still works\.$/);
    expect(readFileSync(join(home, 'agents.json'), 'utf8')).toBe(access);
    expect(readFileSync(config, 'utf8')).toBe(entryText);
    expect(agentOfToken(readAccess(home), token)).toBe('claude-code');

    // A first connect that fails leaves no entry and allows nothing.
    rmSync(join(home, 'agents.json'));
    writeFileSync(config, '{"numStartups": 3}\n');
    await expect(connect(ctx(), DEPS)).rejects.toThrow(/claude-code isn't allowed\.$/);
    expect(existsSync(join(home, 'agents.json'))).toBe(false);
    expect(readFileSync(config, 'utf8')).toBe('{"numStartups": 3}\n');
  });

  it.skipIf(process.platform === 'win32')("puts back only its own entry when claude mcp add fails, keeping Claude Code's other writes and a link", async () => {
    // Claude Code writes its own field while claude runs, then the add fails.
    const js = join(dir, 'claude.cjs');
    writeFileSync(
      js,
      `const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const file = path.join(process.env.CLAUDE_CONFIG_DIR || process.env.HOME, '.claude.json');
const data = JSON.parse(fs.readFileSync(file, 'utf8') || '{}');
if (args[1] === 'remove') {
  if (!data.mcpServers || !data.mcpServers.skeinwise) process.exit(1);
  delete data.mcpServers.skeinwise;
  fs.writeFileSync(file, JSON.stringify(data));
  process.exit(0);
}
if (fs.existsSync(process.env.CLAUDE_FAIL)) {
  data.numStartups = 4;
  fs.writeFileSync(file, JSON.stringify(data));
  console.error('boom: config locked');
  process.exit(1);
}
const env = {};
for (let i = 0; i < args.length; i++) if (args[i] === '-e') { const [k, ...v] = args[++i].split('='); env[k] = v.join('='); }
const dash = args.indexOf('--');
data.mcpServers = { ...data.mcpServers, skeinwise: { command: args[dash + 1], args: args.slice(dash + 2), env } };
fs.writeFileSync(file, JSON.stringify(data));
`,
    );
    writeFileSync(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`);
    chmodSync(join(bin, 'claude'), 0o755);
    // ~/.claude.json is a link to a file kept elsewhere, as dotfile managers set it up.
    const real = join(dir, 'dotfiles-claude.json');
    writeFileSync(real, '{"numStartups": 3, "mcpServers": {"other": {"command": "x"}}}\n');
    const config = join(user, '.claude.json');
    symlinkSync(real, config);
    const fail = join(dir, 'fail');
    const ctx = () => {
      const made = setupCtx(['claude-code'], { yes: true });
      made.ctx.io.env.CLAUDE_FAIL = fail;
      return made.ctx;
    };
    expect(await connect(ctx(), DEPS)).toBe(0);
    const entry = JSON.parse(readFileSync(config, 'utf8')).mcpServers.skeinwise;
    expect(agentOfToken(readAccess(home), entry.env.SKEINWISE_AGENT_TOKEN)).toBe('claude-code');

    writeFileSync(fail, '');
    await expect(connect(ctx(), DEPS)).rejects.toThrow(/The Skeinwise entry in .*\.claude\.json is as it was, and the token claude-code has still works\.$/);
    expect(lstatSync(config).isSymbolicLink()).toBe(true);
    const after = JSON.parse(readFileSync(real, 'utf8'));
    expect(after.numStartups).toBe(4);
    expect(after.mcpServers).toEqual({ other: { command: 'x' }, skeinwise: entry });
    expect(agentOfToken(readAccess(home), entry.env.SKEINWISE_AGENT_TOKEN)).toBe('claude-code');
    expectMode(real, 0o600);
  });

  // Owner and mode bits mean nothing to Windows' file permissions here, and root ignores them.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('puts the config back when the token cannot be saved after it is written', async () => {
    const file = join(user, '.cursor', 'mcp.json');
    mkdirSync(join(user, '.cursor'));
    writeFileSync(file, '{"mcpServers": {"other": {"command": "x"}}}\n');
    expect(await connect(setupCtx(['cursor'], { json: true }).ctx, DEPS)).toBe(0);
    const access = readFileSync(join(home, 'agents.json'), 'utf8');
    chmodSync(home, 0o500);
    try {
      await expect(connect(setupCtx(['cursor'], { yes: true }).ctx, DEPS)).rejects.toThrow(/mcp\.json is as it was, and the token cursor has still works\.$/);
    } finally {
      chmodSync(home, 0o700);
    }
    expect(readFileSync(join(home, 'agents.json'), 'utf8')).toBe(access);
    expect(readFileSync(file, 'utf8')).toBe('{"mcpServers": {"other": {"command": "x"}}}\n');
  });

  it("writes Claude desktop's config where Claude desktop reads it", async () => {
    const client = AGENT_CLIENTS.find((c) => c.key === 'claude-desktop')!;
    const file = client.configFile({ HOME: user });
    expect(file.startsWith(user)).toBe(true);
    const { ctx, output } = setupCtx(['claude-desktop'], { yes: true });
    expect(await connect(ctx, DEPS)).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8')).mcpServers.skeinwise.args).toEqual([resolve('src/cli.ts'), 'mcp']);
    expect(output.out).toContain('restart Claude');
  });

  it("replaces the skeinwise tables in Codex's config.toml and keeps the rest", async () => {
    const file = join(user, '.codex', 'config.toml');
    mkdirSync(join(user, '.codex'));
    writeFileSync(
      file,
      [
        'model = "local"',
        '',
        '[mcp_servers.other]',
        'command = "other-mcp"',
        '',
        '[mcp_servers.skeinwise]',
        'command = "old"',
        'args = ["mcp"]',
        '[mcp_servers.skeinwise.env]',
        'SKEINWISE_AGENT_TOKEN = "old"',
        '',
        '[profiles.quiet]',
        'model = "small"',
        '',
      ].join('\n'),
    );
    expect(await connect(setupCtx(['codex'], { yes: true }).ctx, DEPS)).toBe(0);
    const text = readFileSync(file, 'utf8');
    expect(text.match(/\[mcp_servers\.skeinwise/g)).toHaveLength(1);
    expect(text).not.toContain('"old"');
    expect(text).toContain('[mcp_servers.other]\ncommand = "other-mcp"');
    expect(text).toContain('[profiles.quiet]\nmodel = "small"');
    expect(text).toContain(`command = ${JSON.stringify(process.execPath)}`);
    const token = /SKEINWISE_AGENT_TOKEN = "(swa_[^"]+)"/.exec(text)![1]!;
    expect(agentOfToken(readAccess(home), token)).toBe('codex');
    expect(text).toContain(`SKEINWISE_HOME = ${JSON.stringify(home)}`);
    expectMode(file, 0o600);
  });

  it('refuses a Codex config that sets skeinwise up in a form it does not edit', () => {
    expect(withoutCodexEntry('mcp_servers = { skeinwise = { command = "x" } }\n')).toHaveProperty('refused');
    expect(withoutCodexEntry('[mcp_servers]\nskeinwise = { command = "x" }\n')).toHaveProperty('refused');
    expect(withoutCodexEntry('mcp_servers.skeinwise.command = "x"\n')).toHaveProperty('refused');
    expect(withoutCodexEntry('[other]\nname = "skeinwise notes"\n')).toEqual({ text: '[other]\nname = "skeinwise notes"\n' });
  });

  it('answers --json with the token and what it would run', async () => {
    fakeClaude();
    const { ctx, output } = setupCtx(['claude-code'], { json: true });
    expect(await connect(ctx, DEPS)).toBe(0);
    expect(output.out).toBe('');
    const [result] = output.json as { token: string; setup: string; written: boolean; scope: string }[];
    expect(result).toMatchObject({ agent: 'claude-code', scope: 'read', written: false, backup: null, replaced: false });
    expect(result!.setup).toContain(`SKEINWISE_AGENT_TOKEN=${result!.token}`);
  });

  it('gives a second connect a new token and stops the old one', async () => {
    fakeClaude();
    const first = setupCtx(['claude-code'], { json: true });
    await connect(first.ctx, DEPS);
    const second = setupCtx(['claude-code']);
    await connect(second.ctx, DEPS);
    expect(second.output.out).toContain('the token it had before stops working now');
    expect(agentOfToken(readAccess(home), (first.output.json[0] as { token: string }).token)).toBeUndefined();
  });

  it('names the agents it knows when given another', async () => {
    await expect(connect(setupCtx(['vim']).ctx, DEPS)).rejects.toThrow(/skeinwise connect claude-code, skeinwise connect codex, skeinwise connect cursor, skeinwise connect claude-desktop/);
    await expect(connect(setupCtx([]).ctx, DEPS)).rejects.toThrow(UsageError);
  });
});

describe('one Claude Code account or several', () => {
  const claudeCode = findClient('claude-code');

  it('keeps claude-code for the default account and names any other config folder after it', () => {
    expect(agentName(claudeCode, { HOME: user })).toBe('claude-code');
    expect(agentName(claudeCode, { HOME: user, CLAUDE_CONFIG_DIR: '' })).toBe('claude-code');
    expect(agentName(claudeCode, { HOME: user, CLAUDE_CONFIG_DIR: join(user, '.claude') })).toBe('claude-code');
    expect(agentName(claudeCode, { HOME: user, CLAUDE_CONFIG_DIR: `${join(user, '.claude')}/` })).toBe('claude-code');
    expect(agentName(claudeCode, { HOME: user, CLAUDE_CONFIG_DIR: join(user, '.claude-2') })).toBe('claude-code-2');
    expect(agentName(claudeCode, { HOME: user, CLAUDE_CONFIG_DIR: join(user, '.claude-Work') })).toBe('claude-code-work');
    expect(agentName(claudeCode, { HOME: user, CLAUDE_CONFIG_DIR: join(user, 'My Claude!') })).toBe('claude-code-my-claude');
    // A .claude folder somewhere else gives no word of its own: a short hash of its path, the same every time.
    const other = agentName(claudeCode, { HOME: user, CLAUDE_CONFIG_DIR: join(dir, 'elsewhere', '.claude') });
    expect(other).toMatch(/^claude-code-[0-9a-f]{8}$/);
    expect(agentName(claudeCode, { HOME: user, CLAUDE_CONFIG_DIR: join(dir, 'elsewhere', '.claude') })).toBe(other);
    // Long folder names stop at the 64 characters agents.json takes, and every name is one it accepts.
    expect(agentName(claudeCode, { HOME: user, CLAUDE_CONFIG_DIR: join(user, `.claude-${'x'.repeat(80)}`) })).toHaveLength(64);
    // The other agents have one account each, whatever CLAUDE_CONFIG_DIR says.
    expect(agentName(findClient('codex'), { HOME: user, CLAUDE_CONFIG_DIR: join(user, '.claude-2') })).toBe('codex');
  });

  // The fake claude is a shell script, and Windows never runs claude.
  it.skipIf(process.platform === 'win32')("connects a second account under its own name and leaves the first account's token working", async () => {
    fakeClaude('printf \'dir=%s\\n\' "$CLAUDE_CONFIG_DIR" >> "$CLAUDE_CALLS"');
    const first = setupCtx(['claude-code'], { yes: true, json: true });
    expect(await connect(first.ctx, DEPS)).toBe(0);
    const firstToken = (first.output.json[0] as { token: string }).token;

    const account2 = join(user, '.claude-2');
    mkdirSync(account2);
    writeFileSync(join(account2, '.claude.json'), '{"numStartups": 1}\n');
    const second = setupCtx(['claude-code'], { yes: true });
    second.ctx.io.env.CLAUDE_CONFIG_DIR = account2;
    expect(await connect(second.ctx, DEPS)).toBe(0);

    expect(second.output.out).toContain('Allowed claude-code-2 to read your record.');
    expect(second.output.out).not.toContain('stops working now');
    expect(second.output.out).toContain('skeinwise mcp deny claude-code-2');
    expect(second.output.out).toContain(`kept at ${join(account2, '.claude.json.skeinwise-backup-20261125T100000Z')}`);
    const access = readAccess(home);
    expect(Object.keys(access.agents).sort()).toEqual(['claude-code', 'claude-code-2']);
    expect(agentOfToken(access, firstToken)).toBe('claude-code');
    // claude ran with the second account's folder, so its own config got the entry.
    const ran = readFileSync(calls, 'utf8').trim().split('\n');
    expect(ran.filter((l) => l.startsWith('dir='))).toEqual(['dir=', `dir=${account2}`]);
    const secondToken = /SKEINWISE_AGENT_TOKEN=(\S+)/.exec(ran.filter((l) => l.startsWith('mcp add')).at(-1)!)![1]!;
    expect(agentOfToken(access, secondToken)).toBe('claude-code-2');
  });

  it.skipIf(process.platform === 'win32')('answers connectAgent without the token or the setup that holds it', async () => {
    fakeClaude();
    const env = { HOME: user, PATH: [bin, '/usr/bin', '/bin'].join(delimiter), CLAUDE_CALLS: calls };
    const seen: string[] = [];
    const result = await connectAgent({ home, client: 'claude-code', env, write: true, now: NOW, deps: DEPS }, (c) => seen.push(c.token));
    expect(result).toEqual({
      client: 'claude-code',
      label: 'Claude Code',
      agent: 'claude-code',
      scope: 'write',
      replaced: false,
      config: join(user, '.claude.json'),
      written: true,
      backup: null,
    });
    expect(JSON.stringify(result)).not.toContain('swa_');
    expect(agentOfToken(readAccess(home), seen[0]!)).toBe('claude-code');
  });

  it.skipIf(process.platform === 'win32')('runs a claude the caller found off PATH', async () => {
    const elsewhere = join(dir, 'elsewhere');
    mkdirSync(elsewhere);
    fakeClaude();
    const claude = join(elsewhere, 'claude');
    cpSync(join(bin, 'claude'), claude);
    rmSync(join(bin, 'claude'));
    const env = { HOME: user, PATH: '/usr/bin:/bin', CLAUDE_CALLS: calls };
    await expect(connectAgent({ home, client: 'claude-code', env, write: false, now: NOW, deps: { ...DEPS, platform: 'linux' } })).rejects.toThrow(/isn't on your PATH/);
    expect(readAccess(home).agents).toEqual({});
    await connectAgent({ home, client: 'claude-code', env, write: false, now: NOW, deps: DEPS, claude });
    expect(readFileSync(calls, 'utf8')).toMatch(/^mcp add /m);
  });
});

describe('the command an agent starts', () => {
  it('uses npx when this CLI came from npx, the skeinwise on PATH, or else this node and file', () => {
    const env = { PATH: [bin, '/usr/bin', '/bin'].join(delimiter) };
    expect(launchCommand(env, { script: '/home/x/.npm/_npx/abc/node_modules/skeinwise/dist/src/cli.js', node: '/n' }).args).toEqual(['-y', 'skeinwise@1', 'mcp']);
    expect(launchCommand(env, DEPS)).toEqual({ command: process.execPath, args: [resolve('src/cli.ts'), 'mcp'] });
    // npm puts skeinwise.cmd on PATH on Windows, and skeinwise elsewhere.
    for (const name of ['skeinwise', 'skeinwise.cmd']) {
      writeFileSync(join(bin, name), '');
      chmodSync(join(bin, name), 0o755);
    }
    expect(launchCommand(env, { ...DEPS, platform: 'linux' })).toEqual({ command: join(bin, 'skeinwise'), args: ['mcp'] });
    expect(launchCommand(env, { ...DEPS, platform: 'win32' })).toEqual({ command: join(bin, 'skeinwise.cmd'), args: ['mcp'] });
  });

  it('quotes a word only when the shell needs it', () => {
    expect(shellWord('SKEINWISE_HOME=/a/b')).toBe('SKEINWISE_HOME=/a/b');
    expect(shellWord("/Users/x/Application Support/it's")).toBe("'/Users/x/Application Support/it'\\''s'");
    expect(commandWord('--', 'darwin')).toBe('--');
    // PowerShell: double quotes where cmd.exe reads them the same, its own single quotes where it doesn't.
    expect(windowsWord('SKEINWISE_HOME=C:\\Users\\x\\.skeinwise')).toBe('SKEINWISE_HOME=C:\\Users\\x\\.skeinwise');
    expect(windowsWord('C:\\Program Files\\nodejs\\node.exe')).toBe('"C:\\Program Files\\nodejs\\node.exe"');
    expect(windowsWord('skeinwise@1')).toBe('"skeinwise@1"');
    expect(windowsWord("D:\\Jane's notes (old)")).toBe('"D:\\Jane\'s notes (old)"');
    expect(windowsWord('C:\\Users\\x\\$Recycle')).toBe("'C:\\Users\\x\\$Recycle'");
    expect(windowsWord("it's 100%")).toBe("'it''s 100%'");
    expect(windowsWord('Jane\u2019s $notes')).toBe("'Jane\u2019\u2019s $notes'");
    expect(commandWord('--', 'win32')).toBe('"--"');
    expect(shellSplit(`a 'b c' 'it'\\''s'`)).toEqual(['a', 'b c', "it's"]);
  });
});

describe('skeinwise setup', () => {
  beforeEach(() => {
    // Invented histories: the demo's Claude Code sessions where Claude Code keeps them, and a Notes folder.
    const exports = join(dir, 'exports');
    writeDemo(exports);
    cpSync(join(exports, 'claude-code', 'projects'), join(user, '.claude', 'projects'), { recursive: true });
    mkdirSync(join(user, 'Documents', 'Notes'), { recursive: true });
    writeFileSync(join(user, 'Documents', 'Notes', 'garden.md'), '# Garden\n\nPlant the garlic before the frost.\n');
  });

  it('lists what it finds and brings nothing in without a yes', async () => {
    const { ctx, output } = setupCtx([]);
    expect(await setup(ctx)).toBe(0);
    expect(output.out).toContain('Claude Code history: ');
    expect(output.out).toContain('  Notes folder: 1 note\n');
    expect(output.out).toContain(`skeinwise import ${commandWord(join(user, 'Documents', 'Notes'), process.platform)}`);
    expect(output.out).toContain('or all at once: skeinwise setup --yes');
    expect(output.out).toContain('skeinwise connect claude-code');
    const store = openHome(home);
    expect(store.sources()).toHaveLength(0);
    store.db.close();
    expectMode(join(home, 'record.db'), 0o600);
  });

  it('says a Notes folder\'s name once, whatever its case, and names a vault by its folder', async () => {
    mkdirSync(join(user, 'notes'), { recursive: true });
    writeFileSync(join(user, 'notes', 'seeds.md'), '# Seeds\n\nSow the beans in May.\n');
    mkdirSync(join(user, 'Garden', '.obsidian'), { recursive: true });
    writeFileSync(join(user, 'Garden', 'beds.md'), '# Beds\n\nPeas by the fence.\n');
    const { ctx, output } = setupCtx([]);
    expect(await setup(ctx)).toBe(0);
    const lines = output.out.split('\n').filter((l) => /^ {2}(Notes|Obsidian)/.test(l));
    expect(lines.sort()).toEqual(['  Notes folder: 1 note', '  Notes folder: 1 note', '  Obsidian vault: Garden: 1 note']);
    expect(output.out).not.toMatch(/Notes: notes|Notes: Notes/i);
  });

  it('names each import in the shell form of the platform it runs on', async () => {
    const jane = join(dir, 'Jane Doe');
    const notes = join(jane, 'Documents', 'Notes');
    mkdirSync(notes, { recursive: true });
    writeFileSync(join(notes, 'garden.md'), '# Garden\n\nPlant the garlic before the frost.\n');
    for (const [platform, word] of [['win32', `"${notes}"`], ['darwin', `'${notes}'`]] as const) {
      const { ctx, output } = setupCtx([]);
      ctx.io.env.HOME = jane;
      expect(await setup(ctx, { platform })).toBe(0);
      expect(output.out).toContain(`  skeinwise import ${word}\n`);
    }
  });

  it('brings everything in with --yes, sums it up, and finds it already in the next time', async () => {
    fakeClaude();
    const first = setupCtx([], { yes: true });
    expect(await setup(first.ctx)).toBe(0);
    // Setup names the connect command and never runs claude itself, on any OS.
    expect(first.output.out).toContain('skeinwise connect claude-code');
    expect(existsSync(calls)).toBe(false);
    expect(first.output.out).toMatch(/Claude Code: \d+ new entries in \d+ conversations/);
    expect(first.output.out).toMatch(/Notes: 1 new entry\n/);
    expect(first.output.out).toContain('Notes came in as your own words');

    const again = setupCtx([], { yes: true });
    expect(await setup(again.ctx)).toBe(0);
    expect(again.output.out.match(/\(already in your record\)/g)).toHaveLength(2);
    expect(again.output.out).not.toMatch(/new entr/);
  });

  it('asks once, and Enter means yes', async () => {
    const no = setupCtx([], {}, async () => 'n');
    await setup(no.ctx);
    expect(no.output.asked).toEqual(['\nBring in these 2? Nothing leaves this computer. (Y/n) ']);
    expect(no.output.out).not.toMatch(/new entr/);

    const enter = setupCtx([], {}, async () => '');
    await setup(enter.ctx);
    expect(enter.output.out).toMatch(/new entries/);
  });

  it('says where else to look when it finds nothing', async () => {
    rmSync(join(user, '.claude'), { recursive: true });
    rmSync(join(user, 'Documents'), { recursive: true });
    const { ctx, output } = setupCtx([]);
    expect(await setup(ctx)).toBe(0);
    expect(output.out).toContain('Found no AI histories, exports or note folders');
    expect(output.out).toContain('skeinwise connect <agent>');
  });

  it('answers --json', async () => {
    const { ctx, output } = setupCtx([], { yes: true, json: true });
    expect(await setup(ctx)).toBe(0);
    expect(output.out).toBe('');
    const [result] = output.json as { found: unknown[]; brought: { results: unknown[] }[]; agents: string[] }[];
    expect(result!.found).toHaveLength(2);
    expect(result!.brought.every((b) => b.results.length > 0)).toBe(true);
    expect(result!.agents).toEqual(['claude-code']);
  });

  // The Windows side of runClaude: setup's connect, the one the CLI runs, refuses --yes for Claude Code there.
  it.runIf(process.platform === 'win32')("setup's connect claude-code --yes refuses on Windows and runs nothing", async () => {
    fakeClaude();
    writeFileSync(join(bin, 'claude.cmd'), '@exit /b 0\r\n');
    const { ctx } = setupCtx(['claude-code'], { yes: true });
    await expect(SETUP_COMMANDS.connect!(ctx)).rejects.toThrow(/On Windows, Skeinwise doesn't run claude mcp add for you/);
    expect(readAccess(home).agents['claude-code']).toBeUndefined();
    expect(existsSync(calls)).toBe(false);
  });

  it('is wired as setup, connect and doctor, with help lines', () => {
    expect(Object.keys(SETUP_COMMANDS)).toEqual(['setup', 'connect', 'doctor']);
    expect(SETUP_HELP).toContain('connect <agent>');
    expect(SETUP_HELP.split('\n').filter(Boolean)).toHaveLength(6);
  });
});
