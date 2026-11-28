// Week clock, the second time layout, on the e2e record (serve.ts): the Layout control offers it, and choosing it shows
// the hour labels round the rim and the weekdays up the midnight spoke, and the How to read this box with Week clock's
// Place line, with the camera holding still; leaving it takes the labels away. The command bar and an agent's
// set_layout land it too. axe finds nothing serious or critical in it, in a dark theme and a light one, wide and
// compact, where all five layouts and the box's button fit the width.
//
// The page sees its own settings: past the first run, on Clusters, in the theme a test asks for. A layout chosen here
// is answered without reaching the server, so the record's saved layout, which other tests open on, never changes.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect as baseExpect, type Locator, type Page, test } from '@playwright/test';
import { clock } from '../web/src/layouts/clock.ts';
import { fakeAgent, quietAgents } from './agents.ts';
import { runFolder } from './run.ts';

// The first load reads the whole record, which takes longer than five seconds on a busy machine.
const expect = baseExpect.configure({ timeout: 30_000 });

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

/** Opens the brain by its seed view: `brain` on Clusters, `clock` on Week clock. */
async function openBrain(page: Page, seed: 'brain' | 'clock', motion: 'reduce' | 'no-preference', theme?: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.emulateMedia({ reducedMotion: motion });
  await ownSettings(page, theme);
  await page.goto(`/?seedview=${seed}#token=${token()}`);
  await expect(page.locator('.brain-host canvas')).toBeVisible();
  return errors;
}

/** What Week clock labels, in its guides' order: four hours round the rim, then the weekdays out from the centre. */
const HOURS = ['00', '06', '12', '18'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const layouts = (page: Page) => page.getByRole('radiogroup', { name: 'Layout' });
const clockLabels = (page: Page) => page.locator('.brain-labels .ring-label');
const readingBox = (page: Page) => page.getByRole('complementary', { name: 'How to read this' });

/** A label's centre on the page. */
async function centre(label: Locator): Promise<{ x: number; y: number }> {
  const b = (await label.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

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

test('the Layout control offers Week clock: its hours and weekdays, its box, a camera that holds still, and nothing left behind', async ({ page }) => {
  await quietAgents(page);
  const errors = await openBrain(page, 'brain', 'no-preference');
  await expect(layouts(page).getByRole('radio', { name: 'Clusters' })).toHaveAttribute('aria-checked', 'true');
  await expect(clockLabels(page)).toHaveCount(0);

  const choice = layouts(page).getByRole('radio', { name: 'Week clock' });
  await choice.click();
  await expect(choice).toHaveAttribute('aria-checked', 'true');
  await expect(clockLabels(page)).toHaveText([...HOURS, ...DAYS]);
  // The box opens by itself, with Week clock's own Place line and then the other three.
  const box = readingBox(page);
  await expect(box).toBeVisible();
  await expect(box.locator('dt')).toHaveText(['Place', 'Colour', 'Size', 'Lines']);
  await expect(box.locator('dd').first()).toHaveText(clock.reading);

  // Past the glide, with motion allowed: the camera holds still, as the layout says.
  await page.waitForTimeout(2500);
  const [before, after] = await twoPictures(page);
  expect(after.equals(before)).toBe(true);
  await picture(page, 'clock');

  // The camera fits the labels too: each one sits inside the canvas.
  const canvas = (await page.locator('.brain-host canvas').boundingBox())!;
  for (const label of await clockLabels(page).all()) {
    const b = (await label.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(canvas.x);
    expect(b.x + b.width).toBeLessThanOrEqual(canvas.x + canvas.width);
    expect(b.y).toBeGreaterThanOrEqual(canvas.y);
    expect(b.y + b.height).toBeLessThanOrEqual(canvas.y + canvas.height);
  }
  // Read as the Place line says: midnight at the top, 06 to the right, noon at the foot, 18 to the left; and the
  // weekdays climb the midnight spoke, Monday nearest the centre.
  const labelled = (text: string) => centre(clockLabels(page).filter({ hasText: new RegExp(`^${text}$`) }));
  const [h00, h06, h12, h18] = await Promise.all(HOURS.map(labelled));
  expect(h00!.y).toBeLessThan(h06!.y);
  expect(h06!.y).toBeLessThan(h12!.y);
  expect(h18!.x).toBeLessThan(h00!.x);
  expect(h00!.x).toBeLessThan(h06!.x);
  const days = await Promise.all(DAYS.map(labelled));
  const ys = days.map((d) => d.y);
  expect(ys).toEqual([...ys].sort((a, b) => b - a));
  expect(ys.at(-1)!).toBeGreaterThan(h00!.y);
  for (const d of days) expect(Math.abs(d.x - h00!.x)).toBeLessThan(canvas.width / 20);

  // Leaving it takes its labels away.
  await layouts(page).getByRole('radio', { name: 'Clusters' }).click();
  await expect(clockLabels(page)).toHaveCount(0);
  await expect(box).toBeHidden();
  expect(errors).toEqual([]);
});

test('lands Week clock at once when the system asks for less motion, and leaves it the same way', async ({ page }) => {
  await quietAgents(page);
  const errors = await openBrain(page, 'clock', 'reduce');
  await expect(layouts(page).getByRole('radio', { name: 'Week clock' })).toHaveAttribute('aria-checked', 'true');
  await expect(clockLabels(page)).toHaveText([...HOURS, ...DAYS]);
  await layouts(page).getByRole('radio', { name: 'Brain' }).click();
  await expect(clockLabels(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the command bar goes to Week clock', async ({ page }) => {
  await quietAgents(page);
  const errors = await openBrain(page, 'brain', 'reduce');
  await expect(layouts(page).getByRole('radio', { name: 'Clusters' })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ControlOrMeta+k');
  const bar = page.getByRole('dialog', { name: 'Command bar' });
  await bar.getByRole('combobox').fill('go to week clock');
  await bar.getByRole('option').filter({ hasText: 'Go to Week clock layout' }).click();
  await expect(bar).toBeHidden();
  await expect(layouts(page).getByRole('radio', { name: 'Week clock' })).toHaveAttribute('aria-checked', 'true');
  await expect(clockLabels(page)).toHaveText([...HOURS, ...DAYS]);
  expect(errors).toEqual([]);
});

test("follows an agent's set_layout to Week clock", async ({ page }) => {
  const say = await fakeAgent(page);
  const errors = await openBrain(page, 'brain', 'reduce');
  await expect(layouts(page).getByRole('radio', { name: 'Clusters' })).toHaveAttribute('aria-checked', 'true');
  say({ type: 'set_layout', layout: 'clock', reason: 'Your week, hour by hour' });
  const caption = page.getByRole('region', { name: 'What the agent is showing' });
  await expect(caption.getByText('Your week, hour by hour', { exact: true })).toBeVisible();
  await expect(layouts(page).getByRole('radio', { name: 'Week clock' })).toHaveAttribute('aria-checked', 'true');
  await expect(clockLabels(page)).toHaveText([...HOURS, ...DAYS]);
  expect(errors).toEqual([]);
});

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

for (const [theme, name] of [
  ['dusk', 'Dusk'],
  ['paper', 'Paper'],
] as const) {
  for (const compact of [false, true]) {
    test.describe(`axe on Week clock, ${name}${compact ? ', compact' : ''}`, () => {
      if (compact) test.use({ viewport: { width: 390, height: 844 } });

      test('finds nothing serious or critical, with its labels and its box showing', async ({ page }) => {
        await quietAgents(page);
        const errors = await openBrain(page, 'clock', 'reduce', theme);
        await expect(clockLabels(page).first()).toBeAttached();
        await expect(readingBox(page)).toBeVisible();
        // All five layouts and the box's button fit the width, with nothing scrolled out of sight (t2.css).
        const layoutBar = page.locator('.brain-layouts');
        for (const radio of await layoutBar.getByRole('radio').all()) await expect(radio).toBeInViewport({ ratio: 1 });
        await expect(layoutBar.getByRole('button', { name: 'How to read this' })).toBeInViewport({ ratio: 1 });
        const group = layouts(page);
        expect(await group.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
        await page.waitForLoadState('networkidle');
        await picture(page, `clock-${theme}${compact ? '-compact' : ''}`);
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
