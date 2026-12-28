/*
 * The Online Gathering Hall (the Online setting, online.play): it opens only
 * on Whetstone's ad hoc server; its list of halls says how many hunters are
 * in each, and, for the hall under the cursor, who they are, who's out on
 * a quest, which one and for how long; and joining a hall is quicker. src/patches/hall-marks.ts finds the
 * addresses below and widens the list's window to make room.
 *
 * The game scans for the halls' ad hoc groups before it shows the list, and
 * marks each of its 24 halls whose group the scan found (a group exists while
 * anyone is in it) in its table of halls. Whetstone's server (apps/adhoc-server,
 * hall.ts) lists more to a disc of this version: every hall, as if each was
 * there, a header entry, and a roster, two entries a hunter, its name's halves
 * in the group name and its hall, place, half and state in the BSSID, and each
 * party out on a quest, a few entries of its hunters, minutes and quest. The blob
 * reads them from its own call, and hands the game what it would get from a
 * server without them: the halls with hunters in, and the other groups. A
 * server without the header lists only the halls with hunters in, and the
 * marks are all there is to show.
 *
 * In a hall, Select Destination draws the same list from what the last scan
 * found: the game scans again only once a hall is picked, and it can't while
 * it's in a group. So what a scan said is forgotten once its list closes, and
 * a list with no scan of its own asks the server for the same entries over the
 * features' shared socket (ROSTER_ASK, net-share.c), again every few seconds
 * while it's open.
 *
 * Whetstone's server lists a group of its own, the beacon (beacon.h), to a
 * Whetstone disc. A scan without it lists no halls, and sets the net
 * manager's failure byte, so the hall says why (its communication error's
 * text, swapped) and walks the hunter out, as when the net fails.
 *
 * In a hall, the server tells the disc of the beacon as a peer too, so the
 * game's hall packets reach the server even with nobody else there (PPSSPP
 * sends a broadcast to each peer it knows); the blob takes the beacon out of
 * the peer list the game reads, which would count it as a hunter.
 *
 * Joining: the game connects with the netconf dialog's NETCONF_CONNECT, which
 * looks for the group first (on a PSP, and in PPSSPP since late 2026, 3.5 s to
 * 4 s). A hall the scan listed takes NETCONF_JOIN instead (a scan, 1 s, and
 * the join, 0.5 s; in older PPSSPPs both are near instant, CONNECT 1 s).
 *
 * Hooks: the menu hook's calls of
 * - name(hud, row, text), which writes a row's name ("Gathering Hall 01")
 *   into the list's 32-byte buffer just before the list prints it;
 * - sceNetAdhocctlGetScanInfo(&length, entries), at the scan's end;
 * - sceNetAdhocctlGetPeerList(&length, entries), both of the game's;
 * - sceUtilityNetconfInitStart(params), the connect's dialog;
 * - message(texts, id): the communication error's text, and the list's
 *   heading;
 * - begin(1, product), the net's ad hoc bring-up, which gets Whetstone's
 *   product code (beacon.h) in place of the disc's;
 * and the pad hook, which forgets a refusal once the net's teardown clears
 * the failure byte.
 *
 * And as a party leaves on a quest, meet(session): the games' connects to
 * each other, where one who has left the hall is given up on
 * (docs/online-play.md, "A hunter who leaves as the quest departs").
 */
#include "beacon.h"
#include "game.h"
#include "net.h"
#include "soft-float.h"

/* Found per disc (src/patches/hall-marks.ts). */
extern const u8 rf_hall_name[];  /* name(hud, row, text): a row of the list's name */
extern const u8 rf_hall_table[]; /* the halls: 16 bytes each, its group's name, then FOUND */
extern const u8 rf_hall_print[]; /* print(printer, x, y, format, ...) */
extern u8 *const rf_hall_printer[]; /* the global holding the printer the list prints with */
extern const u8 rf_hall_scan_info[]; /* sceNetAdhocctlGetScanInfo */
extern const u8 rf_hall_peer_list[]; /* sceNetAdhocctlGetPeerList */
extern const u8 rf_hall_netconf[];   /* sceUtilityNetconfInitStart */
extern const u8 rf_hall_message[];   /* message(texts, id): a lobby message's text */
extern const u16 rf_hall_full_id[];    /* "the room is full"'s message id */
extern const u16 rf_hall_heading_id[]; /* the list's heading's message id */
extern u8 *const rf_hall_net[];      /* the net manager's global */
extern const u8 rf_hall_meet[];      /* meet(session): a step of the party's connects; 1 once all are through */
extern u8 rf_hall_links[];           /* its LINK_BYTES a hunter */
extern const u8 rf_hall_begin[];     /* begin(type, product): the net's bring-up */
extern const u8 rf_hall_legend_x[];  /* the legend's place, numbers: under the list's last row, right of its middle */
extern const u8 rf_hall_legend_y[];

#define HALLS 24
#define HALL_BYTES 16
#define FOUND 0xc     /* u8: the last scan found the hall's group */
#define TEXT_BYTES 32 /* the list's buffer for a row's name */
#define PLAIN 0       /* the list's colour for a row the cursor isn't on */
#define CURSOR 2      /* ... and for the cursor's row, set just before its name call */

/* The roster's scan entries (apps/adhoc-server/src/hall.ts). */
#define ENTRY 0x06            /* a roster BSSID's first byte, and 'W' its last */
#define ENTRY_END 0x57
#define PER_HALL 8            /* hunters a hall the server lists at most */
#define NAME_CHARS 8          /* UTF-16 */
#define PARTY 0x10            /* a party's entry: this and which of the hall's, in the place of a hunter's place */
#define PARTIES 4             /* a hall */
#define PARTY_PARTS 5         /* entries a party at most: its hunters' bits, its minutes, the quest's name */
#define PARTY_BYTES (PARTY_PARTS * 8)
#define ON_A_QUEST 5          /* a hunter's state: out on its quest (2 in the hall, 3 with one taken) */

#define PEER_ROOM 20 /* the game's room is 18 (0xAB0 bytes), the beacon one more */

#define MARK " \xe2\x97\x8f" /* " ●" */
static const char *const legend = "\xe2\x97\x8f Hunters inside";
#define LEGEND_X ((u32)rf_hall_legend_x) /* EU 280 */
#define LEGEND_Y ((u32)rf_hall_legend_y) /* EU 249 */
#define AD_HOC 1
static const char product[] = RF_ONLINE_PRODUCT;

static const char *const refusal =
    "This isn't Whetstone's ad hoc server.\nClose the game. In PPSSPP's or the\ngame's Networking set adhoc.vallode.com\nand packet relay (1.20+) to Yes.";
static const char *const restart =
    "PPSSPP is set up for online play, from\nthe next start on. Save, close the\ngame and start it again, in PPSSPP\n1.20 or later.";
__attribute__((weak)) u32 rf_setup_waits(void); /* ppsspp-setup.c's */
__attribute__((weak)) u32 rf_hall_join(u8 *params, const u8 *entry, u32 room); /* hall-entry.c's, in the town bank */
__attribute__((weak)) u32 rf_hall_filled(void);                                /* and this */
static u32 refused; /* this try's scan didn't list the beacon, and its error hasn't been shown */

/* What the last scan said. */
static u32 listed;   /* a bit a hall: its group was in the scan */
static u32 rostered; /* the server sent a roster's header: `occupied` is which halls are in use */
static u32 occupied; /* a bit a hall with anyone in it, from the header */
static u32 counted;  /* ... and all of its hunters: `count` is how many are in each */
static u8 count[HALLS];
static u8 states[HALLS][PER_HALL];
static u16 names[HALLS][PER_HALL][NAME_CHARS];
static u8 present[HALLS][PER_HALL]; /* a bit a half seen */
static u8 parties[HALLS][PARTIES][PARTY_BYTES + 1]; /* and a 0 */
static u8 party_parts[HALLS][PARTIES];              /* a bit an entry still to come; NO_PARTY: none has */
#define NO_PARTY 0xff
static s32 cursor = -1;             /* the list's cursor, as last drawn */
/* The blob's own scan, village-ghosts.c's too (beacon.h). */
u8 rf_online_scan[RF_SCAN_ROOM * RF_SCAN_BYTES] __attribute__((aligned(4)));
static u8 peers[PEER_ROOM * PEER_BYTES] __attribute__((aligned(4)));

static u32 same(const u8 *a, const char *b, u32 n) {
  for (u32 k = 0; k < n; k++)
    if (a[k] != (u8)b[k]) return 0;
  return 1;
}

/* The hall a group's name is ("MHP2Q0" and its number from 00), or -1. */
static s32 hall_of(const u8 *name) {
  if (!same(name, "MHP2Q0", 6)) return -1;
  const u32 tens = name[6] - '0', ones = name[7] - '0';
  if (tens > 9 || ones > 9) return -1;
  const u32 hall = tens * 10 + ones;
  return hall < HALLS ? (s32)hall : -1;
}

/* The hall a scan entry is the group of, or -1. By its BSSID a roster entry is none: its name is whatever a player's is. */
static s32 hall_entry(const u8 *e) { return rf_scan_roster_like(e) ? -1 : hall_of(e + RF_SCAN_NAME); }

/* The roster's header: its BSSID is ENTRY, 0xFF, a bit a hall in use (3 bytes), and how many hunters it lists. */
static u32 is_header(const u8 *e) {
  const u8 *b = e + RF_SCAN_BSSID;
  return same(e + RF_SCAN_NAME, "WHSTHALL", 8) && b[0] == ENTRY && b[1] == 0xff;
}

/* A roster entry: the hunter's name's half and its state. */
static u32 is_roster(const u8 *e) {
  const u8 *b = e + RF_SCAN_BSSID;
  return b[0] == ENTRY && b[5] == ENTRY_END && b[1] < HALLS && b[2] < PER_HALL && b[3] < 2;
}

static void read_roster(const u8 *e) {
  const u8 *b = e + RF_SCAN_BSSID;
  const u32 hall = b[1], slot = b[2], half = b[3];
  u16 *name = names[hall][slot] + half * 4;
  for (u32 k = 0; k < 4; k++) name[k] = e[RF_SCAN_NAME + 2 * k] | e[RF_SCAN_NAME + 2 * k + 1] << 8;
  states[hall][slot] = b[4];
  present[hall][slot] |= 1 << half;
}

/* A party's entry: which of the hall's, which part of it, and how many it has. */
static u32 is_party(const u8 *e) {
  const u8 *b = e + RF_SCAN_BSSID;
  return b[0] == ENTRY && b[5] == ENTRY_END && b[1] < HALLS && (b[2] & 0xf0) == PARTY && (b[2] & 15) < PARTIES &&
         b[4] && b[4] <= PARTY_PARTS && b[3] < b[4];
}

static void read_party(const u8 *e) {
  const u8 *b = e + RF_SCAN_BSSID;
  const u32 hall = b[1], k = b[2] & 15, part = b[3];
  u8 *left = &party_parts[hall][k];
  if (*left == NO_PARTY) {
    *left = (u8)((1 << b[4]) - 1);
    for (u32 n = 0; n <= PARTY_BYTES; n++) parties[hall][k][n] = 0;
  }
  *left &= (u8)~(1 << part);
  for (u32 n = 0; n < 8; n++) parties[hall][k][part * 8 + n] = e[RF_SCAN_NAME + n];
}

/*
 * The list with no scan of its own. ROSTER_ASK is a number of ours and three
 * zeros after link.ts's header; ROSTER that number, which part, of how many,
 * the entries in it, and then each: a group's name and its BSSID.
 */
#define ROSTER_ASK 26
#define ROSTER 27
#define ROSTER_HEAD (RF_LINK_HEADER + 4)
#define ROSTER_BYTES 14 /* an entry */
#define ROSTER_PART 72  /* entries in each part but the last */
#define ROSTER_PARTS (RF_SCAN_ROOM / ROSTER_PART)
#define CLOSED_AFTER 15 /* frames without the list drawn */
/*
 * Frames to the next ask: before the first answer 2 s, after one 3 s. Each
 * unanswered one makes the wait that much longer again, up to WAITS_MOST times
 * it: an answer counts only to the last ask, however slow the network.
 */
#define RETRY_EVERY 60
#define ASK_EVERY 90
#define WAITS_MOST 5
#define LOST_AFTER 2 /* asks with no answer before what the last one said is out of date */
enum { SCANNED, STALE, ASKED };
static u32 source = STALE; /* the roster is a scan's, out of date, or an answer's */
static u32 open;           /* the list is up */
static u32 undrawn;        /* frames since it was drawn */
static u32 ask_in;         /* frames to the next ask */
static u8 asked;           /* the last ask's number */
static u8 parts_in;        /* a bit a part of its answer */
static u32 unanswered;     /* asks since the last answer */

static u32 shown_for; /* frames the cursor's hall has been shown: its heading's page */

/* Who's in the halls; not which halls the scan listed, whose entries are still there to join by. */
static void forget_roster(void) {
  rostered = counted = occupied = 0;
  for (u32 h = 0; h < HALLS; h++) {
    count[h] = 0;
    for (u32 s = 0; s < PER_HALL; s++) present[h][s] = 0;
    for (u32 k = 0; k < PARTIES; k++) party_parts[h][k] = NO_PARTY;
  }
}

static void forget(void) {
  refused = listed = shown_for = 0;
  forget_roster();
}

/* Reads `n` entries, `bytes` apart, laid out from RF_SCAN_NAME on as a scan's: a ROSTER's are, with nothing before. */
static void read_entries(const u8 *e, s32 n, u32 bytes) {
  u32 listed_hunters = 0;
  for (s32 k = 0; k < n; k++, e += bytes) {
    const s32 hall = hall_entry(e);
    if (hall >= 0) {
      listed |= 1u << hall;
    } else if (is_header(e)) {
      const u8 *b = e + RF_SCAN_BSSID;
      rostered = 1;
      occupied = (b[2] | b[3] << 8 | (u32)b[4] << 16) & ((1u << HALLS) - 1);
      listed_hunters = b[5];
    } else if (is_roster(e)) {
      read_roster(e);
    } else if (is_party(e)) {
      read_party(e);
    }
  }
  /* A hunter counts with both halves of the name; the counts only if every one the header says came. */
  u32 whole = 0;
  for (u32 h = 0; h < HALLS; h++) {
    for (u32 s = 0; s < PER_HALL; s++) count[h] += present[h][s] == 3;
    whole += count[h];
  }
  counted = rostered && whole == listed_hunters;
  if (whole != listed_hunters) {
    for (u32 h = 0; h < HALLS; h++) count[h] = 0;
  }
}

/*
 * A ROSTER: its entries kept, and once every part is in, read. Not in
 * rf_online_scan: a hall is joined by its entry there (rf_hall_join).
 */
static u8 answer[RF_SCAN_NAME + ROSTER_PARTS * ROSTER_PART * ROSTER_BYTES];
static void answered(const u8 *in, u32 length) {
  const u8 *head = in + RF_LINK_HEADER;
  const u32 part = head[1], parts = head[2], n = head[3];
  if (head[0] != asked || part >= parts || parts > ROSTER_PARTS || n > ROSTER_PART ||
      (part + 1 < parts && n != ROSTER_PART) || length < ROSTER_HEAD + n * ROSTER_BYTES)
    return;
  const u8 *from = in + ROSTER_HEAD;
  u8 *to = answer + RF_SCAN_NAME + part * ROSTER_PART * ROSTER_BYTES;
  for (u32 b = 0; b < n * ROSTER_BYTES; b++) to[b] = from[b];
  static u32 last; /* entries in the last part */
  if (part + 1 == parts) last = n;
  parts_in |= (u8)(1 << part);
  if (parts_in != (1 << parts) - 1) return;
  forget_roster();
  read_entries(answer, (s32)((parts - 1) * ROSTER_PART + last), ROSTER_BYTES);
  source = ASKED;
  unanswered = 0;
  parts_in = 0;
  ask_in = ASK_EVERY;
}

/* Each frame: whether the list is still up, and with no scan of its own, its asks and their answers. */
static void keep_up(void) {
  static const u8 beacon[6] = RF_BEACON_BSSID;
  if (!open) return;
  if (++undrawn > CLOSED_AFTER) {
    open = 0;
    source = STALE;
    return;
  }
  if (source == SCANNED) return;
  if (rf_net_sock < 0) {
    source = STALE;
    return;
  }
  for (const struct rf_net_packet *p = rf_net_next(0); p; p = rf_net_next(p)) {
    const u8 *in = (const u8 *)p->data;
    if (p->length < ROSTER_HEAD || p->data[0] != RF_LINK_MAGIC || in[4] != ROSTER ||
        !same(p->mac, (const char *)beacon, 6))
      continue;
    answered(in, p->length);
  }
  if (ask_in) {
    ask_in--;
    return;
  }
  if (unanswered++ >= LOST_AFTER) source = STALE;
  static u32 out[ROSTER_HEAD / 4]; /* static: the pad hook's stack is the game's */
  rf_link_header((u8 *)out, ROSTER_ASK);
  out[2] = ++asked;
  parts_in = 0;
  rf_net_send(rf_net_sock, beacon, NET_PORT_SHARED, out, sizeof out);
  ask_in = (source == ASKED ? ASK_EVERY : RETRY_EVERY) * (unanswered < WAITS_MOST ? unanswered : WAITS_MOST);
}

/*
 * The scan's list: the blob's own call, with room for the roster, read; the
 * game gets the rest in its own buffer, but for the halls nobody's in.
 */
static void scanned(struct rf_menu *call) {
  s32 *length = (s32 *)call->args[0];
  u8 *entries = (u8 *)call->args[1];
  const s32 room = *length;
  s32 got = sizeof rf_online_scan;
  forget();
  source = SCANNED;
  /* Its list is drawn next, unless it's for a hall picked in another, which has none: then it's soon out of date. */
  open = 1;
  undrawn = 0;
  call->handled = 1;
  call->result = (s32)rf_call8(call->game, (u32)&got, (u32)rf_online_scan, 0, 0, 0, 0, 0, 0);
  if (call->result < 0) {
    /* The game's own call, and its own error. */
    call->result = (s32)rf_call8(call->game, (u32)length, (u32)entries, 0, 0, 0, 0, 0, 0);
    return;
  }
  const s32 n = (got < (s32)sizeof rf_online_scan ? got : (s32)sizeof rf_online_scan) / RF_SCAN_BYTES;
  read_entries(rf_online_scan, n, RF_SCAN_BYTES);
  /* What the game would get from a server without the roster. */
  s32 kept = 0;
  for (s32 k = 0; k < n && (kept + 1) * RF_SCAN_BYTES <= room; k++) {
    const u8 *e = rf_online_scan + k * RF_SCAN_BYTES;
    const s32 hall = hall_entry(e);
    if (hall < 0 && (is_header(e) || is_roster(e) || is_party(e))) continue;
    if (hall >= 0 && rostered && !(occupied >> hall & 1)) continue;
    u8 *to = entries + kept * RF_SCAN_BYTES;
    for (u32 b = 0; b < RF_SCAN_BYTES; b++) to[b] = e[b];
    *(u32 *)to = (u32)(to + RF_SCAN_BYTES); /* next */
    kept++;
  }
  if (kept) *(u32 *)(entries + (kept - 1) * RF_SCAN_BYTES) = 0;
  *length = kept * RF_SCAN_BYTES;
  /* Only this scan's answer counts: a failed call's error is the game's own. */
  if (rf_beacon_listed(entries, *length)) return;
  forget();
  refused = 1;
  *length = 0;
  u8 *net = *rf_hall_net;
  if (net) net[NET_FAILED] = 1;
}

/*
 * For hall-entry.c, while the game waits for the scan's end: whether its
 * list, Whetstone's beacon in it, is there already. The game reads it next
 * (scanned).
 */
u32 rf_hall_listed(void) {
  s32 got = sizeof rf_online_scan;
  if ((s32)rf_call8(rf_hall_scan_info, (u32)&got, (u32)rf_online_scan, 0, 0, 0, 0, 0, 0) < 0) return 0;
  return rf_beacon_listed(rf_online_scan, got < (s32)sizeof rf_online_scan ? got : (s32)sizeof rf_online_scan);
}

/*
 * The party's session: how many hunters, which is this one, and the seconds
 * it has run, a float. And a hunter's link in it: its state, the session's
 * seconds as its connect began, and the hunter's MAC. The game tries a link
 * in the states between LINK_NONE and LINK_UP for 60 seconds, then has it
 * LINK_FAILED, which closes its socket and goes on without the hunter.
 */
#define SESSION_HUNTERS 0x22
#define SESSION_OWN 0x23
#define SESSION_NOW 0x78
#define LINK_BYTES 0x20
#define LINK_BEGAN 8
#define LINK_MAC 0xc
#define LINK_NONE 0
#define LINK_UP 6
#define LINK_FAILED 7
#define MEMBERS 4
/* At least this long off the peer list, in seconds, on a clock cut to whole ones: a gap in the list isn't a leave. */
#define GONE_AFTER 4

/* Whether `mac` is one of the `n` in `peers`; but for the first byte, as PPSSPP compares them. */
static u32 is_peer(const u8 *mac, s32 n) {
  for (s32 k = 0; k < n; k++) {
    u32 b = 1;
    while (b < 6 && peers[k * PEER_BYTES + PEER_MAC + b] == mac[b]) b++;
    if (b == 6) return 1;
  }
  return 0;
}

/* Before the game's step: the link to a hunter who has left the group fails now, not in a minute. */
static void meeting(const u8 *session) {
  static s32 since[MEMBERS]; /* the second each was first off the list */
  const s32 now = rf_ftoi(*(const u32 *)(session + SESSION_NOW));
  s32 bytes = sizeof peers;
  /*
   * No list says nothing of the others: an error, or with this console's own
   * login lost, as PPSSPP has it, an empty one. In a hall the server always
   * lists its beacon.
   */
  const s32 error =
      (s32)rf_call8(rf_hall_peer_list, (u32)&bytes, (u32)peers, 0, 0, 0, 0, 0, 0);
  const s32 n = (bytes < (s32)sizeof peers ? bytes : (s32)sizeof peers) / PEER_BYTES;
  for (u32 k = 0; k < session[SESSION_HUNTERS] && k < MEMBERS; k++) {
    u8 *link = rf_hall_links + k * LINK_BYTES;
    u32 *state = (u32 *)link;
    if (k == session[SESSION_OWN] || *state == LINK_NONE || *state >= LINK_UP) continue;
    if (error < 0 || n <= 0 || is_peer(link + LINK_MAC, n)) {
      since[k] = -1;
      continue;
    }
    /* From before this quest's connects, or none yet. */
    if (since[k] < rf_ftoi(*(u32 *)(link + LINK_BEGAN)) || since[k] > now) since[k] = now;
    if (now - since[k] > GONE_AFTER) *state = LINK_FAILED;
  }
}

/* The peer list without the beacon, which the server adds in a hall for its packets. */
static void peer_list(struct rf_menu *call) {
  s32 *length = (s32 *)call->args[0];
  u8 *entries = (u8 *)call->args[1];
  static const u8 beacon[6] = RF_BEACON_BSSID;
  s32 got = sizeof peers;
  call->handled = 1;
  call->result = (s32)rf_call8(call->game, (u32)&got, (u32)peers, 0, 0, 0, 0, 0, 0);
  if (call->result < 0 || !length) {
    call->result = (s32)rf_call8(call->game, (u32)length, (u32)entries, 0, 0, 0, 0, 0, 0);
    return;
  }
  const s32 n = (got < (s32)sizeof peers ? got : (s32)sizeof peers) / PEER_BYTES;
  const s32 room = entries ? *length / PEER_BYTES : n;
  s32 kept = 0;
  for (s32 k = 0; k < n && kept < room; k++) {
    const u8 *p = peers + k * PEER_BYTES;
    u32 is_beacon = 1;
    for (u32 b = 0; b < 6; b++) is_beacon &= p[PEER_MAC + b] == beacon[b];
    if (is_beacon) continue;
    if (entries) {
      u8 *to = entries + kept * PEER_BYTES;
      for (u32 b = 0; b < PEER_BYTES; b++) to[b] = p[b];
      *(u32 *)to = (u32)(to + PEER_BYTES); /* next */
    }
    kept++;
  }
  if (entries && kept) *(u32 *)(entries + (kept - 1) * PEER_BYTES) = 0;
  *length = kept * PEER_BYTES;
}

/* The scan's entry of a hall's group. */
static const u8 *entry_of(s32 hall) {
  for (u32 k = 0; k < RF_SCAN_ROOM; k++) {
    const u8 *e = rf_online_scan + k * RF_SCAN_BYTES;
    if (hall_entry(e) == hall) return e;
  }
  return 0;
}

/* Whether the roster says a hall has a place. It leaves out halls past the hunters it takes. */
static u32 has_place(u32 hall) {
  return counted && (count[hall] ? count[hall] < MEMBERS : !(occupied >> hall & 1));
}

/*
 * An option of the game's: 0, it picks the hall, the first with a place. It
 * tries the next if a connect finds one full, so it has to hear that from the
 * connect, not from a hall that's loading.
 */
#define SAVE_HALL_PICKED 0x6ade3
static const u8 *saved;

/*
 * A hall the scan listed is there to join: straight from the scan
 * (hall-entry.c), or by NETCONF_JOIN, which doesn't look for it first.
 */
static void connecting(struct rf_menu *call) {
  u8 *params = (u8 *)call->args[0];
  if (!params || *(u32 *)(params + NETCONF_ACTION) != NETCONF_CONNECT) return;
  const u8 *group = *(const u8 **)(params + NETCONF_ADHOC);
  if (!group) return;
  const s32 hall = hall_of(group);
  const u8 *entry = 0;
  if (hall >= 0 && listed >> hall & 1) {
    *(u32 *)(params + NETCONF_ACTION) = NETCONF_JOIN;
    entry = entry_of(hall);
  }
  if (!rf_hall_join || !rf_town_ready() || !rf_hall_join(params, entry, entry && saved[SAVE_HALL_PICKED] && has_place((u32)hall))) return;
  call->handled = 1;
  call->result = 0;
}

/* `name` (UTF-16) onto `out` as UTF-8, which the game prints; returns the end. */
static char *put_name(char *out, const u16 *name) {
  for (u32 k = 0; k < NAME_CHARS && name[k]; k++) {
    const u32 c = name[k];
    if (c < 0x80) {
      *out++ = (char)c;
    } else if (c < 0x800) {
      *out++ = (char)(0xc0 | c >> 6);
      *out++ = (char)(0x80 | (c & 0x3f));
    } else {
      *out++ = (char)(0xe0 | c >> 12);
      *out++ = (char)(0x80 | (c >> 6 & 0x3f));
      *out++ = (char)(0x80 | (c & 0x3f));
    }
  }
  return out;
}

static char *put_text(char *out, const char *text) {
  while (*text) *out++ = *text++;
  return out;
}

/*
 * The heading's place takes LINES lines of LINE columns. What there is to say
 * of a hall comes in parts, each from a new line and wrapped between its
 * names. More than LINES lines are pages, turned every PAGE_FRAMES; a part
 * that fits on one page isn't split over two.
 */
#define LINES 2
#define LINE 46
#define MAX_LINES 16
#define PAGE_FRAMES 90 /* 3 s */
static char said[MAX_LINES * (3 * LINE + 1)]; /* the lines, each up to a 0 */
static struct {
  const char *text;
  u8 page;
} lines[MAX_LINES];
static char heading[LINES * (3 * LINE + 1)]; /* the page shown */
static u32 line_count, page, page_lines; /* the last line's page, and the lines on it */

/* Columns a text takes: one past the Latin, Greek and Cyrillic letters is two. */
static u32 columns(const char *text, const char *end) {
  u32 n = 0;
  for (; text < end; text++) {
    const u8 c = (u8)*text;
    n += c >= 0xe0 ? 2 : (c & 0xc0) != 0x80;
  }
  return n;
}

/* The lines from `from` on are a part: onto the page if they fit, or a new one. */
static void lay_out(u32 from) {
  const u32 n = line_count - from;
  if (page_lines + n > LINES && page_lines && n <= LINES) page++, page_lines = 0;
  for (u32 k = from; k < line_count; k++) {
    if (page_lines == LINES) page++, page_lines = 0;
    lines[k].page = (u8)page;
    page_lines++;
  }
}

/*
 * A part, written at `out`: `label`, then the names of the hall's hunters in
 * `who`, a bit a place. Returns where the next goes.
 */
static char *put_part(char *out, const char *label, u32 hall, u32 who) {
  const u32 from = line_count;
  if (from == MAX_LINES) return out;
  char *line = out;
  lines[line_count++].text = line;
  out = put_text(out, label);
  if (out > line && out[-1] == ' ') out--; /* a name puts its own, or a new line, there */
  for (u32 s = 0; s < PER_HALL; s++) {
    if (!(who >> s & 1)) continue;
    who &= ~(1u << s);
    char *name = out + 1; /* after a space, or the 0 of the line before */
    char *end = names[hall][s][0] ? put_name(name, names[hall][s]) : put_text(name, "?");
    if (who) *end++ = ',';
    if (columns(line, out) + 1 + columns(name, end) > LINE && line_count < MAX_LINES) {
      *out = 0;
      lines[line_count++].text = line = name;
    } else {
      *out = ' ';
    }
    out = end;
  }
  *out++ = 0;
  lay_out(from);
  return out;
}

static char *put_minutes(char *out, u32 minutes) {
  if (minutes >= 100) *out++ = (char)('0' + minutes / 100);
  if (minutes >= 10) *out++ = (char)('0' + minutes / 10 % 10);
  *out++ = (char)('0' + minutes % 10);
  return put_text(out, " min");
}

/*
 * The list's heading for the hall under the cursor: who's in, then each party
 * out on a quest, "Reckless Bulldrome Hunter (12 min): Ana, Ben", and whoever's
 * out that the server says no more of (an older one, or one with no room for it).
 */
static const char *hall_heading(void) {
  static s32 was = -1;
  if (was != cursor) shown_for = 0;
  was = cursor;
  if (source == STALE || !rostered || cursor < 0 || cursor >= HALLS || !count[cursor]) return 0;
  const u32 hall = (u32)cursor;
  u32 in = 0, away = 0;
  for (u32 s = 0; s < PER_HALL; s++) {
    if (present[hall][s] != 3) continue;
    if (states[hall][s] == ON_A_QUEST) away |= 1u << s;
    else in |= 1u << s;
  }
  line_count = page = page_lines = 0;
  char *out = said;
  if (in) out = put_part(out, "In the hall: ", hall, in);
  for (u32 k = 0; k < PARTIES; k++) {
    const u8 *party = parties[hall][k];
    const u32 who = party[0] & away;
    if (party_parts[hall][k] || !who) continue;
    away &= ~who;
    static char label[96]; /* either text at its longest (src/locale-limits.ts), 3 bytes a column */
    char *end = put_text(label, party[2] ? (const char *)party + 2 : "On a quest");
    end = put_text(put_minutes(put_text(end, " ("), party[1]), "):");
    *end = 0;
    out = put_part(out, label, hall, who);
  }
  if (away) put_part(out, "On a quest: ", hall, away);

  const u32 now = shown_for++ / PAGE_FRAMES % (page + 1);
  out = heading;
  for (u32 k = 0; k < line_count; k++) {
    if (lines[k].page != now) continue;
    if (out != heading) *out++ = '\n';
    /* The game prints each line as a format: a % of a name's or a quest's is written twice. */
    for (const char *text = lines[k].text; *text; text++) {
      if (*text == '%') *out++ = '%';
      *out++ = *text;
    }
  }
  *out = 0;
  return heading;
}

/*
 * A refusal is its own try's: the hall asks for the error's text once, a
 * frame or two after the scan, and the net's teardown clears the failure
 * byte after that. Once the byte is clear the refusal is over, so a later
 * try that fails before it scans (no WLAN, no server), or Group Training's,
 * whose text isn't one of these, never shows a stale one.
 */
static void pad(u8 *ctrl) {
  (void)ctrl;
  const u8 *net = *rf_hall_net;
  if (refused && (!net || !net[NET_FAILED])) refused = 0;
  keep_up();
}

static void hook(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled) return;
  if (call->game == rf_hall_begin) {
    /* The hall's ad hoc bring-up, as Whetstone. */
    if (call->args[0] == AD_HOC) call->args[1] = (u32)product;
    call->handled = 1;
    call->result = (s32)rf_call8(call->game, call->args[0], call->args[1], 0, 0, 0, 0, 0, 0);
    return;
  }
  if (call->game == rf_hall_scan_info) {
    scanned(call);
    return;
  }
  if (call->game == rf_hall_peer_list) {
    peer_list(call);
    return;
  }
  if (call->game == rf_hall_meet) {
    meeting((const u8 *)call->args[0]); /* then the game's own */
    return;
  }
  if (call->game == rf_hall_netconf) {
    connecting(call);
    return;
  }
  if (call->game == rf_hall_message) {
    if (call->args[1] == *rf_hall_heading_id) {
      const char *text = hall_heading();
      if (!text) return;
      call->handled = 1;
      call->result = (s32)text;
      return;
    }
    if (rf_hall_filled && rf_town_ready() && rf_hall_filled()) {
      call->handled = 1;
      call->result = (s32)rf_call8(call->game, call->args[0], *rf_hall_full_id, 0, 0, 0, 0, 0, 0);
      return;
    }
    if (!refused) return;
    refused = 0; /* shown once */
    call->handled = 1;
    call->result = (s32)(rf_setup_waits && rf_setup_waits() ? restart : refusal);
    return;
  }
  if (call->game != rf_hall_name) return;
  const u32 row = call->args[1];
  char *text = (char *)call->args[2];
  u8 *printer = *rf_hall_printer;
  if (row == 0) {
    cursor = -1;
    if (!open) open = 1, ask_in = shown_for = unanswered = 0;
    undrawn = 0;
  }
  if (printer && printer[PRINTER_COLOUR] == CURSOR) cursor = (s32)row;
  call->handled = 1;
  call->result = (s32)rf_call8(call->game, call->args[0], row, (u32)text, 0, 0, 0, 0, 0);
  if (row == 0 && printer) {
    /* Once a frame, in the list's colour for plain rows. */
    const u8 pen = printer[PRINTER_COLOUR];
    printer[PRINTER_COLOUR] = PLAIN;
    rf_call8(rf_hall_print, (u32)printer, LEGEND_X, LEGEND_Y, (u32)legend, 0, 0, 0, 0);
    printer[PRINTER_COLOUR] = pen;
  }
  /* In a hall the game's table is as old as its scan: the server's answer says who's in. */
  if (row >= HALLS || source == STALE) return;
  if (source == ASKED ? !(occupied >> row & 1) : !rf_hall_table[row * HALL_BYTES + FOUND]) return;
  u32 length = 0;
  while (length < TEXT_BYTES && text[length]) length++;
  /* The mark, then how many are in, from the roster. */
  const u32 n = rostered ? count[row] : 0;
  if (length + sizeof MARK + (n ? 1 : 0) > TEXT_BYTES) return;
  for (u32 k = 0; k < sizeof MARK; k++) text[length + k] = MARK[k];
  if (n) {
    text[length + sizeof MARK - 1] = (char)('0' + (n > 9 ? 9 : n));
    text[length + sizeof MARK] = 0;
  }
}

void rf_hall_marks_init(u32 reason, u8 *save) {
  (void)reason;
  saved = save;
  forget();
  source = STALE;
  open = 0;
  cursor = -1;
  rf_on(RF_HOOK_MENU, hook);
  rf_on(RF_HOOK_PAD, pad);
}
