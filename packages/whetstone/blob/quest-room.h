/*
 * Memory two features take turns with (quest-room.c): the attack hitboxes' vertices while they're on, and the
 * monsters' shadow meshes while they're off. Neither fits the blob's room beside the other.
 */
#ifndef RF_QUEST_ROOM_H
#define RF_QUEST_ROOM_H

#include "rf.h"

#define RF_QUEST_ROOM_BYTES 131328 /* the hitboxes', exactly (hitboxes.c) */
extern u8 rf_quest_room[RF_QUEST_ROOM_BYTES];

enum { RF_ROOM_SHADOWS, RF_ROOM_HITBOXES };

/* Once a scene, by the hitboxes: whether they're on. Without them it's the shadows'. */
void rf_quest_room_tick(int hitboxes);

/* Whether it's who's this frame: asked before each frame's use of it. While it isn't, what they had there is gone. */
int rf_quest_room_take(u32 who);

#endif
