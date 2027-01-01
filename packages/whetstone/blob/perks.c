/*
 * Guild perks (setting guild.perks): Guild Points, which the game otherwise
 * only counts towards an award, buy perks that last, on a tree. The Guild Hall
 * Felyne keeps it: talking to her opens it, in place of her chat.
 *
 * - She greets the hunter in her dialogue box, then opens the tree: a sea
 *   chart with the perks as seals (the game's item icons) on islands, routes
 *   linking them from the Guild Hall's pennant at its root, the islands marked with hills,
 *   trees and huts. The D-pad moves between them; the panel below says what the chosen one does
 *   and costs.
 * - A perk can be bought once one it links from is owned and its gates are
 *   met. Its price is a small fee next to its gates, scaled to what a quest
 *   of its rank pays. One at the tree's edge (no owned perk links from it)
 *   can be refunded for its price (a deposit stays paid).
 * - Owned perks are bits in the save's Whetstone data, so they carry over to
 *   a disc of another seed. A perk's bit is perk_bit's (perks-chart.h), not
 *   its place in the tree, so perks can come and go without moving another's.
 *
 * The perks: the tree holds every perk planned; each group's are in a file
 * included below (perks-<group>.c), and built() says which are in. The
 * Nerve perks are here: while owned, their monster's roars, wind pressure
 * and tremors don't stop the hunter (its subspecies and rare species too),
 * by answering the reaction handlers' has_skill(hunter, skill) calls with 1
 * for it. Every other perk is in too, in its group's file. The gates' counts
 * are perks-gates.c's.
 *
 * Hooks: the menu hook's calls (rf_perks_site): the town's chat NPC talk,
 * which runs the tree instead of the Felyne's talk from the frame after it
 * sets up, the map draw's has_map, the reaction handlers' has_skill calls
 * (the monster is at the hunter's +0x2F4, its species byte at the monster's
 * +0x1E8). Each group's calls follow, on their own site extern
 * (rf_perks_<group>_site). The pad hook reads the buttons and keeps them
 * from the game with its input lock while she talks.
 *
 * The design board (a test build only, rf_perks_board): her "See the perks"
 * opens a sheet of the seals in their states instead, to see in game, and a
 * page of fills to find how many the HUD takes; × goes on to the tree.
 */
#include "rf.h"
#include "rf-util.h"
#include "text-now.h"
#include "pad-lock.h"
#include "captured.h"

/* Found per disc (src/patches/perks.ts). */
extern const u8 rf_perks_site[];  /* the talk's call's site; the map's is the next */
extern const u8 rf_chat_talk[];   /* talk(talk object): 2 to go on, 0 or 3 to end */
extern const u8 rf_show_message[]; /* show_message(hud, text, progress, kind, flag) */
/* rf_item_icon (rf-util.h) draws 16 pixels high below a width of 21, else 24. */
__attribute__((weak)) extern const u8 rf_hud_sprite[];  /* sprite(hud, x, y, w, h, index, 0, 0) */
__attribute__((weak)) extern const u8 rf_hud_sprites[]; /* EBOOT's 12-byte sprite-record table */
extern const u8 rf_perks_board[];   /* 2 on the design board's disc, else 1 */

/* The talk object (src/patches/perks.ts). */
#define TALK_STEP 0x39 /* 0: setting up; 1: talking */
#define TALK_NPC 0x3b  /* the NPC's talk ID */
#define TALK_ON 2
#define TALK_END 0
/* The Guild Hall Felyne's talk ID. */
#define FELYNE 0x14
/* The reaction handlers' has_skill calls after the map draw's (src/patches/perks.ts). */
#define NERVE_CALLS 7

#define SOUND_BOUGHT 25
#define SOUND_REFUNDED 19

/*
 * The tree. A perk's place is in pixels from the Guild Hall on the chart (the islands below are
 * drawn round them); `from` is the one it links from. `soon`: not built yet,
 * shown on the tree but not for sale (but on the design board's disc, to see the seals).
 */
#define ROOT 0
enum { SMALL, NOTABLE, KEYSTONE };
/*
 * A perk's gates, on top of its price: the Guild's Hunter Rank, the Village Elder's key quests (by
 * stars), a deposit from the Item Box (paid on buying and not refunded), or a milestone (one of
 * COUNTERS, counted from play). A secret perk shows as ??? until its gates are met.
 */
enum { G_NONE, G_HR, G_VILLAGE, G_DEPOSIT, G_MILESTONE };
typedef struct {
  u8 kind;
  u16 n;             /* the rank, the stars, the count to deposit or to reach */
  u16 what;          /* the deposit's item, or the milestone's counter */
  const char *label; /* the item's name, or what the milestone counts */
} gate_t;
typedef struct {
  const char *name;
  const char *effect;
  u16 icon; /* an item's icon; 0 for the Guild Hall's pennant */
  s16 x, y;
  s16 from;
  u8 kind;
  u8 soon;
  u32 cost; /* in Guild Points */
  gate_t gate[2];
  u8 secret;
} perk_t;
/* The chart's other pieces: land, the marks on it and at sea (sprites of fills), and the keystones'
 * designs, whose pieces' colours are roles coloured by the seal's state. */
typedef struct {
  s16 x, y;
  u8 w, h;
  u8 style; /* its land_styles entry */
} blob_t;
/* A region: islands apart from the others, its name in the island list and the perk it goes to. */
typedef struct {
  const char *name;
  u16 entry;
  gate_t reveal; /* under fog until this gate is met (G_NONE: none)... */
  s16 perk;      /* ...and this perk is owned (-1: none) */
} region_t;
typedef struct {
  s8 x, y;
  u8 w, h, c;
} piece_t;
typedef struct {
  u16 first;
  u8 count, r; /* r: half its size */
} sprite_t;
typedef struct {
  s16 x, y;
  u8 sprite;
} mark_t;
typedef struct {
  const char *name;
  u16 first, count;
  u8 size; /* across, for the cursor and the routes */
} design_t;
#include "perks-chart.h"

/*
 * The monsters each hunt counter counts, from data/ (names in
 * data/strings/en.json): a monster and its subspecies and rare species. The
 * game puts a monster's emID in its species byte (monster + 0x1E8).
 */
#define HUNT_SPECIES 3
static const u8 hunt_species[COUNTERS][HUNT_SPECIES] = {
    [CT_HUNT_BULLDROME] = {68},
    [CT_HUNT_CEPHADROME] = {8},
    [CT_HUNT_DAIMYO_HERMITAUR] = {48, 86},
    [CT_HUNT_CONGALALA] = {52, 85},
    [CT_HUNT_YIAN_KUT_KU] = {6, 38},
    [CT_HUNT_GYPCEROS] = {20, 39},
    [CT_HUNT_KHEZU] = {15, 45},
    [CT_HUNT_PLESIOTH] = {21, 46},
    [CT_HUNT_BLANGONGA] = {51, 84},
    [CT_HUNT_RATHIAN] = {1, 37, 42},
    [CT_HUNT_RATHALOS] = {11, 41, 49},
    [CT_HUNT_BASARIOS] = {22},
    [CT_HUNT_TIGREX] = {75},
    [CT_HUNT_DIABLOS] = {14, 43},
    [CT_HUNT_GRAVIOS] = {17, 47},
    [CT_HUNT_KIRIN] = {33},
    [CT_HUNT_TEOSTRA] = {65},
    [CT_HUNT_CHAMELEOS] = {59},
    [CT_HUNT_HYPNOCATRICE] = {82},
    [CT_HUNT_RAJANG] = {53, 89},
    [CT_HUNT_NARGACUGA] = {81},
    [CT_HUNT_KUSHALA_DAORA] = {54, 60},
    [CT_HUNT_AKANTOR] = {76},
    [CT_HUNT_LAVASIOTH] = {83},
    [CT_HUNT_UKANLOS] = {88},
};

static u8 *save;
static struct rf_save_data *data;
static u32 now;  /* frames, counted by the pad hook */
static u32 seen; /* the frame the talk last ran */
static u8 open;
static u8 view;
/* The perk at the cursor, or NONE when it's out at sea. */
#define NONE 0xffff
static u16 cursor;
/* The island list (SELECT): open, and its chosen row, a region. */
static u8 listing;
static u8 list_row;
static u8 stick_x = 128, stick_y = 128; /* the stick this frame, while she talks */
static u16 held;
static u16 pressed;
static u8 swallow;
enum { GREET, TREE, BOARD };

/* The game's count of Guild Points: only ever added to (rf.h, RF_SAVE_GUILD_POINTS). */
static u32 *guild_points(void) { return (u32 *)(save + RF_SAVE_GUILD_POINTS); }
/* The most Guild Points the count holds (the game's cap and perks-starter.c's). */
#define ST_POINTS_MAX 99999999u
/* What's left to spend on perks: the game's count less what perks cost. */
static u32 guild_balance(void) {
  const u32 total = *guild_points();
  return total > data->points_spent ? total - data->points_spent : 0;
}
static u32 confirm_button(void) { return rf_swap_mask((u32)rf_reward_confirm); }
static u32 back_button(void) { return confirm_button() == RF_BUTTON_CROSS ? RF_BUTTON_CIRCLE : RF_BUTTON_CROSS; }

/* Poogie's Pen's perks are owned by their bit in poogie_perks (perks-poogie.c), the Felyne
 * island's by theirs in felyne_perks (perks-felyne.c). */
static s32 poogie_perk(u32 p);
static s32 felyne_perk(u32 p);
static int at_ease(u32 p); /* blob/perks-calm.c */
static int victory_spoils(u32 p); /* blob/perks-spoils.c */
static s32 starter_perk(u32 p); /* blob/perks-starter.c */
/* The starter perks, then the Apothecary's, in the order of their bits in starter_perks: append
 * only. */
enum {
  ST_PROVISIONS,
  ST_PACK_MULE,
  ST_CAREFUL,
  ST_CARVING,
  ST_SHARPENING,
  ST_CONNECTIONS,
  ST_INSURANCE,
  ST_RESILIENCE,
  ST_EARLY,
  ST_AP_HUB,
  ST_AP_SWIG,
  ST_AP_SWIG_ROLL,
  ST_AP_DOWN_IN_ONE,
  ST_AP_POTIONS,
  ST_AP_POTION_ROLL,
  ST_AP_BOTTOMS_UP,
  STARTER_PERKS
};
static int mithridatism_perk(u32 p);
static s32 stun_perk(u32 p); /* blob/perks-stun.c */
static s32 pouch_perk(u32 p); /* blob/perks-pouch.c */
/* An uncharted perk's bit in uncharted_found and uncharted_perks, or -1 for the rest. */
static s32 uncharted_perk(u32 p) {
  return p >= UNCHARTED_FIRST && p < UNCHARTED_FIRST + UNCHARTED_PERKS ? (s32)(p - UNCHARTED_FIRST) : -1;
}
/* An uncharted perk the cursor hasn't found yet: not drawn, and nothing goes to it. The design
 * board's disc shows them all, as it shows every region clear. */
static int board_disc(void);
static int uncharted(u32 p) {
  const s32 u = uncharted_perk(p);
  return u >= 0 && !((data->uncharted_found >> u) & 1) && !board_disc();
}
/* A save bit (perk_bit): `perks` holds the first 256, `perks_more` the rest. */
static u32 *bit_word(u32 b) { return b < 256 ? &data->perks[b >> 5] : &data->perks_more[(b - 256) >> 5]; }
static int bit_get(u32 b) { return (*bit_word(b) >> (b & 31)) & 1; }
static void bit_set(u32 b, int on) {
  if (on) *bit_word(b) |= 1u << (b & 31);
  else *bit_word(b) &= ~(1u << (b & 31));
}
/* A retired place (RETIRED_FIRST, perks-chart.h): kept for old saves' bits, never drawn, owned
 * or sold. */
static int retired(u32 p) { return p >= RETIRED_FIRST && p < RETIRED_FIRST + RETIRED_PERKS; }
/*
 * Where each perk's bit is in the save data, + 1: its byte times 8 and the bit
 * in that (little-endian, so a wider field's bits run on through its bytes). 0
 * for a retired place, and until it's worked out: asking each perk's own group
 * took 5% of a quest's frame, as the perks are asked for hundreds of times in one.
 */
static u16 owned_at[PERKS];
static u8 owned_known;
#define SAVE_BITS(field) ((u32)__builtin_offsetof(struct rf_save_data, field) * 8)
_Static_assert(sizeof(struct rf_save_data) * 8 < 65535, "owned_at holds a bit's place");
static u32 owned_bit(u32 p) {
  if (at_ease(p)) return SAVE_BITS(at_ease);
  const s32 u = uncharted_perk(p);
  if (u >= 0) return SAVE_BITS(uncharted_perks) + (u32)u;
  if (victory_spoils(p)) return SAVE_BITS(victory_spoils);
  if (mithridatism_perk(p)) return SAVE_BITS(mithridatism);
  const s32 s = stun_perk(p);
  if (s >= 0) return SAVE_BITS(stun_perks) + (u32)s;
  const s32 po = pouch_perk(p);
  if (po >= 0) return SAVE_BITS(pouch_perks) + (u32)po;
  const s32 st = starter_perk(p);
  if (st >= 0) return SAVE_BITS(starter_perks) + (u32)st;
  const s32 k = poogie_perk(p);
  if (k >= 0) return SAVE_BITS(poogie_perks) + (u32)k;
  const s32 f = felyne_perk(p);
  if (f >= 0) return SAVE_BITS(felyne_perks) + (u32)f;
  const u32 b = perk_bit[p];
  return b < 256 ? SAVE_BITS(perks) + b : SAVE_BITS(perks_more) + b - 256;
}
static int owned(u32 p) {
  if (!owned_known) {
    for (u32 q = 0; q < PERKS; q++) owned_at[q] = retired(q) ? 0 : (u16)(owned_bit(q) + 1);
    owned_known = 1;
  }
  if (!owned_at[p]) return 0;
  const u32 b = owned_at[p] - 1u;
  return p == ROOT || ((((const u8 *)data)[b >> 3] >> (b & 7)) & 1);
}
static void set_owned(u32 p, int on) {
  if (retired(p)) return;
  if (at_ease(p)) {
    data->at_ease = (u8)on;
    return;
  }
  if (victory_spoils(p)) {
    data->victory_spoils = (u8)on;
    return;
  }
  const s32 u = uncharted_perk(p);
  if (u >= 0) {
    if (on) data->uncharted_perks |= (u8)(1u << u);
    else data->uncharted_perks &= (u8)~(1u << u);
    return;
  }
  if (mithridatism_perk(p)) {
    data->mithridatism = (u8)on;
    return;
  }
  const s32 s = stun_perk(p);
  if (s >= 0) {
    if (on) data->stun_perks |= (u8)(1u << s);
    else data->stun_perks &= (u8)~(1u << s);
    return;
  }
  const s32 po = pouch_perk(p);
  if (po >= 0) {
    if (on) data->pouch_perks |= (u8)(1u << po);
    else data->pouch_perks &= (u8)~(1u << po);
    return;
  }
  const s32 st = starter_perk(p);
  if (st >= 0) {
    if (on) data->starter_perks |= (u16)(1u << st);
    else data->starter_perks &= (u16)~(1u << st);
    return;
  }
  const s32 k = poogie_perk(p);
  if (k >= 0) {
    if (on) data->poogie_perks |= (u8)(1u << k);
    else data->poogie_perks &= (u8)~(1u << k);
    return;
  }
  const s32 f = felyne_perk(p);
  if (f >= 0) {
    if (on) data->felyne_perks |= 1u << f;
    else data->felyne_perks &= ~(1u << f);
    return;
  }
  bit_set(perk_bit[p], on);
}
static int ends_with(const char *s, const char *tail) {
  u32 n = 0, m = 0;
  while (s[n]) n++;
  while (tail[m]) m++;
  if (m > n) return 0;
  for (u32 k = 0; k < m; k++) {
    if (s[n - m + k] != tail[k]) return 0;
  }
  return 1;
}
/*
 * What a track's perks' names end with. Which perk ends with which is worked
 * out once: comparing the names took 4% of a quest's frame. Each track's are
 * linked in the chart's order, as its features go through them several times a
 * frame; going through the whole chart took 11% of a fight's.
 *
 *   for (u32 p = track_first(CHART); p; p = track_next[p])
 */
enum { NERVE, SIGHTING, TRACKS, CAPTOR, VITALS, FORTUNE, HOARD, TROPHY, CHART, SURVEY, NATIVE, LORE, TRACKED };
static const char *const track_names[TRACKED] = {" Nerve",   " Sighting", " Tracks", " Captor",
                                                 " Vitals",  " Fortune",  " Hoard",  " Trophy",
                                                 " Chart",   " Survey",   " Native", " Lore"};
static u8 track_of[PERKS];   /* its place in track_names + 1, 0 for none */
static u16 track_next[PERKS]; /* the next perk of its track, 0 (the root, in none) after the last */
static u16 track_heads[TRACKED];
static u8 tracks_known;
static void find_tracks(void) {
  if (tracks_known) return;
  tracks_known = 1;
  for (u32 q = PERKS - 1; q; q--) {
    for (u32 t = 0; t < TRACKED; t++) {
      if (!ends_with(perks[q].name, track_names[t])) continue;
      track_of[q] = (u8)(t + 1);
      track_next[q] = track_heads[t];
      track_heads[t] = (u16)q;
      break;
    }
  }
}
static u32 track_first(u32 track) {
  find_tracks();
  return track_heads[track];
}
static int in_track(u32 p, u32 track) {
  find_tracks();
  return track_of[p] == track + 1;
}
/*
 * Whether the perk with this name is owned. `at` keeps its place in the chart
 * from the first time: a static of the caller's, which OWNED makes.
 */
static int owned_named(u16 *at, const char *name) {
  for (u32 p = 1; !*at && p < PERKS; p++) {
    const char *a = perks[p].name, *b = name;
    while (*a && *a == *b) a++, b++;
    if (*a == *b) *at = (u16)p;
  }
  return *at && owned(*at);
}
#define OWNED(name) (__extension__({ static u16 at_; owned_named(&at_, name); }))
/* A Nerve perk: its monster's hunt counter, its name; built now. */
static int nerve(u32 p) {
  const gate_t *g = &perks[p].gate[0];
  return p != ROOT && g->kind == G_MILESTONE && g->what >= CT_HUNT_BULLDROME &&
         g->what <= CT_HUNT_UKANLOS && in_track(p, NERVE);
}
static int charts_built(u32 p);
static int monster_hud_built(u32 p); /* blob/perks-monster-hud.c */
static int vitals_built(u32 p); /* blob/perks-vitals.c */
static int carves_rewards_built(u32 p);
static int gathering_built(u32 p);
static int surveys_built(u32 p); /* blob/perks-surveys.c */
int tools_pouch_built(u32 p);
static int climate_built(u32 p);
static int tactician_items_built(u32 p);
static int tactician_moves_built(u32 p);
static int fortune_built(u32 p);
static int tactician_gear_built(u32 p);
static int bare_isle_built(u32 p);
static int felyne_built(u32 p);
static int gates_built(u32 p);
int kits_built(u32 p);
static int acclimation_built(u32 p);
static int motion_built(u32 p);
static int sprint_built(u32 p); /* blob/perks-sprint.c */
static int calm_built(u32 p); /* blob/perks-calm.c */
static int spoils_built(u32 p); /* blob/perks-spoils.c */
static int pact_built(u32 p); /* blob/perks-pact.c */
static int poogie_built(u32 p); /* blob/perks-poogie.c */
static int starter_built(u32 p); /* blob/perks-starter.c */
static int apothecary_built(u32 p); /* blob/perks-apothecary.c */
static int mithridatism_built(u32 p); /* blob/perks-mithridatism.c */
static int stun_built(u32 p); /* blob/perks-stun.c */
static int pouch_built(u32 p); /* blob/perks-pouch.c */
static int bulldrome_built(u32 p); /* blob/perks-bulldrome.c */
static void starter_resilience(u8 *h, s16 *dmg);
static int starter_has(u32 bit);
static int built(u32 p) {
  return nerve(p) || charts_built(p) || monster_hud_built(p) || vitals_built(p) ||
         carves_rewards_built(p) || gathering_built(p) || tools_pouch_built(p) ||
         climate_built(p) || tactician_items_built(p) || tactician_moves_built(p) ||
         bare_isle_built(p) || felyne_built(p) || gates_built(p) || kits_built(p) ||
         fortune_built(p) || surveys_built(p) || acclimation_built(p) || tactician_gear_built(p) || motion_built(p) ||
         sprint_built(p) || pact_built(p) || calm_built(p) || spoils_built(p) ||
         poogie_built(p) || starter_built(p) || apothecary_built(p) || mithridatism_built(p) ||
         stun_built(p) || pouch_built(p) || bulldrome_built(p);
}
/* Whether an owned Nerve perk covers `species`. */
static int nerve_covers(u32 species) {
  for (u32 p = track_first(NERVE); p; p = track_next[p]) {
    if (!nerve(p) || !owned(p)) continue;
    const u8 *row = hunt_species[perks[p].gate[0].what];
    for (u32 k = 0; k < HUNT_SPECIES; k++) {
      if (row[k] == species) return 1;
    }
  }
  return 0;
}
#include "perks-charts.c"
#include "perks-monster-hud.c"
#include "perks-carves-rewards.c"
#include "perks-gathering.c"
#include "perks-tools-pouch.c"
#include "perks-climate.c"
#include "perks-tactician-items.c"
#include "perks-tactician-moves.c"
#include "perks-bare-isle.c"
#include "perks-felyne.c"
#include "perks-gates.c"
#include "perks-vitals.c"
#include "perks-bulldrome.c"
#include "perks-kits.c"
#include "perks-fortune.c"
#include "perks-surveys.c"
#include "perks-acclimation.c"
#include "perks-tactician-gear.c"
#include "perks-motion.c"
#include "perks-sprint.c"
#include "perks-pact.c"
#include "perks-poogie.c"
#include "perks-calm.c"
#include "perks-spoils.c"
#include "perks-starter.c"
#include "perks-apothecary.c"
#include "perks-mithridatism.c"
#include "perks-stun.c"
#include "perks-pouch.c"
/* The design board's disc (a test build: src/patches/perks.ts): 2, else 1. */
static int board_disc(void) { return (u32)rf_perks_board == 2; }
static int for_sale(u32 p) { return built(p) || board_disc(); }
/*
 * Fog of war: a region with a reveal (regions[].reveal and .perk, in perks-chart.h) is hidden under
 * fog until it's met. fog[r] is 255 while it hides, then the fog thinning out, 0 gone. The
 * fog lifting is kept in the save (regions_seen, regions_more past 16, by the region's place),
 * so it stays lifted; a fogged region's perks aren't shown: no land, marks, seals or routes, the
 * cursor doesn't stop on them and the island list leaves it out. Each monster's island is a
 * region, under fog until that monster is first hunted or captured.
 */
_Static_assert(REGIONS <= 16 + 32 * RF_REGIONS_MORE, "the Guild chart's regions: no save bits left");
static int region_seen(u32 r) {
  return r < 16 ? (data->regions_seen >> r) & 1 : (data->regions_more[(r - 16) >> 5] >> ((r - 16) & 31)) & 1;
}
static void region_see(u32 r) {
  if (r < 16) data->regions_seen |= (u16)(1u << r);
  else data->regions_more[(r - 16) >> 5] |= 1u << ((r - 16) & 31);
}
#define FOG 255
#define NO_REGION 0xff
static u8 fog[REGIONS];
static u8 reveal_wait; /* frames until the next region's fog lifts */
static int fogged(u32 r) { return r != NO_REGION && fog[r] == FOG; }
/* Whether the chart shows perk `p`. */
static int shown(u32 p) {
  return pact_shown(p) && !fogged(perk_region[p]) && !uncharted(p) && !retired(p);
}
/*
 * Once per save: until 2026-12 a perk took its price off the game's own
 * count, which the Village board reads for its elder dragon quests (rf.h,
 * RF_SAVE_GUILD_POINTS). What the owned perks cost goes back on the count and
 * into `points_spent`, so the balance stays as it was. After Bulldrome's
 * refund (perks-bulldrome.c), which still pays into the count.
 */
/* A refund's price back on the balance: off what was spent, and past that (a perk never paid
 * for) on the game's count. */
static void refund_points(u32 cost) {
  if (data->points_spent >= cost) {
    data->points_spent -= cost;
    return;
  }
  *guild_points() += cost - data->points_spent;
  data->points_spent = 0;
}
/*
 * Perks gone in 2026-12: the Bestiary's keystone, which every monster's island led from, and the
 * five Field Guides up its spine (Village 1-2, 3-4, 5-6, High Rank, G Rank), each carving its
 * row's monsters a little quicker. Their bits are never given to another perk (PERK_BITS,
 * perks-chart.h), so on every load any still set is refunded at its price and cleared. Region 1,
 * the Bestiary's, is Bulldrome's island now: its fog's bit is forgotten once.
 */
#define GONE_PERKS 6
static const u16 gone_bit[GONE_PERKS] = {1, 6, 35, 85, 129, 163};
static const u32 gone_cost[GONE_PERKS] = {500, 5000, 12500, 50000, 120000, 200000};
static void gone_refund(void) {
  for (u32 k = 0; k < GONE_PERKS; k++) {
    if (!bit_get(gone_bit[k])) continue;
    refund_points(gone_cost[k]);
    bit_set(gone_bit[k], 0);
  }
  if (!data->bestiary_split) {
    data->regions_seen &= (u16)~(1u << 1);
    data->bestiary_split = 1;
  }
}
static void count_points(void) {
  if (data->points_counted) return;
  u32 spent = 0;
  for (u32 p = 1; p < PERKS; p++)
    if (owned(p)) spent += perks[p].cost;
  u32 *total = guild_points();
  const u32 sum = *total + spent;
  *total = sum < *total || sum > ST_POINTS_MAX ? ST_POINTS_MAX : sum;
  data->points_spent = spent;
  data->points_counted = 1;
}
static u32 owned_count(void) {
  u32 n = 0;
  for (u32 p = 1; p < PERKS; p++) n += owned(p);
  return n;
}
/* A hunt's extra keeps the count in 9 bits (rf.h); the root isn't counted. 0 before a save loads. */
_Static_assert(PERKS <= 512, "rf_perks_owned doesn't fit in 9 bits");
u32 rf_perks_owned(void) { return save ? owned_count() : 0; }
static int open_to_buy(u32 p) { return !owned(p) && owned((u32)perks[p].from); }
/* At the tree's edge: owned, and no owned perk links from it. */
static int surveys_kept(u32 p);
static int pouch_kept(u32 p); /* blob/perks-pouch.c */
static int at_edge(u32 p) {
  if (p == ROOT || !owned(p) || surveys_kept(p) || pouch_kept(p)) return 0;
  for (u32 q = 1; q < PERKS; q++) {
    if (perks[q].from == (s16)p && owned(q)) return 0;
  }
  return 1;
}

/*
 * Gates' progress: perks-gates.c counts it on a normal disc, and the design
 * board's disc makes it up (perks-chart.h).
 */
static u16 *box_slot(u32 item) {
  for (u32 k = 0; k < sizeof board_box / sizeof board_box[0]; k++) {
    if (board_box[k][0] == item) return &board_box[k][1];
  }
  return 0;
}
static int poogie_progress(const gate_t *g, u32 *out); /* blob/perks-poogie.c */
static int felyne_progress(const gate_t *g, u32 *out); /* blob/perks-felyne.c */
static int apothecary_progress(const gate_t *g, u32 *out); /* blob/perks-apothecary.c */
static u32 progress(const gate_t *g) {
  u32 pact;
  if (!board_disc() && pact_progress(g, &pact)) return pact;
  if (g->kind == G_MILESTONE && g->what == CT_SURVEYS) { /* the area surveys owned */
    u32 n = 0;
    for (u32 k = 0; k < AREA_SURVEYS; k++) n += owned(area_surveys[k]);
    return n;
  }
  if (g->kind == G_DEPOSIT) {
    if (board_disc()) return box_slot(g->what) ? *box_slot(g->what) : 0;
    return deposit_count(g->what);
  }
  if (!board_disc()) {
    u32 n;
    if (poogie_progress(g, &n)) return n;
    if (felyne_progress(g, &n)) return n;
    if (apothecary_progress(g, &n)) return n;
    return gates_progress(g, &n) ? n : 0;
  }
  if (g->kind == G_HR) return BOARD_HR;
  if (g->kind == G_VILLAGE) return BOARD_VILLAGE;
  return board_counters[g->what];
}
/* An area survey, while an owned perk's gate counts the surveys owned (Master Surveyor). */
static int surveys_kept(u32 p) {
  u32 survey = 0;
  for (u32 k = 0; k < AREA_SURVEYS; k++) survey |= area_surveys[k] == p;
  if (!survey) return 0;
  for (u32 q = 1; q < PERKS; q++) {
    for (u32 k = 0; k < 2; k++) {
      const gate_t *g = &perks[q].gate[k];
      if (owned(q) && g->kind == G_MILESTONE && g->what == CT_SURVEYS) return 1;
    }
  }
  return 0;
}
static int gate_met(const gate_t *g) { return g->kind == G_NONE || progress(g) >= g->n; }
static int gates_met(u32 p) { return gate_met(&perks[p].gate[0]) && gate_met(&perks[p].gate[1]); }
static const gate_t *first_unmet(u32 p) {
  for (u32 k = 0; k < 2; k++) {
    if (!gate_met(&perks[p].gate[k])) return &perks[p].gate[k];
  }
  return 0;
}
static const gate_t *deposit_of(u32 p) {
  for (u32 k = 0; k < 2; k++) {
    if (perks[p].gate[k].kind == G_DEPOSIT) return &perks[p].gate[k];
  }
  return 0;
}
static u32 gate_count(u32 p) { return (perks[p].gate[0].kind != G_NONE) + (perks[p].gate[1].kind != G_NONE); }
/* A secret perk, its gates not met: ??? on the tree. */
static int hidden(u32 p) { return perks[p].secret && !owned(p) && !gates_met(p); }

static void sound(u32 id) {
  if (*rf_sound_object) rf_call9(rf_sound, (u32)*rf_sound_object, 0, id, 0, 0, 0, 0, 0, 0);
}

/* Appends `n` to `buf` (holding *len of cap bytes), its thousands separated: 6,420. */
static void append_number(char *buf, u32 *len, u32 cap, u32 n) {
  char digits[16];
  int k = 0, d = 0;
  do {
    if (d && d % 3 == 0) digits[k++] = ',';
    digits[k++] = (char)('0' + n % 10);
    d++;
  } while ((n /= 10) && k < 15);
  while (k && *len < cap - 1) buf[(*len)++] = digits[--k];
  buf[*len] = 0;
}

/* Colours (packages/randomfu/src/hints/style.ts) and button icons. */
#define C_WHITE "~C00"
#define C_TITLE "~C05"
/* The disc's icons: ~B00 and ~B01 draw the traded buttons while Swap × and ○ is on. */
static int cross_confirms(void) { return (u32)rf_reward_confirm == RF_BUTTON_CROSS; }
static const char *confirm_icon(void) { return cross_confirms() ? "~B01" : "~B00"; }
#define I_TRIANGLE "~B02"
#define I_L "~B04"
#define I_R "~B05"
#define I_SELECT "~B07"

/* Her greeting, in her dialogue box (22 columns a line). */
static char text[192];
static void greeting(void) {
  u32 at = 0;
  const char *parts[] = {C_TITLE "Guild Perks\n" C_WHITE "Meow! Spend your Guild\nPoints on perks that\nlast, hunter.\n\n",
                         confirm_icon(), " See the perks"};
  for (u32 k = 0; k < sizeof parts / sizeof parts[0]; k++) {
    for (const char *s = parts[k]; *s && at < sizeof text - 1; s++) text[at++] = *s;
  }
  text[at] = 0;
}

/* The window's text. */
#define GLYPH 14
#define COLUMN 7 /* pixels a column at GLYPH */
#define ROW 16

/* A line printed in the window. */
static char line[128];
static u32 used;
static const char percent_s[] = "%s";
/* Whether a coloured run is open: a colour code closes it with ~C00 before the next opens. */
static u8 coloured;
static void line_put(const char *s) {
  while (*s && used < sizeof line - 5) {
    if (s[0] == '~' && s[1] == 'C' && s[2] && s[3]) {
      const int white = s[2] == '0' && s[3] == '0';
      if (coloured && !white) {
        for (const char *e = C_WHITE; *e;) line[used++] = *e++;
      }
      coloured = !white;
      for (u32 k = 0; k < 4; k++) line[used++] = *s++;
      continue;
    }
    line[used++] = *s++;
  }
  line[used] = 0;
}
static void line_number(u32 n) { append_number(line, &used, sizeof line, n); }
/* Its width in columns: the codes take none, a button icon and a symbol (UTF-8) two. */
static u32 line_columns(void) {
  u32 n = 0;
  for (u32 k = 0; k < used; k++) {
    const u8 c = (u8)line[k];
    if (c == '~' && k + 3 < used) {
      n += line[k + 1] == 'B' ? 2 : 0;
      k += 3;
    } else if (c >= 0x80) {
      n += (c & 0xc0) == 0xc0 ? 2 : 0;
    } else {
      n++;
    }
  }
  return n;
}
static void line_print(s32 x, s32 y) {
  if (coloured) line_put(C_WHITE); /* the run's end */
  coloured = 0;
  rf_call8(rf_print, (u32)*rf_printer, (u32)x, (u32)y, (u32)percent_s, (u32)line, 0, 0, 0);
  used = 0;
  line[0] = 0;
}
/* Prints `line` with a 1px black drop shadow, turning ~B button icons into two spaces on the
 * shadow pass so native button sprites are never drawn twice. */
static char shadow[128];
static void line_print_shadow(s32 x, s32 y) {
  u32 n = 0;
  int has_text = 0;
  shadow[n++] = '~', shadow[n++] = 'C', shadow[n++] = '0', shadow[n++] = '1';
  for (u32 k = 0; k < used && n < sizeof shadow - 6; k++) {
    if (line[k] == '~' && k + 3 < used) {
      if (line[k + 1] == 'B') {
        shadow[n++] = ' ';
        shadow[n++] = ' ';
      }
      k += 3;
      continue;
    }
    if (line[k] != ' ') has_text = 1;
    shadow[n++] = line[k];
  }
  shadow[n++] = '~', shadow[n++] = 'C', shadow[n++] = '0', shadow[n++] = '0';
  shadow[n] = 0;
  if (has_text) {
    rf_call8(rf_print, (u32)*rf_printer, (u32)(x + 1), (u32)(y + 1), (u32)percent_s, (u32)shadow, 0, 0, 0);
  }
  line_print(x, y);
}
static void line_print_shadow_right(s32 right, s32 y) {
  line_print_shadow(right - (s32)(line_columns() * COLUMN), y);
}

/* Native 0x8001 HUD texture sprites (system/resides.tmh), resident in town and quests. */
typedef struct {
  s16 u, v, w, h;
  u16 texture, set;
} rf_sprite;
#define HUD_TEX 0x8001
static const rf_sprite spr_star __attribute__((aligned(4))) = {122, 1, 13, 14, HUD_TEX, 0};
/* Exact border slices of MHFU's style-0 crenellated window frame (sprites 64..71 on 0x8001),
 * drawn on top of the sea chart without darkening its interior. */
static const rf_sprite spr_win_tl __attribute__((aligned(4))) = {0, 208, 6, 6, HUD_TEX, 0};
static const rf_sprite spr_win_tr __attribute__((aligned(4))) = {42, 208, 6, 6, HUD_TEX, 0};
static const rf_sprite spr_win_bl __attribute__((aligned(4))) = {0, 226, 6, 6, HUD_TEX, 0};
static const rf_sprite spr_win_br __attribute__((aligned(4))) = {42, 226, 6, 6, HUD_TEX, 0};
static const rf_sprite spr_win_t __attribute__((aligned(4))) = {16, 208, 16, 5, HUD_TEX, 0};
static const rf_sprite spr_win_b __attribute__((aligned(4))) = {16, 227, 16, 5, HUD_TEX, 0};
static const rf_sprite spr_win_l __attribute__((aligned(4))) = {0, 216, 4, 8, HUD_TEX, 0};
static const rf_sprite spr_win_r __attribute__((aligned(4))) = {44, 216, 4, 8, HUD_TEX, 0};
static int has_sprites(void) { return rf_hud_sprite && rf_hud_sprites; }
static u32 sprite_index(const void *record) {
  return (((u32)record - (u32)rf_hud_sprites) >> 2) * 0xaaaaaaabu;
}
static void hud_sprite(u8 *hud, s32 x, s32 y, s32 w, s32 h, const void *record) {
  if (w > 0 && h > 0)
    rf_call8(rf_hud_sprite, (u32)hud, (u32)x, (u32)y, (u32)w, (u32)h, sprite_index(record), 0, 0);
}

/*
 * Fills this frame. The HUD's draw list takes about 3,600 a frame (the design board's fill page,
 * EU in PPSSPP: 3,588 drew, 3,838 crashed the game), text and the game's own HUD sharing it, so
 * past FILL_BUDGET the tree draws no more (the fill page excepted). An item icon (a textured
 * sprite, not measured) counts as ICON_FILLS; zoomed out to half size up to about 80 are in view.
 */
#define FILL_BUDGET 2500
#define ICON_FILLS 4
static u32 drawn;
/* Takes `n` from the budget: whether there was room. */
static int spend(u32 n) {
  drawn += n;
  return drawn <= FILL_BUDGET || view == BOARD;
}
static void fill(u8 *hud, s32 x, s32 y, u32 w, u32 h, u32 r, u32 g, u32 b, u32 alpha) {
  if (!spend(1)) return;
  rf_call9(rf_fill, (u32)hud, (u32)x, (u32)y, w, h, r, g, b, alpha);
}

static void window(u8 *hud, u32 x, u32 y, u32 w, u32 h) {
  rf_rect r;
  r.x = (u16)x, r.y = (u16)y, r.w = (u16)w, r.h = (u16)h;
  r.glyph_w = r.glyph_h = GLYPH;
  r.colour = 0, r.style = 0;
  r.text_x = r.text_y = 0;
  r.line_height = ROW;
  rf_draw_window(hud, &r, 0, 0xff);
}

/* The printer as the window found it, and the layers. */
static u8 saved[6];
static void top(u8 *hud, u8 *printer) {
  saved[0] = printer[PRINTER_GLYPH_W], saved[1] = printer[PRINTER_GLYPH_H];
  saved[2] = printer[PRINTER_COLOUR], saved[3] = printer[PRINTER_LINE_H];
  saved[4] = hud[HUD_LAYER], saved[5] = printer[PRINTER_LAYER];
  printer[PRINTER_GLYPH_W] = GLYPH, printer[PRINTER_GLYPH_H] = GLYPH;
  printer[PRINTER_COLOUR] = 0, printer[PRINTER_LINE_H] = ROW;
  hud[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
}
static void restore(u8 *hud, u8 *printer) {
  printer[PRINTER_GLYPH_W] = saved[0], printer[PRINTER_GLYPH_H] = saved[1];
  printer[PRINTER_COLOUR] = saved[2], printer[PRINTER_LINE_H] = saved[3];
  hud[HUD_LAYER] = saved[4], printer[PRINTER_LAYER] = saved[5];
}

/*
 * The tree, drawn as an azure sea chart inside MHFU's crenellated card border
 * (0x8001 window-border sprites drawn on top of the map), with translucent
 * latitude/longitude lines, turquoise coastal shoals, vibrant biome islands,
 * a fog bank rolling in from its edges over unrevealed regions, a compass in its
 * corner. The perks are seals (the game's item icons, 16 pixels) joined within
 * each island by dark dotted routes: crimson wax once owned, deep espresso ink
 * when open to buy, muted slate-brown otherwise. The header bar, chosen perk
 * panel, Island List and Deposit Slip use MHFU's notched windows with
 * drop-shadowed typography.
 */
#define BX 6
#define BY 4
#define BW 468
#define BH 264
#define PAD 14
#define RIGHT (BX + BW - PAD)
#define RULE 24 /* pixels between the chart's ruled lines */
#define ICON 16
#define DOT 7   /* a route's dots, apart */
/* The view: between the header and the panel, where the cursor is kept. */
#define HEADER_H 24
#define CHART_Y (BY + HEADER_H + 1)
#define CHART_H (BH - HEADER_H - 1)
#define AX (BX + 7)
#define AY (BY + 56)
#define AW (BW - 14)
#define AH 156
#define PANEL_Y (BY + 190)
/* The chart extends underneath the crenellated card border (drawn on top after the map). */
#define CX0 (BX + 3)
#define CY0 (CHART_Y + 3)
#define CX1 (BX + BW - 3)
#define CY1 (CHART_Y + CHART_H - 3)
/* Palette for notched MHFU windows (packages/randomfu/src/hints/style.ts). */
#define C_GOLD "~C05"
#define C_MUTED "~C10"
#define C_SOFT_RED "~C02"
/* Azure Sea Chart palette: deep nautical ocean, turquoise shoals, brass bezel. */
#define SEA 0x1b, 0x36, 0x48
#define SEA_VIGNETTE 0x0c, 0x18, 0x22
#define RULED 0x82, 0xc3, 0xdc
#define LEATHER 0x1c, 0x15, 0x0e
#define TRIM 0xa8, 0x84, 0x46
#define WAX 0xa8, 0x28, 0x1c
#define WAX_RIM 0x6a, 0x18, 0x10
#define WAX_SHINE 0xd8, 0x58, 0x48
#define INK 0x4e, 0x32, 0x16
#define ROUTE 0xc8, 0xa0, 0x48
#define FAINT 0x5a, 0x82, 0x98
#define CURSOR 0xf8, 0xd4, 0x4c
#define CURSOR_SH 0x14, 0x10, 0x08
#define SEL_BG 0x10, 0x9c, 0x42 /* the bar of the game's own lists */

/* Vibrant biome palettes for the Azure Sea Chart (coast, land, inland), indexed by blob.style. */
static const u8 sea_land_styles[STYLES][3][3] = {
    {{0x9e, 0x7c, 0x44}, {0xe2, 0xcb, 0x8c}, {0xd2, 0xb6, 0x72}}, /* Guild Hall */
    {{0x3d, 0x6e, 0x34}, {0x6e, 0xa8, 0x4e}, {0x55, 0x8c, 0x3c}}, /* meadow */
    {{0x20, 0x52, 0x3c}, {0x38, 0x84, 0x5c}, {0x2a, 0x6a, 0x48}}, /* jungle */
    {{0x3e, 0x48, 0x3c}, {0x64, 0x72, 0x5a}, {0x50, 0x5d, 0x48}}, /* swamp */
    {{0xa8, 0x70, 0x30}, {0xe6, 0xb4, 0x5c}, {0xd4, 0x9a, 0x42}}, /* desert */
    {{0x64, 0x8c, 0xa8}, {0xe4, 0xf2, 0xfc}, {0xc4, 0xde, 0xf0}}, /* snow */
    {{0x3a, 0x28, 0x26}, {0x5c, 0x46, 0x44}, {0x46, 0x34, 0x34}}, /* volcanic */
    {{0x6a, 0x24, 0x20}, {0xa8, 0x44, 0x3a}, {0x8a, 0x32, 0x2a}}, /* Hunter's Pact */
};

/* Richer sprite colours for land marks, volcanic magma, ship sails and cerulean ocean waves. */
static const u8 sea_mark_colours[20][3] = {
    {0x4e, 0x34, 0x1c}, /* # outline */
    {0xe6, 0xd2, 0x98}, /* h hill light */
    {0xb4, 0x94, 0x5a}, /* d hill dark */
    {0x4c, 0xb8, 0x52}, /* g foliage light */
    {0x28, 0x6e, 0x34}, /* G foliage dark */
    {0x6a, 0x42, 0x20}, /* t trunk */
    {0xb8, 0xb2, 0xa8}, /* r rock light */
    {0x6e, 0x68, 0x60}, /* R rock dark */
    {0xe4, 0xd4, 0xac}, /* w hut wall */
    {0xe8, 0x5a, 0x24}, /* o roof / lava light */
    {0xa4, 0x2c, 0x18}, /* O roof / lava dark */
    {0xf0, 0xc8, 0x40}, /* y gold */
    {0xc0, 0x88, 0x44}, /* c crate */
    {0xd0, 0x30, 0x20}, /* X crimson */
    {0xf4, 0xf0, 0xe4}, /* W sails / foam */
    {0xa8, 0xb8, 0xc4}, /* s smoke / ash */
    {0x68, 0x40, 0x20}, /* b ship hull */
    {0xff, 0xff, 0xff}, /* S shine */
    {0x64, 0xb4, 0xcc}, /* m ocean wave light */
    {0x38, 0x84, 0x9e}, /* n ocean wave dark */
};

/*
 * The view: the chart point at the tree area's middle, in 1/256 pixels from the Guild Hall (SUB
 * bits), and the zoom, in screen pixels a chart pixel (256ths). L and R step it through ZOOMS,
 * and it eases there. Zoomed out, the chart is drawn in less detail to keep within the fills a
 * frame takes (FILL_BUDGET): at full size the land's four rings, its marks and the seals'
 * designs; from half size the coast and land only, and the seals as rings round their icons;
 * from a quarter, the land as plain shapes and the seals as dots.
 */
#define SUB 8
static s32 at_x, at_y;
static const u16 zooms[] = {256, 128, 64, 32};
#define ZOOMS (sizeof zooms / sizeof zooms[0])
static u8 zoom_step;
static s32 chart_zoom = 256;
enum { FULL, MID, LOW };
static int chart_detail(void) { return chart_zoom >= 240 ? FULL : chart_zoom >= 96 ? MID : LOW; }
static s32 scaled(s32 v) { return (v * chart_zoom) >> 8; }
/* The pennant: 0 furled to UNFURL flying, a step a frame towards what owning a perk says. */
#define UNFURL 16
static u8 unfurl;

#define MID_X (AX + AW / 2)
#define MID_Y (AY + AH / 2)
/* On screen: a chart point in 1/256 pixels, and one in pixels. */
static s32 screen_x_sub(s32 x) { return MID_X + (((x - at_x) * chart_zoom) >> (2 * SUB)); }
static s32 screen_y_sub(s32 y) { return MID_Y + (((y - at_y) * chart_zoom) >> (2 * SUB)); }
static s32 screen_x(s32 x) { return screen_x_sub(x << SUB); }
static s32 screen_y(s32 y) { return screen_y_sub(y << SUB); }
static s32 px(u32 p) { return screen_x(perks[p].x); }
static s32 py(u32 p) { return screen_y(perks[p].y); }
/*
 * The seals' designs (perks-chart.h): the keystones' scalloped wax, then the small and notable
 * perks' cushions, sized so the icon sits on the face with a pixel to spare.
 */
static u32 design_of(u32 p) { return perks[p].kind == KEYSTONE ? 0 : perks[p].kind == SMALL ? 1 : 2; }
/* A seal's size: the pennant 36 tall, the others their design's. */
static s32 seal_size(u32 p) { return p == ROOT ? 36 : designs[design_of(p)].size; }
/* Its size as drawn at this zoom: a ring round its icon from half size, a dot from a quarter. */
static s32 seal_drawn(u32 p) {
  const int d = chart_detail();
  if (p == ROOT || d == FULL) return seal_size(p);
  if (d == MID) return perks[p].kind == KEYSTONE ? 24 : 20;
  return (chart_zoom >= 48 ? 6 : 4) + (perks[p].kind == KEYSTONE ? 2 : 0);
}

/* A fill clipped to the sheet. */
static u8 unclipped; /* drawing the panel, a note or a slip: the whole sheet */
static void clipped_a(u8 *hud, s32 x, s32 y, s32 w, s32 h, u32 r, u32 g, u32 b, u32 a) {
  if (unclipped) {
    if (w > 0 && h > 0) fill(hud, x, y, (u32)w, (u32)h, r, g, b, a);
    return;
  }
  if (x < CX0) w -= CX0 - x, x = CX0;
  if (y < CY0) h -= CY0 - y, y = CY0;
  if (x + w > CX1) w = CX1 - x;
  if (y + h > CY1) h = CY1 - y;
  if (w > 0 && h > 0) fill(hud, x, y, (u32)w, (u32)h, r, g, b, a);
}
static void clipped(u8 *hud, s32 x, s32 y, s32 w, s32 h, u32 r, u32 g, u32 b) {
  clipped_a(hud, x, y, w, h, r, g, b, 0xff);
}
/* Does the box (centre, half sizes) reach the sheet? */
static int near(s32 x, s32 y, s32 hw, s32 hh) {
  return x + hw > CX0 && x - hw < CX1 && y + hh > CY0 && y - hh < CY1;
}

/* A diamond, `r` rows each way, of 2-pixel rows (unclipped: the sheet's compass). */
static void diamond_a(u8 *hud, s32 x, s32 y, s32 r, u32 cr, u32 cg, u32 cb, u32 a) {
  for (s32 k = -r; k <= r; k += 2) {
    const s32 w = (r - (k < 0 ? -k : k)) * 2 + 2;
    fill(hud, x - w / 2, y + k - 1, (u32)w, 2, cr, cg, cb, a);
  }
}
static void diamond(u8 *hud, s32 x, s32 y, s32 r, u32 cr, u32 cg, u32 cb) {
  diamond_a(hud, x, y, r, cr, cg, cb, 0xff);
}

/* A blob `w` by `h` with stepped corners, `e` pixels wider all round: a seal or a piece of land. */
static void blob_a(u8 *hud, s32 x, s32 y, s32 w, s32 h, s32 e, u32 r, u32 g, u32 b, u32 a) {
  const s32 c = (w < h ? w : h) / 4;
  x -= w / 2 + e, y -= h / 2 + e, w += 2 * e, h += 2 * e;
  clipped_a(hud, x + c, y, w - 2 * c, h, r, g, b, a);
  clipped_a(hud, x, y + c, w, h - 2 * c, r, g, b, a);
  clipped_a(hud, x + c / 2, y + c / 2, w - c, h - c, r, g, b, a);
}
static void blob(u8 *hud, s32 x, s32 y, s32 w, s32 h, s32 e, u32 r, u32 g, u32 b) {
  blob_a(hud, x, y, w, h, e, r, g, b, 0xff);
}
static void octagon(u8 *hud, s32 x, s32 y, s32 s, u32 r, u32 g, u32 b) { blob(hud, x, y, s, s, 0, r, g, b); }

/* The islands: blobs of land with turquoise coastal shoals, a crisp coastline, vibrant biome land
 * and an inland tone; zoomed out, a single shoal ring + coast + land to stay within FILL_BUDGET. */
#define BLOBS (sizeof blobs / sizeof blobs[0])
#define INLAND 7 /* how far in from the coast the inland tone starts */
static u8 blob_region[BLOBS]; /* each piece of land's region (fog_assign) */
static void land(u8 *hud) {
  static const s8 rings[5] = {8, 4, 1, 0, -INLAND};
  static const u8 shoal_outer[3] = {0x38, 0x86, 0x98};
  static const u8 shoal_inner[3] = {0x5c, 0xb6, 0xbc};
  const int d = chart_detail();
  for (u32 r = 0; r < 5; r++) {
    if (d != FULL && (r == 1 || r == 4)) continue;
    const s32 e = d == FULL ? rings[r] : r == 0 ? 3 : rings[r];
    const u32 a = r == 0 ? 0x88 : r == 1 ? 0xb8 : 0xff;
    for (u32 k = 0; k < BLOBS; k++) {
      const u8 *c = r == 0 ? shoal_outer : r == 1 ? shoal_inner : sea_land_styles[blobs[k].style][r - 2];
      if (k >= PACT_BLOBS_FIRST && !pact_on()) break;
      if (fogged(blob_region[k])) continue;
      const s32 x = screen_x(blobs[k].x), y = screen_y(blobs[k].y);
      const s32 w = scaled(blobs[k].w), h = scaled(blobs[k].h);
      if (!near(x, y, w / 2 + 10, h / 2 + 10)) continue;
      if (r == 4 && (w < 3 * INLAND || h < 3 * INLAND)) continue;
      if (d == LOW) {
        clipped_a(hud, x - w / 2 - e, y - h / 2 - e, w + 2 * e, h + 2 * e, c[0], c[1], c[2], a);
      } else {
        blob_a(hud, x, y, w, h, e, c[0], c[1], c[2], a);
      }
    }
  }
}
/* The marks: hills, trees, huts, volcanoes, ships and waves, each a sprite of fills. */
#define MARKS (sizeof marks / sizeof marks[0])
static void sprite(u8 *hud, s32 x, s32 y, u32 k) {
  const sprite_t *sp = &sprites[k];
  for (u32 i = 0; i < sp->count; i++) {
    const piece_t *q = &pieces[sp->first + i];
    const u8 *c = sea_mark_colours[q->c];
    clipped(hud, x + q->x, y + q->y, q->w, q->h, c[0], c[1], c[2]);
  }
}
/* A sprite all in one ink (the font's glyphs). */
static void sprite_ink(u8 *hud, s32 x, s32 y, u32 k, u32 r, u32 g, u32 b) {
  const sprite_t *sp = &sprites[k];
  for (u32 i = 0; i < sp->count; i++) {
    const piece_t *q = &pieces[sp->first + i];
    clipped(hud, x + q->x, y + q->y, q->w, q->h, r, g, b);
  }
}
/* Pixel text (font_chars: digits, H, R, x, / and ?), 4 pixels a glyph, its top left at (x, y). */
#define GLYPH_W 4
static void glyphs(u8 *hud, s32 x, s32 y, const char *t, u32 r, u32 g, u32 b) {
  for (; *t; t++, x += GLYPH_W) {
    for (u32 k = 0; font_chars[k]; k++) {
      if (font_chars[k] == *t) sprite_ink(hud, x + 1, y + 2, M_FONT + k, r, g, b);
    }
  }
}
static u32 glyphs_w(const char *t) {
  u32 n = 0;
  while (*t++) n += GLYPH_W;
  return n - 1;
}
/* `n` as decimal digits into buf (8 bytes). */
static char *digits(char *buf, u32 n) {
  char *e = buf + 7;
  *e = 0;
  do *--e = (char)('0' + n % 10);
  while ((n /= 10) && e > buf);
  return e;
}

/* The marks, at full size only. */
static u8 mark_region[MARKS];
static void land_marks(u8 *hud) {
  if (chart_detail() != FULL) return;
  for (u32 k = 0; k < MARKS; k++) {
    if (k >= PACT_MARKS_FIRST && !pact_on()) break;
    if (fogged(mark_region[k])) continue;
    const s32 x = screen_x(marks[k].x), y = screen_y(marks[k].y), r = sprites[marks[k].sprite].r;
    if (near(x, y, r, r)) sprite(hud, x, y, marks[k].sprite);
  }
}

/*
 * Fog of war's drawing. Each piece of land and mark belongs to a region: land to the region of
 * its nearest perk, a mark to its nearest perk's if one's within MARK_REACH, else it's at sea.
 * Worked out once, as the chart first opens, together with each region's box (the camera's reach).
 */
#define MARK_REACH 120
static s16 fog_box[REGIONS][4]; /* x0, y0, x1, y1 on the chart */
static u8 fog_ready;
static void fog_grow(u32 r, s32 x0, s32 y0, s32 x1, s32 y1) {
  s16 *b = fog_box[r];
  if (x0 < b[0]) b[0] = (s16)x0;
  if (y0 < b[1]) b[1] = (s16)y0;
  if (x1 > b[2]) b[2] = (s16)x1;
  if (y1 > b[3]) b[3] = (s16)y1;
}
static u32 nearest_perk(s32 x, s32 y, u32 *dist) {
  u32 best = 0, best_d = 0xffffffff;
  for (u32 q = 0; q < PERKS; q++) {
    if (uncharted_perk(q) >= 0) continue; /* alone at sea: no land or marks are its */
    const s32 dx = perks[q].x - x, dy = perks[q].y - y;
    const u32 d = (u32)(dx * dx + dy * dy);
    if (d < best_d) best = q, best_d = d;
  }
  *dist = best_d;
  return best;
}
static void fog_assign(void) {
  if (fog_ready) return;
  fog_ready = 1;
  for (u32 r = 0; r < REGIONS; r++) fog_box[r][0] = fog_box[r][1] = 32767, fog_box[r][2] = fog_box[r][3] = -32768;
  for (u32 q = 0; q < PERKS; q++) {
    if (uncharted_perk(q) >= 0) continue; /* alone at sea: no region's fog covers it */
    fog_grow(perk_region[q], perks[q].x - 16, perks[q].y - 16, perks[q].x + 16, perks[q].y + 16);
  }
  for (u32 k = 0; k < BLOBS; k++) {
    u32 d;
    const u32 r = perk_region[nearest_perk(blobs[k].x, blobs[k].y, &d)];
    blob_region[k] = (u8)r;
    fog_grow(r, blobs[k].x - blobs[k].w / 2, blobs[k].y - blobs[k].h / 2, blobs[k].x + blobs[k].w / 2,
             blobs[k].y + blobs[k].h / 2);
  }
  for (u32 k = 0; k < MARKS; k++) {
    u32 d;
    const u32 q = nearest_perk(marks[k].x, marks[k].y, &d);
    mark_region[k] = d <= MARK_REACH * MARK_REACH ? perk_region[q] : NO_REGION;
  }
}

static u32 isqrt(u32 n) {
  u32 r = 0;
  for (u32 bit = 1u << 30; bit; bit >>= 2) {
    if (n >= r + bit) n -= r + bit, r = (r >> 1) + bit;
    else r >>= 1;
  }
  return r;
}

static u32 mix(u32 a) {
  a ^= a >> 15, a *= 0x2c1b3c6du, a ^= a >> 12, a *= 0x297a2d39u, a ^= a >> 15;
  return a;
}
/*
 * The fog itself: a bank over the whole chart, rolling in from its edges to the islands. As the
 * chart opens, a coarse grid over all its land (world_fill) takes, at each node, how far its
 * nearest piece of land is and that land's region. The view is a grid of cells FOG_G chart pixels
 * across (doubled zoomed out, till a cell is FOG_MIN on screen), each reading the coarse grid at
 * its middle: within FOG_CLEAR of revealed land the sea is clear (5/8 of a cell when that's more),
 * then the fog thickens over FOG_RAMP to a full bank, and land under fog (and the open sea out of
 * reach of land) is all bank. A region's fog lifting thins its cells to the coast's. The view's
 * cells are worked out again only when it moves a cell, changes the cells' size or a fog lifts;
 * each is blurred with the eight round it. Its look was settled in the editor's fog lab
 * (scripts/editor/fog-lab.html, "Cloud puffs").
 */
#define FOG_G 32
#define FOG_MIN 22
#define FOG_CLEAR 48
#define FOG_RAMP 50
#define FOG_COLS 26
#define FOG_ROWS 16
#define WORLD_NODES 3456 /* the coarse grid: 64 chart pixels a node, more if the land's wider */
#define WORLD_REACH 288  /* chart pixels: past every fog's ramp (FOG_CLEAR or 5/8 of 256, + FOG_RAMP) */
static u8 world_d[WORLD_NODES]; /* half the distance to the nearest land, 255 out of reach */
static u8 world_r[WORLD_NODES]; /* that land's region */
static s32 world_x0, world_y0, world_s, world_cols, world_rows;
static s8 world_pact = -1;
static s32 floor_div(s32 a, s32 b) { return a >= 0 ? a / b : -((-a + b - 1) / b); }
static s32 iabs(s32 v) { return v < 0 ? -v : v; }
static void world_fill(void) {
  const u32 last = pact_on() ? BLOBS : PACT_BLOBS_FIRST;
  s32 x0 = 32767, y0 = 32767, x1 = -32768, y1 = -32768;
  for (u32 k = 0; k < last; k++) {
    const s32 hw = blobs[k].w / 2, hh = blobs[k].h / 2;
    if (blobs[k].x - hw < x0) x0 = blobs[k].x - hw;
    if (blobs[k].y - hh < y0) y0 = blobs[k].y - hh;
    if (blobs[k].x + hw > x1) x1 = blobs[k].x + hw;
    if (blobs[k].y + hh > y1) y1 = blobs[k].y + hh;
  }
  x0 -= WORLD_REACH, y0 -= WORLD_REACH, x1 += WORLD_REACH, y1 += WORLD_REACH;
  s32 s = 64;
  while (((x1 - x0) / s + 2) * ((y1 - y0) / s + 2) > WORLD_NODES) s <<= 1;
  world_x0 = x0, world_y0 = y0, world_s = s;
  world_cols = (x1 - x0) / s + 2, world_rows = (y1 - y0) / s + 2;
  for (s32 n = 0; n < world_cols * world_rows; n++) world_d[n] = 255, world_r[n] = NO_REGION;
  for (u32 k = 0; k < last; k++) {
    const s32 bx = blobs[k].x, by = blobs[k].y, hw = blobs[k].w / 2, hh = blobs[k].h / 2;
    s32 i0 = (bx - hw - WORLD_REACH - x0) / s, i1 = (bx + hw + WORLD_REACH - x0) / s + 1;
    s32 j0 = (by - hh - WORLD_REACH - y0) / s, j1 = (by + hh + WORLD_REACH - y0) / s + 1;
    if (i0 < 0) i0 = 0;
    if (j0 < 0) j0 = 0;
    if (i1 > world_cols) i1 = world_cols;
    if (j1 > world_rows) j1 = world_rows;
    for (s32 j = j0; j < j1; j++) {
      s32 dy = iabs(by - (y0 + j * s)) - hh;
      if (dy < 0) dy = 0;
      for (s32 i = i0; i < i1; i++) {
        s32 dx = iabs(bx - (x0 + i * s)) - hw;
        if (dx < 0) dx = 0;
        const u32 dd = (u32)(dx * dx + dy * dy), n = (u32)(j * world_cols + i), was = 2 * world_d[n];
        if (dd >= was * was) continue;
        const u32 d = isqrt(dd) / 2;
        world_d[n] = (u8)(d > 254 ? 254 : d), world_r[n] = blob_region[k];
      }
    }
  }
}
/* The coarse grid at (x, y): the distance to the nearest land, between the four nodes round it,
 * and the region of the nearest of them. */
static u32 world_at(s32 x, s32 y, u32 *region) {
  const s32 s = world_s, fx = x - world_x0, fy = y - world_y0;
  const s32 i = fx / s, j = fy / s;
  *region = NO_REGION;
  if (fx < 0 || fy < 0 || i + 1 >= world_cols || j + 1 >= world_rows) return 510;
  const u32 n = (u32)(j * world_cols + i), tx = (u32)(fx - i * s), ty = (u32)(fy - j * s);
  const u32 a = world_d[n], b = world_d[n + 1], c = world_d[n + world_cols], d = world_d[n + world_cols + 1];
  u32 best = a, at = n;
  if (b < best) best = b, at = n + 1;
  if (c < best) best = c, at = n + world_cols;
  if (d < best) best = d, at = n + world_cols + 1;
  *region = world_r[at];
  const u32 top = a * ((u32)s - tx) + b * tx, bottom = c * ((u32)s - tx) + d * tx;
  return 2 * (top * ((u32)s - ty) + bottom * ty) / ((u32)(s * s));
}
static u8 field_a[FOG_ROWS][FOG_COLS]; /* each cell's fog, blurred with its neighbours' */
static u8 field_own[FOG_ROWS][FOG_COLS]; /* and as it is */
static s32 field_g, field_ix, field_iy, field_cols, field_rows;
static u32 field_fogs = 0xffffffff; /* the regions' fog the cells were worked out for */
static void field_fill(void) {
  static u8 far[FOG_ROWS][FOG_COLS], region[FOG_ROWS][FOG_COLS];
  /* Clear sea round the coast, at least 5/8 of a cell, so no fog reaches it zoomed out. */
  const s32 g = field_g, clear = g * 5 / 8 > FOG_CLEAR ? g * 5 / 8 : FOG_CLEAR;
  for (s32 j = 0; j < field_rows; j++) {
    for (s32 i = 0; i < field_cols; i++) {
      u32 r;
      const s32 d = (s32)world_at((field_ix + i) * g + g / 2, (field_iy + j) * g + g / 2, &r) - clear;
      far[j][i] = r == NO_REGION || d >= FOG_RAMP ? 255 : d <= 0 ? 0 : (u8)(d * 255 / FOG_RAMP);
      region[j][i] = (u8)r;
    }
  }
  for (s32 j = 0; j < field_rows; j++) {
    for (s32 i = 0; i < field_cols; i++) {
      u32 sum = 0, own = 0;
      for (s32 v = -1; v <= 1; v++) {
        for (s32 u = -1; u <= 1; u++) {
          s32 ci = i + u, cj = j + v;
          ci = ci < 0 ? 0 : ci >= field_cols ? field_cols - 1 : ci;
          cj = cj < 0 ? 0 : cj >= field_rows ? field_rows - 1 : cj;
          const u32 f = far[cj][ci], r = region[cj][ci];
          const u32 a = r == NO_REGION ? 255 : f + (255 - f) * fog[r] / 255;
          sum += a * (u ? 1 : 2) * (v ? 1 : 2); /* 4 the cell, 2 each side, 1 each corner */
          if (!u && !v) own = a;
        }
      }
      /* Blurred, but never onto a cell by revealed land, nor much past what the cell has. */
      sum /= 16;
      field_own[j][i] = (u8)own;
      field_a[j][i] = (u8)(!own ? 0 : sum > own + 0x50 ? own + 0x50 : sum);
    }
  }
}
/* A smooth wave about 0, `amp` either way, over 128 ticks: the clouds' drift. */
static s32 wave(u32 t, s32 amp) {
  t &= 127;
  const s32 x = t < 64 ? (s32)t - 32 : 96 - (s32)t; /* a triangle, -32 to 32 */
  return x * (64 - iabs(x)) / 32 * amp / 32;
}
/* The fog at a chart point, 0 to 255: between the cells' middles, both ways. */
static u32 fog_sample(s32 x, s32 y) {
  const s32 g = field_g;
  const s32 fx = x - field_ix * g - g / 2, fy = y - field_iy * g - g / 2;
  s32 i = floor_div(fx, g), j = floor_div(fy, g);
  i = i < 0 ? 0 : i > field_cols - 2 ? field_cols - 2 : i;
  j = j < 0 ? 0 : j > field_rows - 2 ? field_rows - 2 : j;
  s32 tx = fx - i * g, ty = fy - j * g;
  tx = tx < 0 ? 0 : tx > g ? g : tx;
  ty = ty < 0 ? 0 : ty > g ? g : ty;
  const u32 top = field_a[j][i] * (u32)(g - tx) + field_a[j][i + 1] * (u32)tx;
  const u32 bottom = field_a[j + 1][i] * (u32)(g - tx) + field_a[j + 1][i + 1] * (u32)tx;
  return (top * (u32)(g - ty) + bottom * (u32)ty) / (u32)(g * g);
}
/* A round cloud `rx` by `ry`: 2 * steps - 1 bands that don't overlap, so it's one even alpha. */
static const u8 disc_w[4][7] = {
    {255}, {190, 255, 190}, {153, 234, 255, 234, 153}, {131, 209, 244, 255, 244, 209, 131}};
static void disc(u8 *hud, s32 cx, s32 cy, s32 rx, s32 ry, u32 steps, u32 r, u32 g, u32 b, u32 a) {
  if (rx < 1 || ry < 1 || !a) return;
  const s32 n = 2 * (s32)steps - 1;
  for (s32 k = 0; k < n; k++) {
    const s32 y0 = cy - ry + 2 * ry * k / n, y1 = cy - ry + 2 * ry * (k + 1) / n;
    const s32 half = rx * disc_w[steps - 1][k] / 255;
    if (y1 > y0) clipped_a(hud, cx - half, y0, 2 * half, y1 - y0, r, g, b, a);
  }
}
/*
 * Drawn, the fog is a bank and clouds. The bank: where the fog is past FOG_BANK, strips FOG_STRIP
 * tall, each a fill from where the fog (between the cells' middles) crosses it to where it crosses
 * back. The clouds: one on each point of a lattice FOG_SPACING tenths of a cell apart, rows
 * staggered, each point moved anywhere in nine tenths of its place, so no lattice shows; each
 * cloud's size and thickness are the fog's under it, its size a little its own, and it drifts.
 * Lit on top past 40% fog. A cloud is fewer fills the smaller it is on screen (FOG_LOD pixels of
 * radius a step), and one wholly in the bank one step plainer, its neighbours hiding the steps.
 * The bank and the clouds stop short of FOG_RESERVE before the frame's budget, for what's drawn
 * after them; when what's left is short, every cloud is plainer, then only every few are drawn.
 */
#define FOG_BANK 200
#define FOG_BANK_A 120
#define FOG_STRIP 4
#define FOG_SPACING 7
#define FOG_LEAST 40
#define FOG_CLOUD_A 70
#define FOG_STEPS 4
#define FOG_LOD 10
#define FOG_DRIFT 5
#define FOG_RESERVE 300
static void fog_bank(u8 *hud, const s32 *xs) {
  for (s32 y = CY0; y < CY1; y += FOG_STRIP) {
    if (drawn + field_cols / 2 + 1 > FILL_BUDGET - FOG_RESERVE) return; /* a strip's most runs */
    const s32 wy = (at_y >> SUB) + (y + FOG_STRIP / 2 - MID_Y) * 256 / chart_zoom;
    s32 v[FOG_COLS];
    for (s32 i = 0; i < field_cols; i++) v[i] = (s32)fog_sample((field_ix + i) * field_g + field_g / 2, wy);
    int inside = v[0] >= FOG_BANK;
    s32 x0 = xs[0];
    for (s32 i = 1; i <= field_cols; i++) {
      const int in = i < field_cols && v[i] >= FOG_BANK;
      if (in && !inside) {
        inside = 1, x0 = xs[i - 1] + (xs[i] - xs[i - 1]) * (FOG_BANK - v[i - 1]) / (v[i] - v[i - 1]);
      } else if (!in && inside) {
        const s32 x1 = i == field_cols ? CX1 + 40
                                       : xs[i - 1] + (xs[i] - xs[i - 1]) * (v[i - 1] - FOG_BANK) / (v[i - 1] - v[i]);
        clipped_a(hud, x0, y, x1 - x0, FOG_STRIP, 0x9c, 0xc2, 0xd4, FOG_BANK_A);
        inside = 0;
      }
    }
  }
}
/* The clouds in reach of the view, worked out with its cells: where each is, the fog there, its
 * size, whether it's wholly in the bank, and its drift's phases. Only those that can reach the view
 * while it stays in these cells are kept: at most about 720, at a zoom of 176 (with the view at any
 * point of a cell), so FOG_PUFFS never cuts the view's last rows short. */
#define FOG_PUFFS 768
typedef struct {
  s16 x, y, size;
  u8 a, deep, drift_x, drift_y;
} puff_t;
static puff_t puffs[FOG_PUFFS];
static u32 puffs_n;
static void puffs_fill(void) {
  const s32 g = field_g, s = g * FOG_SPACING / 10;
  const s32 i0 = floor_div(field_ix * g, s) - 1, i1 = floor_div((field_ix + field_cols) * g, s) + 1;
  const s32 j0 = floor_div(field_iy * g, s) - 1, j1 = floor_div((field_iy + field_rows) * g, s) + 1;
  /* The view, while it stays in these cells, is within these. */
  const s32 vx0 = (field_ix + 1) * g, vx1 = (field_ix + field_cols - 1) * g;
  const s32 vy0 = (field_iy + 1) * g, vy1 = (field_iy + field_rows - 1) * g;
  puffs_n = 0;
  for (s32 j = j0; j <= j1; j++) {
    for (s32 i = i0; i <= i1 && puffs_n < FOG_PUFFS; i++) {
      const u32 k = mix((u32)(i * 131) ^ (u32)(j * 977) ^ 7919u);
      const s32 x = i * s + ((s32)(k & 255) - 128) * 9 * s / 2560 + (j & 1 ? s / 2 : 0);
      const s32 y = j * s + ((s32)((k >> 8) & 255) - 128) * 9 * s / 2560;
      /* A quarter of the lattice's spacing in thin fog to 2.55 in the bank, give or take 17%. */
      const s32 vary = 256 + ((s32)((k >> 16) & 255) - 128) * 35 / 100;
      const s32 most = s * (64 + 589) / 256 * vary / 256 / 2 + FOG_DRIFT + 1;
      if (x + most < vx0 || x - most >= vx1 || y + most < vy0 || y - most >= vy1) continue;
      const u32 a = fog_sample(x, y);
      if (a < FOG_LEAST) continue;
      const s32 size = s * (64 + (s32)a * 589 / 255) / 256 * vary / 256;
      const s32 reach = size / 2;
      puff_t *q = &puffs[puffs_n++];
      q->x = (s16)x, q->y = (s16)y, q->size = (s16)size, q->a = (u8)a;
      q->deep = a >= 250 && fog_sample(x - reach, y) >= 250 && fog_sample(x + reach, y) >= 250 &&
                fog_sample(x, y - reach) >= 250 && fog_sample(x, y + reach) >= 250;
      q->drift_x = (u8)(k >> 4), q->drift_y = (u8)((k >> 9) + 40);
    }
  }
}
static void fog_draw(u8 *hud) {
  if (world_pact != pact_on()) {
    world_pact = (s8)pact_on();
    world_fill();
    field_g = 0;
  }
  s32 g = FOG_G;
  while (scaled(g) < FOG_MIN) g <<= 1;
  const s32 left = (at_x >> SUB) + (CX0 - MID_X) * 256 / chart_zoom;
  const s32 right = (at_x >> SUB) + (CX1 - MID_X) * 256 / chart_zoom;
  const s32 top = (at_y >> SUB) + (CY0 - MID_Y) * 256 / chart_zoom;
  const s32 bottom = (at_y >> SUB) + (CY1 - MID_Y) * 256 / chart_zoom;
  const s32 ix = floor_div(left, g) - 1, iy = floor_div(top, g) - 1;
  s32 cols = floor_div(right, g) + 2 - ix, rows = floor_div(bottom, g) + 2 - iy;
  if (cols > FOG_COLS) cols = FOG_COLS;
  if (rows > FOG_ROWS) rows = FOG_ROWS;
  u32 fogs = 0;
  for (u32 r = 0; r < REGIONS; r++) fogs = fogs * 31 + fog[r];
  if (g != field_g || ix != field_ix || iy != field_iy || cols != field_cols || rows != field_rows ||
      fogs != field_fogs) {
    field_g = g, field_ix = ix, field_iy = iy, field_cols = cols, field_rows = rows, field_fogs = fogs;
    field_fill();
    puffs_fill();
  }
  s32 xs[FOG_COLS];
  for (s32 i = 0; i < cols; i++) xs[i] = screen_x((ix + i) * g + g / 2);
  fog_bank(hud, xs);
  const int lit = chart_detail() != LOW;
  const u32 dx = now / 3, dy = now / 4;
  /* Twice through the clouds: first what each in view would cost with its fills capped at 1 to
   * FOG_STEPS, then drawn with the most that fits what's left, or, if not even plain ones fit,
   * every few in view, so a short budget thins them all evenly rather than losing the last rows. */
  const s32 room = FILL_BUDGET - FOG_RESERVE - (s32)drawn;
  if (room <= 0) return;
  u32 cost[FOG_STEPS + 1], cap = FOG_STEPS, every = 1, seen = 0;
  for (u32 c = 0; c <= FOG_STEPS; c++) cost[c] = 0;
  for (int pass = 0; pass < 2; pass++) {
    for (u32 n = 0; n < puffs_n; n++) {
      const puff_t *q = &puffs[n];
      const s32 r = scaled(q->size) / 2;
      const s32 cx = screen_x(q->x) + scaled(wave(dx + q->drift_x, FOG_DRIFT));
      const s32 cy = screen_y(q->y) + scaled(wave(dy + q->drift_y, FOG_DRIFT * 3 / 5));
      if (cx + r < CX0 || cx - r > CX1 || cy + r < CY0 || cy - r > CY1) continue;
      u32 steps = q->deep ? FOG_STEPS - 1 : FOG_STEPS;
      const u32 lod = (u32)(r + FOG_LOD - 1) / FOG_LOD;
      if (lod < steps) steps = lod ? lod : 1;
      const u32 a = q->a, light = lit && a > 102;
      if (!pass) {
        for (u32 c = 1; c <= FOG_STEPS; c++) {
          const u32 m = steps < c ? steps : c;
          cost[c] += 2 * m - 1 + (light ? (m > 1 ? 2 * m - 3 : 1) : 0);
        }
        continue;
      }
      if (seen++ % every) continue;
      if (steps > cap) steps = cap;
      if (drawn + 2 * steps - 1 + (light ? (steps > 1 ? 2 * steps - 3 : 1) : 0) > FILL_BUDGET - FOG_RESERVE) return;
      disc(hud, cx, cy, r, r * 4 / 5, steps, 0x9c, 0xc2, 0xd4, FOG_CLOUD_A * a / 255);
      if (light)
        disc(hud, cx - r / 5, cy - r / 4, r * 3 / 5, r * 9 / 20, steps > 1 ? steps - 1 : 1, 0xd4, 0xea, 0xf4,
             FOG_CLOUD_A * 3 / 5 * a / 255);
    }
    if (!pass) {
      while (cap > 1 && cost[cap] > (u32)room) cap--;
      if (cost[1] > (u32)room) every = (cost[1] + (u32)room - 1) / (u32)room;
    }
  }
}


/* A dotted route from a seal at (x0, y0), `s0` across, to one at (x1, y1); with `stub`, only that
 * far out from each seal (a route to another region, leaving its island). */
static void dots(u8 *hud, s32 x0, s32 y0, s32 s0, s32 x1, s32 y1, s32 s1, s32 stub, u32 r, u32 g, u32 b) {
  const s32 dx = x1 - x0, dy = y1 - y0;
  const s32 lx = x0 < x1 ? x0 : x1, ly = y0 < y1 ? y0 : y1;
  if (!near(lx + (dx < 0 ? -dx : dx) / 2, ly + (dy < 0 ? -dy : dy) / 2, (dx < 0 ? -dx : dx) / 2 + 2,
            (dy < 0 ? -dy : dy) / 2 + 2))
    return;
  const s32 len = (s32)isqrt((u32)(dx * dx + dy * dy));
  const s32 a = s0 / 2 + 4, z = len - s1 / 2 - 2;
  for (s32 d = a; d < z; d += DOT) {
    if (stub && d > a + stub && d < z - stub) continue;
    clipped(hud, x0 + dx * d / len - 1, y0 + dy * d / len - 1, 2, 2, r, g, b);
  }
}
static void route(u8 *hud, u32 p) {
  const u32 f = (u32)perks[p].from;
  if (perk_region[p] != perk_region[f] || uncharted_perk(p) >= 0) return; /* alone at sea */
  const int both = owned(p) && owned(f), open = open_to_buy(p);
  dots(hud, px(f), py(f), seal_drawn(f), px(p), py(p), seal_drawn(p), 0,
       both ? 0xb8 : open ? 0x3e : 0x64,
       both ? 0x24 : open ? 0x28 : 0x52, both ? 0x18 : open ? 0x14 : 0x3c);
}

/* Gold corner marks `ox` and `oy` out from (x, y) with a 1px dark drop shadow: the cursor. */
static void marks_at(u8 *hud, s32 x, s32 y, s32 ox, s32 oy) {
  const s32 l = 6;
  clipped(hud, x - ox + 1, y - oy + 1, l, 2, CURSOR_SH);
  clipped(hud, x - ox + 1, y - oy + 1, 2, l, CURSOR_SH);
  clipped(hud, x + ox - l + 1, y - oy + 1, l, 2, CURSOR_SH);
  clipped(hud, x + ox - 1, y - oy + 1, 2, l, CURSOR_SH);
  clipped(hud, x - ox + 1, y + oy - 1, l, 2, CURSOR_SH);
  clipped(hud, x - ox + 1, y + oy - l + 1, 2, l, CURSOR_SH);
  clipped(hud, x + ox - l + 1, y + oy - 1, l, 2, CURSOR_SH);
  clipped(hud, x + ox - 1, y + oy - l + 1, 2, l, CURSOR_SH);
  clipped(hud, x - ox, y - oy, l, 2, CURSOR);
  clipped(hud, x - ox, y - oy, 2, l, CURSOR);
  clipped(hud, x + ox - l, y - oy, l, 2, CURSOR);
  clipped(hud, x + ox - 2, y - oy, 2, l, CURSOR);
  clipped(hud, x - ox, y + oy - 2, l, 2, CURSOR);
  clipped(hud, x - ox, y + oy - l, 2, l, CURSOR);
  clipped(hud, x + ox - l, y + oy - 2, l, 2, CURSOR);
  clipped(hud, x + ox - 2, y + oy - l, 2, l, CURSOR);
}

/* An item's icon at full opacity until it passes off the chart edge (card border sits on top). */
static void item_icon(u8 *hud, s32 x, s32 y, u32 item, u32 alpha) {
  if (listing) return; /* the chart behind the island list: a sprite could show through it */
  if (x - ICON / 2 < CX0 - 1 || x + ICON / 2 > CX1 + 1 || y - ICON / 2 < CY0 - 1 ||
      y + ICON / 2 > CY1 + 1)
    return;
  if (!spend(ICON_FILLS)) return;
  rf_call8(rf_item_icon, (u32)hud, item, (u32)(x - ICON / 2), (u32)(y - ICON / 2), ICON, ICON, 0, alpha);
}

/* A seal in design `d`: red wax when owned, inked when open to buy, faint when locked; its
 * pieces' roles coloured for the state. */
enum { SEALED, OPEN, LOCKED };
static void design_at(u8 *hud, s32 x, s32 y, u32 d, u32 state, u32 icon) {
  for (u32 i = 0; i < designs[d].count; i++) {
    const piece_t *q = &pieces[designs[d].first + i];
    const u8 *c = design_colours[state][q->c - 1];
    clipped(hud, x + q->x, y + q->y, q->w, q->h, c[0], c[1], c[2]);
  }
  if (icon) item_icon(hud, x, y, icon, state == LOCKED ? 0x60 : 0xff);
}

/* The Guild's pennant, `s` tall, `stage` 0 (furled round its pole) to UNFURL (flying). */
static void pennant(u8 *hud, s32 x, s32 y, s32 s, u32 stage) {
  const s32 top = y - s / 2;
  /* Planted in a dab of wax. */
  octagon(hud, x, y + s / 2 - 5, 12, WAX_RIM);
  octagon(hud, x, y + s / 2 - 5, 8, WAX);
  clipped(hud, x - 1, top, 2, s - 4, INK);
  clipped(hud, x - 2, top - 2, 4, 3, ROUTE); /* the finial */
  /* The cloth: rows narrowing to its tip, wider as it unfurls; flying, it flutters. */
  const s32 full = 20, wide = 3 + (full - 3) * (s32)stage / UNFURL;
  const int flutter = stage == UNFURL && (now >> 3) & 1;
  for (s32 k = 0; k < 7; k++) {
    s32 w = wide * (7 - k) / 7 + 1;
    if (flutter && (k == 2 || k == 4)) w += k == 2 ? 1 : -1;
    clipped(hud, x + 1, top + 1 + k * 2, w, 2, WAX);
  }
  if (stage < UNFURL / 4) clipped(hud, x + 1, top + 7, 3, 1, WAX_RIM); /* its tie */
  else clipped(hud, x + 1, top + 1, wide * 6 / 7, 1, WAX_SHINE);
}

/* A gate's mark at a seal's foot, `s` across: the rank's number in red, else a padlock. */
static void gate_mark(u8 *hud, s32 x, s32 y, s32 s, const gate_t *g) {
  const s32 my = y + s / 2 - 2;
  if (g->kind == G_HR) {
    char num[8];
    const char *t = digits(num, g->n);
    sprite(hud, x, my, M_BADGE);
    glyphs(hud, x - (s32)glyphs_w(t) / 2, my - 2, t, WAX);
  } else {
    sprite(hud, x, my, M_LOCK);
  }
}

static void seal(u8 *hud, u32 p) {
  const s32 s = seal_drawn(p), x = px(p), y = py(p);
  if (!near(x, y, s / 2 + 6, s / 2 + 6)) return;
  const u32 state = owned(p) ? SEALED : open_to_buy(p) ? OPEN : LOCKED;
  if (p == ROOT) {
    pennant(hud, x, y, s, unfurl);
    return;
  }
  const int d = chart_detail();
  if (d != FULL) {
    /* Zoomed out: a ring in the design's rim and face colours, round its icon from half size, a
     * dot from a quarter. */
    const u8 *rim = design_colours[state][0], *face = design_colours[state][1];
    if (d == LOW) {
      clipped(hud, x - s / 2, y - s / 2, s, s, rim[0], rim[1], rim[2]);
      clipped(hud, x - s / 2 + 1, y - s / 2 + 1, s - 2, s - 2, face[0], face[1], face[2]);
      return;
    }
    octagon(hud, x, y, s, rim[0], rim[1], rim[2]);
    octagon(hud, x, y, s - 2, face[0], face[1], face[2]);
    if (!hidden(p)) item_icon(hud, x, y, perks[p].icon, state == LOCKED ? 0x60 : 0xff);
    else if (state == LOCKED) sprite_ink(hud, x, y, M_QMARK, FAINT);
    else sprite_ink(hud, x, y, M_QMARK, INK);
    return;
  }
  design_at(hud, x, y, design_of(p), state, hidden(p) ? 0 : perks[p].icon);
  if (hidden(p)) {
    if (state == LOCKED) sprite_ink(hud, x, y, M_QMARK, FAINT);
    else sprite_ink(hud, x, y, M_QMARK, INK);
  }
  if (!owned(p) && first_unmet(p)) gate_mark(hud, x, y, s, first_unmet(p));
}

/* The sheet: deep opaque nautical azure ocean, subtle edge vignette, and translucent lat/lon grid
 * lines that move with the view. The crenellated card border is drawn on top after the map. */
static void sheet(u8 *hud, int chart) {
  const s32 cw = CX1 - CX0, ch = CY1 - CY0;
  fill(hud, CX0, CY0, (u32)cw, (u32)ch, SEA, 0xff);
  fill(hud, CX0, CY0, (u32)cw, 8, SEA_VIGNETTE, 0x38);
  fill(hud, CX0, CY1 - 8, (u32)cw, 8, SEA_VIGNETTE, 0x40);
  fill(hud, CX0, CY0 + 8, 8, (u32)(ch - 16), SEA_VIGNETTE, 0x30);
  fill(hud, CX1 - 8, CY0 + 8, 8, (u32)(ch - 16), SEA_VIGNETTE, 0x30);
  if (!chart) {
    for (s32 x = CX0; x < CX1; x += RULE) fill(hud, x, CY0, 1, (u32)ch, RULED, 0x26);
    for (s32 y = CY0; y < CY1; y += RULE) fill(hud, CX0, y, (u32)cw, 1, RULED, 0x26);
    return;
  }
  /* Lines sit at chart points, so they scale with the zoom and never slide against the land;
   * zoomed out, every 2nd, 4th... line, so they stay RULE pixels or more apart. Each is placed
   * from the origin's screen position, so easing the zoom moves them evenly. */
  s32 step = RULE;
  while (scaled(step) < RULE) step *= 2;
  const s32 ox = screen_x(0), oy = screen_y(0);
  const s32 lo_cx = (CX0 - ox) * 256 / (chart_zoom * step) - 1;
  const s32 lo_cy = (CY0 - oy) * 256 / (chart_zoom * step) - 1;
  for (s32 k = lo_cx;; k++) {
    const s32 x = ox + scaled(k * step);
    if (x >= CX1) break;
    if (x >= CX0) fill(hud, x, CY0, 1, (u32)ch, RULED, 0x26);
  }
  for (s32 k = lo_cy;; k++) {
    const s32 y = oy + scaled(k * step);
    if (y >= CY1) break;
    if (y >= CY0) fill(hud, CX0, y, (u32)cw, 1, RULED, 0x26);
  }
}

/* Draws MHFU's native crenellated card border ON TOP of the sea chart (border-only slices from
 * 0x8001 sprites 64..71 so the map sits seamlessly underneath without interior darkening). */
static void card_border(u8 *hud) {
  if (!has_sprites()) return;
  const s32 x0 = BX, y0 = CHART_Y, x1 = BX + BW, y1 = CHART_Y + CHART_H;
  for (s32 x = x0 + 6; x < x1 - 6; x += 16) {
    const s32 w = x + 16 > x1 - 6 ? x1 - 6 - x : 16;
    hud_sprite(hud, x, y0, w, 5, &spr_win_t);
    hud_sprite(hud, x, y1 - 5, w, 5, &spr_win_b);
  }
  for (s32 y = y0 + 6; y < y1 - 6; y += 8) {
    const s32 h = y + 8 > y1 - 6 ? y1 - 6 - y : 8;
    hud_sprite(hud, x0, y, 4, h, &spr_win_l);
    hud_sprite(hud, x1 - 4, y, 4, h, &spr_win_r);
  }
  hud_sprite(hud, x0, y0, 6, 6, &spr_win_tl);
  hud_sprite(hud, x1 - 6, y0, 6, 6, &spr_win_tr);
  hud_sprite(hud, x0, y1 - 6, 6, 6, &spr_win_bl);
  hud_sprite(hud, x1 - 6, y1 - 6, 6, 6, &spr_win_br);
}

/* The compass, top right of the chart, over the sea's marks and fog. */
static void compass(u8 *hud) {
  const s32 cx = RIGHT - 10, cy = CY0 + 18, r = 9;
  diamond_a(hud, cx, cy, r + 2, 0x0c, 0x18, 0x22, 0x58);
  diamond(hud, cx, cy, r, ROUTE);
  diamond(hud, cx, cy, r - 4, SEA);
  fill(hud, cx - 1, cy - r - 4, 2, 2 * r + 8, LEATHER, 0xff);
  fill(hud, cx - r - 4, cy - 1, 2 * r + 8, 2, LEATHER, 0xff);
  fill(hud, cx - 2, cy - r - 6, 4, 3, WAX, 0xff); /* north */
}

/*
 * The cursor: a point on the chart (1/256 pixels) the stick moves freely, faster zoomed out. The
 * perk under it is the chosen one (`cursor`; NONE at sea). Let go, it snaps to the chosen perk,
 * or to one near it, gliding there; the D-pad jumps to the nearest perk that way (move()).
 */
static s32 cur_x, cur_y;
static u8 jumped;  /* the D-pad jumped this frame: the view may centre on the perk */
static u8 refocus; /* the zoom changed: the view centres on the cursor */
#define STICK_DEAD 28    /* of the stick's 128 */
#define STICK_RANGE 99   /* past the dead zone */
#define STICK_SPEED 6    /* screen pixels a frame at full stick */
#define PICK 2           /* pixels round a seal that still pick it */
#define SNAP 14          /* pixels further from a seal that snap to it when the stick lets go */
#define FREE_RETICLE 7   /* the cursor's corners, out at sea */
/* The stick's axis past its dead zone: -STICK_RANGE to STICK_RANGE. */
static s32 stick_axis(u8 raw) {
  s32 v = (s32)raw - 128;
  const s32 sign = v < 0 ? -1 : 1;
  v = v * sign - STICK_DEAD;
  if (v <= 0) return 0;
  return sign * (v > STICK_RANGE ? STICK_RANGE : v);
}
/* The chart's extent: the perks shown. */
static s32 lo_x, hi_x, lo_y, hi_y;
static void extent(void) {
  lo_x = hi_x = lo_y = hi_y = 0;
  for (u32 p = 0; p < PERKS; p++) {
    if (!shown(p)) continue;
    if (perks[p].x < lo_x) lo_x = perks[p].x;
    if (perks[p].x > hi_x) hi_x = perks[p].x;
    if (perks[p].y < lo_y) lo_y = perks[p].y;
    if (perks[p].y > hi_y) hi_y = perks[p].y;
  }
  /* The fog's too, so it shows at the chart's edge. */
  for (u32 r = 0; r < REGIONS; r++) {
    if (!fogged(r) || fog_box[r][0] > fog_box[r][2]) continue;
    if (fog_box[r][0] < lo_x) lo_x = fog_box[r][0];
    if (fog_box[r][2] > hi_x) hi_x = fog_box[r][2];
    if (fog_box[r][1] < lo_y) lo_y = fog_box[r][1];
    if (fog_box[r][3] > hi_y) hi_y = fog_box[r][3];
  }
}
/* How big a seal is to the cursor: as drawn, but the Guild Hall's pennant zoomed out only as big
 * as a perk's seal, so it doesn't take the cursor from the perks round it. */
static s32 seal_picked(u32 p) {
  if (p != ROOT || chart_detail() == FULL) return seal_drawn(p);
  return chart_detail() == MID ? 24 : chart_zoom >= 48 ? 8 : 6;
}
/* The nearest perk shown whose seal, `reach` pixels round it on screen, holds the cursor. */
static u16 under_cursor(s32 reach) {
  u16 best = NONE;
  s32 best_d = 0;
  for (u32 q = 0; q < PERKS; q++) {
    if (!shown(q)) continue;
    const s32 dx = (((perks[q].x << SUB) - cur_x) * chart_zoom) >> (2 * SUB);
    const s32 dy = (((perks[q].y << SUB) - cur_y) * chart_zoom) >> (2 * SUB);
    const s32 r = seal_picked(q) / 2 + reach;
    if (dx > r || dx < -r || dy > r || dy < -r) continue;
    const s32 d = dx * dx + dy * dy;
    if (d > r * r || (best != NONE && d >= best_d)) continue;
    best = (u16)q, best_d = d;
  }
  return best;
}
/*
 * The uncharted perks: out at sea, drawn and chosen only once found, by the stick moving the
 * cursor over one (within half its seal across, on the chart, of the line the cursor took this
 * frame, so a fast cursor zoomed out doesn't skip it). The D-pad, the island list and the glide
 * onto a perk never find one. Found, it's kept in the save, chosen, with a page turn's sound; then
 * it's bought like any other perk (its `from`, the Guild Hall, is always owned). It's in no
 * island: the D-pad and the island list keep it out of the Guild Hall's.
 */
static int over(s32 px, s32 py, s32 ax, s32 ay, s32 bx, s32 by, s32 r) {
  /* Out of the line's box, grown by r: too far (and keeps the products below small). */
  if (px < (ax < bx ? ax : bx) - r || px > (ax > bx ? ax : bx) + r) return 0;
  if (py < (ay < by ? ay : by) - r || py > (ay > by ? ay : by) + r) return 0;
  const s32 dx = bx - ax, dy = by - ay, ex = px - ax, ey = py - ay;
  const s32 len = dx * dx + dy * dy, t = ex * dx + ey * dy, e = ex * ex + ey * ey;
  if (t <= 0 || !len) return e <= r * r;
  if (t >= len) return (px - bx) * (px - bx) + (py - by) * (py - by) <= r * r;
  return e * len - t * t <= r * r * len; /* its distance from the line, squared, times len */
}
#define SOUND_FOUND 0x11 /* the START menu's page turn (menu.c), not a purchase's */
static int discover(s32 x0, s32 y0) {
  for (u32 k = 0; k < UNCHARTED_PERKS; k++) {
    const u32 p = UNCHARTED_FIRST + k;
    if (!uncharted(p)) continue;
    if (!over(perks[p].x, perks[p].y, x0 >> SUB, y0 >> SUB, cur_x >> SUB, cur_y >> SUB, seal_size(p) / 2)) continue;
    data->uncharted_found |= (u8)(1u << k);
    cursor = (u16)p;
    sound(SOUND_FOUND);
    return 1;
  }
  return 0;
}
/* A frame of the stick, or of the cursor gliding to its perk once it's let go. */
static void steer(void) {
  const s32 ax = stick_axis(stick_x), ay = stick_axis(stick_y);
  if (jumped) {
    /* The D-pad jumped this frame: the cursor goes with it, the stick going on from there. */
    cur_x = perks[cursor].x << SUB, cur_y = perks[cursor].y << SUB;
    return;
  }
  if (ax || ay) {
    /* Finer near the middle: half linear, half squared, in 1/256 screen pixels, then chart. */
    const s32 ux = ax + ax * (ax < 0 ? -ax : ax) / STICK_RANGE, uy = ay + ay * (ay < 0 ? -ay : ay) / STICK_RANGE;
    const s32 x0 = cur_x, y0 = cur_y;
    cur_x += ux * (STICK_SPEED << SUB) / (2 * STICK_RANGE) * 256 / chart_zoom;
    cur_y += uy * (STICK_SPEED << SUB) / (2 * STICK_RANGE) * 256 / chart_zoom;
    if (cur_x < lo_x << SUB) cur_x = lo_x << SUB;
    if (cur_x > hi_x << SUB) cur_x = hi_x << SUB;
    if (cur_y < lo_y << SUB) cur_y = lo_y << SUB;
    if (cur_y > hi_y << SUB) cur_y = hi_y << SUB;
    if (discover(x0, y0)) return;
    /* The chosen perk holds a little past its edge, so the panel doesn't flicker on it. */
    if (cursor == NONE || under_cursor(PICK + 3) != cursor) cursor = under_cursor(PICK);
    return;
  }
  if (cursor == NONE) cursor = under_cursor(PICK + SNAP);
  if (cursor == NONE) return;
  const s32 dx = (perks[cursor].x << SUB) - cur_x, dy = (perks[cursor].y << SUB) - cur_y;
  if (dx < 1 << SUB && dx > -(1 << SUB) && dy < 1 << SUB && dy > -(1 << SUB)) {
    cur_x = perks[cursor].x << SUB, cur_y = perks[cursor].y << SUB;
  } else {
    cur_x += dx / 4, cur_y += dy / 4;
  }
}

/*
 * The view glides on a spring (critically damped: it speeds up and slows down, and doesn't
 * overshoot), in 1/256 pixels, towards its goal. The goal follows the cursor: pushed along by it
 * at the edge of the box round the middle, or, when the D-pad jumps out of the box or the zoom
 * changes, centred on it; kept to the chart's extent.
 */
static s32 goal_x, goal_y, speed_x, speed_y;
static void spring(s32 *at, s32 *speed, s32 goal) {
  const s32 g = goal << SUB;
  *speed += ((g - *at) >> 3) - ((*speed * 150) >> 8);
  *at += *speed;
  if (g - *at < 1 << SUB && *at - g < 1 << SUB && *speed < 64 && *speed > -64) *at = g, *speed = 0;
}
static s32 clamp(s32 v, s32 lo, s32 hi, s32 margin) {
  if (hi - lo < 2 * margin) return (lo + hi) / 2; /* a small tree stays put */
  return v < lo + margin ? lo + margin : v > hi - margin ? hi - margin : v;
}
/* Keeps the goal within `box` of `v`: centred on it when `centre`, else pushed. */
static s32 keep(s32 goal, s32 v, s32 box, int centre) {
  if (v - goal > box || goal - v > box) return centre ? v : v - goal > box ? v - box : v + box;
  return goal;
}
/* The view each frame (or `snap`ped to the cursor); the zoom and the pennant a step towards
 * theirs. */
static void follow(int snap) {
  const s32 zoom_goal = zooms[zoom_step], dz = zoom_goal - chart_zoom;
  chart_zoom = snap ? zoom_goal : chart_zoom + (dz + (dz > 0 ? 3 : dz < 0 ? -3 : 0)) / 4;
  /* What it follows: the chosen perk while the stick's let go (the cursor glides there), else the
   * cursor. */
  const int still = !stick_axis(stick_x) && !stick_axis(stick_y);
  const s32 kx = cursor != NONE && still ? perks[cursor].x : cur_x >> SUB;
  const s32 ky = cursor != NONE && still ? perks[cursor].y : cur_y >> SUB;
  const s32 bx = ((AW / 2 - 64) << 8) / chart_zoom, by = ((AH / 2 - 34) << 8) / chart_zoom;
  if (snap || refocus) {
    goal_x = kx, goal_y = ky;
  } else {
    goal_x = keep(goal_x, kx, bx, jumped);
    goal_y = keep(goal_y, ky, by, jumped);
  }
  /* Only as far as keeps the chart's edge at the sheet's. */
  goal_x = clamp(goal_x, lo_x, hi_x, ((AW / 2 - 48) << 8) / chart_zoom);
  goal_y = clamp(goal_y, lo_y, hi_y, ((AH / 2 - 36) << 8) / chart_zoom);
  jumped = refocus = 0;
  const u32 flag = owned_count() ? UNFURL : 0;
  if (snap) {
    at_x = goal_x << SUB, at_y = goal_y << SUB, speed_x = speed_y = 0;
    unfurl = (u8)flag;
  }
  spring(&at_x, &speed_x, goal_x);
  spring(&at_y, &speed_y, goal_y);
  if (unfurl < flag) unfurl++;
  else if (unfurl > flag) unfurl--;
}

/* The cursor's corners: round the chosen seal, or small at the cursor out at sea, easing from
 * where they were when that changes. */
static u16 reticle_of = NONE;
static s32 reticle_x, reticle_y, reticle_dx, reticle_dy, reticle_h;
static s32 halve(s32 v) { return (v + (v > 0) - (v < 0)) / 2; }
static void reticle(u8 *hud, int snap) {
  const int on = cursor != NONE;
  const s32 tx = on ? px(cursor) : screen_x_sub(cur_x), ty = on ? py(cursor) : screen_y_sub(cur_y);
  const s32 th = on ? seal_drawn(cursor) / 2 + 4 : FREE_RETICLE;
  if (snap) {
    reticle_dx = reticle_dy = 0, reticle_h = th;
  } else if (reticle_of != cursor) {
    reticle_dx = reticle_x - tx, reticle_dy = reticle_y - ty;
  }
  reticle_of = cursor;
  reticle_dx /= 2, reticle_dy /= 2;
  reticle_h += halve(th - reticle_h);
  reticle_x = tx + reticle_dx, reticle_y = ty + reticle_dy;
  marks_at(hud, reticle_x, reticle_y, reticle_h, reticle_h);
}

/* An item's icon, its top left at (x, y), anywhere on the sheet: the panel's and the slip's, so
 * counted but drawn whatever the chart took. */
static void icon_at(u8 *hud, s32 x, s32 y, u32 item) {
  spend(ICON_FILLS);
  rf_call8(rf_item_icon, (u32)hud, item, (u32)x, (u32)y, ICON, ICON, 0, 0xff);
}
/* The perk's state, styled for the dark notched detail window. */
static void status(u32 p) {
  const u32 cost = perks[p].cost;
  if (owned(p)) {
    line_put(C_MUTED "Owned");
  } else if (open_to_buy(p) && !for_sale(p)) {
    line_put(C_MUTED "Not in yet");
  } else {
    /* Muted until one it links from is owned: the routes say which. */
    line_put(!open_to_buy(p) ? C_MUTED : guild_balance() >= cost ? C_WHITE : C_SOFT_RED);
    line_number(cost);
    line_put(" GP");
  }
}

/* Each gate's progress on the status line, then the state; a native 0x8001 gold star or the
 * deposit's item drawn in gaps left for them. */
static void chips(u8 *hud, u32 p, s32 y) {
  u8 gap[2];
  const gate_t *gs[2];
  u32 gaps = 0;
  for (u32 k = 0; k < 2; k++) {
    const gate_t *g = &perks[p].gate[k];
    if (g->kind == G_NONE) continue;
    line_put(gate_met(g) ? C_WHITE : C_SOFT_RED);
    if (g->kind == G_HR) {
      line_put("HR ");
      line_number(g->n);
    } else {
      if (g->kind == G_MILESTONE) {
        line_put(g->label);
        line_put(" ");
      } else {
        gap[gaps] = (u8)line_columns();
        gs[gaps++] = g;
        line_put(g->kind == G_DEPOSIT ? "   " : "  ");
      }
      if (g->kind == G_VILLAGE) {
        line_number(g->n);
      } else {
        line_number(progress(g));
        line_put("/");
        line_number(g->n);
      }
    }
    line_put("  ");
  }
  status(p);
  const s32 right = RIGHT - 2;
  const s32 x0 = right - (s32)(line_columns() * COLUMN);
  line_print_shadow_right(right, y);
  for (u32 k = 0; k < gaps; k++) {
    const s32 x = x0 + gap[k] * COLUMN;
    if (gs[k]->kind == G_DEPOSIT) icon_at(hud, x + 2, y - 1, gs[k]->what);
    else if (has_sprites()) hud_sprite(hud, x + 1, y, 13, 14, &spr_star);
    else sprite(hud, x + 6, y + 7, M_STAR);
  }
}

/* The deposit slip: a native notched MHFU window over a dimmed chart, before a deposit perk is
 * bought. */
static u8 slip, slip_no; /* it's open, and its cursor is on No */
static void deposit_slip(u8 *hud, u32 p) {
  const gate_t *g = deposit_of(p);
  const s32 w = 308, h = 110, sx = BX + (BW - w) / 2, sy = CHART_Y + (CHART_H - h) / 2;
  const u32 have = progress(g);
  fill(hud, CX0 + 1, CY0 + 2, (u32)(CX1 - CX0 - 2), (u32)(CY1 - CY0 - 4), 0, 0, 0, 0x78);
  window(hud, (u32)sx, (u32)sy, (u32)w, (u32)h);
  line_put(C_GOLD "Deposit");
  line_print_shadow(sx + 14, sy + 9);
  fill(hud, sx + 12, sy + 26, (u32)(w - 24), 1, TRIM, 0xc0);
  icon_at(hud, sx + 14, sy + 32, g->what);
  line_put(C_WHITE);
  line_number(g->n);
  line_put(" ");
  line_put(g->label);
  line_put(C_MUTED " and " C_WHITE);
  line_number(perks[p].cost);
  line_put(" GP");
  line_print_shadow(sx + 36, sy + 33);
  line_put(C_MUTED "Item Box " C_WHITE);
  line_number(have);
  line_put(C_MUTED ", leaving " C_WHITE);
  line_number(have - g->n);
  line_print_shadow(sx + 14, sy + 52);
  line_put(C_MUTED "A refund doesn't give it back.");
  line_print_shadow(sx + 14, sy + 68);
  line_put(C_WHITE "Deposit and buy?");
  line_print_shadow(sx + 14, sy + 88);
  line_put(rf_answers(slip_no));
  line_print_shadow_right(sx + w - 14, sy + 88);
}

/* The island list (SELECT, list_input()): a native notched MHFU window with the game's green bar. */
static int region_shown(u32 r) { return shown(regions[r].entry); }
#define LIST_W 248
#define LIST_ROW 15
#define LIST_ROWS 10 /* rows in view; past them the list scrolls */
static u8 list_top;  /* the first row in view, counting shown regions */
/* A small gold arrow, pointing up (dir -1) or down (1), its tip at (x, y). */
static void list_arrow(u8 *hud, s32 x, s32 y, s32 dir) {
  for (s32 k = 0; k < 3; k++) fill(hud, x - k, y + dir * k, (u32)(2 * k + 1), 1, TRIM, 0xff);
}
static void island_list(u8 *hud) {
  u32 rows = 0, at = 0;
  for (u32 r = 0; r < REGIONS; r++) {
    if (!region_shown(r)) continue;
    if (r == list_row) at = rows;
    rows++;
  }
  if (at < list_top) list_top = (u8)at;
  if (at >= list_top + LIST_ROWS) list_top = (u8)(at + 1 - LIST_ROWS);
  if (rows <= LIST_ROWS) list_top = 0;
  else if (list_top + LIST_ROWS > rows) list_top = (u8)(rows - LIST_ROWS);
  const u32 in_view = rows < LIST_ROWS ? rows : LIST_ROWS;
  const s32 w = LIST_W, h = 52 + (s32)in_view * LIST_ROW;
  const s32 sx = BX + (BW - w) / 2, sy = CHART_Y + (CHART_H - h) / 2;
  fill(hud, CX0 + 1, CY0 + 2, (u32)(CX1 - CX0 - 2), (u32)(CY1 - CY0 - 4), 0, 0, 0, 0x78);
  window(hud, (u32)sx, (u32)sy, (u32)w, (u32)h);
  /* The printer keeps 128 runs of text a layer a frame, a run a colour, and ten rows alone are
   * about that: what's queued is drawn as we go, or the last rows and the buttons wouldn't be. */
  rf_text_now(*rf_printer);
  line_put(C_GOLD "Islands");
  line_print_shadow(sx + 14, sy + 8);
  fill(hud, sx + 12, sy + 24, (u32)(w - 24), 1, TRIM, 0xc0);
  s32 y = sy + 28;
  u32 row = 0;
  for (u32 r = 0; r < REGIONS; r++) {
    if (!region_shown(r)) continue;
    if (row++ < list_top || row > list_top + LIST_ROWS) continue;
    u32 have = 0, all = 0;
    for (u32 q = 0; q < PERKS; q++) {
      if (perk_region[q] != r || !shown(q) || q == ROOT || uncharted_perk(q) >= 0) continue;
      all++;
      have += owned(q) ? 1 : 0;
    }
    if (r == list_row) {
      fill(hud, sx + 10, y - 1, (u32)(w - 20), LIST_ROW, SEL_BG, 0xff);
    }
    line_put(r == list_row ? C_GOLD : C_WHITE);
    line_put(regions[r].name);
    line_print_shadow(sx + 18, y);
    if (all) {
      line_put(C_WHITE);
      line_number(have);
      if (r != list_row) line_put(C_MUTED);
      line_put("/");
      line_number(all);
      line_print_shadow_right(sx + w - 14, y);
    }
    rf_text_now(*rf_printer);
    y += LIST_ROW;
  }
  if (list_top) list_arrow(hud, sx + w / 2, sy + 17, -1);
  if (list_top + LIST_ROWS < rows) list_arrow(hud, sx + w / 2, sy + h - 21, 1);
  line_put(confirm_icon());
  line_put(C_WHITE " Go");
  line_print_shadow_right(sx + w - 14, sy + h - 20);
}

/* The fog as the chart opens: a region is clear when it has no reveal, its fog has lifted before (or
 * a perk in it is owned: a save from before the fog), or this is the design board's disc. */
static int reveal_met(u32 r) {
  const region_t *g = &regions[r];
  return gate_met(&g->reveal) && (g->perk < 0 || owned((u32)g->perk));
}
static void fog_open(void) {
  fog_assign();
  for (u32 r = 0; r < REGIONS; r++) {
    const region_t *g = &regions[r];
    const int none = g->reveal.kind == G_NONE && g->perk < 0;
    int kept = 0; /* a perk in it owned (an array of these would need memset) */
    for (u32 q = 1; q < PERKS && !kept && !none; q++) kept = perk_region[q] == r && owned(q);
    const int clear = none || board_disc() || !gate_on() || kept || region_seen(r);
    if (clear && !none) region_see(r);
    fog[r] = clear ? 0 : FOG;
  }
  reveal_wait = 30;
}
/* Each frame: the fog thinning where it's lifting, and the next region whose reveal is met: its fog
 * lifts, with a sound, and the view glides there. */
#define SOUND_FOG SOUND_BOUGHT
#define REVEAL_ONE 2
static void fog_step(void) {
  for (u32 r = 0; r < REGIONS; r++) {
    if (fog[r] && fog[r] != FOG) fog[r] = fog[r] > 6 ? (u8)(fog[r] - 6) : 0;
  }
  if (reveal_wait) {
    reveal_wait--;
    return;
  }
  if (slip || listing) return;
  /* One at a time, the view gliding to each; past REVEAL_ONE waiting (a save with many monsters
   * hunted before their islands were), all at once, the view going to the first. */
  u32 waiting = 0;
  for (u32 r = 0; r < REGIONS; r++) waiting += fog[r] == FOG && reveal_met(r);
  if (!waiting) return;
  s32 first = -1;
  for (u32 r = 0; r < REGIONS; r++) {
    if (fog[r] != FOG || !reveal_met(r)) continue;
    region_see(r);
    fog[r] = FOG - 1;
    if (first < 0) first = (s32)r;
    if (waiting <= REVEAL_ONE) break;
  }
  sound(SOUND_FOG);
  cursor = regions[first].entry;
  jumped = refocus = 1;
  reveal_wait = 120;
}

static void tree(u8 *hud, int opened) {
  u8 *printer = *rf_printer;
  if (!printer) return;
  top(hud, printer);
  drawn = 0;
  follow(opened);
  sheet(hud, 1);
  const s32 x = BX + PAD;
  land(hud);
  land_marks(hud);
  for (u32 p = 1; p < PERKS; p++) {
    if (shown(p)) route(hud, p);
  }
  for (u32 p = 0; p < PERKS; p++) {
    if (shown(p)) seal(hud, p);
  }
  fog_draw(hud);
  compass(hud);
  reticle(hud, opened);
  card_border(hud);

  const u32 p = cursor;
  unclipped = 1;
  /* Top header: native MHFU notched window bar above the sea chart. */
  window(hud, BX, BY, BW, HEADER_H);
  line_put(C_GOLD "Guild Perks");
  line_print_shadow(x, BY + 6);
  line_put(C_MUTED "Guild Points " C_WHITE);
  line_number(guild_balance());
  line_print_shadow_right(RIGHT, BY + 6);
  if (!slip && !listing) { /* neither works under the window over the chart */
    line_put(I_L I_R C_WHITE " Zoom  " I_SELECT C_WHITE " Islands");
    line_print_shadow(x + 112, BY + 6);
  }

  if (listing) {
    island_list(hud);
    unclipped = 0;
    restore(hud, printer);
    return;
  }

  /* The detail panel: native notched window showing the chosen perk, its gates, effect and
   * actions; hidden on the Guild Hall or out at sea. */
  if (p == ROOT || p == NONE) {
    unclipped = 0;
    restore(hud, printer);
    return;
  }
  const int gated = !owned(p) && gate_count(p);
  window(hud, BX + 2, PANEL_Y, BW - 4, BY + BH - PANEL_Y);
  line_put(C_GOLD);
  line_put(hidden(p) ? "???" : perks[p].name);
  line_print_shadow(x + 2, PANEL_Y + 8);
  if (gated) {
    chips(hud, p, PANEL_Y + 8);
  } else {
    status(p);
    line_print_shadow_right(RIGHT - 2, PANEL_Y + 8);
  }
  line_put(C_WHITE);
  line_put(hidden(p) ? "Kept secret until its conditions are met." : perks[p].effect);
  line_print_shadow(x + 2, PANEL_Y + 26);
  const int buys = open_to_buy(p) && for_sale(p) && !slip; /* the slip has its own answers */
  if (buys) {
    line_put(confirm_icon());
    line_put(C_WHITE " Buy");
  }
  if (buys && (at_edge(p) || pouch_kept(p))) line_put("  ");
  if (at_edge(p)) {
    line_put(I_TRIANGLE C_WHITE " Refund ");
    line_number(perks[p].cost);
    line_put(deposit_of(p) ? " GP, not the deposit" : " GP");
  } else if (pouch_kept(p)) {
    line_put(C_MUTED "Empty its 8 slots to refund");
  }
  line_print_shadow_right(RIGHT - 2, BY + BH - 22);
  if (slip) deposit_slip(hud, p);
  unclipped = 0;
  restore(hud, printer);
}

/*
 * The design board: the seals, keystone, notable and small, owned (red wax), open (inked) and
 * locked (faint), to see in game; × goes on to the chart. Right of it, a page of fills to find
 * how many the HUD takes a frame: each △ adds FILL_STEP, in a new colour.
 */
#define FILL_STEP 250
#define MAX_FILLS 3500 /* the most that drew (and the sheet's): 3,750 crashed */
enum { SEALS_PAGE, GATES_PAGE, FILL_PAGE };
static u8 page;
static u16 test_fills = 500;
static u32 board_fills; /* the sheet's own, counted for the fill page */
static void board(u8 *hud) {
  u8 *printer = *rf_printer;
  if (!printer) return;
  top(hud, printer);
  drawn = 0;
  sheet(hud, 0);
  card_border(hud);
  window(hud, BX, BY, BW, HEADER_H);
  const s32 x0 = BX + PAD;
  line_put(C_GOLD "Seals");
  line_print_shadow(x0, BY + 6);
  line_put(C_MUTED "Left and right turn the page  " C_WHITE);
  line_number(page + 1u);
  line_put(" of 3");
  line_print_shadow_right(RIGHT, BY + 6);
  window(hud, BX + 2, PANEL_Y, BW - 4, BY + BH - PANEL_Y);
  if (page == GATES_PAGE) {
    /* The gates' marks on a notable seal, open and locked, a kind a column; the secret perk's
     * ???; and the symbols the font may have. */
    static const gate_t samples[4] = {
        {G_HR, 5, 0, 0}, {G_VILLAGE, 5, 0, 0}, {G_DEPOSIT, 99, 204, 0}, {G_MILESTONE, 50, CT_NAKED, 0}};
    static const char *const kinds[] = {"Rank", "Village", "Deposit", "Milestone", "Secret"};
    static const char *const states[] = {"Open", "Locked"};
    for (u32 k = 0; k < 5; k++) {
      const s32 x = BX + 130 + (s32)k * 72;
      line_put(C_WHITE);
      line_put(kinds[k]);
      line_print_shadow(x - (s32)(line_columns() * COLUMN) / 2, CY0 + 6);
      for (u32 st = 0; st < 2; st++) {
        const s32 y = CY0 + 42 + (s32)st * 48;
        design_at(hud, x, y, 2, k == 4 || st ? LOCKED : OPEN, k == 4 ? 0 : 863);
        if (k == 4) sprite_ink(hud, x, y, M_QMARK, FAINT);
        gate_mark(hud, x, y, 30, &samples[k == 4 ? 3 : k]);
      }
    }
    for (u32 st = 0; st < 2; st++) {
      line_put(C_WHITE);
      line_put(states[st]);
      line_print_shadow(x0, CY0 + 35 + (s32)st * 48);
    }
    line_put(C_MUTED "Font: " C_WHITE "\xe2\x98\x85 \xe2\x98\x86 \xe2\x9c\x93 \xe2\x9c\x97 \xe2\x86\x92 \xe2\x97\x8f \xe2\x97\x86 \xe2\x99\xaa \xc3\x97 \xe2\x80\xa6");
    line_print_shadow(x0 + 2, PANEL_Y + 8);
    line_put(confirm_icon());
    line_put(C_WHITE " The chart");
  } else if (page == SEALS_PAGE) {
    static const char *const kinds[] = {"Keystone", "Small", "Notable"};
    static const char *const states[] = {"Owned", "Open", "Locked"};
    static const u8 rows[] = {68, 156, 114}; /* by design: keystone, small, notable */
    for (u32 st = 0; st < 3; st++) {
      const s32 x = BX + 190 + (s32)st * 90;
      line_put(C_WHITE);
      line_put(states[st]);
      line_print_shadow(x - (s32)(line_columns() * COLUMN) / 2, CY0 + 6);
      for (u32 d = 0; d < DESIGNS; d++) design_at(hud, x, BY + rows[d], d, st, 863);
    }
    for (u32 d = 0; d < DESIGNS; d++) {
      line_put(C_WHITE);
      line_put(kinds[d]);
      line_put(" " C_GOLD);
      line_number(designs[d].count);
      line_put(C_WHITE " fills");
      line_print_shadow(x0, BY + rows[d] - 7);
    }
    line_put(confirm_icon());
    line_put(C_WHITE " The chart");
  } else {
    /* The fill page: 2-pixel squares, 144 a row, each FILL_STEP a colour. */
    board_fills = drawn;
    static const u8 inks[4][3] = {{0x5a, 0x3a, 0x18}, {0xa0, 0x28, 0x1c}, {0x2a, 0x6a, 0xb0}, {0x64, 0x74, 0x3a}};
    for (u32 k = 0; k < test_fills; k++) {
      const u8 *c = inks[k / FILL_STEP % 4];
      fill(hud, BX + 18 + (s32)(k % 144) * 3, CY0 + 6 + (s32)(k / 144) * 3, 2, 2, c[0], c[1], c[2], 0xff);
    }
    line_put(C_GOLD);
    line_number(test_fills);
    line_put(" fills" C_MUTED " and the sheet's " C_WHITE);
    line_number(board_fills);
    line_print_shadow(x0 + 2, PANEL_Y + 8);
    line_put(I_TRIANGLE C_WHITE " ");
    line_number(FILL_STEP);
    line_put(" more");
  }
  line_print_shadow_right(RIGHT - 2, BY + BH - 22);
  restore(hud, printer);
}

static int board_input(u32 p) {
  if (p & RF_BUTTON_RIGHT && page < FILL_PAGE) page++;
  if (p & RF_BUTTON_LEFT && page > 0) page--;
  if (p & RF_BUTTON_TRIANGLE && page == FILL_PAGE && test_fills < MAX_FILLS) test_fills += FILL_STEP;
  return p & confirm_button() && page != FILL_PAGE;
}

/* The D-pad: the nearest perk that way (within a cone either side) from the chosen one, or from
 * the cursor at sea, along it before across. It keeps to the chosen perk's region while that has
 * a perk that way; past its last, off the coast, it goes on to the next region that way. */
static void move(u32 p) {
  s32 dx = p & RF_BUTTON_RIGHT ? 1 : p & RF_BUTTON_LEFT ? -1 : 0;
  s32 dy = p & RF_BUTTON_DOWN ? 1 : p & RF_BUTTON_UP ? -1 : 0;
  if (!dx && !dy) return;
  const s32 ox = cursor != NONE ? perks[cursor].x : cur_x >> SUB;
  const s32 oy = cursor != NONE ? perks[cursor].y : cur_y >> SUB;
  s32 best = -1, best_cost = 0;
  /* At sea, any perk; else its region's first (pass 0), then the others'. */
  for (int pass = cursor == NONE; pass < 2 && best < 0; pass++) {
    for (u32 q = 0; q < PERKS; q++) {
      if (q == cursor || !shown(q)) continue;
      /* An uncharted perk is in no island: never the cursor's region, nor linked to it. */
      const int lone = uncharted_perk(q) >= 0 || (cursor != NONE && uncharted_perk(cursor) >= 0);
      if (cursor != NONE && (perk_region[q] == perk_region[cursor] && !lone) == pass) continue;
      const s32 ax = perks[q].x - ox, ay = perks[q].y - oy;
      const s32 along = ax * dx + ay * dy;
      if (along <= 0) continue;
      const s32 across = dx ? (ay < 0 ? -ay : ay) : (ax < 0 ? -ax : ax);
      if (across > along * 2) continue;
      s32 c = along + across * 2;
      if (cursor != NONE && !lone && (perks[q].from == (s16)cursor || perks[cursor].from == (s16)q)) c /= 2; /* along a route first */
      if (best < 0 || c < best_cost) best = (s32)q, best_cost = c;
    }
  }
  if (best >= 0) cursor = (u16)best, jumped = 1;
}

/*
 * The island list (SELECT): the regions, each with how many of its perks are owned; ○/× goes to
 * the chosen one's first perk, the view centred on it.
 */
static void list_open(void) {
  list_row = cursor != NONE ? perk_region[cursor] : R_HOME;
  listing = 1;
}
static void list_input(u32 p) {
  if (p & (back_button() | RF_BUTTON_SELECT)) {
    listing = 0;
    return;
  }
  const s32 d = p & RF_BUTTON_DOWN ? 1 : p & RF_BUTTON_UP ? -1 : 0;
  if (d) {
    u32 r = list_row;
    do r = (r + REGIONS + (u32)d) % REGIONS;
    while (!region_shown(r));
    list_row = (u8)r;
  }
  if (p & confirm_button()) {
    cursor = regions[list_row].entry;
    jumped = refocus = 1;
    listing = 0;
  }
}

/* L zooms out a step, R in. */
static void zoom_input(u32 p) {
  if (p & RF_BUTTON_L && zoom_step + 1u < ZOOMS) zoom_step++, refocus = 1;
  if (p & RF_BUTTON_R && zoom_step > 0) zoom_step--, refocus = 1;
}

static void buy(void) {
  data->points_spent += perks[cursor].cost;
  set_owned(cursor, 1);
  sound(SOUND_BOUGHT);
  reveal_wait = 40;
}

static void tree_input(u32 p) {
  if (listing) {
    list_input(p);
    return;
  }
  if (slip) { /* before SELECT: the list would move the cursor off the perk it asks about */
    /* The deposit slip: Yes pays the items (from the Item Box) and buys; No and back close it. */
    const u32 no = rf_answer_step(slip_no, p);
    if (no != slip_no) {
      slip_no = (u8)no;
      sound(SOUND_MOVE);
    }
    if (p & confirm_button() && slip_no) {
      slip = 0;
      sound(SOUND_BACK);
    } else if (p & confirm_button()) {
      const gate_t *g = deposit_of(cursor);
      if (board_disc()) {
        u16 *have = box_slot(g->what);
        if (have) *have = (u16)(*have - g->n);
      } else {
        deposit_pay(g->what, g->n);
      }
      buy();
      slip = 0;
    } else if (p & back_button()) {
      slip = 0;
      sound(SOUND_BACK);
    }
    return;
  }
  if (p & RF_BUTTON_SELECT) {
    list_open();
    return;
  }
  move(p);
  zoom_input(p);
  if (p & confirm_button()) {
    if (cursor == NONE) {
      sound(SOUND_REFUSED);
      return;
    }
    const u32 cost = perks[cursor].cost;
    if (!open_to_buy(cursor) || !for_sale(cursor) || guild_balance() < cost || !gates_met(cursor)) {
      sound(SOUND_REFUSED);
      return;
    }
    if (deposit_of(cursor)) {
      slip = slip_no = 1; /* its deposit asked first */
      return;
    }
    buy();
  } else if (p & RF_BUTTON_TRIANGLE) {
    if (cursor == NONE || !at_edge(cursor)) {
      sound(SOUND_REFUSED);
      return;
    }
    set_owned(cursor, 0);
    refund_points(perks[cursor].cost); /* what it cost; a deposit stays paid */
    sound(SOUND_REFUNDED);
  }
}

/* Each frame she talks, in place of her talk: what the talk returns. */
static s32 step(void) {
  seen = now;
  const u32 p = pressed;
  pressed = 0;
  u8 *hud = *rf_town_hud;
  if (p & back_button() && !(view == TREE && (slip || listing))) return TALK_END;
  int opened = 0;
  if (view == GREET && p & confirm_button()) {
    view = board_disc() ? BOARD : TREE;
    opened = 1;
  } else if (view == BOARD && board_input(p)) {
    view = TREE;
    opened = 1;
  } else if (view == TREE) {
    fog_step();
    extent();
    tree_input(p);
    if (!slip && !listing) steer();
  }
  if (opened && view == TREE) {
    /* The cursor on the chosen perk, or the Guild Hall's. */
    fog_open();
    extent();
    if (cursor == NONE) cursor = ROOT;
    cur_x = perks[cursor].x << SUB, cur_y = perks[cursor].y << SUB;
  }
  if (!hud) return TALK_ON;
  if (view == TREE) {
    tree(hud, opened);
  } else if (view == BOARD) {
    board(hud);
  } else {
    greeting();
    /* Progress -1: the whole text at once, not typed out. */
    rf_call8(rf_show_message, (u32)hud, (u32)text, (u32)-1, 0, 0, 0, 0, 0);
  }
  return TALK_ON;
}

/* The menu hook's calls: the Felyne's talk, the map draw's has_map, and the reaction handlers'
 * has_skill calls. */
static void call(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  /* First: its rate check needs a rate even when another feature took the call. */
  if (apothecary_call(m)) return;
  if (save) bulldrome_call(m); /* changes the hit, never takes the call */
  if (m->handled || !save) return;
  if (gathering_call(arg)) return;
  if (surveys_call(m)) return;
  tools_pouch_call(m);
  if (kits_call(m)) return;
  const u32 site = (u32)rf_perks_site;
  if (charts_call(m, site)) return;
  if (monster_hud_call(m)) return;
  if (m->site >= site + 2 && m->site < site + 2 + NERVE_CALLS) {
    /* An owned Nerve perk answers for its monster: 1 is the skill that blocks the effect. */
    u8 *hunter = (u8 *)m->args[0];
    u8 *monster = hunter ? *(u8 **)(hunter + HUNTER_TARGET) : 0;
    if (monster && nerve_covers(monster[UNIT_TYPE])) {
      m->result = 1;
      m->handled = 1;
    }
    return;
  }
  if (carves_rewards_call(m)) return;
  if (fortune_call(m)) return;
  if (tactician_items_call(m)) return;
  if (tactician_moves_call(m)) return;
  if (tactician_gear_call(m)) return;
  if (motion_call(m)) return;
  if (sprint_call(m)) return;
  if (starter_call(m)) return;
  if (bare_isle_call(m)) return;
  felyne_call(m);
  if (acclimation_call(m)) return;
  if (mithridatism_call(m)) return;
  if (climate_call(m)) return;
  if (m->site != site || m->game != rf_chat_talk) return;
  u8 *t = (u8 *)m->args[0];
  if (open && t[TALK_NPC] == FELYNE && t[TALK_STEP] == 1) {
    m->result = step();
    m->handled = 1;
    if (m->result != TALK_ON) open = 0;
    return;
  }
  const u32 *a = m->args;
  m->result = (s32)rf_call8(rf_chat_talk, a[0], a[1], a[2], a[3], 0, 0, 0, 0);
  m->handled = 1;
  if (t[TALK_NPC] != FELYNE || t[TALK_STEP] != 1 || m->result != TALK_ON) return;
  open = 1;
  seen = now;
  pressed = 0;
  view = GREET;
  slip = 0;
  swallow = 1;
}

static void felyne_tables(void); /* blob/perks-felyne.c */
static void pad(u8 *ctrl) {
  now++;
  felyne_tables();
  /* The talk went without her ending it (a load, say): let go. */
  if (open && now - seen > 2) open = 0;
  const u16 buttons = (u16) * (u32 *)(ctrl + CTRL_BUTTONS);
  if (open) {
    pressed |= buttons & ~held;
    swallow = 1;
    stick_x = ctrl[CTRL_STICK_X], stick_y = ctrl[CTRL_STICK_Y];
  } else {
    stick_x = stick_y = 128;
  }
  held = buttons;
  /* Held until every button is up, so the one that ended the talk doesn't reach the hunter. */
  if (swallow && !buttons && !open) swallow = 0;
  lock_pad(*rf_pad, swallow);
}

void rf_perks_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  data = rf_save_data();
  tools_pouch_init(reason, s);
  open = 0;
  monster_hud_init();
  vitals_init();
  rf_on(RF_HOOK_MENU, call);
  rf_on(RF_HOOK_PAD, pad);
  gathering_init();
  tactician_moves_init();
  fortune_init();
  bulldrome_init();
  gone_refund();
  count_points();
  tactician_gear_init();
  motion_init();
  calm_init();
  starter_init();
  apothecary_init();
  stun_init();
  felyne_init();
  rf_on(RF_HOOK_REWARDS, gates_rewards);
  spoils_init();
  kits_init(reason, s);
}
