# Download bonuses

`village.downloadBonuses` (on; off in randomfu; `src/patches/download-bonuses.ts`, a patch of code
words, no blob): what the game's Bonus downloads gave is unlocked for every
hunter. The quests are [Download quests](quests.md#download-quests). The game
lists eight kinds of bonus (its Download menu, DATA.BIN file 19, table 18, 52
to 59), and each is one or more bits of the save's word at `+0x6ADF8`:

| Bonus                           | Bits                            | What it gives                                                                                                                                                            |
| ------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Wandering Felyne Chef × 3       | 0x1, 0x2, 0x4                   | A visiting chef with a coat no other has (16, 32 or 33); with all three, any of them                                                                                     |
| Title × 14                      | 0x8 to 0x40, 0x4000 to 0x800000 | Kokoto, Jumbo, Minegarde, Dondruma, Bookworm, Imper.Scholar, E.Dragon King, Schrade, Hunter's Soul, Diva, Bee's Knees, Reaver, Famous, Electric (not in the bits' order) |
| Piggie's Fashions               | 0x80, 0x100, 0x2000             | Angel Leotard, Sleepy Pig White, Mafumofu Jumpsuit; JP also 0x200, the Famitsu outfit                                                                                    |
| Farm Equipment                  | 0x800                           | Trenya's Boat can be built before the story allows it                                                                                                                    |
| Peddling Granny's Special Items | 0x1000                          | Her stock 1 (byte 0, white straps), which she has first, then as often as the other four                                                                                 |
| Pokke Points                    | 0x1000000                       | 3,000, once: save flag 0xCA                                                                                                                                              |
| Felyne Comrade Armor            | 0x2000000                       | Felyne Samurai                                                                                                                                                           |
| Felyne Comrade Skill            | 0x4000000                       | The Dragon Element one                                                                                                                                                   |

What it found (EU addresses):

- The word isn't part of a character. Loading a save ORs in the save file's
  own copy (0x088BB2D4, 0x088BDEC8), and `download_task` ORs in a new
  download, in both places. No bit but these is read.
- Each bonus is an `lw` of the word and an `and` with its bit where it
  matters: 19 in the EBOOT, 5 in `game_sub`, 4 in `lobby_task` (5 on JP), one
  each in `edit_task` and `cont_task`. The patch loads -1 in place of each
  `lw`. The word is left as it is, so the save doesn't say anything was
  downloaded, and a disc without the setting goes back to the game's own.
  What a bonus gave stays: the points, a chef hired, armor made.
- EU and US have no Famitsu outfit: its name is "dummy" there (file 4781,
  table 3, 105) and the outfit list doesn't test its bit.
- **FUComplete** sets most of them itself, by loading 0x07FFFBFF in place of
  the word. The patch does the ones it left (a new hunter's first stock and
  Pokke Points), and mends two it got wrong, which load the constant into one
  register and test another: the Granny's stock as a hunter is loaded (JP
  0x08856B6C) and one of the two checks for the Dragon Element skill (JP
  0x09C2229C).
