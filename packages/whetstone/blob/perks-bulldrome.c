/*
 * Bulldrome's island (included by perks.c): its perks, found by name in the
 * chart (`perks-chart.h`), for a monster most hunters meet a few times.
 *
 * - Bulldrome Stand: a limping Bulldrome stays. The game sends a limping
 *   monster off by a call to move on (MOVE_CALL, at priority 0x80), which
 *   it doesn't make while the standing call's priority is 0x80 or more; the
 *   quest frame holds it at STAND_HELD for each living Bulldrome with its
 *   limp flag set, and gives it back when the limp ends. Hunted
 *   (pact-hunted.c) holds at 0xFF and gives back only its own, so the two
 *   never let go of each other's.
 * - Herd Breaker: a Bullfango's charge only makes you flinch. Its code goes
 *   ahead of the quest's step (Cat Overboard's call, felyne-fling.c), where
 *   a hit landed last frame waits with its reaction (UNIT_REACTION) not yet
 *   played: the knockback and knockdown ones (2 to 4) are made the flinch
 *   (1) when the hit is from a Bullfango in the monster manager.
 * - Truffle Snout, the keystone, is a gathering perk: perks-gathering.c.
 *
 * Old saves: until 2026-12 the island had seven perks, at the same places
 * in `perks` (7 to 13). Once, on load, any of them owned is refunded at the
 * price paid and cleared (BULLDROME_OLD), so no one starts with a perk they
 * didn't buy; the last four places are retired (perks.c).
 */

extern const u8 rf_felyne_step[] __attribute__((weak));     /* felyne-fling.ts: the quest's step */
extern u8 *const rf_felyne_units[] __attribute__((weak));  /* felyne-fling.ts: the unit manager */

#define BULLDROME_FIRST 7 /* the island's first place in `perks` */
#define BULLDROME_OLD 7   /* places the old island had */
/* What the old island's perks cost, in their order: Sighting, Captor, Tracks, Vitals, Nerve,
 * Fortune, Trophy. */
static const u16 bulldrome_old_cost[BULLDROME_OLD] = {750, 1500, 2500, 7350, 2500, 3650, 5000};

#define BULLDROME_LIMP 0x546 /* u8: limping, which the game sends off */
#define MOVE_PRIORITY 0x53d  /* u8: the standing call to move on's priority (pact.c) */
#define MOVE_CALL 0x544      /* u8: 1, a call standing */
#define MOVE_REASON 0x545    /* u8: the species' reason for it */
#define HUNTED_HELD 0xff     /* Hunted's hold (pact-hunted.c), left to it */
#define BULLDROME_SLOTS 20
#define STAND_HELD 0xfe      /* held: the game makes no call to move on at 0x80 or more */
#define HERD_SLOTS 0x0c       /* in the unit manager: the hunter's unit first */
#define HERD_BULLFANGO 5      /* emID */
#define HERD_FLINCH 1
#define HERD_KNOCKED_FIRST 2  /* knocked back or down: 2, 3 and 4 */
#define HERD_KNOCKED_LAST 4

static int bulldrome_named(u32 p, const char *name) {
  const char *a = perks[p].name, *b = name;
  while (*a && *a == *b) a++, b++;
  return *a == *b;
}
static int bulldrome_owned(const char *name) {
  for (u32 p = BULLDROME_FIRST; p < BULLDROME_FIRST + 3; p++)
    if (bulldrome_named(p, name)) return owned(p);
  return 0;
}
static int bulldrome_is(u32 em) {
  const u8 *row = hunt_species[CT_HUNT_BULLDROME];
  for (u32 k = 0; k < HUNT_SPECIES; k++)
    if (row[k] && row[k] == em) return 1;
  return 0;
}
static u8 *bulldrome_manager(void) {
  if ((u32)rf_perks_vitals != 1) return 0;
  u8 *manager = *rf_perks_vitals_monsters;
  return rf_in_ram_words(manager) ? manager : 0;
}

/* Each quest frame: hold a limping Bulldrome's call to move on, or give it back. */
static void bulldrome_frame(u8 *hud) {
  (void)hud;
  u8 *manager = bulldrome_manager();
  if (!manager) return;
  const int on = bulldrome_owned("Bulldrome Stand");
  for (u32 slot = 0; slot < BULLDROME_SLOTS; slot++) {
    u8 *m = *(u8 **)(manager + MANAGER_MONSTERS + slot * 4);
    if (!rf_in_ram_words(m) || !bulldrome_is(m[UNIT_TYPE])) continue;
    if (on && m[BULLDROME_LIMP] && *(s16 *)(m + UNIT_HP) > 0) {
      if (m[MOVE_PRIORITY] == HUNTED_HELD) continue;
      m[MOVE_CALL] = 0;
      m[MOVE_REASON] = 0;
      m[MOVE_PRIORITY] = STAND_HELD;
    } else if (m[MOVE_PRIORITY] == STAND_HELD) {
      m[MOVE_PRIORITY] = 0;
    }
  }
}

/* Whether a unit is in the monster manager. */
static int bulldrome_monster(u8 *manager, const u8 *unit) {
  for (u32 slot = 0; slot < BULLDROME_SLOTS; slot++)
    if (*(u8 **)(manager + MANAGER_MONSTERS + slot * 4) == unit) return 1;
  return 0;
}

/* Hook 8, ahead of the quest's step: a Bullfango's knockback on the hunter becomes a flinch. */
static void bulldrome_call(struct rf_menu *m) {
  if (!(u32)rf_felyne_step || m->game != rf_felyne_step) return;
  if (!(u32)rf_felyne_units || !bulldrome_owned("Herd Breaker")) return;
  u8 *units = *rf_felyne_units;
  u8 *manager = bulldrome_manager();
  if (!rf_in_ram_words(units) || !manager) return;
  u8 *h = *(u8 **)(units + HERD_SLOTS);
  if (!rf_in_ram_words(h) || !h[UNIT_HIT]) return;
  u8 *by = *(u8 **)(h + UNIT_HIT_BY);
  if (!rf_in_ram_words(by) || by[UNIT_TYPE] != HERD_BULLFANGO || !bulldrome_monster(manager, by)) return;
  u16 *reaction = (u16 *)(h + UNIT_REACTION);
  if (*reaction >= HERD_KNOCKED_FIRST && *reaction <= HERD_KNOCKED_LAST) *reaction = HERD_FLINCH;
}

static int bulldrome_built(u32 p) {
  if (p < BULLDROME_FIRST || p >= BULLDROME_FIRST + 3) return 0;
  if (bulldrome_named(p, "Bulldrome Stand")) return (u32)rf_perks_vitals == 1;
  if (bulldrome_named(p, "Herd Breaker"))
    return (u32)rf_perks_vitals == 1 && (u32)rf_felyne_step && (u32)rf_felyne_units;
  return 0;
}

/*
 * Once per save: the old island's perks refunded and cleared. It runs before
 * count_points (perks.c) and pays into the game's count, as purchases then
 * took from it.
 */
static void bulldrome_refund(void) {
  if (data->bulldrome_island) return;
  for (u32 k = 0; k < BULLDROME_OLD; k++) {
    const u32 p = BULLDROME_FIRST + k;
    if (!((data->perks[p >> 5] >> (p & 31)) & 1)) continue;
    *guild_points() += bulldrome_old_cost[k];
    data->perks[p >> 5] &= ~(1u << (p & 31));
  }
  data->bulldrome_island = 1;
}

static void bulldrome_init(void) {
  bulldrome_refund();
  rf_on(RF_HOOK_QUEST_FRAME, bulldrome_frame);
}
