/*
 * Guild perk Cat Overboard (guild.perks), an uncharted perk out at sea: a
 * hunter's hit on a Felyne Comrade, which in the game does no damage and makes
 * it stagger, sends it flying instead, still with no damage. Linked with the
 * perks when its code was found; perks-felyne.c answers whether it's owned.
 * src/patches/felyne-fling.ts says what the game does.
 *
 * It goes ahead of the quest's step for a frame that isn't paused, which
 * updates the units and then (after it, in the same frame) checks the
 * attacks. So a hit landed last frame is waiting (+0x285, and who it was
 * from) and the Comrade hasn't reacted yet. The hit's reaction (+0x3CA, from
 * the attack) picks the Comrade's: a hunter's is one the game answers with a
 * stagger (action 0x20). If the hit is a hunter's, the blob makes it 2, the
 * reaction of a monster's blow that sends it flying (action 0x1F). Nothing
 * changes where the game ignores the hit: while the Comrade can't be hit
 * (+0x35E, which also covers its rest in camp), or is already flying.
 */
#include "rf.h"

/* Found per disc: the global holding the unit manager, and the quest's step (hook 8's call). */
extern u8 *const rf_felyne_units[];
extern const u8 rf_felyne_step[];
/* perks-felyne.c: whether Cat Overboard is owned. */
u32 rf_felyne_fling_owned(void);
/* perks-felyne.c asks this (weak there) to know the perk is built. */
u32 rf_felyne_fling_built(void) { return 1; }

#define UNIT_SLOTS 0x0c /* in the unit manager: 6 unit pointers */
#define SLOTS 6
#define UNIT_TYPE 0x1e8 /* u8: 12 for a Comrade */
#define UNIT_KIND 0x1e9 /* u8: 0 for hunters and Comrades */
#define TYPE_COMRADE 12
#define HIT 0x285 /* u8: a hit waiting for its reaction */
#define ACTION 0x299 /* u8 */
#define FLYING 0x1f /* sent flying, as by a monster's blow */
#define HIT_BY 0x2f4 /* the unit whose attack it was */
#define GUARDED 0x35e /* u16: frames it can't be hit */
#define REACTION 0x3ca /* u16: the hit's reaction, from the attack */
/* The reactions the game answers with a stagger (or, stunned, dizzy): 0, 1, 8-10, 12, 13, 17, 18. */
#define STAGGERS 0x63703u
#define SENT_FLYING 2 /* a reaction answered with FLYING (src/patches/felyne-fling.ts checks) */

static u32 is_hunter(u8 *const *slots, const u8 *unit) {
  if (!unit) return 0;
  for (u32 k = 0; k < SLOTS; k++)
    if (slots[k] == unit) return unit[UNIT_KIND] == 0 && unit[UNIT_TYPE] != TYPE_COMRADE;
  return 0;
}

static void call(u8 *arg) {
  const struct rf_menu *c = (const struct rf_menu *)arg;
  if (c->game != rf_felyne_step || !rf_felyne_fling_owned()) return;
  u8 *units = *rf_felyne_units;
  if (!units) return;
  u8 *const *slots = (u8 *const *)(units + UNIT_SLOTS);
  for (u32 k = 0; k < SLOTS; k++) {
    u8 *unit = slots[k];
    if (!unit || unit[UNIT_KIND] != 0 || unit[UNIT_TYPE] != TYPE_COMRADE) continue;
    if (!unit[HIT] || unit[ACTION] == FLYING || *(u16 *)(unit + GUARDED)) continue;
    if (!is_hunter(slots, *(u8 **)(unit + HIT_BY))) continue;
    u16 *reaction = (u16 *)(unit + REACTION);
    if (*reaction < 32 && (STAGGERS >> *reaction) & 1) *reaction = SENT_FLYING;
  }
}

void rf_felyne_fling_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, call);
}
