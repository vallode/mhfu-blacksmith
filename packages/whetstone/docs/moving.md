# Moving around

## Sprint

`hunter.sprint` (on by default): in a quest, holding R with the weapon away
while no large monster has spotted you is a sprint, so there's less reason
to fast-forward the emulator to the monster. It's the game's own dash,
played faster: the same lean-forward run, its rate raised from 2.5 to 3.25
(the motion 1.625 times as fast as the run's), so the legs keep pace with
the ground it covers. That's about 1.25 times the dash and 1.9 times the run
(EU, the first area of a quest, once up to speed: 29.2 a frame, against the
dash's 23.7 and the run's 15.3). The moment a living, uncaptured large
monster in your area is engaged with you, or a siege monster is there, the
dash is the game's again, from the next frame. It costs stamina as the dash
does, about 16 a second. Running without R is the game's run. Town has no
dash, so it's left as it is. With the Guild perk Sprinter
([Guild perks](guild-perks.md)) the dash's 3.125 sprints at 4.0625: each
1.3 times as fast.

It's blob code (`blob/sprint.c`) on one of hook 8's calls, the dash's, in a
quest only; the window doesn't switch it. Every hunter's dash makes the
call and is judged by their own engagement bit (`MONSTER_ENGAGED`), so each
console moves the others as they move themselves online. Not yet seen with
two consoles.

What it found (the EBOOT and `game_task.ovl`, EU; the patch finds the dash
on each disc with Sprinter's finder):

- The stick alone runs: group 0's action 1 (also 36, the run straight after
  sheathing) playing `plcom_tbl`'s motion 3 (78 frames, its loop from frame 30) at the rate 2.0. R held is the dash, action 31 (EU 0x09A9E188): the
  same motion, its rate set to 2.5 every frame by four `lui $v0, 0x4020`
  (`+0x3C`, `+0x80`, `+0xAC`, `+0xD8`) and stored at `+0x94` and `+0xD4`,
  and a constant step of 5.0 a frame along the hunter's facing from two
  `lui $v1, 0x40A0` (`+0x1EC`, `+0x22C`). The hunter is in `$s1` throughout.
- Every frame after its first, right after storing its rates, the dash calls
  EU 0x09A6A380 with the hunter in `$a0` and -1 in `$a1` (`+0xE8`), before
  the animator reads them. Rates raised there hold: headless, with that call
  going through a stub that stores 3.25 first, the dash covered 29.2 a
  frame, as with the code's own constant at 3.25.
- A quest run covers ground with the motion's rate: each 0.5 of rate added
  to the dash is about 3.3 a frame (3.0 gives 27.0, 3.25 29.2, 3.5 31.6),
  with the legs keeping pace; the step is a slide on top, left at 5.0.
- The dash takes stamina (`+0x55A`) as it goes, about 11 in 0.7 seconds.
- In the `eu-quest-monster` savestate the Kut-Ku in the hunter's area has
  the hunter's bit in `+0x503`: the dash there is the game's.
- `plcom_tbl` has one other run: motion 38 (32 frames, upright with the arms
  pumping), the run from a monster: the dash (31) turns into action 32 (EU
  0x09A9E590) when one is after the hunter (`+0x111C` bit `0x100`) and not
  within 45 degrees of ahead, and back into 70, the dash's code again. 69 is
  32 taken up again, and 34, motion 39, the tired dash, below 76 of stamina.
  Sprint used motion 38 once, on the stick
  run out of a fight; it looks like running away, so it isn't used. The bank's
  other looping motions of group 0 (5, 10, 37, 49, 52, 53, 59) are
  walks, carries and crouches; 34 and 35 are the climb
  ([Faster climbing](#faster-climbing)).
- Town has nothing to use: the local hunter only walks (action 1, motion
  0x40 in the village, 2 in the Gathering Hall), and town's motion 0x27,
  which the follow code plays for remote hunters (`lobby_task` EU
  0x09AAE308), is a tired stagger, not a run.

## Climb by running

`hunter.autoClimb` (on by default): running or dashing into a ledge, ivy or a
vine with the weapon away climbs it, as pressing ○ there does. Running along a
wall of ivy doesn't: it has to be in front of the hunter. Whichever way
on the screen the hunter ran in, holding the stick that way goes on up the ivy
and over the top, until it's let go; from then on up and down on the screen climb, as in the game.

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
