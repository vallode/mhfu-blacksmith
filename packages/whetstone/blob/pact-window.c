/*
 * The window (included by pact.c): the three cards, their header and foot
 * strips, the notices and the gathering pacts' strip.
 */
static const char percent_s[] = "%s";

/*
 * The window: three parchment warrants (native 0x8001 quest parchment with
 * quest-sheet border motifs, or dark weathered hide edged in gold for a
 * jackpot) under a floating title/payout row and above a notched foot strip.
 * Each card shows its tier at the top (1 to 3 gold stars, or the gold crown
 * for a jackpot), its reward's icon directly on the parchment, the reward's
 * name, a rule, and the penalty in shadowed red. Taking a pact slams the
 * game's crimson paw stamp onto its top-right corner; the cursor lifts its
 * card in a pulsing yellow frame. Sealing drops untaken cards away, lifts the
 * taken ones and sweeps a gleam across each in turn, then fades out.
 */
#define SCREEN_W 480
#define SCREEN_H 272
#define GLYPH 14
#define ROW 16
#define LINE 14 /* between a card's two lines */
#define PX 12   /* the pact's left edge */
#define PW 456
#define HEAD_Y 34 /* under the hunter's gauges */
#define HEAD_H 24
#define CARD_Y (HEAD_Y + HEAD_H + 6)
#define CARD_H 144
#define CARD_GAP 12
#define CARD_COLUMNS ((CARD_W - 10) / COLUMN)
#define STAR_Y 9
#define STAR_W 10
#define STAR_H 11
#define STAR_GAP 2
#define CROWN_W 16
#define CROWN_H 12
#define ICON 32 /* the item's icon, drawn twice the pouch's size, directly on the parchment */
#define ICON_Y 25
#define NAME_Y 63 /* the reward's name: two lines' room */
#define RULE_Y 95
#define PENALTY_Y 103 /* the penalty: two lines' room */
#define PAW_SIZE 30
#define PAW_X_PAD 22
#define PAW_Y_PAD 24
#define LIFT 5 /* the card under the cursor */
#define FOOT_Y (CARD_Y + CARD_H + 6)
#define FOOT_H 28
#define TEXT_PAD 5 /* a strip's text, centred in it */

/* Native 0x8001 HUD texture sprites (system/resides.tmh), matching monster-hp.c's 12-byte table format. */
typedef struct {
  s16 u, v, w, h;
  u16 texture, set;
} rf_sprite;
#define HUD_TEX 0x8001
static const rf_sprite spr_parchment __attribute__((aligned(4))) = {89, 97, 130, 126, HUD_TEX, 0};
static const rf_sprite spr_dark_hide __attribute__((aligned(4))) = {140, 224, 80, 32, HUD_TEX, 0};
static const rf_sprite spr_paw __attribute__((aligned(4))) = {0, 94, 58, 57, HUD_TEX, 0};
static const rf_sprite spr_star __attribute__((aligned(4))) = {122, 1, 13, 14, HUD_TEX, 0};

static int has_sprites(void) { return rf_hud_sprite && rf_hud_sprites; }
static u32 sprite_index(const void *record) {
  return (((u32)record - (u32)rf_hud_sprites) >> 2) * 0xaaaaaaabu;
}
static void hud_sprite(u8 *q, s32 x, s32 y, s32 w, s32 h, u32 index) {
  if (w > 0 && h > 0) rf_call8(rf_hud_sprite, (u32)q, (u32)x, (u32)y, (u32)w, (u32)h, index, 0, 0);
}
static int calm_ui(void) { return rf_light_sensitivity_on && rf_light_sensitivity_on(); }

/* The HUD's colours (packages/randomfu/src/hints/style.ts). */
#define C_WHITE "~C00"
#define C_BLACK "~C01"
#define C_SOFT_RED "~C02"
#define C_YELLOW "~C05"
#define C_PEACH "~C06"
#define C_GREY "~C10"
#define C_BRIGHT "~C18"
#define C_RED "~C19"
#define I_DPAD "~B09"
#define I_SQUARE "~B03"
#define I_R "~B05"
#define SHADE 0x70
#define WARM 0x4a1a10 /* fallback tint when sprites aren't present */
#define MOTIF_LIGHT 0x2d4a18  /* MHFU gathering olive-green Ψ */
#define MOTIF_MEDIUM 0x6c2c4e /* MHFU hunt maroon-plum ▲ */
#define MOTIF_HARD 0x7a1a1a   /* MHFU slaying crimson ▼ */
#define MOTIF_JACKPOT 0xd8a838
#define RULE_SEPIA 0x3b2c1e
#define BRONZE 0xc27c32
#define BOX_EDGE 0x8a7a5a
#define TICK_RED 0xb8281c
#define TICK_EDGE 0xf0a090
#define CURSOR 0xf0d040
#define GOLD_EDGE 0xf0c040
#define GOLD_OUTER 0x8a6010
#define GLEAM 0xffe9a0
#define SHINE 0xfff4c0

/* The menus' sounds (as the item sets and the perks use them). */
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
  if (rf_in_ram_words(o)) rf_call9(rf_sound, (u32)o, 0, id, 0, 0, 0, 0, 0, 0);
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

/* The text built in `line`, centred on cx in two lines' room from `top`, in `colour` (with 1px drop shadow on parchment). */
static char src[sizeof line];
static void block(s32 cx, s32 top, const char *colour, int shadow) {
  const u32 n = at;
  for (u32 k = 0; k <= n; k++) src[k] = line[k];
  const u32 cut = split(src, n, CARD_COLUMNS);
  at = 0;
  for (u32 part = 0, from = 0; from < n; part++) {
    const u32 to = part ? n : cut;
    const s32 ly = top + (cut < n ? (s32)part * LINE : LINE / 2);
    if (shadow) {
      put(C_BLACK);
      for (u32 i = from; i < to && at < sizeof line - 1; i++) line[at++] = src[i];
      line[at] = 0;
      text_centre(cx + 1, ly + 1);
    }
    put(colour);
    while (from < to && at < sizeof line - 1) line[at++] = src[from++];
    line[at] = 0;
    text_centre(cx, ly);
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
/*
 * Entry hook on the game's item icon routine (EU 0x0882E0D0; `icon(hud, item,
 * x, y, w, h, ..)`, which the item bar and the START menu's pouch draw with):
 * under Dry a healing item's icon is crossed out. `r` is the routine's saved
 * registers: $a0-$a3, $v0, $ra, $t0-$t3. It's drawn in the HUD's top layer,
 * over what the icon's own layer draws after it, and in the call, so the
 * item bar's size and place carry to it.
 */
#define DRY_RED 0xe83030
#define DRY_MIN 8
#define DRY_MAX 40
void rf_hook12(const u32 *r) {
  if (!dry || !is_healing(r[1] & 0xffff)) return;
  u8 *hud = (u8 *)r[0];
  const s32 x = (s32)r[2], y = (s32)r[3], w = (s32)r[6], h = (s32)r[7];
  if (!rf_in_ram_words(hud) || w < DRY_MIN || h < DRY_MIN || w > DRY_MAX || h > DRY_MAX) return;
  const u8 layer = hud[HUD_LAYER];
  const u32 used = fills;
  const s32 n = w < h ? w : h;
  hud[HUD_LAYER] = TOP_LAYER;
  fills = 0;
  /* A dark edge under the red, so it shows on a pale icon. */
  for (s32 i = 0; i < n; i++) {
    fill(hud, x + i - 1, y + i - 1, 4, 4, 0x000000, 0xc0);
    fill(hud, x + n - 1 - i - 1, y + i - 1, 4, 4, 0x000000, 0xc0);
  }
  for (s32 i = 0; i < n; i++) {
    fill(hud, x + i, y + i, 2, 2, DRY_RED, 0xff);
    fill(hud, x + n - 1 - i, y + i, 2, 2, DRY_RED, 0xff);
  }
  fills = used;
  hud[HUD_LAYER] = layer;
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

/* The game's window, style 0: a dark pane in the stitched frame. */
static void window(u8 *q, s32 x, s32 y, s32 w, s32 h, u32 alpha) {
  rf_rect r;
  r.x = (u16)x, r.y = (u16)y, r.w = (u16)w, r.h = (u16)h;
  r.glyph_w = r.glyph_h = GLYPH;
  r.colour = 0, r.style = 0;
  r.text_x = r.text_y = 0;
  r.line_height = ROW;
  rf_draw_window(q, &r, 0, alpha);
}

/* The game's input lock (pad-lock.h), where the pad is one. */
static void lock(int on) { lock_pad(rf_in_ram_words(*rf_pad) ? *rf_pad : 0, on); }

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

/* One MHFU quest-sheet border motif (10x10) at (mx, my), translucent so the parchment grain shows through. */
static void motif(u8 *q, s32 mx, s32 my, u32 weight, u32 jack) {
  const u32 a = jack ? 0xa0 : 0x96;
  if (jack || weight >= 3) {
    /* Slaying / Jackpot bold V-chevron (▼) */
    const u32 rgb = jack ? MOTIF_JACKPOT : MOTIF_HARD;
    fill(q, mx, my, 3, 3, rgb, a);
    fill(q, mx + 7, my, 3, 3, rgb, a);
    fill(q, mx + 1, my + 3, 3, 3, rgb, a);
    fill(q, mx + 6, my + 3, 3, 3, rgb, a);
    fill(q, mx + 3, my + 6, 4, 3, rgb, a);
  } else if (weight == 2) {
    /* Medium hunt stepped A-chevron (▲) */
    const u32 rgb = MOTIF_MEDIUM;
    fill(q, mx + 3, my, 4, 3, rgb, a);
    fill(q, mx + 1, my + 3, 3, 3, rgb, a);
    fill(q, mx + 6, my + 3, 3, 3, rgb, a);
    fill(q, mx, my + 6, 10, 3, rgb, a);
  } else {
    /* Light gathering olive-green trident (Ψ) */
    const u32 rgb = MOTIF_LIGHT;
    fill(q, mx, my, 2, 6, rgb, a);
    fill(q, mx + 4, my, 2, 9, rgb, a);
    fill(q, mx + 8, my, 2, 6, rgb, a);
    fill(q, mx, my + 5, 10, 2, rgb, a);
  }
}

/* MHFU quest-sheet motifs flanking the top stars/crown and running along the bottom edge. */
static void card_motifs(u8 *q, s32 x, s32 y, u32 weight, u32 jack) {
  /* Top row: 2 motifs on each side, leaving a clean bay in the middle for stars / crown. */
  motif(q, x + 10, y + 6, weight, jack);
  motif(q, x + 26, y + 6, weight, jack);
  motif(q, x + CARD_W - 36, y + 6, weight, jack);
  motif(q, x + CARD_W - 20, y + 6, weight, jack);
  /* Bottom row: full rhythmic border across the foot of the parchment. */
  for (s32 mx = x + 10; mx <= x + CARD_W - 20; mx += 19) {
    motif(q, mx, y + CARD_H - 14, weight, jack);
  }
}

/*
 * Online, who else has taken card k: a small paw print for each other hunter
 * on the quest who has, in that hunter's colour, in the card's top left (this
 * hunter's own vote is the crimson stamp in the top right). The legend under
 * the window names each colour. A quest holds four hunters, so three others
 * at most, and the colours are Okabe and Ito's, in the order that keeps the
 * first four furthest apart seen with any colour blindness
 * (test/pact-vote.test.ts). Each print has a soft shadow down and right, to
 * stand out on the parchment.
 */
#define TRACK_W 16
#define TRACK_H 14
#define TRACK_GAP 2
#define TRACK_X 10 /* the first print, from the card's left edge */
#define TRACK_Y 22 /* below the corner motifs, above the reward's name */
#define TRACK_SHADOW 0x90
#define LEGEND_Y (FOOT_Y + FOOT_H + 3)
static const u32 track_colours[RF_VOTE_VOTERS] = {0x56b4e9, 0xf0e442, 0x0072b2, 0xd55e00,
                                                0xe69f00, 0x009e73, 0xcc79a7, 0x999999};
/* The print as runs of a row: {x, y, length}. Four toes over a pad. */
static const u8 track_runs[][3] = {
    {5, 0, 1},  {8, 0, 2},  {4, 1, 3},  {8, 1, 3},  {13, 1, 2}, {4, 2, 3},  {8, 2, 3},
    {13, 2, 2}, {4, 3, 3},  {9, 3, 2},  {12, 3, 4}, {0, 4, 3},  {12, 4, 4}, {0, 5, 3},
    {7, 5, 4},  {13, 5, 2}, {0, 6, 4},  {6, 6, 7},  {0, 7, 4},  {5, 7, 9},  {1, 8, 2},
    {5, 8, 10}, {4, 9, 11}, {3, 10, 12}, {3, 11, 11}, {3, 12, 6}, {4, 13, 4}};
#define TRACK_RUNS (sizeof track_runs / sizeof *track_runs)
static void track(u8 *q, u32 v, s32 x, s32 y) {
  for (u32 k = 0; k < TRACK_RUNS; k++) {
    fill(q, x + track_runs[k][0] + 1, y + track_runs[k][1] + 1, track_runs[k][2], 1, 0x000000, TRACK_SHADOW);
  }
  for (u32 k = 0; k < TRACK_RUNS; k++) {
    fill(q, x + track_runs[k][0], y + track_runs[k][1], track_runs[k][2], 1, track_colours[v], 0xff);
  }
}
/* Two to a row: four fit left of the reward's icon. */
/* This hunter decides the vote: it's a voter, and the host (both are NOBODY for a hunter not in the vote). */
static int hosting(void) { return vote->me != RF_VOTE_NOBODY && vote->me == vote->host; }

static void tracks(u8 *q, u32 k, s32 x, s32 y) {
  u32 n = 0;
  for (u32 v = 0; v < vote->count && n < 4; v++) {
    if (v == vote->me || !((vote->votes[v] >> k) & 1)) continue;
    track(q, v, x + TRACK_X + (s32)(n & 1) * (TRACK_W + TRACK_GAP),
          y + TRACK_Y + (s32)(n >> 1) * (TRACK_H + TRACK_GAP));
    n++;
  }
}

/* `name` (UTF-16) as UTF-8, which the print takes (hall-marks.c's put_name), into `line`. */
static void put_hunter(const u16 *name) {
  for (u32 k = 0; k < RF_VOTE_NAME && name[k] && at + 3 < sizeof line; k++) {
    const u32 c = name[k];
    if (c < 0x80) {
      line[at++] = (char)c;
    } else if (c < 0x800) {
      line[at++] = (char)(0xc0 | c >> 6);
      line[at++] = (char)(0x80 | (c & 0x3f));
    } else {
      line[at++] = (char)(0xe0 | c >> 12);
      line[at++] = (char)(0x80 | (c >> 6 & 0x3f));
      line[at++] = (char)(0x80 | (c & 0x3f));
    }
  }
  line[at] = 0;
}

/*
 * Under the window, whose each colour is: their print, and their name (or
 * "Hunter" and their place); the host's says so.
 */
static void legend(u8 *q) {
  const u32 n = vote->count - (vote->me < vote->count);
  if (!n) return;
  const s32 slot = PW / (s32)n;
  u32 shown = 0;
  for (u32 v = 0; v < vote->count; v++) {
    if (v == vote->me) continue;
    const s32 x = PX + (s32)shown++ * slot + 4;
    track(q, v, x, LEGEND_Y);
    for (s32 shadow = 1; shadow >= 0; shadow--) {
      put(shadow ? C_BLACK : C_WHITE);
      if (vote->names[v][0]) {
        put_hunter(vote->names[v]);
      } else {
        char unknown[] = "Hunter 1";
        unknown[7] = (char)('1' + v);
        put(unknown);
      }
      if (v == vote->host) put(shadow ? " host" : " " C_YELLOW "host" C_WHITE);
      text(x + TRACK_W + 5 + shadow, LEGEND_Y + 1 + shadow);
    }
  }
}

static void card(u8 *q, u32 k, u32 fading, u32 alpha) {
  const rf_offer *o = &offer[k];
  const u32 on = (taken >> k) & 1, jack = o->reward == R_JACKPOT;
  const int sprites = has_sprites();
  s32 x = PX + (s32)k * (CARD_W + CARD_GAP);
  s32 y = CARD_Y;
  if (!closing) {
    if (cursor == k) y -= LIFT;
    else if (on) y -= 2;
    if (stamp_age[k] < 4 && !calm_ui()) {
      const s32 amp = (s32)(4 - stamp_age[k]) / 2;
      x += (stamp_age[k] & 1) ? amp : -amp;
    }
  } else if (on) {
    y -= since < RISE ? (s32)since : RISE;
  } else {
    /* Falling away: dropped cleanly off-screen. */
    if (since >= DROP) return;
    if (sprites) {
      const s32 dy = CARD_Y + (s32)since * 6;
      hud_sprite(q, x, dy, CARD_W, CARD_H, sprite_index(jack ? &spr_dark_hide : &spr_parchment));
    } else {
      window(q, x, CARD_Y + (s32)since * 3, CARD_W, CARD_H, 0xff - since * 0xff / DROP);
    }
    return;
  }
  const s32 cx = x + CARD_W / 2;
  if (fading) {
    /* Sprites can't fade with alpha: drop them with the text while the notched strips fade out. */
    if (!sprites) window(q, x, y, CARD_W, CARD_H, alpha);
    return;
  }
  if (sprites) {
    /* Soft drop shadow under the parchment warrant; no full-card red tint when taken. */
    fill(q, x + 4, y + 5, CARD_W - 2, CARD_H - 2, 0x000000, 0x60);
    hud_sprite(q, x, y, CARD_W, CARD_H, sprite_index(jack ? &spr_dark_hide : &spr_parchment));
    card_motifs(q, x, y, penalty[o->penalty].weight, jack);
  } else {
    window(q, x, y, CARD_W, CARD_H, alpha);
    if (on) fill(q, x + 3, y + 3, CARD_W - 6, CARD_H - 6, WARM, 0xa0);
  }
  if (jack) {
    frame(q, x + 2, y + 2, CARD_W - 4, CARD_H - 4, 1, GOLD_OUTER, 0xff);
    frame(q, x + 3, y + 3, CARD_W - 6, CARD_H - 6, 1, GOLD_EDGE, 0xff);
    gleam(q, (s32)((now * 5) % (CARD_W + 160)) - 80 + x, x + 4, y + 5, CARD_W - 8, CARD_H - 10, GLEAM, 10);
  }
  /* Tier indicator at the top: MHFU gold crown for jackpots, 1 to 3 gold stars by penalty weight. */
  if (sprites) {
    if (jack) {
      hud_sprite(q, cx - CROWN_W / 2, y + STAR_Y, CROWN_W, CROWN_H, GOLD_CROWN_SPRITE);
    } else {
      const u32 w = penalty[o->penalty].weight;
      const s32 total_w = (s32)(w * STAR_W + (w > 1 ? (w - 1) * STAR_GAP : 0));
      for (u32 s = 0; s < w; s++) {
        hud_sprite(q, cx - total_w / 2 + (s32)(s * (STAR_W + STAR_GAP)), y + STAR_Y, STAR_W, STAR_H,
                   sprite_index(&spr_star));
      }
    }
  }
  /* While sealing, its turn: the stamp flashes and a gleam crosses it. */
  const s32 turn = closing ? (s32)since - (s32)(taken_before(k) * STAGGER) : -1;
  const s32 icon_pop = flash_age[k] < 6 ? -(s32)(6 - flash_age[k]) / 2 : 0;
  reward_icon(q, o, cx - ICON / 2, y + ICON_Y + icon_pop, ICON);
  put_reward(q, o);
  block(cx, y + NAME_Y, on ? C_YELLOW : C_WHITE, sprites);
  fill(q, x + 16, y + RULE_Y, CARD_W - 32, 1, jack ? GOLD_EDGE : sprites ? RULE_SEPIA : BRONZE,
       jack ? 0x90 : 0x70);
  put_penalty(o->penalty);
  block(cx, y + PENALTY_Y, jack ? C_BRIGHT : sprites ? C_RED : C_SOFT_RED, sprites);
  /* Taken mark: slam the game's crimson paw stamp onto the top-right corner, clear of the penalty text. */
  u32 card_flash = flash_age[k] < 5 ? (5 - flash_age[k]) * 20 : 0;
  if (sprites) {
    if (on) {
      const u32 sa = stamp_age[k] < 5 ? stamp_age[k] : 5;
      const s32 sz = PAW_SIZE + (s32)(5 - sa) * 3;
      const s32 px = x + CARD_W - PAW_X_PAD - sz / 2, py = y + PAW_Y_PAD - sz / 2;
      hud_sprite(q, px, py, sz, sz, sprite_index(&spr_paw));
      const u32 sf = turn >= 0 && turn < 6 ? (6 - (u32)turn) * 20 : sa < 4 ? (4 - sa) * 24 : 0;
      if (sf > card_flash) card_flash = sf;
    }
  } else {
    tick(q, x + CARD_W - 18, y + 7, on, turn >= 0 && turn < 6 ? 200 - (u32)turn * 30 : 0);
  }
  if (card_flash && !calm_ui()) fill(q, x + 3, y + 3, CARD_W - 6, CARD_H - 6, SHINE, card_flash);
  if (closing && on) {
    frame(q, x + 2, y + 2, CARD_W - 4, CARD_H - 4, 1, GOLD_EDGE, 0xff);
    if (turn == 0) sound(SOUND_SEAL);
    if (turn >= 0 && turn <= SWEEP) {
      gleam(q, x - 24 + (CARD_W + 24) * turn / SWEEP, x, y + 2, CARD_W, CARD_H - 4, SHINE, 25);
    }
  }
  if (voted && !closing) tracks(q, k, x, y);
  if (cursor == k && !closing) cursor_frame(q, x, y, CARD_W, CARD_H);
}

/* Why the quest is failing, a strip across the top for a few seconds. */
static void broken_notice(u8 *q, u8 *printer) {
  noticed--;
  if (rf_ratio_middle) rf_ratio_middle();
  const u8 hud_layer = q[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  const u8 glyph_w = printer[PRINTER_GLYPH_W], glyph_h = printer[PRINTER_GLYPH_H];
  q[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = GLYPH;
  window(q, PX, HEAD_Y, PW, HEAD_H, 0xff);
  put(notice);
  text_centre(PX + PW / 2, HEAD_Y + TEXT_PAD);
  put(C_WHITE);
  q[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
  printer[PRINTER_GLYPH_W] = glyph_w;
  printer[PRINTER_GLYPH_H] = glyph_h;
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
  case TOAST_KILLED: put(C_SOFT_RED "Killed, not captured: no pay"); break;
  default: put(C_SOFT_RED "Butterfingers: dropped"); break;
  }
  const int icon = toast_kind == TOAST_DROPPED || toast_kind == TOAST_DRY;
  const s32 tw = (s32)(columns() * COLUMN), w = tw + 24 + (icon ? TOAST_ICON + 4 : 0);
  const s32 x = SCREEN_W / 2 - w / 2;
  if (rf_ratio_middle) rf_ratio_middle();
  const u8 hud_layer = q[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  const u8 glyph_w = printer[PRINTER_GLYPH_W], glyph_h = printer[PRINTER_GLYPH_H];
  q[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = GLYPH;
  window(q, x, HEAD_Y, w, HEAD_H, 0xff);
  if (icon) {
    rf_call8(rf_item_icon, (u32)q, toast_item, (u32)(x + 12), (u32)(HEAD_Y + (HEAD_H - TOAST_ICON) / 2),
             TOAST_ICON, TOAST_ICON, 0, 0xff);
  }
  text(x + 12 + (icon ? TOAST_ICON + 4 : 0), HEAD_Y + TEXT_PAD);
  q[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
  printer[PRINTER_GLYPH_W] = glyph_w;
  printer[PRINTER_GLYPH_H] = glyph_h;
  if (rf_ratio_middle_done) rf_ratio_middle_done();
}

/*
 * The hunter's own health and stamina along the window's bottom, with what the
 * pacts taken would hold health to (Frail's 50, Glass's 1), so a pact's cost
 * is plain before it's sealed. Stamina is kept three times over: 75 to 450.
 */
#define STATS_Y (FOOT_Y + FOOT_H + 6)
static void stats_line(u8 *q) {
  const u8 *hunter = *(u8 **)(q + HUD_HUNTER);
  if (!rf_in_ram_words(hunter)) return;
  const s32 health = *(const s16 *)(hunter + UNIT_HP_MAX), stamina = *(const s16 *)(hunter + HUNTER_STAMINA_MAX) / 3;
  s32 held = 0;
  for (u32 k = 0; k < OFFERS; k++) {
    if (!((taken >> k) & 1)) continue;
    if (offer[k].penalty == FRAIL && (!held || held > 50)) held = 50;
    if (offer[k].penalty == GLASS) held = 1;
  }
  for (u32 pass = 0; pass < 2; pass++) {
    put(pass ? C_PEACH "Health " C_WHITE : C_BLACK "Health ");
    put_number((u32)health);
    if (held && held < health) {
      put(pass ? " to " C_RED : " to ");
      put_number((u32)held);
    }
    put(pass ? C_PEACH "   Stamina " C_WHITE : "   Stamina ");
    put_number((u32)stamina);
    text_centre(PX + PW / 2 + (pass ? 0 : 1), STATS_Y + (pass ? 0 : 1));
  }
}

static void draw(u8 *q) {
  u8 *printer = *rf_printer;
  if (!rf_in_ram_words(printer) || (state != OPEN && !closing)) return;
  drawn = now;
  fills = 0;
  /* In the middle, whichever edge the HUD's routine around this is drawn to. */
  if (rf_ratio_middle) rf_ratio_middle();
  /* Above the rest of the HUD: its last layer, for the shapes and the text. */
  const u8 hud_layer = q[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  const u8 glyph_w = printer[PRINTER_GLYPH_W], glyph_h = printer[PRINTER_GLYPH_H];
  q[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = GLYPH;

  /* The last frames of the sealing fade the windows; print can't fade, so the text goes first. */
  const u32 end = closing ? close_frames() : 0, fading = closing && since + FADE >= end;
  const u32 alpha = fading ? 0xff * (end - since) / FADE : 0xff;
  fill(q, 0, 0, SCREEN_W, SCREEN_H, 0x000000, SHADE * alpha / 0xff);

  /* Floating header (no box): drop-shadowed title on the left, live payout on the right. */
  if (!fading) {
    put(C_BLACK "Hunter's Pact");
    text(PX + 13, HEAD_Y + TEXT_PAD + 1);
    put(C_YELLOW "Hunter's Pact");
    text(PX + 12, HEAD_Y + TEXT_PAD);
    u32 extra = 0, marks = 0;
    for (u32 k = 0; k < OFFERS; k++) {
      if (!((taken >> k) & 1)) continue;
      if (offer[k].reward == R_ZENNY || offer[k].reward == R_JACKPOT) extra += bonus(q, &offer[k]);
      marks += offer[k].reward == R_JACKPOT ? JACKPOT_MARKS : penalty[offer[k].penalty].weight;
    }
    const u32 base = pays > 0 ? (u32)pays : 0;
    if (base + extra > ZENNY_MAX) extra = base < ZENNY_MAX ? ZENNY_MAX - base : 0;
    if (marks && has_sprites()) {
      hud_sprite(q, PX + 114, HEAD_Y + 6, STAR_W, STAR_H, sprite_index(&spr_star));
      put(C_BLACK "+");
      put_number(marks);
      text(PX + 127, HEAD_Y + TEXT_PAD + 1);
      put(C_YELLOW "+");
      put_number(marks);
      text(PX + 126, HEAD_Y + TEXT_PAD);
    }
    if (extra) {
      put(C_BLACK "Quest pays ");
      put_number(base + extra);
      put("z (+");
      put_number(extra);
      put("z)");
      text_right(PX + PW - 11, HEAD_Y + TEXT_PAD + 1);
      put(C_PEACH "Quest pays " C_YELLOW);
      put_number(base + extra);
      put("z (+");
      put_number(extra);
      put("z)");
    } else {
      put(C_BLACK "Quest pays ");
      put_number(base);
      put("z");
      text_right(PX + PW - 11, HEAD_Y + TEXT_PAD + 1);
      put(C_PEACH "Quest pays " C_WHITE);
      put_number(base);
      put("z");
    }
    text_right(PX + PW - 12, HEAD_Y + TEXT_PAD);
  }

  for (u32 k = 0; k < OFFERS; k++) {
    card(q, k, fading, alpha);
    if (stamp_age[k] < 0xff) stamp_age[k]++;
    if (flash_age[k] < 0xff) flash_age[k]++;
  }

  window(q, PX, FOOT_Y, PW, FOOT_H, alpha);
  if (voted && !closing) legend(q);
  if (!fading) {
    put(closing || taken ? C_YELLOW : C_WHITE);
    if (closing || !voted) {
      put(closing ? "Pact sealed" : taken ? "Seal the pact" : "Hunt without a pact");
    } else if (hosting()) {
      /* The host decides: theirs is the offline window's choice, and the time left to make it. */
      put(ready ? "Sealing..." : taken ? "Seal the pact" : "Hunt without a pact");
    } else {
      put(ready ? "Ready" : "Ready?");
    }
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
    if (voted) {
      /* The vote: whose call it is, how many are ready, and its seconds left. */
      u32 sealed_n = 0;
      for (u32 v = 0; v < vote->count; v++) sealed_n += (vote->votes[v] & RF_VOTE_SEALED) != 0;
      put(C_GREY);
      put(hosting() ? "You decide  " : "Host decides  ");
      put_number(sealed_n);
      put("/");
      put_number(vote->count);
      put(" ready  ");
      put(C_WHITE);
      put_number((vote->left + 29) / 30);
      put("s  ");
    } else if (!terms_here && !(redraws && cursor < OFFERS)) {
      put(I_DPAD C_GREY " Choose  ");
    }
    put(confirm_icon());
    put(C_WHITE);
    if (voted && cursor == OFFERS) put(hosting() ? (taken ? " Seal" : " Hunt") : ready ? " Not yet" : " Ready");
    else put(cursor < OFFERS ? ((taken >> cursor) & 1 ? " Undo" : " Take") : taken ? " Seal" : " Hunt");
    text_right(PX + PW - 12, FOOT_Y + 7);
  }
  /* Online, the other hunters' names fill the row under the window; the stats wait for them to go. */
  if (!fading && !(voted && vote->count > (u32)(vote->me < vote->count))) stats_line(q);

  q[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
  printer[PRINTER_GLYPH_W] = glyph_w;
  printer[PRINTER_GLYPH_H] = glyph_h;
  if (rf_ratio_middle_done) rf_ratio_middle_done();
  if (closing && ++since >= end) closing = 0;
}

/* The HUD shows: the window opens, and is drawn from here unless the game is stopped. */
static void hud_hook(u8 *q) {
  if (!rf_game_task_loaded()) return;
  u8 *printer = *rf_printer;
  if (!rf_in_ram_words(printer)) return;
  if (noticed) broken_notice(q, printer);
  else if (toast_frames && state == SEALED && !closing) toast_strip(q, printer);
  if (state == PENDING) {
    state = OPEN;
    held_time = *(s32 *)(q + HUD_QUEST + QUEST_TIME);
    pays = *(s32 *)(q + HUD_QUEST + QUEST_REWARD);
    swallow = 1;
    lock(1); /* from the next pad read on */
  }
  if (!stopped) draw(q);
}
