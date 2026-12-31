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
 * is playing it finishes the meal (see eat), and while the messages are up it plays the
 * motion again each time it ends, in place of the drink's return to the seat.
 *
 * The menu's icons: the kitchen's draw of the ingredient list (its box) and of
 * the two picks' windows go through the hook too, at the kitchen and at the
 * table alike. Each ingredient gets its category's icon left of its name (an
 * item's, as the site's kitchen page has them), and the names move right to
 * make room. Over them, what the chefs make of the pair: meal-dreams.c.
 */
/* @fpu: meal-dreams.c moves the chefs and finds them on the screen */
/* @small: a menu of the hall's */
#include "rf.h"
#include "rf-util.h"
#include "game.h"
#include "town-felyne.h"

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
extern const u8 rf_hall_effects[];      /* effects(k): the meal's stats into the save */
extern const u8 rf_hall_skills[];       /* skills(k): the chefs' kitchen skills into the save */
extern const u8 rf_hall_xp[];           /* xp(k, chef, xp): a chef's XP; 1 on a level up */
extern const u8 rf_hall_show[];         /* show(hud, text): a message in the box, lines split by \n */
extern const u8 rf_hall_eaten[];        /* eaten(k): the save's eaten flag, set */
extern const u8 rf_hall_eaten_flag[];   /* that flag's offset in the save (u8) */
extern u8 *const rf_hall_save[];        /* the global holding the save */
extern u8 *const rf_hall_hud[];         /* the global holding the HUD the message box draws with */
extern const u8 rf_hall_box_open[];     /* its byte set while a message is up (s8) */
extern const u8 rf_kitchen_counts[];     /* ingredients on offer by the first chef's level, 1-based (s8) */
extern const u8 rf_kitchen_level[];      /* that level's offset in the save (u8) */
extern const u8 rf_kitchen_categories[]; /* each ingredient's category, u8 by tier * 16 + ingredient */
extern const u8 rf_kitchen_meal_table[]; /* 5 tiers x 28 meals x {stat1, val1, stat2, val2, u16} */
extern const u8 rf_kitchen_box[];        /* box(hud, list, title, cursor, 0xff, 1): the menu's list */
extern u8 rf_kitchen_list[];             /* its rect */
extern const u8 rf_kitchen_list_x[];     /* its rows' text x, as the game has it */
extern const u8 rf_kitchen_window[];     /* window(hud, rect, title, 0xff): a pick's */
extern u8 rf_kitchen_first[];            /* the first pick's window's rect */
extern u8 rf_kitchen_second[];           /* and the second's */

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

/* The kitchen's menu state: the picks (an ingredient, -1 for none), the page, tier and cursor. */
#define K_PICKS 0x74
#define K_PAGE 0x7c
#define K_TIER 0x80
#define K_CURSOR 0x84
#define K_LIST 0x8c /* the ingredients on offer, s32[16] */
#define TIERS 5
#define INGREDIENTS 16
#define PAGE_ROWS 8
#define CATEGORIES 7
#define MEAL_PAIRS 28
#define MEAL_BYTES 6
/* A rect's rows: text x (s16), y (s16), the line height (u16). */
#define RECT_TEXT_X 0xc
#define RECT_W 4
#define RECT_TEXT_Y 0xe
#define RECT_LINE 0x10
#define ICON 16
#define NAME_X (ICON + 2)

/* The meal's stats in the save, in the order of the effects' kinds: attack, defense, health,
 * stamina (a s16, three a point), the five resistances. */
struct stat {
  const char *name;
  u32 at;
  u8 wide;
};
static const struct stat stats[] = {
    {"Attack", SAVE_MEAL_ATTACK, 0},
    {"Defense", SAVE_MEAL_DEFENSE, 0},
    {"Health", SAVE_MEAL_HEALTH, 0},
    {"Stamina", SAVE_MEAL_STAMINA, 1},
    {"Fire res", SAVE_MEAL_RESISTS, 0},
    {"Water res", SAVE_MEAL_RESISTS + 1, 0},
    {"Thunder res", SAVE_MEAL_RESISTS + 2, 0},
    {"Dragon res", SAVE_MEAL_RESISTS + 3, 0},
    {"Ice res", SAVE_MEAL_RESISTS + 4, 0},
};
#define STATS (sizeof stats / sizeof stats[0])

/* The picks' windows go to the left edge, off the kitchen's chefs behind them, and the effects below. */
#define PICKS_X 2
#define PICKS_W 146
#define PICKS_TEXT_X 8
static const rf_rect effect_rect = {
    PICKS_X, 136, PICKS_W, 64, 14, 14, 0, 1, PICKS_TEXT_X, 145, 16, {0},
};
/* At the table, with a row more for what the chefs dream of. */
static const rf_rect table_effect_rect = {
    PICKS_X, 136, PICKS_W, 88, 14, 14, 0, 1, PICKS_TEXT_X, 145, 16, {0},
};

static char *put(char *p, const char *s) {
  while (*s) *p++ = *s++;
  return p;
}

/* Format one meal effect line into `p`, e.g. "\n~C03Health +50~C00". */
static char *effect_line(char *p, u8 stat, s8 value) {
  if (stat == 0 || stat > STATS || value == 0) return p;
  *p++ = '\n';
  p = put(p, value < 0 ? "~C02" : "~C03");
  p = put(p, stats[stat - 1].name);
  *p++ = ' ';
  *p++ = value < 0 ? '-' : '+';
  u32 n = value < 0 ? (u32)-(s32)value : (u32)value;
  char digits[4];
  u32 d = 0;
  do digits[d++] = (char)('0' + n % 10);
  while (n /= 10);
  while (d) *p++ = digits[--d];
  return put(p, "~C00");
}

/* The menu's open at the hall's table, not in the kitchen. */
static int at_table(void) { return state == MENU; }

/* The pair's categories, the smaller first, once the first ingredient is picked: with the second pick
 * once chosen, or the highlighted ingredient meanwhile. 0 with no pair yet. */
static int picked_pair(u8 *k, u32 *a, u32 *b) {
  const s32 tier = *(s32 *)(k + K_TIER);
  const s32 first = ((s32 *)(k + K_PICKS))[0];
  if (tier < 0 || tier >= TIERS || first < 0 || first >= INGREDIENTS) return 0;
  s32 second = ((s32 *)(k + K_PICKS))[1];
  if (second < 0) {
    u8 *save = *rf_hall_save;
    if (!save) return 0;
    const s32 count = ((const s8 *)rf_kitchen_counts)[save[(u32)rf_kitchen_level]];
    const s32 idx = *(s32 *)(k + K_PAGE) * PAGE_ROWS + *(s32 *)(k + K_CURSOR);
    if (idx < 0 || idx >= count || idx >= INGREDIENTS) return 0;
    second = ((s32 *)(k + K_LIST))[idx];
    if (second == first) return 0;
  }
  if (second < 0 || second >= INGREDIENTS) return 0;
  const u32 x = rf_kitchen_categories[tier * INGREDIENTS + first];
  const u32 y = rf_kitchen_categories[tier * INGREDIENTS + second];
  if (x >= CATEGORIES || y >= CATEGORIES) return 0;
  *a = x < y ? x : y;
  *b = x < y ? y : x;
  return 1;
}

#include "meal-dreams.c"

/* Preview the pair's effects. */
static void meal_preview(u8 *hud, u8 *k) {
  u32 a, b;
  if (!picked_pair(k, &a, &b)) return;
  const s32 tier = *(s32 *)(k + K_TIER);
  const u32 pair = (a * (2 * CATEGORIES + 1 - a)) / 2 + (b - a);
  const u8 *meal = rf_kitchen_meal_table + ((u32)tier * MEAL_PAIRS + pair) * MEAL_BYTES;
  char buf[128];
  char *p = put(buf, "~C05Meal Effect~C00");
  char *after_title = p;
  p = effect_line(p, meal[0], (s8)meal[1]);
  p = effect_line(p, meal[2], (s8)meal[3]);
  if (p == after_title) p = put(p, "\n~C10No effect~C00");
  *p = 0;
  rf_call8(rf_kitchen_window, (u32)hud, (u32)(at_table() ? &table_effect_rect : &effect_rect),
           (u32)buf, 0xff, 0, 0, 0, 0);
  if (at_table()) draw_table_dreams(hud, a, b);
}

/*
 * Each category's icon, an item's (Meat, Vegetable, Fish, Bran, Fruit, Milk, Drink): Raw Meat,
 * Herb, Speartuna, Yellow Seed, Armor Seed, Cool Drink and Armorskin, as the site's kitchen page
 * (apps/blacksmith/src/lib/kitchen.ts, CATEGORY_ICONS) draws them.
 */
static const u16 category_icons[] = {43, 163, 239, 196, 187, 21, 18};

/* An ingredient's category's icon at (x, y), unless it's none. */
static void ingredient_icon(u8 *hud, u8 *k, s32 ingredient, s32 x, s32 y) {
  const s32 tier = *(s32 *)(k + K_TIER);
  if (tier < 0 || tier >= TIERS || ingredient < 0 || ingredient >= INGREDIENTS) return;
  const u8 category = rf_kitchen_categories[tier * INGREDIENTS + ingredient];
  if (category >= sizeof category_icons / sizeof category_icons[0]) return;
  rf_call8(rf_item_icon, (u32)hud, category_icons[category], (u32)x, (u32)y, ICON, ICON, 0, 0xff);
}

static s16 *text_x(u8 *rect) { return (s16 *)(rect + RECT_TEXT_X); }
static s32 row_y(u8 *rect, s32 row) {
  return *(s16 *)(rect + RECT_TEXT_Y) + row * *(u16 *)(rect + RECT_LINE) - 1;
}

/* The list: the game's box, then the rows' icons; the game prints the names after. */
static void list(struct rf_menu *call, u8 *k) {
  const s32 x = (s32)(u32)rf_kitchen_list_x;
  *text_x(rf_kitchen_list) = (s16)x;
  call->result = (s32)rf_call8(rf_kitchen_box, call->args[0], call->args[1], call->args[2],
                               call->args[3], 0xff, 1, 0, 0);
  call->handled = 1;
  u8 *save = *rf_hall_save;
  if (!save) return;
  const s32 count = ((const s8 *)rf_kitchen_counts)[save[(u32)rf_kitchen_level]];
  const s32 page = *(s32 *)(k + K_PAGE);
  for (s32 row = 0; row < PAGE_ROWS; row++) {
    const s32 i = page * PAGE_ROWS + row;
    if (i < 0 || i >= count || i >= INGREDIENTS) break;
    ingredient_icon((u8 *)call->args[0], k, ((s32 *)(k + K_LIST))[i], x,
                    row_y(rf_kitchen_list, row));
  }
  *text_x(rf_kitchen_list) = (s16)(x + NAME_X);
  u32 a, b;
  if (!picked_pair(k, &a, &b)) a = b = ((s32 *)(k + K_PICKS))[0] < 0 ? NO_PICK : NO_PAIR;
  if (!at_table()) draw_dreams((u8 *)call->args[0], a, b);
}

/* A pick's window: the game's, at the left edge, then the pick's icon. */
static void pick(struct rf_menu *call, u8 *k, u8 *rect, s32 which) {
  const s32 x = PICKS_TEXT_X;
  *(u16 *)rect = PICKS_X;
  *(u16 *)(rect + RECT_W) = PICKS_W;
  *text_x(rect) = (s16)x;
  call->result = (s32)rf_call8(rf_kitchen_window, call->args[0], call->args[1], call->args[2],
                               call->args[3], 0, 0, 0, 0);
  call->handled = 1;
  const s32 ingredient = ((s32 *)(k + K_PICKS))[which];
  if (ingredient >= 0) {
    ingredient_icon((u8 *)call->args[0], k, ingredient, x, row_y(rect, 1));
    *text_x(rect) = (s16)(x + NAME_X);
  }
  if (which == 1) meal_preview((u8 *)call->args[0], k);
}

/* The kitchen's menu draws, wherever it's open. */
static int menu_draw(struct rf_menu *call) {
  u8 *k = kitchen();
  if (!k) return 0;
  u8 *rect = (u8 *)call->args[1];
  if (call->game == rf_kitchen_box && rect == rf_kitchen_list) list(call, k);
  else if (call->game == rf_kitchen_window && rect == rf_kitchen_first) pick(call, k, rect, 0);
  else if (call->game == rf_kitchen_window && rect == rf_kitchen_second) pick(call, k, rect, 1);
  else return 0;
  return 1;
}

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
  if (!hunter || !save || *(u16 *)(hunter + (u32)rf_hall_player) != save[SAVE_HUNTER]) return 0;
  return hunter;
}

/*
 * The kitchen's own finish(k) writes its messages from the area's text, and the hall's isn't the
 * village's: it reads strings that aren't there, and the message box jumps to garbage once it
 * shows them. So the meal takes hold here as finish(k) does it, part by part, without its text
 * (the stats and the kitchen skills as the game, the chefs' XP and mood as its last part), and a
 * few lines of this blob's own say what happened.
 */
#define KITCHEN (SAVE_CHEFS - 8) /* the kitchen's counts, then its five chefs, 112 bytes apart, from +8 */
#define CHEF_COOKED 8 /* s8, 3 for a chef who cooked the meal */
#define CHEF_MOOD 50  /* s16, up to 5000 */
#define XP_PER_MEAL 10
#define MOOD_PER_MEAL 5
#define MOOD_MAX 5000
#define KITCHEN_COUNTS 4 /* s8 at the chefs' start + 4 ..+7: meals by how many chefs cooked, to 125 */
#define COUNT_MAX 125
#define LINES 4             /* a message's lines, at most (the game's has five) */

/* perks.c, linked with the Guild perks (weak: 0 otherwise): a chef's XP for a meal here, which
 * also counts the meal toward the perks' Meals eaten and doubles with Fast Learners. */
__attribute__((weak)) s32 rf_felyne_hall_meal_xp(u32 chef, s32 xp);

static char page[160];
static u32 page_len;
static u32 page_lines;

static void flush(void) {
  if (!page_lines) return;
  page[page_len - 1] = 0; /* the last line's break */
  ((k2_fn)rf_hall_show)(*rf_hall_hud, (s32)(u32)page);
  page_len = 0;
  page_lines = 0;
}

/* A line: the name, then the value (signed, unless `plain`), then the tail. */
static void say(const char *name, s32 value, const char *tail, u32 plain) {
  /* Room for the longest line: a name, a sign and digits, a tail, the break. */
  if (page_lines == LINES || page_len > sizeof page - 48) flush();
  for (const char *c = name; *c && page_len < sizeof page - 12; c++) page[page_len++] = *c;
  if (value) {
    page[page_len++] = ' ';
    if (!plain || value < 0) page[page_len++] = value < 0 ? '-' : '+';
    u32 n = value < 0 ? (u32)-value : (u32)value;
    char digits[10];
    u32 d = 0;
    do digits[d++] = (char)('0' + n % 10);
    while ((n /= 10) && d < sizeof digits);
    while (d) page[page_len++] = digits[--d];
  }
  for (const char *c = tail; *c && page_len < sizeof page - 2; c++) page[page_len++] = *c;
  page[page_len++] = '\n';
  page_lines++;
}

static s32 stat_value(const u8 *save, const struct stat *st) {
  return st->wide ? *(const s16 *)(save + st->at) / 3 : *(const s8 *)(save + st->at);
}

/* The meal takes hold: the stats, the kitchen skills, the chefs' XP and mood, the eaten flag. */
static void eat(void) {
  u8 *k = kitchen();
  u8 *save = *rf_hall_save;
  s32 before[STATS];
  for (u32 i = 0; i < STATS; i++) before[i] = stat_value(save, &stats[i]);
  u8 skills_before[CHEF_COUNT];
  for (u32 i = 0; i < CHEF_COUNT; i++) skills_before[i] = save[SAVE_MEAL_SKILLS + i];
  ((k_fn)rf_hall_effects)(k);
  ((k_fn)rf_hall_skills)(k);

  /* The chefs, as the game's last part: ten XP each who cooked, and their mood. */
  u8 *chefs = save + KITCHEN;
  s32 cooked = 0;
  u32 level_ups = 0;
  for (s32 i = 0; i < CHEF_COUNT; i++) {
    u8 *chef = chefs + i * FELYNE_BYTES;
    if (*(s8 *)(chef + CHEF_COOKED) != 3) continue;
    const s32 xp = rf_felyne_hall_meal_xp ? rf_felyne_hall_meal_xp((u32)i, XP_PER_MEAL) : XP_PER_MEAL;
    const u32 up = ((u32(*)(u8 *, s32, s32))rf_hall_xp)(k, i, xp) & 0xFF;
    if (up == 1) level_ups |= 1u << i;
    s16 *mood = (s16 *)(chef + CHEF_MOOD);
    if (*mood < MOOD_MAX) {
      *mood = (s16)(*mood + MOOD_PER_MEAL);
      if (*mood > MOOD_MAX) *mood = MOOD_MAX;
    }
    cooked++;
  }
  if (cooked >= 2 && cooked <= 5) {
    s8 *count = (s8 *)(chefs + KITCHEN_COUNTS + cooked - 2);
    if (*count < COUNT_MAX) (*count)++;
  }

  /* What it did. */
  page_len = 0;
  page_lines = 0;
  u32 changed = 0;
  for (u32 i = 0; i < STATS; i++) {
    const s32 now = stat_value(save, &stats[i]);
    if (now == before[i]) continue;
    say(stats[i].name, now - before[i], "", 0);
    changed++;
  }
  if (!changed) say("The meal has no effect.", 0, "", 0);
  for (u32 i = 0; i < CHEF_COUNT; i++)
    if (save[SAVE_MEAL_SKILLS + i] && save[SAVE_MEAL_SKILLS + i] != skills_before[i]) {
      say("A kitchen skill takes effect.", 0, "", 0);
      break;
    }
  for (u32 i = 0; i < CHEF_COUNT; i++) {
    if (!(level_ups >> i & 1)) continue;
    say("Chef", (s32)i + 1, " reached a new level.", 1);
  }
  flush();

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
  if (call->game == rf_kitchen_check) return meet_chefs((u8 *)call->args[1]);
  if (call->handled || menu_draw(call)) return;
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
  close_menu();
  count_meal();
  if (state == MENU) *(u32 *)(ctrl + 4) &= ~(u32)HELD;
}

void rf_hall_meals_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  state = IDLE;
  fresh = 0;
  table = 0;
  open_for = 0;
  for (u32 i = 0; i < CHEF_COUNT; i++) actors[i] = 0;
  rf_on(RF_HOOK_MENU, hook);
  rf_on(RF_HOOK_PAD, pad);
}
