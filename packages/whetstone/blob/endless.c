/*
 * The endless hunts (quests.endless): a quest for each rank on the Guild's
 * boards where one large monster after another comes, until the hunter ends
 * the quest. See src/patches/endless.ts, which picks the quests they start
 * from, the monsters, their start points, levels and rewards, and finds the
 * game's addresses below on each disc; and docs/quests.md, "Endless hunts".
 * Each quest has tables of its own; `loaded` is the one loaded.
 *
 * The quest. Its ID has no quest file: when the
 * game loads it (the quest load hook), the ID is swapped for a plain hunt on
 * the same map (the template), whose file the game reads as usual, and the
 * decrypted file is rewritten after the load: its ID, text and money, and
 * five waves of one large monster each in the buffer's free tail. The first
 * is the run's first monster; the others are there for the memory the game
 * sets aside at the load, which it sizes for the largest model and sounds of
 * a track's waves: they're the pool's largest.
 *
 * The run. Once the quest starts, the track keeps two waves: the monster
 * under way at 0 and the next at 1, held back by its "load requested" byte.
 * When the monster dies or is captured a break of two minutes starts (from
 * the kill, as a body stays a minute or more), with the clock stopped,
 * supplies delivered and a short pop-up saying what's next; after it, and once the
 * body is gone (the game then moves the track on to wave 1), the next wave is
 * let go, arrives in under a second, and is marked on the map. A body that's
 * still there then is taken away (clear_body). Then the waves
 * swap places, and the next monster is queued at 1. The goals can't be met,
 * so the quest runs until it's ended here: the START menu's Abandon Quest
 * row (End Quest between hunts), the third faint, or the clock running out.
 * End Quest between hunts keeps every reward; any other end keeps a third.
 * Before the first monster is hunted there's nothing to keep, and every end
 * is the game's own failure: its Abandon Quest, Time Over, or the third faint
 * (the zenny is left at one faint's cost before it, so the game's own count
 * runs out).
 *
 * Online every game runs this by itself, and has to come to the same
 * monsters: they're drawn from one number (`party`) and the hunt's own, never
 * from `rnd`, and online that number is made from the seed the game gives
 * everyone on the quest as it departs.
 *
 * The rewards. The game counts no faints: each takes a third of the quest's
 * zenny reward, and none left fails the quest. So the zenny is kept high and
 * its drops counted; the real pay is put there at the end. Each hunt is
 * noted (species, captured, parts broken), and at the end the game's own
 * reward roll runs once per hunt and roll (more rolls the longer the run),
 * each with that hunt's reward tables and capture and break state, and the
 * results are merged into one pile. Up to 32 kinds go in the game's reward
 * box as usual; more are shown on the same screen in smaller cells (below).
 */
#include "rf.h"
#include "rf-util.h"

/* Found or built per disc (src/patches/endless.ts). */
extern const u8 rf_endless_data[]; /* the tables, linked after the code */
extern u16 *rf_endless_lists[];   /* the boards' list pointer table */
extern u8 rf_endless_default_buf[]; /* where the loader decrypts with buf 0 */
extern const u8 rf_endless_roll[]; /* roll(quest): the quest's rewards into the reward box */
extern const u8 rf_endless_test[]; /* 2: testing: first on the Village Chief's board, rewards x4 */
extern u8 *const rf_endless_net[];       /* the global holding the network state */
extern const u8 rf_endless_net_online[]; /* its online word's offset, a number */
extern const u8 rf_endless_net_seed[];   /* the seed everyone on an online quest has: SEED_BYTES */
extern const u8 rf_pouch_slot[]; /* slot(save, k): the pouch's slot k, {u16 item, s16 amount} */
/* pouch-slots.c's, where it's linked: the live pouch and its slots, 24 to 48. */
__attribute__((weak)) u16 *rf_pouch_live(void);
__attribute__((weak)) u32 rf_pouch_size(void);
extern u8 *const rf_save_object[];
u32 sceKernelGetSystemTimeLow(void);

#define NO_FILE 0xffff
#define SEED_BYTES 15

/* The quest object (HUD + 0x1220, `q`). */
#define BANNER 1
#define TICKS_PER_MINUTE 1800

/* A large monster record (60 bytes). */
#define R_EM 0x0
#define R_SMALL 0x35
#define RECORD 60

/* A unit's paint, in frames. */
#define PAINT_TIME 18000


/* The tables' layout (src/patches/endless.ts): a count, then a struct data per quest. */
struct dir {
  u32 magic;
  u32 count;
};
struct data {
  u32 magic;
  u16 id, template_id;
  u16 template_size;
  u8 stars, species;
  u32 fee, reward, penalty;
  u32 pay;        /* zenny a hunt, before its multiplier */
  u32 board_list; /* the board's list in the EBOOT */
  u16 list;       /* its index in the pointer table */
  u8 pads[2];     /* the species with the largest model and sounds */
  u32 species_off;
  u32 text_off;   /* title, goal, fail, details, monsters, client */
  u32 supplies_off[3]; /* full, half, small: u16 count, then {u16 item, u16 amount} */
  u32 record_off;      /* the template's first large monster record */
  /*
   * Where the waves go: the template's own text, which the quest no longer
   * uses. The buffer past the file's end doesn't keep them: the game loads
   * other things there as the quest starts.
   */
  u32 waves_off;
};
struct species {
  u8 em, level, small, starts;
  u8 sets, pad[3];
  u32 starts_off; /* per start: u16 stage, u16 0, u32 rotation, f32 x, y, z */
  u32 sets_off;   /* u32 offsets of reward sets */
  u32 name_off;
};
#define DIR_MAGIC 0x32444845  /* "EHD2" */
#define DATA_MAGIC 0x31444845 /* "EHD1" */
#define MAX_QUESTS 3
#define START_BYTES 20

#define AT(type, off) ((const type *)(rf_endless_data + (off)))

static u32 quests(void) {
  const struct dir *dir = AT(struct dir, 0);
  if (dir->magic != DIR_MAGIC) return 0;
  return dir->count < MAX_QUESTS ? dir->count : MAX_QUESTS;
}
static const struct data *quest(u32 k) {
  const struct data *d = AT(struct data, sizeof(struct dir)) + k;
  return d->magic == DATA_MAGIC ? d : 0;
}
static const struct data *by_id(u32 id) {
  for (u32 k = 0; k < quests(); k++) {
    const struct data *d = quest(k);
    if (d && d->id == id) return d;
  }
  return 0;
}
static const struct data *loaded; /* the quest loaded */
static const struct data *data(void) { return loaded; }
static const struct species *species(u32 k) {
  return AT(struct species, data()->species_off) + k;
}

/* Run lengths: limits by hunt (minutes), from the ninth on the last. */
static const u8 minutes[] = {50, 40, 32, 26, 20, 16, 13, 10, 8};
#define MINUTES (sizeof minutes)
#define BREAK_FRAMES (120 * 30)
#define FINISH_FRAMES (3 * 30) /* of the Quest Complete banner, then on to the rewards */
#define LAST_TICKS 60          /* the clock this low ends the run: before the game's Time Over */
#define BANK 900000            /* the quest's zenny while it's under way: faints take from it */
#define FAINTS 3
#define FULL_PAY 3 /* hunts: fewer pay that share of the money */
#define MAX_HUNTS 60

/* Rolls for hunt n (1-based): ×1 for 1-2, ×2 for 3-4, ×3 for 5-6, ×4 from 7. */
static u32 rolls_for(u32 n) { return n >= 7 ? 4 : (n + 1) / 2; }

enum { OFF, SETUP, FIGHT, BREAK, LOAD, FINISHED };
enum { SUPPLY_NONE, SUPPLY_FULL, SUPPLY_HALF, SUPPLY_SMALL };

struct hunt {
  u8 species; /* its index */
  u8 captured;
  u8 broken;
  u8 set; /* its reward set */
};

static u8 *save;
static u32 seed;  /* this game's own rolls */
static u32 party; /* the monsters', the same for everyone on the quest */
static u16 lists[MAX_QUESTS][82];
static struct {
  u8 phase;
  u8 pending; /* a load to patch */
  u8 depart;
  u8 rolled;  /* the first monsters are picked, on accepting */
  u16 id;     /* the ID the quest gets: its own, or (testing) the one accepted */
  u8 first;   /* the first monster's species */
  u8 next;    /* the one queued at wave 1 */
  u8 current; /* the one under way */
  u8 hunts;   /* met so far, the one under way included */
  u8 faints;
  u8 lost;    /* the run ended on a faint, the clock or leaving mid-fight */
  u8 supplied; /* what the break brought */
  u32 bank;    /* the quest's zenny as last set: less is a faint */
  u32 penalty; /* what a faint takes */
  u16 frames; /* in the break, or since the end */
  s32 held;   /* the clock in the break */
  s32 spent;  /* ticks the clock ran in the hunts before the one under way (all of them once it's over) */
  u8 *q;
  u8 *records[2];
} run;
static struct hunt hunts[MAX_HUNTS];
static u8 logged; /* hunts noted */
/*
 * The pouch as the hunter brought it: what a restock tops up to, every slot
 * of it (slots 24 on are in the live pouch).
 */
static u16 pouch_items[RF_POUCH_MAX];
static s16 pouch_amounts[RF_POUCH_MAX];

static u32 rnd(u32 n) {
  seed ^= seed << 13;
  seed ^= seed >> 17;
  seed ^= seed << 5;
  return n ? seed % n : 0;
}

/* A roll about hunt n's monster, the same in every game on the quest whenever it's made. */
enum { ROLL_SPECIES = 1, ROLL_START };
static u32 roll(u32 hunt, u32 what, u32 n) {
  u32 x = party ^ hunt * 0x9e3779b9u ^ what * 0x85ebca6bu;
  x = (x ^ x >> 16) * 0x7feb352du;
  x = (x ^ x >> 15) * 0x846ca68bu;
  x ^= x >> 16;
  return n ? x % n : 0;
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
  while (from[n]) {
    to[n] = from[n];
    n++;
  }
  to[n] = 0;
  return n + 1;
}
static const u8 *next_string(const u8 *s) {
  while (*s) s++;
  return s + 1;
}
static const char *name_of(u32 k) { return (const char *)(rf_endless_data + species(k)->name_off); }

/* The species of hunt n: not the one just met, if there's another. */
static u32 pick(u32 not, u32 hunt) {
  const u32 n = data()->species;
  if (n < 2) return 0;
  u32 k = roll(hunt, ROLL_SPECIES, n - 1);
  return k >= not ? k + 1 : k;
}

/* The first two monsters, from `party`. */
static void pick_first(void) {
  run.first = (u8)roll(1, ROLL_SPECIES, data()->species);
  run.next = (u8)pick(run.first, 2);
}

/*
 * Online, `party` from the seed the quest departs with: the game waits for it
 * before it loads the quest, and seeds the quest's own generator (its monsters'
 * sizes and difficulty rows) from it as soon as the load is done.
 */
static void share_party(void) {
  const u8 *net = *rf_endless_net;
  if (!net || !(*(const u32 *)(net + (u32)rf_endless_net_online) & 1)) return;
  party = 0x811c9dc5u;
  for (u32 k = 0; k < SEED_BYTES; k++) party = (party ^ rf_endless_net_seed[k]) * 0x01000193u;
  pick_first();
}

/* --- The quest file. --- */

/* A record for hunt n's species k, as the file has it: at one of its start points. */
static void place(u8 *rec, u32 k, u32 hunt) {
  const struct species *s = species(k);
  rec[SPAWN_LEFT] = 1;
  put16(rec + R_EM, s->em);
  rec[SPAWN_LEVEL] = s->level;
  const u8 *start = rf_endless_data + s->starts_off + roll(hunt, ROLL_START, s->starts) * START_BYTES;
  put16(rec + SPAWN_STAGE, get16(start));
  for (u32 b = 0; b < 16; b += 4) put32(rec + SPAWN_PLACE + b, get32(start + 4 + b));
}

/* And as the game sets it up once the quest is loaded: one to come. */
static void stamp(u8 *rec, u32 k, u32 hunt) {
  const struct species *s = species(k);
  place(rec, k, hunt);
  put16(rec + SPAWN_STATE, 2);
  put16(rec + SPAWN_HP, 0xffff);
  rec[SPAWN_SLOT] = 0xff;
  rec[R_SMALL] = s->small;
}

/* One block of the six strings every language slot points at: where it all ends. */
static u32 write_text(u8 *quest, u32 at) {
  const u8 *text = rf_endless_data + data()->text_off;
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
  put32(quest + QFILE_STRINGS, langs);
  return p;
}

#define LIST_BYTES 16 /* a table's species: four u32, -1 where unused */

static void patch(u8 *quest) {
  const struct data *d = data();
  put16(quest + QFILE_ID, run.id);
  quest[QFILE_STARS] = d->stars;
  put32(quest + QFILE_TYPE, get32(quest + QFILE_TYPE) & ~QFILE_TYPE_STORY);
  put32(quest + QFILE_FEE, d->fee);
  put32(quest + QFILE_REWARD, d->reward);
  put32(quest + QFILE_PENALTY, d->penalty);
  put32(quest + QFILE_TIME, minutes[0] * TICKS_PER_MINUTE);
  const struct species *first = species(run.first);
  put16(quest + QFILE_TARGET, first->em);
  if (get32(quest + QFILE_GOAL) & 1) put16(quest + QFILE_GOAL + 4, first->em);

  /* The species list goes after the text: JP templates' text has no room for it too. */
  const u32 list = write_text(quest, (d->template_size + 3) & ~3u);
  /* The waves: the first monster, then the largest by model and by sounds, then two more. */
  u8 wave[WAVES] = {run.first, d->pads[0], d->pads[1], run.next, run.first};
  const u32 tables = d->waves_off;
  const u32 records = tables + (WAVES + 1) * 16;
  /*
   * Every wave names the first monster alone: the game sets up sounds for the
   * species the lists name, and later monsters' load into its room. A list
   * is always four entries, unused ones -1: the game reads all four.
   */
  put32(quest + list, first->em);
  for (u32 b = 4; b < LIST_BYTES; b += 4) put32(quest + list + b, 0xffffffff);
  for (u32 w = 0; w < WAVES; w++) {
    u8 *t = quest + tables + w * 16;
    put32(t, 1);
    put32(t + 4, 0);
    put32(t + 8, list);
    put32(t + 12, records + w * (RECORD + 4));
    u8 *rec = quest + records + w * (RECORD + 4);
    const u8 *from = rf_endless_data + d->record_off;
    for (u32 b = 0; b < RECORD; b++) rec[b] = from[b];
    put16(rec + 0x2c, w); /* each record's index */
    place(rec, wave[w], w + 1);
    put32(rec + RECORD, 0xffff);
  }
  for (u32 b = 0; b < 16; b++) quest[tables + WAVES * 16 + b] = 0;
  put32(quest + QFILE_LARGE, tables);
}

static void on_load(u8 *arg) {
  struct rf_load *l = (struct rf_load *)arg;
  if (l->phase == RF_LOAD_AFTER) {
    if (run.pending && (l->result & 0xff) == 1) {
      if (run.depart) share_party();
      patch(l->buf ? l->buf : rf_endless_default_buf);
      run.pending = 0;
      if (run.depart) {
        run.phase = SETUP;
        run.q = l->quest;
        run.spent = 0;
      }
    }
    return;
  }
  const struct data *d = by_id(l->id & 0xffff);
  if (!d) {
    if (l->quest[RF_QUEST_LOADER_STEP] == 0) run.phase = OFF, run.pending = run.rolled = 0;
    return;
  }
  if (l->quest[RF_QUEST_LOADER_STEP] == 0) {
    if (d != loaded) run.rolled = 0;
    loaded = d;
    /* Accepting picks the first monster; departing loads it again. */
    if (l->phase == RF_LOAD_ACCEPT || !run.rolled) {
      seed = sceKernelGetSystemTimeLow() | 1;
      party = seed;
      pick_first();
      run.rolled = 1;
    }
    run.depart = l->phase == RF_LOAD_DEPART;
    run.id = (u16)l->id;
    run.phase = OFF;
    put16(l->quest + RF_QUEST_LOADED_FILE, NO_FILE);
    run.pending = 1;
  }
  l->id = d->template_id;
}

/* Puts the quests on their boards' lists: copies, since the lists are packed. */
static void add_to_boards(void) {
  const u32 n = quests();
  const u32 test = (u32)rf_endless_test == 2;
  for (u32 k = 0; k < n; k++) {
    const struct data *d = quest(k);
    if (!d) return;
    /* A list two quests go on (testing) is done with the first. */
    u32 j = 0;
    while (j < k && quest(j)->list != d->list) j++;
    if (j < k) continue;
    const u16 *from = rf_endless_lists[d->list];
    /* Another feature's copy (randomfu's Unknown Monster quests) is kept; a stale one isn't. */
    for (j = 0; j < n; j++) {
      if (from == lists[j]) from = 0;
    }
    if (!from || !from[0]) from = (const u16 *)d->board_list;
    u16 *to = lists[k];
    u32 m = 0, ours = 0;
    for (j = k; j < n; j++) ours += quest(j)->list == d->list;
    if (test) {
      for (j = k; j < n; j++)
        if (quest(j)->list == d->list) to[m++] = quest(j)->id;
    }
    for (u32 i = 0; from[i] && m < sizeof lists[0] / 2 - 1 - MAX_QUESTS; i++) {
      if (!by_id(from[i])) to[m++] = from[i];
    }
    const u32 room = test ? 80 : 80 - ours; /* the town shows at most 80 */
    if (m > room) m = room;
    if (!test) {
      for (j = k; j < n; j++)
        if (quest(j)->list == d->list) to[m++] = quest(j)->id;
    }
    to[m] = 0;
    rf_endless_lists[d->list] = to;
  }
}

/* --- The run. --- */

static u8 *track(void) { return run.q + QUEST_TRACK; }
static u8 *unit(void) {
  u8 *m = *rf_monsters;
  return m ? *(u8 **)(m + MANAGER_MONSTERS) : 0;
}

/*
 * The goals, left and as set: the first `goals` of the two `flags` with
 * `count`, the other none (as a quest with one goal has it).
 */
static void set_goals(u8 *q, u32 flags, u32 count, u32 goals) {
  for (u32 g = 0; g < 4; g++) {
    u8 *goal = q + QUEST_GOALS + g * 8;
    const u32 on = (g & 1) < goals;
    *(u32 *)goal = on ? flags : 0;
    *(u16 *)(goal + 4) = on && flags == 0x11 ? 200 : 0;
    *(s16 *)(goal + 6) = on ? (s16)count : 0;
  }
}

static void set_clock(u8 *q, s32 ticks) {
  *(s32 *)(q + QUEST_TIME) = ticks;
  /* As the game sets it at the start: a warning at 10 and at 5 minutes left. */
  q[Q_WARNINGS] = rf_warnings_left(ticks);
}

static s32 limit(u32 hunt) {
  const u32 k = hunt - 1 < MINUTES ? hunt - 1 : MINUTES - 1;
  return (s32)minutes[k] * TICKS_PER_MINUTE;
}

/* The loaded file's time limit: what the quest card shows, and the game measures the time played from. */
static s32 *file_limit(u8 *q) {
  u8 *header = *(u8 **)(q + QUEST_HEADER);
  return rf_in_ram_words(header) ? (s32 *)(header + QFILE_TIME) : 0;
}

/* A hunt's clock, and the file's limit with it: Quest Info's card shows this hunt's. */
static void start_clock(u8 *q, u32 hunt) {
  set_clock(q, limit(hunt));
  s32 *file = file_limit(q);
  if (file) *file = limit(hunt);
}

/* How long the clock has run in the hunt under way. */
static s32 hunt_played(u8 *q) {
  const s32 *file = file_limit(q);
  const s32 from = file ? *file : limit(run.hunts);
  const s32 left = *(s32 *)(q + QUEST_TIME);
  return from > left ? from - left : 0;
}

/* Wave 1: species k, the hunt after this one, held until it's let go. */
static void queue(u8 *rec, u32 k) {
  u8 *t = track();
  stamp(rec, k, run.hunts + 1u);
  *(u8 **)(t + T_RECORD + 4) = rec;
  t[T_EM + 1] = species(k)->em;
  t[T_QUANTITY + 1] = 1;
  t[T_REQUESTED + 1] = 1;
  t[T_COUNT] = 2;
  run.next = (u8)k;
}

typedef struct {
  u16 item;
  s16 amount;
} slot_t;

static slot_t *pouch(void) { return ((slot_t * (*)(u8 *, u32)) rf_pouch_slot)(*rf_save_object, 0); }

/* The live pouch past the game's 24 (pouch-slots.c), or 0 where it isn't linked or loaded. */
static u16 *live_pouch(void) { return rf_pouch_live && rf_pouch_size ? rf_pouch_live() : 0; }
/* The pouch's slots: the game's 24, and more where the live pouch has them. */
static u32 pouch_slots(u16 *live) { return live ? rf_pouch_size() : POUCH_SLOTS; }

/* Slot k: the game's 24 through `p`, the rest through the live pouch `w`, which holds them. */
static slot_t *slot_at(slot_t *p, u16 *w, u32 k) {
  return w && k >= POUCH_SLOTS ? (slot_t *)(w + k * 2) : p + k;
}

static void snapshot_pouch(void) {
  slot_t *p = pouch();
  u16 *w = live_pouch();
  const u32 n = pouch_slots(w);
  for (u32 k = 0; k < n; k++) {
    const slot_t *s = slot_at(p, w, k);
    pouch_items[k] = s->item;
    pouch_amounts[k] = s->item ? s->amount : 0;
  }
}

/* Takes up to `want` of `item` out of the Item Box: how many it had. */
static s32 from_item_box(u32 item, s32 want) {
  slot_t *box = (slot_t *)(save + SAVE_ITEM_BOX);
  s32 got = 0;
  for (u32 k = 0; k < ITEM_BOX_SLOTS && got < want; k++) {
    if (box[k].item != item || box[k].amount <= 0) continue;
    s32 take = want - got < box[k].amount ? want - got : box[k].amount;
    box[k].amount = (s16)(box[k].amount - take);
    if (!box[k].amount) box[k].item = 0;
    got += take;
  }
  return got;
}

/* Tops the pouch up from the Item Box towards what was brought (`half`: half the way). */
static u32 restock(int half) {
  slot_t *p = pouch();
  u16 *w = live_pouch();
  const u32 n = pouch_slots(w);
  u32 any = 0;
  for (u32 k = 0; k < n; k++) {
    slot_t *s = slot_at(p, w, k);
    const u32 item = pouch_items[k];
    if (!item) continue;
    if (s->item && s->item != item) continue; /* something else took the slot */
    const s32 have = s->item ? s->amount : 0;
    s32 want = pouch_amounts[k] - have;
    if (half) want = (want + 1) / 2;
    if (want <= 0) continue;
    const s32 got = from_item_box(item, want);
    if (!got) continue;
    s->item = (u16)item;
    s->amount = (s16)(have + got);
    any = 1;
  }
  return any;
}

/* Puts a supply list in the supply box's empty slots. */
static void supply(u32 list) {
  const u8 *s = rf_endless_data + data()->supplies_off[list];
  const u32 n = get16(s);
  slot_t *box = (slot_t *)(save + SAVE_REWARDS);
  u32 k = 0;
  for (u32 i = 0; i < n; i++) {
    while (k < BOX_SLOTS && box[k].item) k++;
    if (k >= BOX_SLOTS) return;
    box[k].item = (u16)get16(s + 2 + i * 4);
    box[k].amount = (s16)get16(s + 4 + i * 4);
  }
}

/* The break before hunt n: what it brings. */
static void resupply(u32 n) {
  run.supplied = SUPPLY_NONE;
  if (n <= 2) {
    restock(0);
    run.supplied = SUPPLY_FULL;
  } else if (n <= 4) {
    restock(1);
    run.supplied = SUPPLY_HALF;
  } else if (n <= 6 || rnd(10) == 0) {
    run.supplied = SUPPLY_SMALL;
  }
  if (run.supplied) supply(run.supplied - 1);
}

/* The hunt under way is over: noted, with what it broke. */
static void note(u32 captured) {
  if (logged >= MAX_HUNTS) return;
  struct hunt *h = &hunts[logged++];
  const struct species *s = species(run.current);
  h->species = run.current;
  h->captured = (u8)captured;
  h->broken = 0;
  h->set = (u8)rnd(s->sets);
}

/* Its breaks, once the body's gone: the game keeps them per species, so a later one starts clean. */
static void note_breaks(u8 *q) {
  if (!logged) return;
  struct hunt *h = &hunts[logged - 1];
  const u32 em = species(h->species)->em;
  h->broken = q[QUEST_BROKEN + em];
  q[QUEST_BROKEN + em] = 0;
  q[Q_GIVEN + em] = 0;
}

/* The money: in full from the third hunt, a third of it for one and two thirds for two. */
static u32 pay(void) {
  u32 zenny = 0;
  for (u32 k = 0; k < logged; k++) zenny += data()->pay * rolls_for(k + 1);
  return logged >= FULL_PAY ? zenny : zenny * logged / FULL_PAY;
}

static void set_bank(u8 *q, u32 zenny) {
  run.bank = zenny;
  *(u32 *)(q + QUEST_REWARD) = zenny;
}

static void finish(u8 *q, int lost) {
  if (run.phase == FINISHED || run.phase == OFF) return;
  /* In LOAD they're noted already, and the game's copy cleared. */
  if (run.phase == BREAK) note_breaks(q);
  if (run.phase == FIGHT) run.spent += hunt_played(q);
  /*
   * The file's limit is the whole run's, as the clock stands: what the game
   * measures from it once the quest is over (limit less what's left) is the
   * run's time, not the last hunt's.
   */
  s32 *file = file_limit(q);
  if (file) *file = run.spent + *(s32 *)(q + QUEST_TIME);
  run.lost = (u8)lost;
  run.phase = FINISHED;
  run.frames = 0;
  const u32 zenny = pay();
  *(u32 *)(q + QUEST_REWARD) = lost ? zenny / 3 : zenny;
  set_goals(q, 0x12, 0, 2);
}

static void setup(u8 *q) {
  u8 *t = track();
  run.records[0] = *(u8 **)(t + T_RECORD);
  run.records[1] = *(u8 **)(t + T_RECORD + 4);
  run.current = run.first;
  run.hunts = 1;
  run.faints = run.lost = 0;
  run.penalty = 0;
  logged = 0;
  t[T_CURRENT] = 0;
  queue(run.records[1], run.next);
  set_goals(q, 0x11, 99, 1);
  set_bank(q, BANK);
  start_clock(q, 1);
  snapshot_pouch();
  run.phase = FIGHT;
}

/* The next wave is here: it becomes wave 0, and the one after is queued. */
static void arrived(u8 *q, u8 *u) {
  u8 *t = track();
  u8 *rec = *(u8 **)(t + T_RECORD + 4);
  u8 *old = *(u8 **)(t + T_RECORD);
  *(u8 **)(t + T_RECORD) = rec;
  t[T_EM] = t[T_EM + 1];
  t[T_QUANTITY] = 1;
  t[T_REQUESTED] = 1;
  t[T_CURRENT] = 0;
  run.current = run.next;
  run.hunts++;
  queue(old, pick(run.current, run.hunts + 1u));
  start_clock(q, run.hunts);
  u[MONSTER_PAINTED] = 1;
  *(s16 *)(u + MONSTER_PAINT_TIME) = PAINT_TIME;
  run.phase = FIGHT;
}

/*
 * A body that outlasts the break. One killed in the air falls until it
 * touches the ground, and only then counts down to its end; with no ground
 * under it, it falls for good, and the next monster would never come. It goes
 * as any body does at its end: the game counts the wave done and frees it.
 */
static void clear_body(u8 *u) {
  if (track()[T_CURRENT] == 0) u[U_LIFE] = UNIT_GONE;
}

static void quest_frame(u8 *hud) {
  if (run.phase == OFF) return;
  u8 *q = hud + HUD_QUEST;
  if (q != run.q) return;
  if (run.phase == FINISHED) {
    if (q[QUEST_STATE] != QUEST_OVER) return;
    if (run.frames < FINISH_FRAMES) {
      if (rf_played(save)) run.frames++; /* the banner's time, played */
      return;
    }
    if (q[QUEST_STEP] == BANNER || q[QUEST_STEP] == QUEST_WAIT) {
      q[QUEST_STEP] = QUEST_WAIT;
      *(s32 *)(q + QUEST_COUNTDOWN) = 1;
    }
    return;
  }
  if (q[QUEST_STATE] != 0) return;
  if (run.phase == SETUP) {
    setup(q);
    return;
  }
  /* Faints: each takes from the bank. */
  const u32 zenny = *(u32 *)(q + QUEST_REWARD);
  if (zenny < run.bank) {
    if (!run.penalty) run.penalty = run.bank - zenny;
    if (++run.faints >= FAINTS) {
      if (!logged) {
        /* Nothing hunted: the game's own failure, which the bank left at one faint ran out. */
        *(u32 *)(q + QUEST_REWARD) = 0;
        run.phase = OFF;
        return;
      }
      finish(q, 1);
      return;
    }
    /* With nothing hunted, the last faint fails the quest as the game's own. */
    set_bank(q, !logged && run.faints == FAINTS - 1 ? run.penalty : BANK);
  }
  if (rf_paused(save)) return;
  u8 *t = track();
  u8 *u = unit();
  if (run.phase == FIGHT) {
    const u8 *rec = *(u8 **)(t + T_RECORD);
    const s16 state = *(const s16 *)(rec + SPAWN_STATE);
    if (state == 1 || state == 4 || state == 8 || t[T_CURRENT] == 1) {
      note(state == 8);
      if (run.bank != BANK) set_bank(q, BANK);
      run.phase = BREAK;
      run.frames = 0;
      run.spent += hunt_played(q);
      run.held = *(s32 *)(q + QUEST_TIME);
      resupply(run.hunts + 1u);
    } else if (*(s32 *)(q + QUEST_TIME) <= LAST_TICKS) {
      /* Nothing hunted: the game's own Time Over. */
      if (logged) finish(q, 1);
      else run.phase = OFF;
    }
    return;
  }
  /* The break: the clock waits. */
  set_clock(q, run.held);
  if (run.phase == BREAK) {
    if (run.frames < BREAK_FRAMES) run.frames++;
    if (run.frames < BREAK_FRAMES) return;
    if (u) {
      clear_body(u);
    } else if (t[T_CURRENT] == 1) {
      note_breaks(q);
      t[T_REQUESTED + 1] = 0;
      run.phase = LOAD;
    }
  } else if (run.phase == LOAD && u) {
    arrived(q, u);
  }
}

/* --- End Quest: the START menu's Abandon Quest row. --- */

static void head_home(u8 *q) {
  if (q != run.q) return;
  finish(q, run.phase == FIGHT || run.phase == SETUP);
}

/*
 * Between hunts the row is End Quest, which keeps it all; mid-fight it's
 * Abandon Quest, which keeps a third. Before the first monster is hunted it's
 * the game's own Abandon Quest: a failure, with nothing to keep.
 */
static const struct rf_quest_row row_break = {
    .label = "End Quest",
    .help = "End the quest and collect\nevery reward so far.",
    .title = "End Quest",
    .ask = "End the quest here?\nYou keep every reward\nfrom the hunts so far.",
    .yes = head_home,
};
static const struct rf_quest_row row_fight = {
    .label = "Abandon Quest",
    .help = "Leave mid-fight and keep\nonly a third of the rewards.",
    .title = "Abandon Quest",
    .ask = "Leave mid-fight? You keep\nonly a third of the rewards.\nEnd the quest after a\nkill to keep them all.",
    .yes = head_home,
};

u32 rf_endless_on(void) { return run.phase != OFF; }

s32 rf_endless_spent(void) {
  if (run.phase == SETUP) return run.q ? hunt_played(run.q) : 0;
  return run.spent + (run.phase == FIGHT && run.q ? hunt_played(run.q) : 0);
}

const struct rf_quest_row *rf_quest_row(void) {
  if (run.phase == OFF || run.phase == SETUP || (run.phase == FIGHT && !logged)) return 0;
  return run.phase == BREAK || run.phase == LOAD || run.phase == FINISHED ? &row_break
                                                                         : &row_fight;
}

/* --- The pop-up after a kill, at the top centre. --- */

#define GLYPH 14
#define COLUMN 7
#define LINE 16
/* Below the gauges and the name plate, clear of the minimap. */
#define Y 78
#define PAD 10
#define GAUGES_HIDDEN 2

static void print(s32 x, s32 y, const char *format, u32 a, u32 b, u32 c) {
  rf_call8(rf_print, (u32)*rf_printer, (u32)x, (u32)y, (u32)format, a, b, c, 0);
}

/*
 * After each kill, a one-line pop-up for a few seconds: who's next and
 * when, and whether supplies came.
 */
#define POPUP_FRAMES (5 * 30)
#define NEXT "Next: ~C05%s~C00 in %d:%02d"
#define NEXT_COLUMNS 14 /* "Next: " " in " "1:53" */
#define SUPPLIES ", supplies at camp"

static void draw(u8 *hud) {
  if (run.phase != BREAK || run.frames >= POPUP_FRAMES) return;
  if (hud + HUD_QUEST != run.q || (*(const u32 *)(hud + HUD_FLAGS) & GAUGES_HIDDEN)) return;
  if (hud[HUD_MENU_OPEN] || rf_paused(save)) return;
  const char *name = name_of(run.next);
  const u32 supplies = run.supplied != SUPPLY_NONE;
  const char *fmt = supplies ? NEXT SUPPLIES : NEXT;
  const u32 columns = rf_columns(fmt) - 5 + rf_columns(name); /* "%s" (2) + "%d:%02d" (7) -> "1:53" (4) = -5 */
  const u16 w = (u16)(columns * COLUMN + 2 * PAD);
  rf_rect r;
  r.x = (u16)((480 - w) / 2), r.y = Y, r.w = w, r.h = LINE + 10;
  r.glyph_w = r.glyph_h = GLYPH;
  r.colour = 0, r.style = 0;
  r.text_x = r.text_y = 0;
  r.line_height = LINE;
  if (rf_ratio_full) rf_ratio_full();
  rf_draw_window(hud, &r, 0, 0xff);
  const u32 left = (BREAK_FRAMES - run.frames + 29) / 30;
  print(r.x + PAD, Y + 5, fmt, (u32)name, left / 60, left % 60);
  if (rf_ratio_middle_done) rf_ratio_middle_done();
}

/* --- The rewards. --- */

#define PILE RF_PILE
static slot_t pile[PILE];
static u8 pile_cat[PILE];
static u8 kinds;
static u16 lost_items;
static u8 rewards_live; /* the pile is the endless quest's, until the screen ends */
static u8 big;          /* more kinds than the box's 32 */

/* The reward set in the game's layout, in a buffer of the blob's: the quest's tables point inside. */
static u8 tables[1024] __attribute__((aligned(4)));

static u32 write_set(u8 *at, u32 file, const u8 *set) {
  const u32 n = get16(set);
  u32 items = n * 8 + 4;
  const u8 *from = set + 2;
  for (u32 t = 0; t < n; t++) {
    const u32 count = get16(from + 4);
    u8 *entry = at + t * 8;
    if (items + count * 6 + 6 > sizeof tables) return 0;
    put16(entry, get16(from));
    put16(entry + 2, get16(from + 2));
    put32(entry + 4, (u32)(at + items) - file);
    from += 6;
    for (u32 k = 0; k < count * 3; k++, from += 2) put16(at + items + k * 2, get16(from));
    items += count * 6;
    put16(at + items, 0xffff);
    put16(at + items + 2, 0);
    put16(at + items + 4, 0);
    items += 6;
  }
  put16(at + n * 8, 0xffff);
  put16(at + n * 8 + 2, 0);
  return 1;
}

/* A pact's stacks stay apart from the same item's others: an emergency's win pays them once (rf_endless_pay). */
static void add_to_pile(u32 item, s32 amount, u8 category) {
  if (!item || amount <= 0) return;
  for (u32 k = 0; k < kinds; k++) {
    if (pile[k].item == item && (pile_cat[k] == RF_REWARD_PACT) == (category == RF_REWARD_PACT)) {
      s32 sum = pile[k].amount + amount;
      pile[k].amount = (s16)(sum > 9999 ? 9999 : sum);
      return;
    }
  }
  if (kinds >= PILE) {
    lost_items = (u16)(lost_items + amount);
    return;
  }
  pile[kinds].item = (u16)item;
  pile[kinds].amount = (s16)amount;
  pile_cat[kinds] = category;
  kinds++;
}

/* Quest rewards first, then bonus, capture and break, each by item: as the game sorts its box. */
static void sort_pile(void) {
  for (u32 i = 1; i < kinds; i++) {
    for (u32 j = i; j > 0; j--) {
      const u32 a = (u32)pile_cat[j - 1] << 16 | pile[j - 1].item;
      const u32 b = (u32)pile_cat[j] << 16 | pile[j].item;
      if (a <= b) break;
      slot_t s = pile[j];
      pile[j] = pile[j - 1];
      pile[j - 1] = s;
      u8 c = pile_cat[j];
      pile_cat[j] = pile_cat[j - 1];
      pile_cat[j - 1] = c;
    }
  }
}

static void roll_all(u8 *q) {
  slot_t *box = (slot_t *)(save + SAVE_REWARDS);
  const u32 file = *(u32 *)(q + QUEST_FILE);
  const u32 tables_was = *(u32 *)(q + QUEST_REWARDS);
  /* A test disc also rolls every monster's rewards once, to fill the big grid. */
  if ((u32)rf_endless_test == 2) {
    for (u32 k = 0; k < data()->species && logged < MAX_HUNTS; k++) {
      struct hunt *h = &hunts[logged++];
      h->species = (u8)k, h->captured = 0, h->broken = 0, h->set = 0;
    }
  }
  /* The quest's capture and break state, which the game adds to the save's counts. */
  u16 captured[MAX_HUNTS];
  u8 broken[MAX_HUNTS], given[MAX_HUNTS];
  for (u32 k = 0; k < logged; k++) {
    const u32 em = species(hunts[k].species)->em;
    captured[k] = *(u16 *)(q + QUEST_CAPTURED + em * 2);
    broken[k] = q[QUEST_BROKEN + em];
    given[k] = q[Q_GIVEN + em];
  }
  for (u32 k = 0; k < logged; k++) {
    const struct hunt *h = &hunts[k];
    const struct species *s = species(h->species);
    if (!s->sets) continue;
    const u8 *set = rf_endless_data + get32(rf_endless_data + s->sets_off + h->set * 4);
    if (!write_set(tables, file, set)) continue;
    /* A test disc rolls four times as much. */
    const u32 rolls = rolls_for(k + 1) * ((u32)rf_endless_test == 2 ? 4 : 1);
    for (u32 r = 0; r < rolls; r++) {
      for (u32 j = 0; j < logged; j++) {
        const u32 em = species(hunts[j].species)->em;
        *(u16 *)(q + QUEST_CAPTURED + em * 2) = 0;
        q[QUEST_BROKEN + em] = 0;
        q[Q_GIVEN + em] = 0;
      }
      *(u16 *)(q + QUEST_CAPTURED + s->em * 2) = h->captured;
      q[QUEST_BROKEN + s->em] = h->broken;
      *(u32 *)(q + QUEST_REWARDS) = (u32)tables;
      for (u32 b = 0; b < BOX_SLOTS; b++) box[b].item = 0, box[b].amount = 0;
      ((void (*)(u8 *))rf_endless_roll)(q);
      for (u32 b = 0; b < BOX_SLOTS; b++) {
        const u8 c = rf_reward_category ? rf_reward_category(b) : 0;
        add_to_pile(box[b].item, box[b].amount, c ? c : RF_REWARD_QUEST);
      }
    }
  }
  for (u32 k = 0; k < logged; k++) {
    const u32 em = species(hunts[k].species)->em;
    *(u16 *)(q + QUEST_CAPTURED + em * 2) = captured[k];
    q[QUEST_BROKEN + em] = broken[k];
    q[Q_GIVEN + em] = given[k];
  }
  *(u32 *)(q + QUEST_REWARDS) = tables_was;
}

/* A lost run keeps a third of each stack, rounded at random. */
static void cut_pile(void) {
  u32 n = 0;
  for (u32 k = 0; k < kinds; k++) {
    const s32 a = pile[k].amount;
    s32 keep = a / 3 + ((s32)rnd(3) < a % 3 ? 1 : 0);
    lost_items = (u16)(lost_items + (a - keep));
    if (keep <= 0) continue;
    pile[n] = pile[k];
    pile[n].amount = (s16)keep;
    pile_cat[n] = pile_cat[k];
    n++;
  }
  kinds = (u8)n;
}

/* The box: the pile's first 32 kinds, tagged. */
static void fill_box(void) {
  slot_t *box = (slot_t *)(save + SAVE_REWARDS);
  u32 b = 0;
  for (u32 k = 0; k < kinds && b < BOX_SLOTS; k++) {
    if (!pile[k].item || pile[k].amount <= 0) continue;
    box[b] = pile[k];
    if (rf_reward_tag) rf_reward_tag(b, pile_cat[k]);
    b++;
  }
  for (; b < BOX_SLOTS; b++) box[b].item = 0, box[b].amount = 0;
}

/* --- Past 32 kinds: the game's screen, its cells smaller (src/patches/endless-grid.ts). --- */

/*
 * The game's reward screen works on the box's 32 slots. With the pile in
 * charge, its cursor stays on slot PIN, which holds the pile's item under
 * ours: taking, sending and swapping work on it as on any slot, and are
 * copied back each frame. Slot CARRY holds another of the pile's, so End
 * knows rewards are left; the rest stay empty.
 */
#define PIN 0
#define CARRY 1
#define COLS 13
#define ROWS 7
#define HUD_TIME 0x1214 /* frames left to take rewards */
#define TIME_FULL 3600
enum { S_MENU, S_TAKE, S_SEND, S_SWAP, S_ASK, S_PAY, S_DONE };
/* Holding a direction: the first step, then one every few frames. */
#define NAV_DELAY 15
#define NAV_EVERY 4
#define NAV_BUTTONS (RF_BUTTON_UP | RF_BUTTON_DOWN | RF_BUTTON_LEFT | RF_BUTTON_RIGHT)

extern u32 rf_endless_grid[];            /* the copy of reward_grid, finished here */
extern const u8 rf_endless_grid_fn[];    /* the game's, whose calls are hooked */
extern const u8 rf_endless_icons[];      /* its call between the cells and the icons */
extern const u8 rf_endless_prices[];     /* item 0's sell price; 24 bytes an item */
extern const u8 rf_endless_add_zenny[];  /* add_zenny(save, amount) */
/* The quest card's look: weak, as a disc where they aren't found goes without (0). */
#define CARD __attribute__((weak))
extern const u8 rf_endless_label_site[] CARD;  /* hook 8: the quest card's type line */
extern const u8 rf_endless_card_record[] CARD; /* the card's quest: its board record, ID at +0x18 */
extern const u8 rf_endless_border_site[] CARD; /* hook 8: the card's rows, rows(card, kind) */
extern const u8 rf_endless_border_top[] CARD;  /* the rows' layout: s16 x, u16 y, s16 w, h, s32 step */
extern const u8 rf_endless_border_bottom[] CARD;
extern u8 *const rf_endless_border_sprites[] CARD; /* the global holding the sprite drawer */
extern const u8 rf_endless_border_draw[] CARD; /* draw(sprites, x, y, w, h, r, g, b, alpha, sprite) */
extern u8 rf_endless_sprite_table[] CARD;      /* draw's records: s16 u, v, w, h, u16 texture, set */
extern const u8 rf_endless_time_site[];  /* hook 8: the draw's "Time left" window */
/* The quest info screen (src/patches/endless-info.ts): weak, as a disc where it isn't found goes without. */
extern const u8 rf_endless_info_name_site[] CARD;  /* the goal's monster: text(table, id) */
extern const u8 rf_endless_info_count_site[] CARD; /* its count: count(hud, done, total) */
extern const u8 rf_endless_info_total_site[] CARD; /* TtlReward: number(hud, x, y, zenny) */
extern const u8 rf_endless_info_left_site[] CARD;  /* RwdRemain: the same */
void sceKernelDcacheWritebackAll(void);
void sceKernelIcacheInvalidateAll(void);

/* Where the copy reads the pile and makes the calls that are the blob's (endless-grid.ts). */
#define GRID_ICONS_LUI (0x27c / 4)
#define GRID_CURSOR_LUI (0x400 / 4)
#define GRID_CURSOR_LHU (0x408 / 4)
#define GRID_CURSOR_ADDIU (0x410 / 4)
#define GRID_CALL_LEFT (0xac / 4)
#define GRID_CALL_ICONS (0x248 / 4)
#define GRID_CALL_VALUE (0x608 / 4)

static const struct rf_reward_grid big_grid = {228, 40, 18, 17, 16, COLS};

static u8 cur;     /* the cell under the cursor */
static u8 *screen; /* the HUD, as the reward screen's calls pass it */
static u8 paid;    /* the rest of the pile is sold */
static u32 nav_held, nav_frames;

static u32 price(u32 item) { return *(const u32 *)(rf_endless_prices + item * 24); }

/* As the game's own, for the pile: how much is left, and what it sells for. */
static s32 pile_left(void) {
  s32 n = 0;
  for (u32 k = 0; k < kinds; k++) {
    if (pile[k].item) n += pile[k].amount;
  }
  return n;
}
static u32 value_of(const slot_t *s, u32 n) {
  u32 z = 0;
  for (u32 k = 0; k < n; k++) {
    if (s[k].item && s[k].amount > 0) z += (u32)s[k].amount * price(s[k].item);
  }
  return z;
}
static u32 pile_value(void) { return value_of(pile, kinds); }

/* Between the cells and the icons: the categories' tints, then the game's call. */
static void grid_icons(u8 *hud, u32 a1) {
  const u32 state = hud[HUD_STATE];
  const s32 hovered = state >= S_TAKE && state <= S_SWAP ? cur : -1;
  if (rf_reward_tint) rf_reward_tint(hud, &big_grid, pile_cat, (const u16 *)pile, kinds, hovered);
  ((void (*)(u8 *, u32))rf_endless_icons)(hud, a1);
}

static u32 jal(const void *f) { return 0x0c000000 | (((u32)f >> 2) & 0x03ffffff); }
static void set_low(u32 *w, u32 v) { *w = (*w & 0xffff0000) | (v & 0xffff); }
static void set_high(u32 *w, u32 v) { set_low(w, (v + 0x8000) >> 16); }

static void finish_grid(void) {
  u32 *g = rf_endless_grid;
  const u32 icons = (u32)pile - SAVE_REWARDS;
  set_high(&g[GRID_ICONS_LUI], icons);
  set_low(&g[GRID_ICONS_LUI + 1], icons);
  set_high(&g[GRID_CURSOR_LUI], (u32)pile);
  set_low(&g[GRID_CURSOR_LHU], (u32)pile);
  set_low(&g[GRID_CURSOR_ADDIU], (u32)pile);
  g[GRID_CALL_LEFT] = jal(pile_left);
  g[GRID_CALL_ICONS] = jal(grid_icons);
  g[GRID_CALL_VALUE] = jal(pile_value);
  sceKernelDcacheWritebackAll();
  sceKernelIcacheInvalidateAll();
}

/* The box as the game's screen should find it: the item under the cursor, and one more. */
static void load_box(void) {
  slot_t *box = (slot_t *)(save + SAVE_REWARDS);
  for (u32 b = 0; b < BOX_SLOTS; b++) box[b].item = 0, box[b].amount = 0;
  box[PIN] = pile[cur];
  for (u32 k = 0; k < kinds; k++) {
    if (k != cur && pile[k].item && pile[k].amount > 0) {
      box[CARRY] = pile[k];
      break;
    }
  }
}

static void navigate(u8 *ctrl) {
  u32 *buttons = (u32 *)(ctrl + 4);
  const u32 dir = *buttons & NAV_BUTTONS;
  *buttons &= ~NAV_BUTTONS;
  if (!dir) {
    nav_held = 0;
    return;
  }
  if (dir != nav_held) {
    nav_held = dir;
    nav_frames = 0;
  } else if (++nav_frames < NAV_DELAY || (nav_frames - NAV_DELAY) % NAV_EVERY) {
    return;
  }
  u32 col = cur % COLS, row = cur / COLS;
  if (dir & RF_BUTTON_LEFT) col = col ? col - 1 : COLS - 1;
  if (dir & RF_BUTTON_RIGHT) col = col + 1 < COLS ? col + 1 : 0;
  if (dir & RF_BUTTON_UP) row = row ? row - 1 : ROWS - 1;
  if (dir & RF_BUTTON_DOWN) row = row + 1 < ROWS ? row + 1 : 0;
  cur = (u8)(row * COLS + col);
  rf_play_sound(SOUND_MOVE);
}

static void screen_pad(u8 *ctrl) {
  if (!rewards_live) return;
  if (!rf_game_task_loaded()) {
    rewards_live = 0;
    return;
  }
  u8 *h = screen;
  if (!h || h[HUD_COMRADE]) return;
  const u32 state = h[HUD_STATE];
  if (state == S_DONE) {
    rewards_live = 0;
    return;
  }
  /* No time limit: the pile can be big. */
  *(s32 *)(h + HUD_TIME) = TIME_FULL;
  if (!big) return;
  /* What the game did to the item under the cursor. */
  slot_t *box = (slot_t *)(save + SAVE_REWARDS);
  if (box[PIN].item != pile[cur].item) pile_cat[cur] = 0;
  pile[cur] = box[PIN];
  if (pile[cur].amount <= 0) pile[cur].item = 0, pile[cur].amount = 0;
  if (state == S_PAY && !paid) {
    /* The game sells the box's two; the rest of the pile is sold here. */
    load_box();
    const u32 rest = pile_value() - value_of(box, BOX_SLOTS);
    if (rest) ((void (*)(u8 *, u32))rf_endless_add_zenny)(save, rest);
    paid = 1;
    return;
  }
  if (state == S_TAKE || state == S_SEND) navigate(ctrl);
  else nav_held = 0;
  load_box();
  if (state >= S_TAKE && state <= S_SWAP) h[HUD_CURSOR] = PIN;
}

/* Hook 8: the grid's calls draw the pile when it's big; the clock isn't shown. */
/* The card's label: the string after the quest's six. */
static const char *label_of(const struct data *d) {
  const u8 *s = rf_endless_data + d->text_off;
  for (u32 k = 0; k < 6; k++) s = next_string(s);
  return (const char *)s;
}

/*
 * The card's top and bottom rows, as the game draws them, with the quest's
 * two sprites: each u16 sprite, u, v. A u other than 0xffff draws the
 * sprite's record from that cell of its sheet (new art), put back after.
 */
#define BORDER_SPRITES 8
#define SPRITE_BYTES 12
static void draw_border(const u8 *sprites) {
  for (u32 i = 0; i < BORDER_SPRITES; i++) {
    const u8 *s = sprites + (i & 1) * 6;
    u8 *rec = rf_endless_sprite_table + get16(s) * SPRITE_BYTES;
    const u32 own = get32(rec);
    if (get16(s + 2) != 0xffff) {
      put16(rec, get16(s + 2));
      put16(rec + 2, get16(s + 4));
    }
    for (u32 r = 0; r < 2; r++) {
      const u8 *l = r ? rf_endless_border_bottom : rf_endless_border_top;
      const u32 x = ((s16)get16(l) + (s32)get32(l + 8) * (s32)i) & 0xffff;
      rf_call10(rf_endless_border_draw, (u32)rf_endless_border_sprites[0], x, get16(l + 2),
                (u32)(s32)(s16)get16(l + 4), (u32)(s32)(s16)get16(l + 6), 0xff, 0xff, 0xff, 0x80,
                get16(s));
    }
    put16(rec, own);
    put16(rec + 2, own >> 16);
  }
}

/*
 * The quest info screen while a run is under way: its goal can't be met (99
 * of monster 200, which has no name) and its zenny counts faints, so the
 * goal line shows "Large Monsters" and the monsters hunted, in the screen's
 * one-number style (HUD +0x5E6 bit 0, as for treasure points), and both
 * money lines what the run pays so far.
 */
static int is_site(const u8 *site, const struct rf_menu *m) { return site && m->site == (u32)site; }

static int info_call(struct rf_menu *m) {
  if (run.phase != FIGHT && run.phase != BREAK && run.phase != LOAD) return 0;
  if (is_site(rf_endless_info_name_site, m)) {
    m->result = (s32)(u32) "Large Monsters";
  } else if (is_site(rf_endless_info_count_site, m)) {
    u8 *hud = (u8 *)m->args[0];
    const u8 was = hud[HUD_INFO_FLAGS];
    hud[HUD_INFO_FLAGS] = (u8)(was | INFO_ONE_NUMBER);
    m->result = (s32)rf_forward(m, m->args[0], logged, 0, m->args[3]);
    hud[HUD_INFO_FLAGS] = was;
  } else if (is_site(rf_endless_info_total_site, m) || is_site(rf_endless_info_left_site, m)) {
    m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], pay());
  } else {
    return 0;
  }
  m->handled = 1;
  return 1;
}

static void screen_call(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled) return;
  if (info_call(m)) return;
  if (rf_endless_border_site && m->site == (u32)rf_endless_border_site) {
    const struct data *d = by_id(get16(rf_endless_card_record + 0x18));
    if (!d) return;
    const u8 *s = next_string((const u8 *)label_of(d)); /* after the label: two sprites */
    if (!get16(s)) return;
    draw_border(s);
    m->result = 0;
    m->handled = 1;
    return;
  }
  if (rf_endless_label_site && m->site == (u32)rf_endless_label_site) {
    const struct data *d = by_id(get16(rf_endless_card_record + 0x18));
    if (!d) return;
    m->result = (s32)(u32)label_of(d);
    m->handled = 1;
    return;
  }
  if (!rewards_live) return;
  u8 *hud = (u8 *)m->args[0];
  if (m->site == (u32)rf_endless_time_site) {
    screen = hud;
    if (hud[HUD_COMRADE]) return;
    m->result = 0;
    m->handled = 1;
    return;
  }
  if (m->game != rf_endless_grid_fn) return;
  screen = hud;
  if (!big || hud[HUD_COMRADE]) return;
  const s32 c = (s16)m->args[1] < 0 ? -1 : (s32)cur;
  m->result = (s32)((u32 (*)(u32, u32, u32, u32))rf_endless_grid)(m->args[0], (u32)c, m->args[2],
                                                                   m->args[3]);
  m->handled = 1;
}

/* The pile, sorted, onto the reward screen. */
static void show_pile(void) {
  sort_pile();
  big = kinds > BOX_SLOTS;
  cur = 0;
  paid = 0;
  nav_held = 0;
  screen = 0;
  if (big) load_box();
  else fill_box();
}

static void rewards(u8 *q) {
  if (run.phase != FINISHED || q != run.q) return;
  kinds = 0;
  lost_items = 0;
  roll_all(q);
  if (run.lost) cut_pile();
  show_pile();
  rewards_live = 1;
  run.phase = OFF;
}

void rf_endless_add_rewards(const u16 *items, u32 n, u8 category) {
  slot_t *box = (slot_t *)(save + SAVE_REWARDS);
  const u8 live = rewards_live;
  if (live && run.lost) return;
  if (!live) {
    u32 room = 0;
    for (u32 b = 0; b < BOX_SLOTS; b++) room += !box[b].item;
    if (n <= room) {
      for (u32 k = 0, b = 0; k < n; k++) {
        while (box[b].item) b++;
        box[b].item = items[k * 2];
        box[b].amount = (s16)items[k * 2 + 1];
        if (rf_reward_tag) rf_reward_tag(b, category);
      }
      return;
    }
    /* A lost run's: this pile is another quest's. */
    run.lost = 0;
    kinds = 0;
    lost_items = 0;
    for (u32 b = 0; b < BOX_SLOTS; b++) {
      const u8 c = rf_reward_category ? rf_reward_category(b) : 0;
      add_to_pile(box[b].item, box[b].amount, c ? c : RF_REWARD_QUEST);
    }
  }
  for (u32 k = 0; k < n; k++) add_to_pile(items[k * 2], items[k * 2 + 1], category);
  show_pile();
  /* Merged into 32 or fewer, another quest's screen is the game's own. */
  rewards_live = live || big;
}

/* The rewards as they are, box or pile, into `items` and `cats` (RF_PILE of each); how many kinds. */
u32 rf_endless_hold(rf_reward *items, u8 *cats) {
  const slot_t *from = rewards_live && big ? pile : (const slot_t *)(save + SAVE_REWARDS);
  const u32 n = from == pile ? kinds : BOX_SLOTS;
  u32 held = 0;
  for (u32 k = 0; k < n; k++) {
    if (!from[k].item || from[k].amount <= 0) continue;
    const u8 c = from == pile ? pile_cat[k] : rf_reward_category ? rf_reward_category(k) : 0;
    items[held].item = from[k].item;
    items[held].amount = from[k].amount;
    cats[held++] = c ? c : RF_REWARD_QUEST;
  }
  rewards_live = big = 0;
  return held;
}

/* What rf_endless_hold held, `times` over but for what's tagged Pact (its items, and the quest rewards it adds: the second hunt's roll has those again), with what's in the box now. */
void rf_endless_pay(const rf_reward *items, const u8 *cats, u32 n, u32 times) {
  const slot_t *box = (const slot_t *)(save + SAVE_REWARDS);
  run.lost = 0; /* an endless hunt's before: this pile is another quest's */
  kinds = 0;
  lost_items = 0;
  for (u32 b = 0; b < BOX_SLOTS; b++) {
    const u8 c = rf_reward_category ? rf_reward_category(b) : 0;
    add_to_pile(box[b].item, box[b].amount, c ? c : RF_REWARD_QUEST);
  }
  for (u32 k = 0; k < n; k++) {
    /* The tags are reward-colors.c's, which every disc gets. */
    const s32 by = cats[k] == RF_REWARD_PACT ? 1 : (s32)times;
    add_to_pile(items[k].item, items[k].amount * by, cats[k]);
  }
  show_pile();
  rewards_live = big;
}

u32 rf_endless_pile(u16 **slots) {
  if (!rewards_live || !big) return 0;
  *slots = (u16 *)pile;
  return kinds;
}

/* Send All sent from the pile: the box follows it. */
void rf_endless_pile_changed(void) {
  if (rewards_live && big) load_box();
}

void rf_endless_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  run.phase = OFF;
  run.pending = 0;
  rewards_live = big = 0;
  run.lost = 0;
  finish_grid();
  /* Without the endless quests (the Guild perks alone), only the bigger reward grid. */
  if (quests() && quest(0)) {
    /* Kept from before: an init between accepting and departing mustn't pick the monsters again. */
    if (!loaded) loaded = quest(0);
    add_to_boards();
    rf_on(RF_HOOK_QUEST_LOAD, on_load);
    rf_on(RF_HOOK_QUEST_FRAME, quest_frame);
    rf_on(RF_HOOK_HUD, draw);
    rf_on(RF_HOOK_REWARDS, rewards);
  }
  rf_on(RF_HOOK_PAD, screen_pad);
  rf_on(RF_HOOK_MENU, screen_call);
}
