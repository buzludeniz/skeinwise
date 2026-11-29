// The page's side of remembered browsers. The server's side, and the rule that no key or its hash reaches the page, are
// in test/server/browsers.test.ts; these read the components' source, as the other Settings tests do, since the web
// app's behaviour is checked by the e2e runs.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const web = (...parts: string[]) => readFileSync(join(import.meta.dirname, '..', '..', 'web', 'src', ...parts), 'utf8');
const settings = web('ui', 'Settings.tsx');
const browsers = web('ui', 'Browsers.tsx');
const MARKUP = /dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML/;

/** A colour or a font of its own, where the theme's variables should be. */
const OWN_LOOK = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|font-family/i;

describe('remembered browsers in Settings', () => {
  it('have a group of their own after Backup', () => {
    const groups = /const GROUPS = \[([^\]]*)\]/.exec(settings)![1]!;
    expect(groups.indexOf("'Browsers'")).toBeGreaterThan(groups.indexOf("'Backup'"));
    expect(settings).toMatch(/<Group title="Browsers">\s*<RememberedBrowsers \/>\s*<\/Group>/);
  });

  it('forget one browser or all of them, by their routes', () => {
    expect(browsers).toContain("api.get<{ browsers: Browser[] }>('browsers')");
    expect(browsers).toContain('`browsers/${b.id}/forget`');
    expect(browsers).toContain("'browsers/forget'");
    expect(browsers).toContain("api.post('browser/remember')");
    expect(browsers).toContain('Forget all');
    expect(browsers).toContain("b.current ? 'This browser' : 'Another browser'");
  });

  it('list and offer Remember only on a page that came in with the token', () => {
    expect(browsers).toContain('return hasToken() ? <AllBrowsers /> : <ThisBrowser />;');
    const all = browsers.slice(browsers.indexOf('function AllBrowsers('));
    expect(all).toContain('{!current && (');
    expect(all).toContain('Remember this browser for 30 days');
  });

  it("show a page on this browser's key only this browser, with Forget, and the rest disabled", () => {
    const mine = browsers.slice(browsers.indexOf('function ThisBrowser('), browsers.indexOf('function AllBrowsers('));
    expect(mine).toContain("api.get<{ browser: Browser | null }>('browser')");
    expect(mine).toContain("await api.post('browser/forget');");
    expect(mine).not.toContain("'browsers");
    expect(mine).toMatch(/<TokenOnly>\s*<div class="row">\s*<Button icon=\{Trash2\}>Forget the other browsers<\/Button>/);
    expect(mine).toContain('It needs the address skeinwise serve printed, or skeinwise open, from now on.');
  });

  it('say what remembering trades', () => {
    expect(browsers).toContain('Anyone using this computer’s account in that browser can open it too.');
  });

  it('put nothing into the page as markup', () => {
    expect(browsers).not.toMatch(MARKUP);
  });

  it('take their look from the theme variables', () => {
    const css = web('styles.css');
    const own = [...css.matchAll(/(?:^|\n)(\.browser-list[^{}\n]*)\{([^}]*)\}/g)].map((m) => m[2]!);
    expect(own.length).toBeGreaterThan(1);
    for (const body of own) expect(body).not.toMatch(OWN_LOOK);
  });
});

describe('the offer to remember this browser', () => {
  it('comes only after a page opened with the token, and never for one remembered already', () => {
    const offer = browsers.slice(browsers.indexOf('export async function offerToRemember('), browsers.indexOf('export function RememberedBrowsers('));
    expect(offer).toContain('if (!hasToken()) return;');
    expect(offer).toContain('if (browsers.some((b) => b.current)) return;');
    expect(offer).toContain('Remember this browser for 30 days?');
    expect(offer).toContain("label: 'Remember'");
  });

  it('waits for the record to open, and leaves seed views and clips alone', () => {
    const main = web('main.tsx');
    expect(main).toContain('.then(() => (seed || clip ? undefined : offerAfterBoot()));');
    expect(main).toContain('if (s.ready && !s.fatal && !s.locked) await offerToRemember();');
  });
});

describe("the Can't open the record message", () => {
  it('says to open the address skeinwise serve printed, or run skeinwise open', () => {
    expect(web('actions.ts')).toContain(
      'This browser needs the address skeinwise serve printed, with its token. Open that address, or run skeinwise open in a terminal and it opens it for you.',
    );
  });
});

describe('what only the token may change, on a page without it', () => {
  const tokenOnly = web('ui', 'TokenOnly.tsx');
  const connect = web('ui', 'ConnectAgents.tsx');
  const app = web('App.tsx');

  it('shows the same line the server answers with, and disables what it wraps', async () => {
    const { TOKEN_ONLY } = await import('../../src/server/app.ts');
    expect(TOKEN_ONLY).toBe('To change this, open Skeinwise with `skeinwise open`.');
    expect(tokenOnly).toContain('To change this, open Skeinwise with <code>skeinwise open</code>.');
    expect(tokenOnly).toContain('if (hasToken()) return <>{children}</>;');
    expect(tokenOnly).toContain('<fieldset class="token-only" disabled>');
  });

  it('wraps Connect, the model, the usage cap, exclusions and Unlock', () => {
    expect(connect).toMatch(/<TokenOnly>\s*<ul>\s*\{rows\.map/);
    expect(settings).toMatch(/<Group title="AI model">\s*<TokenOnly>\s*<Model config=\{config\} \/>\s*<LiveSettings config=\{config\} \/>\s*<\/TokenOnly>/);
    expect(settings).toMatch(/<Group title="Usage cap">\s*<TokenOnly>\s*<Field/);
    expect(settings).toMatch(/<Group title="Exclusions">\s*<TokenOnly>/);
    const lock = app.slice(app.indexOf('function LockScreen('), app.indexOf('function Fatal('));
    expect(lock).toMatch(/<TokenOnly>\s*<button[\s\S]*<span>Unlock<\/span>\s*<\/button>\s*<\/TokenOnly>/);
  });

  it('waits for the token before the page draws, so nothing shows disabled by mistake', () => {
    const main = web('main.tsx');
    expect(main.indexOf('void initToken()')).toBeLessThan(main.indexOf('render(<App />'));
  });

  it('take their look from the theme variables', () => {
    const css = web('styles.css');
    const own = [...css.matchAll(/(?:^|\n)(\.token-only[^{}\n]*)\{([^}]*)\}/g)].map((m) => m[2]!);
    expect(own.length).toBe(3);
    for (const body of own) expect(body).not.toMatch(OWN_LOOK);
  });
});
