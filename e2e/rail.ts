// Reaching a rail item from the e2e tests: the views past the places and verbs sit under More, folded by default.

import type { Page } from '@playwright/test';

/** Clicks the rail's item named `name`, unfolding More first when the item is folded away. */
export async function railTo(page: Page, name: string): Promise<void> {
  const rail = page.getByRole('navigation', { name: 'Views' });
  // The name starts the button's: Threads may carry its review badge after it.
  const item = rail.getByRole('button', { name: new RegExp(`^${name}(\\s|$)`) });
  if (!(await item.isVisible())) await rail.getByRole('button', { name: 'More' }).click();
  await item.click();
}
