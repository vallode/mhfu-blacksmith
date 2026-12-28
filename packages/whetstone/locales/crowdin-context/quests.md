# quests.json — Bestiary, Item List, Hunt Statistics, Send All, End Quest, Endless Hunts & Snappy Litter!

Strict PSP HUD rules (enforced automatically on every PR):

- **Preserve `printf` placeholders (`%s`, `%d`, `%u`, `%02d`) in exact order and type.** Reordering or omitting one will crash the game.
- **Preserve MHFU control codes:** `~C00`–`~C19` (colours — close opened runs with `~C00`), `~B00`–`~B09` (button icons), `~I00`–`~I06` (item icons).
- **Line wrapping & box width:** MHFU HUD boxes do not auto-wrap unless noted. Keep every line within its column limit and do not exceed the max line count.
- **Font characters:** ASCII, Latin-1 accented letters (`á é í ó ú ñ ü ¡ ¿ Á É Í Ó Ú Ñ Ü`, etc.) and `★ ● × … —`. Use straight quotes `"` and `'`, never curly quotes or emoji.

## Object limits in this file

- **`bestiary.o`** (37 strings): Bestiary label (max 45 cols, 1 line). · Bestiary label (max 29 cols, 1 line). · Bestiary label (max 24 cols, 1 line). · Bestiary page tab title (max 14 cols, 1 line). · Bestiary label (max 37 cols, 1 line).
- **`endless.o`** (9 strings): Single-line UI text in endless.o (max 15 cols, 1 line). · In-game help bar / confirmation prompt (max 32 cols × 3 lines). · Single-line UI text in endless.o (max 19 cols, 1 line). · In-game help bar / confirmation prompt (max 32 cols × 4 lines). · Single-line UI text in endless.o (max 50 cols, 1 line).
- **`hunt-share.o`** (4 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`hunt-stats.o`** (86 strings): Single-line UI text in hunt-stats.o (max 16 cols, 1 line). · Single-line UI text in hunt-stats.o (max 15 cols, 1 line). · Single-line UI text in hunt-stats.o (max 11 cols, 1 line). · Single-line UI text in hunt-stats.o (max 12 cols, 1 line). · Single-line UI text in hunt-stats.o (max 13 cols, 1 line).
- **`item-list.o`** (33 strings): Single-line UI text in item-list.o (max 45 cols, 1 line). · Single-line UI text in item-list.o (max 15 cols, 1 line). · Single-line UI text in item-list.o (max 14 cols, 1 line). · Single-line UI text in item-list.o (max 10 cols, 1 line). · Single-line UI text in item-list.o (max 12 cols, 1 line).
- **`quest-end.o`** (7 strings): Single-line UI text in quest-end.o (max 18 cols, 1 line). · Single-line UI text in quest-end.o (max 15 cols, 1 line). · In-game help bar / confirmation prompt (max 32 cols × 3 lines).
- **`quest-time.o`** (1 strings): Single-line UI text in quest-time.o (max 16 cols, 1 line).
- **`reward-colors.o`** (6 strings): Single-line UI text in reward-colors.o (max 18 cols, 1 line). · Single-line UI text in reward-colors.o (max 20 cols, 1 line). · Single-line UI text in reward-colors.o (max 17 cols, 1 line).
- **`send-all.o`** (2 strings): Single-line UI text in send-all.o (max 27 cols, 1 line). · In-game help bar / confirmation prompt (max 32 cols × 3 lines).
- **`bestiary.families`**: Bestiary monster family header (max 20 cols, 1 line).
- **`bestiary.parts`**: Bestiary hitzone part name (max 11 cols, 1 line).
- **`quests.*.label`**: Quest card top banner (LABEL_MAX=20: max 20 cols, 1 line).
- **`quests.*.title / monsters / client`**: max 28 cols, 1 line.
- **`quests.*.goal / fail`**: max 28 cols × 2 lines.
- **`quests.*.details`**: max 28 cols × 8 lines.
