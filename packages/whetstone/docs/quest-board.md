# The Quest Board online

`online.questBoard` (on, with `online.play`; `src/patches/quest-board.ts`,
`blob/quest-board.c`): in the Online Gathering Hall, the Quest Board shows
"Processing..." for less time as it opens, and again once a posted quest is
picked, before it asks whether to join. Only the hunter at the board needs it, not the one who posted the quest.

## What the game does

The board is a state machine in `lobby_task` (EU 0x09A8E188), on an object at
+0xA780 of the town's, stepped once a frame. Its step is the first byte:

| Step   | What it does                                                                                        |
| ------ | --------------------------------------------------------------------------------------------------- |
| 0-3    | opens, and asks the hall for the posted quests                                                      |
| 4      | the list                                                                                            |
| 21, 22 | an Event Quest (60000 and up) only: "Processing..." for 16 frames each, then its file from the host |
| 5      | asks the host whether the quest is still open: a round trip                                         |
| 6      | reads the quest, with "Processing..." for 16 frames (half a second) however soon that's done        |
| 7, 8   | asks the hunter whether to join                                                                     |
| 0x13   | it couldn't                                                                                         |

Step 1's ask goes to everyone in the hall at once (the session's request 7,
stepped once a frame at EU 0x088B40B8: message 0xD), and then the game takes
answers (message 0xE) for 90 frames, 3 seconds, however soon they come. Every
hunter answers, those with no quest too.

An Event Quest isn't on the disc, so the host's game sends it, though the guest
may have it too: a transfer at +0x1B00 of the net manager (EU 0x0889E47C
starts it, 0x0889E508 steps it once a frame). It asks for a part by its number
(message 4) and, once it's in (message 5), for the next: 36 parts of 0x2E0
bytes and one of 0x80, so 37 round trips one after the other. A part that
doesn't come is asked for again after 150 frames, five times.

## What changes

- **The list as soon as it's known.** The 90 frames end once every other hunter
  in the hall, by the session's own list of them, has answered, and at once in
  an empty hall. The ad hoc network's list of the group
  (`sceNetAdhocctlGetPeerList`) has to agree: a hunter it has whom the session
  doesn't know yet, as just after joining, is waited for. It counts only with
  the server's beacon in it, which a hall's always has: a lost connection's
  list is empty too. If someone doesn't answer (a lost packet), or the hall
  looks empty without the beacon to say so, the frames run out as before, so
  no quest is missed that the game would have listed.
- **Parts at once.** The host answers each ask by itself and keeps nothing
  between them, so the guest's disc asks for 8 parts at a time and for the
  next as each comes in: what the 8 KB buffer of the game's socket takes with
  room to spare, as all of them may come before the game reads one, and a
  packet that doesn't fit is lost. One that hasn't come in 45 frames is asked for
  again. The game's own step still does the rest: its first ask, a host who
  has gone, giving up, and the end, once every part is in. A part outside the
  file is dropped, which the game would have copied where it said,
  and so is one from another hunter than the quest's: a part asked for twice
  may come after its file is done, as the next one is coming.
- **No wait for show.** Steps 6, 21 and 22 last a frame, or as long as the
  reading takes.

Seen on EU headless, the two hunters on linked servers with 174 ms between them
(Germany to Singapore), from the pick to the question:

| Quest          | The game's own | Now   |
| -------------- | -------------- | ----- |
| the Guild's    | 0.9 s          | 0.4 s |
| an Event Quest | 10.0 s         | 2.2 s |

`pnpm --filter whetstone hunt party quest-board --servers 2 --apart 174`
measures it ([Parties](hunting-bugs.md#parties)).
