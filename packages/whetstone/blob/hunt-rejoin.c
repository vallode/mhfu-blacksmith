/*
 * Hunt rejoin (online.huntRejoin, with online.play): a party a lost
 * connection split in two is put back together in the middle of its quest.
 * docs/hunt-rejoin.md has the design, what works and what's left;
 * src/patches/hunt-rejoin.ts finds the game's code.
 *
 * What the game does: each game keeps a session with its party, a link to
 * every other member. One it loses is dropped for good (session state GONE),
 * their record emptied and their unit put away. Both halves then hunt on in
 * a quest of their own. But neither forgets who the other was: the session
 * keeps every member's MAC and place, the record keeps their gear, and the
 * quest is loaded on both sides.
 *
 * Here every game of a split party says on the features' shared socket
 * (HRJ1) whom it still has, whom it hears, and how far it has got:
 *
 *   APART    until everyone hears everyone, the lost and the kept alike
 *   LINKING  the links to those it lost, made by the game's own connects
 *   LOADING  their gear and motions, then their units, made anew
 *   READY    waits until all the others are, then lets them in at once
 *   BACK     in one party again; the settling of the quest's differences
 *   LEFT     said by one who has ended or left the quest: nobody waits for them
 *
 * Not every disc in a party may have this, or the same version of it, and then
 * a half with one that hasn't can't be put back together. So each says it has
 * (HRJ0) every few seconds of a quest, and nobody is told to wait for what won't
 * come (held_up). The server hears it too, and holds the place in the hall of one
 * who's lost.
 *
 * One whose own login went with its connection hears nobody, and the ad hoc
 * network lists nobody to it: PPSSPP logs in again only when it's asked to
 * join a group, so APART has it join its hall's again (sign_in).
 *
 * Nothing of the game's own is touched before READY but their put-away units,
 * so a try that fails (GIVE_UP) leaves the halves hunting as they were, and
 * is made again after REST.
 *
 * While apart the copies of the quest went their own ways. What a quest counts
 * only ever goes one way (its clock down, its faints and kills up), so all
 * take what's furthest on in any copy, as the game does with its own messages
 * of these, a late one too: from READY on each says what its copy came to
 * (HRJ2), and the game's own reading of such messages (rf_rejoin_hear) takes
 * it in. A monster slain in one copy falls in the others. One that lives in
 * all is the half's that goes on (keep): the one with more hunters, then the
 * one with the lowest place.
 */
#include "beacon.h"
#include "captured.h"
#include "net.h"
#include "rf-util.h"
#include "who.h"

/* Found per disc; rf_quest and rf_spawn_record by captured.h. */
extern u8 rf_rejoin_session[];           /* the game's session with its party */
extern u8 rf_rejoin_stores[];            /* and what each member has sent, not yet read */
extern u8 rf_rejoin_links[];             /* the connects' table, which the session fills in as a quest departs */
extern const u8 rf_rejoin_meet[];        /* meet(session): a step of every connect that isn't done; 1 when all are */
extern const u8 rf_rejoin_close[];       /* close(s32 *socket): -1 in its place */
extern const u8 rf_rejoin_gossip_site[]; /* gossip(session, states)'s call: a member's word of who's gone */
extern const u8 rf_rejoin_packet_site[]; /* apply(m, player, packet)'s call: a monster's packet, to the one in its slot */
extern const u8 rf_rejoin_settle_site[]; /* a monster's settling of who runs it */
extern const u8 rf_rejoin_news_site[];   /* rf_rejoin_hear's call, with what another's game says of the quest */
extern const u8 rf_rejoin_unload[];      /* unload(units, n): a player's gear files */
extern const u8 rf_rejoin_gear[];        /* gear(units, n): a step of their loading; 1 when done */
extern const u8 rf_rejoin_motions[];     /* motions(units, n): asks for their weapon's motions */
extern const u8 rf_rejoin_unmotion[];    /* unmotion(units, n) */
extern const u8 rf_rejoin_pending[];     /* pending(files, n + 1): whether those are still loading */
extern u8 *const rf_rejoin_files[];      /* the global holding that table */
extern const u8 rf_rejoin_destroy[];     /* destroy(units, n) */
extern const u8 rf_rejoin_create[];      /* create(units, n): the unit, or 0 */
extern const u8 rf_rejoin_monster[];     /* send(m, type, 0, const u8 *player): a monster's packet */
extern const u8 rf_rejoin_hear[];        /* hear(quest, player, const struct news *): a member's word of the quest */
extern const u8 rf_rejoin_adhoc_term[];  /* sceNetAdhocTerm */
extern const u8 rf_rejoin_adhoc_init[];  /* sceNetAdhocInit */
/* The Online Gathering Hall's (hall-marks.c), for the hall's group. */
extern const u8 rf_hall_netconf[] __attribute__((weak));   /* sceUtilityNetconfInitStart, the game's call of it */
extern const u8 rf_hall_peer_list[] __attribute__((weak)); /* sceNetAdhocctlGetPeerList */
extern const u8 rf_ghost_disconnect[] __attribute__((weak)); /* sceNetAdhocctlDisconnect */
__attribute__((weak)) s32 sceNetAdhocctlJoin(const void *entry);
__attribute__((weak)) s32 sceNetAdhocctlGetState(s32 *state);
__attribute__((weak)) s32 sceNetAdhocGetPdpStat(s32 *bytes, void *sockets);

#define PARTY 4
#define SECOND 30 /* pad frames */

/* The session (EU 0x09A1D5D0). */
#define S_SOCKETS 0x8   /* s32 a member */
#define S_ON 0x1c       /* s32 */
#define S_STEP 0x21     /* u8: STEP_HUNT once everyone has met */
#define STEP_HUNT 4
#define S_MACS 0x24     /* 16 bytes a member */
#define S_STATES 0x68   /* u8 a member */
#define HERE 3
#define PAUSED 4        /* between areas: isn't to be missed for a while */
#define GONE 6
#define S_HEARD 0xe0    /* f32 a member: SESSION_NOW as they last said something */
#define S_PAUSED_AT 0xf0 /* f32 a member */
#define S_FREE 0x100    /* u16 a member: the room in their link's queue, last looked */
#define S_STUCK 0x108   /* u16 a member: looks in a row it didn't empty */
#define S_FIRST 0x110   /* u8 a member: their first packet's number */
#define S_LAST 0x114    /* u8 a member */
#define S_PART 0x118    /* u16 a member */
#define S_PAUSE 0x138   /* u8 a member: for how long */
#define S_SHARE 0x154   /* the quest's own side of it (EU *0x09A1DAEC) */
#define SHARE_LEFT 0x171 /* u8: a bit a player whose leaving is yet to be dealt with */
#define SHARE_GONE 0x172 /* u8: a bit a player who has left */

/* What a member has sent: how much, its room, where. */
#define STORE_BYTES 12

/* A connect. */
#define LINK_STATE 0
#define LINK_CALL 1   /* the later player calls */
#define LINK_LISTEN 4 /* the earlier one listens */
#define LINK_FAILED 8 /* closed, after LINK_TIMED_OUT */
#define LINK_SINCE 4 /* f32 */
#define LINK_SOCKET 0x1c

#define SAVE_SUPPLIES 0x410    /* u32[2] of the players table: a bit a stack taken from the supply box */
#define SAVE_HOST 0x420        /* u8: who answers for the supplies and the like */
#define VTABLE_PLACE 0x40      /* the unit's own setting up in its area */
#define VTABLE_START 0x44      /* and as the quest starts */
#define MONSTER_OWNER 0x6dc    /* u8: the player whose game runs it */
#define MONSTER_SAYS 0x6df     /* u8[2]: and what a reaction's packet says it does */
#define MONSTER_SHARED 0x2     /* MONSTER_FLAGS: one game runs it, unlike a small one */
#define PACKET_REACTION 3      /* a monster's packet: a reaction or a death */
#define PACKET_OWNER 4         /* or who runs it, with its place and health */

/* The quest object's, besides game.h's. */
#define READY_OF 0x111    /* a player's bits of Q_READY, which it also uses as the quest ends: nobody waits for them */
#define Q_HELPED 0x724    /* s8 */
#define Q_MACHINES 0x75c  /* 6 of the area's: who's at each and AT_MACHINE, or NOBODY_AT */
#define MACHINES 6
#define AT_MACHINE 0x80
#define NOBODY_AT 0x7f
#define TRACKS 2          /* QUEST_TRACK: monsters that come one after another, each track's in the slot of its number */
#define GOAL_MET 0x20
#define GOAL_OVER 0x60    /* met or failed */
#define DELIVERED 0x542   /* of a hunter: what they've delivered, 4 of { u16 item, s16 count } */
#define SPAWN_EM 0x0      /* s16: -1 past a list's last */
#define SPAWN_NEXT 6      /* its state's bits while one is still to be slain */

/* A message of the game's own about the quest, by kind (EU 0x088702F0). */
struct news {
  u8 kind;
  s16 zero, a, b, c, d;
};
#define NEWS_PHASE 6
#define NEWS_SLAIN 7      /* a: its record's index, b: how many of it are left, and its area */
#define NEWS_DELIVERED 9  /* a: the item, b: how many in all */
#define NEWS_SUPPLIES 14
#define NEWS_HELPED 18
#define NEWS_GOAL 20      /* c: which, d: -1 */
#define NEWS_TRACK 21     /* a: the track, b: how far it is */

#define VERSION 1 /* of the packets: another's are heard only as they say they've left */
#define MAGIC_ABLE 0x304a5248 /* 'HRJ0' */
#define MAGIC 0x314a5248 /* 'HRJ1' */
#define MAGIC_QUEST 0x324a5248 /* 'HRJ2' */
#define SAY_EVERY 15
#define ABLE_EVERY (5 * SECOND)
#define BYES 10
#define FRESH (3 * SECOND)    /* heard within this */
#define STEADY SECOND         /* everyone has heard everyone for this long */
#define GIVE_UP (30 * SECOND) /* a try takes no longer */
#define REST (10 * SECOND)
#define AFTER (12 * SECOND)   /* from sharing out: the last word of who's gone is on its way for a while */
#define SHARE_BY (5 * SECOND) /* the longest in BACK before the monsters are shared out, should one not say where it was */
#define TELL_AT 10            /* frames from then: the monsters, after everyone's link is in use */
#define TELL_AGAIN 60
#define GOALS_AT 300          /* also: a monster that falls has counted by now, so what's left to count isn't counted twice */
#define CAUGHT_BY 254         /* since it was told: one captured has lain down, which is when it counts, or its unit was gone before they met */
#define CATCH_UP (400 * SECOND) /* longest in BACK: a carcass stays for 80 seconds before a track's next comes, and a half may be WAVES - 1 behind */
#define HANDOVER (2 * SECOND) /* the game hands a monster from one game to another meanwhile: two may run it, or none, by their last words */

/* Signing in again: hearing nobody for this long, then twice as long each time, as the game stands still for it. */
#define SIGN_IN_FIRST (5 * SECOND)
#define SIGN_IN_MOST (60 * SECOND)
#define RELAY_BACK (20 * SECOND) /* a login with no relay is left alone this long: PPSSPP finds it again by itself for 15 s */
#define NET_EVENTS 0x10 /* u32 of the net code's state: what its adhocctl handler has heard */
#define HEARD_DISCONNECT 4

enum { WHOLE, APART, LINKING, LOADING, READY, BACK, LEFT };

struct able {
  u32 magic;
  u32 hunt;
  u8 player, version;
  u8 pad[2];
};

struct said {
  u32 magic;
  u32 hunt;   /* hunt_key */
  s32 clock;  /* the quest's, ticks left */
  u8 player;
  u8 have;    /* a bit a player in its party, itself too */
  u8 hears;   /* a bit a player it has heard lately, itself too */
  u8 stage;
  u8 left;    /* a bit a player who left the quest: one cut off then never heard them say so */
  u8 version;
  u8 pad[2];
};

/* What a copy of the quest came to. */
struct goal {
  u32 flags;
  u16 id;
  s16 left;
};
struct slain { /* a spawn record's */
  s16 em;
  u16 index, area;
  s8 left;
  u8 state;
};
#define MOST_SLAIN 32
struct told {
  u32 magic;
  u32 hunt;
  u8 player, phase, late, helped;
  u8 faints;          /* since the quest began */
  s8 track[TRACKS];   /* how far each is, -1 for one it hasn't */
  u8 records;
  u32 supplies[2];
  u8 out[TRACKS];     /* the record's index of who's in the track's slot, 0xff nobody */
  u8 machines[MACHINES];
  /* As it let the others in, once it has (back), so all share the monsters out from the same words. */
  u32 met_over;       /* a bit a monster slot: slain or captured, and lying there */
  s8 met_track[TRACKS];
  u8 back, version;
  u16 at_it[TRACKS];  /* how long who's in the track's slot has been, RUNS and FALLEN */
  struct goal goals[2];
  struct { u16 item; s16 count; } delivered[4];
  struct rf_pact_deal pact; /* the pacts it hunts under, voted on */
  struct slain slain[MOST_SLAIN];
};
#define RUNS 0x8000   /* its game runs it */
#define FALLEN 0x4000 /* slain or captured there */
#define AGED 0x3fff
#define TOLD_HEAD ((u32)&((struct told *)0)->slain)

__attribute__((weak)) extern u32 rf_supplies_early; /* perks-starter.c's: Early Delivery brought them, to its hunter alone */

static struct {
  u16 quiet; /* frames since their last word */
  u8 speaks;
  u8 tells;  /* `quest` is from this meeting */
  struct said last;
  struct told quest;
} players[PARTY];

/* For the party tests, by name: the stage, and why the last try ended. */
static u32 stage;
u32 rf_rejoin_failed; /* the stage it gave up in (not static: only the tests read it) */
static u32 frames; /* in this stage, or for LINKING to READY in this try */
static u32 steady, rest, said_in;
static u32 able_in; /* frames until it says again that it has this */
static u32 begun;   /* the quest itself runs: the party has met before that, on the loading screen */
static u32 able;    /* a bit a player whose disc has this too, */
static u32 quit;    /* and one whose hasn't, and who is out of the hunt */
static u32 lost;    /* those to bring back in this try */
static u32 keep;    /* the half that goes on */
static u32 missing; /* loading: those still to be made */
static u32 asked;   /* and those whose files are asked for */
static u32 made;    /* units made, not let in yet */
static u32 seen;    /* rf_net_ready's */
static u8 halves[PARTY]; /* whom each had as they met */
/* Who's in each track's slot: the record's index, for how many frames, for how many it has been run by two games or none, and a player's has been there too. */
static struct { s16 who; u16 age, wrong, with[PARTY]; } at_it[TRACKS];
static struct { u32 at; s32 left; } caught[PARTY][MOST_SLAIN]; /* by who says so and record: the frame one was first told to be captured, and its count then */
static struct { u32 over; s8 track[TRACKS]; } met; /* this copy's, as it let them in */
static u32 shared;  /* the frame in BACK the monsters were shared out in, 0 not yet */
static u32 knew;    /* whose word of where they were that went by, a bit a player */
static u32 owing;   /* another copy's faints or goals are further on (even_out) */
static struct { s32 mine, theirs; u32 since; } between[3]; /* and for how long */
static u32 took;    /* players whose word has been taken in */
static u8 faints;   /* the party's, since the quest began */
static s32 paid, penalty; /* the reward and what a faint takes off it, last frame */
static u32 alone;   /* frames it has heard nobody and the network lists nobody */
static u32 leaving; /* the group, for the next try */
static u32 tried;  /* ad hoc was started again */
static u32 listed; /* the network lists somebody, as last looked at */
static u32 alone_for; /* and how many it waits, before it signs in again */
static u8 hall[RF_SCAN_BYTES] __attribute__((aligned(4))); /* the hall's group, as a scan lists one */

static u8 *save(void) { return *rf_who_players; }
static u8 *units(void) { return *rf_who_units; }
static u8 *record(u32 n) { return save() + PLAYERS_FIRST + n * PLAYER_BYTES; }
static u8 *unit(u32 n) { return ((u8 **)(units() + UNITS_SLOTS))[n]; }
static u32 own(void) { return rf_rejoin_session[SESSION_OWN]; }
static u32 count(void) { return rf_rejoin_session[SESSION_HUNTERS]; }
static u8 *state(u32 n) { return rf_rejoin_session + S_STATES + n; }
static u32 *word_of(u32 field, u32 n) { return (u32 *)(rf_rejoin_session + field + n * 4); }
static u16 *half_of(u32 field, u32 n) { return (u16 *)(rf_rejoin_session + field + n * 2); }
static const u8 *mac(u32 n) { return rf_rejoin_session + S_MACS + n * 16; }
static u8 *link(u32 n) { return rf_rejoin_links + n * LINK_BYTES; }
static s32 *clock(void) { return (s32 *)(*rf_quest + QUEST_TIME); }

/*
 * Not in an endless hunt, which has its own clock and monsters for each hunt
 * of its run: two copies at different ones have nothing to settle by.
 */
static u32 quest_there(void) {
  return rf_game_task_loaded() && rf_in_ram_words(save()) && rf_in_ram_words(units()) &&
         rf_in_ram_words(*rf_quest) && rf_in_ram_words(*rf_monsters) && *word_of(S_ON, 0) &&
         rf_rejoin_session[S_STEP] == STEP_HUNT && count() <= PARTY && own() < count() &&
         !(rf_endless_on && rf_endless_on());
}
__attribute__((weak)) u32 rf_online_lan(void);
static u32 on_quest(void) { return rf_net_up() && !(rf_online_lan && rf_online_lan()) && quest_there(); }
/* Cleared, failed or left: nobody comes back to it, nor does one from it. */
static u32 over(void) { return (*rf_quest)[QUEST_STATE] || (*rf_quest)[QUEST_FAILED]; }

/*
 * The same on every game of a party, split or not, and no other's: the quest,
 * and who left on it in what order. (The same party on the same quest again
 * isn't told apart: whoever is still on the last one can't be in it.)
 */
static u32 hunt_key(void) {
  u32 key = 0x811c9dc5;
  for (u32 n = 0; n < count(); n++)
    for (u32 b = 0; b < 6; b++) key = (key ^ mac(n)[b]) * 0x01000193;
  const u8 *header = *(const u8 *const *)(*rf_quest + QUEST_HEADER);
  return rf_in_ram_words(header) ? (key ^ *(const u16 *)(header + QFILE_ID)) * 0x01000193 : 0;
}

static u32 gone(void) {
  u32 bits = 0;
  for (u32 n = 0; n < count(); n++)
    if (n != own() && *state(n) == GONE) bits |= 1u << n;
  return bits;
}
static u32 have(void) {
  u32 bits = 0;
  for (u32 n = 0; n < count(); n++)
    if (n == own() || *state(n) == HERE || *state(n) == PAUSED) bits |= 1u << n;
  return bits;
}
static u32 fresh(u32 n) { return players[n].speaks && players[n].quiet < FRESH; }
static u32 hears(void) {
  u32 bits = 1u << own();
  for (u32 n = 0; n < count(); n++)
    if (n != own() && fresh(n)) bits |= 1u << n;
  return bits;
}

static u32 first_of(u32 bits) {
  u32 n = 0;
  while (n < PARTY - 1 && !(bits & 1u << n)) n++;
  return n;
}

#include "hunt-rejoin-hud.c"

/* Those gone who didn't leave by themselves, and may be back. */
static u32 missed(void) { return gone() & ~(left | (quit & ~able)); }

/*
 * Whether someone without this is on the hunt still, as far as is known: their game can't take
 * a lost one back, so nobody's does. One of those is out of it only once another says so, or still
 * has others of the party: to one who lost everybody it was their own connection, which drops them one by one.
 */
static void look_who_can(void) {
  for (u32 n = 0; n < count(); n++) {
    if (n == own() || *state(n) != GONE) {
      quit &= ~(1u << n);
      continue;
    }
    u32 said = deaf < LIVE ? have() & ~(1u << own()) : 0, there = 0;
    for (u32 k = 0; k < count(); k++) {
      if (k == own() || !fresh(k)) continue;
      said = 1;
      there |= players[k].last.have >> n & 1;
    }
    if (there) quit &= ~(1u << n);
    else if (said) quit |= 1u << n;
  }
}
static u32 held_up(void) {
  for (u32 n = 0; n < count(); n++)
    if (n != own() && seen_of[n].there && !((able | quit | left) >> n & 1)) return 1;
  return 0;
}

/* One of those who met is lost again, not another who was gone before that. */
static u32 lost_again(void) {
  for (u32 n = 0; n < count(); n++)
    if (halves[n] && missed() & 1u << n) return 1;
  return 0;
}

/* Everyone still on the hunt, in either half, as far as this game hears. */
static u32 everyone(void) {
  u32 all = have();
  for (u32 n = 0; n < count(); n++)
    if (n != own() && fresh(n)) all |= players[n].last.have;
  return all & ~left;
}

/* Everyone there hears everyone, and nobody's unit is still on its way out. */
static u32 agreed(u32 all) {
  if (hears() != all) return 0;
  for (u32 n = 0; n < count(); n++) {
    if (!(all & 1u << n) || n == own()) continue;
    if (players[n].last.hears != all) return 0;
    const u8 *u = unit(n);
    if (*state(n) == GONE && u && u[UNIT_FLAGS] & 1) return 0;
  }
  return 1;
}

static u32 bits_in(u32 bits) {
  u32 n = 0;
  for (; bits; bits &= bits - 1) n++;
  return n;
}

/* The half with the most hunters, then with the lowest place, without one who has left it. */
static u32 main_half(u32 all) {
  u32 best = 0;
  for (u32 n = 0; n < count(); n++) {
    if (!(all & 1u << n)) continue;
    const u32 half = (n == own() ? have() : players[n].last.have) & all;
    if (bits_in(half) > bits_in(best)) best = half;
  }
  return best;
}

/* Whether the ad hoc network lists nobody, or says it's in no group: a hall's has the server's beacon at least. */
static u32 listed_nobody(void) {
  static s32 bytes;
  bytes = 0;
  return (s32)rf_call8(rf_hall_peer_list, (u32)&bytes, 0, 0, 0, 0, 0, 0, 0) < 0 || !bytes;
}

/* Signed in, or with no net to sign in to: the only end of it, so the wait never starts over between two tries. */
static void sign_in_no_more(void) {
  alone = tried = leaving = 0;
  alone_for = SIGN_IN_FIRST;
}
/*
 * Joins the hall's group again, a step at a time: PPSSPP says it's still in
 * it, so it leaves first. The game's own handler hears of that, which it
 * would take on its way down for having left already.
 */
static u32 signed_in(void) {
  listed = !listed_nobody();
  if (!listed) return 0;
  *(u32 *)(rf_net_link + NET_EVENTS) &= ~HEARD_DISCONNECT;
  if (deaf >= LIVE) return 0; /* the login alone, with no relay */
  if (tried) rf_net_opened++; /* a new login, which the server knows nothing of: every feature says its own again */
  sign_in_no_more();
  return 1;
}
/*
 * PPSSPP has two dead ends that only starting ad hoc again leads out of: after
 * a join that couldn't reach the server every other is BUSY, and a relay it
 * hasn't reached for 15 seconds is given up for good. So each try starts it
 * again. That closes every socket, and the game, which looks at its own each
 * frame, takes a missing one for the end of its network: they're opened again
 * at once, under the same numbers. Those count up from 1, and one refused for
 * its address takes a number too; before PPSSPP 2.0 the lowest free one is
 * next, so others are held open below it meanwhile. One of the game's that
 * doesn't open is the end of its network, and it leaves the hunt as it always
 * did: there's no later try to open it in. The shared one net-share.c opens.
 */
#define SOCKETS 16
#define HELD 16
#define SOCKET_BUFFER 0x4000
static struct { /* sceNetAdhocGetPdpStat's */
  u32 next;
  s32 id;
  u8 mac[6];
  u16 port;
  u32 waiting;
} sockets[SOCKETS];
static s32 create(const u8 *mac_of, u32 port) {
  return ((s32(*)(const u8 *, u32, u32, u32))rf_net_pdp_create)(mac_of, port, SOCKET_BUFFER, 0);
}
static void open_again(u32 n) {
  static const u8 nobody[6];
  static s32 held[HELD];
  u32 holds_open = 0;
  s32 at = 1;
  for (u32 k = 0; k < n; k++) {
    for (; at < sockets[k].id; at++) create(nobody, 0);
    for (s32 last = 0, got; (got = create(sockets[k].mac, sockets[k].port)) >= 0 && got != sockets[k].id; last = got) {
      rf_net_close(got);
      if (got > sockets[k].id) break;
      if (got != last) continue;
      if (holds_open == HELD) break;
      held[holds_open++] = create(sockets[k].mac, 0);
    }
    at = sockets[k].id + 1;
  }
  while (holds_open) rf_net_close(held[--holds_open]);
}
/* How many are open, lowest number first; below 0 for one it can't tell. */
static s32 look_at_sockets(void) {
  static s32 bytes;
  bytes = sizeof sockets;
  if (sceNetAdhocGetPdpStat(&bytes, sockets) < 0) return -1;
  const u32 n = (u32)bytes / sizeof *sockets;
  if (n >= SOCKETS) return -1; /* there may be more */
  for (u32 k = 1; k < n; k++)
    for (u32 b = k; b && sockets[b].id < sockets[b - 1].id; b--)
      for (u32 *w = (u32 *)&sockets[b], *end = w + sizeof *sockets / 4; w < end; w++) {
        const u32 was = *w, *const before = w - sizeof *sockets / 4;
        *w = *before;
        *(u32 *)before = was;
      }
  return (s32)n;
}
static void sign_in(void) {
  static s32 now;
  static u32 looks;
  if (!rf_hall_peer_list || !rf_ghost_disconnect || !sceNetAdhocctlJoin || !sceNetAdhocctlGetState || !sceNetAdhocGetPdpStat || !hall[RF_SCAN_NAME]) return;
  if (!leaving) { /* once it's leaving it goes through with it: what's still listed is what it leaves */
    if (!alone && looks++ % SECOND) return; /* the others may be gone for good, and all well here */
    if (alone % SECOND == 0 && signed_in()) return;
    alone++;
    if (alone < alone_for || (listed && alone < RELAY_BACK)) return;
    if (signed_in()) return; /* in the last second */
  }
  now = -1;
  if (sceNetAdhocctlGetState(&now) < 0) return;
  const s32 were = look_at_sockets();
  if (were < 0) return; /* they couldn't be opened again */
  if (now == CTL_CONNECTED) {
    leaving = 1;
    ((s32(*)(void))rf_ghost_disconnect)();
  }
  if (now != CTL_DISCONNECTED) return;
  ((s32(*)(void))rf_rejoin_adhoc_term)();
  ((s32(*)(void))rf_rejoin_adhoc_init)();
  /* Before the sockets: none open while it's in no mode. PPSSPP opens them though it calls the join BUSY, its last login still on its way. */
  sceNetAdhocctlJoin(hall);
  open_again((u32)were);
  alone = tried = 1;
  leaving = 0;
  alone_for = alone_for < SIGN_IN_MOST / 2 ? alone_for * 2 : SIGN_IN_MOST;
}

static void to(u32 next) {
  stage = next;
  said_in = 0; /* said at once */
}

/* Puts away a unit made for one who wasn't let in, as the game does one who leaves. */
static void put_away(u32 n) {
  u8 *u = unit(n);
  ((void (*)(u8 *, u32))rf_rejoin_unload)(units(), n);
  if (asked & 1u << n) ((void (*)(u8 *, u32))rf_rejoin_unmotion)(units(), n);
  if (u) u[UNIT_FLAGS] &= (u8)~1;
}

static void give_up(void) {
  rf_rejoin_failed = stage;
  for (u32 n = 0; n < count(); n++) {
    if (!(lost & 1u << n)) continue;
    ((void (*)(s32 *))rf_rejoin_close)((s32 *)(link(n) + LINK_SOCKET));
    *(u32 *)(link(n) + LINK_STATE) = LINK_FAILED;
    if ((asked | made) & 1u << n) put_away(n);
  }
  lost = asked = made = missing = 0;
  rest = REST;
  steady = 0;
  to(APART);
}

/* The connects as the game sets them up when a quest departs, to those lost alone. */
static void begin(u32 all) {
  lost = gone() & all;
  keep = main_half(all);
  took = owing = 0;
  for (u32 t = 0; t < TRACKS; t++) at_it[t].wrong = 0, rf_zero(at_it[t].with, sizeof at_it[t].with);
  rf_zero(between, sizeof between);
  rf_zero(caught, sizeof caught);
  for (u32 n = 0; n < count(); n++) {
    halves[n] = !(all & 1u << n) ? 0 : n == own() ? (u8)have() : players[n].last.have;
    players[n].tells = 0;
  }
  frames = 0;
  missing = lost;
  asked = made = 0;
  for (u32 n = 0; n < count(); n++) {
    if (!(lost & 1u << n)) continue;
    u8 *l = link(n);
    for (u32 b = 0; b < 16; b++) l[LINK_MAC + b] = mac(n)[b];
    *(s32 *)(l + LINK_SOCKET) = -1;
    *(u32 *)(l + LINK_SINCE) = *(u32 *)(l + LINK_BEGAN) = *word_of(SESSION_NOW, 0);
    *(u32 *)(l + LINK_STATE) = n < own() ? LINK_CALL : LINK_LISTEN;
  }
  to(LINKING);
}

static void linking(void) {
  if (!((s32(*)(u8 *))rf_rejoin_meet)(rf_rejoin_session)) return;
  for (u32 n = 0; n < count(); n++)
    if (lost & 1u << n && *(u32 *)(link(n) + LINK_STATE) != LINK_UP) return give_up();
  to(LOADING);
}

/*
 * One player's files at a time, then their unit, as the hall does for one who
 * comes in (EU lobby_task 0x09A7D598). Their record is only there for the
 * game's loaders to read: until they're let in nothing else is to see it.
 */
static void loading(void) {
  if (!missing) return to(READY);
  const u32 n = first_of(missing);
  u8 *present = record(n);
  *present = 1;
  if (!(asked & 1u << n)) {
    ((void (*)(u8 *, u32))rf_rejoin_unload)(units(), n);
    ((void (*)(u8 *, u32))rf_rejoin_motions)(units(), n);
    asked |= 1u << n;
  } else if (((s32(*)(u8 *, u32))rf_rejoin_gear)(units(), n) &&
             !((s32(*)(u8 *, u32))rf_rejoin_pending)(*rf_rejoin_files, n + 1)) {
    if (unit(n)) ((void (*)(u8 *, u32))rf_rejoin_destroy)(units(), n);
    u8 *u = ((u8 * (*)(u8 *, u32)) rf_rejoin_create)(units(), n);
    if (!u) {
      *present = 0;
      return give_up();
    }
    *(u16 *)(u + HUNTER_INDEX) = (u16)n;
    *(u16 *)(u + UNIT_AREA) = *(const u16 *)(save() + SAVE_STAGE);
    const u8 *const *vtable = *(const u8 *const **)u;
    ((void (*)(u8 *))vtable[VTABLE_PLACE / 4])(u);
    ((void (*)(u8 *))vtable[VTABLE_START / 4])(u);
    u[UNIT_FLAGS] |= UNIT_HIDDEN;
    made |= 1u << n;
    missing &= ~(1u << n);
  }
  *present = 0;
}

/* Ready, or already back with everyone this game brings back: their word of being ready may have been lost. */
static u32 all_ready(void) {
  for (u32 n = 0; n < count(); n++) {
    const u32 needs = lost & 1u << n ? 1u << own() : lost;
    if (n == own() || !((lost | have()) & ~left & 1u << n)) continue;
    if (!fresh(n) || !players[n].tells) return 0;
    const struct said *s = &players[n].last;
    if (s->stage != READY && s->stage != BACK && (s->have & needs) != needs) return 0;
  }
  return 1;
}

static void how_far(void);

/* The lost are members again. */
static void let_in(void) {
  u8 *share = *(u8 **)(rf_rejoin_session + S_SHARE);
  for (u32 n = 0; n < count(); n++) {
    if (!(lost & 1u << n)) continue;
    *(s32 *)word_of(S_SOCKETS, n) = *(s32 *)(link(n) + LINK_SOCKET);
    *(u32 *)(rf_rejoin_stores + n * STORE_BYTES) = 0;
    *word_of(S_HEARD, n) = *word_of(SESSION_NOW, 0);
    *word_of(S_PAUSED_AT, n) = 0;
    *half_of(S_FREE, n) = *half_of(S_STUCK, n) = *half_of(S_PART, n) = 0;
    rf_rejoin_session[S_FIRST + n] = rf_rejoin_session[S_LAST + n] = rf_rejoin_session[S_PAUSE + n] = 0;
    share[SHARE_LEFT] &= (u8)~(1u << n);
    share[SHARE_GONE] &= (u8)~(1u << n);
    record(n)[0] = 1;
    *state(n) = HERE;
    *(u32 *)(*rf_quest + Q_READY) &= ~((u32)READY_OF << n);
  }
  const u32 stay = have() & ~left; /* one of the half may have gone since it began */
  save()[SAVE_HOST] = (u8)first_of(keep & stay ? keep & stay : stay);
  asked = made = 0;
  frames = shared = 0;
  how_far();
  to(BACK);
}

/*
 * What this game's copy of the quest came to, and taking in the others'. All
 * of it goes one way, so taking it twice, or a late one, does nothing.
 */
static const u8 *track(u32 t) { return *rf_quest + QUEST_TRACK + t * QUEST_TRACK_BYTES; }
static u32 tracked(u32 slot) { return slot < TRACKS && track(slot)[T_COUNT]; }
static u8 *monster(u32 slot) {
  u8 *m = ((u8 **)(*rf_monsters + MANAGER_MONSTERS))[slot];
  return rf_in_ram_words(m) && *(const u32 *)(m + MONSTER_FLAGS) & MONSTER_SHARED ? m : 0;
}
static u32 slain_or_captured(u8 *m) { return *(const s16 *)(m + UNIT_HP) <= 0 || captured(m); }

/* The records of the monsters the whole quest has, not an area's small ones: each(record) until it returns 1. */
static u8 *records(u32 (*each)(u8 *record, void *with), void *with) {
  const u32 *list = *(const u32 *const *)(*rf_quest + QUEST_LOAD_LIST);
  u8 *file = *(u8 **)(*rf_quest + QUEST_FILE);
  if (!rf_in_ram_words(list) || !rf_in_ram_words(file)) return 0;
  for (; list[2]; list += QUEST_LOAD_WORDS) {
    if (!list[3]) continue;
    for (u8 *r = file + list[3]; *(const s16 *)(r + SPAWN_EM) != -1; r += SPAWN_BYTES)
      if (each(r, with)) return r;
  }
  return 0;
}
static u32 write_down(u8 *r, void *with) {
  struct told *t = with;
  if (t->records >= MOST_SLAIN) return 1;
  struct slain *s = &t->slain[t->records++];
  s->em = *(const s16 *)(r + SPAWN_EM);
  s->index = *(const u16 *)(r + SPAWN_INDEX);
  s->area = *(const u16 *)(r + SPAWN_STAGE);
  s->left = *(const s8 *)(r + SPAWN_LEFT);
  s->state = r[SPAWN_STATE];
  return 0;
}
static u32 same_record(u8 *r, void *with) {
  const struct slain *s = with;
  return *(const s16 *)(r + SPAWN_EM) == s->em && *(const u16 *)(r + SPAWN_INDEX) == s->index;
}

/* One of a track that isn't out yet: slain by a word of it now, it would still come out, and never fall. */
static u32 still_to_come(const u8 *r) {
  if (r[SPAWN_SLOT] != 0xff) return 0;
  for (u32 t = 0; t < TRACKS; t++)
    for (u32 at = 0; at < track(t)[T_COUNT] && at < WAVES; at++)
      if (((const u8 *const *)(track(t) + T_RECORD))[at] == r) return 1;
  return 0;
}

/* How far this copy is with each monster: which lie slain or captured, and the tracks. */
static void how_far(void) {
  met.over = 0;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    u8 *m = monster(k);
    if (m && slain_or_captured(m)) met.over |= 1u << k;
  }
  for (u32 t = 0; t < TRACKS; t++) met.track[t] = (s8)(track(t)[T_COUNT] ? track(t)[T_CURRENT] : -1);
}

static void tell(void) {
  static const u8 all[6] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
  static struct told out;
  const u8 *q = *rf_quest;
  out.magic = MAGIC_QUEST;
  out.hunt = hunt_key();
  out.player = (u8)own();
  out.phase = q[Q_PHASE];
  out.late = q[QUEST_LATE] || (&rf_supplies_early && rf_supplies_early);
  out.helped = q[Q_HELPED];
  out.faints = faints;
  if (rf_pact_deal) rf_pact_deal(&out.pact);
  out.version = VERSION;
  if (stage != BACK) how_far();
  out.back = stage != READY;
  out.met_over = met.over;
  for (u32 t = 0; t < TRACKS; t++) out.met_track[t] = met.track[t];
  for (u32 t = 0; t < TRACKS; t++) {
    u8 *m = monster(t);
    out.track[t] = (s8)(track(t)[T_COUNT] ? track(t)[T_CURRENT] : -1);
    out.out[t] = m ? m[MONSTER_RECORD] : 0xff;
    out.at_it[t] = (u16)(at_it[t].age | (m && m[MONSTER_CONTROLLED] ? RUNS : 0) | (m && slain_or_captured(m) ? FALLEN : 0));
    out.supplies[t] = ((const u32 *)(save() + SAVE_SUPPLIES))[t];
    out.goals[t] = ((const struct goal *)(q + QUEST_GOALS))[t];
  }
  for (u32 k = 0; k < MACHINES; k++) out.machines[k] = q[Q_MACHINES + k];
  const u8 *me = unit(own());
  for (u32 k = 0; k < 4; k++) {
    const u16 *had = (const u16 *)(me + DELIVERED + k * 4);
    out.delivered[k].item = had[0];
    out.delivered[k].count = (s16)had[1];
  }
  out.records = 0;
  records(write_down, &out);
  rf_net_send(rf_net_sock, all, NET_PORT_SHARED, &out, TOLD_HEAD + out.records * sizeof *out.slain);
}

static void hear(u32 player, u32 kind, s32 a, s32 b, s32 c) {
  static struct news news;
  news.kind = (u8)kind;
  news.zero = 0;
  news.a = (s16)a;
  news.b = (s16)b;
  news.c = (s16)c;
  news.d = -1;
  ((void (*)(u8 *, u32, const struct news *))rf_rejoin_hear)(*rf_quest, player, &news);
}

/* A faint takes the penalty off the reward, and what's left counts the faints left. */
static void fell_to(s32 now) {
  const s32 cost = *(const s32 *)(*rf_quest + QUEST_PENALTY);
  const s32 fell = paid - now;
  const s32 one = penalty > 0 && !(fell % penalty) ? penalty : cost;
  if (paid > 0 && fell > 0 && faints < 255) /* two may fall in one frame */
    faints += (u8)(one > 0 && !(fell % one) ? fell / one : !now);
  paid = *(const s32 *)(*rf_quest + QUEST_REWARD);
  penalty = cost;
}
static void watch_faints(void) { fell_to(*(const s32 *)(*rf_quest + QUEST_REWARD)); }

/* A pact or an elite moved the reward, which was `was`, and the penalty: only what fell before that is faints. */
void rf_rejoin_zenny_moved(s32 was);
void rf_rejoin_zenny_moved(s32 was) {
  if (on_quest() && !over()) fell_to(was);
}

/* A goal still to be met here, which is the same one there. */
static u32 open_goal(const struct goal *mine, const struct told *t, u32 k) {
  return mine->flags & GOAL_SET && !(mine->flags & GOAL_OVER) && mine->id == t->goals[k].id;
}

static void take_in(u32 n) {
  const struct told *t = &players[n].quest;
  u8 *q = *rf_quest;
  if ((s8)t->phase > *(const s8 *)(q + Q_PHASE)) hear(n, NEWS_PHASE, t->phase, 0, 0);
  if (!t->late && q[QUEST_LATE]) hear(n, NEWS_SUPPLIES, 0, 0, 0);
  if ((s8)t->helped > *(const s8 *)(q + Q_HELPED)) hear(n, NEWS_HELPED, t->helped, 0, 0);
  for (u32 k = 0; k < 2; k++) ((u32 *)(save() + SAVE_SUPPLIES))[k] |= t->supplies[k];
  for (u32 k = 0; k < MACHINES; k++)
    if (t->machines[k] != (AT_MACHINE | n)) {
      if (q[Q_MACHINES + k] == (AT_MACHINE | n)) q[Q_MACHINES + k] = NOBODY_AT; /* their word may have come before an older one here */
    } else if (!(q[Q_MACHINES + k] & AT_MACHINE) && frames < shared + GOALS_AT) { /* with time left for that */
      q[Q_MACHINES + k] = AT_MACHINE | n;
    }
  for (u32 k = 0; k < 4; k++)
    if (t->delivered[k].item) hear(n, NEWS_DELIVERED, t->delivered[k].item, t->delivered[k].count, 0);
  /* The part a pact asks for: before its monster falls here, or it fell with the part whole (watch_break). */
  for (u32 k = 0; k < 2; k++) {
    const struct goal *g = &t->goals[k];
    if ((g->flags & GOAL_BREAK) == GOAL_BREAK && g->flags & GOAL_MET && (u32)g->left < 8 && g->id < EM_SPECIES)
      q[QUEST_BROKEN + g->id] |= (u8)(1u << g->left);
  }
  if (rf_pact_deal_late) rf_pact_deal_late(&t->pact);
  /* Before a slain monster is, so its track waits for nobody who's past it. */
  for (u32 k = 0; k < TRACKS; k++)
    for (s32 at = 0; at <= t->track[k] && at < track(k)[T_COUNT]; at++) hear(n, NEWS_TRACK, (s32)k, at, 0);
  for (u32 k = 0; k < t->records; k++) {
    const struct slain *s = &t->slain[k];
    const u8 *r = records(same_record, (void *)s);
    if (!r || *(const s8 *)(r + SPAWN_LEFT) <= s->left || !(r[SPAWN_STATE] & SPAWN_NEXT) || still_to_come(r)) continue;
    if (s->state & SPAWN_CAPTURED) { /* its game says so first (settle) */
      if (rf_pact_captured) rf_pact_captured((u32)s->em, s->index); /* at once: another's game may have it fall first */
      if (!caught[n][k].at || caught[n][k].left != s->left) caught[n][k].at = frames, caught[n][k].left = s->left;
      if (frames - caught[n][k].at < CAUGHT_BY) continue;
    }
    hear(n, NEWS_SLAIN, s->index, (s32)((u32)(u8)s->left << 8 | (s->area & 0xff)), 0);
  }
  if (frames < shared + GOALS_AT) return;
  for (u32 k = 0; k < 2; k++) {
    const struct goal *mine = (const struct goal *)(q + QUEST_GOALS) + k;
    if (open_goal(mine, t, k) && t->goals[k].flags & GOAL_MET) hear(n, NEWS_GOAL, 0, 0, (s32)k);
  }
}

/*
 * The faints and what's left of a count: the game's own messages of these say
 * one more, not how many in all, so another's that's further on may only mean
 * that its message is still on its way. It isn't once both have held for this long.
 */
#define HOLDS (3 * SECOND)
static u32 holds(u32 k, s32 mine, s32 theirs) {
  if (between[k].mine != mine || between[k].theirs != theirs || mine == theirs) {
    between[k].mine = mine;
    between[k].theirs = theirs;
    between[k].since = 0;
    return 0;
  }
  return ++between[k].since >= HOLDS;
}
static void even_out(void) {
  u8 *q = *rf_quest;
  owing = 0;
  s32 most = faints;
  for (u32 n = 0; n < count(); n++)
    if (n != own() && players[n].tells && players[n].quest.faints > most) most = players[n].quest.faints;
  /* The most of the two, not both together: that could fail the quest as they meet. Never the last. */
  const u32 more = penalty > 0 && paid > penalty;
  if (more && most > faints) owing = 1;
  if (holds(0, faints, most) && more) {
    paid = *(s32 *)(q + QUEST_REWARD) = paid - penalty;
    faints++;
  }
  for (u32 k = 0; k < 2; k++) {
    struct goal *mine = (struct goal *)(q + QUEST_GOALS) + k;
    if (!(mine->flags & GOAL_HUNT)) continue;
    s32 least = mine->left;
    for (u32 n = 0; n < count(); n++) {
      if (n == own() || !players[n].tells || !open_goal(mine, &players[n].quest, k)) continue;
      if (players[n].quest.goals[k].left < least) least = players[n].quest.goals[k].left;
    }
    if (least < mine->left) owing = 1;
    if (holds(1 + k, mine->left, least) && frames >= shared + GOALS_AT) mine->left = (s16)least;
  }
}

/* How far a player was with a slot's track as they met: none has one, or all do. */
static s32 met_at(u32 n, u32 slot) {
  return slot >= TRACKS ? 0 : n == own() ? met.track[slot] : players[n].quest.met_track[slot];
}
/* Those who met, a bit a player, at the monster in a slot this copy was at. */
static u32 level(u32 slot) {
  u32 bits = 0;
  for (u32 n = 0; n < count(); n++)
    if (halves[n] && !(left >> n & 1) && (n == own() || players[n].tells) && met_at(n, slot) == met_at(own(), slot)) bits |= 1u << n;
  return bits;
}
/* Whose game runs the monster in a slot, of `among`: one whose copy is further on with it, else of the half that goes on. */
static u32 runner(u32 slot, u32 among) {
  s32 best = -1;
  u32 who = first_of(keep);
  for (u32 n = 0; n < count(); n++) {
    if (!(among >> n & 1)) continue;
    const s32 is = (met_at(n, slot) + 1) * 4 + ((n == own() ? met.over : players[n].quest.met_over) >> slot & 1) * 2 + (keep >> n & 1);
    if (is > best) best = is, who = n;
  }
  return who;
}

static void run_by(u8 *m, u32 player) {
  m[MONSTER_CONTROLLED] = 0;
  m[MONSTER_OWNER] = (u8)player; /* until its own game says */
}
static void say_mine(u8 *m) {
  static u8 me;
  me = (u8)own();
  if (captured(m)) /* since it was, others may have been told of something else */
    for (u32 k = 0; k < 2; k++) m[MONSTER_SAYS + k] = m[UNIT_ACTION_GROUP + k];
  void (*send)(const u8 *, u32, u32, const u8 *) = (void (*)(const u8 *, u32, u32, const u8 *))rf_rejoin_monster;
  send(m, PACKET_OWNER, 0, &me);
  if (slain_or_captured(m)) send(m, PACKET_REACTION, 0, &me); /* which doesn't say its area */
}

/* As they met, each large monster one game runs: the others stop, and it says how it is. */
static void share_out(void) {
  const u32 since = frames - shared + 1;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    u8 *m = monster(k);
    if (!m || !m[MONSTER_CONTROLLED]) continue;
    if (since == 1) {
      const u32 by = runner(k, level(k));
      if (!(halves[own()] >> by & 1)) run_by(m, by);
    } else if (!tracked(k) && (since == TELL_AT || since == TELL_AGAIN)) say_mine(m);
  }
}

/*
 * The monsters that come one after another, while not everyone is at the same one. Each game gets
 * to the next by itself, once the last one's body is gone, which only happens where it's run. The
 * game's own rules of who runs one don't know of that: it comes out as the first player's, and is
 * handed to whoever stands in its area. So of those at the same one, one runs it: who had it first.
 */
static void watch_tracks(void) {
  for (u32 t = 0; t < TRACKS; t++) {
    const u8 *m = monster(t);
    const s32 who = m ? *(const s16 *)(m + MONSTER_RECORD) : -1;
    if (at_it[t].who != who) at_it[t].who = (s16)who, at_it[t].age = 0;
    else if (at_it[t].age < AGED) at_it[t].age++;
  }
}
/* The others there who have this copy's monster of a track out, or (`it` 0) another or none yet, a bit a player. */
static u32 with(u32 t, u32 it) {
  u32 bits = 0;
  for (u32 n = 0; tracked(t) && n < count(); n++) {
    if (n == own() || !(have() & ~left & 1u << n) || !players[n].tells) continue;
    const struct told *is = &players[n].quest;
    if ((is->track[t] == (s8)track(t)[T_CURRENT] && is->out[t] == (u8)at_it[t].who) == it) bits |= 1u << n;
  }
  return bits;
}
/* The one in a track's slot is the last one's still, out of sight: it stays until every hunter there has the next one's files. */
static u32 left_over(u32 t) {
  const u8 *r = track(t)[T_CURRENT] < WAVES ? ((const u8 *const *)(track(t) + T_RECORD))[track(t)[T_CURRENT]] : 0;
  return rf_in_ram_words(r) && at_it[t].who != (s16) * (const u16 *)(r + SPAWN_INDEX);
}
static s32 age_of(u32 t, u32 n) { return n == own() ? at_it[t].age : players[n].quest.at_it[t] & AGED; }
/* Who has had it the longest: what they say is some frames old, so about as long is the first player. */
static u32 eldest(u32 t, u32 among) {
  u32 who = first_of(among);
  for (u32 n = who + 1; n < count(); n++)
    if (among >> n & 1 && age_of(t, n) > age_of(t, who) + HANDOVER) who = n;
  return who;
}
static u32 runs(u32 t, u32 among) {
  u32 bits = 0;
  for (u32 n = 0; n < count(); n++)
    if (among >> n & 1 && players[n].quest.at_it[t] & RUNS) bits |= 1u << n;
  return bits;
}
static void one_runs_it(u32 t) {
  if (!tracked(t)) return;
  u8 *m = monster(t);
  if (m && left_over(t)) m = 0;
  const u32 there = m ? with(t, 1) : 0, by = runs(t, there), me = 1u << own();
  for (u32 n = 0; n < count(); n++) {
    u16 *since = &at_it[t].with[n];
    if (!(there >> n & 1)) *since = 0;
    else if (*since < TELL_AGAIN && (++*since == TELL_AT || *since == TELL_AGAIN) && m[MONSTER_CONTROLLED]) say_mine(m);
  }
  if (!m) return;
  const u32 mine = m[MONSTER_CONTROLLED];
  if (mine ? !by : by) {
    at_it[t].wrong = 0;
    return;
  }
  const u32 wrong = ++at_it[t].wrong;
  if (!mine) {
    if (wrong < HANDOVER || eldest(t, there | me) != own()) return;
    m[MONSTER_CONTROLLED] = 1;
    m[MONSTER_OWNER] = (u8)own();
    say_mine(m);
  } else if (eldest(t, by | me) != own() ? at_it[t].age < HANDOVER || wrong >= HANDOVER : wrong >= 2 * HANDOVER && first_of(by) < own()) {
    /* Each may take itself for the eldest, by words some frames old: then it's the first player's. */
    run_by(m, first_of(by));
  } else return;
  at_it[t].wrong = 0;
}
/* Everyone is at the same monster of each track, alive or not, and one game runs it and has said how it is. */
static u32 level_now(void) {
  for (u32 t = 0; t < TRACKS; t++) {
    u8 *m = monster(t);
    if (with(t, 0)) return 0;
    const u32 there = with(t, 1);
    if (!m || !there) continue;
    if (left_over(t)) return 0;
    if (bits_in(runs(t, there)) + (m[MONSTER_CONTROLLED] != 0) != 1) return 0;
    for (u32 n = 0; n < count(); n++)
      if (there >> n & 1 && (at_it[t].with[n] < TELL_AGAIN || !(players[n].quest.at_it[t] & FALLEN) != !slain_or_captured(m))) return 0;
  }
  return 1;
}

/* Those who met, but for this hunter and any who has left, and which of them have said how far they were as they let the others in. */
static u32 back_of(u32 *met_with) {
  u32 said = 0;
  *met_with = 0;
  for (u32 n = 0; n < count(); n++) {
    if (n == own() || !halves[n] || left & 1u << n) continue;
    *met_with |= 1u << n;
    if (players[n].tells && players[n].quest.back) said |= 1u << n;
  }
  return said;
}

static void settle(void) {
  u32 met_with;
  const u32 said = back_of(&met_with);
  /* Again for a word that was late: every game is to go by the same ones. */
  if (shared ? said & ~knew : said == met_with || frames >= SHARE_BY) {
    shared = frames;
    knew = said;
  }
  if (shared) {
    share_out();
    for (u32 t = 0; t < TRACKS; t++) one_runs_it(t);
    for (u32 n = 0; n < count(); n++)
      if (took & 1u << n) take_in(n);
    took = 0;
    even_out();
  }
  /*
   * The lowest clock is everyone's: one that goes up is a new quest to the
   * features (rf_clock_restarted), which would ask for pacts and roll elites
   * again. A clock is higher when it's said than when it's heard. Past a time
   * warning, the game gives it then: it counts those left itself (Q_WARNINGS).
   */
  for (u32 n = 0; n < count(); n++)
    if (n != own() && fresh(n) && players[n].last.stage == BACK && players[n].last.clock < *clock())
      *clock() = players[n].last.clock;
}

static struct said out; /* static: the pad hook runs on the game's stack */
static u32 byes; /* times it's still to say it has left */
static void say(void) {
  static const u8 all[6] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
  out.clock = *clock();
  out.have = (u8)have();
  out.hears = (u8)hears();
  out.stage = (u8)stage;
  out.left = (u8)left;
  rf_net_send(rf_net_sock, all, NET_PORT_SHARED, &out, sizeof out);
}

/*
 * Off the quest, or done with it: says so for a while, in the hall too, and
 * once it's signed in again. One of
 * a whole party as well, or one who abandons it would be waited for as lost.
 */
static void say_left(void) {
  static const u8 all[6] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
  if (!byes || deaf >= LIVE || !rf_net_up() || !rf_net_ready(&seen) || said_in++ % SAY_EVERY) return;
  byes--;
  out.stage = LEFT;
  rf_net_send(rf_net_sock, all, NET_PORT_SHARED, &out, sizeof out);
}

static void say_able(void) {
  static const u8 all[6] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
  static struct able me = {MAGIC_ABLE, 0, 0, VERSION, {0, 0}};
  me.hunt = hunt_key();
  me.player = (u8)own();
  rf_net_send(rf_net_sock, all, NET_PORT_SHARED, &me, sizeof me);
}

static const u8 server[6] = RF_BEACON_BSSID;
static void listen(void) {
  const u32 key = hunt_key();
  for (const struct rf_net_packet *p = rf_net_next(0); p; p = rf_net_next(p)) {
    deaf = 0;
    if (packets < KNOWN && rf_same(p->mac, server, 6)) packets++;
    const struct told *t = (const struct told *)p->data;
    if (p->length >= TOLD_HEAD && t->magic == MAGIC_QUEST) {
      if (t->hunt != key || !key || t->player >= count() || t->player == own()) continue;
      if (t->records > MOST_SLAIN || p->length != TOLD_HEAD + t->records * sizeof *t->slain) continue;
      if (t->version != VERSION || stage < LINKING || !rf_same(p->mac, mac(t->player), 6)) continue;
      if (stage == BACK && gone() >> t->player & 1) continue; /* lost again: what they come to is for the next meeting */
      for (u32 k = 0; k < p->length / 4; k++) ((u32 *)&players[t->player].quest)[k] = p->data[k];
      players[t->player].tells = 1;
      took |= 1u << t->player;
      continue;
    }
    const struct able *is = (const struct able *)p->data;
    if (p->length == sizeof *is && is->magic == MAGIC_ABLE) {
      if (is->hunt == key && key && is->player < count() && is->version == VERSION && rf_same(p->mac, mac(is->player), 6)) {
        if (!(able & 1u << is->player)) able_in = 0; /* they may have come after this last said it */
        able |= 1u << is->player;
      }
      continue;
    }
    const struct said *in = (const struct said *)p->data;
    if (p->length != sizeof *in || in->magic != MAGIC || in->hunt != key || !key) continue;
    if (in->player >= count() || in->player == own() || !rf_same(p->mac, mac(in->player), 6)) continue;
    if (in->stage == LEFT) {
      left |= 1u << in->player;
      players[in->player].speaks = 0;
      continue;
    }
    if (in->version != VERSION) continue;
    able |= 1u << in->player;
    left &= ~(1u << in->player);
    for (u32 n = 0; n < count(); n++) /* but for one this game has, or hears itself */
      if (in->left & gone() & 1u << n && !fresh(n)) left |= 1u << n;
    for (u32 k = 0; k < sizeof *in / 4; k++) ((u32 *)&players[in->player].last)[k] = p->data[k];
    players[in->player].quiet = 0;
    players[in->player].speaks = 1;
  }
}

static void forget(void) {
  rf_zero(players, sizeof players);
  stage = WHOLE;
  rf_rejoin_failed = 0;
  frames = steady = rest = said_in = lost = keep = missing = asked = made = 0;
  took = owing = 0;
}

/* Whether anyone it hears is past a stage. */
static u32 asks(u32 past) {
  for (u32 n = 0; n < count(); n++)
    if (n != own() && fresh(n) && players[n].last.stage > past) return 1;
  return 0;
}

static void pad(u8 *ctrl) {
  (void)ctrl;
  deaf++;
  if (!on_quest() || over()) {
    /* In the middle of a try: with the quest gone what was loaded is too, but not the links. It's there yet as the net goes. */
    if (stage >= LINKING && stage < BACK && quest_there()) give_up();
    else if (stage >= LINKING && stage < BACK)
      for (u32 n = 0; n < PARTY; n++)
        if (lost & 1u << n) ((void (*)(s32 *))rf_rejoin_close)((s32 *)(link(n) + LINK_SOCKET));
    if (stage) forget();
    /* Signing in still, on the way back to the hall too, for as long as the net is up: it may have left the group already. */
    if (rf_net_ready(&seen) && rf_net_next(0)) deaf = 0;
    if (!rf_net_up()) {
      /* On its way down since a try that has worked: the game is to leave the group (signed_in). */
      if (tried && !listed_nobody()) *(u32 *)(rf_net_link + NET_EVENTS) &= ~HEARD_DISCONNECT;
      sign_in_no_more();
    } else if (alone) sign_in();
    if (!on_quest()) {
      faints = 0, paid = 0;
      able = quit = able_in = begun = 0;
      rf_zero(players, sizeof players); /* heard on the last quest, they may not be on the next */
      hud_forget();
    }
    say_left();
    return;
  }
  watch_faints();
  watch_tracks();
  watch();
  byes = BYES;
  out.magic = MAGIC;
  out.version = VERSION;
  out.hunt = hunt_key();
  out.player = (u8)own();
  for (u32 n = 0; n < PARTY; n++)
    if (players[n].quiet < 0xffff) players[n].quiet++;
  /*
   * Once begun, until the network lists somebody and something comes in: a
   * hunter may be heard before they're signed in, and a login may be there
   * with no relay. Only with Whetstone's server, which is always listed: on another
   * nobody is once the others have gone. And once every link is gone, as it closes them.
   */
  if (stage < LINKING && !held_up() && (alone || (packets >= KNOWN && hears() == 1u << own() && have() == 1u << own() && (missed() || cut)))) sign_in();
  const u32 net = rf_net_ready(&seen);
  if (!net) { /* what was heard ages all the same, and a try's time runs */
    steady = 0;
    if (stage >= LINKING && stage < BACK && ++frames >= GIVE_UP) give_up();
    return;
  }
  if (net == 2) able_in = 0; /* the server knows nothing of a new login */
  /*
   * The server takes it for the whole party being in the quest, and no longer lets one go
   * who's silent as it loads (CTL_LOADING_IDLE_MS), whom the others' games wait for.
   */
  if (begun && !able_in--) {
    say_able();
    able_in = ABLE_EVERY;
  }
  listen();
  look_who_can();
  frames++;
  if (stage >= LINKING && stage < BACK && lost & left) give_up(); /* one of them has gone home */
  switch (stage) {
    case WHOLE:
      if (missed()) to(APART);
      break;
    case APART: {
      if (!missed()) {
        to(WHOLE);
        break;
      }
      if (rest) {
        rest--;
        break;
      }
      const u32 all = everyone();
      steady = gone() & all && agreed(all) ? steady + 1 : 0;
      if (steady < STEADY) break;
      steady = 0;
      begin(all);
      break;
    }
    case LINKING:
      linking();
      break;
    case LOADING:
      loading();
      break;
    case READY:
      if (all_ready()) let_in();
      break;
    case BACK:
      settle();
      /* With one lost again the others see to the monsters they aren't both at first: they'd be taken for each other's. */
      if (shared && frames >= shared + AFTER && ((level_now() && (!owing || lost_again())) || frames >= CATCH_UP)) to(missed() ? APART : WHOLE);
      break;
  }
  if (stage >= LINKING && stage < BACK && frames >= GIVE_UP) give_up();
  /*
   * A whole party says nothing on its quest, so nothing here changes what the
   * game does until it's split; one who lost nobody, or is done, answers those who aren't.
   */
  if ((stage == WHOLE && !asks(WHOLE)) || said_in++ % SAY_EVERY) return;
  say();
  if (stage >= READY || (stage <= APART && asks(READY - 1))) tell();
}

/*
 * A member's word of who's gone, which the game acts on: one who hasn't let
 * the lost in yet would have this game drop them again.
 */
static void gossip(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (c->handled || c->site != (u32)rf_rejoin_gossip_site || stage != BACK) return;
  u8 *states = (u8 *)c->args[1];
  for (u32 n = 0; n < count(); n++)
    if (states[n] == GONE) states[n] = HERE;
}

/*
 * A packet of a monster names no more than its slot. From a copy at another monster of the track it's of
 * another one than stands there: it would have a slain one up again with that one's health.
 */
#define PACKET_SLOT 4
static void packet(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (c->handled || c->site != (u32)rf_rejoin_packet_site || stage < READY || stage > BACK || !on_quest()) return;
  const u32 n = c->args[1] & 0xff, slot = ((const u8 *)c->args[2])[PACKET_SLOT];
  if (slot >= TRACKS || n >= count() || !players[n].tells || !track(slot)[T_COUNT]) return;
  const u8 *m = monster(slot); /* nor to the last one, while the next is still coming out */
  if (m && players[n].quest.track[slot] == (s8)track(slot)[T_CURRENT] && players[n].quest.out[slot] == (u8)m[MONSTER_RECORD]) return;
  c->handled = 1;
  c->result = 0;
}

/*
 * The game's own settling of who runs a monster, every frame for each: a claim where its last one is
 * gone, and a handover to whoever is in its area. For those at another monster of the track it's as if they weren't there.
 */
static void settling(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (c->handled || c->site != (u32)rf_rejoin_settle_site || stage != BACK || !on_quest()) return;
  u8 *m = (u8 *)c->args[0];
  u32 t = 0;
  while (t < TRACKS && monster(t) != m) t++;
  const u32 away = t < TRACKS ? with(t, 0) : 0, by = runs(t, t < TRACKS ? with(t, 1) : 0);
  if (!away) return;
  if (by && !m[MONSTER_CONTROLLED]) m[MONSTER_OWNER] = (u8)first_of(by); /* or it's claimed as it comes out, and said to be whole */
  u8 was[PARTY];
  for (u32 n = 0; n < PARTY; n++) {
    was[n] = record(n)[0];
    if (away >> n & 1) record(n)[0] = 0;
  }
  ((void (*)(u8 *))c->game)(m);
  for (u32 n = 0; n < PARTY; n++) record(n)[0] = was[n];
  c->handled = 1;
}

/*
 * Another's game says that a monster was slain. One of a track that isn't out here yet would count at once, and come out
 * all the same: it falls once it's out (take_in).
 */
static void news(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (c->handled || c->site != (u32)rf_rejoin_news_site || stage != BACK || !on_quest()) return;
  const struct news *is = (const struct news *)c->args[2];
  if (is->kind != NEWS_SLAIN) return;
  for (u32 t = 0; t < TRACKS; t++)
    for (u32 at = 0; at < track(t)[T_COUNT] && at < WAVES; at++) {
      const u8 *r = ((const u8 *const *)(track(t) + T_RECORD))[at];
      if (*(const u16 *)(r + SPAWN_INDEX) == (u16)is->a && r[SPAWN_STATE] & SPAWN_NEXT && still_to_come(r)) c->handled = 1;
    }
}

/* The hall's group, as the game connects to it: hall-marks.c may have handled the call, so whether or not it has. */
static void connecting(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (!rf_hall_netconf || c->game != rf_hall_netconf) return;
  const u8 *params = (const u8 *)c->args[0];
  if (!params) return;
  const u32 action = *(const u32 *)(params + NETCONF_ACTION);
  const u8 *name = *(const u8 *const *)(params + NETCONF_ADHOC);
  if (!name || (action != NETCONF_CONNECT && action != NETCONF_JOIN)) return;
  rf_zero(hall, sizeof hall);
  for (u32 k = 0; k < 8; k++) hall[RF_SCAN_NAME + k] = name[k];
}

static void quest_frame(u8 *hud) {
  (void)hud;
  begun = 1;
}

void rf_hunt_rejoin_init(u32 reason, u8 *at) {
  (void)reason;
  (void)at;
  forget();
  sign_in_no_more();
  rf_on(RF_HOOK_PAD, pad);
  rf_on(RF_HOOK_QUEST_FRAME, quest_frame);
  rf_on(RF_HOOK_MENU, gossip);
  rf_on(RF_HOOK_MENU, packet);
  rf_on(RF_HOOK_MENU, settling);
  rf_on(RF_HOOK_MENU, news);
  rf_on(RF_HOOK_MENU, connecting);
  hud_forget();
  rf_on(RF_HOOK_HUD, show);
}
