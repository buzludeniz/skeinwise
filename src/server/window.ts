// The window server's app side: POST /api/window takes one message from an agent's window tools (src/mcp/window.ts)
// and passes it to every open page, which reads the messages from GET /api/window/stream as server-sent events. app.ts
// adds these routes to its own, so they pass the same Host, Origin, token and lock checks first. Each message is
// checked again here, whoever sent it, and the page shows the agent's name and reason as text, never as markup.
//
// A lock ends every stream: at once when the page locks, and at the next beat when `skeinwise mcp lock` does. The page
// connects again once it is unlocked. A message that reaches no page says so, so the agent can tell the person.

import type { ServerResponse } from 'node:http';
import { checkWindowRequest, type WindowRequest } from '../mcp/window.ts';
import { getLiveHub } from '../organiser/views.ts';
import type { Store } from '../store/store.ts';
import { UsageError } from '../errors.ts';
import { HttpError } from './app.ts';

/** Most pages that may follow the agents at once: one per open tab is plenty. */
export const MAX_WINDOWS = 16;
/** How often an open stream hears from the server, so a lock set elsewhere ends it and a dead tab is noticed. */
export const BEAT_MS = 15_000;

export interface WindowStreams {
  /** Starts a page's stream on `res`; it stays open until the page goes, the app locks or the server stops. */
  open(res: ServerResponse): void;
  /** Passes a message to every open page and says how many it reached. */
  send(request: WindowRequest): number;
  /** Ends every stream: the app has locked. */
  close(): void;
}

export function windowStreams(locked: () => boolean, beatMs = BEAT_MS): WindowStreams {
  const pages = new Set<ServerResponse>();
  let timer: ReturnType<typeof setInterval> | null = null;
  const stopBeat = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  const close = () => {
    for (const res of pages) res.end();
    pages.clear();
    stopBeat();
  };
  const beat = () => {
    if (locked()) return close();
    for (const res of pages) if (!res.writableEnded && !res.destroyed) res.write(': beat\n\n');
  };
  return {
    open(res) {
      if (pages.size >= MAX_WINDOWS) throw new HttpError(429, `At most ${MAX_WINDOWS} windows can follow the agents at once. Close a Skeinwise tab.`);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      // A first line, so the page's fetch resolves now rather than at the first message.
      res.write(': open\n\n');
      pages.add(res);
      res.on('close', () => {
        pages.delete(res);
        if (!pages.size) stopBeat();
      });
      if (!timer) {
        timer = setInterval(beat, beatMs);
        timer.unref?.();
      }
    },
    send(request) {
      const line = `data: ${JSON.stringify(request)}\n\n`;
      let reached = 0;
      for (const res of pages) {
        if (res.writableEnded || res.destroyed) continue;
        res.write(line);
        reached += 1;
      }
      return reached;
    },
    close,
  };
}

/** The entries and hubs a message names, checked against the record: an id it doesn't show would leave the page with nothing to point at. */
function checkIds(store: Store, request: WindowRequest): void {
  const entryIds =
    request.type === 'show_in_brain' || request.type === 'highlight' ? (request.entryIds ?? []) : request.type === 'open_entry' ? [request.entryId] : [];
  const hubIds = request.type === 'show_in_brain' ? request.hubIds : request.type === 'open_hub' ? [request.hubId] : [];
  for (const id of entryIds) if (!store.visibleEntry(id)) throw new UsageError(`There is no entry ${id} in the record.`);
  for (const id of hubIds) if (!getLiveHub(store.db, id)) throw new UsageError(`There is no hub ${id}. list_hubs names them.`);
}

/** POST /api/window: the message, checked, passed to the open pages. */
export function postWindow(store: Store, streams: WindowStreams, body: unknown): { reached: number; message: string } {
  const request = checkWindowRequest(body);
  checkIds(store, request);
  const reached = streams.send(request);
  return {
    reached,
    message: reached ? 'The Skeinwise window shows it.' : 'No Skeinwise window is open, so nothing moved. Ask the person to open the app.',
  };
}
