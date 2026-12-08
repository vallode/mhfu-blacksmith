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
 *   once with the confirm button, so the piece goes on in the same frame.
 *   Taking a piece off, and a weapon of another kind (whose confirmation says
 *   the armor comes off), still ask.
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

static void change(struct rf_menu *m) {
  u8 *q = (u8 *)m->args[0];
  const u8 was = q[GRID_STEP];
  m->handled = 1;
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  if (was != GRID || q[GRID_STEP] != CONFIRMING) return;
  if (!*(const u32 *)(q + PIECE) || q[KIND] == OTHER_KIND) return;
  m->result = (s32)rf_forward(m, m->args[0], (u32)rf_quick_confirm, m->args[2], m->args[3]);
}

static void call(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->site == (u32)rf_quick_rebuild_site) rebuild(m);
  else if (m->site == (u32)rf_quick_change_site) change(m);
}

void rf_quick_equip_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, call);
}
