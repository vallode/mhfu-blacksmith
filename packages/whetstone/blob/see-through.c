/*
 * See-through walls, part of camera.throughWalls: while the camera is behind a
 * wall, rock or hill, what of the stage stands in front of the hunter is drawn
 * faintly over them, rather than hiding them. camera.c lets the camera go
 * through; this draws what it then sees. See src/patches/see-through.ts, which
 * finds the addresses below on each disc.
 *
 * Whether anything is in the way is the game's own answer: camera.c has the
 * stage sweep jump to rf_see_sweep, which runs it and keeps what it said of the
 * line from the hunter to where the eye wants to be, then tells the camera that
 * it hit nothing. That answer holds only while the sweep is still the jump here
 * (Through walls on), and, once the camera stops sweeping (a pause), only while
 * it hasn't moved. Photo mode (photo.c) flies a camera of its own, which the
 * game doesn't sweep for: under it this asks the sweep itself, of the line from
 * the hunter to the photo's eye.
 *
 * The drawing is done to the frame's finished list, at the frame start's swap,
 * with copies of the stage's layer written past the list's end. A split depth
 * lies just in front of the hunter:
 *   1. After the stage is drawn as always, its depth buffer is cleared (the
 *      colour stays) and it's drawn again with everything nearer than the
 *      split thrown away: behind a wall, what the wall hid is now on screen.
 *      Where nothing is behind, the wall's own colour stays.
 *   2. The monsters, hunters and the rest are drawn as always.
 *   3. After the last of the scene, the stage once more, only what's nearer
 *      than the split, blended as faintly as Wall transparency says. Over itself it comes out as
 *      it was. At 100% it's left out.
 * At 0% none of it is done, and the wall hides them as the game has it.
 * The stage's first mesh is the sky, drawn without a depth test: the copies
 * leave it out, or it would cover what's there.
 */
/* @fpu */
#include "rf.h"
#include "game.h"
#include "rf-util.h"

/* Found per disc (src/patches/see-through.ts). */
extern u8 rf_see_swap[];       /* the frame start's swap: hook 8's `game` */
extern u8 *const rf_see_renderer[];
extern u8 rf_see_stage_sweep[]; /* game_sub's sweep against the stage */
/* The global holding the stage the sweep is against; not there where it wasn't found. */
__attribute__((weak)) extern u8 *const rf_see_stage[];
/* Constant: the disc's wall transparency, its step + 1 (an extern's address is never 0). */
extern const u8 rf_see_transparency[];
void sceKernelDcacheWritebackAll(void);

/* The renderer's follow camera: the eye, where it looks, the hunter's point; its projection. */
#define EYE 0x150
#define LOOK 0x160
#define CAMERA_HUNTER 0x1a0
#define PROJECTION_DEPTH 0xc38
/* The copies the view is built from: the camera shown, photo mode's too. */
#define VIEW_EYE 0xb40
#define VIEW_LOOK 0xb50

/* The scene's layers in the list, each a head of two words: BASE, JUMP. */
#define STAGE_LAYER 3 /* the stage: sky, ground, walls */
#define AFTER_SCENE 8 /* the first layer past the scene's effects */

/* How far in front of the hunter a thing has to be to be seen through. */
#define MARGIN 45.0f

#define VERTEX_ADDRESS 0x01000000u
#define PRIM_TWO_SPRITE_CORNERS 0x04060002u
#define GE_JUMP 0x08
#define GE_CALL 0x0a
#define GE_BASE 0x10
#define THROUGH_S16 0x12800100u /* vertices: screen positions, 16 bits */
#define OFFSET_NONE 0x13000000u
#define BLEND_ON 0x21
#define CLEAR_DEPTH 0xd3000401u
#define CLEAR_OFF 0xd3000000u
#define MIN_DEPTH 0xd6000000u
#define MAX_DEPTH_Z 0xd7000000u
#define DEPTH_TEST 0xde
#define BLEND_MODE 0xdf
#define BLEND_SOURCE 0xe0
#define BLEND_TARGET 0xe1
#define DEPTH_KEEP 0xe7
#define BY_FIXED 0xaau
#define FARTHEST 0xffffu
#define TEST_ALWAYS 1
#define MAX_WORDS 0x1000 /* of the stage's layer: 526 seen in a cave */

/* --- Wall transparency: how little of the wall is blended in, in tenths. --- */

#define STEPS 11 /* 0% to 100% */
#define CLEAR (STEPS - 1)
static u32 transparency(void) {
  const struct rf_save_data *d = rf_save_data();
  const u32 saved = d ? d->wall_transparency : 0;
  const u32 step = saved && saved <= STEPS ? saved - 1 : (u32)rf_see_transparency - 1;
  return step < STEPS ? step : CLEAR;
}
static void set_transparency(u32 step) {
  struct rf_save_data *d = rf_save_data();
  if (d && step < STEPS) d->wall_transparency = (u8)(step + 1);
}

static const char *const step_names[STEPS] = {"0%",  "10%", "20%", "30%", "40%", "50%",
                                              "60%", "70%", "80%", "90%", "100%"};
/* camera.c adds it, under Through walls. */
const struct rf_setting rf_see_transparency_setting = {
    "Wall transparency",
    "With Through walls on, how\nsee-through the walls in\nfront of your hunter are.\n0% is solid, 100% doesn't\ndraw them over anything.",
    step_names,
    STEPS,
    transparency,
    set_transparency,
    RF_GROUP_CAMERA,
};

/* --- The sweep. --- */

/* What the sweep last said of the hunter's line, and whether it has since the last swap. */
static volatile u32 walled, swept;
/* The camera as it was when the sweep last spoke: eye, where it looks, the hunter's point. */
#define POSE_WORDS 9
static u32 pose[POSE_WORDS];

__attribute__((used)) static u32 note(const u8 *from, u32 hit) {
  const u8 *r = *rf_see_renderer;
  if (r && from == r + CAMERA_HUNTER) {
    walled = hit & 0xff;
    swept = 1;
  }
  return 0; /* no hit: the camera goes through */
}

/*
 * The sweep as the game has it (its two first words here, then the rest), and
 * the jump to it that camera.c writes over them. The game's arguments are EABI
 * (the fifth in $t0, the radius in $f12), which the call passes on untouched.
 */
__asm__(".text\n"
        ".set push\n"
        ".set noreorder\n"
        "rf_see_original:\n"
        "  addiu $sp, $sp, -0x80\n"
        "  sw $ra, 0x3c($sp)\n"
        "  lui $25, %hi(rf_see_stage_sweep)\n"
        "  addiu $25, $25, %lo(rf_see_stage_sweep)\n"
        "  addiu $25, $25, 8\n"
        "  jr $25\n"
        "  nop\n"
        ".globl rf_see_sweep\n"
        "rf_see_sweep:\n"
        "  addiu $sp, $sp, -32\n"
        "  sw $ra, 16($sp)\n"
        "  jal rf_see_original\n"
        "  sw $5, 20($sp)\n"
        "  lw $4, 20($sp)\n"
        "  jal note\n"
        "  move $5, $2\n"
        "  lw $ra, 16($sp)\n"
        "  jr $ra\n"
        "  addiu $sp, $sp, 32\n"
        /* As the follow camera asks of the hunter's line: a radius of 28, flags 0x8009. */
        "rf_see_ask:\n"
        "  lui $8, 0x41e0\n"
        "  mtc1 $8, $f12\n"
        "  j rf_see_original\n"
        "  ori $8, $zero, 0x8009\n"
        ".set pop\n");

/* --- The drawing. --- */

void rf_see_sweep(void);
/* The game's sweep from one point to another (vec4s); `out` gets where it hit. */
u32 rf_see_ask(const u8 *stage, const u8 *from, const u8 *to, float *out);

static int in_photo(void) { return rf_photo_on && rf_photo_on(); }

/* Whether the stage is between the hunter, when they're in the photo, and its camera. */
static int photo_walled(const u8 *r) {
  if (rf_photo_hides_hunter && rf_photo_hides_hunter()) return 0;
  if (!rf_see_stage || !rf_in_ram_words(*rf_see_stage)) return 0;
  float hit[4] __attribute__((aligned(16)));
  return (rf_see_ask(*rf_see_stage, r + CAMERA_HUNTER, r + VIEW_EYE, hit) & 0xff) != 0;
}

/* Whether there's still something in the way: see the top of the file. */
static int in_the_way(void) {
  const u8 *r = *rf_see_renderer;
  const u32 jump = 0x08000000u | (((u32)rf_see_sweep & 0x0fffffffu) >> 2);
  const int through = r && rf_in_ram_words(r) && *(const volatile u32 *)rf_see_stage_sweep == jump;
  if (!through) walled = 0;
  /* The follow camera's own answer is kept for when the photo ends: it hasn't moved. */
  if (through && in_photo()) return photo_walled(r);
  if (!walled) return 0;
  static const u16 at[3] = {EYE, LOOK, CAMERA_HUNTER};
  for (u32 k = 0; k < POSE_WORDS; k++) {
    const u32 now = ((const u32 *)(r + at[k / 3]))[k % 3];
    if (swept) pose[k] = now;
    else if (pose[k] != now) walled = 0;
  }
  swept = 0;
  return walled != 0;
}

static u32 address(const u32 *jump, u32 base) {
  return ((base << 8) & 0x0f000000u) | (*jump & 0xfffffcu);
}
static u32 *jump_words(u32 *out, const void *to) {
  *out++ = (u32)GE_BASE << 24 | (((u32)to >> 8) & 0xff0000u);
  *out++ = (u32)GE_JUMP << 24 | ((u32)to & 0xffffffu);
  return out;
}

/*
 * The stage's commands, from its head to the next layer's, copied to `out`;
 * `near` leaves out what would set the blend. Null if they're past `limit` or
 * longer than a stage's.
 */
static u32 *copy(u32 *out, const u32 *limit, const u32 *head, int near) {
  const u32 end = (u32)(head + 2);
  u32 base = head[0] & 0xffffffu;
  const u32 *pc = (const u32 *)address(head + 1, base);
  int sky = 0;
  if ((u32)pc == end) return 0; /* no stage in this frame */
  *out++ = head[0];
  for (u32 k = 0; k < MAX_WORDS && out < limit; k++) {
    if (!rf_in_ram_words(pc)) return 0;
    const u32 w = *pc, op = w >> 24;
    if (op == GE_JUMP) {
      const u32 to = address(pc, base);
      if (to == end) return out;
      pc = (const u32 *)to;
      continue;
    }
    pc++;
    if (op == GE_BASE) base = w & 0xffffffu;
    if (op == DEPTH_TEST) sky = (w & 7) == TEST_ALWAYS;
    if (op == GE_CALL && sky) continue;
    if (near && (op == BLEND_ON || op == BLEND_MODE || op == BLEND_SOURCE || op == BLEND_TARGET ||
                 op == DEPTH_KEEP))
      continue;
    *out++ = w;
  }
  return 0;
}

/* The commands the front pass changes, as the game has them when the scene is drawn. */
static const u8 changed[] = {BLEND_ON, BLEND_MODE, BLEND_SOURCE, BLEND_TARGET, DEPTH_KEEP};
#define CHANGED (sizeof changed)
#define MAX_LIST_WORDS 0x10000

/* The last of each of them in the list, from its first head to `end`; 0 for none. */
static void last_set(const u32 *heads, const u32 *end, u32 last[CHANGED]) {
  const u32 *pc = heads;
  u32 base = 0;
  for (u32 k = 0; k < CHANGED; k++) last[k] = 0;
  for (u32 n = 0; n < MAX_LIST_WORDS && pc != end && rf_in_ram_words(pc); n++) {
    const u32 w = *pc, op = w >> 24;
    if (op == GE_JUMP) {
      pc = (const u32 *)address(pc, base);
      continue;
    }
    pc++;
    if (op == GE_BASE) base = w & 0xffffffu;
    for (u32 k = 0; k < CHANGED; k++)
      if (op == changed[k]) last[k] = w;
  }
}

/* The clear's sprite, the screen over, at the farthest depth. */
static const s16 screen[6] = {0, 0, -1, 480, 272, -1};

static float root(float x) {
  float r;
  __asm__("sqrt.s %0, %1" : "=f"(r) : "f"(x));
  return r;
}

/* The depth buffer's value just in front of the hunter, or 0 when there's none to use. */
static u32 split_depth(void) {
  const u8 *r = *rf_see_renderer;
  if (!r || !rf_in_ram_words(r)) return 0;
  const int photo = in_photo();
  const float *eye = (const float *)(r + (photo ? VIEW_EYE : EYE)),
              *look = (const float *)(r + (photo ? VIEW_LOOK : LOOK)),
              *hunter = (const float *)(r + CAMERA_HUNTER);
  float along = 0, length = 0;
  for (u32 k = 0; k < 3; k++) {
    const float d = look[k] - eye[k];
    along += (hunter[k] - eye[k]) * d;
    length += d * d;
  }
  if (length < 1.0f) return 0;
  const float depth = along / root(length) - MARGIN;
  /* The projection's: a point `d` away is at 65535 + 32767.5 × term / d. */
  const float term = *(const float *)(r + PROJECTION_DEPTH);
  const float z = 65535.0f + 32767.5f * term / depth;
  return depth > 1.0f && z > 1.0f && z < 65535.0f ? (u32)z : 0;
}

static void see_through(const u8 *gfx, u32 step) {
  const u32 buffer = *(const u32 *)(gfx + GFX_INDEX) & 1;
  const u32 *const lists = (const u32 *)(gfx + GFX_LISTS + buffer * GFX_LIST_BYTES);
  u32 *const start = *(u32 *const *)(gfx + GFX_LIST_END),
             *const limit = (u32 *)((u8 *)lists + GFX_LIST_BYTES) - 64;
  const u32 split = split_depth();
  if (!split || start < lists || start >= limit) return;
  u32 *const heads = (u32 *)(gfx + GFX_HEADS + buffer * GFX_HEAD_BYTES);
  u32 *const stage = heads + STAGE_LAYER * 2, *const next = stage + 2,
      *const after = heads + AFTER_SCENE * 2;

  u32 last[CHANGED];
  last_set(heads, after, last);

  /* Behind the split, once the stage's depth is cleared. */
  u32 *const behind = start;
  u32 *out = behind;
  out = jump_words(out, 0); /* patched below: skips the vertices */
  u32 *const corners = out;
  __builtin_memcpy(corners, screen, sizeof screen);
  out += sizeof screen / 4;
  jump_words(behind, out);
  *out++ = OFFSET_NONE;
  *out++ = (u32)GE_BASE << 24 | (((u32)corners >> 8) & 0xff0000u);
  *out++ = VERTEX_ADDRESS | ((u32)corners & 0xffffffu);
  *out++ = CLEAR_DEPTH;
  *out++ = THROUGH_S16;
  *out++ = PRIM_TWO_SPRITE_CORNERS;
  *out++ = CLEAR_OFF;
  *out++ = MIN_DEPTH | split;
  out = copy(out, limit, stage, 0);
  if (!out) return;
  *out++ = MIN_DEPTH;
  *out++ = next[0];
  *out++ = next[1];

  /* In front of it, over everything; all clear, there's nothing to draw. */
  u32 *const front = out;
  const u32 alpha = (CLEAR - step) * 0xff / CLEAR;
  if (!alpha) {
    jump_words(next, behind);
    sceKernelDcacheWritebackAll();
    return;
  }
  *out++ = MAX_DEPTH_Z | split;
  *out++ = (u32)BLEND_ON << 24 | 1;
  *out++ = (u32)BLEND_MODE << 24 | BY_FIXED;
  *out++ = (u32)BLEND_SOURCE << 24 | alpha * 0x010101u;
  *out++ = (u32)BLEND_TARGET << 24 | (0xff - alpha) * 0x010101u;
  *out++ = (u32)DEPTH_KEEP << 24 | 1;
  out = copy(out, limit, stage, 1);
  if (!out) return;
  *out++ = MAX_DEPTH_Z | FARTHEST;
  for (u32 k = 0; k < CHANGED; k++)
    if (last[k]) *out++ = last[k];
  *out++ = after[0];
  *out++ = after[1];

  jump_words(next, behind);
  jump_words(after, front);
  sceKernelDcacheWritebackAll();
}

static void swap(u8 *arg) {
  const struct rf_menu *c = (const struct rf_menu *)arg;
  if (c->game != (const void *)rf_see_swap || !in_the_way()) return;
  const u32 step = transparency();
  if (step) see_through((const u8 *)c->args[0], step);
}

void rf_see_through_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, swap);
}
