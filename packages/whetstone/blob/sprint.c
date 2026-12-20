/*
 * Sprint (hunter.sprint): out of a fight, the hunter covers ground faster,
 * so nobody needs the emulator's fast-forward to run to the monster.
 *
 * In a quest, a hunter running with the weapon away (group 0, action 1, the
 * run's motion 3) who no living large monster in their area is engaged with
 * plays the hunter bank's motion 38 instead: a sprint the game never uses,
 * leaning in with the arms pumping, at 1.15 times its speed. A quest run's
 * ground speed comes from the motion and its rate, so that's about 1.5 times
 * the run's, with the feet keeping up. The moment a large monster in the area
 * engages them it goes back to the run, from its loop; any other action (a
 * hit, drawing the weapon, a roll) replaces the motion and the speed itself.
 * Every hunter in the quest is checked, each by its own engagement bit, since
 * every console runs the other hunters' actions itself (docs/flutes.md).
 *
 * Town is left as it is (docs/hunter.md, "Sprint", says why).
 */
#include "captured.h"
#include "rf-util.h"

extern u8 *const rf_sprint_units[]; /* the global holding the unit manager */
extern u8 rf_em_chunks[];           /* game_task's per-species table */

/* The actions: group 0's 1, the run, and 36, the run straight after putting the weapon away. */
#define SPRINT_ACTION 1
#define SPRINT_ACTION_SHEATHED 36
/* Quest motions: the run (its loop from frame 30) and the sprint. */
#define QUEST_RUN 3
#define QUEST_RUN_LOOP 30
#define QUEST_SPRINT 38
#define SPRINT_BLEND_FRAMES 8

/* 1.15f and 1.0f, as IEEE-754 words (the blob is soft-float). */
#define SPRINT_FAST 0x3f933333u
#define SPRINT_NORMAL 0x3f800000u

/* A hunter in a quest: the run becomes the sprint while calm, and back. */
static void sprint_quest(u8 *h) {
  if (h[UNIT_KIND] != 0 || h[UNIT_TYPE] == TYPE_COMRADE) return;
  if (h[UNIT_ACTION_GROUP] != 0) return;
  if (h[UNIT_ACTION] != SPRINT_ACTION && h[UNIT_ACTION] != SPRINT_ACTION_SHEATHED) return;
  const u16 motion = *(const u16 *)(h + UNIT_MOTION);
  if (motion != QUEST_RUN && motion != QUEST_SPRINT) return;
  u32 *speed = (u32 *)(h + HUNTER_MOTION_SPEED);
  if (rf_hunter_in_fight(*rf_monsters, rf_em_chunks, h)) {
    if (motion != QUEST_SPRINT) return;
    rf_set_motion(h, QUEST_RUN, QUEST_RUN_LOOP, SPRINT_BLEND_FRAMES);
    *speed = SPRINT_NORMAL;
    return;
  }
  if (motion == QUEST_RUN) rf_set_motion(h, QUEST_SPRINT, 0, SPRINT_BLEND_FRAMES);
  *speed = SPRINT_FAST;
}

/* The unit in slot `n`, or 0. */
static u8 *sprint_unit(const u8 *units, u32 n) {
  u8 *h = ((u8 *const *)(units + UNITS_SLOTS))[n];
  return rf_in_ram_words(h) ? h : 0;
}

/* Once a frame, before the task runs: every hunter, in a quest only. */
static void sprint_pad(u8 *pad) {
  (void)pad;
  const u8 *units = *rf_sprint_units;
  if (!rf_in_ram_words(units) || !rf_game_task_loaded()) return;
  for (u32 n = 0; n < MAX_HUNTERS; n++) {
    u8 *h = sprint_unit(units, n);
    if (h) sprint_quest(h);
  }
}

void rf_sprint_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_PAD, sprint_pad);
}
