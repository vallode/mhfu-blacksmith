/*
 * Poogie's luck (poogie.enabled): pet Poogie at home before a hunt, and if it
 * lies down happily, that hunt's carves, captures, breaks and quest rewards
 * lean towards rarer rewards. The happier Poogie has been over the save, the
 * more it leans: Poogie's affection.
 *
 * The game sets event flag 0x1AC when a pet goes well and 0x1AB when Poogie
 * knocks the hunter over, and clears both when a hunt ends (see
 * ../src/patches/poogie-luck.ts). Each time one goes from clear to set, it
 * counts once in the save's Whetstone data (rf.h).
 *
 * rf_hook5 replaces the game's weighted picker (rf.h, RF_HOOK_PICK). It does
 * what the game's does: roll the game's random number modulo the list's total
 * chance, and walk the list. On a lucky pick it rolls more than once and
 * keeps the entry with the lowest chance. Each pick is told to the reward
 * screen (rf_reward_picked, reward-colors.c), which stamps a snout on the
 * rewards the luck made rarer.
 *
 * Poogie's Pen (with guild.perks): the Guild perks chart's Poogie island,
 * whose perks this file does (rf.h, RF_POOGIE_*), read from their bits in the
 * save. Bonded, their gate, counts hunts cleared after a happy pet, on the
 * rewards hook, which runs only for a cleared quest: the game clears the pet
 * flags on an abandoned, failed or timed-out quest too, so counting the pets
 * themselves could be farmed by departing and abandoning.
 *
 * - Lucky: a happy pet (flag 0x1AC), a tumble with Belly Rub (a roll less),
 *   a hunt Lingering Luck carries from the last happy one, or every hunt
 *   with Poogie's Devotion.
 * - Rolls: 2 to 4 by affection, plus Poogie's Pen and Truffle Hunter.
 * - Rare Scent: on a lucky pick, the list's rare entries (Fortune's rule:
 *   the least chance and any within 1.25 times it, while that's 20 or less)
 *   weigh double.
 * - Gentle Hands: the pet is a timing game. The hunter's pet action
 *   (lobby_task, action 0x1F, step 1) counts frames at +0x698 and ends when
 *   the hunter lets go (×) or at 300: 260 to 279 is happy, 280 on a tumble.
 *   Each frame before the action runs, the pad hook writes the count so that
 *   the 60 frames from 240 to 299 pass through the happy 20 at a third of the
 *   speed, and later frames 20 behind: happy from 8 to 10 seconds, not 8.7 to
 *   9.3.
 */
#include "rf.h"

extern const u8 rf_pick_rand[];         /* the game's random number: (context, 0) */
extern u8 *const rf_pick_rng[];         /* the global holding its context */
extern const u8 rf_poogie_test_rolls[]; /* a constant: a lucky pick's rolls in a test build, else 1 */
extern const u8 rf_poogie_perks[];      /* a constant: 1 with guild.perks (Poogie's Pen), else 0 */
extern const u8 rf_poogie_test_bonded[]; /* a constant: Bonded at least this, in a test build */
/* Gentle Hands (src/patches/poogie-luck.ts); rf_poogie_pet_site 0 when not found. */
extern const u8 rf_poogie_pet_site[] __attribute__((weak)); /* a word of lobby_task's pet action */
extern const u8 rf_poogie_pet_word[];  /* a constant: that word, while lobby_task is loaded */
extern const u8 rf_poogie_hunter[];    /* hunter(object, index) */
extern u8 *const rf_poogie_hunters[];  /* the global holding the hunters' object */

#define HAPPY_FLAG 0x1ac
#define TUMBLE_FLAG 0x1ab
#define COUNTED_HAPPY 1
#define COUNTED_TUMBLE 2
#define NONE 0xffff

/* The hunter: its action, the action's step, and the pet's frame count. */
#define HUNTER_PET_COUNT 0x698
#define PET_ACTION 0x1f
#define PET_COUNTING 1
/* The game's happy window (260-279) and Gentle Hands' (240-299). */
#define PET_HAPPY 260
#define PET_TUMBLE 280
#define GENTLE_FROM 240
#define GENTLE_TO 300

/* Affection: a lucky pick rolls 2 times, 3 from 50 happy hunts, 4 from 200. */
static const u16 affection[] = {50, 200};

static u8 *save_struct;
static u16 pet_frames; /* Gentle Hands: the pet's real frames, while it counts */
static u8 pet_counting;

/* Whether Poogie's Pen perk `k` is owned. */
static u32 perk(u32 k) {
  if ((u32)rf_poogie_perks != 1) return 0;
  return (rf_save_data()->poogie_perks >> k) & 1;
}

static int gentle_found(void) { return (u32)rf_poogie_pet_site != 0; }

u32 rf_poogie_can(void) {
  u32 can = (1u << RF_POOGIE_PERK_COUNT) - 1;
  if (!gentle_found()) can &= ~(1u << RF_POOGIE_GENTLE);
  return can;
}

/* A lucky pick's rolls: by affection, and Poogie's Pen and Truffle Hunter. */
u32 rf_poogie_rolls(void) {
  if ((u32)rf_poogie_test_rolls > 1) return (u32)rf_poogie_test_rolls;
  u32 happy = rf_save_data()->poogie_happy;
  u32 rolls = 2;
  for (u32 k = 0; k < sizeof affection / sizeof affection[0]; k++) {
    if (happy >= affection[k]) rolls++;
  }
  return rolls + perk(RF_POOGIE_PEN) + perk(RF_POOGIE_TRUFFLE);
}

/* How many times this hunt's picks roll: 1 unless Poogie's luck is with it. */
static u32 hunt_rolls(void) {
  if (!rf_save_data()) return 1; /* no save loaded: the title's Gallery plays monster scenes */
  if (rf_flag(save_struct, HAPPY_FLAG)) return rf_poogie_rolls();
  if (perk(RF_POOGIE_DEVOTION)) return rf_poogie_rolls();
  if (rf_save_data()->poogie_carry && perk(RF_POOGIE_LINGERING)) return rf_poogie_rolls();
  if (rf_flag(save_struct, TUMBLE_FLAG) && perk(RF_POOGIE_BELLY)) return rf_poogie_rolls() - 1;
  return 1;
}

static u32 random(void) {
  return ((u32 (*)(u8 *, u32))rf_pick_rand)(*rf_pick_rng, 0);
}

/* Rare Scent: below this chance (inclusive) a list's rarest entries weigh double. */
#define RARE_MOST 20

/* What an entry is rare by: the list's own chance, without an elite's rise (elite.c) or Fortune's doubling (perks-fortune.c). */
static u32 own_chance(const u16 *e) {
  const u32 own = rf_elite_unraised ? rf_elite_unraised(e) : *e;
  if (own != *e) return own; /* the quest's own, before either */
  return rf_perks_fortune_undoubled ? rf_perks_fortune_undoubled(e) : own;
}

u32 rf_hook5(const u16 *list, u16 *quantity) {
  u32 stride = quantity ? 3 : 2;
  u32 total = 0, least = NONE, count = 0;
  for (const u16 *e = list; *e != NONE; e += stride) {
    total += *e;
    const u32 own = own_chance(e);
    if (own && own < least) least = own;
    count++;
  }
  const u16 *best = 0, *first = 0;
  if (total) {
    u32 rolls = hunt_rolls();
    /* Rare Scent: the entries within 1.25 times the least chance weigh double. */
    u32 rare = 0;
    if (rolls > 1 && count > 1 && least <= RARE_MOST && perk(RF_POOGIE_RARE)) {
      rare = least * 5;
      for (const u16 *e = list; *e != NONE; e += stride) {
        if (own_chance(e) * 4 <= rare) total += *e;
      }
    }
    for (; rolls; rolls--) {
      s32 roll = (s32)(random() % total);
      const u16 *e = list;
      for (;;) {
        roll -= *e;
        if (rare && own_chance(e) * 4 <= rare) roll -= *e;
        if (roll < 0) break;
        e += stride;
      }
      if (!first) first = e;
      if (!best || own_chance(e) < own_chance(best)) best = e;
    }
  }
  if (quantity) *quantity = best ? best[2] : 0;
  /*
   * Only a rarer entry replaces the best, so a best that isn't the first roll's is the luck's;
   * it changed the reward only if it's another item (a list can hold one item twice).
   */
  if (rf_reward_picked) {
    rf_reward_picked(quantity, best ? best[1] : NONE, best != first && best[1] != first[1]);
  }
  return best ? best[1] : NONE;
}

static void count_up(u16 *n, u32 by) {
  u32 v = *n + by;
  *n = v > 0xffff ? 0xffff : (u16)v;
}

/* Gentle Hands: the pet's count as the game should see it after `frames` real frames. */
static u32 gentle_count(u32 frames) {
  if (frames < GENTLE_FROM) return frames;
  if (frames < GENTLE_TO) return PET_HAPPY + (frames - GENTLE_FROM) * (PET_TUMBLE - PET_HAPPY) /
                                                 (GENTLE_TO - GENTLE_FROM);
  return frames - (GENTLE_TO - PET_TUMBLE);
}

/* Gentle Hands, every frame: the local hunter, when it's petting Poogie in lobby_task. */
static void gentle(void) {
  u8 *h = 0;
  if (gentle_found() && perk(RF_POOGIE_GENTLE) &&
      *(const u32 *)rf_poogie_pet_site == (u32)rf_poogie_pet_word && *rf_poogie_hunters) {
    h = (u8 *)((u32 (*)(u8 *, u32))rf_poogie_hunter)(*rf_poogie_hunters, save_struct[SAVE_HUNTER]);
  }
  if (!h || h[UNIT_ACTION] != PET_ACTION || h[HUNTER_STEP] != PET_COUNTING) {
    pet_counting = 0;
    return;
  }
  s16 *count = (s16 *)(h + HUNTER_PET_COUNT);
  if (!pet_counting) {
    pet_counting = 1;
    pet_frames = (u16)*count;
  }
  pet_frames++;
  /* The action adds one before it reads the count. */
  *count = (s16)(gentle_count(pet_frames) - 1);
}

/* Every frame: count each pet flag once when it's newly set. */
static void pad(u8 *arg) {
  (void)arg;
  struct rf_save_data *data = rf_save_data();
  u32 happy = rf_flag(save_struct, HAPPY_FLAG);
  u32 tumble = rf_flag(save_struct, TUMBLE_FLAG);
  if (happy && !(data->poogie_counted & COUNTED_HAPPY) && data->poogie_happy != 0xffff) {
    data->poogie_happy++;
  }
  if (tumble && !(data->poogie_counted & COUNTED_TUMBLE) && data->poogie_tumbles != 0xffff) {
    data->poogie_tumbles++;
  }
  data->poogie_counted = (happy ? COUNTED_HAPPY : 0) | (tumble ? COUNTED_TUMBLE : 0);
  gentle();
}

/*
 * A cleared quest, its rewards rolled: Bonded, after a happy pet (twice with
 * Faithful Friend), and Lingering Luck's carry, set by a happy hunt and spent
 * by the next cleared one.
 */
static void rewards(u8 *quest) {
  (void)quest;
  struct rf_save_data *data = rf_save_data();
  const u32 happy = rf_flag(save_struct, HAPPY_FLAG);
  if (happy) count_up(&data->poogie_bonded, perk(RF_POOGIE_FAITHFUL) ? 2 : 1);
  data->poogie_carry = happy && perk(RF_POOGIE_LINGERING);
}

void rf_poogie_init(u32 reason, u8 *save) {
  (void)reason;
  save_struct = save;
  pet_counting = 0;
  struct rf_save_data *data = rf_save_data();
  /* Bonded starts from the happy hunts already counted, once. */
  if (!data->poogie_seeded) {
    data->poogie_seeded = 1;
    if (data->poogie_happy > data->poogie_bonded) data->poogie_bonded = data->poogie_happy;
  }
  if ((u32)rf_poogie_test_bonded > data->poogie_bonded) {
    data->poogie_bonded = (u16)(u32)rf_poogie_test_bonded;
  }
  rf_on(RF_HOOK_PAD, pad);
  rf_on(RF_HOOK_REWARDS, rewards);
}
