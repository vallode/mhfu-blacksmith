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
 *   is a bone, honey or berry one.
 * - Keen Eye and Forager's Luck bias the hand gather's roll: its call is
 *   hook 8's site, and the blob doubles rare entries' chances in the node's
 *   table ({u16 chance, u16 item}, ending 0xFFFF) for the game's own roll,
 *   then puts them back. Keen Eye touches herb and mushroom entries only.
 *
 * What it found (EU; JP (FUC) is the same code lower down; every address is
 * found by signature on both, src/patches/perks-gathering.ts):
 * - The hand gather completes in game_task 0x09AAAA40: it finds the nearest
 *   node with `get_area_nodes(quest, hunter + 0x29A)` (0x08869570), rolls its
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
extern const u8 rf_perks_gathering[];      /* 1 when found, else 0 */
extern const u8 rf_gathering_nodes[];      /* get_area_nodes(quest, stage) */
extern const u8 rf_gathering_table[];      /* weight table(quest, index) */
extern u8 *const rf_gathering_quest[];     /* the global holding the quest object */
void kits_gathered(void);                 /* perks-kits.c: the gates' gather count */

#define HUD_HUNTER 0x530
#define HUNTER_AREA 0x29a
#define NODE_STRIDE 24
#define NODE_INDEX 0x10
#define NODE_COUNT 0x12
#define NODE_KIND 0x14
#define NODE_END 0xbf800000u /* x == -1.0 */
#define KIND_HAND 0

/* A chance at or below this is a rare find, and doubled by the luck perks. */
#define RARE 20
/* The most entries a table is expected to have, and the most nodes tracked. */
#define MAX_TABLE 24
#define MAX_NODES 96

/* Bone piles: Sm Bone Husk, Lg Bone Husk, Mystery Bone, Unknown Skull, Bone. */
static const u16 bone_items[] = {94, 95, 289, 290, 292};
/* Honey and berry points: Honey, Huskberry, Needleberry, Bomberry, Tropical Berry. */
static const u16 berry_items[] = {93, 161, 190, 191, 192};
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
/* Whether a perk in the chart, by name, is owned. */
static int gathering_owned(const char *name) {
  for (u32 p = 1; p < PERKS; p++) {
    if (gathering_same(perks[p].name, name)) return owned(p);
  }
  return 0;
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
/* Whether this hand point gives one more gather for an owned Forager perk. */
static int extra_gather(u8 *quest, u8 *node) {
  if (*(u16 *)(node + NODE_KIND) != KIND_HAND) return 0;
  if (gathering_owned("Green Thumb")) return 1;
  if (!gathering_owned("Bone Picker") && !gathering_owned("Honey Hands")) return 0;
  u16 *table = node_table(quest, node);
  if (gathering_owned("Bone Picker") && table_has(table, bone_items, sizeof bone_items / 2)) {
    return 1;
  }
  if (gathering_owned("Honey Hands") && table_has(table, berry_items, sizeof berry_items / 2)) {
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
 * once for that node. A count that went up is a new quest's setup.
 */
static void gather_frame(u8 *hud) {
  if (!(u32)rf_perks_gathering || !hud) return;
  u8 *hunter = *(u8 **)(hud + HUD_HUNTER);
  u8 *quest = *rf_gathering_quest;
  if (!hunter || !quest) return;
  u8 *node = ((u8 * (*)(u8 *, u32)) rf_gathering_nodes)(quest, *(u16 *)(hunter + HUNTER_AREA));
  if (!node) return;
  const int master = gathering_owned("Master Surveyor");
  for (; *(u32 *)node != NODE_END; node += NODE_STRIDE) {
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

/* The quest ended: the next one's counts are fresh. */
static void rewards(u8 *arg) {
  (void)arg;
  tracked = 0;
}

/* Keen Eye and Forager's Luck: double the table's rare chances, roll, restore. */
int gathering_call(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (!(u32)rf_perks_gathering) return 0;
  if ((u32)rf_perks_gathering_site == 0xffff || m->site != (u32)rf_perks_gathering_site) return 0;
  kits_gathered();
  const int luck = gathering_owned("Forager's Luck");
  const int keen = gathering_owned("Keen Eye");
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

/* The gathering perks, while this disc's code was found. */
static int gathering_built(u32 p) {
  if (!(u32)rf_perks_gathering) return 0;
  const char *name = perks[p].name;
  return gathering_same(name, "Master Surveyor") || gathering_same(name, "Keen Eye") || gathering_same(name, "Bone Picker") ||
         gathering_same(name, "Honey Hands") || gathering_same(name, "Green Thumb") ||
         gathering_same(name, "Forager's Luck");
}

static void gathering_init(void) {
  if (!(u32)rf_perks_gathering) return;
  rf_on(RF_HOOK_QUEST_FRAME, gather_frame);
  rf_on(RF_HOOK_REWARDS, rewards);
}
