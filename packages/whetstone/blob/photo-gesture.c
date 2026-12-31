/*
 * Photo mode's Gesture: the hunter makes one of the game's gestures over and over while everything
 * else stands still. Included by photo.c, whose state it reads.
 *
 * The hunter's own update is what the pause skips, so this runs the two parts of it that make a
 * pose: the animator's step (it loads the motion asked for and goes a frame on) and the skeleton's
 * update (the bones' matrices, which the draw and the weapon read); then the hanging parts' of the
 * armor that has them. A gesture that loops does so by itself; one that plays once is started again.
 *
 * Nothing of it reaches the game, or the features that look at the hunter's motion: the gesture's
 * animator is in the hunter only while it takes its step. The pose (the bones, the armor's and the
 * world matrix, so UNIT_PLACE too; UNIT_POSITION stays the game's) has to stay for the draw: the
 * game's is kept, and put back when the gesture is turned off, when photo mode ends, and for each
 * frame Time lets the game run, which has the hunter go on with what they were doing. What a
 * gesture's motion moves the hunter by is added for the pose only.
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

/*
 * The lower body's animation: UNIT_MOTION_FRAME and UNIT_MOTION_STATE, its end and blend; and what
 * else the animator reads.
 */
#define UNIT_MOTION_END 0x9c      /* f32 */
#define UNIT_MOTION_BLENDING 0xbe /* s8: not 0 while it blends in */
#define UNIT_MOTION_OVERLAYS 0x1a8 /* u8 a part: a second motion over it */
#define UNIT_MOTION_STOPPED 0x33c  /* u8: frames a hit holds it still */
#define UNIT_MOTION_SLOWED 0x558   /* u8: frames it's slowed */
#define HUNTER_UPPER_TURN 0x68c    /* s16: the upper body turned to aim */
#define CONTROL_HANGING 0x200      /* of HUNTER_CONTROL: their armor has hanging parts */
#define HUNTER_HANGING 0x6f0       /* how those swing: 4 parts, 0x40 each */
#define HANGING_WORDS (4 * 0x40 / 4)
/* The armor's own skeleton, as UNIT_JOINTS: where a part hangs next is worked out from where it is there. */
#define HUNTER_ARMOR_JOINTS 0xb20
#define HUNTER_ARMOR_JOINT_COUNT 0xb34
#define ARMOR_JOINTS 11 /* kept: the game's table of hanging parts goes up to joint 10 */
#define UNIT_DRAWN 2               /* of UNIT_FLAGS */
#define UNIT_WORLD (UNIT_PLACE - 0x30) /* its world matrix, whose last row the place is */
#define GESTURE_BLEND 6
#define HUNTER_JOINTS 21

struct span {
  u16 at, words;
};
/* The animator's: the model's, the motion asked for, and the rest; and how the hanging parts swing. */
static const struct span animator[] = {{0x50, 0x178 / 4}, {UNIT_MOTION, 0x1c / 4}, {UNIT_MOTION_SLOWED, 1},
                                       {UNIT_MOTION_FLAGS, 1}, {HUNTER_UPPER_TURN, 1}, {HUNTER_MOTION_SPEED, 1},
                                       {HUNTER_HANGING, HANGING_WORDS}};
#define ANIMATOR_SPANS (sizeof animator / sizeof *animator)
#define ANIMATOR_WORDS (0x178 / 4 + 0x1c / 4 + 4 + HANGING_WORDS)
#define WORLD_WORDS 16
#define BONE_WORDS (HUNTER_JOINTS * JOINT_BYTES / 4)

static u8 gesture;     /* the row's choice */
static u8 *actor;      /* the hunter the state kept is of, or 0 */
static u8 *actor_bones;
static u8 *armor_bones;  /* the skeleton its armor's hanging parts are in, or 0 */
static u32 armor_words;
static u8 posed;       /* the gesture's pose is in the hunter, the game's in `pose`; else the other way */
static u8 restart;     /* the motion is to be loaded */
static float drift[3]; /* what the motion has moved them by */
static u32 own_animator[ANIMATOR_WORDS]; /* the gesture's, between its steps */
static u32 pose[WORLD_WORDS + BONE_WORDS + ARMOR_JOINTS * JOINT_BYTES / 4];

static u32 gesture_count(void) {
  if (!rf_photo_animate || !rf_photo_skeleton) return 0;
  return rf_new_gestures_ready ? GESTURES : GESTURES - 1;
}
static int has_gestures(void) { return gesture_count() != 0; }

/* `n` words of the hunter's and of what's kept change places; with `copy`, only the hunter's are taken. */
static void trade(u32 *live, u32 *kept, u32 n, int copy) {
  for (; n--; live++, kept++) {
    const u32 was = *kept;
    *kept = *live;
    if (!copy) *live = was;
  }
}

static void trade_animator(u8 *h, int copy) {
  u32 *kept = own_animator;
  for (u32 s = 0; s < ANIMATOR_SPANS; kept += animator[s++].words)
    trade((u32 *)(h + animator[s].at), kept, animator[s].words, copy);
}

static void trade_pose(u8 *h, int copy) {
  trade((u32 *)(h + UNIT_WORLD), pose, WORLD_WORDS, copy);
  trade((u32 *)actor_bones, pose + WORLD_WORDS, BONE_WORDS, copy);
  trade((u32 *)armor_bones, pose + WORLD_WORDS + BONE_WORDS, armor_words, copy);
}

/* The skeleton of the armor's hanging parts, where it has them; else 0. */
static u8 *armor_of(const u8 *h) {
  if (!rf_photo_hanging || !(*(const u32 *)(h + HUNTER_CONTROL) & CONTROL_HANGING)) return 0;
  u8 *const bones = *(u8 *const *)(h + HUNTER_ARMOR_JOINTS);
  return rf_in_ram_words(bones) ? bones : 0;
}

/* Whether the hunter kept still has the skeletons that were kept. */
static int same_bones(void) {
  return *(u8 *const *)(actor + UNIT_JOINTS) == actor_bones && armor_of(actor) == armor_bones;
}

/*
 * Whether the scene photo mode is in still runs, so its hunter is there to put back; what comes
 * after it may load over them. A quest doesn't end by itself in photo mode: its clock and its end
 * wait even while Time runs.
 */
static int scene_runs(void) { return frames - (in_town ? town_at : quest_at) <= 2; }

/* The hunter as the game has them. */
static void gesture_aside(void) {
  if (!actor || !posed) return;
  posed = 0;
  if (scene_runs() && same_bones()) trade_pose(actor, 0);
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

/*
 * A frame of the gesture, after the game's own if it had one. Called from the scene's frame (hook 0,
 * the town's HUD), never from the pad hook: that also runs once the scene and its hunter are gone.
 */
static void gesture_frame(void) {
  if (!gesture) return;
  u8 *const h = scene_hunter;
  if (!rf_in_ram_words(h)) return;
  u8 *const bones = *(u8 *const *)(h + UNIT_JOINTS);
  if (!rf_in_ram_words(bones) || *(const u32 *)(h + UNIT_JOINT_COUNT) != HUNTER_JOINTS) return;
  if (actor && (actor != h || !same_bones())) {
    gesture_aside();
    actor = 0;
  }
  if (!actor) {
    actor = h, actor_bones = bones, armor_bones = armor_of(h);
    const u32 count = armor_bones ? *(const u32 *)(h + HUNTER_ARMOR_JOINT_COUNT) : 0;
    armor_words = (count < ARMOR_JOINTS ? count : ARMOR_JOINTS) * JOINT_BYTES / 4;
    trade_pose(h, 1);
    trade_animator(h, 1); /* what's in the hunter becomes the gesture's, from the pose they're in */
    *(u32 *)(h + UNIT_MOTION_OVERLAYS) = 0;
    h[UNIT_MOTION_STOPPED] = h[UNIT_MOTION_SLOWED] = 0;
    *(u16 *)(h + HUNTER_UPPER_TURN) = 0;
    *(float *)(h + HUNTER_MOTION_SPEED) = 1.0f;
    restart = 1;
  } else {
    if (!posed) trade_pose(h, 0);
    trade_animator(h, 0);
  }
  posed = 1;

  const int once = !(*(const u16 *)(h + UNIT_MOTION_STATE) & UNIT_MOTION_LOOPS);
  if (restart || (once && !h[UNIT_MOTION_BLENDING] &&
                  *(const float *)(h + UNIT_MOTION_FRAME) >= *(const float *)(h + UNIT_MOTION_END))) {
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
  if (armor_bones && *(const u32 *)(h + UNIT_FLAGS) & UNIT_DRAWN) ((void (*)(u8 *))rf_photo_hanging)(h);
  for (u32 k = 0; k < 3; k++) drift[k] = place[k] - was[k], place[k] = was[k];
  trade_animator(h, 0);
}
