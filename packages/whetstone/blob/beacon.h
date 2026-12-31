/*
 * Whetstone's beacon: the group Whetstone's ad hoc server lists last in a
 * scan by a Whetstone disc (apps/adhoc-server, BEACON and BEACON_BSSID), which
 * nobody can join. Online play goes on only where a scan lists it, with its
 * BSSID, so a group of the same name made on another server doesn't pass.
 */
#ifndef RF_BEACON_H
#define RF_BEACON_H
#include "rf.h"

/*
 * The product code online play brings the network up with, on every disc,
 * in place of the game's own (ULES01213, ULUS10391 or ULJM05500): the ad hoc
 * server keeps players apart by it, so Whetstone discs meet only each other,
 * whatever their region. "WHST" and a version: src/patches/online.ts's
 * WHETSTONE_PRODUCT.
 */
#define RF_ONLINE_PRODUCT "WHST00002"

#define RF_SCAN_BYTES 28 /* a scan entry: next, channel, the group's 8-byte name, BSSID (6 + 2), mode */
#define RF_SCAN_NAME 8
#define RF_SCAN_BSSID 16
/*
 * The scan's room, which hall-marks.c's Online Gathering Hall and
 * village-ghosts.c's Online share (online play links both, and their scans
 * never overlap): every hall, the roster's header, the beacon, 64 hunters'
 * two entries, and 6 more, which the server fills up to 160; and past those
 * the halls' totals, sent when there are more hunters, and the languages
 * spoken in each hall (languages.c).
 */
#define RF_SCAN_ROOM 185
extern u8 rf_online_scan[RF_SCAN_ROOM * RF_SCAN_BYTES];
/* A roster entry (apps/adhoc-server/src/hall.ts): its BSSID starts 0x06 and ends 'W'; the name is a hunter's. */
static inline u32 rf_scan_roster_like(const u8 *e) {
  return e[RF_SCAN_BSSID] == 0x06 && e[RF_SCAN_BSSID + 5] == 0x57;
}

/* Whether `length` bytes of scan entries list the beacon. */
/* The beacon's BSSID, which is also the MAC link.c's packets go to and come from. */
#define RF_BEACON_BSSID {0x3e, 0x5d, 0x1a, 0xbe, 0x7b, 0xd8}

/*
 * A link packet, to or from the beacon (apps/adhoc-server/src/link.ts): an
 * 8-byte header, the magic 'LNK1', a type byte and three zeros, then the body.
 */
#define RF_LINK_MAGIC 0x314b4e4c
#define RF_LINK_HEADER 8
static inline void rf_link_header(u8 *out, u32 type) {
  *(u32 *)out = RF_LINK_MAGIC;
  out[4] = (u8)type;
  out[5] = out[6] = out[7] = 0;
}

/*
 * PING and its answer PINGS (apps/adhoc-server/src/signal.ts): signal-bars.c's
 * round trips, and village-ghosts.c's count of the hunters in the halls.
 */
#define RF_PING 23
#define RF_PINGS 24
/* MARKS, the answer to hunter-marks.c's asks (apps/adhoc-server/src/marks.ts). */
#define RF_MARKS 12
#define RF_PING_NONE 0xffff /* no round trip: none yet, or none lately */

static inline u32 rf_beacon_listed(const u8 *entries, s32 length) {
  static const u8 name[8] = {'W', 'H', 'T', 'S', 'T', 'N', '0', '1'};
  static const u8 bssid[6] = RF_BEACON_BSSID;
  for (s32 k = 0; k < length / RF_SCAN_BYTES; k++, entries += RF_SCAN_BYTES) {
    u32 same = 1;
    for (u32 c = 0; c < 8; c++) same &= entries[RF_SCAN_NAME + c] == name[c];
    for (u32 c = 0; c < 6; c++) same &= entries[RF_SCAN_BSSID + c] == bssid[c];
    if (same) return 1;
  }
  return 0;
}
#endif
