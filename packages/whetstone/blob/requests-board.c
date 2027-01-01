/*
 * The Request Board's window, in the town bank: the Gathering Hall's quest
 * board (interaction type 9) opens it, offline and (through a two-row chooser)
 * online. requests.c keeps the slips, counts progress and has the reward
 * crates; this posts new slips into the empty slots, shows them and pays out.
 * See src/patches/requests-board.ts, which finds the game's side per disc.
 *
 * Hooks: the menu hook's call of the hall board's open(town)
 * (rf_req_open_site) and of the town HUD's layer-11 draw
 * (rf_req_board_draw_site), which draws and takes the input; and the pad hook,
 * which reads the buttons and keeps them from the game while a window shows.
 */
/* @small: a screen of its own */
#include "rf.h"
#include "rf-util.h"
/* The books' own list and pages go unused: only their sprites, text and layers. */
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wunused-function"
#include "book.h"
#pragma clang diagnostic pop
#include "pad-lock.h"
#include "hunt-log.h"
#define RF_REQUESTS_BOARD_TABLES
#include "requests-tables.h"

/* Found per disc (src/patches/requests-board.ts). */
extern const u8 rf_req_open[];            /* open(town): the game's quest board */
extern const u8 rf_req_open_site[];       /* the hall board's call of it */
extern const u8 rf_req_board_draw_site[]; /* the town HUD's layer-11 draw call */
extern u8 *const rf_req_net_state[];      /* the global holding the net state */
extern const u8 rf_req_online_off[];      /* its value: the online word's offset in it */
extern const u8 rf_req_cleared[];         /* quest_cleared(save, id) */
extern const u8 rf_req_hunter[];          /* hunter(players, index) */
extern u8 *const rf_req_players[];        /* the global holding the players */
extern const u8 rf_item_seen[];           /* item_seen(save, item), as after a send */
extern const u8 rf_item_name[];           /* name(save, item) */
/* The hall's net manager; 0 where it wasn't found. */
extern u8 *const rf_req_net_mgr[] __attribute__((weak));
/* request-data.ts's table: EM_SPECIES entries by emID, then the names. */
extern const u8 rf_req_disc_table[];
/* Hunt Statistics' records; 0 without it. */
__attribute__((weak)) const struct hunt_record *rf_hunts_recent(u32 back);
__attribute__((weak)) const struct hunt_extra *rf_hunts_extra(const struct hunt_record *r);

#define ENTRY_BYTES 8 /* a name's offset from the table's start (0 none), then u, v, has and a pad */
#define ENTRY_ICON 4

/* A quest posted, or people on it, in the hall's net manager. */
#define NET_QUEST_POSTED 0x12d6
#define NET_QUEST_MEMBERS 0x12d8

#define COIN_ITEM 890
#define ICON_MINE 145 /* Iron Pickaxe */
#define ICON_BUG 149  /* Bugnet */
#define ICON_HAND 163 /* Herb */
#define PURSE_MAX 9999999u
#define BOX_STACK 99
#define VILLAGE_OPEN 0x111d /* the HUD's village START menu: 1 while open */

#define NOTICE_FRAMES 90
#define STAMP_FRAMES 12
#define SPARE_SURPLUS 12 /* box count at which a delivery may be asked */
#define RECENT 10

#define GLYPH_CYAN 4

static const rf_sprite spr_paw __attribute__((aligned(4))) = {0, 94, 58, 57, HUD_TEX, 0};
/* A monster's 36x36 icon cell: u and v are set before each draw. */
static rf_sprite spr_monster __attribute__((aligned(4))) = {0, 0, 36, 36, 0x8002, 11};

enum { UI_CLOSED, UI_CHOOSER, UI_BOARD };
enum { MODAL_NONE, MODAL_DELIVER, MODAL_REFRESH, MODAL_PAYOUT };

static u8 *save;
static u8 *town_object; /* the board's town object, from its open */
static u32 ui, modal, cursor, choice;
static u32 no_chosen; /* MODAL_DELIVER's cursor is on No */
static u32 frames, last_drawn; /* the pad hook's count; the frame the town HUD last drew */
static u32 swallow;            /* keep the buttons until they're all up */
static u32 join;               /* open the game's board once they are */
static u16 held, pressed;
static u32 notice;     /* frames the "no room" line shows yet */
static u32 stamp_age;  /* 1 on: the claim's paw slam, 0 for none */
static u32 stamp_slot;
static u32 paid; /* the slot the payout window is of */

static u32 confirm_bit(void) { return rf_confirm_button(); }
static const char *confirm_glyph(void) { return rf_confirm_is_cross() ? "~B01" : "~B00"; }
static const char *back_glyph(void) { return rf_confirm_is_cross() ? "~B00" : "~B01"; }

static u32 min_u32(u32 a, u32 b) { return a < b ? a : b; }

/* ---- Items ---- */

static const char *item_name(u32 item) {
  return ((const char *(*)(u8 *, u32))rf_item_name)(save, item);
}

static const struct rf_req_crate *crate_of(const struct rf_request *r) {
  return &rf_req_crates[r->reward_id < rf_req_crate_count ? r->reward_id : 0];
}

static u32 wanted(u32 item) {
  return item && rf_wishlist_needs ? rf_wishlist_needs((u16)item) : 0;
}

/* Whether all of the crate goes into the Item Box: stacks of 99, then free slots.
 * If `take_item` / `take_qty` are set (a delivery), slots emptied by taking it count as free. */
static int can_fit_all(const struct rf_req_crate *c, u32 take_item, u32 take_qty) {
  const u16 *box = (const u16 *)(save + SAVE_ITEM_BOX);
  u32 free = 0, left = take_item ? take_qty : 0;
  for (u32 k = 0; k < ITEM_BOX_SLOTS; k++) {
    const u32 id = box[2 * k];
    if (!id) {
      free++;
    } else if (left && id == take_item) {
      const u32 n = min_u32(box[2 * k + 1], left);
      left -= n;
      if (box[2 * k + 1] == n) free++;
    }
  }
  for (u32 j = 0; j < 3; j++) {
    const u32 item = c->items[j];
    if (!item || !c->qtys[j]) continue;
    if (!(((u32(*)(u8 *, u32))rf_can_store)(*rf_can_store_object, item) & 0xff)) return 0;
    u32 room = 0;
    for (u32 k = 0; k < ITEM_BOX_SLOTS; k++) {
      const u32 n = box[2 * k + 1];
      if (box[2 * k] == item && n < BOX_STACK) room += BOX_STACK - n;
    }
    if (c->qtys[j] > room) {
      const u32 slots = (c->qtys[j] - room + BOX_STACK - 1) / BOX_STACK;
      if (slots > free) return 0;
      free -= slots;
    }
  }
  return 1;
}

static void take_from_box(u32 item, u32 amount) {
  u16 *box = (u16 *)(save + SAVE_ITEM_BOX);
  for (u32 k = 0; k < ITEM_BOX_SLOTS && amount; k++) {
    if (box[2 * k] != item) continue;
    const u32 n = min_u32(box[2 * k + 1], amount);
    box[2 * k + 1] -= (u16)n;
    amount -= n;
    if (!box[2 * k + 1]) box[2 * k] = 0;
  }
}

/* ---- Posting slips ---- */

static u32 rng;
static u32 next_random(void) {
  rng ^= rng << 13;
  rng ^= rng >> 17;
  rng ^= rng << 5;
  return rng;
}

#define LARGES (sizeof rf_req_larges / sizeof rf_req_larges[0])
#define SMALLS (sizeof rf_req_smalls / sizeof rf_req_smalls[0])
#define GATHERS (sizeof rf_req_gathers / sizeof rf_req_gathers[0])
#define DELIVERIES (sizeof rf_req_deliveries / sizeof rf_req_deliveries[0])
#define CANDIDATES 64
_Static_assert(LARGES <= CANDIDATES && SMALLS <= CANDIDATES && GATHERS <= CANDIDATES &&
                   DELIVERIES <= CANDIDATES,
               "weight[] holds every table");
static u16 weight[CANDIDATES];

/* An index of the first `n` weights, by them; -1 if all are 0. */
static s32 pick(u32 n) {
  u32 total = 0;
  for (u32 k = 0; k < n; k++) total += weight[k];
  if (!total) return -1;
  u32 at = next_random() % total;
  for (u32 k = 0;; k++) {
    if (at < weight[k]) return (s32)k;
    at -= weight[k];
  }
}

static u32 cleared(u32 quest) {
  return ((u32(*)(u8 *, u32))rf_req_cleared)(save, quest) & 0xff;
}

/* Six progression tiers from cleared urgents (perks-gates.c's list). */
static u32 hunter_tier(void) {
  if (cleared(3009) || cleared(3103) || cleared(3228)) return REQ_TIER_GR;
  if (cleared(11005) || cleared(2120) || cleared(2201)) return REQ_TIER_HR2;
  if (cleared(10501) || cleared(10509) || cleared(1218)) return REQ_TIER_HR1;
  if (cleared(10302) || cleared(1201)) return REQ_TIER_LR3;
  if (cleared(10104) || cleared(1104)) return REQ_TIER_LR2;
  return REQ_TIER_LR1;
}

static u32 crate_tier_of(u32 tier) {
  return tier >= REQ_TIER_GR    ? REQ_CTIER_GR
         : tier >= REQ_TIER_HR1 ? REQ_CTIER_HR
         : tier >= REQ_TIER_LR3 ? REQ_CTIER_LATE_LR
                                : REQ_CTIER_EARLY_LR;
}

static u32 slain(u32 em) { return *(const u16 *)(save + SAVE_SLAIN + em * 2); }
static u32 hunted_total(u32 em) {
  return slain(em) + *(const u16 *)(save + SAVE_CAPTURED + em * 2);
}

/* How lately `em` was hunted: 1 in the last 5 hunts, 2 in the 5 before, 0 neither. */
static u32 recency(u32 em) {
  if (!rf_hunts_recent) return 0;
  for (u32 back = 0; back < RECENT; back++) {
    const struct hunt_record *h = rf_hunts_recent(back);
    if (!h) break;
    const struct hunt_extra *more = rf_hunts_extra ? rf_hunts_extra(h) : 0;
    for (u32 k = 0; k < HUNT_MONSTERS && h->monsters[k].em; k++) {
      if (h->monsters[k].em == em && rf_hunts_beaten(h, more, k)) return back < RECENT / 2 ? 1 : 2;
    }
  }
  return 0;
}

static int is_large(u32 kind) { return kind == REQ_HUNT || kind == REQ_CAPTURE; }

/* Whether another slot than `slot` already asks for `target` with a slip of `kind`'s sort. */
static int posted(const struct rf_request *slips, u32 slot, u32 kind, u32 target) {
  for (u32 j = 0; j < RF_REQUEST_SLOTS; j++) {
    const struct rf_request *r = &slips[j];
    if (j == slot || r->kind == REQ_EMPTY || r->target != target) continue;
    if (r->kind == kind || (is_large(r->kind) && is_large(kind))) return 1;
  }
  return 0;
}

static const struct rf_req_large *large_of(u32 em) {
  for (u32 k = 0; k < LARGES; k++) {
    if (rf_req_larges[k].em == em) return &rf_req_larges[k];
  }
  return 0;
}

/* Whether any other slot already has an Elder Dragon posted (cap at 1 per board). */
static int has_other_elder(const struct rf_request *slips, u32 slot) {
  for (u32 j = 0; j < RF_REQUEST_SLOTS; j++) {
    if (j == slot || !is_large(slips[j].kind)) continue;
    const struct rf_req_large *l = large_of(slips[j].target);
    if (l && l->family == REQ_FAMILY_ELDER) return 1;
  }
  return 0;
}

/* Under-hunted species weigh the most; `avoid` is what the slot last asked for. */
static int post_large(struct rf_request *slips, u32 slot, u32 tier, u32 avoid) {
  struct rf_request *r = &slips[slot];
  const struct rf_req_large *first =
      slot == 1 && is_large(slips[0].kind) ? large_of(slips[0].target) : 0;
  const int elder_taken = has_other_elder(slips, slot);
  const u32 guild_pts = *(const u32 *)(save + RF_SAVE_GUILD_POINTS);
  u32 sum_hunted = 0, eligible = 0;
  for (u32 k = 0; k < LARGES; k++) {
    const struct rf_req_large *c = &rf_req_larges[k];
    if (tier < c->min_tier || tier > c->max_tier) continue;
    if (c->family == REQ_FAMILY_ELDER && tier < REQ_TIER_HR1 && guild_pts < 5000 &&
        !hunted_total(c->em))
      continue;
    sum_hunted += hunted_total(c->em);
    eligible++;
  }
  const u32 avg = eligible ? sum_hunted / eligible : 0;
  /* Each pass that finds nothing drops one wish: another family and client, then a new target. */
  for (u32 relax = 0; relax < 3; relax++) {
    for (u32 k = 0; k < LARGES; k++) {
      const struct rf_req_large *c = &rf_req_larges[k];
      u32 w = 0;
      const int elder = c->family == REQ_FAMILY_ELDER;
      const int elder_ok = !elder || (!elder_taken && (tier >= REQ_TIER_HR1 || guild_pts >= 5000 ||
                                                       hunted_total(c->em) > 0));
      if (tier >= c->min_tier && tier <= c->max_tier && elder_ok &&
          !posted(slips, slot, REQ_HUNT, c->em) && (relax > 1 || c->em != avoid) &&
          (relax > 0 || !first || (c->family != first->family && c->client != first->client))) {
        w = 640 / (hunted_total(c->em) + 2);
        const u32 lately = recency(c->em);
        if (lately == 1) w /= 8;
        if (lately == 2) w /= 3;
        if (elder) w /= 3; /* Elder sightings stay rare and special */
        if (!w) w = 1;
      }
      weight[k] = (u16)w;
    }
    const s32 at = pick(LARGES);
    if (at < 0) continue;
    const struct rf_req_large *c = &rf_req_larges[at];
    const u32 tot = hunted_total(c->em);
    if (c->family != REQ_FAMILY_ELDER && (tot <= 2 || (tot * 2 <= avg && !recency(c->em))))
      r->flags |= REQ_FLAG_UNDERHUNTED;
    r->kind = c->can_capture && tier >= REQ_TIER_LR2 && next_random() % 5 == 0 ? REQ_CAPTURE
                                                                               : REQ_HUNT;
    r->target = c->em;
    r->client = c->client;
    r->goal = 1;
    return 1;
  }
  return 0;
}

static int post_small(struct rf_request *slips, u32 slot, u32 tier, u32 avoid) {
  for (u32 k = 0; k < SMALLS; k++) {
    const struct rf_req_small *c = &rf_req_smalls[k];
    weight[k] = tier >= c->min_tier && c->em != avoid && !posted(slips, slot, REQ_SMALL, c->em);
  }
  const s32 at = pick(SMALLS);
  if (at < 0) return 0;
  struct rf_request *r = &slips[slot];
  r->kind = REQ_SMALL;
  r->target = rf_req_smalls[at].em;
  r->client = rf_req_smalls[at].client;
  r->goal = rf_req_smalls[at].goal;
  return 1;
}

static int post_gather(struct rf_request *slips, u32 slot, u32 tier, u32 avoid) {
  for (u32 k = 0; k < GATHERS; k++) {
    const struct rf_req_gather *c = &rf_req_gathers[k];
    const u32 target = REQ_GATHER_TARGET(c->area, c->node_kind);
    weight[k] = tier >= c->min_tier && target != avoid && !posted(slips, slot, REQ_GATHER, target);
  }
  const s32 at = pick(GATHERS);
  if (at < 0) return 0;
  const struct rf_req_gather *c = &rf_req_gathers[at];
  struct rf_request *r = &slips[slot];
  r->kind = REQ_GATHER;
  r->target = REQ_GATHER_TARGET(c->area, c->node_kind);
  r->client = c->client;
  r->goal = c->goal;
  return 1;
}

/* A drop the box has plenty of; else parts to break. */
static int post_delivery(struct rf_request *slips, u32 slot, u32 rank, u32 avoid) {
  for (u32 k = 0; k < DELIVERIES; k++) {
    const struct rf_req_delivery *c = &rf_req_deliveries[k];
    u32 w = 0;
    if (c->rank <= rank && c->item != avoid && !posted(slips, slot, REQ_DELIVER, c->item)) {
      const u32 boxed = rf_req_box_count(save, c->item);
      if (boxed >= SPARE_SURPLUS) w = min_u32(boxed, 200) / 4 + min_u32(slain(c->em), 200) / 4 + 1;
    }
    weight[k] = (u16)w;
  }
  const s32 at = pick(DELIVERIES);
  struct rf_request *r = &slips[slot];
  if (at >= 0) {
    const struct rf_req_delivery *c = &rf_req_deliveries[at];
    r->kind = REQ_DELIVER;
    r->target = c->item;
    r->goal = c->goal;
    r->rank = c->rank;
    r->client = next_random() & 1 ? REQ_CLIENT_FARM : REQ_CLIENT_BLACKSMITH;
  } else {
    r->kind = REQ_BREAK;
    r->target = 0;
    r->goal = rank == REQ_RANK_LR ? 2 : 3;
    r->client = REQ_CLIENT_GUILD;
  }
  return 1;
}

/* Effort-matched crate pick, with a subtle 2x nudge toward wishlisted materials. */
static void post_reward(struct rf_request *r, u32 tier) {
  const u32 ctier = crate_tier_of(tier);
  u32 first, count;
  if (r->kind == REQ_DELIVER) {
    const u32 bc = r->client == REQ_CLIENT_FARM ? 1 : 0;
    first = REQ_CRATE_BARTER_FIRST(bc, r->rank);
    count = REQ_BARTER_VARIANTS;
  } else if (r->kind == REQ_SMALL || r->kind == REQ_GATHER || r->kind == REQ_BREAK) {
    first = REQ_CRATE_FIELD_FIRST(r->client, ctier);
    count = REQ_FIELD_VARIANTS;
  } else {
    const struct rf_req_large *l = large_of(r->target);
    if (l && l->family == REQ_FAMILY_ELDER) {
      first = REQ_CRATE_ELDER_FIRST(r->rank);
      count = REQ_ELDER_VARIANTS;
    } else {
      first = REQ_CRATE_HUNT_FIRST(r->client, ctier);
      count = REQ_HUNT_VARIANTS;
    }
  }
  u32 hit = 0;
  for (u32 k = 0; k < count; k++) {
    u32 wants = 0;
    if (first + k < rf_req_crate_count) {
      for (u32 j = 0; j < 3; j++) wants |= wanted(rf_req_crates[first + k].items[j]);
    }
    weight[k] = wants ? 20 : 10;
    if (wants) hit |= 1u << k;
  }
  const u32 at = (u32)pick(count);
  r->reward_id = (u16)(first + at);
  if (hit & (1u << at)) r->flags |= REQ_FLAG_WISHLIST;
}

/* Fills the empty slots. `avoid` is each slot's last target, or 0 for none. */
static void post_slips(struct rf_save_more *m, const u16 *avoid) {
  if (!m->request_round) {
    m->request_round = (*(const u32 *)(save + RF_SAVE_ZENNY) ^ 0x51a7c3d1u) | 1;
    m->request_rerolls = 1;
  }
  struct rf_request *slips = m->requests;
  u32 tier = 0xff;
  for (u32 s = 0; s < RF_REQUEST_SLOTS; s++) {
    struct rf_request *r = &slips[s];
    if (r->kind != REQ_EMPTY) continue;
    if (tier == 0xff) tier = hunter_tier();
    const u32 rank = tier >= REQ_TIER_GR    ? REQ_RANK_GR
                     : tier >= REQ_TIER_HR1 ? REQ_RANK_HR
                                            : REQ_RANK_LR;
    /* The same round posts the same slips; a refresh (one reroll fewer) posts others. */
    rng = m->request_round ^ (s * 0x9e3779b9u) ^ ((m->request_rerolls + 1u) * 0x85ebca6bu);
    if (!rng) rng = 1;
    for (u32 k = 0; k < 4; k++) next_random();
    rf_zero(r, sizeof *r);
    r->rank = (u8)rank;
    const u32 old = avoid ? avoid[s] : 0;
    const int up = s < 2    ? post_large(slips, s, tier, old)
                   : s == 2 ? post_small(slips, s, tier, old)
                   : s == 3 ? post_gather(slips, s, tier, old)
                            : post_delivery(slips, s, rank, old);
    if (!up) {
      rf_zero(r, sizeof *r);
      continue;
    }
    r->flavor = (u8)next_random();
    post_reward(r, tier);
  }
}

static int refreshable(const struct rf_request *r) {
  return r->kind != REQ_EMPTY && !(r->flags & (REQ_FLAG_DONE | REQ_FLAG_CLAIMED)) && !r->progress;
}

static int can_refresh(const struct rf_save_more *m) {
  if (!m->request_rerolls) return 0;
  for (u32 s = 0; s < RF_REQUEST_SLOTS; s++) {
    if (refreshable(&m->requests[s])) return 1;
  }
  return 0;
}

static void refresh(struct rf_save_more *m) {
  u16 old[RF_REQUEST_SLOTS];
  m->request_rerolls--;
  for (u32 s = 0; s < RF_REQUEST_SLOTS; s++) {
    old[s] = 0;
    if (!refreshable(&m->requests[s])) continue;
    old[s] = m->requests[s].target;
    rf_zero(&m->requests[s], sizeof m->requests[s]);
  }
  post_slips(m, old);
}

/* ---- Paying out ---- */

static int deliverable(const struct rf_request *r) {
  return r->kind == REQ_DELIVER && !(r->flags & REQ_FLAG_CLAIMED) &&
         rf_req_box_count(save, r->target) >= r->goal;
}

static void refuse(void) {
  notice = NOTICE_FRAMES;
  rf_play_sound(SOUND_REFUSED);
}

/* The crate and zenny for slot `s`, whose room was checked. */
static void pay(struct rf_save_more *m, u32 s) {
  struct rf_request *r = &m->requests[s];
  const struct rf_req_crate *c = crate_of(r);
  for (u32 j = 0; j < 3; j++) {
    if (!c->items[j] || !c->qtys[j]) continue;
    ((u32(*)(u8 *, u32, u32, u32))rf_add_to_box)(save, c->items[j], c->qtys[j], 0xffff);
    ((void (*)(u8 *, u32))rf_item_seen)(save, c->items[j]);
  }
  u32 *zenny = (u32 *)(save + RF_SAVE_ZENNY);
  const u32 add = REQ_CRATE_ZENNY(c);
  *zenny = *zenny >= PURSE_MAX - min_u32(add, PURSE_MAX) ? PURSE_MAX : *zenny + add;
  r->flags |= REQ_FLAG_DONE | REQ_FLAG_CLAIMED;
  r->progress = r->goal;
  if (m->requests_fulfilled < 0xffff) m->requests_fulfilled++;
  if (r->kind >= 1 && r->kind <= RF_REQUEST_KINDS && m->requests_by_kind[r->kind - 1] < 0xffff)
    m->requests_by_kind[r->kind - 1]++;
  stamp_age = 1;
  stamp_slot = paid = s;
  modal = MODAL_PAYOUT;
  rf_play_sound(SOUND_CHOOSE);
}

static void claim(struct rf_save_more *m, u32 s) {
  if (!can_fit_all(crate_of(&m->requests[s]), 0, 0)) {
    refuse();
    return;
  }
  pay(m, s);
}

static void deliver(struct rf_save_more *m, u32 s) {
  const struct rf_request *r = &m->requests[s];
  modal = MODAL_NONE;
  if (!deliverable(r)) return;
  if (!can_fit_all(crate_of(r), r->target, r->goal)) {
    refuse();
    return;
  }
  take_from_box(r->target, r->goal);
  pay(m, s);
}

/* ---- Opening and closing ---- */

static void open_board(struct rf_save_more *m) {
  post_slips(m, 0);
  ui = UI_BOARD;
  modal = MODAL_NONE;
  cursor = 0;
  for (u32 s = 0; s < RF_REQUEST_SLOTS; s++) {
    if ((m->requests[s].flags & (REQ_FLAG_DONE | REQ_FLAG_CLAIMED)) == REQ_FLAG_DONE) {
      cursor = s;
      break;
    }
  }
  notice = stamp_age = 0;
  rf_req_set_board_open(1);
}

static void close_ui(void) {
  if (ui == UI_BOARD) rf_req_set_board_open(0);
  ui = UI_CLOSED;
  modal = MODAL_NONE;
  swallow = 1;
  if (town_object) {
    *(u32 *)town_object = 0;
    town_object[8] = 0;
  }
}

static int online(void) {
  const u8 *state = *rf_req_net_state;
  return state && (*(const u32 *)(state + (u32)rf_req_online_off) & 1);
}

static u8 *local_hunter(void) {
  u8 *players = *rf_req_players;
  if (!save || !players) return 0;
  return ((u8 * (*)(u8 *, u32)) rf_req_hunter)(players, save[SAVE_HUNTER]);
}

static int in_hall(void) {
  const u8 *h = local_hunter();
  return h && *(const u16 *)(h + UNIT_AREA) == AREA_HALL;
}

/* The game's open(town), from the board's own case. */
static void on_open(struct rf_menu *m) {
  u8 *town = (u8 *)m->args[0];
  struct rf_save_more *more = rf_save_more();
  const int hall = in_hall();
  if (!town || (!hall && online())) return; /* the game's own runs */
  m->handled = 1;
  m->result = 0;
  town[8] = 0; /* the case set it before the call */
  if (!hall || !more || ui != UI_CLOSED || join) return;
  town_object = town;
  pressed = 0;
  swallow = 1;
  lock_pad(*rf_pad, 1);
  if (online()) {
    const u8 *net = rf_req_net_mgr ? *rf_req_net_mgr : 0;
    const int quest = net && (net[NET_QUEST_POSTED] == 1 || (s8)net[NET_QUEST_MEMBERS] > 0);
    ui = UI_CHOOSER;
    choice = quest ? 0 : 1;
  } else {
    open_board(more);
  }
  rf_play_sound(SOUND_CHOOSE);
}

/* ---- Drawing ---- */

/* The text's colour and shadow on parchment, or on the flat paper without HUD sprites. */
static u32 body_colour(void) { return has_sprites() ? WHITE : INK; }
static u32 dim_colour(void) { return has_sprites() ? TAUPE : GREY; }

/* Visible display columns for centering: ~Cxx is 0 wide, ~Bxx button glyph is 2 cols. */
static u32 display_cols(const char *s) {
  u32 cols = 0;
  for (u32 k = 0; s[k]; k++) {
    if (s[k] == '~' && s[k + 1] && s[k + 2] && s[k + 3]) {
      if (s[k + 1] == 'B') cols += 2;
      k += 3;
      continue;
    }
    cols++;
  }
  return cols;
}

static void text(s32 x, s32 y, u32 colour, const char *s) {
  put(s);
  print_shadow(x, y, colour);
}
static void text_right(s32 right, s32 y, u32 colour, const char *s) {
  text(right - (s32)display_cols(s) * COL, y, colour, s);
}
static void text_center(s32 cx, s32 y, u32 colour, const char *s) {
  text(cx - (s32)(display_cols(s) * COL) / 2, y, colour, s);
}
static void print_centered(s32 cx, s32 y, u32 colour) {
  print_shadow(cx - (s32)(display_cols(line) * COL) / 2, y, colour);
}
static void truncate_line(u32 max_cols) {
  if (used <= max_cols) return;
  if (max_cols > 1) {
    line[max_cols - 1] = '.';
    used = max_cols;
  } else {
    used = max_cols;
  }
  line[used] = 0;
}

static void icon(u32 item, s32 x, s32 y, s32 size) {
  rf_call8(rf_item_icon, (u32)hud, item, (u32)x, (u32)y, (u32)size, (u32)size, 0, 0xff);
}

static const u8 *monster(u32 em) {
  return rf_req_disc_table + (em < EM_SPECIES ? em : 0) * ENTRY_BYTES;
}
/* By bytes: the table needn't be aligned. */
static const char *monster_name(u32 em) {
  const u8 *e = monster(em);
  const u32 at = e[0] | (u32)e[1] << 8 | (u32)e[2] << 16 | (u32)e[3] << 24;
  return at ? (const char *)(rf_req_disc_table + at) : "?";
}

static const char *area_name(const struct rf_request *r) {
  return rf_req_area_name(REQ_GATHER_AREA(r->target));
}
static const char *gather_verb(const struct rf_request *r) {
  const u32 node = REQ_GATHER_KIND(r->target);
  return node == NODE_MINE ? "Mine " : node == NODE_BUG ? "Bugs: " : "Forage ";
}

/* The short target, under a slip's title; into the line being built. */
static void put_target(const struct rf_request *r) {
  switch (r->kind) {
  case REQ_HUNT:
  case REQ_CAPTURE:
  case REQ_SMALL:
    put(monster_name(r->target));
    break;
  case REQ_GATHER:
    put(gather_verb(r));
    put(area_name(r));
    break;
  case REQ_DELIVER:
    put(item_name(r->target));
    break;
  default:
    put("Break parts");
  }
}

static int is_elder(const struct rf_request *r) { return rf_req_is_elder(r); }
static int is_rare_apex(u32 em) { return rf_req_is_rare_apex(em); }
static const char *const *lore_of(const struct rf_request *r) { return rf_req_lore(r); }
static const char *title_of(const struct rf_request *r) { return rf_req_title(r); }
static u32 small_icon(u32 em) { return rf_req_small_icon(em); }

#define NOTE_W 96
#define NOTE_H 74
#define RIGHT_X 218
#define RIGHT_Y 8
#define RIGHT_W 252
#define RIGHT_H 236
#define RIGHT_IN (RIGHT_X + 12)
#define RIGHT_END (RIGHT_X + RIGHT_W - 12)
#define RIGHT_MID (RIGHT_X + RIGHT_W / 2)
#define STATUS_Y (RIGHT_Y + RIGHT_H - 29)
#define FOOT_Y 248
#define GOLD 0xf0d040

static const s16 note_pos[RF_REQUEST_SLOTS][2] = {
    {10, 8}, {110, 12}, {14, 88}, {112, 92}, {10, 168},
};

static void backing(s32 x, s32 y, s32 w, s32 h) {
  if (rf_window) {
    mh_window(x, y, w, h);
  } else {
    box(x, y, w, h, LEATHER);
    frame(x, y, w, h, 2, TRIM);
  }
}

/* Hammered wrought-iron nail with a short angled cast shadow (P1). */
static void draw_nail(s32 cx, s32 y) {
  fill(cx + 1, y + 4, 2, 5, 0x100a06, 0x88);
  fill(cx, y + 3, 4, 3, 0x100a06, 0x78);
  box(cx - 2, y, 4, 1, 0x221e1b);
  box(cx - 3, y + 1, 6, 3, 0x221e1b);
  box(cx - 2, y + 4, 4, 1, 0x221e1b);
  box(cx - 2, y + 1, 4, 3, 0x595149);
  box(cx - 2, y + 1, 2, 1, 0x9a9085);
  box(cx - 2, y + 2, 1, 1, 0x7c7369);
}

static const char *rank_name(const struct rf_request *r) {
  return r->rank >= REQ_RANK_GR ? "G Rank" : r->rank == REQ_RANK_HR ? "High Rank" : "Low Rank";
}

static void draw_target_icon(const struct rf_request *r, s32 x, s32 y) {
  if (r->kind == REQ_HUNT || r->kind == REQ_CAPTURE || r->kind == REQ_SMALL) {
    const u8 *e = monster(r->target) + ENTRY_ICON;
    if (has_sprites() && e[2]) {
      spr_monster.u = e[0];
      spr_monster.v = e[1];
      hud_sprite(x + 4, y + 2, 36, 36, &spr_monster);
      return;
    }
    icon(small_icon(r->target), x + 10, y + 8, 24);
    return;
  }
  u32 item = r->target;
  if (r->kind == REQ_GATHER) {
    const u32 node = REQ_GATHER_KIND(r->target);
    item = node == NODE_MINE ? ICON_MINE : node == NODE_BUG ? ICON_BUG : ICON_HAND;
  } else if (r->kind == REQ_BREAK) {
    item = crate_of(r)->items[0];
  }
  icon(item, x + 10, y + 8, 24);
}

static void draw_plaque(const struct rf_request *r, s32 x, s32 y) {
  if (has_sprites()) hud_sprite(x, y, 44, 40, &spr_hide);
  else box(x, y, 44, 40, LEATHER);
  frame(x, y, 44, 40, 1, 0x3b2c1e);
  draw_target_icon(r, x, y);
}

static int crate_wanted(const struct rf_request *r) {
  const struct rf_req_crate *c = crate_of(r);
  for (u32 j = 0; j < 3; j++) {
    if (wanted(c->items[j])) return 1;
  }
  return 0;
}

static void draw_note_badge(const struct rf_request *r, s32 cx, s32 y) {
  if (r->flags & REQ_FLAG_CLAIMED) {
    text_center(cx, y, PEACH, "CLAIMED");
  } else if (r->flags & REQ_FLAG_DONE) {
    text_center(cx, y, YELLOW, "DONE");
  } else if (deliverable(r)) {
    text_center(cx, y, GLYPH_CYAN, "BOX");
  } else {
    number(r->progress);
    put("/");
    number(r->goal);
    print_centered(cx, y, WHITE);
  }
}

static void draw_slips(const struct rf_save_more *m) {
  for (u32 s = 0; s < RF_REQUEST_SLOTS; s++) {
    const struct rf_request *r = &m->requests[s];
    const int is_sel = s == cursor;
    const s32 nx = note_pos[s][0];
    const s32 ny = note_pos[s][1] - (is_sel ? 2 : 0);
    const s32 cx = nx + NOTE_W / 2;

    fill(nx + 3, ny + 4, NOTE_W, NOTE_H, 0x000000, is_sel ? 0x90 : 0x68);
    if (has_sprites()) {
      hud_sprite(nx, ny, NOTE_W, NOTE_H, &spr_parchment);
    } else {
      box(nx, ny, NOTE_W, NOTE_H, PAPER);
      frame(nx, ny, NOTE_W, NOTE_H, 1, PAPER_EDGE);
    }
    if ((r->flags & REQ_FLAG_CLAIMED) && !is_sel) {
      fill(nx + 2, ny + 2, NOTE_W - 4, NOTE_H - 4, 0x1a120c, 0x48);
    }
    if (is_sel) {
      frame(nx - 2, ny - 2, NOTE_W + 4, NOTE_H + 4, 1, 0x1a1008);
      frame(nx - 1, ny - 1, NOTE_W + 2, NOTE_H + 2, 2, GOLD);
    }
    draw_nail(cx, ny + 2);

    if (r->kind == REQ_EMPTY) {
      text_center(cx, ny + 34, dim_colour(), "Empty");
      continue;
    }

    draw_target_icon(r, nx + 26, ny + 7);
    if (has_sprites() && !(r->flags & REQ_FLAG_CLAIMED) && crate_wanted(r)) {
      hud_sprite(nx + NOTE_W - 16, ny + 6, 11, 12, &spr_star);
    }
    if (r->kind == REQ_GATHER) put(area_name(r));
    else put_target(r);
    truncate_line(14);
    print_centered(cx, ny + 48, (r->flags & REQ_FLAG_CLAIMED) && !is_sel ? dim_colour() : WHITE);
    draw_note_badge(r, cx, ny + 60);
    if (has_sprites() && (r->flags & REQ_FLAG_CLAIMED)) {
      hud_sprite(nx + NOTE_W - 38, ny + 12, 34, 33, &spr_paw);
    }
  }
}

/* The right pane's pulled parchment note (near 1:1 native ratio + olive quest motifs). */
static void draw_paper(void) {
  if (has_sprites()) {
    fill(RIGHT_X + 3, RIGHT_Y + 4, RIGHT_W, RIGHT_H, 0x000000, 0x74);
    hud_sprite(RIGHT_X, RIGHT_Y, RIGHT_W, RIGHT_H, &spr_parchment);
    for (s32 mx = RIGHT_X + 14; mx <= RIGHT_X + RIGHT_W - 24; mx += 19) {
      fill(mx, RIGHT_Y + RIGHT_H - 13, 2, 6, MOTIF_OLIVE, 0x88);
      fill(mx + 4, RIGHT_Y + RIGHT_H - 13, 2, 9, MOTIF_OLIVE, 0x88);
      fill(mx + 8, RIGHT_Y + RIGHT_H - 13, 2, 6, MOTIF_OLIVE, 0x88);
      fill(mx, RIGHT_Y + RIGHT_H - 8, 10, 2, MOTIF_OLIVE, 0x88);
    }
  } else {
    box(RIGHT_X, RIGHT_Y, RIGHT_W, RIGHT_H, PAPER);
    frame(RIGHT_X, RIGHT_Y, RIGHT_W, RIGHT_H, 1, PAPER_EDGE);
  }
  draw_nail(RIGHT_MID, RIGHT_Y + 3);
}

static void draw_objective(const struct rf_request *r, s32 x, s32 y) {
  const u32 body = body_colour();
  const int show_box = r->kind == REQ_DELIVER && !(r->flags & REQ_FLAG_CLAIMED);
  const int show_note = !show_box && !is_elder(r) && (r->flags & REQ_FLAG_UNDERHUNTED);
  const s32 top = (show_box || show_note) ? y : y + 6;
  text(x, top, PEACH, title_of(r));
  switch (r->kind) {
  case REQ_HUNT:
    put("Hunt: ");
    break;
  case REQ_CAPTURE:
    put("Capture: ");
    break;
  case REQ_SMALL:
    put("Cull: ");
    break;
  case REQ_DELIVER:
    put("Deliver: ");
    break;
  }
  put_target(r);
  if (r->kind == REQ_DELIVER) {
    put(" x");
    number(r->goal);
  } else {
    put(" (");
    number(r->progress);
    put("/");
    number(r->goal);
    put(")");
  }
  truncate_line(29);
  print_shadow(x, top + 14, body);
  if (show_box) {
    put("Box: ");
    number(rf_req_box_count(save, r->target));
    print_shadow(x, top + 27, deliverable(r) ? GLYPH_CYAN : body);
  } else if (show_note) {
    text(x, top + 27, PEACH, is_rare_apex(r->target) ? "* Unchecked threat" : "* Population rising");
  }
}

/* The crate's item rows and then its zenny, from y. */
static void draw_crate(const struct rf_request *r, s32 y) {
  const struct rf_req_crate *c = crate_of(r);
  for (u32 j = 0; j < 3; j++) {
    if (!c->items[j] || !c->qtys[j]) continue;
    icon(c->items[j], RIGHT_IN + 2, y - 2, 16);
    put(item_name(c->items[j]));
    put(" x");
    number(c->qtys[j]);
    const s32 end = RIGHT_IN + 22 + (s32)used * COL;
    print_shadow(RIGHT_IN + 22, y, body_colour());
    if (has_sprites() && wanted(c->items[j])) hud_sprite(end + 4, y - 2, 13, 14, &spr_star);
    y += 14;
  }
  icon(COIN_ITEM, RIGHT_IN + 2, y - 2, 16);
  number(REQ_CRATE_ZENNY(c));
  put("z");
  print_shadow(RIGHT_IN + 22, y, YELLOW);
}

/* Status line on the pulled note (errors and passive states; active prompts live at the bottom). */
static void draw_status(const struct rf_request *r) {
  if (notice) {
    fill(RIGHT_IN, STATUS_Y - 3, RIGHT_W - 24, 18, 0x261a10, 0xc8);
    text_center(RIGHT_MID, STATUS_Y, RED, "Not enough room in Item Box.");
    return;
  }
  const int claim_it = (r->flags & (REQ_FLAG_DONE | REQ_FLAG_CLAIMED)) == REQ_FLAG_DONE;
  const int deliver_it = !claim_it && deliverable(r);
  if (claim_it || deliver_it) return;
  if (r->flags & REQ_FLAG_CLAIMED) {
    text_center(RIGHT_MID, STATUS_Y, PEACH, "Fulfilled");
  } else {
    put("In progress (");
    number(r->progress);
    put("/");
    number(r->goal);
    put(")");
    print_centered(RIGHT_MID, STATUS_Y, WHITE);
  }
}

/* Frameless keybind strip along the bottom for contextual actions (Claim/Deliver, Refresh). */
static void draw_keybinds(const struct rf_save_more *m) {
  if (modal != MODAL_NONE) return;
  const struct rf_request *r = &m->requests[cursor];
  const int claim_it = (r->flags & (REQ_FLAG_DONE | REQ_FLAG_CLAIMED)) == REQ_FLAG_DONE;
  const int deliver_it = !claim_it && deliverable(r);
  const int ref_it = can_refresh(m);
  if (!claim_it && !deliver_it && !ref_it) return;

  char act[48];
  act[0] = 0;
  u32 act_w = 0;
  if (claim_it || deliver_it) {
    char *p = rf_copy(act, confirm_glyph());
    p = rf_copy(p, claim_it ? " Claim Reward" : " Deliver from Box");
    *p = 0;
    act_w = display_cols(act) * COL;
  }

  char ref[32];
  ref[0] = 0;
  u32 ref_w = 0;
  if (ref_it) {
    char *p = rf_copy(ref, "~B03 Refresh (");
    p = rf_number(p, m->request_rerolls);
    *p++ = ')';
    *p = 0;
    ref_w = display_cols(ref) * COL;
  }

  fill(0, FOOT_Y, 480, 272 - FOOT_Y, 0x0a0806, 0x88);
  const u32 gap = (act_w && ref_w) ? 2 * COL : 0;
  s32 x = 472 - (s32)(act_w + gap + ref_w);
  if (act_w) {
    text(x, FOOT_Y + 6, WHITE, act);
    x += (s32)(act_w + gap);
  }
  if (ref_w) {
    text(x, FOOT_Y + 6, WHITE, ref);
  }
}

static void draw_stamp(const struct rf_request *r, u32 s) {
  if (!has_sprites() || !(r->flags & REQ_FLAG_CLAIMED)) return;
  const u32 age = stamp_age && stamp_slot == s ? min_u32(stamp_age, STAMP_FRAMES) : STAMP_FRAMES;
  const s32 grow = (s32)(STAMP_FRAMES - age) * 4;
  hud_sprite(RIGHT_END - 56 - grow / 2, RIGHT_Y + 144 - grow / 2, 54 + grow, 53 + grow, &spr_paw);
}

static void draw_details(const struct rf_request *r, u32 s) {
  if (r->kind == REQ_EMPTY) {
    text_center(RIGHT_MID, RIGHT_Y + 108, dim_colour(), "Come back later.");
    return;
  }
  text(RIGHT_IN, RIGHT_Y + 13, YELLOW, rf_req_client_name(r->client));
  text_right(RIGHT_END, RIGHT_Y + 13, PEACH, rank_name(r));
  fill(RIGHT_IN, RIGHT_Y + 27, RIGHT_W - 24, 1, 0x3b2c1e, 0x70);

  draw_plaque(r, RIGHT_IN, RIGHT_Y + 33);
  draw_objective(r, RIGHT_IN + 48, RIGHT_Y + 32);

  const char *const *lore = lore_of(r);
  for (u32 k = 0; k < REQ_LORE_LINES; k++) {
    text(RIGHT_IN, RIGHT_Y + 80 + (s32)k * 13, body_colour(), lore[k]);
  }

  text(RIGHT_IN, RIGHT_Y + 130, YELLOW, "REWARD");
  draw_stamp(r, s);
  draw_crate(r, RIGHT_Y + 144);
  draw_status(r);
}

/* A yes-or-no question, or the payout, in the details' place. */
static void draw_modal(const struct rf_save_more *m) {
  const u32 body = body_colour();
  if (modal == MODAL_PAYOUT) {
    const struct rf_request *r = &m->requests[paid];
    text_center(RIGHT_MID, RIGHT_Y + 24, YELLOW, "Request fulfilled!");
    fill(RIGHT_IN, RIGHT_Y + 42, RIGHT_W - 24, 1, 0x3b2c1e, 0x70);
    text(RIGHT_IN, RIGHT_Y + 54, body, "Sent to your Item Box:");
    draw_stamp(r, paid);
    draw_crate(r, RIGHT_Y + 74);
    return;
  }
  if (modal == MODAL_DELIVER) {
    const struct rf_request *r = &m->requests[cursor];
    text_center(RIGHT_MID, RIGHT_Y + 56, YELLOW, "Deliver from Item Box?");
    fill(RIGHT_IN, RIGHT_Y + 80, RIGHT_W - 24, 28, 0x1a120c, 0x64);
    icon(r->target, RIGHT_IN + 10, RIGHT_Y + 86, 16);
    number(r->goal);
    put("x ");
    put(item_name(r->target));
    print_shadow(RIGHT_IN + 32, RIGHT_Y + 88, body);
    /* On a dark strip: the answer's red can't be read on the paper. */
    fill(RIGHT_MID - 56, RIGHT_Y + 125, 112, 18, 0x1a120c, 0xd0);
    put(rf_answers(no_chosen));
    print_centered(RIGHT_MID, RIGHT_Y + 128, WHITE);
    return;
  } else {
    text_center(RIGHT_MID, RIGHT_Y + 56, YELLOW, "Post fresh requests?");
    text_center(RIGHT_MID, RIGHT_Y + 82, body, "Slips with progress stay up.");
  }
  put(confirm_glyph());
  put(" Yes     ");
  put(back_glyph());
  put(" No");
  print_centered(RIGHT_MID, RIGHT_Y + 128, body);
}

/* A small window of our own over the town: the layers set for it, then put back. */
static u8 layers[5];
static int overlay_open(u8 *q) {
  u8 *printer = *rf_printer;
  if (!printer) return 0;
  hud = q;
  layers[0] = printer[PRINTER_LAYER], layers[1] = q[HUD_LAYER];
  layers[2] = printer[PRINTER_GLYPH_W], layers[3] = printer[PRINTER_GLYPH_H];
  layers[4] = printer[PRINTER_COLOUR];
  q[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
  return 1;
}
static void overlay_close(void) {
  u8 *printer = *rf_printer;
  printer[PRINTER_LAYER] = layers[0], hud[HUD_LAYER] = layers[1];
  printer[PRINTER_GLYPH_W] = layers[2], printer[PRINTER_GLYPH_H] = layers[3];
  printer[PRINTER_COLOUR] = layers[4];
}

static void draw_board(const struct rf_save_more *m) {
  u8 *q = hud;
  if (!overlay_open(q)) return;
  /* Light dim over the live 3D Gathering Hall so freestanding notes stay crisp. */
  fill(0, 0, 480, 272, 0x0c0906, 0x4c);
  draw_slips(m);
  draw_paper();
  if (modal == MODAL_NONE) draw_details(&m->requests[cursor], cursor);
  else draw_modal(m);
  draw_keybinds(m);
  overlay_close();
}

static void draw_chooser(u8 *q) {
  if (!overlay_open(q)) return;
  backing(140, 104, 200, 56);
  for (u32 k = 0; k < 2; k++) {
    const s32 y = 114 + (s32)k * 20;
    if (k == choice) fill(148, y - 2, 184, 17, MENU_SEL, 0xff);
    put(k ? "Request Board" : "Join Posted Quest");
    print(160, y + 1, k == choice ? YELLOW : WHITE);
  }
  overlay_close();
}

/* In the Hall with rewards waiting: a badge at the top right. */
static void draw_ready(u8 *q) {
  const u32 n = rf_req_ready_count();
  if (!n || !overlay_open(q)) return;
  fill(286, 6, 188, 18, 0x201610, 0xb0);
  frame(286, 6, 188, 18, 1, GOLD);
  put("Request Board: ");
  number(n);
  put(" ready");
  print_shadow(294, 9, YELLOW);
  if (has_sprites()) hud_sprite(456, 8, 13, 14, &spr_star);
  overlay_close();
}

/* ---- Hooks ---- */

static void input(struct rf_save_more *m) {
  const u32 buttons = pressed;
  pressed = 0;
  if (!buttons) return;
  const u32 yes = buttons & confirm_bit(), no = buttons & rf_back_button();
  const u32 up = buttons & RF_BUTTON_UP, down = buttons & RF_BUTTON_DOWN;
  const u32 left = buttons & RF_BUTTON_LEFT, right = buttons & RF_BUTTON_RIGHT;
  if (ui == UI_CHOOSER) {
    if (no) {
      close_ui();
      rf_play_sound(SOUND_BACK);
    } else if (up || down) {
      choice ^= 1;
      rf_play_sound(SOUND_MOVE);
    } else if (yes) {
      rf_play_sound(SOUND_CHOOSE);
      if (choice) {
        open_board(m);
      } else {
        u8 *town = town_object;
        close_ui();
        town_object = town;
        join = 1;
      }
    }
    return;
  }
  if (modal == MODAL_PAYOUT) {
    if (yes || no) modal = MODAL_NONE;
    return;
  }
  if (modal != MODAL_NONE) {
    if (modal == MODAL_DELIVER && rf_answer_step(no_chosen, buttons) != no_chosen) {
      no_chosen ^= 1;
      rf_play_sound(SOUND_MOVE);
    }
    if (no || (yes && modal == MODAL_DELIVER && no_chosen)) {
      modal = MODAL_NONE;
      rf_play_sound(SOUND_BACK);
    } else if (yes) {
      if (modal == MODAL_DELIVER) {
        deliver(m, cursor);
      } else {
        modal = MODAL_NONE;
        refresh(m);
        stamp_age = 0;
        rf_play_sound(SOUND_CHOOSE);
      }
    }
    return;
  }
  const struct rf_request *r = &m->requests[cursor];
  if (no) {
    close_ui();
    rf_play_sound(SOUND_BACK);
  } else if (up || down || left || right) {
    /* 2-column pinned wall: [0][1] / [2][3] / [4]. */
    static const u8 nav_up[RF_REQUEST_SLOTS] = {4, 3, 0, 1, 2};
    static const u8 nav_down[RF_REQUEST_SLOTS] = {2, 3, 4, 4, 0};
    static const u8 nav_side[RF_REQUEST_SLOTS] = {1, 0, 3, 2, 4};
    const u32 next = up ? nav_up[cursor] : down ? nav_down[cursor] : nav_side[cursor];
    if (next != cursor) {
      cursor = next;
      notice = 0;
      rf_play_sound(SOUND_MOVE);
    }
  } else if (yes) {
    if ((r->flags & (REQ_FLAG_DONE | REQ_FLAG_CLAIMED)) == REQ_FLAG_DONE) {
      claim(m, cursor);
    } else if (deliverable(r)) {
      modal = MODAL_DELIVER;
      no_chosen = 1;
      notice = 0;
      rf_play_sound(SOUND_CHOOSE);
    }
  } else if (buttons & RF_BUTTON_SQUARE) {
    if (can_refresh(m)) {
      modal = MODAL_REFRESH;
      notice = 0;
      rf_play_sound(SOUND_CHOOSE);
    } else {
      rf_play_sound(SOUND_REFUSED);
    }
  }
}

static void town_draw(struct rf_menu *call) {
  const u32 *a = call->args;
  /* Others share this call: whoever makes it, this draws over. */
  if (!call->handled) {
    call->result = (s32)rf_forward(call, a[0], a[1], a[2], a[3]);
    call->handled = 1;
  }
  u8 *q = (u8 *)a[0];
  struct rf_save_more *m = rf_save_more();
  last_drawn = frames;
  if (!save || !m) return;
  post_slips(m, 0);
  if (join) {
    if (!swallow && town_object) {
      join = 0;
      town_object[8] = 1;
      ((void (*)(u8 *))rf_req_open)(town_object);
    }
    return;
  }
  if (ui != UI_CLOSED) input(m);
  if (ui == UI_CLOSED) {
    if (!q[VILLAGE_OPEN] && *rf_pad && !(*rf_pad)[PAD_LOCK] && in_hall()) {
      hud = q;
      draw_ready(q);
    }
    return;
  }
  if (rf_ratio_middle) rf_ratio_middle();
  hud = q;
  if (ui == UI_CHOOSER) draw_chooser(q);
  else draw_board(m);
  if (rf_ratio_middle_done) rf_ratio_middle_done();
  if (notice) notice--;
  if (stamp_age && stamp_age < STAMP_FRAMES) stamp_age++;
}

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->site == (u32)rf_req_open_site) on_open(m);
  else if (m->site == (u32)rf_req_board_draw_site) town_draw(m);
}

static void pad(u8 *ctrl) {
  frames++;
  /* The town stopped drawing (a quest, a load) with it open. */
  if ((ui != UI_CLOSED || join) && frames - last_drawn > 2) {
    town_object = 0;
    join = 0;
    close_ui();
  }
  u32 *now = (u32 *)(ctrl + CTRL_BUTTONS);
  const u16 buttons = (u16)*now;
  if (ui != UI_CLOSED) {
    pressed |= buttons & ~held;
    swallow = 1;
  }
  held = buttons;
  /* Held until every button is up, so the one that closed it doesn't reach the game. */
  if (swallow && !buttons && ui == UI_CLOSED) swallow = 0;
  if (swallow) *now &= ~0xffffu;
  lock_pad(*rf_pad, swallow != 0);
}

void rf_requests_board_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  town_object = 0;
  ui = modal = swallow = join = notice = stamp_age = pad_locked = 0;
  held = pressed = 0;
  last_drawn = frames;
  rf_req_set_board_open(0);
  rf_on(RF_HOOK_MENU, menu);
  rf_on(RF_HOOK_PAD, pad);
}
