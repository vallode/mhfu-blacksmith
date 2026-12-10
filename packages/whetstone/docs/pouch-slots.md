# More pouch slots: design note

Guild perks that give the item pouch more slots, 8 at a time (a page of the
START menu's Items list), up to 48. The hunter reaches them with the game's
own controls: the item bar scrolls on past slot 24, and every pouch search
(supplies, combining, ammo, the Map, deliveries) sees them.

Not built yet. This note holds the plan and what it rests on. Addresses are
EU unless marked.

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

**P, H and S stay as they are (24 slots) and get an extension** for slots 24
on: P's in `rf_save_data` (saved), H's and S's in the blob. Code that walks
them by address can't simply loop further, or it writes into what follows
them, so those functions are replaced whole by blob C that walks both parts
(a `j` over the first two words, as an entry hook). They're short leaf
functions.

**The bounds of loops over W** are listed per disc by a finder (as
`perks-stun.ts` does) and written by the blob, which knows N from the perks
owned: `0x18` → N, `0x17` → N − 1, `0x19` → N + 1. With no perk N is 24 and
every word is the game's own. EBOOT words are written once a save loads;
game_task's and lobby_task's whenever that overlay is in (they share an
address), checked against the expected word first.

**The fixed arrays** grow with their functions' frames, or those functions are
replaced.

**Town** keeps the game's 24 for its own screens at first. The Item Box and
the Items page then get pages (L and R) that swap the shown 24 with the
extension, which is fine in a menu, unlike the item bar.

## Milestones

1. EU, in a quest: W moved, `pouch_slot` and the W loops at N, the item bar
   scrolling through N, pick-ups filling slots past 24, the extension carried
   to P at the quest's end. Checked headless from the EU quest savestate.
2. Town: P's helpers walking the extension, the Item Box and Items pages.
3. The perks on the Guild chart (the Field Pouch island), N from them.
4. US, JP and FUComplete: the finders on every disc, `check:discs`.
