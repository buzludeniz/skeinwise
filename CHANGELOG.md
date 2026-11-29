# Changelog

Every release of Skeinwise, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/). A release's notes on GitHub are its section here.

## [Unreleased]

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

[Unreleased]: https://github.com/buzludeniz/skeinwise/compare/v1.1.3...HEAD
[1.1.3]: https://github.com/buzludeniz/skeinwise/compare/v1.1.2...v1.1.3
[1.1.2]: https://github.com/buzludeniz/skeinwise/compare/v1.0.0...v1.1.2
[1.0.0]: https://github.com/buzludeniz/skeinwise/compare/v0.3.0...v1.0.0
[1.0.0-rc.1]: https://www.npmjs.com/package/skeinwise/v/1.0.0-rc.1
[0.3.0]: https://github.com/buzludeniz/skeinwise/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/buzludeniz/skeinwise/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/buzludeniz/skeinwise/releases/tag/v0.1.0
