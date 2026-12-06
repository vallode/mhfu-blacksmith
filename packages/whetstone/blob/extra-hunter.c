/*
 * A fifth hunter (for testing in game, ModsOptions.extraHunter): a prototype
 * of more than four hunters on a quest, offline. src/patches/extra-hunter.ts
 * finds the addresses below and lets the game load a hunter's equipment for
 * all six players, not the first four.
 *
 * The game spawns a hunter unit for each of the six player records (the
 * players table, 0x8C bytes each) that's present, into the same slot of the
 * quest's six units; online, hunters fill 0-3. Departing, the first record
 * (the hunter's own) is copied to the fifth, so the game loads its
 * equipment and spawns it in slot 4. Nothing sends it input, so it stands
 * where it's put: beside the hunter, on the quest's first frame. A second
 * out of the quest, the record is taken away again, so town never sees it.
 */
#include "rf.h"

/* Found per disc. */
extern u8 *const rf_extra_players[]; /* the players table's global */
extern u8 *const rf_extra_units[];   /* the quest's unit manager's global */

#define PLAYERS 0x30 /* the first record, in the table; +0 (u8) is "present" */
#define PLAYER_BYTES 0x8c
#define EXTRA 4
#define UNIT_SLOTS 0x0c /* in the unit manager: 6 unit pointers */
#define POSITIONS 3
static const u16 positions[POSITIONS] = {0x40, 0x200, 0x210}; /* x, y, z floats */
#define BESIDE 150.0f
/* Pad frames without a quest frame before the record goes: once placed, and if it never spawned. */
#define AFTER_QUEST 60
#define NEVER_SPAWNED 3600

enum { IDLE, DEPARTED, PLACED };
static u32 state;
static u32 quiet; /* pad frames since the last quest frame */

static u8 *record(u32 n) {
  u8 *table = *rf_extra_players;
  return table ? table + PLAYERS + n * PLAYER_BYTES : 0;
}

static void load(u8 *arg) {
  const struct rf_load *l = (const struct rf_load *)arg;
  if (l->phase != RF_LOAD_DEPART) return;
  u32 *to = (u32 *)record(EXTRA);
  const u32 *from = (const u32 *)record(0);
  if (!to) return;
  for (u32 k = 0; k < PLAYER_BYTES / 4; k++) to[k] = from[k];
  state = DEPARTED;
  quiet = 0;
}

static void frame(u8 *hud) {
  (void)hud;
  quiet = 0;
  if (state != DEPARTED) return;
  u8 *units = *rf_extra_units;
  if (!units) return;
  u8 *const *slots = (u8 *const *)(units + UNIT_SLOTS);
  u8 *hunter = slots[0], *extra = slots[EXTRA];
  if (!hunter || !extra) return;
  for (u32 k = 0; k < POSITIONS; k++) {
    const float *from = (const float *)(hunter + positions[k]);
    float *to = (float *)(extra + positions[k]);
    to[0] = from[0] + BESIDE;
    to[1] = from[1];
    to[2] = from[2];
  }
  state = PLACED;
}

static void pad(u8 *ctrl) {
  (void)ctrl;
  if (state == IDLE) return;
  if (++quiet < (state == PLACED ? AFTER_QUEST : NEVER_SPAWNED)) return;
  u8 *r = record(EXTRA);
  if (r) r[0] = 0;
  state = IDLE;
}

void rf_extra_hunter_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  state = IDLE;
  quiet = 0;
  rf_on(RF_HOOK_QUEST_LOAD, load);
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_PAD, pad);
}
