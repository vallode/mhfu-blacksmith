/*
 * Saving once the save file has changed outside this session: after a
 * savestate, with a second PPSSPP on the same memory stick, or with the
 * folder synced or put back. See src/patches/save-check.ts, which finds the
 * game's call on each disc, and docs/boot.md, "A save file changed since".
 *
 * The game stamps the file with the time at each save and keeps the stamp. To
 * save it reads the file again, and if the stamp in it isn't the one it kept
 * it takes the memory stick for another one ("The Memory Stick Duo used to
 * start this game is not inserted.") and never saves again. Past that check it
 * writes the hunter over its own slot of the file it has just read, so the
 * other slots keep what the file has. The check passes if the hunter's slot
 * still holds this hunter, by name and by the ID made with it.
 *
 * It also writes the options, and five words of flags the three hunters share,
 * over the file's. The game's other saves add the file's flags to the save's
 * first; this one doesn't, taking the file for its own, so that's done here.
 *
 * Hook: the menu hook's call of that check, stamped(dialogs).
 */
#include "rf-util.h"
#include "save-file.h"

extern const u8 rf_save_stamped[]; /* found per disc: stamped(dialogs), 1 if the file is as this game left it */

#define DIALOGS_SLOT 0x97c /* s32: the hunter's slot, from 0; -1 for a hunter not saved yet */
#define NAME_CHARS 9       /* UTF-16, first in a slot and in the save's part of one */
#define SLOT_USED 0x12     /* u8: 1 with a hunter in the slot */

/* u8[8]: the hunter's Guild Card ID: made with the hunter, from the console, the time and a count. */
#define SAVE_HUNTER_ID 0x679a0
#define SAVE_SHARED 0x6ade8 /* u32[5]: flags for all three hunters, at FILE_SHARED in the file */
#define FILE_SHARED 0x10
#define SHARED_WORDS 5

static u8 *live; /* the save in play */

static const u8 *file_of(const u8 *dialogs) { return *(const u8 *const *)(dialogs + SELECT_FILE); }

static int same_hunter(const u8 *dialogs) {
  const u32 slot = *(const u32 *)(dialogs + DIALOGS_SLOT);
  const u8 *file = file_of(dialogs);
  if (slot >= SLOTS || !rf_in_ram_words(file)) return 0;
  const u8 *kept = file + FILE_SLOTS + slot * SLOT_BYTES;
  if (kept[SLOT_USED] != 1) return 0;
  if (!rf_same(kept + SAVE_HUNTER_ID - SLOT_FROM, live + SAVE_HUNTER_ID, 8)) return 0;
  const u16 *a = (const u16 *)kept, *b = (const u16 *)(live + SLOT_FROM);
  for (u32 k = 0; k < NAME_CHARS; k++) {
    if (a[k] != b[k]) return 0;
    if (!a[k]) return k > 0;
  }
  return 1;
}

static void keep_shared(const u8 *dialogs) {
  const u32 *from = (const u32 *)(file_of(dialogs) + FILE_SHARED);
  u32 *to = (u32 *)(live + SAVE_SHARED);
  for (u32 k = 0; k < SHARED_WORDS; k++) to[k] |= from[k];
}

static void hook(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled || call->game != rf_save_stamped) return;
  call->handled = 1;
  call->result = (s32)rf_forward(call, call->args[0], call->args[1], call->args[2], call->args[3]);
  const u8 *dialogs = (const u8 *)call->args[0];
  if (call->result || !same_hunter(dialogs)) return;
  keep_shared(dialogs);
  call->result = 1;
}

void rf_save_check_init(u32 reason, u8 *save) {
  (void)reason;
  live = save;
  rf_on(RF_HOOK_MENU, hook);
}
