/*
 * Guild perks: the Tactician's bombs and combining (the tactician-items
 * track). Included by perks.c.
 *
 * - Tactician: Flash Bombs and Sonic Bombs always combine. combine() asks its
 *   rate function for the recipe's chance, then rolls (rand16 mod 100) <
 *   rate. An owned Tactician answers the rate call with 100 when the two
 *   ingredients are a Flash Bomb's (63 and 252) or a Sonic Bomb's (35 and
 *   266) from data/combinations.json; every other pair makes the game's call
 *   as it was.
 * - Demolitionist: barrel bombs hit harder. The bomb spawner asks
 *   has_skill(hunter, 0x45) (Bombardier) before it scales the bomb's power
 *   (+0x1E) by 1.5 and, at a second check, sets its Bombardier flag (+0x8A).
 *   An owned Demolitionist answers 1 at both, so bombs are scaled as if the
 *   armor skill were worn; the game's own check runs once, so the two don't
 *   stack. It is 1.5x, the same multiplier as Bombardier, but it costs no
 *   armor slots.
 *
 * The other tactician perks aren't built: Weighted Knives' projectile row
 * isn't mapped, Remote Detonation's fuse isn't proven, and Quick Trapper's
 * action id (+0x694) is unknown.
 *
 * Hooks: hook 8's calls (perks.c hands them over as `tactician_items_call`):
 * the rate call in combine() and the spawner's two Bombardier checks, found
 * per disc in src/patches/perks-tactician-items.ts.
 */
#include "rf.h"

/* Found per disc (src/patches/perks-tactician-items.ts). */
extern const u8 rf_perks_tactician_items[] __attribute__((weak)); /* 1 when any of its calls is on the disc */
extern const u8 rf_perks_tactician_items_tactician[] __attribute__((weak)); /* 1 when its call is */
extern const u8 rf_perks_tactician_items_bombs[] __attribute__((weak)); /* 1 when its calls are */
extern const u8 rf_perks_tactician_items_site[];        /* the first call's site */
extern const u8 rf_perks_tactician_items_tactician_site[];
extern const u8 rf_perks_tactician_items_bombs_site[];
extern const u8 rf_perks_tactician_items_bombs_flag_site[];

/* The Flash Bomb's and Sonic Bomb's ingredients (data/combinations.json). */
#define FLASH_1 63
#define FLASH_2 252
#define SONIC_1 35
#define SONIC_2 266
/* combine()'s rate is a signed byte and success is (rand16 mod 100) < rate. */
#define ALWAYS 100

static int tactician_items_named(u32 p, const char *name) {
  const char *s = perks[p].name;
  while (*s && *s == *name) s++, name++;
  return *s == 0 && *name == 0;
}

static int tactician_items_owned(const char *name) {
  for (u32 p = 1; p < PERKS; p++) {
    if (owned(p) && tactician_items_named(p, name)) return 1;
  }
  return 0;
}

static int tactician_items_built(u32 p) {
  if (!(u32)rf_perks_tactician_items) return 0;
  if (tactician_items_named(p, "Tactician")) return (u32)rf_perks_tactician_items_tactician != 0;
  if (tactician_items_named(p, "Demolitionist")) return (u32)rf_perks_tactician_items_bombs != 0;
  return 0;
}

/* Whether `a` and `b` are a recipe's two ingredients, either way round. */
static int tactician_items_pair(u32 a, u32 b, u32 x, u32 y) {
  return (a == x && b == y) || (a == y && b == x);
}

/* Handles the track's calls; 1 when it answered in place of the game's. */
static int tactician_items_call(struct rf_menu *m) {
  if (m->site == (u32)rf_perks_tactician_items_tactician_site) {
    if (!tactician_items_owned("Tactician")) return 0;
    const u32 a = m->args[1], b = m->args[2];
    if (!tactician_items_pair(a, b, FLASH_1, FLASH_2) &&
        !tactician_items_pair(a, b, SONIC_1, SONIC_2))
      return 0;
    m->result = ALWAYS;
    m->handled = 1;
    return 1;
  }
  if (m->site == (u32)rf_perks_tactician_items_bombs_site ||
      m->site == (u32)rf_perks_tactician_items_bombs_flag_site) {
    if (!tactician_items_owned("Demolitionist")) return 0;
    m->result = 1;
    m->handled = 1;
    return 1;
  }
  return 0;
}
