// The empty record's first step: on an empty brain the brain's own empty state shows the step the next-step card would
// (nextStep.ts's ADD_STEP), in the Neural view the Brain opens on and in the Graph, its button opens Add, the card
// itself stays away so the canvas says it once, the figure behind it keeps its credit, the line that says the figure is
// loading stands under it, and axe finds nothing serious or critical over either empty state in a dark theme and a light
// one.
//
// The record is emptied in the page's own requests only: GET /api/brain is answered with an empty brain, packed as the
// server packs one (packBrain), so nothing changes on the server, which smoke.e2e.ts may be using beside this file.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect as baseExpect, type Locator, type Page, test } from '@playwright/test';
import { type BrainData, packBrain } from '../src/server/queries.ts';
import { ADD_STEP } from '../web/src/nextStep.ts';
import { quietAgents } from './agents.ts';
import { runFolder } from './run.ts';

// The first load reads the whole record, which takes longer than five seconds on a busy machine.
const expect = baseExpect.configure({ timeout: 30_000 });

const token = () => readFileSync(join(runFolder(), 'home', 'token'), 'utf8').trim();

/** What brainData (src/server/queries.ts) builds from a record with no entries. */
const EMPTY: BrainData = {
  kinds: ['message', 'note', 'file'],
  speakers: [],
  sources: [],
  folders: [],
  projects: [],
  threads: {},
  points: [],
  total: 0,
  counts: { speaker: [], source: [], folder: [], project: [], noProject: 0, month: Array.from({ length: 12 }, () => 0) },
  links: [],
  hubs: [],
  organiser: false,
};

/**
 * Opens an empty record past the first run, in `theme` if given. The page is told the first run is done rather than
 * skipping it, so nothing is saved on the server, whose smoke test expects the first run. No agent speaks, and the
 * page's stream ends as it opens, so a wait for an idle network can end.
 */
async function openEmptyRecord(page: Page, theme?: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await quietAgents(page);
  await page.route('**/api/settings', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    const body = (await res.json()) as { firstRunDone?: boolean; appearance?: { theme: string } };
    body.firstRunDone = true;
    if (theme && body.appearance) body.appearance.theme = theme;
    await route.fulfill({ response: res, json: body });
  });
  const wire = JSON.stringify(packBrain(EMPTY));
  await page.route(
    (url) => url.pathname === '/api/brain',
    (route) => route.fulfill({ status: 200, contentType: 'application/json', body: wire }),
  );
  await page.goto(`/#token=${token()}`);
  await expect(page.getByRole('navigation', { name: 'Views' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'First run' })).toHaveCount(0);
  return errors;
}

/** The brain's empty state, once the empty record is in: the Neural view's, which the Brain opens on, or the Graph's. */
async function emptyState(page: Page, view: 'neural' | 'graph' = 'neural'): Promise<Locator> {
  const state = page.locator(view === 'neural' ? '.neural-view .neural-fallback' : '.brain-view .brain-fallback').filter({ hasText: 'Nothing woven yet' });
  await expect(state).toBeVisible();
  return state;
}

const showGraph = (page: Page) => page.getByRole('radiogroup', { name: 'View' }).getByRole('radio', { name: 'Graph' }).click();

const addButton = (state: Locator) => state.getByRole('button', { name: 'Add your first files', exact: true });
const card = (page: Page) => page.getByRole('complementary', { name: 'Next step' });

test('the empty brain shows the first step, its button opens Add, and no card says it again', async ({ page }) => {
  const errors = await openEmptyRecord(page);
  const state = await emptyState(page);

  await expect(state).toContainText(ADD_STEP.sentence);
  await expect(addButton(state)).toBeVisible();
  // The record is in (the empty state is drawn from it, and the organiser's answer came with it), so the card has
  // decided: it isn't drawn, under any step.
  await expect(card(page)).toHaveCount(0);
  await expect(page.locator('.s6-next')).toHaveCount(0);

  // The Graph says the same, and its button opens Add.
  await showGraph(page);
  const graph = await emptyState(page, 'graph');
  await expect(graph).toContainText(ADD_STEP.sentence);
  await expect(card(page)).toHaveCount(0);
  await addButton(graph).click();
  await expect(page.getByRole('complementary', { name: 'Add' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('the figure behind the empty brain keeps its credit', async ({ page }) => {
  const errors = await openEmptyRecord(page);
  await emptyState(page);
  // The Neural view draws its figure behind the first step, and the figure's licence asks for the credit wherever it is.
  const credit = page.locator('.neural-view .neural-credit');
  await expect(credit).toBeVisible();
  await expect(credit).toHaveText('Figure: Z-Anatomy, CC BY-SA 4.0, adapted: parts removed, decimated, regrouped.');
  await expect(credit.getByRole('link')).toHaveCount(3);
  expect(errors).toEqual([]);
});

test('the line that says the figure is loading stands under the first step, not behind it', async ({ page }) => {
  let send = () => {};
  const held = new Promise<void>((resolve) => (send = resolve));
  await page.route('**/models/nervous-system.glb.gz', async (route) => {
    await held;
    await route.continue();
  });
  const errors = await openEmptyRecord(page);
  const state = await emptyState(page);
  const line = page.getByRole('status').filter({ hasText: 'Loading the figure…' });
  await expect(line).toBeVisible();
  const [step, words] = [(await state.boundingBox())!, (await line.boundingBox())!];
  expect(words.y).toBeGreaterThanOrEqual(step.y + step.height);
  send();
  await expect(line).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("the first step's button opens Add from the keyboard", async ({ page }) => {
  const errors = await openEmptyRecord(page);
  const state = await emptyState(page);
  const button = addButton(state);

  await button.focus();
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('complementary', { name: 'Add' })).toBeVisible();
  expect(errors).toEqual([]);
});

// axe over the empty state, in a dark theme and a light one, at the gate axe.e2e.ts uses: no serious or critical
// violation of WCAG 2.0 and 2.1 at A and AA.
for (const theme of ['dusk', 'paper']) {
  test(`axe finds nothing serious over the empty state, ${theme}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const errors = await openEmptyRecord(page, theme);
    const failing: string[] = [];
    for (const view of ['neural', 'graph'] as const) {
      if (view === 'graph') await showGraph(page);
      const state = await emptyState(page, view);
      await expect(addButton(state)).toBeVisible();
      await page.waitForLoadState('networkidle');
      const where = view === 'neural' ? '.neural-fallback' : '.brain-fallback';
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).include(where).analyze();
      for (const v of violations)
        if (v.impact === 'serious' || v.impact === 'critical') failing.push(`${view}: ${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
    }
    expect(failing).toEqual([]);
    expect(errors).toEqual([]);
  });
}
