/*
 * The Peddling Granny's backpack straps in a colour for each of her stocks. See
 * src/patches/peddler-pack.ts, which finds the game's addresses on each disc
 * and makes the backpack's texture and colours from its own.
 *
 * The town keeps her model's file in a slot of its model loader and draws
 * from it where it is, so this writes its texture, where the straps
 * have palette entries of their own, and the stock's palette over the
 * backpack's there. Every frame, as the file is read again with
 * each town and the stock changes with a quest; it writes only what differs.
 *
 * Hooks: the pad hook, once a frame.
 */
#include "rf.h"

/* Found per disc (src/patches/peddler-pack.ts). */
extern u8 *const rf_peddler_models[]; /* the global holding the town's model loader */
extern u8 *const rf_peddler_save[];   /* the global holding the save */

#define STOCKS 5
#define COLOURS 256
#define PIXEL_WORDS (64 * 64 / 4)

/* Made per disc. */
extern const struct {
  u16 file;    /* her model's file in DATA.BIN */
  u16 stock;   /* where the save keeps which stock she has */
  u32 palette; /* the backpack's palette, from the file's textures */
  u32 pixels;  /* and its pixels */
  u32 texels[PIXEL_WORDS];
  u16 colours[STOCKS][COLOURS];
} rf_peddler_pack;

#define SLOT (0x11 * 12) /* her slot: u16 flags, u16 file, u32 where it's read to */
#define FILLED 3 /* flags: 1 being read, 2 read */
#define PAC_ENTRIES 4
#define PAC_TEXTURES 0x14 /* u32: where the textures start */
#define TMH_MAGIC 0x484d542e /* ".TMH" */
#define TMH_IMAGES 9

void sceKernelDcacheWritebackAll(void);

static int in_ram(const void *p) {
  return (u32)p >= 0x08800000 && (u32)p < 0x0c000000 && !((u32)p & 3);
}

static void hook(u8 *arg) {
  (void)arg;
  const u8 *models = *rf_peddler_models;
  const u8 *save = *rf_peddler_save;
  if (!in_ram(models) || !in_ram(save)) return;
  const u8 *slot = models + SLOT;
  if (!(*(const u16 *)slot & FILLED) || *(const u16 *)(slot + 2) != rf_peddler_pack.file) return;
  u8 *file = *(u8 *const *)(slot + 4);
  if (!in_ram(file) || *(const u32 *)file != PAC_ENTRIES) return;
  const u32 at = *(const u32 *)(file + PAC_TEXTURES);
  if (at >= 0x100000 || (at & 3)) return;
  const u32 *textures = (const u32 *)(file + at);
  if (textures[0] != TMH_MAGIC || textures[2] != TMH_IMAGES) return;
  /* As the shop reads it: past the five stocks is the second. */
  u32 stock = save[rf_peddler_pack.stock];
  if (stock >= STOCKS) stock = 1;
  u16 *palette = (u16 *)(file + at + rf_peddler_pack.palette);
  u32 *pixels = (u32 *)(file + at + rf_peddler_pack.pixels);
  const u16 *colours = rf_peddler_pack.colours[stock];
  int changed = 0;
  for (int i = 0; i < COLOURS; i++) {
    if (palette[i] == colours[i]) continue;
    palette[i] = colours[i];
    changed = 1;
  }
  for (int i = 0; i < PIXEL_WORDS; i++) {
    if (pixels[i] == rf_peddler_pack.texels[i]) continue;
    pixels[i] = rf_peddler_pack.texels[i];
    changed = 1;
  }
  if (changed) sceKernelDcacheWritebackAll();
}

void rf_peddler_pack_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  rf_on(RF_HOOK_PAD, hook);
}
