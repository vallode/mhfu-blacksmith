# box-pouch.json — Item Box, Item Sets, Wardrobe, Favorites, Bulk Combine, Put All & Pokke Farm

Strict PSP HUD rules (enforced automatically on every PR):

- **Preserve `printf` placeholders (`%s`, `%d`, `%u`, `%02d`) in exact order and type.** Reordering or omitting one will crash the game.
- **Preserve MHFU control codes:** `~C00`–`~C19` (colours — close opened runs with `~C00`), `~B00`–`~B09` (button icons), `~I00`–`~I06` (item icons).
- **Line wrapping & box width:** MHFU HUD boxes do not auto-wrap unless noted. Keep every line within its column limit and do not exceed the max line count.
- **Font characters:** ASCII, Latin-1 accented letters (`á é í ó ú ñ ü ¡ ¿ Á É Í Ó Ú Ñ Ü`, etc.) and `★ ● × … —`. Use straight quotes `"` and `'`, never curly quotes or emoji.

## Object limits in this file

- **`combine-list.o`** (9 strings): What △ changes Combine to, after its icon (max 14 cols, 1 line). · Combine's empty list (max 22 cols, 1 line). · Title of Combine's list, before its page number (max 12 cols, 1 line). · Label in Combine's card, as the game's Combo List has it (max 10 cols, Materials 20, 1 line). · A chance or amount not known yet, in Combine's card (max 9 cols, 1 line).
- **`combine.o`** (4 strings): Single-line UI text in combine.o (max 13 cols, 1 line). · Single-line UI text in combine.o (max 10 cols, 1 line). · Single-line UI text in combine.o (max 29 cols, 1 line). · Single-line UI text in combine.o (max 15 cols, 1 line).
- **`farm-upgrades.o`** (4 strings): Single-line UI text in farm-upgrades.o (max 15 cols, 1 line). · Multi-line UI text in farm-upgrades.o (max 22 cols × 3 lines). · Single-line UI text in farm-upgrades.o (max 21 cols, 1 line). · Multi-line UI text in farm-upgrades.o (max 23 cols × 3 lines).
- **`favorites.o`** (11 strings): Multi-line UI text in favorites.o (max 20 cols × 2 lines). · Single-line UI text in favorites.o (max 16 cols, 1 line). · Single-line UI text in favorites.o (max 9 cols, 1 line). · Single-line UI text in favorites.o (max 13 cols, 1 line). · Single-line UI text in favorites.o (max 11 cols, 1 line).
- **`harvest.o`** (9 strings): Single-line UI text in harvest.o (max 32 cols, 1 line). · Single-line UI text in harvest.o (max 15 cols, 1 line). · Single-line UI text in harvest.o (max 38 cols, 1 line). · Single-line UI text in harvest.o (max 13 cols, 1 line). · Single-line UI text in harvest.o (max 16 cols, 1 line).
- **`item-filters.o`** (12 strings): Row of the Item Box's Show list (max 15 cols, 1 line).
- **`item-sets.o`** (15 strings): Single-line UI text in item-sets.o (max 22 cols, 1 line). · Single-line UI text in item-sets.o (max 14 cols, 1 line). · Single-line UI text in item-sets.o (max 13 cols, 1 line). · Single-line UI text in item-sets.o (max 10 cols, 1 line). · Single-line UI text in item-sets.o (max 15 cols, 1 line).
- **`put-all.o`** (8 strings): Single-line UI text in put-all.o (max 26 cols, 1 line). · Single-line UI text in put-all.o (max 29 cols, 1 line). · Single-line UI text in put-all.o (max 10 cols, 1 line). · Single-line UI text in put-all.o (max 11 cols, 1 line). · Single-line UI text in put-all.o (max 12 cols, 1 line).
- **`wardrobe.o`** (39 strings): Single-line UI text in wardrobe.o (max 14 cols, 1 line). · Single-line UI text in wardrobe.o (max 22 cols, 1 line). · Single-line UI text in wardrobe.o (max 12 cols, 1 line). · Single-line UI text in wardrobe.o (max 11 cols, 1 line). · Single-line UI text in wardrobe.o (max 17 cols, 1 line).
