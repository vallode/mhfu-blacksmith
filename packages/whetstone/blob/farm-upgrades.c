/*
 * Farm upgrades: the farm's Renovate list gets a Seed Shed and a Fertilizer
 * Shed, bought with Pokke Points as the game's own rows are. Harvest all
 * (harvest.c) replants the field only with the Seed Shed and refertilizes
 * only with the Fertilizer Shed, and with the Seed Shed the farm's restock
 * after a quest replants first. See src/patches/farm-upgrades.ts, which
 * finds the game's calls and addresses below on each disc.
 *
 * Hooks, on the menu hook's calls: the Renovate list's builder (the sheds'
 * rows go in after the Field Rows), its purchase (a shed's bit in the farm's
 * +6, where the game keeps the Casting Machine's and the others'), the
 * list's name and description lookups, and the quest end's restock of the
 * farm.
 *
 * The sheds' rows take kinds 1 and 4, which the game names but never lists
 * (a farm's first Field Row and Fishing Pier): the builder makes no row for
 * them and the purchase only takes their price. The game reads their icon and
 * price from its table by kind, so this writes theirs there, for good: only
 * the Renovate menu reads that table (its row helpers, the list and the
 * description box, all in lobby_task; nothing in the EBOOT or game_task, on
 * EU and JP), and it lists kinds 1 and 4 only as the sheds.
 *
 * The sheds are sold only where they do something: with Harvest all's
 * restock and the Item Box's count and take on the disc (harvest.c's), and
 * the Fertilizer Shed only once the Seed Shed is built, as it fertilizes
 * only the rows the Seed Shed replants; until then it's listed locked (status
 * 2), as the game lists an upgrade whose first level isn't built.
 */
#include "rf.h"

/* Found per disc (src/patches/farm-upgrades.ts). */
extern const u8 rf_farm[];            /* the farm's offset in the save */
extern const u8 rf_renovate_build[];  /* build(menu): the list's rows */
extern const u8 rf_renovate_buy[];    /* buy(menu): the cursor's row */
extern const u8 rf_renovate_name[];   /* name(object, kind) */
extern const u8 rf_renovate_about[];  /* about(object, kind): its description */
extern const u8 rf_renovate_open[];   /* open(menu, row, kind): its price, status 0 or 1 (short) */
extern const u8 rf_renovate_done[];   /* done(menu, row, kind): status 3 */
extern u8 rf_renovate_icons[];        /* by kind: u8 icon, u8 colour, u16 price */
extern const u8 rf_farm_restock[];    /* restock(object): the farm's, after a quest */
/* Harvest all's (harvest.c), 0 when it isn't on the disc or found no Item Box stock. */
extern const u8 rf_box_count[] __attribute__((weak));
extern const u8 rf_box_take[] __attribute__((weak));

/* What harvest.c looks for (rf.h): the sheds are on this disc. */
const u8 rf_farm_sheds[4] = {1};

/* The menu's object. */
#define MENU_LOCKED 3 /* s8: a list of locked rows, and nothing to buy */
#define MENU_PAGES 0xa /* u16 */
#define MENU_CURSOR 0xc
#define MENU_COUNT 0x10
#define MENU_ROWS 0x1c
#define ROW_BYTES 12
#define ROW_KIND 8 /* u16 */
#define ROW_STATUS 4 /* u32 */
#define LOCKED 2
#define MOST_ROWS 27
#define PER_PAGE 8

#define FIELD_ROW_1 2 /* the kinds the sheds go after */
#define FIELD_ROW_2 3
#define FACILITIES 6

#define SHEDS 2
static const struct {
  u16 kind;
  u8 bit, icon, colour;
  u16 price;
  const char *name, *about;
} sheds[SHEDS] = {
    {1, RF_SEED_SHED, 18, 2, 1500, "Seed Shed",
     "Emptied field rows\nare resown with\nseed from the box."},
    {4, RF_FERTILISER_SHED, 8, 4, 2500, "Fertilizer Shed",
     "Resown rows get\ntheir fertilizer\nagain from the box."},
};

static u8 *save;

static u8 *farm(void) { return save + (u32)rf_farm; }

static s32 shed_of(u32 kind) {
  for (u32 k = 0; k < SHEDS; k++) {
    if (sheds[k].kind == kind) return (s32)k;
  }
  return -1;
}

/* The game's list, then the sheds after the Field Rows. */
static void build(struct rf_menu *m) {
  u8 *menu = (u8 *)m->args[0];
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  m->handled = 1;
  if ((s8)menu[MENU_LOCKED]) return;
  if (!rf_harvest_restock || !(u32)rf_box_count || !(u32)rf_box_take) return;
  u32 count = *(u32 *)(menu + MENU_COUNT);
  if (count + SHEDS > MOST_ROWS) return;
  u32 at = 0;
  for (u32 k = 0; k < count; k++) {
    const u32 kind = *(u16 *)(menu + MENU_ROWS + k * ROW_BYTES + ROW_KIND);
    if (kind == FIELD_ROW_1 || kind == FIELD_ROW_2) at = k + 1;
  }
  for (u32 k = count * ROW_BYTES; k-- > at * ROW_BYTES;) {
    menu[MENU_ROWS + k + SHEDS * ROW_BYTES] = menu[MENU_ROWS + k];
  }
  for (u32 k = 0; k < SHEDS; k++) {
    u8 *icon = rf_renovate_icons + sheds[k].kind * 4;
    icon[0] = sheds[k].icon;
    icon[1] = sheds[k].colour;
    *(u16 *)(icon + 2) = sheds[k].price;
    u8 *row = menu + MENU_ROWS + (at + k) * ROW_BYTES;
    const u32 built = farm()[FACILITIES] & sheds[k].bit;
    rf_call8(built ? rf_renovate_done : rf_renovate_open, (u32)menu, (u32)row, sheds[k].kind, 0,
             0, 0, 0, 0);
    if (!built && sheds[k].bit == RF_FERTILISER_SHED && !(farm()[FACILITIES] & RF_SEED_SHED)) {
      *(u32 *)(row + ROW_STATUS) = LOCKED;
    }
  }
  count += SHEDS;
  *(u32 *)(menu + MENU_COUNT) = count;
  *(u16 *)(menu + MENU_PAGES) = (u16)((count + PER_PAGE - 1) / PER_PAGE);
}

/* The game takes the price; a shed's row then builds the shed. */
static void buy(struct rf_menu *m) {
  u8 *menu = (u8 *)m->args[0];
  const u32 locked = (s8)menu[MENU_LOCKED];
  const u32 row = *(u32 *)(menu + MENU_CURSOR);
  const u32 kind = *(u16 *)(menu + MENU_ROWS + row * ROW_BYTES + ROW_KIND);
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  m->handled = 1;
  const s32 shed = shed_of(kind);
  if (!locked && shed >= 0) farm()[FACILITIES] |= sheds[shed].bit;
}

static void text(struct rf_menu *m, u32 about) {
  const s32 shed = shed_of(m->args[1] & 0xffff);
  if (shed < 0) return;
  m->result = (s32)(about ? sheds[shed].about : sheds[shed].name);
  m->handled = 1;
}

static void hook(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled) return;
  if (m->game == rf_renovate_build) build(m);
  else if (m->game == rf_renovate_buy) buy(m);
  else if (m->game == rf_renovate_name) text(m, 0);
  else if (m->game == rf_renovate_about) text(m, 1);
  else if (m->game == rf_farm_restock) {
    /* Replanted before the restock, which grows any plot with a seed and nothing on it. */
    if (rf_harvest_restock) rf_harvest_restock();
  }
}

void rf_farm_upgrades_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  rf_on(RF_HOOK_MENU, hook);
}
