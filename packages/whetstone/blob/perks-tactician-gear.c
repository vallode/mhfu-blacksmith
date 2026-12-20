/*
 * Guild perks: the Tactician's gear (the tactician-gear track). Included by
 * perks.c.
 *
 * - Weighted Knives: a thrown knife's hit lands 1.5 times as hard and builds
 *   1.5 times the status. A thrown item keeps its item id at its attack's
 *   +0x18 (the bomb spawner does the same; a melee attack leaves it 0), so the
 *   hit hook (RF_HOOK_HIT, the status buildup's call) tells a knife from every
 *   other hit: Throwing Knife 58, Poison 59, Sleep 60, Paralyze 61, Tranq 62.
 *   The hook adds half the hit's damage to the part's damage and half the
 *   attack's status (+0x2A) to the same buildup counter the game just added it
 *   to (+0x38C sleep, +0x390 poison, +0x392 paralysis).
 * - Quick Trapper: Trap Master sets traps faster. The game's trap-tool code
 *   asks has_skill(hunter, 0xC2) and, if the tool in use (hunter +0x694) is
 *   not one of the barrel bombs, sets 2.0 at +0x69C and 4.0 at the animation
 *   speeds +0x94 and +0xD4. An owned Quick Trapper answers that one check
 *   with 1 only while the tool is a trap (Pitfall 78, Shock 79, and the supply
 *   Portable Shock 868 and Supply Pitfall 871), so the game's own speed-up
 *   runs for traps and nothing else changes.
 * - Remote Detonation: the placed bombs live in the manager's list at
 *   `manager + 0x502C`; each has kind +0x0C 0x0A, subtype +0x0D (the spawner's
 *   argument: 0 or 1 a Large Barrel-Bomb, 4 a trap, 5 an Anti-Dragon Bomb, 6 a
 *   Polytan Bomb, 7 a JUMP Barrel-Bomb), owner +0x10, active +0x140 and, at
 *   +0x18, the area it was placed in (not an item). A bomb at rest has +0x3C 0
 *   and +0x76 0; the attack code's trigger for a bomb near a hit sets both to
 *   1, and +0x3C is what sets it off (seen headless: +0x76 alone does nothing).
 *   SELECT pressed twice sets both on every Large Barrel-Bomb the hunter has
 *   put down and not yet set off. SELECT is the kick too: while any are down,
 *   the blob keeps it from the game and gives a single press back once the
 *   double press's window has passed.
 *
 * Hooks: hook 8's calls (perks.c hands them over as `tactician_gear_call`):
 * the trap tool's has_skill call, found per disc in
 * src/patches/perks-tactician-gear.ts. The hit hook is RF_HOOK_HIT (free);
 * Remote Detonation uses the pad hook (free).
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/perks-tactician-gear.ts). */
extern const u8 rf_perks_tactician_gear[];       /* 1 when any of its code was found */
extern const u8 rf_perks_tactician_gear_quick[] __attribute__((weak)); /* 1 when the has_skill call was found */
extern const u8 rf_perks_tactician_gear_knives[] __attribute__((weak)); /* 1 when the hit hook's code was found */
extern const u8 rf_perks_tactician_gear_bombs[] __attribute__((weak)); /* 1 when the bomb list was found */
extern const u8 rf_perks_tactician_gear_site[];  /* the has_skill call's site */
extern const u8 rf_perks_tactician_gear_calls[]; /* its call count */
extern u8 *const rf_perks_tactician_gear_bomb_manager[]; /* the global holding the bomb manager */
extern u8 *const rf_perks_tactician_gear_camera[];       /* the renderer, whose subject is the hunter */

/* The hunter's tool in use. */
/* The traps the game can set (data/strings/en.json): Pitfall, Shock, and the
 * two supply variants. */
#define PITFALL 78
#define SHOCK 79
#define PORTABLE_SHOCK 868
#define SUPPLY_PITFALL 871
/* The thrown knives (items 58..62): their attacks keep the item id at +0x18. */
#define ATTACK_ITEM 0x18
#define KNIFE_FIRST 58
#define KNIFE_LAST 62
/* The attack's status flags, value and the special sleep counter's gate. */
#define ATTACK_STATUS 0x28 /* u16: 0x01 sleep, 0x02 poison, 0x04 paralysis */
#define ATTACK_VALUE 0x2a  /* u8: the value added to the buildup counter */
#define ATTACK_SLEEP_BYTE 0x2d
#define S_SLEEP 0x01
#define S_POISON 0x02
#define S_PARALYSIS 0x04
#define SPECIAL_SLEEP 0x80
/* The monster's buildup counters (s16) and its special-state byte. */
#define SLEEP_COUNTER 0x38c
#define POISON_COUNTER 0x390
#define PARALYSIS_COUNTER 0x392
#define SPECIAL_SLEEP_COUNTER 0x1118
/* The bomb manager's list and a bomb object's fields. */
#define BOMB_LIST 0x502c
#define BOMB_NEXT 0x4
#define BOMB_KIND 0x0c
#define BOMB_OWNER 0x10
#define BOMB_SUBTYPE 0x0d
#define BOMB_SET_OFF 0x3c /* 0 at rest; 1 once it is set off, which is what does it */
#define BOMB_HIT 0x76     /* 0 at rest; the game's trigger sets it with +0x3C */
#define BOMB_ACTIVE 0x140
#define BOMB_KIND_ATTACK 0x0a
/* The subtypes of the Large Barrel-Bombs (86 and 87, and the supply 872) the perk sets off. */
#define BARREL_LAST 1

static int tactician_gear_named(u32 p, const char *name) {
  const char *s = perks[p].name;
  while (*s && *s == *name) s++, name++;
  return *s == 0 && *name == 0;
}

static int tactician_gear_owned(const char *name) {
  for (u32 p = 1; p < PERKS; p++) {
    if (owned(p) && tactician_gear_named(p, name)) return 1;
  }
  return 0;
}

static int tactician_gear_built(u32 p) {
  if ((u32)rf_perks_tactician_gear != 1) return 0;
  if (tactician_gear_named(p, "Weighted Knives")) return (u32)rf_perks_tactician_gear_knives != 0;
  if (tactician_gear_named(p, "Quick Trapper")) return (u32)rf_perks_tactician_gear_quick != 0;
  if (tactician_gear_named(p, "Remote Detonation")) return (u32)rf_perks_tactician_gear_bombs != 0;
  return 0;
}

/* Whether `item` is a trap the hunter sets. */
static int tactician_gear_trap(u32 item) {
  return item == PITFALL || item == SHOCK || item == PORTABLE_SHOCK || item == SUPPLY_PITFALL;
}

/* Handles the track's calls; 1 when it answered in place of the game's. */
static int tactician_gear_call(struct rf_menu *m) {
  if ((u32)rf_perks_tactician_gear != 1) return 0;
  const u32 at = m->site - (u32)rf_perks_tactician_gear_site;
  if (at >= (u32)rf_perks_tactician_gear_calls) return 0;
  u8 *h = (u8 *)m->args[0];
  if (!tactician_gear_owned("Quick Trapper") || !h) return 0;
  if (!tactician_gear_trap(*(const u16 *)(h + HUNTER_TOOL))) return 0;
  /* 1 is Trap Master: the game's own faster-trap code runs. */
  m->result = 1;
  m->handled = 1;
  return 1;
}

/* Adds `half` of a status build to the counter the game just added to. */
static void tactician_gear_status(u8 *m, const u8 *attack, u32 value) {
  const u16 flags = *(const u16 *)(attack + ATTACK_STATUS);
  const s16 add = (s16)(value / 2);
  if (flags & S_SLEEP) *(s16 *)(m + SLEEP_COUNTER) += add;
  if (flags & S_POISON) {
    /* The special state takes the counter's amount from +0x2D's low seven
     * bits, as the game's own buildup does. */
    if ((attack[ATTACK_SLEEP_BYTE] & SPECIAL_SLEEP) && m[UNIT_KIND]) {
      *(s16 *)(m + SPECIAL_SLEEP_COUNTER) += (s16)((attack[ATTACK_SLEEP_BYTE] & 0x7f) / 2);
    } else {
      *(s16 *)(m + POISON_COUNTER) += add;
    }
  }
  if (flags & S_PARALYSIS) *(s16 *)(m + PARALYSIS_COUNTER) += add;
}

/* RF_HOOK_HIT: a hit just landed, after the game added its damage and status. */
static void tactician_gear_hit(u8 *arg) {
  const struct rf_hit *h = (const struct rf_hit *)arg;
  if ((u32)rf_perks_tactician_gear != 1 || (u32)rf_perks_tactician_gear_knives != 1) return;
  if (!tactician_gear_owned("Weighted Knives")) return;
  u8 *attack = h->attack;
  u8 *m = h->monster;
  if (!attack || !m) return;
  const u32 item = *(const u16 *)(attack + ATTACK_ITEM);
  if (item < KNIFE_FIRST || item > KNIFE_LAST) return;
  /* Half the hit again: 1.5 times the damage. */
  if (h->damage > 0) {
    const u32 part = *(const u16 *)(h->hitbox + RF_HITBOX_PART) & 7;
    *(s16 *)(m + RF_HIT_PART_DAMAGE + part * 2) += (s16)((h->damage + 1) / 2);
  }
  tactician_gear_status(m, attack, attack[ATTACK_VALUE]);
}

/* SELECT's two presses within this many frames set the bombs off. */
#define TACTICIAN_GEAR_DOUBLE 12
/* A held-back press, given back to the game as this many frames of SELECT. */
#define TACTICIAN_GEAR_REPLAY 2
/* The buttons held last frame (a press is the rising edge), the frame count,
 * the frame of a held-back first press (0 none) and the replay left. */
static u32 tactician_gear_held;
static u32 tactician_gear_frame;
static u32 tactician_gear_first;
static u32 tactician_gear_replay;

/* The hunter's Large Barrel-Bombs not yet set off: how many, and set off with `fire`. */
static u32 tactician_gear_bombs(int fire) {
  u8 *camera = *rf_perks_tactician_gear_camera;
  u8 *manager = *rf_perks_tactician_gear_bomb_manager;
  if (!rf_in_ram_words(camera) || !rf_in_ram_words(manager)) return 0;
  u8 *hunter = *(u8 **)(camera + CAMERA_SUBJECT);
  if (!rf_in_ram_words(hunter)) return 0;
  u32 count = 0;
  u8 *obj = *(u8 **)(manager + BOMB_LIST);
  for (u32 n = 0; obj && n < 64 && rf_in_ram_words(obj); n++) {
    u8 *next = *(u8 **)(obj + BOMB_NEXT);
    if (obj[BOMB_KIND] == BOMB_KIND_ATTACK && obj[BOMB_ACTIVE] && !obj[BOMB_SET_OFF] &&
        *(u8 **)(obj + BOMB_OWNER) == hunter && obj[BOMB_SUBTYPE] <= BARREL_LAST) {
      count++;
      /* What the hit trigger (found per disc) sets. */
      if (fire) {
        obj[BOMB_HIT] = 1;
        obj[BOMB_SET_OFF] = 1;
      }
    }
    obj = next;
  }
  return count;
}

/*
 * RF_HOOK_PAD: SELECT twice sets off the hunter's barrel bombs.
 * SELECT is the kick too, so while any are down the blob keeps SELECT from
 * the game: two presses within TACTICIAN_GEAR_DOUBLE frames set them off
 * with no kick, and a single press is given back to the game as a press
 * once that window has passed, so the kick still comes, a little late.
 */
static void tactician_gear_pad(u8 *ctrl) {
  u32 *buttons = (u32 *)(ctrl + CTRL_BUTTONS);
  const u32 now = *buttons;
  const u32 pressed = now & ~tactician_gear_held;
  tactician_gear_held = now;
  tactician_gear_frame++;
  if (tactician_gear_replay) {
    tactician_gear_replay--;
    *buttons = now | RF_BUTTON_SELECT;
    return;
  }
  const int on = (u32)rf_perks_tactician_gear_bombs == 1 && tactician_gear_owned("Remote Detonation");
  const u32 since = tactician_gear_frame - tactician_gear_first;
  if (tactician_gear_first && (since > TACTICIAN_GEAR_DOUBLE || !on || !tactician_gear_bombs(0))) {
    /* The window passed, or the bombs went: the press was a kick. */
    tactician_gear_first = 0;
    tactician_gear_replay = TACTICIAN_GEAR_REPLAY - 1;
    *buttons = now | RF_BUTTON_SELECT;
    return;
  }
  if (!on) return;
  if (!tactician_gear_first && !tactician_gear_bombs(0)) return;
  if (pressed & RF_BUTTON_SELECT) {
    if (tactician_gear_first) {
      tactician_gear_bombs(1);
      tactician_gear_first = 0;
    } else {
      tactician_gear_first = tactician_gear_frame;
    }
  }
  *buttons = now & ~RF_BUTTON_SELECT;
}

static void tactician_gear_init(void) {
  rf_on(RF_HOOK_HIT, tactician_gear_hit);
  rf_on(RF_HOOK_PAD, tactician_gear_pad);
}
