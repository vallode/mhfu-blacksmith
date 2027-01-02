# Camera

`camera.aspect`, `camera.fov`, `camera.distance`, `camera.tilt`,
`camera.startTilt`, `camera.throughWalls`, `camera.wallTransparency` and
`camera.target` (Modifications → Camera in randomfu's web app), and the Screen
ratio, Field of view, Camera distance, Camera tilt, Starting tilt, Through
walls, Wall transparency and Target camera settings in Whetstone's START menu
entry ([The START menu entry](start-menu.md#the-start-menu-entry)). The option
picks what a disc starts with; the menu changes it in game, and the save keeps
it. Like the HUD options, the code goes on every disc. Played on EU at `wider`
and `farther` (PPSSPP, 2026-11-21): wider and further back in the village and
in quests, through area changes and a save reload, with no popping at the
screen's edges, and both settings changed from the START menu. Smooth tilt was
played on EU (PPSSPP, 2026-11-21), with `wider` and `farther`: smooth while
held, as the game's left and right turns are.

What the game does:

- Its renderer (EU `*0x089CBBE4`) holds the near and far planes
  (30, 65000), the aspect ratio and the vertical field of view in radians
  (+0xC, 50°: 79° across). The camera eases +0xC towards a target, and
  the projection update (EU 0x08815348, JP 0x08816108) rebuilds the
  projection (+0xC00) and its inverse (+0xD00, which the frustum comes
  from) only when +0xC differs from +0x10, the angle it was last built
  with.
- The camera follows the hunter with presets from a block the renderer
  points to (+0x1BC). Each stage file (`stage/*.pac`, 239 on both discs)
  brings one, in pac entry 4 at +0x50; stages whose data says so use the
  EBOOT's own (EU 0x08933AE0). A block is the field of view, seven zeros,
  then five presets of `{?, eye height, distance, 0, look height, 0, ?, 0}`.
  On EU and JP, 219 stage files' blocks are 50° and 20 are 50° or 51° to a
  few bits (st012's is 0x3F63DEC4); 23 have no entry 4.
  The usual quest camera is eye 270, distance 490, looking at 170 (above
  the ground under the hunter). The camera reads the block's field of view
  once, when it's set up, and the presets as it follows, so writing them
  moves the camera at once; an area change loads the block again.
- The presets are the steps D-pad up and down tilt the camera through
  (seen live on EU). The renderer keeps the step at +0x14 as a level: 0 is
  the highest (preset 4: eye 400, distance 220, look 195, 45° down), then
  presets 0 (36°, only 160 back), 1 (the usual, 11.5°), 2 (a little
  upwards) and 3 (eye 60, look 210: 18° up). Down moves a level higher, up
  a level lower, one a press, however long it's held; a level written to
  +0x14 sticks, and the camera eases towards its preset. The game sometimes
  uses a camera that isn't in the block (EU 0x08933BE0: eye 280, distance
  500, look 170), seen for a few seconds walking towards a monster; what
  picks it isn't known, and Whetstone leaves it alone. 258 stage blocks were
  read: 201 have the EBOOT's presets with preset 2's first word -501.3, 50
  the EBOOT's with preset 4 200 back, and preset 1 is 270, 490, 170 in all
  but st227.
- Setting the camera up (EU 0x08812A08, JP 0x088137C8, called from two
  places in the EBOOT) puts the level back on 3, preset 2, with
  `addiu v1, zero, 3; sb v1, 0x14(s0)` (EU 0x08812AFC, JP and FUC
  0x088138BC); vanilla EU savestates in the Hall, the Kitchen and a quest
  all had level 3. FUComplete's vertical camera setting writes
  CONFIG.BIN's +0x16 into that immediate as it boots (`VertCamSet` in
  `modloader/preloader_exec.asm`).

How Whetstone does it (`src/patches/camera.ts`, `blob/camera.c`):

- **Field of view:** the projection update's first eleven words record the
  angle in +0x10 as the game has it (so it still rebuilds only on a
  change), multiply it by a float kept in the function's last word and the
  aspect by one kept in the word before, and tail-call the perspective
  builder. Every view the game builds that way widens the same. The disc
  sets the floats for its options, so they work without the blob too; the
  blob sets them to the save's choices and zeroes +0x10 to have the
  projection rebuilt. The code never changes at run time.
- **The Hunter's House** (stage 0x42) keeps the game's field of view. It's
  built like a stage set, in the village's own map pack (`st066.pac` is
  `st139.pac`, byte for byte): its walls stop where the game's camera
  doesn't look, with the village's sky behind them, which a wider view
  showed past the wall by the bed (FUC, Wider, 2026-12-01). Once a frame,
  on the pad hook, the blob reads the stage of the hunter the camera
  follows (the renderer's +0xA84, its u16 +0x29A; the same on EU, US and
  JP, seen in EU and JP savestates in the Gathering Hall, the Felyne
  Kitchen, the farm and the village). In the House it sets the angle's
  float to the game's own field of view (still grown for a narrower screen
  ratio), and to the save's choice outside, zeroing +0x10 on each change
  to have the projection rebuilt. A field of view chosen in the House
  shows on the way out. The Felyne Kitchen (0x0D) and the Gathering Hall
  (0x55) have their own map packs and keep the wider view. A disc without
  the code loader keeps its field of view in the House too.
- **Screen ratio:** the PSP's frame stays 480 × 272, so another ratio is a
  frame to be stretched to a screen of that shape (an emulator's display
  setting). The aspect factor is the ratio over 480/272, so the scene comes
  out in proportion once stretched. On a narrower screen the angle's factor
  also grows it to the one that sees as far across as the field of view does
  on 16:9, exactly at the usual 50°: 54.4° high at 16:10, 57.5° at 3:2,
  63.4° at 4:3. On a wider screen the height stays, and 86° is seen across
  at 18:9, 90.6° at 19.5:9, 92° at 20:9, 96° at 21:9 (43:18, as 3440 × 1440),
  118° at 32:9. The save keeps a ratio's place in `SCREEN_RATIOS`, so new
  ones go at the end; the START menu lists them narrow to wide. The frustum comes from the
  projection's inverse, so culling follows.
- **The HUD's shape** (`src/patches/ratio.ts`, `blob/ratio.c`): what's drawn
  flat is "through" vertices in screen pixels, in blocks of GE commands that
  one routine, `link(lists, commands, words, layer)` (EU 0x088596C8),
  chains into the frame's display list: the HUD, the menus, text, in the
  EBOOT and the overlays. Its first two words jump to
  the blob, which squashes each block's vertices and scissor towards the
  screen's middle by the aspect factor (down on a narrower screen, across on
  a wider one), so the stretch restores them: the HUD sits in from the
  stretched edges by half the difference (5% at 16:10). A block whose
  vertices span the whole screen (backgrounds, fades) still stretches, as
  does one that sets another frame buffer, and only vertices in the frame's
  own list buffer are written. What the game draws over the world goes
  through its projection (EU 0x08814674), whose end the blob also takes,
  moving the point out by as much, and three of the game's checks that a
  point is on screen get wider bounds to match. The sound's panning, which
  projects too (EU 0x08884F6C), gets the point as it is. The target
  camera's mark is squashed about its own point, damage numbers are printed
  moved out to where the squash brings them back, and attack hitboxes are
  in the scene itself. It's blob code, so the title screens,
  drawn before a save loads, stretch.
- **HUD at the edges** (`camera.hudEdges`, on by default; "HUD at edges" in
  the START menu): on a narrower screen, the quest HUD sits at its top and
  bottom instead of in a 16:9 area in the middle. The HUD's update draws it a
  routine at a time, and the blob takes some of those calls: the hunter's
  panel (EU 0x0883F84C) and the minimap (0x0883FBB4, 0x0883FD18) go to the
  top, the item bar (0x0883FD20) to the bottom. What the panel's routine
  draws elsewhere is taken too and stays in the middle: the names over the
  world (0x0883FA80), a bowgun's scope (0x0883FA44) and the shots drawn in
  it (0x0883FABC, 0x08841190), as does the Hunter's Pact's window. While a call
  runs, flat draws are squashed towards its edge. Text is only queued then
  (the printer's strings and button icons, a list a layer) and drawn at the
  end of the frame, so what the call queued is moved to land by the edge too.
  Menus, messages and the village's prompts stay in the middle. Wider screens
  keep the HUD within 16:9 unless [HUD width](#hud-width) moves it out.

## HUD width

`camera.hudWidth` (0 to 100 in steps of 10, 0 by default), and the HUD width
row in Whetstone's START menu entry, under Screen ratio: on a screen wider
than 16:9, how far out the quest HUD sits. At 0 (16:9 in the menu) it stays
within 16:9's sides, as before; at 100 (FULL) it reaches the screen's. The
hunter's panel goes towards the left, the minimap and the item bar towards
the right; menus, messages, the names over the world, a bowgun's scope and
the Hunter's Pact's window stay in the middle. On 16:9 and narrower screens
it changes nothing.

Menus go out the same way, a window at a time: the START menu, Whetstone's
settings, shops, the smithy and the weapon tree, in the HUD's menu layers (10
to 14). Each window goes towards the side its middle is on; one whose middle
is within 24 pixels of the screen's (a dialogue across the bottom, the memory
stick's messages) stays in the middle. A window beside another, no
more than 24 pixels from its side, with its top within the other's height (it
may run on below, as Change Equipment's six rows do),, is taken as its
submenu and goes with it. The game draws a submenu before the window it's
from: logged on EU, the Item Box's Arrange Items draws its Item and Equipment
window (x 176 to 264, y 72 to 120), the controls' panel, then the menu (x 16
to 176, y 24 to 136). So a window takes the submenus drawn before it as it
grows, and moves them with it. Layer 9, which holds the names over the
world in town, stays as it was.

Two windows beside each other that reach within 24 pixels of both sides are
one screen, not a menu and its submenu: the smithy's weapon screens stay in
the middle, with their title and help bar. Their preview's model is placed by
the game's camera, so it can't go out with its frame.

Pressing the confirm button on the row, whose icon it shows, opens a panel over the
menu instead of stepping the value: the screen dims, 16:9's sides show as grey
lines, the HUD's sides as amber ones, with a box where each of the panel, the
minimap and the item bar will sit (at the HUD size and minimap size chosen).
D-pad left and right move the sides a step, the confirm button or START keeps
them, the back button puts them back as they were. A single player's quest
pauses under the START menu and doesn't draw its HUD, so the boxes stand in
for it. The save keeps the step (`hud_width`, + 1).

How (`blob/ratio.c`): the same calls HUD at the edges (above)
takes. While one runs, its flat draws are squashed across towards a point
between the screen's middle and its side instead of the middle: 24 pixels out
a step, so at 100 the point is the side itself and what the game drew at 0
lands at the screen's edge. What the call queued as text is moved by that
point's offset times (the aspect factor − 1), so the squash towards the middle
at the end of the frame lands it with the rest of the part. The panel draws its
lines and boxes inside `rf_ratio_hold`, in the frame's own pixels.

The menus (`blob/ratio.c`'s `menu_side`), from what the game was seen
drawing on EU (a log of the linking routine's calls with the START menu open):
a window comes as pieces, its corners, edges and fill each a block of its own
in layer 10, and the text is a block a glyph, drawn after every window at the
end of the frame. So pieces that touch, one after another in one layer, are
one window, which goes to the side its middle is on; a piece is placed as it
comes, and if the window's middle crosses into the middle band once more of it
is in, its pieces so far are moved back (they're still in the frame's list,
which the GE runs after the swap). A block inside a window drawn before goes
with that window. A glyph is matched to the string it belongs to in the
printer's queue, which still holds the frame's strings, and goes with the
window round that string, or by the string's own middle. Strings and icons
queued during a pinned call, or between `rf_ratio_hold` or `rf_ratio_about`
and `rf_ratio_done`, are noted where they were placed and drawn as they are,
and the windows our features keep in the middle (`rf_ratio_middle`) aren't
moved. Two windows that touch side by side look like one centred window, so
the weapon tree, whose information panel and list touch, says which side each
goes to with `rf_ratio_side`, as Whetstone's settings window does (its help
sits beside its list as a submenu would).

Seen on EU (PPSSPP headless, 32:9): the village START menu at the right and
its help bar at the left (with HUD width at 16:9 only, since the bar moved
there), Whetstone's settings list at the right and its help at the left, the memory stick's message in the middle, and the HUD width panel at
FULL and 50%. Not seen: shops, dialogues, the smithy, the weapon tree, a
quest's HUD.

- **Distance:** once a frame, on the pad hook (the village too), the blob
  checks the block the camera uses. A block it hasn't scaled, or one the
  game loaded again, is copied, then written back with each preset's
  distance, and its eye's height above the look height, scaled, so the
  camera moves back down the same line. A changed setting scales again from
  the copy, and words the game writes over the block replace the copy's.
  The blob marks a block it scaled, in the last of the zeros after its
  field of view, with the choice: it loads again after every save load,
  knowing nothing, and works the game's values back out from the mark
  rather than scaling twice. It writes nothing unless the block has a
  block's shape: an angle between 0.3 and 1.6 radians, the zeros, and
  distances between 0 and 5000.
- **Tilt:** smooth tilt writes every preset as one camera: preset 1's
  distance from what it looks at (times the distance's scale, so the two
  are one transform of the same copy) and look height, at a pitch the save
  keeps (`camera_pitch`, the sine × 32000). It puts the game's level back on
  the middle one each frame, so every step looks the same and the game's
  own step is the input. A step of one level, in the frame of a press of up
  or down or the frame after (the game steps after the pad hook), tilts the
  camera that way: for a frame if the button is already up, and on while
  it's held and the pad object's input lock (+0x17, shops and dialogues)
  stays off. A level the game moves by more, or while the button was held
  all along (an area loading), only goes back to the middle. The game
  doesn't step while a menu has the D-pad. It turns at 30, 50 or 80° a
  second, timed by `sceKernelGetSystemTimeLow` (a gap over 0.1 s counts as
  1/30 s), between 55° down and 20° up, with the eye kept 40 above the
  ground under the hunter, and starts at the angle of the step the game was
  on. A tilted block's mark has a second bit, and preset 1's eye height and
  distance as the game had them go in two more of the zeros after the field
  of view (words 5 and 6). The save keeps a copy of the block's presets as
  the game had them, and the block's address (`camera_block`,
  `camera_presets`): a blob loaded again takes that copy when it's the
  block's and preset 1 agrees with what the block kept, else preset 1 from
  the block and the others from the EBOOT's own presets (`game_presets` in
  `blob/camera.c`), exact again once the game loads the block again; the
  pitch comes from the save or, if it has none, from the block. The level
  at +0x14 (`rf_camera_level`) was seen in EU's RAM; the code that steps it
  and picks the preset from it, in the EBOOT and game_task, is the same on
  the US and JP discs, struct offsets and all, so tilt is on every disc.
- **Starting tilt** (`camera.startTilt`, `level` by default; "Starting tilt"
  in the START menu): the step the camera starts on, as FUComplete's
  setting picks it: `overhead`, `high`, `raised`, `level` (the game's own)
  or `low`, the levels 0 to 4. The blob writes the step into the setup's
  immediate (found by its code and the three words after it, the immediate
  masked) when it loads and when the setting changes, then flushes the data
  cache and invalidates the instruction cache. It writes only once a step is
  chosen, in game (`camera_start`, + 1) or for the disc, and only over a
  word of that shape, so a FUC disc keeps the step its CONFIG.BIN gave until
  one is chosen. Choosing one in game also moves the camera there: the
  game's level with its steps, or smooth tilt's angle (that step's pitch,
  kept in the save) with smooth tilt, where the level stays on the middle.
  Only quests use the steps: in town the camera stays on preset 2
  whatever the level (seen on EU, the level 0 and the camera walking with
  its usual offset). Seen on EU (PPSSPP headless, 2026-12-16): a disc made
  with `overhead` enters Pokke with level 0 and the word written, one with
  `level` has level 3 and the game's word, and departing on a quest with
  the word written starts at camp on the overhead step.

## Through walls

`camera.throughWalls` (off by default; "Through walls" in the START menu's
Camera tab): the camera stays as far back as it would in the open and goes
through walls, rock, hills and cave ceilings, rather than moving in close to
the hunter in front of them or rising over them. What's then between the
camera and the hunter is drawn see-through ("See-through walls" below).

What the game does (EU addresses; US 0x100 later in game_sub, JP and FUC
at 0x09C35A98 and 0x09C31A98; the EBOOT's ground is found by its code):

- The follow camera (EU 0x08886E50, the renderer's +0x150 being its state:
  eye +0, where it looks +0x10, where the eye wants to be +0x40, the hunter's
  point +0x50, its yaw +0x80) runs every frame in town and in quests. It
  keeps the eye out of the stage with two tests in game_sub, which is in
  memory from boot (no other overlay is loaded at its addresses):
  - A sweep of a sphere along a line, EU 0x09C3AAA8, `sweep(stage, from, to,
out, flags)` with the radius in `$f12` (28 or 33) and flags 0x8009 or 4.
    It returns whether it hit, and where in `out`, which the camera copies
    into its eye or look point. The follow camera calls it 7 times a frame at
    most: from the hunter's chest to the look point, from the eye to where it
    wants to be (a hit there also turns the yaw 0x400 away from the wall),
    and from the hunter to the eye. Two other camera modes (EU 0x088883C0,
    0x0888CC10 and 0x0888EAF8) call it 4 more times.
  - A push out of the stage, EU 0x09C36AA8, `push(stage, depth, eye,
look)`, which runs game_sub's 0x09C3A820 with flags 0x8001 and moves
    the eye out of anything it's in, writing how far to `depth` (+0x74), or
    0 when nothing is in the way. The follow camera calls it twice, after
    pushing the eye out of large monsters (EU 0x09C36C30, which this leaves
    alone).
  - Only the camera calls either: 11 and 2 `jal`s in the EBOOT, none in any
    of the 298 overlays and no pointer to either, on the EU, US, JP and FUC
    discs (`test/camera.test.ts`).
- It also lifts the eye above the ground under it, hills and cliff tops
  included: `ground(camera, eye, hunter)` (EU 0x0888E5B8) asks game_sub's
  ground query (EU 0x09C3DA00, which much else uses) at the eye, from 150
  higher where the hunter stands above the ground there, and the camera
  keeps the eye (and where it wants to be) at least the preset's +0x18 above
  that. Only the camera calls it: 3 `jal`s in the EBOOT (two in the follow
  camera, one in EU 0x088883C0), none in any overlay.

How Whetstone does it: both tests are found in game_sub by their code (the
sweep by its first 22 words, its one call masked; the push by its first
14), and the ground in the EBOOT by its 31 words, its global and calls
masked; each is taken only when it starts with the three words the blob
expects. With the setting on, the blob writes each one's first words as a
return that found nothing: `jr ra; move v0, zero` for the sweep, `jr ra; sw
zero, 0(a1)` for the push (what its own no-hit path writes), and `lui at,
0xce6e; jr ra; mtc1 at, f0` for the ground, about -1e9, below any stage;
then it flushes the data cache and invalidates the instruction cache. Turned off, the game's words go
back. It looks once a frame on the pad hook, so game_sub loaded again would
be written again, and writes only over the words it expects
(`camera_through` in the save, + 1, or the disc's choice).

Seen on EU (PPSSPP headless, 2026-12-17, the `eu-quest-gather` savestate:
the hunter at a mining vein in a cave, the camera turned 180° with D-pad
left so it backs into the rock): with the game's tests the camera ends on
the hunter's back, its eye about 25 from the hunter's point; with the sweep
alone written over, the push keeps it 104 away, inside the cave; with both,
the eye is where it wants to be, 490 back, outside the cave, and the screen
shows the rock's far side. Turned part way (0.5 s of D-pad left), where the
eye passes over rising rock, the ground lifted it from 740 to 775; with the
ground written over too it stays at 740. A disc made with
`camera.throughWalls` on (EU, `boot.skip: village`) has the tests written in
Pokke.

### See-through walls

`camera.wallTransparency` (0 to 100 in steps of 10, 70 by default; "Wall
transparency" under Through walls in the Camera tab) is how see-through they
are. It does nothing with Through walls off. At 0% nothing is drawn again: the
wall is solid and hides the hunter. At 100% the wall isn't blended over them at
all, but it still shows where nothing is behind it. The save keeps the step
(`wall_transparency`, + 1). Until 2026-12-24 the walls were always 69%
transparent.

`blob/see-through.c`, with the setting on. The game draws nothing
see-through by itself, so the stage is drawn again:

- The frame's list is twenty layers, each with a head (`BASE`, `JUMP`) in the
  graphics object. Layer 3 is the stage: the sky first, drawn without a depth
  test, then its meshes, each a call of a list in video memory, under one
  world matrix. Monsters and hunters are in layer 5.
- At the frame start's swap, when the list is finished, the stage's commands
  are copied twice past the list's end (`+0x80198` of the graphics object),
  and the heads of layers 4 and 8 sent there on the way. A split depth is
  taken 45 units in front of the camera's hunter point.
- Before layer 4, a clear of the depth buffer alone, then the stage with the
  minimum depth at the split (`0xD6`): what's behind a wall is now drawn, and
  where nothing is behind it, the wall's colour stays. The sky is left out,
  as it would cover the wall.
- After the scene's last layer, the stage with the maximum depth at the split
  (`0xD7`), blended with no depth written: the wall, faintly,
  over the hunter and monsters. Where it lies over itself it looks as it did.
- It's done only when something is in the way. The sweep is written as a jump
  to the blob, which runs the game's sweep, keeps its answer for the line
  from the hunter to where the eye wants to be, and returns no hit.
  The answer counts only while the sweep is still that jump (Through walls
  on); with no new sweep, as in a pause, only while the camera hasn't moved.
- In [photo mode](#photo-mode) it follows the photo's camera: the game doesn't
  sweep for it, so each frame the blob runs the game's sweep itself, from the
  hunter to the photo's eye (the renderer's +0xB40) with the follow camera's
  radius and flags, and takes the split depth from there. The stage it's
  against is the global the EBOOT's calls of the sweep load (EU 0x09D1A060);
  not found, the walls stay solid in photo mode. They do too while its Hunter
  is HIDDEN: there's no one to clear them for.
- After the second pass, blending and depth writing are put back as the
  scene's list last had them.

The second and third draw of the stage are only the GE's work (the CPU
copies the layer's commands, some 500 words in a cave). Its cost on a real
PSP isn't measured.

Seen on EU (PPSSPP headless, 2026-12-23, the `eu-quest-gather` cave with the
camera turned into the rock): the hunter and the cave behind the rock, with
60 FPS on too. Forest, volcano and hill quests with nothing in the way draw
as before. Not seen: a village wall, the other discs in game, a real PSP,
PPSSPP's hardware renderers.

## Target camera

`camera.target` turns the camera to face a large monster from behind the
hunter, as the newer games' target camera does. In MH4U and Generations
Ultimate, with Target Cam on, L turns to the monster and L twice resets
the camera behind you; Rise locks on with a press of R3 and cycles with the
next. A monster the Hunter's Pact's [Cloaked](pact-monsters.md#cloaked) hides can't be
targeted while it's cloaked. Whetstone keeps the game's own buttons:

- **L** faces the target: the large monster in the hunter's area nearest
  the middle of the screen (or the one already targeted). With no large
  monster there (or all slain, captured or burrowed), L is the game's: behind the hunter.
  In `tap` only a tap does it, by the game's own measure: L let go within 10
  frames (a third of a second). L held (for the item bar) leaves the camera where
  it is. L isn't a tap if □, ○, START or SELECT is pressed with it, or △ or ×
  (ammo) by a gunner, or if the D-pad is turning the camera already, which goes on.
- **L twice** within 0.4 s is the game's L, behind the hunter.
- **Hold L, D-pad left or right:** the next large monster to that side of the
  target, or with none, of the one in front of the camera (within 11°) or of the
  camera's middle.
- **D-pad left or right** alone turns the camera as ever and lets go.

`tap` turns until the camera faces the target (within 1.4°, 3 s at most),
following it as it moves, then leaves the camera (or, with L and the D-pad that
chose it still held, once either is let go); `follow` keeps facing it
until L twice, a D-pad turn, or the target leaves the area, falls, is
captured (told as for [its gauge](hud.md#monster-health)) or burrows.

A burrowed monster is let go and can't be targeted until some of it is out
again, when L finds it as ever. It's burrowed when none of its joints is above
the ground, however it got there:

- Daimyo Hermitaur, Shogun Ceanataur, Blangonga, Basarios, Akantor and Ukanlos
  sink in their motions, their position staying at ground level.
- Diablos and Monoblos dig the same way, then travel with their position 1000
  under the surface (posture 4 at +0x280; the surface is at +0x2A0).
- Cephadrome, Plesioth and Lavasioth swim in posture 4 too, with a fin or
  their back showing: those stay targets, until a Cephadrome dives to leave.

Khezu and Shogun Ceanataur on a ceiling hang below their position, but in the
air (posture 2), so they stay targets as well. Seen on EU in PPSSPP: Diablos,
Monoblos, Shogun Ceanataur, Akantor and Ukanlos burrowing, Cephadrome swimming
and diving, Plesioth swimming and Khezu on its ceiling; the rest from their
motions and code.

While the camera has a target it's marked on screen with a small reticle,
and for 0.6 s after, fading, the same size at any distance, in amber in the
HUD's translucent fill on the HUD hook. The START menu's Target mark setting
picks it (`camera_mark` in Whetstone's save data; a save from before the
shapes, ON, keeps the brackets):

- **BRACKETS** (the default): four corner brackets, 20 pixels square.
- **TICKS**: four ticks pointing in from the same square's sides.
- **DOT**: a 4-pixel square.
- **GROUND**: a bracket, ⌊ ⌋, 26 pixels wide on the ground under the monster.
- **OFF**.

The first three sit where the monster stands, raised to its body's height,
the middle of its joints' heights, eased slowly (4% a frame), so they hold
still while the monster swings its head and tail; GROUND sits where it
stands, which holds still on its own. A monster's joints
are `+0x190` (0x250 bytes each, the world matrix at +0xD0) and their count
is the u32 at `+0x1A4` (48 for a Rathalos, 16 for a Velocidrome, in
savestates). An arrow over the monster and a ring at its middle were tried
too, and a reticle round the box its joints cover, which wobbled with
every move.

The code goes on every disc with the START menu entry (`off` starts it off),
EU and JP. Played on EU (PPSSPP, 2026-11-22): Tap, Follow and the reticle.
JP builds but hasn't been played; nor has it with photo mode.

What the game does (EU; JP's code is the same words):

- The follow camera (EU 0x08886E50) keeps its yaw in the renderer's
  +0x150 sub-object: +0x80 the yaw it turns to, +0x82 the yaw it has (s16,
  the angle of the eye seen from the hunter, atan2(x, z) in 65536ths of a
  turn: behind a hunter facing f, its u16 at +0x1F4, is f + 0x8000), and
  +0x84 and +0x86 the buttons it sees, held and pressed (the renderer's
  +0xA70 and +0xA72, cleared in menus).
- Each frame whatever turns the camera sets +0x80: L's recentre (the
  renderer's +0xA81, set from `game_task` by EU 0x08813188) behind the
  hunter, D-pad left and right ±0x47E a frame, a forced view. Every path
  then meets one ease (EU 0x08887614, JP 0x08887318) that moves +0x82 a
  quarter of the way.
- L turns the camera as it's let go, not as it goes down: `game_task` (EU
  0x09A6ED48) asks for L in the buttons the hunter let go this frame (+0x488)
  with fewer than 10 frames held (+0x61C), and D-pad left or right held wins over
  it. Traced on EU: held 10 frames or more, or with the D-pad, nothing turns.
- Monsters are in the manager's 20 slots (`*rf_monsters + 0x1220`); a
  monster's +4 bit 0 is set while it's active in the hunter's area, +0x29A
  is its area (the hunter's is at the same place), +0x1E8 its species and
  +0x2E4 its HP. A species is large when its stat set in `game_task`'s
  table (+0x14F of its 0x1D0-byte entry) isn't 0, but Great Thunderbug
  (emID 56), which has one and is a small monster, and the miner Wyverian
  (emID 74), which has one and is an NPC.

How Whetstone does it (`src/patches/target-camera.ts`,
`blob/target-camera.c`): the ease's read of +0x80 becomes a call through
game hook 8's shared stub, which the blob answers with the yaw to the
target (or lets the game's read go on). The game then turns to the monster
as smoothly as it turns behind the hunter, and nothing of the game's
fights it: the recentre and the D-pad still write +0x80, and the blob
reads the buttons the camera sees, and for `tap` the hunter's +0x488 and +0x61C
above, which are at the same places on every disc. The game's own read is two words in the
projection update that the field of view patch leaves unreached, so this
always goes in with the camera's EBOOT patch.

## Photo mode

`camera.photoMode` (Modifications → Camera in randomfu's web app), and the
Photo mode setting in Whetstone's START menu entry ([The START menu entry](start-menu.md#the-start-menu-entry)). In a quest or in town, hold L and R and press START: the game stops as it does
for its own pause, but with no dimming and no PAUSE box, the HUD and
Whetstone's HUD drawing go, and the camera is the player's. The stick moves it
along the ground as it faces, as fast as it's pushed; △ and × raise and lower
it, □ and ○ bring it nearer and further. START again ends it: the camera, its
field of view and the game go back exactly as they were (if Time let the game
run, the game's own camera takes over where it is now), and the buttons stay
cleared until they're all let go, so the START doesn't open the menu. The rain
stays still round the camera, as everything else does. The camera goes
through walls and the ground. The option picks what a disc starts with; the
menu changes it in game, and the save keeps it (`photo_mode`). It's blob
code. It doesn't start online, with a menu open, while the game is paused or
the pad is locked (shops, dialogues), or in town while anything but walking
about is going on. In town the camera can turn to where a stage has nothing
built, which the game's own camera never shows. Town needs the START menu
entry on the disc; without it photo mode is the quests' alone.

A panel opens with it, in the game's list window, its rows drawn as Whetstone's
settings are (`blob/rows.h`: a tick box for Hunter, arrows and pips for a choice), with the controls under it, as they are then. L and R turn its pages, the D-pad picks a
row and changes its value (held, Roll, Exposure, Contrast, Highlights and Next
frame repeat), and SELECT hides it and shows it again; hidden, the D-pad
turns the camera round what it looks at (left and right orbit, up and down
pitch), and L and R narrow and widen the field of view. Reset camera, on the
Camera page, puts the camera back where it started, free. On a disc where the list
window or the HUD's text isn't found there's no panel, and SELECT puts the
camera back instead (reported as "Photo mode's panel: not applied").

| Page   | Row          | Values                                                                                                                                             |
| ------ | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Camera | Focal length | 10 to 400 mm in a lens's stops, as a 35 mm camera's of the same view across                                                                        |
|        | Roll         | -45° to 45°, the picture turned about the screen's middle                                                                                          |
|        | Camera speed | SLOW, NORMAL, FAST: how fast the stick and buttons fly it                                                                                          |
|        | Anchor       | OFF, HUNTER, or TARGET 1, 2 and on, the large monsters in the hunter's area: what the camera turns round and stays with                            |
|        | Reset camera | where it started, its focal length and no roll                                                                                                     |
| Scene  | Time         | STOPPED, 1/8, 1/4, 1/2 or NORMAL: the game runs one frame in 8, 4 or 2, or every frame, the camera the player's                                    |
|        | Next frame   | one frame on                                                                                                                                       |
|        | Hunter       | SHOWN or HIDDEN (the village's online ghosts stay); HIDDEN takes the hunter's own particles too, as the BBQ Spit's fire                            |
|        | Gesture      | OFF, or one of the game's gestures (and Shrug), made over and over                                                                                 |
| Effect | Filter       | NORMAL, WARM, GOLDEN, COOL, MOONLIT, CINEMA, FADED, VINTAGE, MONO, SEPIA, NOIR, INK, CYAN, BLOOD, and round again                                  |
|        | Exposure     | -5 to 5, a fifth of a stop each                                                                                                                    |
|        | Contrast     | -5 to 5                                                                                                                                            |
|        | Highlights   | -5 to 5, the brighter half only                                                                                                                    |
|        | Vignette     | OFF, 1 to 5                                                                                                                                        |
|        | Grain        | OFF, 1 to 5, moving as the game's frames run                                                                                                       |
| Layout | Frame        | OFF, 2.39:1, 2:1, 4:3, 1:1: black bars                                                                                                             |
|        | Gear card    | OFF, LEFT or RIGHT: what the hunter is drawn in, in that lower corner of the picture                                                               |
|        | Card border  | the gear card's border: ORANGE, STRIPED, BLUE, GREEN, or a Guild Card design: BRONZE, NAVY, STEEL, GOLD, SCALES, GLASS; picking one shows the card |

Anchor (`blob/photo-anchor.c`) keeps the camera on the hunter or a large
monster. The stick then turns it round them, with the panel shown too, as the
D-pad does with it hidden; △ and × raise and lower what it looks at from
there, □ and ○ still bring it nearer and further, and the other rows work as
ever. What it looks at is the middle of the target's joints, and it starts from
the side it was on, from 10° to 30° up, as far off as
has the joint furthest from that middle, and 120 units more for the body round
it, take 80% of half the picture's width, or further if the highest or lowest joint
needs it to keep to 80% of half its height (within the distances it flies at, and never nearer than it reaches):
about 300 units for a hunter and 2,230 for an Akantor with the game's lens. As Time runs it keeps
its angle and distance. The middle eases over (8% of the way a frame), so a
swinging tail doesn't shake the picture; one under sand or water is followed
along its surface. For Cephadrome and the kinds of
Diablos, Monoblos, Plesioth and Lavasioth, the place it stands is never taken as
lower than the surface (+0x2A0), whatever the posture: Cephadrome dives in
posture 2, up to 350 under. Only their code and Khezu's reads the surface, and
for others it's 0 wherever they are (a Rathalos on a ledge at 504). Traced a
frame at a time on EU in PPSSPP: Cephadrome, Diablos, Monoblos, Khezu, Rathalos,
Tigrex and Shogun Ceanataur. While Gesture is on, an anchored hunter's middle stays as it
was: in the frames Time runs they're in the game's own pose, not the one drawn.

The targets are numbered by their place in the monster manager, those active in
the hunter's area only, slain and captured ones too until the game takes them
away, without the ones the pact's Cloaked hides. One that leaves makes the
later ones' numbers a lower one. In town there's the hunter alone. When the
target goes (its slot is another's or empty, it's in another area or taken
away, alive again in the same body after it was slain or captured, or over 1,000 units across in one frame;
or the hunter was carted to another area) the
camera stays where it is, free. Anchor is off in each new photo. Where
`game_task`'s monsters aren't found it has the hunter alone ("Photo mode's
anchor on monsters: not applied").

HIDDEN is the hunter's draw turned into nothing; the particles they made (the
BBQ Spit's fire and smoke) are scene nodes of their own in layers 5 to 7, each
drawn through an emitter whose `+0xC` is who made it (EU: the node's draw is
`0x09C56DC0`, in game_sub, found by `PARTICLE_DRAW_SIGNATURE`; the emitter is
the node's `+0x24`), so those whose emitter is the hunter's are taken out of
the buckets for each frame. Seen on EU in PPSSPP (headless): with the spit up,
the stand and meat went with the hunter and the fire stayed; with those nodes
out, the fire goes too. A disc without the draw found hides the hunter only.

Gesture (`blob/photo-gesture.c`) has the hunter make a gesture over and over
while everything else stands still, whatever Time is set to, so a picture can
be timed to it. The pause skips the hunter's whole update; this runs the parts
of it that make a pose: the animator's step (EU 0x088D5C7C, which loads the
motion asked for and goes a frame on), the skeleton's update (EU 0x088D2894,
turned round after for Left-handed), and the update of the armor's hanging
parts (EU 0x088D2E04). The weapon hangs from the bones, so it follows. Wave,
Cheer, Dance and most others loop by themselves, Despair once the hunter is
down; Bow, Greet, Shake Hd and Shrug play once and are started again. Nothing
of it reaches the game, or what looks at the hunter (the village's ghosts send
the motion they're in): the gesture's animator, and how the hanging parts
swing, are in the hunter only for its step. The bones, the armor's own and the
world matrix stay for the draw; the game's are kept (19 KB) and put back when
it's turned off, when photo mode ends, and for each frame Time lets run, in
which the hunter goes on with what they were doing. It starts from any pose, a
drawn weapon's too. Other players don't see it. Seen on EU in PPSSPP (headless,
2026-12-31): all 13 in town and some in a quest, with Time stopped and at
Normal; with the gesture off again, the hunter's memory and both skeletons were
as before. The code is found on every disc ("Photo mode's gestures: not
applied" where it isn't, and there's no row).

The gear card (`blob/photo-card.c`) has the hunter's name, then a line a piece,
the weapon first: its icon, its name and a swatch for its body's dye and its
trim's. A piece is the layered armor's where the [Wardrobe](items.md#wardrobe)
draws it, else the one worn, a weapon by [the name it was
given](smithy.md#weapon-names); a helmet [Hide helmet](hunter.md#hide-helmet)
hides and an empty slot aren't listed. It's as wide as its longest line, and
its sides are whole numbers of its border's 16x8 pieces. It keeps inside
the Frame's bars, and stays clear of the panel while that shows. The pieces are
the player record's (`+0x30`, 12 bytes each: the weapon, legs, head, chest,
arms, waist). The card's choice stays set for the next photo. On a disc where
the armor names aren't found the row isn't there ("Photo mode's gear card: not
applied").

Its borders (`src/patches/card-borders.ts`) are the game's own. One routine
(EU 0x0882DCB0) draws a frame from nine 16x8 sprites in a row in the HUD's
sprite table; the HUD's windows use rows 64, 158 and 469, and the green squares
are the window's style 4. The Guild Card's seven designs are rows too, on
`cockpit/guild.tmh`, which the game loads only in town: drawn in a quest they
read address 0 and crash. So the patch cuts six of them (the first is Orange's
again) from the player's disc into a 17 KB texture of the blob's own, which
takes the last place in the game's table of loaded textures while the card is
drawn. The sheet and the sprites are the same on all four discs. Where they
aren't found, only the first four borders are there ("Photo mode's Guild Card
borders: not applied"), and without the frame routine no row ("Photo mode's
card borders: not applied"). Seen on EU in
PPSSPP (headless, 2026-12-31), all ten, in a quest.

Hunter, Frame and the Effect page are there only where the disc's scene draw was
found (every disc so far); a page with no row isn't there. The looks and the camera speed stay set for the next
photo; the camera, roll, Anchor, Hunter, Gesture and Time start afresh.

Seen on EU in PPSSPP (headless, 2026-12-11): in town, the panel's three
pages and their help, Sepia with a vignette, grain and 2.39:1 bars, a 35 mm
focal length, roll, and the hunter hidden.

What the game does (EU addresses):

- The save's byte `+0x6AF1A` is the pause. `isPaused(save)` (EU
  0x088567B4) is it not being 0; `pause` (EU 0x088567C8) sets it to 1 and
  stops the sound (single player only: the system's flag at
  `*0x08A631A0+0xF7A57C`); `unpause` (EU 0x0885683C) sets it to 4 and
  starts the sound again, and `game_task` clears the 4 the next frame.
  `noPause(save, mode)` (EU 0x0884FA5C) checks the game mode (`+0x2E`): 2
  in a quest, 3 once it's cleared, and in town whatever the last quest's end
  left there (4 cleared, 7 abandoned; 0 only after loading a save), which
  it refuses. Photo mode asks it in quests only: in town it would refuse
  after any quest.
- `game_task`'s frame (EU 0x09A62640) runs the play update (hunters,
  monsters, and the camera's update, EU 0x08812BD0) only when not paused.
  Paused, it runs the HUD's update (so hook 0 still runs) and the dimming
  (EU 0x0885658C: the screen in black at alpha 0xA0), and skips the quest's
  frame (its clock). The HUD's update skips its layers 9 (the gauges, and
  hook 1) and 11 (the map, the item bar) when paused; layer 10 is the menu
  and the PAUSE box. Paused, ×, ○ and START unpause, and START opens the
  menu.
- The camera's update copies its eye and target to the renderer's (EU
  `*0x089CBBE4`) `+0x20`/`+0x30` and `+0xB40`/`+0xB50` and its field of view
  to `+0xC`; `look(renderer)` (EU 0x08815384) rebuilds the projection if
  `+0xC` changed and the view (`+0xB80`) from `+0xB40`/`+0xB50`. While
  paused nothing writes them, and the frozen scene draws from whatever view
  they hold.
- The stage's ambient effects have a manager (EU `*0x09A4F060`, set up at
  EU 0x088C3138) whose update (EU 0x088C33E8, in the play update) runs each
  effect's (a list at +0xA2E0, next at +0x14, the update at vtable +0x1C).
  The rain is one (type 0xD, at +0x18): a texture on a mesh at the camera.
  Its update copies the camera's position to +0x50 and scrolls the
  texture's layers (+0x7C and +0x88 on, at speeds from a table in its
  definition), which is the rain falling. Paused, the rain stays where the
  camera was, so turning away from there leaves none in view. Running its
  update with the speeds at 0 (tried live) keeps it round the moved camera
  and still. In a rainy swamp area the list held that and two animated
  textures (type 0x13, frame counters); the hunters', monsters' and attacks'
  effects are other managers'.

How Whetstone does it (`src/patches/photo.ts`, `blob/photo.c`): on the pad
hook, the blob calls `pause`, then sets the byte to 2. The dimming's first
eight words are patched to test the byte for 1 instead of calling
`isPaused` (the frame set-up rearranged round the test), so 2 pauses
without dimming; with the byte at 2 the game's own unpause buttons do
nothing, as the HUD tests for 1. Each frame the blob clears the pad's
buttons and centres the stick, sets the pad's input lock (`+0x17`), moves
its own camera from the real buttons and writes the four vectors and the
field of view before calling `look`, then runs the update of each ambient
effect of the rain's type and puts its scroll (+0x64 to +0x94) back after,
so the rain follows the camera without falling; the other ambient effects
aren't updated. Ending writes back the 16 words and the field of view it
kept, calls `look`, puts back the camera angles the rain's effects keep
(+0x60, so the game's next update doesn't scroll them by the photo
camera's turn), lets the input lock go, and calls `unpause`; the buttons
stay cleared until every one is up. If the game leaves the pause by itself
(the byte isn't 2), or the renderer or pad goes, photo mode ends too.

The attacks' effects (a Plesioth's water beam) have their own manager in
`game_task` (EU `*0x09C18FD0`, the list at `+0x502C`): its update (EU
0x09B62C90) runs in the play update, and its draw (EU 0x09B62DA0) in the
frame's draw, which runs paused too and is passed whether the game is. An
effect's draw queues each of its models whose `+4` bit 2 is clear and, not
paused, sets that bit after; its update clears it again on the models still
to show. The pause skips the update, so the bits the last frame's draw set
stay and the effects vanish, in the game's own pause as well (seen headless
on FUC from a savestate mid-beam: the beam went with the pause byte at 1 or
2, came back with the model's bit cleared, and stayed). As it starts in a
quest, photo mode runs their update once (a frame on for them), found by
signature in `game_task` with the manager's global from the play update's
call; the paused draws then leave the bits clear, so the effects stay in the
photo. Frames Time lets run draw paused too (the byte is back at 2 before
the draw), so a model an effect hides in one of them stays until the effect
ends. Without the update photo mode works as before ("Photo mode's attack
effects: not applied"). Town doesn't draw them.

Town is `lobby_task`, whose play update (EU 0x09A6C180) every state of the
village, House, Farm, kitchen and hall runs each frame, and which never tests
the pause byte. Skipping it whole leaves a black screen, since it also queues
the scene. These are its calls (EU addresses), all in one function found whole
by signature on EU, US, JP and FUC:

| Skipped                                    | Kept (they draw)            |
| ------------------------------------------ | --------------------------- |
| Spawn queue 0x09A7C8C8                     | Hunters 0x088DB0A0          |
| Hunters 0x088DB068, 0x088DB338, 0x088DB39C | Townsfolk 0x09ADB240        |
| Townsfolk 0x09ADB208, and 0x09A79A60       | Markers 0x09C2D418          |
| The town's frame 0x09A7A578                | Ambient effects 0x088C3364, |
| Camera 0x08812BD0                          | 0x088C32E8 and the stage's  |
| 0x088607F8, 0x09C2D2E0, ambient 0x088C33E8 | 0x088C3324                  |
| HUD and name tags 0x08834304, 0x088351F0   |                             |
| 0x09C2B278                                 |                             |

Hook 8 takes the skipped calls. The town's frame gets the town object, whose
state (its first word) is 0 while the hunter walks about (12 in the START
menu): photo mode starts only then. It still calls `pause`, for the sound and
for the refusal online, and on leaving writes 0 over `unpause`'s 4, which only
`game_task` clears. The village's START menu calls `pause` as it opens (EU
0x08849350) and `unpause` as it closes (0x088493DC), so after it the byte stays
4 for as long as the town runs, and a start that needs the byte at 0 (the
menu's Photo mode entry, or the chord) was refused every time. The pad hook
writes that 0 itself, in town only (the town's frame seen in the last two
frames, no quest frame); in a quest it's `game_task`'s.

The panel's time and looks (`blob/photo-panel.c`, `blob/photo-look.c`):

- Focal length is the field of view (the renderer's `+0xC`, vertical, in
  radians) as `18 / tan(fov / 2)` over the screen's 480/272: a 35 mm
  frame's 36 mm across. `look` rebuilds the projection only when `+0xC`
  differs from the one it last built from (`+0x10`), so the blob zeroes
  `+0x10` first; roll then turns the projection's first two columns (`+0xC00`,
  row vectors) about the screen's middle, so the clipping turns with it.
- Time, in a quest: the pause byte goes to 0 from the pad read until hook 0,
  which runs before the HUD's layers test the byte, so the play update runs
  one frame and the HUD still doesn't draw; then 2 again, and the camera,
  which the game's update moved, back to the player's. In town the skipped
  calls run for that frame, but the camera's and the HUD's. A frame that ends
  the quest (the byte left at 0 after hook 0) ends photo mode.
- The main loop (EU 0x0888FD38) calls a frame function with the lists object
  (EU `*0x08A62C40`) that shows the last frame and calls the swap (EU
  0x08859224): it flips `+4` and queues that frame buffer's clear list
  (EU 0x0899CD34, 0x30 bytes each: frame buffer 0x04000000 or 0x04044000,
  512 wide, 16 bits a pixel 5551, depth 0x04088000). The scene's list is
  built after (`*0x089CC000` is where it's being written, valid only inside
  the scene's draw, EU 0x0884BB58) and runs in the next frame, after the
  next swap: it draws into the frame buffer `+4` doesn't name. Found as a
  shifted copy that read `+4`'s buffer smearing frame after frame and the
  other's staying put, in town and in a quest.
- The scene draws its layers 0 to 19, each a list of buckets of objects
  (vtable `+0xC` the draw); layer 9's end comes after every 3D draw and
  before the map and item bar. The looks are an object last in layer 9:
  the frame buffer read back as a 16-bit indexed texture, through palettes
  of the filter, exposure, contrast and highlights (a pass a channel, the
  pixel mask keeping the others and the alpha bit, which is the stencil; one
  pass of red's top 3 bits and green's 5 for the one-colour filters, MONO on),
  then the vignette (a 32 x 32 alpha texture stretched), the grain (a 64 x 64
  noise texture added and taken away) and the bars, then the GE state put
  back as the HUD expects it (with the palette's whole index). The hunter is
  layer 5's object at the HUD's `+0x530`: a stand-in takes its place that
  calls its draw and, while HIDDEN, turns the primitives and calls it wrote
  into NOPs (past the data a JUMP skips). The village's online ghosts' crowd
  is drawn from that draw too, after the hunter's own commands;
  `village-ghosts.c` notes where it starts (`rf_ghost_crowd_at`) and those
  are kept.
- If a frame Time let run pauses or unpauses the game by itself, photo mode
  leaves the byte as the game set it and ends.
- The HUD's text draws 10 button icons a frame, so the panel's help keeps to
  8 with the page title's L and R.

The village's online ghosts ([Village ghosts](village-ghosts.md)) stand still too:
`blob/village-ghosts.c` drops their packets and holds their places and poses.
Their crowd is drawn from the local hunter's draw, so while photo mode is on it
widens that model's cull radius (`+0xC` of the unit's `+0x50`) for the hunter
to be drawn wherever the camera is.
