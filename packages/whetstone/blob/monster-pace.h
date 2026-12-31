/*
 * A monster's speed bonus (MONSTER_SPEED_BONUS), changed without its moves
 * losing a moment. Included with the FPU on (monsters.c, which has it as
 * rf_monster_pace for the rest, and siege-march.c).
 *
 * A move looks for its moments (a spawn, a footstep, its next step: FRAME_AT,
 * EU 0x08864348) from its animation's frame to a step ahead. Each tick its
 * action's code looks, then the game moves the animation on by the speed the
 * bonus makes, then its attacks' code looks. So with the bonus alone raised
 * the next step goes past where both last looked to, and what's between is
 * lost. The animation is moved back by the difference instead. The attacks'
 * code then goes on from where it was; the action's code, which hasn't looked
 * from this frame yet, sees at most the end of its last look twice. Both can't
 * be exact, and a moment lost is the worse: an attack with nothing to see, or
 * a move that never ends. Lowered, the action's code is told how far to look,
 * and only the attacks' code can see the end of its last look twice.
 *
 * A motion's first step is to be the game's own, as many have a moment right
 * there: Khezu's discharge starts its electricity at frame 2, and a first step
 * of 2.2 went past it. The game clears the bonus for a new move but not for a
 * move's next motion, so whoever raised it puts the game's back between
 * motions (monster_between_motions).
 */
#ifndef RF_MONSTER_PACE_H
#define RF_MONSTER_PACE_H
#include "rf.h"

/* Its four animations: UNIT_MOTION_FRAME and UNIT_MOTION_SPEED are the first's. */
#define CHANNEL_BYTES 0x40
#define CHANNELS 4

/*
 * Its motion is over, about to be another's, or not begun: a new action whose
 * first frame, which starts its motion, is the next one; or the last motion
 * still blends into this one, and every look says no.
 */
static int monster_between_motions(const u8 *m) {
  return !m[UNIT_STEP] || m[UNIT_MOTION_BLENDING] ||
         !(*(const u16 *)(m + UNIT_MOTION_STATE) & (UNIT_MOTION_PLAYING | UNIT_MOTION_LOOPS));
}

/*
 * Returns 0, with nothing changed, where it can't be raised yet: between
 * motions, or in one too young to go back that far. Ask again the next frame.
 */
static int monster_pace(u8 *m, u8 bonus) {
  const u8 now = m[MONSTER_SPEED_BONUS];
  if (bonus == now) return 1;
  const float next = 2.0f * (*(const float *)(m + MONSTER_RATE) * ((float)(100 + bonus) / 100.0f));
  const float frame = *(const float *)(m + UNIT_MOTION_FRAME);
  if (bonus > now &&
      (monster_between_motions(m) || frame <= 0 || frame + *(const float *)(m + UNIT_MOTION_SPEED) < next))
    return 0;
  for (u32 k = 0; k < CHANNELS; k++) {
    float *at = (float *)(m + UNIT_MOTION_FRAME + k * CHANNEL_BYTES);
    float *speed = (float *)(m + UNIT_MOTION_SPEED + k * CHANNEL_BYTES); /* how far the action's code looks */
    if (bonus < now) {
      if (*speed > next) *speed = next;
      continue;
    }
    /* One that's over and held at its end can go back too: the game puts it there every tick. */
    const float from = *at + *speed - next;
    if (*at <= 0 || from < 0 || *speed >= next) continue; /* not in use, or not to go back */
    *at = from;
    *speed = next;
  }
  m[MONSTER_SPEED_BONUS] = bonus;
  return 1;
}
#endif
