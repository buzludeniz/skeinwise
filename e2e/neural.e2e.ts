// The Neural view (web/src/views/NeuralView.tsx, web/src/neural/) on the e2e record: the Brain opens on it, a search
// lights its nerves and fills the inspector with the matches, an entry opens in the Reader, "Reduce transparency" makes
// its panels solid, the switch goes to the Graph and back with the controls in the same places, a new entry shows as a
// spark, Pause beside Fit holds the motion (and Reduce motion starts it paused), the camera stays where a drag or a zoom
// put it until Fit, and looks at the same spot when the window changes size, Fit frames the figure for the size the
// window ends at, plus and minus zoom, the search keeps every letter typed, a late answer changes nothing once a newer
// search is typed (here or in the Galaxy view) or the light is cleared, the figure's credit shows on a phone, a line
// says the figure is loading, a model that failed to load is asked for again, a lost graphics context stops the drawing
// behind its card, and a browser without WebGL2 gets a card that offers the Graph.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect as baseExpect, type Page, test } from '@playwright/test';
import { runFolder } from './run.ts';
import { holdSearches } from './searches.ts';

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
    camera: [number, number, number];
    target: [number, number, number];
  };
}

const token = () => readFileSync(join(runFolder(), 'home', 'token'), 'utf8').trim();

const stats = (page: Page) => page.evaluate(() => (window as unknown as { skeinwiseNeural: Hook }).skeinwiseNeural.stats());

/** The spot the camera looks at, how far off the camera is, and the side it looks from (a direction, of length 1). */
async function look(page: Page) {
  const { camera, target } = await stats(page);
  const off = camera.map((v, i) => v - target[i]!);
  const distance = Math.hypot(...off);
  return { target, distance, from: off.map((v) => v / distance) };
}

const apart = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]!));

/** Zooms in with one long turn of the wheel at the pointer, to less than `part` of the camera's distance. */
async function wheelIn(page: Page, turn: number, part: number): Promise<void> {
  const { distance } = await look(page);
  await page.mouse.wheel(0, -turn);
  await expect.poll(() => look(page).then((l) => l.distance / distance)).toBeLessThan(part);
}

/** Presses a key many times over, in one go: drawn in software, a frame for each press takes long. */
const pressOften = (page: Page, key: string, times: number) =>
  page.evaluate(
    ([k, n]) => {
      for (let i = 0; i < n; i++) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    },
    [key, times] as const,
  );

/** The search field, in whichever of the 3D views is open, and the list of what it lit. */
const lightUp = (page: Page) => page.getByRole('searchbox', { name: 'Light up matching entries' });
const inspector = (page: Page) => page.getByRole('complementary', { name: 'What is lit' });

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

test('looks at the same spot from the same side when the window changes size after a zoom', async ({ page }) => {
  // The figure stands still, so the resize alone can move the camera: with a graphics card it would turn, and coast on
  // for a moment after the zoom.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openNeural(page);
  const whole = await look(page);
  // The wheel zooms toward the pointer: here up to the head, far from the figure's middle.
  const box = (await page.locator('.neural-canvas').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.15);
  await wheelIn(page, 4800, 0.2);
  let before = await look(page);
  expect(before.target[1] - whole.target[1]).toBeGreaterThan(1);
  for (const height of [600, 1200]) {
    await page.setViewportSize({ width: 1440, height });
    // The figure keeps its size in the window, so the camera moves nearer or farther, straight along its line of sight.
    await expect.poll(() => look(page).then((l) => l.distance / before.distance)).not.toBeCloseTo(1, 2);
    const after = await look(page);
    expect(apart(after.target, before.target)).toBeLessThan(0.001);
    expect(apart(after.from, before.from)).toBeLessThan(0.001);
    before = after;
  }
});

test('frames the whole figure for the new size when the window changes size as Fit is pressed', async ({ page }) => {
  // The figure stands still, so Fit and the resize alone move the camera.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openNeural(page);
  const distance = () => stats(page).then((s) => s.distance);
  const tall = await distance();
  // Where the camera frames the whole figure in a lower window.
  const height = (px: string) => page.locator('.neural-stage').evaluate((el, h) => void (el.style.height = h), px);
  await height('500px');
  await expect.poll(distance).toBeGreaterThan(tall * 1.05);
  const low = await distance();
  await height('');
  await expect.poll(distance).toBeCloseTo(tall, 3);

  // Fit is pressed and the height changes in the same moment, inside the page: no key press from out here could be timed so.
  await page.locator('.neural-stage').evaluate((el) => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }));
    el.style.height = '500px';
  });
  await expect.poll(distance).toBeCloseTo(low, 3);
  // And it stays so once the camera has arrived.
  await page.waitForTimeout(1200);
  expect(await distance()).toBeCloseTo(low, 3);
});

test('zooms in on the brain with plus, and back out with minus', async ({ page }) => {
  await openNeural(page);
  const whole = await look(page);
  const zoom = () => look(page).then((l) => l.distance / whole.distance);
  // One press is one step nearer, and takes the camera as the wheel does.
  await page.keyboard.press('+');
  await expect.poll(zoom).toBeCloseTo(0.85, 3);
  expect((await stats(page)).framing).toBe(false);
  // The = key is plus without Shift. It comes as near as the wheel can, and there the brain, at the scene's origin, is in
  // the middle of the view.
  await page.keyboard.press('=');
  await expect.poll(zoom).toBeCloseTo(0.85 ** 2, 3);
  await pressOften(page, '=', 20);
  await expect.poll(zoom).toBeCloseTo(0.1, 3);
  expect(apart((await look(page)).target, [0, 0, 0])).toBeLessThan(0.05);
  // Minus goes back the same way, to the whole figure and as far past it as the wheel can.
  await page.keyboard.press('-');
  await expect.poll(zoom).toBeCloseTo(0.1 / 0.85, 3);
  await pressOften(page, '-', 20);
  await expect.poll(zoom).toBeCloseTo(1.6, 3);
  expect(apart((await look(page)).target, whole.target)).toBeLessThan(0.001);

  // With Ctrl they are the browser's own zoom, and in the search they are typed.
  await page.keyboard.press('Control+=');
  await page.getByRole('searchbox', { name: 'Light up matching entries' }).pressSequentially('c++');
  expect(await zoom()).toBeCloseTo(1.6, 3);
});

test('zooms with plus on what the wheel brought into the middle of the view', async ({ page }) => {
  await openNeural(page);
  const whole = await look(page);
  // Down at the feet.
  const box = (await page.locator('.neural-canvas').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.9);
  await wheelIn(page, 2400, 0.5);
  const feet = await look(page);
  expect(feet.target[1] - whole.target[1]).toBeLessThan(-0.5);
  await page.keyboard.press('+');
  await expect.poll(() => look(page).then((l) => l.distance / feet.distance)).toBeCloseTo(0.85, 3);
  expect(apart((await look(page)).target, feet.target)).toBeLessThan(0.001);
});

test('keeps what is typed in the search when an earlier search answers late', async ({ page }) => {
  const { asked, answer } = await holdSearches(page);
  await openNeural(page);
  const search = lightUp(page);
  const insp = inspector(page);

  // "pla" is searched, "plan" is typed on, and only then does "pla" answer.
  await search.pressSequentially('pla');
  await asked('pla');
  await search.press('n');
  await asked('plan');
  await answer('pla');
  await expect(search).toHaveValue('plan');
  await expect(insp).toBeHidden();
  await answer('plan');
  await expect(insp.getByRole('heading', { name: /match “plan”/ })).toBeVisible();

  // And Esc puts the figure back for good, whatever answers after it.
  await search.press('t');
  await asked('plant');
  await search.press('Escape');
  await answer('plant');
  await expect(search).toHaveValue('');
  await expect(insp).toBeHidden();
});

test('keeps a letter typed just as the matches of the letters before it come in', async ({ page }) => {
  const { asked, answer } = await holdSearches(page);
  await openNeural(page);
  const search = lightUp(page);
  await search.pressSequentially('pla');
  await asked('pla');
  // The next letter is typed inside the page, in the moment the list opens: no key press from out here could be timed so.
  await search.evaluate((input: HTMLInputElement) => {
    new MutationObserver((_, observer) => {
      if (!document.querySelector('.neural-insp')) return;
      observer.disconnect();
      input.value += 'n';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    }).observe(document.querySelector('.neural-view')!, { childList: true, subtree: true });
  });
  await answer('pla');
  await asked('plan');
  await expect(search).toHaveValue('plan');
  await search.press('t');
  await expect(search).toHaveValue('plant');
  await answer('plant');
  await expect(inspector(page).getByRole('heading', { name: /match “plant”/ })).toBeVisible();
});

test('lights nothing for a search that answers after its light was cleared', async ({ page }) => {
  const { asked, answer } = await holdSearches(page);
  await openNeural(page);
  const search = lightUp(page);
  const insp = inspector(page);
  const ways: [words: string, next: string, clear: () => Promise<void>][] = [
    ['gar', 'd', () => insp.getByRole('button', { name: 'Clear the lit entries' }).click()],
    // Esc over the figure, not in the field.
    ['pla', 'n', () => search.blur().then(() => page.keyboard.press('Escape'))],
  ];
  for (const [words, next, clear] of ways) {
    await search.pressSequentially(words);
    await answer(words);
    await expect(insp).toBeVisible();
    await search.press(next);
    await asked(words + next);
    await clear();
    await expect(insp).toBeHidden();
    await answer(words + next);
    await expect(insp).toBeHidden();
    await expect(search).toHaveValue('');
  }

  // With nothing lit yet, that Esc has nothing to clear: the words stay in the field, and their matches still come.
  await search.pressSequentially('bread');
  await asked('bread');
  await search.blur();
  await page.keyboard.press('Escape');
  await answer('bread');
  await expect(search).toHaveValue('bread');
  await expect(insp.getByRole('heading', { name: /match “bread”/ })).toBeVisible();
});

test('takes a search along to the Galaxy view and back, unless a newer one is typed there', async ({ page }) => {
  const { asked, answer } = await holdSearches(page);
  await openNeural(page);
  const switcher = page.getByRole('radiogroup', { name: 'View' });
  const search = lightUp(page);
  const insp = inspector(page);

  // "pla" is searched here, and "plan" in the Galaxy view before "pla" answers.
  await search.pressSequentially('pla');
  await asked('pla');
  await switcher.getByRole('radio', { name: 'Galaxy' }).click();
  await expect(page.locator('.galaxy-view')).toBeVisible();
  await search.pressSequentially('plan');
  await asked('plan');
  await answer('pla');
  await expect(search).toHaveValue('plan');
  await expect(insp).toBeHidden();
  await answer('plan');
  await expect(insp.getByRole('heading', { name: /match “plan”/ })).toBeVisible();

  // With nothing typed after the switch, the search is the newest still, and lights its matches where the person is.
  await search.press('t');
  await asked('plant');
  await switcher.getByRole('radio', { name: 'Neural' }).click();
  await expect(page.locator('.neural-view')).toBeVisible();
  await answer('plant');
  await expect(insp.getByRole('heading', { name: /match “plant”/ })).toBeVisible();
  await expect(search).toHaveValue('plant');
});

test('credits the figure at phone width too, clear of the sheet of matches', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // With a new entry's note, which stands over the credit.
  await openNeural(page, 'neural-lit');
  const view = page.getByRole('region', { name: 'Brain, Neural view' });
  await expect(view).toHaveClass(/compact/);
  const credit = view.locator('.neural-credit');
  const shown = async () => {
    await expect(credit).toBeInViewport({ ratio: 1 });
    await expect(credit.getByRole('link', { name: 'Z-Anatomy' })).toHaveAttribute('href', 'https://www.z-anatomy.com');
    await expect(credit.getByRole('link', { name: 'CC BY-SA 4.0' })).toHaveAttribute('href', 'https://creativecommons.org/licenses/by-sa/4.0/');
    await expect(credit.getByRole('link', { name: 'adapted' })).toHaveAttribute('href', '/models/LICENSE.txt');
    // Nothing lies over it: a tap on each link reaches it.
    for (const link of await credit.getByRole('link').all()) await link.click({ trial: true });
  };
  await shown();
  await page.getByRole('searchbox', { name: 'Light up matching entries' }).fill('sqlite');
  const sheet = page.getByRole('complementary', { name: 'What is lit' });
  await expect(sheet).toBeVisible();
  await shown();
  const [c, s] = [(await credit.boundingBox())!, (await sheet.boundingBox())!];
  expect(s.y + s.height).toBeLessThanOrEqual(c.y);
});

test('says the figure is loading until it is drawn', async ({ page }) => {
  let send = () => {};
  const held = new Promise<void>((resolve) => (send = resolve));
  await page.route('**/models/nervous-system.glb.gz', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`/?seedview=neural#token=${token()}`);
  const line = page.getByRole('status').filter({ hasText: 'Loading the figure…' });
  await expect(line).toBeVisible();
  // It fades in, so that a figure that comes at once is not announced first.
  await expect(line).toHaveCSS('opacity', '1');
  send();
  await expect.poll(() => page.evaluate(() => (window as unknown as { skeinwiseNeural?: Hook }).skeinwiseNeural?.ready ?? false)).toBe(true);
  await expect(line).toHaveCount(0);
});

test('draws the real figure when the view opens again after its model failed to load once', async ({ page }) => {
  await page.route('**/models/nervous-system.glb.gz', (route) => route.fulfill({ status: 503, body: '' }), { times: 1 });
  await openNeural(page);
  expect((await stats(page)).figure).toBe('built');
  const switcher = page.getByRole('radiogroup', { name: 'View' });
  await switcher.getByRole('radio', { name: 'Graph' }).click();
  await expect(page.locator('.brain-host canvas')).toBeVisible();
  await switcher.getByRole('radio', { name: 'Neural' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { skeinwiseNeural?: Hook }).skeinwiseNeural?.ready ?? false)).toBe(true);
  expect((await stats(page)).figure).toBe('z-anatomy');
  await expect(page.getByRole('link', { name: 'Z-Anatomy' })).toBeVisible();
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
