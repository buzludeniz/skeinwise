// What only the run token may change (src/server/app.ts, COOKIE_ROUTES): connecting agents, unlocking, quitting, the
// model and where words go, the usage cap, exclusions, a source's status, Live capture, bringing back a thread marked
// not mine, and the other remembered browsers. A page that came in on a remembered browser's key alone shows them,
// disabled, with the way back to the token. The server refuses them anyway; this only says so before a click.

import type { ComponentChildren } from 'preact';
import { hasToken } from '../api.ts';

/** The one line a token-only part shows on a page without the token. */
export function TokenOnlyNote() {
  return (
    <p class="token-only-note">
      To change this, open Skeinwise with <code>skeinwise open</code>.
    </p>
  );
}

/** Its children as they are with the token; without it, the line and the children disabled. */
export function TokenOnly({ children }: { children: ComponentChildren }) {
  if (hasToken()) return <>{children}</>;
  return (
    <fieldset class="token-only" disabled>
      <TokenOnlyNote />
      {children}
    </fieldset>
  );
}
