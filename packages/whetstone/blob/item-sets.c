/*
 * Item sets: the Item Box's menu gets an "Item Sets" row, after Sell Item,
 * with 16 sets of the item pouch, kept in Whetstone's save data. Each set is
 * a snapshot of the pouch: every slot's item and amount, in order (slots 24
 * on, with more pouch slots, in rf_save_more). In
 * the list, the confirm button loads the highlighted set: everything in the
 * pouch the set doesn't have goes to the Item Box, and the set's items come
 * out of the pouch's other slots or the box into their slots. △
 * registers the pouch as the set, □
 * deletes it (each asks first when it would lose a set) and SELECT names it
 * with the game's keyboard, the one it names things with in town. A set the
 * pouch and the box together can't fill is red in the list, and so are the
 * amounts it can't fill. L and R page the set's items when it has more than
 * 24. See
 * src/patches/item-sets.ts, which finds the game's addresses below on each
 * disc and adds the row to the menu.
 *
 * Hooks: three calls of the menu hook. The list window's label call (box()
 * with message IDs, rf_item_sets_label_site) gives the new row its name.
 * The menu's update and draw take a row past Sell Item to Sell's case, whose
 * calls (rf_item_sets_run_site and rf_item_sets_draw_site) run and draw the
 * sets while the row is open, and go on to Sell's otherwise.
 */
#include "keyboard.h"
#include "rf-util.h"

/* Found per disc (src/patches/item-sets.ts). */
extern const u8 rf_item_sets_label_site[];
extern const u8 rf_item_sets_run_site[];
extern const u8 rf_item_sets_draw_site[];
extern const u8 rf_item_sets_names[];      /* the house box's list of row IDs */
extern const u8 rf_item_sets_farm_names[]; /* the farm box's */
extern const u8 rf_box_template[];         /* the list's template: its top at +2, rows at +0xA */
extern const u8 rf_box_confirm[];          /* the menu's confirm and back buttons */
extern const u8 rf_box_back[];
/*
 * What a row's run returns to go back to the list: the bit the menu tests the
 * result for, which Swap × and ○ trades with the menu's other tests, so it goes
 * through rf_swap_mask as the buttons do.
 */
extern const u8 rf_box_exit[];
extern const u8 rf_item_name[];      /* name(save, item): its name, in the game's text */
extern const u8 rf_item_limits[];    /* item 0's stack limit, then every ITEM_ROW bytes */
/*
 * An item's icon, as the game's icon(hud, item, x, y, w, h, 0) draws it
 * but without its check of whether the item can be used, which reads quest
 * code (it jumps into the town's code at the same address): its sprite
 * (sprite(hud, shape, small)), the item's colour from the palette (R, G, B
 * and 1 a colour) and sprite_draw(hud, x, y, w, h, r, g, b, [sp] sprite).
 */
extern const u8 rf_item_sprite[];
extern const u8 rf_item_colours[];
extern const u8 rf_sprite_draw[];
extern const u8 rf_item_bar_hunter[]; /* hunter(object, index) */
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

/* The Item Box menu's object: its cursor, state (1 a row open) and the row's step. */
#define CURSOR 0x36
#define STATE 0x38
#define STEP 0x39 /* 0 when the row opens: the game clears it */
#define ROW 6     /* the new row's: after Sell Item */
/* The HUD's help bar under the box (bit 2), which the game shows for an open row. */
#define HELP_BAR 4

/* The save: the Item Box (1000 slots) and the pouch, each slot a u16 item and s16 amount. */
#define BOX_SLOTS 1000
#define ITEM_ROW 24
#define ITEM_IDS 1280 /* the item table's 1261 IDs, rounded up */
/* From the stack limit in an item's row: its icon's shape and colour. */
#define ITEM_SHAPE 2
#define ITEM_COLOUR 3
#define NO_ICON 0xff
#define BOX_STACK 99

#define BUTTON_SELECT 0x0001
#define BUTTON_TRIANGLE 0x1000
#define BUTTON_SQUARE 0x8000

#define NAME_CHARS 12

/* The game's sound as an item moves (the rest are game.h's). */
#define SOUND_MOVED 25

#define SETS RF_ITEM_SETS
#define SLOTS RF_POUCH_SLOTS /* the game's pouch, and a set's slots in rf_save_data */
#define MAX RF_POUCH_MAX     /* a set's slots: those past SLOTS are in rf_save_more */
#define PAGE 8
#define ITEMS_PAGE SLOTS /* the items window's: two columns of 12 */

typedef struct {
  u16 item;
  s16 amount;
} slot_t;

enum { LIST, ASK_REGISTER, ASK_DELETE, NAMING };

static u8 *save;
static u32 view;
static u32 cursor; /* the set, 0 to 15 */
static u32 shown;  /* the set `short_by` is about, + 1 */
static u32 items_page; /* the highlighted set's items window: 24 a page */
static u8 short_by[MAX]; /* after a load: the slots it filled short */
/* What the pouch and the box can't fill: each set's slots, and whether a set has any. */
static u8 lacking[SETS][MAX];
static u8 lacks[SETS];
static u32 stale; /* the box, the pouch or a set changed since `lacking` */
static const char *message;
static char message_line[RF_ITEM_SET_NAME + 40];
static u16 keyboard_title[24]; /* UCS-2, as the keyboard reads and writes */
static u16 keyboard_text[NAME_CHARS + 1];
static u16 keyboard_out[NAME_CHARS + 1];

static slot_t *box_slots(void) { return (slot_t *)(save + SAVE_ITEM_BOX); }
static slot_t *pouch(void) { return (slot_t *)(save + SAVE_POUCH); }
static char *set_name(u32 set) { return rf_save_data()->item_set_names[set]; }

/* A set's slot `k`: the first 24 in rf_save_data, the rest in rf_save_more. */
static u16 *set_item(u32 set, u32 k) {
  return k < SLOTS ? &rf_save_data()->item_set_items[set][k]
                   : &rf_save_more()->item_set_items[set][k - SLOTS];
}
static u8 *set_amount(u32 set, u32 k) {
  return k < SLOTS ? &rf_save_data()->item_set_amounts[set][k]
                   : &rf_save_more()->item_set_amounts[set][k - SLOTS];
}
/* A set's slots, all MAX of them, into `items` and `amounts` (an amount 0 for an empty slot). */
static void set_slots(u32 set, u16 *items, u8 *amounts) {
  for (u32 k = 0; k < MAX; k++) {
    items[k] = *set_item(set, k);
    amounts[k] = items[k] ? *set_amount(set, k) : 0;
    if (!amounts[k]) items[k] = 0;
  }
}

static u32 limit(u32 item) { return item < ITEM_IDS ? rf_item_limits[item * ITEM_ROW] : 0; }

static u32 count(u32 set) {
  u32 n = 0;
  for (u32 k = 0; k < MAX; k++) n += *set_item(set, k) && *set_amount(set, k);
  return n;
}

/* A set's name: its own (bounded to RF_ITEM_SET_NAME - 1), or "Set 3". */
static char *name_of(char *p, u32 set) {
  const char *s = set_name(set);
  if (s[0]) {
    u32 n = 0;
    while (s[n] && n < RF_ITEM_SET_NAME - 1) *p++ = s[n++];
    return p;
  }
  return rf_number(rf_copy(p, "Set "), set + 1);
}

/* The set's name, then `text` on the next line, in `colour`, into the message line. */
static void say(u32 set, const char *colour, const char *text) {
  char *p = name_of(rf_copy(message_line, colour), set);
  *p++ = '\n';
  *rf_copy(rf_copy(p, text), "~C00") = 0;
  message = message_line;
}

/* Takes up to `amount` of `item` out of the box; how many it took. */
static u32 take(u32 item, u32 amount) {
  slot_t *b = box_slots();
  u32 took = 0;
  for (u32 k = 0; k < BOX_SLOTS && took < amount; k++) {
    if (b[k].item != item || b[k].amount <= 0) continue;
    u32 n = (u32)b[k].amount;
    if (n > amount - took) n = amount - took;
    took += n;
    b[k].amount -= (s16)n;
    if (!b[k].amount) b[k].item = 0;
  }
  return took;
}

static u32 can_store(u32 item) {
  return ((u32(*)(u8 *, u32))rf_can_store)(*rf_can_store_object, item);
}

/* Sends `amount` of a pouch slot's item to the box; what didn't fit (or can't go in) stays. */
static void put(slot_t *p, u32 amount) {
  if (!can_store(p->item)) return;
  const u32 over =
      ((u32(*)(u8 *, u32, u32, u32))rf_add_to_box)(save, p->item, amount, 0xffff) & 0xffff;
  if (over >= amount) return;
  p->amount -= (s16)(amount - over);
  if (p->amount <= 0) p->item = 0, p->amount = 0;
}

/*
 * The pouch's slots, into `p`; how many it has. With more pouch slots
 * (pouch-slots.c) the town's window is home, so the save's 24 are the live
 * pouch's first 24 and the rest are only in the live pouch.
 */
static u32 pouch_slots(slot_t **p) {
  slot_t *game = pouch();
  u16 *w = rf_pouch_live && rf_pouch_size ? rf_pouch_live() : 0;
  u32 n = w ? rf_pouch_size() : SLOTS;
  if (n > MAX) n = MAX;
  if (n < SLOTS) n = SLOTS;
  for (u32 k = 0; k < n; k++) p[k] = k < SLOTS ? &game[k] : (slot_t *)(w + k * 2);
  return n;
}

static void item_bar(void) {
  if (!*rf_item_bar_object) return;
  const u32 hunter =
      ((u32(*)(u8 *, u32))rf_item_bar_hunter)(*rf_item_bar_object, save[SAVE_HUNTER]);
  if (hunter) ((void (*)(u32))rf_item_bar)(hunter);
}

/*
 * The set into the pouch: first relocate/merge items already in the pouch into
 * their matching target slots (so reordering works even when the box is full),
 * then send excess/unwanted items to the box, then take what's still missing
 * from the box without exceeding the item's carry limit across the whole
 * pouch. A set's slots past the pouch's (it had more when it was registered)
 * are short.
 */
static void load(u32 set) {
  slot_t *p[MAX];
  const u32 n = pouch_slots(p);
  u16 items[MAX];
  u8 amounts[MAX];
  set_slots(set, items, amounts);
  u32 kept = 0, missing = 0;
  for (u32 k = 0; k < n; k++) {
    if (!p[k]->item || p[k]->amount <= 0) p[k]->item = 0, p[k]->amount = 0;
  }
  /* Pass 0: move items already in the pouch to matching target slots before touching the box. */
  for (u32 k = 0; k < n; k++) {
    const u32 item = items[k];
    if (!item || p[k]->item == item) continue;
    for (u32 j = 0; j < n; j++) {
      if (j == k || p[j]->item != item || p[j]->item == items[j]) continue;
      slot_t tmp = *p[k];
      *p[k] = *p[j];
      *p[j] = tmp;
      break;
    }
  }
  for (u32 k = 0; k < n; k++) {
    if (!p[k]->item) continue;
    const u32 keep = p[k]->item == items[k] ? amounts[k] : 0;
    if ((u32)p[k]->amount > keep) put(p[k], (u32)p[k]->amount - keep);
    if (p[k]->item && (u32)p[k]->amount > keep) kept++;
  }
  for (u32 k = 0; k < MAX; k++) {
    short_by[k] = 0;
    const u32 item = items[k];
    if (!item) continue;
    if (k >= n || (p[k]->item && p[k]->item != item)) {
      short_by[k] = 1;
      missing++;
      continue;
    }
    u32 cap = limit(item);
    u32 want = amounts[k];
    if (want > cap) want = cap;
    /* Count what's stuck elsewhere in the pouch so we never exceed carry limit or duplicate stacks. */
    u32 elsewhere = 0;
    for (u32 j = 0; j < n; j++) {
      if (j != k && p[j]->item == item && p[j]->amount > 0) elsewhere += (u32)p[j]->amount;
    }
    const u32 have = p[k]->item == item ? (u32)p[k]->amount : 0;
    u32 max_here = cap > elsewhere ? cap - elsewhere : 0;
    u32 target = want < max_here ? want : max_here;
    const u32 got = have < target ? take(item, target - have) : 0;
    if (have + got) p[k]->item = (u16)item, p[k]->amount = (s16)(have + got);
    if (have + got < want) {
      short_by[k] = 1;
      missing++;
    }
  }
  item_bar();
  shown = set + 1;
  stale = 1;
  if (kept) {
    say(set, "~C02", "Some items stay.");
  } else if (missing) {
    char line[24];
    *rf_copy(rf_number(rf_copy(line, "Loaded, "), missing), " short.") = 0;
    say(set, "~C02", line);
  } else {
    say(set, "~C03", "Loaded.");
  }
  rf_play_sound(SOUND_MOVED);
}

/* The whole pouch, every slot it has, as the set. */
static void save_pouch(u32 set) {
  slot_t *p[MAX];
  const u32 n = pouch_slots(p);
  for (u32 k = 0; k < MAX; k++) {
    const int has = k < n && p[k]->item && p[k]->amount > 0;
    *set_item(set, k) = has ? p[k]->item : 0;
    *set_amount(set, k) = has ? (u8)(p[k]->amount > 0xff ? 0xff : p[k]->amount) : 0;
  }
  shown = 0;
  stale = 1;
  say(set, "~C03", "Registered.");
  rf_play_sound(SOUND_MOVED);
}

static void delete_set(u32 set) {
  for (u32 k = 0; k < MAX; k++) *set_item(set, k) = 0, *set_amount(set, k) = 0;
  shown = 0;
  stale = 1;
  say(set, "~C03", "Deleted.");
  set_name(set)[0] = 0;
  rf_play_sound(SOUND_MOVED);
}

static int pouch_empty(void) {
  slot_t *p[MAX];
  const u32 n = pouch_slots(p);
  for (u32 k = 0; k < n; k++) {
    if (p[k]->item && p[k]->amount > 0) return 0;
  }
  return 1;
}

/* Opens the keyboard on the set's name; 0 if the game's keyboard is busy or missing. */
static int start_naming(u32 set) {
  char heading[RF_ITEM_SET_NAME + 8];
  *name_of(rf_copy(heading, set_name(set)[0] ? "Rename " : "Name "), set) = 0;
  to_ucs2(keyboard_title, heading, sizeof keyboard_title / 2 - 1);
  to_ucs2(keyboard_text, set_name(set), NAME_CHARS);
  return keyboard_open(keyboard_title, keyboard_text, keyboard_out, NAME_CHARS);
}

/* While the keyboard is up: when it's done, the name it gave, if it changed. */
static void naming(void) {
  if (keyboard_up()) return;
  view = LIST;
  if (!keyboard_changed()) return;
  from_ucs2(set_name(cursor), RF_ITEM_SET_NAME, keyboard_out, NAME_CHARS);
  say(cursor, "~C03", "Named.");
  rf_play_sound(SOUND_MOVED);
}

/*
 * Which slots of each set the pouch and the box together can't fill, as a
 * load would fill them (in slot order, each up to its stack limit). Run
 * when the row opens and after each change: only the sets change the box
 * and the pouch while it's open. The box and the pouch are counted once, by
 * item. A load's sends to the box are played out in slot order, using up the
 * room in the box's stacks of each item and then its free slots: a
 * pouch stack the box can't take (can_store refuses it, or the room ran
 * out) stays where it is, so it blocks its slot unless it's the slot's
 * item, what stays isn't there for the set's other slots, and it counts
 * against what they can carry of its item. A set's slots past the pouch's
 * can't be filled.
 */
static u32 totals[ITEM_IDS];
/* A set's play-through (static: too big for the game's stack). */
static u16 sim_items[MAX];
static u8 sim_amounts[MAX];
static u32 left[MAX]; /* what the box has of each slot's item, at the set's first slot with it */
static u8 first[MAX];
static u32 room[MAX]; /* each pouch stack's room in the box's stacks of its item, as the sends use it */
static u8 sim_storable[MAX];
static slot_t sim[MAX];
static u8 storable[MAX];
static u32 stack_room[MAX];

static void check(void) {
  const slot_t *b = box_slots();
  slot_t *p[MAX];
  const u32 n = pouch_slots(p);
  for (u32 k = 0; k < ITEM_IDS; k++) totals[k] = 0;
  u32 free_slots = 0;
  for (u32 k = 0; k < BOX_SLOTS + n; k++) {
    const slot_t *s = k < BOX_SLOTS ? &b[k] : p[k - BOX_SLOTS];
    if (!s->item || s->amount <= 0) {
      free_slots += k < BOX_SLOTS;
      continue;
    }
    if (s->item < ITEM_IDS) totals[s->item] += (u32)s->amount;
  }
  /* Each pouch stack: whether the box takes its item, and the room in the box's stacks of it. */
  for (u32 j = 0; j < n; j++) {
    const u32 item = p[j]->item;
    storable[j] = 0;
    stack_room[j] = 0;
    if (!item || p[j]->amount <= 0) continue;
    storable[j] = can_store(item) != 0;
    for (u32 k = 0; k < BOX_SLOTS; k++) {
      if (b[k].item == item && b[k].amount > 0 && b[k].amount < BOX_STACK) {
        stack_room[j] += BOX_STACK - (u32)b[k].amount;
      }
    }
  }
  for (u32 set = 0; set < SETS; set++) {
    const u16 *items = sim_items;
    const u8 *amounts = sim_amounts;
    set_slots(set, sim_items, sim_amounts);
    for (u32 j = 0; j < n; j++) {
      first[j] = (u8)j;
      for (u32 i = 0; i < j; i++) {
        if (items[i] == items[j]) {
          first[j] = (u8)i;
          break;
        }
      }
      room[j] = stack_room[j];
      sim_storable[j] = storable[j];
      sim[j] = *p[j];
      if (!sim[j].item || sim[j].amount <= 0) sim[j].item = 0, sim[j].amount = 0;
    }
    /* Pass 0 simulation: mirror load()'s in-pouch relocations before sending to the box. */
    for (u32 k = 0; k < n; k++) {
      const u32 item = items[k];
      if (!item || sim[k].item == item) continue;
      for (u32 j = 0; j < n; j++) {
        if (j == k || sim[j].item != item || sim[j].item == items[j]) continue;
        slot_t tmp = sim[k];
        sim[k] = sim[j];
        sim[j] = tmp;
        u8 ts = sim_storable[k];
        sim_storable[k] = sim_storable[j];
        sim_storable[j] = ts;
        u32 tr = room[k];
        room[k] = room[j];
        room[j] = tr;
        break;
      }
    }
    /*
     * The load's sends, in slot order: what the set doesn't want there (all
     * of another item, or the excess of its own). Each send uses up the room
     * the later stacks of its item would have, and a new stack in a free
     * slot adds room. What doesn't go in stays in the pouch.
     */
    u32 free = free_slots;
    for (u32 j = 0; j < n; j++) {
      if (!sim[j].item || sim[j].amount <= 0) continue;
      const u32 keep = sim[j].item == items[j] ? amounts[j] : 0;
      if ((u32)sim[j].amount <= keep) continue;
      u32 sent = (u32)sim[j].amount - keep;
      if (sim_storable[j]) {
        const u32 topped = sent < room[j] ? sent : room[j];
        sent -= topped;
        s32 more = -(s32)topped;
        if (sent && free) free--, more += BOX_STACK - (s32)sent, sent = 0;
        for (u32 i = j + 1; i < n; i++) {
          if (sim[i].item == sim[j].item) room[i] = (u32)((s32)room[i] + more);
        }
      }
      sim[j].amount = (s16)(keep + sent);
      if (!sim[j].amount) sim[j].item = 0;
    }
    /* The box then has all of an item but what's still in the pouch. */
    for (u32 k = 0; k < n; k++) {
      left[k] = first[k] == k && items[k] < ITEM_IDS ? totals[items[k]] : 0;
      for (u32 j = 0; first[k] == k && j < n; j++) {
        if (sim[j].item != items[k] || !sim[j].amount) continue;
        left[k] -= (u32)sim[j].amount < left[k] ? (u32)sim[j].amount : left[k];
      }
    }
    /* The takes, as load() makes them. */
    lacks[set] = 0;
    for (u32 j = 0; j < MAX; j++) {
      lacking[set][j] = 0;
      if (!items[j]) continue;
      if (j >= n) {
        lacking[set][j] = 1, lacks[set] = 1;
        continue;
      }
      const u32 cap = limit(items[j]);
      const u32 want = amounts[j] < cap ? amounts[j] : cap;
      if (sim[j].item && sim[j].item != items[j]) {
        if (want) lacking[set][j] = 1, lacks[set] = 1;
        continue;
      }
      u32 elsewhere = 0;
      for (u32 i = 0; i < n; i++) {
        if (i != j && sim[i].item == items[j]) elsewhere += (u32)sim[i].amount;
      }
      const u32 room_here = cap > elsewhere ? cap - elsewhere : 0;
      const u32 target = want < room_here ? want : room_here;
      const u32 here = sim[j].item ? (u32)sim[j].amount : 0;
      u32 *box = &left[first[j]];
      u32 got = here < target ? target - here : 0;
      if (got > *box) got = *box;
      *box -= got;
      if (here + got) sim[j].item = items[j], sim[j].amount = (s16)(here + got);
      if (here + got < want) lacking[set][j] = 1, lacks[set] = 1;
    }
  }
  stale = 0;
}

/* A frame of the open row: the buttons pressed; what the menu gets back. */
static u32 run(u8 *q, u32 b) {
  u8 *hud = *rf_town_hud;
  if (hud) *(u32 *)(hud + HUD_HELP) &= ~(u32)HELP_BAR; /* the help is ours */
  if (!q[STEP]) {
    q[STEP] = 1;
    /* The save's 24 slots are the live pouch's first 24 (pouch_slots). */
    if (rf_pouch_home) rf_pouch_home();
    items_page = 0;
    view = LIST;
    message = 0;
    shown = 0;
    stale = 1;
  }
  const u32 confirm = rf_swap_mask((u32)rf_box_confirm), back = rf_swap_mask((u32)rf_box_back);
  if (view == NAMING) {
    naming();
    return 0;
  }
  if (view != LIST) {
    if (b & confirm) {
      if (view == ASK_DELETE) delete_set(cursor);
      else save_pouch(cursor);
      view = LIST;
    } else if (b & back) {
      rf_play_sound(SOUND_BACK);
      message = 0;
      view = LIST;
    }
    return 0;
  }
  if (b & back) {
    view = LIST;
    return rf_swap_mask((u32)rf_box_exit);
  }
  const u32 page = cursor / PAGE * PAGE, row = cursor % PAGE;
  u32 to = cursor;
  if (b & RF_BUTTON_UP) to = page + (row + PAGE - 1) % PAGE;
  else if (b & RF_BUTTON_DOWN) to = page + (row + 1) % PAGE;
  else if (b & (RF_BUTTON_LEFT | RF_BUTTON_RIGHT)) to = (cursor + PAGE) % SETS;
  if (to != cursor) {
    cursor = to;
    items_page = 0;
    message = 0;
    rf_play_sound(SOUND_MOVE);
    return 0;
  }
  const int has = count(cursor) > 0;
  if ((b & (RF_BUTTON_L | RF_BUTTON_R)) && count(cursor) > ITEMS_PAGE) {
    items_page ^= 1;
    rf_play_sound(SOUND_MOVE);
    return 0;
  }
  if (b & confirm) {
    if (has) {
      load(cursor);
    } else if (pouch_empty()) {
      message = "~C02The pouch is empty.~C00";
      rf_play_sound(SOUND_REFUSED);
    } else {
      view = ASK_REGISTER;
      message = 0;
      rf_play_sound(SOUND_CHOOSE);
    }
  } else if (b & BUTTON_TRIANGLE) {
    if (pouch_empty()) {
      message = "~C02The pouch is empty.~C00";
      rf_play_sound(SOUND_REFUSED);
    } else if (has) {
      view = ASK_REGISTER;
      message = 0;
      rf_play_sound(SOUND_CHOOSE);
    } else {
      save_pouch(cursor);
    }
  } else if (b & BUTTON_SQUARE) {
    if (has) {
      view = ASK_DELETE;
      message = 0;
      rf_play_sound(SOUND_CHOOSE);
    } else {
      rf_play_sound(SOUND_REFUSED);
    }
  } else if (b & BUTTON_SELECT) {
    message = 0;
    if (start_naming(cursor)) {
      view = NAMING;
      rf_play_sound(SOUND_CHOOSE);
    } else {
      rf_play_sound(SOUND_REFUSED);
    }
  }
  return 0;
}

/* --- Drawing: the list of sets, the highlighted one's items, and the help. --- */

/* The rect window() reads (menu.c's). */
typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h, colour, style;
  s16 text_x, text_y;
  u8 line_height, pad[3];
} rf_rect;

/* The list window box() reads (menu.c's). */
typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h, colour, style;
  s16 text_x, text_y;
  u16 line_height, rows;
  const char *const *names;
  u32 flags;
  u16 bar_x, bar_y, bar_w, bar_h;
  u16 title_x, title_y;
} rf_list;

#define GLYPH 14
#define ADVANCE 7 /* a column: half the glyph, as the game centres text */
#define LINE 16
#define ALPHA 0xff
#define NAMES_STRINGS 3
#define LIST_X 16
/* The Item Box's list's top, which item-sets.ts moves up for the new rows: the windows line up with it. */
#define TEMPLATE_TOP 2
#define LIST_W 160
#define HELP_Y(top) ((top) + LINE * (PAGE + 1) + 0x10 + 4)
#define ITEMS_X 180
#define ITEMS_W 292 /* to 8 px from the screen's right edge */
#define ITEMS_H (LINE * (ITEMS_PAGE / 2 + 1) + 0x10)
#define COLUMN_W ((ITEMS_W - 16 - 8) / 2) /* two, 8 px apart, inside the frame's 8 px */
#define ICON 16 /* the game's small item icons, as the pouch's */
#define NAME_X (ICON + 2)
#define NAME_COLUMNS 13 /* then a gap and three digits */

/* Their tops follow the list's (draw). */
static rf_rect help_rect = {LIST_X, 0, LIST_W, LINE * 4 + 0x10, GLYPH, GLYPH, 0, 0, LIST_X + 8, 0,
                            LINE, {0}};
static rf_rect items_rect = {ITEMS_X, 0, ITEMS_W, ITEMS_H, GLYPH, GLYPH, 0, 0, ITEMS_X + 8, 0,
                             LINE, {0}};

static char shown_names[SETS][RF_ITEM_SET_NAME + 8] __attribute__((aligned(4)));
static const char *page_names[PAGE];
static char title[24];
static char items_title[RF_ITEM_SET_NAME + 24]; /* ~C05, the name, " ~C03(Loaded)", ~C00 */
static char name[NAME_COLUMNS * 3 + 1];
static char amount[12];
static char help[128];

/*
 * The help, with the confirm and back buttons' icons as the disc has them
 * (× and ○, or ○ and × on Japanese discs), filled in by rf_item_sets_init.
 * ~B00 is ○, ~B01 ×, ~B02 △, ~B03 □ and ~B07 SELECT.
 */
#define CONFIRM_ICON '1'
#define BACK_ICON '0'
static char hints[] = "~B01Load  ~B02Register\n~B03Delete  ~B07Name";
static char ask_register[] = "Register the pouch\nas this set?\n\n~B01Yes  ~B00No";
static char ask_replace[] = "Replace this set\nwith the pouch?\n\n~B01Yes  ~B00No";
static char ask_delete[] = "Delete this set?\n\n\n~B01Yes  ~B00No";

/* Swaps the confirm and back icons in `s`, for a disc whose confirm is ○. */
static void swap_icons(char *s) {
  for (; *s; s++) {
    if (s[0] != '~' || s[1] != 'B' || s[2] != '0') continue;
    if (s[3] == CONFIRM_ICON) s[3] = BACK_ICON;
    else if (s[3] == BACK_ICON) s[3] = CONFIRM_ICON;
  }
}
static const char empty_set[] = "~C10Empty~C00";
static const char text_format[] = "%s";

/* `s`, cut to `columns` (a UTF-8 character a column), into `name`. */
static const char *cut(const char *s, u32 columns) {
  u32 n = 0, used = 0;
  while (s[n] && n < sizeof name - 1) {
    const u8 c = (u8)s[n];
    if ((c & 0xc0) != 0x80 && used++ == columns) break;
    name[n] = s[n];
    n++;
  }
  name[n] = 0;
  return name;
}

static void icon(u8 *hud, u32 item, u32 x, u32 y) {
  if (item >= ITEM_IDS) return;
  const u8 *row = &rf_item_limits[item * ITEM_ROW];
  if (row[ITEM_SHAPE] == NO_ICON) return;
  const u32 sprite = ((u32(*)(u8 *, u32, u32))rf_item_sprite)(hud, row[ITEM_SHAPE], 1) & 0xffff;
  const u8 *c = &rf_item_colours[row[ITEM_COLOUR] * 4];
  rf_call9(rf_sprite_draw, (u32)hud, x, y, ICON, ICON, c[0], c[1], c[2], sprite);
}

static void print(u8 *printer, u32 x, u32 y, const char *format, const char *text) {
  rf_call8(rf_print, (u32)printer, x, y, (u32)format, (u32)text, 0, 0, 0);
}

static void draw(u8 *q) {
  (void)q;
  u8 *hud = *rf_town_hud, *printer = *rf_printer;
  if (!hud || !printer) return;
  if (stale) check();
  const u32 page = cursor / PAGE;

  char *p = rf_copy(title, "~C05Item Sets ");
  p = rf_number(p, page + 1);
  *rf_copy(p, "/2~C00") = 0;
  for (u32 k = 0; k < PAGE; k++) {
    const u32 set = page * PAGE + k;
    /* A set the pouch and the box can't fill is red. */
    char *n = shown_names[set];
    if (lacks[set]) *rf_copy(name_of(rf_copy(n, "~C02"), set), "~C00") = 0;
    else *name_of(n, set) = 0;
    page_names[k] = shown_names[set];
  }
  const u32 top = *(const u16 *)(rf_box_template + TEMPLATE_TOP);
  items_rect.y = (u16)top, items_rect.text_y = (s16)(top + 9);
  help_rect.y = (u16)HELP_Y(top), help_rect.text_y = (s16)(HELP_Y(top) + 9);
  rf_list l;
  l.x = LIST_X, l.y = (u16)top, l.w = LIST_W;
  l.h = LINE * (PAGE + 1) + 0x10;
  l.glyph_w = l.glyph_h = GLYPH;
  l.colour = 5, l.style = 3;
  l.text_x = LIST_X + 8, l.text_y = (s16)(top + 0x19);
  l.line_height = LINE, l.rows = PAGE;
  l.names = page_names;
  l.flags = 0x8000c040;
  l.bar_x = LIST_X + 6, l.bar_y = (u16)(l.text_y - 2), l.bar_w = LIST_W - 12;
  l.bar_h = LINE + 1;
  l.title_x = LIST_X + 8, l.title_y = (u16)(top + 7);
  rf_call8(rf_box, (u32)hud, (u32)&l, (u32)title, cursor % PAGE, ALPHA, NAMES_STRINGS, 0, 0);
  for (u32 k = 0; k < PAGE; k++) {
    if (count(page * PAGE + k)) continue;
    print(printer, LIST_X + LIST_W - 8 - 5 * ADVANCE, (u32)(l.text_y + k * LINE), empty_set, 0);
  }

  /*
   * The highlighted set's items, in two columns, short ones (after a load) in
   * red; past 24 of them, a page each, which L and R turn.
   */
  const u32 pages = count(cursor) > ITEMS_PAGE ? 2 : 1;
  if (items_page >= pages) items_page = 0;
  char *it = name_of(rf_copy(items_title, "~C05"), cursor);
  if (shown == cursor + 1) it = rf_copy(it, " ~C03(Loaded)");
  if (pages > 1) it = rf_copy(rf_number(rf_copy(it, " ~C00~B04"), items_page + 1), "/2~B05");
  *rf_copy(it, "~C00") = 0;
  ((void (*)(u8 *, const rf_rect *, const char *, u32))rf_window)(hud, &items_rect, items_title,
                                                                  ALPHA);
  u16 items[MAX];
  u8 amounts[MAX];
  set_slots(cursor, items, amounts);
  u32 n = 0;
  for (u32 k = 0; k < MAX; k++) {
    if (!items[k]) continue;
    const u32 at = n++;
    if (at / ITEMS_PAGE != items_page) continue;
    const u32 x = ITEMS_X + 8 + (at % ITEMS_PAGE / (ITEMS_PAGE / 2)) * (COLUMN_W + 8);
    const u32 y = top + 9 + LINE * (1 + at % (ITEMS_PAGE / 2));
    const char *text = ((const char *(*)(u8 *, u32))rf_item_name)(save, items[k]);
    icon(hud, items[k], x, y - 1);
    if (text) print(printer, x + NAME_X, y, text_format, cut(text, NAME_COLUMNS));
    const int red = lacking[cursor][k] || (shown == cursor + 1 && short_by[k]);
    char *a = rf_copy(amount, red ? "~C02" : "");
    a = rf_number(a, amounts[k]);
    *rf_copy(a, red ? "~C00" : "") = 0;
    const u32 digits = amounts[k] >= 100 ? 3 : amounts[k] >= 10 ? 2 : 1;
    print(printer, x + COLUMN_W - digits * ADVANCE, y, text_format, amount);
  }

  const char *text = hints;
  if (view == ASK_DELETE) text = ask_delete;
  else if (view == ASK_REGISTER) text = count(cursor) ? ask_replace : ask_register;
  else if (message) {
    p = rf_copy(help, hints);
    *p++ = '\n';
    *rf_copy(p, message) = 0;
    text = help;
  }
  ((void (*)(u8 *, const rf_rect *, const char *, u32))rf_window)(hud, &help_rect, text, ALPHA);
}

static const char label[] = "Item Sets";

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled) return;
  if (m->site == (u32)rf_item_sets_label_site) {
    const u32 names = m->args[2];
    if ((names != (u32)rf_item_sets_names && names != (u32)rf_item_sets_farm_names) ||
        m->s2 != ROW) {
      return;
    }
    m->result = (s32)label;
    m->handled = 1;
    return;
  }
  if (m->site != (u32)rf_item_sets_run_site && m->site != (u32)rf_item_sets_draw_site) return;
  u8 *q = (u8 *)m->args[0];
  if (q[STATE] != 1 || q[CURSOR] != ROW) return; /* Sell's */
  if (m->site == (u32)rf_item_sets_run_site) {
    m->result = (s32)run(q, m->args[1] & 0xffff);
  } else {
    draw(q);
    m->result = 0;
  }
  m->handled = 1;
}

void rf_item_sets_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  view = LIST;
  cursor = 0;
  shown = 0;
  items_page = 0;
  stale = 1;
  message = 0;
  if ((u32)rf_box_confirm == RF_BUTTON_CIRCLE && hints[3] == CONFIRM_ICON) {
    swap_icons(hints), swap_icons(ask_register), swap_icons(ask_replace), swap_icons(ask_delete);
  }
  rf_on(RF_HOOK_MENU, menu);
}
