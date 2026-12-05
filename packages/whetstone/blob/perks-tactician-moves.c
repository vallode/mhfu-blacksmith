/*
 * The tactician perks (guild.perks): Provoker, Hold the Line and Long Roll.
 *
 * - Long Roll: the evade code asks has_skill(hunter, 0xBC), Evade Distance
 *   Up, three times (the roll, and the two other evades). Answering 1 runs
 *   the game's own distance code, which adds 10 and 20 units along the roll.
 * - Hold the Line: the hunter's damage is added up at the hunter's +0x3B8,
 *   then the hurt code asks has_skill(hunter, 0x5B) with that store in its
 *   delay slot. While a large monster in the hunter's area is after them,
 *   this takes 30% off the store. That code is game_sub's, so its call is
 *   the one hook 8's calls take from an overlay.
 * - Provoker: each quest frame, every active large monster in the hunter's
 *   area is made to go for the hunter: the target index (+0x511), its
 *   engagement bit (+0x503) and its aggro (+0x554) are set. After it has
 *   gone for the hunter for 5 seconds, the rage is requested (+0x638 bit
 *   0x400), which the game's own AI turns into a rage, sooner than the
 *   script's own gauge would have it.
 *
 * Sprinter and Quick Sheathe have no skill to copy in MHFU and no safe
 * speed value was found, so they stay unbuilt. They keep no state beyond
 * being owned: the frames a monster has gone for the hunter are run-time
 * only (as elite.c keeps its own).
 */
#include "rf.h"

/* Found per disc (src/patches/perks-tactician-moves.ts). */
extern const u8 rf_perks_tactician_site[]; /* its first call: the damage check */
extern const u8 rf_perks_tactician[];      /* 1 when the calls were found */
extern const u8 rf_perks_tactician_calls[]; /* how many: the damage check, then the evade checks */
extern u8 *const rf_perks_monsters[];            /* game_task's monster manager global */
extern const u8 rf_perks_em_chunks[];            /* game_task's species table */
extern u8 *const rf_perks_camera[];              /* the renderer, whose subject is the hunter */

/* The monster manager: 20 slots, and a monster's fields. */
#define SLOTS 20
#define MANAGER_SLOTS 0x1220
#define FLAGS 0x4  /* bit 0: active */
#define HP 0x2e4
#define AREA 0x29a
#define EM_ID 0x1e8
#define TARGET 0x511 /* u8: the hunter index it goes for, 0xFF none */
#define ENGAGED 0x503 /* a bit per hunter: engaged */
#define AGGRO 0x554    /* s16 per hunter: at 9000 it stays engaged */
#define RAGE_FLAGS 0x638
#define ENRAGED 0x20
#define ENRAGE_REQUEST 0x400
/* The renderer's followed entity: the hunter. */
#define SUBJECT 0xa84
#define HUNTER_INDEX 0x1e6
#define MAX_HUNTERS 4
#define AGGRO_KEEP 9000
/* game_task's species table: 0x1D0 bytes each; 0 at +0x14F for small monsters. */
#define CHUNK_BYTES 0x1d0
#define CHUNK_SET 0x14f
#define SPECIES 90
/* The hunter's damage added up by the hurt code (the has_skill call's delay slot). */
#define DAMAGE 0x3b8
#define HOLD_PERCENT 30
/* Frames (30 a second) a monster goes for the hunter before its rage is asked for. */
#define ENRAGE_FRAMES 150

/* The perks, by name. */
static u32 provoker_p, line_p, roll_p;
static u8 moves_named;

static int moves_same(const char *a, const char *b) {
  while (*a && *a == *b) a++, b++;
  return *a == *b;
}

static void find_perks(void) {
  if (moves_named) return;
  moves_named = 1;
  for (u32 p = 1; p < PERKS; p++) {
    if (moves_same(perks[p].name, "Provoker")) provoker_p = p;
    else if (moves_same(perks[p].name, "Hold the Line")) line_p = p;
    else if (moves_same(perks[p].name, "Long Roll")) roll_p = p;
  }
}

static int in_ram(const void *p) {
  const u32 a = (u32)p;
  return a >= 0x08800000 && a < 0x0a000000 && !(a & 3);
}

/* The hunter the renderer follows, or 0. */
static u8 *hunter(void) {
  u8 *r = *rf_perks_camera;
  if (!in_ram(r)) return 0;
  u8 *h = *(u8 **)(r + SUBJECT);
  return in_ram(h) ? h : 0;
}

/* An active large monster in the hunter's area, or 0. */
static u8 *large_at(u8 *manager, u32 slot, const u8 *h) {
  u8 *m = *(u8 **)(manager + MANAGER_SLOTS + slot * 4);
  if (!in_ram(m) || !(m[FLAGS] & 1)) return 0;
  const u32 em = m[EM_ID];
  if (em == 0 || em >= SPECIES || (signed char)rf_perks_em_chunks[em * CHUNK_BYTES + CHUNK_SET] <= 0)
    return 0;
  if (*(const u16 *)(m + AREA) != *(const u16 *)(h + AREA)) return 0;
  return *(const s16 *)(m + HP) > 0 ? m : 0;
}

/* Whether a large monster in the hunter's area is after them. */
static int after(const u8 *h) {
  u8 *manager = *rf_perks_monsters;
  if (!in_ram(manager)) return 0;
  const u32 hi = *(const u16 *)(h + HUNTER_INDEX) & (MAX_HUNTERS - 1);
  for (u32 slot = 0; slot < SLOTS; slot++) {
    const u8 *m = large_at(manager, slot, h);
    if (m && (m[TARGET] == hi || (m[ENGAGED] & (1u << hi)))) return 1;
  }
  return 0;
}

/* The damage store the hurt code added, less Hold the Line's share. */
static void soften(u8 *h) {
  find_perks();
  if (!h) return;
  s16 *dmg = (s16 *)(h + DAMAGE);
  if (line_p && owned(line_p) && after(h) && *dmg > 0) *dmg = (s16)(*dmg * (100 - HOLD_PERCENT) / 100);
  starter_resilience(h, dmg); /* perks-starter.c: once a quest, a blow that would kill leaves 1 */
}

/* The frames each slot's monster has gone for the hunter, reset when it changes. */
static u8 *moves_tracked[SLOTS];
static u16 went[SLOTS];

static void provoke(u8 *h) {
  u8 *manager = *rf_perks_monsters;
  if (!in_ram(manager)) return;
  const u32 hi = *(const u16 *)(h + HUNTER_INDEX) & (MAX_HUNTERS - 1);
  for (u32 slot = 0; slot < SLOTS; slot++) {
    u8 *m = large_at(manager, slot, h);
    if (!m) {
      moves_tracked[slot] = 0;
      went[slot] = 0;
      continue;
    }
    if (moves_tracked[slot] != m) {
      moves_tracked[slot] = m;
      went[slot] = 0;
    }
    m[TARGET] = (u8)hi;
    m[ENGAGED] |= (u8)(1u << hi);
    *(s16 *)(m + AGGRO + hi * 2) = AGGRO_KEEP;
    u32 flags = *(u32 *)(m + RAGE_FLAGS);
    if (flags & ENRAGED) {
      went[slot] = 0;
      continue;
    }
    if (went[slot] < ENRAGE_FRAMES) went[slot]++;
    if (went[slot] >= ENRAGE_FRAMES) *(u32 *)(m + RAGE_FLAGS) = flags | ENRAGE_REQUEST;
  }
}

/* A quest frame: Provoker's monsters, or the timers reset while it isn't owned. */
static void moves_quest_frame(u8 *hud) {
  (void)hud;
  if ((u32)rf_perks_tactician != 1) return;
  if (rf_paused(save)) return; /* the monsters stand still: the wait for their rage does too */
  u8 *h = hunter();
  if (!h) return;
  find_perks();
  if (provoker_p && owned(provoker_p)) {
    provoke(h);
    return;
  }
  for (u32 slot = 0; slot < SLOTS; slot++) moves_tracked[slot] = 0, went[slot] = 0;
}

/* Hook 8's calls: 0 is the hurt code's has_skill, the rest the evade code's. */
static int tactician_moves_call(struct rf_menu *m) {
  if ((u32)rf_perks_tactician != 1) return 0;
  const u32 at = m->site - (u32)rf_perks_tactician_site;
  if (at == 0) {
    soften((u8 *)m->args[0]);
    return 1;
  }
  if (at < (u32)rf_perks_tactician_calls) {
    /* A has_skill(hunter, 0xBC) call: 1 is Evade Distance Up. */
    find_perks();
    if (roll_p && owned(roll_p)) {
      m->result = 1;
      m->handled = 1;
    }
    return 1;
  }
  return 0;
}

static int tactician_moves_built(u32 p) {
  if ((u32)rf_perks_tactician != 1) return 0;
  find_perks();
  return p == provoker_p || p == line_p || p == roll_p;
}

static void tactician_moves_init(void) { rf_on(RF_HOOK_QUEST_FRAME, moves_quest_frame); }
