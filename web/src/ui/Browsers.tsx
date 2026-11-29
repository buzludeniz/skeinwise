// Remembered browsers (src/server/browsers.ts): the offer to remember this one after the page opens with the token, and
// Settings' list of the ones remembered, with Forget for each and Forget all. The key itself lives in an HttpOnly
// cookie: the page never reads it, and the server never sends it or its hash in a body.
//
// Only the token lists the remembered browsers or forgets another one (src/server/app.ts, COOKIE_ROUTES). A page that
// came in on this browser's key alone shows this browser, with Forget, and the rest disabled with the way to the token.

import { useEffect, useState } from 'preact/hooks';
import { KeyRound, Trash2 } from 'lucide-preact';
import { message, toast } from '../actions.ts';
import { api, hasToken } from '../api.ts';
import { fmtDate } from '../format.ts';
import type { Browser } from '../types.ts';
import { Button } from './common.tsx';
import { TokenOnly } from './TokenOnly.tsx';

const REMEMBERED = 'This browser now opens your record for 30 days, without the address.';

/** Remembers this browser. Only a page opened with the token can, so the server refuses one that came in on its key. */
async function remember(): Promise<Browser[]> {
  await api.post('browser/remember');
  return (await api.get<{ browsers: Browser[] }>('browsers')).browsers;
}

/**
 * After the page opens with the token, offers once to remember this browser, unless it is remembered already. A
 * browsers.json that can't be read, or anything else that fails here, just leaves the offer out.
 */
export async function offerToRemember(): Promise<void> {
  if (!hasToken()) return;
  let browsers: Browser[];
  try {
    browsers = (await api.get<{ browsers: Browser[] }>('browsers')).browsers;
  } catch {
    return;
  }
  if (browsers.some((b) => b.current)) return;
  toast('Remember this browser for 30 days? It then opens your record without the address skeinwise serve printed.', {
    action: {
      label: 'Remember',
      run: () =>
        remember().then(
          () => toast(REMEMBERED, { tone: 'ok' }),
          (e) => toast(`Not remembered: ${message(e)}`, { tone: 'error' }),
        ),
    },
  });
}

const TRADE = (
  <p class="set-note">
    A remembered browser opens your record at its address without the token, until its 30 days end or you forget it
    here. Anyone using this computer’s account in that browser can open it too.
  </p>
);

/** Settings, Browsers: with the token, every remembered browser; without it, this one. */
export function RememberedBrowsers() {
  return hasToken() ? <AllBrowsers /> : <ThisBrowser />;
}

/** On a page that came in on this browser's key: this browser, and Forget, which the key may do to itself. */
function ThisBrowser() {
  const [browser, setBrowser] = useState<Browser | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get<{ browser: Browser | null }>('browser').then(
      (r) => setBrowser(r.browser),
      (e) => setError(message(e)),
    );
  }, []);
  const forget = async () => {
    setBusy(true);
    try {
      await api.post('browser/forget');
      setBrowser(null);
      toast('Forgot this browser. It needs the address skeinwise serve printed, or skeinwise open, from now on.', { tone: 'ok' });
    } catch (e) {
      toast(message(e), { tone: 'error' });
    }
    setBusy(false);
  };
  return (
    <>
      {error ? (
        <p class="set-note" role="alert">
          Couldn’t read this browser: {error}
        </p>
      ) : browser === undefined ? (
        <p class="soft">Reading this browser…</p>
      ) : browser ? (
        <ul class="browser-list">
          <li>
            <span id="browser-this">This browser</span>
            <span class="soft small">
              Remembered {fmtDate(browser.created)} · until {fmtDate(browser.expires)}
            </span>
            <Button small disabled={busy} aria-describedby="browser-this" onClick={() => void forget()}>
              Forget
            </Button>
          </li>
        </ul>
      ) : (
        <p class="soft small">This browser isn’t remembered.</p>
      )}
      <TokenOnly>
        <div class="row">
          <Button icon={Trash2}>Forget the other browsers</Button>
        </div>
      </TokenOnly>
      {TRADE}
    </>
  );
}

/** On a page with the token: the remembered browsers, newest first. */
function AllBrowsers() {
  const [browsers, setBrowsers] = useState<Browser[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get<{ browsers: Browser[] }>('browsers').then(
      (r) => setBrowsers(r.browsers),
      (e) => setError(message(e)),
    );
  }, []);

  const run = async (call: () => Promise<Browser[]>, done: string) => {
    setBusy(true);
    try {
      setBrowsers(await call());
      setError(null);
      toast(done, { tone: 'ok' });
    } catch (e) {
      toast(message(e), { tone: 'error' });
    }
    setBusy(false);
  };
  const forget = (b: Browser) =>
    run(
      async () => (await api.post<{ browsers: Browser[] }>(`browsers/${b.id}/forget`)).browsers,
      `Forgot ${b.current ? 'this browser' : `the browser remembered on ${fmtDate(b.created)}`}.`,
    );
  const forgetAll = () =>
    run(async () => (await api.post<{ browsers: Browser[] }>('browsers/forget')).browsers, 'Forgot every remembered browser.');

  const current = browsers?.some((b) => b.current) ?? false;
  return (
    <>
      {error ? (
        <p class="set-note" role="alert">
          Couldn’t read the remembered browsers: {error}
        </p>
      ) : !browsers ? (
        <p class="soft">Reading the remembered browsers…</p>
      ) : browsers.length ? (
        <ul class="browser-list">
          {browsers.map((b) => (
            <li key={b.id}>
              <span id={`browser-${b.id}`}>{b.current ? 'This browser' : 'Another browser'}</span>
              <span class="soft small">
                Remembered {fmtDate(b.created)} · until {fmtDate(b.expires)}
              </span>
              <Button small disabled={busy} aria-describedby={`browser-${b.id}`} onClick={() => void forget(b)}>
                Forget
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p class="soft small">No browser is remembered: each one needs the address skeinwise serve printed.</p>
      )}
      <div class="row">
        {!current && (
          <Button icon={KeyRound} disabled={busy} onClick={() => void run(remember, REMEMBERED)}>
            Remember this browser for 30 days
          </Button>
        )}
        {!!browsers?.length && (
          <Button icon={Trash2} disabled={busy} onClick={() => void forgetAll()}>
            Forget all
          </Button>
        )}
      </div>
      {TRADE}
    </>
  );
}
