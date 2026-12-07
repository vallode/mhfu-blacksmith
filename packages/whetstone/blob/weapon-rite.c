/*
 * Temper Weapon, at the smithy (smithy.weaponNames): a third row under
 * Weaponcraft, drawn as Improve Weapon was. It lists the weapons with ten
 * notches (weapon-history.c), names one with the game's keyboard, or takes a
 * material it's made from and zenny for a boon (weapon-boon.c). The first time
 * a weapon has ten, the smith says so. The weapon's card then shows the name
 * it was given. See src/patches/weapon-history.ts, which finds the addresses below.
 *
 * It runs on hook 8's calls of the smithy's task and of the two draws that
 * end its frame (the weapon tree's, src/patches/weapon-tree.ts), before the
 * tree's callbacks: while its windows are open it takes all three, so nothing
 * of the smithy runs or is drawn. The row is New Armor's way (new-gear.c): one
 * more row while the task runs, for its cursor, and the game's two for its
 * draw, with the third drawn after. On the card, two calls: one with the piece
 * the card is of, then the one that looks its name up.
 */
#include "weapon-history.h"

extern const u8 rf_tree_smithy[];    /* smithy(object): the smithy's task */
extern const u8 rf_tree_draw[];      /* the first draw that ends its frame */
extern const u8 rf_tree_draw_over[]; /* and the one over it */
extern const u8 rf_tree_title_bar[]; /* title_bar(hud, x, y, w, h): a menu row's bar */
extern const u8 rf_print[];          /* print(printer, x, y, format, ...) */
extern const u8 rf_box[];            /* box(hud, list, title, cursor, alpha, names): a list window */
extern const u8 rf_fill[];           /* fill(hud, x, y, w, h, r, g, b, [sp] a) */
extern const u8 rf_equipment_icon[]; /* equipment_icon(hud, type, id, x, y, w, h, alpha, [sp] dim) */
extern const u8 rf_tree_frame[];     /* frame(hud, x, y, w, h, alpha): a window's frame */
extern const u8 rf_tree_zenny[];     /* zenny(hud): the zenny box, top right */
extern const u8 rf_tree_pages[];     /* pages(hud, x, y, page, pages) */
extern const u8 rf_tree_rarity_colour[]; /* rarity_colour(hud, rarity - 1): the text colour */
extern const u8 rf_tree_material[];  /* material(hud, x, y, item, amount) */
extern const u8 rf_tree_trigger[];   /* trigger(pad): the buttons newly pressed */
extern u8 *const rf_tree_pad[];
extern const u8 rf_tree_sfx[];       /* sfx(town, event) */
extern u8 *const rf_tree_hud[];
extern u8 *const rf_printer[];
extern const u8 rf_keyboard[];       /* keyboard(object, kind, title, text, out, out_chars, lines) */
extern u8 *const rf_keyboard_object[];
extern const u8 rf_keyboard_busy[];
extern const u8 rf_card_piece[];     /* the card's call with its piece as the second argument */
extern const u8 rf_card_name[];      /* equipment_name(object, type, id) */
extern u8 *const rf_card_name_object[];
extern u8 *const rf_talk[];           /* the town's talk, whose message the smithy shows */
extern const u8 rf_smith_check[];     /* check(town, npc, bubble): the smith's, talk or bubble */
extern const u8 rf_smith_mark[];      /* mark(town, npc, bubble): the bubble over an NPC */
extern const u8 rf_card_window[];     /* the card as Equipment Details opens it */
extern const u8 rf_card_list_site[];  /* the site of that list's name lookup */
/*
 * data, per weapon, the Blademasters' then the Gunners': a byte of the boons
 * it can hold, WEAPON_ELEMENT and its raw rarity from bit 3, and the item its
 * boons take, RARE_DROP over it for a rare one (0 for none).
 */
extern const u8 rf_boon_weapons[];
extern const u8 rf_boon_melee[]; /* how many of them are Blademasters' */
extern const u16 rf_boon_materials[];
__attribute__((weak)) extern const u8 rf_menu_confirm[];
__attribute__((weak)) extern const u8 rf_menu_back[];

#define ITEM_BOX 0x3428
#define ITEM_BOX_SLOTS 1000
#define POUCH 0x43c8
#define POUCH_SLOTS 24
#define RARE_DROP 0x8000
#define CHOICES (1 + BOONS)

/* The smithy's object, and the town it's in. */
#define S_TASK 0x20
#define S_STEP 0x21
#define S_SCREEN 0x23
#define S_MENU1 0x24 /* 0 Weaponcraft */
#define S_MENU2 0x25 /* the second menu's cursor */
#define S_ROWS 0x27  /* a menu's rows */
#define TASK_GREETING 1
#define TASK_RUNNING 2
/* The talk: a message is entries of {kind, offset of the text from the first entry}. */
#define TALK_MESSAGE 0x2c /* a header whose second word is the entries, from the bank */
#define TALK_CHARS 0x34
#define TALK_CHOICE 0x38
#define TALK_PAGE 0x3c
#define TALK_PAGES 0x3e
#define TALK_BANK 0x12d8c
#define PAGE_MORE 2
#define PAGE_LAST 0
#define STEP_MENU1 1
#define STEP_MENU2 2
#define EQUIPPED_WEAPON 0x44c0
#define GAME_ROWS 2 /* Create Weapon and Improve Weapon: Temper Weapon is the third */
/* The menus' rows. */
#define BAR_X 312
#define BAR_Y 32
#define BAR_W 140
#define BAR_H 24
#define BAR_STEP 36
#define PRINTER_GLYPH_W 0x12c
#define PRINTER_GLYPH_H 0x12d
#define PRINTER_COLOUR 0x12e
#define SCREEN_DECORATIONS 3
#define SMITHY_OBJECT 0x40

#define HUD_LAYER 0x534
#define TOP_LAYER 13
#define PRINTER_LAYER 0x12f
#define TOP_TEXT_LAYER 4

#define KEYBOARD_LATIN 2
#define KEYBOARD_PARAMS_DATA 0x34
#define KEYBOARD_DATA_RESULT 0x2c
#define KEYBOARD_CHANGED 2
#define NAME_CHARS 12

#define SOUND_MOVE 9
#define SOUND_CHOOSE 0x13
#define SOUND_BACK 0x14
#define SOUND_REFUSED 0x15

/* The layout (480 x 272): two windows on the left, the list on the right. */
#define TITLE_X 220
#define TITLE_W 140
#define TITLE_H 24
#define LEFT_X 8
#define LEFT_W 240
#define LEFT_IN (LEFT_X + 8)
#define ASK_Y 24
#define ASK_H 32
#define HELP_Y 152
#define HELP_H 104
#define LIST_X (LEFT_X + LEFT_W)
#define LIST_W (480 - 8 - LIST_X)
#define LIST_Y 24
#define LIST_H 232
#define LIST_END (LIST_X + LIST_W - 8)
#define ROWS_Y 48
#define ROW_H 16
#define ROWS 8
#define FOOT_Y 184
#define GLYPH 14
#define ADVANCE 7
#define ICON 16
#define WHITE 0
#define YELLOW 5
#define GREY 10
#define RED 19
#define GREEN 20
#define LINE 0x8a7c60
#define ALPHA 0xff

typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h, colour, style;
  s16 text_x, text_y;
  u16 line_height, rows;
  const char *const *names;
  u32 flags;
  u16 bar_x, bar_y, bar_w, bar_h;
  u16 title_x, title_y;
} list;

enum { CLOSED, LIST, CHOOSE, CONFIRM, NAMING };

static u8 *save;
static u32 view;
static u32 cursor; /* in `order`: the weapons that have ten notches */
static u8 order[RECORDS];
static u32 count;
static const u8 *card_piece;
static u32 card_equipped;
/* The chosen weapon's rows: naming it, then a row per boon it can take. */
static u32 choice;
static u32 choices;
static u8 offers[CHOICES]; /* a boon per row after the first */
/* The notches that open each boon, what it costs, and how much of the material. */
static const u16 boon_hunts[BOONS] = {NAMEABLE, NOTCHES_2, NOTCHES_3};
static const u32 boon_price[BOONS] = {5000, 15000, 30000};
static const u8 boon_amount[BOONS] = {3, 5, 8};
static const u8 rare_amount[BOONS] = {1, 2, 3};
static const char *const boon_row[] = {"Name", "Attack Up", "Affinity Up", "Element Up"};
static const char *const boon_text[] = {"", "Attack +4%", "Affinity +15%", "Element +15%"};
static const char *const boon_short[] = {"", "Atk", "Aff", "Elem"};
/* The printer keeps the pointers it's given until the frame is drawn. */
static char line[512];
static u32 used;
static u16 keyboard_title[24];
static u16 keyboard_text[NAME_CHARS + 1];
static u16 keyboard_out[NAME_CHARS + 1];

static weapon_history *data(void) { return (weapon_history *)(save + HISTORY); }
static u32 confirm_button(void) { return rf_menu_confirm ? (u32)rf_menu_confirm : RF_BUTTON_CROSS; }
static u32 back_button(void) { return rf_menu_back ? (u32)rf_menu_back : RF_BUTTON_CIRCLE; }

static void sound(u8 *object, u32 id) {
  rf_call8(rf_tree_sfx, (u32)(object - SMITHY_OBJECT), id, 0, 0, 0, 0, 0, 0);
}

static const u8 *piece_of(const weapon_record *r) {
  return save + BOX + (r->slot - 1u) * SLOT_BYTES;
}

static const char *game_name(const weapon_record *r) {
  const u8 *piece = piece_of(r);
  return (const char *)rf_call8(rf_card_name, (u32)*rf_card_name_object, piece[1],
                                *(const u16 *)(piece + 2), 0, 0, 0, 0, 0);
}

static const char *name_of(const weapon_record *r) {
  return r->name[0] ? r->name : game_name(r);
}

/* The weapons with ten notches, the most first. */
static void sort(void) {
  count = 0;
  for (u32 i = 0; i < RECORDS; i++) {
    const weapon_record *r = &data()->records[i];
    if (!r->slot || r->notches < NAMEABLE) continue;
    u32 at = count++;
    while (at && data()->records[order[at - 1]].notches < r->notches) order[at] = order[at - 1], at--;
    order[at] = (u8)i;
  }
  if (cursor >= count) cursor = count ? count - 1 : 0;
}

static u32 weapon_index(const weapon_record *r) {
  const u8 *piece = piece_of(r);
  return (piece[1] == WEAPON_TYPES ? 0 : (u32)rf_boon_melee) + *(const u16 *)(piece + 2);
}

static u32 weapon_info(const weapon_record *r) { return rf_boon_weapons[weapon_index(r)]; }

static u32 boons_held(const weapon_record *r) {
  u32 n = 0;
  while (n < BOONS && r->boons[n]) n++;
  return n;
}

/* Whether another boon can be offered now: the weapon's rank allows it and its notches do. */
static int boon_open(const weapon_record *r) {
  const u32 n = boons_held(r);
  return n < (weapon_info(r) & 3) && r->notches >= boon_hunts[n];
}

static u32 zenny(void) { return *(const u32 *)(save + RF_SAVE_ZENNY); }

static u16 *pouch(void) { return (u16 *)(save + POUCH); }
static u16 *item_box(void) { return (u16 *)(save + ITEM_BOX); }

static u32 held_in(const u16 *slots, u32 n, u32 id) {
  u32 total = 0;
  for (u32 k = 0; k < n; k++) {
    if (slots[k * 2] == id) total += slots[k * 2 + 1];
  }
  return total;
}

/* The Item Box's and the pouch's, as the material's row counts them. */
static u32 have(u32 id) {
  return held_in(item_box(), ITEM_BOX_SLOTS, id) + held_in(pouch(), POUCH_SLOTS, id);
}

static u32 take_from(u16 *slots, u32 n, u32 id, u32 amount) {
  for (u32 k = 0; k < n && amount; k++) {
    if (slots[k * 2] != id) continue;
    const u32 take = slots[k * 2 + 1] < amount ? slots[k * 2 + 1] : amount;
    amount -= take;
    if (!(slots[k * 2 + 1] -= take)) slots[k * 2] = 0;
  }
  return amount;
}

/* What the weapon's next boon takes, from the Item Box first. */
static u32 material(const weapon_record *r) {
  return rf_boon_materials[weapon_index(r)] & ~RARE_DROP;
}
static u32 amount(const weapon_record *r) {
  const u32 n = boons_held(r);
  return rf_boon_materials[weapon_index(r)] & RARE_DROP ? rare_amount[n] : boon_amount[n];
}

/* Whether the smith can work the next boon now: open, with the material and zenny for it. */
static int affordable(const weapon_record *r) {
  return boon_open(r) && material(r) && have(material(r)) >= amount(r) &&
         zenny() >= boon_price[boons_held(r)];
}

static void find_offers(const weapon_record *r) {
  choices = 1;
  offers[choices++] = BOON_ATTACK;
  offers[choices++] = BOON_AFFINITY;
  if (weapon_info(r) & WEAPON_ELEMENT) offers[choices++] = BOON_ELEMENT;
  offers[0] = 0;
  if (choice >= choices) choice = 0;
}

static void start(void) { used = 0; }
static void put(const char *s) {
  while (*s && used + 1 < sizeof line) line[used++] = *s++;
}
static void number(u32 n) {
  char digits[11];
  u32 k = sizeof digits - 1;
  digits[k] = 0;
  do digits[--k] = (char)('0' + n % 10), n /= 10;
  while (n);
  put(digits + k);
}

/* What's been put since `start`, in one call of the printer, which keeps it. */
static char text_pool[1536];
static u32 pooled;
static void print(u8 *printer, s32 x, s32 y, u32 colour) {
  line[used] = 0;
  if (pooled + used + 1 > sizeof text_pool) pooled = 0;
  char *kept = text_pool + pooled;
  for (u32 k = 0; k <= used; k++) kept[k] = line[k];
  pooled += used + 1;
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = GLYPH;
  printer[PRINTER_COLOUR] = (u8)colour;
  rf_call8(rf_print, (u32)printer, (u32)x, (u32)y, (u32)"%s", (u32)kept, 0, 0, 0);
}
/* `s`, a call of the printer a line. */
static void say_at(u8 *printer, s32 x, s32 y, u32 colour, const char *s) {
  for (;; y += ROW_H) {
    start();
    while (*s && *s != '\n' && used + 1 < sizeof line) line[used++] = *s++;
    print(printer, x, y, colour);
    if (*s++ != '\n') return;
  }
}
/* The line, ending at `right`; ASCII only. */
static void print_right(u8 *printer, s32 right, s32 y, u32 colour) {
  print(printer, right - (s32)used * ADVANCE, y, colour);
}

static void panel(u8 *hud, const u8 *what, u32 x, u32 y, u32 w, u32 h) {
  rf_call8(what, (u32)hud, x, y, w, h, ALPHA, 0, 0);
}

static void weapon_icon(u8 *hud, const weapon_record *r, s32 x, s32 y) {
  const u8 *piece = piece_of(r);
  rf_call9(rf_equipment_icon, (u32)hud, piece[1], *(const u16 *)(piece + 2), (u32)x, (u32)y, ICON,
           ICON, ALPHA, 0);
}

/* The list's window, its title and the cursor's bar on `row` (-1 for none). */
static void list_window(u8 *hud, u32 row) {
  list l;
  l.x = LIST_X, l.y = LIST_Y, l.w = LIST_W, l.h = LIST_H;
  l.glyph_w = l.glyph_h = GLYPH;
  l.colour = 0, l.style = 6;
  l.text_x = LIST_X + 32, l.text_y = ROWS_Y;
  l.line_height = ROW_H, l.rows = ROWS;
  l.names = 0;
  l.flags = 0xcc00c040;
  l.bar_x = LIST_X + 8, l.bar_y = ROWS_Y - 2, l.bar_w = LIST_W - 16, l.bar_h = ROW_H + 2;
  l.title_x = LIST_X + 8, l.title_y = LIST_Y + 8;
  rf_call8(rf_box, (u32)hud, (u32)&l, 0, row, ALPHA, 0, 0, 0);
}

/* The chosen weapon under the list: its icon, name, rarity and boons. */
static void draw_foot(u8 *hud, u8 *printer, const weapon_record *r) {
  rf_call9(rf_fill, (u32)hud, LIST_X + 8, FOOT_Y, LIST_W - 16, 1, LINE >> 16, (LINE >> 8) & 0xff,
           LINE & 0xff, ALPHA);
  const u32 rarity = weapon_info(r) >> 3 & 0xf;
  const u32 tint = rf_call8(rf_tree_rarity_colour, (u32)hud, rarity, 0, 0, 0, 0, 0, 0) & 0xff;
  weapon_icon(hud, r, LIST_X + 8, FOOT_Y + 8);
  say_at(printer, LIST_X + 28, FOOT_Y + 9, tint, name_of(r));
  start();
  put("RARE-");
  number(rarity + 1);
  print_right(printer, LIST_END, FOOT_Y + 28, tint);
  if (r->name[0]) say_at(printer, LIST_X + 8, FOOT_Y + 28, GREY, game_name(r));
  start();
  for (u32 k = 0; k < boons_held(r); k++) {
    put(k ? " " : "");
    put(boon_short[r->boons[k] & 3]);
  }
  print(printer, LIST_X + 8, FOOT_Y + 47, GREEN);
}

static void draw_weapons(u8 *hud, u8 *printer) {
  const u32 first = cursor - cursor % ROWS;
  list_window(hud, count ? cursor - first : (u32)-1);
  say_at(printer, LIST_X + 8, LIST_Y + 8, YELLOW, "Weapons");
  if (!count) return;
  rf_call8(rf_tree_pages, (u32)hud, LIST_END - 54, LIST_Y + 8, cursor / ROWS,
           (count + ROWS - 1) / ROWS, 0, 0, 0);
  for (u32 k = first; k < first + ROWS && k < count; k++) {
    const weapon_record *r = &data()->records[order[k]];
    const s32 y = ROWS_Y + (s32)(k - first) * ROW_H;
    weapon_icon(hud, r, LIST_X + 12, y - 1);
    say_at(printer, LIST_X + 32, y, WHITE, name_of(r));
  }
}

static void draw_choices(u8 *hud, u8 *printer, const weapon_record *r) {
  list_window(hud, choice);
  say_at(printer, LIST_X + 8, LIST_Y + 8, YELLOW, "Tempering");
  const u32 held = boons_held(r);
  for (u32 k = 0; k < choices; k++) {
    const s32 y = ROWS_Y + (s32)k * ROW_H;
    const u32 colour = !k || affordable(r) ? WHITE : GREY;
    say_at(printer, LIST_X + 32, y, colour, boon_row[offers[k]]);
    if (!k || held >= (weapon_info(r) & 3)) continue;
    start();
    number(boon_price[held]);
    put("z");
    print_right(printer, LIST_END, y, colour);
  }
}

/* The window under the question: what the row does, and what it takes. */
static void draw_help(u8 *hud, u8 *printer, const weapon_record *r) {
  const s32 y = HELP_Y + 10;
  if (view == LIST) {
    say_at(printer, LEFT_IN, y, WHITE,
           count ? "A weapon that has seen\nenough hunts can be\nnamed and tempered."
                 : "None of your weapons has\nseen enough hunts yet.");
    return;
  }
  if (!choice) {
    say_at(printer, LEFT_IN, y, WHITE, "Give the weapon a name\nof your own.");
    return;
  }
  const u32 held = boons_held(r);
  if (held >= (weapon_info(r) & 3)) {
    say_at(printer, LEFT_IN, y, GREY, "It holds all the boons\nit can.");
    return;
  }
  say_at(printer, LEFT_IN, y, WHITE, boon_text[offers[choice]]);
  if (r->notches < boon_hunts[held]) {
    say_at(printer, LEFT_IN, y + 2 * ROW_H, GREY, "It needs more hunts\nbefore the next boon.");
    return;
  }
  if (!material(r)) {
    say_at(printer, LEFT_IN, y + 2 * ROW_H, GREY, "There's nothing to\ntemper it with.");
    return;
  }
  say_at(printer, LEFT_IN, y + ROW_H + 4, YELLOW, "Requires");
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = GLYPH;
  printer[PRINTER_COLOUR] = WHITE;
  rf_call8(rf_tree_material, (u32)hud, LEFT_IN, (u32)(y + 2 * ROW_H + 4), material(r), amount(r), 0,
           0, 0);
  if (zenny() < boon_price[held]) {
    say_at(printer, LEFT_IN, y + 4 * ROW_H, RED, "Not enough zenny.");
  } else if (view == CONFIRM) {
    start();
    put(confirm_button() == RF_BUTTON_CROSS ? "~B01 Yes  ~B00 No" : "~B00 Yes  ~B01 No");
    print(printer, LEFT_IN, y + 4 * ROW_H, WHITE);
  }
}

static void draw_windows(u8 *hud, u8 *printer) {
  rf_call8(rf_tree_title_bar, (u32)hud, TITLE_X, 0, TITLE_W, TITLE_H, 0, 0, 0);
  say_at(printer, TITLE_X + (TITLE_W - 13 * ADVANCE) / 2, 5, WHITE, "Temper Weapon");
  rf_call8(rf_tree_zenny, (u32)hud, 0, 0, 0, 0, 0, 0, 0);
  panel(hud, rf_tree_frame, LEFT_X, ASK_Y, LEFT_W, ASK_H);
  say_at(printer, LEFT_IN, ASK_Y + 9, WHITE,
         view == LIST      ? "Temper which weapon?"
         : view == CONFIRM ? "Really? It can't be undone."
                           : "Execute which tempering?");
  panel(hud, rf_tree_frame, LEFT_X, HELP_Y, LEFT_W, HELP_H);
  const weapon_record *r = count ? &data()->records[order[cursor]] : 0;
  if (view == LIST) draw_weapons(hud, printer);
  else if (r) draw_choices(hud, printer, r);
  draw_help(hud, printer, r);
  if (r) draw_foot(hud, printer, r);
}

/* The windows, over the smithy. */
static void draw(void) {
  u8 *hud = *rf_tree_hud, *printer = *rf_printer;
  if (!hud || !printer) return;
  const u8 w = printer[PRINTER_GLYPH_W], h = printer[PRINTER_GLYPH_H];
  const u8 colour = printer[PRINTER_COLOUR];
  const u8 hud_layer = hud[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  if (rf_ratio_middle) rf_ratio_middle();
  hud[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
  pooled = 0;
  sort();
  draw_windows(hud, printer);
  if (rf_ratio_middle_done) rf_ratio_middle_done();
  hud[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
  printer[PRINTER_GLYPH_W] = w, printer[PRINTER_GLYPH_H] = h, printer[PRINTER_COLOUR] = colour;
}

/* The third row, after the game's two. */
static void draw_row(void) {
  u8 *hud = *rf_tree_hud, *printer = *rf_printer;
  if (!hud || !printer) return;
  const u8 w = printer[PRINTER_GLYPH_W], h = printer[PRINTER_GLYPH_H];
  const u8 colour = printer[PRINTER_COLOUR];
  const s32 y = BAR_Y + GAME_ROWS * BAR_STEP;
  rf_call8(rf_tree_title_bar, (u32)hud, BAR_X, (u32)y, BAR_W, BAR_H, 0, 0, 0);
  pooled = 0;
  say_at(printer, BAR_X + 4, y + 5, WHITE, "Temper Weapon");
  printer[PRINTER_GLYPH_W] = w, printer[PRINTER_GLYPH_H] = h, printer[PRINTER_COLOUR] = colour;
}

static void to_ucs2(u16 *out, const char *s, u32 chars) {
  u32 n = 0;
  while (*s && n < chars) {
    const u8 c = (u8)*s++;
    u32 u = c;
    if (c >= 0xe0 && s[0] && s[1]) u = (c & 0xf) << 12 | (s[0] & 0x3f) << 6 | (s[1] & 0x3f), s += 2;
    else if (c >= 0xc0 && s[0]) u = (c & 0x1f) << 6 | (s[0] & 0x3f), s += 1;
    out[n++] = (u16)u;
  }
  out[n] = 0;
}

/*
 * The keyboard's text as the weapon's name: UTF-8, without spaces at either
 * end, or '~' and '%', which the printer would read. Nothing left takes the
 * name off.
 */
static void take_name(char *name, const u16 *text) {
  u32 first = 0, end = 0;
  while (first < NAME_CHARS && text[first] == ' ') first++;
  for (u32 k = first; k < NAME_CHARS && text[k]; k++) {
    if (text[k] != ' ') end = k + 1;
  }
  char *p = name, *const last = name + WEAPON_NAME - 1;
  for (u32 k = first; k < end; k++) {
    const u32 u = text[k];
    const u32 bytes = u < 0x80 ? 1 : u < 0x800 ? 2 : 3;
    if (u < 0x20 || u == '~' || u == '%') continue;
    if (p + bytes > last) break;
    if (bytes == 1) *p++ = (char)u;
    else if (bytes == 2) *p++ = (char)(0xc0 | u >> 6), *p++ = (char)(0x80 | (u & 0x3f));
    else
      *p++ = (char)(0xe0 | u >> 12), *p++ = (char)(0x80 | (u >> 6 & 0x3f)),
      *p++ = (char)(0x80 | (u & 0x3f));
  }
  *p = 0;
}

static int start_naming(const weapon_record *r) {
  u8 *keyboard = *rf_keyboard_object;
  if (!keyboard || keyboard[(u32)rf_keyboard_busy]) return 0;
  to_ucs2(keyboard_title, "Name your weapon", sizeof keyboard_title / 2 - 1);
  to_ucs2(keyboard_text, r->name, NAME_CHARS);
  for (u32 k = 0; k <= NAME_CHARS; k++) keyboard_out[k] = 0;
  rf_call8(rf_keyboard, (u32)keyboard, KEYBOARD_LATIN, (u32)keyboard_title, (u32)keyboard_text,
           (u32)keyboard_out, NAME_CHARS + 1, 1, 0);
  return 1;
}

/* In the chosen weapon's rows, or asking about an offering. */
static void run_weapon(u8 *object, u32 buttons) {
  if (!count) {
    view = LIST;
    return;
  }
  weapon_record *r = &data()->records[order[cursor]];
  if (buttons & back_button()) {
    view = view == CONFIRM ? CHOOSE : LIST;
    sound(object, SOUND_BACK);
    return;
  }
  if (view == CONFIRM) {
    if (!(buttons & confirm_button())) return;
    const u32 held = boons_held(r);
    if (!affordable(r)) {
      sound(object, SOUND_REFUSED);
      return;
    }
    *(u32 *)(save + RF_SAVE_ZENNY) -= boon_price[held];
    const u32 left = take_from(item_box(), ITEM_BOX_SLOTS, material(r), amount(r));
    take_from(pouch(), POUCH_SLOTS, material(r), left);
    r->boons[held] = offers[choice];
    choice = 0;
    view = CHOOSE;
    sound(object, SOUND_CHOOSE);
    return;
  }
  const u32 was = choice;
  if (buttons & RF_BUTTON_UP) choice = choice ? choice - 1 : choices - 1;
  if (buttons & RF_BUTTON_DOWN) choice = choice + 1 < choices ? choice + 1 : 0;
  if (choice != was) sound(object, SOUND_MOVE);
  if (!(buttons & confirm_button())) return;
  if (choice) {
    if (!affordable(r)) {
      sound(object, SOUND_REFUSED);
      return;
    }
    view = CONFIRM;
  } else if (start_naming(r)) {
    view = NAMING;
  } else {
    sound(object, SOUND_REFUSED);
    return;
  }
  sound(object, SOUND_CHOOSE);
}

static void run(u8 *object, u32 buttons) {
  if (view == NAMING) {
    u8 *keyboard = *rf_keyboard_object;
    if (keyboard && keyboard[(u32)rf_keyboard_busy]) return;
    view = CHOOSE;
    const u8 *d = keyboard ? *(u8 **)(keyboard + KEYBOARD_PARAMS_DATA) : 0;
    if (!d || *(const s32 *)(d + KEYBOARD_DATA_RESULT) != KEYBOARD_CHANGED) return;
    sort();
    if (count) take_name(data()->records[order[cursor]].name, keyboard_out);
    return;
  }
  sort();
  if (view == CHOOSE || view == CONFIRM) {
    run_weapon(object, buttons);
    return;
  }
  if (buttons & back_button()) {
    view = CLOSED;
    sound(object, SOUND_BACK);
    return;
  }
  if (!count) return;
  const u32 was = cursor;
  if (buttons & RF_BUTTON_UP) cursor = cursor ? cursor - 1 : count - 1;
  if (buttons & RF_BUTTON_DOWN) cursor = cursor + 1 < count ? cursor + 1 : 0;
  if (cursor != was) sound(object, SOUND_MOVE);
  if (buttons & confirm_button()) {
    choice = 0;
    find_offers(&data()->records[order[cursor]]);
    view = CHOOSE;
    sound(object, SOUND_CHOOSE);
  }
}

static int at_step(const u8 *object, u32 step) {
  return object[S_TASK] == TASK_RUNNING && object[S_SCREEN] != SCREEN_DECORATIONS &&
         object[S_STEP] == step;
}

static int weaponcraft(const u8 *object) {
  return at_step(object, STEP_MENU2) && object[S_MENU1] == 0;
}

/* For weapon-tree.c: Weaponcraft keeps its menu, and Create and Improve open the tree. */
u32 rf_weapon_temper(void) { return 1; }

static int untold(void) {
  if (data()->told) return 0;
  for (u32 i = 0; i < RECORDS; i++) {
    if (data()->records[i].slot && data()->records[i].notches >= NAMEABLE) return 1;
  }
  return 0;
}

/*
 * What the smith says the first time a weapon has ten notches, in the place of
 * their greeting: the talk's own window, a page a press.
 */
static const char *const speech[] = {
    "Hold on a moment!\nThat weapon of yours\nhas seen some\nreal hunting.",
    "Look at the grip.\nIt fits your hand\nnow. A weapon like\nthat deserves\na name.",
    "Choose Weaponcraft,\nthen Temper Weapon,\nand give it one.",
    "Bring me the finest\nstuff it's made of\nand I'll temper it\nfor you, too.",
    "Mind you, only hunts\nfit for the weapon\ncount. A High Rank\nblade learns nothing\nfrom small fry.",
};
#define PAGES (sizeof speech / sizeof *speech)

static struct {
  u32 kind, offset;
} pages[PAGES];
static u32 message[2];
static u32 greeting;     /* the game's message while ours is in its place */
static u8 greeting_pages;

static void say(u8 *talk) {
  for (u32 k = 0; k < PAGES; k++) {
    pages[k].kind = k + 1 < PAGES ? PAGE_MORE : PAGE_LAST;
    pages[k].offset = (u32)speech[k] - (u32)pages;
  }
  message[0] = 0;
  message[1] = (u32)pages - *(const u32 *)(talk + TALK_BANK);
  greeting = *(const u32 *)(talk + TALK_MESSAGE);
  greeting_pages = talk[TALK_PAGES];
  *(u32 *)(talk + TALK_MESSAGE) = (u32)message;
  talk[TALK_PAGES] = PAGES;
  *(u16 *)(talk + TALK_PAGE) = 0;
  *(u16 *)(talk + TALK_CHARS) = 0;
  *(u16 *)(talk + TALK_CHOICE) = 0;
}

/* Each frame of the smithy's task: ours goes in at the greeting, and the game's back after it. */
static void greet(const u8 *object) {
  u8 *talk = *rf_talk;
  if (!talk) return;
  if (object[S_TASK] == TASK_GREETING) {
    if (!greeting && untold()) say(talk);
  } else if (greeting) {
    *(u32 *)(talk + TALK_MESSAGE) = greeting;
    talk[TALK_PAGES] = greeting_pages;
    greeting = 0;
    data()->told = 1;
  }
}

/* The name a card's piece was given: only a box slot's, which is what a record is of. */
static const char *given_name(const u8 *piece) {
  const u32 at = (u32)(piece - (save + BOX));
  if (at >= SLOTS * SLOT_BYTES || at % SLOT_BYTES) return 0;
  const u32 slot = at / SLOT_BYTES;
  for (u32 i = 0; i < RECORDS; i++) {
    const weapon_record *r = &data()->records[i];
    if (r->slot == slot + 1 && r->type == piece[1] && r->name[0]) return r->name;
  }
  return 0;
}

/* The equipped weapon's given name, if it is of this type and ID. */
static const char *equipped_name(u32 type, u32 id) {
  const u32 slot = *(const u16 *)(save + EQUIPPED_WEAPON);
  if (slot >= SLOTS) return 0;
  const u8 *piece = save + BOX + slot * SLOT_BYTES;
  if (!piece[0] || piece[1] != type || *(const u16 *)(piece + 2) != id) return 0;
  return given_name(piece);
}

static void hook(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || !save) return;
  if (m->game == rf_card_window) {
    card_equipped = 1;
    return;
  }
  if (m->game == rf_smith_check) {
    const u32 town = m->args[0], npc = m->args[1], bubble = m->args[2];
    if (!(bubble & 0xff) || !untold()) return;
    m->handled = 1;
    m->result = (s32)rf_call8(m->game, town, npc, bubble, 0, 0, 0, 0, 0);
    rf_call8(rf_smith_mark, town, npc, bubble, 0, 0, 0, 0, 0);
    return;
  }
  if (m->game == rf_card_piece) {
    card_piece = (const u8 *)m->args[1];
    return;
  }
  /* The card's lookup, and the list of what the hunter wears (Equipment Details, Status). */
  if (m->game == rf_card_name) {
    const char *name = 0;
    if (card_piece) {
      /* Equipment Details' card is of a copy of what the hunter wears. */
      name = given_name(card_piece);
      if (!name && card_equipped && (u32)(card_piece - (save + BOX)) >= SLOTS * SLOT_BYTES) {
        name = equipped_name(card_piece[1], *(const u16 *)(card_piece + 2));
      }
    } else if (m->site == (u32)rf_card_list_site) {
      name = equipped_name(m->args[1] & 0xff, m->args[2] & 0xffff);
    }
    card_piece = 0;
    card_equipped = 0;
    if (!name) return;
    m->handled = 1;
    m->result = (s32)name;
    return;
  }
  u8 *object = (u8 *)m->args[0];
  if (!object) return;
  if (m->game == rf_tree_draw || m->game == rf_tree_draw_over) {
    if (!weaponcraft(object)) return;
    if (m->game == rf_tree_draw) object[S_ROWS] = GAME_ROWS;
    if (view != CLOSED) {
      /* Nothing of the menu behind the windows. */
      m->handled = 1;
      m->result = 0;
    } else if (m->game == rf_tree_draw_over) {
      draw_row();
    }
    return;
  }
  if (m->game != rf_tree_smithy) return;
  greet(object);
  /* The windows are over Weaponcraft's menu. */
  const int second = weaponcraft(object);
  if (!second) {
    view = CLOSED;
    return;
  }
  object[S_ROWS] = GAME_ROWS + 1;
  if (view == CLOSED) {
    if (object[S_MENU2] == GAME_ROWS &&
               rf_call8(rf_tree_trigger, (u32)*rf_tree_pad, 0, 0, 0, 0, 0, 0, 0) &
                   confirm_button()) {
      view = LIST;
      cursor = 0;
      sound(object, SOUND_CHOOSE);
    } else {
      return;
    }
  } else {
    run(object, rf_call8(rf_tree_trigger, (u32)*rf_tree_pad, 0, 0, 0, 0, 0, 0, 0));
  }
  /* In place of the smithy's task, on the frame it closes too. */
  m->handled = 1;
  m->result = 0;
  if (view != CLOSED) draw();
}

void rf_weapon_rite_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  view = CLOSED;
  cursor = 0;
  card_piece = 0;
  card_equipped = 0;
  greeting = 0;
  rf_on(RF_HOOK_MENU, hook);
}
