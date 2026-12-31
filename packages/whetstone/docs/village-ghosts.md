# Village ghosts

Part of [online play](multiplayer.md#online-play) (`src/patches/village-ghosts.ts`,
`blob/village-ghosts.c`, with the code loader): players on Whetstone's ad hoc
server run around Pokke Village as see-through hunters (or solid ones: [Village
hunters](#village-hunters)), the nearest in their own armor. It adds the
**Online** row to the START menu's Whetstone window ([START
menu](start-menu.md)). On joins an ad hoc group of its own, `POKKE`
([Joining](village-join.md#joining)), opens a PDP socket on port 20100
and sends the hunter's state to the server's hub, a peer of the server's own
(MAC `02:57:48:53:54:00`), which passes it on to everyone else in the group.
A broadcast was a send per peer from each client (PPSSPP's relay mode sends
it to each peer in turn), so a client's upload grew with the crowd; to the
hub it's one. Two packets, little endian:

- A state, 24 bytes, `GHS2`: `+4` a sequence number (u16), `+6` flags (bit 0
  in a place ghosts show in, bit 1 female, bits 2 to 6 its [gesture](#gestures),
  0 for none, bit 7 the gesture's turn), `+7` the place, `+8` what it's
  doing (0 unknown, 1 idle, 2 walk, 3 run, 4 gone), `+9` and `+10` its
  heading's x and z × 127 (s8), or × 64 while its player is [away](away-hunters.md), `+11` its speed, units a frame × 16 (u8, up
  to 255), `+12` x, y and z (floats). Every other frame while it moves, twice
  a second while it stands, and at once when it starts, stops, changes
  place or makes a gesture.
- An identity, 96 bytes, `GHI2`: `+4` the hunter's name (10 u16s, ended by a
  0; the last, which no name reaches, is the [languages](languages.md) its player speaks), `+24` its equipment: its players-table record's bytes `+0x30` to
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

While the row says ON, its help says how many others are in the village and
how many hunters are in the Gathering Halls.

- **In the village:** the others this game has heard in the last 5 seconds,
  the ones it could show. A hunter whose PPSSPP has no relay isn't heard, so
  isn't counted, though the server's own count (`/status`) has them. A peer in
  the Training School still sends, so it's counted but not seen.
- **In the halls:** everyone in a hall, or out on its quests, on every linked server. Only the
  server knows: the blob sends it [Signal bars](online-hall.md#signal-bars)'
  PING from the ghosts' socket as Online comes on and every 5 seconds, and the
  PINGS says how many. A server from before that sends none, and the line is
  left out.

The goodbye's `move` is 4, which takes a peer off the
count at once; a disc from before the count says goodbye without it, and
counts for 5 seconds more.

The row is a blob setting,
so it isn't in the settings string. Going into the Gathering Hall hands the
network back to the game: the blob tears its own session down when it sees the
game's online flag. The row stays ON meanwhile, and the village's session
comes up again once the hunter is back in the village and the game's own net
is down ([Joining](village-join.md#joining)); before, the row turned itself OFF in the hall.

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

## The crowd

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
  about), the idle template, player 1, is despawned; standing copies are sampled
  (below), so they go on, and one who comes meanwhile is seen. The smithy's and shop's weapon previews are queued preloads,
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
- Men and women stand and walk in motions of their own (1 and 2, women 63 and
  64; both run in 3), which the game picks by the unit's sex (`+0x4E0`). The
  templates have only the local hunter's, so everyone stood and walked as that
  hunter's sex does. And as every menu (a save's too) takes the idle template
  away, on a woman's screen they all went over to the men's stance after one, and
  back 8 seconds later: the game has a woman stand in 1 first, then in 63. So how
  each sex stands, and the walk of the one the templates aren't, are sampled from
  the game's motions, as [gestures](#gestures) are, at most four poses a frame. A
  woman's copy is in 63 as soon as she stops: a sex has one buffer to stand in. A walk's motion carries joint 1 forward (300 units a
  lap), which the game takes out and moves the unit by; so does the blob.
  `hunt party village-genders` compares each with the other hunter's own game:
  within 2 units, where the wrong sex's is 18 off.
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
  0x088912BC) with a shadow, in the colour the loop picks. Up to 600 from the
  camera, or 1.2 times as far as the local hunter's own tag (500 away, more
  with `camera.distance`), a tag is the game's size, 16 by 14 a glyph; past that it shrinks with the distance, as its hunter does, to 10 by 9
  from about 1.5 times that on, and its mark with it. A tag is 2 of the printer's 128
  runs a layer. Close-packed copies' tags overlap.
- The meshes come from the player's own disc when it's patched
  (`src/patches/ghost-mesh.ts`): each sex's bare hunter (1641 and 1727
  vertices, 2289 and 2509 triangles), its weights, normals and inverse binds,
  its seven textures in one 256 × 128 8-bit atlas, and its far mesh: 599
  triangles by half-edge collapse (vertices merged into a neighbour, by
  quadric error), so it indexes the same skinned vertices. Those vertices
  are moved to the front of the table, in their order, then the rest in
  theirs, and both meshes' indices renumbered to match; each far entry gives
  their count (`far_verts`). The table is
  198 KB. It, the equipment's table, the vertex buffers (246 KB), the
  strip calls and the joints kept and sampled, about 517 KB, are in the [town bank](code-loader.md#the-town-bank),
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
the last peer. All three records clear on accepting a quest and on leaving the
village, whether or not a template is known to be up: a quest takes every player
whose record is there along, with the local hunter's name. The templates are
forgotten when the hunter changes place. It keeps the disc online, so no-online's patches aren't applied.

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

## Gestures

The village's START menu has the game's own Gestures (Wave, Bow, Dance ...),
which the hunter can make there as in the hall, but the game greys the row and
refuses it unless its online flag is on. The blob opens it (hook 8), with Online
on or off, and does nothing more: the page and the gesture are the
game's. The others see it made by that hunter's ghost.

**What's sent** is which gesture, in the state's flags: the hunter's lower body
motion (`+0x324`), 620 to 640, less 619, while its action group (`+0x298`) is 6;
22 is motion 207, a roll's, which ends getting up from Despair: the game plays
it from frame 60, the roll done.
The turn changes each time a gesture starts: the game stops one for only a frame
or two before the next, so two bows could otherwise be heard as one long one.
A disc or server from before gestures ignores those bits. The group matters to
the walk too: a gesture's action is a number a walk or a run also has (Wave is
2, a run), so before gestures were sent a wave would have gone out as a run.

**How a ghost makes it** (`blob/ghost-gesture.c`): the game's animator only
poses a unit, and all ghosts share three, so the blob samples the motion itself.
The hunter class's virtual at `+0x20` (EU 0x088D6108) finds a motion's record,
which the village always has in memory; the upper body's is the one 100 after.
Each gesturing ghost runs its motion from when it heard of it (one already at it
as it comes into sight goes on from the loop frame), two of the
motion's frames in one of the game's, back to the record's loop frame at the end,
or held there if it doesn't loop. It's blended in and out over 5 frames, and one
gesture goes straight over to the next (Despair, 623, to getting up, 624 then 207).

A ghost in its equipment takes the 21 joints as they are. A bare one is drawn
from its pose's shared vertex buffer, so a gesturing one is lent the buffer of a
walking or running pose nobody of its sex is in, up to four a sex, and keeps it
until its gesture ends or somebody walks or runs in that pose
(`rf_gesture_buffers`). With none left it stands. A PSP may still be drawing the
last frame from a buffer, so one rests a frame before it holds another pose. A
pose takes about 28,000 instructions.

| Gesture         | Motion        | Gesture  | Motion |
| --------------- | ------------- | -------- | ------ |
| Wave            | 620           | Praise   | 627    |
| Bow             | 621           | Taunt    | 628    |
| Cheer           | 622           | Dance    | 630    |
| Despair, and up | 623, 624, 207 | Shake Hd | 631    |
| Frustrtd        | 625           | Nod Head | 632    |
| Greet           | 640           | Call     | 633    |
| Shrug           | 634           |          |        |

Shrug is one of [ours](moving.md#new-gestures).

The sounds aren't played for other hunters' gestures. `hunt party gestures`
plays it with two games.

## Village hunters

`online.villageHunters` (`ghosts`; START → Whetstone → Village hunters, on the
Online tab, kept in the save) picks how the crowd is drawn on this screen:
nothing about it is sent. `normal` draws the copies as the game draws an opaque
hunter: no blending, the alpha 0xFF, and the game's own alpha test (0xC0 or
more), which leaves out a texture's clear texels, for the bare meshes too. A
ghost is lit by one light, which leaves a solid hunter plainly darker than the
local one, so the solid copies nearest the local hunter get the game's three. An
index then costs 3/8 more, counted in the frame's budget as each copy is drawn.
Up to 16 get them, fewer once more hunters are here than the budget has room for,
the 2 below included, but always the nearest 4 to 6 (each then costs a full
crowd, all in view, about two of its farthest). They're picked by distance from the local hunter, whether in view or not,
and a lit one stays lit until it's 2 places past the last, so turning the camera
doesn't change anyone's brightness. The nearest 12, not 16, get the whole mesh. The rest is
the same, so past the nearest 12 in their armor the others are still
bare, and a copy still walks through the hunter.

## Equipment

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
  (u16) and the decorations. The slots are legs, head, chest, arms and waist,
  whose kinds are 0 to 4 in that order; a weapon's is 5 for a Blademaster's
  and 6 for a Gunner's. A weapon that is
  present says the identity has come: every hunter has one. A piece or weapon under a
  [dyed](dyes.md) look has its dye in its first decoration's place.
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
  - from byte 40, a kind of the table's own (0 plate, 1 gauntlets, 2 waist,
    3 leggings, 4 helmet, then the weapons' 5 and 6), two words: how many pieces it has, and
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
