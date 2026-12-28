/*
 * Wide Area shares more items (hunter.wideArea): the game shares a Potion,
 * Herb, Antidote, Power Seed and Armor Seed with the hunters in the area;
 * with this, Mega Potion, First-Aid Med, Herbal Medicine, Antidote Herb,
 * Immunizer, Cool Drink and Hot Drink too, and at +2 Demondrug, Armorskin
 * and their Mega ones. See src/patches/wide-area.ts, which finds the game's
 * addresses on each disc.
 *
 * As the game's own shares do, one lands on the console of the hunter it's
 * for: when another hunter's packet says they used an item, the receiver
 * calls the item's effect with that hunter, and that effect gives the hunter
 * playing here their share. This takes that call (hook 8, rf_wide_site),
 * makes it, then gives the shares the game has none for. The hunter's own
 * items come from another call, so nothing is ever shared with its user.
 *
 * Each share is what the game does for the item's user, by its own routines,
 * so the receiver's skills, perks and pacts count (Recovery Speed, Item
 * Duration, Acclimation, Dry), and a drink's notice shows: +1 gives half the health or time, +2 all of it. A share never cuts
 * short or weakens what the hunter already has.
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/wide-area.ts). */
extern const u8 rf_wide_site[];     /* its call's number: the receiver's item effect */
extern u8 *const rf_wide_units[];   /* the unit manager's global */
extern const u8 rf_wide_skill[];    /* has_skill(hunter, skill) */
extern const u8 rf_wide_kitchen[];  /* has_kitchen_skill(hunter, skill) */
extern const u8 rf_wide_heal[];     /* heal(hunter, health) */
extern const u8 rf_wide_cure[];     /* cure(hunter): poison */
extern const u8 rf_wide_duration[]; /* duration(hunter, frames): with Item Duration's */
extern const u8 rf_wide_effect[];   /* effect(hunter, 0, kind, 10, 0), its size in $f12 */

extern const u8 rf_wide_notice[];   /* notice(hud, 0, line, 0): a line on screen */
extern u8 *const rf_wide_hud[];     /* the HUD's global */

/* With the Guild perks in (perks-acclimation.c): a Hot or Cool Drink's frames with Acclimation's. */
__attribute__((weak)) u32 rf_perks_drink(u32 frames, u32 cool);

#define WIDE_AREA_1 0x5d
#define WIDE_AREA_2 0x5e
#define KITCHEN_MEDIC 5    /* the one that makes an Antidote Herb certain */

#define DEMONDRUG 0x38a    /* s8: attack until a faint */
#define ARMORSKIN 0x38b    /* s8: defense until a faint */
#define DRINK_FRAMES 18000  /* 10 minutes */

/* The effect's kinds, and its size as the game gives it, 4.0. */
enum { FX_HEAL, FX_CURE, FX_ATTACK, FX_DEFENSE, FX_COOL = 5, FX_HOT, FX_IMMUNIZER };
#define FX_SIZE 0x40800000
/* The notices' lines: "Heat endurance increased!", "Cold ..." and the Immunizer's. */
enum { LINE_COOL = 0x10, LINE_HOT, LINE_IMMUNIZER = 0x17 };

static u8 *save;

static int asks(const u8 *fn, const u8 *h, u32 skill) {
  return (rf_call8(fn, (u32)h, skill, 0, 0, 0, 0, 0, 0) & 0xff) != 0;
}

/* effect(h, 0, kind, 10, 0). Its float goes in $f12, set just before the call. */
static void sparkle(u8 *h, u32 kind) {
  register u32 r4 __asm__("$4") = (u32)h;
  register u32 r5 __asm__("$5") = 0;
  register u32 r6 __asm__("$6") = kind;
  register u32 r7 __asm__("$7") = 10;
  register u32 r8 __asm__("$8") = 0;
  register u32 r24 __asm__("$24") = FX_SIZE;
  register u32 r25 __asm__("$25") = (u32)rf_wide_effect;
  __asm__ volatile(".set push\n.set hardfloat\n.set noreorder\nmtc1 $24,$f12\njalr $25\nnop\n"
                   ".set pop"
                   : "+r"(r4), "+r"(r5), "+r"(r6), "+r"(r7), "+r"(r8), "+r"(r24), "+r"(r25)
                   :
                   : "$1", "$2", "$3", "$9", "$10", "$11", "$12", "$13", "$14", "$15", "$31",
                     "hi", "lo", "memory");
}

/* Under the party's Soullink each hunter's heal adds to the one health, as with the game's Potion share. */
static void heal(u8 *me, u32 health, u32 level) {
  rf_call8(rf_wide_heal, (u32)me, level == 2 ? health : health / 2, 0, 0, 0, 0, 0, 0);
}

static void cure(u8 *me) {
  rf_call8(rf_wide_cure, (u32)me, 0, 0, 0, 0, 0, 0, 0);
  sparkle(me, FX_CURE);
}

/* A drink's timer at `at` and its notice, unless it has longer to go. */
static void drink(u8 *me, u32 at, u32 kind, u32 line, u32 level) {
  u32 frames = rf_call8(rf_wide_duration, (u32)me, level == 2 ? DRINK_FRAMES : DRINK_FRAMES / 2,
                              0, 0, 0, 0, 0, 0) & 0xffff;
  u16 *left = (u16 *)(me + at);
  if (rf_perks_drink && at != HUNTER_IMMUNIZER_TIME) frames = rf_perks_drink(frames, at == HUNTER_COOL_TIME);
  if (*left < frames) {
    *left = (u16)frames;
    u8 *hud = *rf_wide_hud;
    if (rf_in_ram_words(hud)) rf_call8(rf_wide_notice, (u32)hud, 0, line, 0, 0, 0, 0, 0);
  }
  sparkle(me, kind);
}

/* Demondrug's and Armorskin's: at +2 only, as they last until a faint. */
static void tonic(u8 *me, u32 at, s32 amount, u32 kind, u32 level) {
  if (level != 2) return;
  s16 *down = (s16 *)(me + HUNTER_DEFENSE_DOWN);
  s8 *up = (s8 *)(me + at);
  if (at == ARMORSKIN && *down) *down = 0; /* clears that instead */
  else if (*up < amount) *up = (s8)amount;
  sparkle(me, kind);
}

/* `user`, another hunter with Wide Area, has used `item`: this hunter's share. */
static void share(u8 *me, const u8 *user, u32 item, u32 level) {
  switch (item) {
  case 0x08: /* Mega Potion */
    heal(me, 50, level);
    sparkle(me, FX_HEAL);
    break;
  case 0x360: /* First-Aid Med */
    heal(me, 30, level);
    sparkle(me, FX_HEAL);
    break;
  case 0x1e: /* Herbal Medicine */
    heal(me, 10, level);
    cure(me);
    break;
  case 0xa4: /* Antidote Herb: only when it worked for its user, by the game's own test */
    if ((*(const u16 *)(user + UNIT_ROLL) & 1) || asks(rf_wide_kitchen, user, KITCHEN_MEDIC)) cure(me);
    break;
  case 0x0c: drink(me, HUNTER_IMMUNIZER_TIME, FX_IMMUNIZER, LINE_IMMUNIZER, level); break;
  case 0x15: drink(me, HUNTER_COOL_TIME, FX_COOL, LINE_COOL, level); break;
  case 0x16: drink(me, HUNTER_HOT_TIME, FX_HOT, LINE_HOT, level); break;
  case 0x0f: tonic(me, DEMONDRUG, 3, FX_ATTACK, level); break;
  case 0x10: tonic(me, DEMONDRUG, 5, FX_ATTACK, level); break;
  case 0x12: tonic(me, ARMORSKIN, 10, FX_DEFENSE, level); break;
  case 0x13: tonic(me, ARMORSKIN, 20, FX_DEFENSE, level); break;
  }
}

/* The hunter playing here, if they can take a share from `user`: up, and in the same area. */
static u8 *receiver(const u8 *user) {
  u8 *units = *rf_wide_units;
  const u32 n = save[SAVE_HUNTER];
  if (!rf_in_ram_words(units) || !rf_in_ram_words(user) || n >= PLAYERS_COUNT) return 0;
  u8 *me = ((u8 **)(units + UNITS_SLOTS))[n];
  if (!rf_in_ram_words(me) || me == user) return 0;
  if (*(const s16 *)(me + UNIT_HP) <= 0) return 0;
  return *(const u16 *)(me + UNIT_AREA) == *(const u16 *)(user + UNIT_AREA) ? me : 0;
}

static void menu(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (c->site != (u32)rf_wide_site || c->handled) return;
  const u8 *user = (const u8 *)c->args[0];
  c->handled = 1;
  c->result = (s32)rf_forward(c, c->args[0], c->args[1], c->args[2], c->args[3]);
  u8 *me = receiver(user);
  if (!me) return;
  const u32 level = asks(rf_wide_skill, user, WIDE_AREA_2) ? 2 : asks(rf_wide_skill, user, WIDE_AREA_1);
  if (level) share(me, user, *(const u16 *)(user + HUNTER_TOOL), level);
}

void rf_wide_area_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  rf_on(RF_HOOK_MENU, menu);
}
