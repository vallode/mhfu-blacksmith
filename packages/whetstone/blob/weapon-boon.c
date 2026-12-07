/*
 * Weapon boons (smithy.weaponNames): what the smith worked into the equipped
 * weapon (weapon-rite.c) is on the hunter's stats, in the menus and in quests.
 *
 * Attack is the hunter's own method, in its vtables, which this points here:
 * it works out the attack from the start each time, for the player's hunter
 * only. Affinity is the weapon getter's, and element and status the routine
 * that raises them for skills, each on hook 8. See
 * src/patches/weapon-boon.ts, which finds the addresses below on each disc.
 */
#include "weapon-history.h"

extern const u8 rf_boon_attack[];      /* attack(hunter) */
extern const u8 rf_boon_getter[];      /* getter(hunter, kind): kind 8 is affinity */
extern const u8 rf_boon_raise[];       /* raise(hunter, flag, value): an element or status */
extern u8 *const rf_boon_game[];       /* its +0x28: the player's hunter's index */
extern u32 *const rf_boon_vtables[];   /* data: the entries that hold rf_boon_attack, then 0 */

#define EQUIPPED_WEAPON 0x44c0
#define KIND_AFFINITY 8
#define H_INDEX 0x1e6
#define H_ATTACK_FACTOR 0x380 /* float: the attack / 100 */
#define H_ATTACK 0x420
#define H_WEAPON_TYPE 0x4e9
#define H_WEAPON_ID 0x4ea

static u8 *save;

/* How many of the boons of a kind the hunter's weapon has. */
static u32 boons(const u8 *hunter, u32 kind) {
  const u8 *game = *rf_boon_game;
  if (!save || !hunter || !game || *(const u16 *)(hunter + H_INDEX) != game[0x28]) return 0;
  const u32 slot = *(const u16 *)(save + EQUIPPED_WEAPON);
  if (slot >= SLOTS) return 0;
  const u8 *piece = save + BOX + slot * SLOT_BYTES;
  if (!piece[0] || piece[1] != hunter[H_WEAPON_TYPE] ||
      *(const u16 *)(piece + 2) != *(const u16 *)(hunter + H_WEAPON_ID)) {
    return 0;
  }
  const weapon_history *history = (const weapon_history *)(save + HISTORY);
  for (u32 i = 0; i < RECORDS; i++) {
    const weapon_record *r = &history->records[i];
    if (r->slot != slot + 1 || r->type != piece[1]) continue;
    u32 n = 0;
    for (u32 k = 0; k < BOONS; k++) n += r->boons[k] == kind;
    return n;
  }
  return 0;
}

/* `value` with n boons of `percent` each, at least 1 each. */
static u32 raised(u32 value, u32 n, u32 percent) {
  u32 each = value * percent / 100;
  if (!each) each = 1;
  return value ? value + n * each : 0;
}

static void attack(u8 *hunter) {
  ((void (*)(u8 *))rf_boon_attack)(hunter);
  const u32 n = boons(hunter, BOON_ATTACK);
  if (!n) return;
  const u32 value = raised(*(const u16 *)(hunter + H_ATTACK), n, 4);
  *(u16 *)(hunter + H_ATTACK) = (u16)value;
  /* The blob is soft-float, so the division is in asm. */
  register u32 r8 __asm__("$8") = value;
  register u32 r9 __asm__("$9") = 100;
  register u8 *r10 __asm__("$10") = hunter + H_ATTACK_FACTOR;
  __asm__ volatile(".set push\n.set hardfloat\n.set noreorder\n"
                   "mtc1 $8,$f0\nmtc1 $9,$f1\ncvt.s.w $f0,$f0\ncvt.s.w $f1,$f1\n"
                   "div.s $f0,$f0,$f1\nnop\nswc1 $f0,0($10)\n.set pop"
                   :
                   : "r"(r8), "r"(r9), "r"(r10)
                   : "memory");
}

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled) return;
  u32 kind;
  if (m->game == rf_boon_getter && (m->args[1] & 0xff) == KIND_AFFINITY) kind = BOON_AFFINITY;
  else if (m->game == rf_boon_raise) kind = BOON_ELEMENT;
  else return;
  const u32 n = boons((const u8 *)m->args[0], kind);
  if (!n) return;
  const u32 result =
      rf_call8(m->game, m->args[0], m->args[1], m->args[2], m->args[3], 0, 0, 0, 0);
  m->handled = 1;
  if (kind == BOON_AFFINITY) {
    /* The getter's is a signed byte, and no hit is surer than a critical. */
    const s32 affinity = (s8)result + (s32)n * 15;
    m->result = affinity > 100 ? 100 : affinity;
  } else {
    m->result = (s32)raised(result & 0xffff, n, 15);
  }
}

void rf_weapon_boon_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  for (u32 k = 0; rf_boon_vtables[k]; k++) *rf_boon_vtables[k] = (u32)attack;
  rf_on(RF_HOOK_MENU, menu);
}
