/*
 * Faster Quest Board (online.questBoard): in an Online Gathering Hall, picking
 * a posted quest on the board says "Processing..." for less time.
 * src/patches/quest-board.ts finds the calls below.
 *
 * The file of an Event Quest comes from the hunter who posted it, PARTS parts
 * of PART_BYTES each (the last LAST_BYTES). The game asks for one, and for the
 * next only once that's in: a round trip and a frame or two each, 37 times.
 * The host answers each ask by itself, by the part's number, and keeps
 * nothing between them, so here WINDOW of them are asked for at a time, of any
 * host. The game's own step still runs the rest: the ask before the file, the
 * host gone, its waits before it asks again or gives up, and the end.
 *
 * - The step (rf_board_file, once a frame while a file is coming) is taken
 *   with the transfer: its "part asked for" byte is held at 1, so the step
 *   asks for nothing by itself, until every part is in; then it's told that
 *   the last one came. Its number is the first part missing, so the game's
 *   own repeat asks for one that's needed.
 * - The copy of a part that came in (memcpy) says which it is. The game
 *   clears the byte after it, which would drop the next part of the same
 *   frame: src/patches/quest-board.ts takes that word out.
 *
 * And the board's own step (rf_board_step) shows "Processing..." for SHOWN
 * frames whatever it waits for, before it asks for a file and as it reads the
 * quest from the disc: here for one.
 */
#include "rf.h"

extern const u8 rf_board_step[]; /* step(board): the board's, once a frame */
extern const u8 rf_board_file[]; /* step(transfer) */
extern const u8 rf_board_send[]; /* send(net, mac, type, body) */
extern u8 *const rf_board_net[]; /* the net manager's global */
extern const u8 rf_board_part_site[]; /* hook 8's site for the copy of a part */

/* The transfer, at +0x1B00 in the net manager. */
#define TRANSFER_AT 0x1b00
struct transfer {
  u8 active, pad1[3];
  u8 *to;
  u32 phase; /* 0 the quest's asked about, 1 the file's coming */
  u8 asked, pad2[3];
  s32 wait; /* frames until the game asks again */
  s32 part; /* the one asked for last */
  u8 mac[8];
  u32 result;
  s8 tries, pad3[3];
};
_Static_assert(__builtin_offsetof(struct transfer, tries) == 0x24, "the game's transfer");
#define COMING 1
#define WAIT 150 /* the game's own, and its tries */
#define TRIES 5

/* A part's packet has its bytes here, and its sender's MAC this far before itself. */
#define PART_DATA 0x1c
#define SENDER 0x20

#define ASK_PART 4 /* the message: a part's number */
#define PARTS 37
#define PART_BYTES 0x2e0
#define LAST_BYTES 0x80 /* 36 parts and this are 0x6800 */
/* Parts asked for at once. All of them may come before the game reads one, and
 * what its socket's buffer has no room for is lost, a hall's other packets too. */
#define WINDOW 8
#define SOCKET_BUFFER 0x2000 /* as the game makes it (EU 0x088AAF04) */
_Static_assert(WINDOW * (PART_DATA + PART_BYTES) <= SOCKET_BUFFER * 3 / 4, "the window's parts fit");
#define AGAIN 45        /* frames (30 a second) before a part that hasn't come is asked for again */

/* The board: its step, and the frames "Processing..." still shows. */
#define BOARD_STEP 0
#define BOARD_SHOWN 6
#define READING 6     /* the quest is read from the disc */
#define FILE_KEPT 21  /* before the ask about a file the hunter has already */
#define FILE_FIRST 22 /* before the file is asked for */

static u8 in[PARTS];
static u8 since[PARTS]; /* frames since it was asked for, + 1; 0: it hasn't been */
static u32 taking;      /* the transfer under way is this code's */

static s32 first_missing(void) {
  s32 k = 0;
  while (k < PARTS && in[k]) k++;
  return k;
}

/* Asks for the first WINDOW parts missing, those not asked for lately. */
static void ask(struct transfer *t) {
  u8 *net = (u8 *)t - TRANSFER_AT;
  static s32 part; /* static: read by the game's send */
  u32 open = 0;
  for (s32 k = first_missing(); k < PARTS && open < WINDOW; k++) {
    if (in[k]) continue;
    open++;
    if (since[k] && since[k] <= AGAIN) {
      since[k]++;
      continue;
    }
    since[k] = 1;
    part = k;
    rf_call8(rf_board_send, (u32)net, (u32)t->mac, ASK_PART, (u32)&part, 0, 0, 0, 0);
  }
}

static void file_step(struct rf_menu *call) {
  struct transfer *t = (struct transfer *)call->args[0];
  const u32 was = t->active && t->phase == COMING;
  if (!was) taking = 0;
  if (was && taking) {
    const s32 missing = first_missing();
    /* All in: the step goes past the last part, and ends. */
    t->asked = missing < PARTS;
    t->part = missing < PARTS ? missing : PARTS - 1;
  }
  call->handled = 1;
  call->result = (s32)rf_forward(call, call->args[0], call->args[1], call->args[2], call->args[3]);
  if (!t->active || t->phase != COMING) {
    taking = 0;
    return;
  }
  if (!was) {
    /* The step has just asked for the first. */
    for (u32 k = 0; k < PARTS; k++) in[k] = since[k] = 0;
    since[0] = 1;
    taking = 1;
  }
  if (taking) ask(t);
}

/* A part has come: memcpy(to + part * PART_BYTES, data, bytes). */
static void part_in(struct rf_menu *call) {
  struct transfer *t = (struct transfer *)(*rf_board_net + TRANSFER_AT);
  call->handled = 1;
  if (!taking) {
    /* The game's own way, with the word it lost. */
    rf_forward(call, call->args[0], call->args[1], call->args[2], call->args[3]);
    t->asked = 0;
    return;
  }
  /* One asked for twice may come late, as the next hunter's file does. */
  const u8 *from = (const u8 *)call->args[1] - PART_DATA - SENDER;
  for (u32 b = 0; b < 6; b++)
    if (from[b] != t->mac[b]) return;
  const u32 at = call->args[0] - (u32)t->to;
  const u32 k = at / PART_BYTES;
  /* The game copies wherever the packet says: only a part of the file goes in. */
  if (k >= PARTS || at % PART_BYTES || call->args[2] > (k == PARTS - 1 ? LAST_BYTES : PART_BYTES)) return;
  rf_forward(call, call->args[0], call->args[1], call->args[2], call->args[3]);
  in[k] = 1;
  t->wait = WAIT;
  t->tries = TRIES;
}

static void board_step(struct rf_menu *call) {
  u8 *board = (u8 *)call->args[0];
  call->handled = 1;
  call->result = (s32)rf_forward(call, call->args[0], call->args[1], call->args[2], call->args[3]);
  const u8 step = board[BOARD_STEP];
  if ((step == READING || step == FILE_KEPT || step == FILE_FIRST) && board[BOARD_SHOWN] > 1)
    board[BOARD_SHOWN] = 1;
}

static void hook(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled) return;
  if (call->game == rf_board_step) board_step(call);
  else if (call->game == rf_board_file) file_step(call);
  else if (call->site == (u32)rf_board_part_site) part_in(call);
}

void rf_quest_board_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  taking = 0;
  rf_on(RF_HOOK_MENU, hook);
}
