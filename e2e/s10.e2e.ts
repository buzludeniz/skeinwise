// The mini-brain takes only spare room (s7.css, ui/MiniBrain.tsx), on the e2e record (serve.ts). It is 72 px tall
// wherever the rail has the room, it is the first thing in the rail to give way in a short window, and under 40 px it
// steps out of sight, the Tab order and the accessibility tree, keeping its slot so it comes back with the room. So
// "Woven from" and the AI's status stay in the rail's visible box, and the rail is never taller than it is on the Brain,
// which has no sketch.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect as baseExpect, type Locator, type Page, test } from '@playwright/test';
import { quietAgents } from './agents.ts';
import { runFolder } from './run.ts';

// The first load reads the whole record, which takes longer than five seconds on a busy machine.
const expect = baseExpect.configure({ timeout: 30_000 });

/** The config's window, and the width of every short window here: wide enough for the rail, not the compact tabs. */
const WIDE = 1440;
const TALL = 900;

const token = () => readFileSync(join(runFolder(), 'home', 'token'), 'utf8').trim();

/**
 * Opens the record past the first run, in `theme` if given, as s7.e2e.ts does: the page is told the first run is done,
 * so nothing is saved on the server, no agent speaks, and the page's stream ends as it opens.
 */
async function openRecord(page: Page, theme?: string): Promise<Locator> {
  await quietAgents(page);
  await page.route('**/api/settings', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    const body = (await res.json()) as { firstRunDone?: boolean; appearance?: { theme: string } };
    body.firstRunDone = true;
    if (theme && body.appearance) body.appearance.theme = theme;
    await route.fulfill({ response: res, json: body });
  });
  await page.goto(`/#token=${token()}`);
  const rail = page.getByRole('navigation', { name: 'Views' });
  await expect(rail).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'First run' })).toHaveCount(0);
  return rail;
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

/** The sketch as a person reaches it: gone from the accessibility tree once it steps out. */
const mini = (rail: Locator) => rail.getByRole('button', { name: 'Open the Brain', exact: true });
/** The sketch's slot by its class, which finds it stepped out too. */
const slot = (rail: Locator) => rail.locator('.mini-brain');
const foot = (rail: Locator) => rail.locator('.rail-foot');
const work = (rail: Locator) => rail.locator('.rail-work');

async function toThreads(rail: Locator): Promise<void> {
  await rail.getByRole('button', { name: 'Threads' }).click();
  await expect(rail.page().getByRole('navigation', { name: 'Sections' })).toBeVisible();
  await expect(mini(rail)).toBeVisible();
}

interface Box {
  top: number;
  bottom: number;
  height: number;
}

interface RailShape {
  /** The rail's visible box, from the window's top. */
  top: number;
  bottom: number;
  client: number;
  scroll: number;
  gap: number;
  mark: Box;
  more: Box;
  sketch: Box;
  foot: Box;
  work: Box;
}

/** Where the rail and its parts sit, in CSS pixels from the window's top. Only on a view with the sketch. */
function shape(rail: Locator): Promise<RailShape> {
  return rail.evaluate((nav) => {
    const box = (selector: string) => {
      const r = nav.querySelector(selector)!.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, height: r.height };
    };
    const top = nav.getBoundingClientRect().top;
    return {
      top,
      bottom: top + nav.clientHeight,
      client: nav.clientHeight,
      scroll: nav.scrollHeight,
      gap: parseFloat(getComputedStyle(nav).rowGap),
      mark: box('.rail-mark'),
      more: box('.rail-more'),
      sketch: box('.mini-brain'),
      foot: box('.rail-foot'),
      work: box('.rail-work'),
    };
  });
}

/**
 * The window heights the tests use, measured on Threads with More folded in the tall window: `need`, the least the rail
 * needs with a 72 px sketch, then less a little (the sketch shrinks and still shows) and less a lot (it would show under
 * 40 px, so it steps out). A 72 px sketch would make the rail overflow in both.
 */
async function heights(rail: Locator): Promise<{ need: number; shrink: number; out: number }> {
  const s = await shape(rail);
  expect(s.sketch.height).toBeCloseTo(72, 0);
  // The sketch's auto margin takes the rail's spare room, between More and the sketch, past the rail's gap.
  const spare = s.sketch.top - s.more.bottom - s.gap;
  expect(spare).toBeGreaterThan(0);
  const need = Math.ceil(s.client - spare);
  return { need, shrink: need - 16, out: need - 48 };
}

/** Resizes the window, then waits for the rail to take the new height. */
async function resize(page: Page, rail: Locator, height: number): Promise<void> {
  await page.setViewportSize({ width: WIDE, height });
  await expect.poll(() => rail.evaluate((nav) => nav.clientHeight)).toBe(height);
}

/** The rail doesn't overflow, and "Woven from" and the AI's status sit inside its visible box. */
function fits(s: RailShape): void {
  expect(s.scroll).toBeLessThanOrEqual(s.client);
  for (const b of [s.foot, s.work]) {
    expect(b.top).toBeGreaterThanOrEqual(s.top);
    expect(b.bottom).toBeLessThanOrEqual(s.bottom);
  }
}

/** The canvas holds a pixel per device pixel of the sketch's height, and something drawn. */
async function drawnAtItsHeight(rail: Locator): Promise<void> {
  const canvas = slot(rail).locator('canvas');
  const ratio = await rail.page().evaluate(() => window.devicePixelRatio);
  await expect
    .poll(() =>
      canvas.evaluate((el, r) => {
        const c = el as HTMLCanvasElement;
        if (c.height !== Math.round(c.clientHeight * r)) return -1;
        const ctx = c.getContext('2d');
        if (!ctx || !c.width || !c.height) return 0;
        const { data } = ctx.getImageData(0, 0, c.width, c.height);
        let n = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) n++;
        return n;
      }, ratio),
    )
    .toBeGreaterThan(20);
}

test('the sketch is 72 px at full height, and in a short window it gives way before anything else', async ({ page }) => {
  const errors = watchErrors(page);
  const rail = await openRecord(page);
  await toThreads(rail);
  const tall = await shape(rail);
  expect(tall.sketch.height).toBeCloseTo(72, 0);
  const { shrink } = await heights(rail);

  await resize(page, rail, shrink);
  await expect(slot(rail)).not.toHaveClass(/\bout\b/);
  const s = await shape(rail);
  // The sketch took the whole shortfall and still shows; everything else kept its size and place.
  expect(s.sketch.height).toBeGreaterThanOrEqual(40);
  expect(s.sketch.height).toBeLessThan(72 - 10);
  expect(s.mark.height).toBeCloseTo(tall.mark.height, 0);
  expect(s.more.bottom).toBeCloseTo(tall.more.bottom, 0);
  expect(s.foot.height).toBeCloseTo(tall.foot.height, 0);
  expect(s.work.height).toBeCloseTo(tall.work.height, 0);
  fits(s);
  await expect(mini(rail)).toBeVisible();
  await drawnAtItsHeight(rail);
  expect(errors).toEqual([]);
});

test('in a shorter window the sketch steps out of sight and the Tab order, and comes back with the room', async ({ page }) => {
  const errors = watchErrors(page);
  const rail = await openRecord(page);
  await toThreads(rail);
  const { need, out } = await heights(rail);

  await resize(page, rail, out);
  await expect(slot(rail)).toHaveClass(/\bout\b/);
  await expect(slot(rail)).toBeHidden();
  // Out of the accessibility tree, yet its slot is still there to measure.
  await expect(mini(rail)).toHaveCount(0);
  await expect(slot(rail)).toHaveCount(1);
  fits(await shape(rail));
  // Tab goes from More straight to "Woven from".
  await rail.getByRole('button', { name: 'More' }).focus();
  await page.keyboard.press('Tab');
  await expect(foot(rail)).toBeFocused();

  // With room for it to show at 40 px or more, it comes back, shrunk, and in the Tab order again.
  await resize(page, rail, need - 28);
  await expect(mini(rail)).toBeVisible();
  await expect(slot(rail)).not.toHaveClass(/\bout\b/);
  const s = await shape(rail);
  expect(s.sketch.height).toBeGreaterThanOrEqual(40);
  expect(s.sketch.height).toBeLessThan(72);
  fits(s);
  await drawnAtItsHeight(rail);
  await rail.getByRole('button', { name: 'More' }).focus();
  await page.keyboard.press('Tab');
  await expect(mini(rail)).toBeFocused();

  // And at full height it is 72 px again.
  await resize(page, rail, TALL);
  await expect.poll(async () => Math.round((await shape(rail)).sketch.height)).toBe(72);
  expect(errors).toEqual([]);
});

test('with More unfolded in a short window, Tab reaches the AI status past the hidden sketch, and the rail is no taller than without it', async ({
  page,
}) => {
  const errors = watchErrors(page);
  const rail = await openRecord(page);
  await toThreads(rail);
  const { out } = await heights(rail);
  await resize(page, rail, out);
  await rail.getByRole('button', { name: 'More' }).click();
  const guide = rail.getByRole('button', { name: 'Guide', exact: true });
  await expect(guide).toBeVisible();
  await expect(slot(rail)).toHaveClass(/\bout\b/);

  // From the last of More's items: "Woven from", then the AI status, never the sketch.
  await guide.focus();
  await page.keyboard.press('Tab');
  await expect(foot(rail)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(work(rail)).toBeFocused();
  const s = await shape(rail);
  // The rail scrolls here, and the focus brought the status into its visible box.
  expect(s.scroll).toBeGreaterThan(s.client);
  expect(s.work.top).toBeGreaterThanOrEqual(s.top);
  expect(s.work.bottom).toBeLessThanOrEqual(s.bottom);
  // Enter opens the work drawer from there.
  await page.keyboard.press('Enter');
  await expect(work(rail)).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(work(rail)).toHaveAttribute('aria-expanded', 'false');

  // The Brain's rail has no sketch: the same rail as before there was one. Threads' rail is no taller.
  await rail.getByRole('button', { name: 'Brain', exact: true }).click();
  await expect(rail.getByRole('button', { name: 'Brain', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(slot(rail)).toHaveCount(0);
  await expect(guide).toBeVisible();
  const withoutSketch = await rail.evaluate((nav) => nav.scrollHeight);
  expect(s.scroll).toBe(withoutSketch);
  expect(errors).toEqual([]);
});

// axe over the rail in a short window, with the sketch shrunk and then stepped out, in a dark theme and a light one, at
// the gate axe.e2e.ts uses: no serious or critical violation of WCAG 2.0 and 2.1 at A and AA.
for (const theme of ['dusk', 'paper']) {
  test(`axe finds nothing serious in a short window's rail, ${theme}`, async ({ page }) => {
    const errors = watchErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const rail = await openRecord(page, theme);
    await toThreads(rail);
    const { shrink, out } = await heights(rail);
    for (const [height, stepsOut] of [
      [shrink, false],
      [out, true],
    ] as const) {
      await resize(page, rail, height);
      if (stepsOut) await expect(slot(rail)).toHaveClass(/\bout\b/);
      else await expect(mini(rail)).toBeVisible();
      await page.waitForLoadState('networkidle');
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).include('.rail').analyze();
      const failing = violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => `${v.id} (${v.impact}) at ${height} px: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
      expect(failing).toEqual([]);
    }
    expect(errors).toEqual([]);
  });
}
