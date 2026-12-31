# When the HUD shows

`hud.show`, and the START menu's **HUD display** tab, say when the quest's HUD
shows: `always`, as in the game, each part as it's needed (`auto`), or only
while L is `held` (HOLD L). L brings every part back, in either of the last two.
A hidden part slides off the screen in 6 frames and back in as many.

The tab's first row, **Whole HUD**, is every part's. The parts under it are grey
while they follow it, and one that's changed is lit and keeps its own choice
whatever the whole HUD's becomes. Setting it back to the whole HUD's lets it
follow again. The save keeps 0 for a part that follows.

`blob/hud-show.c` decides, and `blob/ratio.c`, which already has the HUD's
calls for its [size](hud.md#hud-size), moves what they draw.

- The game goes on drawing a hidden part, off the screen, so everything its
  routine counts and clears while it draws is kept. Nothing is skipped.
- How far it goes is worked out from the screen's edge on the screen ratio
  shown, past HUD width, HUD at edges and HUD size, so it's off every screen.
- L counts once it's been held for 10 pad frames, a third of a second, as the
  [horn songs](hud.md#horn-songs) and [buff timers](buff-timers.md) do: a tap
  turns the camera.
- The START menu takes the minimap's and the item bar's place while it's open,
  as in the game.

## Health and stamina

The two bars and the clock beside them, as one. AUTO shows
them while health or stamina is below its most, or the hunter is poisoned, and
for 3 seconds after, or after either's most changes. The
[lost stamina](hud.md#lost-stamina) track goes with them.

## Sharpness and ammo

AUTO shows the sharpness once it's below the colour the
weapon has when it's full, by the game's own levels (EU 0x088DAB94), and for 3
seconds after it's whetted. The same routine
draws a bowgun's shots, a bow's coatings, a Gunlance's shells, a Hunting Horn's
notes and a Long Sword's spirit gauge, so with one of those it also shows while
the weapon is out: the hunter's `+0x410` bit 3, set from the draw to the sheathe,
which the game's own dash asks. (The action group, `+0x298`, is 0 with the weapon
out too, except in a swing.) The loaded shots drawn in a bowgun's scope never hide.

## Names and buffs

The name plates in the top left corner, with their ailments, buffs
and horn songs; the names over other hunters' heads aren't part of it. AUTO
shows them during an ailment, for 4 seconds after a buff or a song starts or
ends, while one is in its last 10 seconds ([buff timers](buff-timers.md)), and
while another hunter or a Comrade is under half health. A Comrade's health lines
and [the plates of hunters who lost connection](hunt-rejoin.md) go with them.

The panel's routine draws the clock (EU 0x0883FA60), the bars (0x0883FA68, the
HUD hook), the sharpness (0x0883FA70) and the plates (0x0883FA78) in a row.
`blob/ratio.c` has the first and last by their calls, and starts the sharpness's
part as the hook ends. What features draw from the hook itself stays in place.

## The minimap

AUTO shows it for 5 seconds as the hunter comes into an
area, and for 4 when a monster the map shows gets its mark or moves to another
area. That's the map's own test (EU 0x08844578, which only reads), so a mark
from a Paintball or a skill both count. The Guild perks Sighting and Tracks
answer at the map's own calls, not in that test, so `rf_perks_on_map` is asked
too, and a monster the Hunter's Pact's
[Cloaked](pact-monsters.md#cloaked) hides isn't given away. A marked monster
fighting in the hunter's area doesn't hold the map there: it would be up for the
whole fight.

The minimap has two calls. The one at EU 0x0883FBB4, for when the HUD's `+0x604`
is set, draws it with nothing else and is left alone.

## The item bar

It comes in with the game's own item select (the hunter's
`+0x614` bit 0), so at L's first frame, not after the third of a second: the
list is there to pick from at once. After a tap it goes straight back. AUTO also shows it for 2.5 seconds when the item in hand,
or how many of it there are, changes (the slot at the hunter's `+0x648`).

The open list's arrows are drawn a layer up, by a call that draws the supply
box too (EU 0x0883FD44). The game sets bit 1 of the HUD's `+0x528` as it draws
the open list and draws the arrows by it, so only then does what that call
draws move with the bar.

## The item bar's place

`hud.itemBarPlace` (**Item bar position**, on the HUD tab): `middle` puts the bar's middle, 392
of the 480 across, on the screen's. A phone's touch buttons cover the right
corner. The [monster health](hud.md#monster-health) gauge, along the same edge,
is under it, as it is under the bar in the corner. The bar keeps the middle
whatever else is there: a Hunting Horn's [song list](hud.md#horn-songs), which L
opens too, is drawn narrower to end before it, and the wishlist's pickup notice
goes over it.

A gunner's bar is taller: the shots or coatings in hand are over it, from y 184
rather than 200, and with L a list of them, from 122. A hidden bar slides that
much further, and the notice sits over the shots. There's no room for it over
the list, nor beside a Hunting Horn's songs, wherever the bar is: it waits for
either to close, and its time with it.

The shots drawn under a bowgun's scope (y 195 to 209) would be behind that bar,
so they go up over it: between it and the cross on a smaller HUD, over the cross
at full size or with the list open. The same routine (EU 0x088428EC) prints
RELOAD or LOADING on the cross while there's nothing to fire: no shots in the gun
(hunter `+0x67c`), none left to load (`+0x646`), or a reload playing (motions
1404, 1422 and 1423). The signs stay there.

## Testing it

`hunt party hud-display` ([Parties](hunting-bugs.md)) puts a hunter on each setting in one
quest, and hurts one of them.
