/*
 * Improve pips (the smithy.improvePips option): in the box picker the smithy's
 * Improve shows, a small pip in the top left corner of each weapon the
 * hunter can improve right now, into any of the weapons it improves into.
 * See src/patches/improve-pips.ts, which finds the addresses below on each
 * disc and puts the hook in.
 *
 * What the game does (lobby_task, found on the FUC disc from RAM with the
 * picker open, and matched on EU):
 *
 * - The box picker draws its 10 x 10 grid of the page with
 *   `grid(object, cursor, flags, layout)`: `cursor` the box index (0-799),
 *   whose page of 100 it shows; `flags` 0x10 for the equipment box (the
 *   save's +0x548, 12 bytes a slot), 0x400 to dim all but weapons (what
 *   Improve asks for); `layout` a row of the grid's table, s16s: the first
 *   cell's x, y, its width and height, and the steps to the next column and
 *   row. Cell k is at column k % 10, row k / 10.
 * - Choosing a weapon lists what it improves into: its row of the
 *   upgrade table (28 bytes a weapon, one section for melee weapons and one
 *   for ranged) holds the four materials (item, amount) that improving into
 *   it takes and, at +16, the five weapons it improves into (0 for none).
 *   A ranged weapon only has a row when the game's check says so.
 * - A target is greyed out when any material is short (the pouch and box
 *   together: `has(_, item, amount)`) or the zenny is (`afford(_, cost)`,
 *   the cost from `cost(_, type, id)`: half the target's price). Those
 *   are lobby_task's own checks, called here the same way.
 *
 * The hook: the picker's call to `grid` goes through the menu hook's stub
 * (RF_HOOK_MENU, a call of its own, known by its `game`). This makes the
 * call, then draws the pips with the HUD's fill, over the icons, in their
 * layer. Which weapons can be improved is worked out once for a page and
 * kept while the picker shows: again for a cell whose slot changes, and for
 * the whole page when the zenny does (an improvement spends it).
 *
 * SELECT in Improve's box picks a filter: All, Can improve (the pips') and,
 * with weapon names, Can temper. A filter shows only those weapons, packed
 * from the first cell in box order, as favorites.c's filters of the Item Box
 * do: the grid draws a page whose slots hold them for the draw, and then the
 * box is put back. The game's cursor (the smithy's +0x40) stays the box slot
 * under the blob's own cursor in the filtered list, so × improves that one;
 * the pad hook takes the d-pad, L and R from the game while a filter shows,
 * and moves the blob's cursor. The list is made when the filter's picked and
 * again whenever the box shows after being away (an improvement), and the
 * filter goes when the smithy leaves Improve.
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/improve-pips.ts). */
extern const u8 rf_pip_grid[];    /* grid(object, cursor, flags, layout) */
extern const u8 rf_pip_layouts[]; /* the grid's layouts, 24 bytes each */
extern u8 *const rf_pip_hud[];    /* the global holding the HUD the grid draws with */
extern const u8 rf_pip_melee[];   /* the upgrade table's melee section */
extern const u8 rf_pip_ranged[];  /* and its ranged section */
extern const u8 rf_pip_has[];     /* has(_, item, amount): the pouch and box hold that many */
extern const u8 rf_pip_cost[];    /* cost(_, type, id): zenny to improve into it */
extern const u8 rf_pip_afford[];  /* afford(_, zenny) */
extern const u8 rf_pip_listed[];  /* listed(_, type, id): a ranged weapon with an upgrade row */
extern const u8 rf_tree_smithy[]; /* smithy(object): the smithy's task, every frame it's open */
extern const u8 rf_tree_sfx[];    /* sfx(town, event) */

#define WEAPONS 0x400
#define OTHER_LIST 0x100 /* a list that isn't the box's pages */

#define ROW_BYTES 28
#define MATERIALS 4
#define TARGETS 16 /* u16[5] */
#define TARGET_COUNT 5


/* The pip: 3 x 3, in a dark frame, 1 in from the cell's top left corner. */
#define PIP 3

typedef u32 (*check3_fn)(u32, u32, u32);
typedef u32 (*check2_fn)(u32, u32);

static u8 *save;
static u8 live;          /* counted down by the pad, up by the picker's draw */
static s32 page = -1;    /* the box index of the first cell of what's known */
static u32 zenny;        /* when it was worked out */
static u8 known[BOX_GRID_CELLS];  /* 1 once a cell is worked out */
static u8 marked[BOX_GRID_CELLS]; /* and whether it gets a pip */
static u8 types[BOX_GRID_CELLS];  /* what was in the slot */
static u16 ids[BOX_GRID_CELLS];

/* Whether improving into `id` (a `type` weapon, its row in `table`) can be paid for now. */
static u32 can_make(const u8 *table, u32 type, u32 id) {
  const u16 *row = (const u16 *)(table + id * ROW_BYTES);
  for (u32 k = 0; k < MATERIALS; k++) {
    const u32 item = row[k * 2];
    if (item && !((check3_fn)rf_pip_has)(0, item, (u32)(s32)(s16)row[k * 2 + 1])) return 0;
  }
  const u32 cost = ((check3_fn)rf_pip_cost)(0, type, id);
  return ((check2_fn)rf_pip_afford)(0, cost) & 0xff;
}

static u32 improvable(u32 type, u32 id) {
  const u8 *table;
  if (type == EQUIPMENT_MELEE) table = rf_pip_melee;
  else if (type == EQUIPMENT_RANGED && (((check3_fn)rf_pip_listed)(0, type, id) & 0xff)) {
    table = rf_pip_ranged;
  } else {
    return 0;
  }
  const u16 *targets = (const u16 *)(table + id * ROW_BYTES + TARGETS);
  for (u32 k = 0; k < TARGET_COUNT; k++) {
    if (targets[k] && can_make(table, type, targets[k])) return 1;
  }
  return 0;
}

static void fill(u8 *hud, s32 x, s32 y, u32 size, u32 r, u32 g, u32 b) {
  rf_call9(rf_fill, (u32)hud, (u32)x & 0xffff, (u32)y & 0xffff, size, size, r, g, b, 0xff);
}

static void pips(u32 cursor, u32 layout) {
  const u32 first = cursor / BOX_GRID_CELLS * BOX_GRID_CELLS;
  const u32 money = *(const u32 *)(save + RF_SAVE_ZENNY);
  if (!live || (s32)first != page || money != zenny) {
    for (u32 k = 0; k < BOX_GRID_CELLS; k++) known[k] = 0;
    page = (s32)first;
    zenny = money;
  }
  live = 2;
  u8 *hud = *rf_pip_hud;
  const s16 *l = (const s16 *)(rf_pip_layouts + layout * BOX_GRID_LAYOUT_BYTES);
  const u8 *slot = save + SAVE_EQUIPMENT + first * EQUIPMENT_BYTES;
  for (u32 k = 0; k < BOX_GRID_CELLS; k++, slot += EQUIPMENT_BYTES) {
    const u32 type = slot[0] ? slot[1] : 0xff;
    const u32 id = *(const u16 *)(slot + 2);
    if (!known[k] || types[k] != type || ids[k] != id) {
      marked[k] = type != 0xff && improvable(type, id);
      types[k] = (u8)type;
      ids[k] = (u16)id;
      known[k] = 1;
    }
    if (!marked[k]) continue;
    const s32 x = l[0] + (s32)(k % BOX_GRID_COLUMNS) * l[4] + 1;
    const s32 y = l[1] + (s32)(k / BOX_GRID_COLUMNS) * l[5] + 1;
    fill(hud, x - 1, y - 1, PIP + 2, 0x10, 0x10, 0x10);
    fill(hud, x, y, PIP, 0xff, 0x96, 0x28);
  }
}

/* --- The filter. --- */
#define NONE 0xffff
#define PICKER_CURSOR 0x42 /* the picker's box slot */
#define AWAY 2
#define SFX_CONFIRM 0 /* sfx(town, event): the town's menu sounds */
#define SFX_CURSOR 1
#define SFX_BACK 3
#define SFX_REFUSE 7
#define REPEAT_WAIT 15
#define REPEAT_EVERY 4
#define DIRECTIONS (RF_BUTTON_UP | RF_BUTTON_DOWN | RF_BUTTON_LEFT | RF_BUTTON_RIGHT)
#define STEERS (DIRECTIONS | RF_BUTTON_L | RF_BUTTON_R)
/* The window over the box: SELECT's "Sort" on its last line, as Change Equipment's, and the filter above it. */
#define SORT_X 18
#define SORT_Y 80
#define FILTER_X 17
#define FILTER_Y 57
#define GLYPH 14
#define WHITE 0
enum { ALL, CAN_IMPROVE, CAN_TEMPER, FILTERS };
static const char *const filter_names[FILTERS] = {"All", "Can improve", "Can temper"};
/* SELECT's list, as Change Equipment's Sort: the filter shown now in the colour of a setting's value. */
static const char *const current_rows[FILTERS] = {"All", "~C05Can improve~C00", "~C05Can temper~C00"};
static const char *rows[FILTERS];
static const char *const list_title = "Show~C00";

static u8 filter;
static u8 *smithy;      /* the smithy's object, while its Improve box shows */
static u8 away;         /* frames since it was */
static u16 view;        /* the cursor in `listed` */
static u16 count;
static u16 listed[EQUIPMENT_SLOTS];
static u32 last_buttons, held_for;
static u8 choosing;     /* SELECT's list is open */
static u8 choice;       /* its cursor */
static u32 swallowed;   /* buttons the list took, kept from the game until they're let go */

static u32 shown_by(u32 f, u32 slot) {
  const u8 *piece = save + SAVE_EQUIPMENT + slot * EQUIPMENT_BYTES;
  if (!piece[0] || (piece[1] != EQUIPMENT_MELEE && piece[1] != EQUIPMENT_RANGED)) return 0;
  if (f == CAN_TEMPER) return rf_weapon_temperable && rf_weapon_temperable(slot);
  return improvable(piece[1], *(const u16 *)(piece + 2));
}

/* The filter's weapons, in box order; the cursor stays on its slot if it's still there. */
static void make_list(void) {
  const u32 was = count ? listed[view] : NONE;
  count = 0;
  for (u32 slot = 0; slot < EQUIPMENT_SLOTS; slot++) {
    if (shown_by(filter, slot)) listed[count++] = (u16)slot;
  }
  view = 0;
  for (u32 k = 0; k < count; k++) {
    if (listed[k] == was) view = (u16)k;
  }
}

static void sound(u32 id) {
  if (smithy) rf_call8(rf_tree_sfx, (u32)(smithy - TOWN_SMITHY), id, 0, 0, 0, 0, 0, 0);
}

/* The list's rows: Can temper only with weapon names in. */
static u32 choices(void) { return rf_weapon_temperable ? FILTERS : CAN_TEMPER; }

/* A press in the open list: up and down move, confirm shows that filter, back or SELECT closes. */
static void choose(u32 pressed) {
  const u32 n = choices();
  if (pressed & (rf_back_button() | RF_BUTTON_SELECT)) {
    choosing = 0;
    sound(SFX_BACK);
  } else if (pressed & (RF_BUTTON_UP | RF_BUTTON_DOWN)) {
    choice = (u8)((choice + (pressed & RF_BUTTON_UP ? n - 1 : 1)) % n);
    sound(SFX_CURSOR);
  } else if (pressed & rf_confirm_button()) {
    const u8 was = filter;
    filter = choice;
    count = 0;
    if (filter != ALL) make_list();
    if (filter != ALL && !count) {
      filter = was;
      if (was != ALL) make_list();
      sound(SFX_REFUSE);
      return;
    }
    choosing = 0;
    sound(SFX_CONFIRM);
  }
}

/* The d-pad, L and R in the filtered list. */
static void steer(u32 b) {
  const u32 to = rf_grid_step(view, count - 1u, b);
  if (to != view) {
    view = (u16)to;
    sound(SFX_CURSOR);
  }
}

/* Each frame of the smithy's task, before it runs: where it is, and the game's cursor on the filter's. */
static void task(u8 *object) {
  const int box = rf_smithy_improve_box(object) && !(rf_weapon_rite_open && rf_weapon_rite_open());
  /* Out of Improve (its menu, or the smithy): the filter goes. */
  if (object[SMITHY_TASK] != SMITHY_TASK_RUNNING || object[SMITHY_STEP] <= SMITHY_STEP_MENU2 ||
      object[SMITHY_MENU1] != 0 || object[SMITHY_MENU2] != 1) {
    filter = ALL;
    count = 0;
  }
  /* Away: the pad's read counts frames since this was in the box, 1 if it was the last. */
  if (box && filter != ALL && away > 1) {
    /* Back from an improvement or tempering: the box may have changed. */
    make_list();
    if (!count) filter = ALL;
  }
  smithy = box ? object : 0;
  if (box) away = 0;
  if (box && filter != ALL) *(s32 *)(object + SMITHY_CURSOR) = listed[view];
}

/* The filtered list's page that holds its cursor, drawn from the box: its slots hold the weapons for the draw. */
static s32 filtered_grid(const u32 *a) {
  const u32 first = view / BOX_GRID_CELLS * BOX_GRID_CELLS;
  u8 *page = save + SAVE_EQUIPMENT + first * EQUIPMENT_BYTES;
  for (u32 j = 0; j < BOX_GRID_CELLS * EQUIPMENT_BYTES; j++) rf_box_page[j] = page[j];
  s16 cells[BOX_GRID_CELLS];
  for (u32 k = 0; k < BOX_GRID_CELLS; k++) {
    cells[k] = first + k < count ? (s16)listed[first + k] : -1;
    u8 *to = page + k * EQUIPMENT_BYTES;
    if (cells[k] < 0) {
      for (u32 j = 0; j < EQUIPMENT_BYTES; j++) to[j] = 0;
      continue;
    }
    /* A listed slot on this page is read from what was kept. */
    const u32 slot = (u32)cells[k];
    const u8 *from = slot >= first && slot < first + BOX_GRID_CELLS
                         ? rf_box_page + (slot - first) * EQUIPMENT_BYTES
                         : save + SAVE_EQUIPMENT + slot * EQUIPMENT_BYTES;
    for (u32 j = 0; j < EQUIPMENT_BYTES; j++) to[j] = from[j];
  }
  u16 *equipped = (u16 *)(save + SAVE_EQUIPPED);
  u16 kept_equipped[EQUIPPED_PIECES];
  for (u32 j = 0; j < EQUIPPED_PIECES; j++) {
    kept_equipped[j] = equipped[j];
    u16 moved = NONE;
    for (u32 k = 0; k < BOX_GRID_CELLS; k++) {
      if (cells[k] >= 0 && (u32)cells[k] == equipped[j]) moved = (u16)(first + k);
    }
    equipped[j] = moved;
  }
  u16 *picker = (u16 *)((u8 *)a[0] + PICKER_CURSOR);
  const u16 kept_cursor = *picker;
  *picker = view;
  if (rf_favorites_filtered_pages) rf_favorites_filtered_pages((count + BOX_GRID_CELLS - 1u) / BOX_GRID_CELLS);
  const s32 result = (s32)rf_call8(rf_pip_grid, a[0], view, a[2], a[3], 0, 0, 0, 0);
  if (*rf_pip_hud) pips(view, a[3]);
  if (rf_favorites_filtered_pages) rf_favorites_filtered_pages(0);
  *picker = kept_cursor;
  for (u32 j = 0; j < BOX_GRID_CELLS * EQUIPMENT_BYTES; j++) page[j] = rf_box_page[j];
  for (u32 j = 0; j < EQUIPPED_PIECES; j++) equipped[j] = kept_equipped[j];
  return result;
}

/* "SELECT Sort" in the box's window, and the filter shown, if any. */
static void draw_filter(void) {
  u8 *printer = *rf_printer;
  if (!printer) return;
  const u8 gw = printer[PRINTER_GLYPH_W], gh = printer[PRINTER_GLYPH_H], colour = printer[PRINTER_COLOUR];
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = GLYPH;
  printer[PRINTER_COLOUR] = WHITE;
  rf_button_hint(printer, SORT_X, SORT_Y, "~B07", RF_HINT_TEXT_X_SELECT, "Sort");
  if (filter != ALL)
    rf_call8(rf_print, (u32)printer, FILTER_X, FILTER_Y, (u32)"Show: ~C05%s~C00",
             (u32)filter_names[filter], 0, 0, 0);
  printer[PRINTER_GLYPH_W] = gw, printer[PRINTER_GLYPH_H] = gh, printer[PRINTER_COLOUR] = colour;
}

/* SELECT's list, over the box's second row from its third column, as Change Equipment's. */
static void draw_choices(u32 layout) {
  u8 *hud = *rf_pip_hud;
  if (!hud) return;
  const s16 *g = (const s16 *)(rf_pip_layouts + layout * BOX_GRID_LAYOUT_BYTES);
  const u32 n = choices();
  for (u32 k = 0; k < n; k++) rows[k] = k == filter && filter != ALL ? current_rows[k] : filter_names[k];
  rf_list_window(hud, (u32)(g[0] + g[4] * 2), (u32)(g[1] + g[5]), RF_LIST_WIDTH(12), n, n, rows,
                 list_title, choice);
}

static void grid(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->game == rf_tree_smithy) {
    if (!call->handled && call->args[0]) task((u8 *)call->args[0]);
    return;
  }
  if (call->game != rf_pip_grid || call->handled) return;
  const u32 *a = call->args;
  const u32 flags = a[2];
  /* Only Improve's: with favorites on, every grid of the box comes here, which they draw. */
  if ((flags & (BOX_GRID_EQUIPMENT | WEAPONS)) != (BOX_GRID_EQUIPMENT | WEAPONS) || (flags & OTHER_LIST)) return;
  call->handled = 1;
  if (smithy && filter != ALL) {
    call->result = filtered_grid(a);
  } else {
    call->result = (s32)rf_call8(rf_pip_grid, a[0], a[1], a[2], a[3], 0, 0, 0, 0);
    const s32 cursor = (s32)(s16)a[1];
    if (cursor >= 0 && *rf_pip_hud) pips((u32)cursor, a[3]);
  }
  if (smithy) draw_filter();
  if (smithy && choosing) draw_choices(a[3]);
}

/*
 * The pad, before the task: in Improve's box SELECT goes to the next filter,
 * and while one shows the d-pad, L and R move the blob's cursor, not the game's.
 */
static void pad(u8 *ctrl) {
  if (live) live--;
  if (away <= AWAY) away++;
  u32 *buttons = (u32 *)(ctrl + 4);
  const u32 now = *buttons, pressed = now & ~last_buttons;
  last_buttons = now;
  swallowed &= now;
  *buttons &= ~swallowed;
  if (!smithy || away > 1) {
    choosing = 0;
    return;
  }
  if (choosing) {
    choose(pressed);
    /* The list has every button: none reaches the box until it's let go. */
    swallowed |= now;
    *buttons = 0;
    return;
  }
  if (pressed & RF_BUTTON_SELECT && !smithy[SMITHY_INFO]) {
    choosing = 1;
    choice = filter;
    sound(SFX_CONFIRM);
  }
  *buttons &= ~(u32)RF_BUTTON_SELECT;
  /* With □'s info open the d-pad turns its pages: the game's, which keeps the box's cursor still. */
  if (filter == ALL || smithy[SMITHY_INFO]) {
    held_for = 0;
    return;
  }
  /* Newly pressed, and held: again after a wait, then every few frames. */
  u32 b = pressed & STEERS;
  if (now & DIRECTIONS && !b) {
    if (++held_for >= REPEAT_WAIT && (held_for - REPEAT_WAIT) % REPEAT_EVERY == 0) b = now & DIRECTIONS;
  } else {
    held_for = 0;
  }
  steer(b);
  *buttons &= ~(u32)STEERS;
  *(s32 *)(smithy + SMITHY_CURSOR) = listed[view];
}

void rf_improve_pips_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  live = 0;
  page = -1;
  filter = ALL;
  count = 0;
  smithy = 0;
  away = AWAY + 1;
  last_buttons = held_for = swallowed = 0;
  choosing = choice = 0;
  rf_on(RF_HOOK_MENU, grid);
  rf_on(RF_HOOK_PAD, pad);
}
