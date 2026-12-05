/*
 * Area exit glow (the hud.areaExits option, and a setting in Whetstone's
 * START menu entry): in a quest, the ground glows faintly along the edge of
 * every zone of the current area that takes the hunter to another one. The
 * glow is the ground's own colours, brightened: sharpest on the edge, fading
 * a few steps into the zone. See src/patches/area-exits.ts, which finds the
 * game's addresses below on each disc and describes the zones. It only reads
 * game state.
 *
 * Each zone's outline is laid on the stage's floor collision once an area,
 * as triangle strips; where the floor under it is missing or outside the
 * zone's heights (the hunter couldn't set it off there) the glow tapers off.
 * Every frame the strips are drawn in the 3D scene, tested against its depth,
 * by an object of ours that goes last among the solid things, as the hunter's
 * silhouette's does (silhouette.c). What's drawn is added to the scene as
 * its own colour times ours (a grey), so each pixel of ground is only made
 * brighter.
 *
 * Built with the FPU (single precision only), like hitboxes.c.
 */
#include "rf.h"

/* Found per disc (src/patches/area-exits.ts). */
extern u32 *rf_exits_list[];          /* the global holding where the next GE command goes */
extern u8 *const rf_exits_camera[];   /* the global holding the renderer: its view */
extern const u8 rf_exits_draw[];      /* the scene's draw, draw(scene): hook 8's `game` */
extern u8 *const rf_exits_stages[];   /* the global the two getters below take */
extern const u8 rf_exits_zones[];     /* zones(stages): the current area's exit zones */
extern const u8 rf_exits_count[];     /* count(stages): how many, a signed byte */
extern u8 *const rf_exits_collision[]; /* the global holding the stage's collision */
/* A constant, not an address: the disc's default, off 0 or on 1, + 1. */
extern const u8 rf_exits_mode[];

/* A zone, 0x34 bytes: where it is, and where it takes the hunter. */
#define ZONE_BYTES 0x34
#define ZONE_SHAPE 0x2 /* s16 */
#define ZONE_FROM 0x4  /* f32 x, y, z: the circle's centre, or the corridor's one end */
#define ZONE_RADIUS 0x10
#define ZONE_HEIGHT 0x14 /* it reaches this far up from its y */
#define ZONE_TO 0x18     /* the corridor's other end */
#define CIRCLE 0
#define CORRIDOR 1

/* The collision: its floor, a grid of cells, each a list of triangles ended by -1. */
#define COLLISION_FLOOR 0x214
#define CELL_WIDTH 0x0 /* u32, as the three after it */
#define CELL_DEPTH 0x4
#define CELLS_X 0x8
#define CELLS_Z 0xc
#define GRID 0x18
#define TRIANGLE_POINTS 0x4  /* three f32 x, y, z */
#define TRIANGLE_NORMAL 0x28 /* f32 x, y, z, then the plane's d */
#define FLAT 0.3f            /* the least of a floor's normal that points up */
#define MAX_TRIANGLES 512    /* a cell's, at most */

#define HUD_HUNTER 0x530
#define HUNTER_AREA 0x29a

/* The scene, as silhouette.c has it. */
#define SCENE_BUCKETS 0x1bc
#define SOLID 5
#define BUCKETS 32
#define MAX_OBJECTS 256
#define VIEW 0xb80 /* the renderer's view matrix, 4 × 4, row vectors */

/* GE commands: the number in the top byte. */
#define VADDR 0x01000000
#define PRIM 0x04000000
#define BASE 0x10000000
#define VTYPE 0x12000000
#define OFFSET 0x13000000
#define LIGHTING 0x17000000
#define CULL 0x1d000000
#define FOG 0x1f000000        /* off, or it'd add its own colour over the ground's */
#define ALPHA_TEST 0x22000000 /* the game has it on, and it drops what's translucent */
#define SHADE 0x50000000
#define BLEND_SOURCE 0xe0000000
#define BLEND_TARGET 0xe1000000
#define TEXTURE 0x1e000000
#define BLEND 0x21000000
#define WORLD_NUMBER 0x3a000000
#define WORLD_DATA 0x3b000000
#define DEPTH_TEST 0xde000000
#define BLEND_MODE 0xdf000000
#define DEPTH_KEEP 0xe7000000

#define S16_POSITIONS 0x100 /* 3D, which the GE takes as 32768ths */
#define COLOURS_565 0x10
#define STRIP 0x40000 /* PRIM's kind: a triangle strip */
#define NEARER_OR_EQUAL 5
#define BY_ALPHA 0x32
#define SMOOTH 1
/* Added to the scene: the source times the scene's colour, and the scene times white. */
#define BRIGHTEN 0xa0

/* The glow across a zone's edge: how far out (inward is negative), and how bright, of 255. */
#define RAILS 5
static const s16 across[RAILS] = {-150, -70, -14, 6, 44};
static const u8 shine[RAILS] = {0, 70, 255, 255, 0};

/* The most the ground is brightened by, of 255 (as much again as it is). */
#define STRENGTH 170
/* All of it within NEAR of an edge, down to FAR_PART of 256 from FADE further. */
#define NEAR 200.0f
#define FADE 900.0f
#define FAR_PART 110
#define BREATH 128 /* frames a slow breath takes, a fifth dimmer at its lowest */

#define MAX_ZONES 8
#define SIDE 24             /* a corridor's samples a side */
#define SAMPLES (SIDE * 4)  /* around a zone */
#define LIFT 10.0f          /* above the floor, so the ground doesn't swallow it */
#define STEEPEST 160.0f     /* the glow breaks where the floor jumps further between samples */
#define TAPER 6             /* samples it fades over at a break */
#define SETTLE 30           /* frames after an area's change before it's laid again */
#define MAX_RUNS 160
#define MAX_VERTICES (MAX_ZONES * (SAMPLES + 1) * 2 * (RAILS - 1))
#define UNCACHED 0x40000000

struct vertex {
  u16 colour;
  s16 x, y, z;
};
static struct vertex vertices[MAX_VERTICES] __attribute__((aligned(16)));
static u8 brightness[MAX_VERTICES]; /* each vertex's, of 255 */
static struct {
  u16 first, count;
  u8 zone;
} runs[MAX_RUNS];
static u32 run_count, vertex_count, zone_count, ticks;
static const u8 *zone_list;

static u32 chosen(void) {
  const struct rf_save_data *d = rf_save_data();
  const u32 c = d ? d->area_exits : 0;
  return c && c <= 2 ? c - 1 : (u32)rf_exits_mode - 1;
}

static float sqrt_f(float x) {
  float r;
  __asm__("sqrt.s %0, %1" : "=f"(r) : "f"(x));
  return r;
}

static int in_memory(const void *p) { return (u32)p - 0x08800000 < 0x03800000; }

static float f32(const u8 *at) { return *(const float *)at; }

/* The highest floor under (x, z) within [low, high): 1 and its height, or 0. */
static int floor_at(const u8 *floor, float x, float z, float low, float high, float *y) {
  const u32 width = *(const u32 *)(floor + CELL_WIDTH), depth = *(const u32 *)(floor + CELL_DEPTH);
  const u32 across = *(const u32 *)(floor + CELLS_X), along = *(const u32 *)(floor + CELLS_Z);
  const u32 *const *grid = *(const u32 *const *const *)(floor + GRID);
  if (!width || !depth || !in_memory(grid) || !(x >= 0.0f) || !(z >= 0.0f)) return 0;
  const u32 gx = (u32)(s32)(x / (float)(s32)width), gz = (u32)(s32)(z / (float)(s32)depth);
  if (gx >= across || gz >= along) return 0;
  const u32 *list = grid[gx * along + gz];
  if (!in_memory(list)) return 0;
  int found = 0;
  for (u32 k = 0; k < MAX_TRIANGLES && list[k] != 0xffffffff; k++) {
    const u8 *t = (const u8 *)list[k];
    if (!in_memory(t)) return found;
    const float *n = (const float *)(t + TRIANGLE_NORMAL);
    if (!(n[1] > FLAT)) continue;
    const float *p = (const float *)(t + TRIANGLE_POINTS);
    /* Inside, seen from above: on the same side of all three edges. */
    int left = 0, right = 0;
    for (u32 e = 0; e < 3; e++) {
      const float *a = p + e * 3, *b = p + (e == 2 ? 0 : e + 1) * 3;
      const float side = (b[0] - a[0]) * (z - a[2]) - (b[2] - a[2]) * (x - a[0]);
      if (side > 0.0f) left = 1;
      if (side < 0.0f) right = 1;
    }
    if (left && right) continue;
    const float height = -(n[0] * x + n[2] * z + n[3]) / n[1];
    if (height < low || !(height < high) || (found && height <= *y)) continue;
    *y = height;
    found = 1;
  }
  return found;
}

static s16 clamp(float v) {
  if (v > 32767.0f) return 32767;
  if (v < -32768.0f) return -32768;
  return (s16)(s32)v;
}

/* A point of a zone's outline, and the way out of the zone there. */
struct sample {
  float x, z, nx, nz;
};

/* cos and sin of a SAMPLES-th of a turn. */
#define TURN_COS 0.99785892f
#define TURN_SIN 0.06540313f

/* Sample `k` of a corridor from `a` to `b`: SIDE along each side and across each end. */
static struct sample corridor(const float *a, const float *b, float radius, u32 k) {
  float ux = b[0] - a[0], uz = b[2] - a[2];
  const float length = sqrt_f(ux * ux + uz * uz);
  if (length >= 1.0f) {
    ux /= length;
    uz /= length;
  } else {
    ux = 1.0f;
    uz = 0.0f;
  }
  /* Out of each side, and each corner after it. */
  const float out[4][2] = {{-uz, ux}, {ux, uz}, {uz, -ux}, {-ux, -uz}};
  const float *end[4] = {a, b, b, a};
  const u32 side = k / SIDE & 3, next = (side + 1) & 3, before = (side + 3) & 3;
  const float part = (float)(s32)(k % SIDE) / (float)SIDE;
  /* The corners: a and b, out to either side. */
  const float sign[4] = {1.0f, 1.0f, -1.0f, -1.0f};
  const float x0 = end[side][0] - uz * radius * sign[side], z0 = end[side][2] + ux * radius * sign[side];
  const float x1 = end[next][0] - uz * radius * sign[next], z1 = end[next][2] + ux * radius * sign[next];
  struct sample s = {x0 + (x1 - x0) * part, z0 + (z1 - z0) * part, out[side][0], out[side][1]};
  if (k % SIDE == 0) { /* a corner's way out is both its sides' */
    s.nx += out[before][0];
    s.nz += out[before][1];
  }
  return s;
}

/* The outline being laid: its samples, and the floor under them. */
static struct point {
  struct sample at;
  float y;
  u8 on;
} points[SAMPLES + 1];

static void outline(const u8 *floor, const u8 *zone, s16 shape) {
  const float *from = (const float *)(zone + ZONE_FROM);
  const float radius = f32(zone + ZONE_RADIUS);
  const float low = from[1] - 1.0f, high = from[1] + f32(zone + ZONE_HEIGHT);
  float c = 1.0f, s = 0.0f;
  for (u32 k = 0; k <= SAMPLES; k++) {
    struct point *p = &points[k];
    if (shape == CIRCLE) {
      p->at.nx = c;
      p->at.nz = s;
      p->at.x = from[0] + c * radius;
      p->at.z = from[2] + s * radius;
      const float turned = c * TURN_COS - s * TURN_SIN;
      s = s * TURN_COS + c * TURN_SIN;
      c = turned;
    } else {
      p->at = corridor(from, (const float *)(zone + ZONE_TO), radius, k % SAMPLES);
    }
    p->y = 0.0f;
    p->on = (u8)floor_at(floor, p->at.x, p->at.z, low, high, &p->y);
    if (p->on && k && p[-1].on && (p->y - p[-1].y > STEEPEST || p[-1].y - p->y > STEEPEST)) p->on = 0;
  }
}

/* A vertex of a rail at an outline's point: on the floor there, dark where there's none. */
static void place(const u8 *floor, const struct point *p, u32 rail, u32 taper) {
  const float x = p->at.x + p->at.nx * (float)across[rail];
  const float z = p->at.z + p->at.nz * (float)across[rail];
  float y = p->y;
  const int under = floor_at(floor, x, z, p->y - STEEPEST, p->y + STEEPEST, &y);
  struct vertex *v = (struct vertex *)((u32)vertices | UNCACHED) + vertex_count;
  v->colour = 0;
  v->x = clamp(x);
  v->y = clamp((under ? y : p->y) + LIFT);
  v->z = clamp(z);
  brightness[vertex_count++] = under ? (u8)(shine[rail] * taper / TAPER) : 0;
}

/* Lays a zone's glow: a strip between each two rails, for each stretch with floor. */
static void lay_zone(const u8 *floor, u32 zone) {
  const u8 *z = zone_list + zone * ZONE_BYTES;
  const s16 shape = *(const s16 *)(z + ZONE_SHAPE);
  if (shape != CIRCLE && shape != CORRIDOR) return;
  outline(floor, z, shape);
  /* A circle's ends meet, so there's nothing to taper where its floor goes all round. */
  int whole = shape == CIRCLE;
  for (u32 k = 0; k <= SAMPLES; k++) whole &= points[k].on;
  for (u32 start = 0, end; start <= SAMPLES; start = end + 1) {
    for (end = start; end <= SAMPLES && points[end].on; end++) {
    }
    const u32 n = end - start;
    if (n < 2) continue;
    for (u32 rail = 0; rail + 1 < RAILS; rail++) {
      if (run_count >= MAX_RUNS || vertex_count + n * 2 > MAX_VERTICES) return;
      runs[run_count].first = (u16)vertex_count;
      runs[run_count].count = (u16)(n * 2);
      runs[run_count].zone = (u8)zone;
      run_count++;
      for (u32 k = 0; k < n; k++) {
        const u32 from_end = k < n - 1 - k ? k : n - 1 - k;
        const u32 taper = whole || from_end >= TAPER ? TAPER : from_end;
        place(floor, &points[start + k], rail, taper);
        place(floor, &points[start + k], rail + 1, taper);
      }
    }
  }
}

/* What the strips were laid from. */
static struct {
  const u8 *zones, *floor;
  u32 area, age;
} laid;
static float hunter_x, hunter_z;

/* Lays the current area's glow, when it has changed. */
static void lay(u32 area) {
  u8 *stages = *rf_exits_stages;
  const u8 *collision = *rf_exits_collision;
  if (!in_memory(stages) || !in_memory(collision)) {
    run_count = 0;
    return;
  }
  const u8 *zones = (const u8 *)((u32(*)(u8 *))(u32)rf_exits_zones)(stages);
  const u32 floor_word = *(const u32 *)(collision + COLLISION_FLOOR);
  const u8 *floor = (const u8 *)floor_word;
  if (zones != laid.zones || floor != laid.floor || area != laid.area) {
    laid.zones = zones;
    laid.floor = floor;
    laid.area = area;
    laid.age = 0;
  } else if (laid.age > SETTLE) {
    return;
  }
  /* At once, and again once the area has settled, in case it was still loading. */
  const u32 age = laid.age++;
  if (age && age != SETTLE) return;
  run_count = vertex_count = zone_count = 0;
  if (!in_memory(zones) || !in_memory(floor)) return;
  s32 count = (s8)((u32(*)(u8 *))(u32)rf_exits_count)(stages);
  if (count > MAX_ZONES) count = MAX_ZONES;
  zone_list = zones;
  zone_count = count > 0 ? (u32)count : 0;
  for (u32 k = 0; k < zone_count; k++) lay_zone(floor, k);
}

static u32 world(float value) {
  union {
    float f;
    u32 bits;
  } v = {value};
  return WORLD_DATA | v.bits >> 8;
}

/* How bright a zone's glow is now, of 255: more as the hunter nears its edge, and breathing. */
static u32 level(u32 zone) {
  const u8 *z = zone_list + zone * ZONE_BYTES;
  const float *from = (const float *)(z + ZONE_FROM);
  float dx = hunter_x - from[0], dz = hunter_z - from[2];
  if (*(const s16 *)(z + ZONE_SHAPE) == CORRIDOR) { /* from the nearest of its middle line */
    const float *to = (const float *)(z + ZONE_TO);
    const float ux = to[0] - from[0], uz = to[2] - from[2], length = ux * ux + uz * uz;
    float t = length >= 1.0f ? (dx * ux + dz * uz) / length : 0.0f;
    t = t < 0.0f ? 0.0f : t > 1.0f ? 1.0f : t;
    dx -= ux * t;
    dz -= uz * t;
  }
  float d = sqrt_f(dx * dx + dz * dz) - f32(z + ZONE_RADIUS);
  if (d < 0.0f) d = -d;
  float near = 1.0f - (d - NEAR) / FADE;
  near = near < 0.0f ? 0.0f : near > 1.0f ? 1.0f : near;
  const u32 part = FAR_PART + (u32)(s32)(near * (float)(256 - FAR_PART));
  u32 beat = ticks % BREATH;
  beat = beat < BREATH / 2 ? beat : BREATH - beat; /* 0 to BREATH / 2 and back */
  const u32 breath = 205 + beat * 51 / (BREATH / 2);
  return (STRENGTH * part >> 8) * breath >> 8;
}

/* The strips' greys for this frame. */
static void light(void) {
  struct vertex *v = (struct vertex *)((u32)vertices | UNCACHED);
  u32 levels[MAX_ZONES];
  for (u32 k = 0; k < zone_count; k++) levels[k] = level(k);
  for (u32 r = 0; r < run_count; r++) {
    const u32 most = levels[runs[r].zone];
    for (u32 k = runs[r].first; k < (u32)runs[r].first + runs[r].count; k++) {
      const u32 grey = brightness[k] * most / 255;
      v[k].colour = (u16)(grey >> 3 | (grey >> 2) << 5 | (grey >> 3) << 11);
    }
  }
}

static u32 *strip(u32 *out, u32 first, u32 count) {
  const u32 at = (u32)(vertices + first);
  *out++ = BASE | (at >> 8 & 0x0f0000);
  *out++ = VADDR | (at & 0xffffff);
  *out++ = PRIM | STRIP | count;
  return out;
}

/* Our object's draw, called by the game with the object in $a0, which it takes none of. */
static void draw_glow(void) {
  const float *view = (const float *)(*rf_exits_camera + VIEW);
  ticks++;
  light();
  u32 *out = *rf_exits_list;
  *out++ = OFFSET;
  *out++ = VTYPE | S16_POSITIONS | COLOURS_565;
  *out++ = LIGHTING;
  *out++ = TEXTURE;
  *out++ = ALPHA_TEST;
  *out++ = CULL;
  *out++ = FOG;
  *out++ = SHADE | SMOOTH;
  *out++ = BLEND | 1;
  *out++ = BLEND_MODE | BRIGHTEN;
  *out++ = BLEND_TARGET | 0xffffff;
  *out++ = DEPTH_TEST | NEARER_OR_EQUAL;
  *out++ = DEPTH_KEEP | 1;
  /* The view, scaled up from the 32768ths: the GE's own view is the identity. */
  *out++ = WORLD_NUMBER;
  for (u32 row = 0; row < 4; row++)
    for (u32 column = 0; column < 3; column++)
      *out++ = world(view[row * 4 + column] * (row < 3 ? 32768.0f : 1.0f));
  for (u32 k = 0; k < run_count; k++) out = strip(out, runs[k].first, runs[k].count);
  /* As the game usually has what we set; culling is off here, and what follows counts on it. */
  *out++ = LIGHTING | 1;
  *out++ = TEXTURE | 1;
  *out++ = ALPHA_TEST | 1;
  *out++ = FOG | 1;
  *out++ = BLEND;
  *out++ = BLEND_MODE | BY_ALPHA;
  *out++ = BLEND_SOURCE | 0xffffff;
  *out++ = DEPTH_KEEP;
  *rf_exits_list = out;
}

struct node {
  const void *const *vtable;
  u32 flags;
  struct node *next;
  float depth;
};
#define DRAW 3

static const void *const vtable[DRAW + 1] = {0, 0, 0, (const void *)draw_glow};
static struct node node = {vtable, 0, 0, 0.0f};

static u8 *seen; /* the hunter, from the quest's frame to its scene */

/* The scene's draw: lays the area's glow, and puts our object last among the solid things. */
static void scene(u8 *arg) {
  const struct rf_menu *m = (const struct rf_menu *)arg;
  if (m->game != rf_exits_draw) return;
  const u8 *hunter = seen;
  seen = 0;
  if (!hunter) return;
  struct node **buckets = *(struct node ***)(m->args[0] + SCENE_BUCKETS + SOLID * 4);
  if (!buckets) return;
  hunter_x = *(const float *)(hunter + 0x200);
  hunter_z = *(const float *)(hunter + 0x208);
  lay(*(const u16 *)(hunter + HUNTER_AREA));
  if (!run_count) return;
  struct node **tail = &buckets[BUCKETS - 1];
  for (u32 k = 0; *tail; k++) {
    if (k >= MAX_OBJECTS) return;
    tail = &(*tail)->next;
  }
  node.next = 0;
  *tail = &node;
}

/* Every frame of a quest, before its scene is drawn; photo mode's pictures go without. */
static void frame(u8 *hud) {
  if (chosen() && !(rf_photo_on && rf_photo_on())) seen = *(u8 **)(hud + HUD_HUNTER);
}

/* --- The setting, in Whetstone's START menu entry (menu.c), when the disc has it. --- */

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

static const char *const mode_names[2] = {"OFF", "ON"};
static void set_on(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < 2) d->area_exits = (u8)(choice + 1);
}
static const struct rf_setting setting = {
    "Area exit glow",
    "The ground glows faintly\nwhere you pass into the\nnext area.",
    mode_names,
    2,
    chosen,
    set_on,
};

void rf_area_exits_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_MENU, scene);
  if (rf_add_setting) rf_add_setting(&setting);
}
