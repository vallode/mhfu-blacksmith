/*
 * The target camera (the camera.target option, and a setting in Whetstone's
 * START menu entry): L turns the camera to face a large monster in the
 * hunter's area from behind the hunter, as the newer games' target camera
 * does, instead of behind where the hunter faces. See
 * src/patches/target-camera.ts, which finds the addresses below on each disc
 * and puts the hook in.
 *
 * The game's follow camera (EU 0x08886E50, the renderer's mode at +0xB0)
 * turns by a yaw at the renderer's +0x150 sub-object: +0x80 the yaw it turns
 * to, +0x82 the yaw it has, both s16, the angle of the camera's eye seen from
 * the hunter (atan2(x, z) in 65536ths of a turn: behind a hunter facing f is
 * f + 0x8000). Every frame, whatever set the yaw to turn to (L's recentre,
 * D-pad left and right, a forced view), it moves the yaw it has a quarter of
 * the way there. That one read of +0x80 goes through the menu hook's stub
 * (RF_HOOK_MENU, a call of its own), which is where this gives its own yaw
 * instead: the game then turns to the monster as smoothly as it turns
 * behind the hunter on L, and nothing of the game's fights it.
 *
 * Buttons, as the camera has them (+0x84 held, +0x86 pressed this frame;
 * the game clears both in menus):
 * - L: face the target, the large monster nearest the middle of the screen
 *   unless one is targeted already. In Tap only a tap does, as the game's L
 *   is one: let go within 10 frames, which is when it turns behind the hunter.
 *   L held (the item bar) leaves the camera where it is, as it does then. With no
 *   large monster standing in the area, L is the game's own. L twice quickly is
 *   the game's L too: behind the hunter (the newer games' double tap).
 * - L held, D-pad left or right: the next large monster to that side,
 *   which the camera turns to.
 * - D-pad left or right alone: the game's turn, and the target camera lets go.
 *
 * Modes: Tap turns the camera to the target once, until it faces it (it
 * follows the target as it turns, then stays put); Follow keeps it facing the
 * target until L twice, the D-pad turns it, or the target leaves the area,
 * falls, is captured or burrows out of sight.
 *
 * The target is marked on screen, on the HUD hook, while the camera has it
 * (and for a moment after, fading): a small reticle, the same size at any
 * distance, chosen with Target mark in the START menu: corner brackets,
 * four ticks pointing in, a dot, a bracket at the monster's feet, or none.
 * The first three sit where the monster stands, raised to the height of its
 * body (the middle of its joints, eased slowly), so they hold still as the
 * monster moves its head and tail; the bracket at its feet sits where it
 * stands. The renderer's view and projection put it on screen as hitboxes.c
 * does.
 *
 * Built with the FPU (single precision only), like camera.c. Floats are
 * never live across a game call: the mark is worked out into `rects` first,
 * then filled.
 */
/* @fpu */
#include "rf.h"
#include "rf-util.h"
#include "captured.h"

/* Found per disc (src/patches/target-camera.ts). */
extern const u8 rf_em_chunks[]; /* game_task's species table */
extern const u8 rf_target_yaw[]; /* the game's read of the yaw (the hook's call): `lh $v0, 0x80($a0)` */
/* A constant, not an address: the disc's MODE_* + 1 (an extern's address is never 0). */
extern const u8 rf_camera_target[];
/* The Hunter's Pact's Cloaked (pact-cloak.c), when the pact is in. */
__attribute__((weak)) int rf_pact_cloaked(const u8 *monster);
u32 sceKernelGetSystemTimeLow(void);

#define MODE_OFF 0
#define MODE_TAP 1
#define MODE_FOLLOW 2
#define MODES 3

/* The renderer. */
#define FOLLOW 0x150  /* the follow camera's yaw sub-object */
#define TURN_TO 0x80  /* s16: the yaw the camera turns to */
#define YAW 0x82      /* s16: the yaw it has */
#define HELD 0x84     /* u16: the camera's buttons, held */
#define PRESSED 0x86  /* and pressed this frame */

/* The hunter, in game_task's own test of L (EU 0x09A6EDA4), which turns the camera behind them. */
#define LET_GO 0x488      /* u32: the buttons let go this frame */
#define L_FRAMES 0x61c    /* u32: how long L was held */
#define TAP_FRAMES 10     /* a tap's are fewer */

/* A monster. */
#define SUNK 10.0f /* a monster with no joint this far above its place is underground */
/*
 * How far its highest joint can be under the surface with some of it still showing: a Cephadrome's
 * is up to 110 down as it swims, 400 and more once it dives; Diablos's 430 to 1000.
 */
#define FIN 250.0f

#define DOUBLE_TAP 400000 /* µs between L presses for the game's L */
#define SIDES (RF_BUTTON_LEFT | RF_BUTTON_RIGHT)
/* Pressed with L down, it's no tap: the item bar, a window. For a gunner, choosing ammo too. */
#define OTHERS (RF_BUTTON_SQUARE | RF_BUTTON_CIRCLE | RF_BUTTON_START | RF_BUTTON_SELECT)
#define AMMO (RF_BUTTON_TRIANGLE | RF_BUTTON_CROSS)
#define SWING_TIME 3000000 /* µs a tap's turn lasts at most */
#define FACING 0x100      /* a tap's turn ends this close (1.4°) */
#define IN_FRONT 0x800    /* the camera faces a monster this close to its middle (11°) */
#define NEAREST 40.0f     /* closer than this, the direction isn't worked out again */
#define TURN 65536.0f / 6.2831853f

#define MARK_OFF 0
#define MARK_BRACKETS 1 /* a save from before the shapes has 2, ON: the brackets */
#define MARK_TICKS 2
#define MARK_DOT 3
#define MARK_GROUND 4
#define MARKS 5

static u32 mode(void) {
  const struct rf_save_data *d = rf_save_data();
  u32 chosen = d ? d->camera_target : 0;
  return chosen && chosen <= MODES ? chosen - 1 : (u32)rf_camera_target - 1;
}

/* The mark: as chosen in game, else the brackets. */
static u32 mark(void) {
  const struct rf_save_data *d = rf_save_data();
  u32 chosen = d ? d->camera_mark : 0;
  return chosen && chosen <= MARKS ? chosen - 1 : MARK_BRACKETS;
}

static float absf(float x) { return x < 0 ? -x : x; }

/* atan2(y, x) in radians, to about 0.005. */
static float arctan2(float y, float x) {
  const float ax = absf(x), ay = absf(y);
  if (ax == 0.0f && ay == 0.0f) return 0.0f;
  const float a = ax < ay ? ax / ay : ay / ax;
  const float s = a * a;
  float r = ((-0.0464964749f * s + 0.15931422f) * s - 0.327622764f) * s * a + a;
  if (ay > ax) r = 1.57079637f - r;
  if (x < 0) r = 3.14159274f - r;
  return y < 0 ? -r : r;
}

/* The yaw that looks at `monster` past `hunter`: the angle from the monster to the hunter. */
static int yaw_to(const u8 *hunter, const u8 *monster, s16 *yaw) {
  const float *h = (const float *)(hunter + UNIT_PLACE);
  const float *m = (const float *)(monster + UNIT_PLACE);
  const float x = h[0] - m[0], z = h[2] - m[2];
  if (x * x + z * z < NEAREST * NEAREST) return 0;
  *yaw = (s16)(s32)(arctan2(x, z) * TURN);
  return 1;
}

static float joint_y(const u8 *joints, u32 k) {
  return ((const float *)(joints + k * JOINT_BYTES + JOINT_MATRIX))[13];
}

/*
 * Whether it has burrowed out of sight: none of its joints is above the ground. Most burrowers
 * (Daimyo Hermitaur, Blangonga, Basarios, Akantor) keep their place at ground level and sink in
 * their motions. Diablos digs so too, then travels as swimmers do, its place itself under the
 * surface: 1000 down, all of it hidden, where a Cephadrome at 450 still shows its fin and a
 * Plesioth its back. One hanging from a ceiling (Khezu, Shogun Ceanataur) is below its place too,
 * but in the air.
 */
static int burrowed(const u8 *m) {
  const u32 posture = m[MONSTER_POSTURE];
  if (posture == POSTURE_AIR) return 0;
  const u8 *joints;
  const u32 count = rf_monster_joints(m, &joints);
  const float hidden = posture == POSTURE_UNDER ? *(const float *)(m + MONSTER_SURFACE) - FIN
                                                : ((const float *)(m + UNIT_PLACE))[1] + SUNK;
  for (u32 k = 0; k < count; k++) {
    if (joint_y(joints, k) > hidden) return 0;
  }
  return count != 0;
}

static u8 *monster(u32 slot, const u8 *hunter) {
  u8 *manager = *rf_monsters;
  if (!rf_in_ram_words(manager)) return 0;
  u8 *m = *(u8 **)(manager + MANAGER_MONSTERS + slot * 4);
  if (!rf_in_ram_words(m)) return 0;
  const u32 em = m[UNIT_TYPE];
  if (!rf_em_is_large(rf_em_chunks, em)) return 0;
  if (!(m[UNIT_FLAGS] & 1) || *(const u16 *)(m + UNIT_AREA) != *(const u16 *)(hunter + UNIT_AREA)) return 0;
  /* Cloaked by the Hunter's Pact (pact-cloak.c): the camera can't find it. */
  if (rf_pact_cloaked && rf_pact_cloaked(m)) return 0;
  return *(const s16 *)(m + UNIT_HP) > 0 && !captured(m) && !burrowed(m) ? m : 0;
}

#define NONE 0xff
#define SPOILED 0xfe /* L is down, but isn't to turn the camera, not even as the game's own */
#define SECOND 0xfd  /* L is down again soon after a tap: the game's own, unless it's spoiled */
static u32 state;  /* MODE_OFF: the game's camera, else what the target's for */
static u32 target; /* its manager slot, or NONE */
static const u8 *targeted; /* and the monster in it */
static int current;        /* since L went down: `target` was turned to then, or chosen since */
static u32 pressed_at;     /* µs, at the last L */
static int aimed;          /* that L turned to a target */
static u32 tapped;         /* Tap: the slot to turn to if L, now down, is a tap; SPOILED, SECOND or NONE */
static s16 rest;           /* the yaw the camera turned to while L was down */
static u32 swing_from;     /* µs, when a tap's turn began */
static s16 want;           /* the yaw to the target */
static u32 marked_until;   /* µs: the mark shows until then */
#define LINGER 600000      /* µs the mark stays, fading, once the camera lets go */

/*
 * The large monster to turn to from yaw `from`: `side` 0 the one nearest it,
 * 1 the next one to the right (the yaw going down), -1 to the left, but `skip`.
 */
static u32 pick(const u8 *hunter, s16 from, int side, u32 skip) {
  u32 best = NONE, best_by = 0x20000;
  for (u32 slot = 0; slot < MANAGER_SLOTS; slot++) {
    const u8 *m = monster(slot, hunter);
    s16 yaw;
    if (!m || !yaw_to(hunter, m, &yaw)) continue;
    const s16 delta = (s16)(yaw - from);
    u32 by;
    if (side == 0) {
      by = (u32)(delta < 0 ? -delta : delta);
    } else {
      if (slot == skip) continue;
      by = (u16)(side > 0 ? -delta : delta); /* how far round that way, 0 to a whole turn */
    }
    if (by < best_by) {
      best_by = by;
      best = slot;
    }
  }
  return best;
}

/* The buttons that make L no tap. */
static u32 others(const u8 *hunter) {
  const u32 class = hunter[UNIT_TYPE];
  const int gunner = class == HBG || class == LBG || class == BOW;
  return gunner ? OTHERS | AMMO : OTHERS;
}

/* The camera is the game's again, and nothing's left of the target or of a tap. */
static void let_go(void) {
  state = MODE_OFF;
  current = 0;
  tapped = NONE;
}

/* Turns to the monster in `slot`, if it's still there. */
static void aim(u32 slot, const u8 *hunter, s16 has, u32 now, u32 how) {
  const u8 *m = monster(slot, hunter);
  if (!m) {
    let_go();
    return;
  }
  target = slot;
  targeted = m;
  state = how;
  current = 1;
  swing_from = now;
  want = has; /* until yaw_to finds its own: not while it stands on the hunter */
}

static void yaw(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->game != rf_target_yaw) return;
  u8 *r = *rf_camera;
  u8 *follow = (u8 *)call->args[0];
  const u32 how = mode();
  if (!rf_in_ram_words(r) || follow != r + FOLLOW || how == MODE_OFF || how >= MODES ||
      !rf_game_task_loaded()) {
    let_go();
    return;
  }
  const u8 *hunter = *(u8 **)(r + CAMERA_SUBJECT);
  if (!rf_in_ram_words(hunter)) {
    let_go();
    return;
  }
  const u32 held = *(const u16 *)(follow + HELD), pressed = *(const u16 *)(follow + PRESSED);
  const s16 has = *(const s16 *)(follow + YAW);
  const u32 now = sceKernelGetSystemTimeLow();

  if (pressed & RF_BUTTON_L) {
    if (aimed && now - pressed_at < DOUBLE_TAP) {
      /* L twice: the game's, behind the hunter. */
      aimed = 0;
      let_go();
      if (how == MODE_TAP) tapped = held & ~pressed & SIDES ? SPOILED : SECOND;
    } else {
      current = state != MODE_OFF && monster(target, hunter) == targeted;
      const u32 slot = current ? target : pick(hunter, has, 0, NONE);
      aimed = slot != NONE && how != MODE_TAP;
      pressed_at = now;
      /* It isn't one while the D-pad turns the camera: the player's turn goes on. */
      tapped = how != MODE_TAP || slot == NONE ? NONE : held & ~pressed & SIDES ? SPOILED : slot;
      if (!aimed) state = MODE_OFF;
      else aim(slot, hunter, has, now, how);
    }
  }
  if ((held & RF_BUTTON_L) && (pressed & SIDES)) {
    /* On from the target, or else from the monster in front of the camera, if there's one. */
    const int kept = current && monster(target, hunter) == targeted;
    u32 faced = kept ? target : pick(hunter, has, 0, NONE);
    s16 from = has, at;
    if (faced != NONE && yaw_to(hunter, monster(faced, hunter), &at)) {
      const s16 off = (s16)(at - has);
      if (kept || (off < IN_FRONT && off > -IN_FRONT)) from = at;
      else faced = NONE;
    }
    u32 slot = pick(hunter, from, pressed & RF_BUTTON_RIGHT ? 1 : -1, faced);
    if (slot == NONE) slot = faced; /* the only one */
    if (slot != NONE) aim(slot, hunter, has, now, how);
    aimed = 0;
    tapped = how == MODE_TAP && slot != NONE ? SPOILED : NONE;
  } else if (pressed & SIDES) {
    let_go(); /* the player turns the camera */
  }
  if (held & RF_BUTTON_L) {
    if (tapped != NONE && (pressed & others(hunter))) tapped = SPOILED;
    rest = *(const s16 *)(follow + TURN_TO);
  } else if (tapped != NONE && (*(const u32 *)(hunter + LET_GO) & RF_BUTTON_L)) {
    const u32 slot = tapped;
    tapped = NONE;
    if (slot != SECOND && *(const u32 *)(hunter + L_FRAMES) < TAP_FRAMES) {
      /* The game has just turned to behind the hunter: to the monster, or not at all. */
      if (slot != SPOILED) {
        aimed = 1;
        aim(slot, hunter, has, now, how);
      } else if (!(held & SIDES)) {
        *(s16 *)(follow + TURN_TO) = rest;
        call->result = rest;
        call->handled = 1;
      }
    }
  }
  if (state == MODE_OFF) return;

  const u8 *m = monster(target, hunter);
  if (!m || m != targeted) {
    let_go();
    return;
  }
  yaw_to(hunter, m, &want);
  /* Not while L and the D-pad that chose it are still held: the game would turn on past it. */
  if (state == MODE_TAP && !((held & RF_BUTTON_L) && (held & SIDES))) {
    const s16 left = (s16)(want - has);
    if ((left < FACING && left > -FACING) || now - swing_from > SWING_TIME) state = MODE_OFF;
  }
  marked_until = now + LINGER;
  *(s16 *)(follow + TURN_TO) = want;
  call->result = want;
  call->handled = 1;
}

/* --- The mark (the HUD hook). --- */

#define WIDTH 480.0f
#define HEIGHT 272.0f
#define NEAR_W 20.0f
#define MAX_RECTS 8
#define RETICLE 10   /* half the reticle's side, in pixels */
#define ARM 6        /* each corner's arms */
#define BAR 2        /* and how thick */
#define TICK 5       /* each tick's length, pointing in from the reticle's side */
#define DOT 2        /* half the dot's side */
#define FEET 13      /* half the bracket at the feet's width */
#define FOOT 5       /* its ends' height, above its bar */
#define LIFT_EASE 0.04f /* a frame, how far the mark's height moves to the body's */

static struct {
  s16 x, y, w, h;
} rects[MAX_RECTS];
static u32 rect_count;

static void rect(s32 x, s32 y, s32 w, s32 h) {
  if (x < 0) w += x, x = 0;
  if (y < 0) h += y, y = 0;
  if (x + w > (s32)WIDTH) w = (s32)WIDTH - x;
  if (y + h > (s32)HEIGHT) h = (s32)HEIGHT - y;
  if (w <= 0 || h <= 0 || rect_count >= MAX_RECTS) return;
  rects[rect_count].x = (s16)x;
  rects[rect_count].y = (s16)y;
  rects[rect_count].w = (s16)w;
  rects[rect_count].h = (s16)h;
  rect_count++;
}

/* A world point on screen; 0 when it's behind the near plane. */
static int project(const u8 *renderer, const float *p, float *sx, float *sy) {
  const float *v = (const float *)(renderer + CAMERA_VIEW), *m = (const float *)(renderer + CAMERA_PROJECTION);
  const float x = p[0] * v[0] + p[1] * v[4] + p[2] * v[8] + v[12];
  const float y = p[0] * v[1] + p[1] * v[5] + p[2] * v[9] + v[13];
  const float z = p[0] * v[2] + p[1] * v[6] + p[2] * v[10] + v[14];
  const float cx = x * m[0] + y * m[4] + z * m[8] + m[12];
  const float cy = x * m[1] + y * m[5] + z * m[9] + m[13];
  const float w = x * m[3] + y * m[7] + z * m[11] + m[15];
  if (!(w > NEAR_W)) return 0;
  *sx = WIDTH * 0.5f * (1.0f + cx / w);
  *sy = HEIGHT * 0.5f * (1.0f - cy / w);
  return 1;
}

/*
 * The height of the monster's body above where it stands: the middle of its
 * joints' heights, eased slowly so the mark holds still while it moves its
 * head, tail and legs. A new target starts at its height then.
 */
static const u8 *lifted;
static u32 lifted_at;
static float lift;

static float body_height(const u8 *m, u32 now) {
  const u8 *joints;
  const u32 count = rf_monster_joints(m, &joints);
  const float ground = ((const float *)(m + UNIT_PLACE))[1];
  float height = lift;
  if (count) {
    float sum = 0;
    for (u32 k = 0; k < count; k++) sum += joint_y(joints, k);
    height = sum / (float)count - ground;
    if (height < 0) height = 0;
  }
  if (m != lifted || now - lifted_at > 200000) lift = height;
  else lift += (height - lift) * LIFT_EASE;
  lifted = m;
  lifted_at = now;
  return lift;
}

static s32 reticle_x, reticle_y; /* its middle */

/* The chosen mark, the same size whatever the distance, at the monster's body or its feet. */
static int reticle(const u8 *renderer, const u8 *m, u32 now, u32 shape) {
  const float *at = (const float *)(m + UNIT_PLACE);
  const float p[3] = {at[0], at[1] + (shape == MARK_GROUND ? 0 : body_height(m, now)), at[2]};
  float fx, fy;
  if (!project(renderer, p, &fx, &fy)) return 0;
  const s32 x = (s32)(fx + 0.5f), y = (s32)(fy + 0.5f);
  const s32 l = x - RETICLE, t = y - RETICLE, r = x + RETICLE, b = y + RETICLE;
  rect_count = 0;
  if (shape == MARK_TICKS) {
    rect(x - BAR / 2, t, BAR, TICK), rect(x - BAR / 2, b - TICK, BAR, TICK);
    rect(l, y - BAR / 2, TICK, BAR), rect(r - TICK, y - BAR / 2, TICK, BAR);
  } else if (shape == MARK_DOT) {
    rect(x - DOT, y - DOT, 2 * DOT, 2 * DOT);
  } else if (shape == MARK_GROUND) {
    /* ⌊ ⌋, its bar on the ground under the monster. */
    rect(x - FEET, y - FOOT, BAR, FOOT), rect(x - FEET, y, ARM + 1, BAR);
    rect(x + FEET - BAR, y - FOOT, BAR, FOOT), rect(x + FEET - ARM - 1, y, ARM + 1, BAR);
  } else {
    rect(l, t, ARM, BAR), rect(l, t + BAR, BAR, ARM - BAR);
    rect(r - ARM, t, ARM, BAR), rect(r - BAR, t + BAR, BAR, ARM - BAR);
    rect(l, b - BAR, ARM, BAR), rect(l, b - ARM, BAR, ARM - BAR);
    rect(r - ARM, b - BAR, ARM, BAR), rect(r - BAR, b - ARM, BAR, ARM - BAR);
  }
  reticle_x = x;
  reticle_y = y;
  return 1;
}

static void draw(u8 *hud) {
  const u32 shape = mark();
  if (shape == MARK_OFF || !rf_game_task_loaded()) return;
  const u32 now = sceKernelGetSystemTimeLow();
  const s32 left = (s32)(marked_until - now);
  if (left <= 0 || left > LINGER) return;
  u8 *renderer = *rf_camera;
  const u8 *hunter = *(u8 **)(hud + HUD_HUNTER);
  if (!rf_in_ram_words(renderer) || !rf_in_ram_words(hunter) || target == NONE) return;
  const u8 *m = monster(target, hunter);
  if (!m || m != targeted || !reticle(renderer, m, now, shape)) return;
  /* Full while the camera has it, then fading. */
  const u32 alpha = state != MODE_OFF ? 0xc0 : (u32)(0xc0 * (u32)left / LINGER);
  /* On another screen ratio, its shape is kept about its own middle: it stays on the body. */
  if (rf_ratio_about) rf_ratio_about(reticle_x, reticle_y);
  for (u32 k = 0; k < rect_count; k++) {
    rf_call9(rf_fill, (u32)hud, (u32)rects[k].x, (u32)rects[k].y, (u32)rects[k].w,
             (u32)rects[k].h, 0xff, 0xb0, 0x20, alpha);
  }
  if (rf_ratio_done) rf_ratio_done();
}

/* --- The settings, in Whetstone's START menu entry (menu.c), when the disc has it. --- */

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

static const char *const names[MODES] = {"OFF", "TAP", "FOLLOW"};

static void set(u32 c) {
  struct rf_save_data *d = rf_save_data();
  if (d && c < MODES) d->camera_target = (u8)(c + 1);
  let_go();
}

static const char *const mark_names[MARKS] = {"OFF", "BRACKETS", "TICKS", "DOT", "GROUND"};

static void set_mark(u32 c) {
  struct rf_save_data *d = rf_save_data();
  if (d && c < MARKS) d->camera_mark = (u8)(c + 1);
}

static const struct rf_setting mark_setting = {
    "Target mark",
    "Mark the monster the target\ncamera turns to: corner\nbrackets, ticks, a dot, or\na bracket at its feet.",
    mark_names,
    MARKS,
    mark,
    set_mark,
    RF_GROUP_CAMERA,
};

static const struct rf_setting setting = {
    "Target camera",
    "Tap L: the camera turns to\nthe large monster nearest\nthe middle; twice, behind\nyou. Hold L, D-pad left or\nright: the next one. FOLLOW\nkeeps the monster in view.",
    names,
    MODES,
    mode,
    set,
    RF_GROUP_CAMERA,
};

void rf_target_camera_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  let_go();
  target = NONE;
  targeted = 0;
  aimed = 0;
  marked_until = 0;
  lifted = 0;
  rf_on(RF_HOOK_MENU, yaw);
  rf_on(RF_HOOK_HUD, draw);
  if (rf_add_setting) {
    rf_add_setting(&setting);
    rf_add_setting(&mark_setting);
  }
}
