/*
 * Guild perk Mithridatism (guild.perks): immunity to poison in the Swamp
 * (maps 4 day and 18 night), via the Poison Negated skill (activation 0x0B).
 *
 * What it found (src/patches/perks-mithridatism.ts):
 * - has_skill(hunter, skill) is the game's own check for an active armor
 *   skill (EU 0x088D6A1C). Callers asking for Poison Negated (0x0B) pass it
 *   in the call's delay slot (li $a1, 0x0B).
 * - The quest's map is the stage manager's u32 at +0x284 (Swamp day 4,
 *   night 18), read through the stage manager global from perks-climate.ts.
 *
 * Hooks: hook 8's calls (rf_perks_mithridatism_site, count
 * rf_perks_mithridatism_calls) are the game's has_skill(hunter, 0x0B) calls.
 * When Mithridatism is owned and the quest is in the Swamp, those calls
 * return 1; otherwise hook 8 runs the game's own has_skill.
 */
#include "rf.h"

extern const u8 rf_perks_mithridatism[] __attribute__((weak));
extern const u8 rf_perks_mithridatism_site[] __attribute__((weak));
extern const u8 rf_perks_mithridatism_calls[] __attribute__((weak));
extern u8 *const rf_perks_mithridatism_stage[] __attribute__((weak));

#define MITHRIDATISM_STAGE_MAP 0x284
#define SKILL_POISON_NEGATED 0x0b

static int mithridatism_perk(u32 p) {
  const char *a = perks[p].name, *b = "Mithridatism";
  while (*a && *a == *b) a++, b++;
  return *a == *b;
}

static int mithridatism_built(u32 p) {
  return (u32)rf_perks_mithridatism == 1 && mithridatism_perk(p);
}

static int mithridatism_in_swamp(void) {
  if ((u32)rf_perks_mithridatism_stage == 0) return 0;
  u8 *manager = *rf_perks_mithridatism_stage;
  if (!manager) return 0;
  const u32 map = *(const u32 *)(manager + MITHRIDATISM_STAGE_MAP);
  return map == 4 || map == 18;
}

/* Hook 8's calls: Poison Negated checks while Mithridatism is owned in the Swamp. */
static int mithridatism_call(struct rf_menu *m) {
  if ((u32)rf_perks_mithridatism != 1) return 0;
  const u32 first = (u32)rf_perks_mithridatism_site;
  const u32 count = (u32)rf_perks_mithridatism_calls;
  if (m->site < first || m->site >= first + count) return 0;
  if (!save || !data || !data->mithridatism) return 0;
  if (m->args[1] != SKILL_POISON_NEGATED) return 0;
  if (!mithridatism_in_swamp()) return 0;
  m->result = 1;
  m->handled = 1;
  return 1;
}
