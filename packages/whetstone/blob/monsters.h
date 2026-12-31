/*
 * Monster boosts shared by features (monsters.c): each feature registers a
 * booster from its init, and every quest frame the boosters say how much
 * tougher each active large monster is. Percentages from several boosters
 * compose (+30% and +50% make +95%); of their idle caps the shortest wins. HP and max HP follow the total once per
 * change; the attack and defense multipliers (+0x380, +0x384), which the game
 * rewrites at spawn and at rage start and end, are kept at the game's value
 * times the total. A total of 0 leaves a monster as the game has it.
 *
 * Idle: a monster between moves often stands in its idle (action group 0
 * playing motion record 1, every species' looping stand) until the loop
 * ends, which is the pause before it turns to its next move: Tigrex's runs
 * three seconds. With a cap, once it has stood that long this sets its
 * "think now" flag (+0x4B5), which is what its idle sets when the loop ends,
 * so its AI goes on to its next move the next frame.
 */
#ifndef RF_MONSTERS_H
#define RF_MONSTERS_H
#include "rf.h"

/*
 * Percent extra for one monster: 30 means +30%. More defense is tougher.
 * `idle` is the most frames it stands in its idle before it picks its next
 * move, 0 for as long as the game has it (rf_boost_idle). `speed` is the
 * percent its animation goes faster once a move is past its last hit, and
 * through all of a move whose only hits are light contact, like a turn
 * (rf_boost_speed; the table is `rf_motion_tails`, which src/patches/
 * aggression.ts builds).
 */
typedef struct {
  u16 hp, attack, defense, idle, speed;
  u16 less; /* percent of its health taken off, after what's added */
  u16 shared; /* online, the other consoles add `hp` alike (monsters.c, late_from) */
} rf_boost;

/*
 * Adds this feature's percentages for `monster` (manager slot 0-19) to
 * `boost`. Boosters are asked on every quest frame a large monster is
 * active, the first such frame included, and always before its HP and
 * multipliers are scaled that frame, so the answer they give is applied
 * the same frame. They're asked in the order registered; at most BOOSTERS (monsters.c).
 */
typedef void (*rf_booster)(u8 *monster, u32 slot, rf_boost *boost);
void rf_add_booster(rf_booster fn);

/*
 * During a booster call: whether this is the first frame the helper sees
 * the monster in `slot`. A monster is new when the slot's pointer or
 * species changed, when it's alive and was last seen dead or captured (the
 * next of its spawn record, in the same body), when its max HP isn't what
 * the helper last left it at (new memory in the same place), or on a quest's
 * first frame: game_task was gone since the last quest frame (the village
 * loads lobby_task in its place), or the clock went up. 0 outside a booster.
 */
int rf_monster_is_new(u32 slot);

/* `*field` grows by `percent`, composed with what's there. */
static inline void rf_boost_by(u16 *field, u32 percent) {
  *field = (u16)((100 + *field) * (100 + percent) / 100 - 100);
}

/* Lets the monster idle at most `frames` (30 a second), or less if another booster says so. */
static inline void rf_boost_idle(rf_boost *b, u32 frames) {
  if (frames && (!b->idle || frames < b->idle)) b->idle = (u16)frames;
}

/* Speeds up its recoveries and turns by `percent`, or more if another booster says so. */
static inline void rf_boost_speed(rf_boost *b, u32 percent) {
  if (percent > b->speed) b->speed = (u16)percent;
}

/*
 * Sets its speed bonus (MONSTER_SPEED_BONUS), which is never to be raised by
 * itself: a move would lose the moments the change goes past
 * (monster-pace.h). 0 where it can't be yet, as in a motion's first frames.
 * Only from a booster: the game's own is put back between motions.
 */
int rf_monster_pace(u8 *monster, u32 bonus);

/* A monster whose species has a stat set: large, not small. */
int rf_monster_is_large(const u8 *monster);
/*
 * The Fortress's siege species (Lao-Shan Lung, Ashen Lao-Shan Lung, Shen
 * Gaoren), which walk through it. Yama Tsukami, Tower 2's, isn't one: its
 * script waits on its quest rather than walking a path, and the code that
 * leaves siege monsters be (elites, idles, Hunted) handles it on its own
 * where it needs to (roam.c, pact-infest.c).
 */
#define EM_YAMA_TSUKAMI 58
static inline int rf_em_is_siege(u32 em) { return em == 7 || em == 50 || em == 55; }
static inline int rf_monster_is_siege(const u8 *monster) { return rf_em_is_siege(monster[UNIT_TYPE]); }
/*
 * For a monster a chase brought to `hunter`'s area (elites, the Hunted pact),
 * once a frame: in the air over no floor, it's slid towards the hunter until
 * it's over some. Where its species doesn't go, the place it arrives at can
 * be off the floor, and the game then flies it up and down on that spot. Not
 * the Plesioths or Lavasioth, which leap out of water or lava and back in.
 * Online, each console slides its own copy, towards the party's first hunter
 * there.
 */
void rf_monster_to_floor(u8 *monster, const u8 *hunter);
/* A positive float's bits times (100 + percent) / 100, without an FPU. */
u32 rf_scale_float(u32 f, u32 percent);
/* A positive float's bits times 100 / (100 + percent), without an FPU. */
u32 rf_scale_float_inv(u32 f, u32 percent);

#endif
