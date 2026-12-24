/*
 * Wishlist (setting smithy.wishlist): hunters can pin up to 32 weapons, armor
 * pieces and decorations at the smithy (START in the Weapon Tree, Improve
 * Weapon targets, Create Armor and Create Decoration), see gold star marks and
 * wishlist-first sorting in the smithy's lists, inspect per-item and combined
 * materials from both the smithy's menu and page 3 of the Village and Quest
 * START menus, and get live hunt pickup toasts and Quest Reward star pips for
 * materials the wishlist still needs.
 *
 * Stored in Whetstone's second save slot (rf_save_more: wishlist_kind,
 * wishlist_flags, wishlist_id, wishlist_aux). See src/patches/wishlist.ts,
 * which finds every table and routine per disc.
 */
#include "pad-lock.h"
#include "rf-util.h"
#include "rf.h"

/* Found per disc (src/patches/wishlist.ts, weapon-tree.ts, new-gear.ts, weapon-history.ts). */
extern const u8 rf_tree_smithy[];
extern const u8 rf_tree_draw[];
extern const u8 rf_tree_draw_over[];
extern const u8 rf_tree_trigger[];
extern u8 *const rf_tree_pad[];
extern const u8 rf_tree_sfx[];
extern u8 *const rf_tree_hud[];
extern const u8 rf_tree_class[]; /* class(_, kind, id) */
extern const u8 rf_tree_create[];
extern const u8 rf_tree_melee_upgrade[];
extern const u8 rf_tree_ranged_upgrade[];
extern const u8 rf_tree_melee_values[];
extern const u8 rf_tree_ranged_values[];
extern const u8 rf_tree_melee_name[];
extern const u8 rf_tree_ranged_name[];
extern const u8 rf_tree_item_name[];
extern const u8 rf_tree_title_bar[];
extern const u8 rf_tree_frame[];
extern const u8 rf_tree_zenny[];
extern const u8 rf_new_armor_create[];
extern const u8 rf_card_name[];
extern u8 *const rf_card_name_object[];
extern const u8 rf_wl_deco_create[];
extern const u8 rf_wl_item_table[];
extern const u8 rf_wl_armor_leg[];
extern const u8 rf_wl_armor_head[];
extern const u8 rf_wl_armor_chest[];
extern const u8 rf_wl_armor_arm[];
extern const u8 rf_wl_armor_waist[];
extern const u8 rf_wl_town_draw[];

/* Optional hooks from other features (weak: 0 when not linked). */
__attribute__((weak)) void rf_add_entry(u32 menu, const struct rf_entry *entry);
__attribute__((weak)) u16 *rf_pouch_live(void);
__attribute__((weak)) u32 rf_pouch_size(void);
__attribute__((weak)) void rf_pouch_home(void);

/* Wishlist entry kinds (stored in rf_save_more.wishlist_kind). */
enum { WL_EMPTY = 0, WL_MELEE = 1, WL_RANGED = 2, WL_ARMOR = 3, WL_DECO = 4 };

/* EBOOT table sizes and field offsets. */
#define MELEE_WEAPONS 1150
#define RANGED_WEAPONS 354
#define MELEE_CREATES 511
#define RANGED_CREATES 305
#define ARMOR_ENTRIES 2156
#define ARMOR_LEGS 420
#define ARMOR_HEADS 436
#define ARMOR_CHESTS 420
#define ARMOR_ARMS 411
#define ARMOR_WAISTS 409
#define DECO_ENTRIES 192
#define MAX_ITEMS 1280
#define CREATE_BYTES 26
#define CREATE_ID 2
#define CREATE_MATERIALS 4
#define UPGRADE_BYTES 28
#define MELEE_REC_BYTES 24
#define RANGED_REC_BYTES 28
#define R_PRICE 4
#define ARMOR_REC_BYTES 40
#define ARMOR_PRICE 8
#define ITEM_REC_BYTES 24
#define ITEM_PRICE 12
#define DECO_MAX_QTY 9

/* Smithy object fields (weapon-tree.c / new-gear.c / decoration-names.c). */
#define STEP_MENU1 1
#define STEP_TARGETS 7
#define STEP_ASK 8
#define S_INFO 0x22
#define S_WHO 0x30
#define S_INFO_SLIDE 0x38
#define S_DRAWN 0x29
#define S_DRAWN_LIST 3
#define SLID_IN 6
#define L_BYTES 16
#define L_PRICE 0
#define L_NAME 4
#define L_KIND 10
#define L_ID 12
#define L_ENTRY 14
#define LIST_ROWS 8
#define MAX_LIST_ROWS 512

/* Town smithy sounds and menu sounds. */
#define SFX_CONFIRM 0
#define SFX_CURSOR 1
#define SFX_BACK 3
#define SFX_REFUSE 7
#define MENU_SFX_CURSOR 0x11
#define MENU_SFX_CONFIRM 0x13
#define MENU_SFX_BACK 0x14

/* Colours (~C codes) and layout constants (480 x 272). */
#define WHITE 0
#define RED 2
#define GREEN 3
#define YELLOW 5
#define GREY 9
#define BRIGHT_YELLOW 18
#define AMBER 24
#define GLYPH 14
#define SMALL 12
#define ADVANCE 7
#define SMALL_ADV 6
#define ALPHA 0xff
#define SCREEN_LAYER 13
#define SCREEN_TEXT_LAYER 4
#define BADGE_LAYER 12
#define BADGE_TEXT_LAYER 3
#define TITLE_X 220
#define TITLE_W 140
#define TITLE_H 24
#define LEFT_X 8
#define LEFT_W 228
#define RIGHT_X 240
#define RIGHT_W 232
#define LIST_Y 24
#define LIST_H 232
#define ROWS_Y 50
#define ROW_H 16
#define VIEW_ROWS 11
#define USED_BY_ROWS 7 /* above the total; the last says how many more there are when they don't fit */
#define HELP_Y 258
#define ICON 16
#define PIP 3
#define THUMB 0xe8e0d0
#define TRACK 0x302c26

/* Reward screen grid constants (reward-colors.c). */
#define RW_SLOTS 32
#define RW_GRID_X 0xe8
#define RW_GRID_Y 0x2c
#define RW_STEP_X 0x1c
#define RW_STEP_Y 0x18
#define RW_CELL 0x16
#define RW_STATE_TAKE 1
#define RW_STATE_SWAP 3

/* Quest HUD toast timing and placement (clear of both nameplates and post-slay "[START] End Quest"). */
#define TOAST_FRAMES 150
#define TOAST_X 8
#define TOAST_Y 196
#define TOAST_W 228
#define TOAST_H 42
#define HUD_HIDDEN 2

typedef const char *(*name_fn)(u8 *, u32);
typedef const char *(*equip_name_fn)(u8 *, u32, u32);

static u8 *save;
static u8 quest_seeded; /* reset on any wishlist mutation so mid-quest tracker re-seeds cleanly */
static struct rf_save_more *more_data(void) { return rf_save_more(); }

/* --- Tiny print buffer and drawing helpers. --- */
static char line[96];
static u32 used;

static void reset_line(void) { used = 0, line[0] = 0; }
static void put(const char *s) {
  while (*s && used + 1 < sizeof line) line[used++] = *s++;
  line[used] = 0;
}
static void put_cut(const char *s, s32 cols) {
  if (!s || cols <= 0) return;
  while (*s && cols > 0 && used + 1 < sizeof line) {
    const u8 c = (u8)*s;
    const u32 bytes = c < 0x80 ? 1 : c < 0xe0 ? 2 : c < 0xf0 ? 3 : 4;
    const s32 w = c < 0x80 ? 1 : 2;
    if (w > cols || used + bytes >= sizeof line) break;
    for (u32 k = 0; k < bytes && *s; k++) line[used++] = *s++;
    cols -= w;
  }
  line[used] = 0;
}
static void put_num(u32 n) {
  char d[10];
  u32 k = 0;
  do d[k++] = (char)('0' + n % 10);
  while (n /= 10);
  while (k && used + 1 < sizeof line) line[used++] = d[--k];
  line[used] = 0;
}
static void put_zenny(u32 z) {
  put_num(z);
  put("z");
}
static void print_at(s32 x, s32 y, u32 colour, u32 size) {
  u8 *printer = *rf_printer;
  if (!printer) return;
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = (u8)size;
  printer[PRINTER_COLOUR] = (u8)colour;
  static const char fmt[] = "%s";
  rf_call8(rf_print, (u32)printer, (u32)x, (u32)y, (u32)fmt, (u32)line, 0, 0, 0);
  reset_line();
}
static void print_right(s32 right, s32 y, u32 colour, u32 size) {
  const s32 adv = size == SMALL ? SMALL_ADV : ADVANCE;
  print_at(right - (s32)used * adv, y, colour, size);
}
static void fill_rgb(u8 *h, s32 x, s32 y, u32 w, u32 hgt, u32 rgb, u32 alpha) {
  rf_call9(rf_fill, (u32)h, (u32)x & 0xffff, (u32)y & 0xffff, w, hgt, rgb >> 16, (rgb >> 8) & 0xff,
           rgb & 0xff, alpha);
}

/* Gold 7x7 star with dark outline (same pixel silhouette as favorites.c). */
typedef struct {
  s8 x, y;
  u8 w, h;
} star_part;
static const star_part star_outline[] = {{2, -1, 3, 2}, {-1, 1, 9, 3}, {0, 4, 7, 4}};
static const star_part star_fill[] = {{3, 0, 1, 2}, {0, 2, 7, 1}, {1, 3, 5, 1}, {2, 4, 3, 1},
                                      {1, 5, 2, 1}, {4, 5, 2, 1}, {1, 6, 1, 1}, {5, 6, 1, 1}};
#define STAR_DARK 0x101010
#define STAR_GOLD 0xffd21e

void rf_wishlist_star(u8 *h, s32 x, s32 y, u32 alpha) {
  if (!h) return;
  for (u32 k = 0; k < sizeof star_outline / sizeof star_outline[0]; k++) {
    fill_rgb(h, x + star_outline[k].x, y + star_outline[k].y, star_outline[k].w, star_outline[k].h,
             STAR_DARK, alpha);
  }
  for (u32 k = 0; k < sizeof star_fill / sizeof star_fill[0]; k++) {
    fill_rgb(h, x + star_fill[k].x, y + star_fill[k].y, star_fill[k].w, star_fill[k].h, STAR_GOLD,
             alpha);
  }
}

/* Pip colours matching weapon-tree.c (default, red-green, blue-yellow). */
static const u32 pip_colours[3][2] = {
    {0x3cc83c, 0xd23c3c},
    {0xb3e2ae, 0xec4c23},
    {0x5ecf8d, 0xff4c4d},
};

/* --- Live inventory counts (Item Box + full extended Pouch). --- */
static u16 box_counts[MAX_ITEMS];
static u16 pouch_counts[MAX_ITEMS];

static void add_slots(u16 *out, const u16 *slot, u32 n) {
  for (; n--; slot += 2) {
    const u32 item = slot[0];
    const s32 amt = (s16)slot[1];
    if (!item || item >= MAX_ITEMS || amt <= 0) continue;
    const u32 sum = out[item] + (u32)amt;
    out[item] = (u16)(sum < 9999 ? sum : 9999);
  }
}

static void count_inventory(int in_quest) {
  if (!save) return;
  for (u32 k = 0; k < MAX_ITEMS; k++) box_counts[k] = pouch_counts[k] = 0;
  add_slots(box_counts, (const u16 *)(save + SAVE_ITEM_BOX), ITEM_BOX_SLOTS);
  if (in_quest) {
    /* In a quest, carvings and gathers land in the live pouch W (moved into rf_save_data by
     * pouch-slots even at 24 slots; otherwise the game's original W at save + SAVE_LIVE_POUCH). */
    if (rf_pouch_live && rf_pouch_size) {
      const u16 *w = rf_pouch_live();
      if (w) {
        add_slots(pouch_counts, w, rf_pouch_size());
        return;
      }
    }
    add_slots(pouch_counts, (const u16 *)(save + SAVE_LIVE_POUCH), POUCH_SLOTS);
  } else {
    add_slots(pouch_counts, (const u16 *)(save + SAVE_POUCH), POUCH_SLOTS);
    if (rf_pouch_live && rf_pouch_size && rf_pouch_home && rf_pouch_size() > POUCH_SLOTS) {
      rf_pouch_home();
      const u16 *w = rf_pouch_live();
      if (w) add_slots(pouch_counts, w + POUCH_SLOTS * 2, rf_pouch_size() - POUCH_SLOTS);
    }
  }
}

static u32 have_total(u32 item) {
  return item < MAX_ITEMS ? (u32)pouch_counts[item] + (u32)box_counts[item] : 0;
}
static u32 hunter_zenny(void) { return save ? *(const u32 *)(save + RF_SAVE_ZENNY) : 0; }

/* --- Wishlist storage helpers (rf_save_more). --- */
static u32 entry_count(void) {
  const struct rf_save_more *m = more_data();
  if (!m) return 0;
  u32 n = 0;
  while (n < RF_WISHLIST_MAX && m->wishlist_kind[n]) n++;
  return n;
}

static s32 find_entry(u32 kind, u32 id, u32 armor_kind) {
  const struct rf_save_more *m = more_data();
  if (!m) return -1;
  for (u32 k = 0; k < RF_WISHLIST_MAX; k++) {
    if (!m->wishlist_kind[k]) break;
    if (m->wishlist_kind[k] != kind || m->wishlist_id[k] != id) continue;
    if (kind == WL_ARMOR && m->wishlist_flags[k] != armor_kind) continue;
    return (s32)k;
  }
  return -1;
}

static void remove_at(u32 idx) {
  struct rf_save_more *m = more_data();
  if (!m || idx >= RF_WISHLIST_MAX || !m->wishlist_kind[idx]) return;
  for (u32 k = idx; k + 1 < RF_WISHLIST_MAX; k++) {
    m->wishlist_kind[k] = m->wishlist_kind[k + 1];
    m->wishlist_flags[k] = m->wishlist_flags[k + 1];
    m->wishlist_id[k] = m->wishlist_id[k + 1];
    m->wishlist_aux[k] = m->wishlist_aux[k + 1];
  }
  const u32 last = RF_WISHLIST_MAX - 1;
  m->wishlist_kind[last] = 0;
  m->wishlist_flags[last] = 0;
  m->wishlist_id[last] = 0;
  m->wishlist_aux[last] = 0;
  quest_seeded = 0;
}

static s32 add_entry(u32 kind, u32 flags, u32 id, u32 aux) {
  struct rf_save_more *m = more_data();
  if (!m) return -1;
  const u32 n = entry_count();
  if (n >= RF_WISHLIST_MAX) return -1;
  m->wishlist_kind[n] = (u8)kind;
  m->wishlist_flags[n] = (u8)flags;
  m->wishlist_id[n] = (u16)id;
  m->wishlist_aux[n] = (u16)aux;
  quest_seeded = 0;
  return (s32)n;
}

static s32 toggle_entry(u32 kind, u32 flags, u32 id, u32 aux) {
  const s32 at = find_entry(kind, id, kind == WL_ARMOR ? flags : 0);
  if (at >= 0) {
    remove_at((u32)at);
    return 0;
  }
  return add_entry(kind, flags, id, aux) >= 0 ? 1 : -1;
}

/* --- Cross-blob API for weapon-tree.c --- */
u32 rf_wishlist_has_weapon(u32 ranged, u32 id) {
  return find_entry(ranged ? WL_RANGED : WL_MELEE, id, 0) >= 0;
}

s32 rf_wishlist_toggle_weapon(u32 ranged, u32 id, s32 way) {
  const u32 kind = ranged ? WL_RANGED : WL_MELEE;
  const u32 flags = way >= 0 ? 1u : 0u;
  const u32 aux = way >= 0 ? (u32)way : 0u;
  return toggle_entry(kind, flags, id, aux);
}

void rf_wishlist_crafted_weapon(u32 ranged, u32 id) {
  const s32 at = find_entry(ranged ? WL_RANGED : WL_MELEE, id, 0);
  if (at >= 0) remove_at((u32)at);
}

/* --- Recipe, price and name lookup for any wishlist entry. --- */
static const u8 *armor_table(u32 box_kind) {
  switch (box_kind) {
    case 0: return rf_wl_armor_leg;
    case 1: return rf_wl_armor_head;
    case 2: return rf_wl_armor_chest;
    case 3: return rf_wl_armor_arm;
    case 4: return rf_wl_armor_waist;
    default: return 0;
  }
}

static u32 armor_count(u32 box_kind) {
  switch (box_kind) {
    case 0: return ARMOR_LEGS;
    case 1: return ARMOR_HEADS;
    case 2: return ARMOR_CHESTS;
    case 3: return ARMOR_ARMS;
    case 4: return ARMOR_WAISTS;
    default: return 0;
  }
}

static u32 half_price(u32 price) { return (price + 1) >> 1; }

static u32 entry_fee(u32 idx) {
  const struct rf_save_more *m = more_data();
  if (!m || idx >= RF_WISHLIST_MAX) return 0;
  const u32 kind = m->wishlist_kind[idx], flags = m->wishlist_flags[idx];
  const u32 id = m->wishlist_id[idx];
  if (kind == WL_MELEE && id < MELEE_WEAPONS) {
    return half_price(*(const u32 *)(rf_tree_melee_values + id * MELEE_REC_BYTES + R_PRICE));
  }
  if (kind == WL_RANGED && id < RANGED_WEAPONS) {
    return half_price(*(const u32 *)(rf_tree_ranged_values + id * RANGED_REC_BYTES + R_PRICE));
  }
  if (kind == WL_ARMOR && id < armor_count(flags)) {
    const u8 *t = armor_table(flags);
    if (!t) return 0;
    return half_price(*(const u32 *)(t + id * ARMOR_REC_BYTES + ARMOR_PRICE));
  }
  if (kind == WL_DECO && id < MAX_ITEMS) {
    const u32 qty = flags ? flags : 1;
    return half_price(*(const u32 *)(rf_wl_item_table + id * ITEM_REC_BYTES + ITEM_PRICE)) * qty;
  }
  return 0;
}

/*
 * Whether the game reads a weapon's upgrade row: of the ranged ones only a
 * bow's (weapon-tree.c's targets()). A bowgun's may hold anything.
 */
#define BOW 10
static u32 has_upgrade_row(u32 ranged, u32 id) {
  if (!ranged) return id < MELEE_WEAPONS;
  return id < RANGED_WEAPONS && (rf_call8(rf_tree_class, 0, EQUIPMENT_RANGED, id, 0, 0, 0, 0, 0) & 0xff) == BOW;
}

/* Fills items[4] and amounts[4] for entry `idx`; returns how many material slots are non-empty. */
static u32 entry_materials(u32 idx, u16 items[4], u16 amounts[4]) {
  for (u32 k = 0; k < 4; k++) items[k] = amounts[k] = 0;
  const struct rf_save_more *m = more_data();
  if (!m || idx >= RF_WISHLIST_MAX) return 0;
  const u32 kind = m->wishlist_kind[idx], flags = m->wishlist_flags[idx];
  const u32 id = m->wishlist_id[idx], aux = m->wishlist_aux[idx];
  const u16 *raw = 0;
  u32 mult = 1;
  if (kind == WL_MELEE) {
    if (flags == 0 && has_upgrade_row(0, id)) raw = (const u16 *)(rf_tree_melee_upgrade + id * UPGRADE_BYTES);
    else if (flags == 1 && aux < MELEE_CREATES) raw = (const u16 *)(rf_tree_create + aux * CREATE_BYTES + CREATE_MATERIALS);
  } else if (kind == WL_RANGED) {
    if (flags == 0 && has_upgrade_row(1, id)) raw = (const u16 *)(rf_tree_ranged_upgrade + id * UPGRADE_BYTES);
    else if (flags == 1 && aux < MELEE_CREATES + RANGED_CREATES) {
      raw = (const u16 *)(rf_tree_create + aux * CREATE_BYTES + CREATE_MATERIALS);
    }
  } else if (kind == WL_ARMOR) {
    if (aux < ARMOR_ENTRIES) raw = (const u16 *)(rf_new_armor_create + aux * CREATE_BYTES + CREATE_MATERIALS);
  } else if (kind == WL_DECO) {
    if (aux < DECO_ENTRIES) raw = (const u16 *)(rf_wl_deco_create + aux * CREATE_BYTES + CREATE_MATERIALS);
    mult = flags ? flags : 1;
  }
  if (!raw) return 0;
  u32 n = 0;
  for (u32 k = 0; k < 4; k++) {
    const u32 it = raw[k * 2], amt = raw[k * 2 + 1];
    if (!it || !amt) continue;
    items[n] = (u16)it;
    const u32 scaled = amt * mult;
    amounts[n] = (u16)(scaled < 999 ? scaled : 999);
    n++;
  }
  return n;
}

/* Finds the next weapon create entry for (ranged, id) after `after` (-1 for the first), or -1. */
static s32 next_weapon_create(u32 ranged, u32 id, s32 after) {
  const u32 base = ranged ? MELEE_CREATES : 0;
  const u32 end = ranged ? MELEE_CREATES + RANGED_CREATES : MELEE_CREATES;
  const u32 start = after < 0 ? base : (u32)after + 1;
  for (u32 k = start; k < end; k++) {
    if (*(const u16 *)(rf_tree_create + k * CREATE_BYTES + CREATE_ID) == id) return (s32)k;
  }
  return -1;
}

/* Whether weapon (ranged, id) has an upgrade (improve) recipe. */
static int weapon_has_improve(u32 ranged, u32 id) {
  if (!has_upgrade_row(ranged, id)) return 0;
  const u16 *u = (const u16 *)((ranged ? rf_tree_ranged_upgrade : rf_tree_melee_upgrade) +
                               id * UPGRADE_BYTES);
  return u[0] != 0;
}

/* Finds a decoration's create entry index (0..DECO_ENTRIES-1) by item ID, or -1. */
static s32 find_deco_create(u32 item) {
  for (u32 k = 0; k < DECO_ENTRIES; k++) {
    if (*(const u16 *)(rf_wl_deco_create + k * CREATE_BYTES + CREATE_ID) == item) return (s32)k;
  }
  return -1;
}

static const char *entry_name(u32 idx) {
  const struct rf_save_more *m = more_data();
  if (!m || !save || idx >= RF_WISHLIST_MAX) return "";
  const u32 kind = m->wishlist_kind[idx], flags = m->wishlist_flags[idx], id = m->wishlist_id[idx];
  const char *s = 0;
  if (kind == WL_MELEE) s = ((name_fn)rf_tree_melee_name)(save, id);
  else if (kind == WL_RANGED) s = ((name_fn)rf_tree_ranged_name)(save, id);
  else if (kind == WL_ARMOR) {
    u8 *obj = *rf_card_name_object;
    if (obj) s = ((equip_name_fn)rf_card_name)(obj, flags, id);
  } else if (kind == WL_DECO) {
    s = ((name_fn)rf_tree_item_name)(save, id);
  }
  return rf_in_ram(s) ? s : "";
}

static const char *item_name(u32 item) {
  if (!save) return "";
  const char *s = ((name_fn)rf_tree_item_name)(save, item);
  return rf_in_ram(s) ? s : "";
}

static u32 entry_progress(u32 idx, u32 *total_out) {
  u16 items[4], amts[4];
  const u32 n = entry_materials(idx, items, amts);
  u32 met = 0;
  for (u32 k = 0; k < n; k++) {
    if (have_total(items[k]) >= amts[k]) met++;
  }
  if (total_out) *total_out = n;
  return met;
}

static u32 entry_ready(u32 idx) {
  u32 total = 0;
  const u32 met = entry_progress(idx, &total);
  return total > 0 && met == total && hunter_zenny() >= entry_fee(idx);
}

/* --- Aggregated shopping list across the whole wishlist. --- */
#define MAX_MATS 128
struct wl_mat {
  u16 item;
  u16 need;
  u16 have;
  u32 used_mask; /* bit i: entry i needs this material */
};
static struct wl_mat mats[MAX_MATS];
static u32 mat_count;
static u32 total_zenny;

static void build_materials(void) {
  mat_count = 0;
  total_zenny = 0;
  const u32 n = entry_count();
  for (u32 i = 0; i < n; i++) {
    total_zenny += entry_fee(i);
    u16 items[4], amts[4];
    const u32 m = entry_materials(i, items, amts);
    for (u32 k = 0; k < m; k++) {
      u32 at = mat_count;
      for (u32 j = 0; j < mat_count; j++) {
        if (mats[j].item == items[k]) {
          at = j;
          break;
        }
      }
      if (at == mat_count) {
        if (mat_count >= MAX_MATS) continue;
        mats[at].item = items[k];
        mats[at].need = 0;
        mats[at].have = (u16)have_total(items[k]);
        mats[at].used_mask = 0;
        mat_count++;
      }
      const u32 sum = mats[at].need + amts[k];
      mats[at].need = (u16)(sum < 9999 ? sum : 9999);
      mats[at].used_mask |= 1u << i;
    }
  }
  /* Stable sort: short materials (have < need) first, completed materials after. */
  for (u32 i = 1; i < mat_count; i++) {
    const u16 c_item = mats[i].item, c_need = mats[i].need, c_have = mats[i].have;
    const u32 c_mask = mats[i].used_mask;
    const u32 cur_done = c_have >= c_need;
    u32 j = i;
    while (j > 0) {
      const u32 prev_done = mats[j - 1].have >= mats[j - 1].need;
      if (prev_done <= cur_done) break;
      mats[j].item = mats[j - 1].item;
      mats[j].need = mats[j - 1].need;
      mats[j].have = mats[j - 1].have;
      mats[j].used_mask = mats[j - 1].used_mask;
      j--;
    }
    mats[j].item = c_item;
    mats[j].need = c_need;
    mats[j].have = c_have;
    mats[j].used_mask = c_mask;
  }
}

/* Finds a material in the current aggregated list; returns index or -1. */
static s32 find_mat(u32 item) {
  for (u32 k = 0; k < mat_count; k++) {
    if (mats[k].item == item) return (s32)k;
  }
  return -1;
}

/* How much of `item` entry `idx` needs (for the "Used by" breakdown). */
static u32 entry_needs_item(u32 idx, u32 item) {
  u16 items[4], amts[4];
  const u32 n = entry_materials(idx, items, amts);
  u32 sum = 0;
  for (u32 k = 0; k < n; k++) {
    if (items[k] == item) sum += amts[k];
  }
  return sum;
}

/* --- Full-screen Wishlist UI (Smithy 4th bar, Village START Page 3, Quest START Page 3). --- */
enum { SRC_NONE = 0, SRC_SMITHY = 1, SRC_TOWN = 2, SRC_QUEST = 3 };
enum { TAB_ITEMS = 0, TAB_MATS = 1 };

static u8 ui_open;   /* SRC_* */
static u8 ui_want;   /* 1 once START menu chose Wishlist */
static u8 ui_tab;    /* TAB_ITEMS or TAB_MATS */
static u8 mats_only; /* SELECT in Materials tab: 1 hides completed materials */
static u32 ui_cursor;
static u32 ui_top;
static u8 *ui_town;
static u32 ui_frames;
static u32 ui_drawn_at;
static u16 pad_held;
static u16 pad_pressed;
static u8 pad_swallow;

u32 rf_wishlist_open(void) { return ui_open != SRC_NONE; }

static void ui_sfx(u32 smithy_id, u32 menu_id) {
  if (ui_open == SRC_SMITHY && ui_town) {
    rf_call8(rf_tree_sfx, (u32)ui_town, smithy_id, 0, 0, 0, 0, 0, 0);
  } else {
    rf_play_sound(menu_id);
  }
}

static void open_ui(u8 src) {
  ui_open = src;
  ui_want = 0;
  ui_cursor = 0;
  ui_top = 0;
  ui_drawn_at = ui_frames;
  if (src != SRC_SMITHY) pad_swallow = 1;
  count_inventory(src == SRC_QUEST);
  build_materials();
}

static void close_ui(void) { ui_open = SRC_NONE; }

static u32 shown_mats_count(void) {
  if (!mats_only) return mat_count;
  u32 n = 0;
  while (n < mat_count && mats[n].have < mats[n].need) n++;
  return n;
}

static u32 current_rows(void) { return ui_tab == TAB_ITEMS ? entry_count() : shown_mats_count(); }

static void clamp_cursor(void) {
  const u32 n = current_rows();
  if (!n) ui_cursor = ui_top = 0;
  else if (ui_cursor >= n) ui_cursor = n - 1;
  if (ui_cursor < ui_top) ui_top = ui_cursor;
  if (ui_cursor >= ui_top + VIEW_ROWS) ui_top = ui_cursor - VIEW_ROWS + 1;
  if (n <= VIEW_ROWS) ui_top = 0;
  else if (ui_top > n - VIEW_ROWS) ui_top = n - VIEW_ROWS;
}

static void ui_step(u32 b) {
  if (!b) return;
  if (b & (rf_back_button() | RF_BUTTON_START)) {
    ui_sfx(SFX_BACK, MENU_SFX_BACK);
    close_ui();
    return;
  }
  if (b & (RF_BUTTON_L | RF_BUTTON_R)) {
    ui_tab = ui_tab == TAB_ITEMS ? TAB_MATS : TAB_ITEMS;
    ui_cursor = ui_top = 0;
    clamp_cursor();
    ui_sfx(SFX_CURSOR, MENU_SFX_CURSOR);
    return;
  }
  const u32 n = current_rows();
  if (b & RF_BUTTON_UP) {
    if (n) {
      ui_cursor = ui_cursor ? ui_cursor - 1 : n - 1;
      ui_sfx(SFX_CURSOR, MENU_SFX_CURSOR);
    }
  } else if (b & RF_BUTTON_DOWN) {
    if (n) {
      ui_cursor = ui_cursor + 1 < n ? ui_cursor + 1 : 0;
      ui_sfx(SFX_CURSOR, MENU_SFX_CURSOR);
    }
  } else if (b & RF_BUTTON_SELECT) {
    if (ui_tab == TAB_ITEMS && n) {
      remove_at(ui_cursor);
      build_materials();
      clamp_cursor();
      ui_sfx(SFX_BACK, MENU_SFX_BACK);
    } else if (ui_tab == TAB_MATS) {
      mats_only = !mats_only;
      ui_cursor = ui_top = 0;
      clamp_cursor();
      ui_sfx(SFX_CURSOR, MENU_SFX_CURSOR);
    }
  } else if (b & RF_BUTTON_TRIANGLE && ui_tab == TAB_ITEMS && n) {
    struct rf_save_more *m = more_data();
    if (!m) return;
    const u32 kind = m->wishlist_kind[ui_cursor];
    const u32 id = m->wishlist_id[ui_cursor];
    if (kind == WL_DECO) {
      u32 qty = m->wishlist_flags[ui_cursor];
      qty = qty >= DECO_MAX_QTY ? 1 : qty + 1;
      m->wishlist_flags[ui_cursor] = (u8)qty;
      quest_seeded = 0;
      build_materials();
      ui_sfx(SFX_CURSOR, MENU_SFX_CURSOR);
    } else if (kind == WL_MELEE || kind == WL_RANGED) {
      const u32 ranged = kind == WL_RANGED;
      if (m->wishlist_flags[ui_cursor] == 0) {
        const s32 ce = next_weapon_create(ranged, id, -1);
        if (ce >= 0) {
          m->wishlist_flags[ui_cursor] = 1;
          m->wishlist_aux[ui_cursor] = (u16)ce;
          quest_seeded = 0;
          build_materials();
          ui_sfx(SFX_CURSOR, MENU_SFX_CURSOR);
        } else {
          ui_sfx(SFX_REFUSE, MENU_SFX_BACK);
        }
      } else {
        const s32 next_ce = next_weapon_create(ranged, id, (s32)m->wishlist_aux[ui_cursor]);
        if (next_ce >= 0) {
          m->wishlist_aux[ui_cursor] = (u16)next_ce;
          quest_seeded = 0;
          build_materials();
          ui_sfx(SFX_CURSOR, MENU_SFX_CURSOR);
        } else if (weapon_has_improve(ranged, id)) {
          m->wishlist_flags[ui_cursor] = 0;
          m->wishlist_aux[ui_cursor] = 0;
          quest_seeded = 0;
          build_materials();
          ui_sfx(SFX_CURSOR, MENU_SFX_CURSOR);
        } else {
          const s32 first_ce = next_weapon_create(ranged, id, -1);
          if (first_ce >= 0 && (u32)first_ce != m->wishlist_aux[ui_cursor]) {
            m->wishlist_aux[ui_cursor] = (u16)first_ce;
            quest_seeded = 0;
            build_materials();
            ui_sfx(SFX_CURSOR, MENU_SFX_CURSOR);
          } else {
            ui_sfx(SFX_REFUSE, MENU_SFX_BACK);
          }
        }
      }
    }
  }
  clamp_cursor();
}

static void draw_entry_icon(u8 *h, u32 idx, s32 x, s32 y) {
  const struct rf_save_more *m = more_data();
  if (!m) return;
  const u32 kind = m->wishlist_kind[idx], flags = m->wishlist_flags[idx], id = m->wishlist_id[idx];
  if (kind == WL_DECO) {
    rf_call8(rf_item_icon, (u32)h, id, (u32)x, (u32)y, ICON, ICON, 0, ALPHA);
  } else {
    const u32 eq_type = kind == WL_MELEE ? EQUIPMENT_MELEE : kind == WL_RANGED ? EQUIPMENT_RANGED : flags;
    rf_call9(rf_equipment_icon, (u32)h, eq_type, id, (u32)x, (u32)y, ICON, ICON, ALPHA, 0);
  }
}

static void draw_side(s32 to) {
  if (rf_ratio_side) rf_ratio_side(to);
}

static void draw_panel(u8 *h, const u8 *fn, u32 x, u32 y, u32 w, u32 hgt) {
  rf_call8(fn, (u32)h, x, y, w, hgt, ALPHA, 0, 0);
}

static void draw_items_left(u8 *h, u32 n) {
  draw_panel(h, rf_tree_frame, LEFT_X, LIST_Y, LEFT_W, LIST_H);
  if (!n) {
    reset_line();
    put("No items on wishlist.");
    print_at(LEFT_X + 10, LIST_Y + 14, GREY, GLYPH);
    put("Press ~B06 at the smithy");
    print_at(LEFT_X + 10, LIST_Y + 38, WHITE, SMALL);
    put("to pin gear or jewels.");
    print_at(LEFT_X + 10, LIST_Y + 54, WHITE, SMALL);
    return;
  }
  const struct rf_save_more *m = more_data();
  const u32 idx = ui_cursor;
  const u32 kind = m->wishlist_kind[idx], flags = m->wishlist_flags[idx];
  const u32 ready = entry_ready(idx);
  s32 y = LIST_Y + 10;

  draw_entry_icon(h, idx, LEFT_X + 8, y - 1);
  reset_line();
  put_cut(entry_name(idx), 25);
  print_at(LEFT_X + 28, y, WHITE, GLYPH);
  y += 20;

  reset_line();
  if (kind == WL_MELEE || kind == WL_RANGED) put(flags ? "Create Weapon" : "Improve Weapon");
  else if (kind == WL_ARMOR) put("Create Armor");
  else {
    put("Decoration x");
    put_num(flags ? flags : 1);
  }
  print_at(LEFT_X + 10, y, YELLOW, SMALL);

  const u32 fee = entry_fee(idx);
  reset_line();
  put_zenny(fee);
  print_right(LEFT_X + LEFT_W - 10, y, hunter_zenny() >= fee ? WHITE : RED, SMALL);
  y += 18;

  reset_line();
  put("Materials");
  print_at(LEFT_X + 10, y, YELLOW, SMALL);
  put("Pouch(Box)/Need");
  print_right(LEFT_X + LEFT_W - 10, y, GREY, SMALL);
  y += 16;

  u16 items[4], amts[4];
  const u32 mc = entry_materials(idx, items, amts);
  for (u32 k = 0; k < mc; k++) {
    const u32 it = items[k], need = amts[k];
    const u32 have = have_total(it);
    const u32 ok = have >= need;
    rf_call8(rf_item_icon, (u32)h, it, (u32)(LEFT_X + 8), (u32)(y - 1), ICON, ICON, 0, ALPHA);
    reset_line();
    put_cut(item_name(it), 15);
    print_at(LEFT_X + 26, y, ok ? WHITE : GREY, SMALL);
    reset_line();
    put_num(pouch_counts[it]);
    put("(");
    put_num(box_counts[it]);
    put(")/");
    put_num(need);
    print_right(LEFT_X + LEFT_W - 8, y, ok ? GREEN : RED, SMALL);
    y += 18;
  }

  /* Footer status inside left panel. */
  const s32 foot_y = LIST_Y + LIST_H - 22;
  reset_line();
  if (ready) {
    put("Ready to craft!");
    print_at(LEFT_X + 10, foot_y, GREEN, SMALL);
  } else {
    u32 total = 0;
    const u32 met = entry_progress(idx, &total);
    put_num(met);
    put("/");
    put_num(total);
    put(" materials met");
    print_at(LEFT_X + 10, foot_y, AMBER, SMALL);
  }
}

static void draw_mats_left(u8 *h, u32 shown) {
  draw_panel(h, rf_tree_frame, LEFT_X, LIST_Y, LEFT_W, LIST_H);
  if (!shown) {
    reset_line();
    put(mat_count ? "All materials met!" : "No materials needed.");
    print_at(LEFT_X + 10, LIST_Y + 16, mat_count ? GREEN : GREY, GLYPH);
    return;
  }
  const struct wl_mat *mat = &mats[ui_cursor];
  const u32 it = mat->item;
  const u32 short_by = mat->have < mat->need ? mat->need - mat->have : 0;
  s32 y = LIST_Y + 10;

  rf_call8(rf_item_icon, (u32)h, it, (u32)(LEFT_X + 8), (u32)(y - 1), ICON, ICON, 0, ALPHA);
  reset_line();
  put_cut(item_name(it), 25);
  print_at(LEFT_X + 28, y, WHITE, GLYPH);
  y += 20;

  reset_line();
  put("Pouch: ");
  put_num(pouch_counts[it]);
  put("   Box: ");
  put_num(box_counts[it]);
  print_at(LEFT_X + 10, y, WHITE, SMALL);
  y += 15;

  reset_line();
  put("Needed: ");
  put_num(mat->need);
  print_at(LEFT_X + 10, y, YELLOW, SMALL);
  if (short_by) {
    put("Short: ");
    put_num(short_by);
    print_right(LEFT_X + LEFT_W - 10, y, RED, SMALL);
  } else {
    put("Enough");
    print_right(LEFT_X + LEFT_W - 10, y, GREEN, SMALL);
  }
  y += 19;

  reset_line();
  put("Used by:");
  print_at(LEFT_X + 10, y, YELLOW, SMALL);
  y += 15;

  const u32 n = entry_count();
  u32 uses = 0, shown_uses = 0;
  for (u32 i = 0; i < n; i++) uses += (mat->used_mask >> i) & 1;
  const u32 fit = uses > USED_BY_ROWS ? USED_BY_ROWS - 1 : uses;
  for (u32 i = 0; i < n && shown_uses < fit; i++) {
    if (!((mat->used_mask >> i) & 1)) continue;
    draw_entry_icon(h, i, LEFT_X + 8, y - 1);
    reset_line();
    put_cut(entry_name(i), 20);
    print_at(LEFT_X + 26, y, WHITE, SMALL);
    reset_line();
    put("x");
    put_num(entry_needs_item(i, it));
    print_right(LEFT_X + LEFT_W - 10, y, YELLOW, SMALL);
    y += 17;
    shown_uses++;
  }
  if (uses > fit) {
    reset_line();
    put("+");
    put_num(uses - fit);
    put(" more");
    print_at(LEFT_X + 26, y, GREY, SMALL);
  }

  /* Total zenny needed at bottom of left panel. */
  const s32 foot_y = LIST_Y + LIST_H - 22;
  reset_line();
  put("Total:");
  print_at(LEFT_X + 10, foot_y, YELLOW, SMALL);
  put_zenny(total_zenny);
  print_right(LEFT_X + LEFT_W - 10, foot_y, hunter_zenny() >= total_zenny ? WHITE : RED, SMALL);
}

static void draw_right_list(u8 *h) {
  const u32 n = current_rows();
  clamp_cursor();

  rf_list l;
  l.x = RIGHT_X, l.y = LIST_Y, l.w = RIGHT_W, l.h = LIST_H;
  l.glyph_w = l.glyph_h = GLYPH;
  l.colour = 0, l.style = 6;
  l.text_x = RIGHT_X + 28, l.text_y = ROWS_Y;
  l.line_height = ROW_H, l.rows = 8;
  l.names = 0;
  l.flags = 0xcc00c040;
  l.bar_x = RIGHT_X + 8, l.bar_y = ROWS_Y - 2, l.bar_w = RIGHT_W - 16, l.bar_h = ROW_H + 2;
  l.title_x = RIGHT_X + 8, l.title_y = LIST_Y + 8;
  rf_call8(rf_box, (u32)h, (u32)&l, 0, n ? ui_cursor - ui_top : (u32)-1, ALPHA, 0, 0, 0);

  /* Tab header: ~B04 Items / Materials ~B05 + count. */
  reset_line();
  put(ui_tab == TAB_ITEMS ? "~B04~C05Items~C00  ~C09Mats~C00~B05" : "~B04~C09Items~C00  ~C05Mats~C00~B05");
  print_at(RIGHT_X + 8, LIST_Y + 8, WHITE, SMALL);

  reset_line();
  if (ui_tab == TAB_ITEMS) {
    put_num(n);
    put("/");
    put_num(RF_WISHLIST_MAX);
  } else {
    u32 short_n = 0;
    while (short_n < mat_count && mats[short_n].have < mats[short_n].need) short_n++;
    put_num(short_n);
    put("/");
    put_num(mat_count);
    put(" short");
  }
  print_right(RIGHT_X + RIGHT_W - 10, LIST_Y + 8, WHITE, SMALL);

  const u32 cb = rf_colour_blind ? rf_colour_blind() : 0;
  const u32 *pips = pip_colours[cb < 3 ? cb : 0];
  const struct rf_save_more *m = more_data();

  for (u32 row = 0; row < VIEW_ROWS && ui_top + row < n; row++) {
    const u32 k = ui_top + row;
    const s32 y = ROWS_Y + (s32)row * ROW_H;
    if (ui_tab == TAB_ITEMS) {
      draw_entry_icon(h, k, RIGHT_X + 10, y - 1);
      const u32 ready = entry_ready(k);
      reset_line();
      put_cut(entry_name(k), 18);
      if (m && m->wishlist_kind[k] == WL_DECO && m->wishlist_flags[k] > 1) {
        put(" x");
        put_num(m->wishlist_flags[k]);
      }
      print_at(RIGHT_X + 28, y, ready ? WHITE : GREY, SMALL);
      reset_line();
      if (ready) {
        put("READY");
        print_right(RIGHT_X + RIGHT_W - 12, y, GREEN, SMALL);
      } else {
        u32 total = 0;
        const u32 met = entry_progress(k, &total);
        put_num(met);
        put("/");
        put_num(total);
        print_right(RIGHT_X + RIGHT_W - 12, y, AMBER, SMALL);
      }
    } else {
      const struct wl_mat *mat = &mats[k];
      const u32 ok = mat->have >= mat->need;
      rf_call8(rf_item_icon, (u32)h, mat->item, (u32)(RIGHT_X + 10), (u32)(y - 1), ICON, ICON, 0, ALPHA);
      fill_rgb(h, RIGHT_X + 10, y - 1, PIP + 2, PIP + 2, STAR_DARK, ALPHA);
      fill_rgb(h, RIGHT_X + 11, y, PIP, PIP, pips[!ok], ALPHA);
      reset_line();
      put_cut(item_name(mat->item), 19);
      print_at(RIGHT_X + 28, y, ok ? GREY : WHITE, SMALL);
      reset_line();
      put_num(mat->have);
      put("/");
      put_num(mat->need);
      print_right(RIGHT_X + RIGHT_W - 12, y, ok ? GREEN : RED, SMALL);
    }
  }

  /* Scroll bar when more rows than fit. */
  if (n > VIEW_ROWS) {
    const s32 track = VIEW_ROWS * ROW_H, x = RIGHT_X + RIGHT_W - 7;
    s32 thumb = track * VIEW_ROWS / (s32)n;
    if (thumb < 8) thumb = 8;
    fill_rgb(h, x, ROWS_Y - 2, 2, (u32)track, TRACK, ALPHA);
    fill_rgb(h, x, ROWS_Y - 2 + (track - thumb) * (s32)ui_top / (s32)(n - VIEW_ROWS), 2, (u32)thumb,
             THUMB, ALPHA);
  }
}

static void draw_ui(u8 *h) {
  u8 *printer = *rf_printer;
  if (!h || !printer) return;
  ui_drawn_at = ui_frames;
  count_inventory(ui_open == SRC_QUEST);
  build_materials();
  clamp_cursor();

  const u8 gw = printer[PRINTER_GLYPH_W], gh = printer[PRINTER_GLYPH_H], col = printer[PRINTER_COLOUR];
  const u8 hl = h[HUD_LAYER], tl = printer[PRINTER_LAYER];
  h[HUD_LAYER] = SCREEN_LAYER;
  printer[PRINTER_LAYER] = SCREEN_TEXT_LAYER;

  draw_side(RF_RATIO_RIGHT);
  draw_panel(h, rf_tree_title_bar, TITLE_X, 0, TITLE_W, TITLE_H);
  reset_line();
  put("Wishlist");
  print_at(TITLE_X + (TITLE_W - (s32)used * ADVANCE) / 2, 5, WHITE, GLYPH);
  rf_call8(rf_tree_zenny, (u32)h, 0, 0, 0, 0, 0, 0, 0);
  draw_right_list(h);

  draw_side(RF_RATIO_LEFT);
  if (ui_tab == TAB_ITEMS) draw_items_left(h, entry_count());
  else draw_mats_left(h, shown_mats_count());

  /* Bottom help line. */
  const u32 back_x = !rf_confirm_is_cross();
  reset_line();
  put("~B09 Move  ~B04~B05 ");
  put(ui_tab == TAB_ITEMS ? "Materials" : "Items");
  if (ui_tab == TAB_ITEMS) {
    const struct rf_save_more *m = more_data();
    if (m && entry_count()) {
      const u32 kind = m->wishlist_kind[ui_cursor];
      if (kind == WL_DECO) put("  ~B02 Qty");
      else if (kind == WL_MELEE || kind == WL_RANGED) put("  ~B02 Recipe");
    }
    put("  ~B07 Remove");
  } else {
    put(mats_only ? "  ~B07 Show All" : "  ~B07 Missing Only");
  }
  put(back_x ? "  ~B01 Back" : "  ~B00 Back");
  print_at(LEFT_X, HELP_Y, WHITE, SMALL);
  draw_side(RF_RATIO_AUTO);

  printer[PRINTER_GLYPH_W] = gw, printer[PRINTER_GLYPH_H] = gh, printer[PRINTER_COLOUR] = col;
  h[HUD_LAYER] = hl, printer[PRINTER_LAYER] = tl;
}

/* --- Smithy integration: 4th main-menu bar, START pinning, wishlist-first sort, auto-clear. --- */
#define BAR_X 312
#define BAR_Y 32
#define BAR_W 140
#define BAR_H 24
#define BAR_STEP 36
#define MENU1_ROWS 3
#define WISHLIST_ROW 3
#define SMITHY_ROWS_Y 48
#define SMITHY_ROW_H 16
#define SMITHY_PRICE_RIGHT 460

static u8 last_smithy_step;
static u8 last_smithy_screen;
static s32 last_list_count;
static u8 last_list_who;
static u16 last_list_first;
/* Snapshot on confirm to auto-clear/decrement crafted armor, improve targets and decorations. */
static u8 watch_kind;
static u8 watch_armor_kind;
static u8 watch_left;
static u16 watch_id;
static u16 watch_before;
static s32 watch_cursor;

static u32 box_equip_count(u32 eq_type, u32 id) {
  const u8 *slot = save + SAVE_EQUIPMENT;
  u32 n = 0;
  for (u32 k = 0; k < EQUIPMENT_SLOTS; k++, slot += EQUIPMENT_BYTES) {
    if (slot[0] && slot[1] == eq_type && *(const u16 *)(slot + 2) == id) n++;
  }
  return n;
}

static u32 is_armor_create(const u8 *o) {
  return o[SMITHY_TASK] == SMITHY_TASK_RUNNING && o[SMITHY_SCREEN] != SMITHY_DECORATIONS &&
         o[SMITHY_MENU1] == 1 && o[SMITHY_MENU2] == 0 && o[SMITHY_STEP] == SMITHY_STEP_LIST;
}

/*
 * What a weapon improves into. A bowgun's list is its next level and parts, all of the
 * same bowgun: nothing to pin, as it takes no materials.
 */
static u32 is_improve_targets(const u8 *o) {
  if (o[SMITHY_TASK] != SMITHY_TASK_RUNNING || o[SMITHY_SCREEN] == SMITHY_DECORATIONS ||
      o[SMITHY_MENU1] != 0 || o[SMITHY_MENU2] != 1 || o[SMITHY_STEP] != STEP_TARGETS) {
    return 0;
  }
  const u8 *row = *(const u8 **)(o + SMITHY_LIST);
  if (!rf_in_ram_words(row) || *(const s32 *)(o + SMITHY_COUNT) <= 0) return 0;
  return *(const u16 *)(row + L_KIND) != EQUIPMENT_RANGED || has_upgrade_row(1, *(const u16 *)(row + L_ID));
}

static u32 is_deco_create(const u8 *o) {
  return o[SMITHY_TASK] == SMITHY_TASK_RUNNING && o[SMITHY_SCREEN] == SMITHY_DECORATIONS &&
         o[S_DRAWN] == S_DRAWN_LIST && o[SMITHY_MENU2] == 0;
}

static u32 row_wishlisted(const u8 *o, const u8 *row) {
  if (is_armor_create(o)) {
    const u32 entry = *(const u16 *)(row + L_ENTRY);
    if (entry >= ARMOR_ENTRIES) return 0;
    const u8 *ce = rf_new_armor_create + entry * CREATE_BYTES;
    return find_entry(WL_ARMOR, *(const u16 *)(ce + CREATE_ID), ce[0]) >= 0;
  }
  if (is_improve_targets(o)) {
    const u32 eq_kind = *(const u16 *)(row + L_KIND);
    const u32 id = *(const u16 *)(row + L_ID);
    if (eq_kind != EQUIPMENT_MELEE && eq_kind != EQUIPMENT_RANGED) return 0;
    return find_entry(eq_kind == EQUIPMENT_RANGED ? WL_RANGED : WL_MELEE, id, 0) >= 0;
  }
  if (is_deco_create(o)) {
    const u32 item = *(const u16 *)(row + L_ID);
    return find_entry(WL_DECO, item, 0) >= 0;
  }
  return 0;
}

/* Signature of row 0 so list rebuilds (entry, SELECT filter, post-craft) are detected. */
static u16 list_first_key(const u8 *o, const u8 *l) {
  return is_armor_create(o) ? *(const u16 *)(l + L_ENTRY) : *(const u16 *)(l + L_ID);
}

/* Stably moves wishlisted rows to the top of a smithy list (also called by new-gear.c's merge). */
void rf_wishlist_sort_smithy(u8 *o) {
  u8 *l = *(u8 **)(o + SMITHY_LIST);
  const s32 count = *(const s32 *)(o + SMITHY_COUNT);
  if (!rf_in_ram_words(l) || count <= 0 || count > MAX_LIST_ROWS) return;
  if (count > 1) {
    u32 starred = 0;
    for (s32 i = 0; i < count; i++) {
      if (!row_wishlisted(o, l + i * L_BYTES)) continue;
      if ((u32)i != starred) {
        u8 tmp[L_BYTES];
        for (u32 b = 0; b < L_BYTES; b++) tmp[b] = l[i * L_BYTES + b];
        for (s32 j = i; j > (s32)starred; j--) {
          for (u32 b = 0; b < L_BYTES; b++) l[j * L_BYTES + b] = l[(j - 1) * L_BYTES + b];
        }
        for (u32 b = 0; b < L_BYTES; b++) l[starred * L_BYTES + b] = tmp[b];
      }
      starred++;
    }
  }
  last_list_count = count;
  last_list_who = o[S_WHO];
  last_list_first = list_first_key(o, l);
}

/* Checks if the watched craft succeeded; returns 1 and clears the watch when consumed. */
static u32 check_crafted_watch(void) {
  if (!watch_kind || !save) return 0;
  if (watch_kind == WL_DECO) {
    count_inventory(0);
    const u32 now = have_total(watch_id);
    if (now > watch_before) {
      const s32 at = find_entry(WL_DECO, watch_id, 0);
      if (at >= 0) {
        struct rf_save_more *m = more_data();
        const u32 crafted = now - watch_before;
        if (m->wishlist_flags[at] <= crafted) remove_at((u32)at);
        else {
          m->wishlist_flags[at] -= (u8)crafted;
          quest_seeded = 0;
        }
      }
      watch_kind = 0;
      return 1;
    }
    return 0;
  }
  const u32 eq_type = watch_kind == WL_MELEE    ? EQUIPMENT_MELEE
                      : watch_kind == WL_RANGED ? EQUIPMENT_RANGED
                                                : watch_armor_kind;
  if (box_equip_count(eq_type, watch_id) > watch_before) {
    const s32 at = find_entry(watch_kind, watch_id, watch_armor_kind);
    if (at >= 0) remove_at((u32)at);
    watch_kind = 0;
    return 1;
  }
  return 0;
}

static void arm_craft_watch(const u8 *o) {
  const s32 cursor = *(const s32 *)(o + SMITHY_CURSOR);
  const s32 count = *(const s32 *)(o + SMITHY_COUNT);
  const u8 *l = *(const u8 **)(o + SMITHY_LIST);
  if (!rf_in_ram_words(l) || cursor < 0 || cursor >= count) return;
  const u8 *row = l + cursor * L_BYTES;
  if (is_armor_create(o)) {
    const u32 entry = *(const u16 *)(row + L_ENTRY);
    if (entry >= ARMOR_ENTRIES) return;
    const u8 *ce = rf_new_armor_create + entry * CREATE_BYTES;
    const u32 ak = ce[0], id = *(const u16 *)(ce + CREATE_ID);
    if (find_entry(WL_ARMOR, id, ak) < 0) return;
    watch_kind = WL_ARMOR, watch_armor_kind = (u8)ak, watch_id = (u16)id;
    watch_before = (u16)box_equip_count(ak, id);
    watch_left = 0, watch_cursor = cursor;
  } else if (is_improve_targets(o)) {
    const u32 eq_kind = *(const u16 *)(row + L_KIND);
    const u32 id = *(const u16 *)(row + L_ID);
    const u32 wk = eq_kind == EQUIPMENT_RANGED ? WL_RANGED : WL_MELEE;
    if (find_entry(wk, id, 0) < 0) return;
    watch_kind = (u8)wk, watch_armor_kind = 0, watch_id = (u16)id;
    watch_before = (u16)box_equip_count(eq_kind, id);
    watch_left = 0, watch_cursor = cursor;
  } else if (is_deco_create(o)) {
    const u32 item = *(const u16 *)(row + L_ID);
    if (find_entry(WL_DECO, item, 0) < 0) return;
    count_inventory(0);
    watch_kind = WL_DECO, watch_armor_kind = 0, watch_id = (u16)item;
    watch_before = (u16)have_total(item);
    watch_left = 0, watch_cursor = cursor;
  }
}

static void smithy_before_task(u8 *o) {
  if (o[SMITHY_TASK] != SMITHY_TASK_RUNNING) {
    last_smithy_step = last_smithy_screen = 0;
    last_list_count = 0;
    watch_kind = 0;
    return;
  }
  const u32 step = o[SMITHY_STEP], screen = o[SMITHY_SCREEN];
  const u32 on_list = is_armor_create(o) || is_improve_targets(o) || is_deco_create(o);
  if (watch_kind) {
    check_crafted_watch();
    if (watch_kind) {
      if (!on_list) watch_left = 1;
      else if (watch_left || *(const s32 *)(o + SMITHY_CURSOR) != watch_cursor) watch_kind = 0;
    }
  }
  if (step != last_smithy_step || screen != last_smithy_screen) {
    /*
     * Back from "make this?" on No, the list is as it was left: sorting it then would
     * put another piece under the cursor, which the game draws the sample of without
     * having loaded its model. On Yes the game makes the list again, by other steps.
     */
    if (step != STEP_ASK && last_smithy_step != STEP_ASK) last_list_count = 0;
    last_smithy_step = (u8)step;
    last_smithy_screen = (u8)screen;
  }
  const u32 b = rf_call8(rf_tree_trigger, (u32)*rf_tree_pad, 0, 0, 0, 0, 0, 0, 0) & 0xffff;

  /* First menu: add 4th bar "Wishlist" under Weaponcraft, Armorcraft, Decorations. */
  if (screen != SMITHY_DECORATIONS && step == STEP_MENU1) {
    o[SMITHY_ROWS] = MENU1_ROWS + 1;
    if (o[SMITHY_MENU1] == WISHLIST_ROW && (b & rf_confirm_button())) {
      ui_town = o - TOWN_SMITHY;
      rf_call8(rf_tree_sfx, (u32)ui_town, SFX_CONFIRM, 0, 0, 0, 0, 0, 0);
      open_ui(SRC_SMITHY);
      return;
    }
    return;
  }

  /* Create Armor, Improve Weapon targets, or Create Decoration: START pins/unpins. */
  if (on_list) {
    if (b & rf_confirm_button()) arm_craft_watch(o);
    if (!(b & RF_BUTTON_START)) return;
    if (o[SMITHY_SLIDE] != SLID_IN) return;
    watch_kind = 0;
    const s32 cursor = *(const s32 *)(o + SMITHY_CURSOR);
    const s32 count = *(const s32 *)(o + SMITHY_COUNT);
    const u8 *l = *(const u8 **)(o + SMITHY_LIST);
    if (!rf_in_ram_words(l) || cursor < 0 || cursor >= count) return;
    const u8 *row = l + cursor * L_BYTES;
    s32 res = -1;
    if (is_armor_create(o)) {
      const u32 entry = *(const u16 *)(row + L_ENTRY);
      if (entry < ARMOR_ENTRIES) {
        const u8 *ce = rf_new_armor_create + entry * CREATE_BYTES;
        res = toggle_entry(WL_ARMOR, ce[0], *(const u16 *)(ce + CREATE_ID), entry);
      }
    } else if (is_improve_targets(o)) {
      const u32 eq_kind = *(const u16 *)(row + L_KIND);
      const u32 id = *(const u16 *)(row + L_ID);
      if (eq_kind == EQUIPMENT_MELEE || eq_kind == EQUIPMENT_RANGED) {
        res = toggle_entry(eq_kind == EQUIPMENT_RANGED ? WL_RANGED : WL_MELEE, 0, id, 0);
      }
    } else if (is_deco_create(o)) {
      const u32 item = *(const u16 *)(row + L_ID);
      const u32 row_entry = *(const u16 *)(row + L_ENTRY);
      s32 ce = -1;
      if (row_entry < DECO_ENTRIES &&
          *(const u16 *)(rf_wl_deco_create + row_entry * CREATE_BYTES + CREATE_ID) == item) {
        ce = (s32)row_entry;
      } else {
        ce = find_deco_create(item);
      }
      if (ce >= 0) res = toggle_entry(WL_DECO, 1, item, (u32)ce);
    }
    const u32 sfx = res > 0 ? SFX_CONFIRM : res == 0 ? SFX_BACK : SFX_REFUSE;
    rf_call8(rf_tree_sfx, (u32)(o - TOWN_SMITHY), sfx, 0, 0, 0, 0, 0, 0);
  }
}

static void smithy_before_draw(u8 *o) {
  if (o[SMITHY_TASK] != SMITHY_TASK_RUNNING) return;
  if (o[SMITHY_SCREEN] != SMITHY_DECORATIONS && o[SMITHY_STEP] == STEP_MENU1) {
    o[SMITHY_ROWS] = MENU1_ROWS;
  }
  if (is_armor_create(o) || is_deco_create(o)) {
    const u8 *l = *(const u8 **)(o + SMITHY_LIST);
    const s32 count = *(const s32 *)(o + SMITHY_COUNT);
    if (rf_in_ram_words(l) && count > 0 && count <= MAX_LIST_ROWS) {
      const u16 first = list_first_key(o, l);
      if (count != last_list_count || o[S_WHO] != last_list_who || first != last_list_first) {
        rf_wishlist_sort_smithy(o);
      }
    }
  }
}

static void smithy_draw_over(const u8 *o) {
  if (o[SMITHY_TASK] != SMITHY_TASK_RUNNING) return;
  u8 *printer = *rf_printer, *h = *rf_tree_hud;
  if (!printer || !h) return;
  const u8 gw = printer[PRINTER_GLYPH_W], gh = printer[PRINTER_GLYPH_H], col = printer[PRINTER_COLOUR];
  const u8 hl = h[HUD_LAYER], tl = printer[PRINTER_LAYER];
  h[HUD_LAYER] = BADGE_LAYER;
  printer[PRINTER_LAYER] = BADGE_TEXT_LAYER;

  /* 4th bar on the smithy's main menu: Wishlist. */
  if (o[SMITHY_SCREEN] != SMITHY_DECORATIONS && o[SMITHY_STEP] == STEP_MENU1) {
    const s32 y = BAR_Y + WISHLIST_ROW * BAR_STEP;
    rf_call8(rf_tree_title_bar, (u32)h, BAR_X, (u32)y, BAR_W, BAR_H, 0, 0, 0);
    reset_line();
    put("Wishlist");
    print_at(BAR_X + 4, y + 5, WHITE, GLYPH);
    const u32 n = entry_count();
    if (n) {
      rf_wishlist_star(h, BAR_X + BAR_W - 28, y + 8, ALPHA);
      reset_line();
      put_num(n);
      print_right(BAR_X + BAR_W - 6, y + 6, AMBER, SMALL);
    }
  } else if ((is_armor_create(o) || is_improve_targets(o) || is_deco_create(o)) &&
             o[SMITHY_SLIDE] == SLID_IN && !o[S_INFO] && !o[S_INFO_SLIDE]) {
    /* Gold star on each wishlisted row + START hint in the top-left window. */
    const s32 count = *(const s32 *)(o + SMITHY_COUNT);
    const s32 page = *(const s16 *)(o + SMITHY_LIST_PAGE);
    const u8 *l = *(const u8 **)(o + SMITHY_LIST);
    if (rf_in_ram_words(l)) {
      for (s32 r = 0; r < LIST_ROWS; r++) {
        const s32 k = page * LIST_ROWS + r;
        if (k >= count) break;
        const u8 *row = l + k * L_BYTES;
        if (!row_wishlisted(o, row)) continue;
        u32 price = *(const u32 *)(row + L_PRICE), digits = 1;
        while (price >= 10) price /= 10, digits++;
        const s32 x = SMITHY_PRICE_RIGHT - (s32)(digits + 1) * ADVANCE - RF_WISHLIST_STAR_W - 4;
        rf_wishlist_star(h, x, SMITHY_ROWS_Y + r * SMITHY_ROW_H + 3, ALPHA);
      }
    }
    /* Hint clear of Create Armor's "Viewing/△" (y 56..80) and decoration-names' SELECT (y 80). */
    const s32 hint_y = is_deco_create(o) ? 62 : 84;
    reset_line();
    put("~B06 Wishlist");
    print_at(is_deco_create(o) ? 18 : 122, hint_y, WHITE, SMALL);
  }

  printer[PRINTER_GLYPH_W] = gw, printer[PRINTER_GLYPH_H] = gh, printer[PRINTER_COLOUR] = col;
  h[HUD_LAYER] = hl, printer[PRINTER_LAYER] = tl;
}

/* --- Quest HUD pickup / ready toast (RF_HOOK_QUEST_FRAME + RF_HOOK_HUD). --- */
static u8 quest_tick;
static u16 tracked_have[MAX_MATS];
static u32 tracked_ready;
static u16 toast_item;
static u16 toast_have;
static u16 toast_need;
static s16 toast_ready_entry; /* >= 0 if an entry just became craftable */
static u16 toast_timer;

/* Quest HUD toast state. */

static void seed_quest_tracker(void) {
  count_inventory(1);
  build_materials();
  tracked_ready = 0;
  const u32 n = entry_count();
  for (u32 i = 0; i < n; i++) {
    if (entry_ready(i)) tracked_ready |= 1u << i;
  }
  for (u32 k = 0; k < mat_count; k++) tracked_have[k] = mats[k].have;
  quest_seeded = 1;
  quest_tick = 0;
}

static void quest_frame(u8 *arg) {
  (void)arg;
  if (!save) return;
  if (toast_timer) toast_timer--;
  if (!entry_count()) return;
  if (!quest_seeded) {
    seed_quest_tracker();
    return;
  }
  if (++quest_tick < 6) return;
  quest_tick = 0;

  /* Keep a copy of previous counts indexed by item ID via current mats table. */
  u16 prev_items[MAX_MATS];
  u16 prev_vals[MAX_MATS];
  const u32 prev_n = mat_count;
  for (u32 k = 0; k < prev_n; k++) prev_items[k] = mats[k].item, prev_vals[k] = tracked_have[k];

  count_inventory(1);
  build_materials();

  u32 new_ready = 0;
  const u32 n = entry_count();
  for (u32 i = 0; i < n; i++) {
    if (entry_ready(i)) new_ready |= 1u << i;
  }
  const u32 gained_ready = new_ready & ~tracked_ready;
  tracked_ready = new_ready;

  for (u32 k = 0; k < mat_count; k++) {
    u32 old_have = mats[k].have;
    for (u32 j = 0; j < prev_n; j++) {
      if (prev_items[j] == mats[k].item) {
        old_have = prev_vals[j];
        break;
      }
    }
    tracked_have[k] = mats[k].have;
    if (mats[k].have > old_have && old_have < mats[k].need) {
      toast_item = mats[k].item;
      toast_have = mats[k].have;
      toast_need = mats[k].need;
      toast_ready_entry = -1;
      if (gained_ready) {
        for (u32 i = 0; i < n; i++) {
          if ((gained_ready >> i) & 1) {
            toast_ready_entry = (s16)i;
            break;
          }
        }
      }
      toast_timer = TOAST_FRAMES;
    }
  }
}

static void draw_toast(u8 *h) {
  if (!toast_timer || !toast_item || ui_open) return;
  if (h[HUD_OFF_NOW] || (*(const u32 *)(h + HUD_FLAGS) & HUD_HIDDEN)) return;
  u8 *printer = *rf_printer;
  if (!printer) return;
  const u32 hgt = toast_ready_entry >= 0 ? TOAST_H : 24;
  const rf_rect r = {TOAST_X, TOAST_Y, TOAST_W, (u16)hgt, SMALL, SMALL, WHITE, 0, TOAST_X + 8,
                     TOAST_Y + 6, 14, {0}};
  rf_draw_window(h, &r, 0, 0xe8);
  rf_wishlist_star(h, TOAST_X + 8, TOAST_Y + 8, ALPHA);

  const u8 gw = printer[PRINTER_GLYPH_W], gh = printer[PRINTER_GLYPH_H], col = printer[PRINTER_COLOUR];
  reset_line();
  put_cut(item_name(toast_item), 20);
  print_at(TOAST_X + 20, TOAST_Y + 6, WHITE, SMALL);
  reset_line();
  put_num(toast_have);
  put("/");
  put_num(toast_need);
  print_right(TOAST_X + TOAST_W - 8, TOAST_Y + 6, toast_have >= toast_need ? GREEN : AMBER, SMALL);

  if (toast_ready_entry >= 0) {
    reset_line();
    put("Ready: ");
    put_cut(entry_name((u32)toast_ready_entry), 24);
    print_at(TOAST_X + 10, TOAST_Y + 22, BRIGHT_YELLOW, SMALL);
  }
  printer[PRINTER_GLYPH_W] = gw, printer[PRINTER_GLYPH_H] = gh, printer[PRINTER_COLOUR] = col;
}

/* --- Quest Reward screen star pips & hover box (called from reward-colors.c). --- */
/* Placed under the "Time Remaining" box (y 100..124) on the left, clear of the menu and grid. */
#define RW_BOX_X 8
#define RW_BOX_Y 134
#define RW_BOX_W 168
#define RW_BOX_H 24

static const rf_rect rw_box_rect = {
    RW_BOX_X, RW_BOX_Y, RW_BOX_W, RW_BOX_H, SMALL, SMALL, WHITE, 0, RW_BOX_X + 8, RW_BOX_Y + 6, 14,
    {0},
};

void rf_wishlist_draw_rewards(u8 *h, const u16 *box, s32 hovered, u32 alpha) {
  if (!save || !h || !box || !entry_count()) return;
  count_inventory(1);
  build_materials();
  if (!mat_count) return;

  for (u32 k = 0; k < RW_SLOTS; k++) {
    const u32 it = box[k * 2];
    if (!it) continue;
    const s32 mi = find_mat(it);
    if (mi < 0 || mats[mi].have >= mats[mi].need) continue;
    const s32 x = RW_GRID_X + (s32)(k % 8) * RW_STEP_X + RW_CELL - 8;
    const s32 y = RW_GRID_Y + (s32)(k / 8) * RW_STEP_Y + 1;
    rf_wishlist_star(h, x, y, alpha);
  }

  const u32 state = h[HUD_STATE];
  if (hovered < 0 || hovered >= RW_SLOTS || state < RW_STATE_TAKE || state > RW_STATE_SWAP) return;
  const u32 it = box[hovered * 2];
  if (!it) return;
  const s32 mi = find_mat(it);
  if (mi < 0) return;

  rf_draw_window(h, &rw_box_rect, 0, alpha);
  rf_wishlist_star(h, RW_BOX_X + 8, RW_BOX_Y + 8, alpha);
  u8 *printer = *rf_printer;
  if (!printer) return;
  const u8 gw = printer[PRINTER_GLYPH_W], gh = printer[PRINTER_GLYPH_H], col = printer[PRINTER_COLOUR];
  const u32 have = mats[mi].have, need = mats[mi].need;
  const s32 raw_take = (s16)box[hovered * 2 + 1];
  const u32 take = raw_take > 0 ? (u32)raw_take : 0;
  reset_line();
  put("Wishlist: ");
  put_num(have);
  if (have < need && take) {
    put("+");
    put_num(take);
  }
  put("/");
  put_num(need);
  print_at(RW_BOX_X + 20, RW_BOX_Y + 6, have + take >= need ? GREEN : AMBER, SMALL);
  printer[PRINTER_GLYPH_W] = gw, printer[PRINTER_GLYPH_H] = gh, printer[PRINTER_COLOUR] = col;
}

/* --- Hooks: pad, quest HUD, town HUD and smithy calls. --- */
#define CTRL_STICK 8

static void pad_hook(u8 *ctrl) {
  const int town = !rf_game_task_loaded();
  ui_frames++;
  if (town) {
    quest_seeded = 0;
    toast_timer = 0;
    toast_item = 0;
  }
  if (!ctrl) return;
  u32 *buttons = (u32 *)(ctrl + CTRL_BUTTONS);
  const u16 now = (u16)*buttons;
  const u16 fresh = (u16)(now & ~pad_held);
  pad_held = now;

  if (ui_open && ui_open != SRC_SMITHY && ui_frames - ui_drawn_at > 2) close_ui();
  if (ui_open && ui_open != SRC_SMITHY) pad_pressed |= fresh;
  if (!ui_open && !now) pad_swallow = 0;
  lock_pad(*rf_pad, pad_swallow && town);
  if (!pad_swallow) return;
  *buttons &= ~0xffffu;
  ctrl[CTRL_STICK] = ctrl[CTRL_STICK + 1] = 0x80;
}

static void hud_hook(u8 *h) {
  if (!h || !save) return;
  if (ui_want) open_ui(SRC_QUEST);
  if (ui_open == SRC_QUEST) {
    ui_step(pad_pressed);
    pad_pressed = 0;
    if (ui_open == SRC_QUEST) draw_ui(h);
    return;
  }
  draw_toast(h);
}

static void menu_hook(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (!save) return;

  /* Town HUD layer-11 draw: Wishlist opened from Village START menu Page 3.
   * Shared with hunt-stats.c and intro.c: skip without touching m->handled when idle,
   * and draw even if an earlier feature already forwarded the call. */
  if (m->game == rf_wl_town_draw) {
    if (!ui_want && ui_open != SRC_TOWN) return;
    if (!m->handled) {
      m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
      m->handled = 1;
    }
    u8 *h = (u8 *)m->args[0];
    const u8 *pad = *rf_pad;
    if (ui_want && pad && !pad[PAD_LOCK]) open_ui(SRC_TOWN);
    if (ui_open == SRC_TOWN) {
      ui_step(pad_pressed);
      pad_pressed = 0;
      if (ui_open == SRC_TOWN) draw_ui(h);
    }
    return;
  }

  if (m->handled) return;

  /* Smithy task and its two draw calls. */
  u8 *o = (u8 *)m->args[0];
  if (!o) return;
  if (m->game == rf_tree_smithy || m->game == rf_tree_draw || m->game == rf_tree_draw_over) {
    if (ui_open == SRC_SMITHY) {
      m->handled = 1;
      m->result = 0;
      if (m->game == rf_tree_smithy) {
        const u32 b = rf_call8(rf_tree_trigger, (u32)*rf_tree_pad, 0, 0, 0, 0, 0, 0, 0) & 0xffff;
        ui_step(b);
        if (ui_open == SRC_SMITHY) draw_ui(*rf_tree_hud);
      }
      return;
    }
    /* In the town bank, as the smithy is. */
    if (rf_weapon_tree_open && rf_town_ready() && rf_weapon_tree_open()) return;
    if (rf_weapon_rite_open && rf_weapon_rite_open()) return;
    if (m->game == rf_tree_smithy) {
      smithy_before_task(o);
      if (ui_open == SRC_SMITHY) {
        m->handled = 1;
        m->result = 0;
        draw_ui(*rf_tree_hud);
      }
    } else if (m->game == rf_tree_draw) {
      smithy_before_draw(o);
    } else if (m->game == rf_tree_draw_over) {
      smithy_draw_over(o);
    }
  }
}

static void start_menu_run(void) { ui_want = 1; }
static const struct rf_entry wishlist_entry = {
    "Wishlist",
    "Wishlisted gear and jewels, and\nthe materials they still need.",
    start_menu_run,
};

void rf_wishlist_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  ui_open = SRC_NONE;
  ui_want = 0;
  ui_tab = TAB_ITEMS;
  mats_only = 0;
  ui_cursor = ui_top = 0;
  ui_town = 0;
  ui_frames = ui_drawn_at = 0;
  pad_held = pad_pressed = 0;
  pad_swallow = 0;
  last_smithy_step = last_smithy_screen = 0;
  last_list_count = 0;
  last_list_who = 0;
  last_list_first = 0;
  watch_kind = watch_left = 0;
  watch_cursor = 0;
  quest_seeded = quest_tick = 0;
  toast_item = toast_timer = 0;
  toast_ready_entry = -1;
  rf_on(RF_HOOK_QUEST_FRAME, quest_frame);
  rf_on(RF_HOOK_HUD, hud_hook);
  rf_on(RF_HOOK_PAD, pad_hook);
  rf_on(RF_HOOK_MENU, menu_hook);
  if (rf_add_entry) {
    rf_add_entry(RF_MENU_QUEST, &wishlist_entry);
    rf_add_entry(RF_MENU_VILLAGE, &wishlist_entry);
  }
}
