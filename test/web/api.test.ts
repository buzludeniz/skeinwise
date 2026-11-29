// L9, the page's side: the token lives in the page's memory only, never in storage, and leaves the address bar. It
// comes in the #fragment `skeinwise serve` prints, or as a one-time ?code= from `skeinwise open`, traded at /api/code.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keyShaped } from '../samples.ts';

const TOKEN = keyShaped('0123456789abcdef', '0123456789abcdef', '0123456789abcdef', '0123456789abcdef');
let stored: Map<string, string>;
let replaced: string[];

function page(hash: string, search = '') {
  stored = new Map([['skeinwise.token', keyShaped('fedcba9876543210'.repeat(4))]]);
  replaced = [];
  vi.stubGlobal('location', { hash, pathname: '/', search });
  vi.stubGlobal('history', { replaceState: (_s: unknown, _t: string, url: string) => replaced.push(url) });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
  });
}

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

describe('the page token (L9)', () => {
  it('takes the token from the address, clears it there, and stores it nowhere', async () => {
    page(`#token=${TOKEN}`);
    const { api, hasToken, initToken } = await import('../../web/src/api.ts');
    expect(hasToken()).toBe(false);
    expect(await initToken()).toBe(TOKEN);
    expect(hasToken()).toBe(true);
    expect(replaced).toEqual(['/']);
    expect(stored.size).toBe(0);
    const sent: Record<string, string>[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: { headers: Record<string, string> }) => {
      sent.push(init.headers);
      return new Response('{}', { status: 200 });
    });
    await api.get('status');
    expect(sent[0]!['X-Skeinwise-Token']).toBe(TOKEN);
  });

  it('has no token after a reload, and drops one an older build stored', async () => {
    page('');
    const { hasToken, initToken } = await import('../../web/src/api.ts');
    expect(await initToken()).toBeNull();
    // A remembered browser's cookie may still open the record, but this page can't remember it again.
    expect(hasToken()).toBe(false);
    expect(stored.has('skeinwise.token')).toBe(false);
    expect(replaced).toEqual([]);
  });

  it('trades a one-time code for the token, and takes the code out of the address bar first', async () => {
    const code = 'c0de'.repeat(16);
    page('#view', `?code=${code}&entry=3`);
    const sent: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      sent.push({ url, init });
      // The code is gone from the address before the trade goes out.
      expect(replaced).toEqual(['/?entry=3#view']);
      return new Response(JSON.stringify({ token: TOKEN }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const { codeRefused, hasToken, initToken } = await import('../../web/src/api.ts');
    expect(await initToken()).toBe(TOKEN);
    expect(hasToken()).toBe(true);
    expect(codeRefused()).toBeNull();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('/api/code');
    expect(sent[0]!.init.method).toBe('POST');
    expect(JSON.parse(sent[0]!.init.body as string)).toEqual({ code });
    expect(stored.size).toBe(0);
  });

  it('opens without the token when the code has run out, and says why', async () => {
    page('', `?code=${'c0de'.repeat(16)}`);
    vi.stubGlobal(
      'fetch',
      async () => new Response(JSON.stringify({ error: 'This address worked once and has run out. Run skeinwise open again.' }), { status: 403 }),
    );
    const { codeRefused, hasToken, initToken } = await import('../../web/src/api.ts');
    expect(await initToken()).toBeNull();
    expect(hasToken()).toBe(false);
    expect(codeRefused()).toBe('This address worked once and has run out. Run skeinwise open again.');
    expect(replaced).toEqual(['/']);
  });
});
