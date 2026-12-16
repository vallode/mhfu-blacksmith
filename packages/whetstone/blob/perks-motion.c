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
 * - Quick Sheathe: the sheathe action (id 5) plays motions 0x3EA/0x3EB (and
 *   0x3E9 or 0x3F2) and starts the next action once the animator's running
 *   bit (hunter +0xBC bit 0) clears. The animator sets these motions' rates
 *   itself every frame, as 2.0 times the hunter's speed (+0x69C), so the perk
 *   sets that speed to 1.3 while the sheathe runs; changing action puts it
 *   back to 1.0.
 * - Sprinter: the run action (id 31) sets its rates to 2.5 every frame (the
 *   animator leaves the run's motion alone) and moves a constant 5.0 a frame,
 *   not by root motion. While the perk is owned the blob rewrites the run's
 *   four 2.5 `lui` words to 3.125 and its two 5.0 step words to 6.25, and
 *   puts the game's back when it's gone.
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
 * - The EBOOT animator step (EU 0x088D5C7C) runs after the action update. It
 *   leaves the rates alone for motions 3 (the run), 0x22, 0x23 and 0x731,
 *   clamps them to at least 2.0 for 0x195-0x1A7 (gathering, carving,
 *   sharpening; a higher one stays), and sets them to 2.0 x hunter +0x69C for
 *   every other motion. So raised rates stick for carves, gathers and the
 *   whetstone, but not for the sheathe, and the run's own 2.5 is written over
 *   them by the next action update. The action change (EU 0x09A67530) sets
 *   +0x69C to 1.0; nothing in the sheathe reads it but the animator.
 * - find_spot (EU 0x0886CEA8) is found per disc; it reads the spot array's
 *   global itself, and a spot's kind 2 marks a body or tail carve. Its quest
 *   argument isn't read, so the blob passes 0.
 * - The run (EU 0x09A9E188) builds its 2.5 rate with `lui $v0, 0x4020` at
 *   +0x3C, +0x80, +0xAC and +0xD8 (the last on every frame after the first)
 *   and its 5.0 step at +0x1EC and +0x22C (EU 0x09A9E374 and 0x09A9E3B4);
 *   3.125 and 6.25 are `lui` words too. Several of these are branch targets,
 *   where PPSSPP before 2.0 puts its own word while the code is compiled, so
 *   the blob never reads them back: it writes them on the first quest frame
 *   after a quest load and whenever the perk is gained or lost.
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/perks-motion.ts). */
extern const u8 rf_perks_motion_site[];       /* the first call: a carve's motion start */
extern const u8 rf_perks_motion[];            /* 1 when its calls were found */
extern const u8 rf_perks_motion_find_spot[];  /* find_spot(quest, hunter) (the quest is unused) */
extern u8 rf_perks_motion_run[] __attribute__((weak)); /* the run action, whose words Sprinter writes */
extern const u8 rf_perks_motion_camera[] __attribute__((weak)); /* the renderer, whose subject is the hunter */
extern const u8 rf_perks_motion_hunter[];     /* its subject offset */
extern const u8 rf_perks_motion_species[] __attribute__((weak)); /* pointer number -> species */

/* The loader's imports, for writing the run's speed constant (see code-loader.md). */
void sceKernelDcacheWritebackAll(void);
void sceKernelIcacheInvalidateAll(void);

/* The calls: the two carve motion starts, then High Speed Gathering's check. */
#define MOTION_CALLS 3

/* The hunter's action (a byte), its animator rates, item timer and motion bit. */
#define MOTION_RATE_A 0x94
#define MOTION_RATE_B 0xd4
#define MOTION_RUNNING 0xbc /* bit 0: the animator is playing a motion */
#define MOTION_SPEED 0x69c  /* f32: the animator's 2.0 is multiplied by it */

/* The actions: hand gather, carves (subtypes 3 and 7), running and sheathing. */
#define MOTION_GATHER 71
#define MOTION_CARVE_BODY 74
#define MOTION_CARVE_OTHER 124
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
/* Quick Sheathe's speed, 1.3f: the sheathe's rates 2.0 to 2.6. */
#define MOTION_SPEED_SHEATHE 0x3fa66666u
/* Field Sharpening: 2.5f, a quarter faster than the whetstone's 2.0. */
#define MOTION_RATE_SHARPEN 0x40200000u

/* The run's words Sprinter writes (src/patches/perks-motion.ts checks them on
 * each disc): the rate, `lui $v0` 2.5f to 3.125f, and the step, `lui $v1`
 * 5.0f to 6.25f, each a quarter more. */
#define MOTION_RUN_WORDS 6
static const u16 motion_run_at[MOTION_RUN_WORDS] = {0x3c, 0x80, 0xac, 0xd8, 0x1ec, 0x22c};
static const u32 motion_run_game[MOTION_RUN_WORDS] = {
    0x3c024020u, 0x3c024020u, 0x3c024020u, 0x3c024020u, 0x3c0340a0u, 0x3c0340a0u};
static const u32 motion_run_fast[MOTION_RUN_WORDS] = {
    0x3c024048u, 0x3c024048u, 0x3c024048u, 0x3c024048u, 0x3c0340c8u, 0x3c0340c8u};
/* What the run's words hold, as far as the blob knows: not written this quest
 * yet, the game's, or Sprinter's. */
#define RUN_UNKNOWN 0
#define RUN_GAME 1
#define RUN_FAST 2
static u8 motion_run_words;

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
/* A guide's monster islands: the perks off it gated by a monster's hunts (a Lore aside), by
 * that counter. */
static int motion_guide_covers(u32 guide, u32 species) {
  for (u32 q = 1; q < PERKS; q++) {
    if (perks[q].from != (s16)guide) continue;
    if (ends_with(perks[q].name, " Lore")) continue;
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
  const u8 action = h[UNIT_ACTION];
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
  *(u32 *)(h + HUNTER_TIMER) =
      (u32)(MOTION_TIMER_BASE * MOTION_HUNDRED + speedup / 2) / speedup;
}

/* The hunter the renderer follows, or 0. */
static u8 *motion_local_hunter(void) {
  if ((u32)rf_perks_motion != 1 || !(u32)rf_perks_motion_camera) return 0;
  u8 *r = *(u8 **)rf_perks_motion_camera;
  if (!rf_in_ram_words(r)) return 0;
  u8 *h = *(u8 **)(r + (u32)rf_perks_motion_hunter);
  return rf_in_ram_words(h) ? h : 0;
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

/* Sprinter: the run's rate and step are constants in its code. Write
 * Sprinter's words when it's owned and the game's when not, without reading
 * them back (see the top): on the first quest frame after a load, since
 * game_task may be new, and when the perk changes. */
static void motion_sprinter_code(void) {
  if (!(u32)rf_perks_motion_run) return;
  u32 *run = (u32 *)rf_perks_motion_run;
  if (!rf_in_ram_words(run) || !rf_in_ram_words(run + motion_run_at[MOTION_RUN_WORDS - 1] / 4))
    return;
  const u8 want = motion_owned("Sprinter") ? RUN_FAST : RUN_GAME;
  if (motion_run_words == want) return;
  const u32 *words = want == RUN_FAST ? motion_run_fast : motion_run_game;
  for (u32 k = 0; k < MOTION_RUN_WORDS; k++) run[motion_run_at[k] / 4] = words[k];
  motion_run_words = want;
  sceKernelDcacheWritebackAll();
  sceKernelIcacheInvalidateAll();
}

/* Each quest frame: the run's words, then the rates of the carve or
 * sharpening, or the speed of the sheathe, being played. */
static void motion_quest_frame(u8 *hud) {
  (void)hud;
  if ((u32)rf_perks_motion != 1) return;
  motion_sprinter_code();
  u8 *h = motion_local_hunter();
  if (!h) {
    motion_clear();
    return;
  }
  const u8 action = h[UNIT_ACTION];
  const int base = h[UNIT_ACTION_GROUP] == 0; /* sheathe and sharpen are group 0's */
  if (motion_hunter) {
    if (motion_hunter != h || action != motion_action) motion_clear();
    else if (motion_speedup > MOTION_HUNDRED) {
      const u32 rate = motion_speedup >= MOTION_LORE ? MOTION_RATE_LORE : MOTION_RATE_GUIDE;
      motion_raise_rates(h, rate);
    }
  }
  if (base && action == MOTION_SHEATHE && motion_owned("Quick Sheathe")) {
    u32 *speed = (u32 *)(h + MOTION_SPEED);
    if (*speed < MOTION_SPEED_SHEATHE) *speed = MOTION_SPEED_SHEATHE;
  }
  if (base && action == MOTION_SHARPEN && motion_owned("Field Sharpening"))
    motion_raise_rates(h, MOTION_RATE_SHARPEN);
}

static void motion_loaded(u8 *load) {
  (void)load;
  motion_clear();
  /* game_task may have been loaded again, with the game's words. */
  motion_run_words = RUN_UNKNOWN;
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
  if (h && h[UNIT_ACTION] == MOTION_GATHER && motion_owned("Forager")) {
    m->result = 1;
    m->handled = 1;
  }
  return 1;
}

static int motion_built(u32 p) {
  if ((u32)rf_perks_motion != 1) return 0;
  if (motion_same(perks[p].name, "Forager")) return 1;
  if (motion_same(perks[p].name, "Sprinter"))
    return (u32)rf_perks_motion_run != 0;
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
