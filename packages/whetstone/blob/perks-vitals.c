/*
 * The Bestiary's Vitals perks (part of guild.perks): a health gauge, under the
 * hunter's name plate, for a monster whose Vitals is owned.
 *
 * Every "<Monster> Vitals" covers the monster, its subspecies and its rare
 * species, through the same hunt counter rows as Sighting, Tracks, Nerve and
 * Trophy. While one of them is alive in the hunter's area, this draws a short
 * gauge below the name plate, in the health and stamina gauges' style: the
 * stamina gauge's frame (sprite 4), its end cap (sprite 6) mirrored on the
 * left, and a 2-pixel red fill. Up to two are stacked. A dead monster is at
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

/* Found per disc (src/patches/perks-vitals.ts); 0 means not built. */
extern const u8 rf_perks_vitals[];              /* 1 when the game's code was found */
extern const u8 rf_perks_vitals_game_task[];    /* game_task.ovl's load address */
extern u8 *const rf_perks_vitals_monsters[];    /* the global holding the monster manager */
extern const u8 rf_perks_vitals_em_chunks[];    /* game_task's per-species table */
extern const u8 rf_perks_vitals_hud_frame[];    /* frame(hud, x, y, w, h, sprite) */
extern const u8 rf_perks_vitals_hud_cap[];      /* cap(hud, x, y, sprite) */
extern const u8 rf_perks_vitals_hud_fill[];     /* fill(hud, x, y, w, h, r, g, b) */
extern const u8 rf_perks_vitals_hud_sprite[] __attribute__((weak)); /* sprite(hud, x, y, w, h, sprite), stretched */
extern const u8 rf_perks_vitals_hud_sprites[];  /* the HUD's sprite table that `sprite` indexes */
extern u8 *const rf_perks_vitals_quest[];       /* the global holding the quest object */
extern const u8 rf_perks_vitals_spawn_record[]; /* record(quest, monster): its spawn record, or 0 */

/* The monster manager: 20 monsters in the hunter's area, large and small. */
#define VITALS_MANAGER_SLOTS 0x1220
#define VITALS_SLOTS 20
/* A monster (the same entity layout as the hunter). */
#define VITALS_FLAGS 0x4 /* bit 0: active in the hunter's area */
#define VITALS_AREA 0x29a
#define VITALS_EM_ID 0x1e8
#define VITALS_HP 0x2e4
#define VITALS_HP_MAX 0x41e
/* game_task's species table: 0x1D0 bytes each, its stat set 0 for small monsters. */
#define VITALS_CHUNK_BYTES 0x1d0
#define VITALS_CHUNK_SET 0x14f
#define VITALS_SPECIES 90
/* A spawn record's state (s16): a capture sets 8 in it. */
#define VITALS_RECORD_STATE 0x2e
#define VITALS_RECORD_CAPTURED 8
/* The HUD: bit 1 of +0x1194 hides the gauges (the gauge routine checks it too). */
#define VITALS_HUD_FLAGS 0x1194
#define VITALS_HUD_GAUGES_HIDDEN 2
#define VITALS_HUD_HUNTER 0x530

/*
 * The gauge: the stamina gauge's frame and cap (sprite 4 and 6), the cap
 * mirrored with a sprite record of our own with a negative width, a 2-pixel
 * red fill, and at most two rows.
 */
#define VITALS_FRAME_SPRITE 4
#define VITALS_CAP_SPRITE 6
#define VITALS_CAP_U 52 /* sprite 6's place in the HUD texture, to mirror it */
#define VITALS_CAP_V 44
#define VITALS_CAP_W 24
#define VITALS_CAP_H 12
#define VITALS_CAP_TEXTURE 0x8001
#define VITALS_X (4 + VITALS_CAP_W)
#define VITALS_Y 92
#define VITALS_ROW 14
#define VITALS_WIDTH 80
#define VITALS_HEIGHT 8
#define VITALS_FILL_Y 1
#define VITALS_FILL_H 2
#define VITALS_ROWS 2
/* The hunter's health red. */
#define VITALS_R 0xc0
#define VITALS_G 0x10
#define VITALS_B 0x10

/*
 * The mirrored cap: a sprite record in the table's 12-byte format, the
 * stretching routine reading it right to left from the index past the end.
 */
static struct {
  s16 u, v, w, h;
  u16 texture, set;
} __attribute__((aligned(4))) vitals_left_cap = {
    VITALS_CAP_U + VITALS_CAP_W, VITALS_CAP_V, -VITALS_CAP_W, VITALS_CAP_H, VITALS_CAP_TEXTURE, 0};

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

static int vitals_is_large(u32 em) {
  return em > 0 && em < VITALS_SPECIES &&
         (signed char)rf_perks_vitals_em_chunks[em * VITALS_CHUNK_BYTES + VITALS_CHUNK_SET] > 0;
}

typedef u8 *(*vitals_spawn_record_fn)(u8 *quest, u8 *m);

/* Captured: the quest's record of it says so, as the capture code leaves it. */
static int vitals_captured(u8 *m) {
  u8 *quest = *rf_perks_vitals_quest;
  if (!quest) return 0;
  u8 *record = ((vitals_spawn_record_fn)rf_perks_vitals_spawn_record)(quest, m);
  return record && (*(s16 *)(record + VITALS_RECORD_STATE) & VITALS_RECORD_CAPTURED);
}

/* The sprite index the routine turns into `record`: index × 12 wraps to the offset. */
static u32 vitals_sprite_index(const void *record) {
  return (((u32)record - (u32)rf_perks_vitals_hud_sprites) >> 2) * 0xaaaaaaabu;
}

/*
 * Watchful Eye (the Felyne island): the comrade's health, as a line under its name plate,
 * which sits under the hunter's. The hunter keeps its comrade at +0x1C4 (the HUD's hunter is
 * at +0x530); it's the same entity layout, so its health is the hunter's offsets. The monster
 * gauges start 4 pixels lower while it shows (rf_comrade_gauge, for hud.monsterHp's).
 *
 * It behaves as the hunter's health bar does (EU 0x088405E4, its update at 0x0883F3F8): green,
 * sliding a point a frame towards the health either way, over red. The hunter's red is the
 * health it can win back (+0x41C), which a comrade doesn't keep, so the comrade's red is the
 * health just lost: it holds for a moment after a hit, then drains away.
 */
#define COMRADE_OF_HUNTER 0x1c4
static u32 comrade_shown;
static u8 *comrade_tracked; /* whose health the line is following; 0 to start afresh */
static u32 comrade_max, comrade_green, comrade_red, comrade_last, comrade_hold;
static int comrade_gauge_built(void) { return (u32)rf_perks_vitals == 1; }
u32 rf_comrade_gauge(void) { return comrade_shown ? 4 : 0; } /* pixels */
static u8 *comrade_gauge_entity(u8 *hud) {
  if (!felyne_has(FP_WATCHFUL)) return 0;
  u8 *hunter = *(u8 **)(hud + VITALS_HUD_HUNTER);
  if (!hunter) return 0;
  u8 *c = *(u8 **)(hunter + COMRADE_OF_HUNTER);
  if (!c || (u32)c < 0x08800000 || (u32)c >= 0x0a000000) return 0;
  if (c[VITALS_EM_ID] != FELYNE_COMRADE || !(c[VITALS_FLAGS] & 1)) return 0;
  return c;
}
/* The line: the name plate's width (x 8 to 104), 2 pixels tall, just under it (the plate ends at y 91). */
#define COMRADE_LINE_X 8
#define COMRADE_LINE_W 96
#define COMRADE_LINE_H 2
#define COMRADE_LINE_Y 92
#define COMRADE_SHIFT 4     /* what the monster gauges move down by while it shows */
#define COMRADE_RED_HOLD 30 /* HUD frames the lost health stays red after a hit */
/* The hunter's health green. */
#define COMRADE_G_R 0x10
#define COMRADE_G_G 0xc0
#define COMRADE_G_B 0x10
static void comrade_line(u8 *hud, u32 health, u32 max, u32 r, u32 g, u32 b) {
  const u32 w = (health * COMRADE_LINE_W + max - 1) / max;
  if (w) {
    rf_call8(rf_perks_vitals_hud_fill, (u32)hud, COMRADE_LINE_X, COMRADE_LINE_Y, w, COMRADE_LINE_H,
             r, g, b);
  }
}
static void comrade_gauge_draw(u8 *hud) {
  u8 *c = comrade_gauge_entity(hud);
  comrade_shown = c != 0;
  if (!c) {
    comrade_tracked = 0;
    return;
  }
  s32 hp = *(s16 *)(c + VITALS_HP);
  const u32 max = *(u16 *)(c + VITALS_HP_MAX);
  if (max == 0) return;
  if (hp < 0) hp = 0;
  if ((u32)hp > max) hp = (s32)max;
  const u32 now = (u32)hp;
  if (c != comrade_tracked || max != comrade_max) {
    comrade_tracked = c;
    comrade_max = max;
    comrade_green = comrade_red = comrade_last = now;
    comrade_hold = 0;
  }
  if (now < comrade_last) comrade_hold = COMRADE_RED_HOLD;
  comrade_last = now;
  if (comrade_green < now) comrade_green++;
  else if (comrade_green > now) comrade_green--;
  if (comrade_hold) comrade_hold--;
  else if (comrade_red > comrade_green) comrade_red--;
  if (comrade_red < comrade_green) comrade_red = comrade_green;
  if (comrade_red > comrade_green) comrade_line(hud, comrade_red, max, VITALS_R, VITALS_G, VITALS_B);
  comrade_line(hud, comrade_green, max, COMRADE_G_R, COMRADE_G_G, COMRADE_G_B);
}

/* Every HUD frame: a gauge for each owned Vitals' living monster in the area, two at most. */
static void vitals_draw(u8 *hud) {
  if ((u32)rf_perks_vitals != 1 || !hud) return;
  comrade_shown = 0;
  if (*(u32 *)(hud + VITALS_HUD_FLAGS) & VITALS_HUD_GAUGES_HIDDEN) return;
  if (!vitals_game_task_loaded()) return;
  comrade_gauge_draw(hud);
  u8 *manager = *rf_perks_vitals_monsters;
  u8 *hunter = *(u8 **)(hud + VITALS_HUD_HUNTER);
  if (!manager || !hunter) return;
  const u16 area = *(u16 *)(hunter + VITALS_AREA);
  u32 row = 0;
  for (u32 slot = 0; slot < VITALS_SLOTS; slot++) {
    u8 *m = *(u8 **)(manager + VITALS_MANAGER_SLOTS + slot * 4);
    if (!m || !vitals_is_large(m[VITALS_EM_ID])) continue;
    if (!(m[VITALS_FLAGS] & 1) || *(u16 *)(m + VITALS_AREA) != area) continue;
    s32 hp = *(s16 *)(m + VITALS_HP);
    u32 max = *(u16 *)(m + VITALS_HP_MAX);
    if (max == 0 || hp <= 0 || !vitals_covers(m[VITALS_EM_ID]) || vitals_captured(m)) continue;
    if (row == VITALS_ROWS) continue;
    if ((u32)hp > max) hp = (s32)max;
    const u32 w = ((u32)hp * VITALS_WIDTH + max - 1) / max;
    const u32 y = VITALS_Y + row * VITALS_ROW + (comrade_shown ? COMRADE_SHIFT : 0);
    rf_call8(rf_perks_vitals_hud_frame, (u32)hud, VITALS_X, y, VITALS_WIDTH, VITALS_HEIGHT,
             VITALS_FRAME_SPRITE, 0, 0);
    rf_call8(rf_perks_vitals_hud_sprite, (u32)hud, VITALS_X - VITALS_CAP_W, y, VITALS_CAP_W,
             VITALS_CAP_H, vitals_sprite_index(&vitals_left_cap), 0, 0);
    rf_call8(rf_perks_vitals_hud_cap, (u32)hud, VITALS_X + VITALS_WIDTH, y, VITALS_CAP_SPRITE, 0, 0,
             0, 0);
    rf_call8(rf_perks_vitals_hud_fill, (u32)hud, VITALS_X, y + VITALS_FILL_Y, w, VITALS_FILL_H,
             VITALS_R, VITALS_G, VITALS_B);
    row++;
  }
}

/* The track's perks that are in, on a disc whose code was found. */
static int vitals_built(u32 p) {
  return (u32)rf_perks_vitals == 1 && vitals_named(p);
}

static void vitals_init(void) { rf_on(RF_HOOK_HUD, vitals_draw); }
