// The folder map in Threads: the Map switch, the boxes with their counts and badges, a box that filters Threads to its
// folder from the mouse and from the keyboard, Escape, the compact layout and the line for a record with no folders.
// Then axe over the map in every theme, wide and compact. The demo record's dates are fixed, so which badge a folder
// wears depends on today: the tests check that each box has one, not which.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect as baseExpect, type Locator, type Page, test } from '@playwright/test';
import { THEMES } from '../web/src/themes.ts';
import { quietAgents } from './agents.ts';
import { runFolder } from './run.ts';

// Threads first loads the whole record, which takes longer than five seconds on a busy machine.
const expect = baseExpect.configure({ timeout: 30_000 });

const token = () => readFileSync(join(runFolder(), 'home', 'token'), 'utf8').trim();

/** A box's accessible name: its folder, its count and its badge. */
const BOX_NAME = /^(.+), ([\d,]+) entr(?:y|ies), (new|active|quiet|left alone)$/;

async function openThreads(page: Page): Promise<void> {
  // The agents' stream stays open, and the axe tests wait for an idle network (e2e/agents.ts).
  await quietAgents(page);
  await page.goto(`/?seedview=threads#token=${token()}`);
  await expect(page.getByRole('region', { name: 'Threads' })).toBeVisible();
}

const mapSwitch = (page: Page) => page.getByRole('switch', { name: 'Map' });
const folderMap = (page: Page) => page.getByRole('region', { name: 'Folder map' });
const boxes = (page: Page): Locator => folderMap(page).getByRole('group', { name: /sized by their entries$/ }).getByRole('button');

/** Turns the map on and waits for its boxes. */
async function showMap(page: Page): Promise<void> {
  const sw = mapSwitch(page);
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await expect(boxes(page).first()).toBeVisible();
}

async function boxNames(page: Page): Promise<string[]> {
  return boxes(page).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
}

/** The folder a box stands for, from its name. */
function folderOf(name: string): string {
  const m = BOX_NAME.exec(name);
  if (!m) throw new Error(`Not a box's name: ${name}`);
  return m[1]!;
}

async function expectFiltered(page: Page, folder: string): Promise<void> {
  await expect(folderMap(page)).toBeHidden();
  await expect(mapSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByRole('region', { name: folder, exact: true }).getByRole('heading', { level: 2, name: folder, exact: true })).toBeVisible();
}

test.describe.configure({ mode: 'parallel' });

test('the Map switch draws each folder as a box with its count and badge, and a box filters Threads to it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // The boxes grow in from 97%, which would move their edges while the positions below are read.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openThreads(page);
  // The switch sits by the Folders heading in the side list.
  await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('switch', { name: 'Map' })).toBeVisible();
  await showMap(page);

  const names = await boxNames(page);
  expect(names.length).toBeGreaterThan(1);
  for (const name of names) expect(name).toMatch(BOX_NAME);
  // Each folder once, and none of them the Inbox.
  const folders = names.map(folderOf);
  expect(new Set(folders).size).toBe(folders.length);
  expect(folders).not.toContain('Inbox');
  // The biggest boxes show their name, count and badge.
  const big = folderMap(page).locator('.s4-tier-full').first();
  await expect(big.locator('.s4-name')).toBeVisible();
  await expect(big.locator('.s4-count')).toHaveText(/^[\d,]+ entr(y|ies)$/);
  await expect(big.locator('.s4-badge')).toHaveText(/^(New|Active|Quiet|Left alone)$/);
  // The legend says what each badge means.
  await expect(folderMap(page).getByRole('list', { name: 'What the badges mean' }).getByRole('listitem')).toHaveCount(4);

  // The first box in the Tab order is the top-left one.
  const canvas = await folderMap(page).locator('.s4-canvas').boundingBox();
  const first = await boxes(page).first().boundingBox();
  expect(Math.abs(first!.x - canvas!.x)).toBeLessThan(12);
  expect(Math.abs(first!.y - canvas!.y)).toBeLessThan(12);

  const pick = folders[0]!;
  await boxes(page).first().click();
  await expectFiltered(page, pick);
  await expect(page.getByRole('navigation', { name: 'Sections' }).locator('button[aria-current="true"]')).toContainText(pick);
  expect(errors).toEqual([]);
});

test('the boxes work from the keyboard, in reading order, and Escape puts the list back', async ({ page }) => {
  await openThreads(page);
  await showMap(page);
  const names = await boxNames(page);

  // Tab walks the boxes in the order the page lists them, which is the reading order.
  await boxes(page).first().focus();
  await page.keyboard.press('Tab');
  await expect(boxes(page).nth(1)).toBeFocused();

  // Escape closes the map and hands the focus back to the switch.
  await page.keyboard.press('Escape');
  await expect(folderMap(page)).toBeHidden();
  await expect(mapSwitch(page)).toBeFocused();
  await expect(mapSwitch(page)).toHaveAttribute('aria-checked', 'false');

  // Space turns it on again, and Enter on a box filters.
  await page.keyboard.press('Space');
  await expect(boxes(page).nth(1)).toBeVisible();
  await boxes(page).nth(1).focus();
  await page.keyboard.press('Enter');
  await expectFiltered(page, folderOf(names[1]!));
});

test('a folder row in the side list puts the list back', async ({ page }) => {
  await openThreads(page);
  await showMap(page);
  const folder = folderOf((await boxNames(page))[0]!);
  const sections = page.getByRole('navigation', { name: 'Sections' });
  await sections.locator('button.row-button', { has: page.getByText(folder, { exact: true }) }).click();
  await expectFiltered(page, folder);
});

test('a record with no folders says what makes them', async ({ page }) => {
  await page.route('**/api/folders/map', (route) => route.fulfill({ json: { folders: [] } }));
  await openThreads(page);
  await mapSwitch(page).click();
  await expect(folderMap(page).getByText(/^No folders yet\./)).toBeVisible();
  await expect(boxes(page)).toHaveCount(0);
});

test.describe('compact', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the switch sits by the section chips and the map fills the width', async ({ page }) => {
    await openThreads(page);
    await showMap(page);
    const map = await folderMap(page).boundingBox();
    expect(map!.width).toBeGreaterThan(300);
    for (const name of await boxNames(page)) expect(name).toMatch(BOX_NAME);
    const folder = folderOf((await boxNames(page))[0]!);
    await boxes(page).first().click();
    await expectFiltered(page, folder);
  });
});

/** Serves this page the record's settings with another theme, as e2e/axe.e2e.ts does. */
async function showTheme(page: Page, key: string): Promise<void> {
  await page.route('**/api/settings', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { appearance?: { theme: string } };
    if (body.appearance) body.appearance.theme = key;
    await route.fulfill({ response: res, json: body });
  });
}

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const FAILS = new Set(['serious', 'critical']);

for (const theme of THEMES) {
  for (const [layout, viewport] of [
    ['wide', { width: 1440, height: 900 }],
    ['compact', { width: 390, height: 844 }],
  ] as const) {
    test(`axe finds nothing serious on the map, ${theme.name}, ${layout}`, async ({ page }, info) => {
      await page.setViewportSize(viewport);
      // No entrance half-way through: a fading box isn't the colour shown.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await showTheme(page, theme.key);
      await openThreads(page);
      await showMap(page);
      await page.waitForLoadState('networkidle');
      const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
      await info.attach('axe findings', { body: JSON.stringify(violations, null, 2), contentType: 'application/json' });
      const failing = violations
        .filter((v) => FAILS.has(v.impact ?? ''))
        .map((v) => `${v.id} (${v.impact}) ${v.help}, at ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`);
      expect(failing).toEqual([]);
    });
  }
}
