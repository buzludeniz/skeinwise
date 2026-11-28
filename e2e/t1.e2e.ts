// Stream, the first time layout, on the e2e record (serve.ts): the Layout control offers it, and choosing it shows the
// year labels under the stream and the How to read this box with Stream's Place line, with the camera holding still;
// leaving it takes the labels away. An agent's set_layout lands it too. axe finds nothing serious or critical in it, in
// a dark theme and a light one, wide and compact.
//
// The page sees its own settings: past the first run, on Clusters, in the theme a test asks for. A layout chosen here
// is answered without reaching the server, so the record's saved layout, which other tests open on, never changes.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect as baseExpect, type Page, test } from '@playwright/test';
import { stream } from '../web/src/layouts/stream.ts';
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

/** Opens the brain by its seed view: `brain` on Clusters, `stream` on Stream. */
async function openBrain(page: Page, seed: 'brain' | 'stream', motion: 'reduce' | 'no-preference', theme?: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.emulateMedia({ reducedMotion: motion });
  await ownSettings(page, theme);
  await page.goto(`/?seedview=${seed}#token=${token()}`);
  await expect(page.locator('.brain-host canvas')).toBeVisible();
  return errors;
}

/** Every year from the record's first dated point to its last, in UTC: what Stream labels. */
async function recordYears(page: Page): Promise<string[]> {
  const res = await page.request.get('/api/brain', { headers: { 'X-Skeinwise-Token': token() } });
  expect(res.ok()).toBe(true);
  // Packed (packBrain): column 7 holds each time as the step from the last dated one, or null.
  const { points } = (await res.json()) as { points: (number | string | null)[][] };
  let t = 0;
  const years: number[] = [];
  for (const step of points[7]!) {
    if (typeof step !== 'number') continue;
    t += step;
    years.push(new Date(t).getUTCFullYear());
  }
  const out: string[] = [];
  for (let y = Math.min(...years); y <= Math.max(...years); y++) out.push(String(y));
  return out;
}

const layouts = (page: Page) => page.getByRole('radiogroup', { name: 'Layout' });
const yearLabels = (page: Page) => page.locator('.brain-labels .ring-label');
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

test('the Layout control offers Stream: the years under it, its box, a camera that holds still, and nothing left behind', async ({ page }) => {
  await quietAgents(page);
  const errors = await openBrain(page, 'brain', 'no-preference');
  const years = await recordYears(page);
  expect(years.length).toBeGreaterThan(1);
  await expect(layouts(page).getByRole('radio', { name: 'Clusters' })).toHaveAttribute('aria-checked', 'true');
  await expect(yearLabels(page)).toHaveCount(0);

  const choice = layouts(page).getByRole('radio', { name: 'Stream' });
  await choice.click();
  await expect(choice).toHaveAttribute('aria-checked', 'true');
  await expect(yearLabels(page)).toHaveText(years);
  // The box opens by itself, with Stream's own Place line and then the other three.
  const box = readingBox(page);
  await expect(box).toBeVisible();
  await expect(box.locator('dt')).toHaveText(['Place', 'Colour', 'Size', 'Lines']);
  await expect(box.locator('dd').first()).toHaveText(stream.reading);

  // Past the glide, with motion allowed: the camera holds still, as the layout says.
  await page.waitForTimeout(2500);
  const [before, after] = await twoPictures(page);
  expect(after.equals(before)).toBe(true);
  await picture(page, 'stream');
  // The camera fits the labels too: each one sits inside the canvas, left to right.
  const canvas = (await page.locator('.brain-host canvas').boundingBox())!;
  const xs: number[] = [];
  for (const label of await yearLabels(page).all()) {
    const b = (await label.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(canvas.x);
    expect(b.x + b.width).toBeLessThanOrEqual(canvas.x + canvas.width);
    expect(b.y).toBeGreaterThanOrEqual(canvas.y);
    expect(b.y + b.height).toBeLessThanOrEqual(canvas.y + canvas.height);
    xs.push(b.x);
  }
  expect(xs).toEqual([...xs].sort((a, b) => a - b));

  // Leaving it takes its labels away.
  await layouts(page).getByRole('radio', { name: 'Clusters' }).click();
  await expect(yearLabels(page)).toHaveCount(0);
  await expect(box).toBeHidden();
  expect(errors).toEqual([]);
});

test('lands Stream at once when the system asks for less motion, and leaves it the same way', async ({ page }) => {
  await quietAgents(page);
  const errors = await openBrain(page, 'stream', 'reduce');
  await expect(layouts(page).getByRole('radio', { name: 'Stream' })).toHaveAttribute('aria-checked', 'true');
  await expect(yearLabels(page)).toHaveText(await recordYears(page));
  await layouts(page).getByRole('radio', { name: 'Brain' }).click();
  await expect(yearLabels(page)).toHaveCount(0);
  // Activity's rings show at once too, with no glide to wait for.
  await layouts(page).getByRole('radio', { name: 'Activity' }).click();
  await expect(yearLabels(page).first()).toBeAttached();
  expect(errors).toEqual([]);
});

test("follows an agent's set_layout to Stream", async ({ page }) => {
  const say = await fakeAgent(page);
  const errors = await openBrain(page, 'brain', 'reduce');
  await expect(layouts(page).getByRole('radio', { name: 'Clusters' })).toHaveAttribute('aria-checked', 'true');
  say({ type: 'set_layout', layout: 'stream', reason: 'Your record over time' });
  const caption = page.getByRole('region', { name: 'What the agent is showing' });
  await expect(caption.getByText('Your record over time', { exact: true })).toBeVisible();
  await expect(layouts(page).getByRole('radio', { name: 'Stream' })).toHaveAttribute('aria-checked', 'true');
  await expect(yearLabels(page)).toHaveText(await recordYears(page));
  expect(errors).toEqual([]);
});

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

for (const [theme, name] of [
  ['dusk', 'Dusk'],
  ['paper', 'Paper'],
] as const) {
  for (const compact of [false, true]) {
    test.describe(`axe on Stream, ${name}${compact ? ', compact' : ''}`, () => {
      if (compact) test.use({ viewport: { width: 390, height: 844 } });

      test('finds nothing serious or critical, with its labels and its box showing', async ({ page }) => {
        await quietAgents(page);
        const errors = await openBrain(page, 'stream', 'reduce', theme);
        await expect(yearLabels(page).first()).toBeAttached();
        await expect(readingBox(page)).toBeVisible();
        // Four layouts and the box's button fit the width: on a phone the button keeps its name but shows its icon only.
        const layoutBar = page.locator('.brain-layouts');
        await expect(layoutBar.getByRole('radio', { name: 'Stream' })).toBeInViewport({ ratio: 1 });
        await expect(layoutBar.getByRole('button', { name: 'How to read this' })).toBeInViewport({ ratio: 1 });
        await page.waitForLoadState('networkidle');
        await picture(page, `stream-${theme}${compact ? '-compact' : ''}`);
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
