/*
 * Shared Urgent Quests (the quests.sharedUrgents option): a Guild Urgent
 * Quest cleared as another hunter's guest counts for you too, once your own
 * board would show it. See src/patches/shared-urgents.ts, which finds the
 * game's call and tables below on each disc.
 *
 * At a clear with other hunters, the game keeps an Urgent Quest's clear only
 * for the hunter who posted it: it asks posted(end) and, for anyone else,
 * branches over set_cleared() alone. The menu hook takes that call
 * (rf_urgent_site) and answers 1 where the game would, and also for a quest
 * the Guild board would show the hunter, by the board's own rule (lobby_task):
 *
 * - The board's level is the Hunter Rank + 1: the save's cached HR index
 *   (the HR routine's 0-8) + 2. Each level shows one Urgent Quest: level 7
 *   (HR 6) shows 2225, then 2226 once 2225 is cleared, then 3009 once both
 *   are.
 * - The level's key quests are cleared: the Guild's key lists, indexed by
 *   that level, each ending in 0.
 *
 * A guest's HR can be past the level (nothing is skipped then), never short
 * of it, so a guest rises one HR step at a time, as on their own board.
 */
#include "rf.h"

/* Found per disc (src/patches/shared-urgents.ts). */
extern const u8 rf_urgent_site[];         /* hook 8's site of the clear's posted() call */
extern const u8 rf_urgent_cleared[];      /* quest_cleared(save, id): 1 when quest `id` is cleared */
extern const u16 *const rf_urgent_keys[]; /* the Guild's key quests, a list per board level 0-10 */

#define SAVE_QUEST 0x6af12 /* u16: the quest being played, whose bit the clear sets */
#define SAVE_HR 0x44bc    /* u8: the HR routine's 0-8, as the board last saw it */
#define MAX_HR 8

/*
 * The Guild's 11 Urgent Quests, in the game's own list's order (the finder
 * checks it, src/patches/shared-urgents.ts URGENT_IDS): the board level that
 * shows each, and up to two quests it shows first at that level (0 for none).
 */
static const u16 urgents[][4] = {
    {1104, 2, 0, 0},    {1201, 3, 0, 0}, {1218, 4, 0, 0},    {2120, 5, 0, 0},
    {2201, 6, 0, 0},    {3009, 7, 2225, 2226}, {3103, 8, 0, 0}, {3228, 9, 0, 0},
    {2225, 7, 0, 0},    {2226, 7, 2225, 0},    {3233, 10, 0, 0},
};
#define URGENTS (sizeof urgents / sizeof urgents[0])

static u8 *save; /* from rf_init, which registers the hook once a save is loaded */

static u32 cleared(u32 id) { return ((u32(*)(u8 *, u32))rf_urgent_cleared)(save, id); }

/*
 * The board's level, as lobby_task reads it: the save's cached HR index + 2,
 * none past HR 9. The clear rewrites the cache only after its bit is set, so
 * here it's still the board the guest saw.
 */
static u32 board_level(void) {
  const u32 hr = save[SAVE_HR];
  return hr <= MAX_HR ? hr + 2 : 0;
}

/* Whether the hunter's own Guild board would show Urgent Quest `id`. */
static int on_board(u32 id) {
  for (u32 k = 0; k < URGENTS; k++) {
    if (urgents[k][0] != id) continue;
    const u32 level = urgents[k][1];
    if (board_level() < level) return 0;
    for (u32 n = 2; n < 4; n++)
      if (urgents[k][n] && !cleared(urgents[k][n])) return 0;
    for (const u16 *key = rf_urgent_keys[level]; *key; key++)
      if (!cleared(*key)) return 0;
    return 1;
  }
  return 0;
}

static void hook(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || m->site != (u32)rf_urgent_site) return;
  m->handled = 1;
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  if (!m->result) m->result = on_board(*(const u16 *)(save + SAVE_QUEST));
}

void rf_shared_urgents_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  rf_on(RF_HOOK_MENU, hook);
}
