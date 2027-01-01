/*
 * Swarms (online.eventQuests): an event quest whose file asks for it has
 * many large monsters out at once, not the two the game's tracks allow.
 * See src/patches/swarm.ts, which finds the game's addresses below on each
 * disc, src/event-quest.ts (`swarm`), which writes the request into the
 * quest, and docs/online-hall.md, "Swarms".
 *
 * The request is a block the quest tool appends to the file: its magic, the
 * quest's ID, how many extras, how many of the quest's own large monsters
 * come out first (its tracks' first ones), a check word, then where each
 * extra stands (x, z). A file of another ID or a bad check has none, so a
 * block left behind in the buffer by an earlier quest never counts.
 *
 * Every game in the quest lets the same extras out the same way, as Snappy
 * Litter!'s pack is (overrun.c): once the quest's own monsters are out, one a
 * frame, by the game's spawn(monsters, record), with copies of track 0's
 * first record, each with an index of its own (+0x2C) and the quest's load
 * list copied with an entry for them, so a kill finds its record. The game
 * keeps monsters in step online by their unit slot (its monster packets
 * carry the slot, and a game applies one to the unit it has there), so every
 * game must put extra k in the same slot: the one after the quest's own
 * monsters and the extras before it. An extra that comes out anywhere else
 * stops the rest. Each takes the first one's difficulty row and health, and
 * adds one to the goal: the file's goal counts only the quest's own, so a
 * game without this code (an older Whetstone) can still clear it.
 *
 * Room. Hunters and monsters share one heap (512 KB on EU), and the spawn
 * doesn't check the room it asks for (a Tigrex takes about 31 KB): out of
 * room, it writes through a null and the game crashes. So an extra comes out
 * only while the heap's largest free block holds what the last one took
 * (a fixed guess for the first) and a reserve for the rest of the quest; the
 * ones that don't fit are given up.
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/swarm.ts). */
extern const u8 rf_swarm_spawn[];        /* spawn(monsters, record): a unit from a large monster record */
extern u8 *const rf_swarm_heap_holder[]; /* the global the unit heap hangs off */
extern const u8 rf_swarm_heap_off[];     /* the heap's offset from it, as an address */
extern u8 rf_swarm_default_buf[];        /* where the loader decrypts with buf 0 */

/* The request (src/event-quest.ts, SWARM_*). */
#define MAGIC 0x31575357 /* "WSW1" */
#define MAX_EXTRAS 18    /* the manager's 20 slots, less the tracks' two */
#define BLOCK_HEAD 12
#define FILE_MAX 0x22b0  /* a FUComplete slot: no event quest is longer */
struct request {
  u32 magic;
  u16 id;
  u8 extras;
  u8 base;
  u32 check;
  u32 place[MAX_EXTRAS][2]; /* f32 x, z */
};

/* The quest object (HUD + 0x1220). */
#define Q_GOAL_LEFT 0x72e /* s16: the goal's count still to go, then as set */
#define Q_GOAL_SET 0x73e
#define ENTRY 16
#define MAX_ENTRIES 31

/* A large monster record (60 bytes). */
#define R_X 0x20
#define R_Z 0x28
#define RECORD 60
/* The extras' indexes, past any a quest file's records have. */
#define FIRST_INDEX 0x40


/* The heap: its first free block at +0x10; a block's free size at +0x14, in 16 bytes, the next at +8. */
#define HEAP_FREE 0x10
#define BLOCK_NEXT 0x8
#define BLOCK_UNITS 0x14
#define MAX_BLOCKS 256
/* What the first extra may take, before one has been measured: a Tigrex takes 31 KB. */
#define FIRST_NEED 0x18000
/* Kept free for the rest of the quest. */
#define RESERVE 0x6000
/* Tries for the quest's own monsters to come out, a frame each, then for a slot. */
#define MAX_WAIT 1800

static const struct request *request(const u8 *file) {
  if (!rf_in_ram_words(file)) return 0;
  const u32 id = *(const u16 *)(file + QFILE_ID);
  for (u32 at = 0x80; at + BLOCK_HEAD <= FILE_MAX; at += 4) {
    const struct request *r = (const struct request *)(file + at);
    if (r->magic != MAGIC) continue;
    const u32 word = *(const u32 *)(file + at + 4);
    if (r->id != id || r->check != ~(MAGIC ^ word) || !r->extras || r->extras > MAX_EXTRAS ||
        !r->base || r->base > 2 || at + BLOCK_HEAD + r->extras * 8 > FILE_MAX)
      return 0;
    return r;
  }
  return 0;
}

enum { OFF, WAITING, SPAWNING, OUT };

static struct {
  u8 phase;
  u8 extras;
  u8 base;
  u8 spawned;
  u16 tries;
  u32 need; /* bytes */
  u8 *q;
  const struct request *r;
} run;
static u8 *save;
static u8 records[MAX_EXTRAS * RECORD + 4] __attribute__((aligned(4)));
static u32 load_list[(MAX_ENTRIES + 2) * ENTRY / 4];

static u32 get16(const u8 *at) { return at[0] | at[1] << 8; }
static void put16(u8 *at, u32 v) {
  at[0] = (u8)v;
  at[1] = (u8)(v >> 8);
}

static u8 *unit(u32 slot) {
  u8 *m = *rf_monsters;
  return m && slot < MANAGER_SLOTS ? *(u8 **)(m + MANAGER_MONSTERS + slot * 4) : 0;
}

/* The heap's free blocks: the largest, and all of them, in bytes. */
static u32 heap_free(u32 *total) {
  *total = 0;
  const u8 *holder = *rf_swarm_heap_holder;
  if (!rf_in_ram_words(holder)) return 0;
  const u8 *heap = holder + (u32)rf_swarm_heap_off;
  const u8 *b = *(const u8 *const *)(heap + HEAP_FREE);
  u32 largest = 0;
  for (u32 n = 0; n < MAX_BLOCKS && rf_in_ram_words(b); n++) {
    const u32 bytes = *(const u32 *)(b + BLOCK_UNITS) << 4;
    *total += bytes;
    if (bytes > largest) largest = bytes;
    b = *(const u8 *const *)(b + BLOCK_NEXT);
  }
  return largest;
}

static void on_load(u8 *arg) {
  struct rf_load *l = (struct rf_load *)arg;
  if (l->phase != RF_LOAD_AFTER) {
    if (l->quest[RF_QUEST_LOADER_STEP] == 0) run.phase = OFF;
    return;
  }
  if ((l->result & 0xff) != 1 || run.phase != OFF) return;
  const struct request *r = request(l->buf ? l->buf : rf_swarm_default_buf);
  if (!r) return;
  run.r = r;
  run.extras = r->extras;
  run.base = r->base;
  run.spawned = 0;
  run.tries = 0;
  run.need = FIRST_NEED;
  run.q = l->quest;
  run.phase = WAITING;
}

/* The extras' records, from track 0's first: each where the request puts it. */
static void make_records(const u8 *first, const struct request *r) {
  for (u32 k = 0; k < run.extras; k++) {
    u8 *rec = records + k * RECORD;
    for (u32 b = 0; b < RECORD; b++) rec[b] = first[b];
    put16(rec + SPAWN_INDEX, FIRST_INDEX + k);
    put16(rec + SPAWN_STATE, 2);
    put16(rec + SPAWN_HP, 0xffff);
    rec[SPAWN_SLOT] = 0xff;
    *(u32 *)(rec + R_X) = r->place[k][0];
    *(u32 *)(rec + R_Z) = r->place[k][1];
  }
  *(u32 *)(records + run.extras * RECORD) = 0xffff;
}

/* The quest's load list with an entry for the extras' records (as overrun.c's). */
static void keep_list(u8 *q) {
  u32 *now = *(u32 **)(q + QUEST_LOAD_LIST);
  if (now == load_list || !now) return;
  u8 *file = *(u8 **)(q + QUEST_FILE);
  u32 n = 0;
  while (n <= MAX_ENTRIES && now[n * 4 + 2]) n++;
  if (n == 0 || n > MAX_ENTRIES) return;
  for (u32 k = 0; k < n * 4; k++) load_list[k] = now[k];
  load_list[n * 4] = 1;
  load_list[n * 4 + 1] = 0;
  load_list[n * 4 + 2] = load_list[2];
  load_list[n * 4 + 3] = (u32)records - (u32)file;
  for (u32 w = 0; w < 4; w++) load_list[(n + 1) * 4 + w] = 0;
  *(u32 **)(q + QUEST_LOAD_LIST) = load_list;
}

/* An extra as tough as the first (the game gives a unit past the tracks' slots the quest's default row). */
static void match_first(u8 *extra, u8 *rec, const u8 *first) {
  const u8 *one = unit(first[SPAWN_SLOT]);
  if (!one) return;
  extra[MONSTER_ROW] = one[MONSTER_ROW];
  const u32 max = get16(one + UNIT_HP_MAX);
  put16(extra + UNIT_HP_MAX, max);
  put16(extra + UNIT_HP, max);
  put16(rec + SPAWN_HP, max);
}

/* One more for the goal: an extra is out. */
static void count(u8 *q) {
  put16(q + Q_GOAL_LEFT, get16(q + Q_GOAL_LEFT) + 1);
  put16(q + Q_GOAL_SET, get16(q + Q_GOAL_SET) + 1);
}

static void stop(void) { run.phase = OUT; }

/* Whether the quest's own monsters are out, in slots 0 to base - 1, and nothing else is. */
static int ready(void) {
  for (u32 s = 0; s < MANAGER_SLOTS; s++) {
    if ((unit(s) != 0) != (s < run.base)) return 0;
  }
  return 1;
}

static void quest_frame(u8 *hud) {
  if (run.phase == OFF) return;
  u8 *q = hud + HUD_QUEST;
  if (q != run.q || q[QUEST_STATE] != 0) return;
  if (run.phase == OUT) {
    keep_list(q);
    return;
  }
  const u8 *first = *(u8 **)(q + QUEST_TRACK);
  if (!first) return;
  if (!rf_played(save)) return; /* paused or under photo mode: nothing comes out in a frozen field */
  if (++run.tries > MAX_WAIT) {
    stop();
    return;
  }
  if (run.phase == WAITING) {
    if (!ready()) return;
    make_records(first, run.r);
    run.phase = SPAWNING;
  }
  keep_list(q);
  if (run.spawned >= run.extras) {
    stop();
    return;
  }
  const u32 slot = run.base + run.spawned;
  if (unit(slot)) {
    stop();
    return;
  }
  u32 before;
  if (heap_free(&before) < run.need + RESERVE) {
    stop();
    return;
  }
  u8 *rec = records + run.spawned * RECORD;
  u8 *extra = ((u8 * (*)(u8 *, u8 *)) rf_swarm_spawn)(*rf_monsters, rec);
  if (!extra) return; /* no slot free yet: tried again next frame */
  match_first(extra, rec, first);
  count(q);
  run.spawned++;
  u32 after;
  heap_free(&after);
  if (before > after) run.need = before - after;
  /* Anywhere else, the games would no longer agree which unit is which. */
  if (unit(slot) != extra) stop();
}

u32 rf_swarm_free(void) {
  u32 total;
  return heap_free(&total);
}

u32 rf_swarm_on(void) { return run.phase != OFF; }
/* How many the quest asks for beside its own, the same in every game: fewer come out where the heap is short. */
u32 rf_swarm_extras(void) { return run.phase != OFF ? run.extras : 0; }

void rf_swarm_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  run.phase = OFF;
  rf_on(RF_HOOK_QUEST_LOAD, on_load);
  rf_on(RF_HOOK_QUEST_FRAME, quest_frame);
}
