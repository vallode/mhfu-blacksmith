# Whetstone

An overhaul for **Monster Hunter Freedom Unite / Monster Hunter Portable
2nd G**: camera, HUD, quality-of-life and monster behaviour mods, patched
into your own disc image. It reads your EU (ULES01213), US (ULUS10391), JP
(ULJM05500) or FUC disc and writes a new ISO with the mods in, plus a log of what went in.
It shuffles nothing and never ships game data: it only edits a disc you
supply, and never an original itself, only a copy. Its web app,
`apps/whetstone`, can also update a disc Whetstone made in its own file.

Licensed **GPL-3.0-or-later** (see `LICENSE`), because it builds on
`packages/mhfu-extract`'s readers and ciphers, which are GPL.

**Never commit a disc image, a patched image or a log made from one.**

## What's here

- The disc and DATA.BIN code (`src/disc/`), the edits a run collects
  (`src/edits.ts`) and writing them back (`src/write.ts`; see "How it
  writes the disc").
- Loading the game (`src/game/load.ts`, `board.ts`, `quest-fields.ts`,
  `quest-text.ts`, `tiers.ts`) and names (`src/names.ts`).
- The option machinery (`src/options.ts`) and Whetstone's options
  (`src/settings.ts`, `WHETSTONE_OPTIONS`).
- The mods (`src/patches/`), the code loader that their blob code goes in
  with, and the blob's C sources (`blob/`) and committed objects
  (`src/blob/`). `docs/code-loader.md` has the loader's design and
  `docs/monster-ai.md` what's known of monster AI, and `docs/monster-chase.md`
  how monsters are made to follow the hunter.
- What each option does in detail and what was found in the game files for
  it: a page per area in `docs/`, linked from "Options".

## Running it

`src/run.ts` (`runWhetstone`) runs it end to end over a disc image: load,
apply the mods, write the changes, read every changed file back to check
it, and format the log (`formatReport`: the settings string, the disc,
then each mod's notes, from `src/report.ts`). Writes are kept in memory
over the image (`OverlaySource`, `src/disc/image.ts`), and the result is
the finished image as ranges of the original plus the changed bytes, so
the original is never written to. A dry run returns the log only.

`src/mods.ts` (`applyMods`) runs every mod over loaded game data and links
the code loader. It's deterministic: the same disc and settings give the
same disc. It runs in phases: the monster AI's data patches, the early data
patches, the blob's features and the code loader they go in (prepared,
installed, then reported on), the patches every disc gets, a randomizer's
late patches, then the last data patches. A mod with blob code describes
itself in its patch file as a `LoaderFeature` (`improvePips` in
`src/patches/improve-pips.ts`), and `applyMods` goes through its lists of
them, grouped by what goes in between: `MENU_FEATURES` hook the START menus'
calls and go in and out with Whetstone's entry there,
`STANDALONE_FEATURES` (`monsterHp` in `src/patches/monster-hp.ts`) go in
without it, and `FIXED_FEATURES` (`khezuScent` in `src/patches/scent.ts`)
go in only when they're on. One the START menu's window switches
(`inGame`: `hideHelmet` in `src/patches/helmet.ts`) goes in even when it's
off. A mod without blob code is a `StaticMod` in `EARLY_MODS`, `DISC_MODS`
or `DATA_MODS`. Adding a mod means adding it to its list; the lists' order
is the link and report order, and another order is another disc. The mods
that need something of each other's (the camera, screen ratio and target
camera; Dire monsters, Aggression's pauses and calm small monsters; online play;
reward screen categories, the START menu entry and the Guild perks)
each have a step of their own in `prepareLoader` (`prepareCameraCode`,
`prepareElites` and the like), each in its mod's patch file; they share a
`LoaderPlan` (`src/loader-plan.ts`). A Whetstone settings string is "WS" plus base64url JSON of the
version (`WHETSTONE_VERSION`, `src/version.ts`) and every option that
isn't its default.

### Versions and release notes

A PR whose changes players will notice, or that makes the same settings give
a different disc, adds a file to `changes/`, named after the change
(`changes/khezu-scent.md`), with a line per change:

```
feature: Khezu: hunts by scent, and a Dung Bomb takes its nose away.
feature: New guild perk: At Ease keeps your stamina full until a large monster spots you.
change: Hunter's Pact: unlocks after your first urgent quest.
fix: Gallery: monster scenes play from the title screen again.
misc!: Guild perks: moved in the save, so start a new one.
```

The kind is `feature` (something new), `change` (something that was there
works differently, or is gone), `fix` or `misc`; `!` before the colon means a save
from the release before doesn't carry over. Notes are for players: one short
line, saying what changed and no more.

Notes are worded as Dota 2's patch notes are, so a release reads the same
throughout:

- **Subject first.** A note starts with what it's about and a colon, by the
  name a player knows it by (at most 40 characters): an option's label (`Hide helmet:`), a place
  (`Item Box:`), a monster (`Khezu:`). A release lists a subject's notes
  together, its name picked out.
- **Guild perks and pacts have set subjects.** A new perk starts `New guild
perk:`, a changed one `Guild perk: <its name>` (`Guild perk: Second Look
now works on every quest.`), and one about the chart or all perks `Guild
perks:`. Likewise `New pact:`, `Pact: <its name>` and `Hunter's Pact:`. A
  new one is a `feature`, a changed one never is, and a new one never goes
  under `Guild perks:` or `Hunter's Pact:`. A note that says "perk" or
  "pact", or names one (the names are read from the blob's own tables),
  without one of these subjects is refused.
- **One thing a note.** Two new pacts are two notes.
- **Plain present tense.** Say what it does now: "now …", "no longer …",
  "again", numbers "from 3 to 5". A fix says what works now
  (`Gathering Hall: eating no longer crashes the game.`), not the bug. A file per PR
  keeps PRs from conflicting. The PR doesn't touch either `releases.ts` for
  this. CI's `change-note` job fails a PR that changes `src/` or `blob/` and has
  no note, unless it's labelled `no-note` (then re-run the failed jobs).

To release:

1. On a branch from main, run `pnpm release:whetstone`. It moves the notes to
   the top of `src/releases.ts` under today's version, adds that version to
   `src/release-meta.ts` (what the web app's page loads), adds a randomfu release
   naming it and deletes the files, then prints the notes under New, Changed,
   Fixed and Other, ready to post on Discord. `RELEASE_INTRO` in the
   environment puts an intro at the top of them.
2. Open a pull request titled `Release <version>` and turn on auto-merge, so it
   lands once CI passes. `change-note` knows a release by the notes it
   deletes, so it needs no label.
3. Once it's merged, run the "Deploy" workflow from main for
   `whetstone`, or `all`.

The deploy puts the notes on the site's patch notes page
(`apps/whetstone/patch-notes.html`), which lists every release made from
change notes. It won't put Whetstone in production with notes unreleased, a
randomfu-only fix included: asked for "all", it skips it and deploys the rest.

A version is the day it was released, `2026.12.01` (a second release that day
is `2026.12.01.2`). The newest one's version is `WHETSTONE_VERSION`, which
the log, the settings strings, the START menu's window and the disc's icon
show, so builds between releases (local, branch previews) show the last release's. Settings
strings from before the dates carry a number, shown as `v6`.

### How randomfu builds on it

randomfu (`packages/randomfu`) is the randomizer, built on Whetstone. It
loads and writes discs with Whetstone's code, runs its shuffles, then calls
`applyMods` with what they left:

- `scripts` and `quests`: the AI scripts as its AI reroll left them, and
  the quests as its monster shuffles left them, for monster aggression and
  reach to lean;
- `features`: its own blob code (the Hunter's Pact and the Unknown Monster
  quests), as `LoaderFeature`s that link into the same code loader beside
  the mods;
- `late`: its own late patches (the bookshelf guides).

randomfu's `OPTIONS` is its own options followed by `WHETSTONE_OPTIONS`,
under the same keys, so its "RF" settings strings carry Whetstone's options
too and strings made before the split still load. A Whetstone release
adds a randomfu release too (`packages/randomfu/src/releases.ts`), naming
it in `whetstone`; `pnpm release:whetstone` writes it.

## Options

All of them are defined once, in `src/settings.ts` (`WHETSTONE_OPTIONS`),
which the web apps' pages, settings files and settings strings read. No
online play, ending a quest from the START menu, the time spent on Quest
Info, the damage mitigation in Status and the welcome window aren't options:
every disc gets the first, and every disc with the START menu entry the other
four (see [No online play](docs/boot.md#no-online-play), [Quest
end](docs/quests.md#quest-end), [Time spent](docs/quests.md#time-spent),
[Damage mitigation](docs/hunter.md#damage-mitigation) and [Welcome
window](docs/start-menu.md#welcome-window)).
Several mods run as blob code on the code loader (see "Code loader").

| Setting                                                                         | Default  | What it does                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`weapons.elementMotion`](docs/hunter.md#element-by-motion-value)               | on       | A Blademaster hit's element grows on a curve with its motion value, status in step, past a threshold; Great Sword charges build to level 3; Bow arrows ×1.5 element                                                                                                                                    |
| [`weapons.elementMotionFrom`](docs/hunter.md#element-by-motion-value)           | 26       | The motion value they start growing from (10 to 40; lower is stronger)                                                                                                                                                                                                                                 |
| [`weapons.huntingHorn`](docs/hunter.md#hunting-horn-rework)                     | on       | FUComplete's Hunting Horn rework: notes are kept through hits, the swings hit harder, the pokes count towards a tail cut                                                                                                                                                                               |
| [`weapons.sharpenStrokes`](docs/hunter.md#sharpening-strokes)                   | on       | Each whetstone stroke sharpens a share of what the blade is missing (a fifth, a tenth, a tenth) and the finish the rest, so a sharpening cut short still counts                                                                                                                                        |
| [`weapons.loadedGunlance`](docs/hunter.md#loaded-gunlance)                      | on       | A Gunlance starts a quest with its shells loaded, as many as its shelling and Capacity Up let it hold                                                                                                                                                                                                  |
| [`weapons.paintPrimer`](docs/paint-coating.md)                                  | on       | Choosing Paint Coating loads it at once; the part it hits is marked for 55 seconds, Poison, Paralysis and Sleep Coatings there build 33% more, and your earlier coating comes back                                                                                                                     |
| [`monsterAi.aggression`](docs/monsters.md#monster-aggression)                   | `more`   | `off`, `more` (attacks ×2, idle ≤ 1 s, recoveries 50% faster) or `relentless` (×4, ⅓ s, recoveries ×2)                                                                                                                                                                                                 |
| [`monsterAi.reach`](docs/monsters.md#monster-reach)                             | `less`   | `off`, `less` (takeoffs and burrows ÷3, area and lost-hunter times ×2) or `rarely` (÷8, ×4)                                                                                                                                                                                                            |
| [`monsterAi.scent`](docs/monsters.md#khezu-hunts-by-scent)                      | on       | Khezu smells hunters from any side, Smoke Bombs don't hide them and a Dung Bomb takes its nose away                                                                                                                                                                                                    |
| [`monsterAi.dung`](docs/monsters.md#dung-bombs-drive-monsters-off)              | on       | A Dung Bomb makes a large monster leave the area, even mid-fight                                                                                                                                                                                                                                       |
| [`monsterAi.flute`](docs/flutes.md#the-flute-calls-monsters)                    | on       | Playing the Flute draws every large monster in your area to you for 10 seconds, whoever hits it                                                                                                                                                                                                        |
| [`monsterAi.roam`](docs/monsters.md#monsters-roam-any-map)                      | on       | A large monster an event quest puts on a map it never appears on moves between that map's areas                                                                                                                                                                                                        |
| [`monsterAi.smallBodies`](docs/monsters.md#small-monster-bodies-stay-longer)    | on       | Every slain small monster can be carved for at least a minute (raptors, Hermitaur, Ceanataur and Remobra had 10 seconds)                                                                                                                                                                               |
| [`monsterAi.wounds`](docs/monsters.md#monster-wounds)                           | on       | A large monster's part that flinches three times is wounded, scored or cracked; hits there do 15% more and its next flinch bursts it for bonus damage, with no flinch of its own                                                                                                                       |
| [`monsterAi.blueCrabBlood`](docs/blood.md#blue-crab-blood)                      | on       | Crabs (Hermitaurs, Ceanataurs, their Daimyo and Shogun kin, Shen Gaoren) bleed blue when hit                                                                                                                                                                                                           |
| [`monsterAi.smallHits`](docs/monsters.md#large-monsters-scatter-small-ones)     | on       | A large monster's hit on a small monster does full damage, not a quarter, and sends the species that can run for another area                                                                                                                                                                          |
| [`monsterAi.siegeMarch`](docs/sieges.md)                                        | on       | Lao-Shan Lung and Shen Gaoren walk through the Fortress twice as fast while no hunter is in their area, but not in its last area                                                                                                                                                                       |
| [`monsterAi.sleepGrace`](docs/monster-status.md#sleep-holds-through-a-few-hits) | on       | A monster put to sleep sleeps through hits worth a tenth of its health at normal damage; 4 seconds without one, the next wakes it for triple damage                                                                                                                                                    |
| [`mods.language`](docs/localization.md)                                         | `en`     | In-game language baked into Whetstone's menus, windows and custom quests (`en`, `es`, `fr`, `de`, `it`, `pt` or `ja`; untranslated strings fall back to English)                                                                                                                                       |
| [`mods.buttonIcons`](docs/start-menu.md#button-icons)                           | `psp`    | `xbox`, `nintendo`, `playstation` or `keyboard` draws that set's icons                                                                                                                                                                                                                                 |
| [`camera.aspect`](docs/camera.md)                                               | `16:9`   | Draws the world for a `16:10`, `3:2`, `4:3`, `18:9`, `19.5:9`, `20:9`, `21:9` or `32:9` screen, the picture stretched to fill it                                                                                                                                                                       |
| [`camera.hudEdges`](docs/camera.md)                                             | `true`   | On a narrower screen, keeps the quest HUD at the top and bottom of it                                                                                                                                                                                                                                  |
| [`camera.hudWidth`](docs/camera.md#hud-width)                                   | `0`      | On a wider screen, how far out from 16:9's sides the HUD and menus sit, 0 to 100%                                                                                                                                                                                                                      |
| [`camera.fov`](docs/camera.md)                                                  | `normal` | How wide the camera sees: `wide`, `wider` or `widest`, ×1.15 to ×1.4                                                                                                                                                                                                                                   |
| [`camera.distance`](docs/camera.md)                                             | `normal` | How far back the camera sits: `far`, `farther` or `farthest`, ×1.15 to ×1.5                                                                                                                                                                                                                            |
| [`camera.tilt`](docs/camera.md)                                                 | `steps`  | D-pad up/down tilt the camera smoothly while held: `slow`, `smooth` or `fast`                                                                                                                                                                                                                          |
| [`camera.startTilt`](docs/camera.md)                                            | `level`  | The D-pad step the camera starts on, as in FUComplete: `overhead`, `high`, `raised` or `low`                                                                                                                                                                                                           |
| [`camera.throughWalls`](docs/camera.md#through-walls)                           | off      | The camera goes through walls, rock and hills at its usual distance, rather than moving in front of them; what's in the way of the hunter turns see-through                                                                                                                                            |
| [`camera.wallTransparency`](docs/camera.md#see-through-walls)                   | 70       | With Through walls on, how see-through what's in the way of the hunter is, 0 (solid) to 100%                                                                                                                                                                                                           |
| [`camera.frames60`](docs/frame-rate.md#60-fps)                                  | off      | A frame drawn between each two of the game's, for 60 frames a second on an emulator; the game still runs 30 times a second                                                                                                                                                                             |
| [`camera.photoMode`](docs/camera.md#photo-mode)                                 | off      | L+R+START in a quest or town stops the game and hides the HUD; the camera flies free, with a panel for focal length, roll, frame-by-frame time, colour looks and a card of your gear                                                                                                                   |
| [`camera.target`](docs/camera.md#target-camera)                                 | `tap`    | L turns the camera to a large monster: `tap` (a tap of L, once) or `follow` (keeps it in view); `off` in randomfu                                                                                                                                                                                      |
| [`hud.monsterHp`](docs/hud.md#monster-health)                                   | off      | The health of the large monster you hit last, centred along the bottom edge: `painted` or `always`                                                                                                                                                                                                     |
| [`hud.damageNumbers`](docs/hud.md#damage-numbers)                               | off      | Numbers at the part each of your hits strikes: `total` or `split` element                                                                                                                                                                                                                              |
| [`hud.statusNumbers`](docs/hud.md#damage-numbers)                               | `false`  | With damage numbers, the poison, paralysis, sleep and KO each hit builds, as `+` amounts after its number                                                                                                                                                                                              |
| [`hud.comradeNumbers`](docs/hud.md#damage-numbers)                              | `false`  | With damage numbers, your Felyne Comrade's hits show too, smaller and in green                                                                                                                                                                                                                         |
| [`hud.attackHitboxes`](docs/hud.md#attack-hitboxes)                             | off      | Ring every monster attack that can hit right now: on the ground, with a trail, or in the air                                                                                                                                                                                                           |
| [`hud.monsterShadows`](docs/monster-shadows.md)                                 | `on`     | In a quest, a monster's or hunter's shadow is its own shape and moves as it does, where the game lays round ones; `soft`: softer edges, `off`                                                                                                                                                          |
| [`hud.silhouette`](docs/hud.md#hunter-silhouette)                               | `off`    | Your hunter shows faintly where something solid hides them: `white`, `blue`, `green`, `gold` or `red`                                                                                                                                                                                                  |
| [`hud.areaExits`](docs/hud.md#area-exit-glow)                                   | `false`  | The ground glows where you pass into the next area                                                                                                                                                                                                                                                     |
| [`hud.sharpnessEdge`](docs/hud.md#sharpness-edge)                               | `false`  | The blade's edge shows how much of the current sharpness colour is left                                                                                                                                                                                                                                |
| [`hud.lostStamina`](docs/hud.md#lost-stamina)                                   | `true`   | A dim track past the stamina bar's end to 150, notched each Ration's worth; health's back to its most this quest                                                                                                                                                                                       |
| [`hud.buffTimers`](docs/buff-timers.md)                                         | `true`   | By the hunter's name in a quest, active buffs and horn songs take turns, each icon draining as its time runs out and flashing in its last 10 seconds; holding L unfurls them all in a row                                                                                                              |
| [`hud.gatherIcon`](docs/gathering-icon.md)                                      | `true`   | Over the hunter's head in a quest, an icon for what can be gathered, mined, caught or fished there, with the button that does it (needs `guild.perks`)                                                                                                                                                 |
| [`hud.hornSongs`](docs/hud.md#horn-songs)                                       | `notes`  | In a quest with a Hunting Horn, hold L to list its songs: `notes` as the HUD's staff draws them, `numbers` as their numbers on the horn, or `off`                                                                                                                                                      |
| [`hud.size`](docs/hud.md#hud-size)                                              | `100`    | The quest's health, sharpness, name and item bar at `75` or `50` percent of their size                                                                                                                                                                                                                 |
| [`hud.minimapSize`](docs/hud.md#minimap-size)                                   | `100`    | The quest's minimap at `75` or `50` percent of its size, in the top right corner                                                                                                                                                                                                                       |
| [`hud.show`](docs/hud-display.md)                                               | `always` | When the quest's HUD shows: `auto` shows each part as it's needed, `held` only while L is held. L shows every part, and each can be set on its own in game                                                                                                                                             |
| [`hud.itemBarPlace`](docs/hud-display.md#the-item-bars-place)                   | `right`  | `middle` puts the item bar in the middle of the screen's bottom, clear of a phone's touch buttons                                                                                                                                                                                                      |
| [`elites.enabled`](docs/monsters.md#dire-monsters)                              | on       | Some large monsters are Dire: stronger, some scarred, and hunting one pays more                                                                                                                                                                                                                        |
| [`elites.chance`](docs/monsters.md#dire-monsters)                               | 12       | Each large monster's chance of being a Dire monster, in percent                                                                                                                                                                                                                                        |
| [`pact.enabled`](docs/pact.md)                                                  | on       | Hunter's Pact: penalties at each quest's start, each paying a reward                                                                                                                                                                                                                                   |
| [`quests.keyLabel`](docs/quests.md#key-quests)                                  | on       | A yellow ★ in the quest counter's card's top right corner when it shows a key quest                                                                                                                                                                                                                    |
| [`quests.endless`](docs/quests.md#endless-hunts)                                | on       | Endless hunts on the Guild's 5★, 8★ and G★3 boards: monsters keep coming until you end it, the rewards paid in one pile; off in randomfu                                                                                                                                                               |
| [`quests.emergency`](docs/emergency-quests.md)                                  | on       | A High or G Rank hunt may end with an offer of a second, harder one: its rewards are the stake, paid twice on a win (a pact's items once) and gone on a loss; off in randomfu                                                                                                                          |
| [`quests.liverOfLegend`](docs/quests.md#liver-of-legend)                        | on       | The Village 2★ Liver of Legend! is no longer a key quest; Cephalos come at you instead of swimming off, and carve twice; off in randomfu                                                                                                                                                               |
| [`quests.alternativeGoals`](docs/quests.md#alternative-goals)                   | on       | Sinking Feeling (Village 1★) clears when its Tigrex is hunted as well as by its delivery; off in randomfu                                                                                                                                                                                              |
| [`quests.earlyTigrex`](docs/urgent-quests.md#early-tigrex)                      | on       | Once Sinking Feeling's Tigrex is hunted, the Village Chief offers to count Absolute Power (Village 5★) as cleared; off in randomfu                                                                                                                                                                     |
| [`quests.sharedUrgents`](docs/quests.md#shared-urgent-quests)                   | on       | A Guild Urgent Quest cleared in another hunter's party counts for you too, once it's on your own board; off in randomfu                                                                                                                                                                                |
| [`quests.downloads`](docs/quests.md#download-quests)                            | on       | The quests the game once offered as downloads: 38 Event Quests on the Gathering Hall's Event Quest board and 14 Challenge Quests at the Training School; FUComplete discs have them already                                                                                                            |
| [`quests.overrun`](docs/quests.md#snappy-litter)                                | on       | Snappy Litter! on the Guild's 6★ board: eight High Rank Velocidromes out at once, all of them to hunt; off in randomfu                                                                                                                                                                                 |
| [`quests.huntStats`](docs/hunt-stats.md)                                        | on       | A page of statistics for the hunt, a column a hunter or Comrade, with SELECT on the reward screen and from the START menus; online too; every hunt by weapon in the village, and in a file beside the save; shared with Whetstone's server if the player turns that on; off in randomfu                |
| [`rewards.sendAll`](docs/quests.md#send-all-to-item-box)                        | on       | A Send All to Item Box row in the reward screen's menu                                                                                                                                                                                                                                                 |
| [`rewards.skipEmptyComrade`](docs/quests.md#skip-empty-comrades-items)          | on       | No items screen for a Felyne Comrade who brought nothing back                                                                                                                                                                                                                                          |
| [`rewards.carveRescue`](docs/quests.md#out-of-reach-carves)                     | on       | A large monster's carves you never got close enough to take are added to a cleared quest's rewards                                                                                                                                                                                                     |
| [`smithy.improvePips`](docs/smithy.md#improve-pips)                             | on       | A pip on each weapon the smithy's Improve can improve now; its Sort shows only those, or those to temper                                                                                                                                                                                               |
| [`smithy.weaponTree`](docs/smithy.md#weapon-tree)                               | on       | The smithy's Create Weapon is a weapon tree like the website's, with stats and materials; Improve stays the game's                                                                                                                                                                                     |
| [`smithy.wishlist`](docs/smithy.md#wishlist)                                    | on       | Add up to 32 weapons, armor pieces and decorations with START at the smithy, sort and filter by wishlist, make a piece straight from the list, track per-item and combined materials from the smithy or START menu, with hunt pickup toasts and Quest Reward star marks                                |
| [`smithy.newGear`](docs/smithy.md#new-gear)                                     | on       | A yellow NEW on what the smithy has newly listed, and a New Armor list of only that                                                                                                                                                                                                                    |
| [`smithy.decorationNames`](docs/smithy.md#decoration-names)                     | on       | SELECT in the smithy's decoration lists shows each decoration's skill, such as Attack +1, in place of its name                                                                                                                                                                                         |
| [`smithy.weaponNames`](docs/smithy.md#weapon-names)                             | on       | After ten hunts of their rank, weapons can be named and given small boons at the smithy                                                                                                                                                                                                                |
| [`smithy.merchantGear`](docs/smithy.md#merchant-sells-more-gear)                | on       | The weapon merchant also sells Low and High Rank gear from monsters well behind you, at four times its list price                                                                                                                                                                                      |
| [`farm.harvestAll`](docs/items.md#harvest-all)                                  | on       | △ at the farm's Item Box sends everything the farm holds to the Item Box                                                                                                                                                                                                                               |
| [`farm.upgrades`](docs/items.md#farm-upgrades)                                  | on       | The farm's Renovate list sells a Seed Shed and a Fertilizer Shed, which replant and refertilize the field after each quest                                                                                                                                                                             |
| [`pouch.bulkCombine`](docs/items.md#bulk-combine)                               | on       | The pouch's Combine and the Item Box's ask how many at "Combine?" and make them all at once                                                                                                                                                                                                            |
| [`pouch.combineList`](docs/item-box.md#combine-by-result)                       | on       | The pouch's Combine and the Item Box's open on a list of what can be made right now; △ goes to picking the ingredients                                                                                                                                                                                 |
| [`pouch.easyGathering`](docs/items.md#easier-gathering)                         | on       | ○ mines and nets with the best tool carried, and holding the button keeps gathering or carving                                                                                                                                                                                                         |
| [`box.favorites`](docs/items.md#favorite-equipment)                             | on       | △ at the Item Box stars a weapon or armor piece, Sort puts those first and Sell refuses them; SELECT filters the box; pieces in an Equipment Set show an S                                                                                                                                             |
| [`box.itemFilters`](docs/item-box.md#item-filters)                              | on       | SELECT in Take Out, Combine (picking materials) and Sell Item shows only one kind of item (plants, monster parts, jewels and so on), or sorts as before                                                                                                                                                |
| [`box.quickEquip`](docs/items.md#quick-equipment-change)                        | on       | Change Equipment puts a piece on without asking, and the hunter's new look loads in a few frames in town                                                                                                                                                                                               |
| [`box.quickItems`](docs/item-box.md#quick-item-transfers)                       | on       | Put In at the Item Box skips the "Item deposited." page, and a quest's Supply Box takes the next item without a second's wait                                                                                                                                                                          |
| [`box.wardrobe`](docs/items.md#wardrobe)                                        | on       | A Wardrobe row at the Item Box: 32 named looks of layered armor and a weapon, registered from what you wear or put together a piece at a time, Blademaster and Gunner armor mixed; the hunter is drawn in the look, its pieces [dyed](docs/dyes.md) as you like, while the real equipment stays on     |
| [`pouch.itemSets`](docs/items.md#item-sets)                                     | on       | An Item Sets row in the Item Box's menu: 16 pouch loadouts to register and load in one press                                                                                                                                                                                                           |
| [`pouch.putAll`](docs/item-box.md#put-all)                                      | on       | △ at the house's Item Box puts the whole item pouch in the box, or loads your chosen Item Set again                                                                                                                                                                                                    |
| [`pouch.supplyMark`](docs/items.md#supply-items)                                | on       | A yellow tab marks supply items in the item pouch, a cyan one Account Items                                                                                                                                                                                                                            |
| [`pouch.rareSound`](docs/items.md#rare-item-sound)                              | on       | Picking up a rare monster material (a plate, a ruby, a Monoblos Heart) plays the egg's sound; Ruststones keep theirs                                                                                                                                                                                   |
| [`house.look`](docs/hunter.md#face-gender-voice-and-name)                       | on       | Change Face, Gender, Voice and Name rows in the house's Hair & Clothes                                                                                                                                                                                                                                 |
| [`hunter.hideHelmet`](docs/hunter.md#hide-helmet)                               | off      | The hunter shows their hair instead of their helmet, which stays worn; switched in game too                                                                                                                                                                                                            |
| [`hunter.trueValues`](docs/hunter.md#true-raw-and-element)                      | off      | Weapon raw, element and status as the damage uses them, not the menus' multiplied ones; switched in game too                                                                                                                                                                                           |
| [`hunter.leftHanded`](docs/hunter.md#left-handed)                               | off      | The hunter is mirrored, in town and in a quest, and holds their weapon in the other hand, which hits on that side; switched in game too                                                                                                                                                                |
| [`hunter.autoClimb`](docs/moving.md#climb-by-running)                           | `run`    | Running or dashing into a ledge, ivy or a vine climbs it, without pressing ○: `off`, `dash` (a dash only) or `run` (both); switchable in game (START → Whetstone)                                                                                                                                      |
| [`hunter.climbSpeed`](docs/moving.md#faster-climbing)                           | on       | Climbing ivy and vines is 1.5 times as fast, and holding R twice the game's quick climb                                                                                                                                                                                                                |
| [`hunter.gestures`](docs/moving.md#new-gestures)                                | on       | A second page in Gestures, turned to with L and R or past the edge, with a new gesture: Shrug; the other hunters online see it too                                                                                                                                                                     |
| [`hunter.shortcuts`](docs/moving.md#shortcuts)                                  | on       | New ways between areas that touch but had none: in the Swamp, by day and night, a cave joins areas 8 and 9. Monsters don't take them                                                                                                                                                                   |
| [`house.onQuest`](docs/village.md#enter-house-on-a-quest)                       | on       | Enter the house (and Felyne Kitchen) and walk back out to Pokke Village while a village quest is contracted                                                                                                                                                                                            |
| [`village.downloadBonuses`](docs/download-bonuses.md)                           | on       | Everything the game's Bonus downloads gave is unlocked: the Peddling Granny's special items, Felyne Samurai armor, titles, Poogie's outfits and more; off in randomfu                                                                                                                                  |
| [`village.peddlerStock`](docs/peddler.md#peddler-sells-everything)              | on       | The Peddling Granny sells all five of her stocks at once, today's first and half price on yellow and black strap days; SELECT filters her list; off in randomfu                                                                                                                                        |
| [`village.peddlerStraps`](docs/peddler.md#peddlers-strap-colors)                | on       | The Peddling Granny's straps are colored by her stock                                                                                                                                                                                                                                                  |
| [`house.chefBubbles`](docs/village.md#chef-present-bubbles)                     | on       | A kitchen chef with a present for you has a speech bubble                                                                                                                                                                                                                                              |
| [`house.chefDuel`](docs/chef-cook-off.md)                                       | on       | A Cook-off row on the Felyne Kitchen's board: one of your chefs takes on a rival chef, for experience and now and then a rare monster part                                                                                                                                                             |
| [`house.renameComrades`](docs/village.md#rename-felyne-comrades)                | on       | A Felyne Comrade at full Fondness can be renamed with SELECT in the Comrade list                                                                                                                                                                                                                       |
| [`house.stayInBed`](docs/village.md#stay-in-bed)                                | on       | Your hunter stays in bed after resting until you press △, ○, × or □                                                                                                                                                                                                                                    |
| [`house.bedCycle`](docs/village.md#resting-moves-the-village-on)                | on       | Resting in your house's bed moves the village on like clearing a quest: the Peddling Granny's stock, who is about and the farm change                                                                                                                                                                  |
| [`village.saveAnywhere`](docs/village.md#save-anywhere)                         | on       | The village's START menu gets Save game, which saves wherever you stand, with the game's own save window, then asks Exit game                                                                                                                                                                          |
| [`village.chest`](docs/village.md#pokke-village-item-box)                       | on       | Places a full Item Box (with Change Equipment) in Pokke Village square opposite the Gathering Hall                                                                                                                                                                                                     |
| [`village.night`](docs/village.md#pokke-village-at-night)                       | on       | Gives Pokke Village a 1-in-3 chance to appear at night after saving in bed or finishing a quest, with moonlight, dark fog and a glowing campfire; the Farm, Felyne Kitchen, Gathering Hall and Training School share the night; START → Whetstone → Accessibility → Nighttime keeps it at night or day |
| [`village.bird`](docs/vallode-bird.md)                                          | on       | A small bird, Vallode, sits on a fence post in Pokke Village and talks, as the village's NPCs do, when you press the confirm button beside it                                                                                                                                                          |
| [`poogie.follow`](docs/poogie.md#poogie-follows)                                | on       | Once you've met, Poogie follows you round Pokke Village and into the Gathering Hall, where a pet brings its luck as at home                                                                                                                                                                            |
| [`guild.perks`](docs/guild-perks.md)                                            | on       | The Guild Hall Felyne keeps a tree of perks that Guild Points will buy for good; off in randomfu                                                                                                                                                                                                       |
| [`hall.meals`](docs/village.md#hall-meals)                                      | on       | Sitting at the Gathering Hall's big table opens the Felyne Kitchen's meal menu, by the chefs hired; here and in the kitchen, the chefs' bubbles hint at the skills a meal might bring                                                                                                                  |
| [`hall.equipment`](docs/village.md#hall-equipment)                              | on       | The Gathering Hall's Item Box has the house's Change Equipment, so weapon and armor can be changed in the hall                                                                                                                                                                                         |
| [`hall.smithy`](docs/village.md#hall-smithy)                                    | on       | The Gathering Hall's front crate opens the smithy's menu (Weaponcraft, Armorcraft, Decorations)                                                                                                                                                                                                        |
| [`hall.requests`](docs/request-board.md#request-board)                          | on       | The Gathering Hall's quest board posts five optional requests, online or off: hunts, culls, fieldwork and deliveries, for zenny and supplies                                                                                                                                                           |
| [`monsterList.bestiary`](docs/monsters.md#bestiary)                             | on       | The Monster List becomes a Bestiary: descriptions, weaknesses, a hitzone cutaway and table, status tolerances                                                                                                                                                                                          |
| [`monsterList.items`](docs/item-list.md)                                        | on       | Reference (START) has an Item List: every item's description, sources with their chances (monsters, quests, gathering points, shops, gifts, trades, combinations) and the gear it makes, as the Blacksmith site's item pages have them                                                                 |
| [`online.play`](docs/multiplayer.md#online-play)                                | on       | An Online row: other Whetstone players run around the village; the Online Gathering Hall; Whetstone's server only; every disc plays with every other                                                                                                                                                   |
| [`online.autoConnect`](docs/village-join.md#auto-connect)                       | off      | Online turns on by itself each time a hunter is loaded; turned off by hand, it stays off until the game closes; switchable in game (START → Whetstone)                                                                                                                                                 |
| [`online.villageHunters`](docs/village-ghosts.md#village-hunters)               | `ghosts` | How the other hunters online look in the village, on your screen: `ghosts` (see-through) or `normal` (solid); switchable in game (START → Whetstone)                                                                                                                                                   |
| [`hunter.wideArea`](docs/multiplayer.md#wide-area-shares-more-items)            | on       | Wide Area also shares Mega Potion, First-Aid Med, Herbal Medicine, Antidote Herb, Immunizer, Cool Drink and Hot Drink with the hunters in the area, and at +2 Demondrug, Armorskin and their Mega ones                                                                                                 |
| [`online.marks`](docs/online-hall.md#hunter-marks)                              | on       | A mark from Whetstone's server, such as Early Tester or Hall Regular, on a linked hunter's name tag online in place of the weapon icon, on its quest name plate too while Signal bars is off, and on its tag in the village                                                                            |
| [`online.signal`](docs/online-hall.md#signal-bars)                              | on       | In an online quest, three bars in place of the weapon icon on each hunter's name plate show their round trip to Whetstone's server, timed by each disc itself; switchable in game (START → Whetstone). Off, the others still see your bars                                                             |
| [`online.away`](docs/away-hunters.md)                                           | on       | In the village and the Online Gathering Hall, a hunter whose player has pressed nothing for 3 minutes has a dimmed name with small z's after it                                                                                                                                                        |
| [`online.languages`](docs/languages.md)                                         | on       | Players tick the languages they speak (START → Whetstone → Online, or □ on the list of halls): short codes over their name in the village and the hall (Language tags hides them), and each hall's on the list of halls and Mossie's card, the shared ones in yellow                                   |
| [`online.hallMoves`](docs/hall-moves.md)                                        | on       | In the Online Gathering Hall, other hunters are seen starting, walking and stopping about when they do, not two thirds of a second later                                                                                                                                                               |
| [`online.huntRejoin`](docs/hunt-rejoin.md)                                      | on       | A hunter who loses connection in an online quest gets back into it by themselves once they're reachable again, while the hunt goes on; their place in the hall is kept for 5 minutes. Everyone in the party needs a disc that has it                                                                   |
| [`online.eventQuests`](docs/online-hall.md#event-quests-from-the-server)        | on       | The Event Quest board also lists the quests Whetstone's server hands out, such as weekly challenges, while Online is on                                                                                                                                                                                |
| [`online.hallEntry`](docs/hall-entry.md)                                        | on       | The list of Online Gathering Halls opens in a few tenths of a second, and a hall picked from it is walked into in under one instead of ten; the others in it appear about half a second later                                                                                                          |
| [`online.questBoard`](docs/quest-board.md)                                      | on       | In the Online Gathering Hall, the Quest Board says "Processing..." for less time as it opens and once a posted quest is picked, most of all for an Event Quest, whose file comes from the hunter who posted it                                                                                         |
| [`boot.skip`](docs/boot.md#faster-start)                                        | `title`  | A faster start: `title` (no notice, logos or intro movie) or `village` (straight into the last hunter)                                                                                                                                                                                                 |
| [`boot.lastPlayed`](docs/boot.md#last-played)                                   | on       | A "Last played" tab on the card of the character last saved, on the character select screen                                                                                                                                                                                                            |
| [`boot.loadPacing`](docs/loading.md#load-pacing)                                | on       | Quest departures, area changes and trips between the house, the farm and the Gathering Hall wait fewer frames between the files they read                                                                                                                                                              |
| [`boot.fastLoads`](docs/loading.md#faster-loading)                              | on       | DATA.BIN stored without its cipher and read as it is, as FUComplete does: quests, areas and the village load sooner; a data install isn't used                                                                                                                                                         |
| [`mods.lightSensitivity`](docs/start-menu.md#light-sensitivity-mode)            | off      | Hides full-screen whiteout flashes such as Flash Bombs and Gypceros's crest flash; switchable in game (START → Whetstone)                                                                                                                                                                              |
| [`mods.swapConfirm`](docs/start-menu.md#swap--and-)                             | off      | Trades confirm and back between × and ○ in menus and talk, icons included; actions keep theirs; switchable in game (START → Whetstone)                                                                                                                                                                 |
| [`mods.fastRepeat`](docs/start-menu.md#faster-held-d-pad)                       | on       | A held direction in a menu repeats after 267 ms, not 433, then 15 times a second, not 10                                                                                                                                                                                                               |
| [`mods.instantText`](docs/start-menu.md#instant-npc-text)                       | on       | What people in town say shows a page at once, not a letter at a time                                                                                                                                                                                                                                   |
| [`mods.colourBlind`](docs/start-menu.md#colour-blind-mode)                      | off      | Colours for `redGreen` or `blueYellow` colour blindness, and a letter for the sharpness; switchable in game (START → Whetstone)                                                                                                                                                                        |

The web app's builder leaves out the Camera and HUD sections: they're
switched in game (START → Whetstone), so a disc starts at their defaults.
randomfu keeps its own `camera.target` and `guild.perks` defaults (off), so
its settings strings make the discs they made before.

Three mods aren't Whetstone options: Whetstone's discs always have Poogie's
luck, and get gathering nodes on the map and paint that stays from Guild
perks (Surveys, the Field Pouch). randomfu still offers all three
(`EXTRA_MOD_OPTIONS`, which `applyMods` reads as `ExtraModSettings`):

| Setting                                        | Default | What it does                                                                  |
| ---------------------------------------------- | ------- | ----------------------------------------------------------------------------- |
| [`mods.nodeMap`](docs/hud.md#nodes-on-the-map) | off     | Mark gathering, mining and bug nodes on the area map pictures                 |
| [`paint.stays`](docs/hud.md#paint)             | off     | A painted monster stays on the area map until the quest ends                  |
| [`poogie.enabled`](docs/poogie.md)             | on      | A happy pet before a hunt makes its rewards rarer, more so as affection grows |

Older Whetstone settings strings and files that carry them still load; the
keys are dropped.

### Pages

Each option links to its section, which says what it does in detail and what
was found in the game files for it. The pages, and the sections on them:

- [Camera](docs/camera.md): Target camera; Photo mode
- [Frame rate](docs/frame-rate.md): 60 FPS; Less CPU use
- [Buff timers](docs/buff-timers.md)
- [When the HUD shows](docs/hud-display.md): Health and stamina; Sharpness and ammo; Names and buffs; The minimap; The item bar; The item bar's place
- [HUD and area map](docs/hud.md): Monster health; Damage numbers; HUD size; Minimap size; Attack hitboxes; Hunter silhouette; Area exit glow; Sharpness edge; Nodes on the map; Paint
- [Shadows](docs/monster-shadows.md): monsters' and hunters' shadows of their own shape, how they're drawn and what they cost
- [START menu, buttons and accessibility](docs/start-menu.md): The START menu entry; Sound volume; Welcome window; Button icons; Light sensitivity mode; Colour-blind mode
- [Localization](docs/localization.md): community-driven in-game translations, link-time string pools, `l10n` CLI and font rules
- [The hunter](docs/hunter.md): Element by motion value; Hunting Horn rework; Sharpening strokes; Loaded Gunlance; Damage mitigation; True raw and element; Face, gender, voice and name; Hide helmet; Left-handed
- [Paint Coating primer](docs/paint-coating.md)
- [Moving around](docs/moving.md): Climb by running; Faster climbing; New gestures; Shortcuts
- [Blood](docs/blood.md): Blue crab blood
- [Monsters](docs/monsters.md): Monster aggression; Monster reach; Khezu hunts by scent; Dung Bombs drive monsters off; Small monster bodies stay longer; Dire monsters; Monster List; Bestiary
- [Dire monsters' scars](docs/dire.md): Tigrex's blind eye, Khezu's shredded wings, and adding a species
- [Monster status](docs/monster-status.md): Sleep holds through a few hits
- [Sieges](docs/sieges.md): Siege monsters march faster; Slain anywhere (on every disc, not an option)
- [Item List](docs/item-list.md)
- [Emergency quests](docs/emergency-quests.md): a second hunt for the first's rewards
- [Quests and rewards](docs/quests.md): Key quests; Liver of Legend!; Shared Urgent Quests; Endless hunts; Quest end; Time spent; Skip empty Comrade's items; Send All to Item Box; Out-of-reach carves; Reward screen categories
- [Urgent Quests](docs/urgent-quests.md): Early Tigrex
- [Hunt statistics](docs/hunt-stats.md): what each row counts; online; where it opens; every hunt, in the save and in its file
- [Hunter's Pact](docs/pact.md)
- [The monster pacts](docs/pact-monsters.md): Hunted; Frenzied; Unseen; Cloaked; Added monster; Infested
- [Entering a hall online](docs/hall-entry.md): Faster hall entry
- [The Quest Board online](docs/quest-board.md): Faster Quest Board
- [Online quests' pacts](docs/pact-online.md): The vote; The cards; The server
- [Guild perks](docs/guild-perks.md): Second Comrade
- [Gathering icon](docs/gathering-icon.md): when it shows, its icon and button, and how it's drawn
- [The starter perks](docs/guild-perks-starter.md)
- [The Apothecary](docs/guild-perks-apothecary.md)
- [Uncharted perks](docs/guild-perks-uncharted.md)
- [Poogie's luck](docs/poogie.md): Poogie's Pen; Poogie follows
- [Smithy](docs/smithy.md): Improve pips; Weapon tree; Wishlist; New gear; Decoration names; Merchant sells more gear; Weapon names
- [Items and the farm](docs/items.md): Harvest all; Farm upgrades; Bulk combine; Item sets; Easier gathering; Rare item sound; Favorite equipment; Quick equipment change; Wardrobe
- [Layered armor and weapon dyes](docs/dyes.md): the Wardrobe's dyes: how a piece or weapon is recolored, its body and trim told apart, the tuning page
- [The Item Box](docs/item-box.md): Put all; Combine by result; Item filters; Quick item transfers
- [Flutes](docs/flutes.md): The Flute calls monsters; what the game's flutes do
- [More pouch slots](docs/pouch-slots.md): design note; testing option (not a setting): pouchSlots
- [Village and Gathering Hall](docs/village.md): Hall meals; Hall equipment; Enter house on a quest; Pokke Village Item Box
- [The Peddling Granny](docs/peddler.md): Peddler sells everything; Peddler's strap colors
- [Request Board](docs/request-board.md)
- [Download bonuses](docs/download-bonuses.md): what each Bonus download gave, and its bits
- [Vallode, the bird](docs/vallode-bird.md): where it sits, how it's drawn, what it says
- [Chef cook-off](docs/chef-cook-off.md): testing option (not a setting): duelTest
- [Boot, saves and online play](docs/boot.md): Faster start; Last played; Save folder; A save file changed since; No data install; No online play
- [Loading](docs/loading.md): Load pacing; Faster loading
- [Joining the village online](docs/village-join.md): how Online gets there, and Auto-connect
- [Village ghosts](docs/village-ghosts.md): the other hunters online in the village: the packets, the crowd, ghosts or normal, their equipment
- [Online play and more hunters](docs/multiplayer.md): Online play; Linking to Discord; New release notices; Wide Area shares more items; testing options (not settings): Online; Six hunters in a hall room; A fifth hunter on a quest
- [Joining a hunt under way](docs/hunt-rejoin.md): Back into a hunt
- [Online Gathering Hall](docs/online-hall.md): the hall list, who's in each hall, hunter marks, event quests, joining
- [Away hunters](docs/away-hunters.md): the dimmed name and z's of a hunter who has pressed nothing for 3 minutes
- [Languages](docs/languages.md): the languages a player speaks, over their name and on the list of halls
- [Hunters on time](docs/hall-moves.md): the others in the Online Gathering Hall seen to start, walk and stop when they do

## Making event quests

`pnpm --filter whetstone quest-editor` opens a local page for the quests
Whetstone's server hands out (`online.eventQuests`): see
[Making an event quest](docs/online-hall.md#making-an-event-quest).

## Editing Guild perks and pacts

`blob/perks-chart.h` (the Guild perks chart: perks, land, marks) and the
tables in `blob/pact.c` (penalties, jackpots, rewards) have an editor:

```bash
pnpm --filter whetstone editor   # then open http://localhost:4319/
```

The **Chart** tab draws the chart as the game does, with each perk's route,
gates and issues (a broken route, overlapping seals, a seal at sea, text
longer than the panel holds); the **Hunter's Pact** tab draws the pacts as
group lanes, a table and a matrix of which pacts can share a window.

On the Chart, islands are objects: an island is a region (its name in the
in-game island list, the perk the list goes to, its fog), with its perks, and
the land and marks the game gives it (a piece of land is its nearest perk's
island's). Select an island in the list or by its land; drag it, once
selected, to move it whole. Tools draw the rest: **New island** (a box),
**Land brush** (pieces of land), **Mark stamp**, **Route** (drag from a perk
to the one it leads to), **New perk**, the **Island generator** (random
land in one of seven shapes, by size, lobes and ruggedness, for a new island or to reshape one) and
**Decorate** (trees, hills, tufts, rocks, huts and waves scattered on an
island). An island can be duplicated, its perks arranged as a tree, and its
land fitted to its perks; **Gaps** shows where islands come too close. Edit
any field; undo with Ctrl+Z. **Save** writes only the values that changed,
in place, and writes a table anew only when its count changes
(`scripts/editor/tables.ts`); **Check** rebuilds the blob objects and runs
the perk and pact tests. It drafts change notes from your edits, and after a
rename lists where the old name still turns up. The island list has room for
12 islands (`REGIONS_MAX`).

**New perk** (the tool, A, or "New perk from here" on a perk) adds a perk
linked from the chosen one, in its island; **Delete perk** (or Delete) removes one,
and what linked from it links from its own `from`. A perk's save bit is its
own (`perk_bit` in the chart, past 256 in `rf_save_data.perks_more`), not its
place, so a save's perks stay its own: a new perk takes `PERK_BITS`, the next
bit never used, and a deleted perk's bit is never given out again. Saving
writes the perks' tables anew and moves every index into them (routes, the
regions' entries and fog perks, `area_surveys`, `PACT_FIRST`,
`UNCHARTED_FIRST`); after a delete it lists where the name still turns up,
as code that finds a perk by name goes on looking for it. A new perk does
nothing until its code is written (it's for sale only once a `*_built`
says so). The Guild Hall, the Hunter's Pact's perks and the uncharted perks
can't be deleted (their code knows them by place), nor a perk a region's fog
or the area Charts' surveys name. Pacts can't be added, removed or
reordered: a penalty's index is an enum value the code names.

Every state the editor can be in, and what moves it between them, is in
[`scripts/editor/states.md`](scripts/editor/states.md): update it with a
change to the editor.

**Economy** prices the chart in quests: Guild Points per quest come from
the quests' clear points (`data/quests/`, a Village quest pays half), and
it shows how many quests the whole tree, each island and each island's
longest route take, the order a hunter buying the cheapest open perk would
go, and the change against the saved chart. An island's costs can be edited
or scaled there.

**Odds, from the code** (Hunter's Pact tab) compiles `blob/pact.c` as
edited and runs it on the pact tests' CPU (`test/pact-harness.ts`) for a few
hundred or thousand quests of each kind (Low, High and G Rank hunts,
Blademaster and Gunner, a delivery, a gathering quest), with any of the
pact's Guild perks owned. It counts how often each pact is offered, the
jackpots, the empty windows and the zenny each weight pays. Pin a run as
the baseline to compare an edit against it. The rewards come from the
tests' small item pool, so their kinds and zenny are real but their items
aren't the game's.

## Code loader

Every disc has it: it gives Whetstone's own code and data, a "blob", room in
memory. Poogie's luck, monster health, damage numbers, the key quest label,
the Hunter's Pact and the other blob mods are built on it, and so are
randomfu's Unknown Monster quests, which it hands to `applyMods` as a
`LoaderFeature` to link in the same loader. `docs/code-loader.md` has the
design: the address, when it loads, the blob format, game hooks, the C
toolchain and what else was tried.

- **Room.** The EBOOT's program header says how much memory the game gets at
  boot. The loader raises it by the blob's size, so the blob sits right after
  the game's own memory at a fixed address per region: EU `0x09D65500`. It can
  be up to 1.5 MB (`BLOB_ROOM`).
- **Cave.** The loader itself needs room in the EBOOT's code.
  `src/patches/guild-card-space.ts` rewrites the game's Guild Card compaction
  in 75 of its 351 words; the rest is a code cave (`allocateCave`).
- **Guild Cards.** The game keeps 94 received Guild Cards, not 96: the last
  two slots are Whetstone's save data. Discs from before 2026.12.03.12 kept 3 and
  loaded the blob into the other slots; the first load of such a save clears
  what it left there (`blob/runtime.c`).
- **Loading.** A call in the game's setup at boot, the EBOOT's two save-load
  copies and the new character's card clear go to a loader in the cave
  instead; it makes the game's call, then reads `/WHTSTN.BIN` (at the disc's root) into the room with `sceIoOpen` and
  `sceIoRead`, checks its header, syncs the caches and calls the blob's
  `rf_init`.
- **Game hooks.** Game calls go to stubs in the blob that make the call, then
  run the blob's `rf_hookN`: once a frame in
  a quest, after the HUD draws the hunter's gauges, after the pad read gets
  the controller, around the quest loader's calls, and after a completed
  quest's reward roll, when a hit lands on a monster, and in the quest
  START menu's last entry (`src/patches/game-hooks.ts`). Blob features
  register for them with `rf_on` (`blob/runtime.c`). One more replaces the game's weighted
  picker with the blob's `rf_hook5` (Poogie's luck).
- **Save data.** The last Guild Card slot is Whetstone's own save data
  (`struct rf_save_data`), so features can remember things across saves and
  discs (`RF_SAVE_DATA`, `blob/rf.h`).
- **Blob code** is C in `blob/`, compiled by clang to MIPS objects
  (`node blob/build.mjs`, Homebrew `llvm`) and committed as base64
  (`src/blob/*-object.ts`). Whetstone links them per disc at the
  region's address (`src/blob/link.ts`), so no compiler is needed to
  patch a disc. randomfu's own C (`packages/randomfu/blob/`) includes
  these headers and is built by its own `blob/build.mjs` the same way. The
  blob keeps its `rf_` names and `rf.h` from before the split. The file is
  `WHTSTN.BIN`.

## How it writes the disc

- **DATA.BIN** files are encrypted with a key seeded from their start
  sector. An edited file that keeps its size is re-encrypted and written
  where it was; nothing else in DATA.BIN changes (`src/disc/databin.ts`).
  With Faster loading (on by default) the whole of DATA.BIN is written
  without its cipher instead, taken off as the image is read, and edited
  files are written plain ([Faster loading](docs/loading.md#faster-loading)).
- **Quests** are re-sealed with their original seeds and a new salted SHA1,
  sector padding included, so an unchanged quest re-seals byte for byte
  (`src/disc/quest-file.ts`). A quest can grow into its own sector
  padding: its size field and hash cover the longer payload, and the
  entry keeps its sectors.
- **EBOOT.BIN** is written back as the decrypted, unsigned ELF. It's
  replaced in place if it fits its old sectors; otherwise it's moved to the
  end of the image, and its directory record and the volume size are
  updated (`src/disc/image.ts`). PPSSPP is expected to run it; that isn't
  confirmed yet.
- **New files** (the code loader's blob) go at the end of the image, with a
  record added to their directory, kept in name order and shaped like the
  directory's other records (UMD names have no `;1`); the directory must
  have room in its sectors (`PatchableImage.writeFile`).
- **The undo record** (`src/disc/undo.ts`) is the last file written,
  `/WHTSTN.UND`: the original contents of every sector of the original the
  run overwrote (about 9–11 MB on the real discs), each with a hash of it as
  patched, the original's size, and the version and settings that made it.
  A DATA.BIN stored plain is too big to hold: the record says where it is
  instead (format 2), and the cipher is put back on as it's read.
  It starts a whole number of 8 MB steps past the original's end
  (`UNDO_STEP`), so the files before it can grow without moving it: the site
  updates a disc in place, and writes only what differs.
  A run over a disc that has one (`openForPatching`) reads it as the
  original (`RestoredSource`), so a newer release updates a Whetstone disc
  without the player's original and makes the same disc, byte for byte;
  `pnpm check:discs` checks that on the defaults disc. A disc whose
  Whetstone sectors were changed afterwards fails the hashes and isn't
  updated; changes elsewhere on it are kept, as they'd be in an original. Discs from before
  the record still need the original, as does a disc whose root directory
  had no room for the record (the run's log warns; the real discs have room). Its format is documented in the
  file; a new one takes the next format number and the old ones stay
  readable.

## Playing a checkout

`pnpm play` builds the disc of the checkout it's run in, uncommitted changes
included, and opens it in PPSSPP (macOS) with your own save: `scripts/play.ts`.
It's FUComplete's; `pnpm play eu` and `pnpm play jp` are the others.

## Hunting bugs

`pnpm hunt run` lets bots loose on the EU disc in headless PPSSPP and keeps a
replay of whatever breaks: [`docs/hunting-bugs.md`](docs/hunting-bugs.md).
`pnpm hunt compare` takes pictures of the game's screens before and after a
change: [`docs/screenshots.md`](docs/screenshots.md).
What Whetstone draws in the game, and the standard for it, is in the UI book:
[`docs/ui.md`](docs/ui.md), with pictures from `pnpm hunt book`.

## Tests

```bash
pnpm --filter whetstone test
pnpm --filter whetstone typecheck
```

The tests build a small fake disc (`test/fixtures.ts`: ISO 9660,
PARAM.SFO, an encrypted DATA.BIN with quests and overlays, an EBOOT) and
run the mods on it, `runWhetstone` included (`test/run.test.ts`); the
patch and blob code run on a small MIPS CPU (`test/mips-cpu.ts`).
randomfu's tests use the same fixtures.

The blob's C (`blob/*.c`) is compiled to relocatable MIPS objects and
committed as base64 in `src/blob/*-object.ts`, so nothing needs a compiler
to patch a disc. After changing `blob/*.c` or `blob/*.h`, rebuild them with
clang's Mips target (Homebrew's `llvm` has it), the version
`blob/compile.mjs` pins:

```bash
pnpm --filter whetstone blob         # or CLANG=/path/to/clang pnpm ...
pnpm --filter whetstone blob:check   # only checks them, as CI does
```

randomfu's own `blob/build.mjs` compiles its C against these headers, so
rebuild it too after changing a header (`pnpm --filter randomfu blob`).

A refactor shouldn't change a byte of any disc. `pnpm check:discs` makes the
disc players get, Whetstone's defaults, from each of your own disc images, in
this checkout and in the commit the branch left `origin/main` at, and compares
their hashes and logs. `--all` makes about 130 discs from each instead (each
mod alone, everything on and off, randomfu's presets on two seeds) and takes
several minutes. It writes no discs; `scripts/check-discs.mjs` has its
options. A change meant to alter the discs runs `pnpm check:discs --fit`
instead, which only checks that the disc with the defaults (and with `--all`,
with everything on) is made, with nothing left out.
