/*
 * The Request Board's resident half: the reward crates and names both halves
 * share (requests.h), quest progress, the round's turn, the town's "request
 * complete" notice and the START menu's Requests page. The board itself is
 * requests-board.c, in the town bank. src/patches/requests.ts finds the
 * game's addresses below on each disc.
 *
 * Progress is counted when a quest is cleared (RF_HOOK_REWARDS), from the
 * quest object's kills, captures and breaks and from the gathers this hunter
 * made on it: hand gathers are the game's roll (hook 8), a pickaxe's and
 * net's what leaves their points. Lent gear (training, challenges) counts
 * nothing. The round turns with the village's roll at a quest's end, and
 * with resting's (rf_requests_rested).
 */
#include "requests.h"
#include "rf-util.h"
#include "pad-lock.h"
#include "requests-tables.h"
/* The books' own list and pages go unused: only their sprites, text and layers. */
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wunused-function"
#include "book.h"
#pragma clang diagnostic pop

/* Found per disc (src/patches/requests.ts). */
extern const u8 rf_req_nodes[];          /* nodes(quest, stage): the area's gathering points */
extern u8 *const rf_req_quest_global[];  /* the global holding the quest object it takes */
extern const u8 rf_req_gather[];         /* the hand gather's roll, its call on hook 8 */
extern const u8 rf_req_village_roll[];   /* roll(save) at a quest's end, likewise */
extern const u8 rf_req_town_draw_site[]; /* the town HUD's layer-11 draw call's site */
extern const u8 rf_req_item_name[];      /* name(save, item): its name, in the game's text */
extern const u8 rf_req_disc_table[];     /* data: a monster's {u32 name_off, icon} by emID */

__attribute__((weak)) void rf_add_entry(u32 menu, const struct rf_entry *entry);

#define ENTRY_BYTES 8 /* of rf_req_disc_table */
#define ENTRY_ICON 4
#define ACTION_MINE 0x51
#define ACTION_NET 0x52
#define GROUP_SHEATHED 0
#define MAX_NODES 96
#define COUNT_MAX 9999
#define TOAST_FRAMES 150
#define STALE_ROUNDS 3
#define NOTICES_MAX 99

#define SCREEN_W 480
#define GLYPH 14
#define COIN_ITEM 890
#define ICON_MINE 145 /* Iron Pickaxe */
#define ICON_BUG 149  /* Bugnet */
#define ICON_HAND 163 /* Herb */
#define GLYPH_CYAN 4
#define GOLD 0xf0d040

/* q_gathers' places. */
enum { GOT_HAND, GOT_MINE, GOT_BUG, GOT_KINDS };

static u8 *save;
static u8 *q_hud; /* the quest's HUD, once a frame of it has run */
static u16 q_gathers[GOT_KINDS];
static const u8 *q_node_list;
static u16 q_node_counts[MAX_NODES];
static u32 q_node_count;
static u8 q_committed;

/* --- What requests.h shares. --- */

const char *rf_req_client_name(u32 client) {
  static const char *const names[REQ_CLIENTS] = {"Pokke Blacksmith", "Village Apothecary",
                                                 "Peddling Granny", "Pokke Farm", "Guild Master"};
  return client < REQ_CLIENTS ? names[client] : "";
}

const char *rf_req_area_name(u32 area) {
  static const char *const names[REQ_AREAS] = {"Forest & Hills", "Desert",    "Swamp", "Volcano",
                                               "Jungle",         "Snowy Mts", "Great Forest"};
  return area < REQ_AREAS ? names[area] : "";
}

u32 rf_req_area_of_map(u32 map) {
  switch (map) {
  case 2:
  case 16:
    return REQ_AREA_FOREST;
  case 3:
  case 17:
  case 27:
    return REQ_AREA_DESERT;
  case 4:
  case 18:
  case 28:
    return REQ_AREA_SWAMP;
  case 5:
  case 19:
  case 29:
    return REQ_AREA_VOLCANO;
  case 6:
  case 20:
  case 26:
    return REQ_AREA_JUNGLE;
  case 11:
  case 21:
  case 23:
    return REQ_AREA_SNOWY;
  case 30:
  case 31:
    return REQ_AREA_GREAT_FOREST;
  default:
    return REQ_AREA_NONE;
  }
}

u32 rf_req_box_count(const u8 *s, u16 item) {
  if (!s || !item) return 0;
  const u16 *box = (const u16 *)(s + SAVE_ITEM_BOX);
  u32 n = 0;
  for (u32 k = 0; k < ITEM_BOX_SLOTS; k++) {
    if (box[k * 2] == item) n += box[k * 2 + 1];
  }
  return n < COUNT_MAX ? n : COUNT_MAX;
}

u32 rf_req_small_icon(u32 em) {
  switch (em) {
  case 5:
    return 321; /* Bullfango Pelt */
  case 19:
    return 660; /* Vespoid Wing */
  case 24:
    return 663; /* Hornetaur Shell */
  case 16:
    return 348; /* Velociprey Fang */
  case 13:
    return 357; /* Genprey Fang */
  case 30:
    return 365; /* Ioprey Fang */
  case 35:
    return 340; /* Giaprey Scale */
  case 66:
    return 494; /* Sm Hermitaur Shl */
  case 73:
    return 503; /* Sm Ceanataur Shl */
  case 63:
    return 335; /* Striped Skin (Remobra) */
  case 62:
    return 442; /* Conga Pelt */
  case 61:
    return 425; /* Blango Pelt */
  case 57:
    return 337; /* ShakalakaTreasre */
  case 34:
    return 484; /* Cephalos Fin */
  default:
    return 281; /* Sm Monster Bone */
  }
}

static const char *item_name(u8 *s, u32 item) {
  return ((const char *(*)(u8 *, u32))rf_req_item_name)(s, item);
}

const char *rf_req_target_name(const struct rf_request *r, u8 *s) {
  switch (r->kind) {
  case REQ_HUNT:
  case REQ_CAPTURE:
  case REQ_SMALL: {
    if (r->target >= EM_SPECIES) break;
    /* By bytes: the table needn't be aligned. */
    const u8 *e = rf_req_disc_table + r->target * ENTRY_BYTES;
    const u32 at = e[0] | (u32)e[1] << 8 | (u32)e[2] << 16 | (u32)e[3] << 24;
    if (at) return (const char *)(rf_req_disc_table + at);
    break;
  }
  case REQ_GATHER:
    return rf_req_area_name(REQ_GATHER_AREA(r->target));
  case REQ_DELIVER:
    return item_name(s, r->target);
  case REQ_BREAK:
    return "Any Monster";
  }
  return "Monster";
}

u32 rf_req_ready_count(void) {
  const struct rf_save_more *m = rf_save_more();
  u32 n = 0;
  for (u32 k = 0; m && k < RF_REQUEST_SLOTS; k++) {
    const struct rf_request *r = &m->requests[k];
    if (r->kind != REQ_EMPTY && (r->flags & (REQ_FLAG_DONE | REQ_FLAG_CLAIMED)) == REQ_FLAG_DONE)
      n++;
  }
  return n;
}

static u8 board_open;
void rf_req_set_board_open(u32 open) { board_open = open != 0; }

/* --- The quest (hooks 3, 0 and 4). --- */

static void on_quest_load(u8 *arg) {
  const struct rf_load *load = (const struct rf_load *)arg;
  /* Departing on it: accepting one in town has nothing to forget. */
  if (load->phase != RF_LOAD_DEPART) return;
  rf_zero(q_gathers, sizeof q_gathers);
  q_node_list = 0;
  q_node_count = 0;
  q_committed = 0;
}

/* The quest file of the quest object, or 0 where there's none or it lends the gear. */
static const u8 *quest_file(const u8 *quest) {
  const u8 *file = *(const u8 *const *)(quest + QUEST_HEADER);
  return rf_in_ram_words(file) && !*(const u32 *)(file + QFILE_ARENA) ? file : 0;
}

/* A swing of a pickaxe or net takes one from its point. */
static void nodes(const u8 *u) {
  u8 *object = *rf_req_quest_global;
  const u8 *node = object ? (const u8 *)rf_call8(rf_req_nodes, (u32)object,
                                                 *(const u16 *)(u + UNIT_AREA), 0, 0, 0, 0, 0, 0)
                          : 0;
  const int same = node && node == q_node_list;
  const int swinging = u[UNIT_ACTION_GROUP] == GROUP_SHEATHED &&
                       (u[UNIT_ACTION] == ACTION_MINE || u[UNIT_ACTION] == ACTION_NET);
  q_node_list = node;
  u32 n = 0;
  for (; node && n < MAX_NODES && *(const u32 *)node != NODE_END; n++, node += NODE_BYTES) {
    const u16 now = *(const u16 *)(node + NODE_COUNT);
    if (same && swinging && n < q_node_count && now < q_node_counts[n]) {
      const u32 kind = node[NODE_KIND];
      if (kind == NODE_MINE) q_gathers[GOT_MINE] += q_node_counts[n] - now;
      if (kind == NODE_BUG) q_gathers[GOT_BUG] += q_node_counts[n] - now;
    }
    q_node_counts[n] = now;
  }
  q_node_count = n;
}

static void on_quest_frame(u8 *q) {
  if (!rf_game_task_loaded()) return;
  q_hud = q;
  if (!rf_played(save) || !quest_file(q + HUD_QUEST)) return;
  const u8 *hunter = *(u8 *const *)(q + HUD_HUNTER);
  if (rf_in_ram_words(hunter)) nodes(hunter);
}

static u32 bits(u32 b) {
  u32 n = 0;
  for (; b; b &= b - 1) n++;
  return n;
}

/*
 * What the quest under way adds to a request if it's cleared. Once it is (`cleared`), a monster it
 * was to hunt that's neither slain nor captured was driven off, which is a hunt of one.
 */
static u32 gain(const struct rf_request *r, const u8 *quest, int cleared) {
  const u8 *file = quest_file(quest);
  if (!file || r->kind == REQ_EMPTY || (r->flags & (REQ_FLAG_DONE | REQ_FLAG_CLAIMED))) return 0;
  const u32 rank = file[QFILE_RANK] == 5   ? REQ_RANK_GR
                   : file[QFILE_RANK] == 2 ? REQ_RANK_HR
                                           : REQ_RANK_LR;
  /* Every quest-based request enforces its rank tier, preventing 1* Village cheesing of HR/GR slips. */
  if (r->kind != REQ_DELIVER && rank < r->rank) return 0;
  u32 n = 0;
  if (r->kind == REQ_BREAK) {
    for (u32 em = 1; em < EM_SPECIES; em++) {
      if (em != RF_EM_ROCKS) n += bits(quest[QUEST_BROKEN + em]);
    }
  } else if (r->kind == REQ_GATHER) {
    const u32 kind = REQ_GATHER_KIND(r->target);
    if (rf_req_area_of_map(save[SAVE_MAP]) == REQ_GATHER_AREA(r->target)) {
      n = q_gathers[kind == NODE_MINE ? GOT_MINE : kind == NODE_BUG ? GOT_BUG : GOT_HAND];
    }
  } else if ((r->kind == REQ_HUNT || r->kind == REQ_CAPTURE || r->kind == REQ_SMALL) &&
             r->target < EM_SPECIES) {
    n = *(const u16 *)(quest + QUEST_CAPTURED + r->target * 2);
    const u32 slain = *(const u16 *)(quest + QUEST_SLAIN + r->target * 2);
    if (r->kind == REQ_HUNT) {
      n += slain;
      for (u32 k = 0; k < GOALS && cleared && !n; k++) n = rf_needed_monster(file, k) == r->target;
    }
    if (r->kind == REQ_SMALL) n = slain;
  }
  const u32 left = r->goal > r->progress ? r->goal - r->progress : 0;
  return n < left ? n : left;
}

/* RF_HOOK_REWARDS: the quest is cleared. */
static void on_quest_clear(u8 *quest) {
  struct rf_save_more *m = rf_save_more();
  if (q_committed || !m || !quest_file(quest)) return;
  q_committed = 1;
  for (u32 k = 0; k < RF_REQUEST_SLOTS; k++) {
    struct rf_request *r = &m->requests[k];
    const u32 n = gain(r, quest, 1);
    if (!n) continue;
    r->progress += (u8)n;
    if (r->progress >= r->goal) {
      r->flags |= REQ_FLAG_DONE;
      if (m->request_toast < NOTICES_MAX) m->request_toast++;
    }
  }
}

/* --- The round. --- */

static void advance_round(void) {
  struct rf_save_more *m = rf_save_more();
  if (!m) return;
  if (!++m->request_round) m->request_round = 1;
  m->request_rerolls = 1;
  for (u32 k = 0; k < RF_REQUEST_SLOTS; k++) {
    struct rf_request *r = &m->requests[k];
    if (r->kind == REQ_EMPTY) continue;
    /* The board posts another in an empty place as the town loads. */
    if (r->flags & REQ_FLAG_CLAIMED) r->kind = REQ_EMPTY;
    else if (!(r->flags & REQ_FLAG_DONE) && !r->progress && ++r->age >= STALE_ROUNDS)
      r->kind = REQ_EMPTY;
  }
}

/* For resting's roll of the village (stay-in-bed.c), which calls it directly. */
void rf_requests_rested(void) { advance_round(); }

/* --- Drawing helpers (shared pinned-note visual language with requests-board.c). --- */

static const rf_sprite spr_paw __attribute__((aligned(4))) = {0, 94, 58, 57, HUD_TEX, 0};
static rf_sprite spr_monster __attribute__((aligned(4))) = {0, 0, 36, 36, 0x8002, 11};

static struct {
  u8 glyph_w, glyph_h, colour, text_layer, hud_layer;
} before;

static int begin(u8 *q, u8 *printer) {
  if (!printer) return 0;
  hud = q;
  before.glyph_w = printer[PRINTER_GLYPH_W], before.glyph_h = printer[PRINTER_GLYPH_H];
  before.colour = printer[PRINTER_COLOUR];
  before.text_layer = printer[PRINTER_LAYER], before.hud_layer = q[HUD_LAYER];
  if (rf_ratio_middle) rf_ratio_middle();
  q[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
  printer[PRINTER_COLOUR] = 0;
  return 1;
}
static void done(u8 *q, u8 *printer) {
  printer[PRINTER_GLYPH_W] = before.glyph_w, printer[PRINTER_GLYPH_H] = before.glyph_h;
  printer[PRINTER_COLOUR] = before.colour;
  printer[PRINTER_LAYER] = before.text_layer, q[HUD_LAYER] = before.hud_layer;
  if (rf_ratio_middle_done) rf_ratio_middle_done();
}

static u32 body_colour(void) { return has_sprites() ? WHITE : INK; }
static u32 dim_colour(void) { return has_sprites() ? TAUPE : GREY; }

static void truncate_line(u32 max_cols) {
  if (used <= max_cols) return;
  if (max_cols > 1) {
    line[max_cols - 1] = '.';
    line[max_cols] = 0;
    used = max_cols;
  } else {
    line[0] = 0;
    used = 0;
  }
}

static void text(s32 x, s32 y, u32 colour, const char *s) {
  put(s);
  print_shadow(x, y, colour);
}
static void text_right(s32 right, s32 y, u32 colour, const char *s) {
  text(right - (s32)rf_length(s) * COL, y, colour, s);
}
static void print_centered(s32 cx, s32 y, u32 colour) {
  print_shadow(cx - (s32)(used * COL) / 2, y, colour);
}
static void text_center(s32 cx, s32 y, u32 colour, const char *s) {
  put(s);
  print_centered(cx, y, colour);
}

static void icon(u32 item, s32 x, s32 y, s32 size) {
  rf_call8(rf_item_icon, (u32)hud, item, (u32)x, (u32)y, (u32)size, (u32)size, 0, 0xff);
}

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

static const struct rf_req_crate *crate_of(const struct rf_request *r) {
  return &rf_req_crates[r->reward_id < rf_req_crate_count ? r->reward_id : 0];
}

int rf_req_is_elder(const struct rf_request *r) {
  if (r->kind != REQ_HUNT && r->kind != REQ_CAPTURE) return 0;
  const u32 em = r->target;
  return em == 33 || em == 54 || em == 59 || em == 60 || em == 64 || em == 65;
}

int rf_req_is_rare_apex(u32 em) {
  return em == 41 || em == 42 || em == 53 || em == 75 || em == 78 || em == 81 || em == 26 ||
         em == 44 || em == 83;
}

/* By kind group (hunt, cull, gather, deliver, break) and client. */
enum { GROUP_HUNT, GROUP_SMALL, GROUP_GATHER, GROUP_DELIVER, GROUP_BREAK, GROUPS };
static u32 group_of(u32 kind) {
  return kind == REQ_SMALL     ? GROUP_SMALL
         : kind == REQ_GATHER  ? GROUP_GATHER
         : kind == REQ_DELIVER ? GROUP_DELIVER
         : kind == REQ_BREAK   ? GROUP_BREAK
                               : GROUP_HUNT;
}

static const char *const req_titles[GROUPS][REQ_CLIENTS] = {
    {"Ore-Hard Trouble", "Supply Trouble", "Roadside Worry", "Wild Encroachment", "Guild Warrant"},
    {"Forge Pests", "Sample Season", "Noisy Neighbours", "Crop Nibblers", "Cull Notice"},
    {"Feed the Forge", "Herb Run", "Pantry Basket", "Farm Errand", "Guild Survey"},
    {"Smithy Stock", "Smithy Stock", "Smithy Stock", "Barn Surplus", "Barn Surplus"},
    {"Break Study", "Break Study", "Break Study", "Break Study", "Break Study"},
};

static const char *const hunt_lore[REQ_CLIENTS][REQ_LORE_LINES] = {
    {"A tough hide's been blocking our", "mining crew in the field. Clear", "it off so the ore carts roll."},
    {"Herb gatherers can't reach their", "usual spots with it about. Drive", "it off and share my stores."},
    {"Oh, dearie me. That beast has", "been scaring caravans off the", "road. Be a dear and see it off?"},
    {"Our supply runners spotted this", "brute along their routes! Chase", "it off, meow, so we can stock up."},
    {"The Guild has logged sightings", "along the frontier. Hunt the", "target to keep the roads clear."},
};
static const char *const elder_lore[REQ_LORE_LINES] = {
    "Guild scouts report an Elder", "Dragon in the area. Confirm the", "sighting and drive it off."};
static const char *const capture_lore[REQ_LORE_LINES] = {
    "Guild researchers want a live", "specimen for study. Capture it", "intact and the crate is yours."};
static const char *const small_lore[REQ_CLIENTS][REQ_LORE_LINES] = {
    {"Little nuisances keep nicking", "my charcoal sacks. Thin them", "out before I lose my temper."},
    {"I need quiet hills to pick in.", "A few less of these would save", "me a great deal of bandages."},
    {"They rustle all night long and", "my knees can't chase them off.", "Would you, sweetheart?"},
    {"Paws and claws in the seedlings!", "Chase off the whole lot, meow,", "before the harvest's gone."},
    {"Numbers are up beyond bounds.", "Cull them to keep the balance,", "as the Guild's charter asks."},
};
static const char *const gather_lore[REQ_CLIENTS][REQ_LORE_LINES] = {
    {"The furnace is hungry and my", "stores are bare. Bring me what", "the rock will give you."},
    {"My jars run low. Gather with", "care: bruised leaves make for", "bitter medicine."},
    {"A warm stew wants a few things", "from out there. Fetch them and", "you'll get the first bowl."},
    {"The farm could use a hand out", "in the wild. Keep your eyes", "open and your satchel wide!"},
    {"A field survey is due. Work the", "points in the named area and", "report back to the board."},
};
static const char *const deliver_lore[2][REQ_LORE_LINES] = {
    {"Spare parts sitting in a box do", "nobody good. Pass some my way", "and I'll trade you fairly."},
    {"We're short for the season. If", "your box is bulging, the farm", "would be glad of the extras!"},
};
static const char *const break_lore[REQ_LORE_LINES] = {
    "Scholars want broken parts for", "study: horns, wings, tails. Any", "large monster's will do."};

const char *rf_req_title(const struct rf_request *r) {
  if (rf_req_is_elder(r)) return "Elder Sighting";
  if (r->kind == REQ_CAPTURE) return "Live Specimen";
  return req_titles[group_of(r->kind)][r->client < REQ_CLIENTS ? r->client : REQ_CLIENT_GUILD];
}

const char *const *rf_req_lore(const struct rf_request *r) {
  const u32 client = r->client < REQ_CLIENTS ? r->client : REQ_CLIENT_GUILD;
  if (rf_req_is_elder(r)) return elder_lore;
  if (r->kind == REQ_CAPTURE) return capture_lore;
  switch (group_of(r->kind)) {
  case GROUP_SMALL:
    return small_lore[client];
  case GROUP_GATHER:
    return gather_lore[client];
  case GROUP_DELIVER:
    return deliver_lore[client == REQ_CLIENT_FARM];
  case GROUP_BREAK:
    return break_lore;
  default:
    return hunt_lore[client];
  }
}

static const char *rank_name(const struct rf_request *r) {
  return r->rank >= REQ_RANK_GR ? "G Rank" : r->rank == REQ_RANK_HR ? "High Rank" : "Low Rank";
}

static void draw_target_icon(const struct rf_request *r, s32 x, s32 y) {
  if (r->kind == REQ_HUNT || r->kind == REQ_CAPTURE || r->kind == REQ_SMALL) {
    const u8 *e = rf_req_disc_table + (r->target < EM_SPECIES ? r->target : 0) * ENTRY_BYTES +
                  ENTRY_ICON;
    if (has_sprites() && e[2]) {
      spr_monster.u = e[0];
      spr_monster.v = e[1];
      hud_sprite(x + 4, y + 2, 36, 36, &spr_monster);
      return;
    }
    icon(rf_req_small_icon(r->target), x + 10, y + 8, 24);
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

/* --- The START menu's Requests view (pinned notes + pulled detail note, read-only). --- */

#define NOTE_W 96
#define NOTE_H 74
#define RIGHT_X 218
#define RIGHT_Y 16
#define RIGHT_W 252
#define RIGHT_H 236
#define RIGHT_IN (RIGHT_X + 12)
#define RIGHT_END (RIGHT_X + RIGHT_W - 12)
#define RIGHT_MID (RIGHT_X + RIGHT_W / 2)
#define STATUS_Y (RIGHT_Y + RIGHT_H - 29)

static const s16 note_pos[RF_REQUEST_SLOTS][2] = {
    {10, 16}, {110, 20}, {14, 96}, {112, 100}, {10, 176},
};

enum { SHUT, TOWN, HUNT };
static u32 frames; /* the pad hook's count */
static u8 want, open, swallow, cursor;
static u32 drawn_at;
static u16 held, pressed;
static u8 stars[RF_REQUEST_SLOTS]; /* bit i: the wishlist needs the crate's item i */

static void show(u32 where) {
  open = (u8)where;
  swallow = 1;
  pressed = 0;
  drawn_at = frames;
  if (where == TOWN) lock_pad(*rf_pad, 1);
  cursor = 0;
  int picked = 0;
  const struct rf_save_more *m = rf_save_more();
  for (u32 k = 0; m && k < RF_REQUEST_SLOTS; k++) {
    const struct rf_request *r = &m->requests[k];
    if (!picked && (r->flags & (REQ_FLAG_DONE | REQ_FLAG_CLAIMED)) == REQ_FLAG_DONE) {
      cursor = (u8)k;
      picked = 1;
    }
    stars[k] = 0;
    if (!rf_wishlist_needs || r->reward_id >= rf_req_crate_count) continue;
    for (u32 i = 0; i < 3; i++) {
      const u16 item = rf_req_crates[r->reward_id].items[i];
      if (item && rf_wishlist_needs(item)) stars[k] |= (u8)(1 << i);
    }
  }
}

static int valid_kind(u32 kind) { return kind >= REQ_HUNT && kind <= REQ_BREAK; }

static int deliverable(const struct rf_request *r) {
  return r->kind == REQ_DELIVER && !(r->flags & REQ_FLAG_CLAIMED) &&
         rf_req_box_count(save, r->target) >= r->goal;
}

static void put_note_label(const struct rf_request *r) {
  if (r->kind == REQ_BREAK) {
    put("Break parts");
  } else {
    put(rf_req_target_name(r, save));
  }
}

static void draw_note_badge(const struct rf_request *r, u32 live, s32 cx, s32 y) {
  if (r->flags & REQ_FLAG_CLAIMED) {
    text_center(cx, y, PEACH, "CLAIMED");
  } else if (r->flags & REQ_FLAG_DONE) {
    text_center(cx, y, YELLOW, "DONE");
  } else if (deliverable(r)) {
    text_center(cx, y, GLYPH_CYAN, "BOX");
  } else {
    const u32 shown = r->progress + live;
    number(shown);
    put("/");
    number(r->goal);
    print_centered(cx, y, live && shown >= r->goal ? YELLOW : live ? GLYPH_CYAN : WHITE);
  }
}

static void draw_slips(const struct rf_save_more *m, u8 *q, u32 where) {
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

    if (!valid_kind(r->kind)) {
      text_center(cx, ny + 34, dim_colour(), "Empty");
      continue;
    }

    draw_target_icon(r, nx + 26, ny + 7);
    if (has_sprites() && !(r->flags & REQ_FLAG_CLAIMED) && stars[s]) {
      hud_sprite(nx + NOTE_W - 16, ny + 6, 11, 12, &spr_star);
    }
    put_note_label(r);
    truncate_line(14);
    print_centered(cx, ny + 48, (r->flags & REQ_FLAG_CLAIMED) && !is_sel ? dim_colour() : WHITE);
    const u32 live = where == HUNT && !q_committed ? gain(r, q + HUD_QUEST, 0) : 0;
    draw_note_badge(r, live, cx, ny + 60);
    if (has_sprites() && (r->flags & REQ_FLAG_CLAIMED)) {
      hud_sprite(nx + NOTE_W - 38, ny + 12, 34, 33, &spr_paw);
    }
  }
}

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

static void draw_objective(const struct rf_request *r, u32 live, s32 x, s32 y) {
  const u32 body = body_colour();
  const int show_box = r->kind == REQ_DELIVER && !(r->flags & REQ_FLAG_CLAIMED);
  const int show_note = !show_box && !rf_req_is_elder(r) && (r->flags & REQ_FLAG_UNDERHUNTED);
  const s32 top = (show_box || show_note) ? y : y + 6;
  text(x, top, PEACH, rf_req_title(r));

  switch (r->kind) {
  case REQ_HUNT:
    put("Hunt: ");
    put(rf_req_target_name(r, save));
    break;
  case REQ_CAPTURE:
    put("Capture: ");
    put(rf_req_target_name(r, save));
    break;
  case REQ_SMALL:
    put("Cull: ");
    put(rf_req_target_name(r, save));
    break;
  case REQ_GATHER: {
    const u32 node = REQ_GATHER_KIND(r->target);
    put(node == NODE_MINE ? "Mine " : node == NODE_BUG ? "Bugs: " : "Forage ");
    put(rf_req_target_name(r, save));
    break;
  }
  case REQ_DELIVER:
    put("Deliver: ");
    put(rf_req_target_name(r, save));
    put(" x");
    number(r->goal);
    break;
  default:
    put("Break parts");
    break;
  }
  if (r->kind != REQ_DELIVER) {
    put(" (");
    number(r->progress + live);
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
    text(x, top + 27, PEACH,
         rf_req_is_rare_apex(r->target) ? "* Unchecked threat" : "* Population rising");
  }
}

static void draw_details(const struct rf_request *r, u32 s, u32 live) {
  if (!valid_kind(r->kind)) {
    text_center(RIGHT_MID, RIGHT_Y + 108, dim_colour(), "Come back later.");
    return;
  }
  text(RIGHT_IN, RIGHT_Y + 13, YELLOW, rf_req_client_name(r->client));
  text_right(RIGHT_END, RIGHT_Y + 13, PEACH, rank_name(r));
  fill(RIGHT_IN, RIGHT_Y + 27, RIGHT_W - 24, 1, 0x3b2c1e, 0x70);

  if (has_sprites()) hud_sprite(RIGHT_IN, RIGHT_Y + 33, 44, 40, &spr_hide);
  else box(RIGHT_IN, RIGHT_Y + 33, 44, 40, LEATHER);
  frame(RIGHT_IN, RIGHT_Y + 33, 44, 40, 1, 0x3b2c1e);
  draw_target_icon(r, RIGHT_IN, RIGHT_Y + 33);
  draw_objective(r, live, RIGHT_IN + 48, RIGHT_Y + 32);

  const char *const *lore = rf_req_lore(r);
  for (u32 k = 0; k < REQ_LORE_LINES; k++) {
    text(RIGHT_IN, RIGHT_Y + 80 + (s32)k * 13, body_colour(), lore[k]);
  }

  text(RIGHT_IN, RIGHT_Y + 130, YELLOW, "REWARD");
  if (has_sprites() && (r->flags & REQ_FLAG_CLAIMED)) {
    hud_sprite(RIGHT_END - 56, RIGHT_Y + 144, 54, 53, &spr_paw);
  }
  const struct rf_req_crate *c = crate_of(r);
  s32 y = RIGHT_Y + 144;
  for (u32 j = 0; j < 3; j++) {
    if (!c->items[j] || !c->qtys[j]) continue;
    icon(c->items[j], RIGHT_IN + 2, y - 2, 16);
    put(item_name(save, c->items[j]));
    put(" x");
    number(c->qtys[j]);
    const s32 end = RIGHT_IN + 22 + (s32)(used * COL);
    print_shadow(RIGHT_IN + 22, y, body_colour());
    if (has_sprites() && (stars[s] & (1u << j))) hud_sprite(end + 4, y - 2, 13, 14, &spr_star);
    y += 14;
  }
  icon(COIN_ITEM, RIGHT_IN + 2, y - 2, 16);
  number(REQ_CRATE_ZENNY(c));
  put("z");
  print_shadow(RIGHT_IN + 22, y, YELLOW);

  if (r->flags & REQ_FLAG_CLAIMED) {
    text_center(RIGHT_MID, STATUS_Y, PEACH, "Fulfilled");
  } else if (r->flags & REQ_FLAG_DONE) {
    text_center(RIGHT_MID, STATUS_Y, YELLOW, "Ready");
  } else if (deliverable(r)) {
    text_center(RIGHT_MID, STATUS_Y, GLYPH_CYAN, "Ready");
  } else if (live && r->progress + live >= r->goal) {
    text_center(RIGHT_MID, STATUS_Y, YELLOW, "Complete on clear");
  } else {
    put("In progress (");
    number(r->progress + live);
    put("/");
    number(r->goal);
    put(")");
    print_centered(RIGHT_MID, STATUS_Y, live ? GLYPH_CYAN : WHITE);
  }
}

static void page(u8 *q, u32 where) {
  u8 *printer = *rf_printer;
  const struct rf_save_more *m = rf_save_more();
  if (!printer || !m || open != where) return;
  drawn_at = frames;
  const u32 now = pressed;
  pressed = 0;
  if (now & (rf_back_button() | RF_BUTTON_START)) {
    open = SHUT;
    rf_play_sound(SOUND_BACK);
    return;
  }
  if (now & (RF_BUTTON_UP | RF_BUTTON_DOWN | RF_BUTTON_LEFT | RF_BUTTON_RIGHT)) {
    static const u8 nav_up[RF_REQUEST_SLOTS] = {4, 3, 0, 1, 2};
    static const u8 nav_down[RF_REQUEST_SLOTS] = {2, 3, 4, 4, 0};
    static const u8 nav_side[RF_REQUEST_SLOTS] = {1, 0, 3, 2, 4};
    const u32 next = now & RF_BUTTON_UP     ? nav_up[cursor]
                     : now & RF_BUTTON_DOWN ? nav_down[cursor]
                                            : nav_side[cursor];
    if (next != cursor) {
      cursor = (u8)next;
      rf_play_sound(SOUND_MOVE);
    }
  }
  if (!begin(q, printer)) return;
  fill(0, 0, SCREEN_W, 272, 0x0c0906, 0x58);
  draw_slips(m, q, where);
  draw_paper();
  const struct rf_request *r = &m->requests[cursor];
  const u32 live = where == HUNT && !q_committed ? gain(r, q + HUD_QUEST, 0) : 0;
  draw_details(r, cursor, live);
  done(q, printer);
}

/* --- The town's notice. --- */

static u32 toast_count, toast_from;

static void toast(u8 *q) {
  u8 *printer = *rf_printer;
  struct rf_save_more *m = rf_save_more();
  if (!printer || !m || board_open || open) return;
  const u32 stage = *(const u16 *)(save + SAVE_STAGE);
  if (stage != AREA_POKKE && stage != AREA_HALL) return;
  if (toast_count && frames - toast_from >= TOAST_FRAMES) toast_count = 0;
  if (m->request_toast) {
    toast_count = m->request_toast;
    toast_from = frames;
    m->request_toast = 0;
  }
  if (!toast_count) return;
  if (!begin(q, printer)) return;
  if (toast_count == 1) {
    put("Request complete");
  } else {
    number(toast_count);
    put(" requests complete");
  }
  const s32 w = (s32)(used * COL) + 28;
  const s32 x = (SCREEN_W - w) / 2;
  const rf_rect box_r = {(u16)x, 38, (u16)w, 26, GLYPH, GLYPH, 0, 0, (s16)(x + 14), 45, 16, {0}};
  rf_draw_window(q, &box_r, "", 0xff);
  print_shadow(x + 14, 45, YELLOW);
  done(q, printer);
}

/* --- Hooks. --- */

static void on_menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  /* Watched, not taken: the game's calls run as they were. */
  if (m->game == (const void *)rf_req_gather) {
    if (rf_game_task_loaded() && q_hud && quest_file(q_hud + HUD_QUEST)) q_gathers[GOT_HAND]++;
    return;
  }
  if (m->game == (const void *)rf_req_village_roll) {
    advance_round();
    return;
  }
  if (m->site != (u32)rf_req_town_draw_site) return;
  if (!m->handled) {
    m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
    m->handled = 1;
  }
  u8 *q = (u8 *)m->args[0];
  const u8 *pad = *rf_pad;
  if (want && pad && !pad[PAD_LOCK]) show(TOWN);
  want = 0;
  page(q, TOWN);
  toast(q);
}

/* The quest's HUD (hook 1): the page, over play. */
static void on_hud(u8 *q) {
  if (want && rf_game_task_loaded()) show(HUNT);
  want = 0;
  page(q, HUNT);
}

static void on_pad(u8 *ctrl) {
  const int town = !rf_game_task_loaded();
  frames++;
  if (town) q_hud = 0;
  if (!ctrl) return;
  u32 *buttons = (u32 *)(ctrl + CTRL_BUTTONS);
  const u16 now = (u16)*buttons, new = now & ~held;
  held = now;
  /* The screen under it stopped being drawn. */
  if (open && frames - drawn_at > 2) open = SHUT;
  if (open) pressed |= new;
  if (!open && !now) swallow = 0;
  lock_pad(*rf_pad, swallow && town);
  if (!swallow) return;
  *buttons &= ~0xffffu;
  ctrl[CTRL_STICK_X] = ctrl[CTRL_STICK_Y] = 0x80;
}

static void run(void) { want = 1; }
static const struct rf_entry entry = {
    "Requests",
    "View your active village and\nGuild requests.",
    run,
};

/* Before the other pad readers, so the START page keeps buttons from them on quests too. */
void rf_requests_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  q_hud = 0;
  rf_zero(q_gathers, sizeof q_gathers);
  q_node_list = 0;
  q_node_count = 0;
  q_committed = 0;
  board_open = 0;
  want = open = swallow = cursor = 0;
  pad_locked = 0;
  held = pressed = 0;
  drawn_at = frames;
  toast_count = toast_from = 0;
  rf_on(RF_HOOK_QUEST_LOAD, on_quest_load);
  rf_on(RF_HOOK_QUEST_FRAME, on_quest_frame);
  rf_on(RF_HOOK_REWARDS, on_quest_clear);
  rf_on(RF_HOOK_MENU, on_menu);
  rf_on(RF_HOOK_HUD, on_hud);
  rf_on(RF_HOOK_PAD, on_pad);
}

/* After the menu, which empties its entries. */
void rf_requests_menu_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  if (!rf_add_entry) return;
  rf_add_entry(RF_MENU_QUEST, &entry);
  rf_add_entry(RF_MENU_VILLAGE, &entry);
}
