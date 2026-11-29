// Settings, AI agents: a Connect button for each agent, and for each Claude Code account, the server finds
// (src/server/agent-connect.ts). The button does what `skeinwise connect <agent> --yes` does. The page never sees a
// token: each row says whether the token in the agent's config still works, as the server worked it out.

import { useEffect, useRef, useState } from 'preact/hooks';
import { Check, Plug, RefreshCw, X } from 'lucide-preact';
import { message } from '../actions.ts';
import { api } from '../api.ts';
import type { ConnectRow, PageConnected } from '../types.ts';
import { Button, Segmented } from './common.tsx';
import { TokenOnly } from './TokenOnly.tsx';

type Scope = 'read' | 'write';

const SCOPES = [
  ['read', 'Read'],
  ['write', 'Read and write'],
] as const;

/** What the row says about the agent's token now, and how loudly. */
function state(r: ConnectRow): { text: string; tone: 'ok' | 'error' | 'warn' | null } {
  if (r.problem) return { text: `Its config ${r.config} ${r.problem}.`, tone: 'error' };
  switch (r.tokenState) {
    case 'live':
      return r.liveAs
        ? { text: `Connected, but with the token of ${r.liveAs}: Reconnect to give it one of its own.`, tone: 'warn' }
        : { text: `Connected: it ${r.allowed?.scope === 'write' ? 'reads and writes' : 'reads'} your record.`, tone: 'ok' };
    case 'dead':
      return { text: 'Its token was taken back or replaced: Reconnect.', tone: 'error' };
    case 'elsewhere':
      return { text: 'Set up for another Skeinwise record. Connect points it at this one.', tone: 'warn' };
    case 'missing':
      if (r.configured) return { text: 'Its Skeinwise entry has no token: Reconnect.', tone: 'error' };
      return { text: r.found ? 'Not connected.' : 'Not found on this computer.', tone: null };
  }
}

/** What an open session of the agent needs before it uses the new connection. */
export function reopenNote(r: { client: string; label: string }): string {
  if (r.client === 'claude-code') {
    return 'Open Claude Code sessions keep their old token until their Skeinwise server reconnects (/mcp, skeinwise, Reconnect) or the session restarts.';
  }
  if (r.client === 'claude-desktop') return 'Quit and reopen Claude.';
  return `Open ${r.label} sessions keep their old connection: start a new session.`;
}

function Row({ row, onConnected }: { row: ConnectRow; onConnected: (done: PageConnected) => void }) {
  // Read unless the agent writes already, so Reconnect never takes writing away unasked.
  const [scope, setScope] = useState<Scope>(row.allowed?.scope === 'write' ? 'write' : 'read');
  // Writing is asked about once per row; an agent that writes already was asked when it got that.
  const [writeOk, setWriteOk] = useState(row.allowed?.scope === 'write');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<PageConnected | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLLIElement>(null);
  const refocus = useRef(false);
  const id = `connect-${row.client}-${(row.account ?? 'default').replace(/[^a-z0-9]+/gi, '-')}`;
  const now = state(row);
  const name = row.account ? `${row.label} (${row.accountDir})` : row.label;

  // The question takes focus while it shows; answered, focus goes back to the choice it came from.
  useEffect(() => {
    if (asking) box.current?.querySelector<HTMLElement>('.connect-confirm button')?.focus();
    else if (refocus.current) {
      refocus.current = false;
      box.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
    }
  }, [asking, scope]);

  const choose = (next: Scope) => {
    if (next === 'write' && !writeOk) {
      setAsking(true);
      return;
    }
    setAsking(false);
    setScope(next);
  };
  const answer = (yes: boolean) => {
    refocus.current = true;
    if (yes) {
      setWriteOk(true);
      setScope('write');
    }
    setAsking(false);
  };

  const connect = async () => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const result = await api.post<PageConnected>('agents/connect', { client: row.client, account: row.account, write: scope === 'write' });
      setDone(result);
      onConnected(result);
    } catch (e) {
      setError(message(e));
    }
    setBusy(false);
  };

  return (
    <li ref={box}>
      <div class="connect-head">
        <span class="connect-name" id={`${id}-name`}>
          {row.label}
          {row.account && <span class="soft"> · {row.accountDir}</span>}
        </span>
        {/* Paths and messages come from the agent's own files: shown as text, never as markup. */}
        <span class={`small${now.tone === 'ok' ? ' ok-text' : now.tone === 'error' ? ' error-text' : now.tone === 'warn' ? ' warn-text' : ' soft'}`} id={`${id}-state`}>
          {now.text}
        </span>
      </div>
      <p class="soft small connect-where">
        {row.accountDir && !row.account ? `Account ${row.accountDir} · ` : ''}
        Config {row.config}
      </p>
      <div class="connect-actions">
        <Segmented<Scope> label={`What ${name} may do`} options={SCOPES} value={scope} onChange={choose} />
        <Button
          icon={row.configured ? RefreshCw : Plug}
          kind="primary"
          small
          disabled={busy || asking || !row.found}
          aria-describedby={`${id}-name ${id}-state`}
          onClick={() => void connect()}
        >
          {busy ? 'Connecting…' : row.configured ? 'Reconnect' : 'Connect'}
        </Button>
      </div>
      {asking && (
        <div class="connect-confirm" role="group" aria-labelledby={`${id}-ask`}>
          <p id={`${id}-ask`}>
            Let {row.label} change your record? It could write notes of its own, add lines to today’s daily note and tag
            entries. Each change is saved under its name as a new version, and nothing of yours is overwritten.
          </p>
          <div class="connect-actions">
            <Button icon={Check} kind="primary" small onClick={() => answer(true)}>
              Yes, let it write
            </Button>
            <Button icon={X} small onClick={() => answer(false)}>
              Keep it to reading
            </Button>
          </div>
        </div>
      )}
      <div role="status">
        {done && (
          <div class="connect-done">
            <p>
              Connected as {done.agent}, to {done.scope === 'write' ? 'read and write' : 'read'}.
              {done.replaced ? ' The token it had before has stopped working.' : ''}
            </p>
            <p class="soft small">
              {done.backup ? (
                <>
                  Its config as it was is kept at <code>{done.backup}</code>.
                </>
              ) : (
                'It had no config file before, so there was nothing to copy.'
              )}
            </p>
            <p class="soft small">{reopenNote(done)}</p>
          </div>
        )}
      </div>
      {error && (
        <p class="error-text small" role="alert">
          Not connected: {error}
        </p>
      )}
    </li>
  );
}

/** Every agent Skeinwise can connect, each with its token's state and a Connect or Reconnect button. */
export function ConnectAgents() {
  const [rows, setRows] = useState<ConnectRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.get<{ agents: ConnectRow[] }>('agents/connect').then(
      (r) => setRows(r.agents),
      (e) => setError(message(e)),
    );
  }, []);
  const key = (r: { client: string; account: string | null }) => `${r.client}:${r.account ?? ''}`;
  const replace = (done: PageConnected) => setRows((now) => now && now.map((r) => (key(r) === key(done.row) ? done.row : r)));

  return (
    <section class="connect-agents" aria-labelledby="connect-agents-h">
      <h4 id="connect-agents-h">Give an agent your record</h4>
      <p class="soft small">
        Connect gives the agent a token of its own and sets it up to start Skeinwise, keeping a copy of its config file
        first. Reconnect gives it a new token, and the old one stops working.
      </p>
      {error ? (
        <p class="set-note" role="alert">
          Couldn’t check the agents: {error}
        </p>
      ) : !rows ? (
        <p class="soft">Checking the agents…</p>
      ) : (
        <TokenOnly>
          <ul>
            {rows.map((r) => (
              <Row key={key(r)} row={r} onConnected={replace} />
            ))}
          </ul>
        </TokenOnly>
      )}
    </section>
  );
}
