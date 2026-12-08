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

#define HUD_HUNTER 0x530
#define HUD_FLAGS 0x1194 /* u32: 2 hides the gauges, 0x10 the sharpness */
#define HIDDEN 0x12
#define WEAPON_KIND 0x4e9 /* u8: 5 for a Blademaster's */
#define MELEE 5
#define SHARPNESS 0x10f2    /* s16: what's left */
#define SHARPNESS_MAX 0x60c /* s16: the bar's length */
#define LEVELS 7

#define SPENT 0x383838

#define OUTLINE 0x000000

/*
 * The edge of the blade's sprite, hilt to tip, in screen pixels: runs of
 * columns with the rows the edge takes in them. The outline under it is drawn
 * too: on a smaller HUD the sprite's rows and ours can round differently, and
 * its edge showed under the bar.
 */
#define FROM 70
#define TO 101
static const struct run {
  u8 x, end, top, bottom;
} runs[] = {{70, 90, 37, 39}, {90, 91, 36, 39},  {91, 95, 36, 38},  {95, 97, 35, 37},
            {97, 99, 34, 36}, {99, 100, 33, 35}, {100, 101, 33, 34}};

/*
 * The row over the first run. The sharp blade's sprite has its outline there,
 * but the orange and red ones nick the edge, and the tops of their white teeth
 * showed above the bar: the outline goes over them.
 */
#define TEETH_Y 36
#define TEETH_END 89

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
  if (!hunter || hunter[WEAPON_KIND] != MELEE) return;
  const s32 max = *(const s16 *)(hunter + SHARPNESS_MAX);
  s32 left = *(const s16 *)(hunter + SHARPNESS);
  if (max <= 0) return;
  if (left > max) left = max;
  if (left < 0) left = 0;
  const u32 level = level_of(hunter, left);
  if (level >= LEVELS) return;
  const s32 from = top_below(hunter, max, level);
  const s32 span = top_below(hunter, max, level + 1) - from;
  /* Rounded up: the last point of a colour still shows. */
  const s32 end = FROM + (span > 0 ? ((left - from) * (TO - FROM) + span - 1) / span : 0);
  for (u32 k = 0; k < sizeof runs / sizeof runs[0]; k++) {
    const struct run *r = &runs[k];
    const s32 cut = end < r->x ? r->x : end < r->end ? end : r->end;
    const s32 h = r->bottom - r->top;
    if (cut > r->x) fill(hud, r->x, r->top, cut - r->x, h, rf_edge_colours[level]);
    if (cut < r->end) fill(hud, cut, r->top, r->end - cut, h, SPENT);
    fill(hud, r->x, r->bottom, r->end - r->x, 1, OUTLINE);
  }
  fill(hud, FROM, TEETH_Y, TEETH_END - FROM, 1, OUTLINE);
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
};

void rf_sharpness_edge_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  if (rf_add_setting) rf_add_setting(&setting);
  rf_on(RF_HOOK_MENU, blade);
}
