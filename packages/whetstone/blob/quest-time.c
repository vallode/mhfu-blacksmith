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
 * whatever cuts the limit or the clock keeps the two in step (the pact
 * Time limit). A pact that fails the quest runs the clock down, and
 * keeps the time played until then for this; an endless hunt sets the clock
 * and limit again for each monster, and counts the time of them all.
 *
 * The same call draws the goals the screen leaves out. It lists one kind
 * only, by the quest's type: a delivery's items, an elder dragon, or the
 * quest's own monsters one by one. So a hunt that's needed besides, as the
 * pact Added monster's is, goes under them (goals_left_out).
 */
#include "rf.h"

/* Found per disc (src/patches/quest-time.ts). */
extern u8 *const rf_quest_time_printer[]; /* the global holding the text printer */
extern const u8 rf_quest_time_label[];    /* label(printer, x, y, colour, format, text) */
extern const char rf_quest_time_format[]; /* "%s" */
extern u8 *const rf_quest_time_quest[];   /* the global holding the quest object */
extern const u8 rf_quest_time_get[];      /* quest_time(quest, which): ticks */
extern const u8 rf_quest_time_draw[];     /* time(hud, x, y, which): the screen's call */

/* The screen's goal lines (findQuestGoals); weak, as a disc where they aren't found shows the game's only. */
#define GOALS_FOUND __attribute__((weak))
extern u8 *const rf_quest_goal_texts[] GOALS_FOUND; /* the global holding the HUD's texts */
extern const u8 rf_quest_goal_text[] GOALS_FOUND;   /* text(texts, id) */
extern const u16 rf_quest_goal_labels[] GOALS_FOUND; /* the headings' text IDs, by layout */
extern const u16 rf_quest_goal_format[] GOALS_FOUND; /* the text ID of "%s:" */
extern const u16 rf_quest_goal_names[] GOALS_FOUND; /* the monsters' names' text IDs, by emID */
extern u8 *const rf_quest_goal_name_texts[] GOALS_FOUND; /* the global holding the names' texts */
extern const u8 rf_quest_goal_name[] GOALS_FOUND;   /* text(name texts, id) */
extern const u8 rf_quest_goal_print[] GOALS_FOUND;  /* print(printer, x, y, format, ...) */
extern const u8 rf_quest_goal_at[] GOALS_FOUND;     /* at(printer, x, y): where the count goes */
extern const u8 rf_quest_goal_count[] GOALS_FOUND;  /* count(hud, done, total) */

#define LEFT 0
#define LIMIT 1
#define ROW 16
#define LABEL_X 0xfc /* the screen's labels' */
#define YELLOW 5     /* and their colour */

/* The HUD's: the screen's layout, and how its goals are listed. */
#define INFO_LAYOUT 0x584
#define LAYOUT_HUNT 0 /* "Monsters Hunted:" */
#define LAYOUT_SLAY 1
#define LAYOUT_DELIVERY 2
/* Of HUD_INFO_FLAGS, besides INFO_ONE_NUMBER. */
#define INFO_DRAGONS 2 /* the elder dragons' goals only */
#define INFO_EACH 4    /* the quest's own monsters (track 0's) one by one */
#define EACH_COUNT (QUEST_TRACK + 0x1e) /* s8 */
#define EACH_SPECIES (QUEST_TRACK + 0x14) /* u8 each */
#define EACH_TOTALS (QUEST_TRACK + 0x19) /* u8 each; one of 0 gets no line */
#define FIRST_ROW 0x70
#define MONEY_ROW 0xb0 /* a row lower with four of the quest's own monsters or more */
#define COUNT_X 0x188
#define WHITE 0

/* Whether the screen's lines for the quest's own monsters have one for `em`. */
static int listed(const u8 *quest, u32 em) {
  for (s32 k = 0; k < *(const s8 *)(quest + EACH_COUNT); k++) {
    if (quest[EACH_SPECIES + k] == em && quest[EACH_TOTALS + k]) return 1;
  }
  return 0;
}

/*
 * The hunts the quest needs both goals for and the screen leaves out, under
 * what it lists: with their own heading where that isn't of hunts.
 */
static void goals_left_out(u8 *hud, u8 *printer, const u8 *quest) {
  if (!rf_quest_goal_print || quest[QUEST_GOALS_NEEDED] != GOALS) return;
  const u32 layout = hud[INFO_LAYOUT], flags = hud[HUD_INFO_FLAGS];
  if (layout > LAYOUT_DELIVERY) return;
  u32 y = FIRST_ROW, end = MONEY_ROW, heading = 1, each = 0;
  if (layout == LAYOUT_DELIVERY) {
    y += ROW;
  } else if (flags & INFO_ONE_NUMBER) {
    return;
  } else if (flags & INFO_EACH) {
    const s32 n = *(const s8 *)(quest + EACH_COUNT);
    for (s32 k = 0; k < n; k++) y += quest[EACH_TOTALS + k] ? ROW : 0;
    if (n >= 4) end += ROW;
    heading = 0;
    each = 1;
  } else if (flags & INFO_DRAGONS) {
    y += ROW;
  } else {
    return; /* every hunt is listed */
  }
  for (u32 k = 0; k < GOALS; k++) {
    const u8 *set = quest + QUEST_GOALS_SET + k * 8;
    const u32 em = *(const u16 *)(set + 4);
    if (!(*(const u32 *)set & GOAL_HUNT) || em >= EM_SPECIES) continue;
    if (each && listed(quest, em)) continue; /* a goal of the quest's own */
    if (y + heading * ROW >= end) return;
    if (heading) {
      const u32 label = rf_call8(rf_quest_goal_text, (u32)*rf_quest_goal_texts,
                                 rf_quest_goal_labels[LAYOUT_HUNT], 0, 0, 0, 0, 0, 0);
      rf_call8(rf_quest_time_label, (u32)printer, LABEL_X, y, YELLOW, (u32)rf_quest_time_format, label,
               0, 0);
      y += ROW;
      heading = 0;
    }
    printer[PRINTER_COLOUR] = WHITE;
    const u32 format = rf_call8(rf_quest_goal_text, (u32)*rf_quest_goal_texts, *rf_quest_goal_format,
                                0, 0, 0, 0, 0, 0);
    const u32 name = rf_call8(rf_quest_goal_name, (u32)*rf_quest_goal_name_texts,
                              rf_quest_goal_names[em], 0, 0, 0, 0, 0, 0);
    rf_call8(rf_quest_goal_print, (u32)printer, LABEL_X, y, format, name, 0, 0, 0);
    rf_call8(rf_quest_goal_at, (u32)printer, COUNT_X, y, 0, 0, 0, 0, 0);
    const s32 total = *(const s16 *)(set + 6);
    const s32 left = *(const s16 *)(quest + QUEST_GOALS + k * 8 + 6);
    rf_call8(rf_quest_goal_count, (u32)hud, (u32)(total - left), (u32)total, 0, 0, 0, 0, 0);
    y += ROW;
  }
}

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

  const u32 endless = rf_endless_on && rf_endless_on();
  if (!endless) {
    goals_left_out((u8 *)a[0], printer, quest);
    printer[PRINTER_COLOUR] = colour;
  }
  s32 spent;
  if (endless) {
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
