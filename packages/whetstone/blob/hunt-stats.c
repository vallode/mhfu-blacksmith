/*
 * Hunt statistics (quests.huntStats): what each hunter did on the quest, on
 * a page of its own. See src/patches/hunt-stats.ts, which finds the game's
 * addresses below on each disc, and docs/hunt-stats.md, which says what each
 * row counts.
 *
 * Counting. A column a hunter, by their unit's slot: the local hunter's, and
 * offline their Comrades' (slots 1 to 3). Hits are the hit hook's, after
 * every feature that adds to one (rf_hunt_stats_hits_init). Health is
 * compared frame by frame: the game has no event for damage taken, a heal or
 * a faint. Carves, hand gathers and evades are calls of the game's own code
 * for each (hook 8), a pickaxe's or net's gathers what leaves their points,
 * and the rest the hunter's actions as they start. It only reads game state.
 *
 * Online each disc counts its own hunter, and says the running totals once a
 * second on a PDP socket of the blob's own: broadcast, with the quest's ID
 * and the hunter's, which the others find in their players' records. So a
 * hunter without the page is missing from it, and one who leaves keeps the
 * last totals heard.
 *
 * Showing. Over the reward screen, opened by itself as its menu first shows
 * and again with SELECT; and from the START menu, in a quest (so far) and in
 * the village and hall (the last one). The pad hook, registered before the
 * features that read the menus' buttons, keeps every button from the game
 * until the page is closed and they're all up. Nothing stops for it.
 */
#include "rf.h"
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

__attribute__((weak)) void rf_add_entry(u32 menu, const struct rf_entry *entry);
/* damage.c's, where it's linked: the poison, paralysis, sleep and KO a hit builds. */
__attribute__((weak)) void rf_hit_statuses(const struct rf_hit *h, u32 comrade, s32 *built);

#define COLUMNS 4
#define NAME 8        /* UTF-16 characters */
#define SECOND 30     /* quest frames, and the quest clock's ticks */
#define MINUTE (60 * SECOND)

/* --- What's counted. Sent between discs in this order: add at the end, and change the magic. --- */

enum {
  S_DAMAGE,
  S_ELEMENT,
  S_SMALL,      /* damage to small monsters */
  S_FIXED,      /* bombs and shells */
  S_HITS,
  S_ROLLED,     /* hits that can be critical or on a weak point: not fixed ones */
  S_BEST,
  S_CRITS,
  S_NEGATIVE,
  S_WEAK,
  S_POISON,     /* these four in rf_hit_statuses' order */
  S_PARALYSIS,
  S_SLEEP,
  S_KO,
  S_LARGE_SLAIN, /* finishing blows */
  S_SMALL_SLAIN,
  S_TAKEN,
  S_STRUCK,
  S_HARDEST,
  S_HEALED,
  S_LOWEST,     /* the least health survived, or 0 before any was lost */
  S_FAINTS,
  S_EVADES,
  S_UNHURT,     /* frames, the longest without losing health to a blow */
  S_CARVES,
  S_GATHERS,
  S_DRINKS,
  S_MEALS,
  S_SHARPENS,
  S_DISTANCE,   /* world units */
  S_AREAS,
  S_COMBAT,     /* frames */
  S_TIME,       /* frames on the quest, while it was under way */
  STATS
};

struct column {
  u8 live, comrade;
  u16 name[NAME];
  u32 v[STATS];
};
static struct column columns[COLUMNS];

/* What a column's frame-by-frame counting remembers. */
struct watch {
  s32 health;    /* last frame's, or -1 to start over */
  u32 settle;    /* frames until changes count: as a quest starts and after a faint */
  u32 unhurt;
  u32 fighting;  /* frames the last blow still counts as combat for */
  s32 x, z;
  u16 area;
};
static struct watch watches[COLUMNS];
static u8 last_group, last_action; /* the local hunter's, last frame */

/* The quest's own, for its tab. */
static struct {
  s32 start, left;
  u32 slain, captured, small, parts;
  s32 zenny;
  u16 id;
  u8 endless;
} quest;

#define HUD_REWARD_TIME 0x1214 /* s32: the reward screen's frames left */
#define SETTLE (2 * SECOND)
#define BLOW 3          /* health lost in a frame that's surely a blow, not poison or the heat */
#define HUNTER_BLOW 0x3b8 /* s16: what the last blow took, kept until the next */
#define COMBAT (10 * SECOND)
#define JUMP 400        /* world units a frame: an area change, not steps */
#define TYPE_COMRADE 12
#define UNIT_KIND 0x1e9 /* u8: 0 for a hunter or Comrade, else a monster */
#define QUEST_IDS 0x64  /* u16 in the quest file's header: its ID */

static u8 *save;
static u8 *hud;        /* the quest's, while one's under way: set whenever `fresh` isn't */
static u32 frames;     /* the pad hook's count: a frame each, always */
static u8 ready;       /* a quest has been counted since the save loaded */
static u8 fresh = 1;   /* the next quest frame is a new quest's */
static u8 offered;     /* the page has opened by itself over this quest's rewards */

static u32 own(void) { return save[SAVE_HUNTER] < COLUMNS ? save[SAVE_HUNTER] : 0; }

static void zero(void *p, u32 n) {
  for (u8 *b = p; n--; b++) *b = 0;
}

static void restart(void) {
  zero(columns, sizeof columns);
  zero(watches, sizeof watches);
  zero(&quest, sizeof quest);
  last_group = last_action = 0;
  for (u32 k = 0; k < COLUMNS; k++) watches[k].health = -1;
  offered = 0;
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

/* --- Hits (hook 7). --- */

static void hit(u8 *arg) {
  const struct rf_hit *h = (const struct rf_hit *)arg;
  u8 *m = h->monster;
  if (!m || h->damage <= 0 || !m[UNIT_KIND] || m[UNIT_TYPE] == RF_EM_ROCKS) return;
  const s32 health = *(const s16 *)(m + UNIT_HP);
  const s32 at = column_of(h->hunter);
  if (at < 0 || health <= 0 || !h->attack || !h->zone) return;
  u32 *v = columns[at].v;
  const u32 comrade = (u32)at != own();
  const u32 defense = *(const u32 *)(m + MONSTER_DEFENSE);
  const int large = rf_em_is_large(rf_em_chunks, m[UNIT_TYPE]);
  u32 damage = rf_damage_taken((u32)h->damage, defense);
  /* A finishing blow takes what's left. */
  most(&v[S_BEST], damage);
  if (damage >= (u32)health) {
    damage = (u32)health;
    v[large ? S_LARGE_SLAIN : S_SMALL_SLAIN]++;
  }
  v[S_DAMAGE] += damage;
  v[S_HITS]++;
  if (!large) v[S_SMALL] += damage;
  watches[at].fighting = COMBAT;
  const u32 look = rf_hit_look(h, comrade);
  if (look & RF_HIT_FIXED) {
    v[S_FIXED] += damage;
  } else {
    v[S_ROLLED]++;
    if (look & RF_HIT_CRIT) v[S_CRITS]++;
    if (look & RF_HIT_NEGATIVE) v[S_NEGATIVE]++;
    if (look & RF_HIT_WEAK) v[S_WEAK]++;
  }
  s32 element = rf_ftoi(h->element);
  if (element > 0 && element <= h->damage) {
    const u32 e = (u32)rf_ftoi(rf_mul_f(rf_float_n((u32)element), defense));
    v[S_ELEMENT] += e < damage ? e : damage;
  }
  if (rf_hit_statuses) {
    s32 built[4];
    rf_hit_statuses(h, comrade, built);
    for (u32 k = 0; k < 4; k++) {
      if (built[k] > 0) v[S_POISON + k] += (u32)built[k];
    }
  }
}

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

static void health(u32 k, const u8 *u) {
  struct watch *w = &watches[k];
  u32 *v = columns[k].v;
  const s32 now = *(const s16 *)(u + UNIT_HP), before = w->health;
  w->health = now < 0 ? 0 : now;
  if (before < 0) {
    w->settle = SETTLE;
    return;
  }
  /* Down, and what the game gives back for it, isn't a heal; nor is a quest's start. */
  if (now <= 0) {
    w->settle = SETTLE;
    if (!before) return;
    v[S_FAINTS]++;
    take(k, u, (u32)before);
    w->unhurt = 0;
    return;
  }
  if (w->settle) {
    w->settle--;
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
#define NODE_STRIDE 24
#define NODE_END 0xbf800000 /* x == -1.0 */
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
  for (u32 n = 0; node && n < MAX_NODES && *(const u32 *)node != NODE_END; n++, node += NODE_STRIDE) {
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
    const u32 killed = *(const u16 *)(q + QUEST_SLAIN + em * 2);
    const u32 caught = *(const u16 *)(q + QUEST_CAPTURED + em * 2);
    const u32 broken = q[QUEST_BROKEN + em];
    if (!(killed | caught | broken)) continue; /* nearly all: their row of the species table stays unread */
    captured += caught;
    if (rf_em_is_large(rf_em_chunks, em)) slain += killed, parts += bits(broken);
    else if (em != RF_EM_ROCKS) small += killed;
  }
  quest.slain = slain, quest.captured = captured, quest.small = small, quest.parts = parts;
}

static void take_name(u16 *to, const u16 *from) {
  for (u32 k = 0; k < NAME; k++) to[k] = from[k];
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
    quest.start = *(const s32 *)(quest_now + QUEST_TIME);
  }
  const u32 me = own();
  if (!columns[me].live) {
    columns[me].live = 1;
    take_name(columns[me].name, (const u16 *)(save + SAVE_FILE));
  }
  if (state > 1 || rf_paused(save)) return;
  const u32 under_way = state == 0;
  const u8 *header = *(u8 *const *)(quest_now + QUEST_HEADER);
  if (rf_in_ram_words(header)) quest.id = *(const u16 *)(header + QUEST_IDS);
  quest.endless = rf_endless_on && rf_endless_on();
  if (under_way) quest.left = *(const s32 *)(quest_now + QUEST_TIME);
  quest.zenny = *(const s32 *)(quest_now + QUEST_REWARD);
  tally(quest_now);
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

extern const u8 rf_stats_pdp_create[] __attribute__((weak)); /* 0: nothing said or heard */
extern const u8 rf_stats_pdp_delete[];
extern const u8 rf_stats_pdp_send[];
extern const u8 rf_stats_pdp_recv[];
extern const u8 rf_stats_ether[];  /* sceNetGetLocalEtherAddr */
extern u8 *const rf_stats_state[]; /* the network state's global */
extern const u8 rf_stats_link[];   /* the game's net code's state: +0 its phase, +5 how far it's up */
extern const u8 rf_stats_online[]; /* its online word's offset, a number (bit 0 set online) */

#define STATS_PORT 20107 /* hall equipment's is 20106 */
#define STATS_MAGIC 0x31545348 /* 'HST1' */
#define WOULD_BLOCK 0x80410709
#define NET_UP 1
#define NET_PROGRESS 5
#define NET_ALL_UP 4
#define SOCKET_BUFFER 0x1000
#define READS 8
#define MAC_BYTES 6
#define HUNTER_ID 0x81
#define HUNTER_ID_BYTES 8

struct packet {
  u32 magic;
  u16 quest;
  u8 id[HUNTER_ID_BYTES];
  u16 slot; /* the sender's own */
  u16 name[NAME];
  u32 v[STATS];
};

static s32 socket = -1;
static u8 own_mac[MAC_BYTES];

static int same(const u8 *a, const u8 *b, u32 n) {
  while (n && *a == *b) a++, b++, n--;
  return !n;
}

static u32 online(void) {
  const u8 *state = *rf_stats_state;
  return state && (*(const u32 *)(state + (u32)rf_stats_online) & 1) && rf_stats_link[0] == NET_UP &&
         rf_stats_link[NET_PROGRESS] == NET_ALL_UP;
}

static void close_socket(void) {
  if (socket >= 0) ((s32(*)(s32, u32))rf_stats_pdp_delete)(socket, 0);
  socket = -1;
}

static const u8 *record(u32 n) { return save + PLAYERS_FIRST + n * PLAYER_BYTES; }

/* The other hunter on the quest with this ID, the slot they say first: copies of one save share an ID. */
static s32 sender(const struct packet *in) {
  for (u32 k = 0; k < COLUMNS; k++) {
    const u32 n = (in->slot + k) % COLUMNS;
    if (n != own() && record(n)[0] && same(record(n) + HUNTER_ID, in->id, HUNTER_ID_BYTES)) return (s32)n;
  }
  return -1;
}

static void hear(const struct packet *in) {
  if (in->quest != quest.id) return;
  const s32 n = sender(in);
  if (n < 0) return;
  struct column *c = &columns[n];
  c->live = 1;
  c->comrade = 0;
  take_name(c->name, in->name);
  for (u32 k = 0; k < STATS; k++) c->v[k] = in->v[k];
}

/* Once a second on a quest and its reward screen, and everything heard. */
static void net(void) {
  if (!online() || fresh) {
    close_socket();
    return;
  }
  if (socket < 0) {
    if (frames % SECOND) return;
    ((s32(*)(u8 *))rf_stats_ether)(own_mac);
    socket = ((s32(*)(const u8 *, u32, u32, u32))rf_stats_pdp_create)(own_mac, STATS_PORT, SOCKET_BUFFER, 0);
    if (socket < 0) return;
  }
  if (!(frames % SECOND)) {
    static struct packet out; /* static: the pad hook runs on the game's stack */
    static const u8 everyone[MAC_BYTES] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
    const u32 me = own();
    out.magic = STATS_MAGIC;
    out.quest = quest.id;
    for (u32 k = 0; k < HUNTER_ID_BYTES; k++) out.id[k] = record(me)[HUNTER_ID + k];
    out.slot = (u16)me;
    take_name(out.name, columns[me].name);
    for (u32 k = 0; k < STATS; k++) out.v[k] = columns[me].v[k];
    rf_call8(rf_stats_pdp_send, (u32)socket, (u32)everyone, STATS_PORT, (u32)&out, sizeof out, 0, 1, 0);
  }
  static u32 inbox[64]; /* longer than a packet, so a longer one doesn't stick in the queue */
  for (u32 n = 0; n < READS; n++) {
    u8 mac[MAC_BYTES + 2];
    u16 port;
    s32 length = sizeof inbox;
    const u32 r = rf_call8(rf_stats_pdp_recv, (u32)socket, (u32)mac, (u32)&port, (u32)inbox, (u32)&length, 0, 1, 0);
    if (r == WOULD_BLOCK) break;
    if ((s32)r < 0) {
      close_socket();
      break;
    }
    const struct packet *in = (const struct packet *)inbox;
    if (length == sizeof *in && in->magic == STATS_MAGIC && !same(mac, own_mac, MAC_BYTES)) hear(in);
  }
}

/* --- The page. --- */

enum { SHUT, REWARDS, HUNT, TOWN }; /* where it's open */
static u8 open;
static u8 want;      /* the START menu's entry, until the menu is gone */
static u8 swallow;   /* keep the buttons from the game until they're all up */
static u8 locked;    /* the town's pad lock is ours */
static u16 held, pressed;
static u32 drawn_at; /* when it was last drawn, and the reward screen's menu */
static u32 menu_at;
static u32 tab;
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
};
#define TABS (sizeof tabs / sizeof *tabs)

/* Okabe and Ito's, as the pact vote's (pact-window.c): far apart with any colour blindness. */
static const u32 colours[COLUMNS] = {0x56b4e9, 0xf0e442, 0xd55e00, 0x009e73};

#define SCREEN_W 480
#define SCREEN_H 272
#define IN 16           /* the page's inner edges */
#define TAB_Y 32
#define TAB_W 76
#define HEAD_Y 54
#define ROW_Y 72
#define ROW_H 14
#define COLUMN_X 164
#define COLUMN_W 75
#define BAR_Y 232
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
  while (*s) letter((u8)*s++);
}
static void number(u32 n) {
  char digits[11];
  *rf_number(digits, n) = 0;
  put(digits);
}
static void clock(u32 ticks) {
  const u32 s = ticks / SECOND;
  number(s / 60);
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
      if (!kept[0] || same(kept, first, COMRADE_NAME - 1)) continue;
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
  for (u32 k = 0; k < COMRADE_NAME && name[k] && wide < NAME_WIDE; k++) {
    if (name[k] >= 0x20 && name[k] < 0x80 && name[k] != '~') letter(name[k]);
  }
}

static u32 party(u32 stat) {
  u32 n = 0;
  for (u32 k = 0; k < COLUMNS; k++) {
    if (columns[k].live) n += columns[k].v[stat];
  }
  return n;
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
    case SHARE: return per(n, 100, party(S_DAMAGE));
    case A_MINUTE: return per(n, MINUTE, v[S_TIME]);
    case AVERAGE: return per(n, 1, v[S_HITS]);
    case OF_HITS: return per(n, 100, v[S_ROLLED]);
    case METRES: return n / 100;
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

static void draw_table(u8 *q) {
  u32 shown[COLUMNS], n = 0, comrades = 0;
  for (u32 k = 0; k < COLUMNS; k++) {
    if (columns[k].live) shown[n++] = k;
  }
  for (u32 i = 0; i < n; i++) {
    const struct column *c = &columns[shown[i]];
    const s32 right = COLUMN_X + (s32)(i + 1) * COLUMN_W;
    if (c->comrade) put_comrade(comrades++);
    else put_name(c->name);
    fill(q, right - (s32)wide * SMALL_W - 9, HEAD_Y + 3, 6, 6, colours[shown[i]], 0xff);
    print_to(right, HEAD_Y, C_WHITE);
  }
  fill(q, IN, HEAD_Y + 15, SCREEN_W - 2 * IN, 1, 0xffffff, 0x60);
  for (u32 r = 0; r < tabs[tab].count; r++) {
    const struct row *row = &tabs[tab].rows[r];
    const s32 y = ROW_Y + (s32)r * ROW_H;
    if (r & 1) stripe(q, y);
    put(row->name);
    print(IN + 4, y, C_WHITE);
    /* The most, if someone's is and there's anyone to beat. */
    u32 top = 0, ties = 0;
    for (u32 i = 0; i < n; i++) {
      const u32 v = value(row, &columns[shown[i]]);
      if (v == NOTHING || v < top) continue;
      ties = v == top ? ties + 1 : 1;
      top = v;
    }
    for (u32 i = 0; i < n; i++) {
      const u32 v = value(row, &columns[shown[i]]);
      const int best = n > 1 && (row->flags & BEST) && ties == 1 && top && v == top;
      put_value(row, v);
      print_to(COLUMN_X + (s32)(i + 1) * COLUMN_W, y, best ? C_YELLOW : v == NOTHING ? C_GREY : C_WHITE);
    }
  }
  /* Whose the damage was, as a bar. */
  const u32 all = party(S_DAMAGE);
  if (tab || !all || n < 2) return;
  const s32 length = SCREEN_W - 2 * IN;
  s32 x = IN;
  u32 so_far = 0;
  for (u32 i = 0; i < n; i++) {
    so_far += columns[shown[i]].v[S_DAMAGE];
    const s32 end = IN + (s32)scale(so_far, (u32)length, all);
    fill(q, x, BAR_Y, end - x, 7, colours[shown[i]], 0xff);
    x = end;
  }
}

/* A row of the quest's tab: the value put already, and its name. */
static void fact(u8 *q, u32 k, const char *name) {
  const s32 y = ROW_Y - 12 + (s32)k * ROW_H;
  if (k & 1) stripe(q, y);
  print_to(COLUMN_X + 2 * COLUMN_W, y, C_YELLOW);
  put(name);
  print(IN + 4, y, C_WHITE);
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

typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h, colour, style; /* style 0: the item card's (and help's) frame */
  s16 text_x, text_y;
  u8 line_height, pad[3];
} rf_rect;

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
  ((void (*)(u8 *, const rf_rect *, const char *, u32))rf_window)(q, box, title, 0xff);
}
static void done(u8 *q, u8 *printer) {
  printer[PRINTER_GLYPH_W] = before.glyph_w, printer[PRINTER_GLYPH_H] = before.glyph_h;
  printer[PRINTER_COLOUR] = before.colour;
  printer[PRINTER_LAYER] = before.text_layer, q[HUD_LAYER] = before.hud_layer;
}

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
  if (now & (RF_BUTTON_L | RF_BUTTON_LEFT)) tab = (tab + TABS - 1) % TABS;
  if (now & (RF_BUTTON_R | RF_BUTTON_RIGHT)) tab = (tab + 1) % TABS;

  if (rf_ratio_middle) rf_ratio_middle();
  begin(q, printer);
  fill(q, 0, 0, SCREEN_W, SCREEN_H, 0x14100c, 0xd0);
  static const rf_rect box = {4, 4, SCREEN_W - 8, SCREEN_H - 8, 14, 14, 0, 0, IN, 12, 16, {0}};
  window(q, &box, "~C05Hunt Statistics~C00");
  for (u32 k = 0; k < TABS; k++) {
    const s32 x = IN + 26 + (s32)k * (TAB_W + 4);
    const int on = k == tab;
    fill(q, x, TAB_Y, TAB_W, 16, on ? 0xe0a030 : 0xffffff, on ? 0x70 : 0x18);
    put(tabs[k].name);
    print(x + (TAB_W - (s32)wide * SMALL_W) / 2, TAB_Y + 2, on ? C_YELLOW : C_WHITE);
  }
  put("~B04");
  print(IN, TAB_Y + 2, C_WHITE);
  put("~B05");
  print(IN + 26 + (s32)TABS * (TAB_W + 4) + 2, TAB_Y + 2, C_WHITE);
  if (tabs[tab].rows) draw_table(q);
  else draw_quest(q);
  /* The reward screen's own clock, which runs on under the page. */
  if (where == REWARDS && !quest.endless) {
    const s32 left = *(const s32 *)(q + HUD_REWARD_TIME);
    put("Time left ");
    clock(left > 0 ? (u32)left : 0);
    print(IN + 4, FOOT_Y, C_WHITE);
  }
  printer[PRINTER_COLOUR] = C_WHITE;
  rf_button_hint(printer, SCREEN_W - IN - 62, FOOT_Y - 2, rf_confirm_is_cross() ? "~B01" : "~B00", 16, "Close");
  if (rf_ratio_middle_done) rf_ratio_middle_done();
  done(q, printer);
}

static void show(u32 where) {
  open = (u8)where;
  swallow = 1;
  pressed = 0;
  drawn_at = frames;
  struck = columns[own()].v[S_STRUCK];
}

/* The reward screen's menu says how to open it again, in a box of its own under the time left. */
#define HINT_Y 134
static void reward_hint(u8 *q) {
  u8 *printer = *rf_printer;
  if (!printer) return;
  static const rf_rect box = {8, HINT_Y, 148, 26, 14, 14, 0, 0, 14, HINT_Y + 6, 16, {0}};
  begin(q, printer);
  window(q, &box, "");
  printer[PRINTER_COLOUR] = C_WHITE;
  rf_button_hint(printer, 14, HINT_Y + 5, "~B07", RF_HINT_TEXT_X_SELECT, "Hunt Statistics");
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
  const int rewards = game == (u32)rf_stats_reward_draw;
  if (!rewards && game != (u32)rf_stats_town_draw) return;
  if (!m->handled) {
    m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
    m->handled = 1;
  }
  u8 *q = (u8 *)m->args[0];
  if (!rewards) {
    const u8 *pad = *rf_pad;
    if (want && ready && pad && !pad[PAD_LOCK]) show(TOWN);
    want = 0;
    page(q, TOWN);
    return;
  }
  if (fresh) return;
  if (q[HUD_STATE] == 0 && !q[HUD_COMRADE]) {
    menu_at = frames;
    if (!offered) {
      offered = 1;
      tab = 0;
      show(REWARDS);
    }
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

static void lock(int on) {
  u8 *p = *rf_pad;
  if (!p) return;
  if (on && !locked && !p[PAD_LOCK]) {
    p[PAD_LOCK] = 1;
    locked = 1;
  } else if (!on && locked) {
    p[PAD_LOCK] = 0;
    locked = 0;
  }
}

#define CTRL_STICK 8 /* u8 x, y: 0x80 in the middle */

static void pad(u8 *ctrl) {
  const int town = !rf_game_task_loaded();
  frames++;
  if (town) {
    fresh = 1;
    hud = 0;
  }
  if (rf_stats_pdp_create) net();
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
    "Damage, hits and more on the last\nquest.",
    run,
};

/* Before every feature that reads the pad, the menus' calls and the gathering points. */
void rf_hunt_stats_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_PAD, pad);
  rf_on(RF_HOOK_MENU, calls);
  rf_on(RF_HOOK_HUD, draw);
}

/* After every hit callback that adds to a hit's damage, and the menu, which empties its entries. */
void rf_hunt_stats_hits_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  rf_on(RF_HOOK_HIT, hit);
  if (!rf_add_entry) return;
  rf_add_entry(RF_MENU_QUEST, &quest_entry);
  rf_add_entry(RF_MENU_VILLAGE, &village_entry);
}
