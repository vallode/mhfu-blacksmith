/*
 * Save anywhere in the village: "Save game" on the village START menu's
 * third page (menu.c). It closes the menu and runs the game's own save dialog,
 * the one the House's bed shows: the save prompt, then the Exit game question
 * the game asks once it's answered, whose Yes leaves the game as the bed's
 * does. See src/patches/save-anywhere.ts, which finds them on each disc.
 *
 * The dialog is `poll(hunter)`, called every frame: it keeps its state in
 * three fields of the hunter object (`+0x1114` the step, `+0x1118` the tick
 * it last ran, `+0x111C` a byte that holds the Exit game question back) and
 * takes nothing else from it, so this gives it a small block of its own,
 * placed so those fields land in it. Step 0 opens the game's save prompt,
 * step 1 waits for its answer and saves on Yes, and step 3 on is the Exit
 * game question. It gives 1 when the
 * hunter should get up (Exit game declined) and 2 for Yes.
 *
 * Hooks: the menu hook's call of the town HUD's layer-11 draw
 * (rf_intro_site), made every frame the town HUD draws, as the dialog draws
 * as it polls. The pad's input lock keeps the hunter still meanwhile, but
 * not from □ at a door or villager, or from START, so the pad hook keeps the
 * buttons the dialogs don't use from the game.
 */
#include "rf.h"

/* Found per disc (src/patches/save-anywhere.ts, intro.ts, menu.ts). */
extern const u8 rf_save_poll[]; /* poll(hunter): the bed's save dialogs */
extern const u8 rf_save_exit[]; /* exit(town): what the bed does when the dialogs say Exit game */
extern u8 *const rf_save_town[]; /* the global holding that object */
__attribute__((weak)) extern const u8 rf_intro_site[]; /* the town HUD's layer-11 draw call's site */
extern u8 *const rf_pad[];       /* the global holding the game's pad object */

__attribute__((weak)) void rf_add_entry(u32 menu, const struct rf_entry *entry);

#define PAD_LOCK 0x17
#define STEP_OFFSET 0x1114
#define CTRL_BUTTONS 4 /* SceCtrlData's buttons */
/* What the dialogs don't read, and the pad lock doesn't hold back. */
#define KEPT_FROM_GAME                                                                       \
  (RF_BUTTON_SQUARE | RF_BUTTON_TRIANGLE | RF_BUTTON_START | RF_BUTTON_SELECT | RF_BUTTON_L | \
   RF_BUTTON_R)

/* The fields poll reads at +0x1114, +0x1118 and +0x111C of its argument. */
static struct {
  u32 step;
  s32 tick;
  u8 open;
} dialog;

static u32 phase; /* 0 idle, 1 asked for, 2 running */
static u32 locked;

static void run(void) {
  if (!phase) phase = 1;
}

static const struct rf_entry entry = {
    "Save game",
    "Save your game.",
    run,
};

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

static void pad(u8 *ctrl) {
  if (phase && ctrl) *(u32 *)(ctrl + CTRL_BUTTONS) &= ~(u32)KEPT_FROM_GAME;
}

static void hook(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  /* Not handled: the intro's callback, or the game, makes the call. */
  if (!rf_intro_site || m->site != (u32)rf_intro_site || !phase) return;
  u8 *hud = (u8 *)m->args[0];
  if (hud[0x111d]) return; /* the START menu is still closing */
  if (phase == 1) {
    dialog.step = 0;
    dialog.tick = -1;
    phase = 2;
  }
  lock(1);
  /* As the bed's action does before each poll: the Exit game question waits while it's set. */
  dialog.open = 0;
  const s32 done = (s32)rf_call8(rf_save_poll, (u32)&dialog - STEP_OFFSET, 0, 0, 0, 0, 0, 0, 0);
  /* Waits for as long as the answers take, as the bed does. */
  if (done) {
    phase = 0;
    lock(0);
    /* 2: Yes to the Exit game question, which the bed's action carries out. */
    if (done == 2) rf_call8(rf_save_exit, (u32)*rf_save_town, 0, 0, 0, 0, 0, 0, 0);
  }
}

void rf_save_anywhere_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  phase = locked = 0;
  if (rf_add_entry) rf_add_entry(RF_MENU_VILLAGE, &entry);
  rf_on(RF_HOOK_MENU, hook);
  rf_on(RF_HOOK_PAD, pad);
}
