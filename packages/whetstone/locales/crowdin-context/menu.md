# menu.json — START menu, settings, welcome window, HUD, camera, sound, accessibility & online

Strict PSP HUD rules (enforced automatically on every PR):

- **Preserve `printf` placeholders (`%s`, `%d`, `%u`, `%02d`) in exact order and type.** Reordering or omitting one will crash the game.
- **Preserve MHFU control codes:** `~C00`–`~C19` (colours — close opened runs with `~C00`), `~B00`–`~B09` (button icons), `~I00`–`~I06` (item icons).
- **Line wrapping & box width:** MHFU HUD boxes do not auto-wrap unless noted. Keep every line within its column limit and do not exceed the max line count.
- **Font characters:** ASCII, Latin-1 accented letters (`á é í ó ú ñ ü ¡ ¿ Á É Í Ó Ú Ñ Ü`, etc.) and `★ ● × … —`. Use straight quotes `"` and `'`, never curly quotes or emoji.

## Object limits in this file

- **`area-exits.o`** (4 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`auto-climb.o`** (5 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`buff-timers.o`** (4 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`button-icons.o`** (7 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`camera.o`** (30 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`colour-blind.o`** (5 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`damage.o`** (10 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`frames60.o`** (4 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`hall-entry.o`** (29 strings): A map's name (max 24 cols, 1 line).
- **`hall-marks.o`** (16 strings): Gathering Hall server error box (max 42 cols × 4 lines). · Online Gathering Hall's title bar (max 23 cols, 1 line). · A hall in the Online Gathering Hall's list, before its number (max 5 cols with the space, 1 line). · How many hunters a hall in the Online Gathering Hall's list has, before the number (max 18 cols with the space, 1 line). · Online Gathering Hall text (max 20 cols, 1 line). · Online Gathering Hall heading, before the minutes (max 19 cols, 1 line). · Minutes, after a number (max 6 cols with the space, 1 line).
- **`helmet.o`** (4 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`hitboxes.o`** (4 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`horn-songs.o`** (48 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line). · HUD / menu coloured heading (max 20 cols, 1 line). · Hunting Horn song name in HUD overlay (max 24 cols, 1 line).
- **`intro.o`** (14 strings): Welcome / update window line (max 60 cols, 1 line).
- **`last-played.o`** (1 strings): Single-line UI text in last-played.o (max 17 cols, 1 line).
- **`light-sensitivity.o`** (4 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`link.o`** (26 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line). · Single-line UI text in link.o (max 18 cols, 1 line). · Single-line UI text in link.o (max 23 cols, 1 line). · Discord link window / help (max 28 cols × 6 lines). · Single-line UI text in link.o (max 12 cols, 1 line). · Discord link window / help (max 49 cols × 6 lines). · Single-line UI text in link.o (max 36 cols, 1 line). · Single-line UI text in link.o (max 16 cols, 1 line).
- **`lost-stamina.o`** (4 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`menu.o`** (9 strings): START menu help bar line (max 34 cols, 1 line). · Whetstone settings tab title, centered between L and R (max 18 cols, 1 line).
- **`mitigation.o`** (1 strings): Single-line UI text in mitigation.o (max 13 cols, 1 line).
- **`monster-hp.o`** (5 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 29 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`new-gestures.o`** (1 strings): Single-line UI text in new-gestures.o (max 11 cols, 1 line).
- **`photo.o`** (40 strings): Photo mode control legend (max 34 cols × 3 lines). · Photo panel row label (NAME_ROOM=16: max 15 cols, 15 UTF-8 bytes). · Photo panel value or tab title (max 12 cols, 1 line). · Whetstone setting name (max 20 cols, 23 UTF-8 bytes). · Photo mode help box (max 28 cols × 6 lines). · Option value between arrows (max 9 cols, 1 line). · Photo mode help box (max 34 cols × 6 lines).
- **`ppsspp-text.o`** (4 strings): PPSSPP setup window (max 49 cols × 8 lines). · Single-line UI text in ppsspp-text.o (max 12 cols, 1 line). · PPSSPP setup help (max 28 cols × 6 lines).
- **`ratio.o`** (15 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line). · HUD width preview panel line (max 34 cols × 1 lines, 44 UTF-8 bytes). · HUD width preview panel line (max 34 cols × 2 lines, 44 UTF-8 bytes).
- **`see-through.o`** (2 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines).
- **`sharpness-edge.o`** (4 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`signal-bars.o`** (4 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`silhouette.o`** (11 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`sound-levels.o`** (5 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`swap-confirm.o`** (4 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`target-camera.o`** (11 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`true-values.o`** (4 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`village-ghosts.o`** (24 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 28 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
- **`village-night.o`** (5 strings): START → Whetstone setting label (NAME_ROOM=24: max 20 cols, 23 UTF-8 bytes). · START → Whetstone help box (max 29 cols × 6 lines). · Whetstone setting value between ◀ ▶ arrows (max 9 cols, 1 line).
