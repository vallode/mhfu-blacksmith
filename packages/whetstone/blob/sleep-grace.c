/*
 * A monster put to sleep stays asleep through the hits that were already on
 * their way (monsterAi.sleepGrace). src/patches/sleep-grace.ts says what the
 * game does, docs/monster-status.md ("Sleep holds through a few hits") has
 * the rules.
 *
 * The game has this already, for the 30 frames after a monster falls asleep:
 * while MONSTER_STATUS_PAUSE counts down, hits do their normal damage (not
 * the triple a sleeping monster takes), no reaction comes of them, and it
 * can't be killed. So all this does is hold that count up for longer: until
 * the hits have taken a tenth of its health, or none has landed for
 * QUIET frames. From then on the game goes on as ever: the next hit wakes it
 * and does triple damage.
 *
 * Online that's the console that runs the monster. The others follow the same
 * hits but leave the count alone, so their damage numbers can tell which
 * weren't tripled (rf_sleeps_through).
 *
 * Built with the FPU (single precision only), as the defense multiplier is a float.
 */
/* @fpu */
#include "rf.h"
#include "rf-util.h"

extern const u8 rf_em_chunks[]; /* game_task's per-species table */

#define EM_CHUNK_SHOCK 0x14c      /* s8: how long a shock trap holds the species; -1 not at all */
#define ATTACK_REACTION 0x1f      /* u8 */
/* Traps' reactions: the pitfall's two, and the shock trap's. */
#define REACTION_PIT 0x8
#define REACTION_PIT_OTHER 0xc
#define REACTION_SHOCK 0x9
#define ATTACK_FLAGS 0x28         /* u16 */
#define ATTACK_TRANQUILIZER 0x8
#define PARTS 8

/* The rules. */
#define HEALTH_SHARE 10 /* the grace is a tenth of its most health, in damage */
#define QUIET 120       /* and ends this many frames after the last hit: 4 seconds */
#define HOLD 3          /* what the count is held at: the monster's update takes 1 off a frame */

static struct grace {
  u8 *monster; /* the sleeper; 0 while it isn't asleep */
  s32 left;    /* the damage it still sleeps through; 0 or less, its grace is over */
  u32 quiet;   /* frames since the last hit */
  u8 slept;    /* a hit this frame was slept through: the one that uses the grace up is too */
} graces[MANAGER_SLOTS];
static u8 *save;

/* Every frame of a quest. */
static void frame(u8 *hud) {
  (void)hud;
  u8 *manager = rf_game_task_loaded() ? *rf_monsters : 0;
  if (!rf_in_ram_words(manager)) {
    for (u32 k = 0; k < MANAGER_SLOTS; k++) graces[k].monster = 0;
    return;
  }
  if (!rf_played(save)) return;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    struct grace *g = &graces[k];
    u8 *m = *(u8 **)(manager + MANAGER_MONSTERS + k * 4);
    if (!rf_in_ram_words(m) || m[MONSTER_AILMENT] != AILMENT_ASLEEP) {
      g->monster = 0;
      continue;
    }
    s8 *pause = (s8 *)(m + MONSTER_STATUS_PAUSE);
    g->slept = 0;
    if (g->monster != m) {
      g->monster = m;
      g->quiet = 0;
      /* Only as it falls asleep: one that has slept a while is there to be woken. */
      g->left = *pause > 0 ? *(const s16 *)(m + UNIT_HP_MAX) / HEALTH_SHARE : 0;
    }
    if (g->left <= 0) continue;
    if (++g->quiet > QUIET) g->left = 0;
    else if (m[MONSTER_CONTROLLED] && *pause < HOLD) *pause = HOLD;
  }
}

static u32 trap_reaction(const u8 *attack) {
  const u32 reaction = attack[ATTACK_REACTION];
  return reaction == REACTION_PIT || reaction == REACTION_PIT_OTHER || reaction == REACTION_SHOCK
             ? reaction
             : 0;
}

/*
 * Whether a trap with this reaction would catch it, by the game's own tests
 * (EU game_task 0x09AC7FA4): a shock trap one that's in no trap and isn't
 * immune, a pitfall one that isn't in a pitfall.
 */
static int catches(const u8 *m, u32 reaction) {
  if (m[MONSTER_IN_PIT]) return 0;
  if (reaction != REACTION_SHOCK) return 1;
  return !m[MONSTER_IN_SHOCK] &&
         (s8)rf_em_chunks[m[UNIT_TYPE] * EM_CHUNK_BYTES + EM_CHUNK_SHOCK] != -1;
}

/* What this frame's hits so far will take off its health. */
static s32 taken(const u8 *m) {
  const float defense = *(const float *)(m + MONSTER_DEFENSE);
  s32 sum = 0;
  for (u32 p = 0; p < PARTS; p++)
    sum += (s32)((float)((const s16 *)(m + RF_HIT_PART_DAMAGE))[p] * defense);
  return sum;
}

/* For the hits on a monster another console runs (hit-sum.h). */
int rf_sleeps_through(const u8 *m);
int rf_sleeps_through(const u8 *m) {
  for (u32 k = 0; k < MANAGER_SLOTS; k++)
    if (graces[k].monster == m) return (graces[k].left > 0 || graces[k].slept) && !m[MONSTER_CONTROLLED];
  return 0;
}

/* Each hit on a monster, with all it takes, whichever console runs it. */
static void hit(u8 *arg) {
  const struct rf_hit *h = (const struct rf_hit *)arg;
  u8 *m = h->monster;
  struct grace *g = 0;
  for (u32 k = 0; k < MANAGER_SLOTS && !g; k++)
    if (m && graces[k].monster == m) g = &graces[k];
  if (!g) return;
  s8 *pause = (s8 *)(m + MONSTER_STATUS_PAUSE);
  /* Used up or run out, but still under the count for the frames it takes to run down: as during it. */
  if (g->left <= 0 && !g->slept && *pause <= 0) return;
  const int own = *pause > HOLD; /* the game's own 30 frames still run: they're left as they are */
  const u8 *attack = rf_in_ram_words(h->attack) ? h->attack : 0;
  const u32 trap = attack ? trap_reaction(attack) : 0;
  const int tranquilizer = attack && (*(const u16 *)(attack + ATTACK_FLAGS) & ATTACK_TRANQUILIZER);
  if (trap || tranquilizer) {
    /*
     * While the count is up the game throws these away, so the grace ends with
     * one that would do something, and the game answers it. A trap that
     * wouldn't catch it (it's immune, or in one already) isn't a hunter's hit.
     */
    if (!own && (tranquilizer || catches(m, trap))) g->left = *pause = g->slept = 0;
    return;
  }
  /* The game leaves a monster under the count at 1 health: a killing hit kills. */
  if (!own && taken(m) >= *(const s16 *)(m + UNIT_HP)) {
    g->left = *pause = g->slept = 0;
    return;
  }
  g->quiet = 0;
  g->slept = 1;
  const s32 damage = (s32)((float)(h->damage + h->added) * *(const float *)(m + MONSTER_DEFENSE));
  /* The hit that uses it up is slept through too; the next one wakes it. */
  if (damage > 0) g->left -= damage;
}

void rf_sleep_grace_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) graces[k].monster = 0;
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on_hit_taken(hit);
  rf_on_hit_elsewhere(hit);
}
