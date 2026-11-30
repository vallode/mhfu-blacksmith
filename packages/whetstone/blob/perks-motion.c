/*
 * Guild perks: carving quicker and gathering by hand quicker (guild.perks).
 *
 * - Forager: the hand gather's action (id 71) asks High Speed Gathering's
 *   own check, has_skill(hunter, 0x8B). Answering 1 runs the game's code,
 *   which sets the animator's playback rates (hunter +0x94 and +0xD4) from
 *   2.0 to 2.6. Picks and bug nets ask the same skill on their own branches;
 *   the action id keeps this to hand gathering.
 * - The elders' Lores (Kirin, Teostra, Chameleos, Kushala) and the five
 *   Field Guides: a carve of a monster they cover sets both rates and the
 *   item timer (hunter +0x414) together, as the skill does for a gather. The
 *   timer is set when the carve's motion starts; the rates are raised again
 *   every quest frame, because the game's own start code writes its value
 *   after the first frame. Lore is 1.3 times the base rate (High Speed
 *   Gathering's 2.6/2.0), a guide half as much faster (1.15); if both cover
 *   a monster the faster wins, and a faster rate the game itself set is
 *   never lowered.
 * - Which monster: the carve spot the hunter is at. find_spot scans the
 *   20-spot array behind the disc's global, matching the hunter's area,
 *   height and distance; the spot's pointer number names its species in the
 *   same table the Trophy perks read.
 *
 * What it found (EU; FUC has the same code at other addresses):
 * - game_task's action update (EU 0x09AA0D08) sets +0x414 to 60 on the
 *   action's first frame, starts the carve motions at +0xD0 (action 124) and
 *   +0x1B4 (action 74), and asks has_skill 0x8B at +0xDC for a hand gather
 *   or the other carve. The hunter is released only when the item timer has
 *   run out and the motion ended, so a shorter timer alone keeps the lock
 *   (the old live test) and a faster motion alone never brings the item.
 * - The EBOOT animator step (EU 0x088D5C7C) clamps the rates to at least 2.0
 *   for motion ids 0x195, 0x1A3, 0x19F and 0x1A2 and keeps a higher one.
 * - find_spot (EU 0x0886CEA8) is found per disc; it reads the spot array's
 *   global itself, and a spot's kind 2 marks a body or tail carve. Its quest
 *   argument isn't read, so the blob passes 0.
 *
 * Not built: Sprinter and Quick Sheathe. MHFU has no run or sheathe speed
 * skill, and no savestate shows a run or a sheathe to find the action id and
 * prove that the rate moves the hunter farther or ends the action sooner.
 */
#include "rf.h"

/* Found per disc (src/patches/perks-motion.ts). */
extern const u8 rf_perks_motion_site[];       /* the first call: a carve's motion start */
extern const u8 rf_perks_motion[];            /* 1 when its calls were found */
extern const u8 rf_perks_motion_find_spot[];  /* find_spot(quest, hunter) (the quest is unused) */
extern const u8 rf_perks_motion_species[] __attribute__((weak)); /* pointer number -> species */

/* The calls: the two carve motion starts, then High Speed Gathering's check. */
#define MOTION_CALLS 3

/* The hunter's action (a byte), its animator rates and its item timer. */
#define MOTION_ACTION 0x1d4
#define MOTION_RATE_A 0x94
#define MOTION_RATE_B 0xd4
#define MOTION_TIMER 0x414

/* The actions: hand gather, body carve (subtype 3) and the other carve (subtype 7). */
#define MOTION_GATHER 71
#define MOTION_CARVE_BODY 74
#define MOTION_CARVE_OTHER 124

/* A carve spot record, as find_spot returns it. */
#define MOTION_SPOT_POINTER 0x10
#define MOTION_SPOT_KIND 0x14
#define MOTION_CARVE_SPOT 2
#define MOTION_POINTERS 1088

/* The perk's speedup over the base 2.0, in percent. */
#define MOTION_HUNDRED 100
#define MOTION_LORE 130
#define MOTION_GUIDE 115
#define MOTION_TIMER_BASE 60
/* The rates those speedups give: 2.6f and 2.3f, as IEEE-754 words (the blob
 * is soft-float; all these values are positive, so the words compare). */
#define MOTION_RATE_LORE 0x40266666u
#define MOTION_RATE_GUIDE 0x40133333u

/* The carve being played, and the speedup its monster's perks give. */
static u8 *motion_hunter;
static u8 motion_action;
static u32 motion_speedup;

static int motion_same(const char *a, const char *b) {
  while (*a && *a == *b) a++, b++;
  return *a == *b;
}
static int motion_starts_with(const char *s, const char *head) {
  while (*head) {
    if (*s++ != *head++) return 0;
  }
  return 1;
}
static void motion_clear(void) {
  motion_hunter = 0;
  motion_action = 0;
  motion_speedup = 0;
}

static int motion_row_has(const u8 *row, u32 species) {
  for (u32 k = 0; k < HUNT_SPECIES; k++) {
    if (row[k] == species) return 1;
  }
  return 0;
}
/* A guide's monster islands: the Sighting perks on its row, by their hunt counter. */
static int motion_guide_covers(u32 guide, u32 species) {
  for (u32 q = 1; q < PERKS; q++) {
    if (perks[q].from != (s16)guide) continue;
    if (!ends_with(perks[q].name, " Sighting")) continue;
    const gate_t *g = &perks[q].gate[0];
    if (g->kind != G_MILESTONE || g->what < CT_HUNT_BULLDROME || g->what > CT_HUNT_UKANLOS)
      continue;
    if (motion_row_has(hunt_species[g->what], species)) return 1;
  }
  return 0;
}
/* The speedup owned Lores and guides give a species, or 0. */
static u32 motion_cover(u32 species) {
  u32 speedup = 0;
  for (u32 p = 1; p < PERKS; p++) {
    if (!owned(p)) continue;
    if (motion_starts_with(perks[p].name, "Field Guide: ")) {
      if (motion_guide_covers(p, species) && speedup < MOTION_GUIDE) speedup = MOTION_GUIDE;
      continue;
    }
    const gate_t *g = &perks[p].gate[0];
    if (g->kind != G_MILESTONE || g->what < CT_HUNT_BULLDROME || g->what > CT_HUNT_UKANLOS)
      continue;
    if (ends_with(perks[p].name, " Lore") && motion_row_has(hunt_species[g->what], species) &&
        speedup < MOTION_LORE)
      speedup = MOTION_LORE;
  }
  return speedup;
}

/* The carve spot the hunter is at, from the game's own find_spot (the nearest
 * record in their area, height band and radius). The quest argument isn't
 * read by it; the spot array is the game's global. */
static u8 *motion_spot(u8 *h) {
  if ((u32)rf_perks_motion != 1) return 0;
  return (u8 *)rf_call8(rf_perks_motion_find_spot, 0, (u32)h, 0, 0, 0, 0, 0, 0);
}
/* The carve's monster and the speedup its owned perks give, or 0. */
static u32 motion_carve_speedup(u8 *h) {
  const u8 *table = rf_perks_motion_species;
  if ((u32)rf_perks_motion != 1 || !table) return 0;
  u8 *spot = motion_spot(h);
  if (!spot || *(const u16 *)(spot + MOTION_SPOT_KIND) != MOTION_CARVE_SPOT) return 0;
  const u32 pointer = *(const u16 *)(spot + MOTION_SPOT_POINTER);
  if (pointer >= MOTION_POINTERS) return 0;
  const u32 species = table[pointer];
  return species ? motion_cover(species) : 0;
}

/* A carve's motion starts: if its monster's Lores or guides cover it, its
 * item timer is shortened to match the faster animation, and the rate is
 * raised each quest frame from here. */
static void motion_start(u8 *h) {
  if (!h) return;
  const u8 action = h[MOTION_ACTION];
  if (action != MOTION_CARVE_BODY && action != MOTION_CARVE_OTHER) {
    motion_clear();
    return;
  }
  const u32 speedup = motion_carve_speedup(h);
  if (speedup <= MOTION_HUNDRED) {
    motion_clear();
    return;
  }
  motion_hunter = h;
  motion_action = action;
  motion_speedup = speedup;
  *(u32 *)(h + MOTION_TIMER) =
      (u32)(MOTION_TIMER_BASE * MOTION_HUNDRED + speedup / 2) / speedup;
}

/* While a covered carve runs, keep both playback rates at the perk's rate,
 * never lowering a faster one the game set (its High Speed Gathering). */
static void motion_quest_frame(u8 *hud) {
  (void)hud;
  if (!motion_hunter || (u32)rf_perks_motion != 1) return;
  if (motion_hunter[MOTION_ACTION] != motion_action) {
    motion_clear();
    return;
  }
  if (motion_speedup <= MOTION_HUNDRED) return;
  const u32 rate = motion_speedup >= MOTION_LORE ? MOTION_RATE_LORE : MOTION_RATE_GUIDE;
  u32 *a = (u32 *)(motion_hunter + MOTION_RATE_A);
  u32 *b = (u32 *)(motion_hunter + MOTION_RATE_B);
  if (*a < rate) *a = rate;
  if (*b < rate) *b = rate;
}

static void motion_loaded(u8 *load) {
  (void)load;
  motion_clear();
}

static int motion_forager(void) {
  for (u32 p = 1; p < PERKS; p++) {
    if (motion_same(perks[p].name, "Forager")) return owned(p);
  }
  return 0;
}

/* Hook 8's calls: the motion starts, then High Speed Gathering's check. */
static int motion_call(struct rf_menu *m) {
  if ((u32)rf_perks_motion != 1) return 0;
  const u32 at = m->site - (u32)rf_perks_motion_site;
  if (at >= MOTION_CALLS) return 0;
  if (at == 0 || at == 1) {
    motion_start((u8 *)m->args[0]);
    return 1;
  }
  /* A has_skill(hunter, 0x8B) call for a hand gather: 1 is the skill. */
  u8 *h = (u8 *)m->args[0];
  if (h && h[MOTION_ACTION] == MOTION_GATHER && motion_forager()) {
    m->result = 1;
    m->handled = 1;
  }
  return 1;
}

static int motion_built(u32 p) {
  if ((u32)rf_perks_motion != 1) return 0;
  if (motion_same(perks[p].name, "Forager")) return 1;
  if (motion_starts_with(perks[p].name, "Field Guide: ")) return 1;
  if (!ends_with(perks[p].name, " Lore")) return 0;
  const gate_t *g = &perks[p].gate[0];
  return g->kind == G_MILESTONE && g->what >= CT_HUNT_BULLDROME && g->what <= CT_HUNT_UKANLOS;
}

static void motion_init(void) {
  rf_on(RF_HOOK_QUEST_FRAME, motion_quest_frame);
  rf_on(RF_HOOK_QUEST_LOAD, motion_loaded);
}
