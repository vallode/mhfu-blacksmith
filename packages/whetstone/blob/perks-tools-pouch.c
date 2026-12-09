/*
 * Guild perks, the Field Pouch's corner: bigger stacks, paint that stays on
 * a monster, and sturdier picks and nets. See
 * src/patches/perks-tools-pouch.ts, which finds the game's item table, paint
 * countdown and break roll on each disc.
 *
 * - The stack perks raise an item's carry limit, the byte at its item record
 *   + 3 (24 bytes each). The game reads the byte wherever it takes, stores or
 *   shows an item, so the blob writes it in RAM: the pad hook sets every
 *   limit the owned perks change and puts the disc's own value back for the
 *   rest. The disc's values come with the build, not from RAM: the blob is
 *   loaded again on every save load, while the EBOOT's table keeps what it
 *   wrote, so a value read from RAM would be raised again on a second load
 *   (and kept by a save without the perk). They apply in town and in a
 *   quest alike.
 * - Paint: a Paintball hit sets a monster's paint flag (+0x3D0) and its
 *   timer (+0x3D2, 18000 frames). Its update counts the timer down once a
 *   frame and clears the flag at 0. The blob takes the update's call (hook
 *   8): with Lasting Paint owned it puts the timer at 0xFF, which the game's
 *   countdown skips; with Fresh Paint owned it adds the frame's decrement
 *   back every other frame, so the paint lasts twice as long. Without one
 *   the game's call runs as it was.
 * - Sturdy Picks and Nets: after a mine or net action the game rolls the
 *   tool's break chance with the EBOOT's RNG (denominator 3, 10 or 15 by the
 *   tool), then breaks it when the remainder is at most the bad-luck flag.
 *   The blob takes that RNG call (hook 8) and, on 4 frames of 8, answers
 *   with a remainder that always succeeds, so the break chance is halved;
 *   the tool used is the hunter's +0x694 ($s2 in the break code). Careful
 *   Hand (a starter perk) spares 2 of 8, or 5 of 8 with a Sturdy perk.
 *
 * The kits aren't built: their trigger and the tool they substitute are
 * inline in the use-at-spot code, with no call of their own to take
 * (findings 07-gathering.md §4.1); without them the Mega kits have nothing
 * to make last.
 */
#include "rf.h"

/*
 * Found per disc (src/patches/perks-tools-pouch.ts). The flag and the table
 * are weak so the compiler keeps the checks of their address against 0:
 * without it clang takes a plain extern's address to be nonzero.
 */
extern const u8 rf_perks_tools_pouch[] __attribute__((weak)); /* 1 when the item table, paint and break code were found */
extern const u8 rf_perks_tools_pouch_site[]; /* the paint update call's site; the break is +1 */
extern u8 rf_item_table[] __attribute__((weak)); /* the item records, 24 bytes each */
/* The disc's own carry limit of each of `stacks`, in its order (src/patches/perks-tools-pouch.ts). */
extern const u8 rf_perks_tools_pouch_limits[] __attribute__((weak));
int kits_roll(struct rf_menu *m);            /* perks-kits.c: a Mega kit never breaks */

/* The monster's paint flag and timer (a Paintball hit sets them). */
#define PAINT_FLAG 0x3d0
#define PAINT_TIMER 0x3d2
#define PAINT_ENDLESS 0xff
/* The tool a mine or net action used (u16), and the break roll's tools. */
#define HUNTER_TOOL 0x694
static int pickaxe(u32 tool) { return tool == 0x90 || tool == 0x91 || tool == 0x92 || tool == 0x4c9; }
static int bugnet(u32 tool) { return tool == 0x94 || tool == 0x95 || tool == 0x96 || tool == 0x4ca; }
/* The item record's carry limit. */
#define ITEM_RECORD 24
#define ITEM_CARRY 3

enum {
  TP_FIELD,
  TP_KNIFE,
  TP_POWDER,
  TP_TRAPPER,
  TP_TOOL,
  TP_DRINK,
  TP_STURDY_PICKS,
  TP_STURDY_NETS,
  TP_FRESH,
  TP_LASTING,
  TP_CAREFUL,
  TP_BOTTLE,
  TP_SMUGGLER,
  TP_PERKS
};
static const char *const tool_names[TP_PERKS] = {
    [TP_FIELD] = "Field Pouch",   [TP_KNIFE] = "Knife Belt",   [TP_POWDER] = "Powder Kegs",
    [TP_TRAPPER] = "Trapper's Pouch", [TP_TOOL] = "Tool Belt", [TP_DRINK] = "Chart Table",
    [TP_STURDY_PICKS] = "Sturdy Picks", [TP_STURDY_NETS] = "Sturdy Nets",
    [TP_FRESH] = "Fresh Paint",   [TP_LASTING] = "Lasting Paint",
    [TP_CAREFUL] = "Careful Hand",
    /* Uncharted perks, found out at sea (perks.c) */
    [TP_BOTTLE] = "Message in a Bottle", [TP_SMUGGLER] = "Smuggler's Cache",
};

/*
 * An item a stack perk raises: its ID, which perk, and by how much (or to
 * `set`, at least). src/patches/perks-tools-pouch.ts's STACK_ITEMS lists
 * the same IDs in the same order.
 */
typedef struct {
  u16 item;
  u8 perk;
  u8 n;
  u8 set;
} stack_t;
static const stack_t stacks[] = {
    /* Potions, Mega Potions, Antidotes, Whetstones: 5 higher. */
    {7, TP_FIELD, 5, 0},
    {8, TP_FIELD, 5, 0},
    {11, TP_FIELD, 5, 0},
    {153, TP_FIELD, 5, 0},
    /* Throwing knives: 10 higher. */
    {58, TP_KNIFE, 10, 0},
    {59, TP_KNIFE, 10, 0},
    {60, TP_KNIFE, 10, 0},
    {61, TP_KNIFE, 10, 0},
    {62, TP_KNIFE, 10, 0},
    /* Barrel bombs: 2 higher. */
    {84, TP_POWDER, 2, 0},
    {85, TP_POWDER, 2, 0},
    {86, TP_POWDER, 2, 0},
    {87, TP_POWDER, 2, 0},
    {92, TP_POWDER, 2, 0},
    /* Each trap: 2. */
    {78, TP_TRAPPER, 2, 1},
    {79, TP_TRAPPER, 2, 1},
    {868, TP_TRAPPER, 2, 1},
    /* Pickaxes and bug nets: 10. */
    {144, TP_TOOL, 10, 1},
    {145, TP_TOOL, 10, 1},
    {146, TP_TOOL, 10, 1},
    {148, TP_TOOL, 10, 1},
    {149, TP_TOOL, 10, 1},
    {150, TP_TOOL, 10, 1},
    {1225, TP_TOOL, 10, 1},
    {1226, TP_TOOL, 10, 1},
    /* Hot and Cool Drinks: 5 higher. */
    {21, TP_DRINK, 5, 0},
    {22, TP_DRINK, 5, 0},
    /* Demondrugs and Armorskins, Mega ones too: 2 higher. */
    {15, TP_BOTTLE, 2, 0},
    {16, TP_BOTTLE, 2, 0},
    {18, TP_BOTTLE, 2, 0},
    {19, TP_BOTTLE, 2, 0},
    /* Max Potions and Lifepowders: 1 higher. */
    {31, TP_SMUGGLER, 1, 0},
    {37, TP_SMUGGLER, 1, 0},
};
#define STACKS (sizeof stacks / sizeof stacks[0])

static s32 tool_perk[TP_PERKS];
/* Fresh Paint adds back the decrement every other frame. */
static u8 paint_skip;

static int found(void) { return (u32)rf_perks_tools_pouch != 0; }

static s32 perk_named(const char *name) {
  for (u32 p = 1; p < PERKS; p++) {
    const char *s = perks[p].name;
    u32 k = 0;
    while (s[k] && s[k] == name[k]) k++;
    if (!s[k] && !name[k]) return (s32)p;
  }
  return -1;
}

/* Whether `p` is one of the perks this file builds. */
int tools_pouch_built(u32 p) {
  if (!found()) return 0;
  for (u32 k = 0; k < TP_PERKS; k++) {
    if (tool_perk[k] == (s32)p) return 1;
  }
  return 0;
}

/* The most a raised stack holds: the pouch's two-digit counts. */
#define STACK_MOST 99

/* The carry limit an item has with the owned perks: the game's own, raised (to 99 at most). */
static u8 wanted(const stack_t *s, u8 game) {
  if (tool_perk[s->perk] <= 0 || !owned((u32)tool_perk[s->perk])) return game;
  if (s->set) return game < s->n ? s->n : game;
  if (game >= STACK_MOST) return game;
  const u32 raised = (u32)game + s->n;
  return raised > STACK_MOST ? STACK_MOST : (u8)raised;
}

/* Sets the owned perks' carry limits, and puts the rest back as the disc has them. */
static void stacks_now(void) {
  u8 *table = rf_item_table;
  const u8 *game = rf_perks_tools_pouch_limits;
  if (!table || !found() || !(u32)game) return;
  for (u32 k = 0; k < STACKS; k++) {
    u8 *limit = table + (u32)stacks[k].item * ITEM_RECORD + ITEM_CARRY;
    const u8 want = wanted(&stacks[k], game[k]);
    if (*limit != want) *limit = want;
  }
}

static void tools_pouch_pad(u8 *ctrl) {
  (void)ctrl;
  paint_skip ^= 1;
  stacks_now();
}

/* The monster update's call: paint that lasts, before the game counts it down. */
static void painted(struct rf_menu *m) {
  u8 *monster = (u8 *)m->args[0];
  if (!monster || monster[PAINT_FLAG] != 1) return;
  s16 *timer = (s16 *)(monster + PAINT_TIMER);
  if (tool_perk[TP_LASTING] > 0 && owned((u32)tool_perk[TP_LASTING])) {
    *timer = PAINT_ENDLESS;
  } else if (tool_perk[TP_FRESH] > 0 && owned((u32)tool_perk[TP_FRESH]) && paint_skip) {
    if (*timer != PAINT_ENDLESS) (*timer)++;
  }
}

/*
 * The break roll's RNG: on some frames, a remainder no tool's break roll
 * breaks on. Of every 8 frames (perks.c's `now`): 4 with Sturdy Picks or
 * Nets, 2 with Careful Hand, 5 with both (about 62% fewer breaks).
 */
static void sturdier(struct rf_menu *m) {
  if (kits_roll(m)) return;
  u8 *hunter = (u8 *)m->s2;
  if (!hunter) return;
  const u32 tool = *(u16 *)(hunter + HUNTER_TOOL);
  const int picks = pickaxe(tool), nets = bugnet(tool);
  if (!picks && !nets) return;
  const s32 perk = picks ? tool_perk[TP_STURDY_PICKS] : tool_perk[TP_STURDY_NETS];
  const int sturdy = perk > 0 && owned((u32)perk);
  const int careful = tool_perk[TP_CAREFUL] > 0 && owned((u32)tool_perk[TP_CAREFUL]);
  const u32 spared = sturdy && careful ? 5 : sturdy ? 4 : careful ? 2 : 0;
  if ((now & 7) >= spared) return;
  /* Advance the RNG as the game would, then answer with a success: the
   * denominator is 15 for Mega, 10 for Iron and 3 for the rest (Old, fish). */
  rf_call8(m->game, m->args[0], m->args[1], 0, 0, 0, 0, 0, 0);
  const u32 denom = tool == 0x92 || tool == 0x96 ? 15 : tool == 0x91 || tool == 0x95 ? 10 : 3;
  m->result = (s32)(denom - 1);
  m->handled = 1;
}

/* Hook 8: the paint update's call, then the break roll's RNG. */
void tools_pouch_call(struct rf_menu *m) {
  if (m->handled || !found()) return;
  const u32 site = (u32)rf_perks_tools_pouch_site;
  if (m->site == site) painted(m);
  else if (m->site == site + 1) sturdier(m);
}

void tools_pouch_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  for (u32 k = 0; k < TP_PERKS; k++) tool_perk[k] = perk_named(tool_names[k]);
  paint_skip = 0;
  rf_on(RF_HOOK_PAD, tools_pouch_pad);
}
