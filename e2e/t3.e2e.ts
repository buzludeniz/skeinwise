// Calendar, the third time layout, on the e2e record (serve.ts): the Layout control offers it, and choosing it shows a
// label per year band, newest in front, the month initials along the front band (out of what a screen reader reads),
// and the How to read this box with Calendar's Place line, with the camera holding still; leaving it takes the labels
// away. An agent's set_layout lands it too. axe finds nothing serious or critical in it, in a dark theme and a light
// one, wide and compact.
//
// The page sees its own settings, as in t1.e2e.ts: past the first run, on Clusters, in the theme a test asks for. A
// layout chosen here is answered without reaching the server, so the record's saved layout never changes.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect as baseExpect, type Page, test } from '@playwright/test';
import { calendar, calendarFrame } from '../web/src/layouts/calendar.ts';
import { fakeAgent, quietAgents } from './agents.ts';
import { runFolder } from './run.ts';

// The first load reads the whole record, which takes longer than five seconds on a busy machine.
const expect = baseExpect.configure({ timeout: 30_000 });

// The years below are counted in UTC, so the page's clock is too.
test.use({ timezoneId: 'UTC' });

const token = () => readFileSync(join(runFolder(), 'home', 'token'), 'utf8').trim();

type Settings = Record<string, unknown>;

function merge(base: Settings, patch: Settings): Settings {
  const out: Settings = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    const was = out[k];
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && was && typeof was === 'object' ? merge(was as Settings, v as Settings) : v;
  }
  return out;
}

/** The page's settings: the record's, past the first run, on Clusters, in `theme` if given. A save is not passed on. */
async function ownSettings(page: Page, theme?: string): Promise<void> {
  let last: Settings = {};
  await page.route('**/api/settings', async (route) => {
    if (route.request().method() === 'GET') {
      const res = await route.fetch();
      const body = (await res.json()) as Settings & { brain: { layout: string }; appearance: { theme: string } };
      body.firstRunDone = true;
      body.brain.layout = 'clusters';
      if (theme) body.appearance.theme = theme;
      last = body;
      return route.fulfill({ response: res, json: body });
    }
    last = merge(last, route.request().postDataJSON() as Settings);
    return route.fulfill({ status: 200, json: last });
  });
}

/** Opens the brain by its seed view: `brain` on Clusters, `calendar` on Calendar. */
async function openBrain(page: Page, seed: 'brain' | 'calendar', motion: 'reduce' | 'no-preference', theme?: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.emulateMedia({ reducedMotion: motion });
  await ownSettings(page, theme);
  await page.goto(`/?seedview=${seed}#token=${token()}`);
  await expect(page.locator('.brain-host canvas')).toBeVisible();
  return errors;
}

/** The labels a screen reader hears, worked out from the record: a year per band, newest first, the older years
 * folded into one band past six, then "Undated" when an entry has no time. */
async function bandLabels(page: Page): Promise<string[]> {
  const res = await page.request.get('/api/brain', { headers: { 'X-Skeinwise-Token': token() } });
  expect(res.ok()).toBe(true);
  // Packed (packBrain): column 7 holds each time as the step from the last dated one, or null.
  const { points } = (await res.json()) as { points: (number | string | null)[][] };
  let t = 0;
  let first = Infinity;
  let last = -Infinity;
  let undated = false;
  for (const step of points[7]!) {
    if (typeof step !== 'number') {
      undated = true;
      continue;
    }
    t += step;
    const year = new Date(t).getUTCFullYear();
    first = Math.min(first, year);
    last = Math.max(last, year);
  }
  return [...calendarFrame(first, last, undated).bands.map((b) => b.label), ...(undated ? ['Undated'] : [])];
}

const MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];

const layouts = (page: Page) => page.getByRole('radiogroup', { name: 'Layout' });
const allLabels = (page: Page) => page.locator('.brain-labels .ring-label');
const heardLabels = (page: Page) => page.locator('.brain-labels .ring-label:not([aria-hidden="true"])');
const monthLabels = (page: Page) => page.locator('.brain-labels .ring-label[aria-hidden="true"]');
const readingBox = (page: Page) => page.getByRole('complementary', { name: 'How to read this' });

/** Two pictures of the canvas a second apart. The toolbars and the box over it are masked: their blurred backdrop can
 * shift by a shade between frames, which is not the scene moving. */
async function twoPictures(page: Page): Promise<[Buffer, Buffer]> {
  const canvas = page.locator('.brain-host canvas');
  const mask = [page.locator('.brain-top'), page.locator('.brain-layouts'), page.locator('.legend'), readingBox(page)];
  const before = await canvas.screenshot({ mask });
  await page.waitForTimeout(1000);
  return [before, await canvas.screenshot({ mask })];
}

/** A picture of the page, kept in the test's output folder and attached to its report. */
async function picture(page: Page, name: string): Promise<void> {
  const path = test.info().outputPath(`${name}.png`);
  await page.screenshot({ path });
  await test.info().attach(name, { path, contentType: 'image/png' });
}

test('the Layout control offers Calendar: its year bands and months, its box, a camera that holds still, and nothing left behind', async ({ page }) => {
  await quietAgents(page);
  const errors = await openBrain(page, 'brain', 'no-preference');
  const heard = await bandLabels(page);
  await expect(layouts(page).getByRole('radio', { name: 'Clusters' })).toHaveAttribute('aria-checked', 'true');
  await expect(allLabels(page)).toHaveCount(0);

  const choice = layouts(page).getByRole('radio', { name: 'Calendar' });
  await choice.click();
  await expect(choice).toHaveAttribute('aria-checked', 'true');
  await expect(heardLabels(page)).toHaveText(heard);
  await expect(monthLabels(page)).toHaveText(MONTHS);
  // The box opens by itself, with Calendar's own Place line and then the other three.
  const box = readingBox(page);
  await expect(box).toBeVisible();
  await expect(box.locator('dt')).toHaveText(['Place', 'Colour', 'Size', 'Lines']);
  await expect(box.locator('dd').first()).toHaveText(calendar.reading);

  // Past the glide, with motion allowed: the camera holds still, as the layout says.
  await page.waitForTimeout(2500);
  const [before, after] = await twoPictures(page);
  expect(after.equals(before)).toBe(true);
  await picture(page, 'calendar');
  // The camera fits the labels too: each one sits inside the canvas.
  const canvas = (await page.locator('.brain-host canvas').boundingBox())!;
  const boxes: { x: number; y: number }[] = [];
  for (const label of await allLabels(page).all()) {
    const b = (await label.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(canvas.x);
    expect(b.x + b.width).toBeLessThanOrEqual(canvas.x + canvas.width);
    expect(b.y).toBeGreaterThanOrEqual(canvas.y);
    expect(b.y + b.height).toBeLessThanOrEqual(canvas.y + canvas.height);
    boxes.push(b);
  }
  // In the label layer: the bands, newest first, then the months, then Undated. The newest year is nearest, so lowest
  // on the screen, and each older band sits higher; the months run left to right.
  const bands = heard.filter((text) => text !== 'Undated').length;
  const ys = boxes.slice(0, bands).map((b) => b.y);
  expect(ys).toEqual([...ys].sort((a, b) => b - a));
  const xs = boxes.slice(bands, bands + MONTHS.length).map((b) => b.x);
  expect(xs).toEqual([...xs].sort((a, b) => a - b));

  // Leaving it takes its labels away.
  await layouts(page).getByRole('radio', { name: 'Clusters' }).click();
  await expect(allLabels(page)).toHaveCount(0);
  await expect(box).toBeHidden();
  expect(errors).toEqual([]);
});

test('lands Calendar at once when the system asks for less motion, and leaves it the same way', async ({ page }) => {
  await quietAgents(page);
  const errors = await openBrain(page, 'calendar', 'reduce');
  await expect(layouts(page).getByRole('radio', { name: 'Calendar' })).toHaveAttribute('aria-checked', 'true');
  await expect(heardLabels(page)).toHaveText(await bandLabels(page));
  await layouts(page).getByRole('radio', { name: 'Brain' }).click();
  await expect(allLabels(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("follows an agent's set_layout to Calendar", async ({ page }) => {
  const say = await fakeAgent(page);
  const errors = await openBrain(page, 'brain', 'reduce');
  await expect(layouts(page).getByRole('radio', { name: 'Clusters' })).toHaveAttribute('aria-checked', 'true');
  say({ type: 'set_layout', layout: 'calendar', reason: 'Your record by day' });
  const caption = page.getByRole('region', { name: 'What the agent is showing' });
  await expect(caption.getByText('Your record by day', { exact: true })).toBeVisible();
  await expect(layouts(page).getByRole('radio', { name: 'Calendar' })).toHaveAttribute('aria-checked', 'true');
  await expect(heardLabels(page)).toHaveText(await bandLabels(page));
  expect(errors).toEqual([]);
});

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

for (const [theme, name] of [
  ['dusk', 'Dusk'],
  ['paper', 'Paper'],
] as const) {
  for (const compact of [false, true]) {
    test.describe(`axe on Calendar, ${name}${compact ? ', compact' : ''}`, () => {
      if (compact) test.use({ viewport: { width: 390, height: 844 } });

      test('finds nothing serious or critical, with its labels and its box showing', async ({ page }) => {
        await quietAgents(page);
        const errors = await openBrain(page, 'calendar', 'reduce', theme);
        await expect(heardLabels(page).first()).toBeAttached();
        await expect(readingBox(page)).toBeVisible();
        // Five layouts and the box's button fit the width (t1.css, t3.css).
        const layoutBar = page.locator('.brain-layouts');
        await expect(layoutBar.getByRole('radio', { name: 'Calendar' })).toBeInViewport({ ratio: 1 });
        await expect(layoutBar.getByRole('button', { name: 'How to read this' })).toBeInViewport({ ratio: 1 });
        await page.waitForLoadState('networkidle');
        await picture(page, `calendar-${theme}${compact ? '-compact' : ''}`);
        const { violations } = await new AxeBuilder({ page }).withTags(TAGS).exclude('.brain-host canvas').analyze();
        await test.info().attach('axe findings', { body: JSON.stringify(violations, null, 2), contentType: 'application/json' });
        const serious = violations
          .filter((v) => v.impact === 'serious' || v.impact === 'critical')
          .map((v) => `${v.id} (${v.impact}) ${v.help}, at ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
        expect(serious).toEqual([]);
        expect(errors).toEqual([]);
      });
    });
  }
}
