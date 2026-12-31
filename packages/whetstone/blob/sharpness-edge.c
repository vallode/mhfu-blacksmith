/*
 * Sharpness edge (hud.sharpnessEdge): the cutting edge of the quest HUD's
 * blade is a bar of how much of the current sharpness colour is left. It's in
 * that colour, drains from the tip as hits wear the weapon, and starts full
 * again in the colour below. The blade's one call goes through the menu hook's
 * stub (known by its `game`), so the edge is filled over the sprite. See
 * src/patches/sharpness-edge.ts, which finds the addresses below on each disc.
 */
#include "rf.h"

/* Found per disc (src/patches/sharpness-edge.ts). */
extern const u8 rf_edge_blade[];     /* blade(hud): draws the quest HUD's blade and its glow */
extern const u32 rf_edge_level_fn[]; /* level(hunter, sharpness) */
extern const u8 rf_edge_fill[];      /* fill(hud, x, y, w, h, r, g, b, alpha) */
extern const u32 rf_edge_colours[];  /* the bar's colour a level, blue first; colour-blind.c's to change */
/* Constant, not an address: on 1 or off 0, + 1. */
extern const u8 rf_edge_mode[];

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

#define HIDDEN 0x12
#define LEVELS 7

#define SPENT 0x383838

#define OUTLINE 0x000000

/*
 * The edge of the blade's sprite, hilt to tip, in screen pixels: runs of
 * columns with the rows the edge takes in them. The outline under it is drawn
 * too: on a smaller HUD the sprite's rows and ours can round differently, and
 * its edge showed under the bar.
 */
/*
 * At half size or less, a sprite pixel is half a screen pixel or less, and a
 * screen pixel at a step of the edge can take the sprite's white edge while
 * none of our runs covers it. There each run reaches a pixel further right
 * and down, under the next run and the outline, so the steps close.
 */
#define HALF 0x8000 /* rf_ratio_size's, 16.16 */
#define FROM 70
#define TO 101
struct run {
  u8 x, end, top, bottom;
};
#define RUNS 7
static const struct run sharp_runs[RUNS] = {{70, 90, 37, 39},  {90, 91, 36, 39}, {91, 95, 36, 38},
                                            {95, 97, 35, 37},  {97, 99, 34, 36}, {99, 100, 33, 35},
                                            {100, 101, 33, 34}};
/* Red's sprite is a row shorter: its edge is a row higher, short of the tip. */
static const struct run red_runs[RUNS] = {{70, 90, 36, 38},  {90, 91, 35, 38}, {91, 95, 35, 37},
                                          {95, 97, 34, 36},  {97, 99, 33, 35}, {99, 100, 33, 34},
                                          {100, 101, 33, 34}};

/*
 * The game draws red (level 0) and orange (1) with chipped sprites (EU's table
 * of a sprite a level is at 0x08938858): their edge is a zigzag, whose points
 * rise a row over the bar, one every `step` columns from TOOTH. The points are
 * the bar's too; its bottom stays straight.
 */
#define TOOTH 72
static const struct blade {
  const struct run *runs;
  u8 teeth_y, step;
} blades[] = {{red_runs, 35, 5}, {sharp_runs, 36, 4}, {sharp_runs, 0, 0}};

static u32 level_of(u8 *hunter, s32 sharpness) {
  return ((u32(*)(u8 *, s32))rf_edge_level_fn[0])(hunter, sharpness) & 0xff;
}

/* The most sharpness, up to max, whose level is below `level`; 0 if none is. */
static s32 top_below(u8 *hunter, s32 max, u32 level) {
  s32 lo = 0, hi = max;
  while (lo < hi) { /* the level rises with sharpness */
    const s32 mid = (lo + hi + 1) / 2;
    if (level_of(hunter, mid) < level) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

static void fill(u8 *hud, s32 x, s32 y, s32 w, s32 h, u32 rgb) {
  rf_call9(rf_edge_fill, (u32)hud, x, y, w, h, (rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff,
           0xff);
}

static u32 chosen(void) {
  const struct rf_save_data *d = rf_save_data();
  const u8 c = d ? d->sharpness_edge : 0;
  return c && c <= 2 ? c - 1u : (u32)rf_edge_mode - 1u;
}

static void draw(u8 *hud) {
  if (*(const u32 *)(hud + HUD_FLAGS) & HIDDEN) return;
  u8 *hunter = *(u8 **)(hud + HUD_HUNTER);
  if (!hunter || hunter[HUNTER_WEAPON_KIND] != EQUIPMENT_MELEE) return;
  const s32 max = *(const s16 *)(hunter + HUNTER_SHARPNESS_MAX);
  s32 left = *(const s16 *)(hunter + HUNTER_SHARPNESS);
  if (max <= 0) return;
  if (left > max) left = max;
  if (left < 0) left = 0;
  const u32 level = level_of(hunter, left);
  if (level >= LEVELS) return;
  const s32 from = top_below(hunter, max, level);
  const s32 span = top_below(hunter, max, level + 1) - from;
  /* Rounded up: the last point of a colour still shows. */
  const s32 end = FROM + (span > 0 ? ((left - from) * (TO - FROM) + span - 1) / span : 0);
  const struct blade *b = &blades[level < 2 ? level : 2];
  const u32 colour = rf_edge_colours[level];
  const s32 pad = rf_ratio_size && rf_ratio_size() <= HALF;
  for (u32 k = 0; k < RUNS; k++) {
    const struct run *r = &b->runs[k];
    const s32 cut = end < r->x ? r->x : end < r->end ? end : r->end;
    const s32 h = r->bottom - r->top + pad;
    if (cut > r->x) fill(hud, r->x, r->top, cut - r->x + (cut == r->end ? pad : 0), h, colour);
    if (cut < r->end) fill(hud, cut, r->top, r->end - cut + pad, h, SPENT);
  }
  /* After the runs: a padded run reaches into the outline under it. */
  for (u32 k = 0; k < RUNS; k++) {
    const struct run *r = &b->runs[k];
    fill(hud, r->x, r->bottom, r->end - r->x, 1, OUTLINE);
  }
  for (s32 x = TOOTH; b->step && x < sharp_runs[0].end; x += b->step)
    fill(hud, x, b->teeth_y, 1, 1, x < end ? colour : SPENT);
}

static void blade(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->game != rf_edge_blade || m->handled) return;
  if (!chosen()) return; /* the game's call runs as it was */
  const u32 *a = m->args;
  m->result = (s32)rf_call8(rf_edge_blade, a[0], a[1], a[2], a[3], 0, 0, 0, 0);
  m->handled = 1;
  draw((u8 *)a[0]);
}

static void set(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < 2) d->sharpness_edge = (u8)(choice + 1);
}

static const char *const names[2] = {"OFF", "ON"};
static const struct rf_setting setting = {
    "Sharpness edge",
    "The edge of the quest's\nblade shows how much of\nyour sharpness color is\nleft.",
    names,
    2,
    chosen,
    set,
    RF_GROUP_HUD,
    .kind = RF_ROW_SWITCH,
};

void rf_sharpness_edge_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  if (rf_add_setting) rf_add_setting(&setting);
  rf_on(RF_HOOK_MENU, blade);
}
