/*
 * Infested (included by pact.c): small monsters keep coming back, in every
 * area the map has them in. See src/patches/pact-infest.ts for the table of
 * each map's areas, and docs/pact-monsters.md, "Infested".
 *
 * How the game runs a quest's small monsters (EU EBOOT):
 * - The quest object's +0x718 points at the file's three spawn sets (offsets
 *   from the file), +0x20 is the set in use. A set is a list of areas, each
 *   { u32 stage, u32 0, preload list, records } (offsets from the file),
 *   until a stage of 0 (0x088697D4 finds an area's).
 * - Going into an area (0x08870E88) loads the species its preload list
 *   names, then (0x088714F8) lets out every record not slain (+0x2E bit 1)
 *   with the game's spawn, spawn(monsters, record), and sets its +8 to the
 *   area. Nothing comes out while the hunter stays.
 * - A kill (0x0886AB7C) counts the record's +4 down: with some left it's
 *   4 ("killed, more to come"), else 1 (slain for good). Leaving the area
 *   (0x088718F4, 0x0886D2E4) turns 4 back into 2 with its health unset
 *   (+0x32 -1), so it's out again next time.
 * - Loading the quest (0x08869D84) sets +0x718 to the file plus header
 *   +0x18, the file itself where that's 0; nothing else writes it. +0x71C
 *   is another list, of record groups the setup and a kill's lookup read as
 *   well, not a copy of +0x718's (overrun.c adds its pack there).
 * - The quest's setup (0x0886DC68, 0x0886D5E4) gives each record state 2,
 *   health -1, slot 0xFF, an index (+0x2C, which a kill finds its record by
 *   with its slot, 0x0886DD3C), size 100 (+0x30) and a flag from its
 *   species (+0x35). The spawn copies the index to the monster as a
 *   halfword (+0x4AC, 0x09AB2CC8), and the kill compares the two as
 *   halfwords, so the added records' 0x200 and up are found.
 * - The kill's lookup, the leave's reset and the group chain all find an
 *   area through +0x718 (0x088697D4), so they read the copy once it's in.
 * - An area's entry points at its current group. Going in (0x0886D374),
 *   if every record of it is killed or slain (+0x2E & 5) and a 0xFFFE
 *   follows, the entry is moved on to the next group and preload list.
 *
 * Sealed, the pact: the last group's counts go to INFEST_COUNT, so it's
 * never slain for good (an earlier group runs out as it would, so the next
 * comes); the sets are copied with an area from the map's table
 * (rf_pact_infest) added for each the quest leaves empty, but the Base
 * Camp; and in the hunter's area a record killed comes out again
 * INFEST_FRAMES of quest time later, where it first did. Unless a goal is
 * a delivery (Kelbi Horns, say), the map's herbivores become its hunter
 * (the table's): in each record and preload list, every group's; the
 * hunter's own area once they've left it, as its species are loaded.
 */
__attribute__((weak)) extern const u8 rf_pact_infest[];
/* spawn(monsters, record), EU game_task 0x09AB2958 (src/patches/overrun.ts, findSpawn); 0 where it wasn't found. */
__attribute__((weak)) extern const u32 rf_pact_spawn_fn[];

#define INFEST_MAGIC 0x324e4950 /* "PIN2" */
#define INFEST_DIR 24           /* after the magic, the maps and the herbivores' bits */
#define INFEST_RECORDS 4
#define INFEST_HEAD (4 + 16) /* a donor's stage, records and preload list, before its records */
#define INFEST_COUNT 99   /* a record's count, topped up below INFEST_LOW */
#define INFEST_LOW 50
#define INFEST_FRAMES 600 /* 20 s of quest time from a kill to its return */
#define INFEST_RETRY 30   /* no free slot: try again a second later */
/*
 * The added records' indexes: past any quest's (70 records at most) and
 * overrun.c's pack (from 0x40), and below 512: the game tallies the
 * quest's small monsters by species (0x08873554, from game_task too),
 * marking each record's index in a 512-bit map at quest +0x56C, past which
 * are the quest's own fields.
 */
#define INFEST_INDEX 0x100

/* The file's header: its spawn sets; and a trigger's kind (H_OBJECTIVES, pact.c) for a monster. */
#define H_SMALL 0x18
#define TRIGGER_MONSTER 1
/* The quest object: the spawn sets, and the set in use. */
#define Q_SMALL_SETS 0x718
#define Q_SMALL_SET 0x20
/* A record's fields (REC_BYTES, pact-added.c, before this file). */
#define REC_COUNT 4
#define REC_STAGE 8
#define REC_SIZE 0x30
#define REC_SPECIES_FLAG 0x35
#define EM_CHUNK_FLAGS 0x5c /* bit 2: a record's +0x35 */
#define SMALL_END 0xffff
#define SMALL_NEXT 0xfffe /* a later group of the area's */
#define STATE_OUT 2
#define STATE_KILLED 4
#define STATE_SLAIN 1

#define INFEST_SETS 3
#define INFEST_AREAS 32 /* an area list's entries, the added ones too */
#define INFEST_DONORS 24
#define INFEST_WALK 64 /* records an area's walk reads at most */
#define INFEST_DUE INFEST_WALK /* a kill of each of an area's records due back at once */

static u32 infest_sets[INFEST_SETS + 1];
static u32 infest_lists[INFEST_SETS][(INFEST_AREAS + 1) * 4];
static u32 infest_preload[INFEST_DONORS][4];
static u8 infest_records[INFEST_DONORS][INFEST_RECORDS * REC_BYTES + 4] __attribute__((aligned(4)));
static struct {
  u8 *rec;
  s32 due; /* the quest clock it comes out at (it counts down) */
} infest_due[INFEST_DUE];
static u8 infesting;
static u16 infest_stage; /* the area the due list is for */

static const u8 *infest_data(void) {
  const u8 *d = rf_pact_infest;
  return d && *(const u32 *)d == INFEST_MAGIC ? d : 0;
}
static int infest_spawn_found(void) { return rf_pact_spawn_fn && rf_pact_spawn_fn[0]; }

/* The map's donor areas: their entries, and how many. */
static const u8 *infest_donors(u32 map, u32 *count) {
  const u8 *d = infest_data();
  *count = 0;
  if (!d || map >= *(const u32 *)(d + 4)) return 0;
  const u8 *dir = d + INFEST_DIR + map * 8;
  *count = *(const u16 *)(dir + 4);
  if (*count > INFEST_DONORS) *count = INFEST_DONORS;
  return *count ? d + *(const u32 *)dir : 0;
}

/* The map's hunter, which takes the herbivores' place; 0 none. */
static u32 infest_hunter(u32 map) {
  const u8 *d = infest_data();
  if (!d || map >= *(const u32 *)(d + 4)) return 0;
  return *(const u16 *)(d + INFEST_DIR + map * 8 + 6);
}

/* Whether `em` is a herbivore Infested swaps. */
static int infest_calm(u32 em) {
  const u8 *d = infest_data();
  return d && em < 128 && ((*(const u32 *)(d + 8 + (em >> 5) * 4) >> (em & 31)) & 1);
}

/* The donor after `entry`: each is as long as its records. */
static const u8 *infest_next(const u8 *entry) { return entry + INFEST_HEAD + entry[3] * REC_BYTES; }

/* The file's offset as a pointer: the game's offsets wrap round to the blob's memory, as the copies' do. */
static u8 *at_file(u8 *file, u32 off) { return file + off; }

/* An area's records, as the game reads them: none for an offset of 0 or -1. */
static u8 *area_records(u8 *file, const u32 *entry) {
  const u32 off = entry[3];
  return off + 1 < 2 ? 0 : at_file(file, off);
}

/*
 * Each record of an area's current group through `fn`, with whether it's
 * the area's last group (ended by 0xFFFF, not a 0xFFFE before another).
 */
static void each_record(u8 *file, const u32 *entry, void (*fn)(u8 *rec, u32 arg, int last), u32 arg) {
  u8 *first = area_records(file, entry);
  if (!rf_in_ram(first)) return;
  u32 n = 0;
  while (n < INFEST_WALK && *(u16 *)(first + n * REC_BYTES) != SMALL_END && *(u16 *)(first + n * REC_BYTES) != SMALL_NEXT) n++;
  if (n == INFEST_WALK) return;
  const int last = *(u16 *)(first + n * REC_BYTES) == SMALL_END;
  for (u32 k = 0; k < n; k++) fn(first + k * REC_BYTES, arg, last);
}

/* The Base Camp: the map's first area, where Hunted's stage lists were found; 0 none known. */
static u32 infest_camp(u32 map) {
  u16 camp = 0;
  if ((u32)rf_pact_hunt < 2 || !rf_map_stages(map, rf_pact_stage_lists, &camp)) return 0;
  return camp;
}

/*
 * Whether an area's entry has small monsters: some record before the end
 * (an entry may list none). `bound`, where not 0, is the most its records'
 * offset may be: the header's own, read before the quest's file is loaded.
 */
static int smalls_in(u8 *file, const u32 *entry, u32 bound) {
  if (bound && (entry[3] >= bound - 1 || (entry[3] & 1))) return 0;
  const u8 *rec = area_records(file, entry);
  return rf_in_ram(rec) && *(const u16 *)rec != SMALL_END;
}

/* Whether a set's list (the file's, or none) has small monsters in `stage`; `bound` as smalls_in's. */
static int lists_stage(u8 *file, u32 list, u32 stage, u32 bound) {
  if (!list) return 0;
  const u32 *e = (const u32 *)at_file(file, list);
  for (u32 a = 0; a < INFEST_AREAS && rf_in_ram_words(e) && e[0]; a++, e += 4) {
    if ((e[0] & 0xffff) == stage && smalls_in(file, e, bound)) return 1;
  }
  return 0;
}

/* The header's spawn sets' offset, or 0 for none (or none that can be read). */
static u32 small_sets(const u8 *header) {
  const u32 small = *(const u32 *)(header + H_SMALL);
  return small >= 0x80 && small < QUEST_BYTES && !(small & 3) ? small : 0;
}

/* The file's sets: up to INFEST_SETS offsets into `sets`; how many. None where the header has none (+0x718 is then the file itself). */
static u32 file_sets(u8 *q, const u8 *header, u32 *sets) {
  const u32 *from = *(const u32 **)(q + HUD_QUEST + Q_SMALL_SETS);
  u32 n = 0;
  if (!small_sets(header)) return 0;
  if (rf_in_ram_words(from)) {
    while (n < INFEST_SETS && from[n]) sets[n] = from[n], n++;
  }
  return n;
}

/* The siege maps (header +0x68): no quest on them has small monsters but in one area, so there are none to copy. */
#define MAP_FORTRESS 1
#define MAP_TOWER_2 14

/*
 * Whether the quest is a siege's: on the Fortress or Tower 2, or a large
 * monster its tables list is Lao-Shan Lung (and Ashen), Shen Gaoren or Yama
 * Tsukami.
 */
static int is_siege(u8 *header) {
  if (header[H_MAP] == MAP_FORTRESS || header[H_MAP] == MAP_TOWER_2) return 1;
  const u8 *r[LARGE_MAX];
  const u32 n = large_records(header, r);
  for (u32 i = 0; i < n; i++) {
    const u32 em = *(const u16 *)r[i];
    if (rf_em_is_siege(em) || em == EM_YAMA_TSUKAMI) return 1;
  }
  return 0;
}

/*
 * Whether Infested means anything on the quest: small monsters in two areas
 * or more once the map's are added, no goal of the quest's a small
 * monster's (more of them would only help), and no siege.
 */
static int infest_fits(u8 *header) {
  if (!infest_spawn_found() || !infest_data()) return 0;
  const u32 id = *(u16 *)(header + H_QUEST_ID), rank = header[H_RANK];
  /* The Training School's and the Challenge quests' own setups, and the quests of no rank. */
  if ((id >= TRAINING_FIRST && id < TRAINING_END) || (id >= CHALLENGE_FIRST && id < CHALLENGE_END) || rank == 3 || rank == 4) return 0;
  /* Nor Snappy Litter!, whose pack needs the free slots, nor an endless hunt, as Added monster leaves them be. */
  if ((rf_endless_on && rf_endless_on()) || (rf_overrun_on && rf_overrun_on())) return 0;
  if (is_siege(header)) return 0;
  /*
   * Not beside a held Added monster, whose model and sound are loaded taken
   * or not: its room was measured against the quest's own small monsters
   * (pact-added.c, tracks_room), and Infested's are others, and more.
   */
  if (added.phase == ADDED_HELD) return 0;
  for (u32 g = 0; g < 2; g++) {
    const u32 flags = *(u32 *)(header + H_GOALS + g * 8), em = *(u16 *)(header + H_GOALS + g * 8 + 4);
    if ((flags & 3) == GOAL_HUNT && em > 0 && em < SPECIES && !rf_em_is_large(rf_em_chunks, em)) return 0;
    /* Nor a trigger's: kills of a small monster that let something out (a goal's delivery, on quests 10 and 1018). */
    const u32 kind = *(u32 *)(header + H_OBJECTIVES + g * 8), tem = *(u16 *)(header + H_OBJECTIVES + g * 8 + 4);
    if (kind == TRIGGER_MONSTER && tem > 0 && tem < SPECIES && !rf_em_is_large(rf_em_chunks, tem)) return 0;
  }
  const u32 map = header[H_MAP], camp = infest_camp(map);
  u32 count;
  const u8 *donors = infest_donors(map, &count);
  u32 areas = 0;
  /* The file's first set's areas, then the donors' it lacks. */
  const u32 small = small_sets(header);
  u32 first = 0;
  if (small) first = *(u32 *)(header + small);
  if (first && (first >= QUEST_BYTES || (first & 3))) first = 0;
  if (first) {
    const u32 *e = (const u32 *)(header + first);
    for (u32 a = 0; a < INFEST_AREAS && (u32)(e + 4) <= (u32)(header + QUEST_BYTES) && e[0]; a++, e += 4) areas += smalls_in(header, e, QUEST_BYTES);
  }
  if (camp) {
    const u8 *entry = donors;
    for (u32 d = 0; d < count; d++, entry = infest_next(entry)) {
      const u32 stage = *(const u16 *)entry;
      if (stage != camp && !lists_stage(header, first, stage, QUEST_BYTES)) areas++;
    }
  }
  return areas >= 2;
}

/* The last group's counts up, so none is slain for good; one slain already comes back. */
static void top_up(u8 *rec, u32 stage, int last) {
  if (!last) return;
  if ((s8)rec[REC_COUNT] < INFEST_LOW) rec[REC_COUNT] = INFEST_COUNT;
  if (*(s16 *)(rec + SPAWN_STATE) == STATE_SLAIN) {
    /* In the hunter's area it's out again the way a kill's is; elsewhere when the hunter goes in. */
    *(s16 *)(rec + SPAWN_STATE) = *(u16 *)(rec + REC_STAGE) == stage ? STATE_KILLED : STATE_OUT;
    *(s16 *)(rec + SPAWN_HP) = -1;
    rec[SPAWN_SLOT] = 0xff;
  }
}

static u16 infest_to;    /* the hunter the herbivores become this quest; 0 none */
static u16 infest_later; /* the hunter's area at the seal, swapped once they leave it; 0 none */

/* The species' flag a record carries (+0x35), as the quest's setup gives it. */
static u8 species_flag(u32 em) { return em < SPECIES ? (rf_em_chunks[em * EM_CHUNK_BYTES + EM_CHUNK_FLAGS] >> 2) & 1 : 0; }

/* A herbivore's record made the hunter's. */
static void swap_record(u8 *rec) {
  if (!infest_to || !infest_calm(*(u16 *)rec)) return;
  *(u16 *)rec = infest_to;
  *(u16 *)(rec + 2) = 0;
  rec[REC_SPECIES_FLAG] = species_flag(infest_to);
}

/* A preload list's herbivores made the hunter, once: the rest in order, -1 after. */
static void swap_preload(u32 *list) {
  if (!infest_to || !rf_in_ram_words(list)) return;
  u32 out[4], n = 0;
  for (u32 k = 0; k < 4; k++) {
    if (list[k] == 0xffffffff) continue;
    u32 word = infest_calm(list[k] & 0xffff) ? infest_to : list[k];
    u32 j = 0;
    while (j < n && (out[j] & 0xffff) != (word & 0xffff)) j++;
    if (j == n) out[n++] = word;
  }
  for (u32 k = 0; k < 4; k++) list[k] = k < n ? out[k] : 0xffffffff;
}

/* An area's herbivores made the hunter: every group's records, and each group's preload list. */
static void swap_area(u8 *file, const u32 *entry) {
  u8 *rec = area_records(file, entry);
  if (!infest_to || !rf_in_ram(rec)) return;
  u32 groups = 1;
  for (u32 k = 0; k < INFEST_WALK; k++, rec += REC_BYTES) {
    const u32 em = *(u16 *)rec;
    if (em == SMALL_END) break;
    if (em == SMALL_NEXT) groups++;
    else swap_record(rec);
  }
  if (entry[2] + 1 < 2) return;
  for (u32 g = 0; g < groups && g < INFEST_WALK; g++) swap_preload((u32 *)at_file(file, entry[2] + g * 16));
}

/* A donor area's own copy, set up as the quest's setup sets the file's records; its index into the copies. */
static u32 infest_take(const u8 *entry, u32 d) {
  for (u32 k = 0; k < 4; k++) infest_preload[d][k] = *(const u32 *)(entry + 4 + k * 4);
  swap_preload(infest_preload[d]);
  const u32 n = entry[3] <= INFEST_RECORDS ? entry[3] : INFEST_RECORDS;
  u8 *rec = infest_records[d];
  for (u32 k = 0; k < n; k++, rec += REC_BYTES) {
    const u8 *from = entry + INFEST_HEAD + k * REC_BYTES;
    for (u32 b = 0; b < REC_BYTES; b++) rec[b] = from[b];
    const u32 em = *(u16 *)rec;
    *(s16 *)(rec + SPAWN_STATE) = STATE_OUT;
    *(s16 *)(rec + SPAWN_HP) = -1;
    rec[SPAWN_SLOT] = 0xff;
    *(u16 *)(rec + REC_INDEX) = (u16)(INFEST_INDEX + d * INFEST_RECORDS + k);
    *(u16 *)(rec + REC_SIZE) = 100;
    rec[REC_SPECIES_FLAG] = species_flag(em);
    rec[REC_COUNT] = INFEST_COUNT;
    swap_record(rec);
  }
  *(u16 *)rec = SMALL_END;
  return d;
}

/* Whether the seal can take hold: the quest's file and header in memory. */
static int infest_ready(u8 *q) {
  return rf_in_ram_words(*(u8 **)(q + HUD_QUEST + QUEST_FILE)) && header_of(q);
}

/* Sealed (infest_ready said so): the copies in, the counts up. */
static void infest_seal(u8 *q) {
  u8 *quest = q + HUD_QUEST;
  u8 *file = *(u8 **)(quest + QUEST_FILE);
  u8 *header = header_of(q);
  if (!rf_in_ram_words(file) || !header) return;
  /* An earlier quest's sets gone, so a set past this one's finds none. */
  for (u32 s = 0; s <= INFEST_SETS; s++) infest_sets[s] = 0;
  infesting = 1;
  infest_stage = 0;
  for (u32 k = 0; k < INFEST_DUE; k++) infest_due[k].rec = 0;
  const u32 stage = *(u16 *)(save + SAVE_STAGE), map = header[H_MAP], camp = infest_camp(map);
  /* No swap where a goal is a delivery: what's asked for may be the herbivores'. */
  infest_to = (u16)infest_hunter(map);
  for (u32 g = 0; g < 2; g++) {
    if ((*(u32 *)(header + H_GOALS + g * 8) & 3) == GOAL_DELIVERY_FILE) infest_to = 0;
  }
  infest_later = 0;
  u32 sets[INFEST_SETS];
  u32 n = file_sets(q, header, sets);
  /* No small monsters of its own: three empty sets for the map's. */
  if (!n) {
    for (; n < INFEST_SETS; n++) sets[n] = 0;
  }
  u32 count = 0;
  const u8 *donors = camp ? infest_donors(map, &count) : 0;
  s8 taken[INFEST_DONORS];
  for (u32 d = 0; d < INFEST_DONORS; d++) taken[d] = -1;
  u32 copies = 0;
  for (u32 s = 0; s < n; s++) {
    u32 *list = infest_lists[s], a = 0;
    if (sets[s]) {
      const u32 *e = (const u32 *)at_file(file, sets[s]);
      for (u32 i = 0; i < INFEST_WALK && a < INFEST_AREAS && rf_in_ram_words(e) && e[0]; i++, e += 4) {
        /* An area listed with none: left out, so the map's donor fills it (the game finds the first entry for a stage). */
        if (!smalls_in(file, e, 0)) continue;
        for (u32 w = 0; w < 4; w++) list[a * 4 + w] = e[w];
        each_record(file, e, top_up, stage);
        /* The hunter's area has its species loaded: swapped once they leave. */
        if ((e[0] & 0xffff) == stage) infest_later = (u16)stage;
        else swap_area(file, e);
        a++;
      }
    }
    const u8 *entry = donors;
    for (u32 d = 0; d < count && a < INFEST_AREAS; d++, entry = infest_next(entry)) {
      const u32 area = *(const u16 *)entry;
      if (area == camp || lists_stage(file, sets[s], area, 0)) continue;
      /* One copy a donor, whichever sets take it, as the game shares an area's group. */
      if (taken[d] < 0) taken[d] = (s8)infest_take(entry, copies++);
      list[a * 4] = area;
      list[a * 4 + 1] = 0;
      list[a * 4 + 2] = (u32)infest_preload[(u8)taken[d]] - (u32)file;
      list[a * 4 + 3] = (u32)infest_records[(u8)taken[d]] - (u32)file;
      a++;
    }
    for (u32 w = 0; w < 4; w++) list[a * 4 + w] = 0;
    infest_sets[s] = (u32)list - (u32)file;
  }
  infest_sets[n] = 0;
  *(u32 **)(quest + Q_SMALL_SETS) = infest_sets;
}

/* The hunter's area in the set in use: its entry in the copy, or 0. */
static const u32 *infest_area(u8 *quest, u32 stage) {
  const s32 set = (s8)quest[Q_SMALL_SET];
  if (set < 0 || set >= INFEST_SETS || !infest_sets[set]) return 0;
  const u32 *e = infest_lists[set];
  for (u32 a = 0; a < INFEST_AREAS && e[0]; a++, e += 4) {
    if ((e[0] & 0xffff) == stage) return e;
  }
  return 0;
}

static s32 infest_clock;

/* A record of the hunter's area: killed, it's due back; due, it's let out again. */
static void infest_record(u8 *rec, u32 stage, int last) {
  if (last && (s8)rec[REC_COUNT] < INFEST_LOW) rec[REC_COUNT] = INFEST_COUNT;
  if (*(s16 *)(rec + SPAWN_STATE) != STATE_KILLED) return;
  u32 free = INFEST_DUE, k = 0;
  for (; k < INFEST_DUE && infest_due[k].rec != rec; k++) {
    if (!infest_due[k].rec && free == INFEST_DUE) free = k;
  }
  if (k == INFEST_DUE) {
    if (free < INFEST_DUE) infest_due[free].rec = rec, infest_due[free].due = infest_clock - INFEST_FRAMES;
    return;
  }
  if (infest_clock > infest_due[k].due) return;
  /* As the area's entry lets it out: health unset, no slot yet. */
  *(s16 *)(rec + SPAWN_STATE) = STATE_OUT;
  *(s16 *)(rec + SPAWN_HP) = -1;
  rec[SPAWN_SLOT] = 0xff;
  u8 *unit = ((u8 * (*)(u8 *, u8 *))rf_pact_spawn_fn[0])(*rf_monsters, rec);
  if (unit) {
    *(u16 *)(rec + REC_STAGE) = (u16)stage;
    infest_due[k].rec = 0;
  } else {
    *(s16 *)(rec + SPAWN_STATE) = STATE_KILLED; /* no free slot */
    infest_due[k].due = infest_clock - INFEST_RETRY;
  }
}

/* Each quest frame while it's sealed and under way. */
static void infest_frame(u8 *q) {
  if (!infesting) return;
  u8 *quest = q + HUD_QUEST;
  if (quest[QUEST_STATE] || !rf_in_ram_words(*rf_monsters)) return;
  /* Another quest's sets: not the copy any more. */
  if (*(u32 **)(quest + Q_SMALL_SETS) != infest_sets) {
    infesting = 0;
    return;
  }
  const u32 stage = *(u16 *)(save + SAVE_STAGE);
  if (stage != infest_stage) {
    /* A new area: the last one's kills are back when the hunter is. */
    for (u32 k = 0; k < INFEST_DUE; k++) infest_due[k].rec = 0;
    infest_stage = (u16)stage;
  }
  if (infest_later && stage != infest_later) {
    /* The area they sealed in, left: its herbivores swapped before they're back. */
    for (u32 s = 0; s < INFEST_SETS && infest_sets[s]; s++) {
      for (const u32 *e = infest_lists[s]; e[0] && e < infest_lists[s] + INFEST_AREAS * 4; e += 4) {
        if ((e[0] & 0xffff) == infest_later) swap_area(*(u8 **)(quest + QUEST_FILE), e);
      }
    }
    infest_later = 0;
  }
  const u32 *area = infest_area(quest, stage);
  if (!area) return;
  infest_clock = *(s32 *)(quest + QUEST_TIME);
  each_record(*(u8 **)(quest + QUEST_FILE), area, infest_record, stage);
}

static void infest_forget(void) { infesting = 0; }
