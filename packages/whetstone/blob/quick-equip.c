/*
 * Quick equipment change (the box.quickEquip option): in Change Equipment,
 * confirm on a piece puts it on at once, and the hunter's model, which the
 * game rebuilds in town after any change of equipment or look, is rebuilt in
 * a few frames instead of twenty. See src/patches/quick-equip.ts, which finds
 * the game's addresses below on each disc, and docs/items.md.
 *
 * Two calls of hook 8, both in lobby_task:
 *
 * - The rebuild queue's call of the rebuild's step (rf_quick_rebuild_site):
 *   step(queue) runs one of the rebuild's 24 steps a frame, the step at the
 *   queue's +0x420. A step either moves on or waits (a part's file still
 *   loading). Six steps only wait a frame, for the hunter's fade out and in
 *   (rf_quick_waits, a bit a step). The blob runs the steps one after
 *   another while they move on, skips the waits, and stops at a step that
 *   waits, at the end, and after the step that hides the hunter
 *   (rf_quick_hide), so the old model is out of a frame's drawing before the
 *   step after it takes it apart, as the game has it.
 * - Change Equipment's call of its equipment grid's run, run(menu, buttons)
 *   (rf_quick_change_site): when the grid opens its confirmation for putting
 *   on a piece ("Change Equipment." or "Equip."), the blob runs it again at
 *   once with the confirm button, so the piece goes on in the same frame:
 *   the button as the player presses it (rf_swap_mask), since Swap × and ○
 *   trades the confirmation's test too.
 *   Taking a piece off, and a weapon of another kind (whose confirmation says
 *   the armor comes off), still ask. While the grid then waits for the new
 *   look ("Equipping...", its step 2, which takes no buttons until the
 *   rebuild queue is idle), the blob runs it as the grid for a frame with
 *   only the d-pad, L and R, and puts the wait back (+0x3A and +0x3B), so
 *   the cursor moves while the piece loads; the frame's result stays the
 *   wait's. When the wait ends (the hunter's stats worked out again, its
 *   +0x3B 1), the blob runs the frame after it at once too, which goes back
 *   to the grid, and the grid again with only the d-pad, L and R: favorites.c
 *   ran Change Equipment's frame before this, seeing the wait, so the other
 *   buttons wait for the next frame. rf_quick_equip_loading tells
 *   favorites.c, which then steers a filtered list with the d-pad as it does
 *   while the grid picks.
 */
#include "rf.h"

/* Found per disc (src/patches/quick-equip.ts). */
extern const u8 rf_quick_rebuild_site[];
extern const u8 rf_quick_change_site[];
/* Constants, not addresses: the wait steps (a bit each), the hiding step + 1, the confirm button. */
extern const u8 rf_quick_waits[];
extern const u8 rf_quick_hide[];
extern const u8 rf_quick_confirm[];

/* The rebuild queue: its current step. */
#define STEP 0x420
#define STEPS 24
/* Change Equipment's menu object. */
#define GRID_STEP 0x3a /* 0 the grid, 1 its confirmation, 2 equipping */
#define GRID 0
#define CONFIRMING 1
#define EQUIPPING 2
#define EQUIP_STEP 0x3b /* in EQUIPPING: 0 waiting for the queue, 1 the stats done */
#define STATS_DONE 1
#define PIECE 0x50 /* the box slot the cursor is on; 0 when that takes off what's worn */
#define KIND 0x35  /* 2: a weapon of another kind than the one worn */
#define OTHER_KIND 2

static void rebuild(struct rf_menu *m) {
  u8 *queue = (u8 *)m->args[0];
  volatile u32 *step = (u32 *)(queue + STEP);
  const u32 waits = (u32)rf_quick_waits, hide = (u32)rf_quick_hide - 1;
  m->handled = 1;
  m->result = 0;
  /* Each step at most once a frame, and a few more for the waits. */
  for (u32 n = 0; n < 2 * STEPS; n++) {
    const u32 s = *step;
    if (s < STEPS && (waits >> s) & 1) {
      *step = s + 1;
      continue;
    }
    m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
    /* Waiting, or done (back to 0), or the hunter just hidden. */
    if (*step <= s || s == hide) return;
  }
}

/* What moves the cursor (and the page) while a piece loads: nothing that opens or closes anything. */
#define NAVIGATION                                                                                 \
  (RF_BUTTON_UP | RF_BUTTON_RIGHT | RF_BUTTON_DOWN | RF_BUTTON_LEFT | RF_BUTTON_L | RF_BUTTON_R)

static u32 grid(struct rf_menu *m, u32 buttons) {
  return rf_forward(m, m->args[0], buttons, m->args[2], m->args[3]);
}

/* The grid that is waiting for its piece to load, or 0. */
static const u8 *loading;

/*
 * Whether `menu`'s grid is waiting for a piece to load, so this frame's
 * d-pad, L and R move its cursor (favorites.c steers its filtered list with
 * them first). Weak in favorites.c: it's there only when this feature is.
 */
int rf_quick_equip_loading(const u8 *menu) {
  return menu == loading && menu[GRID_STEP] == EQUIPPING;
}

static void change(struct rf_menu *m) {
  u8 *q = (u8 *)m->args[0];
  const u32 buttons = m->args[1];
  m->handled = 1;
  if (q[GRID_STEP] == EQUIPPING) {
    /* The game's wait: done when the queue is idle (the stats worked out, then back to the grid). */
    m->result = (s32)grid(m, buttons);
    if (q[GRID_STEP] == EQUIPPING && q[EQUIP_STEP] == STATS_DONE) grid(m, buttons);
    /*
     * The grid, for the cursor only: what else is pressed waits for the
     * piece, this frame too, as favorites.c, which ran before, kept SELECT
     * and its filter's cursor to itself only while the grid was picking.
     */
    if (q[GRID_STEP] == EQUIPPING) {
      const u8 waited = q[EQUIP_STEP];
      q[GRID_STEP] = GRID;
      grid(m, buttons & NAVIGATION);
      /* The wait goes on whatever the grid did, so its stats step still runs. */
      q[GRID_STEP] = EQUIPPING;
      q[EQUIP_STEP] = waited;
    } else if (q[GRID_STEP] == GRID) {
      grid(m, buttons & NAVIGATION);
    }
    loading = q[GRID_STEP] == EQUIPPING ? q : 0;
    return;
  }
  const u8 was = q[GRID_STEP];
  m->result = (s32)grid(m, buttons);
  if (was == GRID && q[GRID_STEP] == CONFIRMING && *(const u32 *)(q + PIECE) &&
      q[KIND] != OTHER_KIND)
    m->result = (s32)grid(m, rf_swap_mask((u32)rf_quick_confirm));
  loading = q[GRID_STEP] == EQUIPPING ? q : 0;
}

static void call(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->site == (u32)rf_quick_rebuild_site) rebuild(m);
  else if (m->site == (u32)rf_quick_change_site) change(m);
}

void rf_quick_equip_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  loading = 0;
  rf_on(RF_HOOK_MENU, call);
}
