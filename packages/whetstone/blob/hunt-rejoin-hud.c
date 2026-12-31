/*
 * What hunt rejoin shows (hunt-rejoin.c includes this). Nobody's hunt stops.
 *
 * The party: a hunter who goes silent has their name plate dimmed, with an
 * hourglass and how long the game still waits. Once the game has dropped them
 * their plate stays, under the others', as they're let back in by themselves.
 * The hunter whose own connection went: a window that says so, and then a
 * strip until they're back. One who left the quest themselves (LEFT, which their
 * game says) shows as nothing, nor does one this game never had on the quest,
 * as one who quit while it loaded.
 *
 * Whose connection it is, is told by the server: its PINGS come every second
 * (signal-bars.c), so a game that hears nothing at all is the one that's cut
 * off. One that has never heard any (no server) shows no window.
 */
#define NAMES 0xbc8        /* of the net manager: a place's name, UTF-16, as the plates print it */
#define NAME_LETTERS 8
#define NAME_BYTES (NAME_LETTERS * 3 + 1)
#define LATE 90            /* frames of silence, or since they were dropped, before a plate says so: past CUT_DOUBT */
#define LOST_AT 180        /* and of silence before a line does */
#define WAITS 1800         /* the game's own patience (net-patience.ts) */
#define CUT_AT 150         /* hearing nothing at all for this long is this game's */
#define CUT_DOUBT 75       /* and for this long it may be */
#define LIVE 45
#define KNOWN 3            /* of the server's packets: from then on a silence is one */
#define HOLD (300 * SECOND) /* a place is shown for as long as the server holds it (AWAY_MS) */
#define NOBODY_LEFT (60 * SECOND)
#define NOTE (5 * SECOND)
#define NOTE_COLUMNS 40    /* a line without its names, translated too: at most 3 bytes a column */
#define WHOLE_WINDOW (8 * SECOND)
#define LINE_COLUMNS 62    /* the longest line there's room for across the screen */

#define PLATE_X 8
#define PLATE_Y 56
#define PLATE_W 96
#define PLATE_H 16
#define PLATE_STEP 20
#define PLATE_LINE 18      /* where a party member's health line starts, and its width */
#define PLATE_LINE_W 72
#define LINE_Y 34          /* under the hunter's gauges, as the pact's strips */
#define LINE_H 24
#define GLYPH 14
#define COLUMN 7
#define AMBER 0xf89828

extern const u8 rf_rejoin_plate[]; /* plate(hud, unit, x, y): the quest HUD's name plate */
__attribute__((weak)) void rf_ratio_middle(void);
__attribute__((weak)) void rf_ratio_middle_done(void);
__attribute__((weak)) void rf_ratio_names(void);
__attribute__((weak)) u32 rf_pact_strip(void); /* pact-window.c's: one of its strips shows */

static struct {
  u32 heard;  /* the session's S_HEARD, last frame */
  u32 silent; /* frames it hasn't changed */
  u32 away;   /* frames they've been gone */
  u32 theirs; /* and of either, those that aren't this game's own doing */
  u8 told;    /* a line said they're lost */
  u8 there;   /* they've been in this quest with it */
  char name[NAME_BYTES];
} seen_of[PARTY];
static u32 left;    /* a bit a player who left the quest themselves: said well before the game drops them */
static u32 deaf;    /* frames since anything came in, on a quest or not */
static u32 packets; /* the server's that have, up to KNOWN */
static u32 cut;     /* frames since this game's connection went, 0 while it's there */
static u32 unheard; /* and since it's back, with nobody of the party there */
static char note[(PARTY - 1) * (NAME_BYTES + 1) + 3 * NOTE_COLUMNS];
static u32 note_for;
static u32 noted;   /* a bit a player it names */
static const char *noted_as; /* and what it says of them */

static u32 held_up(void);

static void hud_forget(void) {
  rf_zero(seen_of, sizeof seen_of);
  left = packets = cut = unheard = note_for = 0;
}

/* A place's name, kept while they're there: UTF-8, which the print takes. */
static void keep_name(u32 n) {
  const u8 *net = *rf_who_members;
  if (!rf_in_ram_words(net)) return;
  const u16 *from = (const u16 *)(net + NAMES + n * NET_MEMBER_BYTES);
  if (!*from) return;
  char *p = seen_of[n].name;
  for (u32 k = 0; k < NAME_LETTERS && from[k]; k++) {
    const u32 c = from[k] == '~' ? '-' : from[k]; /* the print reads ~ as a code */
    if (c >= 0x800) *p++ = (char)(0xe0 | c >> 12);
    if (c >= 0x80) *p++ = (char)(c >= 0x800 ? 0x80 | (c >> 6 & 0x3f) : 0xc0 | c >> 6);
    *p++ = (char)(c >= 0x80 ? 0x80 | (c & 0x3f) : c);
  }
  *p = 0;
}
static const char *name_of(u32 n) { return seen_of[n].name[0] ? seen_of[n].name : "A hunter"; }

/* Of a player, with those the same was just said of: a network may take two at once, and all come back together. */
static void say_of(u32 n, const char *what, const char *of_all) {
  if (!note_for || noted_as != what) noted = 0;
  noted |= 1u << n;
  noted_as = what;
  char *p = note;
  for (u32 k = 0; k < PARTY; k++)
    if (noted & 1u << k) p = rf_copy(p == note ? p : rf_copy(p, ", "), name_of(k));
  *p = 0;
  const char *text = noted & (noted - 1) ? of_all : what;
  if (noted & (noted - 1) && rf_columns(note) + rf_columns(text) > LINE_COLUMNS) { /* "Bobby +2" */
    u32 more = 0;
    for (u32 rest = noted & (noted - 1); rest; rest &= rest - 1) more++;
    p = rf_copy(rf_copy(note, name_of(first_of(noted))), " +");
    *p++ = (char)('0' + more);
  }
  rf_copy(p, text)[0] = 0;
  note_for = NOTE;
}

/*
 * In one party with all it hears, as they see it too. Another may be gone for
 * good, so the stage doesn't tell: it's APART for as long as one is missed.
 */
static u32 together(void) {
  const u32 heard = hears() & ~(1u << own());
  for (u32 n = 0; n < count(); n++)
    if (heard & 1u << n && !(players[n].last.have & 1u << own())) return 0;
  return heard && !(heard & ~have());
}

/* Each frame of a quest: who is silent, gone or back, and whether it's this game's own doing. */
static void watch(void) {
  if (packets >= KNOWN && deaf >= CUT_AT && !cut) cut = 1;
  if (cut) {
    cut++;
    note_for = 0;
    if (deaf < LIVE) {
      if (stage == BACK || stage == WHOLE || together()) {
        cut = 0;
        for (u32 n = 0; n < count(); n++)
          if (*state(n) != GONE) seen_of[n].told = 0; /* back together, which is said */
        if (have() != 1u << own()) {
          rf_copy(note, "You're back with the party")[0] = 0;
          note_for = NOTE;
          noted_as = 0;
        }
      } else if (hears() != 1u << own()) {
        unheard = 0;
      } else if (++unheard > NOBODY_LEFT) {
        cut = 0; /* the party's hunt is over, or they're out of reach: nothing's said of them now */
        for (u32 n = 0; n < count(); n++) seen_of[n].told = 1;
      }
    }
  } else {
    unheard = 0;
  }
  const u32 mine = cut || (packets >= KNOWN && deaf >= CUT_DOUBT);
  for (u32 n = 0; n < count(); n++) {
    if (n == own()) continue;
    const u32 is = *state(n), heard = *word_of(S_HEARD, n);
    const u32 changed = is == GONE ? !seen_of[n].away : is != HERE || heard != seen_of[n].heard;
    seen_of[n].silent = is == HERE && !changed ? seen_of[n].silent + 1 : 0;
    seen_of[n].theirs = changed ? 0 : seen_of[n].theirs + !mine;
    seen_of[n].heard = heard;
    seen_of[n].away = is == GONE ? seen_of[n].away + 1 : 0;
    if (is != GONE) {
      seen_of[n].there = 1;
      keep_name(n);
    }
    if (left & 1u << n || !seen_of[n].there) {
      seen_of[n].told = 0;
    } else if (mine) {
      continue; /* counted once it's over */
    } else if (!seen_of[n].told && seen_of[n].theirs >= (is == GONE ? LATE : LOST_AT)) {
      say_of(n, " lost connection", " lost connection");
      seen_of[n].told = 1;
    } else if (seen_of[n].told && is == HERE && seen_of[n].silent < LATE) {
      say_of(n, " is back", " are back");
      seen_of[n].told = 0;
    }
  }
  if (note_for) note_for--;
}

static void fill(u8 *hud, s32 x, s32 y, s32 w, s32 h, u32 rgb, u32 alpha) {
  if (w > 0) rf_call9(rf_fill, (u32)hud, (u32)x, (u32)y, (u32)w, (u32)h, rgb >> 16, rgb >> 8 & 0xff, rgb & 0xff, alpha);
}

/* 9 x 11, in a dark outline. */
static void hourglass(u8 *hud, s32 x, s32 y) {
  fill(hud, x - 1, y - 1, 11, 13, 0x0c0a08, 0xff);
  fill(hud, x, y, 9, 2, 0xc07840, 0xff);
  fill(hud, x, y + 9, 9, 2, 0xc07840, 0xff);
  for (s32 k = 0; k < 4; k++) {
    fill(hud, x + 1 + k, y + 2 + k, 7 - 2 * k, 1, 0xc8c4b4, 0xff);
    fill(hud, x + 4 - k, y + 5 + k, 1 + 2 * k, 1, AMBER, 0xff);
  }
}

/* Over a plate, a layer up as the names go on last: dimmed, and what's left of the wait (none once they're gone). */
static void waiting(u8 *hud, s32 y, u32 silent) {
  const u8 layer = hud[HUD_LAYER];
  if (layer < TOP_LAYER) hud[HUD_LAYER] = layer + 1;
  fill(hud, PLATE_X, y, PLATE_W, PLATE_H, 0, 0x80);
  hourglass(hud, PLATE_X + PLATE_W - 13, y + 2);
  if (silent < WAITS) { /* in place of their health */
    fill(hud, PLATE_X + PLATE_LINE, y + PLATE_H - 2, PLATE_LINE_W, 2, 0x201c18, 0xff);
    fill(hud, PLATE_X + PLATE_LINE, y + PLATE_H - 2, (s32)((WAITS - silent) * PLATE_LINE_W / WAITS), 2, AMBER, 0xff);
  }
  hud[HUD_LAYER] = layer;
}

static void plates(u8 *hud) {
  s32 y = PLATE_Y + PLATE_STEP;
  for (u32 n = 0; n < PARTY; n++) {
    const u8 *u = unit(n);
    if (n == own() || !u || !(u[UNIT_FLAGS] & 1)) continue;
    const u32 there = record(n)[0];
    if (!there && u[UNIT_TYPE] != TYPE_COMRADE) continue;
    if (there && n < count() && seen_of[n].silent >= LATE && !(left & 1u << n)) waiting(hud, y, seen_of[n].silent);
    y += PLATE_STEP;
  }
  for (u32 n = 0; n < count(); n++) {
    u8 *u = unit(n);
    if (n == own() || !u || record(n)[0] || left & 1u << n || !seen_of[n].there) continue;
    if (!(able & 1u << n) || held_up()) continue; /* they won't be back */
    if ((seen_of[n].away < LATE && !seen_of[n].told) || !seen_of[n].away || seen_of[n].away > HOLD) continue;
    /* Put away or on its way, their unit still has all the plate reads. */
    s16 *hp = (s16 *)(u + UNIT_HP);
    u32 *ails = (u32 *)(u + UNIT_STATUSES);
    const s16 had = *hp;
    const u32 ailed = *ails;
    *hp = 0, *ails = 0;
    ((void (*)(u8 *, u8 *, u32, u32))rf_rejoin_plate)(hud, u, PLATE_X, (u32)y);
    *hp = had, *ails = ailed;
    waiting(hud, y, WAITS);
    y += PLATE_STEP;
  }
}

static void print(s32 x, s32 y, const char *text) {
  rf_call8(rf_print, (u32)*rf_printer, (u32)x, (u32)y, (u32)"%s~C00", (u32)text, 0, 0, 0);
}
/* A framed line in the middle, or two; the hourglass goes before the last. */
static void framed(u8 *hud, s32 y, const char *title, const char *text, u32 glass) {
  const s32 w1 = title ? (s32)rf_columns(title) * COLUMN : 0, w2 = (s32)rf_columns(text) * COLUMN + (glass ? 16 : 0);
  const s32 w = (w1 > w2 ? w1 : w2) + 28;
  const rf_rect at = {(u16)(240 - w / 2), (u16)y, (u16)w, title ? LINE_H + 18 : LINE_H, GLYPH, GLYPH, 0, 0, 0, 0, 16, {0, 0, 0}};
  rf_draw_window(hud, &at, 0, 0xff);
  if (title) {
    print(240 - w1 / 2, y + 6, title);
    y += 18;
  }
  if (glass) hourglass(hud, 240 - w2 / 2, y + 6);
  print(240 - w2 / 2 + (glass ? 16 : 0), y + 5, text);
}

static void show(u8 *hud) {
  u8 *printer = *rf_printer;
  if (!on_quest() || over() || !rf_in_ram_words(printer)) return;
  const u8 layer = hud[HUD_LAYER], text_layer = printer[PRINTER_LAYER], colour = printer[PRINTER_COLOUR];
  const u8 glyph_w = printer[PRINTER_GLYPH_W], glyph_h = printer[PRINTER_GLYPH_H];
  if (!cut && !(packets >= KNOWN && deaf >= CUT_DOUBT)) {
    if (rf_ratio_names) rf_ratio_names();
    plates(hud);
    if (rf_ratio_names && rf_ratio_middle_done) rf_ratio_middle_done();
  }
  if (cut ? !held_up() || cut < WHOLE_WINDOW : note_for) {
    if (rf_ratio_middle) rf_ratio_middle();
    hud[HUD_LAYER] = TOP_LAYER;
    printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
    printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = GLYPH;
    printer[PRINTER_COLOUR] = 0;
    const s32 y = LINE_Y + (rf_pact_strip && rf_pact_strip() ? LINE_H + 4 : 0);
    if (cut && held_up()) framed(hud, y, 0, "You lost connection", 0);
    else if (cut) framed(hud, y, cut < WHOLE_WINDOW ? "~C05You lost connection" : 0, deaf < LIVE ? "Rejoining the party" : "Reconnecting", 1);
    else framed(hud, y, 0, note, 0);
    if (rf_ratio_middle_done) rf_ratio_middle_done();
  }
  hud[HUD_LAYER] = layer;
  printer[PRINTER_LAYER] = text_layer;
  printer[PRINTER_COLOUR] = colour;
  printer[PRINTER_GLYPH_W] = glyph_w;
  printer[PRINTER_GLYPH_H] = glyph_h;
}
