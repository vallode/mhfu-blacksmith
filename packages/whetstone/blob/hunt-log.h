/*
 * What's kept of the hunts counted by hunt-stats.c: a record of each, and the
 * hunter's totals. hunt-log.c keeps them in the save, in the three received
 * Guild Card slots before RF_SAVE_MORE (RF_HUNTS_CARD on), and every record in
 * a file beside the save. docs/hunt-stats.md, "All hunts", has the layouts for
 * other programs to read: add to a record and the totals at their ends only. A
 * class and a monster can't grow, as the totals have arrays of them, but a
 * class has room for more counters (STATS_ROOM).
 */
#ifndef RF_HUNT_LOG_H
#define RF_HUNT_LOG_H
#include "rf.h"

/*
 * What's counted a hunter. Sent between discs in this order, and kept in saves and the file by
 * it: add at the end only (other releases take the ones they know).
 */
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
  S_ELITES,     /* elite monsters the party slew or captured */
  STATS
};

#define SECOND 30    /* quest frames, and the quest clock's ticks */
#define METRE 100    /* world units */
#define NAME 8       /* UTF-16 characters of a hunter's */
#define WEAPON_CLASSES 11
#define LENT_GEAR WEAPON_CLASSES /* in a class's place: the hunts with gear the quest lent, also in their weapon's */
#define STATS_ROOM 40 /* counters a class has room for */

/* How a quest ended. */
#define HUNT_CLEARED 1
#define HUNT_FAILED 2    /* out of time, or the party's third faint */
#define HUNT_ABANDONED 3

/* What hunts add up to besides the counters: sums, every one a u32. */
struct hunt_sums {
  u32 hunts, cleared, failed;
  u32 party_damage;  /* everyone's on those hunts, the hunter's own in it */
  u32 slain, captured, parts, small; /* the party's */
  u32 zenny;         /* the rewards of the cleared ones */
};

/* A weapon class's hunts together. */
struct hunt_class {
  u32 v[STATS_ROOM]; /* sums, but S_BEST, S_HARDEST and S_UNHURT the most and S_LOWEST the least */
  struct hunt_sums sums;
};

/* A species', by emID. */
struct hunt_monster {
  u32 damage;          /* the hunter's, to it */
  u16 slain, captured; /* the party's */
  u16 hunts;           /* cleared quests it was slain or captured on, not those it was driven off on */
  u16 fastest;         /* seconds: the fastest of them with no other large monster hunted; 0 for none */
};

/* One hunt: the file's, and the save's last HUNT_LOG of them. */
#define HUNT_MONSTERS 8
#define HUNT_LENT 1 /* the quest lent the gear: the Training School's and the Challenge quests */
/* Its rank, in the two bits from HUNT_RANK_SHIFT: 1 low, 2 high, 3 G; 0 in hunts kept before it was. */
#define HUNT_RANK_SHIFT 1
#define HUNT_RANK(flags) ((flags) >> HUNT_RANK_SHIFT & 3)
/* And its Hunter's Pacts, as rf_pact_record has them; 0 in hunts kept before they were. */
#define HUNT_PACTS 0x7ffffff8
#define HUNT_COUNTS 30
struct hunt_record {
  u32 number;       /* from 1, in order */
  u32 ended;        /* the console's own clock, as seconds since 1970 of its local time; 0 if unknown */
  u32 version;      /* Whetstone's, YYYYMMDD */
  u16 quest;
  u16 weapon;       /* its ID, among the melee or the ranged ones */
  u8 weapon_class;
  u8 result;        /* HUNT_* */
  u8 hunters, comrades;
  u32 zenny;
  u32 party_damage;
  u8 slain, captured, parts, party_faints; /* the party's; large monsters only */
  u32 flags;        /* HUNT_LENT, HUNT_RANK and HUNT_PACTS; the other bits 0 */
  struct {
    u8 em;
    u8 count;       /* slain in the low four bits, captured in the high */
  } monsters[HUNT_MONSTERS]; /* the large ones beaten, then those that weren't, with a count of 0 as one driven off has (rf_hunts_beaten); 0 after the last */
  u32 damage, element, small_damage, fixed;
  u16 counts[HUNT_COUNTS]; /* S_HITS on, capped; distances in metres and times in seconds */
};
_Static_assert(sizeof(struct hunt_record) == 128, "a record's size is in saves and files");
/*
 * More of a hunt, beside its record: a record can't grow, as an older release would read a save's
 * or a file's at the wrong places (docs/hunt-stats.md, "More of a hunt"). All of it 0 is unknown.
 */
#define HUNT_FAINTS 3
#define HUNT_SKILLS 6
struct hunt_extra {
  u16 tag;          /* made from its record's number, ended and quest, never 0: another's is ignored */
  u8 progress;      /* as the quest started: Hunter Rank 1-9, and the village stars << 4 */
  u8 skills[HUNT_SKILLS]; /* the active armor skills, 0 for none; a Cursed pact's among them */
  u8 gear[7];       /* 56 bits, the lowest first: legs, head, chest, arms, waist (9 each), perks owned (9), 0 (2) */
  u16 defense;      /* as the quest started */
  u8 foes[HUNT_MONSTERS]; /* beside monsters[]: HUNT_LEFT_*, and HUNT_ELITE_* */
  u8 causes[HUNT_FAINTS]; /* of the hunter's first faints: a monster's emID, or RF_FAINT_* */
  u8 rows[HUNT_FAINTS];   /* the monster's attack: 1 + its row in the species' table, or 0 */
};
_Static_assert(sizeof(struct hunt_extra) == 32, "its size is in saves and files");
/* A large monster's health at the quest's end, five bits. Several of a kind: the least of those still up. */
#define HUNT_LEFT_BITS 0x1f
#define HUNT_LEFT_UNKNOWN 0
#define HUNT_LEFT_BEATEN 1
#define HUNT_LEFT_LEAST 2  /* to HUNT_LEFT_FULL: 1% to 100%, rounded up */
#define HUNT_LEFT_FULL 30
#define HUNT_LEFT_UNMET 31
#define HUNT_ELITE_BEATEN 0x20 /* an elite of the kind was slain or captured */
#define HUNT_ELITE_UNBEATEN 0x40 /* and one wasn't */
#define HUNT_FOE_THERE 0x80 /* struct hunt's only, never kept: it's on the quest, whatever else is unknown */

_Static_assert(STATS - S_HITS <= HUNT_COUNTS && STATS <= STATS_ROOM, "every counter is kept");

/* What hunt-stats.c hands over as a quest ends. */
struct hunt {
  const u32 *v;               /* the hunter's own counters */
  const u32 *hurt;            /* their damage by emID */
  const u16 *slain, *captured; /* the party's, by emID */
  const u32 *large;           /* a bit an emID: those of them that are large monsters */
  const u8 *goals;            /* GOALS large monsters its clear needs hunted, 0 for none */
  u32 party_damage, parts, small, party_faints, hunters, comrades;
  s32 zenny;
  u16 quest, weapon;
  u8 weapon_class, result;
  u8 lent;                    /* the quest lends the gear: the weapon isn't the hunter's own */
  u8 rank;                    /* the quest's: 1 low, 2 high, 3 G */
  u32 pacts;                  /* rf_pact_record's */
  const u8 *foes;             /* by emID, as hunt_extra's, with HUNT_FOE_THERE: 0 for one not on the quest */
  const struct hunt_extra *extra; /* all but its tag and foes, which hunt-log.c fills in */
  u8 second;                  /* an emergency's monster, its hunt won: slain, captured or driven off; 0 for none */
};

void rf_hunts_load(u8 *save);
void rf_hunts_add(const struct hunt *h);
/* The save is about to be copied into the file being written; and each frame, to see that end. */
void rf_hunts_saving(void);
void rf_hunts_frame(void);
/* A class's totals, or LENT_GEAR's. */
const struct hunt_class *rf_hunts_class(u32 weapon_class);
/* A species', small monsters' too. */
const struct hunt_monster *rf_hunts_monster(u32 em);
/* The console's clock now, as a record's `ended`; 0 if it can't be read. */
u32 rf_hunts_now(void);
/* Whetstone's, as a record's `version`. */
u32 rf_hunts_version(void);
/* The hunter's file's ID, from their first hunt on: whose numbers the records' are. */
u32 rf_hunts_id(void);
/* A hunt kept in the save: `back` before the last (0 the last), or 0 if there isn't one. */
const struct hunt_record *rf_hunts_recent(u32 back);

/* More of a hunt the save keeps, or 0 where there's none (an older one's, or an older version's). */
const struct hunt_extra *rf_hunts_extra(const struct hunt_record *r);

/*
 * Whether the party got the better of a record's monster: slain or captured, or driven off on a
 * cleared quest. One left unbeaten has a count of 0 too, and `more`, the record's extra or 0, says so.
 */
static inline int rf_hunts_beaten(const struct hunt_record *r, const struct hunt_extra *more, u32 k) {
  if (r->monsters[k].count) return 1;
  if (r->result != HUNT_CLEARED) return 0;
  return !more || (more->foes[k] & HUNT_LEFT_BITS) == HUNT_LEFT_BEATEN;
}

/* Adds to a total, which stops at the most it can be. */
static inline void rf_hunts_sum(u32 *to, u32 n) { *to = *to + n < *to ? 0xffffffffu : *to + n; }

/* How a counter adds up over hunts: into `to`, from another's. */
static inline void rf_hunts_merge(u32 *to, const u32 *v) {
  for (u32 k = 0; k < STATS; k++) {
    if (k == S_BEST || k == S_HARDEST || k == S_UNHURT) {
      if (v[k] > to[k]) to[k] = v[k];
    } else if (k == S_LOWEST) {
      if (v[k] && (!to[k] || v[k] < to[k])) to[k] = v[k];
    } else {
      rf_hunts_sum(&to[k], v[k]);
    }
  }
}

#endif
