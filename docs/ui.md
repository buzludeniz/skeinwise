<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/logo-mark-dark.svg">
  <img src="brand/logo-mark.svg" alt="" width="40" height="40">
</picture>

# Skeinwise: the interface

The app is a local web page served by `skeinwise serve` on 127.0.0.1. Every screen works by keyboard, and every
action on it is also an API call that the agent servers share.

## Look

- **A dark canvas first.** The default theme is dark, because the brain view is points of light on a dark ground.
  Panels sit on top of the canvas as cards with soft edges, and text uses one sans-serif family in three sizes.
- **Icons** come from [Lucide](https://lucide.dev) (ISC licence). Skeinwise draws its own logo: a wound skein whose
  loose end becomes a thread.
- **Colours are ours** and live as CSS variables per theme (see Themes). The default theme, Dusk:

  | Token | Value | Used for |
  |---|---|---|
  | `--ground` | `#0f1219` | The canvas and the window |
  | `--panel` | `#181c26` | Rail, cards, menus |
  | `--line` | `#2a3040` | Borders and dividers |
  | `--ink` | `#e9e4d8` | Body text |
  | `--ink-soft` | `#959aa8` | Secondary text |
  | `--accent` | `#e3a857` | Focus rings, the selected item, live status |

- **Sizes:** the rail is 76 px wide; panels open at 380 px from the right; body text is 14 px, headings 18 px, labels
  12 px; corners are 10 px.

## App menu

The Skeinwise mark at the top of the rail opens the app menu (⌥⌘K opens the command bar from anywhere, even with the
menu closed). Its items, in order:

1. **Open Skeinwise**: brings the window forward.
2. **Command bar** ⌥⌘K
3. **Add files…**: a file picker for exports, notes and folders.
4. **Live capture**: a switch. Under it, two status lines that change as things happen, for example "saved 2 minutes
   ago" and "caught up 3 chats from Claude Code · organised 41 new entries".
5. **Connect ▸**: each agent found on this computer, with Connect or Connected.
6. **Get an export ▸**: ChatGPT, Claude, Gemini. Each opens our step-by-step guide for requesting that export. With
   Live capture on, a file that lands in Downloads is proposed to pending, and you review it in the terminal with
   `skeinwise live pending`.
7. **Lock**
8. **Settings** ⌘,
9. **Quit**: stops the local server.

A desktop wrapper that puts the same menu in the system menu bar is on the list for later.

## First run

### Set up

One screen, shown before anything is created. It lists what will be made:

- the `skeinwise` command;
- an empty record in `~/.skeinwise`, readable only by this user account;
- two local servers for AI agents: the **memory server** (search, ask, read and write) and the **window server**
  (moves the app's view);
- the local model: the one already found on this computer, or the one Skeinwise suggests, with its size and where it
  will be saved.

It also names the agents it found (Claude Code, Codex, Cursor and others), each with a checkbox. **Set it up** makes
everything, and each line turns green as it finishes.

### Bring in

Every source found, as cards: Claude Code and Codex history, export files in Downloads (ChatGPT, Claude, Gemini),
note folders and Obsidian vaults. Each card shows how much it holds (entries and date range) and three buttons:
**Bring it in**, **Keep it out** and **Later**. A note folder also asks **Whose words?**: mine, or a person's name.
Original files are never changed.

### Watch it grow

The brain fills in point by point while the import and the first organising pass run, with a counter of entries,
threads and hubs. When they finish, a three-tip tour and **Done**.

## Rail

A narrow column on the left, icon above label, in three tiers under Search: the places, the verbs, then **More**, which
folds the rest away.

| Tier | Item | Key | Icon | Opens |
|---|---|---|---|---|
| | Search | ⌘K | `search` | The command bar |
| Places | Brain | 1 | `brain` | The 3D views of the record: Neural, Graph and Galaxy |
| | Threads | 2 | `compass` | Folders, hubs, threads and notes in columns |
| | Questions | 3 | `message-circle-question-mark` | Plain questions about the record, answered with charts (the Workbench's first tab) |
| Verbs | Write | | `pen-line` | A new note |
| | Add | | `plus` | Add files, a note or a source |
| More | Stats | 4 | `hash` | Plain figures about the record |
| | Timeline | 5 | `calendar-range` | Activity over time |
| | Profile | 6 | `user-round` | What the record says about you |
| | Workbench | 7 | `flask-conical` | The table builder and Activity |
| | Views | 8 | `layout-dashboard` | Charts and lists you pick or describe |
| | Assistant | 9 | `list-todo` | Your brief, open loops and tasks |
| | Guide | | `graduation-cap` | How to read the brain |

More starts folded each time the app opens. Folded, it still shows the item that is open, so the rail always says
where you are; the keys reach its items either way. A Review badge sits on Threads when notes wait for review. The
footer reads "Woven from N entries" and links to Stats, and under it the AI's status opens the work drawer.

## Brain

The main view, in three drawings with a **View** switch at the top of each: **Neural** (it opens on this), **Graph**
and **Galaxy**. The switch lasts until the app is reloaded; an agent that sets a layout, and a link to a layout, open
the Graph.

### Neural

The record as a nervous system in glass, in the app's theme: the glass panels and the figure take the theme's colours
and change with it.
Its controls are the Graph's, in the same places: the View switch at the top left, and at the top right the search,
**Fit** (F), which turns the figure to face front and frames it, and **Pause** (P), which holds the motion where it
is, the turning included, and pressed again plays it on, as in the Galaxy view.
It is drawn in 3D. The figure is the nervous system of [Z-Anatomy](https://www.z-anatomy.com), adapted (parts
removed, decimated, the cortex's gyri grouped into lobes, its nerves matched to the view's 30) and loaded as one file
of about 0.75 MB, `models/nervous-system.glb.gz`, when the view first opens; the record itself is the only other thing
loaded. A line says the figure is loading until it is drawn. If that file cannot be had, the view draws the figure it
builds in the page instead, and asks for the file again the next time it opens; `?figure=built` in the address asks for
the built one.

- **Lobes are areas:** the four biggest folders take the frontal, parietal, temporal and occipital lobes and the fifth
  the cerebellum; past five, the fifth lobe holds the rest as Other. Each is labelled.
- **Nerves are hubs:** the 30 biggest concept hubs run out from the spinal cord, the biggest on the long nerves of the
  arms and legs. Before the organiser has made hubs, the nerves are projects, then sources. Groups past 30 are in the
  Graph, and the legend says how many.
- **Points along a nerve are entries,** newest first.
- **Search** ("Light up...") lights the matching entries, their nerves, the lobes of their areas and the cord between
  them. The **inspector** on the right says how many match and where, and lists them with the matched words marked; a
  row opens the entry. Esc or the inspector's close button puts the figure back. Only the newest search counts, here, in
  the Graph and in the Galaxy view, typed or asked for by an agent: an earlier one that answers after it changes
  nothing, and neither does one that was still on its way when the figure was put back.
- **A new entry** lands as a spark at its nerve (at the top of the cord until the organiser files it), with a note to
  open it.
- **Moving.** Drag to turn, scroll to zoom, double-click to face front, click a point to open it; hover names it. The
  Z-Anatomy figure is drawn at true scale, so its brain is small at first: the wheel zooms toward the pointer, and
  **Fit** or a double-click brings the whole body back. Plus and minus zoom from the keyboard, in to the brain and back
  out to the whole figure, or on what the wheel has brought to the middle. Pulses run out from the brain along every
  nerve and fainter ones run back in, entries flash as a pulse passes, waves of light cross the cortex and the lobes
  breathe; all of it is quieter while something is lit. The figure turns slowly until a drag or a zoom; from then the
  camera stays where it was put, looking at the same spot when the window changes size, and only Fit (or a
  double-click) hands it back, the figure turning again a few seconds later.
- **Still when asked.** When the system asks for less motion the figure starts paused and standing still, and Pause
  plays it if asked. It stands still when the browser draws without a graphics card (there Pause can't play it), and
  it pauses while the tab is hidden. When frames come slowly it steps down in turn: no halos and a dimmer glow, then
  fewer pixels; it steps back up once the frames have room again, and a browser that caps the frame rate (Low Power
  Mode, Energy Saver) doesn't count as slow.
- **A lost graphics context** (the card reset, or the browser took the context for another tab) stops the drawing
  and shows a card that offers the Graph.
- **Reduce transparency** (macOS Accessibility, Display) makes every panel solid. A browser without WebGL2 shows a
  card that offers the Graph.
- **Credit.** While the Z-Anatomy figure is drawn, the legend ends with its credit, as its licence (CC BY-SA 4.0)
  asks: "Figure: Z-Anatomy, CC BY-SA 4.0, adapted: parts removed, decimated, regrouped.", each part a link (the
  source, the licence, and the licence file beside the model that says what was changed). On an empty record, and on a
  phone (there up to "adapted"), the credit is the whole legend.

### Graph

A dark canvas holding a 3D point cloud. It opens on the Clusters layout, one flat disc per colour group; the Brain
layout shapes the cloud as a brain with a stem below it.

- **Points.** Each point is an entry, a concept hub or a summary. In Clusters a hub sits in the disc of the group most
  of its entries share. In the Brain layout, notes, hubs and summaries sit in the two lobes, and the stem holds the
  originals (messages and files), wound in time order from the bottom up, so the oldest words sit lowest.
- **Colour** is the group: project, folder, source, speaker or hub, chosen in the legend.
- **Moving.** Drag to rotate, scroll or pinch to zoom, double-click a point to open it. The cloud turns slowly on its
  own until you touch it, except in Clusters, which lies flat. When the window changes size the whole cloud is framed
  again, until you move the camera; Fit hands it back.
- **Hover** shows a small card with the title, date and source.
- **Top right:** a search field that lights up matching points and dims the rest, **Fit** (frames the whole cloud),
  and view settings (point size, line density, labels, slow turning).
- **Legend** along the foot, with a switch for the grouping ("By project", "By folder", "By source", "By speaker").
  Each group shows its count, the list ends in "+N more", and clicking a group isolates it.
- **Layouts:** Clusters (the default), Brain, Activity, and the time layouts Stream, Week clock and Calendar (below).
- **Keyboard.** The canvas takes focus; the arrow keys turn it, plus and minus zoom, F fits. Tab steps through the
  labelled hubs and notes in every layout, and Enter pins a label's card.

### Galaxy

The record as two spiral galaxies falling into each other in deep space, each around a black hole. Its controls are
the Graph's, in the same places: the View switch at the top left, and at the top right the search, **Fit** (F), which
frames the whole scene, and **Pause** (P), which holds the motion where it is and, pressed again, plays it on. It is
drawn in 3D and generated in the page; nothing but the record is loaded.

- **Stars are entries,** one star each, up to the 20,000 the Brain draws. Newer entries shine brighter and sit along
  their arm's crest; older ones are fainter and fill the disk.
- **Two galaxies.** Chats in one and notes (and files) in the other when the smaller side holds at least 8% of the
  record and at least 3 entries; else the record's older half and its newer half, by count, so entries that share a
  date still split evenly. A record of fewer than 6 entries that can't split by kind is one galaxy, turning on its
  own, with no collision. Each galaxy's name floats above its black hole until the two become one. The legend at the
  foot says how the record was split and how many stars each holds.
- **Arms are areas:** a galaxy's five biggest folders each take an arm; past five, the last arm holds the rest as
  Other. Gas glows along the arms.
- **The collision.** The motion is a simulation of gravity: each star falls in the pull of both galaxies, and the two
  black holes pull on each other and drag while their halos overlap. The first close pass comes about 7 seconds in
  and throws out tails and a bridge of stars; the galaxies swing out and back, and the black holes spiral into one,
  30 to 50 seconds in. The merged galaxy settles for 24 seconds, then the scene fades and a new pair falls in at
  another angle: a cycle runs 60 to 84 seconds. The same record gives the same collisions.
- **Search** ("Light up...") lights the matching stars and dims the rest; the **inspector** on the right says how
  many match and where, and lists them with the matched words marked, as in the Neural view. Esc or the inspector's
  close button puts the scene back.
- **Moving.** Drag to turn, scroll to zoom, double-click to fit, click a star to open its entry; hover names it. The
  camera turns slowly and keeps the scene in frame until a drag or a zoom; from then the camera stays where it was
  put, and only Fit (or a double-click) sets it turning and framing again. Held still, it frames the scene again when
  the window changes size. It holds one still frame, from just after the first pass, when the system asks for less
  motion or the browser draws without a graphics card (there Pause can't play it), and it pauses while the tab is
  hidden. The still frame is worked out a slice at a time, so the page never waits on it. When frames come slowly it
  steps down in turn: less gas and no bent light, then fewer pixels; it steps back up once the frames have room again,
  and a browser that caps the frame rate (Low Power Mode, Energy Saver) doesn't count as slow.
- **The record changing** (a note saved, an entry organised, an import) keeps the collision running with its clock
  and the camera, as long as the stars are the same entries in the same galaxies: new titles change nothing, a new
  area or date recolours the star now and moves it from the next collision. An entry added or removed, or one that
  changes galaxy, starts the collision again.
- **A lost graphics context** (the card reset, or the browser took the context for another tab) stops the drawing
  and shows a card that offers the Graph.
- **Space is dark in every theme;** the panels over it take the theme's colours, a little more solid in a light theme
  so their text stays readable. Reduce transparency makes them solid.
- **A screen reader** hears a summary of the scene and an outline of the galaxies and their arms, with the lit counts.
- A browser without WebGL2 shows a card that offers the Graph, and an empty record shows "Nothing woven yet".

## Guide

A side panel titled "Reading your brain", in short plain paragraphs:

- **Hubs:** the large labelled points, one per concept the organiser found.
- **The stem:** in the Brain layout, the originals, oldest at the bottom.
- **Clusters:** points close together share words and links.
- **The index:** what search reads, and how it ranks your own words first.
- **Colour and labels:** what the legend's grouping does, and when labels show.
- **The lines:** a *thread line* joins messages in one conversation; a *cross link* joins two entries in different
  threads that read alike; a *note link* is a `[[link]]` you wrote; a *hub spoke* joins a hub to each entry it holds;
  a *time chain* joins entries in date order; a *label spark* flashes from a label to its points on hover; a *label
  leader* holds a label to its point. Time chains and label sparks are marked Later: not drawn yet.

## Concept hub panel

Opens from the right when you click a hub. The header shows the hub's name, its kind ("Concept hub") and a line saying
this is the organiser's reading of your entries, not your words, with the engine and the run that wrote it. Three
sections follow: **In short**, **What you found** and **Open ends**. Every bullet cites a dated quote of your own
words, and its link opens the entry it came from. Buttons: **Rename**, **Merge into…**, **Not useful** and
**Refresh**.

## Activity layout

The record seen from above as rings: time runs from the centre outward, one ring per year, months as slices. A "How
to read this" box names the four channels: **Place** (when), **Colour** (group), **Size** (how many entries) and
**Lines**. The legend groups points by month, with Untagged and Other notes at the end.

## Time layouts

Three layouts lay the record out by when it was written. On each, a **How to read this** button beside the Layout bar
says what place, height and colour mean there. A concept hub sits at its newest dated entry. The command bar opens
each by name ("stream", "clock", "calendar"), and an agent can switch to them with `set_layout`.

- **Stream:** time runs left to right, oldest on the left, with a column for each month (or each day, in a record
  under three months long). Each colour group is one band, thick where that group wrote a lot; the years are marked
  along the bottom, and the camera holds still, facing the stream.
- **Week clock:** each entry sits at its hour of the day (midnight at the top, running clockwise) and on its day of
  the week (Monday is the innermost ring). The busier an hour, the higher its points rise. The hours and days are
  labelled around the clock.
- **Calendar:** a band for each year, newest in front, with its weeks running left to right. Each day is a column,
  as tall as that day was busy, and month initials mark the weeks.

In a narrow window the layout buttons take smaller text and tighter spacing, and How to read this shows only its
icon, so all six layouts fit a 390-pixel phone; on a narrower one the layouts scroll sideways inside the bar.

## Timeline

Charts of entries per week, split by source or speaker. Drag across a span and the matching points light up in the
brain, which stays visible in a strip above the chart. Presets: last month, last year, all.

## Workbench

**Table builder:** two properties on the axes (time, folder, project, hub, source, speaker, tag), a third as a
filter, and one of six forms: table, heatmap, bars, stacked bars, lines or dots. Clicking a cell lists its entries.
Views can be saved.

**Activity:** each topic's activity over time as a line, with a linear or log scale and a smoothing slider.

## Threads

Three columns: folders and hubs, then threads and notes, then the reader. Sort by date or name; filter by source,
speaker and date. **Inbox** holds entries not yet filed; **Review** holds notes that may be out of date; **Runs**
lists every organising pass.

## Reader

One entry or a whole thread.

- **Layers,** as tabs left to right: Original, Cleaned, Expanded, Digest, Ideas. Only Original is your words; every
  other tab carries a band naming the engine, model and run that wrote it.
- **Neighbours:** the entries just before and after, and the most similar ones.
- **History:** each version with its editor (import, you, or an agent's name) and date. An entry an agent changed
  says "Edited by an agent" at the top.
- **Buttons:** Edit, Not mine (for a thread), Copy link.

## Notes editor

**Edit** opens the note's Markdown file in a plain editor beside a preview. Typing `[[` suggests note names as you
type. Saving writes the file and adds a version. From the command bar, `note …` adds a line to today's daily note and
`new note …` starts a note with that title.

## Review

Notes the organiser thinks have gone stale, each with the newer entries behind that and the reason in one line. For
each one: **Update** (the proposed change shows as a diff first), **Still holds** or **Skip**. Nothing changes
without a click, and the list marks each note Updated or Still holds once you choose.

## Folders, runs and undo

- **Folders** lists folders with counts. Merging two keeps the old name as an alias, and the toast offers **Undo**.
- **Runs** lists every organising pass with its task, engine, model, time and counts. **Undo run** removes all it
  made.
- ⌘Z undoes the last change.

## Profile

What the record says about you: the topics you return to, your projects by time span, the people you mention, and the
first and latest date for each. Every line links to the entries behind it. **Check a claim** takes a sentence, a line
from a CV say, and shows the entries that back it up or argue with it.

## Stats

Entries, threads, notes, hubs and sources; your words and the assistants'; the busiest months; and how far the
organiser has got (the share of entries tagged, filed and summarised).

## Command bar

One field, ⌘K inside the window and ⌥⌘K from the app menu, for search, questions and commands.

- Typing lists matching entries as you go.
- A question ("when did I first mention X?") answers with a view of your own entries and lights them up in the brain.
- Commands: `note …`, `new note …`, `open …`, `go to …`, `organise`, `undo`, `lock`, `theme …`.

## Compact window

A small window for a side of the screen, with tabs **Brain**, **Notes**, **Write**, **Add** and **More** (Review,
Folders, Runs, Undo). It is the same app at a narrower width, so everything in it also works in the full window.

## Settings

Groups, top to bottom:

| Group | Holds |
|---|---|
| AI agents | The agents found on this computer, requests from agents waiting for your answer, **Connect** or **Reconnect** for each agent and each Claude Code account, with **Read** or **Read and write** and whether the token in its config still works, the same from a terminal (`skeinwise connect <agent>`), **Copy a sample question** |
| AI model | **Local model** (the default: its address, the model file, a **Test** button), **Outside model** (address, model, the env var holding the key), or **No AI** |
| Usage cap | A monthly token cap for an outside model. At the cap, runs wait for the next month |
| Backup | A zip of the record, on demand (**Back up now**) |
| Browsers | On a page opened with the token: the browsers remembered for 30 days, with **Forget** for each and **Forget all**, and **Remember this browser for 30 days**. On a page opened on a remembered browser's key: this browser, with **Forget**, and the rest disabled ([what it trades](security.md#opening-the-app-the-token-and-remembered-browsers)) |
| Exclusions | Rules by source, folder or pattern; redaction before any outside model |
| Appearance | Theme and palette |

Proof of date and daily backups aren't in 1.0, and Settings has no switch for either. Both are planned (proof of date
comes with the [ledger](features.md#ledger-and-proof-of-date-planned)). A choice an earlier build stored for them stays
in the config.

## Themes

Six app themes: Dusk (the default), Ink, Slate, Moss, Linen and Paper; the last two are light. Seven palettes for the
points: Ember, Tide, Lichen, Heather, Graphite, Saffron and Mono. The choice is remembered, and every theme keeps text
contrast at WCAG AA or better.

## Lock and updates

**Lock** covers the window with an unlock screen and stops both agent servers until you unlock. Before an agent's
first read, the window asks you to allow it. When a new release is out, a thin banner says "Skeinwise X.Y is out"
with **Update** and **Later**.
