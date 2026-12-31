# perks.json — Guild perks sea chart, perk names, descriptions & unlock gates

Strict PSP HUD rules (enforced automatically on every PR):

- **Preserve `printf` placeholders (`%s`, `%d`, `%u`, `%02d`) in exact order and type.** Reordering or omitting one will crash the game.
- **Preserve MHFU control codes:** `~C00`–`~C19` (colours — close opened runs with `~C00`), `~B00`–`~B09` (button icons), `~I00`–`~I06` (item icons).
- **Line wrapping & box width:** MHFU HUD boxes do not auto-wrap unless noted. Keep every line within its column limit and do not exceed the max line count.
- **Font characters:** ASCII, Latin-1 accented letters (`á é í ó ú ñ ü ¡ ¿ Á É Í Ó Ú Ñ Ü`, etc.) and `★ ● × … —`. Use straight quotes `"` and `'`, never curly quotes or emoji.

## Object limits in this file

- **`perks.o`** (706 strings): Guild perk name, region or milestone label (max 30 cols, 1 line). · Guild perk effect description (single line, max 64 cols). · Guild perks notice / dialog (max 36 cols × 6 lines). · Guild perks notice / dialog (max 36 cols × 2 lines). · START → Whetstone setting label (NAME_BYTES=23: max 19 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value, between ◀ ▶ arrows or before a tick box or button (max 9 cols, 1 line).
