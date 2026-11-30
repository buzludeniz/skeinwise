// `pnpm media`: the README's screenshots and clips, made from the invented demo record and nothing else.
//
// It builds the web app, starts the e2e server (./serve.ts) with its own run folder in the system's temp folder, on a
// port of its own that must be free (7577, or MEDIA_PORT; never the e2e suite's 7493 or the ports the app takes), and
// drives Chromium on the GPU (Playwright, with Metal on macOS) through the views. It writes docs/media/:
//
//   galaxy.png, galaxy-merged.png, galaxy-lit.png, neural.png, graph.png, threads.png, timeline.png, questions.png,
//   light.png (the one in a light theme)
//   galaxy.mp4 + galaxy.webp     the two galaxies' collision, 48 s played at 4x
//   neural.mp4 + neural.webp     the Neural view pulsing, with a search lit
//   views.mp4 + views.webp       the View switch: Galaxy, Graph, Neural and back
//
// ffmpeg turns the frames into H.264 .mp4 files, and libwebp's img2webp makes the animated .webp files the README shows
// (`brew install ffmpeg webp`; FFMPEG and IMG2WEBP name others). Each file is kept under 5 MB. The README shows them by
// absolute address, so they show on npm too:
//
//   https://raw.githubusercontent.com/buzludeniz/skeinwise/main/docs/media/<file>
//
// docs/ is not in package.json's "files", so none of this ships in the package.
//
// Keep it current: every change to the UI runs `pnpm media` again and commits docs/media in the same pull request
// (release/DENIZ_CHECKLIST.md). The demo token stays in the page's address, which no picture shows, and is never printed.

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { DEFAULT_PORT } from '../src/server/serve.ts';
import { quietAgents } from './agents.ts';

const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, 'docs', 'media');
const PORT = Number(process.env.MEDIA_PORT ?? 7577);
const BASE = `http://127.0.0.1:${PORT}`;
/** The README's column is about 900 px wide: the pictures are taken at 1440 x 900, twice over for sharp text. */
const VIEW = { width: 1440, height: 900 };
const MAX_BYTES = 5_000_000;
/** The default theme, as a new record opens; one picture is in a light theme. */
const THEME = 'dusk';
const LIGHT = 'linen';

/** A tool named by the environment, else Homebrew's, else the one on PATH. */
const tool = (name: string, env: string | undefined) => env ?? (existsSync(`/opt/homebrew/bin/${name}`) ? `/opt/homebrew/bin/${name}` : name);
const FFMPEG = tool('ffmpeg', process.env.FFMPEG);
const IMG2WEBP = tool('img2webp', process.env.IMG2WEBP);

interface Galaxy {
  ready?: boolean;
  stats?: () => { stars: number; renderer: string; still: boolean; seconds: number };
  seek?: (seconds: number) => void;
}
declare global {
  interface Window {
    skeinwiseGalaxy?: Galaxy;
  }
}

// The app takes its default port or one of the nine after it; the e2e suite takes 7493. A port in use is someone else's.
if (PORT === 7493 || (PORT >= DEFAULT_PORT && PORT < DEFAULT_PORT + 10)) {
  throw new Error(`Port ${PORT} belongs to the e2e suite or the app. Set MEDIA_PORT to another.`);
}
if (!(await portFree(PORT))) throw new Error(`Port ${PORT} is in use. Set MEDIA_PORT to a free one.`);
if (!existsSync(join(ROOT, 'dist', 'web', 'index.html'))) throw new Error('No web build in dist/web: run `pnpm build:web` first.');
try {
  if (!execFileSync(FFMPEG, ['-hide_banner', '-encoders'], { encoding: 'utf8' }).includes('libx264')) throw new Error('no libx264');
} catch {
  throw new Error(`ffmpeg with libx264 is needed (tried ${FFMPEG}; set FFMPEG to another).`);
}
try {
  execFileSync(IMG2WEBP, ['-version'], { stdio: 'ignore' });
} catch {
  throw new Error(`img2webp, from libwebp, is needed (tried ${IMG2WEBP}; set IMG2WEBP to another).`);
}

/** `node e2e/media.ts galaxy views` makes only those (a still and a clip may share a name); with none, everything. */
const only = process.argv.slice(2);
const wanted = (name: string) => !only.length || only.includes(name);

const run = mkdtempSync(join(tmpdir(), 'skeinwise-media-'));
const frames = join(run, 'frames');
mkdirSync(OUT, { recursive: true });

// The server prints its address with the token, so its output is dropped; only a failure's last words are kept.
const server = spawn(process.execPath, [join(import.meta.dirname, 'serve.ts'), String(PORT)], {
  env: { ...process.env, SKEINWISE_E2E_RUN: run },
  stdio: ['ignore', 'ignore', 'pipe'],
});
let serverErr = '';
server.stderr.on('data', (d: Buffer) => (serverErr = (serverErr + d.toString()).slice(-2000)));
let browser: Browser | undefined;

try {
  await waitForServer();
  const token = readFileSync(join(run, 'home', 'token'), 'utf8').trim();
  browser = await chromium.launch({
    args: [...(process.platform === 'darwin' ? ['--use-angle=metal'] : []), '--enable-gpu', '--ignore-gpu-blocklist'],
  });
  const b = browser;
  const url = (query: string) => `${BASE}/?${query}#token=${token}`;

  /** A page in a theme, with the agents quiet, at the README's size; twice the pixels for a still. */
  async function page(theme: string, scale: number): Promise<Page> {
    const p = await b.newPage({ viewport: VIEW, deviceScaleFactor: scale });
    await quietAgents(p);
    await p.route('**/api/settings', async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as { appearance?: { theme: string } };
      if (body.appearance) body.appearance.theme = theme;
      await route.fulfill({ response: res, json: body });
    });
    return p;
  }

  async function galaxyReady(p: Page): Promise<void> {
    await p.waitForFunction(() => window.skeinwiseGalaxy?.ready && (window.skeinwiseGalaxy.stats?.().stars ?? 0) > 0, null, { timeout: 30_000 });
    const stats = await p.evaluate(() => window.skeinwiseGalaxy!.stats!());
    if (stats.still || /swiftshader|software/i.test(stats.renderer)) {
      throw new Error(`The Galaxy view is drawing in software here (${stats.renderer}), so it holds still. Run pnpm media on a computer with a GPU.`);
    }
  }

  async function shot(name: string, theme: string, query: string, ready: (p: Page) => Promise<void>): Promise<void> {
    if (!wanted(name)) return;
    const p = await page(theme, 2);
    await p.goto(url(query));
    await ready(p);
    const file = join(OUT, `${name}.png`);
    await p.screenshot({ path: file });
    await p.close();
    report(file);
  }

  // ---- The stills.

  await shot('galaxy', THEME, 'seedview=galaxy', async (p) => {
    await galaxyReady(p);
    await p.waitForTimeout(600);
    // Just after the first close pass: the tidal tails and the bridge between the two.
    await p.evaluate(() => window.skeinwiseGalaxy!.seek!(12));
    await p.waitForTimeout(120);
  });
  await shot('galaxy-merged', THEME, 'seedview=galaxy', async (p) => {
    await galaxyReady(p);
    await p.waitForTimeout(600);
    // After the merger: one round galaxy around one black hole, before the cycle fades and starts again.
    await p.evaluate(() => window.skeinwiseGalaxy!.seek!(55));
    await p.waitForTimeout(120);
  });
  await shot('galaxy-lit', THEME, 'seedview=galaxy-lit&q=data', async (p) => {
    await galaxyReady(p);
    await p.locator('.neural-insp mark').first().waitFor();
    await p.evaluate(() => window.skeinwiseGalaxy!.seek!(10));
    await p.waitForTimeout(120);
  });
  await shot('neural', THEME, 'seedview=neural', async (p) => {
    await p.locator('.neural-view canvas').waitFor();
    await p.waitForTimeout(4000);
  });
  await shot('graph', THEME, 'seedview=brain', async (p) => {
    await p.locator('.brain-view canvas').first().waitFor();
    // The organiser's next step is the demo's, not the Graph's: it is put away for the picture.
    await p.getByRole('button', { name: 'Hide this step' }).click({ timeout: 5000 }).catch(() => undefined);
    await p.waitForTimeout(4000);
  });
  await shot('threads', THEME, 'seedview=threads', async (p) => {
    // A chat thread from the biggest folder, open in the reader.
    await p.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /Plotline, waiting/ }).first().click();
    await p.locator('.nav-items .item-list button.item').nth(1).click();
    await p.locator('.nav-reader article, .nav-reader h1, .nav-reader h2').first().waitFor();
    await p.waitForTimeout(1200);
  });
  await shot('timeline', THEME, 'seedview=timeline', async (p) => {
    await p.getByRole('heading', { level: 1, name: 'Timeline' }).waitFor();
    await p.waitForTimeout(1200);
  });
  await shot('questions', THEME, 'seedview=workbench', async (p) => {
    await p.locator('.questions svg [data-mark]').first().waitFor();
    await p.waitForTimeout(1200);
  });
  await shot('light', LIGHT, 'seedview=neural-lit&q=sqlite', async (p) => {
    await p.locator('.neural-insp mark').first().waitFor();
    await p.waitForTimeout(4000);
  });

  // ---- The clips, filmed at the page's own pace and played back steady.

  async function clip(name: string, make: (p: Page) => Promise<void>): Promise<void> {
    if (!wanted(name)) return;
    const p = await page(THEME, 1);
    await make(p);
    await p.close();
  }

  await clip('galaxy', async (p) => {
    await p.goto(url('seedview=galaxy&clip=1'));
    await galaxyReady(p);
    // From the start of a cycle: the two fall together, pass, throw out tails, swing back and merge.
    await p.evaluate(() => window.skeinwiseGalaxy!.seek!(0));
    await film(p, 'galaxy', { speed: 4 }, () => p.waitForTimeout(48_000));
  });
  await clip('neural', async (p) => {
    // Not in clip mode, which hides the inspector: the clip shows what the search found.
    await p.goto(url('seedview=neural-lit&q=sqlite'));
    await p.locator('.neural-insp mark').first().waitFor();
    await p.waitForTimeout(2500);
    await film(p, 'neural', { speed: 1 }, () => p.waitForTimeout(10_000));
  });
  await clip('views', async (p) => {
    await p.goto(url('seedview=galaxy&clip=1'));
    await galaxyReady(p);
    // A first round off camera, so each view's code is loaded, and the demo's next step is put away.
    for (const name of ['Graph', 'Neural', 'Galaxy']) {
      await p.getByRole('radio', { name }).click();
      if (name === 'Graph') await p.getByRole('button', { name: 'Hide this step' }).click({ timeout: 5000 }).catch(() => undefined);
      await p.waitForTimeout(2000);
    }
    await galaxyReady(p);
    await p.evaluate(() => window.skeinwiseGalaxy!.seek!(6));
    await film(p, 'views', { speed: 1 }, async () => {
      await p.waitForTimeout(2500);
      for (const name of ['Graph', 'Neural', 'Galaxy']) {
        await p.getByRole('radio', { name }).click();
        await p.waitForTimeout(name === 'Galaxy' ? 3000 : 3200);
      }
    });
  });
  console.log('Done. Commit docs/media with the change.');
} finally {
  await browser?.close();
  server.kill('SIGTERM');
  rmSync(run, { recursive: true, force: true });
}

/** Waits for the server to answer, or fails with its last words. */
async function waitForServer(): Promise<void> {
  const until = Date.now() + 120_000;
  while (Date.now() < until) {
    if (server.exitCode !== null) throw new Error(`The demo server stopped: ${redact(serverErr)}`);
    try {
      if ((await fetch(`${BASE}/`)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`The demo server did not answer on ${BASE} within two minutes.`);
}

/** Films the page while `act` runs (Chrome's screencast), then writes <name>.mp4 and <name>.webp at `speed` times. */
async function film(p: Page, name: string, { speed }: { speed: number }, act: () => Promise<unknown>): Promise<void> {
  rmSync(frames, { recursive: true, force: true });
  mkdirSync(frames, { recursive: true });
  const cdp = await p.context().newCDPSession(p);
  const shots: { file: string; at: number }[] = [];
  cdp.on('Page.screencastFrame', (f) => {
    const file = `${String(shots.length).padStart(5, '0')}.jpg`;
    writeFileSync(join(frames, file), Buffer.from(f.data, 'base64'));
    shots.push({ file, at: f.metadata.timestamp ?? performance.now() / 1000 });
    void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, everyNthFrame: 1 });
  await act();
  await cdp.send('Page.stopScreencast');
  await cdp.detach();
  if (shots.length < 10) throw new Error(`Only ${shots.length} frames of ${name} came back.`);

  // Each frame lasts until the next; the list's last frame is named twice, as ffmpeg's concat format asks.
  const lines = ['ffconcat version 1.0'];
  shots.forEach((s, i) => {
    const next = shots[i + 1];
    lines.push(`file '${s.file}'`, `duration ${(next ? next.at - s.at : 1 / 30).toFixed(4)}`);
  });
  lines.push(`file '${shots[shots.length - 1]!.file}'`);
  writeFileSync(join(frames, 'list.txt'), lines.join('\n'));
  const seconds = (shots[shots.length - 1]!.at - shots[0]!.at) / speed;
  console.log(`${name}: ${shots.length} frames over ${(seconds * speed).toFixed(1)} s, ${(shots.length / seconds / speed).toFixed(0)} fps filmed`);

  const mp4 = join(OUT, `${name}.mp4`);
  for (const crf of [20, 23, 26, 29, 32]) {
    ffmpeg(['-f', 'concat', '-safe', '0', '-i', join(frames, 'list.txt'), '-vf', `setpts=PTS/${speed},fps=30,scale=1440:-2:flags=lanczos,format=yuv420p`]
      .concat(['-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-movflags', '+faststart', '-an', mp4]));
    if (statSync(mp4).size < MAX_BYTES) break;
  }
  report(mp4);

  // The animated WebP: 20 frames a second, as wide as the README's column, as good as fits in 5 MB.
  const webp = join(OUT, `${name}.webp`);
  for (const [width, q] of [[960, 75], [960, 65], [880, 55], [800, 48], [720, 40]] as const) {
    const pngs = join(frames, 'webp');
    rmSync(pngs, { recursive: true, force: true });
    mkdirSync(pngs);
    ffmpeg(['-i', mp4, '-vf', `fps=20,scale=${width}:-2:flags=lanczos`, join(pngs, '%04d.png')]);
    const list = readdirSync(pngs).sort().map((f) => join(pngs, f));
    execFileSync(IMG2WEBP, ['-loop', '0', '-lossy', '-q', String(q), '-m', '4', '-d', '50', ...list, '-o', webp], { stdio: 'ignore' });
    if (statSync(webp).size < MAX_BYTES) break;
  }
  report(webp);
}

function ffmpeg(args: string[]): void {
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
}

function report(file: string): void {
  const bytes = statSync(file).size;
  if (bytes >= MAX_BYTES) throw new Error(`${file} is ${(bytes / 1e6).toFixed(1)} MB, over the 5 MB limit.`);
  console.log(`${file.slice(ROOT.length + 1)}  ${(bytes / 1e6).toFixed(2)} MB`);
}

/** Whether nothing listens on the port at 127.0.0.1. */
function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
}

/** Server output with any token taken out. */
function redact(text: string): string {
  return text.replace(/token=[^\s&]+/g, 'token=…');
}
