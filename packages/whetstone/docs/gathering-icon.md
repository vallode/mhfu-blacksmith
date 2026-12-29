# Gathering icon

`hud.gatherIcon` (on; START → Whetstone → HUD → Gathering icon, kept in the
save data's `gather_icon`): with [Guild perks](guild-perks.md) (`guild.perks`) on, whether or not any perk is owned, an
icon for the spot the hunter stands in (by hand, the point's likeliest item: a herb, mushroom, berry, Dung, Stone and so on, and a Bone for any bone pile; a pickaxe, net or Worm at a mining or bug point or fishing spot) and the
button that gathers there show over their head (the gather cue in the code): ○ by hand, and at a mining
or bug point or a fishing spot ○ with [Easier gathering](items.md#easier-gathering)
and □ without it. There the button is left out while no pickaxe, net
(a kit's counts) or bait is carried, a Frog only for □. A ○ cue isn't shown
while a carve is in reach, as ○ carves there. What it goes by (EU
addresses):

- The game takes the first of the area's nodes the hunter stands in, in list
  order, and gathers nothing there once its count is 0 (the check, `game_task`
  0x09A6F390, and the gather, 0x09AAAA40).
- ○ (a hand gather) and □ (the tool or bait in hand) both reach use-at-spot,
  0x09AA6D70, from the sheathed actions (`hunter+0x298` 0) that the
  dispatcher at 0x09A9A8E0 sends to 0x09AA5170 or 0x09AA9148; a hand gather
  also wants `hunter+0x48C` bit 0x100 clear. The cue shows only then. Only
  □ mines, nets or fishes there, unless Easier gathering makes ○ do it.
- ○ carves before it gathers when the game's carve test finds a carve in
  reach and that bit is clear ([Easier gathering](items.md#easier-gathering)
  has the addresses); □ never carves. The cue asks the same test
  (`src/patches/carve.ts`); without it, a note, and the ○ cue shows by a
  carve.
- Fishing spots are the stage's action zones of kind 0x17, asked of the
  game's own test (0x09AA6A18) once the stage manager it follows
  (0x09A4F060) is there.
- Its hexagon is drawn into the HUD sheet as five 30×6 strips on places that
  are clear on the EU, US and FUC discs and in their sprite tables
  (`src/patches/gather-cue-art.ts`). Without the Vitals track's sprite
  routine the cue is the bare icon; without damage numbers' projection it
  isn't shown, and the build says so.
- It's see-through (alpha 0xA0), so it doesn't hide a monster behind the
  hunter. The icon's routine takes an alpha; the hexagon and button are
  drawn with the sprite routine the item icon uses (EU 0x0882C11C,
  `sprite(hud, x, y, w, h, r, g, b, [sp] alpha, [sp] sprite)`, on the same
  sheet as the stretched one), found from the icon
  (`src/patches/hud-text.ts`). Without it they stay opaque.
