/*
 * The Item List (setting monsterList.items): a fourth row in the START menu's
 * Reference, in a quest as in the village, that opens a book of every item,
 * as the Blacksmith site's item pages have them (book.h has its look, the
 * Bestiary's): a category's items on the left; on the right the one under the
 * cursor, with the game's own icon, name, description, rarity, carry limit and
 * price, how many the hunter has, and under tabs where it comes from (monsters'
 * drops, quests' rewards, gathering points, shops, gifts, the Veggie Elder's
 * trades, combinations) and what it makes. Only the tabs with something in
 * them show.
 *
 * Up and down pick an item, left and right a category, L and R a tab. Confirm
 * goes to the tab's rows: up and down go through them, and confirm on an
 * item's opens its page. Left and right go a screenful, or under Combo pick
 * one of a row's two items. Back goes back a page, then to the list, then to
 * Reference; START closes the menu, as the game does it.
 *
 * It runs on hook 8's calls of Reference's run and draw, two of each (the
 * village's START menu's and the quest's), and of Reference's list window
 * (rf_items_site on). While the game's own list shows it only adds the row;
 * with the row open, which the game has nothing for, it's all ours.
 *
 * What it says comes from rf_items, built by scripts/item-reference-data.ts,
 * which describes its layout; its lines stay on the disc, and the block with
 * the item's is read as its page opens; the gear an item makes is read from the game's
 * own recipes, whose tables are in memory in the village as in a quest.
 *
 * The printer keeps 128 runs of text a layer a frame (book.h): every row is
 * one line of text, padded to its columns.
 */
/* @small: a screen of its own */
#include "rf.h"
#include "book.h"
#include "disc-page.h"

/* Found per disc (src/patches/item-list.ts). */
extern const u8 rf_items[];           /* the table, */
extern const u8 rf_items_lines[];     /* and where its blocks of lines start in the blob's file (disc-page.h) */
extern const u8 rf_items_site[];      /* hook 8's first of our calls: run, run, draw, draw, list */
extern const u8 rf_items_values[];    /* the game's item table */
extern const u8 rf_items_armor[];     /* the create entries: armor's, */
extern const u8 rf_items_weapons[];   /* weapons', the melee ones first, */
extern const u8 rf_items_jewels[];    /* and decorations' */
extern const u8 rf_items_melee_upgrades[];
extern const u8 rf_items_ranged_upgrades[];
extern const u8 rf_items_ranged_values[]; /* the ranged weapons' records, by ID */
extern const u8 rf_items_model_type[];    /* a model's weapon class, a byte each */
extern const rf_rect rf_help_rect[];  /* the help bar's window rect */
/* The game's names, name(_, id), and the items' descriptions. */
extern const u8 rf_items_name[], rf_items_about[], rf_items_melee_name[], rf_items_ranged_name[];
extern const u8 rf_items_head_name[], rf_items_chest_name[], rf_items_arms_name[],
    rf_items_waist_name[], rf_items_legs_name[];

#define SITE_RUN 0 /* and 1 */
#define SITE_DRAW 2 /* and 3 */
#define SITE_LIST 4
#define SITES 5
/* Reference's, in the menu's object. */
#define REFERENCE_OPEN HUD_PAGE /* u8: 1 with a row open */
#define REFERENCE_ROW (HUD_PAGE + 1)
#define OUR_ROW 3
#define NO_MESSAGE 0xffff

/* --- The table: must match scripts/item-reference-data.ts. --- */
#define LINE_BYTES 6
#define BLOCK_BYTES 8190
#define MAX_RANGES 4
struct header {
  u16 items, categories, blocks, zero;
  u32 item_index, block_index, strings;
};
struct category {
  u16 name, ranges;
  u16 range[MAX_RANGES][2];
};
struct block {
  u32 at, first, check; /* `at` from rf_items_lines */
};
_Static_assert(sizeof(struct header) == 20, "header");
_Static_assert(sizeof(struct category) == 20, "category");
_Static_assert(sizeof(struct block) == 12, "block");
#define MARK_TAB 0xfc
#define MARK_POINTS 0xfd
#define MARK_NOTE 0xfe
#define MARK_HEADING 0xff
#define AMOUNT_NAME_ITEM 0x80
#define AMOUNT_DETAIL_ITEM 0x40
#define AMOUNT_MASK 0x3f
#define UNLIMITED 31
#define SECRET_BIT 15

static const struct header *head(void) { return (const struct header *)rf_items; }
static const struct category *category(u32 k) {
  return (const struct category *)(rf_items + sizeof(struct header)) + k;
}
static const char *str(u32 offset) { return (const char *)rf_items + head()->strings + offset; }

/* The tabs: the table's, then ours. */
enum { MONSTERS, QUESTS, GATHER, SHOPS, GIFTS, TRADES, COMBINE, USES, TABS };
static const char *const tab_names[TABS] = {"Monsters", "Quests", "Gather",  "Shops",
                                            "Gifts",    "Trades", "Combo", "Uses"};
/* Where each tab's second column starts (DETAIL_AT). */
static const u8 detail_at[TABS] = {21, 28, 24, 22, 28, 20, 20, 20};

/* --- The game's records. --- */
#define ITEM_RARITY 2 /* from 0 */
#define ITEM_PRICE 12
#define CREATE_BYTES 26
#define CREATE_KIND 0
#define CREATE_ID 2
#define CREATE_MATERIALS 4
#define UPGRADE_BYTES 28
#define ARMOR_CREATES 2156
#define MELEE_CREATES 511
#define RANGED_CREATES 305
#define JEWEL_CREATES 192
#define MELEE_WEAPONS 1150
#define RANGED_WEAPONS 354

static u8 *save;

/* --- The list. --- */
static u32 open;     /* our row is */
static u32 cat, at;  /* the category, and the item in it */
static u32 list_top; /* the list's first row shown */
static u32 item;     /* the page's item: the one at `at` */

static u32 count_in(u32 c) {
  u32 n = 0;
  for (u32 k = 0; k < category(c)->ranges; k++) {
    n += category(c)->range[k][1] - category(c)->range[k][0] + 1u;
  }
  return n;
}
static u32 item_at(u32 c, u32 n) {
  for (u32 k = 0; k < category(c)->ranges; k++) {
    const u16 *r = category(c)->range[k];
    const u32 size = r[1] - r[0] + 1u;
    if (n < size) return r[0] + n;
    n -= size;
  }
  return category(c)->range[0][0];
}

/* --- The page: its item's lines, unpacked, and the gear it makes. --- */
struct line_t {
  u16 name, detail;
  u8 chance, amount;
};
_Static_assert(sizeof(struct line_t) == LINE_BYTES, "line");
static u8 lines[BLOCK_BYTES] __attribute__((aligned(4)));
static u32 unpacked; /* the block in `lines`, from 1; 0 for none */
static u32 missing;  /* the item's couldn't be read from the disc: it's tried again */

#define MAX_USES 640
#define USE_UPGRADE 0x1000 /* an upgrade entry's index (the ranged after the melee), else a create entry's */
#define USE_HEADING 0x2000 /* a heading, into use_headings */
#define USE_INDEX 0x0fff
static u16 uses[MAX_USES]; /* create entries count the armor's, the weapons', then the jewels' */
static u32 use_count;
static const char *const use_headings[] = {"Forge weapons", "Upgrade to", "Forge armor", "Decorations"};

static u8 shown[TABS]; /* the page's tabs */
static u32 tab_count;
static u16 tab_first[TABS + 1], tab_last[TABS]; /* each one's lines, in `lines` */
static u32 tab;      /* into shown */
static u32 want;     /* the tab last chosen, kept from item to item */
static u32 owned;

/* Where the reader is in the page: `reading` its rows, the row, and which of the row's two items. */
static u32 reading, row, side, row_top;
#define PAGE_ROWS 11 /* shown at once */
/* The pages gone through, to come back by. */
#define MAX_BACK 16
static struct {
  u16 item, row;
  u8 tab, side;
} trail[MAX_BACK];
static u32 trail_length;
static u32 returning; /* back to the page just off the trail's end: its row, once its lines are read */

static u32 unpack(const u8 *p, const u8 *end) {
  u8 *o = lines, *const stop = lines + BLOCK_BYTES;
  while (p < end && o < stop) {
    const u32 flags = *p++;
    for (u32 bit = 0; bit < 8 && p < end && o < stop; bit++) {
      if (!(flags & (1u << bit))) {
        *o++ = *p++;
        continue;
      }
      const u8 *from = o - ((u32)p[0] | (u32)(p[1] >> 4) << 8) - 1;
      u32 n = (p[1] & 15) + 3u;
      p += 2;
      while (n-- && o < stop) *o++ = *from++;
    }
  }
  return (u32)(o - lines);
}

static u32 has_material(const u8 *materials) {
  const u16 *m = (const u16 *)materials;
  for (u32 k = 0; k < 4; k++) {
    if (m[k * 2] == item) return m[k * 2 + 1];
  }
  return 0;
}
static const u8 *create_entry(u32 k) {
  if (k < ARMOR_CREATES) return rf_items_armor + k * CREATE_BYTES;
  k -= ARMOR_CREATES;
  if (k < MELEE_CREATES + RANGED_CREATES) return rf_items_weapons + k * CREATE_BYTES;
  return rf_items_jewels + (k - MELEE_CREATES - RANGED_CREATES) * CREATE_BYTES;
}
static const u8 *upgrade_entry(u32 k) {
  return k < MELEE_WEAPONS ? rf_items_melee_upgrades + k * UPGRADE_BYTES
                           : rf_items_ranged_upgrades + (k - MELEE_WEAPONS) * UPGRADE_BYTES;
}
/*
 * The game reads no upgrade row of a ranged weapon but a bow's (weapon-tree.c's
 * targets()): what's in a bowgun's may be anything.
 */
#define RANGED_RECORD_BYTES 28
#define MODELS 553
static u32 has_upgrade_row(u32 k) {
  if (k < MELEE_WEAPONS) return 1;
  const u32 model = *(const u16 *)(rf_items_ranged_values + (k - MELEE_WEAPONS) * RANGED_RECORD_BYTES);
  return model < MODELS && rf_items_model_type[model] == BOW;
}
static const char *name_by(const u8 *getter, u32 id) {
  return (const char *)rf_call8(getter, 0, id, 0, 0, 0, 0, 0, 0);
}
static const char *item_name(u32 id) { return name_by(rf_items_name, id); }

/* What a use makes: its kind and ID as the equipment icon has them (kind 0xff an item's), how many of ours, its name. */
#define KIND_ITEM 0xff
struct gear {
  u32 kind, id, amount;
  const char *name;
};
static struct gear gear_of(u32 use) {
  /* Armor's names by the entry's kind: legs, head, chest, arms, waist. */
  static const u8 *const armor[5] = {rf_items_legs_name, rf_items_head_name, rf_items_chest_name,
                              rf_items_arms_name, rf_items_waist_name};
  const u32 k = use & USE_INDEX;
  struct gear g;
  g.name = 0;
  if (use & USE_UPGRADE) {
    const u32 ranged = k >= MELEE_WEAPONS;
    g.kind = ranged ? EQUIPMENT_RANGED : EQUIPMENT_MELEE;
    g.id = ranged ? k - MELEE_WEAPONS : k;
    g.amount = has_material(upgrade_entry(k));
    g.name = name_by(ranged ? rf_items_ranged_name : rf_items_melee_name, g.id);
    return g;
  }
  const u8 *e = create_entry(k);
  g.kind = e[CREATE_KIND];
  g.id = *(const u16 *)(e + CREATE_ID);
  g.amount = has_material(e + CREATE_MATERIALS);
  if (k < ARMOR_CREATES) {
    if (g.kind < 5) g.name = name_by(armor[g.kind], g.id);
  } else if (k < ARMOR_CREATES + MELEE_CREATES) {
    g.kind = EQUIPMENT_MELEE;
    /* The Ancient and Rusted shards' IDs are past the weapons' (weapon-tree.ts). */
    if (g.id < MELEE_WEAPONS) g.name = name_by(rf_items_melee_name, g.id);
  } else if (k < ARMOR_CREATES + MELEE_CREATES + RANGED_CREATES) {
    g.kind = EQUIPMENT_RANGED;
    if (g.id < RANGED_WEAPONS) g.name = name_by(rf_items_ranged_name, g.id);
  } else {
    g.kind = KIND_ITEM; /* a decoration's ID is its item's */
    if (g.id < head()->items) g.name = item_name(g.id);
  }
  return g;
}
/* Whether the disc has it: what it doesn't, such as the Japanese collaborations on the EU's, it names "dummy". */
static u32 real(const char *name) {
  return name && *name && !((name[0] | 0x20) == 'd' && name[1] == 'u' && name[2] == 'm' &&
                            name[3] == 'm' && name[4] == 'y');
}

static void find_uses(u32 heading, u32 flag, u32 from, u32 to) {
  u32 headed = 0;
  for (u32 k = from; k < to && use_count + 2 <= MAX_USES; k++) {
    if (flag && !has_upgrade_row(k)) continue;
    if (!has_material(flag ? upgrade_entry(k) : create_entry(k) + CREATE_MATERIALS)) continue;
    if (!real(gear_of(flag | k).name)) continue;
    if (!headed) uses[use_count++] = (u16)(USE_HEADING | heading);
    headed = 1;
    uses[use_count++] = (u16)(flag | k);
  }
}

static void count_slots(const u16 *slot, u32 n) {
  for (; n--; slot += 2) {
    if (slot[0] == item && (s16)slot[1] > 0) owned += slot[1];
  }
}
/* Weak: the pouch in a quest, and in town its slots past the save's 24 (pouch-slots.c). */
__attribute__((weak)) u16 *rf_pouch_live(void);
__attribute__((weak)) u32 rf_pouch_size(void);
__attribute__((weak)) void rf_pouch_home(void);
static void count_owned(void) {
  owned = 0;
  if (!save) return;
  count_slots((const u16 *)(save + SAVE_ITEM_BOX), ITEM_BOX_SLOTS);
  if (rf_game_task_loaded()) {
    /* The save's pouch is as it was at departure until the quest ends. */
    const u16 *w = rf_pouch_live && rf_pouch_size ? rf_pouch_live() : 0;
    if (w) count_slots(w, rf_pouch_size());
    else count_slots((const u16 *)(save + SAVE_LIVE_POUCH), POUCH_SLOTS);
    return;
  }
  if (rf_pouch_live && rf_pouch_size && rf_pouch_home && rf_pouch_size() > POUCH_SLOTS) {
    rf_pouch_home();
    const u16 *w = rf_pouch_live();
    if (w) count_slots(w + POUCH_SLOTS * 2, rf_pouch_size() - POUCH_SLOTS);
  }
  count_slots((const u16 *)(save + SAVE_POUCH), POUCH_SLOTS);
}

/* The open tab's rows: how many, and what row k is. */
static u32 rows(void) {
  if (!tab_count) return 0;
  return shown[tab] == USES ? use_count : (u32)(tab_last[tab] - tab_first[tab]);
}
static const struct line_t *line_at(u32 k) {
  return (const struct line_t *)lines + tab_first[tab] + k;
}
static int is_row(u32 k) {
  if (shown[tab] == USES) return !(uses[k] & USE_HEADING);
  const u32 mark = line_at(k)->chance;
  return mark < MARK_TAB || mark == MARK_POINTS;
}
/* The item a row's side leads to, 0 for none. */
static u32 link_of(u32 k, u32 right) {
  if (k >= rows() || !is_row(k)) return 0;
  if (shown[tab] == USES) {
    const struct gear g = gear_of(uses[k]);
    return g.kind == KIND_ITEM && !right ? g.id : 0;
  }
  const struct line_t *l = line_at(k);
  if (l->chance == MARK_POINTS) return 0;
  if (right) return l->amount & AMOUNT_DETAIL_ITEM ? l->detail : 0;
  return l->amount & AMOUNT_NAME_ITEM ? l->name : 0;
}

/* The next row after k (or before it) that isn't a heading or a note, or k if there's none. */
static u32 next_row(u32 k, s32 dir) {
  const u32 n = rows();
  for (s32 j = (s32)k + dir; j >= 0 && j < (s32)n; j += dir) {
    if (is_row((u32)j)) return (u32)j;
  }
  return k;
}
static void first_row(void) {
  side = row_top = 0;
  row = rows() && !is_row(0) ? next_row(0, 1) : 0;
}

/* Opens the page of the item at the cursor, on the tab last chosen if it has it. */
static void load(void) {
  item = item_at(cat, at);
  count_owned();
  tab_count = use_count = missing = 0;
  const u16 *index = (const u16 *)(rf_items + head()->item_index);
  const u32 first = index[item], last = index[item + 1];
  if (last > first) {
    const struct block *b = (const struct block *)(rf_items + head()->block_index);
    u32 k = 0;
    while (k + 1 < head()->blocks && b[k + 1].first <= first) k++;
    if (unpacked != k + 1) {
      const u32 bytes = b[k + 1].at - b[k].at;
      const u8 *packed = rf_disc_page((u32)rf_items_lines + b[k].at, bytes, b[k].check);
      if (!packed) {
        /* An empty page for now, not one that says nothing gives it. */
        missing = 1;
        first_row();
        return;
      }
      unpack(packed, packed + bytes);
      unpacked = k + 1;
    }
    const struct line_t *l = (const struct line_t *)lines;
    for (u32 j = first - b[k].first; j < last - b[k].first; j++) {
      if (l[j].chance == MARK_TAB && tab_count < TABS) {
        shown[tab_count] = (u8)l[j].name;
        tab_first[tab_count] = (u16)(j + 1);
        tab_last[tab_count++] = (u16)(j + 1);
      } else if (tab_count) {
        tab_last[tab_count - 1] = (u16)(j + 1);
      }
    }
  }
  const u32 weapons = ARMOR_CREATES, jewels = weapons + MELEE_CREATES + RANGED_CREATES;
  find_uses(0, 0, weapons, jewels);
  find_uses(1, USE_UPGRADE, 0, MELEE_WEAPONS + RANGED_WEAPONS);
  find_uses(2, 0, 0, ARMOR_CREATES);
  find_uses(3, 0, jewels, jewels + JEWEL_CREATES);
  if (use_count) shown[tab_count++] = USES;
  tab = 0;
  for (u32 k = 0; k < tab_count; k++) {
    if (shown[k] == want) tab = k;
  }
  first_row();
  if (returning) {
    if (trail[trail_length].row < rows()) row = trail[trail_length].row;
    side = trail[trail_length].side;
    returning = 0;
  }
}

/* Moves the list to an item; 0 if no category has it. */
static int go_to(u32 id) {
  for (u32 c = 0; c < head()->categories; c++) {
    u32 n = 0;
    for (u32 k = 0; k < category(c)->ranges; k++) {
      const u16 *r = category(c)->range[k];
      if (id >= r[0] && id <= r[1]) {
        cat = c;
        at = n + id - r[0];
        load();
        return 1;
      }
      n += r[1] - r[0] + 1u;
    }
  }
  return 0;
}

static void follow(void) {
  const u32 id = link_of(row, side);
  if (!id || id == item) return;
  if (trail_length == MAX_BACK) {
    for (u32 k = 1; k < MAX_BACK; k++) trail[k - 1] = trail[k];
    trail_length--;
  }
  trail[trail_length].item = (u16)item, trail[trail_length].row = (u16)row;
  trail[trail_length].tab = shown[tab], trail[trail_length].side = (u8)side;
  if (!go_to(id)) return;
  trail_length++;
  rf_play_sound(SOUND_CHOOSE);
}
/* Back a page, or from the rows to the list; 0 when there's only Reference to go back to. */
static int go_back(void) {
  if (!reading) return 0;
  rf_play_sound(SOUND_BACK);
  if (!trail_length) {
    reading = returning = 0;
    first_row();
    return 1;
  }
  trail_length--;
  want = trail[trail_length].tab;
  returning = 1;
  go_to(trail[trail_length].item);
  return 1;
}

/* A frame's buttons; 1 to go back to Reference. */
static int press(u32 b) {
  if (b & rf_back_button()) return !go_back();
  if (b & (RF_BUTTON_L | RF_BUTTON_R) && tab_count) {
    tab = (b & RF_BUTTON_R) ? (tab + 1) % tab_count : (tab + tab_count - 1) % tab_count;
    want = shown[tab];
    first_row();
  }
  if (reading) {
    if (b & RF_BUTTON_UP) row = next_row(row, -1);
    if (b & RF_BUTTON_DOWN) row = next_row(row, 1);
    if (shown[tab] != COMBINE) {
      /* A screenful at a time: some have hundreds. */
      for (u32 k = 0; k < PAGE_ROWS - 1; k++) {
        if (b & RF_BUTTON_LEFT) row = next_row(row, -1);
        if (b & RF_BUTTON_RIGHT) row = next_row(row, 1);
      }
    } else if (b & (RF_BUTTON_LEFT | RF_BUTTON_RIGHT)) {
      side = (b & RF_BUTTON_RIGHT) != 0;
    }
    if (side && !link_of(row, 1)) side = 0;
    if (b & rf_confirm_button()) follow();
    return 0;
  }
  const u32 was = item, n = count_in(cat), cats = head()->categories;
  if (b & RF_BUTTON_UP) at = at ? at - 1 : n - 1;
  if (b & RF_BUTTON_DOWN) at = at + 1 < n ? at + 1 : 0;
  if (b & (RF_BUTTON_LEFT | RF_BUTTON_RIGHT)) {
    cat = (b & RF_BUTTON_RIGHT) ? (cat + 1) % cats : (cat + cats - 1) % cats;
    at = list_top = 0;
  }
  if (item_at(cat, at) != was) load();
  if ((b & rf_confirm_button()) && rows()) {
    reading = 1;
    rf_play_sound(SOUND_CHOOSE);
  }
  return 0;
}

/* --- Drawing. --- */
#define LIGHT_GREY 9 /* ~C09 */
#define ICON 12
#define ROW_H 13
#define CATEGORY_Y (LIST_TOP + 1)
#define ITEMS_TOP (LIST_TOP + LIST_ROW + 2)
#define ITEM_ROWS 14
#define ROWS_TOP (PAGE_Y + 94)
#define COLUMNS 46       /* across the page */
#define TEXT_COLUMNS 41  /* up to a row's chance, */
#define AMOUNT_COLUMN 38 /* and its amount */
#define ABOUT_LINES 3
#define ABOUT_COLUMNS 39

static void item_icon(u32 id, s32 x, s32 y, s32 size) {
  rf_call8(rf_item_icon, (u32)hud, id, (u32)x, (u32)y, (u32)size, (u32)size, 0, 0xff);
}

/* The line's width so far: a UTF-8 character of three bytes (kana, a symbol) takes two columns. */
static u32 columns(void) {
  u32 n = 0;
  for (u32 k = 0; k < used; k++) {
    const u8 c = (u8)line[k];
    if ((c & 0xc0) != 0x80) n += c >= 0xe0 ? 2 : 1;
  }
  return n;
}
static void pad_to(u32 column) {
  for (u32 n = columns(); n < column; n++) put(" ");
}
/* `s` with a star drawn for each "*", on a line that's printed at (x, y). */
static void put_starred(const char *s, s32 x, s32 y) {
  char one[2] = {0, 0};
  for (; *s; s++) {
    one[0] = *s == '*' ? ' ' : *s;
    if (*s == '*') {
      if (has_sprites()) hud_sprite(x + (s32)columns() * COL + 1, y + 1, 8, 9, &spr_star);
      else one[0] = '*';
    }
    put(one);
  }
}

static void draw_items(void) {
  draw_panel("Item List");
  const u32 n = count_in(cat);
  number(cat + 1);
  put("/");
  number(head()->categories);
  print(LIST_X + LIST_W - 12 - (s32)used * COL, LIST_Y + 9, TAUPE);
  /* The category, between arrows. */
  const char *name = str(category(cat)->name);
  put("<");
  print(LIST_X + 10, CATEGORY_Y, reading ? GREY : YELLOW);
  put(">");
  print(LIST_X + LIST_W - 18, CATEGORY_Y, reading ? GREY : YELLOW);
  put(name);
  print(LIST_X + (LIST_W - 2 - (s32)rf_columns(name) * COL) / 2, CATEGORY_Y, PEACH);

  if (at < list_top) list_top = at;
  if (at >= list_top + ITEM_ROWS) list_top = at - ITEM_ROWS + 1;
  for (u32 k = list_top; k < n && k < list_top + ITEM_ROWS; k++) {
    const s32 y = ITEMS_TOP + (s32)(k - list_top) * LIST_ROW;
    const u32 id = item_at(cat, k);
    if (k == at) draw_chosen(y);
    item_icon(id, LIST_X + 12, y, ICON);
    put(item_name(id));
    print(LIST_X + 28, y, k == at ? YELLOW : WHITE);
  }
  draw_more(ITEMS_TOP, ITEM_ROWS, list_top > 0, list_top + ITEM_ROWS < n);

  /* What confirm and back do. */
  const int cross = rf_confirm_is_cross();
  const char *does = !reading ? (rows() ? "Look up " : 0) : link_of(row, side) ? "See item " : 0;
  if (does) {
    put(cross ? "~B01" : "~B00");
    put(does);
  }
  put(cross ? "~B00" : "~B01");
  put("Back");
  print(LIST_X + 12, LIST_Y + LIST_H - 14, LIGHT_GREY);
}

/* The game's description, its lines run together and wrapped to the page. */
static void draw_about(s32 x, s32 y) {
  const char *s = name_by(rf_items_about, item);
  if (!s) return;
  const u32 body = has_sprites() ? WHITE : INK;
  /* Japanese has no spaces to wrap at: its own lines, then. */
  const u32 keep = (u8)*s >= 0xe0;
  for (u32 n = 0; n < ABOUT_LINES && *s; n++) {
    while (*s == ' ' || *s == '\n') s++;
    while (*s) {
      /* A word, with the space before it. */
      const u32 before = used;
      if (used) put(" ");
      const char *w = s;
      char one[2] = {0, 0};
      while (*w && *w != '\n' && *w != ' ') {
        if (w[0] == '~' && w[1] == 'C' && w[2] && w[3]) {
          w += 4;
          continue;
        }
        one[0] = *w++;
        put(one);
      }
      if (!keep && before && columns() > ABOUT_COLUMNS) {
        used = before;
        line[used] = 0;
        break;
      }
      s = w;
      const int broken = *s == '\n';
      while (*s == ' ' || *s == '\n') s++;
      if (keep && broken) break;
    }
    print_shadow(x, y + (s32)n * ICON, body);
  }
}

static void draw_header(void) {
  const int spr = has_sprites();
  const u32 label = spr ? PEACH : TAUPE;
  const u8 *v = rf_items_values + item * ITEM_RECORD;
  s32 y = PAGE_Y + 23;
  /* Its icon, on the dark hide the Bestiary's monsters have. */
  if (spr) hud_sprite(PAGE_IN, y + 1, 34, 34, &spr_hide);
  else box(PAGE_IN, y + 1, 34, 34, BAND);
  frame(PAGE_IN, y + 1, 34, 34, 1, 0x3b2c1e);
  item_icon(item, PAGE_IN + 4, y + 5, 26);
  const s32 x = PAGE_IN + 41;
  put(item_name(item));
  print_shadow_in(x, y, spr ? YELLOW : CRIMSON, LARGE);
  put("Rare ");
  number(v[ITEM_RARITY] + 1u);
  print_shadow(PAGE_X + PAGE_W - 10 - (s32)used * COL, y + 1, label);
  draw_about(x, y + 16);

  y = ROWS_TOP - 17;
  if (v[ITEM_CARRY] != ITEM_NO_LIMIT) {
    put("Carry ");
    number(v[ITEM_CARRY]);
    put("   ");
  }
  const u32 price = *(const u32 *)(v + ITEM_PRICE);
  if (price) {
    number(price);
    put("z   ");
  }
  put("Owned ");
  number(owned);
  print_shadow(PAGE_IN, y, label);
  fill(PAGE_IN, ROWS_TOP - 4, PAGE_W - 20, 1, spr ? 0x3b2c1e : PAPER_EDGE, spr ? 0x90 : 0xff);
}

/* "Mining    1,2,5         3 points, 2-8 each": the row but for its chance. */
static void put_points(const struct line_t *l) {
  static const char *const kinds[4] = {"Gathering", "Mining", "Bugs", "Fishing"};
  const u32 spots = (l->amount >> 2) & 31, low = l->detail & 31, high = (l->detail >> 5) & 31;
  put("  ");
  put(kinds[l->amount & 3]);
  pad_to(12);
  u32 any = 0;
  for (u32 k = 0; k <= SECRET_BIT; k++) {
    if (!(l->name & (1u << k))) continue;
    if (any) put(",");
    if (!k) put("Camp");
    else if (k == SECRET_BIT) put("Secret");
    else number(k);
    any = 1;
  }
  if (!spots) return;
  /* Long, then short where the areas leave no room for that. */
  const u32 mark = used, from = columns();
  for (u32 brief = 0; brief < 2; brief++) {
    if (low == UNLIMITED) {
      put(brief ? "no end" : "never runs out");
    } else {
      if (spots > 1) {
        if (brief) put("x");
        number(spots);
        put(brief ? " " : " points, ");
      }
      number(low);
      if (high != low) {
        put("-");
        number(high);
      }
      if (!brief) put(spots > 1 ? " each" : high == 1 ? " time" : " times");
    }
    const u32 width = columns() - from;
    if (from + 1 + width <= TEXT_COLUMNS || brief) {
      /* Moved right, to end where the chance's column starts. */
      const u32 gap = from + 1 + width <= TEXT_COLUMNS ? TEXT_COLUMNS - width - from : 1;
      for (u32 k = 0; k < gap; k++) put(" ");
      for (u32 k = used; k-- > mark + gap;) line[k] = line[k - gap];
      for (u32 k = 0; k < gap; k++) line[mark + k] = ' ';
      return;
    }
    used = mark;
    line[used] = 0;
  }
}

/* The chance's column, in yellow when it's sure. */
static void put_chance(u32 chance) {
  if (!chance) return;
  pad_to(chance >= 100 ? COLUMNS - 4 : chance >= 10 ? COLUMNS - 3 : COLUMNS - 2);
  if (chance >= 100) put(has_sprites() ? C_YELLOW : C_CRIMSON);
  number(chance);
  put("%");
}
static void put_amount(u32 amount, u32 column) {
  if (amount < 2) return;
  pad_to(column);
  put("x");
  number(amount);
}
/* An item in a row: its icon, and its name after it. */
static void put_item(u32 id, s32 x, s32 y, int chosen) {
  const s32 ix = x + (s32)columns() * COL;
  item_icon(id, ix, y, ICON);
  put("   ");
  const u32 from = columns();
  put(item_name(id));
  if (chosen) fill(x + (s32)from * COL, y + ICON - 1, (s32)(columns() - from) * COL, 1, 0xf0d040, 0xff);
}

static void draw_rows(void) {
  const int spr = has_sprites();
  const u32 body = spr ? WHITE : INK, label = spr ? PEACH : TAUPE, note = spr ? WHITE : INK;
  const u32 n = rows();
  if (missing) {
    put("Can't read this page from the disc. If you\npatched it again, restart the game.");
    print_shadow(PAGE_IN, ROWS_TOP + 4, note);
    return;
  }
  if (!n) {
    put("Nothing gives it, and nothing takes it.");
    print_shadow(PAGE_IN, ROWS_TOP + 4, note);
    return;
  }
  /* The row's heading above it shows when it can, and the notes under it. */
  u32 first = row, last = row;
  while (first && !is_row(first - 1) && row - first < 2) first--;
  while (last + 1 < n && !is_row(last + 1) && last - row < 4) last++;
  if (last >= row_top + PAGE_ROWS) row_top = last - PAGE_ROWS + 1;
  if (first < row_top) row_top = first;

  for (u32 k = row_top; k < n && k < row_top + PAGE_ROWS; k++) {
    const s32 y = ROWS_TOP + (s32)(k - row_top) * ROW_H;
    const s32 x = PAGE_IN;
    const int chosen = reading && k == row;
    u32 colour = body;
    if (chosen) {
      fill(PAGE_IN - 4, y - 1, PAGE_W - 12, ROW_H, MENU_SEL, 0xd0);
      fill(PAGE_IN - 4, y - 1, 2, ROW_H, 0xf0d040, 0xff);
    } else if (k & 1) {
      fill(PAGE_IN - 4, y - 1, PAGE_W - 12, ROW_H, spr ? 0x18120c : BAND, spr ? 0x48 : 0xff);
    }
    if (shown[tab] == USES) {
      if (uses[k] & USE_HEADING) {
        put(use_headings[uses[k] & USE_INDEX]);
        colour = label;
      } else {
        const struct gear g = gear_of(uses[k]);
        if (g.kind == KIND_ITEM) {
          put_item(g.id, x, y, chosen);
        } else {
          rf_call9(rf_equipment_icon, (u32)hud, g.kind, g.id, (u32)x, (u32)y, ICON, ICON, 0xff, 0);
          put("   ");
          put(g.name);
        }
        pad_to(g.amount >= 10 ? COLUMNS - 3 : COLUMNS - 2);
        put("x");
        number(g.amount);
      }
      print_shadow(x, y, colour);
      continue;
    }
    const struct line_t *l = line_at(k);
    if (l->chance == MARK_HEADING) {
      put(str(l->name));
      colour = label;
    } else if (l->chance == MARK_NOTE) {
      put("  ");
      put_starred(str(l->name), x, y);
      if (l->detail) {
        put(" ");
        put_starred(str(l->detail), x, y);
      }
      colour = note;
    } else if (l->chance == MARK_POINTS) {
      put_points(l);
      put_chance((u32)(l->detail >> 10) << 1 | l->amount >> 7);
    } else {
      if (l->amount & AMOUNT_NAME_ITEM) put_item(l->name, x, y, chosen && !side);
      else put(str(l->name));
      if (l->detail) {
        pad_to(detail_at[shown[tab]]);
        if (l->amount & AMOUNT_DETAIL_ITEM) put_item(l->detail, x, y, chosen && side);
        else put_starred(str(l->detail), x, y);
      }
      put_amount(l->amount & AMOUNT_MASK, AMOUNT_COLUMN);
      put_chance(l->chance);
    }
    print_shadow(x, y, colour);
  }
  /* Which rows of how many, at the end of the line above them. */
  number(row_top + 1);
  put("-");
  number(row_top + PAGE_ROWS < n ? row_top + PAGE_ROWS : n);
  put("/");
  number(n);
  print_shadow(PAGE_X + PAGE_W - 10 - (s32)used * COL, ROWS_TOP - 17, label);
}

/* The tabs between the L and the R, closer together the more there are; past what fits, those round the open one. */
#define TABS_X (PAGE_X + 28)
#define TABS_W (PAGE_W - 54)
#define TAB_GAP 6 /* the least */
static void draw_page_tabs(void) {
  const char *names[TABS];
  for (u32 k = 0; k < tab_count; k++) names[k] = tab_names[shown[k]];
  s32 width = 0;
  u32 from = 0, count = 0;
  for (;; from++) {
    for (width = 0, count = 0; from + count < tab_count; count++) {
      const s32 w = (s32)rf_columns(names[from + count]) * COL;
      if (width + w + (s32)count * TAB_GAP > TABS_W) break;
      width += w;
    }
    if (tab < from + count || from + count >= tab_count) break;
  }
  s32 gap = count < 2 ? 20 : (TABS_W - width) / (s32)(count - 1);
  if (gap > 20) gap = 20;
  draw_tabs(names + from, count, tab - from, TABS_X + (gap < 12 ? 0 : 4), gap);
}

static void draw(u8 *q) {
  if (!book_open(q)) return;
  draw_items();
  draw_stack();
  draw_page_tabs();
  draw_header();
  draw_rows();
  book_close();
}

/* --- Reference's list, with our row under the game's three. --- */
struct template {
  s16 x, y;
  u8 glyph_w, glyph_h, colour, style;
  u16 columns, rows;
  const u16 *names;
  u32 flags;
};
_Static_assert(sizeof(struct template) == 20, "template");
/* A copy of it word by word (a plain one is a memcpy, which the blob has none of). */
typedef u32 __attribute__((may_alias)) word;

static void draw_list(struct rf_menu *m) {
  struct template t;
  for (u32 k = 0; k < sizeof t / 4; k++) ((word *)&t)[k] = ((const word *)m->args[1])[k];
  /* The window's rows' names stop at 0xFFFF, so it leaves the last one's to us. */
  u16 names[OUR_ROW + 1];
  for (u32 k = 0; k < OUR_ROW; k++) names[k] = t.names[k];
  names[OUR_ROW] = 0xffff;
  t.names = names;
  t.rows = OUR_ROW + 1;
  m->result = (s32)rf_forward(m, m->args[0], (u32)&t, m->args[2], m->args[3]);
  u8 *printer = *rf_printer;
  if (!printer) return;
  const u8 gw = printer[PRINTER_GLYPH_W], gh = printer[PRINTER_GLYPH_H], colour = printer[PRINTER_COLOUR];
  put("Item List");
  /* As the window places its rows (EU 0x0882FA24). */
  print_in(t.x + 8, t.y + 10 + OUR_ROW * (t.glyph_h + 2), t.colour, t.glyph_h);
  printer[PRINTER_GLYPH_W] = gw, printer[PRINTER_GLYPH_H] = gh, printer[PRINTER_COLOUR] = colour;
}

static const char *const help = "Every item, and where to find it.";

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  const u32 site = m->site - (u32)rf_items_site;
  if (m->handled || site >= SITES) return;
  u8 *q = (u8 *)m->args[0];
  m->handled = 1;
  if (site == SITE_LIST) {
    draw_list(m);
    return;
  }
  const int ours = q[REFERENCE_OPEN] == 1 && q[REFERENCE_ROW] == OUR_ROW;
  if (site >= SITE_DRAW) {
    m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
    if (ours) {
      if (open) draw(q);
    } else if (!q[REFERENCE_OPEN] && q[REFERENCE_ROW] == OUR_ROW) {
      rf_draw_window(q, rf_help_rect, help, 0xff);
    }
    return;
  }
  u32 buttons = m->args[1];
  if (ours) {
    if (open && missing) load();
    if (!open) {
      open = 1;
      reading = trail_length = returning = 0;
      load();
    } else if (!(buttons & RF_BUTTON_START) && !press(buttons & 0xffff)) {
      buttons = 0; /* what we've taken isn't the game's to go back on */
    }
  } else {
    open = 0;
  }
  m->result = (s32)rf_forward(m, m->args[0], buttons, m->args[2], m->args[3]);
  /* The game has no help for our row: none of its own, and ours over the list (above). */
  if (!q[REFERENCE_OPEN] && q[REFERENCE_ROW] == OUR_ROW) *(u16 *)(q + HUD_HELP_MESSAGE) = NO_MESSAGE;
}

void rf_item_list_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  open = 0;
  rf_on(RF_HOOK_MENU, menu);
}
