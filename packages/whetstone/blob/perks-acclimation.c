/*
 * The climate acclimation perks (guild.perks): Desert Acclimation, Volcano
 * Acclimation and Snowy Mountains Acclimation. A Hot or Cool Drink lasts
 * twice as long on the map its perk names.
 *
 * What the game does (EU and JP, the same code at other addresses): using an
 * item runs game_task's item-use switch. The branches for Cool Drink (item
 * 0x15) and Hot Drink (item 0x16) call the item-duration helper (EU
 * 0x09AACCF8) with 0x4650 (18000 frames, 10 minutes at 30 a second), then
 * store its answer in hunter+0x624 (Cool) or hunter+0x626 (Hot). The hunter's
 * per-frame timer update counts those down and plays the drink's ending
 * sound. So the duration is set once, when the drink is used; this file
 * takes those two calls, lets the game's helper apply its own skills and
 * modifiers, and doubles what it returned while the perk owns the quest's
 * map. That is the same store the game makes, only twice the time.
 *
 * The map is the stage manager's u32 at +0x284; the stage manager global is
 * found per disc and handed in here, rather than reusing another track's
 * extern.
 *
 * Hot and Cool Drinks are the same two calls whichever drink they are: the
 * call sites are known by their order (the first is the Hot Drink's, the
 * second the Cool Drink's), so no item lookup is needed at the call.
 */
#include "rf.h"

/* Found per disc (src/patches/perks-acclimation.ts). */
extern const u8 rf_perks_acclimation[];      /* 1 when both drinks' calls were found */
extern const u8 rf_perks_acclimation_site[]; /* its first call: the Hot Drink's */
extern u8 *const rf_perks_acclimation_stage[]
    __attribute__((weak)); /* the global holding the stage manager */

#define ACCLIMATION_CALLS 2
#define ACCLIMATION_HOT 0
#define ACCLIMATION_COOL 1

static u32 acclimation_desert_p, acclimation_volcano_p, acclimation_snowy_p;
static u8 acclimation_named;

static int acclimation_same(const char *a, const char *b) {
  while (*a && *a == *b) a++, b++;
  return *a == *b;
}

static void acclimation_find(void) {
  if (acclimation_named) return;
  acclimation_named = 1;
  for (u32 p = 1; p < PERKS; p++) {
    if (acclimation_same(perks[p].name, "Desert Acclimation")) acclimation_desert_p = p;
    else if (acclimation_same(perks[p].name, "Volcano Acclimation")) acclimation_volcano_p = p;
    else if (acclimation_same(perks[p].name, "Snowy Mountains Acclimation"))
      acclimation_snowy_p = p;
  }
}

/* The area a quest map belongs to: 0 Desert, 1 Volcano, 2 Snowy, else -1. */
static int acclimation_area(u32 map) {
  switch (map) {
    case 3:
    case 17:
    case 27: /* Old Desert */
      return 0;
    case 5:
    case 19:
    case 29: /* Old Volcano */
      return 1;
    case 11:
    case 21:
    case 23: /* Snowy Mountains Peak */
      return 2;
    default:
      return -1;
  }
}

/* The perk named for the area, or 0. */
static u32 acclimation_perk(int area) {
  return area == 0   ? acclimation_desert_p
         : area == 1 ? acclimation_volcano_p
         : area == 2 ? acclimation_snowy_p
                     : 0;
}

/* Whether the owned perk for the quest's map doubles this drink. */
static int acclimation_doubles(int drink) {
  if (!save || (u32)rf_perks_acclimation != 1) return 0;
  if ((u32)rf_perks_acclimation_stage == 0) return 0;
  u8 *manager = *rf_perks_acclimation_stage;
  if (!manager) return 0;
  const int area = acclimation_area(*(u32 *)(manager + STAGE_MAP));
  acclimation_find();
  const u32 p = acclimation_perk(area);
  if (!p || !owned(p)) return 0;
  if (area == 0) return 1; /* Desert: both drinks */
  if (area == 1) return drink == ACCLIMATION_COOL;
  return drink == ACCLIMATION_HOT;
}

/* A drink of `frames`, as long as its perk makes it. */
static u32 acclimation_frames(u32 frames, int drink) {
  if (acclimation_doubles(drink)) frames *= 2;
  /* The timers are u16 (read with lhu): a longer drink stops at the most they hold. */
  return frames > 0xffff ? 0xffff : frames;
}

/* For a drink another hunter shares (wide-area.c), which doesn't come by hook 8's calls. */
u32 rf_perks_drink(u32 frames, u32 cool) {
  return acclimation_frames(frames, cool ? ACCLIMATION_COOL : ACCLIMATION_HOT);
}

/* Hook 8's calls: the Hot Drink's first, then the Cool Drink's. */
static int acclimation_call(struct rf_menu *m) {
  if ((u32)rf_perks_acclimation != 1) return 0;
  const u32 at = m->site - (u32)rf_perks_acclimation_site;
  if (at >= ACCLIMATION_CALLS) return 0;
  m->result = (s32)acclimation_frames(
      rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]), (int)at);
  m->handled = 1;
  return 1;
}

static int acclimation_built(u32 p) {
  if ((u32)rf_perks_acclimation != 1) return 0;
  acclimation_find();
  return p == acclimation_desert_p || p == acclimation_volcano_p || p == acclimation_snowy_p;
}
