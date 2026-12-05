/*
 * Snappy Litter! (quests.overrun): a Guild quest where a pack of
 * Velocidromes is out at once. See src/patches/overrun.ts, which picks the
 * quest it starts from and finds the game's addresses below on each disc, and
 * docs/quests.md, "Snappy Litter!".
 *
 * The quest. Its ID has no quest file: when the game loads it (the quest
 * load hook), the ID is swapped for a Velocidrome hunt (the template), whose
 * file the game reads as usual, and the decrypted file is rewritten after the
 * load: its ID, text, money and the goal's count, one for each of the pack.
 * A template with more than one Velocidrome (one after another on a track)
 * has its list ended after the first, so the pack is all there is.
 *
 * The pack. The game has two tracks of large monsters, so a quest has at most
 * two out at once; the others are let out by calling the game's own spawn,
 * spawn(monsters, record), with records of their own. It's the call the
 * game's tracks make: it sets up a unit in a free slot (any slot past the
 * tracks' takes a large monster) and places it from the record. Once the
 * template's Velocidrome is out, the others come one a frame around where it
 * started, from copies of its record, each with an index of its own (+0x2C).
 * Those indexes are how a kill finds its record: the game looks a unit up in
 * the quest's load list (quest +0x71C, the template's file's tables), so the
 * list is copied with an entry for the pack's records added, and is put back
 * if the game ever sets another. Every kill counts for the goal, which is to
 * hunt a Velocidrome as many times as there are in the pack; if some of the
 * pack never find a free slot, the goal is lowered to the ones that came.
 * Each of the others takes the first one's difficulty row and health, which
 * the spawn doesn't set from the record.
 */
#include "rf.h"

/* Found or built per disc (src/patches/overrun.ts). */
extern const u8 rf_overrun_data[];  /* the tables, linked after the code */
extern u16 *rf_overrun_lists[];     /* the boards' list pointer table */
extern u8 rf_overrun_default_buf[]; /* where the loader decrypts with buf 0 */
extern const u8 rf_overrun_spawn[]; /* spawn(monsters, record): a unit from a large monster record */
extern u8 *const rf_monsters[];     /* the monster manager */
extern const u8 rf_overrun_test[];  /* 2: testing: first on the Village Chief's board */

#define NO_FILE 0xffff

/* The quest object (HUD + 0x1220). */
#define HUD_QUEST 0x1220
#define Q_STATE 0x0 /* 0 under way */
#define Q_FILE 0x50
#define Q_LOAD_LIST 0x71c /* {u32 1, u32 0, u32 small records, u32 large records}, offsets from the file; to +8 == 0 */
#define Q_TRACK 0x768     /* track 0: its record pointers first */
#define Q_GOAL_LEFT 0x72e /* s16: the goal's count still to go, then as set */
#define Q_GOAL_SET 0x73e
#define ENTRY 16
#define MAX_ENTRIES 31

/* A large monster record (60 bytes). */
#define R_PLACE 0x1c /* rotation, then x, y, z */
#define R_X 0x20
#define R_Z 0x28
#define R_INDEX 0x2c
#define R_STATE 0x2e /* s16: 2 to come */
#define R_HP 0x32
#define R_SLOT 0x34 /* the unit slot it's out in, 0xff before */
#define RECORD 60
/* The pack's indexes, past any a quest file's records have. */
#define FIRST_INDEX 0x40

/* A unit: its difficulty row (attack, defense and health from the quest's
 * table), and its health and maximum, set once from that row. */
#define U_ROW 0x4bc /* s8 */
#define U_HP 0x2e4
#define U_MAX_HP 0x41e

/* The monster manager's unit slots. */
#define UNITS 0x1220
#define SLOTS 20

/* Quest file fields. */
#define F_GOAL 0x6c /* {u32 flags, u16 id, s16 count} */
#define F_QUEST_TYPE 76
#define F_FEE 80
#define F_REWARD 84
#define F_PENALTY 88
#define F_STRINGS 96
#define F_QUEST_ID 100
#define F_STARS 102
#define STORY ((1u << 25) | (1u << 26))

/* The tables (src/patches/overrun.ts). */
struct data {
  u32 magic;
  u16 id, template_id;
  u8 stars, extras;
  u16 list;       /* its board's index in the pointer table */
  u32 fee, reward, penalty;
  u32 board_list; /* the board's list in the EBOOT */
  u32 text_off;   /* title, goal, fail, details, monsters, client */
  u32 text_at;    /* where in the file they go: the template's own text */
  u32 cut;        /* the template's second Velocidrome record, made the list's end; 0 if none */
};
#define DATA_MAGIC 0x3144524f /* "ORD1" */
#define MAX_EXTRAS 7

/* Where the pack comes out: a ring around where the first one starts. */
#define RING 700.0f
static const float ring[MAX_EXTRAS][2] = {
    {1.0000f, 0.0000f},  {0.6235f, 0.7818f},   {-0.2225f, 0.9749f}, {-0.9010f, 0.4339f},
    {-0.9010f, -0.4339f}, {-0.2225f, -0.9749f}, {0.6235f, -0.7818f},
};

static const struct data *data(void) {
  const struct data *d = (const struct data *)rf_overrun_data;
  return d->magic == DATA_MAGIC ? d : 0;
}
static u32 extras(void) {
  u32 n = data()->extras;
  return n < MAX_EXTRAS ? n : MAX_EXTRAS;
}

static void put16(u8 *at, u32 v) {
  at[0] = (u8)v;
  at[1] = (u8)(v >> 8);
}
static void put32(u8 *at, u32 v) {
  put16(at, v);
  put16(at + 2, v >> 16);
}
static u32 get16(const u8 *at) { return at[0] | at[1] << 8; }
static u32 get32(const u8 *at) { return get16(at) | get16(at + 2) << 16; }

static u32 copy_string(u8 *to, const u8 *from) {
  u32 n = 0;
  do to[n] = from[n];
  while (from[n++]);
  return n;
}
static const u8 *next_string(const u8 *s) {
  while (*s) s++;
  return s + 1;
}

enum { OFF, WAITING, SPAWNING, OUT };

static struct {
  u8 phase;
  u8 pending; /* a load to patch */
  u8 depart;
  u8 spawned; /* of the pack, so far */
  u16 tries;
  u8 *q;
} run;
static u16 list[82];
/* The pack's records, then the end of the list (an emID of 0xffff). */
static u8 records[MAX_EXTRAS * RECORD + 4] __attribute__((aligned(4)));
static u32 load_list[(MAX_ENTRIES + 2) * ENTRY / 4];

/* --- The quest file. --- */

/* The six strings, one block every language slot points at, in the template's text. */
static void write_text(u8 *quest, u32 at) {
  const u8 *text = rf_overrun_data + data()->text_off;
  u32 ptrs[6];
  u32 p = at;
  for (u32 k = 0; k < 6; k++) {
    ptrs[k] = p;
    p += copy_string(quest + p, text);
    text = next_string(text);
  }
  p = (p + 3) & ~3u;
  const u32 block = p;
  for (u32 k = 0; k < 6; k++, p += 4) put32(quest + p, ptrs[k]);
  const u32 langs = p;
  for (u32 k = 0; k < 7; k++, p += 4) put32(quest + p, block);
  put32(quest + F_STRINGS, langs);
}

static void patch(u8 *quest) {
  const struct data *d = data();
  put16(quest + F_QUEST_ID, d->id);
  quest[F_STARS] = d->stars;
  put32(quest + F_QUEST_TYPE, get32(quest + F_QUEST_TYPE) & ~STORY);
  put32(quest + F_FEE, d->fee);
  put32(quest + F_REWARD, d->reward);
  put32(quest + F_PENALTY, d->penalty);
  put16(quest + F_GOAL + 6, extras() + 1);
  if (d->cut) put16(quest + d->cut, 0xffff);
  write_text(quest, d->text_at);
}

static void on_load(u8 *arg) {
  struct rf_load *l = (struct rf_load *)arg;
  if (l->phase == RF_LOAD_AFTER) {
    if (run.pending && (l->result & 0xff) == 1) {
      patch(l->buf ? l->buf : rf_overrun_default_buf);
      run.pending = 0;
      if (run.depart) {
        run.phase = WAITING;
        run.q = l->quest;
        run.spawned = 0;
        run.tries = 0;
      }
    }
    return;
  }
  const struct data *d = data();
  if ((l->id & 0xffff) != d->id) {
    if (l->quest[RF_QUEST_LOADER_STEP] == 0) run.phase = OFF, run.pending = 0;
    return;
  }
  if (l->quest[RF_QUEST_LOADER_STEP] == 0) {
    run.depart = l->phase == RF_LOAD_DEPART;
    run.phase = OFF;
    put16(l->quest + RF_QUEST_LOADED_FILE, NO_FILE);
    run.pending = 1;
  }
  l->id = d->template_id;
}

/* Puts the quest on its board's list: a copy, since the lists are packed. */
static void add_to_board(void) {
  const struct data *d = data();
  const u32 test = (u32)rf_overrun_test == 2;
  const u16 *from = rf_overrun_lists[d->list];
  /* Another feature's copy (the endless hunts') is kept; a stale one of ours isn't. */
  if (from == list || !from || !from[0]) from = (const u16 *)d->board_list;
  u32 m = 0;
  if (test) list[m++] = d->id;
  for (u32 i = 0; from[i] && m < 80; i++) {
    if (from[i] != d->id) list[m++] = from[i];
  }
  /* The town shows at most 80. */
  if (!test) {
    if (m > 79) m = 79;
    list[m++] = d->id;
  }
  list[m] = 0;
  rf_overrun_lists[d->list] = list;
}

/* --- The pack. --- */

static u8 *unit(u32 slot) {
  u8 *m = *rf_monsters;
  return m && slot < SLOTS ? *(u8 **)(m + UNITS + slot * 4) : 0;
}

/* The pack's records, from the first one's: out from a ring around where it starts. */
static void make_records(const u8 *first) {
  for (u32 k = 0; k < extras(); k++) {
    u8 *rec = records + k * RECORD;
    for (u32 b = 0; b < RECORD; b++) rec[b] = first[b];
    put16(rec + R_INDEX, FIRST_INDEX + k);
    put16(rec + R_STATE, 2);
    put16(rec + R_HP, 0xffff);
    rec[R_SLOT] = 0xff;
    float *x = (float *)(rec + R_X);
    float *z = (float *)(rec + R_Z);
    *x += ring[k][0] * RING;
    *z += ring[k][1] * RING;
  }
  put32(records + extras() * RECORD, 0xffff);
}

/* The quest's load list with an entry for the pack's records, as the quest's own list is now. */
static void keep_list(u8 *q) {
  u32 *now = *(u32 **)(q + Q_LOAD_LIST);
  if (now == load_list || !now) return;
  u8 *file = *(u8 **)(q + Q_FILE);
  u32 n = 0;
  while (n <= MAX_ENTRIES && now[n * 4 + 2]) n++;
  /* An entry needs a small monster table to be read: the first one's. A list
   * too long for the copy is left whole, rather than losing its tail. */
  if (n == 0 || n > MAX_ENTRIES) return;
  for (u32 k = 0; k < n * 4; k++) load_list[k] = now[k];
  load_list[n * 4] = 1;
  load_list[n * 4 + 1] = 0;
  load_list[n * 4 + 2] = load_list[2];
  load_list[n * 4 + 3] = (u32)records - (u32)file;
  for (u32 w = 0; w < 4; w++) load_list[(n + 1) * 4 + w] = 0;
  *(u32 **)(q + Q_LOAD_LIST) = load_list;
}

/* Tries for a free slot, a frame each, before giving the rest up. */
#define MAX_TRIES 600

/* One of the pack, as tough as the first: the game takes a unit's row from
 * its record only in the tracks' slots (EBOOT EU 0x08872FB8); past them it
 * is the quest's default (quest +0x7C0), another row. The health is worked
 * out once, at the spawn. */
static void match_first(u8 *extra, u8 *rec, const u8 *first) {
  const u8 *one = unit(first[R_SLOT]);
  if (!one) return;
  extra[U_ROW] = one[U_ROW];
  const u32 max = get16(one + U_MAX_HP);
  put16(extra + U_MAX_HP, max);
  put16(extra + U_HP, max);
  put16(rec + R_HP, max);
}

/* The pack that never came out: the goal is the ones that did. */
static void short_goal(u8 *q) {
  const s32 missing = (s32)(extras() - run.spawned);
  const s32 left = (s16)get16(q + Q_GOAL_LEFT) - missing;
  const s32 set = (s16)get16(q + Q_GOAL_SET) - missing;
  put16(q + Q_GOAL_LEFT, left > 0 ? (u32)left : 0);
  put16(q + Q_GOAL_SET, set > 0 ? (u32)set : 0);
}

static void quest_frame(u8 *hud) {
  if (run.phase == OFF || run.phase == OUT) {
    if (run.phase == OUT && hud + HUD_QUEST == run.q && run.q[Q_STATE] == 0) keep_list(run.q);
    return;
  }
  u8 *q = hud + HUD_QUEST;
  if (q != run.q || q[Q_STATE] != 0) return;
  const u8 *first = *(u8 **)(q + Q_TRACK);
  if (!first) return;
  if (run.phase == WAITING) {
    /* The template's Velocidrome is out: its record has its slot. */
    if (first[R_SLOT] >= SLOTS || !unit(first[R_SLOT])) return;
    make_records(first);
    run.phase = SPAWNING;
  }
  keep_list(q);
  if (run.spawned >= extras() || ++run.tries > MAX_TRIES) {
    if (run.spawned < extras()) short_goal(q);
    run.phase = OUT;
    return;
  }
  u8 *rec = records + run.spawned * RECORD;
  u8 *extra = ((u8 * (*)(u8 *, u8 *)) rf_overrun_spawn)(*rf_monsters, rec);
  if (extra) {
    match_first(extra, rec, first);
    run.spawned++;
  }
}

void rf_overrun_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  run.phase = OFF;
  run.pending = 0;
  if (!data()) return;
  add_to_board();
  rf_on(RF_HOOK_QUEST_LOAD, on_load);
  rf_on(RF_HOOK_QUEST_FRAME, quest_frame);
}
