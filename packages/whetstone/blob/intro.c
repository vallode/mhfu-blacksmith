/*
 * The welcome window, on every disc with the START menu entry: the first time
 * a save is played with Whetstone (a new character, or a save copied over
 * from the vanilla game), a framed window over the town says what Whetstone
 * is and where its settings are.
 * Confirm, back or START closes it, and it doesn't open again for that save.
 * See src/patches/intro.ts, which finds the call below on each disc.
 *
 * Whether it's due is the save data's `intro` (rf.h): runtime.c sets it due
 * when it sets up a save's Whetstone data, and this takes a 0 (a save that
 * had the data before this field) as seen.
 *
 * The same window, once a session, says when a newer Whetstone is out, as
 * the server told release-notice.c (part of Online, so only on a disc with
 * it, and only once Online has been on): its version and where to update
 * the disc. The welcome goes
 * first when both are due.
 *
 * Hooks: the menu hook's call of the town HUD's layer-11 draw
 * (rf_intro_site), made every frame the town's HUD draws: this makes the
 * game's call, then draws the window over it in the top layer. It opens once
 * the town has been calm for a while: the HUD drawn, the START menu shut and
 * the pad not locked by the game (its dialogues, shops and menus lock it), so
 * it skips a new hunter's first talk, and otherwise opens at once. The pad hook counts
 * frames, reads the buttons and keeps them from the game with the pad's input
 * lock while it shows.
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/intro.ts, menu.ts). */
extern const u8 rf_intro_site[]; /* the town HUD's layer-11 draw call's site */
extern const char rf_version[];  /* data: Whetstone's version, "2026.12.01" */
/* menu.c's count of settings: none, and the window leaves the Settings lines out. */
__attribute__((weak)) u32 rf_menu_settings(void);
/* release-notice.c's: the newest release when the server said it's newer than this disc's. */
__attribute__((weak)) const char *rf_release_newer(u32 *count);

#define VILLAGE_OPEN 0x111d /* the HUD's village START menu: 1 while open */

/* Frames of calm before it opens: only enough to skip a dialogue or menu
 * opening on the same frame. The hunter can move until it opens. */
#define CALM 3

typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h, colour, style; /* style 0: the item card's (and help's) frame */
  s16 text_x, text_y;
  u8 line_height, pad[3];
} rf_rect;

#define GLYPH 14
#define ADVANCE 7 /* half the glyph */
#define ROW 16
#define WIDTH 440 /* 60 columns inside */
#define X ((480 - WIDTH) / 2)
#define SCREEN_H 272

static struct rf_save_data *data;
static u32 frames;      /* the pad hook's count */
static u32 last_drawn;  /* the frame the town HUD last drew */
static u32 calm;        /* calm frames in a row */
static u32 open;
static u32 locked;      /* the pad lock is ours */
static u32 swallow;     /* keep the buttons from the game until they're all up */
static u16 held, pressed;
/* What the open window says. */
enum { WELCOME = 1, RELEASE };
static u32 showing;
/* release-notice.c's count of new versions heard when the notice last opened: it shows once for each. */
static u32 release_told;

/* The window's text, built when it opens: up to 16 lines. */
static char text[1024];
static char footer[48];
static u32 lines;
static const char text_format[] = "%s";

/* Copies `s`, ended with a 0 that the next put writes over; returns where that 0 is. */
static char *put(char *p, const char *s) {
  while (*s) *p++ = *s++;
  *p = 0;
  return p;
}

/* Each line ends in '\n'; `lines` counts them. */
static char *line(char *p, const char *s) {
  p = put(p, s);
  *p++ = '\n';
  lines++;
  return p;
}

static void compose(void) {
  lines = 0;
  char *p = text;
  if (showing == RELEASE) {
    /* The server's version: digits and dots only. */
    p = put(p, "~C05Whetstone ");
    p = put(p, rf_release_newer(&release_told));
    p = line(p, " is out~C00");
    p = line(p, "Update this disc at ~C05whetstone.vallode.com~C00");
  } else {
    p = line(p, "~C05Welcome to Whetstone~C00");
    p = line(p, "");
    p = line(p, "Thanks for trying Whetstone, a complete overhaul to the");
    p = line(p, "Freedom Unite experience. It includes changes to almost");
    p = line(p, "every aspect of the game. Visit the website for more info.");
    p = line(p, "");
    p = line(p, "~C06Online~C00  Hunt with others in Pokke and the Gathering Hall.");
    p = line(p, "Find hunters on Discord: ~C05whetstone.vallode.com/link~C00");
    if (!rf_menu_settings || rf_menu_settings()) {
      p = line(p, "");
      p = line(p, "~C06Settings~C00  Press ~B06 and choose ~C05Whetstone~C00, the last entry");
      p = line(p, "on the menu's second page. Your preferences are part of");
      p = line(p, "your savefile.");
    }
  }
  p[-1] = 0; /* no '\n' after the last */
  char *f = put(footer, rf_confirm_is_cross() ? "~B01" : "~B00");
  put(f, " :Close");
}

static void lock(int on) {
  u8 *p = *rf_pad;
  if (!p) return;
  if (on && !locked && !p[PAD_LOCK]) {
    p[PAD_LOCK] = 1;
    locked = 1;
  } else if (!on && locked) {
    p[PAD_LOCK] = 0;
    locked = 0;
  }
}

static void draw(u8 *hud) {
  u8 *printer = *rf_printer;
  if (!printer) return;
  /* The text, a blank line, then the footer's row. */
  const u32 h = 18 + (lines + 2) * ROW;
  const u32 y = (SCREEN_H - h) / 2;
  const rf_rect box = {X, y, WIDTH, h, GLYPH, GLYPH, 0, 0, X + 8, y + 9, ROW, {0}};
  const u8 hud_layer = hud[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  if (rf_ratio_middle) rf_ratio_middle();
  hud[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
  ((void (*)(u8 *, const rf_rect *, const char *, u32))rf_window)(hud, &box, text, 0xff);
  const u32 fy = y + 9 + (lines + 1) * ROW;
  rf_call8(rf_print, (u32)printer, X + 8, fy, (u32)"~C10Whetstone %s~C00", (u32)rf_version, 0, 0, 0);
  /* The close hint at the right: its icon is two columns. */
  rf_call8(rf_print, (u32)printer, X + WIDTH - 8 - 9 * ADVANCE, fy, (u32)text_format, (u32)footer,
           0, 0, 0);
  if (rf_ratio_middle_done) rf_ratio_middle_done();
  hud[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
}

static void town(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || m->site != (u32)rf_intro_site) return;
  const u32 *a = m->args;
  m->result = (s32)rf_forward(m, a[0], a[1], a[2], a[3]);
  m->handled = 1;
  u8 *hud = (u8 *)a[0];
  if (!open) {
    u32 heard = 0;
    const char *newest = rf_release_newer ? rf_release_newer(&heard) : 0;
    const u32 due = data && data->intro == RF_INTRO_DUE ? WELCOME
                    : newest && heard != release_told   ? RELEASE
                                                        : 0;
    if (!due) {
      calm = 0;
      last_drawn = frames;
      return;
    }
    const u8 *pad = *rf_pad;
    const int quiet = pad && !pad[PAD_LOCK] && !hud[VILLAGE_OPEN];
    calm = quiet && frames - last_drawn <= 2 ? calm + 1 : 0;
    last_drawn = frames;
    if (calm < CALM) return;
    showing = due;
    compose();
    open = 1;
    pressed = 0;
    /* The hunter stops now, not at the next pad read. */
    swallow = 1;
    lock(1);
  }
  last_drawn = frames;
  const u32 close = rf_confirm_button() | rf_back_button() | RF_BUTTON_START;
  if (pressed & close) {
    open = 0;
    if (showing == WELCOME) data->intro = RF_INTRO_SEEN;
    return;
  }
  pressed = 0;
  draw(hud);
}

static void pad(u8 *ctrl) {
  frames++;
  /* The town stopped drawing (a quest, a load) with it open: it opens again later. */
  if (open && frames - last_drawn > 2) open = 0;
  const u16 buttons = (u16) * (u32 *)(ctrl + CTRL_BUTTONS);
  if (open) {
    pressed |= buttons & ~held;
    swallow = 1;
  }
  held = buttons;
  /* Held until every button is up, so the one that closed it doesn't reach the hunter. */
  if (swallow && !buttons && !open) swallow = 0;
  lock(swallow);
}

void rf_intro_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  data = rf_save_data();
  /* A save that had Whetstone's data before this field: it has seen Whetstone. */
  if (data && !data->intro) data->intro = RF_INTRO_SEEN;
  open = calm = locked = swallow = showing = 0;
  release_told = 0;
  held = pressed = 0;
  rf_on(RF_HOOK_MENU, town);
  rf_on(RF_HOOK_PAD, pad);
}
