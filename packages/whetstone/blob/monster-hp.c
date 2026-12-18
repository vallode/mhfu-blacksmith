/*
 * Monster HP (the hud.monsterHp option): a gauge per large monster under the
 * name plate, drawn with the HUD's gauge routines, sprites and colours.
 * See ../docs/code-loader.md and src/patches/monster-hp.ts, which finds the
 * game's addresses below on each disc. It only reads game state.
 */
#include "rf.h"
#include "rf-util.h"
#include "captured.h"
#include "monster-gauge.h"

/* Found per disc (src/patches/monster-hp.ts). */
extern const u8 rf_em_chunks[];      /* game_task's per-species table */
extern const u8 rf_hud_frame[];      /* frame(hud, x, y, w, h, sprite) */
extern const u8 rf_hud_fill[];       /* fill(hud, x, y, w, h, r, g, b) */
extern const u8 rf_map_shows[];      /* the map's test: does it show this monster? (hud, m) */
extern const u8 rf_hud_sprite[];     /* sprite(hud, x, y, w, h, sprite): a sprite stretched to w×h */
extern const u8 rf_hud_sprites[];    /* the HUD's sprite table that `sprite` indexes */
/* Weak: left out (0) on a disc whose crown code isn't found, and then no crowns show. */
__attribute__((weak)) extern const u8 rf_crowns[];         /* the Guild Card's crown table */
__attribute__((weak)) extern const u8 *const rf_crown_groups[]; /* by emID: its group's emIDs, ending 0xFF */
/* The Hunter's Pact's Cloaked (pact-cloak.c): its gauge and crown hide with the monster. */
__attribute__((weak)) int rf_pact_cloaked(const u8 *monster);
/* A constant, not an address: the disc's default MODE_* + 1 (an extern's address is never 0). */
extern const u8 rf_monster_hp_mode[];

#define MODE_OFF 0
#define MODE_PAINTED 1
#define MODE_ALWAYS 2
#define MODES 3

/* The mode: the one chosen in game (kept in Whetstone's save data), else the disc's. */
static u32 mode(void) {
  const struct rf_save_data *d = rf_save_data();
  u32 chosen = d ? d->monster_hp : 0;
  return chosen && chosen <= MODES ? chosen - 1 : (u32)rf_monster_hp_mode - 1;
}

/* The HUD: bit 1 of +0x1194 hides the gauges (the gauge routine checks it too). */
#define HUD_GAUGES_HIDDEN 2

#define ROWS 3 /* gauges (monster-gauge.h), stacked under the name plates */

/*
 * Whether a monster of this size is one of the extremes: as large as the Guild
 * Card's gold crown or as small as its mini one, as it decides (EBOOT 0x08853F84).
 */
static int crowned(u32 em, u32 size) {
  /* 0 is no size yet: game_task checks for it too (0x09ACBF60). */
  if (!rf_crowns || !rf_crown_groups || size == 0) return 0;
  for (u32 i = 0; i < CROWN_ENTRIES; i++) {
    const u8 *entry = rf_crowns + i * CROWN_BYTES;
    s32 gold = *(const s16 *)(entry + CROWN_GOLD);
    s32 mini = *(const s16 *)(entry + CROWN_MINI);
    if (!gold && !mini) continue;
    const u8 *group = rf_crown_groups[entry[CROWN_GROUP]];
    if (!group) continue;
    for (u32 k = 0; k < EM_SPECIES && group[k] != CROWN_GROUP_END; k++) {
      if (group[k] == em) return (s32)size <= mini || (s32)size >= gold;
    }
  }
  return 0;
}

/* Per manager slot: who was there and how much of the bar the trail still shows. */
static u8 *seen[MANAGER_SLOTS];
static u16 trail[MANAGER_SLOTS];

static int is_large(u32 em) { return rf_em_is_large(rf_em_chunks, em); }

typedef u32 (*map_shows_fn)(u8 *hud, u8 *m);

static const struct gauge_hud gauge_hud = {rf_hud_frame, rf_hud_fill, rf_hud_sprite, rf_hud_sprites};

/* perks-vitals.c, when the Guild perks are in (weak: 0 otherwise): the pixels Watchful Eye's line takes while it shows. */
__attribute__((weak)) u32 rf_comrade_gauge(void);
/* Likewise: whether an owned Vitals perk shows this monster's health, whatever the mode. */
__attribute__((weak)) int rf_vitals_shows(const u8 *monster);
/* Its presence leaves the Vitals perks' gauges to this, so no two are drawn in one place. */
void rf_monster_gauges(void) {}

static void draw(u8 *hud) {
  const u32 now = mode();
  if (now >= MODES || (now == MODE_OFF && !rf_vitals_shows)) return;
  if (*(u32 *)(hud + HUD_FLAGS) & HUD_GAUGES_HIDDEN) return;
  if (!rf_game_task_loaded()) return;
  u8 *manager = *rf_monsters;
  u8 *hunter = *(u8 **)(hud + HUD_HUNTER);
  if (!manager || !hunter) return;
  u16 area = *(u16 *)(hunter + UNIT_AREA);
  u32 row = 0;
  const u32 top = gauge_top(hud) + (rf_comrade_gauge ? rf_comrade_gauge() : 0);
  for (u32 slot = 0; slot < MANAGER_SLOTS; slot++) {
    u8 *m = *(u8 **)(manager + MANAGER_MONSTERS + slot * 4);
    if (!m || !is_large(m[UNIT_TYPE])) continue;
    if (!(m[UNIT_FLAGS] & 1) || *(u16 *)(m + UNIT_AREA) != area) continue;
    s32 hp = *(short *)(m + UNIT_HP);
    u32 max = *(u16 *)(m + UNIT_HP_MAX);
    if (max == 0 || hp <= 0 || captured(m)) continue;
    if (rf_pact_cloaked && rf_pact_cloaked(m)) continue; /* the Hunter's Pact's Cloaked hides it */
    int shows = now == MODE_ALWAYS || (rf_vitals_shows && rf_vitals_shows(m));
    if (!shows && now == MODE_PAINTED) shows = (u8)((map_shows_fn)rf_map_shows)(hud, m);
    if (!shows) continue;
    if ((u32)hp > max) hp = (s32)max;
    u32 w = ((u32)hp * GAUGE_WIDTH + max - 1) / max;
    if (seen[slot] != m || trail[slot] < w) trail[slot] = (u16)w;
    seen[slot] = m;
    if (row == ROWS) continue;
    u32 y = top + row * GAUGE_ROW;
    gauge_draw(&gauge_hud, hud, y, w, trail[slot], crowned(m[UNIT_TYPE], *(u16 *)(m + MONSTER_SIZE)));
    if (trail[slot] > w) trail[slot]--;
    row++;
  }
}

/* --- The setting, in Whetstone's START menu entry (menu.c), when the disc has it. --- */

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

static const char *const mode_names[MODES] = {"OFF", "ON MAP", "ALWAYS"};
static u32 get_mode(void) { return mode(); }
static void set_mode(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < MODES) d->monster_hp = (u8)(choice + 1);
}
static const struct rf_setting setting = {
    "Monster health",
    "A health gauge for each\nlarge monster in your area,\nunder your name. ON MAP:\nwhile the map shows it, from\na Paintball hit until the\nmark wears off.",
    mode_names,
    MODES,
    get_mode,
    set_mode,
    RF_GROUP_NUMBERS,
};

void rf_monster_hp_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_HUD, draw);
  if (rf_add_setting) rf_add_setting(&setting);
}
