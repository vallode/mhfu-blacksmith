/*
 * Poogie follows (poogie.follow): once introduced, Poogie comes along round
 * Pokke Village and into the Gathering Hall, and can be petted there as at
 * home. See src/patches/poogie-follow.ts, which finds the game's addresses on
 * each disc and what the game does.
 *
 * The following is the game's own (Poogie's action 0x8D, and 0x86 to lie down
 * by a hunter who stands still); so far a Poogie happy from a pet did it, in the
 * village alone, and couldn't be petted again. Two calls of hook 8:
 *
 * - The town's spawner asks spawns(npcs, index, stage) of each row of the
 *   stage's NPC table. Poogie comes unless it sulks after a tumble. Its script,
 *   which says where it starts and what it does first, is ours: beside the
 *   hunter, wherever they came in. The hall's table has no Poogie, so its rows
 *   are copied here with Poogie's after them; the disc's count of them is one more.
 * - The search for whom the hunter can talk to calls consider(town, hunter,
 *   unit, &found, facing) for each NPC, Poogie last. As Poogie is always at
 *   the hunter's heels, it's skipped when anyone else is in reach, and when it
 *   was petted already, as the game does in the House. (Doors and boxes have buttons of their own.) The call has a float
 *   in $f12, so nothing here computes with floats before it goes on.
 *
 * And of a tumble's flight out of the hall, and the pet's tunes there:
 *
 * - A Poogie lying down is held still until it gets up, and a pet doesn't have
 *   it get up first. So as a pet starts and turns the stage's music down, it's let go,
 *   or it would never reach the hunter's hand, nor run off after a tumble.
 * - After a tumble the village's Poogie runs home, waypoint by waypoint (0x8B).
 *   Anywhere else it takes aim at the door once and runs that way for 700
 *   frames (0x8A), which suits the House; in the hall it ends up running on the
 *   spot against a table or a wall, then stands there. So there it gets a script of
 *   ours, to the door, and at the door it fades out. Where something holds it on
 *   the way, in the village too, it fades out there. It's put out of the way
 *   then, or the hunter would walk into it.
 * - A town stage loads its tracks from a list, a pair of a slot and a track
 *   each. The hall's doesn't have the pet's, so before the loader looks, it's
 *   given a list of ours with the village's three after its own. Their slots'
 *   sizes are on the disc.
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
extern const u8 rf_poogie_loading[];  /* loading(sound): the track loader asks it first, before each track */
extern const u8 rf_poogie_turn_down[]; /* turn_down(sound, channel, frames, volume): a pet starts */
extern u8 rf_poogie_tracks[];         /* the track loader's table, a row a stage group */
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

#define NPC_STATE 0x288  /* u32 */
#define NPC_HELD 0x20000 /* it lies down: nothing moves it */
#define NPC_ALPHA 0x230  /* u8: 0 isn't drawn */
#define NPC_INDEX 0x4d6  /* s16: where it is in its script */
#define NPC_TIME 0x4dc   /* how long it's been at that */
#define NPC_SCRIPT 0x4e0
#define NPC_FLAGS 0x4e9  /* u8 */
#define NPC_FADES 0x30   /* it fades in and out by how far the camera is */

/* The track loader's table: a row's list, and a list's pairs (u16 slot, u16 track; slot 0xFFFF ends it). */
#define TRACK_ROW_BYTES 12
#define TRACK_LIST 8
#define HALL_TRACKS 8
#define PET_TRACKS 3
#define PET_TRACK 6 /* the first of them in the village's list */

#define HUNTER_YAW 0x1f4 /* u32: the way it faces, 0x10000 a turn */

/* Poogie's action: lies there, then gets up and follows once the hunter is off. */
#define RESTS 0x86
#define STANDS 0x83
#define FLEES 0x8a /* straight on, the way the door was */
#define RUNS 0x8b  /* to its script's waypoint, then on to the next */

#define INTRODUCED 0x1d /* event flag: the hunter has met Poogie */
#define TOWN_POOGIE 0x1c /* u8 in the town object: 0 content, 1 sulking, 2 happy, 3 has tumbled the hunter */
#define CONTENT 0
#define HAPPY 2

#define UNIT_BEFORE 0x210 /* f32 x, y, z: where it was the frame before */
#define BESIDE 90.0f /* how far from the hunter it starts */

static u8 *save;
static u8 *seen; /* Poogie, as the hunter last looked for whom to talk to */
static u8 hall[(HALL_ROWS + 1) * ROW_BYTES] __attribute__((aligned(4)));
static const s32 *own_script; /* the village row's own, for a Poogie not met yet */
/* A waypoint (f32 x, y, z, the action, 0) and the list's end. */
static s32 script[10] = {0, 0, 0, RESTS, 0, -1, -1, -1, -1, -1};

/* Out of the hall after a tumble: to the door to the village. */
#define DOOR 0x4587a000, 0x40a00000, 0x45b68000 /* f32 4340, 5, 5840 */
static const s32 leave[15] = {DOOR, RUNS, 0, DOOR, STANDS, 0, -1, -1, -1, -1, -1};
/* Where it's put once it's out of sight, beyond any wall: by the way it ran, and the end of its way home. */
static const float away_hall[3] = {3056.0f, 0.0f, 11258.0f};
static const float away_pokke[3] = {6194.0f, -704.0f, 8940.0f};

static u16 tracks[(HALL_TRACKS + PET_TRACKS + 1) * 2];

/* The run after a tumble: held when it's come less than HELD_REACH in HELD_CALLS (it runs 8 a frame). */
#define HELD_CALLS 30
#define HELD_REACH 60.0f
#define FADE 16 /* a frame */
static u8 run_calls, fading;
static float run_from[2];

static void act(u8 *unit, u32 action) {
  unit[UNIT_ACTION] = action;
  unit[HUNTER_STEP] = 0;
}

/* Poogie after a tumble, every frame. */
static void leaves(u8 *unit, u32 stage) {
  const float *at = (const float *)(unit + UNIT_POSITION);
  if (!unit[NPC_ALPHA]) return; /* gone */
  if (stage == AREA_HALL && unit[UNIT_ACTION] == FLEES) {
    *(const s32 **)(unit + NPC_SCRIPT) = leave;
    *(s16 *)(unit + NPC_INDEX) = 0;
    *(s32 *)(unit + NPC_TIME) = 0;
    act(unit, RUNS);
    run_calls = fading = 0;
  }
  if (unit[UNIT_ACTION] == STANDS) {
    fading = 1; /* it's there */
  } else if (unit[UNIT_ACTION] != RUNS) {
    run_calls = fading = 0;
    return;
  } else if (!fading) {
    const float dx = at[0] - run_from[0], dz = at[2] - run_from[1];
    if (run_calls == HELD_CALLS && dx * dx + dz * dz < HELD_REACH * HELD_REACH) fading = 1;
    if (run_calls == 0 || run_calls == HELD_CALLS) {
      run_from[0] = at[0];
      run_from[1] = at[2];
      run_calls = 0;
    }
    run_calls++;
  }
  if (!fading) return;
  unit[NPC_FLAGS] &= ~NPC_FADES;
  if (unit[NPC_ALPHA] > FADE) {
    unit[NPC_ALPHA] -= FADE;
    return;
  }
  unit[NPC_ALPHA] = 0;
  fading = 0;
  const float *away = stage == AREA_HALL ? away_hall : away_pokke;
  for (u32 k = 0; k < 3; k++) {
    ((float *)(unit + UNIT_POSITION))[k] = away[k];
    ((float *)(unit + UNIT_BEFORE))[k] = away[k];
  }
  act(unit, STANDS);
}

static void loading(void) {
  u8 *row = rf_poogie_tracks + GROUP_HALL * TRACK_ROW_BYTES;
  const u16 **list = (const u16 **)(row + TRACK_LIST);
  /* The table comes anew with the village's code. */
  if (*list == tracks) return;
  const u16 *pokke = *(const u16 **)(rf_poogie_tracks + GROUP_POKKE * TRACK_ROW_BYTES + TRACK_LIST);
  for (u32 k = 0; k < HALL_TRACKS * 2; k++) tracks[k] = (*list)[k];
  for (u32 k = 0; k < PET_TRACKS; k++) {
    tracks[(HALL_TRACKS + k) * 2] = HALL_TRACKS + k;
    tracks[(HALL_TRACKS + k) * 2 + 1] = pokke[(PET_TRACK + k) * 2 + 1];
  }
  tracks[(HALL_TRACKS + PET_TRACKS) * 2] = 0xffff;
  *list = tracks;
}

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
  seen = 0;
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
  seen = unit;
  /* After a pet let go too soon it walks to its script's place before it follows on: keep that here. */
  for (u32 k = 0; k < 3; k++) script[k] = *(const s32 *)(unit + UNIT_POSITION + k * 4);
  if (*(u8 *const *)call->args[3] || town[TOWN_POOGIE] != CONTENT) {
    *(u32 *)(unit + NPC_NEXT) = 0;
    *(s16 *)(unit + NPC_RANK) = -1;
    call->handled = 1;
    call->result = 0;
  }
  /* Its call was handled, so floats are fine. */
  if (town[TOWN_POOGIE] != CONTENT && town[TOWN_POOGIE] != HAPPY) leaves(unit, stage);
}

static void hook(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled) return;
  if (call->game == rf_poogie_spawns) spawns(call);
  if (call->game == rf_poogie_consider) consider(call);
  if (call->game == rf_poogie_loading) loading();
  if (call->game == rf_poogie_turn_down && seen) *(u32 *)(seen + NPC_STATE) &= ~NPC_HELD;
}

void rf_poogie_follow_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  rf_on(RF_HOOK_MENU, hook);
}
