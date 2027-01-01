/*
 * One room for the attack hitboxes and the shadow meshes, by turns (quest-room.h). The GE may be a frame behind,
 * reading what the last frame's list has there, so one has it only once the other has let it be for LET_BE frames.
 */
#include "quest-room.h"

#define LET_BE 2

u8 rf_quest_room[RF_QUEST_ROOM_BYTES] __attribute__((aligned(64)));
static u32 turn = RF_ROOM_SHADOWS;
static u32 clock = LET_BE + 1;
static u32 used[2]; /* when each last had it */

void rf_quest_room_tick(int hitboxes) {
  turn = hitboxes ? RF_ROOM_HITBOXES : RF_ROOM_SHADOWS;
  clock++;
}

int rf_quest_room_take(u32 who) {
  if (who != turn || clock - used[!who] <= LET_BE) return 0;
  used[who] = clock;
  return 1;
}
