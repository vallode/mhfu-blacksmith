/*
 * The game's ad hoc network as the online features use it: whether it's up,
 * and a PDP socket of a feature's own beside the game's, on a port to itself
 * (NET_PORT_*).
 *
 * The externs are the same for every feature on a disc, found by
 * src/patches/village-ghosts.ts (netExterns); all 0 with online play off, so
 * a feature that goes in without it has an extern of its own to say whether
 * it may talk.
 */
#ifndef RF_NET_H
#define RF_NET_H
#include "rf.h"

extern u8 *const rf_net_state[];  /* the global holding the network state */
extern const u8 rf_net_online[];  /* its online word's offset, a number: EU and US 0xF7A57C, JP 0xF7A3BC */
extern u8 rf_net_link[];          /* the game's net code's state: NET_PHASE, NET_PROGRESS */
extern const u8 rf_net_ether[];   /* sceNetGetLocalEtherAddr */
extern const u8 rf_net_pdp_create[];
extern const u8 rf_net_pdp_delete[];
extern const u8 rf_net_pdp_send[];
extern const u8 rf_net_pdp_recv[];

/*
 * The features' ports (the game's are 10000, 20000 and 20001). The ad hoc
 * server tells a PPSSPP's port offset from the ports it has open, so a new one
 * also goes in GAME_PORTS, apps/adhoc-server/src/ports.ts.
 */
#define NET_PORT_GHOSTS 20100
#define NET_PORT_LOOKS 20102  /* the Wardrobe's */
#define NET_PORT_MARKS 20103
#define NET_PORT_EVENTS 20104
#define NET_PORT_PACTS 20105
#define NET_PORT_GEAR 20106   /* hall equipment's */
#define NET_PORT_STATS 20107  /* hunt statistics' */
#define NET_PORT_SIGNAL 20108 /* signal bars' */

/* The net code's state. */
#define NET_PHASE 0
#define NET_PHASE_UP 1
#define NET_PHASE_DOWN 2 /* going down */
#define NET_PROGRESS 5   /* how far it's up: 1 net, 2 ad hoc, 3 adhocctl, 4 its handler */
#define NET_PROGRESS_ALL 4

#define NET_WOULD_BLOCK ((s32)0x80410709) /* a receive with nothing waiting */

/* Whether the game is online (the Online Gathering Hall and its quests), from the network state, not 0. */
#define NET_ONLINE(state) (*(const u32 *)((state) + (u32)rf_net_online) & 1)

/*
 * Online, and the game's ad hoc net all up. A hall's net goes down and up
 * again while the online bit stays set (leaving a hall for the list of halls:
 * the phase goes to 2, then the game terms ad hoc and brings it up again), and
 * a socket made before that is gone; the phase leaves NET_PHASE_UP before the
 * game terms anything, so a feature that closes its socket when this is 0
 * closes it in time.
 */
static inline int rf_net_up(void) {
  const u8 *state = *rf_net_state;
  return state && NET_ONLINE(state) && rf_net_link[NET_PHASE] == NET_PHASE_UP &&
         rf_net_link[NET_PROGRESS] == NET_PROGRESS_ALL;
}

/* Opens a PDP socket on `port`, this console's MAC into `own_mac`; below 0 if it can't. */
static inline s32 rf_net_open(u8 *own_mac, u32 port, u32 buffer) {
  ((s32(*)(u8 *))rf_net_ether)(own_mac);
  return ((s32(*)(const u8 *, u32, u32, u32))rf_net_pdp_create)(own_mac, port, buffer, 0);
}

/*
 * Closes `sock` if it's open; -1, for the caller to keep in its place. (Not
 * by address: the compiler then no longer knows the caller's static as its own.)
 */
static inline s32 rf_net_close(s32 sock) {
  if (sock >= 0) ((s32(*)(s32, u32))rf_net_pdp_delete)(sock, 0);
  return -1;
}

/* Sends to `mac` without waiting. `data` is static: the pad hook runs on the game's stack. */
static inline void rf_net_send(s32 sock, const u8 *mac, u32 port, const void *data, u32 bytes) {
  rf_call8(rf_net_pdp_send, (u32)sock, (u32)mac, port, (u32)data, bytes, 0, 1, 0);
}

/*
 * A packet that's waiting, into `data`, with who sent it in `mac` and `port`. `*length`
 * is the room, then the packet's size: give it more room than the longest
 * packet, so a longer one doesn't stick in the queue. NET_WOULD_BLOCK with
 * none waiting; else below 0 when the socket is gone.
 */
static inline s32 rf_net_receive(s32 sock, u8 *mac, u16 *port, void *data, s32 *length) {
  return (s32)rf_call8(rf_net_pdp_recv, (u32)sock, (u32)mac, (u32)port, (u32)data, (u32)length, 0, 1,
                       0);
}

#endif
