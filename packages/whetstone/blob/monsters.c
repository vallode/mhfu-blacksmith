/*
 * Monster boosts shared by features (the Hunter's Pact, elite monsters):
 * each registers a booster that says how much tougher a large monster is,
 * and this applies them all once, so two features compose instead of
 * fighting over the same fields. See monsters.h.
 */
/* @fpu: a chased monster is slid back over the floor, and its pace changed */
#include "captured.h"
#include "chase.h"
#include "monsters.h"
#include "monster-pace.h"
#include "rf-util.h"

extern const u8 rf_em_chunks[]; /* game_task's per-species table */
/*
 * Where each species' moves are past their last hit (src/patches/
 * aggression.ts, encodeMotionTails): u16 first entry of each species,
 * EM_SPECIES + 1 of them, then u16 entries sorted by record, `record |
 * (frame / 4) << 8` (rounded up), frame 0 being the whole motion. Absent (0) when no
 * feature speeds monsters up.
 */
extern const u8 rf_motion_tails[] __attribute__((weak));
/* The party (src/patches/monster-hp.ts), 0 where it isn't found: unit(players, place), a place's hunter or 0. */
extern u8 *const rf_party_players[] __attribute__((weak));
extern const u8 rf_party_unit[] __attribute__((weak));

/* Three copies of its position (f32 x, y, z), moved together. */
#define LAST_POSITION 0x210
/* u16: the floor under it, 0 or with the top bit for none: the game then flies it off to find some. */
#define FLOOR 0x292
#define NO_FLOOR 0x8000
/* How far it's slid a frame (a Yian Kut-Ku stranded in Forest and Hills was 1600 from the hunter). */
#define SLIDE 40
#define ATTACK 0x380  /* f32, rewritten at spawn and at rage start and end */
/* Its body's motion. */
#define IDLE_MOTION 1001   /* record 1: every species' looping idle (except siege) */
/* u8: % added to its animation speed, read each frame; moves set and clear it. */
/* The HUD object hook 0 passes: its quest's clock, ticks left. */

#define BOOSTERS 5
static rf_booster boosters[BOOSTERS];
static u8 *save;

/*
 * Per manager slot: whose HP was scaled, the max HP and percentage it was
 * scaled to, and for each multiplier the game's own value and what was
 * written over it.
 */
static u8 *scaled[MANAGER_SLOTS];
static u8 species[MANAGER_SLOTS], alive[MANAGER_SLOTS], fresh[MANAGER_SLOTS];
static u8 followed[MANAGER_SLOTS]; /* it has followed a hunter, and is still aware */
static s32 last_time;
static u8 quest_over;
static s16 scaled_max[MANAGER_SLOTS];
static s16 hp_percent[MANAGER_SLOTS]; /* HP's change in all, which `less` can take below 0 */
/*
 * Online, the console that runs a monster sends its health as it is, and not
 * the most it can have. It says so as it sets the monster up, a frame or more
 * before its own blob boosts it, and that can reach another console after this
 * boosted its copy: health unboosted there, and for everyone should that
 * console then run it. So where another runs it, and boosts it too (`shared`),
 * the full health from before the boost (`late_from`; the game sets every
 * monster up at full health) heard within LATE_FRAMES is what it is by now
 * (`late_to`), until its health is anything else or this console runs it.
 * Whoever posted the quest runs its monsters as they're set up; whoever took
 * one over runs the next in the same body. Two cases can't be told apart, and
 * show full health until its next packet: hits that leave exactly
 * `late_from`, and a console on a disc too old to have it as an elite.
 */
#define LATE_FRAMES 900 /* 30 s */
static s16 late_from[MANAGER_SLOTS], late_to[MANAGER_SLOTS];
static u16 late_left[MANAGER_SLOTS];
static u32 base[MANAGER_SLOTS][2], written[MANAGER_SLOTS][2];
/* Frames it has stood in its idle. */
static u16 idled[MANAGER_SLOTS];
/* The speed bonus written over the game's, and the game's under it. */
static u8 sped[MANAGER_SLOTS], unsped[MANAGER_SLOTS];
/* The speed bonus as the last frame left it, whichever feature raised it, and the last the game set. */
static u8 bonus_left[MANAGER_SLOTS], bonus_game[MANAGER_SLOTS];
static u16 acted[MANAGER_SLOTS]; /* the action it was in then */

void rf_add_booster(rf_booster fn) {
  for (u32 k = 0; k < BOOSTERS; k++) {
    if (!boosters[k]) {
      boosters[k] = fn;
      return;
    }
  }
}

int rf_monster_is_new(u32 slot) { return slot < MANAGER_SLOTS && fresh[slot]; }

int rf_monster_pace(u8 *m, u32 bonus) { return monster_pace(m, (u8)bonus); }

int rf_monster_is_large(const u8 *m) {
  u32 em = m[UNIT_TYPE];
  return rf_em_is_large(rf_em_chunks, em);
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
  if (!cap || rf_monster_is_siege(m) || m[UNIT_ACTION_GROUP] != 0 ||
      *(u16 *)(m + UNIT_MOTION) != IDLE_MOTION || *(s16 *)(m + UNIT_HP) <= 0 ||
      (!m[MONSTER_AWARE] && !m[MONSTER_ENGAGED])) {
    idled[slot] = 0;
    return;
  }
  if (!advancing) return;
  if (++idled[slot] < cap) return;
  idled[slot] = 0;
  m[MONSTER_THINK] = 1;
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
  const u16 *entries = index + EM_SPECIES + 1;
  u32 em = m[UNIT_TYPE];
  u32 record = *(const u16 *)(m + UNIT_MOTION) - 1000u;
  for (u32 k = index[em]; k < index[em + 1]; k++) {
    u32 r = entries[k] & 0xff;
    if (r < record) continue;
    if (r > record) return 0;
    u32 start = (u32)(entries[k] >> 8) * 4;
    if (start == 0) return 2;
    u32 rage = speed_pct(*(const u32 *)(m + MONSTER_RATE));
    return whole(*(const u32 *)(m + UNIT_MOTION_FRAME)) * 10000 >= start * (100 + bonus) * rage ? 1 : 0;
  }
  return 0;
}

/*
 * Its animation `percent` faster while past its last hit, half `percent`
 * faster during a turn (so facing the hunter is snappier without erasing
 * turn telegraphs): over the game's own bonus, which is put back after. Where it can't be raised yet (rf_monster_pace), the
 * next frame tries again.
 */
static void speed_up(u8 *m, u32 slot, u32 percent) {
  u8 now = m[MONSTER_SPEED_BONUS];
  if (sped[slot] && now != sped[slot]) sped[slot] = 0; /* the game set it again */
  u8 game = sped[slot] ? unsped[slot] : now;
  u32 want = game;
  if (*(s16 *)(m + UNIT_HP) > 0) {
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
    if (sped[slot]) rf_monster_pace(m, game);
    sped[slot] = 0;
    return;
  }
  if (now != want && !rf_monster_pace(m, want)) return;
  unsped[slot] = game;
  sped[slot] = (u8)want;
}

/*
 * A motion's first step is at the game's own speed (monster-pace.h), so it's
 * back between motions. A new action begins with the bonus cleared, so what's
 * there is the game's even if it's what the blob left (some set 25, 50 or
 * 100), online too.
 * An action that sets exactly that for its next motion isn't told apart, and
 * plays that motion without it.
 */
static void first_step(u8 *m, u32 slot) {
  u8 *bonus = m + MONSTER_SPEED_BONUS;
  const u16 action = (u16)(m[UNIT_ACTION_GROUP] << 8 | m[UNIT_ACTION]);
  if (*bonus != bonus_left[slot] || action != acted[slot]) {
    bonus_game[slot] = *bonus;
    sped[slot] = 0;
  }
  acted[slot] = action;
  if (monster_between_motions(m)) *bonus = bonus_game[slot];
}

/* Health heard from before the boost, boosted as the rest was (LATE_FRAMES). */
static void scale_late(u8 *m, u32 slot) {
  if (!late_left[slot]) return;
  late_left[slot]--;
  s16 *hp = (s16 *)(m + UNIT_HP);
  if (*hp == late_from[slot]) *hp = late_to[slot];
  else if (*hp != late_to[slot]) late_left[slot] = 0;
  /* Taken over this frame at most: from now on its health changes only here. */
  if (m[MONSTER_CONTROLLED]) late_left[slot] = 0;
}

static void frame(u8 *hud) {
  u8 *manager = *rf_monsters;
  if (!boosters[0] || !manager || !rf_game_task_loaded()) return;
  /* The monsters stand still: so do the boosters' fades and timers (the pacts'). */
  if (!rf_played(save)) return;
  s32 time = *(s32 *)(hud + HUD_QUEST + QUEST_TIME);
  int new_quest = quest_over || rf_clock_restarted(time, last_time);
  int advancing = !new_quest && time < last_time;
  if (new_quest) {
    for (u32 k = 0; k < MANAGER_SLOTS; k++) scaled[k] = 0; /* a new quest */
    advancing = 1;
  }
  quest_over = 0;
  last_time = time;
  for (u32 slot = 0; slot < MANAGER_SLOTS; slot++) {
    u8 *m = *(u8 **)(manager + MANAGER_MONSTERS + slot * 4);
    if (!m || !(m[UNIT_FLAGS] & 1) || !rf_monster_is_large(m)) continue;
    s16 max = *(s16 *)(m + UNIT_HP_MAX);
    /*
     * A captured one keeps its health until it's gone. The game sets the next of a quest with
     * several up in the same body, often as healthy, so only this tells the two apart.
     */
    int living = *(s16 *)(m + UNIT_HP) > 0 && !captured(m);
    if (scaled[slot] != m || species[slot] != m[UNIT_TYPE] || scaled_max[slot] != max ||
        (living && !alive[slot])) {
      /* A monster not seen yet, or a new one in the same place. */
      scaled[slot] = m;
      species[slot] = m[UNIT_TYPE];
      hp_percent[slot] = 0;
      written[slot][0] = written[slot][1] = 0;
      idled[slot] = 0;
      sped[slot] = 0;
      followed[slot] = 0;
      late_left[slot] = 0;
      fresh[slot] = 1;
    }
    first_step(m, slot);
    scale_late(m, slot);
    alive[slot] = living;
    rf_boost b = {0, 0, 0, 0, 0, 0, 0};
    m[MONSTER_FOLLOWS] = 0; /* a chase's booster says so again */
    for (u32 k = 0; k < BOOSTERS && boosters[k]; k++) boosters[k](m, slot, &b);
    /*
     * One that followed, and doesn't now, isn't pinned until it's no longer aware
     * of the hunter, or it would walk on the spot for as long as that takes.
     */
    if (m[MONSTER_FOLLOWS]) followed[slot] = 1;
    else if (m[MONSTER_AWARE] != 1) followed[slot] = 0;
    else if (followed[slot]) m[MONSTER_FOLLOWS] = FOLLOWS_NONE;
    fresh[slot] = 0;
    const s16 total = (s16)((100 + b.hp) * (100 - b.less) / 100 - 100);
    if (total != hp_percent[slot] && max > 0 && *(s16 *)(m + UNIT_HP) > 0) {
      s16 n = rescale16(max, hp_percent[slot], total);
      const s16 was = *(s16 *)(m + UNIT_HP);
      /* More than its most, or full health as it's about to be, was heard from a console ahead of this. */
      const int heard = was > max || (was == n && !m[MONSTER_CONTROLLED]);
      s16 hp = heard ? was : rescale16(was, hp_percent[slot], total);
      if (hp > n) hp = n;
      if (b.shared && !hp_percent[slot] && was == max && !m[MONSTER_CONTROLLED]) {
        late_from[slot] = was;
        late_left[slot] = LATE_FRAMES;
      }
      late_to[slot] = hp;
      *(s16 *)(m + UNIT_HP_MAX) = max = n;
      *(s16 *)(m + UNIT_HP) = hp;
      hp_percent[slot] = total;
    }
    scaled_max[slot] = max;
    if (b.attack || written[slot][0]) rescale(m, ATTACK, slot, 0, b.attack, 0);
    if (b.defense || written[slot][1]) rescale(m, MONSTER_DEFENSE, slot, 1, b.defense, 1);
    cut_idle(m, slot, b.idle, advancing);
    speed_up(m, slot, b.speed);
    bonus_left[slot] = m[MONSTER_SPEED_BONUS];
  }
}

/* The first of the party in `area`, the same one on every console; `own` where the party isn't known. */
static const u8 *first_in(u16 area, const u8 *own) {
  if (!rf_party_players || !rf_party_unit) return own;
  u8 *players = *rf_party_players;
  if (!rf_in_ram_words(players)) return own;
  for (u32 k = 0; k < MAX_HUNTERS; k++) {
    const u8 *h = (const u8 *)rf_call8(rf_party_unit, (u32)players, k, 0, 0, 0, 0, 0, 0);
    if (rf_in_ram_words(h) && (h[UNIT_FLAGS] & 1) && *(const u16 *)(h + UNIT_AREA) == area) return h;
  }
  return own;
}

#define EM_PLESIOTH 21
#define EM_GREEN_PLESIOTH 46
#define EM_LAVASIOTH 83
/* Whether its species lives in water or lava, whose surface has no floor under it. */
static int swims(const u8 *m) {
  const u8 em = m[UNIT_TYPE];
  return em == EM_PLESIOTH || em == EM_GREEN_PLESIOTH || em == EM_LAVASIOTH;
}

void rf_monster_to_floor(u8 *m, const u8 *hunter) {
  const u16 floor = *(const u16 *)(m + FLOOR);
  if (m[MONSTER_POSTURE] != POSTURE_AIR || (floor && !(floor & NO_FLOOR))) return;
  /*
   * Not one that swims: in the air over no floor it's leaping out of its water
   * or lava, to fall back in. Slid ashore mid-leap, a Plesioth stuck there in
   * its swimming pose. Others with no walks of their own do need it: Gravios
   * and Basarios take off, hover and land as Yian Kut-Ku does. A swimmer is
   * only brought to an area by its species' own exits, never to one off the
   * floor: roam.c makes up no paths for them.
   */
  if (swims(m)) return;
  const u16 area = *(const u16 *)(m + UNIT_AREA);
  /*
   * Not while it flies by its route: on its way out of the area, or out to
   * turn. One that takes to the fight instead is slid, though it keeps the
   * goal of a turn (rf_chase_turning): it circled far off the map. One that
   * has come in by its route is in another mode from its first frame here.
   */
  const u16 mode = *(const u16 *)(m + MONSTER_ROUTE_MODE);
  if (mode == MODE_AREA || mode == MODE_MOVE) return;
  /*
   * Whatever area it was last bound for, which another console's copy may not
   * have been told.
   */
  if (area != *(const u16 *)(hunter + UNIT_AREA)) return;
  hunter = first_in(area, hunter);
  const float *at = (const float *)(m + UNIT_POSITION), *to = (const float *)(hunter + UNIT_POSITION);
  const float x = to[0] - at[0], z = to[2] - at[2];
  const float ax = x < 0 ? -x : x, az = z < 0 ? -z : z;
  const float far = ax > az ? ax : az;
  if (far <= SLIDE) return;
  const float dx = x * SLIDE / far, dz = z * SLIDE / far;
  static const u16 copies[] = {UNIT_PLACE, UNIT_POSITION, LAST_POSITION};
  for (u32 k = 0; k < 3; k++) {
    float *p = (float *)(m + copies[k]);
    p[0] += dx;
    p[2] += dz;
  }
}

/*
 * The monster update's test of whether its area is one its species fights in
 * on this map (rf_sight_gate, returns non-zero if so), and its sight
 * (rf_monster_sight), which the update calls only then: the sight is also
 * where a Flash Bomb blinds it. A monster the Hunter's Pact or an elite's
 * chase brought to an area its species only passes through (a Rathalos in
 * Forest and Hills' Area 1) would fight there blind to flashes. One that's
 * engaged with a hunter, over a floor, has its sight all the same; the rest
 * of the update goes on as the test said.
 */
extern const u8 rf_sight_gate[] __attribute__((weak));
extern const u8 rf_monster_sight[] __attribute__((weak));

static void sight(u8 *p) {
  struct rf_menu *c = (struct rf_menu *)p;
  if (!rf_sight_gate || c->game != rf_sight_gate) return;
  c->result = (s32)rf_forward(c, c->args[0], c->args[1], c->args[2], c->args[3]);
  c->handled = 1;
  u8 *m = (u8 *)c->args[0];
  if ((c->result & 0xff) || !rf_in_ram_words(m) || !m[MONSTER_ENGAGED]) return;
  /* Without a floor the game is flying it off to find one: as the game has it. */
  const u16 floor = *(const u16 *)(m + FLOOR);
  if (!floor || (floor & NO_FLOOR)) return;
  ((void (*)(u8 *))rf_monster_sight)(m);
}

/* Every frame: the village loads lobby_task where game_task was, so a quest ended. */
static void pad(u8 *p) {
  (void)p;
  if (!rf_game_task_loaded()) quest_over = 1;
}

void rf_monsters_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) scaled[k] = 0;
  last_time = 0;
  quest_over = 0;
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_PAD, pad);
  if (rf_sight_gate) rf_on(RF_HOOK_MENU, sight);
}
