# Online Gathering Hall

Part of [online play](multiplayer.md#online-play) (`src/patches/hall-marks.ts`,
`blob/hall-marks.c`): the Online Gathering Hall opens only on Whetstone's
server; its list of halls puts "●" and a count after each hall with hunters
in it, and "● Hunters inside" under the list; with the cursor on such a hall,
the list's heading says who's in it: "In the hall:" and the hunters there,
and "On a quest:" and those out on one. Joining a hall is quicker too. In a
hall and its quests, the [Wardrobe](items.md#wardrobe) says each hunter's look
on a PDP socket of its own, port 20102, so a look changed there reaches the
others.

## What the game does

EU addresses:

- Choosing Online Gathering Hall runs a state machine (`lobby_task`, EU
  0x09A70730, state at `+0x1C`): the net's bring-up, a scan
  (`sceNetAdhocctlScan`, an op of the net manager started by EU 0x08899874),
  and only when that's done the list (state 5). The game doesn't scan again
  while the list is up.
- The scan's end (EU 0x088B0724) reads the scan with
  `sceNetAdhocctlGetScanInfo` (EU 0x088B07F8, 812 bytes of room: 29 entries)
  and fills the table of the 24 halls (EU 0x09A28950, 16 bytes each): the
  group's name, "MHP2Q0" and the hall's number from 00, then `+0xC` set for
  each group the scan listed. A group exists while anyone is in it.
- The list's draw (EU 0x09A78F30, the cursor in `$a1`) puts its window up (x
  0x4D, width 0x146), prints its heading, `message(texts, id)` (EU
  0x09A7B790, called at EU 0x09A78FD4 with the id at EU 0x09B052F6) by a
  centred two-line print (EU 0x08827918), then for each row sets the
  printer's colour (2 for the cursor's row, 0 for the others), gets its name
  with `name(hud, row, text)` (EU 0x08832884, "%s %s" of the label and the
  number) into a 32-byte buffer and prints it (EU 0x08891474). The columns'
  x (halfwords at EU 0x09B03E74-0x09B03E7E, read only by this draw) leave no
  room after a left-column name before the right column's cursor arrow.
- Joining, the game counts the group's other members with
  `sceNetAdhocctlGetPeerList` (EU 0x088B0628 for the size, 0x088B0674 for the
  list, 18 at most) and, with four there already, says the room is full
  ([Six hunters in a hall room](multiplayer.md#six-hunters-in-a-hall-room)).
- The game connects through the netconf dialog: `sceUtilityNetconfInitStart`
  (EU 0x088AC494, its params at EU 0x09A1DB0C, the group's name at EU
  0x09A1DB00) with action CONNECT_ADHOC (2) at `+0x30`. A connect looks for
  the group first: on a PSP, and in PPSSPP since its October 2026 timing
  change, it takes 3.5 s to join a group and 4 s to make one. JOIN_ADHOC (5)
  takes a scan (1 s) and the join (0.53 s). PPSSPP's dialog scans until the
  group is listed, so it needs one that's there. Older PPSSPPs (1.20)
  connect in 1 s and join at once.
- The hall's packets are PDP datagrams on port 20000, each with a 24-byte
  header (`+5` 0x10, `+6` the type, `+8` the rest's length, big endian,
  `+14` the MAC it's for), sent as broadcasts: PPSSPP's relay sends one to
  each peer the ad hoc server has told it of. A hunter alone sends nothing.
  Type 0x62 (a hunter coming in) and 0x64 (its card and place, every 2/3
  second) carry the hunter's name at `+0x1A` (UTF-16, 10 characters), and
  0x61 (every 2 seconds, 186 bytes) its state in the last byte: 2 in the hall,
  3 with a quest taken, 5 out on it, with the MAC of the hunter who took it
  just before.

Each frame `lobby_task` checks the net manager's failure byte (`+0x1AFC` of
`*0x09A0B544`, EU 0x09A707D4): set, with the WLAN switch on, it shows the
communication error, its text from `message(texts, id)` (called at EU
0x09A70814 with the id at EU 0x09B052F2; `lobby_task` has four such calls, at
EU 0x09A6DEF0, 0x09A6FEBC, 0x09A70814 and 0x09A70A30), in a window that waits
for ×, and walks the hunter back out into the offline hall. The net's teardown
clears the byte (EU 0x08898904).

## Who's in each hall

Whetstone's server knows who's in each hall's group, and reads each hunter's
name and state from the hall's packets it relays
(`apps/adhoc-server/src/hall.ts`), whatever the disc. So that a hunter alone
in a hall still sends them somewhere, the server tells a disc of this version
(`WHST00002` and later) of the beacon as a peer in a hall, as it does in the
village for linking; the blob takes it out of both of the game's peer lists,
or the game would count it as a hunter (the fourth hunter would find the hall
full). A hunter whose name the server hasn't read (one on an older disc,
alone) is listed by their PPSSPP nickname.

To a disc of this version, a scan lists more, sent in this order (PPSSPP puts
each new group in front, so the last sent is listed first):

- every hall, as if each had someone in it, with the BSSID its group has or
  would have;
- two entries a hunter: the name's halves (4 UTF-16 characters each) as the
  group name, and BSSID `06`, the hall, the hunter's place, the half, the
  state, `57`. A hall goes in whole or not at all (8 hunters at most), and 64
  hunters in all, so a busy server can leave some halls out;
- a header, `WHSTHALL` with BSSID `06 FF`, a bit for each hall with anyone
  in it (halls 0-7 in the first byte), and how many hunters the roster lists;
- the beacon, last as before.

Other groups (the village's, Group Training's, version 1's halls) were sent
first, so they're at the end of the list: a short buffer loses them before
any of these.

The blob takes the scan's `sceNetAdhocctlGetScanInfo` call through hook 8 and
makes its own, with room for 160 entries (the worst case above is 154), and
keeps the roster: each hall's hunters, their names and states. A hunter
counts once both halves of its name are there, and the counts are used only
if the roster has as many hunters as the header says; otherwise every hall
in use gets a plain "●", as it does when the server left it out. The game
gets the rest in its own buffer, as a server without a roster would list it:
the beacon, the other groups, and only the halls the header says are in use,
so the game's table marks those. From a server without the header (an older
one), the halls it lists are the ones with hunters in, and the marks are all
there is. A scan whose call fails forgets the last one's halls and roster.

The name call adds " ●" to the name of a hall the game's table marks, and
the count from the roster after it ("Gathering Hall 01 ●2"); it notes the
cursor's row by the printer's colour (2) as the draw sets it before the call,
and prints the legend under the last row. The heading's call, the frame
after, gets the cursor's hall's hunters: "In the hall: " and the names of
those not out on a quest, and on a second line "On a quest: " and those out
on one (state 5); a hunter with a quest taken but not yet gone is in the
hall. Names go from UTF-16 to UTF-8, which the print takes. A hall nobody's
in keeps the game's heading.

The window grows 13 each way (EU, US and FUC to x 64-416; JP's list is
narrower, x 0x70 width 0x100, and grows from that) and the columns move 8
further apart each way; the legend sits 136 left of the window's right edge
and 17 above its bottom.

## Hunter marks

`online.marks` (on, with `online.play`; `src/patches/hunter-marks.ts`,
`blob/hunter-marks.c`): a hunter whose Discord account has earned a mark
shows it on their name tag in the hall, in place of the weapon-class icon; a
hunter with no mark, or not linked, keeps the icon. The first mark is Early
Tester, a blue gem (`assets/marks/`, Jetrel's CC0 items, credited in its
`README.md`), given to every account that linked a hunter before the server's
`EARLY_TESTER_UNTIL` (or to all, while that's unset). Marks are the server's
and permanent; `/mark` in Discord picks which one shows, or none.

- **The tag.** The name tags' loop draws each hunter's icon with `cap(hud, x,
y, sprite)` (EU 0x0882A9DC, JP and FUC 0x0882B078), called from EU
  0x088357C8 (JP and FUC 0x088357F0); hook 8 takes that call, and the blob
  knows it by its site, as `cap` draws much of the HUD. The loop's
  `$s2` is the tag's unit slot: its unit's player number (+0x1E6) gives the
  player's record (players + 0x30 + n × 0x8C), whose hunter ID (+0x81) is
  matched against the net manager's members to give the hunter's MAC; the
  local hunter's is `sceNetGetLocalEtherAddr`'s. A mark is drawn as filled
  rectangles (`blob/mark-icons.h`, made from the PNGs by
  `scripts/mark-icons.mjs`), 16 × 16, centred on the icon's 12 columns.
- **Packets.** A PDP socket of its own, port 20103 (PPSSPP adds its offset),
  to the beacon's MAC: MARKS_ASK (11) every 3 seconds, answered with MARKS
  (12): a count, 3 zero bytes, then 8 bytes a hall member: its MAC, its mark
  and a zero (`apps/adhoc-server/src/marks.ts`). The server answers only in a
  hall group, for its members.
- **Proof.** The hall is a server login of its own, after the village's, and
  the server knows whose mark is whose by the linked hunter a login has
  proven. So once the first MARKS comes back, a linked save sends HELLO on
  this socket (up to four times, 5 seconds apart, until answered) and answers the
  CHALLENGE as [linking](multiplayer.md#linking-to-discord) does; a MAC alone
  proves nothing. A FORGET (a save unlinked with `/unlink`) clears the save's
  link there too and stops the HELLOs; a wrong proof gets no answer.

Seen on EU, PPSSPP master, two instances on a local Whetstone server: the
linked hunter's tag had the gem on both screens from the moment it came in,
the unlinked one's kept its Dual Swords icon.

## Joining

The blob takes `sceUtilityNetconfInitStart` too: a CONNECT_ADHOC to a hall the
last scan listed becomes JOIN_ADHOC, which doesn't look for the group first.
On Whetstone's server every hall is listed, so every join is one; from an
older server only the halls with hunters in. Anything else (the village's
group, Group Training's) connects as before. Seen on EU headless, PPSSPP
master: the dialog was up 1.5-2 s, where the connect took 3.5-4 s, into an
empty hall and into one with a hunter in it.

## Whetstone's server only

The blob checks the scan's list for the beacon: a list without it becomes an
empty one and sets the failure byte, and the error's text at the four calls
becomes "This isn't Whetstone's ad hoc server", with where to set it (only
after a scan that came back without the beacon: a failed call leaves the
game's own error and text). A refusal lasts only for its own try: the hall
asks for the text once, about 27 ms after the scan, and the blob forgets the
refusal then, or at the latest once the net's teardown clears the failure
byte, so a later try that fails before it scans shows the game's own error.
(The game's online flag isn't used for this: it's set while the game is
online and 0 again once the hunter walks out, in the hall and in the village,
but forgetting the refusal when it went on lost the first try's refusal
headless, so it doesn't mark where a try starts.) The game's message window
takes `\n` line breaks.

## Seen

On EU headless, PPSSPP master, a local Whetstone server:

- One hunter in Hall 01: another's list showed "Gathering Hall 01 ●1" and,
  with the cursor on it, "In the hall: ellis"; on Hall 02 the game's heading.
- That hunter took a quest alone and went out on it: the list said "On a
  quest: ellis", and the other could still join the hall, where the
  hunters' window showed the first greyed, as the game does.
- Four hunters joined Hall 01 one after the other, all four in each one's
  hunters' window: the beacon doesn't fill the hall.
- A heading of three names: "In the hall: ellis, ellis, ellis".

Earlier, on version 1 (no roster), three instances: with hunters in Halls 01
and 02 the third's list marked both; after the one in Hall 02 left, reopening
the list marked only Hall 01; the right column's cursor clears the left
column's marks, and joining from the list still works.
