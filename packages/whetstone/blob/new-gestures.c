/*
 * New gestures (hunter.gestures): a second page in the game's Gestures, with
 * gestures of our own. src/patches/new-gestures.ts finds the addresses below and
 * says what the game does; src/gestures/ makes the motions.
 *
 * The page: hook 8 takes the calls that move its cursor, draw it and look up
 * a name. The cursor going off a side turns the page, as L and R do, and on
 * the second the names are ours. The page is kept where the START menu's other
 * entries keep theirs, which the game zeroes as it opens this one.
 *
 * A gesture: the page leaves its choice in the hunter (HUNTER_GESTURE), and the
 * game looks the action up in its table of 13. Three bytes after them are
 * free: a new gesture has a choice past the game's, and an action the
 * game has no code for. Actions are sent to the others as they start: in the hall
 * a disc without this one does nothing for it, and in a quest it has
 * the hunter stand. Here it's run as Bow, which plays its motion once and
 * goes back to standing, with our motion in place of its own.
 *
 * A motion goes in an empty place of the game's own table, which holds offsets
 * from its start: so ours can be anywhere. The table is read anew with each
 * overlay, so it's put in again before each use.
 */
#include "new-gestures.h"
#include "rf-util.h"

/* Found per disc. */
extern const u8 rf_gestures_input[];    /* input(hud, buttons): moves the cursor and takes the choice */
extern const u8 rf_gestures_draw[];     /* draw(hud) */
extern const u8 rf_gestures_name_site[]; /* hook 8's site for the draw's look-up of a name */
extern const u16 rf_gestures_names[];   /* the names' messages, in the page's order */
extern const u16 rf_gestures_rect[];    /* the page's window: x, y, w, h */
extern u8 rf_gestures_actions[];        /* the action of each choice */
extern const u8 rf_gestures_town[];     /* the gestures' actions(hunter), in the town ... */
extern const u8 rf_gestures_quest[];    /* ... and in a quest */
extern u8 *const rf_gestures_bank[];    /* the global holding what holds the motions' table */
extern const u32 rf_new_gesture_motions[]; /* src/gestures/motions.ts */

/* What the second page has, in the motions' order. */
static const char *const names[] = {"Shrug"};
#define NAMES (sizeof names / sizeof *names)
_Static_assert(NAMES <= 3, "the free bytes after the game's actions, and one row of the page");

#define COLUMNS 4
#define GAMES 12               /* the game's gestures, a page of them */
#define CURSOR 0x57f           /* the HUD's cursor on the page */
#define HUNTER_GESTURE 0x565   /* the choice, from 1, for a frame */
#define UNIT_STEP 0x1d5        /* the running action's step: 0 until its first frame */
#define ACTION_BOW 0x09
#define ACTION_FIRST 0x20      /* ours: past every gesture's of the game's */
#define MOTION_FIRST 634       /* empty on every disc, to 639, and 100 on for the upper bodies */
#define BLEND 6
#define BANK_MOTIONS 0x40

void rf_new_gestures_ready(void) {
  const u8 *holder = *rf_gestures_bank;
  if (!rf_in_ram_words(holder)) return;
  u8 *bank = *(u8 *const *)(holder + BANK_MOTIONS);
  if (!rf_in_ram_words(bank)) return;
  for (u32 k = 0; k < NAMES * 2; k++) {
    const u32 motion = MOTION_FIRST + k / 2 + (k % 2) * UNIT_MOTION_UPPER;
    const u32 *table = (const u32 *)(bank + motion / 100 * 8); /* how many, and where from */
    if (motion % 100 >= table[0]) return;
    *(u32 *)(bank + table[1] + motion % 100 * 4) =
        (u32)rf_new_gesture_motions + rf_new_gesture_motions[1 + k] - (u32)bank;
  }
}

/* The page's last place in `row`, which has one. */
static u32 last_in(u32 page, u32 row) {
  const u32 n = page ? NAMES : GAMES, end = row * COLUMNS + COLUMNS;
  return (end < n ? end : n) - 1;
}

static void turn(u8 *hud, u32 row, u32 to_end) {
  const u32 page = !hud[HUD_PAGE];
  hud[HUD_PAGE] = (u8)page;
  if (page && row > (NAMES - 1) / COLUMNS) row = (NAMES - 1) / COLUMNS;
  hud[CURSOR] = (u8)(to_end ? last_in(page, row) : row * COLUMNS);
}

static void input(struct rf_menu *m) {
  u8 *hud = (u8 *)m->args[0], *hunter = *(u8 *const *)(hud + HUD_HUNTER);
  if (!rf_in_ram_words(hunter)) return; /* the game looks at it only for a choice */
  const u32 was = hud[CURSOR], row = was / COLUMNS, page = hud[HUD_PAGE];
  const u8 before = hunter[HUNTER_GESTURE];
  hunter[HUNTER_GESTURE] = 0;
  /* Ours are one row: up and down would sound a move to a place with nothing in it. */
  const u32 still = page ? m->args[1] & (RF_BUTTON_UP | RF_BUTTON_DOWN) : 0;
  m->result = (s32)(rf_forward(m, m->args[0], m->args[1] & ~still, m->args[2], m->args[3]) | still);
  m->handled = 1;
  u32 choice = hunter[HUNTER_GESTURE];
  if (choice && page) {
    for (u32 k = 0; k < NAMES; k++) rf_gestures_actions[GAMES + 1 + k] = (u8)(ACTION_FIRST + k);
    choice = choice <= NAMES ? choice + GAMES : 0;
  }
  hunter[HUNTER_GESTURE] = choice ? (u8)choice : before;
  if (choice) return;

  const u32 now = hud[CURSOR];
  if (m->args[1] & (RF_BUTTON_L | RF_BUTTON_R)) {
    rf_play_sound(SOUND_PAGE);
    turn(hud, row, 0);
  } else if (now != was && now / COLUMNS == row) {
    /* Four in a row, so a step of one says which way, past the edge too, where it comes round. */
    const u32 right = (now - was) % COLUMNS == 1;
    if (right ? was == last_in(page, row) : was % COLUMNS == 0) turn(hud, row, !right);
  }
}

/* Which page it is, on a tab on the window's top edge. */
#define TAB_W 62
#define TAB_H 17
#define TAB_IN 10 /* from the window's right edge */
#define GLYPH 14
static void tab(u8 *hud) {
  u8 *printer = *rf_printer;
  const u32 x = (u32)rf_gestures_rect[0] + rf_gestures_rect[2] - TAB_IN - TAB_W;
  const u32 y = (u32)rf_gestures_rect[1] + 1 - TAB_H;
  rf_call9(rf_fill, (u32)hud, x, y, TAB_W, TAB_H, 0xb5, 0x73, 0x42, 0xff); /* the frame's orange */
  rf_call9(rf_fill, (u32)hud, x + 1, y + 1, TAB_W - 2, TAB_H - 1, 0x18, 0x14, 0x10, 0xff);
  const u8 w = printer[PRINTER_GLYPH_W], h = printer[PRINTER_GLYPH_H];
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = GLYPH;
  rf_call8(rf_print, (u32)printer, x + 6, y + 2,
           (u32)(hud[HUD_PAGE] ? "~B04~C052/2~C00~B05" : "~B04~C051/2~C00~B05"), 0, 0, 0, 0);
  printer[PRINTER_GLYPH_W] = w, printer[PRINTER_GLYPH_H] = h;
}

static u32 drawn_page;
static void draw(struct rf_menu *m) {
  u8 *hud = (u8 *)m->args[0];
  drawn_page = hud[HUD_PAGE];
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  m->handled = 1;
  tab(hud);
}

static void name(struct rf_menu *m) {
  if (!drawn_page) return;
  u32 k = 0;
  while (k < NAMES && rf_gestures_names[k] != (u16)m->args[1]) k++;
  m->result = (s32)(k < NAMES ? names[k] : "");
  m->handled = 1;
}

/* A gesture's action, each frame of it, the others' hunters' too. */
static void act(struct rf_menu *m) {
  u8 *h = (u8 *)m->args[0];
  const u32 k = (u32)h[UNIT_ACTION] - ACTION_FIRST;
  if (k >= NAMES) return;
  const u8 step = h[UNIT_STEP];
  h[UNIT_ACTION] = ACTION_BOW;
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  m->handled = 1;
  if (h[UNIT_ACTION_GROUP] != GROUP_GESTURE || h[UNIT_ACTION] != ACTION_BOW) return; /* it's over */
  h[UNIT_ACTION] = (u8)(ACTION_FIRST + k);
  if (step || !h[UNIT_STEP]) return;
  rf_new_gestures_ready();
  rf_set_motion(h, (u16)(MOTION_FIRST + k), 0, BLEND);
}

static void call(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled) return;
  if (m->site == (u32)rf_gestures_name_site) name(m);
  else if (m->game == rf_gestures_input) input(m);
  else if (m->game == rf_gestures_draw) draw(m);
  else if (m->game == rf_gestures_town || m->game == rf_gestures_quest) act(m);
}

void rf_new_gestures_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, call);
}
