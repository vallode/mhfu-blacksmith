/*
 * Elites online: a party's quest has the same ones for everyone. Elites are
 * rolled from a round kept in each save (elite.c), so every disc in an Online
 * Gathering Hall, and on its quests, says its own to the others every two
 * seconds on the features' shared socket (net-share.c), and a quest rolls in
 * the round of the hunter who posted it.
 *
 * Who that is, the game keeps: each hunter in the net manager's lists has the
 * MAC of the one whose quest they've taken, their own if they posted it.
 *
 * The Quest Board's page of a posted quest has the counter card's band, in the
 * same round. A poster not heard, as one whose disc says nothing, has none.
 */
#include "elite-share.h"

#include "game.h"
#include "net.h"
#include "rf-util.h"

extern u8 *const rf_who_members[]; /* the net manager's global */
/* page(board): draws the posted quest the Quest Board asks about, each frame; 1 where it wasn't found. */
extern const u8 rf_elite_page[];

/* The board's object: the quest it asks about, and its poster's MAC. */
#define BOARD_QUEST 4
#define BOARD_POSTER 0x1c

/* In a member of its lists: the MAC of the hunter who posted the quest they have taken, 0s with none. */
#define MEMBER_POSTER 0xb8

#define ROUND_MAGIC 0x31544c45 /* 'ELT1' */
#define SAY_EVERY 60           /* frames: 2 s */
/*
 * Hunters remembered, past a hall's: some go and others come. Kept as the
 * socket closes and opens again, as it does on the way into a quest.
 */
#define PLACES 8
/* Frames one is remembered unheard, 30 s: they may be back on a disc that says nothing. */
#define FORGET 900

struct round_packet {
  u32 magic, round;
};

static struct {
  u8 mac[6];
  u32 round;
  u32 left; /* frames until they're forgotten; 0 for a free place */
} heard[PLACES];
static u32 seen; /* rf_net_ready's */
static u32 since, said;

static u32 heard_round(const u8 *mac) {
  for (u32 k = 0; k < PLACES; k++)
    if (heard[k].left && rf_same(heard[k].mac, mac, 6)) return heard[k].round;
  return 0;
}

static void hear(const u8 *mac, u32 round) {
  if (!round) return;
  u32 k = 0, last = 0;
  for (; k < PLACES && !(heard[k].left && rf_same(heard[k].mac, mac, 6)); k++)
    if (heard[k].left < heard[last].left) last = k;
  if (k == PLACES) k = last; /* a free one, or the hunter not heard for longest */
  for (u32 b = 0; b < 6; b++) heard[k].mac[b] = mac[b];
  heard[k].round = round;
  heard[k].left = FORGET;
}

/* `poster`'s round, 0 while it's another hunter who hasn't been heard. */
static u32 round_of(const u8 *poster) {
  return rf_same(poster, rf_net_own_mac, 6) ? rf_elite_round() : heard_round(poster);
}

static void page(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled || call->game != rf_elite_page) return;
  const u8 *board = (const u8 *)call->args[0];
  call->handled = 1;
  call->result = (s32)rf_forward(call, call->args[0], call->args[1], call->args[2], call->args[3]);
  const u8 *poster = *(u8 *const *)(board + BOARD_POSTER);
  const u32 round = poster ? round_of(poster) : 0;
  if (round) rf_elite_band(*(const u16 *)(board + BOARD_QUEST), round);
}

static void pad(u8 *ctrl) {
  (void)ctrl;
  for (u32 k = 0; k < PLACES; k++)
    if (heard[k].left) heard[k].left--;
  const u32 ready = rf_net_up() ? rf_net_ready(&seen) : 0;
  if (!ready) return;
  for (const struct rf_net_packet *p = rf_net_next(0); p; p = rf_net_next(p)) {
    if (p->length != sizeof(struct round_packet) || p->data[0] != ROUND_MAGIC) continue;
    /* Two consoles on one MAC aren't told apart: the relay can't either, and their quests don't load. */
    if (!rf_same(p->mac, rf_net_own_mac, 6)) hear(p->mac, p->data[1]);
  }
  static const u8 everyone[6] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
  static struct round_packet out;
  const u32 round = rf_elite_round();
  if (ready == 1 && round == said && ++since < SAY_EVERY) return;
  since = 0;
  said = round;
  out.magic = ROUND_MAGIC;
  out.round = round;
  rf_net_send(rf_net_sock, everyone, NET_PORT_SHARED, &out, sizeof out);
}

int rf_elite_party(void) {
  const u8 *state = *rf_net_state;
  return state && NET_ONLINE(state);
}

u32 rf_elite_party_round(void) {
  static const u16 lists[] = NET_MEMBER_LISTS;
  const u8 *state = *rf_net_state, *net = *rf_who_members;
  if (!state || !NET_ONLINE(state) || !net) return 0;
  /* The hall's list, the first: the others may still have the last quest's party. */
  for (u32 m = 0; m < NET_MEMBERS; m++) {
    const u8 *member = net + lists[0] + m * NET_MEMBER_BYTES;
    if (!rf_same(member, rf_net_own_mac, 6)) continue;
    return round_of(member + MEMBER_POSTER);
  }
  return 0;
}

void rf_elite_share_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_PAD, pad);
  rf_on(RF_HOOK_MENU, page);
}
