# Whetstone

The mods, the disc code and the code loader that randomfu builds on.
`docs/` documents every option and what it found in the game files, a page
per area; the table in `README.md` ("Options") links each option to its
section. Read the section for the option you're changing.
`docs/code-loader.md` has the loader's design.

A new option gets a row in that table, linked to a section of its own on the
page for its area in `docs/`, not in `README.md`. If no page fits, or the
page would pass about 600 lines, start a new one and add it to the README's
list of pages. Link to sections on other pages
(`[Monster health](hud.md#monster-health)`).
Testing-only `ModsOptions` (`pactTest`, `extraHunter` and the like) aren't in
`src/settings.ts` and get no row: a section on their page and a mention in
the README's list of pages.

## Adding a mod

Three shapes; copy the smallest example of yours. The build finds each
`blob/*.c` by itself (`blob/blobs.mjs`); the rest are hand lists, as their
order matters. `test/blob-files.test.ts` checks that every `rf_<name>_init`
has its line in `blob/inits.h`, and every object is committed and imported.
Patches find the game's code by masked
signatures (`findUnique`, `maskWord`/`maskImmediates`, `src/patches/mips.ts`)
and return what they found or a `string` saying why not, which `applyMods`
reports as "<title>: not applied (why)" (`notApplied`, `src/report.ts`).

**Every shape**, first and last:

1. The option: its entry in `OPTIONS` (`src/settings.ts`), which its key's
   type in `WhetstoneSettings` comes from. A new `section` also needs a
   step and an icon in `apps/whetstone/steps.ts` (its `steps.test.ts`
   checks).
2. … the shape's own steps, below …
3. Its README row and docs section (above), its change note ("Releases"),
   and a test (`test/<name>.test.ts`, "Writing a test").

**(a) A blob feature on the START menu hook** (hook 8; `improvePips`:
`src/patches/improve-pips.ts`, `blob/improve-pips.c`):

1. `blob/<name>.c` with `void rf_<name>_init(u32 reason, u8 *save)`, which
   registers with `rf_on(RF_HOOK_MENU, …)` and, if it can be switched in
   game, `rf_add_setting` (declared weak, as `blob/helmet.c` does). One that
   needs the FPU says so in a line before its first `#include`
   (`/* @fpu: why */`), and one that's only screens and windows, nothing each
   frame of a hunt, that it's built small (`/* @small: why */`).
2. `blob/inits.h`: `INIT(<name>)`, which declares the init and has `rf_init`
   call it. The order is load-bearing (a callback registered first sees the
   game's call first) and is explained only by the comments there: put yours
   after whatever must hook a shared call before it.
3. `pnpm --filter whetstone blob`, which writes `src/blob/<name>-object.ts`
   (`<NAME>_OBJECTS`). Commit it, and `runtime-object.ts` with it.
4. The patch file exports a `LoaderFeature` (`title`, `on`, `inGame` if the
   window switches it, `replacedBy`, `prepare` returning a `LoaderPart` with
   `objects`, `externs`, `calls` and `report`).
5. `src/mods.ts`: import it, add it to a group of `MENU_FEATURES` (link and
   report order), and give it a place in `CALL_ORDER` (the order of hook 8's
   calls, a different list: a call's number, which a `site` extern gets, is
   its place there). A feature with calls and no place throws;
   `test/call-sites.test.ts` checks every menu feature has one.
6. A field it keeps across saves goes at the end of `struct rf_save_data`
   (`blob/rf.h`).

**(b) A standalone blob feature** (no START menu needed; `lightSensitivity`:
`src/patches/light-sensitivity.ts`, `blob/light-sensitivity.c`, an entry
hook): as (a), but on whichever hook it needs, in `STANDALONE_FEATURES`
(it goes in without the START menu entry, and the window switches it), or
in `FIXED_FEATURES` if the window doesn't switch it (it goes in only when
it's on: `khezuScent`, `src/patches/scent.ts`), and with no place in
`CALL_ORDER` unless it takes hook 8 calls too (`photoMode`). A new entry hook takes the next free
`HOOK` number (`src/patches/game-hooks.ts`) and `RF_HOOK_*` define
(`blob/rf.h`), and the blob defines `rf_hook<N>` (`docs/code-loader.md`,
"Game hooks").

**(c) A static data patch, no blob** (`pouch.rareSound`:
`src/patches/rare-sound.ts`): a function from `(game, edits)` to a `Report`,
called from a `StaticMod` entry (`on` from the settings, `apply`) in one of
`src/mods.ts`' lists: `DATA_MODS`, the data patches at the end, for most;
`EARLY_MODS` for one the blob's features must see; `DISC_MODS` for one
every disc gets. Order matters only where patches read what another wrote
(the comments there say so).

## Shared blob code

Look here before writing it again in a feature:

- `blob/game.h`: offsets of the game's structs, IDs and table sizes. One that a
  second feature needs moves here; one feature's own stay in its file.
  `test/shared-offsets.test.ts` fails on one defined in two files, as far as it
  can tell by the names: start an offset's name with its struct (`UNIT_`,
  `HUNTER_`, `MONSTER_`, `QUEST_` ...).
- `blob/rf-util.h`: text, sounds, buttons by disc, and `rf_rect` with
  `rf_draw_window`. `rf.h` has `RF_BUTTON_*`.
- `blob/who.h`: who a hunter on screen is: a unit slot's unit, a unit's
  MAC on the network, a quest name plate's hunter. Its patch spreads
  `findWho(game).externs` (`src/patches/hunter-marks.ts`) into its externs; for `rf_who_unit` alone,
  `rf_who_units: findUnits(game)` (`src/patches/extra-hunter.ts`) will do.
- `blob/net.h`: whether the game is online, and the online features' one PDP
  socket (`blob/net-share.c`): a feature sends on `rf_net_sock`, walks the
  frame's packets with `rf_net_next`, and tells its own by their first word;
  `rf_net_ready` says when the socket is new. Its patch spreads
  `netExterns(findGhostNet(game))` into its externs and `netShareObjects()`
  into its objects. In the village it's the ghosts' socket, whose packets reach a
  feature only if `village-ghosts.c` hands them on (`rf_net_put`). Don't open a socket of a feature's own: each opening
  stalls PPSSPP's relay mode for a round trip.
- `blob/chase.h`: a monster sent after the hunter into another area: whether it
  can get there, the way, and making its AI set off (`docs/monster-chase.md`).
  Its patch spreads `findChase(…).externs` (`src/patches/chase.ts`).
- `blob/captured.h`: whether a monster has been captured. Its patch spreads
  `findCaptureExterns(…)` (`src/patches/monster-hp.ts`) into its externs.
- `blob/pad-lock.h`: the buttons held from the game while a window is open.

## Limits

Each is fixed; past most of them something is dropped without a word, but
past the blob's room, the town bank's or the cave no disc is made. The tests count the calls
in `blob/*.c` against the define.

| Budget                             | Defined                                                            | Past it                                                                 | Shown by                                                                |
| ---------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Callbacks per `rf_on` hook         | `PER_HOOK` (hook 8 `PER_MENU`), `blob/runtime.c`                   | the callback is dropped                                                 | `test/blob-link.test.ts`                                                |
| In-game settings                   | `MAX_SETTINGS`, `blob/menu.c`                                      | `rf_add_setting` drops it                                               | `test/blob-link.test.ts`                                                |
| Added START menu entries           | `MAX_ENTRIES` a menu, `blob/menu.c`                                | `rf_add_entry` drops it                                                 | `test/blob-link.test.ts`                                                |
| Chasers (op `06`/`3F` askers)      | `CHASERS`, `blob/chase.c`                                          | `rf_add_chaser` drops it                                                | `test/blob-link.test.ts`                                                |
| Monster boosters                   | `BOOSTERS`, `blob/monsters.c`                                      | `rf_add_booster` drops it                                               | `test/blob-link.test.ts` (randomfu's blob too)                          |
| Hook numbers in the blob header    | `MAX_HOOKS`, `src/blob/link.ts`, against `HOOK` in `game-hooks.ts` | `rf_hook<N>` past it isn't in the header, so `linkBlob` throws          | `test/hooks-header.test.ts`                                             |
| Blob size                          | `BLOB_ROOM`, `src/patches/code-loader.ts`                          | no disc: `LoaderRoomError`                                              | `test/blob-room.test.ts` (an estimate); `pnpm check:discs --fit`        |
| Town features' callbacks a hook    | `PER_TOWN`, `blob/runtime.c`                                       | the callback is dropped                                                 | `test/town-bank.test.ts`                                                |
| Town bank (`.town…`, town tables)  | its room, `townRoom`, `src/patches/town-bank.ts`                   | no disc: `LoaderRoomError`                                              | `test/blob-room.test.ts` (an estimate); `pnpm check:discs --fit`        |
| Loader code in the Guild Card cave | `freeCaveWords`, `src/patches/guild-card-space.ts` (and its rooms) | no disc: `LoaderRoomError`                                              | `pnpm check:discs --fit`; `docs/code-loader.md`, "If the cave runs out" |
| Save data                          | `RF_SAVE_DATA_BYTES`, `blob/rf.h`                                  | the blob doesn't compile (`_Static_assert`); add fields at the end only | `pnpm --filter whetstone blob`                                          |

A feature that does nothing outside the town goes in the town bank whole, not in
the blob's room: list its object in `TOWN_OBJECTS` (`src/patches/town-bank.ts`),
whose comment says what it must hold to; `docs/code-loader.md`, "Features whole in
the bank".

A big table that's shown a page at a time stays on the disc (`LoaderPart.disc`,
`src/patches/disc-page.ts`): `docs/code-loader.md`, "Tables read from the disc".

## Finding the code for an option

An option `area.someName` is usually `src/patches/some-name.ts`,
`blob/some-name.c` (object `src/blob/some-name-object.ts`),
`test/some-name.test.ts`, and the docs section its README row links to.
Otherwise grep `src/mods.ts` for `settings["area.someName"]` and the
patches for `"area.someName"`. The ones named otherwise:

| Option                                                            | Patch (`src/patches/`)                                  | Blob (`blob/`)                                                              |
| ----------------------------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------- |
| `monsterAi.aggression`                                            | `monster-ai.ts`, `aggression.ts`, `calm-smalls.ts`      | `aggression.c`, `monsters.c`, `calm-smalls.c`                               |
| `monsterAi.reach`                                                 | `monster-ai.ts`, `monster-reach.ts`, `calm-smalls.ts`   | `calm-smalls.c`                                                             |
| `elites.enabled`, `elites.chance`                                 | `elite.ts`, `chase.ts`, `dire.ts`                       | `elite.c`, `elite-share.c`, `chase.c`, `monsters.c`; scars `dire.c`         |
| `pact.enabled`                                                    | `pact.ts`, `pact-pool.ts`, `pact-tables.ts`, `chase.ts` | `pact.c`, which `#include`s every `pact-*.c` (one `pact` object), `chase.c` |
| `guild.perks`                                                     | `perks.ts`, `perks-*.ts`                                | `perks.c`, which `#include`s every `perks-*.c` (one `perks` object)         |
| `poogie.enabled`                                                  | `poogie-luck.ts`                                        | `poogie.c`                                                                  |
| `poogie.follow`                                                   | `poogie-follow.ts`                                      | `poogie-follow.c`                                                           |
| `quests.keyLabel`                                                 | `key-quests.ts`                                         | `key-quests.c`                                                              |
| `camera.fov`, `.distance`, `.tilt`                                | `camera.ts`                                             | `camera.c`                                                                  |
| `camera.aspect`, `camera.hudEdges`, `hud.size`, `hud.minimapSize` | `ratio.ts` (with `camera.ts`)                           | `ratio.c`                                                                   |
| `hud.show`, `hud.itemBarPlace`                                    | `ratio.ts`                                              | `hud-show.c`, `ratio.c`                                                     |
| `camera.target`                                                   | `target-camera.ts`                                      | `target-camera.c`                                                           |
| `camera.photoMode`                                                | `photo.ts`                                              | `photo.c`                                                                   |
| `hud.damageNumbers`                                               | `damage.ts`                                             | `damage.c`                                                                  |
| `hud.attackHitboxes`                                              | `hitboxes.ts`                                           | `hitboxes.c`                                                                |
| `hunter.leftHanded`, `hud.silhouette`                             | `silhouette.ts`                                         | `silhouette.c`                                                              |
| `hunter.gestures`                                                 | `new-gestures.ts`                                       | `new-gestures.c`                                                            |
| `hunter.hideHelmet`                                               | `helmet.ts`                                             | `helmet.c`                                                                  |
| `weapons.paintPrimer`                                             | `primer.ts`                                             | `primer.c`; its splat `wounds.c`                                            |
| `house.look`                                                      | `face-gender.ts`                                        | `face-gender.c`                                                             |
| `house.bedCycle`                                                  | `stay-in-bed.ts`                                        | `stay-in-bed.c`                                                             |
| `house.onQuest`                                                   | `house-quest.ts`, `contract-fee.ts`                     | `contract-fee.c`                                                            |
| `village.saveAnywhere`                                            | `save-anywhere.ts`, `contract-fee.ts`, `menu-pages.ts`  | `save-anywhere.c`, `contract-fee.c`                                         |
| `house.chefBubbles`                                               | `chef-bubble.ts`                                        | `chef-bubble.c`                                                             |
| `house.chefDuel`                                                  | `chef-duel.ts`                                          | `chef-duel.c`                                                               |
| `house.renameComrades`                                            | `felyne-rename.ts`                                      | `felyne-rename.c`                                                           |
| `village.peddlerStraps`                                           | `peddler-pack.ts`                                       | `peddler-pack.c`                                                            |
| `smithy.weaponNames`                                              | `weapon-history.ts`, `weapon-boon.ts`                   | `weapon-history.c`, `weapon-rite.c`, `weapon-boon.c` (one object)           |
| `pouch.bulkCombine`                                               | `combine.ts`                                            | `combine.c`                                                                 |
| `pouch.easyGathering`                                             | `gather.ts`                                             | `gather.c`                                                                  |
| `farm.harvestAll`                                                 | `harvest.ts`                                            | `harvest.c`                                                                 |
| `online.play`                                                     | `online.ts`, `village-ghosts.ts`, `hall-marks.ts`       | `village-ghosts.c`, `hall-marks.c`                                          |
| `rewards.skipEmptyComrade`                                        | `empty-comrade.ts`                                      | `empty-comrade.c`                                                           |
| `monsterAi.blueCrabBlood`                                         | `crab-blood.ts` (and `wounds.ts`)                       | `wounds.c`                                                                  |
| `boot.skip`                                                       | `boot.ts`                                               | none                                                                        |

## Writing a test

Helpers in `test/`:

- `fixtures.ts`: a tiny synthetic disc (ISO, PARAM.SFO, EBOOT, encrypted
  DATA.BIN with quests and overlays), for patches and `runWhetstone`.
- `mips-cpu.ts`: `Cpu`, enough MIPS (and the single-precision FPU) to run
  patch and blob code. Game functions are JavaScript in `cpu.native`;
  `cpu.calls` records each native call with `$a0`–`$a2`. `strict` throws on
  loads and stores below `0x08000000` (VRAM aside) and on division by zero.
- `game.ts`: the EU addresses (`BLOB`, `HOOKS`, `SAVE`, `HUD`, `HUNTER`,
  `BUTTON` …) and `bootBlob`, which links `RUNTIME_OBJECTS` plus the
  feature's objects, loads them at `BLOB`, assembles the hooks, stubs and
  names the symbols, in strict mode; also `stubAll`, `elfWith` and
  `overlayWith` for a stand-in EBOOT or overlay (`test/helmet.test.ts`).
- `save-data.ts`: `saved("<field>")`, a `struct rf_save_data` field's
  address, read from `blob/rf.h`.
- `synthetic-game.ts`: a small EBOOT with what the Guild Card cave and
  loader patch look for (`code-loader.test.ts`, `quest-end.test.ts`).
- `pact-harness.ts`: the pact's blob on the CPU with a quest round it, also
  the editor's odds simulator.
- `pact-helpers.ts`: what the split `pact*.test.ts` files share.
- `real-discs.ts`: `realDisc(region)`, a local disc image or a reason to
  skip, for the few tests that read one (CI has none).
- `perks-externs.ts`: `PERKS_OFF`, every perk track's externs switched off;
  spread it first, then your track's.
- `perks-route.ts`: the D-pad presses to a perk by name, from
  `blob/perks-chart.h`, so a test survives a new layout.
- `colour-vision.ts`: colours as a colour-blind player sees them.
- `temp.ts`: `tempDir()`, removed when the process ends.

One file: `pnpm --filter whetstone exec tsx --test test/<name>.test.ts`.

Reading a failure from the CPU:

- `call to unstubbed <address>, from ra <caller>`: a jump to memory nothing
  wrote: a game function the test didn't stub, or a wrong extern.
  `ran into zeroed memory at …` is the same from a page that was written.
- `runaway: N steps at <pc>, ra <caller>`: past the step limit, a loop
  that never ends.
- `op …`/`funct …`/`cop1 … at <pc>`: an instruction `Cpu` lacks, or code
  ran into data. Under `bootBlob` (or `new Cpu({ symbols })`) addresses come
  named, as `rf_name+0x24`; a static function shows as an offset from the
  global before it.
- `load from`/`store from <address> at <pc>` (strict): an access through a null or unset
  pointer, often an extern passed as 0.
- `<name> is undefined` from `linkBlob`: an extern the test didn't pass.

## Savestates

Before asking the user for a savestate, or working out which PPSSPP slot
holds what, run `pnpm --filter whetstone states`: `savestates.json` lists the
scenes testing needs, kept as named files outside the repo, with the build
each was made on. PPSSPP's own slots are saved over all the time.

- `pnpm -s --filter whetstone states path <name>` is the file for
  `PPSSPPHeadless --state=`, with the matching disc (`eu` or `fuc`). The list
  shows the PPSSPP that made each: a headless older than that prints "Failed to
  load state" and boots the game instead.
- `... states ram <name> <out>` writes its 32 MB of memory, offset 0 being
  `0x08000000`.
- A `no Whetstone` state has no blob or hooks in it, so inject yours into it.
  A `Whetstone <version>` one carries that build's; use it only when no clean
  one does the job.
- When the user saves a scene for you, keep it:
  `... states add <name> <slot as PPSSPP numbers it>`, then look at the
  picture it names. A new scene gets a line in `savestates.json` first.
  Ask for a scene one step before the screen you change (facing the box, not
  in its menu), so the code you inject is there when the screen opens.
- Headless presses on the EU disc: × (`0x4000`) talks to an NPC, □ (`0x8000`)
  opens a box or departs, ○ (`0x2000`) backs out of a menu.

## Drawing in the game

Before adding or changing a window, a menu, a notice or a HUD mark, read
[`docs/ui.md`](docs/ui.md), the UI book: which surface to use, the shared code
that draws it, and the colours, buttons and limits. When designing a layout or
checking how a pattern looks, run `pnpm --filter whetstone hunt book <word>`
with specific section title words from `docs/ui.md` rather than rendering the
whole book. Inspect the printed `.png` crop files, not `book.html` (which
embeds base64 PNGs for viewing in a browser). A new kind of piece gets a
section there.

## Showing a change

A clearly visual change (a new screen or window, a layout, the HUD's look, a
model, an effect, colours or icons) ends with pictures of it, before and after,
without being asked. Skip them for wording, numbers, behaviour and small
tweaks, unless the user asks. If longer text might not fit its window, look at
one `hunt shot` yourself. For a visual change:

1. `pnpm --filter whetstone blob` if `blob/` changed, then
   `pnpm --filter whetstone hunt compare <scenes>` for the screens you touched
   (`hunt scenes` lists them; `--steps` goes on from one).
2. Read the pictures it names. A wrong row, text past its window or an
   unexpected difference is yours to fix first.
3. Put them in your final reply, by absolute path, with a line on what to look
   at. The user judges them. They go in the thread only, never in a commit, a
   PR or an issue: the repo is public and they're the game's art.
4. A new screen gets a line in `scripts/hunt/tour/scenes.ts`.

If it can't be reached (online, another disc), say so in the reply instead.
`docs/screenshots.md` has the details, and the tour's savestates, which also
get you to a screen to test on.

## Which check to run

- `pnpm --filter whetstone typecheck`, and the test files covering the
  change. Not the whole suite: it takes minutes here, and CI runs it in shards.
- After changing `blob/*.c` or `*.h`: `pnpm --filter whetstone blob`, then
  commit the objects; `blob:check` is what CI runs. A header change also
  needs `pnpm --filter randomfu blob`.
- Discs: a refactor runs `pnpm check:discs`, a feature or fix
  `pnpm check:discs --fit`, once, on the final code, and only if what goes on
  the disc changed (root `CLAUDE.md`, README "Tests"). One run goes at a time
  on the machine; another, from any worktree, waits for it.

## Releases

A PR that players will notice, or that makes the same settings give a
different disc, adds `changes/<name>.md` with a line per change:
`feature|change|fix|misc: note`, with a `!` before the colon only if saves don't
carry over. The note is for players, and goes into the release as written, to
be posted on Discord and on the Whetstone site's patch notes page
(`apps/whetstone/patch-notes.html`, built from `RELEASES` by
`apps/whetstone/patch-notes.ts`; it lists releases made from these notes). Keep
it to one short line, without the how or why. Notes are worded like Dota 2's
patch notes (README, "Versions and release notes"), and `scripts/changes.ts`
refuses a note that breaks these rules; `test/changes.test.ts` parses every
note in `changes/`, so running it checks yours:

- **Subject first,** at most 40 characters: the name a player knows the thing
  by (an option's label, a place, a monster), then a colon. A release lists a
  subject's notes together:
  `fix: Straight to Press START: the title screen is no longer silent.`
- **Guild perks:** a new perk is `feature: New guild perk: <name> …`; a changed
  or fixed one is `Guild perk: <name> …`, never a `feature`; the chart or
  every perk is `Guild perks: …`, never for a new perk.
- **Pacts:** likewise `New pact: <name> …`, `Pact: <name> …` and
  `Hunter's Pact: …` for the whole system.
- A note that says "perk" or "pact", or names one (the names come from
  `blob/perks-chart.h` and the penalty table in `blob/pact.c`), without one of
  those subjects is refused.
- **One thing a note:** two new pacts are two notes.
- **Plain present tense:** "now …", "no longer …", "again", numbers "from 3
  to 5". A fix says what works now, not what the bug was.

CI fails a PR that changes `src/` or `blob/` without a note; one players won't
notice (a refactor) gets the `no-note` label instead, and then a re-run
of the failed jobs (`gh run rerun --failed <run>`). Don't edit either
`releases.ts` or pick a version: `pnpm release:whetstone` does that, when the
user asks for a release (README, "Versions and release notes"). If you run it
only to preview the patch notes page, revert `src/releases.ts`,
`src/release-meta.ts`, randomfu's
`src/releases.ts` and `assets/ICON0.PNG` and put the notes back in
`changes/` before committing.

## HUD text in the blob

The blob (`blob/*.c`: damage numbers, the START menu's window, photo mode's
help, bulk combine's count) prints with the HUD's own routines and writes
its own `~C` colour codes. These aren't the bookshelf rules in
`packages/randomfu/CLAUDE.md`, which are for the books' pages:

- Colour codes are the ones listed in randomfu's
  `packages/randomfu/src/hints/style.ts` (seen to render on the EU disc in
  PPSSPP); end a coloured run with `~C00`.
- Damage numbers' black drop shadow (`~C01`, which the game doesn't use on
  the HUD) is deliberate, as are their colours: white, orange (`~C11`) on a
  weak point, and the element colours red fire, blue water, yellow thunder,
  cyan ice, magenta dragon (`docs/hud.md`, "Damage numbers"). A critical strobes
  bright yellow (`~C18`) and red (`~C19`); a negative one is light grey
  (`~C09`).
- The START menu window is drawn like the game's Options: its title on the
  light bar, each value in `~C05` (a switch's OFF in white), the setting's help left of the list
  (`docs/start-menu.md`, "The START menu entry").
- Only the code-reading print (`window`'s, `rf_print`) reads `~C` colours and
  `~B` button icons; the plain one doesn't.
- Text the blob writes is English on every disc.
- Keep the blob's `rf_` names and `rf.h`: they're from before the split.
  The disc file is `WHTSTN.BIN`.
