/*
 * Button icons (mods.buttonIcons): switches the HUD and text button icons
 * (~B00-~B09 and HUD sprites 50-58) in game between PSP, Xbox, Nintendo,
 * PlayStation and Keyboard sets.
 *
 * All five sets use the HUD sheet's own palette (system/resides.tmh, texture
 * 0x8001, 256x256 8-bit swizzled), so only the 8 icon cells' pixel indices
 * change: (0,0)-(103,15) for circle, cross, triangle, square, L, R and
 * (0,16)-(39,31) for START and SELECT.
 *
 * The sheet is resident: `resides.tmh` is loaded once, as set 0 of the game's
 * table of resident texture files, whose base the EBOOT keeps in a global
 * (`rf_button_icons_sets`, EU 0x09A0B540, found by its texture lookup in
 * src/patches/button-icons.ts). The table has 512 entries of u32 set, file,
 * size from +0x83C030; the sheet's pixels are 0x20 into the file's second
 * image, which follows the first (at +0x10) by the first's size. The game
 * works this out on each draw and keeps no pointer to the pixels.
 *
 * The table lists the file before it's read in: until then its memory holds
 * whatever was there, such as an earlier texture file with a first image of
 * another size. So nothing is kept: an address from too early is inside the
 * file's first image, the NOW LOADING picture, and the icons would be drawn on
 * that. The file is told by its two images' sizes, the same on every disc; the
 * game has it in the table's first entry, so finding it again costs nothing.
 *
 * Once a frame (the pad hook) this finds the pixels and writes the chosen
 * set's swizzled pixels into them when two sample words of the icons aren't
 * that set's.
 *
 * With Swap X and O on (swap-confirm.c) the circle and cross cells trade pixels,
 * so the icon the game draws for a button is the other one's: every set has a
 * swapped variant, which is what's written while it's on.
 */
#include "rf.h"

#define CHOICES 5
#define TOP_W 104
#define BOT_W 40
#define ICON_H 16
#define TOP_BYTES (TOP_W * ICON_H)
#define BOT_BYTES (BOT_W * ICON_H)
#define SET_BYTES (TOP_BYTES + BOT_BYTES)

/* The resident texture table, from its base. */
#define SETS_AT 0x83c030u
#define SETS 512u
#define HUD_SET 0u
/* An image's u16 width and height, at +0x1C. */
#define PICTURE_SIZE 0x012801e0u /* the first's, NOW LOADING: 480 x 296 */
#define SHEET_SIZE 0x01000100u   /* the second's, the HUD sheet: 256 x 256 */

/* Swizzle offsets of (8,8) and (24,8) on a 256-wide 8-bit sheet (both 4-byte aligned). */
#define OFF_8_8 (((1u * 16u + 0u) * 128u) + 8u)
#define OFF_24_8 (((1u * 16u + 1u) * 128u) + 8u)

/* Found/built per disc (src/patches/button-icons.ts). */
extern const u8 rf_button_icons_mode[]; /* constant: disc's choice + 1 (1..5) */
extern const u8 rf_button_icons_data[]; /* CHOICES * SET_BYTES, row-major per region */
extern u8 *const rf_button_icons_sets[];  /* the EBOOT's global: the resident texture table's base */

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);
void sceKernelDcacheWritebackAll(void);

static u32 swizzle_off(u32 x, u32 y) {
  return ((y >> 3) * 16u + (x >> 4)) * 128u + (y & 7u) * 16u + (x & 15u);
}

/* A set's pixel at (x, y); swapped, the circle (x 0-15) and cross (16-31) cells trade places. */
static u8 set_pixel(const u8 *src, u32 x, u32 y, u32 swapped) {
  if (swapped && y < ICON_H && x < 32u) x ^= 16u;
  return y < ICON_H ? src[y * TOP_W + x] : src[TOP_BYTES + (y - ICON_H) * BOT_W + x];
}

static void write_icons(u8 *tex, u32 variant) {
  const u8 *src = rf_button_icons_data + (variant % CHOICES) * SET_BYTES;
  const u32 swapped = variant >= CHOICES;
  for (u32 y = 0; y < ICON_H; y++) {
    for (u32 x = 0; x < TOP_W; x++) tex[swizzle_off(x, y)] = set_pixel(src, x, y, swapped);
  }
  for (u32 y = ICON_H; y < ICON_H * 2; y++) {
    for (u32 x = 0; x < BOT_W; x++) tex[swizzle_off(x, y)] = set_pixel(src, x, y, swapped);
  }
  sceKernelDcacheWritebackAll();
}

static u32 chosen(void) {
  const struct rf_save_data *d = rf_save_data();
  const u8 c = d ? d->button_icons : 0;
  return c && c <= CHOICES ? c - 1u : (u32)rf_button_icons_mode - 1u;
}

/* What the texture should hold: the chosen set, swapped when Swap X and O is on. */
static u32 wanted(void) { return chosen() + (rf_swap_confirm_on && rf_swap_confirm_on() ? CHOICES : 0u); }

/* Set 0's file; 0 until the game has a place for it. */
static u8 *find_file(void) {
  const u8 *sets = rf_button_icons_sets[0];
  if (!sets) return 0;
  const u32 *entry = (const u32 *)(sets + SETS_AT);
  for (u32 i = 0; i < SETS; i++, entry += 3) {
    if (entry[0] == HUD_SET) return (u8 *)entry[1];
  }
  return 0;
}

/* The HUD sheet's pixels, the file's second image's; 0 until the file is read in. */
static u8 *find_sheet(void) {
  u8 *first = find_file();
  if (!first) return 0;
  first += 0x10;
  if (*(const u32 *)(first + 0x1c) != PICTURE_SIZE) return 0;
  u8 *second = first + *(const u32 *)first;
  return *(const u32 *)(second + 0x1c) == SHEET_SIZE ? second + 0x20 : 0;
}

/* For swap-confirm.c: its setting changed, so the texture follows. */
void rf_button_icons_refresh(void) {
  u8 *sheet = find_sheet();
  if (sheet) write_icons(sheet, wanted());
}

static void set(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (!d || choice >= CHOICES) return;
  d->button_icons = (u8)(choice + 1);
  rf_button_icons_refresh();
}

static const char *const names[CHOICES] = {"PSP", "XBOX", "NINTENDO", "PS", "KEYBOARD"};
static const struct rf_setting setting = {
    "Button icons",
    "The buttons the game draws\nin its text and HUD, for\nplaying with a controller\nor keyboard in PPSSPP.",
    names,
    CHOICES,
    chosen,
    set,
    RF_GROUP_ACCESS,
};

/* A variant's four pixels from (x, 8), as a word of the sheet holds them. */
static u32 sample(u32 variant, u32 x) {
  const u8 *src = rf_button_icons_data + (variant % CHOICES) * SET_BYTES;
  u32 w = 0;
  for (u32 k = 0; k < 4; k++) w |= (u32)set_pixel(src, x + k, 8u, variant >= CHOICES) << (8u * k);
  return w;
}

static void frame(u8 *ctrl) {
  (void)ctrl;
  u8 *sheet = find_sheet();
  if (!sheet) return;
  const u32 want = wanted();
  if (*(const u32 *)(sheet + OFF_8_8) != sample(want, 8) || *(const u32 *)(sheet + OFF_24_8) != sample(want, 24)) {
    write_icons(sheet, want);
  }
}

/*
 * At boot, before a save (runtime.c): the icons follow the build's choice, and the swap's, as
 * the pad callbacks of Swap X and O do, so a prompt before the save is loaded draws the button
 * that works.
 */
void rf_button_icons_boot(void) {
  rf_on(RF_HOOK_PAD, frame);
}

void rf_button_icons_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_PAD, frame);
  if (rf_add_setting) rf_add_setting(&setting);
}
