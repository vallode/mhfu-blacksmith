# Online play, more hunters and village ghosts

One setting, **Online** (`online.play`, on by default, every disc), and three
testing options, none of them settings players can pick: `ModsOptions`
(`online`, `sixHunters`, `extraHunter`, also in `RunOptions`), so only a test
build turns them on, as `pactTest` and `endlessTest` are. Every other disc is
offline ([No online play](boot.md#no-online-play)); `online` and `sixHunters`
keep the network, and say so in the report, even on a disc they don't go in on.

## Online play

`online.play` (`src/patches/online.ts`): a disc that plays online only with
other Whetstone discs, and only on Whetstone's ad hoc server
(`adhoc.vallode.com`, [Online play](online-play.md)). It brings two parts,
[Village ghosts](#village-ghosts) (the START menu's **Online** row) and the
[Online Gathering Hall](online-hall.md). Both are linked with the
START menu entry (left out with it when the blob is too big), and only
together: if either isn't found on the disc, neither goes in. The network is
kept only when both are in; otherwise the disc is offline as before. EU, US,
JP and FUC discs all play together: each part's addresses are found per disc
(US is EU's build with its data 0x120 on, FUC is JP's), and every one logs in
with the same product code. randomfu doesn't offer it: a randomized
disc stays offline. With it also comes a fix to the town's rebuild of the
hunter, which in an online hall broke another hunter's model
([Hall equipment](village.md#online-the-rebuild-keeps-the-others-models)).

- **Product code.** The game brings its network up with its product code
  (EU 0x089B2840, "ULES01213"; US "ULUS10391"; JP "ULJM05500"), passed by
  the hall's `begin(1, product)` (EU 0x088ACC60, called at EU 0x088ADD98);
  PPSSPP logs in to the ad hoc server with it, and servers keep each code's
  groups apart. The blob passes `WHST00002` ("WHST" and a version,
  `blob/beacon.h`) instead, from that call (hook 8) and from the ghosts' own,
  so a Whetstone disc of any region meets every other and never a vanilla
  disc, or one of another Whetstone online version, on any server. Version 2
  only added the hall's roster ([Online Gathering Hall](online-hall.md)), so
  Whetstone's server plays it with version 1 (its `CROSSLINKS`). The string
  isn't written over the game's: on FUC the boot copies the US and EU codes
  over JP's, the net's among them.
- **The beacon.** Whetstone's server ends every scan by a `WHST` disc with a
  group of its own, `WHTSTN01` with a fixed BSSID (`apps/adhoc-server`'s
  `BEACON` and `BEACON_BSSID`, `blob/beacon.h`), which nobody can join. Both
  parts scan first and go on only when it's listed with that BSSID, so no
  other server (PPSSPP's own, a public one) works, even one that keeps `WHST`
  discs together; a group of that name made there has its creator's MAC as
  its BSSID. It's a gate, not security: a player who sets PPSSPP's MAC to the
  beacon's could still make one. PPSSPP puts each group a scan lists in front,
  so the beacon, sent last, is first in the list.
- **The row.** Online is OFF at each boot. ON shows JOINING until the village's
  group is joined. A scan without the beacon shows REFUSED, with help saying
  to close the game, pick `adhoc.vallode.com` and set packet relay to Yes,
  until the row is set again.
  A failed bring-up, scan or join shows RETRYING, with the same settings, and
  tries again by itself, the row still on: 5 seconds after the first failure,
  then twice as long after each one that follows, up to a minute
  (`RETRY_FIRST`, `RETRY_MOST`), and from 5 seconds again once it's on. So a
  server that restarts or crashes, or a network that drops, is joined again
  once it's back; setting the row tries again at once. The row is the village's: the
  Online Gathering Hall works without it, as picking it is going online, and
  the row's help says so.
- **No relay.** The server answers a session's first state at once
  (`GHA2`), so 8 seconds on (`SILENT`, 240 frames) with no answer
  means that nothing gets through the relay: PPSSPP's relay mode is off, or
  port 27313 is blocked. The row then says NO RELAY, with help naming the
  setting, until an answer comes. Online stays on. The setting is
  Settings › Networking › **Try to use server-provided packet relay**, which
  PPSSPP greys out while a game runs, so the help says to close the game and
  set it to Yes. (**Relay server mode** is only a box in PPSSPP's Add server
  window, with no way to tick it for a server already added.)
- **PPSSPP's settings.** Where one of them is what's missing, a window offers
  to write them ([The disc's own setup](online-play.md#the-discs-own-setup)).
- **Not in a quest.** The join's connect dialog needs the system's volatile
  memory, which a quest holds from its departure to its end
  (`sceKernelVolatileMemLock`): a dialog started then waits out the quest,
  and once the quest lets go of the memory it runs with nothing to run it,
  so the game's own save dialog can't start ("Checking for Memory Stick Duo"
  for good). Set in a quest, or with one taken (the town's quest-taken flag,
  as [contract fees in saves](village.md#contract-fees-in-saves) read it), the row says JOINING and joins once
  the hunter is in the village with no quest taken. A join given up on (its
  time is up, or the row is set OFF) while its dialog is open runs the
  dialog to its end before the net goes down: the system can't stop one,
  but the player can cancel it, and PPSSPP's gives up by itself after 15 s
  and waits for Back.
- **Not while saving.** Only one `sceUtility` dialog can run at a time: if
  `sceUtilitySavedataInitStart` or `sceUtilityMsgDialogInitStart` is called
  while the connect dialog is open, it fails with `INVALID_STATUS`, but the
  game sets its save-running byte (`+0x970` / `+0x971` on the save dialogs'
  object) regardless and then receives `WRONG_TYPE` from `GetStatus`
  forever, leaving the game stuck on Saving. (For example, sprinting from
  the Online Gathering Hall to the House's bed just as `after_hall` runs
  out.) So Online no longer starts joining at the bed, in other town menus
  besides the START menu (`town != 0 && town != 12`), or while a save,
  message or keyboard dialog is open; and if a save or message dialog starts
  while Netconf is already running (`NET_JOIN` or `NET_SHUT`), hook 8 holds
  its `InitStart` and returns `INIT` from `GetStatus` until `NET_SHUT`
  finishes shutting Netconf down, then starts the dialog and joins again
  once saving ends.
- **Down on a village quest.** PPSSPP doesn't change its speed
  (fast-forward) while the game is connected to an ad hoc group, unless its
  own setting allows it. A village quest is played alone, so the session goes
  down as the quest starts (`RF_LOAD_DEPART`), with a goodbye to the others,
  and is joined again back in the village once no quest is taken. The row
  stays on and says PAUSED meanwhile. The hall's quests are on the game's own
  net and stay online. The server doesn't see a hunter on a village quest, so
  that time isn't counted as online (live roles, leaderboards).
- **Back after a session lost.** Whetstone's server answers every 4th
  state sent to its hub with a 4-byte `GHA2` from the hub
  (`apps/adhoc-server`'s `ALIVE_PACKET`), so at least every 60 frames at
  any emulation speed. Once it has answered, 240 frames (8 s) without an
  answer takes the session for lost, whatever else comes from other
  hunters: a gone state goes out, in case only what comes in stopped, and
  the net goes down with the row still ON (JOINING) and joins again. The
  frames are counted in the village with no quest taken only, as joining
  waits for it: with one taken, the net stays as it is until the quest starts. This is for PPSSPP back from
  Android's background: the server has logged the player out (after 3
  minutes of silence, or the connection was cut), and PPSSPP neither logs
  in again by itself nor tells the game; it opens the relay socket again,
  which the server holds without a login (PPSSPP would only open another,
  the game stuttering at each try). A server that has never answered is
  never taken for gone, and one that doesn't answer three sessions in a
  row after a silence is taken for an older one and isn't either. Seen headless on EU
  against a local server stopped and started again: the net went down
  after the silence and was ON again 6 s later, and stayed ON.
- **Link to Discord.** The row under Online links the save's hunter to a
  Discord account, over the ghosts' network ([Linking to
  Discord](#linking-to-discord)).
- **New release notices.** When a newer Whetstone is out, a window in
  town says so once Online is on ([New release notices](#new-release-notices)).

Seen headless across discs, on a local copy of Whetstone's server: an EU and
a FUC disc each showed the other's ghost and name in the village; FUC's
Online Gathering Hall listed EU's Hall 01 with its mark, and the two stood in
it together; a US disc's Online reached ON.

Seen on EU headless: on PPSSPP's built-in server, Online scanned, went down
and joined nothing; the Online Gathering Hall showed the refusal and walked
the hunter out, twice in a row, the failure byte back at 0 in between (the
net's teardown clears it, so the next try scans again); and the Training
School's Group Training, whose scan is the same, showed the game's own
"A communications error has occurred." and went back to the school's menu
(its message isn't one of the four `lobby_task` calls the hall swaps). On
`apps/adhoc-server` run locally, two instances joined `WHST00001/POKKE` (version 1) and
saw each other, and the hall's list opened and marked the hall one of them
was in. The REFUSED row itself wasn't looked at.

## Online

`online` (testing) keeps the network that every disc otherwise cuts off: `applyMods`
leaves `src/patches/no-online.ts` out, so the Gathering Hall and the Training
School list and join rooms as on a vanilla disc, with the game's own product
code unless online play is in too. `sixHunters` implies it. Seen on EU:
Whetstone discs list and join halls over PPSSPP's ad hoc, six instances at once.

## Six hunters in a hall room

`sixHunters` (`src/patches/six-hunters.ts`, implies `online`): up to six hunters
in one Gathering Hall room, not four. What the game does (EU addresses):

- Joining a room, the game counts the group's other members
  (`sceNetAdhocctlGetPeerList`, EU 0x088B0604) and, with four there already,
  leaves with error 0x8052, "room is full" (`sltiu ,4` at EU 0x088AE324).
- The host's answer to a join request (EU 0x088AF55C, `slti ,4`) refuses a
  fifth with 0x8072, "communications error", and the net manager's add-member
  bounds (EU 0x0889C9A4 and 0x0889CB30) keep the members already in at four.
- The session (EU 0x09A1FDE0) holds the members at `+0xB8`, four records of
  0xC8 bytes (MAC, name), and the net manager (EU 0x09997048, pointer at
  `*0x09A0B544`) copies them to `+0x57C` and keeps a second list at `+0x89C`.
  Their fields follow the tables at once, so they can't grow in place.
- The hall object (EU `*0x09A0FDC4`) maps player to member MAC in four 8-byte
  entries at `+0x50`, with flags after them, so that map moves too, into a
  larger object.

The patch raises each of those gates to six, and moves the session's table
and the manager's two lists to the top 4 KB of the HUD printer's text pool,
right below the manager. The manager's offsets reach only 32 KB, and nothing
else that near is free. The pool (EU 0x09993FB8, 0x3000 bytes at the printer
0x099712C0 + 0x22CF8) holds the frame's text, and its two copy loops (EU
0x08891250, 0x088912A0, 0x088947F0, 0x08894844, `slti , 0x3000`, and the
offset they then set) now stop at 0x2000, 4,096 characters a frame. The
patch changes 13 `lui`/`addiu` pairs and the loops' bounds, 97 offsets from the manager in
the EBOOT and 22 in `lobby_task`, each checked against its word. The hall's
player map and the lobby's lookups (EU 0x0883B4CC, 0x09AAD47C) follow it, and
the hall's model pool gets templates for players 5 and 6. A site missed
crashes far from itself, in a lobby leaf that searches the old table, so the
sites were found with a register tracker over the EBOOT and overlays rather
than only with traces.

Seen on EU, six PPSSPP instances in Hall 01 at 60 fps: all six drawn, six
names in the roster window. Quests aren't done: monsters ignore hunters 5 and
6 (below), and their textures are borrowed.

## A fifth hunter on a quest

`extraHunter` (`src/patches/extra-hunter.ts`, `blob/extra-hunter.c`): a copy
of the hunter goes on every quest in the fifth player slot, offline. It is
the prototype for more than four hunters on a quest. What the game does (EU):

- The players table (`*0x089CC438`) holds six records of 0x8C bytes from
  `+0x30`; the quest's start (`game_task`, EU 0x09A62878) runs two loaders
  over them (EU 0x088DBEE0 and 0x088DC16C, `slti ,4`) and then spawns a hunter
  for each present record into the unit manager's six slots (`+0xC`).
- Each player's equipment loads into fixed buffers cut from one pool
  (`setPool(area, 0xA6000, 0x6A000)`, EU 0x09A5F310) by a template of 48
  entries (EU 0x09BB7180) whose last 16 are empty; a slot without an entry
  loads to address 0.
- A hunter that isn't the local one is hidden each frame unless `+0x111C`
  bit 1 is set (EU 0x09A66198).
- Each player's textures have a slice of a VRAM pool sized for four (texture
  address function EU 0x08866B8C).

The patch raises both loaders' bounds to six, shows a hunter that isn't the
local one, gives the fifth player the first's eight template entries (in
`lobby_task` and `game_task`, since the town sets the pool up and the quest
skips it) and lets it use the second's texture slice, so textures are right
only while the equipment matches. The blob copies the player's record to
the fifth on departing and places that hunter beside the real one.

Seen on EU headless: two hunters drawn in base camp, frames keep going.
Monsters don't see the fifth hunter: their presence and aggro loops (EU
0x09ACCAF8 and about 60 more) go over players 0 to 3, and their per-hunter
fields from `+0x53C` are four wide. Growing the VRAM texture pool freezes the
town at boot, so a real fifth hunter needs textures a new home.

## Village ghosts

Part of [online play](#online-play) (`src/patches/village-ghosts.ts`,
`blob/village-ghosts.c`, with the code loader): players on Whetstone's ad hoc
server run around Pokke Village as see-through hunters, the nearest in their own armor. It adds the
**Online** row to the START menu's Whetstone window ([START
menu](start-menu.md)). On brings the game's own net code up, scans
for the beacon (`sceNetAdhocctlScan`, with an adhocctl handler of the blob's
own, `sceNetAdhocctlAddHandler`, that hears the scan's end: PPSSPP leaves the
scanning state only with that event, about a second in, and a connect before
it is refused as busy; then `sceNetAdhocctlGetScanInfo`, up to 10 seconds), then joins an ad hoc group of its own, `POKKE` (the
system's connect dialog: JOIN_ADHOC when the scan listed `POKKE`, as the
[Online Gathering Hall](online-hall.md) joins a listed hall, else
CONNECT_ADHOC, which looks for the group first and makes it; a JOIN_ADHOC
that fails or takes over 10 seconds, the group gone since the scan, goes
down and up again to connect), opens a PDP socket on port 20100
and sends the hunter's state to the server's hub, a peer of the server's own
(MAC `02:57:48:53:54:00`), which passes it on to everyone else in the group.
A broadcast was a send per peer from each client (PPSSPP's relay mode sends
it to each peer in turn), so a client's upload grew with the crowd; to the
hub it's one. Two packets, little endian:

- A state, 24 bytes, `GHS2`: `+4` a sequence number (u16), `+6` flags (bit 0
  in a place ghosts show in, bit 1 female), `+7` the place, `+8` what it's
  doing (0 unknown, 1 idle, 2 walk, 3 run, 4 gone), `+9` and `+10` its
  heading's x and z × 127 (s8), `+11` its speed, units a frame × 16 (u8, up
  to 255), `+12` x, y and z (floats). Every other frame while it moves, twice
  a second while it stands, and at once when it starts, stops or changes
  place.
- An identity, 96 bytes, `GHI2`: `+4` the hunter's name (10 u16s, ended by a
  0), `+24` its equipment: its players-table record's bytes `+0x30` to
  `+0x78`, the weapon and the five armour slots. Every 4 seconds, at once
  when the net comes up, and a half second at most after the name or
  equipment changes. It's kept for each peer, after the box's other fields,
  and the nearest ghosts are drawn from it ([Equipment](#equipment)).

Each frame it reads up to 128 packets, so 63 peers' (about 32 a frame at
most) never back up; anything but a whole state or identity is passed over.
Peers are known by MAC, up to 63, and a peer gets a slot from its state; an
identity from a peer with no slot is dropped, and the next comes soon. With
every slot held, a newcomer in the village takes the slot of the peer
farthest from the local hunter (one in another place, or out of the
village, is farther than anyone here) if it's nearer than that one, and
starts afresh there: no name until its identity, drawn first where it is.
So the 63 seen are the nearest. Everyone in the same place is drawn, as a
crowd (below). Off sends a goodbye, closes the socket and leaves the group.

The hub, the two packets and the nearest-first slots haven't been seen in
game yet. The server translates between these and released discs' 56-byte
`GHS1` broadcasts, so the blob speaks only these.

While the row says ON, its help counts the others online (heard in the last 5
seconds, wherever they are) and those where the local hunter is. A peer in the
Training School still sends, so it's counted as online but not here. The goodbye's `move` is 4, which takes a peer off the
count at once; a disc from before the count says goodbye without it, and
counts for 5 seconds more.

The row is a blob setting,
so it isn't in the settings string. Going into the Gathering Hall hands the
network back to the game: the blob tears its own session down when it sees the
game's online flag. The row stays ON meanwhile, and the village's session
comes up again 2 seconds after the flag clears, once the hunter is back in
the village; before, the row turned itself OFF in the hall.

What the game does (EU addresses):

- The village runs the hall's hunter machinery: a spawn queue (`*0x09B23690`,
  a FIFO of 0x84-byte entries) worked through each frame by EU 0x09A7C8C8, and
  a players table flag (`+0x6AF14` is 1 in the village) that makes the hunters
  the lobby's class.
- A spawn is a queue entry: type 1 at `+0`, the player at `+4`, the record's
  bytes `+0x10` to `+0x88` at `+8`, state `+0x420` zero. The unit appears in
  about half a second in unit slot `p` (the manager at `*0x09A4F0C4`, units at
  `+0xC`). Despawn is type 2, and only for a unit that exists: EU 0x088DBA0C
  reads the slot unchecked, and the game despawns remote units itself when the
  village's area changes.
- A remote unit starts hidden (`+4` bit 2) and fades to opaque; the draw
  (EU 0x088CEC84) blends when alpha (`+0x230`) isn't 0xFF. The blob clears the
  bit and pins alpha at 0x70 each frame, since the fade adds 0x10 a frame.
- A remote unit's movement isn't integrated, so the blob sets its position
  (`+0x40`, `+0x200`, `+0x210`, floats) each frame. Its heading and animation
  come from the follow code (EU 0x09AAE308) toward a target (`+0x650` x,
  `+0x658` z): the blob puts it ahead of the peer, 0 away to stand (action
  `0x400`, then idle), 80 to walk (`0x100`) or 300 to run (`0x200`). The
  follow code goes by the unit's action byte (`+0x299`) and the distance: from
  idle, walk past 20 and run past 150; a walk stops under 1 and runs past 150;
  a run only stops, under 1, so a walk after a run takes a frame with the
  target on the unit. Each state carries what the sender's own unit is doing
  (its `+0x299`); the local hunter in the village moves at 5.5 a frame, as a
  walk.
- Every hunter's name tag in the village is the save's own hunter name (the
  players table's `+0x4A0`, 8 UTF-16 characters): the tag loop (EU 0x08835560,
  the unit slot in `$s2`) prints it with EU 0x088912BC from two calls (EU
  0x08835874 and 0x088359B8), which hook 8 takes so a ghost's prints its
  peer's name, sent in its identity. The crowd's tags are the nearest copies'
  (below); the templates' are left out.
- The place is the hunter unit's `+0x29A` (u16): 0x8B Pokke Village, 0x42 the
  House, 0x0D the Felyne Kitchen, 0x2E the Farm, 0x55 the offline Gathering
  Hall; the players flag stays 1 in all of them. Changing place, the game
  takes every unit away, the hunter's own too, for about a second. A ghost
  shows only to players in the same place: the village, the Farm, the offline
  hall, the House or the Kitchen. Everyone's House is one place, and so is
  everyone's Kitchen.
- The village's equipment loader has buffers for players 0 to 3 only (the
  `lobby_task` pool): a spawn for player 4 never finishes, holds the spawn
  queue, and its loads go to address 0 (a crash in the file loader, EU
  0x0884E998). The unit heap has room for about 8 hunters. So no peer gets a
  unit of its own: see the crowd, below.
- A bare look is a record with sex at `+0x10`, weapon class 5 id 0 at `+0x30`
  and the armour slots (`+0x3C` to `+0x77`) zero: inner wear, and the shared
  model keeps the shared textures right.
- The net: begin (EU 0x088ACC60, ad hoc, with Whetstone's product code),
  tick (0x088ACB1C: 1 up, 2 connected, 3 failed, 5 torn down), connect
  (0x088ACCE8, which pumps `sceUtilityNetconf`), leave (0x088ACD38). The
  game's net ticks only while its online flag is set, so the blob ticks it
  itself. Going into the hall, the game's own begin clears the net state, so
  the blob drops its session at once (PDP delete, disconnect, term calls).

### The crowd

Every peer is drawn as a copy of a shared mesh, not as a unit of its own.
PPSSPP charges the emulated GE a fixed number of cycles per vertex index
drawn (20, 30 with lighting, 7 more per light), and the game waits on that,
so a hunter costs the same skinned or not: the cost is in the mesh, and a copy
is a world matrix and a call.

- Three templates, players 1 to 3 (the local hunter's sex, bare), are spawned
  while anyone is here and kept on the ground 600 units behind the camera,
  idling, walking and running (the follow code's target 0, 80 and 300 away),
  so the game animates them. A template spawns away from there and runs to
  it, and the follow code never walks a running hunter, so the walking one
  gets a target of 0 (a stop) while it runs.
- While a menu has the town (the town object's state, 0 while the hunter walks
  about), the idle template, player 1, is despawned, and idle copies hold the
  pose last kept. The smithy's and shop's weapon previews are queued preloads,
  read back from player 1's buffers, which [Hall
  equipment](village.md#hall-equipment) keeps them out of while unit 1 has a
  hunter: they showed the template's weapon.
- Their joints are the model's own, so where they stand doesn't change the
  copies. Behind the camera, they're out of view: kept where the local hunter
  was, their footsteps kicked up dust at its feet even hidden (seen in
  PPSSPP, windowed and headless).
- The templates are hidden (`+4` bit 2). A hidden hunter isn't queued to draw (the queueing loop, EU
  0x08866700, queues units in view and not hidden through EU 0x0884C9B8), so
  the local hunter's draw (layer 5) queues them itself, in the see-through
  layer 7 that draws after it: `add(layers, 7, unit, position, 1)` (EU
  0x0884CBD8, the layers' global 0x089CBFFC; the last argument queues it
  wherever the camera looks).
- The lobby hunter class's draw (its vtable slot, EU 0x089BAF48, the game's
  draw EU 0x088CEC84) goes through the blob. After a template's draw, its 21
  joints (its model, `+0x190`; each at `+0x90 + j × 0x250`, rows: the axes,
  then the translation) are kept, the last 16 frames of the walk and 10 of the
  run, and what the draw put in the GE list (the write pointer at 0x089CC000)
  is turned to NOPs, so the templates aren't seen.
- After the local hunter's own draw, the blob skins the poses that copies in
  view use (idle; walk now and 15 frames ago; run now and 9 frames ago), for
  each sex, on the CPU into vertex buffers (u16 UV, s8 normal, s16 position:
  14 bytes a vertex). The two sexes' skeletons are the same to 2 units, so
  either mesh takes the templates' joints. A pose no near copy (whole mesh)
  is drawn in is skinned only as far as the far mesh reaches: its vertices
  come first in the table (618 of the male's 1641, 570 of the female's
  1727), so that's about a third of the CPU's work for that buffer.
- Each peer in view gets its pose's buffer with its own world matrix: its
  heading, its place and the camera's view (the camera's global 0x089CBBE4,
  the matrix at `+0xBC0`). The nearest 16 get the whole mesh, the rest a far
  one (about 600 triangles, a quarter of the indices), within 110,000 indices
  a frame. With [60 FPS](frame-rate.md#60-fps) on, when the list is drawn
  twice, the nearest 8 and 88,000. They're drawn farthest first, so a nearer ghost blends over a
  farther one: triangle strips, lit by one light, with the game's lighting
  and material otherwise, and the alpha 0x80. A peer outside the view isn't
  drawn: the GE would charge for it anyway.
- A peer is drawn where its last packet said, plus its speed along its way
  for each frame since (6 at most), eased half the way there each frame, so
  it moves smoothly between packets.
- The nearest 8 copies get name tags like the game's: in the tag loop's first
  print call each frame (hook 8), each one's head (190 above its feet) is put
  on the screen with the camera's own projection (EU 0x08814674, which
  `camera.aspect` adjusts), and its name printed with the game's printer (EU
  0x088912BC) with a shadow, in the colour the loop picks. A tag is 2 of the
  printer's 128 runs a layer. Close-packed copies' tags overlap.
- The meshes come from the player's own disc when it's patched
  (`src/patches/ghost-mesh.ts`): each sex's bare hunter (1641 and 1727
  vertices, 2289 and 2509 triangles), its weights, normals and inverse binds,
  its seven textures in one 256 × 128 8-bit atlas, and its far mesh: 599
  triangles by half-edge collapse (vertices merged into a neighbour, by
  quadric error), so it indexes the same skinned vertices. Those vertices
  are moved to the front of the table, in their order, then the rest in
  theirs, and both meshes' indices renumbered to match; each far entry gives
  their count (`far_verts`). The table is
  198 KB. It, the equipment's table, the vertex buffers (252 KB) and the
  strip calls, about 517 KB, are in the [town bank](code-loader.md#the-town-bank),
  read in each time the town loads, not in the blob's room, and nothing
  touches them unless `rf_town_ready()`.
- The game's GE engine object (`*0x08A62C40`) has the two 256 KB lists at
  `+0x198` and `+0x40198`; the blob stops adding copies short of the list's
  end (the game doesn't check it there). The village uses about 20% of a list,
  and 63 copies add about 5%, mostly the templates' NOPs.
- The game writes the whole data cache back (`sceKernelDcacheWritebackAll`,
  EU 0x0885914C) right before it kicks each frame's list, so what the blob
  writes is in RAM by then. It kicks a list just before the units' draw of the
  next frame: PPSSPP runs a list whole when it's kicked, but a PSP's GE may
  still be reading the last frame's poses while the blob skins the next, and
  draw one a frame early or torn. Waiting for the GE first cost PPSSPP a third
  of its frames with 63 copies, and a second set of buffers doesn't fit.
- The game's own meshes are display lists it calls, once deep from the lists
  (the lists are joined by jumps), and a copy's call of its strips is as deep.

Seen on EU headless with 63 fake peers (written into the box), half male and
half female: all 63 in front of the camera at 30 frames a second, 16 whole and
47 far, about 5M GE cycles a frame. (Before the far mesh, every copy whole,
the same took 9.7M and ran at 20.) The peers stood, walked and ran each in
their own phase and facing, lit and see-through, the nearest 8 named. Two
instances over the relay each drew the other as a copy, walking as it walked,
and one with the crowd up took a quest and departed (its templates gone, the
other's copy of it gone).

A peer goes after 120 frames without news, and the templates some time after
the last peer; their records clear on accepting a quest and on leaving the
village, and they're forgotten when the hunter changes place. It keeps
the disc online, so no-online's patches aren't applied.

Seen on EU, two headless instances on one ad hoc relay: both join `POKKE` in
about 5 seconds, each shows the other's ghost running and standing as it does,
a ghost goes 0.1 seconds after Off, Off then On rejoins, and both reach Hall
01 together with ghosts on and come back. A ghost walks as its player walks,
its tag shows its player's name, and it goes when its player goes into
another place and comes back when they return. Walking the hunter about the
upper and lower village and past the hall and the Training School, the
templates stood where they were put, on the ground, idling, walking and
running throughout.

Before the crowd (when the nearest three were real units), sixteen headless
instances on one relay, all in the village with ghosts on, held 60 vblanks a
second each: all joined, each heard the other fifteen and showed the nearest
three, a player moved up close took the farthest ghost's place, and none
crashed. With five, the nearest player turning ghosts off was
replaced by the next nearest within a second.

In the Training School (a village door at (8314, -700, 9748)) the players
flag is 8 and the hunter's unit is gone, so a player there is gone from
everyone else's village until they leave it; its Group Training turns the
game's online flag on, which hands the network back to the game. Seen with
five instances: a player who went into the school was gone from another's
village, and back when they left it.

### Equipment

The 12 ghosts nearest the hunter wear their players' own armor and carry
their weapon, sheathed (`blob/ghost-gear.c`,
`src/patches/ghost-gear.ts`); the rest stay bare, as the crowd draws them. A
ghost is bare until its identity, with its equipment, has arrived and every
piece it wears is loaded, and goes on being bare if the cache has no memory
or none of its armor, hair and face can be drawn.
The hair is the default hairstyle in one colour for everyone, since neither
a hairstyle nor a hair colour is sent. A helmet hides the face's materials it
covers, or the whole face.

Where the equipment comes from:

- The identity's equipment is kept in `rf_ghost_box.gear`, 72 bytes a peer: the
  weapon, then the five armor slots, 12 bytes each: present (1), kind, id
  (u16) and the decorations. The kinds are 0 plate, 1 gauntlets, 2 waist, 3
  leggings, 4 helmet, 5 a Blademaster's weapon and 6 a Gunner's. A weapon that is
  present says the identity has come: every hunter has one.
- A slot that is empty, or whose piece has no model on the disc, is drawn as
  the bare hunter's clothes: the hairstyle for a missing helmet, and the
  inner wear for the rest.
- `rf_ghost_gear`, built when the disc is patched, says which file of DATA.BIN each piece is.
  Little endian, offsets from the table's start:
  - word 0: flags, bit 0 set when the disc being made stores DATA.BIN through
    the game's cipher, which [Faster loading](loading.md#faster-loading)
    takes off (`Edits.plainDataBin`); word 1: the offset of the cipher's
    256-byte decode table, or 0;
  - from byte 8, a sex (male, female), 8 u16 file numbers: the hairstyle a
    hunter without a helmet has, the face, the skin's textures, and the
    clothes in place of a missing plate, gauntlets, waist and leggings;
  - from byte 40, a kind (0 to 6), two words: how many pieces it has, and
    the offset of their files, four bytes a piece: for armor a u16 pair
    (male, female), for weapons a u16 and the weapon's type as a byte (the
    game's own number, 0 great sword to 10 bow);
  - word at byte 96: the offset of a byte a helmet (by id), which of the face's
    materials it hides, 4 bits for a man and 4 for a woman;
  - a file number of `0xFFFF` is a piece with no model on this disc. Any
    other has the file's size above it: the number in the low 12 bits, the
    file's sectors less one in the top 4 (the equipment's files are numbered
    below 4,000 and are 16 sectors at most on every disc). The blob knows
    from this what a hunter's missing pieces take before it reads any. A
    piece whose file doesn't fit this is written as `0xFFFF` and drawn bare;
    only the hunter's own hair, face, skin and legs, which every ghost wears,
    leave the table unbuilt.

How a piece is read and kept:

- The blob reads the file itself: DATA.BIN's table of contents gives the
  file's first sector and the next file's, the sectors are read with the
  game's `sceIoLseek` and read calls, through the cipher on a disc that stores
  DATA.BIN encrypted. DATA.BIN is opened once and kept open while the cache
  has memory and ghosts are about (closed while the players table is gone,
  between places). A read that fails on it is tried once more on DATA.BIN
  opened anew, as the handle can be stale after the PSP sleeps; if that fails
  too, nothing is kept for the piece and no file is read for 600 frames
  (`RETRY`), as a disc spinning up can take that long. The part of the
  table of contents last read is kept, decrypted: 256 files' first sectors
  and the next's (1 KB, read at its own byte, not a whole sector), and a set's
  files are mostly in a few folders, so most reads are of the file alone. The game's EBOOT has no asynchronous reads,
  so the reads are on the game's thread.
- It reads one file every 3 frames, since a read holds the frame up, the
  nearest hunter's piece first whose whole set fits (below), at most 24
  asked for a frame. A file is 16 sectors at most.
- A file is a package of a mesh (PMO), a skeleton (AHI) and a 64 × 64
  texture (TMH). What's kept: each bone's rest place and the joint it follows,
  the PMO as the file stores it, and the first texture with its palette.
  There are 96 entries at most and 32 bones a piece.

How it's drawn:

- A piece is drawn with its own display lists, which the PMO already holds
  with their vertices: the frame's list calls them, as the game draws its own
  meshes, each skinned by the GE with a bone matrix a palette entry. A bone's
  matrix is the mesh's scale, the bone's rest place taken away, and the pose
  of the hunter's joint it follows: the joints are the ones the templates'
  copies use, so an equipped ghost moves as a bare one does, from the same pose.
- The game's own joint maps say which of the hunter's 21 joints each bone
  follows, by the piece's kind (a bone off the map follows the nearest above
  it that is on it, or the root): plate 10 entries, gauntlets 10, waist 7,
  leggings all 21, helmet 4 and face 2.
- The face is a piece of its own under a helmet, but its materials the
  helmet hides are left out (the mask above). A hairstyle's hair is grey in its
  texture, so it's drawn with the material colours set to one hair colour.
- The equipped copies are drawn after the bare ones, farthest first, with back
  faces culled and an alpha test that leaves out a texture's clear texels
  (the meshes set their own vertex type and front face). The see-through blend
  and the alpha 0x80 are kept, so an equipped ghost is as see-through as a
  bare one. The game's own alpha test is put back after.

Memory:

- The blob's own room isn't used, nor the system's memory: the cache is cut
  from the end of the game's load arena, the heap the game loads its files
  into (`rf_ghost_heap`, EU's at `*0x09A0B540`, 8.2 MB). In the town 1.78 to
  2.19 MB of it are free, in its last block. The cache takes the biggest size
  that leaves 384 KB (`HEADROOM`, 0x60000) there, up to 1.5 MB (`MOST`), in 64
  KB steps. With no room it tries again later, and until then every ghost is
  bare. No `MEMSIZE` change is used.
- The game comes first. Hook 8 takes the arena's one call of its allocator
  (EU 0x088986F0): an allocation that finds no room gets the cache's memory
  back at once and is tried again, and the ghosts are bare for a while. This
  frame's draws of the cached pieces are taken out of the list first. The
  Gathering Hall's movie player is the one thing in town that needs it (1.7
  MB). A blob that has just been loaded finds a cache left by the one before
  it by the arena's own block list, and gives it back.
- Until 2026-12-23 the cache was a block of the system's memory
  (`sceKernelAllocPartitionMemory`), what the blob had left of it: 192 KB at
  the worst, one hunter's set and part of another. Measured on EU headless on
  2026-12-23, in the village with 8 fake peers in 8 different sets, a
  weapon each: the cache got 1.5 MB, held all 8 sets in 765 KB, with no
  evictions, and left the game 457 KB of the arena.
- A piece is about 16 KB, its mesh and one 64 × 64 texture. A whole armor set that
  no one else wears took about 100 KB. A piece two hunters share is held once.
  With 14 hunters in 14 different sets, 8 were drawn equipped and the rest
  bare; 7 with a different weapon each as well.
- The memory goes back to the game after 90 frames with no ghosts here
  (`IDLE`), when a quest loads, and when the net is handed to the Gathering
  Hall. It's kept between the village's places (the House and back).

A frame's list calls the pieces' meshes where they are in the cache, and the
GE draws it a frame after it's built. So before a piece moves or the memory
goes back, the blob waits until the GE has drawn all it was given
(`sceGeDrawSync`). Until 2026-12-23 it didn't. PPSSPP draws the game's own list
as it's queued, so that went unseen, but with [60 FPS](frame-rate.md#60-fps) on
the list waits behind the in-between frame: the cache's first eviction left
the GE running a mesh's vertices as commands, and the game froze in Pokke
Village. A PSP's GE draws alongside the game and could do the same with 60 FPS
off (not tried). In EU headless, 192 KB of cache and 8 fake peers milling
about: a bad GE command at the first eviction before, none in 50 after.

When the cache is full, a piece is given up (`evict`) for one a nearer hunter
wants, and the rest of the cache moves down over the gap. Each piece keeps
how far from the player's own hunter the nearest hunter that asked for it is.
(Until 2026-12-23 it was how far ahead of the camera. In a player's game, with
room for one set and part of another, a hunter at the view's edge held the
cache while the one the player stood beside, in the middle of the view, was
bare, and turning the camera moved the pieces about: 133 evictions in six
minutes with three hunters there.) So that
hunters passing each other don't trade pieces back and forth, each trade a
disc read on the game's thread:

- A piece no one has asked for in 90 frames (`GRACE`) goes first.
- Otherwise a piece is given up only for a hunter whose distance is less than
  four fifths of every hunter's that wears it, and only after it has been in
  the cache 150 frames (`HOLD`). The farthest hunter's pieces go first, then
  the one unused the longest. A nearer hunter's pieces are never given up for
  a farther one's.
- The nearest hunter, once it has waited 300 frames (`STARVE`) for the same
  piece, needs only to be nearer than a piece's hunters, not four fifths as
  far: two hunters standing about as near don't leave the nearer bare for
  good, and the pieces can change hands no more than once in 5 seconds.
- A hunter's pieces are read only if all its missing ones fit, in the free
  memory and the pieces it may take, each counted as its file's sectors, plus
  room for one piece's bones while its file is read. A piece kept is smaller
  than its file (on the EU disc 84% of it on the whole, under 91% for nine files in
  ten), so a set can be turned down that would just fit; counting less would
  start sets that can't be finished. A set that can't be finished isn't started, and the
  next hunter's is tried. Pieces wanted by more than one hunter count for
  each, so the count is never short; a piece is asked for once, but a hunter
  whose missing pieces a nearer one has all asked for gets one want of its
  own, so it's tried too. A set also needs a cache entry free, or one it may
  take (96 at most).

A file the crowd can't draw (it isn't a PMO of the shape drawn, or won't
load) is kept as nothing, so it isn't read again, and a ghost with that piece
is drawn without it.

Measured on EU headless (defaults disc, boot.skip village, two instances on a
local server, 8 fake peers in the box in different armor, circling the hunter
with their distances swinging fivefold every 4.8 s so their order keeps
changing), over 20 s:

| Cache                             | Before                           | After                          |
| --------------------------------- | -------------------------------- | ------------------------------ |
| 192 KB (the defaults)             | 165 reads, 159 evictions, 1 worn | 14 reads, 8 evictions, 1 worn  |
| 384 KB (`HEADROOM` 32 KB, a test) | 164 reads, 145 evictions, 3 worn | 59 reads, 38 evictions, 3 worn |

No frame was lost in any of them.

The frame's budgets: an equipped copy counts its vertex indices against
`INDEX_BUDGET` (110,000 a frame, 88,000 with 60 FPS on, shared with the bare copies), and the list
words it takes against the room left in the GE list after the bare copies
and the state around them. A ghost that doesn't fit is drawn bare, as before.

For a debugger, `rf_ghost_box` has `worn` at `+0x1ECC`, the copies drawn in
their equipment last frame; then the cache's counts, each a u32: `bytes`
(the block's size, 0 without one), `used`, `entries`, `loads` (files read),
`evictions` and
`failed` (tries for memory that got none); then `cache_cap`, which a debugger
writes: the most bytes the cache may take, and 1 for none, to act as if
there were no memory.

**Weapons.** A weapon is one more piece of the set, cached like the armor
(`weapon/weNNN.pac`, 22 KB at most). It's drawn sheathed, as the town's own
hunters carry theirs:

- A weapon's skeleton has a root for each part the game carries apart: the
  weapon, then a shield, the second blade or a bow's quiver. Each root rides
  one of the hunter's joints at a fixed place, by the weapon's type
  (`attach` in `blob/ghost-gear.c`): the chest (joint 10) for most, the waist
  (9) for dual blades and a sword and shield's sword, the right forearm (17)
  for a shield, the hips (2) for a quiver. Most are drawn at 0.8 of their
  size, a lance at 0.9.
- The places were read off the town's own hunters on the EU disc: a hidden
  template hunter given each type in turn, its weapon's bone matrices taken
  from the frame's GE list and set against its joints. Three models of a
  type gave the same place, standing and running (to 0.003), except a sword
  and shield's sword, which follows the waist's turn but swings by a few
  units; the table has the middle of its swing.
- The game folds some types away: it scales a bone, and what hangs from it,
  about the bone's own place (`folds`): a great sword's and long sword's
  bone 2 to 0.73 along z, a lance's bone 2 to 0.45, a gunlance's bone 2
  turned over (y and z negated), a light bowgun's bone 3 by (1, 0.4, 2.2)
  and a heavy bowgun's by (-0.5, 1, 3). These are `weapon-pose.ts`'s
  sheathed poses in `mhfu-extract`.
- In town the game leaves out the last two vertex groups of a long sword's
  and a bowgun's first mesh (`hidden`).
- A weapon whose skeleton has a turned or scaled bone at rest (57 of the
  1,502 weapons, mostly heavy bowguns and hammers) isn't drawn: the hunter
  is drawn in their armor without it.

## Online Gathering Hall

Part of [online play](#online-play): the hall list, who's in each hall, and
joining one, on a page of its own, [Online Gathering Hall](online-hall.md).

## Linking to Discord

Part of `online.play` (`blob/link.c`, in the village ghosts' part), with no
option of its own; the plan and what it's for are in the repository's
`docs/account-linking.md`. In Discord, `/link` or the status message's **Link
my hunter** button shows the player six d-pad directions, to them only
(`apps/mossie/src/link.ts`). The **Link to Discord** row, under Online,
opens a window over the Whetstone window (`rf_menu_panel`, `blob/menu.c`)
that takes every button (a face button is just a wrong entry, as the server
only asks for directions): △ ○ × □ and the d-pad fill six slots, drawn with the
disc's own icons (`~B` codes, so Xbox icons show as A B X Y) and the font's
arrows; SELECT takes the last back and START cancels. The sixth press sends
them to the server, which links the hunter to the account that asked and
answers with an ID and a key; the window says "Linked to _name_" and to save,
and the server edits the Discord reply itself. While the window waits for the
answer (10 seconds, then "No answer from the server"), it sends the sequence
again every 2 seconds (`RESEND_EVERY`), as a socket that broke or a buffer
that overflowed loses a packet: the server answers the same player's copy as
it did the first, with the same ID and key, or with a WRONG that costs no
second try (`RESENT_MS`). An answer that comes after the window gave up is
still taken. With no relay (above) the window says so as it opens, and takes no
buttons; the row's help points to Online's.

- **Save data.** `discord_id` and `discord_key`, 16 bytes each, zero when not
  linked (`struct rf_save_data`). Not saving loses the link, and linking
  again from the same account replaces it.
- **Packets.** PDP datagrams on the ghosts' socket, to and from the beacon's
  MAC (`RF_BEACON_BSSID`), laid out as `apps/adhoc-server/src/link.ts` says.
  PPSSPP sends only to a MAC it has been told of, so the server announces the
  beacon as a peer in the ghosts' group (`POKKE`), and a broadcast reaches it
  too, which it ignores. On the relay the port carries PPSSPP's port offset
  (20100 + 10000 by default); the server takes any port and answers on it.
  The ghosts' read buffer is 128 bytes, as a datagram that doesn't fit stays
  first in PPSSPP's queue and every read after it fails.
- **Proof.** Each time Online comes on, a linked save sends HELLO with its ID
  (2, 8 and 20 seconds in, then every 10 seconds); the server sends a nonce
  and the game answers SipHash-2-4(key, nonce ‖ its MAC) (`blob/siphash.h`,
  checked against the reference vectors on the tests' CPU,
  `test/siphash.test.ts`), so the key crosses the network only once. A right
  proof brings the Discord name (KNOWN), for the row's help; an ID the server
  doesn't know brings FORGET, which clears the save's link (`/unlink`). Only
  those two end the HELLOs, not the CHALLENGE: a CHALLENGE, PROOF or KNOWN
  lost, or a server restarted between the challenge and the proof (it keeps
  challenges in memory, and a crash loses those after its last save), costs
  the wait for the next HELLO rather than the session's live roles, marks
  and leaderboard minutes. Each HELLO gets a new nonce, and a proof for an
  older one gets no answer, so a late proof costs one more round at worst.
  After 32 HELLOs (some 5 minutes) with neither, the save stops until Online
  comes on again. A save linked during the session says HELLO at once. The
  name is forgotten when Online goes off; `test/discord-link.test.ts` runs
  `blob/link.c` alone on the tests' CPU.
- **The row.** Its value is Link or Linked. Its help says to turn Online on
  and use `/link`, or how, or which account it's linked to. Choosing it does
  nothing while Online is off.
- **Wrong entries.** The server allows 5 a player, 5 an address (an IPv6
  address's /64) and 50 from everyone together every 10 minutes; the window
  says how many are left and empties the slots, or says to wait.

Seen on EU headless against a local server (`HOST=127.0.0.1 LINK_SECRET=…
LINK_DB=… pnpm --filter adhoc-server start`, a sequence asked for with the
bot's signed call): six presses linked the save's hunter and showed "Linked
to _name_"; a wrong sequence emptied the slots; Online off showed "Linked to
Discord." and back on, after the proof, "Linked to Discord as _name_";
linking the same save again replaced its row. Not seen: a FUC disc, Xbox
icons, a save reloaded after linking, or the Discord edit.

## New release notices

Part of `online.play`, not an option. When Online comes on, the disc names its
version (`rf_version`, the START menu window's) to Whetstone's server in a
`RELEASE_ASK`, 90, 300 and 900 frames after and then every 9000 (about 5
minutes) for as long as Online stays on, over
the ghosts' socket to the beacon as linking's packets go (`blob/release-notice.c`, linked into the
village ghosts' object). The server reads the Whetstone site's
`releases.json`, written by `apps/whetstone/build.mjs` from `RELEASES`, every
10 minutes, so it knows a release once the site can make discs of it
(`apps/adhoc-server/src/releases.ts`, README "New release notices"). It
answers only a disc that's behind, with `RELEASE`: the newest version. A disc
keeps asking after it hears one, for a later release.

The welcome window's code (`blob/intro.c`) then shows it, in the same window
and on the same calm wait, after the welcome when both are due:

```text
Whetstone 2026.12.20 is out
Update this disc at whetstone.vallode.com
```

Saves aren't mentioned: the site says whether they carry over when it updates
the disc. Closing it hides it for the session, until a newer release than the
one it named. It isn't kept in the save: Online starts off at each boot, so it
shows once a session that goes online, while the disc is behind. The version
must be digits and dots, so the server can't send colour codes. Only the
village's Online asks; the Gathering Hall's own net doesn't.

Tested on the CPU (`test/intro.test.ts`). Seen headless on EU (a defaults
disc with `boot.skip: village`, a local server reading a `releases.json` that
listed newer releases, Online switched on), after the welcome was closed.
