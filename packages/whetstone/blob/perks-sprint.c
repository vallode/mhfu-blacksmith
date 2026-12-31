/*
 * Guild perk Sprint (guild.perks): in a quest, holding R with the weapon
 * away while no large monster has spotted the hunter is a sprint, the dash's
 * own motion played 1.3 times as fast (rate 2.5 -> 3.25, or Sprinter's
 * 3.125 -> 4.0625), so the legs keep pace.
 *
 * The dash (action 31) stores its rates (+0x94, +0xD4) every frame, then
 * calls a routine with the hunter in $a0; that call is hook 8's
 * (rf_perks_sprint_site, found by src/patches/perks-sprint.ts). Before it
 * runs, if Sprint is owned and this is the local hunter with no living,
 * uncaptured large monster in their area engaged with them
 * (rf_hunter_in_fight), both rates are raised by 1.3x. Spotted, the dash's
 * own rate stands the next frame.
 *
 * The monster manager and species table are the Vitals gauges' externs
 * (perks-vitals.c), so the perk is built when both those and the dash's call
 * were found.
 */
extern const u8 rf_perks_sprint[];      /* 1 when the dash's call was found */
extern const u8 rf_perks_sprint_site[]; /* its call's site */

/* IEEE-754 words (the blob is soft-float): the dash's rate, and Sprinter's. */
#define SPRINT_DASH_RATE 0x40200000u     /* 2.5f */
#define SPRINT_SPRINTER_RATE 0x40480000u /* 3.125f */
/* Each 1.3 times as fast. */
#define SPRINT_DASH_FAST 0x40500000u     /* 3.25f */
#define SPRINT_SPRINTER_FAST 0x40820000u /* 4.0625f */

static int sprint_perk(u32 p) {
  const char *a = perks[p].name, *b = "Sprint";
  while (*a && *a == *b) a++, b++;
  return *a == *b;
}
static int sprint_built(u32 p) {
  return (u32)rf_perks_sprint == 1 && (u32)rf_perks_vitals == 1 && sprint_perk(p);
}

static u16 sprint_idx;
static u8 sprint_mapped;
static int sprint_owned(void) {
  if (!sprint_mapped) {
    sprint_mapped = 1;
    for (u32 p = 1; p < PERKS; p++) {
      if (sprint_perk(p)) {
        sprint_idx = (u16)p;
        break;
      }
    }
  }
  return sprint_idx && owned(sprint_idx);
}

/* The sprint's rate for the dash's `rate`, or `rate` when it's neither of the dash's. */
static u32 sprint_rate(u32 rate) {
  if (rate == SPRINT_DASH_RATE) return SPRINT_DASH_FAST;
  if (rate == SPRINT_SPRINTER_RATE) return SPRINT_SPRINTER_FAST;
  return rate;
}

static int sprint_call(struct rf_menu *m) {
  if ((u32)rf_perks_sprint != 1 || m->site != (u32)rf_perks_sprint_site) return 0;
  if ((u32)rf_perks_vitals != 1 || !sprint_owned()) return 1;
  u8 *h = (u8 *)m->args[0];
  if (!rf_in_ram_words(h) || *(const u16 *)(h + HUNTER_INDEX) != save[SAVE_HUNTER] ||
      rf_hunter_in_fight(*rf_perks_vitals_monsters, rf_perks_vitals_em_chunks, h))
    return 1;
  u32 *a = (u32 *)(h + UNIT_MOTION_SPEED);
  u32 *b = (u32 *)(h + MOTION_RATE_B);
  *a = sprint_rate(*a);
  *b = sprint_rate(*b);
  return 1;
}
