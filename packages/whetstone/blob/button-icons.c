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
 * `rf_hook9` (ratio.c) calls `rf_button_icons_draw` on each flat draw's GE
 * command block. When a block binds a 256x256 8-bit texture whose icon cells
 * match one of the five sets' FNV-1a hashes (hashed only when two sample
 * words of its icons are a set's), it caches that texture's address
 * and writes the chosen set's swizzled pixels into it if needed.
 *
 * With Swap X and O on (swap-confirm.c) the circle and cross cells trade pixels,
 * so the icon the game draws for a button is the other one's: every set has a
 * swapped variant, 10 in all, told apart by hash the same way.
 */
#include "rf.h"

#define CHOICES 5
#define VARIANTS (CHOICES * 2)
#define TOP_W 104
#define BOT_W 40
#define ICON_H 16
#define TOP_BYTES (TOP_W * ICON_H)
#define BOT_BYTES (BOT_W * ICON_H)
#define SET_BYTES (TOP_BYTES + BOT_BYTES)

/* GE commands, by their top byte. */
#define GE_PRIM 0x04
#define GE_TBP0 0xa0
#define GE_TBW0 0xa8
#define GE_TSIZE0 0xb8
#define GE_TPSM 0xc3

/* Swizzle offsets of (8,8) and (24,8) on a 256-wide 8-bit sheet (both 4-byte aligned). */
#define OFF_8_8 (((1u * 16u + 0u) * 128u) + 8u)
#define OFF_24_8 (((1u * 16u + 1u) * 128u) + 8u)

/* Found/built per disc (src/patches/button-icons.ts). */
extern const u8 rf_button_icons_mode[]; /* constant: disc's choice + 1 (1..5) */
extern const u8 rf_button_icons_data[]; /* CHOICES * SET_BYTES, row-major per region */

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);
void sceKernelDcacheWritebackAll(void);

static u32 set_hashes[VARIANTS];
static u32 set_w0[VARIANTS];
static u32 set_w1[VARIANTS];
static u8 *cached_tbp0;

static u32 swizzle_off(u32 x, u32 y) {
  return ((y >> 3) * 16u + (x >> 4)) * 128u + (y & 7u) * 16u + (x & 15u);
}

static u32 fnv1a_step(u32 h, u8 b) { return (h ^ b) * 0x01000193u; }

/* A set's pixel at (x, y); swapped, the circle (x 0-15) and cross (16-31) cells trade places. */
static u8 set_pixel(const u8 *src, u32 x, u32 y, u32 swapped) {
  if (swapped && y < ICON_H && x < 32u) x ^= 16u;
  return y < ICON_H ? src[y * TOP_W + x] : src[TOP_BYTES + (y - ICON_H) * BOT_W + x];
}

static u32 hash_set_data(const u8 *src, u32 swapped) {
  u32 h = 0x811c9dc5u;
  for (u32 y = 0; y < ICON_H; y++) {
    for (u32 x = 0; x < TOP_W; x++) h = fnv1a_step(h, set_pixel(src, x, y, swapped));
  }
  for (u32 y = ICON_H; y < ICON_H * 2; y++) {
    for (u32 x = 0; x < BOT_W; x++) h = fnv1a_step(h, set_pixel(src, x, y, swapped));
  }
  return h;
}

static u32 hash_swizzled(const u8 *tex) {
  u32 h = 0x811c9dc5u;
  for (u32 y = 0; y < ICON_H; y++) {
    for (u32 x = 0; x < TOP_W; x++) h = fnv1a_step(h, tex[swizzle_off(x, y)]);
  }
  for (u32 y = ICON_H; y < ICON_H * 2; y++) {
    for (u32 x = 0; x < BOT_W; x++) h = fnv1a_step(h, tex[swizzle_off(x, y)]);
  }
  return h;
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

static void set(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (!d || choice >= CHOICES) return;
  d->button_icons = (u8)(choice + 1);
  if (cached_tbp0) write_icons(cached_tbp0, wanted());
}

/* For swap-confirm.c: its setting changed, so the texture follows. */
void rf_button_icons_refresh(void) {
  if (cached_tbp0) write_icons(cached_tbp0, wanted());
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

static void check_texture(u32 tbp0_lo, u32 tbw0, u32 tsize0, int has_tsize0, u32 tpsm, int has_tpsm) {
  if ((tbw0 & 0xffffu) != 256u) return;
  if (has_tsize0 && tsize0 != 0x0808u) return;
  if (has_tpsm && tpsm != 5u) return;
  const u32 addr = (tbp0_lo | ((tbw0 & 0xff0000u) << 8)) & 0x0fffffffu;
  if ((addr < 0x04000000u || addr >= 0x04200000u) && (addr < 0x08800000u || addr >= 0x0c000000u)) {
    return;
  }
  if (addr & 15u) return;
  u8 *tex = (u8 *)addr;
  const u32 w0 = *(const u32 *)(tex + OFF_8_8), w1 = *(const u32 *)(tex + OFF_24_8);
  const u32 want = wanted();
  if (tex == cached_tbp0 && w0 == set_w0[want] && w1 == set_w1[want]) return;
  /*
   * Other sheets of this shape (the quest card's stgicon.tmh) are
   * drawn every frame, so hashing each would cost ~35k instructions a draw:
   * only a sheet whose two sample words are a set's can hash as one.
   */
  u32 s = 0;
  while (s < VARIANTS && (w0 != set_w0[s] || w1 != set_w1[s])) s++;
  if (s == VARIANTS) return;
  const u32 h = hash_swizzled(tex);
  for (s = 0; s < VARIANTS; s++) {
    if (h != set_hashes[s]) continue;
    cached_tbp0 = tex;
    if (s != want) write_icons(tex, want);
    return;
  }
}

void rf_button_icons_draw(const u32 *commands, u32 words) {
  u32 tbp0_lo = 0, tbw0 = 0, tsize0 = 0, tpsm = 0;
  int has_tbp0 = 0, has_tbw0 = 0, has_tsize0 = 0, has_tpsm = 0, checked = 0;
  for (u32 i = 0; i < words; i++) {
    const u32 c = commands[i], op = c >> 24;
    if (op == GE_TBP0) {
      tbp0_lo = c & 0xffffffu;
      has_tbp0 = 1;
      checked = 0;
    } else if (op == GE_TBW0) {
      tbw0 = c & 0xffffffu;
      has_tbw0 = 1;
      checked = 0;
    } else if (op == GE_TSIZE0) {
      tsize0 = c & 0x0f0fu;
      has_tsize0 = 1;
    } else if (op == GE_TPSM) {
      tpsm = c & 0xfu;
      has_tpsm = 1;
    } else if (op == GE_PRIM && has_tbp0 && has_tbw0 && !checked) {
      check_texture(tbp0_lo, tbw0, tsize0, has_tsize0, tpsm, has_tpsm);
      checked = 1;
    }
  }
  if (has_tbp0 && has_tbw0 && !checked) {
    check_texture(tbp0_lo, tbw0, tsize0, has_tsize0, tpsm, has_tpsm);
  }
}

void rf_button_icons_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  cached_tbp0 = 0;
  for (u32 s = 0; s < VARIANTS; s++) {
    const u8 *src = rf_button_icons_data + (s % CHOICES) * SET_BYTES;
    const u32 swapped = s >= CHOICES;
    set_hashes[s] = hash_set_data(src, swapped);
    u32 w0 = 0, w1 = 0;
    for (u32 k = 0; k < 4; k++) {
      w0 |= (u32)set_pixel(src, 8u + k, 8u, swapped) << (8u * k);
      w1 |= (u32)set_pixel(src, 24u + k, 8u, swapped) << (8u * k);
    }
    set_w0[s] = w0;
    set_w1[s] = w1;
  }
  if (rf_add_setting) rf_add_setting(&setting);
}
