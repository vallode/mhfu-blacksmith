# Moving around

## Climb by running

`hunter.autoClimb` (`run` by default): running or dashing into a ledge, ivy or a
vine with the weapon away climbs it, as pressing ○ there does. Running along a
wall of ivy doesn't: it has to be in front of the hunter. Whichever way
on the screen the hunter ran in, holding the stick that way goes on up the ivy
and over the top, until it's let go; from then on up and down on the screen climb, as in the game.

START → Whetstone → Climb by running, on the Hunter tab, sets it in game:
**OFF** (`off`), **DASH** (`dash`: only a dash climbs, whatever the dash has
turned into: tired, or from a monster) or **ALWAYS** (`run`: a run too). It's kept in
Whetstone's save data (`auto_climb`) and holds over the disc's. OFF is the
game's own climbing in full: a climb ○ starts then doesn't take the way the
stick is held as up either, as it does with the other two. A disc whose
settings have it off carries the code too, for the window to turn on.

It's blob code (`blob/auto-climb.c`) on one of hook 8's calls, which the pad's
code makes every frame the hunter is free to act. A hunter running or dashing the way they face is
stopped once they've touched a wall within about 56 degrees of dead ahead for
4 frames (0.13 seconds), or covered less than 7 a frame for 8, as a run's own
start is that slow for 4. Then it calls the game's own climb, ○'s,
which does nothing where there's nothing to climb. Brushing a
wall while gaining height, a third or more of the ground covered, isn't being
stopped: that's a steep slope they're running up. The pad's code runs for the
console's own hunter only, and the climb starts its action as ○ does,
so online it's an ordinary climb; that hasn't been seen with two consoles.

What it found (`game_task.ovl`, EU; the patch finds it on each disc by its
words):

- With the weapon away, ○ pressed, or held while dashing, calls the climb
  (EU 0x09AA8868). It takes ivy first (action 43), then asks for the ground
  55 ahead of the hunter (EU 0x09AA8CB0): 60 to 180 higher starts action 30,
  up to 210 action 27, and up to 300 action 21, a leap that goes on to 27.
- That asks nothing of what's in the way, so called every frame it would also
  climb steep slopes the hunter can run up. Being stopped is what tells a
  ledge apart: headless, a run covers about 15 a frame, on those slopes too,
  and 0 to 6 against a ledge.
- `+0x278` is the walls touched, a bit for each 32nd of a turn from dead
  ahead; the ivy test wants one of the nearest six (`0xE0000007`). It can't
  be the only test: some ledges stop the hunter with no bit set. But a ledge
  met at an angle turns the hunter aside faster than 7 a frame, and there the
  bits are set (`0xF800001F` is the blob's front).
- The look at the ground ahead takes a point off the edge of the collision's
  grid for a ledge (EU 0x09AA8E70; the grid's test is 0x09C3A360), and the
  climb would go through the wall. So nothing is climbed by running within 63 of
  an edge. No wall a hunter can run into is that near one, in the 77 areas the
  quests tried go through. A wall with no ground behind it inside the grid isn't
  taken for one.
- A wall is ivy by the attribute word its triangles start with, in the area's
  walls (the stage's collision, `*(0x09D1A060) + 0x210`): `0x901` and `0xA01`
  in its low half, on the walls seen to be climbed.
- On ivy the game reads the stick by the screen: its input check
  ([Faster climbing](#faster-climbing)) has three calls, from holding on, up
  and down. A hunter who ran in sideways hung there, and one who ran at the
  camera climbed down and got off. Those calls are hook 8's: while the stick
  is still over within 34 degrees of the way it was as they took hold (`+0x49C`,
  its angle on the screen, and `+0x49E`, how far), the check runs with up's bit
  set and down's clear. Letting go, turning it further or pressing × ends that,
  and from then on the climb is the game's own. The check looks at × only with
  neither up nor down held, and mid-climb it's asked only as each step ends. So
  × lets go at once where it's asked that frame, with the stick to the side;
  otherwise it stops the climb, and the next × lets go.
- The climb over the top (action 27, EU 0x09A9CFB0), off ivy or at a high
  ledge, hangs by the hands until up is held or ○ pressed, or until its motion
  ends (`+0xBC` bit 0), 3 seconds later. It reads the pad itself, not through
  the input check, so with a way held the blob clears that bit, and the hunter
  goes on over the top at once, as with up.
- The leap can fall short and land where it started (area 95, by x 5672,
  z 10457). With the stick held it leapt again every 1.8 seconds, so after a
  climb that came back to where it started, ○'s or this one's, there isn't
  another while the stick stays held that way on the screen. Letting go of it,
  turning it 45 degrees, or being 200 away, 50 higher or lower or in another area ends that,
  and ○ always tries. The same rule keeps a hunter who drops off ivy, with the
  stick held again before they land, from catching hold of it.
- Headless on EU, at some 50 steep places in 8 areas: running climbed
  everywhere ○ did, and ran up the slopes that don't stop a hunter.

## Faster climbing

`hunter.climbSpeed` (on by default): climbing ivy and vines, up or down, is
1.5 times as fast. Holding R while climbing is the game's own quick climb,
and that is twice as fast as it was: about three times the game's plain
climb. The quick climb costs stamina for the height climbed, as it does in
the game, so a wall takes the same stamina, only less time. It's a patch of
the climb's code words in `game_task` (`src/patches/climb.ts`), on every
disc where its words match. Online, each console runs the other hunters'
climbs with its own code, so they climb as fast there too.

What it found (`game_task.ovl`, EU; the patch finds both routines by their
words on each disc):

- On a wall the hunter is in group 0's climbing actions: 39 holding on, 40
  climbing up (EU 0x09A9ECD8) and 41 down (EU 0x09A9EEF8). They play
  `plcom_tbl`'s motions 34 and 35 in turn, each handing over at a matching
  frame (46, 90 or 44) so the hands stay in step.
- The climb's input check (EU 0x09AA99B0), from actions 39, 40 and 41, reads the
  hunter's copy of the pad (`+0x480`): up (bit `0x100000`) starts 40 and
  down (`0x400000`) 41, or, with R (`0x200`) held and `+0x410` bit 3 clear,
  119 and 120, which run the same two routines with `$a1` 1. Pressing × (`0x4000`
  in `+0x484`) lets go (action 48), as stamina (`+0x55A`) running out does.
- Each routine stores the animator's rates (`+0x94` and `+0xD4`) every
  frame, before anything else: `lui`/`ori` 1.6 for the plain climb, and for
  the quick one 2.5 up (a `lui` alone) and 2.6 down (`lui` and `ori`). The
  animator leaves motions 34 and 35 at the rate the action set (as it does
  the dash's), and the hunter rises or drops as the motion plays, so the
  rate is the climb's speed. A routine also pushes the hunter 3 a frame
  towards the wall (EU 0x09AA9810).
- Nothing else climbs: in a quest's memory (the EBOOT and `game_task`) only
  these routines and holding on start motions 34 and 35, and only the two
  rewritten words store 1.6 to `+0x94`. Each action change (EU 0x09A67530)
  sets the rates afresh, so holding on after a quick climb doesn't keep its
  rate: headless, the hold sat at 2.0 on a paused frame and didn't move.
- Headless (`eu-quest`, the hunter put into action 39 with the input check
  made to read up, and R for the quick climb), 4.2 seconds: the plain climb
  rose 298 at the game's 1.6 and 429 at 2.4; the quick climb 433 for 120
  stamina (of 300) at 2.5, and 870 for 225 at 5.0.

Whetstone writes 2.4 for the plain climb, 5.0 for the quick climb up and
5.2 down. Up's 5.0 fits its single `lui`. Getting on the wall (action 38),
the climb over the top (27) and dropping off are the game's, but for the wait at the
top, which [Climb by running](#climb-by-running) cuts short while the stick is held.

## New gestures

`hunter.gestures` (`src/patches/new-gestures.ts`, `blob/new-gestures.c`): the
START menu's Gestures has a second page, with one gesture on it, Shrug. L and R
turn the page, and so does the cursor going off a side. A tab on the
window's top edge says which page it is. In the village, the hall and a quest.

**The page** is the game's, for all three: hook 8 takes its cursor, its draw and
the look-up of its names. On page two the cursor has only our names to stop at.

**The choice** goes through the game's own table (EU 0x089B64FC): a byte for each
of the 12 gestures, the action it starts, then three zero bytes. Ours are
written there, so there's room for two more gestures. Their actions, 0x20 on,
are ones the game has no code for. Each frame of one, the blob has the game
run Bow, which plays its motion once and goes back to standing, and puts
our motion in place of Bow's on the first frame.

**Online**, the game sends a hunter's action as it starts: in the hall a byte, in
a quest 7 bits. A disc with New gestures plays it. One without passes over it in
the hall and has the hunter stand in a quest, so they see you standing.
In the village the ghosts send the motion's number
([Gestures](village-ghosts.md#gestures)): Shrug is 634, within what they've
always sent, and a disc that hasn't got it shows the ghost standing.
`hunt party new-gestures` plays it with two games, and `hunt party
unknown-gesture` with one of them lacking it.

**The motion** goes in an empty place of the game's own table of motions, 634 for
the lower body and 734 for the upper (634 to 639 are empty on every disc). The
table holds offsets from its start, so the motion itself stays in the blob. The
game reads the table anew with each overlay, so the blob writes it again before
each use.

### Making one

A gesture is a few poses and steps in `scripts/gestures/` (`shrug.ts`), made
into a motion by the scripts there:

1. `compile.ts` places the hands and feet by inverse kinematics, and eases
   from pose to pose.
2. `flow.ts` smooths it, and lets the head and arms trail and settle.
3. `steps.ts` solves the legs on each frame, so a foot that's down stays put.
4. `src/gestures/breathe.ts` lays the hunter's own standing idle under it, so
   they breathe.

`pnpm --filter whetstone exec tsx scripts/gestures/play.ts shrug --turn 180` plays one in the game headless, a
picture 30 times a second, without a disc (`--wear` and `--sex` for the armor
that's most in the way). Then add it to `NEW_GESTURES`
(`src/gestures/motions.ts`) and its name to `names` in `blob/new-gestures.c`, and
run `pnpm --filter whetstone exec tsx scripts/gestures/bake.ts`, which writes the first three steps' result to
`src/gestures/drafts.ts`: they take half a second, too long for a phone. The last
is done as a disc is made, as the idle is the game's: it's read from the player's
own disc.

## Shortcuts

`hunter.shortcuts` (on by default; `src/patches/shortcuts.ts`): new ways between
areas of a map that touch but had none. There's one so far: in the Swamp, by day
and night, a cave joins areas 8 and 9. Its mouths are in 8's eastern cliff and
beside the great root in 9, and the area map shows the path.

Monsters don't take it: the areas each one goes between are written in its
species' AI.

It's all in the disc's own files, which stay the same length:

- **The model** (`stage-mouth.ts`): an arch is cut out of the cliff's triangles,
  and a lip, a tunnel and rocks beside it are added. They go on with the cliff's
  own texture and shade, darker the deeper they are. An area's tall grass is a
  flat mat the game lays round the hunter, through any rock, and draws after it:
  where there is some, a see-through cover in the tunnel keeps it out.
- **The collision** (`stage-hits.ts`): the walls across the mouth are opened, and
  the tunnel is walled. The room for both comes from the collision grid's empty
  cells, which each had an end mark of their own and now share one: about
  5.5 KB an area.
- **The exit**: each area's overlay lists its exits, and gets one more. The
  exit glow and the hunter's arrival are the game's own from there.
- **The map** (`map-path.ts`): the path is drawn into the map's texture.

A shortcut goes in whole or not at all: if any of its files doesn't fit on a
disc, that one is left out and the patch says so.

To add another, give `SHORTCUTS` its two mouths (where on the cliff and which way
into the rock), its stages by
day and night, and its path on the map. The game's stage numbers aren't
the areas' numbers on the map: the Swamp's 8 and 9 are stages 156 and 155.

### Trying variations

`pnpm --filter whetstone shortcuts` serves a 3D viewer of the shortcut's two
areas (`scripts/shortcuts/`; it needs the unpacked disc, `pnpm link:cache`). The
page carves with the patch's own code (`src/patches/shortcut-ends.ts`), so what
it shows is what goes on the disc, and says whether it fits.

- **Options** are ways the shortcut could look, kept in `options.json` as what
  each changes. **Compare all** shows them side by side with one camera.
- The sliders change the opening, and shift-clicking a wall moves it there.
  **Save as an option** adds it to the list.
- **Walk** runs a hunter about with the carved collision, through to the other area.
- **See it in the game** takes a picture of each end in headless PPSSPP and
  runs the hunter through. It clones a built disc and writes only the option's
  files over it, so once that disc is built it takes seconds.
  `pnpm --filter whetstone shortcuts shoot <folder> [--night] [ids]` does it for every
  option, or those named.

`pnpm --filter whetstone shortcuts page <out.html>` writes the viewer as one file,
without the last two buttons. It holds the game's models, so don't commit or share it.

The viewer's light and mist are by eye, thinner than the game's in places: judge
those from the game's pictures. An option is only in Whetstone once its numbers are in `SHORTCUTS`.
