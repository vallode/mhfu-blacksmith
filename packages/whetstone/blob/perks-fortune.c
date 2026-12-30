/*
 * Guild perks' fortune track (setting guild.perks): every "<Monster>
 * Fortune" and the four elders' Hoards, found by name in the chart
 * (`perks-chart.h`).
 *
 * - Fortune: its monster's rare rewards are twice as likely. The game's own
 *   picker rolls every carve and every capture/break reward; the blob takes
 *   the call before that roll, doubles the chance of the list's rarest
 *   entries in place, lets the game's picker run, then puts them back. That
 *   is the Keen Eye shape (`perks-gathering.c`), on monster lists.
 * - Hoard: one more main quest reward from the elder. The quest's main
 *   reward table (the 0x8000 entry of its reward-table array) is rolled once
 *   more with the game's picker, after the game has built the box, and the
 *   item goes in the first free quest slot (0 to 15). With those full,
 *   nothing is sent.
 *
 * What it found (EU; JP (FUC) is the same code at other addresses, every
 * address found by signature in `src/patches/perks-fortune.ts`):
 * - A carve spot is rolled by the EBOOT's carve function, called from one
 *   `game_task` `jal`: it finds the spot (EU 0x0886CEA8) and rolls the list
 *   its pointer number names (EU 0x0886D26C). The hook's call is the
 *   `game_task` one, where calls are free; it re-finds the spot to name the
 *   species and the carve list (pointer number, u16 at spot +0x10).
 * - The capture/break filler calls the same picker (EU 0x088725F4, with the
 *   amount slot in its delay slot); the list is (chance, item, amount) and
 *   the cap/break index table names its monster.
 * - The quest's reward tables are at `*(quest + 0x5C)`: 8 bytes an entry,
 *   kind at +0 (0x8000 main, 0xFFFF end) and the items' offset at +4, from
 *   `*(quest + 0x50)`. The per-quest slain and captured counts are u16 per
 *   emID at +0x29C and +0x350. The reward box is save +0x390, 16 quest slots
 *   then 16 capture/break ones. `RF_HOOK_REWARDS` runs after the build.
 * - "Rare" is the rare-drop-pity rule: a list's least chance entry and any
 *   within 1.25x of it, and only while that least chance is 20 or less.
 *   A one-entry list, or one whose cheapest reward is commoner, is left
 *   alone. Account Items don't count: they're the Guild's, turned in for
 *   Pokke Points, and on some bodies (Low Rank Daimyo Hermitaur's
 *   Carapaceon Brains) they'd take the perk from the monster's own parts.
 *
 * - The quest's rewards: once a monster an owned Fortune covers has been
 *   slain or captured in the quest, the quest frame doubles the rare
 *   entries of every one of the quest's reward lists in place, so whichever
 *   roll the game makes (its own walk, or Poogie's picker when Poogie's
 *   luck is on: they stack) sees them, Hoard's extra roll too. The rewards
 *   hook puts them back after; so does the first quest frame of a quest
 *   with no such monster, only where the list still holds the doubled
 *   chance and its item (the quest file may have been read again). The
 *   quest object is the `game_task` global the carve call loads (EU
 *   0x08A62C7C); its reward roll is EU 0x0886F894.
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/perks-fortune.ts). */
extern const u8 rf_perks_fortune[];                 /* 1 when found, else 0 */
extern const u8 rf_perks_fortune_site[];            /* its first call: the carve roll */
extern const u8 rf_perks_fortune_calls[];           /* how many: the carve, then capture/break */
extern const u8 rf_perks_fortune_find_spot[];       /* find_spot(quest, hunter) */
extern const u8 rf_perks_fortune_carve_pointers[] __attribute__((weak)); /* u32[1088]: a carve pointer number's list */
extern const u8 rf_perks_fortune_carve_species[] __attribute__((weak)); /* u8[1088]: its species */
extern const u8 rf_perks_fortune_cap_pointers[] __attribute__((weak)); /* u32[924]: a cap/break list's address */
extern const u8 rf_perks_fortune_cap_index[] __attribute__((weak)); /* the cap/break index entries (14 bytes) */
extern const u8 rf_perks_fortune_picker[];          /* the game's weighted picker */
extern u8 *const rf_perks_fortune_quest[] __attribute__((weak)); /* the global holding the quest object */

extern const u16 rf_perks_spoils_account[] __attribute__((weak)); /* the Account Items' IDs, then 0 */

/* A list entry's chance at or below this can be rare; the rare ones are within 1.25x of the least. */
#define FORTUNE_RARE_MAX 20
/* The longest list the rewards' tables have. */
#define FORTUNE_MAX_LIST 32
/* How much more likely a rare entry is made. */
#define FORTUNE_RARE_GAIN 2

/* A carve spot record. */
#define FORTUNE_SPOT_POINTER 0x10
#define FORTUNE_SPOT_KIND 0x14
#define FORTUNE_CARVE_SPOT 2
#define FORTUNE_CARVE_POINTERS 1088

/* The capture/break tables. */
#define FORTUNE_CAP_POINTERS 924
#define FORTUNE_CAP_ENTRY 14
#define FORTUNE_CAP_ENTRIES 1000
#define FORTUNE_CAP_END 0xff

/* The quest object, its reward tables and the save's reward box. */
#define FORTUNE_TABLE_END 0xffff
#define FORTUNE_TABLE_MAX 64
#define FORTUNE_SPECIES_MAX 128
#define FORTUNE_SLOTS 16

#define FORTUNE_LIST_END 0xffff
#define FORTUNE_ITEM_NONE 0xffff

/* The chance fields a list's rare entries were doubled from, to put back. */
typedef struct {
  u16 at[FORTUNE_MAX_LIST];
  u16 was[FORTUNE_MAX_LIST];
  u32 n;
} fortune_bias_t;

/* A Fortune perk: its monster's hunt counter, its name. */
static int fortune_is_fortune(u32 p) {
  const gate_t *g = &perks[p].gate[0];
  return p != ROOT && g->kind == G_MILESTONE && g->what >= CT_HUNT_BULLDROME &&
         g->what <= CT_HUNT_UKANLOS && in_track(p, FORTUNE);
}
/* A Hoard perk: one more main reward from its monster (the four elders). */
static int fortune_is_hoard(u32 p) {
  const gate_t *g = &perks[p].gate[0];
  return p != ROOT && g->kind == G_MILESTONE && g->what >= CT_HUNT_BULLDROME &&
         g->what <= CT_HUNT_UKANLOS && in_track(p, HOARD);
}
/* Whether an owned Fortune perk covers `species` (its subspecies too). */
static int fortune_covers(u32 species) {
  for (u32 p = track_first(FORTUNE); p; p = track_next[p]) {
    if (!fortune_is_fortune(p) || !owned(p)) continue;
    const u8 *row = hunt_species[perks[p].gate[0].what];
    for (u32 k = 0; k < HUNT_SPECIES; k++) {
      if (row[k] == species) return 1;
    }
  }
  return 0;
}

/* An Account Item: the Guild's, never the monster's rare part. */
static int fortune_account(u32 item) {
  const u16 *a = rf_perks_spoils_account;
  if (!(u32)a) return 0;
  while (*a && *a != item) a++;
  return *a != 0;
}

/* An entry's chance by the list's own, which an elite may have raised (elite.c): an elite has the same entries rare. */
static u32 fortune_own_chance(const u16 *entry) { return rf_elite_unraised ? rf_elite_unraised(entry) : *entry; }

/*
 * The list's rarest entries, their chances doubled in place: the least
 * chance and any within 1.25x of it, if that least is 20 or less. An Account
 * Item is neither the rarest nor doubled.
 */
static void fortune_bias(u16 *table, u32 stride, fortune_bias_t *b) {
  u32 least = FORTUNE_LIST_END;
  b->n = 0;
  for (u32 e = 0; e < FORTUNE_MAX_LIST && table[e * stride] != FORTUNE_LIST_END; e++) {
    const u32 chance = fortune_own_chance(&table[e * stride]);
    if (chance && chance < least && !fortune_account(table[e * stride + 1])) least = chance;
  }
  if (least == FORTUNE_LIST_END || least > FORTUNE_RARE_MAX) return;
  for (u32 e = 0; e < FORTUNE_MAX_LIST && table[e * stride] != FORTUNE_LIST_END; e++) {
    const u32 chance = fortune_own_chance(&table[e * stride]);
    if (!chance || chance * 4 > least * 5 || fortune_account(table[e * stride + 1])) continue;
    b->at[b->n] = (u16)e;
    b->was[b->n] = table[e * stride];
    b->n++;
    table[e * stride] = (u16)(table[e * stride] * FORTUNE_RARE_GAIN);
  }
}
static void fortune_unbias(u16 *table, u32 stride, const fortune_bias_t *b) {
  for (u32 k = 0; k < b->n; k++) table[b->at[k] * stride] = b->was[k];
}

/* The carve or capture/break list being rolled with its rare entries doubled; no bias, none. */
static struct {
  const u16 *list;
  u32 stride;
  const fortune_bias_t *bias;
} fortune_rolling;
/* `entry`'s chance before `b` doubled it, or 0 where it didn't. */
static u32 fortune_was(const u16 *entry, const u16 *list, u32 stride, const fortune_bias_t *b) {
  for (u32 k = 0; k < b->n; k++) {
    if (list + b->at[k] * stride == entry && *entry == (u16)(b->was[k] * FORTUNE_RARE_GAIN)) return b->was[k];
  }
  return 0;
}

/* A carve pointer number's list, or 0. */
static u16 *fortune_carve_list(u32 pointer) {
  const u32 base = (u32)rf_perks_fortune_carve_pointers;
  if (!base || pointer >= FORTUNE_CARVE_POINTERS) return 0;
  return (u16 *)*(const u32 *)(base + pointer * 4);
}

/* The monster a capture/break list belongs to, or 0. */
static u8 fortune_cap_species(const u16 *list) {
  const u32 pointers = (u32)rf_perks_fortune_cap_pointers;
  const u32 index = (u32)rf_perks_fortune_cap_index;
  if (!pointers || !index || !list) return 0;
  for (u32 n = 0; n < FORTUNE_CAP_POINTERS; n++) {
    if (*(const u32 *)(pointers + n * 4) != (u32)list) continue;
    for (u32 e = 0; e < FORTUNE_CAP_ENTRIES; e++) {
      const u32 at = index + e * FORTUNE_CAP_ENTRY;
      const u8 em = *(const u8 *)at;
      if (em == FORTUNE_CAP_END) return 0;
      for (u32 k = 0; k < 6; k++) {
        if (*(const u16 *)(at + 2 + k * 2) == n) return em;
      }
    }
    return 0;
  }
  return 0;
}

/* The quest's main reward list (kind 0x8000), or 0. */
static u16 *fortune_main_list(u8 *quest) {
  u8 *file = *(u8 **)(quest + QUEST_FILE);
  u8 *tables = *(u8 **)(quest + QUEST_REWARDS);
  if (!file || !tables) return 0;
  for (u32 e = 0; e < FORTUNE_TABLE_MAX; e++) {
    const u8 *entry = tables + e * REWARDS_BYTES;
    const u16 kind = *(const u16 *)entry;
    if (kind == FORTUNE_TABLE_END) return 0;
    if (kind == REWARDS_MAIN) return (u16 *)(file + *(const u32 *)(entry + REWARDS_ITEMS));
  }
  return 0;
}

/* Whether one of the row's monsters was slain or captured in this quest. */
static int fortune_was_hunted(u8 *quest, const u8 *row) {
  for (u32 k = 0; k < HUNT_SPECIES; k++) {
    const u8 em = row[k];
    if (!em || em >= FORTUNE_SPECIES_MAX) continue;
    if (*(const u16 *)(quest + QUEST_SLAIN + em * 2)) return 1;
    if (*(const u16 *)(quest + QUEST_CAPTURED + em * 2)) return 1;
  }
  return 0;
}

static int fortune_has(const u8 *row, u32 em) {
  for (u32 k = 0; k < HUNT_SPECIES; k++) {
    if (row[k] == em) return 1;
  }
  return 0;
}

/* The first empty quest slot, or -1 when all 16 are full. */
static int fortune_free_slot(void) {
  for (u32 slot = 0; slot < FORTUNE_SLOTS; slot++) {
    if (*(const u16 *)(save + SAVE_REWARDS + slot * 4) == 0) return (int)slot;
  }
  return -1;
}

/* The quest's reward lists Fortune doubled, and what to put back. */
#define FORTUNE_QUEST_LISTS 4
#define FORTUNE_QUEST_STRIDE 3
static u16 *fortune_quest_list[FORTUNE_QUEST_LISTS];
static fortune_bias_t fortune_quest_bias[FORTUNE_QUEST_LISTS];
static u16 fortune_quest_item[FORTUNE_QUEST_LISTS][FORTUNE_MAX_LIST];
static u32 fortune_quest_lists;
static u8 fortune_quest_on;

/* Whether a monster an owned Fortune covers was slain or captured in the quest. */
static int fortune_quest_hunted(u8 *quest) {
  /* An emergency's second hunt pays for its own monster, however the first one's ended. */
  const u32 only = rf_emergency_second ? rf_emergency_second() : 0;
  for (u32 p = track_first(FORTUNE); p; p = track_next[p]) {
    if (fortune_is_fortune(p) && owned(p) &&
        (!only || fortune_has(hunt_species[perks[p].gate[0].what], only)) &&
        fortune_was_hunted(quest, hunt_species[perks[p].gate[0].what]))
      return 1;
  }
  return 0;
}
/* Put the quest's doubled chances back, where the list still holds them. */
static void fortune_quest_restore(void) {
  for (u32 k = 0; k < fortune_quest_lists; k++) {
    u16 *list = fortune_quest_list[k];
    const fortune_bias_t *b = &fortune_quest_bias[k];
    for (u32 i = 0; i < b->n; i++) {
      u16 *entry = list + b->at[i] * FORTUNE_QUEST_STRIDE;
      if (entry[0] == (u16)(b->was[i] * FORTUNE_RARE_GAIN) &&
          entry[1] == fortune_quest_item[k][b->at[i]])
        entry[0] = b->was[i];
    }
  }
  fortune_quest_lists = 0;
  fortune_quest_on = 0;
}
u32 rf_perks_fortune_undoubled(const u16 *entry) {
  u32 was = fortune_rolling.bias
                ? fortune_was(entry, fortune_rolling.list, fortune_rolling.stride, fortune_rolling.bias)
                : 0;
  for (u32 k = 0; k < fortune_quest_lists && !was; k++) {
    was = fortune_was(entry, fortune_quest_list[k], FORTUNE_QUEST_STRIDE, &fortune_quest_bias[k]);
  }
  return was ? was : *entry;
}
/* The quest has its own chances back, for an emergency's second hunt: they're doubled again on the next frame. */
void rf_perks_fortune_again(void);
void rf_perks_fortune_again(void) { fortune_quest_restore(); }
/* Double the rare entries of each of the quest's reward lists. */
static void fortune_quest_bias_all(u8 *quest) {
  u8 *file = *(u8 **)(quest + QUEST_FILE);
  u8 *tables = *(u8 **)(quest + QUEST_REWARDS);
  fortune_quest_on = 1;
  if (!rf_in_ram(file) || !rf_in_ram(tables)) return;
  for (u32 e = 0; e < FORTUNE_TABLE_MAX && fortune_quest_lists < FORTUNE_QUEST_LISTS; e++) {
    const u8 *entry = tables + e * REWARDS_BYTES;
    if (*(const u16 *)entry == FORTUNE_TABLE_END) break;
    u16 *list = (u16 *)(file + *(const u32 *)(entry + REWARDS_ITEMS));
    if (!rf_in_ram(list)) continue;
    const u32 k = fortune_quest_lists;
    fortune_bias(list, FORTUNE_QUEST_STRIDE, &fortune_quest_bias[k]);
    if (!fortune_quest_bias[k].n) continue;
    for (u32 i = 0; i < FORTUNE_MAX_LIST && list[i * FORTUNE_QUEST_STRIDE] != FORTUNE_LIST_END; i++)
      fortune_quest_item[k][i] = list[i * FORTUNE_QUEST_STRIDE + 1];
    fortune_quest_list[k] = list;
    fortune_quest_lists++;
  }
}
/* Each quest frame: bias the quest's rewards once a covered monster is hunted. */
static void fortune_quest_frame(u8 *hud) {
  (void)hud;
  if ((u32)rf_perks_fortune != 1 || !(u32)rf_perks_fortune_quest) return;
  u8 *quest = *rf_perks_fortune_quest;
  if (!rf_in_ram(quest)) return;
  const int hunted = fortune_quest_hunted(quest);
  if (hunted && !fortune_quest_on) fortune_quest_bias_all(quest);
  else if (!hunted && fortune_quest_on) fortune_quest_restore();
}

/* An emergency's second hunt pays for this species alone (perks-spoils.c), 0 for any. */
static u32 fortune_only;
static void fortune_hoard(u8 *arg);
/* The quest's rewards are built: one more main reward per owned Hoard whose
 * elder was hunted (from the biased list, if Fortune biased it), then the
 * quest's lists put back. */
static void fortune_rewards(u8 *arg) {
  if ((u32)rf_perks_fortune != 1 || !arg) return;
  fortune_hoard(arg);
  fortune_quest_restore();
}
static void fortune_hoard(u8 *arg) {
  u16 *list = fortune_main_list(arg);
  if (!list) return;
  for (u32 p = track_first(HOARD); p; p = track_next[p]) {
    if (!fortune_is_hoard(p) || !owned(p)) continue;
    const u8 *row = hunt_species[perks[p].gate[0].what];
    if (!fortune_was_hunted(arg, row) || (fortune_only && !fortune_has(row, fortune_only))) continue;
    const int slot = fortune_free_slot();
    if (slot < 0) return;
    u16 amount = 0;
    const u32 item = ((u32(*)(const u16 *, u16 *))rf_perks_fortune_picker)(list, &amount);
    if (item == FORTUNE_ITEM_NONE || item == 0) continue;
    *(u16 *)(save + SAVE_REWARDS + (u32)slot * 4) = (u16)item;
    *(u16 *)(save + SAVE_REWARDS + (u32)slot * 4 + 2) = amount;
    /* The slot takes this pick's Poogie luck, if any (reward-colors.c). */
    if (rf_reward_tag_pick) rf_reward_tag_pick((u32)slot, RF_REWARD_BONUS);
    else if (rf_reward_tag) rf_reward_tag((u32)slot, RF_REWARD_BONUS);
  }
}

/*
 * Hook 8's calls: 0 is the carve roll (game_task), 1 the capture/break
 * picker (EBOOT). Double the rare entries in the list, let the game's roll
 * run, put them back. Any other site is another track's.
 */
static int fortune_call(struct rf_menu *m) {
  if ((u32)rf_perks_fortune != 1) return 0;
  const u32 site = (u32)rf_perks_fortune_site;
  const u32 calls = (u32)rf_perks_fortune_calls;
  if (m->site < site || m->site - site >= calls) return 0;
  if (m->handled) return 1;
  const u32 at = m->site - site;
  if (at == 0) {
    u8 *quest = (u8 *)m->args[0];
    u8 *hunter = (u8 *)m->args[1];
    if (quest && hunter) {
      u8 *spot = ((u8 * (*)(u8 *, u8 *)) rf_perks_fortune_find_spot)(quest, hunter);
      if (spot && *(const u16 *)(spot + FORTUNE_SPOT_KIND) == FORTUNE_CARVE_SPOT &&
          *(const u16 *)(spot + CARVE_SPOT_COUNT)) {
        const u32 pointer = *(const u16 *)(spot + FORTUNE_SPOT_POINTER) & 0x7fff;
        const u8 species = pointer < FORTUNE_CARVE_POINTERS ? rf_perks_fortune_carve_species[pointer] : 0;
        u16 *list = fortune_carve_list(pointer);
        if (species && list && fortune_covers(species)) {
          fortune_bias_t b;
          fortune_bias(list, 2, &b);
          if (b.n) {
            fortune_rolling.list = list, fortune_rolling.stride = 2, fortune_rolling.bias = &b;
            m->result = (s32)((u32(*)(u8 *, u8 *))m->game)(quest, hunter);
            fortune_rolling.bias = 0;
            fortune_unbias(list, 2, &b);
            m->handled = 1;
          }
        }
      }
    }
    return 1;
  }
  {
    u16 *list = (u16 *)m->args[0];
    u16 *quantity = (u16 *)m->args[1];
    const u8 species = fortune_cap_species(list);
    if (species && fortune_covers(species)) {
      const u32 stride = quantity ? 3 : 2;
      fortune_bias_t b;
      fortune_bias(list, stride, &b);
      if (b.n) {
        fortune_rolling.list = list, fortune_rolling.stride = stride, fortune_rolling.bias = &b;
        m->result = (s32)((u32(*)(u16 *, u16 *))m->game)(list, quantity);
        fortune_rolling.bias = 0;
        fortune_unbias(list, stride, &b);
        m->handled = 1;
      }
    }
    return 1;
  }
}

/* The Fortune and Hoard perks, while this disc's code was found. */
static int fortune_built(u32 p) {
  if ((u32)rf_perks_fortune != 1) return 0;
  return fortune_is_fortune(p) || fortune_is_hoard(p);
}

static void fortune_init(void) {
  if ((u32)rf_perks_fortune != 1) return;
  rf_on(RF_HOOK_REWARDS, fortune_rewards);
  rf_on(RF_HOOK_QUEST_FRAME, fortune_quest_frame);
}
