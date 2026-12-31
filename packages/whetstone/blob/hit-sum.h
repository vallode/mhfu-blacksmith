/*
 * What the hit function works out after the point where, online, it stops on
 * a console that doesn't run the monster (RF_HOOK_HIT_ELSEWHERE): the runtime
 * goes on with it there (rf_on_hit_elsewhere). And Felyne Constructor's part
 * in it, which damage numbers need for a hit's element on either console.
 */
#ifndef RF_HIT_SUM_H
#define RF_HIT_SUM_H
#include "rf-util.h"
#include "soft-float.h"

/* kitchen_skill(hunter, skill): 1 if the meal gave it. 1 where src/patches/damage.ts didn't find it, 0 without damage numbers. */
__attribute__((weak)) extern const u8 rf_kitchen_skill[];

/*
 * Whether Felyne Constructor makes this hit ten times as strong: on breakable
 * rocks, by a hunter with the meal's skill. The checks are the game's (a
 * barrel bomb's blast has no attacker to ask); the game calls the skill check
 * before it looks at the unit, but the blob looks first, so the call is made
 * only on rocks. Never where the check wasn't found.
 */
static inline int rf_hit_constructor(const struct rf_hit *h) {
  return (u32)rf_kitchen_skill > 1 && h->hunter && (h->s6 & 0xff) == 1 && h->monster[UNIT_KIND] == 1 &&
         h->monster[UNIT_TYPE] == RF_EM_ROCKS &&
         (((u32 (*)(u8 *, u32))rf_kitchen_skill)(h->hunter, RF_KITCHEN_CONSTRUCTOR) & 0xff) == 1;
}

/*
 * Whether a monster this console doesn't run is still in its sleep's grace
 * (sleep-grace.c). MONSTER_STATUS_PAUSE is held up for that only on the
 * console that runs it. Weak: 0 without the feature.
 */
__attribute__((weak)) int rf_sleeps_through(const u8 *m);
/*
 * primer.c's, where it's linked: whether this hit was a coating's on a primed part, which builds
 * rf_primed_more more of its status. Asked by the hit's readers after primer.c.
 */
static inline s32 rf_primed_more(s32 status) { return (status + 1) / 3; } /* a third, to the nearest */
__attribute__((weak)) int rf_primed(const struct rf_hit *h);
/* Whether the game's hits find the monster's statuses paused, and one asleep takes no triple damage. */
static inline int rf_status_paused(const u8 *m) {
  return (s8)m[MONSTER_STATUS_PAUSE] > 0 || (rf_sleeps_through && rf_sleeps_through(m));
}

#define ATTACK_BY_MONSTER 0x0f /* u8: not 0 for a monster's attack */
#define ATTACK_POWER 0x1e      /* u8: a swing's motion value, affinity's roll in it */
#define ATTACK_KIND 0x1f       /* u8 */
#define KIND_FIXED 0x0b        /* takes its power off instead */
#define ATTACK_PERCENT 0x77    /* u8: a percentage of the power, 0 for all of it */
#define MONSTER_HELD 0x3cf     /* u8: what holds the monster, for the damage it takes */
#define HELD_ASLEEP 2          /* three times, once MONSTER_STATUS_PAUSE has run out */
#define HELD_3 3               /* and these a tenth more */
#define HELD_4 4

/*
 * The damage the hit function would go on to add to the part's, from where
 * it stopped: its sums (EU 0x09C448B0 to 0x09C44AC0) in the same order,
 * with the same rounding. The console that runs the monster works out the
 * same: the affinity in the attack's power comes from a number rolled with
 * the hunter's move and sent with it (+0x322).
 */
static inline s32 rf_damage_elsewhere(const struct rf_hit_elsewhere *e) {
  const struct rf_hit *h = &e->hit;
  const u8 *m = h->monster, *a = h->attack;
  const u32 power = a[ATTACK_POWER];
  s32 damage;
  if (a[ATTACK_KIND] == KIND_FIXED) {
    damage = -(s32)power;
  } else {
    u32 f = rf_float_n(power);
    if (a[ATTACK_PERCENT]) f = rf_mul_f(f, rf_div_n(a[ATTACK_PERCENT], 100));
    const u32 held = m[MONSTER_HELD];
    if (held == HELD_3 || held == HELD_4) f = rf_mul_f(f, 0x3f8ccccd); /* 1.1 */
    if (held == HELD_ASLEEP && !rf_status_paused(m)) f = rf_mul_f(f, 0x40400000); /* 3 */
    damage = (s16)rf_ftoi(rf_mul_f(e->attack, rf_mul_f(f, e->zone)));
  }
  if (a[ATTACK_BY_MONSTER] && m[UNIT_TYPE] != RF_EM_ROCKS) damage /= 4;
  if (!damage && power) damage = 1;
  damage = (s16)(damage + rf_ftoi(h->element));
  return rf_hit_constructor(h) ? (s16)(damage * 10) : damage;
}

#endif
