/*
 * The downloadable quests (quests.dlc): the game's 38 Event Quests on the
 * Gathering Hall's Event Quest board and its 14 Challenge Quests on the
 * Training School's, on the disc, as FUComplete has them.
 *
 * What the game does (src/patches/dlc-quests.ts finds the addresses): each
 * board asks its slot_get(menu, n) for the quest in download slot n of the
 * save's six, and lists what it gets; the hall's also finds a quest by its
 * ID that way. It gets the quest's header (the file's first word past its
 * start), and accepting and departing read the file from there. The hall's
 * slot_get leaves the file's start at menu +0x78; the Training School's list
 * keeps each file's start itself, at menu +0x1DC, by its place in the list.
 *
 * So hook 8 takes those calls, and the disc's loops count past the save's
 * six. In the hall, n < 6 is the game's (the save's downloads, and the
 * server's event quests in them), and n = 6 + k is bundled quest k, unless
 * a slot holds its ID already. The Training School lists only the bundled
 * ones: they are every Challenge Quest there was, and its list keeps 14.
 *
 * The quests are a town table (rf.h, "The town bank"): a count of Event
 * Quests, a count of all, each quest's offset from the table, then the
 * files.
 */
#include "rf.h"
#include "game.h"

/* Found per disc. */
extern const u8 rf_dlc_list_site[];  /* the hall's list: slot_get(menu, n) */
extern const u8 rf_dlc_find_site[];  /* and its find by ID's */
extern const u8 rf_dlc_train_site[]; /* the Training School's list: slot_get(menu, n) */
extern const u8 rf_dlc_quests[];     /* the town table */

#define SAVE_SLOTS 6
#define HALL_PATH 0x78      /* the hall's menu: the file of the quest slot_get gave */
#define TRAIN_COUNT 0x1a0   /* the Training School's menu: quests listed so far (s16) */
#define TRAIN_FILES 0x1dc   /* and each one's file */
#define TRAIN_LISTED 14     /* room in TRAIN_FILES */
#define HEADER_AT 0x4c      /* a quest file's first word: its header's offset */

static const u8 *quest(u32 k) {
  if (!rf_town_held()) return 0;
  const u32 *table = (const u32 *)rf_dlc_quests;
  return k < table[1] ? rf_dlc_quests + table[2 + k] : 0;
}

static u32 header_of(const u8 *file) { return (u32)file + *(const u32 *)file; }

static void hall(struct rf_menu *m) {
  const u32 n = m->args[1] & 0xff;
  if (n < SAVE_SLOTS) return; /* the game's own */
  m->handled = 1;
  m->result = 0;
  const u32 k = n - SAVE_SLOTS;
  const u8 *q = rf_town_held() && k < *(const u32 *)rf_dlc_quests ? quest(k) : 0;
  if (!q) return;
  const u16 id = *(const u16 *)(q + QFILE_ID);
  for (u32 s = 0; s < SAVE_SLOTS; s++) {
    const u8 *held = (const u8 *)rf_forward(m, m->args[0], s, m->args[2], m->args[3]);
    if (held && *(const u16 *)(held + QFILE_ID - HEADER_AT) == id) return;
  }
  *(const u8 **)(m->args[0] + HALL_PATH) = q;
  m->result = header_of(q);
}

static void training(struct rf_menu *m) {
  const u32 n = m->args[1] & 0xff;
  u8 *menu = (u8 *)m->args[0];
  const u32 listed = *(const u16 *)(menu + TRAIN_COUNT);
  m->handled = 1;
  m->result = 0;
  const u8 *file = 0;
  if (rf_town_held()) {
    const u32 *table = (const u32 *)rf_dlc_quests;
    file = n < table[1] - table[0] ? quest(table[0] + n) : 0;
    if (file) m->result = header_of(file);
  } else if (n < SAVE_SLOTS) {
    /* The disc couldn't be read: the save's own, whose files the list no longer keeps itself. */
    m->result = rf_forward(m, m->args[0], n, m->args[2], m->args[3]);
    if (m->result) file = (const u8 *)m->result - HEADER_AT;
  }
  if (file && listed < TRAIN_LISTED) ((const u8 **)(menu + TRAIN_FILES))[listed] = file;
}

static void board(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled) return;
  if (m->site == (u32)rf_dlc_list_site || m->site == (u32)rf_dlc_find_site) hall(m);
  else if (m->site == (u32)rf_dlc_train_site) training(m);
}

void rf_dlc_quests_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, board);
}
