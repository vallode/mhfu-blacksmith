/*
 * Load pacing (boot.loadPacing): the game's load step (src/patches/load-pacing.ts,
 * docs/loading.md) runs once a frame and takes one step of a stage, when the loader
 * is idle. This takes its call and steps again in the same frame while a step changes
 * the stage or its step, letting the loader's threads run while it's busy, for up to
 * BUDGET_US from the frame's start. Nothing but the pace changes: every step is the
 * game's own, in its order, on the main thread.
 */
#include "rf.h"

extern u8 *const rf_loader[]; /* the global holding the loader (the NOW LOADING display) */
extern const u8 rf_load_step[]; /* the dispatch: one step, when the loader is idle */
int sceKernelDelayThread(u32 us);
u32 sceKernelGetSystemTimeLow(void);

#define STAGE 0x8B94  /* the main loop's load object: the stage, 0 when nothing loads */
#define STEP 0x8B98   /* and the stage's step */
#define BUSY 0x38     /* loader vtable: busy with any file */
#define BUSY_KIND 0x40 /* loader vtable: busy with a kind ($a1), 2 for stages 1 and 6 */
/* A 30 fps frame is 33 ms; a loading screen's main thread uses well under 1 ms of it. */
#define BUDGET_US 16000
#define POLL_US 500
#define MAX_TURNS 256

static u32 frame_start;
static u32 started; /* whether the pad hook has given a frame's start yet */

typedef u32 (*loader_fn)(u8 *loader, u32 a1);

static u32 loader_busy(u32 slot, u32 kind) {
  u8 *loader = *rf_loader;
  loader_fn fn = *(loader_fn *)(*(u8 **)loader + slot);
  return fn(loader, kind) & 0xff;
}

/* What the dispatch waits for before the stage's next step. */
static u32 waiting(s32 stage) {
  return stage == 1 || stage == 6 ? loader_busy(BUSY_KIND, 2) : loader_busy(BUSY, 0);
}

/* Each frame, just after the wait for it. */
static void pad(u8 *p) {
  (void)p;
  frame_start = sceKernelGetSystemTimeLow();
  started = 1;
}

static void call(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (c->game != rf_load_step) return;
  c->handled = 1;
  u8 *o = (u8 *)c->args[0];
  volatile s32 *stage = (volatile s32 *)(o + STAGE);
  volatile s32 *step = (volatile s32 *)(o + STEP);
  rf_forward(c, c->args[0], c->args[1], c->args[2], c->args[3]);
  for (u32 turn = 0; turn < MAX_TURNS; turn++) {
    s32 was = *stage;
    if (was == 0) return; /* done: the task that asked sees it next frame, as ever */
    if (waiting(was)) {
      if (!started || sceKernelGetSystemTimeLow() - frame_start >= BUDGET_US) return;
      sceKernelDelayThread(POLL_US);
      continue;
    }
    s32 at = *step;
    rf_forward(c, c->args[0], c->args[1], c->args[2], c->args[3]);
    if (*stage == was && *step == at) return; /* waiting on something else */
  }
}

void rf_load_pacing_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, call);
  rf_on(RF_HOOK_PAD, pad);
}
