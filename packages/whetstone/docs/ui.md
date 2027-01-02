# The UI book

What Whetstone can draw in the game, and the one way to draw each thing. Read
it before adding or changing a window, a menu, a notice or a HUD mark, and
look at the pictures:

    pnpm --filter whetstone hunt book               # every section
    pnpm --filter whetstone hunt book tabs windows  # the sections whose titles have these words

It crops each picture below from this checkout's own build and prints where it
is, with a page of them all (`book.html`). A `shot` comment names a scene of
the tour ([Pictures of the game's screens](screenshots.md)) and a crop of it,
`x,y,w,h`, then its caption. The screen is 480 by 272.

**The rule over all of these:** it should look as if Capcom had drawn it. If the
game has a menu for the thing, extend that menu. If it has a piece for it, use
the piece. Something new is for when it has neither.

## Which surface

| It is                                                 | Draw it as                        |
| ----------------------------------------------------- | --------------------------------- |
| More rows for a menu the game has                     | rows of that menu                 |
| A list to pick from, or settings                      | [List window](#list-window)       |
| Help, a card, a question                              | [Framed window](#framed-window)   |
| Something to read or look up, a screen full           | [Book](#book)                     |
| Things to manage or numbers to compare, a screen full | [Two windows](#two-windows)       |
| An offer from the Guild                               | [Parchment card](#parchment-card) |
| Word of something that just happened                  | [Notice](#notice)                 |
| A button that works right now, in a quest             | [HUD strip](#hud-strip)           |

Never bare text over the 3D scene, and nothing smooth, rounded or faded at the
ends: it clashes with the game's pixel art.

## List window

The START menu's: a light bar with a yellow title, white rows with a line
under each, the green bar on the chosen one.

`rf_list_window(hud, x, y, RF_LIST_WIDTH(columns), tall, rows, names, title, cursor)`
(`blob/rf.h`). `tall` is the window's height in rows: give the tallest page's,
so it doesn't change size from page to page. Copy `blob/item-filters.c`,
`draw_choices`.

<!-- shot: start 340,22,140,232: The game's, with Whetstone's rows from Save game down. -->
<!-- shot: village-peddler-filters 8,104,136,154: A filter list on SELECT. -->

## Settings rows

A list window whose rows have a value. The look of a row says what it takes
(`RF_ROW_*`, `blob/rf.h`): a tick box is a switch, a button's icon opens a
window, green arrows are a choice, with a pip for each value when there are more than
two. Its help is a framed window to the left. A new setting goes in with
`rf_add_setting` and gets all this from `blob/menu.c`; don't draw one. A list of
its own, as photo mode's panel is, draws the same rows with `blob/rows.h`.

<!-- shot: whetstone-hud 0,20,480,220: Every kind of row but a grey one. -->
<!-- shot: whetstone-online 232,20,248,220: Grey: can't be used now. -->
<!-- shot: start-photo-mode 232,0,248,240: A panel's own list. -->

## Framed window

The item card's stitched frame, see-through. `rf_draw_window(hud, &rect, text, alpha)`
with an `rf_rect` of style 0 (`blob/rf-util.h`), glyphs 14, line height 16,
text 8 in from the left and 9 down. Title in yellow, on the first line.

It's see-through, and all a layer's text is drawn over all its boxes, so what's under it shows.
Over other text, fill it first, as `draw_question` does in `blob/wishlist.c`.

<!-- shot: start 0,180,280,74: Help. -->
<!-- shot: start-photo-mode-gear 0,162,176,110: A card. -->
<!-- shot: smithy-wishlist-remove 122,94,244,80: Over text, filled first. -->

## Book

A full screen to look things up in: the list in a framed window on the left, a
parchment page with tabs on the right, on a dark desk. Include `blob/book.h`:
`book_open`, `draw_panel`, `draw_chosen`, `draw_stack`, `draw_tabs`,
`book_close`. Copy `blob/item-list.c`.

<!-- shot: start-monster-list 0,0,480,272 -->
<!-- shot: start-item-list 0,0,480,272 -->

## Two windows

A full screen to manage things in, as the smithy's: details on the left, the
list on the right, a title bar and the zenny on top, the buttons along the
foot. The frames are the smithy's own (`rf_tree_frame`, `rf_tree_title_bar`,
`rf_tree_zenny`: `blob/weapon-tree.c`, `blob/wishlist.c`). A table of numbers
is one window over the whole screen (`blob/hunt-stats.c`).

<!-- shot: smithy-weapon-tree 0,0,480,272 -->
<!-- shot: smithy-wishlist 0,0,480,272 -->
<!-- shot: results-statistics-quest 0,0,480,272 -->

## Parchment card

The quest sheet's paper: the pact's three cards, the request board, the
emergency quest. The border's marks say how hard it is, as the game's
do: olive for gathering, plum for a hunt, crimson for slaying. A red paw stamp
is taken or done. Parchment, stars, paw and marks are drawn by `blob/pact-window.c`
and `blob/requests-board.c`.

<!-- shot: pact-picked 0,34,480,216 -->
<!-- shot: start-requests 0,0,480,272 -->
<!-- shot: emergency-offer 0,54,236,218 -->

## Notice

One line in a framed window, top middle, sized to its text, gone by itself in a
few seconds: yellow for good news, soft red for bad, an icon before it if it's about an
item. It never takes a button. Copy `toast_strip` in `blob/pact-window.c` (in a
quest) or `toast` in `blob/requests.c` (in town). The tour has no picture of one yet.

## HUD strip

A button that works now, in a quest: the item bar's name strip (sprites 33, 34
and 35 of the HUD's sheet), in the bottom left, level with the item bar. An icon and two
words at most. Copy `prompt` in `blob/quest-end.c`.

A framed window was tried here and was too much; see-through bands with thin
gold lines were turned down as wrong for the game.

<!-- shot: fight-carving 0,200,480,72: End Quest, left; the game's own strip, right. -->

## HUD marks

What's drawn over play. Each is small, says one thing, and has a setting.

| Mark                         | Code                                   |
| ---------------------------- | -------------------------------------- |
| Damage numbers               | `blob/damage.c`                        |
| Monster gauge, bottom middle | `blob/monster-hp.c`, `monster-gauge.h` |
| Buffs, by the hunter's name  | `blob/buff-timers.c`                   |
| Button over a gathering spot | `blob/perks-gathering.c`               |
| Signal bars, on name plates  | `blob/signal-bars.c`                   |
| Marks by a hunter's name     | `blob/hunter-marks.c`                  |
| Horn songs, holding L        | `blob/horn-songs.c`                    |

New ones use the HUD's sheet, or 16 by 16 icons in the item icons' style. Place them with
`rf_ratio_*` (`blob/ratio.c`), so HUD size and width carry to them, and
hide them when the HUD is hidden.

<!-- shot: fight-buffs 0,0,240,80: Buffs after the name. -->
<!-- shot: fight-hit 60,0,420,272: Damage numbers and the monster's gauge. -->

## Text

- 14-pixel glyphs, 7 a column, lines 16 apart. Where a full screen needs more, 12-pixel
  glyphs, 6 a column (`SMALL`). Nothing smaller.
- Measure in columns with `rf_columns` and cut with `rf_fit`, never by `strlen`: an icon or a
  symbol takes two columns, a colour code none. Place whatever follows a translated string
  by measuring it at draw time, never at a fixed pixel offset.
- English on every disc, translated by `localization.md`'s files. Keep each phrase one
  string, so it can be, and set its column and line budget in `src/locale-limits.ts` where
  neighbours (tabs, counts) can touch.
- Text on parchment has the 1-pixel black shadow (`print_shadow`).
- Names in the game's own words: Item Box, Comrade, faint, zenny as `900z`.

## Colour

Text colours are the game's `~C` codes. One meaning each:

| Colour   | Code   | Means                                     |
| -------- | ------ | ----------------------------------------- |
| White    | `~C00` | plain text, a switch that's off           |
| Yellow   | `~C05` | a title, a value, the row you're on       |
| Peach    | `~C06` | a label on parchment                      |
| Grey     | `~C10` | can't be used now                         |
| Green    | `~C03` | enough, ready                             |
| Amber    | `~C24` | partly there                              |
| Soft red | `~C02` | short, failed, lost, or the answer `[No]` |

Elements and hits have colours of their own ([Damage numbers](hud.md#damage-numbers)).

Filled shapes: the chosen row's green is `0x109C42` (the game's bar, drawn by it),
gold is `0xf0d040`, a line on leather `0x8a6a40`. There are four golds in the code
now (`0xf0d040`, `0xf0c040`, `0xffd21e`, `0xffff50`); don't add a fifth.

Colour is never the only sign: READY is a word as well as green, and a tick
box is filled as well as yellow.

## Buttons and sounds

| Press   | Does                                                          | Sound                                                            |
| ------- | ------------------------------------------------------------- | ---------------------------------------------------------------- |
| Confirm | chooses                                                       | `SOUND_CHOOSE`                                                   |
| Back    | one step back                                                 | `SOUND_BACK`                                                     |
| D-pad   | moves, round at the ends                                      | `SOUND_MENU_MOVE` in a START menu window, `SOUND_MOVE` elsewhere |
| L and R | turn tabs or pages                                            | `SOUND_PAGE`                                                     |
| SELECT  | the list's other view, or its filter                          |                                                                  |
| △ and □ | the screen's own two actions; □ is Info where the game has it |                                                                  |
| START   | closes everything                                             |                                                                  |
| Refused |                                                               | `SOUND_REFUSED`                                                  |

- × confirms on EU and US, ○ on JP, and a setting swaps them. Read the pad with
  `rf_confirm_button()` and `rf_back_button()`. Pick the icon with `rf_confirm_is_cross()`,
  or copy a translated string holding `~B01`/`~B00` through `rf_copy_buttons`
  (`blob/rf-util.h`: `blob/item-sets.c`, `blob/wardrobe.c`). Never write `~B01` for confirm
  by itself.
- A window that takes buttons holds the pad (`blob/pad-lock.h`).

## Limits

- **10 button icons a frame**, over the whole HUD. Past that they're blank.
- **128 text runs a layer a frame.** A line is one, and each colour change another.
- **About 3,600 fills a frame**, the game's included. Draw a sprite, not a shape made of fills.
- Put back what you change of the printer's (glyph size, colour, layer) and the HUD's layer.
- Anchor touching full-screen windows and bottom-right button hints with `rf_ratio_side`
  (`RF_RATIO_LEFT`, `RF_RATIO_RIGHT`, and `RF_RATIO_AUTO` after: `blob/weapon-tree.c`,
  `blob/wishlist.c`), or wrap a single centred screen in `rf_ratio_middle` and
  `rf_ratio_middle_done` (`blob/hunt-stats.c`), so widescreen and adjusted HUD widths keep
  them aligned.
- Keep 16 pixels clear at the foot of the screen: a phone's navigation bar covers about 11.

## Tabs

L and R turn them, round the ends.

- **Every name fits:** L and R at the ends of one row, every name between them,
  this one yellow over a gold line.
- **They don't:** L, this tab's name and its number, R.

The green arrows are for the pages of one list, not for tabs.

<!-- shot: start-monster-hitzones 164,10,310,24: In a book (`draw_tabs`, `blob/book.h`). -->
<!-- shot: start-hunt-statistics 6,8,470,30: Over a table. -->
<!-- shot: smithy-wishlist 236,26,240,28: Over a list, whose pages have the arrows. -->
<!-- shot: whetstone-hud 230,22,250,42: Too many names to fit. -->
<!-- shot: start-photo-mode 232,4,240,24: Photo mode, the same. -->

## The chosen row

| In                         | It has                                         |
| -------------------------- | ---------------------------------------------- |
| A list                     | the game's green bar, `0x109C42`, nothing else |
| Settings (rows of a value) | a yellow name and an arrow                     |
| Cards                      | a gold frame                                   |
| A grid of cells            | the game's pale frame                          |

<!-- shot: start 340,44,140,46: A list. -->
<!-- shot: start-monster-list 8,34,152,66: A book's list, the same bar. -->
<!-- shot: whetstone-hud 232,58,248,54: Settings. -->
<!-- shot: start-requests 0,0,232,104: Cards. -->
<!-- shot: box-layered-armor-pieces 4,70,236,60: Cells. -->

## Yes or no

What opened the question decides its look, so that no double press can answer it.

- **Confirm opened it:** the game's `[Yes]` and `[No]` with a cursor, starting on No.
  `rf_answers` draws them and `rf_answer_step` moves the cursor (`blob/rf.h`).
- **Another button opened it** (△ Register, □ Delete, SELECT Remove): × Yes, ○ No,
  copied through `rf_copy_buttons` (`blob/item-sets.c`, `blob/wardrobe.c`) or chosen with
  `rf_confirm_is_cross()` so JP discs and the swap setting show the right icons.

Always "Yes" and "No", and the question names what's lost. On parchment, put the
answers on a dark strip: `[No]`'s red can't be read on the paper.

<!-- shot: quest-end-ask 228,38,248,136: Opened with confirm. -->
<!-- shot: smithy-wishlist-remove 122,94,244,80: Opened with SELECT. -->

## Button hints

White, in the bottom right of the window they're about: `rf_hints`, or
`rf_button_hint` for one. A full screen of two windows has them under the right
one, on a dark strip, as the scene behind may be bright.

- **Never say how to go back or close.** No Back, Close, Leave, Cancel or OK. It's
  the same button everywhere, so it needs no words, and so it must always work: the
  back button goes one step back from every window, and a window with nothing to
  choose closes on confirm too.
- The one exception is a screen that uses the back button for something else,
  which says START: photo mode, and the Discord link while buttons are entered.
- Name only what does something now. With nothing to name, there's no hint.
- The order: D-pad, L and R, confirm, △, □, SELECT, START.
- Added to one of the game's own rows of hints, one is written as they are: no space
  (`~B02Favorite`), and the game's own Cancel stays.
- One word, a verb, capitalised, a space after the icon. Leave the D-pad out when
  space or icons are short.

<!-- shot: hall-perks 310,240,170,30: In the window. -->
<!-- shot: start-item-list 6,236,154,28: In a list. -->
<!-- shot: box-layered-armor 0,162,180,110: Too many for a line: a window of their own. -->
<!-- shot: smithy-weapon-tree 0,250,480,22: Under two windows. -->

## Values

In capitals, as the game's Options: OFF, NORMAL, SHOWN. The name of a thing stays as
it is (Wave).

<!-- shot: start-options 232,40,240,84: The game's Options. -->
<!-- shot: whetstone-camera 232,60,248,150: The settings. -->
<!-- shot: start-photo-mode 232,4,248,146: Photo mode. -->

## Red on parchment

Red is for stamps and marks there, never for words: on the paper it has a contrast
of 1.4 to 1, where white has 5.3 and yellow 5.4. A pact's price is white, under a
red cross. (The game's sheet has red too, but only for the kind of quest.)

<!-- shot: pact 10,60,310,154 -->
