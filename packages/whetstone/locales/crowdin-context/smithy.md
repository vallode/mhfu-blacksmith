# smithy.json — Smithy: Weapon Tree, Wishlist, New Gear, Improve Pips, Weapon Naming & Merchant Gear

Strict PSP HUD rules (enforced automatically on every PR):

- **Preserve `printf` placeholders (`%s`, `%d`, `%u`, `%02d`) in exact order and type.** Reordering or omitting one will crash the game.
- **Preserve MHFU control codes:** `~C00`–`~C19` (colours — close opened runs with `~C00`), `~B00`–`~B09` (button icons), `~I00`–`~I06` (item icons).
- **Line wrapping & box width:** MHFU HUD boxes do not auto-wrap unless noted. Keep every line within its column limit and do not exceed the max line count.
- **Font characters:** ASCII, Latin-1 accented letters (`á é í ó ú ñ ü ¡ ¿ Á É Í Ó Ú Ñ Ü`, etc.) and `★ ● × … —`. Use straight quotes `"` and `'`, never curly quotes or emoji.

## Object limits in this file

- **`decoration-names.o`** (2 strings): Single-line UI text in decoration-names.o (max 11 cols, 1 line). · Single-line UI text in decoration-names.o (max 12 cols, 1 line).
- **`improve-pips.o`** (8 strings): Single-line UI text in improve-pips.o (max 10 cols, 1 line). · Single-line UI text in improve-pips.o (max 14 cols, 1 line). · Single-line UI text in improve-pips.o (max 9 cols, 1 line). · Single-line UI text in improve-pips.o (max 17 cols, 1 line). · Single-line UI text in improve-pips.o (max 16 cols, 1 line).
- **`new-gear.o`** (2 strings): Single-line UI text in new-gear.o (max 9 cols, 1 line). · Single-line UI text in new-gear.o (max 15 cols, 1 line).
- **`weapon-rite.o`** (30 strings): Single-line UI text in weapon-rite.o (max 12 cols, 1 line). · Multi-line UI text in weapon-rite.o (max 24 cols × 4 lines). · Multi-line UI text in weapon-rite.o (max 22 cols × 5 lines). · Multi-line UI text in weapon-rite.o (max 22 cols × 3 lines). · Multi-line UI text in weapon-rite.o (max 23 cols × 4 lines).
- **`weapon-tree.o`** (59 strings): Single-line UI text in weapon-tree.o (max 17 cols, 1 line). · Single-line UI text in weapon-tree.o (max 19 cols, 1 line). · Single-line UI text in weapon-tree.o (max 16 cols, 1 line). · Single-line UI text in weapon-tree.o (max 22 cols, 1 line). · Single-line UI text in weapon-tree.o (max 12 cols, 1 line).
- **`wishlist.o`** (48 strings): Single-line UI text in wishlist.o (max 16 cols, 1 line). · Single-line UI text in wishlist.o (max 23 cols, 1 line). · Single-line UI text in wishlist.o (max 22 cols, 1 line). · Single-line UI text in wishlist.o (max 30 cols, 1 line). · Single-line UI text in wishlist.o (max 12 cols, 1 line).
