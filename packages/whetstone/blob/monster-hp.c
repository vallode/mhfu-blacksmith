/*
 * Monster HP (the hud.monsterHp option): a gauge for one large monster, the
 * one the hunter hit last, under the name plate, drawn with the HUD's gauge
 * routines, sprites and colours. Before a hit, or once that monster is dead,
 * gone or captured, it's on the nearest large monster that has spotted the
 * hunter (or that a Vitals perk shows), and stays on it until a hit moves it.
 * See ../docs/code-loader.md and src/patches/monster-hp.ts, which finds the
 * game's addresses below on each disc. It only reads game state.
 */
#include "rf.h"
#include "rf-util.h"
#include "soft-float.h"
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

/* Ground distances are clamped here before they're squared, so the sum fits 32 bits. */
#define DISTANCE_MOST 30000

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

static int is_large(u32 em) { return rf_em_is_large(rf_em_chunks, em); }

typedef u32 (*map_shows_fn)(u8 *hud, u8 *m);

static const struct gauge_hud gauge_hud = {rf_hud_frame, rf_hud_fill, rf_hud_sprite, rf_hud_sprites};

/* perks-vitals.c, when the Guild perks are in (weak: 0 otherwise): the pixels Watchful Eye's line takes while it shows. */
__attribute__((weak)) u32 rf_comrade_gauge(void);
/* Likewise: whether an owned Vitals perk shows this monster's health, whatever the mode. */
__attribute__((weak)) int rf_vitals_shows(const u8 *monster);
/* Its presence leaves the Vitals perks' gauges to this, so no two are drawn in one place. */
void rf_monster_gauges(void) {}

/*
 * The monster the gauge is on, and who the hunter is (for the hits). A hit by the hunter moves the
 * gauge to the monster; once that monster can't show a gauge any more, to the nearest that has spotted
 * the hunter, which it then stays on. `trail` is how much of the bar the yellow trail still shows, of
 * the monster `trail_of`.
 */
static u8 *focus, *own, *trail_of;
static u16 trail;

/* A large monster in the hunter's area that's alive and not captured: one a gauge could be on. */
static int present(u8 *m, u16 area) {
  if (!m || !is_large(m[UNIT_TYPE])) return 0;
  if (!(m[UNIT_FLAGS] & 1) || *(u16 *)(m + UNIT_AREA) != area) return 0;
  return *(short *)(m + UNIT_HP) > 0 && *(u16 *)(m + UNIT_HP_MAX) != 0 && !captured(m);
}

/* Whether the mode shows this one's gauge. */
static int shows(u8 *hud, u8 *m, u32 now) {
  if (rf_pact_cloaked && rf_pact_cloaked(m)) return 0; /* the Hunter's Pact's Cloaked hides it */
  if (now == MODE_ALWAYS || (rf_vitals_shows && rf_vitals_shows(m))) return 1;
  return now == MODE_PAINTED && (u8)((map_shows_fn)rf_map_shows)(hud, m);
}

/* The squared distance on the ground from the hunter to a monster, in whole game units. */
static u32 distance(const u8 *a, const u8 *b) {
  s32 dx = rf_ftoi(*(const u32 *)(a + UNIT_X)) - rf_ftoi(*(const u32 *)(b + UNIT_X));
  s32 dz = rf_ftoi(*(const u32 *)(a + UNIT_Z)) - rf_ftoi(*(const u32 *)(b + UNIT_Z));
  if (dx < 0) dx = -dx;
  if (dz < 0) dz = -dz;
  if (dx > DISTANCE_MOST) dx = DISTANCE_MOST;
  if (dz > DISTANCE_MOST) dz = DISTANCE_MOST;
  return (u32)(dx * dx + dz * dz);
}

/* Where the gauge is when no hit decides it: the nearest large monster that has spotted the hunter. */
static u8 *spotted(u8 *hud, u8 *manager, u8 *hunter, u16 area, u32 now) {
  const u32 bit = 1u << (*(u16 *)(hunter + HUNTER_INDEX) & (MAX_HUNTERS - 1));
  u8 *best = 0;
  u32 least = 0;
  for (u32 slot = 0; slot < MANAGER_SLOTS; slot++) {
    u8 *m = *(u8 **)(manager + MANAGER_MONSTERS + slot * 4);
    if (!present(m, area)) continue;
    /* A Vitals perk's monster is one whose health the hunter is to see, spotted or not. */
    const int owned = rf_vitals_shows && rf_vitals_shows(m);
    if (!(m[MONSTER_ENGAGED] & bit) && !rf_em_is_siege(m[UNIT_TYPE]) && !owned) continue;
    if (!shows(hud, m, now)) continue;
    const u32 apart = distance(hunter, m);
    if (!best || apart < least) best = m, least = apart;
  }
  return best;
}

static void draw(u8 *hud) {
  /* Not in a quest: the next one's monsters start in these places, so none is remembered. */
  u8 *manager = rf_game_task_loaded() ? *rf_monsters : 0;
  u8 *hunter = *(u8 **)(hud + HUD_HUNTER);
  if (!manager || !hunter) {
    focus = own = 0;
    return;
  }
  const u32 now = mode();
  if (now >= MODES || (now == MODE_OFF && !rf_vitals_shows)) return;
  if (*(u32 *)(hud + HUD_FLAGS) & HUD_GAUGES_HIDDEN) return;
  own = hunter;
  const u16 area = *(u16 *)(hunter + UNIT_AREA);
  /* The monster a hit put it on, while it can show one; else the nearest that has spotted the hunter. */
  u8 *m = focus;
  if (!m || !present(m, area) || !shows(hud, m, now)) m = spotted(hud, manager, hunter, area, now);
  focus = m;
  if (!m) return;
  s32 hp = *(short *)(m + UNIT_HP);
  const u32 max = *(u16 *)(m + UNIT_HP_MAX);
  if ((u32)hp > max) hp = (s32)max;
  const u32 w = ((u32)hp * GAUGE_WIDTH + max - 1) / max;
  if (trail_of != m || trail < w) trail = (u16)w;
  trail_of = m;
  const u32 y = gauge_top(hud) + (rf_comrade_gauge ? rf_comrade_gauge() : 0);
  gauge_draw(&gauge_hud, hud, y, w, trail, crowned(m[UNIT_TYPE], *(u16 *)(m + MONSTER_SIZE)));
  if (trail > w) trail--;
}

/*
 * A hit (RF_HOOK_HIT): the hunter's own, their barrel bombs' too, on a large monster that's still
 * standing, puts the gauge on it. A Comrade's or another hunter's don't, nor a small monster's or
 * breakable rocks'. Online the game runs a monster's hits only on the console that runs the monster,
 * so on another the gauge is where the hunter's sight put it.
 */
static void hit(u8 *arg) {
  const struct rf_hit *h = (const struct rf_hit *)arg;
  u8 *m = h->monster;
  if (!own || !m || rf_hit_by(h) != own) return;
  if (!is_large(m[UNIT_TYPE]) || *(short *)(m + UNIT_HP) <= 0 || captured(m)) return;
  focus = m;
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
    "A health gauge for the large\nmonster you hit last, under\nyour name; before a hit, the\nnearest that has spotted you.\nON MAP: while the map shows\nit, from a Paintball hit until\nthe mark wears off.",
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
  rf_on(RF_HOOK_HIT, hit);
  if (rf_add_setting) rf_add_setting(&setting);
}
