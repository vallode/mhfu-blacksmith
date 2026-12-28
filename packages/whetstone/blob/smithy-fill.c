/*
 * The smithy's lists without the wait: Create's weapons of a class, Armorcraft's pieces of a
 * part and the decorations each open with one call that asks the game's `creatable` of every
 * entry, which counts each of its materials in the whole Item Box (up to 1,000 slots), some
 * 1,300 times over for the armor of a part, which held the game for four frames.
 *
 * This counts the box once as such a call (`fill`) starts and answers the counts asked for
 * inside it, then forgets them as it returns: nothing is taken, bought or crafted inside one, so
 * they can't be old. Which entries are listed, and how, is still the game's own code's to say.
 * The pouch's counts are pouch-slots.c's, as ever.
 *
 * It isn't one of hook 8's callbacks: runtime.c asks it ahead of them (as it does pouch-slots.c
 * of the pouch's counts), as going through them all took as long as the counting.
 *
 * It's in the town bank whole, as the smithy is only in town; src/patches/smithy-fill.ts finds
 * the calls.
 */
#include "rf.h"
#include "rf-util.h"

/* The three that fill a list: `fill(object)`. */
extern const u8 rf_fill_weapons[], rf_fill_armor[], rf_fill_decorations[];
extern const u8 rf_fill_box_count[]; /* count(_, item): how many the box holds */
extern const u8 rf_fill_box_room[];  /* room(_, item): how many more it takes, 99 a slot */
extern const u8 rf_fill_items[];     /* the items' records */
u32 rf_fill_box_slots(const u8 *save); /* the game's: the box's slots, by the pages it has */

#define COUNT_NO_LIMIT 999 /* the box's count of such an item, however many a slot says */
#define SLOT_MOST 99

static const u8 *save;
static u8 filling;
static s32 counts[ITEM_IDS];
static s32 rooms[ITEM_IDS]; /* in its own slots */
static s32 empty;           /* slots */

/* As the game's count and room add them up. */
static void count_box(void) {
  for (u32 k = 0; k < ITEM_IDS; k++) counts[k] = rooms[k] = 0;
  empty = 0;
  const u16 *slot = (const u16 *)(save + SAVE_ITEM_BOX);
  for (u32 n = rf_fill_box_slots(save); n--; slot += 2) {
    const u32 item = slot[0];
    empty += !item;
    if (!item || item >= ITEM_IDS) continue;
    if (rf_fill_items[item * ITEM_RECORD + ITEM_CARRY] == ITEM_NO_LIMIT) {
      counts[item] = COUNT_NO_LIMIT;
      continue;
    }
    counts[item] += (s16)slot[1];
    rooms[item] += SLOT_MOST - (s16)slot[1];
  }
}

/* Whether a call of hook 8's is one of these, which no feature's callback needs then. */
int rf_smithy_fill(struct rf_menu *m) {
  if (!save) return 0;
  const u32 room = m->game == rf_fill_box_room;
  if (room || m->game == rf_fill_box_count) {
    const u32 item = m->args[1] & 0xffff;
    if (filling && item && item < ITEM_IDS) {
      const u32 none = rf_fill_items[item * ITEM_RECORD + ITEM_CARRY] == ITEM_NO_LIMIT;
      m->result = !room ? counts[item] : none ? 0 : rooms[item] + empty * SLOT_MOST;
      m->handled = 1;
    }
    return 1;
  }
  if (m->game != rf_fill_weapons && m->game != rf_fill_armor && m->game != rf_fill_decorations) return 0;
  count_box();
  filling = 1;
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  filling = 0;
  m->handled = 1;
  return 1;
}

void rf_smithy_fill_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  filling = 0;
}
