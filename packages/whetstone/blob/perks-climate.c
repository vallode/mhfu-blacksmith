/*
 * The climate perks: Desert Native, Volcano Native and Snowy Mountains Native.
 * While one is owned, its map has no heat or cold: no health drain, no
 * stamina drop, and no drink needed.
 *
 * What the game does (EU and JP, the same code at other addresses): the
 * hunter's +0x55C is the area's climate class, +0x67C its current strength
 * and +0x67D the strength a drink gave it. The per-map climate handlers in
 * game_task (EU 0x09BB4E18, by hunter+0x299) set the class and compare the
 * current strength with the target, then pick the climate action; with the
 * current strength 0 the handlers take their neutral exit and pick no
 * action (EU 0x09BB3F00 and 0x09BA3F0C both skip on it). So for an owned
 * Native, each HUD frame puts the class and both strengths back to 0: the
 * next frame's handlers find the area neutral, whatever they wrote.
 *
 * Native only: the Acclimation perks (a drink lasts twice as long) are not
 * built. The game's drink field looks like the pouch slot's item count
 * (EU 0x088D809C copies the slot's +2), and where the protection actually
 * counts down was not found; doubling the wrong field would not lengthen a
 * drink. A savestate standing in the Volcano with a Cool Drink active would
 * settle it.
 *
 * The map is the stage manager's u32 at +0x284 (EU *0x09A4F060, found by
 * signature on both discs); its manager global is rf_stage. The HUD's
 * hunter is at +0x530. The HUD hook runs every quest frame, after the play
 * update, so the handlers see the zeroed fields on their next run.
 */
extern const u8 rf_perks_climate[] __attribute__((weak)); /* 1 when this disc's stage manager was found */
extern u8 *const rf_stage[] __attribute__((weak));        /* the global holding the stage manager */

#define STAGE_MAP 0x284
#define HUD_HUNTER 0x530
#define CLIMATE_CLASS 0x55c
#define CLIMATE_CURRENT 0x67c
#define CLIMATE_TARGET 0x67d

/* A Native perk: one of the charted hot or cold areas, its name. */
static int climate_native(u32 p) {
  const gate_t *g = &perks[p].gate[0];
  return p != ROOT && g->kind == G_MILESTONE &&
         (g->what == CT_AREA_DESERT || g->what == CT_AREA_VOLCANO || g->what == CT_AREA_SNOWY) &&
         ends_with(perks[p].name, " Native");
}
/* Built only when the stage manager was found on this disc. */
static int climate_built(u32 p) { return (u32)rf_perks_climate == 1 && climate_native(p); }

/* The climate area a quest map belongs to, or -1 (day and night are separate IDs). */
static int climate_area(u32 map) {
  switch (map) {
    case 3:
    case 17:
      return CT_AREA_DESERT;
    case 5:
    case 19:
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
  for (u32 p = 1; p < PERKS; p++) {
    if (climate_native(p) && owned(p) && perks[p].gate[0].what == area) return 1;
  }
  return 0;
}

/* Every quest frame, after the gauges: put an owned Native's area back to neutral. */
static void climate_frame(u8 *hud) {
  if (!save || !hud || (u32)rf_perks_climate != 1) return;
  u8 *manager = *rf_stage;
  if (!manager) return;
  if (!climate_native_here(*(u32 *)(manager + STAGE_MAP))) return;
  u8 *hunter = *(u8 **)(hud + HUD_HUNTER);
  if (!hunter) return;
  hunter[CLIMATE_CLASS] = 0;
  hunter[CLIMATE_CURRENT] = 0;
  hunter[CLIMATE_TARGET] = 0;
}

void climate_init(void) { rf_on(RF_HOOK_HUD, climate_frame); }
