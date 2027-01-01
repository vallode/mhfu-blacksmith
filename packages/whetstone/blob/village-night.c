/*
 * Pokke Village at night (village.night): after saving in bed or returning
 * from a quest (completed, failed, or abandoned), Pokke Village has a 1-in-3
 * chance to load as a moonlit night scene:
 *
 * 1. Runtime in-RAM transform of `st139.pac` (and `st066.pac` window view):
 *    Hook 8 on `lobby_task`'s `initStagePac(mgr, pac, reload)` transforms the
 *    loaded pack in place before the stage parses it or uploads `.TMH`
 *    textures to VRAM:
 *    - Dark indigo fog the colour of the sky's dark end, from well past the
 *      hunter (`500..9000`, `#040610`), and `entry[3]`'s character lights: a
 *      pale silver key down from the moon, a faint fill from the other side
 *      and a low, near-neutral ambient.
 *    - Palettes graded on a curve (`night_grade`), not by a flat blue: mostly
 *      desaturated, dark colours crushed, the cool tint growing with
 *      brightness so only snow and pale stone read as moonlit. Deep sky dome
 *      (`tex[15]`), clouds (`tex[40]`), and untouched campfire flames
 *      (`tex[6]`), sparks (`tex[34]`), glow halos (`tex[35]`) and embers
 *      (`tex[14]`'s orange only; its yellow flowers are graded).
 *    - Baked daylight deepened in the vertex colours (`baked_shade`): what
 *      was dim by day goes much darker than what was in the open.
 *    - Baked per-vertex warm golden light pools (strictly ceiling-clipped so
 *      roofs stay dark moonlit blue) at the village campfire, Item Shop,
 *      Armory/Weapon Shop, Smithy forge, Gathering Hall doorway, and House
 *      doorway.
 *    - In the Hunter's House (`0x42`), keeps the interior warm and darkens
 *      only the outdoor window view while clearing daytime window sunrays
 *      (`tex[37]`).
 *    - Pokke Farm (`0x2e`), the Felyne Kitchen (`0x0d`) and the Gathering
 *      Hall (`0x55`) by their own tables (`texture_role`, `mesh_mode`): the
 *      Farm as the village without its fires, the Kitchen as a firelit room
 *      with night at its windows, the Hall with its doorways gone dark.
 *    - The Training School's menu pictures, by two calls in `arcade_task`
 *      (`grade_school_pictures`).
 * 2. Characters are lit by the fires themselves. The GE has four lights. The
 *    game writes lights 0-2 as directional lights before each character's
 *    draw (`rf_night_lights_a`/`_b`, EU 0x08860EC0 and 0x08861184: type,
 *    direction, diffuse and ambient of each), and turned all of them on at
 *    boot. In Pokke Village and the House at night, each of those calls is
 *    followed by our own lights 0, 1 and 3: `GU_POINTLIGHT`s in view space
 *    at the three warm sources nearest the character, once the world matrix
 *    its draw writes next says where it is (`resolve_pending`). Light 2 stays
 *    the game's, and carries the moon (`apply_night_lighting`). Light 3, which
 *    the game never uses, is on through Layer 5. A light fades out as the
 *    next source comes as near, so nothing pops when the nearest change.
 *    Each source's level (`flame_level`) moves on smooth noise: fires dance
 *    and now and then sink in a gust, the forge breathes like bellows,
 *    lanterns barely waver and once in a while falter. A dimming flame also
 *    reddens. The Layer 5 tail draws warm additive halos at the sources and
 *    flat pools of firelight on the ground at the campfire and outside each
 *    lit doorway at the same levels. Last, a sheet of pale ground mist over
 *    the square (`emit_mist`).
 *    On Pokke Farm the Layer 5 tail draws fireflies instead (`emit_fireflies`),
 *    and through Layer 5 GE light 3 is a small green point light at the fly
 *    that lights each character the most (`choose_fly`); the moon keeps 0-2.
 *    Its sky is the village's, mirrored so the moon hangs over the lake.
 * 3. Night music in Pokke Village and the House: the town loads the
 *    village's track (`rf_night_track`) whole into a slot of the music's
 *    tracks, and plays it from there. Before a stage starts it (hook 8 on
 *    `lobby_task`'s `play(music, 0, track, volume)` calls), the blob reads
 *    the night's track over it from the disc at night (`NIGHT_TRACK_PATH`),
 *    and the day's back by day (`DAY_TRACK_PATH`, the disc's own, copied),
 *    whichever isn't there, told apart by their RIFF sizes. A roll that
 *    changes the night while that track plays (sleeping in the House) stops
 *    it, so the stage starts it again, as the other one.
 * 4. Real 3D twinkling starfield + glowing silver moon drawn via PSP GE in
 *    Layer 2 before the stage, with depth test and depth write OFF, so
 *    mountains, pine trees, roofs, and the Hunter's House window frame are all
 *    drawn over the stars and moon.
 *
 * Built with the FPU (single precision only), like silhouette.c and area-exits.c.
 */
/* @fpu */
#include "rf.h"
#include "floor.h"

/* Found per disc (src/patches/village-night.ts). */
extern u32 *rf_night_list[];         /* global holding where the next GE command goes */
extern u8 *const rf_night_camera[];  /* global holding the renderer (view matrix at +0xB80) */
extern const u8 rf_night_collision[]; /* global holding the stage's collision (1 if not found) */
extern const u8 rf_night_draw[];     /* scene draw(scene): hook 8's `game` */
extern const u8 rf_night_town[];     /* town HUD layer-11 draw: gives us the town hunter */
extern const u8 rf_night_init_pac[]; /* lobby_task's initStagePac(mgr, pac, reload) */
extern const u8 rf_night_bed_poll[]; /* lobby_task's bed poll(hunter) fallback (1 if unused) */
/* arcade_task's calls around loading the Training School's pictures (1 if not found). */
extern const u8 rf_night_school_alloc[]; /* alloc(heap, tag, size): their buffer */
extern const u8 rf_night_school_ready[]; /* the first call once they are loaded */
/* The game's two writers of lights 0-2 before a character's draw (EU 0x08860EC0, 0x08861184). */
extern const u8 rf_night_lights_a[];
extern const u8 rf_night_lights_b[];
/* The town's music (lobby_task's stage tracks; 5 and 6 if not found). */
extern u8 *const rf_night_music[];   /* global holding the music object */
extern const u8 rf_night_play[];     /* play(music, channel, track, volume) */
extern const u8 rf_night_volume[];   /* volume(music, channel, frames, volume) */
extern const u8 rf_night_stop[];     /* stop(music, channel); 7 if not found */
extern u8 *const rf_night_tracks[];  /* global holding the music's tracks in memory */
extern const u8 rf_night_track[];    /* its value: the village's track, its ID */
extern const u8 rf_night_riff[];     /* its value: the night track's RIFF size */
extern const u8 rf_day_riff[];       /* its value: the day track's RIFF size */
/* lobby_task's Village -> House and House -> Village door entries' flags. */
extern const u8 rf_night_mode[];     /* the disc's start for Nighttime, + 1: 1 sometimes, 2 always night, 3 always day */
extern u8 rf_night_door_a[];
extern u8 rf_night_door_b[];

#define SKY_LAYER 2
#define SOLID 5
#define BUCKETS 32

#define UNCACHED 0x40000000u
/* A door flag: the stage change keeps the loaded map pack. */
#define DOOR_KEEP_MAP_PACK 0x08u

/* How much of the baked building shadows' strength the night keeps, in 256ths. */
#define SHADOW_KEEP 80u
/*
 * The ground mist at its thickest, the same in every channel: the screen keeps 5 or 6 bits of
 * each, and a faint tint added to it rounds to bands of green and purple on the snow.
 */
#define MIST_GREY 40u
/* The Farm's clouds, in 256ths of their day's strength: the moon and the stars show through. */
#define FARM_CLOUDS 120u
/* The Farm has no fires, only the moon: its ground is a little lighter than the village's. */
#define FARM_GAIN 1.4f
/* The fog: the colour of the sky's dark end. */
#define FOG_R 0x04u
#define FOG_G 0x06u
#define FOG_B 0x10u
#define FOG_NEAR 500.0f
#define FOG_FAR 9000.0f
/* The Farm's far shore is much further off than anything in the village. */
#define FARM_FOG_FAR 26000.0f
/* The way the first directional light travels (vanilla's sun: -1, -1, 1): down from the moon in the sky. */
#define MOON_DIR 0.42f, -0.60f, 0.84f
/* The second one's: a faint fill from the other side, so a back turned to the moon isn't black. */
#define FILL_DIR -0.30f, -0.50f, -1.0f
/* The Farm's two: its sky is mirrored north to south, so the moon hangs over the lake. */
#define FARM_MOON_DIR 0.42f, -0.60f, -0.84f
#define FARM_FILL_DIR -0.30f, -0.50f, 1.0f

/* PSP GE command opcodes. */
#define GE_VADDR 0x01u
#define GE_IADDR 0x02u
#define GE_PRIM 0x04u
#define GE_RET 0x0bu
#define GE_BASE 0x10u
#define GE_VTYPE 0x12u
#define GE_OFFSET 0x13u
#define GE_ORIGIN 0x14u
#define GE_LIGHTING 0x17u
#define GE_LTE3 0x1bu
#define GE_CULL 0x1du
#define GE_TEXTURE 0x1eu
#define GE_FOG 0x1fu
#define GE_DITHER 0x20u
#define GE_BLEND 0x21u
#define GE_ALPHA_TEST 0x22u
#define GE_DEPTH_TEST 0x23u
#define GE_WORLD_NUM 0x3au
#define GE_WORLD_DATA 0x3bu
#define GE_SHADE 0x50u
/* Light n's registers: type, position (x, y, z), attenuation (constant, linear, quadratic), colours. */
#define GE_LT(n) (0x5fu + (n))
#define GE_LXP(n) (0x63u + (n) * 3u)
#define GE_LCA(n) (0x7bu + (n) * 3u)
#define GE_LAC(n) (0x8fu + (n) * 3u)
#define GE_POINT_LIGHT 0x000100u
#define GE_DEPTH_FUNC 0xdeu
#define GE_BLEND_MODE 0xdfu
#define GE_BLEND_SRC 0xe0u
#define GE_BLEND_DST 0xe1u
#define GE_DEPTH_KEEP 0xe7u
#define GE_BLEND_ADD 0xdf0000a2u

/* Known texture indices in Pokke Village's 42-image .TMH0.14. */
#define TEX_CAMPFIRE_FLAMES 6u
#define TEX_FOLIAGE_AND_EMBERS 14u
#define TEX_SKY_DOME 15u
#define TEX_DISTANT_MTN_A 16u
#define TEX_DISTANT_MTN_B 17u
#define TEX_CAMPFIRE_SPARKS 34u
#define TEX_WARM_GLOW 35u
#define TEX_BUILDING_SHADOWS 30u
#define TEX_HOUSE_SUNBEAM 37u
#define TEX_SUN_FLARE 38u
#define TEX_CLOUDS 40u

/* How a source burns (`flame_level`) and its colour (`kind_rgb`). */
enum { LIGHT_LANTERN, LIGHT_FIRE, LIGHT_FORGE, LIGHT_CANDLE };

/* Warm light sources: baked into the vertex colours, and the characters' GE lights 0, 1 and 3. */
struct warm_light {
  float x, y, z;
  float radius;
  float max_y; /* nothing above it is lit */
  float intensity;
  u8 kind;
  u8 halo;      /* its glow halo's radius, in tens of units (Pokke Village only) */
  u8 halo_lift; /* and how far above the source it hangs */
  u8 glow;      /* and how bright, in hundredths of the campfire's */
};

#define WARM_LIGHT_COUNT 6u
static const struct warm_light warm_lights[WARM_LIGHT_COUNT] = {
    /* Main Pokke Village square campfire (by the Village Chief). */
    {10509.0f, -720.0f, 8533.0f, 560.0f, -420.0f, 0.85f, LIGHT_FIRE, 19u, 10u, 100u},
    /* Item Shop: under the front of its roof, over the stalls, so the shopkeeper's face is lit. */
    {10800.0f, -530.0f, 9440.0f, 500.0f, -200.0f, 1.00f, LIGHT_LANTERN, 20u, 20u, 26u},
    /* Armory: the same, over its counter. */
    {11400.0f, -530.0f, 9860.0f, 500.0f, -200.0f, 1.00f, LIGHT_LANTERN, 20u, 20u, 26u},
    /* Smithy: at the mouth of the forge, where its flames are. */
    {11490.0f, -590.0f, 9430.0f, 400.0f, -300.0f, 0.95f, LIGHT_FORGE, 17u, 10u, 60u},
    /* Gathering Hall: in its doorway, under the porch. */
    {8950.0f, -610.0f, 9130.0f, 380.0f, -300.0f, 0.90f, LIGHT_LANTERN, 18u, 25u, 85u},
    /* Hunter's House: in its doorway. */
    {10120.0f, -130.0f, 11460.0f, 340.0f, 150.0f, 0.78f, LIGHT_LANTERN, 18u, 30u, 105u},
};

/* Hunter's House indoor night light sources: fireplace hearth & dresser candles. */
#define HOUSE_LIGHT_COUNT 2u
static const struct warm_light house_lights[HOUSE_LIGHT_COUNT] = {
    /* House fireplace hearth (`dyn mesh[14/15]`). */
    {1926.0f, 50.0f, 781.0f, 620.0f, 350.0f, 0.95f, LIGHT_FIRE, 0u, 0u, 0u},
    /* House red dresser candles (`dyn mesh[17]`). */
    {1917.0f, 45.0f, 1176.0f, 380.0f, 350.0f, 0.88f, LIGHT_CANDLE, 0u, 0u, 0u},
};

/* 3D Starfield + Moon geometry (ABGR8888 colour + s16 xyz, 12 bytes/vert, VTYPE 0x11c). */
struct sky_vert {
  u32 colour;
  s16 x, y, z;
  u16 pad;
};

#define STAR_COUNT 300u
#define MOON_SEGMENTS 10u
#define SKY_VERTS (STAR_COUNT * 3u + MOON_SEGMENTS * 6u)
#define SKY_RADIUS 1000.0f

/* In the town bank, which is zeroed as the town loads: the sky and the fireflies are built anew then. */
RF_TOWN_BEGIN
static struct sky_vert sky_verts[SKY_VERTS] __attribute__((aligned(16)));
static u8 sky_built, fly_built;
RF_TOWN_END
static u8 star_r[STAR_COUNT], star_g[STAR_COUNT], star_b[STAR_COUNT];
static u8 star_phase[STAR_COUNT], star_speed[STAR_COUNT];
static u8 sky_mirrored; /* the Farm's: north to south, for its moon to hang over the lake */

/*
 * The night sky of Pokke Village and the House: rings of points at these heights (the sine of
 * their elevation), dark overhead and lighter towards the horizon. It stands in for the stage's
 * own dome (`drop_mesh`), which is painted over anything drawn before it and covers the north
 * only, leaving the sky behind the campfire black.
 */
struct glow_ring {
  float up;
  u8 r, g, b;
};
#define GLOW_RINGS 7u
#define GLOW_SIDES 16u
static const struct glow_ring glow_rings[GLOW_RINGS] = {
    {-0.50f, 9u, 17u, 31u},  {0.00f, 15u, 28u, 47u}, {0.10f, 14u, 26u, 45u}, {0.22f, 10u, 20u, 38u},
    {0.42f, 5u, 12u, 27u},  {0.70f, 2u, 6u, 17u},   {1.00f, 1u, 3u, 11u},
};
#define GLOW_POINTS (GLOW_RINGS * (GLOW_SIDES + 1u))
#define GLOW_STRIP (2u * (GLOW_SIDES + 1u))
static struct sky_vert glow_verts[GLOW_POINTS] __attribute__((aligned(16)));
static u8 glow_index[(GLOW_RINGS - 1u) * GLOW_STRIP] __attribute__((aligned(4)));

/* 3D world-space additive warm lantern glow halos (campfire + shops + doorways). */
#define HALO_SEGMENTS 10u
/*
 * Pools of firelight on the ground: additive discs just above it, bright in
 * the middle and fading to nothing at the rim. The night palettes leave the
 * ground too dark for its vertex colours alone to show a doorway's light.
 * Pool i is warm light i's, and burns at its level. A disc is rings of points
 * that each lie on the stage's floor (`read_ground`), so it follows the ground
 * rather than hanging level: a flat disc was hidden wherever the ground rose
 * above it, which left the grass round the campfire a dark triangle in the
 * middle of its glow, and showed in the air past the cliff's edge. Where
 * there is no floor under a point it is dark.
 */
struct pool {
  float x, y, z;
  float radius;
  u8 r, g, b;
};
#define POOL_COUNT 5u
static const struct pool pools[POOL_COUNT] = {
    /* Around the campfire. */
    {10509.0f, -700.0f, 8533.0f, 480.0f, 116u, 52u, 14u},
    /* Out of the Item Shop's door. */
    {10830.0f, -698.0f, 9340.0f, 400.0f, 92u, 46u, 14u},
    /* Out of the Armory's door. */
    {11370.0f, -696.0f, 9740.0f, 400.0f, 92u, 46u, 14u},
    /* In front of the Smithy's forge. */
    {11480.0f, -696.0f, 9370.0f, 360.0f, 112u, 58u, 14u},
    /* Out of the Gathering Hall's door. */
    {8980.0f, -698.0f, 9150.0f, 380.0f, 88u, 44u, 14u},
};
#define HALO_PULL 130.0f /* how far towards the camera a halo is brought */
#define HALO_VERTS (WARM_LIGHT_COUNT * HALO_SEGMENTS * 3u)
static struct sky_vert halo_verts[HALO_VERTS] __attribute__((aligned(16)));
/* A pool: its middle, then POOL_RINGS rings of HALO_SEGMENTS points, the last at its rim. */
#define POOL_RINGS 3u
#define POOL_POINTS (1u + POOL_RINGS * HALO_SEGMENTS)
#define POOL_TRIANGLES (HALO_SEGMENTS * (1u + 2u * (POOL_RINGS - 1u)))
#define POOL_VERTS (POOL_COUNT * POOL_POINTS)
#define POOL_INDICES (POOL_COUNT * POOL_TRIANGLES * 3u)
_Static_assert(POOL_VERTS <= 256u, "a pool's points are u8 indices");
static struct sky_vert pool_verts[POOL_VERTS] __attribute__((aligned(16)));
static u8 pool_index[POOL_INDICES] __attribute__((aligned(4)));
static u8 pool_on[POOL_VERTS];   /* a floor under the point */
static u8 pool_fade[POOL_VERTS]; /* its share of the middle's colour, in 255ths */
/* How far above the floor the glows lie, and what height counts as the village's ground. */
#define POOL_ABOVE 14.0f
#define MIST_ABOVE 24.0f
#define GROUND_LOW -1000.0f
#define GROUND_HIGH -300.0f
/* The floor the glows were laid on (0: none to follow, they hang level), and whether they were. */
static const u8 *ground_floor;
static u8 ground_read;

/*
 * Ground mist: a sheet of additive triangles a little above the square's
 * ground, drawn twice at two heights. Each grid point's brightness drifts
 * between two random levels at its own pace, so soft patches swell and thin;
 * the rim is always clear, and near a fire the mist takes its colour. The
 * ground's own rises cut through the sheets, which leaves the mist lying in
 * the low parts.
 */
#define MIST_N 13u
#define MIST_VERTS (MIST_N * MIST_N)
#define MIST_INDICES ((MIST_N - 1u) * (MIST_N - 1u) * 6u)
#define MIST_CELL 340.0f
#define MIST_X 8200.0f
#define MIST_Z 7600.0f
#define MIST_Y -684.0f
static struct sky_vert mist_verts[MIST_VERTS] __attribute__((aligned(16)));
static u8 mist_index[MIST_INDICES] __attribute__((aligned(4)));
static u8 mist_low[MIST_VERTS], mist_high[MIST_VERTS], mist_phase[MIST_VERTS];
static u8 mist_warm[MIST_VERTS];
static u8 mist_on[MIST_VERTS]; /* a floor under the grid point */
static u8 mist_built;

struct node {
  const void *const *vtable;
  u32 flags;
  struct node *next;
  float depth;
};
#define DRAW 3

/* Bitset for deduplicating shared 2-byte-aligned vertex colour offsets in PMO (up to 294,912 B). */
#define SEEN_WORDS 4608u

/* The Farm's fireflies (emit_fireflies()). */
#define FLY_COUNT 48u
#define FLY_SEGMENTS 6u
/* A fly: its middle, a ring at the core's edge and a ring at the glow's. */
#define FLY_STRIDE (1u + 2u * FLY_SEGMENTS)
#define FLY_VERTS (FLY_COUNT * FLY_STRIDE)
#define FLY_INDICES (FLY_COUNT * FLY_SEGMENTS * 9u)

/*
 * One room for two: the bitset is only used while a stage's pack is graded, before anything of the
 * stage is drawn, and the fireflies are built anew after. The GE is long done with the Farm's last
 * frame by then: the game waits for it every frame, and reads the pack over many. Read and written past
 * the data cache only. Only the town has either, so a quest has the room for its own (rf.h).
 */
union room {
  u32 seen_bits[SEEN_WORDS];
  struct {
    struct sky_vert verts[FLY_VERTS];
    u16 index[FLY_INDICES];
  } flies;
};
_Static_assert(sizeof(union room) <= RF_STAGE_ROOM_BYTES, "the stage room is too small");
#define shared (*(union room *)rf_stage_room)

static u8 *game_save;
static u16 town_stage;
static u16 drawn_stage; /* the last scene's */
static float hunter_pos[3];
static u8 was_in_quest;
static u32 frame_tick;
static u32 rng_state;
/* This frame's stage when its fires light the characters (Pokke Village or the House at night), or 0. */
static u16 lit_stage;
/* Whether the fireflies light the characters this frame (Pokke Farm at night). */
static u8 fly_lit;

/* Alignment-safe little-endian helpers (entry[3] floats are 2-byte aligned on MIPS). */
static u16 get_u16(const u8 *p) { return (u16)((u32)p[0] | ((u32)p[1] << 8)); }
static s16 get_s16(const u8 *p) { return (s16)get_u16(p); }
static u32 get_u32(const u8 *p) {
  return (u32)p[0] | ((u32)p[1] << 8) | ((u32)p[2] << 16) | ((u32)p[3] << 24);
}
static float get_f32(const u8 *p) {
  union {
    u32 u;
    float f;
  } x;
  x.u = get_u32(p);
  return x.f;
}
static void put_u16(u8 *p, u16 v) {
  p[0] = (u8)(v & 0xffu);
  p[1] = (u8)(v >> 8);
}
static void put_u32(u8 *p, u32 v) {
  p[0] = (u8)(v & 0xffu);
  p[1] = (u8)((v >> 8) & 0xffu);
  p[2] = (u8)((v >> 16) & 0xffu);
  p[3] = (u8)(v >> 24);
}
static void put_f32(u8 *p, float v) {
  union {
    u32 u;
    float f;
  } x;
  x.f = v;
  put_u32(p, x.u);
}

static u8 clamp_u8(float v) {
  if (v <= 0.0f) return 0u;
  if (v >= 255.0f) return 255u;
  return (u8)(v + 0.5f);
}

static u32 clamp_nibble(float v) {
  if (v <= 0.0f) return 0u;
  if (v >= 15.0f) return 15u;
  return (u32)(v + 0.5f);
}

static s16 clamp_s16(float v) {
  if (v < -32767.0f) return -32767;
  if (v > 32767.0f) return 32767;
  return (s16)v;
}

static float fsqrt(float x) {
  if (x <= 0.0f) return 0.0f;
  float g = x;
  for (u32 i = 0; i < 8u; i++) g = 0.5f * (g + x / g);
  return g;
}

static u32 cmd(u32 op, u32 arg) { return (op << 24) | (arg & 0xffffffu); }

static u32 fcmd(u32 op, float v) {
  union {
    float f;
    u32 u;
  } x;
  x.f = v;
  return (op << 24) | (x.u >> 8);
}

/* Nighttime, as chosen in game, or the disc's: 1 sometimes, 2 always night, 3 always day. */
static u32 night_when(void) {
  const struct rf_save_data *d = rf_save_data();
  const u8 chosen = d ? d->night_when : 0;
  return chosen && chosen <= 3u ? chosen : (u32)rf_night_mode;
}

static u32 is_night(void) {
  u32 when = night_when();
  if (when == 2u) return 1u;
  if (when == 3u) return 0u;
  struct rf_save_data *d = rf_save_data();
  return d && d->village_night != 0;
}

static float sqrt_f(float x) {
  float r;
  __asm__("sqrt.s %0, %1" : "=f"(r) : "f"(x));
  return r;
}

/* --- How the fires burn: one level a source a frame, which everything lit by it shares --- */

static float hash01(u32 n) {
  n = (n << 13) ^ n;
  n = n * (n * n * 15731u + 789221u) + 1376312589u;
  return (float)((n >> 8) & 0xffffu) * (1.0f / 65535.0f);
}

/* Smooth noise in 0..1: a new random value every 2^shift frames, eased into from the last. */
static float drift(u32 t, u32 shift, u32 seed) {
  u32 cell = t >> shift;
  float f = (float)(s32)(t & ((1u << shift) - 1u)) / (float)(s32)(1u << shift);
  f = f * f * (3.0f - 2.0f * f);
  float a = hash01(cell * 0x9e3779b1u + seed);
  float b = hash01((cell + 1u) * 0x9e3779b1u + seed);
  return a + (b - a) * f;
}

/*
 * How bright source i burns this frame, about 1. A fire dances, and now and
 * then a gust flattens it for a moment; the forge glows up and down like
 * bellows; a candle shivers; a lantern barely moves, but once in a while it
 * falters as if something passed in front of it.
 */
static float flame_level(u8 kind, u32 i) {
  u32 t = frame_tick, seed = i * 0x2c1b3c6du + 0x51u;
  float l;
  if (kind == LIGHT_FIRE) {
    l = 0.80f + 0.16f * drift(t, 3, seed) + 0.08f * drift(t, 1, seed + 3u);
    float gust = drift(t, 6, seed + 11u);
    if (gust < 0.16f) l *= 0.50f + gust * (0.50f / 0.16f);
  } else if (kind == LIGHT_FORGE) {
    float b = drift(t, 5, seed);
    l = 0.70f + 0.34f * b * b + 0.05f * drift(t, 1, seed + 5u);
  } else if (kind == LIGHT_CANDLE) {
    l = 0.84f + 0.12f * drift(t, 2, seed) + 0.04f * drift(t, 1, seed + 7u);
  } else {
    l = 0.92f + 0.06f * drift(t, 5, seed);
    float falter = drift(t, 7, seed + 9u);
    if (falter < 0.07f) l *= 0.60f + falter * (0.40f / 0.07f);
  }
  return l;
}

/* Each kind's colour at full strength: gold lanterns, orange fire, red coals, pale candlelight. */
static const float kind_rgb[4][3] = {
    {1.00f, 0.66f, 0.32f},
    {1.00f, 0.54f, 0.18f},
    {1.00f, 0.40f, 0.10f},
    {1.00f, 0.62f, 0.28f},
};

/* A flame that dims also reddens: green falls with the square of its level, blue with the cube. */
static void flame_rgb(u8 kind, float level, float out[3]) {
  const float *c = kind_rgb[kind & 3u];
  out[0] = c[0] * level;
  out[1] = c[1] * level * level;
  out[2] = c[2] * level * level * level;
}

/* A GE colour word (0xBBGGRR) from 0..1 floats. */
static u32 colour_word(float r, float g, float b) {
  return ((u32)clamp_u8(b * 255.0f) << 16) | ((u32)clamp_u8(g * 255.0f) << 8) | clamp_u8(r * 255.0f);
}

#define MAX_LIGHTS WARM_LIGHT_COUNT
static float light_level[MAX_LIGHTS];

static void stage_lights(u16 stage, const struct warm_light **lights, u32 *count) {
  if (stage == AREA_HOUSE) {
    *lights = house_lights;
    *count = HOUSE_LIGHT_COUNT;
  } else {
    *lights = warm_lights;
    *count = WARM_LIGHT_COUNT;
  }
}

static void update_light_levels(u16 stage) {
  const struct warm_light *lights;
  u32 count;
  stage_lights(stage, &lights, &count);
  for (u32 i = 0; i < count; i++) light_level[i] = flame_level(lights[i].kind, i);
}

/*
 * The characters' warm lights: for each character, the three sources nearest
 * it, in view space (the game's world matrices take in the view, and the GE's
 * own is the identity). A light's strength fades to nothing as the next
 * source comes as near, so when the nearest three change, the one that
 * leaves is already dark. The point light's own ambient is a little of its
 * colour: firelight thrown back by the snow, close to it only.
 */
#define SLOTS 3u
#define SLOT_FADE 320.0f
/* 1 / (CA + LA d + QA d²): bright within a couple of metres, a trace across the square. */
#define ATTEN_C 0.25f
#define ATTEN_L 0.0006f
#define ATTEN_Q 0.0000045f
struct slots {
  u32 count;
  float pos[SLOTS][3];
  u32 diffuse[SLOTS], ambient[SLOTS];
};

/* This frame's sources in view space, their lift above the flame, and their colour at full. */
static u8 src_placed; /* for this scene draw: the camera moves under photo mode, where frame_tick stands */
static u32 src_count;
static float src_view[MAX_LIGHTS][3];
static float src_lift[3];
static float src_rgb[MAX_LIGHTS][3];
/* The hunter's three: light 3 for all of Layer 5, and what a character keeps if its own aren't found. */
static struct slots hunter_slots;

/* The three sources nearest `at` (view space) into `s`, nearest first. */
static void choose_slots(const float *at, struct slots *s) {
  u8 order[MAX_LIGHTS];
  float dist[MAX_LIGHTS];
  for (u32 i = 0; i < src_count; i++) {
    float dx = at[0] - src_view[i][0];
    float dy = at[1] - src_view[i][1];
    float dz = at[2] - src_view[i][2];
    dist[i] = sqrt_f(dx * dx + dy * dy + dz * dz);
    u32 k = i;
    while (k > 0u && dist[order[k - 1u]] > dist[i]) {
      order[k] = order[k - 1u];
      k--;
    }
    order[k] = (u8)i;
  }
  float next = src_count > SLOTS ? dist[order[SLOTS]] : 1.0e30f;
  s->count = 0u;
  for (u32 n = 0; n < SLOTS && n < src_count; n++) {
    u32 i = order[n];
    float fade = (next - dist[i]) * (1.0f / SLOT_FADE);
    if (fade > 1.0f) fade = 1.0f;
    const float *rgb = src_rgb[i];
    s->diffuse[n] = colour_word(rgb[0] * fade, rgb[1] * fade, rgb[2] * fade);
    fade *= 0.14f;
    s->ambient[n] = colour_word(rgb[0] * fade, rgb[1] * fade, rgb[2] * fade);
    for (u32 c = 0; c < 3u; c++) s->pos[n][c] = src_view[i][c] + src_lift[c];
    s->count = n + 1u;
  }
}

/* Once a frame: the sources in view space at their levels, and the hunter's three. */
static void place_sources(void) {
  if (src_placed) return;
  src_placed = 1u;
  src_count = 0u;
  hunter_slots.count = 0u;
  const u8 *cam = *rf_night_camera;
  if (!cam || !lit_stage) return;
  const struct warm_light *lights;
  u32 count;
  stage_lights(lit_stage, &lights, &count);
  const float *V = (const float *)(cam + CAMERA_VIEW);
  float lift = lit_stage == AREA_HOUSE ? 40.0f : 70.0f;
  for (u32 c = 0; c < 3u; c++) src_lift[c] = lift * V[4u + c];
  for (u32 i = 0; i < count; i++) {
    const struct warm_light *L = &lights[i];
    for (u32 c = 0; c < 3u; c++)
      src_view[i][c] = L->x * V[c] + L->y * V[4u + c] + L->z * V[8u + c] + V[12u + c];
    flame_rgb(L->kind, light_level[i], src_rgb[i]);
    for (u32 c = 0; c < 3u; c++) src_rgb[i][c] *= L->intensity;
  }
  src_count = count;
  float h[3];
  for (u32 c = 0; c < 3u; c++)
    h[c] = hunter_pos[0] * V[c] + hunter_pos[1] * V[4u + c] + hunter_pos[2] * V[8u + c] + V[12u + c];
  choose_slots(h, &hunter_slots);
}

/* GE light n as point light `k` of `s` (dark if it has no such light): always LIGHT_WORDS words. */
#define LIGHT_WORDS 10u
static const float fire_atten[3] = {ATTEN_C, ATTEN_L, ATTEN_Q};
static u32 *emit_light_atten(u32 *out, u32 n, const struct slots *s, u32 k, const float *atten) {
  u32 lit = k < s->count;
  *out++ = cmd(GE_LT(n), GE_POINT_LIGHT);
  for (u32 c = 0; c < 3u; c++) *out++ = fcmd(GE_LXP(n) + c, lit ? s->pos[k][c] : 0.0f);
  *out++ = fcmd(GE_LCA(n), atten[0]);
  *out++ = fcmd(GE_LCA(n) + 1u, atten[1]);
  *out++ = fcmd(GE_LCA(n) + 2u, atten[2]);
  *out++ = cmd(GE_LAC(n), lit ? s->ambient[k] : 0u);
  *out++ = cmd(GE_LAC(n) + 1u, lit ? s->diffuse[k] : 0u);
  *out++ = cmd(GE_LAC(n) + 2u, 0u);
  return out;
}

static u32 *emit_light(u32 *out, u32 n, const struct slots *s, u32 k) {
  return emit_light_atten(out, n, s, k, fire_atten);
}

/*
 * A firefly's light, on GE light 3 alone (the game's moon keeps 0-2): bright
 * on what it hovers by, half as strong 80 units off, gone within a few metres.
 */
static const float fly_atten[3] = {1.0f, 0.0f, 1.0f / (80.0f * 80.0f)};
static void choose_fly(const float *at, struct slots *s); /* with the fireflies, below */
static struct slots hunter_fly;
static u32 *emit_fly_light(u32 *out, const struct slots *s) {
  return emit_light_atten(out, 3u, s, 0u, fly_atten);
}

/* Lights 0, 1 and 3 as the three of `s`. */
#define CHARACTER_WORDS (3u * LIGHT_WORDS)
static u32 *emit_character_lights(u32 *out, const struct slots *s) {
  out = emit_light(out, 0u, s, 0u);
  out = emit_light(out, 1u, s, 1u);
  return emit_light(out, 3u, s, 2u);
}

/*
 * A character's lights are written before its world matrix: the first light
 * writer's caller emits the matrix next (`0x3a` and twelve `0x3b`), then
 * the character, then calls the second writer, all before the frame's list
 * goes to the GE. So the hunter's three go in first, and once the matrix is
 * in the list, they are written over with the three nearest the character,
 * where the matrix puts it.
 */
static u32 *pending_lights;

static float f24(u32 w) {
  union {
    u32 u;
    float f;
  } x;
  x.u = w << 8;
  return x.f;
}

static void resolve_pending(void) {
  u32 *at = pending_lights;
  pending_lights = 0;
  if (!at) return;
  const u32 *end = *rf_night_list;
  /*
   * Only lights in the list being built: the character's own draw (bones,
   * calls) follows them before the second writer, but the frame's other
   * list is 0x40000 bytes away.
   */
  if (end <= at || end - at > 0x4000) return;
  const u32 *p = at + (fly_lit ? LIGHT_WORDS : CHARACTER_WORDS);
  for (u32 k = 0; k < 16u && p + 13 <= end; k++, p++) {
    if ((*p >> 24) != GE_WORLD_NUM) continue;
    for (u32 j = 1; j <= 12u; j++)
      if ((p[j] >> 24) != GE_WORLD_DATA) return;
    float where[3] = {f24(p[10]), f24(p[11]), f24(p[12])};
    struct slots own;
    if (fly_lit) {
      choose_fly(where, &own);
      emit_fly_light(at, &own);
    } else {
      choose_slots(where, &own);
      emit_character_lights(at, &own);
    }
    return;
  }
}

/* Whether the loaded map pack was graded for night. */
static u8 pack_at_night;

u32 rf_village_night_shown(void) { return pack_at_night; }

/*
 * The Village <-> House doors share the loaded map pack by day, as on a plain
 * disc. While the pack is graded for night, or a night is rolled, each stage
 * loads its own: the House is graded as the House, and day or night shows as
 * soon as the hunter steps out.
 */
static void night_doors(void) {
  u8 *doors[2] = {rf_night_door_a, rf_night_door_b};
  static const u16 to[2] = {AREA_HOUSE, AREA_POKKE};
  u32 keep = !pack_at_night && !is_night();
  for (u32 i = 0; i < 2u; i++) {
    /* Only while lobby_task is loaded: an entry starts with the stage it leads to. */
    if (get_u16(doors[i] - 2) != to[i]) continue;
    if (keep) *doors[i] |= DOOR_KEEP_MAP_PACK;
    else *doors[i] &= (u8)~DOOR_KEEP_MAP_PACK;
  }
}

/*
 * The music's tracks: the object rf_night_tracks holds. Two channels first,
 * 24 bytes each, then each track {data, room, size, id} from 0x30.
 */
#define CHANNEL_TRACK 4 /* the index of the track it plays */
#define TRACKS_FIRST 0x30
#define TRACKS_COUNT 21
#define TRACK_BYTES 16
#define TRACK_ROOM 4
#define TRACK_SIZE 8
#define TRACK_ID 0xc
#define RIFF_SIZE 4
/* Disc files the patch adds (village-night.ts). */
#define NIGHT_TRACK_PATH "disc0:/WSNIGHT.AT3"
#define DAY_TRACK_PATH "disc0:/WSDAY.AT3"

/* Set once a track couldn't be read, so a stage asking every frame doesn't read every frame. */
static u32 track_failed;

/* The village's track in the music's tracks, and its index; 0 while the town hasn't loaded it. */
static u8 *village_track(u32 *index) {
  if (rf_night_stop == (const u8 *)7 || rf_night_play == (const u8 *)5) return 0;
  u8 *t = *rf_night_tracks;
  if (!t) return 0;
  for (u32 i = 0; i < TRACKS_COUNT; i++) {
    u8 *e = t + TRACKS_FIRST + i * TRACK_BYTES;
    if (get_u16(e + TRACK_ID) != (u32)rf_night_track) continue;
    if (!get_u32(e)) return 0;
    *index = i;
    return e;
  }
  return 0;
}

static u32 holds(const u8 *e) { return get_u32(*(u8 *const *)e + RIFF_SIZE); }

/* Reads a disc file over the track: whether it went in whole. */
static u32 read_track(u8 *e, const char *path, u32 riff) {
  u8 *data = *(u8 **)e;
  s32 fd = sceIoOpen(path, 1, 0);
  if (fd < 0) return 0;
  s32 got = sceIoRead(fd, data, get_u32(e + TRACK_ROOM));
  sceIoClose(fd);
  if (got > 0 && holds(e) == riff && (u32)got >= riff + 8u) {
    *(u32 *)(e + TRACK_SIZE) = (u32)got;
    return 1;
  }
  /* Whatever it left is neither track: the next start reads one again. */
  if (got > 0) *(u32 *)(data + RIFF_SIZE) = 0;
  return 0;
}

/*
 * The hour the music keeps after Nighttime is switched, until a stage loads: 1 day, 2 night, or 0
 * for none kept. Sleep and quests roll an hour the music follows at once.
 */
static u8 music_kept;
/*
 * Whether the village's track was stopped and hasn't started since. A stage starts its track only
 * if the last stage's was another: between the village and the House it only sets the volume.
 */
static u8 track_owed;
static u32 music_night(void) { return music_kept ? music_kept == 2u : is_night(); }

/* Whether Pokke Village or the House (the stage being entered, as the save names it) is at night. */
static u32 home_at_night(void) {
  if (!game_save || !music_night()) return 0;
  u16 stage = get_u16(game_save + SAVE_STAGE);
  return stage == AREA_POKKE || stage == AREA_HOUSE;
}

/* Puts the track the hour wants in the village track's place: whether it may start. */
static u32 track_ready(void) {
  u32 i;
  u8 *e = village_track(&i);
  if (!e) return 1;
  if (home_at_night()) {
    if (holds(e) == (u32)rf_night_riff) return 1;
    if (!track_failed && read_track(e, NIGHT_TRACK_PATH, (u32)rf_night_riff)) return 1;
    track_failed = 1; /* the night keeps the day's music */
  }
  if (holds(e) == (u32)rf_day_riff) return 1;
  return read_track(e, DAY_TRACK_PATH, (u32)rf_day_riff);
}

/*
 * After a roll, or the load a switch of Nighttime waited for: the village's track stops if it
 * plays as the other hour's, so the stage starts it again.
 */
static void track_follow_roll(void) {
  u32 i;
  u8 *e = village_track(&i);
  if (!e || !game_save) return;
  u16 stage = get_u16(game_save + SAVE_STAGE);
  if (stage != AREA_POKKE && stage != AREA_HOUSE) return;
  if (get_u32(*rf_night_tracks + CHANNEL_TRACK) != i) return;
  u32 night = music_night() && !track_failed;
  if ((holds(e) == (u32)rf_night_riff) == night) return;
  rf_call8(rf_night_stop, (u32)*rf_night_music, 0, 0, 0, 0, 0, 0, 0);
  track_owed = 1u;
}

/* Roll a 1-in-3 chance for Pokke Village to be at night next visit (or keep it at night or day, by Nighttime). */
static void roll_hour(void) {
  struct rf_save_data *d = rf_save_data();
  if (!d) return;
  u32 mix = frame_tick ^ (game_save ? get_u32(game_save) : 0u) ^ 0x9e3779b9u;
  u32 x = (rng_state ? rng_state : 0x2468ace1u) ^ mix;
  x ^= x << 13;
  x ^= x >> 17;
  x ^= x << 5;
  rng_state = x ? x : 1u;
  u32 when = night_when();
  d->village_night = when == 2u ? 1u : when == 3u ? 0u : (rng_state % 3u == 0u) ? 1u : 0u;
  night_doors();
}

/* After a quest or a sleep: the music follows at once. */
void rf_village_night_roll(void) {
  roll_hour();
  music_kept = 0u;
  track_follow_roll();
}

/* --- Runtime in-place night transform of st139.pac / st066.pac in RAM --- */

static void write_rgb(u8 *lgt, u32 off, float r, float g, float b) {
  put_f32(lgt + off, r);
  put_f32(lgt + off + 4u, g);
  put_f32(lgt + off + 8u, b);
}

/*
 * The daylight's glare, laid over the whole screen, a colour a corner (RGBA, its strength in the
 * alpha): a pale haze at the top in the village, the House and the Kitchen, a fainter one all over
 * the Gathering Hall, pink in all four on the Farm. By night there is none.
 */
static void clear_glare(u8 *lgt) {
  for (u32 at = 0x8au; at <= 0x96u; at += 4u) put_u32(lgt + at, 0x00ffffffu);
}

static void apply_night_lighting(u8 *lgt, float fog_far, u32 fires) {
  /*
   * Fog the colour of the sky's dark end, starting well past the hunter: far
   * roofs and pines sink into the dark rather than into a blue haze, and the
   * lit doorways stay the brightest things in view.
   */
  lgt[0x02] = FOG_R;
  lgt[0x03] = FOG_G;
  lgt[0x04] = FOG_B;
  lgt[0x05] = 0xffu;
  put_f32(lgt + 0x06, FOG_NEAR);
  put_f32(lgt + 0x0a, fog_far);

  /*
   * Characters: the three directional lights' colours, then three ambient
   * terms the game adds together. One pale silver key from the moon carves
   * hunters and villagers out of the dark ground; the fills and the ambient
   * stay low and close to neutral, so the unlit side of armour reads as dark
   * and not as blue.
   */
  if (fires) {
    write_rgb(lgt, 0x0e, MOON_DIR);
    write_rgb(lgt, 0x1a, FILL_DIR);
  } else {
    write_rgb(lgt, 0x0e, FARM_MOON_DIR);
    write_rgb(lgt, 0x1a, FARM_FILL_DIR);
  }
  write_rgb(lgt, 0x32, 0.42f, 0.50f, 0.66f);
  write_rgb(lgt, 0x3e, 0.14f, 0.17f, 0.23f);
  write_rgb(lgt, 0x4a, 0.03f, 0.04f, 0.06f);
  write_rgb(lgt, 0x56, 0.035f, 0.04f, 0.05f);
  write_rgb(lgt, 0x62, 0.02f, 0.02f, 0.03f);
  write_rgb(lgt, 0x6e, 0.015f, 0.015f, 0.02f);
  if (fires) {
    /*
     * In Pokke Village the fires take lights 0 and 1 (`emit_light`), so the
     * moon moves to the third, a little dimmer: away from the fires a hunter
     * is a cold-edged shape in the dark, close to them warm on one side.
     */
    write_rgb(lgt, 0x26, MOON_DIR);
    write_rgb(lgt, 0x4a, 0.34f, 0.40f, 0.56f);
  } else {
    /* As the hunter faces the Farm's lake the moon is beyond them, and the camera sees
       their unlit back: the fill alone leaves it a black shape. */
    write_rgb(lgt, 0x26, MOON_DIR);
    write_rgb(lgt, 0x4a, 0.24f, 0.29f, 0.38f);
  }

  /*
   * Where the sun is: characters' shadows fall away from it, at one short
   * length whatever its height. Far above the stage they gather under the
   * feet, where a hard-edged sun shadow doesn't show; nothing in this block
   * sets how dark they are.
   */
  put_f32(lgt + 0x7e, 1.0e6f);
  clear_glare(lgt);
}

/*
 * The Felyne Kitchen keeps its fire, so it stays the warmest room: the light
 * on the hunter and the chefs dims and turns to firelight, and what shows
 * through the windows is night.
 */
static void apply_kitchen_night_lighting(u8 *lgt) {
  lgt[0x02] = FOG_R;
  lgt[0x03] = FOG_G;
  lgt[0x04] = FOG_B;
  write_rgb(lgt, 0x32, 0.52f, 0.40f, 0.28f);
  write_rgb(lgt, 0x3e, 0.36f, 0.27f, 0.18f);
  write_rgb(lgt, 0x4a, 0.12f, 0.10f, 0.09f);
  write_rgb(lgt, 0x56, 0.08f, 0.07f, 0.07f);
  write_rgb(lgt, 0x62, 0.05f, 0.045f, 0.045f);
  write_rgb(lgt, 0x6e, 0.07f, 0.06f, 0.06f);
  put_f32(lgt + 0x7e, 1.0e6f);
  clear_glare(lgt);
}

static void apply_house_night_lighting(u8 *lgt) {
  /*
   * The hearth and the candles take lights 0, 1 and 3 on a character
   * (`emit_light`), which leaves light 2 and the three ambient terms to keep
   * a hunter asleep across the room from them visible: a soft light from
   * above, and a little warm ambient.
   */
  write_rgb(lgt, 0x26, 0.0f, -1.0f, 0.2f);
  write_rgb(lgt, 0x32, 0.16f, 0.15f, 0.20f);
  write_rgb(lgt, 0x3e, 0.06f, 0.06f, 0.10f);
  write_rgb(lgt, 0x4a, 0.62f, 0.52f, 0.54f);
  write_rgb(lgt, 0x56, 0.14f, 0.12f, 0.13f);
  write_rgb(lgt, 0x62, 0.12f, 0.10f, 0.11f);
  write_rgb(lgt, 0x6e, 0.12f, 0.10f, 0.11f);
  clear_glare(lgt);
}

/* The Gathering Hall is torchlit by day already: its fog and its lights stay. */
static void apply_hall_night_lighting(u8 *lgt) {
  put_f32(lgt + 0x7e, 1.0e6f);
  clear_glare(lgt);
}

/*
 * One palette colour by night. A flat multiply by a blue only tints the day
 * scene, so this is a curve: colours lose most of their saturation (the eye
 * sees little colour in the dark, and day's yellow flowers and green grass
 * would stand out), dark colours are crushed towards black much harder than
 * light ones, and the cool silver-blue tint grows with brightness, so only
 * what would catch moonlight (snow, pale stone) reads as blue.
 */
static void night_grade(u8 *p, float gain) {
  float r = p[0], g = p[1], b = p[2];
  float l = 0.299f * r + 0.587f * g + 0.114f * b;
  float t = l * (1.0f / 255.0f);
  float k = (0.07f + 0.33f * t) * gain;
  r = (l + (r - l) * 0.35f) * k;
  g = (l + (g - l) * 0.35f) * k;
  b = (l + (b - l) * 0.35f) * k;
  p[0] = clamp_u8(r * (0.84f - 0.22f * t));
  p[1] = clamp_u8(g * (0.92f - 0.08f * t));
  p[2] = clamp_u8(b + 2.0f);
}

/*
 * Pokke Village's: the same dark, but what is nearly white by day (snow) climbs on to a moonlit
 * silver-blue. It holds the whole of the cool tint, as the village's vertex colours are shaded
 * without one: 4 bits a channel, a tint there rounds to patches of green and purple on the snow.
 */
static void village_grade(u8 *p, float gain) {
  float r = p[0], g = p[1], b = p[2];
  float l = 0.299f * r + 0.587f * g + 0.114f * b;
  float t = l * (1.0f / 255.0f);
  float k = (0.115f + 0.24f * t + 0.16f * t * t * t) * gain;
  r = (l + (r - l) * 0.35f) * k;
  g = (l + (g - l) * 0.35f) * k;
  b = (l + (b - l) * 0.35f) * k;
  p[0] = clamp_u8(r * (0.79f - 0.17f * t));
  p[1] = clamp_u8(g * (0.89f - 0.10f * t));
  p[2] = clamp_u8(b + 2.0f);
}

/* The campfire's logs share the foliage texture: its orange embers (not the yellow flowers) stay lit. */
static u32 is_ember(u32 r, u32 g, u32 b) {
  return r >= 170u && r >= b + 70u && g >= 60u && g * 20u < r * 17u;
}

/* What a stage's texture is by night. */
enum {
  ROLE_KEEP,   /* fire, and anything indoors: as by day */
  ROLE_GRADE,  /* the night curve */
  ROLE_SKY,    /* the sky dome: remapped to a near-black indigo */
  ROLE_FAR,    /* far slopes and peaks: dark shapes against the sky */
  ROLE_CLOUD,  /* clouds: barely lighter than the sky */
  ROLE_FLARE,  /* the sun's flare: all but gone */
  ROLE_BLACK,  /* sunbeams and rainbows: gone */
  ROLE_SHADOW, /* the buildings' baked sun shadows: faded */
  ROLE_EMBERS, /* graded, but for its orange embers */
  ROLE_LIT,    /* what the village's fires light: kept bright, its dark in the vertex colours */
};

/*
 * Pokke Village's wood, plaster, cloth, food and stone (0, 2, 4, 5, 9, 11, 13, 31). A vertex
 * colour only darkens its texture, so a palette as dark as the night leaves a wall black
 * however much firelight falls on it: these keep a bright palette, and what no fire reaches
 * is darkened by its vertices instead (`night_shade`).
 */
#define LIT_TEXTURES ((1u << 0) | (1u << 2) | (1u << 4) | (1u << 5) | (1u << 9) | (1u << 11) | (1u << 13))
static u32 is_lit_texture(u32 i) { return i == 31u || (i < 31u && ((LIT_TEXTURES >> i) & 1u)); }

static u32 texture_role(u32 stage, u32 i) {
  if (stage == AREA_POKKE) {
    if (i == TEX_CAMPFIRE_FLAMES || i == TEX_CAMPFIRE_SPARKS || i == TEX_WARM_GLOW) return ROLE_KEEP;
    if (i == TEX_SKY_DOME) return ROLE_SKY;
    if (i == TEX_DISTANT_MTN_A || i == TEX_DISTANT_MTN_B) return ROLE_FAR;
    if (i == TEX_CLOUDS) return ROLE_CLOUD;
    if (i == TEX_SUN_FLARE) return ROLE_FLARE;
    if (i == TEX_BUILDING_SHADOWS) return ROLE_SHADOW;
    if (i == TEX_FOLIAGE_AND_EMBERS) return ROLE_EMBERS;
    return is_lit_texture(i) ? ROLE_LIT : ROLE_GRADE;
  }
  if (stage == AREA_HOUSE) {
    /* The same pack as the village's: only what shows through the window, and the sunbeams. */
    if (i == TEX_SKY_DOME) return ROLE_SKY;
    if (i == TEX_DISTANT_MTN_B) return ROLE_FAR;
    if (i == TEX_CLOUDS) return ROLE_CLOUD;
    if (i == TEX_FOLIAGE_AND_EMBERS) return ROLE_EMBERS;
    if (i == TEX_HOUSE_SUNBEAM) return ROLE_BLACK;
    return ROLE_KEEP;
  }
  if (stage == AREA_FARM) {
    if (i == 1u) return ROLE_SKY;
    if (i == 19u || i == 20u) return ROLE_FAR;
    if (i == 33u) return ROLE_CLOUD;
    if (i == 38u) return ROLE_FLARE;
    if (i == 36u) return ROLE_BLACK; /* the rainbow */
    return ROLE_GRADE;
  }
  if (stage == AREA_HALL) {
    /* Torchlit already: only the mountains and the snow past its doorways, and the daylight falling in. */
    if (i == 1u) return ROLE_FAR;
    if (i == 20u) return ROLE_GRADE;
    if (i == 27u || i == 28u) return ROLE_BLACK;
    return ROLE_KEEP;
  }
  /*
   * The Felyne Kitchen: the view through its windows (13 is the mountain backdrop), the icicles
   * hanging outside them (18), and the sunbeams.
   */
  if (i == 13u) return ROLE_FAR;
  if (i == 18u || (i >= 20u && i <= 28u)) return ROLE_GRADE;
  if (i == 42u) return ROLE_BLACK;
  return ROLE_KEEP;
}

static float luma(const u8 *p) { return 0.299f * p[0] + 0.587f * p[1] + 0.114f * p[2]; }

/*
 * A palette entry as RGBA8888, whichever of the GE's four palette formats it
 * is kept in (0: 565, 1: 5551, 2: 4444, 3: 8888), and back: each channel's
 * shift and width in the entry, a width of 0 being no alpha (read as opaque).
 * Most stage textures are 8888; the Kitchen's snowy greenery outside
 * (`tex[22]`) is 5551.
 */
static const u8 entry_bits[4][4][2] = {
    {{0, 5}, {5, 6}, {11, 5}, {0, 0}},
    {{0, 5}, {5, 5}, {10, 5}, {15, 1}},
    {{0, 4}, {4, 4}, {8, 4}, {12, 4}},
    {{0, 8}, {8, 8}, {16, 8}, {24, 8}},
};

static void read_entry(const u8 *pal, u32 fmt, u32 c, u8 out[4]) {
  u32 v = fmt == 3u ? get_u32(pal + c * 4u) : get_u16(pal + c * 2u);
  for (u32 k = 0; k < 4u; k++) {
    u32 mask = (1u << entry_bits[fmt][k][1]) - 1u;
    out[k] = mask ? (u8)(((v >> entry_bits[fmt][k][0]) & mask) * 255u / mask) : 255u;
  }
}

/* To the nearest step, so an entry read and written back is the entry it was. */
static void write_entry(u8 *pal, u32 fmt, u32 c, const u8 in[4]) {
  u32 v = 0;
  for (u32 k = 0; k < 4u; k++) {
    u32 mask = (1u << entry_bits[fmt][k][1]) - 1u;
    v |= ((in[k] * mask + 127u) / 255u) << entry_bits[fmt][k][0];
  }
  if (fmt == 3u)
    put_u32(pal + c * 4u, v);
  else
    put_u16(pal + c * 2u, (u16)v);
}

/*
 * An HD texture pack for PPSSPP names what it replaces by a hash of the
 * texture's pixels, most of them whatever the palette, so its daytime art
 * would cover a texture whose palette alone is graded. So a graded texture's
 * first pixel moves to the palette's nearest other colour: the hash is no
 * longer the pack's, and the night's own art shows. It's always the same
 * pixel and colour, so a pack can name the night's textures too. `pix` is the
 * texture's pixel header: its format at 8 (4: 4 bits a pixel, 5: 8), the pixels at 16.
 */
static void unlike_day(u8 *pix, const u8 *pal, u32 fmt, u32 entries) {
  u32 mask = get_u32(pix + 8u) == 4u ? 0xfu : get_u32(pix + 8u) == 5u ? 0xffu : 0u;
  u32 now = pix[16] & mask;
  if (!mask || now >= entries) return;
  u8 a[4], b[4];
  read_entry(pal, fmt, now, a);
  u32 best = now, least = 0xffffffffu;
  for (u32 c = 0; c < entries && c <= mask; c++) {
    if (c == now) continue;
    read_entry(pal, fmt, c, b);
    u32 far = 0;
    for (u32 k = 0; k < 4u; k++) {
      s32 d = (s32)a[k] - (s32)b[k];
      far += (u32)(d * d);
    }
    if (far >= least) continue;
    least = far;
    best = c;
  }
  pix[16] = (u8)((pix[16] & ~mask) | best);
}


/* The cloth hung in the shops. */
#define CURTAIN_TEXTURE 5u
static void apply_night_palettes(u8 *tmh, u32 tmh_len, u32 stage) {
  u32 count = get_u32(tmh + 8u);
  u32 pos = 16u;
  for (u32 i = 0; i < count; i++) {
    if (pos + 32u > tmh_len) break;
    u32 total = get_u32(tmh + pos);
    u32 has_pal = get_u32(tmh + pos + 12u);
    if (total < 32u || pos + total > tmh_len) break;
    u32 role = texture_role(stage, i);
    u32 pix_off = pos + 16u;
    u32 pal_off = pix_off + get_u32(tmh + pix_off);
    pos += total;
    if (!has_pal || role == ROLE_KEEP) continue;
    if (pal_off < pix_off || pal_off + 16u > pos) continue;
    u32 fmt = get_u32(tmh + pal_off + 8u);
    /*
     * In a 16-bit palette the sky's few dark steps, the shadows' faint alpha and the cleared
     * alpha of what goes black don't survive 5 bits or a 1-bit alpha (or none), so those are left.
     * None of the stages keeps one of them in 16 bits: their only 16-bit palettes are the
     * Kitchen's tex[22], the Farm's tex[39] and the Hall's tex[6], tex[7] and tex[23].
     */
    if (fmt > 3u) continue;
    if (fmt != 3u && (role == ROLE_SKY || role == ROLE_SHADOW || role == ROLE_BLACK)) continue;
    u32 entries = get_u32(tmh + pal_off + 12u);
    u8 *pal = tmh + pal_off + 16u;
    if (entries > (pos - pal_off - 16u) / (fmt == 3u ? 4u : 2u)) continue;

    /* The sky keeps its shapes but not its brightness: its own range, onto a few dark steps. */
    float min_l = 255.0f, span = 1.0f;
    u8 e[4];
    if (role == ROLE_SKY) {
      float max_l = 0.0f;
      for (u32 c = 0; c < entries; c++) {
        read_entry(pal, fmt, c, e);
        float l = luma(e);
        if (l < min_l) min_l = l;
        if (l > max_l) max_l = l;
      }
      if (max_l - min_l > 1.0f) span = max_l - min_l;
    }
    for (u32 c = 0; c < entries; c++) {
      u8 *p = e;
      read_entry(pal, fmt, c, p);
      float l = luma(p);
      if (role == ROLE_SKY) {
        float t = (l - min_l) / span;
        p[0] = clamp_u8(2.0f + t * 7.0f);
        p[1] = clamp_u8(3.0f + t * 10.0f);
        p[2] = clamp_u8(9.0f + t * 16.0f);
      } else if (role == ROLE_FAR) {
        /* Mountains go dark at night: a shape a little off the sky, the snow a dim grey-blue. */
        float t = l * (1.0f / 255.0f);
        if (stage == AREA_POKKE || stage == AREA_FARM) {
          /* The village's and the Farm's stand out of the fog (`VILLAGE_PEAKS`): moonlit snow over slopes the sky's colour. */
          float k = l * (0.05f + 0.33f * t);
          p[0] = clamp_u8(k * 0.66f + 5.0f);
          p[1] = clamp_u8(k * 0.82f + 10.0f);
          p[2] = clamp_u8(k + 20.0f);
        } else {
          float k = l * (0.04f + 0.11f * t);
          p[0] = clamp_u8(k * 0.72f + 1.0f);
          p[1] = clamp_u8(k * 0.86f + 2.0f);
          p[2] = clamp_u8(k + 6.0f);
        }
      } else if (role == ROLE_CLOUD) {
        /* Close to the sky's own colour behind them, as the sheets have hard edges. */
        if (stage == AREA_FARM) {
          p[0] = clamp_u8(l * 0.030f + 3.0f);
          p[1] = clamp_u8(l * 0.056f + 7.0f);
          p[2] = clamp_u8(l * 0.090f + 18.0f);
          p[3] = (u8)((p[3] * FARM_CLOUDS) >> 8);
        } else {
          p[0] = clamp_u8(l * 0.034f + 5.0f);
          p[1] = clamp_u8(l * 0.054f + 10.0f);
          p[2] = clamp_u8(l * 0.085f + 20.0f);
        }
      } else if (role == ROLE_FLARE) {
        p[0] = clamp_u8(p[0] * 0.08f);
        p[1] = clamp_u8(p[1] * 0.12f);
        p[2] = clamp_u8(p[2] * 0.20f);
      } else if (role == ROLE_BLACK) {
        /* Alpha too: the Farm's rainbow is alpha blended, so black alone would show. */
        p[0] = 0u;
        p[1] = 0u;
        p[2] = 0u;
        p[3] = 0u;
      } else if (role == ROLE_LIT) {
        float k = 0.52f + 0.40f * l * (1.0f / 255.0f);
        for (u32 n = 0; n < 3u; n++) p[n] = clamp_u8((l + ((float)p[n] - l) * 0.85f) * k);
        if (i == CURTAIN_TEXTURE) p[1] = (u8)((p[1] * 216u) >> 8); /* its grey-green is olive by fire */
      } else if (role == ROLE_SHADOW) {
        /*
         * The shadows the sun casts off the buildings, baked as a dark texture whose
         * alpha is its strength (up to a half by day). Moonlight throws a far fainter
         * one, and from the other side of the sky, so they fade almost out.
         */
        p[0] = 2u;
        p[1] = 3u;
        p[2] = 6u;
        p[3] = (u8)((p[3] * SHADOW_KEEP) >> 8);
      } else if (role != ROLE_EMBERS || !is_ember(p[0], p[1], p[2])) {
        if (stage == AREA_POKKE || stage == AREA_FARM) village_grade(p, stage == AREA_FARM ? FARM_GAIN : 1.0f);
        else night_grade(p, 1.0f);
      }
      write_entry(pal, fmt, c, p);
    }
    unlike_day(tmh + pix_off, pal, fmt, entries);
  }
}

static u32 align_up(u32 v, u32 a) { return a > 1u ? (v + a - 1u) & ~(a - 1u) : v; }

static float warmth_from(const struct warm_light *lights, u32 count, float x, float y, float z,
                         float y_scale) {
  float w = 0.0f;
  for (u32 i = 0; i < count; i++) {
    const struct warm_light *L = &lights[i];
    if (y >= L->max_y) continue;
    float dx = x - L->x;
    float dy = (y - L->y) * y_scale;
    float dz = z - L->z;
    float d2 = dx * dx + dy * dy + dz * dz;
    float r2 = L->radius * L->radius;
    if (d2 >= r2) continue;
    /*
     * Near the inverse square of a real flame, windowed to nothing at the
     * radius: a hot core that falls away fast into a long, faint edge, so
     * each fire lights its own small pool and the dark between them stays.
     */
    float q = d2 / r2;
    float window = (1.0f - q) * (1.0f - q);
    float contrib = 1.25f * L->intensity * window / (1.0f + 3.0f * q);
    float headroom = L->max_y - y;
    if (headroom < 60.0f) contrib *= headroom * (1.0f / 60.0f);
    w += contrib;
  }
  return w > 1.0f ? 1.0f : w;
}

/*
 * The stage's vertex colours are its baked daylight. By night the baked
 * shade deepens: a vertex that was dim by day (under eaves, among the pines,
 * at the foot of a wall) is dimmed much further than one in the open, which
 * keeps close to what the palette's curve gives it.
 */
static void baked_shade(float r, float g, float b, float unit, float *kr, float *kg, float *kb) {
  float m = r > g ? r : g;
  if (b > m) m = b;
  float k = 0.34f + 0.66f * m * unit;
  *kr = k * 0.92f;
  *kg = k * 0.96f;
  *kb = k;
}

/*
 * The Kitchen's room by night, before its flat dimming. By day the snow light
 * falling in at its openings is baked into the vertex colours near them:
 * bright and blue. By night that light is gone, so a vertex bluer than red
 * loses its blue and is pulled down towards the level of the room's shade.
 * Most of that light is a single 4-bit step bluer than red (three vertices in
 * four of it), so one step already takes most of the change. The fire's side,
 * warm by day, is left as it was.
 */
static void room_shade(float *r, float *g, float *b, float unit) {
  float rr = *r * unit, gg = *g * unit, bb = *b * unit;
  float cool = (bb - rr) * (1.0f / 0.08f);
  if (cool <= 0.0f) return;
  if (cool > 1.0f) cool = 1.0f;
  float l = 0.299f * rr + 0.587f * gg + 0.114f * bb;
  float k = l > 0.35f ? (0.35f + (l - 0.35f) * 0.25f) / l : 1.0f;
  k = 1.0f + (k - 1.0f) * cool;
  bb += (rr - bb) * cool;
  *r = rr * k / unit;
  *g = gg * k / unit;
  *b = bb * k / unit;
}

/*
 * Firelight on a vertex whose warmth (0..1, from `warmth_from`) is `w`: what
 * it adds to the shaded colour, as 0..1 of full, and how much of the cool
 * shade it keeps. The light reddens as it weakens, from pale gold at a fire's
 * heart to deep ember red at its edge. The moon's blue goes where it falls, and
 * some of the green with it: blue alone would leave lit snow yellow-green.
 * The House's (`indoors`) is a deeper amber, with less blue at its heart. `mottle` scales the
 * shade only.
 */
static void fire_light(u32 indoors, float w, float mottle, float *kr, float *kg, float *kb, float add[3]) {
  float edge = w * 2.0f;
  if (edge > 1.0f) edge = 1.0f;
  *kr *= mottle;
  *kg *= mottle * (1.0f - 0.42f * edge);
  *kb *= mottle * (1.0f - (indoors ? 0.80f : 0.74f) * edge);
  float r = w * 1.7f;
  add[0] = r > 1.0f ? 1.0f : r;
  add[1] = indoors ? 0.56f * w * (0.38f + 0.62f * w) : 0.54f * w * (0.30f + 0.70f * w);
  add[2] = (indoors ? 0.26f : 0.40f) * w * w * w;
}

/*
 * The same for a `ROLE_LIT` texture of the village, whose dark is all here: out
 * of the fires' reach a step or three of the 15 a 4-bit channel has, the same
 * in each, as one more of blue turns brown wood purple; near one, its own colours by firelight, less
 * in the corners the day's bake left dark.
 */
static void night_shade(float w, float rc, float unit, float out[3]) {
  float m = rc * unit;
  float dark = (float)(u32)(15.0f * m * (0.34f + 0.66f * m) * 0.25f + 0.9f) * (1.0f / 15.0f);
  float in = 0.45f + 0.55f * m;
  w = w > 0.05f ? (w - 0.05f) * (1.0f / 0.95f) : 0.0f; /* less is under a step: red alone would round up */
  float r = w * 1.5f;
  out[0] = dark + (r > 1.0f ? 1.0f : r) * in;
  out[1] = dark + 0.84f * w * (0.66f + 0.34f * w) * in;
  out[2] = dark + 0.46f * w * w * in;
}

/* How a mesh's vertex colours go by night. */
enum {
  MESH_SKIP,
  MESH_SHADE,   /* outdoors: the baked shade deepens */
  MESH_VILLAGE, /* and the village's firelight pools */
  MESH_HOUSE,   /* the House's room: dim, lit from the hearth and the candles */
  MESH_ROOM,    /* the Kitchen's room: a little dimmer and warmer */
  MESH_CLOUD,   /* the Farm's clouds: one even shade, as by day those to the south are dark */
  MESH_GLARE,   /* daylight drawn as a glow: down to a trace of moonlight */
};

/* The village's far mountains, and the bit of a mesh's flags that fogs it. */
#define VILLAGE_PEAKS 8u
#define FARM_PEAKS 1u
/* The Farm's haze: an additive sheet over the sky, which by night only tints it. */
#define FARM_HAZE 32u
#define MESH_FOGGED 2u

static u32 mesh_mode(u32 stage, u32 dynamic, u32 m, u32 blend) {
  if (dynamic) {
    if (stage == AREA_FARM && (m == 30u || m == 31u)) return MESH_CLOUD;
    /* The Gathering Hall's first is the daylight glaring in at its doorway. */
    if (stage == AREA_HALL) return m == 0u ? MESH_GLARE : MESH_SKIP;
    /* Moving props: outdoors only, and never the additive glows. */
    if (stage != AREA_POKKE && stage != AREA_FARM) return MESH_SKIP;
    return blend == GE_BLEND_ADD ? MESH_SKIP : MESH_SHADE;
  }
  if (stage == AREA_POKKE) return m == 0u ? MESH_SKIP : MESH_VILLAGE; /* 0 is the sky dome */
  if (stage == AREA_FARM) return m == 0u ? MESH_SKIP : MESH_SHADE;
  if (stage == AREA_HOUSE) return m < 15u ? MESH_SKIP : m < 18u ? MESH_SHADE : MESH_HOUSE;
  if (stage == AREA_HALL) return m == 0u ? MESH_SHADE : MESH_SKIP; /* 0 is the view outside */
  return m < 2u ? MESH_SHADE : MESH_ROOM; /* the Kitchen: 0 and 1 are the view outside */
}

/* Draws a mesh no more: its display lists' PRIMs become NOPs. */
static void drop_mesh(u8 *pmo, u32 pmo_len, u32 m) {
  u32 mo = get_u32(pmo + 0x20) + m * 0x18u;
  if (mo + 0x18u > pmo_len) return;
  u32 count = get_u16(pmo + mo + 20u), first = get_u16(pmo + mo + 22u);
  for (u32 g = first; g < first + count; g++) {
    u32 go = get_u32(pmo + 0x24) + g * 16u;
    if (go + 16u > pmo_len) return;
    for (u32 p = get_u32(pmo + 0x34) + get_u32(pmo + go + 4u); p + 4u <= pmo_len; p += 4u) {
      u32 op = pmo[p + 3u];
      if (op == GE_PRIM) put_u32(pmo + p, 0u);
      if (op == GE_RET) break;
    }
  }
}

/* The least light in the House: two of the 15 steps of a 4-bit channel, the same in each, as one
   more in any would tint the dark. */
#define HOUSE_FLOOR (2.0f / 15.0f)

/* Above this is no ground a fire lights, only roofs: the House stands higher than the square. */
#define SNOW_LINE(x, z) ((z) > 10700.0f && (x) < 10700.0f ? 20.0f : -480.0f)

static void grade_pmo_vertices(u8 *pmo, u32 pmo_len, u32 stage, u32 dynamic) {
  static const u8 comp_size[4] = {0, 1, 2, 4};
  static const u8 col_size[8] = {0, 0, 0, 0, 2, 2, 2, 4};
  u32 *seen_bits = (u32 *)((u32)shared.seen_bits | UNCACHED);
  fly_built = 0u;
  for (u32 i = 0; i < SEEN_WORDS; i++) seen_bits[i] = 0u;

  float sx = get_f32(pmo + 0x10), sy = get_f32(pmo + 0x14), sz = get_f32(pmo + 0x18);
  u32 mesh_count = get_u16(pmo + 0x1c);
  u32 mesh_tbl = get_u32(pmo + 0x20);
  u32 vg_tbl = get_u32(pmo + 0x24);
  u32 dl_base = get_u32(pmo + 0x34);

  for (u32 m = 0; m < mesh_count; m++) {
    u32 mo = mesh_tbl + m * 0x18u;
    if (mo + 0x18u > pmo_len) break;
    u32 blend = get_u32(pmo + mo + 12u);
    u32 mode = mesh_mode(stage, dynamic, m, blend);
    if (!dynamic && ((stage == AREA_POKKE && m == VILLAGE_PEAKS) || (stage == AREA_FARM && m == FARM_PEAKS))) put_u32(pmo + mo + 8u, get_u32(pmo + mo + 8u) & ~MESH_FOGGED);
    if (mode == MESH_SKIP) continue;

    u32 vg_cnt = get_u16(pmo + mo + 20u);
    u32 vg_first = get_u16(pmo + mo + 22u);
    for (u32 g = 0; g < vg_cnt; g++) {
      u32 go = vg_tbl + (vg_first + g) * 16u;
      if (go + 16u > pmo_len) break;
      u32 dl_off = dl_base + get_u32(pmo + go + 4u);
      /* The group's material, through the mesh's own list of them, names its texture. */
      u32 lit = 0u;
      if (stage == AREA_POKKE) {
        u32 at = get_u32(pmo + 0x28) + get_u16(pmo + mo + 18u) + pmo[go];
        u32 mat = at < pmo_len ? get_u32(pmo + 0x2c) + pmo[at] * 16u : pmo_len;
        lit = mat + 16u <= pmo_len && is_lit_texture(get_u32(pmo + mat + 8u));
      }
      u32 origin = dl_off, base = 0u, vaddr = 0xffffffffu, iaddr = 0xffffffffu, vtype = 0xffffffffu;

      for (u32 p = dl_off; p + 4u <= pmo_len; p += 4u) {
        u32 word = get_u32(pmo + p);
        u32 op = word >> 24;
        u32 arg = word & 0xffffffu;
        if (op == GE_ORIGIN) {
          origin = p;
        } else if (op == GE_BASE) {
          base = (arg & 0xff0000u) << 8;
        } else if (op == GE_VADDR) {
          vaddr = origin + (base | arg);
        } else if (op == GE_IADDR) {
          iaddr = origin + (base | arg);
        } else if (op == GE_VTYPE) {
          vtype = arg;
        } else if (op == GE_PRIM && vtype != 0xffffffffu && vaddr != 0xffffffffu) {
          u32 n = arg & 0xffffu;
          u32 uv_s = comp_size[vtype & 3u];
          u32 c_fmt = (vtype >> 2) & 7u;
          u32 n_s = comp_size[(vtype >> 5) & 3u];
          u32 p_s = comp_size[(vtype >> 7) & 3u];
          u32 w_s = comp_size[(vtype >> 9) & 3u];
          u32 i_s = comp_size[(vtype >> 11) & 3u];
          u32 w_c = w_s ? ((vtype >> 14) & 7u) + 1u : 0u;
          u32 c_s = col_size[c_fmt];
          u32 off = w_s * w_c;
          off = align_up(off, uv_s) + uv_s * 2u;
          u32 c_off = align_up(off, c_s);
          off = c_off + c_s;
          off = align_up(off, n_s) + n_s * 3u;
          u32 p_off = align_up(off, p_s);
          off = p_off + p_s * 3u;
          u32 max_a = w_s;
          if (uv_s > max_a) max_a = uv_s;
          if (c_s > max_a) max_a = c_s;
          if (n_s > max_a) max_a = n_s;
          if (p_s > max_a) max_a = p_s;
          u32 stride = align_up(off, max_a);

          if ((c_fmt == 6u || c_fmt == 7u) && stride > 0u) {
            u32 max_v = n;
            if (i_s > 0u && iaddr != 0xffffffffu) {
              max_v = 0u;
              for (u32 k = 0; k < n; k++) {
                u32 io = iaddr + k * i_s;
                if (io + i_s > pmo_len) break;
                u32 idx = (i_s == 1u) ? (u32)pmo[io] : (u32)get_u16(pmo + io);
                if (idx + 1u > max_v) max_v = idx + 1u;
              }
            }
            for (u32 v = 0; v < max_v; v++) {
              u32 vert_at = vaddr + v * stride;
              u32 col_at = vert_at + c_off;
              u32 bit = col_at >> 1;
              if (bit < SEEN_WORDS * 32u) {
                if (seen_bits[bit >> 5] & (1u << (bit & 31u))) continue;
                seen_bits[bit >> 5] |= 1u << (bit & 31u);
              }
              float warmth = 0.0f, mottle = 1.0f;
              u32 house_interior = mode == MESH_HOUSE;
              u32 baked = mode == MESH_SHADE || mode == MESH_VILLAGE;
              if ((mode == MESH_VILLAGE || house_interior) && p_s == 2u && vert_at + p_off + 6u <= pmo_len) {
                float x = (float)get_s16(pmo + vert_at + p_off) * (1.0f / 32768.0f) * sx;
                float y = (float)get_s16(pmo + vert_at + p_off + 2u) * (1.0f / 32768.0f) * sy;
                float z = (float)get_s16(pmo + vert_at + p_off + 4u) * (1.0f / 32768.0f) * sz;
                warmth = house_interior ? warmth_from(house_lights, HOUSE_LIGHT_COUNT, x, y, z, 1.0f)
                                        : warmth_from(warm_lights, WARM_LIGHT_COUNT, x, y, z, lit ? 1.0f : 2.0f);
                /* The snow on the eaves stays moonlit: it lies over the light, not under it. */
                if (!lit && !house_interior && y > SNOW_LINE(x, z)) warmth = 0.0f;
                /*
                 * Moonlight through broken cloud: the village's shade is a
                 * little uneven, a vertex's own few percent darker or
                 * lighter, so the snow between the fires isn't one flat blue.
                 */
                if (!house_interior) {
                  u32 key = (u32)(s32)get_s16(pmo + vert_at + p_off) * 73856093u ^
                            (u32)(s32)get_s16(pmo + vert_at + p_off + 4u) * 83492791u;
                  mottle = 0.90f + 0.18f * hash01(key);
                }
              }
              float kr = 0.34f, kg = 0.35f, kb = 0.44f;
              if (mode == MESH_GLARE) {
                kr = 0.03f;
                kg = 0.04f;
                kb = 0.07f;
              } else if (house_interior) {
                /* Out of the fires' reach, their light thrown back by the walls: a warm share of the
                   day's shade, and `HOUSE_FLOOR` where that is dark by day too. */
                kr = 0.74f;
                kg = 0.56f;
                kb = 0.42f;
              } else if (mode == MESH_ROOM) {
                kr = 0.66f;
                kg = 0.58f;
                kb = 0.54f;
              }
              /* 4444 (format 6) or 8888: the same shading, a channel's full step apart. */
              u32 nib = c_fmt == 6u;
              if (col_at + (nib ? 2u : 4u) > pmo_len) break;
              u16 val = get_u16(pmo + col_at);
              float full = nib ? 15.0f : 255.0f;
              float rc = (float)(nib ? val & 0xfu : pmo[col_at]);
              float gc = (float)(nib ? (val >> 4) & 0xfu : pmo[col_at + 1u]);
              float bc = (float)(nib ? (val >> 8) & 0xfu : pmo[col_at + 2u]);
              if (mode == MESH_CLOUD) {
                kr = kg = kb = 1.0f;
                rc = gc = bc = full;
              }
              if (baked) baked_shade(rc, gc, bc, 1.0f / full, &kr, &kg, &kb);
              if (baked && (stage == AREA_POKKE || stage == AREA_FARM)) kr = kg = kb; /* `village_grade` has the tint */
              if (mode == MESH_ROOM) room_shade(&rc, &gc, &bc, 1.0f / full);
              float add[3];
              fire_light(house_interior, warmth, mottle, &kr, &kg, &kb, add);
              if (house_interior) {
                for (u32 i = 0; i < 3u; i++) add[i] += HOUSE_FLOOR * (1.0f - warmth);
              }
              if (lit) {
                float out[3];
                night_shade(warmth, rc, 1.0f / full, out);
                rc = out[0] * full;
                gc = out[1] * full;
                bc = out[2] * full;
              } else {
                rc = rc * kr + add[0] * full;
                gc = gc * kg + add[1] * full;
                bc = bc * kb + add[2] * full;
              }
              if (nib) {
                put_u16(pmo + col_at, (u16)(clamp_nibble(rc) | (clamp_nibble(gc) << 4) |
                                            (clamp_nibble(bc) << 8) | (val & 0xf000u)));
              } else {
                pmo[col_at] = clamp_u8(rc);
                pmo[col_at + 1u] = clamp_u8(gc);
                pmo[col_at + 2u] = clamp_u8(bc);
              }
            }
          }
          if (i_s == 0u) vaddr += n * stride;
          else iaddr += n * i_s;
        } else if (op == GE_RET) {
          break;
        }
      }
    }
  }
}

/* A stage's pack, as far as it has to match before anything in it is changed. */
struct pack_shape {
  u16 stage;
  u8 static_meshes, dynamic_meshes, textures;
};
static const struct pack_shape pack_shapes[] = {
    {AREA_POKKE, 22u, 20u, 42u},
    {AREA_POKKE, 22u, 21u, 42u}, /* with the village's Item Box (src/patches/village-chest.ts) */
    {AREA_FARM, 9u, 73u, 44u},   /* every one of the Farm's 17 packs */
    {AREA_KITCHEN, 7u, 47u, 49u},
    {AREA_HALL, 4u, 9u, 29u},
};

/* Whether it did: a pack it doesn't know stays as by day. */
static u32 apply_night_pac(u8 *pac, u32 stage) {
  u32 count = get_u32(pac);
  if (count < 4u || count > 32u) return 0u;
  u32 o0 = get_u32(pac + 4u), l0 = get_u32(pac + 8u);
  u32 o1 = get_u32(pac + 12u), l1 = get_u32(pac + 16u);
  u32 o2 = get_u32(pac + 20u), l2 = get_u32(pac + 24u);
  u32 o3 = get_u32(pac + 28u), l3 = get_u32(pac + 32u);
  if (l0 < 0x40u || get_u32(pac + o0) != 0x006f6d70u) return 0u;
  if (l1 < 0x20u || get_u32(pac + o1) != 0x484d542eu) return 0u;
  if (l2 < 0x40u || get_u32(pac + o2) != 0x006f6d70u) return 0u;
  if (l3 < 0xaau || get_u16(pac + o3) != 2u) return 0u;
  /*
   * Which stage the pack is, by its counts. Only the village's and the House's
   * are the same pack, told apart by the save's stage, which names the stage
   * being entered by the time its pack loads.
   */
  const struct pack_shape *shape = 0;
  for (u32 i = 0; i < sizeof pack_shapes / sizeof pack_shapes[0]; i++) {
    const struct pack_shape *s = &pack_shapes[i];
    if (get_u16(pac + o0 + 0x1c) != s->static_meshes) continue;
    if (get_u32(pac + o1 + 8u) != s->textures) continue;
    if (get_u16(pac + o2 + 0x1c) != s->dynamic_meshes) continue;
    shape = s;
    break;
  }
  if (!shape) return 0u;
  if (shape->stage != AREA_POKKE) stage = shape->stage;
  else if (stage != AREA_POKKE && stage != AREA_HOUSE) return 0u;

  if (stage == AREA_HOUSE) apply_house_night_lighting(pac + o3);
  else if (stage == AREA_KITCHEN) apply_kitchen_night_lighting(pac + o3);
  else if (stage == AREA_HALL) apply_hall_night_lighting(pac + o3);
  else if (stage == AREA_FARM) apply_night_lighting(pac + o3, FARM_FOG_FAR, 0u);
  else apply_night_lighting(pac + o3, FOG_FAR, 1u);
  apply_night_palettes(pac + o1, l1, stage);
  grade_pmo_vertices(pac + o0, l0, stage, 0u);
  if (shape->stage == AREA_POKKE || stage == AREA_FARM) drop_mesh(pac + o0, l0, 0u); /* the sky dome: `glow_rings` instead */
  if (stage == AREA_FARM) drop_mesh(pac + o2, l2, FARM_HAZE);
  grade_pmo_vertices(pac + o2, l2, stage, 1u);
  return 1u;
}

/* --- 3D Starfield & Moon (drawn in Layer 2, before the stage) --- */

static u32 sky_seed;
static u32 sky_rand(void) {
  u32 x = sky_seed;
  x ^= x << 13;
  x ^= x >> 17;
  x ^= x << 5;
  sky_seed = x;
  return x;
}

static void build_sky_glow(void) {
  struct sky_vert *v = (struct sky_vert *)((u32)glow_verts | UNCACHED);
  u8 *ix = (u8 *)((u32)glow_index | UNCACHED);
  for (u32 j = 0; j < GLOW_RINGS; j++) {
    const struct glow_ring *R = &glow_rings[j];
    float out = fsqrt(1.0f - R->up * R->up);
    float c = 1.0f, s = 0.0f;
    for (u32 i = 0; i <= GLOW_SIDES; i++, v++) {
      /* Up to half as bright again on the moon's side of the sky. */
      float m = c * -0.447f + s * -0.894f;
      float k = m > 0.0f ? 1.0f + 0.5f * m * m : 1.0f;
      v->x = clamp_s16(c * out * 32000.0f);
      v->y = clamp_s16(R->up * 32000.0f);
      v->z = clamp_s16(s * out * 32000.0f);
      v->colour = 0xff000000u | ((u32)clamp_u8(R->b * k) << 16) | ((u32)clamp_u8(R->g * k) << 8) | clamp_u8(R->r * k);
      if (j + 1u < GLOW_RINGS) {
        *ix++ = (u8)(j * (GLOW_SIDES + 1u) + i);
        *ix++ = (u8)((j + 1u) * (GLOW_SIDES + 1u) + i);
      }
      float turned = c * 0.92388f - s * 0.38268f;
      s = s * 0.92388f + c * 0.38268f;
      c = turned;
    }
  }
}

static void build_sky_geometry(void) {
  static const u8 tint_r[4] = {240, 185, 255, 215};
  static const u8 tint_g[4] = {246, 215, 232, 222};
  static const u8 tint_b[4] = {255, 255, 190, 255};
  /* 10-sided unit circle (cos, sin) for the moon disc & halo. */
  static const float cx[MOON_SEGMENTS + 1] = {
      1.0000f,  0.8090f,  0.3090f,  -0.3090f, -0.8090f, -1.0000f,
      -0.8090f, -0.3090f, 0.3090f,  0.8090f,  1.0000f,
  };
  static const float sy[MOON_SEGMENTS + 1] = {
      0.0000f,  0.5878f,  0.9511f,  0.9511f,  0.5878f,  0.0000f,
      -0.5878f, -0.9511f, -0.9511f, -0.5878f, 0.0000f,
  };

  struct sky_vert *out = (struct sky_vert *)((u32)sky_verts | UNCACHED);
  sky_seed = 0x506f6b6bu; /* "Pokk" */

  for (u32 i = 0; i < STAR_COUNT; i++) {
    /* Deterministic uniform points on the upper celestial hemisphere (y in [0.06, 0.82]). */
    float dx = 0.0f, dy = 0.0f, dz = 0.0f, len = 0.0f;
    for (u32 tries = 0; tries < 16u; tries++) {
      dx = ((float)(s32)(sky_rand() & 0xffffu) - 32768.0f) * (1.0f / 32768.0f);
      dy = ((float)(sky_rand() & 0xffffu)) * (0.76f / 65536.0f) + 0.06f;
      dz = ((float)(s32)(sky_rand() & 0xffffu) - 32768.0f) * (1.0f / 32768.0f);
      len = fsqrt(dx * dx + dy * dy + dz * dz);
      if (len > 0.2f && len <= 1.0f) break;
    }
    dx /= len;
    dy /= len;
    dz /= len;

    /* Tangent basis (u, v) perpendicular to (dx, dy, dz). */
    float ux = -dz, uy = 0.0f, uz = dx;
    float ul = fsqrt(ux * ux + uz * uz);
    if (ul < 0.001f) {
      ux = 1.0f;
      uz = 0.0f;
    } else {
      ux /= ul;
      uz /= ul;
    }
    float vx = dy * uz - dz * uy;
    float vy = dz * ux - dx * uz;
    float vz = dx * uy - dy * ux;

    /* 3 magnitude tiers: 20 hero stars, 60 medium, the rest fine pinpricks. */
    float sz = (i < 20u) ? 0.0046f : (i < 80u) ? 0.0033f : 0.0024f;
    float bx = dx * 32000.0f, by = dy * 32000.0f, bz = dz * 32000.0f;
    float s = sz * 32000.0f;

    /* Equilateral triangle centred on (bx, by, bz). */
    const float ox[3] = {0.0f, -0.866f, 0.866f};
    const float oy[3] = {1.0f, -0.5f, -0.5f};
    for (u32 k = 0; k < 3u; k++) {
      struct sky_vert *v = &out[i * 3u + k];
      v->x = clamp_s16(bx + (ux * ox[k] + vx * oy[k]) * s);
      v->y = clamp_s16(by + (uy * ox[k] + vy * oy[k]) * s);
      v->z = clamp_s16(bz + (uz * ox[k] + vz * oy[k]) * s);
      v->pad = 0u;
    }

    u32 ti = sky_rand() & 3u;
    u32 mag = (i < 20u) ? 255u : (i < 80u) ? 190u : 115u;
    star_r[i] = (u8)((tint_r[ti] * mag) >> 8);
    star_g[i] = (u8)((tint_g[ti] * mag) >> 8);
    star_b[i] = (u8)((tint_b[ti] * mag) >> 8);
    star_phase[i] = (u8)(sky_rand() & 63u);
    star_speed[i] = (u8)(1u + (sky_rand() & 1u));
  }

  /* Moon high above the Snowy Mountains valley: dir = normalize(-0.42, 0.34, -0.84). */
  float mx = -0.42f, my = 0.34f, mz = -0.84f;
  float ml = fsqrt(mx * mx + my * my + mz * mz);
  mx /= ml;
  my /= ml;
  mz /= ml;
  float ux = -mz, uz = mx;
  float ul = fsqrt(ux * ux + uz * uz);
  ux /= ul;
  uz /= ul;
  float vx = my * uz, vy = mz * ux - mx * uz, vz = -my * ux;
  float bx = mx * 32000.0f, by = my * 32000.0f, bz = mz * 32000.0f;

  /* Outer soft moonlight halo (fade from pale blue-white at center to 0 at rim). */
  u32 base = STAR_COUNT * 3u;
  float halo_r = 0.060f * 32000.0f;
  for (u32 k = 0; k < MOON_SEGMENTS; k++) {
    struct sky_vert *v = &out[base + k * 3u];
    v[0].colour = 0xff543628u; /* ABGR: subtle cool blue-white center glow */
    v[0].x = clamp_s16(bx);
    v[0].y = clamp_s16(by);
    v[0].z = clamp_s16(bz);
    v[0].pad = 0u;
    for (u32 j = 0; j < 2u; j++) {
      u32 idx = k + j;
      v[1 + j].colour = 0xff000000u; /* fades to 0 under additive blend */
      v[1 + j].x = clamp_s16(bx + (ux * cx[idx] + vx * sy[idx]) * halo_r);
      v[1 + j].y = clamp_s16(by + (vy * sy[idx]) * halo_r);
      v[1 + j].z = clamp_s16(bz + (uz * cx[idx] + vz * sy[idx]) * halo_r);
      v[1 + j].pad = 0u;
    }
  }
  /* Crisp silver moon disc. */
  base += MOON_SEGMENTS * 3u;
  float disc_r = 0.021f * 32000.0f;
  for (u32 k = 0; k < MOON_SEGMENTS; k++) {
    struct sky_vert *v = &out[base + k * 3u];
    v[0].colour = 0xfff8f0e4u; /* ABGR: bright pale silver-ivory */
    v[0].x = clamp_s16(bx);
    v[0].y = clamp_s16(by);
    v[0].z = clamp_s16(bz);
    v[0].pad = 0u;
    for (u32 j = 0; j < 2u; j++) {
      u32 idx = k + j;
      v[1 + j].colour = 0xffe4d4c4u;
      v[1 + j].x = clamp_s16(bx + (ux * cx[idx] + vx * sy[idx]) * disc_r);
      v[1 + j].y = clamp_s16(by + (vy * sy[idx]) * disc_r);
      v[1 + j].z = clamp_s16(bz + (uz * cx[idx] + vz * sy[idx]) * disc_r);
      v[1 + j].pad = 0u;
    }
  }
  build_sky_glow();
  sky_built = 1u;
}

static void update_star_twinkle(void) {
  struct sky_vert *out = (struct sky_vert *)((u32)sky_verts | UNCACHED);
  for (u32 i = 0; i < STAR_COUNT; i++) {
    u32 t = ((frame_tick >> 1) * star_speed[i] + star_phase[i]) & 63u;
    u32 tri = (t < 32u) ? t : (63u - t); /* 0..31 */
    u32 scale = 148u + tri * 3u;         /* ~58%..95% smooth twinkle */
    u32 r = (star_r[i] * scale) >> 8;
    u32 g = (star_g[i] * scale) >> 8;
    u32 b = (star_b[i] * scale) >> 8;
    u32 col = 0xff000000u | (b << 16) | (g << 8) | r;
    out[i * 3u].colour = col;
    out[i * 3u + 1u].colour = col;
    out[i * 3u + 2u].colour = col;
  }
}

static void emit_stars(u32 mirrored) {
  const u8 *cam = *rf_night_camera;
  if (!cam || !rf_town_ready()) return;
  if (!sky_built) build_sky_geometry();
  update_star_twinkle();

  const float *V = (const float *)(cam + CAMERA_VIEW);
  u32 *out = *rf_night_list;
  *out++ = cmd(GE_OFFSET, 0u);
  *out++ = cmd(GE_VTYPE, 0x00011cu); /* ABGR8888 colour + s16 xyz */
  *out++ = cmd(GE_LIGHTING, 0u);
  *out++ = cmd(GE_TEXTURE, 0u);
  *out++ = cmd(GE_ALPHA_TEST, 0u);
  *out++ = cmd(GE_CULL, 0u);
  *out++ = cmd(GE_FOG, 0u);
  *out++ = cmd(GE_SHADE, 1u);
  *out++ = cmd(GE_BLEND, 1u);
  *out++ = cmd(GE_BLEND_MODE, 0x0000aau); /* src*1 + dst*1 (additive) */
  *out++ = cmd(GE_BLEND_SRC, 0xffffffu);
  *out++ = cmd(GE_BLEND_DST, 0xffffffu);
  *out++ = cmd(GE_DEPTH_TEST, 0u); /* drawn first, so the whole stage goes over it */
  *out++ = cmd(GE_DEPTH_KEEP, 1u); /* depth write OFF so mountains, pines & roofs occlude stars */

  /* Rotation-only camera matrix scaled to SKY_RADIUS (zero translation = infinite distance). */
  *out++ = cmd(GE_WORLD_NUM, 0u);
  for (u32 row = 0; row < 3u; row++) {
    for (u32 col = 0; col < 3u; col++) {
      *out++ = fcmd(GE_WORLD_DATA, V[row * 4u + col] * (mirrored && row == 2u ? -SKY_RADIUS : SKY_RADIUS));
    }
  }
  *out++ = fcmd(GE_WORLD_DATA, 0.0f);
  *out++ = fcmd(GE_WORLD_DATA, 0.0f);
  *out++ = fcmd(GE_WORLD_DATA, 0.0f);

  u32 gat = (u32)glow_verts, git = (u32)glow_index;
  *out++ = cmd(GE_VTYPE, 0x00091cu); /* the same, with u8 indices */
  *out++ = cmd(GE_BASE, (gat >> 8) & 0x0f0000u);
  *out++ = cmd(GE_VADDR, gat & 0xffffffu);
  *out++ = cmd(GE_BASE, (git >> 8) & 0x0f0000u);
  *out++ = cmd(GE_IADDR, git & 0xffffffu);
  for (u32 j = 0; j + 1u < GLOW_RINGS; j++) *out++ = cmd(GE_PRIM, (4u << 16) | GLOW_STRIP);
  *out++ = cmd(GE_VTYPE, 0x00011cu);
  u32 at = (u32)sky_verts;
  *out++ = cmd(GE_BASE, (at >> 8) & 0x0f0000u);
  *out++ = cmd(GE_VADDR, at & 0xffffffu);
  *out++ = cmd(GE_PRIM, (3u << 16) | SKY_VERTS); /* GU_TRIANGLES */

  /* Restore GE state as the game expects. */
  *out++ = cmd(GE_DEPTH_TEST, 1u);
  *out++ = cmd(GE_LIGHTING, 1u);
  *out++ = cmd(GE_TEXTURE, 1u);
  *out++ = cmd(GE_ALPHA_TEST, 1u);
  *out++ = cmd(GE_FOG, 1u);
  *out++ = cmd(GE_BLEND, 0u);
  *out++ = cmd(GE_BLEND_MODE, 0x000032u);
  *out++ = cmd(GE_BLEND_SRC, 0xffffffu);
  *out++ = cmd(GE_BLEND_DST, 0xffffffu);
  *out++ = cmd(GE_DEPTH_KEEP, 0u);
  *rf_night_list = out;
}

static void build_mist(void) {
  struct sky_vert *mv = (struct sky_vert *)((u32)mist_verts | UNCACHED);
  sky_seed = 0x4d697374u; /* "Mist" */
  for (u32 j = 0; j < MIST_N; j++) {
    for (u32 i = 0; i < MIST_N; i++) {
      u32 n = j * MIST_N + i;
      float x = MIST_X + (float)i * MIST_CELL, z = MIST_Z + (float)j * MIST_CELL;
      mv[n].x = clamp_s16(x);
      mv[n].y = clamp_s16(MIST_Y);
      mist_on[n] = 1u;
      mv[n].z = clamp_s16(z);
      mv[n].pad = 0u;
      /* How far in from the rim, in grid points: 0 on it, so the sheet has no edge. */
      u32 in = i < j ? i : j;
      if (MIST_N - 1u - i < in) in = MIST_N - 1u - i;
      if (MIST_N - 1u - j < in) in = MIST_N - 1u - j;
      u32 keep = in >= 3u ? 256u : in * 85u;
      mist_low[n] = (u8)(((sky_rand() & 0x3fu) * keep) >> 8);
      mist_high[n] = (u8)(((96u + (sky_rand() & 0x9fu)) * keep) >> 8);
      mist_phase[n] = (u8)sky_rand();
      float warm = 0.0f;
      for (u32 k = 0; k < POOL_COUNT; k++) {
        float dx = x - pools[k].x, dz = z - pools[k].z;
        float d = fsqrt(dx * dx + dz * dz);
        if (d < 900.0f) warm += 1.0f - d * (1.0f / 900.0f);
      }
      mist_warm[n] = clamp_u8(warm * 255.0f);
    }
  }
  u8 *ix = mist_index;
  for (u32 j = 0; j + 1u < MIST_N; j++) {
    for (u32 i = 0; i + 1u < MIST_N; i++) {
      u32 a = j * MIST_N + i;
      *ix++ = (u8)a;
      *ix++ = (u8)(a + 1u);
      *ix++ = (u8)(a + MIST_N);
      *ix++ = (u8)(a + 1u);
      *ix++ = (u8)(a + MIST_N + 1u);
      *ix++ = (u8)(a + MIST_N);
    }
  }
  mist_built = 1u;
}

/* The view matrix moved by (x, y, z), for s16 vertices (scaled by 32768, as in area-exits.c). */
static u32 *emit_world(u32 *out, const float *V, float x, float y, float z) {
  *out++ = cmd(GE_WORLD_NUM, 0u);
  for (u32 row = 0; row < 3u; row++) {
    for (u32 col = 0; col < 3u; col++) *out++ = fcmd(GE_WORLD_DATA, V[row * 4u + col] * 32768.0f);
  }
  for (u32 col = 0; col < 3u; col++) {
    *out++ = fcmd(GE_WORLD_DATA, x * V[col] + y * V[4u + col] + z * V[8u + col] + V[12u + col]);
  }
  return out;
}

/* In the glows' GE state (additive, unlit, untextured, unfogged, depth tested but not written). */
static u32 *emit_mist(u32 *out, const float *V) {
  if (!mist_built) build_mist();
  struct sky_vert *mv = (struct sky_vert *)((u32)mist_verts | UNCACHED);
  for (u32 n = 0; n < MIST_VERTS; n++) {
    if (!mist_on[n]) {
      mv[n].colour = 0xff000000u; /* past the ground's edge, nothing */
      continue;
    }
    u32 t = ((frame_tick >> 2) + mist_phase[n]) & 255u;
    u32 tri = t < 128u ? t : 255u - t; /* 0..127 */
    u32 d = (mist_low[n] * (127u - tri) + mist_high[n] * tri) >> 7;
    d = (d * d) >> 8; /* thin mist thins further: patches, not a flat haze */
    u32 w = (d * mist_warm[n]) >> 8;
    u32 r = (d * MIST_GREY + w * 46u) >> 8, g = (d * MIST_GREY + w * 16u) >> 8, b = (d * MIST_GREY) >> 8;
    if (r > 255u) r = 255u;
    mv[n].colour = 0xff000000u | (b << 16) | (g << 8) | r;
  }
  /* The whole sheet sways a little. */
  u32 s = (frame_tick >> 1) & 511u;
  float sway = (float)(s < 256u ? s : 511u - s) * (120.0f / 255.0f) - 60.0f;
  u32 vat = (u32)mist_verts, iat = (u32)mist_index;
  *out++ = cmd(GE_VTYPE, 0x00091cu); /* as the glows', with u8 indices */
  out = emit_world(out, V, sway, 0.0f, -sway);
  *out++ = cmd(GE_BASE, (vat >> 8) & 0x0f0000u);
  *out++ = cmd(GE_VADDR, vat & 0xffffffu);
  *out++ = cmd(GE_BASE, (iat >> 8) & 0x0f0000u);
  *out++ = cmd(GE_IADDR, iat & 0xffffffu);
  *out++ = cmd(GE_PRIM, (3u << 16) | MIST_INDICES);
  return out;
}

/* A circle in HALO_SEGMENTS steps, the first point repeated at the end. */
static const float halo_cx[HALO_SEGMENTS + 1] = {
    1.0000f,  0.8090f,  0.3090f,  -0.3090f, -0.8090f, -1.0000f,
    -0.8090f, -0.3090f, 0.3090f,  0.8090f,  1.0000f,
};
static const float halo_sy[HALO_SEGMENTS + 1] = {
    0.0000f,  0.5878f,  0.9511f,  0.9511f,  0.5878f,  0.0000f,
    -0.5878f, -0.9511f, -0.9511f, -0.5878f, 0.0000f,
};

/* The ground at (x, z): its height in *y, or 0 with no floor to follow or none there. */
static int ground_y(float x, float z, float *y) {
  return ground_floor && floor_at(ground_floor, x, z, GROUND_LOW, GROUND_HIGH, y);
}

/* Where each pool's points lie: on the floor, or level where there is none to follow. */
static void lay_pools(void) {
  struct sky_vert *pv = (struct sky_vert *)((u32)pool_verts | UNCACHED);
  for (u32 i = 0; i < POOL_COUNT; i++) {
    const struct pool *P = &pools[i];
    for (u32 j = 0; j < POOL_POINTS; j++) {
      u32 ring = j ? 1u + (j - 1u) / HALO_SEGMENTS : 0u, k = j ? (j - 1u) % HALO_SEGMENTS : 0u;
      float reach = P->radius * (float)ring * (1.0f / (float)POOL_RINGS);
      float x = P->x + (j ? halo_cx[k] * reach : 0.0f), z = P->z + (j ? halo_sy[k] * reach : 0.0f);
      float y = P->y;
      u32 n = i * POOL_POINTS + j;
      pool_on[n] = ground_floor ? (u8)ground_y(x, z, &y) : 1u;
      if (ground_floor && pool_on[n]) y += POOL_ABOVE;
      pool_fade[n] = (u8)((POOL_RINGS - ring) * 255u / POOL_RINGS);
      pv[n].x = clamp_s16(x);
      pv[n].y = clamp_s16(y);
      pv[n].z = clamp_s16(z);
      pv[n].pad = 0u;
    }
  }
  u8 *ix = pool_index;
  for (u32 i = 0; i < POOL_COUNT; i++) {
    u32 base = i * POOL_POINTS;
    for (u32 k = 0; k < HALO_SEGMENTS; k++) {
      u32 k1 = (k + 1u) % HALO_SEGMENTS;
      *ix++ = (u8)base; /* the middle to the first ring */
      *ix++ = (u8)(base + 1u + k);
      *ix++ = (u8)(base + 1u + k1);
      for (u32 ring = 1; ring < POOL_RINGS; ring++) { /* each ring to the next, in quads */
        u32 a = base + 1u + (ring - 1u) * HALO_SEGMENTS, b = a + HALO_SEGMENTS;
        *ix++ = (u8)(a + k);
        *ix++ = (u8)(b + k);
        *ix++ = (u8)(b + k1);
        *ix++ = (u8)(a + k);
        *ix++ = (u8)(b + k1);
        *ix++ = (u8)(a + k1);
      }
    }
  }
}

/* The mist's grid points on the floor too. */
static void lay_mist(void) {
  if (!mist_built) build_mist();
  struct sky_vert *mv = (struct sky_vert *)((u32)mist_verts | UNCACHED);
  for (u32 j = 0; j < MIST_N; j++) {
    for (u32 i = 0; i < MIST_N; i++) {
      u32 n = j * MIST_N + i;
      float y = MIST_Y;
      mist_on[n] = ground_floor ? (u8)ground_y(MIST_X + (float)i * MIST_CELL, MIST_Z + (float)j * MIST_CELL, &y) : 1u;
      if (ground_floor && mist_on[n]) y += MIST_ABOVE;
      mv[n].y = clamp_s16(y);
    }
  }
}

/*
 * The glows lie on the stage's floor, read again whenever it is a new one (the
 * village loads it again after a door or a quest). A floor with nothing under
 * the middle of the square is not the village's: they hang level, as they
 * were drawn before there was a floor to follow.
 */
static void read_ground(void) {
  /* 1: not found, and nothing to read; a byte array, so the compiler can't take its address for a pointer's. */
  const u8 *collision = (u32)rf_night_collision > 1u ? *(u8 *const *)rf_night_collision : 0;
  const u8 *floor = rf_in_ram(collision) ? *(const u8 *const *)(collision + COLLISION_FLOOR) : 0;
  if (ground_read && floor == ground_floor) return;
  float y;
  ground_floor = floor;
  if (floor && !ground_y(pools[0].x, pools[0].z, &y)) ground_floor = 0;
  ground_read = 1u;
  lay_pools();
  lay_mist();
}

/* Draws camera-facing 3D additive warm golden lantern/firelight glow halos in Pokke Village. */
static void emit_lantern_halos(void) {
  const float *cx = halo_cx, *sy = halo_sy;
  const u8 *cam = *rf_night_camera;
  if (!cam) return;
  const float *V = (const float *)(cam + CAMERA_VIEW);
  /* Camera right and up vectors in world space (columns 0 and 1 of view matrix). */
  float rx = V[0], ry = V[4], rz = V[8];
  float ux = V[1], uy = V[5], uz = V[9];

  /* Where the camera is: the view's translation, turned back. */
  float cam_x = -(V[12] * V[0] + V[13] * V[1] + V[14] * V[2]);
  float cam_y = -(V[12] * V[4] + V[13] * V[5] + V[14] * V[6]);
  float cam_z = -(V[12] * V[8] + V[13] * V[9] + V[14] * V[10]);

  struct sky_vert *hv = (struct sky_vert *)((u32)halo_verts | UNCACHED);

  for (u32 i = 0; i < WARM_LIGHT_COUNT; i++) {
    const struct warm_light *L = &warm_lights[i];
    /* The campfire's glow nestles down into the logs; the shops' hang at the eaves. */
    float lx = L->x, ly = L->y + (float)L->halo_lift, lz = L->z;
    float rad = 10.0f * (float)L->halo;
    /* At the source's own level, as the characters' light. */
    float rgb[3];
    flame_rgb(L->kind, light_level[i], rgb);
    float glow = 0.0058f * (float)L->glow;
    /*
     * Brought towards the camera, so the walls round and behind a fire don't cut its
     * glow off in straight lines; what stands in front of it still does.
     */
    float tx = cam_x - lx, ty = cam_y - ly, tz = cam_z - lz;
    float td = fsqrt(tx * tx + ty * ty + tz * tz);
    float pull = td > 1.0f ? (td < 2.0f * HALO_PULL ? 0.5f : HALO_PULL / td) : 0.0f;
    lx += tx * pull;
    ly += ty * pull;
    lz += tz * pull;
    u32 center_col = 0xff000000u | colour_word(rgb[0] * glow, rgb[1] * glow, rgb[2] * glow);
    for (u32 k = 0; k < HALO_SEGMENTS; k++) {
      struct sky_vert *v = &hv[(i * HALO_SEGMENTS + k) * 3u];
      v[0].colour = center_col;
      v[0].x = clamp_s16(lx);
      v[0].y = clamp_s16(ly);
      v[0].z = clamp_s16(lz);
      v[0].pad = 0u;
      for (u32 j = 0; j < 2u; j++) {
        u32 idx = k + j;
        v[1 + j].colour = 0xff000000u; /* fades smoothly to 0 at edge under additive blend */
        v[1 + j].x = clamp_s16(lx + (rx * cx[idx] + ux * sy[idx]) * rad);
        v[1 + j].y = clamp_s16(ly + (ry * cx[idx] + uy * sy[idx]) * rad);
        v[1 + j].z = clamp_s16(lz + (rz * cx[idx] + uz * sy[idx]) * rad);
        v[1 + j].pad = 0u;
      }
    }
  }

  read_ground();
  struct sky_vert *pv = (struct sky_vert *)((u32)pool_verts | UNCACHED);
  for (u32 i = 0; i < POOL_COUNT; i++) {
    const struct pool *P = &pools[i];
    /* Brighter and darker with its light, and redder as it dims. */
    float l = light_level[i];
    u32 mid_r = clamp_u8(P->r * l), mid_g = clamp_u8(P->g * l * l), mid_b = clamp_u8(P->b * l * l * l);
    for (u32 j = 0; j < POOL_POINTS; j++) {
      u32 n = i * POOL_POINTS + j, f = pool_on[n] ? pool_fade[n] : 0u;
      pv[n].colour = 0xff000000u | (((mid_b * f) >> 8) << 16) | (((mid_g * f) >> 8) << 8) | ((mid_r * f) >> 8);
    }
  }

  u32 *out = *rf_night_list;
  *out++ = cmd(GE_OFFSET, 0u);
  *out++ = cmd(GE_VTYPE, 0x00011cu);
  *out++ = cmd(GE_LIGHTING, 0u);
  *out++ = cmd(GE_TEXTURE, 0u);
  *out++ = cmd(GE_ALPHA_TEST, 0u);
  *out++ = cmd(GE_CULL, 0u);
  *out++ = cmd(GE_DITHER, 1u); /* a wide faint glow shows as rings without it */
  *out++ = cmd(GE_FOG, 0u); /* warm glows cut cleanly through the cold night fog */
  *out++ = cmd(GE_SHADE, 1u);
  *out++ = cmd(GE_BLEND, 1u);
  *out++ = cmd(GE_BLEND_MODE, 0x0000aau);
  *out++ = cmd(GE_BLEND_SRC, 0xffffffu);
  *out++ = cmd(GE_BLEND_DST, 0xffffffu);
  *out++ = cmd(GE_DEPTH_TEST, 1u);
  *out++ = cmd(GE_DEPTH_FUNC, 5u);
  *out++ = cmd(GE_DEPTH_KEEP, 1u);

  out = emit_world(out, V, 0.0f, 0.0f, 0.0f);

  u32 at = (u32)halo_verts;
  *out++ = cmd(GE_BASE, (at >> 8) & 0x0f0000u);
  *out++ = cmd(GE_VADDR, at & 0xffffffu);
  *out++ = cmd(GE_PRIM, (3u << 16) | HALO_VERTS);
  u32 pat = (u32)pool_verts, pit = (u32)pool_index;
  *out++ = cmd(GE_VTYPE, 0x00091cu); /* the same, with u8 indices */
  *out++ = cmd(GE_BASE, (pat >> 8) & 0x0f0000u);
  *out++ = cmd(GE_VADDR, pat & 0xffffffu);
  *out++ = cmd(GE_BASE, (pit >> 8) & 0x0f0000u);
  *out++ = cmd(GE_IADDR, pit & 0xffffffu);
  *out++ = cmd(GE_PRIM, (3u << 16) | POOL_INDICES);
  out = emit_mist(out, V);

  *out++ = cmd(GE_LIGHTING, 1u);
  *out++ = cmd(GE_TEXTURE, 1u);
  *out++ = cmd(GE_ALPHA_TEST, 1u);
  *out++ = cmd(GE_FOG, 1u);
  *out++ = cmd(GE_BLEND, 0u);
  *out++ = cmd(GE_BLEND_MODE, 0x000032u);
  *out++ = cmd(GE_BLEND_SRC, 0xffffffu);
  *out++ = cmd(GE_BLEND_DST, 0xffffffu);
  *out++ = cmd(GE_DEPTH_KEEP, 0u);
  *rf_night_list = out;
}

/*
 * Fireflies on Pokke Farm at night: small yellow-green glows that drift over
 * the grass and flash one at a time, each on its own beat. They sit in the
 * world, in a square 2 * FLY_RANGE across that wraps around the hunter, so
 * walking passes them by; one leaving the far edge comes back on the near
 * side, faded out at the rim so it is never seen to jump. Most hang about
 * the hunter's head, many float higher and a few keep low over the grass.
 * Their height is over the hunter's feet, eased so a step up or down doesn't
 * lift them all.
 */
#define FLY_RANGE 1600.0f
#define FLY_RADIUS 30.0f
/* Which of each 16 flies float above the hunter's head, spread through the 16. */
#define FLY_BANDS 0x1249u
_Static_assert(FLY_COUNT % 16u == 0u, "each 16 flies keep the bands' shares");
#define FLY_CORE 0.22f /* the hot core's share of the glow's radius */
static float fly_x[FLY_COUNT], fly_z[FLY_COUNT];
static u16 fly_lift[FLY_COUNT];
static u8 fly_phase[FLY_COUNT], fly_speed[FLY_COUNT];
static u8 fly_ground_set;
static float fly_ground;
/* This frame's flies: where each is from (hunter x, fly_ground, hunter z), and how bright. */
static u32 fly_frame = 0xffffffffu;
static float fly_rel[FLY_COUNT][3];
static float fly_glow[FLY_COUNT];
/* And in view space, for the characters' light. */
static u8 fly_viewed; /* for this scene draw, as `src_placed` */
static float fly_view[FLY_COUNT][3];

static void build_fireflies(void) {
  sky_seed = 0x466c7973u; /* "Flys" */
  for (u32 i = 0; i < FLY_COUNT; i++) {
    fly_x[i] = (float)(s32)(sky_rand() & 0xffffu) * (2.0f * FLY_RANGE / 65536.0f);
    fly_z[i] = (float)(s32)(sky_rand() & 0xffffu) * (2.0f * FLY_RANGE / 65536.0f);
    /*
     * Units above the ground, the hunter being 176 tall: most hang about the
     * head, many float higher up, and a few keep low over the grass: of each
     * 16, 9 about the head, 5 above (FLY_BANDS) and the last 2 low.
     */
    u32 r = sky_rand();
    u32 band = i & 15u;
    if (band >= 14u) fly_lift[i] = (u16)(25u + (r & 63u)); /* 25..88 */
    else if ((FLY_BANDS >> band) & 1u) fly_lift[i] = (u16)(220u + (r & 127u)); /* 220..347 */
    else fly_lift[i] = (u16)(140u + (r & 63u)); /* 140..203 */
    fly_phase[i] = (u8)sky_rand();
    fly_speed[i] = (u8)(26u + (sky_rand() & 15u)); /* a flash every 3 to 5 seconds */
  }
  u16 *ix = (u16 *)((u32)shared.flies.index | UNCACHED);
  for (u32 i = 0; i < FLY_COUNT; i++) {
    u32 c = i * FLY_STRIDE;
    for (u32 k = 0; k < FLY_SEGMENTS; k++) {
      u32 k1 = (k + 1u) % FLY_SEGMENTS;
      u32 a = c + 1u + k, b = c + 1u + k1; /* the core's ring */
      u32 oa = a + FLY_SEGMENTS, ob = b + FLY_SEGMENTS; /* the glow's */
      *ix++ = (u16)c;
      *ix++ = (u16)a;
      *ix++ = (u16)b;
      *ix++ = (u16)a;
      *ix++ = (u16)oa;
      *ix++ = (u16)b;
      *ix++ = (u16)b;
      *ix++ = (u16)oa;
      *ix++ = (u16)ob;
    }
  }
  fly_built = 1u;
}

/* v moved by whole steps of 2 * FLY_RANGE into -FLY_RANGE..FLY_RANGE. */
static float fly_wrap(float v) {
  float n = (v + FLY_RANGE) * (1.0f / (2.0f * FLY_RANGE));
  s32 k = (s32)n;
  if ((float)k > n) k--;
  return v - (float)k * (2.0f * FLY_RANGE);
}

/* How bright a fly is this frame: a short swell and fade, then a long dark wait with a faint ember. */
static float fly_level(u32 i) {
  u32 t = ((frame_tick * fly_speed[i]) >> 4) + fly_phase[i];
  t &= 255u;
  if (t >= 56u) return 0.06f;
  float b = (float)(s32)t * (1.0f / 56.0f);
  float l = 4.0f * b * (1.0f - b);
  return 0.06f + 0.94f * l * l;
}

/* Once a frame: where each fly has wandered to, and how bright it is. */
static void update_flies(void) {
  if (fly_frame == frame_tick) return;
  fly_frame = frame_tick;
  if (!fly_built) build_fireflies();
  float hx = hunter_pos[0], hz = hunter_pos[2];
  for (u32 i = 0; i < FLY_COUNT; i++) {
    u32 seed = i * 0x68e31da4u + 0x17u;
    /* Each wanders on two paces of smooth noise. */
    float wx = 160.0f * (drift(frame_tick, 7, seed) - 0.5f) + 50.0f * (drift(frame_tick, 5, seed + 1u) - 0.5f);
    float wz = 160.0f * (drift(frame_tick, 7, seed + 2u) - 0.5f) + 50.0f * (drift(frame_tick, 5, seed + 3u) - 0.5f);
    float wy = 60.0f * (drift(frame_tick, 6, seed + 4u) - 0.5f);
    float x = fly_wrap(fly_x[i] + wx - hx);
    float z = fly_wrap(fly_z[i] + wz - hz);
    float y = (float)fly_lift[i] + wy;
    float d = (x * x + z * z) * (1.0f / (FLY_RANGE * FLY_RANGE));
    float fade = d < 1.0f ? 1.0f - d : 0.0f;
    fly_rel[i][0] = x;
    fly_rel[i][1] = y;
    fly_rel[i][2] = z;
    fly_glow[i] = fly_level(i) * fade;
  }
}

/* The fly's colour at full: a pale yellow-green. */
#define FLY_R 0.45f
#define FLY_G 0.90f
#define FLY_B 0.22f

/*
 * Into `s` (one light, or none), the fly that lights `at` (view space) the
 * most. The choice changes only where two light it the same, so the light on
 * a character never jumps in strength, only in where it comes from.
 */
static void choose_fly(const float *at, struct slots *s) {
  s->count = 0u;
  const u8 *cam = *rf_night_camera;
  if (!cam || !rf_town_ready()) return;
  update_flies();
  if (!fly_viewed) {
    fly_viewed = 1u;
    const float *V = (const float *)(cam + CAMERA_VIEW);
    for (u32 i = 0; i < FLY_COUNT; i++) {
      float wx = hunter_pos[0] + fly_rel[i][0];
      float wy = fly_ground + fly_rel[i][1];
      float wz = hunter_pos[2] + fly_rel[i][2];
      for (u32 c = 0; c < 3u; c++) fly_view[i][c] = wx * V[c] + wy * V[4u + c] + wz * V[8u + c] + V[12u + c];
    }
  }
  float best = 0.0f;
  u32 pick = FLY_COUNT;
  for (u32 i = 0; i < FLY_COUNT; i++) {
    float dx = at[0] - fly_view[i][0], dy = at[1] - fly_view[i][1], dz = at[2] - fly_view[i][2];
    float d2 = dx * dx + dy * dy + dz * dz;
    float lit = fly_glow[i] / (fly_atten[0] + fly_atten[2] * d2);
    if (lit > best) {
      best = lit;
      pick = i;
    }
  }
  if (pick == FLY_COUNT) return;
  float l = fly_glow[pick];
  s->diffuse[0] = colour_word(FLY_R * l, FLY_G * l, FLY_B * l);
  l *= 0.12f;
  s->ambient[0] = colour_word(FLY_R * l, FLY_G * l, FLY_B * l);
  for (u32 c = 0; c < 3u; c++) s->pos[0][c] = fly_view[pick][c];
  s->count = 1u;
}

/* The hunter's fly, as the head of Layer 5 lights everything with it. */
static void place_hunter_fly(void) {
  const u8 *cam = *rf_night_camera;
  hunter_fly.count = 0u;
  if (!cam) return;
  const float *V = (const float *)(cam + CAMERA_VIEW);
  float h[3];
  for (u32 c = 0; c < 3u; c++)
    h[c] = hunter_pos[0] * V[c] + (hunter_pos[1] + 90.0f) * V[4u + c] + hunter_pos[2] * V[8u + c] + V[12u + c];
  choose_fly(h, &hunter_fly);
}

static void emit_fireflies(void) {
  static const float cx[FLY_SEGMENTS] = {1.0f, 0.5f, -0.5f, -1.0f, -0.5f, 0.5f};
  static const float sy[FLY_SEGMENTS] = {0.0f, 0.866f, 0.866f, 0.0f, -0.866f, -0.866f};
  const u8 *cam = *rf_night_camera;
  if (!cam || !rf_town_ready()) return;
  update_flies();
  const float *V = (const float *)(cam + CAMERA_VIEW);
  float rx = V[0], ry = V[4], rz = V[8];
  float ux = V[1], uy = V[5], uz = V[9];
  float hx = hunter_pos[0], hz = hunter_pos[2];

  struct sky_vert *fv = (struct sky_vert *)((u32)shared.flies.verts | UNCACHED);
  for (u32 i = 0; i < FLY_COUNT; i++) {
    float x = fly_rel[i][0], y = fly_rel[i][1], z = fly_rel[i][2];
    float l = fly_glow[i];
    struct sky_vert *v = &fv[i * FLY_STRIDE];
    /* A pale hot core, and around it a soft green glow that widens as the fly brightens. */
    v[0].colour = 0xff000000u | colour_word(0.95f * l, 1.0f * l, 0.55f * l);
    v[0].x = clamp_s16(x);
    v[0].y = clamp_s16(y);
    v[0].z = clamp_s16(z);
    v[0].pad = 0u;
    u32 ring = 0xff000000u | colour_word(0.42f * l, 0.62f * l, 0.10f * l);
    float rad = FLY_RADIUS * (0.5f + 0.5f * l);
    for (u32 k = 0; k < 2u * FLY_SEGMENTS; k++) {
      u32 n = k % FLY_SEGMENTS;
      float r = k < FLY_SEGMENTS ? rad * FLY_CORE : rad;
      struct sky_vert *e = &v[1u + k];
      e->colour = k < FLY_SEGMENTS ? ring : 0xff000000u;
      e->x = clamp_s16(x + (rx * cx[n] + ux * sy[n]) * r);
      e->y = clamp_s16(y + (ry * cx[n] + uy * sy[n]) * r);
      e->z = clamp_s16(z + (rz * cx[n] + uz * sy[n]) * r);
      e->pad = 0u;
    }
  }

  u32 *out = *rf_night_list;
  *out++ = cmd(GE_OFFSET, 0u);
  *out++ = cmd(GE_VTYPE, 0x00111cu); /* ABGR8888 colour, s16 xyz, u16 indices */
  *out++ = cmd(GE_LIGHTING, 0u);
  *out++ = cmd(GE_TEXTURE, 0u);
  *out++ = cmd(GE_ALPHA_TEST, 0u);
  *out++ = cmd(GE_CULL, 0u);
  *out++ = cmd(GE_FOG, 0u);
  *out++ = cmd(GE_SHADE, 1u);
  *out++ = cmd(GE_BLEND, 1u);
  *out++ = cmd(GE_BLEND_MODE, 0x0000aau);
  *out++ = cmd(GE_BLEND_SRC, 0xffffffu);
  *out++ = cmd(GE_BLEND_DST, 0xffffffu);
  *out++ = cmd(GE_DEPTH_TEST, 1u);
  *out++ = cmd(GE_DEPTH_FUNC, 5u);
  *out++ = cmd(GE_DEPTH_KEEP, 1u);
  out = emit_world(out, V, hx, fly_ground, hz);
  u32 vat = (u32)shared.flies.verts, iat = (u32)shared.flies.index;
  *out++ = cmd(GE_BASE, (vat >> 8) & 0x0f0000u);
  *out++ = cmd(GE_VADDR, vat & 0xffffffu);
  *out++ = cmd(GE_BASE, (iat >> 8) & 0x0f0000u);
  *out++ = cmd(GE_IADDR, iat & 0xffffffu);
  *out++ = cmd(GE_PRIM, (3u << 16) | FLY_INDICES);
  *out++ = cmd(GE_LIGHTING, 1u);
  *out++ = cmd(GE_TEXTURE, 1u);
  *out++ = cmd(GE_ALPHA_TEST, 1u);
  *out++ = cmd(GE_FOG, 1u);
  *out++ = cmd(GE_BLEND, 0u);
  *out++ = cmd(GE_BLEND_MODE, 0x000032u);
  *out++ = cmd(GE_BLEND_SRC, 0xffffffu);
  *out++ = cmd(GE_BLEND_DST, 0xffffffu);
  *out++ = cmd(GE_DEPTH_KEEP, 0u);
  *rf_night_list = out;
}

/* --- The third-nearest source on GE light 3, which the game never uses, through Layer 5 --- */

static void draw_fire_on(struct node *self) {
  (void)self;
  place_sources();
  if (hunter_slots.count <= 2u) return;
  u32 *out = emit_light(*rf_night_list, 3u, &hunter_slots, 2u);
  *out++ = cmd(GE_LTE3, 1u);
  *rf_night_list = out;
}

static void draw_fire_off_and_halos(struct node *self) {
  (void)self;
  resolve_pending();
  u32 *out = *rf_night_list;
  *out++ = cmd(GE_LTE3, 0u);
  *rf_night_list = out;
  emit_lantern_halos();
}

static void draw_stars_only(struct node *self) {
  (void)self;
  emit_stars(sky_mirrored);
}

/* Layer 5's head on the Farm: light 3 on, as the fly nearest the hunter, until a character's own. */
static void draw_fly_light_on(struct node *self) {
  (void)self;
  place_hunter_fly();
  u32 *out = emit_fly_light(*rf_night_list, &hunter_fly);
  *out++ = cmd(GE_LTE3, 1u);
  *rf_night_list = out;
}

static void draw_fireflies(struct node *self) {
  (void)self;
  resolve_pending();
  u32 *out = *rf_night_list;
  *out++ = cmd(GE_LTE3, 0u);
  *rf_night_list = out;
  emit_fireflies();
}

static const void *const on_vtable[DRAW + 1] = {0, 0, 0, (const void *)draw_fire_on};
static const void *const off_halos_vtable[DRAW + 1] = {0, 0, 0, (const void *)draw_fire_off_and_halos};
static const void *const stars_vtable[DRAW + 1] = {0, 0, 0, (const void *)draw_stars_only};
static struct node fire_on = {on_vtable, 0, 0, 0.0f};
static struct node fire_off_halos = {off_halos_vtable, 0, 0, 0.0f};
static struct node stars_only = {stars_vtable, 0, 0, 0.0f};
static const void *const fireflies_vtable[DRAW + 1] = {0, 0, 0, (const void *)draw_fireflies};
static struct node fireflies = {fireflies_vtable, 0, 0, 0.0f};
static const void *const fly_light_vtable[DRAW + 1] = {0, 0, 0, (const void *)draw_fly_light_on};
static struct node fly_light_on = {fly_light_vtable, 0, 0, 0.0f};

/*
 * The Training School isn't a stage: behind its menus are five pictures, 256
 * by 256 with a palette each and stretched over the screen (the school's
 * front, its rooms, the path up to it), in one texture file that arcade_task
 * loads into a buffer it allocates. They go through the night curve as the
 * stages' textures do, the rooms less far than the two views outdoors.
 */
#define SCHOOL_PICTURES 5u
static u8 *school_pictures;

static void grade_school_pictures(u8 *tmh) {
  if (get_u32(tmh) != 0x484d542eu || get_u32(tmh + 8u) != SCHOOL_PICTURES) return;
  u32 pos = 16u;
  for (u32 i = 0; i < SCHOOL_PICTURES; i++) {
    u32 total = get_u32(tmh + pos);
    u32 pal_at = pos + 16u + get_u32(tmh + pos + 16u);
    if (total < 32u || total > 0x20000u || pal_at + 16u > pos + total) return;
    u32 entries = get_u32(tmh + pal_at + 12u);
    if (!get_u32(tmh + pos + 12u) || get_u32(tmh + pal_at + 8u) != 3u) return;
    if (entries > 256u || pal_at + 16u + entries * 4u > pos + total) return;
    float gain = (i == 2u || i == 4u) ? 1.25f : 1.9f; /* the front and the path are outdoors; the file is the same on every disc */
    for (u32 c = 0; c < entries; c++) night_grade(tmh + pal_at + 16u + c * 4u, gain);
    unlike_day(tmh + pos + 16u, tmh + pal_at + 16u, 3u, entries);
    pos += total;
  }
}

/* The roll owed after a quest, at whichever comes first: a stage's pack or the School's pictures. */
static void roll_after_quest(void) {
  if (!was_in_quest) return;
  was_in_quest = 0;
  rf_village_night_roll();
}

/* Layer 2, before the stage: the night's own sky, its stars and its moon, behind mountains, pines and roofs. */
static void add_sky(u32 scene, u32 stage) {
  sky_mirrored = stage == AREA_FARM;
  struct node **buckets = *(struct node ***)(scene + SCENE_BUCKETS + SKY_LAYER * 4);
  if (!buckets) return;
  struct node **at = &buckets[0];
  while (*at) at = &(*at)->next;
  stars_only.next = 0;
  *at = &stars_only;
}

static void on_menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->game == rf_night_volume) {
    if (m->handled || m->args[1] || !track_owed || !track_ready()) return;
    track_owed = 0u;
    m->handled = 1;
    m->result = (s32)rf_call8(rf_night_play, m->args[0], 0, (u32)rf_night_track, m->args[3], 0, 0, 0, 0);
    return;
  }
  if (m->game == rf_night_play) {
    if (!m->args[1]) track_owed = 0u;
    /* The village's track: the night's at night, the day's by day; not started if neither is whole. */
    if (m->handled || m->args[2] != (u32)rf_night_track || track_ready()) return;
    track_owed = 1u; /* the game takes it as started: tried again at the next door */
    m->handled = 1;
    m->result = 0;
    return;
  }
  if (m->game == rf_night_school_alloc) {
    u32 buf = rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
    school_pictures = (u8 *)buf;
    m->handled = 1;
    m->result = (s32)buf;
    return;
  }
  if (m->game == rf_night_school_ready) {
    /* The step after the one that waits for the loader: the file is whole. */
    if (school_pictures) roll_after_quest(); /* back from a training quest */
    if (school_pictures && is_night()) grade_school_pictures(school_pictures);
    school_pictures = 0;
    return;
  }
  if (m->game == rf_night_init_pac) {
    roll_after_quest();
    if (music_kept) {
      music_kept = 0u;
      track_follow_roll();
    }
    u8 *pac = (u8 *)m->args[1];
    u32 reload = m->args[2];
    if (pac && reload) {
      pack_at_night = game_save && rf_town_ready() && is_night() && apply_night_pac(pac, get_u16(game_save + SAVE_STAGE));
    }
    night_doors();
    return;
  }
  if (m->game == rf_night_bed_poll && !m->handled) {
    m->handled = 1;
    m->result = (s32)rf_call8(m->game, m->args[0], 0, 0, 0, 0, 0, 0, 0);
    if (m->result == 1) rf_village_night_roll();
    return;
  }
  if (m->game == rf_night_town) {
    u8 *hunter = *(u8 **)(m->args[0] + HUD_HUNTER);
    if (hunter) {
      town_stage = *(const u16 *)(hunter + UNIT_AREA);
      hunter_pos[0] = *(const float *)(hunter + UNIT_X);
      hunter_pos[1] = *(const float *)(hunter + UNIT_Y);
      hunter_pos[2] = *(const float *)(hunter + UNIT_Z);
    } else {
      town_stage = 0u;
    }
    return;
  }
  if (m->game == rf_night_lights_a || m->game == rf_night_lights_b) {
    /*
     * After the game's lights 0-2 for a character, lights 0, 1 and 3 become
     * the nearest fires: the hunter's until the character's own are found.
     */
    if ((!lit_stage && !fly_lit) || m->handled) return;
    resolve_pending();
    m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
    m->handled = 1;
    u32 *at = *rf_night_list;
    if (fly_lit) {
      /* On the Farm only light 3, a firefly's: the moon keeps the game's 0-2. */
      place_hunter_fly();
      *rf_night_list = emit_fly_light(at, &hunter_fly);
    } else {
      place_sources();
      *rf_night_list = emit_character_lights(at, &hunter_slots);
    }
    if (m->game == rf_night_lights_a) pending_lights = at;
    return;
  }
  if (m->game != rf_night_draw) return;
  if (!rf_photo_holds()) frame_tick++; /* fires, stars, mist and fireflies still under photo mode */
  pending_lights = 0;
  src_placed = 0u;
  fly_viewed = 0u;
  u16 stage = town_stage;
  town_stage = 0u;
  /* Photo mode skips the town's HUD: the stage is still the last one drawn before it. */
  if (rf_photo_on && rf_photo_on()) stage = drawn_stage;
  drawn_stage = stage;
  lit_stage = 0u;
  fly_lit = 0u;
  if (stage != AREA_FARM) fly_ground_set = 0u;
  /*
   * By the loaded pack, not the setting or a new roll, which wait for the next load: a pack
   * graded for night has no sky of its own, and one that isn't keeps its day.
   */
  if (!pack_at_night || !rf_town_ready()) return;
  if (stage == AREA_FARM) {
    /* The Farm has no fire: only the sky, and the fireflies. */
    add_sky(m->args[0], stage);
    if (!fly_ground_set) fly_ground = hunter_pos[1];
    if (!rf_photo_holds()) fly_ground += (hunter_pos[1] - fly_ground) * 0.03f;
    fly_ground_set = 1u;
    struct node **fb = *(struct node ***)(m->args[0] + SCENE_BUCKETS + SOLID * 4);
    if (!fb) return;
    struct node **ft = &fb[BUCKETS - 1];
    while (*ft) ft = &(*ft)->next;
    /* And they light the characters on GE light 3, through Layer 5. */
    fly_lit = 1u;
    fly_light_on.next = fb[0];
    fb[0] = &fly_light_on;
    fireflies.next = 0;
    *ft = &fireflies;
    return;
  }
  if (stage != AREA_POKKE && stage != AREA_HOUSE) return;
  lit_stage = stage;
  update_light_levels(stage);

  add_sky(m->args[0], stage);

  struct node **buckets = *(struct node ***)(m->args[0] + SCENE_BUCKETS + SOLID * 4);
  if (!buckets) return;
  struct node **tail = &buckets[BUCKETS - 1];
  while (*tail) tail = &(*tail)->next;

  /* The House has two sources, its hearth and its candles: lights 0 and 1 are enough. */
  if (stage != AREA_POKKE) return;
  fire_on.next = buckets[0];
  buckets[0] = &fire_on;
  fire_off_halos.next = 0;
  *tail = &fire_off_halos;
}

static void on_quest_frame(u8 *arg) {
  (void)arg;
  lit_stage = 0u;
  fly_lit = 0u;
  pending_lights = 0;
  was_in_quest = 1;
  frame_tick++;
}

/* --- The START menu's Nighttime --- */

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

#define WHENS 3
static const char *const when_names[WHENS] = {"SOMETIMES", "NIGHT", "DAY"};

static u32 when_get(void) { return night_when() - 1u; }

/* A forced night or day is rolled at once, and the doors reload the village's pack for it; what's seen and heard waits. */
static void when_set(u32 c) {
  struct rf_save_data *d = rf_save_data();
  if (!d || c >= WHENS) return;
  u32 playing = music_night();
  d->night_when = (u8)(c + 1u);
  if (c) roll_hour();
  else night_doors();
  music_kept = playing ? 2u : 1u;
}

static const struct rf_setting when_setting = {
    "Nighttime",
    "Pokke Village at night, at\nday, or rolled one time in\nthree. It takes hold when the\nvillage loads next: through\na door or back from a quest.",
    when_names,
    WHENS,
    when_get,
    when_set,
    RF_GROUP_ACCESS,
};

void rf_village_night_init(u32 reason, u8 *save) {
  (void)reason;
  game_save = save;
  music_kept = 0u;
  track_owed = 0u;
  town_stage = 0u;
  drawn_stage = 0u;
  lit_stage = 0u;
  src_placed = 0u;
  pending_lights = 0;
  was_in_quest = 0u;
  mist_built = 0u;
  ground_read = 0u;
  ground_floor = 0;
  fly_ground_set = 0u;
  fly_lit = 0u;
  fly_frame = 0xffffffffu;
  fly_viewed = 0u;
  if (rf_add_setting) rf_add_setting(&when_setting);
  rf_on(RF_HOOK_MENU, on_menu);
  rf_on(RF_HOOK_QUEST_FRAME, on_quest_frame);
}
