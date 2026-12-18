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
