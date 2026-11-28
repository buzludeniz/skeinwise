// The brain's next-step card and its time list, end to end. The card's step on the organised demo record (serve.ts's,
// organised under No-AI) and on a fresh one, and a month in the time list lighting its points and clearing them on a
// second press.
//
// smoke.e2e.ts may run beside this file on the same record and expects the first-run dialog, so this test changes
// nothing on the server: the brain opens through its seed view, which shuts the dialog without saving. The fresh record
// is the organised one with the organiser's answer rewritten in the page's own requests (no runs, nothing to review),
// and the organiser run the card starts is answered by the test, never by the server.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect as baseExpect, type APIRequestContext, type Page, test } from '@playwright/test';
import { plural } from '../web/src/format.ts';
import { foldYears } from '../web/src/timeList.ts';
import type { Table } from '../web/src/types.ts';
import { runFolder } from './run.ts';

const expect = baseExpect.configure({ timeout: 30_000 });
const token = () => readFileSync(join(runFolder(), 'home', 'token'), 'utf8').trim();

async function get<T>(request: APIRequestContext, path: string): Promise<T> {
  const res = await request.get(`/api/${path}`, { headers: { 'X-Skeinwise-Token': token() } });
  expect(res.ok(), `GET /api/${path}`).toBe(true);
  return (await res.json()) as T;
}

/** Opens the brain by its seed view and waits for its canvas; collects the page's errors. */
async function openBrain(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`/?seedview=brain#token=${token()}`);
  await expect(page.locator('.brain-host canvas')).toBeVisible();
  return errors;
}

/**
 * Loads the brain again in the same tab, so its sessionStorage stays. The page takes the token out of the address, so
 * going to the seed view's address from it would only change the hash: the stop on a blank page makes it a new load.
 */
async function reopenBrain(page: Page): Promise<void> {
  await page.goto('about:blank');
  await page.goto(`/?seedview=brain#token=${token()}`);
  // The time list shows once the record is in, and the organiser's answer comes with it: the card has decided.
  await expect(timeToggle(page)).toBeVisible();
}

const timeToggle = (page: Page) => page.locator('.s6-time').getByRole('button', { name: 'Time', exact: true });

/** axe over one part of the page, at axe.e2e.ts's bar: no serious or critical WCAG 2.0/2.1 A or AA finding. */
async function noSeriousFinding(page: Page, selector: string): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).include(selector).analyze();
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

const ORGANISER = (url: URL) => url.pathname === '/api/organiser';

/** The page's GET /api/organiser answers as a record nobody has organised: no runs, nothing to review. */
async function asFresh(page: Page): Promise<void> {
  await page.route(
    ORGANISER,
    async (route) => {
      const response = await route.fetch();
      const json = (await response.json()) as Record<string, unknown>;
      await route.fulfill({ response, json: { ...json, runs: [], review: [] } });
    },
  );
}

const card = (page: Page) => page.getByRole('complementary', { name: 'Next step' });

test('the card offers the review list on the organised record', async ({ page, request }) => {
  const { review } = await get<{ review: unknown[] }>(request, 'organiser');
  // demo.test.ts holds the demo to two notes for review after organising.
  expect(review.length).toBeGreaterThan(0);
  const errors = await openBrain(page);

  const go = card(page).getByRole('button', { name: `Review ${plural(review.length, 'change')}` });
  await expect(go).toBeVisible();
  await expect(card(page)).toContainText(`a change ready for ${plural(review.length, 'note')}`);
  await noSeriousFinding(page, '.s6-next');

  await go.click();
  await expect(page.getByRole('region', { name: 'Review' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('the card offers a first run on a fresh record, and closing it holds until the step changes', async ({ page }) => {
  await asFresh(page);
  let asked: unknown = null;
  await page.route(
    (url) => url.pathname === '/api/organise',
    (route) => {
      asked = route.request().postDataJSON();
      return route.fulfill({ status: 503, json: { error: 'The test holds the run back.' } });
    },
  );
  const errors = await openBrain(page);

  await expect(card(page)).toContainText(/^Your record holds [\d,]+ entries that the organiser hasn’t sorted yet\./);
  const go = card(page).getByRole('button', { name: 'Organise my record' });
  await expect(go).toBeEnabled();
  await go.click();
  // The whole record, as the Organiser screen's own button starts a first run.
  await expect.poll(() => asked).toEqual({ task: 'all', scope: 'all' });
  await expect(page.getByText('The test holds the run back.')).toBeVisible();

  await card(page).getByRole('button', { name: 'Hide this step' }).click();
  await expect(card(page)).toBeHidden();
  // Closed for this tab's session: a reload keeps it away.
  await reopenBrain(page);
  await expect(card(page)).toBeHidden();
  // The step changes (the record is organised after all), and the card is back with it.
  await page.unroute(ORGANISER);
  await reopenBrain(page);
  await expect(card(page).getByRole('button', { name: /^Review \d+ changes?$/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a month in the time list lights its points, and a second press clears them', async ({ page, request }) => {
  const years = foldYears(await get<Table>(request, 'table?x=time&y=speaker'));
  const year = years[0]!;
  const month = year.months[0]!;
  const errors = await openBrain(page);

  const toggle = timeToggle(page);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  const list = page.getByRole('group', { name: 'Entries by month' });
  // Only the newest year starts open.
  await expect(list.getByRole('button', { name: `${year.year}, ${plural(year.count, 'entry', 'entries')}` })).toHaveAttribute('aria-expanded', 'true');
  if (years[1]) await expect(list.getByRole('button', { name: new RegExp(`^${years[1].year}, `) })).toHaveAttribute('aria-expanded', 'false');
  await noSeriousFinding(page, '.s6-time');

  const press = list.getByRole('button', { name: `${month.label}, ${plural(month.count, 'entry', 'entries')}` });
  await press.click();
  // The demo is far under the brain's sample size, so every entry of the month is a point: the counts agree.
  await expect(page.locator('.lit-chip')).toContainText(`${month.label} · ${plural(month.count, 'entry', 'entries')}`);
  await expect(press).toHaveAttribute('aria-pressed', 'true');

  await press.click();
  await expect(page.locator('.lit-chip')).toBeHidden();
  await expect(press).toHaveAttribute('aria-pressed', 'false');

  // Escape folds the list back to its button.
  await press.focus();
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(errors).toEqual([]);
});
