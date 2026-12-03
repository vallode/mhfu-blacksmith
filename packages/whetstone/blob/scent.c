/*
 * Khezu hunts by scent (monsterAi.scent): Khezu and Red Khezu notice a
 * hunter from any side, smoke or not, and a Dung Bomb's cloud takes their
 * nose away for a while. src/patches/scent.ts says what the game does and
 * finds the addresses.
 *
 * Each frame a monster's update works out which hunters it senses, then makes
 * one call that turns the ones it sees (+0x513) into the ones it's after
 * (+0x503), and only then runs its AI. This goes ahead of that call:
 *
 * - Scent: a hunter in its area and in its sight's range is seen, whichever
 *   way it faces and whatever is between them. Not while it lies down, when
 *   the game narrows its senses, or in a reaction that has the game turn
 *   them off.
 * - Dung: the first time it's in a Dung Bomb's cloud, it loses every hunter
 *   for LOST_FRAMES, half as long each time after (at least LOST_LEAST). In a
 *   fight that counts from when its move is done and the search starts. One
 *   who hits it is found again.
 * - The search: with nobody to go for, its AI looks about three times, then
 *   flies off to another area. While its nose is gone, the AI is put back to
 *   the start of that search after each move, so it stays.
 */
#include "rf.h"

/* Found per disc (src/patches/scent.ts). */
extern const u8 rf_game_task[]; /* game_task.ovl's load address */
extern u8 *const rf_monsters[]; /* the global holding the monster manager */
extern const u8 rf_em_chunks[]; /* game_task's per-species table */
extern const u8 rf_scent_merge[];    /* the call this goes ahead of (m) */
extern u8 *const rf_scent_hunters[]; /* the global holding the hunters' list */
extern const u8 rf_scent_hunter[];   /* the game's (list, index) -> hunter or 0 */

#define KHEZU 15
#define RED_KHEZU 45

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
#define POSTURE 0x280  /* u8: 0 on the ground */
#define ACTION_GROUP 0x298
#define ACTION 0x299
#define AREA 0x29a
#define HP 0x2e4
#define HITS 0x482 /* s16[4]: changes with each hit */
#define SENSELESS 0x4b6 /* u8: its sight is off, in some reactions */
#define AWARE 0x4b9
#define RESUME_FLAGS 0x4c1
#define OTHER_RESUME 0x31 /* RESUME_FLAGS: the AI goes on from elsewhere than RESUME */
#define AI_ROOT 0x4c8
#define RESUME 0x4cc /* where its AI goes on after this move */
#define STATE 0x500  /* u16: its AI's state */
#define ENGAGED 0x503 /* u8, a bit a hunter */
#define SEEN 0x513    /* u8, a bit a hunter */
#define ENGAGE_TIMER 0x514 /* s16[4] */
#define AGGRO 0x554        /* s32[4] */
#define SENSES 0x644       /* its sight: the species' normal one, or the one for lying down */
#define DISTANCE 0x668     /* f32[4]: along the ground */
#define SUSPICION 0x688    /* s32[4]: a hunter near it, while unaware */
#define NEAR 0x6d8         /* u8, a bit a hunter */

#define CHUNK_BYTES 0x1d0
#define CHUNK_SENSES 0x60 /* f32 range first */

/* A hunter. */
#define HUNTERS 4
#define GROUP_DOWN 3 /* ACTION_GROUP: fainted */
#define HUNTER_FLAGS 0x111c
#define HIDDEN 0x200 /* the game has monsters forget them */

/* What the game adds when an unaware monster first sees a hunter. */
#define AGGRO_SEEN 10000

/* Frames, 30 a second. */
#define LOST_FRAMES 300
#define LOST_LEAST 75
#define FINISH_MOST 300 /* the count waits this long at most for its move to end */

/* Its AI's state table: state 5 is the search, and state 6's script follows it. */
#define FIGHT 3
#define SEARCH 5
#define SEARCH_MOST 0x200
#define GROUP_STEPS 1   /* turns, steps and walks */
#define CEILING_GROUP 2 /* the search's move on the ceiling, 2.16 */
#define CEILING_MOVE 16

/* AI scripts: look about (action 0.13), then end; and just the end. */
static const u8 look[] = {0x05, 0x00, 0x0d, 0x00, 0xff, 0x00};
#define LOOK ((u32)look)
#define DONE ((u32)look + 4)

/* Per manager slot. */
static struct nose {
  const u8 *who; /* the monster this is about */
  u16 left;   /* frames until it smells again */
  u16 length; /* how long its nose was last gone for */
  u16 waited; /* frames since the cloud that its move took to end */
  u8 found;   /* a bit a hunter: hit it since */
  u8 looked;
  s16 hits[HUNTERS];
  const u8 *smelled[CLOUDS]; /* by the cloud's place: it has had its turn */
} noses[SLOTS];

static int game_task_loaded(void) {
  const u32 *name = (const u32 *)(rf_game_task + 0x20);
  return name[0] == 0x656d6167 && name[1] == 0x7361745f; /* "game_tas" */
}

static int in_ram(u32 a) { return a >= 0x08800000 && a < 0x0a000000; }

static void clear(struct nose *n) {
  n->who = 0;
  n->left = n->length = n->waited = 0;
  n->found = n->looked = 0;
  for (u32 k = 0; k < CLOUDS; k++) n->smelled[k] = 0;
}

static struct nose *nose_of(const u8 *manager, const u8 *m) {
  for (u32 slot = 0; slot < SLOTS; slot++) {
    if (*(u8 *const *)(manager + MANAGER_SLOTS + slot * 4) == m) return &noses[slot];
  }
  return 0;
}

/* Whether it's in a cloud, seen from above, as the game tests it. */
static int inside(const u8 *m, const u8 *cloud) {
  const float *at = (const float *)(m + POSITION), *c = (const float *)cloud;
  float x = at[0] - c[0], z = at[2] - c[2], r = *(const float *)(cloud + CLOUD_RADIUS);
  return x * x + z * z <= r * r;
}

/* Whether it has just got into a Dung Bomb's cloud; each counts once. */
static int breathe(const u8 *manager, const u8 *m, struct nose *n) {
  int dung = 0;
  for (u32 k = 0; k < CLOUDS; k++) {
    const u8 *cloud = *(u8 *const *)(manager + MANAGER_CLOUDS + k * 4);
    if (cloud == n->smelled[k]) continue;
    n->smelled[k] = 0;
    if (!in_ram((u32)cloud) || !(cloud[CLOUD_KIND] & CLOUD_DUNG)) continue;
    if (*(const u16 *)(cloud + CLOUD_AREA) != *(const u16 *)(m + AREA) || !inside(m, cloud))
      continue;
    n->smelled[k] = cloud;
    dung = 1;
  }
  return dung;
}

/* Whether it can smell hunter `h`. */
static int smells(const u8 *m, u32 h) {
  const u8 *senses = rf_em_chunks + m[EM_ID] * CHUNK_BYTES + CHUNK_SENSES;
  if (m[SENSELESS] || *(const u8 *const *)(m + SENSES) != senses) return 0;
  const u8 *hunter = ((const u8 *(*)(u8 *, u32))rf_scent_hunter)(*rf_scent_hunters, h);
  if (!hunter || !(hunter[FLAGS] & 1) || hunter[ACTION_GROUP] == GROUP_DOWN) return 0;
  if (*(const u16 *)(hunter + AREA) != *(const u16 *)(m + AREA)) return 0;
  if (*(const u32 *)(hunter + HUNTER_FLAGS) & HIDDEN) return 0;
  return *(const float *)(m + DISTANCE + h * 4) <= *(const float *)senses;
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

/*
 * Keeps its AI in the search while `lost`: after each of its moves it goes
 * back to the search's start, or to a look about, in turn on the ground.
 * Once it isn't lost, the AI ends there and picks a state anew. So it does
 * after a turn or a step of the fight's while lost, ahead of its attack.
 */
static void search(u8 *m, struct nose *n, int lost) {
  u32 *resume = (u32 *)(m + RESUME);
  const u32 root = *(const u32 *)(m + AI_ROOT);
  if ((m[RESUME_FLAGS] & OTHER_RESUME) || !in_ram(root) || !in_ram(*(const u32 *)root)) return;
  const u32 *states = *(const u32 *const *)root;
  const u32 start = states[SEARCH], end = states[SEARCH + 1];
  if (!in_ram(start) || end <= start || end - start > SEARCH_MOST) return;
  if (!lost) {
    if (*resume == start || *resume == LOOK) *resume = DONE;
    return;
  }
  if (*(const u16 *)(m + STATE) == FIGHT && m[POSTURE] == 0 && m[ACTION_GROUP] == GROUP_STEPS)
    *resume = DONE;
  if (*(const u16 *)(m + STATE) != SEARCH) return;
  /* Only after the search's own moves, not once it has taken off to leave. */
  const int ground = m[POSTURE] == 0 && m[ACTION_GROUP] <= 1;
  if (!ground && !(m[ACTION_GROUP] == CEILING_GROUP && m[ACTION] == CEILING_MOVE)) return;
  if (*resume != DONE && (*resume <= start || *resume >= end)) return;
  n->looked = ground && !n->looked;
  *resume = n->looked ? LOOK : start;
}

static void sense(u8 *m) {
  const u8 *manager = *rf_monsters;
  if (!in_ram((u32)manager)) return;
  struct nose *n = nose_of(manager, m);
  if (!n || *(const s16 *)(m + HP) <= 0) return;
  if (n->who != m) clear(n);
  n->who = m;
  const s16 *hits = (const s16 *)(m + HITS);
  if (breathe(manager, m, n)) {
    if (!n->length) n->length = LOST_FRAMES;
    else if (n->length > LOST_LEAST * 2) n->length /= 2;
    else n->length = LOST_LEAST;
    /* A hunter it had found again is lost for this one's time, not the last one's. */
    if (n->found || n->left < n->length) n->left = n->length;
    n->found = 0;
    n->waited = 0;
    for (u32 h = 0; h < HUNTERS; h++) n->hits[h] = hits[h];
  }
  const int was = n->left != 0;
  if (was) {
    if (*(const u16 *)(m + STATE) == FIGHT && !n->found && n->waited < FINISH_MOST) n->waited++;
    else n->left--;
  }
  for (u32 h = 0; h < HUNTERS; h++) {
    if (n->left && hits[h] != n->hits[h]) n->found |= (u8)(1u << h);
    if (n->left && !(n->found & (1u << h))) {
      forget(m, h);
    } else if (smells(m, h)) {
      m[SEEN] |= (u8)(1u << h);
      s32 *aggro = (s32 *)(m + AGGRO + h * 4);
      if (!m[AWARE] && *aggro < AGGRO_SEEN) *aggro = AGGRO_SEEN;
    }
  }
  if (was) search(m, n, n->left && !((m[SEEN] | m[ENGAGED]) & ((1u << HUNTERS) - 1)));
}

static void call(u8 *arg) {
  const struct rf_menu *c = (const struct rf_menu *)arg;
  if (c->game != rf_scent_merge) return;
  u8 *m = (u8 *)c->args[0];
  if (m[EM_ID] == KHEZU || m[EM_ID] == RED_KHEZU) sense(m);
}

/* Each quest frame: a monster that's dead or gone leaves its slot to the next one. */
static void frame(u8 *hud) {
  (void)hud;
  const u8 *manager = *rf_monsters;
  if (!game_task_loaded() || !in_ram((u32)manager)) return;
  for (u32 slot = 0; slot < SLOTS; slot++) {
    const u8 *m = *(const u8 *const *)(manager + MANAGER_SLOTS + slot * 4);
    if (!m || !(m[FLAGS] & 1) || *(const s16 *)(m + HP) <= 0) clear(&noses[slot]);
  }
}

/* Every frame: the village loads lobby_task where game_task was, so a quest ended. */
static void pad(u8 *p) {
  (void)p;
  if (game_task_loaded()) return;
  for (u32 slot = 0; slot < SLOTS; slot++) clear(&noses[slot]);
}

void rf_scent_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  for (u32 slot = 0; slot < SLOTS; slot++) clear(&noses[slot]);
  rf_on(RF_HOOK_MENU, call);
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_PAD, pad);
}
