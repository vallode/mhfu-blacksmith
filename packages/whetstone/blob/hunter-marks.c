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
 * the game is online, the blob asks for them on the features' shared socket (net-share.c):
 * MARKS_ASK, a link packet (link.c's header) to the beacon's MAC every
 * ASK_EVERY frames, answered with MARKS, a mark per hall member's MAC. A tag
 * finds its hunter's MAC through its unit (who.h).
 *
 * The server knows whose mark is whose by the linked hunter each login has
 * proven (link.c's HELLO, CHALLENGE and PROOF), and the hall is a login of
 * its own, after the village's. So a linked hunter proves itself again on
 * this socket once it opens, as link.c does in the village. FORGET (an
 * unlinked save) clears the save's link here too; a wrong proof gets no
 * answer, and WRONG only answers link.c's button entries.
 *
 * In the village the socket is the ghosts', while village-ghosts.c's net is up (the
 * game's own online state is off there), and link.c has proven the login on
 * the ghosts' socket already. The village holds far more hunters than a
 * MARKS lists, so its asks name the MACs of the tags drawn lately:
 * village-ghosts.c's rf_ghost_tags hands each tag to rf_marks_tag, which notes
 * its MAC and draws its mark, left of the name where the hall's icon would
 * be. The local hunter's own tag is the game's, with the weapon icon, so its
 * mark takes the icon's place as in the hall. The answers go into a cache by MAC, so a tag that leaves the screen
 * and comes back has its mark at once.
 *
 * A quest's name plates draw the icon with a coloured sprite routine, whose
 * hunter who.h finds from `$s0`; when it can't be told, the game's icon
 * stays. While Signal bars is switched on the plates are its own, and none
 * shows a mark, not even a hunter's with no bars.
 */
#include "beacon.h"
#include "net.h"
#include "who.h"
#include "rf-util.h"
#include "siphash.h"
#include "text-now.h"

/* Found per disc. */
extern const u8 rf_marks_cap[];      /* cap(hud, x, y, sprite): the tag's weapon icon */
extern const u8 rf_marks_site[];     /* hook 8's site for the tag's call to it */
extern const u8 rf_marks_plate_site[]; /* hook 8's site for a quest name plate's icon */
/* village-ghosts.c's (weak: not in the blob, no village marks): its net is up, with its socket. */
__attribute__((weak)) u32 rf_ghost_online_now(void);
/* ... and it prints the other hunters' tags. */
__attribute__((weak)) void rf_ghost_tags(u8 *printer);
extern u8 *const rf_printer[]; /* the text printer's global */
/* signal-bars.c's (weak: not in the blob, no bars): the bars are switched on. */
__attribute__((weak)) u32 rf_signal_on(void);

/* The marks' icons, our own sprite sheet (scripts/mark-icons.mjs, from assets/marks/). */
#include "mark-icons.h"

/* The frame's display lists (game.h's GFX_*), and the routine that links a block of commands into a HUD layer's. */
extern u8 *const rf_marks_lists[]; /* the lists object's global */
extern void rf_marks_link(u8 *lists, u32 *commands, u32 words, u32 layer);
#define LAYERS 20

#define ICON_W 12
#define ICON_H 16
#define ICON_LEFT 14 /* the icon's x, left of the name's start */
#define ICON_UP 2    /* ... and its y, above the name's */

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
#define MARKS_MAX 16
#define HELLO_BODY (ID_LEN + NAME_WORDS * 2)
#define PROOF_BODY (ID_LEN + TAG_LEN)
#define MARKS_ASK_BODY (4 + MARKS_MAX * 6)
#define ENTRY 8
#define ASK_EVERY 90  /* frames (30 a second) between asks: 3 s */
/* ... and in the village, after a new tag: well past the server's 1 s between answers, so jitter doesn't drop it. */
#define ASK_SOON 40
#define CACHE 32 /* the village's marks kept, by MAC: a crowd's nearest tags, and those just gone */

enum { NOWHERE, HALL, VILLAGE };

static u32 seen; /* rf_net_ready's */
static u32 mode; /* where the socket was taken */
static u32 frames;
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

__attribute__((weak)) u32 rf_online_lan(void);

/* Where marks are asked for now: the hall, the village with the ghosts' net up, or nowhere. */
static u32 where(void) {
  if (rf_net_up()) return rf_online_lan && rf_online_lan() ? NOWHERE : HALL;
  if (rf_ghost_online_now && rf_ghost_online_now()) return VILLAGE;
  return NOWHERE;
}

static void forget(void) {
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
  static u32 out[(RF_LINK_HEADER + MARKS_ASK_BODY + 3) / 4]; /* static: the pad hook's stack is the game's */
  _Static_assert(sizeof out >= RF_LINK_HEADER + HELLO_BODY, "HELLO fits in out");
  _Static_assert(sizeof out >= RF_LINK_HEADER + PROOF_BODY, "PROOF fits in out");
  _Static_assert(sizeof out >= RF_LINK_HEADER + MARKS_ASK_BODY, "MARKS_ASK fits in out");
  if (size > sizeof out - RF_LINK_HEADER) return;
  u8 *p = (u8 *)out;
  out[0] = RF_LINK_MAGIC;
  out[1] = type;
  for (u32 k = 0; k < size; k++) p[RF_LINK_HEADER + k] = body[k];
  rf_net_send(rf_net_sock, beacon, NET_PORT_SHARED, out, RF_LINK_HEADER + size);
}

/* HELLO: the hunter's ID, and no save name (the server only reads it on linking). */
static void hello(void) {
  u8 body[HELLO_BODY]; /* not `= {0}`: clang zeroes that with memset, which the blob hasn't */
  for (u32 k = 0; k < sizeof body; k++) body[k] = k < ID_LEN ? rf_save_data()->discord_id[k] : 0;
  to_beacon(HELLO, body, sizeof body);
}

/* PROOF: the ID, and SipHash-2-4(key, nonce ‖ this MAC). */
static void prove(const u8 *nonce) {
  u8 message[NONCE_LEN + 6], body[PROOF_BODY];
  for (u32 k = 0; k < NONCE_LEN; k++) message[k] = nonce[k];
  for (u32 k = 0; k < 6; k++) message[NONCE_LEN + k] = rf_net_own_mac[k];
  for (u32 k = 0; k < ID_LEN; k++) body[k] = rf_save_data()->discord_id[k];
  rf_siphash24(rf_save_data()->discord_key, message, sizeof message, body + ID_LEN);
  to_beacon(PROOF, body, sizeof body);
}

/* The village's ask: the MACs of the tags drawn in the last ASK_EVERY frames, the others forgotten. */
static void ask_village(void) {
  u8 body[MARKS_ASK_BODY];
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
  /* The village's net and the hall's aren't one: net-share.c opens it again for the other. */
  const u32 ready = now != NOWHERE ? rf_net_ready(&seen) : 0;
  if (ready != 1 && mode != NOWHERE) forget();
  if (!ready) return;
  frames++;
  if (ready == 2) {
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
  for (const struct rf_net_packet *p = rf_net_next(0); p; p = rf_net_next(p)) {
    const u8 *in = (const u8 *)p->data;
    const u32 length = p->length;
    if (!rf_same(p->mac, beacon, 6) || length < RF_LINK_HEADER || p->data[0] != RF_LINK_MAGIC) continue;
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
    if (in[4] != RF_MARKS || length < RF_LINK_HEADER + 4) continue;
    const u32 count = in[RF_LINK_HEADER];
    if (count > MARKS_MAX || (u32)length < RF_LINK_HEADER + 4 + count * ENTRY) continue;
    heard = 1;
    answered(in + RF_LINK_HEADER + 4, count);
  }
}

/* The mark of the hunter with this MAC, 0 for none (or one this disc has no icon for). */
static u32 mark_by_mac(const u8 *mac) {
  for (u32 k = 0; mac && k < known; k++)
    if (rf_same(marks[k].mac, mac, 6)) return marks[k].mark <= MARKS ? marks[k].mark : 0;
  return 0;
}

/*
 * Mark n (from 1) with its top left at (x, y), `size` sixteenths of its own size (WHOLE down to 10, even),
 * in the HUD layer `layer`: one sprite off our sheet, which has each size drawn already. It's linked into the
 * frame's list as the game links its own (`cap`, EU 0x0882A9DC): the vertices in the list's buffer, then the
 * commands, then link(), which overwrites the last two words. ratio.c moves its vertices with everyone's.
 * The game sets its texture again before each sprite, so ours stays set for nobody.
 */
#define WHOLE 16
#define VERTEX_WORDS 6 /* two corners */
#define COMMANDS 20
static u32 ge(u32 op, u32 value) { return op << 24 | (value & 0xffffff); }
static void draw(u32 layer, u32 n, s32 x, s32 y, u32 size) {
  u8 *const lists = *rf_marks_lists;
  if (layer >= LAYERS) return;
  u32 **const filled = (u32 **)(lists + GFX_LIST_END);
  u32 *const block = *filled;
  const u8 *const list = lists + GFX_LISTS + *(u32 *)(lists + GFX_INDEX) * GFX_LIST_BYTES;
  if ((u32)((u8 *)(block + VERTEX_WORDS + COMMANDS) - list) >= GFX_LIST_BYTES) return; /* full: the game draws no more either */
  u32 step = (WHOLE - size) / MARK_STEP;
  if (step >= MARK_SIZES) step = MARK_SIZES - 1;
  const struct mark_cell *const cell = &mark_cells[n - 1][step];
  const u32 pixels = (u32)mark_sheet, palette = (u32)mark_palettes[n - 1];
  u32 *o = block;
  /* A corner: where on the sheet, white, where on the screen. */
  for (u32 k = 0; k < 2; k++) {
    const u32 across = k ? cell->size : 0;
    *o++ = (cell->v + across) << 16 | (cell->u + across);
    *o++ = (u32)(x + (s32)across) << 16 | 0xffff;
    *o++ = (u32)(y + (s32)across) & 0xffff;
  }
  *o++ = ge(0xc2, 0); /* not swizzled */
  *o++ = ge(0xc3, 4); /* 4 bits a pixel */
  *o++ = ge(0xa0, pixels);
  *o++ = ge(0xa8, (pixels >> 8 & 0xff0000) | MARK_SHEET_W);
  *o++ = ge(0xb8, MARK_SHEET_LOG2);
  *o++ = ge(0xc5, 0xff03); /* the palette's colours are RGBA8888 */
  *o++ = ge(0xb0, palette);
  *o++ = ge(0xb1, palette >> 8 & 0xff0000);
  *o++ = ge(0xc4, 2); /* 16 of them */
  *o++ = ge(0xcb, 0);
  *o++ = ge(0xc6, 0); /* nearest: the game's text leaves it linear, which blurs a mark on a bigger or squashed screen */
  *o++ = ge(0x1e, 1);
  *o++ = ge(0xc9, 0x100); /* its colours and its alpha, times the vertices' */
  *o++ = ge(0x50, 1);
  *o++ = ge(0x12, 0x800116); /* u16 texels, 5551 colour, s16 screen pixels */
  *o++ = ge(0x10, (u32)block >> 8 & 0xff0000);
  *o++ = ge(0x01, (u32)block);
  *o++ = ge(0x04, 0x060002); /* a sprite: two vertices */
  *o++ = ge(0x10, 0); /* the jump to the layer's next block, link()'s to write */
  *o++ = ge(0x08, 0);
  *filled = o;
  rf_marks_link(lists, block + VERTEX_WORDS, (u32)(o - block) - VERTEX_WORDS, layer);
}

/* A quest name plate's icon: `sprite(hud, x, y, r, g, b, sprite, 0)`, the mark in its place. */
static void plate(struct rf_menu *m) {
  if (rf_signal_on && rf_signal_on()) return; /* the bars, or the weapon icon without them */
  const u32 mark = known ? mark_by_mac(rf_who_mac(rf_who_plate_unit((u32)m->s0), rf_net_own_mac)) : 0;
  if (!mark) return; /* the game draws the weapon icon */
  const s32 x = (s16)m->args[1], y = (s16)m->args[2];
  draw(*(u8 *)(m->args[0] + HUD_LAYER), mark, x + (ICON_W - MARK_SIZE) / 2, y + (ICON_H - MARK_SIZE) / 2, WHOLE);
  m->handled = 1;
  m->result = 0;
}

/* A tag drawn in the village: its MAC is one the asks name. */
static void want(const u8 *mac) {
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
      if (frames - wanted[k].seen <= ASK_EVERY) return;
    }
    for (u32 b = 0; b < 6; b++) wanted[k].mac[b] = mac[b];
    fresh = 1;
  }
  wanted[k].seen = frames;
}

/* A village tag's mark, 0 for none: asked about, and kept in the cache while it's on screen. */
static u32 village_mark(const u8 *mac) {
  want(mac);
  for (u32 k = 0; k < known; k++)
    if (rf_same(marks[k].mac, mac, 6)) marks[k].used = frames;
  return mark_by_mac(mac);
}

static void tag(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || mode == NOWHERE) return;
  if (m->site == (u32)rf_marks_plate_site) {
    if (mode == HALL) plate(m);
    return;
  }
  /* Its own call only: cap draws much of the HUD, and other features may take its other calls. */
  if (m->site != (u32)rf_marks_site) return;
  /* A tag goes over the ones before it whole, its icon too, and the local hunter's over the village's. */
  if (mode == VILLAGE && rf_ghost_tags) rf_ghost_tags(*rf_printer);
  rf_text_now(*rf_printer);
  const u8 *mac = rf_who_mac(rf_who_unit(m->s2), rf_net_own_mac);
  /* In the village the game's own tags are the local hunter's and the ghosts' templates', which are nobody's. */
  if (mode == VILLAGE && mac != rf_net_own_mac) return;
  const u32 mark = mode == VILLAGE ? village_mark(mac) : mark_by_mac(mac);
  if (!mark) return; /* the game draws the weapon icon */
  const s32 x = (s16)m->args[1], y = (s16)m->args[2];
  draw(*(u8 *)(m->args[0] + HUD_LAYER), mark, x + (ICON_W - MARK_SIZE) / 2, y + (ICON_H - MARK_SIZE) / 2, WHOLE);
  m->handled = 1;
  m->result = 0;
}

/*
 * A ghost's name tag in the village (village-ghosts.c's rf_ghost_tag, before it prints the name), its name
 * at (x, y) in the HUD layer `layer` (9 to 14), its glyphs `glyph_w` wide (16,
 * or less for a hunter far away; the mark shrinks with it): its MAC is asked about, and
 * its mark drawn where the hall's icon would be.
 */
void rf_marks_tag(u32 layer, const u8 *mac, s32 x, s32 y, u32 glyph_w) {
  const s32 size = (s32)glyph_w; /* a full-size name's glyphs are WHOLE wide */
  if (mode != VILLAGE) return;
  const u32 mark = village_mark(mac);
  if (!mark) return;
  rf_text_now(*rf_printer); /* over the names of the hunters behind */
  draw(layer, mark, x + ((-ICON_LEFT + (ICON_W - MARK_SIZE) / 2) * size >> 4), /* to the left and up, not to 0 */
       y + ((-ICON_UP + (ICON_H - MARK_SIZE) / 2) * size >> 4), glyph_w);
}

void rf_hunter_marks_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, tag);
  rf_on(RF_HOOK_PAD, ask);
  rf_net_village = 1;
}
