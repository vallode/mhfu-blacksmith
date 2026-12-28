/*
 * Away hunters (online.away, with online.play): a hunter whose player hasn't
 * touched a button or the stick for AWAY_AFTER frames has their name at half
 * brightness, with two small z's after it, on their name tag in Pokke Village
 * and in the Online Gathering Hall, on everyone's screen and their own. The
 * next press ends it. Only the pad counts: PPSSPP's own chat window, typed in
 * on the computer's keyboard, can't be seen from here. src/patches/away.ts finds the addresses below.
 *
 * Each disc times its own player. In the village it says so in the ghosts'
 * states (HEADING_AWAY, village-ghosts.c), and in the hall with a packet of
 * its own on the features' shared socket (net-share.c), broadcast to the
 * hall as the Wardrobe says looks: when it changes, and every SAY_EVERY frames
 * while away, for whoever joins (in the hall's quests too, where nothing shows
 * it: 8 bytes, and it's known at once as they come back). The server only
 * passes both on.
 *
 * The game's tag loop prints a name twice, a shadow and then the name in its
 * colour; hook 8 takes the second call, with the colour set, the unit slot in
 * $s2 and half the name's width in $s0. The colour is a number, looked up in the
 * printer's own table (PRINTER_COLOURS) as the text is drawn at the frame's end. The
 * game fills it to 31; the dimmed colours go past that, each made from the
 * live one, so Colour-blind mode's are dimmed too. The village's other
 * hunters aren't the loop's: village-ghosts.c prints their tags and calls
 * rf_away_colour and rf_away_mark itself.
 */
#include "away.h"
#include "net.h"
#include "rf-util.h"
#include "text-now.h"
#include "who.h"

/* Found per disc. */
extern const u8 rf_away_site[]; /* hook 8's site for the tag loop's print of the name */
/* village-ghosts.c's (weak: not in the blob, no village net): its net is up. */
__attribute__((weak)) u32 rf_ghost_online_now(void);

#define AWAY_AFTER 5400 /* frames (30 a second): 3 minutes */
/* The game's buttons: the pad's other bits (the wireless switch, the disc) aren't the player's. */
#define BUTTONS 0xf3f9
#define STICK_REST 0x80
#define STICK_WALK 0x28 /* from the middle: the game's own least for a walk. A worn stick rests nearer. */

#define AWAY_MAGIC 0x31594157 /* 'WAY1' */
#define SAY_EVERY 90 /* 3 s */
#define SAY_AGAIN 10 /* a change is said this many frames apart ... */
#define SAY_TIMES 3  /* ... this many times: real PSPs lose packets */
#define UNHEARD 300  /* an away hunter not heard for this long isn't known to be */
#define HEARD 16

#define DIM_FIRST 36          /* the dimmed ones: 36 to 45 */
/* A dimmed colour's place: the tags' colours (2, 5, 6, 7, 0x17 and 0x18) each have one of their own. */
#define DIM(colour) (DIM_FIRST + (colour) % 10)

struct away_packet {
  u32 magic;
  u32 away;
};

static u32 idle;
static u32 seen; /* rf_net_ready's */
static u32 said; /* what the hall was last told */
static u32 since; /* frames since */
static u32 again; /* times the last change is still to be said */
static struct {
  u8 mac[6];
  u16 left; /* frames until it's forgotten; 0 for a free place */
} heard[HEARD];

u32 rf_away_now(void) { return idle >= AWAY_AFTER; }

static u32 stick_over(const u8 *ctrl) {
  const s32 x = ctrl[CTRL_STICK_X] - STICK_REST, y = ctrl[CTRL_STICK_Y] - STICK_REST;
  return x * x + y * y >= STICK_WALK * STICK_WALK;
}

static void hear(const u8 *mac, u32 away) {
  u32 slot = HEARD;
  for (u32 k = 0; k < HEARD; k++) {
    if (heard[k].left && rf_same(heard[k].mac, mac, 6)) {
      heard[k].left = away ? UNHEARD : 0;
      return;
    }
    if (!heard[k].left) slot = k;
  }
  if (!away || slot == HEARD) return;
  for (u32 b = 0; b < 6; b++) heard[slot].mac[b] = mac[b];
  heard[slot].left = UNHEARD;
}

/* The hall's: says this player's state, and takes the others'. */
static void hall(void) {
  const u32 ready = rf_net_up() ? rf_net_ready(&seen) : 0;
  if (ready != 1) { /* offline, or another hall: nobody has been told, nobody heard */
    said = since = again = 0;
    for (u32 k = 0; k < HEARD; k++) heard[k].left = 0;
  }
  if (!ready) return;
  for (u32 k = 0; k < HEARD; k++)
    if (heard[k].left) heard[k].left--;
  since++;
  const u32 away = rf_away_now();
  if (away != said) {
    said = away;
    again = SAY_TIMES;
    since = SAY_EVERY;
  }
  if (since >= (again ? SAY_AGAIN : SAY_EVERY) && (again || away)) {
    static const u8 everyone[6] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
    static struct away_packet out; /* static: the pad hook runs on the game's stack */
    out.magic = AWAY_MAGIC;
    out.away = away;
    rf_net_send(rf_net_sock, everyone, NET_PORT_SHARED, &out, sizeof out);
    since = 0;
    if (again) again--;
  }
  for (const struct rf_net_packet *p = rf_net_next(0); p; p = rf_net_next(p)) {
    if (p->length != sizeof(struct away_packet) || p->data[0] != AWAY_MAGIC) continue;
    if (!rf_same(p->mac, rf_net_own_mac, 6)) hear(p->mac, p->data[1]);
  }
}

static void pad(u8 *ctrl) {
  if ((*(const u32 *)(ctrl + CTRL_BUTTONS) & BUTTONS) || stick_over(ctrl))
    idle = 0;
  else if (idle < AWAY_AFTER)
    idle++;
  hall();
}

u32 rf_away_colour(u8 *printer, u32 colour) {
  u32 *table = (u32 *)(printer + PRINTER_COLOURS);
  table[DIM(colour)] = table[colour] >> 1 & 0x7f7f7f;
  return DIM(colour);
}

/* A z `size` across: its top and bottom, and the slant between. */
static void letter(u32 hud, s32 x, s32 y, s32 size, u32 grey) {
  rf_call9(rf_fill, hud, (u32)x, (u32)y, (u32)size, 1, grey, grey, grey, 0xff);
  for (s32 k = 1; k < size - 1; k++)
    rf_call9(rf_fill, hud, (u32)(x + size - 1 - k), (u32)(y + k), 1, 1, grey, grey, grey, 0xff);
  rf_call9(rf_fill, hud, (u32)x, (u32)(y + size - 1), (u32)size, 1, grey, grey, grey, 0xff);
}

void rf_away_mark(u8 *printer, s32 x, s32 y, u32 glyph_w) {
  rf_text_now(printer); /* over the names of the hunters behind */
  /* The fill reads nothing of its HUD but the layer byte (test/hunter-marks.test.ts checks each disc's). */
  static u8 layer;
  layer = (u8)(HUD_LAYER_FIRST + printer[PRINTER_LAYER]);
  const u32 hud = (u32)&layer - HUD_LAYER;
  const u32 whole = glyph_w >= 14; /* a far hunter's small tag has one z */
  for (s32 shadow = 1; shadow >= 0; shadow--) {
    const u32 grey = shadow ? 0x08 : 0xe0;
    letter(hud, x + 2 + shadow, y + (whole ? 2 : 0) + shadow, 4, grey);
    if (whole) letter(hud, x + 7 + shadow, y - 3 + shadow, 5, grey);
  }
}

/* Whether the hunter in unit slot `slot` is away: the local one, or in the hall one heard to be. */
static u32 away_in(u32 slot) {
  const u32 in_hall = rf_net_up();
  if (!in_hall && !(rf_ghost_online_now && rf_ghost_online_now())) return 0;
  const u8 *mac = rf_who_mac(rf_who_unit(slot), rf_net_own_mac);
  if (mac == rf_net_own_mac) return rf_away_now();
  for (u32 k = 0; mac && in_hall && k < HEARD; k++)
    if (heard[k].left && rf_same(heard[k].mac, mac, 6)) return 1;
  return 0;
}

static void tag(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  /* Handled: a village ghosts' template, which has no tag. */
  if (m->handled || m->site != (u32)rf_away_site || !away_in(m->s2)) return;
  u8 *printer = (u8 *)m->args[0];
  printer[PRINTER_COLOUR] = (u8)rf_away_colour(printer, printer[PRINTER_COLOUR]);
  rf_away_mark(printer, (s16)m->args[1] + 2 * (s16)(u32)m->s0, (s16)m->args[2], printer[PRINTER_GLYPH_W]);
}

void rf_away_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  idle = 0;
  rf_on(RF_HOOK_PAD, pad);
}

/* The tag apart, as its place among the callbacks is another (blob/inits.h). */
void rf_away_tag_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, tag);
}
