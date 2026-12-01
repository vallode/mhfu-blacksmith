/*
 * Hall meals: sitting down at the Gathering Hall's big table opens the
 * Felyne Kitchen's meal menu, the kitchen's own (its ingredients by the chefs
 * hired and the first chef's level, its price). Once a meal's chosen the
 * hunter takes the table's drink and the meal takes hold: the kitchen's
 * messages show while the hunter drinks, and the drink goes on until the last
 * one is closed. The name plates are hidden from the menu until the hunter
 * is back at the table, with its actions as usual. See
 * src/patches/hall-meals.ts, which finds the game's addresses below on each
 * disc and the calls this takes.
 *
 * Hook: the menu hook's calls of seated(hunter, sub), the hunter's action at
 * the table while sitting down (15) and seated (16); of the drink (18); and
 * of the town HUD's name plates. At step 2 of seated the game reads the
 * buttons; this runs the menu there instead and starts the drink
 * (set(hunter, 0, 18), as the table's button does). Once the drink's motion
 * is playing it finishes the meal, and while the messages are up it plays the
 * motion again each time it ends, in place of the drink's return to the seat.
 */
#include "rf.h"

/* Found per disc (src/patches/hall-meals.ts). Offsets are the symbols' values. */
extern const u8 rf_hall_seated[];       /* seated(hunter, sub) */
extern const u8 rf_hall_set[];          /* set(hunter, category, sub, 0): the hunter's next action */
extern const u8 rf_hall_step[];         /* the hunter's action step (u8) */
extern const u8 rf_hall_category[];     /* its town action's category (u8), 0 at the table */
extern const u8 rf_hall_action[];       /* and sub-action (u8) */
extern const u8 rf_hall_player[];       /* its player index (u16), the save's +0x28 for the local one */
extern const u8 rf_hall_drink[];        /* drink(hunter): the table's drink, sub-action 18 */
extern const u8 rf_hall_play[];         /* play(hunter, motion, blend, 0): starts a motion */
extern const u8 rf_hall_playing[];      /* the hunter's motion flags (u16), bit 0 while one plays */
extern const u8 rf_hall_drink_motion[]; /* the drink's motion */
extern const u8 rf_hall_blend[];        /* and its blend */
extern const u8 rf_hall_names[];        /* names(hud, 0): the town HUD's name plates */
extern u8 *const rf_hall_kitchen[];     /* the global holding the Felyne Kitchen */
extern const u8 rf_hall_open[];         /* open(k): starts the meal menu */
extern const u8 rf_hall_run[];          /* run(k): the menu's frame; 1 chosen and paid, -1 left */
extern const u8 rf_hall_chefs[];        /* chefs(k): the chefs hired */
extern const u8 rf_hall_price[];        /* price(k, chefs): a meal's */
extern const u8 rf_hall_server[];       /* server(k): picks the chef who serves */
extern const u8 rf_hall_rolls[];        /* rolls(k): every chef's kitchen skill roll */
extern const u8 rf_hall_mark[];         /* mark(k): marks the chefs whose skill took */
extern const u8 rf_hall_unmark[];       /* unmark(k): clears the marks */
extern const u8 rf_hall_meal[];         /* meal(k, player): finds the meal the ingredients make */
extern const u8 rf_hall_finish[];       /* finish(k): messages, effects, kitchen skill, chefs' XP */
extern const u8 rf_hall_eaten[];        /* eaten(k): the save's eaten flag, set */
extern const u8 rf_hall_eaten_flag[];   /* that flag's offset in the save (u8) */
extern u8 *const rf_hall_save[];        /* the global holding the save */
extern u8 *const rf_hall_hud[];         /* the global holding the HUD the message box draws with */
extern const u8 rf_hall_box_open[];     /* its byte set while a message is up (s8) */

#define SIT_DOWN 15
#define SEATED 16
#define DRINK 18
#define READ_BUTTONS 2 /* seated's step that reads them */
#define DRINKING_STEP 1 /* the drink's step while its motion plays */

/* Held back from the game while the menu is up: START, SELECT, △ and □. */
#define HELD 0x9009

/* Frames the table's buttons wait after the last message closes, so its press doesn't drink. */
#define AFTER_FRAMES 6
/* Frames the drink waits for the next message, from the meal and after each one closes. */
#define HOLD_FRAMES 20

/* MENU: the menu is up; DRINKING: the drink's started; EATEN: the meal's taken hold, the messages
 * up; AFTER: back in the seat. The name plates are hidden in all but IDLE. */
enum { IDLE, MENU, DRINKING, EATEN, AFTER };

static u8 state;
static u8 fresh; /* sat down since the menu last had its chance */
static u8 after;
static u8 hold;
static u8 *table; /* the local hunter at the table, outside IDLE */

typedef s32 (*k_fn)(u8 *);
typedef s32 (*k2_fn)(u8 *, s32);
typedef s32 (*play_fn)(u8 *, s32, s32, s32);

static u8 *kitchen(void) { return *rf_hall_kitchen; }

/* Whether the kitchen would serve: a chef, nothing eaten since the last quest, and the zenny. */
static int can_eat(u8 *save) {
  u8 *k = kitchen();
  if (!k || save[(u32)rf_hall_eaten_flag]) return 0;
  const s32 chefs = ((k_fn)rf_hall_chefs)(k);
  if (chefs <= 0) return 0;
  const s32 price = ((k2_fn)rf_hall_price)(k, chefs);
  return *(s32 *)(save + RF_SAVE_ZENNY) >= price;
}

static int box_open(void) {
  u8 *hud = *rf_hall_hud;
  return hud && *(s8 *)(hud + (u32)rf_hall_box_open);
}

/* The local hunter's call, or null. */
static u8 *local_hunter(struct rf_menu *call) {
  u8 *hunter = (u8 *)call->args[0];
  u8 *save = *rf_hall_save;
  if (!hunter || !save || *(u16 *)(hunter + (u32)rf_hall_player) != save[0x28]) return 0;
  return hunter;
}

/* The meal takes hold: the kitchen's messages, its effects, the eaten flag. */
static void eat(void) {
  u8 *k = kitchen();
  ((k_fn)rf_hall_finish)(k);
  ((k_fn)rf_hall_eaten)(k);
  ((k_fn)rf_hall_unmark)(k);
  hold = HOLD_FRAMES;
  state = EATEN;
}

/* The drink: the meal takes hold once its motion plays, and the motion plays again while the
 * messages are up (and for a moment after each, for the next). */
static void drink(struct rf_menu *call) {
  u8 *hunter = local_hunter(call);
  if (!hunter || hunter[(u32)rf_hall_step] != DRINKING_STEP) return;
  if (state == DRINKING) {
    eat();
  } else if (state == EATEN) {
    if (box_open()) hold = HOLD_FRAMES;
    else if (hold) hold--;
    if (hold && !(*(u16 *)(hunter + (u32)rf_hall_playing) & 1)) {
      ((play_fn)rf_hall_play)(hunter, (u32)rf_hall_drink_motion, (u32)rf_hall_blend, 0);
      call->handled = 1;
      call->result = 0;
    }
  }
}

/* Whether the table's hunter has left it some other way (its action is no longer 0/15-18). */
static int left_table(void) {
  if (!table) return 1;
  const u8 sub = table[(u32)rf_hall_action];
  return table[(u32)rf_hall_category] != 0 || sub < SIT_DOWN || sub > DRINK;
}

static void seated(struct rf_menu *call) {
  u8 *hunter = local_hunter(call);
  if (!hunter) return;
  if (call->args[1] == SIT_DOWN) {
    fresh = 1;
    state = IDLE;
    return;
  }
  if (state == EATEN) {
    /* Back from the drink. */
    after = AFTER_FRAMES;
    state = AFTER;
  }
  if (hunter[(u32)rf_hall_step] != READ_BUTTONS) return;
  u8 *k = kitchen();
  switch (state) {
  case IDLE:
    if (!fresh) return;
    fresh = 0;
    if (!can_eat(*rf_hall_save)) return;
    ((k_fn)rf_hall_open)(k);
    table = hunter;
    state = MENU;
    break;
  case MENU: {
    const s32 r = ((k_fn)rf_hall_run)(k);
    if (r < 0) {
      state = IDLE;
    } else if (r > 0) {
      /* As the kitchen does once a meal's chosen, then the drink. */
      ((k_fn)rf_hall_server)(k);
      ((k_fn)rf_hall_unmark)(k);
      ((k_fn)rf_hall_rolls)(k);
      ((k_fn)rf_hall_mark)(k);
      ((k2_fn)rf_hall_meal)(k, (*rf_hall_save)[0x28]);
      rf_call8(rf_hall_set, (u32)hunter, 0, DRINK, 0, 0, 0, 0, 0);
      state = DRINKING;
    }
    break;
  }
  case AFTER:
    if (box_open()) {
      after = AFTER_FRAMES;
    } else if (!after || !--after) {
      state = IDLE;
      return;
    }
    break;
  default:
    return;
  }
  call->handled = 1;
  call->result = 0;
}

static void hook(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled) return;
  if (state != IDLE && left_table()) {
    /* A meal paid for still takes hold. */
    if (state == DRINKING) eat();
    state = IDLE;
  }
  if (call->game == rf_hall_seated) {
    seated(call);
  } else if (call->game == rf_hall_drink) {
    drink(call);
  } else if (call->game == rf_hall_names && state != IDLE) {
    call->handled = 1;
    call->result = 0;
  }
}

static void pad(u8 *ctrl) {
  if (state == MENU) *(u32 *)(ctrl + 4) &= ~(u32)HELD;
}

void rf_hall_meals_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  state = IDLE;
  fresh = 0;
  table = 0;
  rf_on(RF_HOOK_MENU, hook);
  rf_on(RF_HOOK_PAD, pad);
}
