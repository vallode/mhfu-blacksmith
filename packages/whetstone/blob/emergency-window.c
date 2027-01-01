/*
 * The emergency quest's offer (included by emergency.c): the choice in a menu
 * window over the quest's card, and the first hunt's rewards beside them as
 * the reward screen lays them out, most of them a "?". The game is stopped
 * under it by its own pause, which hides the HUD. Up and down choose,
 * left and right go along the rewards. "End Quest" is where the cursor starts,
 * and confirm waits CONFIRM_AFTER frames, so a press meant for the hunt
 * decides nothing.
 */
extern const u8 rf_item_name[];   /* name(save, item) */
extern const u8 rf_hud_sprite[];  /* sprite(hud, x, y, w, h, index) */
extern const u8 rf_hud_sprites[]; /* the table it indexes: what a record of ours is counted from */

#define GLYPH 14
#define COLUMN 7
#define TOP_PRINT 5 /* the printer's layer over the HUD's last */
#define SHADE 0x80
#define CONFIRM_AFTER 20
/* The HUD isn't drawn as an area loads: that's waited out, but not for ever. */
#define HUD_BACK 2
#define NO_HUD 240

#define INK_WHITE "~C00"
#define INK_BLACK "~C01"
#define INK_RED "~C02"
#define INK_YELLOW "~C05"
#define INK_PEACH "~C06"
#define INK_GOLD "~C18"

/* The menu's window and the card under it. */
#define LEFT 8
#define LEFT_W 222
#define MENU_Y 8
#define MENU_H 46
#define MENU_ROW 18
#define CARD_Y 56
#define CARD_H 212
#define MOTIFS 7
#define MOTIF_SIZE 20
#define MOTIF_STEP 25
#define MOTIF_INK 0x38322e
#define MOTIF_ALPHA 0xad
#define FACT_X 58
#define VALUE_X 128
#define FACT_ROW 15
#define PRIZES 5

/* The rewards. */
#define RIGHT 238
#define RIGHT_W 234
#define GRID_X (RIGHT + 7)
#define GRID_Y 41
#define COLS 8
#define ROWS 4
#define STEP_X 28
#define STEP_Y 24
#define CELL 22
#define TINT 0x68
#define TEXT_RIGHT (RIGHT + 224)

/* Items whose icon is a "?": in grey (Paw Pass Ticket's shape), and in gold. */
#define ICON_UNKNOWN 155
#define ICON_RARE 1175

static u8 row;          /* the menu's: STAY or LEAVE */
static u8 cell;         /* the reward under the cursor */
static u8 top;          /* the grid's first row */
static u8 unseen;       /* quest frames since the HUD was last drawn, up to NO_HUD */
static u8 opened;       /* pad frames since it opened, up to CONFIRM_AFTER */
static u8 swallow;      /* the buttons are kept from the game */
static u16 buttons_held;
enum { STAY, LEAVE };

/* A triangle, as the game's hunting quests have round their cards, raked by claws. */
static const u32 motif_rows[MOTIF_SIZE] = {0x00000, 0xf39fe, 0x7b9fe, 0x3b8fc, 0x39cfc, 0x19c78, 0x09e70,
                                           0x0ce30, 0x04f30, 0x04780, 0x067c0, 0x033e0, 0x033c0, 0x039c0,
                                           0x01e80, 0x00f00, 0x00f00, 0x00600, 0x00600, 0x00000};

/* The quest maps' names, short enough for the card. */
static const char *map_name(u32 map) {
  switch (map) {
  case 1: return "Fortress";
  case 2: case 16: return "Forest/Hills";
  case 3: case 17: return "Desert";
  case 4: case 18: return "Swamp";
  case 5: case 19: return "Volcano";
  case 6: case 20: return "Jungle";
  case 7: return "Schrade";
  case 8: return "Battleground";
  case 9: case 10: return "Arena";
  case 11: case 21: case 23: return "Snowy Mts";
  case 12: return "Town";
  case 13: case 14: case 15: return "Tower";
  case 22: return "Moat Arena";
  case 26: return "Old Jungle";
  case 27: return "Old Desert";
  case 28: return "Old Swamp";
  case 29: return "Old Volcano";
  case 30: case 31: return "Great Forest";
  default: return "???";
  }
}

static int is_shown(u32 k) { return (shown[k / 32] >> (k % 32)) & 1; }

/* The game's pause(save) and unpause(save) (photo.c). Its own check before them refuses a cleared quest. */
extern const u8 rf_emergency_pause[];
extern const u8 rf_emergency_unpause[];

static void stop(void) {
  if (save[RF_SAVE_PAUSE]) return;
  ((void (*)(u8 *))rf_emergency_pause)(save);
  if (save[RF_SAVE_PAUSE] != RF_PAUSED) return;
  save[RF_SAVE_PAUSE] = RF_STOPPED;
  em.stopped = 1;
}
static void go_on(void) {
  if (!em.stopped) return;
  em.stopped = 0;
  if (save[RF_SAVE_PAUSE] != RF_STOPPED) return; /* the game went on by itself */
  save[RF_SAVE_PAUSE] = RF_PAUSED;
  ((void (*)(u8 *))rf_emergency_unpause)(save);
}

static void open_window(void) {
  row = LEAVE;
  cell = top = 0;
  for (u32 k = 0; k < em.kinds; k++) {
    if (!is_rare(held[k].item)) continue;
    cell = (u8)k;
    break;
  }
  if (cell / COLS >= ROWS) top = (u8)(cell / COLS - ROWS + 1);
  opened = 0;
  swallow = 1;
  buttons_held = 0xffff;
}

/* --- Drawing. --- */

typedef struct {
  s16 u, v, w, h;
  u16 texture, set;
} rf_sprite;

static u8 *hud;

static void fill(s32 x, s32 y, s32 w, s32 h, u32 rgb, u32 alpha) {
  rf_call9(rf_fill, (u32)hud, (u32)x, (u32)y, (u32)w, (u32)h, rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff,
           alpha);
}
static void frame(s32 x, s32 y, s32 w, s32 h, s32 t, u32 rgb) {
  fill(x, y, w, t, rgb, 0xff);
  fill(x, y + h - t, w, t, rgb, 0xff);
  fill(x, y + t, t, h - 2 * t, rgb, 0xff);
  fill(x + w - t, y + t, t, h - 2 * t, rgb, 0xff);
}
static void sprite(s32 x, s32 y, s32 w, s32 h, const rf_sprite *record) {
  const u32 index = (((u32)record - (u32)rf_hud_sprites) >> 2) * 0xaaaaaaabu;
  rf_call8(rf_hud_sprite, (u32)hud, (u32)x, (u32)y, (u32)w, (u32)h, index, 0, 0);
}
/* The game's window, style 0: a dark pane in the stitched frame. */
static void window(s32 x, s32 y, s32 w, s32 h) {
  rf_rect r;
  r.x = (u16)x, r.y = (u16)y, r.w = (u16)w, r.h = (u16)h;
  r.glyph_w = r.glyph_h = GLYPH;
  r.colour = 0, r.style = 0;
  r.text_x = r.text_y = 0;
  r.line_height = 16;
  rf_draw_window(hud, &r, 0, 0xff);
}

static void say(s32 x, s32 y, const char *colour, const char *s) {
  rf_call8(rf_print, (u32)*rf_printer, (u32)x, (u32)y, (u32)"%s%s~C00", (u32)colour, (u32)s, 0, 0);
}
/* On the card, with a shadow, as its paper is light. */
static void ink(s32 x, s32 y, const char *colour, const char *s) {
  say(x + 1, y + 1, INK_BLACK, s);
  say(x, y, colour, s);
}
static void ink_centred(s32 y, const char *colour, const char *s) {
  ink(LEFT + LEFT_W / 2 - (s32)(rf_columns(s) * COLUMN) / 2, y, colour, s);
}
static void say_right(s32 y, const char *colour, const char *s) {
  say(TEXT_RIGHT - (s32)(rf_columns(s) * COLUMN), y, colour, s);
}

static void item_icon(u32 item, s32 x, s32 y) {
  rf_call8(rf_item_icon, (u32)hud, item, (u32)x, (u32)y, CELL, CELL, 0, 0xff);
}

static void motifs(s32 y) {
  const s32 x = LEFT + (LEFT_W - ((MOTIFS - 1) * MOTIF_STEP + MOTIF_SIZE)) / 2;
  for (s32 j = 0; j < MOTIF_SIZE; j++) {
    for (s32 a = 0; a < MOTIF_SIZE;) {
      s32 b = a;
      while (b < MOTIF_SIZE && (motif_rows[j] >> b) & 1) b++;
      for (s32 k = 0; b > a && k < MOTIFS; k++) {
        fill(x + k * MOTIF_STEP + a, y + j, b - a, 1, MOTIF_INK, MOTIF_ALPHA);
      }
      a = b + 1;
    }
  }
}

static void draw_menu(void) {
  static const char *const names[] = {"Accept", "End Quest"};
  window(LEFT, MENU_Y, LEFT_W, MENU_H);
  fill(LEFT + 5, MENU_Y + 6 + row * MENU_ROW, LEFT_W - 12, 16, 0x6e6e6e, 0xc0);
  for (s32 k = 0; k < 2; k++) say(LEFT + 8, MENU_Y + 7 + k * MENU_ROW, INK_WHITE, names[k]);
}

static void fact(s32 k, const char *label, const char *value) {
  const s32 y = CARD_Y + 43 + k * FACT_ROW;
  ink(LEFT + FACT_X, y, INK_PEACH, label);
  /* A long name (a map's, translated) starts further left, to end inside the card. */
  const s32 x = LEFT + VALUE_X + (k ? 3 * COLUMN : 0);
  const s32 last = LEFT + LEFT_W - 12 - (s32)rf_columns(value) * COLUMN;
  ink(x < last ? x : last, y, INK_WHITE, value);
}

/* What the quest-giver says of each kind: a card's line is 28 columns. */
struct words {
  const char *title; /* before the monster's name */
  const char *says[3];
};
static const struct words words[KINDS] = {
    [MATE] = {"Wrath of ", {"Hold on! Its mate is here,", "and no one else is close.", "Will you stay and hunt it?"}},
    [INTRUDER] = {"Intruder: ", {"Hold on! Something is here", "that has never come so far.", "Will you stay and hunt it?"}},
    [ELITE] = {"Elite ", {"Hold on! A far stronger one", "has been seen close by.", "Will you stay and hunt it?"}},
    [PACK] = {"Pack: ", {"Hold on! The noise has drawn", "a whole pack of them.", "Will you stay and hunt all?"}},
    [ELDER] = {"Elder: ", {"An elder dragon is passing!", "Drive it off, and we are", "all safe. Will you stay?"}},
};

static void draw_card(void) {
  /* The HUD's own sheet (0x8001) has the parchment, and 0x8002 the monsters' portraits. */
  static const rf_sprite parchment __attribute__((aligned(4))) = {89, 97, 130, 126, 0x8001, 0};
  static rf_sprite portrait __attribute__((aligned(4))) = {0, 0, 36, 36, 0x8002, 11};
  char text[48];
  sprite(LEFT, CARD_Y, LEFT_W, CARD_H, &parchment);
  motifs(CARD_Y + 5);
  motifs(CARD_Y + CARD_H - 27);
  ink_centred(CARD_Y + 9, INK_RED, "Emergency Quest");
  const u8 *entry = rf_emergency_monsters + em.em * 8;
  const struct words *w = &words[next.kind];
  *rf_copy(rf_copy(text, w->title), (const char *)rf_emergency_monsters + *(const u32 *)entry) = 0;
  ink_centred(CARD_Y + 26, INK_WHITE, text);
  if (entry[6]) {
    portrait.u = entry[4];
    portrait.v = entry[5];
    sprite(LEFT + 14, CARD_Y + 47, 36, 36, &portrait);
  }
  fact(0, "Location:", map_name(rf_quest_map(rf_emergency_stages)));
  *rf_copy(rf_number(text, em.minutes), "mins") = 0;
  fact(1, "Time Limit:", text);
  *rf_number(text, em.faints) = 0;
  fact(2, "Faints Left:", text);
  for (s32 k = 0; k < 3; k++) ink(LEFT + 12, CARD_Y + 90 + k * 13, INK_WHITE, w->says[k]);
  ink(LEFT + 12, CARD_Y + 133, INK_PEACH, "Win:");
  ink(LEFT + 12 + 5 * COLUMN, CARD_Y + 133, INK_WHITE, "Quest rewards x 2, and");
  for (s32 k = 0; k < PRIZES; k++) {
    const s32 x = LEFT + 14 + k * 27, y = CARD_Y + 151;
    fill(x, y, CELL, CELL, 0x0c0805, 0x80);
    frame(x, y, CELL, CELL, 1, 0x3b2c1e);
    item_icon(!k && em.part ? em.part : ICON_UNKNOWN, x, y);
  }
}

static void draw_rewards(void) {
  char text[64];
  const u32 c = em.kinds ? held_cat[cell] : RF_REWARD_QUEST;
  window(RIGHT, 6, 138, 24);
  window(RIGHT + 146, 6, 88, 24);
  window(RIGHT, 32, RIGHT_W, ROWS * STEP_Y + 50);
  if (rf_reward_rgb && rf_reward_label) {
    const u8 *rgb = rf_reward_rgb(c);
    fill(RIGHT + 7, 14, 8, 8, (u32)rgb[0] << 16 | (u32)rgb[1] << 8 | rgb[2], 0xff);
    say(RIGHT + 19, 11, INK_WHITE, rf_reward_label(c));
  } else {
    say(RIGHT + 19, 11, INK_WHITE, "Quest Reward");
  }
  *rf_copy(rf_number(text, em.zenny), "z") = 0;
  say(RIGHT + 226 - (s32)(rf_columns(text) * COLUMN), 11, INK_WHITE, text);

  for (u32 n = 0; n < ROWS * COLS; n++) {
    const u32 k = top * COLS + n;
    const s32 x = GRID_X + (s32)(n % COLS) * STEP_X, y = GRID_Y + (s32)(n / COLS) * STEP_Y;
    fill(x, y, CELL, CELL, 0x000000, 0xff);
    if (k >= em.kinds) continue;
    if (rf_reward_rgb) {
      const u8 *rgb = rf_reward_rgb(held_cat[k]);
      fill(x, y, CELL, CELL, (u32)rgb[0] << 16 | (u32)rgb[1] << 8 | rgb[2], TINT);
    }
    item_icon(is_shown(k) ? held[k].item : is_rare(held[k].item) ? ICON_RARE : ICON_UNKNOWN, x, y);
    if (k == cell) frame(x - 2, y - 2, CELL + 4, CELL + 4, 2, 0xffffff);
  }

  if (em.kinds) {
    const rf_reward *r = &held[cell];
    const s32 y = GRID_Y + ROWS * STEP_Y;
    if (is_shown(cell)) {
      const char *name = (const char *)rf_call8(rf_item_name, (u32)save, r->item, 0, 0, 0, 0, 0, 0);
      char *p = text;
      for (u32 k = 0; name && name[k];) {
        u32 n = rf_utf8_step(name + k); /* whole characters */
        if (k + n > 40) break;
        while (n--) *p++ = name[k++];
      }
      while (p > text && p[-1] == ' ') p--; /* some of the game's names end in one */
      *rf_number(rf_copy(p, " x "), (u32)r->amount) = 0;
      say_right(y + 1, INK_WHITE, text);
      const u32 price = *(const u32 *)(rf_endless_prices + r->item * 24) * (u32)r->amount;
      *rf_copy(rf_number(rf_copy(text, "Sale Price: "), price), "z") = 0;
      say_right(y + 17, INK_YELLOW, text);
    } else {
      say_right(y + 1, INK_WHITE, "???");
      if (is_rare(r->item)) say_right(y + 17, INK_GOLD, "Rare");
    }
  }
}

/* The HUD's hook: it isn't called while an area loads. */
static void seen(u8 *q) {
  (void)q;
  unseen = 0;
}

static void draw(u8 *q) {
  u8 *printer = *rf_printer;
  if (!rf_game_task_loaded() || !rf_in_ram_words(printer)) return;
  hud = q;
  if (rf_ratio_middle) rf_ratio_middle();
  const u8 layer = q[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  const u8 glyph_w = printer[PRINTER_GLYPH_W], glyph_h = printer[PRINTER_GLYPH_H];
  q[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_PRINT;
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = GLYPH;
  fill(0, 0, 480, 272, 0x000000, SHADE);
  draw_menu();
  draw_card();
  draw_rewards();
  q[HUD_LAYER] = layer;
  printer[PRINTER_LAYER] = text_layer;
  printer[PRINTER_GLYPH_W] = glyph_w;
  printer[PRINTER_GLYPH_H] = glyph_h;
  if (rf_ratio_middle_done) rf_ratio_middle_done();
}

/* --- The buttons. --- */

static u32 stick(const u8 *ctrl) {
  const u8 x = ctrl[CTRL_STICK_X], y = ctrl[CTRL_STICK_Y];
  return (y < 0x30 ? RF_BUTTON_UP : y > 0xd0 ? RF_BUTTON_DOWN : 0) |
         (x < 0x30 ? RF_BUTTON_LEFT : x > 0xd0 ? RF_BUTTON_RIGHT : 0);
}

static void press(u32 pressed) {
  if (pressed & (RF_BUTTON_UP | RF_BUTTON_DOWN)) {
    row = !row;
    rf_play_sound(SOUND_MOVE);
  }
  if ((pressed & (RF_BUTTON_LEFT | RF_BUTTON_RIGHT)) && em.kinds) {
    if (pressed & RF_BUTTON_LEFT) cell = cell ? cell - 1 : em.kinds - 1;
    else cell = cell + 1 < em.kinds ? cell + 1 : 0;
    const u32 at = cell / COLS;
    if (at < top) top = (u8)at;
    if (at >= top + ROWS) top = (u8)(at - ROWS + 1);
    rf_play_sound(SOUND_MOVE);
  }
  if (opened < CONFIRM_AFTER) return;
  if ((pressed & rf_back_button()) && row != LEAVE) {
    row = LEAVE;
    rf_play_sound(SOUND_BACK);
  } else if (pressed & rf_confirm_button()) {
    choice = row == STAY ? GO : HOME;
    rf_play_sound(row == STAY ? SOUND_CHOOSE : SOUND_BACK);
  }
}

static void pad(u8 *ctrl) {
  const u16 buttons = (u16)(*(u32 *)(ctrl + CTRL_BUTTONS) | stick(ctrl));
  if (swallow) {
    if (em.phase == OFFER && choice == ASKING) {
      press(buttons & ~buttons_held);
      if (opened < CONFIRM_AFTER) opened++;
    } else if (!buttons) {
      swallow = 0; /* held until every button is up, so the answer doesn't reach the hunter */
    }
    lock_pad(rf_in_ram_words(*rf_pad) ? *rf_pad : 0, swallow);
  }
  buttons_held = buttons;
}
