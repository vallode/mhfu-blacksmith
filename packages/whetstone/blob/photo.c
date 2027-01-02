/*
 * Photo mode (the camera.photoMode option, and a setting in Whetstone's START
 * menu entry): in a quest or in town, holding L and R and pressing START stops
 * the game and hands the camera to the player, with the HUD gone; START again puts
 * the camera back where it was and the game goes on. See
 * src/patches/photo.ts, which finds the addresses below on each disc and
 * patches the pause's dimming.
 *
 * The freeze is the game's own pause (in a quest, alone): pause(save)
 * sets the save's pause byte to 1 and stops the sound, and while the byte
 * isn't 0 game_task's frame runs only the HUD's update and the dimming, not
 * the hunters, monsters, camera or clock. The HUD's layers that draw the
 * gauges (and hook 1, so every blob drawing), the map and the item bar skip
 * themselves while paused. Photo mode then writes 2 to the byte: the game
 * still takes it as paused, but the dimming (patched) draws only for 1.
 * Leaving sets it back to 1 and calls the game's unpause, which resumes the
 * sound.
 *
 * The camera: while paused nothing writes the renderer's eye and target, so
 * this writes them (and the copies the view is built from) once a frame on
 * the pad hook, before the frame is drawn, and has the game build the view
 * and projection from them (look(renderer)). Leaving writes back what they
 * were.
 *
 * The stage's ambient effects (EU 0x09A4F060's manager) are updated in the
 * play update, which the pause skips too. The rain is one of them: a texture
 * on a mesh at the camera (type 0xD: its update copies the camera's position
 * to +0x50 and scrolls the texture, which is the rain falling). Frozen, it
 * stays where the camera was. Each frame, once the view is built, photo mode
 * runs the update of each effect of that type and puts its texture's scroll
 * back after, so the rain stays still round the camera it flies; leaving puts
 * back the camera angles the effect keeps, so the game's next update doesn't
 * scroll it by the photo camera's turn. The other ambient effects (animated
 * textures) stay frozen, like the hunters, monsters and their effects.
 *
 * The attacks' effects (a Plesioth's beam) are drawn paused too, but an effect's draw queues a
 * model only while its "drawn" bit is clear, and sets it after unless the game is paused; the
 * effect's update clears it on the models still to show. The pause skips the update, so the
 * bits the last frame's draw set stay and the effects vanish, in the game's own pause as well.
 * Starting in a quest, photo mode runs their update once (a frame on for them), which clears
 * the bits; the paused draws leave them clear, so the effects stay in the photo.
 *
 * Town: lobby_task's play update doesn't look at the pause byte. Its calls
 * that move anything or draw the HUD come through hook 8 (rf_photo_town has
 * what they call), and photo mode skips them, leaving the ones that draw the
 * stage, the hunters, the townsfolk and their effects. The pause is still
 * called, for the sound and for the game's refusal online. Nothing in town
 * turns unpause's 4 into 0, so leaving does.
 *
 * Input: the pad hook gets the buttons before the game. While photo mode is
 * on it holds the game's input lock and clears the buttons and stick it
 * passes on, so the paused HUD sees nothing (it would unpause on × or ○, and
 * open the menu on START); after, it lets the lock go at once but keeps the
 * buttons cleared until every one is up.
 *
 * The panel (SELECT shows and hides it; it opens with photo mode): the game's
 * list window, as Whetstone's settings are drawn (menu.c), a page each for
 * Camera, Scene, Effect and Layout (those with a row on this disc), L and R
 * turning them, the D-pad choosing a row and its value, with the controls' help under it. While it shows the D-pad
 * and L and R are its own; hidden, they turn and zoom the camera as before.
 * In a quest it's drawn from hook 0, which runs while paused; in town in the
 * place of the town HUD's update, which photo mode skips.
 *
 * - Camera: the focal length, in millimetres as a 35 mm camera's of the same
 *   view across (the field of view is the vertical's; the screen is 480 x
 *   272), in a lens's stops; the roll, the projection turned about the
 *   screen's middle once look() has built it (so the culling turns with it);
 *   how fast the camera flies; what it's anchored on, which it turns round
 *   and stays with (photo-anchor.c); and the camera back where it started.
 * - Scene: time stopped, or the game let run one frame in 8, 4 or 2, or every
 *   frame, the camera staying the player's; or one frame on. In a quest a
 *   frame runs by the pause byte being 0 from the pad read until hook 0,
 *   which puts photo mode's 2 back (before the HUD's layers test it, so they
 *   still don't draw), and the camera, which the game's own update moved,
 *   back where the player has it. In town the skipped calls run for the
 *   frame, but for the camera's and the HUD's. Then the hunter shown or
 *   hidden (photo-look.c), and a gesture they make over and over, whatever
 *   Time does (photo-gesture.c).
 * - Effect: a filter, exposure, contrast, highlights, a vignette and grain,
 *   drawn into the scene (photo-look.c).
 * - Layout: letterbox bars, drawn with the effects; the gear card, in a lower
 *   corner of the picture, and its border (photo-card.c).
 *
 * Built with the FPU (single precision only), like camera.c.
 */
/* @fpu */
#include "rf.h"
#include "dyes.h"
/* game_task, its monsters and their species (rf-util.h's), for Anchor; weak: 0 where not found, and
 * the camera anchors on the hunter alone. */
__attribute__((weak)) extern const u8 rf_game_task[];
__attribute__((weak)) extern u8 *const rf_monsters[];
__attribute__((weak)) extern const u8 rf_em_chunks[];
#include "rf-util.h"
#include "captured.h"
#include "rows.h"

/* The HUD's text, windows and fill, the game's list window and its ◀ ▶ (hud-text.ts, menu.ts); weak:
 * 0 where not found, and there's no panel. */
__attribute__((weak)) extern u8 *const rf_printer[];
__attribute__((weak)) extern const u8 rf_print[];
__attribute__((weak)) extern const u8 rf_window[];
__attribute__((weak)) extern const u8 rf_box[];
__attribute__((weak)) extern const u8 rf_arrows[];
__attribute__((weak)) extern const u8 rf_fill[];
/* Where village-ghosts.c's crowd starts in the local hunter's draw, that frame (0: none); weak. */
__attribute__((weak)) extern u32 *rf_ghost_crowd_at;
/* The scene's draw (hook 8's `game`; 1 where not found), where its GE commands go, the global
 * holding the main loop's lists (+4: the frame buffer its swap last cleared, 0 or 1; 1 where not
 * found), and the two frame buffers' VRAM addresses (data). */
extern const u8 rf_photo_scene_draw[];
extern u32 *rf_photo_ge_list[];
extern const u8 rf_photo_lists[]; /* bytes: of a pointer array the compiler takes "over 1" as given */
extern const u32 rf_photo_buffers[2];

/* Found per disc (src/patches/photo.ts). */
extern const u8 rf_pause[];    /* pause(save): the pause byte 1 and the sound stopped, alone */
extern const u8 rf_unpause[];  /* unpause(save): the byte 4 (0 the next frame), the sound on */
extern const u8 rf_no_pause[]; /* noPause(save, 0): 1 where the quest can't pause (the game mode: cleared, or in town) */
extern const u8 rf_look[];     /* look(renderer): the view and projection from the eye and target */
extern u8 *const rf_ambient[]; /* the global holding the stage's ambient effects (rain) */
/* Constants, not addresses, from the effects' update: the list's head in the manager, an
 * effect's next, and its update's slot in its vtable. */
extern const u8 rf_ambient_list[];
extern const u8 rf_ambient_next[];
extern const u8 rf_ambient_slot[];
/* The global holding the attacks' effects' manager, and their update (game_task); weak: 0 where
 * not found, and they vanish while photo mode is on, as in the game's pause. */
__attribute__((weak)) extern u8 *const rf_photo_effects[];
__attribute__((weak)) extern const u8 rf_photo_effects_update[];
/* The scene's particle node's draw (game_sub); weak: 0 where not found, and a hidden hunter's
 * fire and smoke stay drawn. */
__attribute__((weak)) extern const u8 rf_photo_particle_draw[];
/* A constant, not an address: the disc's choice + 1 (an extern's address is never 0). */
extern const u8 rf_photo_mode[];
/* What the town's play update calls that photo mode skips, its frame (tick(town)) first; 0s where
 * not found (src/patches/photo.ts). */
#define TOWN_CALLS 14
extern const void *const rf_photo_town[TOWN_CALLS];
/* Of them, the camera's update and the HUD's (the name tags and one more after it). */
#define TOWN_CAMERA 7
#define TOWN_HUD 11

#define PAUSE RF_SAVE_PAUSE
#define PAUSED RF_PAUSED
#define PHOTO RF_STOPPED
#define UNPAUSING 4

/* The renderer. */
#define FOV 0x0c    /* vertical, radians: the projection is rebuilt when it differs from +0x10 */
#define FOV_BUILT 0x10
#define EYE 0x20    /* vec4s: the camera, then what it looks at */
#define TARGET 0x30
#define VIEW_EYE 0xb40 /* the copies the view is built from */
#define VIEW_TARGET 0xb50

/* Speeds, a frame (the game runs at 30 a second), at full stick or a D-pad button. */
#define TURN 0.055f   /* radians */
#define MOVE 0.02f    /* of the distance, plus: */
#define MOVE_MIN 3.0f /* units (a hunter is about 170 tall) */
#define NEAR_FAR 1.03f
#define ZOOM 1.015f
#define DEAD 28  /* of the stick's 128 */
#define MIN_DISTANCE 25.0f
#define MAX_DISTANCE 5000.0f
#define MAX_UP 0.97f /* the sine of the steepest angle above or below what it looks at */
#define MIN_FOV 0.05f
#define MAX_FOV 1.6f
#define WIDE (480.0f / 272.0f) /* the screen's width over its height */
#define PI 3.14159265f

static u8 *save; /* the players table is at its start */
static u8 *hud;      /* the HUD, as hook 0 last passed it */
static u32 frames;   /* pad hook calls */
static u32 quest_at; /* the frame hook 0 last ran */
static u8 *town;     /* the town, as its frame last got it */
static u32 town_at;  /* the frame its frame last ran */
static int in_town;  /* photo mode started there */
static int listed;   /* the village START menu has Photo mode */

static int on;           /* photo mode */
static int locking;      /* the input lock is ours, until every button is up */
static u32 want;         /* the START menu's Photo mode: frames left to start it in */
static u32 ignored;      /* buttons held when it started, ignored until let go */
static u32 last;         /* the buttons it acted on last frame */
static u32 previous;     /* the buttons last frame, as the pad gave them */
static u32 kept[16];     /* the renderer's eye, target and their copies, as they were */
static float kept_fov;
static float focus[3];   /* what the camera looks at */
static float offset[3];  /* the camera, from there */
static float fov;
static const u8 *anchored; /* the unit it stays with (photo-anchor.c), or 0: the camera is free */
static float start_focus[3], start_offset[3], start_fov;

/* The panel's settings. The looks and the speed stay from one photo to the next. */
static struct {
  s8 filter, exposure, contrast, highlights, vignette, grain, bars, hunter_hidden, card, border;
} looks;
static s8 roll;          /* degrees */
static u8 speed = 1;     /* Slow, Normal, Fast */
static u8 rate;          /* Stopped, 1/8, 1/4, 1/2, Normal */
static u8 panel;         /* shown */
static u8 tab;
#define PAGES 4
static u8 row_at[PAGES]; /* each page's row */
static u32 held;         /* frames the D-pad's direction has been held */
static u32 ticks;        /* frames photo mode has been on */
static u32 step_wanted;  /* Next frame */
static u32 running;      /* the game runs this frame */
static u32 let_run;      /* `frames` when Time last let the game run (rf_photo_held) */
static u32 played_frames; /* the game's frames run in photo mode */
static u32 played_at;     /* played_frames when this photo began */
static u32 scene_seen;   /* the scene's draw comes through hook 8: the looks can be drawn */
static u8 *scene_hunter; /* the hunter the HUD shows */

static u8 *renderer(void) {
  u8 *r = *rf_camera;
  return rf_in_ram_words(r) ? r : 0;
}

static u8 *pad(void) {
  u8 *p = *rf_pad;
  return rf_in_ram_words(p) ? p : 0;
}

static float root(float x) {
  float r;
  __asm__("sqrt.s %0, %1" : "=f"(r) : "f"(x));
  return r;
}

static float length(const float *v) { return root(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]); }

/* (x, y) turned by `a` radians (small: a frame's turn), as cos and sin by their series. */
static void turn(float *x, float *y, float a) {
  const float a2 = a * a;
  const float c = 1.0f - a2 * 0.5f + a2 * a2 * (1.0f / 24.0f), s = a * (1.0f - a2 * (1.0f / 6.0f));
  const float nx = *x * c - *y * s;
  *y = *x * s + *y * c;
  *x = nx;
}

/* The stick's axis as -1 to 1, 0 inside the dead zone. */
static float axis(u8 raw) {
  s32 v = (s32)raw - 128;
  const s32 sign = v < 0 ? -1 : 1;
  v *= sign;
  if (v <= DEAD) return 0.0f;
  float f = (float)(v - DEAD) / (float)(127 - DEAD);
  if (f > 1.0f) f = 1.0f;
  return (float)sign * f;
}

/* sin and cos of `a` (at most a quarter turn), by their series. */
static void sine(float a, float *s, float *c) {
  const float a2 = a * a;
  *s = a * (1.0f - a2 / 6.0f * (1.0f - a2 / 20.0f * (1.0f - a2 / 42.0f)));
  *c = 1.0f - a2 / 2.0f * (1.0f - a2 / 12.0f * (1.0f - a2 / 30.0f * (1.0f - a2 / 56.0f)));
}

/* The focal length, in mm on a 35 mm camera, for a vertical field of view: 18 / tan(across / 2). */
static u32 focal_mm(float v) {
  float s, c;
  sine(v * 0.5f, &s, &c);
  const float t = s / c * WIDE;
  return t > 0.0f ? (u32)(18.0f / t + 0.5f) : 0;
}

/* A lens's stops, and their vertical fields of view: 2 atan(18 / (mm × WIDE)). */
#define STOPS 14
static const u16 stop_mm[STOPS] = {10, 14, 18, 24, 28, 35, 50, 70, 85, 105, 135, 200, 300, 400};
static const float stop_fov[STOPS] = {1.590598f, 1.259290f, 1.031098f, 0.803741f, 0.698689f,
                                      0.567149f, 0.402477f, 0.289392f, 0.238858f, 0.193678f,
                                      0.150825f, 0.101912f, 0.067974f, 0.050989f};

/* The next stop longer (by 1) or shorter (by -1) than the field of view now. */
static float next_stop(s32 by) {
  const u32 mm = focal_mm(fov);
  if (by > 0) {
    for (u32 k = 0; k < STOPS; k++)
      if (stop_mm[k] > mm) return stop_fov[k];
    return stop_fov[STOPS - 1];
  }
  for (u32 k = STOPS; k-- > 0;)
    if (stop_mm[k] < mm) return stop_fov[k];
  return stop_fov[0];
}

/* The roll: the projection's x and y turned about the screen's middle, as pixels. */
static void roll_projection(u8 *r) {
  float s, c;
  sine((float)roll * (PI / 180.0f), &s, &c);
  float *p = (float *)(r + CAMERA_PROJECTION);
  for (u32 i = 0; i < 4; i++) {
    const float x = p[i * 4], y = p[i * 4 + 1];
    p[i * 4] = x * c - y * s / WIDE;
    p[i * 4 + 1] = x * s * WIDE + y * c;
  }
}

/* An ambient effect: its type, and for type 0xD (at the camera) its textures' scroll. */
#define EFFECT_TYPE 0x18
#define AT_CAMERA 0x0d
#define ANGLES 0x60 /* the camera's yaw and pitch, as its last update saw them */
#define SCROLL 0x64 /* to 0x94: the layers' scroll, U and V, and how they ease */
#define SCROLL_WORDS 12
#define MAX_EFFECTS 64
#define KEPT_EFFECTS 8

/* The effects at the camera, and their angles, as they were when photo mode started. */
static u8 *kept_effects[KEPT_EFFECTS];
static u32 kept_angles[KEPT_EFFECTS];
static u32 kept_count;

/* The ambient effects at the camera, `fn` called on each (at most MAX_EFFECTS walked). */
static void at_camera(void (*fn)(u8 *effect)) {
  u8 *manager = *rf_ambient;
  if (!rf_in_ram_words(manager)) return;
  u8 *effect = *(u8 **)(manager + (u32)rf_ambient_list);
  for (int n = 0; n < MAX_EFFECTS && rf_in_ram_words(effect); n++) {
    u8 *next = *(u8 **)(effect + (u32)rf_ambient_next);
    if (*(u32 *)(effect + EFFECT_TYPE) == AT_CAMERA && rf_in_ram_words(*(u8 **)effect)) fn(effect);
    effect = next;
  }
}

static void keep_angles(u8 *effect) {
  if (kept_count >= KEPT_EFFECTS) return;
  kept_effects[kept_count] = effect;
  kept_angles[kept_count++] = *(u32 *)(effect + ANGLES);
}

/* An effect at the camera to the camera, its textures (the rain) as they were. */
static void to_camera(u8 *effect) {
  u8 *vtable = *(u8 **)effect;
  void (*update)(u8 *) = *(void (**)(u8 *))(vtable + (u32)rf_ambient_slot);
  if (!rf_in_ram_words((void *)update)) return;
  u32 *scroll = (u32 *)(effect + SCROLL), keep[SCROLL_WORDS];
  for (int k = 0; k < SCROLL_WORDS; k++) keep[k] = scroll[k];
  update(effect);
  for (int k = 0; k < SCROLL_WORDS; k++) scroll[k] = keep[k];
}

/*
 * Their angles back as the game had them, so its next update doesn't scroll the
 * textures by the photo camera's turn; for the effects still in the list only.
 */
static void put_back_angles(u8 *effect) {
  for (u32 k = 0; k < kept_count; k++) {
    if (kept_effects[k] == effect) *(u32 *)(effect + ANGLES) = kept_angles[k];
  }
}

/* The attacks' effects' update, once, so the models the last frame's draw hid show again. */
static void show_effects(void) {
  if (!rf_photo_effects_update) return; /* found with rf_photo_effects, or neither */
  u8 *manager = *rf_photo_effects;
  if (rf_in_ram_words(manager)) ((void (*)(u8 *))rf_photo_effects_update)(manager);
}

/* The camera, put back where it started: a cut for 60 FPS, which could be too near to tell. */
static void to_start(void) {
  for (u32 k = 0; k < 3; k++) focus[k] = start_focus[k], offset[k] = start_offset[k];
  anchored = 0;
  fov = start_fov;
  if (rf_frames60_cut) rf_frames60_cut();
}

static void write_camera(u8 *r) {
  float *e = (float *)(r + EYE), *t = (float *)(r + TARGET);
  float *ve = (float *)(r + VIEW_EYE), *vt = (float *)(r + VIEW_TARGET);
  for (u32 k = 0; k < 3; k++) {
    e[k] = ve[k] = focus[k] + offset[k];
    t[k] = vt[k] = focus[k];
  }
  *(float *)(r + FOV) = fov;
  /* The projection built again each frame, so the roll turns the one look() makes. */
  *(u32 *)(r + FOV_BUILT) = 0;
  ((void (*)(u8 *))rf_look)(r);
  if (roll) roll_projection(r);
}

static void gesture_over(void);

/* Whether the disc has what the panel draws with. */
static int has_panel(void) { return rf_printer && rf_print && rf_window && rf_box && rf_arrows && rf_fill; }

static void begin(u8 *r, u8 *p, u32 buttons) {
  const int town_now = frames - quest_at > 2;
  /*
   * In a quest, the HUD's own check before it pauses (the quest's state: not once it's cleared).
   * Not in town, where the byte it reads is left from the last quest's end (4 cleared, 7
   * abandoned) and would refuse in every town scene until the save is loaded again; pause()
   * still refuses online.
   */
  if (!town_now && ((u32(*)(u8 *, u32))rf_no_pause)(save, 0)) return;
  ((void (*)(u8 *))rf_pause)(save);
  if (save[PAUSE] != PAUSED) return; /* the game didn't pause: online */
  save[PAUSE] = PHOTO;
  in_town = town_now;
  if (!in_town) show_effects();
  const u32 *words = (const u32 *)(r + EYE);
  for (u32 k = 0; k < 8; k++) kept[k] = words[k];
  words = (const u32 *)(r + VIEW_EYE);
  for (u32 k = 0; k < 8; k++) kept[8 + k] = words[k];
  kept_fov = *(const float *)(r + FOV);
  const float *e = (const float *)(r + VIEW_EYE), *t = (const float *)(r + VIEW_TARGET);
  for (u32 k = 0; k < 3; k++) {
    focus[k] = t[k];
    offset[k] = e[k] - t[k];
  }
  float d = length(offset);
  if (!(d >= MIN_DISTANCE && d <= MAX_DISTANCE)) {
    /* Behind and above what it looks at. */
    offset[0] = 0.0f, offset[1] = 150.0f, offset[2] = 400.0f;
  }
  fov = kept_fov;
  if (!(fov >= MIN_FOV && fov <= MAX_FOV)) fov = 0.8726646f;
  for (u32 k = 0; k < 3; k++) start_focus[k] = focus[k], start_offset[k] = offset[k];
  start_fov = fov;
  anchored = 0;
  kept_count = 0;
  at_camera(keep_angles);
  panel = has_panel();
  played_at = played_frames;
  tab = 0;
  for (u32 p = 0; p < PAGES; p++) row_at[p] = 0;
  roll = 0;
  rate = 0;
  looks.hunter_hidden = 0;
  held = ticks = step_wanted = running = 0;
  let_run = frames - 1;
  gesture_over();
  on = 1;
  ignored = buttons;
  last = 0;
  if (!p[PAD_LOCK]) locking = 1;
}

/*
 * The camera (when there's still a renderer) and the game back as they were. If Time let the
 * game run, where the camera was is stale (the hunter may have moved): the game's own camera
 * update puts it where it should be, so only the field of view goes back.
 */
static void end(u8 *r, u8 *p) {
  on = 0;
  anchored = 0;
  gesture_over();
  if (r) {
    if (rf_frames60_cut) rf_frames60_cut();
    if (played_frames == played_at) {
      u32 *words = (u32 *)(r + EYE);
      for (u32 k = 0; k < 8; k++) words[k] = kept[k];
      words = (u32 *)(r + VIEW_EYE);
      for (u32 k = 0; k < 8; k++) words[k] = kept[8 + k];
    }
    *(float *)(r + FOV) = kept_fov;
    *(u32 *)(r + FOV_BUILT) = 0; /* without the roll */
    ((void (*)(u8 *))rf_look)(r);
  }
  at_camera(put_back_angles);
  /*
   * The input lock back now, as it was when photo mode started (off), not when the buttons
   * are let go: by then the game runs and may have locked them itself. The buttons stay
   * cleared until then, so the START that ended it doesn't reach the game.
   */
  if (p && locking) p[PAD_LOCK] = 0;
  /* Unless the game unpaused by itself; or a frame it ran was its last in the quest. */
  if (save[PAUSE] == PHOTO || (running && !in_town && !save[PAUSE])) {
    save[PAUSE] = PAUSED;
    ((void (*)(u8 *))rf_unpause)(save);
  }
  /* Only game_task turns unpause's 4 into 0. */
  if (save[PAUSE] == UNPAUSING && (in_town || frames - quest_at > 2)) save[PAUSE] = 0;
  running = 0;
}

#include "photo-look.c"
static int has_card(void);
static u32 borders(void);
static s8 step_in(s8 v, s32 by, s32 lo, s32 hi);
#include "photo-gesture.c"
#include "photo-anchor.c"
#include "photo-panel.c"
#include "photo-card.c"

static u32 setting(void);

u32 rf_photo_on(void) { return on != 0; }
u32 rf_photo_held(void) { return on && let_run != frames; }

/* A frame the game ran has moved things, and its own camera: the player's back, with its target. */
static void follow_target(void) {
  anchor_follow();
  u8 *r = renderer();
  if (!r) return;
  write_camera(r);
  at_camera(to_camera);
}

/* The frame the game ran is over: photo mode's 2 back before the HUD's layers test it, and the
 * camera as the player has it. If the game paused or unpaused itself in that frame, the byte is
 * its own: the pad hook ends photo mode. */
static void ran(void) {
  running = 0;
  if (save[PAUSE]) return;
  save[PAUSE] = PHOTO;
  follow_target();
}

static void quest_frame(u8 *arg) {
  hud = arg;
  quest_at = frames;
  if (!on) return;
  if (rf_in_ram_words(arg)) scene_hunter = *(u8 **)(arg + HUD_HUNTER);
  if (running && !in_town) ran();
  if (!in_town && save[PAUSE] == PHOTO) gesture_frame();
  draw_card(arg);
  if (panel) draw_panel(arg);
}

/* The START menus' Photo mode (menu.c's added entries). */
__attribute__((weak)) void rf_add_entry(u32 menu, const struct rf_entry *entry);

static void menu_run(void) { want = 120; }

static const struct rf_entry photo_entry = {
    "Photo mode",
    "Time stops and the camera flies:\nSTART ends it.",
    menu_run,
};

/* The town's calls: its frame noted, and all of them skipped while photo mode is on there. */
static void town_call(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  for (u32 k = 0; k < TOWN_CALLS; k++) {
    if (!rf_photo_town[k] || call->game != rf_photo_town[k]) continue;
    if (!k) {
      town = (u8 *)call->args[0];
      town_at = frames;
    }
    if (k == TOWN_HUD && rf_in_ram_words((void *)call->args[0])) {
      if (on) scene_hunter = *(u8 **)((u8 *)call->args[0] + HUD_HUNTER);
      if (on && in_town) gesture_frame();
      if (on && in_town) draw_card((u8 *)call->args[0]);
      if (on && in_town && panel) draw_panel((u8 *)call->args[0]);
    }
    /* The hunters have moved, as in the frame the camera's update has them. */
    if (on && in_town && running && k == TOWN_CAMERA && anchored) follow_target();
    /* A frame let run: all but the camera's and the HUD's. */
    if (on && in_town && (!running || k == TOWN_CAMERA || k >= TOWN_HUD)) {
      call->handled = 1;
      call->result = 0;
    }
    return;
  }
}

/* Whether photo mode can start: in a quest or in town, with nothing else having the game. */
static int ready(const u8 *r, const u8 *p) {
  if (!r || !p || save[PAUSE] || p[PAD_LOCK]) return 0;
  if (frames - quest_at <= 2) return rf_in_ram_words(hud) && !hud[HUD_MENU_OPEN];
  return frames - town_at <= 2 && rf_in_ram_words(town) && *(const s32 *)town == TOWN_FREE;
}

static void pad_hook(u8 *ctrl) {
  frames++;
  if (in_town) running = 0; /* the town's calls ran, or didn't */
  /*
   * The village's START menu pauses the game as it opens and unpauses as it closes, which
   * leaves the byte at 4 for game_task to clear, and the town never runs it. Cleared here, as
   * game_task would the next frame, so photo mode (the menu's entry or the chord) and anything
   * else that tests the byte sees the game running. Not in a quest, which has game_task.
   */
  if (!on && save[PAUSE] == UNPAUSING && frames - quest_at > 2 && frames - town_at <= 2) {
    save[PAUSE] = 0;
  }
  /* Once every feature has started, so the village's Save game keeps the top row. */
  if (!listed) {
    listed = 1;
    if (rf_add_entry && rf_photo_town[0]) rf_add_entry(RF_MENU_VILLAGE, &photo_entry);
  }
  if (!ctrl) return;
  u32 *buttons = (u32 *)(ctrl + CTRL_BUTTONS);
  const u32 now = *buttons;
  u8 *r = renderer(), *p = pad();
  if (on) {
    /* A quest frame let run that hook 0 hasn't stopped yet: it will, unless the quest is over. */
    const int waiting = running && !in_town && !save[PAUSE] && frames - quest_at <= 2;
    if (!r || !p || (save[PAUSE] != PHOTO && !waiting) || (in_town && frames - town_at > 2) ||
        ((now & ~ignored & ~last) & RF_BUTTON_START)) {
      end(r, p);
    } else {
      fly(ctrl, now);
      write_camera(r);
      /* The rain to the camera just built, whichever of the two hooks runs first. */
      at_camera(to_camera);
      play(r);
    }
  } else if (want) {
    /* From a START menu: when the menu has closed and nothing has the game. */
    want--;
    if (ready(r, p)) {
      want = 0;
      begin(r, p, now);
      if (on) write_camera(r);
    }
  } else if (setting() && (now & (RF_BUTTON_L | RF_BUTTON_R)) == (RF_BUTTON_L | RF_BUTTON_R) && (now & RF_BUTTON_START)) {
    /*
     * L, R and START: START is kept from the game (no menu) whether or not photo mode can
     * start, and it starts on START's press, when nothing has the game.
     */
    if (!(previous & RF_BUTTON_START) && ready(r, p)) {
      begin(r, p, now);
      if (on) write_camera(r);
    }
    *buttons = now & ~RF_BUTTON_START;
  }
  previous = now;
  if (on || locking) {
    if (!on && !now) locking = 0;
    if (p && on) p[PAD_LOCK] = 1;
    *buttons = 0;
    ctrl[CTRL_STICK_X] = ctrl[CTRL_STICK_Y] = 128;
  }
}

/* --- The setting, in Whetstone's START menu entry (menu.c), when the disc has it. --- */

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

#define CHOICES 2
static const char *const names[CHOICES] = {"OFF", "ON"};

static u32 setting(void) {
  const struct rf_save_data *d = rf_save_data();
  const u8 chosen = d ? d->photo_mode : 0;
  return chosen && chosen <= CHOICES ? chosen - 1u : (u32)rf_photo_mode - 1u;
}

static void set(u32 c) {
  struct rf_save_data *d = rf_save_data();
  if (d && c < CHOICES) d->photo_mode = (u8)(c + 1);
}

static const struct rf_setting photo_setting = {
    "Photo mode",
    "Hold L+R, press START:\ntime stops and the\ncamera flies. SELECT shows\nits lens, time and\n"
    "effects; START ends it.",
    names,
    CHOICES,
    setting,
    set,
    RF_GROUP_CAMERA,
    .kind = RF_ROW_SWITCH,
};

void rf_photo_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  hud = 0;
  frames = 0;
  town = 0;
  quest_at = town_at = (u32)-100;
  in_town = 0;
  on = locking = 0;
  gesture = 0;
  actor = 0;
  want = 0;
  last = ignored = previous = 0;
  kept_count = 0;
  rf_on(RF_HOOK_QUEST_FRAME, quest_frame);
  rf_on(RF_HOOK_PAD, pad_hook);
  rf_on(RF_HOOK_MENU, town_call);
  rf_on(RF_HOOK_MENU, scene_call);
  scene_seen = 0;
  scene_hunter = 0;
  if (rf_add_setting) rf_add_setting(&photo_setting);
  if (rf_add_entry) rf_add_entry(RF_MENU_QUEST, &photo_entry);
  listed = 0;
}
