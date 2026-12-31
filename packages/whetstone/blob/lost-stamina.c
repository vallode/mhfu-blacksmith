/*
 * Lost stamina (hud.lostStamina): past the end of the hunter's stamina bar, a
 * dim track runs on to the most it can be (150), notched at each Ration's
 * worth (25) from the bar's end, so a glance tells whether eating now would
 * be wasted. The health bar gets the same track back to the most health it
 * had this quest, no further than a sealed pact holds it (Frail, Glass).
 *
 * The game's gauge function (EU 0x088405E4) draws each bar's frame as long as
 * its maximum, `scale × max × 0.01` for health and `scale × max / 300` for
 * stamina (kept three times over: 75 to 450), from a layout table (EU
 * 0x0893B57C), then its end cap there. This draws on the HUD hook, just after
 * it: from the bar's end, a copy of the frame in see-through greys, a stop
 * closing it, the notches, then the game's end cap again over the seam. The widths are
 * worked out in single floats the way the game does, so the caps land on the
 * pixel. See src/patches/lost-stamina.ts, which finds the addresses below.
 */
/* @fpu: the bars' widths, in the game's own float arithmetic */
#include "rf.h"

/* Found per disc (src/patches/lost-stamina.ts). */
extern const u8 rf_lost_cap[];    /* cap(hud, x, y, sprite) */
extern const u8 rf_lost_fill[];   /* fill(hud, x, y, w, h, r, g, b, alpha) */
extern const u16 rf_lost_layout[]; /* the gauges' layout: health's 6 u16s, then stamina's */
/* Constant, not an address: on 1 or off 0, + 1. */
extern const u8 rf_lost_mode[];

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);
/* The health a sealed pact holds the hunter to (pact-keep.c), or 0. */
__attribute__((weak)) s32 rf_pact_health_cap(void);

/* Each bar's row of the layout table, in u16s: x, y, scale, frame height, (unused), cap y. */
#define LAYOUT_X 0
#define LAYOUT_Y 1
#define LAYOUT_SCALE 2
#define LAYOUT_H 3
#define LAYOUT_CAP_Y 5
#define HEALTH_ROW 0
#define STAMINA_ROW 6

/* The HUD's sprites: the bars' end caps. */
#define HEALTH_CAP 5
#define STAMINA_CAP 6
/* Each fill's rows under the frame's top, as the game draws them. */
#define HEALTH_FILL_Y 5
#define STAMINA_FILL_Y 1
#define FILL_H 2

#define STAMINA_TOP 450 /* 150 shown */
#define RATION 75       /* 25 shown */

/*
 * The track's frame, drawn in fills as the game's frame sprites are, in grey:
 * a black line each side of the fill's rows, a dark one between it and the
 * teeth's side, and a 2-pixel tooth every 8, in a black outline, in phase with
 * the game's frame (which starts at the bar's x).
 */
#define BLACK 0x000000
#define DARK 0x181818
#define TOOTH 0x707070
#define INSIDE 0x303030
#define TOOTH_STEP 8
#define TOOTH_AT 5 /* a tooth's first column, from the bar's x, mod TOOTH_STEP */
#define STOP_W 2   /* the stop that closes the track */
#define ALPHA 0x90 /* the track's fills, 56% */

static s16 peak;       /* the most health this quest */
static const u8 *seen; /* the hunter it's of */

static u32 chosen(void) {
  const struct rf_save_data *d = rf_save_data();
  const u8 c = d ? d->lost_stamina : 0;
  return c && c <= 2 ? c - 1u : (u32)rf_lost_mode - 1u;
}

/* A bar's width for `value`, as the game works it out: (int)(scale × (value × k)). */
static s32 width(const u16 *row, s32 value, float k) {
  return (s32)((float)row[LAYOUT_SCALE] * ((float)value * k));
}

static void fill(u8 *hud, s32 x, s32 y, s32 w, s32 h, u32 rgb, u32 alpha) {
  if (w > 0)
    rf_call9(rf_lost_fill, (u32)hud, (u32)x, (u32)y, (u32)w, (u32)h, rgb >> 16, (rgb >> 8) & 0xff,
             rgb & 0xff, alpha);
}

/* One row of the track's frame, `from` to `to`. */
static void row_fill(u8 *hud, s32 from, s32 to, s32 y, u32 rgb) {
  fill(hud, from, y, to - from, 1, rgb, ALPHA);
}

/*
 * The track from `max` to `top` on the bar `row`, notched every `step` from
 * `max` (0 for none); `up`, its teeth are over it (health's) rather than
 * under (stamina's). Then the game's end cap again at the bar's end.
 */
static void track(u8 *hud, const u16 *row, s32 max, s32 top, s32 step, float k, u32 cap, s32 fill_y,
                  int up) {
  if (top <= max) return;
  const s32 x = row[LAYOUT_X], y = row[LAYOUT_Y] + fill_y;
  const s32 end = x + width(row, max, k), last = x + width(row, top, k);
  if (last <= end) return;
  /* The fill's rows, a black line on the teeth's far side, a dark one and a black one on theirs. */
  const s32 side = up ? -1 : 1;
  const s32 near = up ? y - 1 : y + FILL_H, far = up ? y + FILL_H : y - 1;
  fill(hud, end, y, last - end, FILL_H, INSIDE, ALPHA);
  row_fill(hud, end, last, far, BLACK);
  row_fill(hud, end, last, near, DARK);
  const s32 base = near + side; /* the teeth's row, black between them */
  for (s32 px = end; px < last;) {
    const s32 phase = ((px - x) % TOOTH_STEP + TOOTH_STEP) % TOOTH_STEP;
    if (phase == TOOTH_AT && px + 2 <= last) {
      row_fill(hud, px, px + 2, base, TOOTH);
      row_fill(hud, px - 1, px + 3, base + side, BLACK);
      px += 2;
    } else {
      row_fill(hud, px, px + 1, base, BLACK);
      px++;
    }
  }
  /* The stop, over every row from the far line to the teeth's. */
  const s32 top_y = up ? base : far, bottom_y = up ? far : base;
  fill(hud, last, top_y, STOP_W, bottom_y - top_y + 1, TOOTH, ALPHA);
  fill(hud, last + STOP_W, top_y, 1, bottom_y - top_y + 1, BLACK, ALPHA);
  for (s32 v = max + step; step && v < top; v += step) fill(hud, x + width(row, v, k), y, 1, FILL_H, BLACK, 0xff);
  rf_call8(rf_lost_cap, (u32)hud, (u32)end, row[LAYOUT_CAP_Y], cap, 0, 0, 0, 0);
}

static void draw(u8 *hud) {
  if (!chosen() || (*(const u32 *)(hud + HUD_FLAGS) & 2)) return;
  u8 *hunter = *(u8 **)(hud + HUD_HUNTER);
  if (!hunter) return;
  const s16 hp_max = *(const s16 *)(hunter + UNIT_HP_MAX);
  if (hunter != seen || hp_max > peak) peak = hp_max;
  seen = hunter;
  s32 top = peak;
  const s32 cap = rf_pact_health_cap ? rf_pact_health_cap() : 0;
  if (cap > 0 && top > cap) top = cap;
  if (rf_ratio_vitals) rf_ratio_vitals();
  track(hud, &rf_lost_layout[HEALTH_ROW], hp_max, top, 0, 0.01f, HEALTH_CAP, HEALTH_FILL_Y, 1);
  track(hud, &rf_lost_layout[STAMINA_ROW], *(const s16 *)(hunter + HUNTER_STAMINA_MAX), STAMINA_TOP,
        RATION, 1.0f / 300.0f, STAMINA_CAP, STAMINA_FILL_Y, 0);
  if (rf_ratio_vitals && rf_ratio_middle_done) rf_ratio_middle_done();
}

/* Empty stomach (pact-keep.c) took the meal's health, as if it was never eaten: the most starts again. */
void rf_lost_health_anew(void) { seen = 0; }

/* A new quest starts the most health again. */
static void loaded(u8 *arg) {
  if (((struct rf_load *)arg)->phase == RF_LOAD_DEPART) seen = 0;
}

static void set(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < 2) d->lost_stamina = (u8)(choice + 1);
}

static const char *const names[2] = {"OFF", "ON"};
static const struct rf_setting setting = {
    "Lost stamina",
    "A dim track past your\nstamina bar's end to 150,\nnotched each Ration's\nworth. Health's runs back\nto its most this quest.",
    names,
    2,
    chosen,
    set,
    RF_GROUP_HUD,
    .kind = RF_ROW_SWITCH,
};

void rf_lost_stamina_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  if (rf_add_setting) rf_add_setting(&setting);
  rf_on(RF_HOOK_HUD, draw);
  rf_on(RF_HOOK_QUEST_LOAD, loaded);
}
