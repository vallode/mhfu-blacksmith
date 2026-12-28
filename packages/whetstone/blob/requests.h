/*
 * Request Board: what requests.c (resident) and requests-board.c (in the town
 * bank) share. The postings are kept in rf_save_more (rf.h, struct
 * rf_request); requests.c defines everything declared here.
 */
#ifndef RF_REQUESTS_H
#define RF_REQUESTS_H

#include "rf.h"

/* rf_request.kind; requests_by_kind[kind - 1] counts those fulfilled. */
enum {
  REQ_EMPTY = 0,
  REQ_HUNT = 1,
  REQ_CAPTURE = 2,
  REQ_SMALL = 3,
  REQ_GATHER = 4,
  REQ_DELIVER = 5,
  REQ_BREAK = 6
};
/* rf_request.client */
enum {
  REQ_CLIENT_BLACKSMITH = 0,
  REQ_CLIENT_APOTHECARY = 1,
  REQ_CLIENT_GRANNY = 2,
  REQ_CLIENT_FARM = 3,
  REQ_CLIENT_GUILD = 4,
  REQ_CLIENTS = 5
};
/* rf_request.flags */
enum { REQ_FLAG_DONE = 1, REQ_FLAG_CLAIMED = 2, REQ_FLAG_UNDERHUNTED = 4, REQ_FLAG_WISHLIST = 8 };
/* How far the hunter is, for what may be posted. */
enum {
  REQ_TIER_LR1 = 0, /* Village 1-2* / HR1 */
  REQ_TIER_LR2 = 1, /* Village 3-4* / HR2 */
  REQ_TIER_LR3 = 2, /* Village 5-6* / HR3 */
  REQ_TIER_HR1 = 3, /* Village 7* / HR4 */
  REQ_TIER_HR2 = 4, /* Village 8-9* / HR5-6 */
  REQ_TIER_GR = 5   /* HR7+ / G*1-3 */
};
/* rf_request.rank */
enum { REQ_RANK_LR = 1, REQ_RANK_HR = 2, REQ_RANK_GR = 3 };
/* Reward crate tier (splits Early LR from Late LR so Volcano/rare mats don't leak early). */
enum { REQ_CTIER_EARLY_LR = 0, REQ_CTIER_LATE_LR = 1, REQ_CTIER_HR = 2, REQ_CTIER_GR = 3, REQ_CTIERS = 4 };
/* The areas, in the order of the Guild perks' area counters and Surveys. */
enum {
  REQ_AREA_FOREST = 0,
  REQ_AREA_DESERT = 1,
  REQ_AREA_SWAMP = 2,
  REQ_AREA_VOLCANO = 3,
  REQ_AREA_JUNGLE = 4,
  REQ_AREA_SNOWY = 5,
  REQ_AREA_GREAT_FOREST = 6,
  REQ_AREAS = 7
};
#define REQ_AREA_NONE 0xff

/* A gathering request's target; the node kind is game.h's NODE_HAND, _MINE or _BUG. */
#define REQ_GATHER_TARGET(area, node_kind) ((u16)(((u16)(area) << 4) | ((u16)(node_kind) & 0xf)))
#define REQ_GATHER_AREA(t) ((u32)(t) >> 4)
#define REQ_GATHER_KIND(t) ((u32)(t) & 0xf)

/*
 * A reward crate. rf_req_crates holds four bands in order:
 *   1. Hunt crates: REQ_CLIENTS * REQ_CTIERS * REQ_HUNT_VARIANTS (60)
 *   2. Elder Sighting crates: 3 ranks (LATE_LR/HR/GR) * REQ_ELDER_VARIANTS (6)
 *   3. Field Stipend crates (cull/gather/break): REQ_CLIENTS * REQ_CTIERS * REQ_FIELD_VARIANTS (40)
 *   4. Surplus Barter crates (deliveries, Blacksmith/Farm): 2 * 3 ranks * REQ_BARTER_VARIANTS (12)
 */
struct rf_req_crate {
  u16 items[3];   /* 0 for an unused slot */
  u16 zenny;      /* in tens */
  u8 qtys[3];
  u8 client_rank; /* low 4 bits: client, high 4 bits: rank */
};
_Static_assert(sizeof(struct rf_req_crate) == 12, "rf_req_crate");
#define REQ_HUNT_VARIANTS 3
#define REQ_ELDER_VARIANTS 2
#define REQ_FIELD_VARIANTS 2
#define REQ_BARTER_VARIANTS 2
#define REQ_CRATE_HUNT_COUNT (REQ_CLIENTS * REQ_CTIERS * REQ_HUNT_VARIANTS)
#define REQ_CRATE_ELDER_BASE REQ_CRATE_HUNT_COUNT
#define REQ_CRATE_ELDER_COUNT (3 * REQ_ELDER_VARIANTS)
#define REQ_CRATE_FIELD_BASE (REQ_CRATE_ELDER_BASE + REQ_CRATE_ELDER_COUNT)
#define REQ_CRATE_FIELD_COUNT (REQ_CLIENTS * REQ_CTIERS * REQ_FIELD_VARIANTS)
#define REQ_CRATE_BARTER_BASE (REQ_CRATE_FIELD_BASE + REQ_CRATE_FIELD_COUNT)
#define REQ_CRATE_BARTER_COUNT (2 * 3 * REQ_BARTER_VARIANTS)
#define REQ_CRATE_HUNT_FIRST(client, ctier) \
  (((client) * REQ_CTIERS + (ctier)) * REQ_HUNT_VARIANTS)
#define REQ_CRATE_ELDER_FIRST(rank) (REQ_CRATE_ELDER_BASE + ((rank) - 1) * REQ_ELDER_VARIANTS)
#define REQ_CRATE_FIELD_FIRST(client, ctier) \
  (REQ_CRATE_FIELD_BASE + ((client) * REQ_CTIERS + (ctier)) * REQ_FIELD_VARIANTS)
/* Barter client idx: 0 Blacksmith, 1 Farm. */
#define REQ_CRATE_BARTER_FIRST(bclient, rank) \
  (REQ_CRATE_BARTER_BASE + ((bclient) * 3 + (rank) - 1) * REQ_BARTER_VARIANTS)
#define REQ_CRATE_CLIENT(c) ((u32)(c)->client_rank & 0xf)
#define REQ_CRATE_RANK(c) ((u32)(c)->client_rank >> 4)
#define REQ_CRATE_ZENNY(c) ((u32)(c)->zenny * 10)

extern const struct rf_req_crate rf_req_crates[];
extern const u32 rf_req_crate_count;
const char *rf_req_client_name(u32 client);
const char *rf_req_area_name(u32 area);
const char *rf_req_target_name(const struct rf_request *r, u8 *save);
/* A quest map ID's area, 0 to 6, or REQ_AREA_NONE. */
u32 rf_req_area_of_map(u32 map);
/* How many of `item` the item box holds. */
u32 rf_req_box_count(const u8 *save, u16 item);
#define REQ_LORE_LINES 3
/* Representative item icon for a small monster emID. */
u32 rf_req_small_icon(u32 em);
int rf_req_is_elder(const struct rf_request *r);
int rf_req_is_rare_apex(u32 em);
const char *rf_req_title(const struct rf_request *r);
const char *const *rf_req_lore(const struct rf_request *r);
u32 rf_req_ready_count(void);
/* Tells the resident toast the board is open. */
void rf_req_set_board_open(u32 open);

#endif
