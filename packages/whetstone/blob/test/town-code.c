/*
 * A feature only the town has, for test/town-bank.test.ts: linked whole into
 * the town bank, under two inits' names of inits.h that aren't linked there.
 * Its callbacks go between town-code-resident.c's.
 */
#include "../rf.h"

void rf_test_note(u32 what);

u32 rf_test_town_calls;             /* fresh with every read */
RF_RESIDENT u32 rf_test_town_inits; /* kept over them */
u32 rf_test_town_answer = 42;

u32 rf_test_town_fn(void) { return rf_test_town_answer; }

static void menu(u8 *arg) {
  (void)arg;
  rf_test_town_calls++;
  rf_test_note(2);
}
static void late_menu(u8 *arg) {
  (void)arg;
  rf_test_note(4);
}
static void pad(u8 *arg) {
  (void)arg;
  rf_test_note(12);
}

void rf_improve_pips_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_test_town_inits++;
  rf_on(RF_HOOK_MENU, menu);
  rf_on(RF_HOOK_PAD, pad);
  rf_on(RF_HOOK_QUEST_FRAME, pad); /* dropped: the town has no quest's frames */
}
void rf_weapon_tree_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, late_menu);
}
