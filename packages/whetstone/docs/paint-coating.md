# Paint Coating primer

`weapons.paintPrimer` (`src/patches/primer.ts`, `blob/primer.c`) gives a Bow a
reason to carry Paint Coating past the first minute. Asked for on Discord.

- **Choosing Paint Coating loads it at once**, as Auto-Reload does for any
  coating. Passing it on the way to another costs nothing: as L is let go, the
  game puts back what was loaded if that's chosen again.
- **A paint hit marks the part it lands on**, arrow or slash, with a splat on
  its hide. A large monster has one mark, where the last paint landed; on the
  part marked already, its splat stays as it is.
- **The mark lasts 1660 frames (55 seconds)**, and painting again starts it
  over: as long as it takes to shoot 20 volleys at charge level 2, 20 being all
  the Poison, Paralysis or Sleep Coatings a pouch slot carries. The splat fades
  over the last four volleys' time (332 frames), to a quarter of its strength.
- **Every Poison, Paralysis or Sleep Coating to land there builds a third
  more**, any hunter's, to the nearest whole point: 6 builds 8. Not one the
  monster takes none of now (immune, or in it already).
- **The coating loaded before the paint is loaded again** once it has marked, the
  last Paint Coating too: that one empties the bow as it's shot, a few frames
  before it lands, and the game then chooses No Coating (`+0x686` is the slot
  past the pouch's: 24, or its size if it has more).

**What the game does** (EU addresses). Scrolling (0x088D8000) sets the hunter's
coating (`+0x55C`: 1 Power, 2 Poison, 3 Paralysis, 4 Sleep, 5 Close-range,
6 Paint) and asks has_skill for Auto-Reload (0xD9): with it the slot chosen
(`+0x686`) is loaded (`+0x5F6`), without it nothing is (0xFF). A quest's start
(0x09A65924) asks the same. The blob answers those two checks yes for Paint, and
for the coating going back in, which it loads with the game's own scroll. An
attack's coating is its seventh virtual function (`+0x18`). A volley takes one
coating as it's shot; a slash takes none.

A volley, measured in PPSSPPHeadless on EU, standing and shooting again as soon
as the bow allows: each charge level takes 30 frames, the shot 24 and its
recovery 22, so charge to charge is 83 frames at level 2 and 113 at level 3.

A frame's hits add each status to a counter of its own (sleep `+0x38C`,
poison `+0x390`, paralysis `+0x392`), which the monster's update adds to its
total (`+0x446`, `+0x388`, `+0x458`) and clears. The hit hook adds the attack's
third there, before the game's own; the status numbers and the hunt
statistics ask the primer whether a hit was primed (`rf_primed`).

**The splat** is drawn by [Monster wounds](monsters.md#monster-wounds), in the
hide's own UVs as a wound is, so it bends and moves with it: with that off
there's no splat. It's drawn twice, so the hide's grain and light show through:
a thin pink glaze by its alpha, which is what shows on dark hide, then a tint,
twice its product with what's there. Its box starts just under the hide it's
on, so a mirrored texture (Rathalos' head) doesn't show it on the far side too.
It's 1.6 times its part's radius
across, within 100 and 170 units, so it fits a slim limb. Two monsters at most
show one, in the hunter's area. It's on the side the painter stood; painted
out of sight, on the side that faces the camera as it's first drawn. With no
room left for both its coats that frame it has the glaze alone.

**Online** the console that runs the monster builds its status, so its marks
decide; the others follow the same hits for their splats and numbers. On a
monster run by a game without the option, nothing builds more, though the
shooter's own numbers and hunt statistics still count the third. A mark isn't
sent: a console sees no hits in an area its own hunter isn't in, so when a
monster painted there comes to that hunter's area and their console takes it
over, nothing builds more until it's painted again.

Seen in PPSSPPHeadless on EU, against Akantor with a Bow: Paint loads the frame
it's chosen and no other coating does, the earlier coating is back a frame after
the hit, and an arrow's 6 of poison, paralysis or sleep is 8 on the mark.
