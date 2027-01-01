# Dire monsters' scars

A [Dire monster](monsters.md#dire-monsters) of a species listed here has marks
made by hand for it, over the very faint purple sheen they all have:

| Monster | Its scars                                                                                                                                                                                                                                                                                                        |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Diablos | Old wounds, all healed: its left horn is snapped off halfway; a rival's horn went right through the right of its frill, and another into its right flank and up its shell                                                                                                                                        |
| Khezu   | Its wings are in shreds, raw at the edges, each side torn its own way                                                                                                                                                                                                                                            |
| Tigrex  | An old fighter, all of it healed: a cut from brow to lip through its left eye, blind white since; three claws' marks across its left flank; cuts on the right of its neck, its right thigh and arm and its tail; its right hand's middle claw and the big spine on its left shoulder broken off; torn wing skins |

They come with `elites.enabled` and are drawn by the code that draws
[Monster wounds](monsters.md#monster-wounds), so with `monsterAi.wounds` off
there are none. They're looks only, and stay on the carcass. A monster both
wounded and scarred shows both.

## In the game

`blob/dire.c`, with what it needs of a disc found by `src/patches/dire.ts`.

- A monster's texture is 128 by 128 texels of 256 colors. The scarred texels get up
  to 48 entries of the palette for themselves, freed by moving the few texels
  that used them to the nearest color left. The game's own palette keeps the hide's
  colors in those entries, so another of the species in the same quest looks as it
  always did, and a Dire one is drawn with a copy of the palette that has the scar's.
- A hole is a color with no alpha at all: the game draws a texel with any.
- Both sides of a body share their texels. The wings are drawn a side at a time, told
  apart by the side their first vertex is on, so each side takes a palette of its
  own. Tigrex's head is one draw for both sides, so a patch draws the scarred side's
  triangles again just after it, with the same bones. The cuts on its body, legs and
  tail are patches too.
- A part broken off (`snap`) is its draw made again without those triangles, plus one on
  points it has that closes the stump. That patch goes in the draw's place (`REPLACES`).
- A hole in a draw both sides share (Diablos's frill): the draw's own side, that of
  its first vertex, has a look with the hole, on both sides, and a patch draws the other
  side whole again.
- A patch's corners are a byte each, counted from a multiple of 16 in a draw of more than
  256 vertices.
- What a player breaks needs nothing more, if ours is in the draw the game stops showing
  for its own stump: it draws a hidden part with a material of no alpha, and a patch
  or a remade draw has the same. Diablos's horns are such draws (its head's flinch count,
  `+0x5B2`: 1 breaks the right, 2 the left too). Its marks are all off the tail.
- `blob/wounds.c` wraps the monster's draw for the frame, and the palettes and patches
  go in among the commands the game made. A wound or a splat of paint draws those commands
  again and skips the patches (`DIRE_BEGIN` to `DIRE_END`).
- The texture is changed once in memory, as the monster is first drawn, and only if its
  checksum is that of the texture the scars were made for. If the game loads the
  texture again, it's done again. The disc's own file is never changed.
- Two species can be scarred at once. A third in the same quest is a Dire monster with
  no scars.
- Each species is a page of 5 to 12 KB that stays on the disc
  ([Tables read from the disc](code-loader.md)), read when one is in the quest.

A texture pack in PPSSPP finds its textures by their contents, so it doesn't
replace a scarred one.

## Adding a species

The marks are drawn onto the model by code, in the model's own units, so a cut
runs on over the seams of the texture. Each species is a file in `scripts/dire/` (`tigrex.ts`), listed in
`skins.ts`, and its tools are in `marks.ts` and `scar.ts`: `stroke` is a rough
line of varying width, `tear` cuts a wing's skin, `healed` draws old cuts, `snap` breaks a part off, and `mix` tints.

1. Write `scripts/dire/<name>.ts` and add it to `SKINS`. It needs the unpacked disc (`pnpm link:cache`).
2. `pnpm --filter whetstone dire preview <folder>` draws it from above and from each
   side without the game. The pictures are the game's art: keep them out of the repo.
3. `pnpm --filter whetstone dire build` writes `src/dire-data.ts`. It stops if a
   texture isn't the kind above or two draws can't be told apart.
   After a merge that conflicts in that file, build it again.
4. Add it to the table above, then look at it in the game: a
   draw that's shaped differently there is only seen there.
