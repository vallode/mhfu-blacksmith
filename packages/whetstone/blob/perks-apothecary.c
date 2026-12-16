/*
 * Guild perks: the Apothecary, an island off the Field Pouch (guild.perks).
 * Its perks shorten the flex, the pose the hunter strikes after drinking
 * something, on two roads: one for tonics, juices and cures (Quick Swig,
 * Swig and Roll, Down in One), one for heals (Quick Potions, Potion Roll,
 * Bottoms Up). Each goes from a faster flex to rolling out of it to none at
 * all. The hub takes it off a Cool or Hot Drink; the keystone, Bottoms Up,
 * off a Potion or Mega Potion, whose health then comes in over a few
 * seconds (Max and Ancient Potions keep the roll). Its perks are owned by
 * their bit in starter_perks (rf.h), after the starter perks', found in the
 * chart by name in perks-starter.c's list, and each road's uses are counted
 * for its gates.
 *
 * What the game does (EU game_task; src/patches/perks-apothecary.ts finds
 * it on each disc):
 * - Drinking is the sheathed action 0x58 (hunter +0x298 group 0, +0x299 the
 *   action). When its motion ends, the local hunter goes to the flex, 0x75:
 *   EU 0x09AA4A08(hunter, 0), whose phase (+0x1D5) 0 starts its motion and
 *   calls the item effect dispatcher (EU 0x09AAB210) for the item in use
 *   (u16 +0x694): the effect lands on the flex's first frame. Eating is the
 *   same function's mode 1 (action 0x71), which the blob leaves alone.
 * - Phase 1 runs until the animator's running bit (+0xBC bit 0) clears, then
 *   ends with end(hunter, 0, 4, 0). Every frame it asks has_skill(hunter,
 *   0xAD) (Quick Eating) and sets both playback rates (+0x94, +0xD4) to 3.4
 *   if so, else 2.0. The flex is 130 frames at 2.0.
 *
 * Hooks (hook 8, rf_perks_apothecary_site; the second call is the next site):
 * - The dispatcher call: the blob makes it, counts the use for its kind, and
 *   for a perk that takes the flex away ends it at once, as the flex's own
 *   end does. Bottoms Up puts the health the heal gave back (the red bar
 *   too) and drips it in from the quest frame, a point every
 *   AP_DRIP_FRAMES frames; a faint or a new quest drops what's left.
 * - The rate check: the blob rewrites the code after it (from the quest
 *   frame, only while it's still the game's) to store the call's result as
 *   both rates, or skip the store on 0. The blob then answers with the rate:
 *   the game's 2.0 or 3.4, half as fast again with a Quick perk (3.0 or
 *   5.1, so it stacks with Quick Eating). With a Roll perk, a × press on any
 *   frame of the flex does what × does with the weapon sheathed (the game's
 *   own branch, EU 0x09A9A474): with the run held and 75 stamina,
 *   set_state(hunter, 0, 0x1C, 4), else set_state(hunter, 0, 8, 0); the
 *   answer is then 0.
 *
 * Reading the rewritten code back: the code after the rate check is the
 * return address of a call, so an emulator's JIT starts a block there, and
 * PPSSPP before 2.0 writes its own word (an emuhack, 0x68xxxxxx) over a
 * block's first instruction in PSP memory once it has compiled it. So the
 * blob never reads a word that starts a block, in either code: the game's
 * starts blocks at its first and fifth words (the bnel's fall-through), the
 * blob's at its first and third (the beqz's). Its second to fourth words
 * tell the game's code, its second and fourth the blob's.
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/perks-apothecary.ts). */
extern const u8 rf_perks_apothecary[];      /* 1 when the flex's calls were found */
extern const u8 rf_perks_apothecary_site[]; /* the flex's dispatcher call; its rate check is next */
extern const u8 rf_perks_apothecary_end[];  /* end(hunter, 0, 4, 0): the flex's own end */
extern const u8 rf_perks_apothecary_state[]; /* set_state(hunter, 0, id, flags): the × branch's */
extern u8 rf_perks_apothecary_rate[];       /* the code after the rate check (written) */
#define AP_CALLS 2

/* Off without its site too (a lean loader), so the rate check's code stays the game's. */
#define AP_NO_SITE 0xffff
static int ap_on(void) {
  return (u32)rf_perks_apothecary == 1 && (u32)rf_perks_apothecary_site != AP_NO_SITE;
}
/* Its perks are starter_perks' bits from ST_AP_HUB (perks.c). */
enum { AP_HUB, AP_QUICK_SWIG, AP_SWIG_ROLL, AP_DOWN_IN_ONE, AP_QUICK_POTIONS, AP_POTION_ROLL, AP_BOTTOMS_UP };
static int ap_has(u32 bit) { return starter_has(ST_AP_HUB + bit); }
static int apothecary_built(u32 p) { return starter_perk(p) >= ST_AP_HUB && ap_on(); }

/* What an item is, for its road: tonics, juices and cures share one. */
enum { K_NONE, K_TONIC, K_JUICE, K_CURE, K_HEAL };
#define AP_POTION 0x07
#define AP_MEGA_POTION 0x08
#define AP_COOL_DRINK 0x15
#define AP_HOT_DRINK 0x16
static u32 ap_kind(u32 item) {
  switch (item) {
  case 0x09: /* Nutrients */
  case 0x0a: /* Mega Nutrients */
  case 0x0f: /* Demondrug */
  case 0x10: /* Mega Demondrug */
  case 0x11: /* Power Pill */
  case 0x12: /* Armorskin */
  case 0x13: /* Mega Armorskin */
  case 0x14: /* Armor Pill */
  case AP_COOL_DRINK:
  case AP_HOT_DRINK:
  case 0x18: /* Psychoserum */
    return K_TONIC;
  case 0x0d: /* Power Juice */
  case 0x0e: /* Mega Juice */
  case 0x22: /* Energy Drink */
    return K_JUICE;
  case 0x0b: /* Antidote */
  case 0x0c: /* Immunizer */
  case 0x1e: /* Herbal Medicine */
  case 0xa4: /* Antidote Herb */
    return K_CURE;
  case AP_POTION:
  case AP_MEGA_POTION:
  case 0x1f:  /* Max Potion */
  case 0x20:  /* Ancient Potion */
  case 0xa3:  /* Herb */
  case 0x360: /* First-aid Med */
  case 0x366: /* Max Potion from the supply box */
    return K_HEAL;
  default: return K_NONE;
  }
}
/* How far the perks owned take an item's flex: 0 none, 1 faster, 2 and a roll out, 3 none. */
static u32 ap_stage(u32 item) {
  const u32 kind = ap_kind(item);
  if (kind == K_NONE) return 0;
  if ((item == AP_COOL_DRINK || item == AP_HOT_DRINK) && ap_has(AP_HUB)) return 3;
  if (kind == K_HEAL && (item == AP_POTION || item == AP_MEGA_POTION) && ap_has(AP_BOTTOMS_UP))
    return 3;
  /* A heal's road ends in Bottoms Up, for two of them; the others' in Down in One. */
  const u32 first = kind == K_HEAL ? AP_QUICK_POTIONS : AP_QUICK_SWIG;
  const u32 steps = kind == K_HEAL ? 2 : 3;
  u32 n = 0;
  for (u32 k = 0; k < steps; k++) {
    if (ap_has(first + k)) n = k + 1;
  }
  return n;
}

/* The hunter's fields. */
#define AP_FLEX 0x75
#define AP_FLEX_TIMER 0x3f4 /* cleared by the flex before it ends */
#define AP_PRESSED 0x484    /* u32: the buttons pressed this frame */
#define AP_CROSS 0x4000
#define AP_RUN 0x49e        /* u16: the run held, by the × branch's reckoning */
#define AP_RUN_HELD 0x55
#define AP_ROLL_STAMINA 75
/* The flex's rates: the game's, without and with Quick Eating, and half as fast again. */
#define AP_RATE 0x40000000       /* 2.0f */
/* The answers with Quick Eating have a low byte of 1, as has_skill's has, and the others don't,
 * so that even the game's code, which reads only that byte, would take the right rate. */
#define AP_RATE_EATING 0x40599901 /* 3.39998f */
#define AP_RATE_QUICK 0x40400000  /* 3.0f */
#define AP_RATE_QUICK_EATING 0x40a33301 /* 5.09998f */
#define AP_DRIP_FRAMES 3

/* The code after the rate check: the game's five words, and the blob's, which store the call's
 * result as both rates and skip that on 0 (the branches reach the flex's exit, 13 words on). */
#define AP_REWRITE 5
static const u32 ap_game_code[AP_REWRITE] = {
    0x304400ff, /* andi $a0, $v0, 0xff */
    0x24030001, /* li $v1, 1 */
    0x54830006, /* bnel $a0, $v1, +6 */
    0x3c034000, /* lui $v1, 0x4000 (2.0) */
    0x3c034059, /* lui $v1, 0x4059 (3.4) */
};
static const u32 ap_blob_code[AP_REWRITE] = {
    0x1040000a, /* beqz $v0, exit */
    0x00000000, /* nop */
    0xae020094, /* sw $v0, 0x94($s0) */
    0x10000007, /* b exit */
    0xae0200d4, /* sw $v0, 0xd4($s0) */
};
/* Which words tell each code: none starts a JIT block (see the header). */
#define AP_GAME_WORDS 0x0e /* words 1, 2 and 3 */
#define AP_BLOB_WORDS 0x0a /* words 1 and 3 */
static int ap_code_is(const u32 *code, u32 words) {
  const u32 *w = (const u32 *)rf_perks_apothecary_rate;
  for (u32 k = 0; k < AP_REWRITE; k++) {
    if ((words >> k & 1) && w[k] != code[k]) return 0;
  }
  return 1;
}
static int ap_rewritten(void) { return ap_code_is(ap_blob_code, AP_BLOB_WORDS); }
/* The game_task overlay can be loaded again, so this checks every quest frame. */
static void ap_code(void) {
  if (!ap_code_is(ap_game_code, AP_GAME_WORDS)) return;
  u32 *w = (u32 *)rf_perks_apothecary_rate;
  for (u32 k = 0; k < AP_REWRITE; k++) w[k] = ap_blob_code[k];
  sceKernelDcacheWritebackAll();
  sceKernelIcacheInvalidateAll();
}

/* Bottoms Up: the health still to come, and whose. */
static u8 *ap_drip_hunter;
static u32 ap_drip, ap_drip_frame;

static void ap_count(u32 kind) {
  if (!data || kind == K_NONE) return;
  u16 *n = kind == K_HEAL ? &data->gate_heals : &data->gate_drinks;
  if (*n < 0xffff) (*n)++;
}

static int apothecary_progress(const gate_t *g, u32 *out) {
  if (g->kind != G_MILESTONE || (g->what != CT_DRINKS && g->what != CT_HEALS)) return 0;
  *out = g->what == CT_DRINKS ? data->gate_drinks : data->gate_heals;
  return 1;
}

/* The flex's dispatcher call: the effect, then its count, its end, its heal. */
static void ap_effect(struct rf_menu *m) {
  u8 *h = (u8 *)m->args[0];
  const u32 *a = m->args;
  const int flex = h[UNIT_ACTION_GROUP] == 0 && h[UNIT_ACTION] == AP_FLEX;
  const u32 item = *(const u16 *)(h + HUNTER_TOOL);
  const u32 stage = flex ? ap_stage(item) : 0;
  s16 *hp = (s16 *)(h + UNIT_HP), *red = (s16 *)(h + UNIT_HP_RED);
  const s16 hp0 = *hp, red0 = *red;
  m->result = (s32)rf_forward(m, a[0], a[1], a[2], a[3]);
  m->handled = 1;
  if (!flex) return;
  ap_count(ap_kind(item));
  if (stage < 3) return;
  if ((item == AP_POTION || item == AP_MEGA_POTION) && *hp > hp0) {
    ap_drip += (u32)(*hp - hp0);
    ap_drip_hunter = h;
    *hp = hp0;
    *red = red0;
  }
  *(u32 *)(h + AP_FLEX_TIMER) = 0;
  rf_call8(rf_perks_apothecary_end, (u32)h, 0, 4, 0, 0, 0, 0, 0);
}

/* The rate check: the rate, or a roll out and 0. The rate is a float whichever code is there
 * (see AP_RATE_EATING); the roll only with the blob's, which skips the store on 0. */
static void ap_rate(struct rf_menu *m) {
  u8 *h = (u8 *)m->args[0];
  const u32 *a = m->args;
  const s32 skill = (s32)rf_forward(m, a[0], a[1], a[2], a[3]);
  m->handled = 1;
  const int eating = (skill & 0xff) == 1;
  const u32 stage = h[UNIT_ACTION_GROUP] == 0 && h[UNIT_ACTION] == AP_FLEX ? ap_stage(*(const u16 *)(h + HUNTER_TOOL)) : 0;
  m->result = (s32)(stage ? (eating ? AP_RATE_QUICK_EATING : AP_RATE_QUICK)
                          : (eating ? AP_RATE_EATING : AP_RATE));
  if (stage < 2 || !(*(const u32 *)(h + AP_PRESSED) & AP_CROSS) || !ap_rewritten()) return;
  if (*(const u16 *)(h + AP_RUN) >= AP_RUN_HELD) {
    if (*(const s16 *)(h + HUNTER_STAMINA) < AP_ROLL_STAMINA) return;
    rf_call8(rf_perks_apothecary_state, (u32)h, 0, 0x1c, 4, 0, 0, 0, 0);
  } else {
    rf_call8(rf_perks_apothecary_state, (u32)h, 0, 8, 0, 0, 0, 0, 0);
  }
  m->result = 0;
}

/* Hook 8: the flex's two calls. */
static int apothecary_call(struct rf_menu *m) {
  if (!ap_on()) return 0;
  const u32 at = m->site - (u32)rf_perks_apothecary_site;
  if (at >= AP_CALLS || !m->args[0]) return at < AP_CALLS;
  /* The rate check's answer is always a rate once its code is rewritten, so it is answered
   * here even if another callback took the call. */
  if (at == 1) ap_rate(m);
  else if (!m->handled) ap_effect(m);
  return 1;
}

/* Each quest frame: the rate check's code, and a point of Bottoms Up's heal. */
static void apothecary_frame(u8 *hud) {
  (void)hud;
  if (!ap_on()) return;
  if (rf_in_ram_words(rf_perks_apothecary_rate)) ap_code();
  if (!ap_drip || rf_paused(save)) return;
  u8 *h = ap_drip_hunter;
  if (!rf_in_ram_words(h)) {
    ap_drip = 0;
    return;
  }
  s16 *hp = (s16 *)(h + UNIT_HP), *red = (s16 *)(h + UNIT_HP_RED);
  const s16 max = *(const s16 *)(h + UNIT_HP_MAX);
  if (*hp <= 0 || *hp >= max) { /* fainted, or full */
    ap_drip = 0;
    return;
  }
  if (++ap_drip_frame < AP_DRIP_FRAMES) return;
  ap_drip_frame = 0;
  ap_drip--;
  (*hp)++;
  if (*red < *hp) *red = *hp;
}

static void apothecary_loaded(u8 *arg) {
  (void)arg;
  ap_drip = 0;
}

static void apothecary_init(void) {
  ap_drip = 0;
  ap_drip_frame = 0;
  ap_drip_hunter = 0;
  rf_on(RF_HOOK_QUEST_FRAME, apothecary_frame);
  rf_on(RF_HOOK_QUEST_LOAD, apothecary_loaded);
}
