/*
 * Guild perks' gates (part of guild.perks): the counts the tree's conditions
 * read, made real on a normal disc. On the design board's disc they're made
 * up (perks-chart.h); here they come from the save and the quest just
 * cleared.
 *
 * - The Guild Hunter Rank is the game's own: `quest_cleared` (found per disc,
 *   src/patches/perks-gates.ts) tests the save's cleared-quest bitfield at
 *   +0x4428. The EBOOT's HR routine is that test for eight urgent quests,
 *   highest first, 0-8, and its callers add 1, so the blob runs the same
 *   list.
 * - The Village Elder's key quests, by star: a star's urgent quest proves
 *   its key quests were done, so a cleared 5★ urgent is Village 5★. The
 *   urgents and their stars are data/quests/village.json's `urgent` rows.
 * - A monster's hunts are its lifetime counts in the save: captured at
 *   +0x44CC and slain at +0x46E8, u16 per emID, summed over the same
 *   monster and variants as the chart's hunt counter (hunt_species).
 *   Captured is every species' captures.
 * - Quests in an area, with no armor, and key quests are counted from now on
 *   in the save's Whetstone data, once per clear, at RF_HOOK_REWARDS (whose
 *   arg is the quest object). Its +0x68 points at the loaded header's
 *   +0x4C: quest type (bit 26 a key quest), quest ID u16 at +0x18, map u8 at
 *   +0x1C. The armor is the save's five records from +0x4CC (ID at +2); all
 *   zero means none. The Item Box is 1000 four-byte slots at +0x3428.
 *
 * The area counters count Guild (IDs 1-3999) and Village (10000-11999)
 * clears, day and night together, on the seven charted maps. The design
 * board keeps its own made-up box and counters.
 */
extern const u8 rf_gates_cleared[]; /* quest_cleared(save, id): 1 when quest `id` is cleared */
extern const u8 rf_perks_gates[];   /* 1 when this track found the game's code, else 0 */

/* The save's lifetime hunt counts, and its Item Box and equipped armour. */
#define GATE_SAVE_ARMOR 0x4cc
#define GATE_ARMOR_SLOTS 5

/* The quest object's header pointer and what the blob reads through it. */
#define GATE_QUEST_HEADER 0x68
#define GATE_QUEST_TYPE 0x00 /* the u32 at header + 0x4C, where the pointer leads */
#define GATE_QUEST_ID 0x18   /* header + 0x64 */
#define GATE_QUEST_MAP 0x1c  /* header + 0x68 */
#define GATE_KEY_QUEST (1u << 26)

/* The HR routine's urgent quests, lowest to highest (apps/blacksmith/src/lib/hunter-rank.ts). */
static const u16 gate_hr[] = {1104, 1201, 1218, 2120, 2201, 3009, 3103, 3228};
/* The Village star each urgent quest finishes; 6★ and 9★ have more than one. */
static const u16 gate_village[][2] = {
    {2, 10104}, {3, 10203}, {4, 10302}, {5, 10401}, {6, 10501}, {6, 10509},
    {7, 11005}, {8, 11107}, {9, 11201}, {9, 11225}, {9, 11226},
};
/* How many there are, without sizeof in the loops. */
#define GATE_HR_COUNT (sizeof gate_hr / sizeof gate_hr[0])
#define GATE_VILLAGE_COUNT (sizeof gate_village / sizeof gate_village[0])

static int gate_on(void) { return (u32)rf_perks_gates == 1; }

/* The game's own cleared-quest test. */
static u32 gate_cleared(u32 id) {
  return ((u32 (*)(u8 *, u32))rf_gates_cleared)(save, id);
}

/* HR 1-9: 2 + the highest urgent cleared, as the game works it out. */
static u32 guild_rank(void) {
  for (u32 k = GATE_HR_COUNT; k > 0; k--) {
    if (gate_cleared(gate_hr[k - 1])) return k + 1;
  }
  return 1;
}

/* The highest Village star whose key quests are done (its urgent cleared). */
static u32 village_stars(void) {
  u32 stars = 1;
  for (u32 k = 0; k < GATE_VILLAGE_COUNT; k++) {
    if (gate_village[k][0] > stars && gate_cleared(gate_village[k][1])) stars = gate_village[k][0];
  }
  return stars;
}

/* For a hunt's extra (rf.h): Hunter Rank 1-9, the Village stars 1-9 << 4; 0 if it can't be told.
 * Asked on a quest: the game's test is the EBOOT's, so it's there then. */
u32 rf_perks_progress(void) {
  if (!gate_on() || !save) return 0;
  return guild_rank() | village_stars() << 4;
}

/* A monster counter's hunts: its and its variants' captures plus kills. */
static u32 hunt_count(u32 what) {
  const u8 *row = hunt_species[what];
  u32 n = 0;
  for (u32 k = 0; k < HUNT_SPECIES; k++) {
    const u32 id = row[k];
    if (!id) continue;
    n += *(const u16 *)(save + SAVE_CAPTURED + id * 2);
    n += *(const u16 *)(save + SAVE_SLAIN + id * 2);
  }
  return n;
}

/* Every species' captures. */
static u32 captured_all(void) {
  u32 n = 0;
  for (u32 id = 0; id < EM_SPECIES; id++) n += *(const u16 *)(save + SAVE_CAPTURED + id * 2);
  return n;
}

/* Quest `what` in the Item Box: the total amount across its slots. */
static u32 deposit_count(u32 item) {
  if (!gate_on()) return 0;
  u32 n = 0;
  for (u32 k = 0; k < ITEM_BOX_SLOTS; k++) {
    const u16 *slot = (const u16 *)(save + SAVE_ITEM_BOX + k * 4);
    if (slot[0] == item) n += slot[1];
  }
  return n;
}

/* Takes `amount` of `item` from the Item Box, emptying slots it uses up. */
static void deposit_pay(u32 item, u32 amount) {
  for (u32 k = 0; k < ITEM_BOX_SLOTS && amount; k++) {
    u16 *slot = (u16 *)(save + SAVE_ITEM_BOX + k * 4);
    if (slot[0] != item) continue;
    const u32 take = slot[1] < amount ? slot[1] : amount;
    slot[1] = (u16)(slot[1] - take);
    amount -= take;
    if (!slot[1]) slot[0] = 0;
  }
}

/* No armor on: all five armor IDs are 0 (the weapon doesn't count). */
static int no_armor(void) {
  for (u32 n = 0; n < GATE_ARMOR_SLOTS; n++) {
    if (*(const u16 *)(save + GATE_SAVE_ARMOR + n * EQUIPMENT_BYTES + 2)) return 0;
  }
  return 1;
}

/* A quest's map as a charted area counter (CT_AREA_*), or -1 off the chart. */
static int area_of_map(u32 map) {
  switch (map) {
  case 2:
  case 16:
    return CT_AREA_FOREST;
  case 3:
  case 17:
    return CT_AREA_DESERT;
  case 4:
  case 18:
    return CT_AREA_SWAMP;
  case 5:
  case 19:
    return CT_AREA_VOLCANO;
  case 6:
  case 20:
    return CT_AREA_JUNGLE;
  case 11:
  case 21:
    return CT_AREA_SNOWY;
  case 30:
  case 31:
    return CT_AREA_GREAT_FOREST;
  default:
    return -1;
  }
}

/* Guild (1-3999) and Village (10000-11999) quests, the boards the chart counts. */
static int guild_or_village(u32 id) {
  return id && (id < 4000 || (id >= 10000 && id < 12000));
}

/* RF_HOOK_REWARDS: a clear, with the quest object; count it once. */
static void gates_rewards(u8 *quest) {
  if (!gate_on() || !save || !quest) return;
  const u8 *h = *(u8 *const *)(quest + GATE_QUEST_HEADER);
  if (!h) return;
  const u32 id = *(const u16 *)(h + GATE_QUEST_ID);
  if (guild_or_village(id)) {
    const int area = area_of_map(h[GATE_QUEST_MAP]);
    if (area >= 0) data->gate_area[area - CT_AREA_FOREST]++;
  }
  if (*(const u32 *)(h + GATE_QUEST_TYPE) & GATE_KEY_QUEST) data->gate_keyquest++;
  if (no_armor()) data->gate_naked++;
}

/*
 * A gate's real progress; 1 when this track knows the kind, else 0 (the
 * board's made-up counts, or another feature's gate).
 */
static int gates_progress(const gate_t *g, u32 *out) {
  if (!gate_on()) return 0;
  if (g->kind == G_HR) {
    *out = guild_rank();
    return 1;
  }
  if (g->kind == G_VILLAGE) {
    *out = village_stars();
    return 1;
  }
  if (g->kind != G_MILESTONE) return 0;
  if (g->what >= CT_HUNT_BULLDROME && g->what <= CT_HUNT_UKANLOS) {
    *out = hunt_count(g->what);
    return 1;
  }
  if (g->what == CT_HUNTS) { /* every hunt the counters count */
    u32 n = 0;
    for (u32 k = CT_HUNT_BULLDROME; k <= CT_HUNT_UKANLOS; k++) n += hunt_count(k);
    *out = n;
    return 1;
  }
  if (g->what == CT_CAPTURED) {
    *out = captured_all();
    return 1;
  }
  if (g->what >= CT_AREA_FOREST && g->what <= CT_AREA_GREAT_FOREST) {
    *out = data->gate_area[g->what - CT_AREA_FOREST];
    return 1;
  }
  if (g->what == CT_NAKED) {
    *out = data->gate_naked;
    return 1;
  }
  if (g->what == CT_KEYQUEST) {
    *out = data->gate_keyquest;
    return 1;
  }
  if (g->what == CT_PICKS) {
    *out = data->gate_picks;
    return 1;
  }
  if (g->what == CT_NETS) {
    *out = data->gate_nets;
    return 1;
  }
  if (g->what == CT_GATHERED) {
    *out = data->gate_gathered;
    return 1;
  }
  return 0;
}

/* This track builds no perk: it makes every track's gates count. */
static int gates_built(u32 p) {
  (void)p;
  return 0;
}
