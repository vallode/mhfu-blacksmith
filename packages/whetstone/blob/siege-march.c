/*
 * Siege monsters march faster (monsterAi.siegeMarch): Lao-Shan Lung, Ashen
 * Lao-Shan Lung and Shen Gaoren walk through the Fortress twice as fast while
 * no hunter is in their area. src/patches/siege-march.ts says what the game
 * does.
 *
 * Their walk is their animation's, so this is the game's own bonus to that
 * (MONSTER_SPEED_BONUS), put back the frame a hunter is in the area: a fight
 * is as the game has it. Never in the last area, where the Fortress itself
 * would fall sooner. Online each game does the same with what it sees of the
 * party, and the one that runs the monster decides.
 *
 * On the quest frame, which runs with the HUD hidden too.
 */
/* @fpu: its animations' frames and speeds are floats */
#include "monsters.h"
#include "monster-pace.h"
#include "rf-util.h"

/* Found per disc (src/patches/monster-hp.ts). */
extern u8 *const rf_party_players[]; /* the players, as unit(players, place) takes them */
extern const u8 rf_party_unit[];     /* unit(players, place): a place's unit, or 0 */

#define MARCH_SPEED 100 /* percent: twice as fast */

/* The Fortress's areas before the last (12), in the order they're walked. */
static const u16 MARCH[] = {14, 30, 28, 11};

/* Per manager slot: the monster this sped up, and the bonus it had. */
static struct {
  u8 *monster;
  u8 bonus;
} sped[MANAGER_SLOTS];

static int marches(const u8 *m) {
  if (!(m[UNIT_FLAGS] & 1) || !rf_monster_is_siege(m) || *(const s16 *)(m + UNIT_HP) <= 0) return 0;
  const u16 area = *(const u16 *)(m + UNIT_AREA);
  for (u32 k = 0; k < sizeof MARCH / sizeof *MARCH; k++)
    if (MARCH[k] == area) return 1;
  return 0;
}

/* Whether the party is known, and none of it is in `m`'s area. */
static int alone(const u8 *m) {
  u8 *players = *rf_party_players;
  if (!rf_in_ram_words(players)) return 0;
  int seen = 0;
  for (u32 k = 0; k < MAX_HUNTERS; k++) {
    const u8 *h = (const u8 *)rf_call8(rf_party_unit, (u32)players, k, 0, 0, 0, 0, 0, 0);
    if (!rf_in_ram_words(h) || !(h[UNIT_FLAGS] & 1)) continue;
    if (*(const u16 *)(h + UNIT_AREA) == *(const u16 *)(m + UNIT_AREA)) return 0;
    seen = 1;
  }
  return seen;
}

static void frame(u8 *hud) {
  (void)hud;
  u8 *manager = *rf_monsters;
  if (!rf_game_task_loaded() || !rf_in_ram_words(manager)) return;
  for (u32 slot = 0; slot < MANAGER_SLOTS; slot++) {
    u8 *m = *(u8 **)(manager + MANAGER_MONSTERS + slot * 4);
    if (!rf_in_ram_words(m)) m = 0;
    if (sped[slot].monster != m) sped[slot].monster = 0;
    if (!m) continue;
    const u8 bonus = m[MONSTER_SPEED_BONUS];
    if (marches(m) && alone(m)) {
      /* Moves set and clear it: what the game last had is what goes back. */
      if (!sped[slot].monster || bonus != MARCH_SPEED) sped[slot].bonus = bonus;
      sped[slot].monster = m;
      /* A motion's first step is the game's own: monster-pace.h. */
      monster_pace(m, monster_between_motions(m) || bonus > MARCH_SPEED ? sped[slot].bonus : MARCH_SPEED);
    } else if (sped[slot].monster) {
      if (bonus == MARCH_SPEED) monster_pace(m, sped[slot].bonus);
      sped[slot].monster = 0;
    }
  }
}

/* The village has lobby_task where game_task was: the quest is over, and the next one's monsters are others. */
static void pad(u8 *p) {
  (void)p;
  if (rf_game_task_loaded()) return;
  for (u32 slot = 0; slot < MANAGER_SLOTS; slot++) sped[slot].monster = 0;
}

void rf_siege_march_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  for (u32 slot = 0; slot < MANAGER_SLOTS; slot++) sped[slot].monster = 0;
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_PAD, pad);
}
