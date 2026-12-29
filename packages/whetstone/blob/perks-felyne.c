/*
 * Guild perks: the Felyne island (part of guild.perks, found in
 * src/patches/perks-felyne.ts). Kitchen Hand is its hub; the chef route runs
 * west of it, the comrade route south-west. Its perks are owned by their bit in
 * the save's felyne_perks, by name (the list below), not by their place in the
 * chart.
 *
 * Three parts, each found on its own (`rf_perks_felyne`, `rf_felyne_comrade`,
 * `rf_felyne_kitchen`), their calls in that order from rf_perks_felyne_site:
 *
 * The first part (three calls):
 * - The Kitchen's three steps make a meal's Felyne skills trigger more often.
 *   The game rolls each working chef once: chance = base * level multiplier,
 *   and the skill triggers when chance >= rand() % 10000. We answer that
 *   rand() with a roll under 10000 / scale: 6666 for Kitchen Hand (x1.5),
 *   5000 for Sous Chef (x2), 0 for Head Chef (always).
 * - Comrade Attack Up and Defense Up answer the comrade's stat refresh's
 *   has_skill(owner, 0xC0 / 0xC1) with 1: the hunter's armor skills of those
 *   names, which give the comrade +40 attack and +60 defense.
 *
 * The comrade (three calls, all in game_task):
 * - The comrade's init gets the first Active comrade going on the quest from
 *   `record(save)`; its learned skills are a bitset at the record's +0x34
 *   (bit n = the game's skill n), which the init copies and the game tests
 *   from then on. We give the init a copy of the record with the skills
 *   owned perks grant ORed in: Health Up (Thick Fur), Affinity Attack (Sharp
 *   Claws), Hyperdrive, Bomb Strength Up (Blast Paws), Large Barrel-Bomb (Big
 *   Barrel), Element Attack Up, Abn Status Atk Up (Abnormal Status Up),
 *   Rob 'em Blind (Sticky Paws, Cat Burglar) and the faint recovery skill
 *   (Comrade's Bell, bit 0x20), which makes the comrade's faint heal timer
 *   tick every 14 frames instead of 20. Rob 'em Blind's steal is rolled
 *   at the quest's end against two EBOOT tables of chances by Fondness tier;
 *   we write them doubled (up to 90%) for Cat Burglar, or back as the disc
 *   has them, at the init and each quest frame.
 * - A perk whose skill the comrade has learned itself stacks: the init's
 *   record fetch has the comrade's unit in $s0, so each unit's own skills
 *   the perks would grant are noted, and get a second helping (felyne_frame,
 *   felyne_hit, the element call below; the numbers are by the code).
 * - The comrade's attack asks `element(comrade, &type, &value)`, which gives
 *   the first element or status skill learned (elements before statuses).
 *   Elemental Claws and Status Claws make that call with only the chosen
 *   skill's bit set (and put the comrade's bits back after): the element the
 *   target's targeted part is weakest to (its hitzone's fire, water, thunder,
 *   ice and dragon), or the status it is furthest from resisting (threshold -
 *   buildup, skipping one it's immune to or under). With both, the comrade's
 *   hits take turns. Partner in Arms gives the comrade your weapon's element,
 *   or its status, from the game's weapon-attribute getter, instead.
 * - Drill Sergeant: the post-quest comrade update trains the comrades at home.
 *   We note each one's XP (+0x26, up to 10000) and Comrade Points (+0x30, up
 *   to 9999), make the call, add what it gained again, and run the game's
 *   level-ups and unlocks by level again so the extra counts now.
 *
 * The Kitchen (two calls, and tables in game_sub rewritten while it's loaded):
 * - The meal's XP: `xp(kitchen, chef, 10)` once per working chef. Fast
 *   Learners asks for twice that. The call for the first working chef counts
 *   a meal eaten (the chef route's gate).
 * - At a quest's end the game clears the meal (its boosts, skills and the
 *   has-eaten flag). Leftovers skips that once per meal, so the meal lasts a
 *   second quest, and Second Helpings twice, so it lasts a third; the Kitchen
 *   stays closed until it's cleared.
 * - Full Pantry: the ingredients on offer by the first chef's level are a
 *   byte table; we write 16 in each. Better BBQ: a chef's gift is picked from a
 *   row of 12, by its BBQ skill and level; we move every row two better.
 *   Banquet: each meal's two boosts become the best that boost reaches in its
 *   tier (chefs working), its downs too. Each frame game_sub is loaded (its
 *   menu's first words are there) the three tables are written as owned
 *   perks want them, or back from the disc's own (rf_kitchen_*_disc).
 */
extern const u8 rf_perks_felyne_site[]; /* our first call's site */
extern const u8 rf_perks_felyne[];      /* 1 when the first part's code was found */
extern const u8 rf_felyne_comrade[];    /* 1 when the comrade's was */
extern const u8 rf_felyne_kitchen[];    /* 1 when the Kitchen's was */
/* The comrade's (found with rf_felyne_comrade). */
extern u32 rf_felyne_rob[];             /* Rob 'em Blind's chances: two u32[6], by Fondness tier */
extern const u32 rf_felyne_rob_disc[] __attribute__((weak)); /* and as the disc has them */
extern const u8 rf_felyne_weapon[];     /* attribute(hunter, kind): the weapon's, in tenths */
extern const u8 rf_felyne_level_up[];   /* level_up(): every comrade's level from its XP */
extern const u8 rf_felyne_unlock[];     /* unlock(update): skills unlocked by level */
extern u8 *const rf_felyne_monsters[];  /* the global holding the monster manager */
extern const u8 rf_felyne_chunks[];     /* the monsters' data chunks, by species */
/* The Kitchen's (found with rf_felyne_kitchen), in game_sub. */
extern u8 rf_kitchen_menu[];            /* the meal menu, to tell game_sub is loaded */
extern const u8 rf_kitchen_menu_0[];    /* its first two words */
extern const u8 rf_kitchen_menu_1[];
extern u8 rf_kitchen_pantry[];          /* ingredients on offer by the first chef's level: u8[9] */
extern u8 rf_kitchen_gifts[];           /* the gifts: 12 rows of 16 (u16 item, s16 count) */
extern u8 rf_kitchen_meals[];           /* the meals: 5 tiers x 28 x {type, value, type, value, u16} */
extern const u8 rf_kitchen_pantry_disc[] __attribute__((weak)); /* and as the disc has them */
extern const u8 rf_kitchen_gifts_disc[] __attribute__((weak));
extern const u8 rf_kitchen_meals_disc[] __attribute__((weak));

/* The Kitchen perks' scale: 1.5, 2, always. */
enum { KITCHEN_HAND = 1, SOUS_CHEF, HEAD_CHEF };

/* The save: the chefs and the comrades (records of 0x70), and the meal eaten. */
#define CHEF_MAX_LEVEL 9
#define COMRADES 13
#define ACTIVE_COMRADES 3 /* the Active Roster: the first records */
#define COMRADE_ALONG 0x02  /* +0: the comrade goes on the quest */
#define COMRADE_LEVEL 0x16  /* level - 1, 0-19 */
#define COMRADE_XP 0x26     /* u16, up to 10000 */
#define COMRADE_POINTS 0x30 /* u32, up to 9999 */
#define COMRADE_SKILLS 0x34 /* u32: skills 0-31 learned */
#define SAVE_EATEN 0x69936  /* 1 once a meal is eaten, until it's cleared */
/* The comrade in a quest: its target and the targeted hitbox (CM_SKILLS and CM_OWNER: game.h). */
#define CM_TARGET 0x1218 /* s16: the target's +0x4AC, -1 for none */
#define CM_HITBOX 0x121c /* its collision record; the hitzone part is the s16 at +4 */
#define CS_KINDS (0xffu << CS_FIRE) /* the element and status bits */
#define ATTACK_ELEMENTS 0x10 /* the attack's type: statuses 1, 2, 4; elements from 0x10 */
/* The monster: its id, species, hitzone table, statuses (threshold, buildup) and those active. */
#define MONSTER_ID 0x4ac
#define ZONE_ROW 10 /* bytes 4-8: fire, water, ice, thunder, dragon */
#define MONSTER_STATUSES 0x522

static int felyne_same(const char *a, const char *b) {
  while (*a && *a == *b) a++, b++;
  return *a == *b;
}

/*
 * The island's perks, by their bit in the save's felyne_perks: append-only, since a bit is a
 * perk owned. Their places in the chart can move: a perk is found by its name.
 */
enum {
  FP_KITCHEN_HAND, FP_BELL, FP_ATTACK, FP_DEFENSE, FP_SOUS_CHEF, FP_HEAD_CHEF, FP_FAST_LEARNERS,
  FP_BBQ, FP_LEFTOVERS, FP_PANTRY, FP_BANQUET, FP_DRILL, FP_SHARP_CLAWS, FP_ELEMENTAL_CLAWS,
  FP_ELEMENT_UP, FP_STATUS_CLAWS, FP_STATUS_UP, FP_PARTNER, FP_THICK_FUR, FP_HYPERDRIVE,
  FP_STICKY_PAWS, FP_CAT_BURGLAR, FP_BLAST_PAWS, FP_BIG_BARREL, FP_SECOND_HELPINGS, FP_WATCHFUL,
  FP_SECOND_COMRADE, FELYNE_PERKS
};
_Static_assert(FELYNE_PERKS <= 32, "felyne_perks is a u32");
static const char *const felyne_names[FELYNE_PERKS] = {
    [FP_KITCHEN_HAND] = "Kitchen Hand",       [FP_BELL] = "Comrade's Bell",
    [FP_ATTACK] = "Comrade Attack Up",        [FP_DEFENSE] = "Comrade Defense Up",
    [FP_SOUS_CHEF] = "Sous Chef",             [FP_HEAD_CHEF] = "Head Chef",
    [FP_FAST_LEARNERS] = "Fast Learners",     [FP_BBQ] = "Better BBQ",
    [FP_LEFTOVERS] = "Leftovers",             [FP_PANTRY] = "Full Pantry",
    [FP_BANQUET] = "Banquet",                 [FP_DRILL] = "Drill Sergeant",
    [FP_SHARP_CLAWS] = "Sharp Claws",         [FP_ELEMENTAL_CLAWS] = "Elemental Claws",
    [FP_ELEMENT_UP] = "Element Attack Up",    [FP_STATUS_CLAWS] = "Status Claws",
    [FP_STATUS_UP] = "Abnormal Status Up",    [FP_PARTNER] = "Partner in Arms",
    [FP_THICK_FUR] = "Thick Fur",             [FP_HYPERDRIVE] = "Hyperdrive",
    [FP_STICKY_PAWS] = "Sticky Paws",         [FP_CAT_BURGLAR] = "Cat Burglar",
    [FP_BLAST_PAWS] = "Blast Paws",           [FP_BIG_BARREL] = "Big Barrel",
    [FP_SECOND_HELPINGS] = "Second Helpings", [FP_WATCHFUL] = "Watchful Eye",
    [FP_SECOND_COMRADE] = "Second Comrade",
};
/*
 * Before the island had its own bits, its first six perks were bits in `perks` at their places
 * in the chart then; they move to felyne_perks once. Kitchen Hand is the island's hub now (the
 * Comrade's Bell was), so owning any of them owns it too.
 */
static const struct {
  u16 place;
  u8 bit;
} felyne_old[] = {
    {5, FP_BELL},          {225, FP_ATTACK},    {226, FP_DEFENSE},
    {227, FP_KITCHEN_HAND}, {228, FP_SOUS_CHEF}, {229, FP_HEAD_CHEF},
};
static void felyne_move(void) {
  if (data->felyne_moved) return;
  data->felyne_moved = 1;
  u32 bits = 0;
  for (u32 k = 0; k < sizeof felyne_old / sizeof felyne_old[0]; k++) {
    const u32 p = felyne_old[k].place;
    if (!((data->perks[p >> 5] >> (p & 31)) & 1)) continue;
    data->perks[p >> 5] &= ~(1u << (p & 31));
    bits |= 1u << felyne_old[k].bit;
  }
  if (bits) bits |= 1u << FP_KITCHEN_HAND;
  data->felyne_perks |= bits;
}
/* Each place's bit (-1 for a perk off the island), worked out from the names once. */
static s8 felyne_at[PERKS];
static u8 felyne_mapped;
static s32 felyne_perk(u32 p) {
  if (p == ROOT || p >= PERKS) return -1;
  if (!felyne_mapped) {
    felyne_mapped = 1;
    for (u32 q = 0; q < PERKS; q++) {
      felyne_at[q] = -1;
      for (u32 k = 0; k < FELYNE_PERKS; k++) {
        if (q != ROOT && felyne_same(perks[q].name, felyne_names[k])) felyne_at[q] = (s8)k;
      }
    }
  }
  felyne_move();
  return felyne_at[p];
}
/* An island perk owned, by its bit. */
static int felyne_has(u32 bit) {
  felyne_move();
  return (data->felyne_perks >> bit) & 1;
}
static int comrade_gauge_built(void);
/* two-comrades.c, linked when its code was found (weak: 0 otherwise). */
__attribute__((weak)) u32 rf_two_comrades_built(void);
/* Second Comrade owned, which two-comrades.c asks before it takes a second one along. */
u32 rf_two_comrades_owned(void) { return data && felyne_has(FP_SECOND_COMRADE); }
/* felyne-fling.c, linked when its code was found (weak: 0 otherwise). */
__attribute__((weak)) u32 rf_felyne_fling_built(void);
/* Cat Overboard: an uncharted perk (perks.c), out at sea off the island, found by its name. */
static int cat_overboard(u32 p) {
  return uncharted_perk(p) >= 0 && felyne_same(perks[p].name, "Cat Overboard");
}
/* Cat Overboard owned, which felyne-fling.c asks before a hit on a comrade launches it. */
u32 rf_felyne_fling_owned(void) {
  if (!data) return 0;
  for (u32 k = 0; k < UNCHARTED_PERKS; k++) {
    if (cat_overboard(UNCHARTED_FIRST + k)) return (u32)owned(UNCHARTED_FIRST + k);
  }
  return 0;
}
/* The perks this file builds, by which part's code was found. */
static int felyne_built(u32 p) {
  if (cat_overboard(p)) return rf_felyne_fling_built != 0;
  const s32 k = felyne_perk(p);
  if (k < 0) return 0;
  switch (k) {
  case FP_KITCHEN_HAND: case FP_BELL: case FP_ATTACK: case FP_DEFENSE: case FP_SOUS_CHEF:
  case FP_HEAD_CHEF:
    return (u32)rf_perks_felyne == 1;
  case FP_FAST_LEARNERS: case FP_BBQ: case FP_LEFTOVERS: case FP_PANTRY: case FP_BANQUET:
  case FP_SECOND_HELPINGS:
    return (u32)rf_felyne_kitchen == 1;
  case FP_WATCHFUL:
    return comrade_gauge_built(); /* blob/perks-vitals.c: the HUD's gauge routines */
  case FP_SECOND_COMRADE:
    return rf_two_comrades_built != 0;
  default:
    return (u32)rf_felyne_comrade == 1;
  }
}
/* The strongest Kitchen perk owned: 0 none, else the scale (KITCHEN_HAND..). */
static u32 kitchen_scale(void) {
  if (felyne_has(FP_HEAD_CHEF)) return HEAD_CHEF;
  if (felyne_has(FP_SOUS_CHEF)) return SOUS_CHEF;
  if (felyne_has(FP_KITCHEN_HAND)) return KITCHEN_HAND;
  return 0;
}

u32 rf_felyne_always_cook(void) { return data && (u32)rf_perks_felyne == 1 && kitchen_scale() == HEAD_CHEF; }

/* The island's gates on a normal disc: meals eaten, chefs at level 9, the best comrade's level. */
static u8 *chef(u32 i) { return save + SAVE_CHEFS + FELYNE_BYTES * i; }
static u8 *comrade(u32 i) { return save + SAVE_COMRADES + FELYNE_BYTES * i; }
static int felyne_progress(const gate_t *g, u32 *out) {
  if (g->kind != G_MILESTONE) return 0;
  u32 n = 0;
  if (g->what == CT_MEALS) {
    n = data->gate_meals;
  } else if (g->what == CT_CHEFS_MAX) {
    for (u32 i = 0; i < CHEF_COUNT; i++) n += chef(i)[0] && (s8)chef(i)[CHEF_LEVEL] >= CHEF_MAX_LEVEL;
  } else if (g->what == CT_COMRADE_LEVEL) {
    for (u32 i = 0; i < COMRADES; i++) {
      const u32 level = comrade(i)[COMRADE_LEVEL] + 1u;
      if (comrade(i)[0] && level > n) n = level;
    }
  } else {
    return 0;
  }
  *out = n;
  return 1;
}

/* The first part's calls: the meal roll's rand(), has_skill(0xC0), has_skill(0xC1). */
static void felyne_first(struct rf_menu *m, u32 k) {
  if (k == 0) {
    /* The meal's per-chef roll: chance < rand() % 10000 triggers. A smaller roll scales the
     * chance without reading it. */
    const u32 scale = kitchen_scale();
    if (!scale) return;
    if (scale == HEAD_CHEF) {
      m->result = 0;
    } else {
      const u32 mod = scale == SOUS_CHEF ? 5000 : 6666; /* x2, x1.5 */
      m->result = (s32)(rf_call8(m->game, m->args[0], m->args[1], 0, 0, 0, 0, 0, 0) % mod);
    }
    m->handled = 1;
  } else if (k == 1 && m->args[1] == 0xc0) {
    /* Comrade Attack Up: the game adds its +40 to the comrade's attack. */
    if (felyne_has(FP_ATTACK)) m->result = 1, m->handled = 1;
  } else if (k == 2 && m->args[1] == 0xc1) {
    /* Comrade Defense Up: the game adds its +60 to the comrade's defense. */
    if (felyne_has(FP_DEFENSE)) m->result = 1, m->handled = 1;
  }
}

/* The comrade skill each perk grants, by its bit; Comrade's Bell's is the faint recovery skill. */
static const u8 grants[][2] = {
    {FP_THICK_FUR, CS_HEALTH_UP}, {FP_SHARP_CLAWS, CS_AFFINITY}, {FP_HYPERDRIVE, CS_HYPERDRIVE},
    {FP_BLAST_PAWS, CS_BOMB_UP},  {FP_BIG_BARREL, CS_BARREL},    {FP_ELEMENT_UP, CS_ELEMENT_UP},
    {FP_STATUS_UP, CS_STATUS_UP}, {FP_STICKY_PAWS, CS_ROB},      {FP_CAT_BURGLAR, CS_ROB},
    {FP_BELL, CS_FAINT},
};
/*
 * The comrade skills owned perks grant; with `stacking`, only the perks that stack on the skill
 * when the comrade knows it itself (Cat Burglar's doubled steal stacks on its own).
 */
static u32 granted_by(int stacking) {
  u32 bits = 0;
  for (u32 k = 0; k < sizeof grants / sizeof grants[0]; k++) {
    if (stacking && grants[k][0] == FP_CAT_BURGLAR) continue;
    if (felyne_has(grants[k][0])) bits |= 1u << grants[k][1];
  }
  return bits;
}
static u32 granted(void) { return granted_by(0); }

/*
 * A perk whose skill the comrade has learned itself gives it a second helping: the perk's skill
 * bits it already had, noted per comrade unit at its init (two with Second Comrade).
 * `pending`: the init's one-off boosts are still to give (the next quest frame, once the init
 * has set what they scale).
 */
#define STACKED_UNITS 4
static struct {
  u8 *unit;
  u32 skills;
  u32 pending;
} stacked[STACKED_UNITS];
static u32 stacked_next;
static void stack_note(u8 *unit, u32 skills) {
  u32 at = stacked_next;
  for (u32 k = 0; k < STACKED_UNITS; k++) {
    if (stacked[k].unit == unit) at = k;
  }
  if (at == stacked_next) stacked_next = (stacked_next + 1) % STACKED_UNITS;
  stacked[at].unit = unit;
  stacked[at].skills = skills;
  stacked[at].pending = skills != 0;
}
/* The skills a comrade unit gets a second helping of: 0 for one we didn't see start. */
static u32 stacked_skills(const u8 *unit) {
  if (!unit) return 0;
  for (u32 k = 0; k < STACKED_UNITS; k++) {
    if (stacked[k].unit == unit) return stacked[k].skills;
  }
  return 0;
}
static int stacks_on(const u8 *unit, u32 skill) { return (stacked_skills(unit) >> skill) & 1; }

/*
 * Rob 'em Blind's chances: doubled for Cat Burglar, and half again for Sticky Paws when the
 * comrade bringing items back (the first Active one along) knows Rob 'em Blind itself; at most
 * 90, else as on the disc.
 */
#define ROB_CHANCES 12
#define ROB_MOST 90
static u32 rob_scale(void) {
  u32 scale = felyne_has(FP_CAT_BURGLAR) ? 4 : 2; /* in halves */
  if (!felyne_has(FP_STICKY_PAWS)) return scale;
  for (u32 i = 0; i < ACTIVE_COMRADES; i++) {
    const u8 *r = comrade(i);
    if (!(r[0] & COMRADE_ALONG)) continue;
    if ((*(const u32 *)(r + COMRADE_SKILLS) >> CS_ROB) & 1) scale += scale / 2;
    break;
  }
  return scale;
}
static void rob_chances(void) {
  if (!rf_felyne_rob_disc) return;
  const u32 scale = rob_scale();
  for (u32 k = 0; k < ROB_CHANCES; k++) {
    const u32 disc = rf_felyne_rob_disc[k];
    const u32 want = scale == 2 ? disc : (disc * scale / 2 > ROB_MOST ? ROB_MOST : disc * scale / 2);
    if (rf_felyne_rob[k] != want) rf_felyne_rob[k] = want;
  }
}
static u8 comrade_copy[FELYNE_BYTES] __attribute__((aligned(4)));

/* The comrade's target, from its id (as the game looks it up), or 0. */
static u8 *comrade_target(const u8 *c) {
  const s16 id = *(const s16 *)(c + CM_TARGET);
  u8 *manager = *rf_felyne_monsters;
  if (id < 0 || !manager) return 0;
  for (u32 i = 0; i < MANAGER_SLOTS; i++) {
    u8 *m = *(u8 **)(manager + MANAGER_MONSTERS + 4 * i);
    if (m && *(s16 *)(m + MONSTER_ID) == id) return m;
  }
  return 0;
}
/* The element the target's targeted part (or its first) is weakest to, as a skill bit, or -1. */
static s32 weakest_element(const u8 *c, const u8 *m) {
  const u8 *chunk = rf_felyne_chunks + m[UNIT_TYPE] * EM_CHUNK_BYTES;
  const u8 *const *tables = *(const u8 *const **)(chunk + EM_CHUNK_ZONES);
  if (!rf_in_ram(tables)) return -1;
  const u8 *rows = tables[(s8)m[MONSTER_ZONES]];
  if (!rf_in_ram(rows)) return -1;
  const u8 *hitbox = *(const u8 *const *)(c + CM_HITBOX);
  s32 part = rf_in_ram(hitbox) ? *(const s16 *)(hitbox + 4) : 0;
  if (part < 0 || part > 31) part = 0;
  const u8 *row = rows + part * ZONE_ROW;
  /* The row's fire, water, ice, thunder, dragon, as skills. */
  static const u8 order[5] = {CS_FIRE, CS_WATER, CS_ICE, CS_THUNDER, CS_DRAGON};
  s32 best = -1, most = 0;
  for (u32 k = 0; k < 5; k++) {
    const s32 v = (s8)row[4 + k];
    if (v > most) most = v, best = order[k];
  }
  return best;
}
/* The status the target is furthest from resisting (least left to build), as a skill bit, or -1. */
static s32 weakest_status(const u8 *m) {
  static const struct {
    u16 threshold, buildup;
    u8 active, skill;
  } statuses[3] = {
      {0x456, 0x458, 0x08, CS_PARALYSIS}, {0x450, 0x388, 0x04, CS_POISON}, {0x444, 0x446, 0x02, CS_SLEEP},
  };
  s32 best = -1, least = 0x7fffffff;
  for (u32 k = 0; k < 3; k++) {
    const s32 threshold = *(const s16 *)(m + statuses[k].threshold);
    if (threshold <= 0 || (m[MONSTER_STATUSES] & statuses[k].active)) continue;
    const s32 left = threshold - *(const s16 *)(m + statuses[k].buildup);
    if (left < least) least = left, best = statuses[k].skill;
  }
  return best;
}
/* Partner in Arms: the hunter's weapon's element (else its status) as {type, value}, or 0. */
static int partner(const u8 *c, u16 *type, s16 *value) {
  const u32 hunter = *(const u32 *)(c + CM_OWNER);
  if (!rf_in_ram((const void *)hunter)) return 0;
  /* The getter's kinds and the attack's types: fire, water, thunder, dragon, ice; then poison,
   * paralysis, sleep. */
  static const u16 kinds[8][2] = {
      {0, 0x10}, {1, 0x20}, {2, 0x40}, {3, 0x100}, {7, 0x80}, {4, 2}, {5, 4}, {6, 1},
  };
  s32 best = -1, most = 0;
  for (u32 k = 0; k < 8; k++) {
    if (k == 5 && best >= 0) break; /* an element before a status, as the game does */
    const s32 v = (s8)rf_call8(rf_felyne_weapon, hunter, kinds[k][0], 0, 0, 0, 0, 0, 0);
    if (v > most) most = v, best = (s32)k;
  }
  if (best < 0) return 0;
  const u32 skills = *(const u32 *)(c + CM_SKILLS);
  const int up = best < 5 ? (skills >> CS_ELEMENT_UP) & 1 : (skills >> CS_STATUS_UP) & 1;
  *type = kinds[best][1];
  *value = (s16)(up ? most * 9 / 8 : most);
  return 1;
}
static u8 claws_turn;

/* The attack's element or status: Partner in Arms', or the game's call with only the Claws' bit. */
static void felyne_element(struct rf_menu *m, u8 *c) {
  const u32 *a = m->args;
  if (felyne_has(FP_PARTNER)) {
    u16 type;
    s16 value;
    if (partner(c, &type, &value)) {
      m->result = (s32)rf_forward(m, a[0], a[1], a[2], a[3]);
      *(u16 *)a[1] = type;
      *(s16 *)a[2] = value;
      m->handled = 1;
      return;
    }
  }
  const int element = felyne_has(FP_ELEMENTAL_CLAWS), status = felyne_has(FP_STATUS_CLAWS);
  if (!element && !status) return;
  const u8 *target = comrade_target(c);
  if (!target) return;
  s32 bit = -1;
  if (element && status) claws_turn ^= 1;
  if (element && (!status || claws_turn)) bit = weakest_element(c, target);
  if (bit < 0 && status) bit = weakest_status(target);
  if (bit < 0 && element) bit = weakest_element(c, target);
  if (bit < 0) return;
  u32 *skills = (u32 *)(c + CM_SKILLS);
  const u32 had = *skills;
  *skills = (had & ~CS_KINDS) | (1u << bit);
  m->result = (s32)rf_forward(m, a[0], a[1], a[2], a[3]);
  *skills = had;
  m->handled = 1;
}

/* The comrade's calls: its record at the init, its attack's element, the post-quest update. */
static void felyne_comrade_call(struct rf_menu *m, u32 k) {
  const u32 *a = m->args;
  if (k == 0) {
    /* The record the comrade starts from: a copy with the granted skills. Its unit is $s0. */
    rob_chances();
    const u32 bits = granted();
    if (!bits) {
      stack_note(m->s0, 0);
      return;
    }
    const u8 *record = (const u8 *)rf_forward(m, a[0], a[1], a[2], a[3]);
    m->handled = 1;
    m->result = (s32)record;
    stack_note(m->s0, record ? *(const u32 *)(record + COMRADE_SKILLS) & granted_by(1) : 0);
    if (!record) return;
    for (u32 b = 0; b < FELYNE_BYTES; b++) comrade_copy[b] = record[b];
    *(u32 *)(comrade_copy + COMRADE_SKILLS) |= bits;
    m->result = (s32)comrade_copy;
  } else if (k == 1) {
    /* The attack's element or status: the game's call, with only the chosen skill's bit. */
    u8 *c = (u8 *)a[0];
    if (!c) return;
    felyne_element(m, c);
    /* A second helping of Element or Abnormal Status Attack Up: x1.125 again. */
    if (!stacks_on(c, CS_ELEMENT_UP) && !stacks_on(c, CS_STATUS_UP)) return;
    if (!m->handled) {
      m->result = (s32)rf_forward(m, a[0], a[1], a[2], a[3]);
      m->handled = 1;
    }
    /* element() writes type and value 0 first, so with neither there's 0 to scale. */
    const u16 type = *(const u16 *)a[1];
    s16 *value = (s16 *)a[2];
    if (stacks_on(c, type >= ATTACK_ELEMENTS ? CS_ELEMENT_UP : CS_STATUS_UP)) *value = (s16)(*value * 9 / 8);
  } else if (k == 2) {
    /* The comrades' training at home: what it gave, again. */
    if (!felyne_has(FP_DRILL)) return;
    u16 xp[COMRADES];
    u32 points[COMRADES];
    u8 home[COMRADES]; /* in a slot and not on the quest, as it went out */
    for (u32 i = 0; i < COMRADES; i++) {
      xp[i] = *(u16 *)(comrade(i) + COMRADE_XP);
      points[i] = *(u32 *)(comrade(i) + COMRADE_POINTS);
      home[i] = comrade(i)[0] && !(comrade(i)[0] & COMRADE_ALONG);
    }
    m->result = (s32)rf_forward(m, a[0], a[1], a[2], a[3]);
    m->handled = 1;
    int more = 0;
    for (u32 i = 0; i < COMRADES; i++) {
      u8 *r = comrade(i);
      if (!home[i]) continue;
      u16 *x = (u16 *)(r + COMRADE_XP);
      u32 *p = (u32 *)(r + COMRADE_POINTS);
      if (*x > xp[i]) {
        const u32 twice = *x + (*x - xp[i]);
        *x = (u16)(twice > 10000 ? 10000 : twice);
        more = 1;
      }
      if (*p > points[i]) {
        const u32 twice = *p + (*p - points[i]);
        *p = twice > 9999 ? 9999 : twice;
      }
    }
    if (more) {
      rf_call8(rf_felyne_level_up, 0, 0, 0, 0, 0, 0, 0, 0);
      rf_call8(rf_felyne_unlock, a[0], 0, 0, 0, 0, 0, 0, 0);
    }
  }
}

/*
 * The comrade unit's fields the second helpings change (game_task EU): its health (+0x2E4), the
 * most (+0x41E) and the gauge's (+0x1142), which the init sets x1.2 for Health Up; its speed
 * (+0x11D0, a float the init sets x1.25 for Hyperdrive); the chances by its fighting style the
 * init writes (EU 0x09A87F28), in percent: a large barrel bomb for Large Barrel-Bomb (+0x1207)
 * and a critical hit for Affinity Attack (+0x1209). Its state (+0x120C): 3 resting with health
 * left, 4 down, in which the faint recovery skill resets its heal timer (+0x15FC) to 7 frames, not
 * 10, and 14, not 20 (state 2 picks one, EU 0x09A77F84).
 */
#define CM_HEALTH 0x2e4
#define CM_HEALTH_MOST 0x41e
#define CM_HEALTH_GAUGE 0x1142
#define CM_SPEED 0x11d0
#define CM_BARREL_CHANCE 0x1207
#define CM_AFFINITY 0x1209
#define CM_STATE 0x120c
#define CM_RESTING 3
#define CM_DOWN 4
#define CM_HEAL_TIMER 0x15fc
/* The heal timer with the skill's x0.7 twice: 10 frames down, 5 resting. */
#define HEAL_DOWN_TWICE 10
#define HEAL_RESTING_TWICE 5
#define CHANCE_MOST 100

/* v * 6 / 5 for a health, at most an s16's. */
static void health_up(u8 *c, u32 at) {
  s16 *v = (s16 *)(c + at);
  const s32 up = *v * 6 / 5;
  *v = (s16)(up > 0x7fff ? 0x7fff : up);
}
/* A positive float's bits times 1.25, without the FPU. */
static u32 times_five_quarters(u32 bits) {
  u32 exponent = bits & 0x7f800000;
  if (!exponent || exponent == 0x7f800000) return bits;
  u32 mantissa = ((bits & 0x7fffff) | 0x800000) * 5 / 4;
  if (mantissa >= 0x1000000) mantissa >>= 1, exponent += 0x800000;
  return (bits & 0x80000000) | exponent | (mantissa & 0x7fffff);
}
static void chance_twice(u8 *c, u32 at) {
  const u32 twice = c[at] * 2u;
  c[at] = (u8)(twice > CHANCE_MOST ? CHANCE_MOST : twice);
}
static int comrade_unit(const u8 *c) {
  return rf_in_ram_words(c) && c[UNIT_KIND] == 0 && c[UNIT_TYPE] == TYPE_COMRADE;
}

/* Each quest frame: the steal's chances, and each stacked comrade's second helpings. */
static void felyne_frame(u8 *hud) {
  (void)hud;
  if ((u32)rf_felyne_comrade != 1) return;
  rob_chances();
  for (u32 k = 0; k < STACKED_UNITS; k++) {
    u8 *c = stacked[k].unit;
    const u32 skills = stacked[k].skills;
    if (!skills || !comrade_unit(c)) continue;
    if (stacked[k].pending) {
      /* The init's: x1.2 health again, x1.25 speed again, the chances twice. */
      stacked[k].pending = 0;
      if ((skills >> CS_HEALTH_UP) & 1) {
        health_up(c, CM_HEALTH_MOST);
        health_up(c, CM_HEALTH);
        health_up(c, CM_HEALTH_GAUGE);
      }
      if ((skills >> CS_HYPERDRIVE) & 1) {
        u32 *speed = (u32 *)(c + CM_SPEED);
        *speed = times_five_quarters(*speed);
      }
      if ((skills >> CS_BARREL) & 1) chance_twice(c, CM_BARREL_CHANCE);
      if ((skills >> CS_AFFINITY) & 1) chance_twice(c, CM_AFFINITY);
    }
    /* Resting or down, the heal timer the skill resets to 7 or 14 frames ticks every 5 or 10. */
    if (!((skills >> CS_FAINT) & 1)) continue;
    const u8 state = c[CM_STATE];
    const s16 most = state == CM_DOWN ? HEAL_DOWN_TWICE : state == CM_RESTING ? HEAL_RESTING_TWICE : 0;
    s16 *timer = (s16 *)(c + CM_HEAL_TIMER);
    if (most && *timer > most) *timer = most;
  }
}

/*
 * A comrade's bomb blast (game_task EU 0x09B810E0 sets it up): its kind (+0x0D, 0x37 or 0x38 for
 * a small or large bomb's), who threw it (+0x10, rf_hit_by) and whether Bomb Strength Up made it
 * stronger (+0x8A, from the bomb's +0xE0: 1 when its thrower's skills at +0x11E0 have Bomb Strength
 * Up; x1.5 on the hit). A second helping: half the hit again.
 */
#define BLAST_KIND 0x0d
#define BLAST_SMALL 0x37
#define BLAST_LARGE 0x38
#define BLAST_STRONG 0x8a
static void felyne_hit(u8 *arg) {
  const struct rf_hit *h = (const struct rf_hit *)arg;
  if ((u32)rf_felyne_comrade != 1 || !h->attack || !h->monster || h->damage <= 0) return;
  const u8 kind = h->attack[BLAST_KIND];
  if ((kind != BLAST_SMALL && kind != BLAST_LARGE) || h->attack[BLAST_STRONG] != 1) return;
  const u8 *by = rf_hit_by(h);
  if (!comrade_unit(by) || !stacks_on(by, CS_BOMB_UP)) return;
  const u32 part = *(const u16 *)(h->hitbox + RF_HITBOX_PART) & 7;
  *(s16 *)(h->monster + RF_HIT_PART_DAMAGE + part * 2) += (s16)((h->damage + 1) / 2);
}

static void stack_forget(void) {
  for (u32 k = 0; k < STACKED_UNITS; k++) stacked[k].unit = 0, stacked[k].skills = 0, stacked[k].pending = 0;
}
/* A quest departing: its comrades are noted afresh, none carried from the last quest's units. */
static void felyne_load(u8 *arg) {
  const struct rf_load *load = (const struct rf_load *)arg;
  if (load && load->phase == RF_LOAD_DEPART) stack_forget();
}

static void felyne_init(void) {
  stack_forget();
  rf_on(RF_HOOK_QUEST_LOAD, felyne_load);
  rf_on(RF_HOOK_QUEST_FRAME, felyne_frame);
  rf_on(RF_HOOK_HIT, felyne_hit);
}

/* A chef's XP for a meal: the first working chef's counts the meal eaten (the chef route's gate). */
static void count_meal(u32 i) {
  for (u32 c = 0; c < CHEF_COUNT; c++) {
    if (chef(c)[0] != CHEF_HIRED) continue;
    if (c == i && data->gate_meals < 0xffff) data->gate_meals++;
    break;
  }
}

/* The Kitchen's calls: the meal's clear at a quest's end, a chef's meal XP. */
static void felyne_kitchen_call(struct rf_menu *m, u32 k) {
  const u32 *a = m->args;
  if (k == 0) {
    /* Leftovers: keep the meal through one quest's end; Second Helpings, through two. */
    const u32 keep = felyne_has(FP_SECOND_HELPINGS) ? 2 : felyne_has(FP_LEFTOVERS) ? 1 : 0;
    if (save[SAVE_EATEN] == 1 && data->felyne_carried < keep) {
      data->felyne_carried++;
      m->result = 0;
      m->handled = 1;
      return;
    }
    data->felyne_carried = 0;
  } else if (k == 1) {
    /* A working chef's XP for the meal: the first one's counts the meal. */
    count_meal(a[1]);
    if (!felyne_has(FP_FAST_LEARNERS)) return;
    m->result = (s32)rf_forward(m, a[0], a[1], a[2] * 2, a[3]);
    m->handled = 1;
  }
}

/*
 * A meal eaten at the Gathering Hall's table (hall-meals.c), which gives the chefs their XP itself,
 * not at the Kitchen's call above: the XP chef `i` gets for it, and the meal counted as eaten as the
 * Kitchen counts its own, on the first working chef's XP. Fast Learners doubles the XP. Both only
 * where the Kitchen's code was found, as at the Kitchen.
 */
s32 rf_felyne_hall_meal_xp(u32 i, s32 xp) {
  if (!data || (u32)rf_felyne_kitchen != 1) return xp;
  count_meal(i);
  return felyne_has(FP_FAST_LEARNERS) ? xp * 2 : xp;
}

/* The game_sub tables, each frame it's loaded: as owned perks want them, else as on the disc. */
#define PANTRY 9
#define FULL_PANTRY 16
#define GIFT_ROWS 12
#define GIFT_ROW 64
#define BETTER_BBQ 2
#define MEAL_TIERS 5
#define MEALS 28
#define MEAL 6
#define MEAL_TYPES 10 /* 1-9: attack, defense, health, stamina, fire, water, thunder, dragon, ice */
static void felyne_tables(void) {
  if ((u32)rf_felyne_kitchen != 1 || !rf_kitchen_pantry_disc || !rf_kitchen_gifts_disc ||
      !rf_kitchen_meals_disc)
    return;
  const u32 *menu = (const u32 *)rf_kitchen_menu;
  if (menu[0] != (u32)rf_kitchen_menu_0 || menu[1] != (u32)rf_kitchen_menu_1) return;
  const int pantry = felyne_has(FP_PANTRY), bbq = felyne_has(FP_BBQ), banquet = felyne_has(FP_BANQUET);
  for (u32 k = 0; k < PANTRY; k++) {
    const u8 want = pantry ? FULL_PANTRY : rf_kitchen_pantry_disc[k];
    if (rf_kitchen_pantry[k] != want) rf_kitchen_pantry[k] = want;
  }
  for (u32 r = 0; r < GIFT_ROWS; r++) {
    const u32 from = bbq ? (r + BETTER_BBQ < GIFT_ROWS ? r + BETTER_BBQ : GIFT_ROWS - 1) : r;
    u32 *to = (u32 *)(rf_kitchen_gifts + r * GIFT_ROW);
    const u32 *disc = (const u32 *)(rf_kitchen_gifts_disc + from * GIFT_ROW);
    for (u32 w = 0; w < GIFT_ROW / 4; w++) {
      if (to[w] != disc[w]) to[w] = disc[w];
    }
  }
  for (u32 t = 0; t < MEAL_TIERS; t++) {
    const u8 *disc = rf_kitchen_meals_disc + t * MEALS * MEAL;
    u8 *meals = rf_kitchen_meals + t * MEALS * MEAL;
    /* The best each boost reaches in the tier. */
    s8 best[MEAL_TYPES] = {0};
    for (u32 n = 0; n < MEALS * 2; n++) {
      const u8 type = disc[(n >> 1) * MEAL + (n & 1) * 2];
      const s8 value = (s8)disc[(n >> 1) * MEAL + (n & 1) * 2 + 1];
      if (type < MEAL_TYPES && value > best[type]) best[type] = value;
    }
    for (u32 n = 0; n < MEALS * 2; n++) {
      const u32 at = (n >> 1) * MEAL + (n & 1) * 2;
      const u8 type = disc[at];
      const u8 want = banquet && type && type < MEAL_TYPES && best[type] > 0 ? (u8)best[type] : disc[at + 1];
      if (meals[at + 1] != want) meals[at + 1] = want;
    }
  }
}

/*
 * Our sites, from rf_perks_felyne_site: the first part's three calls, then the comrade's three
 * and the Kitchen's two, each part's only when its code was found.
 */
static void felyne_call(struct rf_menu *m) {
  if (m->handled) return;
  u32 k = m->site - (u32)rf_perks_felyne_site;
  if ((u32)rf_perks_felyne == 1) {
    if (k < 3) {
      felyne_first(m, k);
      return;
    }
    k -= 3;
  }
  if ((u32)rf_felyne_comrade == 1) {
    if (k < 3) {
      felyne_comrade_call(m, k);
      return;
    }
    k -= 3;
  }
  if ((u32)rf_felyne_kitchen == 1 && k < 2) felyne_kitchen_call(m, k);
}
