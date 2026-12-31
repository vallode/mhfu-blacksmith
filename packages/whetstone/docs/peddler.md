# The Peddling Granny

## Peddler sells everything

`village.peddlerStock` (on; off in randomfu): the Peddling Granny sells the
items of all five of her stocks at once: 76, on 10 pages, today's stock first
and then the rest, each item once. On her sale days, with yellow or black
[straps](#peddlers-strap-colors), today's items are half price and the others
aren't, so nothing costs less than on the disc and what she says ("I'm sellin'
em half off") still holds. Those have a yellow `-50%` by
their price in Buy and Buy to Item Box, greyed or not. On the other days today's stock is only what's first.
No item waits for the story, as none does on the disc. Stock 1 is there with
[`village.downloadBonuses`](download-bonuses.md), on FUComplete, once the player
has downloaded it, or while it's today's.

SELECT in Buy and Buy to Item Box opens a list: All, then the kinds of items
she sells, the [Item filters](item-box.md#item-filters)' own (`blob/item-kinds.h`).
A kind stays while Buy is open. What she offers is under the window that says
what to pick, by SELECT's icon.

What it found (`lobby_task.ovl`, EU; the US, JP and FUC discs have the same
code elsewhere, and the same five lists and prices; `src/patches/peddler-stock.ts`):

- Her shop is the item shops' screen. It gets her list (0x09A802C0, one call)
  as it opens and makes rows from it (0x09A7EF38, room for 1,261) each time Buy
  opens or something is bought, so the blob's list and its filter need nothing
  else changed.
- She sells at half price while the save's byte is 3 or 4, stocks 4 and 5
  (0x09A7FCD8), whatever the item, and no other item shop does. Both places
  that ask, for a row's price and for what the hunter can afford, have the item
  in `$s2`, so the blob answers by item. No item sells for more than half its
  price.
- A row is 16 bytes: its price, its name, whether it's greyed (`+8`) and its item
  (`+0xC`). The list's draw (0x09A81120) prints eight, 16 apart from y 48, the
  name from x 280 and the price from 404 as `%7dz`, on every disc. Names take
  16 columns at most in any language and her half prices three digits, which
  leaves 392 to 432 for the `-50%`.
- The list's frame (0x09A7EB70) reads the buttons itself and uses SELECT only in
  Sell, to sort.
- **FUComplete** has the game's five stocks and prices, and no longer list: it
  unlocks stock 1, as `village.downloadBonuses` does. Worms are in stock 4 alone
  on every disc (and always in the village store, at full price).

## Peddler's strap colors

`village.peddlerStraps`: the straps of the Peddling Granny's backpack are a
color for the stock she has (`blob/peddler-pack.c`,
`src/patches/peddler-pack.ts`, a call of hook 8 and the pad hook). The Felyne
Granny, whose backpack comes from the same file, keeps the disc's straps.

| Stock | Band   | Edges, stitches | Items | Only it sells (of her five)                      |
| ----: | ------ | --------------- | ----: | ------------------------------------------------ |
|     1 | white  | pale blue, sky  |    53 | Raw Meat, Flashbug, Shock Trap, Kelbi Horn       |
|     2 | red    | orange, gold    |    31 |                                                  |
|     3 | blue   | navy, sky       |    31 | Bomb Material, Dragon S                          |
|     4 | yellow | ochre, red      |    27 | Hot Pepper, bait bugs, Small and Large Barrel    |
|     5 | black  | dark grey, rose |    27 | traps, barrel bombs, pickaxes, bug nets and more |

Stocks 4 and 5, yellow and black, are half price.

The colors are one set for everyone, whatever `mods.colourBlind` is. Each two
bands are 12 or more apart in OKLab (× 100) to normal, protan, deutan and
tritan vision (Machado et al. 2009), as colour-blind mode's own colors are. So
are the whole straps averaged over their texels, as they blend from a
distance: 14 at the closest on the EU disc (red and yellow, deutan).

What it found (EU addresses):

- Her stock is the byte at the save's `+0x44BD`, 0 to 4, an index into her
  shop's lists (`lobby_task.ovl` 0x09A802C0, which reads 5 and up as 1). The
  EBOOT's 0x08856B24 rolls it: 2 to 5, or any of the five while bit 0x1000 of
  the save's word at `+0x6ADF8` is set, stock 1 the first time. That bit is a
  download, which [`village.downloadBonuses`](download-bonuses.md) (on by
  default) has the game read as set.
- Her model is DATA.BIN file 5388, read into slot 0x11 of the town's model
  loader (0x09ADB410; the global at 0x09A4F0D0 points to it, slots of 12
  bytes, the buffer at `+4`). Entry 2 of its `.pac` is her textures; image 5
  covers the backpack alone, a 64×64 8-bit image with a 16-bit palette, and
  the shoulder straps are its texels 9-15 across, 1-31 down.
- The weave uses 18 of the straps' palette entries and none are spare, so
  when the disc is patched the closest other colors are merged to free as
  many, and the straps get copies. Five palettes then color the straps' entries
  alone. The disc's weave has three parts, the middle stitches
  (texel column 12), the red edge stitching and the teal band, and each stock has
  a color for each, every entry keeping its lightness and alpha.
- Both grannies' model is that file, so it is left as it is. A person's setup
  (0x09ADB550, one call for the town's people, 0x09ABB6E4) gives each their
  own texture descriptors at `+0x74`, 8 GE command words an image, drawn from
  the file in place. Their `+0x480` says who they are (the Peddling Granny 4,
  the Felyne Granny 5) and `+0x1E8` which model file. The blob points the
  Peddling Granny's backpack descriptor at its own pixels and palette.
