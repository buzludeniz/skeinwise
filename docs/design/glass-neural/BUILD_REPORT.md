# Neural view in Graphite: build report

> This describes 1.3.0 as built. Since 1.3.1 the view takes the app's theme instead of Graphite, uses the Graph's
> switch, search and panels in place of its own toolbar, and moves on its own; see the CHANGELOG.

Branch `v1/neural-3d-graphite`, from `origin/main` at 1.2.0. Prepared as 1.3.0 (version, CHANGELOG, README and
plan rows); not merged, not tagged, not on npm.

This is step 3 of the glass-neural proposal (`docs/design/glass-neural/PROPOSAL.md` on the local branch
`v1/design-glass-neural`, commits b569aed and e503cb7; that branch is not on GitHub). The mock-up it follows is
`docs/design/glass-neural/v3/` on the same branch.

## What was built

The Brain now opens on the **Neural view**: the record drawn as a glass brain and spinal cord with 30 nerves, in the
Graphite look (near-black ground, dark grey glass panels, one teal accent). A **View** switch at the top goes to the
**Graph**, which is today's map with all its layouts, unchanged.

- **Lobes are areas.** The four biggest folders take the frontal, parietal, temporal and occipital lobes. The fifth
  biggest takes the cerebellum, and past five the cerebellum holds the rest as "Other". Each lobe is labelled.
- **Nerves are hubs.** The 30 biggest concept hubs run out from the cord, the biggest on the long nerves of the arms
  and legs. Before the organiser has made hubs, the nerves are projects, then sources. Groups past 30 stay in the
  Graph, and the legend says how many.
- **Points along a nerve are entries**, newest first. Each nerve has a fixed number of points, so a big hub shows its
  newest entries and the lit ones first. An entry in two hubs sits on the bigger hub's nerve.
- **Search** ("Light up...") lights the matching entries, their nerves, their areas' lobes and the cord between them.
  The **inspector** on the right says how many match and where, and lists them with the matched words marked. A row
  opens the entry in the Reader. Esc or the close button puts the figure back. A hub's "Rests on" in Profile and an
  agent's light use the same inspector.
- **A new entry** lands as a spark at its nerve, with a note that opens it.
- **Moving**: drag to turn, scroll to zoom, double-click to face front, click a point to open it, hover to name it.
  The figure turns slowly until touched. It holds still for "Reduce motion" and when the tab is hidden, and renders
  only when something changes.
- **Reduce transparency** (System Settings, Accessibility, Display) makes every panel solid.
- **Fallbacks**: a browser without WebGL2 gets a card that offers the Graph. An empty record shows the same first
  step ("Nothing woven yet", Add your first files) as the Graph.
- **Phone width**: the toolbar wraps with the search on its own row, and the inspector becomes a sheet along the
  bottom. On the Graph, the View switch moves up above the tools on a phone, so the layout bar keeps its six
  layouts.

Choices made here, all easy to change:

- **Graphite is scoped to the Neural view.** The app's other screens keep their themes. The view redefines the app's
  colour tokens inside itself, so every shared control (buttons, the switch, the Reader's links) follows. The whole
  app taking Graphite is the proposal's step 2, not done here.
- **The faint text is lighter than the mock-up's.** The mock-up's faintest grey (#6f747d) failed WCAG AA on the
  glass, so the view uses #8d929b.
- **The switch lasts until reload**: it is not saved in settings. An agent's `set_layout`, and a link to a layout,
  open the Graph.
- **The figure is generated in the page** (`web/src/neural/shape.ts`, ported from the mock-up), so no model files are
  shipped.
- **Dependencies**: three.js 0.187 (already a dependency) plus only its `OrbitControls` and `BufferGeometryUtils`
  addons. They get their own chunk so the Graph never loads them. three's MIT notice is in
  `dist/web/third-party-licenses.txt`. No server or package changes: the server is 1.2.0's.

Files: `web/src/views/NeuralView.tsx`, `web/src/neural/{model,shape,scene}.ts`, `web/src/neural/neural.css`, small
changes to the store, actions, seeds, `App.tsx` and `BrainView.tsx`, `docs/ui.md` and `CHANGELOG.md` (under
Unreleased).

## Checks

All run in this worktree on the final code.

| Check | Result |
| --- | --- |
| `pnpm typecheck` (server and web) | green |
| `pnpm test` (vitest) | green: 166 files, 1746 passed, 2 skipped |
| `pnpm build` | green |
| `pnpm pack:check` | clean: 143 files, largest 353 kB |
| e2e, full suite (`pnpm exec playwright test -c e2e/playwright.config.ts`) | green: 364 passed in one run (4.5 min) |
| axe contrast pass on the Neural view, all six themes, wide and phone width: at rest, lit, and with the new-entry note (`e2e/axe.e2e.ts`), and over the empty state (`e2e/s8.e2e.ts`) | green, nothing serious or critical |
| "Reduce transparency": every panel (toolbar, inspector, legend, new-entry note) loses its blur and turns solid `#1f2125` (`e2e/neural.e2e.ts`) | green |

New tests: `test/web/neural-model.test.ts` (lobes, nerves, what a search lights, the points along a nerve) and
`e2e/neural.e2e.ts` (opens first, search and inspector, opens an entry, reduce transparency, the switch both ways, the
spark, no WebGL2). `test/web/lazy-scene.test.ts` now also checks that the Neural scene is loaded only when the view
opens, and that the two addons are used only there.
Existing tests that assumed the Brain opens on the Graph now check the Neural view first and then the Graph
(`e2e/s2.e2e.ts`, `e2e/s8.e2e.ts`, `e2e/smoke.e2e.ts`, `e2e/s7.e2e.ts`).

## Measurements

Measured on this Mac (Apple M1 Max, macOS) in headless Chromium drawing on the GPU through Metal
(`ANGLE Metal Renderer: Apple M1 Max`), on the e2e demo record (589 entries in 5 areas, 8 hub nerves), served on a
scratch port.

**Frame rate**, at 1440 x 900 and a pixel ratio of 1.5, while the figure makes full turns (280,524 triangles, 6 draw
calls):

| | Frames a second | Frame time p50 / p95 / p99 | Long frames |
| --- | --- | --- | --- |
| At rest, full quality | 60.2 (the display's 60 Hz cap) | 16.7 / 16.7 / 16.8 ms | 0 |
| Search lit, full quality | 60.2 | 16.7 / 16.7 / 16.8 ms | 0 |
| As shipped (adaptive quality on) | 60.2, and it stayed at full quality | 16.7 / 16.7 / 16.8 ms | 0 |

With vsync and the frame cap turned off, a frame takes about 1.7 ms (about 580 frames a second) at a pixel ratio of
1.5 or 2, so there is about ten times headroom on this Mac. That is an upper bound, not what anyone sees.

If the average frame takes longer than 22 ms over two seconds, the view steps its quality down: first the halos, then
the pixel ratio (to 1, then 0.75), and last the turning and the pulses. A software renderer (SwiftShader, llvmpipe)
takes about a tenth of a second a frame, so the view starts at the last step there and draws a still figure. Before
that change, under SwiftShader the view kept the main thread busy for nearly all of its first 8 seconds; now for about
1.1 s, nearly all of it the first draw. `?adaptive=0` in the address turns this off, for measuring.

**First draw**: 389 ms from opening the page to the figure on screen, 279 ms of it building the figure. Its geometry
is 6.6 MB on the GPU, and the page's JavaScript heap is 19 MB.

**Bundle**, as Vite reports it (minified / gzip), against `origin/main`:

| Chunk | Before | After | Added |
| --- | --- | --- | --- |
| App (`index`, every page) | 304.6 / 102.8 kB | 316.7 / 106.9 kB | +12.1 / +4.2 kB |
| Styles (every page) | 64.6 / 13.0 kB | 71.1 / 14.4 kB | +6.5 / +1.4 kB |
| three core (Brain only) | 179.7 / 47.7 kB | 189.9 / 51.4 kB | +10.1 / +3.7 kB |
| three renderer (Brain only) | 352.4 / 84.4 kB | 352.6 / 84.5 kB | +0.1 / +0.1 kB |
| Neural scene (new, Neural view only) | | 35.2 / 14.0 kB | +35.2 / +14.0 kB |
| three addons (new, Neural view only) | | 25.5 / 5.9 kB | +25.5 / +5.9 kB |
| Graph scene | 35.4 / 11.2 kB | unchanged | 0 |

In all, about +89 kB minified, +29 kB gzip. Every page load pays +18.6 / +5.6 kB of that. Opening the Brain on the
Neural view loads about 603 / 156 kB, against 568 / 143 kB for the Graph before (+35 / +13 kB). The Graph now loads
the slightly bigger three core too (+10 / +4 kB), because that shared chunk also holds the parts of three the Neural
scene uses.

## Pictures

In `docs/design/glass-neural/build/`:

- `n1-front.png`, `n2-side.png`, `n3-back.png`: the figure at rest from the front, the side and the back, 1440 x 900 at
  1.5x.
- `n4-search-lit.png`: "sqlite" lit, with the inspector open and the new-entry note above the legend.
- `n5-reduce-transparency.png`: the same with "Reduce transparency" on: solid panels.
- `n6-narrow-lit.png`: phone width (390 x 844 at 2x), lit, with the inspector as a bottom sheet.
- `turntable.webm`: an 8-second full turn with "sqlite" lit, 1280 x 800 (2.8 MB). The frame rate of the clip is the
  recorder's, not the view's.

They were made by a script against the scratch server, not by the e2e suite, so the suite's own screenshots are
unchanged.

## What is left

- **Graphite for the whole app** (the proposal's step 2) is not done. Only the Neural view is Graphite.
- **The View switch is not saved**: the Brain opens on the Neural view after every reload.
- **Frame rate was measured on one Mac** (M1 Max) in headless Chromium. Not in Safari, and not on a weaker GPU such as
  an Intel Mac or an older MacBook Air.
- **Software renderers get a still figure.** A browser without a GPU draws it once and does not turn it.
- **Not tried on a real record.** It has run only on the demo record (589 entries, 8 hubs). A record with more than 30
  hubs fills every nerve, and the rest stay in the Graph.
- **The proposal and the mock-up are not on GitHub.** They are on the local branch `v1/design-glass-neural`, which was
  never pushed.

## How to try it

On a demo record, so your own is never touched. Each step is one command, from a terminal.

1. `cd ~/repos/skeinwise-wt/neural-3d-graphite` (or, from anywhere else: `git fetch origin v1/neural-3d-graphite`
   then `git worktree add ~/neural-try origin/v1/neural-3d-graphite` and `cd ~/neural-try`).
2. `pnpm install`
3. `pnpm build`
4. `SKEINWISE_E2E_RUN=/tmp/skeinwise-neural-try node e2e/serve.ts 7400`. This makes a fresh demo record in that
   folder, organises it without a model, and serves it on port 7400. It prints `Open: http://127.0.0.1:7400/#token=...`.
5. Open that address. The Brain opens on the Neural view.
6. Type `sqlite` in "Light up..." to see the search and the inspector. Use the **View** switch for the Graph.
7. Ctrl+C in the terminal stops it. `rm -rf /tmp/skeinwise-neural-try` removes the demo record.

Your running copy on port 7319 is not affected by any of this.
