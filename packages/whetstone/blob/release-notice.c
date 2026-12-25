/*
 * New release notices (part of the Online setting, online.play): when a
 * newer Whetstone than this disc's is out, the welcome window's place in
 * town (intro.c) says so, and where to update the disc.
 *
 * Each time Online comes on, this names the disc's version (rf_version) to
 * the beacon in a RELEASE_ASK, a few times at first and then every few
 * minutes while it stays on. The server knows the releases from the Whetstone
 * site, and answers only when a newer one is out
 * (apps/adhoc-server/src/releases.ts): with RELEASE, the newest version.
 * intro.c asks rf_release_newer() for it each frame it could open, and shows
 * each newer version once a session.
 *
 * The packets go over the village ghosts' PDP socket (village-ghosts.c) to
 * the beacon's MAC, as link.c's do (beacon.h, "A link packet").
 */
#include "beacon.h"
#include "rf.h"

/* village-ghosts.c's. */
u32 rf_ghost_to_beacon(const void *data, u32 size);
/* data: Whetstone's version, "2026.12.01" (menu.ts). */
extern const char rf_version[];

#define RELEASE_ASK 21
#define RELEASE 22
#define VERSION_LEN 16

/* RELEASE_ASK goes out this many frames after Online comes on, again at each
 * later mark, then every ASK_EVERY frames (about 5 minutes) for a release that
 * goes out mid-session, after one already heard too: the server says nothing to
 * a disc that's up to date. */
static const u16 ask_at[] = {90, 300, 900};
#define ASK_EVERY 9000

static u32 frames; /* while Online is on */
static u32 on;     /* Online was on at the last frame */
static u32 asks;   /* RELEASE_ASKs sent since it came on */
/* RELEASEs of a new version heard this session: intro.c shows each once. */
static u32 heard;
static char newest[VERSION_LEN + 1];

static void ask(void) {
  static u32 out[(RF_LINK_HEADER + VERSION_LEN) / 4]; /* static: the pad hook's stack is the game's */
  u8 *p = (u8 *)out;
  rf_link_header(p, RELEASE_ASK);
  u32 k = 0;
  for (; k < VERSION_LEN && rf_version[k]; k++) p[RF_LINK_HEADER + k] = (u8)rf_version[k];
  for (; k < VERSION_LEN; k++) p[RF_LINK_HEADER + k] = 0;
  rf_ghost_to_beacon(out, sizeof out);
}

/* Each frame Online is on (village-ghosts.c), before its packets are read. */
void rf_release_frame(void) {
  if (!on) {
    on = 1;
    frames = asks = 0;
  }
  frames++;
  const u32 marks = sizeof ask_at / sizeof *ask_at;
  const u32 due = asks < marks ? frames == ask_at[asks] : frames % ASK_EVERY == 0;
  if (due) {
    ask();
    asks++;
  }
}

/* Online went off: the next time it comes on, the marks start over. */
void rf_release_off(void) { on = 0; }

/* A packet from the beacon (village-ghosts.c): a RELEASE is taken, anything else passed over. */
void rf_release_packet(const u8 *in, u32 size) {
  if (size < RF_LINK_HEADER + VERSION_LEN || *(const u32 *)in != RF_LINK_MAGIC || in[4] != RELEASE) return;
  const u8 *body = in + RF_LINK_HEADER;
  /* Only digits and dots, so it prints as it is: no colour codes. */
  u32 length = 0;
  while (length < VERSION_LEN && body[length]) {
    const u8 c = body[length];
    if (c != '.' && (c < '0' || c > '9')) return;
    length++;
  }
  if (!length) return;
  u32 same = newest[length] == 0;
  for (u32 k = 0; k < length; k++) same &= newest[k] == (char)body[k];
  if (same) return;
  for (u32 k = 0; k < length; k++) newest[k] = (char)body[k];
  newest[length] = 0;
  heard++;
}

/*
 * intro.c's: the newest release, when the server said one newer than this
 * disc's is out, else 0; and in `count`, how many new versions it has heard.
 */
const char *rf_release_newer(u32 *count) {
  *count = heard;
  return heard ? newest : 0;
}
