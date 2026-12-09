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
 * - Quick Sheathe: the sheathe action (id 5) plays motions 0x3EA/0x3EB and
 *   starts the next action once the animator's running bit (hunter +0xBC
 *   bit 0) clears. Raising the rates while it runs ends it sooner.
 * - Sprinter: the run action (id 31) sets its rates to 2.5 but its travel is
 *   a constant 5.0 a frame, not root motion. Raising the rates alone would
 *   only spin the legs, so the blob rewrites the run's two `lui` step words
 *   (5.0 to 6.25) while the perk is owned, and raises the rates to match; it
 *   puts the 5.0 back when the perk is gone and invalidates the caches.
 * - Which monster: the carve spot the hunter is at. find_spot scans the
 *   20-spot array behind the disc's global, matching the hunter's area,
 *   height and distance; the spot's pointer number names its species in the
 *   same table the Trophy perks read.
 *
 * What it found (EU; FUC has the same code at other addresses):
 * - The hunter's action id is the byte at +0x299 (71 gather, 74/124 carve,
 *   31 run, 5 sheathe); +0x1D4 is 0 during these actions in the savestates.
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
 * - The run's 5.0 step is built at EU 0x09A9E374 and 0x09A9E3B4 (6.25 is
 *   0x40C80000, so both are a `lui` word). The sheathe's animation end is
 *   the animator bit at +0xBC, as the run's is.
 */
#include "rf.h"

/* Found per disc (src/patches/perks-motion.ts). */
extern const u8 rf_perks_motion_site[];       /* the first call: a carve's motion start */
extern const u8 rf_perks_motion[];            /* 1 when its calls were found */
extern const u8 rf_perks_motion_find_spot[];  /* find_spot(quest, hunter) (the quest is unused) */
extern u8 rf_perks_motion_run_a[] __attribute__((weak)); /* the run's first 5.0-a-frame `lui` (written) */
extern u8 rf_perks_motion_run_b[] __attribute__((weak)); /* the run's second (written) */
extern const u8 rf_perks_motion_camera[] __attribute__((weak)); /* the renderer, whose subject is the hunter */
extern const u8 rf_perks_motion_hunter[];     /* its subject offset */
extern const u8 rf_perks_motion_species[] __attribute__((weak)); /* pointer number -> species */

/* The loader's imports, for writing the run's speed constant (see code-loader.md). */
void sceKernelDcacheWritebackAll(void);
void sceKernelIcacheInvalidateAll(void);

/* The calls: the two carve motion starts, then High Speed Gathering's check. */
#define MOTION_CALLS 3

/* The hunter's action (a byte), its animator rates, item timer and motion bit. */
#define MOTION_ACTION 0x299
#define MOTION_RATE_A 0x94
#define MOTION_RATE_B 0xd4
#define MOTION_TIMER 0x414
#define MOTION_RUNNING 0xbc /* bit 0: the animator is playing a motion */

/* The actions: hand gather, carves (subtypes 3 and 7), running and sheathing. */
#define MOTION_GATHER 71
#define MOTION_CARVE_BODY 74
#define MOTION_CARVE_OTHER 124
#define MOTION_RUN 31
#define MOTION_SHEATHE 5
#define MOTION_SHARPEN 97 /* plays motion 413; the whetstone applies at its frame 260 */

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
/* Quick Sheathe's rate (2.6f), and Sprinter's run rate (2.5 x 1.25 = 3.125f). */
#define MOTION_RATE_SHEATHE 0x40266666u
/* Field Sharpening: 2.5f, a quarter faster than the whetstone's 2.0. */
#define MOTION_RATE_SHARPEN 0x40200000u
#define MOTION_RATE_RUN 0x40480000u
/* Sprinter's step: the run's 5.0f/a frame rewritten to 6.25f (the `lui` words). */
#define MOTION_RUN_STEP 0x3c0340c8u
#define MOTION_RUN_STEP_OFF 0x3c0340a0u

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

static int motion_in_ram(const void *p) {
  const u32 a = (u32)p;
  return a >= 0x08800000 && a < 0x0a000000 && !(a & 3);
}
/* The hunter the renderer follows, or 0. */
static u8 *motion_local_hunter(void) {
  if ((u32)rf_perks_motion != 1) return 0;
  u8 *r = *(u8 **)rf_perks_motion_camera;
  if (!motion_in_ram(r)) return 0;
  u8 *h = *(u8 **)(r + (u32)rf_perks_motion_hunter);
  return motion_in_ram(h) ? h : 0;
}
static int motion_owned(const char *name) {
  for (u32 p = 1; p < PERKS; p++) {
    if (motion_same(perks[p].name, name)) return owned(p);
  }
  return 0;
}
/* Both playback rates, never lowering a faster one the game set. */
static void motion_raise_rates(u8 *h, u32 rate) {
  u32 *a = (u32 *)(h + MOTION_RATE_A);
  u32 *b = (u32 *)(h + MOTION_RATE_B);
  if (*a < rate) *a = rate;
  if (*b < rate) *b = rate;
}

/* Sprinter: the run's step is a constant, not root motion. Rewrite its two
 * `lui` words (5.0 to 6.25) when it's owned, and back when not; the game_task
 * overlay can be loaded again, so this checks every frame. */
static void motion_sprinter_code(void) {
  if (!(u32)rf_perks_motion_run_a || !(u32)rf_perks_motion_run_b) return;
  u32 *a = (u32 *)rf_perks_motion_run_a;
  u32 *b = (u32 *)rf_perks_motion_run_b;
  if (!motion_in_ram(a) || !motion_in_ram(b)) return;
  const u32 want = motion_owned("Sprinter") ? MOTION_RUN_STEP : MOTION_RUN_STEP_OFF;
  if (*a == want && *b == want) return;
  *a = want;
  *b = want;
  sceKernelDcacheWritebackAll();
  sceKernelIcacheInvalidateAll();
}

/* Each quest frame: the run's constant, then the rates of the carve, run or
 * sheathe being played. */
static void motion_quest_frame(u8 *hud) {
  (void)hud;
  if ((u32)rf_perks_motion != 1) return;
  motion_sprinter_code();
  u8 *h = motion_local_hunter();
  if (!h) {
    motion_clear();
    return;
  }
  const u8 action = h[MOTION_ACTION];
  if (motion_hunter) {
    if (motion_hunter != h || action != motion_action) motion_clear();
    else if (motion_speedup > MOTION_HUNDRED) {
      const u32 rate = motion_speedup >= MOTION_LORE ? MOTION_RATE_LORE : MOTION_RATE_GUIDE;
      motion_raise_rates(h, rate);
    }
  }
  if (action == MOTION_RUN && (u32)rf_perks_motion_run_a && motion_owned("Sprinter"))
    motion_raise_rates(h, MOTION_RATE_RUN);
  if (action == MOTION_SHEATHE && motion_owned("Quick Sheathe"))
    motion_raise_rates(h, MOTION_RATE_SHEATHE);
  if (action == MOTION_SHARPEN && motion_owned("Field Sharpening"))
    motion_raise_rates(h, MOTION_RATE_SHARPEN);
}

static void motion_loaded(u8 *load) {
  (void)load;
  motion_clear();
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
  if (h && h[MOTION_ACTION] == MOTION_GATHER && motion_owned("Forager")) {
    m->result = 1;
    m->handled = 1;
  }
  return 1;
}

static int motion_built(u32 p) {
  if ((u32)rf_perks_motion != 1) return 0;
  if (motion_same(perks[p].name, "Forager")) return 1;
  if (motion_same(perks[p].name, "Sprinter"))
    return (u32)rf_perks_motion_run_a != 0 && (u32)rf_perks_motion_camera != 0;
  if (motion_same(perks[p].name, "Quick Sheathe")) return (u32)rf_perks_motion_camera != 0;
  if (motion_starts_with(perks[p].name, "Field Guide: ")) return 1;
  if (!ends_with(perks[p].name, " Lore")) return 0;
  const gate_t *g = &perks[p].gate[0];
  return g->kind == G_MILESTONE && g->what >= CT_HUNT_BULLDROME && g->what <= CT_HUNT_UKANLOS;
}

static void motion_init(void) {
  rf_on(RF_HOOK_QUEST_FRAME, motion_quest_frame);
  rf_on(RF_HOOK_QUEST_LOAD, motion_loaded);
}
