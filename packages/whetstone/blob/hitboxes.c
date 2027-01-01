/*
 * Attack hitboxes (the hud.attackHitboxes option, and a setting in Whetstone's
 * START menu entry): every monster attack that can hit right now is marked in
 * red. One on the ground leaves a ring on the floor under it, which fades out
 * over a few frames behind it, so a tail's sweep or a charge shows as a trail;
 * one in the air, a fireball or a raised head, gets a bubble round it, on a
 * stem down to its ring on the floor. See ../docs/hud.md and
 * src/patches/hitboxes.ts, which finds the game's addresses below on each
 * disc. It only reads game state.
 *
 * Every quest frame the live attacks' shapes are placed in the world as the
 * game places them. Each is laid flat on the floor under it (floor.h) as a
 * stadium: its two ends' circles and the band between, drawn as rings round
 * its middle line. One whose lowest point is off the floor also gets the same
 * shape facing the camera, brought to its front so the limb it's round
 * doesn't hide it. The scene's draw then draws the floor's rings of the last
 * TRAIL frames, the newest first, and this frame's bubbles, as an object of
 * ours after all the ground (as the area exit glow's, area-exits.c), tested
 * against the scene's depth. Each pixel is shaded once by each of the two,
 * by the newest on it: the first sets a bit of the framebuffer's alpha (the
 * stencil, as wounds.c uses it), which keeps the rest off, and the same
 * strips drawn again with colour off take the bits away.
 *
 * Built with the FPU (single precision only: Allegrex has no doubles), so
 * nothing here may use a double.
 */
/* @fpu: places 3D shapes and lays them on the floor */
#include "rf.h"
#include "rf-util.h"
#include "floor.h"
#include "quest-room.h"

/* Found per disc (src/patches/hitboxes.ts). */
extern u8 *const rf_attacks[];          /* the global holding the attack objects' pool */
extern u32 *rf_hitboxes_list[];         /* the global holding where the next GE command goes */
extern const u8 rf_hitboxes_draw[];     /* the scene's draw, draw(scene): hook 8's `game` */
extern u8 *const rf_hitboxes_collision[]; /* the global holding the stage's collision */
/* A constant, not an address: the disc's default, off 0 or on 1, + 1 (an extern's address is never 0). */
extern const u8 rf_hitboxes_mode[];

#define MODES 2 /* off, on */

static u8 *save;

/* On or off: as chosen in game (kept in Whetstone's save data), else the disc's. */
static u32 on(void) {
  const struct rf_save_data *d = rf_save_data();
  u32 chosen = d ? d->hitboxes : 0;
  return chosen && chosen <= MODES ? chosen - 1 : (u32)rf_hitboxes_mode - 1;
}

/* The pool: a list of live attack objects. */
#define ATTACK_LIST 0x502c
/* An attack object. */
#define NEXT 0x4
#define OWNER_NONE 0xe    /* 0xFF: no owner */
#define OWNER_MONSTER 0xf /* 0: a hunter's, else a monster's */
#define STATE 0x14        /* 2: can hit (the only state the game tests) */
#define STATE_LIVE 2
#define OWNER_SLOT 0x15 /* the owner's monster manager slot */
#define AREA 0x18       /* u16, as the entity's */
#define SHAPES 0x34
#define POSITION 0x40     /* where code puts it: joints 0x7E (start) and 0x7F */
#define POSITION_END 0x50 /* joint 0x7E's end */

/* Shape records, 0x28 bytes: s16 joint (-1 ends), s16 type, f32 radius, start, end. */
#define SHAPE_BYTES 0x28
#define SHAPE_TYPE 0x2
#define SHAPE_RADIUS 0xc
#define SHAPE_START 0x10
#define SHAPE_END 0x1c
#define SPHERE 0
#define CAPSULE 1
#define JOINT_SWEPT 0x7d /* placed by its owner's code: left out */
#define JOINT_LINE 0x7e  /* from POSITION to POSITION_END */
#define JOINT_POINT 0x7f /* offsets from POSITION */
#define MAX_SHAPES 16

/* How a shape's height above the floor fades its ring there: whole up to REACH, gone at twice it. */
#define REACH 180.0f /* about a hunter's height */
/* A shape whose lowest point is this far over the floor is in the air: it gets a bubble. */
#define AIRBORNE 30.0f
#define UNDER 0.8f /* the floor's ring under a shape in the air, of a whole one */
/* Where the floor under a shape is looked for: from this far below its lowest point, up to its middle. */
#define DEPTH 2000.0f
#define LIFT 4.0f /* above the floor, so the ground doesn't swallow it */
/* A bubble fades out as it nears the camera, from its radius NEAR of its distance to NEAR + NEAR_FADE, and its floor ring takes over. */
#define NEAR 0.18f
#define NEAR_FADE 0.12f
#define STEM 2.5f /* a stem's half width */

typedef struct {
  float x, y, z;
} vec3;

/* The trail: a frame's rings on the floor are drawn for this many frames, fading. */
#define TRAIL 12
#define PER_FRAME 24
/*
 * A footprint, on the floor or facing the camera: its ends, the way along it
 * and out to its side (the plane it lies in), its radius, how strong it is,
 * of 255, and which kind it is.
 */
struct print {
  vec3 a, b, u, n;
  float r;
  u32 strength;
  u32 kind;
};
#define KIND_FLOOR 0  /* on the floor, with a trail */
#define KIND_BUBBLE 1 /* round a shape in the air, facing the camera: no trail */
#define KIND_STEM 2   /* from a bubble down to the floor */
static struct print prints[TRAIL][PER_FRAME];
static u8 print_count[TRAIL];
static u32 newest; /* the frame in `prints` the latest footprints are in */

/*
 * A footprint is drawn as rings round its middle line, each at a part of its
 * radius plus a width of the world's (a rim as wide however big the shape),
 * with an alpha each, and strips between them. A ring is SEGMENTS + 1 points
 * round each end, and the first again.
 */
#define SEGMENTS 8
#define OUTLINE (2 * (SEGMENTS + 1) + 1)
#define MAX_RINGS 6
#define MAX_DRAWN 48
#define UNCACHED 0x40000000
#define RED 0x283cff /* ABGR */

struct look {
  u32 rings;
  float at[MAX_RINGS];  /* of the radius */
  float off[MAX_RINGS]; /* added, in the world's units */
  u8 alpha[MAX_RINGS];
};
/* On the floor: a crisp edge, the inside barely tinted. */
static const struct look ring = {6, {0.0f, 0.78f, 0.86f, 0.96f, 1.0f, 1.05f}, {0}, {18, 25, 210, 210, 120, 0}};
/* In the air: clear in the middle, thickening to the rim, as a glass ball looks. */
static const struct look glass = {
    6, {0.0f, 0.55f, 1.0f, 1.0f, 1.0f, 1.0f}, {0.0f, 0.0f, -12.0f, -4.0f, 0.0f, 3.0f}, {0, 12, 70, 230, 230, 0}};
static const struct look stem = {3, {0.0f, 1.0f, 1.0f}, {0.0f, 0.0f, 2.0f}, {190, 190, 0}};
static const struct look *const looks[3] = {&ring, &glass, &stem}; /* by kind */
/* The trail's rings are at most this much of a live one's, of 255. */
#define TRAIL_PART 150

struct vertex {
  u32 colour;
  s16 x, y, z, pad;
};
/* Two sets, a frame each: the GE reads a frame's list while the next is built. In the room the shadows' meshes have while these are off. */
typedef struct vertex vertex_set[MAX_DRAWN][MAX_RINGS][OUTLINE];
#define vertices ((vertex_set *)rf_quest_room)
_Static_assert(sizeof(vertex_set[2]) == RF_QUEST_ROOM_BYTES, "the room is two sets");
static u32 buffer;
/* The strips between each two rings, as indices into a footprint's vertices. */
static u8 strips[MAX_RINGS - 1][OUTLINE * 2] __attribute__((aligned(16)));
_Static_assert(MAX_RINGS * OUTLINE <= 256, "a footprint's vertices are indexed by a byte");

/* GE commands: the number in the top byte. */
#define VADDR 0x01000000
#define IADDR 0x02000000
#define PRIM 0x04000000
#define BASE 0x10000000
#define VTYPE 0x12000000
#define OFFSET 0x13000000
#define LIGHTING 0x17000000
#define CULL 0x1d000000
#define TEXTURE 0x1e000000
#define FOG 0x1f000000
#define BLEND 0x21000000
#define ALPHA_TEST 0x22000000
#define STENCIL 0x24000000
#define WORLD_NUMBER 0x3a000000
#define WORLD_DATA 0x3b000000
#define SHADE 0x50000000
#define STENCIL_TEST 0xdc000000
#define STENCIL_OP 0xdd000000
#define DEPTH_TEST 0xde000000
#define BLEND_MODE 0xdf000000
#define BLEND_SOURCE 0xe0000000
#define BLEND_TARGET 0xe1000000
#define DEPTH_KEEP 0xe7000000
#define COLOUR_KEEP 0xe8000000
#define ALPHA_KEEP 0xe9000000 /* the framebuffer's alpha is the stencil: ours is its top bit */
#define OTHER_BITS 0x7f

#define S16_POSITIONS 0x100 /* 3D, which the GE takes as 32768ths */
#define COLOURS_8888 0x1c
#define U8_INDICES 0x800
#define STRIP_PRIM 0x40000 /* PRIM's kind: a triangle strip */
#define NEARER_OR_EQUAL 5
#define BY_ALPHA 0x32 /* the new times its alpha, the old times the rest */
#define SMOOTH 1
#define ALWAYS 0x80ff01  /* stencil: passes always */
#define NOT_SET 0x80ff03 /* passes while the pixel's bit isn't set */
#define SET 0x020000
#define CLEAR 0x010000

static float sqrt_f(float x) {
  float r;
  __asm__("sqrt.s %0, %1" : "=f"(r) : "f"(x));
  return r;
}

/* p · m, row vector times a 4×4 matrix's first three columns, w = 1. */
static vec3 transform(const float *m, vec3 p) {
  vec3 r;
  r.x = p.x * m[0] + p.y * m[4] + p.z * m[8] + m[12];
  r.y = p.x * m[1] + p.y * m[5] + p.z * m[9] + m[13];
  r.z = p.x * m[2] + p.y * m[6] + p.z * m[10] + m[14];
  return r;
}

static vec3 load(const u8 *at) {
  const float *f = (const float *)at;
  vec3 r = {f[0], f[1], f[2]};
  return r;
}

static vec3 add(vec3 a, vec3 b) {
  vec3 r = {a.x + b.x, a.y + b.y, a.z + b.z};
  return r;
}
static vec3 sub(vec3 a, vec3 b) {
  vec3 r = {a.x - b.x, a.y - b.y, a.z - b.z};
  return r;
}
static vec3 scale(vec3 a, float k) {
  vec3 r = {a.x * k, a.y * k, a.z * k};
  return r;
}
static float dot(vec3 a, vec3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static vec3 cross(vec3 a, vec3 b) {
  vec3 r = {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
  return r;
}

/* This frame's footprints are being laid: the floor, the camera, and the owner's height when there's no floor. */
static const u8 *floor_now;
static const float *view_now;
static float owner_y;

/* The floor under a point, below `top`: or the owner's feet. */
static float ground(float x, float z, float top) {
  float y = owner_y;
  if (floor_now) floor_at(floor_now, x, z, top - DEPTH, top + 1.0f, &y);
  return y;
}

static void put(vec3 a, vec3 b, vec3 u, vec3 n, float r, float k, u32 kind) {
  if (!(k > 0.0f) || !(r > 0.0f) || print_count[newest] >= PER_FRAME) return;
  if (k > 1.0f) k = 1.0f;
  prints[newest][print_count[newest]++] = (struct print){a, b, u, n, r, (u32)(s32)(k * 255.0f), kind};
}

/* Flat on the floor at `a` and `b`'s heights, lifted off it. */
static void flat(vec3 a, vec3 b, float r, float k) {
  float ux = b.x - a.x, uz = b.z - a.z;
  const float length = sqrt_f(ux * ux + uz * uz);
  if (length >= 1.0f) {
    ux /= length;
    uz /= length;
  } else {
    ux = 1.0f;
    uz = 0.0f;
  }
  a.y += LIFT;
  b.y += LIFT;
  put(a, b, (vec3){ux, 0.0f, uz}, (vec3){-uz, 0.0f, ux}, r, k, KIND_FLOOR);
}

/* Facing the camera, from `a` to `b`. */
static void face(vec3 a, vec3 b, float r, float k, u32 kind) {
  const float *v = view_now;
  const vec3 right = {v[0], v[4], v[8]}, up = {v[1], v[5], v[9]}, back = {v[2], v[6], v[10]};
  const vec3 d = sub(b, a);
  vec3 along = add(scale(right, dot(d, right)), scale(up, dot(d, up)));
  const float length = sqrt_f(dot(along, along));
  along = length >= 1.0f ? scale(along, 1.0f / length) : right;
  put(a, b, along, cross(back, along), r, k, kind);
}

/*
 * A bubble round a shape in the air, from `a` to `b`, on a stem down to the
 * floor at `floor_y`: brought to its front, so the limb it's round doesn't
 * hide it, and faded as its nearest point nears the camera. How much of it
 * is drawn, 0 to 1.
 */
static float bubble(vec3 a, vec3 b, float r, float floor_y) {
  const float *v = view_now;
  /* The camera, from the view: -t times the turn's transpose. */
  const vec3 camera = {-(v[12] * v[0] + v[13] * v[1] + v[14] * v[2]), -(v[12] * v[4] + v[13] * v[5] + v[14] * v[6]),
                       -(v[12] * v[8] + v[13] * v[9] + v[14] * v[10])};
  const vec3 d = sub(b, a);
  const float length2 = dot(d, d);
  float t = length2 > 1.0f ? dot(sub(camera, a), d) / length2 : 0.0f;
  t = t < 0.0f ? 0.0f : t > 1.0f ? 1.0f : t;
  const vec3 to = sub(camera, add(a, scale(d, t)));
  const float distance = sqrt_f(dot(to, to));
  if (!(distance > 1.0f)) return 0.0f;
  const float near = r / distance; /* how much of the view it takes */
  const float k = near <= NEAR ? 1.0f : 1.0f - (near - NEAR) / NEAR_FADE;
  if (!(k > 0.0f)) return 0.0f;
  const vec3 forward = scale(to, (r < distance * 0.5f ? r : distance * 0.5f) / distance);
  face(add(a, forward), add(b, forward), r, k, KIND_BUBBLE);
  const vec3 low = a.y < b.y ? a : b;
  if (low.y - r > floor_y + LIFT)
    face((vec3){low.x, floor_y + LIFT, low.z}, (vec3){low.x, low.y - r, low.z}, STEM, k, KIND_STEM);
  return k < 1.0f ? k : 1.0f;
}

/* A shape swept from `a` to `b` (a == b for a sphere): its ring on the floor, and a bubble if it's in the air. */
static void lay(vec3 a, vec3 b, float radius) {
  if (!(radius > 0.0f)) return;
  const float ga = ground(a.x, a.z, a.y), gb = ground(b.x, b.z, b.y);
  const vec3 fa = {a.x, ga, a.z}, fb = {b.x, gb, b.z};
  /* Its lowest point over the floor there: high ones fade. */
  const float over_a = a.y - radius - ga, over_b = b.y - radius - gb;
  const float over = over_a < over_b ? over_a : over_b;
  const float fade = over <= REACH ? 1.0f : 2.0f - over / REACH;
  if (over <= AIRBORNE || !view_now) {
    flat(fa, fb, radius, fade);
    return;
  }
  /* The floor's ring is whole again as the bubble fades near the camera, so the attack still shows. */
  const float shown = bubble(a, b, radius, a.y < b.y ? ga : gb);
  flat(fa, fb, radius, fade * (1.0f - (1.0f - UNDER) * shown));
}

/* One shape record of an attack its monster owns, placed as the game places it. */
static void shape(const u8 *attack, const u8 *m, const u8 *s) {
  s16 joint = *(const s16 *)s;
  s16 type = *(const s16 *)(s + SHAPE_TYPE);
  if (type != SPHERE && type != CAPSULE) return;
  float radius = *(const float *)(s + SHAPE_RADIUS);
  vec3 start = load(s + SHAPE_START);
  vec3 end = type == CAPSULE ? load(s + SHAPE_END) : start;
  if (joint == JOINT_LINE) {
    lay(load(attack + POSITION), load(attack + POSITION_END), radius);
  } else if (joint == JOINT_POINT) {
    vec3 at = load(attack + POSITION);
    lay(add(at, start), add(at, end), radius);
  } else if (joint >= 0 && joint < JOINT_SWEPT) {
    const u8 *joints = *(u8 *const *)(m + UNIT_JOINTS);
    if (!joints) return;
    const float *matrix = (const float *)(joints + joint * JOINT_BYTES + JOINT_MATRIX);
    radius *= *(const float *)(m + UNIT_SCALE);
    lay(transform(matrix, start), transform(matrix, end), radius);
  }
}

static u32 seen; /* the quest's frame came before this scene: there's a quest, and footprints are fresh */

/* Every frame of a quest, before its scene: the frame's footprints, the oldest frame's dropped. */
static void frame(u8 *hud) {
  if (on() != 1 || (rf_photo_on && rf_photo_on())) return;
  if (!rf_game_task_loaded()) return;
  seen = 1;
  if (!rf_played(save)) return; /* the trail holds still behind the pause */
  newest = (newest + 1) % TRAIL;
  print_count[newest] = 0;
  u8 *manager = *rf_monsters, *pool = *rf_attacks;
  u8 *hunter = *(u8 **)(hud + HUD_HUNTER);
  if (!manager || !pool || !hunter) return;
  const u8 *collision = *rf_hitboxes_collision;
  floor_now = rf_in_ram(collision) ? *(const u8 *const *)(collision + COLLISION_FLOOR) : 0;
  const u8 *renderer = *rf_camera;
  view_now = rf_in_ram(renderer) ? (const float *)(renderer + CAMERA_VIEW) : 0;
  if (!rf_in_ram(floor_now)) floor_now = 0;
  u16 area = *(u16 *)(hunter + UNIT_AREA);
  u32 guard = 0;
  for (u8 *attack = *(u8 **)(pool + ATTACK_LIST); attack && guard < 64;
       attack = *(u8 **)(attack + NEXT), guard++) {
    if (attack[STATE] != STATE_LIVE || attack[OWNER_NONE] == 0xff || !attack[OWNER_MONSTER]) continue;
    if (*(u16 *)(attack + AREA) != area || attack[OWNER_SLOT] >= MANAGER_SLOTS) continue;
    u8 *m = *(u8 **)(manager + MANAGER_MONSTERS + attack[OWNER_SLOT] * 4);
    const u8 *s = *(u8 **)(attack + SHAPES);
    if (!m || !s) continue;
    owner_y = *(const float *)(m + UNIT_Y);
    for (u32 k = 0; k < MAX_SHAPES && *(const s16 *)s != -1; k++, s += SHAPE_BYTES) shape(attack, m, s);
  }
}

static s16 clamp(float v) {
  if (v > 32767.0f) return 32767;
  if (v < -32768.0f) return -32768;
  return (s16)(s32)v;
}

/* cos and sin of a SEGMENTS-th of a half turn. */
#define STEP_COS 0.9238795f
#define STEP_SIN 0.3826834f

/* A footprint's rings, in its look, `strength` of 255. */
static void footprint(struct vertex *v, const struct print *p, const struct look *look, u32 strength) {
  for (u32 ring = 0; ring < look->rings; ring++) {
    const u32 c = (look->alpha[ring] * strength / 255) << 24 | RED;
    float r = p->r * look->at[ring] + look->off[ring];
    if (r < 0.0f) r = 0.0f;
    struct vertex *first = v;
    /* Round b's end from one side to the other, then a's back. */
    for (u32 end = 0; end < 2; end++) {
      const float sign = end ? -1.0f : 1.0f;
      const vec3 centre = end ? p->a : p->b;
      /* Out to the side, turned towards the way along (sign × u). */
      float cs = 1.0f, sn = 0.0f;
      for (u32 k = 0; k <= SEGMENTS; k++) {
        const vec3 o = scale(add(scale(p->n, cs), scale(p->u, sn)), sign * r);
        *v++ = (struct vertex){c, clamp(centre.x + o.x), clamp(centre.y + o.y), clamp(centre.z + o.z), 0};
        const float turned = cs * STEP_COS - sn * STEP_SIN;
        sn = sn * STEP_COS + cs * STEP_SIN;
        cs = turned;
      }
    }
    *v++ = *first;
  }
}

static u32 world(float value) {
  union {
    float f;
    u32 bits;
  } v = {value};
  return WORLD_DATA | v.bits >> 8;
}

static u32 drawn, drawn_floor; /* footprints in this frame's set, and of them on the floor (first) */
static u8 drawn_rings[MAX_DRAWN];

static u32 *strips_of(u32 *out, u32 from, u32 to) {
  const u32 index = (u32)strips;
  for (u32 k = from; k < to; k++) {
    const u32 v = (u32)vertices[buffer][k];
    *out++ = BASE | (v >> 8 & 0x0f0000);
    *out++ = VADDR | (v & 0xffffff);
    for (u32 ring = 0; ring + 1 < drawn_rings[k]; ring++) {
      const u32 at = index + ring * OUTLINE * 2;
      *out++ = BASE | (at >> 8 & 0x0f0000);
      *out++ = IADDR | (at & 0xffffff);
      *out++ = PRIM | STRIP_PRIM | OUTLINE * 2;
    }
  }
  return out;
}

/* Our object's draw, called by the game with the object in $a0, which it takes none of. */
static void draw_prints(void) {
  const u8 *renderer = *rf_camera;
  if (!rf_in_ram(renderer) || !drawn) return;
  const float *view = (const float *)(renderer + CAMERA_VIEW);
  u32 *out = *rf_hitboxes_list;
  *out++ = OFFSET;
  *out++ = VTYPE | S16_POSITIONS | COLOURS_8888 | U8_INDICES;
  *out++ = LIGHTING;
  *out++ = TEXTURE;
  *out++ = ALPHA_TEST;
  *out++ = CULL;
  *out++ = FOG;
  *out++ = SHADE | SMOOTH;
  *out++ = BLEND | 1;
  *out++ = BLEND_MODE | BY_ALPHA;
  *out++ = BLEND_SOURCE | 0xffffff;
  *out++ = BLEND_TARGET | 0xffffff;
  *out++ = DEPTH_TEST | NEARER_OR_EQUAL;
  *out++ = DEPTH_KEEP | 1;
  *out++ = ALPHA_KEEP | OTHER_BITS;
  *out++ = STENCIL | 1;
  *out++ = STENCIL_TEST | NOT_SET;
  *out++ = STENCIL_OP | SET;
  /* The view, scaled up from the 32768ths: the GE's own view is the identity. */
  *out++ = RF_FRAME_TAG(prints); /* for 60 FPS (frames60.c): the footprints are one model */
  *out++ = WORLD_NUMBER;
  for (u32 row = 0; row < 4; row++)
    for (u32 column = 0; column < 3; column++)
      *out++ = world(view[row * 4 + column] * (row < 3 ? 32768.0f : 1.0f));
  out = strips_of(out, 0, drawn_floor);
  /* The same again, with colour off, to take our bits off. */
  *out++ = COLOUR_KEEP | 0xffffff;
  *out++ = STENCIL_TEST | ALWAYS;
  *out++ = STENCIL_OP | CLEAR;
  out = strips_of(out, 0, drawn_floor);
  if (drawn > drawn_floor) { /* the bubbles and stems, the same way, after: they're on top of the floor's */
    *out++ = COLOUR_KEEP;
    *out++ = STENCIL_TEST | NOT_SET;
    *out++ = STENCIL_OP | SET;
    out = strips_of(out, drawn_floor, drawn);
    *out++ = COLOUR_KEEP | 0xffffff;
    *out++ = STENCIL_TEST | ALWAYS;
    *out++ = STENCIL_OP | CLEAR;
    out = strips_of(out, drawn_floor, drawn);
  }
  /* As the game usually has what we set; culling is off here, and what follows counts on it. */
  *out++ = COLOUR_KEEP;
  *out++ = ALPHA_KEEP;
  *out++ = STENCIL;
  *out++ = LIGHTING | 1;
  *out++ = TEXTURE | 1;
  *out++ = ALPHA_TEST | 1;
  *out++ = FOG | 1;
  *out++ = BLEND;
  *out++ = BLEND_MODE | BY_ALPHA;
  *out++ = BLEND_SOURCE | 0xffffff;
  *out++ = BLEND_TARGET | 0xffffff;
  *out++ = DEPTH_KEEP;
  *rf_hitboxes_list = out;
}

struct node {
  const void *const *vtable;
  u32 flags;
  struct node *next;
  float depth;
};
#define DRAW 3
/* The scene's layer they go last in, with its buckets: the area exit glow's (area-exits.c). */
#define GROUND 6
#define BUCKETS 8
#define MAX_OBJECTS 256

static const void *const vtable[DRAW + 1] = {0, 0, 0, (const void *)draw_prints};
static struct node node = {vtable, 0, 0, 0.0f};

/* The floor's rings of the last TRAIL frames, the newest first, then this frame's bubbles and stems, into this frame's set. */
static void build(void) {
  static u32 indexed;
  if (!indexed) { /* the strips' indices, once, where the GE reads them */
    indexed = 1;
    u8 *index = (u8 *)((u32)strips | UNCACHED);
    for (u32 ring = 0; ring + 1 < MAX_RINGS; ring++)
      for (u32 k = 0; k < OUTLINE; k++) {
        index[ring * OUTLINE * 2 + k * 2] = (u8)(ring * OUTLINE + k);
        index[ring * OUTLINE * 2 + k * 2 + 1] = (u8)((ring + 1) * OUTLINE + k);
      }
  }
  buffer ^= 1;
  drawn = 0;
  for (u32 air = 0; air < 2; air++) {
    for (u32 age = 0; age < (air ? 1 : TRAIL); age++) {
      const u32 f = (newest + TRAIL - age) % TRAIL;
      const u32 fade = age ? TRAIL_PART * (TRAIL - age) / TRAIL : 255;
      for (u32 k = 0; k < print_count[f] && drawn < MAX_DRAWN; k++) {
        const struct print *p = &prints[f][k];
        if ((p->kind != KIND_FLOOR) != air) continue;
        const struct look *look = looks[p->kind];
        footprint((struct vertex *)((u32)vertices[buffer][drawn] | UNCACHED), p, look, p->strength * fade / 255);
        drawn_rings[drawn++] = (u8)look->rings;
      }
    }
    if (!air) drawn_floor = drawn;
  }
}

/* The scene's draw: puts our object after all the ground, while a quest's frame says to. */
static void scene(u8 *arg) {
  const struct rf_menu *m = (const struct rf_menu *)arg;
  if (m->game != rf_hitboxes_draw) return;
  const u32 fresh = seen;
  seen = 0;
  rf_quest_room_tick(on() == 1);
  if (!fresh) {
    for (u32 f = 0; f < TRAIL; f++) print_count[f] = 0;
    return;
  }
  if (!rf_quest_room_take(RF_ROOM_HITBOXES)) return;
  build();
  if (!drawn) return;
  struct node **buckets = *(struct node ***)(m->args[0] + SCENE_BUCKETS + GROUND * 4);
  if (!buckets) return;
  struct node **tail = &buckets[BUCKETS - 1];
  for (u32 k = 0; *tail; k++) {
    if (k >= MAX_OBJECTS) return;
    tail = &(*tail)->next;
  }
  node.next = 0;
  *tail = &node;
}

/* --- The setting, in Whetstone's START menu entry (menu.c), when the disc has it. --- */

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

static const char *const mode_names[MODES] = {"OFF", "ON"};
static void set_on(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < MODES) d->hitboxes = (u8)(choice + 1);
}
static const struct rf_setting setting = {
    "Attack hitboxes",
    "Mark each monster attack\nthat can hit you right\nnow: a red ring on the\nground, and a bubble\nround those in the air.",
    mode_names,
    MODES,
    on,
    set_on,
    RF_GROUP_NUMBERS,
    .kind = RF_ROW_SWITCH,
};

void rf_hitboxes_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_MENU, scene);
  if (rf_add_setting) rf_add_setting(&setting);
}
