/*
 * Damage mitigation, on every disc: the first page of Status
 * in the START menu says under Defense how much of a hit's damage it takes
 * off, as "DMG Mit : 78.9%". See src/patches/mitigation.ts, which finds the
 * addresses below on each disc and puts the hook in.
 *
 * The page's one call of `weapon(hud, x, y, hunter + 0x4E8)`, its Weapon row's
 * value, goes through the menu hook's stub (known by its `game`): it has the
 * hunter, and where the page's second row is. This makes the call, then prints
 * in the empty row under Defense, with the page's own print, colours and
 * glyph sizes.
 *
 * The game takes `damage * d / (d + 80)` off a monster's hit, with `d` half
 * the defense Status shows and at least 1. So defense takes off
 * defense / (defense + 160), before the hunter's elemental resistance.
 */
#include "rf.h"

/* Found per disc (src/patches/mitigation.ts). */
extern u8 *const rf_status_printer[]; /* the global holding the text printer */
extern const u8 rf_status_print[];    /* print(printer, x, y, format, ...) */
extern const u8 rf_status_weapon[];   /* weapon(hud, x, y, hunter + 0x4E8) */

#define HUNTER_WEAPON 0x4e8
#define HUNTER_DEFENSE 0x422 /* u16: what Status shows, skills, items and meals included */
#define HALF 160             /* the defense that halves damage */
#define LEAST 2              /* the least the game counts */

#define PRINTER_GLYPH_W 0x12c
#define PRINTER_COLOUR 0x12e
#define YELLOW 5
#define WHITE 0
#define LABEL_GLYPH 14
#define VALUE_GLYPH 16

/* From the Weapon row's value, in the page's second row of 16. */
#define LABEL_X (-0x46)
#define COLON_X (-0x46 + 0x3c)
#define VALUE_X 4
#define ROW_Y (10 * 16)

static void print(u8 *printer, u32 x, u32 y, u32 glyph, u32 colour, const char *format, u32 a, u32 b) {
  printer[PRINTER_GLYPH_W] = (u8)glyph;
  printer[PRINTER_COLOUR] = (u8)colour;
  rf_call8(rf_status_print, (u32)printer, x, y, (u32)format, a, b, 0, 0);
}

static void weapon(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->game != rf_status_weapon || m->handled) return;
  const u32 *a = m->args;
  m->result = (s32)rf_call8(rf_status_weapon, a[0], a[1], a[2], a[3], 0, 0, 0, 0);
  m->handled = 1;
  u8 *printer = *rf_status_printer;
  if (!printer) return;

  u32 defense = *(const u16 *)(a[3] - HUNTER_WEAPON + HUNTER_DEFENSE);
  if (defense < LEAST) defense = LEAST;
  const u32 whole = defense + HALF;
  const u32 tenths = (defense * 1000 + whole / 2) / whole;

  const u8 glyph = printer[PRINTER_GLYPH_W], colour = printer[PRINTER_COLOUR];
  const u32 x = a[1], y = a[2] + ROW_Y;
  print(printer, x + LABEL_X, y, LABEL_GLYPH, YELLOW, "DMG Mit", 0, 0);
  print(printer, x + COLON_X, y, LABEL_GLYPH, YELLOW, ":", 0, 0);
  print(printer, x + VALUE_X, y, VALUE_GLYPH, WHITE, "%2d.%d%%", tenths / 10, tenths % 10);
  printer[PRINTER_GLYPH_W] = glyph;
  printer[PRINTER_COLOUR] = colour;
}

void rf_mitigation_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, weapon);
}
