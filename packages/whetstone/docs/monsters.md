# Monsters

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

## Monster List

What the game keeps (the EBOOT, statically on EU and matched on JP), which
the Bestiary reads:

- The save keeps slain and captured apart: a u16 per emID of captures at
  `save + 0x44CC` and of kills at `+0x46E8`, each capped at 9999, beside the
  record sizes (`+0x4580` largest, `+0x4634` smallest). At a quest's end the
  quest object's own counts (`+0x29C` slain, `+0x350` captured, counted up
  by the kill and capture code, see [Monster health](hud.md#monster-health)) are added to them.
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
row of the nearest hitbox capsule. Cut, impact and shot show as icons, over their columns, beside the
cutaway's kind and at the weak spot: the site's great sword, hammer and light
bowgun sprites, written into `blob/bestiary-icons.h` as rectangles by
`scripts/bestiary-icons.mjs`. Everything is drawn with the HUD's fills and
the code-reading print.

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
