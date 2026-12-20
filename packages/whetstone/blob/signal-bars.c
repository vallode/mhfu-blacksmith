/*
 * Signal bars (online.signal, with online.play): in an online quest, each
 * hunter's connection to Whetstone's server as three bars in place of the
 * weapon icon on their name plate, the local hunter's own and the party's.
 * src/patches/signal-bars.ts finds the addresses below and hands hook 8 the
 * plate's call to that icon, `sprite(hud, x, y, r, g, b, sprite, 0)`, which
 * hunter-marks.c takes too: the two share it and its site. The bars come
 * first (blob/inits.h), and a call they draw on is handled, so a mark shows
 * on a plate only where there are no bars. The space past the plate is the
 * game's: its icons for a monster after the hunter and a Comrade's state.
 *
 * The round trip is the disc's own (apps/adhoc-server/src/signal.ts): while
 * the game is online it sends PING to the beacon every PING_EVERY frames from
 * a PDP socket of its own, with the microsecond clock's stamp and its last
 * round trip; the server answers at once with PINGS, the stamp back and the
 * round trip each of the hall's other members last told, by MAC. The answer
 * is read on the next frame, so a round trip is up to a frame (33 ms) long.
 * The socket is read only while an answer is due.
 *
 * A plate's hunter is who.h's, from `$s0`; a member the server doesn't
 * list (an older Whetstone, a Comrade) keeps the weapon icon.
 */
#include "beacon.h"
#include "net.h"
#include "who.h"
#include "rf-util.h"

/* Found per disc. */
extern const u8 rf_signal_site[]; /* hook 8's site for a quest name plate's icon */
extern const u8 rf_signal_mode[]; /* the disc's choice, + 1: 1 off, 2 on */
u32 sceKernelGetSystemTimeLow(void);

#define PING 23
#define PINGS 24
#define NONE 0xffff /* no round trip: none yet, or none lately */
#define MEMBERS_MAX 15
#define ENTRY 8
#define PING_EVERY 30  /* frames (30 a second) between PINGs: 1 s */
#define LOST_AFTER 150 /* frames with no answer before the hunter's own shows lost: 5 s */
#define OPEN_EVERY 30
#define SOCKET_BUFFER 0x400
#define READS 4
#define TOO_OLD_US 5000000 /* an answer to a PING older than this isn't a round trip */

/* The bars: where, from the icon's top left, and how many lit by round trip. */
#define BARS_RIGHT 0
#define BARS_DOWN 2 /* the icon's ring's top row */
#define THREE_UNDER 100 /* all three lit, green */
#define TWO_UNDER 180   /* two, green */
#define YELLOW_UNDER 300 /* one, yellow; past it one, red */

/* Whether the bars are on: the START menu's choice, or the disc's until there is one. */
static u32 chosen(void) {
  const struct rf_save_data *d = rf_save_data();
  const u8 c = d ? d->signal_bars : 0;
  return c && c <= 2 ? c - 1u : (u32)rf_signal_mode - 1u;
}

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

static s32 sock = -1;
static u32 frames;
static u8 own_mac[6];
static const u8 beacon[6] = RF_BEACON_BSSID;
static u32 rtt;      /* ms, smoothed, or NONE */
static u32 heard_at; /* `frames` at the last answer */
static u32 awaiting; /* a PING is unanswered */
static struct {
  u8 mac[6];
  u16 ms;
} members[MEMBERS_MAX];
static u32 nmembers;

/* Nothing known: the hunter's own round trip and the members'. */
static void forget(void) {
  rtt = NONE;
  nmembers = 0;
}

static void close_socket(void) {
  sock = rf_net_close(sock);
  forget();
}

static void ping(void) {
  static u32 out[(RF_LINK_HEADER + 8) / 4]; /* static: the pad hook's stack is the game's */
  rf_link_header((u8 *)out, PING);
  out[2] = sceKernelGetSystemTimeLow();
  out[3] = rtt; /* and two zero bytes */
  rf_net_send(sock, beacon, NET_PORT_SIGNAL, out, sizeof out);
}

/* PINGS: the round trip, and the members' as they told them. */
static void answered(const u8 *in, u32 length) {
  const u32 took = sceKernelGetSystemTimeLow() - *(const u32 *)(in + RF_LINK_HEADER);
  const u32 count = in[RF_LINK_HEADER + 4];
  if (took > TOO_OLD_US || count > MEMBERS_MAX || length < RF_LINK_HEADER + 8 + count * ENTRY) return;
  const u32 ms = took / 1000;
  rtt = rtt == NONE ? ms : (rtt * 3 + ms) / 4;
  heard_at = frames;
  awaiting = 0;
  const u8 *e = in + RF_LINK_HEADER + 8;
  for (u32 k = 0; k < count; k++, e += ENTRY) {
    for (u32 b = 0; b < 6; b++) members[k].mac[b] = e[b];
    members[k].ms = (u16)(e[6] | e[7] << 8);
  }
  nmembers = count;
}

/* Each frame online: a PING every PING_EVERY frames, and the answers. */
static void tick(u8 *ctrl) {
  (void)ctrl;
  if (!rf_net_up() || !chosen()) {
    if (sock >= 0) close_socket();
    return;
  }
  frames++;
  if (sock < 0) {
    if (frames % OPEN_EVERY) return;
    sock = rf_net_open(own_mac, NET_PORT_SIGNAL, SOCKET_BUFFER);
    if (sock < 0) return;
    heard_at = frames = 0; /* a PING at once */
  }
  if (frames % PING_EVERY == 0) {
    ping();
    awaiting = 1;
  }
  if (frames - heard_at > LOST_AFTER) forget(); /* lost: the members' too, as nothing says how they are */
  if (!awaiting) return;
  static u32 inbox[(RF_LINK_HEADER + 8 + MEMBERS_MAX * ENTRY) / 4 + 8];
  for (u32 n = 0; n < READS; n++) {
    u8 mac[6];
    u16 port;
    s32 length = sizeof inbox;
    const s32 r = rf_net_receive(sock, mac, &port, inbox, &length);
    if (r == NET_WOULD_BLOCK) break;
    if (r < 0) {
      close_socket(); /* gone: opened again later */
      break;
    }
    const u8 *in = (const u8 *)inbox;
    if (!rf_same(mac, beacon, 6) || length < RF_LINK_HEADER + 8 || inbox[0] != RF_LINK_MAGIC ||
        in[4] != PINGS)
      continue;
    answered(in, (u32)length);
  }
}

/* Bars lit (0 to 3) and their colour for a round trip in ms; NONE lights none. */
static u32 lit_for(u32 ms, u32 *rgb) {
  if (ms >= NONE) return 0;
  *rgb = ms < TWO_UNDER ? 0x6cd84c : ms < YELLOW_UNDER ? 0xf0c830 : 0xe84030;
  return ms < THREE_UNDER ? 3 : ms < TWO_UNDER ? 2 : 1;
}

static void fill(u32 hud, s32 x, s32 y, u32 w, u32 h, u32 rgb) {
  rf_call9(rf_fill, hud, (u32)x & 0xffff, (u32)y & 0xffff, w, h, rgb >> 16, (rgb >> 8) & 0xff,
           rgb & 0xff, 0xff);
}

/*
 * Three bars rising to the right, 13 x 12 with (x, y) the top left: each
 * 3 wide in a dark outline with rounded corners, a lighter top row, the
 * first `lit` in `rgb` and the rest grey.
 */
static void bars(u32 hud, s32 x, s32 y, u32 lit, u32 rgb) {
  static const u8 tops[3] = {6, 3, 0};
  const u32 light = ((rgb >> 1) & 0x7f7f7f) + 0x808080; /* halfway to white */
  for (u32 k = 0; k < 3; k++) {
    const s32 bx = x + (s32)k * 4, top = y + tops[k], depth = 10 - tops[k];
    fill(hud, bx + 1, top, 3, 1, 0x141414);
    fill(hud, bx, top + 1, 1, (u32)depth, 0x141414);
    fill(hud, bx + 1, y + 11, 3, 1, 0x141414);
    fill(hud, bx + 1, top + 1, 3, 1, k < lit ? light : 0x5d5d5d);
    fill(hud, bx + 1, top + 2, 3, (u32)depth - 1, k < lit ? rgb : 0x494949);
  }
  fill(hud, x + 12, y + 1, 1, 10, 0x141414);
}

/* A quest name plate's icon: its hunter's bars in its place, or the icon if there are none. */
static void plate(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || m->site != (u32)rf_signal_site || sock < 0 || !chosen()) return;
  const u8 *mac = rf_who_mac(rf_who_plate_unit((u32)m->s0), own_mac);
  if (!mac) return;
  u32 ms = rtt;
  if (mac != own_mac) {
    u32 k = 0;
    while (k < nmembers && !rf_same(members[k].mac, mac, 6)) k++;
    if (k == nmembers) return; /* not listed: no bars */
    ms = members[k].ms;
  }
  u32 rgb = 0;
  const u32 lit = lit_for(ms, &rgb);
  bars(m->args[0], (s16)m->args[1] + BARS_RIGHT, (s16)m->args[2] + BARS_DOWN, lit, rgb);
  m->handled = 1;
  m->result = 0;
}

static void set(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < 2) d->signal_bars = (u8)(choice + 1);
}

static const char *const names[2] = {"OFF", "ON"};
static const struct rf_setting setting = {
    "Signal bars",
    "In an online quest, three\nbars on each hunter's\nname plate show their\nconnection to the server.",
    names,
    2,
    chosen,
    set,
    RF_GROUP_ONLINE,
};

void rf_signal_bars_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  forget();
  if (rf_add_setting) rf_add_setting(&setting);
  rf_on(RF_HOOK_MENU, plate);
  rf_on(RF_HOOK_PAD, tick);
}
