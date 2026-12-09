/*
 * Monster boosts shared by features (the Hunter's Pact, elite monsters):
 * each registers a booster that says how much tougher a large monster is,
 * and this applies them all once, so two features compose instead of
 * fighting over the same fields. See monsters.h.
 */
#include "monsters.h"

extern const u8 rf_game_task[]; /* game_task.ovl's load address */
extern u8 *const rf_monsters[]; /* the global holding the monster manager */
extern const u8 rf_em_chunks[]; /* game_task's per-species table */
/*
 * Where each species' moves are past their last hit (src/patches/
 * aggression.ts, encodeMotionTails): u16 first entry of each species,
 * SPECIES + 1 of them, then u16 entries sorted by record, `record |
 * (frame / 4) << 8` (rounded up), frame 0 being the whole motion. Absent (0) when no
 * feature speeds monsters up.
 */
extern const u8 rf_motion_tails[] __attribute__((weak));

/* The monster manager: up to 20 monsters, large and small. */
#define MANAGER_SLOTS 0x1220
#define SLOTS 20
#define FLAGS 0x4 /* bit 0: active */
#define EM_ID 0x1e8
/* Three copies of its position (f32 x, y, z), moved together. */
#define PLACE 0x40
#define POSITION 0x200
#define LAST_POSITION 0x210
#define AREA 0x29a      /* u16 (a hunter's too) */
#define DEST_AREA 0x2e0 /* u16: the area it's walking or flying to */
#define POSTURE 0x280   /* u8: 2 in the air */
#define IN_AIR 2
/* u16: the floor under it, 0 or with the top bit for none: the game then flies it off to find some. */
#define FLOOR 0x292
#define NO_FLOOR 0x8000
/* How far it's slid a frame (a Yian Kut-Ku stranded in Forest and Hills was 1600 from the hunter). */
#define SLIDE 40
#define HP 0x2e4
#define HP_MAX 0x41e
#define ATTACK 0x380  /* f32, rewritten at spawn and at rage start and end */
#define DEFENSE 0x384 /* f32, likewise */
/* What it's doing: its move's group, its body's motion, and its AI's "think now" flag. */
#define ACTION_GROUP 0x298 /* u8: 0 is standing, turning in place and the like */
#define MOTION 0x324       /* u16: motion record + 1000 */
#define IDLE_MOTION 1001   /* record 1: every species' looping idle (except siege) */
#define RAGE_SPEED 0x4b0   /* f32: animation speed multiplier (1.0 normal, >1.0 enraged) */
#define THINK 0x4b5        /* u8: the AI picks its next move the next frame */
#define AWARE 0x4b9        /* u8: aware of a hunter */
#define ENGAGED 0x503      /* u8: bitmask of hunters engaged with */
/* Its body's first animation channel: the frame it's at (f32, two a game frame). */
#define MOTION_FRAME 0x90
/* u8: % added to its animation speed, read each frame; moves set and clear it. */
#define SPEED_BONUS 0x769
/* game_task's species table: 0x1D0 bytes each; its stat set is 0 for small monsters. */
#define CHUNK_BYTES 0x1d0
#define CHUNK_SET 0x14f
#define SPECIES 90
/* The HUD object hook 0 passes: its quest's clock, ticks left. */
#define Q_TIME 0x1230

#define BOOSTERS 4
static rf_booster boosters[BOOSTERS];

/*
 * Per manager slot: whose HP was scaled, the max HP and percentage it was
 * scaled to, and for each multiplier the game's own value and what was
 * written over it.
 */
static u8 *scaled[SLOTS];
static u8 species[SLOTS], alive[SLOTS], fresh[SLOTS];
static s32 last_time;
static u8 quest_over;
static s16 scaled_max[SLOTS];
static s16 hp_percent[SLOTS]; /* HP's change in all, which `less` can take below 0 */
static u32 base[SLOTS][2], written[SLOTS][2];
/* Frames it has stood in its idle. */
static u16 idled[SLOTS];
/* The speed bonus written over the game's, and the game's under it. */
static u8 sped[SLOTS], unsped[SLOTS];

void rf_add_booster(rf_booster fn) {
  for (u32 k = 0; k < BOOSTERS; k++) {
    if (!boosters[k]) {
      boosters[k] = fn;
      return;
    }
  }
}

int rf_monster_is_new(u32 slot) { return slot < SLOTS && fresh[slot]; }

int rf_monster_is_large(const u8 *m) {
  u32 em = m[EM_ID];
  return em > 0 && em < SPECIES && (signed char)rf_em_chunks[em * CHUNK_BYTES + CHUNK_SET] > 0;
}

u32 rf_scale_float(u32 f, u32 percent) {
  u32 e = (f >> 23) & 0xff;
  if ((f >> 31) || e == 0 || e >= 0xfe || !percent) return f;
  u32 mant = (f & 0x7fffff) | 0x800000;
  u32 factor = 100 + percent;
  u32 q = factor / 100, r = factor % 100;
  while (q > 254 && e < 0xfe) {
    q >>= 1;
    r >>= 1;
    e++;
  }
  u32 m = mant * q + mant * r / 100;
  while (m >= 0x1000000 && e < 0xfe) {
    m >>= 1;
    e++;
  }
  if (m >= 0x1000000) return (0xfeu << 23) | 0x7fffff;
  return (e << 23) | (m & 0x7fffff);
}

u32 rf_scale_float_inv(u32 f, u32 percent) {
  u32 e = (f >> 23) & 0xff;
  if ((f >> 31) || e == 0 || e >= 0xfe || !percent) return f;
  u32 mant = (f & 0x7fffff) | 0x800000;
  u32 denom = 100 + percent;
  u32 num = mant * 100;
  while (num < 0x80000000u && e > 1) {
    num <<= 1;
    e--;
  }
  u32 m = num / denom;
  while (m < 0x800000u && e > 1) {
    m <<= 1;
    e--;
  }
  if (m < 0x800000u) return 0;
  while (m >= 0x1000000u && e < 0xfe) {
    m >>= 1;
    e++;
  }
  return (e << 23) | (m & 0x7fffff);
}

static int game_task_loaded(void) {
  const u32 *name = (const u32 *)(rf_game_task + 0x20);
  return name[0] == 0x656d6167 && name[1] == 0x7361745f; /* "game_tas" */
}

/* The game's value of a multiplier, scaled by `percent` (inverse for DEFENSE). */
static void rescale(u8 *m, u32 field, u32 slot, u32 k, u32 percent, int invert) {
  u32 now = *(u32 *)(m + field);
  if (now != written[slot][k]) base[slot][k] = now; /* the game set it again */
  u32 want = invert ? rf_scale_float_inv(base[slot][k], percent)
                    : rf_scale_float(base[slot][k], percent);
  *(u32 *)(m + field) = want;
  written[slot][k] = want;
}

/* An s16 times (100 + to) / (100 + from), at most 0x7FFF (at least 1 when positive). */
static s16 rescale16(s16 n, u32 from, u32 to) {
  u32 v = (u32)n * (100 + to) / (100 + from);
  if (n > 0 && v == 0) v = 1;
  return (s16)(v > 0x7fff ? 0x7fff : v);
}

/* Ends an aware non-siege monster's idle once it has stood `cap` active frames in it. */
static void cut_idle(u8 *m, u32 slot, u32 cap, int advancing) {
  if (!cap || rf_monster_is_siege(m) || m[ACTION_GROUP] != 0 ||
      *(u16 *)(m + MOTION) != IDLE_MOTION || *(s16 *)(m + HP) <= 0 ||
      (!m[AWARE] && !m[ENGAGED])) {
    idled[slot] = 0;
    return;
  }
  if (!advancing) return;
  if (++idled[slot] < cap) return;
  idled[slot] = 0;
  m[THINK] = 1;
}

/* A non-negative float's whole part, without an FPU. */
static u32 whole(u32 f) {
  s32 e = (s32)((f >> 23) & 0xff) - 127;
  if ((f >> 31) || e < 0) return 0;
  if (e > 23) return 0xffffff;
  return ((f & 0x7fffff) | 0x800000) >> (23 - e);
}

/* A positive float times 100, truncated; 100 when unset or < 0.5. */
static u32 speed_pct(u32 f) {
  s32 e = (s32)((f >> 23) & 0xff) - 127;
  if ((f >> 31) || e < -1 || e > 7) return 100;
  u32 m = ((f & 0x7fffff) | 0x800000) * 100;
  return e < 23 ? m >> (23 - e) : m;
}

/*
 * Whether its motion is past its last hit (1) or is a turn (2), else 0.
 * The table's frames are at the game's base speed (1.0x, bonus 0); with
 * rage speed (+0x4B0) or the game's own `bonus` on, the motion reaches the
 * same real-time end that much further along. Siege monsters are skipped.
 */
static int in_tail(const u8 *m, u32 bonus) {
  if (!rf_motion_tails || rf_monster_is_siege(m)) return 0;
  const u16 *index = (const u16 *)rf_motion_tails;
  const u16 *entries = index + SPECIES + 1;
  u32 em = m[EM_ID];
  u32 record = *(const u16 *)(m + MOTION) - 1000u;
  for (u32 k = index[em]; k < index[em + 1]; k++) {
    u32 r = entries[k] & 0xff;
    if (r < record) continue;
    if (r > record) return 0;
    u32 start = (u32)(entries[k] >> 8) * 4;
    if (start == 0) return 2;
    u32 rage = speed_pct(*(const u32 *)(m + RAGE_SPEED));
    return whole(*(const u32 *)(m + MOTION_FRAME)) * 10000 >= start * (100 + bonus) * rage ? 1 : 0;
  }
  return 0;
}

/*
 * Its animation `percent` faster while past its last hit, half `percent`
 * faster during a turn (so facing the hunter is snappier without erasing
 * turn telegraphs): over the game's own bonus, which is put back after. A
 * game write is seen only as a value other than ours: if a move set exactly
 * the bonus written, the old one comes back when the tail ends (the moves
 * seen set 20 or 30).
 */
static void speed_up(u8 *m, u32 slot, u32 percent) {
  u8 now = m[SPEED_BONUS];
  if (sped[slot] && now != sped[slot]) sped[slot] = 0; /* the game set it again */
  u8 game = sped[slot] ? unsped[slot] : now;
  u32 want = game;
  if (*(s16 *)(m + HP) > 0) {
    if (percent > want) {
      int kind = in_tail(m, game);
      if (kind) {
        u32 target = kind == 2 ? percent / 2 : percent;
        if (target > want) want = target;
      }
    }
  }
  if (want > 255) want = 255;
  if (want == game) {
    if (sped[slot]) m[SPEED_BONUS] = game;
    sped[slot] = 0;
    return;
  }
  unsped[slot] = game;
  sped[slot] = (u8)want;
  m[SPEED_BONUS] = (u8)want;
}

static void frame(u8 *hud) {
  u8 *manager = *rf_monsters;
  if (!boosters[0] || !manager || !game_task_loaded()) return;
  s32 time = *(s32 *)(hud + Q_TIME);
  int new_quest = quest_over || time > last_time;
  int advancing = !new_quest && time < last_time;
  if (new_quest) {
    for (u32 k = 0; k < SLOTS; k++) scaled[k] = 0; /* a new quest */
    advancing = 1;
  }
  quest_over = 0;
  last_time = time;
  for (u32 slot = 0; slot < SLOTS; slot++) {
    u8 *m = *(u8 **)(manager + MANAGER_SLOTS + slot * 4);
    if (!m || !(m[FLAGS] & 1) || !rf_monster_is_large(m)) continue;
    s16 max = *(s16 *)(m + HP_MAX);
    int living = *(s16 *)(m + HP) > 0;
    if (scaled[slot] != m || species[slot] != m[EM_ID] || scaled_max[slot] != max ||
        (living && !alive[slot])) {
      /* A monster not seen yet, or a new one in the same place. */
      scaled[slot] = m;
      species[slot] = m[EM_ID];
      hp_percent[slot] = 0;
      written[slot][0] = written[slot][1] = 0;
      idled[slot] = 0;
      sped[slot] = 0;
      fresh[slot] = 1;
    }
    alive[slot] = living;
    rf_boost b = {0, 0, 0, 0, 0, 0};
    for (u32 k = 0; k < BOOSTERS && boosters[k]; k++) boosters[k](m, slot, &b);
    fresh[slot] = 0;
    const s16 total = (s16)((100 + b.hp) * (100 - b.less) / 100 - 100);
    if (total != hp_percent[slot] && max > 0 && *(s16 *)(m + HP) > 0) {
      s16 n = rescale16(max, hp_percent[slot], total);
      s16 hp = rescale16(*(s16 *)(m + HP), hp_percent[slot], total);
      *(s16 *)(m + HP_MAX) = max = n;
      *(s16 *)(m + HP) = hp > n ? n : hp;
      hp_percent[slot] = total;
    }
    scaled_max[slot] = max;
    if (b.attack || written[slot][0]) rescale(m, ATTACK, slot, 0, b.attack, 0);
    if (b.defense || written[slot][1]) rescale(m, DEFENSE, slot, 1, b.defense, 1);
    cut_idle(m, slot, b.idle, advancing);
    speed_up(m, slot, b.speed);
  }
}

void rf_monster_to_floor(u8 *m, const u8 *hunter) {
  const u16 floor = *(const u16 *)(m + FLOOR);
  if (m[POSTURE] != IN_AIR || (floor && !(floor & NO_FLOOR))) return;
  const u16 area = *(const u16 *)(m + AREA);
  /* Not on its way out of the area. */
  if (area != *(const u16 *)(hunter + AREA) || area != *(const u16 *)(m + DEST_AREA)) return;
  const float *at = (const float *)(m + POSITION), *to = (const float *)(hunter + POSITION);
  const float x = to[0] - at[0], z = to[2] - at[2];
  const float ax = x < 0 ? -x : x, az = z < 0 ? -z : z;
  const float far = ax > az ? ax : az;
  if (far <= SLIDE) return;
  const float dx = x * SLIDE / far, dz = z * SLIDE / far;
  static const u16 copies[] = {PLACE, POSITION, LAST_POSITION};
  for (u32 k = 0; k < 3; k++) {
    float *p = (float *)(m + copies[k]);
    p[0] += dx;
    p[2] += dz;
  }
}

/* Every frame: the village loads lobby_task where game_task was, so a quest ended. */
static void pad(u8 *p) {
  (void)p;
  if (!game_task_loaded()) quest_over = 1;
}

void rf_monsters_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  for (u32 k = 0; k < SLOTS; k++) scaled[k] = 0;
  last_time = 0;
  quest_over = 0;
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_PAD, pad);
}
