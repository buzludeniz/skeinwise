// The Galaxy view (web/src/views/GalaxyView.tsx, web/src/galaxy/) on the e2e record: it opens with every entry a star
// in one of two galaxies, its switch and tools sit where the Graph's and the Neural view's do, a search lights stars and
// fills the inspector, a star shows a tip and opens its entry, Reduce motion holds one still frame, Pause (or P) holds
// the motion and plays it on, a reload with the same stars keeps the collision running, a person's zoom stays until Fit,
// a resize frames the scene for the size the window ends at, with Fit under way or not, a lost graphics context stops
// the drawing, a browser without WebGL2 gets a card that offers the Graph, a phone gets no sideways scroll, axe finds
// nothing serious, and at the 20,000-star cap the collision keeps its frame budget and its still frame is made without
// a long task.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect as baseExpect, type Page, test } from '@playwright/test';
import { type BrainData, type BrainPoint, packBrain } from '../src/server/queries.ts';
import { quietAgents } from './agents.ts';
import { runFolder } from './run.ts';

const expect = baseExpect.configure({ timeout: 30_000 });

/** What the scene leaves on the page for tests (web/src/galaxy/scene.ts). */
interface Hook {
  ready: boolean;
  webgl: boolean;
  stats(): {
    stars: number;
    calls: number;
    still: boolean;
    paused: boolean;
    building: boolean;
    buildSliceMs: number;
    setModelMs: number;
    cycle: number;
    seconds: number;
    fade: number;
    framing: boolean;
    turning: boolean;
    models: number;
    change: 'none' | 'places' | 'shape';
    distance: number;
    frames: number;
    lit: number;
    apart: number;
    quality: number;
    physicsMs: number;
    renderer: string;
  };
  seek(seconds: number): void;
  onScreen(): [number, number, number][];
  setPaused(paused: boolean): void;
}

/** The scene's size as a test sets it; what is left out stays as the window has it. */
type Size = { width?: string; height?: string };

const token = () => readFileSync(join(runFolder(), 'home', 'token'), 'utf8').trim();

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

const stats = (page: Page) => page.evaluate(() => (window as unknown as { skeinwiseGalaxy: Hook }).skeinwiseGalaxy.stats());

async function openGalaxy(page: Page, seed = 'galaxy', extra = ''): Promise<void> {
  await page.goto(`/?seedview=${seed}${extra}#token=${token()}`);
  await expect(page.locator('.galaxy-view canvas')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { skeinwiseGalaxy?: Hook }).skeinwiseGalaxy?.ready ?? false)).toBe(true);
  await expect.poll(() => stats(page).then((s) => s.stars)).toBeGreaterThan(0);
  // Held still, the still frame is made a slice at a time after the stars arrive.
  await expect.poll(() => stats(page).then((s) => s.building)).toBe(false);
}

/** The switch's box, and the tools' right edge, top and height (the Graph's tools hold more, so they reach further
 * left), rounded; with the tools' left edge too where `whole`. */
async function controls(page: Page, whole = false): Promise<number[]> {
  const s = await page.getByRole('radiogroup', { name: 'View' }).boundingBox();
  const t = await page.locator('.brain-tools').boundingBox();
  const nums = [s?.x, s?.y, s?.width, s?.height, t && t.x + t.width, t?.y, t?.height, whole ? t?.x : 0];
  return nums.map((n) => Math.round(n ?? -1));
}

test('opens with every entry a star in one of two galaxies, named for a screen reader', async ({ page }) => {
  const errors = watchErrors(page);
  await openGalaxy(page);
  const view = page.getByRole('region', { name: 'Brain, Galaxy view' });
  await expect(view.getByRole('heading', { name: 'Galaxy', level: 1 })).toBeAttached();
  await expect(view.getByRole('radiogroup', { name: 'View' }).getByRole('radio', { name: 'Galaxy' })).toHaveAttribute('aria-checked', 'true');
  const legend = view.locator('.galaxy-legend');
  await expect(legend).toContainText(/^[\d,]+ entries in two galaxies/);
  await expect(legend).toContainText('Spiral arms are areas');
  await expect(view.locator('canvas')).toHaveAttribute('aria-label', /two galaxies colliding, every entry a star/);
  await expect(view.locator('.sr-only').getByRole('heading', { name: 'Galaxies' })).toBeAttached();
  // Every entry the record sends is one star.
  const total = Number((await legend.locator('strong').textContent())!.replace(/\D/g, ''));
  const s = await stats(page);
  expect(s.stars).toBe(total);
  // Space, the stars and their glow, the black holes and the lens: a handful of draw calls, whatever the record's size.
  expect(s.calls).toBeLessThanOrEqual(8);
  // The two names float over their cores until the galaxies merge.
  await expect(page.locator('.galaxy-name')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('keeps the switch and the tools where the Graph and the Neural view have them, at the same size', async ({ page }) => {
  const errors = watchErrors(page);
  await openGalaxy(page);
  const galaxy = await controls(page);
  const switcher = page.getByRole('radiogroup', { name: 'View' });
  await switcher.getByRole('radio', { name: 'Graph' }).click();
  await expect(page.locator('.brain-host canvas')).toBeVisible();
  expect(await controls(page)).toEqual(galaxy);
  // The Galaxy view lets its scene go when it closes.
  await expect(page.locator('.galaxy-view')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { skeinwiseGalaxy?: Hook }).skeinwiseGalaxy)).toBeUndefined();
  // The Neural view's tools are the same search, Fit and Pause, so they take the same box, left edge and all.
  await switcher.getByRole('radio', { name: 'Neural' }).click();
  await expect(page.locator('.neural-view canvas')).toBeVisible();
  const neural = await controls(page, true);
  await switcher.getByRole('radio', { name: 'Galaxy' }).click();
  await expect(page.locator('.galaxy-view canvas')).toBeVisible();
  await expect(page.locator('.neural-view')).toHaveCount(0);
  expect(await controls(page, true)).toEqual(neural);
  expect(errors).toEqual([]);
});

test('lights a search, lists its matches with the words marked, and Esc puts the stars back', async ({ page }) => {
  const errors = watchErrors(page);
  await openGalaxy(page);
  await page.getByRole('searchbox', { name: 'Light up matching entries' }).fill('sqlite');
  const insp = page.getByRole('complementary', { name: 'What is lit' });
  await expect(insp.getByRole('heading', { name: /match “sqlite”/ })).toBeVisible();
  await expect(insp.locator('mark').first()).toHaveText(/sqlite/i);
  // The inspector says where the lit stars are, by galaxy.
  await expect(insp.locator('header p')).toContainText(/\d+ in /);
  await expect.poll(() => stats(page).then((s) => s.lit)).toBeGreaterThan(0);
  await expect(page.locator('.sr-only li', { hasText: ' lit' }).first()).toBeAttached();

  await insp.getByRole('listitem').first().getByRole('button').click();
  await expect(page.getByRole('complementary', { name: 'Reader' }).getByRole('article')).toContainText(/sqlite/i);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('complementary', { name: 'Reader' })).toBeHidden();

  // Esc, with the reader closed, clears the light.
  await page.locator('.galaxy-canvas').focus();
  await page.keyboard.press('Escape');
  await expect(insp).toBeHidden();
  await expect.poll(() => stats(page).then((s) => s.lit)).toBe(0);
  expect(errors).toEqual([]);
});

test('a star shows its title, area and date, and a click opens its entry', async ({ page }) => {
  const errors = watchErrors(page);
  // Held still, so the star stays where it was found.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openGalaxy(page);
  const box = (await page.locator('.galaxy-canvas').boundingBox())!;
  const panels = await page.locator('.brain-layouts, .brain-tools, .neural-legend').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
  const stars = await page.evaluate(() => (window as unknown as { skeinwiseGalaxy: Hook }).skeinwiseGalaxy.onScreen());
  // A star clear of the panels, with no other star within 14 px.
  const free = stars.find(([, x, y]) => {
    const px = box.x + x;
    const py = box.y + y;
    if (panels.some((r) => px > r.left - 8 && px < r.right + 8 && py > r.top - 8 && py < r.bottom + 8)) return false;
    return stars.every(([, ox, oy]) => (ox === x && oy === y) || Math.hypot(ox - x, oy - y) > 14);
  });
  expect(free, 'a star on its own').toBeTruthy();
  const [, x, y] = free!;
  await page.mouse.move(box.x + x, box.y + y);
  const tip = page.getByRole('tooltip');
  await expect(tip).toBeVisible();
  await expect(tip.locator('.neural-tip-meta')).toContainText(/\d{4} · click to open$/);
  await page.mouse.click(box.x + x, box.y + y);
  await expect(page.getByRole('complementary', { name: 'Reader' }).getByRole('article')).toBeVisible();
  expect(errors).toEqual([]);
});

test('holds one still frame, mid-collision, when the system asks for less motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Adaptive quality off: the e2e browser draws in software, where the scene would hold still anyway.
  await openGalaxy(page, 'galaxy', '&adaptive=0');
  const a = await stats(page);
  expect(a.still).toBe(true);
  // The still frame is from the middle of the first collision: past the first pass, the cores not yet one.
  expect(a.seconds).toBeGreaterThan(8);
  expect(a.apart).toBeGreaterThan(0.2);
  await page.waitForTimeout(1500);
  const b = await stats(page);
  expect(b.seconds).toBe(a.seconds);
  // stats() draws a frame of its own; past that, nothing redraws while the scene is still.
  expect(b.frames - a.frames).toBeLessThanOrEqual(2);
  // With motion allowed again, the cycle runs.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(() => stats(page).then((s) => s.still)).toBe(false);
});

test('pauses the motion beside Fit, and plays it on with the button or P', async ({ page }) => {
  const errors = watchErrors(page);
  // Adaptive quality off, so the software renderer draws the collision moving.
  await openGalaxy(page, 'galaxy', '&adaptive=0');
  const tools = page.locator('.brain-tools');
  const pause = tools.getByRole('button', { name: 'Pause', exact: true });
  await expect(pause).toHaveAttribute('aria-pressed', 'false');
  await expect(pause).toHaveAttribute('aria-keyshortcuts', 'P');
  // Right after Fit.
  const fitBox = (await tools.getByRole('button', { name: 'Fit' }).boundingBox())!;
  const pauseBox = (await pause.boundingBox())!;
  expect(pauseBox.x).toBeGreaterThan(fitBox.x + fitBox.width - 1);
  expect(Math.abs(pauseBox.y - fitBox.y)).toBeLessThan(2);
  await expect.poll(() => stats(page).then((s) => s.seconds)).toBeGreaterThan(1);

  // Hovered and clicked with the collision running.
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
  // stats() draws a frame of its own; past that, nothing redraws while paused.
  expect(b.frames - a.frames).toBeLessThanOrEqual(2);

  // P plays it on from where it held, in the same cycle.
  await page.keyboard.press('p');
  await expect(pause).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => stats(page).then((s) => s.seconds)).toBeGreaterThan(b.seconds);
  const c = await stats(page);
  expect(c.cycle).toBe(a.cycle);
  expect(c.still).toBe(false);
  expect(c.turning).toBe(true);
  // And P pauses it again.
  await page.keyboard.press('P');
  await expect(pause).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('keeps the collision, its clock and the camera when the record reloads with the same stars', async ({ page }) => {
  const errors = watchErrors(page);
  // The command bar's note reloads the record. Its line isn't kept (the record stays as it is), and the record that
  // comes back is changed here: first only its titles, then one entry's area.
  await page.route(
    (url) => url.pathname === '/api/daily',
    (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
  );
  let edit: ((cols: unknown[][]) => void) | null = null;
  await page.route(
    (url) => url.pathname === '/api/brain',
    async (route) => {
      if (!edit) return route.continue();
      const res = await route.fetch();
      const wire = (await res.json()) as { points: unknown[][] };
      edit(wire.points);
      await route.fulfill({ response: res, json: wire });
    },
  );
  await openGalaxy(page, 'galaxy', '&adaptive=0');
  await expect.poll(() => stats(page).then((s) => s.seconds)).toBeGreaterThan(3);

  const reload = async () => {
    const before = await stats(page);
    await page.keyboard.press('ControlOrMeta+k');
    const bar = page.getByRole('dialog', { name: 'Command bar' });
    await bar.getByRole('combobox').fill('note hello');
    await expect(bar.getByRole('option').first()).toContainText('Add to today’s note');
    await page.keyboard.press('Enter');
    await expect.poll(() => stats(page).then((s) => s.models)).toBe(before.models + 1);
    return [before, await stats(page)] as const;
  };

  // New titles: nothing the scene draws changed.
  edit = (cols) => {
    cols[8] = (cols[8] as string[]).map((label) => `${label} (renamed)`);
  };
  let [before, after] = await reload();
  expect(after.change).toBe('none');
  expect(after.cycle).toBe(before.cycle);
  expect(after.seconds).toBeGreaterThanOrEqual(before.seconds);
  expect(after.fade).toBe(1);
  // An entry moved to another area: its colour now, its place from the next cycle, and the clock runs on.
  edit = (cols) => {
    const folders = cols[5] as number[];
    folders[0] = folders[0] === 0 ? 1 : 0;
  };
  [before, after] = await reload();
  expect(after.change).not.toBe('shape');
  expect(after.cycle).toBe(before.cycle);
  expect(after.seconds).toBeGreaterThanOrEqual(before.seconds);
  expect(after.fade).toBe(1);
  expect(errors).toEqual([]);
});

test('leaves the camera where a person put it until Fit', async ({ page }) => {
  await openGalaxy(page, 'galaxy', '&adaptive=0');
  expect((await stats(page)).framing).toBe(true);
  const box = (await page.locator('.galaxy-canvas').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -600);
  await expect.poll(() => stats(page).then((s) => s.framing)).toBe(false);
  // Once the zoom has settled, the camera stays put: no framing and no turning, well past the old 6 s.
  await page.waitForTimeout(1000);
  const zoomed = await stats(page);
  expect(zoomed.turning).toBe(false);
  await page.waitForTimeout(7000);
  const later = await stats(page);
  expect(later.distance).toBeCloseTo(zoomed.distance, 3);
  expect(later.turning).toBe(false);
  expect(later.seconds).toBeGreaterThan(zoomed.seconds);
  // Fit hands the camera back.
  await page.locator('.brain-tools').getByRole('button', { name: 'Fit' }).click();
  await expect.poll(() => stats(page).then((s) => s.framing)).toBe(true);
});

/** Waits until the camera stands still, and says how far off it is. */
async function standing(page: Page): Promise<number> {
  // Longer than Fit's flight, so the camera has set off by the first look.
  await page.waitForTimeout(1000);
  let last = -1;
  await expect
    .poll(
      async () => {
        const before = last;
        last = (await stats(page)).distance;
        return last === before;
      },
      { intervals: [300] },
    )
    .toBe(true);
  return last;
}

// The width too, both ways: there it is mostly the light itself that says how far off the camera goes, not the window.
for (const [change, from, to] of [
  ['lower', {}, { height: '500px' }],
  ['narrower', {}, { width: '680px' }],
  ['wider', { width: '680px' }, {}],
] as [string, Size, Size][]) {
  test(`frames the scene for the size the window ends at when it gets ${change}, as Fit is pressed or with no Fit`, async ({ page }) => {
    // Held still, so Fit and the resize alone move the camera.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openGalaxy(page);
    /** Gives the scene a size, pressing Fit in the same moment if asked: inside the page, as no key press from out here
     * could be timed so. */
    const resize = async (size: Size, fit = false) => {
      await page.locator('.galaxy-stage').evaluate(
        (el, [{ width = '', height = '' }, press]) => {
          if (press) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }));
          Object.assign(el.style, { width, height });
        },
        [size, fit] as const,
      );
      return standing(page);
    };
    // Each starts from a scene Fit has framed: there and back again, a wrong distance would come right by itself.
    await resize(from, true);
    const plain = await resize(to);
    await resize(from, true);
    const during = await resize(to, true);
    // Fit pressed again in the new size has nothing left to put right.
    await page.keyboard.press('f');
    const right = await standing(page);
    expect(plain / right).toBeCloseTo(1, 3);
    expect(during / right).toBeCloseTo(1, 3);
  });
}

test('stops drawing when the graphics card takes its context back', async ({ page }) => {
  const errors = watchErrors(page);
  await openGalaxy(page, 'galaxy', '&adaptive=0');
  await expect.poll(() => stats(page).then((s) => s.frames)).toBeGreaterThan(5);
  await page.evaluate(() => document.querySelector<HTMLCanvasElement>('.galaxy-canvas')!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext());
  await expect(page.getByText('The Galaxy view stopped drawing')).toBeVisible();
  const a = await stats(page);
  await page.waitForTimeout(1000);
  const b = await stats(page);
  // No frame after the card: the loop stopped, and the collision with it.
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
  await page.goto(`/?seedview=galaxy#token=${token()}`);
  await expect(page.getByText("This browser can't draw the Galaxy view")).toBeVisible();
  await page.getByRole('button', { name: 'Show the Graph' }).click();
  await expect(page.getByRole('radiogroup', { name: 'View' }).getByRole('radio', { name: 'Graph' })).toHaveAttribute('aria-checked', 'true');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('fits the width, with the switch above the search', async ({ page }) => {
    const errors = watchErrors(page);
    await openGalaxy(page);
    const sideways = () => page.evaluate(() => document.scrollingElement!.scrollWidth - document.scrollingElement!.clientWidth);
    expect(await sideways()).toBeLessThanOrEqual(0);
    const switcher = (await page.getByRole('radiogroup', { name: 'View' }).boundingBox())!;
    const search = (await page.getByRole('searchbox', { name: 'Light up matching entries' }).boundingBox())!;
    expect(switcher.y + switcher.height).toBeLessThanOrEqual(search.y);
    for (const b of [switcher, search]) expect(b.x + b.width).toBeLessThanOrEqual(375);
    // Lit, the inspector fits too.
    await page.getByRole('searchbox', { name: 'Light up matching entries' }).fill('sqlite');
    await expect(page.getByRole('complementary', { name: 'What is lit' }).locator('mark').first()).toBeVisible();
    expect(await sideways()).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });
});

test('axe finds nothing serious, as it opens and lit', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // The page's agent stream ends as it opens, so the wait for an idle network can end (as in axe.e2e.ts).
  await quietAgents(page);
  for (const [seed, extra] of [
    ['galaxy', ''],
    ['galaxy-lit', '&q=sqlite'],
  ] as const) {
    await openGalaxy(page, seed, extra);
    if (extra) await expect(page.getByRole('complementary', { name: 'What is lit' }).locator('mark').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${seed}: ${v.id} at ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
    expect(serious).toEqual([]);
  }
});

// The frame budget, as for the Graph (brain.e2e.ts): the main thread's work in each frame, every requestAnimationFrame
// callback summed, the physics of 20,000 stars and the glow's particles included. Adaptive quality is off (?adaptive=0),
// so the software renderer the e2e browser uses draws the collision moving, at full quality, rather than its still frame.

const DAY = 86_400_000;

/** What the server sends past its cap: `n` points as its sample, with the record's total. Chats and notes, in 6 areas. */
function bigRecord(n: number, total: number): BrainData {
  const start = Date.parse('2023-01-01T00:00:00Z');
  const points: BrainPoint[] = [];
  for (let i = 0; i < n; i++) {
    const kind = i % 3 === 0 ? 1 : 0;
    points.push([i + 1, kind, i % 2, kind === 0 ? 1 : 2, kind === 0 ? 1 + Math.floor(i / 12) : 0, i % 6, -1, start + Math.floor((i / n) * 1000) * DAY + (i % 97) * 60_000, `Entry ${i + 1}`]);
  }
  return {
    kinds: ['message', 'note', 'file'],
    speakers: ['you', 'assistant'],
    sources: [
      { id: 1, label: 'Chat export', kind: 'chat' },
      { id: 2, label: 'notes', kind: 'notes' },
    ],
    folders: ['Inbox', 'Garden', 'Work', 'Reading', 'Travel', 'Kitchen'],
    projects: [],
    threads: {},
    points,
    total,
    links: [],
    hubs: [],
    organiser: true,
  };
}

const quantile = (xs: number[], q: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * q))]!;
const round = (ms: number) => Math.round(ms * 10) / 10;

test.describe('at the cap', () => {
  test.use({ viewport: { width: 800, height: 500 } });

  test('keeps its frame budget with 20,000 stars colliding', async ({ page }) => {
    test.setTimeout(180_000);
    await page.addInitScript(() => {
      const w = window as unknown as { __work: Map<number, number> };
      w.__work = new Map();
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) =>
        raf((t) => {
          const start = performance.now();
          try {
            cb(t);
          } finally {
            w.__work.set(t, (w.__work.get(t) ?? 0) + performance.now() - start);
          }
        });
    });
    const record = JSON.stringify(packBrain(bigRecord(20_000, 25_000)));
    await page.route(
      (url) => url.pathname === '/api/brain',
      (route) => route.fulfill({ status: 200, contentType: 'application/json', body: record }),
    );
    const errors = watchErrors(page);
    await openGalaxy(page, 'galaxy', '&adaptive=0');
    await expect(page.locator('.galaxy-legend')).toContainText('25,000 entries in two galaxies (20,000 drawn as stars)');
    const before = await stats(page);
    expect(before.stars).toBe(20_000);
    expect(before.still).toBe(false);
    await page.waitForTimeout(1000);
    await page.evaluate(() => (window as unknown as { __work: Map<number, number> }).__work.clear());
    const stamps = await page.evaluate(
      (n) =>
        new Promise<number[]>((resolve) => {
          const out: number[] = [];
          const step = (t: number) => {
            out.push(t);
            if (out.length <= n) requestAnimationFrame(step);
            else resolve(out);
          };
          requestAnimationFrame(step);
        }),
      40,
    );
    const work = await page.evaluate((ts) => ts.slice(1).map((t) => (window as unknown as { __work: Map<number, number> }).__work.get(t) ?? 0), stamps);
    const after = await stats(page);
    const report = {
      renderer: after.renderer,
      quality: after.quality,
      physicsMs: round(after.physicsMs),
      work: { median: round(quantile(work, 0.5)), p90: round(quantile(work, 0.9)) },
      wall: round(quantile(stamps.slice(1).map((t, k) => t - stamps[k]!), 0.5)),
    };
    test.info().annotations.push({ type: 'galaxy at the cap', description: JSON.stringify(report) });
    console.log(`galaxy at the cap: ${JSON.stringify(report)}`);
    // It moved, at full quality, in a handful of draw calls.
    expect(after.seconds).toBeGreaterThan(before.seconds);
    expect(after.quality).toBe(0);
    expect(after.calls).toBeLessThanOrEqual(8);
    // The work fits a 60 fps frame, and even a slow frame keeps to the 30 fps floor.
    expect(quantile(work, 0.5), 'median main-thread ms a frame').toBeLessThan(16.7);
    expect(quantile(work, 0.9), '90th percentile main-thread ms a frame').toBeLessThan(33.4);
    expect(errors).toEqual([]);
  });

  test('makes the still frame of 20,000 stars a slice at a time, never one long task', async ({ page }) => {
    test.setTimeout(180_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const record = JSON.stringify(packBrain(bigRecord(20_000, 25_000)));
    await page.route(
      (url) => url.pathname === '/api/brain',
      (route) => route.fulfill({ status: 200, contentType: 'application/json', body: record }),
    );
    const errors = watchErrors(page);
    await openGalaxy(page, 'galaxy', '&adaptive=0');
    const s = await stats(page);
    expect(s.stars).toBe(20_000);
    expect(s.still).toBe(true);
    expect(s.seconds).toBeGreaterThan(8);
    const report = { buildSliceMs: round(s.buildSliceMs), setModelMs: round(s.setModelMs) };
    test.info().annotations.push({ type: 'galaxy still frame at the cap', description: JSON.stringify(report) });
    console.log(`galaxy still frame at the cap: ${JSON.stringify(report)}`);
    // Each task well under the 50 ms a long task starts at.
    expect(s.buildSliceMs, 'slowest slice of the still frame, ms').toBeLessThan(50);
    expect(s.setModelMs, 'setModel, ms').toBeLessThan(50);
    expect(errors).toEqual([]);
  });
});
