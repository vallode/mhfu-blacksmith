/*
 * Colour-blind mode (mods.colourBlind): writes colours that are easier to tell
 * apart over the game's own, for red-green or blue-yellow colour blindness,
 * and puts the sharpness's letter beside the quest's blade, whose colour is
 * all the game gives. See src/patches/colour-blind.ts, which finds the
 * game's tables and has the colours.
 */
#include "rf.h"

#define CHOICES 3

/* Found and made per disc (src/patches/colour-blind.ts). */
struct row {
  u32 *to;            /* a colour in one of the EBOOT's tables */
  u32 words[CHOICES]; /* what it is in each setting, the disc's own first */
};
extern const struct {
  u32 count;
  struct row rows[];
} rf_colour_rows;
extern u32 rf_colour_text[];           /* the text's table: the printer has a copy */
extern const u32 rf_colour_level_fn[]; /* level(hunter, sharpness), or 0 */
extern u8 *const rf_printer[];         /* the global holding the text printer */
extern const u8 rf_print[];            /* print(printer, x, y, format, ...) */
extern const u8 rf_fill[];             /* fill(hud, x, y, w, h, r, g, b, alpha) */
/* Constant, not an address: the disc's setting + 1. */
extern const u8 rf_colour_blind_mode[];

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

/* Up to 8 letters fit between the menu's arrows. */
static const char *const names[CHOICES] = {"OFF", "RED-GRN", "BLU-YEL"};

u32 rf_colour_blind(void) {
  const struct rf_save_data *d = rf_save_data();
  const u8 chosen = d ? d->colour_blind : 0;
  return chosen && chosen <= CHOICES ? chosen - 1u : (u32)rf_colour_blind_mode - 1u;
}

#define TEXT_COLOURS 32
#define PRINTER_COLOURS 0x168 /* the printer's copy: a word each, red first, no alpha */

static void apply(void) {
  const u32 c = rf_colour_blind();
  u8 *printer = *rf_printer;
  for (u32 k = 0; k < rf_colour_rows.count; k++) {
    const struct row *r = &rf_colour_rows.rows[k];
    const u32 w = r->words[c];
    *r->to = w;
    const u32 code = (u32)(r->to - rf_colour_text);
    if (printer && code < TEXT_COLOURS) {
      ((u32 *)(printer + PRINTER_COLOURS))[code] =
          ((w >> 16) & 0xff) | (w & 0xff00) | ((w & 0xff) << 16);
    }
  }
}

static void set(u32 c) {
  struct rf_save_data *d = rf_save_data();
  if (!d || c >= CHOICES) return;
  d->colour_blind = (u8)(c + 1);
  apply();
}

static const struct rf_setting setting = {
    "Colour-blind mode",
    "Colours for red-green or\nblue-yellow colour blindness\nin sharpness, icons and\ndamage numbers. Sharpness\ngets its letter too.",
    names,
    CHOICES,
    rf_colour_blind,
    set,
};

/* --- The sharpness's letter, between the blade and what some weapons have right of it. --- */

#define HUD_HUNTER 0x530
#define HUD_FLAGS 0x1194 /* u32: 2 hides the gauges, 0x10 the sharpness */
#define HIDDEN 0x12
#define WEAPON_KIND 0x4e9 /* u8: 5 for a Blademaster's */
#define MELEE 5
#define SHARPNESS 0x10f2 /* s16: what's left */
#define LEVELS 7

/* The printer's settings, as damage.c: a Latin letter is half a glyph wide. */
#define GLYPH_W 0x12c
#define GLYPH_H 0x12d
#define COLOUR 0x12e /* the ~C code's number */
#define GLYPH 14
#define WHITE 0

/* The blade is at x 60 to 104, y 32 to 40; a Gunlance's shells and a horn's notes start at 116. */
#define BOX_X 106
#define BOX_Y 30
#define BOX_W 9
#define BOX_H 13

static void draw(u8 *hud) {
  if (!rf_colour_blind() || !rf_colour_level_fn[0]) return;
  if (*(const u32 *)(hud + HUD_FLAGS) & HIDDEN) return;
  u8 *hunter = *(u8 **)(hud + HUD_HUNTER), *printer = *rf_printer;
  if (!hunter || !printer || hunter[WEAPON_KIND] != MELEE) return;
  const u32 level = ((u32(*)(u8 *, s32))rf_colour_level_fn[0])(
                        hunter, *(const s16 *)(hunter + SHARPNESS)) & 0xff;
  if (level >= LEVELS) return;
  char letter[2] = {"ROYGBWP"[level], 0};
  rf_call9(rf_fill, (u32)hud, BOX_X, BOX_Y, BOX_W, BOX_H, 0, 0, 0, 0xb0);
  const u8 w = printer[GLYPH_W], h = printer[GLYPH_H], colour = printer[COLOUR];
  printer[GLYPH_W] = printer[GLYPH_H] = GLYPH;
  printer[COLOUR] = WHITE;
  rf_call8(rf_print, (u32)printer, BOX_X + 1, BOX_Y, (u32) "%s", (u32)letter, 0, 0, 0);
  printer[GLYPH_W] = w;
  printer[GLYPH_H] = h;
  printer[COLOUR] = colour;
}

void rf_colour_blind_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  apply();
  if (rf_add_setting) rf_add_setting(&setting);
  rf_on(RF_HOOK_HUD, draw);
}
