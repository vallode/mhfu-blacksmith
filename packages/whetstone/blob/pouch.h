/*
 * The item pouch as item-sets.c and put-all.c walk it: its slots, with more
 * pouch slots (pouch-slots.c), and the item bar after it changed.
 */
#ifndef POUCH_H
#define POUCH_H

extern const u8 rf_item_bar_hunter[]; /* hunter(object, index), the one a prompt is for too */
extern u8 *const rf_item_bar_object[];
extern const u8 rf_item_bar[]; /* bar(hunter): the item bar, after the pouch changed */

/*
 * More pouch slots (pouch-slots.c): the live pouch, where slots 24 on are, and
 * its slots N; and the town's window back at its first slot, so the save's 24
 * are its first 24.
 */
__attribute__((weak)) u16 *rf_pouch_live(void);
__attribute__((weak)) u32 rf_pouch_size(void);
__attribute__((weak)) void rf_pouch_home(void);

/* A pouch slot, as the save and the live pouch hold it. */
typedef struct {
  u16 item;
  s16 amount;
} slot_t;

/*
 * The pouch's slots, into `p` (RF_POUCH_MAX of them); how many it has. With
 * more pouch slots the town's window must be home (rf_pouch_home), so the
 * save's 24 are the live pouch's first 24 and the rest are only in the live
 * pouch.
 */
static inline u32 rf_pouch_slots(u8 *save, slot_t **p) {
  slot_t *game = (slot_t *)(save + SAVE_POUCH);
  u16 *w = rf_pouch_live && rf_pouch_size ? rf_pouch_live() : 0;
  u32 n = w ? rf_pouch_size() : RF_POUCH_SLOTS;
  if (n > RF_POUCH_MAX) n = RF_POUCH_MAX;
  if (n < RF_POUCH_SLOTS) n = RF_POUCH_SLOTS;
  for (u32 k = 0; k < n; k++) p[k] = k < RF_POUCH_SLOTS ? &game[k] : (slot_t *)(w + k * 2);
  return n;
}

/* The local hunter, as the item bar has it; 0 before there is one. */
static inline u8 *rf_pouch_hunter(u8 *save) {
  if (!*rf_item_bar_object) return 0;
  return ((u8 * (*)(u8 *, u32)) rf_item_bar_hunter)(*rf_item_bar_object, save[SAVE_HUNTER]);
}

/* The item bar again, after the pouch changed. */
static inline void rf_pouch_bar(u8 *save) {
  u8 *hunter = rf_pouch_hunter(save);
  if (hunter) ((void (*)(u8 *))rf_item_bar)(hunter);
}

#endif
