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
 * as it polls. The hunter must get none of the presses that answer it (a
 * villager behind the window would take the confirm button), so the pad hook,
 * which runs before the game checks the pad's input lock, holds that lock:
 * with it set the game reads no buttons at all. Setting it once isn't enough,
 * as the game's dialog clears it after a memory stick step. The dialogs read
 * one thing, the menus' pressed buttons, which the hook gives its presses
 * only while it polls.
 */
#include "rf.h"

/* Found per disc (src/patches/save-anywhere.ts, intro.ts, menu.ts). */
extern const u8 rf_save_poll[]; /* poll(hunter): the bed's save dialogs */
extern const u8 rf_save_exit[]; /* exit(town): what the bed does when the dialogs say Exit game */
extern u8 *const rf_save_town[]; /* the global holding that object */
__attribute__((weak)) extern const u8 rf_intro_site[]; /* the town HUD's layer-11 draw call's site */
extern u8 *const rf_pad[];       /* the global holding the game's pad object */
extern u32 rf_save_pressed[];    /* the menus' newly pressed buttons, which the dialogs read */

__attribute__((weak)) void rf_add_entry(u32 menu, const struct rf_entry *entry);

#define PAD_LOCK 0x17
#define STEP_OFFSET 0x1114
#define CTRL_BUTTONS 4 /* SceCtrlData's buttons */
/* What the dialogs read: the choice's arrows, confirm and back. */
#define ANSWERS                                                                           \
  (RF_BUTTON_UP | RF_BUTTON_RIGHT | RF_BUTTON_DOWN | RF_BUTTON_LEFT | RF_BUTTON_CIRCLE | \
   RF_BUTTON_CROSS)

/* The fields poll reads at +0x1114, +0x1118 and +0x111C of its argument. */
static struct {
  u32 step;
  s32 tick;
  u8 open;
} dialog;

static u32 phase;   /* 0 idle, 1 asked for, 2 running */
static u32 swallow; /* the buttons stay kept from the game until they're all up */
static u32 locked;  /* the pad lock is ours */
static u32 held, pressed;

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
  if (on) {
    p[PAD_LOCK] = 1;
    locked = 1;
  } else if (locked) {
    p[PAD_LOCK] = 0;
    locked = 0;
  }
}

static void pad(u8 *ctrl) {
  const u32 buttons = ctrl ? *(u32 *)(ctrl + CTRL_BUTTONS) : 0;
  if (phase) {
    pressed |= buttons & ~held & ANSWERS;
    swallow = 1;
  } else if (!buttons) {
    /* The button that answered the last question is up: it can't reach the hunter now. */
    swallow = 0;
  }
  held = buttons;
  lock(swallow);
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
    pressed = 0;
    phase = 2;
  }
  /* As the bed's action does before each poll: the Exit game question waits while it's set. */
  dialog.open = 0;
  const u32 games = *rf_save_pressed;
  *rf_save_pressed = games | pressed;
  pressed = 0;
  const s32 done = (s32)rf_call8(rf_save_poll, (u32)&dialog - STEP_OFFSET, 0, 0, 0, 0, 0, 0, 0);
  *rf_save_pressed = games;
  /* Waits for as long as the answers take, as the bed does. */
  if (done) {
    phase = 0;
    /* 2: Yes to the Exit game question, which the bed's action carries out. */
    if (done == 2) rf_call8(rf_save_exit, (u32)*rf_save_town, 0, 0, 0, 0, 0, 0, 0);
  }
}

void rf_save_anywhere_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  phase = swallow = locked = held = pressed = 0;
  if (rf_add_entry) rf_add_entry(RF_MENU_VILLAGE, &entry);
  rf_on(RF_HOOK_MENU, hook);
  rf_on(RF_HOOK_PAD, pad);
}
