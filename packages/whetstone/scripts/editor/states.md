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
- [Guild perks tab](#guild-perks-tab)
  - [The chart's pointer](#the-charts-pointer)
  - [Selection](#selection)
  - [The inspector](#the-inspector)
  - [A perk's states](#a-perks-states)
  - [Adding and deleting a perk](#adding-and-deleting-a-perk)
  - [The list](#the-list)
  - [Layers and edit locks](#layers-and-edit-locks)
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
| `sel`                                     | The chart's selection: keys `p:<perk>`, `b:<land>`, `m:<mark>`                                                                                   | the page                                |
| `picking`                                 | Picking a perk's "from" on the chart                                                                                                             | until a click or Esc                    |
| `drag`                                    | A pointer gesture on the chart in progress                                                                                                       | until the pointer's up                  |
| `view`                                    | The chart's viewport (x, y, w, h in chart units)                                                                                                 | the page                                |
| `layers`, `unlocked`                      | What the chart shows, and what it lets you drag                                                                                                  | the page                                |
| `pactSel`                                 | The pact card or row picked                                                                                                                      | the page                                |
| `econIncome`, `econPact`, `econOpen`      | The Economy tab's income choice, Pact island switch, open islands                                                                                | the page                                |
| `sim`                                     | The odds run: settings, running, result, baseline, error                                                                                         | the page                                |
| `drawerOpen`, `saveResult`, `checkResult` | The changes drawer, and the last save's and check's results                                                                                      | the page                                |

`cur` holds `chart` (perks, blobs, marks, perkRegion, regions, areaSurveys)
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

The header's status, Save, Revert and the drawer all follow one comparison:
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
(500) if the writer refuses the model: a list of perks the code can't follow
(see [Adding and deleting a perk](#adding-and-deleting-a-perk)), a value that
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
  [*] --> Perks
  Perks --> Economy
  Perks --> Pact
  Economy --> Perks: a tab, an island's "show", a perk's link
  Economy --> Pact
  Pact --> Perks
  Pact --> Economy
```

The drawer's links to a perk go to Guild perks from any tab. The chart keeps
its view and selection while hidden. The keyboard's chart shortcuts work only
on Guild perks; Ctrl+S and Ctrl+Z work on every tab.

## Guild perks tab

Three columns: the list, the chart, the inspector.

### The chart's pointer

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Panning: press on the sea
  Idle --> BoxSelecting: Shift + press on the sea
  Idle --> Moving: press on a perk, or land or a mark while unlocked
  Idle --> Resizing: press the corner handle of the one land piece selected
  Idle --> Picking: "Pick" next to From
  Panning --> Idle: up (no move: the selection clears)
  BoxSelecting --> Idle: up (the selection is what's inside)
  Moving --> Idle: up (moved: one undo step)
  Resizing --> Idle: up (resized: one undo step)
  Picking --> Idle: click a perk (it becomes From) or Esc
  Idle --> Idle: wheel zooms round the pointer
```

- **Moving** drags everything selected. Pressing an item outside the
  selection selects only it first; with Shift or Cmd it adds it, or takes it
  out.
- **Box selecting** takes perks, and land and marks only while their edit
  lock is open.
- **Resizing** keeps the piece centred, 4 to 255 each way.
- **Picking** shows the banner "Click the perk this one links from"; the
  cursor changes; clicking anything but a perk does nothing. Picking the perk
  itself cancels.
- The view zooms from 120 to 8000 chart units wide; **Fit** fits every perk.

### Selection

```mermaid
stateDiagram-v2
  [*] --> None
  None --> OnePerk: click a perk or a list row
  None --> OneLand: click land (Land unlocked)
  None --> OneMark: click a mark (Marks unlocked)
  None --> Many: box select, Shift-click
  OnePerk --> Many: Shift-click another
  Many --> OnePerk: Shift-click until one perk is left
  OnePerk --> None: Esc, click the sea, delete it
  Many --> None: Esc, click the sea
  OneLand --> None: lock Land
  OneMark --> None: lock Marks
```

Locking Land or Marks drops them from the selection. Arrow keys nudge
everything selected by 1 (Shift: 10).

### The inspector

What the right column shows follows the selection:

| Selection         | Inspector                                                                                                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| None              | The chart's counts; every issue (errors, then warnings, the first 80), each a link to its perk; **Fog of war**: each region's reveal (None, Hunter Rank, Village key quests, Milestone) and the perk it wants owned |
| One perk          | The perk: name and effect (counted against the longest saved), icon, kind, cost (and what it was), Secret; route: From (or "Pick"), region, what leads from it, x and y; its gates; Reset; Add or delete            |
| One piece of land | x, y, w, h and its style; whether it's the Pact island's                                                                                                                                                            |
| One mark          | x, y and its sprite                                                                                                                                                                                                 |
| Several           | How many of each, links to the perks; with more than one perk, **Scale costs** by a factor (rounded to 50)                                                                                                          |

A gate's fields follow its kind:

| Gate kind            | Fields                            |
| -------------------- | --------------------------------- |
| None                 | none                              |
| Hunter Rank, Village | Amount                            |
| Deposit              | Amount, Item, Label               |
| Milestone            | Amount, Counts (a counter), Label |

### A perk's states

A perk is in one of each of these at once:

| Axis      | States                                                                                                                 | Shown                                                                 |
| --------- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Saved     | **saved** (as on disk), **changed** (its fields, or its From by save bit, differ), **new** (no saved perk has its bit) | list: "•" changed, "new"; inspector badge; drawer line                |
| Deleted   | A saved perk whose bit is no longer in `cur`                                                                           | drawer only: "Deleted #N name"                                        |
| Issues    | **none**, **warning**, **error** (the worst of its issues)                                                             | ring round its seal; dot in the list; red route; the inspector's list |
| Kind      | Small, Notable, Keystone; the Guild Hall is the root                                                                   | seal size and colour                                                  |
| Group     | **plain**, **Hunter's Pact** (its island), **uncharted** (at sea, unseen in game until found)                          | gold octagon; dashed blue octagon; inspector badges                   |
| Secret    | on or off                                                                                                              | blue dot on the seal                                                  |
| Fog       | under fog when Fog is shown and its region has a reveal (never the Guild Hall's)                                       | seal faded                                                            |
| Selected  | yes or no                                                                                                              | box round the seal; its routes in and out highlighted                 |
| Deletable | yes, or blocked with a reason                                                                                          | Delete perk enabled, or disabled with the reason under it             |

Issues (`chartIssues`), errors first:

| Level   | Issue                                                                                                                           |
| ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| error   | No name; a name another perk has; an effect past 64 characters                                                                  |
| error   | From isn't another perk; its route never reaches the Guild Hall                                                                 |
| error   | A milestone gate without a counter; a deposit gate without an item                                                              |
| error   | A region's island-list entry is in another region                                                                               |
| error   | A fogged region holds the Guild Hall; its reveal wants a perk in itself; a reveal milestone without a counter; a deposit reveal |
| error   | A Hunter's Pact perk outside the Pact's region, or another perk in it                                                           |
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
  [*] --> N: New perk, A, or "Add a perk from here"
  N --> S: Save (PERK_BITS moves past its bit)
  N --> [*]: Delete (its bit was never saved: free again)
  S --> D: Delete
  D --> S: Undo or Revert
  D --> [*]: Save (its bit is never used again)
```

- **Adding** puts the perk last, linked from the selected perk (or the Guild
  Hall), 40 right and 40 down of it, in its region, with its icon, its number
  of gates (all None), a cost of 500 from the Guild Hall or the parent's
  otherwise, kind Small, "New perk" (or "New perk 2"…), and the next save bit
  (`PERK_BITS`, or past the highest new one). It's selected and centred. With
  no bits left (`RF_PERKS_MORE`), an alert says so and nothing's added.
- **Deleting** relinks what linked from it to its own From; if it was a
  region's island-list entry, that moves to its From (if in the region), else
  a perk that linked from it, else the region's first. Every place past it
  moves down one: From, regions, `areaSurveys`.
- **Blocked**, with the reason shown: the Guild Hall; a Hunter's Pact perk or
  an uncharted perk (their code knows them by place); a Survey perk the area
  Charts count; a perk a region's fog wants owned (change the fog first); the
  last perk of a region.

The writer checks the list again on Save and refuses one the code can't
follow: the Guild Hall not first, a perk without a bit, a bit two perks
share, a bit deleted in an earlier save, no room for a bit, the Pact's or
uncharted perks not all there together in order, `perkRegion` the wrong
length, or a chart without `perk_bit`.

### The list

Each row: its place, a kind mark, the name, and an issue dot. Filters combine:

| Filter      | Keeps                                    |
| ----------- | ---------------------------------------- |
| Search      | `#place name effect` containing the text |
| With issues | perks with a warning or error            |
| Changed     | changed or new perks                     |

The selected perk's row is marked. Clicking a row selects the perk and
centres the chart on it.

### Layers and edit locks

| Show (layers) | Default | Draws                                                    |
| ------------- | ------- | -------------------------------------------------------- |
| Land          | on      | the islands                                              |
| Marks         | on      | hills, trees, huts, waves                                |
| Routes        | on      | each perk's route from its From (faint between regions)  |
| Names         | on      | each perk's name                                         |
| Costs         | off     | each perk's cost and gates                               |
| Fog           | off     | the fog over regions that start hidden; their seals fade |

| Edit (locks) | Default | Unlocked                                                                     |
| ------------ | ------- | ---------------------------------------------------------------------------- |
| Land         | locked  | land can be clicked, box selected, dragged, and resized (one piece selected) |
| Marks        | locked  | marks can be clicked, box selected and dragged                               |

### The keyboard

On Guild perks, while no field has the focus:

| Key                 | Does                                                      |
| ------------------- | --------------------------------------------------------- |
| Esc                 | Stops picking and clears the selection                    |
| Arrows (Shift: ×10) | Nudges the selection                                      |
| Delete, Backspace   | Deletes the one perk selected (if it can be)              |
| A                   | Adds a perk from the one perk selected, or the Guild Hall |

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
them on Guild perks. Tab and Enter move between cost fields.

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

1. **Unsaved:** a line per perk changed, new or deleted, land and marks
   changed, pact, jackpot, table and tuning changes; a perk's line goes to it.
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
- A region's island-list entry can't be chosen; only a delete moves it.
- New perks go last, after the uncharted perks; the list has no order of its
  own (the chart is the layout).
- A delete clears the selection; undoing it doesn't bring the selection back.
- The restore, reapply, revert and leave prompts are the browser's own
  dialogs; a failed save is an alert.
- The Pact and Economy tabs have no shortcuts of their own.
