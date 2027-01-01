# Quests and rewards

## Key quests

`quests.keyLabel` marks key quests where you pick them: when the quest
counter's card (the Village Chief's, and likely the Guild's, which share
the code) shows a key quest, a yellow star (★) shows in the card's top right
corner, drawn as the card draws "CLEAR!!" in its top left. Key quests are
the ones a star needs cleared before its Urgent Quest shows. The quests
themselves and their titles aren't changed. It runs as blob code on the
[code loader](../README.md#code-loader).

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

## Liver of Legend!

`quests.liverOfLegend` (on by default; off in randomfu) eases the Village 2★
Liver of Legend! (quest 10117, deliver 3 Piscine Livers), which Cephalos
carve:

- It's no longer a key quest: the 2★ Urgent Quest needs the other three
  (10105, 10110 and 10111). The Guild's 3★ Liver of Legend! (1018) was never
  one.
- Cephalos come at the hunter from any distance rather than swimming off to
  other sand. This is every Cephalos, on every quest; Cephadrome is unchanged.
  While a living large monster is in the hunter's area they're as in the game
  again ([Small monsters near a large one](monsters.md#small-monsters-near-a-large-one)).
- Cephalos carve twice (once in the game), or as often as a randomizer left
  it if that's more.

It's all data (`src/patches/liver-of-legend.ts`). What it found (EU; the same
data on US, JP and FUC):

- Key quests aren't read from the quest type's key bit (bit 26). An Urgent
  Quest shows once every quest of a hard-coded list is cleared:
  `keys_cleared(hub, star)` (`game_sub`, EU 0x09C1A820) takes the star's list
  from one of two EBOOT tables of eleven pointers (Guild EU 0x089B1EE8,
  Village EU 0x089B1F14) and walks it with `quest_cleared` until a 0;
  `lobby_task` reads the same tables for the boards. Village 2★'s list is
  10105, 10110, 10111, 10117, 0, so Whetstone writes 0 over 10117. The key
  bit is cleared too, in the quest file and its board record, for
  [Key quests](#key-quests) and the Guild perks' key quest count.
- Op `83 00 N` in a monster's AI picks one of N + 1 cases by the distance to
  its target against N thresholds (monster `+0x648`), nearest first; with no
  target, or past the last threshold, it takes the last case, and a negative
  threshold counts as passed. `bands(monster, set)` (EU 0x09AC73B0) copies
  them from `emChunk +0xA0 + set × 0x20`. Their action starter (EU
  0x09AE8180) loads set 0 unless its fourth argument's low byte is 3 or 4,
  and nine of Cephalos's and Cephadrome's group 0 actions load set 1.
  Cephalos's set 0 is 300, 700, 2500 and 4000; set 1 is all -1, so while it's
  loaded every distance reads as the farthest.
- Cephalos and Cephadrome share an AI root. In the sand (`j81[4]` calm,
  `j81[5]` enraged) every choice but one aims at the target (`13`) and swims
  at it (action 2.3) to attack. The other, action 2.10, swims to the area's
  next sand point after the nearest (a list per species at `emChunk` pointer
  0's `+8`) and surfaces there. The farthest case takes it 24 times in 32 and
  a ranged move (2.14) the rest; the two nearest take it 0 to 4 times in 32.
- Whetstone sets Cephalos's last two thresholds, in both sets, to 1,000,000:
  past 700 it chooses as at mid range, which swims off 6 times in 32 calm and
  8 enraged. Cephadrome's bands are its own.
- A body carve spot's count is the u8 at `+0x2A` of the monster's 52-byte
  `bodytailshiny` row in `game_sub` (mhfu-extract `monsters/rewards.ts`).

## Alternative goals

`quests.alternativeGoals` lets a few quests clear by either of two goals.
Sinking Feeling (Village 1★, quest 10004: deliver 3 Popo Tongues in the
Snowy Mountains) also clears when its Tigrex is hunted, slain or captured.
Its goal line says so in every language ("Deliver 3 Popo Tongues or / Hunt
the Tigrex"). The patch is data only (`src/patches/alternative-goals.ts`).

- A quest has two goal slots (header `0x6C`, `0x74`) and a byte for how many
  must be met (`0x6A`, kept at quest `+0x67C`). The game counts down and
  marks (bit 0x20) every goal, whatever that byte says.
- The clear check (EU `0x0886E828`) tests the met goals by that byte: 2,
  both; 1, the first; anything else, never. The disc's quests need 1 with
  one goal or 2 with two, none 1 with two, and so do the downloadable ones
  (49 and 3). Whetstone makes any other value (0, and 3 and up) mean any
  goal met, and its quests need 3. Its "anything else" branch (EU
  `0x0886E8C8`) goes to the test the other two share, with "any goal met"
  as the value.
- `is_goal(quest, emID)` (EU `0x08870264`), which a kill or capture asks
  (EU `0x0886AEEC`) before it notes the monster for the goal's "met"
  event, walks the two goals. For a monster goal whose emID matches, it
  says yes for 2, yes only for the first goal for 1, and passes it over
  otherwise; any other value says yes, as 2 does (EU `0x088702BC`). The emID
  is compared before the byte is read, so other monsters are never goals.
- The quest file and its board records (whose header copy holds the goals)
  get the second goal, a hunt of the monster (flags 1, the emID, 1), and
  goals needed 3. Each language's goal line gets the alternative added on a
  second line, as the game words two goals; Japanese on the JP disc,
  English on FUComplete. Lines that don't fit among the quest's own
  strings go after its end, the longest first. The file can grow only
  within its sectors (212 bytes for Sinking Feeling) and the loader's
  0x6800-byte buffer, and the quest is left alone where they'd pass that.
  On its board they go in the board file's padding after the last byte its
  records use, read from the file as earlier patches left it.
- A quest is left alone unless it's still as the disc has it: one goal, a
  delivery, and the monster among its large monsters (randomfu keeps the
  option off).

## Shared Urgent Quests

`quests.sharedUrgents` (on by default; off in randomfu) counts a Guild Urgent
Quest cleared in another hunter's party toward your own board and Hunter
Rank, as it counts for the hunter who posted it (their reward money stays
theirs), once your own Guild board would show it: your Hunter Rank has
reached it and its key quests are cleared. A guest's Hunter Rank rises with
it one step at a time, as on their own board. It runs as blob code
on the [code loader](../README.md#code-loader) (`blob/shared-urgents.c`,
`src/patches/shared-urgents.ts`).

What it found (EU, from the EBOOT and `lobby_task`; US, JP and FUC have the
same code elsewhere, found by its words):

- At a clear, `set_cleared(save, id)` (EU 0x0884FE10, just before
  `quest_cleared`) sets the quest's bit in the save's cleared-quest bitfield
  (`+0x4428`), the ID from the save's `+0x6AF12` (the call at EU 0x088751CC).
- Solo, every clear is kept. With other hunters (a session word's bit 0,
  EU `*0x08A631A0 + 0xF7A57C`), it first asks `urgent(id)` (EU 0x08874190):
  is it one of the Guild's 11 Urgent Quests, a list ending in -1 (EU
  0x089A8564): 1104, 1201, 1218, 2120, 2201, 3009, 3103, 3228, 2225, 2226
  and 3233? For one of them it asks `posted(end)` (EU 0x0887CA08, the call
  at EU 0x088751AC), 1 only for the hunter who posted the quest
  (`*0x09A0B544 + 0x12D6`). For the others its `beqz` skips the
  `set_cleared()` call and nothing else: it lands where the `b` after that
  call does. Hunter Rank is worked out from eight of those bits
  ([Guild perks](guild-perks.md)), so a guest's never rose. `posted()`'s two
  other callers are the posting hunter's reward money, left alone.
- The Guild board (EU 0x09A899A0 on) shows one Urgent Quest by its level:
  the save's cached HR index (`+0x44BC`, the HR routine's 0-8, rewritten
  after the clear's bit is set) + 2, any other value none. A jump table (EU
  0x09B0EA40) gives each level's: 1104 at level 2 (HR 1), then 1201, 1218,
  2120 and 2201; at level 7 (HR 6) 2225, then 2226 once 2225 is cleared,
  then 3009 once both are; then 3103, 3228 and, at level 10, 3233. It shows
  it once that level's key quests are cleared (EU 0x09A89F50).
- The key quests are the game's own lists, by level, in an EBOOT table of
  eleven pointers (Guild EU 0x089B1EE8), each ending in 0, which
  `keys_cleared(hub, level)` (`game_sub`, EU 0x09C1A820) reads too
  ([Liver of Legend!](#liver-of-legend)). The table is found through that
  function's `lui`/`addiu`.
- Hook 8 takes that one `posted()` call. The blob answers 1 where the game
  would, and also for an Urgent Quest the guest's own board would show: its
  level reached by the board's own (the cached `+0x44BC`, which the clear
  hasn't yet rewritten), the ones shown before it at that level cleared,
  and the level's key quests cleared. A guest past the level skips nothing,
  so that counts too. The finder checks the game's list holds the 11 IDs
  the blob's table does, in its order.

## Download quests

`quests.downloads` (on; `src/patches/dlc-quests.ts`, `blob/dlc-quests.c`):
the quests the game once offered as downloads are on the disc, as
FUComplete has them, so no save needs them. The Gathering Hall's Event Quest
board lists all 38 Event Quests, easiest first, after any the save has
downloaded (never one twice); the Training School's Challenge Quests (under
Group Training) lists the 14. The ten only Japan got are there too, with
the English text mhfu-extract's data has for them. The other downloads, the
bonuses, are [Download bonuses](download-bonuses.md).

- **The files** are `src/dlc-quests-data.ts`, written by
  `scripts/dlc-quests.ts` from the archive mhfu-extract reads
  (mhfu-extract's README, "Downloadable quests"). EU and US discs get the
  English set (223 KB), JP the Japanese one (178 KB). Five Challenge
  Quests (61001, 61003, 61004, 61009, 61014) lend other gear and items, or
  score them otherwise, in the Japanese set; FUComplete has them as the
  English set does, so JP gets those with their Japanese text and a challenge
  is the same on every disc. They're kept in the
  [town bank](code-loader.md#the-town-bank), which is also read in when the
  Training School loads, as a challenge goes back to it.
- **The boards** (EU addresses) each get download slot `n`'s quest from a
  `slot_get(menu, n)` of their own: `lobby_task`'s (0x09A88370) for the
  hall, `arcade_task`'s (0x09A6E1B8) for the Training School. Hook 8 takes
  their calls, and the loops that stop at the save's six count to 44 in the
  hall and 14 in the Training School, whose list keeps no more. The hall's
  list has room for 99. The Training School computes each quest's file from
  the slot's number as it lists it, so that store is dropped and the blob
  makes it.
- **FUComplete** discs list their own already and are left as they are.

## Names for Japan's event gear

Always in on EU and US discs, not an option (`src/patches/japan-names.ts`,
data only). The gear and items of the ten Event Quests only Japan got (the
Amezari, Famitsu, Dengeki, Pirate J and Magazine sets) are on every disc,
recipes and all, but EU's and US's text calls each one "dummy", name and
description. With [Download quests](#download-quests) their materials can be
won, so the text gets their names: the ones in mhfu-extract's
`names-en.json`, in English in all five languages, and one line of
description. The [Weapon Tree](smithy.md#weapon-tree) and the Item List leave
out what's named "dummy", so this is also what puts them there.

- The text is DATA.BIN 19 to 23, a message file a language
  (`mhfu-extract/src/strings/messages.ts`): names in table 1 (items), 3 and 5
  (weapons) and 7 to 15 (armor), each with its descriptions in the next.
- The files keep their size. A table is a list of offsets, and the leggings'
  descriptions (table 16) repeat about 150 of their texts word for word: some
  of the repeats share the first one's text, and the new strings go where
  theirs were.
- JP and FUComplete discs have the names already and are left as they are.

## Japan's event rewards

Always in on EU and US discs, not an option (`src/patches/japan-rewards.ts`,
data only). Eleven quests pay an extra set of rewards on JP and FUComplete
discs, one roll of the materials that gear takes, which EU's and US's files
leave out:

| Quest                       | ID    | Extra reward                                           |
| --------------------------- | ----- | ------------------------------------------------------ |
| Go Fish Goldenfish!         | 1126  | Amezari Shell ×1 80%, ×2 20%                           |
| Two Little Shadows          | 1219  | Dengeki Ticket ×1 80%, ×2 20%                          |
| A Horde of Congalalas       | 1220  | Famitsu Ticket ×1 80%, ×2 20%                          |
| Two Queens                  | 2230  | Famitsu PO ×1 60%, ×2 20%; PtFamitsuTicket ×1 20%      |
| One-Horned Demon King       | 2231  | DemonKingTicket ×1 70%, ×2 20%; Dengeki Ticket+ ×1 10% |
| Phantasmic Battle           | 2232  | Dengeki Ticket+ ×1 80%, ×2 20%                         |
| Hermitaur Buffet            | 10319 | Amezari Shell ×1 80%, ×2 20%                           |
| Small Shadow over the Swamp | 10417 | Dengeki Ticket ×1 90%, ×2 10%                          |
| Congalala Territorial Fight | 10418 | Famitsu Ticket ×1 80%, ×2 20%                          |
| Whack a Shakalaka           | 11002 | PtFamitsuTicket ×1 60%, ×2 20%; Famitsu PO ×1 20%      |
| Diablos, the Demon King     | 11207 | DemonKingTicket ×1 50%, ×2 20%; Dengeki Ticket+ ×1 30% |

The quest's list of sets has no room after it, so the longer one goes after
the quest's end, in its sectors' padding. The Item List has these rewards on
every disc.

## Endless hunts

`quests.endless` adds an endless hunt to the Guild's boards for each rank:
one large monster at a time on the Jungle at night, a new one two minutes
after each is slain or captured, until the hunter ends the quest.

| Quest          | Board        | Quest ID | Fee     |
| -------------- | ------------ | -------- | ------- |
| Wild Turf War  | Low Rank 5★  | 1221     | 6,000z  |
| Stampede!!     | High Rank 8★ | 2238     | 10,000z |
| Apex Gathering | G Rank G★3   | 3235     | 25,000z |

Blob code runs them on the code loader (`blob/endless.c`), with tables for
each; `src/patches/endless.ts` builds them from the disc's quests and adds
the quests' board records. A quest that can't go in on a disc is left out,
and the others go in.

- The quests: IDs no quest uses. The game keeps clear flags for 2238 and
  3235, but no spare Low Rank ID has one: the flag lookup finds nothing for
  1221 and leaves the flags alone, so clearing Wild Turf War isn't
  remembered. Each loads a plain Guild hunt of its rank on the Jungle at
  night (the template) and rewrites it.
- The monsters: every large monster the disc's quests start on that map and
  the rank's quests have, but the elder dragons, Fatalis, the siege monsters
  and the Vespoid Queen, picked at random, never the same twice running.
  Each starts where the disc's quests start it, at the level the rank's
  Guild quests near that star give it. Its rewards are those of a quest of
  the rank that hunts it alone, leaving out sets with none of its own drops
  at that rank (the Mystery Bone, Cricket and seeds filler: Yian Kut-Ku's
  quests have nothing else); a monster without one gets its capture rewards
  at that rank.
- The contract fees are about 11 times the star's usual fee.
- The quest card's top line reads "Endless Hunt" where it would name the
  quest type ("Hunting Quest"): the card gets that text from one call
  (EU 0x09A8CBF0 in `lobby_task`), which the blob answers for its quests
  (hook 8), so it's centred as the game's. Its colour is still the type's.
- The card's top and bottom rows are hourglasses in place of the type's
  sprites (a Hunting Quest's ▲ and ▼, 432 and 433). The rows come from
  `rows(card, kind)` (EU 0x09A8DA10, called from 0x09A8D8DC), which draws
  one sprite of the HUD's sprite table (EU 0x089391A8) eight times along
  each through `draw` (EU 0x0882C11C); the blob draws the rows itself for
  its quests (hook 8). The type sprites 431-436 are 22x22 cells of
  `cockpit/stgicon.tmh` (EU and US file 80, JP 60), texture 0x8000 set 14:
  a 256x256 8-bit sheet whose 256 palette entries are all in use, each
  sprite one colour at a run of alpha steps. The hourglass goes in the
  empty cell right of 436 (212, 214), in colours of its own: the six pairs
  of one colour's steps closest in alpha are merged to make room (on EU,
  steps 5-7 of 255 apart, in the map emblems). No sprite record points at
  the cell, so 432's is pointed at it while the blob draws, and put back.
- The break: two minutes after each, with the clock stopped. A one-line
  pop-up at the top says for a few seconds who comes next and when, and
  whether supplies came; the next monster comes painted on the map. In the
  break the START menu's Abandon Quest row is End Quest, which ends the hunt
  and keeps every reward; mid-fight it stays Abandon Quest and keeps a third.
  A body still there when the two minutes are up is taken away, as the game
  does at a body's own end (the unit's `+0x1D4` set to 3). A monster killed
  in the air falls until it touches the ground, and only then starts to count
  down; one that never lands stayed for good, and the next never came.
- Online, each game runs the hunt by itself, and all of them have to come to
  the same monsters, as the game keeps monsters in step by their slot alone.
  So the monsters and where they start are drawn from one number and the
  hunt's own. That number comes from the 15 bytes the game shares as an online
  quest departs (EU 0x08A62C8C), which it waits for before it loads the quest
  and seeds the quest's own rolls from (EU 0x0886993C). Offline it's the
  clock's. `hunt party endless` plays five hunts with two hunters.
- The longer the run, the more it pays: each hunt rolls its rewards once for
  monsters 1 and 2, twice for 3 and 4, three times for 5 and 6, four times
  from the 7th. The money is paid in full from the 3rd monster: a run ended
  after one pays a third of it, after two two thirds. The clock gets shorter: 50, 40, 32, 26, 20, 16, 13 and 10
  minutes, then 8. The loaded file's time limit (`+0x5C`) goes with it, so
  Quest Info's quest card and the HUD's clock dial show the monster's, and
  its time spent is the time of every hunt so far, the breaks left out.
  When the run ends, the limit becomes the run's time plus what's left, so
  what the game measures from it after (limit less time left) is the whole
  run's.
- Supplies shrink: for monsters 1 and 2 the pouch is topped up from the Item
  Box (what it held at the start, every slot of it) and the supply box filled,
  half of each for 3 and 4, a small supply box for 5 and 6, nothing from the
  7th but a 1 in 10 chance of a small box.
- Three faints, Time Over or abandoning mid-fight end it as a failure,
  which keeps a third of the rewards. Before the first monster is hunted
  they're the game's own failure, with no rewards: the row is the game's own
  Abandon Quest, and the game's own faint count fails the quest (the game
  counts no faints, but each takes a third of the quest's zenny, so the
  zenny is left at one faint's cost before the third).
- The quest's info screen (START → Quest Info) shows the goal as "Large
  Monsters" with the monsters hunted so far, and both money lines as what
  the run pays so far. The run's goal can't be met (99 of monster 200,
  which has no name) and its zenny counts faints, so the blob answers four
  of the screen's calls (`src/patches/endless-info.ts`; EU 0x08849D7C): the
  goal's name, its count (in the screen's one-number style, HUD +0x5E6 bit
  0, as for treasure points), and the TtlReward and RwdRemain numbers. The
  run has the one goal, as a quest with one goal does; the second is empty.
- The rewards are one pile on the game's reward screen, with no time limit.
  Up to 32 kinds of item show in the game's 8 × 4 grid; past that (up to 91,
  as for the Guild perks' [Victory Spoils](guild-perks-starter.md#victory-spoils))
  the same screen shows 13 × 7 smaller cells, its name and price lines lower
  (`src/patches/endless-grid.ts`, a copy of the game's grid function with
  its layout's numbers changed). Send All to Item Box sends the whole pile,
  and End sells what's left of it.

What it found (EU; the same code on US, JP and FUC):

- A quest's large monsters are read from a table at quest +0x71C:
  `{1, 0, species list, records}`. The species list is four em IDs, -1
  where unused; the game reads all four, and a shorter list makes it take
  the next record's bytes for more species (a crash at the first spawn).
- The game keeps the number of "Time left" warnings to give at quest +0x83,
  at most 2 (`min((time - 1) / 9000, 2)`); more makes it show the warning
  every frame.
- The reward screen's update and draw read the rewards box at save +0x390
  (32 items), its state at HUD +0x120A and frames left at +0x1214. The grid
  is drawn by one function (EU 0x0882545C), called four times from the
  draw; End sells through a value function (item table +0x10, 24 bytes an
  item) and `add_zenny`.

For testing, `endlessTest` puts the three first on the Village Chief's 6★
board (`level6.mib`), rolls their rewards four times as often and rolls
every monster's rewards once more at the end, to fill the big grid.

## Snappy Litter!

`quests.overrun` adds Snappy Litter! to the Guild's High Rank 6★ board
(quest ID 2014): a pack of eight Velocidromes in the Jungle by day, out at
once, and the goal is to hunt all eight. The fee is 1,200z, the reward
20,000z and the penalty 6,700z, a third of the reward.

Blob code runs it on the code loader (`blob/overrun.c`);
`src/patches/overrun.ts` picks the quest it starts from, finds the game's
spawn on the disc and adds the quest's board record.

- The quest: an ID no quest uses but the game keeps a clear flag for, as
  with Stampede!! ([Endless hunts](#endless-hunts)), so clearing it is
  remembered. It loads a High Rank Guild hunt of Velocidromes in the
  Jungle, whose text it has (the template: 2006, Flanked by Velocidrome, on
  an unshuffled disc), and rewrites it: its ID, text, money and the goal's
  count, 8. The text goes in the template's own. 2006 has two Velocidromes,
  one after the other on a track; its list is ended after the first (the
  second record's emID made 0xFFFF), so the second doesn't come as a ninth.
- The pack: the game has two tracks of large monsters, which is why a quest
  has at most two out at once. Their waves come out through one routine,
  `spawn(monsters, record)` (EU `game_task` 0x09AB2958, US 0x09AB2A58,
  JP and FUC 0x09AADC28): it sets up a unit for the record's monster in a free
  slot, gives it a slot (the slots up to the tracks' count are kept for
  them, and any after takes a large monster too) and places it from the
  record. Once the template's Velocidrome is out, the blob calls it for
  seven more, one a frame, with copies of its record set 700 units apart in
  a ring around where it starts. A Velocidrome of the same species shares
  its model, so seven more take little memory. Every Whetstone disc is
  offline ([No online play](boot.md#no-online-play)), so only the one game
  lets them out.
- Their toughness: a unit's attack, defense and health come from its
  difficulty row (unit +0x4BC, s8; `hp(unit, 0)`, EU 0x09AC9020, reads the
  row in the quest's table, health once at the spawn into +0x2E4 and the
  maximum +0x41E). The game takes the row from the unit's record (its
  power, +5) only in the tracks' slots, below 2 (EBOOT EU 0x08872FB8,
  matching the unit's index over quest +0x768); a unit past them gets the
  quest's default row (quest +0x7C0, from header byte 0x4B), which isn't
  the template's Velocidrome's. So each of the pack takes the first one's
  row and health once it's out.
- Bit 0x4000 of the quest type (header 76, kept at quest +0x28) fixes the
  rows: without it the game moves the quest's stat table and each track
  monster's row up or down at random within its band of eight (EBOOT EU
  0x08872BFC). 2006 has it, so the first's row is its record's power, 20,
  and the pack's with it; the quest keeps the bit.
- If some of the pack find no free unit slot within 600 frames, the rest are
  given up and the goal (quest +0x72E left, +0x73E as set) is lowered by as
  many, so the quest can still be cleared.
- The kills: the game finds a dead monster's record by the index in it
  (+0x2C) through the quest's load list (quest +0x71C: 16-byte entries of
  the file's small and large monster tables), and marks it slain. The
  pack's records each have an index of their own (from 0x40), and the load
  list is copied with an entry for them added; if the game sets another,
  the copy is made again. Every kill counts for the goal: the game counts a
  Velocidrome down whichever record it came from.
- The pack moves between areas together: the others follow the template's
  Velocidrome as it changes area.

## Quest end

Once a quest is completed, the hunter has two minutes to carve, mine and
gather, and the player ends it when they like: the START menu's Abandon Quest
row, no use by then, is End Quest, which asks Yes or No (from No, as Abandon Quest
does) and goes on to the rewards. The menu opens on it, and a strip in the bottom
left corner says "START End Quest": the item bar's name strip (HUD sprites 33, 34
and 35, as under the item's name), level with it and as far in from the edge, as
wide as its words need, with them at the item's name's size (glyph 14) and height,
and no time. It shrinks with HUD size towards its corner, and goes to the
screen's side and bottom with HUD width and HUD at edges, as the item bar does
(`rf_ratio_corner`, `blob/ratio.c`). Online, End Quest takes
that hunter to the rewards at once, as in the newer games; the others hunt on
until they choose it or their two minutes run out. It's on every disc with
the START menu entry, with no option; without the entry, the wait is the game's.
It replaced `quest.endWait` and the START menu's After a quest setting (Normal,
Short or Instant), which older settings may still carry (`RETIRED_OPTIONS`).
The last frame of the wait is where the offer of an emergency quest is made,
the game stopped under it ([Emergency quests](emergency-quests.md)).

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
- Online, state 2's step 0 sends the others a ready packet (type 0xC) and sets
  the hunter's own bit in +0x110; the others' packets set theirs (the handler,
  EU 0x08870548, does so in any state). Step 1 (EU 0x0886B654, which the patch
  checks) waits until bits 0-3 are all set, empty places counting, or 3
  minutes, then sends a second packet (0xD); step 2 waits likewise for bits
  4-7. Ending the quest set only the hunter's own state, so online it waited
  there for the others' two minutes. After End Quest the blob sets the bits
  each step waits for, so that hunter goes on at once; their packets were sent
  first, so the others' sync doesn't wait for them later.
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

## Time spent

A quest's Quest Info (START → Quest Info) shows how long the quest has run
under its time left, as "TimeSpent:07:46". It's blob code
(`blob/quest-time.c`) on the START menu's hook, so every disc with the START
menu entry has it, with no option. It's the quest's time limit less its
time left, as the game measures the time played, so the pact Time limit,
which cuts both, keeps it right. A pact that fails the quest runs the
clock down, and keeps the time played until then for this line (the blob's
`rf_pact_spent`). An endless hunt sets the clock and the loaded file's limit
again for each monster (the quest card and the HUD's clock dial show the
monster's), and counts the time of every hunt so far, not the breaks
(`rf_endless_spent`). An emergency quest's second hunt sets the clock to its
own time, and a win puts the file's limit back up by the first hunt's, so
the line counts both hunts (`blob/emergency.c`).

What it found (EBOOT, EU; `src/patches/quest-time.ts` finds it on EU, US, JP
and FUC, whose code differs: JP's makes the digits full width):

- Quest Info's first page (0x08849D7C) prints "TimeRmain:" with
  `label(printer, 0xFC, 0xE0, 5, "%s", text)` (0x088915B0), 5 its yellow,
  sets the printer's colour, then calls `time(hud, 0x142 + dx, 0xE0, 0)`
  (0x08849E74), `dx` the label's extra width in the game's language.
- `time` (0x0881A8F8) reads `quest_time(quest, which)` (0x0886A35C): with 0
  the ticks left (quest +0x10, at least 0), with 1 the quest's limit (`+0x10`
  of what quest +0x68 points to: 90000 for 50 minutes). It prints minutes
  and seconds. The quest card calls it with 1 for the time limit.
- Its other calls of `quest_time(quest, 1)`: the clock set to the limit at
  the quest's start (0x08869CFC), the HUD keeping both for its clock dial
  (0x08816EA0, 0x08840364), a goal flag that checks half the limit has gone
  (0x0886E478), and five that take the limit less what's left as the time
  played: minutes against tables of thresholds (0x0886FE58, 0x0887D370),
  seconds (0x0887EB94), under 30 seconds (0x088CB3E0) and the card's
  minutes (0x0886F190).
- The screen's call goes through hook 8. The blob makes it, then a row
  further down prints its label with the screen's label print and calls
  `time` again with the quest's clock set to the limit less what's left for
  that call, so the value is in the game's own digits on every disc.

### Goals the screen leaves out

The same blob code shows a monster the quest needs hunted besides, which the
pact [Added monster](pact-monsters.md) asks for as a second goal, where the
game's screen has no line for it. The screen lists one kind of goal by the
quest's type (HUD `+0x584`, set at EU 0x08829674): a delivery its items, an
elder dragon's quest the dragon (HUD `+0x5E6` bit 1), and a quest to hunt every
monster its own, one by one (bit 2). On those the goal goes under what's
listed, with the screen's own "Monsters Hunted:" heading (but on the last,
which has it already), name and count, so in the game's language. Other hunts
and slays list both goals themselves. The rest have no list to add to, and are
never offered the Added monster: the Paw Pass hunts (bit 0, one number), the
sieges (layouts 3, 4 and 6; no quest on their maps has two large monsters out,
so there's no room for another) and the Training School's. A goal that isn't needed, as Sinking Feeling's
Tigrex ([Alternative goals](#alternative-goals)), isn't shown.

## Skip empty Comrade's items

`rewards.skipEmptyComrade`: after a quest the game shows a Felyne Comrade's
items on a reward screen of their own, empty when they brought nothing back.
With this on, the results go straight on, as they do without a Comrade.

The quest's results step (EU 0x08874C58) fades that screen in before it rolls
the items, so the blob (`blob/empty-comrade.c`) takes the fade's call and the
second fill's: the fade waits for the items, and with all 16 slots empty the
step's phase goes past the screen.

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

## Out-of-reach carves

`rewards.carveRescue` is for a large monster that died where the hunter can't
carve it: past an area's edge, in lava or water, or out of bounds. When a
quest is cleared, the body and severed tail carves left on any large monster
the hunter never came close enough to carve are rolled with the game's picker
on the monster's own list and added to the rewards, tagged as bonus rewards,
as [Victory Spoils](guild-perks-starter.md#victory-spoils) does, never an
Account Item. Bodies gone before the quest ended count too.

The rule is whether the hunter ever came close enough, not whether they could
have: telling the two apart would mean knowing which floor the hunter can
walk to, and the stage collision doesn't say. So a body the hunter never
walked over to is paid too, whether it died far off or while they were in
another area. A body the hunter came close enough to carve, and left, pays
nothing; that is Victory Spoils', which pays every body, reached or not.

"Close enough" is the game's own test, the one that decides whether ○ carves
(EU 0x0886CEA8, a carve spot record of 0x20 bytes):

- the spot's area (u16 at `+0x18`) is the hunter's (`+0x29A`);
- the hunter's height is no more than 200 below the spot's (`+4`) and under
  100 above it;
- seen from above, the hunter is within the spot's radius (f32 at `+0xC`, 427.5
  for a Yian Kut-Ku) of its x and z (`+0`, `+8`).

The hunter the HUD shows is checked against every large monster's spot each
quest frame; once it passes, the body counts as reached for the rest of the
quest. A slot whose body moves further than its radius between two frames is
taken to hold another body, which starts unreached. Bodies gone are kept by
list, their carves summed apart for those reached and those not.

It rides on Victory Spoils' tracking of the 20 spots (`blob/perks-spoils.c`),
so it goes in with the Guild perks, owned perk or not. With them off, or left
out of the disc, it's reported as not applied.

## Reward screen categories

Baked into every disc whose EBOOT matches (no setting; five hook 8
calls). On the
quest reward screen, each occupied 22 × 22 slot's black background is tinted by
where the reward came from — blue **Quest** (main table `0x8000`), gold
**Bonus** (extra `0x8001`, conditional tables, Guild perks' Elder Hoard), green
**Capture**, orange **Break**, crimson **Pact** (Hunter's Pact: its items, and
the main table's draws its quest rewards added) and purple
**Dire monster** (the draws [Dire monsters](monsters.md#dire-monsters) add) — and a
matching source label box with a colour swatch sits above the reward box beside
the Zenny box (`x = 216, y = 4, w = 140, h = 24`) for the hovered item.
A pig snout stamped on a slot's bottom-right corner marks a reward
[Poogie's luck](poogie.md#poogies-luck) made rarer: one of its rolls drew a
rarer item than the first roll did, so without the luck the reward would
have been a commoner one. A lucky roll that drew nothing rarer, or only the
same item at another amount, gets no stamp. A purple gem on a slot's
top-left corner marks a draw a Dire monster added: `elite.c` tells
`reward-colors.c` which of the main table's draws are its own
(`rf_reward_elite_draws`, bit k for the kth), and the roll tags those
**Dire monster** as it makes them, then forgets them for the next quest.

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
- `reward_grid` ends with `0x08832b98(hud, 0)` at `+0x648` on every path,
  after the icons, the cursor frame and the item's lines. Hooking it (the
  game's call first) draws the snouts on top, as 1-pixel-high fills of an
  8 × 6 pattern. A cell holds only its icon (one 22 × 22 sprite); the
  amount is in the line under the grid, so the snout covers nothing but the
  icon's corner.
- Poogie's picker (`rf_hook5`, `blob/poogie.c`) tells `rf_reward_picked`
  the quantity pointer, the item and whether a later roll beat the first.
  A quest, capture or break reward's quantity pointer is its reward box
  slot (`save + 0x392 + slot * 4`), so the stamp goes on that slot and the
  sort mirror moves it like the categories. The main table's forced pick
  doesn't count: the quest reward walk calls the picker for it, then puts
  the list's first entry over it. That pick's slot is the one the main
  table's first passing draw names, so a pick into another slot doesn't
  take its place. Elder Hoard places its one pick with `rf_reward_tag_pick`,
  which stamps the slot if the last pick into no slot was lucky and of the
  same item; `rf_reward_tag` (Victory Spoils' stacks of carves, the Hunter's
  Pact, the endless hunts) takes no luck. A stamp goes with its tag when the
  slot's item changes. The endless hunts' merged pile (more than 32 kinds)
  has no stamps.
