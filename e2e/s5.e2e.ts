// The hub's version slider, end to end: a hub refreshed once shows the slider; moving it back shows the earlier
// version's sections read only, with the point the refresh let go labelled in words; Escape and "Back to now" return.
// The record is serve.ts's demo organised under No-AI, so every run line ends "No-AI".
//
// The second version is written into the record in the test's setup, the way a hub run over new entries writes one:
// a run, then a copy of the hub that names the hub it replaces, holding the same entries. Other files may run beside
// this one on the same record, so the copy keeps the hub's name and entries, and the hub is neither the biggest
// (s1.e2e.ts opens that one) nor the first by id (smoke.e2e.ts shows that one).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import AxeBuilder from '@axe-core/playwright';
import { expect as baseExpect, type APIRequestContext, type Page, test } from '@playwright/test';
import { runFolder } from './run.ts';

const expect = baseExpect.configure({ timeout: 30_000 });
const token = () => readFileSync(join(runFolder(), 'home', 'token'), 'utf8').trim();
const ADDED = 'A point the refresh found.';

interface Item {
  text: string;
  entryId: number;
  date: string;
}
type Sections = Record<'in_short' | 'what_you_found' | 'open_ends', Item[]>;
interface Hub {
  id: number;
  name: string;
  runId: number;
  sections: Sections;
  entries: number;
}

/** axe over the hub panel in the state it is in, at axe.e2e.ts's bar: no serious or critical WCAG 2.0/2.1 A or AA finding. */
async function noSeriousFinding(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .include('aside[aria-label="Concept hub"]')
    .analyze();
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

async function get<T>(request: APIRequestContext, path: string): Promise<T> {
  const res = await request.get(`/api/${path}`, { headers: { 'X-Skeinwise-Token': token() } });
  expect(res.ok(), `GET /api/${path}`).toBe(true);
  return (await res.json()) as T;
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A live hub with a point to let go and a name no other hub has, that the other files leave alone. */
async function quietHub(request: APIRequestContext): Promise<Hub> {
  const { hubs } = await get<{ hubs: Hub[] }>(request, 'organiser');
  const biggest = hubs[0]?.id;
  const first = Math.min(...hubs.map((h) => h.id));
  const named = (name: string) => hubs.filter((h) => h.name === name).length;
  const hub = [...hubs]
    .sort((a, b) => b.id - a.id)
    .find((h) => h.id !== biggest && h.id !== first && named(h.name) === 1 && h.name.trim() && Object.values(h.sections).some((s) => s.length));
  if (!hub) throw new Error('The demo record has no hub besides the biggest and the first with a point in it');
  return hub;
}

/**
 * The hub's second version, as a hub run over new entries writes it: the first point of its first section let go, a
 * new point added, the same name and entries. Gives the new run's id and the point let go.
 */
function refreshOnce(hub: Hub): { runId: number; lost: string } {
  const db = new DatabaseSync(join(runFolder(), 'home', 'record.db'));
  let open = false;
  try {
    db.exec('PRAGMA busy_timeout = 10000');
    db.exec('BEGIN IMMEDIATE');
    open = true;
    const now = new Date().toISOString();
    const { mark } = db.prepare('SELECT COALESCE(MAX(mark), 0) AS mark FROM runs').get() as { mark: number };
    const runId = Number(
      db
        .prepare("INSERT INTO runs (task, engine, model, scope, status, mark, started_at, finished_at) VALUES ('hub', 'none', NULL, 'new', 'done', ?, ?, ?)")
        .run(mark, now, now).lastInsertRowid,
    );
    const key = (['in_short', 'what_you_found', 'open_ends'] as const).find((k) => hub.sections[k].length)!;
    const [lost, ...kept] = hub.sections[key];
    const sections: Sections = { ...hub.sections, [key]: kept };
    sections.in_short = [...sections.in_short, { text: ADDED, entryId: lost!.entryId, date: lost!.date }];
    const hubId = Number(
      db.prepare('INSERT INTO hubs (name, sections, run_id, replaces) VALUES (?, ?, ?, ?)').run(hub.name, JSON.stringify(sections), runId, hub.id).lastInsertRowid,
    );
    db.prepare(
      'INSERT INTO hub_entries (hub_id, entry_id, run_id, score) SELECT ?, entry_id, ?, MAX(score) FROM hub_entries WHERE hub_id = ? GROUP BY entry_id',
    ).run(hubId, runId, hub.id);
    db.exec('COMMIT');
    open = false;
    return { runId, lost: lost!.text };
  } catch (error) {
    if (open) db.exec('ROLLBACK');
    throw error;
  } finally {
    db.close();
  }
}

test('a hub that was never refreshed shows no slider', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`/?seedview=hub#token=${token()}`);
  const panel = page.getByRole('complementary', { name: 'Concept hub' });
  await expect(panel.getByRole('heading', { name: 'In short' })).toBeVisible();
  await expect(panel.getByRole('slider')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a hub refreshed once steps back to its earlier version, labels what the refresh let go, and comes back to now', async ({ page, request }) => {
  const errors = watchErrors(page);
  const hub = await quietHub(request);
  const { runId, lost } = refreshOnce(hub);

  await page.goto(`/?seedview=hubs#token=${token()}`);
  await page.getByRole('region', { name: 'Hubs' }).getByRole('button', { name: new RegExp(`^${escape(hub.name)} [\\d,]+$`) }).click();
  const panel = page.getByRole('complementary', { name: 'Concept hub' });
  const slider = panel.getByRole('slider', { name: 'Versions of this hub' });

  // Now: the refresh's version, its sentence, and nothing labelled.
  await expect(slider).toBeVisible();
  await expect(slider).toHaveValue('2');
  await expect(slider).toHaveAttribute('aria-valuetext', new RegExp(`^Version 2 of 2, run ${runId}, \\d`));
  await expect(panel.getByText(new RegExp(`^Version 2 of 2 · run ${runId} · \\d`))).toBeVisible();
  await expect(panel.getByText(`Run ${runId} added 1 point and let 1 go.`)).toBeVisible();
  await expect(panel.getByText(ADDED, { exact: true })).toBeVisible();
  await expect(panel.getByText(/^Let go in run/)).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Back to now' })).toBeDisabled();

  // Back one: the first version's sections, read only, on a band naming its own run.
  await slider.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(slider).toHaveValue('1');
  await expect(slider).toHaveAttribute('aria-valuetext', new RegExp(`^Version 1 of 2, run ${hub.runId}\\b`));
  await expect(panel.getByText(`Run ${hub.runId} wrote the first version.`)).toBeVisible();
  await expect(panel.getByText(/^An earlier version of this hub\b.*It is read only\.$/)).toBeVisible();
  const band = panel.getByRole('group', { name: new RegExp(`^Added by the organiser in run ${hub.runId}, No-AI\\. It read [\\d,]+ (entry|entries) of yours then\\.$`) });
  await expect(band).toBeVisible();
  await expect(band.getByText(lost, { exact: true }).first()).toBeVisible();
  await expect(band.getByText(`Let go in run ${runId}`, { exact: true })).toHaveCount(1);
  await expect(band.getByText(ADDED, { exact: true })).toHaveCount(0);
  for (const name of ['Rename', 'Not useful', 'Refresh']) await expect(panel.getByRole('button', { name })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Merge into…' })).toBeEnabled();
  await noSeriousFinding(page);

  // Escape on the slider comes back to now and leaves the panel open.
  await expect(slider).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(slider).toHaveValue('2');
  await expect(panel).toBeVisible();
  await expect(panel.getByText(/^An earlier version of this hub/)).toHaveCount(0);

  // Back again with Home, then "Back to now" returns, focus on the slider.
  await slider.focus();
  await page.keyboard.press('Home');
  await expect(slider).toHaveValue('1');
  await expect(panel.getByText(`Let go in run ${runId}`, { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Back to now' }).click();
  await expect(slider).toHaveValue('2');
  await expect(slider).toBeFocused();
  await expect(panel.getByText(/^Let go in run/)).toHaveCount(0);
  await expect(panel.getByText(ADDED, { exact: true })).toBeVisible();
  await expect(panel.getByRole('group', { name: new RegExp(`^Added by the organiser in run ${runId}, No-AI\\. It reads`) })).toBeVisible();
  for (const name of ['Rename', 'Not useful', 'Refresh']) await expect(panel.getByRole('button', { name })).toBeEnabled();
  await noSeriousFinding(page);

  // At now, Escape closes the panel as it always has.
  await slider.focus();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  expect(errors).toEqual([]);
});
