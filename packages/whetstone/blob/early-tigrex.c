/*
 * Early Tigrex (the quests.earlyTigrex option): a hunter who brought down
 * Sinking Feeling's Tigrex (Village 1★) is asked by the Village Chief, once
 * Absolute Power (Village 5★, the Tigrex Urgent Quest) is posted, whether
 * she should count it as cleared. See src/patches/early-tigrex.ts, which
 * finds the game's code and globals below on each disc.
 *
 * - RF_HOOK_REWARDS notes the hunt: Sinking Feeling (10004) cleared with its
 *   Tigrex slain or captured, by the quest's counts.
 * - The Chief's counter (lobby_task) builds its boards as the talk begins,
 *   and the posted Urgent Quest's ID goes in the counter (COUNTER_URGENT):
 *   Absolute Power's once 10302 is cleared and Village 5★'s key quests are.
 *   Then her greeting runs, a routine called once a frame (rf_tigrex_site)
 *   that shows the talk's page and returns 1 once it's answered.
 * - The menu hook takes that call. On its first frame, when she would ask,
 *   the talk's message is pointed at pages here (as the smith's greeting is,
 *   weapon-rite.c), and the game's routine shows each; the one before the
 *   replies is a question, the kind the game draws with Yes and No (her "Would you like to
 *   give it a try?"), whose answer is the talk's TALK_CHOICE (0 Yes, 1 No).
 * - Yes sets Absolute Power's cleared bit, the game's own set_cleared(),
 *   which is all its clear keeps (the Village's level is read from those
 *   bits), and builds the boards again, so 6★ is on the list she shows next.
 *   Either answer gets a reply; then her own greeting goes back in place and
 *   the talk goes on as it would have.
 *
 * She asks once: either answer is kept (rf_save_data.early_tigrex). Absolute
 * Power stays on the board, to be hunted whenever, its rewards with it.
 */
#include "rf.h"
#include "game.h"

/* Found per disc (src/patches/early-tigrex.ts). */
extern const u8 rf_tigrex_site[];      /* hook 8's site of the counter's greeting call */
extern u8 *const rf_tigrex_town[];     /* the global holding the town, whose talk this is */
extern const u8 rf_tigrex_build[];     /* build(counter): the Village boards, as the talk begins */
extern const u8 rf_tigrex_set[];       /* set_cleared(save, id) */
extern const u8 rf_tigrex_cleared[];   /* quest_cleared(save, id): 1 when cleared */

#define SINKING_FEELING 10004
#define ABSOLUTE_POWER 10401
#define EM_TIGREX 75

/* The counter (the finder checks these in the greeting and the board builder). */
#define COUNTER_STEP 0x67    /* s8: the greeting's step, 0 on its first frame */
#define COUNTER_KIND 0x69    /* s8: 0 the Village Chief's */
#define COUNTER_URGENT 0x8c8 /* u16: the posted Urgent Quest, 0 for none */
#define CHIEF 0

#define HUNTED 1
#define ASKED 2

/* Her talk window: 22 columns a line. */
static const char *const speech[] = {
    "Oh my! That Tigrex...\nThe one that came\ndown on the Snowy\nMountains? You\nbrought it down!",
    "The whole village has\nbeen talking about it.\nSome say it was luck,\nbut I know a true\nhunter when I see one.",
    "The Guild's been\nsearching for a hunter\ncapable of facing a\nTigrex.",
    "Shall I tell them\ntheir search is done?",
    /* Yes */
    "Wonderful! Then it's\nsettled. I'll send\nword to the Guild\nright away.",
    /* No */
    "Ho ho! Itching for\nanother go at it, are\nyou? It's on the board\nwhenever you're ready.",
};
#define PAGES (sizeof speech / sizeof *speech)
#define QUESTION 3
#define YES 4
#define NO 5

static u8 *save; /* from rf_init, which registers the hooks once a save is loaded */
static struct {
  u32 kind, offset;
} pages[PAGES];
static u32 message[2];
static u32 greeting; /* her message while ours is in its place; 0 while it isn't */
static u16 greeting_page, greeting_pages;

static u32 cleared(u32 id) { return ((u32(*)(u8 *, u32))rf_tigrex_cleared)(save, id); }

/* RF_HOOK_REWARDS: a cleared quest, with the quest object. */
static void rewards(u8 *quest) {
  if (!quest || rf_save_data()->early_tigrex) return;
  const u8 *file = *(const u8 *const *)(quest + QUEST_FILE);
  if (!file || *(const u16 *)(file + QFILE_ID) != SINKING_FEELING) return;
  const u16 *slain = (const u16 *)(quest + QUEST_SLAIN);
  const u16 *captured = (const u16 *)(quest + QUEST_CAPTURED);
  if (slain[EM_TIGREX] || captured[EM_TIGREX]) rf_save_data()->early_tigrex = HUNTED;
}

static void show(u8 *talk, u32 page) {
  *(u16 *)(talk + TALK_PAGE) = (u16)page;
  *(s32 *)(talk + TALK_CHARS) = 0;
  talk[TALK_CHOICE] = 0;
}

/* Her pages in place of her greeting, from the first. */
static void begin(u8 *talk) {
  for (u32 k = 0; k < PAGES; k++) {
    pages[k].kind = k == QUESTION ? PAGE_QUESTION : PAGE_MORE;
    pages[k].offset = (u32)speech[k] - (u32)pages;
  }
  message[1] = (u32)pages - *(const u32 *)(talk + TALK_BANK);
  greeting = *(const u32 *)(talk + TALK_MESSAGE);
  greeting_page = *(const u16 *)(talk + TALK_PAGE);
  greeting_pages = *(const u16 *)(talk + TALK_PAGES);
  *(u32 *)(talk + TALK_MESSAGE) = (u32)message;
  *(u16 *)(talk + TALK_PAGES) = PAGES;
  show(talk, 0);
}

/* Her own greeting back, to go on with. */
static void end(u8 *talk) {
  *(u32 *)(talk + TALK_MESSAGE) = greeting;
  *(u16 *)(talk + TALK_PAGES) = greeting_pages;
  show(talk, greeting_page);
  greeting = 0;
}

/* A page of ours answered: the next, her answer, or her greeting. */
static void next(u8 *talk, u8 *counter) {
  const u32 page = *(const u16 *)(talk + TALK_PAGE);
  if (page < QUESTION) {
    show(talk, page + 1);
  } else if (page == QUESTION) {
    const int yes = talk[TALK_CHOICE] == 0;
    rf_save_data()->early_tigrex = ASKED;
    if (yes) {
      ((void (*)(u8 *, u32))rf_tigrex_set)(save, ABSOLUTE_POWER);
      ((void (*)(u8 *))rf_tigrex_build)(counter);
    }
    show(talk, yes ? YES : NO);
  } else {
    end(talk);
  }
}

static int asks(const u8 *counter) {
  return rf_save_data()->early_tigrex == HUNTED && (s8)counter[COUNTER_KIND] == CHIEF &&
         *(const u16 *)(counter + COUNTER_URGENT) == ABSOLUTE_POWER && !cleared(ABSOLUTE_POWER);
}

static void hook(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || m->site != (u32)rf_tigrex_site) return;
  u8 *counter = (u8 *)m->args[0];
  u8 *talk = *rf_tigrex_town;
  if (!counter || !talk) return;
  if (!greeting) {
    if (counter[COUNTER_STEP] != 0 || !asks(counter)) return;
    begin(talk);
  }
  /* The game's routine shows our page and says when it's answered; the greeting goes on until ours end. */
  m->handled = 1;
  m->result = 0;
  if (rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3])) next(talk, counter);
}

void rf_early_tigrex_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  greeting = 0;
  rf_on(RF_HOOK_REWARDS, rewards);
  rf_on(RF_HOOK_MENU, hook);
}
