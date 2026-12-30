/*
 * Second Comrade (a Guild perk, the Felyne island's): a hunter can take two
 * Felyne Comrades on a quest. Linked with the perks; see
 * src/patches/two-comrades.ts, which finds the game's calls and addresses
 * below on each disc.
 *
 * The game takes one: the first of the three Active Roster records with its
 * "coming along" bit set, which its record getter answers wherever the quest
 * needs "the Comrade". So everything here that concerns the second one runs
 * the game's own code with that bit moved to its record, and moves it back.
 *
 * - Choosing: the game's list clears every bit before it sets the picked
 *   one's. The one chosen before is put back a frame later, so two stay
 *   chosen; a third replaces the older. "Dismiss" still clears them all.
 *   The list's name box gets a second line, and the windows under it move down.
 * - The quest: the game's spawn puts a Comrade in unit slot 1. Slots 2 and 3
 *   are other hunters' online, and empty offline, so a second spawn's unit
 *   moves to slot 2. While it spawns, slot 1 is emptied, as the game's stat
 *   code answers for whatever Comrade is there.
 * - Its coat is drawn from the record (unit update), and its XP, points,
 *   Fondness and monster-taught skills are given at the quest's end, each by
 *   running the game's code again for its record. Items a Comrade brings back
 *   are still the first one's alone.
 * - Names: the game keeps one name, of the Comrade last chosen, in the save.
 *   Each chosen one's is kept here, for the quest's name plates, and so is
 *   the second's coloration, which a quest has no words for.
 * - Horns: a Comrade's song helps itself and its hunter, nobody else. The
 *   other Comrade gets it too, as the game gives a Comrade its hunter's flute:
 *   in the same area, and not while it's underground. Nor at 0 health, where
 *   the flute would spare it its knockout.
 * - Comrade Info (START, Reference) is half the screen wide: the second one's
 *   page is drawn beside the first's.
 * - Two Comrades that follow the same hunter walk in the same spot, so the
 *   second is pushed off the first when they overlap. The game doesn't hold a
 *   moved unit back from walls or ledges, so the push is toward the hunter,
 *   and only on the hunter's level.
 */
/* @fpu */
#include "rf.h"
#include "rf-util.h"

/* Hook 8's sites, in the order of src/patches/two-comrades.ts's calls. */
extern const u8 rf_comrades_site[];
/* Found per disc: the unit manager's global, and the quest end's Comrade award past its test. */
extern u8 *const rf_comrades_units[];
extern const u8 rf_comrades_award_tail[];
/*
 * The Comrade list's window layouts (the name box's rows, the list's top) and
 * the instruction that places the help box under the name box.
 */
extern u16 rf_comrades_name_rows;
extern u16 rf_comrades_list_y;
extern u32 rf_comrades_help_y;
/*
 * Comrade Info's lookup of a coloration, `text(town, id)`, and the colorations' message IDs by
 * the record's number. Both only there in town.
 */
extern const u8 rf_comrades_color_text[];
extern const u16 rf_comrades_colors[];
/* The town's frame, `tick(town)`: the town object, whose state (s32 at 0) is 0 with the hunter free. */
extern const u8 rf_comrades_town[];
extern const u8 rf_comrades_effect[]; /* rf_sparkle's */
void sceKernelDcacheWritebackAll(void);
void sceKernelIcacheInvalidateAll(void);
/* perks-felyne.c: whether the perk is owned. Without it, the game takes its one Comrade. */
u32 rf_two_comrades_owned(void);
u32 rf_two_comrades_built(void) { return 1; }

enum {
  SPAWN,
  COAT,
  PLATE,
  PLATE_TEXT,
  AWARD,
  TAUGHT,
  LIST_INPUT,
  LIST_NAME,
  LIST_DRAW,
  LIST_NONE,
  LIST_FIRST,
  INFO,
  INFO_MARK,
  HORN_HEAL,
  HORN_BIG_HEAL,
  HORN_DEMON,
  HORN_ARMOR,
  HORN_CURE,
  SITES
};

#define ACTIVE 3
#define COMING 2        /* record +0 */
#define NAME_ID 1       /* record +1 */
#define COLOR_ID 2      /* record +2, s8: its coloration */
#define NAME_BYTES 20
#define SAVE_COMRADE_COLOR (SAVE_COMRADE_NAME + NAME_BYTES) /* the last chosen one's */

#define UNIT_POSITIONS 3
static const u16 unit_positions[UNIT_POSITIONS] = {0x40, 0x200, 0x210}; /* x, y, z floats */
#define APART 130.0f /* closer than this, the second is pushed away */
#define PUSH 5.0f    /* by this much a frame */

static struct rf_save_data *data;
static u8 *save;
static u8 *second;       /* this quest's second Comrade unit */
static const u8 *plate;  /* the name to print on the name plate being drawn */
static u8 before;        /* the coming bits as the list last took input, a bit a record */
static u8 picked;        /* a Comrade was just chosen */
/* Whose names and colorations the save and `data` have in words: 1 once known, their IDs (town_frame). */
#define WORDED 6
static u8 worded[WORDED];
static u32 info_x;       /* how far right the Comrade Info page being drawn is moved */

static u8 *record(u32 i) { return save + SAVE_COMRADES + FELYNE_BYTES * i; }
static u32 coming(void) {
  u32 mask = 0;
  for (u32 i = 0; i < ACTIVE; i++) {
    if (record(i)[0] & COMING) mask |= 1u << i;
  }
  return mask;
}
static void set_coming(u32 mask) {
  for (u32 i = 0; i < ACTIVE; i++) {
    u8 *r = record(i);
    r[0] = (u8)((r[0] & ~COMING) | ((mask >> i) & 1 ? COMING : 0));
  }
}
static s32 lowest(u32 mask) {
  for (s32 i = 0; i < ACTIVE; i++) {
    if ((mask >> i) & 1) return i;
  }
  return -1;
}
/* The second Comrade's record: the other chosen one, or -1. */
static s32 other(void) {
  if (!rf_two_comrades_owned()) return -1;
  const u32 mask = coming();
  return mask & (mask - 1) ? lowest(mask & (mask - 1)) : -1;
}

static u32 game(const struct rf_menu *m) {
  return ((u32 (*)(u32, u32, u32, u32))m->game)(m->args[0], m->args[1], m->args[2], m->args[3]);
}
/* The game's call with only record `i` coming, so the game takes it for the Comrade. */
static u32 as(u32 i, const struct rf_menu *m) {
  const u32 had = coming();
  set_coming(1u << i);
  const u32 result = game(m);
  set_coming(had);
  return result;
}

/* --- Names --- */

static const u8 unknown[] = "- - - -";

static void copy_name(u8 *to, const u8 *from) {
  u32 b = 0;
  for (; b < NAME_BYTES - 1 && from[b]; b++) to[b] = from[b];
  for (; b < NAME_BYTES; b++) to[b] = 0;
}

static const u8 *kept_name(const u8 *r) {
  for (u32 k = 0; k < ACTIVE; k++) {
    if (data->comrade_name_ids[k] == r[NAME_ID] && data->comrade_names[k][0]) {
      return data->comrade_names[k];
    }
  }
  return 0;
}
/* Whether an Active record has this name id. */
static u32 active_name(u8 id) {
  for (u32 i = 0; i < ACTIVE; i++) {
    if (record(i)[NAME_ID] == id) return 1;
  }
  return 0;
}
/*
 * The save's name, kept as record `i`'s: by its name id, as records move in
 * the roster, in the entry that has the id, else one no Active record needs.
 */
static void keep_name(u32 i) {
  const u8 *from = save + SAVE_COMRADE_NAME;
  const u8 id = record(i)[NAME_ID];
  u32 at = i;
  for (u32 k = 0; k < ACTIVE; k++) {
    if (!data->comrade_names[k][0] || !active_name(data->comrade_name_ids[k])) at = k;
  }
  for (u32 k = 0; k < ACTIVE; k++) {
    if (data->comrade_names[k][0] && data->comrade_name_ids[k] == id) at = k;
  }
  data->comrade_name_ids[at] = id;
  for (u32 b = 0; b < NAME_BYTES; b++) data->comrade_names[at][b] = b < NAME_BYTES - 1 ? from[b] : 0;
}
/* A record's coloration in words, or 0 for none. Only with the hunter free in town (town_frame). */
static const u8 *color_text(const u8 *town, const u8 *r) {
  const s32 id = (s8)r[COLOR_ID];
  if (id < 0) return 0;
  return ((const u8 *(*)(const u8 *, u32))(const void *)rf_comrades_color_text)(town, rf_comrades_colors[id]);
}
/* The save's one name is the first Comrade's, as the game takes it. */
static void name_first(void) {
  const s32 i = lowest(coming());
  const u8 *first = i < 0 ? 0 : kept_name(record((u32)i));
  if (!first) return;
  for (u32 b = 0; b < NAME_BYTES; b++) save[SAVE_COMRADE_NAME + b] = first[b];
}
/*
 * tick(town), every frame there: the save's one name and coloration are made the first
 * Comrade's, and the second's coloration kept, all in words for a quest, whenever those coming
 * along have changed. The game registers town's messages before they're read in, so only once
 * the hunter is free.
 */
static void town_frame(const u8 *town) {
  if (!rf_in_ram_words(town) || *(const s32 *)town != TOWN_FREE) return;
  const s32 i = lowest(coming()), next = other();
  if (i < 0) return;
  const u8 *first = record((u32)i), *also = next < 0 ? 0 : record((u32)next);
  const u8 now[WORDED] = {1,
                          first[NAME_ID],
                          first[COLOR_ID],
                          also != 0,
                          also ? also[NAME_ID] : 0,
                          also ? also[COLOR_ID] : 0};
  u32 changed = 0;
  for (u32 b = 0; b < WORDED; b++) {
    changed |= now[b] ^ worded[b];
    worded[b] = now[b];
  }
  if (!changed) return;
  name_first();
  const u8 *text = color_text(town, first);
  copy_name(save + SAVE_COMRADE_COLOR, text ? text : unknown);
  if (!also) return;
  text = color_text(town, also);
  copy_name(data->comrade_color, text ? text : unknown);
  data->comrade_color_id = also[COLOR_ID];
}

/* --- Comrade Info --- */

static u8 *alive(void);

#define INFO_W 224 /* a page's width: two fill the screen */

/*
 * page(menu, x, y, record, 0), for the first Comrade: drawn for each. In a quest it prints
 * the save's one name and coloration, so they're each one's own while its page is drawn.
 * Its attack and defense are the unit's in slot 1, whatever the record, and the record's with
 * none there: the second's is put there for its page, and in town, where a hunter online can
 * stand in it (village-ghosts.c), none is. But this hunter's own unit, there for one who joined
 * a hall second, stays: its Comrade skills add to both.
 */
static void info(struct rf_menu *m) {
  u8 *units = *rf_comrades_units;
  u8 **slots = rf_in_ram_words(units) && save[SAVE_HUNTER] != 1 ? (u8 **)(units + UNITS_SLOTS) : 0;
  u8 *const had_unit = slots ? slots[1] : 0;
  const u32 quest = rf_game_task_loaded() != 0;
  if (slots && !quest) slots[1] = 0;
  m->handled = 1;
  const s32 next = other();
  if (next < 0) {
    m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
    if (slots) slots[1] = had_unit;
    return;
  }
  const s32 chosen[2] = {lowest(coming()), next};
  u8 *name = save + SAVE_COMRADE_NAME, *color = save + SAVE_COMRADE_COLOR;
  u8 had[2][NAME_BYTES];
  for (u32 b = 0; b < NAME_BYTES; b++) had[0][b] = name[b], had[1][b] = color[b];
  /* Chosen before this was kept, the save's coloration may be either's. */
  const u32 known = data->comrade_color[0] && data->comrade_color_id == record((u32)next)[COLOR_ID];
  for (u32 n = 0; n < 2; n++) {
    const u8 *r = record((u32)chosen[n]);
    const u8 *own = kept_name(r);
    /* The list keeps the first's name before a second can be chosen; without one, the save's is its own. */
    if (own || n) copy_name(name, own ? own : unknown);
    if (!known || n) copy_name(color, known ? data->comrade_color : unknown);
    info_x = n * INFO_W;
    if (n && slots && quest) slots[1] = alive();
    m->result = (s32)rf_forward(m, m->args[0], m->args[1] + info_x, m->args[2], (u32)r);
    for (u32 b = 0; b < NAME_BYTES; b++) name[b] = had[0][b], color[b] = had[1][b];
  }
  info_x = 0;
  if (slots) slots[1] = had_unit;
}

/* --- Choosing, in the Comrade list --- */

/*
 * Each frame the list takes input, before it acts on it. After a pick the
 * game has left only the picked one coming, with its name in the save.
 */
static void list_input(void) {
  worded[0] = 0; /* a pick writes the save's */
  if (picked) {
    picked = 0;
    const s32 chosen = lowest(coming());
    if (chosen >= 0) {
      keep_name((u32)chosen);
      const u32 prior = before & ~(1u << chosen);
      const u32 last = data->comrade_last - 1u;
      const s32 keep = last < ACTIVE && ((prior >> last) & 1) ? (s32)last : lowest(prior);
      if (keep >= 0 && rf_two_comrades_owned()) set_coming((1u << chosen) | (1u << keep));
      data->comrade_last = (u8)(chosen + 1);
      name_first();
    }
  }
  const u32 mask = coming();
  /* The perk refunded with two chosen: the first stays, as the game takes it. */
  if ((mask & (mask - 1)) && !rf_two_comrades_owned()) {
    set_coming(mask & -mask);
    name_first();
  }
  before = (u8)coming();
  /* A Comrade chosen on a disc without this: the save's name is its own. */
  if (before && !(before & (before - 1))) {
    const u32 i = (u32)lowest(before);
    if (!kept_name(record(i))) keep_name(i);
  }
}

/* --- The list's name box --- */

#define ROW 16      /* a line in the game's windows */
#define LIST_Y 102  /* the list's top, as the game has it */
#define HELP_Y 62   /* and the help box's, the immediate of `addiu $s0, $zero, y` */
#define ADDIU_S0 0x24100000u

/*
 * Owning the perk, the name box has a line for each Comrade, and the windows
 * under it sit a line lower. The overlay is read again each visit to town, so
 * these are set as the list is drawn.
 */
static void list_layout(void) {
  const u32 down = rf_two_comrades_owned() ? ROW : 0;
  rf_comrades_name_rows = down ? 2 : 1;
  rf_comrades_list_y = (u16)(LIST_Y + down);
  volatile u32 *help = &rf_comrades_help_y;
  const u32 word = ADDIU_S0 | (HELP_Y + down);
  if (*help != word) {
    *help = word;
    sceKernelDcacheWritebackAll();
    sceKernelIcacheInvalidateAll();
  }
}

/*
 * print(printer, x, y, name): the name box's first line, the game's, with the
 * second Comrade under it; or, with none chosen, the game's dashes on both.
 */
static void list_names(struct rf_menu *m, u32 none) {
  if (!rf_two_comrades_owned()) return;
  m->handled = 1;
  m->result = (s32)game(m);
  const s32 next = other();
  const void *under = none ? (const void *)m->args[3] : 0;
  if (next >= 0) under = kept_name(record((u32)next));
  if (!under) return;
  ((u32 (*)(u32, u32, u32, const void *))m->game)(m->args[0], m->args[1], m->args[2] + ROW, under);
}

/* --- The quest --- */

static void spawn(struct rf_menu *m) {
  second = 0;
  const s32 next = other();
  if (next < 0) return;
  u8 **slots = (u8 **)(m->args[0] + UNITS_SLOTS);
  m->handled = 1;
  m->result = (s32)game(m);
  u8 *first = slots[1];
  if (!first || first[UNIT_TYPE] != TYPE_COMRADE || slots[2]) return;
  slots[1] = 0;
  as((u32)next, m);
  u8 *unit = slots[1];
  slots[1] = first;
  if (!unit) return;
  slots[2] = unit;
  unit[UNIT_SLOT] = 2;
  second = unit;
}

/* The second unit, while it's still in the quest. */
static u8 *alive(void) {
  u8 *units = *rf_comrades_units;
  if (!second || !units) return 0;
  u8 *const *slots = (u8 *const *)(units + UNITS_SLOTS);
  return slots[2] == second && second[UNIT_TYPE] == TYPE_COMRADE && second[UNIT_SLOT] == 2 ? second
                                                                                          : 0;
}

static float root(float v) {
  float r;
  __asm__("sqrt.s %0, %1" : "=f"(r) : "f"(v));
  return r;
}

static void frame(u8 *hud) {
  (void)hud;
  u8 *unit = alive();
  if (!unit || !rf_played(save)) return;
  u8 *const *slots = (u8 *const *)(*rf_comrades_units + UNITS_SLOTS);
  const u8 *hunter = slots[0], *first = slots[1];
  if (!hunter || !first) return;
  const float *a = (const float *)(first + UNIT_POSITION);
  const float *b = (const float *)(unit + UNIT_POSITION);
  const float *h = (const float *)(hunter + UNIT_POSITION);
  const float dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  if (dx * dx + dz * dz >= APART * APART || dy >= APART || dy <= -APART) return;
  /* From the first Comrade to the hunter: ground the hunter can likely be reached over. */
  float x = h[0] - a[0], z = h[2] - a[2];
  const float up = h[1] - a[1];
  if (up >= APART || up <= -APART) return;
  const float far = x * x + z * z;
  if (far < 1.0f) {
    x = PUSH, z = 0.0f; /* on the hunter's very spot: any way will do */
  } else {
    const float scale = PUSH / root(far);
    x *= scale, z *= scale;
  }
  for (u32 k = 0; k < UNIT_POSITIONS; k++) {
    float *p = (float *)(unit + unit_positions[k]);
    p[0] += x;
    p[2] += z;
  }
}

/* --- Horns --- */

#define SONG_PLAYING 1 /* CM_STATE */
#define SONG_SOUNDED 2
/* What each song gives, as the game has it for the Comrade that plays it. */
#define SONG_HEAL 20
#define SONG_BIG_HEAL 40
#define SONG_ATTACK 10
#define SONG_DEFENSE 40
#define SONG_FRAMES 5400

/* A Comrade's unit, where a song writes. */
#define ATTACK_UP 0x3d4      /* u8 */
#define DEFENSE_UP 0x3d8     /* u8 */
#define POISON_TIME 0x388    /* u16 */
#define FLAG_POISONED 0x8000 /* PERSON_FLAGS */
#define VTABLE_HEAL 0x68     /* heal(unit, health) */

/* The other of the two Comrades on the quest, or 0. */
static u8 *partner(const u8 *unit) {
  u8 *also = alive();
  if (!also) return 0;
  u8 *first = ((u8 **)(*rf_comrades_units + UNITS_SLOTS))[1];
  if (!first || first[UNIT_TYPE] != TYPE_COMRADE) return 0;
  return unit == also ? first : unit == first ? also : 0;
}

/* song(unit, big), each frame of a Comrade's horn: as it sounds, the other Comrade's share. */
static void horn(struct rf_menu *m, u32 k) {
  const u8 *unit = (const u8 *)m->args[0];
  u8 *to = partner(unit);
  if (!to) return;
  const u32 was = unit[CM_STATE];
  m->handled = 1;
  m->result = (s32)game(m);
  if (was != SONG_PLAYING || unit[CM_STATE] != SONG_SOUNDED) return;
  u32 *flags = (u32 *)(to + PERSON_FLAGS);
  if (*(const u16 *)(to + UNIT_AREA) != *(const u16 *)(unit + UNIT_AREA)) return;
  /* At 0 health it's about to burrow away beaten: healed first, it would only rest (EU 0x09A77FA4). */
  if ((*flags & PERSON_UNDERGROUND) || *(const s16 *)(to + UNIT_HP) <= 0) return;
  if (k == HORN_HEAL || k == HORN_BIG_HEAL) {
    /* Under Soullink each one's heal adds to the one health, as the hunter's Health Flute does. */
    const u8 *const *vtable = *(const u8 *const **)to;
    rf_call8(vtable[VTABLE_HEAL / 4], (u32)to, k == HORN_HEAL ? SONG_HEAL : SONG_BIG_HEAL, 0, 0, 0, 0, 0, 0);
    rf_sparkle(rf_comrades_effect, to, FX_HEAL);
  } else if (k == HORN_DEMON) {
    to[ATTACK_UP] = SONG_ATTACK;
    *(u16 *)(to + PERSON_ATTACK_TIME) = SONG_FRAMES;
    rf_sparkle(rf_comrades_effect, to, FX_ATTACK);
  } else if (k == HORN_ARMOR) {
    s16 *down = (s16 *)(to + HUNTER_DEFENSE_DOWN);
    if (*down) {
      *down = 0; /* clears that instead */
    } else {
      to[DEFENSE_UP] = SONG_DEFENSE;
      *(u16 *)(to + PERSON_DEFENSE_TIME) = SONG_FRAMES;
    }
    rf_sparkle(rf_comrades_effect, to, FX_DEFENSE);
  } else {
    *(u16 *)(to + POISON_TIME) = 0;
    *flags &= ~(u32)FLAG_POISONED;
    rf_sparkle(rf_comrades_effect, to, FX_CURE);
  }
}

/* --- The quest's end --- */

/*
 * The game's Comrade award, from just past the quest results step's
 * prologue: the same frame, then into the code at its "is a Comrade along"
 * test. Its epilogue returns here's caller.
 */
__attribute__((naked, noinline)) static void award(void) {
  __asm__(".set push\n.set noreorder\n"
          "addiu $sp, $sp, -0x30\n"
          "sw $31, 0x2c($sp)\n"
          "sw $23, 0x28($sp)\n"
          "sw $22, 0x24($sp)\n"
          "sw $21, 0x20($sp)\n"
          "sw $20, 0x1c($sp)\n"
          "sw $19, 0x18($sp)\n"
          "sw $18, 0x14($sp)\n"
          "sw $17, 0x10($sp)\n"
          "sw $16, 0x0c($sp)\n"
          "lui $25, %hi(rf_comrades_award_tail)\n"
          "addiu $25, $25, %lo(rf_comrades_award_tail)\n"
          "jr $25\n"
          "nop\n"
          ".set pop");
}

static void quest_end(struct rf_menu *m) {
  const s32 next = other();
  if (next < 0) return;
  m->handled = 1;
  m->result = (s32)game(m);
  const u32 had = coming();
  set_coming(1u << next);
  award();
  set_coming(had);
}

/* The skills a quest's monsters teach: taught(object, record). */
static void taught(struct rf_menu *m) {
  const s32 next = other();
  if (next < 0 || !m->args[1]) return;
  m->handled = 1;
  m->result = (s32)game(m);
  ((u32 (*)(u32, u32))m->game)(m->args[0], (u32)record((u32)next));
}

static void call(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  const u32 k = m->site - (u32)rf_comrades_site;
  if (!save) return;
  if (m->game == rf_comrades_town) town_frame((const u8 *)m->args[0]);
  if (k >= SITES) return;
  if (k == SPAWN) {
    spawn(m);
  } else if (k == COAT) {
    /* The unit's update reads its coat from the record. */
    const s32 next = other();
    const u8 *unit = alive();
    if (next < 0 || !unit || (const u8 *)m->args[0] != unit) return;
    m->handled = 1;
    m->result = (s32)as((u32)next, m);
  } else if (k == PLATE) {
    /* draw(hud, unit, x, y): a name plate. */
    const u8 *unit = (const u8 *)m->args[1];
    if (!alive() || !unit || unit[UNIT_TYPE] != TYPE_COMRADE) return;
    const u32 mask = coming();
    const s32 i = unit == second ? other() : lowest(mask);
    if (i < 0) return;
    plate = kept_name(record((u32)i));
    m->handled = 1;
    m->result = (s32)game(m);
    plate = 0;
  } else if (k == PLATE_TEXT) {
    /* print(printer, name), inside a Comrade's name plate. */
    if (!plate) return;
    m->handled = 1;
    m->result = (s32)((u32 (*)(u32, const u8 *))m->game)(m->args[0], plate);
  } else if (k == AWARD) {
    quest_end(m);
  } else if (k == TAUGHT) {
    taught(m);
  } else if (k == LIST_INPUT) {
    list_input();
  } else if (k == LIST_NAME) {
    picked = 1; /* strcpy(the save's name, the picked Comrade's), as the pick is made */
  } else if (k == LIST_DRAW) {
    list_layout();
  } else if (k == LIST_NONE || k == LIST_FIRST) {
    list_names(m, k == LIST_NONE);
  } else if (k == INFO) {
    info(m);
  } else if (k == INFO_MARK) {
    /* sprite(menu, x, y, w, h, id): the page's paw mark, at a place of the screen's. */
    if (!info_x) return;
    m->handled = 1;
    m->result = (s32)rf_forward(m, m->args[0], m->args[1] + info_x, m->args[2], m->args[3]);
  } else {
    horn(m, k); /* HORN_HEAL to HORN_CURE */
  }
}

void rf_two_comrades_init(u32 reason, u8 *s) {
  (void)reason;
  data = rf_save_data();
  save = data ? s : 0;
  second = 0;
  plate = 0;
  picked = 0;
  before = 0;
  info_x = 0;
  worded[0] = 0;
  rf_on(RF_HOOK_MENU, call);
  rf_on(RF_HOOK_QUEST_FRAME, frame);
}
