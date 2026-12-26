/*
 * Hall smithy: the crate at the front of the Gathering Hall (towards the
 * camera, by the big table) opens the village smithy's own menu (Weaponcraft,
 * Armorcraft, Decorations), so a hunter can craft and improve weapons and
 * armor, and attach decorations, in the hall. The crate has no interaction
 * point in the hall's stage, and the stage has no room for one; this gives
 * the hunter one. The smithy's task runs as it does in the village, without
 * its NPC: the NPC talk's begin, the greeting (a message the hall has no
 * text for) and the farewell are skipped, and the cursor makes the Item Box
 * menu's sound. See
 * src/patches/hall-smithy.ts, which finds the game's addresses below on each
 * disc and the calls this takes.
 *
 * Hooks: the menu hook's calls of
 * - the interaction point search, sel(hunter), which the game makes every
 *   frame for the local hunter and which sets the hunter's point (`+0x554`),
 *   or clears it when none is in reach. When it finds none and the hunter is
 *   in the hall within reach of the crate, this sets the point to one of its
 *   own, a box (type 7) like the hall's Item Box. The game then shows the
 *   box's prompt and, on the button, runs the box's case: the Item Box
 *   menu's start (init, the town's state 0x17, or 0x19 if the hall's box
 *   isn't the house's);
 * - the town's frame, tick(town), every frame in town. When the town's state
 *   has just been set by the box's case for this point it sets it to the
 *   smithy's (11) and the smithy's task to its start, with the hunter as its
 *   talk target. Each frame after, ahead of the tick, it moves the task from
 *   its greeting (state 1, which waits for a message and a button) to
 *   running, and from its farewell (state 3) to its exit. When the town's
 *   state leaves 11 the smithy is done. The target stays: the hunter's walk
 *   back from the smithy reads it (clearing it crashed the game);
 * - the smithy's call that begins the NPC's talk, which the hall's smithy
 *   skips (it would set the hunter up as an NPC of its kind);
 * - the smithy's exit's call that gives the camera back from the NPC's,
 *   which the hall's smithy skips (with none taken, the game crashes);
 * - the town's sound events, sfx(town, event): in the smithy the cursor's
 *   makes the Item Box menu's sound.
 *
 * Online, no weapon or armor is shown while the hall's second hunter (unit 1)
 * is there or on the way: the viewer builds its model from group 1's files,
 * which are that hunter's (hall-rebuild.c loads the previews elsewhere, so it
 * would show their gear, or draw from files going away). Each frame, ahead of
 * the lists, the viewer is hidden and what they asked for taken back; once the
 * hunter is gone they ask again. Putting the viewer away and leaving the smithy
 * free group 1 too, so its frame is run with that hunter's files kept.
 */
/* @fpu */
#include "rf.h"

/* Found per disc (src/patches/hall-smithy.ts). */
extern const u8 rf_smithy_tick[];           /* tick(town): the town's frame */
extern const u8 rf_smithy_sel[];            /* sel(hunter): the hunter's interaction point */
extern const u8 rf_smithy_talk[];           /* talk(town, npc): the NPC talk's begin */
extern const u8 rf_smithy_camera[];         /* the exit's call that takes the camera back */
extern const u8 rf_smithy_sfx[];            /* sfx(town, event): the town's NPC sounds */
extern const u8 rf_smithy_hunter[];         /* hunter(object, index): a hunter by its index */
extern u8 *const rf_smithy_hunter_object[]; /* the global holding that object, the unit manager */
extern u8 *const rf_smithy_save[];          /* the global holding the save */
extern u8 *const rf_smithy_queue[];         /* the global holding the lobby's queue of hunters to draw */
extern const u8 rf_smithy_sound[];          /* sound(object, 0, id, 0, 0, 0, 0, 0, [sp] 0) */
extern u8 *const rf_smithy_sound_object[];  /* the global holding its object */

#define SMITHY_STATE 11
#define BOX_STATE_HOUSE 0x17 /* the town's states the box's case sets: the house's, and the farm's */
#define BOX_STATE_FARM 0x19
#define POINT_BOX 7 /* a point's type: the Item Box's */
#define SFX_CURSOR 1

/*
 * The crate's place: by the table's near end, a little towards the camera
 * from where the hunter stands to use it, and how far from it the hunter
 * can. The big table's seats are 300 or more from here.
 */
#define CRATE_X 5300.0f
#define CRATE_Z 5680.0f
#define CRATE_REACH 260.0f

/* The interaction point the hunter is given, as the stage's are: u16 id, u16 type, x, y, z, radius. */
static u8 point[24] __attribute__((aligned(4)));

static u8 mode; /* 1 while the hall's smithy runs */
static u8 held; /* 1 while its previews wait for the hall's second hunter to go */
static u8 *hunter; /* the local hunter, its talk target the smithy's */

typedef u8 *(*hunter_fn)(u8 *, u32);

static u8 *local_hunter(void) {
  u8 *save = *rf_smithy_save;
  return save ? ((hunter_fn)rf_smithy_hunter)(*rf_smithy_hunter_object, save[SAVE_HUNTER]) : 0;
}

static void set_target(void) {
  hunter = local_hunter();
  /* The smithy's start takes its talk target from here: a hunter without one has none to take. */
  if (hunter) *(u32 *)(hunter + HUNTER_TARGET) = (u32)hunter;
}

static void sound(u32 id) {
  u8 *object = *rf_smithy_sound_object;
  if (object) rf_call9(rf_smithy_sound, (u32)object, 0, id, 0, 0, 0, 0, 0, 0);
}

/* The box's press: the smithy's task at its start, the town in its state. */
static void open_smithy(u8 *town) {
  u8 *object = town + TOWN_SMITHY;
  set_target();
  object[SMITHY_TASK] = 0;
  object[SMITHY_STEP] = 0;
  *(s32 *)town = SMITHY_STATE;
  mode = 1;
}

u32 rf_hall_smithy_held(void) {
  return held;
}

/* Whether unit 1 has a hunter, or one is on their way to it (whose files may be going into its group). */
static u8 second_hunter(void) {
  const u8 *units = *rf_smithy_hunter_object, *queue = *rf_smithy_queue;
  return (units && ((const u32 *)(units + UNITS_SLOTS))[1]) ||
         (queue && *(const u32 *)(queue + LOBBY_QUEUE_TYPE) == LOBBY_SPAWN &&
          *(const u32 *)(queue + LOBBY_QUEUE_PLAYER) == 1);
}

static void hold_previews(u8 *object) {
  const u8 was = held;
  held = second_hunter();
  if (!held && !was) return;
  object[S_VIEWER] = 1;
  object[S_LOADING] = 0;
  object[S_ASKED] = held;
}

static void smithy_frame(u8 *town) {
  u8 *object = town + TOWN_SMITHY;
  if (*(s32 *)town != SMITHY_STATE) {
    /* Done: the game's own exit has run. */
    mode = held = 0;
    return;
  }
  hold_previews(object);
  if (object[SMITHY_TASK] == 1) {
    /* The greeting waits for a message and a button: on to the running task. */
    object[SMITHY_TASK] = 2;
    object[SMITHY_STEP] = 0;
  } else if (object[SMITHY_TASK] == 3) {
    /* The farewell is a message too: on to the exit. */
    object[SMITHY_TASK] = 4;
  }
}

/* The hunter's point search, then the crate's point when the game found none. */
static void search(struct rf_menu *call) {
  u8 *h = (u8 *)call->args[0];
  call->result = (s32)rf_call8(call->game, (u32)h, 0, 0, 0, 0, 0, 0, 0);
  call->handled = 1;
  u8 *save = *rf_smithy_save;
  if (!h || !save || *(u32 *)(h + HUNTER_POINT) || *(u16 *)(h + HUNTER_INDEX) != save[SAVE_HUNTER]) return;
  if (*(u16 *)(h + UNIT_AREA) != AREA_HALL) return;
  const float dx = *(float *)(h + UNIT_X) - CRATE_X, dz = *(float *)(h + UNIT_Z) - CRATE_Z;
  if (dx * dx + dz * dz > CRATE_REACH * CRATE_REACH) return;
  *(u32 *)(h + HUNTER_POINT) = (u32)point;
}

static void hook(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->game == rf_smithy_sel) {
    search(call);
    return;
  }
  if (call->game == rf_smithy_talk) {
    /* No NPC: nothing to set up, greet or count the talk of. */
    if (mode) {
      call->handled = 1;
      call->result = 0;
    }
    return;
  }
  if (call->game == rf_smithy_camera) {
    /* The hall's smithy took no NPC camera: taking it back would empty the stack and crash. */
    if (mode) {
      call->handled = 1;
      call->result = 0;
    }
    return;
  }
  if (call->game == rf_smithy_sfx) {
    if (!mode) return;
    /* The cursor's sound is the NPC menus': the Item Box menu's instead. */
    if (call->args[1] == SFX_CURSOR) {
      sound(SOUND_MOVE);
      call->handled = 1;
      call->result = 0;
    }
    return;
  }
  if (call->game != rf_smithy_tick) return;
  u8 *town = (u8 *)call->args[0];
  if (!town) return;
  if (mode) {
    smithy_frame(town);
    if (!held || call->handled || !rf_hall_rebuild_keep) return;
    rf_hall_rebuild_keep();
    call->result = (s32)rf_forward(call, call->args[0], call->args[1], call->args[2], call->args[3]);
    rf_hall_rebuild_give_back();
    call->handled = 1;
    return;
  }
  /* The box's case has just opened the box for the crate's point: the smithy instead. */
  const s32 state = *(s32 *)town;
  if (state != BOX_STATE_HOUSE && state != BOX_STATE_FARM) return;
  u8 *h = local_hunter();
  if (h && *(u32 *)(h + HUNTER_POINT) == (u32)point) open_smithy(town);
}

void rf_hall_smithy_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  mode = held = 0;
  hunter = 0;
  *(u16 *)(point + 0) = 1;
  *(u16 *)(point + 2) = POINT_BOX;
  *(float *)(point + 4) = CRATE_X;
  *(float *)(point + 12) = CRATE_Z;
  *(float *)(point + 16) = CRATE_REACH;
  rf_on(RF_HOOK_MENU, hook);
}
