/*
 * Added monster (included by pact.c): another large monster in the quest,
 * out alongside its own, that the quest then needs hunted too. Weight 2 for
 * one of the quest's tier (cloak_weight's: its hardest monster's), 3 for one
 * a tier above. Only monsters the disc's own quests put on the map at the
 * rank (src/patches/pact-added.ts, rf_pact_added), so it knows its way
 * around and starts where they do.
 *
 * The game runs a quest's large monsters as two tracks (quest +0x768 and
 * +0x794, 44 bytes each): every table of the file's large monsters (a wave)
 * gives its first record to track 0 and its second to track 1. As the quest
 * starts (EU 0x08869904, after the departing load) the tracks are cleared
 * and filled from the tables (0x0886DB0C); then the memory for each track's
 * models and sounds is set aside, sized for its largest (0x08870D40,
 * 0x08871DCC), and the overlay the first wave's preload list names is
 * loaded (0x08871444). A little later, as the quest's opening fades in,
 * the quest start's spawn (0x08871BC4, called from game_task) spawns every
 * record on the first wave's list at once: that's how both tracks' first
 * monsters come out. Every frame after (0x0886A648, called from
 * 0x0886B2F4) a track whose unit slot is empty and whose current wave isn't
 * loaded yet (its "load requested" byte 0) has that wave's species loaded
 * and spawned: the waves after the first.
 *
 * So the monster has to be in the file before the quest starts, which is
 * before the window is drawn: it's picked when the quest is departed on (the
 * quest load hook), and put on track 1 of a quest whose tables never use it,
 * by pointing the file's tables at a copy (the offsets wrap round to the
 * blob's memory, as the details do) whose first wave has a second record.
 * Until the pact is sealed it's held, at both calls, which come through
 * hook 8: the quest start's spawn runs with the copy's list ended after the
 * quest's own record, and the per-frame call with track 1's "load
 * requested" byte set. Sealed with the pact, it's let out at the next
 * per-frame call by the game's spawn, the call the quest start's spawn
 * makes for each monster on its list (added_spawn); without, the track is
 * emptied. The pact's own readings of the quest's monsters leave it out
 * until it's out (large_records).
 *
 * What the game can hold at once is the disc's own quests on the map: two
 * monsters out at once need the same overlay or one of them none, and the
 * two tracks' models and sounds no more than the largest of that map's
 * quests with both tracks in use; its track's model takes one of the small
 * monsters' model slots; and in no area more is loaded than the disc's own
 * quests load there (tracks_room).
 */
/*
 * Made per disc (src/patches/pact-added.ts, encodeAdded): see that file for
 * the layout. Weak: a disc without it offers no Added monster.
 */
__attribute__((weak)) extern const u8 rf_pact_added[];
/* The per-frame track call's target (src/patches/pact-added.ts, findTrackCall), or 0 where it wasn't found. */
__attribute__((weak)) extern const u32 rf_pact_tracks_fn[];
/* The quest start's spawn of the first wave (src/patches/pact-added.ts, findStartSpawnCall), or 0 where it wasn't found. */
__attribute__((weak)) extern const u32 rf_pact_start_fn[];
/*
 * spawn(monsters, record), EU game_task 0x09AB2958 (src/patches/overrun.ts,
 * findSpawn), which lets the Added monster out, and Infested's small
 * monsters; 0 where it wasn't found.
 */
__attribute__((weak)) extern const u32 rf_pact_spawn_fn[];
/* Where the quest loader decrypts with buffer 0. */
__attribute__((weak)) extern u8 rf_pact_default_buf[];

#define ADDED_MAGIC 0x32444150 /* "PAD2" */
#define ADDED_MAPS 64
#define ADDED_ENTRY 64 /* u8 em, u8 band bits, u16 0, the record */
#define NO_OVERLAY 0xff
struct added_head {
  u32 magic;
  u32 maps;
  u32 sizes;   /* SPECIES of { u16 model, u16 sound }, in KB, 0xFFFF where unknown */
  u32 overlay; /* SPECIES of u8: its overlay group, NO_OVERLAY for none */
  u32 names;   /* SPECIES of u16 offsets of their names (0 for none) */
  /*
   * maps of { u16 model room, u16 sound room (KB), u16 entries, u8 count, u8 stages }:
   * the entries, then the stages' rooms, { u16 stage, u16 room (KB) } each
   */
  u32 map_dir;
};
struct added_map {
  u16 model, sound, entries;
  u8 count, stages;
};
#define TIER_EMS 96

/* The quest object (HUD + HUD_QUEST): track 1's count, current wave, species and "load requested". */
#define TRACK_BYTES 0x2c
#define T1_RECORD (QUEST_TRACK + TRACK_BYTES)
#define T1_EM (T1_RECORD + 0x14)
#define T1_COUNT (T1_RECORD + 0x1e)
#define T1_CURRENT (T1_RECORD + 0x1f)
#define T1_REQUESTED (T1_RECORD + 0x25)
#define REC_BYTES 60
#define REC_LEVEL 5
#define REC_QUANTITY 4
#define REC_INDEX 0x2c
#define REC_MODE 0xb /* 1: a start drawn from the quest's own list; the pool's have 0 */
#define LIST_ENTRIES 4
#define WAVES_MAX 8
#define LARGE_MAX 64 /* records large_records hands back */

enum { ADDED_NONE, ADDED_HELD, ADDED_OUT, ADDED_DROPPED };
static struct {
  u8 phase;
  u8 em;
  u8 weight; /* 2 or 3, its pact's */
  u8 pending; /* a departing load is under way */
  u8 seen;    /* this quest's window was decided (new_quest): its state is this quest's */
  u8 spawn;   /* sealed, and not out yet: the next per-frame calls let it out (added_spawn) */
  u16 waited; /* per-frame calls it has waited for track 0's monster's slot */
} added;
/* The copy of the tables: waves, the first wave's preload list and its two records. */
static u32 added_tables[WAVES_MAX * 4 + 4];
static u32 added_list[LIST_ENTRIES];
static u8 added_records[2 * REC_BYTES + 4] __attribute__((aligned(4)));
#define ADDED_RECORD (added_records + REC_BYTES)

static int unlocked(void);
static int pass_goal(u8 *header);
static int is_online(void);
static u32 rank_band(u8 *header);
static int capturable(u32 em);

/* What it keeps out of its window besides its own group (bars): Break, and Capture or nothing where it can't be captured. */
static u32 added_bars(void) {
  return BIT(penalty[BREAK].group) | (capturable(added.em) ? 0 : BIT(penalty[CAPTURE_ONLY].group));
}

/* Whether a pact sealed and kept is the Added monster's. */
static int added_taken(void) {
  for (u32 k = 0; k < OFFERS; k++) {
    if (((sealed >> k) & 1) && (offer[k].penalty == ADDED || offer[k].penalty == ADDED2)) return 1;
  }
  return 0;
}

static const struct added_head *added_data(void) {
  const struct added_head *h = (const struct added_head *)rf_pact_added;
  return h && h->magic == ADDED_MAGIC ? h : 0;
}

/*
 * A monster's tier, cloak_weight's: 1 easy, 3 hard, else 2.
 * (pact-quest.c's tables, which come after this file.)
 */
static u32 tier_of(u32 em);

/* Whether `p` is a table or records the file's offsets can be: in the file, or the added copy. */
static int added_copy(const u8 *p) {
  return p == (const u8 *)added_tables || p == (const u8 *)added_records;
}
static const u8 *large_at(u8 *header, u32 off, u32 align) {
  const u8 *p = header + off;
  if (added_copy(p)) return p;
  return off >= 0x80 && off < QUEST_BYTES && !(off & align) ? p : 0;
}

/*
 * The quest's large monster records, as its tables list them (up to 8 tables
 * of 8), into `out`: their count. The Added monster's only once it's out.
 */
static u32 large_records(u8 *header, const u8 **out) {
  const u8 *table = large_at(header, *(u32 *)(header + QFILE_LARGE), 3);
  u32 n = 0;
  if (!table) return 0;
  for (u32 t = 0; t < WAVES_MAX && *(const u16 *)table; t++, table += 16) {
    const u8 *m = large_at(header, *(const u32 *)(table + 12), 1);
    if (!m) continue;
    for (u32 k = 0; k < 8 && *(const u16 *)m != 0xffff && n < LARGE_MAX; k++, m += REC_BYTES) {
      if (m == ADDED_RECORD && added.phase != ADDED_OUT) continue;
      out[n++] = m;
    }
  }
  return n;
}

/* Its size in KB, model and sound, from the table; 0xFFFFFFFF where unknown. */
static u32 added_size(const struct added_head *h, u32 em, u32 sound) {
  const u32 kb = em < SPECIES ? ((const u16 *)(rf_pact_added + h->sizes))[em * 2 + sound] : 0xffff;
  return kb == 0xffff ? 0xffffffff : kb;
}
static const struct added_map *added_dir(const struct added_head *h, u32 map) {
  return (const struct added_map *)(rf_pact_added + h->map_dir) + map;
}
static u32 added_overlay(const struct added_head *h, u32 em) {
  return em < SPECIES ? rf_pact_added[h->overlay + em] : NO_OVERLAY;
}
static const char *added_name(void) {
  const struct added_head *h = added_data();
  if (!h || added.em >= SPECIES) return "";
  const u16 at = ((const u16 *)(rf_pact_added + h->names))[added.em];
  return at ? (const char *)rf_pact_added + at : "";
}

/*
 * The model slots an area's small monsters have (EU 0x08870E88 loads its
 * preload list into them as the hunter goes in): four, less one for each
 * track with a large monster. The Added monster's track has its model
 * loaded from the quest's start, held or not, so beside the quest's own
 * monster two are left.
 */
#define MODEL_SLOTS 4
#define SMALL_SETS 3
#define SMALL_AREAS 32
#define SMALL_RECORDS 64

/* The offset `off` of `bytes` in the file, aligned to `align` + 1; 0 for none. */
static const u8 *file_span(const u8 *header, u32 off, u32 bytes, u32 align) {
  return off >= 0x80 && off <= QUEST_BYTES - bytes && !(off & align) ? header + off : 0;
}

/*
 * The species the game loads in some stages whatever the area's preload list
 * says, into the small monsters' slots and before the list's own (EU
 * 0x08870F40); as STAGE_EXTRAS in src/patches/pact-added.ts. (It loads
 * others in a quest with one of the flags +0x28 & 0x1000010, not this one.)
 */
#define STAGE_EXTRA_EM 10
static const u8 stage_extras[] = {0x01, 0x10, 0x29, 0x36, 0x5c, 0x65, 0x6e, 0x94, 0x97, 0xc2, 0xcd, 0xe3};
static int stage_extra(u32 stage) {
  for (u32 k = 0; k < sizeof stage_extras; k++) {
    if (stage_extras[k] == stage) return 1;
  }
  return 0;
}

/*
 * What going into `stage` loads for a preload list: how many species it names
 * (its entries but -1, each species once), and the stage's own (stage_extra),
 * into `species`, and their models' size in KB, 0xFFFFFFFF where one isn't
 * known.
 */
static u32 list_bytes(const struct added_head *h, u32 stage, const u32 *list, u32 *species) {
  u32 n = 0, bytes = 0;
  if (stage_extra(stage)) {
    n = 1;
    bytes = added_size(h, STAGE_EXTRA_EM, 0);
    for (u32 k = 0; k < LIST_ENTRIES; k++) {
      if (list[k] != 0xffffffff && (list[k] & 0xffff) == STAGE_EXTRA_EM) n = bytes = 0; /* counted with the list */
    }
  }
  for (u32 k = 0; k < LIST_ENTRIES; k++) {
    if (list[k] == 0xffffffff) continue;
    u32 seen = 0;
    for (u32 j = 0; j < k; j++) seen |= list[j] != 0xffffffff && (list[j] & 0xffff) == (list[k] & 0xffff);
    if (seen) continue;
    n++;
    const u32 b = added_size(h, list[k] & 0xffff, 0);
    bytes = b == 0xffffffff || bytes == 0xffffffff ? 0xffffffff : bytes + b;
  }
  *species = n;
  return bytes;
}

/*
 * A stage's room on the map: the most the disc's own quests load while the
 * hunter is in it, both tracks' rooms and a group of its small monsters
 * (src/patches/pact-added.ts, stageRooms); 0 where none of them goes there.
 */
static u32 stage_room(const struct added_head *h, u32 map, u32 stage) {
  const struct added_map *m = added_dir(h, map);
  const u16 *s = (const u16 *)(rf_pact_added + m->entries + m->count * ADDED_ENTRY);
  for (u32 k = 0; k < m->stages; k++) {
    if (s[k * 2] == stage) return s[k * 2 + 1];
  }
  return 0;
}

/*
 * The room (KB) the quest's areas leave its large monsters' tracks: in each of
 * its spawn sets and areas, the stage's room less what its largest group of
 * small monsters loads, the least of them. 0 where an area has none, a group
 * of small monsters has more species than `slots`, or the file can't be read.
 *
 * The models and sounds of both tracks, the stage and the area's small
 * monsters all share the game's load arena, with little to spare: about
 * 580 KB in a quest with small monsters. The Added monster's model and
 * sound load from the quest's start, held or not, so in an area whose small
 * monsters are large (the Desert's Cephalos, the Swamp's Conga) they ran out
 * of it, and the game froze or crashed as the hunter went in. So no more
 * goes into an area than the disc's own quests put there. (Infested, which
 * changes an area's small monsters, isn't offered beside it: infest_fits.)
 */
static u32 tracks_room(const struct added_head *h, const u8 *header, u32 map, u32 slots) {
  const u32 *sets = (const u32 *)file_span(header, *(const u32 *)(header + QFILE_SMALL), 4, 3);
  if (!sets) return 0;
  u32 room = 0xffffffff;
  for (u32 s = 0; s < SMALL_SETS; s++) {
    if (!file_span(header, (u32)((const u8 *)&sets[s] - header), 4, 3)) return 0;
    if (!sets[s]) break;
    const u32 *e = (const u32 *)(header + sets[s]);
    for (u32 a = 0;; a++, e += 4) {
      if (a == SMALL_AREAS || !file_span(header, (u32)((const u8 *)e - header), 16, 3)) return 0;
      if (!e[0]) break;
      u32 most = 0;
      /* An area with no records (offset 0 or -1), or no preload lists, loads no small monsters. */
      if (e[3] + 1 >= 2 && e[2] + 1 >= 2) {
        const u8 *rec = file_span(header, e[3], 2, 1);
        if (!rec) return 0;
        u32 groups = 1, k = 0;
        for (; k < SMALL_RECORDS; k++, rec += REC_BYTES) {
          if (!file_span(header, (u32)(rec - header), 2, 1)) return 0;
          const u32 em = *(const u16 *)rec;
          if (em == 0xffff) break;
          groups += em == 0xfffe;
        }
        if (k == SMALL_RECORDS) return 0;
        for (u32 g = 0; g < groups; g++) {
          const u32 *list = (const u32 *)file_span(header, e[2] + g * 16, 16, 3);
          if (!list) return 0;
          u32 species;
          const u32 bytes = list_bytes(h, e[0], list, &species);
          if (species > slots || bytes == 0xffffffff) return 0;
          if (bytes > most) most = bytes;
        }
      }
      const u32 stage = stage_room(h, map, e[0]);
      if (stage <= most) return 0;
      if (stage - most < room) room = stage - most;
    }
  }
  return room == 0xffffffff ? 0 : room;
}

/*
 * Picks the monster and puts it in the file's tables, held; 0 where the quest
 * has no room for one, or the map none to add.
 */
static int add_monster(u8 *header) {
  const struct added_head *h = added_data();
  if (!h) return 0;
  const u32 id = *(u16 *)(header + QFILE_ID), rank = header[QFILE_RANK];
  /* The Training School's and the Challenge quests' own setups, and the quests of no rank. */
  if ((id >= TRAINING_FIRST && id < TRAINING_END) || (id >= CHALLENGE_FIRST && id < CHALLENGE_END) || rank == 3 || rank == 4) return 0;
  /* Its goal goes in the second slot; not beside a Paw Pass's, which time over wins anyway. */
  if (*(u32 *)(header + QFILE_GOAL + 8) || pass_goal(header)) return 0;
  const u32 map = header[QFILE_MAP];
  if (map >= h->maps) return 0;
  const u32 band = rank_band(header);
  const u32 at = *(u32 *)(header + QFILE_LARGE);
  if (at < 0x80 || at >= QUEST_BYTES || (at & 3)) return 0;
  /* Every wave one monster, track 0's: their species, the largest, and the records' highest index. */
  const u8 *tables = header + at;
  u32 waves = 0, tier = 1, model = 0, sound = 0, index = 0, overlay = NO_OVERLAY, mixed = 0;
  u32 species[WAVES_MAX];
  for (; waves < WAVES_MAX && *(const u16 *)(tables + waves * 16); waves++) {
    const u8 *t = tables + waves * 16;
    const u32 data = *(const u32 *)(t + 12);
    if (data < 0x80 || data >= QUEST_BYTES || (data & 1)) return 0;
    const u8 *m = header + data;
    const u32 em = *(const u16 *)m;
    if (!em || em >= SPECIES || *(const u16 *)(m + REC_BYTES) != 0xffff) return 0;
    if (added_size(h, em, 0) == 0xffffffff || added_size(h, em, 1) == 0xffffffff) return 0; /* sizes not known */
    species[waves] = em;
    const u32 i = *(const u16 *)(m + REC_INDEX);
    if (i > index) index = i;
    if (tier_of(em) > tier) tier = tier_of(em);
    if (added_size(h, em, 0) > model) model = added_size(h, em, 0);
    if (added_size(h, em, 1) > sound) sound = added_size(h, em, 1);
    const u32 o = added_overlay(h, em);
    if (o != NO_OVERLAY) {
      mixed |= overlay != NO_OVERLAY && overlay != o; /* a track that changes overlays */
      overlay = o;
    }
  }
  if (!waves || *(const u16 *)(tables + waves * 16)) return 0;
  const u32 list = *(const u32 *)(tables + 8);
  if (list < 0x80 || list >= QUEST_BYTES || (list & 3)) return 0;
  u32 free = LIST_ENTRIES;
  for (u32 k = 0; k < LIST_ENTRIES && free == LIST_ENTRIES; k++) {
    if (*(const s16 *)(header + list + k * 4) == -1) free = k;
  }
  if (free == LIST_ENTRIES) return 0;
  /* Its track's model takes a slot the small monsters' areas may need, and room in the load arena. */
  const u32 room = tracks_room(h, header, map, MODEL_SLOTS - 2);
  if (!room) return 0;
  /* What fits: of the quest's tier (2) or the one above (3), on the map at the rank, in room. */
  const struct added_map *dir = added_dir(h, map);
  const u8 *entries = rf_pact_added + dir->entries;
  const u32 count = dir->count;
  u32 fits[2] = {0, 0};
  u8 pool[2][32];
  for (u32 e = 0; e < count; e++) {
    const u8 *entry = entries + e * ADDED_ENTRY;
    const u32 em = entry[0];
    if (!((entry[1] >> band) & 1)) continue;
    u32 own = 0;
    for (u32 w = 0; w < waves; w++) own |= species[w] == em;
    if (own) continue;
    const u32 t = tier_of(em);
    if (t != tier && t != tier + 1) continue;
    const u32 o = added_overlay(h, em);
    /* One with an overlay only beside a track whose monsters need that one or none. */
    if (o != NO_OVERLAY && (mixed || (overlay != NO_OVERLAY && o != overlay))) continue;
    if (model + added_size(h, em, 0) > dir->model || sound + added_size(h, em, 1) > dir->sound) continue;
    if (model + sound + added_size(h, em, 0) + added_size(h, em, 1) > room) continue;
    const u32 k = t != tier;
    if (fits[k] < sizeof pool[0]) pool[k][fits[k]++] = (u8)e;
  }
  if (!fits[0] && !fits[1]) return 0;
  /* The round's, as the offers' (round_seed): taking the quest again adds the same monster. */
  seed = round_seed(*(u16 *)(header + QFILE_ID), 1);
  const u32 k = !fits[0] ? 1 : !fits[1] ? 0 : random(2);
  const u8 *entry = entries + pool[k][random(fits[k])] * ADDED_ENTRY;
  /* The copy: the tables, the first wave's preload list with it added, and its records. */
  for (u32 w = 0; w <= waves; w++) {
    for (u32 b = 0; b < 4; b++) added_tables[w * 4 + b] = *(const u32 *)(tables + w * 16 + b * 4);
  }
  for (u32 e = 0; e < LIST_ENTRIES; e++) added_list[e] = *(const u32 *)(header + list + e * 4);
  added_list[free] = entry[0];
  const u8 *first = header + *(const u32 *)(tables + 12);
  for (u32 b = 0; b < REC_BYTES; b++) added_records[b] = first[b], ADDED_RECORD[b] = entry[4 + b];
  ADDED_RECORD[REC_QUANTITY] = 1;
  ADDED_RECORD[REC_LEVEL] = first[REC_LEVEL];
  *(u16 *)(ADDED_RECORD + REC_INDEX) = (u16)(index + 1);
  *(u16 *)(added_records + 2 * REC_BYTES) = 0xffff;
  added_tables[2] = (u32)added_list - (u32)header;
  added_tables[3] = (u32)added_records - (u32)header;
  *(u32 *)(header + QFILE_LARGE) = (u32)added_tables - (u32)header;
  added.em = entry[0];
  added.weight = (u8)(2 + k);
  return 1;
}

/* The quest load hook: departing, the monster is picked and held; the file is read afresh next time. */
static void added_load(u8 *arg) {
  struct rf_load *l = (struct rf_load *)arg;
  if (l->phase == RF_LOAD_AFTER) {
    if (!added.pending || (l->result & 0xff) != 1) return;
    added.pending = 0;
    u8 *header = l->buf ? l->buf : rf_pact_default_buf;
    if (!rf_in_ram_words(header) || !unlocked() || is_online()) return;
    /*
     * Endless hunts and Snappy Litter! set their own tables up from the same
     * hook, registered before this one (runtime.c): theirs are left alone.
     */
    if ((rf_endless_on && rf_endless_on()) || (rf_overrun_on && rf_overrun_on()) ||
        (rf_swarm_on && rf_swarm_on())) return;
    if (add_monster(header)) {
      added.phase = ADDED_HELD;
      /* The file now points at the copy: the next load reads it again. */
      *(u16 *)(l->quest + RF_QUEST_LOADED_FILE) = 0xffff;
    }
    return;
  }
  if (l->quest[RF_QUEST_LOADER_STEP]) return; /* a load under way */
  added.phase = ADDED_NONE;
  added.seen = 0;
  added.spawn = 0;
  added.pending = l->phase == RF_LOAD_DEPART && added_data() && rf_pact_tracks_fn && rf_pact_tracks_fn[0] &&
                  rf_pact_start_fn && rf_pact_start_fn[0] && rf_pact_spawn_fn && rf_pact_spawn_fn[0] &&
                  rf_pact_default_buf;
}

/* Track 1 is the Added monster's, still to come. */
static int added_track(u8 *quest) {
  return *(u8 **)(quest + T1_RECORD) == ADDED_RECORD && quest[T1_COUNT] == 1 && !quest[T1_CURRENT];
}

/* Sealed with the pact: let out at the next per-frame calls (added_spawn), and its hunt the second goal. */
static void added_release(u8 *q) {
  u8 *quest = q + HUD_QUEST;
  if (added.phase != ADDED_HELD || !added_track(quest)) return;
  added.phase = ADDED_OUT;
  added.spawn = 1;
  added.waited = 0;
  for (u32 g = HUD_QUEST + QUEST_GOALS; g <= Q_GOALS_SET; g += Q_GOALS_SET - (HUD_QUEST + QUEST_GOALS)) {
    *(u32 *)(q + g + 8) = GOAL_USED | GOAL_HUNT;
    *(u16 *)(q + g + 12) = added.em;
    *(s16 *)(q + g + 14) = 1;
  }
  q[Q_GOAL_COUNT] = 2;
}

/* Not taken: the track is emptied, so nothing waits for it. */
static void added_drop(u8 *quest) {
  added.phase = ADDED_DROPPED;
  if (!added_track(quest)) return;
  quest[T1_COUNT] = 0;
  *(u8 **)(quest + T1_RECORD) = 0;
  quest[T1_EM] = 0;
}

/*
 * The quest start's spawn (hook 8): it spawns the first wave's whole list,
 * so the Added monster's record is taken off its end while the game's call
 * runs, and put back for track 1 after. Dropped already (the per-frame call
 * can come first), it stays on the list, so it's taken off then too.
 */
static void added_start(struct rf_menu *c) {
  if (added.phase != ADDED_HELD && added.phase != ADDED_DROPPED) return;
  u16 *em = (u16 *)ADDED_RECORD;
  const u16 was = *em;
  *em = 0xffff;
  c->result = (s32)rf_forward(c, c->args[0], c->args[1], c->args[2], c->args[3]);
  c->handled = 1;
  *em = was;
}

/*
 * Track 0's monster's slot: the spawn gives a large monster the first free
 * slot, and the tracks' calls look for each track's monster in its own (0
 * and 1). So while track 0's is still to come, it waits, two minutes at
 * most (a quest whose monster comes later); with none to come, it may
 * take slot 0.
 */
#define ADDED_WAIT 3600
#define T0_COUNT (QUEST_TRACK + 0x1e)
#define T0_CURRENT (QUEST_TRACK + 0x1f)

/*
 * Lets the sealed Added monster out, through the game's spawn, as the quest
 * start's spawn lets a quest's second monster out. Not by clearing track 1's
 * "load requested" byte for the per-frame call: that sets a monster up as a
 * later wave, and one let out that way froze the game as it came into the
 * hunter's area (drawing from memory that wasn't its own). Once it's out,
 * the per-frame call finds it in its slot and leaves track 1 be.
 */
static void added_spawn(u8 *quest) {
  if (!added_track(quest)) {
    added.spawn = 0; /* the tables were rewritten since: nothing to let out */
    return;
  }
  quest[T1_REQUESTED] = 1; /* the per-frame call stays off it */
  u8 *manager = *rf_monsters;
  if (!rf_in_ram_words(manager)) return;
  u8 **slots = (u8 **)(manager + MANAGER_MONSTERS);
  if (!slots[0] && quest[T0_CURRENT] < quest[T0_COUNT] && ++added.waited < ADDED_WAIT) return;
  u8 *unit = ((u8 * (*)(u8 *, u8 *))rf_pact_spawn_fn[0])(manager, ADDED_RECORD);
  if (unit) added.spawn = 0; /* else no free slot: again next frame */
}

/* The Added monster's tables, for an emergency's second monster (emergency-kinds.c), which has to fit as well. */
u32 rf_pact_room(const u8 *header, u32 slots) {
  const struct added_head *h = added_data();
  return h && header[QFILE_MAP] < h->maps ? tracks_room(h, header, header[QFILE_MAP], slots) : 0;
}
u32 rf_pact_size(u32 em, u32 sound) {
  const struct added_head *h = added_data();
  return h ? added_size(h, em, sound) : 0xffffffff;
}
u32 rf_pact_overlay(u32 em) {
  const struct added_head *h = added_data();
  return h ? added_overlay(h, em) : NO_OVERLAY;
}
const u8 *rf_pact_map_pool(u32 map, u32 *count) {
  const struct added_head *h = added_data();
  *count = h && map < h->maps ? added_dir(h, map)->count : 0;
  return *count ? rf_pact_added + added_dir(h, map)->entries : 0;
}

/* The per-frame track call and the quest start's spawn (hook 8): held until the pact is sealed. */
static void added_call(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (c->handled) return;
  if (rf_pact_start_fn && rf_pact_start_fn[0] && c->game == (const void *)rf_pact_start_fn[0]) {
    added_start(c);
    return;
  }
  if (!rf_pact_tracks_fn || !rf_pact_tracks_fn[0] || c->game != (const void *)rf_pact_tracks_fn[0]) return;
  u8 *quest = (u8 *)c->args[0];
  if (added.phase == ADDED_OUT && added.spawn) {
    if (rf_in_ram_words(quest)) added_spawn(quest);
    return;
  }
  if (added.phase != ADDED_HELD) return;
  if (!rf_in_ram_words(quest) || !added_track(quest)) {
    added.phase = ADDED_NONE; /* the tables were rewritten after it was added */
    return;
  }
  if (added.seen && (state == SKIPPED || (state == SEALED && !added_taken()))) added_drop(quest);
  else quest[T1_REQUESTED] = 1;
}
