import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../../src/cli.ts';
import { loadConfig, saveConfig } from '../../src/config.ts';
import { UsageError } from '../../src/errors.ts';
import { agentOfToken, denyAgent, readAccess } from '../../src/mcp/access.ts';
import { connectFromPage } from '../../src/server/agent-connect.ts';
import { type Running, startServer } from '../../src/server/serve.ts';

// The Connect buttons' two endpoints (src/server/agent-connect.ts), against a server whose HOME is a throwaway folder
// made here: every agent config, the second Claude Code account and the record sit under it, and `claude` is a fake
// that writes the entry it was asked to add into the account's .claude.json, as the real one does.

const DEPS = { script: resolve('src/cli.ts'), node: process.execPath };

let dir: string;
let user: string;
let home: string;
let bin: string;
let calls: string;
let env: Record<string, string>;
let app: Running;
/** Every response body these tests got, so the last test can say none of them held a token or a token's hash. */
const seen: string[] = [];

/**
 * A fake claude: notes the account and its arguments; `mcp remove` takes the entry out of the account's .claude.json, or
 * fails when there is none, as the real one does; `mcp add` fails while a file next to its notes says so, and
 * otherwise writes the entry in.
 */
function fakeClaude(folder: string): void {
  const js = join(dir, 'fake-claude.cjs');
  writeFileSync(
    js,
    `const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.CLAUDE_CALLS, (process.env.CLAUDE_CONFIG_DIR || '-') + ' ' + args.join(' ') + '\\n');
const file = path.join(process.env.CLAUDE_CONFIG_DIR || process.env.HOME, '.claude.json');
const data = JSON.parse(fs.readFileSync(file, 'utf8') || '{}');
if (args[1] === 'remove') {
  if (!data.mcpServers || !data.mcpServers.skeinwise) process.exit(1);
  delete data.mcpServers.skeinwise;
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  process.exit(0);
}
if (fs.existsSync(process.env.CLAUDE_CALLS + '.fail')) { console.error('boom: config locked'); process.exit(1); }
const env = {};
for (let i = 0; i < args.length; i++) if (args[i] === '-e') { const [k, ...v] = args[++i].split('='); env[k] = v.join('='); }
const dash = args.indexOf('--');
data.mcpServers = { ...data.mcpServers, skeinwise: { type: 'stdio', command: args[dash + 1], args: args.slice(dash + 2), env } };
fs.writeFileSync(file, JSON.stringify(data, null, 2));
`,
  );
  writeFileSync(join(folder, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`);
  chmodSync(join(folder, 'claude'), 0o755);
}

async function api(path: string, body?: unknown) {
  const res = await fetch(`http://127.0.0.1:${app.port}/api/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'X-Skeinwise-Token': app.token, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  seen.push(text);
  return { status: res.status, body: JSON.parse(text) as any };
}

async function rows(): Promise<any[]> {
  const res = await api('agents/connect');
  expect(res.status).toBe(200);
  return res.body.agents;
}

const rowOf = (all: any[], client: string, account: string | null = null) => all.find((r) => r.client === client && r.account === account);

// The fake claude is a shell script, and Windows never runs claude.
describe.skipIf(process.platform === 'win32')('the Connect buttons (GET and POST /api/agents/connect)', () => {
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'skeinwise-agent-connect-'));
    user = join(dir, 'user');
    home = join(dir, 'record');
    bin = join(dir, 'bin');
    calls = join(dir, 'claude-calls.txt');
    mkdirSync(bin);
    mkdirSync(join(user, '.claude-2'), { recursive: true });
    mkdirSync(join(user, '.claude-notes'));
    mkdirSync(join(user, '.cursor'));
    writeFileSync(join(user, '.claude.json'), '{"numStartups": 3}\n');
    writeFileSync(join(user, '.claude-2', '.claude.json'), '{"numStartups": 1}\n');
    fakeClaude(bin);
    expect(await main(['demo'], { out: () => undefined, err: () => undefined, env: { SKEINWISE_HOME: home } })).toBe(0);
    // No-AI, so no test ever reaches a model server, even one running on this machine.
    saveConfig(home, { ...loadConfig(home), engine: 'none' });
    env = { HOME: user, PATH: [bin, '/usr/bin', '/bin'].join(delimiter), CLAUDE_CALLS: calls };
    app = await startServer({ home, port: 0, webDir: null, scanRoot: user, env, connectDeps: { ...DEPS, claudeDirs: [] } });
  });

  afterAll(async () => {
    await app?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('lists every agent, and each Claude Code account that holds a config, before anything is connected', async () => {
    const all = await rows();
    expect(all.map((r) => [r.client, r.account])).toEqual([
      ['claude-code', null],
      ['claude-code', '.claude-2'],
      ['codex', null],
      ['cursor', null],
      ['claude-desktop', null],
    ]);
    expect(rowOf(all, 'claude-code')).toEqual({
      client: 'claude-code',
      label: 'Claude Code',
      account: null,
      accountDir: join('~', '.claude'),
      config: join('~', '.claude.json'),
      found: true,
      configured: false,
      problem: null,
      tokenState: 'missing',
      liveAs: null,
      agent: 'claude-code',
      allowed: null,
    });
    expect(rowOf(all, 'claude-code', '.claude-2')).toMatchObject({
      accountDir: join('~', '.claude-2'),
      config: join('~', '.claude-2', '.claude.json'),
      found: true,
      agent: 'claude-code-2',
    });
    expect(rowOf(all, 'codex')).toMatchObject({ found: false, config: join('~', '.codex', 'config.toml'), agent: 'codex' });
    expect(rowOf(all, 'cursor')).toMatchObject({ found: true, configured: false, config: join('~', '.cursor', 'mcp.json') });
    expect(rowOf(all, 'claude-desktop')).toMatchObject({ found: false, label: 'Claude desktop' });
    // Paths go out in ~/ form only.
    expect(JSON.stringify(all)).not.toContain(user);
  });

  it("connects the second account under its own name, and the first account's token keeps working", async () => {
    const first = await api('agents/connect', { client: 'claude-code' });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      client: 'claude-code',
      label: 'Claude Code',
      agent: 'claude-code',
      scope: 'read',
      replaced: false,
      config: join('~', '.claude.json'),
      written: true,
      account: null,
      row: { tokenState: 'live', configured: true, liveAs: null, allowed: { scope: 'read' } },
    });
    expect(first.body.backup).toMatch(/^~\/\.claude\.json\.skeinwise-backup-\d{8}T\d{6}Z$/);

    const second = await api('agents/connect', { client: 'claude-code', account: '.claude-2', write: true });
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({
      agent: 'claude-code-2',
      scope: 'write',
      replaced: false,
      config: join('~', '.claude-2', '.claude.json'),
      account: '.claude-2',
      row: { tokenState: 'live', agent: 'claude-code-2', allowed: { scope: 'write' } },
    });

    // claude ran once without CLAUDE_CONFIG_DIR and once with the second account's folder.
    const adds = readFileSync(calls, 'utf8').trim().split('\n').filter((l) => / mcp add /.test(l));
    expect(adds.map((l) => l.split(' ')[0])).toEqual(['-', join(user, '.claude-2')]);
    const access = readAccess(home);
    expect(Object.keys(access.agents).sort()).toEqual(['claude-code', 'claude-code-2']);
    const token = (file: string) => JSON.parse(readFileSync(file, 'utf8')).mcpServers.skeinwise.env.SKEINWISE_AGENT_TOKEN as string;
    expect(agentOfToken(access, token(join(user, '.claude.json')))).toBe('claude-code');
    expect(agentOfToken(access, token(join(user, '.claude-2', '.claude.json')))).toBe('claude-code-2');

    const all = await rows();
    expect(rowOf(all, 'claude-code').tokenState).toBe('live');
    expect(rowOf(all, 'claude-code', '.claude-2').tokenState).toBe('live');
  });

  it('says dead once the token is taken back, and names the holder of a token live under another name', async () => {
    denyAgent(home, 'claude-code-2');
    let row = rowOf(await rows(), 'claude-code', '.claude-2');
    expect(row).toMatchObject({ configured: true, tokenState: 'dead', allowed: null });

    // A second account set up before each had its own name holds the first account's token.
    const file = join(user, '.claude-2', '.claude.json');
    const data = JSON.parse(readFileSync(file, 'utf8'));
    data.mcpServers.skeinwise.env.SKEINWISE_AGENT_TOKEN = JSON.parse(readFileSync(join(user, '.claude.json'), 'utf8')).mcpServers.skeinwise.env.SKEINWISE_AGENT_TOKEN;
    writeFileSync(file, JSON.stringify(data));
    row = rowOf(await rows(), 'claude-code', '.claude-2');
    expect(row).toMatchObject({ tokenState: 'live', liveAs: 'claude-code', agent: 'claude-code-2' });
  });

  it('says missing for an entry without a token, elsewhere for one serving another record, and why a config cannot be read', async () => {
    const cursor = join(user, '.cursor', 'mcp.json');
    writeFileSync(cursor, JSON.stringify({ mcpServers: { skeinwise: { command: 'skeinwise', args: ['mcp'], env: { SKEINWISE_HOME: home } } } }));
    expect(rowOf(await rows(), 'cursor')).toMatchObject({ configured: true, tokenState: 'missing', problem: null });

    writeFileSync(cursor, JSON.stringify({ mcpServers: { skeinwise: { command: 'skeinwise', args: ['mcp'], env: { SKEINWISE_HOME: join(dir, 'other'), SKEINWISE_AGENT_TOKEN: 'swa_x' } } } }));
    expect(rowOf(await rows(), 'cursor')).toMatchObject({ configured: true, tokenState: 'elsewhere' });

    writeFileSync(cursor, '{ not json');
    const row = rowOf(await rows(), 'cursor');
    expect(row).toMatchObject({ configured: false, tokenState: 'missing' });
    expect(row.problem).toBe("isn't valid JSON");
    rmSync(cursor);
  });

  it('writes a Cursor config from the page, keeping a copy of the old one, and answers with live', async () => {
    writeFileSync(join(user, '.cursor', 'mcp.json'), '{"mcpServers": {"other": {"command": "x"}}}\n');
    const res = await api('agents/connect', { client: 'cursor' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ agent: 'cursor', config: join('~', '.cursor', 'mcp.json'), row: { tokenState: 'live', configured: true } });
    expect(res.body.backup).toMatch(/^~\/\.cursor\/mcp\.json\.skeinwise-backup-/);
    const written = JSON.parse(readFileSync(join(user, '.cursor', 'mcp.json'), 'utf8'));
    expect(Object.keys(written.mcpServers).sort()).toEqual(['other', 'skeinwise']);
  });

  it('refuses what the rows never offer, and changes nothing when it does', async () => {
    const before = readFileSync(join(home, 'agents.json'), 'utf8');
    for (const [body, said] of [
      [{ client: 'nope' }, /^Name the agent to connect/],
      [{}, /^Name the agent to connect/],
      [null, /^The body is not a JSON object$/],
      [{ client: 'cursor', account: '.claude-2' }, /^Only Claude Code has accounts here\.$/],
      [{ client: 'claude-code', account: '../record' }, /No Claude Code account ~\/\.\.\/record holds a \.claude\.json here\./],
      [{ client: 'claude-code', account: '.claude-notes' }, /No Claude Code account ~\/\.claude-notes /],
      [{ client: 'claude-code', account: 2 }, /^No Claude Code account holds/],
      [{ client: 'claude-code', write: 'yes' }, /^write is true or false\.$/],
    ] as const) {
      const res = await api('agents/connect', body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error).toMatch(said);
    }
    expect(readFileSync(join(home, 'agents.json'), 'utf8')).toBe(before);
  });

  it("answers 502 with claude's own words when claude refuses, and keeps agents.json and the old entry", async () => {
    const config = join(user, '.claude.json');
    const entry = readFileSync(config, 'utf8');
    const token = JSON.parse(entry).mcpServers.skeinwise.env.SKEINWISE_AGENT_TOKEN as string;
    const access = readFileSync(join(home, 'agents.json'), 'utf8');
    writeFileSync(`${calls}.fail`, '');
    try {
      const res = await api('agents/connect', { client: 'claude-code' });
      expect(res.status).toBe(502);
      expect(res.body.error).toBe('claude mcp add failed: boom: config locked. The Skeinwise entry in ~/.claude.json is as it was, and the token claude-code has still works.');
    } finally {
      rmSync(`${calls}.fail`);
    }
    // claude mcp remove ran before the add that failed; the entry came back from the copy kept beside the file.
    expect(readFileSync(join(home, 'agents.json'), 'utf8')).toBe(access);
    expect(readFileSync(config, 'utf8')).toBe(entry);
    expect(agentOfToken(readAccess(home), token)).toBe('claude-code');
    expect(rowOf(await rows(), 'claude-code').tokenState).toBe('live');
  });

  it("answers 409 for an agent its row didn't find, and writes nothing", async () => {
    expect(rowOf(await rows(), 'codex').found).toBe(false);
    const before = readFileSync(join(home, 'agents.json'), 'utf8');
    const res = await api('agents/connect', { client: 'codex', write: true });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/^Codex isn't on this computer, so there is nothing to connect\./);
    expect(readFileSync(join(home, 'agents.json'), 'utf8')).toBe(before);
    expect(existsSync(join(user, '.codex'))).toBe(false);
  });

  it('never sends a token or a token hash to the page', () => {
    const hashes = Object.values(readAccess(home).agents).map((a) => a.tokenHash);
    expect(hashes.length).toBeGreaterThan(0);
    expect(seen.length).toBeGreaterThan(10);
    for (const text of seen) {
      expect(text).not.toMatch(/swa_/);
      for (const hash of hashes) expect(text).not.toContain(hash);
    }
  });
});

describe.skipIf(process.platform === 'win32')('finding claude when it is not on PATH', () => {
  let scratch: string;
  beforeAll(async () => {
    scratch = mkdtempSync(join(tmpdir(), 'skeinwise-agent-connect-path-'));
    dir = scratch;
    user = join(scratch, 'user');
    home = join(scratch, 'record');
    calls = join(scratch, 'claude-calls.txt');
    mkdirSync(user);
    writeFileSync(join(user, '.claude.json'), '{}');
    expect(await main(['demo'], { out: () => undefined, err: () => undefined, env: { SKEINWISE_HOME: home } })).toBe(0);
  });
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  it("looks in the installers' folders after PATH, and says so plainly when it finds none", async () => {
    const local = join(user, '.local', 'bin');
    mkdirSync(local, { recursive: true });
    const base = { HOME: user, PATH: '/usr/bin:/bin', CLAUDE_CALLS: calls };
    await expect(connectFromPage(home, base, { client: 'claude-code' }, { ...DEPS, claudeDirs: [local] })).rejects.toThrow(UsageError);
    expect(readAccess(home).agents).toEqual({});
    fakeClaude(local);
    const done = await connectFromPage(home, base, { client: 'claude-code' }, { ...DEPS, claudeDirs: [local] });
    expect(done).toMatchObject({ agent: 'claude-code', row: { tokenState: 'live' } });
    expect(existsSync(calls)).toBe(true);
    // Without claudeDirs, ~/.local/bin is among the places looked in.
    rmSync(join(home, 'agents.json'));
    expect(await connectFromPage(home, base, { client: 'claude-code' }, DEPS)).toMatchObject({ row: { tokenState: 'live' } });
  });
});
