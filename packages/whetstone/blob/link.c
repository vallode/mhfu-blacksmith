/*
 * Linking to Discord (part of the Online setting, online.play; plan in the
 * repository's docs/account-linking.md): the "Link to Discord" row in the
 * Whetstone window, under Online.
 *
 * In Discord, /link (or the status message's button) shows a player eight
 * buttons. Here they choose the row, which opens a window over the settings
 * (menu.c's panel), and press them: △ ○ × □ and the d-pad fill eight slots,
 * SELECT takes the last back, START cancels. The last sends the sequence to
 * Whetstone's ad hoc server, which links this save's hunter to the Discord
 * account that asked and sends back an ID and a key, kept in the save data
 * (`discord_id`, `discord_key`) once the game is saved.
 *
 * Each time Online comes on afterwards, the game says HELLO with the ID; the
 * server sends a nonce and the game proves it holds the key with
 * SipHash-2-4(key, nonce ‖ its MAC) (siphash.h), without sending the key.
 * The server answers with the Discord account's name for the row's help, or
 * FORGET when the link was undone with /unlink. Until one of those comes, the
 * HELLOs go on: a CHALLENGE, PROOF or KNOWN lost, or a server restarted
 * between the challenge and the proof (it keeps challenges in memory), costs
 * only the wait for the next.
 *
 * The packets go over the village ghosts' PDP socket (village-ghosts.c) to
 * the beacon's MAC, which the server announces as a peer in the ghosts'
 * group, and come back from it. Their layout is the server's
 * (apps/adhoc-server/src/link.ts): an 8-byte header, the magic 'LNK1', a
 * type byte and three zeros, then the body.
 */
/* @small: a window of the START menu */
#include "beacon.h"
#include "rf.h"
#include "rf-util.h"
#include "siphash.h"

/* village-ghosts.c's. */
u32 rf_ghost_online_now(void);
u32 rf_ghost_no_relay(void);
u32 rf_ghost_to_beacon(const void *data, u32 size);
const u8 *rf_ghost_own_mac(void);
void rf_ghost_save_name(u16 *to);

/* hunt-share.c's. */
void rf_share_init(void);
void rf_share_frame(u32 proven);
void rf_share_packet(const u8 *in, u32 size);
u32 rf_share_offer(void);

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);
__attribute__((weak)) void rf_menu_panel(const struct rf_panel *panel);

enum { HELLO = 1, CHALLENGE, PROOF, KNOWN, FORGET, ENTER, LINKED, WRONG };
#define ID_LEN 16
#define KEY_LEN 16
#define NONCE_LEN 16
#define TAG_LEN 8
#define NAME_WORDS 10 /* the save name, UTF-16, as the ghosts send it */
#define DISCORD_NAME 32
#define PRESSES 8 /* discs before this took six, which the server still does */

/* HELLO goes out this many frames after Online comes on (the beacon's peer
 * entry is in by then), and again at each later mark, then every HELLO_EVERY
 * frames, until the server says KNOWN or FORGET: HELLOS in all, some 5 minutes. */
#define HELLO_EVERY 300 /* 10 s */
#define HELLOS 32
static const u16 hello_at[] = {60, 240, 600};
#define ANSWER_WAIT 300 /* frames an entered sequence waits for its answer */
/*
 * ... sending it again this often meanwhile: a socket that broke or a buffer
 * that overflowed loses a packet. The server answers a copy as it did the
 * first: the same LINKED, or a WRONG that costs no second try
 * (apps/adhoc-server/src/link.ts, RESENT_MS).
 */
#define RESEND_EVERY 60

static struct rf_save_data *data;
static u32 frames;     /* while Online is on */
static u32 on;         /* Online was on at the last frame */
static u32 hellos;     /* HELLOs sent since it came on */
static u32 next_hello; /* the frame the next one goes out at */
static u32 answered;   /* the server said KNOWN or FORGET (or LINKED) this session */
static u32 proven;     /* and it knows this login's hunter: KNOWN or LINKED */
static u32 known;      /* the server named the Discord account, in `name` */
static char name[DISCORD_NAME + 1];

static u32 nonzero(const u8 *p, u32 n) {
  u32 any = 0;
  for (u32 k = 0; k < n; k++) any |= p[k];
  return any != 0;
}

static u32 linked(void) { return data && nonzero(data->discord_id, ID_LEN); }
u32 rf_link_linked(void) { return linked(); }

static void copy(u8 *to, const u8 *from, u32 n) {
  for (u32 k = 0; k < n; k++) to[k] = from[k];
}

/* The Discord name from a packet: printable ASCII only, and no ~ for the printer's codes. */
static void take_name(const u8 *from) {
  u32 n = 0;
  for (u32 k = 0; k < DISCORD_NAME && from[k]; k++) {
    if (from[k] >= 0x20 && from[k] < 0x7f && from[k] != '~') name[n++] = (char)from[k];
  }
  name[n] = 0;
  known = 1;
}

static void hello(void) {
  u32 out[(RF_LINK_HEADER + ID_LEN + NAME_WORDS * 2) / 4];
  u8 *p = (u8 *)out;
  rf_link_header(p, HELLO);
  copy(p + RF_LINK_HEADER, data->discord_id, ID_LEN);
  rf_ghost_save_name((u16 *)(p + RF_LINK_HEADER + ID_LEN));
  rf_ghost_to_beacon(out, sizeof out);
}

static void prove(const u8 *nonce) {
  u8 message[NONCE_LEN + 6];
  copy(message, nonce, NONCE_LEN);
  copy(message + NONCE_LEN, rf_ghost_own_mac(), 6);
  u32 out[(RF_LINK_HEADER + ID_LEN + TAG_LEN) / 4];
  u8 *p = (u8 *)out;
  rf_link_header(p, PROOF);
  copy(p + RF_LINK_HEADER, data->discord_id, ID_LEN);
  rf_siphash24(data->discord_key, message, sizeof message, p + RF_LINK_HEADER + ID_LEN);
  rf_ghost_to_beacon(out, sizeof out);
}

/* --- The window. --- */

/* Past CHECKING it has ended: no buttons are entered or shown. */
enum { CLOSED, ENTERING, CHECKING, DONE_LINKED, DONE_LOCKED, NO_ANSWER, NO_RELAY, OFFLINE };
static u32 state;
static u8 presses[PRESSES];
static u32 pressed;
static u32 tries_left; /* from the last WRONG, shown until the next press; 0 for none */
static u32 sent_at;
/* Frames after the eighth press when only START is taken: one press too many would close the window on its answer. */
#define SETTLE 15 /* half a second */
static u32 settle;
/* The ENTER sent, for its copies. */
static u32 sent[(RF_LINK_HEADER + 8 + ID_LEN + NAME_WORDS * 2) / 4];

/* The buttons a sequence is made of, by the number the server knows them by. */
static const u16 masks[8] = {RF_BUTTON_TRIANGLE, RF_BUTTON_CIRCLE, RF_BUTTON_CROSS,
                             RF_BUTTON_SQUARE,   RF_BUTTON_UP,     RF_BUTTON_RIGHT,
                             RF_BUTTON_DOWN,     RF_BUTTON_LEFT};
/* How the printer draws each: the face buttons' icons follow the disc's button set. */
static const char *const glyphs[8] = {"~B02", "~B00", "~B01", "~B03",
                                      "\xe2\x86\x91", "\xe2\x86\x92", "\xe2\x86\x93", "\xe2\x86\x90"};

/* The press's icon: ○ and × as they are, past Swap × and ○'s traded icons. */
static const char *glyph(u32 k) {
  const u32 mask = masks[k];
  return mask == RF_BUTTON_CIRCLE || mask == RF_BUTTON_CROSS ? rf_face_glyph(mask) : glyphs[k];
}

static const char *confirm_glyph(void) {
  return rf_confirm_is_cross() ? "~B01" : "~B00";
}

static void enter(void) {
  settle = SETTLE;
  u8 *p = (u8 *)sent;
  rf_link_header(p, ENTER);
  copy(p + RF_LINK_HEADER, presses, PRESSES);
  copy(p + RF_LINK_HEADER + 8, data->discord_id, ID_LEN);
  rf_ghost_save_name((u16 *)(p + RF_LINK_HEADER + 8 + ID_LEN));
  if (!rf_ghost_to_beacon(sent, sizeof sent)) {
    state = OFFLINE;
    return;
  }
  state = CHECKING;
  sent_at = frames;
}

static u32 buttons(u32 b) {
  if (state == ENTERING) {
    if (b & RF_BUTTON_START) return 1;
    if ((b & RF_BUTTON_SELECT) && pressed) pressed--;
    for (u32 k = 0; k < 8 && pressed < PRESSES; k++) {
      if (!(b & masks[k])) continue;
      presses[pressed++] = (u8)k;
      tries_left = 0;
    }
    if (pressed == PRESSES) enter();
    return 0;
  }
  if (settle) return (b & RF_BUTTON_START) != 0;
  if (state == CHECKING) return (b & (rf_back_button() | RF_BUTTON_START)) != 0; /* not confirm: there's an answer to read */
  return (b & (rf_confirm_button() | RF_BUTTON_CIRCLE | RF_BUTTON_CROSS | RF_BUTTON_START)) != 0;
}

/* The window's text, built each frame it's drawn. */
/* In the town bank, as Online is only on there: used while rf_town_ready(). */
RF_TOWN_BEGIN
static char text[640];
RF_TOWN_END

static char *put(char *p, const char *s) {
  while (*s && p < text + sizeof text - 1) *p++ = *s++;
  return p;
}

static char *number(char *p, u32 n) {
  if (n >= 10) p = number(p, n / 10);
  if (p < text + sizeof text - 1) *p++ = (char)('0' + n % 10);
  return p;
}

#define WIDTH 360 /* 49 columns inside */
#define LINES 9
#define ROW 16

__attribute__((weak)) u32 rf_setup_waits(void); /* ppsspp-setup.c's */

/* The window with its text, in the middle of the screen; ppsspp-setup.c's too. */
void rf_link_window(u8 *hud, const char *shown) {
  /* Field by field: an initializer with these sums would be a memcpy, which the blob hasn't. */
  static rf_rect box;
  box.w = WIDTH, box.h = 18 + LINES * ROW;
  box.x = (480 - WIDTH) / 2, box.y = (u16)((272 - box.h) / 2);
  box.glyph_w = box.glyph_h = 14;
  box.colour = box.style = 0;
  box.text_x = (s16)(box.x + 8), box.text_y = (s16)(box.y + 9);
  box.line_height = ROW;
  rf_draw_window(hud, &box, shown, 0xff);
}

static void draw(u8 *hud, u8 *printer) {
  (void)printer;
  if (settle) settle--;
  if (state == CHECKING && !rf_ghost_online_now()) state = OFFLINE;
  if (!rf_town_ready()) return;
  char *p = text;
  p = put(p, "~C05Link to Discord~C00\n\n");
  if (state == DONE_LINKED && rf_share_offer()) {
    p = put(p, "Share Hunt Stats, below, is now yours to turn on.\n\n");
  } else if (state == ENTERING || state == CHECKING) {
    p = put(p, "Press the eight buttons Discord shows you.\n\n");
  } else {
    p = put(p, "\n\n");
  }
  /* The slots, each two columns, two apart: 30 columns in the middle. */
  p = put(p, "          ");
  for (u32 k = 0; k < PRESSES; k++) {
    if (state > CHECKING)
      p = put(p, "  ");
    else if (k < pressed)
      p = put(p, glyph(presses[k]));
    else
      p = put(p, "~C09__~C00");
    if (k + 1 < PRESSES) p = put(p, "  ");
  }
  p = put(p, "\n\n");
  /* No answer with the relay off is for want of it, also for buttons entered before that showed. */
  switch (state == NO_ANSWER && rf_ghost_no_relay() ? NO_RELAY : state) {
  /* Two lines of what's happening, then the buttons' line. */
  case ENTERING:
    if (tries_left) {
      p = put(p, "~C11Not that one.~C00 Tries left: ");
      p = number(p, tries_left);
    }
    p = put(p, "\n\n~B07 Undo   ~B06 Cancel");
    break;
  case CHECKING:
    p = put(p, "Checking...");
    break;
  case DONE_LINKED:
    p = put(p, "~C06Linked to ");
    p = put(p, known ? name : "your account");
    p = put(p, ".~C00\nSave your game to keep the link.\n");
    break;
  case DONE_LOCKED:
    p = put(p, "Too many tries. Try again in 10 minutes.\n\n");
    break;
  case NO_ANSWER:
    p = put(p, "No answer from the server. Try again.\n\n");
    break;
  case NO_RELAY:
    if (rf_setup_waits && rf_setup_waits()) {
      p = put(p, "PPSSPP is set up, from the next start on. Save,\n"
                 "close the game, start it again in 1.20 or later.\n");
      break;
    }
    p = put(p, "Relay off or blocked, or PPSSPP older than 1.20.\n"
               "See Online's help in the Whetstone window.\n");
    break;
  default:
    p = put(p, "Online went off. Turn it on and try again.\n\n");
    break;
  }
  *p = 0;
  rf_link_window(hud, text);
}

static const struct rf_panel panel = {draw, buttons};

/* --- The row. --- */

static const char *const choices[] = {"Link", "Linked"};
static char help[200];

static char *help_put(char *p, const char *s) {
  while (*s && p < help + sizeof help - 1) *p++ = *s++;
  return p;
}

/* Its help, by whether the save is linked and Online is on: 6 lines of 26 columns. */
static void describe(void) {
  char *p = help;
  if (linked()) {
    p = help_put(p, "Linked to Discord");
    if (known) {
      p = help_put(p, " as\n");
      p = help_put(p, name);
    } else {
      p = help_put(p, ".");
    }
    p = help_put(p, "\n\nTo move it to another\naccount, use /link there\nand press ");
    p = help_put(p, confirm_glyph());
    p = help_put(p, " here.");
  } else if (!rf_ghost_online_now()) {
    p = help_put(p, "Link this hunter to your\nDiscord account. Turn\nOnline on first, then use\n"
                    "/link in Whetstone's\nDiscord, at\nwhetstone.vallode.com/link");
  } else if (rf_ghost_no_relay()) {
    p = help_put(p, "Linking needs PPSSPP's\nrelay: it's off, blocked\nor PPSSPP is before 1.20.\nSee Online's help.");
  } else {
    p = help_put(p, "Run /link in Whetstone's\nDiscord, then press ");
    p = help_put(p, confirm_glyph());
    p = help_put(p, " here\nand enter the buttons it\nshows you.\n\nwhetstone.vallode.com/link");
  }
  *p = 0;
}

static u32 get(void) {
  describe();
  return linked();
}

/* Whether the row can't be used: with Online off, and out of town. It's grey then. */
static int cannot(void) { return !rf_ghost_online_now() || !rf_menu_panel || !rf_town_ready(); }

static void set(u32 choice) {
  (void)choice;
  if (cannot()) return;
  state = rf_ghost_no_relay() ? NO_RELAY : ENTERING; /* the buttons wouldn't reach the server */
  pressed = 0;
  tries_left = 0;
  settle = 0;
  rf_menu_panel(&panel);
}

static const struct rf_setting setting = {"Link to Discord", help, choices, 2, get, set,
                                         RF_GROUP_ONLINE, cannot, .kind = RF_ROW_OPENS};

/* --- village-ghosts.c's calls. --- */

/* Each frame Online is on, before its packets are read. */
void rf_link_frame(void) {
  if (!on) {
    on = 1;
    frames = hellos = answered = 0;
    next_hello = hello_at[0];
  }
  frames++;
  /* At or past its frame: a save linked later in the session says HELLO at once. */
  if (data && linked() && !answered && hellos < HELLOS && frames >= next_hello) {
    hello();
    hellos++;
    /* The next mark, if it's still ahead (a save linked late has passed some), else in 10 s. */
    next_hello = hellos < sizeof hello_at / sizeof *hello_at && hello_at[hellos] > frames
                     ? hello_at[hellos]
                     : frames + HELLO_EVERY;
  }
  if (state == CHECKING) {
    const u32 waited = frames - sent_at;
    if (waited > ANSWER_WAIT) state = NO_ANSWER;
    else if (waited % RESEND_EVERY == 0) rf_ghost_to_beacon(sent, sizeof sent);
  }
  rf_share_frame(proven);
}

/* Online went off: the name comes again with the next proof. */
void rf_link_off(void) {
  on = known = proven = 0;
  rf_share_frame(0);
  if (state == CHECKING || state == ENTERING) state = OFFLINE;
}

/* A packet from the beacon. */
void rf_link_packet(const u8 *in, u32 size) {
  if (!data || size < RF_LINK_HEADER || *(const u32 *)in != RF_LINK_MAGIC) return;
  const u8 *body = in + RF_LINK_HEADER;
  switch (in[4]) {
  case CHALLENGE:
    /* Not an answer yet: the proof, or the KNOWN for it, can still be lost. */
    if (size >= RF_LINK_HEADER + NONCE_LEN && linked()) prove(body);
    return;
  case KNOWN:
    if (size < RF_LINK_HEADER + DISCORD_NAME) return;
    take_name(body);
    answered = proven = 1;
    return;
  case FORGET:
    answered = 1;
    if (size >= RF_LINK_HEADER + ID_LEN && linked()) {
      for (u32 k = 0; k < ID_LEN; k++) {
        if (body[k] != data->discord_id[k]) return;
      }
      for (u32 k = 0; k < ID_LEN; k++) data->discord_id[k] = data->discord_key[k] = 0;
      known = proven = data->share_hunts = 0;
    }
    return;
  case LINKED:
    /* Only the answer to a sequence this game just sent, late or not. */
    if ((state != CHECKING && state != NO_ANSWER) || size < RF_LINK_HEADER + ID_LEN + KEY_LEN + DISCORD_NAME) return;
    copy(data->discord_id, body, ID_LEN);
    copy(data->discord_key, body + ID_LEN, KEY_LEN);
    take_name(body + ID_LEN + KEY_LEN);
    /* A link starts with none shared, whoever it's to: /unlink may not have been heard of (FORGET). */
    data->share_hunts = 0;
    answered = proven = 1;
    state = DONE_LINKED;
    return;
  case WRONG:
    if (state != CHECKING || size < RF_LINK_HEADER + 1) return;
    pressed = 0;
    if (body[0]) {
      tries_left = body[0];
      state = ENTERING;
    } else {
      state = DONE_LOCKED;
    }
    return;
  default:
    rf_share_packet(in, size);
    return;
  }
}

void rf_link_init(void) {
  data = rf_save_data();
  on = known = proven = 0;
  state = CLOSED;
  if (rf_add_setting) rf_add_setting(&setting);
  rf_share_init(); /* its row, under this one */
}
