/*
 * Lost relay: the game no longer stands still when a packet can't be sent.
 * docs/online-play.md; src/patches/net-send.ts finds the call.
 *
 * The game sends its datagrams with one sceNetAdhocPdpSend, which waits until each
 * is gone, with no limit. While PPSSPP's packet relay is gone and its login isn't,
 * that never ends, and the whole game waits with it; after 15 seconds PPSSPP gives the
 * relay up, so it never plays on.
 *
 * This makes the call with a limit. Once a send has run into it the relay is lost: the
 * game is told that packet didn't go, and the next ones aren't tried, but for one a second,
 * until one goes at once. PPSSPP 2.0 says 0 for a broadcast whatever became of it, so how
 * long it took is what tells: it's timed on the game's clock, and goes on past the limit only
 * if it didn't go. Both of the game's senders only broadcast, each on a socket of its own,
 * which PPSSPP gives a connection of its own:
 * - The hall's (EU 0x088ADC58, port 10000, in its quests too), whose packets are often said
 *   only once. It keeps one that didn't go in its queue, for a later frame, up to 7 KB of
 *   them; past that the newest are left out. PPSSPP sends one a copy at a time, so with its
 *   buffer full halfway through (megabytes), some may get it twice.
 * - A party's (0x088A79E4, port 20001), which doesn't look. Those are only the hunters' own
 *   movements in a quest, each making up for the last; hits, monsters, faints and the
 *   rest go over the links, in another routine.
 */
#include "net.h"
#include "rf.h"

extern const u8 rf_net_send_call[]; /* sceNetAdhocPdpSend, as the game calls it */
u32 sceKernelGetSystemTimeLow(void);

#define TIMED_OUT ((s32)0x80410715) /* what PPSSPP before 2.0 says of a broadcast that did */

/* Microseconds. PPSSPP's Minimum Timeout setting, 0 unless changed, may make them longer. */
#define LIMIT 250000     /* a hiccup, once */
#define TRY_LIMIT 10000  /* with the relay lost: a send that goes takes well under 1 ms */
#define TRY_EVERY 1000000

/* The call's sixth argument, in `more`: its timeout, the game's 0 being none. */
#define TIMEOUT 1

/* The hall's socket's and the party's, by their ports: 10000 and 20001. */
static struct {
  u32 lost;
  u32 tried; /* when the last send that was tried ended */
} sockets[2];

static void call(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || m->game != (const void *)rf_net_send_call) return;
  m->handled = 1;
  const u32 k = m->args[2] & 1, from = sceKernelGetSystemTimeLow();
  if (sockets[k].lost && from - sockets[k].tried < TRY_EVERY) {
    m->result = NET_WOULD_BLOCK;
    return;
  }
  /* It stands still once, not for each: the other's counts while it's still tried (not once its quest is over). */
  const u32 other = sockets[!k].lost && from - sockets[!k].tried < 2 * TRY_EVERY;
  const u32 limit = sockets[k].lost || other ? TRY_LIMIT : LIMIT;
  m->more[TIMEOUT] = limit;
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  sockets[k].tried = sceKernelGetSystemTimeLow();
  if (m->result == TIMED_OUT || sockets[k].tried - from >= limit) {
    sockets[k].lost = 1;
    m->result = NET_WOULD_BLOCK;
  } else if (m->result >= 0) {
    sockets[k].lost = 0;
  }
}

void rf_net_send_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, call);
}
