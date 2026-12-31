/*
 * Guild perks' gathering track (setting guild.perks): Master Surveyor and the
 * Forager tree, found by name in the chart (`perks-chart.h`).
 *
 * - Master Surveyor: a point that runs out is refilled once each quest. The
 *   quest frame hook watches the current area's nodes (its kind, count and
 *   table); a count that just reached 0 is put back to the count it had when
 *   first seen, and only once for that node. It covers mining and bug points
 *   too, as the perk does.
 * - The Forager tree, hand gathers only: Bone Picker (bone piles), Honey
 *   Hands (honey and berry points) and Green Thumb (every hand point) put one
 *   more gather back when the node runs out, once for that node. The node's
 *   kind (+0x14, 0 is hand) and its weighted item table say whether a point
 *   is a bone, honey or berry one. Bulldrome's Truffle Snout does the same
 *   for a mushroom point: one whose likeliest item is a mushroom, as the
 *   gather cue's icon shows it. The tracked nodes are cleared on each quest
 *   load and quest end, so a failed or abandoned quest starts fresh.
 * - Keen Eye and Forager's Luck bias the hand gather's roll: its call is
 *   hook 8's site, and the blob doubles rare entries' chances in the node's
 *   table ({u16 chance, u16 item}, ending 0xFFFF) for the game's own roll,
 *   then puts them back. Keen Eye touches herb and mushroom entries only.
 *
 * What it found (EU; JP (FUC) is the same code lower down; every address is
 * found by signature on both, src/patches/perks-gathering.ts):
 * - The hand gather completes in game_task 0x09AAAA40: it takes the first
 *   node the hunter stands in of those `get_area_nodes(quest, hunter + 0x29A)` (0x08869570), rolls its
 *   item with `roll(quest, index)` (0x08870AC4) and counts it down at node
 *   +0x12 (u16 gathers left; 0xFF endless), the pacing count at +0x16.
 * - A node is 24 bytes: x, y, z, radius; item table index at +0x10 (low 15
 *   bits); gathers at +0x12; kind at +0x14 (0 hand, 3 mine, 4 bug); second
 *   count at +0x16. Lists end at x == -1.0.
 * - `table(quest, index)` (0x08869750, called from the roll at +8) returns
 *   the node's weighted table. The picker sums the chances and takes the
 *   RNG's value modulo their sum (0x0887265C), so doubling a chance raises
 *   its odds; the blob doubles only entries at 20% or less (the rare ones),
 *   and restores them after the game's pick.
 * - The quest object is the global at 0x08A62C7C; the HUD object's hunter
 *   is at +0x530.
 *
 * Forager (quicker hand gathering) is left out: its timer does not free the
 * hunter sooner, and no mid-gather savestate proved an animation speed to
 * change. The surveys are left out too: marking nodes on the minimap needs
 * the map's runtime transform and draw, which this track could not prove.
 */
#include "rf.h"

/* Found per disc (src/patches/perks-gathering.ts). */
extern const u8 rf_perks_gathering_site[]; /* the hand roll's call's site */
extern const u8 rf_perks_gathering[] __attribute__((weak)); /* 1 when found, else 0 */
extern const u8 rf_gathering_nodes[];      /* get_area_nodes(quest, stage) */
extern const u8 rf_gathering_table[];      /* weight table(quest, index) */
extern u8 *const rf_gathering_quest[];     /* the global holding the quest object */
void kits_gathered(void);                 /* perks-kits.c: the gates' gather count */

#define NODE_INDEX 0x10

/* A chance at or below this is a rare find, and doubled by the luck perks. */
#define RARE 20
/* The most entries a table is expected to have, and the most nodes tracked. */
#define MAX_TABLE 24
#define MAX_NODES 96

/* Bone piles: Sm Bone Husk, Lg Bone Husk, Mystery Bone, Unknown Skull, Bone. */
static const u16 bone_items[] = {94, 95, 289, 290, 292};
/* Honey and berry points: Honey, Huskberry, Needleberry, Bomberry, Tropical Berry. */
static const u16 berry_items[] = {93, 161, 190, 191, 192};
/* Mushrooms: Truffle Snout's points, by their likeliest item. */
static const u16 mushroom_items[] = {175, 176, 177, 178, 179,  180,  181,  182,  183,  184,
                                     1191, 1193, 1195, 1196, 1197, 1198, 1199, 1200};
/* Herbs and mushrooms the rare finds are: Keen Eye's entries. */
static const u16 herb_items[] = {162, 163, 164, 165, 167, 173, 175, 176, 177, 178,
                                 179, 180, 181, 182, 183, 184, 318, 1193, 1195, 1196};

/* A node watched this quest: its first count, the last seen, and what was done. */
typedef struct {
  u8 *node;
  u16 start, prev;
  u8 refilled, extra;
} track_t;

static track_t tracking[MAX_NODES];
static u32 tracked;

static int gathering_same(const char *a, const char *b) {
  while (*a && *a == *b) a++, b++;
  return *a == *b;
}
static int in_list(u16 item, const u16 *list, u32 n) {
  for (u32 k = 0; k < n; k++) {
    if (list[k] == item) return 1;
  }
  return 0;
}
/* Whether the node's table holds any of `list`. */
static int table_has(u16 *table, const u16 *list, u32 n) {
  if (!table) return 0;
  for (u32 e = 0; e < MAX_TABLE && table[e * 2] != 0xffff; e++) {
    if (in_list(table[e * 2 + 1], list, n)) return 1;
  }
  return 0;
}
/* The node's weighted table, through the game's own resolver. */
static u16 *node_table(u8 *quest, u8 *node) {
  const u32 index = *(u16 *)(node + NODE_INDEX) & 0x7fff;
  return ((u16 * (*)(u8 *, u32)) rf_gathering_table)(quest, index);
}
/* The table's likeliest item, or 0. */
static u16 likeliest(const u16 *table) {
  u16 best = 0, chance = 0;
  if (!table) return 0;
  for (u32 e = 0; e < MAX_TABLE && table[e * 2] != 0xffff; e++) {
    if (table[e * 2] > chance) chance = table[e * 2], best = table[e * 2 + 1];
  }
  return best;
}
/* Whether this hand point gives one more gather for an owned Forager perk, or Truffle Snout. */
static int extra_gather(u8 *quest, u8 *node) {
  if (*(u16 *)(node + NODE_KIND) != NODE_HAND) return 0;
  if (OWNED("Green Thumb")) return 1;
  const int truffle = OWNED("Truffle Snout");
  if (!OWNED("Bone Picker") && !OWNED("Honey Hands") && !truffle) return 0;
  u16 *table = node_table(quest, node);
  if (truffle && in_list(likeliest(table), mushroom_items, sizeof mushroom_items / 2)) return 1;
  if (OWNED("Bone Picker") && table_has(table, bone_items, sizeof bone_items / 2)) {
    return 1;
  }
  if (OWNED("Honey Hands") && table_has(table, berry_items, sizeof berry_items / 2)) {
    return 1;
  }
  return 0;
}

static track_t *tracked_node(u8 *node) {
  for (u32 k = 0; k < tracked; k++) {
    if (tracking[k].node == node) return &tracking[k];
  }
  if (tracked >= MAX_NODES) return 0;
  track_t *t = &tracking[tracked++];
  t->node = node;
  t->start = t->prev = *(u16 *)(node + NODE_COUNT);
  t->refilled = t->extra = 0;
  return t;
}

/*
 * The current area's nodes, each frame: a count that just reached 0 is
 * refilled (Master Surveyor) or given its extra gather (the Forager tree),
 * once for that node. A count that went up resets the node's tracking.
 */
static void gather_frame(u8 *hud) {
  if (!(u32)rf_perks_gathering || !hud) return;
  u8 *hunter = *(u8 **)(hud + HUD_HUNTER);
  u8 *quest = *rf_gathering_quest;
  if (!hunter || !quest) return;
  u8 *node = ((u8 * (*)(u8 *, u32)) rf_gathering_nodes)(quest, *(u16 *)(hunter + UNIT_AREA));
  if (!node) return;
  const int master = OWNED("Master Surveyor");
  for (; *(u32 *)node != NODE_END; node += NODE_BYTES) {
    track_t *t = tracked_node(node);
    if (!t) continue;
    u16 *count = (u16 *)(node + NODE_COUNT);
    const u16 now = *count;
    if (now > t->prev) {
      t->start = now;
      t->refilled = t->extra = 0;
    } else if (now < t->prev && now == 0) {
      if (master && !t->refilled && t->start && t->start != 0xff) {
        *count = t->start;
        t->refilled = 1;
      } else if (!t->extra && extra_gather(quest, node)) {
        *count = 1;
        t->extra = 1;
      }
    }
    t->prev = *count;
  }
}

/* A quest ended or a new one is loading: the next one's counts are fresh, however the last ended. */
static void reset(u8 *arg) {
  (void)arg;
  /* An emergency's second hunt is the same quest: its points stay tracked. */
  if (rf_emergency_holding && rf_emergency_holding()) return;
  tracked = 0;
}

/* Keen Eye and Forager's Luck: double the table's rare chances, roll, restore. */
int gathering_call(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (!(u32)rf_perks_gathering) return 0;
  if ((u32)rf_perks_gathering_site == 0xffff || m->site != (u32)rf_perks_gathering_site) return 0;
  kits_gathered();
  const int luck = OWNED("Forager's Luck");
  const int keen = OWNED("Keen Eye");
  if (!luck && !keen) return 0;

  u8 *quest = (u8 *)m->args[0];
  const u32 index = m->args[1];
  u16 *table = ((u16 * (*)(u8 *, u32)) rf_gathering_table)(quest, index);
  u16 old[MAX_TABLE];
  u32 where[MAX_TABLE];
  u32 n = 0;
  if (table) {
    for (u32 e = 0; e < MAX_TABLE && table[e * 2] != 0xffff; e++) {
      const u16 chance = table[e * 2];
      const u16 item = table[e * 2 + 1];
      const int rare = chance <= RARE && (luck || (keen && in_list(item, herb_items,
                                                                  sizeof herb_items / 2)));
      if (!rare) continue;
      old[n] = chance;
      where[n] = e;
      n++;
      table[e * 2] = (u16)(chance * 2);
    }
  }
  const u32 item = ((u32 (*)(u8 *, u32))(void *)m->game)(quest, index);
  for (u32 k = 0; k < n; k++) table[where[k] * 2] = old[k];
  m->result = (s32)item;
  m->handled = 1;
  return 1;
}

/*
 * Gather spot cue: while the hunter stands in a gathering, mining, bug or
 * fishing spot, its icon (by hand the point's likeliest item, a Bone for a bone pile; an Iron
 * Pickaxe, a Net or a Worm) and the
 * button that gathers there float above the hunter's head on a hexagon like
 * the item pouch's, the button (the HUD's own sprite, shrunk) over the icon's
 * lower right. That's ○ by hand; at a mining or bug point or a fishing spot
 * it's ○ with Easier gathering and □ (the tool or bait in hand) without, and
 * it's left out when no tool (a kit's too) or bait is carried. It shows only
 * while the hunter is in an action the game takes a gather from (below). Of
 * the points the hunter stands in, the game takes the first in the list: that
 * one shows if it has gathers left, else a fishing spot does. A point's test
 * is the game's (game_task
 * 0x09AAAA40): the hunter's position at +0x200/+0x204/+0x208 against the
 * node's x, y, z and radius, height within y - 200 <= h < y + 100, flat
 * distance within the radius. A fishing spot's is the game's own zone test.
 * The head's place on screen is
 * the game's own projection (damage numbers').
 */
static u32 surveys_mul(u32 a, u32 b);
static u32 surveys_sub(u32 a, u32 b);
static u32 surveys_add(u32 a, u32 b);
static int surveys_lt(u32 a, u32 b);
static s32 surveys_int(u32 a);
/* Damage numbers' finds, the camera and its projection; weak, 0 on a disc where they weren't found. */
extern u8 *const rf_camera[] __attribute__((weak));
extern const u8 rf_project[] __attribute__((weak));
/* The HUD's stretched sprite, the Vitals track's find (perks-vitals.c): 0 where Vitals is left out,
 * and the cue is then the bare icon, without the hexagon and button. */
extern const u8 rf_perks_vitals_hud_sprite[] __attribute__((weak)); /* sprite(hud, x, y, w, h, sprite) */
/* The hexagon's art is on the HUD sheet (src/patches/gather-cue-art.ts), weak: 0 where it isn't. */
extern const u8 rf_gathering_cue_art[] __attribute__((weak));
extern const u8 rf_perks_vitals_hud_sprites[]; /* the table `sprite` indexes */
/* The same sheet's sprite with a colour and alpha, as the item icon draws (src/patches/hud-text.ts):
 * sprite(hud, x, y, w, h, r, g, b, [sp] alpha, [sp] sprite). Weak: 0 where it wasn't found, and
 * the hexagon and button are drawn opaque. */
extern const u8 rf_hud_sprite_rgba[] __attribute__((weak));
/* The stage's action-zone test, weak: 0 where it wasn't found (no fishing cue), and the global
 * holding the stage manager it asks, which it follows without a null check. */
extern const u8 rf_fishing_zone[] __attribute__((weak));
extern const u32 rf_fishing_stage[] __attribute__((weak));
/* game_task.ovl's load address: the zone test lives in it, and the HUD also draws without it. */
extern const u8 rf_gathering_game_task[];
/* Easier gathering's first ○ call (gather.c), weak: 0 where it's left out, and only □ with the tool
 * or bait in hand mines, nets or fishes. */
extern const u8 rf_gather_site[] __attribute__((weak));
/* perks-kits.c, further down perks.c. */
static int kits_found(void);
static int kits_in_pouch(u8 *s, int net);
static u32 kits_tool(int net);
static int kits_has_bait(u8 *s, int frog);

#define CUE_BELOW 0x43480000u /* 200.0 */
#define CUE_ABOVE 0x42c80000u /* 100.0 */
#define CUE_HEAD 0x43520000u  /* 210.0: above the feet, just over the head */
#define CUE_GAUGES_HIDDEN 2
/* The cue's alpha: see-through, so it doesn't hide a monster behind the hunter's head. */
#define CUE_ALPHA 0xa0
#define CUE_BACK 30          /* the hexagon behind the icon */
#define CUE_STRIPS 5
#define CUE_STRIP (CUE_BACK / CUE_STRIPS)
#define CUE_BACK_SPRITE 36   /* without the art: the item pouch's hexagon, shrunk from its 40 */
#define CUE_ICON 22          /* the item icon */
#define CUE_BUTTON 10        /* the button, shrunk from its 16 */
#define CUE_OVERLAP 8        /* how far the button sits over the icon's right edge */
#define CUE_CIRCLE_SPRITE 50 /* the HUD's button sprites: 50 ○, 51 ×, 52 △, 53 □ */
#define CUE_SQUARE_SPRITE 53
#define CUE_ITEM_HAND 163 /* Herb: a hand point without a table */
#define CUE_ITEM_BONE 292 /* Bone: a bone pile's */
#define CUE_ITEM_MINE 145 /* Iron Pickaxe */
#define CUE_ITEM_BUG 149  /* Bugnet */
#define CUE_ITEM_FISH 137 /* Worm */

/* The sheathed (group 0) actions whose handlers in the game's dispatcher (game_task 0x09A9A8E0)
 * run the field input that starts a gather (0x09AA6D70, through 0x09AA5170 or 0x09AA9148): standing,
 * running and the like, not gathering, carving, rolling or being knocked about. */
static const u8 cue_actions[] = {0,  1,  3,  7,  8,  18, 19, 26, 29, 31,  32,
                                 34, 36, 44, 59, 61, 63, 69, 70, 73, 116, 118};

/* A hand point's icon: its likeliest item's (Dung for a dung pile, Stone or Whetstone for a rock),
 * a Bone for any bone pile, the Herb without a table. */
static u32 cue_hand_item(u16 *table) {
  const u16 best = likeliest(table);
  if (in_list(best, bone_items, sizeof bone_items / 2)) return CUE_ITEM_BONE;
  return best ? best : CUE_ITEM_HAND;
}

static int cue_ready(const u8 *hunter) {
  if (hunter[UNIT_ACTION_GROUP]) return 0;
  for (u32 k = 0; k < sizeof cue_actions; k++) {
    if (hunter[UNIT_ACTION] == cue_actions[k]) return 1;
  }
  return 0;
}

/* The point the game would take: the first the hunter stands in, if it has gathers left; else 0. */
static u8 *cue_node(u8 *hunter, u8 *quest) {
  u8 *node = ((u8 * (*)(u8 *, u32)) rf_gathering_nodes)(quest, *(u16 *)(hunter + UNIT_AREA));
  if (!node) return 0;
  const u32 hx = *(u32 *)(hunter + UNIT_X), hy = *(u32 *)(hunter + UNIT_Y),
            hz = *(u32 *)(hunter + UNIT_Z);
  for (; *(u32 *)node != NODE_END; node += NODE_BYTES) {
    const u32 ny = *(u32 *)(node + 4);
    if (surveys_lt(hy, surveys_sub(ny, CUE_BELOW)) || !surveys_lt(hy, surveys_add(ny, CUE_ABOVE))) {
      continue;
    }
    const u32 dx = surveys_sub(hx, *(u32 *)node), dz = surveys_sub(hz, *(u32 *)(node + 8));
    const u32 r = *(u32 *)(node + 12);
    if (surveys_lt(surveys_mul(r, r), surveys_add(surveys_mul(dx, dx), surveys_mul(dz, dz)))) {
      continue;
    }
    return *(u16 *)(node + NODE_COUNT) ? node : 0;
  }
  return 0;
}

static u32 cue_screen[4] __attribute__((aligned(16)));
static u32 cue_head[4] __attribute__((aligned(16)));

/* Where the hunter's head shows on screen, over the stretched scene; 0 off it. */
static int cue_project(u8 *hunter, s32 *x, s32 *y) {
  if (!rf_camera || !rf_project) return 0;
  u8 *camera = *rf_camera;
  if (!camera) return 0;
  cue_head[0] = *(u32 *)(hunter + UNIT_X);
  cue_head[1] = surveys_add(*(u32 *)(hunter + UNIT_Y), CUE_HEAD);
  cue_head[2] = *(u32 *)(hunter + UNIT_Z);
  cue_head[3] = 0x3f800000u;
  if (rf_ratio_hold) rf_ratio_hold();
  ((void (*)(u8 *, u32 *, const u32 *))rf_project)(camera, cue_screen, cue_head);
  if (rf_ratio_done) rf_ratio_done();
  if ((cue_screen[3] >> 31) || !(cue_screen[3] & 0x7fffffff) || (cue_screen[2] >> 31)) return 0;
  /* In sixteenths of a pixel; the caller smooths them. */
  *x = surveys_int(surveys_mul(cue_screen[0], 0x41800000u));
  *y = surveys_int(surveys_mul(cue_screen[1], 0x41800000u));
  if (*x < 16 * 16 || *x > 464 * 16 || *y < 16 * 16 || *y > 256 * 16) return 0;
  return 1;
}

static u32 cue_zone_pos[4] __attribute__((aligned(16)));

/* Whether the hunter stands in a fishing spot, by the game's own zone test. */
static int cue_fishing(u8 *hunter) {
  if (!rf_fishing_zone || !rf_fishing_stage) return 0;
  /* The manager, its object and the object's vtable, as the test follows them. */
  const u32 *manager = (const u32 *)rf_fishing_stage[0];
  if (!manager || !manager[0] || !*(const u32 *)manager[0]) return 0;
  u16 aux = 0;
  u8 byte = 0;
  const u32 zone = ((u32(*)(u8 *, u32 *, u16 *, u8 *))rf_fishing_zone)(hunter, cue_zone_pos, &aux, &byte);
  return (zone & 0xffff) == ZONE_FISHING;
}

/* The cue's smoothed screen place (cue_s*, in sixteenths of a pixel), the pixel it's drawn at
 * (cue_d*), and whether it was drawn this frame, so the next one smooths on from it. */
static s32 cue_sx, cue_sy, cue_dx, cue_dy;
static int cue_shown;

static int cue_game_task_loaded(void) {
  const u32 *name = (const u32 *)(rf_gathering_game_task + 0x20);
  return name[0] == 0x656d6167 && name[1] == 0x7361745f; /* "game_tas" */
}

/* The hexagon's strips on the HUD sheet, top to bottom, as sprite records in the table's 12-byte
 * format (gather-cue-art.ts's places). */
#define CUE_RECORD(u, v) {u, v, CUE_BACK, CUE_STRIP, 0x8001, 0}
static const struct {
  u16 u, v, w, h, texture, set;
} __attribute__((aligned(4))) cue_strips[CUE_STRIPS] = {
    CUE_RECORD(31, 151), CUE_RECORD(9, 159), CUE_RECORD(41, 159),
    CUE_RECORD(1, 201),  CUE_RECORD(33, 201),
};

/* A sprite of the HUD sheet, faded to the cue's alpha where the routine for it was found. */
static void cue_sprite(u8 *hud, s32 x, s32 y, u32 w, u32 h, u32 sprite) {
  if ((u32)rf_hud_sprite_rgba) {
    rf_call10(rf_hud_sprite_rgba, (u32)hud, (u32)x, (u32)y, w, h, 255, 255, 255, CUE_ALPHA, sprite);
  } else {
    rf_call8(rf_perks_vitals_hud_sprite, (u32)hud, (u32)x, (u32)y, w, h, sprite, 0, 0);
  }
}

/* The hexagon, its foot at x, y. */
static void cue_back(u8 *hud, s32 x, s32 y) {
  if (!rf_gathering_cue_art) {
    cue_sprite(hud, x - CUE_BACK / 2, y - CUE_BACK, CUE_BACK, CUE_BACK, CUE_BACK_SPRITE);
    return;
  }
  for (u32 k = 0; k < CUE_STRIPS; k++) {
    /* The index the routine turns into the record: index × 12 wraps to its offset. */
    const u32 sprite =
        (((u32)&cue_strips[k] - (u32)rf_perks_vitals_hud_sprites) >> 2) * 0xaaaaaaabu;
    cue_sprite(hud, x - CUE_BACK / 2, y - CUE_BACK + (s32)k * CUE_STRIP, CUE_BACK, CUE_STRIP,
               sprite);
  }
}

/* The button that gathers at the spot, or 0 when nothing there would. */
static u32 cue_button(u32 kind, int fishing) {
  const int easy = (u32)rf_gather_site != 0;
  if (fishing) {
    /* Easier gathering never casts with a Frog. */
    if (!kits_has_bait(save, !easy)) return 0;
  } else if (kind == NODE_MINE || kind == NODE_BUG) {
    const int net = kind == NODE_BUG;
    if (!kits_in_pouch(save, net) && !(kits_found() && kits_tool(net))) return 0;
  } else {
    return CUE_CIRCLE_SPRITE;
  }
  return easy ? CUE_CIRCLE_SPRITE : CUE_SQUARE_SPRITE;
}

/* Whether the cue is drawn: the disc's choice, off 0 or on 1, + 1 (hud.gatherIcon), until the
 * START menu's setting is changed. */
extern const u8 rf_gathering_cue_mode[] __attribute__((weak));
__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

static u32 cue_chosen(void) {
  const struct rf_save_data *d = rf_save_data();
  const u32 c = d ? d->gather_icon : 0;
  return c && c <= 2 ? c - 1 : (u32)rf_gathering_cue_mode != 1;
}

static void cue_choose(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < 2) d->gather_icon = (u8)(choice + 1);
}

static const char *const cue_choices[2] = {"OFF", "ON"};
static const struct rf_setting cue_setting = {
    "Gathering icon",
    "The icon over your head\nwhere you can gather,\nmine, catch bugs or fish.",
    cue_choices,
    2,
    cue_chosen,
    cue_choose,
    RF_GROUP_HUD,
    .kind = RF_ROW_SWITCH,
};

static void gather_cue_draw(u8 *hud, int was_shown);

static void gather_cue(u8 *hud) {
  const int was = cue_shown;
  cue_shown = 0;
  if (cue_chosen()) gather_cue_draw(hud, was);
}

static void gather_cue_draw(u8 *hud, int was_shown) {
  if (!(u32)rf_perks_gathering || !hud || !cue_game_task_loaded()) return;
  if (*(u32 *)(hud + HUD_FLAGS) & CUE_GAUGES_HIDDEN) return;
  u8 *hunter = *(u8 **)(hud + HUD_HUNTER);
  u8 *quest = *rf_gathering_quest;
  if (!hunter || !quest || !cue_ready(hunter)) return;
  u8 *node = cue_node(hunter, quest);
  if (node && *(u16 *)(node + NODE_KIND) == NODE_HAND && (*(u32 *)(hunter + HUNTER_STATE) & HUNTER_NO_GATHER)) {
    return;
  }
  const int fishing = !node && cue_fishing(hunter);
  if (!node && !fishing) return;
  const u16 kind = node ? *(u16 *)(node + NODE_KIND) : 0;
  const u32 button = cue_button(kind, fishing);
  /* With a carve in reach the game's ○ carves, before any gathering (src/patches/carve.ts). */
  if (button == CUE_CIRCLE_SPRITE && rf_carve_in_reach(hunter)) return;
  s32 x, y;
  if (!cue_project(hunter, &x, &y)) return;
  /* The hunter's place steps from frame to frame, so the cue follows it a half step behind, in
   * sixteenths of a pixel, and starts on the spot when it appears or jumps (a new area, a camera cut). */
  {
    const s32 tx = x, ty = y, jx = tx - cue_sx, jy = ty - cue_sy;
    if (!was_shown || jx > 640 || jx < -640 || jy > 640 || jy < -640) {
      cue_sx = tx;
      cue_sy = ty;
    } else {
      cue_sx += jx / 2;
      cue_sy += jy / 2;
    }
    /* The pixels it's drawn at only change once the smoothed place is a clear pixel and a half away,
     * so it doesn't shuffle a pixel to and fro when it's nearly still. */
    if (!was_shown || cue_sx - cue_dx * 16 > 24 || cue_sx - cue_dx * 16 < -24) cue_dx = (cue_sx + 8) / 16;
    if (!was_shown || cue_sy - cue_dy * 16 > 24 || cue_sy - cue_dy * 16 < -24) cue_dy = (cue_sy + 8) / 16;
    cue_shown = 1;
    x = cue_dx;
    y = cue_dy;
  }
  const u32 item = fishing ? CUE_ITEM_FISH
                   : kind == NODE_MINE ? CUE_ITEM_MINE
                   : kind == NODE_BUG  ? CUE_ITEM_BUG
                       : node ? cue_hand_item(node_table(quest, node))
                              : CUE_ITEM_HAND;
  /* The icon sits in the middle of the hexagon, whose foot is over the head. */
  const s32 inset = (CUE_BACK - CUE_ICON) / 2;
  const s32 left = x - CUE_ICON / 2, bottom = y - inset;
  /* All sprites: a squashed screen ratio squashes them towards their own spot. */
  if (rf_ratio_about) rf_ratio_about(x, y);
  if ((u32)rf_perks_vitals_hud_sprite) cue_back(hud, x, y);
  rf_call8(rf_item_icon, (u32)hud, item, (u32)left, (u32)(bottom - CUE_ICON), CUE_ICON, CUE_ICON, 0,
           CUE_ALPHA);
  if ((u32)rf_perks_vitals_hud_sprite && button) {
    cue_sprite(hud, left + CUE_ICON - CUE_OVERLAP, bottom - CUE_BUTTON + 1, CUE_BUTTON, CUE_BUTTON,
               button);
  }
  if (rf_ratio_done) rf_ratio_done();
}

/* The gathering perks, while this disc's code was found. */
static int gathering_built(u32 p) {
  if (!(u32)rf_perks_gathering) return 0;
  const char *name = perks[p].name;
  return gathering_same(name, "Master Surveyor") || gathering_same(name, "Keen Eye") || gathering_same(name, "Bone Picker") ||
         gathering_same(name, "Honey Hands") || gathering_same(name, "Green Thumb") ||
         gathering_same(name, "Forager's Luck") || gathering_same(name, "Truffle Snout");
}

static void gathering_init(void) {
  if (!(u32)rf_perks_gathering) return;
  rf_on(RF_HOOK_QUEST_FRAME, gather_frame);
  rf_on(RF_HOOK_QUEST_LOAD, reset);
  rf_on(RF_HOOK_REWARDS, reset);
  rf_on(RF_HOOK_HUD, gather_cue);
  /* Without the projection there's no cue to switch (cue_project). */
  if (rf_add_setting && rf_camera && rf_project) rf_add_setting(&cue_setting);
}
