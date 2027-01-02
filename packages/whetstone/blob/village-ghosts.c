/*
 * Village ghosts (the Online setting, online.play): other players on
 * Whetstone's ad hoc server run around Pokke Village as translucent, bare
 * hunters, or solid ones (Village hunters, online.villageHunters: drawn only). src/patches/village-ghosts.ts finds the addresses below.
 *
 * The village runs the Gathering Hall's own hunter machinery: a spawn queue
 * (a static FIFO of 0x84-byte entries) that the hall object works through
 * each frame, and a players table whose records 1-5 are free offline. A
 * ghost is player p's record and unit: spawned through the queue with a bare
 * look (inner wear, no weapon), shown (the game hides a remote hunter), kept
 * translucent (the game fades alpha up to opaque each frame), placed where
 * its peer is, and turned and animated by the game's own follow code, which
 * walks or runs a remote hunter towards a target point by its distance.
 *
 * Peers come in through rf_ghost_box's peers: the network fills them, or
 * a debugger does. The local hunter's own state is its self, each frame.
 *
 * The network: "Online" in the START menu's Whetstone window joins an ad
 * hoc group of its own (GROUP) with the game's own net code, the way the
 * Gathering Hall does but with no dialog where it can (join_direct), and
 * opens a PDP socket on NET_PORT_GHOSTS. First it scans: Whetstone's server
 * lists a group of its own, the beacon (beacon.h), to a Whetstone disc, and on any other
 * server the row says REFUSED, or LAN on a local one (ppsspp-setup.c), where
 * only the hall works, and the net goes down again. Each player sends its self (every other
 * frame while it moves, twice a second while it stands) and, now and then,
 * its name and equipment to the server's hub, which passes them on to the
 * others, and reads everyone else's; a peer is known by its MAC. Off leaves
 * the group and shuts the net down again. While it's on, the row's help
 * counts the others heard, and those of them in the local hunter's place.
 *
 * The connect dialog only starts in the village with no quest taken. A
 * quest holds the system's volatile memory (sceKernelVolatileMemLock, from
 * its departure to its end), which the dialog takes before it runs: started
 * in a quest, it waits until the quest ends, and a dialog nobody runs any
 * more keeps the game's save dialog from starting ("Checking for Memory
 * Stick Duo" for good, or a save error). So Online set in a quest, or with
 * one taken, joins once the hunter is back in the village with none. And a
 * join that's given up on (its time is up, or the row is set OFF) while its
 * dialog is open runs the dialog to its end first (NET_SHUT): the system has
 * no way to stop one, but the player can cancel it, and PPSSPP's gives up
 * by itself after 15 s and waits for Back.
 *
 * Leaving on a village quest takes the net down (NET_ON, `departed`), and it
 * comes up again back in the village: a village quest is played alone, and
 * PPSSPP doesn't change its speed (fast-forward) while adhocctl is connected.
 *
 * The socket also carries link.c's packets (Link to Discord), to and from
 * the beacon's MAC, which Whetstone's server announces in the group.
 */
/* @fpu */
#include "beacon.h"
#include "ghost-gear.h"
#include "ghost-gesture.h"
#include "away.h"
#include "languages.h"
#include "net.h"
#include "net-keep.h"

/* Found per disc. */
extern u8 *const rf_ghost_players[]; /* the players table's global */
extern u8 *const rf_ghost_units[];   /* the unit manager's global */
extern u8 *const rf_ghost_queue[];   /* the spawn queue's global */
extern const u8 rf_ghost_begin[];   /* begin(type, product): bring-up, type 1 ad hoc */
extern const u8 rf_ghost_tick[];    /* tick(): a step of the phase under way */
extern const u8 rf_ghost_join[];    /* join(name8): connect to a group */
/* Joins a group from its scan entry. The game doesn't import it (src/patches/more-imports.ts, ADHOC_JOIN): 0 where it couldn't be added. */
__attribute__((weak)) s32 sceNetAdhocctlJoin(const void *entry);
extern const u8 rf_ghost_leave[];   /* leave(): disconnect and shut the net down */
extern const u8 rf_ghost_disconnect[]; /* sceNetAdhocctlDisconnect */
extern const u8 rf_ghost_del_handler[];
extern const u8 rf_ghost_ctl_term[];   /* sceNetAdhocctlTerm */
extern const u8 rf_ghost_adhoc_term[]; /* sceNetAdhocTerm */
extern const u8 rf_ghost_net_term[];   /* sceNetTerm */
extern const u8 rf_ghost_scan[];       /* sceNetAdhocctlScan */
extern const u8 rf_ghost_scan_info[];  /* sceNetAdhocctlGetScanInfo */
extern const u8 rf_ghost_add_handler[]; /* sceNetAdhocctlAddHandler */
extern const u8 rf_ghost_netconf[];    /* sceUtilityNetconfInitStart: join's dialog, a call hall-marks.c's part hooks */
extern const u8 rf_ghost_netconf_status[]; /* sceUtilityNetconfGetStatus: 0 once no dialog is open */
extern const u8 rf_ghost_netconf_update[]; /* sceUtilityNetconfUpdate */
extern const u8 rf_ghost_netconf_shut[];   /* sceUtilityNetconfShutdownStart */
extern u8 *const rf_ghost_save_task[];     /* the global holding the save dialogs' object */
extern const u8 rf_ghost_savedata_init[];   /* sceUtilitySavedataInitStart */
extern const u8 rf_ghost_savedata_status[]; /* sceUtilitySavedataGetStatus */
extern const u8 rf_ghost_msg_init[];        /* sceUtilityMsgDialogInitStart */
extern const u8 rf_ghost_msg_status[];      /* sceUtilityMsgDialogGetStatus */
extern const u8 rf_ghost_osk_status[];      /* sceUtilityOskGetStatus */
extern u8 *const rf_ghost_town[];          /* the global holding the town object: its state, the quest-taken flag */
extern const u8 rf_ghost_auto[];           /* the disc's Auto-connect, + 1: 1 off, 2 on */
extern const u8 rf_ghost_solid[];          /* the disc's Village hunters, + 1: 1 ghosts, 2 normal */
extern const u8 rf_ghost_print[];      /* print(hud, x, y, string): queues a UTF-16 string; the name tags' calls */
extern const u8 rf_ghost_project[];    /* project(camera, float out[4], const float in[4]): a world point to the screen */
extern const u8 rf_village_menu_id[] __attribute__((weak)); /* menu.c's: where the village menu's last row's label ID is */
__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);
/* hunter-marks.c's (weak: online.marks off): a copy's tag, its name at (x, y) in glyphs glyph_w wide, gets its mark. */
__attribute__((weak)) void rf_marks_tag(u32 layer, const u8 *mac, s32 x, s32 y, u32 glyph_w);
/* link.c's. */
void rf_link_init(void);
void rf_link_frame(void);
void rf_link_off(void);
void rf_link_packet(const u8 *in, u32 size);
/* release-notice.c's. */
void rf_release_frame(void);
void rf_release_off(void);
void rf_release_packet(const u8 *in, u32 size);

#define TOWN_START 12
#define SAVE_RUNNING_SAVEDATA 0x970
#define SAVE_RUNNING_MSG 0x971
/* sceUtilityNetconfGetStatus: the dialog's steps. */
#define DIALOG_INIT 1
#define DIALOG_RUNNING 2
#define DIALOG_FINISHED 3
#define DIALOG_SPEED 2 /* sceUtilityNetconfUpdate's argument, as the net code passes it */

/* The lobby's queue (game.h's LOBBY_*), as the village uses it. */
#define Q_DESPAWN 2
#define RECORD_TO 0x88
#define ARMOUR 0x3c /* five armour slots, to 0x78 */
#define ARMOUR_END 0x78
#define GEAR_BYTES (ARMOUR_END - PLAYER_EQUIPMENT) /* a record's equipment: its weapon and armour */
#define BARE_CLASS 5

/*
 * A name tag: the village prints each hunter's name over its head from the
 * players table's own hunter record (+0x4A0, the save's: the name is 8
 * UTF-16 characters and an end, 0x12 bytes) whoever the hunter is, since
 * only the Gathering Hall's real players have a name of their own. The
 * tag's two print calls (print_name, EU 0x08835874 and 0x088359B8) are
 * taken by hook 8 (src/patches/village-ghosts.ts): a ghost's gets its
 * peer's name instead.
 *
 * The crowd's copies get tags too (rf_ghost_tags, below), once a frame,
 * before the tag loop's first.
 */
#define NAME_CHARS 8
#define NAME_WORDS 10 /* u16s a name takes in the box and the packet, the end and a pad included */
#define TAG_COLOUR 0x44bc /* the players table's byte the tag loop picks its text colour by, offline */
#define TAG_HEAD 190.0f   /* the tag is this far above the unit's origin, its feet */
#define TAGS 8            /* copies named: the nearest drawn (a tag is two of the printer's 128 runs a layer) */

/* A unit. */
#define QUEUED 0x2            /* FLAGS: queued to draw this frame */
#define SEE_THROUGH_LAYER 7   /* the draw layer of see-through hunters */
#define ALPHA 0x230
#define FADE_STEP 0x10
#define POSITIONS 3
static const u16 positions[POSITIONS] = {0x40, 0x200, 0x210}; /* x, y, z floats */

/*
 * Players heard: up to 63 others. None of them gets a unit of its own (the
 * village's equipment loader has buffers for players 0-3 only, and its unit
 * heap room for about 8 hunters). Instead three hidden template hunters,
 * players 1-3, idle, walk and run where the local hunter is, and every peer
 * is drawn from them: the crowd, below.
 */
#define PEERS 63
#define TEMPLATES 3
#define GHOST_ALPHA 0x80
#define TIMEOUT 120     /* frames without news before a ghost goes */
#define SPAWN_WAIT 180  /* frames a spawn has to show up, once the queue is done with it */
#define SETTLE 20       /* frames in a new place before ghosts are queued there */
#define WALK_REACH 80.0f
#define RUN_REACH 300.0f
#define IDLE_BELOW 0.3f /* units a frame */
#define RUN_FROM 8.0f   /* the local hunter moves 5.5 a frame at any tilt past half, in action 0x100 */

/*
 * The follow code (EU 0x09AAE308) picks an action from the unit's action byte
 * (+0x299: 0 idle, 1 walk, 2 run, 4 stop) and the distance to its target:
 * idle or stop go to walk past 20 and run past 150; walk goes to run past
 * 150 and to stop under 1; run only goes to stop, under 1, and a nearer target
 * (even 10) leaves it running. So walk after run takes a frame of target on
 * the unit (distance 0) in between.
 */
#define ACT_WALK 1
#define ACT_RUN 2
/* A peer's `move`: 0 unknown (a debugger's: go by speed), then the action. */
#define MOVE_IDLE 1
#define MOVE_WALK 2
#define MOVE_RUN 3
#define MOVE_GONE 4 /* in a packet with in_village 0: Online is going off */
#define LIVE 300    /* frames a peer counts as online after its last packet */

/*
 * A peer, as the network (or a debugger) writes it. `seq` changes with each
 * update; `sex` 0 male, 1 female; `dx`/`dz` the way it last moved, with
 * `speed` the distance it moved a frame. `move` is what its unit was doing:
 * 0 unknown (a debugger's: go by `speed`), 1 idle, 2 walk, 3 run (the
 * local hunter's stick is a walk at any tilt past half).
 */
struct rf_ghost_peer {
  u32 seq;
  u8 active, sex, stage, move;
  float x, y, z;
  float dx, dz, speed;
};

/* rf_ghost_self: the local hunter's own state, for the network to send. */
struct rf_ghost_self {
  u32 seq;
  u8 in_village, sex, stage, move;
  float x, y, z;
  float dx, dz, speed;
};

/*
 * A debugger finds these by the magic and writes peers directly: self at +4,
 * net +0x24, want +0x28, peers +0x2C (0x20 each), names +0x80C (0x14 each),
 * gear +0xD14 (0x48 each), then the equipment's counters from +0x1ECC.
 */
struct rf_ghost_box {
  u32 magic; /* 'GHST' */
  struct rf_ghost_self self;
  u32 net;  /* NET_* */
  u32 want; /* the START menu's setting: 1 on */
  struct rf_ghost_peer peers[PEERS];
  u16 names[PEERS][NAME_WORDS]; /* each peer's name, UTF-16, ended by a 0 */
  u32 copies;                   /* the crowd's copies drawn last frame (+0xCF8) */
  u32 poses;                    /* the poses skinned, a bit each */
  u32 frames;                   /* the crowd's draws */
  u32 seen, behind, room;       /* last frame: peers here, copies behind the camera, list words left */
  u32 fars;                     /* last frame: copies drawn with the far mesh */
  u8 gear[PEERS][GEAR_BYTES];   /* each peer's equipment: its record's bytes +0x30 to +0x78 */
  u32 worn;                     /* last frame: copies drawn in their equipment (+0x1ECC) */
  struct rf_gear_stats cache;   /* the equipment's cache (ghost-gear.h) */
  u32 cache_cap;                /* a debugger's: the cache takes this many bytes at most; 1 for none */
  u8 gesture;                   /* the local hunter's, with its turn (ghost-gesture.h), 0 for none */
  u8 gestures[PEERS];           /* each peer's (+0x1EED) */
};
_Static_assert(sizeof(struct rf_ghost_peer) == 0x20, "peer");
_Static_assert(sizeof(struct rf_ghost_self) == 0x20, "self");
_Static_assert(__builtin_offsetof(struct rf_ghost_box, net) == 0x24, "net");
_Static_assert(__builtin_offsetof(struct rf_ghost_box, peers) == 0x2c, "peers");
_Static_assert(__builtin_offsetof(struct rf_ghost_box, names) == 0x80c, "names");
_Static_assert(__builtin_offsetof(struct rf_ghost_box, copies) == 0xcf8, "copies");
_Static_assert(__builtin_offsetof(struct rf_ghost_box, fars) == 0xd10, "fars");
_Static_assert(__builtin_offsetof(struct rf_ghost_box, gear) == 0xd14, "gear");
_Static_assert(GEAR_BYTES == 72, "gear");
_Static_assert(__builtin_offsetof(struct rf_ghost_box, worn) == 0x1ecc, "worn");

struct rf_ghost_box rf_ghost_box = {0x54534847};

/* The cache's counters into the box. Word by word: a struct's copy would call memcpy, which the blob hasn't. */
static void gear_stats(void) {
  const volatile u32 *from = (const volatile u32 *)&rf_gear_stats;
  u32 *to = (u32 *)&rf_ghost_box.cache;
  for (u32 k = 0; k < sizeof rf_gear_stats / 4; k++) to[k] = from[k];
}

/* The cache's memory back to the game. */
static void gear_drop(void) {
  rf_gear_drop();
  gear_stats();
}

/*
 * Photo mode has stopped the town, as of this frame's pad: the crowd stands
 * still too. Peers' packets are dropped, nothing eases or times out, and the
 * templates' kept poses don't move on.
 */
static u32 frozen;

/* What's been heard of each peer: its last seq, and frames since it changed. */
struct news {
  u32 seq, quiet;
};
static struct news news[PEERS];
u8 rf_ghost_away[PEERS]; /* each peer's player is away (away.h). Not static for the tests. */
u16 rf_ghost_languages[PEERS]; /* what each peer's player speaks (languages.h). Not static for the tests. */
/* Frames each peer still counts as online for, seen or not. */
static u16 live[PEERS];

/* A template: player `slot + 1`, idle, walking or running where the local hunter is. */
struct template {
  u32 waiting; /* frames with no unit since the queue was done with its spawn */
  u8 spawned;
  u8 sex;  /* the sex it was spawned with: the local hunter's then */
  u8 kept; /* the sex its kept joints are of */
};
static struct template templates[TEMPLATES];
/*
 * Each template's draws whose joints are kept in the ring, so far: in the
 * town bank with the ring (below), so a bank read in anew starts both at 0.
 */
RF_TOWN_BEGIN
static u32 kept[TEMPLATES];
RF_TOWN_END
static u32 wanted; /* frames the crowd is still wanted for, after its last peer */
static float last_x, last_z, last_dx, last_dz = 1.0f, last_speed;
static u32 was_village;
/*
 * The places ghosts show in: the village, the Farm, the offline hall, the
 * House and its Felyne Kitchen. Everyone's House is the same place, and so
 * is everyone's Kitchen.
 */
static const u8 places[] = {0x8b, 0x2e, 0x55, 0x42, 0x0d};
static u32 my_stage = 0xffff; /* the local hunter's place; 0xffff while it's between places */
static u32 settle;

static u8 *record(u8 *table, u32 n) { return table + PLAYERS_FIRST + n * PLAYER_BYTES; }

static u8 *unit(u32 n) {
  u8 *units = *rf_ghost_units;
  return units ? ((u8 **)(units + UNITS_SLOTS))[n] : 0;
}

/* The local hunter's name, ended, into `to`. */
static void own_name(u16 *to) {
  const u8 *table = *rf_ghost_players;
  const u16 *from = (const u16 *)(table + SAVE_FILE);
  u32 k = 0;
  for (; k < NAME_CHARS && from[k]; k++) to[k] = from[k];
  for (; k < NAME_WORDS; k++) to[k] = 0;
}

/* A peer's name from a packet: no control characters get to the game's text printer. */
static void take_name(u16 *to, const u16 *from) {
  u32 k = 0;
  for (; k < NAME_CHARS && from[k] >= 0x20; k++) to[k] = from[k];
  for (; k < NAME_WORDS; k++) to[k] = 0;
}

/* The network. */
#define GROUP "POKKE"
#define PDP_BUFFER 0x4000 /* a frame's packets from 63 peers fit many times over */
#define AD_HOC 1
static const char product[] = RF_ONLINE_PRODUCT;
#define HANDLER 0xc /* the net code's state: its adhocctl handler */
#define TICK_UP 1        /* bring-up done */
#define TICK_JOINED 2
#define TICK_FAILED 3
#define TICK_DOWN 5
#define STATE_MAGIC 0x32534847    /* 'GHS2' */
#define IDENTITY_MAGIC 0x32494847 /* 'GHI2' */
#define ALIVE_MAGIC 0x32414847    /* 'GHA2': the hub's answer to a state (adhoc-server's ALIVE_PACKET) */
#define ALIVE_SIZE 4
#define SEND_EVERY 2      /* frames between states while the hunter moves */
#define IDLE_EVERY 15     /* ... and while it stands still */
#define TELL_EVERY 120    /* frames between identities */
#define TELL_GAP 15       /* ... and at least this many, when the name or equipment changes */
#define READS 128         /* packets a frame, at most: every peer's, twice */
#define INBOX 256         /* bytes read a packet: more than either, so a longer one doesn't stick in the queue */
#define GIVE_UP 1800       /* frames for a step before it's dropped */
/*
 * Frames without the server's answer, once it has answered, before joining
 * again: it answers every 4th state, at least every 60 frames (IDLE_EVERY).
 * And without a first one before the row says NO RELAY: the server answers a
 * session's first state at once, but the packets only reach it with PPSSPP's
 * relay on (which Auto leaves off for a server typed in) and its port open.
 */
#define SILENT 240
#define SCAN_WAIT 600      /* frames for the scan to end */
#define JOIN_WAIT 600      /* frames for a NETCONF_JOIN, which takes 1.5 s to 2.5 s */
#define DIRECT_WAIT 150    /* frames for a join with no dialog, which takes half a second and a round trip */
#define LOGIN_WAIT 6       /* frames from the bring-up to the scan or join: PPSSPP stops the game in either until it has logged in */
#define AFTER_HALL 120     /* frames after the game goes offline before the net comes up again, at most */
#define AFTER_DOWN 5       /* ... and once the game's net is all down */
/*
 * A failure to get online doesn't turn Online off: the net comes up again by
 * itself after RETRY_FIRST frames, then twice as long each time it fails
 * again, up to RETRY_MOST. A server that was down (a crash, a restart) or a
 * network that dropped is joined again once it's back. Only REFUSED, another
 * ad hoc server, waits for the player.
 */
#define RETRY_FIRST 150 /* 5 s */
#define RETRY_MOST 1800 /* a minute */
#define EVENT_ERROR 0      /* adhocctl handler events */
#define EVENT_CONNECT 1
#define EVENT_SCAN 3

typedef void (*begin_fn)(u32, const u8 *);
typedef s32 (*tick_fn)(void);
typedef void (*join_fn)(const char *);
typedef void (*leave_fn)(void);
typedef s32 (*call_fn)(void);
typedef s32 (*handler_fn)(s32);

/*
 * The packets, little endian, as the server reads them too: a state, often,
 * and an identity, every 4 seconds or so. `struct rf_ghost_self` and `struct
 * rf_ghost_peer` stay as a debugger reads them; the wire's are smaller.
 */
#define IN_VILLAGE 1 /* a state's flags */
#define FEMALE 2
#define GESTURE_SHIFT 2 /* the rest of the flags: its gesture (ghost-gesture.h). A disc from before gestures ignores it. */
_Static_assert(RF_GESTURE_TURN << GESTURE_SHIFT == 0x80, "a gesture and its turn fit the flags");
struct state {
  u32 magic; /* 'GHS2' */
  u16 seq;
  u8 flags, stage, move;
  s8 dx, dz;  /* the heading, x 127, or x HEADING_AWAY */
  u8 speed;   /* units a frame, x 16 */
  float x, y, z;
};
/*
 * The heading's length while the sender's player is away (away.h), and the
 * least that isn't: only its direction is drawn, so a disc from before this
 * shows an away hunter as ever, and a gesture that goes on until a press
 * (Wave, Despair, Dance ...) is still sent.
 */
#define HEADING_AWAY 64
#define HEADING_HERE 96
#define LANGUAGES_WORD (NAME_WORDS - 1) /* the languages its player speaks (languages.h): 0 from a disc from before them */
_Static_assert(LANGUAGES_WORD > NAME_CHARS, "a name and its end, before the languages");
struct identity {
  u32 magic;            /* 'GHI2' */
  u16 name[NAME_WORDS]; /* the sender's hunter name, ended; its last word, which no name reaches, is LANGUAGES_WORD */
  u8 gear[GEAR_BYTES];  /* its record's equipment */
};
_Static_assert(sizeof(struct state) == 24, "state");
_Static_assert(__builtin_offsetof(struct state, seq) == 4, "seq");
_Static_assert(__builtin_offsetof(struct state, flags) == 6, "flags");
_Static_assert(__builtin_offsetof(struct state, stage) == 7, "stage");
_Static_assert(__builtin_offsetof(struct state, move) == 8, "move");
_Static_assert(__builtin_offsetof(struct state, dx) == 9, "dx");
_Static_assert(__builtin_offsetof(struct state, dz) == 10, "dz");
_Static_assert(__builtin_offsetof(struct state, speed) == 11, "speed");
_Static_assert(__builtin_offsetof(struct state, x) == 12, "x");
_Static_assert(__builtin_offsetof(struct state, y) == 16, "y");
_Static_assert(__builtin_offsetof(struct state, z) == 20, "z");
_Static_assert(sizeof(struct identity) == 96, "identity");
_Static_assert(__builtin_offsetof(struct identity, name) == 4, "name");
_Static_assert(__builtin_offsetof(struct identity, gear) == 24, "gear");

enum { NET_OFF, NET_UP, NET_SCAN, NET_JOIN, NET_ON, NET_DOWN, NET_SHUT, NET_LOGIN };
/* What a join given up on with its dialog open does once NET_SHUT has run the dialog to its end. */
enum { THEN_OFF, THEN_FAILED, THEN_CONNECT };
static u32 shut_then;
u32 rf_setup_local(void);
__attribute__((weak)) u32 rf_online_lan(void);
__attribute__((weak)) u32 rf_online_judged(void);
/* Why the net went down by itself, for the row: none, not Whetstone's server, no connection, or a local server. */
enum { FINE, BAD_SERVER, FAILED, LAN_SERVER };
static u32 trouble;
static u32 retry_after = RETRY_FIRST; /* frames the next failure waits */
static u32 retry_wait;                /* frames left before the next try */
/* The scan's end, as the blob's own adhocctl handler hears it: 0 not yet, else EVENT_SCAN + 1 or EVENT_ERROR + 1. */
static volatile u32 scanned;
static s32 scan_handler = -1;
/* The game is online (the Gathering Hall), as pad last read it: the ghosts' net stays off. */
static u32 hall_online;
static u32 after_hall; /* frames left for the game's net to go down after the hall's */
static u32 net_down;   /* frames it has been all down since */
/* In the village with no quest taken, as pad last read it: join's dialog may start. */
static u32 town_now;
/* Left on a quest (game_task's loader call), until back in the village with none taken: the net stays down. */
static u32 departed;
/* The scan listed GROUP, so the join is NETCONF_JOIN. It says nothing of who's in it: Whetstone's server lists it empty too. */
static u32 group_listed;
/* This try's join is NETCONF_JOIN; should it fail (the group gone meanwhile), the next try connects. */
static u32 joining;
static u32 connect_next;
/*
 * GROUP's entry in the last scan that listed it with the beacon, which a join
 * with no dialog takes (join_direct), once: only the server's answer in the
 * session it joined (ALIVE_MAGIC) makes it good for another. So the net coming
 * up again (back from a hall or a quest) needs no scan, and whatever went
 * wrong, the next try scans.
 */
static u8 group_entry[RF_SCAN_BYTES] __attribute__((aligned(4)));
static u32 group_known;
static u32 group_joined;     /* the session was joined from it */
static u32 direct;           /* this try's join is one with no dialog */
static volatile u32 joined;  /* its end, as the handler hears it: 0 not yet, else EVENT_CONNECT + 1 or EVENT_ERROR + 1 */
static u32 auto_done;        /* Auto-connect has had its go since the save loaded or its row was last set */
static u32 net_frames;
/*
 * Sessions in a row the server hasn't answered (ALIVE_MAGIC) after a
 * silence, MISSES until it first does; whether it has this session; and
 * the frames in the village since its last answer. Back from Android's
 * background, the server may have logged the player out, and PPSSPP won't
 * log in again by itself, nor tell the game; packets from others may still
 * come, but the server no longer answers. Silence from a server that
 * answers is that, and the net goes down and joins again, in the village
 * with no quest taken (on a quest it waits). One that never answers (an
 * older one) is never taken for gone, nor is one that didn't answer
 * MISSES sessions in a row after a silence (it's taken for older, and the row says NO RELAY).
 */
#define MISSES 3
static u32 misses = MISSES;
static u32 answered_now;
static u32 silent_frames;
/* What the net code had up, kept each frame: the hall's bring-up clears it. */
static u32 progress;
static s32 handler;
static s32 socket = -1;
static u8 own_mac[6];
static u8 macs[PEERS][6];
/*
 * The server's hub, a peer of its own: what's sent to it goes on to everyone
 * else in the group, once from the client (a broadcast is a send per peer).
 */
static const u8 hub[6] = {0x02, 0x57, 0x48, 0x53, 0x54, 0x00};

static float root(float v) {
  float r;
  __asm__("sqrt.s %0, %1" : "=f"(r) : "f"(v));
  return r;
}

/* A place the lobby's hunter machinery runs in. */
static u32 lobby_place(u32 stage) {
  for (u32 k = 0; k < sizeof places; k++) {
    if (places[k] == stage) return 1;
  }
  return 0;
}

static u32 in_village(u8 *table) {
  const u8 *state = *rf_net_state;
  if (!*rf_ghost_queue || !state || NET_ONLINE(state)) return 0; /* online, the hall's are real */
  return *(u32 *)(table + SAVE_PLAYERS) == 1;
}

/* The queue's head is free: nothing is being spawned or despawned. */
static u32 queue_free(void) { return *(u32 *)(*rf_ghost_queue + LOBBY_QUEUE_TYPE) == 0; }

static void spawn(u8 *table, u32 p, u8 sex) {
  u8 *q = *rf_ghost_queue;
  const u8 *own = record(table, table[SAVE_HUNTER]);
  for (u32 k = LOBBY_RECORD_FROM; k < RECORD_TO; k += 4) {
    *(u32 *)(q + LOBBY_QUEUE_RECORD + k - LOBBY_RECORD_FROM) = *(const u32 *)(own + k);
  }
  u8 *r = q + LOBBY_QUEUE_RECORD - LOBBY_RECORD_FROM;
  r[PLAYER_SEX] = sex;
  for (u32 k = PLAYER_EQUIPMENT; k < ARMOUR_END; k++) r[k] = 0;
  r[PLAYER_EQUIPMENT + 1] = BARE_CLASS;
  *(u32 *)(q + LOBBY_QUEUE_PLAYER) = p;
  *(u32 *)(q + LOBBY_QUEUE_STATE) = 0;
  *(u32 *)(q + LOBBY_QUEUE_TYPE) = LOBBY_SPAWN;
}

static void despawn(u32 p) {
  u8 *q = *rf_ghost_queue;
  *(u32 *)(q + LOBBY_QUEUE_PLAYER) = p;
  *(u32 *)(q + LOBBY_QUEUE_STATE) = 0;
  *(u32 *)(q + LOBBY_QUEUE_TYPE) = Q_DESPAWN;
}

/*
 * A template, kept out of view (out_of_view) and moving as its kind does.
 * Hidden, so the game doesn't queue it to draw: the hunter's draw queues it
 * itself (queue_templates).
 */
static void hold(u8 *g, u32 kind, const float *at) {
  *(u32 *)(g + UNIT_FLAGS) |= UNIT_HIDDEN;
  g[ALPHA] = GHOST_ALPHA - FADE_STEP; /* the game's fade adds a step before drawing */
  for (u32 k = 0; k < POSITIONS; k++) {
    float *to = (float *)(g + positions[k]);
    to[0] = at[0];
    to[1] = at[1];
    to[2] = at[2];
  }
  float reach = kind == 0 ? 0.0f : kind == 1 ? WALK_REACH : RUN_REACH;
  /* The follow code never walks a running hunter (one spawned far off runs to it): it stops first. */
  if (kind == 1 && g[UNIT_ACTION] == ACT_RUN) reach = 0.0f;
  float *target = (float *)(g + UNIT_TARGET);
  target[0] = at[0] + reach;
  target[1] = at[1];
  target[2] = at[2];
}

static u32 gesture_turn; /* RF_GESTURE_TURN or 0: the last gesture's */

/* The local hunter's state, into rf_ghost_self. */
static void publish(u8 *table, u32 village) {
  struct rf_ghost_self *self = &rf_ghost_box.self;
  u32 own = table[SAVE_HUNTER];
  u8 *h = village ? unit(own) : 0;
  if (h && !lobby_place(*(const u16 *)(h + UNIT_AREA) & 0xff)) h = 0; /* a quest's: not shared */
  self->in_village = h != 0;
  const u32 gesture = h ? rf_gesture_of(h) : 0;
  if (gesture && !rf_ghost_box.gesture) gesture_turn ^= RF_GESTURE_TURN;
  rf_ghost_box.gesture = gesture ? (u8)(gesture | gesture_turn) : 0;
  if (h) {
    self->stage = (u8)*(const u16 *)(h + UNIT_AREA);
    const float *at = (const float *)(h + UNIT_POSITION);
    float dx = at[0] - last_x, dz = at[2] - last_z;
    float moved = root(dx * dx + dz * dz);
    if (moved > IDLE_BELOW) {
      last_dx = dx / moved;
      last_dz = dz / moved;
    }
    /* Smoothed, so a frame the game doesn't move the hunter doesn't stop it. */
    float speed = last_speed = last_speed * 0.75f + moved * 0.25f;
    last_x = at[0];
    last_z = at[2];
    self->sex = record(table, own)[PLAYER_SEX];
    /* In another group the action's ID says something else: Wave is 2 among the gestures. */
    const u32 action = h[UNIT_ACTION_GROUP] ? 0 : h[UNIT_ACTION];
    self->move = action == ACT_WALK ? MOVE_WALK : action == ACT_RUN ? MOVE_RUN : MOVE_IDLE;
    self->x = at[0];
    self->y = at[1];
    self->z = at[2];
    self->dx = last_dx;
    self->dz = last_dz;
    self->speed = speed;
  }
  self->seq++;
}

static void forget(void) {
  /* Without the bank the count isn't there to reset: the next read zeroes it. */
  const u32 bank = rf_town_ready();
  for (u32 k = 0; k < TEMPLATES; k++) {
    templates[k].spawned = 0;
    if (bank) kept[k] = 0;
  }
}

/*
 * The templates' records go, so nothing else loads them: a quest takes every
 * player whose record is there, each with the local hunter's name. All three,
 * known to be up or not, as a spawn can outlast what's known of it: in the
 * village nobody else has one, the local hunter always being player 0 in
 * their own game. Going online ends the village (in_village) on the net's
 * first frame, before a hall's hunters can be heard of.
 */
static void drop_records(u8 *table) {
  if (!was_village) return;
  for (u32 k = 0; k < TEMPLATES; k++) record(table, k + 1)[0] = 0;
}

/* Out of the village. */
static void leave(u8 *table) {
  drop_records(table);
  forget();
}

static u32 same_mac(const u8 *a, const u8 *b) {
  for (u32 k = 0; k < 6; k++) {
    if (a[k] != b[k]) return 0;
  }
  return 1;
}

static void close_socket(void) {
  socket = rf_net_close(socket);
  rf_link_off();
  rf_release_off();
}

/* For link.c: whether the net is on, and its packets to the beacon. */
static const u8 beacon[6] = RF_BEACON_BSSID;
u32 rf_ghost_online_now(void) { return rf_ghost_box.net == NET_ON && socket >= 0; }

/* For net-share.c, which shares it in the village: its socket while it's on, else below 0. */
s32 rf_ghost_socket(void) { return rf_ghost_online_now() ? socket : -1; }
/* On, but nothing has come from the server: PPSSPP's relay is off, or its port is blocked. */
u32 rf_ghost_no_relay(void) { return rf_ghost_online_now() && !answered_now && net_frames > SILENT; }
u32 rf_ghost_to_beacon(const void *data, u32 size) {
  if (!rf_ghost_online_now()) return 0;
  rf_net_send(socket, beacon, NET_PORT_GHOSTS, data, size);
  return 1;
}
const u8 *rf_ghost_own_mac(void) { return own_mac; }
void rf_ghost_save_name(u16 *to) {
  if (*rf_ghost_players) {
    own_name(to);
  } else {
    for (u32 k = 0; k < NAME_WORDS; k++) to[k] = 0;
  }
}

/* No one's online: the net's down. */
static void drop_peers(void) {
  for (u32 k = 0; k < PEERS; k++) {
    rf_ghost_box.peers[k].active = 0;
    live[k] = 0;
  }
}

/*
 * How far peer `k` is from the local hunter, squared, to give its slot up to
 * a nearer one: one in another place, or not in the village, is farther than
 * anyone here, and one out of the village farthest of all.
 */
#define ELSEWHERE 1.0e30f
#define AWAY 2.0e30f
static float distance(u32 active, u32 stage, float x, float z) {
  const struct rf_ghost_self *self = &rf_ghost_box.self;
  if (!active) return AWAY;
  if (!self->in_village || stage != self->stage) return ELSEWHERE;
  float dx = x - self->x, dz = z - self->z;
  return dx * dx + dz * dz;
}

static void unshow(u32 k);

/*
 * A peer's state: into its slot, or one nobody holds. When every slot is
 * held, a newcomer in the village takes the farthest peer's, if it's nearer
 * than that one: the nearest are the ones seen. A slot taken starts afresh,
 * its name and equipment the next identity's.
 */
static void heard(const u8 *mac, const struct state *p) {
  const u32 gone = !(p->flags & IN_VILLAGE) && p->move == MOVE_GONE;
  const float x = p->x, z = p->z;
  s32 slot = -1, free = -1, farthest = -1;
  float far = 0.0f;
  for (u32 k = 0; k < PEERS; k++) {
    const struct rf_ghost_peer *peer = &rf_ghost_box.peers[k];
    if (same_mac(macs[k], mac)) {
      slot = (s32)k;
    } else if (!live[k]) {
      if (free < 0) free = (s32)k;
    } else {
      float d = distance(peer->active, peer->stage, peer->x, peer->z);
      if (farthest < 0 || d > far) {
        farthest = (s32)k;
        far = d;
      }
    }
  }
  if (slot < 0) {
    if (gone) return;
    if (free < 0 && (p->flags & IN_VILLAGE) && farthest >= 0 &&
        distance(1, p->stage, x, z) < far)
      free = farthest;
    if (free < 0) return;
    slot = free;
    for (u32 k = 0; k < 6; k++) macs[slot][k] = mac[k];
    for (u32 k = 0; k < NAME_WORDS; k++) rf_ghost_box.names[slot][k] = 0;
    for (u32 k = 0; k < GEAR_BYTES; k++) rf_ghost_box.gear[slot][k] = 0;
    rf_ghost_languages[slot] = 0;
    news[slot].seq = p->seq;
    news[slot].quiet = 0;
    unshow((u32)slot);
  }
  live[slot] = gone ? 0 : LIVE;
  struct rf_ghost_peer *peer = &rf_ghost_box.peers[slot];
  peer->seq = p->seq;
  peer->active = p->flags & IN_VILLAGE;
  peer->sex = (p->flags & FEMALE) ? 1 : 0;
  peer->stage = p->stage;
  peer->move = p->move;
  peer->x = x;
  peer->y = p->y;
  peer->z = z;
  peer->dx = p->dx * (1.0f / 127.0f);
  peer->dz = p->dz * (1.0f / 127.0f);
  peer->speed = p->speed * (1.0f / 16.0f);
  const u32 gesture = p->flags >> GESTURE_SHIFT;
  const s32 length2 = p->dx * p->dx + p->dz * p->dz;
  rf_ghost_away[slot] = length2 && length2 < HEADING_HERE * HEADING_HERE; /* none at all is the server's load test's */
  rf_ghost_box.gestures[slot] = RF_GESTURE_ID(gesture) && RF_GESTURE_ID(gesture) <= RF_GESTURES ? (u8)gesture : 0;
}

/* A peer's identity: its name and equipment, if it holds a slot (if not, the next one comes soon). */
static void heard_identity(const u8 *mac, const struct identity *p) {
  for (u32 k = 0; k < PEERS; k++) {
    if (!same_mac(macs[k], mac)) continue;
    take_name(rf_ghost_box.names[k], p->name);
    rf_ghost_languages[k] = p->name[LANGUAGES_WORD];
    for (u32 b = 0; b < GEAR_BYTES; b++) rf_ghost_box.gear[k][b] = p->gear[b];
    return;
  }
}

static void post(const void *packet, u32 bytes) {
  rf_net_send(socket, hub, NET_PORT_GHOSTS, packet, bytes);
}

/* A heading (-1 to 1) `length` long, or a speed, as the state carries it. */
static s8 heading_byte(float v, float length) {
  v *= length;
  v += v < 0 ? -0.5f : 0.5f;
  return (s8)(v > 127.0f ? 127.0f : v < -127.0f ? -127.0f : v);
}
static u8 speed_byte(float v) {
  v = v * 16.0f + 0.5f;
  return (u8)(v > 255.0f ? 255.0f : v < 0.0f ? 0.0f : v);
}

static u32 own_away(void) { return rf_away_now && rf_away_now(); }

/* The local hunter's self, to the hub; `here` 0 says it's gone. */
static void send(u32 here) {
  const struct rf_ghost_self *self = &rf_ghost_box.self;
  struct state out;
  out.magic = STATE_MAGIC;
  out.seq = (u16)self->seq;
  out.flags = (here && self->in_village ? IN_VILLAGE : 0) | (self->sex ? FEMALE : 0) |
              (here ? rf_ghost_box.gesture << GESTURE_SHIFT : 0);
  out.stage = self->stage;
  out.move = here ? self->move : MOVE_GONE;
  const float length = own_away() ? HEADING_AWAY : 127;
  out.dx = heading_byte(self->dx, length);
  out.dz = heading_byte(self->dz, length);
  out.speed = speed_byte(self->speed);
  out.x = self->x;
  out.y = self->y;
  out.z = self->z;
  post(&out, sizeof out);
}

/* Wardrobe's (wardrobe.c): the equipment dressed in the look worn. */
extern void rf_wardrobe_dress(u8 *gear, u32 sex) __attribute__((weak));

/* The identity last sent, and the frames since; TELL_EVERY sends the next at once. */
static struct identity told;
static u32 told_since;

/* The local hunter's name and equipment, to the hub, now and then, and soon after they change. */
static void tell(void) {
  const u8 *table = *rf_ghost_players;
  if (!table) return;
  struct identity now;
  now.magic = IDENTITY_MAGIC;
  own_name(now.name);
  if (rf_languages_own) now.name[LANGUAGES_WORD] = (u16)rf_languages_own();
  const u8 *own = record((u8 *)table, table[SAVE_HUNTER]);
  for (u32 k = 0; k < GEAR_BYTES; k++) now.gear[k] = own[PLAYER_EQUIPMENT + k];
  if (rf_wardrobe_dress) rf_wardrobe_dress(now.gear, own[PLAYER_SEX]); /* in the look worn, if Wardrobe has one */
  const u32 *a = (const u32 *)&now, *b = (const u32 *)&told;
  u32 changed = 0;
  for (u32 k = 0; k < sizeof now / 4; k++) changed |= a[k] ^ b[k];
  if (++told_since < TELL_EVERY && (!changed || told_since < TELL_GAP)) return;
  post(&now, sizeof now);
  u32 *to = (u32 *)&told;
  for (u32 k = 0; k < sizeof now / 4; k++) to[k] = a[k];
  told_since = 0;
}

/*
 * How many hunters are in the Gathering Halls, for the row's help, or -1 till
 * the server says: a PING as Online comes on and every HALLS_EVERY frames,
 * whose PINGS has it. The state's port, so the answer comes with the peers'.
 */
#define HALLS_EVERY 150 /* 5 s */
static s32 in_halls = -1;
static u32 halls_frames;
static void ask_halls(void) {
  static u32 out[(RF_LINK_HEADER + 8) / 4];
  if (halls_frames++ % HALLS_EVERY) return;
  rf_link_header((u8 *)out, RF_PING);
  out[3] = RF_PING_NONE; /* times nothing: no stamp, no round trip */
  rf_ghost_to_beacon(out, sizeof out);
}
static void heard_halls(const u8 *in, u32 size) {
  if (size < RF_LINK_HEADER + 8 || *(const u32 *)in != RF_LINK_MAGIC || in[4] != RF_PINGS) return;
  /* A server from before the count sends 0 for the 1 that says it's there. */
  const u8 *body = in + RF_LINK_HEADER;
  in_halls = body[5] == 1 ? body[6] | body[7] << 8 : -1;
}

/*
 * A state every other frame while the hunter moves, and twice a second
 * while it stands (or when it stops or starts): 63 peers' are then about 32
 * a frame at most, read until there are none. Anything but a whole state or
 * identity is passed over.
 */
static void talk(void) {
  static u32 since, last_state;
  static u32 inbox[INBOX / 4];
  for (u32 k = 0; k < PEERS && !frozen; k++) { /* nothing times out under photo mode */
    if (live[k]) live[k]--;
  }
  rf_link_frame();
  rf_release_frame();
  ask_halls();
  const struct rf_ghost_self *self = &rf_ghost_box.self;
  u32 moving = self->move != MOVE_IDLE || self->speed >= IDLE_BELOW;
  u32 state = self->move | self->stage << 8 | self->in_village << 16 | own_away() << 17 |
              (u32)rf_ghost_box.gesture << 24;
  if (++since >= (moving ? SEND_EVERY : IDLE_EVERY) || state != last_state) {
    send(1);
    since = 0;
    last_state = state;
  }
  tell();
  for (u32 n = 0; n < READS; n++) {
    u8 mac[6];
    u16 port;
    s32 length = sizeof inbox;
    if (rf_net_receive(socket, mac, &port, inbox, &length) < 0) return; /* NET_WOULD_BLOCK: nothing more */
    if (length == ALIVE_SIZE && inbox[0] == ALIVE_MAGIC && same_mac(mac, hub)) {
      answered_now = 1;
      if (group_joined) group_known = 1;
      misses = 0;
      silent_frames = 0;
      continue;
    }
    if (same_mac(mac, beacon)) {
      rf_link_packet((const u8 *)inbox, (u32)length);
      rf_release_packet((const u8 *)inbox, (u32)length);
      heard_halls((const u8 *)inbox, (u32)length);
      /* Hunter marks' answer: it asks on this socket too (net-share.c). */
      if (rf_net_put && length >= RF_LINK_HEADER && inbox[0] == RF_LINK_MAGIC && ((const u8 *)inbox)[4] == RF_MARKS)
        rf_net_put(mac, inbox, (u32)length);
      continue;
    }
    if (frozen || same_mac(mac, own_mac)) continue;
    if (length == sizeof(struct state) && inbox[0] == STATE_MAGIC) {
      heard(mac, (const struct state *)inbox);
    } else if (length == sizeof(struct identity) && inbox[0] == IDENTITY_MAGIC) {
      heard_identity(mac, (const struct identity *)inbox);
    }
  }
}

/*
 * The Gathering Hall's own bring-up (online) starts over the ghosts' net,
 * clearing the net code's state; its sceNetInit is a tick or more later, so
 * a pad frame comes between. Everything the ghosts brought up goes down at
 * once here, so the hall's bring-up finds it down; but for the login, which
 * it takes over (net-keep.c).
 */
u32 rf_ghost_net_off(void) { return rf_ghost_box.net == NET_OFF; }
static void drop_scan_handler(void);
static void hand_over(void) {
  close_socket();
  drop_scan_handler();
  if (progress >= 4) {
    ((call_fn)rf_ghost_disconnect)();
    ((handler_fn)rf_ghost_del_handler)(handler);
  }
  /* Out of its group, a net that was on stays logged in for the hall's. */
  if (!rf_keep_end() && (rf_ghost_box.net != NET_ON || !rf_keep_now())) {
    if (progress >= 3) ((call_fn)rf_ghost_ctl_term)();
    if (progress >= 2) ((call_fn)rf_ghost_adhoc_term)();
    if (progress >= 1) ((call_fn)rf_ghost_net_term)();
  }
  progress = 0;
  direct = 0;
  rf_ghost_box.net = NET_OFF; /* `want` kept: the row stays ON, and the net comes up again after the hall */
  drop_peers();
  gear_drop(); /* the hall's net wants the memory */
}

/*
 * Whether the scan listed the beacon; and GROUP, in `group_listed`. The
 * server lists the beacon, then the hall roster, then the other groups, GROUP
 * among them: one past the room is connected to as if unlisted.
 */
static u32 beacon_listed(void) {
  s32 len = sizeof rf_online_scan;
  group_listed = 0;
  if (((s32(*)(s32 *, u8 *))rf_ghost_scan_info)(&len, rf_online_scan) < 0) return 0;
  if (len > (s32)sizeof rf_online_scan) len = sizeof rf_online_scan; /* never read past what it filled */
  static const char group[8] = GROUP;
  const u8 *e = rf_online_scan;
  for (s32 k = 0; k < len / RF_SCAN_BYTES; k++, e += RF_SCAN_BYTES) {
    if (rf_scan_roster_like(e)) continue; /* a hunter's name, not a group's */
    u32 same = 1;
    for (u32 c = 0; c < 8; c++) same &= e[RF_SCAN_NAME + c] == (u8)group[c];
    if (same) {
      group_listed = 1;
      for (u32 b = 0; b < RF_SCAN_BYTES; b++) group_entry[b] = e[b];
    }
  }
  if (connect_next) group_listed = 0; /* the last NETCONF_JOIN failed */
  connect_next = 0;
  const u32 ours = rf_beacon_listed(rf_online_scan, len);
  group_known = group_listed && ours;
  group_joined = 0;
  return ours;
}

/*
 * join's dialog: NETCONF_CONNECT looks for the group first (on a PSP, and in
 * PPSSPP since late 2026, 3.5 s to 4 s); a group the blob's scan listed takes
 * NETCONF_JOIN instead (the dialog's own scan, 1 s, and the join, 0.5 s; in
 * older PPSSPPs near instant, against CONNECT's 1 s). NETCONF_JOIN waits until
 * the group is listed, for good if it never is, so Whetstone's server lists
 * GROUP with nobody in it too, and the join makes it. CONNECT, which makes it
 * as well, is left for one not listed (an older server, a scan past its room)
 * and for the try after a NETCONF_JOIN that failed.
 */
static void connecting(struct rf_menu *m) {
  u8 *params = (u8 *)m->args[0];
  if (m->handled || !group_listed || !params || *(u32 *)(params + NETCONF_ACTION) != NETCONF_CONNECT) return;
  const u8 *name = *(const u8 **)(params + NETCONF_ADHOC);
  if (!name) return;
  static const char group[8] = GROUP;
  for (u32 c = 0; c < 8; c++) {
    if (name[c] != (u8)group[c]) return;
  }
  group_listed = 0; /* this join's */
  joining = 1;
  *(u32 *)(params + NETCONF_ACTION) = NETCONF_JOIN;
}

/*
 * The system calls each adhocctl handler with every event: the scan's end
 * comes as EVENT_SCAN, once adhocctl is out of its scanning state (PPSSPP
 * lists the groups at the server's scan end, and the state follows with the
 * event), so a connect after it isn't refused as busy.
 */
static void on_event(s32 event, s32 error, void *arg) {
  (void)error;
  (void)arg;
  if (event == EVENT_SCAN || event == EVENT_ERROR) scanned = (u32)event + 1;
  if (event == EVENT_CONNECT || event == EVENT_ERROR) joined = (u32)event + 1;
}

static void drop_scan_handler(void) {
  if (scan_handler >= 0) ((handler_fn)rf_ghost_del_handler)(scan_handler);
  scan_handler = -1;
}

static s32 add_handler(void) {
  if (scan_handler < 0)
    scan_handler = ((s32(*)(void (*)(s32, s32, void *), void *))rf_ghost_add_handler)(on_event, 0);
  return scan_handler;
}

/* Scans for the beacon, hearing its end with a handler of the blob's own. */
static s32 start_scan(void) {
  scanned = 0;
  const s32 r = add_handler();
  return r < 0 ? r : ((call_fn)rf_ghost_scan)();
}

/*
 * The socket. In PPSSPP's relay mode opening one stops the game for a round
 * trip, or up to 5 s if the server isn't there. So after a scan that listed the
 * beacon it's opened as the join starts, before the others appear; with no scan
 * to say the server's there, or if that failed, once the hunter is in the group.
 */
static void open_socket(void) {
  if (socket < 0) socket = rf_net_open(own_mac, NET_PORT_GHOSTS, PDP_BUFFER);
}

/*
 * Joins GROUP from its entry in the scan, with no dialog: half a second, where
 * the dialog opens, scans again, joins and closes, 2.3 s. The net code is left
 * in its connect phase without a step of it taken (its tick would open the
 * dialog); its own handler hears the connect too, which is all its way down
 * asks about. With no dialog it needs neither the system's volatile memory
 * nor a save's dialog closed. 0 if it can't, and join's dialog has to.
 */
static u32 join_direct(void) {
  if (!sceNetAdhocctlJoin || !group_known || add_handler() < 0) return 0;
  joined = 0;
  group_known = 0;
  if (sceNetAdhocctlJoin(group_entry) < 0) return 0;
  direct = group_joined = 1;
  rf_ghost_box.net = NET_JOIN;
  net_frames = 0;
  return 1;
}

/* The net goes down: why, for the row; `want` stays as the row has it. */
static void go_down(u32 why) {
  drop_scan_handler();
  close_socket();
  group_listed = 0;
  joining = 0;
  direct = 0;
  if (rf_net_link[NET_PHASE] != NET_PHASE_DOWN) ((leave_fn)rf_ghost_leave)();
  trouble = why;
  rf_ghost_box.net = NET_DOWN;
  net_frames = 0;
}

/* The net goes down by itself: REFUSED and LAN wait for the player, FAILED tries again later. */
static void give_up(u32 why) {
  group_known = 0;
  if (!rf_ghost_box.want) {
    go_down(FINE); /* turned off meanwhile: nothing to try again */
    return;
  }
  go_down(why);
  if (why == BAD_SERVER || why == LAN_SERVER) {
    rf_ghost_box.want = 0; /* set again while it goes down, it comes up again once down */
    return;
  }
  retry_wait = retry_after;
  retry_after = retry_after * 2 < RETRY_MOST ? retry_after * 2 : RETRY_MOST;
}

/* Fine again, and tries again at once, then from the first wait: the player asked, or it's on. */
static void retry_now(void) {
  trouble = FINE;
  retry_wait = 0;
  retry_after = RETRY_FIRST;
}

/* Back up again at once, connecting (if it's still on): the group went between the scan and the join. */
static void reconnect(void) {
  go_down(FINE);
  connect_next = 1;
}

static void join_over(u32 then) {
  if (then == THEN_CONNECT) {
    reconnect();
  } else if (then == THEN_FAILED) {
    give_up(FAILED);
  } else {
    go_down(FINE);
  }
}

static s32 dialog_status(void) { return ((s32(*)(void))rf_ghost_netconf_status)(); }

/*
 * Only one sceUtility dialog may run at a time: if the game starts a save
 * or message dialog while Netconf is open, hold it until Netconf finishes
 * shutting down, then start it from its status poll (the game sets 0x970 /
 * 0x971 regardless of InitStart's result and hangs indefinitely if GetStatus
 * gives SCE_ERROR_UTILITY_WRONG_TYPE).
 */
static u32 pending_savedata;
static u32 pending_msg;

static u32 save_busy(void) {
  const u8 *task = *rf_ghost_save_task;
  if (task && (task[SAVE_RUNNING_SAVEDATA] || task[SAVE_RUNNING_MSG])) return 1;
  if (pending_savedata || pending_msg) return 1;
  if (((s32(*)(void))rf_ghost_savedata_status)() > 0) return 1;
  if (((s32(*)(void))rf_ghost_msg_status)() > 0) return 1;
  if (((s32(*)(void))rf_ghost_osk_status)() > 0) return 1;
  return 0;
}

/*
 * A join given up on: down now, or once its dialog is shut. Left open with
 * nothing to run it, the dialog would keep every other system dialog (the
 * game's saves) from starting.
 */
static void end_join(u32 then) {
  if (dialog_status() > 0) {
    shut_then = then;
    rf_ghost_box.net = NET_SHUT;
    net_frames = 0;
    return;
  }
  join_over(then);
}

static void defer_net(void) {
  if (rf_ghost_box.net == NET_JOIN) {
    end_join(THEN_OFF);
  } else if (rf_ghost_box.net == NET_SHUT) {
    if (shut_then == THEN_CONNECT) connect_next = 1;
    shut_then = THEN_OFF;
  }
}

static u32 defer_dialog(u32 param, u32 *pending) {
  if (direct) return 0; /* no dialog to wait for */
  if (rf_ghost_box.net != NET_JOIN && rf_ghost_box.net != NET_SHUT) return 0;
  defer_net();
  if (dialog_status() <= 0) return 0;
  *pending = param;
  return 1;
}

static void resume_dialog(struct rf_menu *m, u32 *pending, const u8 *init_fn, const u8 *other_status) {
  if (!*pending) return;
  if (dialog_status() > 0 || ((s32(*)(void))other_status)() > 0) {
    m->handled = 1;
    m->result = DIALOG_INIT;
    return;
  }
  const u32 param = *pending;
  *pending = 0;
  rf_call8(init_fn, param, 0, 0, 0, 0, 0, 0, 0);
}

/* NET_SHUT: the dialog runs, and is shut once it's finished, as the net code's own error step does. */
static void shut_dialog(void) {
  const s32 status = dialog_status();
  if (status == DIALOG_RUNNING) {
    ((s32(*)(s32))rf_ghost_netconf_update)(DIALOG_SPEED);
  } else if (status == DIALOG_FINISHED) {
    ((s32(*)(void))rf_ghost_netconf_shut)();
  } else if (status <= 0) {
    join_over(shut_then);
  }
}

/* Whether join's dialog may start: in the village (not on a quest, nor in the school) with no quest taken, not at a bed/menu (START aside) or saving. */
static u32 may_join(u8 *table) {
  if (*(u32 *)(table + SAVE_PLAYERS) != 1) return 0;
  const u8 *town = *rf_ghost_town;
  if (town && (town[TOWN_QUEST_TAKEN] || (*(const u32 *)town != TOWN_FREE && *(const u32 *)town != TOWN_START)))
    return 0;
  return !save_busy();
}

/* The net, a step a frame: up, scan, join, on, and down again; `town`: join's dialog may start. */
static void network(u32 town) {
  net_frames++;
  switch (rf_ghost_box.net) {
  case NET_OFF:
    if (!rf_ghost_box.want) return;
    if (retry_wait) {
      retry_wait--;
      return;
    }
    /* The hall's net is the game's, and goes down after it: the row waits for the village. */
    if (hall_online || after_hall) return;
    if (!town) return; /* the row waits for the village, with no quest taken */
    ((begin_fn)rf_ghost_begin)(AD_HOC, (const u8 *)product);
    rf_ghost_box.net = NET_UP;
    net_frames = 0;
    return;
  case NET_UP: {
    s32 r = ((tick_fn)rf_ghost_tick)();
    if (r == TICK_UP) {
      rf_ghost_box.net = NET_LOGIN;
      net_frames = 0;
    } else if (rf_net_link[NET_PHASE] == NET_PHASE_DOWN || net_frames > GIVE_UP) {
      give_up(FAILED);
    }
    return;
  }
  case NET_LOGIN:
    if (!rf_ghost_box.want || !town) {
      go_down(FINE); /* off to a quest meanwhile: up again in the village */
      return;
    }
    if ((net_frames < LOGIN_WAIT && !rf_keep_used()) || join_direct()) return;
    if (start_scan() < 0) {
      give_up(FAILED);
      return;
    }
    rf_ghost_box.net = NET_SCAN;
    net_frames = 0;
    return;
  case NET_SCAN:
    if (!rf_ghost_box.want || departed) {
      go_down(FINE);
      return;
    }
    if (!scanned) {
      if (net_frames > SCAN_WAIT) give_up(FAILED);
      return;
    }
    if (scanned != EVENT_SCAN + 1) {
      give_up(FAILED);
      return;
    }
    if (!beacon_listed()) {
      /* As a save loads, rf_setup_local can't tell before the town bank is in; if its reads all fail, RETRYING will do. */
      if (!rf_town_ready()) {
        if (net_frames > SCAN_WAIT) give_up(FAILED);
        return;
      }
      give_up(rf_setup_local() ? LAN_SERVER : BAD_SERVER);
      return;
    }
    if (join_direct()) {
      open_socket();
      return;
    }
    drop_scan_handler();
    if (!town) {
      go_down(FINE); /* off to a quest meanwhile: up again in the village */
      return;
    }
    ((join_fn)rf_ghost_join)(GROUP "\0\0");
    rf_ghost_box.net = NET_JOIN;
    net_frames = 0;
    return;
  case NET_JOIN: {
    if (!rf_ghost_box.want || pending_savedata || pending_msg) {
      end_join(THEN_OFF);
      return;
    }
    if (direct ? departed : !town && dialog_status() <= 0) {
      go_down(FINE);
      return;
    }
    s32 r;
    if (direct) {
      r = joined == EVENT_CONNECT + 1 ? TICK_JOINED : 0;
      if (joined == EVENT_ERROR + 1 || (!r && net_frames > DIRECT_WAIT)) {
        reconnect();
        return;
      }
    } else {
      r = ((tick_fn)rf_ghost_tick)();
    }
    if (r == TICK_JOINED) {
      drop_scan_handler();
      direct = 0;
      open_socket();
      if (socket < 0) {
        give_up(FAILED);
        return;
      }
      rf_ghost_box.net = NET_ON;
      net_frames = 0;
      retry_now();
      answered_now = 0;
      silent_frames = 0;
      told_since = TELL_EVERY; /* the identity goes with the first state */
      in_halls = -1;
      halls_frames = 0;
    } else if (joining && r == TICK_FAILED) {
      reconnect(); /* the net code shut the dialog: it fails only once it's shut */
    } else if (joining && net_frames > JOIN_WAIT) {
      end_join(THEN_CONNECT);
    } else if (r == TICK_FAILED) {
      give_up(FAILED);
    } else if (net_frames > GIVE_UP) {
      end_join(THEN_FAILED);
    }
    return;
  }
  case NET_SHUT:
    shut_dialog();
    return;
  case NET_ON:
    if (!rf_ghost_box.want || departed) {
      send(0);
      close_socket();
      ((leave_fn)rf_ghost_leave)();
      rf_ghost_box.net = NET_DOWN;
      net_frames = 0;
      return;
    }
    if (!town) silent_frames = 0; /* counted in the village only, with no quest taken */
    else if (misses < MISSES && ++silent_frames > SILENT) {
      /* The session's gone: down, `want` kept, and up again. */
      if (!answered_now) misses++;
      group_known = 0; /* another server's, maybe: it scans for the beacon again */
      send(0); /* in case only what comes in stopped: the others see the hunter go */
      close_socket();
      go_down(FINE);
      return;
    }
    talk();
    return;
  case NET_DOWN:
    if (((tick_fn)rf_ghost_tick)() == TICK_DOWN || net_frames > GIVE_UP) {
      progress = 0;
      rf_ghost_box.net = NET_OFF; /* `want` is the row's: set again meanwhile, it comes up again */
      drop_peers();
    }
    return;
  }
}

/*
 * The row: OFF, or ON as JOINING until the net's up, and after it went down
 * by itself, REFUSED or LAN until it's set again, or RETRYING until it's up again;
 * PAUSED on a village quest; NO RELAY while it's on and hears nothing from the
 * server; with help saying what to do.
 */
static const char *values[] = {"OFF", "ON"};
#define HELP_OFF "Other Whetstone hunters\nrun around the village.\nNeeds PPSSPP's ad hoc\nserver adhoc.vallode.com.\nFind hunters on Discord:\nwhetstone.vallode.com/link"
static const char *const help_off = HELP_OFF;
static const char *const help_bad = "PPSSPP's ad hoc server\nisn't Whetstone's. Close\nthe game. In PPSSPP's (or\nthe game's) Networking set\nadhoc.vallode.com, and\npacket relay (1.20+) Yes.";
static const char *const help_lan = "On LAN only the Online\nGathering Hall works, with\npacket relay No for all.\nNot on LAN? Close the game\nand set adhoc.vallode.com\nand packet relay Yes.";
static const char *const help_wait = "Joins in the village, with\nno quest taken.";
static const char *const help_quest = "Off during a quest, so\nPPSSPP can fast-forward.\nJoins again back in the\nvillage.";
static const char *const help_failed = "Couldn't connect; retrying\nby itself. With the game\nclosed, set in PPSSPP's or\nthe game's Networking: on,\nadhoc.vallode.com, and\npacket relay (1.20+) Yes.";
/* PPSSPP's server is a local one: nobody hosts it now, or it's left from another game. */
static const char *const help_no_host = "PPSSPP's ad hoc server is\non a local network. If you\naren't playing on LAN, set\nadhoc.vallode.com and\npacket relay (1.20+) Yes,\nwith the game closed.";
static const char *const help_relay = "Online needs PPSSPP 1.20\nor later. Close the game.\nIn its or the game's\nNetworking set packet\nrelay to Yes. If it is,\nport 27313 is blocked.";
/* While it's on: the others heard in the village, and everyone in the halls if the server says. */
static char help_on[192];
static char *copy_str(char *p, const char *s) {
  while (*s) *p++ = *s++;
  return p;
}
static char *copy_num(char *p, u32 n) {
  if (n > 999) n = 999;
  if (n >= 100) *p++ = (char)('0' + n / 100);
  if (n >= 10) *p++ = (char)('0' + n / 10 % 10);
  *p++ = (char)('0' + n % 10);
  return p;
}
static void count_help(void) {
  u32 village = 0;
  for (u32 k = 0; k < PEERS; k++) village += live[k] != 0;
  char *p = copy_str(help_on, "In the village: ");
  p = copy_num(p, village);
  if (in_halls >= 0) {
    p = copy_str(p, "\nIn the halls: ");
    p = copy_num(p, (u32)in_halls);
  }
  p = copy_str(p, "\n\nHunters in the school or\non a quest are hidden.");
  *p = 0;
}
/* ppsspp-setup.c's: PPSSPP's settings, which it writes. */
u32 rf_setup_no_network(void);
const char *rf_setup_offer(void);
void rf_setup_again(void);
void rf_setup_village(void);
u32 rf_setup_waits(void);
void rf_setup_init(void);
static u32 get_on(void);
static void set_on(u32 choice) {
  if (choice) rf_setup_again();
  rf_ghost_box.want = choice;
  retry_now();
}
/* The row, set by the player: OFF holds against Auto-connect until the game closes. */
static void set_row(u32 choice) {
  if (choice) *rf_kept &= ~(u32)RF_KEPT_OFFLINE;
  else *rf_kept |= RF_KEPT_OFFLINE;
  group_known = 0; /* PPSSPP's server may have been changed meanwhile: it scans for the beacon again */
  set_on(choice);
}
static struct rf_setting setting = {
    "Online",
    HELP_OFF,
    (const char *const *)values,
    2,
    get_on,
    set_row,
    RF_GROUP_ONLINE,
    .kind = RF_ROW_SWITCH,
};
static u32 get_on(void) {
  /* Turned on in a hall too, before the village has looked. */
  const u32 on_lan = trouble == LAN_SERVER || (rf_ghost_box.want && hall_online && rf_online_lan && rf_online_lan());
  const u32 net = rf_ghost_box.net;
  const u32 no_relay = rf_ghost_no_relay();
  /* Once while it says RETRYING: PPSSPP reads its settings as the game starts. */
  static u32 looked, on_local;
  if (trouble != FAILED) looked = on_local = 0;
  else if (!looked && rf_town_ready()) looked = 1, on_local = rf_setup_local();
  values[1] = trouble == BAD_SERVER ? "REFUSED" /* up to 9 columns fit before the tick box */
              : on_lan              ? "LAN"
              : trouble == FAILED   ? "RETRYING"
              : no_relay            ? "NO RELAY"
              : net == NET_ON || hall_online ? "ON"
              : departed             ? "PAUSED"
                                    : "JOINING";
  if (net == NET_ON) count_help();
  /* A setting of PPSSPP's is missing: no server's own failure, which passes, unless they wait for a restart. */
  const u32 setup = trouble == BAD_SERVER || (trouble == FAILED && rf_setup_waits()) || (rf_ghost_box.want && (no_relay || rf_setup_no_network()));
  const char *restart = setup ? rf_setup_offer() : 0;
  if (restart) {
    values[1] = "RESTART";
    setting.help = restart;
    return 1;
  }
  setting.help = trouble == BAD_SERVER ? help_bad
                 : on_lan              ? help_lan
                 : trouble == FAILED   ? (on_local && !rf_setup_no_network() ? help_no_host : help_failed)
                 : no_relay && rf_ghost_box.want ? help_relay
                 : net == NET_ON && rf_ghost_box.want ? help_on
                 : departed && rf_ghost_box.want && !hall_online ? help_quest
                 : net != NET_ON && rf_ghost_box.want && (!town_now || hall_online) ? help_wait
                                                      : help_off;
  /* Refused is still on, ticked, though it isn't trying: a press turns it OFF, as the box says. */
  return rf_ghost_box.want || trouble != FINE;
}

/* Village hunters: ghosts 0 or normal 1, as chosen in game, else the disc's. Only how this disc draws them. */
static u32 solid(void) {
  const struct rf_save_data *d = rf_save_data();
  const u8 c = d ? d->village_hunters : 0;
  return c && c <= 2 ? c - 1u : (u32)rf_ghost_solid == 2;
}
static void set_solid(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < 2) d->village_hunters = (u8)(choice + 1);
}
static const char *const looks_names[] = {"GHOSTS", "NORMAL"};
static const struct rf_setting looks_setting = {
    "Village hunters",
    "How other hunters online\nlook in the village:\nsee-through as ghosts, or\nsolid as you are.",
    looks_names,
    2,
    solid,
    set_solid,
    RF_GROUP_ONLINE,
};

/*
 * Auto-connect: Online comes on by itself, once, the first time the hunter is
 * free in the village after a save loads, or as this is set ON. The Online row
 * has the say: set OFF, it stays off until the game closes (RF_KEPT_OFFLINE),
 * "Exit game" at the bed and another load included.
 */
static u32 auto_connect(void) {
  const struct rf_save_data *d = rf_save_data();
  const u8 c = d ? d->auto_connect : 0;
  return c && c <= 2 ? c - 1u : (u32)rf_ghost_auto == 2;
}
static void set_auto(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (!d || choice > 1) return;
  d->auto_connect = (u8)(choice + 1);
  if (choice) *rf_kept &= ~(u32)RF_KEPT_OFFLINE;
  auto_done = 0;
}
static const char *const auto_names[] = {"OFF", "ON"};
static const struct rf_setting auto_setting = {
    "Auto-connect",
    "Turns Online on by itself\neach time you load your\nhunter. Turn Online off\nand it stays off until\nyou close the game.",
    auto_names,
    2,
    auto_connect,
    set_auto,
    RF_GROUP_ONLINE,
    .kind = RF_ROW_SWITCH,
};

/* Whether peer `k` is to be seen here: heard from lately, in the village, in the same place. */
static u32 here(u32 k) {
  const struct rf_ghost_peer *peer = &rf_ghost_box.peers[k];
  return peer->active && news[k].quiet < TIMEOUT && peer->stage == my_stage;
}

/*
 * The crowd. Every peer is drawn as a copy of one of a few shared meshes,
 * not a unit of its own: the GE's cost (PPSSPP charges a fixed number of
 * cycles per vertex index drawn, and a skinned hunter is no dearer than a
 * still one) is in the mesh, and a copy is only a world matrix and a call.
 *
 * - The templates (players 1-3: idle, walk, run) are real hunter units, kept
 *   where the local hunter is so the game animates and draws them. Their
 *   draw (the hunter class's, through its vtable slot, rf_ghost_draw_slot)
 *   computes their joints (model +0x90, 0x250 apart, rows: the axes, then
 *   the translation); those are kept, a ring of frames, and what the draw
 *   put in the GE list is turned to NOPs, so the templates aren't seen.
 * - After the local hunter's own draw, each peer in view is drawn from a
 *   pose's vertex buffer (a template's joints, now or some frames ago: a
 *   second phase of the same walk or run; its sex's bare mesh, from the
 *   disc, rf_ghost_meshes): its own world matrix (its heading, its place,
 *   the camera's view), then a call of the mesh's strips, the whole mesh's
 *   for the nearest and the far one's for the rest. The poses drawn are
 *   skinned on the CPU first, once a frame.
 *
 * The meshes, the equipment's table (ghost-gear.c), the ring, the strip calls
 * and the vertex buffers are in the town bank (rf.h), as is what says
 * they're made (looks_made, kept): none of it is touched unless
 * rf_town_ready(), checked in the pad hook before the crowd is wanted, and
 * again in the draw. The GE reads the buffers and calls a frame later, from
 * the list kicked at the start of the next one; an overlay that loads over
 * the bank does so only after the town has stopped drawing, at the earliest
 * in the wait for the frame after it (src/patches/town-bank.ts).
 */
extern const u8 rf_ghost_meshes[];      /* the bare hunters, male and female (src/patches/ghost-mesh.ts) */
extern u32 rf_ghost_draw_slot[];         /* the lobby hunter class's draw, in its vtable */
extern const u8 rf_ghost_hunter_draw[]; /* the game's own: draw(unit) */
extern u32 rf_ghost_list[];             /* the GE list's write pointer */
extern u8 *const rf_ghost_engine[];     /* the game's GE engine object's global: its two 256 KB lists at +0x198 and +0x40198 */
extern u8 *const rf_ghost_camera[];     /* the camera's global; its view matrix at +0xBC0 */
extern u8 *const rf_ghost_layers[];     /* the draw layers' global */
extern const u8 rf_ghost_layer_add[];   /* add(layers, layer, unit, position, always): queue a unit to draw */

#define MODEL 0x190
#define JOINT_AT 0x90
#define JOINTS 21
#define VIEW 0xbc0
#define LIST_BYTES 0x40000
#define LISTS_AT 0x198 /* the engine object's first list */
#define SEXES 2
#define MAX_VERTS 1760
#define MAX_STRIPS 1024
#define MAX_LOD_STRIPS 512
#define RECORD_BYTES 32
/* A skinned vertex: u16 u, v; s8 normal and a pad; s16 position, 1/128 of a model unit. */
#define VERTEX_BYTES 14
#define VERTEX_TYPE 0x1122
#define TO_S16 128.0f
#define FROM_S16 256.0f /* the GE reads an s16 position as 1/32768 */
#define COPY_WORDS 16
#define ALPHA_TEST_OPAQUE 0xdbffc007u /* the game's for an opaque hunter: alpha 0xC0 or more */
#define NEAREST -60.0f /* a copy in front of the camera, which looks down -z */
/* Outside the view's sides (a little wider than the game's, and a hunter's size more): not drawn. */
#define SIDE 1.0f
#define UP 0.7f
#define HUNTER 200.0f
/*
 * The GE's time: PPSSPP charges about 20 cycles an index, more lit; the
 * village leaves about 5M of a 30 fps frame's 7.4M. The nearest copies get
 * the whole mesh (about 3,500 indices), the rest the far one (LOD) while the
 * frame has room.
 */
#define FULL_NEAR 16
#define INDEX_BUDGET 110000
/*
 * With 60 FPS on each list is drawn twice, in a frame half as long again (the
 * clock is 333 MHz, not 222): fewer whole meshes, so that the far ones stay.
 */
#define FULL_NEAR_60 8
#define INDEX_BUDGET_60 88000
/*
 * A solid hunter in one light is plainly darker than the local one, in the
 * game's three. The two more cost 14 cycles an index on some 37: the hunters
 * nearest the local one get them (pick_lit), paid for as they're drawn, and
 * only as many whole meshes are drawn as there are hunters in their armor.
 */
#define LIGHTS_COST(indices) ((indices) * 3 / 8)
#define FULL_NEAR_SOLID 12
#define LIT_MOST 16
#define LIT_KEEP 2  /* places past the last one a hunter already lit keeps its lights: paid for in `most` */
#define LIT_LEAST 4 /* and LIT_KEEP more: about two far copies of a full crowd in view go undrawn for each */
#define WORN_INDICES 4300 /* a set of equipment, about */
/* A peer drawn between its packets: on along its way, eased to where it said it was. */
#define AHEAD_FRAMES 6
#define SNAP 400.0f

typedef void (*draw_fn)(u8 *);

/*
 * rf_ghost_meshes: a mesh a sex (male, female), then their far ones. The far
 * strips index only the first far_verts records, which come first for that.
 */
struct mesh {
  u32 nv, nstrips, nindices, verts, lens, indices, inv, clut, tex;
};
struct lod {
  u32 nstrips, nindices, lens, indices, far_verts;
};
#define LOD_AT 18 /* words */

/* A pose: a template's joints, `delay` of its frames ago. */
struct pose {
  u8 template, delay;
};
#define POSES 5
static const struct pose poses[POSES] = {{0, 0}, {1, 0}, {1, 15}, {2, 0}, {2, 9}};
/* Each template's frames of joints kept: enough for its poses' delays. */
static const u8 ring_size[TEMPLATES] = {1, 16, 10};
static const u8 ring_at[TEMPLATES] = {0, 1, 17};
#define RING_FRAMES 27
/*
 * Men and women stand and walk in motions of their own, which the game picks by
 * a unit's sex (EU 0x09AAAC60, 0x09AAAD60); they run in the same. The templates
 * are the local hunter's sex, so the other's are sampled (rf_motion_pose), each
 * run on by a clock here: the first GAIT_POSES poses, of the first GAITS templates.
 * Standing is for both: every menu takes the idle template away, and a woman's
 * comes back in the men's stance, which the game has her leave after 8 seconds.
 * A copy is in her own from the start: a sex has one buffer to stand in.
 */
#define GAITS 2
#define GAIT_POSES 3
/* Where a pose's joints are in rf_gait_joints: standing's a sex, then the walk's. */
#define GAIT_AT(pose, sex) ((pose) ? (pose) + 1 : (sex))
#define TRAVEL 1 /* the joint a motion's way forward is on, every other but the first under it */
static const u16 gaits[GAITS][2] = {{1, 63}, {2, 64}}; /* the lower body's motion: a man's, a woman's */
static struct rf_gesture_run gait_runs[GAITS][2];       /* `end` 0 until one is drawn */
static u16 gait_clock[GAITS][2];                        /* the frame each is at */
RF_TOWN_BEGIN
static float ring[RING_FRAMES][JOINTS][12];

/*
 * A sex's mesh: its strips' calls (the whole mesh's, then the far one's), its
 * indices drawn, and the vertices the far one needs skinned.
 */
struct look {
  const struct mesh *mesh;
  u32 *full, *far;
  u32 full_indices, far_indices, far_verts;
};
static struct look looks[SEXES];
static u32 calls[SEXES][(MAX_STRIPS + MAX_LOD_STRIPS) * 2 + 2];
_Static_assert(SEXES * POSES == RF_BUFFERS, "a buffer a pose of each sex");
static u8 buffers[SEXES][POSES][MAX_VERTS * VERTEX_BYTES] __attribute__((aligned(16)));
static u32 looks_made;
float rf_gait_joints[GAIT_POSES + 1][JOINTS][12]; /* by GAIT_AT; not static for the tests */
RF_TOWN_END
static u32 gaits_posed; /* which of rf_gait_joints are this frame's, a bit each */
static u32 crowd; /* the crowd is drawn this frame */
/* Where the crowd's commands start in the local hunter's draw (photo mode hides the hunter's own). */
u32 *rf_ghost_crowd_at;
static u32 ntags; /* the nearest copies drawn this frame, for rf_ghost_tags to name */
static u8 tag_peer[TAGS];
static u32 own_slot;

/* Where each peer is drawn: eased between its packets. */
struct shown {
  float x, y, z, hx, hz;
  u8 known;
  u8 tag_w; /* its tag's glyphs' width, 0 before its first */
};
static struct shown shown[PEERS];

static u32 cmd(u32 c, u32 v) { return c << 24 | (v & 0xffffff); }
static u32 fcmd(u32 c, float f) {
  union {
    float f;
    u32 u;
  } x;
  x.f = f;
  return c << 24 | x.u >> 8;
}
static u32 base_of(u32 at) { return cmd(0x10, (at >> 8) & 0x0f0000); }

/* A strip list's calls: IADDR and PRIM each, then RET. */
static u32 *strip_calls(u32 *to, u32 n, u32 lens_at, u32 indices_at) {
  const u16 *lens = (const u16 *)(rf_ghost_meshes + lens_at);
  u32 at = (u32)(rf_ghost_meshes + indices_at);
  for (u32 k = 0; k < n; k++) {
    *to++ = cmd(0x02, at);                 /* IADDR */
    *to++ = cmd(0x04, 4u << 16 | lens[k]); /* PRIM: a triangle strip */
    at += lens[k] * 2;
  }
  *to++ = cmd(0x0b, 0); /* RET */
  return to;
}

/* Whether every vertex of `m` follows joints the skeleton has, so skin needn't ask each time. */
static u32 joints_fit(const struct mesh *m) {
  const u8 *joint = rf_ghost_meshes + m->verts + 22;
  for (u32 i = 0; i < m->nv; i++, joint += RECORD_BYTES) {
    for (u32 k = 0; k < 4; k++) {
      if (joint[k] >= JOINTS) return 0;
    }
  }
  return 1;
}

/* Both sexes' strip calls, and their vertex buffers' UVs, which don't change. */
static void make_looks(void) {
  looks_made = 1;
  for (u32 sex = 0; sex < SEXES; sex++) {
    struct look *l = &looks[sex];
    const struct mesh *m = (const struct mesh *)rf_ghost_meshes + sex;
    const struct lod *f = (const struct lod *)((const u32 *)rf_ghost_meshes + LOD_AT) + sex;
    l->mesh = 0;
    if (m->nv > MAX_VERTS || m->nstrips > MAX_STRIPS || f->nstrips > MAX_LOD_STRIPS) continue;
    if (f->far_verts > m->nv || !joints_fit(m)) continue;
    l->full = calls[sex];
    l->far = strip_calls(l->full, m->nstrips, m->lens, m->indices);
    strip_calls(l->far, f->nstrips, f->lens, f->indices);
    l->full_indices = m->nindices;
    l->far_indices = f->nindices;
    l->far_verts = f->far_verts;
    const u8 *from = rf_ghost_meshes + m->verts;
    for (u32 p = 0; p < POSES; p++) {
      for (u32 i = 0; i < m->nv; i++) {
        const u16 *uv = (const u16 *)(from + i * RECORD_BYTES + 18);
        u16 *to = (u16 *)(buffers[sex][p] + i * VERTEX_BYTES);
        to[0] = uv[0];
        to[1] = uv[1];
      }
    }
    l->mesh = m;
  }
}

/* A template drew: its joints into the ring, and its commands out of the list. */
static void keep(u32 t, u8 *g, u32 p0, u32 p1) {
  const u8 *model = *(const u8 **)(g + MODEL);
  if (!model) return;
  /* Frozen, the poses kept stay apart: the same joints each frame would make them one. */
  if (!frozen || !kept[t]) {
    float(*to)[12] = ring[ring_at[t] + kept[t] % ring_size[t]];
    for (u32 j = 0; j < JOINTS; j++) {
      const float *w = (const float *)(model + JOINT_AT + j * JOINT_BYTES);
      for (u32 r = 0; r < 4; r++) {
        for (u32 c = 0; c < 3; c++) to[j][r * 3 + c] = w[r * 4 + c];
      }
    }
    kept[t]++;
    templates[t].kept = templates[t].sex;
  }
  u32 *seg = (u32 *)p0;
  u32 words = ((p1 - p0) & (LIST_BYTES - 1)) / 4;
  for (u32 k = 0; k < words; k++) seg[k] = 0; /* NOP */
}

#define FRAME_STEP 2 /* a motion's frames in one of the game's */

/* How `sex` stands (gait 0) or walks (1), or 0 without the motion. */
static const struct rf_gesture_run *gait_run(u8 *own, u32 gait, u32 sex) {
  struct rf_gesture_run *run = &gait_runs[gait][sex];
  if (run->end) return run;
  if (!rf_motion_find(own, gaits[gait][sex], run)) return 0;
  if (run->loop == RF_GESTURE_ONCE) run->loop = 0;
  gait_clock[gait][sex] = run->loop; /* never in what leads up to it, so a pose behind it is always in the lap */
  return run->end ? run : 0;
}

/* A frame of the game: the gaits sampled so far go on. */
static void gaits_on(void) {
  for (u32 t = 0; t < GAITS; t++) {
    for (u32 sex = 0; sex < SEXES; sex++) {
      const struct rf_gesture_run *run = &gait_runs[t][sex];
      if (!run->end) continue; /* nobody has been drawn in it */
      gait_clock[t][sex] += FRAME_STEP;
      if (gait_clock[t][sex] > run->end) gait_clock[t][sex] = run->loop;
    }
  }
}

/* Pose `p`'s joints for `sex`, sampled once a frame; 0 if they can't be. */
static float (*gait_of(u32 p, u32 sex))[12] {
  const u32 t = poses[p].template, at = GAIT_AT(p, sex);
  float(*joints)[12] = rf_gait_joints[at];
  if (gaits_posed & 1u << at) return joints;
  u8 *own = unit(own_slot);
  const struct rf_gesture_run *run = own ? gait_run(own, t, sex) : 0;
  if (!run) return 0;
  s32 frame = gait_clock[t][sex] - poses[p].delay * FRAME_STEP;
  if (frame < run->loop) frame += run->end - run->loop + FRAME_STEP; /* the end of the lap before */
  if (!rf_motion_pose(own, gaits[t][sex], (float)frame, joints)) return 0;
  /* The motion carries the hunter on, at joint 1: the game moves the unit by that, and keeps the joint at its feet. */
  const float on = joints[TRAVEL][11];
  for (u32 j = TRAVEL; j < JOINTS; j++) joints[j][11] -= on;
  gaits_posed |= 1u << at;
  return joints;
}

/* Pose `p`'s joints for a hunter of `sex`: its template's, `delay` of its frames ago, or sampled. */
static float (*joints_of(u32 p, u32 sex))[12] {
  const struct pose *pose = &poses[p];
  const u32 t = pose->template, frames = kept[t];
  if (!p || (p < GAIT_POSES && sex != templates[t].kept)) {
    float(*sampled)[12] = gait_of(p, sex);
    if (sampled) return sampled;
  }
  if (p && !frames) return joints_of(0, sex); /* a gesture's, from a walk whose template hasn't drawn */
  u32 back = pose->delay < frames ? pose->delay : frames - 1;
  return ring[ring_at[t] + (frames - 1 - back) % ring_size[t]];
}

/*
 * The skinning matrices of the joints `W`: each joint's inverse bind, then its pose (row
 * vectors). They may be of the other sex's skeleton (a run's, or sampled on the
 * local hunter's): the two are the same to 2 units (the arms), so either mesh
 * takes them.
 */
static void skinning(const struct mesh *m, const float (*W)[12], float S[JOINTS][12]) {
  const float *inv = (const float *)(rf_ghost_meshes + m->inv);
  for (u32 j = 0; j < JOINTS; j++) {
    const float *a = inv + j * 16;
    const float *w = W[j];
    for (u32 r = 0; r < 4; r++) {
      for (u32 c = 0; c < 3; c++) {
        S[j][r * 3 + c] =
            a[r * 4] * w[c] + a[r * 4 + 1] * w[3 + c] + a[r * 4 + 2] * w[6 + c] + a[r * 4 + 3] * w[9 + c];
      }
    }
  }
}

/*
 * Clamped after the cut to a whole number, not before: integer compares, and
 * the same result as the float clamps for any value under 2^31 either way,
 * which a skinned hunter always is.
 */
static s8 to_s8(float v) {
  s32 i = (s32)(v * (127.0f / 32767.0f));
  return (s8)(i > 127 ? 127 : i < -127 ? -127 : i);
}

static s16 to_s16(float v) {
  v *= TO_S16;
  v += v < 0 ? -0.5f : 0.5f;
  s32 i = (s32)v;
  return (s16)(i > 32767 ? 32767 : i < -32767 ? -32767 : i);
}

/*
 * A mesh's first `nv` vertices in a pose, into a vertex buffer. Most vertices
 * follow one joint; every joint is one the skeleton has (make_looks saw to it).
 */
static void skin(const struct mesh *m, const float (*W)[12], u32 nv, u8 *vb) {
  float S[JOINTS][12];
  skinning(m, W, S);
  const u8 *rec = rf_ghost_meshes + m->verts;
  u8 *o = vb;
  for (u32 i = 0; i < nv; i++, rec += RECORD_BYTES, o += VERTEX_BYTES) {
    const float *p = (const float *)rec;
    const s16 *n = (const s16 *)(rec + 12);
    const u8 *joint = rec + 22, *weight = rec + 26;
    float px = p[0], py = p[1], pz = p[2], nx = n[0], ny = n[1], nz = n[2];
    float ox, oy, oz, mx, my, mz;
    if (weight[0] == 255) {
      const float *a = S[joint[0]];
      ox = px * a[0] + py * a[3] + pz * a[6] + a[9];
      oy = px * a[1] + py * a[4] + pz * a[7] + a[10];
      oz = px * a[2] + py * a[5] + pz * a[8] + a[11];
      mx = nx * a[0] + ny * a[3] + nz * a[6];
      my = nx * a[1] + ny * a[4] + nz * a[7];
      mz = nx * a[2] + ny * a[5] + nz * a[8];
    } else {
      ox = oy = oz = mx = my = mz = 0;
      for (u32 k = 0; k < 4 && weight[k]; k++) {
        float w = weight[k] * (1.0f / 255.0f);
        const float *a = S[joint[k]];
        ox += w * (px * a[0] + py * a[3] + pz * a[6] + a[9]);
        oy += w * (px * a[1] + py * a[4] + pz * a[7] + a[10]);
        oz += w * (px * a[2] + py * a[5] + pz * a[8] + a[11]);
        mx += w * (nx * a[0] + ny * a[3] + nz * a[6]);
        my += w * (nx * a[1] + ny * a[4] + nz * a[7]);
        mz += w * (nx * a[2] + ny * a[5] + nz * a[8]);
      }
    }
    s8 *on = (s8 *)(o + 4);
    on[0] = to_s8(mx);
    on[1] = to_s8(my);
    on[2] = to_s8(mz);
    s16 *op = (s16 *)(o + 8);
    op[0] = to_s16(ox);
    op[1] = to_s16(oy);
    op[2] = to_s16(oz);
  }
}

/* Which pose a peer is drawn in. */
static u32 pose_of(u32 k) {
  const struct rf_ghost_peer *peer = &rf_ghost_box.peers[k];
  u32 move = peer->move;
  if (!move) move = peer->speed < IDLE_BELOW ? MOVE_IDLE : peer->speed < RUN_FROM ? MOVE_WALK : MOVE_RUN;
  if (move == MOVE_WALK && peer->speed < IDLE_BELOW / 3) move = MOVE_IDLE; /* walking into a wall */
  if (move == MOVE_IDLE) return 0;
  return (move == MOVE_WALK ? 1 : 3) + (k & 1);
}

/*
 * A peer's gesture as it's drawn: the motion runs here, from when the gesture
 * was heard, so nothing but which one it is is sent. It's blended in from what
 * the peer did before, and out again, over FADE frames, as the game's own is
 * over about as many. One gesture after another (Despair, then getting up)
 * goes straight over.
 */
#define FADE 5
struct acting {
  struct rf_gesture_run run;
  u16 frame;
  u8 gesture, weight; /* 0 to FADE */
  u8 heard;           /* what was heard last, with its turn: the same gesture in another starts over */
  u8 pose;            /* what it was in before, to blend from */
};
static struct acting acting[PEERS];

static void act(u32 k) {
  struct acting *a = &acting[k];
  const u32 now = rf_ghost_box.gestures[k];
  if (now && now != a->heard) {
    u8 *own = unit(own_slot);
    a->gesture = 0;
    if (own && rf_gesture_find(own, RF_GESTURE_ID(now), &a->run)) {
      a->gesture = (u8)RF_GESTURE_ID(now);
      a->frame = a->run.from;
      if (!shown[k].known && a->run.loop != RF_GESTURE_ONCE) {
        /* It was at it before it was seen here: on with it, not from its start. */
        a->frame = a->run.loop;
        a->weight = FADE - 1;
      }
    }
  } else if (a->gesture) {
    a->frame += FRAME_STEP;
    if (a->frame > a->run.end) a->frame = a->run.loop == RF_GESTURE_ONCE ? a->run.end : a->run.loop;
  }
  a->heard = (u8)now;
  if (!now) a->pose = (u8)pose_of(k);
  if (now && a->gesture) {
    if (a->weight < FADE) a->weight++;
  } else if (!a->weight || !--a->weight) {
    a->gesture = 0;
    a->weight = 0;
  }
}

/* Each peer here, eased towards where it is by now: on its way since its last packet. */
static void ease(void) {
  gaits_on();
  for (u32 k = 0; k < PEERS; k++) {
    struct shown *s = &shown[k];
    if (!here(k)) {
      s->known = 0;
      acting[k].gesture = acting[k].weight = acting[k].heard = acting[k].pose = 0;
      continue;
    }
    act(k);
    const struct rf_ghost_peer *peer = &rf_ghost_box.peers[k];
    float on = peer->speed * (float)(news[k].quiet < AHEAD_FRAMES ? news[k].quiet : AHEAD_FRAMES);
    float x = peer->x + peer->dx * on, z = peer->z + peer->dz * on;
    float dx = x - s->x, dz = z - s->z;
    if (!s->known || dx * dx + dz * dz > SNAP * SNAP) {
      s->x = x;
      s->y = peer->y;
      s->z = z;
      s->hx = peer->dx;
      s->hz = peer->dz;
      s->known = 1;
      continue;
    }
    s->x += dx * 0.5f;
    s->y += (peer->y - s->y) * 0.5f;
    s->z += dz * 0.5f;
    s->hx += (peer->dx - s->hx) * 0.3f;
    s->hz += (peer->dz - s->hz) * 0.3f;
  }
}

/* A copy in view this frame. */
struct copy {
  float t[3], ahead;
  u8 peer, sex, pose, far;
  u8 worn; /* drawn in its equipment: its place in `sets`, from 1 */
  u8 buffer; /* bare: the vertex buffer it's drawn from, its pose's or one lent (rf_gesture_buffers) */
  u16 apart; /* how far it is from the local hunter */
};
RF_TOWN_BEGIN
static struct copy copies[PEERS]; /* this draw's: only draw_crowd's */
RF_TOWN_END

/* The joints copy `c` is drawn in: its pose's, or its gesture's, which go in `room`. */
static const float (*posed(const struct copy *c, float (*room)[12]))[12] {
  const struct acting *a = &acting[c->peer];
  /* In from what it did before, out to what it does now. */
  const float(*base)[12] = (const float(*)[12])joints_of(a->heard ? a->pose : c->pose, c->sex);
  u8 *own = unit(own_slot);
  if (!a->weight || !own) return base;
  if (!rf_gesture_pose(own, a->gesture, (float)a->frame, (float)a->weight * (1.0f / FADE), base, room)) return base;
  return (const float(*)[12])room;
}
/*
 * The copies nearest the local hunter wear their players' equipment (ghost-gear.c) when its
 * pieces are in the cache; a set is about 4,300 indices, a little more than
 * the whole bare mesh.
 */
#define WORN_NEAR RF_GEAR_HUNTERS
static struct rf_gear_set sets[WORN_NEAR];
static u8 order[PEERS]; /* the copies, nearest the camera first */

/* Copy `c`'s world matrix: its heading, its place and the view, a model unit `scale` long. */
static u32 *world_out(u32 *o, const struct copy *c, const float *V, float scale) {
  const struct shown *s = &shown[c->peer];
  float dx = s->hx, dz = s->hz, l = root(dx * dx + dz * dz);
  if (l < 0.01f) {
    dx = 0;
    dz = scale;
  } else {
    dx *= scale / l;
    dz *= scale / l;
  }
  /* Whose it is, for 60 FPS: without it the copies are one model drawn many times. */
  *o++ = RF_FRAME_TAG(s);
  /* Model +z faces the way the peer moves: rows x = (dz, 0, -dx), y, z = (dx, 0, dz). */
  *o++ = cmd(0x3a, 0);
  for (u32 r = 0; r < 3; r++) *o++ = fcmd(0x3b, dz * V[r] - dx * V[8 + r]);
  for (u32 r = 0; r < 3; r++) *o++ = fcmd(0x3b, scale * V[4 + r]);
  for (u32 r = 0; r < 3; r++) *o++ = fcmd(0x3b, dx * V[r] + dz * V[8 + r]);
  for (u32 r = 0; r < 3; r++) *o++ = fcmd(0x3b, c->t[r]);
  return o;
}

static u8 lit[PEERS]; /* peers drawn in all three lights, while they're solid */

/*
 * Who gets all three lights: the hunters nearest the local one, in view or
 * not, as many as there's room for were everyone here in view. So neither the
 * camera nor two hunters trading places turns anyone's lights on and off.
 */
static void pick_lit(u32 budget) {
  u8 near[PEERS]; /* the peers here, nearest first */
  float away[PEERS];
  u32 n = 0;
  for (u32 k = 0; k < PEERS; k++) {
    if (!here(k) || !shown[k].known) {
      lit[k] = 0;
      continue;
    }
    const float x = shown[k].x - rf_ghost_box.self.x, y = shown[k].y - rf_ghost_box.self.y,
                z = shown[k].z - rf_ghost_box.self.z;
    away[k] = x * x + y * y + z * z;
    u32 at = n++;
    while (at && away[near[at - 1]] > away[k]) {
      near[at] = near[at - 1];
      at--;
    }
    near[at] = (u8)k;
  }
  u32 most = LIT_MOST;
  if (n > LIT_MOST) {
    const u32 all = WORN_NEAR * WORN_INDICES + (n - WORN_NEAR) * looks[0].far_indices;
    most = budget > all ? (budget - all) / LIGHTS_COST(WORN_INDICES) : 0;
    if (most > LIT_MOST + LIT_KEEP) most = LIT_MOST + LIT_KEEP;
    most = most > LIT_KEEP + LIT_LEAST ? most - LIT_KEEP : LIT_LEAST;
  }
  for (u32 i = 0; i < n; i++) lit[near[i]] = i < most + (lit[near[i]] ? LIT_KEEP : 0);
}

/* The lights copy `c` is drawn in, past light 0. */
static u32 *lights_out(u32 *o, const struct copy *c) {
  *o++ = cmd(0x19, lit[c->peer]);
  *o++ = cmd(0x1a, lit[c->peer]);
  return o;
}

/* Copy `c`'s world matrix (scaled from s16), buffer and strips. */
static u32 *copy_out(u32 *o, const struct copy *c, const float *V) {
  o = world_out(o, c, V, FROM_S16);
  const struct look *look = &looks[c->sex];
  *o++ = cmd(0x01, (u32)buffers[c->sex][c->buffer]);        /* VADDR */
  *o++ = cmd(0x0a, (u32)(c->far ? look->far : look->full)); /* CALL */
  return o;
}

/* A sex's texture: the atlas in the mesh table. */
static u32 *texture_out(u32 *o, const struct mesh *m) {
  const u32 clut = (u32)(rf_ghost_meshes + m->clut), tex = (u32)(rf_ghost_meshes + m->tex);
  *o++ = cmd(0xa0, tex);
  *o++ = cmd(0xa8, (tex >> 8 & 0xff0000) | 256);
  *o++ = cmd(0xb0, clut);
  *o++ = cmd(0xb1, clut >> 8 & 0xff0000);
  *o++ = cmd(0xc4, 0x20); /* load the palette */
  *o++ = cmd(0xcb, 0);    /* texture flush */
  return o;
}

/*
 * The crowd, after the local hunter's own draw (`seg`, `words` of it): its
 * lighting and material, then each peer's copy, farthest first, so a nearer
 * ghost blends over a farther one.
 */
static void draw_crowd(const u32 *seg, u32 words, u32 *out) {
  ntags = 0;
  u32 first = 0;
  while (first < words && seg[first] >> 24 != 0x3a) first++; /* its world matrix */
  if (first + 13 >= words) return;
  u32 tail = first + 13, tail_end = tail;
  while (tail_end < words && seg[tail_end] >> 24 != 0x1e) tail_end++;
  const u32 lists = (u32)*rf_ghost_engine + LISTS_AT;
  u32 *end = (u32 *)(((u32)out - lists & ~(LIST_BYTES - 1)) + lists + LIST_BYTES);
  const float *V = (const float *)(*rf_ghost_camera + VIEW);
  rf_ghost_box.frames++;
  gaits_posed = 0;
  /* The copies in view, nearest first. */
  u32 n = 0, seen = 0, behind = 0;
  u8 beside[PEERS]; /* the copies, nearest the local hunter first */
  for (u32 k = 0; k < PEERS; k++) {
    if (!here(k) || !shown[k].known) continue;
    seen++;
    const struct rf_ghost_peer *peer = &rf_ghost_box.peers[k];
    u32 sex = peer->sex ? 1 : 0, pose = pose_of(k);
    if (!looks[sex].mesh) continue;
    /* Standing is sampled: it needn't wait for its template, which a menu keeps away. */
    if (!kept[poses[pose].template] && (pose || !gait_of(0, sex))) continue;
    const struct shown *s = &shown[k];
    struct copy *c = &copies[n];
    for (u32 r = 0; r < 3; r++) c->t[r] = s->x * V[r] + s->y * V[4 + r] + s->z * V[8 + r] + V[12 + r];
    float ax = c->t[0] < 0 ? -c->t[0] : c->t[0], ay = c->t[1] < 0 ? -c->t[1] : c->t[1];
    c->ahead = -c->t[2];
    if (c->ahead < -NEAREST || ax > c->ahead * SIDE + HUNTER || ay > c->ahead * UP + HUNTER) {
      behind++; /* not in view: the GE would charge for it all the same */
      continue;
    }
    c->peer = (u8)k;
    c->sex = (u8)sex;
    c->pose = (u8)pose;
    c->worn = 0;
    const float ox = s->x - rf_ghost_box.self.x, oy = s->y - rf_ghost_box.self.y, oz = s->z - rf_ghost_box.self.z;
    const float apart = root(ox * ox + oy * oy + oz * oz);
    c->apart = apart < 65535.0f ? (u16)apart : 65535;
    u32 at = n;
    while (at && copies[order[at - 1]].ahead > c->ahead) {
      order[at] = order[at - 1];
      at--;
    }
    order[at] = (u8)n;
    at = n;
    while (at && copies[beside[at - 1]].apart > c->apart) {
      beside[at] = beside[at - 1];
      at--;
    }
    beside[at] = (u8)n++;
  }
  /*
   * Whole meshes for the nearest, far ones after, while the GE has time. A
   * pose no whole mesh is drawn in is skinned only as far as the far one reaches.
   */
  const u32 twice = rf_frames60_on && rf_frames60_on();
  const u32 opaque = solid();
  const u32 budget = twice ? INDEX_BUDGET_60 : INDEX_BUDGET;
  const u32 near = twice ? FULL_NEAR_60 : opaque ? FULL_NEAR_SOLID : FULL_NEAR;
  if (opaque) pick_lit(budget);
  u32 indices = 0, used = 0, whole = 0, fars = 0, drawn = 0, worn = 0, gear_words = 0;
  /* The list's room for equipment, past what the bare copies and the state around them take. */
  const u32 fixed = first + (tail_end - tail) + 128 + n * (COPY_WORDS + 8);
  const u32 room = (u32)(end - out) > fixed ? (u32)(end - out) - fixed : 0;
  rf_gear_begin(rf_ghost_box.frames);
  /*
   * Who the equipment's cache goes to when it can't hold everyone's: the
   * hunters nearest the local one, wherever the camera is. By how far ahead
   * of the camera they were, one at the view's edge took it from the one the
   * player stood beside, and it changed hands as the camera turned.
   */
  for (u32 i = 0; i < n && i < WORN_NEAR; i++) {
    struct copy *c = &copies[beside[i]];
    /* A weapon says the peer's identity has come: every hunter has one. */
    if (rf_ghost_box.gear[c->peer][0] == 1 &&
        rf_gear_resolve(rf_ghost_box.gear[c->peer], c->sex, c->apart, &sets[i])) {
      c->worn = (u8)(i + 1);
    }
  }
  for (; drawn < n; drawn++) {
    struct copy *c = &copies[order[drawn]];
    const struct look *l = &looks[c->sex];
    const u32 lights = opaque && lit[c->peer];
    if (c->worn) {
      const struct rf_gear_set *set = &sets[c->worn - 1];
      const u32 cost = set->indices + (lights ? LIGHTS_COST(set->indices) : 0);
      if (indices + cost <= budget && gear_words + set->words + COPY_WORDS <= room) {
        worn++;
        c->far = 0;
        indices += cost;
        gear_words += set->words + COPY_WORDS;
        continue;
      }
      c->worn = 0;
    }
    u32 cost = l->full_indices + (lights ? LIGHTS_COST(l->full_indices) : 0);
    c->far = drawn >= near || indices + cost > budget;
    if (c->far) cost = l->far_indices + (lights ? LIGHTS_COST(l->far_indices) : 0);
    if (indices + cost > budget) break;
    indices += cost;
    fars += c->far;
  }
  struct rf_buffer_ask asks[PEERS];
  u32 bare = 0;
  for (u32 i = 0; i < drawn; i++) {
    const struct copy *c = &copies[order[i]];
    if (c->worn) continue;
    struct rf_buffer_ask *a = &asks[bare++];
    a->who = c->peer;
    a->idle = (u8)(c->sex * POSES);
    a->pose = c->pose;
    a->own = acting[c->peer].weight != 0;
  }
  rf_gesture_buffers(asks, bare, POSES);
  const struct copy *lent_to[SEXES * POSES]; /* the copy whose gesture a buffer takes, or 0 */
  for (u32 b = 0; b < SEXES * POSES; b++) lent_to[b] = 0;
  bare = 0;
  for (u32 i = 0; i < drawn; i++) {
    struct copy *c = &copies[order[i]];
    if (c->worn) continue;
    c->buffer = asks[bare++].buffer;
    const u32 b = c->sex * POSES + c->buffer;
    if (acting[c->peer].weight && c->buffer) lent_to[b] = c;
    used |= 1u << b;
    if (!c->far) whole |= 1u << b;
  }
  rf_ghost_box.worn = worn;
  rf_ghost_box.seen = seen;
  rf_ghost_box.behind = behind;
  rf_ghost_box.poses = used;
  rf_ghost_box.copies = drawn;
  rf_ghost_box.fars = fars;
  ntags = drawn < TAGS ? drawn : TAGS; /* `order` is nearest first */
  for (u32 i = 0; i < ntags; i++) tag_peer[i] = copies[order[i]].peer;
  if (!drawn) return;
  u32 *o = out;
  if (o + fixed + gear_words >= end) return;
  /*
   * The game kicks a frame's list (its cache written back first) just before
   * the units' draw of the next. PPSSPP runs a list whole when it's kicked,
   * so the buffers are free again by now; a PSP's GE may still be reading
   * the last frame's copies from them, and draw a pose a frame early or torn.
   * Waiting for it (the game's wait, EU 0x088597BC, about a millisecond
   * later) and skinning then cost PPSSPP a third of its frames with 63
   * copies, and a second set of buffers doesn't fit the blob's room.
   */
  float room_for[JOINTS][12]; /* a gesture's joints */
  for (u32 b = 0; b < SEXES * POSES; b++) {
    if (!(used & 1u << b)) continue;
    const struct look *l = &looks[b / POSES];
    u32 nv = whole & 1u << b ? l->mesh->nv : l->far_verts;
    const float(*W)[12] = lent_to[b] ? posed(lent_to[b], room_for)
                                       : (const float(*)[12])joints_of(b % POSES, b / POSES);
    skin(l->mesh, W, nv, buffers[b / POSES][b % POSES]);
  }
  for (u32 k = 0; k < first; k++) *o++ = seg[k]; /* its lights and the rest */
  *o++ = base_of((u32)buffers);
  *o++ = cmd(0x13, 0); /* OFFSET */
  *o++ = cmd(0x18, 1); /* light 0 on, 1 and 2 off: one is enough for a ghost to look lit (lights_out) */
  *o++ = cmd(0x19, 0);
  *o++ = cmd(0x1a, 0);
  /*
   * Solid, a copy is drawn as the game draws an opaque hunter: no blending, and
   * its alpha test for one, which leaves out a texture's clear texels. It would
   * drop a see-through mesh whole. The local hunter's own draw may have set
   * another, for a hunter fading in: that's what is restored after.
   */
  u32 alpha_test = ALPHA_TEST_OPAQUE;
  for (u32 k = 0; k < words; k++) {
    if (seg[k] >> 24 == 0xdb) alpha_test = seg[k];
  }
  *o++ = cmd(0x1d, 0); /* no culling: strips wind both ways */
  *o++ = cmd(0x23, 1); /* depth test, less or equal, depth written */
  *o++ = cmd(0xde, 5);
  *o++ = cmd(0xe7, 0);
  for (u32 k = tail; k < tail_end; k++) *o++ = seg[k]; /* its material */
  if (opaque) *o++ = ALPHA_TEST_OPAQUE;
  *o++ = cmd(0x22, opaque);
  *o++ = cmd(0x17, 1); /* lighting */
  *o++ = cmd(0x21, !opaque); /* blending: source alpha, one minus source alpha */
  *o++ = cmd(0xdf, 0x32);
  *o++ = cmd(0x58, opaque ? 0xff : GHOST_ALPHA);
  *o++ = cmd(0x1e, 1);
  *o++ = cmd(0xc2, 0);
  *o++ = cmd(0xc3, 5);      /* 8-bit indexed */
  *o++ = cmd(0xb8, 0x0708); /* 256 x 128 */
  *o++ = cmd(0xc5, 0x00ff01); /* the palette: RGBA5551 */
  *o++ = cmd(0xc9, 0x100); /* modulate, with the texture's alpha */
  *o++ = cmd(0xc6, 0x0101);
  *o++ = cmd(0xc7, 0x0101);
  *o++ = fcmd(0x48, 1.0f);
  *o++ = fcmd(0x49, 1.0f);
  *o++ = cmd(0x4a, 0);
  *o++ = cmd(0x4b, 0);
  *o++ = cmd(0x12, VERTEX_TYPE);
  for (u32 sex = 0; sex < SEXES; sex++) {
    u32 any = 0;
    for (u32 k = drawn; k-- > 0;) {
      const struct copy *c = &copies[order[k]];
      if (c->sex != sex || c->worn) continue;
      if (!any++) o = texture_out(o, looks[sex].mesh);
      if (opaque) o = lights_out(o, c);
      o = copy_out(o, c, V);
    }
  }
  if (worn) {
    /*
     * The equipped copies, as the game draws a hunter: back faces
     * culled, and a texture's clear texels left out. The meshes set their own
     * vertex type and front face.
     */
    *o++ = cmd(0x1d, 1);
    *o++ = cmd(0x22, 1);
    if (!opaque) *o++ = cmd(0xdb, 0xff0006); /* alpha above 0 */
    *o++ = cmd(0x55, RF_GEAR_AMBIENT);
    *o++ = cmd(0x56, RF_GEAR_DIFFUSE);
    for (u32 k = drawn; k-- > 0;) {
      const struct copy *c = &copies[order[k]];
      if (!c->worn) continue;
      if (opaque) o = lights_out(o, c);
      o = world_out(o, c, V, 1.0f);
      o = rf_gear_draw(o, &sets[c->worn - 1], posed(c, room_for));
    }
    *o++ = cmd(0x1d, 0);
    *o++ = fcmd(0x48, 1.0f);
    *o++ = fcmd(0x49, 1.0f);
  }
  /*
   * The game turns lights 0-2 on once, at boot (EU 0x0884B828), and no draw of
   * its own sets them again: left off, every character after stays dark.
   */
  *o++ = cmd(0x19, 1);
  *o++ = cmd(0x1a, 1);
  if (opaque || worn) *o++ = alpha_test;
  /* What the game's own hunter draw ends with. */
  *o++ = cmd(0x22, 0);
  *o++ = cmd(0x21, 0);
  *o++ = cmd(0x17, 0);
  *o++ = cmd(0x55, 0x7f7f7f);
  *o++ = cmd(0x58, 0xff);
  *o++ = cmd(0x10, 0x080000);
  rf_ghost_list[0] = (u32)o;
  rf_ghost_box.room = (u32)(end - o);
}

/*
 * The game queues only hunters in view and not hidden (EU 0x08866700, by
 * EU 0x0884C9B8: layer 5, or 7 if see-through), then draws the layers in
 * order. The local hunter draws in layer 5, so the hidden templates queued
 * here, in layer 7, draw this frame, wherever the camera looks.
 */
static void queue_templates(void) {
  for (u32 t = 0; t < TEMPLATES; t++) {
    u8 *g = unit(t + 1);
    if (!templates[t].spawned || !g) continue;
    if (rf_call8(rf_ghost_layer_add, (u32)*rf_ghost_layers, SEE_THROUGH_LAYER, (u32)g, (u32)(g + UNIT_POSITION),
                 1, 0, 0, 0) == 1) {
      *(u32 *)(g + UNIT_FLAGS) |= QUEUED; /* as the game marks the hunters it queues */
    }
  }
}

/* The hunter class's draw, for every hunter unit in the village. */
static void draw(u8 *g) {
  draw_fn game = (draw_fn)rf_ghost_hunter_draw;
  if (!crowd || !rf_town_ready()) {
    ntags = 0;
    game(g);
    return;
  }
  u32 slot = g[UNIT_SLOT];
  u32 p0 = rf_ghost_list[0];
  game(g);
  u32 p1 = rf_ghost_list[0];
  if (slot >= 1 && slot <= TEMPLATES && templates[slot - 1].spawned && unit(slot) == g) {
    keep(slot - 1, g, p0, p1);
  } else if (slot == own_slot) {
    queue_templates();
    rf_ghost_crowd_at = (u32 *)p1;
    draw_crowd((const u32 *)p0, ((p1 - p0) & (LIST_BYTES - 1)) / 4, (u32 *)p1);
  }
}

/*
 * Where the templates stand: on the ground behind the camera, out of view.
 * Hidden, they still kick up dust and cast their shadows where they are, and
 * where the local hunter is that showed at their feet. Their joints are the
 * model's own, so where they stand doesn't change the copies.
 */
/*
 * Past the camera, along the ground. The village's camera looks down 23° at
 * most, or 55° with smooth tilt (camera.c's HIGHEST): from the camera, the
 * spot is then some 70° or more below where it looks, even 1.5 times as far
 * back, and the widest field of view is 35° each way up and down. Photo
 * mode's camera looks anywhere, but it stops the town: nothing moves to kick
 * up dust.
 */
#define BEHIND 600.0f
static void out_of_view(const float *own, float *at) {
  at[0] = own[0];
  at[1] = own[1];
  at[2] = own[2];
  const u8 *camera = *rf_ghost_camera;
  if (!camera) return;
  const float *V = (const float *)(camera + VIEW);
  /* The view is the world turned and moved (row vectors): the camera's place, and its back along the ground. */
  float back_x = V[2], back_z = V[10], l = root(back_x * back_x + back_z * back_z);
  if (l < 0.01f) return; /* looking straight down: only photo mode's does */
  for (u32 i = 0; i < 3; i += 2) {
    at[i] = -(V[12] * V[4 * i] + V[13] * V[4 * i + 1] + V[14] * V[4 * i + 2]);
  }
  at[0] += back_x / l * BEHIND;
  at[2] += back_z / l * BEHIND;
}

/*
 * Whether a menu has the town: the smithy, a shop, a box, the START menu (the
 * town object's state, 0 while the hunter walks about). Their weapon previews
 * load into player 1's buffers, and hall-rebuild.c keeps them out of those
 * while unit 1 has a hunter: the preview would show what that hunter holds.
 * So the idle template, unit 1, goes meanwhile: standing copies are sampled,
 * and only without the game's motion hold the pose last kept from it.
 */
static u32 in_menu(void) {
  const u8 *town = *rf_ghost_town;
  return town && *(const u32 *)town != 0;
}

/*
 * The templates, while anyone is here; they go some time after the last,
 * and at once while the town bank isn't there to draw them from.
 */
static void crowd_frame(u8 *table, u8 *own, u32 bank) {
  u32 any = 0;
  for (u32 k = 0; k < PEERS; k++) any |= here(k);
  if (!bank) wanted = 0;
  else if (any) wanted = TIMEOUT;
  else if (wanted && !frozen) wanted--;
  u32 sex = record(table, own_slot)[PLAYER_SEX];
  float at[3];
  out_of_view((const float *)(own + UNIT_POSITION), at);
  for (u32 t = 0; t < TEMPLATES; t++) {
    struct template *tp = &templates[t];
    u32 p = t + 1;
    u8 *g = unit(p);
    /* It never came, or went. One still in the queue is only slow to load, and comes yet. */
    if (tp->spawned && !g && !frozen && queue_free() && ++tp->waiting > SPAWN_WAIT) tp->spawned = 0;
    if (!wanted) {
      if (g && queue_free()) despawn(p);
      if (g || !tp->spawned) {
        tp->spawned = 0;
        if (bank) kept[t] = 0;
      }
      continue;
    }
    if (p == 1 && in_menu()) {
      /* A spawn still queued is despawned once its unit shows. */
      if (g && queue_free()) {
        despawn(p);
        tp->spawned = 0;
      } else if (g) {
        hold(g, t, at);
      }
      continue;
    }
    if (!g) {
      if (!tp->spawned && queue_free()) {
        spawn(table, p, (u8)sex);
        tp->spawned = 1;
        tp->sex = (u8)sex;
        tp->waiting = 0;
        if (t) kept[t] = 0; /* idle's one pose stands in until the new one draws */
      }
      continue;
    }
    if (queue_free()) tp->spawned = 1; /* one queued before a change of place, which forgot it: the queue goes on after */
    hold(g, t, at);
  }
  if (bank && !looks_made) make_looks();
  if (!frozen) ease();
  crowd = wanted != 0;
}

/*
 * The crowd is drawn from the local hunter's draw, which the game skips when
 * they're out of view, as they never are until photo mode flies the camera off.
 * Meanwhile their model's cull radius takes in everything.
 */
#define MODEL_DATA 0x50
#define CULL_RADIUS 0x0c
#define EVERYWHERE 1.0e9f
static float *widened; /* the radius made EVERYWHERE, and what it was */
static float radius_was;

static void keep_drawn(u8 *own) {
  u8 *data = own ? *(u8 **)(own + MODEL_DATA) : 0;
  float *radius = data ? (float *)(data + CULL_RADIUS) : 0;
  if (radius == widened) return;
  if (widened && *widened == EVERYWHERE) *widened = radius_was;
  widened = radius;
  if (radius) {
    radius_was = *radius;
    *radius = EVERYWHERE;
  }
}

static void town(u8 *table);

/* Equipped ghosts are wanted this frame: the crowd is up, with someone here. */
static u32 gear_live;

static void pad(u8 *ctrl) {
  (void)ctrl;
  u8 *table = *rf_ghost_players;
  if (!table) {
    town_now = 0;
    rf_gear_quiet(); /* DATA.BIN isn't kept open meanwhile; the cache is, for the House and back */
    return;
  }
  gear_live = 0;
  town(table);
  rf_gear_frame(gear_live, rf_ghost_box.cache_cap);
  gear_stats();
}

static void town(u8 *table) {
  frozen = rf_photo_holds();
  keep_drawn(frozen && crowd ? unit(table[SAVE_HUNTER]) : 0);
  u32 village = in_village(table);
  publish(table, village);
  /*
   * The game is online (the Gathering Hall; 0 again once the hunter walks
   * out, seen in the hall and the village): the row forgets an earlier
   * failure, even one long gone down, and the hall says how its own try went.
   */
  hall_online = *rf_net_state && NET_ONLINE(*rf_net_state);
  if (hall_online) {
    /* On a LAN it stays, unless the hall's scan, a while after it's online, finds another server. */
    if (trouble != LAN_SERVER || !rf_online_judged || (rf_online_judged() && !rf_online_lan())) trouble = FINE;
    after_hall = AFTER_HALL;
    net_down = 0;
  } else if (after_hall && !frozen) {
    const u32 down = rf_net_link[NET_PHASE] == NET_PHASE_DOWN && !rf_net_link[NET_PROGRESS];
    net_down = down ? net_down + 1 : 0;
    after_hall = net_down >= AFTER_DOWN ? 0 : after_hall - 1;
  }
  if (rf_ghost_box.net != NET_OFF) {
    if (hall_online) {
      hand_over(); /* it takes over */
    } else {
      progress = rf_net_link[NET_PROGRESS];
      handler = *(s32 *)(rf_net_link + HANDLER);
    }
  }
  town_now = may_join(table);
  if (town_now) {
    departed = 0;
    /*
     * As a save loads that's before there is a town, so it connects behind the
     * loading screen. Join's dialog, should it come to that, runs there too.
     */
    if (!auto_done && auto_connect()) {
      auto_done = 1;
      if (!rf_ghost_box.want && !(*rf_kept & RF_KEPT_OFFLINE)) set_on(1);
    }
  }
  rf_keep_frame(hall_online || (rf_ghost_box.want && !departed));
  network(town_now);
  crowd = 0;
  if (!village) {
    if (was_village) leave(table); /* the village's units went with it */
    was_village = 0;
    return;
  }
  was_village = 1;
  u8 *own = unit(table[SAVE_HUNTER]);
  if (own && !lobby_place(*(const u16 *)(own + UNIT_AREA) & 0xff)) own = 0;
  if (!own) {
    /* Between places the game has taken every unit and record away, and queued despawns have nothing to act on. */
    if (my_stage != 0xffff) forget();
    my_stage = 0xffff;
    settle = SETTLE;
    return;
  }
  u32 stage = *(const u16 *)(own + UNIT_AREA) & 0xff;
  if (stage != my_stage) {
    forget(); /* a new place: its units are not the old ones */
    /*
     * It reads files, which stops the game for a few frames: now, while the
     * screen is still black. Not out of an online hall, which the game leaves
     * offline a few frames before its unit goes: that's no arrival. Every
     * arrival has frames with no unit first, from a quest too.
     */
    if (my_stage == 0xffff) rf_setup_village();
    my_stage = stage;
    settle = SETTLE;
  }
  if (settle) {
    settle--;
    return;
  }
  for (u32 k = 0; k < PEERS && !frozen; k++) {
    if (rf_ghost_box.peers[k].seq != news[k].seq) {
      news[k].seq = rf_ghost_box.peers[k].seq;
      news[k].quiet = 0;
    } else if (news[k].quiet < TIMEOUT) {
      news[k].quiet++;
    }
  }
  own_slot = table[SAVE_HUNTER];
  crowd_frame(table, own, rf_town_ready());
  gear_live = crowd && rf_ghost_box.net == NET_ON;
}

/*
 * The nearest copies' name tags, as the game's own: a shadow a pixel down
 * and right, then the name in the colour the tag loop picks (offline, the
 * same for every hunter), centred (a character is half a glyph wide) on the
 * screen point of the head, 190 above the feet, where the game's `project`
 * puts it. `hud` is the printer, as the tag loop's call has it: its layer and
 * font are the tag layer's, and its glyphs' size (16 by 14) up to TAG_FULL
 * from the camera, or a little past the local hunter where Camera distance
 * puts that further (it's 500 by default); then a tag shrinks with the
 * distance, as its hunter does, to TAG_LEAST wide, the smallest that can be read. The loop skips what's behind the camera or past
 * -368..1168, -72..624; a copy's is skipped past the screen's own edge.
 */
#define TAG_FROM_X -40.0f
#define TAG_TO_X 520.0f
#define TAG_FROM_Y -16.0f
#define TAG_TO_Y 288.0f
#define TAG_FULL 600.0f
#define TAG_BESIDE 1.2f
#define TAG_GLYPH_W 16
#define TAG_GLYPH_H 14
#define TAG_LEAST 10
#define TAG_STAY 1.4f /* how far a width is kept from the exact one: past half a step, so none flickers at a step's edge */
/* The screen point of the head over `feet`, in out[0] and out[1]; its distance from the camera, 0 or less behind it. */
static float tag_point(const float *feet, float *out) {
  float in[4] __attribute__((aligned(16)));
  in[0] = feet[0];
  in[1] = feet[1] + TAG_HEAD;
  in[2] = feet[2];
  in[3] = 1.0f;
  rf_call8(rf_ghost_project, (u32)*rf_ghost_camera, (u32)out, (u32)in, 0, 0, 0, 0, 0);
  return out[3];
}
/* Prints a copy's tag, its mark and its `languages`, dimmed with z's if its player `is_away`, its glyphs' width kept in `width`; the printer is left as it was. Not static for the tests. */
void rf_ghost_tag(u8 *hud, const float *feet, const u16 *name, const u8 *mac, u8 *width, u32 is_away, u32 languages) {
  static const u8 colours[9] = {5, 6, 7, 7, 2, 2, 0x18, 0x18, 0x17};
  s32 length = 0;
  while (length < NAME_CHARS && name[length]) length++;
  if (!length) return;
  float out[4] __attribute__((aligned(16)));
  float full = tag_point(&rf_ghost_box.self.x, out) * TAG_BESIDE;
  if (!(full > TAG_FULL)) full = TAG_FULL;
  const float away = tag_point(feet, out);
  if (!(away > 0.0f) || out[0] < TAG_FROM_X || out[0] >= TAG_TO_X || out[1] < TAG_FROM_Y ||
      out[1] >= TAG_TO_Y)
    return; /* behind the camera, or off the screen */
  float exact = away <= full ? TAG_GLYPH_W : TAG_GLYPH_W * full / away;
  if (exact < TAG_LEAST) exact = TAG_LEAST;
  const float off = exact - *width;
  if (off > TAG_STAY || off < -TAG_STAY) *width = (u8)((u32)(exact / 2 + 0.5f) * 2); /* even: a character is half of it */
  const u32 w = *width;
  const s32 x = (s32)out[0] - length * (s32)w / 4, y = (s32)out[1];
  const u32 pick = (*rf_ghost_players)[TAG_COLOUR];
  is_away = is_away && rf_away_colour;
  /* Before the name: they put the names so far under them, and this one goes over. */
  if (is_away) rf_away_mark(hud, x + length * (s32)w / 2, y, w);
  if (rf_marks_tag) rf_marks_tag(HUD_LAYER_FIRST + hud[PRINTER_LAYER], mac, x, y, w);
  const u8 pen = hud[PRINTER_COLOUR], glyph_w = hud[PRINTER_GLYPH_W], glyph_h = hud[PRINTER_GLYPH_H];
  hud[PRINTER_GLYPH_W] = (u8)w;
  hud[PRINTER_GLYPH_H] = (u8)((w * TAG_GLYPH_H + TAG_GLYPH_W / 2) / TAG_GLYPH_W);
  hud[PRINTER_COLOUR] = 1;
  rf_call8(rf_ghost_print, (u32)hud, (u32)(x + 1), (u32)(y + 1), (u32)name, 0, 0, 0, 0);
  const u32 colour = pick < 9 ? colours[pick] : 1;
  hud[PRINTER_COLOUR] = (u8)(is_away ? rf_away_colour(hud, colour) : colour);
  rf_call8(rf_ghost_print, (u32)hud, (u32)x, (u32)y, (u32)name, 0, 0, 0, 0);
  hud[PRINTER_COLOUR] = pen;
  hud[PRINTER_GLYPH_W] = glyph_w;
  hud[PRINTER_GLYPH_H] = glyph_h;
  /* A smaller tag's couldn't be read. */
  if (rf_languages_tag && w >= TAG_GLYPH_W) rf_languages_tag(hud, languages, (s32)out[0], y);
}
/*
 * The copies' tags, the furthest first, so that a nearer one goes over it.
 * hunter-marks.c calls this at the tag loop's first icon, the local hunter's,
 * so its own tag goes over them all; with no marks it's at the first name.
 */
void rf_ghost_tags(u8 *hud) {
  const u32 n = ntags;
  ntags = 0; /* once a frame: draw_crowd makes the next list */
  if (!n || !hud || !*rf_ghost_players || !*rf_ghost_camera) return;
  for (u32 i = n; i--;) {
    const u32 k = tag_peer[i];
    if (shown[k].known) rf_ghost_tag(hud, &shown[k].x, rf_ghost_box.names[k], macs[k], &shown[k].tag_w, rf_ghost_away[k], rf_ghost_languages[k]);
  }
}

/*
 * The village's START menu has the game's Gestures, which the hunter can make
 * there as in the hall, but greys it and refuses it (EU 0x08835014) unless the
 * game is online. It's opened as the game opens it, whether Online is on or not:
 * nothing in the page or the gestures needs the net.
 */
#define GESTURES_ROW 3
#define LAST_ROW 13
#define HELP_GESTURES 12
static void gestures_row(struct rf_menu *m) {
  if (m->handled || !rf_village_menu_id) return;
  if (m->site == RF_MENU_VILLAGE * 4 + RF_MENU_LABEL) {
    if (m->s2 == (u32)rf_village_menu_id - (LAST_ROW - GESTURES_ROW) * 2) *m->s0 = 0; /* not greyed */
  } else if (m->site == RF_MENU_VILLAGE * 4 + RF_MENU_SELECT && (m->args[1] & 0xff) == GESTURES_ROW) {
    u8 *hud = (u8 *)m->args[0];
    for (u32 k = 0; k < 3; k++) hud[HUD_PAGE + k] = 0;
    hud[HUD_HELP_FROM] = 0;
    *(u16 *)(hud + HUD_HELP_MESSAGE) = HELP_GESTURES;
    m->handled = 1;
    m->result = 0; /* open */
  }
}

/* Hook 8: the copies get name tags, and the templates' tags aren't printed; and join's dialog, save dialog deferral, and net-keep.c's calls. */
static void tag(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  rf_keep_call(m); /* its own of the net code's calls; none of those below */
  if (m->site >> 2 == RF_MENU_VILLAGE) {
    gestures_row(m);
    return;
  }
  if (m->game == rf_ghost_netconf) {
    connecting(m);
    return;
  }
  if (m->game == rf_ghost_savedata_init) {
    rf_setup_village();
    if (defer_dialog(m->args[0], &pending_savedata)) {
      m->handled = 1;
      m->result = 0;
    }
    return;
  }
  if (m->game == rf_ghost_savedata_status) {
    resume_dialog(m, &pending_savedata, rf_ghost_savedata_init, rf_ghost_msg_status);
    return;
  }
  if (m->game == rf_ghost_msg_init) {
    if (defer_dialog(m->args[0], &pending_msg)) {
      m->handled = 1;
      m->result = 0;
    }
    return;
  }
  if (m->game == rf_ghost_msg_status) {
    resume_dialog(m, &pending_msg, rf_ghost_msg_init, rf_ghost_savedata_status);
    return;
  }
  if (m->game != rf_ghost_print) return;
  rf_ghost_tags((u8 *)m->args[0]);
  u8 *table = *rf_ghost_players;
  const u32 p = m->s2; /* the tag loop's unit slot, $s2 */
  if (!table || m->args[3] != (u32)(table + SAVE_FILE) || p < 1 || p > TEMPLATES) return;
  if (!templates[p - 1].spawned) return;
  m->handled = 1;
  m->result = 0;
}

/*
 * A quest loads every present record: take the templates' away first. One
 * spawned after this goes in leave, before the quest's start (RF_LOAD_DEPART):
 * the queue fills a record as it starts on it, and it stops with the town.
 * And the quest's start takes the net down.
 */
static void load(u8 *arg) {
  const struct rf_load *l = (const struct rf_load *)arg;
  if (l->phase == RF_LOAD_DEPART) departed = 1;
  if (l->phase != RF_LOAD_ACCEPT) return;
  u8 *table = *rf_ghost_players;
  if (!table) return;
  drop_records(table);
  crowd = 0;
  gear_drop(); /* the quest gets the memory back */
}

/* A slot taken by a new peer: it's drawn first where its own state says, not eased from the last one's. */
static void unshow(u32 k) {
  shown[k].known = shown[k].tag_w = 0;
  acting[k].gesture = acting[k].weight = acting[k].heard = acting[k].pose = 0;
}

void rf_village_ghosts_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  forget();
  was_village = 0;
  my_stage = 0xffff;
  settle = 0;
  wanted = 0;
  crowd = 0;
  for (u32 k = 0; k < PEERS; k++) shown[k].known = 0;
  drop_peers();
  rf_ghost_box.net = NET_OFF;
  rf_ghost_box.want = 0;
  trouble = FINE;
  rf_keep_init();
  /*
   * Left at the bed for the title while online, the net is still up as a save
   * loads, and all that says so here is wiped (every feature's statics are, as
   * the blob is read in anew): it goes down before it comes up again. The ad
   * hoc library's end closes its socket.
   */
  if (rf_net_link[NET_PROGRESS]) {
    if (rf_net_link[NET_PHASE] != NET_PHASE_DOWN) ((leave_fn)rf_ghost_leave)();
    rf_ghost_box.net = NET_DOWN;
    net_frames = 0;
  }
  hall_online = 0;
  after_hall = 0;
  net_down = 0;
  departed = 0;
  auto_done = 0;
  group_known = 0;
  group_joined = 0;
  direct = 0;
  socket = -1;
  scan_handler = -1;
  pending_savedata = 0;
  pending_msg = 0;
  gear_drop();
  rf_ghost_draw_slot[0] = (u32)draw; /* the hunter class's draw goes through the crowd's */
  if (rf_add_setting) {
    rf_add_setting(&setting);
    rf_add_setting(&auto_setting);
  }
  rf_link_init(); /* its row, under this one */
  if (rf_add_setting) rf_add_setting(&looks_setting);
  rf_setup_init();
  rf_on(RF_HOOK_PAD, pad);
  rf_on(RF_HOOK_QUEST_LOAD, load);
  rf_on(RF_HOOK_MENU, tag);
  rf_gear_init();
}
