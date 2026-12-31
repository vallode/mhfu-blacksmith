# Layered armor and weapon dyes

The [Wardrobe](items.md#wardrobe)'s dyes (`box.wardrobe`): R on a look wears it
and opens its dyes, a row for everything at once, one for the weapon and one a piece, each with a
color for its body and one for its trim. The weapon has only the trim's: its body
always keeps its own colors, so "Everything" leaves it alone on the body's side. × and □ step through them, △ puts the
piece's own back, L and R turn the hunter (on a disc with [Online
play](multiplayer.md), which finds them). They're Red, Orange, Yellow,
Green, Teal, Blue, Purple, Pink, White and Black.

A dye isn't laid over a piece. Each of its colors keeps its lightness, so the
shading and wear stay, and takes the dye's hue in the way the game's own armor
of that color has it. A piece's stray colors keep some of their distance from its
main one; a weapon's trim is measured against itself, not its body, and keeps
less, so it comes out in the dye picked. White and Black move the lightness too, every shade
keeping its place.

## In the game

Blob code, `blob/dyes.c` and the Wardrobe's own `blob/wardrobe.c`; what it
needs of a disc is found by `src/patches/dyes.ts`.

- An armor model's file holds one texture, 64 by 64 texels of 256 colors, and so
  does a weapon's. So a
  piece is dyed by rewriting those 256 once, after the game has loaded it
  (`rf_dye_palette`). Nothing is drawn differently, and it costs nothing after.
  The palette is 16-bit on most of the 3,197 armor models and 32-bit on 108; on 497
  and 56 of the 553 weapons'.
- Where the loaded pieces are (EU `*0x08A62C5C`; the offsets are the same on
  every disc): 48 slots, a hunter's from 8 times their number, legs 0, head 2,
  chest 3, arms 4, waist 5, weapon 6. A slot's state is a byte at +0x803D8 (3 is
  loaded), its data a pointer at +0x80258 and its file a u16 at +0x80408.
- Each frame `rf_dyes_frame` looks for a loaded piece whose dye isn't the one
  its look asks for. A dyed one is marked in the texture header's word at
  +0xC, which is 0 in every armor and weapon file: `0xD7E`, which of 24 kept palettes has
  the colors it came with, and its dye. Another file read there takes the mark
  with it. The colors it came with are kept to dye it again from those, or to
  put them back.
- At most two pieces are recolored a frame, so a press or a party's arrival
  doesn't drop one.
- A file that isn't the model the hunter is drawn with is left alone: a shop's
  preview is read into the same slot. A preview of the very piece worn has its
  dye.
- The dyes are a byte a part, the body's | the trim's << 4, in
  `rf_save_more`'s `wardrobe_dyes`, and the weapon's in `wardrobe_weapon_dyes`,
  added later, with only the trim's half ever set. A save and other hunters' discs hold these
  numbers, so a new dye goes at the end of the list.
- They're the look's, so a piece it leaves as it is, or that doesn't fit the
  hunter, is dyed all the same. So is the weapon held under a look with none, or
  with one of another type.
- Online, the look's `WRD1` is followed by `WRD2`: the hunter's ID (8 bytes),
  the five dyes, the weapon's and 2 spare bytes. The weapon's was a spare 0 before
  weapons had dyes, so either disc reads the other's. Discs before dyes ignore it. The server
  passes it on like the rest, and nobody is respawned for a dye.
- [Village ghosts](village-ghosts.md) get theirs in the equipment they're sent:
  where a slot's first decoration would be, the dye and then `0xDE`, which no
  decoration's ID reaches. They're told a dye once it has been left alone for 45
  frames, as the others read each piece again for it. The ghosts' cache holds the same piece in two dyes as
  two pieces, and draws one it has until the dye asked for is read
  (`hunt party village-dyes`).
- The color the game lets a player give some armor (the table row's byte
  +0x13) is applied as it's drawn, on top of a dye.

## Body and trim

Which of a model's 256 colors are its body is worked out beforehand, a bit a
color, in `src/dye-data.ts` (106 KB: the splits, an index by model, and the
colors of each hue by lightness, learned from the game's armor). No texture is in it.
`scripts/dyes/` makes it from an unpacked disc (`pnpm link:cache`):

- `split.ts` sorts a palette into eight groups of like color, and shares them
  out between body and trim. The body is the color the set's five pieces have
  most of between them, and a split runs along hard edges in the texture, so a
  highlight goes with what it lies on. A weapon has no set: its body is its own
  main color.
- `color.ts` learns each hue's colors from the game's armor (`learnRamps`), then
  keeps Red, Orange and Teal to their own hue and gives Teal more color
  (`tuneRamps`): the game's orange armor is nearly red, its teal nearly gray.
- `picks.json` has the ones a person chose instead, by model.
- `recolor.ts` is the dye itself. `blob/dyes.c` does the same in C, and
  `test/dyes.test.ts` holds the two together: **change both.**
- `armor.ts` finds each armor model's set, `weapons.ts` the weapons, `data.ts` writes the data, `page.ts` and
  `page/` are the tuning page.

## Adjusting them

    pnpm --filter whetstone dyes page ~/dye-tuning.html
    pnpm --filter whetstone dyes page ~/dye-tuning.html Rathalos Tigrex
    pnpm --filter whetstone dyes apply ~/Downloads/dye-picks.json
    pnpm --filter whetstone dyes area f/wst/f_wst184 0,28,53,36
    pnpm --filter whetstone dyes area weapon/we168 0,0,64,20
    pnpm --filter whetstone dyes build

1. `page` writes a page to open in a browser. It asks about the pieces and weapons most
   likely to be wrong, and shows a few splits of each, dyed as you choose. With names,
   it asks about those pieces only. A model already picked isn't asked about
   again.
2. Its Download picks button saves `dye-picks.json`. `apply` adds those to
   `picks.json` and builds the data. It lists the ones marked "None right".
3. For those, `area` makes the body whatever lies in parts of the texture (`x,y,width,height`, in texels).
4. After a change to `split.ts`, `build` alone. Then `pnpm --filter whetstone
test`, and `hunt compare box-layered-armor-dyes` for a picture.

**The page has the game's textures in it.** Keep it out of the repo (`page`
refuses a path in any git checkout) and don't upload it.

A new dye goes at the end of `DYES` in `scripts/dyes/color.ts`, after Black, and
in `recolor.ts`, `blob/dyes.h` (`DYE_COUNT`), `blob/dyes.c` and
`blob/wardrobe.c` (`dye_names`, `dye_rgb`). For another hue, the ramps in the
data and `hue_at` are by hue, 1 to 8 now: `dye_color` takes `dye - 1`, which
has to skip White and Black for it. A byte has room for 15.
