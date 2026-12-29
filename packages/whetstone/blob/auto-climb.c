/* @fpu: how far the hunter got is worked out in floats, every frame in a quest */
/*
 * Climb by running (hunter.autoClimb): a hunter who runs into a ledge, ivy or
 * a vine climbs it, as pressing ○ there does. src/patches/auto-climb.ts says
 * what the game does. The START menu's Whetstone window sets it: OFF is the
 * game's own climbing, ○'s holding on as well; DASH leaves out a plain run.
 *
 * The pad's code for a hunter with the weapon away ends its ○ part with a
 * call that has the hunter in $a0, every frame they are free to act; that call is hook 8's
 * (rf_auto_climb_site). Before it runs, a hunter who is running or dashing the
 * way they face, but for some frames (STUCK) has got nowhere or had a wall in
 * front of them, which can turn them aside at a run, is up against something:
 * the game's own climb (rf_auto_climb, ○'s) is called, which looks for ivy, then
 * a ledge ahead, and starts climbing it, or does nothing at a plain wall.
 *
 * A leap at a high ledge can fall short and land where it started. Held into
 * it, the hunter would leap for ever, so a climb that came back to where it
 * started isn't followed by another while the stick stays held that way,
 * whether it was this one's or ○'s (which starts before this call, in the same
 * frame). That also keeps one who drops off ivy, the stick held again before
 * they land, from catching hold of it. Letting go of the stick, turning, or
 * getting somewhere else lets the next one go.
 *
 * The wall's contact bits (HUNTER_CONTACT) aren't the whole test: some ledges
 * stop the hunter without setting any.
 *
 * On ivy the stick's up and down on the screen climb, whichever way the hunter
 * faces, so one who ran in sideways would hang there, and one who ran at the
 * camera get off again. The way the stick is over as they take hold counts as up
 * until it's let go or turned, or × is pressed: the climb's three asks of its
 * input check (from rf_auto_climb_input on) are answered with up held in the
 * hunter's copy of the pad. The climb over the top (ACTION_CLIMB_HIGH), off ivy
 * or at a high ledge, hangs there for as long as its motion runs, unless up or ○
 * is pressed. It reads the pad itself, before the quest frame, so there the
 * motion is ended.
 */
#include "floor.h"

extern const u8 rf_auto_climb_site[]; /* its call's number: the call after ○'s part */
extern const u8 rf_auto_climb_input[]; /* the first of the input check's calls: INPUT_CALLS in a row */
#define INPUT_CALLS 3
extern const u8 rf_auto_climb[];      /* climb(hunter): ○'s, ivy first, then a ledge ahead */
extern const u8 *const rf_auto_climb_ground[]; /* the global holding the area's collision */
/* Constant, not an address: the disc's mode, + 1. */
extern const u8 rf_auto_climb_mode[];

#define MODE_OFF 0
#define MODE_DASH 1
#define MODE_RUN 2 /* and dash */
#define MODES 3

#define HUNTER_CONTACT 0x278 /* u32: a bit for each 32nd of a turn a wall is touched on */
#define HUNTER_CONTROL 0x410 /* u32 */
#define CONTROL_TAKEN 0x4    /* the pad's code started an action this frame (by EU 0x09A67778: not every one) */
#define HUNTER_BUTTONS 0x480 /* u32: held */
#define HUNTER_STICK_WAY 0x49c /* u16: the way the stick is over, on the screen */
#define MOTION_RUNNING 0xbc /* u16: bit 0, the animator is playing a motion */
/* The stick, on the screen. */
#define STICK_UP 0x100000
#define STICK_DOWN 0x400000
/* HUNTER_STICK: the game's own least for a run, and for a walk, which R makes a dash. */
#define STICK_RUN 0x78
#define STICK_WALK 0x28

#define ACTION_STAND 0
#define ACTION_RUN 1
#define ACTION_DASH 31
/* What the dash turns into with a monster after them, and out of stamina, and back again. */
#define ACTION_FLEE 32
#define ACTION_DASH_TIRED 34
#define ACTION_FLEE_AGAIN 69
#define ACTION_DASH_AGAIN 70
#define ACTION_WALK 73
/* The climb's actions, as they start: the leap, the two climbs it can go on to, and ivy's. */
#define ACTION_LEAP 21
#define ACTION_CLIMB_HIGH 27
#define ACTION_CLIMB 30
#define ACTION_IVY 43
#define ACTION_RUN_ON 36 /* the run after a turn on the spot, or the weapon put away */

/* A run covers about 15 a frame, a dash 24, a tired one 11. Up against a ledge it's 0 to 6. */
#define SLOW 7.0f
/* A wall within about 56 degrees of dead ahead: the bits run up from there one way, down the other. */
#define FRONT 0xf800001fu
/*
 * In a row, 30 frames a second: 4 frames with a wall in front, or 8 slow ones
 * without. A run's own start is slow for 4 (0, 0, 1.4, 4.4), before 7.5 and on.
 */
#define STUCK 8
#define STUCK_SLOW 1
#define STUCK_WALL 2
/* How far the stick may point off a way, to be held that way: 45 degrees. */
#define AHEAD 0x2000
/* The same on the screen, for a way that counts as up: 34 degrees, less than from sideways to down-left. */
#define SAME_WAY 0x1800

#define GRID_EDGE 8.0f /* the game's own margin inside the floor's grid */
#define LOOK 55.0f /* how far ahead the climb looks for a ledge */

/* How far from a climb's start, along the ground and up or down, is another place. */
#define GONE 200.0f
#define GONE_UP 50.0f

static float last_x, last_y, last_z;
static float tried_x, tried_y, tried_z; /* where the last climb started */
static u16 tried_area;
static u16 tried_way; /* the stick's, on the screen: neither the climb nor the camera turns that */
static u8 stuck;
static u8 tried; /* it hasn't got them anywhere yet, the stick held since */
static u8 landed; /* on foot since then: a climb that starts is a new one */
static u8 *climber; /* the hunter whose climb it was */
static u8 inwards;  /* the stick has been held that way since: it's up */
static u8 missed; /* a quest frame has gone by without the call */

/* As chosen in game, else the disc's. */
static u32 mode(void) {
  const struct rf_save_data *d = rf_save_data();
  const u32 chosen = d ? d->auto_climb : 0;
  return chosen && chosen <= MODES ? chosen - 1 : (u32)rf_auto_climb_mode - 1;
}

static int dashing(const u8 *h) {
  const u8 action = h[UNIT_ACTION];
  return action == ACTION_DASH || action == ACTION_FLEE || action == ACTION_DASH_TIRED ||
         action == ACTION_FLEE_AGAIN || action == ACTION_DASH_AGAIN;
}

static int on_foot(const u8 *h) {
  const u8 action = h[UNIT_ACTION];
  return !h[UNIT_ACTION_GROUP] && (action == ACTION_STAND || action == ACTION_WALK ||
                                   action == ACTION_RUN || action == ACTION_RUN_ON ||
                                   dashing(h));
}

/* The stick is over, and `way` within `most` of `to`. */
static int held(const u8 *h, u32 way, u32 to, u32 most) {
  return *(const u16 *)(h + HUNTER_STICK) >= STICK_WALK && (u16)(way - to + most) <= 2 * most;
}

static int running(const u8 *h) {
  if (!on_foot(h) || h[UNIT_ACTION] == ACTION_STAND || h[UNIT_ACTION] == ACTION_WALK) return 0;
  if (*(const u32 *)(h + HUNTER_CONTROL) & CONTROL_TAKEN) return 0;
  if (*(const u32 *)(h + UNIT_MOTION_FLAGS) & ITEM_BARRED) return 0; /* nor would ○ climb */
  if (!dashing(h) && (mode() == MODE_DASH || *(const u16 *)(h + HUNTER_STICK) < STICK_RUN)) return 0;
  return held(h, *(const u16 *)(h + HUNTER_HEADING), *(const u32 *)(h + UNIT_FACING), AHEAD);
}

/*
 * The climb takes a point off the collision's grid for a ledge, and would go
 * through the wall there: whether what it looks at is on it, whichever way.
 */
static int mapped(float x, float z) {
  const u8 *g = *rf_auto_climb_ground;
  if (!rf_in_ram_words(g)) return 0;
  g = *(const u8 *const *)(g + COLLISION_FLOOR);
  if (!rf_in_ram_words(g)) return 0;
  const float w = (float)(s32)(*(const u32 *)(g + CELL_WIDTH) * *(const u32 *)(g + CELLS_X));
  const float d = (float)(s32)(*(const u32 *)(g + CELL_DEPTH) * *(const u32 *)(g + CELLS_Z));
  const float edge = GRID_EDGE + LOOK;
  return x >= edge && z >= edge && x < w - edge && z < d - edge;
}

static int climbing(const u8 *h) {
  const u8 action = h[UNIT_ACTION];
  return !h[UNIT_ACTION_GROUP] && (action == ACTION_LEAP || action == ACTION_CLIMB_HIGH ||
                                   action == ACTION_CLIMB || action == ACTION_IVY);
}

/* A climb has started here, by this or by ○. */
static void climbed(u8 *h) {
  if (!landed || !climbing(h)) return;
  landed = 0;
  climber = h;
  inwards = 1;
  tried = 1;
  tried_area = *(const u16 *)(h + UNIT_AREA);
  tried_way = *(const u16 *)(h + HUNTER_STICK_WAY);
  tried_x = *(const float *)(h + UNIT_X);
  tried_y = *(const float *)(h + UNIT_Y);
  tried_z = *(const float *)(h + UNIT_Z);
}

/*
 * Whether they've let go, turned or got somewhere since the last climb. Only
 * once they've landed, as its leap rises and falls; from then on whatever they
 * do, as the run's stop is an action of its own.
 */
static void since_climb(const u8 *h) {
  if (on_foot(h)) {
    landed = 1;
    inwards = 0;
  }
  if (!landed || !tried) return;
  const float x = *(const float *)(h + UNIT_X) - tried_x, y = *(const float *)(h + UNIT_Y) - tried_y,
              z = *(const float *)(h + UNIT_Z) - tried_z;
  if (!held(h, *(const u16 *)(h + HUNTER_STICK_WAY), tried_way, AHEAD) || *(const u16 *)(h + UNIT_AREA) != tried_area ||
      x * x + z * z > GONE * GONE || y > GONE_UP || y < -GONE_UP)
    tried = 0;
}

/* Whether the stick is still held the way they ran in, and so is up. Once it isn't, or × is pressed, that's over. */
static int still_in(void) {
  if (!held(climber, *(const u16 *)(climber + HUNTER_STICK_WAY), tried_way, SAME_WAY) ||
      *(const u32 *)(climber + HUNTER_PRESSED) & RF_BUTTON_CROSS)
    inwards = 0;
  return inwards;
}

/*
 * Every quest frame. The pad's code leaves before the call during many
 * actions; the frames in a row start again after one.
 */
static void frame(u8 *hud) {
  /* Another quest's hunter isn't the one who climbed; and switched off on the ivy, up is the game's again. */
  if (*(u8 **)(hud + HUD_HUNTER) != climber || mode() == MODE_OFF) inwards = 0;
  if (inwards && still_in() && !climber[UNIT_ACTION_GROUP] &&
      climber[UNIT_ACTION] == ACTION_CLIMB_HIGH)
    *(u16 *)(climber + MOTION_RUNNING) &= ~1;
  if (missed) stuck = 0;
  missed = 1;
}

/* The climb asks what the stick does: it's up while it's held the way they ran in. */
static void climb_input(struct rf_menu *c) {
  if (!inwards || (u8 *)c->args[0] != climber || !still_in()) return;
  u32 *buttons = (u32 *)(climber + HUNTER_BUTTONS);
  const u32 was = *buttons;
  *buttons = (was & ~STICK_DOWN) | STICK_UP;
  c->result = (s32)rf_call8(c->game, c->args[0], c->args[1], 0, 0, 0, 0, 0, 0);
  c->handled = 1;
  *buttons = was;
}

static void call(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (c->handled) return;
  if (c->site - (u32)rf_auto_climb_input < INPUT_CALLS) return climb_input(c);
  if (c->site != (u32)rf_auto_climb_site) return;
  u8 *h = (u8 *)c->args[0];
  if (!rf_in_ram_words(h)) return;
  missed = 0;
  const float x = *(const float *)(h + UNIT_X), z = *(const float *)(h + UNIT_Z);
  const float y = *(const float *)(h + UNIT_Y);
  const float dx = x - last_x, dy = y - last_y, dz = z - last_z, along = dx * dx + dz * dz;
  last_x = x;
  last_y = y;
  last_z = z;
  if (mode() == MODE_OFF) {
    /* Not landed: switched on again mid-climb, that climb isn't a new one. */
    stuck = tried = landed = inwards = 0;
    return;
  }
  since_climb(h);
  climbed(h);
  const u8 wall = (*(const u32 *)(h + HUNTER_CONTACT) & FRONT) != 0;
  /* Brushing a wall on the way up a steep slope isn't being stopped: they gain a third of what they cover. */
  const u8 rising = dy > 0.0f && 9.0f * dy * dy > along;
  if (!running(h) || !(along < SLOW * SLOW || (wall && !rising))) {
    stuck = 0;
    return;
  }
  if (stuck < STUCK) stuck += wall ? STUCK_WALL : STUCK_SLOW;
  if (tried || stuck < STUCK || !mapped(x, z)) return;
  /*
   * No look for a gathering point first: ○ reaches those 150 or more away, before
   * the wall, and at the wall it climbs too.
   */
  rf_call8(rf_auto_climb, (u32)h, 0, 0, 0, 0, 0, 0, 0);
  climbed(h);
}

/* --- The setting, in Whetstone's START menu entry (menu.c), when the disc has it. --- */

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

static const char *const names[MODES] = {"OFF", "DASH", "ALWAYS"};

static void set(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < MODES) d->auto_climb = (u8)(choice + 1);
}

static const struct rf_setting setting = {
    "Climb by running",
    "Climb ledges, ivy and vines\nby running into them, with\nno button. DASH: only when\nyou dash into them.",
    names,
    MODES,
    mode,
    set,
    RF_GROUP_HUNTER,
};

void rf_auto_climb_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  stuck = tried = missed = landed = 0;
  inwards = 0;
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_MENU, call);
  if (rf_add_setting) rf_add_setting(&setting);
}
