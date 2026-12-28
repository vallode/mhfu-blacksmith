/*
 * Who else is in the hall: what the ad hoc network says against what the
 * game's net session knows. Its patch spreads `findHallGroup(game)`
 * (src/patches/hall-group.ts) into its externs.
 */
#ifndef RF_HALL_GROUP_H
#define RF_HALL_GROUP_H
#include "rf.h"
#include "beacon.h"
#include "game.h"
#include "rf-util.h"

extern const u8 rf_group_peer_list[]; /* sceNetAdhocctlGetPeerList */
extern u8 rf_group_session[];         /* the net session's own members, this hunter too: NET_MEMBERS */

#define GROUP_MAC_BYTES 6

#define GROUP_PEERS 8 /* a hall's others and the beacon, with room to spare */
static u8 rf_group_peers[GROUP_PEERS * PEER_BYTES] __attribute__((aligned(4))); /* as last listed */
static const u8 rf_group_beacon[GROUP_MAC_BYTES] = RF_BEACON_BSSID;

/*
 * The others the ad hoc network lists in the hall's group so far, or -1 if it
 * can't be told, and whether that's all of them. The server lists its beacon
 * in a hall, after everyone there (apps/adhoc-server/src/hub.ts, `join`), so a
 * list with it is whole; one without it is still coming, a lost connection's
 * or another server's.
 */
static inline s32 rf_group_listed(u32 *whole) {
  s32 bytes = sizeof rf_group_peers;
  *whole = 0;
  if ((s32)rf_call8(rf_group_peer_list, (u32)&bytes, (u32)rf_group_peers, 0, 0, 0, 0, 0, 0) < 0) return -1;
  const s32 n = (bytes < (s32)sizeof rf_group_peers ? bytes : (s32)sizeof rf_group_peers) / PEER_BYTES;
  for (s32 k = 0; k < n; k++)
    if (rf_same(rf_group_peers + k * PEER_BYTES + PEER_MAC, rf_group_beacon, GROUP_MAC_BYTES)) {
      *whole = 1;
      return n - 1;
    }
  return n;
}

/* The others in the hall's group, or -1 while that can't be told. */
static inline s32 rf_group_others(void) {
  u32 whole;
  const s32 others = rf_group_listed(&whole);
  return whole ? others : -1;
}

/* The session's members, a bit each: those with a MAC. */
static inline u32 rf_group_known(void) {
  u32 known = 0;
  for (u32 m = 0; m < NET_MEMBERS; m++)
    for (u32 b = 0; b < GROUP_MAC_BYTES; b++)
      if (rf_group_session[m * NET_MEMBER_BYTES + b]) known |= 1 << m;
  return known;
}

static inline s32 rf_group_count(u32 members) {
  s32 n = 0;
  for (; members; members &= members - 1) n++;
  return n;
}

/*
 * Whether the session has everyone in the hall, this hunter too, or -1 while
 * who's there can't be told. By who they are: as one leaves and another joins,
 * the numbers can match with the newcomer still unknown.
 */
static inline s32 rf_group_met(void) {
  const s32 others = rf_group_others();
  if (others < 0) return -1;
  if (rf_group_count(rf_group_known()) <= others) return 0;
  for (s32 k = 0; k <= others; k++) {
    const u8 *mac = rf_group_peers + k * PEER_BYTES + PEER_MAC;
    u32 m = 0;
    if (rf_same(mac, rf_group_beacon, GROUP_MAC_BYTES)) continue;
    while (m < NET_MEMBERS && !rf_same(rf_group_session + m * NET_MEMBER_BYTES, mac, GROUP_MAC_BYTES)) m++;
    if (m == NET_MEMBERS) return 0;
  }
  return 1;
}

/* A request of the session's (the hall's, the board's): its frames left to wait. */
#define GROUP_REQUEST_WAIT 0xc
static inline void rf_group_wait_over(u32 request) {
  *(s32 *)(request + GROUP_REQUEST_WAIT) = 0;
}
#endif
