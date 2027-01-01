/*
 * Following the hunter between areas (chase.c): which areas a monster's
 * species can get to, and sending it where a feature wants as its AI picks an
 * area. Nothing here works where rf_chase_found() is 0.
 *
 * A monster aware of a hunter who isn't in its area is pinned where it stands
 * by the game, walking on the spot. One a chase is after sets MONSTER_FOLLOWS
 * every frame (monsters.c clears it before the boosters), which lifts that.
 */
#ifndef RF_CHASE_H
#define RF_CHASE_H
#include "monsters.h"

/* A monster's route mode (MONSTER_ROUTE_MODE). */
#define MODE_STEP 2 /* to a place in its area: a list of the species' and an index, not areas */
#define MODE_AREA 3
#define MODE_MOVE 9 /* op 3F: following an exit path from its movement table */
#define OPERAND_UNIT_AREA 10 /* op 06's operand for the area a unit is in, kept as MODE_AREA */

/* Whether this disc's area-change AI ops were found. */
int rf_chase_found(void);
/* How many stages the quest's map has, 0 where it can't be told, and its Base Camp. */
u32 rf_chase_stages(u16 *camp);
/* The same area, by day or by night. */
int rf_chase_same_stage(u16 a, u16 b);
/* Whether `m`'s species can get from area `from` to `goal`. */
int rf_chase_reachable(const u8 *m, u16 from, u16 goal);
/* The area op 3F takes `m` to next, on the shortest way to `goal`; 0xFFFF for none. */
u16 rf_chase_exit(const u8 *m, u16 from, u16 goal);
/* Whether `m`'s species has no walks between areas (op 06), only exits (op 3F). */
int rf_chase_exits_only(const u8 *m);
/* Whether op 3F has exits for `m`'s species from `area`. */
int rf_chase_has_exits(const u8 *m, u16 area);
/* Whether `m` is on its way out of `area`. */
int rf_chase_leaving(const u8 *m, u16 area);
/* Whether `m` is in the air, a trap or an ailment: its AI is to be left to it. */
int rf_chase_busy(const u8 *m);
/* After its current move, `m`'s AI decides afresh from its first state; 0 while a reaction runs. */
int rf_chase_restart(u8 *m, u16 area);
/* Whether `m` is in the air, or taking off or landing. */
static inline int rf_chase_flying(const u8 *m) {
  const u8 posture = m[MONSTER_POSTURE];
  return posture == POSTURE_AIR || (!posture && m[UNIT_ACTION_GROUP] == GROUP_FLIGHT);
}
/* Whether a Dung Bomb is driving `m` out of its area (dung.c, where that's in), a hunter who
 * hit it since or not: its area time is run out all the same. */
__attribute__((weak)) int rf_dung_drives(const u8 *m);
static inline int rf_chase_driven(const u8 *m) {
  return rf_dung_drives && rf_dung_drives(m);
}
/*
 * `m` kept in `area`, the hunter's, if it's on its way out of there: 1 as it's
 * turned back. 0 if it isn't leaving, a Dung Bomb drives it, or it can't be
 * turned yet: ask again the next frame.
 */
int rf_chase_recall(u8 *m, u16 area);
/*
 * For one that's chasing, each frame, wherever it is: a move in the air that
 * finds no place to fly to in its area goes on to the last one there, as on
 * every other console.
 */
void rf_chase_aim(u8 *m);
/* `m`, on its way by op 06, sent to `goal` instead. */
void rf_chase_route(u8 *m, u16 goal);
/* `m`, on its way by op 06, made to follow a hunter now in `goal`, by the shortest way from where
 * it is. Not one with no goal. */
void rf_chase_redirect(u8 *m, u16 goal);
static inline int rf_chase_turned(const u8 *m) {
  return *(const u16 *)(m + MONSTER_ROUTE_MODE) == MODE_AREA &&
         *(const u16 *)(m + MONSTER_ROUTE_GOAL) == *(const u16 *)(m + UNIT_AREA);
}
/* Whether `m`, turned back in the air (rf_chase_recall), is still flying out: the game clears its
 * goal as it comes in. Not one brought down on the way. */
static inline int rf_chase_turning(const u8 *m) {
  return rf_chase_flying(m) && rf_chase_turned(m);
}
/* Whether it was brought down before it had turned: that route would have it fly out again. */
static inline int rf_chase_downed(const u8 *m) {
  return !rf_chase_flying(m) && rf_chase_turned(m);
}
/* `m` aware of hunter `hi` and engaged with them, as the game leaves one that has seen them;
 * not while an unaware one is in a reaction. */
void rf_chase_notice(u8 *m, u32 hi);
/*
 * `m`'s AI made to decide afresh with the hunter in `goal`, its own area or
 * another; 1 once it has, or if it's already on its way there. 0 while it's in
 * a reaction or the air: ask again the next frame.
 */
int rf_chase_decide(u8 *m, u16 goal);
/*
 * The reason to call `m` to move on with (MONSTER_MOVE_REASON), where its
 * species leaves an area only when called; 0 for one that leaves by itself.
 */
u8 rf_chase_call_reason(const u8 *m);
/*
 * Asked as `m`'s AI picks an area to leave for, by op 3F (`is_move`) or op 06:
 * 1 with the area it's to make for in *goal, or 0 to leave it be. The first
 * that answers has it; at most 2.
 */
typedef int (*rf_chaser)(u8 *m, int is_move, u16 *goal);
void rf_add_chaser(rf_chaser fn);

#endif
