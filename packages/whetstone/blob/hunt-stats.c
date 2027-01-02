/*
 * Hunt statistics (quests.huntStats): what each hunter did on the quest, on
 * a page of its own. See src/patches/hunt-stats.ts, which finds the game's
 * addresses below on each disc, and docs/hunt-stats.md, which says what each
 * row counts.
 *
 * Counting. A column a hunter, by their unit's slot: the local hunter's, and
 * offline their Comrades' (slots 1 to 3). Hits are the hit hook's, with what
 * every feature added to one (rf_on_hit_taken). Health is
 * compared frame by frame: the game has no event for damage taken, a heal or
 * a faint. Carves, hand gathers and evades are calls of the game's own code
 * for each (hook 8), a pickaxe's or net's gathers what leaves their points,
 * and the rest the hunter's actions as they start. It only reads game state.
 *
 * Online each disc counts its own hunter, and says the running totals once a
 * second on the features' shared socket (net-share.c): broadcast, with the quest's ID
 * and the hunter's, which the others find in their players' records. So a
 * hunter without the page is missing from it, and one who leaves keeps the
 * last totals heard. A large monster's hits are the exception: one disc runs
 * the monster, and only what lands there counts. So that disc counts every
 * hunter's on it and tells them (struct credits), and each adds what it's told
 * to its own. Where the disc that runs it doesn't tell, a hunter's own disc
 * counts the hits it saw (rf_on_hit_elsewhere). The server's log also hears how
 * the quest and the hunter's pacts are going (struct report).
 *
 * Showing. Over the reward screen with SELECT, as a box on its menu says: it
 * never opens by itself; and from the START menu, in a quest (so far) and in
 * the village and hall (the last one, and with △ every hunt kept, which is
 * hunt-log.c's). The pad hook, registered before the features that read the
 * menus' buttons, keeps every button from the game until the page is closed
 * and they're all up. Nothing stops for it.
 */
#include "beacon.h"
#include "hunt-log.h" /* S_*: what's counted */
#include "net.h"
#include "pad-lock.h"
#include "rf-util.h"
#include "soft-float.h"

/* Found per disc (src/patches/hunt-stats.ts). */
extern const u8 rf_stats_reward_draw[]; /* the reward screen's draw, whose calls are on hook 8 */
extern const u8 rf_stats_town_draw[];   /* the town HUD's layer-11 draw, likewise */
extern const u8 rf_stats_carve[];       /* the carve's roll, likewise */
extern const u8 rf_stats_gather[];      /* the hand gather's, likewise */
extern const u8 rf_stats_evade[];       /* the evade's invincibility(hunter, frames) */
extern const u8 rf_stats_nodes[];       /* nodes(quest, stage): the area's gathering points */
extern u8 *const rf_stats_quest[];      /* the global holding the quest object they take */
extern u8 *const rf_stats_units[];      /* the unit manager's global */
extern const u8 rf_em_chunks[];         /* game_task's species table */
extern const u8 rf_stats_sync_on[] __attribute__((weak)); /* 0: nothing said or heard */
extern const char rf_hunts_folder[];    /* the save's folder, "WHSTONE_EU" (hunt-log.c); empty for no file */
extern const u8 rf_stats_save_copy[];   /* memcpy, whose copies of the save into its file are on hook 8 (hunt-log.ts) */

__attribute__((weak)) void rf_add_entry(u32 menu, const struct rf_entry *entry);
/* damage.c's, where it's linked: the poison, paralysis, sleep and KO a hit builds. */
__attribute__((weak)) u32 rf_online_lan(void);
__attribute__((weak)) void rf_hit_statuses(const struct rf_hit *h, s32 *built);

#define COLUMNS 4
#include "hunt-foes.h" /* the health left on each large monster */
#define MINUTE (60 * SECOND)

struct column {
  u8 live, comrade;
  u16 name[NAME];
  u32 v[STATS];
  struct hunt_sums sums; /* in the view of all hunts only */
};
static struct column columns[COLUMNS];

/* What a column's frame-by-frame counting remembers. */
struct watch {
  s32 health;    /* last frame's, or -1 to start over */
  u32 settle;    /* frames until changes count: as a quest starts and after a faint */
  u32 unhurt;
  u32 fighting;  /* frames the last blow still counts as combat for */
  u8 fell;       /* a faint was counted and isn't over: 1, or 2 once the hunter is down */
  s32 x, z;
  u16 area;
};
static struct watch watches[COLUMNS];
static u8 last_group, last_action; /* the local hunter's, last frame */

#define FAILED_FAINTS 6

/* The quest's own, for its tab. */
static struct {
  s32 start, left;
  u32 slain, captured, small, parts;
  s32 zenny;
  u16 id, weapon;
  u8 endless, weapon_class;
  u8 counted;   /* a frame of it has been */
  u8 cleared;   /* its rewards have been rolled */
  u8 again;     /* an emergency's second hunt, whose clock is its own */
  u8 fainted;   /* the party's third faint ended it */
  u8 reported;  /* the server has been told of it (tell_server) */
  u8 kept;      /* it's in the hunts kept (hunt-log.c) */
  u8 lent;      /* it lends the gear, as the Training School's and the Challenges do */
  u8 rank;      /* 1 low, 2 high, 3 G */
  u32 pacts;    /* rf_pact_record's */
  u8 goals[GOALS]; /* the large monsters its clear needs hunted, by emID; 0 for none */
  u8 second;       /* an emergency's monster, once its hunt is won */
  u32 hunters;
  u32 large[(EM_SPECIES + 31) / 32];       /* a bit an emID: the large ones met, and among those below */
  u16 killed[EM_SPECIES], caught[EM_SPECIES]; /* the party's */
  u32 hurt[EM_SPECIES];                    /* the local hunter's damage */
  struct hunt_extra extra;                 /* the local hunter's: all but its tag and foes */
} quest;

/*
 * The hits of another hunter on the large monsters this disc runs, as it
 * would count them for its own: the hit counters and the damage by species.
 * Totals, as what's said of a column, so a lost packet costs nothing.
 */
#define HIT_STATS (S_SMALL_SLAIN + 1)
#define HURT_KINDS 8 /* species: more large ones than a quest has at once */
_Static_assert(S_DAMAGE == 0 && S_BEST < HIT_STATS && S_TAKEN == HIT_STATS, "the hit counters come first");
struct credit {
  u32 v[HIT_STATS];
  u32 hurt[HURT_KINDS];
  u8 species[HURT_KINDS];
};
static struct credit given[COLUMNS]; /* by the hunter's column */
static struct credit got[COLUMNS];   /* the last heard, by the sender's */
/* Which of a sender's credits that was: the count they're totals of, the one before it, and its number. */
static struct {
  u32 since, past, nth;
} heard[COLUMNS];
static u32 since; /* `frames` as this count started */
/* The large monsters each other disc says it runs, a bit a place in the monster manager, and when. */
static struct {
  u32 runs, at;
} told[COLUMNS];
#define TOLD_FOR (5 * SECOND) /* how long what it said holds: it says it every second */

/* By words: assigning the struct would call memcpy, which the blob doesn't have. */
static void copy_credit(struct credit *to, const struct credit *from) {
  for (u32 k = 0; k < sizeof *to / 4; k++) ((u32 *)to)[k] = ((const u32 *)from)[k];
}

#define HUD_REWARD_TIME 0x1214 /* s32: the reward screen's frames left */
#define SETTLE (2 * SECOND)
#define BLOW 3          /* health lost in a frame that's surely a blow, not poison or the heat */
#define HUNTER_BLOW 0x3b8 /* s16: what the last blow took, kept until the next */
#define COMBAT (10 * SECOND)
#define JUMP 400        /* world units a frame: an area change, not steps */

static u8 *save;
static u8 *hud;        /* the quest's, while one's under way: set whenever `fresh` isn't */
static u32 frames;     /* the pad hook's count: a frame each, always */
static u8 ready;       /* a quest has been counted since the save loaded */
static u8 fresh = 1;   /* the next quest frame is a new quest's */
static u32 tab;        /* the page's, kept until the next quest */

static u32 own(void) { return save[SAVE_HUNTER] < COLUMNS ? save[SAVE_HUNTER] : 0; }

static void restart(void) {
  rf_zero(columns, sizeof columns);
  rf_zero(given, sizeof given);
  rf_zero(got, sizeof got);
  rf_zero(heard, sizeof heard);
  since = frames;
  rf_zero(told, sizeof told);
  rf_zero(watches, sizeof watches);
  rf_zero(&foes, sizeof foes);
  rf_zero(&quest, sizeof quest);
  last_group = last_action = 0;
  for (u32 k = 0; k < COLUMNS; k++) watches[k].health = -1;
  tab = 0;
  ready = 1;
}

static u8 *unit(u32 n) {
  u8 *units = *rf_stats_units;
  if (!rf_in_ram_words(units)) return 0;
  u8 *u = ((u8 **)(units + UNITS_SLOTS))[n];
  return rf_in_ram_words(u) ? u : 0;
}
static int is_comrade(const u8 *u) { return u[UNIT_KIND] == 0 && u[UNIT_TYPE] == TYPE_COMRADE; }

/* The column of a hit's attacker: the hunter's own or a Comrade's; -1 for anyone else. */
static s32 column_of(const u8 *attacker) {
  if (!attacker || !hud) return -1;
  if (attacker == *(u8 **)(hud + HUD_HUNTER)) return (s32)own();
  for (u32 k = 1; k < COLUMNS; k++) {
    if (k != own() && attacker == unit(k) && is_comrade(attacker)) return (s32)k;
  }
  return -1;
}

static void most(u32 *v, u32 n) {
  if (n > *v) *v = n;
}

/* --- Hits (hook 7, and hook 16's on a monster another disc runs). --- */

/* The element's part of a hit that took `damage`. */
static u32 element_of(const struct rf_hit *h, u32 defense, u32 damage) {
  const s32 element = rf_ftoi(h->element);
  if (element <= 0 || element > h->damage) return 0;
  const u32 e = (u32)rf_ftoi(rf_mul_f(rf_float_n((u32)element), defense));
  return e < damage ? e : damage;
}

/* The column of another hunter on the quest, online; -1 for anyone else. */
static s32 other_hunter(const u8 *attacker) {
  if (!attacker || !rf_stats_sync_on || !rf_net_up()) return -1;
  for (u32 k = 0; k < COLUMNS; k++) {
    if (k != own() && attacker == unit(k) && !is_comrade(attacker)) return (s32)k;
  }
  return -1;
}

/* A monster's bit in `runs`: the monster manager's places are the same on every disc. */
static u32 place_bit(const u8 *m) {
  const u8 *manager = *rf_monsters;
  for (u32 k = 0; rf_in_ram_words(manager) && k < MANAGER_SLOTS; k++) {
    if (*(u8 *const *)(manager + MANAGER_MONSTERS + k * 4) == m) return 1u << k;
  }
  return 0;
}

/* Whether the disc that runs this monster counts the hunter's hits on it. */
static int is_told(const u8 *m) {
  const u32 bit = place_bit(m);
  for (u32 k = 0; k < COLUMNS; k++) {
    if ((told[k].runs & bit) && frames - told[k].at < TOLD_FOR) return 1;
  }
  return 0;
}

/* Damage to a species, if there's room for another. */
static void credit_hurt(struct credit *c, u32 em, u32 damage) {
  for (u32 k = 0; k < HURT_KINDS; k++) {
    if (c->hurt[k] && c->species[k] != em) continue;
    c->species[k] = (u8)em;
    c->hurt[k] += damage;
    return;
  }
}

static void count(const struct rf_hit *h, u32 elsewhere) {
  u8 *m = h->monster;
  if (!m || h->damage < 0 || !m[UNIT_KIND] || m[UNIT_TYPE] == RF_EM_ROCKS || rf_em_is_npc(m[UNIT_TYPE])) return;
  const s32 health = *(const s16 *)(m + UNIT_HP);
  if (!h->attack || !h->zone) return;
  if (health <= 0) return;
  const u8 *by = rf_hit_by(h); /* a barrel bomb's blast is its owner's */
  const int large = rf_em_is_large(rf_em_chunks, m[UNIT_TYPE]);
  const s32 at = column_of(by);
  /* Another hunter's hit on a large monster run here is theirs, by credit. */
  const s32 other = at < 0 && large && !elsewhere ? other_hunter(by) : -1;
  if (at < 0 && other < 0) return;
  if (at >= 0 && h->damage) watches[at].fighting = COMBAT;
  if (elsewhere && is_told(m)) return;
  u32 *v = other >= 0 ? given[other].v : columns[at].v;
  const u32 comrade = at >= 0 && (u32)at != own();
  if (rf_hit_statuses) {
    s32 built[4];
    rf_hit_statuses(h, built);
    for (u32 k = 0; k < 4; k++) {
      if (built[k] > 0) v[S_POISON + k] += (u32)built[k];
    }
  }
  /* A hit that takes no HP (Sleep S has no power) counts only the status it builds. */
  if (!h->damage) return;
  const u32 defense = *(const u32 *)(m + MONSTER_DEFENSE);
  /* With what other features added to the hit (a Guild perk's second helping, a wound's extra). */
  u32 damage = rf_damage_taken((u32)(h->damage + (h->added > 0 ? h->added : 0)), defense);
  /* A finishing blow takes what's left. On a monster another disc runs, only that one knows it. */
  most(&v[S_BEST], damage);
  if (!elsewhere && damage >= (u32)health) {
    damage = (u32)health;
    v[large ? S_LARGE_SLAIN : S_SMALL_SLAIN]++;
  }
  v[S_DAMAGE] += damage;
  if (other >= 0) credit_hurt(&given[other], m[UNIT_TYPE], damage);
  else if ((u32)at == own() && m[UNIT_TYPE] < EM_SPECIES) quest.hurt[m[UNIT_TYPE]] += damage;
  v[S_HITS]++;
  if (!large) v[S_SMALL] += damage;
  const u32 look = rf_hit_look(h, comrade);
  if (look & RF_HIT_FIXED) {
    v[S_FIXED] += damage;
  } else {
    v[S_ROLLED]++;
    if (look & RF_HIT_CRIT) v[S_CRITS]++;
    if (look & RF_HIT_NEGATIVE) v[S_NEGATIVE]++;
    if (look & RF_HIT_WEAK) v[S_WEAK]++;
  }
  v[S_ELEMENT] += element_of(h, defense, damage);
}

static void hit(u8 *arg) { count((const struct rf_hit *)arg, 0); }
static void hit_elsewhere(u8 *arg) { count((const struct rf_hit *)arg, 1); }

/* --- Each quest frame (hook 0). --- */

#define GROUP_SHEATHED 0
#define ACTION_MINE 0x51
#define ACTION_NET 0x52
#define ACTION_DRINK 0x58
#define ACTION_SHARPEN 0x61
#define ACTION_EAT 0x71

static u32 root(u32 n) {
  u32 r = 0;
  for (u32 bit = 1u << 15; bit; bit >>= 1) {
    if ((r | bit) * (r | bit) <= n) r |= bit;
  }
  return r;
}

/* Whether `lost` health is a blow: strong armour takes one down to a point or two, as poison does. */
static int blow(u32 k, const u8 *u, u32 lost) {
  return lost >= BLOW || (k == own() && lost == (u32) * (const s16 *)(u + HUNTER_BLOW));
}

/* Counts `lost` health, and whether it was a blow. */
static int take(u32 k, const u8 *u, u32 lost) {
  u32 *v = columns[k].v;
  v[S_TAKEN] += lost;
  if (!blow(k, u, lost)) return 0;
  v[S_STRUCK]++;
  most(&v[S_HARDEST], lost);
  return 1;
}

/* What took the health, for the first faints: asked as each is seen, before anything else does. */
static void faint_cause(u32 n) {
  if (n >= HUNT_FAINTS || !rf_faint_cause) return;
  const u32 cause = rf_faint_cause();
  quest.extra.causes[n] = (u8)cause;
  quest.extra.rows[n] = (u8)(cause >> 8);
}

static void health(u32 k, const u8 *u) {
  struct watch *w = &watches[k];
  u32 *v = columns[k].v;
  const s32 now = *(const s16 *)(u + UNIT_HP), before = w->health;
  w->health = now < 0 ? 0 : now;
  if (before < 0) {
    w->settle = SETTLE;
    return;
  }
  if (w->fell && u[UNIT_ACTION_GROUP] == GROUP_DOWN) w->fell = 2;
  else if (w->fell == 2 && now > 0) w->fell = 0; /* back from the cart: the next is another */
  /* Down, and what the game gives back for it, isn't a heal; nor is a quest's start. */
  if (now <= 0) {
    w->settle = SETTLE;
    /* Healed just after reaching 0 and back at it before the cart: the same faint. */
    if (!before || w->fell) return;
    w->fell = 1;
    if (k == own()) faint_cause(v[S_FAINTS]);
    v[S_FAINTS]++;
    take(k, u, (u32)before);
    w->unhurt = 0;
    return;
  }
  if (w->settle) {
    if (!--w->settle) w->fell = 0;
    return;
  }
  w->unhurt++;
  if (now > before) {
    v[S_HEALED] += (u32)(now - before);
  } else if (now < before) {
    if (!v[S_LOWEST] || (u32)now < v[S_LOWEST]) v[S_LOWEST] = (u32)now;
    if (take(k, u, (u32)(before - now))) {
      w->unhurt = 0;
      w->fighting = COMBAT;
    }
  }
  most(&v[S_UNHURT], w->unhurt);
}

static void steps(u32 k, const u8 *u) {
  struct watch *w = &watches[k];
  u32 *v = columns[k].v;
  const s32 x = rf_ftoi(*(const u32 *)(u + UNIT_X)), z = rf_ftoi(*(const u32 *)(u + UNIT_Z));
  const s32 dx = x > w->x ? x - w->x : w->x - x, dz = z > w->z ? z - w->z : w->z - z;
  const u16 area = *(const u16 *)(u + UNIT_AREA);
  if (w->area == area && dx < JUMP && dz < JUMP) v[S_DISTANCE] += root((u32)(dx * dx + dz * dz));
  else if (w->area && w->area != area) v[S_AREAS]++;
  w->x = x, w->z = z, w->area = area;
}

/* The local hunter's actions, as they start. */
static void actions(const u8 *u) {
  u32 *v = columns[own()].v;
  const u8 group = u[UNIT_ACTION_GROUP], action = u[UNIT_ACTION];
  if (group == GROUP_SHEATHED && (last_group != group || last_action != action)) {
    if (action == ACTION_DRINK) v[S_DRINKS]++;
    else if (action == ACTION_EAT) v[S_MEALS]++;
    else if (action == ACTION_SHARPEN) v[S_SHARPENS]++;
  }
  last_group = group, last_action = action;
}

/* A swing of a pickaxe or net takes one from its point; a hand gather is its roll's call. */
#define MAX_NODES 96
static const u8 *node_list;
static u16 node_counts[MAX_NODES];

static void nodes(const u8 *u) {
  u8 *object = *rf_stats_quest;
  const u8 *node = object ? (const u8 *)rf_call8(rf_stats_nodes, (u32)object, *(const u16 *)(u + UNIT_AREA),
                                                 0, 0, 0, 0, 0, 0)
                          : 0;
  const int same = node && node == node_list;
  const int swinging = u[UNIT_ACTION_GROUP] == GROUP_SHEATHED &&
                       (u[UNIT_ACTION] == ACTION_MINE || u[UNIT_ACTION] == ACTION_NET);
  node_list = node;
  for (u32 n = 0; node && n < MAX_NODES && *(const u32 *)node != NODE_END; n++, node += NODE_BYTES) {
    const u16 now = *(const u16 *)(node + NODE_COUNT);
    if (same && swinging && now < node_counts[n]) columns[own()].v[S_GATHERS] += (u32)(node_counts[n] - now);
    node_counts[n] = now;
  }
}

static u32 bits(u32 b) {
  u32 n = 0;
  for (; b; b &= b - 1) n++;
  return n;
}

static void tally(const u8 *q) {
  u32 slain = 0, captured = 0, small = 0, parts = 0;
  for (u32 em = 1; em < EM_SPECIES; em++) {
    const u32 aside = rf_emergency_aside ? rf_emergency_aside(em) : 0;
    const u32 killed = *(const u16 *)(q + QUEST_SLAIN + em * 2);
    const u32 caught = *(const u16 *)(q + QUEST_CAPTURED + em * 2) + (aside & 0xffff);
    const u32 broken = q[QUEST_BROKEN + em] | aside >> 16;
    quest.killed[em] = (u16)killed, quest.caught[em] = (u16)caught;
    if (!(killed | caught | broken)) continue; /* nearly all: their row of the species table stays unread */
    captured += caught;
    if (rf_em_is_large(rf_em_chunks, em)) {
      quest.large[em >> 5] |= 1u << (em & 31);
      slain += killed, parts += bits(broken);
    } else if (em != RF_EM_ROCKS && !rf_em_is_npc(em)) {
      small += killed;
    }
  }
  quest.slain = slain, quest.captured = captured, quest.small = small, quest.parts = parts;
}

/* Field `n` of hunt_extra's gear: nine bits each, the lowest first. */
static void pack_gear(u8 *gear, u32 n, u32 value) {
  const u32 bit = n * 9, v = (value & 0x1ff) << (bit & 7);
  gear[bit >> 3] |= (u8)v;
  gear[(bit >> 3) + 1] |= (u8)(v >> 8);
}

/* The hunter as the quest starts: an emergency's second hunt keeps these. */
static void take_start(const u8 *u) {
  if (rf_perks_progress) quest.extra.progress = (u8)rf_perks_progress();
  quest.extra.defense = *(const u16 *)(u + HUNTER_DEFENSE);
  for (u32 n = 0; n < 5; n++) {
    const u8 *piece = u + HUNTER_ARMOR + n * HUNTER_ARMOR_BYTES;
    pack_gear(quest.extra.gear, n, piece[0] ? *(const u16 *)(piece + HUNTER_ARMOR_ID) : 0);
  }
  pack_gear(quest.extra.gear, 5, rf_perks_owned ? rf_perks_owned() : 0);
}

/* The large monsters the quest's clear needs hunted, slain or driven off. */
static void read_goals(const u8 *header) {
  for (u32 k = 0; k < GOALS; k++) {
    const u32 em = rf_needed_monster(header, k);
    quest.goals[k] = 0;
    if (!em || !rf_em_is_large(rf_em_chunks, em)) continue;
    quest.goals[k] = (u8)em;
    quest.large[em >> 5] |= 1u << (em & 31);
  }
}

static void take_name(u16 *to, const u16 *from) {
  for (u32 k = 0; k < NAME; k++) to[k] = from[k];
}

static const u8 *record(u32 n) { return save + PLAYERS_FIRST + n * PLAYER_BYTES; }

static u32 party(u32 stat) {
  u32 n = 0;
  for (u32 k = 0; k < COLUMNS; k++) {
    if (columns[k].live) n += columns[k].v[stat];
  }
  return n;
}

/* The hunters on the quest: the players' records of its four places. */
static u32 party_size(void) {
  u32 n = 0;
  for (u32 k = 0; k < COLUMNS; k++) n += record(k)[0] != 0;
  return n ? n : 1;
}

/* How the quest ended (HUNT_*), once it has: before that, abandoned. */
static u32 ended(void) {
  const int failed = quest.fainted || quest.left <= 0;
  /* An emergency's second hunt left: that's how the quest ended, though the first hunt was cleared. */
  if (quest.cleared && !failed && rf_emergency_unpaid && rf_emergency_unpaid()) return HUNT_ABANDONED;
  return quest.cleared ? HUNT_CLEARED : failed ? HUNT_FAILED : HUNT_ABANDONED;
}

/*
 * The quest that's over goes into the hunts kept, once: before the save the
 * game offers at its end is copied, and otherwise as the town loads, when the
 * quest's own objects are gone already.
 */
static void keep(void) {
  if (fresh || !quest.counted || quest.kept) return;
  quest.kept = 1;
  u32 faints = 0, comrades = 0;
  for (u32 k = 0; k < COLUMNS; k++) {
    if (!columns[k].live) continue;
    if (!columns[k].comrade) faints += columns[k].v[S_FAINTS];
    comrades += columns[k].comrade;
  }
  const u8 *left = foes_result(quest.goals);
  if (rf_elite_is) columns[own()].v[S_ELITES] = foes.elites;
  const struct hunt h = {
      .v = columns[own()].v,
      .hurt = quest.hurt,
      .slain = quest.killed,
      .captured = quest.caught,
      .large = quest.large,
      .goals = quest.goals,
      .party_damage = party(S_DAMAGE),
      .parts = quest.parts,
      .small = quest.small,
      .party_faints = faints,
      .hunters = quest.hunters,
      .comrades = comrades,
      .zenny = rf_emergency_unpaid && rf_emergency_unpaid() ? 0 : quest.zenny,
      .quest = quest.id,
      .weapon = quest.weapon,
      .weapon_class = quest.weapon_class,
      .result = (u8)ended(),
      .lent = quest.lent,
      .rank = quest.rank,
      .pacts = quest.pacts,
      .extra = &quest.extra,
      .second = quest.second,
      .foes = left,
  };
  rf_hunts_add(&h);
}

/* RF_HOOK_REWARDS: the quest is cleared. */
static void rewards(u8 *q) {
  (void)q;
  quest.cleared = 1;
}

static void frame(u8 *q) {
  if (!rf_game_task_loaded()) return;
  hud = q;
  const u8 *quest_now = q + HUD_QUEST;
  const u32 state = quest_now[QUEST_STATE];
  if (fresh) {
    if (state) return; /* the last one's end, still running */
    fresh = 0;
    restart();
    quest.start = quest.left = *(const s32 *)(quest_now + QUEST_TIME);
  }
  if (quest_now[QUEST_FAILED] == FAILED_FAINTS) quest.fainted = 1;
  /* Now, as they're gone once the quest is, which may be before it's kept. */
  if (rf_pact_record) quest.pacts = rf_pact_record();
  const u32 me = own();
  if (!columns[me].live) {
    columns[me].live = 1;
    take_name(columns[me].name, (const u16 *)(save + SAVE_FILE));
  }
  if (state > 1 || rf_paused(save)) return;
  const u32 under_way = state == 0;
  const u8 *header = *(u8 *const *)(quest_now + QUEST_HEADER);
  if (rf_in_ram_words(header)) {
    quest.id = *(const u16 *)(header + QFILE_ID);
    quest.lent = *(const u32 *)(header + QFILE_ARENA) != 0;
    quest.rank = header[QFILE_RANK] == RANK_G ? 3 : header[QFILE_RANK] == RANK_HIGH ? 2 : 1;
    read_goals(header);
  }
  quest.endless = rf_endless_on && rf_endless_on();
  if (under_way && !quest.again && rf_emergency_on && rf_emergency_on()) {
    quest.again = 1;
    quest.start += *(const s32 *)(quest_now + QUEST_TIME) - quest.left;
  }
  if (under_way) quest.left = *(const s32 *)(quest_now + QUEST_TIME);
  quest.zenny = *(const s32 *)(quest_now + QUEST_REWARD);
  tally(quest_now);
  /* The quest file's goals don't have it. Noted now, as it's gone once the rewards are rolled. */
  if (state && rf_emergency_second && rf_emergency_unpaid && !rf_emergency_unpaid()) {
    quest.second = (u8)rf_emergency_second();
    quest.large[quest.second >> 5] |= 1u << (quest.second & 31);
  }
  /* A hunter alone runs every monster, wherever they are. */
  foes_read(rf_stats_sync_on && rf_net_up() && party_size() > 1, quest.large, quest.killed, quest.caught);
  if (rf_elite_is) columns[me].v[S_ELITES] = foes.elites;
  most(&quest.hunters, party_size());
  for (u32 k = 0; k < COLUMNS; k++) {
    const u8 *u = k == me ? *(u8 *const *)(q + HUD_HUNTER) : unit(k);
    if (!rf_in_ram_words(u) || (k != me && !is_comrade(u))) {
      watches[k].health = -1;
      continue;
    }
    struct column *c = &columns[k];
    c->live = 1;
    c->comrade = k != me;
    health(k, u);
    steps(k, u);
    if (k == me) {
      quest.weapon_class = u[UNIT_TYPE];
      quest.weapon = *(const u16 *)(u + HUNTER_WEAPON_ID);
      if (!quest.counted) take_start(u);
      /* Not as it ends: a Cursed pact's skill goes then. */
      if (under_way) {
        for (u32 n = 0; n < HUNT_SKILLS; n++) quest.extra.skills[n] = u[HUNTER_SKILLS + n];
      }
      quest.counted = 1;
      actions(u);
      nodes(u);
    }
    if (watches[k].fighting) {
      watches[k].fighting--;
      if (under_way) c->v[S_COMBAT]++;
    }
    if (under_way) c->v[S_TIME]++;
  }
}

/* --- Between discs. --- */


/*
 * Releases differ in how many counters they have, and a party's discs in release: a packet
 * counts with any number of them, and those both know are taken (they're only added at the
 * end). So never change this mark for a new counter.
 */
#define STATS_MAGIC 0x32545348 /* 'HST2' */
/* Releases to 2026.12.22 say and take only this one, with just the counters before S_ELITES. */
#define OLD_STATS_MAGIC 0x31545348 /* 'HST1' */
#define OLD_STATS S_ELITES
#define CREDIT_MAGIC 0x31435348 /* 'HSC1' */
#define FOES_MAGIC 0x31465348 /* 'HSF1' */
#define MAC_BYTES 6

struct head {
  u32 magic;
  u16 quest;
  u8 id[PLAYER_ID_BYTES];
  u16 slot; /* the sender's own */
};
struct packet {
  struct head head;
  u16 name[NAME];
  u32 v[STATS];
};
/* A packet of its own, so a release from before it still reads the other. */
struct credits {
  struct head head;
  u32 runs;                  /* the large monsters the sender runs, as place_bit's */
  u32 since;                 /* the sender's: another once it has started over */
  u32 nth;                   /* rises with each one said */
  struct credit to[COLUMNS]; /* `given` */
};
struct foes_packet {
  struct head head;
  struct foes_said said;
};

/*
 * REPORT, after the link header: how the hunter's quest and its pacts are going, for the server's log
 * only (apps/adhoc-server/src/quest-log.ts, which has the layout).
 */
#define REPORT 25 /* signal-bars.c's are 23 and 24 */
#define REPORT_VERSION 1
#define DISC 4
struct report {
  u8 header[RF_LINK_HEADER];
  u16 quest;
  u8 version, result;
  s32 left, zenny;
  u16 weapon;
  u8 weapon_class, rank;
  u8 slain, captured, parts, hunters;
  u8 state, failed, lent, zero;
  u32 whetstone;
  char disc[DISC];
  u32 pacts; /* rf_pact_said's */
  u32 perks;
  struct rf_vote_card cards[RF_VOTE_CARDS];
};
_Static_assert(sizeof(struct report) == 84, "the server reads it by its offsets");

static u32 seen; /* rf_net_ready's */

/* The other hunter on the quest with this ID, the slot they say first: copies of one save share an ID. */
static s32 sender(const struct head *in) {
  for (u32 k = 0; k < COLUMNS; k++) {
    const u32 n = (in->slot + k) % COLUMNS;
    if (n != own() && record(n)[0] && rf_same(record(n) + PLAYER_ID, in->id, PLAYER_ID_BYTES)) return (s32)n;
  }
  return -1;
}

/* A packet's bytes with `n` counters. */
#define PACKET_BYTES(n) (sizeof(struct packet) - (STATS - (n)) * 4)

static void hear(const struct packet *in, u32 length) {
  const s32 n = sender(&in->head);
  if (n < 0) return;
  struct column *c = &columns[n];
  c->live = 1;
  c->comrade = 0;
  take_name(c->name, in->name);
  for (u32 k = 0; k < STATS && PACKET_BYTES(k + 1) <= length; k++) c->v[k] = in->v[k];
}

/* The large monsters this disc runs. */
static u32 running(void) {
  const u8 *manager = rf_game_task_loaded() ? *rf_monsters : 0;
  u32 runs = 0;
  for (u32 k = 0; rf_in_ram_words(manager) && k < MANAGER_SLOTS; k++) {
    const u8 *m = *(u8 *const *)(manager + MANAGER_MONSTERS + k * 4);
    if (rf_in_ram_words(m) && (m[UNIT_FLAGS] & 1) && m[MONSTER_CONTROLLED] == 1 &&
        rf_em_is_large(rf_em_chunks, m[UNIT_TYPE]))
      runs |= 1u << k;
  }
  return runs;
}

/* What another disc runs, and of the local hunter's hits there what's new since it last said. */
static void hear_credits(const struct credits *in) {
  const s32 n = sender(&in->head);
  if (n < 0) return;
  struct credit *before = &got[n];
  if (in->since != heard[n].since) {
    if (in->since == heard[n].past) return; /* late, from before it started over */
    heard[n].past = heard[n].since, heard[n].since = in->since;
    rf_zero(before, sizeof *before);
  } else if (in->nth <= heard[n].nth) {
    return; /* late, or a copy */
  }
  heard[n].nth = in->nth;
  told[n].runs = in->runs, told[n].at = frames;
  const struct credit *now = &in->to[own()];
  u32 *v = columns[own()].v;
  for (u32 k = 0; k < HIT_STATS; k++) {
    if (k == S_BEST) most(&v[k], now->v[k]);
    else v[k] += now->v[k] - before->v[k];
  }
  for (u32 k = 0; k < HURT_KINDS; k++) {
    if (now->species[k] < EM_SPECIES) quest.hurt[now->species[k]] += now->hurt[k] - before->hurt[k];
  }
  copy_credit(before, now);
}

static void address(struct head *to, u32 magic) {
  const u32 me = own();
  to->magic = magic;
  to->quest = quest.id;
  for (u32 k = 0; k < PLAYER_ID_BYTES; k++) to->id[k] = record(me)[PLAYER_ID + k];
  to->slot = (u16)me;
}

static u8 byte(u32 n) { return (u8)(n > 0xff ? 0xff : n); }

/*
 * To the server, once a second, and at once when the pacts or how the quest ended change. Not at once for a
 * quest's first, which goes after its first statistics: by their time the server tells the same quest taken again.
 */
static void tell_server(void) {
  if (rf_online_lan && rf_online_lan()) return;
  static struct report out;
  static const u8 beacon[MAC_BYTES] = RF_BEACON_BSSID;
  const u8 *q = hud + HUD_QUEST;
  const u32 pacts = rf_pact_said ? rf_pact_said() : 0;
  const u8 result = (u8)ended(), state = q[QUEST_STATE], failed = q[QUEST_FAILED];
  if (!quest.counted) return;
  if (frames % SECOND && (!quest.reported || (out.pacts == pacts && out.result == result && out.state == state &&
                                              out.failed == failed)))
    return;
  quest.reported = 1;
  rf_link_header(out.header, REPORT);
  out.quest = quest.id;
  out.version = REPORT_VERSION;
  out.result = result;
  out.left = quest.left;
  out.zenny = *(const s32 *)(q + QUEST_REWARD);
  out.weapon = quest.weapon;
  out.weapon_class = quest.weapon_class;
  out.rank = quest.rank;
  out.slain = byte(quest.slain), out.captured = byte(quest.captured), out.parts = byte(quest.parts);
  out.hunters = byte(quest.hunters);
  out.state = state, out.failed = failed, out.lent = quest.lent;
  out.whetstone = rf_hunts_version();
  const char *disc = rf_hunts_folder;
  if (*disc) disc += sizeof "WHSTONE_" - 1;
  for (u32 k = 0; k < DISC; k++) out.disc[k] = *disc ? *disc++ : 0;
  out.pacts = pacts;
  if (rf_pact_cards_said) out.perks = rf_pact_cards_said(out.cards);
  rf_net_send(rf_net_sock, beacon, NET_PORT_SHARED, &out, sizeof out);
}

/* Once a second on a quest and its reward screen, and everything heard. */
static void net(void) {
  if (!rf_net_up() || fresh || !rf_net_ready(&seen)) return;
  static const u8 everyone[MAC_BYTES] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
  if (!(frames % SECOND)) {
    static struct packet out; /* static: the pad hook runs on the game's stack */
    const u32 me = own();
    address(&out.head, STATS_MAGIC);
    take_name(out.name, columns[me].name);
    for (u32 k = 0; k < STATS; k++) out.v[k] = columns[me].v[k];
    rf_net_send(rf_net_sock, everyone, NET_PORT_SHARED, &out, sizeof out);
    out.head.magic = OLD_STATS_MAGIC;
    rf_net_send(rf_net_sock, everyone, NET_PORT_SHARED, &out, PACKET_BYTES(OLD_STATS));
  }
  /* What it runs, at once when that changes, and what the others are credited with. */
  static struct credits also;
  const u32 runs = running();
  if (!(frames % SECOND) || runs != also.runs) {
    also.runs = runs;
    also.since = since;
    also.nth++;
    address(&also.head, CREDIT_MAGIC);
    for (u32 k = 0; k < COLUMNS; k++) copy_credit(&also.to[k], &given[k]);
    rf_net_send(rf_net_sock, everyone, NET_PORT_SHARED, &also, sizeof also);
  }
  /* The health of what it runs: once a second, and at once as one is beaten. */
  static struct foes_packet health_of;
  if ((!(frames % SECOND) || foes.say) && foes_say(&health_of.said)) {
    foes.say = 0;
    health_of.said.since = since;
    health_of.said.nth++;
    address(&health_of.head, FOES_MAGIC);
    rf_net_send(rf_net_sock, everyone, NET_PORT_SHARED, &health_of, sizeof health_of);
  }
  tell_server();
  for (const struct rf_net_packet *p = rf_net_next(0); p; p = rf_net_next(p)) {
    const struct head *in = (const struct head *)p->data;
    if (p->length < sizeof *in || in->quest != quest.id || rf_same(p->mac, rf_net_own_mac, MAC_BYTES)) continue;
    if ((in->magic == STATS_MAGIC || in->magic == OLD_STATS_MAGIC) && p->length >= PACKET_BYTES(OLD_STATS))
      hear((const struct packet *)in, p->length);
    if (in->magic == CREDIT_MAGIC && p->length == sizeof(struct credits)) hear_credits((const struct credits *)in);
    if (in->magic == FOES_MAGIC && p->length == sizeof(struct foes_packet)) {
      const s32 n = sender(in);
      if (n >= 0) foes_hear((u32)n, &((const struct foes_packet *)in)->said);
    }
  }
}

/* --- The page. --- */

enum { SHUT, REWARDS, HUNT, TOWN }; /* where it's open */
static u8 open;
static u8 want;      /* the START menu's entry, until the menu is gone */
static u8 swallow;   /* keep the buttons from the game until they're all up */
static u16 held, pressed;
static u32 drawn_at; /* when it was last drawn, and the reward screen's menu */
static u32 menu_at;
static u32 struck;   /* blows taken when it opened */

/* How a row's value is written. */
enum { COUNT, SHARE, A_MINUTE, AVERAGE, OF_HITS, CLOCK, METRES };
#define HUNTER_ONLY 1 /* nothing to say of a Comrade */
#define BEST 2        /* the most of it is worth pointing out */
struct row {
  const char *name;
  u8 stat, kind, flags;
};

static const struct row attack_rows[] = {
    {"Damage dealt", S_DAMAGE, COUNT, BEST},
    {"Share of the damage", S_DAMAGE, SHARE, 0},
    {"Damage a minute", S_DAMAGE, A_MINUTE, BEST},
    {"Elemental damage", S_ELEMENT, COUNT, BEST},
    {"Bombs and shells", S_FIXED, COUNT, BEST},
    {"Hits landed", S_HITS, COUNT, BEST},
    {"Average hit", S_DAMAGE, AVERAGE, BEST},
    {"Biggest hit", S_BEST, COUNT, BEST},
    {"Critical hits", S_CRITS, OF_HITS, HUNTER_ONLY | BEST},
    {"Negative hits", S_NEGATIVE, OF_HITS, HUNTER_ONLY},
    {"Weak point hits", S_WEAK, OF_HITS, HUNTER_ONLY | BEST},
};
static const struct row effect_rows[] = {
    {"KO", S_KO, COUNT, BEST},
    {"Poison", S_POISON, COUNT, BEST},
    {"Paralysis", S_PARALYSIS, COUNT, BEST},
    {"Sleep", S_SLEEP, COUNT, BEST},
    {"Finishing blows", S_LARGE_SLAIN, COUNT, BEST},
    {"Small monsters slain", S_SMALL_SLAIN, COUNT, BEST},
    {"Damage to small ones", S_SMALL, COUNT, BEST},
};
static const struct row defense_rows[] = {
    {"Damage taken", S_TAKEN, COUNT, 0},
    {"Times hit", S_STRUCK, COUNT, 0},
    {"Hardest hit taken", S_HARDEST, COUNT, 0},
    {"Health recovered", S_HEALED, COUNT, BEST},
    {"Closest call", S_LOWEST, COUNT, 0},
    {"Longest without a hit", S_UNHURT, CLOCK, BEST},
    {"Evades", S_EVADES, COUNT, HUNTER_ONLY | BEST},
    {"Faints", S_FAINTS, COUNT, 0},
};
static const struct row field_rows[] = {
    {"Carves", S_CARVES, COUNT, HUNTER_ONLY | BEST},
    {"Gathers", S_GATHERS, COUNT, HUNTER_ONLY | BEST},
    {"Drinks", S_DRINKS, COUNT, HUNTER_ONLY | BEST},
    {"Food eaten", S_MEALS, COUNT, HUNTER_ONLY | BEST},
    {"Times sharpened", S_SHARPENS, COUNT, HUNTER_ONLY | BEST},
    {"Distance covered", S_DISTANCE, METRES, BEST},
    {"Area changes", S_AREAS, COUNT, BEST},
    {"Time in combat", S_COMBAT, CLOCK, BEST},
};

static const struct {
  const char *name;
  const struct row *rows;
  u32 count;
} tabs[] = {
    {"Attack", attack_rows, sizeof attack_rows / sizeof *attack_rows},
    {"Effects", effect_rows, sizeof effect_rows / sizeof *effect_rows},
    {"Defense", defense_rows, sizeof defense_rows / sizeof *defense_rows},
    {"Field", field_rows, sizeof field_rows / sizeof *field_rows},
    {"Quest", 0, 0},
    {"Monsters", 0, 0}, /* only every hunt's */
};
#define TABS (sizeof tabs / sizeof *tabs)
#define MONSTERS_TAB (TABS - 1)

/* Okabe and Ito's, as the pact vote's (pact-window.c): far apart with any colour blindness. */
static const u32 colours[COLUMNS] = {0x56b4e9, 0xf0e442, 0xd55e00, 0x009e73};

#define SCREEN_W 480
#define SCREEN_H 272
#define IN 16           /* the page's inner edges */
#define TAB_Y 14
#define TABS_X (IN + 26)
#define TABS_W 400      /* shared out between them, with a gap after each */
#define TAB_GAP 4
#define HEAD_Y 37
#define ROW_Y 55
#define BARE_Y 41       /* the first row without the names over it */
#define ROW_H 15
#define COLUMN_X 164
#define COLUMN_W 75
#define FACT_X (COLUMN_X + 2 * COLUMN_W) /* where a lone column's numbers end */
#define ALL_X (COLUMN_X + COLUMN_W + 60) /* where the columns of every hunt's numbers end, and how far apart */
#define ALL_W 120
#define BAR_Y 227
#define FOOT_Y 246
#define SMALL 12
#define SMALL_W 6       /* half a glyph: a Latin letter's width */
#define C_WHITE 0
#define C_YELLOW 5
#define C_GREY 9

static void fill(u8 *q, s32 x, s32 y, s32 w, s32 h, u32 rgb, u32 alpha) {
  if (w <= 0 || h <= 0) return;
  rf_call9(rf_fill, (u32)q, (u32)x, (u32)y, (u32)w, (u32)h, rgb >> 16, rgb >> 8 & 0xff, rgb & 0xff, alpha);
}

static char line[64];
static u32 used, wide; /* bytes, and half glyphs */

static void letter(u32 c) {
  if (used + 4 > sizeof line) return;
  if (c < 0x80) {
    line[used++] = (char)c;
  } else if (c < 0x800) {
    line[used++] = (char)(0xc0 | c >> 6);
    line[used++] = (char)(0x80 | (c & 0x3f));
  } else {
    line[used++] = (char)(0xe0 | c >> 12);
    line[used++] = (char)(0x80 | (c >> 6 & 0x3f));
    line[used++] = (char)(0x80 | (c & 0x3f));
  }
  wide += c < 0x80 ? 1 : 2;
  line[used] = 0;
}
static void put(const char *s) {
  /* UTF-8 as it is, whole characters: letter() takes a code, not a byte. */
  while (*s) {
    const u8 c = (u8)*s;
    u32 bytes = c < 0x80 ? 1 : c < 0xe0 ? 2 : 3;
    if (used + bytes >= sizeof line) break;
    wide += bytes < 3 ? 1 : 2;
    while (bytes-- && *s) line[used++] = *s++;
  }
  line[used] = 0;
}
static void number(u32 n) {
  char digits[11];
  *rf_number(digits, n) = 0;
  put(digits);
}
static void clock(u32 ticks) {
  const u32 s = ticks / SECOND;
  if (s >= 3600) {
    number(s / 3600);
    put(s / 60 % 60 < 10 ? ":0" : ":");
  }
  number(s / 60 % 60);
  put(s % 60 < 10 ? ":0" : ":");
  number(s % 60);
}
/* Prints the line and empties it: from x, or ending at it. */
static void print(s32 x, s32 y, u32 colour) {
  u8 *printer = *rf_printer;
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = SMALL;
  printer[PRINTER_COLOUR] = (u8)colour;
  rf_call8(rf_print, (u32)printer, (u32)x, (u32)y, (u32) "%s", (u32)line, 0, 0, 0);
  used = wide = 0;
  line[0] = 0;
}
static void print_to(s32 x, s32 y, u32 colour) { print(x - (s32)wide * SMALL_W, y, colour); }

/* A hunter's name, cut to its column; without the text codes' '~'. */
#define NAME_WIDE 10
static void put_name(const u16 *name) {
  for (u32 k = 0; k < NAME && name[k]; k++) {
    if (wide + (name[k] < 0x80 ? 1 : 2) > NAME_WIDE) break;
    if (name[k] >= 0x20 && name[k] != '~') letter(name[k]);
  }
}
/* A Comrade's: the save's for the first, and the second's kept one (two-comrades.c), if it's sure. */
#define COMRADE_NAME 20
static void put_comrade(u32 nth) {
  const u8 *first = save + SAVE_COMRADE_NAME, *name = first;
  const struct rf_save_data *data = rf_save_data();
  if (nth) {
    name = 0;
    for (u32 k = 0; data && k < sizeof data->comrade_names / sizeof *data->comrade_names; k++) {
      const u8 *kept = data->comrade_names[k];
      if (!kept[0] || rf_same(kept, first, COMRADE_NAME - 1)) continue;
      if (name) {
        name = 0;
        break;
      }
      name = kept;
    }
  }
  if (!name || !name[0]) {
    put("Comrade");
    return;
  }
  char shown[COMRADE_NAME + 4];
  u32 n = 0;
  for (u32 k = 0; k < COMRADE_NAME - 1 && name[k]; k++) {
    if (name[k] >= 0x20 && name[k] != '~') shown[n++] = (char)name[k];
  }
  rf_fit(shown, shown + n, NAME_WIDE);
  put(shown);
}

/*
 * What the page shows: the quest's columns, or in the town every hunt kept,
 * a column for all of them and one for a weapon class or the lent gear.
 */
static struct column sums[2];
static u8 all;       /* it's every hunt's */
static u8 of_class;  /* the second column's: a weapon class, or LENT_GEAR */

static const char *const class_names[LENT_GEAR + 1] = {
    "Great Sword", "Hvy Bowgun", "Hammer", "Lance",     "Sword & Sh.", "Lt Bowgun",
    "Dual Blades", "Long Sword", "Hunt. Horn", "Gunlance", "Bow",
    [LENT_GEAR] = "Lent gear",
};

/*
 * The Monsters tab: the large ones hunted, the most first, a page at a time.
 * rf_stats_names has MONSTER_NAME bytes an emID, empty for what isn't one
 * (src/patches/hunt-stats.ts): the game's species table isn't in the town.
 */
extern const char rf_stats_names[];
#define MONSTER_NAME 24
#define MONSTER_ROWS 12
static u8 hunted[EM_SPECIES];
static u32 kinds, monster_page;

static u32 hunts_of(u32 em) { return (u32)rf_hunts_monster(em)->slain + rf_hunts_monster(em)->captured; }

static void list_monsters(void) {
  kinds = monster_page = 0;
  for (u32 em = 1; em < EM_SPECIES; em++) {
    const u32 n = hunts_of(em);
    if (!n || !rf_stats_names[em * MONSTER_NAME]) continue;
    u32 at = kinds++;
    for (; at && hunts_of(hunted[at - 1]) < n; at--) hunted[at] = hunted[at - 1];
    hunted[at] = (u8)em;
  }
}
static u32 monster_pages(void) { return kinds ? (kinds + MONSTER_ROWS - 1) / MONSTER_ROWS : 1; }

static u32 tabs_shown(void) { return all ? TABS : TABS - 1; }

static void add_hunts(struct column *to, const struct hunt_class *c) {
  to->live = 1;
  rf_hunts_merge(to->v, c->v);
  u32 *sum = (u32 *)&to->sums;
  const u32 *from = (const u32 *)&c->sums;
  for (u32 n = 0; n < sizeof c->sums / 4; n++) rf_hunts_sum(&sum[n], from[n]);
}

static void show_hunts(int every) {
  all = (u8)every;
  if (tab >= tabs_shown()) tab = 0;
  if (!every) return;
  rf_zero(sums, sizeof sums);
  for (u32 c = 0; c < WEAPON_CLASSES; c++) add_hunts(&sums[0], rf_hunts_class(c));
  add_hunts(&sums[1], rf_hunts_class(of_class));
}

/* a * b / c, rounded down, where a * b may not fit (no 64-bit divide in the blob). */
static u32 scale(u32 a, u32 b, u32 c) {
  while (a > 0xffffffffu / b) a >>= 1, c >>= 1;
  return c ? a * b / c : 0;
}

#define NOTHING 0xffffffff
/* n * times / of, or NOTHING of nothing. */
static u32 per(u32 n, u32 times, u32 of) { return of ? scale(n, times, of) : NOTHING; }

static u32 value(const struct row *r, const struct column *c) {
  const u32 *v = c->v, n = v[r->stat];
  if (c->comrade && (r->flags & HUNTER_ONLY)) return NOTHING;
  switch (r->kind) {
    case SHARE: return per(n, 100, all ? c->sums.party_damage : party(S_DAMAGE));
    case A_MINUTE: return per(n, MINUTE, v[S_TIME]);
    case AVERAGE: return per(n, 1, v[S_HITS]);
    case OF_HITS: return per(n, 100, v[S_ROLLED]);
    case METRES: return n / METRE;
    default: return r->stat == S_LOWEST && !n ? NOTHING : n;
  }
}

static void put_value(const struct row *r, u32 n) {
  if (n == NOTHING) {
    put("-");
    return;
  }
  if (r->kind == CLOCK) clock(n);
  else number(n);
  if (r->kind == SHARE || r->kind == OF_HITS) put("%");
  if (r->kind == METRES) put("m");
}

static void stripe(u8 *q, s32 y) { fill(q, IN, y - 1, SCREEN_W - 2 * IN, ROW_H, 0xffffff, 0x10); }

/* Row r's stripe and name, the first row being at `top`: where it is. */
static s32 row_name(u8 *q, s32 y, u32 r, const char *name) {
  if (r & 1) stripe(q, y);
  put(name);
  print(IN + 4, y, C_WHITE);
  return y;
}

/* The line put already, over the columns, after a square of its colour. */
#define KEY_W 9
static void key(u8 *q, s32 x, u32 colour) {
  fill(q, x, HEAD_Y + 3, 6, 6, colour, 0xff);
  print(x + KEY_W, HEAD_Y, C_WHITE);
}

/* The line under the columns' names. */
static void rule(u8 *q) { fill(q, IN, HEAD_Y + 15, SCREEN_W - 2 * IN, 1, 0xffffff, 0x60); }

/* The names over every hunt's columns. */
static void hunts_heads(u8 *q) {
  put("All weapons");
  print_to(ALL_X, HEAD_Y, C_WHITE);
  put(class_names[of_class]);
  print_to(ALL_X + ALL_W, HEAD_Y, C_YELLOW);
  rule(q);
}

static void hunters_heads(u8 *q, const u32 *shown, u32 n) {
  u32 comrades = 0;
  for (u32 i = 0; i < n; i++) {
    const struct column *c = &columns[shown[i]];
    const s32 right = COLUMN_X + (s32)(i + 1) * COLUMN_W;
    if (c->comrade) put_comrade(comrades++);
    else put_name(c->name);
    key(q, right - (s32)wide * SMALL_W - KEY_W, colours[shown[i]]);
  }
  rule(q);
}

static void draw_table(u8 *q) {
  const struct column *view = all ? sums : columns;
  const u32 views = all ? 2 : COLUMNS;
  u32 shown[COLUMNS], n = 0;
  for (u32 k = 0; k < views; k++) {
    if (view[k].live) shown[n++] = k;
  }
  /* Alone, the one column needs no name; its numbers line up with the quest's tab. */
  const int alone = n < 2;
  const s32 top_y = alone ? BARE_Y : ROW_Y, first = alone ? FACT_X : all ? ALL_X : COLUMN_X + COLUMN_W,
            step = all ? ALL_W : COLUMN_W;
  if (all) hunts_heads(q);
  else if (!alone) hunters_heads(q, shown, n);
  for (u32 r = 0; r < tabs[tab].count; r++) {
    const struct row *row = &tabs[tab].rows[r];
    const s32 y = row_name(q, top_y + (s32)r * ROW_H, r, row->name);
    /* The most, if someone's is and there's anyone to beat. */
    u32 top = 0, ties = 0;
    for (u32 i = 0; i < n; i++) {
      const u32 v = value(row, &view[shown[i]]);
      if (v == NOTHING || v < top) continue;
      ties = v == top ? ties + 1 : 1;
      top = v;
    }
    for (u32 i = 0; i < n; i++) {
      const u32 v = value(row, &view[shown[i]]);
      const int best = n > 1 && !all && (row->flags & BEST) && ties == 1 && top && v == top;
      put_value(row, v);
      print_to(first + (s32)i * step, y, best ? C_YELLOW : v == NOTHING ? C_GREY : C_WHITE);
    }
  }
  /* Whose the damage was, as a bar. */
  const u32 total = party(S_DAMAGE);
  if (all || tab || !total || alone) return;
  const s32 length = SCREEN_W - 2 * IN;
  s32 x = IN;
  u32 so_far = 0;
  for (u32 i = 0; i < n; i++) {
    so_far += columns[shown[i]].v[S_DAMAGE];
    const s32 end = IN + (s32)scale(so_far, (u32)length, total);
    fill(q, x, BAR_Y, end - x, 7, colours[shown[i]], 0xff);
    x = end;
  }
}

#define BARS_X 148
#define BARS_W 210
#define SLAIN_COLOUR colours[0]
#define CAPTURED_COLOUR colours[1]
/* How long n of a bar is: one is seen however many the most is. */
static s32 part(u32 n, u32 most_hunted) {
  const s32 w = (s32)scale(n, BARS_W, most_hunted);
  return n && w < 2 ? 2 : w;
}

static void draw_monsters(u8 *q) {
  if (!kinds) {
    put("No large monsters hunted yet");
    print(IN + 4, BARE_Y, C_WHITE);
    return;
  }
  put("Slain");
  key(q, BARS_X, SLAIN_COLOUR);
  put("Captured");
  key(q, BARS_X + 60, CAPTURED_COLOUR);
  put("Fastest hunt");
  print_to(SCREEN_W - IN - 4, HEAD_Y, C_WHITE);
  rule(q);
  const u32 most_hunted = hunts_of(hunted[0]), first = monster_page * MONSTER_ROWS;
  for (u32 r = 0; r < MONSTER_ROWS && first + r < kinds; r++) {
    const u32 em = hunted[first + r];
    const struct hunt_monster *m = rf_hunts_monster(em);
    const s32 y = row_name(q, ROW_Y + (s32)r * ROW_H, r, &rf_stats_names[em * MONSTER_NAME]);
    const s32 slain = part(m->slain, most_hunted), captured = part(m->captured, most_hunted);
    fill(q, BARS_X, y + 2, slain, 8, SLAIN_COLOUR, 0xff);
    fill(q, BARS_X + slain, y + 2, captured, 8, CAPTURED_COLOUR, 0xff);
    number(hunts_of(em));
    print(BARS_X + slain + captured + 5, y, C_WHITE);
    if (m->fastest) clock(m->fastest * SECOND);
    else put("-");
    print_to(SCREEN_W - IN - 4, y, m->fastest ? C_WHITE : C_GREY);
  }
}

/* A row of the quest's tab: the value put already, and its name. */
static void fact(u8 *q, u32 k, const char *name) {
  const s32 y = BARE_Y + (s32)k * ROW_H;
  if (k & 1) stripe(q, y);
  print_to(FACT_X, y, C_YELLOW);
  put(name);
  print(IN + 4, y, C_WHITE);
}

/* The Quest tab's rows in the view of every hunt. */
enum { HUNTS, CLEARED, FAILED, LEFT, RATE, TIME, MEAN, SLAIN, CAPTURED, ELITES, PARTS, SMALL_ONES, EARNED, FACTS };
#define FACT_H 14 /* a pixel closer than ROW_H: all of them fit over the hints */
static const char *const fact_names[FACTS] = {
    "Hunts",         "Cleared",    "Failed",        "Abandoned",         "Clear rate", "Time on quests", "Average time",
    "Large monsters slain", "Monsters captured", "Dire monsters hunted", "Parts broken",
    "Small monsters slain", "Rewards",
};

static void draw_hunts(u8 *q) {
  hunts_heads(q);
  u32 r = 0;
  for (u32 f = 0; f < FACTS; f++) {
    if (f == ELITES && !rf_elite_is) continue;
    const s32 y = row_name(q, ROW_Y + (s32)r * FACT_H, r, fact_names[f]);
    r++;
    for (u32 k = 0; k < 2; k++) {
      const struct hunt_sums *c = &sums[k].sums;
      const u32 time = sums[k].v[S_TIME];
      switch (f) {
        case HUNTS: number(c->hunts); break;
        case CLEARED: number(c->cleared); break;
        case FAILED: number(c->failed); break;
        case LEFT: number(c->hunts - c->cleared - c->failed); break;
        case RATE:
          if (c->hunts) number(scale(c->cleared, 100, c->hunts)), put("%");
          else put("-");
          break;
        case TIME: clock(time); break;
        case MEAN:
          if (c->hunts) clock(time / c->hunts);
          else put("-");
          break;
        case SLAIN: number(c->slain); break;
        case CAPTURED: number(c->captured); break;
        case ELITES: number(sums[k].v[S_ELITES]); break;
        case PARTS: number(c->parts); break;
        case SMALL_ONES: number(c->small); break;
        case EARNED: number(c->zenny), put("z"); break;
      }
      print_to(ALL_X + (s32)k * ALL_W, y, C_WHITE);
    }
  }
}

static void draw_quest(u8 *q) {
  u32 k = 0;
  if (quest.endless) put("-");
  else clock(quest.start > quest.left ? (u32)(quest.start - quest.left) : 0);
  fact(q, k++, "Time taken");
  if (quest.endless) put("-");
  else clock(quest.left > 0 ? (u32)quest.left : 0);
  fact(q, k++, "Time left");
  number(quest.slain);
  fact(q, k++, "Large monsters slain");
  number(quest.captured);
  fact(q, k++, "Monsters captured");
  if (rf_elite_is) {
    number(columns[own()].v[S_ELITES]);
    fact(q, k++, "Dire monsters hunted");
  }
  number(quest.parts);
  fact(q, k++, "Parts broken");
  number(quest.small);
  fact(q, k++, "Small monsters slain");
  number(party(S_DAMAGE));
  fact(q, k++, "Damage, everyone's");
  number(party(S_TAKEN));
  fact(q, k++, "Damage taken, everyone's");
  number(party(S_FAINTS));
  fact(q, k++, "Faints, everyone's");
  number(quest.zenny > 0 ? (u32)quest.zenny : 0);
  put("z");
  fact(q, k++, "Reward");
}

/* Draws in a window of ours over everything, and `done` puts the printer and layers back. Never nested. */
static struct {
  u8 glyph_w, glyph_h, colour, text_layer, hud_layer;
} before;
static void begin(u8 *q, u8 *printer) {
  before.glyph_w = printer[PRINTER_GLYPH_W], before.glyph_h = printer[PRINTER_GLYPH_H];
  before.colour = printer[PRINTER_COLOUR];
  before.text_layer = printer[PRINTER_LAYER], before.hud_layer = q[HUD_LAYER];
  q[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
}
static void window(u8 *q, const rf_rect *box, const char *title) {
  rf_draw_window(q, box, title, 0xff);
}
static void done(u8 *q, u8 *printer) {
  printer[PRINTER_GLYPH_W] = before.glyph_w, printer[PRINTER_GLYPH_H] = before.glyph_h;
  printer[PRINTER_COLOUR] = before.colour;
  printer[PRINTER_LAYER] = before.text_layer, q[HUD_LAYER] = before.hud_layer;
}

/* From one of n to the one before it or after it, round the ends. */
static u32 turn(u32 at, u32 n, u32 back, u32 on) { return (at + (back ? n - 1 : 0) + (on ? 1 : 0)) % n; }

/* One frame of it, and the buttons since the last: its tabs, and closed with confirm, back, START or SELECT. */
static void page(u8 *q, u32 where) {
  u8 *printer = *rf_printer;
  if (!printer || open != where) return;
  drawn_at = frames;
  const u32 now = pressed;
  pressed = 0;
  if (now & (rf_confirm_button() | rf_back_button() | RF_BUTTON_START | RF_BUTTON_SELECT)) {
    open = SHUT;
    return;
  }
  tab = turn(tab, tabs_shown(), now & (RF_BUTTON_L | RF_BUTTON_LEFT), now & (RF_BUTTON_R | RF_BUTTON_RIGHT));

  if (where == TOWN) {
    /* △ to the hunts kept and back (they're all there is until a quest is done), up and down a class or a page. */
    if ((now & RF_BUTTON_TRIANGLE) && ready) show_hunts(!all);
    if (tab == MONSTERS_TAB) {
      monster_page = turn(monster_page, monster_pages(), now & RF_BUTTON_UP, now & RF_BUTTON_DOWN);
    } else if (all && (now & (RF_BUTTON_UP | RF_BUTTON_DOWN))) {
      of_class = (u8)turn(of_class, LENT_GEAR + 1, now & RF_BUTTON_UP, now & RF_BUTTON_DOWN);
      show_hunts(1);
    }
  }

  if (rf_ratio_middle) rf_ratio_middle();
  begin(q, printer);
  fill(q, 0, 0, SCREEN_W, SCREEN_H, 0x14100c, 0xd0);
  static const rf_rect box = {4, 4, SCREEN_W - 8, SCREEN_H - 8, 14, 14, 0, 0, IN, 12, 16, {0}};
  window(q, &box, "");
  const s32 step = TABS_W / (s32)tabs_shown(), tab_w = step - TAB_GAP;
  for (u32 k = 0; k < tabs_shown(); k++) {
    const s32 x = TABS_X + (s32)k * step;
    const int on = k == tab;
    put(tabs[k].name);
    const s32 under = (s32)wide * SMALL_W + 8;
    if (on) fill(q, x + (tab_w - under) / 2, TAB_Y + 15, under, 2, 0xf0d040, 0xff);
    print(x + (tab_w - (s32)wide * SMALL_W) / 2, TAB_Y + 2, on ? C_YELLOW : C_WHITE);
  }
  put("~B04");
  print(IN, TAB_Y + 2, C_WHITE);
  put("~B05");
  print(TABS_X + TABS_W + 2, TAB_Y + 2, C_WHITE);
  if (tabs[tab].rows) draw_table(q);
  else if (tab == MONSTERS_TAB) draw_monsters(q);
  else if (all) draw_hunts(q);
  else draw_quest(q);
  /* The reward screen's own clock, which runs on under the page. */
  if (where == REWARDS && !quest.endless) {
    const s32 left = *(const s32 *)(q + HUD_REWARD_TIME);
    put("Time left ");
    clock(left > 0 ? (u32)left : 0);
    print(IN + 4, FOOT_Y, C_WHITE);
  }
  printer[PRINTER_COLOUR] = C_WHITE;
  /* The buttons, bottom right: △ last, and what the D-pad turns before it. */
  u32 right = SCREEN_W - IN - 4;
  if (where == TOWN && ready) {
    const char *const other = all ? "Last hunt" : "All hunts";
    right -= rf_columns(other) * 7 + RF_HINT_TEXT_X;
    rf_button_hint(printer, right, FOOT_Y - 2, "~B02", RF_HINT_TEXT_X, other);
    right -= 14;
  }
  if (tab == MONSTERS_TAB) {
    if (monster_pages() > 1) {
      put("Page ");
      number(monster_page + 1);
      put("/");
      number(monster_pages());
      rf_button_hint(printer, right - rf_columns(line) * 7 - 20, FOOT_Y - 2, "~B09", 20, line);
      used = wide = 0;
    }
  } else if (all) {
    rf_button_hint(printer, right - rf_columns("Weapon") * 7 - 20, FOOT_Y - 2, "~B09", 20, "Weapon");
  }
  if (rf_ratio_middle_done) rf_ratio_middle_done();
  done(q, printer);
}

static void show(u32 where) {
  open = (u8)where;
  if (where != TOWN) {
    show_hunts(0);
  } else {
    /* The last quest's weapon, or the one most hunted with. */
    of_class = 0;
    for (u32 c = 1; c < WEAPON_CLASSES; c++) {
      if (rf_hunts_class(c)->sums.hunts > rf_hunts_class(of_class)->sums.hunts) of_class = (u8)c;
    }
    if (quest.counted && quest.weapon_class < WEAPON_CLASSES) of_class = quest.weapon_class;
    show_hunts(!ready);
    list_monsters();
  }
  swallow = 1;
  pressed = 0;
  drawn_at = frames;
  struck = columns[own()].v[S_STRUCK];
}

/* The reward screen's menu says how to open it, in a box of its own under the time left. */
#define HINT_Y 134
static void reward_hint(u8 *q) {
  u8 *printer = *rf_printer;
  if (!printer) return;
  static const rf_rect box = {8, HINT_Y, 148, 26, 14, 14, 0, 0, 14, HINT_Y + 6, 16, {0}};
  begin(q, printer);
  window(q, &box, "");
  printer[PRINTER_COLOUR] = C_WHITE;
  rf_button_hint(printer, 14, HINT_Y + 5, "~B07", RF_HINT_TEXT_X_SELECT, "Statistics");
  done(q, printer);
}

/* Hook 8: the carve's and gather's rolls and the evade's code counted, and the page over the reward screen and the town. */
static void calls(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  const u32 game = (u32)m->game;
  if (game == (u32)rf_stats_evade) {
    /* Everyone's evades online run here; only the local hunter's count. */
    if (!fresh && m->args[0] == *(const u32 *)(hud + HUD_HUNTER)) columns[own()].v[S_EVADES]++;
    return;
  }
  if (game == (u32)rf_stats_carve || game == (u32)rf_stats_gather) {
    if (!fresh) columns[own()].v[game == (u32)rf_stats_carve ? S_CARVES : S_GATHERS]++;
    return;
  }
  if (game == (u32)rf_stats_save_copy) {
    if (m->args[2] != SAVE_FILE_BYTES) return;
    keep();
    rf_hunts_saving();
    return;
  }
  const int rewards = game == (u32)rf_stats_reward_draw;
  if (!rewards && game != (u32)rf_stats_town_draw) return;
  if (!m->handled) {
    m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
    m->handled = 1;
  }
  u8 *q = (u8 *)m->args[0];
  if (!rewards) {
    const u8 *pad = *rf_pad;
    if (want && pad && !pad[PAD_LOCK]) show(TOWN);
    want = 0;
    page(q, TOWN);
    return;
  }
  if (fresh) return;
  if (q[HUD_STATE] == 0 && !q[HUD_COMRADE]) {
    menu_at = frames;
    if (!open) reward_hint(q);
  }
  page(q, REWARDS);
}

/* The quest's HUD (hook 1): the START menu's, so far. */
static void draw(u8 *q) {
  if (want && !fresh) show(HUNT);
  want = 0;
  if (open != HUNT) return;
  /* A blow closes it: the hunter needs the controls. */
  if (columns[own()].v[S_STRUCK] != struck) open = SHUT;
  page(q, HUNT);
}

static void lock(int on) { lock_pad(*rf_pad, on); }

#define CTRL_STICK 8 /* u8 x, y: 0x80 in the middle */

static void pad(u8 *ctrl) {
  const int town = !rf_game_task_loaded();
  frames++;
  if (town) {
    keep();
    fresh = 1;
    hud = 0;
  }
  if (rf_stats_sync_on) net();
  rf_hunts_frame();
  if (!ctrl) return;
  u32 *buttons = (u32 *)(ctrl + CTRL_BUTTONS);
  const u16 now = (u16)*buttons, new = now & ~held;
  held = now;
  /* The screen under it stopped being drawn. */
  if (open && frames - drawn_at > 2) open = SHUT;
  if (!open && (new & RF_BUTTON_SELECT) && frames - menu_at <= 2 && menu_at) show(REWARDS);
  else if (open) pressed |= new;
  if (!open && !now) swallow = 0;
  lock(swallow && town);
  if (!swallow) return;
  *buttons &= ~0xffffu;
  ctrl[CTRL_STICK] = ctrl[CTRL_STICK + 1] = 0x80;
}

static void run(void) { want = 1; }
static const struct rf_entry quest_entry = {
    "Hunt Statistics",
    "Damage, hits and more, so far.\nTime doesn't stop.",
    run,
};
static const struct rf_entry village_entry = {
    "Hunt Statistics",
    "Damage, hits and more, on the last\nquest and on all of them.",
    run,
};

/* Before every feature that reads the pad, the menus' calls and the gathering points. */
void rf_hunt_stats_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  rf_hunts_load(s);
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_REWARDS, rewards);
  rf_on(RF_HOOK_PAD, pad);
  rf_on(RF_HOOK_MENU, calls);
  rf_on(RF_HOOK_HUD, draw);
}

/* After the menu, which empties its entries. */
void rf_hunt_stats_hits_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  rf_on_hit_taken(hit);
  rf_on_hit_elsewhere(hit_elsewhere);
  if (!rf_add_entry) return;
  rf_add_entry(RF_MENU_QUEST, &quest_entry);
  rf_add_entry(RF_MENU_VILLAGE, &village_entry);
}
