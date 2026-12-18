/*
 * The Hunting Horn rework (weapons.huntingHorn), FUComplete's: the notes a
 * hunter has played are kept through most hits. src/patches/horn.ts says what
 * the game does, and patches the swings' and pokes' rows itself.
 *
 * The game's four calls of the routine that clears the notes are hook 8's
 * (rf_horn_clear their target). Each asks FUComplete's check (mods/hh_rework.asm)
 * of the hunter in $a0: when it keeps the notes, the call is answered here and
 * the game's routine doesn't run.
 */
#include "rf.h"

extern const u8 rf_horn_clear[]; /* the game's routine that clears the notes */

#define UPPER_BANK (UNIT_MOTION + 3) /* u8: the high byte of the upper-body motion */
/* The action at UNIT_ACTION_GROUP, read as a u16: its group, then its ID in the high byte. */
#define ACTION(group, id) ((id) << 8 | (group))
#define FALL_SHORT ACTION(0, 0x09)
#define KNOCKED_OUT ACTION(2, 0x13)
#define ASLEEP ACTION(2, 0x15)
#define PARALYSED ACTION(2, 0x16)
#define SNOWMAN ACTION(2, 0x1b)
#define CARTED ACTION(3, 0x00)
#define SHEATHE ACTION(0, 0x05)
#define SHEATHE_MOVING ACTION(0, 0x0a)

/* Whether the notes go, as FUComplete's check has it. */
static u32 clears(const u8 *hunter) {
  u32 action = *(const u16 *)(hunter + UNIT_ACTION_GROUP);
  switch (hunter[UPPER_BANK]) {
  case 0:
    return action != FALL_SHORT;
  case 1:
    return action == KNOCKED_OUT || action == ASLEEP || action == PARALYSED || action == SNOWMAN ||
           action == CARTED;
  case 4:
    return action == SHEATHE || action == SHEATHE_MOVING;
  default:
    return 0;
  }
}

static void call(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (c->game != rf_horn_clear || c->handled) return;
  if (!clears((const u8 *)c->args[0])) c->handled = 1;
}

void rf_horn_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, call);
}
