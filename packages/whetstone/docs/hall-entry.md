# Entering a hall online

`online.hallEntry` (on, with `online.play`; `src/patches/hall-entry.ts`,
`blob/hall-entry.c`): the list of Online Gathering Halls opens in a few tenths
of a second, instead of 1.3, and a hall picked from it is walked into in under
one, instead of ten. The others there appear about half a second later. Only the
hunter who enters needs it.

## What the game does

From the press to walking (EU, traced frame by frame in PPSSPP 2.0, which
takes as long over a join as a PSP), one after the other:

| Seconds | What for                                                                         |
| ------- | -------------------------------------------------------------------------------- |
| 2.4     | The system's netconf dialog: opens, scans for the hall's group, joins it, closes |
| 3       | Request 2 counts who's there (below)                                             |
| 1.1     | The hall loads                                                                   |
| 3       | Request 4 meets them                                                             |

Before that, from the press at the door to the list, 1.3 seconds: 0.2 for the
net's bring-up (EU 0x09A70730, the lobby's states 0 to 3) and 1 for request 1, a
scan of the groups.

The net session works through requests, each a 0x28-byte record (EU
0x09A43F7C on) stepped once a frame by its own function: `+0x20` whether it's
under way, `+0x21` and `+0x22` its step, `+0xC` its frames left to wait. The
net manager (`*0x09A0B544`) has a bit for each at `+0x12C0`, which whoever asked
for it waits on, the last one's error at `+0x1AF8`, and at `+0x1AFC` that the
net failed.

- Request 1 (EU 0x088ADF58, bit 1) starts the scan and waits for its event
  (0x088AE074), then reads its list.
- Request 2 (EU 0x088AE0D4, bit 2) connects to the hall's group, waits 90
  frames (0x088AE2C0), and then counts the others with
  `sceNetAdhocctlGetPeerList`: with four, the room is full (0x8052).
- The hall loads: a machine of 12 states (EU 0x09A6CF80), a step a frame. Two of
  them (0x09A78B38, 0x09A78CE0) ask for a list of files one at a time, each once
  the last has come, so in the frame after: 18 frames.
- The session (EU 0x09A6D540): `begin` (0x08899954) clears the members,
  sets its own MAC and starts request 4 (0x088B0F30, bit 8), which tells the
  group of its hunter (message 5) and waits 90 frames (0x088B118C) while the
  others answer. An answer is that hunter's record, which goes into the
  session's members, or an error, which turns the hunter away (0x8072). Then
  the members are copied into the hall's list (0x08899BB0, bit 0x20), and
  message 2 to all of them asks for their hunters.

## What changes

- **The list opens once the server has answered.** The event comes 1.015 seconds
  after the scan starts, as on a PSP, but PPSSPP has the list as soon as the
  server has sent it, a round trip. The wait ends once Whetstone's beacon is in
  `sceNetAdhocctlGetScanInfo`'s list (`rf_hall_listed`, `blob/hall-marks.c`),
  and the game reads it as ever. The network stays busy until the event:
  a hall picked before then is loaded at once and joined after it, and a list
  left before then goes offline after it (0x088AC870). Where the list
  isn't there early, the game waits as it did.
- **No dialog.** The list of halls was a scan, so the hall's group is joined
  straight from its entry there (`sceNetAdhocctlJoin`, which the game doesn't
  import: [calls the game doesn't import](code-loader.md#calls-the-game-doesnt-import)). The game
  hears of a dialog that's opening, then closed. A join takes PPSSPP and a PSP
  0.53 s. One that takes over 5 seconds is left to the
  dialog. In a hall that loads meanwhile it's tried again, twice, and has
  failed after 15 seconds, as the dialog has in PPSSPP.
- **The hall loads as it connects**, when the server's roster says it has a
  place and the hunter picked it: request 2's bit is cleared as it starts. `NET_ERROR` holds
  0xFFFFFFFF meanwhile, which no error of the game's is. With the game's option to pick the hall
  itself (0 at `+0x6ADE3` in the save), it tries the next one when request 2
  finds a hall full (EU 0x09A70ECC), so there the hall waits for that.
- **The hall's files come in a row**: once one is in, the step runs again in the
  same frame, with [load pacing](loading.md#load-pacing) seeing to the load,
  for up to 16 ms of it. 18 frames become 6 or so. The village's areas and a
  hall offline load with the same steps, so theirs do too.
- **The hunter walks in once they're in the group**, and the session with the
  others follows, the game's own steps in their order. `begin` runs as the hall
  loads: it opens the game's own socket, which stops PPSSPP for a round trip or
  two, and that shows once the hunter walks. This hunter is put into
  the session's members right after it, as request 4's first step does
  (0x088B0FF8), so the hall lists its own hunter from its first frame; a list of
  nobody has its window drawn with the name below it. The step itself, which
  tells the group, is held until the network's list is whole. A console lists another only 1.23
  seconds after it joined them, on a PSP and in PPSSPP, and hears nothing
  from it before, so waiting for the others can't be quicker. Before its session
  the game sends nothing, and it has no hunter but its own, so nobody
  sees half of it. `begin` clears every request, so if the hall has loaded
  before the connect is through, it waits for that, and the hall, which takes
  the session's own MAC once, right after it asked, is given it again: with none
  it takes its own hunter for another.
- **Neither wait lasts longer than it has to.** The first ends once the
  network's list of the group is whole: the ad hoc server lists its beacon in
  a hall, after everyone who is there. The second ends once the session also has
  everyone in that list. One who turns the hunter away isn't
  added, so that's still seen; one who doesn't answer (a lost packet, or still
  loading back from a quest) is waited for.

With no beacon, as on another server or with the connection lost, both waits are
the game's, and the hall is counted full by whoever is listed at the end of the
first. `blob/hall-group.h` has the list and the count, which the
[Quest Board](quest-board.md) asks too.

A connect that fails, or finds the hall full after all, sets the net manager's
failure byte, as a lost connection does: the hall says so and walks the hunter
out. The session's
members, the last hall's until a session starts, are cleared as the connect
starts, so a hall it fails for doesn't list them. One who leaves the hall before the session is over leaves without it, from the game's goodbye on (EU 0x08899B94), which comes before it starts to leave. One who has
posted or joined a quest before it's over keeps that role (net manager `+0x12D5`,
3 to 5), which the session's end (EU 0x0889A290) would set to a hall's, 2.

Measured (`hunt party hall-entry`: EU with servers 174 ms apart, and FUComplete):
0.8 to 0.9 s, empty or not, and up to 1.5 s for a hall picked as soon as the
list opens, which waits for the scan. The list: 0.3 s, and 0.4 s with the server
150 ms away.

## Other fixed waits

Looked for in the net session (EU 0x08898000-0x088B8000) and the town's code on
2026-12-28. Left alone:

- Requests 5, 6 and the file transfers wait 60 or 150 frames for an answer
  before they ask again or give up, and go on as soon as it comes.
- Coming back from a quest: none; its 5 seconds are loading.
- A departure's 30, 30 and 60 frames are its animation's.

`pnpm --filter whetstone hunt party hall-entry` times it
([Parties](hunting-bugs.md#parties)).
