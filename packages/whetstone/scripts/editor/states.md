# The Guild perks and Hunter's Pact editor: its states

Every state the editor (`pnpm --filter whetstone editor`, `page.html`,
`page.js`, `server.ts`) can be in, what moves it from one to the next, and
what each shows. It's the reference for designing changes to the editor:
a change that adds a state, or a way between two, updates this page too.

The editor is one page with three tabs over two files: `blob/perks-chart.h`
(the Guild perks chart) and `blob/pact.c` (the Hunter's Pact's tables). The
fog lab (`/fog-lab`, `fog-lab.html`) is a separate page and isn't covered
here.

## Contents

- [The model](#the-model)
- [The page's lifecycle](#the-pages-lifecycle)
- [The document: clean, dirty, saved](#the-document-clean-dirty-saved)
- [Undo and redo](#undo-and-redo)
- [Tabs](#tabs)
- [Chart tab](#chart-tab)
  - [Islands](#islands)
  - [The tools](#the-tools)
  - [Selection](#selection)
  - [The inspector](#the-inspector)
  - [An island's tools](#an-islands-tools)
  - [A perk's states](#a-perks-states)
  - [Adding and deleting a perk](#adding-and-deleting-a-perk)
  - [The island list](#the-island-list)
  - [The chart's bar and budgets](#the-charts-bar-and-budgets)
  - [The keyboard](#the-keyboard)
- [Economy tab](#economy-tab)
- [Hunter's Pact tab](#hunters-pact-tab)
  - [Odds](#odds)
- [The changes drawer](#the-changes-drawer)
- [Save and Check](#save-and-check)
- [Gaps](#gaps)

## The model

All of the page's state lives in a few variables at the top of `page.js`.
Everything on screen is drawn from them by `render()`.

| Variable                                  | Holds                                                                                                                                            | Lasts                                   |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| `data`                                    | What the server read: the chart and pact models with their read-only parts (sprites, styles, counters, needs), the items, the income, `versions` | until a save or reload                  |
| `orig`                                    | The editable parts as saved on disk                                                                                                              | until a save or reload                  |
| `cur`                                     | The editable parts now                                                                                                                           | in `localStorage` as a draft, each edit |
| `undo`, `redo`                            | Snapshots of `cur` (JSON), at most 200                                                                                                           | the page                                |
| `tab`                                     | `perks`, `economy` or `pact`                                                                                                                     | the page                                |
| `sel`                                     | The chart's selection: keys `p:<perk>`, `i:<island>`, `b:<land>`, `m:<mark>`                                                                     | the page                                |
| `tool`                                    | The chart's tool: `select`, `island`, `land`, `mark`, `route`, `perk`, `shape` (the generator), `scatter` (Decorate)                             | the page                                |
| `gen`, `deco`, `stamp`                    | The generator's settings and the island it reshapes; Decorate's counts; the Mark stamp's sprite                                                  | the page                                |
| `picking`                                 | Picking a perk's "from" on the chart                                                                                                             | until a click or Esc                    |
| `drag`                                    | A pointer gesture on the chart in progress                                                                                                       | until the pointer's up                  |
| `view`                                    | The chart's viewport (x, y, w, h in chart units)                                                                                                 | the page                                |
| `layers`, `opts`                          | What the chart shows; Snap and Gaps                                                                                                              | the page                                |
| `pactSel`                                 | The pact card or row picked                                                                                                                      | the page                                |
| `econIncome`, `econPact`, `econOpen`      | The Economy tab's income choice, Pact island switch, open islands                                                                                | the page                                |
| `sim`                                     | The odds run: settings, running, result, baseline, error                                                                                         | the page                                |
| `drawerOpen`, `saveResult`, `checkResult` | The changes drawer, and the last save's and check's results                                                                                      | the page                                |

`cur` holds `chart` (perks, blobs, marks, perkRegion, regions, areaSurveys;
a piece of land and a mark know whether they're the pact's, a region its enum
name)
and `pact` (penalties, jackpots, tables, tuning). A perk is known by its save
bit (`perk.bit`), not its place: places move when perks come and go, so `orig`
and `cur` are paired by bit (`origOf`), and every index the page keeps (`sel`,
`pactSel`, `econOpen`'s islands) is a place in `cur` now.

## The page's lifecycle

```mermaid
stateDiagram-v2
  [*] --> Loading: open the page
  Loading --> AskRestore: a draft for these file versions, unlike the files
  Loading --> AskReapply: no draft for these versions, but one for older ones
  Loading --> Ready: neither
  AskRestore --> Ready: OK, cur = the draft (undo can go back)
  AskRestore --> Ready: Cancel, cur = the files
  AskReapply --> Ready: OK, the old draft's edits put on top of the files
  AskReapply --> Ready: Cancel
  Ready --> Leaving: close or reload
  Leaving --> [*]: no unsaved changes
  Leaving --> AskLeave: unsaved changes (the browser's prompt)
  AskLeave --> Ready: stay
  AskLeave --> [*]: leave (the draft stays in localStorage)
```

- **Loading:** `GET /api/data`. Nothing draws until it answers.
- **Drafts:** each edit writes `cur` to `localStorage` under the files'
  versions (a hash of each), and the first edit also writes `orig` as the
  draft's base. A draft made on files that have since changed on disk is
  offered again by reapplying it value by value on top of the files now
  (`reapply`): the old base and draft give what you changed, and only that is
  set. A list whose length differs (perks added or deleted) is set whole.
  Old drafts are dropped once offered.

## The document: clean, dirty, saved

The header (the Chartmaker mark, the three tabs as one segmented control, the
status pill, undo, redo and revert grouped, then Check and Save) shows the
status, and Save, Revert and the drawer all follow one comparison:
`cur` against `orig`.

```mermaid
stateDiagram-v2
  [*] --> Clean
  Clean --> Dirty: any edit
  Dirty --> Clean: undo back to the files, or edit back to them
  Dirty --> Clean: Revert (asks first; undo can bring the edits back)
  Dirty --> Saving: Save or Ctrl+S
  Saving --> Clean: written; orig = cur = the files as written
  Saving --> Conflict: 409, the files changed on disk since loading
  Saving --> Dirty: any other error (an alert says why)
  Conflict --> Dirty: the alert closes; edits kept, reload to reapply them
```

| State | Status                     | Save     | Revert   | Drawer summary       |
| ----- | -------------------------- | -------- | -------- | -------------------- |
| Clean | "Saved"                    | disabled | disabled | "No unsaved changes" |
| Dirty | "Unsaved changes" (marked) | enabled  | enabled  | "N unsaved changes"  |

The server writes a file only if its text changes. It refuses the whole save
(500) if the writer refuses the model: a list of perks, islands, land or
marks the code can't follow (see
[Adding and deleting a perk](#adding-and-deleting-a-perk)), a value that
isn't a whole number or a symbol, a table whose shape changed.

## Undo and redo

Every edit goes through `mutate()`, which pushes `cur` onto `undo` and empties
`redo`. Edits to one field within 1.5 s (typing a name, holding an arrow key)
make one step. A drag makes one step when the pointer's up, and none if it
didn't move. Undo and redo don't touch the selection, except that a delete
clears it.

| Control | Enabled when       |
| ------- | ------------------ |
| Undo    | `undo` isn't empty |
| Redo    | `redo` isn't empty |

## Tabs

```mermaid
stateDiagram-v2
  [*] --> Chart
  Chart --> Economy
  Chart --> Pact
  Economy --> Chart: a tab, an island's "show", a perk's link
  Economy --> Pact
  Pact --> Chart
  Pact --> Economy
```

The drawer's links to a perk or island go to the Chart from any tab. The
chart keeps its view, tool and selection while hidden. The keyboard's chart
shortcuts work only on the Chart; Ctrl+S and Ctrl+Z work on every tab.

## Chart tab

Five columns: the tools, the island list, the chart (its bar above, the
budgets below), the inspector.

### Islands

An island is a region (`regions` in `perks-chart.h`): a name, the perk the
in-game island list goes to (its entry), its fog, and its perks
(`perk_region`). Its land and marks aren't listed anywhere: the game gives
each piece of land to its nearest perk's island, and each mark to its nearest
perk's island if that perk is within 120, else to the sea (`fog_assign` in
`blob/perks.c`). The page works them out the same way (`owners()`), so moving
a perk can hand land to another island. An island can be several islets; the
Gaps view boxes each islet.

| Island           | Locked                                                                                         |
| ---------------- | ---------------------------------------------------------------------------------------------- |
| The Guild Hall's | "Root": not deleted or duplicated, never fogged                                                |
| The Pact's       | "Pact": not deleted or duplicated; its land and marks are drawn only with the pact on          |
| Any other        | Deleted only if it holds no uncharted perk, no Survey perk, no perk another island's fog wants |

### The tools

| Tool             | Key | Press on      | Does                                                                                                                                  |
| ---------------- | --- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Select           | V   | a perk        | selects it (Shift/Cmd adds or takes out) and drags the selected perks                                                                 |
|                  |     | land          | clicks select its island; a drag pans, or moves the island if it's selected (perks, land, marks)                                      |
|                  |     | the sea       | drag pans, click clears the selection, Shift-drag box-selects perks                                                                   |
| New island       | I   | anywhere      | drag a box: an island of that land (in pieces of 240 at most), its first perk in the middle, linked from the Guild Hall               |
| Land brush       | B   | land          | selects the piece (Alt: deletes it) and drags the selected pieces; the one piece selected has a corner handle to resize it (4 to 255) |
|                  |     | anywhere else | drag a box: a piece of the selected island, or the island it's drawn on, in its style                                                 |
| Mark stamp       | M   | a mark        | selects it (Alt: deletes it) and drags the selected marks                                                                             |
|                  |     | anywhere else | a click stamps the inspector's chosen sprite (a drag pans)                                                                            |
| Route            | R   | a perk        | drag to another perk: that one now links from this one (not the Guild Hall)                                                           |
| New perk         | P   | anywhere      | a click adds a perk there, on the island there, linked from that island's nearest perk                                                |
| Island generator | G   | anywhere      | a click places the preview (a drag pans); the inspector's sliders shape it; "Add island" or "Replace land"                            |
| Decorate         | D   | an island     | a click picks the island; the inspector's counts preview its marks; "Apply"                                                           |

The seals let the pointer through to the land for New island, Land brush,
Mark stamp and the generator. Space-drag or the middle button pans with any
tool; the wheel zooms round the pointer (120 to 8000 chart units wide). Snap
rounds every drag and drawn box to 4.

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Panning: press the sea (Select), or a drag with a click tool, Space, middle button
  Idle --> BoxSelecting: Shift + press the sea (Select)
  Idle --> Moving: press a perk (Select), a piece (Land), a mark (Mark)
  Idle --> MovingIsland: press the land of the selected island (Select)
  Idle --> Resizing: the handle of the one piece selected (Land)
  Idle --> Drawing: press (New island, Land brush)
  Idle --> Routing: press a perk (Route)
  Idle --> Picking: "Pick" next to From
  Panning --> Idle: up; no move: the tool's click
  BoxSelecting --> Idle: up (the perks inside)
  Moving --> Idle: up (moved: one undo step)
  MovingIsland --> Idle: up (moved: one undo step)
  Resizing --> Idle: up (one undo step)
  Drawing --> Idle: up (big enough: an island or a piece; else the selection clears)
  Routing --> Idle: up over another perk (its From) or anywhere else (nothing)
  Picking --> Idle: click a perk (it becomes From) or Esc
```

A tool's click (from Panning without a move): Select clears the selection or
selects the island under it; Mark stamp stamps; New perk adds; the generator
places its preview; Decorate picks the island.

### Selection

Keys: `p:<perk>`, `i:<island>`, `b:<piece of land>`, `m:<mark>`.

```mermaid
stateDiagram-v2
  [*] --> None
  None --> OnePerk: click a perk, a list row, an issue
  None --> OneIsland: click an island's land or its list row
  None --> OneLand: click a piece (Land brush)
  None --> OneMark: click or stamp a mark (Mark stamp)
  None --> Many: box select, Shift-click
  OnePerk --> Many: Shift-click another
  OneIsland --> OnePerk: click one of its perks
  OnePerk --> OneIsland: its island's link in the inspector
  OneLand --> OneIsland: its island's link in the inspector
  OnePerk --> None: Esc, click the sea, delete it
  OneIsland --> None: Esc, click the sea, delete it
  Many --> None: Esc, click the sea
```

Changing tools drops land from the selection unless the tool is Land brush,
and marks unless it's Mark stamp. Esc with another tool goes back to Select
first. Arrow keys nudge everything selected by 1 (Shift: 10), an island with
its perks, land and marks. The selected island is boxed on the chart, and its
routes highlighted.

### The inspector

What the right column shows follows the tool, then the selection:

| Tool or selection   | Inspector                                                                                                                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Island generator    | Shape (Round, Long, Crescent, Islets, Jagged, Atoll, Chain); Width, Height (80 to 640), Lobes (1 to 9), Rugged (0 to 6); the land style (new islands only); Reroll, the seed and the piece count; "Add island", or "Replace land" when reshaping one   |
| Decorate, no island | "Click an island"                                                                                                                                                                                                                                      |
| Decorate, an island | Trees, Hills, Tufts, Rocks, Huts (0 to 24), "Waves round the coast"; Reroll, how many marks it adds and replaces; "Apply"                                                                                                                              |
| None                | Every issue (errors, then warnings, the first 80), each a link to its perk or island; with Mark stamp, the stamp palette first                                                                                                                         |
| One island          | Its counts and issues; Name; Entry (the perk the list goes to); Land style (mixed: none marked, one picked restyles all its land); Fog; New perk here, Duplicate, Arrange, Reshape, Decorate, Fit land; Delete or its lock                             |
| One perk            | Its kind, island (a link), save bit, Pact/Uncharted, new/changed; issues; name and effect (counted against the longest saved), icon, kind, cost, Secret, From (or Pick), island, what leads from it, x and y; gates; New perk from here, Reset, Delete |
| One piece of land   | Its island (a link), whether it's the pact's; x, y, w, h; style; Delete                                                                                                                                                                                |
| One mark            | x, y, sprite; Delete; with Mark stamp, the palette                                                                                                                                                                                                     |
| Several             | How many of each, links to the perks; Delete for land and marks; with more than one perk, **Scale costs** (rounded to 50)                                                                                                                              |

A gate's fields follow its kind:

| Gate kind            | Fields                            |
| -------------------- | --------------------------------- |
| None                 | none                              |
| Hunter Rank, Village | Amount                            |
| Deposit              | Amount, Item, Label               |
| Milestone            | Amount, Counts (a counter), Label |

An island's fog: Never fogged, Hunter Rank reached, Village key quests, or A
milestone is counted (Amount, Counts, Label), and "Owns perk". The Guild
Hall's island shows "never fogged" instead.

### An island's tools

- **New perk here:** a perk in the island's middle, linked from its entry.
- **Duplicate:** beside it (its width and 80 to the right), a new island
  "<name> copy" with copies of its perks (new save bits, "<name> copy"),
  routes inside it kept, routes in linked as the original's; its land and
  marks; its fog but not its fog's perk. Needs a free island and enough bits.
- **Arrange:** its perks as a tree round its middle: a row for each step from
  where they join it, 56 apart, columns 64 apart, a parent over its children.
- **Reshape:** the generator, shaped, sized and seeded as it's set, on the
  island's middle; "Replace land" swaps its land for the preview, in its style.
- **Decorate:** the Decorate tool on it. Apply takes off its hills, tufts,
  ranges, trees, pines, palms, rocks, huts and nearby waves, and scatters the
  counts on its land (not within 26 of a seal or 14 of each other), and waves
  every 64 to 94 round its box, off any land.
- **Fit land:** its land swapped for a coast drawn round its perks and the
  routes inside it, roughened with the generator's noise.
- **Delete:** asks first; its perks, land and marks go; the retired places
  it held go to the Guild Hall's island; the islands after it move up.

### A perk's states

A perk is in one of each of these at once:

| Axis      | States                                                                                                                 | Shown                                                                 |
| --------- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Saved     | **saved** (as on disk), **changed** (its fields, or its From by save bit, differ), **new** (no saved perk has its bit) | list: "•" changed, "new"; inspector line; drawer line                 |
| Deleted   | A saved perk whose bit is no longer in `cur`                                                                           | drawer only: "Deleted #N name"                                        |
| Issues    | **none**, **warning**, **error** (the worst of its issues)                                                             | ring round its seal; dot in the list; red route; the inspector's list |
| Kind      | Small, Notable, Keystone; the Guild Hall is the root                                                                   | seal size and colour                                                  |
| Group     | **plain**, **Hunter's Pact** (its island), **uncharted** (at sea, unseen in game until found), **retired** (not drawn) | gold octagon; dashed blue octagon; not on the chart or in the list    |
| Secret    | on or off                                                                                                              | blue dot on the seal                                                  |
| Fog       | under fog when Fog is shown and its island has a reveal (never the Guild Hall's)                                       | seal faded                                                            |
| Selected  | yes, or its island is                                                                                                  | box round the seal; its routes highlighted                            |
| Deletable | yes, or blocked with a reason                                                                                          | Delete enabled, or disabled with the reason under it                  |

Issues (`chartIssues`), errors first; each is a perk's or an island's:

| Level   | Issue                                                                                                                           |
| ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| error   | No name; a name another perk has; an effect past 64 characters                                                                  |
| error   | From isn't another perk; its route never reaches the Guild Hall                                                                 |
| error   | A milestone gate without a counter; a deposit gate without an item                                                              |
| error   | An island's entry is in another island; an island with no perks (its land goes to its neighbours) or no name; past 48 islands   |
| error   | A fogged island holds the Guild Hall; its reveal wants a perk in itself; a reveal milestone without a counter; a deposit reveal |
| error   | A Hunter's Pact perk outside the Pact's island, or another perk in it                                                           |
| warning | A name longer than any saved; costs nothing; a milestone gate without a label; a gate of 0                                      |
| warning | At sea: on no land (a Pact perk), or on no land drawn without the pact (the rest); never an uncharted perk                      |
| warning | Its seal overlaps another's                                                                                                     |

Issues never block a save.

### Adding and deleting a perk

```mermaid
stateDiagram-v2
  state "Saved perk" as S
  state "New perk (unsaved)" as N
  state "Deleted (unsaved)" as D
  [*] --> S: in the file
  [*] --> N: New perk tool, A, New perk from here, New perk here, a new or duplicated island
  N --> S: Save (PERK_BITS moves past its bit)
  N --> [*]: Delete (its bit was never saved: free again)
  S --> D: Delete, or its island deleted
  D --> S: Undo or Revert
  D --> [*]: Save (its bit is never used again)
```

- **Adding** puts the perk last: "New perk" (or "New perk 2"…), kind Small,
  its parent's icon and number of gates (all None), a cost of 500 from the
  Guild Hall or the parent's otherwise, and the next save bit (`PERK_BITS`,
  or past the highest new one). A (or "New perk from here") puts it 40 right
  and 40 down of the selected perk (or the Guild Hall), in its island. With
  no bits left (`RF_PERKS_MORE`), an alert says so and nothing's added.
- **Deleting** relinks what linked from it to its own From; if it was an
  island's entry, that moves to its From (if in the island), else a perk
  that linked from it, else the island's first. Every place past it moves
  down one: From, entries, fog perks, `areaSurveys`.
- **Blocked**, with the reason shown: the Guild Hall; a Hunter's Pact,
  uncharted or retired perk (their code knows them by place); a Survey perk
  the area Charts count; a perk an island's fog wants owned; the last perk of
  an island (delete the island instead).

The writer checks the list again on Save and refuses one the code can't
follow: the Guild Hall not first, a perk without a bit, a bit two perks
share, a bit deleted in an earlier save, no room for a bit, the Pact's,
uncharted or retired perks not all there together in order, `perkRegion` the
wrong length, or a chart without `perk_bit`. For islands, land and marks it
refuses: the Guild Hall's island not first (`R_HOME`), more than 48 islands
(`REGIONS_MAX`, the island list's rows), two islands with one enum name, a
perk in an island that isn't there, an entry or fog perk that isn't a perk;
land off the chart (past a 16-bit coordinate), not 1 to 255 across, or of a
style that isn't one; a mark off the chart or of a sprite that isn't one.
Tables whose counts change are written anew: land and marks with the pact's
last (`PACT_BLOBS_FIRST`, `PACT_MARKS_FIRST`), islands with their enum (a new
one's name made from its own, `R_HUNTERS_REST`).

### The island list

Each island: a swatch of its style, its name, an issue dot, its perk count.
The selected island (or the selected perk's, piece's or mark's island) is
open, listing its perks: a kind mark, the name, an issue dot, "•" changed or
"new". "+ Island" opens the generator. Filters combine, and while one is on
every island with a match is open, with only its matches:

| Filter  | Keeps                                                                   |
| ------- | ----------------------------------------------------------------------- |
| Search  | perks whose `#place name effect island` holds the text; islands by name |
| Issues  | perks with a warning or error                                           |
| Changed | changed or new perks                                                    |

Clicking an island fits the chart to it; clicking a perk centres on it.

### The chart's bar and budgets

| Bar   | Default | Shows                                                                                                       |
| ----- | ------- | ----------------------------------------------------------------------------------------------------------- |
| Names | on      | each perk's name                                                                                            |
| Costs | off     | each perk's cost and gates                                                                                  |
| Fog   | off     | the fog over islands that start hidden; their seals fade                                                    |
| Snap  | on      | drags and drawn boxes in steps of 4                                                                         |
| Gaps  | off     | a box 20 round each islet, red where another island's comes into it; the generator's preview always has one |
| Fit   |         | fits every perk (F)                                                                                         |

The budgets: save bits used of `RF_PERKS_MORE`'s room, islands of 12, perks,
pieces of land and marks (each with its change from the files). Whether the
chart fits the blob's room is Check's to say.

### The keyboard

On the Chart tab, while no text field has the focus (a checkbox or slider
doesn't count):

| Key                    | Does                                                                 |
| ---------------------- | -------------------------------------------------------------------- |
| V, I, B, M, R, P, G, D | The tools (G opens the generator for a new island)                   |
| F                      | Fits the chart                                                       |
| Space (held)           | Drags pan                                                            |
| Esc                    | Stops picking; back to Select; then clears the selection             |
| Arrows (Shift: ×10)    | Nudges the selection (an island whole)                               |
| Delete, Backspace      | Deletes the one perk, the land and marks, or the one island selected |
| A                      | Adds a perk from the one perk selected, or the Guild Hall            |

Anywhere: Ctrl/Cmd+S saves; Ctrl/Cmd+Z undoes and Shift with it redoes (not
while typing in a field).

## Economy tab

Read-only but for costs. Its own state:

| State          | Values                                                                  | Changes                                                |
| -------------- | ----------------------------------------------------------------------- | ------------------------------------------------------ |
| Income         | a hub and rank's average, or one hub, rank and star level (data/quests) | the Income select                                      |
| Pact island    | counted or left out                                                     | the checkbox                                           |
| Each island    | closed, or open with its perks and a Scale row                          | its row's toggle                                       |
| Progress chart | "Now" alone, or "Now" and "Saved" when the order bought differs         | follows the edits; hovering shows the perks at a point |

It shows tiles (the whole tree, without the Pact island, the Pact island:
GP, quests, and the difference from saved), islands by cost, and a perk's
cost per quest. Editing a cost or scaling an island is an edit like any other
(undo, Dirty). "Show" on an island selects its perks and fits the chart to
them on the Chart. Tab and Enter move between cost fields.

## Hunter's Pact tab

| State         | Values                                                                 | Changes                                                           |
| ------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `pactSel`     | none, or one penalty                                                   | clicking its card (scrolls the table to it)                       |
| A lane        | normal, or "over" while a card's dragged on it                         | dragging a card                                                   |
| A matrix cell | can meet, same group, bars(), never the same quest, jackpot leaves out | the penalties' groups and needs; click a jackpot's cell to toggle |
| A penalty row | saved or changed (•), with its issues                                  | its fields                                                        |

Penalties can't be added, deleted or reordered: a penalty's place is its
enum value. Dropping a card on "new group" gives it the lowest group no
penalty uses. Issues (`pactIssues`): no name (not Break), a name past two
lines of the card, a group outside 0 to 31, a weight outside 1 to 3; they
don't block a save.

### Odds

```mermaid
stateDiagram-v2
  [*] --> NoRun
  NoRun --> Running: Run
  Running --> Result: the run's figures
  Running --> Error: the compile or run failed (shown in full)
  Result --> Stale: the pacts, the perks owned or the quest count change
  Stale --> Running: Run
  Result --> Running: Run
  Error --> Running: Run
  Stale --> Result: put back as they were
```

- **Running** disables Run ("Running…"). The server keeps the last 50 runs by
  source and settings, so a repeat answers at once.
- **Stale** keeps the figures and says what changed since.
- **Baseline:** "Pin as baseline" keeps the result; later runs show each
  share's difference from it until "Clear baseline". Independent of the above.
- Settings: quests per scenario (250, 1000, 3000) and the Pact perks owned.

## The changes drawer

```mermaid
stateDiagram-v2
  [*] --> Closed
  Closed --> Open: "Changes", or a Save or a Check
  Open --> Closed: "Changes"
```

Open, it shows, in order, whichever apply:

1. **Unsaved:** a line per perk changed, new or deleted, per island new,
   renamed or deleted, how many pieces of land and marks came or went, pact,
   jackpot, table and tuning changes; a perk's or island's line goes to it.
2. **Change note drafts** for `changes/<name>.md`, from the edits.
3. **Saved:** what was written; where a deleted perk's name, and a renamed
   one's old name, still turns up (code, tests, docs).
4. **Check:** running, passed or failed, with its output.

## Save and Check

```mermaid
stateDiagram-v2
  state "Check: never run" as C0
  state "Check: running" as CR
  state "Check: passed" as CP
  state "Check: failed" as CF
  [*] --> C0
  C0 --> CR: Check
  CP --> CR: Check
  CF --> CR: Check
  CR --> CP: build and tests pass
  CR --> CF: build or tests fail, or the request fails
```

Check rebuilds the blob objects and runs the perk and pact tests on the
files on disk, so unsaved edits aren't in it. It's disabled while running.
A save's and a check's results stay in the drawer until the next of each.

## Gaps

What the states above allow that a design may want to change:

- Check can run while the document is Dirty, and tests the saved files, not
  what's on screen.
- Issues, errors included, never block a save.
- An island's land is its nearest perk's: moving a perk, or drawing land
  nearer another island's perks, hands land over without a word (Gaps shows
  where islands come close).
- Islands can't be reordered; a new one goes last in the island list.
- Decorate replaces an island's decoration whole; there's no erasing marks
  by brush.
- New perks go last, after the uncharted perks; the list has no order of its
  own (the chart is the layout).
- A delete clears the selection; undoing it doesn't bring the selection back.
- The restore, reapply, revert and leave prompts are the browser's own
  dialogs; a failed save is an alert.
- The Pact and Economy tabs have no shortcuts of their own.
