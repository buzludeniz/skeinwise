// Remembered browsers: a browser the person chose to remember opens the record without the address `skeinwise serve`
// printed, for 30 days. It holds a random key in an HttpOnly cookie; the record folder keeps only the key's SHA-256, in
// browsers.json (owner-only), apart from the run token, so a restart, with or without --keep-token, forgets nothing.
//
// The cookie is an extra way in, so app.ts holds it to more than the token header: a request on the cookie must show it
// came from this page, and it reaches only the routes app.ts lists in COOKIE_ROUTES, which read and use the record but
// never change who can reach it. See docs/security.md for what remembering trades.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { replaceOwnerOnly } from './token.ts';

export const REMEMBER_DAYS = 30;
const MAX_AGE = REMEMBER_DAYS * 24 * 60 * 60;
const KEY = /^[0-9a-f]{64}$/;
const ID = /^[0-9a-f]{16}$/;

/** What browsers.json keeps of one browser: never the key itself. */
interface Kept {
  /** A public name for it, so the page can forget one; it opens nothing. */
  id: string;
  /** The key's SHA-256, hex. */
  hash: string;
  created: string;
  expires: string;
}

/** A remembered browser as the page sees it. */
export interface Browser {
  id: string;
  created: string;
  expires: string;
  /** The browser that asked. */
  current: boolean;
}

/**
 * The cookie's name, one per record folder. Browsers send a 127.0.0.1 cookie to every port there, so two Skeinwise
 * servers for two records each need their own name, or remembering one would replace the other's key. The folder,
 * not the port, names it, since serve moves to the next port when 7319 is taken.
 */
export function cookieName(home: string): string {
  return `skeinwise_browser_${recordId(home)}`;
}

/**
 * A short public name for a record folder: the first 12 hex of its path's SHA-256. It names the cookie, and GET
 * /api/identity answers with it, so `skeinwise open` can tell its own record's server from anything else on the port.
 */
export function recordId(home: string): string {
  return createHash('sha256').update(resolve(home)).digest('hex').slice(0, 12);
}

/** The Set-Cookie header that hands the browser its key. */
export function rememberCookie(home: string, key: string): string {
  return `${cookieName(home)}=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${MAX_AGE}`;
}

/** The Set-Cookie header that takes the key back from a forgotten browser. */
export function forgetCookie(home: string): string {
  return `${cookieName(home)}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
}

function file(home: string): string {
  return join(home, 'browsers.json');
}

function hashKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

/** The kept browsers. No file is none; a file that can't be read throws, so nothing is let in on a guess. */
function readKept(home: string): Kept[] {
  let text: string;
  try {
    text = readFileSync(file(home), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  let data: { browsers?: unknown } | null;
  try {
    data = JSON.parse(text) as { browsers?: unknown } | null;
  } catch {
    // Not the parser's own message: it quotes the file.
    throw new Error("browsers.json in the record folder isn't valid JSON. Remove it: every remembered browser then needs skeinwise open again.");
  }
  if (!Array.isArray(data?.browsers)) throw new Error('browsers.json has no list of browsers');
  return data.browsers.filter(isKept);
}

function isKept(value: unknown): value is Kept {
  const b = value as Partial<Kept> | null;
  return (
    !!b && typeof b === 'object' && ID.test(b.id ?? '') && KEY.test(b.hash ?? '') && typeof b.created === 'string' && typeof b.expires === 'string'
  );
}

function writeKept(home: string, kept: Kept[]): void {
  replaceOwnerOnly(file(home), `${JSON.stringify({ browsers: kept }, null, 2)}\n`);
}

const live = (b: Kept, now: Date) => Date.parse(b.expires) > now.getTime();

/** Remembers a new browser for 30 days: the key goes to the browser once, and only its hash stays here. */
export function rememberBrowser(home: string, now: Date): { key: string; browser: Browser } {
  const key = randomBytes(32).toString('hex');
  const kept: Kept = {
    id: randomBytes(8).toString('hex'),
    hash: hashKey(key),
    created: now.toISOString(),
    expires: new Date(now.getTime() + MAX_AGE * 1000).toISOString(),
  };
  // Expired keys go as the file is written anyway.
  writeKept(home, [...readKept(home).filter((b) => live(b, now)), kept]);
  return { key, browser: { id: kept.id, created: kept.created, expires: kept.expires, current: true } };
}

/** Every value the Cookie header gives this record's cookie: a browser may send more than one. */
function keysIn(home: string, header: string | undefined): string[] {
  if (!header) return [];
  const name = cookieName(home);
  return header
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`))
    .map((part) => part.slice(name.length + 1));
}

/**
 * The remembered, unexpired browser whose key the Cookie header holds, or null. Hashes are compared in constant time.
 * A browsers.json that can't be read lets no one in this way; the token header still works.
 */
export function browserOfCookie(home: string, header: string | undefined, now: Date): { id: string } | null {
  const keys = keysIn(home, header).filter((k) => KEY.test(k));
  if (!keys.length) return null;
  let kept: Kept[];
  try {
    kept = readKept(home);
  } catch {
    return null;
  }
  for (const key of keys) {
    const hash = Buffer.from(hashKey(key), 'hex');
    const found = kept.find((b) => timingSafeEqual(Buffer.from(b.hash, 'hex'), hash));
    if (found && live(found, now)) return { id: found.id };
  }
  return null;
}

/** The remembered browsers that haven't expired, newest first, marking the one that asked. */
export function listBrowsers(home: string, now: Date, currentId: string | null): Browser[] {
  return readKept(home)
    .filter((b) => live(b, now))
    .sort((a, b) => b.created.localeCompare(a.created))
    .map((b) => ({ id: b.id, created: b.created, expires: b.expires, current: b.id === currentId }));
}

/** Forgets one browser; false when there is none by that id. */
export function forgetBrowser(home: string, id: string, now: Date): boolean {
  const kept = readKept(home);
  if (!kept.some((b) => b.id === id)) return false;
  writeKept(home, kept.filter((b) => b.id !== id && live(b, now)));
  return true;
}

/** Forgets every browser. It reads nothing first, so it also clears a file that can't be read. */
export function forgetAllBrowsers(home: string): void {
  writeKept(home, []);
}
