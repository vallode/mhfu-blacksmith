/*
 * Ending a quest when the player wants to: once a quest is over, the hunter
 * has up to two minutes to carve, mine and gather, and End Quest in the
 * START menu goes on to the rewards at once. A small window says so, with the
 * time left. See src/patches/quest-end.ts, which checks the game's code and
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
 */
#include "rf.h"

/* Found per disc (src/patches/quest-end.ts). */
extern const u8 rf_window[];     /* window(hud, rect, text, alpha): a framed box */
extern u8 *const rf_printer[];   /* the global holding the text printer */
extern const u8 rf_print[];      /* print(printer, x, y, format, ...): reads ~C and ~B codes */
extern const u8 rf_help_rect[];  /* the help bar's window rect */
extern const u8 rf_abandon_id[]; /* Abandon Quest's label ID */
extern const u8 rf_menu_confirm[]; /* the START menu's buttons on this disc (patches/menu.ts) */
extern const u8 rf_menu_back[];
extern const u8 rf_sound[]; /* sound(object, 0, id, 0, 0, 0, 0, 0, [sp] 0) */
extern u8 *const rf_sound_object[];

/* The quest, in the HUD object. */
#define Q_STATE 0x1220 /* u8: 0 under way, 1 over (banner and wait), 2 to the rewards */
#define Q_STEP 0x1221
#define Q_FLAGS 0x1248
#define Q_COUNTDOWN 0x1930 /* s32: frames, 30 a second */
#define HUD_FLAGS 0x1194   /* u32: bit 1 hides the gauges (the gauge routine checks it too) */
#define GAUGES_HIDDEN 2
#define OVER 1
#define BANNER 1 /* state 1's steps */
#define WAIT 2
#define TREASURE_HUNTING 0x10 /* Q_FLAGS */

/* The START menu, in the HUD object. The game doesn't pause for it. */
#define MENU_OPEN 0x52d
#define MENU_STATE 0x57c  /* 0 the list, 1 an entry running; with another the layer draws neither */
#define MENU_NEITHER 2
#define MENU_CURSOR 0x57d /* kept between opens */
#define ABANDON 10        /* its row */
/* The help bar: shown with bit 2, its message (the cursor's row; 0xFFFF draws none). */
#define HELP_SHOWS 0x5e8
#define HELP_BAR 4
#define HELP_MESSAGE 0x5fc
#define NO_HELP 0xffff
#define CLOSE RF_BUTTON_START /* run()'s result: the menu closes (the back button: to its list) */
#define SOUND_MOVE 23         /* between Yes and No, as the game's */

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
  over = q[Q_STATE] == OVER;
  if (!q[MENU_OPEN] || !(over || row)) chosen = 0;
  if (!over || row) {
    ending = 0;
    if (moved && q[MENU_CURSOR] == ABANDON) q[MENU_CURSOR] = cursor;
    moved = 0;
    return;
  }
  if (!q[MENU_OPEN] && q[MENU_CURSOR] != ABANDON) {
    moved = 1;
    cursor = q[MENU_CURSOR];
    q[MENU_CURSOR] = ABANDON;
  }
  const u8 step = q[Q_STEP];
  if (step != BANNER && step != WAIT) return;
  if (ending) {
    q[Q_STEP] = WAIT;
    *(s32 *)(q + Q_COUNTDOWN) = 1;
  } else if (step == BANNER && hud_on && !(*(const u32 *)(q + Q_FLAGS) & TREASURE_HUNTING)) {
    q[Q_STEP] = WAIT;
    *(s32 *)(q + Q_COUNTDOWN) += LONGEST - BANNER_TIME; /* what's left of the banner counts */
  }
}

/* --- The START menu's row. --- */

static const char label[] = "End Quest";
static const char help[] = "Finish the quest now and\ngo on to the rewards.";

/* The rect window() reads (pact.c has the same). */
typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h;
  u8 colour;
  u8 style; /* the frame: 0 the item card's */
  s16 text_x, text_y;
  u8 line_height, pad[3];
} rf_rect;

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
static const char ask[] = "Go on to the rewards now?\nAnything not carved or\ngathered yet is left behind.";

static void centred(s32 y, const char *s, s32 columns) {
  print(ASK_X + (ASK_W - columns * COLUMN) / 2, y, s);
}

static s32 length(const char *s) {
  s32 n = 0;
  while (s[n]) n++;
  return n;
}

static void question(u8 *q) {
  ((void (*)(u8 *, const rf_rect *, const char *, u32))rf_window)(q, &ask_rect,
                                                                  row ? row->ask : ask, 0xff);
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
  const u32 back = (u32)rf_menu_back;
  const u8 was = no;
  if (b & (RF_BUTTON_RIGHT | RF_BUTTON_DOWN)) no = 1;
  else if (b & (RF_BUTTON_LEFT | RF_BUTTON_UP)) no = 0;
  if (no != was) rf_call9(rf_sound, (u32)*rf_sound_object, 0, SOUND_MOVE, 0, 0, 0, 0, 0, 0);
  if (b & (u32)rf_menu_confirm) {
    if (no) return (s32)back;
    if (row) row->yes(q + Q_STATE); /* the quest object: its state is its first byte */
    else ending = 1;
    return CLOSE;
  }
  return (s32)(b & (back | RF_BUTTON_START));
}

/*
 * The menu's layer, with Abandon Quest's help and its own question kept out
 * of it, and ours drawn.
 */
static void menu_draw(struct rf_menu *m, u8 *q) {
  u16 *message = (u16 *)(q + HELP_MESSAGE);
  const u16 was = *message;
  const u8 state = q[MENU_STATE];
  if (state && !chosen) return; /* another entry */
  if (chosen) q[MENU_STATE] = MENU_NEITHER;
  *message = NO_HELP;
  m->result = (s32)rf_call8(m->game, m->args[0], m->args[1], m->args[2], m->args[3], 0, 0, 0, 0);
  m->handled = 1;
  *message = was;
  q[MENU_STATE] = state;
  if (chosen) {
    question(q);
  } else if (*(const u32 *)(q + HELP_SHOWS) & HELP_BAR) {
    ((void (*)(u8 *, const u8 *, const char *, u32))rf_window)(q, rf_help_rect,
                                                              row ? row->help : help, 0xff);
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
    if (q[MENU_OPEN] && q[MENU_CURSOR] == ABANDON) menu_draw(m, q);
    return;
  }
  if ((m->args[1] & 0xff) != ABANDON) return;
  if (call == RF_MENU_SELECT) {
    chosen = no = 1;
    *(u32 *)(q + HELP_SHOWS) &= ~(u32)HELP_BAR;
    m->result = 0; /* opens it: RF_MENU_RUN from the next frame */
  } else {
    if (!chosen) return; /* Abandon Quest's question, from before the quest ended: the game closes it */
    m->result = answer(q, m->args[2]);
    if (m->result) chosen = 0;
  }
  m->handled = 1;
}

/*
 * --- The prompt, under the top right corner: clear of the gauges, the map and the item bar.
 * It's in the gauges' layer, so boxes' windows cover it. ---
 */

#define W 182
#define H 24
#define X (480 - 6 - W)
#define Y 32
#define PAD 10

static void prompt(u8 *q) {
  rf_rect r;
  r.x = X, r.y = Y, r.w = W, r.h = H;
  r.glyph_w = r.glyph_h = GLYPH;
  r.colour = 0, r.style = 0;
  r.text_x = r.text_y = 0;
  r.line_height = 16;
  ((void (*)(u8 *, rf_rect *, const char *, u32))rf_window)(q, &r, 0, 0xff);
  print(X + PAD, Y + 5, "~B06 ~C05End Quest~C00");
  if (q[Q_STEP] == WAIT) {
    const s32 left = *(const s32 *)(q + Q_COUNTDOWN);
    const u32 s = left > 0 ? ((u32)left + SECOND - 1) / SECOND : 0;
    char time[5];
    time[0] = (char)('0' + s / 60);
    time[1] = ':';
    time[2] = (char)('0' + s % 60 / 10);
    time[3] = (char)('0' + s % 10);
    time[4] = 0;
    print(X + W - PAD - 4 * COLUMN, Y + 5, time);
  }
}

static void draw(u8 *q) {
  const int quest = live != 0;
  if (live) live--;
  if (gauges_hidden(q)) return;
  drawn = RECENT;
  if (!quest || !over || ending || row || q[MENU_OPEN] || rf_paused(save)) return;
  if (rf_ratio_full) rf_ratio_full(); /* not part of the hunter's panel */
  prompt(q);
  if (rf_ratio_middle_done) rf_ratio_middle_done();
}

void rf_quest_end_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  over = drawn = live = chosen = no = ending = moved = 0;
  row = 0;
  rf_on(RF_HOOK_QUEST_FRAME, quest_frame);
  rf_on(RF_HOOK_HUD, draw);
  rf_on(RF_HOOK_MENU, menu);
}
