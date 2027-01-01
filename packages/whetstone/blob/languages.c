/*
 * Languages (online.languages, with online.play): each player ticks the
 * languages they speak, in START -> Whetstone -> Online or on the Online
 * Gathering Hall's list of halls, and other hunters see them: over the name on
 * their name tag, in Pokke Village and the hall, and on the list of halls,
 * after each one's dots. The ones both speak are in yellow. Nothing shows for
 * a player who hasn't ticked any, and Language tags hides those over names on
 * one's own screen. src/patches/languages.ts finds the addresses below.
 *
 * A set of languages is a mask, a bit each by `codes`' order: the save
 * keeps it (`languages`), and the packets carry it. In the village it's in the
 * ghosts' identity (village-ghosts.c), and in the hall a packet of its own on
 * the features' shared socket (net-share.c), broadcast to the hall as away.c's:
 * when it changes, as someone new is heard, and every SAY_EVERY frames. The
 * server, which hears it as the hall does, adds each hall's to the list of
 * halls (apps/adhoc-server/src/languages.ts), most spoken first.
 */
/* @small: a window, and three letters a name tag */
#include "languages.h"
#include "net.h"
#include "rf-util.h"
#include "text-now.h"
#include "who.h"

/* Found per disc. */
extern const u8 rf_languages_site[]; /* hook 8's site for the tag loop's print of the name */
/* village-ghosts.c's (weak: not in the blob, no village net): its net is up. */
__attribute__((weak)) u32 rf_ghost_online_now(void);
__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);
__attribute__((weak)) void rf_menu_panel(const struct rf_panel *panel);

/*
 * The languages. Saves, packets and the server know one by its place here, so
 * the order stays and a new one goes at the end (16 at most). The names are in
 * the languages themselves where the game's font has the letters: it has none
 * of Korean's, Thai's, Arabic's or Vietnamese's.
 */
#define LANGUAGES 16
static const char codes[LANGUAGES][3] = {"EN", "ES", "PT", "FR", "DE", "IT", "PL", "RU",
                                         "JA", "ZH", "KO", "ID", "TL", "VI", "TH", "AR"};
static const char names[LANGUAGES][17] = {
    "English",  "Espa\xc3\xb1ol", "Portugu\xc3\xaas", "Fran\xc3\xa7" "ais",
    "Deutsch",  "Italiano",       "Polski",           "\xd0\xa0\xd1\x83\xd1\x81\xd1\x81\xd0\xba\xd0\xb8\xd0\xb9",
    "\xe6\x97\xa5\xe6\x9c\xac\xe8\xaa\x9e", "\xe4\xb8\xad\xe6\x96\x87", "Korean", "Indonesia",
    "Filipino", "Vietnamese",     "Thai",             "Arabic"};
#define KNOWN ((1u << LANGUAGES) - 1)

static struct rf_save_data *data;
u32 rf_languages_own(void) { return data ? data->languages & KNOWN : 0; }

/* --- The hall. --- */

#define LANGUAGES_MAGIC 0x31474e4c /* 'LNG1' */
#define SAY_EVERY 150 /* 5 s */
#define SAY_AGAIN 10  /* a change is said this many frames apart ... */
#define SAY_TIMES 3   /* ... this many times: real PSPs lose packets */
#define UNHEARD 500   /* one not heard for this long has left, or unticked theirs elsewhere */
#define HEARD 16

struct languages_packet {
  u32 magic;
  u32 mask;
};

static u32 seen;  /* rf_net_ready's */
static u32 said;  /* what was last told, in this hall or the last */
static u32 told;  /* and this hall was, or has nothing to be */
/* A packet came on this socket: until then the game may be on the list of halls, in no group to hear (hunter-marks.c, `heard`). */
static u32 joined;
static u32 since; /* frames since */
static u32 again; /* times it's still to be said soon */
static struct {
  u8 mac[6];
  u16 mask; /* 0 for a free place */
  u16 left; /* frames until it's forgotten */
} heard[HEARD];

static u32 heard_from(const u8 *mac) {
  for (u32 k = 0; k < HEARD; k++)
    if (heard[k].mask && rf_same(heard[k].mac, mac, 6)) return k;
  return HEARD;
}

static void hear(const u8 *mac, u32 mask) {
  static u32 next; /* with every place taken, whose is taken over: a hall has far fewer */
  u32 slot = heard_from(mac);
  if (slot == HEARD) {
    if (!mask) return;
    for (slot = 0; slot < HEARD && heard[slot].mask; slot++);
    if (slot == HEARD) slot = next++ % HEARD;
    for (u32 b = 0; b < 6; b++) heard[slot].mac[b] = mac[b];
    /* New here, or this player is: they needn't wait for the next. */
    if (!again && rf_languages_own()) again = 1;
  }
  heard[slot].mask = (u16)mask;
  heard[slot].left = UNHEARD;
}

/* Says this player's, and takes the others'. */
static void hall(u8 *ctrl) {
  (void)ctrl;
  const u32 ready = rf_net_up() ? rf_net_ready(&seen) : 0;
  if (ready != 1) { /* offline, or another hall: nobody has been told, nobody heard */
    told = joined = 0;
    for (u32 k = 0; k < HEARD; k++) heard[k].mask = 0;
  }
  if (!ready) return;
  /* Not from a hunt: nothing shows them there, and the server keeps what it was told. */
  if (!rf_town_ready()) {
    since = SAY_EVERY; /* they may have been forgotten by the time they're back */
    return;
  }
  for (u32 k = 0; k < HEARD; k++)
    if (heard[k].left && !--heard[k].left) heard[k].mask = 0;
  const u32 own = rf_languages_own();
  /* None is said too after some were: the server may have those still. */
  if (own != said || !told) {
    again = own || said ? SAY_TIMES : 0;
    said = own;
    told = 1;
    since = SAY_AGAIN;
  }
  since++;
  if (since >= (again ? SAY_AGAIN : SAY_EVERY) && (again || own)) {
    static const u8 everyone[6] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
    static struct languages_packet out; /* static: the pad hook runs on the game's stack */
    out.magic = LANGUAGES_MAGIC;
    out.mask = own;
    rf_net_send(rf_net_sock, everyone, NET_PORT_SHARED, &out, sizeof out);
    since = 0;
    if (again) again--;
  }
  for (const struct rf_net_packet *p = rf_net_next(0); p; p = rf_net_next(p)) {
    if (!joined) joined = 1, told = 0;
    if (p->length != sizeof(struct languages_packet) || p->data[0] != LANGUAGES_MAGIC) continue;
    if (!rf_same(p->mac, rf_net_own_mac, 6)) hear(p->mac, p->data[1] & KNOWN);
  }
}

/* --- The codes. --- */

#define CODE_BYTES 7 /* and a space */
/* A language's code; `coloured`, in yellow if this player speaks it too. */
static char *put_code(char *out, u32 k, u32 coloured) {
  if (coloured) out = rf_copy(out, rf_languages_own() >> k & 1 ? "~C05" : "~C00");
  *out++ = codes[k][0], *out++ = codes[k][1];
  return out;
}

#define NUMBERS 8    /* a hall's, at most */
#define LIST_RUNS 60 /* of the printer's 128 runs: the list's 24 halls have up to four each, the window beside it dozens */

void rf_languages_print(u8 *printer, const u8 *numbers, u32 most, s32 x, s32 y, u32 right) {
  static char text[NUMBERS * 3 + 4];
  char *out = text;
  u32 shown = 0, first = 0;
  for (u32 shared = 2; shared-- > 0;) {
    u32 coloured = 0;
    for (u32 k = 0; k < NUMBERS && numbers[k] && shown < most; k++) {
      if (numbers[k] > LANGUAGES || (rf_languages_own() >> (numbers[k] - 1u) & 1) != shared) continue; /* or a newer disc's */
      if (shown++) *out++ = ' ';
      else first = shared;
      if (first && !shared && !coloured++) out = rf_copy(out, "~C00");
      out = put_code(out, numbers[k] - 1u, 0);
    }
  }
  if (!shown) return;
  *out = 0;
  if (printer[PRINTER_RUNS + printer[PRINTER_LAYER]] > LIST_RUNS) rf_text_now(printer);
  printer[PRINTER_COLOUR] = first ? 5 : 0;
  if (right) x -= (s32)(shown * 3 - 1) * printer[PRINTER_GLYPH_W] / 2;
  rf_call8(rf_print, (u32)printer, (u32)x, (u32)y, (u32)"%s", (u32)text, 0, 0, 0);
}

/* --- The name tags. --- */

#define TAG_CODES 3 /* more than these: a + after them */
#define TAG_GLYPH 12 /* at 10 an N can't be told from a Y */
#define TAG_UP 13   /* over the name's top */
#define RUNS_MOST 90 /* of the printer's 128 runs of text a layer: each colour starts one */

/* `mask`'s codes over a name, those in `shared` first and in yellow: they may not all fit. */
static void put_tag(u8 *printer, u32 mask, u32 shared, s32 middle, s32 y) {
  static char text[2][TAG_CODES * CODE_BYTES + 3]; /* the shadow's, with no colours, and the codes */
  u32 columns = 0;
  char *out[2] = {text[0], text[1]};
  u32 left = mask, shown = 0;
  for (u32 pass = 0; pass < 2; pass++) {
    const u32 now = pass ? mask & ~shared : shared;
    for (u32 k = 0; k < LANGUAGES && shown < TAG_CODES; k++) {
      if (!(now >> k & 1)) continue;
      for (u32 c = 0; c < 2; c++) {
        if (shown) *out[c]++ = ' ';
        out[c] = put_code(out[c], k, c && shared && shared != mask);
      }
      columns += shown ? 3 : 2;
      left &= ~(1u << k);
      shown++;
    }
  }
  if (left) {
    for (u32 c = 0; c < 2; c++) *out[c]++ = '+';
    columns++;
  }
  *out[0] = *out[1] = 0;
  if (printer[PRINTER_RUNS + printer[PRINTER_LAYER]] > RUNS_MOST) rf_text_now(printer);
  const u8 w = printer[PRINTER_GLYPH_W], h = printer[PRINTER_GLYPH_H], colour = printer[PRINTER_COLOUR];
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = TAG_GLYPH;
  const s32 x = middle - (s32)columns * TAG_GLYPH / 4;
  for (s32 shadow = 1; shadow >= 0; shadow--) {
    printer[PRINTER_COLOUR] = shadow ? 1 : shared == mask ? 5 : 0;
    rf_call8(rf_print, (u32)printer, (u32)(x + shadow), (u32)(y - TAG_UP + shadow), (u32)"%s",
             (u32)text[shadow ? 0 : 1], 0, 0, 0);
  }
  printer[PRINTER_GLYPH_W] = w, printer[PRINTER_GLYPH_H] = h, printer[PRINTER_COLOUR] = colour;
}

/* Language tags is off: this player sees none, their own neither. The others still do. */
static u32 hidden(void) { return data && data->language_tags_hidden == 1; }

void rf_languages_tag(u8 *printer, u32 mask, s32 middle, s32 y) {
  mask &= KNOWN;
  if (mask && !hidden()) put_tag(printer, mask, mask & rf_languages_own(), middle, y);
}

/* What the hunter in unit slot `slot` speaks, online: the local one, or in the hall one heard. `*own`: it's the local one. */
static u32 spoken_by(u32 slot, u32 *own) {
  const u32 in_hall = rf_net_up();
  if (!in_hall && !(rf_ghost_online_now && rf_ghost_online_now())) return 0;
  const u8 *mac = rf_who_mac(rf_who_unit(slot), rf_net_own_mac);
  *own = mac == rf_net_own_mac;
  if (*own) return rf_languages_own();
  const u32 k = mac && in_hall ? heard_from(mac) : HEARD;
  return k < HEARD ? heard[k].mask : 0;
}

static void tag(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  /* Handled: a village ghosts' template, which has no tag. $s0 is half the name's width. */
  if (m->handled || m->site != (u32)rf_languages_site || hidden()) return;
  u32 own = 0;
  const u32 mask = spoken_by(m->s2, &own);
  if (!mask) return;
  /* One's own are all white: yellow says something only of another's. */
  put_tag((u8 *)m->args[0], mask, own ? 0 : mask & rf_languages_own(), (s16)m->args[1] + (s16)(u32)m->s0,
          (s16)m->args[2]);
}

/* --- The window. --- */

#define ROWS 8 /* in each of the two columns */
#define WIDTH 336
#define HEIGHT 206
#define BOX_X ((480 - WIDTH) / 2)
#define BOX_Y ((272 - HEIGHT) / 2)
#define ROW_H 17
#define GLYPH 14
#define TITLE_Y (BOX_Y + 10)
#define LIST_Y (TITLE_Y + 24)
#define KEYS_Y (BOX_Y + HEIGHT - 24)
#define LIST_X (BOX_X + 14)
#define COLUMN_W 158
#define TICK 9
#define TICK_X 12 /* from the arrow */
#define CODE_X 28
#define NAME_X 52
#define ARROW_W 6

static u32 cursor;

void rf_languages_open(void) { cursor = 0; }

static void fill(u8 *hud, s32 x, s32 y, s32 w, s32 h, u32 rgb) {
  rf_call9(rf_fill, (u32)hud, (u32)x, (u32)y, (u32)w, (u32)h, rgb >> 16, rgb >> 8 & 0xff, rgb & 0xff, 0xff);
}

static void print(u8 *printer, s32 x, s32 y, const char *what, u32 colour) {
  printer[PRINTER_COLOUR] = (u8)colour;
  rf_call8(rf_print, (u32)printer, (u32)x, (u32)y, (u32)"%s", (u32)what, 0, 0, 0);
}

static void draw(u8 *hud, u8 *printer) {
  static rf_rect box;
  static char keys[64];
  box.x = BOX_X, box.y = BOX_Y, box.w = WIDTH, box.h = HEIGHT;
  box.glyph_w = box.glyph_h = GLYPH;
  box.line_height = ROW_H;
  rf_draw_window(hud, &box, 0, 0xff);
  const u8 w = printer[PRINTER_GLYPH_W], h = printer[PRINTER_GLYPH_H], colour = printer[PRINTER_COLOUR];
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = GLYPH;
  print(printer, LIST_X, TITLE_Y, "Languages you speak", 5);
  for (u32 k = 0; k < LANGUAGES; k++) {
    const s32 x = LIST_X + (s32)(k / ROWS) * COLUMN_W, y = LIST_Y + (s32)(k % ROWS) * ROW_H;
    if (k == cursor) {
      /* The arrow, drawn: a "▶" is tiny in FUComplete's font. */
      for (s32 c = 0; c < ARROW_W; c++) fill(hud, x + c, y + 1 + c, 1, 2 * (ARROW_W - c) - 1, 0xffff50);
    }
    const u32 on = rf_languages_own() >> k & 1;
    fill(hud, x + TICK_X, y + 2, TICK, TICK, 0xc8c8b4);
    fill(hud, x + TICK_X + 1, y + 3, TICK - 2, TICK - 2, 0x1c2010);
    if (on) fill(hud, x + TICK_X + 2, y + 4, TICK - 4, TICK - 4, 0xffff50);
    print(printer, x + CODE_X, y, codes[k], on ? 5 : 10);
    print(printer, x + NAME_X, y, names[k], k == cursor ? 5 : 0);
  }
  rf_copy_buttons(keys, "~B01 Tick   ~B00 Back", rf_disc_confirm());
  print(printer, LIST_X, KEYS_Y, keys, 0);
  printer[PRINTER_GLYPH_W] = w, printer[PRINTER_GLYPH_H] = h, printer[PRINTER_COLOUR] = colour;
}

static u32 buttons(u32 b) {
  if (b & (rf_back_button() | RF_BUTTON_START)) {
    rf_play_sound(SOUND_BACK);
    return 1;
  }
  const u32 was = cursor;
  if (b & RF_BUTTON_UP) cursor = cursor % ROWS ? cursor - 1 : cursor + ROWS - 1;
  if (b & RF_BUTTON_DOWN) cursor = (cursor + 1) % ROWS ? cursor + 1 : cursor + 1 - ROWS;
  if (b & (RF_BUTTON_LEFT | RF_BUTTON_RIGHT)) cursor = (cursor + ROWS) % LANGUAGES;
  if (cursor != was) rf_play_sound(SOUND_MENU_MOVE);
  if ((b & rf_confirm_button()) && data) {
    data->languages ^= (u16)(1u << cursor);
    rf_play_sound(SOUND_CHOOSE);
  }
  return 0;
}

const struct rf_panel rf_languages_panel = {draw, buttons};

/* --- The rows. --- */

/* Its one value: the codes, "EN ES PT", or with more "EN ES+2": 9 columns at most, or a translated "Choose". */
#define VALUE_BYTES 28 /* 9 columns of 3-byte letters, and the end (locale-limits.ts) */
static char value[VALUE_BYTES];
static const char *const choices[] = {value};

static u32 get(void) {
  const u32 own = rf_languages_own();
  u32 n = 0;
  for (u32 k = own; k; k &= k - 1) n++;
  char *out = value;
  u32 shown = 0;
  for (u32 k = 0; k < LANGUAGES && shown < (n > 3 ? 2 : 3); k++) {
    if (!(own >> k & 1)) continue;
    if (shown++) *out++ = ' ';
    out = put_code(out, k, 0);
  }
  if (n > 3) {
    *out++ = '+';
    out = rf_number(out, n - 2);
  }
  if (!n) out = rf_copy(out, "Choose");
  *out = 0;
  return 0;
}

static void set(u32 choice) {
  (void)choice;
  if (!rf_menu_panel) return;
  rf_languages_open();
  rf_menu_panel(&rf_languages_panel);
}

static const struct rf_setting setting = {
    "Languages",
    "Tick the languages you\nspeak. Others online see\nthem over your name and on\nthe list of halls. The ones\nyou both speak are yellow.",
    choices, 1, get, set, RF_GROUP_ONLINE, .kind = RF_ROW_OPENS};

static u32 tags_get(void) { return !hidden(); }
static void tags_set(u32 choice) {
  if (data) data->language_tags_hidden = !choice;
}
static const char *const off_on[] = {"OFF", "ON"};
static const struct rf_setting tags = {
    "Language tags",
    "Show the languages hunters\nspeak over their names.\nOFF hides them on your\nscreen, not on others'. The\nlist of halls keeps them.",
    off_on, 2, tags_get, tags_set, RF_GROUP_ONLINE, .kind = RF_ROW_SWITCH};

void rf_languages_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  data = rf_save_data();
  if (rf_add_setting) rf_add_setting(&setting), rf_add_setting(&tags);
  rf_on(RF_HOOK_PAD, hall);
}

/* The tag apart, as its place among the callbacks is another (blob/inits.h). */
void rf_languages_tag_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, tag);
}
