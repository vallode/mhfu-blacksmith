# The Item Box

## Put all

`pouch.putAll`: standing at the house's Item Box (or the one outside it in
Pokke Village), its prompt ("□ :Open Item Box") gets a second line,
"△ :Put all in Item Box", while the item pouch holds anything. △ puts
everything in the pouch in the Item Box, every slot with [more pouch
slots](pouch-slots.md) too, as far as the box has room: a stack that doesn't
all fit keeps what's left, and an item the box can't take stays. With an
[Item Set](items.md#item-sets) chosen (the one last loaded or registered,
until it's deleted), △ loads that set again instead: what the set doesn't
hold goes to the box and its items are topped up from it, and the line
shows while the pouch is empty too. For a moment the line then says what
happened ("Put 17 items in the Item Box.", "Set 1 Loaded."), lined up
under the game's text, and both banners are as wide as the longer line.
The farm's box keeps △ for [Harvest all](items.md#harvest-all). It's blob
code (`blob/put-all.c`) on one call of the START menu's hook, so it goes in
with the START menu entry.

What it found (the EBOOT, EU; the US, JP and FUC discs have the same code
elsewhere, which `src/patches/put-all.ts` finds with Harvest all's finder):

- The house's Item Box is interaction point type 6, and the box outside the
  house in the village is the same type. The prompt's switch draws its case
  as the farm box's (type 7, [Harvest all](items.md#harvest-all)) with its
  own text: it prints the button's " :" and the text, then looks the text
  up again, and the shared tail measures that for the banner's width and
  draws the banner and the button. Hook 8 takes that last lookup. Whatever
  it returns only sets the first banner's width, so the blob gives it the
  longer of the two lines.
- On FUComplete's EBOOT, types 6 and 7 jump to one case, so the house box
  and the farm box share that lookup's call. Harvest all, numbered first,
  takes it, and leaves it alone away from the farm; the blob then knows it
  by Harvest all's site and tells the house box by the point's type (the
  hunter's `+0x554` is the point it's prompted for, and its `u16` at `+2`
  the type). The blob checks the type on every disc.
- The pouch goes in with the game's `add_to_box(save, item, amount, slot)`
  ([Send All to Item Box](quests.md#send-all-to-item-box)'s), which stacks onto
  the box's stacks first and gives back what didn't fit, after the game's
  `can_store` check. Then the item bar is refreshed, as Put In does.
