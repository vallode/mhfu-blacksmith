/*
 * A save made with a quest taken keeps its contract fee: Save anywhere and
 * Enter house on a quest let one be made, the save doesn't keep the quest,
 * and the fee is gone from its zenny. See src/patches/contract-fee.ts, which
 * finds the game's calls below on each disc.
 *
 * The game keeps the fee it took at the save's +0x47C, outside what a save
 * file holds, and gives it back from there when the quest is canceled or
 * abandoned. It can stay there once the quest is over, so the town's
 * quest-taken flag has to be set too.
 *
 * Hooks: the menu hook's calls of memcpy(slot, save + 0x4A0, 0x6A938), the
 * two places a save is copied into the file about to be written. The fee goes
 * onto the copy's zenny only; the hunter's own is left as it is.
 */
#include "rf.h"

/* Found per disc (src/patches/contract-fee.ts). */
extern const u8 rf_fee_copy[];  /* memcpy */
extern u8 *const rf_fee_town[]; /* the global holding the town object */

#define SAVE_FEE 0x47c      /* u32: the contract fee taken, while it can be given back */
#define SAVE_FILE 0x4a0     /* where what a save file holds starts */
#define FILE_BYTES 0x6a938  /* and how much it is */
#define ZENNY_CAP 9999999u  /* the game's */
#define TOWN_TAKEN 0x12d91  /* u8: a quest is taken */

static void hook(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled || call->game != rf_fee_copy || call->args[2] != FILE_BYTES) return;
  call->handled = 1;
  call->result = (s32)rf_forward(call, call->args[0], call->args[1], call->args[2], call->args[3]);
  const u32 fee = *(const u32 *)(call->args[1] - SAVE_FILE + SAVE_FEE);
  /* No fee out is also the title's save of a new hunter, before there's a town. */
  if (!fee) return;
  const u8 *town = *rf_fee_town;
  if (!town || !town[TOWN_TAKEN]) return;
  u32 *zenny = (u32 *)(call->args[0] + RF_SAVE_ZENNY - SAVE_FILE);
  *zenny = fee < ZENNY_CAP - *zenny ? *zenny + fee : ZENNY_CAP;
}

void rf_contract_fee_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, hook);
}
