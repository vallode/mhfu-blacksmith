/*
 * Monsters roam any map (monsterAi.roam): a large monster in a quest on a
 * map its species' AI wasn't written for (an event quest's Tigrex in the
 * Swamp) moves between that map's areas as it would on its own.
 *
 * A species' AI root names areas by their stage IDs, and only those of its
 * own maps: it branches on the map (op 7A), on the area it's in (ops 0E, 15,
 * 18, 3D, 3E) and sets off for an area it names (ops 06, 1A, and the route
 * lists 17 and 18 walk). On another map nothing matches, so a monster whose
 * time in its area is out stands where it is for the rest of the quest, and
 * one whose first move names an area sets off for that stage on another map
 * and is lost in the sky.
 *
 * So around each of those ops, for such a monster only, the map is its
 * root's own map and each area of this map is one of its areas there; what
 * the op names afterwards is an area of this map again, the same one until
 * the monster is there; for its stay that one is the area its AI named,
 * whatever it stands for otherwise. Stepping between
 * areas and arriving (outside the AI) see the real areas. The root's own map
 * is the one its route lists name, and its areas are the ones they name, so
 * a species with no route lists is left alone.
 *
 * A species that only burrows between areas (Diablos, Monoblos: no walks in
 * its species' entry) leaves by its dig paths instead: op 3F picks one from its species' movement table, an entry per
 * area it can go to from each area, with points in that area's own frame,
 * and the game walks it there underground, looking the table up by the area
 * it's in. Its areas are the table's (by day, on its own map), and such a
 * monster's table on this map is one made here: from each area to every
 * other, a single point where it is, and up again at the middle of the
 * other area. Op 3F takes this map's areas, only the one it names being
 * the root's.
 *
 * A species a quest on the disc puts on the map (or on its day or night
 * twin) is never touched: src/patches/roam.ts lists those per species, and
 * finds the rest.
 */
#include "chase.h"
#include "monsters.h"
#include "rf-util.h"

extern u8 rf_em_chunks[];                 /* game_task's per-species table */
extern u8 *const rf_roam_stage_manager[]; /* the global holding the stage manager */
/* game_sub's stage-list table, at the map's pointer: {count, u16 *stages} per map. */
extern const u8 rf_roam_stage_lists[];
extern u8 *const rf_roam_save[]; /* the global holding the save, whose +0x6AF10 the AI reads as the map */
/* game_task's tables, u16s: per map, its day twin (0xFFFF for a day map); per stage, 1 at night; per stage, its twin. */
extern const u16 rf_roam_night_maps[];
extern const u16 rf_roam_stage_times[];
extern const u16 rf_roam_stage_twins[];
/* The AI ops' functions this goes around, 0 last; the map test first. */
extern const u32 rf_roam_ops[];
/* Per emID, a bit per map a quest on the disc puts that species on (twins too). */
extern const u32 rf_roam_native[];
/* game_task's lookup of a movement table's record for an area: (monster, table, area). */
extern u8 rf_roam_lookup[];
/* Per stage, 32 bytes: f32 width and depth of its frame at +0x10 and +0x14. */
extern const u8 rf_roam_stage_bounds[];

#define ROAM_SPECIES 96
#define ROAM_MAPS 32 /* map IDs are below this: a bit each in rf_roam_native */
#define ROOT_ROUTES 0x14 /* the AI root's route lists: u16 stages each, 0 or 0xFFFF... ends one */
#define ROOT_EXITS 0x18  /* its exits: {u16 stage, s16 count, ...} 8 bytes each, 0xFFFF last */
#define MAX_LISTS 32
#define MAX_LIST 16
#define MAX_EXITS 64
#define OP_DIG 1   /* rf_roam_ops: op 3F, the dig path */
#define OP_ROUTE 2 /* op 06 */
#define OP_LIST 5  /* and op 18, along a route list */
#define BOUNDS_WIDTH 0x10
#define BOUNDS_DEPTH 0x14
#define BELOW 0xc47a0000u /* -1000.0f: underground, as the game's own paths arrive */
#define REACH 0x43fa0000u /* 500.0f: how near a path's point is reached */

/* The fields an op may name an area in, none of which it reads first: the last two by the route's mode. */
#define FIELDS 4
#define ALWAYS_AREAS 2
static const u16 FIELD[FIELDS] = {MONSTER_ROUTE_GOAL, MONSTER_DEST_AREA, MONSTER_ROUTE_AREA,
                                  MONSTER_ROUTE_AREA2};

#define CACHE MANAGER_SLOTS /* as many as there can be at once: a roamer's goal is only kept here */
/* The most areas of a map, its camp aside: the game's maps have 12. */
#define MAX_AREAS 16
static struct roamer {
  u8 *m;
  u8 *root;
  const u16 *areas; /* this map's, Base Camp left out: the game's own list */
  u8 map;
  u8 em;
  u8 foreign;
  u8 nrefs, nareas;
  u8 home; /* the root's own map */
  u8 digs;  /* its areas are its dig paths' */
  u16 seed;
  u16 area, area_home; /* where it is, and the area of its own map that is to its AI */
  u16 came, came_home; /* and the one before */
  u16 goal, goal_home; /* the area it was last sent to, and the one its AI named; 0xFFFF for none */
  u8 refs[MAX_AREAS]; /* its root's areas on its own map, by their place in its list */
} cache[CACHE] __attribute__((aligned(4)));
static u32 next;

static u32 quest_map(void) { return rf_quest_map(rf_roam_stage_manager); }

static u32 stages_of(u32 map, const u16 **stages) {
  u16 camp;
  u32 n = rf_map_stages(map, rf_roam_stage_lists, &camp);
  if (n) *stages = *(const u16 *const *)(rf_roam_stage_lists + map * 8);
  return n;
}

/* A stage's place in the map's list, from 1; 0 if it isn't one of its. */
static u32 on_map(u16 stage, u32 map) {
  const u16 *s;
  u32 n = stages_of(map, &s);
  for (u32 i = 0; i < n; i++)
    if (s[i] == stage) return i + 1;
  return 0;
}

static u16 twin(u16 stage) {
  if (stage >= MAX_AREA) return stage;
  u16 t = rf_roam_stage_twins[stage];
  return t == 0xffff ? stage : t;
}

/* `stage` at this map's time of day, as the AI's ops take one. */
static u16 at_this_time(u16 stage, u32 map) {
  if (stage >= MAX_AREA || map >= ROAM_MAPS) return stage;
  u16 night = rf_roam_night_maps[map] != 0xffff;
  return rf_roam_stage_times[stage] == night ? stage : twin(stage);
}

/* The map a stage is an area of (not Base Camp), 0 for none. */
static u32 map_of(u16 stage) {
  for (u32 map = 1; map < RF_MAPS; map++) {
    const u16 *s;
    u32 n = stages_of(map, &s);
    for (u32 i = 1; i < n; i++)
      if (s[i] == stage) return map;
  }
  return 0;
}

static int in_code(const u8 *p) { return rf_in_ram(p) && !((u32)p & 1); }

/* A species' movement table, or 0; for one that also walks between areas, 0. */
static const u8 *moves_of(u32 em) {
  if (em >= ROAM_SPECIES || *(const u32 *)(rf_em_chunks + em * EM_CHUNK_BYTES + EM_CHUNK_WALKS)) return 0;
  const u8 *data = *(u8 *const *)(rf_em_chunks + em * EM_CHUNK_BYTES + EM_CHUNK_DATA);
  if (!in_code(data)) return 0;
  const u8 *moves = *(u8 *const *)(data + DATA_MOVES);
  return in_code(moves) ? moves : 0;
}

/* Whether a map of `n` stages is one to walk: two areas at least besides the camp. */
static int walked(u32 n) { return n > 2 && n <= MAX_AREAS + 1; }

/* Notes an area of its own map, by its place there from 1 (0 for none of it). */
static void add_ref(struct roamer *r, u32 place) {
  if (!place || r->nrefs >= MAX_AREAS) return;
  for (u32 j = 0; j < r->nrefs; j++)
    if (r->refs[j] == place - 1) return;
  r->refs[r->nrefs++] = (u8)(place - 1);
}

/* Whether `r` is a monster this is for, and its areas both ways if so. */
static void learn(struct roamer *r, u8 *m) {
  const u32 map = quest_map();
  r->m = m;
  r->root = *(u8 **)(m + MONSTER_AI_ROOT);
  r->map = (u8)map;
  r->em = m[UNIT_TYPE];
  r->foreign = 0;
  r->nrefs = 0;
  r->nareas = 0;
  r->home = 0;
  r->digs = 0;
  r->seed = 0;
  r->goal = 0xffff;
  r->area = r->area_home = 0xffff; /* the call enters it */
  if (r->em >= ROAM_SPECIES || map >= ROAM_MAPS || (rf_roam_native[r->em] >> map) & 1) return;
  if (!rf_em_is_large(rf_em_chunks, r->em) || rf_monster_is_siege(m) || r->em == EM_YAMA_TSUKAMI)
    return;
  if (!rf_in_ram_words(r->root)) return;
  const u16 *s;
  const u32 n = stages_of(map, &s);
  if (!walked(n)) return;
  r->areas = s + 1;
  r->nareas = (u8)(n - 1);
  /* An exit of this map's: the root does know it. */
  const u8 *exits = *(u8 *const *)(r->root + ROOT_EXITS);
  if (in_code(exits)) {
    for (u32 i = 0; i < MAX_EXITS; i++) {
      u16 st = *(const u16 *)(exits + i * 8);
      if (st >= MAX_AREA) break;
      if (on_map(st, map) || on_map(twin(st), map)) return;
    }
  }
  /* Its dig paths' areas, by day, on the map of the first. */
  u32 home = 0;
  const u8 *moves = moves_of(r->em);
  for (u32 i = 0; moves && i < MAX_EXITS; i++) {
    u16 st = *(const u16 *)(moves + i * 8);
    if (st >= MAX_AREA) break;
    if (on_map(st, map) || on_map(twin(st), map)) return;
    const u16 day = rf_roam_stage_times[st] ? twin(st) : st;
    if (!home) home = map_of(day);
    if (home) add_ref(r, on_map(day, home));
  }
  r->digs = r->nrefs >= 2;
  if (!r->digs) {
    r->nrefs = 0;
    home = 0;
  }
  const u8 *lists = *(u8 *const *)(r->root + ROOT_ROUTES);
  for (u32 i = 0; in_code(lists) && i < MAX_LISTS; i++) {
    const u16 *list = *(const u16 *const *)(lists + i * 4);
    if (!in_code((const u8 *)list)) break;
    for (u32 k = 0; k < MAX_LIST; k++) {
      u16 st = list[k];
      if (st == 0 || st >= MAX_AREA) break;
      if (on_map(st, map) || on_map(twin(st), map)) return;
      if (r->digs) continue;
      if (!home) home = map_of(st);
      if (home) add_ref(r, on_map(st, home));
    }
  }
  r->home = (u8)home;
  r->foreign = r->nrefs >= 2;
}

static int native_to(u32 em, u32 map) { return (rf_roam_native[em] >> map) & 1; }
u32 rf_roam_reaches(u32 em, u32 map) {
  const u16 *s;
  return em < ROAM_SPECIES && map < ROAM_MAPS && (native_to(em, map) || walked(stages_of(map, &s)));
}
u32 rf_roam_foreign(u32 em, u32 map) { return rf_roam_reaches(em, map) && !native_to(em, map); }

static struct roamer *roamer(u8 *m) {
  for (u32 i = 0; i < CACHE; i++) {
    struct roamer *r = &cache[i];
    if (r->m != m) continue;
    if (r->root != *(u8 **)(m + MONSTER_AI_ROOT) || r->map != (u8)quest_map() || r->em != m[UNIT_TYPE])
      learn(r, m);
    return r;
  }
  /* One this isn't for, or that's dead, makes way first. */
  for (u32 i = 0; i < CACHE; i++, next++) {
    const struct roamer *old = &cache[next % CACHE];
    if (!old->m || !old->foreign || *(const s16 *)(old->m + UNIT_HP) <= 0) break;
  }
  struct roamer *r = &cache[next++ % CACHE];
  learn(r, m);
  return r;
}

/* The j-th of the root's areas. */
static u16 ref(const struct roamer *r, u32 j) {
  const u16 *s = 0;
  stages_of(r->home, &s);
  return s ? s[r->refs[j]] : 0;
}

/* An area of this map as the root has it: the i-th area is its (i mod its count)-th. */
static u16 to_home(const struct roamer *r, u16 area) {
  for (u32 i = 0; i < r->nareas; i++)
    if (r->areas[i] == area) return at_this_time(ref(r, i % r->nrefs), r->map);
  return area;
}

/*
 * An area the root named, as one of this map's: one of the areas standing
 * for it, the same one until the monster moves on; never the one it's in.
 */
static u16 to_here(const struct roamer *r, u16 area) {
  if (area >= MAX_AREA || on_map(area, r->map)) return area;
  u32 j = 0;
  while (j < r->nrefs && ref(r, j) != area && twin(ref(r, j)) != area) j++;
  u32 first, step;
  if (j < r->nrefs) {
    first = j;
    step = r->nrefs;
  } else {
    first = area % r->nareas;
    step = r->nareas;
  }
  u32 count = first < r->nareas ? (r->nareas - first + step - 1) / step : 1;
  u32 i = first + (r->seed % count) * step;
  if (i >= r->nareas) i = first % r->nareas;
  u16 here = r->areas[i];
  if (here == *(const u16 *)(r->m + UNIT_AREA)) here = r->areas[(i + 1) % r->nareas];
  return here;
}

/*
 * The monster is in `area` now: what its AI takes it for, the same for its whole
 * stay and as where it came from after. That's the area its AI named where it's
 * the one it was sent to: on a small map, or for a name not in its root's areas,
 * the numbering alone would have it never arrive.
 */
static void enter(struct roamer *r, u16 area) {
  const int arrived = area < MAX_AREA && area == r->goal;
  r->came = r->area;
  r->came_home = r->area_home;
  r->area = area;
  r->area_home = arrived ? r->goal_home : to_home(r, area);
  if (arrived) r->goal = 0xffff;
}

/*
 * The area of this map a monster told to go to `area` goes to, kept until it
 * has been there: a route list names its area again in each on the way.
 */
static u16 go_to(struct roamer *r, u16 area) {
  if (area >= MAX_AREA || on_map(area, r->map)) return area;
  const u16 named = at_this_time(area, r->map);
  if (r->goal < MAX_AREA && r->goal_home == named) return r->goal;
  r->goal = to_here(r, area);
  r->goal_home = named;
  return r->goal;
}

/*
 * How many of FIELD are areas now. In the other modes the route's two are a
 * list of the species' places and an index in it, or a unit: made an area, the
 * list was read far past the species' few, and the game crashed.
 */
static u32 area_fields(const u8 *m) {
  return *(const u16 *)(m + MONSTER_ROUTE_MODE) == MODE_AREA ? FIELDS : ALWAYS_AREAS;
}

/*
 * Takes up the area the monster is on its way to, where another console sent
 * it there: online, the one that runs a monster changes, and only the fields
 * come over. The one its AI named isn't among them: it's the numbering's.
 */
static void take_over(struct roamer *r, const u8 *m) {
  u16 to = *(const u16 *)(m + MONSTER_ROUTE_GOAL);
  if (to >= MAX_AREA && *(const u16 *)(m + MONSTER_ROUTE_MODE) == MODE_AREA)
    to = *(const u16 *)(m + MONSTER_ROUTE_AREA2);
  if (to >= MAX_AREA || to == r->goal || to == r->area || !on_map(to, r->map)) return;
  r->goal = to;
  r->goal_home = to_home(r, to);
}

static int ours(const void *fn) {
  for (const u32 *op = rf_roam_ops; *op; op++)
    if ((const void *)*op == fn) return 1;
  return 0;
}

/* The movement table made for this map (see the top): a record per area, each to every area. */
static struct {
  s16 area, count;
  const void *to;
} records[MAX_AREAS + 1];
static struct {
  u16 area, points;
  const void *point;
  u32 x, y, z; /* f32s, where it comes up: the middle of the area's frame, underground */
  u16 facing, pad;
} paths[MAX_AREAS];
static struct {
  u32 x, y, z, reach; /* f32s */
  u16 a, b;           /* as the game's own points have them */
} point;
static u32 made_for; /* the map they're for, 0 for none */

/* An f32 halved, by its exponent (the blob has no float maths). */
static u32 half(u32 f) { return (f & 0x7f800000) ? f - (1u << 23) : f; }

static void make_paths(const struct roamer *r) {
  if (made_for == r->map) return;
  for (u32 i = 0; i < r->nareas; i++) {
    const u8 *b = rf_roam_stage_bounds + r->areas[i] * 32;
    paths[i].area = r->areas[i];
    paths[i].points = 1;
    paths[i].point = &point;
    paths[i].x = half(*(const u32 *)(b + BOUNDS_WIDTH));
    paths[i].y = BELOW;
    paths[i].z = half(*(const u32 *)(b + BOUNDS_DEPTH));
    paths[i].facing = 0;
    records[i].area = (s16)r->areas[i];
    records[i].count = (s16)r->nareas;
    records[i].to = paths;
  }
  records[r->nareas].area = -1;
  records[r->nareas].count = 0;
  records[r->nareas].to = 0;
  made_for = r->map;
}

/* The game looking up a record: for a burrower here, in this map's table, its one point where it is. */
static void lookup(struct rf_menu *c) {
  u8 *m = (u8 *)c->args[0];
  if (!rf_in_ram_words(m)) return;
  const u8 *moves = moves_of(m[UNIT_TYPE]);
  if (!moves || (const u8 *)c->args[1] != moves) return;
  struct roamer *r = roamer(m);
  if (!r->foreign || !r->digs) return;
  make_paths(r);
  const u32 *at = (const u32 *)(m + UNIT_POSITION);
  point.x = at[0];
  point.y = at[1];
  point.z = at[2];
  point.reach = REACH;
  point.a = 1;
  point.b = 0;
  c->result = (s32)rf_forward(c, c->args[0], (u32)records, c->args[2], c->args[3]);
  c->handled = 1;
}

/*
 * Op 3F (`3F area.hi area.lo speed`) with the area it names as one of this
 * map's, by a copy of it; where its script goes on is the script's again.
 */
static void dig(struct rf_menu *c, struct roamer *r) {
  const u8 *pc = (const u8 *)c->args[1];
  u8 copy[4];
  u16 area = (u16)(pc[0] << 8 | pc[1]);
  area = go_to(r, area);
  copy[0] = (u8)(area >> 8);
  copy[1] = (u8)area;
  copy[2] = pc[2];
  copy[3] = pc[3];
  u8 *m = (u8 *)c->args[0];
  const u8 *next = (const u8 *)rf_forward(c, c->args[0], (u32)copy, c->args[2], c->args[3]);
  u32 *resume = (u32 *)(m + MONSTER_3F_RESUME);
  if (*resume >= (u32)copy && *resume <= (u32)copy + sizeof copy) *resume = (u32)pc + (*resume - (u32)copy);
  /* Past the op, or the move script it jumps to. */
  if (next >= copy && next <= copy + sizeof copy) next = pc + (next - copy);
  c->result = (s32)next;
  c->handled = 1;
}

static void call(u8 *p) {
  struct rf_menu *c = (struct rf_menu *)p;
  if (c->handled) return;
  if (c->game == rf_roam_lookup) {
    lookup(c);
    return;
  }
  if (!ours(c->game)) return;
  u8 *m = (u8 *)c->args[0];
  if (!rf_in_ram_words(m)) return;
  struct roamer *r = roamer(m);
  if (!r->foreign) return;
  u16 *area = (u16 *)(m + UNIT_AREA);
  u16 *came = (u16 *)(m + MONSTER_CAME_FROM);
  if (*area != r->area) {
    enter(r, *area);
    r->seed = (u16)(r->seed * 5 + 3 + *(const u16 *)(m + UNIT_ROLL));
  }
  if (r->digs && c->game == (const void *)rf_roam_ops[OP_DIG]) {
    dig(c, r);
    return;
  }
  take_over(r, m);
  const u16 real = *area, real_came = *came;
  u16 was[FIELDS];
  const u32 before = area_fields(m);
  for (u32 i = 0; i < FIELDS; i++) was[i] = *(const u16 *)(m + FIELD[i]);
  /* Op 06 reads its area only to compare with other units', or to name it: the real one. */
  const u16 home_area = c->game == (const void *)rf_roam_ops[OP_ROUTE] ? real : r->area_home;
  const u16 home_came = real_came == r->came ? r->came_home : to_home(r, real_came);
  *area = home_area;
  *came = home_came;
  u8 *save = *rf_roam_save;
  const u8 map = save ? save[SAVE_MAP] : 0;
  if (save && c->game == (const void *)rf_roam_ops[0]) save[SAVE_MAP] = r->home;
  c->result = (s32)rf_forward(c, c->args[0], c->args[1], c->args[2], c->args[3]);
  c->handled = 1;
  if (save) save[SAVE_MAP] = map;
  if (*area == home_area) *area = real;
  if (*came == home_came) *came = real_came; /* op 18 forgets it */
  const u32 after = area_fields(m);
  /*
   * A route list come to its end names the area it's in. It may end short of
   * the goal, in another area that is the one it names to the AI: it has arrived.
   */
  const int arrives = c->game == (const void *)rf_roam_ops[OP_LIST];
  for (u32 i = 0; i < after; i++) {
    u16 *f = (u16 *)(m + FIELD[i]);
    if (i < before && *f == was[i]) continue;
    *f = arrives && *f == home_area ? real : go_to(r, *f);
  }
}

/* Every frame: the village loads lobby_task where game_task was, so a quest ended. */
static void pad(u8 *p) {
  (void)p;
  if (rf_game_task_loaded()) return;
  for (u32 i = 0; i < CACHE; i++) cache[i].m = 0;
  made_for = 0;
}

void rf_roam_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  for (u32 i = 0; i < CACHE; i++) cache[i].m = 0;
  made_for = 0;
  rf_on(RF_HOOK_MENU, call);
  rf_on(RF_HOOK_PAD, pad);
}
