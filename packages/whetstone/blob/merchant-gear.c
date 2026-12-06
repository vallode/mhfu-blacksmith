/*
 * More gear at the weapon merchant: pieces made from the monsters behind you,
 * at several times their list price, as the story goes on. Which pieces and
 * when each opens is worked out per disc (src/game/merchant-stock.ts); see
 * src/patches/merchant-gear.ts for the game's side.
 *
 * Hooks: the menu hook's calls of the merchant's two stock getters, which
 * give back the list his screen is built from, and of the builder's read of
 * a row's price, which is also what buying it costs.
 */
#include "rf.h"

/* Found per disc (src/patches/merchant-gear.ts). */
extern const u8 rf_merchant_weapons[]; /* weapons(shop): the (category, ID) list */
extern const u8 rf_merchant_armor[];   /* armor(shop): the same */
extern const u8 rf_merchant_price[];   /* price(save, category, id) */
extern const u8 rf_merchant_price_site[]; /* the builder's call of it */
extern const u8 rf_merchant_story[];   /* story(town, step): whether the story is that far */
extern const u8 rf_merchant_cleared[]; /* cleared(save, quest) */
extern u32 *const rf_merchant_town[];  /* the global story() takes */
extern u32 *const rf_merchant_save[];  /* the global holding the save */
/* The stock: u16 count, u16 0, then u16 ID, u8 category, u8 gate each. */
extern const u8 rf_merchant_stock[];

#define PRICE_TIMES 4
#define GATES 7
#define STORY_GATES 5  /* gates 0-4: story steps 2-6 */
#define FIRST_STEP 2
#define ARMOR_CATEGORIES 5
#define LIST_END 0xffff
#define ROWS 1261 /* entries the builder reads, the end's among them */

struct entry {
  u16 id;
  u8 category;
  u8 gate;
};

/* High Rank's two gates: a Guild or a Village urgent. */
static const u16 URGENTS[GATES - STORY_GATES][2] = {{2120, 11107}, {2201, 11201}};

static u16 list[ROWS * 2];

static const struct entry *stock(u32 *count) {
  *count = *(const u16 *)rf_merchant_stock;
  return (const struct entry *)(rf_merchant_stock + 4);
}

static u32 open_gates(void) {
  u32 open = 0;
  for (u32 gate = 0; gate < STORY_GATES; gate++) {
    const u32 step = rf_call8(rf_merchant_story, (u32)*rf_merchant_town, FIRST_STEP + gate, 0, 0, 0,
                              0, 0, 0);
    if (step & 0xff) open |= 1 << gate;
  }
  for (u32 gate = STORY_GATES; gate < GATES; gate++) {
    for (u32 k = 0; k < 2; k++) {
      const u32 quest = URGENTS[gate - STORY_GATES][k];
      if (rf_call8(rf_merchant_cleared, (u32)*rf_merchant_save, quest, 0, 0, 0, 0, 0, 0) & 0xff)
        open |= 1 << gate;
    }
  }
  return open;
}

/* The game's list with the open part of the stock after it. */
static const u16 *extend(const u16 *game, u32 weapons) {
  u32 n = 0;
  while (n < ROWS - 1 && game[n * 2] != LIST_END) {
    list[n * 2] = game[n * 2];
    list[n * 2 + 1] = game[n * 2 + 1];
    n++;
  }
  const u32 open = open_gates();
  u32 count;
  const struct entry *e = stock(&count);
  for (u32 k = 0; k < count && n < ROWS - 1; k++) {
    if ((e[k].category >= ARMOR_CATEGORIES) != weapons || !(open & (1 << e[k].gate))) continue;
    list[n * 2] = e[k].category;
    list[n * 2 + 1] = e[k].id;
    n++;
  }
  list[n * 2] = LIST_END;
  list[n * 2 + 1] = 0;
  return list;
}

static void hook(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled) return;
  const u32 weapons = call->game == rf_merchant_weapons;
  if (weapons || call->game == rf_merchant_armor) {
    call->handled = 1;
    const u16 *game = (const u16 *)rf_call8(call->game, call->args[0], 0, 0, 0, 0, 0, 0, 0);
    call->result = (s32)extend(game, weapons);
    return;
  }
  if (call->site != (u32)rf_merchant_price_site) return;
  const u32 save = call->args[0], category = call->args[1] & 0xff, id = call->args[2] & 0xffff;
  call->handled = 1;
  u32 price = rf_call8(call->game, save, category, id, 0, 0, 0, 0, 0);
  u32 count;
  const struct entry *e = stock(&count);
  for (u32 k = 0; k < count; k++) {
    if (e[k].id == id && e[k].category == category) {
      price *= PRICE_TIMES;
      break;
    }
  }
  call->result = (s32)price;
}

void rf_merchant_gear_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  rf_on(RF_HOOK_MENU, hook);
}
