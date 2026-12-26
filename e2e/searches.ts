// Searches that answer when the test says so, for the tests of what an answer that comes late may still change.

import { expect as baseExpect, type Page } from '@playwright/test';

const expect = baseExpect.configure({ timeout: 30_000 });

/** Holds each search back until the test lets it answer. `asked` waits until the page has sent it. */
export async function holdSearches(page: Page) {
  const waiting = new Map<string, () => void>();
  await page.route('**/api/search?*', async (route) => {
    const q = new URL(route.request().url()).searchParams.get('q')!;
    await new Promise<void>((resolve) => waiting.set(q, resolve));
    await route.continue();
  });
  const asked = (q: string) => expect.poll(() => waiting.has(q)).toBe(true);
  const answer = async (q: string) => {
    await asked(q);
    const done = page.waitForResponse((r) => new URL(r.url()).searchParams.get('q') === q);
    waiting.get(q)!();
    waiting.delete(q);
    await (await done).finished();
    // The page has had time to act on it.
    await page.waitForTimeout(300);
  };
  return { asked, answer };
}
