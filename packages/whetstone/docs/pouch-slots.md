# More pouch slots: design note

Guild perks that give the item pouch more slots, 8 at a time (a page of the
START menu's Items list), up to 48. The hunter reaches them with the game's
own controls: the item bar scrolls on past slot 24, and every pouch search
(supplies, combining, ammo, the Map, deliveries) sees them.

The perks are Belt Pouch, Field Satchel and Bottomless Pouch, a road off
Tool Belt in the [Field Pouch](guild-perks.md) (milestone 3); the pouch's
code goes in with `guild.perks`. Each owned perk is a bit of
`rf_save_data`'s `pouch_perks`, and N is 24 and 8 for each. A refund
takes the last 8 slots away, so it waits until they're empty; the slots
between the old N and the new are cleared when it changes (only the bow's
marker was there). Should the pouch have fewer slots than a save's (a
build with fewer), what's past them goes into its free slots, then the
Item Box.
This note holds the plan and what it rests on. Addresses are EU unless
marked.

## The pouch's copies

A slot is `{ u16 item, s16 amount }`. The game keeps the pouch in more than one
place, each followed straight away by other data, so none can grow where it
is.

| Copy | Where                                                 | What it is                                                                            | What follows it                                                            |
| ---- | ----------------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| P    | save `+0x43C8` (in the file, `+0x4A0` then `+0x3F28`) | the saved pouch; town code edits it in place                                          | a per-item bitfield at `+0x4428` (`0x0884FE10`)                            |
| W    | save `+0x6AEA6` (= HUD `-0x9A`)                       | the live pouch: `pouch_slot` returns it, in town and in quests; the item bar reads it | slot 24 (below), then the area, map and flag bytes `+0x6AF0E`…`+0x6AF1A`   |
| H    | hunter `+0x568`                                       | the pouch as the hunter brought it to the quest                                       | the network use-item request at `+0x5C8`                                   |
| S    | save `+0x6ADFC`                                       | a stash of P while a quest hands out its own pouch                                    | the rest of the stash block (`+0x60`, `0xC`, `0x3C`), then W 2 bytes later |

Seen in the savestates (EU slots 0–4): in town P and W hold the same; in a
quest W changes as items are used and picked up while P and H keep the pouch
as it was at departure. W and S live outside the save file (it ends at
`+0x6ADD8`), so only P is saved.

**Slot 24 of W is real.** `pouch_slot(save, n)` (EU 0x08856884) accepts
`n <= 24`, and game_task's hunter set-up (0x09A654F0) writes item 0x80, amount
0xFF there (0x09A658A4). The item bar's search (0x088D7AD8) is 25 long for one
weapon class (hunter `+0x1E8 == 0xA`). With N slots it moves to slot N.

## How the game reaches them

- **Through `pouch_slot`** (W): 94 calls in the EBOOT, 23 in game_task, none in
  lobby_task or game_sub. Most sit in a loop of their own with its bound in the
  caller (`slti reg, reg, 0x18`, or `li reg, 0x18`, `0x17` as the last slot,
  `0x19` as the bar's 25).
- **The helpers next to it**, each with its own bound: `pouch_count`
  0x088568AC, the room left for an item 0x08856920 and 0x088569F8, the find
  0x08857558, the item bar's step 0x088D81FC (`hunter, slot, direction`,
  bounds 0x18 and 0x17) and its category search 0x088D7AD8.
- **W by address**: `lui 0x7` then `±0x515A` from the save, at 2 EBOOT sites
  (0x088D8154, 0x088D81A4) and about a dozen in game_task, indexed by the
  selected slot (hunter `+0x686`, u16, and `+0x5F6`, u8 with 0xFF for none).
- **P by address**: `(save + 0x4A0) + 0x3F28 + n*4`, 23 EBOOT sites in 6 leaf
  helpers (0x08852C20, 0x0885ACA8, 0x0885AED0, 0x0885AF28, 0x0885AFF8,
  0x088DA1B0) and 43 lobby_task sites in 7 functions (the town Items page, the
  Item Box's Put In / Take Out, the shop's room check, quantities). A search
  for `0x43C8` finds almost none of them.
- **H by address**: 0x088D773C (count), 0x088D777C / 0x088D7880 (take, add),
  0x088D6924 (builds H and W from P at departure), 0x088741D4 (copies H to P,
  0x60 bytes).
- **Whole copies of 0x60 bytes**: P→W 0x088D893C, W→P 0x088D8900 (13 callers),
  H→P 0x088741D4, P→S and P cleared 0x08869904, S→P 0x0887EA88 and 0x0887EB20.
- **Fixed arrays of 24**: on the stack in 0x088197A0, game_task 0x09AF4340 and
  0x09B38708; the delivery list at game_task's object `+0x796` (0x09B61A80,
  shown 10 a page).

The raw tables (from DeepSeek scouts, read-only, checked by hand where this
note states a fact) were kept outside the repository.

## Plan

**W moves into Whetstone's save data**, contiguous, N + 1 slots (49 × 4 = 196
bytes; 744 bytes of `rf_save_data` are free). It's reached from the same code
with one or two words changed:

- `pouch_slot`'s `lui 0x6; ori 0xAEA6` becomes the new offset in the `ori`,
  and its clamp `0x19` becomes N + 1;
- each by-address site's `lui 0x7` becomes `lui 0x6` and its `-0x515A` the new
  offset: `rf_save_data` (save `+0x666E0`) is within a signed 16-bit offset of
  save `+0x60000`;
- the copies' `lui 0x6; ori 0xAEA6` take the new offset too.

W isn't in the save file today, and in `rf_save_data` it's saved for nothing,
which is harmless.

**P, H and S stay as they are (24 slots).** Slots 24 on live only in W,
which in `rf_save_data` is saved with the game. The departure build
(0x088D6924) and the P↔W copies copy 24 slots, so they leave the rest of W
alone and nothing needs replacing: the extension is simply never copied.
The one place the game empties W is a quest that hands out its own pouch:
quest start stashes P in S and clears it (0x08869904, when 0x08855410 is
true), and quest end puts it back (0x0887EB20). A Training School quest does so
its own way: 0x08855410 is false, the School's menus (`arcade_task` 0x09A6BDF8)
have stashed P before the quest starts, and its end puts it back by bit 4 of the
players table's flags, save `+0x6AF14` (0x0887EA88). The blob does the same for
the extension: on the quest's first frame it makes both tests, and if either is
true moves slots 24 on into a stash of its own and clears them. It puts them
back on the game's own call to either restore: the quest's end then asks to
save with `game_task` still in, and a save without them would lose them. If
neither call came, it does once the quest's overlay is gone.

**Abandon Quest** gives the pouch back as it was at departure: its ending
(save `+0x2E` 7) copies the hunter's 24 slots (hunter `+0x568`) to P through
EU 0x088741D4, its one call (not for a quest with its own pouch). A quest
that's completed or timed out keeps the pouch instead, less the supply items
(the loop at 0x08879198, bounded as above). The hunter's copy has no slot
past 24, so the blob keeps those from the quest's first frame and writes them
back on that call. A pouch penalty needs the whole pouch as it left
(`rf_pouch_unchanged` past 24), and the blob keeps what it leaves
(`rf_pouch_keep`).

**The bounds of loops over W** are listed per disc by a finder (as
`perks-stun.ts` does) and written by the blob, which knows N from the perks
owned: `0x18` → N, `0x17` → N − 1, `0x19` → N + 1. With no perk N is 24 and
every word is the game's own. EBOOT words are written once a save loads;
game_task's and lobby_task's whenever that overlay is in (they share an
address), checked against the expected word first.

**The fixed arrays** in game_task take 48 on every disc with the code, N or
not; their loops' bounds are N, from the blob's table:

- The **delivery list** (handing items in) is built by 0x09B61A80 from W's
  deliverable items, each slot it takes emptied (0x088D839C), into a table of
  24 `{ item, amount }` at `+0x796` of its 0x810-byte object, followed by
  the list's state (`+0x7F6`–`+0x803`). The table moves past the object's
  end, to `+0x810`, and the object grows to 0x8D0 bytes: the build's pointer
  (`move $s4, $a0` becomes `addiu $s4, $a0, 0x7A`, so its zeroing and its
  stores at `0x796($s4)` land at `+0x810`), the count (0x09B62818), the
  value (0x09B62848) and the draw's page (0x09B62534) read it there, and the
  factory's branch for the class (found by the vtable its destructor loads)
  allocates, clears and constructs 0x8D0. The list draws 10 a page and pages
  by its count, so 48 are 5 pages.
- The **two random picks** of a pouch slot (a Melynx's steal, 0x09AF4340 and
  0x09B38708) list the slots that qualify in a 24-word array at the top of
  their frames, then take one at the hunter's random value modulo the count.
  Each frame grows by 0x60 (the saved registers are below the array), and
  the item goes from the pouch by id (0x088D72A4), whose bounds are N.

**Town** keeps the game's 24. Its screens reach P by slot (the `0x3F28`
sites, sharing a base register with the Item Box's), and P has no room to
grow, so they see a window of 24 of W instead:

- the window's first slot is `pouch_slot`'s `ori`, which the blob rewrites:
  everything that reaches W through `pouch_slot` (the lists, and the P↔W
  copies lobby_task makes after each change) sees the window;
- P holds the window: moving it puts P's 24 back into W, then the new
  window's into P;
- the EBOOT's bounds are the game's in town, so nothing walks past the
  window; a quest has them at N, with the window at 0.

The pouch's lists with a page header ("Items 1/3", ◀ ▶) are one routine
(EU 0x088197A0, its draw 0x088198E4), the Item Box's Put In and the START
menu's Items page among them. Its header's call (0x088199F0,
`print(window, rect, page, pages, …)`) goes through hook 8, which gives the
page shown and prints the window's pages added in, out of N / 8 (the `li 3`
before it). The lists' cursors keep to a page (up and down go round it) and
◀ ▶ turn pages, round from the third to the first, so the blob takes the
pad read: ▶ on the third page with more slots after the window moves it on
by 8 and keeps the press from the game (until it's let go), ◀ on the first
moves it back; at either end the game goes round and the window with it.

The window goes back to 0 when the hunter is free again: the town's frame
(`tick(town)`, the call photo mode takes, EU 0x09A7A578) gives the town
object, whose state (s32 at 0) is 0 with no menu, box or shop open. A list
the box's grid covers for a moment (after Put In) keeps its window. Accepting
a quest, its load, and Item Sets (`rf_pouch_home`, as the sets are the first
24 slots) put it back too, so the departure's copy of P sees the first 24.
A save made with the window moved (a menu that saves without closing first)
keeps where it was in `rf_save_data`'s `pouch_window`; loading copies P's
slots back there and puts the window at 0.

Screens that use only the box (its Combine, Arrange and Sell, which sells
from the box) don't touch the pouch. The START menu's Combine sees the whole
pouch: while its entry runs (the START menu's run call with its Combine
cursor) the window is at 0 and the EBOOT's bounds are N, as in a quest. So
does its Items entry: Exchange keeps the picked slot's number (menu
`+0x58A`) while ◀ ▶ turn pages, and a window moved under it gave that
number to another slot, 8 along for each step, or to an empty one, which
cancels.
Combining reaches the pouch only through `pouch_slot` and the EBOOT's
helpers (`combine_run`, EU 0x0881DB5C, finds its ingredients again by item
with 0x08857558 and asks 0x088569F8 for room for the result), so any two
slots combine and the result stacks or lands anywhere in the pouch; P is
synced from the first 24 when the entry closes.

Its draw (EU 0x088172D8) is the exception: out of a quest it names the item
under the cursor from P by address, whose slots past 24 are the bits after it.
Read as an item, those have names anywhere in memory, and the game crashed
printing one with the cursor on slot 25 or past it. Its branch to P
(0x08817360) is taken out on the disc, which leaves the `pouch_slot` call it
makes in a quest. Its two searches for the result's stack (0x08817C40,
0x08817F8C), whose count turns another colour when it's full, then only walk
W, and are among the bounds.

**Buying, and what the town gives,** goes where the pouch has the item or
room, past the window too. The shops reach P through three of the EBOOT's
functions, each over 24 slots: `count(save, item)` (EU 0x0885AED0, the
"Amount" of an item panel), `room(save, item)` (0x0885AF28, how many a
"How many?" allows, or a gift) and `has_free(save)` (0x08852DF8, whose 0 is
the Buy list's "Item Bag is full"). lobby_task's calls to room and has_free
(3 and 2) go through hook 8, which first moves the
window to the pouch's first slot with the item, or else to its first free
one (has_free asks for that alone); the game's call, and its buy after,
then find it in P. The window goes back to 0 once the shop closes. A count with the box's
count after it (lobby_task's 8 item panels, and 4 in the EBOOT: the
smithy's `creatable`, EU 0x0885DFA0, twice, a material line's "pouch
(box)" and a count over a list of items) comes through hook 8 too, and in
town is answered with what every slot holds, P for the window's; the window
stays where it is. The runtime answers these ahead of the hook's callbacks
([Lists without the freeze](smithy.md#lists-without-the-freeze)).

**The smithy** checks its materials with those counts (Improve's check,
lobby_task EU 0x09AA48F8, is one of the item panels), and takes them with
`spend(menu, item, amount)` (lobby_task EU 0x09AA5C80; 6 calls, a material
each): what P's first stack of the item has (the game's count, then its
add with minus that), the rest from the box (EU 0x0885B9E0). Hook 8 takes
its calls: in town, what that first stack lacks comes out of the pouch's
other slots first, and the game's call takes the rest. The weapon tree and
New gear count the pouch's slots past 24 as well. The Item Box's Take Out asks
`0x09AE7E30(menu, box slot)` whether the box slot holds an item before it takes
one (2 calls, through hook 8 too): the item's record in the EBOOT's table has
the icon's shape at byte 5, 0xff for none. The take itself stacks onto P's
first slot with the item, or fills P's first free one, each searched from slot
0 (EU 0x09ADDA58 and 0x09ADDC84) — the window, in town — so hook 8 moves the
window to the pouch's first slot with the item, or its first free one, first:
the take lands where a quest's does. Buy (to Box) doesn't touch the
pouch.

**The "no bullets" warning** as a quest is taken with a bowgun is
`no_bullets(hunter)` (EU 0x088DA1B0) over P: 1 if no slot holds ammo the gun
can fire. lobby_task's 2 calls (the village's quests and the Guild Hall's) go
through hook 8, which asks it with each 24 slots of the pouch in the window,
then puts the window back.

**Sorting** (SELECT on a list of the pouch) sorts every slot. The game's
sort is `sort(menu, from_save)` (EU 0x088292AC): it squeezes the empty
slots out of 24, of W through `pouch_slot` (from_save 0: the START menu's
Items list, and Combine after it combines) or of P (lobby_task's lists),
then sorts them by item, the bigger stack first (a shell sort,
0x0885C5DC), and finds the hunter's selected slots again by their items
(hunter `+0x648`, `+0x686` and `+0x5F6`). Its calls (3 in the EBOOT, 4 in
lobby_task) go through hook 8, which first sorts all of W the same way:
in town P into the window before (from P) and the window back into P
after; in a quest the hunter's selected slots move with their items. The
game's sort then finds its 24 in order already.

## Testing option: pouchSlots

`pouchSlots` (a `ModsOptions` number, 24 to 48 in steps of 8; not a setting)
gives every save that many slots, in place of the perks' N. Its
patch, `src/patches/pouch-slots.ts`, finds the sites by fingerprint (the
masked words of each function from its start), which match on EU, US, JP
and FUComplete:

- `pouch_slot`'s address and the 2 EBOOT and 17 game_task loads of W, which
  it moves into `rf_save_data` on the disc (W's place is fixed, so this
  doesn't wait for N);
- 44 EBOOT and 12 game_task bounds, which the blob writes from N: `0x18` → N,
  `0x17` → N − 1, `0x19` → N + 1, and the pouch lists' 3 pages → N / 8. The
  EBOOT's are N in a quest and 24 in town (the pages always N / 8);
  game_task's are written on each quest load and frame, only while each site
  still holds the game's word (lobby_task shares the address). With N = 24
  every word is the game's own;
- the pouch lists' header call, the town's frame, lobby_task's calls to
  count, room, has_free, Take Out's check, the bullets check and the sort, and the EBOOT's to
  the sort, for hook 8 (above; the START menu's run calls already go
  through it);
- the delivery list's and the picks' words that give their arrays room for
  48 (above), written on the disc.

Left at 24 for now:

- loops that walk P or W chosen by a flag (the sort's tidy at 0x08829350 and
  0x088293FC, which the blob's sort of every slot leaves with nothing to do);
- the stack copy of 24 in 0x08819810;
- in Whetstone's own code, what decides which pacts are offered (the
  first 24, the hunter's copy).

Whetstone's own pouch code walks the whole pouch through `rf_pouch_live` and
`rf_pouch_size`: bulk combine, easy gathering, the Guild perks' kits, endless
hunts' restock, a weapon rite's material, item sets (registering and
loading every slot), and the pact's penalties (Lost pouch,
Light pack, No rapid fire's Crag and Clust S, Dry and Butterfingers).

## Milestones

1. (Built, testing option.) EU, in a quest: W moved, `pouch_slot` and the W
   loops at N, the item bar scrolling through N, pick-ups filling slots past
   24, the extension carried past the quest's end (kept in W, see above).
2. (Built, testing option.) Town: the pouch's lists paging through N, a
   window of W in P.
3. (Built.) The perks on the Guild chart (the Field Pouch island), N from them.
4. (Built.) The delivery list and a Melynx's steal take 48; Whetstone's own
   pouch code walks all N.
5. US, JP and FUComplete: played on each (the finders already match all four), `check:discs`.
