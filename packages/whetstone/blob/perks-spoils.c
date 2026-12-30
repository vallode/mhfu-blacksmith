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
 * spot has left, and keeps that once its slot goes to another. A new quest
 * load clears it, whether or not the last quest was cleared, so an endless
 * hunt's rising clock keeps earlier waves' bodies. Looking at the spots
 * rather than their registration takes in the ones monsters register from
 * their own code (Fatalis, Lao-Shan Lung, Shen Gaoren, Yama Tsukami).
 *
 * Out-of-reach carves (rewards.carveRescue, on without the perk): a body or
 * tail the hunter never came close enough to carve, as the game's own test
 * has it (EU 0x0886CEA8: the spot's area, at +0x18, is the hunter's; the
 * hunter's height within 200 below the spot and 100 above; seen from above,
 * within the spot's radius, at +0xC), is rolled into a cleared quest's
 * rewards all the same: it died past an area's edge, in lava or water, or out
 * of bounds. The rule is whether the hunter came close, not whether they
 * could have, so one they never walked over to is paid too. One they came
 * close to and left is Victory Spoils'.
 *
 * Neither pays an Account Item (Carapaceon Brains, Piscine Liver): those are
 * the Guild's, turned in on the quest for Pokke Points, not for the Item Box.
 * Their entries are left out of the list as it's rolled, and before Fortune
 * doubles its rarest, which on some lists would be one of them.
 */
#include "rf.h"

/* Found per disc (src/patches/perks-carves-rewards.ts). */
extern u8 *const rf_perks_spoils_spots[] __attribute__((weak)); /* the global before the spots; 0: not found */
extern const u8 rf_perks_spoils_species[] __attribute__((weak)); /* u8[1088]: a body or tail list's emID */
extern const u8 rf_perks_spoils_rescue[] __attribute__((weak));  /* 1: rewards.carveRescue is on */

#define SPOILS_SPOTS 20
#define SPOILS_SPOT_BYTES 0x20
#define SPOILS_INFINITE 0xff
/* Bodies gone with carves left, remembered for the quest: one row a list, their counts summed. */
#define SPOILS_GONE 32
/* Kinds of item the spoils can add. */
#define SPOILS_KINDS 48
/* A spot's place, its area, and how the game decides the hunter can carve it (EU 0x0886CEA8). */
#define SPOT_RADIUS 0xc /* f32, after its x, y, z */
#define SPOT_AREA 0x18  /* u16, as the hunter's UNIT_AREA */

typedef struct {
  u16 pointer; /* its list's pointer number as the spot holds it; 0: nothing noted */
  u16 left;
  u8 reached;  /* the hunter came close enough to carve it */
  u32 at[3];   /* where the spot was last frame: f32 x, y, z, as bits */
} spoils_t;
/* A list's bodies gone, their carves left summed: those never reached, and those reached. */
typedef struct {
  u16 pointer;
  u16 left[2];
} spoils_gone_t;
static spoils_t spoils_spot[SPOILS_SPOTS];
static spoils_gone_t spoils_gone[SPOILS_GONE];
static u32 spoils_gone_count;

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
static int spoils_rescue(void) { return (u32)rf_perks_spoils_rescue == 1; }

static void spoils_forget(void) {
  for (u32 k = 0; k < SPOILS_SPOTS; k++) spoils_spot[k].pointer = 0;
  spoils_gone_count = 0;
}

static void spoils_keep(spoils_t *s) {
  if (s->left && s->left < SPOILS_INFINITE) {
    u32 k = 0;
    while (k < spoils_gone_count && spoils_gone[k].pointer != s->pointer) k++;
    if (k == spoils_gone_count && k < SPOILS_GONE) {
      spoils_gone[k].pointer = s->pointer;
      spoils_gone[k].left[0] = spoils_gone[k].left[1] = 0;
      spoils_gone_count++;
    }
    if (k < spoils_gone_count) {
      u16 *left = &spoils_gone[k].left[s->reached ? 1 : 0];
      const u32 sum = (u32)*left + s->left;
      *left = (u16)(sum > 0xfffe ? 0xfffe : sum);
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

/*
 * Whether `point` (f32 x, y, z) is within the spot's radius seen from above, as the game's own FPU
 * compares it (EU 0x0886CEA8): in asm, as the blob is soft-float.
 */
static int spoils_inside(const u8 *spot, const void *point) {
  register const u8 *r8 __asm__("$8") = spot;
  register const void *r9 __asm__("$9") = point;
  register u32 r2 __asm__("$2");
  __asm__ volatile(".set push\n.set hardfloat\n.set noreorder\n"
                   "li $2,0\n"
                   "lwc1 $f0,0($8)\nlwc1 $f1,0($9)\nsub.s $f0,$f1,$f0\nmul.s $f0,$f0,$f0\n"
                   "lwc1 $f1,8($8)\nlwc1 $f2,8($9)\nsub.s $f1,$f2,$f1\nmul.s $f1,$f1,$f1\n"
                   "add.s $f0,$f0,$f1\n"
                   "lwc1 $f1,%c[radius]($8)\nmul.s $f1,$f1,$f1\n"
                   "c.le.s $f0,$f1\nnop\nbc1f 9f\nnop\n"
                   "li $2,1\n"
                   "9:\n.set pop"
                   : "=r"(r2)
                   : "r"(r8), "r"(r9), [radius] "i"(SPOT_RADIUS)
                   : "memory");
  return (int)r2;
}

/* Whether a height is no more than 200 below the spot's and under 100 above it (EU 0x0886CEA8). */
static int spoils_level(const u8 *spot, const void *point) {
  register const u8 *r8 __asm__("$8") = spot;
  register const void *r9 __asm__("$9") = point;
  register u32 r2 __asm__("$2");
  __asm__ volatile(".set push\n.set hardfloat\n.set noreorder\n"
                   "li $2,0\n"
                   "lwc1 $f0,4($8)\nlwc1 $f1,4($9)\n"
                   "lui $3,0x4348\nmtc1 $3,$f2\nsub.s $f3,$f0,$f2\n" /* 200 below */
                   "c.nge.s $f1,$f3\nnop\nbc1t 9f\nnop\n"
                   "lui $3,0x42c8\nmtc1 $3,$f2\nadd.s $f3,$f0,$f2\n" /* under 100 above */
                   "c.lt.s $f1,$f3\nnop\nbc1f 9f\nnop\n"
                   "li $2,1\n"
                   "9:\n.set pop"
                   : "=r"(r2)
                   : "r"(r8), "r"(r9)
                   : "$3", "memory");
  return (int)r2;
}

/* Whether the hunter is where the game lets them carve the spot (EU 0x0886CEA8). */
static int spoils_within(const u8 *spot, const u8 *hunter) {
  if (*(const u16 *)(spot + SPOT_AREA) != *(const u16 *)(hunter + UNIT_AREA)) return 0;
  return spoils_level(spot, hunter + UNIT_POSITION) && spoils_inside(spot, hunter + UNIT_POSITION);
}

/* Note where the spot is, to tell it from another body of the same list next frame. */
static void spoils_note_place(spoils_t *s, const u8 *spot) {
  for (u32 i = 0; i < 3; i++) s->at[i] = ((const u32 *)spot)[i];
}

static void spoils_sync(const u8 *hunter) {
  u8 *block = *rf_perks_spoils_spots;
  if (!rf_in_ram(block)) return;
  for (u32 k = 0; k < SPOILS_SPOTS; k++) {
    const u8 *spot = block + 4 + k * SPOILS_SPOT_BYTES;
    const u16 pointer = *(const u16 *)(spot + FORTUNE_SPOT_POINTER);
    const u16 count = *(const u16 *)(spot + CARVE_SPOT_COUNT);
    spoils_t *s = &spoils_spot[k];
    if (s->pointer) {
      /*
       * A spot's carves only go down, and its body stays within its radius of where it was: more,
       * or a place that far off, is a new body in a slot taken between frames.
       */
      const int same = (pointer == FORTUNE_LIST_END ||
                        (pointer == s->pointer && spoils_inside(spot, s->at))) &&
                       count <= s->left;
      if (same) {
        s->left = count;
        spoils_note_place(s, spot);
      }
      if (!same || pointer == FORTUNE_LIST_END) spoils_keep(s);
    }
    if (!s->pointer && pointer != FORTUNE_LIST_END &&
        *(const u16 *)(spot + FORTUNE_SPOT_KIND) == FORTUNE_CARVE_SPOT && spoils_species(pointer)) {
      s->pointer = pointer;
      s->left = count;
      s->reached = 0;
      spoils_note_place(s, spot);
    }
    if (s->pointer && hunter && !s->reached && spoils_within(spot, hunter)) s->reached = 1;
  }
}

/* Each quest frame. */
static void spoils_frame(u8 *hud) {
  if (!spoils_found() || !hud) return;
  const u8 *hunter = *(u8 *const *)(hud + HUD_HUNTER);
  spoils_sync(rf_in_ram(hunter) ? hunter : 0);
}

/* A new quest is loading: the last one's spots and bodies gone are fresh. */
static void spoils_load(u8 *arg) {
  (void)arg;
  spoils_forget();
}

/*
 * A list's Account Items out of it, their chances 0, noted in `b` for fortune_unbias to put back.
 * Whether anything is left to roll: the picker divides by the chances' sum.
 */
static int spoils_leave_out(u16 *list, fortune_bias_t *b) {
  u32 left = 0;
  b->n = 0;
  for (u32 e = 0; e < FORTUNE_MAX_LIST && list[e * 2] != FORTUNE_LIST_END; e++) {
    if (fortune_account(list[e * 2 + 1])) {
      b->at[b->n] = (u16)e;
      b->was[b->n] = list[e * 2];
      b->n++;
      list[e * 2] = 0;
    }
    left += list[e * 2];
  }
  return left != 0;
}

/* Roll `left` carves of a list into `out` ({item, amount} pairs, merged). */
static void spoils_roll(u16 pointer, u32 left, u16 *out, u32 *kinds) {
  if (!pointer || !left || (fortune_only && spoils_species(pointer) != fortune_only)) return;
  u16 *list = fortune_carve_list(pointer & 0x7fff);
  if (!list) return;
  fortune_bias_t b, out_of_it;
  b.n = 0;
  if (!spoils_leave_out(list, &out_of_it)) left = 0;
  if (left && fortune_covers(spoils_species(pointer))) fortune_bias(list, 2, &b);
  for (u32 c = 0; c < left; c++) {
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
  fortune_unbias(list, 2, &out_of_it);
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
  const int all = p < PERKS;
  if (all || spoils_rescue()) {
    u16 out[SPOILS_KINDS * 2];
    u32 kinds = 0;
    /* Every body's with the perk, else those the hunter never reached. */
    for (u32 k = 0; k < spoils_gone_count; k++) {
      const spoils_gone_t *g = &spoils_gone[k];
      spoils_roll(g->pointer, g->left[0], out, &kinds);
      if (all) spoils_roll(g->pointer, g->left[1], out, &kinds);
    }
    for (u32 k = 0; k < SPOILS_SPOTS; k++) {
      const spoils_t *s = &spoils_spot[k];
      if ((all || !s->reached) && s->left < SPOILS_INFINITE) spoils_roll(s->pointer, s->left, out, &kinds);
    }
    if (kinds) {
      if (rf_endless_add_rewards) rf_endless_add_rewards(out, kinds, RF_REWARD_BONUS);
      else spoils_to_box(out, kinds);
    }
  }
  spoils_forget();
}

/*
 * An emergency's second hunt (emergency.c): the first's bodies are paid for
 * already, and it's asked to forget them until the second monster is out. At
 * the end the callbacks don't run again: what they pay for a monster hunted,
 * they pay for this one: a Hoard's into the box, then the carves, which may need the pile.
 */
void rf_perks_second_hunt(void);
void rf_perks_second_hunt(void) { spoils_forget(); }
void rf_perks_second_rewards(u8 *quest, u32 em, u32 carves);
void rf_perks_second_rewards(u8 *quest, u32 em, u32 carves) {
  fortune_only = em;
  if (carves) spoils_rewards(quest);
  else fortune_rewards(quest);
  fortune_only = 0;
}

static void spoils_init(void) {
  spoils_forget();
  rf_on(RF_HOOK_QUEST_LOAD, spoils_load);
  rf_on(RF_HOOK_QUEST_FRAME, spoils_frame);
  rf_on(RF_HOOK_REWARDS, spoils_rewards);
}
