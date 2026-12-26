/*
 * Harvest all: standing at the farm's Item Box, its prompt has a second
 * line, "△ :Harvest All to Item Box", while the farm holds anything; △
 * sends everything every spot holds to the Item Box. See
 * src/patches/harvest.ts, which finds the game's addresses below on each
 * disc and the call this takes.
 *
 * Hook: the menu hook's prompt call (rf_harvest_site), the farm box
 * prompt's last message lookup (its text, for the banner's width), which
 * only that prompt makes. The Gathering Hall's Item Box is the same type of
 * point, so this goes by the hunter's stage. This makes the game's call,
 * then, at the farm, draws the second banner below the game's as an NPC's
 * second choice is drawn, and reads the buttons: on △ it harvests. What
 * doesn't fit in the box stays on the farm.
 *
 * Two more calls (rf_fertilise_*_site) are the field screen's use of a
 * fertiliser, which this notes per plot so a replanted one gets the same.
 */
#include "rf.h"
#include "rf-util.h"
#include "box-prompt.h"

/* Found per disc (src/patches/harvest.ts, send-all.ts' findBoxCalls). */
extern const u8 rf_farm[];       /* the farm's offset in the save */
extern const u8 rf_harvest_site[]; /* the prompt call's site */
extern const u8 rf_fertilise_site[]; /* the fertiliser calls' sites */
extern const u8 rf_fertilise_picked_site[];
extern const u8 rf_item_seen[];  /* item_seen(save, item), as the game after a send */
extern u8 *const rf_log_object[]; /* the town's HUD */
extern const u8 rf_item_name[];  /* name(save, item): its name, in the game's text */
extern const u8 rf_item_sound[]; /* item_sound(object, item): the jingle for its rarity */
extern u8 *const rf_item_sound_object[];
extern const u8 rf_harvest_hunter[]; /* hunter(players, index): the hunter the prompt is for */
extern u8 *const rf_harvest_players[];
extern const u8 rf_box_count[] __attribute__((weak)); /* count(0, item): how many the Item Box holds */
extern const u8 rf_box_take[] __attribute__((weak)); /* take(0, item, amount, slot): from slot, then any */
/* The Casting Machine's (harvest.ts' findCastingMachine), 0 where it doesn't match. */
extern const u8 rf_held_count[] __attribute__((weak)); /* count(items, list, n, out): {item, pouch, box} each held */
extern const u8 rf_held_take[] __attribute__((weak));  /* take(machine): its Net, from the pouch, else the box */
extern const u8 rf_flag_test[] __attribute__((weak));  /* test(save, flag) */
extern const u8 rf_flag_set[] __attribute__((weak));   /* set(save, flag) */
extern const u8 rf_cast_flag[] __attribute__((weak));  /* the machine's: used since the last quest */

/* The farm, from rf_farm: what's there, then each spot's stock (harvest.ts). */
#define FIELD_LEVEL 0
#define MINING_LEVEL 2
#define INSECT_LEVEL 3
#define MUSHROOM_LEVEL 4
#define HONEY_LEVEL 5
#define PIER_LEVEL 1 /* 0-2: the Fishing Pier, +1, +2 */
#define FACILITIES 6
#define PIER_BAIT 7 /* the pier's own bait, its two spots': the restock makes it 3, 6 or 9 */
#define CASTING_MACHINE 1 /* in FACILITIES: the Fishing Pier's Casting Machine is built */
#define MINING 0x08 /* 5 points of 4 items */
#define INSECTS 0x30
#define POINT_ITEMS 4
#define POINTS 5
#define MUSHROOMS 0x58 /* 3 trees, one per level, of 8 items */
#define MUSHROOM_ITEMS 8
#define HONEY 0x88 /* 3 hives of 6 */
#define HONEY_ITEMS 6
#define LEVELS 3
#define DUNG_PILE 0xac /* 1 Dung or none: the restock's coin flip, gathered like a point */
#define FIELD 0xb0 /* 3 plots of 40 bytes */
#define PLOT_BYTES 40
#define PLOT_FERTILISER 2 /* u16, after the seed (u16 at 0) */
#define PLOT_ITEMS 4 /* 12 items, u16 */
#define PLOT_AMOUNTS 0x1c /* and their amounts, u8 */
#define PLOT_SLOTS 12
#define PLOTS 3
#define ANY_SLOT 0xffff

/* The field's fertilisers, and the most a plot takes (the field's own screen). */
#define DUNG 67          /* 2 on one plot */
#define DROPPINGS 68     /* Wyvern Droppings: 2 on every plot */
#define WORM 137         /* 1 on one plot */
#define FERTILISED 2

/* The field's screen, as it uses a fertiliser: its row and the rows' items. */
#define SCREEN_ROW 3
#define SCREEN_ITEMS 0x50
#define SCREEN_ITEM_BYTES 6

#define KEPT 48 /* kinds of item one harvest can list */

static u8 *save;

typedef u32 (*can_store_fn)(u8 *, u32);
typedef u32 (*add_fn)(u8 *, u32, u32, u32);
typedef void (*seen_fn)(u8 *, u32);

/* What one harvest sent, by item, and what it left. */
static u16 items[KEPT];
static u16 amounts[KEPT];
static u32 kinds, sent, left;

static void count(u32 item, u32 amount) {
  sent += amount;
  for (u32 k = 0; k < kinds; k++) {
    if (items[k] == item) {
      amounts[k] += amount;
      return;
    }
  }
  if (kinds < KEPT) {
    items[kinds] = item;
    amounts[kinds++] = amount;
  }
}

/* Sends `amount` of `item` to the box; what didn't fit. */
static u32 send(u32 item, u32 amount) {
  if (!((can_store_fn)rf_can_store)(*rf_can_store_object, item)) return amount;
  const u32 over = ((add_fn)rf_add_to_box)(save, item, amount, 0xffff) & 0xffff;
  if (over < amount) {
    ((seen_fn)rf_item_seen)(save, item);
    count(item, amount - over);
  }
  return over;
}

/* A spot's list of single items: sends them, keeping what didn't fit at the front. */
static void take(u16 *list, u32 n) {
  u32 keep = 0;
  for (u32 k = 0; k < n; k++) {
    const u32 item = list[k];
    if (!item) continue;
    if (send(item, 1)) {
      list[keep++] = item;
      left++;
    }
  }
  while (keep < n) list[keep++] = 0;
}

/*
 * A field plot: items with amounts. A plot sent whole loses its seed and
 * fertiliser, as in the game's own field harvest: the farm's restock regrows
 * any plot with a seed and no items.
 */
static void take_plot(u8 *plot) {
  u16 *list = (u16 *)(plot + PLOT_ITEMS);
  u8 *amount = plot + PLOT_AMOUNTS;
  u32 keep = 0, had = 0;
  for (u32 k = 0; k < PLOT_SLOTS; k++) {
    const u32 item = list[k], n = amount[k];
    if (!item || !n) continue;
    had = 1;
    const u32 over = send(item, n);
    if (over) {
      list[keep] = item;
      amount[keep++] = over;
      left += over;
    }
  }
  if (had && !keep) *(u16 *)plot = *(u16 *)(plot + PLOT_FERTILISER) = 0;
  for (; keep < PLOT_SLOTS; keep++) list[keep] = amount[keep] = 0;
}

static u32 at_most(u32 level, u32 most) { return level < most ? level : most - 1; }

/* Calls `fn` on every list the farm has, or counts what's in them when `fn` is 0. */
static u32 each(void (*fn)(u16 *, u32), void (*plots)(u8 *)) {
  u8 *farm = save + (u32)rf_farm;
  u32 any = 0;
  for (u32 k = 0; k <= at_most(farm[FIELD_LEVEL], PLOTS); k++) {
    u8 *plot = farm + FIELD + k * PLOT_BYTES;
    if (plots) plots(plot);
    else
      for (u32 j = 0; j < PLOT_SLOTS; j++) any |= ((u16 *)(plot + PLOT_ITEMS))[j] && plot[PLOT_AMOUNTS + j];
  }
  struct {
    u32 offset, size, first, last, count;
  } lists[5] = {
      {MINING, POINT_ITEMS, 0, at_most(farm[MINING_LEVEL], POINTS), POINTS},
      {INSECTS, POINT_ITEMS, 0, at_most(farm[INSECT_LEVEL], POINTS), POINTS},
      {MUSHROOMS, MUSHROOM_ITEMS, farm[MUSHROOM_LEVEL] - 1, farm[MUSHROOM_LEVEL] - 1, LEVELS},
      {HONEY, HONEY_ITEMS, farm[HONEY_LEVEL] - 1, farm[HONEY_LEVEL] - 1, LEVELS},
      {DUNG_PILE, 1, 0, 0, 1}, /* always there: its point (type 21) checks nothing */
  };
  for (u32 l = 0; l < 5; l++) {
    /* No tree or hive: level 0, so first is past last (or past its count). */
    for (u32 k = lists[l].first; k <= lists[l].last && k < lists[l].count; k++) {
      u16 *list = (u16 *)(farm + lists[l].offset + k * lists[l].size * 2);
      if (fn) fn(list, lists[l].size);
      else
        for (u32 j = 0; j < lists[l].size; j++) any |= list[j];
    }
  }
  return any;
}

/* --- The card: what one harvest sent, as a game window over the town. --- */

#define GLYPH 14
#define ADVANCE 7 /* half the glyph: the game's centring */
#define ROW 16
#define CARD_W 440 /* two columns of kinds */
#define COLUMN_W ((CARD_W - 16) / 2)
#define CARD_X ((480 - CARD_W) / 2)
#define CARD_Y 56 /* under the prompt's two banners */
#define ICON 14
#define NAME_X 20
#define NAME_COLUMNS 18
#define PER_COLUMN 9
#define SHOWN (2 * PER_COLUMN) /* kinds shown; the rest are counted */

static u32 card_open;           /* a harvest's card is showing */
static u32 frames, last_frame;  /* the pad hook's count, and the last frame the prompt was drawn */
/* The game's print queues its text and draws it later, so each line keeps its own buffer. */
static char names[SHOWN][56], counts[SHOWN][16], more_line[32], full_line[48];

static const char *const prompt = "Harvest All to Item Box";
static const char *const card_title = "Harvested";
static const char text_format[] = "%s";
static const char *const close_text = "~B01 :Close";
static const char *const none_text = "Nothing fit in the Item Box.";

/* `s` up to `n` columns and what fits `out`, in whole UTF-8 characters. */
static const char *cut(char *out, u32 size, const char *s, u32 n) {
  u32 k = 0;
  for (u32 columns = 0; s[k] && columns < n; columns++) {
    u32 end = k + 1;
    while (((u8)s[end] & 0xc0) == 0x80) end++;
    if (end >= size) break;
    for (; k < end; k++) out[k] = s[k];
  }
  out[k] = 0;
  return out;
}

static void draw_card(u8 *hud, u8 *printer) {
  const u32 shown = kinds < SHOWN ? kinds : SHOWN;
  const u32 more = kinds - shown;
  /* Two columns, filled down the first, then the second. */
  const u32 rows = shown ? (shown + 1) / 2 : 1;
  /* A row of its own for the kinds not shown when the footer says the box is full. */
  const u32 apart = more && left;
  const u32 h = 18 + (rows + apart + 2) * ROW; /* title, the rows, the footer */
  const u32 y = CARD_Y;
  const rf_rect box = {CARD_X, y, CARD_W, h, GLYPH, GLYPH, 0, 0, CARD_X + 8, y + 9, ROW, {0}};
  const u8 hud_layer = hud[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  if (rf_ratio_middle) rf_ratio_middle();
  hud[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
  rf_draw_window(hud, &box, card_title, 0xff);
  if (!sent) {
    rf_call8(rf_print, (u32)printer, CARD_X + 8, y + 9 + ROW, (u32)text_format, (u32)none_text, 0, 0,
             0);
  }
  for (u32 k = 0; k < shown; k++) {
    const u32 column = k / rows, row = 1 + k % rows;
    const u32 x = CARD_X + 8 + column * COLUMN_W, ry = y + 9 + row * ROW;
    rf_call8(rf_item_icon, (u32)hud, items[k], x, ry - 1, ICON, ICON, 0, 0xff);
    const char *name = ((const char *(*)(u8 *, u32))rf_item_name)(save, items[k]);
    if (name) {
      rf_call8(rf_print, (u32)printer, x + NAME_X, ry, (u32)text_format,
               (u32)cut(names[k], sizeof names[k], name, NAME_COLUMNS), 0, 0, 0);
    }
    char *p = rf_copy(counts[k], "~C05\xc3\x97");
    p = rf_number(p, amounts[k]);
    *rf_copy(p, "~C00") = 0;
    const u32 digits = amounts[k] >= 1000 ? 4 : amounts[k] >= 100 ? 3 : amounts[k] >= 10 ? 2 : 1;
    rf_call8(rf_print, (u32)printer, x + COLUMN_W - 16 - (digits + 2) * ADVANCE, ry,
             (u32)text_format, (u32)counts[k], 0, 0, 0);
  }
  if (more) {
    char *p = rf_number(rf_copy(more_line, "...and "), more);
    *rf_copy(p, more == 1 ? " more kind" : " more kinds") = 0;
  }
  if (apart) {
    rf_call8(rf_print, (u32)printer, CARD_X + 8, y + 9 + (rows + 1) * ROW, (u32)text_format,
             (u32)more_line, 0, 0, 0);
  }
  /* The footer: the close hint, and on its right what didn't fit, in the box or on the card. */
  const u32 fy = y + 9 + (rows + apart + 1) * ROW;
  rf_call8(rf_print, (u32)printer, CARD_X + 8, fy, (u32)text_format, (u32)close_text, 0, 0, 0);
  if (left) {
    char *p = rf_number(rf_copy(full_line, "~C02Item Box full, "), left);
    *rf_copy(p, " left~C00") = 0;
  }
  if (left || more) {
    rf_call8(rf_print, (u32)printer, CARD_X + 8 + COLUMN_W, fy, (u32)text_format,
             (u32)(left ? full_line : more_line), 0, 0, 0);
  }
  if (rf_ratio_middle_done) rf_ratio_middle_done();
  hud[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
}

static u32 boxed(u32 item) { return ((u32(*)(u32, u32))rf_box_count)(0, item) & 0xffff; }
static void box_take(u32 item, u32 amount, u32 slot) {
  ((u32(*)(u32, u32, u32, u32))rf_box_take)(0, item, amount, slot);
}

/*
 * What each plot remembered at each level below the most before the field
 * screen's fertilisers raised it, a bit each in `undo`: backing out of the
 * screen and discarding gives them back, and the level with them, which
 * takes this back too (undo_discarded).
 */
static u32 undo;
#define UNDO(k, level) (1u << ((k) * FERTILISED + (level)))
static struct {
  u16 seed;
  u8 level, fert, held;
} undo_plots[PLOTS][FERTILISED];

static u32 level_of(u32 k) {
  return *(const u16 *)(save + (u32)rf_farm + FIELD + k * PLOT_BYTES + PLOT_FERTILISER);
}

static u32 seed_of(u32 k) { return *(const u16 *)(save + (u32)rf_farm + FIELD + k * PLOT_BYTES); }

static void undo_discarded(struct rf_save_data *data) {
  for (u32 k = 0; undo && k < PLOTS; k++) {
    const u32 level = level_of(k);
    if (level >= FERTILISED || !(undo & UNDO(k, level))) continue;
    for (u32 j = level; j < FERTILISED; j++) undo &= ~UNDO(k, j);
    if (seed_of(k) != undo_plots[k][level].seed) continue; /* another planting */
    data->farm_fert[k] = undo_plots[k][level].fert;
    data->farm_levels[k] = undo_plots[k][level].level;
    data->farm_held = (data->farm_held & ~(1u << k)) | (u32)undo_plots[k][level].held << k;
  }
}

static u32 plot_empty(const u8 *plot) {
  const u16 *list = (const u16 *)(plot + PLOT_ITEMS);
  const u8 *amount = plot + PLOT_AMOUNTS;
  for (u32 j = 0; j < PLOT_SLOTS; j++) {
    if (list[j] && amount[j]) return 0;
  }
  return 1;
}

/*
 * The seed and fertiliser each plot remembered while it was last empty. A
 * plot sown at the field and discarded is empty again before anything grew,
 * which nothing else does to one, and remembers these again.
 */
static u32 was_empty, sown, grown; /* a bit a plot: empty last frame; sown since, and not grown yet; grown last frame */
static struct {
  u16 seed;
  u8 level, fert;
} unsown[PLOTS];

static void unsow_discarded(struct rf_save_data *data) {
  for (u32 k = 0; k < PLOTS; k++) {
    const u32 bit = 1u << k;
    if (seed_of(k)) {
      if (was_empty & bit) sown |= bit;
      if (plot_empty(save + (u32)rf_farm + FIELD + k * PLOT_BYTES)) {
        grown &= ~bit;
      } else {
        /* Grown since: a quest later, there's nothing left to discard. */
        if (!(grown & bit)) undo &= ~(((1u << FERTILISED) - 1) << (k * FERTILISED));
        sown &= ~bit;
        grown |= bit;
      }
      was_empty &= ~bit;
      continue;
    }
    if (sown & bit) {
      data->farm_seeds[k] = unsown[k].seed;
      data->farm_levels[k] = unsown[k].level;
      data->farm_fert[k] = unsown[k].fert;
    }
    sown &= ~bit;
    grown &= ~bit;
    was_empty |= bit;
    unsown[k].seed = data->farm_seeds[k];
    unsown[k].level = data->farm_levels[k];
    unsown[k].fert = data->farm_fert[k];
  }
}

static void record_seeds(void) {
  u8 *farm = save + (u32)rf_farm;
  struct rf_save_data *data = rf_save_data();
  const u32 last = at_most(farm[FIELD_LEVEL], PLOTS);
  unsow_discarded(data);
  undo_discarded(data);
  for (u32 k = 0; k <= last; k++) {
    const u8 *plot = farm + FIELD + k * PLOT_BYTES;
    const u16 seed = *(const u16 *)plot;
    if (!seed) {
      data->farm_held &= ~(1u << k); /* the next planting's level is its own */
      continue;
    }
    data->farm_seeds[k] = seed;
    if (!(data->farm_held & 1u << k)) data->farm_levels[k] = *(const u16 *)(plot + PLOT_FERTILISER);
  }
}

static u32 spend(u32 item) {
  if (!boxed(item)) return 0;
  box_take(item, 1, ANY_SLOT);
  return 1;
}

/* A shed (farm-upgrades.c) is built, or the disc has none and Harvest all replants without. */
static u32 shed(u32 bit) {
  return !(u32)rf_farm_sheds || (save[(u32)rf_farm + FACILITIES] & bit);
}

static void raise(u8 *plot, u32 by) {
  u16 *level = (u16 *)(plot + PLOT_FERTILISER);
  *level = *level + by < FERTILISED ? *level + by : FERTILISED;
}

/*
 * The field screen's use of the fertiliser in its row: noted on each plot it
 * raised (Wyvern Droppings go on every one that isn't full).
 */
static void screen_fertilises(struct rf_menu *m) {
  const u8 *screen = (const u8 *)m->args[0];
  const u32 row = screen[SCREEN_ROW];
  const u32 item = *(const u16 *)(screen + SCREEN_ITEMS + row * SCREEN_ITEM_BYTES);
  u32 before[PLOTS];
  for (u32 k = 0; k < PLOTS; k++) before[k] = level_of(k);
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  m->handled = 1;
  if (item != DUNG && item != DROPPINGS && item != WORM) return;
  struct rf_save_data *data = rf_save_data();
  for (u32 k = 0; k < PLOTS; k++) {
    if (level_of(k) <= before[k]) continue;
    undo |= UNDO(k, before[k]);
    undo_plots[k][before[k]].seed = seed_of(k);
    undo_plots[k][before[k]].fert = data->farm_fert[k];
    undo_plots[k][before[k]].level = data->farm_levels[k];
    undo_plots[k][before[k]].held = data->farm_held >> k & 1;
    data->farm_fert[k] = item;
    data->farm_held &= ~(1u << k);
  }
}

/*
 * Fertilises the plots just planted (a bit each in `planted`) as they last
 * were, from the box. One Wyvern Droppings does every plot, so it goes first;
 * what it adds elsewhere isn't remembered there.
 */
static void fertilise(u32 planted) {
  struct rf_save_data *data = rf_save_data();
  /* Without the Fertilizer Shed nothing is spent, and each plot keeps what it last had. */
  const u32 may = shed(RF_FERTILISER_SHED);
  u8 *field = save + (u32)rf_farm + FIELD;
  /* Put on the plot while it was empty: that's its level now. */
  for (u32 k = 0; k < PLOTS; k++) {
    if (planted & 1u << k && level_of(k)) data->farm_levels[k] = level_of(k);
  }
  for (u32 k = 0; k < PLOTS; k++) {
    if (!(planted & 1u << k) || data->farm_fert[k] != DROPPINGS) continue;
    if (level_of(k) >= data->farm_levels[k]) continue;
    if (!may || !spend(DROPPINGS)) break;
    for (u32 j = 0; j < PLOTS; j++) {
      u8 *plot = field + j * PLOT_BYTES;
      if (!*(u16 *)plot) continue;
      raise(plot, 2);
      if (level_of(j) != data->farm_levels[j]) data->farm_held |= 1u << j;
    }
    break;
  }
  for (u32 k = 0; k < PLOTS; k++) {
    if (!(planted & 1u << k)) continue;
    u8 *plot = field + k * PLOT_BYTES;
    const u32 item = data->farm_fert[k], want = data->farm_levels[k];
    if (may && item == DUNG && level_of(k) < want && spend(DUNG)) raise(plot, 2);
    while (may && item == WORM && level_of(k) < want && spend(WORM)) raise(plot, 1);
    /* Short of what it had, or more from another plot's Droppings: keep what it had. */
    if (level_of(k) != want) data->farm_held |= 1u << k;
    else data->farm_held &= ~(1u << k);
  }
}

static void replant(void) {
  if (!(u32)rf_box_count || !(u32)rf_box_take || !shed(RF_SEED_SHED)) return;
  u8 *farm = save + (u32)rf_farm;
  const struct rf_save_data *data = rf_save_data();
  const u32 last = at_most(farm[FIELD_LEVEL], PLOTS);
  u32 planted = 0;
  for (u32 k = 0; k <= last; k++) {
    u8 *plot = farm + FIELD + k * PLOT_BYTES;
    if (*(u16 *)plot || !plot_empty(plot)) continue;
    const u32 seed = data->farm_seeds[k];
    if (!seed || !boxed(seed)) continue;
    box_take(seed, 1, ANY_SLOT);
    *(u16 *)plot = (u16)seed;
    planted |= 1u << k;
  }
  fertilise(planted);
}

/* The Fishing Pier's Casting Machine, as the game rolls a Net's catch: one cast draws once or
 * twice from the machine's 19 rows (item, chance in percent, amount), measured in game on EU/FUC.
 * The game's cast draws 8, 6, 4 or 1 times by its timing, then once more half the time: this is
 * its worst. */
#define NET 76
#define MACHINE_ITEM 0xc /* where the machine keeps the Net count's record: u16 item, pouch, box */
#define CASTER_ROWS 19
static const struct {
  u16 item;
  u8 chance, amount;
} caster[CASTER_ROWS] = {
    {229, 3, 3}, {229, 5, 1}, {230, 2, 3}, {230, 3, 1}, {231, 4, 1}, {232, 7, 2}, {232, 4, 1},
    {233, 7, 2}, {233, 4, 1}, {234, 10, 1}, {235, 10, 1}, {236, 10, 1}, {240, 9, 1}, {243, 4, 1},
    {244, 5, 1}, {239, 2, 1}, {245, 5, 1}, {470, 4, 1}, {476, 2, 1},
};

static u32 random_state;

static u32 random_next(void) {
  random_state ^= random_state << 13;
  random_state ^= random_state >> 17;
  random_state ^= random_state << 5;
  return random_state;
}

/* The catch of one draw: its row. */
static u32 draw(void) {
  u32 roll = random_next() % 100;
  for (u32 k = 0; k < CASTER_ROWS; k++) {
    if (roll < caster[k].chance) return k;
    roll -= caster[k].chance;
  }
  return 0;
}

static u8 machine[MACHINE_ITEM + 6] __attribute__((aligned(4)));
static const u16 nets[1] = {NET};

/* The Casting Machine can cast: it's built, unused since the last quest, and a Net is in the
 * pouch or the box (counted into the machine's record, for its take). */
static u32 can_cast(void) {
  /* The box's take puts a catch back that didn't all fit. */
  if (!(u32)rf_held_count || !(u32)rf_held_take || !(u32)rf_flag_test || !(u32)rf_flag_set ||
      !(u32)rf_box_take) {
    return 0;
  }
  if (!(save[(u32)rf_farm + FACILITIES] & CASTING_MACHINE)) return 0;
  if (((u32(*)(u8 *, u32))rf_flag_test)(save, (u32)rf_cast_flag) & 0xff) return 0;
  return ((u32(*)(u8 *, const u16 *, u32, u8 *))rf_held_count)(*rf_can_store_object, nets, 1,
                                                              machine + MACHINE_ITEM);
}

/* One cast, as the machine's own: 1 or 2 draws, all kept or none (a box that can't take the
 * catch is put back as it was, and the Net stays). The Net comes from the pouch first, then the
 * box, and the machine is then under maintenance until the next quest. */
static void cast(void) {
  if (!can_cast()) return;
  const u32 draws = 1 + (random_next() & 1);
  u32 rows[2];
  for (u32 d = 0; d < draws; d++) {
    rows[d] = draw();
    const u32 item = caster[rows[d]].item;
    const u32 amount = caster[rows[d]].amount;
    const u32 over = ((can_store_fn)rf_can_store)(*rf_can_store_object, item)
                         ? ((add_fn)rf_add_to_box)(save, item, amount, 0xffff) & 0xffff
                         : amount;
    if (over) {
      /* The catch so far goes back, and the card counts it as left. */
      if (over < amount) box_take(item, amount - over, ANY_SLOT);
      left += amount;
      while (d--) {
        box_take(caster[rows[d]].item, caster[rows[d]].amount, ANY_SLOT);
        left += caster[rows[d]].amount;
      }
      return;
    }
  }
  ((void (*)(u8 *))rf_held_take)(machine);
  ((void (*)(u8 *, u32))rf_flag_set)(save, (u32)rf_cast_flag);
  for (u32 d = 0; d < draws; d++) {
    ((seen_fn)rf_item_seen)(save, caster[rows[d]].item);
    count(caster[rows[d]].item, caster[rows[d]].amount);
  }
}

/* The Fishing Pier's fish, by its level: each fish's item and chance in percent (the farm stage's
 * first three fish tables, the same on every disc). */
#define PIER_LEVELS 3
#define PIER_ROWS 8
static const struct {
  u16 item;
  u8 chance, pad;
} pier[PIER_LEVELS][PIER_ROWS] = {
    {{229, 28}, {230, 30}, {231, 12}, {232, 13}, {233, 12}, {240, 3}, {244, 2}},
    {{231, 16}, {232, 25}, {233, 25}, {234, 8}, {235, 8}, {236, 8}, {240, 5}, {244, 5}},
    {{234, 30}, {235, 30}, {236, 29}, {240, 8}, {244, 3}},
};

static u32 can_fish(void) { return save[(u32)rf_farm + PIER_BAIT]; }

/* The pier's two spots: a catch for each of the pier's own baits left, from the pier's table.
 * Stops when the box is full, keeping the rest of the bait. */
static void fish(void) {
  u8 *farm = save + (u32)rf_farm;
  const u32 level = at_most(farm[PIER_LEVEL], PIER_LEVELS);
  while (farm[PIER_BAIT]) {
    u32 roll = random_next() % 100, row = 0;
    while (row + 1 < PIER_ROWS && pier[level][row + 1].item && roll >= pier[level][row].chance) {
      roll -= pier[level][row++].chance;
    }
    if (send(pier[level][row].item, 1)) {
      left += farm[PIER_BAIT];
      return;
    }
    farm[PIER_BAIT]--;
  }
}

/* Before the farm's restock (farm-upgrades.c): with the Seed Shed, the plots emptied since
 * are replanted, by hand or not. Without the sheds on the disc, nothing. */
void rf_harvest_restock(void) {
  if (!save || !(u32)rf_farm_sheds) return;
  record_seeds();
  undo = 0; /* a replanted plot's level falls too */
  replant();
}

static void harvest(void) {
  record_seeds();
  undo = 0; /* a replanted plot's level falls too */
  kinds = sent = left = 0;
  each(take, take_plot);
  /* With the sheds on the disc the restock replants (above), just before it grows a row:
   * a row replanted here would stand seeded and empty, with no way to dig it up and sow
   * another crop until it had grown and been gathered. */
  if (!(u32)rf_farm_sheds) replant();
  random_state = (frames + 1) * 2654435761u ^ (u32)save;
  random_next();
  fish();
  cast();
  card_open = 1;
  if (sent) ((void (*)(u8 *, u32))rf_item_sound)(*rf_item_sound_object, items[0]);
}

static u32 at_farm(void) {
  u8 *hunter = ((u8 * (*)(u8 *, u32)) rf_harvest_hunter)(*rf_harvest_players, save[SAVE_HUNTER]);
  return hunter && *(u16 *)(hunter + UNIT_AREA) == AREA_FARM;
}

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled) return;
  if (m->site == (u32)rf_fertilise_site || m->site == (u32)rf_fertilise_picked_site) {
    screen_fertilises(m);
    return;
  }
  if (m->site != (u32)rf_harvest_site) return;
  /* The card goes when the prompt was away (the hunter walked off) for a few frames. */
  if (frames - last_frame > 3) card_open = 0;
  last_frame = frames;
  /* Only the farm's: on FUComplete the house box's prompt (put-all.c) is this call too. */
  if (!at_farm()) return;
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  m->handled = 1;
  const u32 holds = each(0, 0) || can_fish() || can_cast();
  if (!holds && !card_open) return;
  u8 *hud = *rf_log_object, *printer = *rf_printer;
  if (!hud || !printer) return;
  const u32 pressed = ((u32(*)(u8 *))rf_buttons)(save);
  if (card_open && (pressed & rf_swap_mask(RF_BUTTON_CROSS))) card_open = 0;
  if (holds) {
    /* The game's " :" after the button, from the same messages. */
    const u32 prefix = rf_call8(m->game, m->args[0], *(const u16 *)rf_prompt_prefix, 0, 0, 0, 0, 0, 0);
    rf_call8(rf_prompt_print, (u32)printer, TEXT_X, TEXT_Y, (u32)rf_prompt_format, prefix,
             (u32)prompt, 0, 0);
    const u32 columns = ((u32(*)(u8 *, const char *))rf_prompt_width)(printer, prompt);
    rf_call8(rf_prompt_banner, (u32)hud, 0, BANNER_Y, BANNER_WIDTH(columns), LINE, BANNER_COLOUR,
             0, 0);
    rf_call8(rf_prompt_icon, (u32)hud, BANNER_X, BANNER_Y, TRIANGLE_SPRITE,
             (u32)(s32)(s8)hud[HUD_BLINK], 0x14, 0, 0);
    if (pressed & RF_BUTTON_TRIANGLE) harvest();
  }
  if (card_open) draw_card(hud, printer);
}

static void pad(u8 *arg) {
  (void)arg;
  frames++;
  record_seeds();
}

void rf_harvest_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  undo = was_empty = sown = grown = 0;
  rf_on(RF_HOOK_MENU, menu);
  rf_on(RF_HOOK_PAD, pad);
}
