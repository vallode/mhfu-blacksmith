# Poogie's luck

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
- Each pick is told to the reward screen, which stamps a pig snout on the
  rewards the luck made rarer ([Reward screen
  categories](quests.md#reward-screen-categories)).
- `?poogie-test` in randomfu's web app's address (`apps/randomfu`) builds a test disc where a happy
  pick rolls 1025 times, all but guaranteeing the rarest entry.

The luck was confirmed in game on carves and quest rewards when it was
patched EBOOT code. Not yet tried in game since it moved into the blob,
nor the counting.

## Poogie's Pen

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
| Poogie's Pen      |     20 |        1,000 | A lucky pick rolls once more                                                  |
| Belly Rub         |    200 |        8,000 | A tumble brings luck too, a roll less than a happy pet                        |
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

## Poogie follows

`poogie.follow` (on). Once you've met, Poogie comes along when you go into
Pokke Village or the Gathering Hall, from your house, the farm, a quest or
anywhere else. It trots after you, lies down when you stop, and can be petted
there with the talk button as at home, with the same outcomes: a happy pet
brings its luck, a pet let go too soon can be tried again, and a tumble sends
it off until your next hunt: it runs for home, or in the hall for the door, and
is gone from sight there, or sooner if something stands in its way. There's still one happy pet a hunt; after it,
Poogie keeps following. When someone else to talk to is in reach, the button
talks to them. At home nothing changes.

What the game does (`lobby_task`, EU addresses; the code is the same on US, JP
and FUC, elsewhere):

- Each town stage has a table of NPCs, 0x18 bytes a row: ID, place in the
  table, kind, facing, size and a script. Six pointers (0x09B0AD68) and six
  counts (0x09B0AD80) are for the House, the village, the kitchen, the farm,
  the hall and stage 0x11. The spawner asks `spawns(npcs, index, stage)`
  (0x09ADC478) of each row.
- Poogie, NPC 0x1D, has a row in the House and one in the village, the last
  of 16. Event flag 0x1D says the hunter has met it. From then on it spawns in
  the village only when happy from a pet: the town object's `+0x1C` is 0 content,
  1 sulking, 2 happy, 3 a tumble just now. So the game's own Poogie follows
  you out after a happy pet, but can't be petted there. Its model is loaded in
  every town stage, the hall's too.
- A script is a list of waypoints, 20 bytes each: a place, an action and how
  long. Action 0x8D follows the hunter, 0x86 lies down and gets up to follow
  when the hunter is over 130 away. In the village, a Poogie over 5,000 away
  starts again from the house's door. A happy Poogie's script (the pointer at
  0x09B09C3C) follows from there.
- The search for whom the hunter can talk to (0x09A79A60) offers each NPC to
  `consider(town, hunter, unit, &found, facing)` (0x09A79DF0) in the table's
  order. In the House and the village it passes over a Poogie that isn't
  content (0x09A79C00) before it asks.
- After a pet let go too soon, Poogie walks to its script's place before it
  does the script's action. After a tumble it runs home in the village, waypoint
  by waypoint (action 0x8B). Elsewhere it aims at the door once and runs
  straight on for 700 frames (0x8A), then stands: right for the House, but in
  the hall tables and walls hold it, and it runs on the spot.
- Lying down (0x86) sets bit 0x20000 of the unit's `+0x288`, which holds it
  still, and getting up clears it. At home Poogie never lies like that, so a pet
  (action 0x64: it turns, walks up to the hand, is petted) doesn't clear it.
- A pet's music is tracks 0x18EC while you pet, then 0x18ED happy or 0x18F4 too
  short, on the second music channel. As it starts, the village alone turns its
  own music down to 50 (0x09AACD7C); every stage puts it back after. A tumble's
  0x18EA is loaded in every stage.
- A stage's tracks are loaded ahead by 0x09A78B38, from a table (0x09B03D18)
  with a slot layout and a list of (slot, track) pairs for each stage. The
  hall's list doesn't have those three, so a pet there was silent. The layouts
  (in the EBOOT, 0x089AC1A8) are 21 slot sizes each; the hall's uses eight.

How Whetstone does it (`src/patches/poogie-follow.ts`,
`blob/poogie-follow.c`), on hook 8's calls of those two functions:

- Poogie spawns in the village and the hall when it's met and content or
  happy, with a script of the blob's that starts at the hunter's side and
  rests. Its place is kept at Poogie's own while it's about, so a pet let go
  too soon doesn't have it walk off.
- The hall's table has no room for a ninth row. Its count on the disc is one
  more, and when the hall's first row is asked of, its rows are copied into the
  blob with Poogie's after them and the table's pointer moved there. The
  village's code is read again after each quest, so this is done again then.
- The search's check for the village is for the House instead on the disc, so
  `consider` is asked of Poogie every frame in the village and the hall. After a
  tumble that's where the blob watches it: in the hall it gets a script to the
  door, and there, or once it has come less than 60 in 30 frames, in the
  village too, it fades out and is put beyond the walls.
- A pet's start turns the stage's music down (0x09AACDA4), and on that call the
  blob lets a Poogie that was lying down move again. Without it, it never came
  up to the hand, nor ran off after a tumble.
- As the hall's tracks load, the blob gives it a list with the village's three
  after its own eight. Their slots' sizes are on the disc, the same as the
  village's; the hall's still end well before the village's do. FUComplete
  keeps its 38 Event Quests on the end of the hall's music file (JP 6594,
  0x1A6800 bytes in a slot of 0x156800; the board reads them there, at
  0x08CD3EC0), so the hall's own slots are first made as big as their files:
  until 2026.12.24.2 the pet's tracks went over the quests from the second
  on, and the board listed two. The music is
  turned down everywhere but in the House, where it's low already.
- Poogie is last in both tables, so by its turn in the search `found` says
  whether anyone else is in reach.

Only you see your Poogie: in an online hall each player has their own.
