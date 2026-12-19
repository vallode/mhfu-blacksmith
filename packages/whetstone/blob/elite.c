/*
 * Elite monsters (elites.enabled): now and then a large monster in a quest
 * is an elite, a stronger version of itself, in the spirit of World's
 * Tempered and Sunbreak's Afflicted monsters. Each of a quest's large
 * monsters is one or isn't by a roll made from the quest, its spawn record
 * and the round (rarely in Low Rank, never in the Village's 1★): the same
 * until the hunter sleeps or a quest ends, so the quest counters' cards
 * show it beforehand, a faint purple band behind the quest's name. An elite
 * has more health, hits harder, moves faster, pauses less between moves,
 * recovers and turns faster, enrages sooner and for longer, and is bigger,
 * and its hide has a faint purple pulse. The
 * quest it's in pays out more, and the reward screen marks its draws with a
 * purple gem (reward-colors.c).
 *
 * Health, attack, the pauses and the recoveries go through the shared
 * monster boosts (monsters.h), so
 * they compose with other features'. The rest is run-time state the game
 * keeps per monster and per quest, written from the same booster, which
 * monsters.c asks once a frame for every active large monster.
 * src/patches/elite.ts finds the addresses below on each disc and says what
 * each field does.
 */
#include "monsters.h"
#include "rf-util.h"

/* Found per disc (src/patches/elite.ts). */
/* game_task's per-species table: word-aligned, so its pointers are read with plain loads. */
extern const u8 rf_em_chunks[] __attribute__((aligned(4)));
extern u8 *const rf_quest[];       /* the global holding the quest state */
extern u8 *const rf_rng[];         /* the global holding the game's random number object */
extern const u8 rf_rng_streams[];  /* a constant: where its streams' u16 states are in it */
extern const u8 rf_apply_size[];   /* game_task: scale = base scale × size% / 100 (m) */
extern u8 *const rf_elite_renderer[]; /* the renderer, whose subject is the hunter */
extern u8 *const rf_elite_stage_manager[]; /* the global holding the stage manager */
/* game_sub's stage-list table, at the map's pointer: {count, u16 *stages} per map. */
extern const u8 rf_elite_stage_lists[];
/* A constant: 2 where the renderer and stage lists were found and elites follow the hunter, else 1. */
extern const u8 rf_elite_chase[];
extern const u8 rf_elite_chance[]; /* a constant: an elite's chance, in percent */
/*
 * A constant: 1 + the most frames (30 a second) an elite stands in its idle
 * between moves, or 1 to leave its idle alone (an extern's address is never 0).
 */
extern const u8 rf_elite_idle[];
/* game_task: spawn_record(quest state, monster), the quest file's record it came from. */
extern const u8 rf_spawn_record[];
/*
 * Each quest that can have elites, as u16s: its ID, its rank << 8 | stars,
 * how many of its large monster spawn records can roll, and each record's
 * offset in the quest file; an ID of 0 ends it (src/patches/elite.ts).
 */
extern const u8 rf_elite_quests[];
/* The quest counter's card (key-quests.ts): the shown quest's board record, as the card reads it. */
extern const u8 rf_card_record[];
extern u8 *const rf_card_hud[]; /* the global holding the town's HUD, which the card draws with */
extern const u8 rf_fill[];      /* fill(hud, x, y, w, h, r, g, b, alpha) */
/* Constants: the band behind the card's quest name, and 2 where the card was found, else 1. */
extern const u8 rf_elite_band_x[];
extern const u8 rf_elite_band_y[];
extern const u8 rf_elite_band_w[];
extern const u8 rf_elite_card[];

/* Frames (30 a second) an elite stays engaged with a hunter it can't get to, per change of area. */
#define CHASE_FRAMES 1800
/*
 * Frames (30 a second) an elite waits in an area on its way before leaving
 * for the hunter's: long enough for a hunter walking in as it arrives to
 * keep it there.
 */
#define CHASE_LINGER 60
/*
 * The same when it was the elite that walked off, leaving the hunter where
 * they fought: they're likely on their way after it, so it waits longer
 * before going back for them (2 s and they crossed on the way, over and over).
 */
#define CHASE_WAIT 300
/*
 * Frames (30 a second) its area time is held at, at least, while it fights
 * the hunter in its area, so it never runs out.
 */
#define FIGHT_HOLD 90

/* A monster. */
#define BASE_SCALE 0x270  /* f32: model base scale (rf_apply_size multiplies by SIZE/100) */
#define CHASE_SPEED 60    /* percent added to its animation speed while it follows */
#define MODE_STEP 2
#define MODE_AREA 3
/* Its model's materials, its own copy: 16 bytes each from MATERIALS up to MATERIALS_END. */
#define MATERIALS 0x58
#define MATERIALS_END 0x5c
#define MATERIAL_BYTES 16
#define MAX_MATERIALS 16
#define ENTITY_BYTES 0x53b0
/* A material's colours: diffuse RGB at +0 (then alpha), ambient RGB at +4. */
static const u8 COLOURS[6] = {0, 1, 2, 4, 5, 6};

/* The quest state: time left, the quest file in memory and its reward tables. */
/* The quest file's header. */
#define FILE_POINTS 0x3c
/* The arena sets (the School's own gear): nonzero where the roll draws a fixed number, whatever the byte says. */
#define RANK_HIGH 2
#define RANK_G 5
/* The board record's copy of the quest file's ID (file 0x64, from 0x4c). */
#define RECORD_QUEST_ID 0x18
/* The band: the reward screen's purple, faint, over the card's title row. */
#define BAND_H 20
#define BAND_ALPHA 0x28
static const u8 BAND[3] = {0xb8, 0x38, 0xd8};
/* Village quests' IDs (Low and High Rank alike): 10000 up to 11999. */
#define VILLAGE_FIRST 10000
#define VILLAGE_END 12000
/*
 * Low Rank's chance, in tenths of a percent, never above elites.chance: from
 * the Village's 2★ and the Gathering Hall's 1★ (and every other Low Rank
 * quest); the Village's 1★ has none.
 */
#define LOW_RANK_PERMILLE 10
#define VILLAGE_LEAST_STARS 2
/* The reward tables' end: a kind. */
#define TABLE_END 0xffff
/* An item: u16 chance, u16 item, u16 amount; a chance of 0xFFFF ends the list. */
#define ITEM_BYTES 6
#define MAX_ITEMS 24
/* The main reward roll fills a 10-slot list: its draws, then chances of more. */
#define MAX_DRAWS 9

/* How much stronger an elite is ("moderate"). Health and attack are percent added. */
#define HP_BOOST 50
#define ATTACK_BOOST 30
#define SPEED_PERCENT 10
/* Percent faster past a move's last hit, and through a turn (monsters.h). */
#define TAIL_SPEED 50
#define RAGE_NEEDED_PERCENT 60
#define RAGE_LONGER_PERCENT 150
#define SIZE_PERCENT 115
#define SIZE_CAP 250
/*
 * The tint: each colour channel times (256 + TINT[c] × pulse / 256) / 256,
 * pulse rising and falling between PULSE_LOW and 256 every PULSE_FRAMES:
 * purple, more red and blue and darker in green.
 */
static const s16 TINT[3] = {30, -60, 40};
#define PULSE_LOW 128
#define PULSE_FRAMES 150
/* What an elite adds to its quest: draws, zenny and points per elite, and rarer items' odds once. */
#define EXTRA_DRAWS 1
#define ZENNY_PERCENT 50
#define POINTS_PERCENT 50
#define RARE_PERCENT 150

/* Per manager slot: whether its monster is an elite, and what was last written to it. */
static struct slot {
  u8 elite;
  u8 enraged;
  /* The area it was last in with the hunter, 0xFFFF none. */
  u16 met;
  /* The model's base scale (+0x270) as the game set it, and as scaled for the elite. */
  u32 base_scale;
  u32 written_scale;
  /* The chase: the areas (monster's, hunter's) it started for, and frames since. */
  u32 chase_key;
  u32 chase_frames;
  /*
   * A cut still to make while they're apart: set at each change of area and
   * each time they're together, made once its area time is above CHASE_LINGER
   * (the game may set it a frame or more after it arrives).
   */
  u8 cut_owed;
  /* It was called back from its way out of the area since they met there. */
  u8 recalled;
  u8 pad2[2];
  /* Each material's colours as the game set them, and as the tint left them. */
  u8 base[MAX_MATERIALS][6];
  u8 tinted[MAX_MATERIALS][6];
} slots[MANAGER_SLOTS] __attribute__((aligned(4)));

/* This quest's elites and its rewards as the quest file had them, to add to. */
static struct {
  u8 *file;
  u8 *main;
  u32 zenny, points;
  u32 wrote_zenny, wrote_points;
  u32 items_offset;
  u16 id;
  u16 chances[MAX_ITEMS];
  u8 draws, wrote_draws;
  u8 items;
  u8 elites;
  u16 elite_draws; /* bit k: the main table's kth draw is one an elite added */
} quest;

static s32 time_left;
static u8 quest_over;
static u8 in_quest; /* game_task was loaded at the last pad read */
static u32 frames, checked = ~0u;
static u32 seed = 0x2545f491;

static u32 percent(u32 value, u32 pct, u32 cap) {
  u32 out = value * pct / 100;
  return out > cap ? cap : out;
}

/*
 * A roll: xorshift, stirred with the game's own generator (which every
 * attack, carve and reward roll moves on), the frame and the monster.
 */
static u32 random(u8 *m) {
  u8 *rng = *rf_rng;
  if (rng) {
    /* Two u16 reads: the pair needn't be word-aligned. */
    const volatile u16 *streams = (const volatile u16 *)(rng + (u32)rf_rng_streams);
    seed ^= streams[0] | (u32)streams[1] << 16;
  }
  seed ^= (u32)m ^ frames * 0x9e3779b9u;
  for (u32 k = 0; k < 3; k++) {
    seed ^= seed << 13;
    seed ^= seed >> 17;
    seed ^= seed << 5;
  }
  if (!seed) seed = 1;
  return seed;
}

/* A quest's chance of an elite, in tenths of a percent: Low Rank's is far lower. */
static u32 chance_permille(u32 rank, u32 id, u32 stars) {
  const u32 full = (u32)rf_elite_chance * 10;
  if (rank == RANK_HIGH || rank == RANK_G) return full;
  if (id >= VILLAGE_FIRST && id < VILLAGE_END && stars < VILLAGE_LEAST_STARS) return 0;
  return full < LOW_RANK_PERMILLE ? full : LOW_RANK_PERMILLE;
}

/* The round the rolls are made in: the save's, or this blob's own without one. */
static struct rf_save_data *data;
static u32 own_round = 1;
static u32 current_round(void) { return data ? data->elite_round : own_round; }

/* The next round: a quest ended or the hunter slept. */
static void next_round(void) {
  if (data) data->elite_round = data->elite_round + 1 ? data->elite_round + 1 : 1;
  else own_round++;
}

void rf_elite_rested(void) { next_round(); }

static u32 mix(u32 h) {
  h ^= h >> 16;
  h *= 0x85ebca6bu;
  h ^= h >> 13;
  h *= 0xc2b2ae35u;
  h ^= h >> 16;
  return h;
}

/* Whether quest `id`'s spawn record at `offset` is an elite this round, at `permille`. */
static int rolls_elite(u32 id, u32 offset, u32 permille) {
  if (!permille) return 0;
  return mix(id * 0x9e3779b1u ^ mix(offset ^ current_round() * 0x27d4eb2fu)) % 1000 < permille;
}

/* Quest `id`'s entry in rf_elite_quests, or 0 where it can't have elites. */
static const u16 *quest_entry(u32 id) {
  const u16 *e = (const u16 *)rf_elite_quests;
  for (; e[0]; e += 3 + e[2]) {
    if (e[0] == id) return e;
  }
  return 0;
}

/* Whether quest `id` has an elite this round, as its card shows. */
static int quest_has_elite(u32 id) {
  const u16 *e = quest_entry(id);
  if (!e) return 0;
  const u32 permille = chance_permille(e[1] >> 8, id, e[1] & 0xff);
  for (u32 k = 0; k < e[2]; k++) {
    if (rolls_elite(id, e[3 + k], permille)) return 1;
  }
  return 0;
}

/* Whether monster `m` of the quest being played is an elite: its record's roll, as its card's. */
static int spawn_is_elite(u8 *m) {
  u8 *file = quest.file;
  u8 *qs = *rf_quest;
  if (!file || !qs) return 0;
  u8 *record = ((u8 * (*)(u8 *, u8 *)) rf_spawn_record)(qs, m);
  const u32 offset = (u32)(record - file);
  if (!record || record < file || offset > 0xffff) return 0;
  const u32 id = *(u16 *)(file + QFILE_ID);
  const u16 *e = quest_entry(id);
  if (!e) return 0;
  for (u32 k = 0; k < e[2]; k++) {
    if (e[3 + k] != offset) continue;
    return rolls_elite(id, offset, chance_permille(file[QFILE_RANK], id, file[QFILE_STARS]));
  }
  return 0;
}

/* The card's band, behind the quest's name, when the quest it shows has an elite. */
static void card(u8 *counter) {
  (void)counter;
  u8 *hud = *rf_card_hud;
  if (!hud || !quest_has_elite(*(const u16 *)(rf_card_record + RECORD_QUEST_ID))) return;
  rf_call9(rf_fill, (u32)hud, (u32)rf_elite_band_x, (u32)rf_elite_band_y, (u32)rf_elite_band_w,
           BAND_H, BAND[0], BAND[1], BAND[2], BAND_ALPHA);
}

static u16 *item_chance(u32 k) {
  return (u16 *)(quest.file + *(u32 *)(quest.main + REWARDS_ITEMS) + k * ITEM_BYTES);
}

static u32 percent_up(u32 value, u32 pct, u32 cap) {
  u32 out = (value * pct + 50) / 100;
  return out > cap ? cap : out;
}

static u8 *find_main_table(u8 *qs) {
  u8 *table = *(u8 **)(qs + QUEST_REWARDS);
  for (; table && *(u16 *)table != TABLE_END; table += REWARDS_BYTES) {
    if (*(u16 *)table == REWARDS_MAIN) return table;
  }
  return 0;
}

/* A new quest: note its rewards before any elite adds to them. */
static void new_quest(u8 *qs) {
  u8 *file = *(u8 **)(qs + QUEST_FILE);
  u8 *main_now = file ? find_main_table(qs) : 0;
  /*
   * The same quest, still in the buffer as this left it (not reloaded from
   * disc): put it back first. Checking quest ID, points, draws and the live
   * main table pointer avoids colliding with another quest whose vanilla
   * zenny happens to equal our boosted zenny.
   */
  if (file && file == quest.file && quest.elites &&
      *(u16 *)(file + QFILE_ID) == quest.id &&
      *(u32 *)(file + QFILE_REWARD) == quest.wrote_zenny &&
      *(u32 *)(file + FILE_POINTS) == quest.wrote_points &&
      (!quest.main || (main_now == quest.main &&
                       *(u32 *)(main_now + REWARDS_ITEMS) == quest.items_offset &&
                       main_now[REWARDS_DRAWS] == quest.wrote_draws))) {
    *(u32 *)(file + QFILE_REWARD) = quest.zenny;
    *(u32 *)(file + FILE_POINTS) = quest.points;
    if (quest.main) {
      quest.main[REWARDS_DRAWS] = quest.draws;
      for (u32 k = 0; k < quest.items; k++) *item_chance(k) = quest.chances[k];
    }
  }
  quest.file = file;
  quest.elites = 0;
  quest.elite_draws = 0;
  if (rf_reward_elite_draws) rf_reward_elite_draws(0);
  quest.main = 0;
  quest.items = 0;
  quest.items_offset = 0;
  if (!file) return;
  quest.id = *(u16 *)(file + QFILE_ID);
  quest.zenny = *(u32 *)(file + QFILE_REWARD);
  quest.points = *(u32 *)(file + FILE_POINTS);
  quest.main = main_now;
  if (!quest.main) return;
  quest.draws = quest.main[REWARDS_DRAWS];
  quest.items_offset = *(u32 *)(quest.main + REWARDS_ITEMS);
  while (quest.items < MAX_ITEMS && *item_chance(quest.items) != 0xffff) {
    quest.chances[quest.items] = *item_chance(quest.items);
    quest.items++;
  }
}

/* Each elite: another draw, more zenny and points; the first also makes rarer items likelier. */
static void reward(void) {
  u8 *file = quest.file;
  if (!file) return;
  u32 n = quest.elites;
  /*
   * Each elite adds its share of the quest's own zenny and points to what's
   * there, so others' bonuses (the Hunter's Pact's) stay.
   */
  quest.wrote_zenny = *(u32 *)(file + QFILE_REWARD) + quest.zenny * ZENNY_PERCENT / 100;
  *(u32 *)(file + QFILE_REWARD) = quest.wrote_zenny;
  quest.wrote_points = *(u32 *)(file + FILE_POINTS) + quest.points * POINTS_PERCENT / 100;
  *(u32 *)(file + FILE_POINTS) = quest.wrote_points;
  if (!quest.main) return;
  /* Another draw on what's there, so others' draws (the Hunter's Pact's) stay. */
  const u32 before = quest.main[REWARDS_DRAWS];
  u32 draws = before + EXTRA_DRAWS;
  quest.wrote_draws = (u8)(draws > MAX_DRAWS ? MAX_DRAWS : draws);
  quest.main[REWARDS_DRAWS] = quest.wrote_draws;
  /*
   * The draws it added are the table's next, whatever others (the Hunter's
   * Pact) add after; an arena quest's roll doesn't read the byte, so none.
   */
  if (!*(u32 *)(file + QFILE_ARENA)) {
    for (u32 k = before; k < quest.wrote_draws; k++) quest.elite_draws |= (u16)(1u << k);
  }
  if (rf_reward_elite_draws) rf_reward_elite_draws(quest.elite_draws);
  if (n != 1 || !quest.items) return;
  u32 total = 0;
  for (u32 k = 0; k < quest.items; k++) total += quest.chances[k];
  for (u32 k = 0; k < quest.items; k++) {
    u32 c = quest.chances[k];
    if (c * quest.items < total) *item_chance(k) = (u16)percent_up(c, RARE_PERCENT, 0xfffe);
  }
}

/*
 * Once a frame, before any roll: a new quest when the village replaced
 * game_task since the last quest frame, or the clock went up.
 */
static void check_quest(void) {
  u8 *qs = *rf_quest;
  if (!qs) return;
  s32 left = *(s32 *)(qs + QUEST_TIME);
  if (quest_over || left > time_left) new_quest(qs);
  quest_over = 0;
  time_left = left;
}

/* How strong the tint is this frame, out of 256. */
static u32 pulse(void) {
  u32 t = frames % PULSE_FRAMES;
  u32 half = PULSE_FRAMES / 2;
  u32 ramp = t < half ? t : PULSE_FRAMES - t; /* 0 → half → 0 */
  return PULSE_LOW + (256 - PULSE_LOW) * ramp / half;
}

/*
 * Tints the monster's own materials (its model's are left alone, so another
 * of its species isn't). A colour the game changed since is taken as the new
 * base, so its own colour changes still show under the tint.
 */
static void tint(u8 *m, struct slot *s) {
  u8 *mats = *(u8 **)(m + MATERIALS);
  u8 *end = *(u8 **)(m + MATERIALS_END);
  if (mats < m || end <= mats || end > m + ENTITY_BYTES) return;
  u32 count = (u32)(end - mats) / MATERIAL_BYTES;
  if (count > MAX_MATERIALS) count = MAX_MATERIALS;
  u32 p = pulse();
  for (u32 k = 0; k < count; k++) {
    u8 *mat = mats + k * MATERIAL_BYTES;
    for (u32 c = 0; c < 6; c++) {
      u8 now = mat[COLOURS[c]];
      if (now != s->tinted[k][c]) s->base[k][c] = now;
      s32 scale = 256 + TINT[c % 3] * (s32)p / 256;
      u32 out = (u32)s->base[k][c] * (u32)scale / 256;
      s->tinted[k][c] = (u8)(out > 255 ? 255 : out);
      mat[COLOURS[c]] = s->tinted[k][c];
    }
  }
}

/* What the game rewrites, written again: speed, rage, size and colour. */
static void boost(u8 *m, struct slot *s) {
  if (m[MONSTER_SPEED_BONUS] == 0) m[MONSTER_SPEED_BONUS] = SPEED_PERCENT;

  const u8 *rage = *(const u8 *const *)(rf_em_chunks + m[UNIT_TYPE] * EM_CHUNK_BYTES + EM_CHUNK_RAGE);
  if (rage) {
    s16 needed = *(const s16 *)rage;
    if (needed > 0 && *(s16 *)(m + MONSTER_RAGE_NEEDED) == needed) {
      *(s16 *)(m + MONSTER_RAGE_NEEDED) = (s16)(needed * RAGE_NEEDED_PERCENT / 100);
    }
    u8 enraged = (*(u32 *)(m + MONSTER_FLAGS) & MONSTER_ENRAGED) != 0;
    if (enraged && !s->enraged) {
      s32 left = *(s16 *)(m + MONSTER_RAGE_LEFT);
      if (left > 0) *(s16 *)(m + MONSTER_RAGE_LEFT) = (s16)percent((u32)left, RAGE_LONGER_PERCENT, 0x7fff);
    }
    s->enraged = enraged;
  }

  /*
   * Scale the model's base scale (+0x270) rather than SIZE (+0x274), because
   * kill/capture record +0x274 directly into Guild Card crowns and monster-hp
   * reads +0x274 for its crown icon. Cap the boost so effective size stays <= SIZE_CAP.
   */
  u32 now_scale = *(u32 *)(m + BASE_SCALE);
  u32 size = *(u16 *)(m + MONSTER_SIZE);
  if (now_scale && size && now_scale != s->written_scale) {
    s->base_scale = now_scale;
    u32 boost_pct = SIZE_PERCENT - 100;
    if (size >= SIZE_CAP) {
      boost_pct = 0;
    } else if (size * SIZE_PERCENT > SIZE_CAP * 100) {
      boost_pct = SIZE_CAP * 100 / size - 100;
    }
    s->written_scale = rf_scale_float(s->base_scale, boost_pct);
    *(u32 *)(m + BASE_SCALE) = s->written_scale;
    ((void (*)(u8 *))rf_apply_size)(m);
  }

  tint(m, s);
}

/*
 * An elite engaged with the hunter follows them into another area. The game
 * has its monsters walk off to an area it names (route op mode 3: the area in
 * +0x504 and +0x508, the walk's destination in +0x2E0, the remembered goal
 * +0x540 cleared) and steps there through the neighbours. When it names one,
 * the hunter's area is named instead, and its engagement doesn't run out
 * while they're apart. It also leaves soon after the hunter does (its area
 * time, which makes it leave at 0, is cut to CHASE_LINGER) and moves quicker
 * on the way. It never walks out of a fight: while the hunter is in its area
 * its area time is held above 0, so a hunter who walks in while it waits
 * there keeps it (otherwise it walks off in front of them, and the game's
 * step between areas, which won't go back the way it came unless the goal
 * is next door, can take it right round the map to them). One already on
 * its way out when they meet (sent back for them a moment before they came,
 * or off of its own accord) is called back to fight, once a meeting: hits
 * don't stop a monster walking to another area, so it went on to the area
 * the hunter had just left, the hunter followed, and round it went.
 * A limping elite is left to the game: it limps off to rest and isn't
 * followed or held. Otherwise each area it limps through names the next on
 * its way, the chase sends it back to the hunter, it limps off again, and
 * it circles the map.
 * Base Camp is safe: it isn't followed there (nor anywhere while the camp
 * can't be told), but it stays engaged, so it follows once they come out.
 */
static void chase(u8 *m, struct slot *s) {
  if ((u32)rf_elite_chase < 2) return;
  u8 *r = *rf_elite_renderer;
  if (!rf_in_ram(r)) return;
  u8 *h = *(u8 **)(r + CAMERA_SUBJECT);
  if (!rf_in_ram(h)) return;
  u32 hi = *(u16 *)(h + HUNTER_INDEX) & (MAX_HUNTERS - 1);
  const u16 area = *(u16 *)(m + UNIT_AREA);
  if (!(m[MONSTER_ENGAGED] & (1u << hi))) return;
  u16 goal = *(u16 *)(h + UNIT_AREA);
  if (goal >= MAX_AREA) return;
  s16 *stay = (s16 *)(m + MONSTER_AREA_TIMER);
  const u8 limping = m[MONSTER_LIMP];
  if (area == goal) {
    s->met = area;
    /*
     * On its way out (walking to another area, +0x2E0): its AI is sent back
     * to decide, which, engaged and with time left, is to fight. Its
     * destination is put back so nothing takes it for one still leaving.
     */
    u16 *dest = (u16 *)(m + MONSTER_DEST_AREA);
    if (!limping && !s->recalled && *dest != area && rf_monster_decide(m)) {
      s->recalled = 1;
      *dest = area;
      *(u16 *)(m + MONSTER_ROUTE_GOAL) = 0xffff;
      if (*stay < FIGHT_HOLD) *stay = FIGHT_HOLD;
    }
    /* In a fight it doesn't run out; at 0 the game already has it leaving. */
    if (!limping && *stay > 0 && *stay < FIGHT_HOLD) *stay = FIGHT_HOLD;
    /* The hunter leaving again, even back the way they came, is cut for. */
    s->cut_owed = 1;
    rf_monster_to_floor(m, h);
    return;
  }
  s->recalled = 0;
  if (limping) return;
  u16 camp;
  if (!rf_map_stages(rf_quest_map(rf_elite_stage_manager), rf_elite_stage_lists, &camp)) return;
  const int in_camp = goal == camp;
  /*
   * Once per change of area (going into camp and out again is two): its area
   * time is cut short, and the game's own sets it again in the next. While the
   * hunter is in camp its own wandering is no change, so its engagement is
   * held for one CHASE_FRAMES however often it moves.
   */
  u32 key = (in_camp ? 0xffffu : area) << 16 | goal;
  if (key != s->chase_key) {
    s->chase_key = key;
    s->chase_frames = 0;
    s->cut_owed = 1;
  }
  /* It walked off from where they fought, and the hunter is still there. */
  const s16 linger = area != s->met && goal == s->met ? CHASE_WAIT : CHASE_LINGER;
  if (!in_camp && s->cut_owed && *stay > linger) {
    s->cut_owed = 0;
    *stay = linger;
  }
  /*
   * Engaged only for so long, so a hunter it can't get to (or who stays in
   * camp) isn't chased for the rest of the quest.
   */
  if (s->chase_frames++ < CHASE_FRAMES) {
    const u8 *chunk = rf_em_chunks + m[UNIT_TYPE] * EM_CHUNK_BYTES;
    *(s16 *)(m + MONSTER_ENGAGE_TIMER + hi * 2) = *(const s16 *)(chunk + EM_CHUNK_ENGAGE);
  }
  if (in_camp) return;
  u16 mode = *(u16 *)(m + MONSTER_ROUTE_MODE);
  /* Only on the way: moves with a speed of their own (attacks, flinches) keep it. */
  u8 group = m[UNIT_ACTION_GROUP];
  if ((mode == MODE_STEP || mode == MODE_AREA) && (group == 1 || group == 2) &&
      m[MONSTER_SPEED_BONUS] < CHASE_SPEED) {
    m[MONSTER_SPEED_BONUS] = CHASE_SPEED;
  }
  if (mode == MODE_AREA && *(u16 *)(m + MONSTER_ROUTE_AREA) != goal) {
    *(u16 *)(m + MONSTER_ROUTE_AREA) = goal;
    *(u16 *)(m + MONSTER_ROUTE_AREA2) = goal;
    *(u16 *)(m + MONSTER_DEST_AREA) = goal;
    *(u16 *)(m + MONSTER_ROUTE_GOAL) = 0xffff;
  }
}

static void booster(u8 *m, u32 slot, rf_boost *b) {
  if (slot >= MANAGER_SLOTS) return;
  if (checked != frames) {
    checked = frames;
    check_quest();
  }
  struct slot *s = &slots[slot];
  if (rf_monster_is_new(slot)) {
    s->elite = 0;
    s->enraged = 0;
    s->chase_key = ~0u;
    s->chase_frames = 0;
    s->cut_owed = 0;
    s->recalled = 0;
    s->met = 0xffff;
    s->base_scale = 0;
    s->written_scale = 0;
    /* Nothing written yet: whatever the materials hold is the base. */
    for (u32 k = 0; k < MAX_MATERIALS; k++) {
      for (u32 c = 0; c < 6; c++) s->tinted[k][c] = s->base[k][c] = 0;
    }
    /*
     * Rolled once it's set up and alive. Fortress siege monsters (Lao/Shen)
     * never roll elite, as the patch leaves them out of the quest table too.
     * One that starts hurt rolls as any other, so the card can tell.
     */
    s16 max_hp = *(s16 *)(m + UNIT_HP_MAX);
    s16 cur_hp = *(s16 *)(m + UNIT_HP);
    if (max_hp > 0 && cur_hp > 0 && !rf_monster_is_siege(m)) {
      s->elite = spawn_is_elite(m);
      if (s->elite) {
        quest.elites++;
        reward();
      }
    }
  }
  if (!s->elite) return;
  rf_boost_by(&b->hp, HP_BOOST);
  rf_boost_by(&b->attack, ATTACK_BOOST);
  rf_boost_idle(b, (u32)rf_elite_idle - 1u);
  rf_boost_speed(b, TAIL_SPEED);
  if (*(s16 *)(m + UNIT_HP) > 0) {
    boost(m, s);
    chase(m, s);
  }
}

/* Every frame, in every task: counts frames, and sees the village replace game_task. */
static void pad(u8 *p) {
  (void)p;
  frames++;
  const int loaded = rf_game_task_loaded();
  /* A quest ended (cleared, failed or abandoned): the next round. */
  if (in_quest && !loaded) next_round();
  in_quest = loaded;
  if (!loaded) quest_over = 1;
}

void rf_elite_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  time_left = 0;
  quest_over = 1;
  data = rf_save_data();
  in_quest = rf_game_task_loaded();
  /* A save's first round: its own, so two saves' boards differ. */
  if (data && !data->elite_round) data->elite_round = random((u8 *)data) | 1;
  if ((u32)rf_elite_card == 2) rf_on(RF_HOOK_QUEST_CARD, card);
  rf_add_booster(booster);
  rf_on(RF_HOOK_PAD, pad);
}
