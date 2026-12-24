/*
 * The rest of a blob with a town feature (town-code.c), for
 * test/town-bank.test.ts: callbacks before and after its, and a call into it.
 */
#include "../rf.h"

u32 rf_test_notes[32], rf_test_noted;
void rf_test_note(u32 what) {
  if (rf_test_noted < 32) rf_test_notes[rf_test_noted++] = what;
}

u32 rf_test_leave; /* 1: the first menu callback's call loads a quest over the town */
__attribute__((weak)) extern u8 rf_town_region[];

static void first(u8 *arg) {
  (void)arg;
  rf_test_note(1);
  if (rf_test_leave) *(volatile u32 *)(rf_town_region + 0x20) = 0x656d6167; /* "game" */
}
static void middle(u8 *arg) {
  (void)arg;
  rf_test_note(3);
}
static void pad(u8 *arg) {
  (void)arg;
  rf_test_note(11);
}

void rf_camera_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, first);
  rf_on(RF_HOOK_PAD, pad);
}
void rf_combine_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, middle);
}

__attribute__((weak)) u32 rf_test_town_fn(void);
u32 rf_test_ask(void) { return rf_town_ready() && rf_test_town_fn ? rf_test_town_fn() : 0; }
