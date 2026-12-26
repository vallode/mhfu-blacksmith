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
#define MODE_STEP 2
#define MODE_AREA 3
#define MODE_MOVE 9 /* op 3F: following an exit path from its movement table */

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
