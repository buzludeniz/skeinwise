// Project cards in Profile, end to end, on the e2e record (organised with No-AI, so it has hubs): one card per live
// hub with the same fields in the same order, Compare setting chosen cards side by side in columns, and "Rests on"
// going to the brain with the hub's entries lit and counted. axe scans the cards here too, Compare on, since the
// Profile scan in axe.e2e.ts may run before they load.
//
// smoke.e2e.ts may run beside this file on the same record and expects the first-run dialog, so this test never
// finishes the first run: `?seedview=profile` opens the app on Profile with the dialog shut, and nothing is saved.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect as baseExpect, type Page, test } from '@playwright/test';
import type { Projects } from '../src/server/projects.ts';
import { FIELD_NAMES } from '../web/src/projects.ts';
import { runFolder } from './run.ts';

// Profile first loads the whole record, which can take a while on a busy machine.
const expect = baseExpect.configure({ timeout: 30_000 });
const token = () => readFileSync(join(runFolder(), 'home', 'token'), 'utf8').trim();

async function openProfile(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('about:blank');
  await page.goto(`/?seedview=profile#token=${token()}`);
  await expect(page.getByRole('heading', { name: 'Profile', level: 1 })).toBeVisible();
  return errors;
}

const projects = (page: Page) => page.getByRole('region', { name: 'Projects', exact: true });

async function served(page: Page): Promise<Projects> {
  const res = await page.request.get('/api/projects?tz=UTC', { headers: { 'X-Skeinwise-Token': token() } });
  expect(res.status()).toBe(200);
  return (await res.json()) as Projects;
}

test('shows one card per project, each with the same fields in the same order', async ({ page }) => {
  const errors = await openProfile(page);
  const want = await served(page);
  expect(want.projects.length).toBeGreaterThanOrEqual(3);
  const cards = projects(page).getByRole('article');
  await expect(cards).toHaveCount(want.projects.length);
  await expect(cards.getByRole('heading', { level: 3 })).toHaveText(want.projects.map((p) => p.name));
  for (const card of (await cards.all()).slice(0, 3)) {
    await expect(card.locator('dt')).toHaveText([...FIELD_NAMES]);
    await expect(card.getByRole('img')).toHaveAttribute('aria-label', /^(Entries by month|No entries) from \w{3} \d{4} to \w{3} \d{4}/);
    await expect(card.getByRole('button', { name: /^Rests on, / })).toBeVisible();
  }
  const first = want.projects[0]!;
  await expect(cards.first().locator('dd').first()).toHaveText(new RegExp(`^${first.entries} entr`));
  expect(errors).toEqual([]);
});

test('Compare sets two to four chosen cards side by side, and Escape leaves it', async ({ page }) => {
  const errors = await openProfile(page);
  const section = projects(page);
  await expect(section.getByRole('article').first()).toBeVisible();
  const names = await section.getByRole('article').getByRole('heading', { level: 3 }).allTextContents();
  const compare = section.getByRole('switch', { name: 'Compare' });
  await compare.click();
  await expect(compare).toHaveAttribute('aria-checked', 'true');
  await expect(section.getByText('Choose two to four projects to set side by side.')).toBeVisible();

  await section.getByRole('button', { name: `Choose ${names[0]}`, exact: true }).click();
  await expect(section.getByText('Choose one more to set them side by side.')).toBeVisible();
  // The second by keyboard: the card moves into the row, and its Choose button keeps the focus.
  const second = section.getByRole('button', { name: `Choose ${names[1]}`, exact: true });
  await second.focus();
  await page.keyboard.press('Enter');
  const side = section.getByRole('group', { name: 'Side by side' });
  await expect(side.getByRole('article')).toHaveCount(2);
  await expect(side.getByRole('button', { name: `Choose ${names[1]}`, exact: true })).toBeFocused();
  await expect(side.getByRole('button', { name: `Choose ${names[1]}`, exact: true })).toHaveAttribute('aria-pressed', 'true');

  await section.getByRole('button', { name: `Choose ${names[2]}`, exact: true }).click();
  await expect(side.getByRole('article')).toHaveCount(3);
  await expect(side.getByRole('article').getByRole('heading', { level: 3 })).toHaveText(names.slice(0, 3));
  // Columns: one row, left to right in the order chosen.
  const boxes = await Promise.all((await side.getByRole('article').all()).map((a) => a.boundingBox()));
  expect(boxes.every((b) => b && Math.abs(b.y - boxes[0]!.y) < 2)).toBe(true);
  expect(boxes.map((b) => b!.x)).toEqual([...boxes.map((b) => b!.x)].sort((a, b) => a - b));
  await expect(section.getByText('3 side by side.')).toBeVisible();

  const scan = await new AxeBuilder({ page }).include('.s2-projects').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const bad = scan.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
  expect(bad).toEqual([]);

  await page.keyboard.press('Escape');
  await expect(compare).toHaveAttribute('aria-checked', 'false');
  await expect(compare).toBeFocused();
  await expect(side).toHaveCount(0);
  await expect(section.getByRole('article')).toHaveCount(names.length);
  expect(errors).toEqual([]);
});

test('Rests on lights the hub’s entries in the brain, and the brain counts them', async ({ page }) => {
  const errors = await openProfile(page);
  const card = projects(page).getByRole('article').first();
  await expect(card).toBeVisible();
  const name = (await card.getByRole('heading', { level: 3 }).textContent())!;
  const count = (await card.locator('dd').first().textContent())!;
  expect(count).toMatch(/^\d[\d,]* entr/);
  await card.getByRole('button', { name: `Rests on, ${name}`, exact: true }).click();
  // The Brain opens on the Neural view, whose inspector counts and names what is lit; the Graph's chip says the same.
  await expect(page.getByRole('region', { name: 'Brain, Neural view' })).toBeVisible();
  const insp = page.getByRole('complementary', { name: 'What is lit' });
  await expect(insp.getByRole('heading', { level: 2 })).toHaveText(`${count} lit`);
  await expect(insp).toContainText(`${name}.`);
  await page.getByRole('radiogroup', { name: 'View' }).getByRole('radio', { name: 'Graph' }).click();
  await expect(page.locator('.lit-chip')).toContainText(`${name} · ${count}`);
  expect(errors).toEqual([]);
});
