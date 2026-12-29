# village.json — Pokke Village, House, Felyne Kitchen Cook-off, Vallode bird, Gathering Hall & Comrades

Strict PSP HUD rules (enforced automatically on every PR):

- **Preserve `printf` placeholders (`%s`, `%d`, `%u`, `%02d`) in exact order and type.** Reordering or omitting one will crash the game.
- **Preserve MHFU control codes:** `~C00`–`~C19` (colours — close opened runs with `~C00`), `~B00`–`~B09` (button icons), `~I00`–`~I06` (item icons).
- **Line wrapping & box width:** MHFU HUD boxes do not auto-wrap unless noted. Keep every line within its column limit and do not exceed the max line count.
- **Font characters:** ASCII, Latin-1 accented letters (`á é í ó ú ñ ü ¡ ¿ Á É Í Ó Ú Ñ Ü`, etc.) and `★ ● × … —`. Use straight quotes `"` and `'`, never curly quotes or emoji.

## Object limits in this file

- **`chef-duel.o`** (52 strings): Single-line UI text in chef-duel.o (max 20 cols, 1 line). · Chef cook-off rules page line (RULES_W=460: max 62 cols, 1 line). · Single-line UI text in chef-duel.o (max 23 cols, 1 line). · Single-line UI text in chef-duel.o (max 9 cols, 1 line). · Single-line UI text in chef-duel.o (max 14 cols, 1 line).
- **`early-tigrex.o`** (6 strings): Multi-line UI text in early-tigrex.o (max 25 cols × 5 lines). · Multi-line UI text in early-tigrex.o (max 26 cols × 5 lines). · Multi-line UI text in early-tigrex.o (max 26 cols × 4 lines). · Multi-line UI text in early-tigrex.o (max 25 cols × 2 lines). · Multi-line UI text in early-tigrex.o (max 24 cols × 4 lines).
- **`face-gender.o`** (30 strings): Single-line UI text in face-gender.o (max 17 cols, 1 line). · Single-line UI text in face-gender.o (max 19 cols, 1 line). · Single-line UI text in face-gender.o (max 18 cols, 1 line). · In-game help bar / confirmation prompt (max 35 cols × 3 lines). · In-game help bar / confirmation prompt (max 36 cols × 3 lines).
- **`felyne-rename.o`** (2 strings): Single-line UI text in felyne-rename.o (max 15 cols, 1 line). · Single-line UI text in felyne-rename.o (max 22 cols, 1 line).
- **`hall-meals.o`** (15 strings): Single-line UI text in hall-meals.o (max 17 cols, 1 line). · Multi-line UI text in hall-meals.o (max 13 cols × 2 lines). · Single-line UI text in hall-meals.o (max 12 cols, 1 line). · Single-line UI text in hall-meals.o (max 13 cols, 1 line). · Single-line UI text in hall-meals.o (max 14 cols, 1 line).
- **`peddler-stock.o`** (13 strings): Row of the Peddling Granny's Show list (max 15 cols, 1 line).
- **`requests-board.o`** (38 strings): Single-line UI text in requests-board.o (max 21 cols, 1 line). · Single-line UI text in requests-board.o (max 12 cols, 1 line). · Single-line UI text in requests-board.o (max 19 cols, 1 line). · Single-line UI text in requests-board.o (max 23 cols, 1 line). · Single-line UI text in requests-board.o (max 11 cols, 1 line).
- **`requests.o`** (122 strings): Single-line UI text in requests.o (max 22 cols, 1 line). · Single-line UI text in requests.o (max 25 cols, 1 line). · Single-line UI text in requests.o (max 21 cols, 1 line). · Single-line UI text in requests.o (max 16 cols, 1 line). · Single-line UI text in requests.o (max 18 cols, 1 line).
- **`save-anywhere.o`** (2 strings): Single-line UI text in save-anywhere.o (max 15 cols, 1 line). · Single-line UI text in save-anywhere.o (max 21 cols, 1 line).
- **`village-bird.o`** (9 strings): Vallode NPC dialogue box (max 44 cols × 4 lines). · Vallode NPC dialogue box (max 44 cols × 5 lines).
