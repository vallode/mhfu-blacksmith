/*
 * Ending a quest when the player wants to: once a quest is over, the hunter
 * has up to two minutes to carve, mine and gather, and holding SELECT goes
 * on to the rewards at once. A small window says so, with the time left.
 * See src/patches/quest-end.ts, which checks the game's code and finds the
 * addresses below on each disc.
 *
 * The quest (in the HUD object, hooks 0 and 1's argument) is in state 1 from
 * its end to the rewards: step 0 shows the end message, step 1 counts down
 * the "Quest Complete" banner's 5 s, then picks the wait (20 s or a minute)
 * and shows its message, and step 2 counts that down. This moves step 1 on
 * to step 2 itself, with its own wait, so the game's message (which gives
 * another time) never shows. A Treasure Hunting quest keeps the game's wait:
 * it's the time it has to deliver. So does any quest while the HUD is off: the
 * prompt doesn't show then, and the game's message does. Holding SELECT leaves
 * a frame of step 2, and the game goes on as it does when the time is up. The
 * EBOOT's code is the game's own.
 *
 * SELECT is the kick: while the wait is on, a press is kept from the game
 * until it's let go. One let go before it ended the quest is then given back,
 * so the kick still comes.
 */
#include "rf.h"

/* Found per disc (src/patches/quest-end.ts). */
extern const u8 rf_window[];   /* window(hud, rect, text, alpha): a framed box */
extern const u8 rf_fill[];     /* fill(hud, x, y, w, h, r, g, b, alpha) */
extern u8 *const rf_printer[]; /* the global holding the text printer */
extern const u8 rf_print[];    /* print(printer, x, y, format, ...): reads ~C and ~B codes */

/* The quest, in the HUD object. */
#define Q_STATE 0x1220 /* u8: 0 under way, 1 over (banner and wait), 2 to the rewards */
#define Q_STEP 0x1221
#define Q_FLAGS 0x1248
#define Q_COUNTDOWN 0x1930 /* s32: frames, 30 a second */
#define MENU_OPEN 0x52d    /* u8: the START menu is open (the game doesn't pause for it) */
#define HUD_FLAGS 0x1194   /* u32: bit 1 hides the gauges (the gauge routine checks it too) */
#define GAUGES_HIDDEN 2
#define OVER 1
#define BANNER 1 /* state 1's steps */
#define WAIT 2
#define TREASURE_HUNTING 0x10 /* Q_FLAGS */

#define PAUSE 0x6af1a /* the save's pause byte: 0 playing */
#define CTRL_BUTTONS 4
#define SELECT 0x0001

#define SECOND 30
#define LONGEST (120 * SECOND)   /* from the quest's end to the rewards */
#define BANNER_TIME (5 * SECOND) /* step 1, as the game counts it */
#define HOLD SECOND              /* SELECT held this long ends it */
#define REPLAY 2                 /* let go before, it's a kick: this many frames of SELECT */
#define BAR_FROM 6               /* the bar shows from here, so a tap shows none */

static u8 *save;
static u32 now;      /* frames, counted by the pad hook */
static u32 over_at;  /* the frame the quest was last seen over */
static u32 drawn_at; /* the frame the HUD was last drawn */
static u8 over;
static u8 covered; /* the START menu is open, or a screen of the game's that hides the gauges */
static u8 ending;  /* SELECT was held: on to the rewards */
static u32 held;   /* frames SELECT has been held, from a press while the quest is over */
static u8 keeping; /* that press is kept from the game until it's let go */
static u8 replay;
static u8 was; /* SELECT was down last frame */

/* The prompt can show: the game skips hook 1 while the HUD is off. */
static int hud_on(void) { return now - drawn_at <= 2; }

static int gauges_hidden(const u8 *q) { return (*(const u32 *)(q + HUD_FLAGS) & GAUGES_HIDDEN) != 0; }

static int waiting(void) { return over && !covered && now - over_at <= 2 && !save[PAUSE]; }

static void quest_frame(u8 *q) {
  over = q[Q_STATE] == OVER;
  covered = q[MENU_OPEN] || gauges_hidden(q);
  if (!over) {
    ending = 0;
    return;
  }
  over_at = now;
  const u8 step = q[Q_STEP];
  if (step != BANNER && step != WAIT) return;
  if (ending) {
    q[Q_STEP] = WAIT;
    *(s32 *)(q + Q_COUNTDOWN) = 1;
  } else if (step == BANNER && hud_on() && !(*(const u32 *)(q + Q_FLAGS) & TREASURE_HUNTING)) {
    q[Q_STEP] = WAIT;
    *(s32 *)(q + Q_COUNTDOWN) += LONGEST - BANNER_TIME; /* what's left of the banner counts */
  }
}

static void pad(u8 *ctrl) {
  now++;
  u32 *buttons = (u32 *)(ctrl + CTRL_BUTTONS);
  const u8 down = (*buttons & SELECT) != 0, pressed = down && !was;
  was = down;
  const int on = waiting();
  if (on && pressed) {
    keeping = 1;
    held = 0;
    replay = 0;
  }
  if (keeping && down) {
    *buttons &= ~(u32)SELECT;
    if (!on) held = 0;
    else if (held < HOLD && ++held == HOLD) ending = 1;
    return;
  }
  if (keeping) {
    keeping = 0;
    if (on && held < HOLD) replay = REPLAY;
    held = 0;
  }
  if (replay) {
    replay--;
    *buttons |= SELECT;
  }
}

/*
 * --- The prompt, under the top right corner: clear of the gauges, the map and the item bar.
 * It's in the gauges' layer, so boxes' windows cover it. ---
 */

#define GLYPH 14
#define COLUMN 7
#define W 182
#define H 24
#define X (480 - 6 - W)
#define Y 32
#define PAD 10
#define EDGE 4 /* the window's frame: the bar is inside it */

/* The rect window() reads (pact.c has the same). */
typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h;
  u8 colour;
  u8 style; /* the frame: 0 the item card's */
  s16 text_x, text_y;
  u8 line_height, pad[3];
} rf_rect;

static void print(s32 x, const char *s) {
  rf_call8(rf_print, (u32)*rf_printer, (u32)x, Y + 5, (u32) "%s", (u32)s, 0, 0, 0);
}

static void prompt(u8 *q) {
  rf_rect r;
  r.x = X, r.y = Y, r.w = W, r.h = H;
  r.glyph_w = r.glyph_h = GLYPH;
  r.colour = 0, r.style = 0;
  r.text_x = r.text_y = 0;
  r.line_height = 16;
  ((void (*)(u8 *, rf_rect *, const char *, u32))rf_window)(q, &r, 0, 0xff);
  /* How far SELECT has been held, as a bar across the window; a tap shows none. */
  const u32 done = ending ? HOLD : held;
  if (done >= BAR_FROM) {
    rf_call9(rf_fill, (u32)q, X + EDGE, Y + EDGE, (W - 2 * EDGE) * done / HOLD, H - 2 * EDGE, 0xf0,
             0xa0, 0x20, 0x90);
  }
  print(X + PAD, "Hold ~B07 ~C05End quest~C00");
  if (q[Q_STEP] == WAIT) {
    const s32 left = *(const s32 *)(q + Q_COUNTDOWN);
    const u32 s = left > 0 ? ((u32)left + SECOND - 1) / SECOND : 0;
    char time[5];
    time[0] = (char)('0' + s / 60);
    time[1] = ':';
    time[2] = (char)('0' + s % 60 / 10);
    time[3] = (char)('0' + s % 10);
    time[4] = 0;
    print(X + W - PAD - 4 * COLUMN, time);
  }
}

static void draw(u8 *q) {
  if (gauges_hidden(q)) return;
  drawn_at = now;
  if (!waiting()) return;
  if (rf_ratio_full) rf_ratio_full(); /* not part of the hunter's panel */
  prompt(q);
  if (rf_ratio_middle_done) rf_ratio_middle_done();
}

void rf_quest_end_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  now = over_at = held = 0;
  drawn_at = (u32)-100; /* not yet */
  over = covered = ending = keeping = replay = was = 0;
  rf_on(RF_HOOK_QUEST_FRAME, quest_frame);
  rf_on(RF_HOOK_PAD, pad);
  rf_on(RF_HOOK_HUD, draw);
}
