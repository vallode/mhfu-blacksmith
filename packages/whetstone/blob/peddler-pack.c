/*
 * The Peddling Granny's backpack straps in a colour for each of her stocks. See
 * src/patches/peddler-pack.ts, which finds the game's addresses on each disc
 * and makes the backpack's texture and colours from its own.
 *
 * The Felyne Granny is drawn from the same model file, so the file is left as
 * it is. Each person in town has texture descriptors of their own (GE command
 * words, at +0x74), and the backpack's one of the Peddling Granny alone is
 * pointed at a copy here: the pixels, where the straps have palette entries of
 * their own, and the stock's palette.
 *
 * Hooks: the menu hook's call of a person's model setup, setup(models, npc,
 * model), and the pad hook, once a frame, as the stock changes with a rest.
 */
#include "rf.h"

/* Found per disc (src/patches/peddler-pack.ts). */
extern const u8 rf_peddler_setup[]; /* setup(models, npc, model): a person's model and textures */
extern u8 *const rf_peddler_save[]; /* the global holding the save */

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

#define NPC_TEXTURES 0x70    /* u32: the .TMH in the model's file */
#define NPC_DESCRIPTORS 0x74 /* u32: 8 GE command words an image */
#define NPC_ROLE 0x480       /* u8: who they are in town */
#define NPC_MODEL 0x1e8      /* u8: which of the town's model files */
#define PEDDLER 4            /* the Felyne Granny is 5 */
#define GRANNIES 1
#define TMH_MAGIC 0x484d542e /* ".TMH" */
#define TMH_IMAGES 9
#define BACKPACK 5

/* GE commands, in the top byte of a word. */
#define TBP0 0xa0000000u
#define TBW0 0xa8000000u
#define CBP 0xb0000000u
#define CBPH 0xb1000000u

/* What the GE reads, on 16 bytes. */
static u32 texels[PIXEL_WORDS] __attribute__((aligned(16)));
static u16 palette[COLOURS] __attribute__((aligned(16)));

void sceKernelDcacheWritebackAll(void);

static int in_ram(const void *p) {
  return (u32)p >= 0x08800000 && (u32)p < 0x0c000000 && !((u32)p & 3);
}

/* The palette of the stock she has now. */
static void colour(void) {
  const u8 *save = *rf_peddler_save;
  if (!in_ram(save)) return;
  /* As the shop reads it: past the five stocks is the second. */
  u32 stock = save[rf_peddler_pack.stock];
  if (stock >= STOCKS) stock = 1;
  const u16 *colours = rf_peddler_pack.colours[stock];
  int changed = 0;
  for (int i = 0; i < COLOURS; i++) {
    if (palette[i] == colours[i]) continue;
    palette[i] = colours[i];
    changed = 1;
  }
  if (changed) sceKernelDcacheWritebackAll();
}

static void dress(const u8 *npc) {
  const u32 *textures = *(const u32 *const *)(npc + NPC_TEXTURES);
  u32 *words = *(u32 *const *)(npc + NPC_DESCRIPTORS);
  if (!in_ram(textures) || !in_ram(words)) return;
  if (textures[0] != TMH_MAGIC || textures[2] != TMH_IMAGES) return;
  words += BACKPACK * 8;
  /* Still the file's own pixels. */
  if (words[1] != (TBP0 | (((u32)textures + rf_peddler_pack.pixels) & 0xffffff))) return;
  for (int i = 0; i < PIXEL_WORDS; i++) texels[i] = rf_peddler_pack.texels[i];
  colour();
  words[1] = TBP0 | ((u32)texels & 0xffffff);
  words[2] = TBW0 | (((u32)texels >> 8) & 0xff0000) | (words[2] & 0xffff);
  words[5] = CBP | ((u32)palette & 0xffffff);
  words[6] = CBPH | (((u32)palette >> 8) & 0xff0000);
  sceKernelDcacheWritebackAll();
}

static void setup(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled || call->game != rf_peddler_setup) return;
  const u8 *npc = (const u8 *)call->args[1];
  call->handled = 1;
  call->result = (s32)rf_forward(call, call->args[0], call->args[1], call->args[2], call->args[3]);
  if (npc[NPC_ROLE] == PEDDLER && npc[NPC_MODEL] == GRANNIES) dress(npc);
}

static void frame(u8 *arg) {
  (void)arg;
  colour();
}

void rf_peddler_pack_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  rf_on(RF_HOOK_MENU, setup);
  rf_on(RF_HOOK_PAD, frame);
}
