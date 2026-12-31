/*
 * Shadows (the hud.monsterShadows option, and a setting in Whetstone's
 * START menu entry): in a quest, a monster's shadow is its own
 * shape, moving as it does, where the game lays one soft disc under every
 * monster; so is a hunter's, where it lays a small one under each foot (one object). See
 * src/patches/monster-shadows.ts, which finds the game's addresses below on
 * each disc and describes its shadows, and docs/monster-shadows.md.
 *
 * The game's shadows are objects of the scene, in a layer after the ground and
 * the solid things. Before the scene is drawn, the monsters' and hunters' are
 * taken out and an object of ours goes in the nearest one's place, and another for those
 * well behind it. For each it has the unit drawn once more, there, and rewrites the commands that makes in the
 * frame's list: only what places and draws the mesh stays, and its world
 * matrix is flattened onto the ground along the area's own first light. Black,
 * blended, and each pixel once: the stencil keeps a shadow's overlapping parts,
 * and overlapping shadows, from darkening it twice. A soft one is the same drawn
 * up to PASSES times, each a part as dark and from light a little to one side.
 *
 * The ground is a plane through the floor's heights round the monster
 * (floor.h). With no floor there, a monster in the ground, or a list nearly
 * full, the game's own disc is drawn.
 */
/* @fpu: flattens matrices onto the ground */
#include "rf.h"
#include "rf-util.h"
#include "floor.h"
#include "who.h"

typedef struct {
  float x, y, z;
} vec3;

/* Found per disc (src/patches/monster-shadows.ts). */
extern u32 *rf_shadows_list[];           /* the global holding where the next GE command goes */
extern u8 *const rf_shadows_camera[];    /* the global holding the renderer: its view */
extern const u8 rf_shadows_scene[];      /* the scene's draw, draw(scene): hook 8's `game` */
extern const u8 rf_shadows_swap[];       /* the frame start's swap(gfx), which gives the lists */
extern const u8 rf_shadows_draw[];       /* the game's draw of a shadow */
extern u8 *const rf_shadows_collision[]; /* the global holding the stage's collision */
/* A constant, not an address: the disc's default, an index of `names`, + 1. */
extern const u8 rf_shadows_mode[];

/* The Hunter's Pact's Cloaked (pact-cloak.c), when the disc has it. */
__attribute__((weak)) u32 rf_pact_cloak_shown(const u8 *monster);

struct node {
  const void *const *vtable;
  u32 flags;
  struct node *next;
  float depth; /* from the camera */
};
#define DRAW 3 /* its draw's place in the vtable */

/* An effect's object: what it draws, whose own draw is EFFECT_DRAW of its table. */
#define NODE_EFFECT 0x24
#define EFFECT_DRAW 4
/* A shadow. */
#define SHADOW_UNIT 0xc /* whose */
#define SHADOW_KIND 0x24
#define GLOW 4 /* Kirin's: light on the ground, which stays the game's */
/* A unit's table: u8 alpha(unit), what its shadow is faded by. */
#define UNIT_ALPHA (0x30 / 4)

/* The layers a shadow can be in, by the buckets each has (silhouette.ts checks). */
#define LAYER 6
#define BUCKETS 8
#define MAX_OBJECTS 256
#define MAX_SHADOWS 16

/* The look. */
#define STRENGTH 138.0f   /* of 255, right under it */
#define FADE_HEIGHT 4000.0f /* it's half as strong this high */
#define SLANT 0.55f       /* the most a shadow leans: this much along for each unit up */
#define SQUAREST 0.5f     /* and less on ground that turns from the light, which would draw it out: this is the least it falls square on */
#define LIFT 6.0f         /* over the ground */
#define NEARER_BY 40.0f   /* toward the camera at its middle, so bumps in the ground don't cut it */
#define HUNTER_NEARER_BY 12.0f /* a hunter's, which starts at their own feet and would cover them */
#define NEARER_MOST 1.1f  /* and at most this many times nearer, or its far parts would show through things */
/* The settings, by their place in `names`. */
#define OFF 0
#define SOFT 2
#define MODES 3
/* A soft one: drawn this many times, with the light moved this much round where it is. */
#define PASSES 3 /* at most */
#define SPREAD 0.05f
/* The part of its joints over the ground: with less than none, no shadow; whole from the other. */
#define NONE_OUT 0.5f
#define ALL_OUT 0.8f
/* A frame's more of it as one comes out: little while a wing is still under, which wouldn't lie right. */
#define COMES_BY (1.0f / 15.0f)
#define COMES_SLOWLY (1.0f / 150.0f)
#define DEEP 60.0f        /* a joint this far under it is one still to come out */
#define UNDER 20.0f       /* a joint this far under it is in it: feet and tails sink a little as they move */
/* The ground under it. */
#define REACH 220.0f      /* how far round its middle the ground is felt for, at size 1 */
#define STEEPEST 0.6f     /* a slope over this is a ledge or wall between two heights */
#define ABOVE 120.0f      /* the floor is looked for from this far over its feet */
#define BELOW 5000.0f     /* to this far under */
#define SUNK 60.0f        /* its place this far under the floor: it's in the ground */
#define DEEPEST 1500.0f   /* and no further under than this */
#define SMOOTH 0.25f      /* how much of the way the plane goes in a frame */
#define STEP 80.0f        /* ground this much higher or lower is another floor: the plane is there at once */
#define LEANS_FROM STEP   /* over the ground by less, hopping or by an edge, its shadow is on the floor under it */
#define LEANS_TO 50.0f    /* and once it's higher, until by less than this */
#define BESIDE 30.0f      /* a hunter's steep ground has to go on this far each way */
#define UNEVEN 15.0f      /* to within this */
#define FAR_MOVE 400.0f   /* a monster that moved this far in a frame starts afresh */

/* The list's bytes there may be when another shadow goes in: the rest is for what's drawn after. */
#define ROOM 0x2c000u
#define SPARE 0x4000u /* what a shadow, or a soft one's next pass, has to leave of them to come back */

/* GE commands: the number in the top byte. */
#define PRIM 0x04
#define CALL 0x0a
#define LIGHTING 0x17000000
#define CULL 0x1d000000
#define TEXTURE 0x1e000000
#define FOG 0x1f000000
#define BLEND 0x21000000
#define ALPHA_TEST 0x22000000
#define DEPTH_TESTED 0x23000000
#define STENCIL 0x24000000
#define WORLD_NUMBER 0x3a
#define WORLD_DATA 0x3b
#define PROJECTION_NUMBER 0x3e000000
#define PROJECTION_DATA 0x3f000000
#define MATERIAL_UPDATE 0x53000000
#define MATERIAL_EMISSIVE 0x54000000
#define MATERIAL_AMBIENT 0x55000000
#define MATERIAL_ALPHA 0x58000000
#define LIGHT_AT 0x63 /* the first light's x, y, z: the way to it, as the camera has it */
#define CLEAR_STENCIL 0xd3000201
#define CLEAR_DONE 0xd3000000
#define STENCIL_TEST 0xdc000000
#define STENCIL_OP 0xdd000000
#define DEPTH_TEST 0xde000000
#define BLEND_MODE 0xdf000000
#define DEPTH_KEEP 0xe7000000
#define NOT_SET 0x80ff03
#define SET 0x020000
#define NEARER 5
#define BY_ALPHA 0x32 /* the game's blend */
#define BASE 0x10000000
#define OFFSET 0x13000000
#define GAME_BASE 0x040000 /* the game's, before a unit's draw */
#define VADDR 0x01000000
#define VTYPE 0x12000000
#define THROUGH_S16 0x800100 /* screen positions, 16 bits */
#define TWO_CORNERS 0x04060002

static struct taken {
  struct node *node; /* the game's, and by its `next` any other of the same unit */
  u8 *unit;
  u32 group;
} taken[MAX_SHADOWS];
static u32 count;

/* The ground under each of them, as it's drawn: its height at the monster's middle and its slopes. */
static struct ground {
  const u8 *unit;
  float x, z; /* where the monster was */
  float y, slope_x, slope_z;
  float out; /* how much of the monster is over it, 0 to 1 */
  u32 leans; /* whether it's the ground the light leans to, not that straight under it */
  float dark; /* how dark its shadow was, of 255 */
  u32 seen; /* the frame it was drawn */
  u32 cast; /* and the last its shadow was, not the disc */
} grounds[MANAGER_SLOTS + PLAYERS_COUNT];
#define GROUNDS (sizeof grounds / sizeof *grounds)
static u32 frames;

/*
 * They're drawn as two: those well behind the nearest, then the rest. An effect (dust, smoke)
 * writes no depth, so a far one's shadow drawn with the hunter's would be over any between them.
 */
enum { FAR_ONES, NEAR_ONES, GROUPS };
#define WITH_NEAREST 1 /* buckets from the nearest's: closer than that, one's shadow may be on another's */
static struct group {
  u32 pass_bytes;  /* what the last frame's first pass took of the list */
  u32 soft_passes; /* how many a soft shadow had in it */
} groups[GROUPS];
static u32 list_room; /* ROOM, less what's for those drawn after */

static const u8 *gfx;
static u32 in_quest;
static const u8 *mine; /* the player's own hunter */

static const s16 screen[8] __attribute__((aligned(16))) = {0, 0, 0, 480, 272, 0};

static float dot(vec3 a, vec3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static vec3 add(vec3 a, vec3 b, float k) { return (vec3){a.x + b.x * k, a.y + b.y * k, a.z + b.z * k}; }
static float sqrt_f(float x) {
  float r;
  __asm__("sqrt.s %0, %1" : "=f"(r) : "f"(x));
  return r;
}
static float from_bits(u32 w) {
  union {
    u32 bits;
    float f;
  } v = {w << 8};
  return v.f;
}
static u32 bits(float value) {
  union {
    float f;
    u32 bits;
  } v = {value};
  return v.bits >> 8;
}

/*
 * What becomes of each command of a unit's draw, by its number. A table, as a fight's
 * draws are thousands of words a frame, and nearly all are looked up here and no more.
 */
enum { DROP, KEEP, DRAWS, WORLD, BLENDS, HOW_BLENDS, UNKNOWN, TAGS };
static const u8 becomes[256] = {
    /* What places and draws a mesh: its lists' addresses, vertex type and bones, and the draws. */
    [0x00] = TAGS, /* no command: 60 FPS's tag, or nothing */
    [0x01 ... 0x02] = KEEP,
    [0x10] = KEEP,
    [0x12 ... 0x14] = KEEP,
    [0x2a ... 0x33] = KEEP,
    [PRIM] = DRAWS,
    [CALL] = DRAWS,
    [WORLD_NUMBER] = WORLD,
    [BLEND >> 24] = BLENDS,
    [BLEND_MODE >> 24] = HOW_BLENDS,
    /* A jump or a list's end isn't what the game makes. */
    [0x08 ... 0x09] = UNKNOWN,
    [0x0b ... 0x0f] = UNKNOWN,
};

static u32 chosen(void) {
  const struct rf_save_data *d = rf_save_data();
  const u32 c = d ? d->monster_shadows : 0;
  return c && c <= MODES ? c - 1 : (u32)rf_shadows_mode - 1;
}

/* --- The ground. --- */

static int height(const u8 *floor, float x, float z, float feet, float *y) {
  return floor_at(floor, x, z, feet - BELOW, feet + ABOVE, y);
}

/* The slope one way, from the heights a step either side; one that's missing or over a ledge is left out. */
static float slope(const u8 *floor, float x, float z, float dx, float dz, float feet, float y) {
  const float step = dx + dz;
  float sum = 0.0f, near;
  u32 sides = 0;
  for (s32 way = -1; way <= 1; way += 2) {
    if (!height(floor, x + dx * (float)way, z + dz * (float)way, feet, &near)) continue;
    const float s = (near - y) * (float)way / step;
    if (s > STEEPEST || s < -STEEPEST) continue;
    sum += s;
    sides++;
  }
  return sides == 2 ? sum * 0.5f : sum;
}

/* Whether the floor is a hunter's piece of it, BESIDE them each way too; a gentle one needn't be. */
static int goes_on(const u8 *floor, float x, float z, float feet, float y, float slope_x, float slope_z) {
  static const s8 ways[4][2] = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}};
  if (slope_x <= STEEPEST && slope_x >= -STEEPEST && slope_z <= STEEPEST && slope_z >= -STEEPEST) return 1;
  for (u32 k = 0; k < 4; k++) {
    const float dx = (float)ways[k][0] * BESIDE, dz = (float)ways[k][1] * BESIDE;
    float near;
    if (!height(floor, x + dx, z + dz, feet, &near)) return 0;
    const float off = near - (y + slope_x * dx + slope_z * dz);
    if (off > UNEVEN || off < -UNEVEN) return 0;
  }
  return 1;
}

/*
 * How much of a monster is over the ground, from its joints: a Basarios waiting as a rock has its
 * wings and legs under it, which flattened would lie round the rock.
 */
static float out_of(const u8 *m, const struct ground *g, int *deep) {
  const u8 *joints;
  const u32 joint_count = rf_monster_joints(m, &joints);
  *deep = 0;
  if (!joint_count) return 1.0f;
  u32 over = 0;
  for (u32 k = 0; k < joint_count; k++) {
    const float *p = (const float *)(joints + k * JOINT_BYTES + JOINT_MATRIX) + 12;
    /* Up a slope the plane rises over a tail or a foot that's level with the rest: not under it, then. */
    const float rise = g->slope_x * (p[0] - g->x) + g->slope_z * (p[2] - g->z);
    const float up = p[1] - (g->y + (rise < 0.0f ? rise : 0.0f));
    if (up > -UNDER) over++;
    if (up < -DEEP) *deep = 1;
  }
  const float part = ((float)over / (float)joint_count - NONE_OUT) / (ALL_OUT - NONE_OUT);
  return part < 0.0f ? 0.0f : part > 1.0f ? 1.0f : part;
}

/* Of the units that are taken: a Comrade isn't one. */
static int is_hunter(const u8 *unit) { return unit[UNIT_KIND] == 0; }

static struct ground *known(const u8 *m) {
  for (u32 k = 0; k < GROUNDS; k++)
    if (grounds[k].unit == m) return &grounds[k];
  return 0;
}

/* The plane under m, where light leaning (lean_x, lean_z) a unit down takes its middle; 0 if there's none. */
static struct ground *ground_of(const u8 *m, float lean_x, float lean_z) {
  /* Found already for this frame: a soft shadow's other passes. */
  struct ground *g = known(m);
  if (g && g->seen == frames) return g;
  const u8 *collision = *rf_shadows_collision;
  const u8 *floor = rf_in_ram_words(collision) ? *(const u8 *const *)(collision + COLLISION_FLOOR) : 0;
  if (!rf_in_ram_words(floor)) return 0;
  const float *at = (const float *)(m + UNIT_POSITION);
  float y;
  /* One down in the ground has its floor over it: a Diablos's place is 1,000 under. */
  /* A hunter coming up over a ledge isn't in the ground, though: the floor under them till they're up. */
  const float above = is_hunter(m) ? SUNK : ABOVE;
  const int under = !floor_at(floor, at[0], at[2], at[1] - BELOW, at[1] + above, &y);
  if (under && !floor_at(floor, at[0], at[2], at[1], at[1] + DEEPEST, &y)) return 0;
  for (u32 k = 0; k < GROUNDS && (!g || g->unit != m); k++) {
    if (!g || frames - grounds[k].seen > frames - g->seen) g = &grounds[k];
  }
  if (under || at[1] < y - SUNK) {
    /* As it comes up its shadow eases in, as one's does whose joints alone were under. */
    *g = (struct ground){.unit = m, .x = at[0], .z = at[2], .y = y, .seen = frames, .cast = g->unit == m ? g->cast : 0};
    return 0;
  }
  /* In the air, the ground its shadow falls on is some way off. */
  const float up = at[1] > y ? at[1] - y : 0.0f;
  float x = at[0] + lean_x * up, z = at[2] + lean_z * up;
  float there;
  u32 leans = up > (g->unit == m && g->leans ? LEANS_TO : LEANS_FROM);
  /* Never over its feet: that's the top of a cliff the light leans into. */
  if (leans && height(floor, x, z, at[1], &there) && there <= at[1]) {
    y = there;
  } else {
    x = at[0];
    z = at[2];
  }
  float slope_x, slope_z;
  const float *n;
  if (is_hunter(m) && (n = floor_under(floor, x, z, at[1] - BELOW, at[1] + ABOVE, &there))) {
    /* A hunter stands on one piece of the floor, a hillside's or a stair's: its slope is theirs. */
    slope_x = -n[0] / n[1];
    slope_z = -n[2] / n[1];
    if (!goes_on(floor, x, z, at[1], y, slope_x, slope_z)) {
      /* But a kerb's or a riser's, over in a step. */
      slope_x = slope(floor, x, z, BESIDE, 0.0f, at[1], y);
      slope_z = slope(floor, x, z, 0.0f, BESIDE, at[1], y);
    }
  } else {
    const float scale = *(const float *)(m + UNIT_SCALE);
    const float reach = REACH * (scale > 0.3f && scale < 4.0f ? scale : 1.0f);
    slope_x = slope(floor, x, z, reach, 0.0f, at[1], y);
    slope_z = slope(floor, x, z, 0.0f, reach, at[1], y);
  }

  const int afresh = g->unit != m || frames - g->seen > 2;
  /* The plane's height straight under the monster. */
  y += slope_x * (at[0] - x) + slope_z * (at[2] - z);
  const float mx = at[0] - g->x, mz = at[2] - g->z;
  /* What it was, where the monster is now. */
  const float was = g->y + g->slope_x * mx + g->slope_z * mz;
  if (afresh || mx * mx + mz * mz > FAR_MOVE * FAR_MOVE || y - was > STEP ||
      was - y > STEP) {
    g->unit = m;
    g->slope_x = slope_x;
    g->slope_z = slope_z;
    g->y = y;
  } else {
    /* Some of the way: a bump in the floor doesn't jerk it. */
    g->y = was + (y - was) * SMOOTH;
    g->slope_x += (slope_x - g->slope_x) * SMOOTH;
    g->slope_z += (slope_z - g->slope_z) * SMOOTH;
  }
  g->x = at[0];
  g->z = at[2];
  g->seen = frames;
  g->leans = leans;
  if (is_hunter(m)) {
    g->out = 1.0f; /* they don't dig */
    return g;
  }
  int deep;
  const float out = out_of(m, g, &deep), most = g->out + (deep ? COMES_SLOWLY : COMES_BY);
  g->out = afresh || out < most ? out : most;
  return g;
}

/* --- Drawing. --- */

/* Where this frame's list begins. */
static const u32 *list_start(void) {
  return (const u32 *)(gfx + GFX_LISTS + (*(const u32 *)(gfx + GFX_INDEX) & 1) * GFX_LIST_BYTES);
}

/*
 * The way light falls, as the camera has it: down from the area's first light, whose commands
 * are among those before the first mesh, at `to`.
 */
static vec3 light_of(const u32 *from, const u32 *to, vec3 up) {
  vec3 l = {0.0f, 0.0f, 0.0f};
  for (const u32 *c = from; c < to; c++) {
    const u32 k = (*c >> 24) - LIGHT_AT;
    if (k == 0) l.x = from_bits(*c & 0xffffff);
    if (k == 1) l.y = from_bits(*c & 0xffffff);
    if (k == 2) l.z = from_bits(*c & 0xffffff);
  }
  const float rise = dot(l, up);
  vec3 along = add(l, up, -rise);
  const float flat = sqrt_f(dot(along, along));
  float lean = 0.0f;
  if (flat > 0.001f) {
    /* The most, for a low one or one from under the horizon. */
    lean = SLANT / flat;
    if (rise * lean > 1.0f) lean = 1.0f / rise;
  }
  return (vec3){-up.x - along.x * lean, -up.y - along.y * lean, -up.z - along.z * lean};
}

/* The ways a soft shadow's light is moved, along x and z. */
static const float ring[PASSES + 1][PASSES][2] = {
    [2] = {{SPREAD, 0.0f}, {-SPREAD, 0.0f}},
    [3] = {{SPREAD, 0.0f}, {SPREAD * -0.5f, SPREAD * 0.866f}, {SPREAD * -0.5f, SPREAD * -0.866f}},
};

/* Faded by Cloaked: the game's disc, which can't be faint, would give it away. */
static int hidden(const u8 *m) { return rf_pact_cloak_shown && rf_pact_cloak_shown(m) < 0x80; }

/* One monster's shadow, in place of its disc, or one of a soft one's passes: 0 when it can't be. */
static int cast(u8 *m, const float *view, float term, u32 pass, u32 passes) {
  u32 *const begun = *rf_shadows_list;
  if (!rf_in_ram_words(gfx)) return 0;
  const u32 *const lists = list_start();
  /* One that had the disc last needs room to spare, so it doesn't go back and forth. */
  const struct ground *was = known(m);
  const u32 room = was && frames - was->cast <= 2 ? list_room : list_room - SPARE;
  if (begun < lists || (u32)begun - (u32)lists > room) return 0;
  const void *const *table = *(const void *const **)m;
  if (!rf_in_ram_words(table)) return 0;
  float alpha = (float)(((u32(*)(u8 *))table[UNIT_ALPHA])(m) & 0xff);
  if (rf_pact_cloak_shown) alpha *= (float)rf_pact_cloak_shown(m) / 255.0f;

  ((void (*)(u8 *))table[DRAW])(m);
  const u32 *const end = *rf_shadows_list;
  *rf_shadows_list = begun;
  if (end <= begun) return 0;
  const u32 *mesh = begun;
  while (mesh < end && *mesh >> 24 != CALL) mesh++;
  if (mesh == end) return 0;

  const vec3 rx = {view[0], view[1], view[2]}, up = {view[4], view[5], view[6]}, rz = {view[8], view[9], view[10]};
  vec3 light = light_of(begun, mesh, up);
  struct ground *g = ground_of(m, dot(light, rx), dot(light, rz));
  if (!g) return 0;
  if (passes > 1) light = add(add(light, rx, ring[passes][pass][0]), rz, ring[passes][pass][1]);
  /* The plane, as the camera has it. */
  const vec3 normal = add(add(up, rx, -g->slope_x), rz, -g->slope_z);
  const float y = g->y + LIFT;
  const vec3 on = {g->x * rx.x + y * up.x + g->z * rz.x + view[12], g->x * rx.y + y * up.y + g->z * rz.y + view[13],
                   g->x * rx.z + y * up.z + g->z * rz.z + view[14]};
  const float away = -on.z;
  float falls = dot(normal, light);
  if (falls > -SQUAREST) {
    /* Straight down it's -1, and between the two it goes evenly. */
    light = add(add(light, up, 1.0f), add(light, up, 1.0f), (1.0f - SQUAREST) / (falls + 1.0f) - 1.0f);
    light = add(light, up, -1.0f);
    falls = -SQUAREST;
  }
  /* Seen from under it, as from below a ledge. Down a steep bank too: its face is turned away, over the brow. */
  if (dot(normal, on) >= 0.0f) return 0;
  const float high = *(const float *)(m + UNIT_Y) - g->y;
  g->dark = STRENGTH * g->out * alpha / 255.0f / (1.0f + (high > 0.0f ? high : 0.0f) / FADE_HEIGHT);
  const u32 strength = (u32)(g->dark / (float)passes);
  /* Unseen, or most of it in the ground: no shadow, nor the game's, nor marks that would keep another's off.
     Its commands aren't looked through for one the game never makes (UNKNOWN): none of them are kept. */
  if (!strength) {
    g->cast = frames;
    return 1;
  }

  /*
   * In place: what's kept is less than what was there, and what goes in front of it takes
   * the room of what the draw sets first. The state it needs is a few words, which the
   * draw's own (lights, materials) are more than; if not, the disc is drawn.
   */
  u32 state[3];
  u32 set = 0;
  state[set++] = MATERIAL_ALPHA | strength;
  const float by = is_hunter(m) ? HUNTER_NEARER_BY : NEARER_BY;
  const float nearer = away * (NEARER_MOST - 1.0f) > by * NEARER_MOST ? away / (away - by) : NEARER_MOST;
  state[set++] = PROJECTION_NUMBER | 14;
  state[set++] = PROJECTION_DATA | bits(term * nearer);
  u32 *out = begun;
  const u32 *c = begun;
  u32 pending = 0, blend = 0, mode = BY_ALPHA, tag = 0;
  while (c < end) {
    const u32 w = *c++, what = becomes[w >> 24];
    if (what == KEEP) {
      *out++ = w;
    } else if (what == DROP) {
      continue;
    } else if (what == DRAWS) {
      /* A glow, added to what's behind it, casts none. */
      if (!blend || mode == BY_ALPHA) *out++ = w;
    } else if (what == WORLD) {
      float r[12];
      u32 k = 0;
      for (; k < 12 && c < end && *c >> 24 == WORLD_DATA; k++) r[k] = from_bits(*c++ & 0xffffff);
      if (k != 12) continue;
      for (k = 0; k < 12; k += 3) {
        const vec3 p = {r[k], r[k + 1], r[k + 2]};
        const float back = (k == 9 ? dot(normal, add(p, on, -1.0f)) : dot(normal, p)) / falls;
        const vec3 q = add(p, light, -back);
        r[k] = q.x;
        r[k + 1] = q.y;
        r[k + 2] = q.z;
      }
      while (pending < set && out < c - 13) *out++ = state[pending++];
      /*
       * 60 FPS's tag (frames60.c), a part's own, so one of two blades isn't taken for the other. It's
       * the matrix's place: a word or more into it, it's no other's, nor the unit's or another pass's.
       */
      if (tag && out < c - 13) *out++ = tag + 1 + pass;
      tag = 0;
      *out++ = WORLD_NUMBER << 24;
      for (k = 0; k < 12; k++) *out++ = WORLD_DATA << 24 | bits(r[k]);
    } else if (what == TAGS) {
      if (w & RF_FRAME_TAG_BIT) tag = w;
    } else if (what == BLENDS) {
      blend = w & 1;
    } else if (what == HOW_BLENDS) {
      mode = w & 0xffffff;
    } else {
      return 0; /* the list goes on from `begun`, so what's written so far is written over */
    }
  }
  if (pending < set) return 0;
  g->cast = frames;
  *rf_shadows_list = out;
  return 1;
}

static u32 *put_all(u32 *out, const u32 *words, u32 n) {
  for (u32 k = 0; k < n; k++) *out++ = words[k];
  return out;
}

/* How many times to draw a soft shadow: as many as the list has room for after `at`. */
static u32 passes_for(struct group *g, const u8 *at) {
  if (!rf_in_ram_words(gfx)) return 1;
  const u32 used = (u32)at - (u32)list_start();
  u32 n = PASSES;
  /* One more than last time only with room to spare, so it doesn't go back and forth. */
  while (n > 1 && used + g->pass_bytes * n + (n > g->soft_passes ? SPARE : 0) > list_room) n--;
  return g->soft_passes = n;
}

/*
 * The darkest first, by the last frame's: a pixel is darkened once, so a faint one (a cloaked
 * monster's, one far up) would leave its shape pale in one drawn after it.
 */
static float dark_of(const u8 *m) {
  const struct ground *g = known(m);
  return g && frames - g->seen <= 2 ? g->dark : STRENGTH;
}
static void sort(void) {
  for (u32 k = 1; k < count; k++) {
    const struct taken t = taken[k];
    const float dark = dark_of(t.unit);
    u32 j = k;
    for (; j && dark_of(taken[j - 1].unit) < dark; j--) taken[j] = taken[j - 1];
    taken[j] = t;
  }
}

static const u32 before[] = {
    RF_FRAME_STILL,
    LIGHTING,
    TEXTURE,
    ALPHA_TEST,
    CULL,
    FOG | 1, /* a far one fades into the fog, as the ground does */
    BLEND | 1,
    BLEND_MODE | BY_ALPHA,
    MATERIAL_UPDATE,
    MATERIAL_EMISSIVE,
    MATERIAL_AMBIENT,
    DEPTH_TESTED | 1,
    DEPTH_TEST | NEARER,
    DEPTH_KEEP | 1,
    STENCIL | 1,
    STENCIL_TEST | NOT_SET, /* the hunter's silhouette leaves their own pixels set: never over them */
    STENCIL_OP | SET,
};
/* As the game usually has what we set, and its shadows leave it. */
static const u32 after[] = {
    RF_FRAME_MOVING,
    CLEAR_DONE,
    LIGHTING | 1,
    TEXTURE | 1,
    ALPHA_TEST | 1,
    BLEND,
    MATERIAL_UPDATE | 3,
    MATERIAL_AMBIENT | 0xffffff,
    MATERIAL_ALPHA | 0xff,
    DEPTH_TESTED | 1,
    DEPTH_KEEP,
    STENCIL,
};
#define WORDS(a) (sizeof(a) / sizeof *(a))

static void draw_group(u32 which) {
  struct group *const group = &groups[which];
  list_room = ROOM;
  if (which == FAR_ONES) list_room -= groups[NEAR_ONES].pass_bytes < ROOM / 2 ? groups[NEAR_ONES].pass_bytes : ROOM / 2;
  const u8 *renderer = *rf_shadows_camera;
  const float *view = (const float *)(renderer + CAMERA_VIEW);
  const float term = *(const float *)(renderer + PROJECTION_DEPTH);
  u32 done = 0;
  sort();
  u32 passes = chosen() == SOFT ? passes_for(group, (const u8 *)*rf_shadows_list) : 1;
  for (u32 pass = 0; pass < passes; pass++) {
    u32 *const begun = *rf_shadows_list;
    u32 *const first = put_all(begun, before, WORDS(before));
    *rf_shadows_list = first;
    for (u32 k = 0; k < count; k++) {
      /* What the first pass left to the game's disc stays so. */
      if (taken[k].group != which || (pass && !(done >> k & 1))) continue;
      if (cast(taken[k].unit, view, term, pass, passes)) done |= 1u << k;
    }
    u32 *const drawn = *rf_shadows_list, *out = drawn;
    if (out == first) {
      *rf_shadows_list = begun;
      break;
    }
    *out++ = PROJECTION_NUMBER | 14;
    *out++ = PROJECTION_DATA | bits(term);
    /*
     * The marks off again, for the next pass and what's drawn after us with some of its own.
     * The hunter's go too (the stencil is one bit), so a soft one's later passes and an
     * attack hitbox's ring are over their feet, by NEARER_BY and the ring's height, as they
     * are over anyone else's.
     */
    *out++ = MATERIAL_ALPHA;
    *out++ = OFFSET;
    *out++ = VTYPE | THROUGH_S16;
    *out++ = BASE | ((u32)screen >> 8 & 0x0f0000);
    *out++ = VADDR | ((u32)screen & 0xffffff);
    *out++ = CLEAR_STENCIL;
    *out++ = TWO_CORNERS;
    out = put_all(out, after, WORDS(after));
    /* A mesh's first calls go by the base they find: the game's, not our corners'. */
    *out++ = BASE | GAME_BASE;
    *rf_shadows_list = out;
    if (pass) continue;
    group->pass_bytes = (u32)out - (u32)begun;
    if (passes == 1) continue;
    /* More monsters than the last frame's, and not as many passes fit: each is darker for it. */
    const u32 fit = passes_for(group, (const u8 *)begun);
    if (fit < passes) {
      for (u32 *c = first; c < drawn; c++)
        if (*c >> 24 == MATERIAL_ALPHA >> 24) *c = MATERIAL_ALPHA | (*c & 0xff) * passes / fit;
      passes = fit;
    }
    group->soft_passes = passes;
  }
  for (u32 k = 0; k < count; k++) {
    if (taken[k].group != which || done >> k & 1 || hidden(taken[k].unit)) continue;
    for (struct node *n = taken[k].node; n; n = n->next) ((void (*)(struct node *))n->vtable[DRAW])(n);
  }
}

/* Our objects' draws, called by the game with the object in $a0, which they take none of. */
static void draw_far(void) { draw_group(FAR_ONES); }
static void draw_near(void) { draw_group(NEAR_ONES); }
static const void *const vtables[GROUPS][DRAW + 1] = {
    {0, 0, 0, (const void *)draw_far},
    {0, 0, 0, (const void *)draw_near},
};
static struct node ours[GROUPS] = {{vtables[FAR_ONES], 0, 0, 0.0f}, {vtables[NEAR_ONES], 0, 0, 0.0f}};

/* The monster or hunter an object of the scene is the shadow of, or 0. */
static u8 *shadow_of(const struct node *n) {
  const u8 *effect = *(const u8 *const *)((const u8 *)n + NODE_EFFECT);
  if (!rf_in_ram_words(effect)) return 0;
  const void *const *table = *(const void *const *const *)effect;
  if (!rf_in_ram_words(table) || table[EFFECT_DRAW] != (const void *)rf_shadows_draw || effect[SHADOW_KIND] == GLOW)
    return 0;
  u8 *unit = *(u8 *const *)(effect + SHADOW_UNIT);
  const u8 *manager = *rf_monsters;
  if (!rf_in_ram_words(unit)) return 0;
  for (u32 k = 0; k < MANAGER_SLOTS && rf_in_ram_words(manager); k++)
    if (*(u8 *const *)(manager + MANAGER_MONSTERS + k * 4) == unit) return unit;
  for (u32 k = 0; k < PLAYERS_COUNT; k++)
    if (rf_who_unit(k) == unit) return unit[UNIT_TYPE] == TYPE_COMRADE ? 0 : unit;
  return 0;
}

static void scene(u8 *arg) {
  const struct rf_menu *c = (const struct rf_menu *)arg;
  if (c->game == rf_shadows_swap) {
    gfx = (const u8 *)c->args[0];
    return;
  }
  if (c->game != rf_shadows_scene) return;
  frames++; /* with no shadow in it too: a monster met again is met afresh */
  const u32 on = in_quest;
  in_quest = count = 0;
  if (!on || chosen() == OFF || !rf_game_task_loaded() || !rf_in_ram_words(*rf_shadows_camera)) return;
  struct node **buckets = *(struct node ***)(c->args[0] + SCENE_BUCKETS + LAYER * 4);
  if (!rf_in_ram_words(buckets)) return;
  struct node **place[GROUPS] = {0, 0};
  u32 nearest[GROUPS] = {0, 0}; /* `place`'s bucket */
  /* Ours are never among them: the game fills them anew each frame, in photo mode and menus too. */
  u32 left = MAX_OBJECTS;
  /* The farthest bucket is first, and the nearest units are the ones to have shadows: from the last. */
  for (u32 b = BUCKETS; b-- > 0;) {
    for (struct node **at = &buckets[b]; *at && left; left--) {
      struct node *n = *at;
      u8 *unit = shadow_of(n);
      u32 k = 0;
      while (k < count && taken[k].unit != unit) k++;
      if (!unit || k == MAX_SHADOWS) {
        at = &n->next;
        continue;
      }
      *at = n->next;
      /* Out of the photo: nor is their shadow in it. */
      if (unit == mine && rf_photo_hides_hunter && rf_photo_hides_hunter()) continue;
      if (k == count) {
        const u32 far = place[NEAR_ONES] && nearest[NEAR_ONES] - b > WITH_NEAREST;
        taken[count++] = (struct taken){0, unit, far ? FAR_ONES : NEAR_ONES};
      }
      const u32 g = taken[k].group;
      n->next = taken[k].node;
      taken[k].node = n;
      /* The nearest's: the layer has ground too (a wet beach), which would cover a shadow drawn before it. */
      if (!place[g] || b == nearest[g]) {
        place[g] = at;
        nearest[g] = b;
      }
    }
  }
  for (u32 g = 0; g < GROUPS; g++) {
    if (!place[g]) continue;
    ours[g].next = *place[g];
    *place[g] = &ours[g];
  }
}

/* Every frame of a quest, before its scene is drawn. */
static void frame(u8 *hud) {
  mine = *(u8 **)(hud + HUD_HUNTER);
  in_quest = 1;
}

/* --- The setting, in Whetstone's START menu entry (menu.c), when the disc has it. --- */

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

static const char *const names[MODES] = {"OFF", "ON", "SOFT"};
static void set_on(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < MODES) d->monster_shadows = (u8)(choice + 1);
}
static const struct rf_setting setting = {
    "Shadows",
    "Hunters and monsters cast\nshadows of their own shape.\nOff: the game's round ones.\nSoft: softer, but slower.",
    names,
    MODES,
    chosen,
    set_on,
    RF_GROUP_GRAPHICS,
};

void rf_monster_shadows_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_MENU, scene);
  if (rf_add_setting) rf_add_setting(&setting);
}
