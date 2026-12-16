/*
 * Put all: at the house's Item Box (and the village's), the prompt
 * "□ :Open Item Box" gets a second line, "△ :Put all in Item Box", while the
 * pouch holds anything or an Item Set is chosen. △ puts everything in the
 * pouch in the Item Box, as far as the box has room (what doesn't fit, or
 * the box can't take, stays); with an Item Set chosen (item-sets.c: the one
 * last loaded or registered), it loads that set again instead. For a moment
 * the line then says what happened ("Put 17 items in the Item Box."). See
 * src/patches/put-all.ts, which finds the game's addresses on each disc.
 *
 * Hook: the menu hook's call of the house box prompt's last message lookup
 * (rf_put_all_prompt_site), as harvest.c takes the farm box's. On FUComplete
 * the two boxes' prompts are one case, so with Harvest all in, its call is
 * harvest.c's (rf_harvest_site, ours left 0) and the point's type tells the
 * house box; harvest.c leaves the call alone away from the farm. The game has
 * printed its line by then; the lookup is only its banner's width. This
 * makes the game's call, gives it back the longer of the two lines (so both
 * banners are as wide), then draws the second line as an NPC's second
 * choice is drawn, and reads △.
 */
#include "rf-util.h"
#include "box-prompt.h"
#include "pouch.h"

/* Found per disc (src/patches/put-all.ts; harvest.ts' and item-sets.ts' finders). */
/* Its call's site; 0 where Harvest all took the same call first (FUComplete), whose site it is. */
__attribute__((weak)) extern const u8 rf_put_all_prompt_site[];
__attribute__((weak)) extern const u8 rf_harvest_site[];

/* Item sets (item-sets.c): the set last loaded or registered, loaded again; what it says, or 0. */
__attribute__((weak)) const char *rf_item_sets_reload(void);

#define STACK 99
#define SOUND_MOVED 25
#define SHOWN 90 /* frames the result stays on the line */

/* The point the prompt is for (hunter +0x554), whose u16 at +2 is its type: 6 the house's box. */
#define HUNTER_POINT 0x554
#define POINT_TYPE 2
#define HOUSE_BOX 6

static u8 *save;
static u32 site;  /* the prompt call's */
static u32 shown; /* frames left of the result on the line */
/* The game's print queues its text and draws it later, so the result keeps its own buffer. */
static char result[64];

static const char prompt[] = "Put all in Item Box";
static const char text_format[] = "%s";

/* The pouch's slots, with the town's window home. */
static u32 pouch_slots(slot_t **p) {
  if (rf_pouch_home) rf_pouch_home();
  return rf_pouch_slots(save, p);
}

/* A slot that holds items: not empty, nor the bow's marker (0x80 with 255). */
static int holds(const slot_t *s) { return s->item && s->amount > 0 && s->amount <= STACK; }

static int pouch_empty(void) {
  slot_t *p[RF_POUCH_MAX];
  const u32 n = pouch_slots(p);
  for (u32 k = 0; k < n; k++) {
    if (holds(p[k])) return 0;
  }
  return 1;
}

/* An Item Set is chosen (loaded or registered last), which Put all loads again. */
static int has_set(void) { return rf_item_sets_reload && rf_save_data()->item_set_loaded; }

/*
 * Everything to the box, or with an Item Set chosen, the pouch back to that set (what it
 * doesn't hold to the box, its items topped up from it); `result` says how it went.
 */
static void put_all(void) {
  const char *reloaded = rf_item_sets_reload ? rf_item_sets_reload() : 0;
  if (reloaded) {
    /* Item sets' message, the set's name and how it went on two lines: one here. */
    u32 k = 0;
    for (; reloaded[k] && k + 1 < sizeof result; k++) {
      result[k] = reloaded[k] == '\n' ? ' ' : reloaded[k];
    }
    result[k] = 0;
    return;
  }
  slot_t *p[RF_POUCH_MAX];
  const u32 n = pouch_slots(p);
  u32 kinds = 0, left = 0;
  for (u32 k = 0; k < n; k++) {
    slot_t *s = p[k];
    if (!holds(s)) continue;
    const u32 amount = (u32)s->amount;
    if (!((u32(*)(u8 *, u32))rf_can_store)(*rf_can_store_object, s->item)) {
      left++;
      continue;
    }
    const u32 over =
        ((u32(*)(u8 *, u32, u32, u32))rf_add_to_box)(save, s->item, amount, 0xffff) & 0xffff;
    if (over < amount) kinds++;
    if (over) {
      s->amount = (s16)over;
      left++;
    } else {
      s->item = 0, s->amount = 0;
    }
  }
  rf_pouch_bar(save);
  char *m = result;
  if (!kinds && !left) {
    m = rf_copy(m, "~C02The pouch is empty.~C00");
  } else if (!kinds) {
    m = rf_copy(m, "~C02The Item Box is full.~C00");
  } else {
    m = rf_copy(rf_number(rf_copy(m, "~C03Put "), kinds), kinds == 1 ? " item" : " items");
    m = rf_copy(m, " in the Item Box.~C00");
    if (left) m = rf_copy(rf_number(rf_copy(m, " ~C02"), left), " didn't fit.~C00");
  }
  *m = 0;
  rf_play_sound(kinds ? SOUND_MOVED : SOUND_REFUSED);
}

static u32 width(u8 *printer, const char *text) {
  return ((u32(*)(u8 *, const char *))rf_prompt_width)(printer, text);
}

static void at_prompt(struct rf_menu *m) {
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  m->handled = 1;
  u8 *hud = *rf_town_hud, *printer = *rf_printer;
  if (!hud || !printer) return;
  if (!shown && !has_set() && pouch_empty()) return;
  /* The game's " :" after the button, from the same messages: the line's text starts after it. */
  const char *prefix =
      (const char *)rf_call8(m->game, m->args[0], *(const u16 *)rf_prompt_prefix, 0, 0, 0, 0, 0, 0);
  const char *text = shown ? result : prompt;
  if (shown) {
    /* The result in the line's place, under the game's text (past its " :"), with no button. */
    rf_call8(rf_print, (u32)printer, TEXT_X + width(printer, prefix) * ADVANCE, TEXT_Y,
             (u32)text_format, (u32)result, 0, 0, 0);
  } else {
    rf_call8(rf_prompt_print, (u32)printer, TEXT_X, TEXT_Y, (u32)rf_prompt_format, (u32)prefix,
             (u32)prompt, 0, 0);
  }
  /* Both banners as wide as the longer text: it goes back to the game's call for its own. */
  u32 columns = width(printer, text);
  const u32 game = width(printer, (const char *)m->result);
  if (game > columns) columns = game;
  else m->result = (s32)text;
  rf_call8(rf_prompt_banner, (u32)hud, 0, BANNER_Y, BANNER_WIDTH(columns), LINE, BANNER_COLOUR, 0,
           0);
  if (shown) return;
  rf_call8(rf_prompt_icon, (u32)hud, BANNER_X, BANNER_Y, TRIANGLE_SPRITE,
           (u32)(s32)(s8)hud[HUD_BLINK], 0x14, 0, 0);
  if (((u32(*)(u8 *))rf_buttons)(save) & RF_BUTTON_TRIANGLE) {
    put_all();
    shown = SHOWN;
  }
}

/* The prompt is the house box's: on FUComplete the farm's and the hall's share its call. */
static int house_box(void) {
  u8 *hunter = rf_pouch_hunter(save);
  const u8 *point = hunter ? *(u8 **)(hunter + HUNTER_POINT) : 0;
  return point && *(const u16 *)(point + POINT_TYPE) == HOUSE_BOX;
}

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->site != site || !site || m->handled || !house_box()) return;
  at_prompt(m);
}

static void pad(u8 *arg) {
  (void)arg;
  if (shown) shown--;
}

void rf_put_all_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  site = rf_put_all_prompt_site ? (u32)rf_put_all_prompt_site : (u32)rf_harvest_site;
  shown = 0;
  rf_on(RF_HOOK_MENU, menu);
  rf_on(RF_HOOK_PAD, pad);
}
