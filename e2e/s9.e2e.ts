// The AI's status in a compact window, where the tabs replace the rail and its status button: the status leads More's
// sheet and opens the work drawer, which closes from Escape, its Close button or a second choice of the item with focus
// back on the More tab, and sits clear of the tab bar. While work goes on (here Live capture, rewritten on the page) the
// More tab carries a dot and says so to a screen reader. Then axe over the open drawer and the tab bar.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect as baseExpect, type Page, test } from '@playwright/test';
import { quietAgents } from './agents.ts';
import { runFolder } from './run.ts';

// The first load reads the whole record, which takes longer than five seconds on a busy machine.
const expect = baseExpect.configure({ timeout: 30_000 });

const token = () => readFileSync(join(runFolder(), 'home', 'token'), 'utf8').trim();

test.use({ viewport: { width: 390, height: 844 } });

/** Opens the record past the first run, in `theme` when one is given, as e2e/s3.e2e.ts does. Returns the tab bar. */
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
  const tabs = page.getByRole('navigation', { name: 'Views' });
  await expect(tabs).toBeVisible();
  await expect(tabs).toHaveClass(/compact-tabs/);
  await expect(page.getByRole('dialog', { name: 'First run' })).toHaveCount(0);
  return tabs;
}

/** The page sees Live capture on through its own rewritten status; the server's stays off. */
async function liveOn(page: Page) {
  await page.route('**/api/status', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { live?: { on: boolean } };
    if (body.live) body.live.on = true;
    await route.fulfill({ response: res, json: body });
  });
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

// The page polls its status. A poll still in a rewrite above when the test ends meets a page that is closing, and
// reading its response fails with "Response has been disposed", failing a test that had passed. The routes go before
// the page closes, and a rewrite left running then is dropped.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('the status leads More, and the drawer opens and closes with focus back on the More tab', async ({ page }) => {
  const errors = watchErrors(page);
  // The drawer slides in; without motion its box is measured where it stops.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const tabs = await openRecord(page);
  const more = tabs.getByRole('button', { name: /^More/ });
  const drawer = page.getByRole('complementary', { name: 'Work' });
  const heading = drawer.getByRole('heading', { name: 'Work', level: 2 });

  // Idle: no dot, and the tab's name is its label (and the review badge, if the record has notes to review).
  await expect(more).not.toHaveAccessibleName(/Idle/);
  await expect(more.locator('.tab-dot')).toHaveCount(0);

  // More's first item is the status, and the sheet opens with focus on it.
  await more.click();
  const menu = page.getByRole('menu', { name: 'More' });
  const status = menu.getByRole('menuitem').first();
  await expect(status).toHaveAccessibleName('Organiser idle');
  await expect(status).toHaveText('Organiser idle');
  await expect(status).toBeFocused();
  await expect(status).toHaveAttribute('aria-expanded', 'false');

  // Choosing it closes the sheet and opens the drawer, with focus on its heading.
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(drawer).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(drawer).toContainText('Organiser idle');

  // The drawer takes the window's width less the gap on each side, and stops above the tab bar.
  const box = (await drawer.boundingBox())!;
  const bar = (await tabs.boundingBox())!;
  expect(Math.round(box.x)).toBe(12);
  expect(Math.round(box.x + box.width)).toBe(390 - 12);
  expect(box.y + box.height).toBeLessThanOrEqual(bar.y);

  // Escape closes it, and focus goes back to the More tab.
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(more).toBeFocused();

  // The drawer's Close button does the same.
  await more.click();
  await menu.getByRole('menuitem', { name: 'Organiser idle' }).click();
  await expect(heading).toBeFocused();
  await drawer.getByRole('button', { name: 'Close' }).click();
  await expect(drawer).toBeHidden();
  await expect(more).toBeFocused();

  // So does a second choice of the item. With the drawer open, the item says so.
  await more.click();
  await menu.getByRole('menuitem', { name: 'Organiser idle' }).click();
  await expect(drawer).toBeVisible();
  await more.click();
  await expect(status).toHaveAttribute('aria-expanded', 'true');
  await expect(status).toHaveAttribute('aria-controls', 'work-drawer');
  await expect(status).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(drawer).toBeHidden();
  await expect(more).toBeFocused();

  // With the sheet open over the drawer, Escape closes the sheet first, and the next one the drawer.
  await page.keyboard.press('Enter');
  await expect(menu).toBeVisible();
  // The sheet moves focus to its first item after it draws; Enter before then would go to the More tab.
  await expect(status).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(heading).toBeFocused();
  await more.click();
  // The sheet listens for Escape from the same effect that focuses its first item.
  await expect(status).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(drawer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(more).toBeFocused();

  expect(errors).toEqual([]);
});

test('with Live capture on, the item says so and the More tab carries the dot', async ({ page }) => {
  const errors = watchErrors(page);
  await liveOn(page);
  const tabs = await openRecord(page);
  const more = tabs.getByRole('button', { name: /^More/ });

  // The name still starts with the word a person sees, and goes on with the sentence's short form.
  await expect(more).toHaveAccessibleName(/^More ?\(Live\)/);
  const dot = more.locator('.tab-dot');
  await expect(dot).toBeVisible();
  await expect(dot).toHaveCSS('animation-name', 'none');

  await more.click();
  const status = page.getByRole('menu', { name: 'More' }).getByRole('menuitem').first();
  await expect(status).toHaveAccessibleName('Live capture on');
  await status.click();
  await expect(page.getByRole('complementary', { name: 'Work' })).toContainText('Live capture on');
  expect(errors).toEqual([]);
});

// axe over the open drawer and the tab bar, in a dark theme and a light one, at the gate axe.e2e.ts uses. Live capture is
// on, so the dot and the tab's hidden words are in the scan.
for (const theme of ['dusk', 'paper']) {
  test(`axe finds nothing serious over the open drawer and the tab bar, ${theme}`, async ({ page }) => {
    const errors = watchErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await liveOn(page);
    const tabs = await openRecord(page, theme);
    await tabs.getByRole('button', { name: /^More/ }).click();
    await page.getByRole('menu', { name: 'More' }).getByRole('menuitem', { name: 'Live capture on' }).click();
    await expect(page.getByRole('complementary', { name: 'Work' }).getByRole('listitem').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .include('#work-drawer')
      .include('.compact-tabs')
      .analyze();
    const found = violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
    expect(found).toEqual([]);
    expect(errors).toEqual([]);
  });
}
