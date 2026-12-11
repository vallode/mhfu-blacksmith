/*
 * Bulk combine: the item pouch's Combine and the Item Box's ask "Combine?"
 * with a count beside Yes/No, which left and right pick, up to what the
 * ingredients and the pouch (or the box) allow; × on Yes combines that many
 * at once. See src/patches/combine.ts, which finds the game's addresses
 * below on each disc and the calls this takes.
 *
 * Hooks: the menu hook's run and draw calls, while either menu runs its
 * Combine (entry 1), and its combine call (rf_combine_site), the one in
 * combine_run's "Combine?". Run picks the count and takes left and right
 * from the game (they'd move the pouch's cursor); draw shows it; the
 * combine call makes the game's call that many times and answers with the
 * result and the sum of the amounts, which the game gives and shows as one.
 *
 * The box's Combine is code of its own in lobby_task, with the same three
 * calls (rf_box_combine_site's combine, run and draw). Its combine call takes
 * no ingredients: the box's code takes one of each after it, so the blob takes
 * the rest.
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/combine.ts, menu.ts). */
extern const u8 rf_combine[];      /* combine(object, &amount, hunter, item1, item2, 0): result or -1 */
extern const u8 rf_combine_site[]; /* its call's site */
extern const u8 rf_combine_amounts[]; /* the most a combine makes, by the recipe's quantity class */
extern const u8 rf_pouch_slot[];   /* slot(save, k): the pouch's slot k, {u16 item, s16 amount} */
extern const u8 rf_pouch_room[];   /* room(save, item): how many more fit, or -1 for no slot */
extern const u8 rf_pouch_add[];    /* add(hunter, item, delta, 0) */
extern u8 *const rf_save_object[];
extern const u8 rf_log_text[]; /* log_text(hud, text): a line of text (kept, not copied) */
extern u8 *const rf_log_object[];
extern const u8 rf_arrows[];
/* The Item Box's. Its functions don't use their first argument, an object. */
extern const u8 rf_box_combine_site[]; /* its combine's site; then its Combine's run and draw */
extern const u8 rf_box_count[];        /* count(0, item): how many it holds */
extern const u8 rf_box_room[];         /* room(0, item): how many more fit, 99 at most */
extern const u8 rf_box_take[];         /* take(0, item, amount, slot): from slot, then any */

/*
 * More pouch slots (pouch-slots.c), where it's linked: W and its 24 to 48 slots. Slots 24 on
 * are only in that pouch; the game's own copies keep 24.
 */
__attribute__((weak)) u16 *rf_pouch_live(void);
__attribute__((weak)) u32 rf_pouch_size(void);
/* The town's window of W back to slot 0, so the pouch's first 24 are W's first 24. */
__attribute__((weak)) void rf_pouch_home(void);

#define COMBINE_ENTRY 1
/* combine_run's HUD fields. */
#define STATE 0x5b8 /* 2: "Combine?" */
#define ASKING 2
#define SLOT1 0x5b0 /* the ingredients' pouch slots */
#define SLOT2 0x5b1
#define ITEM1 0x5ac /* and items, u16 */
#define ITEM2 0x5ae
#define RECIPE 0x5a8  /* u8 *: +2 the result (s16), +5 its quantity class */
#define PROBLEM 0x5ba /* nonzero: the pouch full, an ingredient gone */
#define AMOUNT 0x5e5  /* combine()'s &amount */
#define GARBAGE 0x9b
#define MOST 99

/* The box's menu object, in its Combine. */
#define BOX_STEP 0x39 /* 3: "Combine?" */
#define BOX_ASKING 3
#define BOX_RESULT 6 /* the result's shown */
#define BOX_SLOT1 0x88 /* the ingredients' box slots, u16 */
#define BOX_ITEM1 0x8a /* and items, u16 */
#define BOX_SLOT2 0x8c
#define BOX_ITEM2 0x8e
#define BOX_RECIPE 0x90
#define BOX_BY_RECIPE 0x94 /* 1: picked from the recipes, so there are no slots */
#define BOX_AMOUNT 0x9e    /* combine()'s &amount */
#define BOX_PROBLEM 0x9f   /* nonzero: an ingredient gone, the box full */
#define ANY_SLOT 0xffff

/* Each menu's open flag, state (1 an entry running) and cursor (menu.c's). */
static const struct {
  u16 open, state, cursor;
} menus[2] = {{0x52d, 0x57c, 0x57d}, {0x111d, 0x1118, 0x111c}};

/*
 * The window's place: right of the pouch's Yes/No (248, 200, 80 x 48), and left of the
 * box's (158 to 238, German 142, at 192), under its material windows (from 28), clear
 * of the item grid.
 */
#define POUCH_X 332
#define POUCH_Y 200
#define BOX_X 28
#define BOX_Y 192
/* What failed, under the box's result (238, 96, 156 x 96): the log isn't drawn at the box. */
#define FAILED_X 238
#define FAILED_Y 192

/* rf_box_combine_site's calls. */
#define BOX_CALL_COMBINE 0
#define BOX_CALL_RUN 1
#define BOX_CALL_DRAW 2

static u32 count = 1; /* how many the next × makes */
static u32 most;      /* the most it can, as run last saw */
static u32 box_failed; /* of the box's last combine: how many failed, */
static u32 box_tried;  /* of how many */

typedef struct {
  u16 item;
  s16 amount;
} slot_t;

static u8 *save(void) { return *rf_save_object; }
static slot_t *pouch(void) { return ((slot_t * (*)(u8 *, u32)) rf_pouch_slot)(save(), 0); }

/* The pouch's slots: the game's 24, or as many as pouch-slots.c gives it. */
static u32 pouch_slots(void) {
  const u32 n = rf_pouch_size ? rf_pouch_size() : POUCH_SLOTS;
  return n < POUCH_SLOTS ? POUCH_SLOTS : n;
}

/* The pouch, its window back at slot 0 first (only pouch-slots.c's has one). */
static const slot_t *pouch_all(void) {
  if (pouch_slots() > POUCH_SLOTS && rf_pouch_home) rf_pouch_home();
  return pouch();
}

/* W's slot `k`: through pouch_slot for the first 24, its own live pouch past them. */
static const slot_t *slot_at(const slot_t *p, u32 k) {
  if (k < POUCH_SLOTS) return &p[k];
  u16 *w = rf_pouch_live ? rf_pouch_live() : 0;
  return w ? (const slot_t *)(w + k * 2) : 0;
}

static u32 held(u32 item) {
  const slot_t *p = pouch_all();
  u32 n = 0;
  for (u32 k = 0; k < pouch_slots(); k++) {
    const slot_t *s = slot_at(p, k);
    if (s && s->item == item && s->amount > 0) n += (u32)s->amount;
  }
  return n;
}

static u32 boxed(u32 item) { return ((u32(*)(u32, u32))rf_box_count)(0, item) & 0xffff; }
static s32 box_room(u32 item) { return ((s32(*)(u32, u32))rf_box_room)(0, item); }
static void box_take(u32 item, u32 amount, u32 slot) {
  ((u32(*)(u32, u32, u32, u32))rf_box_take)(0, item, amount, slot);
}

/* How many of the recipe `have1` and `have2` of its ingredients make, in `room` for its result. */
static u32 fitting(const u8 *recipe, u32 same, u32 have1, u32 have2, s32 room) {
  u32 n = same ? have1 / 2 : have1 < have2 ? have1 : have2;
  /* No slot for it: the game's one, for an ingredient whose slot it empties. */
  if (room < 0) return n ? 1 : 0;
  u32 each = rf_combine_amounts[recipe[5]];
  if (!each) each = 1;
  const u32 fits = (u32)room / each;
  if (n > fits) n = fits ? fits : 1;
  return n > MOST ? MOST : n;
}

/* The most this "Combine?" can make at once: 0 when it can't, 1 as the game. */
static u32 limit(const u8 *hud) {
  const u8 *recipe = *(u8 *const *)(hud + RECIPE);
  if (!recipe || hud[PROBLEM]) return 0;
  const u32 item1 = *(const u16 *)(hud + ITEM1), item2 = *(const u16 *)(hud + ITEM2);
  return fitting(recipe, item1 == item2, held(item1), held(item2),
                 ((s32(*)(u8 *, u32))rf_pouch_room)(save(), *(const u16 *)(recipe + 2)));
}

/* The same, at the Item Box. */
static u32 box_limit(const u8 *box) {
  const u8 *recipe = *(u8 *const *)(box + BOX_RECIPE);
  if (!recipe || box[BOX_PROBLEM]) return 0;
  const u32 item1 = *(const u16 *)(box + BOX_ITEM1), item2 = *(const u16 *)(box + BOX_ITEM2);
  return fitting(recipe, item1 == item2, boxed(item1), boxed(item2),
                 box_room(*(const u16 *)(recipe + 2)));
}

static void draw(u8 *q, u32 x, u32 y);
static void draw_failed(u8 *q);

/* The game's call, with the arguments as they are now. */
static void call_game(struct rf_menu *m) {
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  m->handled = 1;
}

static char lines[8][40];
static u32 line;

/*
 * The game's combine, `times` times, at the box or not; the result, the
 * amounts summed into its &amount and the failures counted in *failed.
 */
static s32 combine_all(struct rf_menu *m, u32 item2, u32 at_box, u32 times, u32 *failed) {
  static u8 made;
  s32 result = -1;
  u32 total = 0, fails = 0;
  for (u32 k = 0; k < times; k++) {
    made = 0;
    const s32 r = (s32)rf_call8(rf_combine, m->args[0], (u32)&made, m->args[2], m->args[3], item2,
                                at_box, 0, 0);
    if (r >= 0) {
      result = r;
      total += made;
    } else {
      fails++;
    }
  }
  *(u8 *)m->args[1] = (u8)(total > 0xff ? 0xff : total);
  *failed = fails;
  return result;
}

/* "2 of 4" */
static char *fraction(char *p, u32 n, u32 of) { return rf_number(rf_copy(rf_number(p, n), " of "), of); }

static void log_failures(u32 fails, u32 times) {
  char *text = lines[line++ & 7];
  *rf_copy(fraction(text, fails, times), " combinations failed.") = 0;
  ((void (*)(u8 *, const char *))rf_log_text)(*rf_log_object, text);
}

/* The pouch's combine call. */
static s32 combine(struct rf_menu *m, u8 *hud, u32 times) {
  u32 fails;
  const s32 result = combine_all(m, pouch()[hud[SLOT2]].item, 0, times, &fails);
  if (fails && times > 1) {
    /*
     * The game gives one Garbage for a combine that came to nothing. When at
     * least one combine succeeded, state 4 still has to put `result` into the
     * pouch: don't let Garbage steal the last free slot if `result` needs one.
     */
    const u32 more = result < 0 ? fails - 1 : fails;
    int can_garbage = 1;
    if (result >= 0 && more) {
      const slot_t *p = pouch_all();
      u32 free_slots = 0, has_result = 0, has_garbage = 0;
      for (u32 k = 0; k < pouch_slots(); k++) {
        const slot_t *s = slot_at(p, k);
        if (!s) continue;
        if (!s->item || s->amount <= 0) free_slots++;
        else if (s->item == (u32)result) has_result = 1;
        else if (s->item == GARBAGE) has_garbage = 1;
      }
      if (!has_garbage && !has_result && free_slots < 2) can_garbage = 0;
    }
    if (more && can_garbage) {
      ((void (*)(u8 *, u32, s32, u32))rf_pouch_add)((u8 *)m->args[2], GARBAGE, (s32)more, 0);
    }
    log_failures(fails, times);
  }
  return result;
}

/* The box's: it takes the last of each ingredient and gives the result, or one Garbage. */
static s32 box_combine(struct rf_menu *m, u8 *box, u32 times) {
  u32 fails;
  const u32 item1 = *(const u16 *)(box + BOX_ITEM1), item2 = *(const u16 *)(box + BOX_ITEM2);
  const s32 result = combine_all(m, item2, 1, times, &fails);
  if (times == 1) return result;
  const u32 slots = box[BOX_BY_RECIPE] != 1;
  box_take(item1, times - 1, slots ? *(const u16 *)(box + BOX_SLOT1) : ANY_SLOT);
  box_take(item2, times - 1, slots ? *(const u16 *)(box + BOX_SLOT2) : ANY_SLOT);
  if (!fails) return result;
  const u32 more = result < 0 ? fails - 1 : fails;
  if (more) {
    const u32 over =
        ((u32(*)(u8 *, u32, u32, u32))rf_add_to_box)(save(), GARBAGE, more, ANY_SLOT) & 0xffff;
    /* Never in the result's way: out again if it took the last free slot. */
    if (result >= 0 && over < more && box_room((u32)result) < (s32)box[BOX_AMOUNT]) {
      box_take(GARBAGE, more - over, ANY_SLOT);
    }
  }
  box_failed = fails;
  box_tried = times;
  return result;
}

/* A frame of "Combine?": the most, the count by left and right, then the game's run. */
static void pick(struct rf_menu *m, u32 now, u32 button) {
  most = now;
  if (most <= 1) {
    count = 1;
    return;
  }
  if (count > most) count = most;
  const u32 b = m->args[button];
  if (b & RF_BUTTON_RIGHT) count = count < most ? count + 1 : 1;
  if (b & RF_BUTTON_LEFT) count = count > 1 ? count - 1 : most;
  m->args[button] = b & ~(u32)(RF_BUTTON_LEFT | RF_BUTTON_RIGHT);
  call_game(m);
}

/* The calls of the box's Combine. */
static void box_menu(struct rf_menu *m, u32 call) {
  if (call == BOX_CALL_COMBINE) {
    u8 *box = (u8 *)m->args[1] - BOX_AMOUNT;
    const u32 now = box_limit(box);
    const u32 times = count < now ? count : now;
    m->result = box_combine(m, box, times ? times : 1);
    m->handled = 1;
    return;
  }
  u8 *box = (u8 *)m->args[0];
  const u32 step = box[BOX_STEP];
  if (call == BOX_CALL_DRAW) {
    /* Nothing but Garbage: the game gave its one by now, so this only shows the lot. */
    if (step == BOX_RESULT && box_failed && box_failed == box_tried) box[BOX_AMOUNT] = (u8)box_failed;
    call_game(m);
    if (!*rf_printer) return;
    if (step == BOX_ASKING && most > 1) draw(*rf_log_object, BOX_X, BOX_Y);
    if (step == BOX_RESULT && box_failed) draw_failed(*rf_log_object);
    return;
  }
  if (step < BOX_ASKING) count = 1; /* a new pair of ingredients */
  if (step <= BOX_ASKING) box_failed = 0;
  if (step == BOX_ASKING) pick(m, box_limit(box), 1);
  else most = 0;
}

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  const u32 box_call = m->site - (u32)rf_box_combine_site;
  if (box_call <= BOX_CALL_DRAW) {
    if (!m->handled) box_menu(m, box_call);
    return;
  }
  if (m->site == (u32)rf_combine_site && m->game == rf_combine) {
    u8 *hud = (u8 *)m->args[1] - AMOUNT;
    u32 times = count;
    const u32 now = limit(hud);
    if (times > now) times = now;
    if (!times) times = 1;
    m->result = combine(m, hud, times);
    m->handled = 1;
    return;
  }
  const u32 which = m->site >> 2, call = m->site & 3;
  if (which > RF_MENU_VILLAGE) return;
  if (call == RF_MENU_DRAW) {
    if (!m->handled) call_game(m);
    u8 *q = (u8 *)m->args[0];
    if (q[menus[which].open] && q[menus[which].state] == 1 &&
        q[menus[which].cursor] == COMBINE_ENTRY && q[STATE] == ASKING && most > 1 && *rf_printer) {
      const u8 hud_layer = q[HUD_LAYER], text_layer = (*rf_printer)[PRINTER_LAYER];
      q[HUD_LAYER] = TOP_LAYER;
      (*rf_printer)[PRINTER_LAYER] = TOP_TEXT_LAYER;
      draw(q, POUCH_X, POUCH_Y);
      q[HUD_LAYER] = hud_layer;
      (*rf_printer)[PRINTER_LAYER] = text_layer;
    }
    return;
  }
  if (call != RF_MENU_RUN || (m->args[1] & 0xff) != COMBINE_ENTRY || m->handled) return;
  u8 *hud = (u8 *)m->args[0];
  const u32 state = hud[STATE];
  if (state < ASKING) count = 1; /* a new pair of ingredients */
  if (state != ASKING) {
    most = 0;
    return;
  }
  pick(m, limit(hud), 2);
}

/* --- The count's window. --- */

typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h, colour, style;
  s16 text_x, text_y;
  u8 line_height, pad[3];
} rf_rect;

#define GLYPH 14
#define WINDOW_W 104
#define WINDOW_H 48
#define ALPHA 0xff
#define ARROWS_LEFT 0x2a /* from the value's centre, as menu.c */
#define ARROWS_W 0x46
#define ARROWS_ALPHA 0xf0
#define GLYPH_ADVANCE 7

static const char title[] = "How many?";
static const char value_format[] = "~C05%s~C00";
static const char failed_title[] = "Failed:";
static char value[12];

/* A window at x, y of a title and, under it in the middle, `value`, `columns` wide. */
static void draw_value(u8 *q, u32 x, u32 y, const char *heading, u32 columns) {
  static rf_rect rect = {0, 0, WINDOW_W, WINDOW_H, GLYPH, GLYPH, 0, 0, 0, 0, 16, {0}};
  rect.x = (u16)x;
  rect.y = (u16)y;
  rect.text_x = (s16)(x + 8);
  rect.text_y = (s16)(y + 9);
  ((void (*)(u8 *, const rf_rect *, const char *, u32))rf_window)(q, &rect, heading, ALPHA);
  rf_call8(rf_print, (u32)*rf_printer, x + WINDOW_W / 2 - columns * GLYPH_ADVANCE / 2, y + 9 + 16,
           (u32)value_format, (u32)value, 0, 0, 0);
}

static void draw(u8 *q, u32 x, u32 y) {
  *rf_number(rf_copy(value, "\xc3\x97"), count) = 0; /* ×n */
  draw_value(q, x, y, title, 2 + (count >= 10 ? 2 : 1)); /* × is two columns */
  rf_call8(rf_arrows, (u32)q, x + WINDOW_W / 2 - ARROWS_LEFT, y + 9 + 16, ARROWS_W, ARROWS_ALPHA, 0,
           0, 0);
}

static void draw_failed(u8 *q) {
  char *end = fraction(value, box_failed, box_tried);
  *end = 0;
  draw_value(q, FAILED_X, FAILED_Y, failed_title, (u32)(end - value));
}

void rf_combine_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  count = 1;
  most = 0;
  box_failed = 0;
  rf_on(RF_HOOK_MENU, menu);
}
