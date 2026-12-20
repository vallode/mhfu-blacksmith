/*
 * Hunter marks (online.marks, with online.play): the mark a hunter's
 * Discord account has earned, on their name tag: in the Online Gathering
 * Hall in place of the weapon-class icon (a hunter with no mark keeps the
 * icon), on their name plate on the left in an online quest likewise, and
 * in Pokke Village, where the ghosts' tags have no icon, left of the name. src/patches/hunter-marks.ts finds the addresses below and
 * hands hook 8 the tag loop's call to the icon, `cap(hud, x, y, sprite)`:
 * the icon, a 12x16 sprite, at (x, y), 14 left of the name's start. The
 * call's x and y are u16s, and the loop's $s2 is the tag's unit slot.
 *
 * Who has which mark is the server's (apps/adhoc-server/src/marks.ts). While
 * the game is online, the blob asks for them on a PDP socket of its own:
 * MARKS_ASK, a link packet (link.c's header) to the beacon's MAC every
 * ASK_EVERY frames, answered with MARKS, a mark per hall member's MAC. A tag
 * finds its hunter's MAC through its unit (the player number at +0x1E6), that
 * player's record and the net manager's member with the same record hunter
 * ID (wardrobe.c's lists); the local hunter's is its own.
 *
 * The server knows whose mark is whose by the linked hunter each login has
 * proven (link.c's HELLO, CHALLENGE and PROOF), and the hall is a login of
 * its own, after the village's. So a linked hunter proves itself again on
 * this socket once it opens, as link.c does in the village. FORGET (an
 * unlinked save) clears the save's link here too; a wrong proof gets no
 * answer, and WRONG only answers link.c's button entries.
 *
 * In the village the socket opens while village-ghosts.c's net is up (the
 * game's own online state is off there), and link.c has proven the login on
 * the ghosts' socket already. The village holds far more hunters than a
 * MARKS lists, so its asks name the MACs of the tags drawn lately:
 * village-ghosts.c's copy_tags hands each tag to rf_marks_tag, which notes
 * its MAC and draws its mark, left of the name where the hall's icon would
 * be. Its answers go into a cache by MAC, so a tag that leaves the screen
 * and comes back has its mark at once.
 *
 * A quest's name plates draw the icon with a coloured sprite routine,
 * `sprite(hud, x, y, r, g, b, sprite, 0)`, the colour read from `$s0`: the
 * plate's colour table plus (player & 3) × 4. The plate's unit is in no
 * register hook 8 keeps, so it's the one hunter in the unit table whose
 * player number gives that colour; with two (a hall of six has players 4
 * and 5), neither is told, and the game's icon stays.
 */
#include "beacon.h"
#include "net.h"
#include "rf-util.h"
#include "siphash.h"

/* Found per disc. */
extern const u8 rf_marks_cap[];      /* cap(hud, x, y, sprite): the tag's weapon icon */
extern const u8 rf_marks_site[];     /* hook 8's site for the tag's call to it */
extern u8 *const rf_marks_players[]; /* the players table's global */
extern u8 *const rf_marks_units[];   /* the unit manager's global */
extern u8 *const rf_marks_members[]; /* the net manager's global: the hall's members */
extern const u8 rf_marks_plate_site[];    /* hook 8's site for a quest name plate's icon */
extern const u8 rf_marks_plate_colours[]; /* the plate's colour table: 4 bytes a player, by number & 3 */
/* village-ghosts.c's (weak: not in the blob, no village marks): its net is up, with its socket. */
__attribute__((weak)) u32 rf_ghost_online_now(void);

/* The marks' icons, as fills (scripts/mark-icons.mjs, from assets/marks/). */
#include "mark-icons.h"

#define ICON_W 12
#define ICON_H 16
#define PLATE_COLOURS 4
#define ICON_LEFT 14 /* the icon's x, left of the name's start */
#define ICON_UP 2    /* ... and its y, above the name's */

/* The net manager's lists (the hall's members, a second list, the quest's), 4 members of 0xC8. */
static const u16 member_lists[] = NET_MEMBER_LISTS;

/* The packets (apps/adhoc-server/src/marks.ts). */
enum { HELLO = 1, CHALLENGE, PROOF, KNOWN, FORGET };
#define ID_LEN 16
#define NONCE_LEN 16
#define TAG_LEN 8
#define NAME_WORDS 10
/* Frames between HELLOs until the server says KNOWN or FORGET: 10 s. A lost
 * CHALLENGE, PROOF or KNOWN, or a server restarted between the challenge and
 * the proof, costs only the wait for the next; HELLOS of them, 5 minutes. */
#define HELLO_EVERY 300
#define HELLOS 30
#define MARKS_ASK 11
#define MARKS_ANSWER 12
#define MARKS_MAX 16
#define ENTRY 8
#define ASK_EVERY 90  /* frames (30 a second) between asks: 3 s */
/* ... and in the village, after a new tag: well past the server's 1 s between answers, so jitter doesn't drop it. */
#define ASK_SOON 40
#define CACHE 32 /* the village's marks kept, by MAC: a crowd's nearest tags, and those just gone */
#define OPEN_EVERY 30 /* frames between tries to open the socket: 1 s */
#define SOCKET_BUFFER 0x400
#define READS 4

enum { NOWHERE, HALL, VILLAGE };

static s32 sock = -1;
static u32 mode; /* where the socket was opened */
static u32 frames;
static u8 own_mac[6];
static u32 known;  /* entries in `marks`: the hall's last answer, or the village's cache */
static u32 proven; /* the server said KNOWN on this socket */
static u32 hellos;
/*
 * A MARKS answer came on this socket. Until then the beacon may not be a
 * peer: on the hall list the net is up but the game is in no group, and
 * PPSSPP drops what's sent to a MAC it hasn't been told of. HELLOs wait for
 * it, or all of them can go out there and be lost.
 */
static u32 heard;
static struct {
  u8 mac[6];
  u8 mark;
  u8 pad;
  u32 used; /* the village's: `frames` when last asked about or drawn */
} marks[CACHE];
/* The village's tags drawn lately (rf_marks_tag), the ones its asks name. */
static struct {
  u8 mac[6];
  u32 seen; /* `frames` when last drawn */
} wanted[MARKS_MAX];
static u32 nwanted;
static u32 fresh;    /* a tag not asked about yet */
static u32 asked_at; /* `frames` at the last ask */
/* The MACs the last village ask named: those the answer leaves out have no mark. */
static u8 asked[MARKS_MAX][6];
static u32 nasked;

/* Where marks are asked for now: the hall, the village with the ghosts' net up, or nowhere. */
static u32 where(void) {
  if (rf_net_up()) return HALL;
  if (rf_ghost_online_now && rf_ghost_online_now()) return VILLAGE;
  return NOWHERE;
}

static void close_socket(void) {
  sock = rf_net_close(sock);
  mode = NOWHERE;
  known = proven = hellos = heard = nwanted = fresh = nasked = 0;
}

static u32 linked(void) {
  u32 any = 0;
  for (u32 k = 0; k < ID_LEN; k++) any |= rf_save_data()->discord_id[k];
  return any;
}

/* A link packet to the beacon (link.c's layout): its header, then `body`. */
static void to_beacon(u32 type, const u8 *body, u32 size) {
  static const u8 beacon[6] = RF_BEACON_BSSID;
  static u32 out[(RF_LINK_HEADER + ID_LEN + NAME_WORDS * 2) / 4]; /* static: the pad hook's stack is the game's */
  u8 *p = (u8 *)out;
  out[0] = RF_LINK_MAGIC;
  out[1] = type;
  for (u32 k = 0; k < size; k++) p[RF_LINK_HEADER + k] = body[k];
  rf_net_send(sock, beacon, NET_PORT_MARKS, out, RF_LINK_HEADER + size);
}

/* HELLO: the hunter's ID, and no save name (the server only reads it on linking). */
static void hello(void) {
  u8 body[ID_LEN + NAME_WORDS * 2]; /* not `= {0}`: clang zeroes that with memset, which the blob hasn't */
  for (u32 k = 0; k < sizeof body; k++) body[k] = k < ID_LEN ? rf_save_data()->discord_id[k] : 0;
  to_beacon(HELLO, body, sizeof body);
}

/* PROOF: the ID, and SipHash-2-4(key, nonce ‖ this MAC). */
static void prove(const u8 *nonce) {
  u8 message[NONCE_LEN + 6], body[ID_LEN + TAG_LEN];
  for (u32 k = 0; k < NONCE_LEN; k++) message[k] = nonce[k];
  for (u32 k = 0; k < 6; k++) message[NONCE_LEN + k] = own_mac[k];
  for (u32 k = 0; k < ID_LEN; k++) body[k] = rf_save_data()->discord_id[k];
  rf_siphash24(rf_save_data()->discord_key, message, sizeof message, body + ID_LEN);
  to_beacon(PROOF, body, sizeof body);
}

/* The village's ask: the MACs of the tags drawn in the last ASK_EVERY frames, the others forgotten. */
static void ask_village(void) {
  u8 body[4 + MARKS_MAX * 6];
  u32 n = 0;
  for (u32 k = 0; k < nwanted; k++) {
    if (frames - wanted[k].seen > ASK_EVERY) continue;
    wanted[n] = wanted[k];
    for (u32 b = 0; b < 6; b++) body[4 + n * 6 + b] = asked[n][b] = wanted[n].mac[b];
    n++;
  }
  nwanted = n;
  fresh = 0;
  if (!n) return;
  nasked = n;
  body[0] = (u8)n;
  body[1] = body[2] = body[3] = 0;
  to_beacon(MARKS_ASK, body, 4 + n * 6);
}

/* The cache's entry for this MAC, made if it has none (the longest unused one makes room). */
static u32 cached(const u8 *mac) {
  u32 k = 0;
  while (k < known && !rf_same(marks[k].mac, mac, 6)) k++;
  if (k == known) {
    if (known < CACHE) {
      known++;
    } else {
      k = 0;
      for (u32 j = 1; j < CACHE; j++)
        if (frames - marks[j].used > frames - marks[k].used) k = j;
    }
    for (u32 b = 0; b < 6; b++) marks[k].mac[b] = mac[b];
    marks[k].mark = 0;
  }
  marks[k].used = frames;
  return k;
}

/* A MARKS answer: the hall's replaces what was known; the village's goes into the cache. */
static void answered(const u8 *entries, u32 count) {
  if (mode == HALL) {
    for (u32 k = 0; k < count; k++) {
      for (u32 b = 0; b < 6; b++) marks[k].mac[b] = entries[k * ENTRY + b];
      marks[k].mark = entries[k * ENTRY + 6];
    }
    known = count;
    return;
  }
  for (u32 a = 0; a < nasked; a++) {
    u8 mark = 0;
    for (u32 k = 0; k < count; k++)
      if (rf_same(entries + k * ENTRY, asked[a], 6)) mark = entries[k * ENTRY + 6];
    marks[cached(asked[a])].mark = mark;
  }
}

/* Asks the beacon for the hall's marks, or the village's tags', and takes the answers. */
static void ask(u8 *ctrl) {
  (void)ctrl;
  const u32 now = where();
  if (sock >= 0 && now != mode) close_socket(); /* the village's net and the hall's aren't one */
  if (now == NOWHERE) return;
  frames++;
  if (sock < 0) {
    if (frames % OPEN_EVERY) return;
    sock = rf_net_open(own_mac, NET_PORT_MARKS, SOCKET_BUFFER);
    if (sock < 0) return;
    mode = now;
    frames = 0; /* ask at once */
    asked_at = 0;
  }
  static const u8 beacon[6] = RF_BEACON_BSSID;
  if (mode == HALL && heard && !proven && hellos < HELLOS && (!hellos || frames % HELLO_EVERY == 0) &&
      linked()) {
    hello();
    hellos++;
  }
  if (mode == HALL && frames % ASK_EVERY == 0) to_beacon(MARKS_ASK, 0, 0);
  if (mode == VILLAGE && (frames - asked_at >= ASK_EVERY || (fresh && frames - asked_at >= ASK_SOON))) {
    asked_at = frames;
    ask_village();
  }
  /* Longer than an answer, so a longer one doesn't stick in the queue. */
  static u32 inbox[(RF_LINK_HEADER + 4 + MARKS_MAX * ENTRY) / 4 + 8];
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
    if (!rf_same(mac, beacon, 6) || length < RF_LINK_HEADER || inbox[0] != RF_LINK_MAGIC) continue;
    if (in[4] == CHALLENGE && length >= RF_LINK_HEADER + NONCE_LEN && linked()) {
      prove(in + RF_LINK_HEADER);
      continue;
    }
    if (in[4] == KNOWN) {
      proven = 1; /* our marks come with the next answer */
      continue;
    }
    if (in[4] == FORGET) {
      /* The server doesn't know this save's link (/unlink): forget it as link.c does, and stop. */
      hellos = HELLOS;
      struct rf_save_data *data = rf_save_data();
      if (length >= RF_LINK_HEADER + ID_LEN && linked() && rf_same(in + RF_LINK_HEADER, data->discord_id, ID_LEN)) {
        for (u32 k = 0; k < ID_LEN; k++) data->discord_id[k] = data->discord_key[k] = 0;
      }
      continue;
    }
    if (in[4] != MARKS_ANSWER || length < RF_LINK_HEADER + 4) continue;
    const u32 count = in[RF_LINK_HEADER];
    if (count > MARKS_MAX || (u32)length < RF_LINK_HEADER + 4 + count * ENTRY) continue;
    heard = 1;
    answered(in + RF_LINK_HEADER + 4, count);
  }
}

/* The unit in unit slot `slot`, or 0. */
static const u8 *unit_in(u32 slot) {
  u8 *units = *rf_marks_units;
  return units && slot < PLAYERS_COUNT ? ((u8 **)(units + UNITS_SLOTS))[slot] : 0;
}

/* The MAC of the hunter whose unit this is; 0 if it can't be told. */
static const u8 *mac_of(const u8 *unit) {
  u8 *players = *rf_marks_players, *net = *rf_marks_members;
  if (!unit || !players) return 0;
  const u32 n = *(const u16 *)(unit + HUNTER_INDEX);
  if (n >= PLAYERS_COUNT) return 0;
  if (n == players[SAVE_HUNTER]) return own_mac;
  const u8 *id = players + PLAYERS_FIRST + n * PLAYER_BYTES + PLAYER_ID;
  for (u32 l = 0; net && l < sizeof member_lists / sizeof *member_lists; l++) {
    for (u32 m = 0; m < NET_MEMBERS; m++) {
      const u8 *member = net + member_lists[l] + m * NET_MEMBER_BYTES;
      u32 any = 0; /* a member there at all: its MAC */
      for (u32 b = 0; b < 6; b++) any |= member[b];
      if (any && rf_same(member + NET_MEMBER_RECORD + PLAYER_ID, id, PLAYER_ID_BYTES)) return member;
    }
  }
  return 0;
}

/* The mark of the hunter with this MAC, 0 for none (or one this disc has no icon for). */
static u32 mark_by_mac(const u8 *mac) {
  for (u32 k = 0; mac && k < known; k++)
    if (rf_same(marks[k].mac, mac, 6)) return marks[k].mark <= MARKS ? marks[k].mark : 0;
  return 0;
}

/* Mark n (from 1) with its top left at (x, y). */
static void draw(u32 hud, u32 n, s32 x, s32 y) {
  for (u32 k = mark_starts[n - 1]; k < mark_starts[n]; k++) {
    const struct mark_rect *q = &mark_rects[k];
    rf_call9(rf_fill, hud, (u32)(x + q->x), (u32)(y + q->y), q->w, q->h, q->rgb >> 16,
             (q->rgb >> 8) & 0xff, q->rgb & 0xff, 0xff);
  }
}

/*
 * The hunter whose quest name plate has this colour (`$s0`): the only active
 * hunter in the unit table whose player number gives it; 0 if none or more.
 */
static const u8 *plate_unit(u32 colour) {
  const u32 at = colour - (u32)rf_marks_plate_colours;
  if (at % PLATE_COLOURS || at / PLATE_COLOURS >= 4) return 0;
  const u8 *found = 0;
  for (u32 slot = 0; slot < PLAYERS_COUNT; slot++) {
    const u8 *unit = unit_in(slot);
    if (!unit || !(unit[UNIT_FLAGS] & 1) || unit[UNIT_TYPE] == TYPE_COMRADE) continue;
    if ((*(const u16 *)(unit + HUNTER_INDEX) & 3) != at / PLATE_COLOURS) continue;
    if (found) return 0;
    found = unit;
  }
  return found;
}

/* A quest name plate's icon: `sprite(hud, x, y, r, g, b, sprite, 0)`, the mark in its place. */
static void plate(struct rf_menu *m) {
  const u32 mark = known ? mark_by_mac(mac_of(plate_unit((u32)m->s0))) : 0;
  if (!mark) return; /* the game draws the weapon icon */
  const s32 x = (s16)m->args[1], y = (s16)m->args[2];
  draw(m->args[0], mark, x + (ICON_W - MARK_SIZE) / 2, y + (ICON_H - MARK_SIZE) / 2);
  m->handled = 1;
  m->result = 0;
}

static void tag(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || mode != HALL) return;
  if (m->site == (u32)rf_marks_plate_site) {
    plate(m);
    return;
  }
  /* Its own call only: cap draws much of the HUD, and other features may take its other calls. */
  if (m->site != (u32)rf_marks_site) return;
  const u32 mark = known ? mark_by_mac(mac_of(unit_in(m->s2))) : 0;
  if (!mark) return; /* the game draws the weapon icon */
  const s32 x = (s16)m->args[1], y = (s16)m->args[2];
  draw(m->args[0], mark, x + (ICON_W - MARK_SIZE) / 2, y + (ICON_H - MARK_SIZE) / 2);
  m->handled = 1;
  m->result = 0;
}

/*
 * A ghost's name tag in the village (village-ghosts.c's copy_tags), its name
 * at (x, y) in the HUD layer `layer` (9 to 14): its MAC is asked about, and
 * its mark drawn where the hall's icon would be. The fill reads nothing of
 * its HUD but the layer byte (test/hunter-marks.test.ts checks each disc's),
 * so it's given one of its own.
 */
void rf_marks_tag(u32 layer, const u8 *mac, s32 x, s32 y) {
  if (mode != VILLAGE) return;
  u32 k = 0;
  while (k < nwanted && !rf_same(wanted[k].mac, mac, 6)) k++;
  if (k == nwanted) {
    if (nwanted < MARKS_MAX) {
      nwanted++;
    } else {
      /* Full: only a tag not drawn for an ask's while makes room, so the asks don't churn. */
      k = 0;
      for (u32 j = 1; j < MARKS_MAX; j++)
        if (wanted[j].seen < wanted[k].seen) k = j;
      if (frames - wanted[k].seen <= ASK_EVERY) k = MARKS_MAX;
    }
    if (k < MARKS_MAX) {
      for (u32 b = 0; b < 6; b++) wanted[k].mac[b] = mac[b];
      fresh = 1;
    }
  }
  if (k < MARKS_MAX) wanted[k].seen = frames;
  u32 mark = 0;
  for (u32 j = 0; j < known; j++) {
    if (!rf_same(marks[j].mac, mac, 6)) continue;
    marks[j].used = frames; /* on screen: kept in the cache */
    mark = marks[j].mark <= MARKS ? marks[j].mark : 0;
  }
  if (!mark) return;
  static u8 hud_layer;
  hud_layer = (u8)layer;
  draw((u32)&hud_layer - HUD_LAYER, mark, x - ICON_LEFT + (ICON_W - MARK_SIZE) / 2,
       y - ICON_UP + (ICON_H - MARK_SIZE) / 2);
}

void rf_hunter_marks_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, tag);
  rf_on(RF_HOOK_PAD, ask);
}
