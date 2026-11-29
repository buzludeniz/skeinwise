// The mini-brain at the foot of the rail, on the e2e record (serve.ts): it shows on Threads with the record's points
// drawn, not on the Brain, opens the Brain by a click and from the keyboard, and axe over the rail finds nothing serious
// or critical in a dark theme and a light one.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect as baseExpect, type Locator, type Page, test } from '@playwright/test';
import { quietAgents } from './agents.ts';
import { railTo } from './rail.ts';
import { runFolder } from './run.ts';

// The first load reads the whole record, which takes longer than five seconds on a busy machine.
const expect = baseExpect.configure({ timeout: 30_000 });

const token = () => readFileSync(join(runFolder(), 'home', 'token'), 'utf8').trim();

/**
 * Opens the record past the first run, in `theme` if given. The page is told the first run is done rather than skipping
 * it, so nothing is saved on the server, whose smoke test expects the first run. No agent speaks, and the page's stream
 * ends as it opens, so a wait for an idle network can end.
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

const mini = (rail: Locator) => rail.getByRole('button', { name: 'Open the Brain', exact: true });
const brainItem = (rail: Locator) => rail.getByRole('button', { name: 'Brain', exact: true });

/** How many of the sketch's pixels hold something drawn. */
function inked(sketch: Locator): Promise<number> {
  return sketch.evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const ctx = canvas.getContext('2d');
    if (!ctx || !canvas.width || !canvas.height) return 0;
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let n = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) n++;
    return n;
  });
}

/** On the Brain: its canvas (the Neural view's or the Graph's) is up, its rail item is current, and the sketch is gone. */
async function onBrain(page: Page, rail: Locator): Promise<void> {
  await expect(brainItem(rail)).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.neural-view canvas, .brain-host canvas')).toBeVisible();
  await expect(mini(rail)).toHaveCount(0);
}

test('the sketch shows on Threads and not on the Brain, and a click opens the Brain', async ({ page }) => {
  const errors = watchErrors(page);
  const rail = await openRecord(page);
  // The app opens on the Brain, where the brain itself shows, so the rail has no sketch.
  await onBrain(page, rail);

  await rail.getByRole('button', { name: 'Threads' }).click();
  await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible();
  const button = mini(rail);
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute('title', 'Open the Brain (1)');
  // It sits just over "Woven from", as one button whose canvas a screen reader skips.
  await expect(rail.locator('.mini-brain + .rail-foot')).toHaveCount(1);
  const sketch = button.locator('canvas');
  await expect(sketch).toHaveAttribute('aria-hidden', 'true');
  const box = (await button.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(70);
  expect(box.height).toBeLessThanOrEqual(74);
  expect(box.width).toBeGreaterThan(50);
  expect(box.width).toBeLessThanOrEqual(76);
  // The record's points are drawn, sharp for the screen: the canvas holds a pixel per device pixel.
  await expect.poll(() => inked(sketch)).toBeGreaterThan(20);
  const ratio = await page.evaluate(() => window.devicePixelRatio);
  const size = await sketch.evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    return { w: canvas.width, h: canvas.height, cssW: canvas.clientWidth, cssH: canvas.clientHeight };
  });
  expect(size.w).toBe(Math.round(size.cssW * ratio));
  expect(size.h).toBe(Math.round(size.cssH * ratio));

  // Other views carry it too.
  await railTo(page, 'Stats');
  await expect(page.getByRole('heading', { name: 'Stats', level: 1 })).toBeVisible();
  // railTo unfolded More, whose items can leave the sketch too little room in this window, so it steps out
  // (s10.e2e.ts). Folded, More still shows Stats, the open view, and the sketch has its room back.
  await rail.getByRole('button', { name: 'More' }).click();
  await expect(rail.getByRole('button', { name: /^Stats(\s|$)/ })).toBeVisible();
  await expect(mini(rail)).toBeVisible();

  await mini(rail).click();
  await onBrain(page, rail);
  expect(errors).toEqual([]);
});

test('the sketch is reached by Tab and opens the Brain with Enter', async ({ page }) => {
  const errors = watchErrors(page);
  const rail = await openRecord(page);
  await rail.getByRole('button', { name: 'Threads' }).click();
  await expect(mini(rail)).toBeVisible();

  // In the rail's order: after More (folded, with nothing open under it), before "Woven from".
  await rail.getByRole('button', { name: 'More' }).focus();
  await page.keyboard.press('Tab');
  await expect(mini(rail)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(rail.locator('.rail-foot')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(mini(rail)).toBeFocused();

  await page.keyboard.press('Enter');
  await onBrain(page, rail);
  expect(errors).toEqual([]);
});

// axe over the rail with the sketch in it, in a dark theme and a light one, at the gate axe.e2e.ts uses: no serious or
// critical violation of WCAG 2.0 and 2.1 at A and AA.
for (const theme of ['dusk', 'paper']) {
  test(`axe finds nothing serious in the rail with the sketch, ${theme}`, async ({ page }) => {
    const errors = watchErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const rail = await openRecord(page, theme);
    await rail.getByRole('button', { name: 'Threads' }).click();
    await expect(mini(rail)).toBeVisible();
    await expect.poll(() => inked(mini(rail).locator('canvas'))).toBeGreaterThan(20);
    await page.waitForLoadState('networkidle');
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).include('.rail').analyze();
    const failing = violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
    expect(failing).toEqual([]);
    expect(errors).toEqual([]);
  });
}
