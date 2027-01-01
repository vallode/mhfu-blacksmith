# Monsters following the hunter

How Dire monsters (`blob/elite.c`) and the Hunter's Pact's
[Hunted](pact-monsters.md#hunted) follow the hunter from area to area, over
`blob/chase.c` and `src/patches/chase.ts`. What the game does by itself is in
[Monster AI](monster-ai.md). Addresses are EU `game_task`.

## Finding the way

Dire monsters hook both ops directly (`op_call` in `blob/chase.c`), the Hunted pact
only op `3F`, as it rewrites a named area itself (`pursue`,
`blob/pact-hunted.c`): a BFS over `walks` or `moves` checks whether the
hunter's area is reachable for that species and finds the shortest first hop.
For op `3F`, the operand is rewritten to that 1-hop neighbour (even when the
script passes `0xFFFF` for nearest exit, as the dromes and Kirin do); for op
`06` mode 3, `+0x53E` (`CAME_FROM`) is cleared and the hunter's area is passed
directly, and a Dire monster is then kept on the shortest way there as it flies
([In flight](#in-flight)).
Unreachable areas (Base Camp, caves, or areas outside the species' movement
graph) aren't chased into and don't cut `+0x550`, keeping the Dire monster engaged
until the hunter returns to a reachable area.

While they're together and engaged, a Dire monster's `+0x550` is held at 90 or more,
so its area time never runs out mid-fight; one the game set to 0 is left to go.
One actively on its way out when they meet (an in-progress op `3F` path with
mode 9 and `+0x4FC` non-zero, or op `06` mode 3 with a valid `+0x2E0` other
than its own area — never a stale `0xFFFF` left by `3F FF FF`) is [turned
back](#turned-back), once a meeting (not while it's in a trap or an ailment, or
wounded enough to limp). On foot that's by resetting its AI to state 0
(matching the game's own reset at 0x09AC8A78, clearing `+0x4C1`, `+0x520`,
`+0x4FC`, `+0x506`, `+0x50A`, `+0x540` and setting `+0x2E0` to its own area and
`+0x550` to 90). State 0 is every species' root dispatcher; state 2 is unaware
roaming on the dromes (which walks to the middle of the arena and runs `3F`
out) and empty on Bulldrome. One that walked off from the hunter, who stayed in
the area they fought in, waits 10 s there (not 2) before going back for them. A
limping monster (`+0x546`) is left to the game, held and followed neither, and
a nest-limping species (`emChunk` `+0x1A8` non-null) that has limped into its
nest stays there while still at or below its limp HP so it isn't lured out only
to limp straight back.

## In flight

A flight by op `06` mode 3 (Congalala's leap is one: actions 2/8, 2/11 and 2/9)
ends where the area it's coming to (`+0x2E0`) is its goal (`+0x540`). Short of
that the game takes it into that area in the air and on to another, which
0x09ACFFD0 picks: the goal if it's next door, else whichever neighbour lies most
its way, but never the one it came from (`+0x53E`).

So `rf_chase_redirect` changes both as the hunter moves, or where the script had
it set off elsewhere (the roaming op `17` isn't hooked): the next area to the
first on the shortest way through `walks`, as the map has it by day or night,
and the goal to the hunter's. With the goal alone changed, a Dire Congalala in
the Jungle setting off the wrong way flew right round the map, 40 s in the air,
to a hunter in the area it had left. With the hunter always in the area it had
last left, it never landed: 2 minutes of it, until the run ended, in 8 runs of 8
headless on the EU disc, against 18 s at most in 4 since. Yian Kut-Ku did the
same. The game never does by itself, as its scripts name the area next door.

Online only the console that runs it does this, and the others aren't told at
once: they have it bound for the old area until the next action starts, which
is as it crosses. Their copy then goes to the area the packet has: between two
linked games on the EU disc, 0.1 s after the running one, as any crossing.

## Turned back

A hunter who steps out for a few seconds, or runs after a monster, comes back
as it's setting off after them. Let go on, it was out before it could turn: the
two crossed again and again, for as long as the hunter kept going after it. So
one on its way out of the hunter's area is turned back (`rf_chase_recall`), a
Hunted one each time, a Dire monster once a meeting:

- By op `3F`, on foot or underground, its AI goes back to state 0 after the
  step it's at. Some (Daimyo Hermitaur, Shogun Ceanataur; not Gravios) walk by
  action group 2, the one flyers fly by, so `rf_chase_busy`, which takes it for
  flight, isn't asked. None seen takes to the air by op `3F`.
- By op `06` mode 3 in the air, taking off or landing, it needs a route to come
  down by, so its script is left alone and the route's areas (`+0x504`,
  `+0x508`, `+0x2E0`, `+0x540`) become its own. It flies on to the map's edge,
  comes in again and lands: 4 to 28 s, watched live. The game clears `+0x540`
  as it comes in, so until then it tells the flight is a turned one, and a
  Dire monster whose hunter has gone again is sent straight on after them. One brought
  down before it had turned decides afresh. The slide back over a floor
  (`rf_monster_to_floor`) waits for as long as it flies by op `06` mode 3.
  Online, see [where a flight is headed](monster-ai.md#where-a-flight-is-headed).

One a Dung Bomb is driving out isn't turned back, nor made to decide afresh in
the hunter's area (`rf_dung_drives`, `blob/dung.c`), even by a hunter who has
hit it since: its area time is run out every frame until it has left.

Run headless on the EU disc over 14 species, a hunter going after a Hunted
monster 5 to 20 s behind it: it walked out on them 19 times in 51 before, and
never since.

## Held while aware

A monster aware of hunters (`+0x4B9` is 1) with none of them in its area is
held where it stands: each frame EU 0x09AD4FC0 puts its position back to the
frame before's (`+0x210` over `+0x200`), so it walks on the spot and never
reaches its exit. The `game_task` update calls it from 5 places and the
species' overlays from 13 more; flyers in the air aren't held. Found with a
logging breakpoint on a drome's position: poked aware or engaged from another
area, it stood in 2 or 3 places over 40 s, against about 200 left alone. The
game never needs a monster to walk to a hunter it has lost, but a chase does.
So `src/patches/chase.ts` rewrites the test of `+0x4B9` at 0x09AD501C, in
place, to leave alone a monster whose `+0x747` is 2 or 3 (`MONSTER_FOLLOWS`), a
byte no code on the disc reads or writes. Dire monsters and Hunted monsters set it
each frame they follow (2), and `blob/monsters.c` clears it before they do. One
that followed and no longer does is still aware for up to a minute, so
`blob/monsters.c` marks it too (3) until it isn't, and goes about its own
business instead of walking on the spot.

## Called to follow

The dromes, Blangonga, Bulldrome, Diablos and Monoblos never leave on their
area time once aware, only on a call to move on
([Hunted](pact-monsters.md#hunted) has the details). So a Dire monster of one of them
is called too, once its linger is over and its area time out, at priority 0xFD:
over any call of the game's (0x90 at most), under Hunted's hold (0xFF) and
Bulldrome Stand's (0xFE). The call is taken back when it's with the hunter,
limping, out of reach, down or no longer engaged. The script that answers a
call forgets the hunter as the monster leaves (`+0x4B9` and `+0x503` are 0 as
it arrives, seen live on a Blangonga), so for 60 frames after a called Dire monster
arrives, `remember` (`blob/elite.c`) has it notice them again, once, and decide
afresh. One that loses them before it's out of the area, as to a Dung Bomb, has
lost them.
