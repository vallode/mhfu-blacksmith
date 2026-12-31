/*
 * The HUD's parts, shown when they're needed (hud.show) and the item bar's
 * place (hud.itemBarPlace). The HUD always shows, as the game has it, or each
 * part as it's needed, or only while L is held; L brings every one back. A
 * part does as the whole HUD does, unless it's set on its own in game. ratio.c
 * draws the HUD's parts through its pinned calls and asks here how far off the
 * screen each one is: the game goes on drawing them, so what their routines
 * keep up to date is still kept.
 *
 * What needs a part, past L:
 *   the minimap: the hunter comes into an area, or a monster the map shows
 *   gets its mark or moves to another area;
 *   the item bar: another item in hand, or fewer or more of it. It comes in
 *   with the game's own item select, at L's first frame, but a tap of L,
 *   which turns the camera, doesn't keep it there;
 *   health and stamina, and the clock: either isn't full, or changes;
 *   sharpness: below the colour it's full at, or whetted; for a weapon
 *   with more to show there (COUNTING), while it's out;
 *   names and buffs: an ailment, a buff that starts, ends or is about to, or
 *   another in the party under half health.
 */
#include "hud-show.h"
/* Weak, and so before rf-util.h's own: the HUD's sizes don't need a quest's monsters. */
__attribute__((weak)) extern const u8 rf_game_task[];
#include "rf-util.h"

/* Constants, not addresses: the disc's MODE_* + 1, and its item bar's place, right 0 or middle 1, + 1. */
extern const u8 rf_show_mode[];
extern const u8 rf_show_items_place[];
/* The monster gauges' (src/patches/monster-hp.ts); without them the map doesn't come back for a mark. */
__attribute__((weak)) extern u8 *const rf_monsters[];
__attribute__((weak)) extern const u8 rf_map_shows[]; /* the map's test: does it show this monster? (hud, m) */
__attribute__((weak)) int rf_perks_on_map(const u8 *hud, const u8 *monster); /* perks-monster-hud.c */
__attribute__((weak)) int rf_pact_cloaked(const u8 *monster);
__attribute__((weak)) u16 *rf_pouch_live(void);
__attribute__((weak)) extern u8 *const rf_show_units[]; /* the unit manager */
__attribute__((weak)) extern const u32 rf_edge_level_fn[]; /* sharpness-edge.ts: level(hunter, sharpness), or 0 */
__attribute__((weak)) int rf_buffs_ending(void);           /* buff-timers.c */
__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

#define MODE_ALWAYS 0
#define MODE_NEEDED 1
#define MODE_HELD 2
#define MODES 3

/* L held this many pad frames (a third of a second) is no tap: a tap turns the camera. */
#define HOLD 10
/* How long a part stays once nothing needs it, in the HUD's frames, 30 a second. */
#define STAY_HELD 12
#define STAY_ITEM 75
#define STAY_AREA 150
#define STAY_MARK 120
#define STAY_VITALS 90
#define STAY_BLADE 90
#define STAY_NAMES 120

#define UNITS 6
/* In HUNTER_CONTROL: from the draw to the sheathe, through every swing and roll. */
#define WEAPON_OUT 8
/* The weapons with more there than sharpness: shots, coatings, shells, notes, the spirit gauge. */
#define COUNTING (1u << HBG | 1u << LBG | 1u << BOW | 1u << GL | 1u << HH | 1u << LS)
/* UNIT_STATUSES' ailments: poison, 1 to 3 asleep and such, defense down, the sweating face. */
#define AILMENTS 0x180f
#define POISONED 1

static const u8 *save;
static u32 held; /* pad frames L has been held, up to HOLD */
static struct {
  u8 out;
  u16 stay;
} parts[SHOW_PARTS];
static u16 area, marks[MANAGER_SLOTS]; /* the hunter's, and each marked monster's + 1 */
static u16 slot, item, amount;         /* in hand */
static s16 health, health_most, stamina_most, sharpness;
static u32 statuses, songs;

static u32 chosen(u32 saved, const u8 *disc, u32 count) {
  return saved && saved <= count ? saved - 1 : (u32)disc - 1;
}
static u32 items_place(void) {
  const struct rf_save_data *d = rf_save_data();
  return chosen(d ? d->show_items_place : 0, rf_show_items_place, 2);
}
/* The whole HUD's mode, which each part follows until it has one of its own. */
static u32 every_mode(void) {
  const struct rf_save_data *d = rf_save_data();
  return chosen(d ? d->show_hud : 0, rf_show_mode, MODES);
}
static u8 *own_mode(u32 part) {
  struct rf_save_data *d = rf_save_data();
  if (!d) return 0;
  switch (part) {
    case SHOW_MAP: return &d->show_map;
    case SHOW_ITEMS: return &d->show_items;
    case SHOW_VITALS: return &d->show_vitals;
    case SHOW_BLADE: return &d->show_blade;
    default: return &d->show_names;
  }
}
static u32 mode_of(u32 part) {
  const u8 *own = own_mode(part);
  return own && *own && *own <= MODES ? *own - 1u : every_mode();
}
int rf_show_items_middle(void) { return items_place() == 1; }
u32 rf_show_items_top(const u8 *hunter) {
  if (!rf_show_items_middle()) return 0;
  if (!hunter || hunter[HUNTER_WEAPON_KIND] == EQUIPMENT_MELEE) return BAR_TOP;
  return *(const u32 *)(hunter + UNIT_MOTION_FLAGS) & ITEM_BARRED ? BAR_TOP_AMMO_LIST : BAR_TOP_AMMO;
}

/* Frames the map should stay for what's new since the last one: each is looked at every frame. */
static u32 map_news(const u8 *hud, const u8 *hunter) {
  u32 stay = 0;
  const u16 now = *(const u16 *)(hunter + UNIT_AREA);
  const u8 *manager = rf_monsters && rf_map_shows && rf_game_task_loaded() ? *rf_monsters : 0;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    u8 *m = manager ? *(u8 *const *)(manager + MANAGER_MONSTERS + k * 4) : 0;
    /* The Hunter's Pact's Cloaked hides it from the map: nor does the map give it away. */
    const int shown = m && !(rf_pact_cloaked && rf_pact_cloaked(m)) &&
                      ((u8)((u32(*)(const u8 *, u8 *))rf_map_shows)(hud, m) ||
                       (rf_perks_on_map && rf_perks_on_map(hud, m)));
    const u16 mark = shown ? (u16)(*(const u16 *)(m + UNIT_AREA) + 1) : 0;
    if (mark && mark != marks[k]) stay = STAY_MARK;
    marks[k] = mark;
  }
  if (now != area) stay = STAY_AREA;
  area = now;
  return stay;
}

/* The same for the item bar. */
static u32 item_news(const u8 *hunter) {
  const u16 in_hand = *(const u16 *)(hunter + HUNTER_POUCH_SLOT);
  const u16 *w = rf_pouch_live ? rf_pouch_live() : 0;
  if (!w && save) w = (const u16 *)(save + SAVE_LIVE_POUCH);
  const u16 *s = w && in_hand < RF_POUCH_MAX ? w + in_hand * 2 : 0;
  const u16 id = s ? s[0] : 0, n = s ? s[1] : 0;
  const int news = in_hand != slot || id != item || n != amount;
  slot = in_hand, item = id, amount = n;
  return news ? STAY_ITEM : 0;
}

static s32 field(const u8 *hunter, u32 at) { return *(const s16 *)(hunter + at); }

/* Health and stamina: not full, or a change of either's most. */
static u32 vitals_news(const u8 *hunter) {
  const s32 hp = field(hunter, UNIT_HP), hp_most = field(hunter, UNIT_HP_MAX);
  const s32 most = field(hunter, HUNTER_STAMINA_MAX);
  const int news = hp != health || hp_most != health_most || most != stamina_most || hp < hp_most ||
                   field(hunter, HUNTER_STAMINA) < most ||
                   (*(const u16 *)(hunter + UNIT_STATUSES) & POISONED);
  health = (s16)hp, health_most = (s16)hp_most, stamina_most = (s16)most;
  return news ? STAY_VITALS : 0;
}

static u32 level_of(const u8 *hunter, s32 value) {
  return ((u32(*)(const u8 *, s32))rf_edge_level_fn[0])(hunter, value) & 0xff;
}

/* The blade: under the colour it's full at, or whetted. With more than that to show: while it's out. */
static u32 blade_news(const u8 *hunter) {
  const int melee = hunter[HUNTER_WEAPON_KIND] == EQUIPMENT_MELEE;
  const s32 now = field(hunter, HUNTER_SHARPNESS), most = field(hunter, HUNTER_SHARPNESS_MAX);
  const int whetted = now > sharpness;
  sharpness = (s16)now;
  if ((COUNTING >> hunter[UNIT_TYPE] & 1) && (*(const u32 *)(hunter + HUNTER_CONTROL) & WEAPON_OUT)) return STAY_BLADE;
  if (!melee) return 0;
  /* Without the game's levels (Sharpness edge finds them), half gone is low. */
  const int low = rf_edge_level_fn && rf_edge_level_fn[0] ? level_of(hunter, now) < level_of(hunter, most)
                                                          : now * 2 < most;
  return low || whetted ? STAY_BLADE : 0;
}

/* Another hunter or a Comrade under half health. */
static int party_hurt(const u8 *hunter) {
  const u8 *units = rf_show_units ? *rf_show_units : 0;
  if (!rf_in_ram_words(units)) return 0;
  for (u32 k = 0; k < UNITS; k++) {
    const u8 *u = *(const u8 *const *)(units + UNITS_SLOTS + k * 4);
    if (!rf_in_ram_words(u) || u == hunter || !(*(const u32 *)(u + UNIT_FLAGS) & 1)) continue;
    if (field(u, UNIT_HP) * 2 < field(u, UNIT_HP_MAX)) return 1;
  }
  return 0;
}

static u32 names_news(const u8 *hunter) {
  const u32 now = *(const u16 *)(hunter + UNIT_STATUSES), sung = *(const u32 *)(hunter + UNIT_SONGS);
  const int news = now != statuses || sung != songs || (now & AILMENTS) ||
                   (rf_buffs_ending && rf_buffs_ending()) || party_hurt(hunter);
  statuses = now, songs = sung;
  return news ? STAY_NAMES : 0;
}

static u32 news_of(u32 part, const u8 *hud, const u8 *hunter) {
  switch (part) {
    case SHOW_MAP: return map_news(hud, hunter);
    case SHOW_ITEMS: return item_news(hunter);
    case SHOW_VITALS: return vitals_news(hunter);
    case SHOW_BLADE: return blade_news(hunter);
    default: return names_news(hunter);
  }
}

u32 rf_show_step(u32 part, const u8 *hud) {
  const u8 *hunter = *(const u8 *const *)(hud + HUD_HUNTER);
  const u32 mode = mode_of(part);
  /* Only AUTO looks: a part switched to it may show for a moment, for what changed before. */
  u32 stay = hunter && mode == MODE_NEEDED ? news_of(part, hud, hunter) : 0;
  if (held >= HOLD && stay < STAY_HELD) stay = STAY_HELD;
  int in = mode == MODE_ALWAYS;
  if (part == SHOW_ITEMS && hunter && (*(const u32 *)(hunter + UNIT_MOTION_FLAGS) & ITEM_BARRED)) in = 1;
  if (parts[part].stay < stay) parts[part].stay = (u16)stay;
  if (parts[part].stay) parts[part].stay--, in = 1;
  if (in && parts[part].out) parts[part].out--;
  if (!in && parts[part].out < SHOW_OUT) parts[part].out++;
  return parts[part].out;
}

u32 rf_show_out(u32 part) { return parts[part].out; }

static void pad(u8 *ctrl) {
  if (!(*(const u32 *)(ctrl + CTRL_BUTTONS) & RF_BUTTON_L)) held = 0;
  else if (held < HOLD) held++;
}

/* --- The settings, in Whetstone's START menu entry: a tab of their own. --- */

static const char *const mode_names[MODES] = {"ALWAYS", "AUTO", "HOLD L"};
static const char *const place_names[2] = {"RIGHT", "MIDDLE"};
static void set_place(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < 2) d->show_items_place = (u8)(choice + 1);
}
static void set_every(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < MODES) d->show_hud = (u8)(choice + 1);
}
/* The whole HUD's choice again is no choice of its own. */
static void set_mode(u32 part, u32 choice) {
  u8 *own = own_mode(part);
  if (own && choice < MODES) *own = choice == every_mode() ? 0 : (u8)(choice + 1);
}
static int follows(u32 part) {
  const u8 *own = own_mode(part);
  return !own || !*own || *own > MODES;
}
/* A part's setting: grey while it follows the whole HUD. */
#define PART(name, part)                                        \
  static u32 name##_mode(void) { return mode_of(part); }        \
  static void set_##name(u32 choice) { set_mode(part, choice); } \
  static int name##_follows(void) { return follows(part); }
PART(vitals, SHOW_VITALS)
PART(blade, SHOW_BLADE)
PART(names, SHOW_NAMES)
PART(map, SHOW_MAP)
PART(items, SHOW_ITEMS)

static const struct rf_setting every_setting = {
    "Whole HUD",
    "AUTO: each part shows as\nit's needed. Holding L\nshows them all. Change a\npart below to set it on\nits own.",
    mode_names,
    MODES,
    every_mode,
    set_every,
    RF_GROUP_SHOW,
    0,
};
static const struct rf_setting vitals_setting = {
    "Health",
    "Health, stamina and the\nclock. AUTO: while either\nisn't full.",
    mode_names,
    MODES,
    vitals_mode,
    set_vitals,
    RF_GROUP_SHOW,
    vitals_follows,
};
static const struct rf_setting blade_setting = {
    "Sharpness",
    "Sharpness or ammo. AUTO:\nonce sharpness drops a\ncolor, or with a gun, bow,\nGunlance, Long Sword or\nHorn out.",
    mode_names,
    MODES,
    blade_mode,
    set_blade,
    RF_GROUP_SHOW,
    blade_follows,
};
static const struct rf_setting names_setting = {
    "Names",
    "Names and buffs. AUTO: as\na buff starts or ends,\nwith an ailment, or when a\npartner is badly hurt.",
    mode_names,
    MODES,
    names_mode,
    set_names,
    RF_GROUP_SHOW,
    names_follows,
};
static const struct rf_setting map_setting = {
    "Minimap",
    "AUTO: as you enter an\narea, or a marked monster\nmoves to another.",
    mode_names,
    MODES,
    map_mode,
    set_map,
    RF_GROUP_SHOW,
    map_follows,
};
static const struct rf_setting items_setting = {
    "Item bar",
    "AUTO: as you pick or use\nan item.",
    mode_names,
    MODES,
    items_mode,
    set_items,
    RF_GROUP_SHOW,
    items_follows,
};
static const struct rf_setting place_setting = {
    "Item bar position",
    "Where the item bar sits.\nMIDDLE is clear of a\nphone's touch buttons.",
    place_names,
    2,
    items_place,
    set_place,
    RF_GROUP_HUD,
    0,
};

void rf_hud_show_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  held = 0;
  rf_zero(parts, sizeof parts);
  rf_on(RF_HOOK_PAD, pad);
  if (rf_add_setting) {
    rf_add_setting(&every_setting);
    rf_add_setting(&vitals_setting);
    rf_add_setting(&blade_setting);
    rf_add_setting(&names_setting);
    rf_add_setting(&map_setting);
    rf_add_setting(&items_setting);
    rf_add_setting(&place_setting);
  }
}
