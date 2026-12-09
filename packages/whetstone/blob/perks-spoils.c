/*
 * Guild perks: Victory Spoils (guild.perks). When a quest is cleared, the
 * body and tail carves left on its large monsters are rolled for the hunter
 * and added to the rewards, whether the hunt ended with End Quest or the
 * time ran out. See src/patches/perks-carves-rewards.ts, which finds the
 * spots' global and which carve lists are a dead monster's.
 *
 * The game keeps 20 carve spots of 0x20 bytes after the first word of a
 * global's block: pointer number at +0x10 (0xFFFF: free), carves left at
 * +0x12, kind at +0x14 (2: a monster's). A spot that's emptied or whose body
 * goes is freed by its pointer number alone, so its count still reads until
 * the slot is taken again. Every quest frame notes what each large monster's
 * spot has left, and keeps that once its slot goes to another. Looking at the
 * spots rather than their registration takes in the ones monsters register
 * from their own code (Fatalis, Lao-Shan Lung, Shen Gaoren, Yama Tsukami).
 */
#include "rf.h"

/* Found per disc (src/patches/perks-carves-rewards.ts). */
extern u8 *const rf_perks_spoils_spots[] __attribute__((weak)); /* the global before the spots; 0: not found */
extern const u8 rf_perks_spoils_species[] __attribute__((weak)); /* u8[1088]: a body or tail list's emID */

#define SPOILS_SPOTS 20
#define SPOILS_SPOT_BYTES 0x20
#define SPOILS_INFINITE 0xff
/* Bodies gone with carves left, remembered for the quest: one row a list, their counts summed. */
#define SPOILS_GONE 32
/* Kinds of item the spoils can add. */
#define SPOILS_KINDS 48

typedef struct {
  u16 pointer; /* its list's pointer number as the spot holds it; 0: nothing noted */
  u16 left;
} spoils_t;
static spoils_t spoils_spot[SPOILS_SPOTS];
static spoils_t spoils_gone[SPOILS_GONE];
static u32 spoils_gone_count;
static u32 spoils_clock;

static int victory_spoils(u32 p) {
  const char *a = perks[p].name, *b = "Victory Spoils";
  if (p == ROOT) return 0;
  while (*a && *a == *b) a++, b++;
  return *a == *b;
}
static int spoils_found(void) {
  return (u32)rf_perks_fortune == 1 && (u32)rf_perks_spoils_spots != 0;
}
static int spoils_built(u32 p) { return spoils_found() && victory_spoils(p); }

static void spoils_forget(void) {
  for (u32 k = 0; k < SPOILS_SPOTS; k++) spoils_spot[k].pointer = 0;
  spoils_gone_count = 0;
}

static void spoils_keep(spoils_t *s) {
  if (s->left) {
    u32 k = 0;
    while (k < spoils_gone_count && spoils_gone[k].pointer != s->pointer) k++;
    if (k < spoils_gone_count) {
      const u32 sum = (u32)spoils_gone[k].left + s->left;
      spoils_gone[k].left = (u16)(sum > 0xfffe ? 0xfffe : sum);
    } else if (k < SPOILS_GONE) {
      spoils_gone[spoils_gone_count++] = *s;
    }
  }
  s->pointer = 0;
}

/* A spot's large monster, or 0 (not a body or tail carve of one). */
static u32 spoils_species(u32 pointer) {
  const u32 n = pointer & 0x7fff;
  const u32 em = n < FORTUNE_CARVE_POINTERS ? rf_perks_spoils_species[n] : 0;
  return em && !small_species(em) ? em : 0;
}

static void spoils_sync(void) {
  u8 *block = *rf_perks_spoils_spots;
  if (!fortune_in_ram(block)) return;
  for (u32 k = 0; k < SPOILS_SPOTS; k++) {
    const u8 *spot = block + 4 + k * SPOILS_SPOT_BYTES;
    const u16 pointer = *(const u16 *)(spot + FORTUNE_SPOT_POINTER);
    const u16 count = *(const u16 *)(spot + FORTUNE_SPOT_COUNT);
    spoils_t *s = &spoils_spot[k];
    if (s->pointer) {
      /* A spot's carves only go down: more is a new body in a slot taken between frames. */
      const int same = (pointer == s->pointer || pointer == FORTUNE_LIST_END) && count <= s->left;
      if (same) s->left = count;
      if (!same || pointer == FORTUNE_LIST_END) spoils_keep(s);
    }
    if (!s->pointer && pointer != FORTUNE_LIST_END &&
        *(const u16 *)(spot + FORTUNE_SPOT_KIND) == FORTUNE_CARVE_SPOT && spoils_species(pointer)) {
      s->pointer = pointer;
      s->left = count;
    }
  }
}

/* Each quest frame. A new quest's clock is above the last frame's. */
static void spoils_frame(u8 *hud) {
  if (!spoils_found() || !hud) return;
  const u32 clock = *(const u32 *)(hud + HUD_QUEST + QUEST_TIME);
  if (clock > spoils_clock) spoils_forget();
  spoils_clock = clock;
  spoils_sync();
}

static void spoils_load(u8 *arg) {
  (void)arg;
  spoils_forget();
}

/* Roll one body's carves left into `out` ({item, amount} pairs, merged). */
static void spoils_roll(const spoils_t *s, u16 *out, u32 *kinds) {
  if (!s->pointer || !s->left || s->left >= SPOILS_INFINITE) return;
  u16 *list = fortune_carve_list(s->pointer & 0x7fff);
  if (!list) return;
  fortune_bias_t b;
  b.n = 0;
  if (fortune_covers(spoils_species(s->pointer))) fortune_bias(list, 2, &b);
  for (u32 c = 0; c < s->left; c++) {
    const u32 item = ((u32(*)(const u16 *, u16 *))rf_perks_fortune_picker)(list, 0) & 0xffff;
    if (item == FORTUNE_ITEM_NONE || item == 0) continue;
    u32 k = 0;
    while (k < *kinds && out[k * 2] != item) k++;
    if (k == *kinds) {
      if (k >= SPOILS_KINDS) continue;
      out[k * 2] = (u16)item;
      out[k * 2 + 1] = 0;
      (*kinds)++;
    }
    out[k * 2 + 1]++;
  }
  fortune_unbias(list, 2, &b);
}

/* The box alone, on a disc without the reward pile: what has a free slot. */
static void spoils_to_box(const u16 *out, u32 kinds) {
  for (u32 k = 0; k < kinds; k++) {
    for (u32 slot = 0; slot < 32; slot++) {
      u16 *box = (u16 *)(save + SAVE_REWARDS + slot * 4);
      if (box[0]) continue;
      box[0] = out[k * 2];
      box[1] = out[k * 2 + 1];
      if (rf_reward_tag) rf_reward_tag(slot, RF_REWARD_BONUS);
      break;
    }
  }
}

/* RF_HOOK_REWARDS: a cleared quest, its rewards rolled. */
static void spoils_rewards(u8 *arg) {
  (void)arg;
  if (!spoils_found()) return;
  u32 p = 1;
  while (p < PERKS && !(victory_spoils(p) && owned(p))) p++;
  if (p < PERKS) {
    u16 out[SPOILS_KINDS * 2];
    u32 kinds = 0;
    for (u32 k = 0; k < spoils_gone_count; k++) spoils_roll(&spoils_gone[k], out, &kinds);
    for (u32 k = 0; k < SPOILS_SPOTS; k++) spoils_roll(&spoils_spot[k], out, &kinds);
    if (kinds) {
      if (rf_endless_add_rewards) rf_endless_add_rewards(out, kinds, RF_REWARD_BONUS);
      else spoils_to_box(out, kinds);
    }
  }
  spoils_forget();
}

static void spoils_init(void) {
  spoils_forget();
  spoils_clock = 0xffffffff;
  rf_on(RF_HOOK_QUEST_LOAD, spoils_load);
  rf_on(RF_HOOK_QUEST_FRAME, spoils_frame);
  rf_on(RF_HOOK_REWARDS, spoils_rewards);
}
