# Changelog

Every release of Skeinwise, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/). A release's notes on GitHub are its section here.

## [Unreleased]

## [1.4.1] - 2026-12-26

The Neural view gets the fixes the Galaxy view had in 1.4.0, and a few of its own.

### Added

- **Pause in the Neural view.** **Pause** (P) sits beside Fit, as in the Galaxy view: a toggle with a pressed state
  that holds the motion where it is, the turning included, and pressed again plays it on from there. With Reduce motion
  on, the figure starts paused and standing still, and Pause plays it if asked. A browser drawing without a graphics
  card stays still, and there Pause can't play it.
- **Plus and minus zoom the Neural view,** as they do the Graph: in to the brain and back out to the whole figure, or on
  what the wheel has brought to the middle.
- **A line says the Neural view's figure is loading** until it is drawn, where the view stood empty.

### Changed

- **The Neural view's camera stays where it was put.** After a drag or a zoom the figure no longer starts turning again
  a few seconds later: it stays as it was left until Fit or a double-click hands the camera back.
- **The Neural view's quality steps back up.** On a slow machine the quality still steps down (no halos and a dimmer
  glow, then fewer pixels), and now steps back up once the frames have room again. A browser holding pages to 30
  frames a second (Low Power Mode, Energy Saver) no longer counts as slow.

### Fixed

- **A lost graphics context stops the Neural view's drawing.** Behind the card that offers the Graph, nothing is drawn
  or moved any more, and the labels and the hover tip go with the figure.
- **The Neural view's hover tip** is written only when the point or nerve under the pointer changes, not on every frame.
- **The Neural view keeps looking at the same spot when the window changes size.** After a zoom toward the pointer, a
  resize tilted the camera and moved it elsewhere on the body.
- **The search in the Neural and Galaxy views keeps what is typed.** A letter was lost when it was typed just as the
  matches of the letters before it came up, and an earlier search that answered late took the field and the lit entries
  back to its own words. Now every letter stays, only the newest search counts, and clearing the lit entries also drops
  a search that is still on its way.
- **The same holds in the Graph and for an agent's searches.** In the Graph an earlier search that answered late lit its
  own points again, even with the field emptied, and so did one still on its way when an agent cleared the lit points.
  A search an agent asked for no longer lights its points, and opens the Brain, after Back was pressed.
- **Fit frames all three views for the size the window ends at** when the size changes while the camera is still on its
  way. It stopped at the old size's distance, too near or too far, until Fit was pressed again.
- **The Galaxy view held still, and the Graph after Fit, follow the window's size.** Paused, or with Reduce motion on,
  the galaxies came out up to a fifth too small or too big when the window's width changed. A Graph that had been
  dragged or zoomed was no longer framed for a new size, even after Fit, and a window's edge drawn slowly left it as it
  was.
- **A quick Tab in the work drawer stays where it went.** The drawer moved focus to its heading a moment after it opened,
  and took it back from the Close button.
- **The Neural view's figure keeps its credit** on a phone and on an empty record, where it was missing.
- **The Neural view gets its real figure back after one failed load.** When the anatomy model could not be fetched, the
  built figure stood in until the page was reloaded; now the view asks for the model again each time it opens.

## [1.4.0] - 2026-11-29

The Galaxy view: the record as two galaxies of stars that collide and merge around their black holes. And the Neural
view draws a real nervous system: Z-Anatomy's, adapted.

### Added

- **The Galaxy view.** A third drawing in the Brain, after Neural and Graph on the View switch. Every entry is a star
  (up to the 20,000 the Brain draws), in one of two spiral galaxies: chats in one and notes in the other when the
  record has enough of both, else its older half and its newer half, by count, so entries that share a date still
  split evenly. A record too small for two (fewer than 6 entries that can't split by kind) is one galaxy, turning on
  its own. The arms are areas, and newer entries shine brighter. A black hole sits at each centre, with a glowing disk
  that bends the light behind it, in deep space with stars and faint nebulae.
- **The galaxies collide, and keep colliding.** The motion is a real simulation: every star falls in the pull of both
  galaxies, so the first close pass, about 7 seconds in, throws out tails and a bridge of stars. The two swing out and
  back, and their black holes spiral into one between 30 and 50 seconds in. The merged galaxy settles, then fades, and
  a new pair falls in at another angle, about once a minute. The same record gives the same collisions. A record that
  reloads with the same stars (a note saved, an entry organised) keeps the collision running, with its clock and the
  camera; only an entry added, removed or moved to the other galaxy starts it again.
- **The Graph's controls, and Pause.** The View switch at the top left, the search, **Fit** (F) and **Pause** (P) at
  the top right. Pause holds the motion where it is, and pressed again plays it on. A search lights the matching stars
  and the inspector lists them, as in the Neural view; Esc puts it back. Hover names a star, and a click opens its
  entry. A drag or a zoom leaves the camera where it was put, with no turning or framing, until Fit. The legend says
  how the record was split.
- **Every theme, and still when asked.** Space stays dark in every theme, and the panels over it take the theme's
  colours. Reduce motion holds one still frame from just after the first pass, as does a browser drawing without a
  graphics card. The still frame is worked out a slice at a time, so even at 20,000 stars the page never waits on it
  for more than about 12 ms. On a slow machine the quality steps down, and back up once the frames have room again; a
  browser holding pages to 30 frames a second doesn't count as slow. A lost graphics context stops the drawing.
- **Screenshots and clips in the README.** The collision first, then each view. `pnpm media` makes them again from the
  demo record.

### Changed

- **The Neural view's figure is the Z-Anatomy nervous system.** The brain's cortex, cerebellum and stem, the spinal
  cord and the nerves of the whole body come from [Z-Anatomy](https://www.z-anatomy.com)'s 3D model, in place of the
  figure the page built. The cortex's gyri are grouped into the view's frontal, parietal, temporal and occipital
  lobes, and the model's own nerves carry the 30 the view names (median, ulnar, radial, musculocutaneous, the
  intercostals, sciatic, tibial, common fibular, femoral, saphenous and obturator, each side its own). Every part keeps
  Z-Anatomy's true size and place, so the brain is as small beside the body as a real one; the wheel zooms toward the
  pointer to look at it, and **Fit** or a double-click brings the whole body back.
- **Everything the view did, it still does.** The theme's colours, pulses out and back in, entry flashes, waves over
  the cortex and the lobes breathing, the labels, the hover tip, the inspector and search lighting, **Fit** (F), Reduce
  motion, and the still figure in a browser without a graphics card.
- **Loaded when the view opens.** The model is one file of 0.75 MB (`models/nervous-system.glb.gz`, about 271,000
  triangles), fetched the first time the Neural view opens and ready in about 0.3 seconds. If it cannot be
  had, the view draws the built figure as before; `?figure=built` in the address asks for that one.
- **Credited.** The legend credits Z-Anatomy while its figure is drawn, and the model ships with a licence file that
  says what was changed (`models/LICENSE.txt`). The model is under CC BY-SA 4.0, not MIT; the README's Licence
  section says so. `third-party-licenses.txt` lists it, and the meshoptimizer decoder (MIT) that unpacks it.
- **The package** is 0.75 MB bigger (1.45 MB packed), nearly all of it the model.
- **README pictures** of the Neural view were made again with the new figure.

## [1.3.1] - 2026-11-29

The Neural view takes the app's theme and the Graph's controls, and moves. 1.3.1 got no tag of its own: these changes
came out with 1.4.0.

### Fixed

- **The Neural view follows the app's theme.** It was always drawn in Graphite. Now its glass panels and the figure
  take the chosen theme's colours, light themes included, and change with the theme at once.
- **The Neural view's controls are the Graph's.** It had its own bar, switch and search, drawn in Graphite. Now the
  View switch sits at the top left and the search and **Fit** at the top right, in the Graph's panels, so the two
  halves of Brain look and work alike. Fit, or F, turns the figure to face front and frames it. Add stays in the
  sidebar.
- **The Neural view moves, and looks alive.** Pulses run out from the brain along every nerve, each a bright head with
  a fading tail, and fainter ones run back in from the nerve ends. Entries flash as a pulse passes them, and now and
  then on their own. Slow waves of light cross the cortex, and the lobes breathe. With something lit, the rest goes
  quieter so the lit nerves stand out. It turns a little faster (once in about 75 seconds), and after you drag or zoom
  it starts turning again about 6 seconds later, where before it stopped for good.
- **A slow first load no longer freezes the figure.** Stepping down quality leaves out stalls (a frame of a quarter
  second or more) and no longer reaches a level that stops all motion. Reduce motion, and a browser drawing without a
  graphics card, still hold the figure still.

## [1.3.0] - 2026-11-29

The Brain as a glass nervous system: the Neural view, in the Graphite look.

### Added

- **The Neural view.** The Brain opens on the record drawn as a nervous system in glass, in the Graphite look: areas
  are lobes, hubs are nerves, entries are points along them. A search lights its nerves and areas and lists the
  matches with their words marked; a new entry lands as a spark. The Graph, one switch away, keeps every layout.

### Changed

- **The Brain opens on the Neural view.** The View switch at the top goes to the Graph, for this visit: after a
  reload the Brain opens on the Neural view again. An agent's `set_layout`, and a link to a layout, open the Graph.

## [1.2.0] - 2026-11-29

Connect agents from the app, and the plain address opens the record again.

### Added

- **Connect from the app.** Settings, under AI agents, has a row for each agent found on this computer: Claude Code once
  for each account, Codex, Cursor and Claude desktop. Each row offers **Read** or **Read and write** and **Connect** (or
  **Reconnect**), and says whether the token in that agent's config still works. It does what `skeinwise connect <agent>
  --yes` does, backup of the agent's config included, and never shows the token.
- **A name for each Claude Code account.** The default account (`~/.claude.json`) stays `claude-code`, and an account in
  another folder, picked with `CLAUDE_CONFIG_DIR`, is named after that folder (`claude-code-2`). Connecting one account
  no longer stops another's token.
- **Remember this browser.** A page opened with the full address offers to remember the browser for 30 days. From then
  on the bare address, such as `http://127.0.0.1:7319/`, opens the record in that browser, through restarts and updates.
  The browser holds a key in an HttpOnly, SameSite=Strict cookie, and the record folder keeps only its hash. The key can
  read, search and ask and make the everyday changes; connecting agents, unlocking, quitting, the model and where words
  go, the usage cap, exclusions, a source's status and Live capture still need the token, and a key can mark a thread
  not mine but not take it back. Settings, under Browsers, lists the remembered browsers with **Forget** for each. [What
  it trades](docs/security.md#opening-the-app-the-token-and-remembered-browsers).
- **`skeinwise open`** opens the running app with a one-time address, good once within a minute, after checking that the
  server on the port is this record's. The token never goes on a command line. `--print` prints the address. An address
  that has run out says to restart `serve` without `--keep-token` if you didn't open it yourself.

### Changed

- **`skeinwise connect` asks first at a terminal, every time**, and nothing changes until you answer yes. The new token
  is saved only once the agent's config holds it: if the file can't be written, the config is put back, and if `claude
  mcp add` fails, Skeinwise's entry in Claude Code's config is put back and the rest of the file is left as Claude Code
  wrote it. Either way the agent keeps the token it has. A config it can't edit safely, such as a link to another file,
  is left alone.

### Fixed

- **The package carries the licences of the code the page bundles.** The minified page had dropped the copyright and
  permission notices of three.js, Preact and Lucide. They now ship in `dist/web/third-party-licenses.txt`, and the
  release refuses a package without it.

## [1.1.3] - 2026-11-28

Three time layouts for the brain: Stream, Week clock and Calendar.

### Added

- **Stream.** Time runs left to right, oldest on the left, with a column for each month (or each day, in a record
  under three months long). Each colour group is one band, thick where that group wrote a lot, and the years are
  marked along the bottom. The camera holds still, facing the stream.
- **Week clock.** Each entry sits at its hour of the day (midnight at the top, running clockwise) and on its day of
  the week (Monday is the innermost ring). The busier an hour, the higher its points rise. The hours and days are
  labelled around the clock.
- **Calendar.** A band for each year, newest in front, with its weeks running left to right. Each day is a column,
  as tall as that day was busy, and month initials mark the weeks.
- **How to read this.** On each time layout, a button beside the Layout bar says what place, height and colour mean
  in that layout. On the time layouts a concept hub sits at its newest dated entry.
- **The command bar** opens each one by name: type "stream", "clock" or "calendar".
- **Agents can switch to them.** `set_layout` takes `stream`, `clock` and `calendar` as well as `brain`, `rings` and
  `clusters`.
- **Six layouts on a phone.** In a narrow window the layout buttons take smaller text and tighter spacing, and How to
  read this shows only its icon: at 390 pixels all six layouts and the button fit on one line. On a narrower phone
  the layouts scroll sideways inside the bar, and the button stays in sight.

## [1.1.2] - 2026-11-28

The MCP tools of 1.1 and the UI revamp.

### Added

- **Agents in the window.** Six MCP tools move the open app: `show_in_brain`, `highlight`, `open_entry`, `open_hub`,
  `set_layout` and the new `open_question`. Each move carries a caption with the agent's name, its one-line reason,
  chips for what it showed, Back and Close. Your own click, key or scroll ends the agent's turn, and nothing it sets
  is saved as yours.
- **Questions.** Seven plain questions about the record, answered with charts: rises and falls, comebacks, lifelines
  and quiet bars. Answers glide from one to the next, a record too new to answer shows sample data, and each question
  opens by name from the command bar and the Views page.
- **Provenance you can see.** What a run added (a layer, a hub's sections, the reader's hubs line) carries a band and
  a mark, a hub says whether its name is yours, and the Guide's swatches say who made each part.
- **Project cards.** Each live hub is a card with the same fields in the same order: entries, first and last, a
  twelve-month sparkline, sources, open ends and the run that made it. Compare sets two to four side by side on one
  scale, and Rests on lights the hub's entries in the brain.
- **Soft outlines** round each group in the Clusters layout, with an Outlines switch in the legend.
- **The AI's status** at the foot of the rail. It opens a drawer of the runs and this month's tokens. In a narrow
  window it leads More's sheet, and a dot on More shows while work goes on.
- **The folder map.** A Map switch in Threads shows each folder as a box sized by its entries, with its count and a
  badge: new, active, quiet or left alone. A box filters Threads to its folder.
- **A hub's versions.** A hub that later runs refreshed carries a slider under its band. An earlier version reads
  read only and says in words what the next run let go; Back to now returns.
- **The next step** on the brain's canvas: one sentence and one button for the thing worth doing next (add your
  first files, organise the record, or review the changes waiting). On an empty record the brain's own empty state
  shows it. Closed, it stays away until the step changes.
- **The time list,** docked on the brain's canvas: the record's years and months. A month lights its points, and a
  second press clears them.
- **The mini-brain.** On every view but Brain, a small sketch of the record's clusters over "Woven from" opens the
  Brain. It takes only spare room: in a short window it gives way first, and steps out when it would be too small to
  read.

### Changed

- **The rail has three tiers:** the places (Brain, Threads, Questions), the verbs (Write, Add), and More, which folds
  the rest away. Keys 1 to 3 open the places, and 4 to 9 More's first six.
- **A lit view reads as lit.** What is lit stands out further, and the chip says what is lit, with Clear. When the
  legend shows one group alone, the same place says so, with Show all.
- **The legend says who makes the lines.**
- **The roadmap.** 1.1 is the MCP tools and the UI revamp. The work-tool connectors (Gmail, Google Calendar,
  Todoist and Slack) and the rest of the README's list once called Coming in 1.1 move to a later release.

## [1.0.0] - 2026-11-27

### Added

- **The app.** `skeinwise serve` opens Skeinwise in your browser, on this computer only (127.0.0.1, with a token).
  It includes the 3D brain, Threads, Stats, the timeline, Profile, the Workbench, the reader, concept hubs, the runs
  and their undo, the command bar, settings, and light and dark themes.
- **The 3D brain.** It opens on Clusters, one disc per source, with labels in every layout, and Tab steps through
  the hubs. Brain (two lobes and a stem) and Activity are the other layouts.
- **Agent memory over MCP.** `skeinwise mcp` serves your record to Claude Code, Codex, Cursor, Claude desktop and
  other MCP clients:
  - seven read tools, plus five write tools for an agent you give write scope;
  - each agent has its own token and starts with read scope;
  - `skeinwise mcp lock`, or Lock in the app, stops every agent at once and covers the app's window (one lock for
    both, kept across restarts);
  - `skeinwise mcp log` shows every call;
  - the tools that change what is yours (`not_mine`, `undo_run`) wait for your yes.
- **`skeinwise connect`, `setup` and `doctor`.** Connect an agent with one command, find the histories on this
  computer, and check that everything Skeinwise needs is in place.
- **`skeinwise export`.** The record as Markdown and JSON in a zip on this computer.
- **The local model.** `skeinwise model fetch` downloads the suggested model, pinned to a commit and checked by size
  and SHA-256. `skeinwise model serve --run` starts llama-server locked to this record with its own key, and
  `skeinwise model check` checks it.
- **On npm.** `npx skeinwise` runs it, and `npm install -g skeinwise` installs it. On a Node older than 24, the
  command stops with a link to install a current one.

### Changed

- The work-tool connectors (Gmail, Google Calendar, Todoist and Slack) move to 1.1.
- Encrypted sync is hidden in 1.0. Export stays.
- `skeinwise stats` prints the busiest months as plain text.
- At most 50 notes become Projects, the ones linked from the most entries, and a daily note never does. A record
  that links freely used to get thousands.

### Security

- Everything Skeinwise prints passes through one output sanitiser, so text you import can't send escape codes to your
  terminal.
- Text sent to a remote model always has keys, tokens and similar secrets replaced, even with `redaction off`. The
  personal patterns (emails, phone numbers, addresses, health words, the names you list) are wider.
- A remote model needs an https address on a host you confirmed. Requests never follow a redirect, and token use is
  counted honestly, including when a server reports none.
- Agents get results framed as untrusted data, with secrets redacted, cut to 20 entries and 32 KB.
- `record.db` and its WAL files are readable by you only, on macOS and Linux.
- Hubs and review no longer build on text planted to pass as your latest word.
- Releases are built from a signed tag on main and published to npm with provenance, with no npm token stored
  anywhere; 1.0.0 is the first. Every action is pinned by commit, and CI runs on macOS, Windows and Ubuntu with Node
  24 and 26. [docs/security.md](docs/security.md) describes the threat model and the limits.

## [1.0.0-rc.1] - 2026-11-27

The first release candidate for 1.0.0, on npm under the `next` dist-tag: `npx skeinwise@next`. It has the changes
listed above for 1.0.0.

## [0.3.0] - 2026-11-25

The update stream.

### Added

- `skeinwise live` brings in new Claude Code and Codex chats, export files in Downloads, and the note folders you
  name as they appear, then organises what is new in the background.
- `skeinwise model` checks or fetches the local model.

## [0.2.0] - 2026-11-25

The organiser.

### Added

- Three engines: the local model (the default), an outside model, or No AI (keyword statistics and clustering).
- Runs, each recorded with its engine, model and settings, and undo for any run.
- Corrections, your own notes, review and `ask`.

## [0.1.0] - 2026-11-25

The record and the command line.

### Added

- Importers for ChatGPT, Claude, Gemini, Claude Code, Codex, Markdown folders and plain text.
- Dedupe and versions: importing again skips what is already in the record, and changed text becomes a new version.
- Full-text search, the `skeinwise` command and an invented demo record.

[Unreleased]: https://github.com/buzludeniz/skeinwise/compare/v1.4.1...HEAD
[1.4.1]: https://github.com/buzludeniz/skeinwise/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/buzludeniz/skeinwise/compare/v1.3.0...v1.4.0
[1.3.1]: https://github.com/buzludeniz/skeinwise/compare/v1.3.0...e6b1138
[1.3.0]: https://github.com/buzludeniz/skeinwise/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/buzludeniz/skeinwise/compare/v1.1.3...v1.2.0
[1.1.3]: https://github.com/buzludeniz/skeinwise/compare/v1.1.2...v1.1.3
[1.1.2]: https://github.com/buzludeniz/skeinwise/compare/v1.0.0...v1.1.2
[1.0.0]: https://github.com/buzludeniz/skeinwise/compare/v0.3.0...v1.0.0
[1.0.0-rc.1]: https://www.npmjs.com/package/skeinwise/v/1.0.0-rc.1
[0.3.0]: https://github.com/buzludeniz/skeinwise/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/buzludeniz/skeinwise/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/buzludeniz/skeinwise/releases/tag/v0.1.0
