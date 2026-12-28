/*
 * Large monsters hit small ones hard (monsterAi.smallHits): a large
 * monster's attack that lands on a small monster does its full damage, not
 * the quarter the game gives it, and sends the small monster off.
 * src/patches/small-hits.ts says what the game does.
 *
 * Both are done on the hit itself (RF_HOOK_HIT), which the game runs only on
 * the console that runs the monster hit, so online nothing is sent.
 *
 * - Damage: the game quartered the attack's damage just before the hook (it
 *   does that for any monster's attack on a monster but breakable rocks), so
 *   the hook adds three more quarters to the part's damage.
 * - Off it goes: the game's own call to move on (MONSTER_MOVE_CALL), the one
 *   Kelbi make for themselves when they see an aware large monster in their
 *   area: reason 1 at priority 0x90, never over a call of higher priority.
 *   The species whose AI answers it (Kelbi, Anteka, Aptonoth, Apceros, Popo,
 *   Felyne, Melynx, Cephalos, Blango, Conga) run for another area.
 */
#include "rf.h"
#include "rf-util.h"

extern u8 rf_em_chunks[]; /* game_task's per-species table */

#define QUARTERS 3          /* added to the game's quarter: full damage */
#define FLEE_REASON 1       /* Kelbi's reason: a large monster near */
#define FLEE_PRIORITY 0x90  /* and its priority */
#define MONSTER_RETHINK 0x10 /* MONSTER_FLAGS: set by the game's own call */

static int small_monster(const u8 *m) {
  u32 em = m[UNIT_TYPE];
  return m[UNIT_KIND] != 0 && em != RF_EM_ROCKS && !rf_em_is_npc(em) && !rf_em_is_large(rf_em_chunks, em);
}

/* The game's call to move on (EU game_task 0x09AD0F70), made here. */
static void move_on(u8 *m) {
  if (m[MONSTER_MOVE_PRIORITY] > FLEE_PRIORITY) return;
  m[MONSTER_MOVE_PRIORITY] = FLEE_PRIORITY;
  m[MONSTER_MOVE_CALL] = 1;
  m[MONSTER_MOVE_REASON] = FLEE_REASON;
  *(u32 *)(m + MONSTER_FLAGS) |= MONSTER_RETHINK;
}

static void hit(u8 *arg) {
  const struct rf_hit *h = (const struct rf_hit *)arg;
  u8 *m = h->monster, *by = h->hunter;
  if (!m || !by || !rf_in_ram_words(m) || !rf_in_ram_words(by)) return;
  /* A large monster's attack: hunters and Comrades have no kind. */
  if (by[UNIT_KIND] == 0 || !rf_em_is_large(rf_em_chunks, by[UNIT_TYPE])) return;
  if (!small_monster(m)) return;
  if (h->damage > 0 && h->hitbox) {
    s16 *part = (s16 *)(m + RF_HIT_PART_DAMAGE) + (*(const u16 *)(h->hitbox + RF_HITBOX_PART) & 7);
    s32 sum = *part + h->damage * QUARTERS;
    *part = (s16)(sum > 0x7fff ? 0x7fff : sum);
  }
  move_on(m);
}

void rf_small_hits_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_HIT, hit);
}
