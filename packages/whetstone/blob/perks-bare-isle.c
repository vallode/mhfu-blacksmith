/*
 * Guild perks, Bare Isle: hunting with no armor at all (a weapon is fine).
 * While the five armor slots are empty:
 *
 * - Light Feet: the skill Runner (activation 0xA8).
 * - Nothing to Lose: Adrenaline +1 (0xA3).
 * - Bare Instinct: Evade +2 (0xA2).
 * - Skin and Bone: a true Evade +3: Evade +2's six extra frames of the
 *   roll's invincibility plus the two the step from +1 to +2 adds, eight.
 *
 * What it found (src/patches/perks-bare-isle.ts):
 *
 * - The hunter's armor is five 12-byte records at +0x4F4, each piece's ID a
 *   u16 at +2; 0 is an empty slot. The roll's invincibility is the u16 at
 *   +0x35E.
 * - has_skill(hunter, skill) is the game's own check for an active skill
 *   (EU 0x088D6A1C). Its callers ask 0xA8 in the stamina code, 0xA3 in the
 *   potential code and 0xA2 in the roll's code. Answering 1 there is the
 *   grant, and every caller agrees because none read the skill list itself.
 * - The roll's code (EU 0x09A8B618) sets +0x35E to the base it is given plus
 *   6 for Evade +2, 4 for Evade +1, 0 without. It's called with 0x10 or 6.
 *
 * Hooks: the menu hook's calls (rf_perks_bare_isle_site): the has_skill
 * calls for those three skills, answered 1 for an owned perk when the
 * hunter is unarmored, and the calls to the roll's code, made first, then
 * the timer raised to base + 8 for Skin and Bone.
 */
#include "rf.h"

/* Found per disc (src/patches/perks-bare-isle.ts); weak, 0, in a build without them. */
extern const u8 rf_perks_bare_isle[] __attribute__((weak));        /* 1 when found, else 0 */
extern const u8 rf_perks_bare_isle_site[] __attribute__((weak));   /* the first of our calls */
extern const u8 rf_perks_bare_isle_skills[] __attribute__((weak)); /* how many has_skill calls */
extern const u8 rf_perks_bare_isle_rolls[] __attribute__((weak));  /* then the roll code's calls */
extern const u8 rf_has_skill[] __attribute__((weak));              /* has_skill(hunter, skill) */
extern const u8 rf_roll[] __attribute__((weak));                   /* roll invincibility(hunter, base) */

/* The hunter's armor (records at +0x4F4) and the roll's timer (+0x35E). */
#define HUNTER_ARMOR 0x4f4
#define ARMOR_SLOTS 5
#define RECORD 12
#define ARMOR_ID 2
#define HUNTER_IFRAMES 0x35e

/* The activation IDs (the EBOOT's table; data/strings' skill_activation). */
#define SKILL_RUNNER 0xa8
#define SKILL_ADRENALINE 0xa3
#define SKILL_EVADE_2 0xa2
/* Evade +2's six frames plus the step from +1 to +2 (+2): a true +3. */
#define EVADE_3_BONUS 8

static u8 light_feet, nothing_to_lose, bare_instinct, skin_and_bone;
static u8 named;

/* The perks' places in the tree, by name. */
static void bare_isle_names(void) {
  if (named) return;
  for (u32 p = 1; p < PERKS; p++) {
    if (ends_with(perks[p].name, "Light Feet")) light_feet = (u8)p;
    else if (ends_with(perks[p].name, "Nothing to Lose")) nothing_to_lose = (u8)p;
    else if (ends_with(perks[p].name, "Bare Instinct")) bare_instinct = (u8)p;
    else if (ends_with(perks[p].name, "Skin and Bone")) skin_and_bone = (u8)p;
  }
  named = 1;
}
static int bare_isle_owns(u8 p) { return p && owned(p); }

static int bare_isle_built(u32 p) {
  if ((u32)rf_perks_bare_isle != 1) return 0;
  bare_isle_names();
  return p == light_feet || p == nothing_to_lose || p == bare_instinct || p == skin_and_bone;
}

/* No armor in any of the five slots; the weapon (record 5) doesn't matter. */
static int unarmored(u8 *hunter) {
  for (u32 n = 0; n < ARMOR_SLOTS; n++) {
    if (*(const u16 *)(hunter + HUNTER_ARMOR + n * RECORD + ARMOR_ID)) return 0;
  }
  return 1;
}

/* Our calls of hook 8: whether it handled this one. */
static int bare_isle_call(struct rf_menu *m) {
  if ((u32)rf_perks_bare_isle != 1) return 0;
  u8 *hunter = (u8 *)m->args[0];
  if (!hunter) return 0;
  const u32 first = (u32)rf_perks_bare_isle_site;
  const u32 skills = (u32)rf_perks_bare_isle_skills;
  const u32 rolls = (u32)rf_perks_bare_isle_rolls;
  if (m->site >= first && m->site < first + skills) {
    if (m->game != rf_has_skill || !unarmored(hunter)) return 0;
    bare_isle_names();
    const u32 skill = m->args[1];
    int yes = 0;
    if (skill == SKILL_RUNNER) yes = bare_isle_owns(light_feet);
    else if (skill == SKILL_ADRENALINE) yes = bare_isle_owns(nothing_to_lose);
    else if (skill == SKILL_EVADE_2)
      yes = bare_isle_owns(bare_instinct) || bare_isle_owns(skin_and_bone);
    if (!yes) return 0;
    m->result = 1;
    m->handled = 1;
    return 1;
  }
  if (m->site >= first + skills && m->site < first + skills + rolls) {
    if (m->game != rf_roll) return 0;
    m->result = (s32)rf_call8(m->game, m->args[0], m->args[1], m->args[2], m->args[3], 0, 0, 0, 0);
    m->handled = 1;
    bare_isle_names();
    if (unarmored(hunter) && bare_isle_owns(skin_and_bone)) {
      *(u16 *)(hunter + HUNTER_IFRAMES) = (u16)(m->args[1] + EVADE_3_BONUS);
    }
    return 1;
  }
  return 0;
}
