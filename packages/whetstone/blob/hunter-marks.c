/*
 * Hunter marks (online.marks, with online.play): the mark a hunter's
 * Discord account has earned, on their name tag in the Online Gathering
 * Hall in place of the weapon-class icon. A hunter with no mark
 * keeps the icon. src/patches/hunter-marks.ts finds the addresses below and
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
 */
#include "beacon.h"
#include "game.h"
#include "rf.h"
#include "siphash.h"

/* Found per disc. */
extern const u8 rf_marks_cap[];      /* cap(hud, x, y, sprite): the tag's weapon icon */
extern const u8 rf_marks_site[];     /* hook 8's site for the tag's call to it */
extern const u8 rf_fill[];           /* fill(hud, x, y, w, h, r, g, b, [sp] alpha) */
extern u8 *const rf_marks_state[];   /* the global holding the network state */
extern const u8 rf_marks_link[];     /* the game's net code's state: +0 its phase, +5 how far it's up */
extern u8 *const rf_marks_players[]; /* the players table's global */
extern u8 *const rf_marks_units[];   /* the unit manager's global */
extern u8 *const rf_marks_members[]; /* the net manager's global: the hall's members */
extern const u8 rf_marks_pdp_create[];
extern const u8 rf_marks_pdp_delete[];
extern const u8 rf_marks_pdp_send[];
extern const u8 rf_marks_pdp_recv[];
extern const u8 rf_marks_ether[]; /* sceNetGetLocalEtherAddr */
/* Constants, not addresses. */
extern const u8 rf_marks_online[]; /* the network state's online word's offset (bit 0) */

/* The marks' icons, as fills (scripts/mark-icons.mjs, from assets/marks/). */
#include "mark-icons.h"

#define ICON_W 12
#define ICON_H 16

/* The players table and its records (wardrobe.c's). */
#define OWN 0x28 /* the local hunter's player number */
#define HUNTER_ID 0x81
#define HUNTER_ID_BYTES 8
#define PLAYERS 6
#define UNIT_PLAYER 0x1e6 /* u16: the unit's player number */
/* The net manager's lists (the hall's members, a second list, the quest's), 4 members of 0xC8. */
static const u16 member_lists[] = {0x57c, 0x89c, 0xbc0};
#define MEMBERS 4
#define MEMBER_BYTES 0xc8
#define MEMBER_RECORD 0x10 /* a member's record +0x10.. is at the member's +0x20 */

/* The packets (apps/adhoc-server/src/marks.ts). */
#define MARKS_PORT 20103 /* the Wardrobe's is 20102 */
#define MAGIC 0x314b4e4c /* 'LNK1' */
#define HEADER 8
enum { HELLO = 1, CHALLENGE, PROOF, KNOWN, FORGET };
#define ID_LEN 16
#define NONCE_LEN 16
#define TAG_LEN 8
#define NAME_WORDS 10
#define HELLO_EVERY 150 /* frames between HELLOs until the server answers: 5 s */
#define HELLOS 4
#define MARKS_ASK 11
#define MARKS_ANSWER 12
#define MARKS_MAX 16
#define ENTRY 8
#define ASK_EVERY 90  /* frames (30 a second) between asks: 3 s */
#define OPEN_EVERY 30 /* frames between tries to open the socket: 1 s */
#define WOULD_BLOCK 0x80410709
#define NET_UP 1
#define NET_PROGRESS 5
#define NET_ALL_UP 4
#define SOCKET_BUFFER 0x400
#define READS 4

static s32 sock = -1;
static u32 frames;
static u8 own_mac[6];
static u32 known;  /* marks heard, in `marks` */
static u32 proven; /* the server answered this socket's proof */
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
} marks[MARKS_MAX];

/* Online, and the game's ad hoc net all up (wardrobe.c's `online`). */
static int online(void) {
  const u8 *state = *rf_marks_state;
  return state && (*(const u32 *)(state + (u32)rf_marks_online) & 1) &&
         rf_marks_link[0] == NET_UP && rf_marks_link[NET_PROGRESS] == NET_ALL_UP;
}

static int same(const u8 *a, const u8 *b, u32 n) {
  u32 k = 0;
  while (k < n && a[k] == b[k]) k++;
  return k == n;
}

static void close_socket(void) {
  if (sock >= 0) ((s32(*)(s32, u32))rf_marks_pdp_delete)(sock, 0);
  sock = -1;
  known = proven = hellos = heard = 0;
}

static u32 linked(void) {
  u32 any = 0;
  for (u32 k = 0; k < ID_LEN; k++) any |= rf_save_data()->discord_id[k];
  return any;
}

/* A link packet to the beacon (link.c's layout): its header, then `body`. */
static void to_beacon(u32 type, const u8 *body, u32 size) {
  static const u8 beacon[6] = RF_BEACON_BSSID;
  static u32 out[(HEADER + ID_LEN + NAME_WORDS * 2) / 4]; /* static: the pad hook's stack is the game's */
  u8 *p = (u8 *)out;
  out[0] = MAGIC;
  out[1] = type;
  for (u32 k = 0; k < size; k++) p[HEADER + k] = body[k];
  rf_call8(rf_marks_pdp_send, (u32)sock, (u32)beacon, MARKS_PORT, (u32)out, HEADER + size, 0, 1, 0);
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

/* Asks the beacon for the hall's marks, and takes the answers. */
static void ask(u8 *ctrl) {
  (void)ctrl;
  if (!online()) {
    close_socket();
    return;
  }
  frames++;
  if (sock < 0) {
    if (frames % OPEN_EVERY) return;
    ((s32(*)(u8 *))rf_marks_ether)(own_mac);
    sock = ((s32(*)(const u8 *, u32, u32, u32))rf_marks_pdp_create)(own_mac, MARKS_PORT,
                                                                     SOCKET_BUFFER, 0);
    if (sock < 0) return;
    frames = 0; /* ask at once */
  }
  static const u8 beacon[6] = RF_BEACON_BSSID;
  if (heard && !proven && hellos < HELLOS && (!hellos || frames % HELLO_EVERY == 0) && linked()) {
    hello();
    hellos++;
  }
  if (frames % ASK_EVERY == 0) to_beacon(MARKS_ASK, 0, 0);
  /* Longer than an answer, so a longer one doesn't stick in the queue. */
  static u32 inbox[(HEADER + 4 + MARKS_MAX * ENTRY) / 4 + 8];
  for (u32 n = 0; n < READS; n++) {
    u8 mac[6];
    u16 port;
    s32 length = sizeof inbox;
    const u32 r = rf_call8(rf_marks_pdp_recv, (u32)sock, (u32)mac, (u32)&port, (u32)inbox,
                           (u32)&length, 0, 1, 0);
    if (r == WOULD_BLOCK) break;
    if ((s32)r < 0) {
      close_socket(); /* gone: opened again later */
      break;
    }
    const u8 *in = (const u8 *)inbox;
    if (!same(mac, beacon, 6) || length < HEADER || inbox[0] != MAGIC) continue;
    if (in[4] == CHALLENGE && length >= HEADER + NONCE_LEN && linked()) {
      prove(in + HEADER);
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
      if (length >= HEADER + ID_LEN && linked() && same(in + HEADER, data->discord_id, ID_LEN)) {
        for (u32 k = 0; k < ID_LEN; k++) data->discord_id[k] = data->discord_key[k] = 0;
      }
      continue;
    }
    if (in[4] != MARKS_ANSWER || length < HEADER + 4) continue;
    const u32 count = in[HEADER];
    if (count > MARKS_MAX || (u32)length < HEADER + 4 + count * ENTRY) continue;
    heard = 1;
    for (u32 k = 0; k < count; k++) {
      const u8 *e = in + HEADER + 4 + k * ENTRY;
      for (u32 b = 0; b < 6; b++) marks[k].mac[b] = e[b];
      marks[k].mark = e[6];
    }
    known = count;
  }
}

/* The MAC of the hunter in unit slot `slot`; 0 if it can't be told. */
static const u8 *mac_of(u32 slot) {
  u8 *units = *rf_marks_units, *players = *rf_marks_players, *net = *rf_marks_members;
  if (!units || !players || slot >= PLAYERS) return 0;
  const u8 *unit = ((u8 **)(units + UNITS_SLOTS))[slot];
  if (!unit) return 0;
  const u32 n = *(const u16 *)(unit + UNIT_PLAYER);
  if (n >= PLAYERS) return 0;
  if (n == players[OWN]) return own_mac;
  const u8 *id = players + PLAYERS_FIRST + n * PLAYER_BYTES + HUNTER_ID;
  for (u32 l = 0; net && l < sizeof member_lists / sizeof *member_lists; l++) {
    for (u32 m = 0; m < MEMBERS; m++) {
      const u8 *member = net + member_lists[l] + m * MEMBER_BYTES;
      u32 any = 0; /* a member there at all: its MAC */
      for (u32 b = 0; b < 6; b++) any |= member[b];
      if (any && same(member + MEMBER_RECORD + HUNTER_ID, id, HUNTER_ID_BYTES)) return member;
    }
  }
  return 0;
}

/* The mark of the hunter in unit slot `slot`, 0 for none (or one this disc has no icon for). */
static u32 mark_of(u32 slot) {
  const u8 *mac = known ? mac_of(slot) : 0;
  for (u32 k = 0; mac && k < known; k++)
    if (same(marks[k].mac, mac, 6)) return marks[k].mark <= MARKS ? marks[k].mark : 0;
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

static void tag(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  /* Its own call only: cap draws much of the HUD, and other features may take its other calls. */
  if (m->handled || m->site != (u32)rf_marks_site) return;
  const u32 mark = mark_of(m->s2);
  if (!mark) return; /* the game draws the weapon icon */
  const s32 x = (s16)m->args[1], y = (s16)m->args[2];
  draw(m->args[0], mark, x + (ICON_W - MARK_SIZE) / 2, y + (ICON_H - MARK_SIZE) / 2);
  m->handled = 1;
  m->result = 0;
}

void rf_hunter_marks_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, tag);
  rf_on(RF_HOOK_PAD, ask);
}
