/*
 * Chef present bubbles: a Felyne Kitchen chef with a present for the hunter
 * gets the speech bubble people in town have. See src/patches/chef-bubble.ts,
 * which finds the game's addresses on each disc.
 *
 * The game rolls what a chef says when the hunter talks to them, so nothing
 * says beforehand that one has a present. This makes the same roll, with the
 * same odds, when the game asks whether the chef gets a bubble, and keeps it
 * where the talk looks for it: the chef's talk flags in the save.
 *
 * Hooks: the menu hook's call of the chef's check, check(town, npc, bubble),
 * which the town makes with bubble 1 for as long as the chef has none.
 */
#include "rf.h"

/* Found per disc (src/patches/chef-bubble.ts). */
extern const u8 rf_chef_check[];  /* check(town, npc, bubble): the chef's, talk or bubble */
extern const u8 rf_chef_mark[];   /* mark(town, npc, bubble): the bubble, unless town can't show one */
extern const u8 rf_chef_rand[];   /* rand(generator, 1) */
extern u8 *const rf_chef_random[]; /* the global holding that generator */
extern u8 *const rf_chef_save[];  /* the global holding the save */

#define NPC_CHEF 0x1e6   /* u16: which chef */
#define CHEFS 0x696fc    /* in the save */
#define CHEF_BYTES 0x70
#define CHEF_COUNT 5
#define CHEF_TALK 0xe    /* u8: the talk's flags, but for MET cleared by a quest */
#define MET 0x01         /* has introduced themselves */
#define CHATTED 0x02     /* only small talk left */
#define PRESENT 0x04     /* has a present, until CHATTED says it's handed over */
#define ASKED 0x08       /* has asked for items */
#define REWARD 0x20      /* got them: the thanks' present, until CHATTED */

static void hook(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled || call->game != rf_chef_check) return;
  const u32 town = call->args[0], npc = call->args[1], bubble = call->args[2];
  call->handled = 1;
  call->result = (s32)rf_call8(call->game, town, npc, bubble, 0, 0, 0, 0, 0);
  if (!(bubble & 0xff)) return;
  const u32 index = *(const u16 *)(npc + NPC_CHEF);
  if (index >= CHEF_COUNT) return;
  u8 *talk = *rf_chef_save + CHEFS + index * CHEF_BYTES + CHEF_TALK;
  if (!(*talk & MET)) return;
  if (!(*talk & (CHATTED | PRESENT | ASKED | REWARD))) {
    /* The talk's own roll: 5 in 8 small talk, 2 a present, 1 a request. */
    const u32 roll = rf_call8(rf_chef_rand, (u32)*rf_chef_random, 1, 0, 0, 0, 0, 0, 0) & 7;
    *talk |= roll < 5 ? CHATTED : roll < 7 ? PRESENT : ASKED;
  }
  if ((*talk & (PRESENT | REWARD)) && !(*talk & CHATTED)) {
    rf_call8(rf_chef_mark, town, npc, bubble, 0, 0, 0, 0, 0);
  }
}

void rf_chef_bubble_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  rf_on(RF_HOOK_MENU, hook);
}
