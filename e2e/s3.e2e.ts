// The AI's status at the foot of the rail and the work drawer it opens, on the e2e record, whose setup ran every task
// with No-AI (serve.ts). The drawer opens and closes from the keyboard with focus going in and back, leaves focus where
// a quick Tab put it, takes Escape before a side panel under it, and lists the setup's runs and this month's tokens.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect as baseExpect, type Page, test } from '@playwright/test';
import { quietAgents } from './agents.ts';
import { railTo } from './rail.ts';
import { runFolder } from './run.ts';

// The first load reads the whole record, which takes longer than five seconds on a busy machine.
const expect = baseExpect.configure({ timeout: 30_000 });

const token = () => readFileSync(join(runFolder(), 'home', 'token'), 'utf8').trim();

/**
 * Opens the record past the first run, in `theme` when one is given. The page reads its settings as past the first run
 * rather than skipping it, which would save that on the server, which every file shares: the smoke test's first test
 * needs the record still new. It answers its own agents' stream, so no other test's agent moves it, and axe can wait
 * for an idle network.
 */
async function openRecord(page: Page, theme?: string) {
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

const TASKS = ['Tagging', 'Filing', 'Linking', 'Hubs', 'Layers', 'Review'];

test('the rail says the organiser is idle, and the drawer opens and closes from the keyboard', async ({ page }) => {
  const errors = watchErrors(page);
  const rail = await openRecord(page);

  // The whole sentence names the button; the rail shows its short form.
  const status = rail.getByRole('button', { name: 'Organiser idle' });
  await expect(status).toBeVisible();
  await expect(status).toHaveText('Idle');
  await expect(status).toHaveAttribute('title', 'Organiser idle');
  await expect(status).toHaveAttribute('aria-expanded', 'false');

  // Enter opens the drawer and focus goes to its heading.
  await status.focus();
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('complementary', { name: 'Work' });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole('heading', { name: 'Work', level: 2 })).toBeFocused();
  await expect(status).toHaveAttribute('aria-expanded', 'true');
  await expect(drawer).toContainText('Organiser idle');

  // One row for each of the setup's runs, all No-AI, done and without tokens.
  const rows = drawer.getByRole('listitem');
  for (const task of TASKS) {
    const row = rows.filter({ has: page.locator('.work-task', { hasText: new RegExp(`^${task}$`) }) }).first();
    await expect(row).toContainText('No-AI');
    await expect(row).toContainText('Done');
    await expect(row).toContainText('No tokens');
    await expect(row).toContainText(/took \d+ (s|min)/);
  }
  // Nothing runs, so no row has a progress bar and none is running.
  await expect(drawer.getByRole('progressbar')).toHaveCount(0);
  await expect(drawer.locator('.work-row.running')).toHaveCount(0);

  // The month's tokens: none, for a record organised without a model.
  await expect(drawer.getByRole('heading', { name: 'Tokens this month', level: 3 })).toBeVisible();
  const meter = drawer.getByRole('meter', { name: 'Remote model tokens this month' });
  await expect(meter).toHaveAttribute('aria-valuenow', '0');
  await expect(meter).toHaveAttribute('aria-valuetext', /^0 of [\d,]+ tokens$/);
  await expect(drawer).toContainText('0 tokens, no cap');
  await expect(drawer).not.toContainText('$');

  // Escape closes it and focus goes back to the button.
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(status).toBeFocused();
  await expect(status).toHaveAttribute('aria-expanded', 'false');

  // Space opens it again; from the heading, Shift+Tab reaches the button, which closes it.
  await page.keyboard.press('Space');
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole('heading', { name: 'Work', level: 2 })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(status).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(drawer).toBeHidden();
  await expect(status).toBeFocused();

  // The drawer's own Close button, reached by Tab, closes it too.
  await page.keyboard.press('Enter');
  await expect(drawer).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(drawer.getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(drawer).toBeHidden();
  await expect(status).toBeFocused();

  expect(errors).toEqual([]);
});

test('the drawer leaves focus where a Tab pressed the moment it opens put it', async ({ page }) => {
  const errors = watchErrors(page);
  const rail = await openRecord(page);
  // What that Tab does, done inside the page as the drawer shows: no key press from out here could be timed so.
  await page.evaluate(() => {
    new MutationObserver((_, observer) => {
      const close = document.querySelector<HTMLElement>('#work-drawer button');
      if (!close) return;
      observer.disconnect();
      close.focus();
    }).observe(document.body, { childList: true, subtree: true });
  });
  await rail.getByRole('button', { name: 'Organiser idle' }).press('Enter');
  const drawer = page.getByRole('complementary', { name: 'Work' });
  await expect(drawer).toBeVisible();
  // The page has had time to take focus back.
  await page.waitForTimeout(300);
  await expect(drawer.getByRole('button', { name: 'Close' })).toBeFocused();
  expect(errors).toEqual([]);
});

test('the drawer takes Escape before a side panel under it', async ({ page }) => {
  const errors = watchErrors(page);
  const rail = await openRecord(page);
  await railTo(page, 'Guide');
  const guide = page.getByRole('complementary', { name: 'Reading your brain' });
  await expect(guide).toBeVisible();

  const status = rail.getByRole('button', { name: 'Organiser idle' });
  await status.click();
  const drawer = page.getByRole('complementary', { name: 'Work' });
  await expect(drawer).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(guide).toBeVisible();
  await expect(status).toBeFocused();

  // The next Escape is the panel's.
  await page.keyboard.press('Escape');
  await expect(guide).toBeHidden();
  expect(errors).toEqual([]);
});

// axe over the open drawer and the status button, in a dark theme and a light one, at the gate axe.e2e.ts uses. The
// colours in all six themes are checked in test/web/work.test.ts.
for (const theme of ['dusk', 'paper']) {
  test(`axe finds nothing serious in the open drawer, ${theme}`, async ({ page }) => {
    const errors = watchErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const rail = await openRecord(page, theme);
    await rail.getByRole('button', { name: 'Organiser idle' }).click();
    await expect(page.getByRole('complementary', { name: 'Work' }).getByRole('listitem').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .include('#work-drawer')
      .include('.rail-work')
      .analyze();
    const found = violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
    expect(found).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('the rail says when Live capture is on', async ({ page }) => {
  const errors = watchErrors(page);
  // The page sees Live capture on through its own rewritten status; the server's stays off.
  await page.route('**/api/status', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { live?: { on: boolean } };
    if (body.live) body.live.on = true;
    await route.fulfill({ response: res, json: body });
  });
  const rail = await openRecord(page);
  const status = rail.getByRole('button', { name: 'Live capture on' });
  await expect(status).toHaveText('Live');
  await status.click();
  await expect(page.getByRole('complementary', { name: 'Work' })).toContainText('Live capture on');
  expect(errors).toEqual([]);
});
