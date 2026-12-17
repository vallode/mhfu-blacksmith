/*
 * Whether a monster has been captured: it lies asleep with health left until
 * the quest ends, so only the quest's record of it says so. Its patch spreads
 * `findCaptureExterns` (src/patches/monster-hp.ts) into its externs; on a disc
 * whose capture code isn't found they're left out, and no monster is.
 */
#ifndef RF_CAPTURED_H
#define RF_CAPTURED_H
#include "rf.h"

__attribute__((weak)) extern u8 *const rf_quest[];        /* the global holding the quest object */
__attribute__((weak)) extern const u8 rf_spawn_record[]; /* record(quest, m): the quest's record of m, or 0 */

/* As the capture code leaves the record (EBOOT EU 0x0886AD58). */
static int captured(u8 *m) {
  if (!rf_quest || !rf_spawn_record) return 0;
  u8 *quest = *rf_quest;
  if (!quest) return 0;
  u8 *record = ((u8 * (*)(u8 *, u8 *)) rf_spawn_record)(quest, m);
  return record && (*(s16 *)(record + SPAWN_STATE) & SPAWN_CAPTURED);
}

#endif
