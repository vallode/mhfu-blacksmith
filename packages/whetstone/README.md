# Whetstone

An overhaul for **Monster Hunter Freedom Unite / Monster Hunter Portable
2nd G**: camera, HUD, quality-of-life and monster behaviour mods, patched
into your own disc image. It reads your EU (ULES01213), JP (ULJM05500) or
FUC disc and writes a new ISO with the mods in, plus a log of what went in.
It shuffles nothing and never ships game data: it only edits a copy of a
disc you supply. Its web app is `apps/whetstone`.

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
  `docs/monster-ai.md` what's known of monster AI.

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
same disc. A mod with blob code describes itself in its patch file as a
`LoaderFeature` (`improvePips` in `src/patches/improve-pips.ts`), and
`applyMods` goes through its lists of them, grouped by what goes in between:
`MENU_FEATURES` hook the START menus' calls and go in and out with
Whetstone's entry there, and `STANDALONE_FEATURES` (`monsterHp` in
`src/patches/monster-hp.ts`) go in without it. The mods that depend on each
other, or work without the loader, are still wired up there one by one. One
the START menu's window switches (`inGame`: `hideHelmet` in
`src/patches/helmet.ts`) goes in even when it's off. A Whetstone settings string is "WS" plus base64url JSON of the
version (`WHETSTONE_VERSION`, `src/version.ts`) and every option that
isn't its default.

### Versions and release notes

A PR whose changes players will notice, or that makes the same settings give
a different disc, adds a file to `changes/`, named after the change
(`changes/khezu-scent.md`), with a line per change:

```
feature: Khezu hunts by scent, and a Dung Bomb takes its nose away.
fix: The Gallery's monster scenes play from the title screen again.
misc!: Guild perks moved in the save, so start a new one.
```

The kind is `feature` (something new), `change` (something that was there
works differently, or is gone), `fix` or `misc`; `!` before the colon means a save
from the release before doesn't carry over. Notes are for players: one short
line, saying what changed and no more. A file per PR
keeps PRs from conflicting. The PR doesn't touch either `releases.ts` for
this. CI ("Change note") fails a PR that changes `src/` or `blob/` and has no
note, unless it's labelled `no-note`.

To release, run the "Release Whetstone" workflow from main
(`.github/workflows/release.yml`). It runs `pnpm release:whetstone`, which
moves the notes to the top of `src/releases.ts` under today's version, adds
a randomfu release naming it and deletes the files; then it commits that to
main and deploys randomfu and Whetstone. Once they're live it publishes a
GitHub release, `whetstone-<version>`, with the notes under New, Changed,
Fixed and Other, ready to post on Discord. The deploy workflow won't put either
in production with notes unreleased, a randomfu-only fix included: asked for
"all", it skips them and deploys the rest.

A version is the day it was released, `2026.12.01` (a second release that day
is `2026.12.01.2`). The newest one's version is `WHETSTONE_VERSION`, which
the log, the settings strings and the START menu's window show, so builds
between releases (local, branch previews) show the last release's. Settings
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
online play, ending a quest from the START menu and the damage mitigation in
Status aren't options: every disc gets the first, and every disc with the
START menu entry the other two (see "No online play", "Quest end" and "Damage
mitigation").
Several mods run as blob code on the code loader (see "Code loader").

| Setting                     | Default  | What it does                                                                                                                     |
| --------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `weapons.elementMotion`     | off      | A Blademaster hit's element grows on a curve with its motion value, status in step, past a threshold                             |
| `weapons.elementMotionFrom` | 26       | The motion value they start growing from (10 to 40; lower is stronger)                                                           |
| `monsterAi.aggression`      | `off`    | `off`, `more` (attacks ×2, idle ≤ 1 s, recoveries 50% faster) or `relentless` (×4, ⅓ s, recoveries ×2)                           |
| `monsterAi.reach`           | `off`    | `off`, `less` (takeoffs and burrows ÷3, area and lost-hunter times ×2) or `rarely` (÷8, ×4)                                      |
| `monsterAi.combos`          | off      | Tigrex chains its moves into combos, cuts the recovery between them and winds its big attacks up faster                          |
| `monsterAi.scent`           | off      | Khezu smells hunters from any side, Smoke Bombs don't hide them and a Dung Bomb takes its nose away                              |
| `mods.buttonIcons`          | `psp`    | `xbox`, `nintendo`, `playstation` or `keyboard` draws that set's icons                                                           |
| `camera.aspect`             | `16:9`   | Draws the world for a `16:10`, `3:2`, `4:3`, `18:9`, `19.5:9`, `20:9`, `21:9` or `32:9` screen, the picture stretched to fill it |
| `camera.hudEdges`           | `true`   | On a narrower screen, keeps the quest HUD at the top and bottom of it                                                            |
| `camera.fov`                | `normal` | How wide the camera sees: `wide`, `wider` or `widest`, ×1.15 to ×1.4                                                             |
| `camera.distance`           | `normal` | How far back the camera sits: `far`, `farther` or `farthest`, ×1.15 to ×1.5                                                      |
| `camera.tilt`               | `steps`  | D-pad up/down tilt the camera smoothly while held: `slow`, `smooth` or `fast`                                                    |
| `camera.photoMode`          | off      | L+R+START in a quest stops the game and hides the HUD; the camera flies free                                                     |
| `camera.target`             | `tap`    | L turns the camera to a large monster: `tap` (once) or `follow` (keeps it in view); `off` in randomfu                            |
| `hud.monsterHp`             | off      | Large monsters' health under your name plate: `painted` or `always`                                                              |
| `hud.damageNumbers`         | off      | Numbers at the part each of your hits strikes: `total` or `split` element                                                        |
| `hud.attackHitboxes`        | off      | Shade every monster attack that can hit right now, over the scene                                                                |
| `hud.silhouette`            | `off`    | Your hunter shows faintly where something solid hides them: `white`, `blue`, `green`, `gold` or `red`                            |
| `hud.size`                  | `100`    | The quest's health, sharpness, name and item bar at `75` or `50` percent of their size                                           |
| `hud.minimapSize`           | `100`    | The quest's minimap at `75` or `50` percent of its size, in the top right corner                                                 |
| `elites.enabled`            | off      | Some large monsters are stronger elites, and their quests pay more                                                               |
| `elites.chance`             | 12       | Each large monster's chance of being an elite, in percent                                                                        |
| `pact.enabled`              | off      | Hunter's Pact: penalties at each quest's start, each paying a reward                                                             |
| `quests.keyLabel`           | off      | A yellow ★ in the quest counter's card's top right corner when it shows a key quest                                              |
| `rewards.sendAll`           | on       | A Send All to Item Box row in the reward screen's menu                                                                           |
| `smithy.improvePips`        | on       | A pip on each weapon the smithy's Improve can improve now (with `smithy.weaponTree` off)                                         |
| `smithy.weaponTree`         | on       | The smithy's Weaponcraft is a weapon tree like the website's, with stats and materials, in place of Create and Improve           |
| `farm.harvestAll`           | on       | △ at the farm's Item Box sends everything the farm holds to the Item Box                                                         |
| `pouch.bulkCombine`         | on       | The pouch's Combine and the Item Box's ask how many at "Combine?" and make them all at once                                      |
| `pouch.easyGathering`       | on       | ○ mines and nets with the best tool carried, and holding the button keeps gathering                                              |
| `pouch.itemSets`            | on       | An Item Sets row in the Item Box's menu: 16 pouch loadouts to register and load in one press                                     |
| `house.look`                | on       | Change Face, Gender and Voice rows in the house's Hair & Clothes                                                                 |
| `hunter.hideHelmet`         | off      | The hunter shows their hair instead of their helmet, which stays worn; switched in game too                                      |
| `house.onQuest`             | on       | Enter the house (and Felyne Kitchen) and walk back out to Pokke Village while a village quest is contracted                      |
| `village.chest`             | on       | Places a full Item Box (with Change Equipment) in Pokke Village square opposite the Gathering Hall                               |
| `guild.perks`               | on       | The Guild Hall Felyne keeps a tree of perks that Guild Points will buy for good; off in randomfu                                 |
| `hall.meals`                | on       | Sitting at the Gathering Hall's big table opens the Felyne Kitchen's meal menu, by the chefs hired                               |
| `hall.equipment`            | on       | The Gathering Hall's Item Box has the house's Change Equipment, so weapon and armor can be changed in the hall                   |
| `monsterList.bestiary`      | on       | The Monster List becomes a Bestiary: descriptions, weaknesses, a hitzone cutaway and table, status tolerances                    |
| `boot.skip`                 | `normal` | A faster start: `title` (no notice, logos or intro movie) or `village` (straight into the last hunter)                           |
| `mods.lightSensitivity`     | off      | Hides full-screen whiteout flashes such as Flash Bombs and Gypceros's crest flash; switchable in game (START → Whetstone)        |
| `mods.colourBlind`          | off      | Colours for `redGreen` or `blueYellow` colour blindness, and a letter for the sharpness; switchable in game (START → Whetstone)  |

The web app's builder leaves out the Camera and HUD sections: they're
switched in game (START → Whetstone), so a disc starts at their defaults.
randomfu keeps its own `camera.target` and `guild.perks` defaults (off), so
its settings strings make the discs they made before.

Three mods aren't Whetstone options: Whetstone's discs always have Poogie's
luck, and get gathering nodes on the map and paint that stays from Guild
perks (Surveys, the Field Pouch). randomfu still offers all three
(`EXTRA_MOD_OPTIONS`, which `applyMods` reads as `ExtraModSettings`):

| Setting          | Default | What it does                                                                  |
| ---------------- | ------- | ----------------------------------------------------------------------------- |
| `mods.nodeMap`   | off     | Mark gathering, mining and bug nodes on the area map pictures                 |
| `paint.stays`    | off     | A painted monster stays on the area map until the quest ends                  |
| `poogie.enabled` | on      | A happy pet before a hunt makes its rewards rarer, more so as affection grows |

Older Whetstone settings strings and files that carry them still load; the
keys are dropped.

## Element by motion value

`weapons.elementMotion` (`src/patches/element-motion.ts`) patches
`game_task` and `game_sub` so a Blademaster hit carries its weapon's
element times `(mv / t)^1.5`, `t` being `weapons.elementMotionFrom`, and
its status times `mv / t`, when that's more than 1. In the game, element
and status never depend on the move: a Dual Blades slash (motion value 7)
carries as much as a charged Great Sword slash (110), so slow weapons'
elements barely count. Raw damage already grows in step with the motion
value, so a straight `mv / t` would put an elemental weapon the same share
ahead on every hit; the curve puts it ahead on every swing and further on
the heavy ones. At the default 26, a Great Sword's side slash (36) carries
1.6 times its element, its draw slash (48) 2.5 times, its level 1 to 3
charges (65, 80, 110) 4, 5.4 and 8.7 times; the Hammer's golf swing (100)
7.5 times, a Long Sword or Lance hit up to 1.9 times, and Dual Blades and
Sword and Shield hits (6 to 25) stay as they were. Against a monster's
weak element (median over large monsters' best cut part, 410 element
against a raw weapon with a quarter more attack at rarity 8), that's a
Great Sword about 15% ahead on a side slash, 21% on a draw and 42% on a
level 3 charge, where the game has it 13% behind. An element has no cap;
status is capped at 2550 shown a hit, and still applies only on every third
swing, as in the game, now with more on a heavy one.

What it found (EU and JP; the patch has the details): each melee swing
builds an attack in `game_task` that copies the move's row from the motion
value table (EU 0x09BFBEF8; the motion value at `+0x1E`), then asks an
EBOOT getter (EU 0x088DA398) for the equipped weapon's fire, water,
thunder, dragon and ice, and every third swing for poison, paralysis and
sleep, putting the value in `+0x2A` (u8, a tenth of what's shown) and a
flag in `+0x28`. Then it rolls affinity, a critical multiplying the motion
value by 1.25. When the attack hits a monster, game_sub's hit function (EU
0x09C43458) turns `+0x2A` into a float for the attack's element and
multiplies it by the hit part's elemental hitzone over 100 (and a factor
not yet traced), summed into the hit's element damage; no motion value
enters into it. Status goes to the monster's buildup counters (EU
0x09C44F08) as it is.

The patch scales an element in game_sub, as the float (`value × f × √f`,
`f = mv / threshold`, by the motion value before any critical, worked back
from the critical flags in `+0x2B`, so affinity leaves the element alone as
in the game, and before the 1.35 the swing builder then applies in one hunter
state, probably the Long Sword's spirit, which marks the attack `+0x31` 0 and
`+0x32` 0x12), for a weapon's motion row only (types 0 to 3 at `+0x1F`: the
hit function deals type 0xB as fixed damage, its `+0x1E` the damage), when the attack's
owner is a hunter with a Blademaster weapon (`+0x4E9` is 5, the getter's
own test). It scales status in game_task: it rewrites the affinity code with
integer maths (the same results for every input) and uses the room it
frees to scale `+0x2A` first, `min(255, round(value × mv / threshold))` by
the motion value before any critical, when the attack has no element. Both
are checked against the game's code in `packages/randomfu/test/element-motion.test.ts`.
Element skills multiply first, as before. Kicks, Felyne comrades and Gunner
shots don't change. Seen in game (EU, the patch written into RAM, a thunder
220 Great Sword): each hit's element damage was `22 × (mv / 26)^1.5 ×
hitzone`, as the tests have it (a level 2 charge on a 25% part 29 against
the game's 5), and the monster lost raw plus element (`+0x2E4`, 145 HP for
three hits). With every swing made a critical (a test-only change), a
critical's element was a plain hit's (a level 2 charge on the same 25% part
29.69 either way) while its raw still grew by 1.25. Negative affinity and
fixed-damage (type 0xB) attacks are checked only in the tests.

## Monster aggression

**Monster aggression** (`monsterAi.aggression`, `makeMonstersAggressive` in
`src/patches/monster-ai.ts`) leans the monsters' AI choices towards attacks:
the weighted choices in their AI bytecode that randomfu's `monsterAi.branches`
rerolls (randomfu's README, "Monster behaviour"; read with `readScripts`,
the same file).

- Which entries lead to attacks can't be read without a disassembler, so it
  is data (`src/patches/monster-attacks.ts`), worked out from the EU disc
  as `docs/monster-ai.md` describes: for each script file, the choices that
  mix attacks with other moves (2,156 in 17 files), by their index in
  `findChoices`, with one letter per entry.
- An attack spawns a hit that knocks the hunter back or stuns; walking
  contact (no knockback, no stun) doesn't count, and em54's aura object
  (Kushala Daora, Teostra, Lunastra) does. Choices with an entry nobody
  could classify are left alone (38, mostly Great Thunderbug, Fatalis, the
  Vespoids and Bulldrome), as are the 2 that Hermitaur and Ceanataur share
  but disagree on.
- Attack entries' weights are multiplied by 2 (`more`) or 4 (`relentless`)
  and the choice is scaled back to 32, every possible entry keeping at
  least 1. On a randomfu disc it runs after `monsterAi.branches`, on the
  rerolled weights.
- A file is changed only if its choices and their vanilla weights hash to
  what the data was made from; the EU and FUC discs both match.
- Shorter pauses: every large monster stands in its idle between moves at
  most 30 frames (`more`, one second) or 10 (`relentless`), as blob code on
  the code loader (`src/patches/aggression.ts`, `blob/aggression.c`, on the
  shared monster boosts of `blob/monsters.c`). The idle (action group 0
  playing motion record 1, every species' looping stand) otherwise runs to
  the end of its loop before the AI goes on: Tigrex's is three seconds,
  then it turns to its next move. The blob sets the monster's "think now"
  flag (`+0x4B5`) once the cap is up, which is what the idle sets when its
  loop ends. No flag for "has seen a hunter" was found, so a monster that
  rests while it wanders rests less too. It goes in where `game_task`'s AI
  gate and AI match the EU code (EU and FUC do); elsewhere the odds still
  change and the report says the pauses don't.
- Quicker recoveries and turns: once a large monster's move is past its
  last hit (or roar, wind or tremor), the rest of it plays 50% faster
  (`more`) or twice as fast (`relentless`); a turn (a short motion whose
  only hits are light contact) plays faster all through. The monster
  update sets its animation speed every frame from a percent bonus at
  `+0x769` (u8) that some moves set for themselves (Tigrex's charge); the
  blob raises it for the rest of the move, keeps a move's own bonus where
  it's faster, and puts the game's back after. Where each move's last hit
  ends is data from the EU disc (`src/patches/monster-motions.ts`, from the
  attack sweep the site's attack viewer uses), by species and motion
  record. Moves whose hits the game's code spawns (Tigrex's charge) and
  walks aren't listed, so they run as they did. It goes in where
  `game_task`'s speed code matches the EU code; elsewhere the report says
  so.

Tried in game on the EU disc at four times: Giadrome was clearly more
aggressive. Species with walking contact and the elder dragons haven't been
played. The shorter pauses were played against Tigrex on the EU disc at
`relentless` (better, but its turns and some recoveries were still slow,
which the quicker recoveries are for). With the quicker recoveries too,
Tigrex's turns felt much better.

## Monster reach

**Monster reach** (`monsterAi.reach`, `keepMonstersInReach` in
`src/patches/monster-ai.ts`) makes large monsters spend less of the fight
out of reach: fewer flights and burrows, and less wandering off.

- Which entries take a monster into the air or underground is data
  (`src/patches/monster-reach.ts`), worked out from the EU disc as
  `docs/monster-ai.md` ("Out of reach") describes, in the same form as the
  attack data: 534 choices in 5 files that mix taking off or digging in
  (`L`) with other moves, and 3 of Fatalis's that mix landing (`B`) with
  staying up. That's Rathian, Rathalos and their kin (306), Diablos and
  Monoblos and their kin (145), Yian Kut-Ku and Gypceros and their kin
  (42), Fatalis and its kin (40) and Chameleos (1).
- `L` entries' weights are divided by 3 (`less`) or 8 (`rarely`) and `B`
  entries' multiplied, and the choice is scaled back to 32, every possible
  entry keeping at least 1. On the EU disc that takes Rathalos's chance of
  taking off, where a choice offers it, from 22% on average to 12% (`less`)
  or 8% (`rarely`), and Diablos's of digging in from 36% to 17% or 8%. It
  runs after randomfu's `monsterAi.branches` and `monsterAi.aggression`, on their
  weights, so it stacks with both; an entry that is both an attack and a
  takeoff is leaned both ways.
- A flight or a burrow, once started, is a fixed sequence in one entry, and
  no choice a flying monster makes mixes landing with staying up (outside
  Fatalis's three), so flights and burrows get rarer, not shorter.
- Every species that's a large monster in some quest (after
  randomfu's `questMonsters` changes, on a randomfu disc) fights in each area for longer before it leaves
  mid-fight. While it's aware of a hunter, its `+0x550` (s16, frames)
  counts down, and at 0 it leaves the area even while engaged (seen on the
  EU disc in PPSSPP: a Yian Kut-Ku took off and flew to the next area the
  moment it ran out, with the hunter right there). Entering an area sets it
  from the species' area-time list (`emChunk` `+0x1C0`: `{ s16 stage, s16
frames }` pairs, then `{ -1, default }`), plus 0 to 3 minutes the game
  picks. Most species stay 5 minutes by default, 1 to 10 in listed areas
  (Lunastra and Teostra nearly 18 in one of the Tower's). Every value is
  multiplied by 2 or 4, at most 27,367 frames (about 15 minutes), so the
  added minutes can't wrap the countdown, and never lowered. The 23 lists
  sit in `game_task.ovl` or the family's `emNN.ovl` (no other overlay is
  tried, as they all load at the same addresses); species that share one
  change together. A stage above 1000 gets none of the added minutes, so
  its time is capped at 32767 instead.
- The same monsters keep after a hunter they can't see for longer:
  its `emChunk`'s `+0x146` (s16, frames) is the time it stays engaged once
  the hunter is out of sight, after which it decides to walk or fly off to
  another area. It's 1800 frames (60 s) for most, 900 for the dromes and
  2700 for Yian Garuga; `less` doubles it and `rarely` quadruples it (at
  most 32767). Elites change with their species.
- A file's flights change only if its choices and their vanilla weights
  hash to what the data was made from; the EU and FUC discs both match. The
  area times and engagement time change on any disc where they read.

## Monster combos

**Monster combos** (`monsterAi.combos`, `src/patches/combos.ts` and
`blob/combos.c`) gives Tigrex combos: chains of its own moves that punish
what a hunter does after the first one. It's blob code.

| Combo                    | Moves                                                                               | Punishes                         |
| ------------------------ | ----------------------------------------------------------------------------------- | -------------------------------- |
| Brake spin               | charge, slide cut short, spin                                                       | chasing the end of a charge      |
| Bite chain               | bite, bite, the lunging bite that steers                                            | staying at its head after a bite |
| Landing spin             | pounce, spin                                                                        | running in when a pounce lands   |
| Spin, then pounce        | spin, turn, pounce                                                                  | backing off after a spin         |
| Rocks, then charge       | the big rocks, the fast charge, slide                                               | sidestepping the rocks           |
| Roar, then charge        | roar, the fast charge, slide                                                        | a hunter held by the roar        |
| Charge that reads you    | charge; then by distance: slide and spin, lunge and bites, or turn and charge again | every way out of a charge        |
| Leap back, double charge | leap back, charge, U-turn, the fast charge, slide                                   | closing in as it leaps away      |

What the game does (EU disc; `docs/monster-ai.md`, "Tigrex"):

- Tigrex's fight is two combat scripts, enraged and not, that its root's
  op `81` table lists (entries 3 and 4). Each switches on the hunter's
  distance (op `83`: 450, 1000, 2700 and 5000 units) and in each of the
  five bands makes one weighted choice of an attack sub-script (`82 3 n`),
  in two sets picked by the quest's G-rank bit. An attack sub-script turns
  to the hunter and runs one to six actions.
- Op `05` starts an action and stops the AI until the action's code sets
  `+0x4B5`; the AI then goes on from where it stopped, which the game keeps
  at `+0x4CC` (or `+0x4D0`, `+0x4D4`, `+0x4D8` by the flags at `+0x4C1`).
- The em overlays share one load address and `em75.ovl` has no room for
  more script, so the new scripts are in the blob. On every quest frame a
  Tigrex is out, the blob checks the root's `+4` table pointer and entries
  3 and 4, and root `+0x50` (op `82` group 5, which Tigrex doesn't use):
  where they're the disc's words it points them at copies of the combat
  scripts and at a table of five pickers, one per band. The overlay is
  read anew for each quest, so it's written again then. On another
  overlay, or words that are neither the disc's nor its own, it writes
  nothing. Without the blob, Tigrex is the game's own.
- The copies are the disc's scripts, as a randomizer's reroll left them,
  with each band's choice rebuilt: the moves it picks keep their
  proportions (weight-0 ones are dropped, every other keeps at least 1) in
  21 of the 32 (16 when enraged), and one more entry, `82 5 k`, takes the
  rest: band k's picker, an even choice between that band's combos. A
  choice can't list every combo itself: the game's instruction lengths know
  entries up to 13, and some bands have 10 already.
- In a combo, once a move's motion (`+0x324` - 1000) is past the frame
  `TIGREX_CANCELS` gives (a few frames past its last hit, or halfway
  through the slide), the blob sets `+0x4B5`, as the idle cap does, and the
  combo's next move starts there. A combo is where the AI goes on from
  being inside the pickers' bytes; once per move, and never in a reaction
  (action group above 3).
- Combo or not, Tigrex's bite, lunge, spin, rocks and pounce play 25%
  faster up to their first hit (`TIGREX_WINDUPS`), through the speed bonus
  `+0x769` the shared monster boosts keep (`haste` in `monsters.h`).

Every new script decodes with the game's own instruction-length routine
(EU `game_task` 0x09AB7758) and its choices add up to 32; that was checked
on the EU disc, not in a test (the tests have no game data). On other
discs the same reading of the scripts finds the words the blob checks.

## Khezu hunts by scent

**Khezu hunts by scent** (`monsterAi.scent`, `src/patches/scent.ts` and
`blob/scent.c`) has Khezu and Red Khezu, which have no eyes, find hunters by
smell. It's blob code.

- They notice a hunter in their area and within the range their sight had
  (5000 units), whichever way they face and whatever is in between. Not
  while they lie down, when the game narrows every monster's senses, or in a
  reaction that has it turn them off (`+0x4B6`).
- A Smoke Bomb's cloud doesn't hide anyone from them.
- The first time one is inside a Dung Bomb's cloud (within 3000 units, in
  its area), it loses every hunter for 10 seconds, mid-fight or not. In a
  fight it finishes its move first and the count starts after that, or 10
  seconds after the bomb at the latest. It turns and looks about (or searches
  from the ceiling) and stays in the area. A hunter who hits it is found
  again; the others aren't. The next Dung Bomb works for 5 seconds, and every
  one after that for 2.5. A cloud counts once, and the next quest starts over.

What the game does (EU disc; `docs/monster-ai.md`, "Senses"):

- Khezu sees as Rathian does: a 30° half angle to 5000 units, cut off by
  walls and smoke. It ignores Dung Bombs: only the Rathians, Rathaloses,
  Kut-Kus and Gypceroses react, while unaware, by leaving the area.
- Each frame a monster's update settles whom it sees (`+0x513`), then makes
  one call (0x09AC9B08, from 0x09AC5F38) that turns those into whom it's
  after (`+0x503`), and then runs its AI. That call goes through the blob,
  which adds the hunters it smells to `+0x513`, or while its nose is gone
  clears them from both, with their timers and aggro. Whatever wrote them
  before (the Provoker perk, say) loses to it.
- With nobody to go for, Khezu's AI searches (state 5 of its root's first
  table): three moves, then it takes off and leaves the area. So while its
  nose is gone the blob puts where the AI goes on (`+0x4CC`) back after each
  of those moves, to the search's start or to a look about (action 0.13).
  Then it ends the script, and the AI picks a state anew: the fight, with
  the hunter in range. A turn or step of the fight's ends it too, so the
  attack that would follow doesn't come.

The search's script is the same bytes for both Khezus on the EU, US, JP and
FUC discs. That the AI stays in it, and goes back to the fight after, was
checked by running the EU disc's AI code with the blob, not in a test (the
tests have no game data).

## Nodes on the map

**Nodes on the map** (`mods.nodeMap`, randomfu only, `src/patches/node-map.ts`) draws a
3x3 marker for every gathering (green), mining (orange) and bug catching
(yellow) node onto the map screen's textures (`cockpit/map<N>.tmh`, 160x160,
8-bit swizzled, RGBA8888 palette). Positions come from the quests' node
tables through the map screen's own formula (mhfu-extract README, "Area
maps"), so they need the EBOOT and the EU or JP disc (JP's table addresses
were found by searching for the EU tables' contents). A texture is shared by every
quest on the map, and nodes sit in the same places in all of them, so a
texture gets the union. The markers use palette entries the art leaves
unused (every map has over 200), so nothing else recolours and file sizes
are unchanged. Checked in PPSSPP on the Snowy Mountains map.

## Light sensitivity mode

**Light sensitivity mode** (`mods.lightSensitivity`,
`src/patches/light-sensitivity.ts`, `blob/light-sensitivity.c`) hides
full-screen whiteout flashes such as Flash Bombs and Gypceros's head-crest
flash while leaving their gameplay effects unchanged, and can be switched
in game from the START menu's Whetstone entry.

- The stage object keeps a 16-bit flashbang state at `+0x3A0` (0 off, 1 fade
  in, 2 solid white, 3 fade out over 90 frames at `+0x3A2`), updated in
  `EBOOT.BIN` (EU `0x088CB004`).
- Its post-scene draw routine (EU `0x088CBD20`) checks `+0x3A0` at its second
  word and returns at once when it is 0; otherwise it emits GE commands for a
  480×272 white quad over the scene.
- `RF_HOOK_FLASH` (`11`) hooks the entry of that draw routine and clears
  `+0x3A0` when the setting is on.

## Colour-blind mode

**Colour-blind mode** (`mods.colourBlind`, `src/patches/colour-blind.ts`,
`blob/colour-blind.c`) is for colour-blind players. What the game tells by
colour alone gets colours further apart, for red-green (`redGreen`) or
blue-yellow (`blueYellow`) colour blindness: the sharpness bar and the glow on
the quest's blade, item and equipment icons, and the text colours of damage
numbers and rarities. The reward screen's categories have their own sets
(`blob/reward-colors.c`), and so do the gathering nodes on the area map
(`mods.nodeMap`), which are pictures: they keep the disc's setting whatever is
chosen in game. Monsters, maps and effects keep their colours.

In a quest a letter beside the blade gives its sharpness: R, O, Y, G, B, W
or P. The game draws one blade for yellow to purple, and only its glow
differs.

- The EBOOT reads these colours from tables as it draws: the sharpness bar's
  seven (EU `0x0893AC9C`), the blade's glow (`0x08938860`), eleven item tints
  (`0x0893AA5C`), the equipment icons' tints by rarity, then dimmed
  (`0x0893AECC`), and the text's `~C` colours (`0x08931B3C`). They're the same
  bytes on EU, US, JP and FUC, which is how they're found.
- The text printer copies the `~C` colours when it's made, to `+0x168`, red
  first, so the blob changes both.
- The blob writes the chosen set over the tables when a save is loaded and
  when the setting changes. `off` writes the disc's own colours back.
- A Gunlance's shells and a Hunting Horn's notes start 12 pixels right of the
  blade; the letter fits in the gap.
- Every colour keeps its name: it stays near its own hue and is told apart
  mostly by how light it is. `test/colour-blind.test.ts` simulates each kind
  (Machado et al. 2009) and requires an OKLab distance (× 100) of 12 between
  any two colours seen together, 8 for the reward categories' see-through
  tints. It also requires contrast with black, the sharpness bar's background
  and near the windows': 3 for sharpness, 4 for icons and 4.5 for text, or the
  game's own for water's blue. The game's own sharpness blue and purple are 0.9 apart to a
  red-blind player.

## Button icons

**Button icons** (`mods.buttonIcons`, `src/patches/button-icons.ts`)
redraws the PSP's ○ × △ □ L R START SELECT, wherever the game draws them
(its text's `~B` icons and the HUD), as another set's. `xbox` is the buttons
PPSSPP maps them to by default: B A Y X, LB RB, Menu and View. `nintendo` keeps
the Xbox's places with a Switch's letters (A ○, B ×, X △, Y □) and L R + −.
`playstation` draws coloured shapes (blue ×, red ○, pink □, green △), L1 R1,
Options (≡) and a touchpad rectangle. `keyboard` draws outlined keycaps with
PPSSPP's default keys: X ○, Z ×, S △, A □, Q W, Space (START) and Enter (SELECT); its keys are
drawn from scratch (outline 1, white top, 200 shade, 148/117 front, letters in
73 grey) rather than on the painted-out button, and take the nearest palette
entries too. START and SELECT exist only on the HUD sheet. They are sprites 50-58 of the HUD
sprite table (EU 0x089391A8, 12-byte rows of u16 u, v, w, h, texture, set),
all on texture 0x8001: the second image of `system/resides.tmh` (256x256,
8-bit swizzled, RGBA8888 palette; JP file 18, EU files 30-34, one per
language). The stick (56) and d-pad (59) stay. `system/demo.tmh`'s fourth
image (JP 17, EU 25-29) repeats the faces, L and R from (104, 144) in the
same art; what draws those isn't known, and they're redrawn too. Every
palette entry of the HUD sheet is in use, so nothing is added: each button
is the PSP one with its symbol painted out in its own body colour, and the
letters take the palette's nearest green, red, blue and yellow. A sheet is
drawn on only if its icons hash to the EU or FUC art (`PSP_ART`). The EU
file list's best fit for the system files (`filelist-eu.json`) names EU
33 and 34 `connect` and `demo`, but both hold `resides.tmh`, like 30-32.
Not yet seen in game.

## Monster health

`hud.monsterHp` (`painted` or `always`) draws a short gauge for each large
monster in the hunter's area, on the left edge under the name plate: up to
three, stacked. It's drawn by the HUD's own routines, so it looks like the
stamina gauge: the same frame, its end cap on both ends (the left one
mirrored), a 2-pixel fill in the hunter's health red, and a yellow trail that
drains a pixel a frame after a hit, as the hunter's red recoverable health
does. It runs as blob code on the code loader (below). Its code goes on every
disc, off or not: the option picks the mode a disc starts in, and the START
menu's Whetstone entry (The START menu entry, below) changes it in game.

- **`painted`** shows a monster's gauge while the map shows its icon: the
  game's own test, so from a Paintball hit until the mark wears off (18000
  frames).
- **`always`** shows every large monster in the area.

A monster whose size makes a crown gets one over its gauge's right end
(on the end cap, centred on the bar), whenever the gauge shows: the HUD's
own gold or silver crown, and for a mini crown the gold one drawn smaller
(the HUD has no mini crown). It's the crown the Guild Card would record if
the monster were killed or captured now: its size against its species'
entry in the crown table, so a subspecies uses its base monster's
thresholds (mhfu-extract's README, "Monster size"). On a disc where the
crown code isn't found, the gauges show without crowns.

A captured monster's gauge goes once it's captured, though it lies asleep
with health left until the quest ends. On a disc where the capture code
isn't found, it keeps its gauge.

What it found (EU and JP; `src/patches/monster-hp.ts` has the details):

- A monster is an entity like the hunter: species `+0x1E8`, HP `+0x2E4`
  (s16), max HP `+0x41E`, area `+0x29A`, and bit 0 of `+4` set while it's
  active in the hunter's area. A Paintball sets `+0x3D0` and a timer at
  `+0x3D2`.
- `game_task` keeps every monster of the quest, large and small, in a
  manager behind a global (20 pointers at `+0x1220`). One that leaves the
  area stays in it, so the gauge checks the active bit and the area; a
  dead one's HP is 0.
- A species is large when its multiplier set in `game_task`'s monster
  table (`+0x14F`) isn't 0.
- The HUD draws the hunter's gauges in one EBOOT function, only when they
  show (not in cutscenes, nor with the HUD hidden). The monster gauges are
  drawn right after it, from a hook on that call, so they show and hide
  with it.
- A monster's size in percent is a u16 at `+0x274`. `game_task` copies it
  from the quest's monster record (`+0x30`, where the size roll puts it)
  when the monster spawns, scales the model by it, and a kill or capture
  writes it to the quest's largest and smallest records (EBOOT
  `0x0886AC48`). Read live on EU: a Yian Kut-Ku's record and entity both
  held 98.
- The Guild Card's check (EU `0x08853F84`) gives a mini crown at most the
  entry's `mini`, gold at least `gold`, else silver at least `silver`. The
  blob finds the crown table through that check and the emID groups
  through their lookup (`0x0884FC74`); both match once on EU and JP.
- The quest object (`*0x08A62C7C`) keeps a 60-byte record per spawn, which
  an EBOOT lookup `(quest, monster)` (`0x0886DD3C`) finds or returns 0. The
  capture code (`0x0886AD58`, called from 7 places in `game_task`) sets 8
  in the record's state (`+0x2E`, s16), and the gauge hides a monster
  whose record has it. The blob finds the lookup through the capture code
  and the global through `game_task`'s calls to it; both match on EU and
  JP.
- The HUD texture (0x8001, in RAM while in a quest) has a silver and a gold
  crown, 16×12: sprites 31 and 32 of its sprite table. Seen in EU's
  texture and in game; JP's sprite table has the same records, but its
  texture wasn't looked at.

Tried in PPSSPP on EU: the gauge tracks damage, goes when the monster
dies or leaves the area, and `painted` shows it once a Paintball hits. Not
yet tried: JP in game, the gauge going on a capture, and two large
monsters in one area.

## Camera

`camera.aspect`, `camera.fov`, `camera.distance`, `camera.tilt` and
`camera.target` (Modifications → Camera in randomfu's web app), and the Screen
ratio, Field of view, Camera distance, Camera tilt and Target camera settings
in Whetstone's START menu entry (The START menu entry, below). The option
picks what a disc starts with; the menu changes it in game, and the save keeps
it. Like the HUD options, the code goes on every disc. Played on EU at `wider`
and `farther` (PPSSPP, 2026-11-21): wider and further back in the village and
in quests, through area changes and a save reload, with no popping at the
screen's edges, and both settings changed from the START menu. Smooth tilt was
played on EU (PPSSPP, 2026-11-21), with `wider` and `farther`: smooth while
held, as the game's left and right turns are.

What the game does:

- Its renderer (EU `*0x089CBBE4`) holds the near and far planes
  (30, 65000), the aspect ratio and the vertical field of view in radians
  (+0xC, 50°: 79° across). The camera eases +0xC towards a target, and
  the projection update (EU 0x08815348, JP 0x08816108) rebuilds the
  projection (+0xC00) and its inverse (+0xD00, which the frustum comes
  from) only when +0xC differs from +0x10, the angle it was last built
  with.
- The camera follows the hunter with presets from a block the renderer
  points to (+0x1BC). Each stage file (`stage/*.pac`, 239 on both discs)
  brings one, in pac entry 4 at +0x50; stages whose data says so use the
  EBOOT's own (EU 0x08933AE0). A block is the field of view, seven zeros,
  then five presets of `{?, eye height, distance, 0, look height, 0, ?, 0}`.
  On EU and JP, 219 stage files' blocks are 50° and 20 are 50° or 51° to a
  few bits (st012's is 0x3F63DEC4); 23 have no entry 4.
  The usual quest camera is eye 270, distance 490, looking at 170 (above
  the ground under the hunter). The camera reads the block's field of view
  once, when it's set up, and the presets as it follows, so writing them
  moves the camera at once; an area change loads the block again.
- The presets are the steps D-pad up and down tilt the camera through
  (seen live on EU). The renderer keeps the step at +0x14 as a level: 0 is
  the highest (preset 4: eye 400, distance 220, look 195, 45° down), then
  presets 0 (36°, only 160 back), 1 (the usual, 11.5°), 2 (a little
  upwards) and 3 (eye 60, look 210: 18° up). Down moves a level higher, up
  a level lower, one a press, however long it's held; a level written to
  +0x14 sticks, and the camera eases towards its preset. The game sometimes
  uses a camera that isn't in the block (EU 0x08933BE0: eye 280, distance
  500, look 170), seen for a few seconds walking towards a monster; what
  picks it isn't known, and Whetstone leaves it alone. 258 stage blocks were
  read: 201 have the EBOOT's presets with preset 2's first word -501.3, 50
  the EBOOT's with preset 4 200 back, and preset 1 is 270, 490, 170 in all
  but st227.

How Whetstone does it (`src/patches/camera.ts`, `blob/camera.c`):

- **Field of view:** the projection update's first eleven words record the
  angle in +0x10 as the game has it (so it still rebuilds only on a
  change), multiply it by a float kept in the function's last word and the
  aspect by one kept in the word before, and tail-call the perspective
  builder. Every view the game builds that way widens the same. The disc
  sets the floats for its options, so they work without the blob too; the
  blob sets them to the save's choices and zeroes +0x10 to have the
  projection rebuilt. The code never changes at run time.
- **The Hunter's House** (stage 0x42) keeps the game's field of view. It's
  built like a stage set, in the village's own map pack (`st066.pac` is
  `st139.pac`, byte for byte): its walls stop where the game's camera
  doesn't look, with the village's sky behind them, which a wider view
  showed past the wall by the bed (FUC, Wider, 2026-12-01). Once a frame,
  on the pad hook, the blob reads the stage of the hunter the camera
  follows (the renderer's +0xA84, its u16 +0x29A; the same on EU, US and
  JP, seen in EU and JP savestates in the Gathering Hall, the Felyne
  Kitchen, the farm and the village). In the House it sets the angle's
  float to the game's own field of view (still grown for a narrower screen
  ratio), and to the save's choice outside, zeroing +0x10 on each change
  to have the projection rebuilt. A field of view chosen in the House
  shows on the way out. The Felyne Kitchen (0x0D) and the Gathering Hall
  (0x55) have their own map packs and keep the wider view. A disc without
  the code loader keeps its field of view in the House too.
- **Screen ratio:** the PSP's frame stays 480 × 272, so another ratio is a
  frame to be stretched to a screen of that shape (an emulator's display
  setting). The aspect factor is the ratio over 480/272, so the scene comes
  out in proportion once stretched. On a narrower screen the angle's factor
  also grows it to the one that sees as far across as the field of view does
  on 16:9, exactly at the usual 50°: 54.4° high at 16:10, 57.5° at 3:2,
  63.4° at 4:3. On a wider screen the height stays, and 86° is seen across
  at 18:9, 90.6° at 19.5:9, 92° at 20:9, 96° at 21:9 (43:18, as 3440 × 1440),
  118° at 32:9. The save keeps a ratio's place in `SCREEN_RATIOS`, so new
  ones go at the end; the START menu lists them narrow to wide. The frustum comes from the
  projection's inverse, so culling follows.
- **The HUD's shape** (`src/patches/ratio.ts`, `blob/ratio.c`): what's drawn
  flat is "through" vertices in screen pixels, in blocks of GE commands that
  one routine, `link(lists, commands, words, layer)` (EU 0x088596C8),
  chains into the frame's display list: the HUD, the menus, text, in the
  EBOOT and the overlays. Its first two words jump to
  the blob, which squashes each block's vertices and scissor towards the
  screen's middle by the aspect factor (down on a narrower screen, across on
  a wider one), so the stretch restores them: the HUD sits in from the
  stretched edges by half the difference (5% at 16:10). A block whose
  vertices span the whole screen (backgrounds, fades) still stretches, as
  does one that sets another frame buffer, and only vertices in the frame's
  own list buffer are written. What the game draws over the world goes
  through its projection (EU 0x08814674), whose end the blob also takes,
  moving the point out by as much, and three of the game's checks that a
  point is on screen get wider bounds to match. The sound's panning, which
  projects too (EU 0x08884F6C), gets the point as it is. The target
  camera's mark is squashed about its own point, damage numbers are printed
  moved out to where the squash brings them back, and attack hitboxes aren't
  squashed, as they lie on the scene. It's blob code, so the title screens,
  drawn before a save loads, stretch.
- **HUD at the edges** (`camera.hudEdges`, on by default; "HUD at edges" in
  the START menu): on a narrower screen, the quest HUD sits at its top and
  bottom instead of in a 16:9 area in the middle. The HUD's update draws it a
  routine at a time, and the blob takes some of those calls: the hunter's
  panel (EU 0x0883F84C) and the minimap (0x0883FBB4, 0x0883FD18) go to the
  top, the item bar (0x0883FD20) to the bottom. What the panel's routine
  draws elsewhere is taken too and stays in the middle: the names over the
  world (0x0883FA80), a bowgun's scope (0x0883FA44) and the shots drawn in
  it (0x0883FABC, 0x08841190), as does the Hunter's Pact's window. While a call
  runs, flat draws are squashed towards its edge. Text is only queued then
  (the printer's strings and button icons, a list a layer) and drawn at the
  end of the frame, so what the call queued is moved to land by the edge too.
  Menus, messages and the village's prompts stay in the middle. Wider screens
  keep the HUD within 16:9.
- **Distance:** once a frame, on the pad hook (the village too), the blob
  checks the block the camera uses. A block it hasn't scaled, or one the
  game loaded again, is copied, then written back with each preset's
  distance, and its eye's height above the look height, scaled, so the
  camera moves back down the same line. A changed setting scales again from
  the copy, and words the game writes over the block replace the copy's.
  The blob marks a block it scaled, in the last of the zeros after its
  field of view, with the choice: it loads again after every save load,
  knowing nothing, and works the game's values back out from the mark
  rather than scaling twice. It writes nothing unless the block has a
  block's shape: an angle between 0.3 and 1.6 radians, the zeros, and
  distances between 0 and 5000.
- **Tilt:** smooth tilt writes every preset as one camera: preset 1's
  distance from what it looks at (times the distance's scale, so the two
  are one transform of the same copy) and look height, at a pitch the save
  keeps (`camera_pitch`, the sine × 32000). It puts the game's level back on
  the middle one each frame, so every step looks the same and the game's
  own step is the input. A step of one level, in the frame of a press of up
  or down or the frame after (the game steps after the pad hook), tilts the
  camera that way: for a frame if the button is already up, and on while
  it's held and the pad object's input lock (+0x17, shops and dialogues)
  stays off. A level the game moves by more, or while the button was held
  all along (an area loading), only goes back to the middle. The game
  doesn't step while a menu has the D-pad. It turns at 30, 50 or 80° a
  second, timed by `sceKernelGetSystemTimeLow` (a gap over 0.1 s counts as
  1/30 s), between 55° down and 20° up, with the eye kept 40 above the
  ground under the hunter, and starts at the angle of the step the game was
  on. A tilted block's mark has a second bit, and preset 1's eye height and
  distance as the game had them go in two more of the zeros after the field
  of view (words 5 and 6). The save keeps a copy of the block's presets as
  the game had them, and the block's address (`camera_block`,
  `camera_presets`): a blob loaded again takes that copy when it's the
  block's and preset 1 agrees with what the block kept, else preset 1 from
  the block and the others from the EBOOT's own presets (`game_presets` in
  `blob/camera.c`), exact again once the game loads the block again; the
  pitch comes from the save or, if it has none, from the block. The level
  at +0x14 (`rf_camera_level`) was seen in EU's RAM; the code that steps it
  and picks the preset from it, in the EBOOT and game_task, is the same on
  the US and JP discs, struct offsets and all, so tilt is on every disc.

### Target camera

`camera.target` turns the camera to face a large monster from behind the
hunter, as the newer games' target camera does. In MH4U and Generations
Ultimate, with Target Cam on, L turns to the monster and L twice resets
the camera behind you; Rise locks on with a press of R3 and cycles with the
next. Whetstone keeps the game's own buttons:

- **L** faces the target: the large monster in the hunter's area nearest
  the middle of the screen (or the one already targeted). With no large
  monster there (or none standing), L is the game's: behind the hunter.
- **L twice** within 0.4 s is the game's L, behind the hunter.
- **Hold L, D-pad left or right:** the next large monster to that side.
- **D-pad left or right** alone turns the camera as ever and lets go.

`tap` turns until the camera faces the target (within 1.4°, 3 s at most),
following it as it moves, then leaves the camera; `follow` keeps facing it
until L twice, a D-pad turn, or the target leaves the area or falls.

While the camera has a target it's marked on screen with a small reticle,
and for 0.6 s after, fading, the same size at any distance, in amber in the
HUD's translucent fill on the HUD hook. The START menu's Target mark setting
picks it (`camera_mark` in Whetstone's save data; a save from before the
shapes, ON, keeps the brackets):

- **BRACKETS** (the default): four corner brackets, 20 pixels square.
- **TICKS**: four ticks pointing in from the same square's sides.
- **DOT**: a 4-pixel square.
- **GROUND**: a bracket, ⌊ ⌋, 26 pixels wide on the ground under the monster.
- **OFF**.

The first three sit where the monster stands, raised to its body's height,
the middle of its joints' heights, eased slowly (4% a frame), so they hold
still while the monster swings its head and tail; GROUND sits where it
stands, which holds still on its own. A monster's joints
are `+0x190` (0x250 bytes each, the world matrix at +0xD0) and their count
is the u32 at `+0x1A4` (48 for a Rathalos, 16 for a Velocidrome, in
savestates). An arrow over the monster and a ring at its middle were tried
too, and a reticle round the box its joints cover, which wobbled with
every move.

The code goes on every disc with the START menu entry (`off` starts it off),
EU and JP. Played on EU (PPSSPP, 2026-11-22): Tap, Follow and the reticle.
JP builds but hasn't been played; nor has it with photo mode.

What the game does (EU; JP's code is the same words):

- The follow camera (EU 0x08886E50) keeps its yaw in the renderer's
  +0x150 sub-object: +0x80 the yaw it turns to, +0x82 the yaw it has (s16,
  the angle of the eye seen from the hunter, atan2(x, z) in 65536ths of a
  turn: behind a hunter facing f, its u16 at +0x1F4, is f + 0x8000), and
  +0x84 and +0x86 the buttons it sees, held and pressed (the renderer's
  +0xA70 and +0xA72, cleared in menus).
- Each frame whatever turns the camera sets +0x80: L's recentre (the
  renderer's +0xA81, set from `game_task` by EU 0x08813188) behind the
  hunter, D-pad left and right ±0x47E a frame, a forced view. Every path
  then meets one ease (EU 0x08887614, JP 0x08887318) that moves +0x82 a
  quarter of the way.
- Monsters are in the manager's 20 slots (`*rf_monsters + 0x1220`); a
  monster's +4 bit 0 is set while it's active in the hunter's area, +0x29A
  is its area (the hunter's is at the same place), +0x1E8 its species and
  +0x2E4 its HP. A species is large when its stat set in `game_task`'s
  table (+0x14F of its 0x1D0-byte entry) isn't 0.

How Whetstone does it (`src/patches/target-camera.ts`,
`blob/target-camera.c`): the ease's read of +0x80 becomes a call through
game hook 8's shared stub, which the blob answers with the yaw to the
target (or lets the game's read go on). The game then turns to the monster
as smoothly as it turns behind the hunter, and nothing of the game's
fights it: the recentre and the D-pad still write +0x80, and the blob
reads the buttons the camera sees. The game's own read is two words in the
projection update that the field of view patch leaves unreached, so this
always goes in with the camera's EBOOT patch.

## Photo mode

`camera.photoMode` (Modifications → Camera in randomfu's web app), and the
Photo mode setting in Whetstone's START menu entry (The START menu entry,
below). In a quest, hold L and R and press START: the game stops as it does
for its own pause, but with no dimming and no PAUSE box, the HUD and
Whetstone's HUD drawing go, and the camera is the player's. The stick moves it
along the ground as it faces, as fast as it's pushed; the D-pad turns it round
what it looks at (left and right orbit, up and down pitch); △ and × raise and
lower it, □ and ○ bring it nearer and further, L and R narrow and widen the
field of view, and SELECT puts it back where it started. START again ends it:
the camera, its field of view and the game go back exactly as they were, and
the buttons stay cleared until they're all let go, so the START doesn't open
the menu. The rain stays still round the camera, as everything else does. The
camera goes through walls and the ground. The option picks what a disc starts
with; the menu changes it in game, and the save keeps it (`photo_mode`). It's
blob code. It doesn't start in the village, online, with a menu open, while
the game is paused or the pad is locked (shops, dialogues).

Tried on EU in PPSSPP (2026-11-21), with input sent through the debugger:
entering stops the quest's clock, hides the HUD and doesn't dim; the stick orbits round the hunter as the scene draws again; SELECT
resets; START ends with the eye back to the bit and the HUD back, and the
menu stays shut; the game's own pause still dims. Not yet played by hand,
with a monster in view, mid-attack, or on JP (it builds; its code is found
by the same signatures).

What the game does (EU addresses):

- The save's byte `+0x6AF1A` is the pause. `isPaused(save)` (EU
  0x088567B4) is it not being 0; `pause` (EU 0x088567C8) sets it to 1 and
  stops the sound (single player only: the system's flag at
  `*0x08A631A0+0xF7A57C`); `unpause` (EU 0x0885683C) sets it to 4 and
  starts the sound again, and `game_task` clears the 4 the next frame.
  `noPause(save, mode)` (EU 0x0884FA5C) checks the game mode (`+0x2E`).
- `game_task`'s frame (EU 0x09A62640) runs the play update (hunters,
  monsters, and the camera's update, EU 0x08812BD0) only when not paused.
  Paused, it runs the HUD's update (so hook 0 still runs) and the dimming
  (EU 0x0885658C: the screen in black at alpha 0xA0), and skips the quest's
  frame (its clock). The HUD's update skips its layers 9 (the gauges, and
  hook 1) and 11 (the map, the item bar) when paused; layer 10 is the menu
  and the PAUSE box. Paused, ×, ○ and START unpause, and START opens the
  menu.
- The camera's update copies its eye and target to the renderer's (EU
  `*0x089CBBE4`) `+0x20`/`+0x30` and `+0xB40`/`+0xB50` and its field of view
  to `+0xC`; `look(renderer)` (EU 0x08815384) rebuilds the projection if
  `+0xC` changed and the view (`+0xB80`) from `+0xB40`/`+0xB50`. While
  paused nothing writes them, and the frozen scene draws from whatever view
  they hold.
- The stage's ambient effects have a manager (EU `*0x09A4F060`, set up at
  EU 0x088C3138) whose update (EU 0x088C33E8, in the play update) runs each
  effect's (a list at +0xA2E0, next at +0x14, the update at vtable +0x1C).
  The rain is one (type 0xD, at +0x18): a texture on a mesh at the camera.
  Its update copies the camera's position to +0x50 and scrolls the
  texture's layers (+0x7C and +0x88 on, at speeds from a table in its
  definition), which is the rain falling. Paused, the rain stays where the
  camera was, so turning away from there leaves none in view. Running its
  update with the speeds at 0 (tried live) keeps it round the moved camera
  and still. In a rainy swamp area the list held that and two animated
  textures (type 0x13, frame counters); the hunters', monsters' and attacks'
  effects are other managers'.

How Whetstone does it (`src/patches/photo.ts`, `blob/photo.c`): on the pad
hook, the blob calls `pause`, then sets the byte to 2. The dimming's first
eight words are patched to test the byte for 1 instead of calling
`isPaused` (the frame set-up rearranged round the test), so 2 pauses
without dimming; with the byte at 2 the game's own unpause buttons do
nothing, as the HUD tests for 1. Each frame the blob clears the pad's
buttons and centres the stick, sets the pad's input lock (`+0x17`), moves
its own camera from the real buttons and writes the four vectors and the
field of view before calling `look`, then runs the update of each ambient
effect of the rain's type and puts its scroll (+0x64 to +0x94) back after,
so the rain follows the camera without falling; the other ambient effects
aren't updated. Ending writes back the 16 words and the field of view it
kept, calls `look`, puts back the camera angles the rain's effects keep
(+0x60, so the game's next update doesn't scroll them by the photo
camera's turn), lets the input lock go, and calls `unpause`; the buttons
stay cleared until every one is up. If the game leaves the pause by itself
(the byte isn't 2), or the renderer or pad goes, photo mode ends too.

## Quest end

Once a quest is completed, the hunter has two minutes to carve, mine and
gather, and the player ends it when they like: the START menu's Abandon Quest
row, no use by then, is End Quest, which asks Yes or No (from No, as Abandon Quest
does) and goes on to the rewards. The menu opens on it, and a window under the top
right corner says "START End Quest" with the time left. It's on every disc with
the START menu entry, with no option; without the entry, the wait is the game's.
It replaced `quest.endWait` and the START menu's After a quest setting (Normal,
Short or Instant), which older settings may still carry (`RETIRED_OPTIONS`).

What the game does (EU addresses; JP's code is the same, 8 bytes earlier,
JP 0x0886B31C):

- The quest object (`*0x08A62C7C`; EU 0x09A05DC0 in a quest) runs a state
  machine once a frame (EU 0x0886B0E0, from `game_task`): byte +0 is the
  state, +1 the step within it, and +0x710 a countdown in frames (30 a
  second). +0x10 is the time left (90000 frames for 50 minutes).
- State 0 is the hunt. A quest that is completed goes to state 1. One failed
  by fainting (byte +6 set to 6, by the code at EU 0x0886F0F0) doesn't: state 0
  returns -1 and the game goes back to town its own way, so Whetstone doesn't
  change it. Nor does a hunt that runs out of time: a two-monster hunt showed
  "Time's up!" and stayed in state 0 (EU 0x0886F0A8 sets byte +6 and the game's
  state to 5). Running out of time has been seen to lead to state 1 on another
  quest, as it does in Treasure Hunting; which others is unknown. State 1:
  - step 0 (EU 0x0886B324) shows the end message and sets the countdown to
    150: the 5 s "Quest Complete" banner;
  - step 1 counts it down, then picks the wait from the quest's flags
    (+0x28): without bit 0x80000, 1800 frames (a minute) and "Returning to
    village in 1 min."; with it and without bit 0x200000, 600 (20 s) and
    "Returning to village in 20 secs." (gathering quests); with both, 600
    or 1800 as EU 0x08872B40 says. The messages are IDs 0x14 and 0x15 from
    the end messages' ID table (EU 0x089AC5A0). A Treasure Hunting quest
    (flag 0x10) ends with "Treasure Hunters Quest Time Up!" (ID 0x2E) and
    has its own message, "Deliveries possible for 20 secs!" (ID 0x1E): its
    wait is the time to deliver what the hunter carries;
  - step 2 counts that down, then state 2 waits for every hunter of the
    party (+0x110, at most 3 minutes; in single player at once) and the
    reward screen follows.
- The hunter keeps control through both countdowns: that is the time to
  carve and gather. Cutting both to a frame live (writing +0x710) went
  straight to a working reward screen.
- The START menu works through both, but Abandon Quest (its row 10) is greyed
  and refused: its list draw, select (EU 0x08849B6C) and run (EU 0x08849BCC) all
  ask EU 0x0884FA5C, which goes by the game's state (save `+0x2E`). Both of the
  menu's pages are full, so there's no row to add.
- The start of a quest has nothing like it: from departing to having
  control in base camp is about 4 s of loading and a fade, with no timer or
  intro behind it, and the trip back after the reward screen is loading
  too. Whetstone doesn't change them.

How Whetstone does it (`src/patches/quest-end.ts`, `blob/quest-end.c`), with
the EBOOT's steps as they are:

- On the quest frame hook, a quest in step 1 is moved on to step 2 with 3600
  frames left, so the two minutes include the banner's 5 s and the game's
  "Returning to village" message, which would give another time, never shows.
- With the HUD off the prompt can't show, so the quest isn't moved on: it gets
  the game's message and wait (a minute, or 20 s). End Quest still ends
  it. The game skips the HUD hook then, so the blob goes by when that last ran,
  and takes over if the HUD comes back during the banner.
- A Treasure Hunting quest isn't moved on: it gets the game's 20 s and its
  messages. It can still be ended early.
- Ending it leaves a frame of step 2, and the game goes on as when the time is
  up.
- End Quest is on the menu's hook (hook 8), which has the row's label, choosing
  it, its run and the menu's layer draw. Choosing it opens it as an entry, whose
  run is its question: Yes closes the menu and ends the quest, No and the back
  button go back to the list. The draw makes the game's call with no help message
  (HUD `+0x5FC`), and with the question up, in a menu state the layer draws nothing
  for (HUD `+0x57C` 2), so neither Abandon Quest's help nor its question shows; then
  it draws its own. An Abandon Quest question that was open as the quest ended is
  the game's to close.
- The menu keeps its cursor (HUD `+0x57D`) between opens. While the wait is on,
  it's put on End Quest whenever the menu is closed, as the prompt says, and then
  back where the player last had it, so the next quest's START doesn't open on
  Abandon Quest.
- The START menu doesn't pause the game here, so while it's open (HUD `+0x52D`),
  the game is paused (save `+0x6AF1A`, photo mode too) or a screen hides the
  gauges (HUD `+0x1194` bit 1: the red box's Account Item Delivery), the prompt
  is hidden. It's drawn in the gauges' layer, under the
  boxes' windows.

## Damage numbers

`hud.damageNumbers` (`total` or `split`), after World's damage numbers: each
of your hits on a monster, large or small, pops a number at the part it
struck, in the game's own font, made bold (printed twice, a pixel apart, with
its glyphs stretched an eighth wider) over a black drop shadow. It lands big
in a flash (bright yellow, or white for a coloured number) for three frames,
settles to its size in a few, then rises and shrinks away in a little over a
second; a weak point's number shakes as it lands. Bigger hits get bigger text.
The number is the health the hit takes: raw and element after the monster's
defense multiplier. It's white, or orange on a weak point: a melee hit whose
hitzone × sharpness is 0.45 or more (the test the game itself uses to pick its
bigger hit sparks), or a shot at a part whose shot hitzone is 45 or more.
`split` shows the element's share as a second, smaller number beside it, in
its colour: red fire, blue water, yellow thunder, cyan ice, magenta dragon. A
critical hit's number is one size (2 pixels) bigger and ends in a "!": it
slams in far bigger, squashes under its size, bounces back, strobes bright
yellow and red for six frames, hops up and comes back down, throws four "+"
sparks from its corners that fly out and shrink, and stays ten frames longer.
At 100 or more (the biggest text's hits) it ends in "!!", slams in 4 pixels
bigger and throws six sparks; it's otherwise the same, so big criticals stand
out without small ones losing theirs. The 100 is the whole hit's, element and
all, in either mode. At most four criticals throw sparks at once, as the
game's printer keeps 128 runs of text a layer a frame. Light sensitivity mode
holds the strobe at yellow. A negative critical's is light grey (`~C09`),
doesn't flash and sinks instead of rising. In `split`, only the raw number
celebrates, as a critical doesn't grow the element, but the two move together.
Other hunters' and Felynes' hits show nothing. The numbers are drawn with the
HUD, so they hide with it, under the map and the item bar. It runs as blob
code on the code loader (below) and only reads game state. Like monster
health, its code goes on every disc.

The option picks the mode a disc starts in, and the START menu entry
(below) changes it in game.

What it found (EU, and the same code on JP; `src/patches/damage.ts` and
`docs/code-loader.md` have the details):

- `game_sub` works out a hit in one function: raw (the attack's power ×
  motion value × hitzone × sharpness × the hunter's attack multiplier)
  plus the element's share, added to the monster's damage for the frame at
  its part (`+0x3B8`, an s16 per part). The monster's update takes that
  times its defense multiplier (`+0x384`) off its HP. A game hook on the
  call right after (the status buildup) hands the blob the hit.
- A melee hit's quality (hitzone × sharpness: 3 at 1.0, 2 at 0.45, then 1
  and 0) is written to the attack (`+0x74`); the attack's `+0x28` flags
  say which element it carries.
- Affinity's roll is on the attack too (`+0x2B`: 0x80 a critical, 0x40 a
  negative one; see "Element by motion value" above). Fixed-damage attacks
  (type 0xB at `+0x1F`) never show one.
- The number goes at the hitbox's joint (a game function gives its world
  position), put on screen by the game's projection with the camera its
  name tags use, and printed with the code-aware print at the size set in
  the printer (`+0x12C`, `+0x12D`).

Not yet tried in game: any of it. Then, in particular, the text's size and
spacing at sizes other than the game's 14 pixels, how the bold and the
black shadow (`~C01`, unused on the HUD by the game) look, the clock's rate
(numbers age by the quest clock, taken as about 30 ticks a second).

## The START menu entry

START opens the game's menu, in a quest or in the village, and its last
entry (on its second page, where the game keeps a greyed `--------`
placeholder) is now **Whetstone**: a window of settings that can be changed
in game, drawn like the game's Options with the setting's help to its left:
monster health (Off, On map, Always), damage numbers (Off, Total, Split),
attack hitboxes (Off, On), screen ratio (16:9, 16:10, 3:2, 4:3, 18:9, 19.5:9, 20:9, 21:9, 32:9),
field of view (Normal, Wide, Wider, Widest), camera distance (Normal, Far,
Farther, Farthest), camera tilt (Steps, Slow, Smooth, Fast), the target
camera (Off, Tap, Follow), its mark (Off, On), photo mode (Off, On), the
helmet (Shown, Hidden) and the hunter silhouette (Off, White, Blue, Green,
Gold, Red). The disc's Whetstone version is at the right end of its title bar.
Up and down pick a setting; left, right and × change it; ○ goes back to the
menu and START closes it. The choice is kept in Whetstone's save data, so it
lasts across saves and holds over the disc's mode, on discs from other seeds
too (`monster_hp`, `damage_numbers`, `hitboxes`, `camera_aspect`,
`camera_fov`, `camera_distance`, `camera_tilt`,
`camera_target`, `camera_mark`, `photo_mode`, `helmet` and `silhouette` in
`struct rf_save_data`).
Other Modifications can add their settings to the same window
(`rf_add_setting`, `blob/menu.c`).

What it found (EU, and the same code on JP; `src/patches/menu.ts` and
`docs/code-loader.md` have the details):

- The quest and village START menus are EBOOT code on the HUD object (12
  entries in pages of six, and 14 in pages of seven), the last a placeholder
  that's always greyed and refused. Game hook 8 takes their label, choose,
  run and draw calls for Whetstone's entry (`docs/code-loader.md`).

The menu entry has been played in PPSSPP on EU, in the village. The game's
help bar for the placeholder is empty, so the entry clears it
(`docs/code-loader.md`).

## HUD size

`hud.size` (`75` or `50`; "HUD size" in the START menu) draws the hunter's
panel and the item bar smaller in a quest. It's the same code as the minimap's
size (below): the HUD's calls to the panel (EU 0x0883F84C) and the item bar
(0x0883FD20) already go through `blob/ratio.c`, and what they draw flat moves
towards the part's own corner, (8, 8) and (472, 260).

- Text isn't drawn in the call but queued on the printer, which keeps each
  string's place, glyph size and line height (12 bytes: x, y, width, height,
  colour, line height, characters) and each button icon's place and size (8).
  After the call the blob shrinks what it queued. Narrow characters step half
  a glyph in whole pixels, so a string's width is only near the size asked
  for; it keeps its middle, so an item's name stays centred on its plate.
- What the panel's routine draws elsewhere keeps its size: the names over the
  world, a bowgun's scope and the shots in it. The loaded shots in the panel
  shrink with it.
- Features that draw on the HUD hook are inside the panel's call. The monster
  health, Vitals and comrade gauges sit under the name plate, so they shrink
  with it. Damage numbers and the quest end's prompt wrap themselves in
  `rf_ratio_full`, the pact's window in `rf_ratio_middle`, and the target
  mark, the gathering cue and the hitboxes are covered by `rf_ratio_about`
  and `rf_ratio_hold`.
- The shrunk parts' vertices, the minimap's too, become floats, so they keep
  fractions of a pixel. Rounded to whole ones, the health gauge's fill sat half
  a pixel below its frame at 50% and was too thin at 75%, plain to see on an
  emulator that renders at several times the PSP's resolution. They need more
  room than the game's own, so the blob keeps 16 KB for each of the display
  list's two buffers, of which a quest's HUD takes about 6, and what doesn't
  fit stays whole pixels. Each flat block of the game's sets a base and an
  address for its vertices, and both are changed. The game writes the whole
  data cache back before it starts the list. A textured sprite's coordinates are
  floats too, 3/16 of a texel in from its edges: where an edge fell on a
  pixel's middle, the pixel came from the next sprite on the sheet. Text keeps
  whole pixels.
- Textures keep their filter (nearest), so 50% is hard to read at the PSP's
  own resolution; an emulator rendering at 2× or more has the pixels for it.

## Minimap size

`hud.minimapSize` (`75` or `50`; "Minimap size" in the START menu) draws the
quest's minimap smaller, with its top right corner where it was. It's part of
the code that keeps the HUD's shape on another screen ratio
(`src/patches/ratio.ts`, `blob/ratio.c`; Camera, above), which already has
what it needs: the HUD's two calls to the minimap (EU 0x0883FBB4, 0x0883FD18)
and every flat draw made during them.

- The minimap's routine (EU 0x08842EE8) draws the map 152 × 152 at (316, 32),
  in the normal view and the zoomed one (□). Its icons, the hunter's arrow,
  the monsters' marks and an owned Survey's points are drawn in the same
  call, as "through" vertices with s16 positions; it prints no text.
- While a call runs, each vertex moves towards (468, 32) by the size, then is
  squashed for the screen ratio like the rest, so the two work together. At
  100% on a 16:9 screen nothing is touched.
- The map's texture keeps its filter (nearest), so at the PSP's own
  resolution a smaller map drops pixels; an emulator rendering at 2× or more
  shows it whole at 50%.

## Attack hitboxes

`hud.attackHitboxes` shades, in translucent red, every monster attack that can
hit the hunter right now: each sphere and capsule filled in where it falls on
screen, with the HUD's translucent fill in strips 2 pixels tall. It shows
exactly what the game tests against the hunter, frame by frame, so an attack's
shading appears when it becomes able to hit and goes when it stops. (A first
version drew opaque red outlines with the HUD's line routine; they were too
loud.) It runs as blob code on the code loader's HUD hook (below) and hides
with the hunter's gauges. Like monster health, its code goes on every disc:
the option picks whether a disc starts with it on, and Whetstone's START menu
entry (above) turns it on or off in game.

What it found (EU and JP; `src/patches/hitboxes.ts` has the details):

- Attacks are attack objects in a list behind a `game_task` global. Each
  frame `game_sub` tests those whose `+0x14` is 2 against the hunters, one
  shape at a time: the hurtboxes' 0x28-byte records, placed on the owning
  monster's joint matrices (`*(m + 0x190) + joint × 0x250 + 0xD0`) and
  scaled by its model scale. Projectiles carry their own two points
  instead.
- The camera's view matrix and the 3D projection sit in the renderer, at
  `+0xB80` and `+0xC00`. The GE itself never sees the view: the game
  multiplies it into every model's matrix.
- The HUD has a translucent fill (the Hunter's Pact shades the screen
  with it), and an opaque line routine next to the gauges' fill.

Projected from savestates of a Yian Kut-Ku fight, the fireball's shape
sits on the fireball and the monsters' hurtboxes on their bodies. Not
drawn: shapes the monster's own code places (joint 0x7D), and hunters'
attacks. The outline version was played on the EU disc in PPSSPP and worked; the
shading hasn't been played yet, nor JP.

## Hunter silhouette

`hud.silhouette` (`white`, `blue`, `green`, `gold` or `red`; "Hunter
silhouette" in the START menu) shows the player's own hunter in a quest where
a monster, a wall or anything else solid hides them, as a flat shape in that
colour. It's meant to be subtle: the colour is 19% of the mix (`ALPHA` in
`blob/silhouette.c`), and a hunter in plain view is drawn exactly as the game
draws them. Other hunters and Comrades have none, and photo mode's pictures
go without. Like attack hitboxes, its code goes on every disc, and the START
menu turns it on or off.

- Only what's 60 units or more in front of the hunter counts as hiding them,
  so the ground and grass at their feet don't tint them.
- Grass, water and effects are drawn after the silhouette, over it.
- The hunter's meshes go through the GE three times instead of once while it's
  on, so it costs about as much as two more hunters in the quest. How that does
  on a real PSP isn't known.

How it draws is in `docs/code-loader.md` ("Hunter silhouette"), and what it
found in the game in `src/patches/silhouette.ts`.

## Poogie's luck

`poogie.enabled` (Modifications → Poogie in randomfu's web app, on by default;
always in on Whetstone's discs).
Pet Poogie at home before a hunt: if it lies down happily, every carve,
capture, break and quest reward in that hunt rolls twice and keeps the
rarer entry. Poogie remembers how often it's been happy: after 50 happy
hunts on a save it rolls three times, after 200 four. A tumble gives
nothing.

What the game does (EU and JP):

- Petting Poogie (`lobby_task`) sets save event flag 0x1AC when it lies
  down happily and 0x1AB when it knocks the hunter over; the hunt's return
  to the village clears both. The flags are a bit array at save `+0x508`.
- Carves, captures and breaks all draw from one weighted picker in the
  EBOOT (`(chance, item[, quantity])` entries, ending at 0xFFFF). The quest
  rewards roll the same way, inline, in the reward roll.

How Whetstone does it (`src/patches/poogie-luck.ts`, `blob/poogie.c`):

- It's blob code on the code loader. The picker's first two words jump to a
  stub (game hook 5) that calls the blob's `rf_hook5`. The
  quest rewards' inline walk is replaced with a call to the picker, keeping
  a list's forced first entry, so they get the luck too.
- The blob counts each happy pet and each tumble once, on the frame its flag
  goes from clear to set, in Whetstone's save data: the last Guild Card slot,
  at the same save offset on every disc, so the count carries over to discs
  from other seeds and settings (`RF_SAVE_DATA`, `blob/rf.h`). Its first word
  stays 0, so a disc without the loader sees an empty Guild Card slot there;
  that game can still write a 96th card over it or clear it when it compacts
  the cards.
- `?poogie-test` in randomfu's web app's address (`apps/randomfu`) builds a test disc where a happy
  pick rolls 1025 times, all but guaranteeing the rarest entry.

The luck was confirmed in game on carves and quest rewards when it was
patched EBOOT code. Not yet tried in game since it moved into the blob,
nor the counting.

### Poogie's Pen

With `guild.perks` on too, the Guild perks chart has an island for Poogie,
south-east of the Guild Hall: eight perks that make the luck stronger and
more frequent, each opened by **Bonded**, the hunts cleared after a happy
pet. Bonded counts at the rewards, once a cleared quest, so an abandoned,
failed or timed-out quest adds nothing; a save that already counted happy
hunts starts Bonded from that count, once. At four hunts an hour the island
opens after about 40 hours of petting before every hunt, and its keystone
after about 250.

| Perk              | Bonded | Guild Points | What it does                                                                  |
| ----------------- | -----: | -----------: | ----------------------------------------------------------------------------- |
| Poogie's Pen      |    150 |       22,500 | A lucky pick rolls once more                                                  |
| Belly Rub         |    200 |       30,000 | A tumble brings luck too, a roll less than a happy pet                        |
| Rare Scent        |    250 |       37,500 | On a lucky pick, the list's rare entries (as Fortune names them) weigh double |
| Lingering Luck    |    300 |       45,000 | A happy hunt's luck carries to the next cleared hunt                          |
| Faithful Friend   |    350 |       52,500 | A hunt cleared after a happy pet counts twice for Bonded                      |
| Gentle Hands      |    400 |       60,000 | The pet's happy moment lasts three times as long: let go from 8 to 10 seconds |
| Truffle Hunter    |    600 |       90,000 | A lucky pick rolls once more again                                            |
| Poogie's Devotion |  1,000 |      150,000 | Every hunt is lucky, petted or not                                            |

So a lucky pick rolls up to six times. A 3% entry comes up 3% of the time
without Poogie, 11.5% with four rolls, 16.7% with six and about 30% with
Rare Scent as well. A monster's Fortune perk stacks with it.

What the game does (EU):

- A pet is a timing game, not a roll. The hunter's pet action (`lobby_task`,
  hunter action 0x1F, the action byte at `+0x299`, its step at `+0x1D5`)
  counts frames at `+0x698` and ends when the hunter lets go (×) or the
  count reaches 300: under 260 nothing happens, 260 to 279 Poogie lies down
  happily, 280 or more it knocks the hunter over. At 30 frames a second
  that's a 0.7-second window at 8.7 seconds.
- After a happy pet or a tumble the house won't let the hunter pet Poogie
  again until the flags clear, so there's one outcome a hunt.
- The only place the flags clear is `game_task`'s return to the village,
  which a cleared, failed, timed-out or abandoned quest all pass through.
- The local hunter is `hunter(*hunters, save[0x28])`, an EBOOT lookup.

How Whetstone does it:

- The perks are found in the chart by name and owned by a bit each in
  their own byte of Whetstone's save data (`poogie_perks`, `blob/rf.h`),
  not the chart's perk bits, so they don't count against its 256 perks and
  can move in the chart; `blob/poogie.c` reads them, and
  `blob/perks-poogie.c` sells them and asks `poogie.c` which it can do.
  Bonded and Lingering Luck's carry are new fields at the end of the save
  data. Bonded counts on the rewards hook, which runs only for a cleared
  quest.
- Gentle Hands: each frame, before the action runs, the pad hook rewrites
  the hunter's count so that the frames from 240 to 299 pass through the
  happy 260 to 279 at a third of the speed, and later frames 20 behind. It
  acts only while `lobby_task` is loaded (a word of the pet action reads as
  it should) and the local hunter is in the pet action's counting step.
  The pet action is found by its code and its place in the hunter's action
  dispatch, the lookup by its calls in the EBOOT; if they don't match,
  Gentle Hands shows "Not in yet" and the rest go in.
- `poogieBonded` in `runWhetstone`'s options builds a test disc where Bonded
  starts at least that high, to try the island without the hunts.

Not yet tried in game.

## Elite monsters

`elites.enabled` makes some large monsters elites, in the spirit of
World's Tempered and Sunbreak's Afflicted monsters. Each large monster
rolls once, when it shows up in a quest, at `elites.chance` percent (12 by
default), so the quest board never tells and a retried quest rolls again.
It runs as blob code on the code loader. An
elite:

- has half again its health (at most 32767), and hits 30% harder;
- moves 10% faster: its animations run 10% faster, except during moves
  that set their own speed;
- pauses less between moves: it stands in its idle at most 20 frames
  (two thirds of a second) before its next move, where the game would let
  the idle loop run out (Tigrex's three seconds). Monster aggression's cap
  applies too, and the shorter one wins;
- recovers and turns faster: past a move's last hit, and all through a
  turn, its animations run 50% faster (Monster aggression's, the faster
  one winning);
- enrages after 60% of the damage it would otherwise take, and stays
  enraged half again as long (monsters that don't enrage skip this);
- follows you: when it's after you and you go into another area, it leaves
  at once and walks into yours (a bit quicker than usual) instead of off to
  an area of its own, and its engagement doesn't run out while you're apart;
- is 15% bigger than the quest made it (at most 250%), which the Guild
  Card doesn't record: its size records stay what the quest rolled;
- has a faint crimson pulse: its hide turns a little redder and darker
  every five seconds or so, and back. Other monsters of its species keep
  their colours.

Each elite in a quest adds a draw to the main reward (on top of what's
there, so the Hunter's Pact's extra draws stay: the pact offers only draws
that fit in the game's 9, so where both don't, it's the elite's that's
lost) and half the quest's zenny and points again; the first also makes
the main reward's rarer items (those below the average chance) half again
as likely. The rewards
grow when the elite shows up, so they're paid on completing the quest
whether or not the elite was the target.

Health and attack go through the monster boosts the Hunter's Pact
shares (`blob/monsters.c`), so the two compose, and all of it multiplies whatever
the quest ends up with, so it stacks on randomfu's
`monsterStats` and `questMonsters`.

What it found (EU, and the same code on JP; `src/patches/elite.ts` and
`docs/code-loader.md` have the details):

- The attack multiplier a monster's hits use is cached at `+0x380` (f32):
  the quest's stat row times its rage multiplier, written at spawn and when
  rage starts and ends.
- Rage: a species' parameters hang off its `game_task` table entry
  (`+0x1AC`): the meter's threshold, the rage's length, its speed, attack
  and defense multipliers, and the meter's gain by health left. A monster
  copies the threshold to `+0x570`, fills its meter at `+0x56E`, and when
  it's full enrages: bit `0x20` of `+0x638`, with `+0x56C` frames left.
- A monster's animations run at `2 × +0x4B0 × (100 + +0x769) / 100` each
  frame: `+0x4B0` is the move's speed (rage sets it too) and `+0x769` a
  bonus in percent some moves set and a change of move clears.
- Size is `+0x274` (percent), turned into the model's scale by a
  `game_task` function the game itself calls when a monster grows.
- Each monster has its own copy of its model's materials (`+0x58`), which
  the renderer reads every frame: diffuse, alpha and ambient colours per
  mesh.
- The reward screen draws the main reward table (kind `0x8000`) as many
  times as its byte `+3` (the quest file's "draws"), plus Luck skills', and
  picks each item by weight. It reads the quest file in memory, so the
  blob changes it there, and puts it back if the next quest finds it
  unread.

Not yet tried in game.

## Hunter's Pact

`pact.enabled` (Monsters → Hunter's Pact in the web app) offers pacts at the
start of every quest, as Hades' Pact of Punishment does: penalties taken
for rewards. In base camp the screen darkens and three cards open above the
rest of the HUD, under the hunter's gauges, each in the frame of the game's
"item received" card, between a strip with the title and what the quest
pays and a strip to seal. A card is a pact drawn at random: its reward's
icon large in a slot (an item or piece of equipment with its own, as the
pouch and equipment box show it at twice the size; zenny the game's coin
icon, Tigrex Coin's in gold, and more quest rewards its "?", item 883's in
white; item IDs are the same on every disc), the reward's name, a
rule, and the penalty in soft red. Text too long for a card breaks into two
lines where its phrase does: after a colon or comma, else before a value
("Monsters' attack" over "+60%"). Left and right (or the stick) go along
the cards, round from one end to the other, and from the bottom strip to
the end they face; up and down go from any card to the strip, and from the
strip back to the card last left.
The cursor is a pulsing yellow frame that lifts its card; the disc's confirm button (Cross on EU, Circle on JP) takes
a pact, which warms its card to red, ticks its box and turns its reward
yellow, or puts it back. The bottom strip seals them ("Hunt without a
pact" with none taken). The menu's sounds play as the cursor moves and a
pact is taken or put back. Sealing lets the cards not taken fall away,
lifts the taken ones and sends a gleam across each in turn, a chime each;
the text goes, the frames fade, and the window closes about a second
later (any button closes it at once); "Hunt without a pact" closes it
straight away. While the window is open the game is paused, so a monster
beside the hunter's start waits too: the pact uses the game's own pause, as
photo mode does (with the same patch, so without its dimming; "Photo mode"),
and the gauges, map and item bar are hidden until it closes. It also holds
the game's input lock, as shops and dialogues do. The window waits about
half a second into the quest, until the quest file is loaded. Penalties last
the quest; the next one draws again. Once sealed, the pacts taken (each
penalty, then its reward after a ★, as the window showed them; text can't
show the item icons) take the place of the quest's description, in every language, so the quest's info (Start, View
Quest Details, page 4, "Quest Details:") shows them for the rest of the
quest. Page 3's fail conditions have room for one more line only.

| Penalty                              | Weight |
| ------------------------------------ | ------ |
| Monsters' health +30% / +60% / +100% | 1/2/3  |
| Monsters' attack +30% / +60% / +100% | 1/2/3  |
| Half the time                        | 2      |
| One cart: a faint fails              | 3      |
| No supply box                        | 1      |
| Frail: health capped at 50           | 2      |
| Weary: stamina capped at half        | 1      |
| Dull blade: a colour lower           | 2      |
| Brittle blade: twice the wear        | 1      |
| Deliver 50% more / twice as many     | 2/3    |
| Hunted: monsters follow you          | 2      |
| Unseen: being noticed fails          | 2      |

Hunted keeps every large monster in the quest after the hunter: it knows of
them without seeing them, comes to their area, quicker on the way, and stays
while they're there. Base Camp is safe, from elites that follow too. A
monster that hasn't reached them in a minute and a half (an area it can't get
into) leaves off until they change area. It isn't offered on a map that's only
a camp and one area, nor against the fortress siege monsters.

Unseen fails the quest, as time over does, the moment a large monster knows
of the hunter, by sight or a hit. It's only offered where the quest is won
without one: a delivery (not a gathering quest) or a slaying of other
monsters, with a large monster about, starting in Base Camp, on a map of
more than a camp and one area. No window holds it with Hunted, monsters'
health or attack, or Capture or nothing.

Two of the same kind (health +30% and +60%) are never offered together,
and only penalties that mean something for the quest are, read from the
loaded quest file: monster penalties need a large monster in the quest,
delivery ones a delivery whose item isn't in the supply box (they raise
the number to deliver, rounding up, and the goal line shows the new one),
and half the time isn't offered on the
gathering quests, which time over wins. No supply box empties the box of
everything but the quest's key items (the Paw Pass Ticket and Limited Paw
Pass, Ballista S and Cannon S, and any item its objectives ask for), both
the quest file's list, the kept items moved to its front, and the copy the
game hands out (the save's reward box, all 32 slots, where EU 0x08851078
copies the list when the quest loads); it isn't offered on
the gathering quests or Treasure Hunting (quest type 16), whose tools come
in the box, nor where the box holds only key items, nor where
the game hands out supplies later (header +0x46, SupplyCond) and the box
holds a key item, since moving it up the list could change which part
comes later. The blade pacts (Dull and Brittle
blade, and Broken blade below) are only for a Blademaster, and never two
in a window. So a gathering quest draws from one cart, frail and weary,
and the blade pacts.
Each penalty's weight picks its reward:

| Weight | Rewards                                                       |
| ------ | ------------------------------------------------------------- |
| 1      | zenny (half), quest rewards +1, 3 to 10 of a common item      |
| 2      | zenny (as much), quest rewards +2, 2 to 5 of an uncommon item |
| 3      | zenny (twice), quest rewards +3, 1 to 3 of a rare item        |

Zenny is a share of what the quest pays, but at least a set amount for its
rank, so quests that pay little are still worth a pact. The window shows
the amount:

| Rank | Zenny at least (weight 1/2/3) |
| ---- | ----------------------------- |
| Low  | 600 / 1200 / 2400             |
| High | 2000 / 4000 / 8000            |
| G    | 4000 / 8000 / 15000           |

A piece of equipment is worth several hunts' materials, so it's rolled for
first, at odds of its own (`piece_percent`), by the penalty's own weight,
which Master's Due doesn't raise. A window has one piece at most:

| Weight      | 1   | 2   | 3   |
| ----------- | --- | --- | --- |
| A piece     | 1%  | 3%  | 20% |
| With Armory | 2%  | 8%  | 25% |

Otherwise items come up twice as often as zenny or quest rewards. No two
pacts in a window pay zenny or quest rewards alike (the jackpot below aside,
which pays zenny on top of its item), or give the same item. Where the quest
has no item left of a pact's grade, it pays one of the grade below's, twice
as many. No doubling passes the item's `demandCaps`.

A piece comes from the hunted monsters' own parts, from the rest of what the
quest gives, or from every piece that fits, weighted 70, 30 and 10 (`from`);
where a card's choice has none, the next takes its place. A piece the hunter
already has (the same one in the equipment box, worn pieces included) weighs
a tenth of a new one (`HAD_ODDS`): it's in one card's draw in 10, so once
every piece for the quest's stars is owned, pacts mostly pay something else.

About one window in 10, on a quest with a large monster, the last pact is
a jackpot, its card edged in gold with a gleam crossing it and its penalty
in bright yellow, drawn from those that fit
the quest:

| Jackpot                        | What it does                                                                                                      | Zenny (×, floor) | Rare item | Leaves out      |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------- | ---------------- | --------- | --------------- |
| Glass: 1 health, a faint fails | health (its red part and maximum too) held at 1, so any hit, heat or poison faints; and one cart                  | 10×, 100%        | ×5        | One cart, Frail |
| Lost pouch: items to the box   | everything in the pouch goes to the item box when it's sealed (onto its stacks, then free slots), as if left home | 8×, 80%          | ×4        |                 |
| Bleeding: health drains to 1   | a point of health every two seconds, down to 1 (never a faint); no red health to win back                         | 7×, 70%          | ×4        | Frail           |
| Capture or nothing: no kills   | killing a large monster loses the jackpot; only where every large monster can be captured                         | 6×, 60%          | ×3        |                 |
| Exhausted: a quarter stamina   | stamina held at a quarter (Weary, worse)                                                                          | 5×, 50%          | ×3        | Weary           |
| Broken blade: red sharpness    | sharpness held at the top of red, so most hits bounce; only for a Blademaster                                     | 10×, 100%        | ×5        | Dull, Brittle   |

Each pays an item of the rank's hardest grade, that many times what a hard
pact gives (Rathalos Plate ×5 rather than ×1 for Glass, at most 99), and
that many times the quest's zenny, at least its share of 30000 / 100000 /
200000 (Low / High / G), up to a reward of 999999 (six digits, as much as
any disc quest shows; another zenny pact taken with it stays within that
too); only zenny where the rank's pool has no such item. No other pact in
the window gives its item.

Every jackpot also asks for no faints, and pays for speed (neither the
window nor the quest's details spell this out):

- A faint while the quest is under way loses it whatever one cart does: the
  item isn't paid and its zenny comes off the reward and the faint's
  penalty. A faint after the quest is completed (the banner and the wait
  after it) costs nothing.
- When the quest ends with time left, it pays its zenny again times the
  share of the time left since it was sealed: half the clock left, half
  again. A quest that times out gets none, nor a lost jackpot.

With `guild.perks` on too, the Guild perks' chart has a Pact
island ("Guild perks"), whose perks the pact reads as
it draws each window: zenny a quarter higher; jackpots one window in 8, in
6, or every window with a large monster; a jackpot outlasting the first
faint (its speed bonus goes instead); one more of an item or jackpot item,
one more quest reward draw; pieces more often; every pact a grade
up, a hard one paying twice (its zenny and items); □ to draw the chosen
card again once a quest, which with Gambler's Eye can turn up a jackpot at
the window's jackpot odds; and R to turn a card's reward to another kind
it could pay (never equipment, and not a jackpot's). The bottom strip shows □ and R where
they're owned, in place of the D-pad's hint. Completing a quest with a
pact sealed adds each kept pact's weight to the save's pact marks (a kept
jackpot 6, and one to the jackpots kept), which gate the island's perks. A
test build (`pactTest` in `randomize`'s options, `?pact-test` on the web
app) starts a save at 600 marks, 10 jackpots and 1,000,000 Guild Points, for
every pact perk.

The quest's state (its object's `+0` byte: 0 under way, 1 completed or
timed out, 2 rewards) tells the two apart. Capture or nothing's monsters are
those the disc's own quests hunt (`capturableMonsters`; elder dragons,
Akantor, Ukanlos and the like aren't); a kill is a large monster seen alive
whose health reaches 0, as a captured one keeps its health. The pouch and
item box are the save's `+0x43C8` (24 slots) and `+0x3428` (1000 slots,
item and amount, stacks of 99), the save file's offsets plus 0x4A0. In a
quest the game uses the hunter's own copy of the pouch, `hunter+0x568` on
EU (seen in a savestate), and the HUD keeps one more for the item bar, at
the HUD object's `-0x9A` (u16-aligned), so Lost pouch moves the items out
of all three, leaving in each what the item box has no room for. The
jackpot is offered only where the hunter's copy holds what the save's does
and the pouch isn't empty, and if they differ by the time the pact is
sealed, it's neither held nor paid; the HUD's copy (seen on EU) is changed only
where it matches too, with at least three filled slots, so a chance match
elsewhere isn't written over.

The blade pacts work on the hunter's sharpness (read from the code on the
EU and FUC discs):

- `hunter+0x10F2` (s16) is what's left; `hunter+0x60C` (s16) the bar's
  length, 50 × (SharpnessAmount + 3), 50 more or less with the Handicraft
  skills, within 150 to 450 (EBOOT EU 0x088DAAA0). The hunter's reset, at
  the quest's start and after a cart (game_task EU 0x09A65398,
  0x09A65678), sets the length and fills the bar.
- A hit's wear goes through game_task's `sharpen(hunter, amount, flag)`
  (EU 0x09A67E68): Razor Sharp halves it, its opposite doubles it, and
  the result is kept within 0 and the length.
- `level(hunter, sharpness)` (EBOOT EU 0x088DAB94, FUC 0x088DD4DC,
  `SHARPNESS_LEVEL_SIGNATURE`) is the colour: 0 for a gunner
  (`hunter+0x4E9`, the weapon's box type, isn't 5), else how many of the
  weapon's cumulative thresholds lie below it (0 red to 6 purple). Every
  melee hit asks it of the sharpness left, so writing that changes the
  damage at once.

Dull blade and Broken blade find the top of the colour below the bar's
best (Dull) or of red (Broken) by asking `level` (a binary search), then
hold both the length and what's left there every frame: a whetstone
sharpens up to it, and after a cart the game's refill is cut back. Dull
blade is only offered where the best colour is at least an eighth of the
bar (so a sliver of white doesn't make it free), and no blade pact on a
bar that's all red. A blade pact whose hunter can't be read when it's
sealed holds, and its penalty starts on the first frame the hunter can be
read. Brittle blade takes what the hits wore off since the last frame off again (never
below 0); a whetstone's sharpening isn't touched. Where `level` isn't found
the blade pacts aren't offered. A colour change the pact makes shows on
the HUD at the next hit, when `sharpen` next looks.

Rewards are paid only for a completed quest:

- zenny added to the quest's own (a faint costs the same share of the new
  reward as of the old);
- quest rewards as more draws from the quest's main reward table: the
  reward screen lists that many more of the quest's own rewards. The game
  draws at most 9 times, so quest rewards +N is offered only where all N
  fit (+3 on a quest that draws 6 times or fewer);
- items in the reward box, after the quest's own, on the reward screen;
- equipment in the equipment box's first free slot.

Items are the quest's own: something its large monsters carve, capture or
break for at its rank, or that its own reward tables give, as randomfu's
shuffles left them on its discs (a Tigrex hunt pays Tigrex parts, not Kirin or Velocidrome ones).
The blob reads the quest's large monsters and reward tables from the loaded
file, marks those items (`tie_quest`, from `rf_pact_drops`: each species'
drops by rank), and offers one of them. The pool (`tiedItems`, whatever
rank an item is first found at) holds every item any quest at that rank can
be tied to; the blob picks this quest's own, and only those. Where the
quest has none for a grade, nor for the one below, it offers no item reward
at all, never another quest's item and never one no quest is tied to.

On a gathering quest (any delivery, header `+0x4C` 2), the quest's own are
what its gathering points give instead: `tie_gathered` reads the points of
every area (header `+0x1C`, an offset an area; the map's areas are
`rf_pact_areas`) and the item tables they use (`+0x24`). Ten cards in 11
pay only those items, and equipment made from them with no monster's parts;
the rest can pay anything the quest is tied to, its large monsters' drops
included. No gathering point in High or G Rank gives much as rare as a
monster's plate, so a hard penalty there pays a pile instead: 4 to 10 of
something gathered, worth at least a third of the grade's value
(`PILE_AMOUNTS`; Firecell Stone ×7, Mellanje Ore ×10). Only gathering
quests pay those. Its jackpots pay a gathered item too, of the middle grade where
none is in the hardest. On the FUC disc every one of Low Rank Tigrex's parts
is in the pool, and none of its hunts offers another monster's.

Equipment comes from the quest's rank (Low, High or G), drawn per seed on
a randomfu disc (one fixed draw on Whetstone's own, `pactFeature`):
weapons and armor of that rank's rarities (armor both sexes can wear). The
pool holds 3 pieces for each quest made from its own materials (10 for a
gathering quest), or all there are (`relatedPieces`), and at least 12 of
each rarity, whatever they're made from. Those 3 are ones whose recipes take
most from the quest, and made from its monsters' own parts where there are
enough. A monster's own parts are what at most two species drop at the rank
(`ownParts`, marked in `rf_pact_drops`): Rathalos Scale, not Monster Bone+.
A piece that takes several monsters' parts is the one's it takes most of. A
slaying of
something else isn't about a large monster that happens to be there. A piece is made from a hunt's
materials when its crafting or upgrade recipe, as randomfu's shuffles left
it, takes something the quest's items are tied to (above) that at most a
tenth of the rank's quests give: Tigrex parts count, ores and bones half the
board pays don't. It's a gathering quest's when its recipes take something
the quest's points give and nothing only monsters drop. Each piece carries
up to 2 such materials for hunts and 2 for gathering quests, marked
(`rf_pact_materials`), which the blob checks against the quest's. The few hunts with nothing made from what they give offer any
piece that fits.

A piece also has to fit the quest's stars: the
quest's place among its rank's star levels on the disc is its place among
the rank's rarities (Low 1-5, High 6-8, G 9-10), and a piece is that
rarity or the next. On the FUC disc:

| Rank | Stars: rarities                             |
| ---- | ------------------------------------------- |
| Low  | 1-2★: 1-2, 3★: 2-3, 4★: 3-4, 5★: 4-5, 6★: 5 |
| High | 6-7★: 6-7, 8★: 7-8, 9★: 8                   |
| G    | 9-10★: 9-10, 11★: 10                        |

So a hard penalty on a late quest never pays a starter weapon (Absolute
Power, Low Rank 5★, once offered Hunter's Dagger+, rarity 1).

An item's grade is what it's worth, by the item table's price (the
general store's for what it sells, and on the same scale for materials:
Iron Ore 600, Rathalos Plate 48500). Each grade aims at a value per rank,
and an item is in it if some amount within the grade's range comes within
60% to 160% of that value. So a hard penalty never pays a pile of
something cheap (but for what's gathered on a gathering quest, above), and a light one never a plate. An item can be in more
than one grade, in different amounts. Items with no price (supplies,
Commendations) or that don't stack (eggs) are never rewards.

No item reward, a jackpot's pile included, gives more than a third of what
every crafting and upgrade recipe on the disc needs of it (after randomfu's
recipe shuffles; at least 1), so a niche material never comes in a pile that
covers every craft it's for: Lost Umbrella, which seven light bowguns need
15 of, comes at most 5 at a time (a jackpot once gave 12). An item that
can't come in enough for its grade within that isn't in the grade. Items no
recipe needs (they only sell) have no such limit.

| Rank | Value (grade 1/2/3)     | For example                                               |
| ---- | ----------------------- | --------------------------------------------------------- |
| Low  | 3000 / 10000 / 35000    | Iron Ore ×5, Rathian Scale ×2, Rathalos Plate ×1          |
| High | 12000 / 40000 / 120000  | Carbalite Ore ×2, Rathian Carapace ×2, Rathian Ruby ×1    |
| G    | 40000 / 120000 / 360000 | Eltalite Ore ×3, Hvy Rathalos Shl ×2, Fatalis Evil Eye ×1 |

Sealing with nothing taken ("Hunt without a pact") changes nothing at all. It
runs as blob code on the code loader ("Code loader"), and it works alongside
monster health. The shade, windows, cards, text and item icons are drawn with
the game's own routines (at most about 200 fills a frame, far below the HUD's
limit), and its sounds are the reward screen's menu sounds
(`findSoundExterns`, which also says which button chooses on the disc for the
controls' icon).

What it found (EU and JP; `src/patches/pact.ts` and
`docs/code-loader.md` have the details):

- The quest object (the HUD object `+0x1220`) holds the clock (ticks left),
  the reward zenny and a faint's penalty (a third of the reward on every
  disc quest), and the loaded quest file, whose supplies and delivery
  target the pact edits in place, and whose large monster tables and
  delivery say which penalties fit. The quest loader keeps the file when the
  same quest is taken again, so the pact clears its cache to have it read
  afresh.
- The quest's goals aren't read from the file once the quest is under way:
  when it starts, the game copies the file's two (header `+0x6C`, each a
  u32 of flags, 2 for a delivery, then the item or monster and the count,
  so a delivery's target is `+0x70` and `+0x72`) into the quest object,
  at `+0x728` with what's left and at `+0x738` as set (EU 0x0886E27C,
  FUC 0x0886E274). Every frame (EU 0x0886E36C, FUC 0x0886E364) it works
  out a delivery's left again as the count as set less what's been
  delivered, and the goal is met at 0; the quest's progress reads both. So
  the delivery penalties raise the count as set in the quest object, and
  the file's target to match. The header's `+0x28` pair (an item or a
  monster and a count, on some quests) isn't the delivery: no disc quest
  has its delivery's item there.
- The goal line is the quest's text, as the details are: each language's
  is copied with the new number in place of the old, in the digits it
  uses (ASCII on EU and FUC, full width on JP), and its offset pointed at
  the copy.
- The quest's text stays as offsets from the file's start in the loaded
  file (`header +0x60`, `src/game/quest-text.ts`), which the game adds to
  the file's address when it shows them (the info screen reads them each
  time it's drawn). The pact points each language block's details at its
  list in the blob. The info's four pages: reward, contract, time and zone;
  main monsters and special conditions; level, goal and fail conditions;
  client and details.
- The reward roll is handed the quest object and reads its reward tables
  through the pointer at its `+0x5C` (the elites' quest state is the same
  object), drawing the main table as many times as its byte `+3` says. It's
  called once, when a quest is completed, and fills the save's reward box
  (32 slots), which the reward screen shows; the pact adds its items after
  it (a new game hook). The equipment box is the save's `+0x548`, 12 bytes
  a slot.
- The HUD draws in layers 9 to 14, in order: its shapes in the layer in
  the HUD object's `+0x534`, the printer's text in 9 plus its `+0x12F`.
  The pact draws in 14, over the map and item bar. A second fill routine
  takes an alpha, which shades the screen. The print the card's window
  uses reads `~C` colours and `~B` button icons; the plain one doesn't.
- The pouch and item box draw an item's icon with one routine (EU
  0x0882E2C0) that takes the item and a size: its shape and colour come
  from the item table, the 16x16 sprite below 21 pixels wide and the 24x24
  one from there. A flag adds their overlays (ammo the gun can't load); the
  pact leaves it off. Another routine (EU 0x08831338) draws a piece of
  equipment's from its equipment box type and ID: the shape for its slot or
  weapon class, in its rarity's colour.
- Monster attack and defense are float multipliers (`+0x380`, `+0x384`)
  that the game sets again at spawn and when rage starts and ends; the
  shared `blob/monsters.c` scales them each time, and health once.

The pacts in the quest's info were first put in the fail conditions,
where they ran out of the box, so they go in the details.
Some quest starts crashed on the EU disc before the window showed (cause
not found yet); the pact now waits for the quest to settle and checks the
game's pointers before it reads or writes through them. Open: whether a faint takes the
quest's penalty off the reward and fails at 0 (one cart relies on it), and
which of the two stamina fields is the current one (Weary caps both).

## Key quests

`quests.keyLabel` marks key quests where you pick them: when the quest
counter's card (the Village Chief's, and likely the Guild's, which share
the code) shows a key quest, a yellow star (★) shows in the card's top right
corner, drawn as the card draws "CLEAR!!" in its top left. Key quests are
the ones a star needs cleared before its Urgent Quest shows. The quests
themselves and their titles aren't changed. It runs as blob code on the
code loader (below).

What it found (EU and JP (FUC), in `lobby_task.ovl`; `src/patches/key-quests.ts`
has the details):

- The card is drawn by one function (EU 0x09A8CA40), called from one place
  in the counter's draw step every frame it shows. It reads the shown
  quest from a copy of its board record at a fixed address (EU
  0x09B03F40), which a getter returns. Bit 26 of the record's quest type
  marks a key quest (77 records on the EU boards), bit 25 an Urgent Quest.
- It draws its lines with a print routine that draws text over a drop
  shadow, after setting the printer's glyph size. "CLEAR!!" is glyph size
  14, yellow over shadow colour 1, 8 pixels in from the card's left (the
  card's place and size and "CLEAR!!"'s are in a layout table). The star, the
  font's own ★ (the quest details show levels as "LV★★★"), is drawn the
  same way just after the card, 8 pixels in from its right, clear of the
  quest type centred on the same row.
- The two discs' card functions are the same words but for immediates, so
  it's found by its masked first words, and the routines, globals and
  layout by what it does with them. Both discs' text is UTF-8 (the quest
  details' "LV★" on FUC too), so the star is the same bytes on both.

Tried in PPSSPP on EU at the Village Chief with "Key Quest!" in the same
corner; the star itself hasn't been seen in game yet. Not yet tried: the
Guild's counters, and JP.

## Send All to Item Box

`rewards.sendAll` adds a row to the reward screen's menu after a quest,
between "Send to Item Box" and "End": Send All to Item Box sends every reward
the Item Box can take at once (the comrade's items too), as Send to Item Box
does one by one, and plays its sound. With nothing left in any of the rewards'
slots the screen ends, as End does. What doesn't fit, or can't go in the box,
stays, with the menu, to take or sell as before. Its help bar says so. It's
blob code (`blob/send-all.c`) on the pad hook and the START menu's hook, so it
goes in with the START menu entry; a disc whose loader only fits without the
menu leaves it out.

What it found (EU and JP (FUC), the same EBOOT code but for addresses and
the confirm button, × on EU and ○ on JP; `src/patches/send-all.ts` has the
details):

- The reward screen is EBOOT code on the HUD object, an update and a draw
  each frame of the results step. Its state is a byte (0 the menu), with
  the menu's row beside it. The rewards are 32 slots of item and amount in
  the save (16 for the Felyne comrade's items).
- Town runs the same screen (in `lobby_task`, likely for items it hands
  over, such as Trenya's or the farm's), telling the update and draw apart
  by their second argument, with a third list of its own. Town's is left as
  it is, three rows.
- The menu is a list window from a template only this screen uses, its
  labels game message IDs: three and a 0xFFFF a list. Making the quest's
  four rows (each list writes its rows with its row height, and the
  update's row count and the row the back button jumps to follow its second
  argument) and writing End's ID over the 0xFFFF gives a fourth row that
  reads and works as End; the blob renames the third and takes the confirm
  button on it. Without the blob, the disc has two End rows, and the last
  one's help bar shows the game's message for row 3 (row + 4), not End's.
- Sending an item is three EBOOT calls (can the box take it, add it, which
  returns what didn't fit, and mark it seen); the blob makes the same ones.
- The help bar takes the row + 4 as its message, which would give End the
  wrong text: the blob sets End's on that row and draws its own window for
  the new one.

The four rows would run into the time left below the window, so the rows
are 20 pixels high (from 22, and 24 for the comrade's) and the window 14
higher (town's window moves up with it). Whetstone checks on each disc that
the screen is only called with 0 or 1 for its second argument, from the
EBOOT and the overlays. Tried in PPSSPP on EU: the row, the layout, sending
and ending, and a town screen keeping its three rows. Not yet seen in game: the help bar's text on the new row and End,
and JP, which builds (its code matches) but hasn't been played.

## Reward screen categories

Baked into every disc whose EBOOT matches (no setting; four hook 8
calls). On the
quest reward screen, each occupied 22 × 22 slot's black background is tinted by
where the reward came from — blue **Quest** (main table `0x8000`), gold
**Bonus** (extra `0x8001`, conditional tables, Guild perks' Elder Hoard), green
**Capture**, orange **Break**, and purple **Pact** (Hunter's Pact) — and a
matching source label box with a colour swatch sits above the reward box beside
the Zenny box (`x = 216, y = 4, w = 140, h = 24`) for the hovered item.

What it found (EU; matched by signature in `src/patches/reward-colors.ts`,
blob `blob/reward-colors.c`):

- `rewardRoll` (EU `0x0886F894`) walks the quest's reward tables (`*(quest +
0x5C)`), always starting with `0x8000` (except Treasure Hunting quests), then
  calls `cap_break` (EU `0x08872444`) and selection-sorts slots `0..15` and
  `16..31` ascending by item ID. Hooking the per-draw `rand` call (`0x0886FEFC`)
  tracks main vs bonus draws; hooking `cap_break`'s `picker` call (`0x088725F4`,
  shared with `perks-fortune.c` when Guild perks are linked) reads `$s2`
  against the capture probability table (`0x089A7F74`, `+0x10` past the break
  table) to tell captures from part breaks; hooking `jal cap_break` (`0x08870044`)
  mirrors both selection sorts on the 32-byte category array right before the
  game sorts. Hoard and Hunter's Pact tag their post-sort slots via
  `rf_reward_tag`.
- `reward_grid` (EU `0x0882545C`) draws 32 black 22 × 22 cells (`0xe8 + col *
0x1c`, `0x2c + row * 0x18`), calls `0x08832b98(hud, 1)` at `+0x248`, then
  draws the item icons and cursor on top. Hooking `+0x248` draws the tints
  underneath the icons and the source label box when a slot is hovered, dimming
  in pouch-swap state 3 and skipping the Felyne comrade's and town screens.

## Improve pips

`smithy.improvePips` marks, in the box the smithy's Improve shows, each weapon
the hunter can improve right now with a small orange pip (3 × 3) in a dark
frame in its cell's top left corner. "Can improve" is the game's own test for
the list Improve opens on a weapon: at least one of the weapons it improves
into has every material in the pouch and box together, and the zenny. It's
blob code (`blob/improve-pips.c`) on the START menu's hook (a call in
`lobby_task`) and the pad hook, so it goes in with the START menu entry; a
disc whose loader only fits without the menu leaves it out. The weapon tree
replaces Improve, so the pips are left out of a disc it goes on.

What it found (`lobby_task.ovl`, from RAM on FUC with the picker open, and
matched on EU; `src/patches/improve-pips.ts` has the addresses):

- The box picker draws a page with `grid(object, cursor, flags, layout)`,
  from eight places. Improve's picker passes 0x410: 0x10 the equipment box
  (`save + 0x548`, 12 bytes a slot: used, type, u16 ID), 0x400 dimming all
  but weapons (types 5 and 6). The layout is a row of a table of s16s: the
  first cell's x, y, width, height and the steps to the next column and
  row (Improve's is 244, 32, 18, 18, 22, 20).
- The list of what a weapon improves into reads its row of the EBOOT's
  upgrade table (28 bytes: four materials, then five targets at +16; a
  melee section and a ranged one, which a ranged weapon only uses when a
  check says it has a row). A target is greyed out when a material falls
  short (`has(_, item, amount)`) or the zenny does (`afford(_, cost)`, half
  its price). The blob calls those same functions.

Which cells get a pip is worked out once a page and kept while the picker
shows: again for a slot that changes, and for the page when the zenny does
or the picker's been closed. Not yet seen in game.

## Weapon tree

`smithy.weaponTree` makes the smithy's Weaponcraft a weapon tree, laid out
as the website's weapon trees are, in place of its menu of Create and
Improve. × on Weaponcraft opens it and ○ goes back to the smithy's first
menu. It's drawn as the game's Create screen with its own routines: the title
bar, the zenny box, the list window with its green cursor bar and page
indicator (the class, 1 to 11), the weapons' icons and the window on the left.

- One class at a time (L and R change it), in the site's order. Roots are
  the weapons that improve from nothing, and the sibling class's that improve
  into this one (Great Sword and Long Sword, Sword and Shield and Dual
  Blades, Hammer and Hunting Horn, Lance and Gunlance), by rarity, dead ends
  last. Under each is what it improves into. A weapon with several parents
  sits under the first; under the others it's a dimmed alias row. One that
  only improves from another class's weapon (randomfu's any-type shuffle) is
  a root of its own class's tree.
- Last in a class are the Ancient and Rusted shards that make one of its
  weapons, each by its shard's name (whatever a randomfu disc's recipes ask
  for instead of the shard). Create has them as "??????", for 1,000z:
  the game picks one of three weapons when it's polished, and nothing else
  makes those.
- The d-pad moves, left folds a branch (or goes to the parent), right
  unfolds it (or goes to the first child); a folded branch has a yellow +.
  Each row has the weapon's icon in its rarity's colour, its name (green in
  the box, white when the hunter can make it now, grey otherwise, as the
  game greys its lists). Lines join each weapon to what it
  improves from; a name too long for its depth is cut (between characters:
  the JP discs' are two columns wide).
- The window on the left is set out as the game's weapon card: the icon and
  the name in its rarity's colour, then yellow labels with their values:
  attack, sharpness (the game's gauge, which counts the hunter's skills, with
  +1 or -1 after it when they change it), each element in green and any
  defence, then affinity, rarity and slots. An element's value and the
  affinity count the hunter's skills, as the card's do; the card has an
  element white when no skill raises it, the tree always green. At the
  window's bottom is what × would take, to improve the weapon or else to
  create it: the zenny on the left, the materials' icons on the right, each
  with a pip in its corner, as Improve pips marks the box: green when the
  pouch and box hold enough, red when short. Colour-blind mode has its own
  green and red for them.
- □ shows the weapon's info in place of the window on the left, the tree
  beside it a little narrower: the game's own info window (□ on the Create
  screen) and, under it, that screen's window of what the weapon takes, the
  zenny and each material by name with how many are in the pouch, how many in
  the box and how many it needs, grey when that's too few. Left and
  right turn the info's pages: the stats (with a Hunting Horn's notes, a
  Gunlance's shelling type, a Bowgun's reload, recoil and level), the
  description (with the shelling level), then the shots a Bowgun loads, or a
  Bow's charges and its coatings. Up and down go on to the next weapon,
  L and R change the class, × makes the weapon, and □ or ○ closes the info.
- × on a weapon the hunter can make opens the smithy's own "make this?",
  with the weapon's stats beside the one it improves from (or the one the
  hunter carries). Yes makes it and asks whether to equip it, as from the
  menus; either answer comes back to the tree, with the box and materials as
  they are now. Improving uses up a spare copy before the equipped weapon,
  one with no decorations first. ×
  on any other weapon plays the refusal sound, and says so when the
  equipment box is full, or when the hunter has what it takes but the game
  holds the weapon back (G rank's).
- A weapon that can be both improved and created, or created of two lots of
  materials, shows what can be done now first, improving before creating. △
  goes to the next way, named beside it in the help line (Create, Improve, or
  Materials for the other lot); × makes the weapon the way that's shown.

The blob builds a class's tree when it's shown, from what the game has in
memory: the EBOOT's tables as they are on disc (the weapons' records, what
each improves into, the create table, the class multipliers and dual
elements) and the game's own text for the names. So the
tree is the disc's own, a randomfu disc's shuffled recipes included, in its
language. A weapon this disc names "dummy" (the EU and US discs' Japanese
collaboration weapons) isn't in it. On the EU disc's tables the blob's tree
is the site's, row for row, in all 11 classes, with the shards after it, and
has everything else Create and Improve can make.

What it found (`lobby_task.ovl`, EU from RAM in the smithy; matched on US,
JP and FUC; `src/patches/weapon-tree.ts` has the signatures):

- The smithy is an object the town runs with `task(object)` from one call
  (EU 0x09A7AB84 calling 0x09AA1A18), its state at `+0x20`, the step at
  `+0x21`, the screen at `+0x23`, the first menu's choice at `+0x24`
  (Weaponcraft 0) and the second's at `+0x25` (Create 0, Improve 1). The
  town is the object minus 0x40, which the sound call takes.
- × on the first menu sets the second's rows and goes to step 2, then the
  step's frame is drawn. The blob opens the tree at that drawing, so the
  menu is never seen. ○ does what it does on step 2: `first(object)` (EU
  0x09AA23F0) sets the first menu's rows, the flags at `+0x4C` lose 1, and
  the step is 1.
- The info window is `cardWindow(hud, piece, x, y, flags, other, size)` (EU
  0x08830078; a piece is a box slot's 12 bytes, so any weapon can be shown),
  its page the flags' low three bits, of `cardPages(hud, piece, flags,
other)` (0x088303E8). A line of what a weapon takes is `material(hud, x, y,
item, amount)` (0x088380B4).
- The card works out a weapon's affinity (EU 0x088226F0) with the hunter
  holding it: `keen(hud, hunter)` (0x08822990) is 1 when there's one to show,
  `special(hunter, 8)` (0x088DA398) the affinity, skills included.
- The menus read newly pressed buttons with `trigger(pad)` and play sounds
  with `sfx(town, n)` (0 confirm, 1 cursor, 3 back). The HUD object is a
  global the menu's drawing loads.
- Create entries are 26 bytes (the weapon's ID at `+2`, its materials at
  `+4`: four u16 item, u16 amount); the weapon sections run on, melee (511
  entries) then ranged (305). The last of each are the shards' (eight and
  two), with IDs from 1,501, past the weapons': `weaponClass(_, kind, id)`
  (EU 0x0885CD18) has their class, and Yes swaps in one of three weapons
  (EU 0x09AA6410, 5%, 25% and 70%). Upgrade rows are 28 bytes by weapon ID: what
  improving into it takes, then the five weapons it improves into at `+16`.
  Weapon records are 24 bytes (melee) and 28 (ranged): the model (its class
  by the model's byte in a table), rarity, price (a u32 at `+4`), attack
  (times the class's multiplier), sharpness, affinity, elements and slots.
- To make a weapon the tree calls what the menus' steps call, then lets the
  smithy's task run from step 8, "make this?". `list(object)` (EU
  0x09AA2408) fills Create's list, or Improve's box; `choose(object)`
  (0x09AA3958) is × on one of its weapons, `target(object)` (0x09AA51F0) ×
  on what one improves into, and `viewer(object)` (0x09A85B08) puts away the
  model the info window shows. Step 8's Yes takes the zenny and materials
  and gives the weapon; steps 9 to 13 ask about equipping it. Every way out
  leads to step 6 (the list), or 7 (what it improves into) for No on an
  improvement; there the tree puts the menus' fields back and shows itself
  again. The steps end each frame by drawing (`draw(object, 1)`, EU
  0x09A80560, then 0x09A80968 with 2), so hook 8 takes those two calls as
  well, and leaves them out on the frame the steps get back to a list.
- The list at `+0x10` has 16 bytes a weapon: u32 zenny, its name, s16 0 when
  it can be picked (none can with a full box), u16 kind, ID and create
  entry. `creatable(_, 1, entry, 0)` (EU 0x0885DFA0) is 2 when the hunter
  can make an entry; it holds back G rank's, so the tree asks it too. 31
  weapons have two create entries, of different materials.
- The confirm's title is the class list's row if the flags at `+0x4C` have
  2, else the second menu's (Create Weapon, Improve Weapon) if they have 1.
- The equipment box has 1,000 slots, each with its decorations in three u16s
  at `+6`; the equipped weapon's is the u16 at save `+0x44C0`.
- The text getter `text(_, group, id)` has a stub for each group, `name(_,
id)`: group 1 is the items' names, 3 the melee weapons', 5 the ranged
  weapons'.
- The Create screen (traced from a savestate: the town's menu drawer, EU
  0x09A80560, picks a screen routine by the object's `+0x29`) draws its
  title bar with `titleBar(hud, 220, 0, 140, 24)` and prints the title on
  it; `zenny(hud)` draws the zenny box; the list is `box()` in frame style
  6 (232, 24, 240 x 232, rows 16 apart from y 48, no title or names, the
  cursor bar at `bar_y + 16 × cursor` in the colour in the list's flags),
  its "Type" title printed in yellow and `pages(hud, 410, 32, page, pages)`
  beside it; each row is `equipmentIcon(hud, 5, id, 240, y - 1, 16, 16)`
  and the name and price printed, grey when it can't be made. On the left
  are `window()` in style 6 (8, 24, 224 x 80) and `frame(hud, 8, 104, 224,
152, alpha)`.

It's blob code (`blob/weapon-tree.c`) on the START menu's hook, so it goes
in with the START menu entry.

## Harvest all

`farm.harvestAll`: standing at Pokke Farm's Item Box, its prompt ("□ :Open
Item Box") gets a second line, "△ :Harvest All to Item Box", while the farm
holds anything. △ sends everything every spot holds (the field, the Mining
Points, Insect Thickets, Mushroom Tree and Bee Hive) to the Item Box and shows
a card (a game window) of the items sent, in two columns with an icon, name
and count for each kind (up to 18, then how many more); × closes it, and it
goes when the hunter leaves the box. What doesn't fit stays on the farm, at
the front of its spot. Gathering at a spot is the game's. It's blob code
(`blob/harvest.c`) on one call of the START menu's hook in the EBOOT, so it
goes in with the START menu entry.

What it found (EU and JP (FUC), the same code at other addresses;
`src/patches/harvest.ts` has the details):

- The farm is in the save at `+0x6A238`: what's built (the field's plots,
  Mining Points and Insect Thickets as the highest one there, the Mushroom
  Tree and Bee Hive as a level 1-3), then each spot's stock, which the farm
  restock rolls after every quest for every table, built or not, writing
  over whatever was left. A Mining Point or Insect Thicket holds 4 items, a
  tree 8 and a hive 6 (one list per level); a field plot 12 items with
  amounts.
- The prompt at an interaction point switches on the point's type (6 the
  house's Item Box, 7 one without Change Equipment: the farm's, and the
  Gathering Hall's too): each prints its button's " :" message and its text,
  then a shared tail draws the banner and the button's sprite. An NPC with a
  second choice gets a second banner a line (16) lower. The village's
  interaction code takes □ for every type, and other buttons only for NPCs,
  so △ at the box is free.
- The hunter's stage, its u16 `+0x29A`, tells the two boxes apart: 0x2E
  Pokke Farm, 0x55 the Gathering Hall. The prompt gets the hunter before its
  switch, `hunter(*players, save[0x28])`, which the finder takes from there.

The blob takes the type 7 case's last message lookup (its text again, for
the banner's width): it makes the game's call and, when the hunter's stage
is the farm's, draws its own line under the game's as an NPC's second choice
is drawn, and on △ (the buttons the Item Box's menu reads, nothing while
input is locked) sends it all with the reward screen's box calls. The finder
matches the EU, US, JP and FUC discs.

## Bulk combine

`pouch.bulkCombine`: in the item pouch's Combine (the START menus' second
entry) and the Item Box's Combine Items, "Combine?" gets a "How many?" window
beside Yes/No. In the pouch, left and right
pick the count, from 1 up to what the ingredients make and what the pouch
has room for (the room for the result over the most one combine can make,
so nothing is lost); × on Yes combines that many at once, and the game's
own result message shows the lot. Each combine still rolls its own chance:
failures past the first give their Garbage too, and the message log says
how many failed. With one at most (one ingredient left, or no free slot for
the result), Combine is the game's, left and right moving the pouch's
cursor as ever. It's blob code (`blob/combine.c`) on the START menu's hook,
so it goes in with the START menu entry.

At the Item Box the same limits are the box's: all it holds of each
ingredient, and its room for the result. The box's window goes left of
Yes/No, as the item grid is on the right. The message log isn't drawn while
the box is open, so how many failed shows in a window under the result, and
their Garbage goes to the box, unless it would take the last free slot from
the result. When all of them failed, the result's window shows all the
Garbage, where the game's always shows 1 (one word of `lobby_task`). On a
disc whose Item Box Combine doesn't match, the pouch's goes in without it.

What it found (EU and JP (FUC), the same code at other addresses;
`src/patches/combine.ts` has the details):

- Both menus run entry 1 with the same `combine_run`, a state machine in
  the HUD object: two states pick the ingredients (and the recipe), then
  "Combine?" (Yes/No on up and down, the pouch's cursor on left and right,
  and what's wrong: the pouch full, an ingredient gone), then the result.
- × on Yes calls `combine()` once: the recipe's chance, then the result
  and how many (up to the recipe's quantity class's most), or a failure; it
  takes one of each ingredient either way and doesn't give the result: the
  next state does, turning a failure into one Garbage.
- The Yes/No window is at (248, 200), 80 by 48, on both discs; the count's
  window goes right of it.

The blob takes the menus' run and draw calls while Combine runs, and the
combine call: that makes the game's call the count's times and answers with
the last result and the amounts summed.

The Item Box's Combine is a state machine of its own in `lobby_task`, which
calls the same `combine()` from one place, with a last argument that leaves
the ingredients alone; it takes one of each after the call and gives the
result to the box. The blob takes three calls there (that one, and the row's
run and draw) and takes the rest of the ingredients itself, from the picked
slots first. The finder matches the EU, US, JP and FUC discs.

## Item sets

`pouch.itemSets`: the Item Box's menu (the house's and the farm's) gets an
Item Sets row after Sell Item. It opens a list of 16 sets, 8 a page (left
and right turn the page), with the highlighted set's items beside it. Each
set is a snapshot of the item pouch: every slot's item and amount, in
order, so the item bar's order comes back too, and its items show with
the game's own icons, as the pouch shows them. The confirm button loads
the set: what the pouch holds that the set doesn't (and anything over the
set's amount) goes to the Item Box, then each slot takes its item out of
the box, up to the set's amount and the item's stack limit. A set the
pouch and the box together can't fill is red in the list, and so is each
amount they lack (worked out as a load would fill the slots, when the row
opens and after each change); after a load, the help says how many were
short; what the box has no room for stays in the pouch, and the set's item
for that slot stays in the box. △ registers the pouch as the set and □
deletes it, each asking first when it would replace or lose a set; × on an
empty set asks to register it. SELECT names the set with the game's own
keyboard, the one the town names things with: up to 12 characters, shown
in the list and over the set's items (an empty name goes back to "Set 1"
and so on, and deleting a set clears its name). The help shows the
disc's own confirm and back buttons. The menu's list moves up a row's
height (16 px) so its seventh row stays clear of the control help under
it. The sets are in Whetstone's save data, so
they're saved with the game. It's blob code (`blob/item-sets.c`) on the
START menu's hook, so it goes in with the START menu entry.

What it found (`lobby_task.ovl`, EU, US and JP (FUC), the same code at
other addresses; `src/patches/item-sets.ts` has the details):

- The menu's update moves its row with `nav(hud, &row, buttons, 6)` and
  runs the open row from a jump table of six (Put In, Take Out, Combine,
  Change Equipment, Arrange, Sell); its draw has a table of six too. A
  row's run returning the exit bit (0x2000 on EU, 0x4000 on JP, its back
  button) goes back to the list.
- The list is `box()` from a template of 6 rows whose names are lobby
  message IDs (box()'s names 1, through a text getter call in the EBOOT);
  the house's and the farm's lists each have room for two more IDs.
- The box is at the save's `+0x3428` (1000 slots of item and amount) and
  the pouch at `+0x43C8`: Put In and Take Out write both slots themselves.
  After the pouch changes, Put In refreshes the item bar.
- Item names are the game's text group 1 by item ID, and the stack limit
  is byte 3 of the item's 24-byte row in the item table. Bytes 5 and 6 are
  its icon's shape and colour. The EBOOT's
  `icon(hud, item, x, y, w, h, 0)` (EU 0x0882E0D0) greys an item that can't be used with a check that
  calls quest code, so in town it jumps into the middle of `lobby_task`
  and crashes; the blob draws the icon from its parts as the town's own
  code does: the shape's 16×16 sprite, the colour from the palette and
  the sprite draw, on the town HUD.
- The town edits names (EU 0x09A89218) with an EBOOT function that opens
  the system keyboard on a game object, `keyboard(object, kind, title,
text, out, out_chars, lines)` with UCS-2 text (kind 2: Latin letters).
  The game's frame updates and shuts the keyboard down; the object's busy
  byte (`+0x74`) stays set until then, and the keyboard's result (2 when
  the text changed) is in its SceUtilityOskData, which the object's
  SceUtilityOskParams point to.

In `lobby_task`, the template's rows and `nav`'s become 7, its top goes
from 24 to 8, each list's seventh ID is Sell's, and both tables'
out-of-range branches go to Sell's case. Hook 8 takes Sell's run and draw calls (the blob runs the sets when
row 7 is open and calls Sell's otherwise) and box()'s message lookup (the
new row's name). Without the blob the row is a second Sell Item. The finder
matches the EU, US and FUC discs.

## Face, gender and voice

`house.look`: the house's Hair & Clothes menu gets Change Face,
Change Gender and Change Voice rows after Change Hairstyle and Change
Clothing, so the face, gender and voice picked when the hunter was made
can be changed later. Change Face lists the creator's 32 faces and Change
Voice its 17 voices, 8 a page (left and right turn the page); Change
Gender lists Male and Female. Each list opens on the hunter's own choice,
in `~C05`. The confirm button applies the highlighted one and the hunter
is rebuilt in front of the mirror; picking the one the hunter has is
refused. The rest of the look stays as it is. The save has no skin tone
of its own (creation writes the sex, voice, clothing, face, hair and hair
colour), and some of the creator's faces are darker. While
the other gender is highlighted, the help says how many of the armor
pieces taken off for the menu that gender can't wear; those stay in the
Item Box when the menu closes, and the rest go back on. Change Voice
doesn't play the voices, as the creator does. A change waits, with a
refused sound, while the game's rebuild requests are all taken. It's blob
code (`blob/face-gender.c`) on the START menu's hook, so it goes in with
the START menu entry.

What it found (`lobby_task.ovl` and the EBOOT, EU, US and JP (FUC), the
same code at other addresses; `src/patches/face-gender.ts` has the
details):

- The hunter's look is in the save's character block (`+0x4A0`): sex at
  `+0x13` (0 male, 1 female), voice `+0x14`, clothing `+0x15`, face
  `+0x16`, hair `+0x17`. The hunter object keeps copies, which the game
  takes from the save when it rebuilds the hunter: `reload(queue)` (EU
  0x09A7D290) queues that rebuild, as Change Clothing does after a pick,
  and `busy(queue)` is nonzero until it's done. It takes the first free of
  the queue's 8 requests (0x84 bytes each, 0 while free) and does nothing
  when they're all taken, so the blob checks for one first.
- The rebuild, a step a frame, picks the body's models by the hunter
  object's copy of the sex (`+0x4E0`, the hunter from `hunter(*players,
0)`, EU 0x088DCEBC), and copies the save's look into the object only
  after them. So a change of gender alone kept the old body until the next
  rebuild: the blob writes the object's copy as well as the save's.
- Hair & Clothes is the house menu's page 1. Opening it sets its rows to 2,
  takes the hunter's armor off (stashing the five pieces' box slots in the
  menu object) and puts it back on as the menu closes, through an EBOOT
  check that drops each piece whose armor row's HunterType byte (male 1,
  female 2) doesn't have the hunter's gender, the one the hunter has by
  then. So the blob leaves the stash alone and only counts those pieces
  for the help: a change of gender and back keeps them all on.
- The menu's list is `box()` from a template of 2 rows whose names are
  lobby message IDs (box()'s names 5, a text getter call in the EBOOT);
  the list has room for two more IDs after its own, and box() reads IDs
  until the row count or an ID of 0xFFFF.
- box() sets the text colour to the title's (`~C05`) and prints the title,
  then the rows: a title that doesn't end with `~C00` leaves the rows in
  the title's colour.

In `lobby_task`, the page's rows and the template's become 5, the list's
third and fourth IDs are Change Hairstyle's and Change Clothing's (its
fifth is the next list's first), and the confirm sends rows 2 to 4 to
Change Clothing's case. Hook 8 takes box()'s message lookup (the new rows'
names), the caption's lookup (their help), and Change Clothing's run and
draw calls (the blob runs the new rows when they're open and calls the
game's otherwise). The finder matches the EU, US and FUC discs.

## Hide helmet

`hunter.hideHelmet`: the hunter is drawn with their hair in place of their
helmet. The helmet stays equipped, its defense and skills with it; only
the model changes. The option picks how a disc starts, and the START
menu's Whetstone window switches it (Helmet: Shown, Hidden), kept in
Whetstone's save data (`helmet`). In town the hunter is rebuilt as soon as
it's switched; in a quest it changes the next time the hunter is built,
back in town. It hides every hunter's helmet, and a hood or other head
piece the same way. It's blob code (`blob/helmet.c`) on a call of the
START menu's hook, so it goes in with the START menu entry, on or off.

What it found (the EBOOT and `lobby_task.ovl`, EU, US, JP and FUC; EU
addresses, `src/patches/helmet.ts` has the details):

- `model(players, n, part)` (EU 0x0885187C) gives hunter n's model ID for
  each of six parts, from the equipped piece's armor row (its male or
  female model). The head is 0 when there's no helmet. The parts are
  numbered in the order of the hunter's resource slots, not the order the
  game lists armor in:

  | Part | Piece | Armor table (EU) | Rows                                       |
  | ---- | ----- | ---------------- | ------------------------------------------ |
  | 0    | Legs  | 0x08973834       | the last table, `data/armor/leggings.json` |
  | 1    | Face  | none             | the hunter's face, from the character      |
  | 2    | Head  | 0x08963254       | 436, `data/armor/helmet.json`              |
  | 3    | Chest | 0x08967674       | 420, `data/armor/plate.json`               |
  | 4    | Arms  | 0x0896B814       | 411, `data/armor/gauntlets.json`           |
  | 5    | Waist | 0x0896F84C       | 409, `data/armor/waist.json`               |

  The tables are model()'s jump table cases (EU 0x089313C0), matched to
  the pieces by their row counts (40-byte rows, one more than the
  highest ID in `data/armor`).

- The part loader (EU 0x088DBBBC) builds the hunter a part a step: it calls
  model() once (EU 0x088DBC64) and turns the ID into a DATA.BIN file (EU
  0x08866E10). For the head, 0 becomes the hunter's hairstyle in its
  colour (EU 0x088D6388), from the same files as the helmets. model()'s
  other callers keep the IDs in the hunter object (`+0x536` on, the
  head's at `+0x53A`).
- In town, `lobby_task` builds the hunter itself (EU 0x09A7D900 on), from
  the save rather than the hunter object: `saved_model(save, part)` (EU
  0x08851A68) gives the same IDs from the save's character (`+0x4A0`). The
  builder calls it four times with the part in a register (EU 0x09A7D9F4,
  0x09A7DB68, 0x09A7DCEC, 0x09A7DE1C; JP and FUC 0x09A78C64 on), and once
  more for the head alone (EU 0x09A7E0BC), whose ID it keeps at
  `+0x53A`.
- In town, `reload(queue)` (EU 0x09A7D290 on `*0x09B23690`) has the game
  rebuild the hunter from the save, as Change Clothing does (see "Face,
  gender and voice").

Hook 8 takes the loader's model() call and the town builder's five
saved_model() calls: the blob answers 0 for the head while the helmet is
hidden (the loader builds Load Game's hunters too, before a save is loaded;
the game's model() answers then). A change in the window sets a flag, and the village START menu's next call asks for the
rebuild when the queue has a free request; a quest menu's call drops the
flag, since the hunter is built again back in town.

## Damage mitigation

The first page of Status in the START menu says under Defense how much of a
hit's damage it takes off, as "DMG Mit : 78.9%". It's blob code
(`blob/mitigation.c`) on the START menu's hook, so every disc with the START
menu entry has it. The site's set builder shows the same figure
(`apps/blacksmith/src/lib/defense.ts`).

The formula is `defense / (defense + 160)`, with the defense Status shows
(skills, items and meals included). The elemental resistance's percentage
comes on top:

| Defense | Damage taken off |
| ------- | ---------------- |
| 100     | 38.5%            |
| 160     | 50.0%            |
| 300     | 65.2%            |
| 500     | 75.8%            |
| 700     | 81.4%            |

What it found (EBOOT and `game_sub.ovl`, EU; `src/patches/mitigation.ts`
finds the EBOOT's on EU, US, JP and FUC):

- The stat refresh writes the shown defense to the hunter's u16 `+0x422`,
  and half of it, at least 1, to the float `+0x384`. With 597 shown, it's
  298.5.
- A hit on the hunter (0x09C431C8) takes `damage * d / (d + 80)` off, with
  `d` that float, before the elemental resistance.
- Status (0x0881AAA4) prints its labels from a table of message IDs, whose
  row under Defense is 0xFFFF, none. The line goes there.
- The page's call that prints the Weapon row's value
  (`weapon(hud, x, y, hunter + 0x4E8)`, at 0x0881ADA4) goes through hook 8.
  The blob makes the call, then prints its line ten rows further down with
  the page's own print, and puts the printer's glyph width and colour back.

## Easier gathering

`pouch.easyGathering`: ○ at a mining or bug point mines or nets without the
tool in hand, using the best one carried (Mega, Iron, Old, Fish), and at a
fishing spot casts with the best bait carried (Goldenfish Bait, Mega Fishing
Fly, Arrowana Bait, Tuna Bait, Firefly, Worm, Cricket; never a Frog); □ with
a tool selected works as before. Holding ○ (or □ for a tool) keeps the hunter
gathering until the point runs out or the last tool breaks, a broken stack
followed by the next best. Hand gathers repeat without the hunter getting
up in between. Points with unlimited gathers don't repeat. It's blob code
(`blob/gather.c`) with calls of the START menu's hook, so it goes in with the
START menu entry; with a Guild perks kit and no tool carried, ○ uses the kit.

What it found (EU; `src/patches/gather.ts` and `blob/gather.c` have the
details):

- `use_at_spot(hunter, mode)` (`game_task` 0x09AA6D70) only mines or nets in
  mode 2, the item in hand's use (□). ○'s three calls of it (modes 0 and 1)
  only gather by hand. Hook 8 takes those three, and at a mining or bug point
  selects the tool's pouch slot for a mode 2 call, then puts the selection
  back.
- A gather is actions 71 (hand), 81 (mining) and 82 (bug netting), motions
  0x195, 0x19F and 0x1A2. A repeat writes the motion, its start frame and
  blend, the item timer and the given flag once the item has arrived: the
  game's own restart of the animation, from the crouch for a hand gather.

## Guild perks

`guild.perks`: Guild Points, which the game otherwise only counts towards
an award, buy perks that last. The Guild Hall Felyne keeps them: talking to
her, she greets the hunter in her dialogue box ("× See the perks", "○
Leave"; ○ and × swap on JP), then opens the tree, drawn as a sea chart: a
parchment sheet in a stitched leather frame, ruled like the area map, with a
compass in its corner. Each branch is an island, with a keystone often on an
islet of its own; inland the islands carry hills, trees and rocks to suit
their branch (huts on the Guild Hall's, a volcano on the bombs' islet), and
waves and ships mark the sea, and the game's monster icons hide in it, faint
off-beige. Perks are seals on them with the game's 16-pixel item icons, joined by
dotted routes across the sea: red wax when owned, an inked ring when one can
be bought (one it links from is owned), a faint ring otherwise. The Guild
Hall at the root is the Guild's pennant, furled until the first perk is
bought, when it unfurls. Keystones are scalloped wax and the other perks
cushions, sized so the icon sits on the face. The D-pad moves to the nearest perk that way,
one a route joins first. The chart glides on a spring once
the cursor leaves the box round the middle (it speeds up and slows down,
without overshooting), seals sliding in at the sheet's edge and their icons
fading in. The chart runs on under the header and the panel, which are on
paler paper it shows through; the panel names the chosen one, what it does and what it costs. × buys it, △ refunds one at the tree's
edge (owned, and no owned perk links from it) for its price; ○ leaves. A
perk's price is about half the Guild Points the quests its conditions take
would pay (Low Rank quests pay about 140 to 960, High Rank 900 to 1,640, G
Rank 1,600 to 2,100): a monster's perks by its hunts at the rank it comes
in, an area's by its quests there, the rest 15, 30 or 60 quests (small,
notable, keystone) at the rank its gates ask. A road's first perk does
something small and has no conditions, so its price is its gate: 15,000 to
200,000. The whole tree costs about 6.5 million, a monster's island 70,000
to 490,000, so Guild Points run out long before the tree does. On the Guild Hall the panel is
gone and the chart fills the sheet. Owned perks are
bits in the save's Whetstone data (`struct rf_save_data`'s `perks`), so they carry over
to another disc made with it.

Some perks have conditions on top of their price, up to two each, shown on
the seal until they're met (the rank's number in red, else a padlock) and
in the panel: a Guild Hunter
Rank, the Village Elder's key quests of a star, a deposit of items from the
Item Box, or a milestone (a monster hunted, quests in an area, area charts
owned, monsters captured, pickaxes or bug nets broken, quests done with no
armor), whose count shows beside it in the panel ("Hunted 12/15"). × on a perk with a deposit opens a slip saying
what it takes and what's left in the box; × there pays and buys. A refund
gives back the Guild Points, not the deposit. A secret perk shows as a
locked seal with a question mark, its name and effect hidden until its
conditions are met.

The tree holds 262 perks, 274 with the Hunter's Pact. Perks change how a hunt goes rather than add to
a stat:

- The Bestiary (north): five field guides up a spine, in the order the
  Guild's quests bring the monsters (1 star, 2 stars, 3 to 5 stars, High
  Rank from HR 4, G Rank from HR 7), each with a row of islands, one a
  monster, no two the same shape. A monster's perks open as that monster is
  hunted: Sighting (Psychoserum on it for the first 10 seconds) at 15,
  Captor (its map icon pulses when it can be captured) at 30, Tracks (Psychoserum
  all quest) and Nerve (its roars, wind and tremors don't stop you) at 50,
  Fortune (its rare rewards more common) at 75 and its Trophy (one more
  carve) at 100; rarer monsters sooner. Vitals (its health under the name
  plate) wants Tracks and a large fee instead of more hunts. Elder dragons
  get no Psychoserum: Lore (quicker carves), Nerve, Fortune, Trophy and
  Hoard (one more quest reward) at 10 to 80 hunts.
- The Chart Room (west): an island per area. Its Chart (the map there, no
  Map needed) opens after 10 quests there, its Survey (gathering points on
  the map) after 25; in a hot or cold area, Acclimation (the drink lasts
  twice as long there) after 30, then Native (no drink needed) after 50.
  Master Surveyor, past them, wants every Survey: gathering points refill
  once each quest.
- The Tactician (south): throwing knives, barrel bombs up to remote
  detonation, traps and aggro (Provoker: monsters enrage sooner and go for
  you), and footwork (rolls, running, sheathing). Bare Isle: perks for
  hunting with no armor (a weapon is fine), gated by quests done that way;
  its keystone, a true Evade +3, is secret.
- The Field Pouch (east): stacks, paint (twice as long, then all quest),
  tool belts, sturdier picks and nets and the gathering kits, gated by tools
  broken and deposits. The Forager, past them: gathering by hand, gated by
  points gathered that way (quicker, rarer finds, more gathers).
- The Felyne island (west): Kitchen Hand is its hub, off the Guild Hall;
  the chef route runs west of it and the comrade route south-west.
- Poogie's Pen (south-east): Poogie's luck (`poogie.enabled`), stronger and
  more often, gated by Bonded: hunts cleared after a happy pet, from 150 to
  1,000. See "Poogie's Pen" under Poogie's luck.
- The Pact island (south, below Poogie's Pen), only on a disc with Hunter's
  Pact on: the pact's rewards, gated by pact marks and jackpots kept.

Notables are larger seals, keystones larger still. A perk that isn't in
yet shows "Not in yet" and can't be bought; every perk is in now. The Bestiary's keystone is
a gateway: its planned effect (a large monster's name when it's first seen)
isn't built, so its panel says it opens the Bestiary, which all 173 of the
Bestiary's perks lead from, and it does nothing else. The rest:

The Bestiary: a monster's Sighting puts its icon on the map for the quest's
first 10 seconds, as Psychoserum would, and Tracks for the whole quest. Its
Captor pulses its map icon when it can be captured, exactly when Capture
Guru would. Its Nerve keeps its roars, wind pressure and tremors from
stopping the hunter, exactly as the skills that block them would (HG
Earplugs, the wind skills including dragon wind, Quake Res). Its Trophy
gives it one more carve, body and tail, before Carving Celebrity and Felyne
Dismantle add theirs. Its Vitals draw its health as a short gauge under the
hunter's name plate, in the health gauge's own frame, end caps and red fill,
up to two at once, while it's alive in the hunter's area; the gauge goes
when it's slain or captured (with `hud.monsterHp` on too, both gauges
draw). Its Fortune makes its rarest rewards twice as likely in its body and
tail carves, its capture and break rewards, and the quest's rewards once
it's been slain or captured there (with Poogie's luck too, both apply).
An elder's Hoard adds one more main quest reward when it was slain or
captured in that quest, and its Lore speeds carving it as High Speed
Gathering speeds a gather (animation rate 2.6, the item timer to match). A
Field Guide speeds carving the monsters on its row half as much (2.3): 1
Star Bulldrome, Cephadrome, Daimyo Hermitaur and Congalala; 2 Stars Yian
Kut-Ku, Gypceros, Khezu, Plesioth, Blangonga, Rathian and Rathalos; 3 to 5
Stars Basarios, Tigrex, Diablos and Gravios; High Rank Hypnoc, Rajang,
Nargacuga and Akantor; G Rank Lavasioth and Ukanlos. The faster of a Lore
and a guide wins, and a faster rate the game set is never lowered. Each
covers the monster's subspecies and rare species too.

The Chart Room: the Chart Room and the seven area Charts draw the quest's
minimap with no Map skill or Map in the pouch, an area Chart on its map (day
or night) and the Chart Room in every Base Camp. The Natives take the heat or
cold off their map (Desert and Volcano day and night, Snowy Mountains day,
night and the peak), so no drink is needed. Master Surveyor puts a gathering
point back once each quest when it runs out. The seven Surveys mark their
map's gathering points on the minimap while it shows (a Chart or a Map
makes it show): hand gathers green, mining orange and bugs yellow, 3×3 like
"Nodes on the map", dim once a point has no gathers left. Day and night
share a Survey and the peak counts as the Snowy Mountains, and the marks
show in the minimap's zoomed view (□) too. The Acclimations double a
drink's time on
their map: the Desert's Hot and Cool Drinks (day and night), the Volcano's
Cool Drink, the Snowy Mountains' Hot Drink (its peak too).

The gather cue: with `guild.perks` on, whether or not any perk is owned, an
icon for the spot the hunter stands in (hand, mine, bug or fishing) and □
show over their head. What it goes by (EU addresses):

- The game takes the first of the area's nodes the hunter stands in, in list
  order, and gathers nothing there once its count is 0 (the check, `game_task`
  0x09A6F390, and the gather, 0x09AAAA40).
- □ starts a gather from 0x09AA6D70, reached from the sheathed actions
  (`hunter+0x298` 0) that the dispatcher at 0x09A9A8E0 sends to 0x09AA5170 or
  0x09AA9148; a hand gather also wants `hunter+0x48C` bit 0x100 clear. The
  cue shows only then. It doesn't ask for a pickaxe, net or bait.
- Fishing spots are the stage's action zones of kind 0x17, asked of the
  game's own test (0x09AA6A18) once the stage manager it follows
  (0x09A4F060) is there.
- Its hexagon is drawn into the HUD sheet as five 30×6 strips on places that
  are clear on the EU, US and FUC discs and in their sprite tables
  (`src/patches/gather-cue-art.ts`). Without the Vitals track's sprite
  routine the cue is the bare icon; without damage numbers' projection it
  isn't shown, and the build says so.

The Tactician: Tactician makes Flash Bombs and Sonic Bombs always combine.
Demolitionist makes barrel bombs hit 1.5 times as hard, as Bombardier does,
and doesn't stack with it. Provoker has every large monster in the hunter's
area go for them, and after five seconds of it asks the game for a rage.
Hold the Line takes 30% off a hit while a large monster in the area is after
the hunter. Long Roll is Evade Distance Up. Weighted Knives makes a thrown
knife (Throwing, Poison, Sleep, Paralyze or Tranq) hit 1.5 times as hard to
the part, and a Poison, Sleep or Paralyze knife build 1.5 times the status.
Quick Trapper sets Pitfall and Shock Traps (the supply ones too) as fast as
Trap Master does. Remote Detonation sets off every Small or Large Barrel-Bomb
(and the + ones) the hunter has placed when SELECT is pressed twice. SELECT
is the kick too: while a bomb is down, two quick presses set them off with
no kick, and a single press still kicks, a moment late. Sprinter runs 25% faster (the run's step
5.0 to 6.25 a frame, its animation 2.5 to 3.125), and Quick Sheathe plays
the sheathe at 2.6 rather than 2.0, so it ends sooner.

Bare Isle: while the hunter wears no armor (a weapon is fine), Light Feet
gives Runner, Nothing to Lose Adrenaline +1, Bare Instinct Evade +2 and Skin
and Bone a true Evade +3, two frames more than Evade +2.

The Field Pouch: its stack perks carry more: Field Pouch Potions, Mega
Potions, Antidotes and Whetstones 5 more, Knife Belt throwing knives 10 more,
Powder Kegs barrel bombs 2 more, Trapper's Pouch 2 of each trap, Tool Belt
pickaxes and bug nets to 10, Chart Table Hot and Cool Drinks 5 more. Fresh
Paint makes paint last twice as long and Lasting Paint all quest. Sturdy
Picks and Sturdy Nets break half as often. The Pickaxe Kit and Bugnet Kit
let the gather button mine or net with no tool in the pouch, as an Iron
pickaxe or bug net would (a break takes nothing from the pouch); the Mega
kits mine and net as a Mega tool and never break.

The Forager: Bone Picker, Honey Hands and Green Thumb give one more hand
gather from a bone pile, a honey or berry point, or any hand point, once a
point each quest. Keen Eye makes rare herbs and mushrooms twice as common,
and Forager's Luck every rare find. Forager makes a hand gather ask High
Speed Gathering's own check, so it runs at that skill's speed; picks and
nets aren't changed.

The Felyne island: Kitchen Hand is its hub, off the Guild Hall. The chef
route runs west of it: Sous Chef, Fast Learners, Better BBQ, Head Chef,
Leftovers, Second Helpings, and the keystones Full Pantry and Banquet. The comrade route runs
south-west: the Comrade's Bell, Drill Sergeant, Comrade Attack Up, Sharp
Claws, Elemental Claws, Element Attack Up, Status Claws, Abnormal Status Up,
Partner in Arms (its keystone), Comrade Defense Up, Thick Fur, Hyperdrive,
Sticky Paws, Cat Burglar, Blast Paws, Big Barrel, Watchful Eye and Second Comrade.

| Perk               | Gate                              | Guild Points | What it does                                                     |
| ------------------ | --------------------------------- | -----------: | ---------------------------------------------------------------- |
| Kitchen Hand       |                                   |       20,000 | A meal's Felyne skills trigger 1.5 times as often                |
| Sous Chef          | 10 meals, HR 2                    |        7,500 | A meal's Felyne skills trigger twice as often                    |
| Fast Learners      | 25 meals, HR 3                    |        7,500 | A chef earns twice the experience from a meal                    |
| Better BBQ         | 50 meals, HR 4                    |       20,000 | The chefs' gifts come from two rows better                       |
| Head Chef          | 75 meals, HR 5                    |       39,000 | A meal's Felyne skills always trigger                            |
| Leftovers          | 100 meals, HR 6                   |       39,000 | A meal's boosts and skills last one more quest                   |
| Second Helpings    | 150 meals, HR 7                   |       78,000 | A meal's boosts and skills last two more quests                  |
| Full Pantry        | 3 max-level chefs, HR 6           |       78,000 | Every ingredient is on offer, whatever the chefs' levels         |
| Banquet            | 5 max-level chefs, 200 meals      |      120,000 | A meal's boosts are the best its tier can cook                   |
| Comrade's Bell     | Village 2 stars                   |        7,500 | A fainted comrade gets up at once                                |
| Drill Sergeant     | Comrade level 5, Village 3 stars  |       20,000 | At-home comrades earn twice the training's XP and Comrade Points |
| Comrade Attack Up  | Village 4 stars                   |        7,500 | The comrade has +40 attack                                       |
| Sharp Claws        | Comrade level 8                   |        7,500 | The comrade lands critical hits more often                       |
| Elemental Claws    | Comrade level 12, Village 6 stars |       39,000 | The comrade hits with its target's weakest element               |
| Element Attack Up  | Comrade level 15                  |       20,000 | The comrade's element is 1.125 times as strong                   |
| Status Claws       | Comrade level 12, Village 6 stars |       39,000 | The comrade inflicts the status its target resists least         |
| Abnormal Status Up | Comrade level 15                  |       20,000 | The comrade's status buildup is 1.125 times as strong            |
| Partner in Arms    | Comrade level 20, Village 9 stars |       78,000 | The comrade hits with the hunter's weapon element or status      |
| Comrade Defense Up | Village 4 stars                   |        7,500 | The comrade has +60 defense                                      |
| Thick Fur          | Comrade level 8                   |        7,500 | The comrade has 1.2 times the health                             |
| Hyperdrive         | Comrade level 10                  |       20,000 | The comrade moves 1.25 times as fast and gathers faster          |
| Sticky Paws        | Comrade level 10                  |       20,000 | The comrade sometimes steals from a monster it hits              |
| Cat Burglar        | Comrade level 16, HR 4            |       39,000 | The comrade steals, its chance doubled, up to 90%                |
| Blast Paws         | Comrade level 10                  |        7,500 | The comrade's bombs hit harder                                   |
| Big Barrel         | Comrade level 12                  |       20,000 | The comrade's small bombs sometimes come out large               |
| Watchful Eye       | Comrade level 10                  |       20,000 | A health line under the comrade's name plate                     |
| Second Comrade     | Comrade level 12, Village 6 stars |       78,000 | Two comrades come on quests                                      |

The chef route changes the Kitchen. The game rolls each working chef once
for a meal skill, its chance set by the chef's type and level, and triggers
the skill when the chance is at least `rand() % 10000`; Kitchen Hand, Sous
Chef and Head Chef answer that roll with one under 6,666, one under 5,000
and 0, so the strongest of the three owned applies. Fast Learners doubles
the 10 experience each working chef earns from a meal; the first working
chef's meal also counts a meal eaten, and meals eaten are counted from now
on (an old save starts at 0). Full Pantry writes 16 into each of the nine
ingredient counts the menu offers by the first chef's level, so every
ingredient is on offer. Banquet makes each meal's two effects the best each
stat reaches in its tier, its negative effects too. Better BBQ moves each of
the 12 gift rows two rows better; a gift is picked from its row by the
chef's BBQ skill and level, though whether the game calls exactly that gift
"BBQ" isn't confirmed. Leftovers skips the quest-end clear once per meal, so
the meal's boosts and skills last a second quest, and Second Helpings (after
Leftovers) skips it twice, so they last a third; with either, the Kitchen
stays closed until the meal is cleared. After a faint without the Felyne Bonus Skills
kitchen skill the game zeroes the meal's element resistances, so those don't
carry.

The comrade route works through the comrade's own skills. Its init copies
them from the save record's bitset, and Whetstone gives it a copy with the
perks' skills set in its bits: Thick Fur the Health Up skill, Sharp Claws
Affinity Attack, Hyperdrive, Blast Paws Bomb Strength Up, Big Barrel Large
Barrel-Bomb, Element Attack Up, Abnormal Status Up, and Sticky Paws and Cat
Burglar Rob 'em Blind. Comrade Attack Up and Defense Up answer the game's
`has_skill(owner, 0xC0)` and `has_skill(owner, 0xC1)`, so the game adds +40
attack and +60 defense as for the armor skills. Comrade's Bell answers the
check that ends a faint, so the comrade gets up at once. Drill Sergeant
notes each at-home comrade's XP and Comrade Points, makes the game's
post-quest training call, adds the gain again, and runs the game's level-ups
and unlocks again so the extra experience counts now. Elemental Claws asks
the attack for only the element the target's hit part is weakest to; Status
Claws for the status the target is furthest from resisting; with both, the
comrade's hits take turns.
Partner in Arms gives the hit the hunter's weapon's element, else its
status. Sticky Paws and Cat Burglar use Rob 'em Blind, whose steal is rolled
at the quest's end against two tables of chances by Fondness tier; Cat
Burglar doubles them, up to 90%.

The island's perks are found in the chart by name and owned by their own
bits in Whetstone's save data (`felyne_perks`), not the chart's perk bits, so
they don't count against its 256 perk bits, and the tree can grow past 256.
The six old Felyne perks (the Bell, the comrade's Attack and Defense, Kitchen
Hand, Sous Chef and Head Chef) move from `perks` to `felyne_perks` once;
owning any of them owns Kitchen Hand.

Poogie's Pen: its eight perks make Poogie's luck stronger and more frequent;
they're Poogie's luck's own (see "Poogie's Pen" under Poogie's luck), so
without `poogie.enabled` they show "Not in yet".

The Pact island: perks for the Hunter's Pact (`pact.enabled`), which its `pact.c`
reads at each pact window through `rf_pact_perks()` (`blob/perks-pact.c`:
bit k for the island's perk k). Its seals, land and routes are drawn only
where the pact's blob code is linked (its weak `rf_pact_init`), so a disc
without the pact has no way to them. Its head, Hunter's Pact, has no gate;
the rest want pact marks, kept pacts by their weight (easy 1, medium 2,
hard 3, a jackpot 6), and some jackpots kept too:

| Perk          | Gate                   | Effect                                                   |
| ------------- | ---------------------- | -------------------------------------------------------- |
| Hunter's Pact |                        | zenny a pact pays a quarter higher                       |
| Lucky Star    | 40 marks               | jackpots one window in 8, not 10                         |
| Four-Leaf     | 200 marks, 3 jackpots  | jackpots one window in 6                                 |
| Second Wind   | 350 marks, 5 jackpots  | a jackpot outlasts the first faint; its speed bonus goes |
| Fate's Favour | 600 marks, 10 jackpots | a jackpot in every window with a large monster           |
| Heavy Haul    | 40 marks               | an item pact or jackpot gives one more                   |
| Deep Pockets  | 100 marks              | more quest rewards draw one more                         |
| Armory        | 200 marks              | pacts pay a weapon or armor piece more often             |
| Master's Due  | 600 marks              | every pact pays a grade up, a hard one twice over        |
| Second Look   | 40 marks               | □ draws the chosen card again, once a quest              |
| Gambler's Eye | 200 marks, 1 jackpot   | a card drawn again can be a jackpot                      |
| Your Terms    | 500 marks              | R turns a card's reward to another, never equipment      |

Where no other penalty fits the quest, as on a gunner's gathering quest
(three in all), Second Look draws the card another reward instead.

The gates count on a normal disc: the Guild Hunter Rank (the game's own),
the Village Elder's key quests by star, a monster's hunts (the save's
lifetime captures and kills, its subspecies and rare species together),
monsters captured, and a deposit from the real Item Box, which its slip pays
from. Quests cleared in each charted area, with no armor, and key quests
count a disc's clears from when it's first played, as do pickaxes and bug
nets broken (every real break; the Mega kits' never break) and points
gathered (every completed gather, by hand or with a tool); an old save
starts those at zero. Pact marks and jackpots kept (`pact_marks`,
`pact_jackpots`) count from the same start: the pact adds them as a
quest with a pact sealed is completed, a lost jackpot adding nothing.

A test build (`perksBoard` in `runWhetstone`'s options, `?perks-board` on the
web app) opens a design board at the Felyne instead: the seals, keystone,
notable and small, owned, open and locked; × goes on to the tree, where every
perk is for sale (at its price) and the gates' progress is made up (HR 4,
a filled Item Box, some monsters hunted and quests done).
Its second page shows each kind of gate's mark on an open and a locked
seal, and its third
counts how many fills the HUD draws in a frame, △ adding 250 at a time.

It's blob code (`blob/perks.c`, each group's perks in a `blob/perks-<group>.c`
it includes) on its calls of the START menu's hook, and the pad, HUD, quest
frame, quest load, hit and rewards hooks, so it goes in with the START menu
entry.

What it found (EU and JP (FUC), the same code at other addresses;
`src/patches/perks.ts` and each group's `perks-<group>.ts` have the details):

- The town's chat NPCs (those who only talk) talk through one routine in
  `lobby_task` (EU 0x09A95B70), called once a frame from one place with the
  talk object. It returns 2 to go on and 0 or 3 to end. Its first frame sets
  the NPC's talk ID at `+0x3B` (the Guild Hall Felyne 0x14) and its step at
  `+0x39` to 1. Its pages go through the EBOOT's `show_message(hud, text,
progress, kind, flag)` (EU 0x0883095C): 22 columns a line, `~C` colours
  and `~B` button icons, `progress` -1 for the whole text at once.
- Guild Points are the save's u32 at `+0x696EC`.
- The HUD draws about 3,600 fills a frame (`fill`, EU 0x0882D8DC): 3,588
  drew on the design board's fill page and 3,838 crashed the game. Text and
  the game's own HUD share the list, so the tree stops at 2,500; its busiest
  frame draws about 1,460.
- The quest's minimap asks `has_map(_, hunter)` (EU 0x08844654), from one
  place (EU 0x08843260), whether to draw: the Map skill (skill value 0x33 at
  0x85) or a Map (item 0x35F) in the pouch.
- The reaction handlers ask `has_skill(hunter, skill)` (EU 0x088D6A1C) once
  per effect: HG Earplug (0x5B, EU 0x09A6C1FC), Earplug (0x5A, 0x09A6C250),
  Windproof Low (0x82, 0x09A6BF30), High (0x83, 0x09A6BEC4) and Dragon (0x84,
  0x09A6BEE0 and 0x09A6BF64) and Quake Res (0xB5, 0x09A6C3D0). A non-zero
  answer takes the handler's blocked exit. The attacking monster is at the
  hunter's `+0x2F4` and its species (emID) at the monster's `+0x1E8`. The
  wind handler's 0xD5 check is left alone.
- The map draws each monster through one test, `(hud, monster)` (EU
  0x08844578), from each of three map views (EU 0x08843100, 0x088437E4 and
  0x08843F28): whether it's active and in the hunter's area, then whether
  the map always shows it or Psychoserum, Detect or Autotracker reveals it.
  The icon's colour routine (EU 0x08844A78) asks the game's capture test,
  and only if it can be captured asks for Capture Guru (the call at EU
  0x08844B90); a yes builds the pulsing colour.
- A carve spot is a 0x20-byte record: its reward list's pointer number at
  `+0x10`, carves left at `+0x12` and its kind at `+0x14` (2 a body or
  tail). `register_spot(quest, spot, position)` (EU 0x0886CC24) copies it
  into the quest's 20 spots and adds Carving Celebrity's and Felyne
  Dismantle's carves; the body's calls are in `game_task` (EU 0x09AC951C and
  0x09AC9534), the tail's in `game_sub` (EU 0x09C69094). Every carve pointer
  belongs to one species, so a 1,088-byte table names a spot's monster.
- The quest's map is the stage manager's u32 at `+0x284` (the global at EU
  0x09A4F060), and a map's Base Camp the first of its stages in `game_sub`'s
  stage lists (EU 0x09CE470C); the hunter's stage is at its `+0x29A`. The
  areas' maps, day and night: Forest and Hills 2/16, Desert 3/17, Swamp
  4/18, Volcano 5/19, Jungle 6/20, Snowy Mountains 11/21 (its peak 23) and
  Great Forest 30/31.
- The hunter's `+0x55C` is the area's climate class, `+0x67C` its strength
  now and `+0x67D` the strength a drink gave it. The climate handlers act
  only while the strength differs from the target, so with all three at 0
  the area is neutral.
- A hand gather completes in one `game_task` function (EU 0x09AAAA40): it
  finds the area's nearest gathering point, rolls its item and counts it
  down. A point is 24 bytes: position and radius, its item table at `+0x10`,
  gathers left at `+0x12` (0xFF endless) and its kind at `+0x14` (0 hand, 3
  mining, 4 bugs). Its table is `{u16 chance, u16 item}` pairs, and the
  picker (EU 0x0887265C) takes the RNG modulo the chances' sum, so doubling
  a chance raises its odds.
- `combine` (EU 0x0885B82C) asks its rate function (the call at EU
  0x0885B8A0) for the recipe's chance and rolls under it; Flash Bomb is items
  63 and 252, Sonic Bomb 35 and 266. A barrel bomb's spawner asks for
  Bombardier (`has_skill` 0x45, EU 0x09B82504) and scales the bomb's power
  (`+0x1E`) by 1.5, and asks again (EU 0x09B82684) to set its flag.
- Evade Distance Up is `has_skill(hunter, 0xBC)` in the evade code (EU
  0x09A9DCBC, 0x09A9F914 and 0x09AA43A4). A hit on the hunter is added up at
  its `+0x3B8` in `game_sub` (EU 0x09C42F00), with the store in the delay
  slot of a `has_skill` call (EU 0x09C43268). A monster's target hunter is
  its `+0x511`, its engagement a bit per hunter at `+0x503`, its aggro an
  s16 per hunter at `+0x554`, and bit 0x400 of `+0x638` asks its AI for a
  rage.
- The game asks `has_skill` for Runner (0xA8) in the stamina code (EU
  0x09A6A2B8, 0x09A6A3DC, 0x09A99248 and 0x09AA9BB8), Adrenaline +1 (0xA3)
  in the potential code (EU 0x088D94BC) and Evade +2 (0xA2) in the roll's
  (EU 0x09A8B630). The roll's invincibility (EU 0x09A8B618, called from five
  places) sets the hunter's `+0x35E` to its base plus 6 with Evade +2; a
  true Evade +3 is base + 8. The hunter's armor is five 12-byte records at
  its `+0x4F4`, each piece's ID the u16 at `+2` (0 none).
- An item's carry limit is the byte at `+3` of its 24-byte record in the
  EBOOT's table (EU 0x0899D198), which about forty places read. The monster
  update (called from EU 0x09AC5A1C) counts the paint timer (`+0x3D2`)
  down; 0xFF stops it. A mine or net's break roll takes the RNG from EU
  0x09AA1108.
- The Felyne island's Kitchen, found on the EU disc: a meal rolls each chef
  in `game_sub` (EU 0x09C1DBA0) and triggers when its chance is at least
  `rand() % 10000` (the call at EU 0x09C1DCD8). A working chef's meal
  experience is the game's XP call (EU 0x09C1E4B8 → 0x09C1C6D0) with 10, and
  the quest-end clear (EU 0x09A62080 → 0x09C1AE30) zeroes the meal. The
  Kitchen's tables in `game_sub` are the ingredients by the first chef's
  level (EU 0x09CCFA20), the 12 gift rows (EU 0x09CCF558) and the 5 tiers of
  28 meals (EU 0x09CCFA30).
- The island's comrade, found on the EU disc: its record comes from
  `game_task`'s init (EU 0x09A741BC → 0x08857C38), and its skills are the
  bits at record +0x34 and +0x38, copied to the comrade's +0x11E0 and
  +0x11E4. Its attack's element is asked at EU 0x09B9D1D8 → 0x09A87C78; the
  post-quest update is EU 0x09A61C54 → 0x09C1F6B8, with training
  0x09C25EE8, level-ups 0x09C26390 and unlocks 0x09C271A8. Comrade Attack Up
  and Defense Up answer `has_skill(owner, 0xC0)` and `0xC1` (EU 0x09A86AB0
  and 0x09A86CD8), and Comrade's Bell the faint's downed-motion check (EU
  0x09A87118, its call at 0x09A87154). Rob 'em Blind's chances are six u32
  by Fondness tier at EU 0x0893162C and 0x08931644, rolled at the quest's
  end (EU 0x08873CC0). Partner in Arms asks the EBOOT weapon getter (EU
  0x088DA398). Elemental and Status Claws find the target through the monster
  manager (EU `*0x09C121B0`, its 20 slots at +0x1220) and read its hitzones
  from the species' chunks (EU 0x09BB89B0) and its status thresholds on the
  monster (+0x444, +0x450 and +0x456).
- A monster's Vitals reuse what `hud.monsterHp` finds and draw on the HUD
  hook just after the hunter's own gauges (the call EU 0x0883FA68), on the
  panel's left edge at y=92, two rows 14 pixels apart: the HUD's layout
  table (EU 0x0893B57C) puts the hunter's bars at y=12 and 21.
- The weighted picker (EU 0x0887265C) rolls every carve, capture and break
  from a per-monster list. A carve's comes from the EBOOT's carve function
  (EU 0x0886CFA0), called from one `game_task` `jal` (EU 0x09AAA7C8); the
  capture and break filler calls the picker itself (EU 0x088725F4). Fortune
  doubles the list's rarest chances (the least and any within 1.25 times it,
  while the least is 20% or less) for the game's roll, then puts them back.
  For the quest's rewards, the quest frame doubles them in each of the
  quest's reward lists once a covered monster is slain or captured, so the
  game's roll (or Poogie's picker) sees them, and the rewards hook puts them
  back; the quest object is the global the carve call loads (EU
  0x08A62C7C).
  The quest object's reward tables are at `*(quest + 0x5C)` (kind 0x8000 the
  main table) and its slain and captured counts are u16 per emID at `+0x29C`
  and `+0x350`; the reward box is 32 slots at the save's `+0x390`, 16 quest
  then 16 capture and break, and Hoard rolls the main table once more into
  the first free quest slot (none when all 16 are full).
- The hunter's action is a byte at `+0x299` (71 hand gather, 74 and 124
  carving, 31 running, 5 sheathing). `game_task`'s action update (EU
  0x09AA0D08) sets the item timer `+0x414` to 60 and starts the carve
  motions at two calls; the hunter is released when the timer has run out
  and the motion ended, so a Lore changes the timer and the animator's rates
  (`+0x94`, `+0xD4`) together. The run (EU 0x09A9E188) sets its rates to 2.5
  and steps a constant 5.0 along the hunter's facing, built by two `lui`
  words (EU 0x09A9E374 and 0x09A9E3B4) that Sprinter rewrites while owned,
  dropping the caches after. The sheathe (EU 0x09A9C060) waits on the
  animator's running bit (`+0xBC` bit 0). A hand gather asks High Speed
  Gathering (`has_skill` 0x8B, EU 0x09AA0DE4).
- The minimap's HUD dispatch (EU 0x08842EE8) calls the normal view (EU
  0x08842F70) with the map at (0x13C, 0x20), scale 1.0. It places a
  monster's icon from its stage-local `+0x260`/`+0x268` as
  `x0 + local × 150 × zoom / size`, the zoom per map from the EBOOT's table
  (EU 0x08938A7C); a gathering point's x and z are the same coordinates.
  The save's `+0x6AF10` is the quest's map, and
  `get_area_nodes(quest, hunter + 0x29A)` the area's points. The zoomed
  view (EU 0x08843A7C, HUD `+0x576`, which □ toggles: "Map Zoom In") shows a 30.4-wide window of that 150-pixel frame round the hunter,
  its corner the hunter's place less 15.2 (clamped to the frame), 5 times
  as large: a point lands at `152 × 5 × (P − corner) / 150` from it.
- `game_task`'s item use calls the duration helper (EU 0x09AACCF8) with
  18,000 frames for a Cool Drink (item 0x15, EU 0x09AAB960) and a Hot Drink
  (0x16, EU 0x09AAB8DC) and stores the answer in the hunter's `+0x624` and
  `+0x626` (u16 frames, counted down each frame). Acclimation doubles it.
- A thrown item keeps its item ID at its attack's `+0x18` (0 for a melee
  attack). The status buildup (`game_sub` EU 0x09C44F08) is the hit hook's
  call: Weighted Knives adds half the hit to the part damage (`+0x3B8`) and
  half the attack's `+0x2A` to the counter the game just used (`+0x38C`
  sleep, `+0x390` poison, `+0x392` paralysis; poison's special state at
  `+0x1118`). Trap Master is `has_skill(hunter, 0xC2)` in the trap tool's
  code (EU 0x09AAD290); Quick Trapper answers yes for traps 78, 79, 868
  and 871. Placed bombs are objects in the manager's list at `+0x502C` (the
  manager's global EU 0x09C18FD0): kind `+0x0C` 0x0A, owner `+0x10`, item
  `+0x18`, grounded `+0x3C`, hit flag `+0x76`, fuse `+0xC2`. The attack
  code's trigger (EU 0x09B66D50) sets `+0x76` on a bomb near a hit, and the
  bomb's update (EU 0x09B85F60) then runs its fuse and blast; Remote
  Detonation sets the same flag. The kick is SELECT; the pad hook keeps it
  from the game while a bomb is down and gives a lone press back after.
- The gather button's use-at-spot function (EU 0x09AA6D70) reads the chosen
  pouch slot with `pouch_slot` (EU 0x08856884) from four calls and tests for
  a pickaxe or bug net; a kit answers those calls with an Iron or Mega
  tool's slot, and a Mega kit the break roll's RNG with a success. A break
  takes the tool at EU 0x09AA1218, which counts the picks and nets broken,
  and every gather ends in the item roll (EU 0x09AAAB28), which counts the
  points gathered.
- `quest_cleared(save, id)` (EU 0x0884FE80) tests a quest's cleared bit in
  the save's 64 bytes at `+0x4428`; the Hunter Rank is that test on eight
  urgent quests. The save keeps a monster's lifetime captures at `+0x44CC`
  and kills at `+0x46E8`, a u16 per emID, and the Item Box is 1,000
  four-byte slots at `+0x3428`. A cleared quest's rewards run
  `RF_HOOK_REWARDS` with the quest object, whose `+0x68` leads to its type
  (bit 26 a key quest), ID and map.

The blob takes the talk's call: for the Felyne, from the frame after the
game's talk sets up, it shows the greeting and the tree in place of her
chat and keeps the game's input locked (the pad object's `+0x17`) until the
buttons are up after she's done. Each other perk takes the game's calls
the same way: for an owned perk it answers the game's question (a skill, the
map, a capture, a pouch slot) or changes what the call is given or gives
back, and otherwise makes the game's call. The stacks, the Natives,
Provoker, Vitals, Hoard, Weighted Knives, Remote Detonation, the carve,
run and sheathe rates and the gates' counts run on the pad, HUD, quest
frame, hit and rewards hooks.

### Second Comrade

Owning it, two Felyne Comrades come on a quest. Choose one in the Comrade
list, then another from the Active Roster; a third takes the older one's
place, and No Comrade sends both home. The box over the list names both, and
the windows under it sit a line lower. Both fight, and both gain XP,
points, Fondness and the skills the quest's monsters teach. The items a
Comrade brings back are the first one's (the one higher in the roster), as
is anything else that reads "the Comrade", such as Watchful Eye's health
line and Rob 'em Blind. Without the perk, or with it refunded, the game
takes its one Comrade, and the list leaves only the first of two marked.
It's blob code (`blob/two-comrades.c`), linked with the perks.

What it found (EU, US and JP (FUC), the same code at other addresses but
for the list's draw; `src/patches/two-comrades.ts` has the details):

- The game takes the first Active Roster record whose "coming along" bit
  is set. The blob moves that bit to the second record around each of the
  game's own routines that has to act for it: the spawn, the unit's coat,
  the quest end's award and the monster-taught skills.
- The Comrade is a unit in the quest's table of 6, in slot 1. Slots 2 and
  3 are for hunters online, so the second takes slot 2. The first is
  taken out of slot 1 while the second spawns, as the stat code answers
  for whatever Comrade is there.
- The save holds one Comrade name, the last chosen one's; the names come
  from town's message files, which a quest doesn't have loaded. The blob
  keeps each chosen Comrade's name in Whetstone's save data.
- Two Comrades with the same hunter to follow walk in the very same spot,
  so the blob pushes the second off the first when they overlap. The
  position is at the unit's `+0x200` (`+0x40` is drawn from it). The game
  doesn't hold a moved Comrade back from walls or off a drop (pushed in
  PPSSPP, it left the map, then walked back), so the push is toward the
  hunter, and only when the hunter is on the same level.
- The Comrade list's draw puts the saved name, or dashes, in a one-line box
  over the list (EU 0x09C253E8, JP and FUC 0x09C20498). Its layouts are in
  the overlay's data (EU 0x09CD06E0, JP and FUC 0x09CCB6A0): the box at
  x 344, y 8, lines 16 apart, one line; the list at y 102, four lines. The
  Select/Cancel box between them takes its y, 62, from an
  `addiu $s0, $zero, 62` (EU 0x09C25DD8, US 0x09C25ED8, JP and FUC
  0x09C20DD0). The blob sets the two layouts and rewrites that instruction
  as the list is drawn. The Japanese discs copy the layouts as halfwords, so
  their draw has a signature and print offsets of its own.

## Hall meals

`hall.meals`: sitting down at the Gathering Hall's big table opens the Felyne
Kitchen's meal menu, the kitchen's own: the same ingredients (their tier by
the chefs hired, how many by the first chef's level) and the same price, so
the chefs are still worth hiring. It opens only when there's a chef, the
hunter hasn't eaten since the last quest and has the zenny; × leaves it and
the hunter stays seated. Once a meal's chosen and paid for, the hunter takes
the table's drink (as ○ does there), and a few lines show as it's drunk: the
stats the meal gave, whether a kitchen skill took effect and which chef
reached a new level. They're Whetstone's own, in English, not the kitchen's:
the hall's text doesn't hold the kitchen's, and showing it crashed the game.
The hunter keeps drinking until the last one is closed; then the table's
actions work as usual. The name plates are hidden from the menu until then, so
they don't cover it, and START, SELECT, △ and □ are held back while the menu
is up. The menu, here and in the kitchen, shows each ingredient's category as
an item's icon left of its name, as the site's kitchen page does: Raw Meat
(meat), Herb (vegetables), Speartuna (fish), Yellow Seed (bran), Armor Seed
(fruit), Cool Drink (milk) and Armorskin (drinks). It's blob code
(`blob/hall-meals.c`) on the START menu's hook, so it goes in with the START
menu entry.

What it found (EU, US and JP (FUC), the same code at other addresses;
`src/patches/hall-meals.ts` has the details):

- The kitchen is an object in `game_sub.ovl` (EU `*0x09CFB898`), there in
  every town area, the hall too. lobby_task's kitchen calls `open(k)` (EU
  0x09C1CAF0), which starts the menu with the tier at `k+0x80` (chefs less
  one), then `run(k)` (EU 0x09C1CB38) every frame: it reads the buttons,
  draws the menu and pays, and gives 1 once a meal's chosen, -1 when the
  menu is left. Before it, `chefs(k)` and `price(k, chefs)` against the save's zenny.
- After the choice: `server(k)` picks the chef who serves, `rolls(k)` and
  `mark(k)` roll and mark the chefs' kitchen skills, `meal(k, player)`
  finds the meal the ingredients make (`k+0xD0`); `finish(k)` makes five
  calls: the meal's message, `effects(k)` (the meal's stats into the save
  at `+0x69938`, which the next quest takes), `skills(k)` (the kitchen
  skills, a byte a chef at `+0x69942`), the skills' messages, and the chefs'
  part (`xp(k, chef, 10)` for each who cooked, `+5` mood, the count of
  meals by how many cooked, and the level-ups' messages); `eaten(k)`
  sets the save's eaten flag (`+0x69936`, cleared by a quest); `unmark(k)`
  clears the marks.
- At the table the hunter's town action (category `+0x298`, sub-action
  `+0x299`, step `+0x1D5`) is 0/15 sitting down and 0/16 seated; the
  actions' switch in `lobby_task` calls `seated(hunter, sub)` (EU
  0x09AABFA8) for both, and at step 2 it reads the buttons: ○ drinks
  (`set(hunter, 0, 18)`), 0x8000 stands up, the rest are gestures. The
  message box's open byte is the HUD's (`*0x089CBBEC`) `+0x10F8`.
- The drink (EU 0x09AAC358, the switch's case for 18) plays motion 611 with
  `play(hunter, 611, 6, 0)` (EU 0x088D5C74) and, once the hunter's motion
  flags (`+0xBC`) have bit 0 clear, plays the seated motion and sets 16.
- The town HUD (EU 0x088351F0) draws every hunter's name plate (the name
  and its shadow, through the HUD's printer) with `names(hud, 0)` (EU
  0x08835470), from one call for each of its modes. Found by tracing the
  printer's calls in PPSSPP while the name showed.
- `run(k)` draws the menu: the list with `box(hud, list, title, cursor,
0xFF, 1)` (EU 0x0882F580; the list's rect EU 0x09CCFF38 has no names),
  then each row's name with the HUD printer at the rect's text x (`+0xC`),
  its text y (`+0xE`) plus the row times its line height (`+0x10`); then
  the two picks' windows, `window(hud, rect, title, 0xFF)` (EU 0x0882FC50,
  rects EU 0x09CCFF60 and 0x09CCFF74), each pick's name a line below the
  title, at the same text x. The rows are the ingredients `k+0x8C` (s32 ×
  16, eight a page, the page `k+0x7C`), as many as the first chef's level
  offers (s8 by level, 1-based, EU 0x09CCFA1F; that level is the save's
  `+0x696FF`); the picks `k+0x74` and `k+0x78` (-1 for none). An
  ingredient's category is `categories[tier * 16 + ingredient]` (EU
  0x09CCF9D0, the table `meal(k)` reads).

Hook 8 takes the switch's calls to `seated` and the drink, and the HUD's
four calls of the name plates, and `run(k)`'s calls of the list's box and the picks'
windows. There the blob
makes the game's call, draws the icons with `item_icon` and moves the
rect's text x 18 pixels right for the names the game prints next (back
first, for the box and the windows' titles); a window with no pick keeps
its dashes where they were. The blob runs the menu in place of step 2's
buttons and starts the drink; at its first frame of step 1 it finishes the
meal, with `finish(k)`'s parts but the messages (`effects`, `skills`, the
chefs' XP and mood: the hall's text isn't the kitchen's, and showing the
kitchen's crashed the game) and says its own lines with the message box's
call; and while a message is up it plays motion 611 again each time it
ends, in place of the drink's return to the seat. The name plates are
skipped from the menu until the table's buttons are back. The drink waits
20 frames after each message closes, for the next one. If the hunter's
action leaves the table (0/15 to 0/18) some other way, the blob lets go: a
meal already paid for still takes hold, and the name plates come back.

## Hall equipment

`hall.equipment`: the Gathering Hall's Item Box opens as the house's does,
with Change Equipment, so weapon and armor can be changed in the hall. The
rest comes with it: the camera turns to the hunter, the window beside the
list, and START hiding the menu. The farm's Item Box stays as it is. The
hall is offline on every Whetstone disc ("No online play"), so no other
hunter sees the change. It's a change to `lobby_task`, with no blob code.

What it found (`lobby_task.ovl`, EU, US, JP and FUC, the same code at other
addresses; `src/patches/hall-equipment.ts` has the details):

- Opening an interaction point switches on its type (`+2` of the point at
  the hunter's `+0x554`, EU 0x09AAD950): 6 is the house's Item Box, 7 one
  without Change Equipment, the farm's and the Gathering Hall's.
- Both cases call `init(menu, farm)` (EU 0x09ADC998) on the town's menu
  object and set the town's state, 0x17 for the house's box and 0x19 for
  the other; each waits a frame and runs the same menu task. `farm`, kept at
  the menu's `+0x34`, is all that differs: it refuses Change Equipment
  (row 3) with a sound, has the list take the farm's row names, and leaves out the camera and
  screen effect on opening and closing, the window beside the list and
  START hiding the menu. Change Equipment's own code doesn't read it.
- The hunter's stage is its u16 `+0x29A`: 0x55 the Gathering Hall, 0x2E
  Pokke Farm (see "Harvest all").

The patch rewrites the type 7 case: `farm` is whether the hunter's stage
isn't the hall's (`lhu`, `addiu -0x55`, `sltu`), and the case branches into
the house case's tail with the state 0x19. Seen in PPSSPP on the EU disc,
from a savestate in the hall: the box opened as the house's, Change
Equipment swapped the weapon (the save and the hunter object both took the
new one) and the menu closed back to the hall.

## Enter house on a quest

`house.onQuest`: after taking a village quest, the hunter can still walk
into their House (and from there into the Felyne Kitchen) and back out to
Pokke Village without cancelling the quest. It's a 12-word in-place patch
of `lobby_task` (`src/patches/house-quest.ts`), with no blob code.

What it found (`lobby_task.ovl`, EU, US, JP and FUC):

- Interaction type 1 (area doors) looks up the destination entry (`+0` u16
  destination stage, `+2` bit 0 Gathering Hall online/offline flag) right
  before the main switch (EU 0x09AAD950).
- Pressing □ on a non-online door (EU 0x09AAD888) calls `isQuestAccepted`
  (EU 0x09A7BFA8) and shows "Quest under contract." (`showToast(town, 0)`)
  when a quest is contracted.
- Offline stage warps (EU 0x09A71338) only swap the stage overlay and map
  pack and update the save's stage ID; `lobby_task` stays resident and the
  contracted quest state remains intact.

The patch rewrites those 12 words so doors entering or leaving the House
(`stage == 0x42`: Village ↔ House and House ↔ Felyne Kitchen) bypass
`isQuestAccepted` and go straight to `startWarp`, while Pokke Farm,
Gathering Hall and Training School doors keep the existing check. Verified
in PPSSPP on the EU disc.

## Pokke Village Item Box

`village.chest`: places a full Item Box (with Change Equipment, `farm = 0`)
in Pokke Village square against the eastern wall opposite the Gathering
Hall (`(10220, -704, 9100)`, facing west), between the Village Chief stairs
and the Peddling Granny. No blob code and no `DATA.BIN` file size growth
(`src/patches/village-chest.ts`, matched across EU, US, JP and FUC).

- `stage/st139.pac` (Pokke Village) and `stage/st066.pac` (Hunter's House)
  ship with identical contents: one map pack with the village and the House
  interior, including the House Item Box as `mesh[19]` group 1 (168
  vertices, 105 triangles, texture already in the pack's `.TMH`) and the
  House's walls in `entry[5]`'s `HITS` collision sub-file.
- The Village → House and House → Village doors keep whichever pack is
  loaded: bit 3 of their `lobby_task` door entries (20-byte entries, `+0`
  destination stage, `+2` flags; EU 0x09B03F78, entries 2 and 3 on every
  disc; a stage overlay's door point names its entry at `+0x16`) skips both
  unloading the old pack (EU 0x09A71614) and loading the new one
  (EU 0x09A6D1DC). So after walking in from the village, the House draws
  from `st139.pac`. The patch clears that bit on both doors, so each stage
  loads its own pack like the Gathering Hall and Pokke Farm doors do, and
  the House meshes and walls in `st139.pac` are free to change. Without
  this, the House lost its Item Box, a wall's textures and its collision
  once the hunter came in from the village (seen on FUC, 2026-12-01).
- The patch narrows `mesh[19]` to draw only group 1, rotates and translates
  its vertices to the village square, mirrors its wood-textured front/side
  body panels plus a back lid closure into `mesh[19]` group 0's unused
  display-list space (`193` vertices, `119` triangles) so every side is
  solid, and repurposes 6 unused House wall triangles and 2 unused House
  spatial-grid donor cells in `HITS` into a 3-sided solid collision box in
  cells `(20, 17)` and `(20, 18)`.
- `overlay/stage139.ovl` shifts its 4 emitters, dynamic PMO transforms and
  5 dynamic render entries into the 96-byte zero slack before the static
  constructor (`+0x7A0..+0x7FF`), leaving `.text`, `StageInfo` and
  `RenderInfo` in place, to add a 7th interaction point (`type = 6` at
  `(10120, -704, 9100)`, `radius = 100`, facing east `0x4000`) and a 16th
  static mesh render entry for `mesh[19]` (`0x13800001`). Verified in
  PPSSPP on the EU disc.

## Paint

`paint.stays` (randomfu only; Whetstone's discs have it as a Guild perk) keeps a
Paintball's mark for the rest of the quest: the
painted monster stays on the area map, where the game drops it after ten
minutes. It's a one-word patch of `game_task` (`src/patches/paint.ts`), no
blob.

What it found (`game_task.ovl`, statically on EU and matched on JP):

- A Paintball hit sets the monster's paint flag (`+0x3D0`, u8) to 1 and its
  timer (`+0x3D2`, s16) to 18000 frames. The map draws a monster's icon
  while the flag is set (the map's test, EU 0x08844578, see "Monster
  health").
- Each frame the monster's update counts the timer down while the flag is
  set and isn't 0xFF, and clears the flag at 0 (EU 0x09AC74E8, JP
  0x09AC27B8). That's the only countdown; the flag is otherwise cleared
  when a monster is set up (spawned, or reset) and by the ad hoc sync, which
  every Whetstone disc turns off ("No online play").
- A monster that leaves the area stays in the quest's monster list with its
  fields, paint included, so the mark follows it to the next area. Each
  monster has its own flag and timer.

The patch turns the countdown's decrement into a `nop`, so the timer is
written back unchanged. Not yet seen in game: the mark across area changes
and with two monsters painted are what the code says, not what's been
played.

## Monster List

What the game keeps (the EBOOT, statically on EU and matched on JP), which
the Bestiary reads:

- The save keeps slain and captured apart: a u16 per emID of captures at
  `save + 0x44CC` and of kills at `+0x46E8`, each capped at 9999, beside the
  record sizes (`+0x4580` largest, `+0x4634` smallest). At a quest's end the
  quest object's own counts (`+0x29C` slain, `+0x350` captured, counted up
  by the kill and capture code, see "Monster health") are added to them.
- A Monster List entry is a crown group, a list of emIDs (variants
  together). Two functions sum a group's slain and captured counts, and a
  third adds them, capped at 9999: that's what the game's card shows, as
  message 90 ("No. Hunted:%d"), and whether it shows the record sizes.
- The Guild Card's Monster Log stores only the sum, in 14 bits of the card
  that is traded with other hunters.

### Bestiary

`monsterList.bestiary` guts the Monster List (START, Reference) and puts a
monster book in its place, in quests and in the village, drawn full screen
over the menu (`blob/bestiary.c`): the families and their monsters down a
leather panel on the left, and on the right a stack of pages, the ones
behind askew. The front page is the chosen monster's, one of three:

- Overview: its name and family, the game's own description (read from
  EU and US discs, built in for JP), how many the hunter slew and captured
  (the save's counts above), what it's weak to (up to three marks per
  element) and its weakest spot to cutting.
- Hitzones: a cutaway of the monster seen side on, each part coloured from
  grey to red by how well the chosen kind of damage goes in (cut, impact,
  shot or an element), and every part's values for all nine kinds.
- Status: the poison, paralysis, sleep and KO build-up that sets each one
  off, how much more it takes each time after, how long it lasts, and the
  monster's base HP.

A monster's pages open once its Info book is bought (Lynian Info to
Fatalis Info, items 831 to 859, sold in the Village, the Guild Hall and by
the Peddler; the game sets the item's bit in the save's item flags, at save
+0x6AC54). Until then it reads ??? in grey, and up, down, left and right
skip it. `BESTIARY_BOOKS` (`src/patches/bestiary.ts`) says which book opens
which monster: the family's book, or one of its own (Tigrex, Rajang, the
elder dragons and a few more); the Carapaceons' two books each open all
four. The Carapaceon and Pelagus assignments are by name only.

Up and down pick a monster, left and right jump a family, L and R turn the
page, △ and □ change the kind of damage. ○ goes back to Reference and
START closes the menu, as for the game's list.

Its table, `rf_bestiary` (`src/patches/bestiary.ts`), is built per disc:
hitzones, base HP and tolerances from `game_task.ovl`'s monster table
(they're only in memory during a quest, so the blob can't read them in the
village), part names from mhfu-extract's monster overlay, names and
descriptions from the disc's messages, and the cutaways from
`src/bestiary-art.ts`, which `scripts/bestiary-art.mjs` draws from the
site's monster models in their bind pose, each cell taking the hitzone
row of the nearest hitbox capsule. Everything is drawn with the HUD's fills and the code-reading print.

What it found (the EBOOT, EU addresses; the JP code is the same elsewhere):

- Reference (EU 0x0881E92C), a START menu entry's `run(menu, buttons)`,
  holds a list of three, the Combo List, the Monster List and Comrade Info:
  its row at the menu's `+0x57F`, `+0x57E` set while one is open. Each
  frame one is open it takes START (closing the menu) and ○ (back to its
  list) itself, then runs the open one: the Monster List's
  `run(menu, buttons)` (EU 0x088260D4).
- Reference's draw (EU 0x088180CC, `draw(menu)`, which both START menus'
  draws call by a jump table) draws its own list or the open one's: the
  Monster List's `draw(menu)` (EU 0x08819E10).
- The HUD's draw list takes about 3,600 fills a frame; the book draws
  about 900 at most. The text printer keeps up to 128 runs a layer a frame,
  and each colour code or line starts a run, so the hitzone table prints a
  line per row with at most one colour change in it.

Hook 8 takes the Monster List's run and draw calls, and the blob answers
them in place of the game's: nothing of the game's list runs or draws.

## Faster start

`boot.skip` (Modifications → Boot in randomfu's web app): what the game shows from
power-on. `normal` is the game's own: on EU a language choice, then a
"Checking for Memory Stick Duo" read that autoloads the options and waits on
"Auto-loaded Game data.", a health notice, two logos and the intro movie
before Press START, then the title menu, Load Game's list of saves, "Load
this character?" and its confirmation.

- `title` goes from the autoload straight to Press START. The EU language
  choice is taken out (the game keeps the PSP's language), and the autoload's
  message is confirmed on its first frame.
- `village` goes on into the village with the hunter in the slot the game
  saved last (the game records it; else the first slot with a save), on a
  black screen with no button to press. A cold boot skips the autoload, so
  the save is read once, by Load Game: in PPSSPP about 1.7 s from the
  language choice's end to the village loading, against 3.7 s when the boot
  autoload ran too. Holding START, L or SELECT from power-on (while the save
  is read) fades in and shows Load Game as normal, to choose another slot or
  cancel to the title menu; once the list is up it's confirmed at once, so a
  later press is too late. A
  message (no save, a broken one) fades in too. Load Game from the title
  menu always shows the list.

Both are data patches of `demo_task.ovl` and `cont_task.ovl`, with no blob
and no code loader. The save loads exactly as
from the title menu (the same memcpy, which the code loader hooks), so the
blob and the START menu's settings load as ever. Played on EU in PPSSPP. JP
(FUC) builds (every address is found by signature, and its code was checked
against EU's) but hasn't been played.

What the game does (EU addresses; JP's in brackets where they matter):

- A task manager (`*0x08A8B1E8`) runs one task a slot. A task's handler is a
  pointer to member, `{0, -1, function}`, copied into the task at +4; a
  handler ends its task by setting byte +0x11 to 1 and +0x18 to the next
  task's ID. Task 2 is boot and the title screen (`demo_task.ovl`, loaded at
  EU 0x09A5F200, JP 0x09A5A580), task 3 the title menu, task 5 Load Game
  (`cont_task.ovl`, at the same address), task 10 the village.
- Task 2's handlers come from a table (EU 0x09A61B80, JP 0x09A5BD80): the
  language choice (EU only), two resource loads, the load step (EU
  0x09A5F670), then the notice (EU only), logos and movie, each followed by
  Press START (EU 0x09A60258). The second resource load goes on to the load
  step on a cold boot only (else to Press START), and sets the fade's state
  (`*0x089CC01C` +0x1C) to 0, keeping the old one, black, at +0x30 for the
  load step to put back. The load step autoloads with the select object
  (EU 0x088BE550; "Auto-loaded Game data." is its state 5, a 90-frame
  countdown or confirm), fades out, and applies the save's options to their
  working copy (EU 0x088572E8, JP 0x08857210: `save+0x6ADD8` on to
  `+0x6AF1C`). Task 2's EBOOT code sets the save's byte +0x494; the title
  menu's EBOOT stub (EU 0x0887F690) puts its cursor on Load Game while it's
  set, then clears it. Nothing else reads it.
- Load Game polls the select object (EU `*0x09A44C60`, its function EU
  0x088BC7F0, JP 0x088BF3F8) once a frame. Its state (+0xC): 0 and 1 read
  the saves (EU about 0.4 s in PPSSPP), 8 waits for the read to be
  processed (about 0.5 s) and puts the list's cursor on the slot saved
  last, 2 opens the list, 3 is the list, 4 "Load this character?" with Yes
  chosen, 5 its confirmation, 6 and 7 copy the slot into the save, 9 and up
  messages. States 3 to 5 wait for confirm in the frame's pressed buttons
  (EU 0x08A62C6C, held 4 bytes before; JP 0x08A5DD3C): × on EU, ○ on JP.
  Its byte +0x964 is a copy of an option byte (`save+0x6ADDC`, which the
  autoload reads): set, state 8 skips the list's opening animation and the
  hunter previews, and state 6 doesn't wait 41 frames. Once loaded, Load
  Game fades out, then (EU 0x09A5F5B4) runs its post-load step on the save.
  Its windows draw over the fade.

How Whetstone changes it (`src/patches/boot.ts`), new code in the overlays'
padding:

- Both: the autoload's call goes through 9 words that add confirm to the
  pressed buttons in its state 5. On EU the language choice's fade-in and
  fade-out calls and its wait for confirm are taken out. The load step's
  next handler becomes Press START.
- `village`: the load step's own table entry gets an 11-word handler that
  puts the fade's state back and ends task 2 with next = 5. In Load Game:
  - its fade-in and its fade-out after a load go through 8 words that skip
    them while +0x494 is set;
  - its poll goes through 26 words: while +0x494 is set and a flag word of
    theirs isn't, they set +0x964 and add confirm in states 3 to 5; START, L or SELECT held
    in those states, or a message, goes to 18 words that set the flag,
    clear +0x494 and fade in, so the menu is the player's;
  - its post-load call goes through 5 words that apply the options first.
- Load Game's padding is 58 words on EU and JP, which these 57 fit.
- Tested on the CPU in `test/boot.test.ts`, with each state, the held buttons, the title
  menu's case and JP's ○, and traced in PPSSPP from the task slots, the
  select object, the fade and the options.

## Save folder

Every disc Whetstone writes saves in a folder of its own (not an option;
`applyMods` always does it, randomfu's discs too): `SAVEDATA/WHSTONE_EU`,
`WHSTONE_US`, `WHSTONE_JP` or `WHSTONE_FUC`, where the unmodified game uses
`ULES01213`, `ULUS10391` or `ULJM05500`. A patched disc never reads or
overwrites a vanilla save, and the four discs don't share one. To carry a
hunter over, copy the files from the old folder into the new one.
`src/patches/save-folder.ts` does it.

The game saves `MHP2NDG.BIN` in a folder named by a copy of its disc ID in
the EBOOT (EU 0x089B4DB8), which four places `strcpy` into
`sceUtilitySavedata`'s parameter block (save, load, check, delete). The
patch finds the string as the ID followed within 16 bytes by `MHP2NDG.BIN`,
and writes the folder name over it; the slot is 12 bytes, so names are 11
characters at most. The other copies of the ID (the data install's
`...DAT`, a game ID the network code uses, Freedom's `ULES00851`) stay.
FUComplete is told apart from JP, which shares `ULJM05500`, by the
`disc0:/FUC/PRELOAD.BIN` in its EBOOT. Its `PRELOAD.BIN` (installed in
`SAVEDATA/FUCDAT` on the memory stick) runs at boot and copies `ULUS10391`
(or `ULES01213`) over the game's three copies of the ID, so a name written
there is lost, and a FUC hunter shares the US save's folder. On FUC the
name goes in three words of padding after a function's return (0x0880D7B4:
nothing jumps, branches or points to it), and the four `lui`/`addiu` pairs
that load the ID's string point there. The patch finds the padding and the
pairs itself; the ID's string is left for `PRELOAD.BIN` to overwrite. Found
on all four discs; not played.

## No online play

Every disc Whetstone writes is offline, whatever the settings, and so is
every randomfu disc, which goes through Whetstone's mods: a modded or
randomized disc plays a different game from anyone else's, so for now it
doesn't meet other hunters ad hoc (the Gathering Hall, the Training School)
or reach the download servers. It isn't an option; `applyMods` always runs
it. `src/patches/no-online.ts` does it.

What the game does (EU addresses; found statically on the EU and JP discs):

- Before and during network play it reads the WLAN switch with
  `sceWlanGetSwitchState` (1 is on). The EBOOT polls it (EU 0x088ABE58,
  keeping `state == 1` at `+0x176`), and `lobby_task`, `game_sub` and
  `arcade_task` test it before going on, or flag the session to end (EU
  `*0x09A0B544 + 0x1AFC`) when it's off, as when the switch is flipped
  mid-session.
- The network starts with `sceNetInit`, in the EBOOT's net state machine
  (EU 0x088AC66C, which goes on to `sceNetAdhocInit` or `sceNetInetInit`
  and their control libraries) and once in `lobby_task`. A negative result
  puts the state machine in its error state (2).

The patch finds the two imports' stubs by NID and replaces every `jal` to
them, in the EBOOT and every `overlay/*.ovl`, with the result: the switch
reads 0 (off), so the game takes its own WLAN-off path, and `sceNetInit`
returns 0x80410000, so the network can't start even where the switch isn't
read. The calls' delay slots only set up arguments and still run. That's
22 calls on EU (5 in the EBOOT) and 19 on FUC (2). Since it changes the
EBOOT, every disc has the decrypted EBOOT (most did already: Poogie's luck,
on by default, patches it too).

Not yet played: what the Gathering Hall and the Training School show with
the switch off, and that single player in them still works, are unchecked.

This covers the disc, not the save. HunterVerse and similar services tunnel
PPSSPP's ad hoc traffic, so a Whetstone or randomfu disc can't reach them, and the game
can't tell them from any other network. A hunter copied from a Whetstone disc's save folder
into a vanilla disc's loads there and can go online from there. Saves are left
as they are on purpose: the save file is encrypted and never leaves the
player's machine, so a hidden "made with randomfu" mark is something no
server could check, and a visible one (on the Guild Card, say) or a separate
save folder hasn't been done. randomfu's FAQ (`apps/randomfu/faq.html`)
asks players not to.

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
  be up to 512 KB (`BLOB_ROOM`).
- **Cave.** The loader itself needs room in the EBOOT's code.
  `src/patches/guild-card-space.ts` rewrites the game's Guild Card compaction
  in 75 of its 351 words; the rest is a code cave (`allocateCave`).
- **Guild Cards.** The game keeps 95 received Guild Cards, not 96: the last
  slot is Whetstone's save data. Discs from before 2026.12.03.12 kept 3 and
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

A refactor shouldn't change a byte of any disc. `pnpm check:discs` makes
about 100 discs (each mod alone, everything on and off, randomfu's presets on
two seeds) from each of your own disc images, in this checkout and in the
commit the branch left `origin/main` at, and compares their hashes and logs.
It writes no discs and takes a few minutes; `scripts/check-discs.mjs` has its
options.
