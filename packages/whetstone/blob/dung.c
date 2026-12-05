/*
 * Dung Bombs drive monsters off (monsterAi.dung): a large monster caught in a
 * Dung Bomb's cloud leaves the area, whether or not it has noticed anyone.
 * src/patches/dung.ts says what the game does.
 *
 * It goes ahead of the same call in each monster's update as scent.c: the one
 * that turns the hunters it sees (+0x513) into the ones it's after (+0x503),
 * just before its AI runs. When a cloud gets it:
 *
 * - it loses every hunter, and goes on losing them until it has left;
 * - its time in the area (+0x550) runs out;
 * - its AI goes on from state 2, where it decides what to do, so with nobody
 *   to go for and no time left it sets off for another area.
 *
 * It's over once it's in another area, or after REPEL_FRAMES if it can't get
 * out (Plesioth in its lake, say). A hunter who hits it is found again. In
 * arenas, and for monsters that never leave, a cloud does nothing.
 */
#include "rf.h"

/* Found per disc (src/patches/scent.ts). */
extern const u8 rf_game_task[]; /* game_task.ovl's load address */
extern u8 *const rf_monsters[]; /* the global holding the monster manager */
extern const u8 rf_scent_merge[]; /* the call this goes ahead of (m) */

__attribute__((weak)) void rf_scent_init(u32 reason, u8 *save);

/* The large monsters that move between areas, by emID. */
static const u8 movers[] = {1,  6,  8,  11, 14, 15, 17, 20, 21, 22, 26, 27, 28, 31, 33, 37, 38,
                            39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 51, 52, 53, 54, 59, 60,
                            64, 65, 67, 68, 75, 77, 78, 81, 82, 83, 84, 85, 86, 87, 89};
/* Maps with the one area to fight in: Fortress, Castle Schrade, the arenas, the Peak. */
static const u8 arenas[] = {1, 7, 8, 9, 10, 22, 23};

#define KHEZU 15
#define RED_KHEZU 45
#define SAVE_MAP 0x6af10 /* u8: the quest's map */

/* The manager: its monsters, and the clouds smoke and Dung Bombs leave. */
#define MANAGER_SLOTS 0x1220
#define SLOTS 20
#define MANAGER_CLOUDS 0x108
#define CLOUDS 32
/* A cloud: f32 x, y, z, then: */
#define CLOUD_RADIUS 0x10 /* f32 */
#define CLOUD_KIND 0x16   /* u8 */
#define CLOUD_DUNG 2
#define CLOUD_AREA 0x18 /* u16 */

/* A monster; arrays are by hunter. */
#define FLAGS 0x4 /* bit 0: active */
#define EM_ID 0x1e8
#define POSITION 0x200 /* f32 x, y, z */
#define AREA 0x29a
#define HP 0x2e4
#define HITS 0x482 /* s16[4]: changes with each hit */
#define RESUME_FLAGS 0x4c1
#define REACTING 0x30 /* RESUME_FLAGS: a reaction's script is running */
#define AI_ROOT 0x4c8
#define RESUME 0x4cc /* where its AI goes on after this move */
#define STATE 0x500  /* u16: its AI's state */
#define ENGAGED 0x503 /* u8, a bit a hunter */
#define SEEN 0x513    /* u8, a bit a hunter */
#define ENGAGE_TIMER 0x514 /* s16[4] */
#define AREA_TIME 0x550    /* s16: frames left in the area, while aware */
#define AGGRO 0x554        /* s32[4] */
#define SUSPICION 0x688    /* s32[4]: a hunter near it, while unaware */
#define NEAR 0x6d8         /* u8, a bit a hunter */

#define HUNTERS 4
#define EVERYONE ((1u << HUNTERS) - 1)

#define DECIDE 2

#define REPEL_FRAMES 1350 /* 45 seconds */

/* Per manager slot. */
static struct stink {
  const u8 *who; /* the monster this is about */
  u16 left;   /* frames until it gives up leaving */
  u16 area;   /* the one it's leaving */
  u8 found;   /* a bit a hunter: hit it since */
  u8 restart; /* its AI has yet to be sent to decide */
  s16 hits[HUNTERS];
  const u8 *smelled[CLOUDS]; /* by the cloud's place: it has had its turn */
} stinks[SLOTS];

static const u8 *the_save;

static int game_task_loaded(void) {
  const u32 *name = (const u32 *)(rf_game_task + 0x20);
  return name[0] == 0x656d6167 && name[1] == 0x7361745f; /* "game_tas" */
}

static int in_ram(u32 a) { return a >= 0x08800000 && a < 0x0a000000; }

static int listed(const u8 *list, u32 n, u8 value) {
  for (u32 k = 0; k < n; k++)
    if (list[k] == value) return 1;
  return 0;
}

static void clear(struct stink *s) {
  s->who = 0;
  s->left = s->area = 0;
  s->found = s->restart = 0;
  for (u32 k = 0; k < CLOUDS; k++) s->smelled[k] = 0;
}

/* Whether it's in a cloud, seen from above, as the game tests it. */
static int inside(const u8 *m, const u8 *cloud) {
  const float *at = (const float *)(m + POSITION), *c = (const float *)cloud;
  float x = at[0] - c[0], z = at[2] - c[2], r = *(const float *)(cloud + CLOUD_RADIUS);
  return x * x + z * z <= r * r;
}

/* Whether it has just got into a Dung Bomb's cloud; each counts once. */
static int breathe(const u8 *manager, const u8 *m, struct stink *s) {
  int dung = 0;
  for (u32 k = 0; k < CLOUDS; k++) {
    const u8 *cloud = *(u8 *const *)(manager + MANAGER_CLOUDS + k * 4);
    if (cloud == s->smelled[k]) continue;
    s->smelled[k] = 0;
    if (!in_ram((u32)cloud) || !(cloud[CLOUD_KIND] & CLOUD_DUNG)) continue;
    if (*(const u16 *)(cloud + CLOUD_AREA) != *(const u16 *)(m + AREA) || !inside(m, cloud))
      continue;
    s->smelled[k] = cloud;
    dung = 1;
  }
  return dung;
}

static void forget(u8 *m, u32 h) {
  const u8 others = (u8) ~(1u << h);
  m[SEEN] &= others;
  m[ENGAGED] &= others;
  m[NEAR] &= others;
  *(s16 *)(m + ENGAGE_TIMER + h * 2) = 0;
  *(s32 *)(m + AGGRO + h * 4) = 0;
  *(s32 *)(m + SUSPICION + h * 4) = 0;
}

/* Sends its AI to decide after this move. Not over a reaction: that's waited out. */
static int decide(u8 *m) {
  const u32 root = *(const u32 *)(m + AI_ROOT);
  if ((m[RESUME_FLAGS] & REACTING) || !in_ram(root) || !in_ram(*(const u32 *)root)) return 0;
  const u32 script = (*(const u32 *const *)root)[DECIDE];
  if (!in_ram(script)) return 0;
  *(u16 *)(m + STATE) = DECIDE;
  *(u32 *)(m + RESUME) = script;
  m[RESUME_FLAGS] = 0;
  return 1;
}

static void repel(u8 *m) {
  const u8 *manager = *rf_monsters;
  if (!in_ram((u32)manager) || *(const s16 *)(m + HP) <= 0) return;
  struct stink *s = 0;
  for (u32 slot = 0; slot < SLOTS; slot++)
    if (*(u8 *const *)(manager + MANAGER_SLOTS + slot * 4) == m) s = &stinks[slot];
  if (!s) return;
  if (s->who != m) clear(s);
  s->who = m;
  const s16 *hits = (const s16 *)(m + HITS);
  const u16 area = *(const u16 *)(m + AREA);
  if (breathe(manager, m, s)) {
    s->left = REPEL_FRAMES;
    s->area = area;
    s->found = 0;
    s->restart = 1;
    for (u32 h = 0; h < HUNTERS; h++) s->hits[h] = hits[h];
  }
  if (!s->left) return;
  if (area != s->area) {
    s->left = 0;
    return;
  }
  s->left--;
  for (u32 h = 0; h < HUNTERS; h++) {
    if (hits[h] != s->hits[h]) s->found |= (u8)(1u << h);
    if (!(s->found & (1u << h))) forget(m, h);
  }
  *(s16 *)(m + AREA_TIME) = 0;
  if (s->restart && decide(m)) s->restart = 0;
}

static void call(u8 *arg) {
  const struct rf_menu *c = (const struct rf_menu *)arg;
  if (c->game != rf_scent_merge) return;
  u8 *m = (u8 *)c->args[0];
  const u8 em = m[EM_ID];
  /* Khezu hunting by scent (scent.c) has a Dung Bomb of its own. */
  if (rf_scent_init && (em == KHEZU || em == RED_KHEZU)) return;
  if (!listed(movers, sizeof movers, em)) return;
  if (listed(arenas, sizeof arenas, the_save[SAVE_MAP])) return;
  repel(m);
}

/* Each quest frame: a monster that's dead or gone leaves its slot to the next one. */
static void frame(u8 *hud) {
  (void)hud;
  const u8 *manager = *rf_monsters;
  if (!game_task_loaded() || !in_ram((u32)manager)) return;
  for (u32 slot = 0; slot < SLOTS; slot++) {
    const u8 *m = *(const u8 *const *)(manager + MANAGER_SLOTS + slot * 4);
    if (!m || !(m[FLAGS] & 1) || *(const s16 *)(m + HP) <= 0) clear(&stinks[slot]);
  }
}

/* Every frame: the village loads lobby_task where game_task was, so a quest ended. */
static void pad(u8 *p) {
  (void)p;
  if (game_task_loaded()) return;
  for (u32 slot = 0; slot < SLOTS; slot++) clear(&stinks[slot]);
}

void rf_dung_init(u32 reason, u8 *save) {
  (void)reason;
  the_save = save;
  for (u32 slot = 0; slot < SLOTS; slot++) clear(&stinks[slot]);
  rf_on(RF_HOOK_MENU, call);
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_PAD, pad);
}
