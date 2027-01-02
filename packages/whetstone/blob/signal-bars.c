/*
 * Signal bars (online.signal, with online.play): in an online quest, each
 * hunter's connection as three bars in place of the weapon icon on their name
 * plate: the local hunter's own to Whetstone's server, and the party's all the
 * way from this disc to theirs.
 * src/patches/signal-bars.ts finds the addresses below and hands hook 8 the
 * plate's call to that icon, `sprite(hud, x, y, r, g, b, sprite, 0)`, which
 * hunter-marks.c takes too: the two share it and its site. The bars come
 * first (blob/inits.h), and while they're switched on hunter-marks.c draws no
 * mark on any plate (rf_signal_on), so a party's plates never mix the two. The space past the plate is the
 * game's: its icons for a monster after the hunter and a Comrade's state.
 *
 * The round trip is the disc's own (apps/adhoc-server/src/signal.ts): while
 * the game is online it sends PING to the beacon every PING_EVERY frames from
 * the features' shared socket (net-share.c), with the microsecond clock's stamp and its last
 * round trip; the server answers at once with PINGS, the stamp back and the
 * round trip each of the hall's other members last told, by MAC. The answer
 * is read on the next frame, so a round trip is up to a frame (33 ms) long.
 * To a member it's this disc's own round trip and theirs, which the server
 * adds the way between two linked servers to.
 *
 * Green and yellow are how far apart two hunters are, red that a hunt may be in
 * trouble: very far, or unsteady. Distance alone does a hunt little harm: of 4,341 online hunts
 * (23 December 2026 to 2 January 2027) those 250 to 569 ms apart were cut off
 * about as rarely as the near ones, though more failed on faints. An unsteady connection does: one in
 * eight of those was cut off. So each disc watches its own, and while it's
 * unsteady says so in the round trip it tells, in a bit that discs from before
 * this take for a very long one, red too.
 *
 * Its packets are looked for only while an answer is due. Switching the bars
 * off only hides them on this screen: the PINGs go on, for the others'.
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

#define NONE RF_PING_NONE
#define MEMBERS_MAX 15
#define ENTRY 8
#define PING_EVERY 30  /* frames (30 a second) between PINGs: 1 s */
#define LOST_AFTER 150 /* frames with no answer before the hunter's own shows lost: 5 s */
#define TOO_OLD_US 5000000 /* an answer to a PING older than this isn't a round trip */

/* An unsteady connection: LATE_MOST or more of the last WATCHED PINGs answered late or not in time. */
#define WATCHED 0xffff   /* a bit each: 16, some 16 s */
#define LATE_MOST 3
#define LATE_BY 150      /* ms past the smoothed round trip */
#define MISSED_US 900000 /* no answer by the next PING, a second on */
#define UNSTEADY 0x8000  /* in a told round trip (signal.ts) */
#define TOLD_MOST 0x7000 /* ms: room for the way between servers under it */

/* The bars: where, from the icon's top left, and how many lit by round trip. */
#define BARS_RIGHT 0
#define BARS_DOWN 2 /* the icon's ring's top row */
#define THREE_UNDER 150  /* all three lit, green */
#define TWO_UNDER 300    /* two, green */
#define YELLOW_UNDER 450 /* one, yellow; past it, or unsteady, one, red */

/* Whether the bars are on: the START menu's choice, or the disc's until there is one. */
static u32 chosen(void) {
  const struct rf_save_data *d = rf_save_data();
  const u8 c = d ? d->signal_bars : 0;
  return c && c <= 2 ? c - 1u : (u32)rf_signal_mode - 1u;
}

/* The same, for hunter-marks.c: no marks on the plates while they are. */
u32 rf_signal_on(void) { return chosen(); }

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

static u32 seen; /* rf_net_ready's */
static u32 frames;
static const u8 beacon[6] = RF_BEACON_BSSID;
__attribute__((weak)) u32 rf_online_lan(void);
static u32 rtt;      /* ms, smoothed, or NONE */
static u32 heard_at; /* `frames` at the last answer */
static u32 awaiting; /* a PING is unanswered */
static u32 pinged_at; /* its stamp */
static u32 late;     /* the last PINGs, the newest in bit 0: 1 answered late or not in time */
static u32 was_late; /* an answer since the last PING was */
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

/* Whether too many of the last PINGs were late. */
static u32 unsteady(void) {
  u32 n = 0;
  for (u32 bits = late; bits; bits &= bits - 1) n++;
  return n >= LATE_MOST;
}

/* The hunter's own round trip as it's told and drawn, or NONE. */
static u32 own(void) {
  if (rtt == NONE) return NONE;
  return (rtt < TOLD_MOST ? rtt : TOLD_MOST) | (unsteady() ? UNSTEADY : 0);
}

static void ping(void) {
  static u32 out[(RF_LINK_HEADER + 8) / 4]; /* static: the pad hook's stack is the game's */
  rf_link_header((u8 *)out, RF_PING);
  const u32 now = sceKernelGetSystemTimeLow();
  late = (late << 1 | (was_late || (awaiting && now - pinged_at >= MISSED_US))) & WATCHED;
  was_late = 0;
  pinged_at = now;
  out[2] = now;
  out[3] = own(); /* and two zero bytes */
  rf_net_send(rf_net_sock, beacon, NET_PORT_SHARED, out, sizeof out);
}

/* PINGS: the round trip, and the members' as they told them. */
static void answered(const u8 *in, u32 length) {
  const u32 took = sceKernelGetSystemTimeLow() - *(const u32 *)(in + RF_LINK_HEADER);
  const u32 count = in[RF_LINK_HEADER + 4];
  if (took > TOO_OLD_US || count > MEMBERS_MAX || length < RF_LINK_HEADER + 8 + count * ENTRY) return;
  const u32 ms = took / 1000;
  if (rtt != NONE && ms > rtt + LATE_BY) was_late = 1;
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

/*
 * Each frame online: a PING every PING_EVERY frames, and the answers. With
 * the bars switched off too: the others' screens show this hunter's.
 */
static void tick(u8 *ctrl) {
  (void)ctrl;
  const u32 ready = rf_net_up() && !(rf_online_lan && rf_online_lan()) ? rf_net_ready(&seen) : 0;
  if (!ready) {
    forget();
    late = was_late = awaiting = 0;
    return;
  }
  frames++;
  if (ready == 2) heard_at = frames = awaiting = 0; /* a new socket: a PING at once */
  if (frames % PING_EVERY == 0) {
    ping();
    awaiting = 1;
  }
  if (frames - heard_at > LOST_AFTER) forget(); /* lost: the members' too, as nothing says how they are */
  if (!awaiting) return;
  for (const struct rf_net_packet *p = rf_net_next(0); p; p = rf_net_next(p)) {
    const u8 *in = (const u8 *)p->data;
    if (!rf_same(p->mac, beacon, 6) || p->length < RF_LINK_HEADER + 8 || p->data[0] != RF_LINK_MAGIC ||
        in[4] != RF_PINGS)
      continue;
    answered(in, p->length);
  }
}

/* Bars lit (0 to 3) and their colour for a round trip in ms, UNSTEADY or not; NONE lights none. */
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
  if (m->handled || m->site != (u32)rf_signal_site || rf_net_sock < 0 || !seen || !chosen()) return;
  if (rf_online_lan && rf_online_lan()) return; /* nobody to answer, though the first PINGs went before the scan said so */
  const u8 *mac = rf_who_mac(rf_who_plate_unit((u32)m->s0), rf_net_own_mac);
  if (!mac) return;
  u32 ms = own();
  if (mac != rf_net_own_mac) {
    u32 k = 0;
    while (k < nmembers && !rf_same(members[k].mac, mac, 6)) k++;
    if (k == nmembers) return; /* not listed: no bars */
    ms = members[k].ms;
    if (ms != NONE && rtt != NONE) ms += rtt; /* this disc's way too, not its unsteadiness: its own plate has that */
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
    "Show party connection\nstrength. Green: good.\nYellow: far, some delay.\nRed: very far or unsteady,\nexpect trouble.",
    names,
    2,
    chosen,
    set,
    RF_GROUP_ONLINE,
    .kind = RF_ROW_SWITCH,
};

void rf_signal_bars_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  forget();
  if (rf_add_setting) rf_add_setting(&setting);
  rf_on(RF_HOOK_MENU, plate);
  rf_on(RF_HOOK_PAD, tick);
}
