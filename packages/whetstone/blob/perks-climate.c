/*
 * The climate perks: Desert Native, Volcano Native and Snowy Mountains Native.
 * While one is owned, its map has no heat or cold: no health drain in the
 * heat, no faster stamina loss in the cold, red health recovers, and no drink
 * is needed.
 *
 * What the game does (EU game_task; the other discs have the same code at
 * other addresses, found by src/patches/perks-climate.ts):
 * - Each area has a climate: the byte at +0x3C of the record the stage's
 *   area object returns (vtable +0x28 of **0x09A4F060). 1 is mild heat (the
 *   Desert by day), 2 strong heat (the Volcano), 3 mild cold (the Desert by
 *   night, the Snowy Mountains), 4 strong cold (the peak); 0 none.
 * - Heat (EU 0x09A6D7F0): in heat, with no Cool Drink running (hunter+0x624)
 *   and no Heat Cancel, the hunter's +0x696 counts down, and each time it
 *   runs out 0x09A6CF70 takes 1 health. The red part of the health bar
 *   doesn't recover in heat either (EU 0x09A697B0).
 * - Cold (EU 0x09A69F50): in cold, with no Hot Drink running (hunter+0x626)
 *   and no Cold Elimination, the stamina timer +0x632 counts down faster, so
 *   the maximum stamina falls sooner.
 * - Every one of those checks, and the sweating and shivering motions, asks
 *   has_skill(hunter, 0x7B) (Heat Cancel [Hi]: no heat anywhere) or
 *   has_skill(hunter, 0x7F) (Cold Elimination [Hi]: no cold anywhere), with
 *   the skill in the call's delay slot.
 * - The HUD tints the health gauge in heat and the stamina gauge in cold
 *   (EBOOT 0x08840C24 and 0x08840F30) unless skill_of_tree(hunter, 0x30)
 *   (Heat Res: the hunter's activation of that tree, EU 0x088D6AC8) is 0x7B,
 *   or skill_of_tree(hunter, 0x31) (Cold Res) is 0x7F.
 *
 * So for the local hunter on an owned Native's map, the has_skill calls
 * answer 1 and the skill_of_tree calls the [Hi] activation: the game treats
 * the hunter as carrying the [Hi] skill there, heat or cold (the Desert's
 * night is cold). Elsewhere the game's own functions run.
 *
 * The map is the stage manager's u32 at +0x284 (EU *0x09A4F060), found by
 * signature on every disc; its manager global is rf_stage.
 */
extern const u8 rf_perks_climate[] __attribute__((weak));       /* 1 when the calls were found */
extern const u8 rf_perks_climate_site[] __attribute__((weak));  /* the first call's site */
extern const u8 rf_perks_climate_calls[] __attribute__((weak)); /* how many calls */
extern u8 *const rf_stage[] __attribute__((weak)); /* the global holding the stage manager */

#define SKILL_HEAT_CANCEL 0x7b /* Heat Cancel [Hi] */
#define SKILL_COLD_CANCEL 0x7f /* Cold Elimination [Hi] */
#define TREE_HEAT_RES 0x30
#define TREE_COLD_RES 0x31

/* A Native perk: one of the charted hot or cold areas, its name. */
static int climate_native(u32 p) {
  const gate_t *g = &perks[p].gate[0];
  return p != ROOT && g->kind == G_MILESTONE &&
         (g->what == CT_AREA_DESERT || g->what == CT_AREA_VOLCANO || g->what == CT_AREA_SNOWY) &&
         in_track(p, NATIVE);
}
/* Built only when this disc's skill checks and stage manager were found. */
static int climate_built(u32 p) { return (u32)rf_perks_climate == 1 && climate_native(p); }

/* The climate area a quest map belongs to, or -1 (day and night are separate IDs). */
static int climate_area(u32 map) {
  switch (map) {
    case 3:
    case 17:
    case 27: /* Old Desert */
      return CT_AREA_DESERT;
    case 5:
    case 19:
    case 29: /* Old Volcano */
      return CT_AREA_VOLCANO;
    case 11:
    case 21:
    case 23: /* Snowy Mountains Peak */
      return CT_AREA_SNOWY;
    default:
      return -1;
  }
}

/* Whether an owned Native perk covers the quest's map. */
static int climate_native_here(u32 map) {
  const int area = climate_area(map);
  if (area < 0) return 0;
  for (u32 p = track_first(NATIVE); p; p = track_next[p]) {
    if (climate_native(p) && owned(p) && perks[p].gate[0].what == area) return 1;
  }
  return 0;
}

/* What a hooked call answers on a Native's map: has_skill 1, skill_of_tree the [Hi] activation. */
static s32 climate_answer(u32 asked) {
  switch (asked) {
    case SKILL_HEAT_CANCEL:
    case SKILL_COLD_CANCEL:
      return 1;
    case TREE_HEAT_RES:
      return SKILL_HEAT_CANCEL;
    case TREE_COLD_RES:
      return SKILL_COLD_CANCEL;
    default:
      return -1;
  }
}

/* Hook 8's calls: the game's heat and cold skill checks. */
static int climate_call(struct rf_menu *m) {
  if ((u32)rf_perks_climate != 1) return 0;
  const u32 first = (u32)rf_perks_climate_site;
  if (m->site < first || m->site >= first + (u32)rf_perks_climate_calls) return 0;
  const s32 answer = climate_answer(m->args[1]);
  if (answer < 0) return 0;
  const u8 *hunter = (const u8 *)m->args[0];
  if (!save || !hunter || *(const u16 *)(hunter + HUNTER_INDEX) != save[SAVE_HUNTER]) return 0;
  const u8 *manager = *rf_stage;
  if (!manager || !climate_native_here(*(const u32 *)(manager + STAGE_MAP))) return 0;
  m->result = answer;
  m->handled = 1;
  return 1;
}
