/*
 * Ending a quest when the player wants to: once a quest is over, the hunter
 * has up to two minutes to carve, mine and gather, and End Quest in the
 * START menu goes on to the rewards at once. A small strip in the bottom left
 * corner says so ("START End Quest"). See src/patches/quest-end.ts, which checks the game's code and
 * finds the addresses below on each disc.
 *
 * The quest (in the HUD object, hooks 0 and 1's argument) is in state 1 from
 * its end to the rewards: step 0 shows the end message, step 1 counts down
 * the "Quest Complete" banner's 5 s, then picks the wait (20 s or a minute)
 * and shows its message, and step 2 counts that down. This moves step 1 on
 * to step 2 itself, with its own wait, so the game's message (which gives
 * another time) never shows. A Treasure Hunting quest keeps the game's wait:
 * it's the time it has to deliver. So does any quest while the HUD is off: the
 * prompt doesn't show then, and the game's message does. End Quest leaves
 * a frame of step 2, and the game goes on as it does when the time is up. The
 * EBOOT's code is the game's own.
 *
 * End Quest is the START menu's Abandon Quest, which the game greys and
 * refuses once the quest is over (both pages of the menu are full). It's on
 * the menu's hook, as Whetstone's own entry (menu.c), and asks first, from No,
 * as Abandon Quest does. The menu keeps its cursor between opens, so while the
 * wait is on that's put on End Quest whenever the menu is closed, for START to
 * open on it, and back where it was for the next quest.
 *
 * Online, the game's state 2 is a party sync: each hunter's game sends the
 * others a ready packet and waits for every hunter's ready bit (set by their
 * packets too), then a second round, at most 3 minutes each. A hunter who
 * chooses End Quest leaves when they like, as in the newer games: their game
 * has every bit set, so it goes on to the rewards at once. It has sent its own
 * packets by then, so the others' sync doesn't wait for it either.
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/quest-end.ts). */
extern const rf_rect rf_help_rect[]; /* the help bar's window rect */
extern const u8 rf_abandon_id[]; /* Abandon Quest's label ID */

/* The quest, in the HUD object. */
#define Q_FLAGS 0x1248
#define GAUGES_HIDDEN 2
#define OVER 1
#define BANNER 1 /* state 1's steps */
#define WAIT 2
#define TREASURE_HUNTING 0x10 /* Q_FLAGS */
#define SYNC 2                /* the state after OVER: the party's sync, then the rewards */
#define SYNC_FIRST 1          /* its steps waiting for every hunter's bits in Q_READY */
#define SYNC_SECOND 2
/* u32: the hunters there by place, the first round in bits 0-3 and the second in 4-7 */
#define Q_READY 0x110
#define FIRST_ALL 0xf
#define SECOND_ALL 0xff

/* The START menu, in the HUD object. The game doesn't pause for it. */
#define MENU_STATE 0x57c  /* 0 the list, 1 an entry running; with another the layer draws neither */
#define MENU_NEITHER 2
#define MENU_CURSOR 0x57d /* kept between opens */
#define ABANDON 10        /* its row */
/* The help bar: shown with bit 2, its message (the cursor's row; 0xFFFF draws none). */
#define HELP_BAR 4
#define NO_HELP 0xffff
#define CLOSE RF_BUTTON_START /* run()'s result: the menu closes (the back button: to its list) */

#define SECOND 30
#define LONGEST (120 * SECOND)   /* from the quest's end to the rewards */
#define BANNER_TIME (5 * SECOND) /* step 1, as the game counts it */

static u8 *save;
static u8 over;   /* the quest is, as of its last frame */
static u8 drawn;  /* counts down from the HUD's last draw: the game skips hook 1 while the HUD is off */
static u8 live;   /* counts down from the quest's last frame */
static u8 chosen; /* End Quest was, in the menu that's still open: its question is up */
static u8 no;     /* the question's answer */
static u8 ending; /* on to the rewards */
static u8 leaving; /* End Quest was chosen: the sync doesn't wait for the other hunters */
static u8 moved;  /* the menu's cursor was put on End Quest, from `cursor` */
static u8 cursor;
#define RECENT 2
/* An endless hunt's row (endless.c), while it's under way: the row is that, whatever the state. */
static const struct rf_quest_row *row;

static int gauges_hidden(const u8 *q) { return (*(const u32 *)(q + HUD_FLAGS) & GAUGES_HIDDEN) != 0; }

static void quest_frame(u8 *q) {
  const int hud_on = drawn != 0;
  if (drawn) drawn--;
  live = RECENT;
  row = rf_quest_row ? rf_quest_row() : 0;
  const u8 state = q[HUD_QUEST + QUEST_STATE];
  over = state == OVER;
  if (state == SYNC && leaving) {
    u32 *bits = (u32 *)(q + HUD_QUEST + Q_READY);
    const u8 sync = q[HUD_QUEST + QUEST_STEP];
    if (sync == SYNC_FIRST) *bits |= FIRST_ALL;
    else if (sync == SYNC_SECOND) *bits |= SECOND_ALL;
  }
  if (state != OVER && state != SYNC) leaving = 0;
  if (!q[HUD_MENU_OPEN] || !(over || row)) chosen = 0;
  if (!over || row) {
    ending = 0;
    if (moved && q[MENU_CURSOR] == ABANDON) q[MENU_CURSOR] = cursor;
    moved = 0;
    return;
  }
  if (!q[HUD_MENU_OPEN] && q[MENU_CURSOR] != ABANDON) {
    moved = 1;
    cursor = q[MENU_CURSOR];
    q[MENU_CURSOR] = ABANDON;
  }
  const u8 step = q[HUD_QUEST + QUEST_STEP];
  if (step != BANNER && step != WAIT) return;
  if (ending) {
    q[HUD_QUEST + QUEST_STEP] = WAIT;
    *(s32 *)(q + HUD_QUEST + QUEST_COUNTDOWN) = 1;
  } else if (step == BANNER && hud_on && !(*(const u32 *)(q + Q_FLAGS) & TREASURE_HUNTING)) {
    q[HUD_QUEST + QUEST_STEP] = WAIT;
    *(s32 *)(q + HUD_QUEST + QUEST_COUNTDOWN) += LONGEST - BANNER_TIME; /* what's left of the banner counts */
  }
}

/* --- The START menu's row. --- */

static const char *const label = "End Quest";
static const char *const help = "Finish the quest now and\ngo on to the rewards.";

#define GLYPH 14
#define COLUMN 7

static void print(s32 x, s32 y, const char *s) {
  rf_call8(rf_print, (u32)*rf_printer, (u32)x, (u32)y, (u32) "%s", (u32)s, 0, 0, 0);
}

/* The question, laid out as Abandon Quest's and at its place. */
#define ASK_X 232
#define ASK_Y 40
#define ASK_W 240
#define ASK_H 128
#define ASK_LINE 16
static const rf_rect ask_rect = {
    .x = ASK_X, .y = ASK_Y, .w = ASK_W, .h = ASK_H, .glyph_w = GLYPH, .glyph_h = GLYPH,
    .text_x = ASK_X + 8, .text_y = ASK_Y + 10 + 2 * ASK_LINE, .line_height = ASK_LINE,
};
static const char *const ask = "Go on to the rewards now?\nAnything not carved or\ngathered yet is left behind.";

static void centred(s32 y, const char *s, s32 columns) {
  print(ASK_X + (ASK_W - columns * COLUMN) / 2, y, s);
}

static s32 length(const char *s) {
  s32 n = 0;
  while (s[n]) n++;
  return n;
}

static void question(u8 *q) {
  rf_draw_window(q, &ask_rect, row ? row->ask : ask, 0xff);
  if (row) {
    const s32 n = length(row->title);
    rf_call8(rf_print, (u32)*rf_printer, (u32)(ASK_X + (ASK_W - n * COLUMN) / 2),
             (u32)(ASK_Y + 10), (u32) "~C05%s~C00", (u32)row->title, 0, 0, 0);
  } else {
    centred(ASK_Y + 10, "~C05End Quest~C00", 9);
  }
  centred(ASK_Y + 10 + 6 * ASK_LINE, no ? " Yes    ~C02[No]~C00" : "~C02[Yes]~C00    No ", 13);
}

/* The question's frame with `b` pressed: run()'s result, 0 while it's still up. */
static s32 answer(u8 *q, u32 b) {
  const u32 back = rf_swap_mask((u32)rf_menu_back);
  const u8 was = no;
  if (b & (RF_BUTTON_RIGHT | RF_BUTTON_DOWN)) no = 1;
  else if (b & (RF_BUTTON_LEFT | RF_BUTTON_UP)) no = 0;
  if (no != was) rf_play_sound(SOUND_MENU_MOVE);
  if (b & rf_swap_mask((u32)rf_menu_confirm)) {
    if (no) return (s32)back;
    if (row) row->yes(q + HUD_QUEST + QUEST_STATE); /* the quest object: its state is its first byte */
    else ending = leaving = 1;
    return CLOSE;
  }
  return (s32)(b & (back | RF_BUTTON_START));
}

/*
 * The menu's layer, with Abandon Quest's help and its own question kept out
 * of it, and ours drawn.
 */
static void menu_draw(struct rf_menu *m, u8 *q) {
  u16 *message = (u16 *)(q + HUD_HELP_MESSAGE);
  const u16 was = *message;
  const u8 state = q[MENU_STATE];
  if (state && !chosen) return; /* another entry */
  if (chosen) q[MENU_STATE] = MENU_NEITHER;
  *message = NO_HELP;
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  m->handled = 1;
  *message = was;
  q[MENU_STATE] = state;
  if (chosen) {
    question(q);
  } else if (*(const u32 *)(q + HUD_HELP) & HELP_BAR) {
    rf_draw_window(q, rf_help_rect, row ? row->help : help, 0xff);
  }
}

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (!(over || row) || m->handled || m->site >> 2 != RF_MENU_QUEST) return;
  const u32 call = m->site & 3;
  if (call == RF_MENU_LABEL) {
    if (m->args[1] != (u32)rf_abandon_id) return;
    *m->s0 = 0; /* not greyed */
    m->result = (s32)(row ? row->label : label);
    m->handled = 1;
    return;
  }
  u8 *q = (u8 *)m->args[0];
  if (call == RF_MENU_DRAW) {
    if (q[HUD_MENU_OPEN] && q[MENU_CURSOR] == ABANDON) menu_draw(m, q);
    return;
  }
  if ((m->args[1] & 0xff) != ABANDON) return;
  if (call == RF_MENU_SELECT) {
    chosen = no = 1;
    *(u32 *)(q + HUD_HELP) &= ~(u32)HELP_BAR;
    m->result = 0; /* opens it: RF_MENU_RUN from the next frame */
  } else {
    if (!chosen) return; /* Abandon Quest's question, from before the quest ended: the game closes it */
    m->result = answer(q, m->args[2]);
    if (m->result) chosen = 0;
  }
  m->handled = 1;
}

/*
 * --- The prompt: the item bar's name strip (as under its item, "Potion") in the bottom left
 * corner, level with it and as far in from the edge, with the START button and End Quest in it
 * at the item's name's size and height, and as wide as they need. It shrinks (HUD size) and moves
 * out (HUD width, HUD at edges) as the item bar does. It's in the gauges' layer, so boxes'
 * windows cover it. ---
 */

extern const u8 rf_hud_sprite[];  /* sprite(hud, x, y, w, h, sprite): a sprite stretched to w×h */
extern const u8 rf_hud_sprites[]; /* the table it indexes: what the cast to a sprite is for */

#define STRIP_LEFT 33 /* the name strip's ring cap, 10×20 */
#define STRIP_MIDDLE 34
#define STRIP_RIGHT 35
#define STRIP_CAP 10
#define STRIP_H 20
/* As the game draws the item's name in its strip (seen in PPSSPP: "Potion" matches to the pixel). */
#define PROMPT_GLYPH 14
#define PROMPT_X 17 /* as far in from the left as the item bar's (319 to 462) is from the right */
#define PROMPT_Y 240
#define TEXT_Y (PROMPT_Y + 4)
#define CONTENT_W 82 /* "~B06 End Quest" as the game draws it at PROMPT_GLYPH */
#define PROMPT_W (CONTENT_W + 2 * (STRIP_CAP + 6))

static void sprite(u8 *q, s32 x, s32 w, u32 id) {
  rf_call8(rf_hud_sprite, (u32)q, (u32)x, PROMPT_Y, (u32)w, STRIP_H, id, 0, 0);
}

static void prompt(u8 *q) {
  sprite(q, PROMPT_X, STRIP_CAP, STRIP_LEFT);
  sprite(q, PROMPT_X + STRIP_CAP, PROMPT_W - 2 * STRIP_CAP, STRIP_MIDDLE);
  sprite(q, PROMPT_X + PROMPT_W - STRIP_CAP, STRIP_CAP, STRIP_RIGHT);
  u8 *printer = *rf_printer;
  const u8 w = printer[PRINTER_GLYPH_W], h = printer[PRINTER_GLYPH_H];
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = PROMPT_GLYPH;
  print(PROMPT_X + (PROMPT_W - CONTENT_W) / 2, TEXT_Y, "~B06 End Quest");
  printer[PRINTER_GLYPH_W] = w, printer[PRINTER_GLYPH_H] = h;
}

static void draw(u8 *q) {
  const int quest = live != 0;
  if (live) live--;
  if (gauges_hidden(q)) return;
  drawn = RECENT;
  if (!quest || !over || ending || row || q[HUD_MENU_OPEN] || rf_paused(save)) return;
  if (rf_ratio_corner) rf_ratio_corner(); /* sized and placed as the item bar is, not with the hunter's panel */
  prompt(q);
  if (rf_ratio_middle_done) rf_ratio_middle_done();
}

void rf_quest_end_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  over = drawn = live = chosen = no = ending = leaving = moved = 0;
  row = 0;
  rf_on(RF_HOOK_QUEST_FRAME, quest_frame);
  rf_on(RF_HOOK_HUD, draw);
  rf_on(RF_HOOK_MENU, menu);
}
