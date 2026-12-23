/*
 * Poogie follows (poogie.follow): once introduced, Poogie comes along round
 * Pokke Village and into the Gathering Hall, and can be petted there as at
 * home. See src/patches/poogie-follow.ts, which finds the game's addresses on
 * each disc and what the game does.
 *
 * The following is the game's own (Poogie's action 0x8D, and 0x86 to lie down
 * by a hunter who stands still); so far a Poogie happy from a pet did it, in the
 * village alone, and couldn't be petted again. Two calls of the menu hook:
 *
 * - The town's spawner asks spawns(npcs, index, stage) of each row of the
 *   stage's NPC table. Poogie comes unless it sulks after a tumble. Its script,
 *   which says where it starts and what it does first, is ours: beside the
 *   hunter, wherever they came in. The hall's table has no Poogie, so its rows
 *   are copied here with Poogie's after them; the disc's count of them is one more.
 * - The search for whom the hunter can talk to calls consider(town, hunter,
 *   unit, &found, facing) for each NPC, Poogie last. As Poogie is always at
 *   the hunter's heels, it's skipped when anyone else is in reach, and in the
 *   hall when it was petted already, as the game does in the village and the
 *   House. (Doors and boxes have buttons of their own.) The call has a float
 *   in $f12, so nothing here computes with floats before it goes on.
 */
/* @fpu: it places Poogie beside the hunter */
#include "rf.h"

/* Found per disc (src/patches/poogie-follow.ts). */
extern const u8 rf_poogie_spawns[];   /* spawns(npcs, index, stage): whether a table's row does */
extern const u8 rf_poogie_consider[]; /* consider(town, hunter, unit, &found, facing) */
extern u8 *rf_poogie_tables[];        /* the NPC tables, a pointer a stage group */
extern const s32 *rf_poogie_script[]; /* the script a happy Poogie gets in the village */
extern u8 *const rf_poogie_town[];    /* the global holding the town object */
extern const u8 rf_poogie_at[];       /* hunter(players, index) */
extern u8 *const rf_poogie_players[]; /* the global holding the players */

#define GROUP_POKKE 1
#define GROUP_HALL 4

/* An NPC table's row. */
#define ROW_BYTES 0x18
#define ROW_ID 0      /* u8 */
#define ROW_SCRIPT 20 /* its waypoints */
#define HALL_ROWS 8
#define POOGIE_ROW 15 /* in the village's table, its last */
#define POOGIE 0x1d

/* A unit. */
#define NPC_ID 0x480   /* u8 */
#define NPC_NEXT 0x2f4 /* the next found in reach */
#define NPC_RANK 0x2fc /* s16: its place among those found, -1 when it isn't */

#define HUNTER_YAW 0x1f4 /* u32: the way it faces, 0x10000 a turn */

/* Poogie's action: lies there, then gets up and follows once the hunter is off. */
#define RESTS 0x86

#define INTRODUCED 0x1d /* event flag: the hunter has met Poogie */
#define TOWN_POOGIE 0x1c /* u8 in the town object: 0 content, 1 sulking, 2 happy, 3 has tumbled the hunter */
#define CONTENT 0
#define HAPPY 2

#define BESIDE 90.0f /* how far from the hunter it starts */

static u8 *save;
static u8 hall[(HALL_ROWS + 1) * ROW_BYTES] __attribute__((aligned(4)));
static const s32 *own_script; /* the village row's own, for a Poogie not met yet */
/* A waypoint (f32 x, y, z, the action, 0) and the list's end. */
static s32 script[10] = {0, 0, 0, RESTS, 0, -1, -1, -1, -1, -1};

static void start_beside_hunter(void) {
  static const float sides[4][2] = {{BESIDE, 0}, {0, -BESIDE}, {-BESIDE, 0}, {0, BESIDE}}; /* x, z */
  const u8 *hunter = ((u8 * (*)(u8 *, u32)) rf_poogie_at)(*rf_poogie_players, save[SAVE_HUNTER]);
  if (!hunter) return;
  /* A quarter turn from where they face. */
  const float *side = sides[(*(const u32 *)(hunter + HUNTER_YAW) + 0x2000) >> 14 & 3];
  float *at = (float *)script;
  at[0] = *(const float *)(hunter + UNIT_X) + side[0];
  at[1] = *(const float *)(hunter + UNIT_Y);
  at[2] = *(const float *)(hunter + UNIT_Z) + side[1];
}

static void spawns(struct rf_menu *call) {
  const u32 index = call->args[1], stage = call->args[2] & 0xffff;
  if (stage != AREA_POKKE && stage != AREA_HALL) return;
  u8 *poogie = rf_poogie_tables[GROUP_POKKE] + POOGIE_ROW * ROW_BYTES;
  const s32 **row_script = (const s32 **)(poogie + ROW_SCRIPT);
  if (*row_script != script) own_script = *row_script;
  const int met = rf_flag(save, INTRODUCED);
  *row_script = met ? script : own_script;
  /* The tables come anew with the village's code, after every quest. */
  if (stage == AREA_HALL && index == 0) {
    u8 *rows = rf_poogie_tables[GROUP_HALL];
    if (rows != hall) {
      for (u32 k = 0; k < HALL_ROWS * ROW_BYTES; k++) hall[k] = rows[k];
      rf_poogie_tables[GROUP_HALL] = hall;
    }
    for (u32 k = 0; k < ROW_BYTES; k++) hall[HALL_ROWS * ROW_BYTES + k] = poogie[k];
  }
  const u8 *rows = rf_poogie_tables[stage == AREA_HALL ? GROUP_HALL : GROUP_POKKE];
  if (rows[index * ROW_BYTES + ROW_ID] != POOGIE) return;
  if (!met) {
    if (stage == AREA_HALL) {
      call->handled = 1;
      call->result = 0;
    }
    return;
  }
  const u32 mood = (*rf_poogie_town)[TOWN_POOGIE];
  call->handled = 1;
  call->result = mood == CONTENT || mood == HAPPY;
  if (!call->result) return;
  *rf_poogie_script = script;
  start_beside_hunter();
}

static void consider(struct rf_menu *call) {
  u8 *unit = (u8 *)call->args[2];
  const u32 stage = *(const u16 *)(unit + UNIT_AREA);
  if (unit[NPC_ID] != POOGIE || (stage != AREA_POKKE && stage != AREA_HALL)) return;
  const u8 *town = (const u8 *)call->args[0];
  if (!rf_flag(save, INTRODUCED)) return;
  /* After a pet let go too soon it walks to its script's place before it follows on: keep that here. */
  for (u32 k = 0; k < 3; k++) script[k] = *(const s32 *)(unit + UNIT_POSITION + k * 4);
  if (*(u8 *const *)call->args[3] || town[TOWN_POOGIE] != CONTENT) {
    *(u32 *)(unit + NPC_NEXT) = 0;
    *(s16 *)(unit + NPC_RANK) = -1;
    call->handled = 1;
    call->result = 0;
  }
}

static void hook(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled) return;
  if (call->game == rf_poogie_spawns) spawns(call);
  if (call->game == rf_poogie_consider) consider(call);
}

void rf_poogie_follow_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  rf_on(RF_HOOK_MENU, hook);
}
