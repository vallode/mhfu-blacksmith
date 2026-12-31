/*
 * The village ghosts' gestures (village-ghosts.c): a ghost whose player waves
 * or dances does too. The game's animator only poses a unit, and the village
 * has room for few, so this samples the game's motion itself, as the animator
 * does (EU 0x08863198 the curves, 0x088632D8 a joint's matrix): the same
 * joints to within rounding. docs/village-ghosts.md, "Gestures".
 *
 * A motion is u32 0x80000002, its bones, its size, whether it loops and the
 * frame it loops to (float), then a record a bone; a record is its channels'
 * mask, their count, its size, then the channels: u16 bit (0-2 scale, 3-5
 * rotation, 6-8 place), a format, u32 keys, u32 size, then the keys, 8 bytes:
 * s16 value, u16 frame, s16 slope in and out, a Hermite curve. The legs' bones
 * are in one motion, the upper body's in the one 100 after it, each in the
 * skeleton's order. Mirrored in mhfu-extract/src/models/motion.ts.
 */
#include "ghost-gesture.h"
#include "new-gestures.h"

#define VTABLE_MOTION 0x20  /* the hunter class's motion(unit, id): its record, or 0 */
#define MOTION_MAGIC 0x80000002u
#define MOTION_BONES 0x04
#define MOTION_LOOPS 0x0c
#define MOTION_LOOP_TO 0x10
#define MOTION_FIRST 0x14
#define BONE_CHANNELS 0x04
#define BONE_SIZE 0x08
#define BONE_FIRST 0x0c
#define CHANNEL_KEYS 0x04
#define CHANNEL_SIZE 0x08
#define CHANNEL_FIRST 0x0c

/* A joint: the body part whose motion moves it, its parent, and its own place (scale, turn, place). */
#define JOINT_PART 0x114
#define JOINT_REST 0x120
#define JOINT_PARENT 0x144
#define PARTS 2
#define VALUES 9 /* scale, rotation and place, x y z each */

#define HALF_TURN 8192.0f /* a rotation's unit */
#define PI 3.14159265f

struct key {
  s16 value;
  u16 frame;
  s16 in, out;
};

static const u8 *motion_of(u8 *h, u32 id) {
  if (rf_new_gestures_ready) rf_new_gestures_ready();
  const u8 *const *vtable = *(const u8 *const **)h;
  const u8 *m = (const u8 *)rf_call8(vtable[VTABLE_MOTION / 4], (u32)h, id, 0, 0, 0, 0, 0, 0);
  if (!m || (u32)m & 3 || *(const u32 *)m != MOTION_MAGIC) return 0;
  return m;
}

u32 rf_gesture_of(const u8 *h) {
  if (h[UNIT_ACTION_GROUP] != GROUP_GESTURE) return 0;
  const u32 motion = *(const u16 *)(h + UNIT_MOTION);
  if (motion == RF_GESTURE_RISE) return RF_GESTURES;
  return motion >= RF_GESTURE_FIRST && motion <= RF_GESTURE_LAST ? motion - RF_GESTURE_FIRST + 1 : 0;
}

/* Gesture `g`'s lower body motion. */
static u32 motion_id(u32 g) { return g == RF_GESTURES ? RF_GESTURE_RISE : RF_GESTURE_FIRST - 1 + g; }

u32 rf_motion_find(u8 *h, u32 id, struct rf_gesture_run *run) {
  const u8 *m = motion_of(h, id);
  if (!m) return 0;
  u32 end = 0;
  const u8 *bone = m + MOTION_FIRST;
  for (u32 b = *(const u32 *)(m + MOTION_BONES); b; b--) {
    const u8 *channel = bone + BONE_FIRST;
    for (u32 c = *(const u32 *)(bone + BONE_CHANNELS); c; c--) {
      const u32 keys = *(const u32 *)(channel + CHANNEL_KEYS);
      const struct key *k = (const struct key *)(channel + CHANNEL_FIRST);
      if (keys && k[keys - 1].frame > end) end = k[keys - 1].frame;
      channel += *(const u32 *)(channel + CHANNEL_SIZE);
    }
    bone += *(const u32 *)(bone + BONE_SIZE);
  }
  run->from = 0;
  run->end = (u16)end;
  run->loop = RF_GESTURE_ONCE;
  if (*(const u32 *)(m + MOTION_LOOPS)) {
    const u32 to = (u32)(s32) * (const float *)(m + MOTION_LOOP_TO);
    run->loop = (u16)(to < end ? to : 0);
  }
  return 1;
}

u32 rf_gesture_find(u8 *h, u32 g, struct rf_gesture_run *run) {
  if (!g || g > RF_GESTURES || !rf_motion_find(h, motion_id(g), run)) return 0;
  if (g == RF_GESTURES) run->from = RF_GESTURE_RISE_FROM;
  return 1;
}

/* A channel's value at `frame`: held before its first key and after its last. */
static float sample(const struct key *k, u32 keys, float frame) {
  if (!keys) return 0;
  const struct key *last = k + keys - 1;
  if (frame <= (float)k->frame) return (float)k->value;
  if (frame >= (float)last->frame) return (float)last->value;
  /* The first key at or past the frame, by halves: a dance has dozens. */
  const struct key *b = last;
  while (k + 1 < b) {
    const struct key *mid = k + (b - k) / 2;
    if ((float)mid->frame < frame) k = mid;
    else b = mid;
  }
  const float span = (float)(b->frame - k->frame);
  if (span <= 0) return (float)b->value;
  const float t = (frame - (float)k->frame) / span, t2 = t * t, t3 = t2 * t;
  const float to = 3.0f * t2 - 2.0f * t3;
  return (float)k->value + to * (float)(b->value - k->value) +
         span * ((t3 - 2.0f * t2 + t) * (float)k->out + (t3 - t2) * (float)b->in);
}

/* sin and cos of a turn in a rotation's units, however many times round. */
static void turn(float a, float *s, float *c) {
  a *= 2.0f / HALF_TURN; /* in quarter turns */
  const s32 q = (s32)(a + (a < 0 ? -0.5f : 0.5f));
  a = (a - (float)q) * (PI / 2.0f); /* an eighth of a turn at most */
  const float a2 = a * a;
  const float sn = a * (1.0f - a2 / 6.0f * (1.0f - a2 / 20.0f * (1.0f - a2 / 42.0f)));
  const float cs = 1.0f - a2 / 2.0f * (1.0f - a2 / 12.0f * (1.0f - a2 / 30.0f));
  const u32 quarter = (u32)q & 3;
  *s = quarter == 0 ? sn : quarter == 1 ? cs : quarter == 2 ? -sn : -cs;
  *c = quarter == 0 ? cs : quarter == 1 ? -sn : quarter == 2 ? -cs : sn;
}

/* A joint's own matrix (row vectors): scaled, turned about x, y, then z, and placed. */
static void own_matrix(const float *v, float *m) {
  float sx, cx, sy, cy, sz, cz;
  turn(v[3], &sx, &cx);
  turn(v[4], &sy, &cy);
  turn(v[5], &sz, &cz);
  const float rows[3][3] = {{cy, 0, -sy}, {sx * sy, cx, sx * cy}, {cx * sy, -sx, cx * cy}};
  for (u32 r = 0; r < 3; r++) {
    const float a = rows[r][0], b = rows[r][1];
    m[r * 3] = v[r] * (a * cz - b * sz);
    m[r * 3 + 1] = v[r] * (a * sz + b * cz);
    m[r * 3 + 2] = v[r] * rows[r][2];
    m[9 + r] = v[6 + r];
  }
}

u32 rf_motion_pose(u8 *h, u32 id, float frame, float (*out)[12]) {
  const u8 *joints = *(const u8 *const *)(h + UNIT_JOINTS);
  if (!joints) return 0;
  const u8 *bone[PARTS];
  u32 left[PARTS];
  for (u32 p = 0; p < PARTS; p++) {
    const u8 *m = motion_of(h, id + p * UNIT_MOTION_UPPER);
    if (!m) return 0;
    bone[p] = m + MOTION_FIRST;
    left[p] = *(const u32 *)(m + MOTION_BONES);
  }
  for (u32 j = 0; j < RF_GESTURE_JOINTS; j++) {
    const u8 *joint = joints + j * JOINT_BYTES;
    const u32 part = *(const u16 *)(joint + JOINT_PART);
    if (part >= PARTS || !left[part]) return 0;
    left[part]--;
    float v[VALUES];
    for (u32 k = 0; k < VALUES; k++) {
      v[k] = ((const float *)(joint + JOINT_REST))[k];
      if (k >= 3 && k < 6) v[k] *= HALF_TURN / PI;
    }
    const u8 *channel = bone[part] + BONE_FIRST;
    for (u32 c = *(const u32 *)(bone[part] + BONE_CHANNELS); c; c--) {
      const u32 bit = *(const u16 *)channel;
      for (u32 k = 0; k < VALUES; k++) {
        if (bit != 1u << k) continue;
        const float x = sample((const struct key *)(channel + CHANNEL_FIRST), *(const u32 *)(channel + CHANNEL_KEYS), frame);
        v[k] = k >= 3 && k < 6 ? x : x * (1.0f / 16.0f);
      }
      channel += *(const u32 *)(channel + CHANNEL_SIZE);
    }
    bone[part] += *(const u32 *)(bone[part] + BONE_SIZE);
    float m[12];
    own_matrix(v, m);
    /* A parent always comes before its children. */
    const u8 *parent = *(const u8 *const *)(joint + JOINT_PARENT);
    const float *up = 0;
    for (u32 k = 0; k < j && !up; k++) {
      if (joints + k * JOINT_BYTES == parent) up = out[k];
    }
    for (u32 r = 0; r < 4; r++) {
      for (u32 c = 0; c < 3; c++) {
        out[j][r * 3 + c] = !up ? m[r * 3 + c]
                                : m[r * 3] * up[c] + m[r * 3 + 1] * up[3 + c] + m[r * 3 + 2] * up[6 + c] +
                                      (r == 3 ? up[9 + c] : 0);
      }
    }
  }
  return 1;
}

u32 rf_gesture_pose(u8 *h, u32 g, float frame, float weight, const float (*base)[12], float (*out)[12]) {
  if (!g || g > RF_GESTURES || !rf_motion_pose(h, motion_id(g), frame, out)) return 0;
  if (weight >= 1.0f) return 1;
  for (u32 j = 0; j < RF_GESTURE_JOINTS; j++) {
    for (u32 k = 0; k < 12; k++) out[j][k] = base[j][k] + (out[j][k] - base[j][k]) * weight;
  }
  return 1;
}

static u8 lent[RF_BUFFERS]; /* the peer whose gesture each buffer held last frame, + 1 */
static u32 last_drawn;      /* the buffers drawn from last frame */

void rf_gesture_buffers(struct rf_buffer_ask *asks, u32 n, u32 poses) {
  u32 wanted = 0, drawn = 0;
  u8 now[RF_BUFFERS];
  for (u32 b = 0; b < RF_BUFFERS; b++) now[b] = 0;
  for (u32 i = 0; i < n; i++) {
    struct rf_buffer_ask *a = &asks[i];
    a->buffer = 0;
    if (a->own) continue;
    const u32 b = a->idle + a->pose;
    wanted |= 1u << b;
    /* Its own gesture's had faded into this pose already: no rest. */
    if (!lent[b] || lent[b] == a->who + 1) a->buffer = a->pose;
  }
  /* Those that have one keep it, before anyone is lent another. */
  for (u32 pass = 0; pass < 2; pass++) {
    for (u32 i = 0; i < n; i++) {
      struct rf_buffer_ask *a = &asks[i];
      if (!a->own || a->buffer) continue;
      for (u32 p = 1; p < poses && !a->buffer; p++) {
        const u32 b = a->idle + p;
        if (wanted & 1u << b || now[b]) continue;
        if (pass ? !(last_drawn & 1u << b) : lent[b] == a->who + 1) {
          now[b] = (u8)(a->who + 1);
          a->buffer = (u8)p;
        }
      }
    }
  }
  for (u32 i = 0; i < n; i++) drawn |= 1u << (asks[i].idle + asks[i].buffer);
  for (u32 b = 0; b < RF_BUFFERS; b++) lent[b] = now[b];
  last_drawn = drawn;
}
