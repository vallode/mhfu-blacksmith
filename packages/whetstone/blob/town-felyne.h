/*
 * The town's Felynes (the Kitchen's chefs, the Comrades at home) as actors: where they stand, who
 * they are, and playing them a motion. For files built for the FPU (@fpu).
 */
#ifndef RF_TOWN_FELYNE_H
#define RF_TOWN_FELYNE_H
#include "rf-util.h"

/* An actor's position is in three copies: at POS_A, UNIT_POSITION and POS_C. */
#define POS_A 0x40
#define POS_C 0x210
#define PLAY_MOTION 0x28  /* a town Felyne's vtable: its blended motion call */
/* Its motion track, whose frame is UNIT_MOTION_FRAME: */
#define TRACK_LENGTH 0x9c /* float: its last frame. There, the Felyne's own script plays it again */
#define RATE 0x488        /* float: a town Felyne's motions' speed, 1 as a rule; 0 holds their pose */
#define NEXT 0x1c4        /* the town's actors, linked */
#define PREV 0x1c8
#define PERSON 0x480      /* u8: what talks; 28 a chef */
#define PERSON_CHEF 28
#define WHICH_CHEF 0x1e6  /* u16: the chef's save record */

/*
 * The town's Felynes have one track, not a body in halves, and load a motion only when it's played:
 * their own call for it (its vtable's, EU 0x09ABDA18) blends from the pose they're in. Its blend, in
 * frames, is a float, in $f12.
 */
static void felyne_play(u8 *a, u32 m, u32 frames_) {
  const u8 *calls = *(const u8 **)a;
  if (!rf_in_ram_words(calls)) return;
  *(float *)(a + RATE) = 1.0f;
  union { float f; u32 bits; } blend = {(float)frames_};
  __asm__ volatile(".set push\n.set hardfloat\nmtc1 %0, $f12\n.set pop" : : "r"(blend.bits));
  ((void (*)(u8 *, u32, const u8 *, s32))*(void *const *)(calls + PLAY_MOTION))(a, m, 0, -1);
}

/* Whether a motion is about to run out. */
static inline int felyne_ending(const u8 *a) {
  return *(const float *)(a + UNIT_MOTION_FRAME) >= *(const float *)(a + TRACK_LENGTH) - 4.0f;
}
#endif
