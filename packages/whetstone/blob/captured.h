/*
 * Whether a monster has been captured: it lies asleep with health left until
 * the quest ends, so only the quest's record of it says so. Its patch spreads
 * `findCaptureExterns` (src/patches/monster-hp.ts) into its externs; on a disc
 * whose capture code isn't found they're left out, and no monster is.
 */
#ifndef RF_CAPTURED_H
#define RF_CAPTURED_H
#include "monsters.h"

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

/*
 * Whether `hunter` is in a fight: a living, uncaptured large monster in their area is engaged
 * with them (its +0x503 has their bit), or is a fortress siege monster, which is always a fight.
 * `manager` is the monster manager and `chunks` game_task's species table, as the feature links
 * them.
 */
static inline int rf_hunter_in_fight(const u8 *manager, const u8 *chunks, const u8 *hunter) {
  if (!manager) return 0;
  const u32 bit = 1u << (*(const u16 *)(hunter + HUNTER_INDEX) & (MAX_HUNTERS - 1));
  const u16 area = *(const u16 *)(hunter + UNIT_AREA);
  u8 *const *slots = (u8 *const *)(manager + MANAGER_MONSTERS);
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    u8 *m = slots[k];
    if (!m || !(m[UNIT_FLAGS] & 1) || *(const u16 *)(m + UNIT_AREA) != area) continue;
    if (!(m[MONSTER_ENGAGED] & bit) && !rf_em_is_siege(m[UNIT_TYPE])) continue;
    if (rf_em_is_large(chunks, m[UNIT_TYPE]) && *(const s16 *)(m + UNIT_HP) > 0 && !captured(m))
      return 1;
  }
  return 0;
}

#endif
