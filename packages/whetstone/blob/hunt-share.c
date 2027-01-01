/*
 * Sharing hunts (part of the Online setting, online.play, with quests.huntStats):
 * the "Share Hunt Stats" row in the Whetstone window, under Link to Discord.
 *
 * Off until the player turns it on, a save at a time, and only a hunter linked
 * to Discord can (link.c), as the server keeps hunts by the hunter it gave an
 * ID. While it's on, each hunt that ends from then on is sent to Whetstone's
 * server as hunt-log.c keeps it, once Online is on in the village and the
 * server knows the hunter: the oldest first, one at a time, the next once the
 * server has answered with its number. The hunts from before it was on are
 * never sent, nor those from while it was off.
 *
 * `hunts_shared` is in the save beside the hunts, so going back to an older
 * save sends its new hunts under the numbers of those that came after it, and
 * the server has them take their places (apps/adhoc-server/src/hunts.ts, which
 * has the packets).
 */
#include "beacon.h"
#include "hunt-log.h"
#include "rf-util.h"

/* village-ghosts.c's and link.c's. */
u32 rf_ghost_to_beacon(const void *data, u32 size);
u32 rf_link_linked(void);

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);
/* hunt-log.c's: not there without hunt statistics, and then neither is the row. */
__attribute__((weak)) const struct hunt_record *rf_hunts_recent(u32 back);
__attribute__((weak)) const struct hunt_extra *rf_hunts_extra(const struct hunt_record *r);
__attribute__((weak)) u32 rf_hunts_now(void);
__attribute__((weak)) u32 rf_hunts_id(void);
__attribute__((weak)) extern const char rf_hunts_folder[]; /* "WHSTONE_EU", or empty */

#define HUNT 9
#define HUNT_ACK 10
#define DISC 4
#define RECORD_WORDS (sizeof(struct hunt_record) / 4)
/* HUNT, after the link header: apps/adhoc-server/src/hunts.ts. */
struct hunt_packet {
  u8 header[RF_LINK_HEADER];
  u8 hunter[16];
  u32 sent;        /* the console's clock now, as the record's `ended` was read */
  char disc[DISC]; /* "EU", "US", "JP" or "FUC", 0 after */
  u32 log;         /* whose numbers the record's is one of: a new hunter of the same name has its own */
  u32 record[RECORD_WORDS];
  struct hunt_extra extra; /* all zeros when unknown */
};
_Static_assert(sizeof(struct hunt_packet) == 196, "the server reads it by its offsets");
_Static_assert(__builtin_offsetof(struct hunt_packet, record) == 36, "the record doesn't move");

/*
 * A hunt with no answer goes again this often, this many times; then no more until Online
 * comes on again: a server from before it took them answers none.
 */
#define RESEND_EVERY 150 /* frames: 5 s */
#define SENDS 6

static struct rf_save_data *data;
static u32 number; /* the hunt sent last, not answered yet; 0 for none */
static u32 sends;  /* how often it has been */
static u32 wait;   /* frames until it goes again */

/* The oldest hunt not shared yet that the save still has, or 0. */
static const struct hunt_record *next(void) {
  const struct hunt_record *hunt = rf_hunts_recent(0);
  if (!hunt || hunt->number <= data->hunts_shared) return 0;
  /* Older than the save keeps, it's gone: the oldest there is. The last always is. */
  u32 back = hunt->number - data->hunts_shared - 1;
  while (!(hunt = rf_hunts_recent(back))) back--;
  return hunt;
}

/* In the town bank, as hunts are only sent from the village. */
RF_TOWN_BEGIN
static struct hunt_packet out;
RF_TOWN_END

static void send(const struct hunt_record *hunt) {
  rf_link_header(out.header, HUNT);
  for (u32 k = 0; k < sizeof out.hunter; k++) out.hunter[k] = data->discord_id[k];
  out.sent = rf_hunts_now();
  out.log = rf_hunts_id();
  const char *disc = rf_hunts_folder;
  if (*disc) disc += sizeof "WHSTONE_" - 1;
  for (u32 k = 0; k < DISC; k++) out.disc[k] = *disc ? *disc++ : 0;
  for (u32 k = 0; k < RECORD_WORDS; k++) out.record[k] = ((const u32 *)hunt)[k];
  /* By bytes, as it may be at any even address. None is zeros, never the last packet's. */
  const u8 *extra = rf_hunts_extra ? (const u8 *)rf_hunts_extra(hunt) : 0;
  u8 *to = (u8 *)&out.extra;
  for (u32 k = 0; k < sizeof out.extra; k++) to[k] = extra ? extra[k] : 0;
  rf_ghost_to_beacon(&out, sizeof out);
}

static void restart(void) { number = sends = wait = 0; }

/* Each frame Online is on in the village; `proven`: the server knows the hunter on this login. */
void rf_share_frame(u32 proven) {
  if (!rf_hunts_recent || !data) return;
  if (!proven || !data->share_hunts) {
    restart();
    return;
  }
  if (wait) {
    wait--;
    return;
  }
  if (sends >= SENDS || !rf_town_ready()) return;
  const struct hunt_record *hunt = next();
  if (!hunt) return;
  send(hunt);
  number = hunt->number;
  sends++;
  wait = RESEND_EVERY;
}

/* A packet from the beacon: the server has the hunt, or will never take it. Either way it's done. */
void rf_share_packet(const u8 *in, u32 size) {
  if (in[4] != HUNT_ACK || size < RF_LINK_HEADER + 8 || !number) return;
  if (*(const u32 *)(in + RF_LINK_HEADER) != number) return;
  data->hunts_shared = number;
  restart();
}

/* --- The row. --- */

/* Whether link.c's window, having linked, points to the row: it's there and off. */
u32 rf_share_offer(void) { return rf_hunts_recent && data && !data->share_hunts; }

static const char *const choices[] = {"OFF", "ON"};

static u32 get(void) { return rf_link_linked() && data->share_hunts; }

static void set(u32 choice) {
  if (choice && !rf_link_linked()) return;
  if (choice && !data->share_hunts) {
    const struct hunt_record *last = rf_hunts_recent(0);
    data->hunts_shared = last ? last->number : 0;
  }
  data->share_hunts = (u8)choice;
  restart();
}

/* Its help: 6 lines of 26 columns. */
static const struct rf_setting setting = {
    "Share Hunt Stats",
    "Puts each new hunt, pacts,\nyour build, rank, faints\nand name on Whetstone's\n"
    "boards and charts. Link\nto Discord first. /unlink\nthere deletes them.",
    choices, 2, get, set, RF_GROUP_ONLINE, .kind = RF_ROW_SWITCH};

void rf_share_init(void) {
  data = rf_save_data();
  restart();
  if (rf_add_setting && rf_hunts_recent) rf_add_setting(&setting);
}
