/*
 * The Bestiary's Vitals perks (part of guild.perks): a health gauge, under the
 * hunter's name plate, for a monster whose Vitals is owned.
 *
 * Every "<Monster> Vitals" covers the monster, its subspecies and its rare
 * species, through the same hunt counter rows as Sighting, Tracks, Nerve and
 * Trophy. While one of them is alive in the hunter's area, this draws a short
 * gauge below the name plate (monster-gauge.h), two at most. Where
 * hud.monsterHp is in, it draws them with its own. A dead monster is at
 * 0 HP and a captured one leaves its spawn record's state at 8, so both lose
 * their gauge.
 *
 * It draws on RF_HOOK_HUD, just after the game's own gauges, so it needs no
 * hook 8 call. The monster manager, the species table, the HUD's gauge
 * routines and the capture record come from the addresses hud.monsterHp
 * already finds (src/patches/monster-hp.ts), under this track's own externs.
 * The position is hud.monsterHp's: the HUD's own layout table (EU
 * 0x0893B57C) puts the hunter's health and stamina bars at x=56, y=12 and
 * y=21, and the panel's item bar below them at y=72, so the monster gauges
 * line up on the panel's left edge under it, where randomfu's monster health
 * gauges were played. ratio.c squashes the HUD and these draws alike, so it
 * stays under the plate at every screen ratio.
 */
#include "rf.h"
#include "monster-gauge.h"

/* Found per disc (src/patches/perks-vitals.ts); 0 means not built. */
extern const u8 rf_perks_vitals[];              /* 1 when the game's code was found */
extern const u8 rf_perks_vitals_game_task[];    /* game_task.ovl's load address */
extern u8 *const rf_perks_vitals_monsters[];    /* the global holding the monster manager */
extern const u8 rf_perks_vitals_em_chunks[];    /* game_task's per-species table */
extern const u8 rf_perks_vitals_hud_frame[];    /* frame(hud, x, y, w, h, sprite) */
extern const u8 rf_perks_vitals_hud_fill[];     /* fill(hud, x, y, w, h, r, g, b) */
extern const u8 rf_perks_vitals_hud_sprite[] __attribute__((weak)); /* sprite(hud, x, y, w, h, sprite), stretched */
extern const u8 rf_perks_vitals_hud_sprites[];  /* the HUD's sprite table that `sprite` indexes */
__attribute__((weak)) extern u8 *const rf_felyne_units[]; /* felyne-fling.ts: the unit manager */

/* The HUD: bit 1 of +0x1194 hides the gauges (the gauge routine checks it too). */
#define VITALS_HUD_GAUGES_HIDDEN 2

#define VITALS_ROWS 2
/* The hunter's health red. */
#define VITALS_R 0xc0
#define VITALS_G 0x10
#define VITALS_B 0x10

/* A Vitals perk has no hunt counter gate of its own (it wants Tracks), so its
 * name names its monster: the prefix in front of " Vitals", and the counter
 * whose species row (with the subspecies and rare species) it covers. */
typedef struct {
  const char *monster;
  u16 counter;
} vitals_row_t;
static const vitals_row_t vitals_rows[] = {
    {"Bulldrome", CT_HUNT_BULLDROME},
    {"Cephadrome", CT_HUNT_CEPHADROME},
    {"Daimyo", CT_HUNT_DAIMYO_HERMITAUR},
    {"Congalala", CT_HUNT_CONGALALA},
    {"Kut-Ku", CT_HUNT_YIAN_KUT_KU},
    {"Gypceros", CT_HUNT_GYPCEROS},
    {"Khezu", CT_HUNT_KHEZU},
    {"Plesioth", CT_HUNT_PLESIOTH},
    {"Blangonga", CT_HUNT_BLANGONGA},
    {"Rathian", CT_HUNT_RATHIAN},
    {"Rathalos", CT_HUNT_RATHALOS},
    {"Basarios", CT_HUNT_BASARIOS},
    {"Tigrex", CT_HUNT_TIGREX},
    {"Diablos", CT_HUNT_DIABLOS},
    {"Gravios", CT_HUNT_GRAVIOS},
    {"Hypnoc", CT_HUNT_HYPNOCATRICE},
    {"Rajang", CT_HUNT_RAJANG},
    {"Narga", CT_HUNT_NARGACUGA},
    {"Akantor", CT_HUNT_AKANTOR},
    {"Lavasioth", CT_HUNT_LAVASIOTH},
    {"Ukanlos", CT_HUNT_UKANLOS},
};

static int vitals_starts(const char *s, const char *prefix) {
  while (*prefix) {
    if (*s++ != *prefix++) return 0;
  }
  return 1;
}

/* The counter whose species row a Vitals perk covers, or -1 when it isn't one. */
static int vitals_counter(u32 p) {
  if (p == ROOT || !ends_with(perks[p].name, " Vitals")) return -1;
  for (u32 k = 0; k < sizeof vitals_rows / sizeof vitals_rows[0]; k++) {
    if (vitals_starts(perks[p].name, vitals_rows[k].monster)) return vitals_rows[k].counter;
  }
  return -1;
}

static int vitals_named(u32 p) { return vitals_counter(p) >= 0; }

/* Whether an owned Vitals perk covers `species` (its subspecies and rare species too). */
static int vitals_covers(u32 species) {
  for (u32 p = 1; p < PERKS; p++) {
    const int counter = vitals_counter(p);
    if (counter < 0 || !owned(p)) continue;
    const u8 *row = hunt_species[counter];
    for (u32 k = 0; k < HUNT_SPECIES; k++) {
      if (row[k] == species) return 1;
    }
  }
  return 0;
}

static int vitals_game_task_loaded(void) {
  const u32 *name = (const u32 *)(rf_perks_vitals_game_task + 0x20);
  return name[0] == 0x656d6167 && name[1] == 0x7361745f; /* "game_tas" */
}

static int vitals_is_large(u32 em) { return rf_em_is_large(rf_perks_vitals_em_chunks, em); }

/*
 * Watchful Eye (the Felyne island): each comrade's health, as a line under its name plate. The
 * comrades are the units table's slots 1 and 2, as two-comrades.c reads them (the first, and
 * the second with Second Comrade; felyne-fling.ts finds the table's global); they're the same
 * entity layout, so their health is the hunter's offsets. The plate each sits under is the
 * game's: the plates are one a party place that has a unit, the hunter's first (monster-gauge.h).
 * The monster gauges start under the lowest line (rf_comrade_gauge, for hud.monsterHp's).
 *
 * Each behaves as the hunter's health bar does (EU 0x088405E4, its update at 0x0883F3F8): green,
 * sliding a point a frame towards the health either way, over red. The hunter's red is the
 * health it can win back (+0x41C), which a comrade doesn't keep, so the comrade's red is the
 * health just lost: it holds for a moment after a hit, then drains away.
 */
#define COMRADES_ALONG 2 /* the units table's slots 1 and 2 */
typedef struct {
  u8 *tracked; /* whose health the line is following; 0 to start afresh */
  u32 max, green, red, last, hold;
} comrade_line_t;
static comrade_line_t comrade_lines[COMRADES_ALONG];
static u32 comrade_shift; /* how far under the plates' gauges the lowest line puts the monster gauges */
static int comrade_gauge_built(void) { return (u32)rf_perks_vitals == 1; }
u32 rf_comrade_gauge(void) { return comrade_shift; } /* pixels */
/* The comrade in the units table's `slot`, or 0. */
static u8 *comrade_gauge_entity(u8 *hud, u32 slot) {
  if (!felyne_has(FP_WATCHFUL)) return 0;
  u8 *hunter = *(u8 **)(hud + HUD_HUNTER);
  if (!hunter) return 0;
  if ((u32)rf_felyne_units == 0) return 0;
  u8 *units = *rf_felyne_units;
  if (!rf_in_ram_words(units)) return 0;
  u8 *c = ((u8 **)(units + UNITS_SLOTS))[slot];
  if (!rf_in_ram(c)) return 0;
  if (c[UNIT_TYPE] != TYPE_COMRADE || !(c[UNIT_FLAGS] & 1)) return 0;
  return c;
}
/* The line: the name plate's width (x 8 to 104), 2 pixels tall, just under its plate (the second ends at y 91). */
#define COMRADE_LINE_X 8
#define COMRADE_LINE_W 96
#define COMRADE_LINE_H 2
#define COMRADE_LINE_UNDER (PLATE_FIRST_Y + PLATE_H) /* under the hunter's plate; each plate PLATE_STEP lower */
#define COMRADE_CLEAR 3  /* a monster gauge starts this far under a line's top */
#define COMRADE_RED_HOLD 30 /* HUD frames the lost health stays red after a hit */
/* The hunter's health green. */
#define COMRADE_G_R 0x10
#define COMRADE_G_G 0xc0
#define COMRADE_G_B 0x10
static void comrade_line(u8 *hud, u32 y, u32 health, u32 max, u32 r, u32 g, u32 b) {
  const u32 w = (health * COMRADE_LINE_W + max - 1) / max;
  if (w) {
    rf_call8(rf_perks_vitals_hud_fill, (u32)hud, COMRADE_LINE_X, y, w, COMRADE_LINE_H, r, g, b);
  }
}
/* One comrade's line; the y it was drawn at, or 0 when there's none. */
static u32 comrade_gauge_one(u8 *hud, u32 slot) {
  comrade_line_t *l = &comrade_lines[slot - 1];
  u8 *c = comrade_gauge_entity(hud, slot);
  if (!c) {
    l->tracked = 0;
    return 0;
  }
  const u32 y = COMRADE_LINE_UNDER + gauge_plate_of(slot) * PLATE_STEP;
  s32 hp = *(s16 *)(c + UNIT_HP);
  const u32 max = *(u16 *)(c + UNIT_HP_MAX);
  if (max == 0) return y;
  if (hp < 0) hp = 0;
  if ((u32)hp > max) hp = (s32)max;
  const u32 now = (u32)hp;
  if (c != l->tracked || max != l->max) {
    l->tracked = c;
    l->max = max;
    l->green = l->red = l->last = now;
    l->hold = 0;
  }
  if (now < l->last) l->hold = COMRADE_RED_HOLD;
  l->last = now;
  if (l->green < now) l->green++;
  else if (l->green > now) l->green--;
  if (l->hold) l->hold--;
  else if (l->red > l->green) l->red--;
  if (l->red < l->green) l->red = l->green;
  if (l->red > l->green) comrade_line(hud, y, l->red, max, VITALS_R, VITALS_G, VITALS_B);
  comrade_line(hud, y, l->green, max, COMRADE_G_R, COMRADE_G_G, COMRADE_G_B);
  return y;
}
static void comrade_gauge_draw(u8 *hud) {
  u32 lowest = 0;
  for (u32 slot = 1; slot <= COMRADES_ALONG; slot++) {
    const u32 y = comrade_gauge_one(hud, slot);
    if (y > lowest) lowest = y;
  }
  /* The gauges' top is already under the last plate; the lowest line may reach past it. */
  const u32 top = gauge_top(hud);
  comrade_shift = lowest && lowest + COMRADE_CLEAR > top ? lowest + COMRADE_CLEAR - top : 0;
}

static const struct gauge_hud vitals_hud = {rf_perks_vitals_hud_frame, rf_perks_vitals_hud_fill,
                                            rf_perks_vitals_hud_sprite, rf_perks_vitals_hud_sprites};

/* hud.monsterHp's, when it's in: it draws these gauges with its own, asking rf_vitals_shows. */
__attribute__((weak)) void rf_monster_gauges(void);
int rf_vitals_shows(const u8 *monster) {
  return (u32)rf_perks_vitals == 1 && vitals_covers(monster[UNIT_TYPE]);
}

/* Every HUD frame: a gauge for each owned Vitals' living monster in the area, two at most. */
static void vitals_draw(u8 *hud) {
  if ((u32)rf_perks_vitals != 1 || !hud) return;
  comrade_shift = 0;
  if (*(u32 *)(hud + HUD_FLAGS) & VITALS_HUD_GAUGES_HIDDEN) return;
  if (!vitals_game_task_loaded()) return;
  comrade_gauge_draw(hud);
  if (rf_monster_gauges) return;
  u8 *manager = *rf_perks_vitals_monsters;
  u8 *hunter = *(u8 **)(hud + HUD_HUNTER);
  if (!manager || !hunter) return;
  const u16 area = *(u16 *)(hunter + UNIT_AREA);
  u32 row = 0;
  const u32 top = gauge_top(hud) + comrade_shift;
  for (u32 slot = 0; slot < MANAGER_SLOTS; slot++) {
    u8 *m = *(u8 **)(manager + MANAGER_MONSTERS + slot * 4);
    if (!m || !vitals_is_large(m[UNIT_TYPE])) continue;
    if (!(m[UNIT_FLAGS] & 1) || *(u16 *)(m + UNIT_AREA) != area) continue;
    s32 hp = *(s16 *)(m + UNIT_HP);
    u32 max = *(u16 *)(m + UNIT_HP_MAX);
    if (max == 0 || hp <= 0 || !vitals_covers(m[UNIT_TYPE]) || captured(m)) continue;
    if (row == VITALS_ROWS) continue;
    if ((u32)hp > max) hp = (s32)max;
    const u32 w = ((u32)hp * GAUGE_WIDTH + max - 1) / max;
    const u32 y = top + row * GAUGE_ROW;
    gauge_draw(&vitals_hud, hud, y, w, w, 0);
    row++;
  }
}

/* The track's perks that are in, on a disc whose code was found. */
static int vitals_built(u32 p) {
  return (u32)rf_perks_vitals == 1 && vitals_named(p);
}

static void vitals_init(void) { rf_on(RF_HOOK_HUD, vitals_draw); }
