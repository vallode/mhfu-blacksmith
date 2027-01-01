/*
 * The online features' one PDP socket (net.h's rf_net_sock), on
 * NET_PORT_SHARED: Wardrobe looks, hall equipment, hunt statistics, hunter
 * marks, event quests, pact votes and Soullink, elites, signal bars, away hunters, languages, hunters on time, and
 * the list of halls opened in one. Linked
 * with any of them (each patch lists this object; the link keeps one).
 *
 * In PPSSPP's relay mode, making a PDP socket connects it to the relay
 * server then and there, on the emulator's thread: the game stops for a
 * round trip to the server or more. The game's net goes down and up again
 * around the hall's quests, and the features each had a socket of their
 * own, so the hall came back with a hitch for each. Now it's one.
 *
 * Open while the game's net is up (the hall and its quests). In the village
 * it's the ghosts' own socket, if hunter marks asks for that (rf_net_village),
 * so going online there opens one, not two: they read it, and hand on what the
 * server's beacon says (rf_net_put). What came in is read once a frame, first
 * of the pad callbacks (blob/inits.h), and each feature goes through it with
 * rf_net_next in its own, after the ghosts'.
 */
#include "net.h"

/*
 * 0 with online play off, as every net extern is (src/patches/village-ghosts.ts,
 * netExterns): hunt statistics and hall equipment still link this then.
 */
extern const u8 rf_net_pdp_create[] __attribute__((weak));

/* village-ghosts.c's (weak: not in the blob, no village net): its socket while its net is on, else below 0. */
__attribute__((weak)) s32 rf_ghost_socket(void);

#define OPEN_EVERY 30 /* frames between tries to open it: 1 s */
#define BUFFER 0x4000 /* the socket's: what the features had between them, about */
#define READS 48      /* packets read a frame, at most */
/*
 * The longest packet a feature takes, past an event quest's part (1,040
 * bytes). A longer one (a later release's, say) is read and dropped.
 */
#define LONGEST 1088
#define FRAME_BYTES 0x1400 /* the frame's packets */
/*
 * A packet longer than the room offered: it stays first in the queue, and its
 * length comes back (0x8040, not 0x8041: PPSSPP's ErrorCodes.h).
 */
#define NOT_ENOUGH_SPACE ((s32)0x80400706)

enum { NOWHERE, HALL, VILLAGE };

s32 rf_net_sock = -1;
u32 rf_net_opened;
u8 rf_net_own_mac[6];
u8 rf_net_village;

static u32 where_open; /* where it's open, or wants to be */
static u32 frames;
static u32 used; /* bytes of `frame` this frame's packets take */
static u32 frame[FRAME_BYTES / 4];

static u32 where(void) {
  if (rf_net_up()) return HALL;
  if (rf_net_village && rf_ghost_socket && rf_ghost_socket() >= 0) return VILLAGE;
  return NOWHERE;
}

static u32 room(const struct rf_net_packet *p) { return sizeof *p + ((p->length + 3u) & ~3u); }

const struct rf_net_packet *rf_net_next(const struct rf_net_packet *after) {
  const u32 at = after ? (u32)((const u8 *)after - (const u8 *)frame) + room(after) : 0;
  return at < used ? (const struct rf_net_packet *)((const u8 *)frame + at) : 0;
}

/* Not the ghosts', which is theirs to close. */
static void shut(void) { rf_net_sock = where_open == VILLAGE ? -1 : rf_net_close(rf_net_sock); }

void rf_net_put(const u8 *mac, const void *data, u32 length) {
  struct rf_net_packet *p = (struct rf_net_packet *)((u8 *)frame + used);
  if (where_open != VILLAGE || rf_net_sock < 0 || length > LONGEST) return;
  if (used + sizeof *p + ((length + 3) & ~3u) > FRAME_BYTES) return;
  for (u32 k = 0; k < sizeof p->mac; k++) p->mac[k] = mac[k];
  for (u32 k = 0; k < length; k++) ((u8 *)p->data)[k] = ((const u8 *)data)[k];
  p->length = (u16)length;
  used += room(p);
}

static void pad(u8 *ctrl) {
  (void)ctrl;
  used = 0;
  const u32 now = where();
  if (now != where_open) {
    shut();
    where_open = now;
    frames = 0; /* opened at once */
  }
  if (now == NOWHERE) return;
  if (now == VILLAGE) {
    const s32 ghosts = rf_ghost_socket();
    if (ghosts == rf_net_sock) return;
    rf_net_sock = ghosts;
    ((s32(*)(u8 *))rf_net_ether)(rf_net_own_mac);
    rf_net_opened++;
    return;
  }
  if (rf_net_sock < 0) {
    if (frames++ % OPEN_EVERY) return;
    rf_net_sock = rf_net_open(rf_net_own_mac, NET_PORT_SHARED, BUFFER);
    if (rf_net_sock < 0) return;
    rf_net_opened++;
  }
  for (u32 n = 0; n < READS && FRAME_BYTES - used > sizeof(struct rf_net_packet); n++) {
    struct rf_net_packet *p = (struct rf_net_packet *)((u8 *)frame + used);
    u16 port;
    s32 length = (s32)(FRAME_BYTES - used - sizeof *p); /* all that's left, so a long one can be dropped */
    const s32 r = rf_net_receive(rf_net_sock, p->mac, &port, p->data, &length);
    if (r == NET_WOULD_BLOCK) break;
    if (r == NOT_ENOUGH_SPACE && used) break; /* read next frame, with the whole frame's room */
    if (r < 0 || length < 0) {
      /* Gone, or a packet longer than the frame stuck first in the queue: opened again later, empty. */
      shut();
      used = 0;
      break;
    }
    if (length > LONGEST) continue; /* no feature's: off the queue, and dropped */
    p->length = (u16)length;
    used += room(p);
  }
}

void rf_net_share_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  if (rf_net_pdp_create) rf_on(RF_HOOK_PAD, pad);
}
