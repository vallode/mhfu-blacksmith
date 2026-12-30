/*
 * The five kinds of emergency (included by emergency.c), and the second
 * monster's place in the quest:
 *
 * - The mate: the monster's partner, for those that have one (`mates`).
 * - The intruder: one that no quest on the disc has on the map, which roam.c
 *   walks between its areas.
 * - The elite: a monster of the map's own, or the quest's, always an elite (elite.c).
 * - The pack: three or four of a smaller monster at once.
 * - The elder: an elder dragon of the map's own that the hunter has met, with
 *   what health it was last left with. Slain or driven off, it's won (`want_elder`).
 *
 * The game sizes the room for a track's models and sounds by its largest as
 * the quest starts, so whether a hunt has an offer, and of what, is settled
 * as it's departed on (`plan`): the monster is one more wave in the file's
 * tables, by a copy of them, which the offsets reach in the blob's memory. On
 * the quest's first frames the wave is taken off the track and the file has
 * its own tables back (`put_by`), so nothing else sees either; the copy stays
 * the quest's load list, where a kill finds its record. An elite of the
 * quest's own species needs none of that.
 *
 * What fits is what the Hunter's Pact's Added monster is held to
 * (pact-added.c), whose tables it reads: without them there's only the elite.
 * A hunt that none of the kinds fits has no offer, and doesn't count.
 */
enum { NO_KIND, MATE, INTRUDER, ELITE, PACK, ELDER, KINDS };

/* The save's elders, {s16 health left, 0 for a new one; u8 broken, u8} by row of ranks (Village, then Guild). */
#define ELDERS 5
#define ELDER_ROWS 5
#define ELDER_ROW_BYTES 32
#define GOAL_ELDER 0x18004 /* so much off its health, with half the time gone */
#define QUEST_SLAY 1      /* what Quest Info lists: the goals to slay, */
#define QUEST_HUNT 4      /* or to hunt, */
#define QUEST_ONE 0x200000    /* by the first monster alone, */
#define QUEST_EACH 0x400000   /* or by track 0's, one by one */
#define QUEST_ELDER 0x80      /* an elder's quest: its health is the save's */
#define QUEST_ELDER_HP 0x114  /* s16: the elder's as the quest began, */
#define QUEST_THE_ELDER 0x720 /* and the elder */

/* How often each comes, of 100, where the map has room for it; the others' share goes to the rest. */
static const u8 weights[KINDS] = {0, 35, 20, 25, 17, 3};

/* Rathian and Rathalos, Pink and Azure, Gold and Silver; Black Diablos and Diablos. An elder's own hunt has no offer (its goal isn't GOAL_HUNT), so no Teostra's Lunastra. */
static const u8 mates[][2] = {{1, 11}, {37, 49}, {42, 41}, {43, 14}};
static const u8 intruders[] = {75, 81, 14}; /* Tigrex, Nargacuga, Diablos */
/* The game's own list, and the order of its table in the save. */
static const u8 elders[ELDERS] = {54, 60, 64, 65, 59};
/* The raptors' leaders come in fours; Bulldrome, the Kut-Kus and Daimyo Hermitaur in threes. */
#define RAPTORS 4
#define SMALLEST 5
static const u8 packs[] = {27, 28, 31, 77, 68, 6, 38, 48};
#define PACK_MAX 4

#define RECORD_BYTES 60
#define PLACE_BYTES 16 /* SPAWN_PLACE's */
#define POOL_MAPS 64
#define TABLE_WORDS 4
#define LIST_WORDS 4
#define NO_FIT 0xffffffff
#define NO_GROUP 0xff
#define MODEL_SLOTS 3      /* small monsters' model slots beside one track, */
#define MODEL_SLOTS_TWO 2  /* and beside two */
#define PACK_NEED 0x10000  /* what the units' heap must have free for one more */
#define PACK_TRIES 300     /* frames */

__attribute__((weak)) extern u8 rf_emergency_default_buf[]; /* where the quest loader decrypts with buffer 0 */
extern const u8 rf_emergency_elders[]; /* the elders' health in the save: an offset, a number */
extern const u8 rf_emergency_spawn[]; /* spawn(monsters, record) */

static struct {
  u8 kind, em, count;
  u8 due;     /* this hunt ends with an offer */
  u8 pending; /* a departing load is under way */
  u8 in_file; /* the file's tables are the copy, */
  u8 by;      /* and the wave has been put by */
  u32 tables; /* the file's own */
} next;
static u32 tables[(WAVES + 1) * TABLE_WORDS];
static u32 load_species[LIST_WORDS];
static u8 records[PACK_MAX * RECORD_BYTES + 4] __attribute__((aligned(4)));
/* The hunt kit sets this, to a kind, for one of it wherever it fits. */
static volatile u8 want;

static int is_online(void);
static int could_offer(const u8 *header);
static int rolls_due(void);

static int listed(const u8 *list, u32 n, u32 em) {
  while (n--) {
    if (list[n] == em) return 1;
  }
  return 0;
}

/* The quest's large monsters as its tables have them. */
struct quest_room {
  const u32 *tables;
  u32 waves, map, ranks;
  u32 last;           /* the last wave's species, on track 0, */
  const u8 *record;   /* and its record */
  u32 index;          /* the records' highest */
  u32 model, sound;   /* track 0's largest */
  u32 model1, sound1; /* and track 1's */
  u32 room;
  u32 elder_row;
  u32 overlays; /* bit k: a track 1 monster's group */
  u32 beside[(EM_SPECIES + 31) / 32]; /* bit em: on track 1, and maybe alive still as the second hunt starts */
};

/* The row the game reads for a quest. */
static u32 elder_row(const u8 *header) {
  const u32 id = *(const u16 *)(header + QFILE_ID), stars = header[QFILE_STARS];
  if (id >= 10000 && id < 20000) return stars >= 7;
  return stars < 6 ? 2 : stars < 9 ? 3 : 4;
}
static int read_quest(const u8 *header, struct quest_room *r) {
  for (u32 k = 0; k < sizeof *r / 4; k++) ((u32 *)r)[k] = 0;
  r->map = header[QFILE_MAP];
  r->elder_row = elder_row(header);
  r->ranks = header[QFILE_RANK] == RANK_G ? 4 : 2;
  r->tables = (const u32 *)(header + *(const u32 *)(header + QFILE_LARGE));
  if (!rf_in_ram_words(r->tables)) return 0;
  while (*(const u16 *)(r->tables + r->waves * TABLE_WORDS)) {
    if (r->waves == WAVES - 1) return 0;
    const u8 *m = header + r->tables[r->waves * TABLE_WORDS + 3];
    if (!rf_in_ram_words(m)) return 0;
    for (u32 k = 0; k < 8 && *(const u16 *)m != 0xffff; k++, m += RECORD_BYTES) {
      const u32 em = *(const u16 *)m;
      const u32 model = rf_pact_size ? rf_pact_size(em, 0) : NO_FIT, sound = rf_pact_size ? rf_pact_size(em, 1) : NO_FIT;
      u32 *most = k ? &r->model1 : &r->model;
      if (!k) r->last = em, r->record = m;
      if (*(const u16 *)(m + SPAWN_INDEX) > r->index) r->index = *(const u16 *)(m + SPAWN_INDEX);
      if (model > most[0]) most[0] = model;
      if (sound > most[1]) most[1] = sound;
      const u32 group = k && rf_pact_overlay ? rf_pact_overlay(em) : NO_GROUP;
      if (group < 32) r->overlays |= 1u << group;
      if (k && em < EM_SPECIES) r->beside[em / 32] |= 1u << (em % 32);
    }
    r->waves++;
  }
  if (!r->waves || !r->last) return 0;
  r->room = rf_pact_room ? rf_pact_room(header, r->model1 ? MODEL_SLOTS_TWO : MODEL_SLOTS) : 0;
  return 1;
}

static int is_beside(const struct quest_room *r, u32 em) { return em < EM_SPECIES && r->beside[em / 32] >> (em % 32) & 1; }

/* Whether species em can come after the quest's own on track 0: the second hunt knows its monsters by their species. */
static int fits(const struct quest_room *r, u32 em) {
  if (!rf_pact_size || is_beside(r, em)) return 0;
  const u32 model = rf_pact_size(em, 0), sound = rf_pact_size(em, 1), group = rf_pact_overlay(em);
  if (model == NO_FIT || sound == NO_FIT || r->model == NO_FIT || r->sound == NO_FIT) return 0;
  /* One left on track 1 needs its own overlay still. */
  if (group < 32 && r->overlays & ~(1u << group)) return 0;
  if (model <= r->model && sound <= r->sound) return 1;
  if (r->model1 == NO_FIT || r->sound1 == NO_FIT) return 0;
  return (model > r->model ? model : r->model) + (sound > r->sound ? sound : r->sound) + r->model1 + r->sound1 <= r->room;
}

/* Species em's record on the map, by a disc quest of these ranks. */
static const u8 *on_map(u32 map, u32 em, u32 ranks) {
  u32 n = 0;
  const u8 *e = rf_pact_map_pool ? rf_pact_map_pool(map, &n) : 0;
  for (; n; n--, e += RF_POOL_ENTRY) {
    if (e[0] == em && e[1] & ranks) return e + 4;
  }
  return 0;
}
static const u8 *anywhere(u32 em) {
  const u8 *record = 0;
  for (u32 map = 0; map < POOL_MAPS && !record; map++) record = on_map(map, em, 7);
  return record;
}
/* A start on the map for one that has none: the quest's own monster's, or any other's. */
static const u8 *start_of(const struct quest_room *r) {
  const u8 *own = on_map(r->map, r->last, 7);
  u32 n = 0;
  const u8 *e = own || !rf_pact_map_pool ? 0 : rf_pact_map_pool(r->map, &n);
  return own ? own : n ? e + rnd(n) * RF_POOL_ENTRY + 4 : 0;
}
static u32 mate_of(u32 em) {
  for (u32 k = 0; k < sizeof mates / sizeof *mates; k++) {
    if (mates[k][0] == em || mates[k][1] == em) return mates[k][mates[k][0] == em];
  }
  return 0;
}
/* A random one of the map's monsters, of these ranks and that fits: none so small that it comes in packs, after a bigger one. */
static const u8 *any_on_map(const struct quest_room *r, u32 ranks) {
  u32 n = 0, seen = 0;
  const u8 *e = rf_pact_map_pool ? rf_pact_map_pool(r->map, &n) : 0, *picked = 0;
  for (; n; n--, e += RF_POOL_ENTRY) {
    if (!(e[1] & ranks) || listed(elders, sizeof elders, e[0]) || !fits(r, e[0])) continue;
    if (listed(packs, SMALLEST, e[0]) && !listed(packs, SMALLEST, r->last)) continue;
    if (!rnd(++seen)) picked = e + 4;
  }
  return picked;
}
/* A random one of a list that's on the map and fits. */
static const u8 *one_of(const struct quest_room *r, const u8 *list, u32 n) {
  const u8 *picked = 0;
  for (u32 k = 0, seen = 0; k < n; k++) {
    const u8 *record = on_map(r->map, list[k], 7);
    if (record && fits(r, list[k]) && !rnd(++seen)) picked = record;
  }
  return picked;
}

/* What the save has of elder k in a row of ranks: its health left, 0 for one never met, or slain since. */
static s32 elder_left(u32 row, u32 k) {
  return *(const s16 *)(save + (u32)rf_emergency_elders + row * ELDER_ROW_BYTES + k * 4);
}
/* One the hunter has met here: at these ranks and driven off, else at any, or slain. */
static const u8 *elder_met(const struct quest_room *r) {
  u8 hurt[ELDERS], met[ELDERS];
  u32 hurts = 0, n = 0;
  for (u32 k = 0; k < ELDERS; k++) {
    u32 seen = *(const u16 *)(save + SAVE_SLAIN + elders[k] * 2);
    for (u32 row = 0; row < ELDER_ROWS; row++) seen |= elder_left(row, k) > 0;
    if (elder_left(r->elder_row, k) > 0) hurt[hurts++] = elders[k];
    if (seen) met[n++] = elders[k];
  }
  const u8 *record = one_of(r, hurt, hurts);
  return record ? record : one_of(r, met, n);
}

/* The record a kind's monster comes by and, for an intruder, where: 0 where there's none of the kind. */
static const u8 *candidate(const struct quest_room *r, u32 kind, const u8 **place) {
  const u8 *record = 0;
  if (kind == MATE) {
    const u32 mate = mate_of(r->last);
    if (!mate || !fits(r, mate)) return 0;
    record = on_map(r->map, mate, 7);
    /* No quest of this very map's has it: roam.c walks it here, or its AI knows the map by its day or night twin. */
    if (!record && rf_roam_reaches && rf_roam_reaches(mate, r->map)) record = anywhere(mate), *place = start_of(r);
    if (!*place && !on_map(r->map, mate, 7)) record = 0;
  } else if (kind == INTRUDER && rf_roam_foreign) {
    for (u32 k = 0, seen = 0; k < sizeof intruders; k++) {
      const u32 em = intruders[k];
      const u8 *its = rf_roam_foreign(em, r->map) && fits(r, em) ? anywhere(em) : 0;
      if (its && !rnd(++seen)) record = its;
    }
    if (record) *place = start_of(r);
    if (!*place) record = 0;
  } else if (kind == ELITE && rf_elite_undrawn) {
    record = any_on_map(r, r->ranks);
    if (!record && !is_beside(r, r->last) && !(rf_pact_size && rf_pact_size(r->last, 0) == NO_FIT)) record = r->record; /* not one kept from being added, as the Fatalis */
  } else if (kind == PACK) {
    record = one_of(r, packs, sizeof packs);
  } else if (kind == ELDER && !listed(elders, sizeof elders, r->last)) {
    record = elder_met(r);
  }
  return record;
}

/* One to come, as the game sets a record up once the quest is loaded. */
static void to_come(u8 *record) {
  record[SPAWN_LEFT] = 1;
  *(s16 *)(record + SPAWN_STATE) = 2;
  *(u16 *)(record + SPAWN_HP) = 0xffff;
  record[SPAWN_SLOT] = 0xff;
}

/* The kind and its monster, and that one's wave in the file's tables where it isn't the quest's own last. */
static void choose(u8 *header) {
  struct quest_room r;
  next.kind = NO_KIND;
  if (!read_quest(header, &r)) return;
  const u8 *found[KINDS], *place[KINDS];
  found[NO_KIND] = 0;
  u32 total = 0;
  for (u32 k = MATE; k < KINDS; k++) {
    place[k] = 0;
    found[k] = candidate(&r, k, &place[k]);
    if (found[k]) total += weights[k];
  }
  if (!total) return;
  next.due = (u8)rolls_due();
  u32 kind = want < KINDS && found[want] ? want : NO_KIND;
  if (!kind) {
    u32 at = rnd(total);
    for (kind = MATE; !found[kind] || at >= weights[kind]; kind++) at -= found[kind] ? weights[kind] : 0;
  }
  const u8 *record = found[kind];
  next.kind = (u8)kind;
  next.em = *(const u16 *)record;
  next.count = kind != PACK ? 1 : listed(packs, RAPTORS, next.em) ? 4 : 3;
  if (record == r.record || !next.due) return;
  for (u32 n = 0; n < next.count; n++) {
    u8 *to = records + n * RECORD_BYTES;
    for (u32 b = 0; b < RECORD_BYTES; b++) to[b] = record[b];
    if (place[kind]) {
      *(u16 *)(to + SPAWN_STAGE) = *(const u16 *)(place[kind] + SPAWN_STAGE);
      for (u32 b = 0; b < PLACE_BYTES; b++) to[SPAWN_PLACE + b] = place[kind][SPAWN_PLACE + b];
    }
    to[SPAWN_LEVEL] = r.record[SPAWN_LEVEL];
    to[SPAWN_LEFT] = 1;
    *(u16 *)(to + SPAWN_INDEX) = (u16)(r.index + 1 + n);
  }
  /* One a wave as the quest loads: reopen() ends the list after the rest of a pack. */
  *(u16 *)(records + RECORD_BYTES) = 0xffff;
  for (u32 w = 0; w < (r.waves + 1) * TABLE_WORDS; w++) tables[w] = r.tables[w];
  u32 *t = tables + r.waves * TABLE_WORDS;
  load_species[0] = next.em;
  for (u32 k = 1; k < LIST_WORDS; k++) load_species[k] = 0xffffffff;
  t[0] = 1;
  t[1] = 0;
  t[2] = (u32)load_species - (u32)header;
  t[3] = (u32)records - (u32)header;
  for (u32 k = 0; k < TABLE_WORDS; k++) t[TABLE_WORDS + k] = 0;
  next.tables = *(const u32 *)(header + QFILE_LARGE);
  *(u32 *)(header + QFILE_LARGE) = (u32)tables - (u32)header;
  next.in_file = 1;
}

/* Once the tracks are filled from the copy: its wave is taken off again, until it's wanted. */
static void put_by(u8 *q) {
  u8 *t = q + QUEST_TRACK;
  const u32 n = t[T_COUNT];
  u8 *header = (u8 *)header_of(q);
  if (!header || !next.in_file || next.by || !n || n > WAVES || *(u8 **)(t + T_RECORD + (n - 1) * 4) != records) return;
  t[T_COUNT] = (u8)(n - 1);
  *(u32 *)(header + QFILE_LARGE) = next.tables;
  next.by = 1;
}

/* The second monster's record, and the rest of a pack's behind it. */
static u8 *next_record(u8 *last) {
  u8 *record = last;
  if (next.by) {
    /* The game may have set up what it read of the list; the rest is a copy of that. */
    for (u32 n = 1; n < next.count; n++) {
      u8 *to = records + n * RECORD_BYTES;
      const u16 index = (u16)(*(u16 *)(records + SPAWN_INDEX) + n);
      for (u32 b = 0; b < RECORD_BYTES; b++) to[b] = records[b];
      *(u16 *)(to + SPAWN_INDEX) = index;
      to_come(to);
    }
    *(u16 *)(records + next.count * RECORD_BYTES) = 0xffff;
    record = records;
  }
  to_come(record);
  return record;
}

static u8 *living(u32 em) {
  u8 *m = *rf_monsters;
  if (!rf_in_ram_words(m)) return 0;
  u8 **slots = (u8 **)(m + MANAGER_MONSTERS);
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    u8 *u = slots[k];
    if (rf_in_ram_words(u) && u[UNIT_TYPE] == em && *(const s16 *)(u + UNIT_HP) > 0 && u[U_LIFE] != UNIT_GONE && !captured(u)) return u; /* a captured one keeps its health */
  }
  return 0;
}

static u8 out;     /* the pack's that are out */
static u16 tries;  /* frames the pack's next has waited */

/* The rest of the pack, one a frame once the first is out: each as tough, and one more to hunt. */
static void let_pack_out(u8 *q) {
  const u8 *first = out < next.count ? living(next.em) : 0;
  if (!first || ++tries > PACK_TRIES) return;
  if (!out) out = 1;
  if (out >= next.count || (rf_swarm_free && rf_swarm_free() < PACK_NEED)) return;
  u8 *record = records + out * RECORD_BYTES;
  u8 *m = ((u8 * (*)(u8 *, u8 *)) rf_emergency_spawn)(*rf_monsters, record);
  if (!m) return;
  m[MONSTER_ROW] = first[MONSTER_ROW];
  const u16 health = *(const u16 *)(first + UNIT_HP_MAX);
  *(u16 *)(m + UNIT_HP_MAX) = *(u16 *)(m + UNIT_HP) = *(u16 *)(record + SPAWN_HP) = health;
  ++*(s16 *)(q + QUEST_GOALS + 6);
  ++*(s16 *)(q + QUEST_GOALS_SET + 6);
  out++;
  tries = 0;
}

/* Quest Info's list, which the game settles from the quest's flags as it loads. */
static void quest_info(u8 *q, u32 layout, u32 flags) {
  q[INFO_LAYOUT - HUD_QUEST] = (u8)layout;
  q[HUD_INFO_FLAGS - HUD_QUEST] = (u8)flags;
}

static u8 elder_goal; /* the quest's goal is the elder's */

/*
 * An elder dragon is hunted over several quests: what it has left, and what's
 * broken, the save keeps by rank, and the game's own code does the rest once
 * the quest has QUEST_ELDER (`reopen`). The dragon takes its health from the
 * save as it comes and the quest's end writes it back; slain, it's a new one
 * the next time (it looks for a dragon only once one has come: quest +0x74A,
 * which the dragon sets). This only gives the quest an elder's goal, once it's out:
 * slay it, or have a third of its full health off it with half the time gone,
 * and "The injured elder dragon fled." as the camera follows it off.
 */
static void want_elder(u8 *q) {
  u8 *m = elder_goal ? 0 : living(next.em);
  if (!m) return;
  elder_goal = 1;
  quest_info(q, LAYOUT_SLAY, INFO_DRAGONS);
  const u32 full = *(const u16 *)(m + UNIT_HP_MAX);
  *(u8 **)(q + QUEST_THE_ELDER) = m;
  *(s16 *)(q + QUEST_ELDER_HP) = *(const s16 *)(m + UNIT_HP);
  for (u32 at = QUEST_GOALS; at <= QUEST_GOALS_SET; at += QUEST_GOALS_SET - QUEST_GOALS) {
    *(u32 *)(q + at) = GOAL_SET | GOAL_ELDER;
    *(s16 *)(q + at + 6) = (s16)((full + 299) / 300); /* a third, in hundreds: every elder quest's */
  }
}

/* The quest load hook. */
static void plan(struct rf_load *l) {
  if (l->phase != RF_LOAD_AFTER) {
    if (l->quest[RF_QUEST_LOADER_STEP]) return;
    next.kind = NO_KIND;
    next.due = next.in_file = next.by = 0;
    next.pending = l->phase == RF_LOAD_DEPART;
    return;
  }
  if (!next.pending || (l->result & 0xff) != 1) return;
  next.pending = 0;
  seed = (seed ^ sceKernelGetSystemTimeLow()) | 1;
  u8 *header = l->buf ? l->buf : rf_emergency_default_buf;
  if (!rf_in_ram_words(header) || !(u32)rf_endless_net || is_online() || (rf_endless_on && rf_endless_on()) ||
      (rf_overrun_on && rf_overrun_on()) || (rf_swarm_on && rf_swarm_on()) || !could_offer(header))
    return;
  choose(header);
  /* The next load reads the file again: the tables are changed. */
  if (next.in_file) *(u16 *)(l->quest + RF_QUEST_LOADED_FILE) = 0xffff;
}
