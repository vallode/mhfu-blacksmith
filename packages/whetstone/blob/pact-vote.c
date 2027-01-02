/*
 * The Hunter's Pact vote on an online quest (pact.enabled with online.play):
 * the hunters on it are offered the same three pacts and vote on them, and
 * what's decided holds for every one of them. pact.c draws and keeps the
 * pacts; this is the vote's talk with the server
 * (apps/adhoc-server/src/pacts.ts), which runs it: the hunters on the quest,
 * one seed for the penalties' draw, the penalties that fit them all, and the
 * decision (the host's, for now). The host's PACTs also say what its three
 * cards pay (rf_vote_deal), and the states hand that to every hunter.
 *
 * While pact.c waits on a vote (rf_vote_begin to rf_vote_end), the pad hook
 * sends PACT, a link packet (link.c's header) to the beacon's MAC from the
 * features' shared socket (net-share.c), every SEND_EVERY frames and at once when this hunter's
 * votes change, until the vote is decided; each PACT_STATE that comes back
 * is kept in `vote`. With no answer for LOST_FRAMES (no server, or one
 * without pacts), for LOST_HEARD once a state has come (its relay socket
 * opening again, or the server restarting, which keeps the round), or no
 * decision GRACE after the first open vote's time ran out, however many states come (a slow link, whose late states would hold
 * the hunter in the window for minutes), the vote is lost, and this hunter's
 * quest has no pacts. Each PACT names its departure (a frame count, never 0),
 * so the server tells a retry whose answer was lost from the party going out
 * on the same quest again.
 *
 * Soullink, once sealed (rf_soul_begin to rf_soul_end): the same socket
 * (kept for LINGER frames after the vote, for the seal to take it up)
 * sends SOUL, this hunter's own changes to its health so far and its
 * faints, every
 * SOUL_EVERY frames, and within SOUL_SOON of a change; each SOUL_STATE that
 * comes back (the shared health, how much of this hunter's changes it has
 * counted, and the times it ran out on them) is kept in `soul`. With no
 * answer for LOST_FRAMES, `soul.heard` is cleared until one comes, and
 * pact.c leaves the hunter's health its own.
 */
#include "beacon.h"
#include "net.h"
#include "rf-util.h"

__attribute__((weak)) u32 rf_online_lan(void);

#define PACT 17 /* event quests' are 13 to 16 */
#define PACT_STATE 18
#define SOUL 19
#define SOUL_STATE 20
#define SOUL_BODY 12
#define SOUL_STATE_BODY 16
#define SOUL_EVERY 15 /* frames between SOULs with nothing new: half a second */
#define SOUL_SOON 3   /* and at most this often with a change: ten a second */
#define VERSION 1
#define FRESH 2 /* PACT's flags: no PACT_STATE for this quest yet */
#define BODY 12
#define STATE_HEAD 16
#define CARDS_BYTES (RF_VOTE_CARDS * sizeof(struct rf_vote_card)) /* after PACT's body (the host's), and PACT_STATE's voters */
#define VOTER 24 /* MAC [6], votes, 0, name UTF-16 [RF_VOTE_NAME] */
#define SEND_EVERY 30   /* frames (30 a second) between PACTs: 1 s */
#define LOST_FRAMES 300 /* frames with no answer before the vote's lost: 10 s */
#define LOST_HEARD 600  /* ... and with none since the last, once one came: 20 s */
/* Frames past the first open vote's time left that a decision may take to come: 10 s, for the link. */
#define GRACE 300
#define LINGER 90       /* frames the socket stays open after the vote, for Soullink: 3 s */

static struct rf_vote vote;
static u8 asking;  /* between rf_vote_begin and rf_vote_end */
static u8 fresh;   /* no PACT_STATE yet */
static u8 due;     /* the votes changed: send at once */
static u8 flags;
static u8 mine;    /* this hunter's votes */
static u8 dealing; /* this hunter is the host, and `dealt` is what its cards pay */
static struct rf_vote_card dealt[RF_VOTE_CARDS];
static u16 quest;
static u32 kinds;
static u32 frames; /* since the last PACT */
static u32 quiet;  /* since the last PACT_STATE */
static u32 deadline; /* frames until the vote's lost, from its first open state; 0 before one */
static u32 departure; /* this departure's, in PACT */
static u32 clock;     /* frames since boot: the departures' numbers */
static u32 seen; /* rf_net_ready's */
/* Soullink's part. */
static struct rf_soul soul;
static u8 souling; /* between rf_soul_begin and rf_soul_end */
static u8 soul_due;
static u32 soul_seed;
static s32 soul_sum;
static u16 soul_faints;
static u8 linger; /* frames left before the decided vote's socket closes */

/* Lets the shared socket go: the next to use it takes it as new, and says everything again. */
static void close_socket(void) { seen = 0; }

static int over(void) { return vote.phase >= RF_VOTE_DECIDED; }

struct rf_vote *rf_vote_begin(u32 q, u32 f, u32 k) {
  quest = (u16)q;
  flags = (u8)f;
  kinds = k;
  mine = 0;
  dealing = 0;
  vote.count = vote.taken = vote.dealt = 0;
  vote.host = vote.me = RF_VOTE_NOBODY;
  vote.left = 0;
  vote.seed = vote.kinds = 0;
  linger = 0;
  if (rf_online_lan && rf_online_lan()) {
    asking = 0;
    vote.phase = RF_VOTE_NONE;
    return &vote;
  }
  fresh = due = 1;
  frames = quiet = deadline = 0;
  departure = (clock & 0xffffff) | 1;
  vote.phase = RF_VOTE_ASKING;
  asking = 1;
  return &vote;
}

void rf_vote_cast(u32 votes) {
  if ((u8)votes == mine) return;
  mine = (u8)votes;
  due = 1;
}

/* Copies the cards over `to`; whether they differed. */
static int copy_cards(void *to, const void *from) {
  if (rf_same(to, from, CARDS_BYTES)) return 0;
  for (u32 k = 0; k < CARDS_BYTES; k++) ((u8 *)to)[k] = ((const u8 *)from)[k];
  return 1;
}

void rf_vote_deal(const struct rf_vote_card *cards) {
  if (copy_cards(dealt, cards) || !dealing) due = 1;
  dealing = 1;
}

void rf_vote_end(void) {
  asking = 0;
  if (!souling) close_socket();
}

u32 rf_vote_late(const struct rf_pact_deal *deal) {
  if (!deal->seed || !(flags & RF_VOTE_ELIGIBLE) || (kinds & deal->kinds) != deal->kinds) return 0;
  asking = 0;
  vote.phase = RF_VOTE_DECIDED;
  vote.count = 0;
  vote.host = vote.me = RF_VOTE_NOBODY;
  vote.left = 0;
  vote.seed = deal->seed;
  vote.kinds = deal->kinds;
  vote.taken = deal->taken & 7;
  vote.dealt = deal->dealt;
  copy_cards(vote.cards, deal->cards);
  return 1;
}

struct rf_soul *rf_soul_begin(u32 seed) {
  soul_seed = seed;
  soul_sum = 0;
  soul_faints = 0;
  linger = 0;
  soul.heard = 0;
  soul.faints = 0;
  soul.pool = RF_SOUL_FULL;
  soul.counted = 0;
  souling = soul_due = 1;
  frames = quiet = 0;
  return &soul;
}

void rf_soul_post(s32 sum, u32 faints) {
  if (sum == soul_sum && (u16)faints == soul_faints) return;
  soul_sum = sum;
  soul_faints = (u16)faints;
  soul_due = 1;
}

void rf_soul_end(void) {
  souling = 0;
  soul.heard = 0;
  if (!asking) close_socket();
}

static void send(void) {
  static const u8 beacon[6] = RF_BEACON_BSSID;
  static u32 out[(RF_LINK_HEADER + BODY + CARDS_BYTES) / 4]; /* static: the pad hook's stack is the game's */
  u8 *p = (u8 *)out;
  out[0] = RF_LINK_MAGIC;
  out[1] = PACT;
  p[RF_LINK_HEADER] = (u8)quest;
  p[RF_LINK_HEADER + 1] = (u8)(quest >> 8);
  p[RF_LINK_HEADER + 2] = (u8)(flags | (fresh ? FRESH : 0));
  p[RF_LINK_HEADER + 3] = VERSION;
  out[(RF_LINK_HEADER + 4) / 4] = kinds;
  out[(RF_LINK_HEADER + 8) / 4] = mine | departure << 8;
  if (dealing) copy_cards(p + RF_LINK_HEADER + BODY, dealt);
  rf_net_send(rf_net_sock, beacon, NET_PORT_SHARED, out, RF_LINK_HEADER + BODY + (dealing ? CARDS_BYTES : 0));
  frames = 0;
  due = 0;
}

static u32 get32(const u8 *p) { return p[0] | (u32)p[1] << 8 | (u32)p[2] << 16 | (u32)p[3] << 24; }

static void send_soul(void) {
  static const u8 beacon[6] = RF_BEACON_BSSID;
  static u32 out[(RF_LINK_HEADER + SOUL_BODY) / 4];
  out[0] = RF_LINK_MAGIC;
  out[1] = SOUL;
  out[RF_LINK_HEADER / 4] = soul_seed;
  out[(RF_LINK_HEADER + 4) / 4] = (u32)soul_sum;
  out[(RF_LINK_HEADER + 8) / 4] = VERSION | (u32)soul_faints << 16;
  rf_net_send(rf_net_sock, beacon, NET_PORT_SHARED, out, RF_LINK_HEADER + SOUL_BODY);
  frames = 0;
  soul_due = 0;
}

/* A SOUL_STATE for this quest's Soullink, into `soul`. */
static void take_soul(const u8 *in, s32 length) {
  if (!souling || length < RF_LINK_HEADER + SOUL_STATE_BODY || get32(in + RF_LINK_HEADER) != soul_seed) return;
  const s32 pool = (s32)get32(in + RF_LINK_HEADER + 4);
  if (pool < 0 || pool > RF_SOUL_FULL) return;
  quiet = 0;
  soul.pool = pool;
  soul.counted = (s32)get32(in + RF_LINK_HEADER + 8);
  soul.faints = (u16)(in[RF_LINK_HEADER + 12] | (u32)in[RF_LINK_HEADER + 13] << 8);
  soul.heard = 1;
}

/* A PACT_STATE for this quest, into `vote`. */
static void take(const u8 *in, s32 length) {
  const u32 count = in[RF_LINK_HEADER + 3];
  if (count > RF_VOTE_VOTERS || (u32)length < RF_LINK_HEADER + STATE_HEAD + count * VOTER) return;
  if ((in[RF_LINK_HEADER] | (u32)in[RF_LINK_HEADER + 1] << 8) != quest) return;
  const u32 phase = in[RF_LINK_HEADER + 2];
  if (phase > RF_VOTE_NONE) return;
  /* Once decided, it stays so: a late copy of an earlier state changes nothing. */
  if (over()) return;
  fresh = 0;
  quiet = 0;
  vote.phase = (u8)phase;
  vote.count = (u8)count;
  vote.seed = get32(in + RF_LINK_HEADER + 4);
  vote.kinds = get32(in + RF_LINK_HEADER + 8);
  /* Tenths of a second to frames; the first open state sets the deadline, which a late one can't put off. */
  u32 left = (in[RF_LINK_HEADER + 12] | (u32)in[RF_LINK_HEADER + 13] << 8) * 3;
  if (phase == RF_VOTE_OPEN && !deadline) deadline = left + GRACE;
  if (deadline) {
    const u32 most = deadline > GRACE ? deadline - GRACE : 0;
    if (left > most) left = most;
  }
  vote.left = (u16)left;
  vote.taken = in[RF_LINK_HEADER + 14] & 7;
  vote.host = in[RF_LINK_HEADER + 15] < count ? in[RF_LINK_HEADER + 15] : RF_VOTE_NOBODY;
  vote.me = RF_VOTE_NOBODY;
  for (u32 k = 0; k < count; k++) {
    const u8 *v = in + RF_LINK_HEADER + STATE_HEAD + k * VOTER;
    vote.votes[k] = v[6];
    for (u32 c = 0; c < RF_VOTE_NAME; c++) vote.names[k][c] = (u16)(v[8 + 2 * c] | (u32)v[9 + 2 * c] << 8);
    if (rf_same(v, rf_net_own_mac, 6)) vote.me = (u8)k;
  }
  /* The host's cards, once it has said (a server or a host's disc from before them never does). */
  const u32 cards = RF_LINK_HEADER + STATE_HEAD + count * VOTER;
  if ((u32)length >= cards + CARDS_BYTES && (copy_cards(vote.cards, in + cards) || !vote.dealt)) {
    if (!++vote.dealt) vote.dealt = 1;
  }
}

static void receive(void) {
  static const u8 beacon[6] = RF_BEACON_BSSID;
  for (const struct rf_net_packet *p = rf_net_next(0); p; p = rf_net_next(p)) {
    const u8 *in = (const u8 *)p->data;
    const s32 length = p->length;
    if (!rf_same(p->mac, beacon, 6) || length < RF_LINK_HEADER || p->data[0] != RF_LINK_MAGIC) continue;
    if (in[4] == SOUL_STATE) take_soul(in, length);
    else if (in[4] == PACT_STATE && asking && length >= RF_LINK_HEADER + STATE_HEAD) take(in, length);
  }
}


/* Soullink's talk, after the vote. */
static void soul_tick(void) {
  if (!rf_net_up()) {
    soul.heard = 0;
    close_socket();
    return;
  }
  if (++quiet > LOST_FRAMES) soul.heard = 0;
  const u32 ready = rf_net_ready(&seen);
  if (!ready) return;
  if (ready == 2) {
    soul_due = 1;
    frames = SOUL_SOON;
  }
  ++frames;
  if ((soul_due && frames >= SOUL_SOON) || frames >= SOUL_EVERY) send_soul();
  receive();
}

static void tick(u8 *ctrl) {
  (void)ctrl;
  clock++;
  /* Decided: the vote's done with the socket, which Soullink keeps if it's sealed, or soon is. */
  if (asking && over()) {
    asking = 0;
    if (!souling) linger = LINGER;
  }
  if (!asking) {
    if (souling) soul_tick();
    else if (linger && !--linger) close_socket();
    return;
  }
  if (vote.left) vote.left--;
  if (++quiet > (fresh ? LOST_FRAMES : LOST_HEARD) || (deadline && !--deadline) || !rf_net_up()) {
    vote.phase = RF_VOTE_LOST;
    close_socket();
    return;
  }
  const u32 ready = rf_net_ready(&seen);
  if (!ready) return;
  if (ready == 2) due = 1;
  if (due || ++frames >= SEND_EVERY) send();
  receive();
}

void rf_pact_vote_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_PAD, tick);
}
