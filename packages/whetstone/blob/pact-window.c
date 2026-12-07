/*
 * The window (included by pact.c): the three cards, their header and foot
 * strips, the notices and the gathering pacts' strip.
 */
static const char percent_s[] = "%s";

/*
 * The window: three cards, each a game window of its own, between a header
 * strip (the title, what the quest pays) and a foot strip (seal, or hunt
 * without a pact, and the controls). A card shows its reward's icon large
 * in a slot (the game's coin for zenny, its "?" for more rewards), the
 * reward's name, a rule, and the penalty in soft red. A taken card warms to
 * red with a tick in its corner; the cursor lifts its card in a pulsing
 * yellow frame. A jackpot's card has a gold edge with a gleam crossing it.
 * Sealing: the cards not taken fall away, the taken ones rise and a gleam
 * crosses each in turn, then the windows fade.
 */
#define SCREEN_W 480
#define SCREEN_H 272
#define GLYPH 14
#define COLUMN 7 /* pixels a column at GLYPH */
#define ROW 16
#define LINE 14 /* between a card's two lines */
#define PX 12   /* the pact's left edge */
#define PW 456
#define HEAD_Y 38 /* under the hunter's gauges */
#define HEAD_H 24
#define CARD_Y (HEAD_Y + HEAD_H + 6)
#define CARD_W 148
#define CARD_H 128
#define CARD_GAP 6
#define CARD_COLUMNS ((CARD_W - 10) / COLUMN)
#define SLOT 40 /* the icon's slot */
#define ICON 32 /* the item's icon, drawn twice the pouch's size */
#define NAME_Y 56 /* the reward's name: two lines' room */
#define RULE_Y 88
#define PENALTY_Y 95 /* the penalty: two lines' room */
#define LIFT 3       /* the card under the cursor */
#define FOOT_Y (CARD_Y + CARD_H + 6)
#define FOOT_H 28
#define TEXT_PAD 5 /* a strip's text, centred in it */

/* The HUD's colours (src/hints/style.ts). */
#define C_WHITE "~C00"
#define C_SOFT_RED "~C02"
#define C_YELLOW "~C05"
#define C_PEACH "~C06"
#define C_GREY "~C10"
#define C_BRIGHT "~C18"
#define I_DPAD "~B09"
#define I_SQUARE "~B03"
#define I_R "~B05"
#define SHADE 0x70
#define WARM 0x4a1a10 /* a taken card */
#define BRONZE 0xc27c32
#define SLOT_EDGE 0x8a6a40
#define BOX_EDGE 0x8a7a5a
#define TICK_RED 0xb8281c
#define TICK_EDGE 0xf0a090
#define CURSOR 0xf0d040
#define GOLD_EDGE 0xf0c040
#define GOLD_OUTER 0x8a6010
#define GLEAM 0xffe9a0
#define SHINE 0xfff4c0

/* The menus' sounds (as the item sets and the perks use them). */
#define SOUND_MOVE 9
#define SOUND_CHOOSE 0x13
#define SOUND_BACK 0x14
#define SOUND_SEAL 25

/*
 * Sealing, in frames: a gleam crosses a taken card every STAGGER, each taking
 * SWEEP; the rest fall away over DROP. HOLD after the last, then FADE.
 */
#define STAGGER 8
#define SWEEP 16
#define DROP 10
#define RISE 6
#define HOLD 12
#define FADE 8

static void sound(u32 id) {
  u8 *o = *rf_sound_object;
  if (valid(o)) rf_call9(rf_sound, (u32)o, 0, id, 0, 0, 0, 0, 0, 0);
}

static const char *confirm_icon(void) {
  return (u32)rf_reward_confirm == RF_BUTTON_CROSS ? "~B01" : "~B00";
}

/* Text's width in columns: codes take none, a button icon and a symbol (UTF-8) two. */
static u32 columns_of(const char *s, u32 n) {
  u32 w = 0;
  for (u32 k = 0; k < n; k++) {
    const u8 c = (u8)s[k];
    if (c == '~' && k + 3 < n) {
      w += s[k + 1] == 'B' ? 2 : 0;
      k += 3;
    } else if (c >= 0x80) {
      w += (c & 0xc0) == 0xc0 ? 2 : 0;
    } else {
      w++;
    }
  }
  return w;
}
static u32 columns(void) { return columns_of(line, at); }

static void text(s32 x, s32 y) {
  put(C_WHITE); /* the coloured run's end */
  rf_call8(rf_print, (u32)*rf_printer, (u32)x, (u32)y, (u32)percent_s, (u32)line, 0, 0, 0);
  at = 0;
  line[0] = 0;
}
static void text_right(s32 right, s32 y) { text(right - (s32)(columns() * COLUMN), y); }
static void text_centre(s32 cx, s32 y) { text(cx - (s32)(columns() * COLUMN) / 2, y); }

/*
 * Where a card's text breaks into two lines: after a comma or colon, else
 * before a value (+60%, x5, 30), else as late as fits. `n` if it fits on one.
 */
static u32 split(const char *s, u32 n, u32 most) {
  if (columns_of(s, n) <= most) return n;
  u32 best = n, best_score = 3, late = n;
  for (u32 k = 1; k + 1 < n; k++) {
    if (s[k] != ' ' || columns_of(s, k) > most) continue;
    late = k;
    if (columns_of(s + k + 1, n - k - 1) > most) continue;
    const char a = s[k - 1], b = s[k + 1];
    const u32 score = a == ',' || a == ':' ? 0 : b == '+' || b == 'x' || (b >= '0' && b <= '9') ? 1 : 2;
    if (score <= best_score) {
      best_score = score;
      best = k;
    }
  }
  return best < n ? best : late; /* no break fits both: the first line as full as it goes */
}

/* The text built in `line`, centred on cx in two lines' room from `top`, in `colour`. */
static char src[sizeof line];
static void block(s32 cx, s32 top, const char *colour) {
  const u32 n = at;
  for (u32 k = 0; k <= n; k++) src[k] = line[k];
  const u32 cut = split(src, n, CARD_COLUMNS);
  at = 0;
  for (u32 part = 0, from = 0; from < n; part++) {
    const u32 to = part ? n : cut;
    put(colour);
    while (from < to && at < sizeof line - 1) line[at++] = src[from++];
    line[at] = 0;
    text_centre(cx, top + (cut < n ? (s32)part * LINE : LINE / 2));
    from = to + 1;
  }
}

/* Fills this frame: the HUD takes about 3,600 (docs/guild-perks.md), its own included. */
#define FILL_BUDGET 2500
static u32 fills;
static void fill(u8 *hud, s32 x, s32 y, s32 w, s32 h, u32 rgb, u32 alpha) {
  if (w <= 0 || h <= 0 || ++fills > FILL_BUDGET) return;
  rf_call9(rf_fill, (u32)hud, (u32)x, (u32)y, (u32)w, (u32)h, rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff,
           alpha);
}
/* A frame `t` pixels thick inside the box. */
static void frame(u8 *hud, s32 x, s32 y, s32 w, s32 h, s32 t, u32 rgb, u32 alpha) {
  fill(hud, x, y, w, t, rgb, alpha);
  fill(hud, x, y + h - t, w, t, rgb, alpha);
  fill(hud, x, y + t, t, h - 2 * t, rgb, alpha);
  fill(hud, x + w - t, y + t, t, h - 2 * t, rgb, alpha);
}
/*
 * An offer's reward as a picture: the item's or piece's own icon; zenny the
 * game's coin icon (Tigrex Coin's, in its gold), more quest rewards its "?"
 * (Khezu Whelp Ice Cream's, in white). The item IDs are the same on every disc.
 */
#define COIN_ITEM 890
#define UNKNOWN_ITEM 883
static void reward_icon(u8 *q, const rf_offer *o, s32 x, s32 y, s32 s) {
  u32 item = o->reward == R_DRAWS ? UNKNOWN_ITEM : COIN_ITEM;
  if (gives_entry(o)) {
    const rf_entry e_at = entry(o->value), *e = &e_at;
    if (e->type != ITEM) {
      rf_call9(rf_equipment_icon, (u32)q, e->type, e->id, (u32)x, (u32)y, (u32)s, (u32)s, 0xff, 0);
      return;
    }
    item = e->id;
  }
  rf_call8(rf_item_icon, (u32)q, item, (u32)x, (u32)y, (u32)s, (u32)s, 0, 0xff);
}

/* The rect window() reads, as the card fills it in. */
typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h; /* the printer's glyph size: 14 x 14 */
  u8 colour;           /* the printer's colour */
  u8 style;            /* the frame: 0 is the item card's */
  s16 text_x, text_y;  /* where window() prints its text (none here) */
  u8 line_height, pad[3];
} rf_rect;

/* The game's window, style 0: a dark pane in the stitched frame. */
static void window(u8 *q, s32 x, s32 y, s32 w, s32 h, u32 alpha) {
  rf_rect r;
  r.x = (u16)x, r.y = (u16)y, r.w = (u16)w, r.h = (u16)h;
  r.glyph_w = r.glyph_h = GLYPH;
  r.colour = 0, r.style = 0;
  r.text_x = r.text_y = 0;
  r.line_height = ROW;
  ((void (*)(u8 *, rf_rect *, const char *, u32))rf_window)(q, &r, 0, alpha);
}

/* The game's input lock, as shops and dialogues use it; left alone if the game holds it. */
static void lock(int on) {
  u8 *p = *rf_pad;
  if (!valid(p)) return;
  if (on && !locked && !p[PAD_LOCK]) {
    p[PAD_LOCK] = 1;
    locked = 1;
  } else if (!on && locked) {
    p[PAD_LOCK] = 0;
    locked = 0;
  }
}

/* The pacts taken before offer[k]: its place in the sealing. */
static u32 taken_before(u32 k) {
  u32 n = 0;
  for (u32 j = 0; j < k; j++) n += (taken >> j) & 1;
  return n;
}
static u32 close_frames(void) { return (taken_before(OFFERS) - 1) * STAGGER + SWEEP + HOLD + FADE; }

/* The cursor: a yellow frame round the box, pulsing. */
static void cursor_frame(u8 *q, s32 x, s32 y, s32 w, s32 h) {
  const u32 p = now & 15, tri = p < 8 ? p : 15 - p;
  frame(q, x - 2, y - 2, w + 4, h + 4, 2, CURSOR, 0x96 + tri * 0x0d);
}

/* A tick box: an empty frame, or red with a white tick; `flash` whitens it as it's sealed. */
static void tick(u8 *q, s32 x, s32 y, u32 on, u32 flash) {
  fill(q, x, y, 11, 11, 0x000000, 0xa0);
  frame(q, x, y, 11, 11, 1, on ? TICK_EDGE : BOX_EDGE, 0xff);
  if (!on) return;
  fill(q, x + 1, y + 1, 9, 9, TICK_RED, 0xff);
  static const s8 marks[][4] = {{2, 5, 2, 2}, {3, 6, 2, 2}, {4, 7, 2, 1}, {5, 5, 2, 2},
                                {6, 4, 2, 2}, {7, 3, 2, 2}, {8, 2, 1, 2}};
  for (u32 k = 0; k < sizeof marks / sizeof *marks; k++) {
    fill(q, x + marks[k][0], y + marks[k][1], marks[k][2], marks[k][3], 0xffffff, 0xff);
  }
  if (flash) fill(q, x - 2, y - 2, 15, 15, 0xffffff, flash);
}

/* A band of light, 24 pixels wide, its left edge at `gx`, kept inside the box. */
static void gleam(u8 *q, s32 gx, s32 x, s32 y, s32 w, s32 h, u32 rgb, u32 strength) {
  for (s32 j = 0; j < 6; j++) {
    const s32 xx = gx + j * 4;
    if (xx > x && xx < x + w - 4) fill(q, xx, y, 4, h, rgb, 10 + (u32)(j < 3 ? j : 5 - j) * strength);
  }
}

static void card(u8 *q, u32 k, u32 fading, u32 alpha) {
  const rf_offer *o = &offer[k];
  const u32 on = (taken >> k) & 1, jack = o->reward == R_JACKPOT;
  const s32 x = PX + (s32)k * (CARD_W + CARD_GAP), cx = x + CARD_W / 2;
  s32 y = CARD_Y;
  if (!closing) {
    if (cursor == k) y -= LIFT;
  } else if (on) {
    y -= since < RISE ? (s32)since : RISE;
  } else {
    /* Falling away: its frame only, as print can't fade. */
    if (since >= DROP) return;
    window(q, x, CARD_Y + (s32)since * 3, CARD_W, CARD_H, 0xff - since * 0xff / DROP);
    return;
  }
  window(q, x, y, CARD_W, CARD_H, alpha);
  if (fading) return;
  if (on) fill(q, x + 3, y + 3, CARD_W - 6, CARD_H - 6, WARM, 0xa0);
  if (jack) {
    frame(q, x + 3, y + 3, CARD_W - 6, CARD_H - 6, 1, GOLD_OUTER, 0xff);
    frame(q, x + 4, y + 4, CARD_W - 8, CARD_H - 8, 1, GOLD_EDGE, 0xff);
    gleam(q, (s32)((now * 5) % (CARD_W + 160)) - 80 + x, x + 4, y + 5, CARD_W - 8, CARD_H - 10, GLEAM, 10);
  }
  /* While sealing, its turn: the tick flashes and a gleam crosses it. */
  const s32 turn = closing ? (s32)since - (s32)(taken_before(k) * STAGGER) : -1;
  tick(q, x + CARD_W - 18, y + 7, on, turn >= 0 && turn < 6 ? 200 - (u32)turn * 30 : 0);
  fill(q, cx - SLOT / 2, y + 10, SLOT, SLOT, 0x000000, 0x90);
  frame(q, cx - SLOT / 2, y + 10, SLOT, SLOT, 1, jack ? GOLD_EDGE : SLOT_EDGE, 0xff);
  reward_icon(q, o, cx - ICON / 2, y + 10 + (SLOT - ICON) / 2, ICON);
  put_reward(q, o);
  block(cx, y + NAME_Y, on ? C_YELLOW : C_WHITE);
  fill(q, x + 14, y + RULE_Y, CARD_W - 28, 1, BRONZE, 0x70);
  put_penalty(o->penalty);
  block(cx, y + PENALTY_Y, jack ? C_BRIGHT : C_SOFT_RED);
  if (closing && on) {
    frame(q, x + 2, y + 2, CARD_W - 4, CARD_H - 4, 1, GOLD_EDGE, 0xff);
    if (turn == 0) sound(SOUND_SEAL);
    if (turn >= 0 && turn <= SWEEP) {
      gleam(q, x - 24 + (CARD_W + 24) * turn / SWEEP, x, y + 2, CARD_W, CARD_H - 4, SHINE, 25);
    }
  }
  if (cursor == k && !closing) cursor_frame(q, x, y, CARD_W, CARD_H);
}

/* Why the quest is failing, a strip across the top for a few seconds. */
static void broken_notice(u8 *q, u8 *printer) {
  noticed--;
  if (rf_ratio_middle) rf_ratio_middle();
  const u8 hud_layer = q[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  q[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
  window(q, PX, HEAD_Y, PW, HEAD_H, 0xff);
  put(notice);
  text_centre(PX + PW / 2, HEAD_Y + TEXT_PAD);
  put(C_WHITE);
  q[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
  if (rf_ratio_middle_done) rf_ratio_middle_done();
}

/* What a gathering pact just did: a small strip at the top, with the item's icon where it's about one. */
#define TOAST_ICON 16
static void toast_strip(u8 *q, u8 *printer) {
  if (!--toast_frames && tally_due) {
    toast_kind = tally_due;
    toast_frames = tally_due == TOAST_MET ? NOTICE_FRAMES : TALLY_FRAMES;
    tally_due = 0;
  }
  at = 0;
  switch (toast_kind) {
  case TOAST_COUNT:
    put(C_PEACH "Quota " C_WHITE);
    put_number(gathers);
    put("/");
    put_number(quota);
    break;
  case TOAST_MET: put(C_YELLOW "Quota met"); break;
  case TOAST_MISSED: put(C_SOFT_RED "Quota missed: no pay"); break;
  case TOAST_DRY: put(C_SOFT_RED "Dry: no healing items"); break;
  default: put(C_SOFT_RED "Butterfingers: dropped"); break;
  }
  const int icon = toast_kind == TOAST_DROPPED || toast_kind == TOAST_DRY;
  const s32 tw = (s32)(columns() * COLUMN), w = tw + 24 + (icon ? TOAST_ICON + 4 : 0);
  const s32 x = SCREEN_W / 2 - w / 2;
  if (rf_ratio_middle) rf_ratio_middle();
  const u8 hud_layer = q[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  q[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
  window(q, x, HEAD_Y, w, HEAD_H, 0xff);
  if (icon) {
    rf_call8(rf_item_icon, (u32)q, toast_item, (u32)(x + 12), (u32)(HEAD_Y + (HEAD_H - TOAST_ICON) / 2),
             TOAST_ICON, TOAST_ICON, 0, 0xff);
  }
  text(x + 12 + (icon ? TOAST_ICON + 4 : 0), HEAD_Y + TEXT_PAD);
  q[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
  if (rf_ratio_middle_done) rf_ratio_middle_done();
}

static void draw(u8 *q) {
  u8 *printer = *rf_printer;
  if (!valid(printer) || (state != OPEN && !closing)) return;
  drawn = now;
  fills = 0;
  /* In the middle, whichever edge the HUD's routine around this is drawn to. */
  if (rf_ratio_middle) rf_ratio_middle();
  /* Above the rest of the HUD: its last layer, for the shapes and the text. */
  const u8 hud_layer = q[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  q[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;

  /* The last frames of the sealing fade the windows; print can't fade, so the text goes first. */
  const u32 end = closing ? close_frames() : 0, fading = closing && since + FADE >= end;
  const u32 alpha = fading ? 0xff * (end - since) / FADE : 0xff;
  fill(q, 0, 0, SCREEN_W, SCREEN_H, 0x000000, SHADE * alpha / 0xff);

  window(q, PX, HEAD_Y, PW, HEAD_H, alpha);
  if (!fading) {
    put(C_YELLOW "Hunter's Pact");
    text(PX + 12, HEAD_Y + TEXT_PAD);
    put(C_PEACH "Quest pays " C_WHITE);
    put_number(pays > 0 ? (u32)pays : 0);
    put("z");
    text_right(PX + PW - 12, HEAD_Y + TEXT_PAD);
  }

  for (u32 k = 0; k < OFFERS; k++) card(q, k, fading, alpha);

  window(q, PX, FOOT_Y, PW, FOOT_H, alpha);
  if (!fading) {
    put(closing || taken ? C_YELLOW : C_WHITE);
    put(closing ? "Pact sealed" : taken ? "Seal the pact" : "Hunt without a pact");
    const s32 w = (s32)(columns() * COLUMN);
    text(PX + 16, FOOT_Y + 7);
    if (cursor == OFFERS && !closing) cursor_frame(q, PX + 8, FOOT_Y + TEXT_PAD, w + 16, 18);
  }
  if (!closing) {
    /* The Guild perks' buttons in place of the D-pad's, where they're owned. */
    const int terms_here = HAS(RF_PACT_TERMS) && cursor < OFFERS && offer[cursor].reward < R_JACKPOT;
    if (terms_here) put(I_R C_GREY " Terms  ");
    if (redraws && cursor < OFFERS) {
      put(I_SQUARE C_GREY " Redraw ");
      put_number(redraws);
      put("  ");
    }
    if (!terms_here && !(redraws && cursor < OFFERS)) put(I_DPAD C_GREY " Choose  ");
    put(confirm_icon());
    put(C_WHITE);
    put(cursor < OFFERS ? ((taken >> cursor) & 1 ? " Undo" : " Take") : taken ? " Seal" : " Hunt");
    text_right(PX + PW - 12, FOOT_Y + 7);
  }

  q[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
  if (rf_ratio_middle_done) rf_ratio_middle_done();
  if (closing && ++since >= end) closing = 0;
}

/* The HUD shows: the window opens, and is drawn from here unless the game is stopped. */
static void hud_hook(u8 *q) {
  if (!game_task_loaded()) return;
  u8 *printer = *rf_printer;
  if (!valid(printer)) return;
  if (noticed) broken_notice(q, printer);
  else if (toast_frames && state == SEALED && !closing) toast_strip(q, printer);
  if (state == PENDING) {
    state = OPEN;
    held_time = *(s32 *)(q + Q_TIME);
    pays = *(s32 *)(q + Q_REWARD);
    swallow = 1;
    lock(1); /* from the next pad read on */
  }
  if (!stopped) draw(q);
}
