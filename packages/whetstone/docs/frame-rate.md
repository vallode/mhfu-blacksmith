# Frame rate

## 60 FPS

`camera.frames60` (off by default; "60 FPS" in the START menu's Graphics tab): a
frame is drawn between each two of the game's, so hunters, monsters and the
camera move 60 times a second. The game itself runs as it did, 30 times a
second: its timers, speeds, hitboxes and online play are untouched, which is
why this is safe where the usual 60 FPS cheats aren't (below). It's meant for
emulators only. A PSP draws most scenes with little time to spare and can't
draw them twice: there the game slows down, and an in-between frame can show
torn, partly the frame after (nothing waits for the GE, below). The option
doesn't turn itself down when a device can't keep up; the player turns it off.

In PPSSPP, frameskipping skips the frames in between: Frameskipping set to
anything but Off skips at least every other frame, so 60 is 30 again, and
Auto frameskip skips frames whenever the device falls behind, which drawing
twice as many can make it do in the busiest scenes (the village outside, not
the house). Leave both off. Skip buffer effects undoes the option as well: with it
PPSSPP draws every list straight to the window, whichever framebuffer it's for,
so the two frames land on top of each other. That's from PPSSPP's source
(1.20.3 and 2.0.1), not tried.

What it costs: the game's own frames reach the screen one vblank (16.7 ms)
later than they did, as the in-between frame takes the vblank they had. What
stays at 30: anything that isn't in a matrix, so the HUD, text, most particles
and effects drawn as flat quads, and scrolling textures.

### What the game does

Found in the EU EBOOT and in savestates' memory (EU addresses):

- A vblank handler (`0x08859188`) counts vblanks (`0x08A62C48`) and wakes the
  main thread at every second one, if the thread has reached its sleep: 30
  frames a second, and fewer when a frame takes longer.
- The graphics object (`*0x08A62C40`) holds two display list buffers of 256 KB
  (`+0x198`, `+0x40198`) and builds a frame in the one its `+4` names, as about
  twenty layers chained by jumps from a table of heads (`+8`, `0xA0` bytes a
  buffer). The last jump goes to a static list that ends the frame.
- The frame's start (`0x088590B0`, called only from the main loop) waits for
  the GE to finish the list it has, shows that list's framebuffer at the next
  vblank (`0x088592A8`), sleeps until woken, then swaps the buffers
  (`0x08859224`): it queues one of two small lists that clear a framebuffer
  and point the GE at it (`0x0899CD34`, `0x30` bytes each; they differ only in
  their first word, the framebuffer), waits for it, and queues the list built
  last frame. So a list is drawn a frame after it's built and seen a frame
  after that, and at the swap the last two lists are both whole in memory.
- Models are skinned by the GE. A list holds each model's bone matrices, and
  each prop's world matrix, with the camera already in them (the view matrix
  is the identity), before a call of the model's own list in VRAM. There are
  two framebuffers and a depth buffer in VRAM and the rest holds those model
  lists, so there's no room for a third framebuffer.

### What the option does

`blob/frames60.c`, on the frame start's swap and show calls
(`src/patches/frames60.ts` finds them on each disc):

- While the option is on, the game's routine that writes a world matrix
  (`0x0884CDE4`: the camera's view matrix, at `+0xBC0` of the object at
  `*0x089CBBE4`, times the matrix it's given) starts with a jump to the blob,
  which first writes a tag into the list: a no-op command holding the address
  of the matrix it was given. Every model drawn in 3D goes through that
  routine, from the EBOOT and from the overlays alike. A hunter, a monster or
  a villager is written from a matrix of its own, which stays where it is
  from frame to frame, so its tag says which one it is. Scenery is written
  from a matrix on the stack, and many pieces share a tag.
- At the swap, the list just built (L) is walked once, into a table of its
  tagged models and their draws: each call of a model's list with the bone
  matrices set before it. The table of the list before it (P) is kept from
  the frame before. A model of L is paired with the model of P that has its
  tag, wherever in its list P drew it. Where several have the tag, it's the
  one nearest, in place and in turn, to where L's model would have been in P
  had it stood still, which the two frames' view matrices give exactly. A turn
  is measured on the axes alone, whatever their scale. What the two draw only
  tells apart models at one place (scenery under one matrix), and one that
  draws something else is taken only within 100 units. The Felyne Kitchen's
  chicks are why: they share a tag, their world matrices are scaled about
  5,000 times and squash as they move, and each draws one of a few meshes in
  turn, so a chick that took up another's mesh was paired with that one, up
  to 600 units off, and drawn halfway there. A nearest that
  draws something else and isn't about as big, each axis at most twice as long
  or half, isn't the model: it waits for the rest to pair, then takes one that
  fits within 100 units of what's left, or is new. A Gunlance's Wyvern's Fire
  is why (2026-12-29): its flames are of two meshes under one tag and at one
  place, one scaled about 2,000 times and the other 20,000, so a new flame of
  the first was drawn halfway to one of the second, six times its size, and
  the screen went white for a frame. With both view matrices known,
  models whose tag several share pair in two rounds: first those within 2
  units of where they'd have been (a little more far from the camera, as a
  matrix's words are rounded), which is scenery that stood still, then the
  rest. One of the rest that draws what a piece that stood still draws is new,
  and gets no partner. The Volcano's lava is why (2026-12-23): as the camera
  turned, a piece coming into view took a piece going out of it, or the
  partner of a piece later in the list, and was drawn halfway there for a
  frame, floating over the floor. What moves under a shared tag, as the chicks
  do, still pairs with the nearest, however far. The pair's world matrix and
  each draw's bone matrices are written halfway.
- The list's projection matrix goes halfway as well. The camera zooms by it
  when the hunter talks to someone (its scale doubles over 15 frames, as the
  camera moves in), and a zoom left at the later frame's while the camera was
  half a step behind made that move jerk.
- A model with no partner (it's new, or came into view) is given one: where it
  would have been had it stood still. So it moves with the camera like
  everything else, rather than staying where the later frame has it while the
  rest of the picture is half a camera step behind. That needs both frames'
  view matrices. A frame's is read when its first world matrix is written, so
  a list built while the option stood aside or was off has none, and neither does
  one whose models were written under two different view matrices (a second
  camera): beside such a list a model with no partner is left where the later
  frame has it, and models that share a tag pair by where they are now.
- Draws under no tag (a handful in a frame, none in the quests looked at) are
  paired in turn, by the call and its matrix commands, looking up to 64 draws
  ahead in P.
- A draw with no matrix set before it has nothing to go halfway, and isn't
  kept: scenery's further calls under one world matrix, and every quad of the
  HUD and its text. Only a model's first draw is kept either way, as it tells
  what the model is. They used to be kept and counted, and a screen with a
  lot of text went over: a player's game (FUComplete, 2026-12-21) had 1,111
  draws a frame, 749 of them with no matrix and 393 of those quads, so frames
  on either side of 1,024 came and went and it showed 41 to 56 frames a
  second. The smithy's list reached 1,013.
- A list with more than is kept (1,024 draws, 1,536 matrices, 384 tagged
  models) has nothing blended. The busiest seen: 703 matrices in a fight with
  Akantor, 176 models on the Pokke Farm (2026-12-23), where the limits were
  1,024 and 192. The tables are 74 KB of the blob. A tag is one more word for each
  world matrix, about a hundred in a list of 256 KB, of which the fullest
  list in 17 savestates (the smithy) used 77 KB.
- Models between the no-ops `RF_FRAME_STILL` and `RF_FRAME_MOVING`
  (`blob/rf.h`) go halfway by their world matrix alone, and their bones aren't
  kept: [shadows](monster-shadows.md), which copy a monster's or hunter's up to three
  times.
- A list that sets a framebuffer itself (`0x9C`) gets no in-between frame, since it
  can't be drawn into another. None of those 17 savestates' lists has one:
  the framebuffer is only ever set by the clear lists.
- A matrix whose axes turned more than 45 degrees, or that moved more than
  half its distance from the camera plus 300 units, isn't blended: a model put
  somewhere else, or a part that turns too fast.
- A cut has nothing blended. It's told by the two frames' view matrices: the
  camera turned more than 45 degrees, or a point 500 units ahead of it moved
  too far by the rule above. How far the camera itself went doesn't tell: it
  sits 490 units behind the hunter (735 at the farthest) and swings round them,
  so L turning it behind the hunter takes it over 300 in a frame. Without both,
  it's a frame with more than a quarter of its matrices like the above. That was
  the whole rule until 2026-12-27, and Furious Rajang's spin (action 3/36) broke
  it: nearly all of his 236 bones turn 50 to 80 degrees a frame, half of the
  frame's matrices, so the whole picture was at 30 for about a second. A hunter
  thrown about did it too, for a frame or two, as the silhouette has their bones
  in the list twice. A cut to a shot from nearly the same camera would be
  missed, but none was seen: in about 29,500 frames of six quests, from the
  village through loading, arrivals and the monster's entrance, the camera cut
  88 times, and the five only the old rule took for cuts were each one
  body's fast move. The Chef cook-off's shots are that near each other (13 to
  25 degrees), so it says when it cuts (`rf_frames60_cut`), and the first list
  with its new view has nothing blended. So does its end, which puts everyone
  back at once, and photo mode's camera going back to where it was.
- A body with more than a quarter of its bones like that keeps the later
  frame's pose whole, as some of its bones halfway beside the rest would pull its
  skin apart. It still moves halfway by its world matrix. A body is every model
  with the same world matrix, word for word: a hunter is seven, and a wound
  draws its monster's mesh again, which only shows in the very same pose. In
  seven savestates no two bodies had the same one. The tag won't do: a wound has
  its own, and models written from the stack share one.
- With nothing halfway (a cut, a list past what's kept, or a screen where
  nothing moved) the frame added is L itself, drawn twice. It shows nothing
  new, but PPSSPP counts a frame when something was drawn into the framebuffer
  it shows, so without it the counter fell to 30 wherever the picture stood
  still: under the pact's cards at the Base Camp, and on the title's menus.
- L is then queued, with its halfway matrices, to be drawn into the
  framebuffer that isn't on screen, that framebuffer is shown at the next
  vblank, and L's matrices are put back. The game goes on to draw L as it
  always has, and its show waits for the vblank after. Both clear lists are
  given the same first word each frame, so the blob picks the framebuffer:
  with an in-between frame, L goes into the one on screen, which the
  in-between frame replaces at the next vblank; without one (it was too
  late), L goes into the other and is shown from there, turn about
  as the game has it, so a frame is never drawn where it can be seen and
  reaches the screen at the same vblank either way.
- Nothing waits for the GE. An emulator has drawn a list by the time the call
  that queues it returns, and only reports the GE busy for as long as a PSP's
  would be (PPSSPP: `GPUCommon::ProcessDLQueue`), about 6.5 ms for one of
  these frames. Waiting for the in-between list before showing it and putting
  the matrices back, as a PSP would need, spent that time out of every frame
  for nothing. For the same reason the swap's own wait for its clear list
  (`jal sceGeListSync`, `0x0885926C`) is written out while the option is on,
  and back when it's off: with a list queued ahead of it, that wait is for the
  in-between frame too. A PSP would still be drawing the list as its matrices
  are put back, and would show a frame partly L's own.
- The in-between frame has to be queued before the vblank it's for. One that
  isn't (a vblank has passed since the main thread was woken) isn't shown,
  as it would show after the frame it comes before; the next frame has one
  again. Nothing else is timed: a device too slow for both frames runs the
  game slower rather than dropping to 30. An earlier version timed each
  frame and went without in-between frames for up to 64 frames after one
  that came close to its two vblanks; that's left to the player, who can
  switch the option off.
- While a system dialog is open (the connect's, a message's, the keyboard's:
  `sceUtility*GetStatus` above 0), the option stands aside. The system draws
  it into the framebuffer the game is drawing in when the game updates it,
  so an in-between frame wouldn't have it, and the dialog flashed.
- While a movie plays (the title's, when it's left alone) the option stands
  aside, with the clear lists as the disc has them. The movie puts its own
  pictures on screen, and the game skips its show (a flag at the graphics
  object's `+0x801A0`), so a swap with no show since the last one is a movie's.
- While photo mode draws a look over the frame, the option stands aside: a
  tone is the framebuffer drawn over itself, and has its address in the list,
  which can't then be drawn into two.
- Each in-between frame leaves the game's buffers and the framebuffers one
  step further out: the game would draw buffer 0's list into framebuffer 0,
  which may now be the one on screen. So when the option stands aside (off, or
  for photo mode) the clear lists get their two framebuffers back in whichever
  order keeps the game drawing into the one that isn't on screen. If that's
  the other order from the disc's, the show is still made from the blob, with
  the other framebuffer, and photo mode's look reads that one
  (`rf_frames60_flip`).
- The blob is read again at each save's load and starts empty, while the
  game's code and clear lists are as the last one left them. So what the
  game had there comes from the disc (the writer's first two instructions,
  the swap's wait, the clear lists' framebuffers; `frames60.ts` passes them),
  not from memory, and the framebuffer in use is read back from the clear
  lists. The code is only written over those words or the blob's own.
- Whetstone's own models are tagged where they're written, with
  `RF_FRAME_TAG` in front of their world matrix (`blob/rf.h`): the village's
  ghosts each by their peer (without it they'd be one model drawn many
  times), the area exits' glow, and each wound's three matrices.
- If the GE doesn't take the in-between list, nothing is shown for it.
- On the title and Load Game no save has loaded, so the setting is the one of
  the character last saved, read from the save file in memory
  (`blob/save-file.h`, [Last played](boot.md#last-played)). The boot's
  autoload reads it before Press START. Until 2026-12-23 those screens ran at
  30 whatever the save said, unless a character had been loaded before.
- The setting is kept in the save and switched in game. Off, the game's code
  is its own again, and its frame start too once the clear lists are in the
  disc's order.

The swap is also called once from the graphics setup, before Whetstone's code
is loaded, so the call that's taken is the frame start's own, told apart by
the cache flush before it.

Seen on EU in PPSSPP (headless, 2026-12-18). Pokke Village at real speed:
every vblank shows a different picture, in even steps, where the game alone
shows each picture for two. Counted with the hunter running a loop around
Pokke Village for 20 seconds, and with the option's code put into the
`eu-quest-monster` and `eu-quest-smalls` savestates, 40 seconds of each
running, turning the camera and swinging the weapon:

|                                                | Village   | Monster   | Small monsters |
| ---------------------------------------------- | --------- | --------- | -------------- |
| Tagged models a frame                          | 51        | 34        | 83             |
| Of them with no partner                        | 0.2       | 0.5       | 0.8            |
| Draws under no tag                             | 1.1       | 0         | 0              |
| Draws of a paired model not found              | 0         | 0         | 0              |
| Matrices not blended (turned or moved too far) | 0.1       | 5.4       | 4.1            |
| Walk and blend, emulated ms (most)             | 2.4 (3.3) | 2.6 (3.1) | 2.4 (4.8)      |

The matrices not blended in quests are scaled-up bones that turn about 60
degrees every frame, which look like effects spun at random.

Those times are from before the walk and the blend were made cheaper
(2026-12-19): in the tests' MIPS interpreter, a frame as busy as Pokke
Village's (`test/frames60.test.ts`, which fails over 600,000) went from
845,000 instructions to 561,000, about 1.7 ms of a PSP's 333 MHz. A matrix
is told unmoved from its place back, its rows are checked and blended one at
a time and given up at the first that fails, the twelve words of a matrix in
the list are checked at once, and a model sharing a tag that's no nearer than
the nearest yet isn't measured further. Not timed in PPSSPP since.

An earlier version had no tags and paired draws by what they called, in list
order, in a table of 640 draws. Pokke Village has more draws than that, and
what was past the table was drawn where the later frame had it while the
rest was half a camera step behind: villagers shook in place whenever the
camera moved. Scenery coming into view shifted the order and did the same to
whatever shared its model.

### What a frame costs

PPSSPP makes the game wait as long as a PSP's GE would take, by its own guess:
20 cycles a vertex, 10 more lit and 7 more a light, 2 a command
(`GPUCommon::EstimatePerVertexCost`), whatever the device could do. Since 2.0
a list queued while an earlier one is still being paid for is charged after
it, so with 60 FPS on every list costs twice. The cycles are the CPU's, and
the game never sets the clock, so it ran at the 222 MHz a PSP starts at: 7.4
million cycles a frame, for the CPU's work beside the GE's. Past that the game
itself slows down, on any device.

So while the option is on the clock is 333 MHz, a PSP's most, which gives half
as much again of both. The game doesn't import the call, so it's added to its
imports (`src/patches/power-clock.ts`). Off, the clock is the game's, so a PSP
keeps its battery life. A CPU clock set in PPSSPP's own settings goes before
either.

Measured on 2026-12-24 with `scripts/hunt/profile.ts`
([Where the time goes](hunting-bugs.md#where-the-time-goes)), EU, PPSSPP 2.0
headless, 60 FPS on. "Idle" is the time nothing needed, less the wait for the
GE, which a profile since [Less CPU use](#less-cpu-use) counts as idle:

| Scene                               | Game frames a second | Idle      |
| ----------------------------------- | -------------------- | --------- |
| Village, running                    | 30 → 30              | 44% → 64% |
| Village, 24 ghosts                  | 20 → 30              | 23% → 44% |
| Village, 63 ghosts (59 in view)     | 16 → 30              | 21% → 28% |
| Fight, sixteen damage numbers up    | 30 → 30              | 40% → 61% |
| Fight, 60 FPS off, the same numbers | 30 → 30              | 68% → 75% |

- **The Guild perks** took 11% of a fight's time at 222 MHz, now 2 to 3%. Each frame
  asks hundreds of times whether a perk is owned, and compared the names of
  all 298 to find a track's; both are now looked up in a table made once
  (`owned_at` and `track_of`, `blob/perks.c`). At 333 MHz they were still 11%
  of what a fight keeps the CPU busy with (2026-12-27, 59 large monsters), as
  each question went through the whole chart: about 2,000 looks a frame. Now a
  track's perks are linked (`track_first`, `track_next`), and one asked for by
  name keeps its place (`OWNED`).
- **Village ghosts** have a smaller budget with 60 FPS on
  ([Village ghosts](village-ghosts.md)).
- **Damage numbers** aren't what's slow in the PSP PPSSPP makes: sixteen at
  once are 210 of a frame's 10,700 draws, under 2% of what the GE's charged,
  and about 3% of the CPU, and add no draw batches for the device. They come
  up where a frame is nearly full already.
- **This option's own code** is the most of Whetstone's left: 5 to 7% of the
  time at 333 MHz.

### Other ways to 60 looked at

- Running the game's own draw pass twice. The engine does keep drawing apart
  from updating: one routine (`0x0884BB58`, called once a frame from
  `0x0888FDB0`) walks twenty layers of nodes and calls each one's draw. But
  the frame in between needs the state halfway between two updates, and that
  state is each object's own, in thousands of fields. The matrices the draw
  pass writes are the only place it all comes together, which is where this
  option takes it from.
- Taking the matrices where they're written rather than from the finished
  list. Bones are written by one routine (`0x0886477C`) and world matrices by
  another, so both could be recorded as they go. That's what the tag is; the
  list is still walked, since it's the list that has to be redrawn.
- Running the game at 60 updates a second: the cheat, below.

### Why not the 60 FPS cheat

The cheat that goes around for this game has the vblank handler wake the main
thread at every vblank (`slti v1, a0, 2` at `0x088591A4`) and then halves the
engine's time step wherever it's found, about 45 places (constants of 2.0
made 1.0, such as the hunter's animation speed at `0x088D5DDC`). Everything
the game counts in frames rather than in that time step then runs twice as
fast: monsters leave an area in half the time, some hitboxes are out for half
as long, and each of the 298 overlays has counters of its own. Fixing that
means finding every per-frame counter in the game, and a disc that plays at a
different speed can't play online with one that doesn't. Drawing frames in
between changes nothing the game computes.

## Less CPU use

On every disc, not a setting: two places where the game kept the CPU busy for
nothing, which an emulator pays for in battery (`src/patches/spare-cpu.ts`, EU
addresses).

- The wait for the GE at the frame's start (`0x088597BC`) was a loop on the
  byte the list's finish callback sets (`0x08A62C45`), with nothing in it. An
  emulator runs every turn of a loop, and skips the time of a thread that
  sleeps. Now it calls `sceGeDrawSync(0)`, then looks at the byte every 100
  microseconds. The sync alone isn't enough: with two lists queued, as 60 FPS
  has it, it returned before the callback had run.
- The search for a quest's ID (`0x0884FDC4`), which gives the place of its
  cleared bit, went through the list from its start (504 IDs on EU, at
  `0x0899C0A8`), many times a frame in town. The IDs are in order, so it's a
  binary search now; the patch checks the order on the disc, and gives the same
  answer for every ID, `0xFFFF` for one that isn't there. Its last two words
  are in the room the wait's code leaves.
