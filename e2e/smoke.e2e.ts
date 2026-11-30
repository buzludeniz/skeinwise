// One pass through the app on a demo record: first run, the brain, search, the reader and the main views. Then the
// screens from the keyboard: focus into a side panel and back, and the rows of tabs. Then an agent's request waiting for
// a yes in Settings, an agent moving the view under its caption, and the brain's motion, which stops when the system asks
// for less.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { fileRequest } from '../src/mcp/requests.ts';
import { fakeAgent } from './agents.ts';
import { railTo } from './rail.ts';
import { runFolder } from './run.ts';

const token = () => readFileSync(join(runFolder(), 'home', 'token'), 'utf8').trim();

test('opens the record, finds an entry and moves between views', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`/#token=${token()}`);

  // A new record starts with the first run.
  const firstRun = page.getByRole('dialog', { name: 'First run' });
  await expect(firstRun).toBeVisible();
  await firstRun.getByRole('button', { name: 'Skip for now' }).click();
  await expect(firstRun).toBeHidden();

  // The brain opens on the Neural view, which draws into a canvas; the switch beside it shows the Graph.
  await expect(page.locator('.neural-view canvas')).toBeVisible();
  await page.getByRole('radiogroup', { name: 'View' }).getByRole('radio', { name: 'Graph' }).click();
  await expect(page.locator('.brain-host canvas')).toBeVisible();

  // Search from the command bar and open the first hit in the reader.
  await page.keyboard.press('ControlOrMeta+k');
  const bar = page.getByRole('dialog', { name: 'Command bar' });
  await bar.getByRole('combobox').fill('sqlite');
  await expect(bar.getByRole('option').first()).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(bar).toBeHidden();
  await expect(page.getByRole('complementary', { name: 'Reader' }).getByRole('article')).toContainText(/sqlite/i);

  // The rail moves between views.
  const rail = page.getByRole('navigation', { name: 'Views' });
  await rail.getByRole('button', { name: 'Threads' }).click();
  await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible();
  await railTo(page, 'Stats');
  await expect(page.getByRole('heading', { name: 'Stats', level: 1 })).toBeVisible();
  await railTo(page, 'Timeline');
  await expect(page.getByRole('heading', { name: 'Timeline', level: 1 })).toBeVisible();

  // Settings open from the keyboard and close with Escape.
  await page.keyboard.press('ControlOrMeta+,');
  const settings = page.locator('.settings[role="dialog"]');
  // Focus moves into the dialog, so the keyboard works there at once.
  await expect(settings.getByRole('button', { name: 'Close settings' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();

  expect(errors).toEqual([]);
});

/** Opens the record past the first run: the test above skips it, and a run of one test alone skips it here. */
async function openRecord(page: Page) {
  await page.goto(`/#token=${token()}`);
  const rail = page.getByRole('navigation', { name: 'Views' });
  await expect(rail).toBeVisible();
  const firstRun = page.getByRole('dialog', { name: 'First run' });
  if (await firstRun.isVisible()) await firstRun.getByRole('button', { name: 'Skip for now' }).click();
  await expect(firstRun).toBeHidden();
  return rail;
}

test('shows the places and the verbs, and folds the other views under More', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const rail = await openRecord(page);
  const more = rail.getByRole('button', { name: 'More' });
  const item = (name: string) => rail.getByRole('button', { name, exact: true });
  await expect(item('Questions')).toBeVisible();
  await expect(item('Write')).toBeVisible();
  await expect(item('Add')).toBeVisible();

  // More starts folded; it unfolds and folds again, and says which it is.
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(item('Stats')).toHaveCount(0);
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(item('Stats')).toBeVisible();
  await expect(item('Guide')).toBeVisible();
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(item('Stats')).toHaveCount(0);

  // The keys reach the items either way: 3 opens Questions, 4 opens Stats, which then shows under the folded More.
  await page.keyboard.press('3');
  await expect(page.getByRole('tabpanel', { name: 'Questions' })).toBeVisible();
  await expect(item('Questions')).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('4');
  await expect(page.getByRole('heading', { name: 'Stats', level: 1 })).toBeVisible();
  await expect(item('Stats')).toHaveAttribute('aria-current', 'page');
  await expect(more).toHaveAttribute('aria-expanded', 'false');

  // Workbench opens on its tables, so it and Questions light up apart.
  await railTo(page, 'Workbench');
  await expect(item('Workbench')).toHaveAttribute('aria-current', 'page');
  await expect(item('Questions')).not.toHaveAttribute('aria-current', 'page');
  expect(errors).toEqual([]);
});

test('moves focus into a side panel when it opens and back when it closes', async ({ page }) => {
  const rail = await openRecord(page);
  // Guide sits under More, which stays unfolded while the panel opens and closes.
  await rail.getByRole('button', { name: 'More' }).click();
  const guide = rail.getByRole('button', { name: 'Guide' });
  const panel = page.getByRole('complementary', { name: 'Reading your brain' });
  const heading = panel.getByRole('heading', { name: 'Reading your brain', level: 2 });

  // Opened from the keyboard, the panel takes focus on its heading. Escape closes it, and focus goes back.
  await guide.focus();
  await page.keyboard.press('Enter');
  await expect(heading).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(guide).toBeFocused();

  // The same through the panel's own Close button, the next stop after the heading.
  await page.keyboard.press('Enter');
  await expect(heading).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(panel.getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel).toBeHidden();
  await expect(guide).toBeFocused();
});

test('keeps focus in the reader when its content changes, and moves along the tabs with the arrow keys', async ({ page }) => {
  await openRecord(page);
  await page.keyboard.press('ControlOrMeta+k');
  const bar = page.getByRole('dialog', { name: 'Command bar' });
  await bar.getByRole('combobox').fill('shed laptop');
  await expect(bar.getByRole('option').first()).toBeVisible();
  await page.keyboard.press('Enter');

  // The hit is a message, so the reader opens on its thread, with focus on the reader's heading.
  const reader = page.getByRole('complementary', { name: 'Reader' });
  const heading = reader.getByRole('heading', { level: 2 }).first();
  await expect(heading).toHaveText('Thread');
  await expect(heading).toBeFocused();

  // A message's Open swaps the thread for the entry. The Open button goes with the thread, so focus goes to the
  // heading again rather than to the page.
  await reader.getByRole('button', { name: 'Open', exact: true }).first().focus();
  await page.keyboard.press('Enter');
  await expect(heading).toHaveText('Entry');
  await expect(heading).toBeFocused();

  // The layers: only the selected tab is in the Tab order, and the arrows, Home and End move along the row.
  const tab = (name: string) => reader.getByRole('tablist', { name: 'Layers' }).getByRole('tab', { name, exact: true });
  await expect(tab('Original')).toHaveAttribute('aria-selected', 'true');
  await expect(tab('Cleaned')).toHaveAttribute('tabindex', '-1');
  await tab('Original').focus();
  const steps: [string, string][] = [
    ['ArrowRight', 'Cleaned'],
    ['End', 'Ideas'],
    ['ArrowRight', 'Original'],
    ['ArrowLeft', 'Ideas'],
    ['Home', 'Original'],
    ['ArrowRight', 'Cleaned'],
  ];
  for (const [key, name] of steps) {
    await page.keyboard.press(key);
    await expect(tab(name)).toBeFocused();
    await expect(tab(name)).toHaveAttribute('aria-selected', 'true');
    await expect(reader.getByRole('tabpanel', { name })).toBeVisible();
  }
  // Tab leaves the row for the layer itself.
  await page.keyboard.press('Tab');
  await expect(reader.getByRole('tabpanel', { name: 'Cleaned' })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(reader).toBeHidden();
});

test("moves along Workbench's tabs and its choices with the arrow keys", async ({ page }) => {
  const rail = await openRecord(page);
  await rail.getByRole('button', { name: 'Questions' }).click();
  const tab = (name: string) => page.getByRole('tablist', { name: 'Workbench' }).getByRole('tab', { name, exact: true });
  // The rail's Questions opens the Workbench on its Questions tab; the arrows wrap at both ends.
  await expect(tab('Questions')).toHaveAttribute('aria-selected', 'true');
  await tab('Questions').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(tab('Activity')).toBeFocused();
  await expect(tab('Activity')).toHaveAttribute('aria-selected', 'true');
  await expect(tab('Questions')).toHaveAttribute('tabindex', '-1');
  await expect(page.getByRole('tabpanel', { name: 'Activity' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(tab('Questions')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(tab('Table builder')).toBeFocused();
  await expect(page.getByRole('tabpanel', { name: 'Table builder' })).toBeVisible();

  // A row of choices is a radio group: only the chosen one is in the Tab order, and the arrows move and choose. The
  // table builder opens on Heatmap.
  const radio = (name: string) => page.getByRole('radiogroup', { name: 'Form' }).getByRole('radio', { name, exact: true });
  await expect(radio('Heatmap')).toHaveAttribute('aria-checked', 'true');
  await expect(radio('Heatmap')).toHaveAttribute('tabindex', '0');
  await expect(radio('Table')).toHaveAttribute('tabindex', '-1');
  await radio('Heatmap').focus();
  const steps: [string, string][] = [
    ['ArrowRight', 'Bars'],
    ['ArrowDown', 'Stacked bars'],
    ['ArrowUp', 'Bars'],
    ['ArrowLeft', 'Heatmap'],
    ['ArrowLeft', 'Table'],
    ['ArrowLeft', 'Dots'],
  ];
  for (const [key, name] of steps) {
    await page.keyboard.press(key);
    await expect(radio(name)).toBeFocused();
    await expect(radio(name)).toHaveAttribute('aria-checked', 'true');
  }
});

test('answers a question with a chart the arrow keys walk, and lists the entries behind a mark', async ({ page }) => {
  const rail = await openRecord(page);
  await rail.getByRole('button', { name: 'Questions' }).click();
  const panel = page.getByRole('tabpanel', { name: 'Questions' });
  const list = panel.getByRole('list', { name: 'Questions' });
  await expect(list.getByRole('button', { name: 'When do I write?' })).toHaveAttribute('aria-current', 'true');
  await expect(panel.getByRole('heading', { name: 'When do I write?', level: 2 })).toBeVisible();
  await expect(panel.getByText(/^You write most on \w+days, and \d+% of your entries land between/)).toBeVisible();

  // The chart is one Tab stop: only one of its marks is in the Tab order, and the arrows move it.
  const chart = panel.getByRole('group', { name: 'Your own entries by weekday and hour' });
  await expect(chart).toBeVisible();
  const stop = chart.locator('rect[tabindex="0"]');
  await expect(stop).toHaveCount(1);
  const first = await stop.getAttribute('aria-label');
  await stop.focus();
  await page.keyboard.press('End');
  const focused = chart.locator('rect:focus');
  await expect(focused).not.toHaveAttribute('aria-label', first!);
  await expect(chart.locator('rect[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Home');
  await expect(focused).toHaveAttribute('aria-label', first!);
  await page.keyboard.press('ArrowRight');
  await expect(focused).not.toHaveAttribute('aria-label', first!);
  const label = (await focused.getAttribute('aria-label'))!;

  // Enter lists the entries behind the mark, as many as its label counts.
  await page.keyboard.press('Enter');
  const entries = panel.getByRole('region', { name: `Entries: ${label.replace(/: \d+ entr\w+$/, '')}` });
  await expect(entries).toBeVisible();
  const count = label.match(/: (\d+) entr/)![1]!;
  await expect(entries.getByText(new RegExp(`^${count} entr`))).toBeVisible();
  await expect(entries.getByRole('listitem')).toHaveCount(Number(count));
  // Closing the list hands focus back to the mark, and Enter opens it again.
  await entries.getByRole('button', { name: 'Close the list' }).click();
  await expect(entries).toBeHidden();
  await expect(focused).toHaveAttribute('aria-label', label);
  await page.keyboard.press('Enter');
  await expect(entries).toBeVisible();

  // Another question draws its own chart, with a legend for its colours, and closes the list without asking the new
  // question for the old mark's entries.
  const refused: string[] = [];
  page.on('response', (r) => {
    if (r.url().includes('/entries') && r.status() >= 400) refused.push(`${r.status()} ${r.url()}`);
  });
  await list.getByRole('button', { name: 'Who did the talking?' }).click();
  await expect(panel.getByRole('group', { name: 'Your entries and everyone else’s, by month' })).toBeVisible();
  await expect(panel.getByRole('list', { name: 'Colours' })).toHaveText(/You.*Others/);
  await expect(entries).toBeHidden();
  expect(refused).toEqual([]);
  await list.getByRole('button', { name: 'Which days was I here?' }).click();
  await expect(panel.getByRole('group', { name: 'Entries on each day of the last year' })).toBeVisible();
  await expect(panel.getByText(/^You were here on \d+ of the last 365 days\./)).toBeVisible();
});

test('draws bands by any key, comeback arcs, lifelines and quiet bars, each walked by the keys', async ({ page }) => {
  const rail = await openRecord(page);
  await rail.getByRole('button', { name: 'Questions' }).click();
  const panel = page.getByRole('tabpanel', { name: 'Questions' });
  const list = panel.getByRole('list', { name: 'Questions' });
  const colours = panel.getByRole('list', { name: 'Colours' });

  // Rises and falls: bands by source, then by speaker, each with its own legend.
  await list.getByRole('button', { name: 'What rose and fell?' }).click();
  await expect(panel.getByRole('group', { name: 'Entries each month, by source' })).toBeVisible();
  await expect(colours).toContainText('Claude Code');
  await panel.getByRole('radiogroup', { name: 'Bands by' }).getByRole('radio', { name: 'Speaker' }).click();
  await expect(panel.getByRole('group', { name: 'Entries each month, by speaker' })).toBeVisible();
  await expect(colours).toContainText(/You/);
  await expect(colours).not.toContainText('Claude Code');

  // Comebacks of projects: arcs with one Tab stop, the arrows move along them, and Enter lists an arc's entries.
  await list.getByRole('button', { name: 'What came back?' }).click();
  await panel.getByRole('radiogroup', { name: 'Comebacks of' }).getByRole('radio', { name: 'Projects' }).click();
  const arcs = panel.getByRole('group', { name: /^Projects that came back after \d+ days or more of quiet/ });
  await expect(arcs).toBeVisible();
  const stop = arcs.locator('path.arc[tabindex="0"]');
  await expect(stop).toHaveCount(1);
  const first = (await stop.getAttribute('aria-label'))!;
  await stop.focus();
  const onArc = arcs.locator('path.arc:focus');
  await page.keyboard.press('ArrowRight');
  await expect(onArc).not.toHaveAttribute('aria-label', first);
  await page.keyboard.press('Home');
  await expect(onArc).toHaveAttribute('aria-label', first);
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('region', { name: `Entries: ${first.replace(/: came back on .*$/, '')}` })).toBeVisible();

  // Lifelines are a list: Down and Up step to the next and previous thread.
  await list.getByRole('button', { name: 'How long do ideas live?' }).click();
  const lives = panel.getByRole('group', { name: /^How long each of \d+ threads? stayed alive/ });
  await expect(lives).toBeVisible();
  const line = lives.locator('rect.mark[tabindex="0"]');
  const top = (await line.getAttribute('aria-label'))!;
  await line.focus();
  const onLine = lives.locator('rect.mark:focus');
  await page.keyboard.press('ArrowDown');
  await expect(onLine).not.toHaveAttribute('aria-label', top);
  await page.keyboard.press('ArrowUp');
  await expect(onLine).toHaveAttribute('aria-label', top);

  // Left alone: the bars run back from today, and Enter on one lists that project's entries.
  await list.getByRole('button', { name: 'What have I left alone?' }).click();
  const quiet = panel.getByRole('group', { name: 'Projects by how long since their last entry' });
  await expect(quiet).toBeVisible();
  const bar = quiet.locator('rect.mark[tabindex="0"]');
  const name = (await bar.getAttribute('aria-label'))!.replace(/: no new entry .*$/, '');
  await bar.press('Enter');
  const entries = panel.getByRole('region', { name: `Entries: ${name}` });
  await expect(entries.getByRole('listitem').first()).toBeVisible();
});

test('glides a chart into the next answer, and lands it at once when the system asks for less motion', async ({ page }) => {
  const rail = await openRecord(page);
  await rail.getByRole('button', { name: 'Questions' }).click();
  const panel = page.getByRole('tabpanel', { name: 'Questions' });
  await panel.getByRole('list', { name: 'Questions' }).getByRole('button', { name: 'What rose and fell?' }).click();
  await expect(panel.getByRole('group', { name: 'Entries each month, by source' })).toBeVisible();
  const bands = panel.getByRole('radiogroup', { name: 'Bands by' });

  /** How many times the chart's bars change height in the 800 ms after the bands switch to `by`. */
  const steps = async (by: string) => {
    await page.evaluate(() => {
      const w = window as unknown as { steps: number; watch: MutationObserver };
      w.steps = 0;
      w.watch = new MutationObserver((list) => {
        for (const m of list) if (m.target.nodeName === 'rect' && m.attributeName === 'height') w.steps += 1;
      });
      w.watch.observe(document.querySelector('.question-plot')!, { attributes: true, subtree: true });
    });
    await bands.getByRole('radio', { name: by }).click();
    await expect(panel.getByRole('group', { name: `Entries each month, by ${by.toLowerCase()}` })).toBeVisible();
    await page.waitForTimeout(800);
    return page.evaluate(() => {
      const w = window as unknown as { steps: number; watch: MutationObserver };
      w.watch.disconnect();
      return w.steps;
    });
  };
  expect(await steps('Speaker')).toBeGreaterThan(20);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await steps('Source')).toBe(0);
});

test('runs the loose thread from the chosen question to under its title, and only underlines the title in a narrow window', async ({ page }) => {
  const rail = await openRecord(page);
  await rail.getByRole('button', { name: 'Questions' }).click();
  const panel = page.getByRole('tabpanel', { name: 'Questions' });
  const list = panel.getByRole('list', { name: 'Questions' });
  await expect(panel.locator('svg.loose-thread')).toHaveAttribute('aria-hidden', 'true');

  /** The thread's path and node, and the active question and the title, all in page coordinates. */
  const where = () =>
    page.evaluate(() => {
      const box = document.querySelector('.questions')!.getBoundingClientRect();
      const node = document.querySelector('.loose-thread-node')!;
      const item = document.querySelector('.question-list [aria-current="true"]')!.getBoundingClientRect();
      const title = document.querySelector('.question-head h2 span')!.getBoundingClientRect();
      return {
        d: document.querySelector('.loose-thread-line')!.getAttribute('d')!,
        x: box.left + Number(node.getAttribute('cx')),
        y: box.top + Number(node.getAttribute('cy')),
        item: { right: item.right, middle: (item.top + item.bottom) / 2 },
        title: { left: title.left, bottom: title.bottom },
      };
    });

  // Beside the list, it leaves the active question level and turns in the gap to run under the title.
  let at = await where();
  expect(at.d).toContain(' C');
  expect(Math.abs(at.x - at.item.right)).toBeLessThan(1);
  expect(Math.abs(at.y - at.item.middle)).toBeLessThan(1);
  const first = at.y;

  // It follows the next question picked, and draws itself in over the glide's time.
  await list.getByRole('button', { name: 'What came back?' }).click();
  await expect(panel.getByRole('heading', { name: 'What came back?', level: 2 })).toBeVisible();
  await expect.poll(async () => (await where()).y).toBeGreaterThan(first);
  at = await where();
  expect(Math.abs(at.y - at.item.middle)).toBeLessThan(1);
  const seconds = () => page.locator('.loose-thread-line').evaluate((p) => parseFloat(getComputedStyle(p).animationDuration));
  expect(await seconds()).toBeCloseTo(0.42, 2);

  // Under the system's request for less motion it lands at once.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await seconds()).toBeLessThan(0.01);

  // With the list above the title, the node sits at the title's start and the thread only underlines it.
  await page.setViewportSize({ width: 560, height: 900 });
  await expect.poll(async () => (await where()).d).not.toContain(' C');
  at = await where();
  expect(Math.abs(at.x - at.title.left)).toBeLessThan(1);
  expect(Math.abs(at.y - (at.title.bottom + 2))).toBeLessThan(1);
});

test('offers sample data for a question the record cannot answer yet, under a band that says so', async ({ page }) => {
  // The demo record answers every question, so this page is told it has too little for the clock.
  await page.route(/\/api\/questions\/when(\?|$)/, async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    if (new URL(route.request().url()).searchParams.get('sample') !== '1') body.need.have = 3;
    await route.fulfill({ response: res, json: body });
  });
  const rail = await openRecord(page);
  await rail.getByRole('button', { name: 'Questions' }).click();
  const panel = page.getByRole('tabpanel', { name: 'Questions' });
  await expect(panel.getByText('Too little to answer yet')).toBeVisible();
  await expect(panel.getByText('This needs 14 days with your entries; the record has 3 so far.')).toBeVisible();
  await panel.getByRole('switch', { name: 'Show with sample data' }).focus();
  await page.keyboard.press('Space');

  const band = panel.getByRole('note');
  await expect(band).toContainText('Sample data, not your record.');
  // The switch moved into the band, and the keyboard's place went with it.
  await expect(band.getByRole('switch', { name: 'Show with sample data' })).toBeFocused();
  const chart = panel.getByRole('group', { name: 'Your own entries by weekday and hour' });
  await expect(chart).toBeVisible();
  await expect(panel.locator('.question-answer')).toHaveText('');
  // The sample's marks can be walked and read, but there are no entries behind them to list.
  const stop = chart.locator('rect[tabindex="0"]');
  await expect(stop).toHaveAttribute('role', 'img');
  await stop.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('region', { name: /^Entries: / })).toHaveCount(0);

  await band.getByRole('switch', { name: 'Show with sample data' }).click();
  await expect(panel.getByText('Too little to answer yet')).toBeVisible();
  await expect(band).toBeHidden();
  await expect(chart).toBeHidden();
  await expect(panel.getByRole('switch', { name: 'Show with sample data' })).toBeFocused();
});

test('opens a question by its words from the command bar, and by its name from the Views page', async ({ page }) => {
  const rail = await openRecord(page);
  await page.keyboard.press('ControlOrMeta+k');
  const bar = page.getByRole('dialog', { name: 'Command bar' });
  await bar.getByRole('combobox').fill('which projects have I neglected?');
  await bar.getByRole('option', { name: /Open the question “What have I left alone\?”/ }).click();
  await expect(bar).toBeHidden();
  const panel = page.getByRole('tabpanel', { name: 'Questions' });
  await expect(panel.getByRole('heading', { name: 'What have I left alone?', level: 2 })).toBeVisible();
  await expect(panel.getByRole('list', { name: 'Questions' }).getByRole('button', { name: 'What have I left alone?' })).toHaveAttribute('aria-current', 'true');

  // A question about a topic is the search's: no question opens for it.
  await page.keyboard.press('ControlOrMeta+k');
  await bar.getByRole('combobox').fill('when did I first mention the shed?');
  await expect(bar.getByRole('option').first()).toBeVisible();
  await expect(bar.getByRole('option', { name: /Open the question/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(bar).toBeHidden();

  // The Views page lists the questions by name, and each opens in the Workbench.
  await railTo(page, 'Views');
  const views = page.getByRole('region', { name: 'Views', exact: true });
  await views.getByRole('list', { name: 'Questions' }).getByRole('button', { name: 'What came back?' }).click();
  await expect(panel.getByRole('heading', { name: 'What came back?', level: 2 })).toBeVisible();
});

test("waits for a yes before an agent's request changes anything, and shows its words as text", async ({ page }) => {
  const home = join(runFolder(), 'home');
  const now = new Date().toISOString();
  fileRequest(home, { agent: 'test-agent', tool: 'undo_run', target: 9999, what: 'Undo run 9999, made by test-agent' }, now);
  fileRequest(home, { agent: 'test-agent', tool: 'not_mine', target: 1, what: 'Leave out thread 1, "<b>Plot</b> offers"' }, now);

  await openRecord(page);
  await page.keyboard.press('ControlOrMeta+,');
  const card = page.locator('.settings[role="dialog"]').getByRole('region', { name: 'Waiting for your yes' });
  await expect(card.getByRole('listitem')).toHaveCount(2);
  // A thread title comes from the record, so it shows as the words it is.
  await expect(card.getByText('Leave out thread 1, "<b>Plot</b> offers"', { exact: true })).toBeVisible();

  // The run is gone: Confirm says so, the request is dropped either way, and focus moves to the next one.
  await card.getByRole('button', { name: 'Confirm' }).first().click();
  await expect(page.locator('.toast-error')).toContainText('There is no run 9999.');
  await expect(card.getByRole('listitem')).toHaveCount(1);
  await expect(card.getByRole('button', { name: 'Confirm' })).toBeFocused();

  // Refused: nothing changes, nothing else waits, and focus goes to the card's heading.
  await page.keyboard.press('Tab');
  await expect(card.getByRole('button', { name: 'Refuse' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.toast').last()).toContainText('Refused: Leave out thread 1');
  await expect(card.getByText('Nothing else waits for your yes.')).toBeVisible();
  await expect(card.getByRole('heading', { name: 'Waiting for your yes' })).toBeFocused();
});

test("follows an agent that moves the view, shows its line as text, and Back puts the view as it was", async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const headers = { 'X-Skeinwise-Token': token() };
  const { hubs } = (await (await page.request.get('/api/brain', { headers })).json()) as { hubs: { id: number; name: string }[] };
  const { hits } = (await (await page.request.get('/api/search?q=sqlite', { headers })).json()) as { hits: { id: number }[] };
  const hub = hubs[0]!;

  const say = await fakeAgent(page);
  const rail = await openRecord(page);
  await rail.getByRole('button', { name: 'Threads' }).click();
  await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible();

  // The agent lights an entry and a hub in the brain, in its own words, which show as the words they are.
  say({ type: 'show_in_brain', entryIds: [hits[0]!.id], hubIds: [hub.id], reason: '<b>Garden</b> notes' });
  const caption = page.getByRole('region', { name: 'What the agent is showing' });
  await expect(caption.getByText('<b>Garden</b> notes', { exact: true })).toBeVisible();
  await expect(caption.locator('b')).toHaveCount(0);
  await expect(caption.getByText('Driven by Test agent')).toBeVisible();
  await expect(caption.getByRole('list', { name: 'Shown' }).getByRole('listitem').first()).toHaveText(hub.name);
  await expect(rail.getByRole('button', { name: 'Brain', exact: true })).toHaveAttribute('aria-current', 'page');
  // The view starts under the caption, not behind it.
  const bar = (await caption.boundingBox())!;
  expect((await page.locator('.main > .view').boundingBox())!.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);

  // The person's own key ends the agent's turn; the caption stays until Back or Close.
  await page.keyboard.press('Shift');
  await expect(caption.getByText('Driven by Test agent')).toBeHidden();
  await expect(caption.getByText('<b>Garden</b> notes', { exact: true })).toBeVisible();
  await caption.getByRole('button', { name: 'Back' }).click();
  await expect(caption).toBeHidden();
  await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible();

  // An agent can open a question in the Workbench too; Close keeps the view and drops the caption.
  say({ type: 'open_question', question: 'rose' });
  const panel = page.getByRole('tabpanel', { name: 'Questions' });
  await expect(panel.getByRole('heading', { name: 'What rose and fell?', level: 2 })).toBeVisible();
  await expect(caption.getByText('Asking What rose and fell?')).toBeVisible();
  await caption.getByRole('button', { name: 'Close the caption' }).click();
  await expect(caption).toBeHidden();
  await expect(panel.getByRole('heading', { name: 'What rose and fell?', level: 2 })).toBeVisible();

  expect(errors).toEqual([]);
});

/** Two pictures of the brain a second apart, once it has settled, in the Brain layout: Clusters lies flat and never
 * turns. The toolbars over it are masked: their blurred backdrop can shift text by a shade between frames, which is
 * not the scene moving. */
async function twoPictures(page: Page, settled?: () => Promise<void>): Promise<[Buffer, Buffer]> {
  await page.goto(`/?seedview=brain-layout#token=${token()}`);
  const canvas = page.locator('.brain-host canvas');
  await expect(canvas).toBeVisible();
  const mask = [page.locator('.brain-top'), page.locator('.brain-layouts'), page.locator('.legend')];
  await page.waitForTimeout(1500);
  if (settled) {
    await settled();
    // Past the labels' 0.25 s fade: a label that turned on or off just before the change finishes its fade, since a
    // transition already running keeps its length when reduced motion shortens the others.
    await page.waitForTimeout(400);
  }
  const before = await canvas.screenshot({ mask });
  await page.waitForTimeout(1000);
  return [before, await canvas.screenshot({ mask })];
}

test('holds the brain still when the system asks for less motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const [before, after] = await twoPictures(page);
  expect(after.equals(before)).toBe(true);
});

test('turns the brain when motion is allowed', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const [before, after] = await twoPictures(page);
  // The control for the test above: without it, matching pictures could mean the scene never drew at all.
  expect(after.equals(before)).toBe(false);
});

test('stops turning the moment the system asks for less motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const [before, after] = await twoPictures(page, () => page.emulateMedia({ reducedMotion: 'reduce' }));
  expect(after.equals(before)).toBe(true);
});
