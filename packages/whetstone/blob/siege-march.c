/*
 * Siege monsters march faster (monsterAi.siegeMarch): Lao-Shan Lung, Ashen
 * Lao-Shan Lung and Shen Gaoren walk through the Fortress twice as fast while
 * no hunter is in their area. src/patches/siege-march.ts says what the game
 * does.
 *
 * Their walk is their animation's, so this is the game's own bonus to that
 * (MONSTER_SPEED_BONUS), put back the frame a hunter is in the area: a fight
 * is as the game has it. Never in the last area, where the Fortress itself
 * would fall sooner. Online each game does the same with what it sees of the
 * party, and the one that runs the monster decides.
 *
 * On the quest frame, which runs with the HUD hidden too.
 */
/* @fpu: its animations' frames and speeds are floats */
#include "monsters.h"
#include "rf-util.h"

/* Found per disc (src/patches/monster-hp.ts). */
extern u8 *const rf_party_players[]; /* the players, as unit(players, place) takes them */
extern const u8 rf_party_unit[];     /* unit(players, place): a place's unit, or 0 */

#define MARCH_SPEED 100 /* percent: twice as fast */

/* The Fortress's areas before the last (12), in the order they're walked. */
static const u16 MARCH[] = {14, 30, 28, 11};

/* f32, in each of its four animations: the frame it's at, and how far it went a frame last. */
#define CHANNEL_FRAME 0x90
#define CHANNEL_SPEED 0x94
#define CHANNEL_BYTES 0x40
#define CHANNELS 4

/* Per manager slot: the monster this sped up, and the bonus it had. */
static struct {
  u8 *monster;
  u8 bonus;
} sped[MANAGER_SLOTS];

static int marches(const u8 *m) {
  if (!(m[UNIT_FLAGS] & 1) || !rf_monster_is_siege(m) || *(const s16 *)(m + UNIT_HP) <= 0) return 0;
  const u16 area = *(const u16 *)(m + UNIT_AREA);
  for (u32 k = 0; k < sizeof MARCH / sizeof *MARCH; k++)
    if (MARCH[k] == area) return 1;
  return 0;
}

/* Whether the party is known, and none of it is in `m`'s area. */
static int alone(const u8 *m) {
  u8 *players = *rf_party_players;
  if (!rf_in_ram_words(players)) return 0;
  int seen = 0;
  for (u32 k = 0; k < MAX_HUNTERS; k++) {
    const u8 *h = (const u8 *)rf_call8(rf_party_unit, (u32)players, k, 0, 0, 0, 0, 0, 0);
    if (!rf_in_ram_words(h) || !(h[UNIT_FLAGS] & 1)) continue;
    if (*(const u16 *)(h + UNIT_AREA) == *(const u16 *)(m + UNIT_AREA)) return 0;
    seen = 1;
  }
  return seen;
}

/*
 * Sets its bonus, without its moves losing a moment to the change. Each frame
 * the game moves an animation on by its speed, then looks for the moments of
 * the move (a footstep, its next step: FRAME_AT) from there to as far again.
 * With the bonus alone changed the next frame goes further than was looked at,
 * or less far: moments are lost, or come twice. So the animation is moved by
 * the difference, and goes on from where the last look ended. Returns 0, with
 * nothing changed, in a move's first frames, too early to go back that far.
 */
static int pace(u8 *m, u8 bonus) {
  const float next = 2.0f * (*(const float *)(m + MONSTER_RATE) * ((float)(100 + bonus) / 100.0f));
  if (*(const float *)(m + CHANNEL_FRAME) + *(const float *)(m + CHANNEL_SPEED) < next) return 0;
  for (u32 k = 0; k < CHANNELS; k++) {
    float *at = (float *)(m + CHANNEL_FRAME + k * CHANNEL_BYTES);
    const float from = at[0] + at[1] - next; /* at[1]: its speed */
    if (from >= 0) at[0] = from;
  }
  m[MONSTER_SPEED_BONUS] = bonus;
  return 1;
}

static void frame(u8 *hud) {
  (void)hud;
  u8 *manager = *rf_monsters;
  if (!rf_game_task_loaded() || !rf_in_ram_words(manager)) return;
  for (u32 slot = 0; slot < MANAGER_SLOTS; slot++) {
    u8 *m = *(u8 **)(manager + MANAGER_MONSTERS + slot * 4);
    if (!rf_in_ram_words(m)) m = 0;
    if (sped[slot].monster != m) sped[slot].monster = 0;
    if (!m) continue;
    const u8 bonus = m[MONSTER_SPEED_BONUS];
    if (marches(m) && alone(m)) {
      /* Moves set and clear it: what the game last had is what goes back. */
      if (!sped[slot].monster || bonus != MARCH_SPEED) sped[slot].bonus = bonus;
      sped[slot].monster = m;
      if (bonus < MARCH_SPEED) pace(m, MARCH_SPEED);
    } else if (sped[slot].monster) {
      if (bonus == MARCH_SPEED) pace(m, sped[slot].bonus);
      sped[slot].monster = 0;
    }
  }
}

/* The village has lobby_task where game_task was: the quest is over, and the next one's monsters are others. */
static void pad(u8 *p) {
  (void)p;
  if (rf_game_task_loaded()) return;
  for (u32 slot = 0; slot < MANAGER_SLOTS; slot++) sped[slot].monster = 0;
}

void rf_siege_march_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  for (u32 slot = 0; slot < MANAGER_SLOTS; slot++) sped[slot].monster = 0;
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_PAD, pad);
}
