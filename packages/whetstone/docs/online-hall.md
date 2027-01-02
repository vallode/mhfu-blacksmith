# Online Gathering Hall

Part of [online play](multiplayer.md#online-play) (`src/patches/hall-marks.ts`,
`blob/hall-marks.c`): the Online Gathering Hall opens only on Whetstone's
server or on a [LAN](online-play.md#lan-play); its list of halls is Whetstone's own, with a dot for each hunter in
each hall, out on a quest or not; beside it, who's in the
hall under the cursor, and each party out on a quest, with which quest, its
monster and for how long. SELECT scans again. Joining a hall is quicker too. In a
hall and its quests, the [Wardrobe](items.md#wardrobe) says each hunter's look
on the online features' shared socket, so a look changed there reaches the
others.

## The features' shared socket

The Wardrobe's looks, [hall equipment](village.md#hall-equipment), [hunt
statistics](hunt-stats.md), [hunter marks](#hunter-marks), [signal
bars](#signal-bars), [event quests](#event-quests-from-the-server), [pact
votes](pact-online.md), [Dire monsters](monsters.md#dire-monsters), [away hunters](away-hunters.md), [languages](languages.md), [hunters on time](hall-moves.md) and
[the list of halls opened in one](#from-inside-a-hall) share one PDP socket, port 20109 (PPSSPP adds its
offset), `blob/net-share.c`. It is open while the game's ad hoc net is up
(the hall and its quests), tried again every second if it won't open. In the
village it's the ghosts' own socket (`rf_ghost_socket`, port 20100), as hunter
marks asks for that: the ghosts read it, and hand on MARKS with `rf_net_put`.
Once a frame it reads what came in, first of the pad callbacks, and each
feature goes through those packets and takes its own by their first word.

In relay mode PPSSPP connects a new PDP socket to the relay server there and
then, on the emulator's thread, and the game stops for a round trip or more.
The game's net goes down and up again around the hall's quests; with a
socket a feature, as discs before 2026.12.20 had (ports 20102 to 20108),
coming back meant a hitch for each. Now it's one.

The server keeps the older ports: what players send each other (`WRD1`,
`HEQ1`, `HEQA`, `HST1`) goes to the receiver's socket on the port it was sent
to, or, with none there, from a feature's own port to the shared one and back
by that first word (`bridgedPort`, `apps/adhoc-server/src/ports.ts`), so
older and newer discs still see each other. `WRD2` (a look's [dyes](dyes.md)) has
no older port, so it goes between shared sockets only. What goes to the server it tells
apart by what it holds, not the port.

## What the game does

EU addresses:

- Choosing Online Gathering Hall runs a state machine (`lobby_task`, EU
  0x09A70730, state at `+0x1C`): the net's bring-up, a scan
  (`sceNetAdhocctlScan`, an op of the net manager started by EU 0x08899874),
  and only when that's done the list (state 5; [Faster hall
  entry](hall-entry.md) opens it before the scan's end). The game doesn't scan again
  while the list is up.
- In an online hall, Select Destination at the exit draws the same list (its
  own caller, EU 0x09A63530) with no scan at all: the game leaves the group,
  brings the net up again and scans (EU 0x09A6FDB8) only once a hall is
  picked. The table of halls is then still the one from before the hunter came
  in. From the Kitchen it's the first state machine, with its scan.
- The scan's end (EU 0x088B0724) reads the scan with
  `sceNetAdhocctlGetScanInfo` (EU 0x088B07F8, 812 bytes of room: 29 entries)
  and fills the table of the 24 halls (EU 0x09A28950, 16 bytes each): the
  group's name, "MHP2Q0" and the hall's number from 00, then `+0xC` set for
  each group the scan listed. A group exists while anyone is in it.
- In state 5 `lobby_task` moves the cursor, takes × and ○, then draws the list:
  `draw(object, cursor)` (EU 0x09A78F30, called at EU 0x09A70DC4; two more
  calls, EU 0x09A63530 and 0x09A7070C, draw the same list). It's all the draw
  does, so the blob can draw another in its place.
- State 3 starts the scan: `reset(net)` (EU 0x088988EC, called at EU
  0x09A709EC), which clears the net manager's bits and its failure byte, then
  `scan(net, 0)` (EU 0x08899874, at 0x09A709FC). State 4 waits for the
  manager's busy bit (`+0x12C0`, bit 0) to clear.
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
  connect in 1 s and join at once. With [Faster hall
  entry](hall-entry.md) there's no dialog: the group is joined from the scan.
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

- the [languages](languages.md) spoken in each hall: BSSID `06`, the hall, `20 00 00 57`. A disc
  from before them takes them for other groups, and loses them first when full;
- with more hunters in the halls than the 64 named below, how many are in every hall, up to 8:
  BSSID `06 FE`, and four bits a hall, the lower ones first, over the group name (halls 0-15)
  and the BSSID's other four bytes. A disc from before it takes it for another group, and with
  its 160 entries full loses only this;
- each party out on a quest ([below](#which-quest-and-for-how-long)), as many
  as there's room for;
- the other groups: Group Training's, version 1's halls, and last the village's;
- every hall, as if each had someone in it, with the BSSID its group has or
  would have;
- two entries a hunter: the name's halves (4 UTF-16 characters each) as the
  group name, and BSSID `06`, the hall, the hunter's place, the half, the
  state, `57`. A hall goes in whole or not at all (8 hunters at most), and 64
  hunters in all, so a busy server can leave some halls out;
- a header, `WHSTHALL` with BSSID `06 FF`, a bit for each hall with anyone
  in it (halls 0-7 in the first byte), and how many hunters the roster lists;
- the beacon, last as before.

The first sent are at the end of the list, so a short buffer loses the
languages, then the counts, then the parties, before anything else, then the other groups.

The blob takes the scan's `sceNetAdhocctlGetScanInfo` call through hook 8 and
makes its own, with room for 160 entries, the counts and the languages (154 at most
without the parties and Group Training's groups; the parties fill what's left), and
keeps the roster: each hall's hunters, their names and states. A hunter
counts once both halves of its name are there, and the counts are used only
if the roster has as many hunters as the header says; otherwise nobody is named. A hall in use with nobody named has its dots from the
server's counts, and says "Hunters: 4", those out on a quest too; with no counts
it has one dot and says "Hunters inside". The game
gets the rest in its own buffer, as a server without a roster would list it:
the beacon, the other groups, and only the halls the header says are in use,
so the game's table marks those. From a server without the header (an older
one), the halls it lists are the ones with hunters in, with one dot each. A scan whose call fails forgets the last one's halls and roster, and the list says nothing of who's in.

## The list

The blob takes the list's draw through hook 8 and draws its own, the same on
every disc, with the [Weapon Tree](smithy.md#weapon-tree)'s frame and title
bar:

- **Left, the halls:** all 24, in the game's order and its two columns, so the
  D-pad moves as it did. A hall in use is white, an empty one grey, and after
  its number is a "●" for each hunter, those out on a quest (state 5) too, at most four, and two of the
  [languages](languages.md) spoken there, the ones this player speaks first and in yellow. The rows have
  only the hall's number, "01": with "Hall" there'd be no room for them at a size that can be read.
  The cursor is a drawn arrow (FUComplete's font has a tiny "▶") and its hall's number in yellow.
- **Right, the hall under the cursor:** "In the hall" and the names of those in
  it, then "Out on a quest" for each party: its minutes and the quest's time
  limit ("6/50 min"), its monster's icon, the Request Board's, then the
  quest's stars and name, the map and the hunters, the one who posted it first and in yellow. A heading with nobody
  under it isn't there. Those out who are in no party the server told of come
  last. What doesn't fit whole is drawn without the maps, and if that's still
  too much, as three parties or more often are, under one "Out on a quest"
  with only each party's quest, minutes and hunters, a long quest name cut with "..." if even that doesn't fit. An empty hall says "Empty".
  At the right of the hall's name are up to seven [languages](languages.md) spoken there.
- **Under them, the buttons,** as on the game's own screens, and □ for
  [Languages](languages.md#the-window).

Names go from UTF-16 to UTF-8, which the print takes; a `~` in one, which
starts the print's codes, is a "-".

**SELECT** scans again: the blob makes state 3's two calls itself, in state 5,
from the list's draw, so the list stays up and the cursor where it is. The scan
ends in the same `sceNetAdhocctlGetScanInfo` call, which refills the roster.
A list opened in a hall has no SELECT, as it keeps up by itself. [Faster hall
entry](hall-entry.md) opens the list before its own scan is over, so SELECT's
waits for that, and it doesn't cut SELECT's short: until the server's answer
PPSSPP still has the list from before. Until the busy bit clears, × and ○ are kept from the game, as both start the
net on something else; after ten seconds ○ is given back (× and ○ the other way
round where ○ confirms). One still held at the end stays kept until it's let go.

### From inside a hall

A disc can't scan while it's in a group (the server ends the login of one that
does), so the list Select Destination opens in a hall asks the server for the
roster over the [shared socket](#the-features-shared-socket)
(`apps/adhoc-server/src/hall.ts`):

- What a scan said is forgotten once its list hasn't been drawn for half a
  second, or never was: a hall picked in another is scanned for with no list. A list drawn with no scan of its own shows no dots or hunters until the answer, about a round trip later; one from a server that doesn't
  answer (an older one) stays that way.
- ROSTER_ASK (26) to the beacon's MAC, with a number of the disc's: as the list
  opens, again after 2 seconds with no answer, and 3 seconds after each answer,
  so an open list follows who comes and goes. Only an answer to the last ask counts,
  so each one missed makes the next wait longer, up to five times. After two asks with no
  answer it's back to none.
- ROSTER (27), at once, in a hall only, to two asks a second at most: the
  number, the part, how many parts, how many entries, then each as in a
  scan, the group name and BSSID (14 bytes). They're the hunters', the header,
  the counts, the parties' and the languages', at most 72 a packet, so two packets for a busy server, or three. An ask says in its second byte (1) that its disc takes the languages: one from before them refuses an answer in three parts. The
  blob reads them as it does a scan's once every part of its last ask is in, but
  keeps them apart: the hall picked is joined by its entry in the scan. The dots then come from the header's halls in use,
  not the game's table.

`hunt party hall-list` checks it with two hunters.

## Which quest, and for how long

It all comes from the server, so a party on any Whetstone disc shows, an older
one too; only the disc that reads the list has to be new.

- **Who's together:** the hunters out whose state packets name the same taker,
  and who left within 30 seconds of each other: a taker may be back early and
  out again with others while the first ones still hunt.
- **For how long:** since the first of them left (state 5), in whole minutes,
  as of the scan: SELECT for a newer one. A list opened in a hall keeps up by itself.
- **Which quest:** the ID in the PACT each disc sends as a quest loads, for
  the pacts' vote ([Online quests' pacts](pact-online.md)). It's sent whether
  or not the hunter can have pacts there, but not by a disc without the
  Hunter's Pact. The server that hunter is on reads it and tells the linked ones.
- **Its name:** in English, from `data/`, which is built into the server
  (`apps/adhoc-server/src/labels.ts`), or for one of the server's own
  Event Quests from its file. With no name (a quest file only its host has),
  only the minutes and the hunters show.
- **Its monster:** also from `data/`: the quest's target, or with another goal
  the first large monster in it. Not for a quest from a file.
- **Its stars:** from `data/` too, in yellow before its name, as "★5", or
  "G★2" in G-rank, whose ranks 1 to 3 the game keeps as 9 to 11 stars.
- **Its map and time limit:** from `data/` too, the map as its number, whose
  name is the disc's own (`blob/hall-entry.c`). The minutes stop at the limit.
- **Who posted it:** the taker the state packets name, while they're out on it
  too: with one back early or gone, nobody is marked.

A party is up to 5 scan entries: a byte with a bit for each of its hunters'
places in the roster, a byte of minutes, up to 35 bytes of the name, in
UTF-8, and after a 0 the monster's ID, the stars, G-rank's with `10`, the map's ID, the time
limit and the place, from 1, of the hunter who posted it (a disc from before them reads the name up to the 0). A disc takes five entries a
party at most, so a name past 32 bytes, only the game's longest, goes without the last ones. That's 8 bytes an entry as the group name. The BSSID is `06`, the hall, `10` and
which party of the hall (4 at most), which entry, how many, `57`. A disc from
before them takes them for another group. (Seen on EU with release
2026.12.24.3: its list says "On a quest: Anna, Bobby" as before, and joining,
and coming home, work with all 24 halls in use and the scan full.) A party's name goes in whole, what's known of its quest after every party's name, and only
while the scan stays within the disc's 160 entries; the names of one left out
show under a plain "Out on a quest", as does everyone out with an older server.

## Hunter marks

`online.marks` (on, with `online.play`; `src/patches/hunter-marks.ts`,
`blob/hunter-marks.c`): a hunter whose Discord account has earned a mark
shows it on their name tag in the hall, in place of the weapon-class icon,
and likewise on their name plate on the left in an online quest while
[Signal bars](#signal-bars) is switched off; a hunter with no mark, or not linked,
keeps the icon. Online in Pokke Village, the
[ghosts'](multiplayer.md#online-play) tags, which have no icon, show it left
of the name, and the local hunter's own tag shows it in place of its icon. The marks
(`assets/marks/`, credited in its `README.md`) are Early Tester, a scroll,
given to every account that linked a hunter before the server's
`EARLY_TESTER_UNTIL` (the end of 22 December 2026), and Hall Regular, a
tankard, given to an account whose hunters have spent 12 hours in the Online
Gathering Halls, and Team, Whetstone's own logo, for the accounts in the
server's `TEAM_ACCOUNTS`: a hunter with a team member's name and no Team mark
may be someone else. Bug Hunter, a green stag beetle, goes to whoever reported a
bug that was fixed. Marks are the server's
and, but for Team, permanent; `/mark` in Discord picks which one shows, or none.

- **Over the names behind.** The printer draws a layer's text at the frame's
  end, over all of the layer's fills and sprites, so a name was over every
  mark and icon. Before drawing one, the blob draws the names queued so far
  with the game's own `draw(printer, layer)` (EU 0x08891A28, JP and FUC
  0x088914E8) and clears the layer's counts (`blob/text-now.h`), so each tag
  goes whole over those before it: in the village the furthest hunter's first
  and the local one's last, in the hall in the loop's order. Away hunters'
  z's do the same.
- **The tag.** The name tags' loop draws each hunter's icon with `cap(hud, x,
y, sprite)` (EU 0x0882A9DC, JP and FUC 0x0882B078), called from EU
  0x088357C8 (JP and FUC 0x088357F0); hook 8 takes that call, and the blob
  knows it by its site, as `cap` draws much of the HUD. The loop's
  `$s2` is the tag's unit slot: its unit's player number (+0x1E6) gives the
  player's record (players + 0x30 + n × 0x8C), whose hunter ID (+0x81) is
  matched against the net manager's members to give the hunter's MAC; the
  local hunter's is `sceNetGetLocalEtherAddr`'s. A mark is 18 × 18,
  centred on the icon: the 16 × 16 icon with a dark 1 px outline added, so it
  reads over the hall's torches.
- **The sheet.** The marks are on a sprite sheet of our own
  (`blob/mark-icons.h`, made from the PNGs by `scripts/mark-icons.mjs`), 128 ×
  64 at 4 bits a pixel with a palette of 16 colours a mark, one of them clear:
  14 colours and the outline, an icon's closest two made one when it has a
  few more. It has room for six marks, each at the four sizes a village name
  comes in, so none is scaled as it's drawn and every outline is whole. A new
  mark is a PNG in `assets/marks/` and its name in the script's list. The
  blob draws one as the game draws its sprites: two vertices, the texture and
  a sprite command written to the frame's list, linked into the HUD layer by
  the game's `link(lists, commands, words, layer)` (EU 0x088596C8, JP and FUC
  0x088595E8), which with the lists' global is found from the HUD's fill. The
  game sets its own texture before each sprite, so ours is never left set for
  it.
- **Packets.** The [shared socket](#the-features-shared-socket), port 20109 (PPSSPP adds its offset),
  to the beacon's MAC: MARKS_ASK (11) every 3 seconds, answered with MARKS
  (12): a count, 3 zero bytes, then 8 bytes a hall member: its MAC, its mark
  and a zero (`apps/adhoc-server/src/marks.ts`). The server answers only in a
  hall group, for its members, and in the village's (below).
- **Quest name plates.** A quest's plates (`plate(hud, unit, x, y)`, EU
  0x08841AB4) draw the same icon, from the same
  table, tinted in the player's colour with the coloured sprite routine
  (`sprite(hud, x, y, r, g, b, sprite, 0)`, EU 0x0882B624, JP and FUC
  0x0882B868), called from EU 0x08841C30 (JP and FUC 0x08841C4C); hook 8
  takes that call. The plate's own call is the Second Comrade perk's
  (`two-comrades.ts`), and a call can't be
  taken twice, so the plate's unit is found from `$s0`, which points at its
  colour: the plate's colour table plus (player & 3) × 4. It's the only
  hunter (not a Comrade) active in the hunter's area in the unit table with
  that player number; with two (a hall of six's players 4 and 5 share 0's and
  1's colours), neither is told and the game's icon stays.
- **The village.** There the game's own online state is off, and the socket
  is the ghosts' while their net is up; a new one opens when the game goes online for the hall. The village holds far
  more hunters than a MARKS lists, so its MARKS_ASK has a body: a count, 3
  zero bytes, then the MACs (6 bytes each, at most 16) of the ghosts' tags,
  and the local hunter's own, drawn in the last 3 seconds. `copy_tags` in `blob/village-ghosts.c` hands
  each tag it prints to `rf_marks_tag`, which notes its MAC (asked about 40
  frames after a new one, past the server's second between answers; when 16
  are noted, a new one waits for one not drawn in 3 seconds) and draws its
  mark where the hall's icon would be:
  14 left of the name and 2 up, both smaller with the mark where the name is
  ([far away](village-ghosts.md#the-crowd)), in the name's HUD layer (the printer's layer +
  9). The answers
  go into a cache of 32 MACs, so a tag back on screen has its mark at once.
  The server answers for the MACs named that are in the asker's village
  group, and not an ask there that names none. The local hunter's tag there is
  the game's own, from the tag loop: its MAC is noted the same way, and its mark
  takes the icon's place as in the hall. The loop's other tags in the village are the
  ghosts' templates', which are left alone. link.c has proven the
  village login on the ghosts' socket, so no HELLO goes out on this one.
- **Proof.** The hall can be a server login of its own, as it is with Online
  off in the village ([one login](village-join.md#one-login) otherwise), and
  the server knows whose mark is whose by the linked hunter a login has
  proven. So once the first MARKS comes back, a linked save sends HELLO on
  this socket (at once, then every 10 seconds, 30 at most, until KNOWN or
  FORGET) and answers the CHALLENGE as
  [linking](multiplayer.md#linking-to-discord) does; a MAC alone proves
  nothing. A CHALLENGE isn't an answer: a proof or KNOWN lost costs the wait
  for the next HELLO. A FORGET (a save unlinked with `/unlink`) clears the
  save's link there too and stops the HELLOs; a wrong proof gets no answer.

Seen on EU, PPSSPP master, two instances on a local Whetstone server: the
linked hunter's tag had the gem on both screens from the moment it came in,
the unlinked one's kept its Dual Swords icon.

## Signal bars

`online.signal` (on, with `online.play`; `src/patches/signal-bars.ts`,
`blob/signal-bars.c`; START → Whetstone → Signal bars, on the Online tab,
switches it, and the save keeps that: the option only picks how a disc
starts; off, only this screen's bars go, and the disc keeps timing, so the
others still see its bars): in an online quest, three bars in place of the
weapon icon on each hunter's name plate on the left show how well you connect
to them. A partner's are the whole way there and back: your round trip to your
server, theirs to theirs, and the way between the two if they're on different
ones. Your own are your round trip to your server.

| Bars         | There and back              | Meaning                                   |
| ------------ | --------------------------- | ----------------------------------------- |
| three, green | under 150 ms                | close                                     |
| two, green   | 150 to 299 ms               | fine                                      |
| one, yellow  | 300 to 449 ms               | far apart: some delay, but the hunt holds |
| one, red     | 450 ms+, or unsteady at any | very far or unsteady: expect trouble      |
| none lit     |                             | no answer for 5 seconds                   |

Distance alone hardly breaks a hunt, so red is for the furthest and the unsteady. Of 4,341 hunts
in parties online (23 December 2026 to 2 January 2027), hunters under 250 ms from their furthest
partner were cut off in 1.2%, and those 250 to 569 ms away, the furthest
there were, in 1.8%. More of the far ones failed on faints (17% to 9%), which is
what yellow says. Of the 84 whose connection was unsteady (the kernel's jitter
80 ms or more, or 2% of packets sent again), 12% were cut off. 450 ms is a
choice, not a point where hunts start to break: it leaves Singapore to Miami (about 390 ms) yellow.

A disc is unsteady while 3 of its last 16 PINGs were answered over 150 ms later
than usual, or not within a second. It's the unsteady hunter's plate that turns
red, on every screen. On theirs the others' may too, as the late answers
lengthen their own round trip, which is part of every path.

A Comrade, or a hunter whose disc doesn't time it (an older
Whetstone), keeps the icon; no plate shows a [mark](#hunter-marks) while the
bars are switched on, so a party's plates don't mix the two. The space past
the plate is the game's own: its icon for a monster after that hunter, and a
Comrade's state, go there.

- **Timing.** The [shared socket](#the-features-shared-socket), while the game is online
  (the hall and its quests): PING (23) to the beacon's MAC every 30 frames,
  with `sceKernelGetSystemTimeLow`'s stamp and the disc's last round trip in
  ms (0xFFFF before the first). The server answers at once, not with its
  next write batch, with PINGS (24): the stamp back, a count, the hunters in
  all the halls (a 1, then u16; the village's
  [Online row](village-ghosts.md#village-ghosts) shows them), then 8 bytes a member of the asker's hall group, its MAC and the round trip
  it last told, 0xFFFF once 5 seconds old (`apps/adhoc-server/src/signal.ts`).
  The disc reads its socket once a frame while a PING is unanswered, so its
  round trip is the server's and PPSSPP's relay's, plus up to a frame
  (33 ms). It's smoothed, 3 parts the last to 1 the new answer. While
  the connection is unsteady the disc tells its round trip with 0x8000 added. The server
  passes that on as it is, and a disc from before 2027 draws it as red, as any over 300 ms.
- **Drawing.** From the plate's weapon icon call (EU 0x08841C30, JP and FUC
  0x08841C4C), the one [Hunter marks](#hunter-marks) takes: a call is hooked
  once, so with both on they share it, and both know it by its site: the
  call is Hunter marks', and Signal bars' `siteWhenShared` gives its
  `rf_signal_site` the same number. Signal bars' callback comes first
  (`blob/inits.h`) and handles the call where it draws, so the game's icon
  is skipped, and Hunter marks draws on no plate while `rf_signal_on` says the
  bars are on. The plate's hunter is found
  from `$s0` as Hunter marks finds it (`blob/who.h`). The bars are 13 × 12 at
  the icon's x and 2 down, on the icon's ring: three bars 3 wide rising to
  the right, each in a dark outline with a lighter top row, lit ones in the
  level's colour, the rest grey; 16 fills a plate. They were first past the
  plate, 96 right of the icon, but the game draws its own 12 × 16 icons there
  (the halfwords at EU 0x0893B5A4: x + 96, y + 0): sprite 0x19 while a large
  monster is after the hunter, and 0x1EC or 0x1ED for a Comrade.

## Event quests from the server

`online.eventQuests` (on, with `online.play`; `src/patches/event-quests.ts`,
`blob/event-quests.c`): the Event Quest board at the Gathering Hall's counter
also lists the quests Whetstone's server hands out, such as weekly
challenges. They come in the Online Gathering Hall (the game's own online
state; the village's ghosts' net doesn't fetch them), linked
to Discord or not, and stay until a save is loaded again or the game is
closed; they're never written to the save. A quest is a whole quest file, so it can be anything a quest
can be: a disc quest remixed, new monsters and rewards, its own text.

- **The download slots.** The save keeps six downloaded Event Quests from
  +0x142300, 0x6810 bytes a slot, each in QuestCipher; FUComplete's EBOOT
  makes them 18 slots of 0x22B0 in the same room (its `slti` and `addiu`).
  Opening the Event Quest board reads the save file again, into a scratch
  image of it (EU 0x0976C600), and the save task calls `load(task, image,
noCopy)` (EU 0x088C022C, called once, from EU 0x088C3028; JP and FUC
  0x088C2B80 from 0x088C5970). It checks the whole save's hash ("Game data
  is corrupted" if it fails), then for each slot whose first word isn't 0:
  `decrypt(task, buffer, slot)` (QuestCipher and its SHA-1; the size, or 0),
  `title(task, buffer, n)` (EU 0x088C03CC, JP and FUC 0x088C2D20), which
  copies the quest's title into the task's table at +0x9B0, 0x28 bytes a
  slot, and, unless `noCopy`, copies the plain quest back over the slot. The
  hall's board lists the slots with a title and finds a quest by its ID
  (u16 at the header's +0x18, file +100), and accepting and departing read
  it there.
- **The hook.** Hook 8 takes the save task's call to `load` and makes it;
  when it passed and the slots are plain, each of the server's quests the
  blob has in full goes into a slot (one holding a quest with its ID, then
  an empty one from the last, else the last ones) and `title` is called
  for it. Since the image is a scratch copy, the save never sees them, and
  the save's own downloads keep the slots left: with all six full, the last
  ones are off the board while the server's are on it. They needn't be in
  QuestCipher: the check is over by then.
- **FUComplete's board.** FUComplete's loader points the lobby's
  `slot_get(ctx, n)` (EU 0x09A88370) at a stub of its own, which its
  PRELOAD.BIN puts at 0x08A35FF0 at boot, so it's on no disc. With its event
  quest byte (0x09A0077E) clear, as FUComplete ships, the board lists its 38
  bundled quests (plain quests 0x22B0 apart from 0x08CD3EC0) and never the
  save's slots; set, it lists the 18 slots, with a title, that `load` fills
  (above). For the bundled board the blob changes the stub as the game runs,
  once its words are the ones it knows: the two loops that count to 38 (the
  board's list, and finding a quest by its ID) count to 44, and the bundled
  branch goes by a few words in the blob that hand quest 38 + k back as the
  blob's quest k, kept 0x22B0 apart as the stub expects. The server's quests
  come after FUComplete's 38, which all stay. The stub outlasts the blob's
  own words, which a save loaded again from the title screen wipes: a stub
  changed already is known by its nop, a jump and the raised counts, and
  changed again. PPSSPP before 2.0 puts words of its own over all of those
  but the nop once the board has been opened, so there they count as a match.
  As the board reads the blob's quests where they stand, they change only where it can't catch
  one half way: a quest goes into an empty place whole, its first word
  last (a first word of 0 the lobby skips), and a new version, or a quest
  the server drops, changes the board only in `load`, as the save is read
  again for it. FUComplete 1.3's stub is laid out differently and stays as it
  is, so there the server's quests show only with the byte set, in the 18 slots
  its loader makes at boot (`FUC_13_SLOTS`; its disc still says 6).
- **Packets.** The [shared socket](#the-features-shared-socket), port 20109 (PPSSPP adds its offset),
  to the beacon's MAC, with linking's 8-byte header
  (`apps/adhoc-server/src/events.ts`): EVENTS_ASK (13) every 5 seconds until
  the list comes, then every 5 minutes, answered with EVENTS_LIST (14): a
  count, 3 zero bytes, then each quest's ID, size and version (8 bytes).
  The blob keeps up to six, each up to 0x22B0 bytes (a FUComplete slot,
  which every official event quest fits), and one more for the quest
  coming (61 KB in all). It asks for each part it lacks with EVENTS_GET
  (15: ID, part), one every 2 frames, one quest at a time, into that
  buffer; EVENTS_PART (16) carries 1024 bytes of the quest after
  its ID, part and version. A quest is put on the board once every part of
  its listed version is in, its first word is the header offset (0x4C) and
  its ID is the listed one, in 60000-60999; a version that isn't a quest
  isn't fetched again, and the version on the board stays. A part of
  another version than the one being fetched means the server's file
  changed: the list is asked for at once, and no parts until it comes. A
  list that doesn't add up is asked for again in 5 seconds. The server is the only beacon:
  it refuses a player who logs in with the beacon's MAC, so nothing else can
  send a disc a quest. A new list keeps the quests
  still listed at the same version and fetches the rest; until the board is
  next opened, it keeps showing an old version and a quest the server
  dropped. Only FUComplete's bundled board reads the blob's quests where
  they stand, so only there does a new version that replaces one on the
  board wait in the fetch buffer until it's opened, and the next quest is
  fetched after that; elsewhere each goes in as it comes, as the board
  sees them only through `load`.

Seen headless (PPSSPP 2.0, a local server serving "Weekly: Zero!",
Absolute Zero's file with a new title and ID 60051): on EU the board listed
it as 06/06, and a host posted it, a second hunter joined from the Quest
Board and both departed on Ukanlos's quest; on FUComplete the bundled board
listed it as 39/39 and departing on it loaded the same quest. A guest the
server never answered still joined the host's posted quest and departed
on it: the game sends the posted quest's file to the guest itself, as it
does for downloads.

### Making an event quest

The quest editor is the easy way: a local page that makes both kinds
below, from a disc quest or from nothing, with the disc's choices to pick
from (its quests, each map's monsters and areas, the items), and the quest
built as you type, shown as its sheet with what changed or why it can't be
made.

```bash
pnpm --filter whetstone quest-editor   # then open http://localhost:4320/
```

The disc is `--disc <iso>`, else `MHFU_DISC`, else the one mhfu-extract's
cache was unpacked from. **Save** writes `<name>.json` (the spec, which the
command below also builds from) and `<name>.mib` (the quest) into
`--dir`, by default `packages/whetstone/event-quests/`, which git ignores.
The list of saved quests says what the server would make of each: which
six it hands out, and why it would leave one out. Copy the `.mib` files to
the server's `EVENT_QUESTS_DIR` (`scripts/quest-editor/`).

`pnpm --filter whetstone event-quest <spec.json> <out.mib>`
(`scripts/event-quest.ts`, `src/event-quest.ts`) makes a quest file for the
server's `EVENT_QUESTS_DIR` from a quest the game already has, changed by a
JSON spec. The spec's `base` is a quest on a disc image
(`{ "disc": "path.iso", "quest": 3225 }`, by its quest ID; a key quest's
part, such as Apex Gathering, isn't a file of its own) or a plain quest file
(`{ "file": "path.mib" }`), with paths from the spec's folder. Everything
else is `EventQuestSpec`, and only `id` is needed:

```json
{
  "base": { "disc": "../MHFU (EU).iso", "quest": 3225 },
  "id": 60100,
  "text": {
    "title": "Weekly: Emperor Rush!",
    "details": "This week's Guild challenge:\nthe Emperor of Flame,\nstronger than ever.",
    "client": "Whetstone"
  },
  "fee": 3000,
  "reward": 45000,
  "minutes": 40,
  "monsters": { "size": 130, "sizeVariation": 4, "power": [31] },
  "rewards": [
    { "item": 1, "amount": 2, "chance": 50 },
    { "item": 2, "amount": 1, "chance": 50 }
  ]
}
```

- `id`: 60000-60999, not the game's own downloads (60001-60038), as the
  server takes.
- `text`: any of `title`, `goal`, `fail`, `details`, `monsters`, `client`,
  shown in every language; the rest are the base's in its first language,
  so make English quests from an EU or US disc. Plain ASCII, `\n` between lines, at most as many
  lines and characters a line as the disc's own quests use, since the
  windows cut the rest: the title 1 × 28, goal, fail and monsters 2 × 28,
  details 7 × 28, client 1 × 20.
- `fee`, `reward`, `penalty`: zenny, 0-999999. `minutes`: 1-50.
- `monsters`: `size`, the size roll's centre in percent (25-250);
  `sizeVariation`, how far it strays (0-4) and so which crowns can come;
  `statTable` (0-2); `power`, each large monster's stat row (0-31) in the
  quest's order, `null` keeping one.
- `rewards`: the main reward list in place of the base's: item IDs
  (`data/`), amounts 1-99 and chances that add up to 100.

The tool refuses a spec it can't make into a quest that fits a FUComplete
slot (0x22B0 bytes), and prints what changed. New text and rewards go at the
file's end and the header points at them, so the base's own stay unread;
which monsters come and the goal are the base's.

#### A quest from nothing

A spec with a `map`, a `rank` and `large` instead of a `base` makes a quest
from nothing but its monsters (`src/quest-compose.ts`), such as two that no
quest on the disc puts together. `disc` is the disc image whose quests give
the map's parts:

```json
{
  "disc": "../MHFU (EU).iso",
  "id": 60201,
  "map": "Volcano (Night)",
  "rank": "g",
  "large": [["Teostra"], [{ "monster": "Lunastra", "area": 79 }]],
  "text": {
    "title": "Weekly: Royal Couple",
    "details": "The Emperor of Flame and\nhis Queen were seen together\nin the Volcano. Slay both\nbefore they burn it down!",
    "client": "Whetstone"
  },
  "reward": 60000
}
```

- `map`: its ID or its name as in `MAP_NAMES` (mhfu-extract
  `src/tables/quest-maps.ts`); day and night are two maps. `rank`: `low`,
  `high` or `g`.
- `large`: one or two queues, of one to five monsters each; the second no
  longer than the first. Both queues' first monsters are out from the start,
  and a queue's next one comes once the one before it is gone. A monster is
  its English name or emID, or `{ "monster", "power", "area", "quantity" }`:
  `power` is its stat row (0-31; by default the one the disc's quests at
  this rank give it, or its kin, in the quest's stat table), `area` the
  area it starts in, `quantity` how many come one after another (1-5).
  Vespoid Queen is out as any other is, with no Vespoids to slay first, and
  on the ground (`docs/pact-monsters.md`, "Added monster").
- `goals`: up to two `{ "kind", "monster", "count" }`, `kind` being `hunt`,
  `slay` or `capture`, all of which must be met. By default each kind of
  monster in the quest is one (so at most two kinds): hunted if the disc's
  quests ever hunt it, else slain, every one of it.
- `text`: `title` and `details` are needed; the goal and monster lines are
  made from the monsters unless given, and the fail and client lines are
  the donor's.
- The rest is as above (terms, `monsters`, `rewards`); `monsters.power` is
  left out, `power` being on each monster.
- `rewardLists`: every reward list, in place of `rewards`' one main list,
  so a two-monster quest can pay each monster's rewards. Each is
  `{ "kind", "draws", "items" }`, `items` as `rewards`:
  - `main`: `draws` sure picks (1-10), the first always its first item,
    then Luck skills' chances of more, up to ten. The first list must be
    one; more main lists are rolled the same way.
  - `slay`: four sure picks and two chances of more once one of the quest's
    large monsters is slain, the elder dragon Slay quests' bonus list.
  - `extra`: one sure pick, as the disc's multi-monster hunts give each
    monster's material.

  The game rolls the lists in order into the reward box's 16 quest slots
  and stops when they're full, so picks past 16 (often a Luck skill's
  extras) are lost from the last lists. The tool refuses lists whose sure
  picks alone come to more than 16. The quest editor shows a spec's
  `rewardLists` and keeps them; they're edited in its `.json`.

- `swarm`: 1 to 18 more of the first queue's first monster, out at once
  with the quest's own ([Swarms](#swarms)). The file's goal counts the
  quest's own, and its goal line says "every"; each extra that comes out
  adds one, so a game without swarms can still clear it. The map
  must have no small monsters at the rank (the donor's), and
  `monsters.sizeVariation` is made 0.

What it takes from where:

- **The donor**: the smallest Hunt or Slay quest on the map at the rank with
  large monsters and no objectives (the header's triggers, which switch
  small monsters on a kill of the donor's own monsters) gives the gathering
  points and items, small monsters, supplies, script and the header's
  other bytes.
- **Where a monster starts**: a point where the disc's quests start it or
  its kin (variants: Lunastra is Teostra's) on this map, two never at one.
  A monster no quest starts on the map isn't offered it. With `area`, any
  point a large monster starts at in that area will do once its kin's are
  taken. Each record is a disc record of that monster with its own
  quest's timers and flags cleared.
- **Stat table**: the one the quests at this rank with these monsters use
  most, unless `monsters.statTable` says.
- **Rewards**: the main list of a quest at this rank whose first goal is the
  first goal's monster (a hunt or slay before an elder dragon's repel), else
  the donor's, unless `rewards` gives one. Only the main list is kept: a
  quest's extra list and lists paid on a condition (a sub-goal, say) are
  left out, so a two-goal quest pays the one list, unless `rewardLists`
  gives them all.

The reward roll (EU 0x0886F894) walks the quest's tables until 0xFFFF, the
same code for each table of a kind: a main list's chance string is built
afresh at quest `+0x7C1` (`draws` × 32/32, then Luck's chance of more, ten
at most), a Slay list's is EU 0x089A7F84 (32, 32, 32, 32, 22, 22) after
0x088701D8(quest) counts a slain monster of the quest, and an extra list's
EU 0x089A7F64 (32). Every passing pick fills the next of 16 slots.
Whetstone's reward hooks that change a main list (pact, Dire monsters, Hoard)
change the first one only, and the reward colours label the lists after it
Bonus.

**What can be out at once.** All 17 large monster overlays (`emNN.ovl`)
load at one address, so two monsters out together must need the same one,
or one of them none (`OVERLAY_GROUPS`, `src/game/monster-families.ts`):
Teostra with Lunastra or Kushala Daora, Tigrex with Nargacuga, or any of
them with a Rajang, a Blangonga or a -drome, but not Tigrex with Rathalos.
With a monster that needs one in the second queue, every monster of both
queues must share it; a single queue may change overlays from monster to
monster, as 21 quests on the disc do. Two different overlays at once would
need one of them moved, which no part of Whetstone does yet.

Seen headless on EU: "Weekly: Royal Couple" above, Teostra and Lunastra
together, which no quest on the disc has, came to the board as a Slaying
Quest, and departing on it put both out at once (monster slots 0 and 1,
full HP), moving about the Volcano.

### Swarms

A quest made with `swarm` has many large monsters out at once, not the two
the game's tracks allow (`blob/swarm.c`, `src/patches/swarm.ts`, on with
`online.eventQuests`). It's Snappy Litter!'s pack
([Snappy Litter!](quests.md#snappy-litter)) for any event quest, online.

- **The request.** The tool appends a block to the file: `WSW1`, the
  quest's ID, how many extras, how many of the quest's own come out first
  (one per queue), a check word, then each extra's x and z. The blob reads
  it as the quest is departed on (the quest load hook), and only with the
  file's own ID and a good check, so a block an earlier quest left in the
  buffer never counts. Its places are rings round the middle of the box the
  area's start points make (on the floor the first monster starts on):
  six at 0.4 of its half-width, then twelve at 0.8.
- **Letting them out.** Once the quest's own are out, in slots 0 and 1 and
  nothing else in the monster manager, one extra a frame comes out through
  the game's spawn, from a copy of track 0's first record with an index of
  its own and the request's place; the quest's load list is copied with an
  entry for their records, so a kill finds its record, and each takes the
  first one's difficulty row and health, as Snappy Litter!'s pack does,
  and adds one to the goal (quest `+0x72E` left, `+0x73E` as set).
- **Online.** Every game makes its own monsters from its own copy of the
  quest file; the game keeps them in step with monster packets (type 8)
  that carry the unit's manager slot (0-19): `game_task` EU 0x09ACD758 sends
  one from the game that runs the monster (`+0x6DB`), and 0x09AB3540 applies
  one to the unit in that slot (position, angles, area, action, health),
  dropping it if the slot is empty. So every game must put extra k in the
  same slot: the next one after the quest's own and the extras before it.
  One that comes out anywhere else stops the rest. The sizes aren't in the
  packets, so a swarm's quest rolls none (size variation 0), and its rows
  are fixed (quest type bit 0x4000), so every game rolls the same ones. A
  map with small monsters would put them in the slots first; the tool
  refuses one.
- **Room.** Hunters and monsters share one heap (512 KB on EU, at
  `*0x08A62C5C + 0x80000`, which the spawn itself reads); its free blocks
  are a list from `+0x10`, each with its size in 16 bytes at `+0x14` and
  the next at `+8`. The spawn doesn't check what it asks for (`count ×
0x250` bytes at EU 0x09AB3EC0): out of room it writes through a null and
  the game crashes. So an extra comes out only while the largest free block
  holds what the last one took (96 KB for the first) and 24 KB more for the
  rest of the quest. A Tigrex takes 31 KB (0x7A00) at any size; each hunter
  about 43 KB. Those that don't fit are given up, the same ones on every
  game, as each has the same hunters.
- Added monster and Infested aren't offered on a swarm's quest, which needs
  the free slots.

Seen headless on EU (PPSSPP, four instances on a local server, Hall 01):
"Weekly: Tiny Tigrex Swarm" (Arena (Large), G, two Tigrex queues and
`swarm: 18`, size 40%) was posted and joined by all four, and departing put
10 Tigrex out on every game, slots 0-9 at the same places and health, all
run by the host, with 38 KB of the heap left: the other 8 didn't fit with
four hunters, and every game's goal went from 2 to 10. In the arena they
fought the hunters and each other with the same health on every game; an
extra slain on the host was slain on all four (goal 10 to 9 on each), and
slaying the rest completed the quest on all four at once. The instances kept
30 frames a second. Alone, offline, 15 Tigrex fit in that arena (2 and 13
more) before the heap ran out.

## Joining

The blob takes `sceUtilityNetconfInitStart` too: a CONNECT_ADHOC to a hall the
last scan listed becomes JOIN_ADHOC, which doesn't look for the group first.
On Whetstone's server every hall is listed, so every join is one; from an
older server only the halls with hunters in. The village's group is joined
the same way, by the village's own code
([Village ghosts](village-ghosts.md)). Anything else (Group Training's)
connects as before. Seen on EU headless, PPSSPP
master: the dialog was up 1.5-2 s, where the connect took 3.5-4 s, into an
empty hall and into one with a hunter in it.

## Whetstone's server and LAN

The blob checks the scan's list for the beacon. Without it, the blob checks
PPSSPP's effective `proAdhocServer` (`WHST00001_ppsspp.ini` if it sets one,
else `ppsspp.ini`): a strictly parsed local address (`10.0.0.0/8`,
`172.16.0.0/12`, `192.168.0.0/16`, `127.0.0.0/8` or `localhost`) is allowed as a
[LAN](online-play.md#lan-play) hall, falling back to the plain scan's occupied
marks (one dot and "Hunters inside") without sending `ROSTER_ASK` inside the
hall. If PPSSPP uses its packet relay there (Yes, or Auto with the server in its
list of those with one), the window beside the list warns of it. On a public server, or when the setting is missing or unreadable, a scan
without the beacon becomes an
empty one and sets the failure byte, and the error's text at the four calls
becomes "This isn't Whetstone's ad hoc server", with where to set it, or, while
the settings the disc wrote wait for the next start
([The disc's own setup](online-play.md#the-discs-own-setup)), "PPSSPP is set up
for online play", with how to start again (only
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

- Two hunters in Hall 01, seen from another's list (`hunt party hall-quests`,
  on FUComplete too): two white dots, and their names beside the list. They
  went out on a quest with the list still up: after SELECT the quest, its minutes and its monster were beside it. × then joined the hall.
- A hunter out on a quest alone: the other could still join the hall, where the
  hunters' window showed the first greyed, as the game does.
- Four hunters joined Hall 01 one after the other, all four in each one's
  hunters' window: the beacon doesn't fill the hall.

Earlier, on version 1 (no roster), three instances: with hunters in Halls 01
and 02 the third's list marked both; after the one in Hall 02 left, reopening
the list marked only Hall 01; the right column's cursor clears the left
column's marks, and joining from the list still works.
