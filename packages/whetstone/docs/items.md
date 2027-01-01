# Items and the farm

## Harvest all

`farm.harvestAll`: standing at Pokke Farm's Item Box, its prompt ("□ :Open
Item Box") gets a second line, "△ :Harvest All to Item Box", while the farm
holds anything. △ sends everything every spot holds (the field, the Mining
Points, Insect Thickets, Mushroom Tree, Bee Hive and the farm's Dung) to the Item Box, clears
the seed and fertiliser of each field plot it empties, as the game's own
harvest does (with [Farm upgrades](#farm-upgrades) it leaves them bare, to sow with
anything else; the restock replants them, with the Seed Shed built), and shows a card (a game window) of the items
sent, in two columns with an icon, name and count for each kind (up to 18, then
how many more); × or ○ closes it, and it goes when the hunter leaves the box. △ also fishes
the Fishing Pier's two spots with the pier's own bait (3, 6 or 9 a quest by the pier's
level, as its "Bait: Remaining" says, never the hunter's): a fish from the pier level's
table for each bait left. With the
Fishing Pier's Casting Machine built and not yet used since the last quest, and a Net in
the pouch or the Item Box, △ also casts it once, as the machine itself would: a Net is
spent (the pouch's first), the catch (one or two draws from the machine's 19 rows, its
worst cast) goes to the box and the card, and the machine is under maintenance until the
next quest. None of it happens when the box can't take the whole catch. What doesn't fit stays
on the farm, at the front of its spot. Gathering at a spot is the game's. It's
blob code (`blob/harvest.c`) on one call of the START menu's hook in the EBOOT,
so it goes in with the START menu entry.

What it found (EU and JP (FUC), the same code at other addresses;
`src/patches/harvest.ts` has the details):

- The farm is in the save at `+0x6A238`: what's built (the field's plots,
  Mining Points and Insect Thickets as the highest one there, the Mushroom
  Tree and Bee Hive as a level 1-3), then each spot's stock, which the farm
  restock rolls after every quest for every table, built or not, writing
  over whatever was left. A Mining Point or Insect Thicket holds 4 items, a
  tree 8 and a hive 6 (one list per level); a field plot 12 items with
  amounts. Between the hives and the field, u16 `+0xAC` is the farm's Dung:
  the restock (EU 0x08856490) writes one Dung (67) there on `rand() & 1`, else
  0, and its gathering action (`lobby_task`, EU 0x09AB4E40) gives it as a
  Mining Point gives an item and clears it. Nothing builds it: its point
  (type 21, □ in the switch at EU 0x09AAD950) starts the gather with no check,
  where the other spots' types check what's built. The restock and the gather
  use `+0xAC` on EU, US, JP and FUC alike.
- A field plot starts with its seed (u16 `+0`) and fertiliser (u16 `+2`).
  The restock grows any plot with a seed and no items, and keeps both; the
  game's field harvest (`game_sub` 0x09C2A1B8, EU) is what clears them, with
  the items.
- A plot takes a fertiliser level of 2 at most: Dung (item 67) gives one plot
  2, Wyvern Droppings (68) give every plot 2 and a Worm (137) one plot 1.
  The screen takes a Dung or Worm for a plot below 2, planted or not.
  Whetstone notes the item on each plot its use raised, and the level while the
  plot is planted; a replanted plot gets the same from the box. What was
  remembered is kept if the box runs short, and what another plot's Wyvern
  Droppings add isn't remembered.
- The prompt at an interaction point switches on the point's type (6 the
  house's Item Box, 7 one without Change Equipment: the farm's, and the
  Gathering Hall's too): each prints its button's " :" message and its text,
  then a shared tail draws the banner and the button's sprite. An NPC with a
  second choice gets a second banner a line (16) lower. The village's
  interaction code takes □ for every type, and other buttons only for NPCs,
  so △ at the box is free.
- The hunter's stage, its u16 `+0x29A`, tells the two boxes apart: 0x2E
  Pokke Farm, 0x55 the Gathering Hall. The prompt gets the hunter before its
  switch, `hunter(*players, save[0x28])`, which the finder takes from there.
- The pier's own bait is the farm's `+7`, shared by its two spots and shown
  on their prompt ("Bait: N Remaining"): the restock (EBOOT, EU 0x088564B0)
  makes it 3 x (pier level `+1`, 0-2, + 1), an upgrade adds 3, and each cast
  that lands a fish or loses the bait takes 1 (`lobby_task`, EU 0x09AB2C98,
  0x09AB2E70). The fish are fish objects in the water (`game_sub`, EU
  0x09C95D18), each a species from the pier level's table in the farm
  stage's overlay (the same on every disc). Harvest all lands a fish with
  every bait.
- The Casting Machine (`lobby_task`, EU 0x09A937C8 its talk) is built when
  the farm's `+6` has bit 0 (the others: the Mining Bomb, Bug Tree and
  Trenya's Boat). Before it offers a cast it tests save flag 0x41 (the save's
  flag bits at `+0x508`; set: "undergoing maintenance"), which the cast sets
  and the farm's restock after a quest clears (`game_sub`). It counts the
  Nets as `count(items, list, 1, out)` (EU 0x0885C75C: `{ item, pouch, box }`)
  and takes one with its own `take(machine)` (EU 0x09A93A50), from the pouch
  if it has one, else the box; Harvest all calls both, with its own record.
  The cast's draws are 8, 6, 4 or 1 by the cast's timing (`machine+6`),
  then one more half the time; Harvest all's is the worst.

The blob takes the type 7 case's last message lookup (its text again, for
the banner's width): it makes the game's call and, when the hunter's stage
is the farm's, draws its own line under the game's as an NPC's second choice
is drawn, and on △ (the buttons the Item Box's menu reads, nothing while
input is locked) sends it all with the reward screen's box calls. The finder
matches the EU, US, JP and FUC discs.

## Farm upgrades

`farm.upgrades`: the farm's Renovate list (the farm Felyne's, paid in Pokke
Points) gets two rows after the Field Rows:

- **Seed Shed**, 1500 pts: the farm's restock after every quest (and after
  resting, with
  [Resting moves the village on](village.md#resting-moves-the-village-on)) first
  replants each field row emptied since, by hand or by [Harvest all](#harvest-all),
  with that row's last seed from the Item Box, so it grows with the restock. A
  row without its seed in the box stays bare. A row sown by hand in between is
  left as sown. Harvest all doesn't replant itself: a row replanted at once
  stands seeded with nothing grown, and the game can't dig that up for another
  crop (the field screen sows only a plot with no seed, and a harvest clears the
  seed only with the crop), so a Herb row replanted from a box full of Herbs
  could never be changed.
- **Fertilizer Shed**, 2500 pts: each replanted row also gets the
  fertilizer last put on it, from the box. Without it, nothing is spent and
  each row keeps what it last had, for when it's built. It's listed locked
  until the Seed Shed is built, as it fertilizes only the rows that one
  replants.

Without the sheds, nothing replants or refertilizes. Farm
upgrades needs Harvest all's finders: the sheds aren't
listed if Harvest all isn't on the disc or found no Item Box stock to
replant from; with Farm upgrades
off, Harvest all replants and refertilizes itself, with no shed. It's
blob code (`blob/farm-upgrades.c`) on calls of the START menu's hook, so it
goes in with the START menu entry.

What it found (`lobby_task`, EU addresses; US, JP and FUC have the same
code elsewhere, which `src/patches/farm-upgrades.ts` finds):

- The Renovate menu's object holds its rows from `+0x1C`, 12 bytes each
  (`u32` price, `u32` status, `u16` kind), room for 27; `+0x10` is their
  count, `+0xA` the pages (`(count + 7) / 8`), `+0xC` the cursor's row and
  `+3` a locked mode that lists 8 locked rows and buys nothing. Status 0
  can be bought, 1 is short of points, 2 is locked, 3 is done.
- Its builder (EU 0x09A64840), called when the list opens and after each
  purchase, walks a list of kinds (EU 0x09B02E78) and makes each row with a
  helper: one gives the kind's price and status 0, or 1 when the points are
  short (EU 0x09A659E8), one status 2, for an upgrade whose first level
  isn't built (EU 0x09A65A48), one status 3 (EU 0x09A65A78). A kind's price and
  icon are in a table (EU 0x09B02E08, `{ u8 icon, u8 colour, u16 price }`,
  the icon one of the items'). Only the Renovate menu reads it: its
  helpers, the list and the description box (nothing in the EBOOT or
  `game_task`, EU and JP).
- The kinds are 2-26: the Field Rows, Fishing Pier, Casting Machine, Mining
  Points, Mining Bomb, Insect Thickets, Bug Tree, Mushroom Tree, Bee Hive
  and Trenya's Boat. 0, 1, 4, 8 and 14 have names ("Field Row", "Fishing
  Pier" and the others' first levels, which a farm starts with) but are
  never listed, and the purchase does nothing for them.
- The purchase (EU 0x09A65578) takes the cursor's row's price from the
  points, then switches on its kind: a level in the farm's bytes `+0` to
  `+5`, or a bit in its `+6`: 1 the Casting Machine, 2 the Mining Bomb, 4 the
  Bug Tree, 8 Trenya's Boat. Nothing in the game reads the other bits.
- A row's name and description come from `text(object, table, kind)`
  (EU 0x09A7B720) through a wrapper for each table, called once each by the
  list (EU 0x09A66DC4, 0x09A670BC).
- The farm's restock after a quest is `game_task`'s third call before the
  village's roll ([Resting moves the village on](village.md#resting-moves-the-village-on) finds it). It
  grows each plot that has a seed and no items.

The sheds take kinds 1 and 4. The blob writes their icon (the seed's, the
Dung's) and price into the table, adds their rows after the builder with its
helpers, names them for the text calls, and after the purchase of one sets
its bit in the farm's `+6`: 0x10 the Seed Shed, 0x20 the Fertilizer Shed.
The bits travel in the game's save. Before the restock call it replants with
Harvest all's code (the restock's growing then finds the seed), and Harvest all
no longer replants on its own where the sheds are on the disc.

## Bulk combine

`pouch.bulkCombine`: in the item pouch's Combine (the START menus' second
entry) and the Item Box's Combine Items, "Combine?" gets a "How many?" window
beside Yes/No. In the pouch, left and right
pick the count, from 1 up to what the ingredients make and what the pouch
has room for (the room for the result over the most one combine can make,
so nothing is lost); × on Yes combines that many at once, and the game's
own result message shows the lot. Each combine still rolls its own chance:
failures past the first give their Garbage too, and the message log says
how many failed. With one at most (one ingredient left, or no free slot for
the result), Combine is the game's, left and right moving the pouch's
cursor as ever. It's blob code (`blob/combine.c`) on the START menu's hook,
so it goes in with the START menu entry.

At the Item Box the same limits are the box's: all it holds of each
ingredient, and its room for the result. The box's window goes left of
Yes/No, as the item grid is on the right. The message log isn't drawn while
the box is open, so how many failed shows in a window under the result, and
their Garbage goes to the box, unless it would take the last free slot from
the result. When all of them failed, the result's window shows all the
Garbage, where the game's always shows 1 (one word of `lobby_task`). On a
disc whose Item Box Combine doesn't match, the pouch's goes in without it.

What it found (EU and JP (FUC), the same code at other addresses;
`src/patches/combine.ts` has the details):

- Both menus run entry 1 with the same `combine_run`, a state machine in
  the HUD object: two states pick the ingredients (and the recipe), then
  "Combine?" (Yes/No on up and down, the pouch's cursor on left and right,
  and what's wrong: the pouch full, an ingredient gone), then the result.
- × on Yes calls `combine()` once: the recipe's chance, then the result
  and how many (up to the recipe's quantity class's most), or a failure; it
  takes one of each ingredient either way and doesn't give the result: the
  next state does, turning a failure into one Garbage.
- The Yes/No window is at (248, 200), 80 by 48, on both discs; the count's
  window goes right of it.

The blob takes the menus' run and draw calls while Combine runs, and the
combine call: that makes the game's call the count's times and answers with
the last result and the amounts summed.

The Item Box's Combine is a state machine of its own in `lobby_task`, which
calls the same `combine()` from one place, with a last argument that leaves
the ingredients alone; it takes one of each after the call and gives the
result to the box. The blob takes three calls there (that one, and the row's
run and draw) and takes the rest of the ingredients itself, from the picked
slots first. The finder matches the EU, US, JP and FUC discs.

## Item sets

`pouch.itemSets`: the Item Box's menu (the house's and the farm's) gets an
Item Sets row after Sell Item. It opens a list of 16 sets, 8 a page (left
and right turn the page), with the highlighted set's items beside it. Each
set is a snapshot of the item pouch: each slot's item and amount, in order,
so the item bar's order comes back too, and its items show
with the game's own icons, as the pouch shows them. The confirm button loads
the set: an item already in the pouch moves to the slot the set has it in,
what the pouch holds that the set doesn't (and anything over the
set's amount) goes to the Item Box, then each slot takes its item out of
the box, up to the set's amount and the item's stack limit. With [more pouch
slots](pouch-slots.md) a set keeps every slot the pouch has, up to 48: the
first 24 in Whetstone's save data, the rest in `rf_save_more` (a received
Guild Card slot, [Save data](code-loader.md#save-data)). A set registered
with more slots than the pouch has now is short the slots past it. The
items window shows 24 of a set's items; past that, L and R turn its two
pages (its title shows the page between the L and R icons). A set the
pouch and the box together can't fill is red in the list, and so is each
amount they lack (worked out as a load would fill the slots, when the row
opens and after each change); after a load, the help says how many were
short; what the box has no room for stays in the pouch, and the set's item
for that slot stays in the box. △ registers the pouch as the set and □
deletes it, each asking first when it would replace or lose a set; × on an
empty set asks to register it. SELECT names the set with the game's own
keyboard, the one the town names things with: up to 20 characters, shown
in the list (cut short beside its Empty) and over the set's items (an empty
name goes back to "Set 1" and so on, and deleting a set clears its name). A
name is kept in 39 bytes of UTF-8, so of 20 accented letters (2 bytes each)
the last is cut, and without any `~`, which the game would read as a colour
code. The help shows the
disc's own confirm and back buttons. The menu's list moves up a row's
height (16 px) so its seventh row stays clear of the control help under
it (to the top of the screen with the [Wardrobe](#wardrobe)'s eighth, which
leaves 8 px, so the control help moves down 8 px instead). The sets are in Whetstone's save data, so
they're saved with the game. It's blob code (`blob/item-sets.c`) on the
START menu's hook, so it goes in with the START menu entry.

What it found (`lobby_task.ovl`, EU, US and JP (FUC), the same code at
other addresses; `src/patches/item-sets.ts` has the details):

- The menu's update moves its row with `nav(hud, &row, buttons, 6)` and
  runs the open row from a jump table of six (Put In, Take Out, Combine,
  Change Equipment, Arrange, Sell); its draw has a table of six too. A
  row's run returning the exit bit (0x2000 on EU, 0x4000 on JP, its back
  button) goes back to the list.
- The list is `box()` from a template of 6 rows whose names are lobby
  message IDs (box()'s names 1, through a text getter call in the EBOOT);
  the house's and the farm's lists each have room for two more IDs.
- The box is at the save's `+0x3428` (1000 slots of item and amount) and
  the pouch at `+0x43C8`: Put In and Take Out write both slots themselves.
  After the pouch changes, Put In refreshes the item bar.
- Item names are the game's text group 1 by item ID, and the stack limit
  is byte 3 of the item's 24-byte row in the item table. Bytes 5 and 6 are
  its icon's shape and colour. The EBOOT's
  `icon(hud, item, x, y, w, h, 0)` (EU 0x0882E0D0) greys an item that can't be used with a check that
  calls quest code, so in town it jumps into the middle of `lobby_task`
  and crashes; the blob draws the icon from its parts as the town's own
  code does: the shape's 16×16 sprite, the colour from the palette and
  the sprite draw, on the town HUD.
- The town edits names (EU 0x09A89218) with an EBOOT function that opens
  the system keyboard on a game object, `keyboard(object, kind, title,
text, out, out_chars, lines)` with UCS-2 text (kind 2: Latin letters).
  The game's frame updates and shuts the keyboard down; the object's busy
  byte (`+0x74`) stays set until then, and the keyboard's result (2 when
  the text changed) is in its SceUtilityOskData, which the object's
  SceUtilityOskParams point to.

In `lobby_task`, the template's rows and `nav`'s become 7, its top goes
from 24 to 8, each list's seventh ID is Sell's, and both tables'
out-of-range branches go to Sell's case. Hook 8 takes Sell's run and draw calls (the blob runs the sets when
row 7 is open and calls Sell's otherwise) and box()'s message lookup (the
new row's name). Without the blob the row is a second Sell Item. The finder
matches the EU, US and FUC discs.

The set last loaded or registered is remembered in Whetstone's save data
(`item_set_loaded`, cleared when that set is deleted): [Put all](item-box.md#put-all)
at the house's Item Box loads it again rather than emptying the pouch.

## Easier gathering

`pouch.easyGathering`: ○ at a mining or bug point mines or nets without the
tool in hand, using the best one carried (Mega, Iron, Old, Fish), and at a
fishing spot casts with the best bait carried (Goldenfish Bait, Mega Fishing
Fly, Arrowana Bait, Tuna Bait, Firefly, Worm, Cricket; never a Frog); □ with
a tool selected works as before. Holding ○ (or □ for a tool) keeps the hunter
gathering until the point runs out or the last tool breaks, a broken stack
followed by the next best. Hand gathers repeat without the hunter getting
up in between, and points that never run out (Stone, Worm) keep giving
while the button is held. A gather whose item didn't fit in a full pouch
doesn't repeat, so the game's window that asks what to throw away gets its
answer before another item comes, and neither does one that gave an item the
hunter carries in both hands (Sootstone Ore, Powderstone, an egg), which the
game then takes the hunter into the carry with. Once a point runs out, the
last tool breaks, the pouch is full or a carried item came, the game doesn't see the gather's buttons (○, and □ for
a tool) until they're let go, so the hunter gets up and doesn't get down
again; a ○ pressed once the item has come still answers the pouch-full window,
as a tap however long it's held. On a FUComplete disc that also stops
FUComplete's own hold to gather, which would otherwise go on at an empty point.
It's blob code (`blob/gather.c`) with calls of the START menu's hook, so it goes
in with the START menu entry; with a Guild perks kit and no tool carried, ○ uses
the kit.
A carve in reach comes first, as in the game: there ○ carves, and a held
gather stops once a carve comes into reach. Holding ○ through a carve carves
again, from the first cut and without getting up, until that body has none left;
a full pouch or an item carried in both hands stops it as it does a gather. It
works crouched too.

What it found (EU; `src/patches/gather.ts` and `blob/gather.c` have the
details):

- `use_at_spot(hunter, mode)` (`game_task` 0x09AA6D70) only mines or nets in
  mode 2, the item in hand's use (□). ○'s three calls of it (modes 0 and 1)
  only gather by hand. Hook 8 takes those three, and at a mining or bug point
  selects the tool's pouch slot for a mode 2 call, then puts the selection
  back.
- A gather is actions 71 (hand), 81 (mining) and 82 (bug netting), motions
  0x195, 0x19F and 0x1A2. A repeat writes the motion, its start frame and
  blend, the item timer and the given flag once the item has arrived: the
  game's own restart of the animation, from the crouch for a hand gather.
- FUComplete's hold to gather (FUComplete/Patch `mods/hold_gather.asm`)
  keeps a gather's action on while the hunter's copy of the held buttons
  (`+0x480`, filled from the pad every frame, EBOOT JP 0x088D8B34) has its
  button: it skips the return to standing's action reset (JP `game_task`
  0x09A630C0) and turns the hand gather's end into another (0x09A9CBA4). It
  never asks the point, so it gathers on at an empty one. Hiding the button
  at the pad read once Whetstone's hold stops ends both.
- A carve is action 74 standing, in the gather's update, or 96 crouched, in
  one of its own (EU 0x09AA14C0), both with motion 0x1A3: 344 frames, cutting
  from 68 and getting up from 294, at 2 a game frame standing (2.2 crouched),
  the item 60 game frames in. High Speed Gathering skips a standing carve from
  frame 100 to 224, and there a repeat's item comes after 40, before the hunter
  gets up. Spots that aren't a monster's body or tail are actions 124 and 125,
  with the hand gather's motion. What's left is the u16 at `+0x12` of the spot
  that `find_spot` (EBOOT 0x0886CEA8) gives, 0xFF for one that never runs out.
- With the pouch full, the item arrives in the game's swap window, not the
  pouch, and the gather's motion plays on behind it. A repeat then would
  start a gather while the window waits for ○, and its item would be lost.
  The blob counts the pouch while the gather waits for its item and again
  before a repeat, a tool that broke added back; no rise means no repeat.
- An item carried in both hands goes in the pouch like any other, so the
  count rises, but the gather also sets the hunter's `+0x1D7` byte as it gives
  it, and about 14 frames later the game puts the hunter in the carry action
  (`+0x298` 5, `+0x299` 9). A repeat before then, or a button still held
  through it, drops the item as it's picked up; the blob stops on that byte,
  as it does for a full pouch.
- After the point, `use_at_spot` carves for every mode but 2 (EU
  0x09AA72BC): `carve_kind(*carves, hunter)` (EBOOT 0x0886CF78, `carves` at
  0x08A62C7C, 20 spots) gives the kind of the carve spot in reach, or 0xFFFF
  for none, and the carve follows unless `hunter+0x48C` bit 0x100 (which
  also bars a hand gather) is set. So in the game ○ carves before it
  gathers, and the mode 2 call never carves: the blob leaves ○ to the game
  when that test finds a carve (`src/patches/carve.ts`, `rf_carve_in_reach`
  in `blob/rf-util.h`). Without the test the rest goes in, with a note.

## Rare item sound

`pouch.rareSound`: carving, mining or picking up a rare monster material
plays the sound the game keeps for eggs, in place of the everyday one. Few
players hear it otherwise, and the Ruststones' and Ancient Stones' fanfare
stays theirs. It's a data patch of the EBOOT's item table
(`src/patches/rare-sound.ts`), no blob.

What it found (the EBOOT, EU; US, JP and FUC have the same code and table):

- Every carve, gather and dropped item goes through one function (EU
  0x08831FF8), which adds it to the pouch and calls `got(sound, item)` (EU
  0x088860A0); the pouch's swap, when it's full, calls the same one.
- `got` plays a track by the u16 at `+0xA` of the item's 24-byte record: 0
  the everyday sound (EU 0x18F6), 2 the one for what's carried in both
  hands (0x18F7: the three eggs, the Powderstone, the Khezu Whelp, Sootstone
  and Quartz Ore and some treasures) and 3 the Ruststones' and Ancient
  Stones' (0x18F8, which some treasures share). Nothing else reads the
  field.
- The three tracks are among the sound object's first six slots, loaded in
  quests, the town and the title alike, so each plays anywhere.
- Fishing plays the everyday sound itself, and the reward screen none: a
  rare fish or quest reward doesn't change.

The game's rarity doesn't single out a rare item: more than half of what
monsters give is Rare 5. Rare here is a monster's Rare 5 or up and at most 12%
(a Rathalos Plate's best, from a High Rank tail) in every Low, High and G Rank
carve, shiny, capture and break list the item is in, and in every gathering
point's table (mining, gathering and bug catching give it with the same
sound), as the disc's lists and tables are after a randomizer's shuffles. On
every disc that's the same 71 items: plates, rubies, gems and jewels,
heavenly scales, Wyvern Stones, the armor spheres past Hard, the Monoblos
Heart and Diablos Thoracics, Dragonmoss and Dragonwood, the Silver and Golden
Eggs. Items that are a likely carve, break or gather anywhere (Fatalis horns,
Akantor's fangs, the Master's Skull from bone piles, the Lapis Lazuli Jewel)
are left out, as is anything with a sound of its own. Seen on EU headless, from a savestate at a
mining vein with the mined item made a Rathalos Plate: the vanilla disc
played 0x18F6, the patched one 0x18F7, and a Ruststone 0x18F8.

## Favorite equipment

`box.favorites`: △ in the Item Box's Change Equipment, Arrange Equipment and
Sell Equipment marks the highlighted weapon or armor piece as a favorite, and
△ again takes the mark off. A favorite has a gold star in its cell's top right
corner, and the game's own Sort (SELECT) puts the favorites first, in the
game's order, in its preview too. A piece in any of the 20 Equipment Sets has
a pale blue "S" in the bottom left corner, opposite the game's yellow "E" on
what's worn. Both marks show wherever the equipment box does: the Item Box's
three lists and the smithy's and the decorations' pickers. The marks' shapes
differ, so they don't depend on colour, and the improve pips keep the top left
corner.

△ counts when it's let go: Change Equipment turns its pages with △ held and L
or R, which doesn't mark anything. Nothing is marked while the game asks
something (Sort, Sell) or shows a piece's info over Arrange's or Sell's list.

Sell Equipment refuses a favorite: the confirm button does nothing on one but
the refused sound, and the hint says favorites aren't for sale. Take the star
off to sell it.

SELECT in Change Equipment and Sell Equipment opens a list in the game's own
window: Sort, which asks how to sort as SELECT did and is where the cursor
starts (and what clears a filter), then Weapons, Armor and Favorites. A filter shows only those pieces, packed from the first cell in box
order, with the game's own colours for what's worn and its own cursor and
names; the d-pad moves through them and L and R (with △ in Change Equipment,
where alone they turn the cards') turn their pages, round from
the last to the first as in the game's grid, which the
page number counts (1/1 for a filter of one page). The filter
shows under the hint in Sell and in the lower card's corner in Change
Equipment, and it goes when the screen is left. A filter with nothing in it is
refused, and one emptied (the last favorite unstarred) goes back to showing everything.
Arrange Equipment keeps SELECT for Sort, since it's about where pieces are.

A favorite is a bit per box slot in Whetstone's save data (`favorites`), since
a piece has no identity but its slot. The bits follow the pieces: Arrange's
swap swaps them, Sort moves them to the front with the favorites, improving a
weapon or armor keeps its slot and so its star, and a slot that's empty when a
list draws loses its bit, so what's sold doesn't star what comes after it. It's
blob code (`blob/favorites.c`) on the START menu's hook (calls in
`lobby_task`) and the pad hook, so it goes in with the START menu entry.

A filter keeps the game's cursor on a box slot, the one under the blob's
cursor in the filtered list, and takes the d-pad, L and R (in Change Equipment
only with △) from the buttons the game's frame gets. For the grid's draw, the blob writes the filtered page over
the box's page the cursor is on, with the six equipped slots and the cursor
moved to match, and puts all of it back when the grid returns, so nothing the
game keeps changes. The page number's count of pages comes from a call the
blob answers with the filter's while it draws one.

What it found (`lobby_task.ovl`, EU, US, JP and FUC, the same code at other
addresses; `src/patches/favorites.ts` has the details):

- The grid ([Improve pips](smithy.md#improve-pips)) draws the equipment box from five calls: Change
  Equipment's (layout 2), Arrange's and Sell's (layout 0) and the smithy's
  picker's, as it is and dimmed. Flag 0x100 draws the sort's buffer in place of
  the box. The cells' colour for what's worn (`equipped(save, slot)`) and the
  page number (from the menu's `+0x42`) are read as the grid draws. The number
  is `page/pages`, with the box's pages from `pages(save)` (EU 0x08850E58: 8,
  and one more for each of two unlocks), and isn't shown below 2 pages
  (`slti $at, $t1, 2`, which Whetstone makes 1; the box has 8 at least). Sell's
  number is a function of its own ([Item filters](item-box.md#item-filters)),
  whose call for the number the blob answers too.
- The Item Box's update runs the open row from a jump table ([Item sets](#item-sets)),
  `run(menu, buttons)`; Change Equipment's and Sell's move their cursors
  (`+0x42`) by the d-pad, and L and R (with △ in Change Equipment) for the
  pages, and SELECT asks how to sort.
- Arrange swaps the two slots, then calls `swap(menu, a, b)` (EU 0x09AEA800),
  which follows them in the six equipped slots (`save + 0x44C0`) and the
  Equipment Sets (`save + 0x47D4`, 20 of 32 bytes, each from six u16 slots,
  weapon first, 0xFFFF for none).
- Sort calls `sorted(menu, kind)` (EU 0x09AE74B0) for its preview and again to
  do it. It copies the used slots to the menu's buffer, with the byte that says
  they're used, and sorts them by everything but that byte. The blob writes 2
  there for the favorites while it runs, then moves those entries to the front
  of the buffer. What's equipped and in sets the game then finds again by type,
  ID, level and decorations.

## Quick equipment change

`box.quickEquip`: Change Equipment at the Item Box puts a piece on as soon as
it's chosen, without asking "Change Equipment." first. Taking a piece off (the
cursor on what's worn) still asks, and so does a weapon of another kind, which
takes the armor off. The hunter's new look then loads in a few frames rather
than two thirds of a second, so "Equipping..." is gone almost at once, and
the d-pad, L and R move the cursor while it loads (the other buttons wait for
the new piece, so nothing else can be put on or closed meanwhile). The
faster load is for every change of look that goes through the town's rebuild,
Equipment Sets and Hair & Clothes too.

It's blob code (`blob/quick-equip.c`) on two calls of the START menu's hook in
`lobby_task`, so it goes in with the START menu entry.

What it found (`lobby_task.ovl`, EU, US, JP and FUC, the same code at other
addresses; `src/patches/quick-equip.ts` has the details):

- A change of look asks the town's rebuild queue (EU `*0x09B23690`, eight
  requests of 0x84 bytes) for request 3, whose `step(queue)` (EU 0x09A7D900)
  runs one of 24 steps a frame, the step at the queue's `+0x420`. Steps 0 to 13
  load the six armor parts and the weapon, two steps each: one asks for the
  part's file when its model isn't the one loaded, the next waits for it. 14
  to 16 and 20 to 22 only move on while the hunter fades out and in, 17 hides
  the hunter, 18 builds its model again, 19 shows it and 23 ends the request.
  So a rebuild is 20 frames even when nothing loads, about 0.68 s at the
  town's 30 a second; the files themselves take about three.
- The blob runs the steps one after another in a frame while they move on,
  skipping the fade's, and stops at a file's wait, at the end, or after the
  hide, so the hidden hunter is out of the frame's drawing before its model is
  taken apart. Seen in PPSSPP on the EU disc: a piece's rebuild took 0.14 to
  0.17 s in place of 0.68 s, and an Equipment Set's about 0.36 s.
- Change Equipment's grid (EU 0x09ADFB30, the first of its run's six rows)
  keeps its step at the menu's `+0x3A`: 0 the grid, 1 the confirmation, 2
  equipping. The confirm button on a piece opens the confirmation and runs its
  code on the same frame without the button. Its message is "Remove
  Equipment." for an empty cursor (the box slot at `+0x50` is 0), the weapon
  warning when `+0x35` is 2, and otherwise "Change Equipment." or "Equip.".
  Where the grid has just gone from 0 to 1 on a piece that isn't either of
  those, the blob runs the grid again with the confirm button (× on EU and
  US, ○ on JP and FUC, read from the grid's own test).
- In step 2 the grid takes no buttons: its `+0x3B` is 0 until the rebuild
  queue is idle, then it works out the hunter's stats again and sets it to 1,
  and the frame after goes back to the grid (`+0x3A` 0). So the d-pad was
  dropped for as long as the look loaded. While the game's wait still waits,
  the blob runs the grid for the frame as step 0 with only the d-pad, L and R,
  then puts the wait back (`+0x3A` 2 and its `+0x3B`), and gives Change
  Equipment's run the wait's result. When the stats are done it runs the way
  back and the grid in the same frame, again with only the d-pad, L and R:
  Change Equipment's run (and [Favorite equipment](#favorite-equipment)'s, on
  it) saw the wait this frame, so the other buttons wait for the next.
  Favorites' filtered list steers with the d-pad during the load as it does
  in the grid (quick-equip.c's `rf_quick_equip_loading` tells it), so the
  cursor moves through the filter's pieces. Seen in PPSSPP on the EU disc
  (the Item Box in Pokke): the cursor moved while `+0x3A` was still 2, every
  press landed, and × or ○ during the load did nothing until it ended.

## Wardrobe

`box.wardrobe`: layered armor and weapons. The Item Box's menu gets a
Wardrobe row, after Item Sets (or after Sell Item without them), with 32
looks, 8 a page (← and → turn them), beside the highlighted look's weapon and
pieces, a line each. A look
is the armor worn and the weapon held when it was registered (△, or × on
an empty look; a part with nothing on stays the real piece). × wears a look: the hunter is drawn in it at once (the
game rebuilds the hunter, as Change Clothing does) and the list marks it
Worn, while the real armor stays on, with its defense and skills; × on
the look worn takes it off. □ deletes a look and SELECT names it with the
game's keyboard, as [Item sets](#item-sets) do; registering over a look
and deleting one ask first. A piece the hunter's sex can't wear is grey
in the list and the real piece shows in its place. The look's weapon is
drawn only over a weapon of the same type (a great sword over a great
sword): over any other it's grey in the list and the real weapon shows. It
changes only how the weapon looks; its attack, sharpness and the rest stay
the real weapon's. The look shows in
town, in quests and in the Gathering Hall, and other players see it
online: it goes with your hunter when you join a Gathering Hall, and a look
worn or taken off in a hall shows to the others within moments, and on the
quests you go on from it. [Hide helmet](hunter.md#hide-helmet)
still hides the helmet under a look. R wears the highlighted look and opens
its [dyes](dyes.md): one of ten colors for the body and one for the trim of
each piece, and one for the weapon's trim, or of everything at once, seen on the hunter as they're picked.
L opens the look's pieces, empty look or not, on the game's own Change
Equipment screen, to change one at a time: its grid has every piece of armor
in the box that the hunter's sex can wear and every weapon of the held one's
type (a look's of another type is there too, to be taken off), the look's marked with the game's
"E", and its cards compare the part's piece now with the one under the cursor.
× puts a piece on, and the look with it, and × on one the look has takes it
off, which leaves that part, or the weapon, the real one: a look with no weapon changes only the armor. The game never lets a
Blademaster's and a Gunner's armor be worn together, so this is how a look
mixes them. As on the game's screen, L and R turn the cards' pages and △ with
L or R the grid's. SELECT shows one part's pieces only, △ still marks a
[favorite](#favorite-equipment) and START hides the menu to see the hunter (not at Pokke Farm's box, where the game
takes no START). A
part keeps its dyes when its piece changes. Taking the last piece off a look
with no weapon empties it. A piece the look has that's no longer in the box is
still on the upper card, and □ takes off what the look has on the part under
the cursor, in the box or not (with
another of that part there to put the cursor on); putting another on takes its place. Others online are
told a changed piece once none has been picked for a second and a half, as with dyes.
The looks are in Whetstone's save
data, the first 8 in `rf_save_data` and the rest, added later, in
`rf_save_more`. It's blob code (`blob/wardrobe.c`) on the START menu's hook, so it
goes in with the START menu entry.

What it found (EU, US, JP and FUC; `src/patches/wardrobe.ts` has the
details):

- Every question the game asks about a hunter's armor model goes through
  six EBOOT getters (EU addresses): by player record `(players, n, part)`,
  model() 0x0885187C, has_model() 0x08851C3C and a row byte getter
  0x08851DBC; by save `(save, part)`, saved_model() 0x08851A68, has_model()
  0x08851CC8 and a row byte getter 0x08851E54 (JP and FUC 0x088517A8,
  0x08851B68, 0x08851CE8, 0x08851994, 0x08851BF4, 0x08851D80). Entry hooks
  on all six (hooks 14 and 15) point the first argument at a shadow copy of
  the record or the save's character with the look's IDs written in, so
  the part loader, the head ID cache (hunter +0x534..+0x53A), lobby_task's
  town builder, game_sub and arcade_task all see the same look. The players
  table is the save struct: records at +0x30, 0x8C each, the local
  hunter's index at +0x28.
- A weapon's model is its row's first u16 in the melee (24-byte rows) or
  ranged (28-byte rows) weapon table, and its type that model's byte in the
  table of models' types, so the game's motions follow the model: hence
  only a weapon of the same type. Two EBOOT getters read the hunter's (EU
  addresses): by player record `(players, n)` 0x08851F20 (the part loader's
  call after the armor's model(), and how every hunter builder fills the
  weapon's model cache, hunter +0x534, beside the head's), and by
  equipment slot `(save, slot)` 0x08851F94 (JP and FUC 0x08851E4C,
  0x08851EC0). The first shares hook 14: the shadow record gets the look's
  weapon too. The second shares hook 15, for the character's weapon slot
  only (save +0x4C0), which lobby_task's rebuild asks about and which gets a
  shadow slot. A third getter, by kind and ID `(save, kind, id)` (EU
  0x08851EC8, JP and FUC 0x08851DF4), is left alone: lobby queue type 5 (EU
  0x09A7E498) asks it, and only the smithy's and shop's weapon viewer (EU
  0x09A85648) queues that, to load the weapon under the cursor. Up to
  2026.12.27 it was taken for the house's weapon change and hooked, so
  previews showed the look's weapon.
- The armor model tables (40-byte rows, +0 the male model, +2 the female
  one, 0 for none) are model()'s; an armor's name is the text getter's
  group 7 (head), 9 (chest), 11 (arms), 13 (waist) or 15 (legs).
- A look's pieces call Change Equipment's draw (EU 0x09AE4A80, the fourth case
  of the Item Box's draw) with the menu set as its run would leave it: the
  cursor's box slot at `+0x42`, the upper card's slot at `+0x4C` (a pointer),
  the lower's at `+0x50` (0 on the piece worn), what they are at `+0x35` (0 armor, 1 weapons) and `+0x61`, 1 for a piece that
  can be put on. The cards' page is `+0x54`, out of the pages an EBOOT function
  counts (EU 0x088303E8). Its run isn't used: it refuses the other class's armor. The
  grid's call is [favorites'](#favorite-equipment), which draws the pieces in
  place of the box as its filters do (`rf_box_view`, `blob/rf.h`), so L needs
  Favorite equipment in. Its two calls for the header's buttons are left out
  for the blob's own header.
  The grid asks an EBOOT function (EU 0x08837CA4) whether each piece can be worn
  with the weapon held, and darkens it if not: here the blob says it can, ahead
  of the hook's callbacks (`runtime.c`), as it's asked of every piece each frame. A box slot's type is the part, 0 to 4 for legs,
  head, chest, arms and waist, and the six equipped slots are the weapon's and
  then those.
- The row is Item Sets' menu change, one row more: each feature's patch
  adds its own row (Item Sets' first), so the template's rows, `nav`'s and
  both lists' eighth ID are there only when both went in, with the list at
  the top of the screen. The blob reads its row (the last) and the list's
  top from the template, and Item Sets' windows line up with it too. The
  Wardrobe shares Item Sets' three calls of hook 8, which the loader hooks
  once, and knows them by their targets.
- Online, the game sends the local hunter's record (record 0, filled from
  the save) as is when a player joins, +0x10..+0x8B, and +0x29..+0x2B and
  +0x89..+0x8B are never written: 6 bytes that reach the other players.
  The blob stamps the look worn into them (each part's ID in 9 bits, from
  the legs, and bit 47 set) whenever the town asks the save's getters. The
  record's armor IDs stay real: other players' games read them for your
  defense. The receiver finds a hunter's sent record in the net manager's
  member lists (EU `*0x09A0B544` +0x57C, +0x89C and the quest's +0xBC0,
  4 members of 0xC8, the record from +0x10 at +0x20) by the record's
  hunter ID (+0x81, 8 bytes, copied from save +0x679A0): the Gathering
  Hall copies a joining hunter's record field by field, leaving the spare
  bytes out, and a quest copies the list's records whole, so a record's own
  spare bytes can be an earlier hunter's and aren't read. An armor ID past
  its part's model table (head 436 rows, chest 420, arms 411, waist 409,
  legs 420; the getters don't check) is left out. The player-record getters
  read nothing of the players table but record n, so the shadow holds only
  that record. Seen on EU with
  two instances in an online Gathering Hall and on a quest posted and
  joined from it.
- A change made in a hall: the game sends the whole record only when a
  hunter joins (a real Change Equipment in a hall doesn't reach the others
  either), and joining a posted quest sends nothing new, so the quest's
  records hold the look of the hall join. So while the game is online (the
  network state's online word, EU `*0x08A631A0` +0xF7A57C, bit 0) and its
  ad hoc net is all up (the net code's state, EU 0x09A1DB60: phase +0 is 1,
  progress +5 is 4), the blob says it on the online features' [shared socket](online-hall.md#the-features-shared-socket), port 20109, beside the game's in the
  hall's ad hoc group (online play meets only Whetstone discs, so every
  peer has one; the [village ghosts](village-ghosts.md) use 20100), with
  [Online](multiplayer.md#online)'s calls. Each hunter broadcasts 20 bytes, `WRD1`,
  the record's hunter ID, the look's 6 bytes as packed for the record and
  the look's weapon (a u16, kind << 12 | ID; the spare bytes have no room
  for it, so a hunter's weapon look reaches the others with the first of
  these, a moment after they join; discs before it sent 0 there), when
  the look changes and every 2 seconds for anyone who joined since.
  Each look heard is kept by hunter ID (8 at most, the longest unheard
  forgotten) and wins over the member lists; one said as none shows the
  real armor. A look that differs from the one the hunter is drawn in (the
  last heard, else the member list's) has the hall respawn that hunter, so
  entering a hall respawns nobody who hasn't changed: lobby_task's
  spawn queue (EU `*0x09B23690`, 0x84-byte requests, the one Hide helmet's
  rebuild uses) takes a spawn request (type 1, the player at +4, the record
  +0x10..+0x8B at +8, state +0x420) for a player whose unit exists as a
  despawn first (EU 0x09A7D598), and their model loads again through the
  getters, where they stand. The whole record goes in: +0x88 is the hunter
  ID's last byte. A hall's hunters are the lobby hunter class (EU vtable
  0x089BAF3C; a quest's are 0x089BB2AC), the unit manager `*0x09A4F0C4`
  (+0xC, a unit a player). A respawn waits while either hunter's unit is
  missing or another class (between places), and is dropped when nobody
  present has the ID; in a quest nothing is respawned, and its hunters are
  built from the looks heard. Going offline closes the socket and forgets
  them, and so does the net going down: leaving a hall for the list of
  halls terms ad hoc and starts it again with the online bit still set
  (phase 2, then 0, then 1 again), and the socket closes as the phase
  leaves 1, before the game terms anything. A receive error other than
  nothing waiting (0x80410709) closes it too; it opens again a second
  later. Without online play the calls aren't linked and a look
  reaches the others at the next join. Whetstone's ad hoc server relays the
  packets like any other and never answers them.

## Supply items

`pouch.supplyMark`: in the item pouch's list (the START menus' Items and
Combine), a small yellow tab left of a row marks an item the quest takes back
when it ends: the supply box's First-Aid Med, Ration, Mini Whetstone, Portable
Spit, Map and the rest, the Paw Pass Tickets and the throwing knives. A cyan
tab marks an Account Item, one the Guild takes for Pokke Points and gathering
quests ask for (Mountain Herbs, Special Mushroom, Goldenfish, Popo Tongue,
Wyvern Egg and the rest). The names keep the game's colours, and a greyed or
picked row in Combine has no tab. The item bar isn't marked. It's blob code
(`blob/supply-mark.c`) on two calls of the START menu's hook, so it goes in
with the START menu entry.

What it found (EU; the same code on US, JP and FUC;
`src/patches/supply-mark.ts` has the details):

- The test is the game's own: as a quest ends, a loop over the pouch (EBOOT,
  0x088791F8) removes each item whose item table record has bit 2 of `+4`
  set. A Potion or Paintball from a supply box hasn't it, and is kept. Bit 1
  of `+4` is set on exactly the 36 items whose description ends "(Account
  Item)".
- The pouch list (0x088198E4) sets each row's colour (`$s2`: 0 white, 0xA
  grey), then places its name with `place(printer, x, y)`, with the row's slot
  (`u16` item, `s16` amount) in `$s0`. The blob takes the place call and draws
  the tab 8 pixels left of the name with the HUD's fill (0x0882D8DC), on a
  white row only.
- The list draws with the HUD it's given, which isn't kept anywhere the blob
  can read in both town and quests. Its one caller (0x088198BC, a wrapper just
  before it) passes it, so the blob takes that call too and keeps the HUD
  while the list draws.
