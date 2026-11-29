// The page's side of the Connect buttons and of remembered browsers. The server's side, and the rule that no token, key
// or hash reaches the page, are in test/server/agent-connect.test.ts and test/server/browsers.test.ts; these read the
// components' source, as the other Settings tests do, since the web app's behaviour is checked by the e2e runs.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const web = (...parts: string[]) => readFileSync(join(import.meta.dirname, '..', '..', 'web', 'src', ...parts), 'utf8');
const settings = web('ui', 'Settings.tsx');
const MARKUP = /dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML/;

/** The bodies of the stylesheet's rules whose selector starts with `prefix`. */
function rules(prefix: string): string[] {
  const css = web('styles.css');
  return [...css.matchAll(/(?:^|\n)([.#][^{}\n]*)\{([^}]*)\}/g)].filter((m) => m[1]!.trim().startsWith(prefix)).map((m) => m[2]!);
}

/** A colour or a font of its own, where the theme's variables should be. */
const OWN_LOOK = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|font-family/i;

describe('the Connect rows', () => {
  const connect = web('ui', 'ConnectAgents.tsx');

  it('sit in Settings under AI agents, with the terminal command kept beside them', () => {
    const agents = settings.slice(settings.indexOf('function Agents('), settings.indexOf('function Model('));
    expect(agents).toContain('<ConnectAgents />');
    expect(agents).toContain('<code>skeinwise connect claude-code</code>');
    expect(connect).toContain('Give an agent your record');
  });

  it('connect one row the way connect --yes does, read unless write was chosen', () => {
    expect(connect).toContain("api.get<{ agents: ConnectRow[] }>('agents/connect')");
    expect(connect).toContain("api.post<PageConnected>('agents/connect', { client: row.client, account: row.account, write: scope === 'write' })");
    expect(connect).toContain("useState<Scope>(row.allowed?.scope === 'write' ? 'write' : 'read')");
    expect(connect).toContain("row.configured ? 'Reconnect' : 'Connect'");
  });

  it('ask once, in plain words, before an agent may write', () => {
    expect(connect).toContain("if (next === 'write' && !writeOk) {");
    expect(connect).toContain('Let {row.label} change your record?');
    expect(connect).toContain('Yes, let it write');
    expect(connect).toContain('Keep it to reading');
  });

  it("say what each token state means, and where the config's copy went", () => {
    for (const text of [
      'Its token was taken back or replaced: Reconnect.',
      'Set up for another Skeinwise record.',
      'Not connected.',
      'Not found on this computer.',
      'Connected, but with the token of ${r.liveAs}',
    ]) {
      expect(connect).toContain(text);
    }
    expect(connect).toContain('Its config as it was is kept at <code>{done.backup}</code>.');
  });

  it('tell open sessions what they need to pick the new connection up', () => {
    expect(connect).toContain(
      'Open Claude Code sessions keep their old token until their Skeinwise server reconnects (/mcp, skeinwise, Reconnect) or the session restarts.',
    );
    expect(connect).toContain("'Quit and reopen Claude.'");
    expect(connect).toContain('`Open ${r.label} sessions keep their old connection: start a new session.`');
  });

  it('put nothing from an agent file into the page as markup', () => {
    expect(connect).not.toMatch(MARKUP);
  });

  it('take their look from the theme variables', () => {
    const own = rules('.connect-');
    expect(own.length).toBeGreaterThan(5);
    for (const body of own) expect(body).not.toMatch(OWN_LOOK);
  });
});
