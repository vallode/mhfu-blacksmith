/*
 * Photo mode's gear card: the hunter's name over what they're drawn in, a piece a line with its icon and its dyes, in a lower corner of the
 * picture. Included by photo.c, whose state it reads.
 *
 * A piece is the look's where wardrobe.c draws it, else the one worn
 * (rf_wardrobe_shown); a helmet Hide helmet has taken off isn't listed, nor an
 * empty slot. The IDs are the player record's, which a quest that lends its
 * equipment fills too.
 */

/* The names' getters, name(_, id), by part (wardrobe.ts), and the HUD's icons and fill; weak: 0
 * where not found, and there's no card. */
__attribute__((weak)) extern const u8 rf_wardrobe_legs_name[];
__attribute__((weak)) extern const u8 rf_wardrobe_head_name[];
__attribute__((weak)) extern const u8 rf_wardrobe_chest_name[];
__attribute__((weak)) extern const u8 rf_wardrobe_arms_name[];
__attribute__((weak)) extern const u8 rf_wardrobe_waist_name[];
__attribute__((weak)) extern const u8 rf_wardrobe_melee_name[];
__attribute__((weak)) extern const u8 rf_wardrobe_ranged_name[];
__attribute__((weak)) extern const u8 rf_equipment_icon[];
__attribute__((weak)) extern const u8 rf_fill[];
/* Wardrobe's, Hide helmet's and the smithy's weapon names', where they're on the disc. */
__attribute__((weak)) void rf_wardrobe_shown(u32 p, u32 real, u32 sex, struct shown_piece *out);
__attribute__((weak)) u32 rf_helmet_hidden(void);
__attribute__((weak)) const char *rf_weapon_given_name(u32 type, u32 id);

enum { CARD_OFF, CARD_LEFT, CARD_RIGHT, CARDS };

#define CARD_EDGE 8 /* from the picture's edges */
#define CARD_PAD 8
#define CARD_ICON 14
#define CARD_NAME_X (CARD_ICON + 4)
#define CARD_COLUMNS 23 /* of a piece's name; a longer one is cut */
#define CARD_NAME_BYTES (CARD_COLUMNS * 3 + 24)
#define CARD_SWATCH 8
#define CARD_SWATCHES (4 + 2 * (CARD_SWATCH + 2))
#define CARD_HEAD (LINE + 4) /* the hunter's name, and the line under it */
#define CARD_ALPHA 0xff
#define CARD_RULE 0x8a7748
#define CARD_NAME_CHARS 8
#define CARD_HEAD_PART 1 /* the helmet's place in the parts' order: legs first */

static struct {
  char name[CARD_NAME_BYTES];
  u32 type, id;
  u32 colors[2];
} card[DYE_PIECES];
static char card_name[CARD_NAME_CHARS * 3 + 1];
static const char card_format[] = "%s";
/* The lines, top to bottom, as the Wardrobe lists them; and each part's equipment type. */
static const u8 card_order[DYE_PIECES] = {DYE_WEAPON, 1, 2, 3, 4, 0};
static const u8 card_types[DYE_WEAPON] = {3, 4, 0, 1, 2};

static int has_card(void) {
  return has_panel() && rf_equipment_icon && rf_fill && rf_wardrobe_legs_name && rf_wardrobe_melee_name;
}

static const u8 *card_getter(u32 p, u32 type) {
  switch (p) {
    case 0: return rf_wardrobe_legs_name;
    case 1: return rf_wardrobe_head_name;
    case 2: return rf_wardrobe_chest_name;
    case 3: return rf_wardrobe_arms_name;
    case 4: return rf_wardrobe_waist_name;
  }
  return type == EQUIPMENT_MELEE ? rf_wardrobe_melee_name : rf_wardrobe_ranged_name;
}

/* The card's lines, into `card`; how many. */
static u32 card_lines(void) {
  const u8 *record = save + PLAYERS_FIRST + save[SAVE_HUNTER] * PLAYER_BYTES;
  const int lent = !in_town && (*(const u32 *)(save + SAVE_PLAYERS) & IN_SCHOOL);
  u32 n = 0;
  for (u32 k = 0; k < DYE_PIECES; k++) {
    const u32 p = card_order[k];
    if (p == CARD_HEAD_PART && rf_helmet_hidden && rf_helmet_hidden()) continue;
    const u8 *slot = record + PLAYER_EQUIPMENT + (p == DYE_WEAPON ? 0 : p + 1) * EQUIPMENT_BYTES;
    struct shown_piece piece = {0, {0, 0}};
    if (slot[0]) piece.id = *(const u16 *)(slot + 2) | (p == DYE_WEAPON ? (u32)slot[1] << 12 : 0);
    const u32 real = piece.id;
    if (rf_wardrobe_shown) rf_wardrobe_shown(p, real, record[PLAYER_SEX], &piece);
    if (!piece.id) continue;
    const u32 type = p == DYE_WEAPON ? piece.id >> 12 : card_types[p];
    if (p == DYE_WEAPON && type != EQUIPMENT_MELEE && type != EQUIPMENT_RANGED) continue;
    card[n].type = type;
    card[n].id = p == DYE_WEAPON ? piece.id & 0xfff : piece.id;
    card[n].colors[0] = piece.colors[0], card[n].colors[1] = piece.colors[1];
    /* The name the hunter gave the weapon they hold; a look's has the game's, and one a Training
     * School quest lends, which may be of the same kind. */
    const char *from = 0;
    if (p == DYE_WEAPON && piece.id == real && !lent && rf_weapon_given_name) from = rf_weapon_given_name(type, card[n].id);
    if (!from) from = ((const char *(*)(u8 *, u32))card_getter(p, type))(save, card[n].id);
    if (!from) continue;
    char *to = card[n].name;
    while (*from && to < card[n].name + CARD_NAME_BYTES - 8) {
      for (u32 step = rf_utf8_step(from); step--;) *to++ = *from++;
    }
    rf_fit(card[n].name, to, CARD_COLUMNS);
    n++;
  }
  return n;
}

static void card_print(u8 *printer, u32 x, u32 y, const char *text) {
  rf_call8(rf_print, (u32)printer, x, y, (u32)card_format, (u32)text, 0, 0, 0);
}

static void card_fill(u8 *q, u32 x, u32 y, u32 w, u32 h, u32 rgb) {
  rf_call9(rf_fill, (u32)q, x, y, w, h, rgb >> 16 & 0xff, rgb >> 8 & 0xff, rgb & 0xff, 0xff);
}

static void draw_card(u8 *q) {
  if (!looks.card || !has_card()) return;
  u8 *printer = *rf_printer;
  if (!rf_in_ram_words(printer) || !rf_in_ram_words(q)) return;
  const u32 n = card_lines();
  *rf_put_utf8(card_name, (const u16 *)(save + SAVE_FILE), CARD_NAME_CHARS) = 0;

  /* As wide as its longest line. */
  u32 names = 0, dyed = 0;
  for (u32 k = 0; k < n; k++) {
    const u32 w = rf_columns(card[k].name);
    if (w > names) names = w;
    dyed |= card[k].colors[0] | card[k].colors[1];
  }
  u32 inside = CARD_NAME_X + names * ADVANCE + (dyed ? CARD_SWATCHES : 0);
  const u32 name_w = rf_columns(card_name) * ADVANCE;
  if (inside < name_w) inside = name_w;
  const u32 w = inside + 2 * CARD_PAD, h = CARD_HEAD + n * LINE + 2 * CARD_PAD;

  if (rf_ratio_middle) rf_ratio_middle();
  /*
   * In the corner of the picture inside the Frame's bars, which stretch with the screen: on
   * another ratio, where that corner is before the squash (past the PSP's screen, so below 0
   * too). While the panel shows, clear of it.
   */
  const u32 bar = bar_size[looks.bars], across = looks.bars >= FIRST_PILLARBOX;
  const int on_left = looks.card == CARD_LEFT;
  s32 x = across ? (s32)bar : 0, y = (s32)(SCREEN_H - (across ? 0 : bar));
  if (!on_left) x = SCREEN_W - x;
  if (rf_ratio_out) rf_ratio_out(&x, &y);
  x += on_left ? CARD_EDGE : -(s32)(CARD_EDGE + w);
  y -= (s32)(CARD_EDGE + h);
  if (panel && x + (s32)w > LIST_X - 2) x = LIST_X - 2 - (s32)w;

  const u8 hud_layer = q[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  q[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;

  const rf_rect rect = {(u16)x, (u16)y, (u16)w, (u16)h, GLYPH, GLYPH, 0, 0,
                        (s16)(x + CARD_PAD), (s16)(y + CARD_PAD), LINE, {0}};
  rf_draw_window(q, &rect, 0, CARD_ALPHA);
  const u32 left = (u32)x + CARD_PAD, right = left + inside;
  u32 at = (u32)y + CARD_PAD;
  rf_call8(rf_print, (u32)printer, left, at, (u32)value_format, (u32)card_name, 0, 0, 0);
  card_fill(q, left, at + LINE, inside, 1, CARD_RULE);
  at += CARD_HEAD;
  for (u32 k = 0; k < n; k++, at += LINE) {
    rf_call9(rf_equipment_icon, (u32)q, card[k].type, card[k].id, left, at, CARD_ICON, CARD_ICON, 0xff, 0);
    card_print(printer, left + CARD_NAME_X, at, card[k].name);
    for (u32 side = 0; side < 2; side++) {
      const u32 color = card[k].colors[side];
      if (!color) continue;
      const u32 sx = right - (2 - side) * (CARD_SWATCH + 2) + 2, sy = at + (GLYPH - CARD_SWATCH) / 2;
      card_fill(q, sx - 1, sy - 1, CARD_SWATCH + 2, CARD_SWATCH + 2, 0x100e0c);
      card_fill(q, sx, sy, CARD_SWATCH, CARD_SWATCH, color);
    }
  }

  q[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
  if (rf_ratio_middle_done) rf_ratio_middle_done();
}
