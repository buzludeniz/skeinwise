// Provenance you can see, end to end: what the organiser added sits on the accent wash with the run's line, on a
// reader's layer tab and on a hub's sections, while the Original tab stays plain; the Guide says who makes each line.
// The record is serve.ts's demo organised under No-AI, so every run line ends "No-AI".
//
// smoke.e2e.ts may run beside this file on the same record and expects the first-run dialog, so this test only reads:
// every page opens through a seed view, which shuts the dialog without saving, and nothing is posted.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect as baseExpect, type APIRequestContext, type Page, test } from '@playwright/test';
import { runFolder } from './run.ts';

const expect = baseExpect.configure({ timeout: 30_000 });
const token = () => readFileSync(join(runFolder(), 'home', 'token'), 'utf8').trim();
const RUN_LINE = /^Added by the organiser in run \d+, No-AI/;

/** axe over one panel in the state it is in, at axe.e2e.ts's bar: no serious or critical WCAG 2.0/2.1 A or AA finding.
 * axe.e2e.ts scans the reader on its Original tab only, so the band on a layer tab is scanned here. */
async function noSeriousFinding(page: Page, panel: string): Promise<void> {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .include(`aside[aria-label="${panel}"]`)
    .analyze();
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

async function get<T>(request: APIRequestContext, path: string): Promise<T> {
  const res = await request.get(`/api/${path}`, { headers: { 'X-Skeinwise-Token': token() } });
  expect(res.ok(), `GET /api/${path}`).toBe(true);
  return (await res.json()) as T;
}

/** An entry that is in a hub and has a layer the organiser wrote, so its reader shows both marks. */
async function markedEntry(request: APIRequestContext): Promise<number> {
  const { hubs } = await get<{ hubs: { id: number }[] }>(request, 'organiser');
  for (const hub of hubs) {
    const { entries } = await get<{ entries: { id: number }[] }>(request, `hubs/${hub.id}`);
    for (const e of entries) {
      const detail = await get<{ layers: { engine: string }[]; hubs: unknown[] }>(request, `entries/${e.id}`);
      if (detail.hubs.length && detail.layers.some((l) => l.engine !== 'you')) return e.id;
    }
  }
  throw new Error('The demo record has no entry in a hub with a layer the organiser wrote');
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

test('a hub’s sections sit on the band under their run, and its name says who gave it', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`/?seedview=hub#token=${token()}`);
  const hub = page.getByRole('complementary', { name: 'Concept hub' });
  const band = hub.getByRole('group', { name: RUN_LINE });
  await expect(band).toBeVisible();
  await expect(band).toHaveAccessibleName(/It reads \d[\d,]* (entry|entries) of yours\.$/);
  await expect(band.getByRole('heading', { name: 'In short' })).toBeVisible();
  await expect(band.getByRole('heading', { name: 'Open ends' })).toBeVisible();
  // Nothing renamed it, so the name is the organiser's, and the old "not your words" band is gone.
  await expect(hub.getByText('Named by the organiser')).toBeVisible();
  await expect(hub.getByText(/not your words/i)).toHaveCount(0);
  // The buttons below the sections are the person's own, off the band.
  await expect(band.getByRole('button', { name: 'Rename' })).toHaveCount(0);
  await noSeriousFinding(page, 'Concept hub');
  expect(errors).toEqual([]);
});

test('the reader marks the hubs line and a layer, and leaves the Original tab plain', async ({ page, request }) => {
  const errors = watchErrors(page);
  const id = await markedEntry(request);
  await page.goto(`/?seedview=reader&entry=${id}#token=${token()}`);
  const reader = page.getByRole('complementary', { name: 'Reader' });
  const original = reader.getByRole('tabpanel', { name: 'Original' });
  await expect(original).toBeVisible();
  await expect(original.locator('.s1-band')).toHaveCount(0);
  await expect(original.getByRole('group', { name: /^Added by/ })).toHaveCount(0);

  const hubs = reader.locator('.reader-hubs');
  await expect(hubs).toHaveClass(/s1-marked/);
  await expect(hubs.locator('.s1-mark')).toHaveCount(1);
  await expect(hubs).toContainText('Added by the organiser:');

  const layers = reader.getByRole('tablist', { name: 'Layers' });
  const held = layers.locator('[role="tab"].tab-has').first();
  await expect(held).toBeVisible();
  const name = (await held.textContent())!.trim();
  await held.click();
  const panel = reader.getByRole('tabpanel', { name });
  const band = panel.getByRole('group', { name: RUN_LINE });
  await expect(band).toBeVisible();
  await expect(band.locator('.s1-mark')).toHaveCount(1);
  await expect(band.locator('.prose.body')).toBeVisible();
  await expect(panel.getByText(/not your words/i)).toHaveCount(0);
  await noSeriousFinding(page, 'Reader');

  await layers.getByRole('tab', { name: 'Original' }).click();
  await expect(reader.getByRole('tabpanel', { name: 'Original' }).locator('.s1-band')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the Guide says who makes each line, with a swatch for each line the brain draws', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`/?seedview=guide#token=${token()}`);
  const guide = page.getByRole('complementary', { name: 'Reading your brain' });
  const list = guide.locator('dl.s1-lines');
  await expect(list).toBeVisible();
  const row = (line: string) => list.locator('div').filter({ has: page.locator('dt', { hasText: line }) });
  for (const [line, maker] of [
    ['Thread line', 'Your record'],
    ['Cross link', 'The organiser'],
    ['Note link', 'Your notes'],
    ['Hub spoke', 'The organiser'],
  ] as const) {
    // "Made by" is read out to a screen reader and shown once as the column's head.
    await expect(row(line).locator('dd.s1-maker')).toHaveText(`Made by ${maker}`);
    await expect(row(line).locator('svg.s1-swatch path')).toHaveCount(1);
  }
  await expect(row('Time chain').locator('svg.s1-swatch path')).toHaveCount(0);
  await expect(guide.locator('.s1-lines-head')).toHaveText(/^Line\s*Made by$/);
  await noSeriousFinding(page, 'Reading your brain');
  expect(errors).toEqual([]);
});
