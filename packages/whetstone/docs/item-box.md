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

## Combine by result

`pouch.combineList`: the item pouch's Combine (START, in town and on a quest)
and the Item Box's Combine Items open on a list of everything that can be made
right now, from the pouch or from the box, in the Combo List's order. The card
beside it has how many of the result are held (with the pouch's limit in the
pouch), the chance, how many it makes, and both materials with how many are
held; the item's description is under it, or at the box above it. Left and
right turn the pages. The confirm button goes to the game's own "Combine?"
with both ingredients picked, where [Bulk combine](items.md#bulk-combine)'s
count is as ever; going back returns to the list, on the same row, or the one
after it with an ingredient gone. Running out only has "Combine?" refuse, as in
the game, so confirm pressed once too often never combines the next row.

△ goes to the game's picking of two ingredients ("By material"), with its sort
and [Item filters](#item-filters), and back ("By result", beside the game's own
"SELECT Sort"). The last one used
opens next time (`combine_by_item` in `rf_save_data`).

The rules are the game's:

- A recipe that needs alchemy is only listed for a hunter who has the Alchemy
  skill or the Alchemy Guide.
- The chance is the game's own, with the Books of Combos carried and the
  combining skills.
- A combination that hasn't been made yet has its chance, amount and
  description unknown, as in the Combo List. Its name shows, as the list
  would be no use without it.
- A result with no room for it (its limit is carried, no slot is free, the box
  is full) is grey, with its amount in red, and refused. No free slot is fine
  when combining takes the last item of an ingredient's slot. From the pouch,
  one that hasn't been made yet can always be tried, as in the game.

It's blob code (`blob/combine-list.c`) on hook 8's calls of both Combines' run
and draw, before Item filters and Bulk combine, which take the same calls: it
handles them only while its list is up. Confirm fills in what the game's second
pick would (the slots, items, recipe and shown result) and sets the step that
asks "Combine?", which finds the ingredients again by item each frame, so all
from there is the game's. The help bar is put in the Combo List's place
meanwhile (`+0x528` bit 0x800, for the Combine's 0x200).

What it found (`src/patches/combine-list.ts` has the addresses): `combine()`
starts by finding the pair's recipe, which applies the alchemy rule, and then
its rate; the list asks both itself. A recipe's byte 6 is its bit in the
save's `+0x446C` once it has been made. The Combo List's order is a table of
172 pairs. Only pairs with both items held are looked up, once a frame. On a
disc whose Item Box Combine doesn't match, only the pouch's gets the list.

## Item filters

`box.itemFilters`: SELECT in the Item Box's Take Out Item, Combine Items (while
its materials are picked: △ from [Combine by result](#combine-by-result)'s
list) and Sell Item opens a list in the game's own window, as [Favorite
equipment](items.md#favorite-equipment)'s does over the equipment: Sort, which
asks how to sort as SELECT did, is where the cursor starts, and clears a
filter, then Consumables, Tools, Ammo & Coatings, Plants, Ores & Spheres, Fish
& Bugs, Monster Parts, Jewels, Coins & Tickets and Other. Each shows only
those items, packed from the first cell in box order; the d-pad moves through
them and L and R turn their pages, round from the last to the first, which the
page number counts. The filter's
name is under the window that says what to pick, or under the materials in
Combine Items, which keeps the filter for its second item. It goes when the
row is left, or Sell goes back to its choice of Items or Equipment. A kind the box has none of is refused, and one emptied goes back
to showing everything. Arrange Items keeps SELECT for Sort, since it's about
where items are.

The kinds (`blob/item-kinds.h`, which [the Peddling Granny](peddler.md#peddler-sells-everything)
shares) are by item ID, the [Item List](item-list.md)'s categories with the
small ones put together: Ores & Spheres is its Ores & Shells and Armor Spheres,
Fish & Bugs its Fish and Insects with the live bait it has in Tools (Cricket,
Worm, Firefly and Frog),
Monster Parts all from Common Parts to Elder Dragons, and Other its Relics,
Quest Items, Treasures and Books. It's blob code (`blob/item-filters.c`) on the
START menu's hook (calls in `lobby_task`) and the pad hook, so it goes in with
the START menu entry. It filters as Favorite equipment does: the game's cursor
stays the box slot under the blob's, which follows that slot when a combine
empties or fills one before it, and the page's slots hold the filtered
items for the grid's draw only. It changes the buttons a row's frame gets and
leaves the call itself to the game, [Bulk combine](items.md#bulk-combine) or
Favorite equipment.

What it found (`lobby_task.ovl`, EU; the US, JP and FUC discs have the same
code elsewhere, which `src/patches/item-filters.ts` finds):

- The items' grid is the equipment's, `grid(menu, cursor, flags, layout)`,
  without flag 0x10, from the save's `+0x3428`: Take Out's call (EU 0x09AE3C68),
  Combine's (0x09AE3DE4) and Sell's (0x09AE65D4), which is the equipment's too.
  The cursor is the menu's `+0x40`.
- An item is picked in step 0 of `+0x39` in Take Out, 1 and 2 in Combine and,
  in Sell, 1 with `+0x3A` 0 and `+0x5C` -1. Combine's step 3 ("Combine?")
  still turns the grid's pages with L and R.
- The page number is a function of its own (EU 0x09AEE0D0), which calls
  `pages(save)` once to show nothing below 2 and again for the number (EU
  0x09AEE220). The blob answers the second, as Favorite equipment does for Sell's
  equipment, which is numbered there too.
- Combine's grid looks for the Alchemy Guide (item 6) in the box, from its
  first slot (EU 0x0885B160), and dims what only alchemy combines without one.
  A Guide on the page being filtered is put in a slot of another page for the
  draw, so it's still found.

## Quick item transfers

`box.quickItems`: moving items in and out of boxes takes no waiting, with two
static patches and no blob code: Quick Put In for the Item Box and Quick
Supply Box for a quest's Supply Box. Each is found and reported on its own,
so a disc whose code doesn't match one still gets the other.

### Quick Put In

The Item Box's Put In Item goes straight back to the pouch list
after a stack goes in, without stopping on the box's page that says "Item
deposited.", so each stack takes one press, not two. When the box is full and
only part of a stack fits, the page still shows "Item Box is full." and waits
for the button. It's a static patch of six words in `lobby_task`, no blob
code, so it goes in without the START menu entry.

What it found (`lobby_task.ovl`, EU 0x09ADD070; US, JP and FUC have the
same code elsewhere, which `src/patches/menu-speed.ts` finds by its words):

- The run's step is the menu's `+0x39`. In step 0, × on a pouch slot puts
  the stack in the box (△ picks how many first), sets `+0x5C` to 1 when it all
  went in and 2 when the box was full, shows that message, sets the page bit
  (`+0x30` bit 0) and moves to step 1 (EU 0x09ADD72C).
- Step 1 (EU 0x09ADD7C4) shows the box at the item's page (L and R turn it)
  and waits for × or ○, which clear the message, the step, the page bit and
  `+0x3A` (the quantity picker), and play the window's sound.
- The patch rewrites the six words that set the page bit and the step: when
  `+0x5C` is 1, they branch straight to step 1's code for the button, as if it
  had been pressed in the same frame. Seen in PPSSPP on the EU disc: × put a
  stack in and the next × the stack below. The cursor stays on the emptied
  slot, as it does after the page.

### Quick Supply Box

A quest's Supply Box takes the next item straight after the
last, not a second later. FUComplete does the same, so a FUComplete disc
already has it. It's a static patch of one word in the EBOOT, no blob code.

What it found (EBOOT; EU and US 0x08847B74, JP and FUC 0x08847B24, which
`src/patches/menu-speed.ts` finds by its words):

- The Supply Box's menu reads the buttons with `menu_input()`. While the
  hunter's `+0x55E` isn't 0, it counts it down a frame at a time (EU
  0x08847740) and ignores them.
- Taking an item (EU 0x08847B74, from both of the box's take calls) sets
  `+0x55E` to 30 (`li $v0, 30`, EU 0x08847B98), so the next item waits a
  second at 30 frames a second.
- The patch makes it 1, the value FUComplete writes (its `boot.asm`,
  "SupplyChest").
