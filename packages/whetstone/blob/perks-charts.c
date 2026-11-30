/*
 * The area Charts and the Chart Room (included by perks.c).
 *
 * - An area Chart, while owned, draws the quest's minimap on its map, day or
 *   night, without the Map skill or a Map in the pouch: the map draw's
 *   has_map(_, hunter) call answers 1 for it.
 * - The Chart Room does the same in every Base Camp, whatever the map: the
 *   hunter's current stage is the map's stage list's first (a Base Camp is
 *   the map's first stage).
 *
 * The quest's map is the u32 at the stage manager's +0x284
 * (*(u32 *)rf_chart_stage_manager); the hunter's stage is his +0x29A. The
 * stage lists are game_sub's table, from the map draw's own read:
 * `lui $2,0x9ce; addiu $2,$2,0x470c` (EU 0x09CE470C) gives the map's
 * pointer at +map*8, and its first u16 is the Base Camp. EU and the JP
 * (FUC) disc have the same code (EU 0x08843654, JP 0x08843604), and
 * src/patches/perks-charts.ts finds both globals from it by signature, so
 * nothing is hard-coded per disc.
 *
 * The seven charted areas' day and night map IDs are game data
 * (data/strings/en.json), not addresses: Forest and Hills 2/16, Desert
 * 3/17, Swamp 4/18, Volcano 5/19, Jungle 6/20, Snowy Mountains 11/21 and
 * Great Forest 30/31.
 */
extern const u8 rf_perks_charts[];        /* 1 when the disc's stage manager was found, else 0 */
extern u8 *const rf_chart_stage_manager[]; /* the global holding the stage manager */
/* game_sub's stage-list table, at the map's pointer: {count, u16 *stages} per map. */
extern const u8 rf_chart_stage_lists[];

#define STAGE_MAP 0x284    /* the stage manager's quest map ID */
#define HUNTER_STAGE 0x29a /* the hunter's current stage ID */
#define MAPS 64            /* the stage list's entries; the game's map IDs are below 32 */

/* The seven charted areas, in CT_AREA_* order: their day and night map IDs. */
#define CHART_AREAS 7
static const u8 chart_maps[CHART_AREAS][2] = {
    {2, 16}, {3, 17}, {4, 18}, {5, 19}, {6, 20}, {11, 21}, {30, 31},
};

static int same(const char *a, const char *b) {
  while (*a && *a == *b) a++, b++;
  return *a == *b;
}
static int chart_room(u32 p) { return p != ROOT && same(perks[p].name, "Chart Room"); }
static int chart_area(u32 p) {
  const gate_t *g = &perks[p].gate[0];
  return p != ROOT && g->kind == G_MILESTONE && g->what >= CT_AREA_FOREST &&
         g->what <= CT_AREA_GREAT_FOREST && ends_with(perks[p].name, " Chart");
}
static int charts_built(u32 p) { return (u32)rf_perks_charts == 1 && (chart_room(p) || chart_area(p)); }

/* The quest's map, or 0 when the stage manager isn't up. */
static u32 quest_map(void) {
  u8 *manager = *rf_chart_stage_manager;
  return manager ? *(u32 *)(manager + STAGE_MAP) : 0;
}
/* The map's first stage, the Base Camp; 0xFFFF when it has none. */
static u16 map_camp(u32 map) {
  if (map == 0 || map >= MAPS) return 0xffff;
  u16 *stages = *(u16 **)(rf_chart_stage_lists + map * 8);
  return stages ? stages[0] : 0xffff;
}

/* The map draw's has_map call: 1 if it was ours, then handled only when a chart answers. */
static int charts_call(struct rf_menu *m, u32 site) {
  if (m->site != site + 1) return 0;
  if ((u32)rf_perks_charts == 1) {
    const u32 map = quest_map();
    for (u32 p = 1; p < PERKS && !m->handled; p++) {
      if (!owned(p)) continue;
      if (chart_area(p)) {
        const u32 row = perks[p].gate[0].what - CT_AREA_FOREST;
        const u8 *ids = chart_maps[row];
        if (ids[0] == map || ids[1] == map) {
          m->result = 1;
          m->handled = 1;
        }
      } else if (chart_room(p) && m->args[1]) {
        const u16 stage = *(u16 *)((u8 *)m->args[1] + HUNTER_STAGE);
        if (stage == map_camp(map)) {
          m->result = 1;
          m->handled = 1;
        }
      }
    }
  }
  return 1;
}
