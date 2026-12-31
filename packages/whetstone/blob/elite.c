/*
 * Elite monsters (elites.enabled): now and then a large monster in a quest
 * is an elite, a stronger version of itself, in the spirit of World's
 * Tempered and Sunbreak's Afflicted monsters. Each of a quest's large
 * monsters is one or isn't by a roll made from the quest, its spawn record's
 * place among them (not its offset, which isn't the same on every disc),
 * how many of that record are left (the next of several rolls anew) and the
 * round (rarely in Low Rank, never in the Village's 1★, nor in the
 * Training School's quests, which the patch leaves out of the table): the same
 * until the hunter sleeps or a quest ends (online, a party's quest rolls in
 * the round of whoever posted it: elite-share.c), so the quest counters' cards
 * show it beforehand, a faint purple band behind the quest's name, as does the
 * Quest Board's page of one another hunter posted. An elite
 * has more health, hits harder, moves faster, pauses less between moves,
 * recovers and turns faster, enrages sooner and for longer, and is bigger,
 * and its hide has a barely there purple sheen. The
 * quest pays out more for it, from the start if it's what the quest is for,
 * else once it's slain or captured, and the reward screen marks its draws with
 * a purple gem (reward-colors.c).
 *
 * Health, attack, the pauses and the recoveries go through the shared
 * monster boosts (monsters.h), so
 * they compose with other features'. The rest is run-time state the game
 * keeps per monster and per quest, written from the same booster, which
 * monsters.c asks once a frame for every active large monster.
 * src/patches/elite.ts finds the addresses below on each disc and says what
 * each field does.
 */
#include "captured.h"
#include "chase.h"
#include "elite-share.h"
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
/* A constant: 2 where the renderer was found, else 1: following also needs chase.c's part. */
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
 * offset in the quest file and how many of it come, one after another; an ID
 * of 0 ends it (src/patches/elite.ts).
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
/* A called elite's priority: the game makes no call of its own at 0x80 or more, and none is over 0x90. */
#define CHASE_CALL 0xfd
#define ARRIVE_FRAMES 60 /* a called elite is watched for so long once it's in the next area */
#define CHASE_SPEED 60    /* percent added to its animation speed while it follows */
#define EM_CHUNK_LIMP_AREAS 0x1a8 /* s16 * of nest areas (-1 ends), or 0 */
/* Its model's materials, its own copy: 16 bytes each from MATERIALS up to MATERIALS_END. */
#define MATERIALS 0x58
#define MATERIALS_END 0x5c
#define MATERIAL_BYTES 16
#define MAX_MATERIALS 16
#define ENTITY_BYTES 0x53b0
/* A material's colours: diffuse RGB at +0 (then alpha), ambient RGB at +4. */
static const u8 COLOURS[6] = {0, 1, 2, 4, 5, 6};

/* The quest state: time left, the quest file in memory and its reward tables. */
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
 * quest in rf_elite_quests, which leaves out the Training School's); the
 * Village's 1★ has none.
 */
#define LOW_RANK_PERMILLE 10
#define VILLAGE_LEAST_STARS 2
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
 * a hint of purple, a few percent at most, that leaves the hide its own colour.
 */
static const s16 TINT[3] = {5, -10, 7};
#define PULSE_LOW 128
#define PULSE_FRAMES 150
/* What an elite adds to its quest: draws, zenny and points per elite, and rarer items' odds once. */
#define EXTRA_DRAWS 1
#define ZENNY_PERCENT 50
#define POINTS_PERCENT 50
#define RARE_PERCENT 150

/* Per manager slot: whether its monster is an elite, and what was last written to it. */
static struct slot {
  u8 *who; /* this slot's living elite, for the AI op hook */
  u8 elite;
  u8 enraged;
  u8 downed; /* this elite is slain or captured */
  u8 owed;   /* its reward is still to be added: once it's downed */
  /* The area it was last in with the hunter, 0xFFFF none. */
  u16 met;
  /* Highest HP seen while limping (0 none): keeps nest-limpers in their nest while wounded. */
  s16 limp_hp;
  /*
   * A cut still to make while they're apart: set at each change of area and
   * each time they're together, made once its area time is above the linger
   * (the game may set it a frame or more after it arrives).
   */
  u8 cut_owed;
  /* It was called back from its way out of the area since they met there. */
  u8 recalled;
  /*
   * That flight isn't over. Online, a console that doesn't run it is told of
   * its old route again until then, and one it's handed to goes on with it. A
   * flight the running console lets go as another's hunter walks in is still
   * taken there for one it calls back, until it's in its next area.
   */
  u8 turning;
  /* Its AI has decided afresh, called, since the chase last changed areas. */
  u8 sent;
  /* Frames apart, since they were last together or either changed areas. */
  u16 apart;
  /* Called: 1 and the hunter it's after (0 none), the area it was called in, and frames left to watch it arrive. */
  u8 called;
  u8 arriving;
  u16 called_in;
  /* It's still to decide afresh where it arrived. */
  u8 undecided;
  /* The model's base scale (+0x270) as the game set it, and as scaled for the elite. */
  u32 base_scale;
  u32 written_scale;
  /* The chase: the areas (monster's, hunter's) it started for, and frames since. */
  u32 chase_key;
  u32 chase_frames;
  /* The body the last elite was boosted in, and its species. */
  u8 *body;
  u8 body_em;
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
  /* What the elites have in the quest object's reward now (a faint takes its share), and that reward as last seen. */
  s32 paid, seen;
  u32 own; /* the quest's own zenny as it's paid: Connections' tenth with it */
  u32 items_offset;
  u16 id;
  u16 chances[MAX_ITEMS];
  u8 draws, wrote_draws;
  u8 items;
  u8 elites;
  u8 no_room;      /* draws the table had no room for */
  u16 elite_draws; /* bit k: the main table's kth draw is one an elite added */
} quest;

static s32 time_left;
static u8 quest_over;
static u8 second; /* an emergency's second hunt is under way */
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
u32 rf_elite_round(void) { return data ? data->elite_round : own_round; }

/*
 * The round the quest being played rolls in, taken as game_task loads and kept
 * until it's gone: online, whoever posted it may be back in the hall and in
 * their next round before the last of its monsters comes. 0 until it's known:
 * another's is waited for until the first monster rolls, and is this hunter's
 * own then.
 */
static u32 quest_round;
static u8 round_heard; /* it's its poster's, theirs or this hunter's own, so up-to-date discs roll alike */
static void take_round(void) {
  if (quest_round || !rf_elite_party_round) return;
  quest_round = rf_elite_party_round();
  round_heard = quest_round != 0;
}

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

/* Whether the monster out with `left` of quest `id`'s `k`th record to come is an elite in `round`. */
static int rolls_elite(u32 id, u32 k, s32 left, u32 permille, u32 round) {
  if (!permille) return 0;
  const u32 which = k | (u32)left << 16;
  return mix(id * 0x9e3779b1u ^ mix(which ^ round * 0x27d4eb2fu)) % 1000 < permille;
}

/* Quest `id`'s entry in rf_elite_quests, or 0 where it can't have elites. */
static const u16 *quest_entry(u32 id) {
  const u16 *e = (const u16 *)rf_elite_quests;
  for (; e[0]; e += 3 + 2 * e[2]) {
    if (e[0] == id) return e;
  }
  return 0;
}

/*
 * Whether quest `id`'s card says it has an elite in `round`: one that's there
 * from the start. Those that come back on a record later aren't told of, as
 * the quest may well end before them.
 */
static int quest_has_elite(u32 id, u32 round) {
  const u16 *e = quest_entry(id);
  if (!e) return 0;
  const u32 permille = chance_permille(e[1] >> 8, id, e[1] & 0xff);
  for (u32 k = 0; k < e[2]; k++) {
    if (rolls_elite(id, k, e[4 + 2 * k], permille, round)) return 1;
  }
  return 0;
}

/*
 * Whether monster `m` of the quest being played is an elite: its roll, as its card's, in `round`.
 * 0 for the quest's own, which the first that rolls settles.
 */
static int spawn_is_elite(u8 *m, u32 round) {
  if (rf_emergency_elite && rf_emergency_elite(m)) return 1;
  u8 *qs = *rf_quest;
  u8 *file = qs ? *(u8 **)(qs + QUEST_FILE) : 0;
  if (!file) return 0;
  u8 *record = ((u8 * (*)(u8 *, u8 *)) rf_spawn_record)(qs, m);
  const u32 offset = (u32)(record - file);
  if (!record || record < file || offset > 0xffff) return 0;
  const u32 id = *(u16 *)(file + QFILE_ID);
  const u16 *e = quest_entry(id);
  if (!e) return 0;
  for (u32 k = 0; k < e[2]; k++) {
    if (e[3 + 2 * k] != offset) continue;
    if (!round) {
      take_round();
      if (!quest_round) quest_round = rf_elite_round();
      round = quest_round;
    }
    return rolls_elite(id, k, *(const s8 *)(record + SPAWN_LEFT),
                       chance_permille(file[QFILE_RANK], id, file[QFILE_STARS]), round);
  }
  return 0;
}

/* Whether a manager slot's monster is one, for its scars (dire.c): on its carcass too, which the hook's `who` leaves. */
int rf_elite_slot(u32 k);
int rf_elite_slot(u32 k) { return k < MANAGER_SLOTS && slots[k].elite; }

/* For Hunt Statistics: a monster the hunter hasn't met too, by the roll meeting it would make. */
u32 rf_elite_is(u8 *m, u32 roll) {
  if (rf_monster_is_siege(m)) return RF_ELITE_NO;
  /* The hunt is over, but an emergency's second may follow, which this one would be in. */
  if (*rf_quest && (*rf_quest)[QUEST_STATE]) return RF_ELITE_UNKNOWN;
  if (rf_emergency_elite && rf_emergency_elite(m)) return RF_ELITE_YES;
  if (!roll) return RF_ELITE_NO;
  u32 round = quest_round;
  /* Settled by no one, as another hunter's may still be heard. */
  if (!round && !(rf_elite_party && rf_elite_party())) round = rf_elite_round();
  if (!round) return RF_ELITE_UNKNOWN;
  return spawn_is_elite(m, round) ? RF_ELITE_YES : RF_ELITE_NO;
}

void rf_elite_band(u32 id, u32 round) {
  u8 *hud = *rf_card_hud;
  if (!hud || !quest_has_elite(id, round)) return;
  rf_call9(rf_fill, (u32)hud, (u32)rf_elite_band_x, (u32)rf_elite_band_y, (u32)rf_elite_band_w,
           BAND_H, BAND[0], BAND[1], BAND[2], BAND_ALPHA);
}

static void card(u8 *counter) {
  (void)counter;
  rf_elite_band(*(const u16 *)(rf_card_record + RECORD_QUEST_ID), rf_elite_round());
}

static u16 *item_chance(u32 k) {
  return (u16 *)(quest.file + *(u32 *)(quest.main + REWARDS_ITEMS) + k * ITEM_BYTES);
}

static u32 percent_up(u32 value, u32 pct, u32 cap) {
  u32 out = (value * pct + 50) / 100;
  return out > cap ? cap : out;
}

/* pact-keep.c's and perks-starter.c's: the reward moved, and the faint's penalty with it, which is no faint. */
__attribute__((weak)) void rf_pact_reward_moved(s32 was, s32 now);
__attribute__((weak)) void rf_perks_zenny_cut(s32 reward, s32 penalty);
__attribute__((weak)) void rf_rejoin_zenny_moved(s32 was); /* hunt-rejoin.c's */

/*
 * The quest object's reward, by `add`. The game copied the file's there as the
 * quest was set up, before any monster, and pays that. What a faint takes off it
 * moves by the same share, so there are as many faints left as before: the quest
 * fails on the one that leaves no reward.
 */
static void move_zenny(u8 *qs, s32 add) {
  s32 *reward = (s32 *)(qs + QUEST_REWARD), *penalty = (s32 *)(qs + QUEST_PENALTY);
  const s32 was = *reward, cut = *penalty;
  if (was <= 0) return;
  if (add > 0) {
    if (was >= ZENNY_MAX) return;
    if (add > ZENNY_MAX - was) add = ZENNY_MAX - was;
  }
  const s32 now = was + add;
  if (now <= 0) return;
  *reward = now;
  if (cut > 0) *penalty = cut >= was ? now : (s32)rf_scale_up((u32)cut, (u32)now, (u32)was);
  quest.paid += add;
  quest.seen = now;
  if (rf_pact_reward_moved) rf_pact_reward_moved(was, now);
  if (rf_perks_zenny_cut) rf_perks_zenny_cut(was - now, cut - *penalty);
  if (rf_rejoin_zenny_moved) rf_rejoin_zenny_moved(was);
}

/* The reward fell to `now` by faints alone: each took the elites' part of its penalty. */
static void faints_left(s32 now) {
  if (quest.paid > 0 && now > 0 && now < quest.seen) {
    quest.paid = (s32)rf_scale_up((u32)quest.paid, (u32)now, (u32)quest.seen);
  }
}

/*
 * Once a frame: what else takes from the reward says so (rf_elite_zenny_moved).
 * Not once the hunt is over: the bonuses that come then are off again if an
 * emergency's second hunt opens it.
 */
static void watch_faints(const u8 *qs) {
  if (qs[QUEST_STATE]) return;
  const s32 now = *(const s32 *)(qs + QUEST_REWARD);
  faints_left(now);
  quest.seen = now;
}

/* The pact took its own zenny off the reward, which was `was` (pact-keep.c): the elites' stays. */
void rf_elite_zenny_moved(s32 was);
void rf_elite_zenny_moved(s32 was) {
  const u8 *qs = *rf_quest;
  if (!qs || qs[QUEST_STATE]) return;
  faints_left(was);
  quest.seen = *(const s32 *)(qs + QUEST_REWARD);
}

/* A new quest: note its rewards before any elite adds to them. */
static void new_quest(u8 *qs) {
  /* Fortune's may be on the chances (an emergency's second hunt, a quest left and taken again): noted without. */
  if (rf_perks_fortune_again) rf_perks_fortune_again();
  u8 *file = *(u8 **)(qs + QUEST_FILE);
  u8 *main_now = file ? rf_main_rewards(qs) : 0;
  /*
   * The same quest, still in the buffer as this left it (not reloaded from
   * disc): put it back first. Checking quest ID, points, draws and the live
   * main table pointer avoids colliding with another quest whose vanilla
   * zenny happens to equal our boosted zenny.
   */
  if (file && file == quest.file && quest.elites &&
      *(u16 *)(file + QFILE_ID) == quest.id &&
      *(u32 *)(file + QFILE_REWARD) == quest.wrote_zenny &&
      *(u32 *)(file + QFILE_POINTS) == quest.wrote_points &&
      (!quest.main || (main_now == quest.main &&
                       *(u32 *)(main_now + REWARDS_ITEMS) == quest.items_offset &&
                       main_now[REWARDS_DRAWS] == quest.wrote_draws))) {
    *(u32 *)(file + QFILE_REWARD) = quest.zenny;
    *(u32 *)(file + QFILE_POINTS) = quest.points;
    if (quest.main) {
      quest.main[REWARDS_DRAWS] = quest.draws;
      for (u32 k = 0; k < quest.items; k++) *item_chance(k) = quest.chances[k];
    }
  }
  quest.file = file;
  quest.elites = quest.no_room = 0;
  quest.paid = 0;
  quest.elite_draws = 0;
  if (rf_reward_elite_draws) rf_reward_elite_draws(0);
  quest.main = 0;
  quest.items = 0;
  quest.items_offset = 0;
  if (!file) return;
  quest.id = *(u16 *)(file + QFILE_ID);
  quest.zenny = quest.own = *(u32 *)(file + QFILE_REWARD);
  quest.points = *(u32 *)(file + QFILE_POINTS);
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
  const u32 zenny = quest.zenny * ZENNY_PERCENT / 100;
  move_zenny(*rf_quest, (s32)(quest.own * ZENNY_PERCENT / 100));
  /* The file's too: a cleared quest pays the quest object's. */
  quest.wrote_zenny = *(u32 *)(file + QFILE_REWARD) + zenny;
  *(u32 *)(file + QFILE_REWARD) = quest.wrote_zenny;
  quest.wrote_points = *(u32 *)(file + QFILE_POINTS) + quest.points * POINTS_PERCENT / 100;
  *(u32 *)(file + QFILE_POINTS) = quest.wrote_points;
  /* The quest file changed: have the loader read it again next time. */
  *(u16 *)(*rf_quest + RF_QUEST_LOADED_FILE) = 0xffff;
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
    quest.no_room = (u8)(quest.no_room + draws - quest.wrote_draws);
  }
  if (rf_reward_elite_draws) rf_reward_elite_draws(quest.elite_draws);
  if (n != 1 || !quest.items) return;
  /* A monster hunted before this one may have Fortune's on them: off, and on again on what these come to. */
  if (rf_perks_fortune_again) rf_perks_fortune_again();
  u32 total = 0;
  for (u32 k = 0; k < quest.items; k++) total += quest.chances[k];
  for (u32 k = 0; k < quest.items; k++) {
    u32 c = quest.chances[k];
    if (c * quest.items < total) *item_chance(k) = (u16)percent_up(c, RARE_PERCENT, 0xfffe);
  }
}

/*
 * Whether elite `m` pays from the start: the quest's goals name it, to hunt or
 * to drive off (one that's driven off is never downed), or it's what an
 * emergency's second hunt is for. Another may never be met (the Slay
 * Hornetaurs quests' other monster), so it pays once it's downed; so do the
 * earlier ones of a "Hunt all" quest, whose goal names only the last.
 */
static int is_target(const u8 *m) {
  const u32 second = rf_emergency_second ? rf_emergency_second() : 0;
  if (second) return m[UNIT_TYPE] == second;
  for (u32 k = 0; k < GOALS; k++) {
    if (rf_needed_monster(quest.file, k) == m[UNIT_TYPE]) return 1;
  }
  return 0;
}

u32 rf_elite_unraised(const u16 *entry) {
  if (!quest.elites || !quest.main) return *entry;
  for (u32 k = 0; k < quest.items; k++) {
    if (item_chance(k) == entry) return quest.chances[k];
  }
  return *entry;
}

u32 rf_elite_owed(void) {
  u32 n = 0;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) n += slots[k].owed;
  return n;
}

static void pay_elite(void) {
  quest.elites++;
  reward();
}

/* The pact took back `n` of its draws, from the table's `at`th on (pact.c): the elites' after them move down, and those there was no room for go in. */
void rf_elite_undrawn(u32 at, u32 n) {
  if (!quest.main || !quest.elites) return;
  const u32 below = (1u << at) - 1;
  u32 bits = (quest.elite_draws & below) | ((u32)(quest.elite_draws >> n) & ~below);
  u32 draws = quest.main[REWARDS_DRAWS];
  for (; quest.no_room && draws < MAX_DRAWS; quest.no_room--) bits |= 1u << draws++;
  quest.main[REWARDS_DRAWS] = quest.wrote_draws = (u8)draws;
  quest.elite_draws = (u16)bits;
  if (rf_reward_elite_draws) rf_reward_elite_draws(bits);
}

/*
 * Once a frame, before any roll: a new quest when the village replaced
 * game_task since the last quest frame, or the clock went up.
 */
static void check_quest(void) {
  u8 *qs = *rf_quest;
  if (!qs) return;
  s32 left = *(s32 *)(qs + QUEST_TIME);
  /* An emergency's second hunt pays for its own elites: emergency.c has put the file back. */
  const u8 again = rf_emergency_on && rf_emergency_on();
  watch_faints(qs);
  /* It starts from the zenny the first one's faints left, which has the first one's elites' in it: the stake pays those. */
  if (again && !second && quest.paid > 0) move_zenny(qs, -quest.paid);
  const u32 own = quest.own;
  if (quest_over || rf_clock_restarted(left, time_left) || (again && !second)) new_quest(qs);
  if (again && !second) quest.own = own; /* Connections' tenth holds for both hunts */
  second = again;
  quest_over = 0;
  time_left = left;
}

/* Connections raised the whole reward (perks-starter.c): the elites' part of it, and what each one after adds. */
void rf_elite_zenny_raised(s32 was, s32 now);
void rf_elite_zenny_raised(s32 was, s32 now) {
  check_quest(); /* no monster may have been out yet */
  if (was <= 0) return;
  quest.paid = (s32)rf_scale_up((u32)quest.paid, (u32)now, (u32)was);
  quest.own = rf_scale_up(quest.own, (u32)now, (u32)was);
  quest.seen = now;
}

/* How strong the tint is this frame, out of 256. */
static u32 pulse(void) {
  u32 t = frames % PULSE_FRAMES;
  u32 half = PULSE_FRAMES / 2;
  u32 ramp = t < half ? t : PULSE_FRAMES - t; /* 0 → half → 0 */
  return PULSE_LOW + (256 - PULSE_LOW) * ramp / half;
}

/* Monster `m`'s own materials, and how many (0 where they aren't in it). */
static u32 materials(u8 *m, u8 **mats) {
  u8 *end = *(u8 **)(m + MATERIALS_END);
  *mats = *(u8 **)(m + MATERIALS);
  if (*mats < m || end <= *mats || end > m + ENTITY_BYTES) return 0;
  u32 count = (u32)(end - *mats) / MATERIAL_BYTES;
  return count > MAX_MATERIALS ? MAX_MATERIALS : count;
}

/*
 * Tints the monster's own materials (its model's are left alone, so another
 * of its species isn't). A colour the game changed since is taken as the new
 * base, so its own colour changes still show under the tint.
 */
static void tint(u8 *m, struct slot *s) {
  u8 *mats;
  const u32 count = materials(m, &mats);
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

/* Its species' rage parameters, or 0 where it has none. */
static const u8 *rage_of(const u8 *m) {
  return *(const u8 *const *)(rf_em_chunks + m[UNIT_TYPE] * EM_CHUNK_BYTES + EM_CHUNK_RAGE);
}

static s16 sooner(s16 needed) { return (s16)(needed * RAGE_NEEDED_PERCENT / 100); }

/*
 * Takes what the last elite left off a new monster. The game sets the next of
 * a species up in the same body, but leaves its materials and the rage it
 * needs be: the next would be purple too and enrage as soon, and an elite's
 * tint would go on top of the last one's, deeper each time.
 */
static void clean(u8 *m, struct slot *s) {
  if (s->body == m && s->body_em == m[UNIT_TYPE]) {
    u8 *mats;
    const u32 count = materials(m, &mats);
    for (u32 k = 0; k < count; k++) {
      for (u32 c = 0; c < 6; c++) {
        u8 *now = mats + k * MATERIAL_BYTES + COLOURS[c];
        if (*now == s->tinted[k][c]) *now = s->base[k][c];
      }
    }
    const u8 *rage = rage_of(m);
    if (rage) {
      const s16 needed = *(const s16 *)rage;
      s16 *now = (s16 *)(m + MONSTER_RAGE_NEEDED);
      if (needed > 0 && *now == sooner(needed)) *now = needed;
    }
  }
  s->body = 0;
}

/* What the game rewrites, written again: speed, rage, size and colour. */
static void boost(u8 *m, struct slot *s) {
  s->body = m;
  s->body_em = m[UNIT_TYPE];
  if (m[MONSTER_SPEED_BONUS] == 0) m[MONSTER_SPEED_BONUS] = SPEED_PERCENT;

  const u8 *rage = rage_of(m);
  if (rage) {
    s16 needed = *(const s16 *)rage;
    if (needed > 0 && *(s16 *)(m + MONSTER_RAGE_NEEDED) == needed) {
      *(s16 *)(m + MONSTER_RAGE_NEEDED) = sooner(needed);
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
 * An elite engaged with the hunter follows them into another area.
 *
 * chase.c tells which areas its species can get to and, as its AI picks where
 * to go, sends it on the shortest way to the hunter's. An area it can't reach
 * (Base Camp, caves) is never chased into and never cuts the area timer: the
 * elite keeps its engagement for up to CHASE_FRAMES and follows once the
 * hunter steps back into a reachable one.
 *
 * While together in a fight, area time is held above 0. If the monster is
 * actively on its way out when they meet (an active op 3F path, or op 06
 * mode 3 with a valid different destination — never a stale 0xFFFF left by
 * `3F FF FF`), it's turned back (rf_chase_recall): in the air by its route,
 * else its AI is reset to state 0 (as the game's own 0x09AC8A78 does), which
 * is every species' root dispatcher and returns cleanly to combat without assuming state 2 is "decide" (on the dromes, state 2 is
 * unaware roaming).
 *
 * A limping elite is left to the game; a nest-limping species (`limp_areas`
 * non-null) that has limped into its nest stays there while still at or
 * below its limp HP, so it isn't lured out only to limp straight back.
 */
static int in_limp_area(const u8 *m, u16 area) {
  const s16 *areas =
      *(const s16 *const *)(rf_em_chunks + m[UNIT_TYPE] * EM_CHUNK_BYTES + EM_CHUNK_LIMP_AREAS);
  if (!rf_in_ram(areas) || ((u32)areas & 1)) return 0;
  for (u32 k = 0; k < 32; k++) {
    if (areas[k] < 0) return 0;
    if (rf_chase_same_stage((u16)areas[k], area)) return 1;
  }
  return 0;
}

/* The hunter `m` is engaged with, and both areas; 0 when chase isn't active. */
static int chase_hunter(const u8 *m, u16 *out_area, u16 *out_goal, u32 *out_hi, u8 **out_h) {
  if ((u32)rf_elite_chase < 2 || !rf_chase_found()) return 0;
  u8 *r = *rf_elite_renderer;
  if (!rf_in_ram(r)) return 0;
  u8 *h = *(u8 **)(r + CAMERA_SUBJECT);
  if (!rf_in_ram(h)) return 0;
  const u32 hi = *(const u16 *)(h + HUNTER_INDEX) & (MAX_HUNTERS - 1);
  if (!(m[MONSTER_ENGAGED] & (1u << hi))) return 0;
  const u16 goal = *(const u16 *)(h + UNIT_AREA);
  if (goal >= MAX_AREA) return 0;
  *out_area = *(const u16 *)(m + UNIT_AREA);
  *out_goal = goal;
  *out_hi = hi;
  *out_h = h;
  return 1;
}

/*
 * The hunter it's to be called after, plus 1: while it's apart from one it can
 * get to and its time in the area is out. 0 for none.
 */
static int chase(u8 *m, struct slot *s) {
  u16 area, goal;
  u32 hi;
  u8 *h;
  if ((u32)rf_elite_chase >= 2 && rf_chase_found()) rf_chase_aim(m);
  if (*(const u16 *)(m + MONSTER_ROUTE_MODE) != MODE_AREA) s->turning = 0;
  if (!chase_hunter(m, &area, &goal, &hi, &h)) return 0;
  s16 *stay = (s16 *)(m + MONSTER_AREA_TIMER);
  const u8 limping = m[MONSTER_LIMP];
  const s16 hp = *(const s16 *)(m + UNIT_HP);
  if (limping) {
    if (hp > s->limp_hp) s->limp_hp = hp;
  } else if (s->limp_hp > 0 && hp > s->limp_hp) {
    s->limp_hp = 0;
  }
  if (area == goal) {
    s->met = area;
    m[MONSTER_FOLLOWS] = FOLLOWS; /* so it isn't pinned should they go where it can't */
    if (area == s->called_in) s->called = 0; /* back before it left */
    s->apart = 0;
    s->sent = 0;
    /* The script that sends it off to rest clears the limp flag, so its health tells too. */
    if (!limping && !s->limp_hp && (!s->recalled || s->turning || rf_chase_downed(m)) &&
        rf_chase_recall(m, area)) {
      s->recalled = 1;
      s->turning = *(const u16 *)(m + MONSTER_ROUTE_MODE) == MODE_AREA;
      if (*stay < FIGHT_HOLD) *stay = FIGHT_HOLD;
    }
    /* In a fight it doesn't run out; at 0 the game already has it leaving. */
    if (!limping && *stay > 0 && *stay < FIGHT_HOLD) *stay = FIGHT_HOLD;
    /* The hunter leaving again, even back the way they came, is cut for. */
    s->cut_owed = 1;
    rf_monster_to_floor(m, h);
    return 0;
  }
  s->recalled = 0;
  s->turning = 0;
  if (limping || (s->limp_hp > 0 && in_limp_area(m, area))) return 0;
  u16 camp;
  if (!rf_chase_stages(&camp)) return 0;
  const int reachable = goal != camp && rf_chase_reachable(m, area, goal);
  /*
   * Once per change of area (going into Base Camp or another unreachable
   * area and out again is two): its area time is cut short, and the game's
   * own sets it again in the next. While the hunter is unreachable its own
   * wandering is no change, so its engagement is held for one CHASE_FRAMES.
   */
  const u32 key = reachable ? ((u32)area << 16 | goal) : 0xffffffffu;
  if (key != s->chase_key) {
    s->chase_key = key;
    s->chase_frames = 0;
    s->cut_owed = 1;
    s->sent = 0;
    s->apart = 0;
  }
  if (s->apart < 0xffff) s->apart++;
  /* It walked off from where they fought, and the hunter is still there. */
  const s16 linger = area != s->met && goal == s->met ? CHASE_WAIT : CHASE_LINGER;
  if (reachable && s->cut_owed && *stay > linger) {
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
  if (!reachable) {
    if (area == s->called_in) s->called = 0;
    return 0;
  }
  m[MONSTER_FOLLOWS] = FOLLOWS;
  const u16 mode = *(const u16 *)(m + MONSTER_ROUTE_MODE);
  /* Only on the way: moves with a speed of their own (attacks, flinches) keep it. */
  const u8 group = m[UNIT_ACTION_GROUP];
  if ((mode == MODE_STEP || mode == MODE_AREA || mode == MODE_MOVE) && (group == 1 || group == 2) &&
      m[MONSTER_SPEED_BONUS] < CHASE_SPEED) {
    m[MONSTER_SPEED_BONUS] = CHASE_SPEED;
  }
  /*
   * Mid-flight destination tracking: if the hunter moved to another reachable
   * area while a flyer is already en route, update ROUTE_GOAL so it lands
   * there or re-routes cleanly at the next area boundary. Online, by the
   * console that runs it.
   */
  if (mode == MODE_AREA && m[MONSTER_CONTROLLED]) {
    u16 *rg = (u16 *)(m + MONSTER_ROUTE_GOAL);
    /* Turned back, and the hunter gone again: straight on after them. */
    if (rf_chase_turning(m)) {
      rf_chase_route(m, goal);
      *rg = goal; /* so it's kept up with as below */
    } else if (!rf_chase_downed(m) && *rg < MAX_AREA && !rf_chase_same_stage(*rg, goal)) {
      *rg = goal;
    }
  }
  if (*stay > 0 || s->apart <= linger) return 0;
  if (!m[MONSTER_CONTROLLED]) return 0;
  /*
   * Made to decide once, as one standing about in a long move wouldn't hear the
   * call. Another's hold (Hunted's) has seen to it already.
   */
  if (!s->sent && m[MONSTER_MOVE_PRIORITY] <= CHASE_CALL && rf_chase_call_reason(m))
    s->sent = (u8)rf_chase_decide(m, goal);
  return (int)hi + 1;
}

/*
 * The species that leave an area only when called (rf_chase_call_reason) are,
 * while it's after a hunter (`after`, their index plus 1). Hunted's hold and Bulldrome Stand's are above ours and left be;
 * ours is over any call of the game's, and taken back when it's not.
 */
static void call(u8 *m, struct slot *s, int after) {
  const u8 reason = after ? rf_chase_call_reason(m) : 0;
  const u8 held = m[MONSTER_MOVE_PRIORITY];
  if (held > CHASE_CALL || (!reason && held != CHASE_CALL)) return;
  m[MONSTER_MOVE_CALL] = reason != 0;
  m[MONSTER_MOVE_REASON] = reason;
  m[MONSTER_MOVE_PRIORITY] = reason ? CHASE_CALL : 0;
  if (!reason) return;
  *(s16 *)(m + MONSTER_CALL_WAIT) = 0;
  s->called = (u8)after;
  s->called_in = *(const u16 *)(m + UNIT_AREA);
  s->arriving = ARRIVE_FRAMES;
}

/*
 * Whether hunter `hi` is still somewhere `m` can get to, and not back in Base
 * Camp; -1 while they're between areas.
 */
static int in_reach(const u8 *m, u32 hi) {
  const u8 *r = *rf_elite_renderer;
  if (!rf_in_ram(r)) return 0;
  const u8 *h = *(u8 *const *)(r + CAMERA_SUBJECT);
  if (!rf_in_ram(h) || (*(const u16 *)(h + HUNTER_INDEX) & (MAX_HUNTERS - 1)) != hi) return 0;
  const u16 area = *(const u16 *)(m + UNIT_AREA), goal = *(const u16 *)(h + UNIT_AREA);
  u16 camp;
  if (goal >= MAX_AREA) return -1;
  return rf_chase_stages(&camp) && goal != camp && (area == goal || rf_chase_reachable(m, area, goal));
}

/*
 * The script that answers a call forgets the hunter as it leaves, and the
 * elite arrives roaming. So one called notices them again as it gets there, and
 * decides afresh. One that loses them before it's out (a Dung Bomb) has, and
 * one limping goes to rest.
 */
static void remember(u8 *m, struct slot *s) {
  if (m[MONSTER_LIMP]) {
    s->called = 0;
    s->undecided = 0;
  }
  /* It can't be made to notice them in a reaction. */
  if (m[MONSTER_RESUME_FLAGS] & MONSTER_REACTING) return;
  if (s->called) {
    const u32 hi = s->called - 1u;
    const int engaged = (m[MONSTER_ENGAGED] >> hi) & 1;
    if (*(const u16 *)(m + UNIT_AREA) == s->called_in) {
      if (!engaged) s->called = 0;
    } else if (!engaged) {
      const int there = in_reach(m, hi);
      if (there < 0) return;
      if (there) {
        rf_chase_notice(m, hi);
        s->undecided = 1;
      }
      s->called = 0;
    } else if (!s->arriving--) {
      s->called = 0;
    }
  }
  if (rf_chase_driven(m)) s->undecided = 0;
  if (s->undecided && rf_chase_decide(m, *(const u16 *)(m + UNIT_AREA))) s->undecided = 0;
}

static struct slot *find_elite(const u8 *m) {
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    if (slots[k].elite && slots[k].who == m) return &slots[k];
  }
  return 0;
}

/* Where a chasing elite is to go when its AI picks an area (chase.h). */
static int chaser(u8 *m, int is_move, u16 *goal) {
  (void)is_move;
  struct slot *s = find_elite(m);
  if (!s) return 0;
  u16 area, camp;
  u32 hi;
  u8 *h;
  if (!chase_hunter(m, &area, goal, &hi, &h)) return 0;
  if (m[MONSTER_LIMP] || (s->limp_hp > 0 && in_limp_area(m, area))) return 0;
  return rf_chase_stages(&camp) && *goal != camp;
}

static void booster(u8 *m, u32 slot, rf_boost *b) {
  if (slot >= MANAGER_SLOTS) return;
  if (checked != frames) {
    checked = frames;
    check_quest();
  }
  struct slot *s = &slots[slot];
  if (rf_monster_is_new(slot)) {
    s->who = 0;
    s->elite = 0;
    s->enraged = 0;
    s->downed = 0;
    s->owed = 0;
    s->chase_key = ~0u;
    s->chase_frames = 0;
    s->cut_owed = 0;
    s->recalled = 0;
    s->turning = 0;
    s->sent = 0;
    s->apart = 0;
    s->called = 0;
    s->undecided = 0;
    s->met = 0xffff;
    s->limp_hp = 0;
    s->base_scale = 0;
    s->written_scale = 0;
    clean(m, s);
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
      s->elite = spawn_is_elite(m, 0);
      /* One that comes once the hunt is over isn't hunted: it adds nothing, nor to what an emergency starts from. */
      if (s->elite && !(*rf_quest)[QUEST_STATE]) {
        if (is_target(m)) pay_elite();
        else s->owed = 1;
      }
    }
  }
  if (!s->elite) return;
  rf_boost_by(&b->hp, HP_BOOST);
  b->shared = round_heard;
  rf_boost_by(&b->attack, ATTACK_BOOST);
  rf_boost_idle(b, (u32)rf_elite_idle - 1u);
  rf_boost_speed(b, TAIL_SPEED);
  if (!s->downed && (*(s16 *)(m + UNIT_HP) <= 0 || captured(m))) {
    s->downed = 1;
    if (s->owed && !(*rf_quest)[QUEST_STATE]) pay_elite(); /* not once the hunt is over */
    s->owed = 0;
  }
  if (*(s16 *)(m + UNIT_HP) > 0) {
    s->who = m;
    boost(m, s);
    /*
     * A captured one keeps its health, and lies where it is. Online, one
     * console runs it and the others play it back: only that one sends it on,
     * and the others keep count for when it's handed to them.
     */
    if (!s->downed && m[MONSTER_CONTROLLED]) remember(m, s);
    else s->called = s->undecided = 0;
    call(m, s, s->downed ? 0 : chase(m, s));
  } else {
    call(m, s, 0);
    s->who = 0;
  }
}

/* Every frame, in every task: counts frames, and sees the village replace game_task. */
static void pad(u8 *p) {
  (void)p;
  frames++;
  const int loaded = rf_game_task_loaded();
  /* A quest ended (cleared, failed or abandoned): the next round. */
  if (in_quest && !loaded) {
    next_round();
    for (u32 k = 0; k < MANAGER_SLOTS; k++) slots[k].who = 0, slots[k].owed = 0;
  }
  in_quest = loaded;
  if (loaded) {
    take_round();
  } else {
    quest_over = 1;
    quest_round = 0;
  }
}

void rf_elite_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  time_left = 0;
  quest_over = 1;
  quest_round = 0;
  data = rf_save_data();
  in_quest = rf_game_task_loaded();
  /* A save's first round: its own, so two saves' boards differ. */
  if (data && !data->elite_round) data->elite_round = random((u8 *)data) | 1;
  if ((u32)rf_elite_card == 2) rf_on(RF_HOOK_QUEST_CARD, card);
  if ((u32)rf_elite_chase >= 2) rf_add_chaser(chaser);
  rf_add_booster(booster);
  rf_on(RF_HOOK_PAD, pad);
}
