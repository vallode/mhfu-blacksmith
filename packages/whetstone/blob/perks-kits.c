/*
 * Guild perks, the kits, and the gates' tool and gather counts. See
 * src/patches/perks-kits.ts, which finds the game's use-at-spot code and the
 * break consume on each disc.
 *
 * - Pickaxe Kit and Bugnet Kit: with the perk owned and no pickaxe (or bug
 *   net) in the pouch, the gather button at a mining (or bug) point mines
 *   (nets) with the game's own action. The use-at-spot code tests the
 *   selected pouch slot's item ID inline; the blob answers those
 *   `pouch_slot` calls with a slot holding an Iron tool (0x91 / 0x95), so
 *   the game starts its own mine/net action and sets hunter+0x694 from it.
 *   The break roll is therefore Iron's (denominator 10). A break takes
 *   nothing from the pouch (the tool was never there) and the next gather
 *   re-rolls, so the kit keeps working.
 * - Mega Pickaxe Kit and Mega Bugnet Kit: the same, but the substitute is
 *   the Mega tool (0x92 / 0x96) and the break roll is answered with a
 *   success, so the kit never breaks.
 * - The gates' counters: CT_PICKS and CT_NETS count every real tool break
 *   (the break-only consume call, after Sturdy Picks/Nets have had their
 *   say), by the tool in hunter+0x694; CT_GATHERED counts every gather the
 *   hand roll completes (hand gathering and successful mine/net alike, as
 *   the game funnels both through that roll). Both saturate at 0xFFFF.
 *
 * What it found (EU; JP (FUC) is the same code lower down; every address is
 * found by signature on both, src/patches/perks-kits.ts):
 * - The gather button's use-at-spot function (EU 0x09AA6D70) finds the
 *   nearest node with `jal` 0x09A6F390, then tests the selected slot's item
 *   ID (mine: 0x90/0x91/0x92/0x4C9; bug: 0x94/0x95/0x96/0x4CA) and starts
 *   the game's action. Its four `jal pouch_slot` calls (EU 0x09AA6EB8,
 *   0x09AA7134, 0x09AA71B0, 0x09AA722C) are hook 8 sites; `pouch_slot` is
 *   EBOOT 0x08856884, `save + (slot < 25 ? slot : 0) * 4 + 0x6AEA6`.
 * - The break's consume is EU 0x09AA1218, `tool_use(hunter, hunter+0x694,
 *   -1, 0)` (EBOOT 0x088D72A4), reached only when the roll breaks.
 * - The hand gather's item roll is the call the gathering track hooks (EU
 *   0x09AAAB28); the break code's success exit calls it too, so it counts
 *   every completed gather.
 *
 * The four pouch_slot calls and the consume call are all in `game_task`. The
 * break roll's RNG is the Field Pouch's site; the Mega kits answer inside its
 * handler (a one-line hand-off in perks-tools-pouch.c).
 */
#include "rf.h"

/* Found per disc (src/patches/perks-kits.ts). */
extern const u8 rf_perks_kits[];       /* 1 when the use-at-spot and break code were found */
extern const u8 rf_perks_kits_site[];  /* its first call's hook-8 site */
extern const u8 rf_perks_kits_pouch[] __attribute__((weak)); /* the pouch in the save: 25 slots of u16 item, u16 count */
/* More pouch slots (pouch-slots.c), where it's linked: W and its 24 to 48 slots. */
__attribute__((weak)) u16 *rf_pouch_live(void);
__attribute__((weak)) u32 rf_pouch_size(void);

/* Our calls, in the order src/mods.ts pushes them. */
enum { KITS_PICK_TEST, KITS_PICK_SET, KITS_NET_TEST, KITS_NET_SET, KITS_BREAK, KITS_CALLS };

/* The pouch and the tool the game used (u16). */
#define KITS_POUCH_SLOTS 25
#define KITS_POUCH_STRIDE 4

/* The tools as item IDs (an Iron tool stands in for a plain kit). */
#define KITS_ID_OLD_PICK 0x90
#define KITS_ID_IRON_PICK 0x91
#define KITS_ID_MEGA_PICK 0x92
#define KITS_ID_FISH_PICK 0x4c9
#define KITS_ID_OLD_NET 0x94
#define KITS_ID_IRON_NET 0x95
#define KITS_ID_MEGA_NET 0x96
#define KITS_ID_FISH_NET 0x4ca
/* The baits: Cricket to Mega Fishing Fly, the Frog among them. */
#define KITS_ID_FIRST_BAIT 0x88
#define KITS_ID_LAST_BAIT 0x8f
#define KITS_ID_FROG 0x8b

/* A tool's break denominator (Mega 15, Iron 10, Old and the fish tools 3). */
#define KITS_MEGA_ODDS 15

/* The perks by name, as the chart has them. */
enum { KITS_PERK_PICK, KITS_PERK_MEGA_PICK, KITS_PERK_NET, KITS_PERK_MEGA_NET, KITS_PERKS };
static const char *const kits_names[KITS_PERKS] = {
    [KITS_PERK_PICK] = "Pickaxe Kit",
    [KITS_PERK_MEGA_PICK] = "Mega Pickaxe Kit",
    [KITS_PERK_NET] = "Bugnet Kit",
    [KITS_PERK_MEGA_NET] = "Mega Bugnet Kit",
};
static s32 kits_perk[KITS_PERKS];

/* The slot a substituted tool is read from: u16 item, u16 count. */
static u16 kits_slot[2];

static int kits_found(void) { return (u32)rf_perks_kits == 1; }

static int kits_same(const char *a, const char *b) {
  while (*a && *a == *b) a++, b++;
  return *a == *b;
}

static s32 kits_named(const char *name) {
  for (u32 p = 1; p < PERKS; p++) {
    if (kits_same(perks[p].name, name)) return (s32)p;
  }
  return -1;
}

/* Which tool an item is, if either. */
static int kits_is_pick(u32 item) {
  return item == KITS_ID_OLD_PICK || item == KITS_ID_IRON_PICK || item == KITS_ID_MEGA_PICK || item == KITS_ID_FISH_PICK;
}
static int kits_is_net(u32 item) {
  return item == KITS_ID_OLD_NET || item == KITS_ID_IRON_NET || item == KITS_ID_MEGA_NET || item == KITS_ID_FISH_NET;
}

/* The pouch's slots: the game's 24, or as many as pouch-slots.c gives it. */
static u32 kits_slots(void) {
  const u32 n = rf_pouch_size ? rf_pouch_size() : KITS_POUCH_SLOTS - 1;
  return n < KITS_POUCH_SLOTS - 1 ? KITS_POUCH_SLOTS - 1 : n;
}

/*
 * The pouch's slot `k`: pouch-slots.c's W where it's linked, else the save's. The scan takes
 * the slots and, past them, the one the bow's marker has there (the game's own 25-slot test).
 */
static const u16 *kits_at(u8 *s, u32 k) {
  u16 *live = rf_pouch_live ? rf_pouch_live() : 0;
  if (live) return live + k * 2;
  return (const u16 *)(s + (u32)rf_perks_kits_pouch + k * KITS_POUCH_STRIDE);
}

/* Whether the pouch holds a pickaxe (or a bug net). */
static int kits_in_pouch(u8 *s, int net) {
  if (!s || !(u32)rf_perks_kits_pouch) return 1;
  for (u32 k = 0; k <= kits_slots(); k++) {
    const u32 item = *kits_at(s, k);
    if (net ? kits_is_net(item) : kits_is_pick(item)) return 1;
  }
  return 0;
}

/* Whether the pouch holds a bait, a Frog only if `frog` counts (the gather cue's). */
static int kits_has_bait(u8 *s, int frog) {
  if (!s || !(u32)rf_perks_kits_pouch) return 1;
  for (u32 k = 0; k <= kits_slots(); k++) {
    const u16 *slot = kits_at(s, k);
    if (slot[0] >= KITS_ID_FIRST_BAIT && slot[0] <= KITS_ID_LAST_BAIT && slot[1] &&
        (frog || slot[0] != KITS_ID_FROG)) {
      return 1;
    }
  }
  return 0;
}

/* Whether kit `base` (and its Mega) is owned: the plain tool, or the Mega one. */
static u32 kits_tool(int net) {
  const s32 base = kits_perk[net ? KITS_PERK_NET : KITS_PERK_PICK];
  if (base <= 0 || !owned((u32)base)) return 0;
  const s32 mega = kits_perk[net ? KITS_PERK_MEGA_NET : KITS_PERK_MEGA_PICK];
  /* The Mega tool's break roll is the Field Pouch's to answer. */
  if ((u32)rf_perks_tools_pouch == 1 && mega > 0 && owned((u32)mega)) {
    return net ? KITS_ID_MEGA_NET : KITS_ID_MEGA_PICK;
  }
  return net ? KITS_ID_IRON_NET : KITS_ID_IRON_PICK;
}

/* Whether a Mega kit's action is in hand: the tool is Mega and the pouch has no tool. */
static int kits_mega(int net) {
  const s32 mega = kits_perk[net ? KITS_PERK_MEGA_NET : KITS_PERK_MEGA_PICK];
  return (u32)rf_perks_tools_pouch == 1 && mega > 0 && owned((u32)mega) && !kits_in_pouch(save, net);
}

/* The gates: a real break counts its tool, and a completed gather counts. */
static void kits_count_break(struct rf_menu *m) {
  u8 *hunter = (u8 *)m->args[0];
  if (!kits_found() || !data || !hunter) return;
  const u32 tool = *(const u16 *)(hunter + HUNTER_TOOL);
  if (kits_is_pick(tool)) {
    if (data->gate_picks < 0xffff) data->gate_picks++;
  } else if (kits_is_net(tool)) {
    if (data->gate_nets < 0xffff) data->gate_nets++;
  }
}

/* Called from the gathering track's hand-roll handler: one more gathered. */
void kits_gathered(void) {
  if (!kits_found() || !data) return;
  if (data->gate_gathered < 0xffff) data->gate_gathered++;
}

/*
 * The break roll's RNG, handed over by the Field Pouch: a Mega kit's action
 * succeeds, so the kit never breaks. 1 when it handled the call.
 */
int kits_roll(struct rf_menu *m) {
  if (!kits_found() || !data) return 0;
  u8 *hunter = (u8 *)m->s2;
  if (!hunter) return 0;
  const u32 tool = *(const u16 *)(hunter + HUNTER_TOOL);
  const int pick = tool == KITS_ID_MEGA_PICK, net = tool == KITS_ID_MEGA_NET;
  if ((!pick && !net) || !kits_mega(net)) return 0;
  /* Advance the RNG as the game would, then answer with a success. */
  rf_call8(m->game, m->args[0], m->args[1], 0, 0, 0, 0, 0, 0);
  m->result = KITS_MEGA_ODDS - 1;
  m->handled = 1;
  return 1;
}

/* Whether `p` is one of the four kits. */
int kits_built(u32 p) {
  if (!kits_found()) return 0;
  for (u32 k = 0; k < KITS_PERKS; k++) {
    if (kits_perk[k] != (s32)p) continue;
    /* A Mega kit needs the Field Pouch's break-roll hook to keep it from breaking. */
    if ((k == KITS_PERK_MEGA_PICK || k == KITS_PERK_MEGA_NET) && (u32)rf_perks_tools_pouch != 1) {
      return 0;
    }
    return 1;
  }
  return 0;
}

/* The use-at-spot `pouch_slot` calls: a slot holding the kit's tool. */
static int kits_substitute(struct rf_menu *m, int net) {
  u8 *s = (u8 *)m->args[0];
  if (!s || kits_in_pouch(s, net)) return 0;
  const u32 tool = kits_tool(net);
  if (!tool) return 0;
  kits_slot[0] = (u16)tool;
  kits_slot[1] = 1;
  m->result = (s32)(u32)kits_slot;
  m->handled = 1;
  return 1;
}

/* Hook 8: the kit's four pouch_slot calls, then the break consume. */
int kits_call(struct rf_menu *m) {
  if (m->handled || !kits_found()) return 0;
  const u32 site = (u32)rf_perks_kits_site;
  if (m->site < site || m->site >= site + KITS_CALLS) return 0;
  switch (m->site - site) {
  case KITS_PICK_TEST:
  case KITS_PICK_SET:
    return kits_substitute(m, 0);
  case KITS_NET_TEST:
  case KITS_NET_SET:
    return kits_substitute(m, 1);
  case KITS_BREAK:
    kits_count_break(m);
    return 0;
  default:
    return 0;
  }
}

void kits_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  for (u32 k = 0; k < KITS_PERKS; k++) kits_perk[k] = kits_named(kits_names[k]);
}
