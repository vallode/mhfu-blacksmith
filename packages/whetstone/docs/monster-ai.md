# Monster AI: research note

What's known about how monsters decide what to do, from the EU disc
(ULES01213) with a disassembler, and from Giadrome logged live in PPSSPP.
Whetstone reads the scripts in the format below (`readScripts`,
`src/patches/monster-ai.ts`), and so do its monster aggression and reach
(`monsterAi.aggression`, `monsterAi.reach`, the last sections) and
randomfu's Monster behaviour reroll (`monsterAi.branches`,
`packages/randomfu/src/shuffles/monster-ai.ts`), which runs first; the rest
is here for later work.

Addresses are EU unless marked. `game_task.ovl` loads at 0x09A5F200,
`game_sub.ovl` at 0x09C19000, and every `emNN.ovl` at 0x09D1A180 (one
slot, shared by all monster families).

## Where the AI is

AI is bytecode, run by an interpreter in `game_task.ovl`, not species code.
A monster's `emChunk` (`MonChunk[90]` in `game_task`, stride 0x1D0, EU
0x09BB89B0; mhfu-extract `monsters/hitzones.ts`) holds 28 pointers at
`+0x158` (`emPTRTable` in the vendored hexpats):

| Pointer | What                                                                   |
| ------- | ---------------------------------------------------------------------- |
| 0       | Targeting and movement table, used by op `05`                          |
| 3–19    | AI script roots, one per map                                           |
| 21      | Rage (`+0x1AC`): duration, attack and defense multipliers (`elite.ts`) |

A switch at 0x09ABAAC0 picks the root by a byte at save `+0x6AF10` and
stores it in the monster at `+0x4C8`.

The scripts are in `game_task.ovl` for small monsters, the dromes,
Blangonga, Rajang, Congalala and others, and in the family's `emNN.ovl`
for the rest. The overlays share one load address, so a root address alone
doesn't say which file holds it. The randomizer takes the monster's own
`emNN.ovl` if the root reads there (Lao-Shan Lung's roots read as roots in
em33 too, with no choices), or else the one overlay where every root reads.
Basarios and Black Gravios read in both em17 and em83; their class code
(below) is in em17, Gravios's, and their roots are Gravios's on the EU and
FUC discs, so they take em17 (mhfu-extract `monsters/families.ts`, which
`monsters/collision.ts` uses too). The game's own emID-to-overlay load table wasn't
found: the `emNN.ovl` name strings are in the EBOOT (EU file offset
0x1D0425) with no pointer to them.

## Roots and tables

A root is a list of table pointers: 20 for most monsters, more where
`82 a n` uses a group above 4 (Kirin, Diablos, Congalala and Cephadrome go
up to `82 09`), fewer when the monster calls no high group; other data
follows. Each table lists script entry points:

- `+0`: by the monster's state (`+0x500`).
- `+4`: for op `81 n`, which sets `+0x51C` and jumps (0x09ABA9F8).
- `+8`: for op `0F` (approach), `+0x14` and `+0x18` for op `17` (roam).
- `+0x3C + 4a`: for op `82 a n`, a sub-script call; the resume point is
  saved at `+0x4F4` (0x09ABAA38).

## The interpreter

`think(monster)` at 0x09AB4B68 runs at most 1000 ops a call, over 130
opcodes dispatched by a compare chain; each handler is
`(monster, pc + 1) -> new pc`. The instruction length routine is at
0x09AB7758 and skip-to-marker at 0x09AB7628. A full parser would use those;
Whetstone reads by pattern instead (below). The length routine reads
`80 00 N` and the first `80 1 w` as one 6-byte instruction; 82 opcodes have
fixed lengths there and 48 depend on their first operand. Stepping over a
script one byte at a time misreads the operands of ops like `17` as
`05 g i 00`: the classification below runs the game's routine in unicorn.

| Op             | What                                                                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `80 00 N`      | Weighted random choice: N entries `80 k w <body>`, then `80 FF`. Roll `+0x322 & 0x1F` (0–31), walk the weights.                             |
| `05 g i 00`    | Start action `i` of group `g` (handler 0x09AB52A4 → 0x09AC89F0 → the monster's vtable `+0x88`); 0x09AB73D0 saves the resume pc at `+0x4CC`. |
| `06 a b c`     | Sets `+0x506`/`+0x508`/`+0x504`: a mode (0, 2 or 9 while unaware, 1 once it's fighting), not the move.                                      |
| `81 n`         | Jump through the `+4` table.                                                                                                                |
| `82 a n`       | Call through the `+0x3C + 4a` table.                                                                                                        |
| `0F a b c d e` | Approach the hunter (0x09ABD530): runs script `d` of the `+8` table, which walks and turns (actions like 1.0 and 1.1), then resumes.        |
| `17 a b c d`   | Roam between map points (0x09ABD6C0): list `a` of the `+0x14` table names the points; each step runs script `c` of the `+0x18` table.       |
| `FF`           | End.                                                                                                                                        |

3,412 of about 3,500 `80 00 N` choices on the disc have weights that add up
to exactly 32. The randomizer edits a choice only if its entries come in
order, its weights add up to 32, it ends with `80 FF` within reach, and no
entry holds another `80 00` (a nested choice would hide its entries). On
both the EU and FUC discs that is 3,355 choices in 18 files.

## Actions: what a branch does

What an action does is species code: each species has a C++-style class,
and its vtable says what `05 g i` does.

- The spawn switch at 0x09AB15D8 (jump table 0x09C0CCF8, 90 cases, by
  emID) builds the monster and stores its vtable. Vtables are in the EBOOT
  with a 2-word header: the method a call uses at offset `off` is the entry
  at `vtable + off − 8`. Species of one family share a class; their methods
  are in the family's `emNN.ovl` or in `game_task.ovl`, which is also how
  Basarios and Black Gravios were placed in em17.
- `+0x88` starts an action (group, id): a switch on the group, then the
  generic starter 0x09AC8690 → 0x09AC8818, which stores the group at
  `+0x298` and the id at `+0x299`.
- Each frame the class runs the action by group and id and plays motions
  through an 8-byte record table at `+0x640` (from 0x09BD3780[emID]:
  motion, part, blend, …); the motion id at `+0x324` is record + 1000.
- `+0x80`, also each frame, spawns attack objects by motion and frame
  (compare chains on `+0x324` and the frame), and some actions spawn them
  directly. Attacks are spawned by this code, not described in data.

### Motion banks

The motion banks (`pac`/motion packs, decoded in mhfu-extract
`models/motion.ts` and `motion-pack.ts`) hold only keyframes: no hit
windows, power or attack ids. Nothing in them says which motion hurts.

### Attack objects

An attack is an object from a pool behind the global 0x09C18FD0
(`+0x5000`; allocator 0x08859B44, live list at `+0x502C`), made by a
factory per kind of attack (body hit, breath, projectile, shockwave). Its
vtable loads a row from a table of 24-byte rows (byte 2 power, byte 3
the hunter's reaction, byte 20 stun; loaders 0x09B674C0, 0x09B67620, 0x09B67338, 0x09B674D0) through
`obj+0xC8`. `game_sub` tests it against the hunters: 0x09C41E58 loops 20
entities, 0x09C42650 tests the shape list (`obj+0x34`, 0x28-byte records,
−1 ends; nothing hits without one), and 0x09C42F00 applies damage: power
(`obj+0x1E`) times the attacker's rage multiplier (`+0x380`).

### Which actions are attacks

An action is classified by the attack rows it spawns, from its own code or
from the motions it plays:

- **Attack** (`A`): a row with power (byte 2) that knocks the hunter back
  (reaction byte 3 isn't 1) or stuns (byte 20 above 0).
- **Trample** (`t`): only rows with reaction 1 and no stun: the light
  contact a large monster deals with every step while walking (Yian
  Kut-Ku's walk motions spawn one per footfall, power 10). It counts as no
  attack. This is a heuristic: a real attack whose rows are all reaction 1
  with no stun would count as trample too. The drome's bites, confirmed in
  the live log, are reaction 1 with stun 5, so they count as attacks.
- **No attack** (`-`): nothing with power. Roars, wind pressure and
  tremors are rows of the shared effect table (types 5, 6, 7, 0x13, 0x1D)
  with power 0. A few still carry stun (the Blos roar, Rajang's motion 52);
  they stay **No attack** here because they do no damage, but they can
  dizzy the hunter (`packages/mhfu-extract/docs/dizzy.md`).
- em54's own object 0x09D1A2E0 (kind 0x1D), spawned by actions 1.7 and
  1.18 of Kushala Daora, Lunastra and Teostra, counts as an attack although
  it has no row: it is most likely the aura (wind, or fire for Teostra and
  Lunastra), and favouring it is aggressive.

This was worked out for every species by static analysis (capstone and
unicorn): from the start-action method to the group and id handlers, the
motions each plays, and the attack spawns each motion triggers. Details
that mattered:

- The per-frame spawner switches on motion − 1000 in some classes and
  motion − 1001 in others (em20, em82 and more); missing the second hid
  most attacks of Yian Kut-Ku, Gypceros and Hypnocatrice.
- Row byte 3 is the hunter's reaction (the hit code branches on it), byte
  20 is stun: `game_sub` adds it to the hunter's `+0x394`; `game_task` folds
  it into a gauge (`+0x440`) that dizzies at 50, and the gauge only starts
  draining after a 150-tick hold. The Faint skill works on the gauge. The
  full code path and the attacks that carry stun are in
  `packages/mhfu-extract/docs/dizzy.md`.
- The row index is usually the third argument of the factory, but the
  shared effect factory 0x09B63C58 takes a position there and the row
  fourth; 0x09B65030 makes kind 6 itself (row 7); 0x09AF1990 forwards its
  argument to 0x09B64C30 for Cephadrome and 0x09B65130 for others; and a
  class's row table can be passed in `a2` (0x09B67620) rather than `a3`.
- Where the index is computed, the action is still decided if every row of
  the table is the same kind (em54's 0x09B65678 and 0x09B65C50 are all
  attacks).
- Some species play motions through a helper that forwards its argument to
  the motion player (Kelbi's 0x09ADBF50); those count as the player.

A choice entry is an attack if its body starts an attack action, directly
or through a sub-script (`81`, `82`, and the movement scripts of `0F` and
`17`), and unknown if any action it reaches is unresolved or a sub-script
it calls can't be read. Many of Kirin's, Diablos's and Congalala's choices
pick only how to approach (`82` into a `0F`); the move follows the choice,
so they're no-attack choices, not missing data.

The drome result matches the Giadrome fight logged in PPSSPP: every hit
came during motions 21, 22 or 25, which only group 3 plays, and group 1
(walking and turning) spawns nothing. Group 3 isn't attacks for everyone:
Rathian's are spread over groups 0 to 4 and 6, for example.

Of the 3,355 choices the reroll and aggression edit, 3,317 are fully classified and 2,158
of those mix attacks with other moves. "Attack weight" is the share of the
32 that mixed choices give attacks now; "Attack/trample" counts the
species' actions of each kind.

| File      | Species                                  | Choices | Classified | Mixed | Attack weight | Attack/trample actions |
| --------- | ---------------------------------------- | ------: | ---------: | ----: | ------------: | ---------------------: |
| game_task | Velocidrome, Gendrome, Iodrome, Giadrome |     226 |        226 |   114 |           57% |                   12/0 |
| game_task | Velociprey, Genprey, Ioprey, Giaprey     |      28 |         28 |    21 |           59% |                    9/2 |
| game_task | Shogun and Terra Shogun Ceanataur        |      99 |         99 |    60 |           56% |                   25/0 |
| game_task | Daimyo and Plum Daimyo Hermitaur         |      77 |         77 |    42 |           90% |                   33/0 |
| game_task | Hermitaur, Ceanataur                     |      24 |         24 |    10 |           88% |                   19/0 |
| game_task | Shakalaka, King Shakalaka                |      38 |         38 |    31 |           82% |                   22/0 |
| game_task | Blangonga, Rajang, Blango                |      72 |         72 |    31 |           91% |                   69/0 |
| game_task | Copper Blangonga                         |      81 |         81 |    36 |           89% |                   69/0 |
| game_task | Furious Rajang                           |      92 |         92 |    41 |           88% |                   50/0 |
| game_task | Congalala, Emerald Congalala             |      21 |         21 |    11 |           50% |                   53/0 |
| game_task | Conga                                    |       7 |          7 |     6 |           47% |                   50/0 |
| game_task | Bulldrome                                |      19 |         16 |     2 |           61% |                    6/0 |
| game_task | Cephadrome, Cephalos                     |      32 |         32 |    10 |           62% |                   26/6 |
| game_task | Vespoid, Hornetaur, Vespoid Queen        |      32 |         24 |    15 |           42% |                    7/0 |
| game_task | Kelbi, Anteka                            |       7 |          7 |     1 |           88% |                    6/0 |
| game_task | Other small monsters and Felynes         |      63 |         53 |    24 |        25–37% |                        |
| em01      | Rathian, Rathalos and their variants     |     696 |        696 |   529 |           61% |                  33/15 |
| em02      | Fatalis                                  |      33 |         32 |     6 |           59% |                   60/0 |
| em02      | Crimson Fatalis                          |      31 |         22 |    10 |           91% |                   60/0 |
| em02      | White Fatalis                            |      33 |         26 |    10 |           89% |                   60/0 |
| em07      | Lao-Shan Lung, Ash Lao-Shan Lung         |      10 |         10 |     1 |           38% |                   23/0 |
| em14      | Diablos, Monoblos and their variants     |     163 |        163 |   148 |           76% |                  28/14 |
| em15      | Khezu, Red Khezu                         |     108 |        108 |    86 |           66% |                   28/7 |
| em17      | Gravios, Black Gravios, Basarios         |     139 |        139 |    20 |           86% |                   45/7 |
| em20      | Yian Kut-Ku, Gypceros and their variants |     207 |        207 |   142 |           62% |                  37/28 |
| em21      | Plesioth, Green Plesioth                 |      86 |         86 |    66 |           71% |                   13/7 |
| em33      | Kirin                                    |     222 |        222 |   116 |           55% |                   16/0 |
| em40      | Yian Garuga, Scarred Yian Garuga         |     324 |        324 |   285 |           61% |                  25/22 |
| em54      | Kushala Daora, Rusted Kushala Daora      |     150 |        150 |   125 |           69% |                   52/0 |
| em54      | Lunastra, Teostra                        |     151 |        151 |   127 |           56% |                   52/0 |
| em55      | Shen Gaoren                              |       3 |          3 |     0 |               |                   30/0 |
| em58      | Yama Tsukami                             |      22 |         22 |    12 |           71% |                   17/0 |
| em59      | Chameleos                                |      29 |         29 |    15 |           68% |                   16/0 |
| em75      | Tigrex                                   |      39 |         39 |     9 |           62% |                  111/0 |
| em75      | Nargacuga                                |      36 |         36 |    15 |           73% |                  111/0 |
| em75      | Akantor, Ukanlos                         |      24 |         24 |    10 |           85% |                  118/0 |
| em82      | Hypnocatrice                             |      42 |         42 |    23 |           60% |                  41/10 |
| em83      | Lavasioth                                |      49 |         49 |    21 |           72% |                   27/7 |

Caveats:

- Only 2 shared choices disagree between the species sharing them (both
  Hermitaur against Ceanataur). An option should still change a shared
  choice only where every species sharing it agrees.
- What's left unknown (38 choices): Great Thunderbug, Fatalis's family
  (an action each), the Vespoid family and Bulldrome (unresolved actions).
- Trample is a heuristic (above).

The per-species action and choice classification
(`monster-attack-choices.json`: each species' actions as `A`/`t`/`-`/`?`
and choices as `A`/`-`/`?` strings, keyed by the choice's vaddr) and the
Python scripts that made it (`monster-attack-scripts.tgz`) are outside the
repo, since they need a disassembler: in
`~/Library/Application Support/Claude/side-session-notes/local_9a5921b3-efe4-4424-aa07-046a21f9d4f7/`
on the machine this was done on. Rerunning them needs capstone, unicorn
and an unpacked EU disc. The EU and FUC discs have the same choices in the
same order with the same weights in every script file, at shifted
addresses, so the classification can be keyed by file and choice order.

## More aggressive monsters

`monsterAi.aggression` ([Monster aggression](monsters.md#monster-aggression)) moves weight from
non-attack to attack entries in 2,156 of the 2,158 mixed choices: the
other 2 are the ones Hermitaur and Ceanataur share but disagree on. It
keeps the 32 and every entry at 1 or more, and leaves alone any choice with
an unknown entry. That covers nearly every large monster, including the
elder dragons, Rajang, Congalala and Hypnocatrice; the weakest is
Bulldrome. The classification ships as data (`src/patches/monster-attacks.ts`), keyed
by file and choice order and checked against the disc's weights by a hash,
since it can't be worked out without a disassembler; `aggressive-choices.json`
and `gen-attacks.mts` in the notes folder made it.

A test disc with the attack entries of every mixed choice weighted ×4
(then back to 32), what `relentless` does, made Giadrome clearly more
aggressive on the EU disc in PPSSPP. Still to play: a trample-heavy species
(Yian Kut-Ku, Yian Garuga, Diablos) to check the trample rule, and an elder
dragon for the aura.

## Pauses between moves

Found statically on the EU disc (2026-11-22) from Tigrex, whose pause before
turning to its next move prompted it; the same code is on FUC.

- Each frame a monster's AI gate (0x09AD8278, called from 0x09B15CF0)
  counts `+0x778` (s16) down and skips the AI while it's above 0; otherwise
  it runs `think` (0x09AB4B68) when `+0x4B5` (u8, "think now") is set, and
  clears it. Op `48 N` sets `+0x778`, but no monster's scripts use it.
- Op `05` starts the move and stops the interpreter (it saves the resume pc
  at `+0x4CC`); the move's code sets `+0x4B5` when it's done. Setting
  `+0x4B5` from outside is the move ending there: the AI goes on after the
  `05` the next frame.
- Tigrex's class (vtable EBOOT 0x089BB69C; move runner em75 0x09D36A08)
  runs action 0.1 (0x09D26470) as its idle: it plays motion record 1,
  waits for the motion's end (`+0xBC` bit 0), then sets `+0x4B5`
  (0x09D26158). Record 1 is a looping 180-frame stand, three seconds at the
  game's 2 motion frames a frame. Its scripts use `05 00 01 00` often: 11
  of the 32 in one combat choice (root 0x09D56448, `82 0 4`) and always in
  that choice's other branch, and every attack script (`82 3 n`) starts with
  the turn `05 01 02 00`: idle, turn, attack.
- Action 0.0 (0x09D26398) is a timed idle instead, counting `+0x414` down;
  0x09AD81B0 sets it from the s16 table 0x09BCF168 (240, 300, 450, 600)
  indexed by `emChunk + 0x14C` (−1 gives 10). Likely the rest while
  unaware.
- Motion slot 1 is a looping idle for every monster the site has, so
  "group 0 (`+0x298`) and motion 1001 (`+0x324`)" finds an idle without
  species code. `blob/monsters.c` ends it after a cap (Monster aggression,
  Dire monsters).
- No "has seen a hunter" flag was found: `+0x506` takes several values in
  Tigrex's scripts (3, 6, 10), and `+0x500` is the script state (op `07`
  sets it, op `04` clears it).

Played against Tigrex on the EU disc (2026-11-22, `relentless`): better,
but its turns and the end of some attacks were still slow.

### Turns and recoveries

- Each frame the monster update (0x09AC667C, in the function that also
  runs the AI gate) sets the four animation channels' speeds (`+0x94`,
  `+0xD4`, `+0x114`, `+0x154`) to 2 × `+0x4B0` × (100 + `+0x769`) / 100.
  `+0x769` (u8) is a percent bonus: Tigrex's charge actions 1.4 and 1.5 set
  20 and 30, and a change of move clears it (0x09AC6C10, 0x09AC87F4). The
  body's first channel's frame is `+0x90` (f32, 2 a game frame), its loop
  end `+0x9C`, its flags `+0xBC` (bit 0 the motion ended).
- Tigrex's turn (action 1.3) plays records 7 and 8 (62 frames) or 2 (56),
  whose only hits are light contact (power 10, reaction 1, stun 2) all
  through; its attacks end well after their last hit (record 43's last
  hit ends at frame 186 of 332, 41 at 140 of 214, 46 at 130 of 344).
- mhfu-extract's attack sweep (`monsters/attacks.ts`) gives each record's
  hit windows; `src/patches/monster-motions.ts` keeps where the last one
  ends, per species, and `blob/monsters.c` raises `+0x769` past it.

Played against Tigrex on the EU disc at `relentless` (2026-11-22): its
turns felt much better.

## Tigrex

Mapped on the EU disc (2026-12-01) by running Tigrex's action runner (em75
0x09D36A08) tick by tick with mhfu-extract's turn-sweep harness, and by
decoding its scripts with the game's instruction-length routine (game_task
0x09AB7758). `em75.ovl`'s class code is shared with Akantor, Nargacuga and
Ukanlos (spawn case 0x09AB2794), so many action ids are theirs: an action
whose motions aren't in Tigrex's bank isn't Tigrex's.

**Actions** (slots are motion records, `+0x324` - 1000):

| Action    | Slots   | What                                                               |
| --------- | ------- | ------------------------------------------------------------------ |
| 0.1       | 1       | Idle; ends on `+0x4B5`                                             |
| 0.5       | 46      | Roar, with body damage (power 40)                                  |
| 1.2       | 5, 6    | Turn to the hunter, about 85° a motion until it's in front         |
| 1.4, 1.5  | 17      | Charge; sets `+0x769` to 20 or 30; homes at most 64/65536 a tick   |
| 1.7       | 9       | The slide to a stop after a charge (1545 units)                    |
| 1.8       | 12, 13  | U-turn mid-charge, aimed                                           |
| 3.0       | 43      | Spin (power 40, frames 114–186)                                    |
| 3.3       | 40      | Bite (power 30)                                                    |
| 3.4, 3.11 | 41      | Lunging double bite (70, 45); 3.11 steers in frames 10–30          |
| 3.5       | 42 > 41 | Lunge, then the double bite                                        |
| 3.6       | 47 > 48 | Pounce (power 65, wind on take-off, 1927 units)                    |
| 3.27      | 52 > 57 | Leap back (−1889 units, no hit)                                    |
| 3.34–3.39 | 45      | Rocks: three at 0° and ±10° (power 65); 3.37–3.39 bigger or faster |

The charge's length is a budget the group-1 starter (0x09D3CB18) sets
through 0x09AD9860: about the distance to the hunter plus 700 × size %, by
the code; the harness doesn't model it.

**Scripts.** One root (0x09D56448) for every map. State 3 is the fight:
`35 00` (enraged) `81 03`, else `81 04`. Both combat scripts (0x09D55060,
0x09D55450) are: land if airborne; then, by `43` (bit 29 of the quest's
type, G rank), one of two sets of the same shape: a stage-specific choice
for a few stages, then `83 00 04 83 01 … 83 02 … 83 05 … 83 ff`, a switch on
the distance to the target position `+0x5D0` (bands up to 450, 1000, 2700,
5000 and beyond, from `emChunk` `+0xA0`), each band one weighted choice of
`82 3 n`. The 20 attack sub-scripts (table 0x09D559A8) each start with the
1.2 turn and end with `ff 02`; rage adds the triple charge (n 10), the
double pounce (16) and the big rocks (18, 19) and drops the plain pounce
(7). Op `82 a n` reads root `+0x3C + 4a`; Tigrex uses groups 0–4 and 7–10,
not 5 or 6. When `+0x520` is 1 it keeps the place to return to at `+0x4F4`
and sets it to 2, so a call from inside a sub-script doesn't come back to
it. The choice op's entries are found by their `80 k` markers, which the
instruction-length routine knows only up to 13.

There's no room in the script area (1 to 7 bytes between scripts).

## Out of reach

`monsterAi.reach` ([Monster reach](monsters.md#monster-reach)) is two findings: which choice
entries start a flight or a burrow, and how a monster decides to leave an
area. Found on the EU disc; the scripts (`reach.py`, `posture.py`,
`gen-reach.mts`) are in the notes folder.

### Posture

A monster's posture is `+0x280`: 0 on the ground, 2 in the air, 4
underground (in sand); 1 is a state not looked into. The scripts test it
with conditional ops, each `XX 00` (if), `XX 01` (else), `XX 02` (endif):
`08` is posture 0, `09` posture 2, `1f` posture 1, `51` posture 4. (An `ff`
inside an if-block doesn't end the script; a dump that stops at the first
`ff` misses the rest.) Other conditionals used here: `02 00` if `+0x503`
(engaged with a hunter) is set, `0b 00 N` if `+0x4B9` (awareness) is N.

- Flyers (em01 Rathian/Rathalos, em20 Kut-Ku/Gypceros, em02 Fatalis, em40
  Garuga, em54 Kushala/Lunastra/Teostra, em59 Chameleos, em82
  Hypnocatrice) take off with action 2.0 under `08 00` and land with 2.1
  under `09 00`.
- em14 (Diablos, Monoblos and their kin) digs in with 2.0 in the else of
  `51 00`, moves underground with 2.3, 2.4 and 2.27-2.29 and surfaces with
  2.2.
- Cephadrome and Cephalos (one `game_task` root) dive with 2.16, mostly
  outside choices, so nothing is weighted for them. How far a Cephalos is
  from the hunter decides whether it swims off
  ([Liver of Legend!](quests.md#liver-of-legend)).

The classifier walks each choice entry's body, following `81`, `82`, `0F`
and `17` into sub-scripts with a stack of the posture guards it's under,
and marks an entry `L` if it reaches the takeoff or dig action outside an
"already away" guard, in a choice made on the ground; `B` if a choice made
in the air or underground has an entry that reaches the landing or
surfacing action. A choice's own posture comes from parsing every entry
script linearly. Choices that mix `L` with other moves get the weights;
ones whose every entry leaves (em40, em54, em82 decide flights that way, or
outside choices) can't be leaned. Some scripts are shared by roots that
resolve one `82` entry differently (Kut-Ku's root 0x9D386F0); an entry is
`L` if it takes off under every root that reaches it, entries the game
never picks (weight 0) count as either, and a choice the roots still
disagree on is left out (36: 29 in em20, 6 in em01, 1 in em82).

### Leaving an area

Rathalos's state table (`+0x500`, set only by op `07 n`): 0 idle (aware: to
2; unaware: roam states 6, 7, 1), 1 move to another area (route `16 07`,
then `18`), 2 decide (engaged: 3, combat; not: 4, walk off, or 9, fly
off), 3 combat, 4 picks 5 or 8 (walk to an exit), 9 fly off (action 2.16).
So a monster leaves when no hunter engages it.

Engagement is the hunter's bit in `+0x503`:

- Each frame (0x09AC9B08, called from 0x09AC5F38) a monster that sees a
  hunter (`+0x513`, set at 0x09ACB368 from raycasts at 0x09C403C0 and the
  vision cone at 0x09AD40E8) sets the hunter's bit and resets
  `+0x514[h]` (s16) to its `emChunk`'s `+0x146`. While it can't see them,
  the timer counts down and the bit clears at 0.
- Aggro: 0x09AD29F8(monster, add, cap, hunter) adds into `+0x554[h]`, which
  decays each frame; at 9000 or more, with the hunter in the same area, it
  sets the bit and resets the timer too. The add and cap pairs come from
  the table at `emChunk` pointer 22 (`+0x1B0`, 0x09BCDCB0 for most:
  10000/30000, 3000/30000, 4000/35000, 10/30000, ...).
- `ff f7` in a script forgets the target hunter (`+0x511`): it clears its
  bit, timer and aggro.

`emChunk` `+0x146` is 1800 frames (60 s) for most species, 900 for the
dromes and raptors, 2700 for Yian Garuga. `monsterAi.reach` multiplies it
for large monsters. A monster that stays engaged with a hunter in another
area doesn't follow (watched live on the EU disc): it drops its target
(`+0x511` 0xFF) and walks off to areas of its own. Large monsters change
areas in two ways: flyers and jumpers use route op `06` mode 3 (setting
`+0x504`/`+0x508`/`+0x2E0` and clearing `+0x540`, then stepping through the
per-map `walks` graph at `emChunk` `+0x15C` via 0x09ACFFD0), while ground
runners, burrowers and leapers (the dromes, Diablos, Gravios, Hermitaur,
Ceanataur, Cephadrome, Plesioth, Kirin, Rajang, Bulldrome, and partially
Blangonga and Congalala) use op `3F` (mode 9, `+0x4FC` saving the resume
pc) over the 1-hop exit table at species data `+0x18` (`emChunk` `+0x158`).
How Dire monsters and Hunted monsters are made to follow is in
[Monsters following the hunter](monster-chase.md).

### Off the floor

`+0x292` (u16) says what floor is under a monster, in the air too: 0, or
with bit 15 set, for none. A grounded Yian Kut-Ku like that gets an
interrupt (0x09AD3128; `+0x4BB` bit 0x80) that runs the script in the AI
root's `+0x34`: take off, hover, land. Where a chased monster's species
doesn't go, the place it arrives at can be off the floor (seen on FUC in
Forest and Hills, 750 above the hunter's ground), and it did that on the
spot over and over. While a chased monster is in the air with its hunter's
area and no floor, it's slid towards the hunter (`rf_monster_to_floor` in
`blob/monsters.c`), for Dire monsters and the Hunted pact. It isn't while it flies
by a route (mode 3), which may be out to turn; one that takes to the fight
instead is, or it circles off the map for twice as long as usual.

The Plesioths and Lavasioth are never slid: they're in the air over no floor
when they leap out of the water or lava they live in, and their script for it
dives (1.2, 2.16) where the flyers' takes off, hovers and lands. Other species
with no walks between areas are: Gravios, Black Gravios and Basarios fly like
Yian Kut-Ku here. A Plesioth startled by a Sonic Bomb (action 4.17) goes
straight up and down, but a Dire one was slid ashore as it did, up to 2,000
units. Its last step waits to sink below the floor, which held it up, so it
stayed there in its swimming pose. On the EU disc's Desert area 6, 16 of 43
such leaps by the shore ended on land, all but one stuck; none of 42 did
without the slide.

Online, each console with its hunter engaged slides its own copy, or they come
apart, and towards the same hunter: the party's first in the area. The area it
was last bound for isn't asked for: a copy's can be out of date (seen on
Gravios, taking off).

### Where a flight is headed

`+0x5D0` (f32 x, y, z) is what a move steers for. As an action starts
(0x09AC89B0), the console that runs the monster works it out from its route
(`+0x506`/`+0x508`/`+0x504`, by 0x09AB9070) and the packet takes those three
along; the others put them in `+0x50A`/`+0x50C`/`+0x50E` and work it out from
there (0x09AD10A0), which in mode 3 sets `+0x540` and `+0x2E0` too. In mode 2
they are a list of places in the area and an index, not areas. A flight to
another area (action 2/8) steers for the map's edge towards `+0x2E0`, worked
out on each console as it starts. So the two draw it apart, by thousands of
units until the next action, when:

- the route changes only after the action was sent. `rf_chase_recall` turns
  one whose stored route names another area as well as one whose destination
  does, before it flies out, and gives other consoles' copies the hunter's area
  to come in at. A Dire monster is called back once a meeting, on
  each console by the first flight out it sees. Hunted isn't offered online.
- the species' code picks a place itself. Rathalos's attack flight (3/21)
  takes one from its list for the area (AI root `+8`); in an area it isn't
  meant to fight in there's none, and it steers for (1000, 1000), which isn't
  sent. `rf_chase_aim` has it go on to the last place it had in the area, as
  the others do.

### Out of its areas

Each frame, before the rest of its thinking, a monster's update (EU
0x09AC5CEC) asks 0x09ADA4D8 whether its area is one its species fights in
on this map: the first word of its `emChunk` entry points to a list per map
(by the save's `+0x6AF10`) of stage IDs, ended by 0xFFFF, with night stages
matched through 0x09CE5008/0x09CE5220. Out of the list, or in the hunter's
area with no floor under it, the answer is no, and the update skips its
senses ("Senses" below), vtable `+0x90` and sight with them. The game only
sends a monster through such areas, but a Dire monster's chase or the Hunted pact
can bring one there to fight (a Rathalos in Forest and Hills' Area 1), and
a Flash Bomb is checked in the sight (0x09AD3DF8, from 0x09ACAFF8), so it
was never blinded there. `blob/monsters.c` goes around the call
(`src/patches/monster-sight.ts`): when the answer is no for a monster
engaged with a hunter and over a floor, it runs the sight (0x09AC9BB8)
itself, and the rest of the update is skipped as before.

The flash check itself leaves a monster be while `+0x35E` or `+0x4C0` is
above 0, `+0x6DB` (this machine runs it) is 0, `+0x522` has bit 0x10, or
the monster manager's `+0x20A` (any flash out) is 0; then each of the 32
flash records at the manager's `+0x188` in its area (u16 `+0x18`), in
range (f32 `+0x10`) and in its sight's cone sets `+0x638` bit 0x1000.

### Leaving mid-fight

Engaged or not, a monster leaves an area when its area time runs out.
Watched live on the EU disc in PPSSPP (Yian Kut-Ku, Forest and Hills, the
hunter dodging without hitting it):

- The awareness timer `+0x4BE` (s16, set to `emChunk` `+0x148`, 900 for
  nearly every species) stayed at 899 for 90 s with no hits while engaged.
  Its countdown at 0x09AC9820 isn't what ends a fight.
- `+0x550` (s16) counts down once a frame while the monster is aware
  (`+0x4B9` = 1, 0x09AC650C). At 0 the Kut-Ku's combat state (4) went to
  2, it took off (2.0), flew (2.8) and reached the next area about 20 s
  later, still engaged; there `+0x550` was set again (9000).
- Entering an area sets it (0x09AD0B88) from the list at `emChunk`
  `+0x1C0`: `{ s16 stage, s16 frames }` pairs, then `{ -1, default }`. A
  stage above 1000 is the stage plus 1000, and skips the next step.
  Stages are the global IDs `quest-maps.ts` describes; a night stage seems
  to match through tables at 0x09CE5008/0x09CE5220 (not decoded).
- Then 0x09AD0B48 adds 1800 × k frames, k (0 to 3) from the byte table
  0x09BCF148 by `+0x322 & 0x1F`. 0x09ACE9CC sets it instead from a spawn
  record's `+0x34` when that's above 0.
- Rathalos's state 2 also tests it (op `2a`: `+0x550` above 0).

The lists, by family (23 on the EU disc, the same on FUC): most default
to 9000 (5 min); Gypceros, Hypnocatrice and the Carapaceons 5400; Tigrex's
family 10800; Cephadrome, Plesioth and Lavasioth 3600; Yama Tsukami 1800.
Listed areas run from 1800 (Swamp area 6 for several) to 18000 (Forest and
Hills area 2 for Rathalos and Kushala) and 32000 (Lunastra and Teostra in
a Tower area). `areatimes.py` in the notes folder dumps them.

## Areas on another map

A species' AI root names areas by their stage IDs, and only those of the
maps it was written for, so on any other map (as an event quest can put it)
nothing in it matches. EU disc, `game_task`:

- The AI (0x09AB4B68) hands each op to its function from a chain of compares
  (`li v1,N; beql v0,v1,case; move a0,s3`); each case calls the op's
  function `(monster, pc)` once (op `15` at 0x09AB5580, for one).
- Op `7A` tests the map: the save's `+0x6AF10`, a night map as its day twin
  (game_sub's per-map table, EU 0x09CE4808). Ops `0E` and `15` test the
  area the monster is in (`+0x29A`), `3D` and `3E` the one it came from
  (`+0x53E`). Op `06` mode 3 and op `1A` name an area to set off for
  (`+0x504`/`+0x508`); ops `17`/`18`/`19` walk one of the root's lists of
  areas (root `+0x14`), `18` taking each at the map's time of day
  (per-stage tables EU 0x09CE5008, time, and 0x09CE5220, twin).
- Op `06` by mode 13 looks for another monster in its own area, comparing their
  `+0x29A`, so it sees the real one. By mode 10 it takes a unit's area, its own with no target, and keeps
  mode 3. In its other modes but 3, `+0x508` and `+0x504` aren't areas
  but one of the species' lists of places and an index in it, or a unit.
  0x09AB9070 looks the list up with no check, so an area there reads far past
  the species' few (a crash, seen on Diablos in the Forest and Hills).
- Tigrex's way out of an area (state 2, the root's first table) is
  `7A`: on the Desert, then `15`/`0E` per area and `06 03` to the next; on
  the Snowy Mountains likewise. In the Swamp no branch is taken: it stays
  in state 2 with no course, standing where it is, its attacks still
  reaching a hunter who comes close.
- Rathalos has no root for the Swamp; the game gives it the Forest and
  Hills' (root 3), whose first move names Forest area 32: it flies there
  and stays in the air over the Swamp.
- Stepping to the next area (0x09AB94D0, the neighbour towards `+0x2E0`)
  and arriving (0x09ACFE38) are outside the AI and use the map's own areas.

The blob goes around those ops' calls (the loader's hook 8). For a monster
whose AI doesn't know the map, while the op runs the map is the one its
route lists name and each area of this map (Base Camp aside) is one of the
areas they name, in turn; an area the op names is turned back into one of
the areas of this map that stand for it, and stays that one until the monster
is there. That area then is the one the AI named, for the monster's whole stay
and as where it came from after, so it arrives on a map with fewer areas than
the AI names too. Online, the console that takes a monster over on its way knows
where it's going but not the name, so on such a map its AI may set off again on
arrival. Played on EU (headless, an event
quest in slot 6): Tigrex in the Swamp leaves its area when its time is out,
flies 156 → 154 → 157 → 158, lands in the hunter's area on the floor and
charges; Rathalos in the Swamp walks area 156 and flies between 157 and
154; Nargacuga goes 156 → 152 → 153 → 157. A run of the disc's own
AI over every species and map found about 530 pairs a quest could place that
this covers, and 266 it can't, whose species don't move by route lists.

Diablos (em14, Monoblos too) has no walks between areas at all (its
species' entry `+0x15C`, per map, is 0, so the neighbour lookup
0x09ABE400 finds none) and leaves only by digging:

- Its leave state (table 0 entry 5) switches on the area (`15`, `3D`) to
  op `16 n`, which saves where it is (`+0x4EC`) and runs table 9's script
  `n`. That digs in (action 2.0) and runs op `3F area speed`, the dig path.
- The dig (2.0, Diablos's group 2 starter 0x09D1EE08) is refused, as action
  0.3, while its area is the stage loaded (the save's `+0x6AF0E`, the
  hunter's area): it only leaves an area the hunter isn't in.
- Op `3F` (0x09ABBC90) looks the species' movement table up by the area
  it's in: the species' data (its entry `+0x158`, in its overlay) `+0x18`,
  records `{s16 area, s16 count, entries}` to 0xFFFF, by 0x09AD1BB8
  `(monster, table, area)`. An entry is 24 bytes: `u16 to`, `u16 points`,
  the points (20 bytes each: f32 x, y, z, reach, two u16s), then f32 x, y,
  z where it comes up (y −1000, underground) and `u16` facing. Coordinates
  are the areas' own frames (each area 0 to its width and depth, game_sub's
  per-stage table EU 0x09CDEF40, 32 bytes a stage, f32 width at `+0x10`,
  depth at `+0x14`).
- `3F` sets the destination (`+0x2E0`), the entry and point (`+0x568`,
  `+0x569`, also in `+0x508` and `+0x504`, which hold indexes and not
  areas in this mode, 9 in `+0x506`), keeps where its script goes on in
  `+0x4FC` and jumps to a move script (root `+0x30`). Underground, the AI
  looks the record up again by the area it's in (0x09AB67D8), walks the
  points backwards and on the last one takes the destination as its area
  and its place from the entry.

Its records are the Desert's (and the Old Desert's), so in the Swamp the
first lookup finds none: the dig starts, the path is dropped and it stays
underground in the same area. For such a species the blob also goes around
every call of 0x09AD1BB8 with that species' table, giving a table made for
this map instead (from every area to every other, one point where the
monster is, coming up at the middle of the area's frame), and runs `3F`
on this map's areas with the area it names turned into one of this map's
(on a copy of the op, with `+0x4FC` and its answer put back to the
script). Played on EU with a prototype of this code (headless, an event
quest in the Swamp, the hunter in 156): Diablos digs out of 157 when its
time is out and comes up in 155, then 153, 154 and area 10 (stage 9), each
at the area's middle.

## Senses

A monster's update settles what it senses before its AI runs, each a bit or
an entry per hunter:

1. 0x09ACCAF8 (vtable `+0x90`): the distance along the ground (`+0x668`),
   suspicion of hunters near it (`+0x688`), and those close enough engaged.
2. Sight, 0x09AC9BB8: bits at `+0x513`. A cone in front, from the record at
   `+0x644`: f32 range first, half its angle at `+0x10` (u16, 0x1555 is 30°).
   It's `emChunk` `+0x60`, or `+0x80` (10°) while the monster lies down.
   Walls and a Smoke Bomb's cloud in between (0x09AD40E8) hide a hunter, and
   nobody is seen while `+0x4B6` is set, as Khezu's code does in held
   reactions and a Flash Bomb does to others.
3. Dung and meat: 0x09AC648C runs the script at the AI root's `+0x38` if an
   unaware monster is in a Dung Bomb's cloud (0x09AD24A0). Most roots have
   none there, and both Khezus are skipped.
4. 0x09AC9B08: those seen become engaged ("Leaving mid-fight" above).

A bomb's cloud is in the monster manager's list at `+0x108` (32 places): its
place, radius (`+0x10`, 3000 for dung), kind (u8 `+0x16`, bit 0 smoke, bit 1
dung), area (u16 `+0x18`) and the 690 frames it lasts (`+0x1A`). `+0x482[h]`
(s16) changes each time hunter `h` hits the monster.

Khezu's states: 2 decides, 3 is the fight and 5 the search with nobody to go
for: up to three moves (1.3 turns, 0.13 looks about, 2.16 on the ceiling),
back to the fight if it's engaged after one, else it takes off and leaves.
`monsterAi.scent` ([Khezu hunts by scent](monsters.md#khezu-hunts-by-scent)) is built on
this. `monsterAi.dung`
([Dung Bombs drive monsters off](monsters.md#dung-bombs-drive-monsters-off))
sends any large monster out of the area for one.

## Other things found on the way

- Enrage is 0x09AD23D0 and calm 0x09AD87E8 (`+0x638` bit 0x20).

## Live logging

The monster manager is behind the global 0x09C121B0, with 20 entity slots
at `+0x1220`; an entity's emID is at `+0x1E8`. The hunter was at
0x090B3440 (HP `+0x2E4`, max `+0x41E`). PPSSPP 1.19.3's debugger on macOS
crashed (CoreAudio, MoltenVK) or froze within a minute in two of three
sessions, with OpenGL, sound off and a single connection, with and without
breakpoints, so static work was used instead.
