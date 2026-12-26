# The hunter

## Element by motion value

`weapons.elementMotion` (`src/patches/element-motion.ts`) patches
`game_sub` so a Blademaster hit carries its weapon's element times
`min(4, (mv / t)^1.5)`, `t` being `weapons.elementMotionFrom`, and its
status times `mv / t`, when that's more than 1; a Great Sword's charges
build up to their last level; and it patches `game_task` so a Bow's arrows
carry more element. In the game, element and status never depend on the
move: a Dual Blades slash (motion value 7) carries as much as a charged
Great Sword slash (110), so slow weapons' elements barely count. Raw damage
already grows in step with the motion value, so a straight `mv / t` would
put an elemental weapon the same share ahead on every hit; the curve puts it
ahead on every swing and further on the heavy ones. At the default 26, a
Great Sword's side slash (36) carries 1.6 times its element and its draw
slash (48) 2.5 times; the Hammer's superpound and golf swing are capped at
4 times, a Long Sword or Lance hit carries up to 1.9 times, and Dual Blades
and Sword and Shield hits (6 to 25) stay as they were. An element has no
other cap; status is capped at 2550 shown a hit, and still applies only on
every third swing, as in the game, now with more on a heavy one.

**Great Sword charges.** On the curve alone, every charge level hit the
4 times cap (level 1, 65, is already 3.95 times), so charging past level 1
added raw but no element. A Great Sword's charge now carries 2.5 times its
element at level 1 (an uncharged draw slash's), 3.25 times at level 2 and
the curve at its cap of 4 times at level 3, so each level is felt and the
full charge is the payoff. The level is
told by the motion value before any critical (60 to 74 level 1, 75 to 99
level 2, 100 and over level 3: a negative critical's worked-back value can
be one under), and the weapon by the hunter's class (`+0x1E8`, 0 a Great
Sword).

**Bow.** `game_task` gives an arrow its element (EU 0x09B8E22C, JP
0x09B894D4) as the weapon's times a float by the arrow's charge level, from
a table (EU 0x09C06000): 0.7, 0.85, 1 and 1.125, truncated and held to 1 to 255. The patch multiplies the table by 1.5 (1.05, 1.275, 1.5 and 1.6875).
Status and paint coatings replace the element from their own tables and
don't change. The table is found by its code and checked to be the game's
on every disc.

**Element and Status Attack Up** apply before any of this, in the EBOOT's
element getter (EU 0x088DA740), each truncated: an element × 1.2 for
Element Attack Up (skill 0x44), then the Horn's Elemental Attack Up × 1.15
or 1.2; a status × 1.125 for Status Attack Up (skill 0x43) and × 1.125 for
a Felyne Kitchen skill (9). The boost multiplies what they give, so they
keep their share.

What it found (EU and JP; the patch has the details): each melee swing
builds an attack in `game_task` that copies the move's row from the motion
value table (EU 0x09BFBEF8; the motion value at `+0x1E`), then asks the
getter for the equipped weapon's fire, water, thunder, dragon and ice, and
every third swing for poison, paralysis and sleep, putting the value in
`+0x2A` (u8, a tenth of what's shown) and a flag in `+0x28`. Then it rolls
affinity, a critical multiplying the motion value by 1.25. When the attack
hits a monster, game_sub's hit function (EU 0x09C43458) turns `+0x2A` into
a float for the attack's element and multiplies it by the hit part's
elemental hitzone over 100 and the elemental sharpness, summed into the
hit's element damage; no motion value enters into it. Status goes to the
monster's buildup counters (EU 0x09C44F08) as it is.

The patch scales an element in game_sub, as the float, by the motion value
before any critical, worked back from the critical flags in `+0x2B`, so
affinity leaves the element alone as in the game, and before the 1.35 the
swing builder then applies in Dual Blades Demon Mode, which marks the
attack `+0x31` 0 and `+0x32` 0x12; for a weapon's motion row only (types 0
to 3 at `+0x1F`: the hit function deals type 0xB as fixed damage, its
`+0x1E` the damage), when the attack's owner is a hunter with a
Blademaster weapon (`+0x4E9` is 5, the getter's own test). The element
reads have no room to spare, so the Great Sword's 10 words sit at the end
of the status buildup's room, which the reads branch to and back from.
Status is scaled in game_sub's buildup, `round(value × mv / threshold)`,
with the same motion value. Both are checked against the game's code in
`test/element-motion.test.ts`. Kicks, Felyne comrades and Gunner shots
don't change. Seen in game (EU, the curve written into RAM, a thunder 220
Great Sword): each hit's element damage was `22 × (mv / 26)^1.5 ×
hitzone`, as the tests have it (a level 2 charge on a 25% part 29 against
the game's 5), and the monster lost raw plus element (`+0x2E4`, 145 HP for
three hits). With every swing made a critical (a test-only change), a
critical's element was a plain hit's (a level 2 charge on the same 25% part
29.69 either way) while its raw still grew by 1.25. Negative affinity and
fixed-damage (type 0xB) attacks are checked only in the tests.

## Hunting Horn rework

`weapons.huntingHorn` (`src/patches/horn.ts`, `blob/horn.c`) is
FUComplete's Hunting Horn rework (FUComplete/Patch, `mods/hh_rework.asm`,
and "Fix HH poke MV" in `modloader/fileops.asm`), on every disc. FUComplete
has it only with its toggle on (FUCTool, `CONFIG.BIN` `+0x18`).

**Notes.** The notes a hunter has played are the bytes at hunter `+0x1102`
to `+0x110A`. One routine of `game_task` clears them (EU 0x09BB0E08, US
0x09BB0F08, JP and FUC 0x09BAC0B8), and the game calls it from four places
(EU 0x09A659EC, 0x09A65E34, 0x09A6718C, 0x09A6CF9C) with the hunter in
`$a0`, as the hunter is knocked out of what it was doing, so any hit lost
the notes. Those four calls are hook 8's: the blob answers a call itself,
and the notes stay, unless FUComplete's check says they go. The check reads
the high byte of the hunter's upper-body motion (`+0x327`) and the action
(`+0x298`, the group, then the ID):

| `+0x327` | Clears the notes for                                                                     |
| -------- | ---------------------------------------------------------------------------------------- |
| 0        | anything but the short fall (group 0, action 9)                                          |
| 1        | a KO (2, 0x13), sleep (2, 0x15), paralysis (2, 0x16), a snowman (2, 0x1B), a cart (3, 0) |
| 4        | putting the weapon away, standing (0, 5) or moving (0, 0xA)                              |
| other    | nothing                                                                                  |

**Swings and pokes.** The Horn's attack rows (24 bytes each, EU
`game_task` 0x09BFC690, US 0x09BFC790, JP and FUC 0x09BF7900) get
FUComplete's bytes: the two swings motion value 31 from 27 and KO 18 from
15; the two pokes (motion value 12) a byte 9 of 2 rather than 1, so their
hits count towards a tail cut rather than KO and exhaust (mhfu-extract
`motion-values.ts`).

**On a FUComplete disc** its loader writes over the routine and the rows as
`game_task` loads, when its toggle is on. Whetstone changes neither the
routine nor its calls' words, and writes the rows' bytes FUComplete writes,
which `src/patches/fucomplete.ts` allows (`FUCOMPLETE_LOAD_BYTES`). With the
toggle on, a call the blob lets through goes on to FUComplete's check,
which agrees; with it off, the game's routine clears.

## Sharpening strokes

`weapons.sharpenStrokes` (`src/patches/sharpen-strokes.ts`,
`blob/sharpen-strokes.c`) makes each stroke of the whetstone sharpen a
little, so a sharpening cut short by a hit or a roar still gives some
sharpness back. (The hunter can't roll out of it.)

The strokes' shares are of what the blade is missing, taken at the first
stroke, and never of more than the whetstone gives. A blade missing little
gets little from them, so cutting sharpenings short isn't a quicker way to
keep an edge: a sharpening cut short gives at most two fifths of what was
missing, and the rest only comes at the finish.

| Moment               | Motion frame | Share of what's missing | Missing 40 | Missing 150 or more (Whetstone) |
| -------------------- | ------------ | ----------------------- | ---------- | ------------------------------- |
| First stroke         | 108          | a fifth                 | 8          | 30                              |
| Second stroke        | 152          | a tenth                 | 4          | 15                              |
| Third stroke         | 204          | a tenth                 | 4          | 15                              |
| Finish (blade flash) | 260          | the amount less those   | 134        | 90                              |

The finish gives the whetstone's amount less what the strokes gave, which
the game keeps within the bar, so a sharpening seen through gives what the
game's does. A full blade gets nothing from the strokes. Fractions round
down. A Mini Whetstone's shares are of at most 100. Sharpening Half halves
the amount the shares are of (at most 75: missing 50 gives 10, 5, 5, then
55).

Speed Sharpening's strokes come at the same points of its own, shorter
motion, so they come sooner and the same share of the way through gives the
same share. The motion jumps from frame 98, before the first push ends, to
238, near the end of the fourth: after the kneel (to 65) a sharpening has
195 frames of strokes, Speed Sharpening's 55 (65 to 98, then 238 to 260).
The strokes come 43, 87 and 139 frames into the 195, so with the skill they
come 12, 24.5 and 39 frames into the 55: frames 77, 90 and (after the jump)
244, against 108, 152 and 204.

| Stroke | Share of what's missing | Frame | With Speed Sharpening |
| ------ | ----------------------- | ----- | --------------------- |
| First  | a fifth                 | 108   | 77                    |
| Second | a tenth                 | 152   | 90                    |
| Third  | a tenth                 | 204   | 244                   |

The Field Sharpening perk plays the motion a quarter
quicker (the rate 2.5, `perks-motion.c`); the strokes go by the motion's
frame, not by time, so each still comes once.
The game's use of the item, which it makes at the finish, is made at the
first stroke instead, so a sharpening that has given sharpness has used the
whetstone: on screen the pouch's Whetstone count drops (14 to 13) at the
first stroke, and a sharpening cut short has used one.

**What the game does** (EU addresses; the action is found by signature on
every disc). Using a whetstone is `game_task`'s action 97 (EU 0x09AA39B0).
Its first frame starts motion 413 (`motion/plcom_tbl.bin` group 2, slot 13,
362 frames at one a vblank). Every frame after that it asks
`has_skill(hunter, 0x26)`, Speed Sharpening, which jumps the motion from
frame 98 to 238. As the motion reaches frame 260 it checks the game's mode
(`(save, 1)`, nonzero where items do nothing), uses one of the item in hand
(`use(hunter, item, -1, 0)`), takes the amount by the item (`hunter +
0x694`: 0x363 100; 0x99 and 0xE5 150), halves it with Sharpening Half
(0x27), and calls `sharpen(hunter, amount, 0)` once. `sharpen` adds it to
what's left (`+0x10F2`) within the bar's length (`+0x60C`) and shows the
game's message when the colour changes or the bar is full; it and `use` do
nothing for any hunter but the console's own.

In the motion the hunter draws the weapon and kneels (frames 0 to 65), then
pushes the stone along the blade four times, each push of the right forearm
with its own sound, ending about frames 108, 152, 204 and 244, and raises
the blade at 260, where it flashes. Found from the motion's channels and a
headless run on EU with the audio dumped and the motion frame (`hunter +
0x90`) logged. Seen in PPSSPPHeadless on an EU disc made with the defaults:
with a bar of 400 and 40 missing, a sharpening seen through gives 368, 372,
376 and then 400; with 60 missing, one knocked out after the second stroke
stays at 358. With every skill switched on (Speed Sharpening, and
Sharpening Half halving the amount to 75) and 40 missing, it gives 368 at
frame 77, 372 at 90, 376 after the jump and 400 at the finish, 124 frames in
all against 264.

**How.** The action's three calls are hook 8's. The Speed Sharpening check,
every frame, gives the local hunter the next stroke's share with the game's
`sharpen` once the motion frame passes it (the first stroke uses the
whetstone too, and takes what's missing: `+0x60C` less `+0x10F2`, at most
the amount); the finish's `use` is skipped once a stroke used it; the
finish's `sharpen` gets the amount less what the strokes gave. The check's
own answer picks the strokes' frames. A frame before the first stroke
starts the count over.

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

## True raw and element

`hunter.trueValues` (`src/patches/true-values.ts`, `blob/true-values.c`):
the game's menus show a weapon's raw times its class's multiplier, and its
element and status ten times over, so a Great Sword with 60 raw says 288 and
a Fire 24 says 240. With this on they show 60 and 24, the values the damage
uses. It's blob code on the START menu's hook, switched from the START menu's
Whetstone entry, and the windows that show it are Status, the weapon window
(the smithy, the Item Box and the shop) and the weapon tree.

| Class                         | Multiplier |
| ----------------------------- | ---------- |
| Great Sword, Long Sword       | 4.8        |
| Hammer, Hunting Horn          | 5.2        |
| Lance, Gunlance               | 2.3        |
| Sword and Shield, Dual Blades | 1.4        |
| Light and Heavy Bowgun, Bow   | 1.2        |

What it found (EBOOT, EU; `src/patches/true-values.ts` finds the addresses on
EU, US, JP and FUC):

- A weapon's 24-byte record holds the true raw at `+10` and the element and
  status values at `+15` and `+17`. The hit and the hunter's true attack
  (`+0x380`) use those.
- The class multipliers are eleven u32 percents (0x0893ABBC), read by
  Status (0x0881B098) and the weapon window (0x0881F144 on), and by nothing
  that hits. The blob writes 100 over them while this is on and the disc's own
  back when it's off, which the weapon tree's card picks up too.
- The weapon window's element and status lines are `sprintf`s (0x08823784,
  0x08823858) of the getter's true value, with a message whose format ends in
  a literal `0` (`~C%02d%3d0`): the ten times is text. The blob makes the call
  and takes that `0` off the buffer.

## Face, gender, voice and name

`house.look`: the house's Hair & Clothes menu gets Change Face, Change
Gender, Change Voice and Change Name rows after Change Hairstyle and Change
Clothing, so the face, gender, voice and name picked when the hunter was made
can be changed later ([the name](#changing-the-name) is below). Change Face lists the creator's 32 faces and Change
Voice its 17 voices, 8 a page (left and right turn the page); Change
Gender lists Male and Female. Each list opens on the hunter's own choice,
in `~C05`. The confirm button applies the highlighted one and the hunter
is rebuilt in front of the mirror; picking the one the hunter has is
refused. The rest of the look stays as it is. The save has no skin tone
of its own (creation writes the sex, voice, clothing, face, hair and hair
colour), and some of the creator's faces are darker. While
the other gender is highlighted, the help says how many of the armor
pieces taken off for the menu that gender can't wear; those stay in the
Item Box when the menu closes, and the rest go back on. Moving the
cursor in Change Face tries the face on the hunter (a rebuild once the
last one is done; back puts the own face back). Change Voice doesn't play
the voices, as the creator does: their sound data is only loaded there,
and `sound(object, 3, line, voice + 17 * sex, ...)` is silent in the House. A change waits, with a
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

In `lobby_task`, the page's rows and the template's become 6, the list's
third and fourth IDs are Change Hairstyle's and Change Clothing's (its
fifth and sixth are the next list's first two), and the confirm sends rows 2 to 5 to
Change Clothing's case. Hook 8 takes box()'s message lookup (the new rows'
names), the caption's lookup (their help), and Change Clothing's run and
draw calls (the blob runs the new rows when they're open and calls the
game's otherwise). The finder matches the EU, US, JP and FUC discs.

### Changing the name

Change Name opens the game's keyboard on the hunter's name, for up to 8
characters as in character creation. It's refused, as there, if it's only
spaces or has a word of the game's own lists (`banned(save, name, 0)`, EU
0x088530C4). Cancelling, or the same name, changes nothing.

The name is first in the save's character (`+0x4A0`, 8 UTF-16 characters and
a 0), where name plates, the save's title and the online features read it. The
save also has copies, which the blob writes with it:

- the hunter's Guild Card's (`+0x67758`), which the game only writes as the
  hunter is made (EU 0x08853C88);
- each Felyne's made for the hunter, Comrades (13 records at `+0x69BEC`),
  chefs (5 at `+0x696FC`) and those waiting to be hired (6 at `+0x69948`): the
  record's `+0x4E`, with the hunter's Guild Card
  ID at `+0x60`. The game tells your own Comrades by it, for an award among
  others (EU 0x08900B60, 0x09A9EB80, 0x09C1F9F4). Records with another
  hunter's ID keep theirs;
- the card's own list of Comrades (13 of 0x40 bytes at `+0x682F0`, the name at
  `+0x10`, the ID at `+0x22`), which the game also fills in again as the card is
  opened;
- the card's best trained Felynes (5 of 0x1C bytes at `+0x68740`: name ID,
  level, date, and the trainer's name at `+0x8`). They have no ID, and the game
  finds a Felyne's row by the trainer's name (EU 0x09C267D0), so the blob
  changes those with the old name; left alone, the same Felyne would get a
  second row.

The hunts file's header ([Hunt statistics](hunt-stats.md)) gets the new name
at the next save.

Guild Cards already given out, and Comrades already sent, keep the old name on
other players' saves. The game knows a card by its name and its ID (EU
0x08854320), so a new one sent to them goes in beside the old. [Saving after a
savestate](boot.md#a-save-file-changed-since) goes by the ID alone, so a
rename doesn't stop it.

## Hide helmet

`hunter.hideHelmet`: the hunter is drawn with their hair in place of their
helmet. The helmet stays equipped, its defense and skills with it; only
the model changes. The option picks how a disc starts, and the START
menu's Whetstone window switches it (Hide helmet: Off, On), kept in
Whetstone's save data (`helmet`). In town the hunter is rebuilt as soon as
it's switched; in a quest it changes the next time the hunter is built,
back in town. It hides only your own helmet: other hunters in the
Gathering Hall and in online quests keep theirs. A hood or other head piece
is hidden the same way. It's blob code (`blob/helmet.c`) on a call of the
START menu's hook, so it goes in with the START menu entry, on or off.

What it found (the EBOOT and `lobby_task.ovl`, EU, US, JP and FUC; EU
addresses, `src/patches/helmet.ts` has the details):

- `model(players, n, part)` (EU 0x0885187C) gives hunter n's model ID for
  each of six parts, from the equipped piece's armor row (its male or
  female model). With no helmet the head is the hunter's hairstyle instead.
  The parts are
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
  0x08866E10): a piece with a model from the armor's files (EU
  0x089B650C), a head without one from the hairstyles' (EU 0x089B6524).
  model()'s other callers (four more in the EBOOT, one in `arcade_task`)
  keep the IDs in the hunter object (`+0x536` on, the head's at `+0x53A`).
  Without a head model, the game looks up the hairstyle's moving strands and
  its meshes by that ID, so all of them are hooked: with only the loader's,
  the hair file was right but moved and drew as the helmet's number's.
- Whether a piece has a model is `has_model(players, part, sex, id)` (EU
  0x08851D3C), called from one getter for the equipped piece and one for the
  saved one. The part loader, the town builder and the hunter object's
  per-helmet and per-hairstyle tables all ask it.
- The players table is the save struct: its `+0x28` is the local hunter's
  index, its records (0x8C bytes) start at `+0x30`. model() is asked for
  hunter n, so the blob answers only when n is the local hunter. has_model()
  isn't told which hunter: the equipped piece's getter (EU 0x08851C3C) has
  hunter n's record (`players + 0x30 + n × 0x8C`) in `$s0` as it calls it,
  which hook 8 passes on, and the finder checks the getter's
  `addiu $s0, $v0, 0x30`. With a [look](items.md#wardrobe) worn, the
  getter's `players` only reaches a copy of that one record, so the local
  hunter's index is read from the game's own table (EU `*0x089CC438`). The saved piece's getter (EU 0x08851CC8) is always
  the save's own hunter, as saved_model() is. Each hunter's two answers agree:
  hiding only one of them would give another hunter a hairstyle's ID with a
  helmet's file, or the reverse.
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

Hook 8 takes model()'s six calls (the loader's, four more in the EBOOT and
`arcade_task`'s), the town builder's five saved_model() calls and
has_model()'s two. While the helmet is hidden the
blob answers for the local hunter's head as with nothing on it: the hairstyle, and no
model. Answering model ID 0 alone loads an armor file, which shows another
helmet. The loader builds Load Game's hunters too, before a save is loaded;
the game answers then. A change in the window sets a flag, and the village START menu's next call asks for the
rebuild when the queue has a free request; a quest menu's call drops the
flag, since the hunter is built again back in town. Until town's next
saved_model() call the hooks keep answering with the old setting, which is
what the hunter on screen was built with.

## Left-handed

`hunter.leftHanded`: the player's hunter is mirrored, left to right, in town
and in a quest, so a sword or a shield is held in the other hand. It's the
hunter's bones that are mirrored, so their swings, the weapon's hits and its
trail are on the other side with them; the controls are as before. The option
picks how a disc starts, and the START menu's Whetstone window switches it
(Left-handed: Off, On), kept in Whetstone's save data (`left_handed`). It's blob
code in `blob/silhouette.c`, which holds the hunter's place in the scene for
the [silhouette](hud.md#hunter-silhouette) too, so it goes in with the START
menu entry whichever of the two is on.

What it found (EU, JP the same code at other addresses;
`src/patches/silhouette.ts` finds it on each disc):

- Each frame, in town and in a quest, a loop over the six hunter slots
  (0x088DB338) calls each hunter's skeleton update (0x088D2894, from
  0x088DB370). It runs the animation, turns the upper body for the aim, then
  works out every bone's matrices from the root down (0x088640F8, then
  0x08860328 per bone): a bone is 0x250 bytes, its matrix in the model's own
  space at `+0x90`, in the world at `+0xD0` (the model's times the hunter's
  world matrix at `hunter + 0x10`) and the one the draw skins the mesh with at
  `+0x50` (the inverse bind pose at `+0x10` times the model's). The tree is
  `+0x14C` (first child) and `+0x148` (next sibling); the model is at
  `hunter + 0x80`, its skeletons' roots at `+0x110` and their count at `+0x120`.
- Hook 8 takes that call. For the player's hunter (the HUD's `+0x530`: the
  quest's HUD update, or in town the welcome window's call of the town HUD's
  layer-11 draw, `src/patches/intro.ts`), the blob runs the game's update, then
  turns round each bone's model x axis (the matrix's first column) and works
  out its world and skinning matrices again. Other hunters (online players,
  village ghosts) are as the game makes them.
- Everything after reads those bones. The draw sends the skinning matrices to
  the GE (0x0886477C). The weapon's bones hang from the hand's or the back's
  model matrix (0x088D3F68: bone 9, 10, 17 or 2 by weapon class, the weapon's
  bones at `hunter + 0x1090`), and where its hits land is worked out from
  those (0x088D2B90, called from game_sub's hit checks). Seen headless: through
  a sword swing every weapon bone's x in the model's space changes sign.
- A mirror turns triangles inside out, so the blob sets the GE's front face
  (`0x9B`, 1) before the hunter's draw and puts it back (0) after, and the same
  round the silhouette's copies. Each mesh's own list sets
  0 again, which doesn't matter: the game draws hunters with culling off (`0x1D`).
  Textures and the game's lighting hold.
- Rolls and evades turn the hunter to the stick and roll forward (action 28,
  motion 28, with a sword or a bowgun out or sheathed), so they look right
  mirrored and stay mirrored.
- Not mirrored: the menus' hunters (equipment and the like), which don't go
  through the hunters' loop.
- Online, only your own game mirrors you: the other players see your hunter
  right-handed, swinging on the right, while your game works out your hits on
  the left. Which side a hit lands on for them depends on which game decides
  it, which hasn't been looked into.
- Mirrored bones and the front face go together: the scene's draw turns the
  front face round for the hunter whose bones were last mirrored, even on a
  frame the HUD didn't give them (a scene's first). Without the town HUD's call
  (a disc where `intro.ts` finds none), Left-handed is for quests, and the blob
  lets go of the hunter four scene draws after the quest's last frame.
- Without the skeleton update (an EBOOT where it doesn't match), the
  silhouette still goes in, and the START menu has no Left-handed row.

## Sprint

`hunter.sprint` (on by default): in a quest, holding R with the weapon away
while no large monster has spotted you is a sprint, so there's less reason
to fast-forward the emulator to the monster. It's the game's own dash,
played faster: the same lean-forward run, its rate raised from 2.5 to 3.25
(the motion 1.625 times as fast as the run's), so the legs keep pace with
the ground it covers. That's about 1.25 times the dash and 1.9 times the run
(EU, the first area of a quest, once up to speed: 29.2 a frame, against the
dash's 23.7 and the run's 15.3). The moment a living, uncaptured large
monster in your area is engaged with you, or a siege monster is there, the
dash is the game's again, from the next frame. It costs stamina as the dash
does, about 16 a second. Running without R is the game's run. Town has no
dash, so it's left as it is. With the Guild perk Sprinter
([Guild perks](guild-perks.md)) the dash's 3.125 sprints at 4.0625: each
1.3 times as fast.

It's blob code (`blob/sprint.c`) on one of hook 8's calls, the dash's, in a
quest only; the window doesn't switch it. Every hunter's dash makes the
call and is judged by their own engagement bit (`MONSTER_ENGAGED`), so each
console moves the others as they move themselves online. Not yet seen with
two consoles.

What it found (the EBOOT and `game_task.ovl`, EU; the patch finds the dash
on each disc with Sprinter's finder):

- The stick alone runs: group 0's action 1 (also 36, the run straight after
  sheathing) playing `plcom_tbl`'s motion 3 (78 frames, its loop from frame 30) at the rate 2.0. R held is the dash, action 31 (EU 0x09A9E188): the
  same motion, its rate set to 2.5 every frame by four `lui $v0, 0x4020`
  (`+0x3C`, `+0x80`, `+0xAC`, `+0xD8`) and stored at `+0x94` and `+0xD4`,
  and a constant step of 5.0 a frame along the hunter's facing from two
  `lui $v1, 0x40A0` (`+0x1EC`, `+0x22C`). The hunter is in `$s1` throughout.
- Every frame after its first, right after storing its rates, the dash calls
  EU 0x09A6A380 with the hunter in `$a0` and -1 in `$a1` (`+0xE8`), before
  the animator reads them. Rates raised there hold: headless, with that call
  going through a stub that stores 3.25 first, the dash covered 29.2 a
  frame, as with the code's own constant at 3.25.
- A quest run covers ground with the motion's rate: each 0.5 of rate added
  to the dash is about 3.3 a frame (3.0 gives 27.0, 3.25 29.2, 3.5 31.6),
  with the legs keeping pace; the step is a slide on top, left at 5.0.
- The dash takes stamina (`+0x55A`) as it goes, about 11 in 0.7 seconds.
- In the `eu-quest-monster` savestate the Kut-Ku in the hunter's area has
  the hunter's bit in `+0x503`: the dash there is the game's.
- `plcom_tbl` has one other run: motion 38 (32 frames, upright with the arms
  pumping), which the game never plays. Sprint used it once, on the stick
  run out of a fight; it looks like running away, so it isn't used. The bank's
  other looping motions of group 0 (5, 10, 37, 39, 49, 52, 53, 59) are
  walks, carries and crouches; 34 and 35 are the climb
  ([Faster climbing](#faster-climbing)).
- Town has nothing to use: the local hunter only walks (action 1, motion
  0x40 in the village, 2 in the Gathering Hall), and town's motion 0x27,
  which the follow code plays for remote hunters (`lobby_task` EU
  0x09AAE308), is a tired stagger, not a run.

## Faster climbing

`hunter.climbSpeed` (on by default): climbing ivy and vines, up or down, is
1.5 times as fast. Holding R while climbing is the game's own quick climb,
and that is twice as fast as it was: about three times the game's plain
climb. The quick climb costs stamina for the height climbed, as it does in
the game, so a wall takes the same stamina, only less time. It's a patch of
the climb's code words in `game_task` (`src/patches/climb.ts`), on every
disc where its words match. Online, each console runs the other hunters'
climbs with its own code, so they climb as fast there too.

What it found (`game_task.ovl`, EU; the patch finds both routines by their
words on each disc):

- On a wall the hunter is in group 0's climbing actions: 39 holding on, 40
  climbing up (EU 0x09A9ECD8) and 41 down (EU 0x09A9EEF8). They play
  `plcom_tbl`'s motions 34 and 35 in turn, each handing over at a matching
  frame (46, 90 or 44) so the hands stay in step.
- The climb's input check (EU 0x09AA99B0), from actions 39 and 40, reads the
  hunter's copy of the pad (`+0x480`): up (bit `0x100000`) starts 40 and
  down (`0x400000`) 41, or, with R (`0x200`) held and `+0x410` bit 3 clear,
  119 and 120, which run the same two routines with `$a1` 1. Pressing × (`0x4000`
  in `+0x484`) lets go (action 48), as stamina (`+0x55A`) running out does.
- Each routine stores the animator's rates (`+0x94` and `+0xD4`) every
  frame, before anything else: `lui`/`ori` 1.6 for the plain climb, and for
  the quick one 2.5 up (a `lui` alone) and 2.6 down (`lui` and `ori`). The
  animator leaves motions 34 and 35 at the rate the action set (as it does
  the dash's), and the hunter rises or drops as the motion plays, so the
  rate is the climb's speed. A routine also pushes the hunter 3 a frame
  towards the wall (EU 0x09AA9810).
- Nothing else climbs: in a quest's memory (the EBOOT and `game_task`) only
  these routines and holding on start motions 34 and 35, and only the two
  rewritten words store 1.6 to `+0x94`. Each action change (EU 0x09A67530)
  sets the rates afresh, so holding on after a quick climb doesn't keep its
  rate: headless, the hold sat at 2.0 on a paused frame and didn't move.
- Headless (`eu-quest`, the hunter put into action 39 with the input check
  made to read up, and R for the quick climb), 4.2 seconds: the plain climb
  rose 298 at the game's 1.6 and 429 at 2.4; the quick climb 433 for 120
  stamina (of 300) at 2.5, and 870 for 225 at 5.0.

Whetstone writes 2.4 for the plain climb, 5.0 for the quick climb up and
5.2 down. Up's 5.0 fits its single `lui`. Getting on the wall (action 38),
the climb over the top (27) and dropping off are the game's.
