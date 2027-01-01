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
 * taken out and one object of ours goes in, once the layer's own ground is drawn. For each it has
 * the unit drawn once more, there, and rewrites the commands that makes in the
 * frame's list: only what places and draws the mesh stays, and its world
 * matrix is flattened onto the ground along the area's own first light. Black,
 * blended, and each pixel once: the stencil keeps a shadow's overlapping parts,
 * and overlapping shadows, from darkening it twice. A soft one is the same drawn
 * up to PASSES times, each a part as dark and from light a little to one side.
 *
 * A monster with a shadow mesh (rf_shadow_meshes, src/patches/shadow-mesh.ts) is drawn from that
 * instead: its model's own triangles but those a shadow never shows, on its joints' own matrices.
 * The unit's draw is run only every few frames, for the light. The meshes stay on the disc, and those of
 * the monsters in view are read into a pool.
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
#include "disc-page.h"
#include "quest-room.h"
#include "captured.h"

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

/* A monster's shadow mesh, and what follows its head. */
struct mesh {
  u32 joints, meshes, count;
  u32 together; /* the model's meshes that are drawn as one, a bit each: with one of them gone, this won't do */
  u32 looks;    /* how many struct look there are after the draws */
  struct batch {
    u32 list; /* its display list, from the mesh's start */
    u8 bones;
    u8 of; /* its part */
    u8 unused[2];
    u8 bone[8]; /* the joint in each of the GE's bone matrices */
  } batches[];
};
/*
 * What's shown or hidden at once is a part, 32 at most; the first is all that's always there: with some of it gone, this
 * won't do. One is of materials of one mesh or more, a look for each: two meshes may share one, and only one show it.
 */
struct look {
  u32 materials[2]; /* the model's, a bit each */
  u8 mesh, part;
};
/* Where they are on the disc (LoaderPart.disc), from rf_shadow_mesh_file; not on every disc. */
#define SPECIES 128 /* src/patches/monster-shadows.ts' SHADOW_MESH_SPECIES */
struct meshes {
  u8 of[SPECIES]; /* a species' place in `at`, + 1; 0 for one with none */
  struct {
    u32 from, bytes, check;
  } at[];
};
extern const struct meshes rf_shadow_meshes[] __attribute__((weak));
extern const u8 rf_shadow_mesh_file[] __attribute__((weak));
/* skin(model) works out each joint's JOINT_SKIN from its pose, a model's first thing in its own draw. */
extern const u8 rf_shadows_skin[] __attribute__((weak));
__attribute__((weak)) s32 rf_disc_open(u32 at);
__attribute__((weak)) u32 rf_disc_check(u32 from, const u8 *p, u32 bytes);
void sceKernelDcacheWritebackAll(void);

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
/* And int shows(unit, mesh): whether its draw draws the mesh, on top of MONSTER_SHOWN. */
#define UNIT_SHOWS (0x70 / 4)
/* And void dresses(unit, mesh): its draw's step before a mesh, which gives its materials their alphas by the monster's
   state, 0 for one that's hidden: a broken horn's whole one. Some add commands to the list. */
#define UNIT_DRESSES (0x6c / 4)
#define MATERIAL_OPACITY 3
#define MONSTER_SHOWN 0x2ff     /* u8 a mesh of its model: 0 for one that isn't drawn */
#define UNIT_MODEL 0x80         /* a unit's joints and what they hang from, as skin() takes it */
#define JOINT_SKIN 0x50         /* a joint's matrix from the model's own vertices, as the GE is given it */

/* The layers a shadow can be in, by the buckets each has (silhouette.ts checks). */
#define LAYER 6
#define BUCKETS 8
#define MAX_OBJECTS 256
#define MAX_SHADOWS (MANAGER_SLOTS + PLAYERS_COUNT) /* every unit there can be */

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
#define BESIDE 30.0f      /* a hunter's steep ground has to go on this far each way */
#define UNEVEN 15.0f      /* to within this */
/* The light is taken from a unit's own draw again after this many frames: it changes as they go about a cave. */
#define LIT_FOR 4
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
#define BONE_NUMBER 0x2a000000
#define BONE_DATA 0x2b000000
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
#define COLOUR_KEEP 0xe8000000
#define ALWAYS 0x80ff01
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
} taken[MAX_SHADOWS];
static u32 count;
static u32 marked; /* those no shadow goes over this frame (`mark`), a bit each */

/* The ground under each of them, as it's drawn: its height at the monster's middle and its slopes. */
static struct ground {
  const u8 *unit;
  float x, z; /* where the monster was */
  float y, slope_x, slope_z;
  float out; /* how much of the monster is over it, 0 to 1 */
  float dark; /* how dark its shadow was, of 255 */
  u32 seen; /* the frame it was drawn */
  u32 cast; /* and the last its shadow was, not the disc */
  vec3 light; /* the way light falls, in the world */
  u32 lit;    /* the frame that was found; 0 for never */
} grounds[MAX_SHADOWS];
#define GROUNDS (sizeof grounds / sizeof *grounds)
static u32 frames;

/*
 * The meshes in memory, by place in rf_shadow_meshes: those in view, and what they've left room for. One is
 * put over others only once those are out of view this long, as the GE may be a frame behind. It's
 * read a piece a frame, so a hunt doesn't wait for it: till it's whole the monster's own draw will do.
 */
#define POOL (80 * 1024) /* src/patches/shadow-mesh.ts' SHADOW_MESH_POOL */
#define HELD 16 /* as many as fit: the smallest is 5 KB */
#define OUT_OF_VIEW 150
#define LINE 64u
#define PIECE (8 * 1024u)
#define pool rf_quest_room /* the attack hitboxes' while they're on: then every shadow is its monster's own draw's */
_Static_assert(POOL <= RF_QUEST_ROOM_BYTES, "the pool fits the room");
static int pool_ours; /* this frame */
static struct held {
  u32 which; /* + 1; 0 for none */
  u32 from, to;
  u32 used; /* the frame it last was */
} held[HELD];
static struct held *reading; /* the one that isn't whole yet */
static s32 read_fd;
static u32 read_bytes, read_check; /* of it so far */
/*
 * After one that failed none is read for RETRY frames, and one that was something else, or past the file's end, TRIES times in
 * a row never is again: a savestate from before the disc was patched again has another file's places.
 */
#define RETRY 30
#define TRIES 3
static u8 fails[SPECIES];
static u32 wait;

static u32 pass_bytes;  /* what the last frame's first pass took of the list */
static u32 soft_passes; /* how many a soft shadow had in it */
static u32 shadow_bytes; /* what its first pass's shadows took; all there is, with one that had no room */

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

/* Copied into every caller, these and the ones marked below would take room the blob hasn't (docs/code-loader.md). */
#define NOINLINE __attribute__((noinline))

NOINLINE static int in_ram(const void *p) { return rf_in_ram_words(p); }
NOINLINE static int height(const u8 *floor, float x, float z, float feet, float *y) {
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

/*
 * Whether the floor is a hunter's piece of it, BESIDE (x, z) too, to one side or the other along x and
 * along z: a hillside's may bend there, a kerb's is over both ways. A gentle one needn't be.
 */
static int goes_on(const u8 *floor, float x, float z, float feet, float y, float slope_x, float slope_z) {
  static const s8 ways[4][2] = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}};
  if (slope_x <= STEEPEST && slope_x >= -STEEPEST && slope_z <= STEEPEST && slope_z >= -STEEPEST) return 1;
  u32 on = 0;
  for (u32 k = 0; k < 4; k++) {
    const float dx = (float)ways[k][0] * BESIDE, dz = (float)ways[k][1] * BESIDE;
    float near;
    if (!height(floor, x + dx, z + dz, feet, &near)) continue;
    const float off = near - (y + slope_x * dx + slope_z * dz);
    if (off <= UNEVEN && off >= -UNEVEN) on |= 1u << k;
  }
  return on & 3 && on & 12;
}

/*
 * How much of a monster is over the ground, from its joints: a Basarios waiting as a rock has its
 * wings and legs under it, which flattened would lie round the rock.
 */
static float out_of(const u8 *m, struct ground *g, int *deep) {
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

/* Dead, captured, put to sleep or knocked out: on the ground, in its own shadow. */
NOINLINE static int lies(u8 *unit) {
  const u8 ailment = unit[MONSTER_AILMENT];
  return !is_hunter(unit) &&
         (*(const s16 *)(unit + UNIT_HP) <= 0 || ailment == AILMENT_ASLEEP || ailment == AILMENT_OUT || captured(unit));
}

static int moved_far(const struct ground *g, const u8 *m) {
  const float *at = (const float *)(m + UNIT_POSITION);
  const float x = at[0] - g->x, z = at[2] - g->z;
  return x * x + z * z > FAR_MOVE * FAR_MOVE;
}

NOINLINE static struct ground *known(const u8 *m) {
  for (u32 k = 0; k < GROUNDS; k++)
    if (grounds[k].unit == m) return &grounds[k];
  return 0;
}

/* The plane straight under m; 0 if there's none. */
static struct ground *ground_of(const u8 *m) {
  /* Found already for this frame: a soft shadow's other passes. */
  struct ground *g = known(m);
  if (g && g->seen == frames) return g;
  const u8 *collision = *rf_shadows_collision;
  const u8 *floor = in_ram(collision) ? *(const u8 *const *)(collision + COLLISION_FLOOR) : 0;
  if (!in_ram(floor)) return 0;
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
    const struct ground old = g->unit == m ? *g : (struct ground){0};
    *g = (struct ground){.unit = m, .x = at[0], .z = at[2], .y = y, .seen = frames,
                         .cast = old.cast, .light = old.light, .lit = old.lit};
    return 0;
  }
  const float x = at[0], z = at[2];
  float there;
  const int afresh = g->unit != m || frames - g->seen > 2;
  float slope_x, slope_z;
  const float *n;
  if (is_hunter(m) && (n = floor_under(floor, x, z, at[1] - BELOW, y + 1.0f, &there))) {
    /* A hunter stands on one piece of the floor, a hillside's or a stair's: its slope is theirs. */
    slope_x = -n[0] / n[1];
    slope_z = -n[2] / n[1];
    if (!goes_on(floor, x, z, at[1], y, slope_x, slope_z)) {
      /* But a kerb's or a riser's, over in a step: from one side of them to the other. */
      slope_x = slope(floor, x, z, BESIDE, 0.0f, at[1], y);
      slope_z = slope(floor, x, z, 0.0f, BESIDE, at[1], y);
    }
  } else {
    const float scale = *(const float *)(m + UNIT_SCALE);
    const float reach = REACH * (scale > 0.3f && scale < 4.0f ? scale : 1.0f);
    slope_x = slope(floor, x, z, reach, 0.0f, at[1], y);
    slope_z = slope(floor, x, z, 0.0f, reach, at[1], y);
  }

  const float mx = at[0] - g->x, mz = at[2] - g->z;
  /* What it was, where the monster is now. */
  const float was = g->y + g->slope_x * mx + g->slope_z * mz;
  if (afresh || moved_far(g, m) || y - was > STEP ||
      was - y > STEP) {
    g->unit = m;
    g->slope_x = slope_x;
    g->slope_z = slope_z;
    g->y = y;
  } else {
    /* Some of the way: a bump in the floor doesn't jerk it. */
    /* But a hunter's own height goes with the floor at once, and theirs is hardly over it (HUNTER_NEARER_BY). */
    g->y = is_hunter(m) ? y : was + (y - was) * SMOOTH;
    g->slope_x += (slope_x - g->slope_x) * SMOOTH;
    g->slope_z += (slope_z - g->slope_z) * SMOOTH;
  }
  g->x = at[0];
  g->z = at[2];
  g->seen = frames;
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

NOINLINE static u32 *put_all(u32 *out, const u32 *words, u32 n) {
  for (u32 k = 0; k < n; k++) *out++ = words[k];
  return out;
}

static int in_view(const struct held *h) { return h->which && frames - h->used < OUT_OF_VIEW; }

/* The next piece of the one being read, each frame till it's whole: in view or not, the file is open. */
static void read_on(void) {
  const u32 which = reading->which - 1, bytes = rf_shadow_meshes->at[which].bytes;
  const u32 left = bytes - read_bytes, piece = left < PIECE ? left : PIECE;
  u8 *const to = pool + reading->from + read_bytes;
  const s32 got = sceIoRead(read_fd, to, piece);
  int ok = got == (s32)piece, another = got >= 0 && !ok;
  if (ok) {
    read_check = rf_disc_check(read_check, to, piece);
    read_bytes += piece;
    if (read_bytes < bytes) return;
    ok = read_check == rf_shadow_meshes->at[which].check;
    another = !ok;
  }
  sceIoClose(read_fd);
  sceKernelDcacheWritebackAll(); /* the GE reads memory, not the cache; and a failed one mustn't land on the hitboxes' later */
  if (ok) {
    fails[which] = 0;
  } else {
    reading->which = 0;
    fails[which] += another;
    wait = RETRY;
  }
  reading = 0;
}

/* The pool is the hitboxes': what was in it is gone. */
static void let_go(void) {
  if (reading) {
    sceIoClose(read_fd);
    sceKernelDcacheWritebackAll(); /* or what was read could land on theirs later */
    reading = 0;
  }
  for (u32 k = 0; k < HELD; k++) held[k].which = 0;
}

/* The mesh at that place of rf_shadow_meshes, read if it isn't in the pool; 0 while it isn't there. */
static const struct mesh *held_mesh(u32 which) {
  for (u32 k = 0; k < HELD; k++)
    if (held[k].which == which + 1) {
      held[k].used = frames;
      return &held[k] == reading ? 0 : (const struct mesh *)(pool + held[k].from);
    }
  if (reading || wait || fails[which] == TRIES) return 0;
  const u32 bytes = rf_shadow_meshes->at[which].bytes;
  /* At the pool's start or end or after another, where what it would go over was last in view the longest ago: the ends
     first, so that the room left is in one piece. */
  u32 best = POOL, longest = 0;
  for (u32 k = 0; k < HELD + 2; k++) {
    if (k > 1 && !held[k - 2].which) continue;
    const u32 from = !k ? 0 : k == 1 ? (POOL - bytes) & ~(LINE - 1) : held[k - 2].to, to = from + bytes;
    if (to > POOL) continue;
    u32 since = ~0u;
    for (u32 j = 0; j < HELD; j++) {
      const struct held *h = &held[j];
      if (!h->which || h->from >= to || h->to <= from) continue;
      const u32 out = in_view(h) ? 0 : frames - h->used;
      if (out < since) since = out;
    }
    if (since > longest) {
      longest = since;
      best = from;
    }
  }
  if (best == POOL) return 0;
  struct held *slot = 0;
#define GOES(h) ((h)->which && (h)->from < best + bytes && (h)->to > best)
  for (u32 k = 0; k < HELD; k++)
    if (!held[k].which || GOES(&held[k])) slot = &held[k];
  if (!slot) return 0;
  read_fd = rf_disc_open((u32)rf_shadow_mesh_file + rf_shadow_meshes->at[which].from);
  if (read_fd < 0) {
    wait = RETRY;
    return 0;
  }
  for (u32 k = 0; k < HELD; k++)
    if (GOES(&held[k])) held[k].which = 0;
#undef GOES
  *slot = (struct held){which + 1, best, (best + bytes + LINE - 1) & ~(LINE - 1), frames};
  reading = slot; /* from the next frame on */
  read_bytes = 0;
  read_check = RF_DISC_CHECK;
  return 0;
}

/* As a mesh's draw would find it: its looks' parts are added to those with something `seen` and something not. */
static void look_at(const struct mesh *mesh, const u8 *m, u32 which, u32 *seen, u32 *unseen) {
  const struct look *look = (const struct look *)&mesh->batches[mesh->count];
  const u8 *materials = *(const u8 *const *)(m + UNIT_MATERIALS);
  for (u32 k = 0; k < mesh->looks; k++, look++) {
    if (look->mesh != which) continue;
    for (u32 word = 0; word < 2; word++) {
      const u8 *alpha = materials + word * 32 * MATERIAL_BYTES + MATERIAL_OPACITY;
      for (u32 left = look->materials[word]; left; left >>= 1, alpha += MATERIAL_BYTES)
        if (left & 1) *(*alpha ? seen : unseen) |= 1u << look->part;
    }
  }
}

/* The mesh for m's shadow, and which of its parts are drawn, if there's one that will do: else its own draw is. */
static const struct mesh *mesh_of(u8 *m, u32 *shown) {
  if (!rf_shadow_meshes || !rf_disc_open || !pool_ours || is_hunter(m) || m[UNIT_TYPE] >= SPECIES) return 0;
  const u32 which = rf_shadow_meshes->of[m[UNIT_TYPE]];
  if (!which || !in_ram(*(const u8 *const *)(m + UNIT_JOINTS)) ||
      !in_ram(*(const u8 *const *)(m + UNIT_MATERIALS)))
    return 0;
  const struct mesh *mesh = held_mesh(which - 1);
  if (!mesh || *(const u32 *)(m + UNIT_JOINT_COUNT) != mesh->joints) return 0;
  const void *const *table = *(const void *const **)m;
  u32 *const begun = *rf_shadows_list;
  u32 meshes = 0, seen = 0, unseen = 0;
  /* Nothing else keeps a monster's draw from drawing it: it doesn't look at UNIT_HIDDEN, as a hunter's does. */
  for (u32 k = 0; k < mesh->meshes; k++) {
    if (!m[MONSTER_SHOWN + k] || !(((u32(*)(u8 *, s32))table[UNIT_SHOWS])(m, (s32)k) & 0xff)) continue;
    ((void (*)(u8 *, s32))table[UNIT_DRESSES])(m, (s32)k);
    look_at(mesh, m, k, &seen, &unseen);
    meshes |= 1u << k;
  }
  *rf_shadows_list = begun;
  /* Not with some of a part gone and not the rest. */
  if (mesh->together & ~meshes || unseen & (seen | 1)) return 0;
  *shown = seen;
  return seen ? mesh : 0;
}

/* A world matrix's rows, laid on the plane along the light. */
static u32 *put_flat(u32 *out, const vec3 rows[4], vec3 on, vec3 normal, vec3 light, float falls) {
  *out++ = WORLD_NUMBER << 24;
  for (u32 k = 0; k < 4; k++) {
    const float back = (k == 3 ? dot(normal, add(rows[k], on, -1.0f)) : dot(normal, rows[k])) / falls;
    const vec3 q = add(rows[k], light, -back);
    *out++ = WORLD_DATA << 24 | bits(q.x);
    *out++ = WORLD_DATA << 24 | bits(q.y);
    *out++ = WORLD_DATA << 24 | bits(q.z);
  }
  return out;
}

/* The mesh's draws, on m's joints. */
static u32 *put_mesh(u32 *out, const struct mesh *mesh, u32 shown, const u8 *m) {
  const u8 *joints = *(const u8 *const *)(m + UNIT_JOINTS);
  for (u32 b = 0; b < mesh->count; b++) {
    const struct batch *batch = &mesh->batches[b];
    if (!(shown >> batch->of & 1)) continue;
    for (u32 k = 0; k < batch->bones; k++) {
      const u32 *from = (const u32 *)(joints + batch->bone[k] * JOINT_BYTES + JOINT_SKIN);
      *out++ = BONE_NUMBER | k * 12;
#pragma clang loop unroll(full)
      for (u32 row = 0; row < 4; row++, from += 4) {
        *out++ = BONE_DATA | from[0] >> 8;
        *out++ = BONE_DATA | from[1] >> 8;
        *out++ = BONE_DATA | from[2] >> 8;
      }
    }
    const u32 list = (u32)mesh + batch->list;
    *out++ = BASE | (list >> 8 & 0x0f0000);
    *out++ = CALL << 24 | (list & 0xffffff);
  }
  *out++ = BASE | GAME_BASE; /* as the next one's own draw counts on */
  return out;
}

/* A way in the world, as the camera at `view` has it. */
NOINLINE static vec3 seen_from(const float *view, float x, float y, float z) {
  return (vec3){x * view[0] + y * view[4] + z * view[8], x * view[1] + y * view[5] + z * view[9],
                x * view[2] + y * view[6] + z * view[10]};
}

/* How squarely the light falls on g's ground: -1 is straight on. */
NOINLINE static float squared(vec3 *light, const struct ground *g) {
  const float falls = light->y - g->slope_x * light->x - g->slope_z * light->z;
  if (falls <= -SQUAREST) return falls;
  /* It leans less where the ground turns from it. Straight down it's -1, and between the two it goes evenly. */
  const float part = (1.0f - SQUAREST) / (falls + 1.0f);
  *light = (vec3){light->x * part, (light->y + 1.0f) * part - 1.0f, light->z * part};
  return -SQUAREST;
}

/* How much of a unit is to be seen, of 255. */
NOINLINE static float alpha_of(u8 *m) {
  const void *const *table = *(const void *const **)m;
  const float alpha = (float)(((u32(*)(u8 *))table[UNIT_ALPHA])(m) & 0xff);
  return rf_pact_cloak_shown ? alpha * (float)rf_pact_cloak_shown(m) / 255.0f : alpha;
}

/*
 * One that `lies` is in its own shadow, which NEARER_BY puts over its side. So before any shadow it's drawn once more
 * where it is, into the stencil alone: none goes over its marks. A soft one's passes each need them anew. Not one
 * that's seen through, as the ground behind it is in shadow too; nor with no room in the list for it and all the
 * shadows, which come first. What the first pass did the others do. Of what its draw sets the rest stays so after: the
 * layer's effects come after a monster's in the game too.
 */
static const u32 marks[] = {
    /* Their poses would be too much for 60 FPS in a swarm. Without, a fall's added frames differ in 430 pixels at most. */
    RF_FRAME_STILL,
    DEPTH_TESTED | 1,
    DEPTH_TEST | NEARER,
    DEPTH_KEEP | 1,
    COLOUR_KEEP | 0xffffff,
    STENCIL | 1,
    STENCIL_TEST | ALWAYS,
    STENCIL_OP | SET,
};
static u32 drawn_marks, last_marks; /* how many are marked, this frame so far and the last */
/* One more than last frame needs room to spare, so they don't go back and forth. */
NOINLINE static int no_room(void) {
  return (u32)*rf_shadows_list - (u32)list_start() + shadow_bytes + (drawn_marks < last_marks ? 0 : SPARE) > ROOM;
}
NOINLINE static void mark(u32 k, u32 pass) {
  u8 *const m = taken[k].unit;
  u32 *const begun = *rf_shadows_list;
  const void *const *table = *(const void *const **)m;
  if (pass ? !(marked >> k & 1) : !in_ram(table) || !lies(m) || alpha_of(m) < 128.0f || no_room()) return;
  u32 *c = *rf_shadows_list = put_all(begun, marks, sizeof marks / sizeof *marks);
  ((void (*)(u8 *))table[DRAW])(m);
  if (!pass) {
    if (no_room()) {
      *rf_shadows_list = begun;
      return;
    }
    marked |= 1u << k;
    drawn_marks++;
  }
  u32 blend = 0, mode = BY_ALPHA;
#pragma clang loop unroll(disable)
  for (; c < *rf_shadows_list; c++) {
    const u32 w = *c, what = becomes[w >> 24];
    /* 60 FPS's tags: not the body's own, nor its shadow's (`cast`). */
    if (what == TAGS && w & RF_FRAME_TAG_BIT) *c += 1 + PASSES + pass;
    /* A glow, added to what's behind it, hides none of it. */
    if (what == HOW_BLENDS) mode = w & 0xffffff;
    if (what == BLENDS) blend = w & 1;
    if (what == DRAWS && blend && mode != BY_ALPHA) *c = 0;
  }
}

/* One monster's shadow, in place of its disc, or one of a soft one's passes: 0 when it can't be. */
static int cast(u32 k, const float *view, float term, u32 pass, u32 passes) {
  u8 *const m = taken[k].unit;
  u32 *const begun = *rf_shadows_list;
  const u32 *const lists = list_start();
  /* One that had the disc last needs room to spare, so it doesn't go back and forth. */
  const struct ground *was = known(m);
  const u32 room = was && frames - was->cast <= 2 ? ROOM : ROOM - SPARE;
  if (begun < lists || (u32)begun - (u32)lists > room) {
    shadow_bytes = ROOM;
    return 0;
  }
  const void *const *table = *(const void *const **)m;
  if (!in_ram(table)) return 0;
  const float alpha = alpha_of(m);

  u32 shown;
  const struct mesh *const mesh = mesh_of(m, &shown);
  const u32 *end = begun;
  vec3 falling; /* the light, in the world */
  /* One that's suddenly elsewhere may be in another area. Each has its turn by its place, so a pack isn't all at once. */
  const int known_light = mesh && was && was->lit && frames - was->seen <= 2 && !moved_far(was, m);
  const int lit = known_light && (pass || (frames + (u32)(was - grounds)) % LIT_FOR);
  if (lit) {
    /* As its own draw does first: the game runs that only for one in view, and its shadow may be when it isn't. */
    if (!pass) ((void (*)(u8 *))(u32)rf_shadows_skin)(m + UNIT_MODEL);
    falling = was->light;
  } else {
    ((void (*)(u8 *))table[DRAW])(m);
    end = *rf_shadows_list;
    *rf_shadows_list = begun;
    if (end <= begun) return 0;
    const u32 *first = begun;
    while (first < end && *first >> 24 != CALL) first++;
    if (first == end) return 0;
    const vec3 light = light_of(begun, first, seen_from(view, 0.0f, 1.0f, 0.0f));
    falling = (vec3){dot(light, seen_from(view, 1.0f, 0.0f, 0.0f)), dot(light, seen_from(view, 0.0f, 1.0f, 0.0f)),
                     dot(light, seen_from(view, 0.0f, 0.0f, 1.0f))};
  }
  struct ground *g = ground_of(m);
  struct ground *const its = known(m); /* in the ground too, where it has none to lie on */
  if (!lit && its) {
    its->light = falling;
    its->lit = frames;
  }
  if (!g) return 0;
  /*
   * From the air too it lies straight under the monster, as the game's disc does: players go by it for where one will
   * land. The light would take it far off. It only leans the shape, and for a soft one's passes spreads it.
   */
  const float above = *(const float *)(m + UNIT_Y) - g->y, high = above > 0.0f ? above : 0.0f;
  const float down = high / squared(&falling, g);
  const vec3 under = seen_from(view, falling.x * down, falling.y * down - high, falling.z * down);
  if (passes > 1) {
    falling.x += ring[passes][pass][0];
    falling.z += ring[passes][pass][1];
  }
  const float falls = squared(&falling, g);
  const vec3 light = seen_from(view, falling.x, falling.y, falling.z);
  /* The plane, as the camera has it. */
  const vec3 normal = seen_from(view, -g->slope_x, 1.0f, -g->slope_z);
  const vec3 eye = {view[12], view[13], view[14]}, on = add(eye, seen_from(view, g->x, g->y + LIFT, g->z), 1.0f);
  const float away = -on.z;
  /* Seen from under it, as from below a ledge. Down a steep bank too: its face is turned away, over the brow. */
  if (dot(normal, on) >= 0.0f) return 0;
  g->dark = STRENGTH * g->out * alpha / 255.0f / (1.0f + high / FADE_HEIGHT);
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
  float by = NEARER_BY;
  if (is_hunter(m) || (!(marked >> k & 1) && lies(m))) by = HUNTER_NEARER_BY;
  const float nearer = away * (NEARER_MOST - 1.0f) > by * NEARER_MOST ? away / (away - by) : NEARER_MOST;
  state[set++] = PROJECTION_NUMBER | 14;
  state[set++] = PROJECTION_DATA | bits(term * nearer);
  if (mesh) {
    const float *w = (const float *)(m + UNIT_WORLD);
    vec3 rows[4];
    for (u32 k = 0; k < 4; k++, w += 4) rows[k] = seen_from(view, w[0], w[1], w[2]);
    rows[3] = add(add(rows[3], eye, 1.0f), under, 1.0f);
    u32 *to = put_all(begun, state, set);
    *to++ = RF_FRAME_TAG(m + UNIT_WORLD) + 1 + pass; /* 60 FPS's, as below */
    *rf_shadows_list = put_mesh(put_flat(to, rows, on, normal, light, falls), mesh, shown, m);
    g->cast = frames;
    return 1;
  }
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
      vec3 rows[4];
      float *r = &rows[0].x;
      u32 k = 0;
      for (; k < 12 && c < end && *c >> 24 == WORLD_DATA; k++) r[k] = from_bits(*c++ & 0xffffff);
      if (k != 12) continue;
      rows[3] = add(rows[3], under, 1.0f);
      while (pending < set && out < c - 13) *out++ = state[pending++];
      /*
       * 60 FPS's tag (frames60.c), a part's own, so one of two blades isn't taken for the other. It's
       * the matrix's place: a word or more into it, it's no other's, nor the unit's or another pass's.
       */
      if (tag && out < c - 13) *out++ = tag + 1 + pass;
      tag = 0;
      out = put_flat(out, rows, on, normal, light, falls);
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

/* How many times to draw a soft shadow: as many as the list has room for after `at`. */
static u32 passes_for(const u8 *at) {
  const u32 used = (u32)at - (u32)list_start();
  u32 n = PASSES;
  /* One more than last time only with room to spare, so it doesn't go back and forth. */
  while (n > 1 && used + pass_bytes * n + (n > soft_passes ? SPARE : 0) > ROOM) n--;
  return soft_passes = n;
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
    COLOUR_KEEP,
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

/* Our object's draw, called by the game with the object in $a0, which it takes none of. */
static void draw_shadows(void) {
  const u8 *renderer = *rf_shadows_camera;
  const float *view = (const float *)(renderer + CAMERA_VIEW);
  const float term = *(const float *)(renderer + PROJECTION_DEPTH);
  u32 done = 0;
  marked = drawn_marks = 0;
  sort();
  u32 passes = chosen() == SOFT ? passes_for((const u8 *)*rf_shadows_list) : 1;
  for (u32 pass = 0; pass < passes; pass++) {
    u32 *const begun = *rf_shadows_list;
    for (u32 k = 0; k < count; k++) mark(k, pass);
    last_marks = drawn_marks;
    u32 *const first = put_all(*rf_shadows_list, before, WORDS(before));
    *rf_shadows_list = first;
    if (!pass) shadow_bytes = 0;
    for (u32 k = 0; k < count; k++) {
      /* What the first pass left to the game's disc stays so. */
      if (pass && !(done >> k & 1)) continue;
      if (cast(k, view, term, pass, passes)) done |= 1u << k;
    }
    u32 *const drawn = *rf_shadows_list, *out = drawn;
    if (!pass) shadow_bytes += (u32)drawn - (u32)first;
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
    pass_bytes = (u32)out - (u32)begun;
    if (passes == 1) continue;
    /* More monsters than the last frame's, and not as many passes fit: each is darker for it. */
    const u32 fit = passes_for((const u8 *)begun);
    if (fit < passes) {
      for (u32 *c = first; c < drawn; c++)
        if (*c >> 24 == MATERIAL_ALPHA >> 24) *c = MATERIAL_ALPHA | (*c & 0xff) * passes / fit;
      passes = fit;
    }
    soft_passes = passes;
  }
  for (u32 k = 0; k < count; k++) {
    if (done >> k & 1 || hidden(taken[k].unit)) continue;
    for (struct node *n = taken[k].node; n; n = n->next) ((void (*)(struct node *))n->vtable[DRAW])(n);
  }
  count = 0;
}

static const void *const vtable[DRAW + 1] = {0, 0, 0, (const void *)draw_shadows};
static struct node ours = {vtable, 0, 0, 0.0f};

/* The monster or hunter an object of the scene is the shadow of, or 0. */
static u8 *shadow_of(const struct node *n) {
  const u8 *effect = *(const u8 *const *)((const u8 *)n + NODE_EFFECT);
  if (!in_ram(effect)) return 0;
  const void *const *table = *(const void *const *const *)effect;
  if (!in_ram(table) || table[EFFECT_DRAW] != (const void *)rf_shadows_draw || effect[SHADOW_KIND] == GLOW)
    return 0;
  u8 *unit = *(u8 *const *)(effect + SHADOW_UNIT);
  const u8 *manager = *rf_monsters;
  if (!in_ram(unit)) return 0;
  for (u32 k = 0; k < MANAGER_SLOTS && in_ram(manager); k++)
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
  pool_ours = rf_quest_room_take(RF_ROOM_SHADOWS);
  if (!pool_ours) let_go();
  if (reading) read_on();
  if (wait) wait--;
  frames++; /* with no shadow in it too: a monster met again is met afresh */
  const u32 on = in_quest;
  in_quest = count = 0;
  const int hides = rf_photo_hides_hunter && rf_photo_hides_hunter(), off = chosen() == OFF;
  if (!on || !rf_game_task_loaded() || !in_ram(*rf_shadows_camera) || !in_ram(gfx)) return;
  struct node **buckets = *(struct node ***)(c->args[0] + SCENE_BUCKETS + LAYER * 4);
  if (!in_ram(buckets)) return;
  u32 nearest = 0; /* the nearest's bucket */
  /* Ours is never among them: the game fills them anew each frame, in photo mode and menus too. */
  u32 left = MAX_OBJECTS;
  /* From the last, the nearest's: of those as dark (`sort`), they're first to have what room the list has. */
  for (u32 b = BUCKETS; b-- > 0;) {
    for (struct node **at = &buckets[b]; *at && left; left--) {
      struct node *n = *at;
      u8 *unit = shadow_of(n);
      u32 k = 0;
      while (k < count && taken[k].unit != unit) k++;
      const int out = unit && ((unit == mine && hides) || (is_hunter(unit) && unit[UNIT_FLAGS] & UNIT_HIDDEN));
      if (!unit || (off && !out)) {
        at = &n->next;
        continue;
      }
      *at = n->next;
      /* Out of the photo, or not let in yet (hunt-rejoin.c): nor is there a shadow of them. */
      if (out) continue;
      if (k == count) taken[count++] = (struct taken){0, unit};
      n->next = taken[k].node;
      taken[k].node = n;
      if (b > nearest) nearest = b;
    }
  }
  if (!count) return;
  /*
   * After the layer's ground, up to the nearest's: a wet beach would cover a shadow drawn before
   * it. But before what's left of its effects: dust and smoke, which write no depth, are over the
   * ground, and a shadow drawn after them would be over them too.
   */
  struct node **place = &buckets[0];
  const void *const *const effects = taken[0].node->vtable; /* one for them all, a shadow's too */
  left = MAX_OBJECTS;
  for (u32 b = 0; b <= nearest; b++)
    for (struct node *n = buckets[b]; n && left; n = n->next, left--)
      if (n->vtable != effects) place = &n->next;
  ours.next = *place;
  *place = &ours;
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
