/*
 * Guild perks: the Comrade's Bell, the comrade's Attack and Defense, and the
 * Kitchen's three steps (part of guild.perks, found in src/patches/perks.ts).
 *
 * - The Kitchen's perks make a meal's Felyne skills trigger more often. The
 *   game rolls each working chef once: chance = base * level multiplier, and
 *   the skill triggers when chance >= rand() % 10000. We answer that rand()
 *   with a roll under 10000 / scale: 6666 for Kitchen Hand (x1.5), 5000 for
 *   Sous Chef (x2), 0 for Head Chef (always). The game runs the roll from
 *   game_sub.ovl, which is loaded in town and in a quest, so both meals change.
 * - Comrade Attack Up and Defense Up answer the comrade's own has_skill
 *   calls (0xC0 and 0xC1) with 1: the game then adds the +40 attack and +60
 *   defense it gives the comrade for those skills.
 * - Comrade's Bell answers the check that ends a comrade's faint (when its
 *   downed motion, +0x324 == 0x44C, has finished) with 1, so the game clears
 *   the fainted flag and revive latch and it gets up then instead.
 *
 * The comrade's species (comrade + 0x1E8) is 0x0C; the faint check gets
 * comrade + 0x80. Hooks are the menu hook's calls (rf_perks_felyne_site):
 * the meal roll's rand(), the two has_skill calls and the faint check.
 */
extern const u8 rf_perks_felyne_site[]; /* our first call's site */
extern const u8 rf_perks_felyne[];      /* 1 when the disc's code was found */

/* The comrade's species (comrade + 0x1E8) and the faint check's argument (comrade + 0x80). */
#define FELYNE_COMRADE 0x0c
#define FELYNE_FAINT_ARG 0x80
#define FELYNE_FAINT_SPECIES (0x1e8 - FELYNE_FAINT_ARG)
/* The Kitchen perks' scale: 1.5, 2, always. */
enum { KITCHEN_HAND = 1, SOUS_CHEF, HEAD_CHEF };

static int felyne_same(const char *a, const char *b) {
  while (*a && *a == *b) a++, b++;
  return *a == *b;
}
static int felyne_owned(const char *name) {
  for (u32 p = 1; p < PERKS; p++) {
    if (owned(p) && felyne_same(perks[p].name, name)) return 1;
  }
  return 0;
}
/* The perks this file builds: the Comrade's and the Kitchen's. */
static int felyne_built(u32 p) {
  if ((u32)rf_perks_felyne != 1 || p == ROOT) return 0;
  static const char *const names[] = {
      "Comrade's Bell",  "Comrade Attack Up", "Comrade Defense Up",
      "Kitchen Hand",    "Sous Chef",         "Head Chef",
  };
  for (u32 k = 0; k < sizeof names / sizeof names[0]; k++) {
    if (felyne_same(perks[p].name, names[k])) return 1;
  }
  return 0;
}
/* The strongest Kitchen perk owned: 0 none, else the scale (KITCHEN_HAND..). */
static u32 kitchen_scale(void) {
  if (felyne_owned("Head Chef")) return HEAD_CHEF;
  if (felyne_owned("Sous Chef")) return SOUS_CHEF;
  if (felyne_owned("Kitchen Hand")) return KITCHEN_HAND;
  return 0;
}

/*
 * Our sites, from rf_perks_felyne_site: the meal roll's rand(), the comrade's
 * has_skill(0xC0) and has_skill(0xC1), then the faint check.
 */
static void felyne_call(struct rf_menu *m) {
  const u32 site = (u32)rf_perks_felyne_site;
  if ((u32)rf_perks_felyne != 1 || m->handled) return;
  if (m->site == site) {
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
    return;
  }
  if (m->site == site + 1 && m->args[1] == 0xc0) {
    /* The comrade's Attack Up skill: the game adds its +40 to the attack. */
    if (felyne_owned("Comrade Attack Up")) m->result = 1, m->handled = 1;
    return;
  }
  if (m->site == site + 2 && m->args[1] == 0xc1) {
    /* The comrade's Defense Up skill: the game adds its +60 to the defense. */
    if (felyne_owned("Comrade Defense Up")) m->result = 1, m->handled = 1;
    return;
  }
  if (m->site == site + 3) {
    /* The faint's downed-motion check: say it has finished, so the game clears the faint and
     * gets the comrade up (once it isn't a comrade, the game's own answer stands). */
    u8 *a = (u8 *)m->args[0];
    if (!felyne_owned("Comrade's Bell") || !a || a[FELYNE_FAINT_SPECIES] != FELYNE_COMRADE) return;
    m->result = 1;
    m->handled = 1;
  }
}
