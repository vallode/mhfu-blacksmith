/*
 * Photo mode's Gesture: the hunter makes one of the game's gestures over and over while everything
 * else stands still. Included by photo.c, whose state it reads.
 *
 * The hunter's own update is what the pause skips, so this runs the two parts of it that make a
 * pose: the animator's step (it loads the motion asked for and goes a frame on) and the skeleton's
 * update (the bones' matrices, which the draw and the weapon read); then the hanging parts' of the
 * armor that has them. A gesture that loops does so by itself; one that plays once is started again.
 *
 * Nothing of it reaches the game: what those two change in the hunter and in their bones is kept as
 * it was, and put back when the gesture is turned off, when photo mode ends, and for each frame Time
 * lets the game run, which has the hunter go on with what they were doing. What a gesture's motion
 * moves the hunter by is added for the pose only.
 */
#include "new-gestures.h"

/* animate(hunter), skeleton(hunter), and the hanging parts' update(hunter); weak: 0 where not found,
 * and there's no row. */
__attribute__((weak)) extern const u8 rf_photo_animate[];
__attribute__((weak)) extern const u8 rf_photo_skeleton[];
__attribute__((weak)) extern const u8 rf_photo_hanging[];
/* silhouette.c's: the bones turned round for Left-handed. */
__attribute__((weak)) void rf_mirror_hunter(u8 *h);

/* The page's order and spelling; Shrug is ours, where it's on the disc. */
static const struct {
  const char *name;
  u16 motion;
} gestures[] = {
    {"Off", 0},        {"Wave", 620},     {"Bow", 621},      {"Greet", 640},   {"Call", 633},
    {"Dance", 630},    {"Cheer", 622},    {"Nod Head", 632}, {"Praise", 627},  {"Taunt", 628},
    {"Frustrtd", 625}, {"Shake Hd", 631}, {"Despair", 623},  {"Shrug", 634},
};
#define GESTURES (sizeof gestures / sizeof *gestures)

/* The animation's fields in a hunter. */
#define CHANNEL_FRAME 0x90 /* the lower body's: f32 frame, then its rate, where it loops to, its end */
#define CHANNEL_END 0x9c
#define CHANNEL_FLAGS 0xbc /* u16: bit 1, it loops */
#define CHANNEL_BLEND 0xbe /* s8: not 0 while it blends in */
#define CHANNEL_LOOPS 2
#define OVERLAYS 0x1a8     /* u8 a part: a second motion over it */
#define MOTION_STOPPED 0x33c /* u8: frames a hit holds it still */
#define MOTION_SLOWED 0x558  /* u8: frames it's slowed */
#define UPPER_TURN 0x68c     /* s16: the upper body turned to aim */
#define HANGING_FLAGS 0x410
#define HANGING 0x200
#define UNIT_DRAWN 2
#define GESTURE_BLEND 6
#define HUNTER_JOINTS 21

/* What the two change, in words: the world matrix and the animator, then the motion asked for and the rest. */
static const struct {
  u16 at, words;
} spans[] = {{0x10, 0x1b8 / 4}, {UNIT_MOTION, 0x1c / 4}, {MOTION_SLOWED, 1},
             {UNIT_MOTION_FLAGS, 1}, {UPPER_TURN, 1}, {HUNTER_MOTION_SPEED, 1}};
#define SPAN_WORDS (0x1b8 / 4 + 0x1c / 4 + 4)
#define BONE_WORDS (HUNTER_JOINTS * JOINT_BYTES / 4)

static u8 gesture;     /* the row's choice */
static u8 *actor;      /* the hunter whose state `aside` has, or 0 */
static u8 *actor_bones;
static u8 acting_now;  /* the gesture's state is in the hunter, the game's in `aside`; else the other way */
static u8 restart;     /* the motion is to be loaded */
static float drift[3]; /* what the motion has moved them by */
static u32 aside[SPAN_WORDS + BONE_WORDS];

static u32 gesture_count(void) {
  if (!rf_photo_animate || !rf_photo_skeleton) return 0;
  return rf_new_gestures_ready ? GESTURES : GESTURES - 1;
}
static int has_gestures(void) { return gesture_count() != 0; }

/* The hunter's state and `aside` change places; with `copy`, `aside` takes the hunter's. */
static void trade(u8 *h, int copy) {
  u32 *to = aside;
  for (u32 s = 0; s <= sizeof spans / sizeof *spans; s++) {
    const int bones = s == sizeof spans / sizeof *spans;
    u32 *from = bones ? (u32 *)actor_bones : (u32 *)(h + spans[s].at);
    for (u32 n = bones ? BONE_WORDS : spans[s].words; n--; from++, to++) {
      const u32 was = *to;
      *to = *from;
      if (!copy) *from = was;
    }
  }
}

/* The hunter as the game has them. */
static void gesture_aside(void) {
  if (!actor || !acting_now) return;
  acting_now = 0;
  /* Still the unit it was: photo mode also ends where the game has gone on without it. */
  if (*(u8 *const *)(actor + UNIT_JOINTS) == actor_bones) trade(actor, 0);
  else actor = 0;
}

static void gesture_over(void) {
  gesture_aside();
  actor = 0;
  gesture = 0;
}

static void choose_gesture(s32 by) {
  const u8 was = gesture;
  gesture = (u8)step_in((s8)gesture, by, 0, (s32)gesture_count() - 1);
  if (gesture == was) return;
  restart = 1;
  if (!gesture) gesture_over();
}

/* A frame of the gesture, after the game's own if it had one. */
static void gesture_frame(void) {
  if (!gesture) return;
  u8 *const h = scene_hunter;
  if (!rf_in_ram_words(h)) return;
  u8 *const bones = *(u8 *const *)(h + UNIT_JOINTS);
  if (!rf_in_ram_words(bones) || *(const u32 *)(h + UNIT_JOINT_COUNT) != HUNTER_JOINTS) return;
  if (actor != h || actor_bones != bones) {
    actor = h, actor_bones = bones;
    trade(h, 1);
    *(u32 *)(h + OVERLAYS) = 0;
    h[MOTION_STOPPED] = h[MOTION_SLOWED] = 0;
    *(u16 *)(h + UPPER_TURN) = 0;
    *(float *)(h + HUNTER_MOTION_SPEED) = 1.0f;
    restart = 1;
  } else if (!acting_now) {
    trade(h, 0);
  }
  acting_now = 1;

  const int once = !(*(const u16 *)(h + CHANNEL_FLAGS) & CHANNEL_LOOPS);
  if (restart || (once && !h[CHANNEL_BLEND] && *(const float *)(h + CHANNEL_FRAME) >= *(const float *)(h + CHANNEL_END))) {
    restart = 0;
    drift[0] = drift[1] = drift[2] = 0.0f;
    if (rf_new_gestures_ready) rf_new_gestures_ready();
    rf_set_motion(h, gestures[gesture].motion, 0, GESTURE_BLEND);
  }
  float *const place = (float *)(h + UNIT_POSITION), was[3] = {place[0], place[1], place[2]};
  for (u32 k = 0; k < 3; k++) place[k] += drift[k];
  ((void (*)(u8 *))rf_photo_animate)(h);
  ((void (*)(u8 *))rf_photo_skeleton)(h);
  if (rf_mirror_hunter) rf_mirror_hunter(h);
  if (rf_photo_hanging && *(const u32 *)(h + UNIT_FLAGS) & UNIT_DRAWN && *(const u32 *)(h + HANGING_FLAGS) & HANGING)
    ((void (*)(u8 *))rf_photo_hanging)(h);
  for (u32 k = 0; k < 3; k++) drift[k] = place[k] - was[k], place[k] = was[k];
}
