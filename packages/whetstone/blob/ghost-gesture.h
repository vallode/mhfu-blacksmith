#ifndef RF_GHOST_GESTURE_H
#define RF_GHOST_GESTURE_H
#include "rf.h"
#include "game.h"

/*
 * A hunter's gesture (Wave, Dance, Despair ...) posed for a village ghost
 * (ghost-gesture.c): the game's own motion, sampled at any frame onto a set
 * of joints of the blob's, so any number of ghosts make any gestures at once.
 */
#define RF_GESTURE_JOINTS 21
/*
 * The gestures' motions, one after another: a gesture is its motion's place
 * among them, from 1. The last is the motion that ends getting up from
 * Despair: a roll's, from the frame it's over.
 */
#define RF_GESTURE_FIRST 620
#define RF_GESTURE_LAST 640
#define RF_GESTURE_RISE 207
#define RF_GESTURE_RISE_FROM 60
#define RF_GESTURES (RF_GESTURE_LAST - RF_GESTURE_FIRST + 2)

/*
 * A gesture as it's sent and kept: with the turn, which changes each time one
 * starts. The game always stops one before the next starts, but for a frame or
 * two, so the 0 between two alike can go unheard: this tells them apart.
 */
#define RF_GESTURE_TURN 0x20
#define RF_GESTURE_ID(sent) ((sent) & (RF_GESTURE_TURN - 1u))
_Static_assert(RF_GESTURES < RF_GESTURE_TURN, "a gesture is under the turn");

/* How a gesture's motion runs, in its own frames (two a game frame). */
struct rf_gesture_run {
  u16 from; /* its first frame */
  u16 end;  /* its last */
  u16 loop; /* where it goes on from after that, or RF_GESTURE_ONCE */
};
#define RF_GESTURE_ONCE 0xffff

/* How any of a hunter's motions runs, by its lower body's ID; and its pose at `frame`, as rf_gesture_pose's, blended with nothing. */
u32 rf_motion_find(u8 *h, u32 id, struct rf_gesture_run *run);
u32 rf_motion_pose(u8 *h, u32 id, float frame, float (*out)[12]);

/* The gesture the hunter unit `h` is making, 0 for none. */
u32 rf_gesture_of(const u8 *h);
/* How gesture `g` runs, asked through the hunter unit `h`: 0 if its motion isn't there. */
u32 rf_gesture_find(u8 *h, u32 g, struct rf_gesture_run *run);
/*
 * Gesture `g` at `frame`, on `h`'s skeleton, into `out`: each joint's world
 * matrix (the axes' rows, then the place), `weight` (0 to 1) of the way from
 * `base`'s. 0, with `out` untouched or half done, if it can't be.
 */
u32 rf_gesture_pose(u8 *h, u32 g, float frame, float weight, const float (*base)[12], float (*out)[12]);

/*
 * Which vertex buffer each bare copy is drawn from this frame, nearest copy
 * first. A sex has a buffer a pose, from `idle` (standing) on; a copy making a
 * gesture is in a pose of its own, so it's lent one of a walk's or a run's
 * that nobody is in, and keeps it until its gesture ends or somebody walks. A
 * PSP may still be drawing the last frame from them, so a buffer rests a frame
 * between one pose and another, and whoever wants it meanwhile stands, as does
 * a gesture with none to have.
 */
#define RF_BUFFERS 10
struct rf_buffer_ask {
  u8 who;    /* the peer */
  u8 idle;   /* its sex's first buffer */
  u8 pose;   /* which of them its pose's is, from 0 */
  u8 own;    /* it's making a gesture */
  u8 buffer; /* the answer, from `idle` */
};
/* Fills in the answers; `poses` a sex. */
void rf_gesture_buffers(struct rf_buffer_ask *asks, u32 n, u32 poses);

#endif
