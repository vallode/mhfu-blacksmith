/*
 * New gear (setting smithy.newGear): a yellow "NEW" on what the smithy lists
 * that the hunter hasn't looked at yet, and a list of only that.
 *
 * The game lists a piece to create once the hunter has found each of its
 * key materials, so new materials bring new gear. In the smithy:
 *
 * - The first menu's Weaponcraft (with the weapon tree, which has its own
 *   badges, weapon-tree.c) and Armorcraft rows, Armorcraft's Create Armor
 *   and each part (Helmet to Leggings) have a badge while something there is
 *   new.
 * - The part menu has a sixth row, New Armor: the armor list of every part's
 *   new pieces, its title the part of the piece under the cursor.
 * - In the armor list a new piece has a badge, until the cursor's been on it.
 *
 * A bit per armor create entry in the save says it's been seen; on the first
 * visit, everything listed then is taken as seen.
 *
 * It runs on hook 8's calls of the smithy's task and of the two draws that
 * end its frame, the weapon tree's (src/patches/weapon-tree.ts finds them),
 * before the tree's callbacks: it never takes a call, only changes the
 * smithy's fields before the game reads them, and draws its badges before the
 * second draw, on a HUD layer above the smithy's.
 */
#include "rf.h"
#include "rf-util.h"
#include "smithy-check.h"

/* Found per disc (src/patches/weapon-tree.ts, new-gear.ts). */
extern const u8 rf_tree_smithy[];
extern const u8 rf_tree_draw[];
extern const u8 rf_tree_draw_over[];
extern const u8 rf_tree_trigger[];
extern u8 *const rf_tree_pad[];
extern const u8 rf_tree_sfx[];
extern u8 *const rf_tree_hud[];
extern const u8 rf_tree_list[];      /* list(object): fills the list for the part menu's row */
extern const u8 rf_tree_title_bar[]; /* title_bar(hud, x, y, w, h): a menu row's bar */
extern const u8 rf_new_armor_create[]; /* the armor's create entries, 26 bytes each */
extern const u8 rf_new_armor_flags[];  /* armor_flags(_, piece): who wears it, 1 and 2 the sexes, 4 and 8 Blademaster and Gunner */
extern const u8 rf_new_part_kinds[];   /* the part menu's rows' box kinds */

static u32 call(const void *fn, u32 a, u32 b, u32 c) { return rf_call8(fn, a, b, c, 0, 0, 0, 0, 0); }
static u8 *save;
static struct rf_save_data *data(void) { return (struct rf_save_data *)(save + RF_SAVE_DATA); }

/* The smithy's object (weapon-tree.c's fields). */
#define S_PART 0x26  /* the part menu's row */
#define S_WHO 0x30 /* whose armor: 0 both, 1 Blademaster, 2 Gunner */
#define S_PAGES 0x34
#define S_ITEMS 0x6c /* the list's own room */
#define HUNTER_SEX 0x4e0 /* in what the object's first word points at */
#define STEP_MENU1 1
#define STEP_PARTS 3
#define STEP_SLIDE 4
#define PARTS 5
#define NEW_ROW PARTS /* the sixth */
#define L_BYTES 16
#define L_PRICE 0
#define L_NAME 4
#define L_ENTRY 14
#define LIST_ROWS 8
#define SLID_IN 6
#define S_INFO 0x22       /* □'s info on the list: 1 shown, 2 on its way out */
#define S_INFO_SLIDE 0x38 /* its windows' slide, in frames: 6 when they're in, 0 with no info */

/* The armor's create entries. */
#define ARMOR_ENTRIES 2156
#define CREATE_BYTES 26
_Static_assert(ARMOR_ENTRIES <= sizeof(((struct rf_save_data *)0)->new_armor) * 8, "new_armor is too small");
static const u8 *create(u32 entry) { return rf_new_armor_create + entry * CREATE_BYTES; }

/* --- What the hunter has, for the entries listed only once they can be made. --- */
#define EQUIPMENT_DECORATIONS 0
#define MAX_ITEMS 1280
static u8 counts[MAX_ITEMS];
/*
 * More pouch slots (pouch-slots.c, where linked): the live pouch, whose slots from 24 on are
 * the pouch's past the save's 24, with the town's window at 0 so the save's are its first 24.
 */
__attribute__((weak)) u16 *rf_pouch_live(void);
__attribute__((weak)) u32 rf_pouch_size(void);
__attribute__((weak)) void rf_pouch_home(void);
static void count_slots(const u16 *slot, u32 n) {
  for (; n--; slot += 2) {
    const u32 item = slot[0];
    const s32 amount = (s16)slot[1];
    if (!item || item >= MAX_ITEMS || amount <= 0) continue;
    const u32 sum = counts[item] + (u32)amount;
    counts[item] = (u8)(sum < 0xff ? sum : 0xff);
  }
}
static void count_items(void) {
  for (u32 k = 0; k < MAX_ITEMS; k++) counts[k] = 0;
  count_slots((const u16 *)(save + SAVE_ITEM_BOX), ITEM_BOX_SLOTS);
  count_slots((const u16 *)(save + SAVE_POUCH), POUCH_SLOTS);
  /* The pouch's slots past the save's 24, with the town's window at 0 (the smithy counts them too). */
  if (rf_pouch_live && rf_pouch_size && rf_pouch_home && rf_pouch_size() > POUCH_SLOTS) {
    rf_pouch_home();
    const u16 *w = rf_pouch_live();
    if (w) count_slots(w + POUCH_SLOTS * 2, rf_pouch_size() - POUCH_SLOTS);
  }
}
static u32 enough(u32 entry) {
  const u16 *m = (const u16 *)(create(entry) + 4);
  for (u32 k = 0; k < 4; k++) {
    if (m[k * 2] && (m[k * 2] >= MAX_ITEMS || counts[m[k * 2]] < m[k * 2 + 1])) return 0;
  }
  return 1;
}
/* Whether the list has it. */
static u32 listed(u32 entry) { return smithy_check(create(entry), enough(entry)) != 0; }
static u32 seen(u32 entry) { return entry >= ARMOR_ENTRIES || ((data()->new_armor[entry >> 3] >> (entry & 7)) & 1); }
static void see(u32 entry) {
  if (entry < ARMOR_ENTRIES) data()->new_armor[entry >> 3] |= (u8)(1 << (entry & 7));
}
/* Whose it is, as the list checks: 1 and 2 the sexes, 4 Blademaster's and 8 Gunner's. */
static u32 wearers(u32 entry) {
  u8 piece[12] = {0};
  piece[1] = create(entry)[0];
  *(u16 *)(piece + 2) = *(const u16 *)(create(entry) + 2);
  return call(rf_new_armor_flags, 0, (u32)piece, 0) & 0xff;
}
/* The list's own filter: the hunter's sex, and whose armor it's showing. */
static u32 shown_to(const u8 *object, u32 entry) {
  const u8 *hunter = *(u8 *const *)object;
  const u32 who = object[S_WHO] == 1 ? 4 : object[S_WHO] == 2 ? 8 : 12;
  const u32 w = wearers(entry);
  return (w & who) && hunter && (w & (1u << (hunter[HUNTER_SEX] & 1)));
}
static u32 row_of_kind(u32 kind) {
  for (u32 r = 0; r < PARTS; r++) {
    if (rf_new_part_kinds[r] == kind) return r;
  }
  return PARTS;
}

/* What's new, by part menu row, counted when a menu shows; on the first visit, all taken as seen. */
static u16 new_parts[PARTS];
static u16 new_armor;
static u8 new_weapons;
static void count_new(const u8 *object) {
  const u32 seeding = !(data()->new_seeded & RF_NEW_ARMOR);
  count_items();
  new_armor = 0;
  for (u32 r = 0; r < PARTS; r++) new_parts[r] = 0;
  for (u32 entry = 0; entry < ARMOR_ENTRIES; entry++) {
    if (seen(entry) || !listed(entry)) continue;
    if (seeding) {
      see(entry);
      continue;
    }
    if (!shown_to(object, entry)) continue;
    const u32 r = row_of_kind(create(entry)[0]);
    if (r >= PARTS) continue;
    new_parts[r]++;
    new_armor++;
  }
  data()->new_seeded |= RF_NEW_ARMOR;
  new_weapons = rf_weapon_tree_new ? (u8)rf_weapon_tree_new() : 0;
}

/* --- The New Armor row's list: every part's list, but only what's new. --- */
#define MAX_NEW 256
static u8 merged[MAX_NEW * L_BYTES];
static u8 new_view;  /* the list is New Armor's */
static u8 pending;   /* × on New Armor: the list's to be made at the frame's draw */
static s32 merged_count;
static u16 merged_first;

static u8 *items(u8 *object) { return object + S_ITEMS; }
static u32 entry_at(u8 *object, s32 k) { return *(const u16 *)(*(u8 **)(object + SMITHY_LIST) + k * L_BYTES + L_ENTRY); }

/* The list as New Armor has it, made with the game's own list of each part; 0 if nothing's new. */
static u32 merge(u8 *object) {
  const u8 quiet = object[SMITHY_QUIET];
  object[SMITHY_QUIET] = 1;
  s32 n = 0;
  for (u32 r = 0; r < PARTS; r++) {
    object[S_PART] = (u8)r;
    call(rf_tree_list, (u32)object, 0, 0);
    const s32 count = *(const s32 *)(object + SMITHY_COUNT);
    const u8 *l = items(object);
    for (s32 k = 0; k < count && n < MAX_NEW; k++, l += L_BYTES) {
      if (seen(*(const u16 *)(l + L_ENTRY))) continue;
      for (u32 b = 0; b < L_BYTES; b++) merged[n * L_BYTES + b] = l[b];
      n++;
    }
  }
  object[SMITHY_QUIET] = quiet;
  if (!n) return 0;
  u8 *l = items(object);
  for (u32 b = 0; b < (u32)n * L_BYTES; b++) l[b] = merged[b];
  *(u8 **)(object + SMITHY_LIST) = l;
  *(s32 *)(object + SMITHY_COUNT) = n;
  *(s16 *)(object + S_PAGES) = (s16)((n + LIST_ROWS - 1) / LIST_ROWS);
  *(s32 *)(object + SMITHY_CURSOR) = 0;
  *(s16 *)(object + SMITHY_LIST_PAGE) = 0;
  *(s16 *)(object + SMITHY_LIST_ROW) = 0;
  if (rf_wishlist_sort_smithy) rf_wishlist_sort_smithy(object);
  merged_count = n;
  merged_first = *(const u16 *)(l + L_ENTRY);
  object[S_PART] = (u8)row_of_kind(create(merged_first)[0]);
  return 1;
}

/* --- Input and state, before the smithy's task runs. --- */
static u32 armor_create(const u8 *object) {
  return object[SMITHY_TASK] == SMITHY_TASK_RUNNING && object[SMITHY_SCREEN] != SMITHY_DECORATIONS &&
         object[SMITHY_MENU1] == 1 && object[SMITHY_MENU2] == 0;
}
static u8 last_step;
static s32 last_entry = -1; /* the list's piece under the cursor: seen once it moves off */

static void leave_list(void) {
  if (last_entry >= 0) see((u32)last_entry);
  last_entry = -1;
}

static void before_task(u8 *object) {
  if (object[SMITHY_TASK] != SMITHY_TASK_RUNNING) {
    leave_list();
    new_view = pending = 0;
    last_step = 0;
    return;
  }
  const u32 step = object[SMITHY_STEP];
  if (step != SMITHY_STEP_LIST) leave_list();
  if (step != last_step && step >= STEP_MENU1 && step <= STEP_PARTS) count_new(object);
  last_step = (u8)step;
  if (step != STEP_PARTS || !armor_create(object)) return;
  if (new_view) {
    /* Back from New Armor's list: the cursor on its row, or the last part's once nothing's new. */
    new_view = 0;
    object[S_PART] = new_armor ? NEW_ROW : PARTS - 1;
  }
  object[SMITHY_ROWS] = new_armor ? PARTS + 1 : PARTS;
  if (object[S_PART] != NEW_ROW) return;
  if (!new_armor) {
    object[S_PART] = PARTS - 1;
    return;
  }
  const u32 b = call(rf_tree_trigger, (u32)*rf_tree_pad, 0, 0) & 0xffff;
  const u32 confirm = rf_confirm_button();
  if (b & confirm) {
    /* The game opens Helmet's list; the draw puts New Armor's in its place. */
    object[S_PART] = 0;
    pending = 1;
  }
}

/* --- Before the frame's first draw: the list, and the menu's rows as the game draws them. --- */
static void before_draw(u8 *object) {
  if (object[SMITHY_TASK] != SMITHY_TASK_RUNNING) return;
  const u32 step = object[SMITHY_STEP];
  if (pending && (step == STEP_SLIDE || step == SMITHY_STEP_LIST)) {
    pending = 0;
    new_view = (u8)merge(object);
  }
  if (step == STEP_PARTS && armor_create(object)) object[SMITHY_ROWS] = PARTS;
  if (!new_view || step != SMITHY_STEP_LIST) return;
  /* Made again by the game (after making a piece, or whose armor it shows): New Armor's again. */
  const s32 count = *(const s32 *)(object + SMITHY_COUNT);
  if (count != merged_count || !count || entry_at(object, 0) != merged_first) {
    const s32 cursor = *(const s32 *)(object + SMITHY_CURSOR);
    if (!merge(object)) {
      new_view = 0;
      return;
    }
    if (cursor < merged_count) {
      *(s32 *)(object + SMITHY_CURSOR) = cursor;
      *(s16 *)(object + SMITHY_LIST_PAGE) = (s16)(cursor / LIST_ROWS);
      *(s16 *)(object + SMITHY_LIST_ROW) = (s16)(cursor % LIST_ROWS);
    }
  }
  /* The title is the part of the piece under the cursor. */
  const u32 r = row_of_kind(create(entry_at(object, *(const s32 *)(object + SMITHY_CURSOR)))[0]);
  if (r < PARTS) object[S_PART] = (u8)r;
}

/* --- Drawing, after the smithy's own: badges, and New Armor's row. --- */
#define BADGE_LAYER 12
#define BADGE_TEXT_LAYER 3
#define GLYPH 14
#define BADGE_GLYPH 12
#define BRIGHT_YELLOW 18
#define WHITE 0
#define GREY 10
static u8 *hud;
static void text(s32 x, s32 y, const char *s, u32 colour, u32 size) {
  u8 *printer = *rf_printer;
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = (u8)size;
  printer[PRINTER_COLOUR] = (u8)colour;
  static const char percent_s[] = "%s";
  rf_call8(rf_print, (u32)printer, (u32)x, (u32)y, (u32)percent_s, (u32)s, 0, 0, 0);
}

/* "NEW" in the HUD's bright yellow, in a badge's room (its text a size under the menus'). */
void rf_new_badge(u8 *h, s32 x, s32 y) {
  (void)h;
  text(x + 1, y, "NEW", BRIGHT_YELLOW, BADGE_GLYPH);
}

/* The menus' rows (the game's layout): bars 140 x 24, 36 apart from (312, 32). */
#define BAR_X 312
#define BAR_Y 32
#define BAR_W 140
#define BAR_H 24
#define BAR_STEP 36
static void row_badge(u32 row) {
  rf_new_badge(hud, BAR_X + BAR_W - RF_NEW_BADGE_W - 6, BAR_Y + (s32)row * BAR_STEP + (BAR_H - RF_NEW_BADGE_H) / 2);
}

/*
 * The armor list's rows: 8 from y 48, 16 apart, the name from x 265 and the
 * price right-aligned to x 460, each column 7 wide (a Japanese character's
 * two bytes are two).
 */
#define ROWS_Y 48
#define ROW_H 16
#define NAME_X 265
#define PRICE_RIGHT 460
#define ADVANCE 7
/* Where a row's name ends, from its text. */
static s32 name_end(const u8 *row) {
  const u32 at = *(const u32 *)(row + L_NAME);
  if (!rf_in_ram((const void *)at)) return NAME_X;
  const char *name = (const char *)at;
  s32 n = 0;
  while (n < 64 && name[n]) n++;
  return NAME_X + n * ADVANCE;
}
/* □'s info takes the list's place, so its rows' badges stay off its windows. */
static u32 info_shown(const u8 *object) { return object[S_INFO] || object[S_INFO_SLIDE]; }
static void list_badges(u8 *object) {
  const s32 count = *(const s32 *)(object + SMITHY_COUNT);
  const s32 page = *(const s16 *)(object + SMITHY_LIST_PAGE);
  const u8 *l = *(u8 **)(object + SMITHY_LIST);
  const s32 cursor = *(const s32 *)(object + SMITHY_CURSOR);
  if (cursor >= 0 && cursor < count) {
    const u32 entry = entry_at(object, cursor);
    if ((s32)entry != last_entry) leave_list();
    last_entry = (s32)entry;
  }
  if (info_shown(object)) return;
  for (s32 r = 0; r < LIST_ROWS; r++) {
    const s32 k = page * LIST_ROWS + r;
    if (k >= count) break;
    const u8 *row = l + k * L_BYTES;
    if (seen(*(const u16 *)(row + L_ENTRY))) continue;
    u32 price = *(const u32 *)(row + L_PRICE), digits = 1;
    while (price >= 10) price /= 10, digits++;
    /* Left of the price, or after a long name. */
    s32 x = PRICE_RIGHT - (s32)(digits + 1) * ADVANCE - RF_NEW_BADGE_W - 4;
    if (x < name_end(row) + 2) x = name_end(row) + 2;
    rf_new_badge(hud, x, ROWS_Y + r * ROW_H + 1);
  }
}

static void draw(u8 *object) {
  const u32 step = object[SMITHY_STEP];
  if (object[SMITHY_SCREEN] == SMITHY_DECORATIONS) return;
  if (step == STEP_MENU1) {
    if (new_weapons) row_badge(0);
    if (new_armor) row_badge(1);
  } else if (step == SMITHY_STEP_MENU2) {
    /* Create Weapon (the tree) and Create Armor. */
    if (object[SMITHY_MENU1] == 0 ? new_weapons : new_armor) row_badge(0);
  } else if (step == STEP_PARTS && armor_create(object)) {
    for (u32 r = 0; r < PARTS; r++) {
      if (new_parts[r]) row_badge(r);
    }
    /* New Armor: a sixth row, grey with nothing new. */
    const s32 y = BAR_Y + NEW_ROW * BAR_STEP;
    rf_call8(rf_tree_title_bar, (u32)hud, BAR_X, (u32)y, BAR_W, BAR_H, 0, 0, 0);
    text(BAR_X + 4, y + 5, "New Armor", new_armor ? WHITE : GREY, GLYPH);
    if (new_armor) row_badge(NEW_ROW);
  } else if (step == SMITHY_STEP_LIST && armor_create(object) && object[SMITHY_SLIDE] == SLID_IN) {
    list_badges(object);
  }
}
static void draw_over(u8 *object) {
  if (object[SMITHY_TASK] != SMITHY_TASK_RUNNING) return;
  u8 *printer = *rf_printer;
  hud = *rf_tree_hud;
  if (!printer || !hud) return;
  const u8 gw = printer[PRINTER_GLYPH_W], gh = printer[PRINTER_GLYPH_H], colour = printer[PRINTER_COLOUR];
  const u8 hud_layer = hud[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  hud[HUD_LAYER] = BADGE_LAYER;
  printer[PRINTER_LAYER] = BADGE_TEXT_LAYER;
  draw(object);
  printer[PRINTER_GLYPH_W] = gw, printer[PRINTER_GLYPH_H] = gh, printer[PRINTER_COLOUR] = colour;
  hud[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
}

static void hook(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || !save) return;
  u8 *object = (u8 *)m->args[0];
  if (!object) return;
  if (rf_weapon_tree_open && rf_weapon_tree_open()) {
    last_step = 0; /* counted again once it's closed */
    return;
  }
  if (m->game == rf_tree_smithy) before_task(object);
  else if (m->game == rf_tree_draw) before_draw(object);
  else if (m->game == rf_tree_draw_over) draw_over(object);
}

void rf_new_gear_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  new_view = pending = 0;
  last_step = 0;
  last_entry = -1;
  rf_on(RF_HOOK_MENU, hook);
}
