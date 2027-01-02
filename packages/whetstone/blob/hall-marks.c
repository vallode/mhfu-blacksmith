/*
 * The Online Gathering Hall (the Online setting, online.play): it opens only
 * on Whetstone's ad hoc server, or a local one (a LAN: ppsspp-setup.c); its list of halls is Whetstone's own, with a
 * dot for each hunter in each, those out on a quest too, and the languages spoken there (languages.c), and beside it who's in the hall under the cursor, who's out on a quest, which
 * one and for how long; it can scan again while it's up; and joining a hall is
 * quicker. src/patches/hall-marks.ts finds the addresses below.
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
 * Whetstone disc. A scan without it, if PPSSPP's server isn't a local address
 * (rf_setup_local), lists no halls, and sets the net manager's failure byte, so the hall says why (its communication error's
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
 * - draw(object, cursor), the list, drawn by the blob instead. The game still
 *   moves its cursor and takes its buttons;
 * - sceNetAdhocctlGetScanInfo(&length, entries), at the scan's end;
 * - sceNetAdhocctlGetPeerList(&length, entries), both of the game's;
 * - sceUtilityNetconfInitStart(params), the connect's dialog;
 * - message(texts, id): the communication error's text;
 * - begin(1, product), the net's ad hoc bring-up, which gets Whetstone's
 *   product code (beacon.h) in place of the disc's;
 * and the pad hook, which forgets a refusal once the net's teardown clears
 * the failure byte, and takes SELECT, which scans again.
 *
 * And as a party leaves on a quest, meet(session): the games' connects to
 * each other, where one who has left the hall is given up on
 * (docs/online-play.md, "A hunter who leaves as the quest departs").
 */
#include "beacon.h"
#include "game.h"
#include "languages.h"
#include "net.h"
#include "rf-util.h"
#include "soft-float.h"

/* Found per disc (src/patches/hall-marks.ts). */
extern const u8 rf_hall_draw[];      /* draw(object, cursor): the list, each frame it's up */
extern const u8 rf_hall_list_site[]; /* a number: the site of the hall's own call of it */
extern const u8 rf_hall_table[];     /* the halls: 16 bytes each, its group's name, then FOUND */
extern const u8 rf_hall_frame[];     /* frame(hud, x, y, w, h, alpha): a window */
extern const u8 rf_hall_title_bar[]; /* title_bar(hud, x, y, w, h, alpha) */
extern const u8 rf_hall_net_reset[]; /* reset(net): before a scan */
extern const u8 rf_hall_net_scan[];  /* scan(net, 0): starts one, for the halls' groups */
/* The HUD's sprites and each monster's icon on them (requests-board.c's); without them there's no icon. */
__attribute__((weak)) extern const u8 rf_hud_sprite[];
__attribute__((weak)) extern const u8 rf_hud_sprites[];
__attribute__((weak)) extern const u8 rf_req_disc_table[];
extern const u8 rf_hall_scan_info[]; /* sceNetAdhocctlGetScanInfo */
extern const u8 rf_hall_peer_list[]; /* sceNetAdhocctlGetPeerList */
extern const u8 rf_hall_netconf[];   /* sceUtilityNetconfInitStart */
extern const u8 rf_hall_message[];   /* message(texts, id): a lobby message's text */
extern const u16 rf_hall_full_id[];    /* "the room is full"'s message id */
extern u8 *const rf_hall_net[];      /* the net manager's global */
extern const u8 rf_hall_meet[];      /* meet(session): a step of the party's connects; 1 once all are through */
extern u8 rf_hall_links[];           /* its LINK_BYTES a hunter */
extern const u8 rf_hall_begin[];     /* begin(type, product): the net's bring-up */

#define HALLS 24
#define HALL_BYTES 16
#define FOUND 0xc     /* u8: the last scan found the hall's group */

#define LIST_STATE 0x1c   /* u32 of the list's object: what the hall's at */
#define LIST_UP 5         /* ... the list, waiting for a button */

/* The roster's scan entries (apps/adhoc-server/src/hall.ts). */
#define ENTRY 0x06            /* a roster BSSID's first byte, and 'W' its last */
#define ENTRY_END 0x57
#define PER_HALL 8            /* hunters a hall the server lists at most */
#define NAME_CHARS 8          /* UTF-16 */
#define PARTY 0x10            /* a party's entry: this and which of the hall's, in the place of a hunter's place */
#define PARTIES 4             /* a hall */
#define PARTY_PARTS 5         /* entries a party at most: its hunters' bits, its minutes, the quest's name, a 0, its monster, stars, map, time limit and who posted it */
#define PARTY_BYTES (PARTY_PARTS * 8)
#define PARTY_ROOM (PARTY_BYTES + 6) /* and 0s: a name ends in one, and what the server didn't send after it is 0 */
#define LANGUAGES 0x20        /* a hall's languages: this, there too (apps/adhoc-server/src/languages.ts) */
#define G_RANK 0x10           /* with its stars: G-rank's */
#define ON_A_QUEST 5          /* a hunter's state: out on its quest (2 in the hall, 3 with one taken) */

#define PEER_ROOM 20 /* the game's room is 18 (0xAB0 bytes), the beacon one more */

#define AD_HOC 1
static const char product[] = RF_ONLINE_PRODUCT;

static const char *const refusal =
    "This isn't Whetstone's ad hoc server.\nClose the game. In PPSSPP's or the\ngame's Networking set adhoc.vallode.com\nand packet relay (1.20+) to Yes.";
static const char *const restart =
    "PPSSPP is set up for online play, from\nthe next start on. Save, close the\ngame and start it again, in PPSSPP\n1.20 or later.";
__attribute__((weak)) u32 rf_setup_waits(void); /* ppsspp-setup.c's */
__attribute__((weak)) u32 rf_setup_local(void); /* and this */
__attribute__((weak)) u32 rf_hall_join(u8 *params, const u8 *entry, u32 room); /* hall-entry.c's, in the town bank */
__attribute__((weak)) u32 rf_hall_filled(void);                                /* and this */
__attribute__((weak)) u32 rf_hall_scan_on(void);                               /* and this */
__attribute__((weak)) const char *rf_hall_map_name(u32 map);                   /* and this */
static u32 refused; /* this try's scan didn't list the beacon, and its error hasn't been shown */
static u32 lan;     /* the last accepted scan had no beacon, on a local ad hoc server; LAN_RELAY with packet relay on */
#define LAN_RELAY 2 /* rf_setup_local's */

u32 rf_online_lan(void) { return lan; }

static u32 judged; /* a scan has said which server this is, since the hall's net last began */

u32 rf_online_judged(void) { return judged; }

static u32 wanted;   /* SELECT was pressed: scan at the list's next draw */
static u32 scanning; /* frames since that scan began, or 0 */
static u32 unseen;   /* pad reads since the list was last drawn */

/* What the last scan said. */
static u32 listed;   /* a bit a hall: its group was in the scan */
static u32 rostered; /* the server sent a roster's header: `occupied` is which halls are in use */
static u32 occupied; /* a bit a hall with anyone in it, from the header */
static u32 counted;  /* ... and all of its hunters: `count` is how many are in each */
static u8 count[HALLS];
static u8 totals[HALLS]; /* how many are in each, named or not; 0s from a server that named them all */
static u8 states[HALLS][PER_HALL];
static u16 names[HALLS][PER_HALL][NAME_CHARS];
static u8 present[HALLS][PER_HALL]; /* a bit a half seen */
static u8 parties[HALLS][PARTIES][PARTY_ROOM];
static u8 party_parts[HALLS][PARTIES];              /* a bit an entry still to come; NO_PARTY: none has */
#define NO_PARTY 0xff
static u8 spoken[HALLS][8]; /* each hall's languages, by their numbers from 1, the most spoken first, then 0s */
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

/*
 * How many are in each hall, sent when the roster has no room to name them all: four bits a hall, the
 * lower ones first, over the name's 8 bytes and the 4 after the BSSID's ENTRY and COUNTS.
 */
#define COUNTS 0xfe
static u32 is_counts(const u8 *e) {
  const u8 *b = e + RF_SCAN_BSSID;
  return b[0] == ENTRY && b[1] == COUNTS;
}

static void read_counts(const u8 *e) {
  for (u32 h = 0; h < HALLS; h++) {
    const u8 two = h < 16 ? e[RF_SCAN_NAME + h / 2] : e[RF_SCAN_BSSID + 2 + (h - 16) / 2];
    totals[h] = h & 1 ? two >> 4 : two & 15;
  }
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
    for (u32 n = 0; n < PARTY_ROOM; n++) parties[hall][k][n] = 0;
  }
  *left &= (u8)~(1 << part);
  for (u32 n = 0; n < 8; n++) parties[hall][k][part * 8 + n] = e[RF_SCAN_NAME + n];
}

static u32 is_languages(const u8 *e) {
  const u8 *b = e + RF_SCAN_BSSID;
  return b[0] == ENTRY && b[5] == ENTRY_END && b[1] < HALLS && b[2] == LANGUAGES;
}

/*
 * The list with no scan of its own. ROSTER_ASK is a number of ours, 1 to be
 * told the halls' languages too and two zeros after link.ts's header; ROSTER that number, which part, of how many,
 * the entries in it, and then each: a group's name and its BSSID.
 */
#define ROSTER_ASK 26
#define ROSTER 27
#define ROSTER_HEAD (RF_LINK_HEADER + 4)
#define ROSTER_BYTES 14 /* an entry */
#define ROSTER_PART 72  /* entries in each part but the last */
#define ROSTER_PARTS ((RF_SCAN_ROOM + ROSTER_PART - 1) / ROSTER_PART)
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

/* Who's in the halls; not which halls the scan listed, whose entries are still there to join by. */
static void forget_roster(void) {
  rostered = counted = occupied = 0;
  for (u32 h = 0; h < HALLS; h++) {
    count[h] = totals[h] = 0;
    for (u32 s = 0; s < PER_HALL; s++) present[h][s] = 0;
    for (u32 k = 0; k < PARTIES; k++) party_parts[h][k] = NO_PARTY;
    for (u32 k = 0; k < sizeof *spoken; k++) spoken[h][k] = 0;
  }
}

static void forget(void) {
  refused = listed = 0;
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
    } else if (is_counts(e)) {
      read_counts(e);
    } else if (is_roster(e)) {
      read_roster(e);
    } else if (is_party(e)) {
      read_party(e);
    } else if (is_languages(e)) {
      for (u32 b = 0; b < sizeof *spoken; b++) spoken[e[RF_SCAN_BSSID + 1]][b] = e[RF_SCAN_NAME + b];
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
  if (lan || rf_net_sock < 0) {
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
  out[2] = ++asked | (rf_languages_print ? 1 << 8 : 0);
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
    /* The game's own call, and its own error; the list says nothing of who's in. */
    source = STALE;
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
    if (hall < 0 && (is_header(e) || is_counts(e) || is_roster(e) || is_party(e) || is_languages(e))) continue;
    if (hall >= 0 && rostered && !(occupied >> hall & 1)) continue;
    u8 *to = entries + kept * RF_SCAN_BYTES;
    for (u32 b = 0; b < RF_SCAN_BYTES; b++) to[b] = e[b];
    *(u32 *)to = (u32)(to + RF_SCAN_BYTES); /* next */
    kept++;
  }
  if (kept) *(u32 *)(entries + (kept - 1) * RF_SCAN_BYTES) = 0;
  *length = kept * RF_SCAN_BYTES;
  /* Only this scan's answer counts: a failed call's error is the game's own. */
  const u32 known = judged && lan; /* the net's on the same server still: PPSSPP's settings aren't read for each refresh */
  judged = 1;
  if (rf_beacon_listed(entries, *length)) {
    lan = 0;
    return;
  }
  if (!known) lan = rf_setup_local ? rf_setup_local() : 0;
  if (lan) return;
  forget();
  refused = 1;
  *length = 0;
  u8 *net = *rf_hall_net;
  if (net) net[NET_FAILED] = 1;
}

/*
 * For hall-entry.c, while the game waits for the scan's end: whether its
 * list, Whetstone's beacon in it, is there already. The game reads it next
 * (scanned). Not for SELECT's: until the answer, PPSSPP has the list before.
 */
u32 rf_hall_listed(void) {
  if (scanning) return 0;
  s32 got = sizeof rf_online_scan;
  if ((s32)rf_call8(rf_hall_scan_info, (u32)&got, (u32)rf_online_scan, 0, 0, 0, 0, 0, 0) < 0) return 0;
  return rf_beacon_listed(rf_online_scan, got < (s32)sizeof rf_online_scan ? got : (s32)sizeof rf_online_scan);
}

/*
 * The party's session: how many hunters, which is this one, and the seconds
 * it has run, a float. And a hunter's link in it: its state, the session's
 * seconds as its connect began, and the hunter's MAC. The game tries a link
 * in the states between LINK_NONE and LINK_UP for 60 seconds, then has it
 * LINK_TIMED_OUT, which closes its socket and goes on without the hunter.
 */
#define LINK_NONE 0
#define LINK_TIMED_OUT 7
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
  static s32 since[MEMBERS]; /* the second each was first off the list, or -1 */
  const s32 now = rf_ftoi(*(const u32 *)(session + SESSION_NOW));
  s32 bytes = sizeof peers;
  const s32 error =
      (s32)rf_call8(rf_hall_peer_list, (u32)&bytes, (u32)peers, 0, 0, 0, 0, 0, 0);
  const s32 n = (bytes < (s32)sizeof peers ? bytes : (s32)sizeof peers) / PEER_BYTES;
  const u32 hunters = session[SESSION_HUNTERS] < MEMBERS ? session[SESSION_HUNTERS] : MEMBERS;
  /* Those of the party there at the last look; all of them, at a quest's first. */
  u32 here = 0, nhere = 0;
  for (u32 k = 0; k < hunters; k++) {
    const u8 *link = rf_hall_links + k * LINK_BYTES;
    const u32 state = *(const u32 *)link;
    if (k == session[SESSION_OWN] || state == LINK_NONE || state > LINK_UP) continue;
    /* One from before this quest's connects doesn't count. */
    if (since[k] >= rf_ftoi(*(const u32 *)(link + LINK_BEGAN)) && since[k] <= now) continue;
    since[k] = -1;
    here |= 1u << k;
    nhere++;
  }
  /*
   * No list says nothing of the others: an error, or with this console's own
   * login lost, as PPSSPP has it, an empty one. In a hall the server always
   * lists its beacon; but on a LAN, where nobody does, an empty one is also how
   * the last of the others goes. PPSSPP goes on saying it's connected
   * (killAdhocctlClient), so what tells them apart is that hunters leave one
   * by one, and a lost login takes them all at once. With one other hunter
   * nothing does: they're taken to have left.
   */
  const u32 told = error >= 0 && (n > 0 || (lan && nhere <= 1));
  for (u32 k = 0; k < hunters; k++) {
    u8 *link = rf_hall_links + k * LINK_BYTES;
    u32 *state = (u32 *)link;
    if (k == session[SESSION_OWN] || *state == LINK_NONE || *state > LINK_UP) continue;
    if (error < 0 || (n <= 0 && !lan) || is_peer(link + LINK_MAC, n)) {
      since[k] = -1;
      continue;
    }
    if (here >> k & 1) {
      if (!told) continue;
      since[k] = now;
    }
    if (*state < LINK_UP && now - since[k] > GONE_AFTER) *state = LINK_TIMED_OUT;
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

/* Whether the server says a hall has a place. The roster leaves out halls past the hunters it takes, but not their totals. */
static u32 has_place(u32 hall) {
  const u32 n = count[hall] ? count[hall] : totals[hall];
  return counted && (n ? n < MEMBERS : !(occupied >> hall & 1));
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

/*
 * SELECT scans again with the list up. The game's scan only touches the net
 * manager, whose busy bit it clears at its end, by when `scanned` has read
 * what it found; so the list needn't close for it. Until then the buttons that
 * join and leave are kept from the game: both start the net on something else.
 */
#define AWAY 4            /* this many: it's closed */
#define SCAN_FRAMES 300   /* a scan that never ends lets the hunter leave after this */

static void refresh(const u8 *object) {
  unseen = 0;
  u8 *net = *rf_hall_net;
  if (scanning) {
    if (!net || !(*(const u32 *)(net + NET_BUSY) & 1)) scanning = 0;
    return;
  }
  /* The list opens before its own scan is over: SELECT's waits for that. */
  if (!wanted || (rf_hall_scan_on && rf_town_ready() && rf_hall_scan_on())) return;
  wanted = 0;
  /* Not in the frame a hall was chosen, or the list left. */
  if (!net || net[NET_FAILED] || *(const u32 *)(object + LIST_STATE) != LIST_UP) return;
  rf_call8(rf_hall_net_reset, (u32)net, 0, 0, 0, 0, 0, 0, 0);
  rf_call8(rf_hall_net_scan, (u32)net, 0, 0, 0, 0, 0, 0, 0);
  scanning = 1;
  rf_play_sound(SOUND_CHOOSE);
}

static void refresh_pad(u32 *buttons) {
  static u32 held, kept;
  const u32 now = *buttons & RF_BUTTON_SELECT, pressed = now & ~held;
  held = now;
  if (unseen < AWAY) unseen++;
  if (unseen >= AWAY) {
    wanted = scanning = kept = 0;
    return;
  }
  if (pressed && !scanning) wanted = 1;
  if (scanning) scanning++;
  /* One still held as the scan ends stays kept until it's let go: the game would take it for a new press. */
  if (wanted || scanning) kept = rf_confirm_button() | (scanning < SCAN_FRAMES ? rf_back_button() : 0);
  kept &= *buttons;
  *buttons &= ~kept;
}

/*
 * The list: a window of the 24 halls in the game's two columns, one of the
 * hall under the cursor, and the buttons under them.
 */
#define LAYER 13     /* over the village's name tags, as weapon-tree.c's */
#define TEXT_LAYER 4
#define ALPHA 0xff
#define WHITE 0
#define YELLOW 5
#define GREY 10
#define GLYPH 14
#define COLUMN 7     /* half a glyph: a Latin letter's */
#define DOT 10       /* the dots' glyph, and how far apart they are */
#define TITLE_W 176
#define TITLE_H 22
#define LIST_X 4
#define TOP_Y 24
#define LIST_W 228
#define WINDOW_H 226
#define SHOWN_X (LIST_X + LIST_W)
#define SHOWN_W 244
#define ROWS 12
#define ROW_H 17
#define ROWS_Y (TOP_Y + 11)
#define HALL_X (LIST_X + 18) /* the cursor's arrow is left of it */
#define ARROW_W 6
#define ARROW_X 10    /* to the left of the name */
#define ARROW_YELLOW 0xffff50 /* YELLOW's */
#define HALL_W 108   /* from a column to the next */
#define DOTS_X 18    /* from the hall's number */
#define SPOKEN_X 61  /* and its languages', past the dots */
#define SPOKEN_IN_ROW 2 /* more would reach the next column's arrow */
#define MOST_DOTS 4  /* a hall is full with 4 */
#define IN_X (SHOWN_X + 12)
#define IN_RIGHT (SHOWN_X + SHOWN_W - 12)
#define SPOKEN_MOST 7 /* languages: more would reach the hall's name */
#define ICON 36
#define ICON_GAP 10
#define LINE_H 15
#define HUNTERS_Y (ROWS_Y + 23)
#define HEADING_H 18
#define RULE_H 11
#define SHORT_GAP 3
#define BOTTOM (TOP_Y + WINDOW_H - 10)
#define KEYS_Y (TOP_Y + WINDOW_H)
#define KEYS_H 19

static u8 *hud, *printer;
static char text[264]; /* a hall's names, PER_HALL * (3 * NAME_CHARS + 2) + 2, or RELAY_ON's 130 columns in two bytes each */

static void fill(s32 x, s32 y, s32 w, s32 h, u32 rgb, u32 alpha) {
  rf_call9(rf_fill, (u32)hud, (u32)x, (u32)y, (u32)w, (u32)h, rgb >> 16, rgb >> 8 & 0xff, rgb & 0xff, alpha);
}

static void print_sized(s32 x, s32 y, const char *what, u32 colour, u32 size) {
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = (u8)size;
  printer[PRINTER_COLOUR] = (u8)colour;
  rf_call8(rf_print, (u32)printer, (u32)x, (u32)y, (u32)"%s", (u32)what, 0, 0, 0);
}
static void print(s32 x, s32 y, const char *what, u32 colour) { print_sized(x, y, what, colour, GLYPH); }

/* Columns a text takes: one past the Latin, Greek and Cyrillic letters is two. */
static s32 columns(const char *from, const char *end) {
  s32 n = 0;
  for (; from < end; from++) {
    const u8 c = (u8)*from;
    n += c >= 0xe0 ? 2 : (c & 0xc0) != 0x80;
  }
  return n;
}

static u32 measuring; /* only how far down it goes */

/* In the window beside the list, while there's room. */
static void put(s32 x, s32 y, const char *what, u32 colour) {
  if (!measuring && y + LINE_H <= BOTTOM) print(x, y, what, colour);
}

/*
 * Prints `text` over as many lines as it takes, none wider than `room`, the
 * first `indent` further in: broken at spaces, or a word too long for a line
 * (Japanese has no spaces) between two characters. Returns the y under them. A
 * ~ would start one of the print's codes, so a name's or a quest's is a -.
 */
static s32 print_wrapped(s32 x, s32 y, s32 room, s32 indent, u32 colour) {
  char *line = text, *space = 0, *last = text; /* the last character's start */
  for (char *c = text;; c++) {
    if ((*c & 0xc0) == 0x80) continue;
    if (*c == '~') *c = '-';
    if (indent + columns(line, c) * COLUMN > room && (space || last > line)) {
      char *const end = space ? space : last;
      const char was = *end;
      *end = 0;
      put(x + indent, y, line, colour);
      *end = was;
      indent = 0;
      y += LINE_H;
      line = space ? space + 1 : last;
      space = 0;
    }
    if (!*c) break;
    if (*c == ' ') space = c;
    last = c;
  }
  put(x + indent, y, line, colour);
  return y + LINE_H;
}

/* "Hall 01", into `text`, or its number alone. */
static void put_hall(u32 hall, u32 alone) {
  char *out = rf_copy(text, alone ? "" : "Hall ");
  *out++ = (char)('0' + (hall + 1) / 10);
  *out++ = (char)('0' + (hall + 1) % 10);
  *out = 0;
}

/* The names of the hall's hunters in `who`, a bit a place, into `text`, after another's with `more`. */
static void put_names(u32 hall, u32 who, u32 more) {
  char *out = rf_copy(text, more ? "," : "");
  for (u32 s = 0; s < PER_HALL; s++) {
    if (!(who >> s & 1)) continue;
    if (out + 3 * NAME_CHARS + 3 > text + sizeof text) break;
    if (out != text) out = rf_copy(out, more ? " " : ", ");
    more = 0;
    out = names[hall][s][0] ? rf_put_utf8(out, names[hall][s], NAME_CHARS) : rf_copy(out, "?");
  }
  *out = 0;
}

/* The hall's hunters: those in it, and those out on a quest. */
static u32 who_is(u32 hall, u32 *away) {
  u32 in = 0;
  *away = 0;
  if (source == STALE || !count[hall]) return 0;
  for (u32 s = 0; s < PER_HALL; s++) {
    if (present[hall][s] != 3) continue;
    if (states[hall][s] == ON_A_QUEST) *away |= 1u << s;
    else in |= 1u << s;
  }
  return in;
}

static u32 bits(u32 of) {
  u32 n = 0;
  for (; of; of &= of - 1) n++;
  return n;
}

/*
 * Whether anyone's in a hall, as the server's header says, or from a server
 * without one the game's table, which in a hall is as old as its scan.
 */
static u32 in_use(u32 hall) {
  if (source == STALE) return 0;
  return rostered ? occupied >> hall & 1 : rf_hall_table[hall * HALL_BYTES + FOUND];
}

/* `n` dots, in a string. */
static void dots(s32 x, s32 y, u32 n) {
  if (!n) return;
  char *out = text;
  for (u32 k = 0; k < n; k++) out = rf_copy(out, "\xe2\x97\x8f");
  *out = 0;
  print_sized(x, y + 2, text, WHITE, DOT);
}

static void draw_halls(u32 cursor) {
  rf_call8(rf_hall_frame, (u32)hud, LIST_X, TOP_Y, LIST_W, WINDOW_H, ALPHA, 0, 0);
  for (u32 hall = 0; hall < HALLS; hall++) {
    const s32 x = HALL_X + (s32)(hall / ROWS) * HALL_W, y = ROWS_Y + (s32)(hall % ROWS) * ROW_H;
    if (hall == cursor) {
      /* The arrow, drawn: a "▶" is tiny in FUComplete's font. */
      for (s32 k = 0; k < ARROW_W; k++)
        fill(x - ARROW_X + k, y + 1 + k, 1, 2 * (ARROW_W - k) - 1, ARROW_YELLOW, ALPHA);
    }
    put_hall(hall, 1);
    const u32 used = in_use(hall);
    print(x, y, text, hall == cursor ? YELLOW : used || source == STALE ? WHITE : GREY);
    u32 away, n = bits(who_is(hall, &away));
    n += bits(away);
    if (used && !n) n = totals[hall] ? totals[hall] : 1; /* someone, but not who, or even how many */
    dots(x + DOTS_X, y, n < MOST_DOTS ? n : MOST_DOTS);
    if (rf_languages_print && used) {
      printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = GLYPH;
      rf_languages_print(printer, spoken[hall], SPOKEN_IN_ROW, x + SPOKEN_X, y, 0);
    }
  }
}

/* The monster's 36x36 icon, or 0 without one. */
static u32 monster_icon(u32 em, s32 x, s32 y) {
  static struct {
    s16 u, v, w, h;
    u16 texture, set;
  } sprite __attribute__((aligned(4))) = {0, 0, ICON, ICON, 0x8002, 11};
  if (!rf_req_disc_table || !rf_hud_sprite || !rf_hud_sprites || !em || em >= EM_SPECIES) return 0;
  const u8 *icon = rf_req_disc_table + em * 8 + 4; /* its u, v, and whether it has one */
  if (!icon[2]) return 0;
  if (measuring || y + ICON > BOTTOM) return 1;
  sprite.u = icon[0];
  sprite.v = icon[1];
  const u32 index = (((u32)&sprite - (u32)rf_hud_sprites) >> 2) * 0xaaaaaaabu;
  rf_call8(rf_hud_sprite, (u32)hud, (u32)x, (u32)y, ICON, ICON, index, 0, 0);
  return 1;
}

/* How much of each party the window has room for. */
enum { WHOLE, NO_MAP, SHORT, CUT };

/* A party's minutes, "6/50 min", at the right of its first line; returns the columns they take. */
static s32 draw_minutes(const u8 *party, u32 limit, s32 y) {
  const u32 minutes = party[1];
  /* They run on while a hunter's rewards do; the quest is over by then. */
  char *out = rf_number(text, limit && minutes > limit ? limit : minutes);
  if (limit) {
    *out++ = '/';
    out = rf_number(out, limit);
  }
  out = rf_copy(out, " min");
  *out = 0;
  const s32 n = columns(text, out);
  put(IN_RIGHT - n * COLUMN, y, text, WHITE);
  return n;
}

/* Cuts `text` to `room` pixels, with a "..." for the rest. */
static void cut(s32 room) {
  char *end = text;
  while (*end) end++;
  if (columns(text, end) * COLUMN <= room) return;
  while (end > text && ((*end & 0xc0) == 0x80 || end[-1] == ' ' || (columns(text, end) + 3) * COLUMN > room)) end--;
  *rf_copy(end, "...") = 0;
}

/*
 * The hunters in `who` and their quest; with no `party`, those the server says
 * no more of. SHORT has no heading, icon or map, and CUT
 * a quest's name on one line too. Returns the y under them.
 */
static s32 draw_party(u32 hall, u32 who, const u8 *party, u32 how, s32 y) {
  const u8 *after = party + 2; /* the quest's monster, stars, map and time limit, and its poster's place from 1 */
  while (party && *after++);
  s32 x = IN_X, under = y, room = IN_RIGHT - IN_X;
  if (how < SHORT) {
    put(IN_X, y, "Out on a quest", YELLOW);
    if (party) draw_minutes(party, after[3], y);
    y += HEADING_H;
  } else if (party) {
    room -= (draw_minutes(party, after[3], y) + 1) * COLUMN;
  }
  if (party && party[2]) {
    if (how < SHORT && monster_icon(after[0], IN_X, y)) {
      x += ICON + ICON_GAP;
      room -= ICON + ICON_GAP;
      under = y + ICON;
    }
    s32 indent = 0;
    if (after[1]) {
      char *out = rf_copy(rf_copy(text, after[1] & G_RANK ? "G" : ""), "\xe2\x98\x85");
      out = rf_number(out, after[1] & 15);
      *out = 0;
      put(x, y, text, YELLOW);
      indent = (columns(text, out) + 1) * COLUMN;
    }
    *rf_copy(text, (const char *)party + 2) = 0;
    if (how == CUT) cut(room - indent);
    y = print_wrapped(x, y, room, indent, WHITE);
    const char *map = how == WHOLE && rf_hall_map_name && rf_town_ready() ? rf_hall_map_name(after[2]) : 0;
    if (map) {
      put(x, y, map, WHITE);
      y += LINE_H;
    }
  }
  /* Who posted it comes first, in yellow. */
  s32 indent = 0;
  const u32 poster = party && after[4] && after[4] <= PER_HALL ? who & 1u << (after[4] - 1) : 0;
  if (poster) {
    put_names(hall, poster, 0);
    const char *end = text;
    while (*end) end++;
    indent = columns(text, end) * COLUMN;
    const s32 under_name = print_wrapped(x, y, room, 0, YELLOW);
    if (who == poster) return under_name > under ? under_name : under;
  }
  put_names(hall, who & ~poster, poster);
  y = print_wrapped(x, y, room, indent, WHITE);
  return y > under ? y : under;
}

static s32 rule(s32 y) {
  if (!measuring && y + RULE_H < BOTTOM) fill(IN_X, y + 4, IN_RIGHT - IN_X, 1, 0x5d5f54, ALPHA);
  return y + RULE_H;
}

/* The hall's hunters, those in it and each party out. Returns the y under them. */
static s32 draw_hunters(u32 hall, u32 in, u32 away, u32 how) {
  s32 y = HUNTERS_Y;
  if (in) {
    put(IN_X, y, "In the hall", YELLOW);
    put_names(hall, in, 0);
    y = print_wrapped(IN_X, y + HEADING_H - 1, IN_RIGHT - IN_X, 0, WHITE);
  }
  if (how >= SHORT && away) {
    if (in) y = rule(y);
    put(IN_X, y, "Out on a quest", YELLOW);
    y += HEADING_H;
  }
  for (u32 k = 0; k <= PARTIES && away; k++) {
    const u8 *party = k < PARTIES ? parties[hall][k] : 0;
    const u32 who = party ? party[0] & away : away;
    if (!who || (party && party_parts[hall][k])) continue;
    away &= ~who;
    if (how < SHORT && y > HUNTERS_Y) y = rule(y);
    y = draw_party(hall, who, party, how, y);
    if (how >= SHORT) y += SHORT_GAP;
  }
  return y;
}

#define RELAY_ON "For LAN play, everyone should turn it off: close the game and set it to No in PPSSPP's Networking settings."

static void draw_hall(u32 hall) {
  rf_call8(rf_hall_frame, (u32)hud, SHOWN_X, TOP_Y, SHOWN_W, WINDOW_H, ALPHA, 0, 0);
  put_hall(hall, 0);
  print(IN_X, ROWS_Y, text, WHITE);
  if (source == STALE) return; /* nobody has said */
  /* All they speak, at the right of its name. */
  if (rf_languages_print) rf_languages_print(printer, spoken[hall], SPOKEN_MOST, IN_RIGHT, ROWS_Y, 1);
  u32 away;
  const u32 in = who_is(hall, &away);
  if (!in && !away) {
    /* A total has those out on a quest too. */
    const u32 n = in_use(hall) ? totals[hall] : 0;
    char *out = rf_copy(text, n ? "Hunters: " : in_use(hall) ? "Hunters inside" : "Empty");
    if (n) out = rf_number(out, n);
    *out = 0;
    print(IN_X, HUNTERS_Y, text, GREY);
    /* PPSSPP's own server has a relay from 2.0, and hunters on it and not on it don't meet: which, the disc can't tell. */
    if (lan == LAN_RELAY) {
      const s32 y = rule(HUNTERS_Y + LINE_H);
      put(IN_X, y, "Packet relay is on", YELLOW);
      *rf_copy(text, RELAY_ON) = 0;
      print_wrapped(IN_X, y + HEADING_H - 1, IN_RIGHT - IN_X, 0, WHITE);
    }
    return;
  }
  u32 how = WHOLE;
  measuring = 1;
  while (how < CUT && draw_hunters(hall, in, away, how) > BOTTOM) how++;
  measuring = 0;
  draw_hunters(hall, in, away, how);
}

static void draw_keys(u32 can_refresh) {
  fill(LIST_X, KEYS_Y, LIST_W + SHOWN_W, KEYS_H, 0x253912, 0xec);
  const u32 cross = rf_confirm_is_cross();
  /* A scan that never ends: joining stays off (refresh_pad). */
  const u32 stuck = scanning >= SCAN_FRAMES;
  char *out = stuck ? text : rf_copy(text, cross ? "~B01 Join" : "~B00 Join");
  if (can_refresh) out = rf_copy(out, wanted || scanning ? "   ~B07 Refreshing..." : "   ~B07 Refresh");
  if (rf_languages_open && !stuck) out = rf_copy(out, "   ~B03 Languages");
  *out = 0;
  const char *keys = text;
  while (*keys == ' ') keys++;
  print(SHOWN_X + SHOWN_W - 8 - (s32)rf_columns(keys) * COLUMN, KEYS_Y + 3, keys, WHITE);
}

/*
 * Languages' window (languages.c), opened with □: drawn in the list's place,
 * whose text would show through it. It has the buttons, all kept from the
 * game, until it closes and those still held are let go.
 */
static u32 picking;
/* The game's buttons: the pad's other bits (the wireless switch, HOLD) are never let go. */
#define PAD_BUTTONS 0xf3f9u

static void pick(u32 *buttons) {
  static u32 held;
  if (!rf_languages_open) return;
  const u32 now = *buttons & PAD_BUTTONS, pressed = now & ~held;
  held = now;
  if (!open || undrawn >= AWAY) picking = 0; /* the list has closed */
  else if (picking == 1 && rf_languages_panel.buttons(pressed)) picking = 2;
  else if (!picking && (pressed & RF_BUTTON_SQUARE) && !wanted && !scanning) {
    rf_languages_open();
    rf_play_sound(SOUND_CHOOSE);
    picking = 1;
  }
  if (picking == 2 && !now) picking = 0;
  if (picking) *buttons &= ~PAD_BUTTONS;
}

static void side(s32 to) {
  if (rf_ratio_side) rf_ratio_side(to);
}

static void draw_shown(s32 cursor, u32 can_refresh) {
  char *const end = rf_copy(text, "Online Gathering Hall");
  *end = 0;
  rf_call8(rf_hall_title_bar, (u32)hud, (480 - TITLE_W) / 2, 0, TITLE_W, TITLE_H, ALPHA, 0, 0);
  print((480 - columns(text, end) * COLUMN) / 2, 4, text, WHITE);
  draw_halls((u32)cursor);
  draw_hall((u32)cursor);
  draw_keys(can_refresh);
}

static void draw_list(s32 cursor, u32 can_refresh) {
  if (cursor < 0 || cursor >= HALLS) cursor = 0;
  hud = *rf_town_hud;
  printer = *rf_printer;
  const u8 gw = printer[PRINTER_GLYPH_W], gh = printer[PRINTER_GLYPH_H], colour = printer[PRINTER_COLOUR];
  const u8 hud_layer = hud[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  hud[HUD_LAYER] = LAYER;
  printer[PRINTER_LAYER] = TEXT_LAYER;
  side(0);
  if (picking == 1) {
    rf_languages_panel.draw(hud, printer);
  } else {
    draw_shown(cursor, can_refresh);
  }
  side(RF_RATIO_AUTO);
  printer[PRINTER_GLYPH_W] = gw, printer[PRINTER_GLYPH_H] = gh, printer[PRINTER_COLOUR] = colour;
  hud[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
}

/*
 * A refusal is its own try's: the hall asks for the error's text once, a
 * frame or two after the scan, and the net's teardown clears the failure
 * byte after that. Once the byte is clear the refusal is over, so a later
 * try that fails before it scans (no WLAN, no server), or Group Training's,
 * whose text isn't one of these, never shows a stale one.
 */
static void pad(u8 *ctrl) {
  const u8 *net = *rf_hall_net;
  if (refused && (!net || !net[NET_FAILED])) refused = 0;
  keep_up();
  pick((u32 *)(ctrl + CTRL_BUTTONS));
  refresh_pad((u32 *)(ctrl + CTRL_BUTTONS));
}

static void hook(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled) return;
  if (call->game == rf_hall_begin) {
    /* The hall's ad hoc bring-up, as Whetstone. */
    if (call->args[0] == AD_HOC) call->args[1] = (u32)product;
    judged = 0;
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
  if (call->game != rf_hall_draw || !*rf_printer || !*rf_town_hud) return;
  if (call->site == (u32)rf_hall_list_site) refresh((const u8 *)call->args[0]);
  if (!open) open = 1, ask_in = unanswered = 0;
  undrawn = 0;
  draw_list((s32)call->args[1], call->site == (u32)rf_hall_list_site);
  call->handled = 1;
}

void rf_hall_marks_init(u32 reason, u8 *save) {
  (void)reason;
  saved = save;
  lan = judged = 0;
  forget();
  source = STALE;
  open = 0;
  scanning = wanted = picking = 0;
  unseen = AWAY;
  rf_on(RF_HOOK_MENU, hook);
  rf_on(RF_HOOK_PAD, pad);
}
