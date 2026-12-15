/*
 * Time spent, on every disc with the START menu entry: a quest's Quest Info
 * (START → Quest Info) shows under its time left how long the quest has run,
 * as "TimeSpent:07:46". See src/patches/quest-time.ts, which finds the
 * addresses below on each disc and puts the hook in.
 *
 * The screen's one call of `time(hud, x, y, 0)`, which prints the time left,
 * goes through the menu hook's stub (known by its `game`). This makes the
 * call, then a row further down prints the label with the screen's own label
 * print and the time spent with `time` again, the quest's clock set to it for
 * the call: the game's own digits on every disc (JP's are full width). The
 * time spent is the quest's time limit less its time left, both from the
 * game's own `quest_time(quest, which)` (1 the limit, 0 what's left), so
 * whatever cuts the limit or the clock keeps the two in step (the pact A
 * third of the time). A pact that fails the quest runs the clock down, and
 * keeps the time played until then for this; an endless hunt sets the clock
 * and limit again for each monster, and counts the time of them all.
 */
#include "rf.h"

/* Found per disc (src/patches/quest-time.ts). */
extern u8 *const rf_quest_time_printer[]; /* the global holding the text printer */
extern const u8 rf_quest_time_label[];    /* label(printer, x, y, colour, format, text) */
extern const char rf_quest_time_format[]; /* "%s" */
extern u8 *const rf_quest_time_quest[];   /* the global holding the quest object */
extern const u8 rf_quest_time_get[];      /* quest_time(quest, which): ticks */
extern const u8 rf_quest_time_draw[];     /* time(hud, x, y, which): the screen's call */

#define LEFT 0
#define LIMIT 1
#define ROW 16
#define LABEL_X 0xfc /* the screen's labels' */
#define YELLOW 5     /* and their colour */

static void time_left(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->game != rf_quest_time_draw || m->handled) return;
  const u32 *a = m->args;
  u8 *printer = *rf_quest_time_printer;
  /* The colour the screen set for the time. */
  const u8 colour = printer ? printer[PRINTER_COLOUR] : 0;
  m->result = (s32)rf_call8(rf_quest_time_draw, a[0], a[1], a[2], a[3], 0, 0, 0, 0);
  m->handled = 1;
  if (a[3] != LEFT) return;
  u8 *quest = *rf_quest_time_quest;
  if (!printer || !quest) return;

  s32 spent;
  if (rf_endless_on && rf_endless_on()) {
    if (!rf_endless_spent) return;
    spent = rf_endless_spent();
  } else if (rf_pact_spent && rf_pact_spent() >= 0) {
    spent = rf_pact_spent();
  } else {
    const s32 limit = (s32)rf_call8(rf_quest_time_get, (u32)quest, LIMIT, 0, 0, 0, 0, 0, 0);
    const s32 left = (s32)rf_call8(rf_quest_time_get, (u32)quest, LEFT, 0, 0, 0, 0, 0, 0);
    if (limit <= 0) return;
    spent = limit > left ? limit - left : 0;
  }

  const u32 y = a[2] + ROW;
  rf_call8(rf_quest_time_label, (u32)printer, LABEL_X, y, YELLOW, (u32)rf_quest_time_format,
           (u32) "TimeSpent:", 0, 0);
  printer[PRINTER_COLOUR] = colour;
  s32 *clock = (s32 *)(quest + QUEST_TIME);
  const s32 was = *clock;
  *clock = spent;
  rf_call8(rf_quest_time_draw, a[0], a[1], y, LEFT, 0, 0, 0, 0);
  *clock = was;
}

void rf_quest_time_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, time_left);
}
