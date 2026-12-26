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
 * hunter in unit n's. The town's rebuild queue (lobby_task) was written for
 * the house, where the hunter is alone: its rebuild (request 3) loads the new
 * files into group 1, swaps groups 0 and 1, and frees group 1; its preloads
 * (requests 4 and 5, Change Equipment's cursor) load into group 1 too. In an
 * online hall group 1 is the second hunter's, whose model then draws from
 * the local hunter's old files and freed slots: PPSSPP's display list never
 * finished (the game froze), or a draw jumped to 0 (Bad Execution Address).
 *
 * So the queue's frame (its calls of hook 8, the town's and the hall's, known
 * by their target, which other features' callbacks share) runs those
 * requests with group 1's slots exchanged for those of a spare group, and
 * exchanged back after: the rebuild loads into the spare group's buffers and
 * frees it, and the hunter in unit 1 keeps theirs. The slots are indexes into
 * the manager's tables (rf_rebuild_res), so the exchange is of their entries;
 * the models point at the buffers, which stay where they are. Only the
 * queue's first request runs, so nobody spawns into or leaves a group while a
 * request of ours is under way: each of its frames finds the same spare group,
 * and a file still loading between frames is in that group's own entries.
 *
 * The spare group is the last empty one with buffers: 3, then 2 (or 5 and 4,
 * in a build that gives them buffers). With every hunter's taken (a full hall
 * of four), group 4 is given buffers for the request: a block of the game's
 * memory (rf_rebuild_heap, the load arena the pool comes from) under a tag of
 * its own, freed on the queue's first frame with no request of ours and
 * nothing loading into it. Growing the pool by a group, as this did first,
 * took that memory for good, from every town and quest, and a town model that
 * then found no room was built from a null file (a crash entering the
 * Gathering Hall). When there's no room either, the call is the game's.
 */
#include "rf.h"

/* Found per disc (src/patches/hall-rebuild.ts). */
extern const u8 rf_rebuild_frame[];      /* frame(queue): the queue's frame, which runs its first request */
extern u8 *const rf_rebuild_res[];       /* the resource manager's global */
extern u8 *const rf_rebuild_units[];     /* the unit manager's global */
extern const u8 rf_rebuild_alloc[];      /* alloc(heap, tag, size): a block of the heap, or 0 */
extern const u8 rf_rebuild_free[];       /* free(heap, tag): frees the heap's blocks with the tag */
extern const u8 rf_rebuild_find[];       /* find(heap, tag): the heap's first block with the tag, or 0 */
extern u8 *const rf_rebuild_heap[];      /* the heap the pool comes from */

/* The resource manager's tables, from +RES_TABLES, by slot (group * 8 + part). */
#define RES_TABLES 0x80000
#define RES_CONFIG 0xa8  /* 8 bytes: the pool, then the buffer's size */
#define RES_BUFFER 0x258 /* the buffer */
#define RES_SIZE 0x318   /* the file's size */
#define RES_STATE 0x3d8  /* a byte: 0 empty, 1 and 2 loading, 3 loaded */
#define RES_FILE 0x408   /* u16: the file loaded */
#define GROUP_SLOTS 8
#define GROUPS 6  /* the groups the tables have, a unit's each */
#define SCRATCH 1 /* the group the rebuild loads into */
#define SPARE 4   /* the group given a block when every hunter's is taken */
#define POOL 1    /* a slot config's pool: the resource pool */
#define LOADING_FIRST 1
#define LOADING_LAST 2
#define LOADED 3
#define NO_FILE 0xffff

/* The block's tag in the heap: the game's own are below 0x20. */
#define BLOCK_TAG 0x7266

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

static u32 *buffers(u8 *tables, u32 g) {
  return (u32 *)(tables + RES_BUFFER) + g * GROUP_SLOTS;
}

static int buffered(u8 *tables, u32 g) {
  const u32 *b = buffers(tables, g);
  for (u32 k = 0; k < GROUP_SLOTS; k++)
    if (!b[k]) return 0;
  return 1;
}

static u32 slot_size(const u8 *tables, u32 s) {
  return *(const u32 *)(tables + RES_CONFIG + s * 8 + 4);
}

/* Group SPARE's block of the heap while it has one, and its size. */
static u8 *block;
static u32 block_bytes;

/* The size of group 0's slots, which group SPARE's are cut as; 0 if one isn't in the pool. */
static u32 group_bytes(const u8 *tables) {
  u32 bytes = 0;
  for (u32 k = 0; k < GROUP_SLOTS; k++) {
    if (tables[RES_CONFIG + k * 8] != POOL) return 0;
    bytes += slot_size(tables, k);
  }
  return bytes;
}

/* Whether group SPARE's slots are the block's, cut in order. */
static int cut(u8 *tables) {
  const u32 *b = buffers(tables, SPARE);
  u32 at = (u32)block;
  for (u32 k = 0; k < GROUP_SLOTS; k++) {
    if (b[k] != at) return 0;
    at += slot_size(tables, SPARE * GROUP_SLOTS + k);
  }
  return 1;
}

/* Group SPARE's slot k: `size` bytes of the pool at `at`, or none, with nothing loaded. */
static void set_slot(u8 *tables, u32 k, u8 pool, u32 size, u32 at) {
  const u32 s = SPARE * GROUP_SLOTS + k;
  u8 *config = tables + RES_CONFIG + s * 8;
  config[0] = pool;
  *(u32 *)(config + 4) = size;
  buffers(tables, SPARE)[k] = at;
  ((u32 *)(tables + RES_SIZE))[s] = 0;
  tables[RES_STATE + s] = 0;
  ((u16 *)(tables + RES_FILE))[s] = NO_FILE;
}

/* Group SPARE's slots with no buffers again, as the lobby leaves them, if they are the block's. */
static void uncut(u8 *tables) {
  if (!cut(tables)) return;
  for (u32 k = 0; k < GROUP_SLOTS; k++) set_slot(tables, k, 0, 0, 0);
}

/* Forgets a block the heap no longer holds (the heap set up again). */
static void check(u8 *tables, u8 *heap) {
  if (!block) return;
  if (heap && (u8 *)rf_call8(rf_rebuild_find, (u32)heap, BLOCK_TAG, 0, 0, 0, 0, 0, 0) == block)
    return;
  uncut(tables);
  block = 0;
}

/* Group SPARE with the block's buffers, from a new block if there is none; 0 when there's no room. */
static int give_spare(u8 *tables, u8 *heap) {
  const u32 bytes = group_bytes(tables);
  if (!bytes) return 0;
  if (!block) {
    block = (u8 *)rf_call8(rf_rebuild_alloc, (u32)heap, BLOCK_TAG, bytes, 0, 0, 0, 0, 0);
    block_bytes = bytes;
    if (!block) return 0;
  }
  if (cut(tables)) return 1;
  /* Cut (again, when the town's slot setup has cleared the group), as group 0's slots are. */
  if (bytes > block_bytes) return 0;
  u32 at = (u32)block;
  for (u32 k = 0; k < GROUP_SLOTS; k++) {
    const u32 size = slot_size(tables, k);
    set_slot(tables, k, POOL, size, at);
    at += size;
  }
  return 1;
}

/* A group whose unit is empty and whose slots have buffers, or 0. */
static u32 spare(void) {
  u8 *tables = *rf_rebuild_res;
  if (!tables) return 0;
  tables += RES_TABLES;
  u8 *heap = *rf_rebuild_heap;
  check(tables, heap);
  for (u32 g = GROUPS - 1; g > SCRATCH; g--)
    if (!unit(g) && buffered(tables, g)) return g;
  return heap && !unit(SPARE) && give_spare(tables, heap) ? SPARE : 0;
}

/*
 * Frees the block unless a file is loading into it. Between requests its
 * slots are only a cache (a preload's files, which the rebuild would find
 * there): the rebuild loads them again into the next block.
 */
static void release(void) {
  if (!block) return;
  u8 *tables = *rf_rebuild_res;
  if (!tables) return;
  tables += RES_TABLES;
  u8 *heap = *rf_rebuild_heap;
  check(tables, heap);
  if (!block) return;
  if (cut(tables)) {
    for (u32 k = 0; k < GROUP_SLOTS; k++) {
      const u8 state = tables[RES_STATE + SPARE * GROUP_SLOTS + k];
      if (state >= LOADING_FIRST && state <= LOADING_LAST) return;
    }
    uncut(tables);
  }
  rf_call8(rf_rebuild_free, (u32)heap, BLOCK_TAG, 0, 0, 0, 0, 0, 0);
  block = 0;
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

/*
 * Around code of the game's that frees group 1 while it's a hunter's (the
 * hall's smithy, putting its viewer away): the slots it freed are given back,
 * as the hunter's model draws from their buffers. The caller says when: a
 * hunter on their way has files there before unit 1 is made. A slot still
 * loading is given back as it was, since only the queue's frame moves it on.
 */
static struct {
  u32 config[GROUP_SLOTS * 2], buffer[GROUP_SLOTS], size[GROUP_SLOTS], freed;
  u16 file[GROUP_SLOTS];
  u8 state[GROUP_SLOTS], held;
} kept;

void rf_hall_rebuild_keep(void) {
  const u8 *t = *rf_rebuild_res;
  kept.held = t && *rf_rebuild_units;
  if (!kept.held) return;
  t += RES_TABLES;
  for (u32 k = 0; k < GROUP_SLOTS; k++) {
    const u32 s = SCRATCH * GROUP_SLOTS + k;
    kept.config[k * 2] = ((const u32 *)(t + RES_CONFIG))[s * 2];
    kept.config[k * 2 + 1] = slot_size(t, s);
    kept.buffer[k] = ((const u32 *)(t + RES_BUFFER))[s];
    kept.size[k] = ((const u32 *)(t + RES_SIZE))[s];
    kept.state[k] = t[RES_STATE + s];
    kept.file[k] = ((const u16 *)(t + RES_FILE))[s];
  }
  kept.freed = ((const u32 *)(*rf_rebuild_units + UNITS_FREED))[SCRATCH];
}

void rf_hall_rebuild_give_back(void) {
  if (!kept.held) return;
  kept.held = 0;
  u8 *t = *rf_rebuild_res + RES_TABLES;
  for (u32 k = 0; k < GROUP_SLOTS; k++) {
    const u32 s = SCRATCH * GROUP_SLOTS + k;
    if (!kept.state[k] || t[RES_STATE + s]) continue; /* it was empty, or it's still loaded */
    ((u32 *)(t + RES_CONFIG))[s * 2] = kept.config[k * 2];
    ((u32 *)(t + RES_CONFIG))[s * 2 + 1] = kept.config[k * 2 + 1];
    ((u32 *)(t + RES_BUFFER))[s] = kept.buffer[k];
    ((u32 *)(t + RES_SIZE))[s] = kept.size[k];
    t[RES_STATE + s] = kept.state[k];
    ((u16 *)(t + RES_FILE))[s] = kept.file[k];
  }
  ((u32 *)(*rf_rebuild_units + UNITS_FREED))[SCRATCH] = kept.freed;
}

/*
 * As a hunter's spawn into unit 1 begins: what a preview left in group 1 goes.
 * The game's load takes a slot that's loaded as done, whichever file it has,
 * so the hunter would be drawn with the previewed piece (a Great Sword held as
 * Dual Blades: a crash). With a unit there already, the game frees it itself.
 */
static void clear_for_spawn(const u8 *queue) {
  if (*(const u32 *)(queue + LOBBY_QUEUE_TYPE) != LOBBY_SPAWN ||
      *(const u32 *)(queue + LOBBY_QUEUE_PLAYER) != SCRATCH ||
      *(const u32 *)(queue + LOBBY_QUEUE_STATE) || unit(SCRATCH))
    return;
  u8 *t = *rf_rebuild_res;
  if (!t) return;
  t += RES_TABLES;
  for (u32 s = SCRATCH * GROUP_SLOTS; s < (SCRATCH + 1) * GROUP_SLOTS; s++) {
    if (t[RES_STATE + s] != LOADED) continue;
    t[RES_STATE + s] = 0;
    ((u16 *)(t + RES_FILE))[s] = NO_FILE;
  }
}

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || m->game != rf_rebuild_frame) return;
  u8 *queue = (u8 *)m->args[0];
  if (!queue || !loads_group1(queue)) {
    release();
    if (queue) clear_for_spawn(queue);
    return; /* the game's call */
  }
  if (!unit(SCRATCH)) return;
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

/* Taking or leaving on a quest: the block goes, if the town's frames haven't freed it. */
static void quest_load(u8 *arg) {
  (void)arg;
  release();
}

void rf_hall_rebuild_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, menu);
  rf_on(RF_HOOK_QUEST_LOAD, quest_load);
}
