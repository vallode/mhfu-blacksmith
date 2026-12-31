/*
 * The camera's screen ratio, field of view, distance, tilt, starting tilt and
 * walls (the camera.aspect, camera.fov, camera.distance, camera.tilt,
 * camera.startTilt and camera.throughWalls options, and six settings in
 * Whetstone's START menu entry). See src/patches/camera.ts, which patches the
 * EBOOT and finds the addresses below on each disc.
 *
 * Screen ratio and field of view: the EBOOT's projection update is patched
 * (on every disc this blob is on) to multiply the angle by a float kept in
 * its own last word, rf_fov_scale, and the aspect by the one before it,
 * rf_aspect_factor, which the disc sets for its options. This sets them to
 * the save's choices, and has the projection rebuilt. The code itself never
 * changes at run time. ratio.c keeps what's drawn flat in shape.
 *
 * The Hunter's House is built like a stage set: its walls stop where the
 * game's camera doesn't look, and the village's sky is drawn behind them. So
 * while the hunter the camera follows is in the House, the field of view is
 * the game's own (still adjusted for the screen ratio); entering or leaving
 * it, seen once a frame on the pad hook, rebuilds the projection.
 *
 * Distance: the camera follows the hunter with presets from a block the
 * stage brings (or the EBOOT's own), which the renderer points to. Once a
 * frame, on the pad hook (every task: the village too), a block the camera
 * hasn't been seen with, or one the game loaded again, is copied, and its
 * presets are written back scaled: each preset's distance, and its eye's
 * height above the point it looks at, so the camera moves back down the
 * same line. Changing the setting scales them again from the copy, and
 * words the game writes over replace the copy's. A scaled block is marked,
 * in the last of the zeros after its field of view, with the choice it was
 * scaled with: the blob loads again after every save load, knowing nothing,
 * and works the game's values back out from it.
 *
 * Tilt: the presets are the steps D-pad up and down move the camera
 * through, which the renderer keeps as a level (0 the highest, preset 4; 4
 * the lowest, preset 3). Smooth tilt writes every preset as the same
 * camera, at preset 1's distance from what it looks at (scaled with the
 * distance), at the save's pitch. It keeps the game's level on the middle
 * one, so the game's step is the input: when the game steps the level,
 * while the button that stepped it stays held the pitch moves that way,
 * and the game eases the camera after it. A tilted block keeps preset 1 as
 * the game had it in two more of the zeros after its field of view; its
 * mark says so. The save keeps a copy of the block's presets as the game had
 * them, which a blob loaded again takes if it's this block's; else the
 * other presets come back as the EBOOT's own (most stages share them) until
 * the game loads the block again. The renderer keeps the level at
 * rf_camera_level - 1; an rf_camera_level of 1 turns tilt off.
 *
 * Starting tilt: when the game sets the camera up it puts the level back on
 * a step its code holds, `addiu v1, zero, 3` (rf_camera_start), as
 * FUComplete's own setting does. This writes the chosen step into that word,
 * and only once one is chosen (in game, or for the disc): until then a FUC
 * disc keeps the step its CONFIG.BIN gave the word at boot. Choosing one in
 * game also moves the camera there at once: the game's level with its steps,
 * smooth tilt's angle with smooth tilt.
 *
 * Through walls: the camera keeps its eye out of the stage with two tests in
 * game_sub, which only it calls: a sweep along the line from the hunter to
 * where the eye wants to be (rf_camera_sweep), and a push out of the stage
 * (rf_camera_push). It also lifts the eye above the ground under it, hills
 * and cliffs included, with the EBOOT's rf_camera_ground, which only the
 * camera calls. With the setting on, each one's first words are a return
 * that found nothing (for the ground, a height far below any stage), and the
 * game's go back when it's turned off. Seen once a frame, on the pad hook, so
 * an overlay loaded again is written again; only words of the shape expected
 * are written over.
 *
 * Built with the FPU (single precision only), like hitboxes.c. It makes no
 * game calls.
 */
/* @fpu */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/camera.ts). */
extern u32 rf_fov_scale[];    /* the patched projection update's scale: a float */
extern u32 rf_aspect_factor[]; /* and its factor on the aspect */
/* Constants, not addresses: the disc's choices + 1 (an extern's address is never 0). */
extern const u8 rf_camera_aspect[];
extern const u8 rf_camera_fov[];
extern const u8 rf_camera_distance[];
extern const u8 rf_camera_tilt[];
/* The renderer's tilt level's offset + 1; 1 where it isn't known (only EU's is), and tilt stays off. */
extern const u8 rf_camera_level[];
/*
 * The camera setup's `addiu v1, zero, step` (EU 0x08812AFC); 1 where it isn't found. A byte
 * array: a word array's address is known to be aligned, and the test for 1 would go.
 */
extern u8 rf_camera_start[];
/* Constant: the disc's starting step + 1. */
extern const u8 rf_camera_start_tilt[];
/*
 * game_sub's sweep and push against the stage, and the EBOOT's ground under the eye; 1 where
 * they aren't found. Byte arrays, as above.
 */
extern u8 rf_camera_sweep[];
extern u8 rf_camera_push[];
extern u8 rf_camera_ground[];
/* Constant: the disc's through walls, off 0 or on 1, + 1. */
extern const u8 rf_camera_through[];
u32 sceKernelGetSystemTimeLow(void);
void sceKernelDcacheWritebackAll(void);
void sceKernelIcacheInvalidateAll(void);

#define CHOICES 4
/*
 * 16:9, 16:10, 3:2, 4:3, 21:9, 32:9, 18:9, 19.5:9, 20:9: the save keeps a
 * ratio's place here + 1, so new ones go at the end (the menu's order is menu_order).
 */
#define RATIOS 9
/* Each ratio's factor on the game's aspect, 480 / 272. */
static const float aspect_factors[RATIOS] = {1.0f,      0.906667f, 0.85f,     0.755556f, 1.353704f,
                                             2.014815f, 1.133333f, 1.227778f, 1.259259f};
/* The angle's scale: by ratio, then field of view (fovScale in src/patches/camera.ts). */
static const float fov_scales[RATIOS][CHOICES] = {
    {1.0f, 1.15f, 1.25f, 1.4f},
    {1.088688f, 1.247116f, 1.351746f, 1.507139f},
    {1.149962f, 1.313583f, 1.420921f, 1.579232f},
    {1.267269f, 1.439356f, 1.55077f, 1.712907f},
    {1.0f, 1.15f, 1.25f, 1.4f},
    {1.0f, 1.15f, 1.25f, 1.4f},
    {1.0f, 1.15f, 1.25f, 1.4f},
    {1.0f, 1.15f, 1.25f, 1.4f},
    {1.0f, 1.15f, 1.25f, 1.4f},
};
static const float distance_scales[CHOICES] = {1.0f, 1.15f, 1.3f, 1.5f};
/* The tilt: the game's steps, or smooth at this many radians a microsecond. */
#define DEGREES_A_SECOND(d) ((d) * 3.14159265f / 180.0f / 1000000.0f)
#define LONGEST_FRAME 100000 /* µs: a longer gap (a pause, the first frame) counts as 1/30 s */
#define FRAME 33333
static const float tilt_rates[CHOICES] = {0.0f, DEGREES_A_SECOND(30), DEGREES_A_SECOND(50),
                                          DEGREES_A_SECOND(80)};

/* The renderer. */
#define BUILT_FOV 0x10 /* the field of view the projection was last built with */
#define LEVELS 5 /* the u32 at rf_camera_level - 1: the tilt step, 0 (the highest) to 4 */
#define MIDDLE 2 /* preset 1, the usual camera */
static const u8 level_presets[LEVELS] = {4, 0, 1, 2, 3};
#define GAME_START 3 /* the level the game sets the camera up on: preset 2 */
#define START_WORD 0x24030000u /* addiu v1, zero, the level */
#define BLOCK 0x1bc    /* the camera's block of presets */
/*
 * A block: the field of view in radians (most stages 50°, 20 of them 50° or
 * 51° to a few bits), seven zeros, then the presets.
 */
#define MIN_FOV 0.3f
#define MAX_FOV 1.6f
#define PRESETS 5
#define PRESET_WORDS 8 /* ?, eye height, distance, 0, look height, 0, ?, 0 */
#define EYE 1
#define DISTANCE 2
#define LOOK 4
#define WORDS (PRESETS * PRESET_WORDS)
#define MARK_WORD 7
#define MARK 0x52460000 /* "RF": scaled, with the distance's choice in the low bits */
#define TILTED 0x100    /* and smooth tilt on: */
#define KEPT_EYE 5      /* preset 1's eye height and distance as the game had them */
#define KEPT_DISTANCE 6
#define USUAL 1 /* preset 1 */
/* The EBOOT's own presets (EU 0x08933B00), which most stages' blocks share. */
static const float game_presets[WORDS] = {
    0, 300, 160, 0, 184, 0, 80, 0, 0, 270, 490, 0, 170, 0, 80, 0, 0, 140, 490, 0,
    170, 0, 80, 0, 0, 60, 450, 0, 210, 0, 60, 0, 0, 400, 220, 0, 195, 0, 80, 0,
};
/* How far smooth tilt goes: the sine of the angle looking down, and the eye's lowest height. */
#define HIGHEST 0.82f /* 55° */
#define LOWEST -0.34f /* 20° up */
#define FLOOR 40.0f   /* above the ground under the hunter, as the look height is */

static u32 choice_of(u8 chosen, const u8 *disc, u32 choices) {
  return chosen && chosen <= choices ? chosen - 1u : (u32)disc - 1u;
}
static u32 choice(u8 chosen, const u8 *disc) { return choice_of(chosen, disc, CHOICES); }
static u32 aspect(void) {
  const struct rf_save_data *d = rf_save_data();
  return choice_of(d ? d->camera_aspect : 0, rf_camera_aspect, RATIOS);
}
static u32 fov(void) {
  const struct rf_save_data *d = rf_save_data();
  return choice(d ? d->camera_fov : 0, rf_camera_fov);
}
static u32 distance(void) {
  const struct rf_save_data *d = rf_save_data();
  return choice(d ? d->camera_distance : 0, rf_camera_distance);
}
static int tilt_known(void) { return (u32)rf_camera_level > 1; }
static u32 tilt(void) {
  if (!tilt_known()) return 0;
  const struct rf_save_data *d = rf_save_data();
  return choice(d ? d->camera_tilt : 0, rf_camera_tilt);
}
static int start_known(void) { return tilt_known() && (u32)rf_camera_start > 1; }
static u32 start_tilt(void) {
  const struct rf_save_data *d = rf_save_data();
  return choice_of(d ? d->camera_start : 0, rf_camera_start_tilt, LEVELS);
}

/* After writing code: the data cache out to memory, and the instructions read again. */
static void flush_code(void) {
  sceKernelDcacheWritebackAll();
  sceKernelIcacheInvalidateAll();
}

/*
 * The step the game sets the camera up on, into its code: once one is chosen, in game or
 * for the disc, and only over the word's own shape.
 */
static void write_start(void) {
  if (!start_known()) return;
  const struct rf_save_data *d = rf_save_data();
  const u8 chosen = d ? d->camera_start : 0;
  const u32 level = choice_of(chosen, rf_camera_start_tilt, LEVELS);
  if (!chosen && level == GAME_START) return;
  volatile u32 *word = (volatile u32 *)rf_camera_start;
  if ((*word & 0xffff0000u) != START_WORD || *word == (START_WORD | level)) return;
  *word = START_WORD | level;
  flush_code();
}

/*
 * The tests' first words: the game's, and a return that found nothing. The sweep and the
 * push change two; their third is the game's in both, there only to make the match surer.
 */
#define TEST_WORDS 3 /* TEST_WORDS in src/patches/camera.ts */
struct test {
  u8 *at;
  u32 words[2][TEST_WORDS]; /* the game's, then ours */
};
/* The sweep's words are filled at the blob's load: with see-through.c, a jump to it. */
static struct test tests[] = {
    /* addiu sp, sp, -0x80; sw ra, 0x3c(sp) / j rf_see_sweep; nop, or jr ra; move v0, zero: no hit */
    {rf_camera_sweep, {{0x27bdff80u, 0xafbf003cu, 0xafbe0038u}, {0x03e00008u, 0x00001021u, 0xafbe0038u}}},
    /* addiu sp, sp, -0xa0; sw ra, 0xc(sp) / jr ra; sw zero, 0(a1): nothing to push out of */
    {rf_camera_push, {{0x27bdff60u, 0xafbf000cu, 0xafb10008u}, {0x03e00008u, 0xaca00000u, 0xafb10008u}}},
    /* addiu sp, sp, -0x20; sw ra, 0xc(sp); sw s1, 8(sp) / lui at, 0xce6e; jr ra; mtc1 at, f0: -1e9 */
    {rf_camera_ground, {{0x27bdffe0u, 0xafbf000cu, 0xafb10008u}, {0x3c01ce6eu, 0x03e00008u, 0x44810000u}}},
};
#define TESTS (sizeof tests / sizeof tests[0])
static int walls_known(void) {
  for (u32 k = 0; k < TESTS; k++)
    if ((u32)tests[k].at <= 1) return 0;
  return 1;
}
#define THROUGH_CHOICES 2 /* off, on */
static u32 through(void) {
  const struct rf_save_data *d = rf_save_data();
  return choice_of(d ? d->camera_through : 0, rf_camera_through, THROUGH_CHOICES);
}
/* A test's words as `on` has them, if they're the other's; whether it wrote them. */
static int set_test(const struct test *t, u32 on) {
  volatile u32 *w = (volatile u32 *)t->at;
  const u32 *from = t->words[!on], *to = t->words[on];
  for (u32 k = 0; k < TEST_WORDS; k++)
    if (w[k] != from[k]) return 0;
  for (u32 k = TEST_WORDS; k-- > 0;) w[k] = to[k];
  return 1;
}
/* see-through.c's: the sweep's answer is kept, to draw through what's in the way. */
__attribute__((weak)) void rf_see_sweep(void);
static void see_walls(void) {
  if (!rf_see_sweep) return;
  tests[0].words[1][0] = 0x08000000u | (((u32)rf_see_sweep & 0x0fffffffu) >> 2);
  tests[0].words[1][1] = 0;
}
static void write_walls(void) {
  if (!walls_known()) return;
  const u32 on = through();
  int wrote = 0;
  for (u32 k = 0; k < TESTS; k++) wrote |= set_test(&tests[k], on);
  if (wrote) flush_code();
}

static float root(float x) {
  float r;
  __asm__("sqrt.s %0, %1" : "=f"(r) : "f"(x));
  return r;
}

static u8 *renderer(void) {
  u8 *r = *rf_camera;
  return rf_in_ram_words(r) ? r : 0;
}

static void write_float(u32 *at, float f) {
  union {
    float f;
    u32 u;
  } word = {f};
  *(volatile u32 *)at = word.u;
}

/* Whether the camera follows a hunter in the House. */
static int in_house(void) {
  const u8 *r = renderer();
  const u8 *h = r ? *(u8 *const *)(r + CAMERA_SUBJECT) : 0;
  return rf_in_ram_words(h) && *(const u16 *)(h + UNIT_AREA) == AREA_HOUSE;
}
static int housed; /* the projection's field of view is the game's own, for the House */

static void apply_projection(void) {
  const u32 ratio = aspect();
  write_float(rf_aspect_factor, aspect_factors[ratio]);
  if (rf_ratio_set) rf_ratio_set(aspect_factors[ratio]);
  write_float(rf_fov_scale, fov_scales[ratio][housed ? 0 : fov()]);
  u8 *r = renderer();
  if (r) *(volatile u32 *)(r + BUILT_FOV) = 0; /* differs from the angle: rebuilt next frame */
}

/* The distance's choice a block was scaled with by this or an earlier load of the blob, and TILTED, or 0. */
static u32 marked(const u32 *b) {
  const u32 m = b[MARK_WORD];
  return (m & 0xffff0000) == MARK && (m & 0xffff & ~TILTED) < CHOICES ? m & 0xffff : 0;
}

static int is_block(const u32 *b) {
  const float angle = *(const float *)b;
  if (!(angle > MIN_FOV && angle < MAX_FOV)) return 0;
  const u32 m = marked(b);
  for (u32 k = 1; k < 8; k++)
    if (b[k] && !(k == MARK_WORD && m) &&
        !((k == KEPT_EYE || k == KEPT_DISTANCE) && (m & TILTED)))
      return 0;
  const float *p = (const float *)(b + 8);
  for (u32 k = 0; k < WORDS; k += PRESET_WORDS) {
    const u32 *w = b + 8 + k;
    if (w[3] || w[5] || w[7] || !(p[k + DISTANCE] > 0.0f) || !(p[k + DISTANCE] < 5000.0f))
      return 0;
  }
  return 1;
}

/* Presets with the camera `s` times as far from what it looks at. */
static void scale(u32 *presets, float s) {
  float *w = (float *)presets;
  for (u32 k = 0; k < WORDS; k += PRESET_WORDS) {
    w[k + EYE] = w[k + LOOK] + (w[k + EYE] - w[k + LOOK]) * s;
    w[k + DISTANCE] *= s;
  }
}

static const u32 *seen;   /* the block last written */
static u32 original[WORDS]; /* its presets as the game had them */
static u32 written[WORDS];  /* and as they were written */
static u32 scaled_with;     /* the distance's choice they were written with */
static u32 tilted_with;     /* the tilt's */
static float pitch;         /* smooth tilt's: the sine of the angle the camera looks down at */
static float pitch_written; /* the one written */
static int pitched;         /* pitch is set */
static int loaded;          /* and the save's looked at */
static float pitch_saved;   /* the one in the save */
static u32 holding;         /* the D-pad button tilting the camera, 0 for none */
static float heading;       /* 1 to look further down, -1 up */
static u32 held1, held2;    /* UP and DOWN the last two frames */
static u32 last_time;       /* µs, at the last frame */

static void save_pitch(void) {
  struct rf_save_data *d = rf_save_data();
  if (!d) return;
  d->camera_pitched = 1;
  d->camera_pitch = (s16)(pitch * 32000.0f);
  pitch_saved = pitch;
}

static int locked(void) {
  const u8 *p = *rf_pad;
  return rf_in_ram_words(p) && p[PAD_LOCK];
}

/* The sine of the angle preset `k` of `presets` looks down at. */
static float pitch_of(const u32 *presets, u32 k) {
  const float *p = (const float *)presets + k * PRESET_WORDS;
  const float up = p[EYE] - p[LOOK];
  return up / root(up * up + p[DISTANCE] * p[DISTANCE]);
}

/* Clamps `pitch` NaN-safely to [lowest, HIGHEST] for `usual` scaled by `s`. */
static float clamp_pitch(float p, const float *usual, float s) {
  const float look = usual[LOOK], up = usual[EYE] - look;
  const float r = root(up * up + usual[DISTANCE] * usual[DISTANCE]) * s;
  float lowest = r > 0.0f ? (FLOOR - look) / r : LOWEST;
  if (!(lowest >= LOWEST)) lowest = LOWEST;
  if (lowest > HIGHEST) lowest = HIGHEST;
  if (!(p >= lowest)) p = lowest;
  if (!(p <= HIGHEST)) p = HIGHEST;
  return p;
}

/* The pitch of D-pad step `l` (the usual one past the steps), at distance scale `s`. */
static float level_pitch(u32 l, float s) {
  return clamp_pitch(pitch_of(original, l < LEVELS ? level_presets[l] : USUAL),
                     (const float *)original + USUAL * PRESET_WORDS, s);
}

/* Every preset of `presets` (the game's, scaled) as preset 1, at the pitch, kept in range. */
static void tilt_all(u32 *presets, const float *usual, float s) {
  const float look = usual[LOOK], up = usual[EYE] - look;
  const float r = root(up * up + usual[DISTANCE] * usual[DISTANCE]) * s;
  pitch = clamp_pitch(pitch, usual, s);
  float cos2 = 1.0f - pitch * pitch;
  if (cos2 < 0.0f) cos2 = 0.0f;
  const u32 *keep = (const u32 *)usual;
  for (u32 k = 0; k < WORDS; k += PRESET_WORDS) {
    float *w = (float *)(presets + k);
    for (u32 i = 0; i < PRESET_WORDS; i++) presets[k + i] = keep[i];
    w[EYE] = look + r * pitch;
    w[DISTANCE] = r * root(cos2);
  }
}

static void follow(u8 *ctrl) {
  write_walls();
  u8 *r = renderer();
  if (!r) return;
  if (in_house() != housed) {
    housed = !housed;
    apply_projection();
  }
  u32 *b = *(u32 **)(r + BLOCK);
  if (!rf_in_ram_words(b)) return;
  u32 *presets = b + 8;
  const u32 now = distance(), smooth = tilt();
  int changed = b != seen;
  for (u32 k = 0; !changed && k < WORDS; k++) changed = presets[k] != written[k];
  if (changed) {
    if (!is_block(b)) return;
    if (b != seen) {
      /* New to this load of the blob: an earlier load may have written it. */
      for (u32 k = 0; k < WORDS; k++) original[k] = presets[k];
      const u32 before = marked(b);
      if (before & TILTED) {
        if (!pitched) {
          pitch = pitch_of(presets, USUAL); /* as an earlier load left it, unless the save has one */
          pitched = 1;
        }
        /*
         * Every preset is the tilted camera: the save's copy if it's this block's (preset 1
         * agrees with what the block kept), else preset 1 as kept and the EBOOT's others,
         * exact again once the game loads the block again.
         */
        const struct rf_save_data *d = rf_save_data();
        const u32 *usual = presets + USUAL * PRESET_WORDS;
        const u32 *copy = d ? d->camera_presets + USUAL * PRESET_WORDS : 0;
        if (copy && d->camera_block == (u32)b && copy[EYE] == b[KEPT_EYE] &&
            copy[DISTANCE] == b[KEPT_DISTANCE] && copy[LOOK] == usual[LOOK]) {
          for (u32 k = 0; k < WORDS; k++) original[k] = d->camera_presets[k];
        } else {
          for (u32 k = 0; k < WORDS; k++) ((float *)original)[k] = game_presets[k];
          for (u32 i = 0; i < PRESET_WORDS; i++) original[USUAL * PRESET_WORDS + i] = usual[i];
          original[USUAL * PRESET_WORDS + EYE] = b[KEPT_EYE];
          original[USUAL * PRESET_WORDS + DISTANCE] = b[KEPT_DISTANCE];
        }
      } else if (before) {
        scale(original, 1.0f / distance_scales[before]);
      }
      seen = b;
    } else {
      /* The game wrote to it (all of it, loading it again, or a few words): what it wrote is its own. */
      for (u32 k = 0; k < WORDS; k++)
        if (presets[k] != written[k]) original[k] = presets[k];
    }
  }

  /*
   * Smooth tilt: the game's step is the input. A step of one, just after a press of the
   * button, tilts the camera that way for a frame, and on while the button is held and
   * the game keeps the buttons.
   */
  const u32 time = sceKernelGetSystemTimeLow();
  u32 elapsed = time - last_time;
  last_time = time;
  if (elapsed > LONGEST_FRAME) elapsed = FRAME;
  const u32 buttons = ctrl ? *(const u32 *)(ctrl + CTRL_BUTTONS) & (RF_BUTTON_UP | RF_BUTTON_DOWN) : 0;
  const u32 pressed = (buttons & ~held1) | (held1 & ~held2); /* this frame or the last */
  held2 = held1;
  held1 = buttons;
  if (smooth) {
    u32 *level = (u32 *)(r + (u32)rf_camera_level - 1);
    const u32 l = *level;
    const float *usual = (const float *)original + USUAL * PRESET_WORDS;
    if (!loaded) {
      const struct rf_save_data *d = rf_save_data();
      if (d && d->camera_pitched) {
        pitch = pitch_saved = clamp_pitch((float)d->camera_pitch / 32000.0f, usual, distance_scales[now]);
      } else if (!pitched) {
        /* From the step the game is on, so the camera doesn't move. */
        pitch = level_pitch(l, distance_scales[now]);
      }
      pitched = 1;
      loaded = d != 0;
    }
    const int lock = locked();
    int stepped = 0;
    if (l < LEVELS && l != MIDDLE) {
      if ((l == MIDDLE - 1 || l == MIDDLE + 1) && (pressed == RF_BUTTON_UP || pressed == RF_BUTTON_DOWN) && !lock) {
        holding = buttons & pressed; /* 0 for a tap already let go: it still tilts a frame */
        heading = l < MIDDLE ? 1.0f : -1.0f;
        stepped = 1;
      }
      *level = MIDDLE;
    }
    if (holding && (!(buttons & holding) || lock)) holding = 0;
    if (holding || stepped) {
      float cos2 = 1.0f - pitch * pitch;
      if (cos2 < 0.0f) cos2 = 0.0f;
      pitch = clamp_pitch(pitch + heading * tilt_rates[smooth] * (float)(s32)elapsed * root(cos2),
                          usual, distance_scales[now]);
    }
    if (!holding && pitch != pitch_saved) save_pitch();
  } else {
    holding = 0;
  }

  if (!changed && now == scaled_with && smooth == tilted_with && (!smooth || pitch == pitch_written))
    return;
  for (u32 k = 0; k < WORDS; k++) written[k] = original[k];
  if (now) scale(written, distance_scales[now]);
  if (smooth) {
    tilt_all(written, (const float *)original + USUAL * PRESET_WORDS, distance_scales[now]);
    b[KEPT_EYE] = original[USUAL * PRESET_WORDS + EYE];
    b[KEPT_DISTANCE] = original[USUAL * PRESET_WORDS + DISTANCE];
    struct rf_save_data *d = rf_save_data();
    if (d && (changed || smooth != tilted_with || d->camera_block != (u32)b)) {
      d->camera_block = (u32)b;
      for (u32 k = 0; k < WORDS; k++) d->camera_presets[k] = original[k];
    }
  } else {
    b[KEPT_EYE] = b[KEPT_DISTANCE] = 0;
  }
  for (u32 k = 0; k < WORDS; k++) presets[k] = written[k];
  b[MARK_WORD] = now || smooth ? MARK | now | (smooth ? TILTED : 0) : 0;
  scaled_with = now;
  tilted_with = smooth;
  pitch_written = pitch;
}

/* --- The settings, in Whetstone's START menu entry (menu.c), when the disc has it. --- */

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

/* The menu's order of the ratios, narrow to wide past 4:3, and their names in it. */
static const u8 menu_order[RATIOS] = {0, 1, 2, 3, 6, 7, 8, 4, 5};
static const char *const aspect_names[RATIOS] = {"16:9", "16:10", "3:2",  "4:3", "18:9",
                                                 "19.5:9", "20:9", "21:9", "32:9"};
static const char *const fov_names[CHOICES] = {"NORMAL", "WIDE", "WIDER", "WIDEST"};
static const char *const distance_names[CHOICES] = {"NORMAL", "FAR", "FARTHER", "FARTHEST"};
static const char *const tilt_names[CHOICES] = {"STEPS", "SLOW", "SMOOTH", "FAST"};
static const char *const start_names[LEVELS] = {"OVERHEAD", "HIGH", "RAISED", "LEVEL", "LOW"};
static const char *const through_names[THROUGH_CHOICES] = {"OFF", "ON"};

static u32 aspect_in_menu(void) {
  const u32 r = aspect();
  for (u32 k = 0; k < RATIOS; k++)
    if (menu_order[k] == r) return k;
  return 0;
}
static void set_aspect(u32 c) {
  struct rf_save_data *d = rf_save_data();
  if (d && c < RATIOS) d->camera_aspect = (u8)(menu_order[c] + 1);
  apply_projection();
}
static void set_fov(u32 c) {
  struct rf_save_data *d = rf_save_data();
  if (d && c < CHOICES) d->camera_fov = (u8)(c + 1);
  apply_projection();
}
static void set_distance(u32 c) {
  struct rf_save_data *d = rf_save_data();
  if (d && c < CHOICES) d->camera_distance = (u8)(c + 1);
}
static void set_tilt(u32 c) {
  struct rf_save_data *d = rf_save_data();
  if (d && c < CHOICES) d->camera_tilt = (u8)(c + 1);
}
/* The step, for the game to set the camera up on, and the camera there now. */
static void set_start(u32 c) {
  struct rf_save_data *d = rf_save_data();
  if (!d || c >= LEVELS) return;
  d->camera_start = (u8)(c + 1);
  write_start();
  u8 *r = renderer();
  if (!r) return;
  if (!tilt()) {
    *(u32 *)(r + (u32)rf_camera_level - 1) = c;
  } else if (seen) {
    pitch = level_pitch(c, distance_scales[distance()]);
    pitched = 1;
    save_pitch();
  }
}

static void set_through(u32 c) {
  struct rf_save_data *d = rf_save_data();
  if (d && c < THROUGH_CHOICES) d->camera_through = (u8)(c + 1);
  write_walls();
}

static const struct rf_setting aspect_setting = {
    "Screen ratio",
    "The screen the game is\ndrawn for. Set your\nemulator to stretch the\npicture to fill it.",
    aspect_names,
    RATIOS,
    aspect_in_menu,
    set_aspect,
    RF_GROUP_GRAPHICS,
};
static const struct rf_setting fov_setting = {
    "Field of view",
    "How wide the camera sees.\nWIDE, WIDER and WIDEST are\n1.15, 1.25 and 1.4 times\nthe game's own, except in\nyour House.",
    fov_names,
    CHOICES,
    fov,
    set_fov,
    RF_GROUP_CAMERA,
};
static const struct rf_setting distance_setting = {
    "Camera distance",
    "How far back the camera\nsits, at the same angle.\nFAR, FARTHER and FARTHEST\nare 1.15, 1.3 and 1.5\ntimes the game's own.",
    distance_names,
    CHOICES,
    distance,
    set_distance,
    RF_GROUP_CAMERA,
};

static const struct rf_setting tilt_setting = {
    "Camera tilt",
    "How D-pad up and down tilt\nthe camera. STEPS is the\ngame's own five; SLOW,\nSMOOTH and FAST tilt it\nwhile held, 30, 50 and 80\ndegrees a second.",
    tilt_names,
    CHOICES,
    tilt,
    set_tilt,
    RF_GROUP_CAMERA,
};

static const struct rf_setting start_setting = {
    "Starting tilt",
    "Which of the five D-pad\nsteps the camera starts\non in a quest, highest to\nlowest. LEVEL is the\ngame's own.",
    start_names,
    LEVELS,
    start_tilt,
    set_start,
    RF_GROUP_CAMERA,
};

static const struct rf_setting through_setting = {
    "Through walls",
    "ON, the camera stays as\nfar back as anywhere and\ngoes through walls, rock\nand hills. What stands in\nfront of your hunter\nturns see-through.",
    through_names,
    THROUGH_CHOICES,
    through,
    set_through,
    RF_GROUP_CAMERA,
    .kind = RF_ROW_SWITCH,
};

/* ratio.c's HUD at edges, added after the ratio; it shows in the HUD tab. */
extern const struct rf_setting rf_ratio_edges_setting __attribute__((weak));
extern const struct rf_setting rf_ratio_width_setting __attribute__((weak));

/* see-through.c's wall transparency, under Through walls. */
extern const struct rf_setting rf_see_transparency_setting __attribute__((weak));

void rf_camera_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  seen = 0;
  scaled_with = 0;
  tilted_with = 0;
  pitched = loaded = 0;
  pitch_saved = 2.0f; /* none */
  holding = held1 = held2 = 0;
  last_time = sceKernelGetSystemTimeLow() - FRAME;
  housed = in_house();
  apply_projection();
  write_start();
  see_walls();
  write_walls();
  rf_on(RF_HOOK_PAD, follow);
  if (rf_add_setting) {
    rf_add_setting(&aspect_setting);
    if (&rf_ratio_edges_setting) rf_add_setting(&rf_ratio_edges_setting);
    if (&rf_ratio_width_setting) rf_add_setting(&rf_ratio_width_setting);
    rf_add_setting(&fov_setting);
    rf_add_setting(&distance_setting);
    if (tilt_known()) rf_add_setting(&tilt_setting);
    if (start_known()) rf_add_setting(&start_setting);
    if (walls_known()) {
      rf_add_setting(&through_setting);
      if (&rf_see_transparency_setting) rf_add_setting(&rf_see_transparency_setting);
    }
  }
}
