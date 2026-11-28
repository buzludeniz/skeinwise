// The agents' stream (GET /api/window/stream) on a test's page. The server holds it open for as long as the page
// follows the agents, so a test that waits for an idle network would wait for ever; and a message posted to
// /api/window reaches every page open on the server, the other worker's pages too. So a test answers its own page's
// stream: with nothing (quietAgents), with messages before the page opens (agentSaysOnce), or with messages as the test
// goes (fakeAgent). Each answer is written the way the server writes it (src/server/window.ts) and ends, and the page
// connects again after a wait that grows (web/src/agentWindow.ts).

import type { Page } from '@playwright/test';

const STREAM = '**/api/window/stream';
const TYPE = 'text/event-stream; charset=utf-8';
const OPEN = ': open\n\n';

/** One batch of messages from an agent called "Test agent", as the stream carries them. */
function events(messages: object[]): string {
  return messages.map((m) => `data: ${JSON.stringify({ agent: 'Test agent', ...m })}\n\n`).join('');
}

/** No agent says anything: each stream ends as it opens. */
export async function quietAgents(page: Page): Promise<void> {
  await page.route(STREAM, (route) => route.fulfill({ status: 200, contentType: TYPE, body: OPEN }));
}

/** The page's first stream carries these messages; later ones go to the routes set before. */
export async function agentSaysOnce(page: Page, ...messages: object[]): Promise<void> {
  await page.route(STREAM, (route) => route.fulfill({ status: 200, contentType: TYPE, body: OPEN + events(messages) }), { times: 1 });
}

/**
 * An agent the test speaks for: each stream waits for the test's next batch, so it stays open, as the server's does,
 * until there is something to send. Not for a test that waits for an idle network.
 */
export async function fakeAgent(page: Page): Promise<(...messages: object[]) => void> {
  const batches: string[] = [];
  let wake = () => {};
  await page.route(STREAM, async (route) => {
    while (!batches.length) await new Promise<void>((resolve) => (wake = resolve));
    await route.fulfill({ status: 200, contentType: TYPE, body: OPEN + batches.shift() });
  });
  return (...messages: object[]) => {
    batches.push(events(messages));
    wake();
  };
}
