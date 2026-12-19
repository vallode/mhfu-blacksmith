/*
 * The hunter's rebuild in an online Gathering Hall (with online play): a
 * change to the local hunter's look there (Change Equipment at the hall's box,
 * Hide helmet, the Wardrobe) no longer breaks another hunter's model. See
 * src/patches/hall-rebuild.ts, which finds the game's addresses below on each
 * disc, and docs/village.md ("Hall equipment").
 *
 * The town's hunter files sit in the resource manager's slots, eight a group
 * (legs, face, head, chest, arms, waist, weapon, its motions), a group a unit:
 * the lobby gives units 0 to 3 a group each, 0 the local hunter's, n the
 * hunter in unit n's, and hall-rebuild.ts gives it buffers for group 4 too,
 * which no hunter in the hall has. The town's rebuild queue (lobby_task) was written for
 * the house, where the hunter is alone: its rebuild (request 3) loads the new
 * files into group 1, swaps groups 0 and 1, and frees group 1; its preloads
 * (requests 4 and 5, Change Equipment's cursor) load into group 1 too. In an
 * online hall group 1 is the second hunter's, whose model then draws from
 * the local hunter's old files and freed slots: PPSSPP's display list never
 * finished (the game froze), or a draw jumped to 0 (Bad Execution Address).
 *
 * So the queue's frame (its calls of hook 8, the town's and the hall's, known
 * by their target, which other features' callbacks share) runs
 * those requests with group 1's slots exchanged for those of a group whose
 * unit is empty (the last with buffers: group 4), and exchanged back after: the rebuild loads into the spare
 * group's buffers and frees it, and the hunter in unit 1 keeps theirs. The
 * slots are indexes into the manager's tables (rf_rebuild_res), so the
 * exchange is of their entries; the models point at the buffers, which stay
 * where they are. Only the queue's first request runs, so nobody spawns into
 * or leaves a group while a request of ours is under way: each of its frames
 * finds the same spare group, and a file still loading between frames is in
 * that group's own entries. With every group taken (more than four hunters,
 * only in a test build) the call is the game's.
 */
#include "rf.h"

/* Found per disc (src/patches/hall-rebuild.ts). */
extern const u8 rf_rebuild_frame[];      /* frame(queue): the queue's frame, which runs its first request */
extern u8 *const rf_rebuild_res[];       /* the resource manager's global */
extern u8 *const rf_rebuild_units[];     /* the unit manager's global */

/* The resource manager's tables, from +RES_TABLES, by slot (group * 8 + part). */
#define RES_TABLES 0x80000
#define RES_CONFIG 0xa8  /* 8 bytes: the pool, then the buffer's size */
#define RES_BUFFER 0x258 /* the buffer */
#define RES_SIZE 0x318   /* the file's size */
#define RES_STATE 0x3d8  /* a byte: 0 empty, 1 and 2 loading, 3 loaded */
#define RES_FILE 0x408   /* u16: the file loaded */
#define GROUP_SLOTS 8
#define GROUPS 6
#define SCRATCH 1 /* the group the rebuild loads into */

/* The unit manager: a word a unit after its pointers, which freeing group 1 clears. */
#define UNITS_FREED 0x24

/* The queue's requests that load into group 1. */
#define REBUILD 3
#define PRELOAD 4
#define PRELOAD_WEAPON 5

static u8 *unit(u32 n) {
  u8 *units = *rf_rebuild_units;
  return units ? ((u8 **)(units + UNITS_SLOTS))[n] : 0;
}

static int loads_group1(const u8 *request) {
  const u32 type = *(const u32 *)(request + LOBBY_QUEUE_TYPE);
  return type == REBUILD || type == PRELOAD || type == PRELOAD_WEAPON;
}

/* The last group whose unit is empty and whose slots have buffers, or 0. */
static u32 spare(void) {
  u8 *tables = *rf_rebuild_res;
  if (!tables) return 0;
  tables += RES_TABLES;
  for (u32 g = GROUPS - 1; g > SCRATCH; g--) {
    if (unit(g)) continue;
    u32 k = 0;
    while (k < GROUP_SLOTS && ((u32 *)(tables + RES_BUFFER))[g * GROUP_SLOTS + k]) k++;
    if (k == GROUP_SLOTS) return g;
  }
  return 0;
}

static void swap_bytes(u8 *a, u8 *b, u32 n) {
  for (u32 k = 0; k < n; k++) {
    const u8 t = a[k];
    a[k] = b[k];
    b[k] = t;
  }
}

/* Group 1's slot entries for group g's. */
static void exchange(u32 g) {
  u8 *t = *rf_rebuild_res + RES_TABLES;
  const u32 a = SCRATCH * GROUP_SLOTS, b = g * GROUP_SLOTS;
  swap_bytes(t + RES_CONFIG + a * 8, t + RES_CONFIG + b * 8, GROUP_SLOTS * 8);
  swap_bytes(t + RES_BUFFER + a * 4, t + RES_BUFFER + b * 4, GROUP_SLOTS * 4);
  swap_bytes(t + RES_SIZE + a * 4, t + RES_SIZE + b * 4, GROUP_SLOTS * 4);
  swap_bytes(t + RES_STATE + a, t + RES_STATE + b, GROUP_SLOTS);
  swap_bytes(t + RES_FILE + a * 2, t + RES_FILE + b * 2, GROUP_SLOTS * 2);
}

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || m->game != rf_rebuild_frame) return;
  u8 *queue = (u8 *)m->args[0];
  if (!queue || !loads_group1(queue) || !unit(SCRATCH)) return; /* the game's call */
  const u32 g = spare();
  if (!g) return;
  u32 *freed = (u32 *)(*rf_rebuild_units + UNITS_FREED) + SCRATCH;
  const u32 keep = *freed;
  exchange(g);
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  exchange(g);
  *freed = keep;
  m->handled = 1;
}

void rf_hall_rebuild_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, menu);
}
