/*
 * Easier gathering (the pouch.easyGathering option): ○ mines and nets without
 * the tool selected, and holding the gather button keeps gathering, or
 * carving. See src/patches/gather.ts, which finds the game's addresses below on each disc.
 *
 * - ○ at a mining or bug point: the game's use-at-spot function only mines or
 *   nets when it is called for the item in hand (mode 2, □). Hook 8 takes the
 *   gather button's calls of it (modes 0 and 1), selects the best tool
 *   carried (Mega, Iron, Old, Fish), makes the mode 2 call, and puts the
 *   selection back. With none carried the call is still made, so that a Guild
 *   perks kit can answer its pouch_slot calls with its tool.
 * - A carve in reach comes first, as in the game: its ○ call of use-at-spot
 *   carves after any gathering point, but the mode 2 call never does. So with
 *   a carve in reach, ○ is left to the game, and holding it gathers no more.
 * - ○ at a fishing spot: casting is the item in hand's use of a bait. The same
 *   calls select the best bait carried (never a Frog, which fishes up
 *   Plesioth) and make the game's item use call for it.
 * - Hold to gather: with ○ held at a hand point, or ○ or □ at a mining or bug
 *   point, that has gathers left or never runs out, the gather starts over
 *   once its item has arrived, before the hunter gets up. A stack that breaks away is followed
 *   by the next best tool.
 * - Hold to carve: with ○ held, a carve that has given its item starts over
 *   from its first cut while the carve spot in reach has carves left, standing
 *   or crouched. It stops as a gather does: at the last carve, with the pouch
 *   full, or with an item carried in both hands.
 * - A gather whose item didn't go into the pouch doesn't start over: the
 *   pouch was full, and the game's window asks what to throw away. Another
 *   gather then would lose its item. The pouch's count, less any tool that
 *   broke, didn't rise.
 * - A gather that doesn't start over, with ○ held since before its item,
 *   spends the press: hook 8 drops ○'s calls until ○ is let go, so the hunter
 *   doesn't get down again at an empty point after getting up.
 * - A carried item (Sootstone Ore, Powderstone, an egg or a treasure carried in
 *   both hands) doesn't start over either. The game gives it as it does any
 *   item, but also sets the hunter's +0x1D7 byte, and some 14 frames later
 *   puts the hunter in the carry action (+0x298 5, +0x299 9). Starting the
 *   gather over before that, and with its button still held through it, the
 *   hunter drops the item as it picks it up.
 * - The buttons that gather held when it doesn't start over are kept from the
 *   game until they're let go. With the pouch full, a ○ pressed since the item
 *   still reaches the game's window. FUComplete has its own hold to gather, which
 *   keeps a gather's action on while its button is held and never asks the
 *   point (FUComplete/Patch mods/hold_gather.asm: JP game_task 0x09A630C0,
 *   the return to standing, and 0x09A9CBA4, the hand gather's end). Without
 *   the button it stands up, as the game does. The game copies the pad into
 *   the hunter's +0x480 (held) and +0x484 (pressed) each frame, so the button
 *   doesn't come back as a press while still held.
 *
 * What the game does (EU):
 * - The hunter's action update (game_task 0x09AA0D08) starts a gather at step
 *   +0x1D5 == 0: motion 0x195 (and 0x1F9, the upper body) blended in over 7
 *   frames, item timer +0x414 = 60, given flag +0x1D6 = 0. Once the timer
 *   runs out it gives the item, sets the flag and lets the motion end. The
 *   motion call (0x088D5C34) takes a start frame: +0x32C/+0x32E, blend at
 *   +0x334/+0x336, and bits 0x180 of +0x614 cleared to load it.
 * - Motion 0x195 is 256 frames long (motion/plcom_tbl.bin, group 4 slot 5):
 *   the hunter crouches over frames 0-30 and gets up from about 200. It runs
 *   2.2 frames a game frame (2.6 with High Speed Gathering), so the item
 *   arrives well before the hunter gets up.
 * - Mining and bug netting are actions 81 and 82, the same update with motions
 *   0x19F and 0x1A2 (162 and 184 frames, both from standing). They run at
 *   2.2, or 2.8 with High Speed Gathering, which also starts their timer at
 *   40. The tool used is the item at +0x694; a break takes one from the pouch
 *   as the item arrives.
 * - A carve is action 74 standing (the same update, motion 0x1A3 at 2 frames a
 *   game frame) or 96 crouched (0x09AA14C0). Spots of another kind than a
 *   monster's body or tail are 124 and 125, with the hand gather's motion.
 *   Motion 0x1A3 is 344 frames: the knife is out and cutting from frame 68,
 *   where a crouched carve starts it, and the hunter gets up from 294. With
 *   High Speed Gathering a standing carve skips from frame 100 to 224.
 * - The crouched update plays a motion to get to the body (step 1), the
 *   carve's (step 2) and one to get back (step 3, from frame 294, or 200 of
 *   motion 0x195). Its +0x414 counts up, and the item comes at 60.
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/gather.ts). */
extern const u8 rf_gather_site[];    /* hook 8's site of the first gather button call */
extern const u8 rf_gather_calls[];   /* a count: those calls */
extern const u8 rf_gather_finder[];  /* point(hunter, s16 *kind, float *at): 0xFFFF for none */
extern const u8 rf_gather_blocked[]; /* two tests of use-at-spot's: only mode 2 goes on when either */
extern const u8 rf_gather_blocked2[];
extern u8 *const rf_gather_save[];   /* the global holding the save */
extern const u8 rf_gather_pouch[];   /* the live pouch's offset in it (EU 0x08856884): 24 slots of u16 item, u16 count */
extern const u8 rf_gather_nodes[];   /* get_area_nodes(quest, stage) */
extern u8 *const rf_gather_quest[];  /* the global holding the quest object */
extern const u8 rf_gather_zone[];    /* zone(hunter, float *at, u16 *id, u8 *): the kind of the zone stood in */
extern const u8 rf_gather_use[];     /* item_use(hunter, mode): uses the item in hand */
/* find_spot(quest, hunter): the carve spot in reach or 0 (the quest isn't read); 0 where it wasn't found. */
__attribute__((weak)) extern const u8 rf_gather_spot[];
/* More pouch slots (pouch-slots.c), where it's linked: W, moved into the save data, and its slots. */
__attribute__((weak)) u16 *rf_pouch_live(void);
__attribute__((weak)) u32 rf_pouch_size(void);

#define ACTION_HAND 71
#define ACTION_MINE 81
#define ACTION_NET 82
#define ACTION_CARVE 74
#define ACTION_CARVE_CROUCHED 96
#define ACTION_CARVE_HAND 124 /* a spot that isn't a monster's */
#define ACTION_CARVE_HAND_CROUCHED 125
/* The gather's step bytes, timer and motion (see above). */
#define HUNTER_GIVEN 0x1d6
#define HUNTER_SHOWN 0x1d7 /* a gather's item is carried in both hands: the carry action follows */
#define HUNTER_FRAMES 0x3f4
#define HUNTER_LOADED 0x614 /* bit 0 also bars the item in hand's use */
#define ITEM_BARRED 1
#define HUNTER_NO_ITEM 0x641 /* a byte that bars the item in hand's use */
#define HUNTER_RATE 0x94
#define RATE_USUAL 0x400ccccd /* 2.2f; positive floats order as integers */
#define MOTION_HAND 0x195
#define MOTION_MINE 0x19f
#define MOTION_NET 0x1a2
#define MOTION_CARVE 0x1a3
#define TIMER 60
#define TIMER_TOOL_FAST 40
/* A standing carve's at the Lores' rate (perks-motion.c), 1.3 times the usual. */
#define AT_LORE_RATE(t) ((t) * 10 / 13)
#define BLEND (-7)
/* The crouched frame a hand gather's repeat starts from. */
#define HAND_START 36
/* The first cut, where a carve's repeat starts from. */
#define CARVE_START 68
/* The frames past which a carve and a hand gather are too far into getting up to start over, 294.0f
 * and 230.0f. A held one repeats before them (positive floats order as integers). */
#define CARVE_RISES 0x43930000
#define HAND_RISES 0x43660000
/* Game frames (30 a second) the gather plays on after its item before a
 * repeat, so each one reads as its own and the game's interrupts get a turn.
 * Fewer when the motion runs faster than usual, so a hand repeat still ends
 * near motion frame 214, before the hunter rises. Mining and netting start
 * over from standing, and have less left after the item. */
#define WAIT_HAND 21
#define WAIT_HAND_FAST 8
#define WAIT_TOOL 8
/* A carve's: over by motion frame 294 (or 200 of a crouched hand carve's). */
#define WAIT_CARVE 21
#define WAIT_CARVE_FAST 8
/* The hunter's six skill slots (on every disc), and High Speed Gathering. */
#define HUNTER_SKILLS 0x676
#define SKILL_SLOTS 6
#define SKILL_FAST_GATHER 0x8b
/* Pad reads the last quest frame stays good for. */
#define LIVE 4
/* use-at-spot's modes, and the kinds of points. */
#define MODE_HELD_ITEM 2
#define NO_POINT 0xffff
#define USE_MODE 0
#define MAX_NODES 96

/* The tools, best first: Mega, Iron, Old, Fish. */
#define TOOLS 4
static const u16 picks[TOOLS] = {0x92, 0x91, 0x90, 0x4c9};
static const u16 nets[TOOLS] = {0x96, 0x95, 0x94, 0x4ca};
/* The baits ○ casts with, best first: Goldenfish Bait, Mega Fishing Fly,
 * Arrowana Bait, Tuna Bait, Firefly, Worm, Cricket. Not the Frog (0x8B). */
#define BAITS 7
static const u16 baits[BAITS] = {0x8e, 0x8f, 0x8d, 0x8c, 0x8a, 0x89, 0x88};

/* The pouch's slots: the game's 24, or as many as pouch-slots.c gives it. */
static u32 slots(void) {
  const u32 n = rf_pouch_size ? rf_pouch_size() : POUCH_SLOTS;
  return n < POUCH_SLOTS ? POUCH_SLOTS : n;
}

static u16 *pouch_at(u32 slot) {
  u8 *s = *rf_gather_save;
  if (!s) return 0;
  /* Slots 24 on are only in pouch-slots.c's W, which it moves into the save data. */
  u16 *w = rf_pouch_live ? rf_pouch_live() : 0;
  return w ? w + slot * 2 : (u16 *)(s + (u32)rf_gather_pouch + slot * 4);
}

/* The pouch slot of the best tool carried, or -1. */
static int best(const u16 *tools, u32 n) {
  for (u32 t = 0; t < n; t++) {
    for (u32 k = 0; k < slots(); k++) {
      const u16 *slot = pouch_at(k);
      if (slot && slot[0] == tools[t] && slot[1]) return (int)k;
    }
  }
  return -1;
}

static int carried(u32 item) {
  int n = 0;
  for (u32 k = 0; k < slots(); k++) {
    const u16 *slot = pouch_at(k);
    if (slot && slot[0] == item) n += slot[1];
  }
  return n;
}

/* Everything the pouch holds, counted. */
static int pouch_total(void) {
  int n = 0;
  for (u32 k = 0; k < slots(); k++) {
    const u16 *slot = pouch_at(k);
    if (slot && slot[0]) n += slot[1];
  }
  return n;
}

static int blocked(u8 *hunter) {
  return (rf_call8(rf_gather_blocked, (u32)hunter, 0, 0, 0, 0, 0, 0, 0) & 0xff) ||
         (rf_call8(rf_gather_blocked2, (u32)hunter, 0, 0, 0, 0, 0, 0, 0) & 0xff);
}

/* The game's call with `slot` in hand, then the selection put back. */
static u32 with_slot(const void *fn, u8 *hunter, int slot, u32 mode) {
  u16 *in_hand = (u16 *)(hunter + HUNTER_POUCH_SLOT);
  const u16 was = *in_hand;
  if (slot >= 0) *in_hand = (u16)slot;
  const u32 result = rf_call8(fn, (u32)hunter, mode, 0, 0, 0, 0, 0, 0);
  *in_hand = was;
  return result;
}

static u8 kept;   /* ○ held since before this gather's item */
static u8 spent;  /* that ○ starts nothing more until it's let go */
static u8 tapped; /* pad reads the game has had of a ○ pressed since the item (stop_tap) */
#define TAP 2
static u32 hidden; /* buttons kept from the game until they're let go */

/* ○'s call of use-at-spot(hunter, mode): at a mining or bug point, the tool's; at a fishing spot, a bait's. */
static void call(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || m->site - (u32)rf_gather_site >= (u32)rf_gather_calls) return;
  u8 *hunter = (u8 *)m->args[0];
  if (!hunter) return;
  /* A spent ○ still carves. */
  if (spent && !rf_carve_in_reach(hunter)) {
    m->result = 0;
    m->handled = 1;
    return;
  }
  if (hunter[HUNTER_NO_ITEM] || (*(u32 *)(hunter + HUNTER_LOADED) & ITEM_BARRED)) return;
  if (blocked(hunter) || rf_carve_in_reach(hunter)) return;
  u32 found[8] __attribute__((aligned(16)));
  s16 *kind = (s16 *)&found[4];
  *kind = 0;
  const u32 point =
      rf_call8(rf_gather_finder, (u32)hunter, (u32)kind, (u32)found, 0, 0, 0, 0, 0);
  if ((point & 0xffff) == NO_POINT) {
    const u32 zone = rf_call8(rf_gather_zone, (u32)hunter, (u32)found, (u32)&found[5],
                              (u32)&found[6], 0, 0, 0, 0);
    if ((zone & 0xffff) != ZONE_FISHING) return;
    const int bait = best(baits, BAITS);
    if (bait < 0) return;
    m->result = (s32)with_slot(rf_gather_use, hunter, bait, USE_MODE);
  } else {
    if (*kind != NODE_MINE && *kind != NODE_BUG) return;
    const int tool = best(*kind == NODE_BUG ? nets : picks, TOOLS);
    m->result = (s32)with_slot(m->game, hunter, tool, MODE_HELD_ITEM);
  }
  m->handled = 1;
}

/* The hunter, the point this gather took from, and the frames since its item arrived. */
static u8 *held_hunter;
static u8 *held_node;
static u8 wait, live;
static int tools_before; /* how many of the tool the pouch held before this gather */
static int pouch_before; /* the pouch's count before this gather, or UNKNOWN */
#define UNKNOWN (-1)
static u8 *carve_spot;   /* the body this carve takes from */
/* The current area's node list and counts. */
static u8 *node_list;
static u16 node_counts[MAX_NODES];

/* The gathering motion an action plays, or 0 for another action. */
static u32 motion_of(u32 action) {
  if (action == ACTION_HAND) return MOTION_HAND;
  if (action == ACTION_MINE) return MOTION_MINE;
  if (action == ACTION_NET) return MOTION_NET;
  return 0;
}

/* The motion a carve's action cuts with, or 0 for another action. */
static u32 carve_motion(u32 action) {
  if (action == ACTION_CARVE || action == ACTION_CARVE_CROUCHED) return MOTION_CARVE;
  if (action == ACTION_CARVE_HAND || action == ACTION_CARVE_HAND_CROUCHED) return MOTION_HAND;
  return 0;
}

static void forget(void) {
  held_hunter = held_node = node_list = carve_spot = 0;
  wait = live = 0;
  kept = spent = tapped = 0;
  tools_before = 0;
  pouch_before = UNKNOWN;
}

/* Each quest frame: the point whose count dropped while the hunter gathered. */
static void frame(u8 *hud) {
  if (!hud) return;
  u8 *hunter = *(u8 **)(hud + HUD_HUNTER);
  u8 *quest = *rf_gather_quest;
  held_hunter = hunter;
  live = LIVE;
  if (!hunter || !quest) return;
  u8 *node = (u8 *)rf_call8(rf_gather_nodes, (u32)quest, *(u16 *)(hunter + UNIT_AREA), 0, 0, 0,
                            0, 0, 0);
  if (!node) return;
  const int same = node == node_list;
  node_list = node;
  for (u32 k = 0; k < MAX_NODES && *(u32 *)node != NODE_END; k++, node += NODE_BYTES) {
    const u16 now = *(u16 *)(node + NODE_COUNT);
    if (same && now < node_counts[k] && motion_of(hunter[UNIT_ACTION])) held_node = node;
    node_counts[k] = now;
  }
}

/* The kind of point each gathering motion takes from. */
static s16 kind_of(u32 motion) {
  return motion == MOTION_MINE ? NODE_MINE : motion == MOTION_NET ? NODE_BUG : 0;
}

/*
 * A point that never runs out (Stone, Worm, some Bone piles) has no count to
 * drop, so the quest frame never finds it. The finder gives the position of
 * the point the hunter stands in; it's the one in the area's list there.
 */
static u8 *endless_node(u8 *hunter, u32 motion) {
  if (!node_list) return 0;
  u32 found[8] __attribute__((aligned(16)));
  s16 *kind = (s16 *)&found[4];
  *kind = -1;
  const u32 point =
      rf_call8(rf_gather_finder, (u32)hunter, (u32)kind, (u32)found, 0, 0, 0, 0, 0);
  if ((point & 0xffff) == NO_POINT || *kind != kind_of(motion)) return 0;
  u8 *node = node_list;
  for (u32 k = 0; k < MAX_NODES && *(u32 *)node != NODE_END; k++, node += NODE_BYTES) {
    if (*(u32 *)node == found[0] && *(u32 *)(node + 4) == found[1] &&
        *(u32 *)(node + 8) == found[2]) {
      return *(u16 *)(node + NODE_COUNT) >= NODE_ENDLESS ? node : 0;
    }
  }
  return 0;
}

/* Back to the start of the gather; a hand gather from the crouch, a carve from its first cut. */
static void again(u8 *hunter, u32 motion, int fast) {
  const int hand = motion == MOTION_HAND;
  const u16 from = hand ? HAND_START : motion == MOTION_CARVE ? CARVE_START : 0;
  rf_set_motion(hunter, (u16)motion, from, (u16)BLEND);
  hunter[HUNTER_GIVEN] = 0;
  hunter[HUNTER_SHOWN] = 0;
  *(u32 *)(hunter + HUNTER_FRAMES) = 0;
  *(u32 *)(hunter + HUNTER_TIMER) = !hand && fast ? TIMER_TOOL_FAST : TIMER;
}

/*
 * A held gather that doesn't start over: a ○ held through it is spent, and
 * the gather's buttons held now are kept from the game until let go.
 */
static void stop(u32 *buttons, u32 down, int hand) {
  spent = kept;
  hidden = down & (hand ? RF_BUTTON_CIRCLE : RF_BUTTON_CIRCLE | RF_BUTTON_SQUARE);
  *buttons &= ~hidden;
}

/*
 * The same where the game may be waiting for ○ (the pouch-full window, or
 * another body to carve): it gets a ○ pressed since the item, but as a tap.
 * Held on to as the motion ends, FUComplete would gather again: at an item the
 * pouch has the most of, which has no window, the point would lose another.
 * (With the window up the game gives the hunter no buttons.)
 */
static void stop_tap(u32 *buttons, u32 down, int hand) {
  if (!kept && (down & RF_BUTTON_CIRCLE) && tapped < TAP) {
    tapped++;
    down &= ~(u32)RF_BUTTON_CIRCLE;
  }
  stop(buttons, down, hand);
}

/* Whether the hunter is getting up from the motion. Mining and netting start over from standing. */
static int rising(const u8 *hunter, u32 motion) {
  const u32 at = *(const u32 *)(hunter + UNIT_MOTION_FRAME);
  return (motion == MOTION_CARVE && at >= CARVE_RISES) || (motion == MOTION_HAND && at >= HAND_RISES);
}

static int fast_gatherer(const u8 *hunter) {
  for (u32 k = 0; k < SKILL_SLOTS; k++) {
    if (hunter[HUNTER_SKILLS + k] == SKILL_FAST_GATHER) return 1;
  }
  return 0;
}

/* The carve spot in reach, or 0. */
static u8 *spot_in_reach(u8 *hunter) {
  return (u8 *)rf_call8(rf_gather_spot, 0, (u32)hunter, 0, 0, 0, 0, 0, 0);
}

/*
 * Hold to carve: as hold to gather below, by the carve spot's count. The
 * action stays the carve's, so what goes by it (the Lores' speed) goes on;
 * another body, which may need another motion or speed, takes another press.
 */
static void carve(u32 *buttons, u32 down, u8 *hunter, u32 motion) {
  const int circle = (down & RF_BUTTON_CIRCLE) != 0;
  const u32 action = hunter[UNIT_ACTION];
  const int crouched = action == ACTION_CARVE_CROUCHED || action == ACTION_CARVE_HAND_CROUCHED;
  u32 *timer = (u32 *)(hunter + HUNTER_TIMER);
  const u8 step = hunter[HUNTER_STEP];
  const u8 cutting = crouched ? 2 : 1;
  if (step && step <= cutting && hunter[HUNTER_GIVEN] == 0) {
    if (circle) kept = 1;
    pouch_before = pouch_total();
    carve_spot = spot_in_reach(hunter);
  }
  if (step != cutting || hunter[HUNTER_GIVEN] != 1 || *(u16 *)(hunter + UNIT_MOTION) != motion ||
      (crouched ? *timer < TIMER : *timer != 0)) {
    wait = 0;
    return;
  }
  if (hunter[HUNTER_SHOWN]) {
    stop(buttons, down, 1);
    return;
  }
  const int skill = fast_gatherer(hunter);
  const int fast = *(u32 *)(hunter + HUNTER_RATE) > RATE_USUAL;
  const int hand = motion == MOTION_HAND;
  if (wait < (skill || fast || (hand && crouched) ? WAIT_CARVE_FAST : WAIT_CARVE)) {
    wait++;
    return;
  }
  if (!carve_spot || spot_in_reach(hunter) != carve_spot ||
      *(u16 *)(carve_spot + CARVE_SPOT_COUNT) == 0 ||
      (pouch_before != UNKNOWN && pouch_total() <= pouch_before)) {
    stop_tap(buttons, down, 1);
    return;
  }
  if (!circle || rising(hunter, motion)) return;
  again(hunter, motion, fast);
  /* With the skill the item comes sooner, before the hunter gets up; a standing hand
   * carve's comes as a hand gather's does. */
  if (crouched) *timer = skill ? TIMER - TIMER_TOOL_FAST : 0;
  else if (!hand) {
    const u32 usual = skill ? TIMER_TOOL_FAST : TIMER;
    *timer = fast ? AT_LORE_RATE(usual) : usual;
  }
  pouch_before = UNKNOWN;
  wait = 0;
}

/*
 * Hold to gather: once a gather has given its item, with its button held and
 * gathers left at its point (or a point that never runs out), it starts over.
 * A gather that took nothing from a point is left to end, as is a mine or net
 * whose last tool just broke. (A kit's tool was never in the pouch.) Either
 * way, and at a point just emptied, the gather stops (see stop()).
 */
static void pad(u8 *ctrl) {
  u32 *buttons = (u32 *)(ctrl + 4);
  const u32 down = *buttons;
  hidden &= down;
  *buttons &= ~hidden;
  u8 *hunter = held_hunter;
  if (!hunter) return;
  /* No quest frame lately: the hunter may be gone. */
  if (!live) {
    forget();
    return;
  }
  live--;
  const int circle = (down & RF_BUTTON_CIRCLE) != 0;
  if (!circle) kept = spent = tapped = 0;
  const u32 cut = (u32)rf_gather_spot ? carve_motion(hunter[UNIT_ACTION]) : 0;
  if (cut) {
    held_node = 0;
    carve(buttons, down, hunter, cut);
    return;
  }
  const u32 motion = motion_of(hunter[UNIT_ACTION]);
  if (!motion) {
    held_node = 0;
    wait = 0;
    return;
  }
  if (circle && hunter[HUNTER_STEP] == 1 && hunter[HUNTER_GIVEN] == 0) kept = 1;
  const int hand = motion == MOTION_HAND;
  u16 *tool = (u16 *)(hunter + HUNTER_TOOL);
  if (hunter[HUNTER_STEP] == 1 && hunter[HUNTER_GIVEN] == 0) {
    pouch_before = pouch_total();
    if (!hand) tools_before = carried(*tool);
  }
  if (hunter[HUNTER_STEP] != 1 || hunter[HUNTER_GIVEN] != 1 ||
      *(u32 *)(hunter + HUNTER_TIMER) != 0 || *(u16 *)(hunter + UNIT_MOTION) != motion) {
    wait = 0;
    return;
  }
  /* The item is carried, not pouched: no repeat, and no button for the carry. */
  if (hunter[HUNTER_SHOWN]) {
    stop(buttons, down, hand);
    return;
  }
  const int fast = *(u32 *)(hunter + HUNTER_RATE) > RATE_USUAL;
  if (wait < (!hand ? WAIT_TOOL : fast ? WAIT_HAND_FAST : WAIT_HAND)) {
    wait++;
    return;
  }
  /* The item didn't fit: the pouch-full window is up, and ○ answers it. */
  const int broke = hand ? 0 : tools_before - carried(*tool);
  if (pouch_before != UNKNOWN && pouch_total() + broke <= pouch_before) {
    stop_tap(buttons, down, hand);
    return;
  }
  if (!held_node) held_node = endless_node(hunter, motion);
  if (!held_node || *(u16 *)(held_node + NODE_COUNT) == 0) {
    stop(buttons, down, hand);
    return;
  }
  /* A carve that came into reach takes ○ from here, as a press would. */
  if (rf_carve_in_reach(hunter)) return;
  /* A tool is used with □ or ○. */
  const u32 held = hand ? RF_BUTTON_CIRCLE : RF_BUTTON_CIRCLE | RF_BUTTON_SQUARE;
  if (!(down & held) || rising(hunter, motion)) return;
  if (!hand && tools_before > 0 && !carried(*tool)) {
    const u16 *kind = motion == MOTION_NET ? nets : picks;
    const int slot = best(kind, TOOLS);
    if (slot < 0) {
      stop(buttons, down, hand);
      return;
    }
    *tool = pouch_at((u32)slot)[0];
  }
  again(hunter, motion, fast);
  pouch_before = UNKNOWN;
  held_node = 0;
  wait = 0;
}

static void rewards(u8 *arg) {
  (void)arg;
  forget();
}

void rf_gather_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  forget();
  hidden = 0;
  rf_on(RF_HOOK_MENU, call);
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_PAD, pad);
  rf_on(RF_HOOK_REWARDS, rewards);
}
