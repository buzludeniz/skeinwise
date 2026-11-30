// The Neural view (web/src/views/NeuralView.tsx, web/src/neural/) on the e2e record: the Brain opens on it, a search
// lights its nerves and fills the inspector with the matches, an entry opens in the Reader, "Reduce transparency" makes
// its panels solid, the switch goes to the Graph and back with the controls in the same places, a new entry shows as a
// spark, Pause beside Fit holds the motion (and Reduce motion starts it paused), the camera stays where a drag or a zoom
// put it until Fit, a lost graphics context stops the drawing behind its card, and a browser without WebGL2 gets a card
// that offers the Graph.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect as baseExpect, type Page, test } from '@playwright/test';
import { runFolder } from './run.ts';

const expect = baseExpect.configure({ timeout: 30_000 });

/** What the scene leaves on the page for tests and measuring (web/src/neural/scene.ts). */
interface Hook {
  ready: boolean;
  stats(): {
    triangles: number;
    shown: number;
    figure: 'z-anatomy' | 'built';
    frames: number;
    paused: boolean;
    still: boolean;
    seconds: number;
    turning: boolean;
    framing: boolean;
    distance: number;
  };
}

const token = () => readFileSync(join(runFolder(), 'home', 'token'), 'utf8').trim();

const stats = (page: Page) => page.evaluate(() => (window as unknown as { skeinwiseNeural: Hook }).skeinwiseNeural.stats());

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

async function openNeural(page: Page, seed = 'neural', extra = ''): Promise<void> {
  await page.goto(`/?seedview=${seed}${extra}#token=${token()}`);
  await expect(page.locator('.neural-view canvas')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { skeinwiseNeural?: Hook }).skeinwiseNeural?.ready ?? false)).toBe(true);
}

// For the motion and camera tests: adaptive quality off, so the software renderer draws the figure moving rather than
// standing still, and the built figure, which it draws about twice as fast as the anatomy at full quality.
const MOVING = '&adaptive=0&figure=built';

const glass = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => {
    const cs = getComputedStyle(el);
    return { backdrop: cs.backdropFilter || cs.getPropertyValue('-webkit-backdrop-filter'), background: cs.backgroundColor };
  });

test('opens the Brain on the Neural view, with its areas and nerves named', async ({ page }) => {
  const errors = watchErrors(page);
  await openNeural(page);
  const view = page.getByRole('region', { name: 'Brain, Neural view' });
  await expect(view.getByRole('heading', { name: 'Neural', level: 1 })).toBeAttached();
  await expect(view.getByText(/\d+ entries in \d+ areas?/)).toBeVisible();
  await expect(view.getByRole('radiogroup', { name: 'View' }).getByRole('radio', { name: 'Neural' })).toHaveAttribute('aria-checked', 'true');
  // The canvas names what it draws; the drawn labels have a list beside them for a screen reader.
  await expect(view.locator('canvas')).toHaveAttribute('aria-label', /as a nervous system/);
  await expect(page.locator('.neural-labels text.nl-area').first()).toBeAttached();
  await expect(page.locator('.neural-labels text.nl-nerve').first()).toBeAttached();
  await expect(view.locator('.sr-only').getByRole('heading', { name: 'Nerves' })).toBeAttached();
  const stats = await page.evaluate(() => (window as unknown as { skeinwiseNeural: Hook }).skeinwiseNeural.stats());
  expect(stats.triangles).toBeGreaterThan(10_000);
  expect(stats.shown).toBeGreaterThan(0);
  // The figure is the Z-Anatomy model (public/models), fetched and read without a warning.
  expect(stats.figure).toBe('z-anatomy');
  // Its credit, as CC BY-SA 4.0 asks: the source, the licence and what was changed.
  await expect(view.getByRole('link', { name: 'Z-Anatomy' })).toHaveAttribute('href', 'https://www.z-anatomy.com');
  await expect(view.getByRole('link', { name: 'CC BY-SA 4.0' })).toHaveAttribute('href', 'https://creativecommons.org/licenses/by-sa/4.0/');
  const changes = await page.request.get('/models/LICENSE.txt');
  expect(await changes.text()).toContain('Parts removed');
  expect(errors).toEqual([]);
});

test('draws the built figure when asked, or when the model cannot be had', async ({ page }) => {
  const errors = watchErrors(page);
  await openNeural(page, 'neural', '&figure=built');
  expect(await page.evaluate(() => (window as unknown as { skeinwiseNeural: Hook }).skeinwiseNeural.stats().figure)).toBe('built');
  // Without the query, a model that will not load (here a 404) falls back to the built figure too.
  await page.route('**/models/nervous-system.glb.gz', (route) => route.fulfill({ status: 404, body: '' }));
  await openNeural(page);
  expect(await page.evaluate(() => (window as unknown as { skeinwiseNeural: Hook }).skeinwiseNeural.stats().figure)).toBe('built');
  await expect(page.locator('.neural-labels text.nl-nerve').first()).toBeAttached();
  await expect(page.getByRole('link', { name: 'Z-Anatomy' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('lights a search, lists its matches with the words marked, and opens one', async ({ page }) => {
  const errors = watchErrors(page);
  await openNeural(page);
  await page.getByRole('searchbox', { name: 'Light up matching entries' }).fill('sqlite');
  const insp = page.getByRole('complementary', { name: 'What is lit' });
  await expect(insp.getByRole('heading', { name: /match “sqlite”/ })).toBeVisible();
  await expect(insp.locator('mark').first()).toHaveText(/sqlite/i);
  await expect(page.locator('.neural-labels text.lit').first()).toBeAttached();
  await expect(page.locator('.sr-only li', { hasText: ', lit' }).first()).toBeAttached();

  await insp.getByRole('listitem').first().getByRole('button').click();
  await expect(page.getByRole('complementary', { name: 'Reader' }).getByRole('article')).toContainText(/sqlite/i);

  // Clear puts the figure back and closes the inspector.
  await insp.getByRole('button', { name: 'Clear the lit entries' }).click();
  await expect(insp).toBeHidden();
  await expect(page.locator('.neural-labels text.lit')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('makes its panels solid when the system asks to reduce transparency', async ({ page }) => {
  await openNeural(page, 'neural-lit', '&q=sqlite');
  await expect(page.getByRole('complementary', { name: 'What is lit' })).toBeVisible();
  for (const panel of ['.neural-view .brain-tools', '.neural-insp', '.neural-legend']) expect((await glass(page, panel)).backdrop).toContain('blur');

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-transparency: reduce)').matches)).toBe(true);
  // The solid colour is the theme's panel colour, which the view sets as --g-solid.
  const solid = await page.locator('.neural-view').evaluate((view) => {
    const probe = document.createElement('div');
    probe.style.background = getComputedStyle(view).getPropertyValue('--g-solid').trim();
    view.append(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  });
  expect(solid).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
  for (const panel of ['.neural-view .brain-tools', '.neural-insp', '.neural-legend', '.neural-spark']) {
    const style = await glass(page, panel);
    expect(style.backdrop, panel).toBe('none');
    expect(style.background, panel).toBe(solid);
  }
});

test('switches to the Graph and back, with the switch and search in the same places', async ({ page }) => {
  const errors = watchErrors(page);
  await openNeural(page);
  const switcher = page.getByRole('radiogroup', { name: 'View' });
  const place = async () => {
    const [s, f] = [await switcher.boundingBox(), await page.locator('.brain-tools').boundingBox()];
    return [s?.x, s?.y, s?.height, f && Math.round(f.x + f.width), f?.y].map((n) => Math.round(n ?? -1));
  };
  const neural = await place();
  await switcher.getByRole('radio', { name: 'Graph' }).click();
  await expect(page.locator('.brain-host canvas')).toBeVisible();
  expect(await place()).toEqual(neural);
  await expect(page.locator('.neural-view')).toHaveCount(0);
  // The Neural view lets its scene go when it closes.
  expect(await page.evaluate(() => (window as unknown as { skeinwiseNeural?: Hook }).skeinwiseNeural)).toBeUndefined();
  await page.getByRole('radiogroup', { name: 'View' }).getByRole('radio', { name: 'Neural' }).click();
  await expect(page.locator('.neural-view canvas')).toBeVisible();
  await expect(page.locator('.brain-host canvas')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('lands a new entry as a spark, with a way to open it', async ({ page }) => {
  await openNeural(page, 'neural-lit');
  const note = page.getByRole('status').filter({ hasText: 'New entry' });
  await expect(note).toBeVisible();
  await note.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByRole('complementary', { name: 'Reader' }).getByRole('article')).toBeVisible();
  await note.getByRole('button', { name: 'Dismiss' }).click();
  await expect(note).toBeHidden();
});

test('pauses the motion beside Fit, and plays it on with the button or P', async ({ page }) => {
  const errors = watchErrors(page);
  await openNeural(page, 'neural', MOVING);
  const tools = page.locator('.brain-tools');
  const pause = tools.getByRole('button', { name: 'Pause', exact: true });
  await expect(pause).toHaveAttribute('aria-pressed', 'false');
  await expect(pause).toHaveAttribute('aria-keyshortcuts', 'P');
  // Right after Fit.
  const fitBox = (await tools.getByRole('button', { name: 'Fit' }).boundingBox())!;
  const pauseBox = (await pause.boundingBox())!;
  expect(pauseBox.x).toBeGreaterThan(fitBox.x + fitBox.width - 1);
  expect(Math.abs(pauseBox.y - fitBox.y)).toBeLessThan(2);
  await expect.poll(() => stats(page).then((s) => s.seconds)).toBeGreaterThan(0.5);
  expect((await stats(page)).turning).toBe(true);

  // Hovered and clicked with the pulses running and the figure turning.
  await pause.hover();
  await expect(pause).toHaveAttribute('title', 'Pause the motion (P)');
  await pause.click();
  await expect(pause).toHaveAttribute('aria-pressed', 'true');
  await expect(pause).toHaveAttribute('title', 'Play the motion (P)');
  const a = await stats(page);
  expect(a.paused).toBe(true);
  expect(a.still).toBe(true);
  expect(a.turning).toBe(false);
  await page.waitForTimeout(1200);
  const b = await stats(page);
  expect(b.seconds).toBe(a.seconds);
  expect(b.distance).toBeCloseTo(a.distance, 3);
  // stats() draws a frame of its own; past that, nothing redraws while paused.
  expect(b.frames - a.frames).toBeLessThanOrEqual(2);

  // P plays it on from where it held, turning again.
  await page.keyboard.press('p');
  await expect(pause).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => stats(page).then((s) => s.seconds)).toBeGreaterThan(b.seconds);
  const c = await stats(page);
  expect(c.still).toBe(false);
  expect(c.turning).toBe(true);
  // And P pauses it again.
  await page.keyboard.press('P');
  await expect(pause).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('starts paused and still when the system asks for less motion, and plays when asked', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openNeural(page, 'neural', MOVING);
  await expect.poll(() => stats(page).then((s) => s.shown)).toBeGreaterThan(0);
  const pause = page.locator('.brain-tools').getByRole('button', { name: 'Pause', exact: true });
  await expect(pause).toHaveAttribute('aria-pressed', 'true');
  await expect(pause).toHaveAttribute('title', 'Play the motion (P)');
  const a = await stats(page);
  expect(a.paused).toBe(true);
  expect(a.turning).toBe(false);
  expect(a.seconds).toBe(0);
  await page.waitForTimeout(1200);
  const b = await stats(page);
  expect(b.seconds).toBe(0);
  expect(b.frames - a.frames).toBeLessThanOrEqual(2);
  // Play runs it, even with Reduce motion on: the person asked.
  await pause.click();
  await expect(pause).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => stats(page).then((s) => s.seconds)).toBeGreaterThan(0);
  expect((await stats(page)).turning).toBe(true);
});

test('leaves the camera where a person put it until Fit', async ({ page }) => {
  await openNeural(page, 'neural', MOVING);
  expect((await stats(page)).framing).toBe(true);
  const box = (await page.locator('.neural-canvas').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
  await page.mouse.wheel(0, -600);
  await expect.poll(() => stats(page).then((s) => s.framing)).toBe(false);
  // Once the zoom has settled, the camera stays put: no turning, well past the old 6 s.
  await page.waitForTimeout(1000);
  const zoomed = await stats(page);
  expect(zoomed.turning).toBe(false);
  await page.waitForTimeout(7000);
  const later = await stats(page);
  expect(later.distance).toBeCloseTo(zoomed.distance, 3);
  expect(later.turning).toBe(false);
  // The pulses run on all the while.
  expect(later.seconds).toBeGreaterThan(zoomed.seconds);
  // Fit hands the camera back.
  await page.locator('.brain-tools').getByRole('button', { name: 'Fit' }).click();
  await expect.poll(() => stats(page).then((s) => s.framing)).toBe(true);
});

test('stops drawing when the graphics card takes its context back', async ({ page }) => {
  const errors = watchErrors(page);
  await openNeural(page, 'neural', MOVING);
  await expect.poll(() => stats(page).then((s) => s.frames)).toBeGreaterThan(5);
  await page.evaluate(() => document.querySelector<HTMLCanvasElement>('.neural-canvas')!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext());
  await expect(page.getByText('The Neural view stopped drawing')).toBeVisible();
  // The labels go with the drawing they name.
  await expect(page.locator('.neural-labels')).toBeHidden();
  const a = await stats(page);
  await page.waitForTimeout(1000);
  const b = await stats(page);
  // No frame after the card: the loop stopped, and the pulses with it.
  expect(b.frames).toBe(a.frames);
  expect(b.seconds).toBe(a.seconds);
  expect(errors).toEqual([]);
});

test('offers the Graph where the browser has no WebGL2', async ({ page }) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind === 'webgl2' ? null : (get as (...a: unknown[]) => unknown).call(this, kind, ...rest);
    } as typeof get;
  });
  await page.goto(`/?seedview=neural#token=${token()}`);
  await expect(page.getByText("This browser can't draw the Neural view")).toBeVisible();
  await page.getByRole('button', { name: 'Show the Graph' }).click();
  await expect(page.getByRole('radiogroup', { name: 'View' }).getByRole('radio', { name: 'Graph' })).toHaveAttribute('aria-checked', 'true');
});
