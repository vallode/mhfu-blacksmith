/*
 * Skip the comrade's empty reward screen: the game fades in the Comrade's
 * items screen before it rolls what they brought, so with nothing it shows an
 * empty one. Both of those calls are ours (hook 8, src/patches/empty-comrade.ts):
 * the fade is held until the items are in, and with none the results go on as
 * they do without a Comrade.
 */
#include "rf.h"
#include "rf-util.h"

/* The call sites' numbers (src/patches/empty-comrade.ts). */
extern const u8 rf_comrade_fade_site[];
extern const u8 rf_comrade_fill_site[];
/* The game's fade, found per disc. */
extern const u8 rf_comrade_fade[];

/* The results step's phase, a u32; the game adds 1 to it after the fill. */
#define PHASE 0xa0
/* The phase before the one a quest with no Comrade's items goes on to. */
#define SKIPPED 6
/* The save's reward slots the Comrade's items fill, u16 item and s16 amount each. */
#define COMRADE_SLOTS 16

static u8 *save;
static u8 *fader; /* whose fade in is held */

static void hook(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled) return;
  if (m->site == (u32)rf_comrade_fade_site) {
    fader = (u8 *)m->args[0];
    m->handled = 1;
    m->result = 0;
    return;
  }
  if (m->site != (u32)rf_comrade_fill_site) return;
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  m->handled = 1;
  const u16 *slot = (const u16 *)(save + SAVE_REWARDS);
  for (u32 k = 0; k < COMRADE_SLOTS; k++) {
    if (!slot[k * 2]) continue;
    /* The fade the game asked for: 16 frames, in. */
    ((void (*)(u8 *, u32, u32))rf_comrade_fade)(fader, 16, 0);
    return;
  }
  *(u32 *)(m->s0 + PHASE) = SKIPPED;
}

void rf_empty_comrade_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  rf_on(RF_HOOK_MENU, hook);
}
