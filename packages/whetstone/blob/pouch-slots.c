/*
 * More pouch slots (for testing in game, ModsOptions.pouchSlots; the Guild
 * perks later): the item pouch grows from 24 slots to rf_pouch_slots.
 *
 * src/patches/pouch-slots.ts moves the live pouch (W, save +0x6AEA6) into
 * rf_save_data's `pouch`, where it has room for RF_POUCH_MAX slots and the
 * bow's marker after them, and lists the bounds of the game's loops over it:
 * rf_pouch_eboot in the EBOOT, rf_pouch_quest in game_task, each an
 * (address, the game's word) pair. A bound is 0x18 (the slots), 0x17 (the
 * last one), 0x19 (the bow's bar, which takes the marker too) or 3 (the
 * START menu Items list's pages of 8); this writes the same bound for the
 * slots here. The EBOOT's are written once a
 * save loads; game_task's whenever it's in, as lobby_task shares its
 * address: each word is checked against the game's first.
 *
 * The game's other copies of the pouch (the save's P, the hunter's H, the
 * stash S) keep their 24. Slots 24 on live only here, which the save keeps:
 * departure and the quest's end copy the first 24 between P and W, and the
 * rest stay as they are. A quest that hands out a pouch of its own stashes
 * P in S (the game's test is rf_pouch_stashing) and gives it back at its
 * end; this stashes slots 24 on with it, and gives them back once game_task
 * has gone.
 */
#include "rf.h"

/* Constant, not an address: the pouch's slots, 24 to RF_POUCH_MAX. */
extern const u8 rf_pouch_slots[];
extern const u32 rf_pouch_eboot[];
extern const u32 rf_pouch_quest[];
/* The game's: nonzero when the quest starting hands out a pouch of its own. */
u32 rf_pouch_stashing(void);

void sceKernelDcacheWritebackAll(void);
void sceKernelIcacheInvalidateAll(void);

#define GAME_SLOTS 24
#define EXTRA (RF_POUCH_MAX - GAME_SLOTS)
#define GAME_PAGES 3 /* of 8 slots */

static u16 stash[EXTRA][2];
static u8 stashed; /* slots 24 on are in `stash` until game_task goes */
static u8 checked; /* this quest's stash test is done */

static u32 slots(void) {
  const u32 n = (u32)rf_pouch_slots;
  return n < GAME_SLOTS ? GAME_SLOTS : n > RF_POUCH_MAX ? RF_POUCH_MAX : n;
}

/* Whether a site holds the game's instruction, with its bound or one this wrote. */
static int is_bound(const u32 *site) {
  const u32 now = *(const u32 *)site[0], game = site[1];
  const u32 bound = game & 0xffff, imm = now & 0xffff;
  return (now & 0xffff0000) == (game & 0xffff0000) && imm >= bound && imm <= bound + EXTRA;
}

/* Writes each site's bound for `n` slots; whether any word changed. */
static int write_bounds(const u32 *site, u32 n) {
  int changed = 0;
  for (; site[0]; site += 2) {
    if (!is_bound(site)) continue;
    u32 *w = (u32 *)site[0];
    const u32 bound = site[1] & 0xffff;
    const u32 want = bound == GAME_PAGES ? n / 8 : bound + n - GAME_SLOTS;
    if ((*w & 0xffff) == want) continue;
    *w = (*w & 0xffff0000) | want;
    changed = 1;
  }
  return changed;
}

static void flush(void) {
  sceKernelDcacheWritebackAll();
  sceKernelIcacheInvalidateAll();
}

/* Whether game_task's code is in (lobby_task's shares its address). */
static int quest_in(void) {
  if (!rf_pouch_quest[0]) return 0;
  for (const u32 *site = rf_pouch_quest; site[0]; site += 2) {
    if (!is_bound(site)) return 0;
  }
  return 1;
}

static void quest_bounds(void) {
  if (quest_in() && write_bounds(rf_pouch_quest, slots())) flush();
}

static u16 (*live(void))[2] {
  struct rf_save_data *d = rf_save_data();
  return d ? d->pouch : 0;
}

static void stash_extra(void) {
  u16(*w)[2] = live();
  if (!w || stashed) return;
  for (u32 k = 0; k < EXTRA; k++) {
    stash[k][0] = w[GAME_SLOTS + k][0];
    stash[k][1] = w[GAME_SLOTS + k][1];
    if (GAME_SLOTS + k < slots()) w[GAME_SLOTS + k][0] = w[GAME_SLOTS + k][1] = 0;
  }
  stashed = 1;
}

static void unstash_extra(void) {
  u16(*w)[2] = live();
  if (!w || !stashed) return;
  for (u32 k = 0; k < EXTRA && GAME_SLOTS + k < slots(); k++) {
    w[GAME_SLOTS + k][0] = stash[k][0];
    w[GAME_SLOTS + k][1] = stash[k][1];
  }
  stashed = 0;
}

static void load(u8 *arg) {
  const struct rf_load *l = (const struct rf_load *)arg;
  if (l->phase == RF_LOAD_DEPART) checked = 0;
  if (l->phase != RF_LOAD_ACCEPT) quest_bounds();
}

static void frame(u8 *hud) {
  (void)hud;
  quest_bounds();
  if (checked) return;
  checked = 1;
  if (rf_pouch_stashing()) stash_extra();
}

static void pad(u8 *ctrl) {
  (void)ctrl;
  if (stashed && !quest_in()) unstash_extra();
}

void rf_pouch_slots_init(u32 reason, u8 *save) {
  stashed = 0;
  checked = 0;
  u16(*w)[2] = live();
  if (w && (reason == RF_SAVE_LOADED || reason == RF_NEW_GAME)) {
    /*
     * In town W holds what P does: copy it, as rf_init may have just cleared rf_save_data
     * (a save new to Whetstone) after the game's own copy.
     */
    const u16(*p)[2] = (const u16(*)[2])(save + SAVE_POUCH);
    for (u32 k = 0; k < GAME_SLOTS; k++) w[k][0] = p[k][0], w[k][1] = p[k][1];
    /* Past the marker: nothing, should the slots have been more before. */
    for (u32 k = slots() + 1; k < RF_POUCH_ROOM; k++) w[k][0] = w[k][1] = 0;
  }
  if (write_bounds(rf_pouch_eboot, slots())) flush();
  quest_bounds();
  rf_on(RF_HOOK_QUEST_LOAD, load);
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_PAD, pad);
}
