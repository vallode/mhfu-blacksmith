/*
 * Faster hall entry (online.hallEntry): the list of Online Gathering Halls
 * opens in a few tenths of a second, and a hall picked from it is walked into
 * in under one, not ten. src/patches/hall-entry.ts finds the calls below;
 * docs/hall-entry.md has what the game does and how long it takes.
 *
 * - The list: the game waits for the scan's end, a second (rf_entry_scanning).
 *   Its list is there as soon as the server has answered, so the wait ends
 *   then. The network is busy for the rest of that second: a join picked
 *   meanwhile starts after it, and so does going offline (rf_entry_close).
 * - The connect: the game runs the system's netconf dialog, which opens, scans
 *   for the hall's group, joins it and closes, 2.4 s. The list was a scan, so
 *   the group is joined from that (rf_hall_join, for hall-marks.c, which has
 *   the scan), and the game is told the dialog's status meanwhile
 *   (rf_entry_status): still opening, then closed.
 * - The hall loads as it connects, not after: the net manager's bit that says
 *   the connect is under way is cleared as it starts, if the hall has a
 *   place. Its files come in a row, not one a frame (rf_entry_files,
 *   rf_entry_models), and so do any other town area's, online or not: it's
 *   the same load.
 * - The hunter walks in once they're in the group and in the hall's own list.
 *   The session with the others (rf_entry_announce and what follows it) goes
 *   on behind them, since a console lists the others only 1.2 s after it
 *   joins them.
 * - In the group, the game waits 90 frames before it counts who else is there,
 *   for a hall that's full (rf_entry_count). The count is right once the
 *   network's list is whole, which the server's beacon at its end says; for a
 *   hunter who walks in first it's made then (rf_entry_announce).
 * - Then it tells the hall of its hunter and waits 90 frames for each of the
 *   others to answer with theirs, or that it can't come in (rf_entry_meet).
 *   It's over once the session has everyone the list has. One who turns it
 *   away isn't added, so the game still sees that.
 *
 * A list that isn't whole or an answer that doesn't come leaves the game's
 * own 3 seconds. A connect that fails sets the net manager's failure byte, as
 * the game's own does, so the hall says so and walks the hunter out.
 */
#include "hall-group.h"

/* The two calls the game doesn't import (src/patches/hall-entry.ts), where they could be added. */
__attribute__((weak)) s32 sceNetAdhocctlJoin(const void *entry);
__attribute__((weak)) s32 sceNetAdhocctlGetState(s32 *state);
__attribute__((weak)) u32 rf_load_now(void);    /* load-pacing.c's */
__attribute__((weak)) u32 rf_hall_listed(void); /* hall-marks.c's */

extern const u8 rf_entry_scanning[]; /* wait(request) */
extern const u8 rf_entry_count[];    /* wait(request) */
extern const u8 rf_entry_announce[]; /* announce(request): the session's first step */
extern const u8 rf_entry_member[];   /* member(hunter): ... after it has put them in the session's members, cleared */
extern u8 rf_entry_hunter[];         /* this hunter, from the begin */
extern const u8 rf_entry_meet[];     /* wait(request) */
extern const u8 rf_entry_close[];    /* step(connection): going offline; 0 while it's under way */
extern const u8 rf_entry_status[];   /* sceUtilityNetconfGetStatus, as the connect calls it */
extern const u8 rf_entry_dialog[];   /* sceUtilityNetconfInitStart */
extern const u8 rf_entry_begin[];    /* begin(net, name, record, bytes): the hall's session */
extern const u8 rf_entry_own[];      /* own(net, macs): the session's own MAC as the first of the hall's hunters' */
extern const u8 rf_entry_list[];     /* list(net): copies the session's members into the hall's list */
extern const u8 rf_entry_goodbye[];  /* goodbye(net): tells the others the hunter leaves, before the exit waits for the net */
extern const u8 rf_entry_tell[];     /* tell(net, mac or 0 for all, kind, data) */
extern const u8 rf_entry_role[];     /* role(net, what the hunter is to the others) */
extern const u8 rf_entry_random[];   /* random(state, 1): a u16, never 0 */
extern u8 *const rf_entry_seed[];    /* its state's global */
extern const u8 rf_entry_files[], rf_entry_models[]; /* step(task): the hall's load, a file at a time; 1 once done */
extern u8 *const rf_entry_net[];     /* the net manager's global */

/* The net manager's requests under way (NET_BUSY), and the last one's error. */
#define BUSY_CONNECT 2
#define BUSY_LEAVE 4
#define BUSY_SESSION 8
#define BUSY_LIST 0x20
#define NET_ERROR 0x1af8
#define ROOM_FULL 0x8052
#define NET_ROLE 0x12d5 /* u8: ROLE_HALL in a hall, more on a quest posted or joined there */
#define ROLE_HALL 2
#define TELL_ARRIVED 2 /* the hall's last word as it's entered: it asks each of the others for their hunter */
#define NO_ANSWER 0xffffffff /* in NET_ERROR: the connect isn't through. The game's are u16. */

/* A request of the session's: whether it's under way, and its step, two bytes; its first step's done. */
#define REQUEST_ACTIVE 0x20
#define REQUEST_PHASE 0x21
#define REQUEST_STEP 0x22
#define PHASE_DONE 1

#define DIALOG_RESULT 0x1c /* in the dialog's parameters */
#define DIALOG_CLOSED 0
#define DIALOG_OPENING 1

#define DISCONNECTED 0
#define CONNECTED 1
#define SCANNING 2
/*
 * Frames for a join, half a second and a round trip; past it, the dialog
 * tries. A hall that loads meanwhile has no dialog: the join is tried again,
 * for as long as the dialog would, 15 seconds. And frames for what's left of
 * a scan.
 */
#define JOIN_WAIT 150
#define JOIN_TRIES 3
#define SCAN_WAIT 90
/* The game's own frames before it counts the others: past them, a list that isn't whole isn't waited for. */
#define ANNOUNCE_WAIT 90
#define ROOM 4 /* hunters a hall */

static u8 *joining;     /* the dialog's parameters, while a join without it is under way or waits for the scan */
static const u8 *group; /* its hall's entry in the scan, or 0: the dialog's, once the scan is over */
static u32 joined;      /* it has started */
static u32 join_frames;
static u32 join_tries;
static u32 closed;      /* it failed: how often the game still asks for the dialog's status */
static u32 scan_left;   /* frames the scan may go on behind the list */
/*
 * How far a hall that loads as it connects is, from the join on: CONNECTING;
 * ASKED, once it has loaded and waits for its session; ALONE, with the hunter
 * in it, until the others are known; MEETING them; LISTING them. FAILED: the
 * connect did, before the hall had loaded.
 */
static enum { NO_HALL, CONNECTING, ASKED, ALONE, MEETING, LISTING, FAILED } at;
static u32 begin[4];
static u32 macs;        /* the hall's hunters' MACs, asked for right after the begin */
static u32 alone_frames;
static u32 leaving;     /* the hunter has said goodbye since `at` was ALONE */
static u32 filled;

static s32 state(void) {
  s32 now = -1;
  return sceNetAdhocctlGetState(&now) < 0 ? -1 : now;
}

/* Whether the scan goes on behind the list. */
static u32 scanning(void) {
  if (scan_left && state() != SCANNING) scan_left = 0;
  return scan_left != 0;
}

/* The game's wait for the scan's end, a frame of it: over once the list is there. */
static void scan(struct rf_menu *call) {
  if (!rf_hall_listed || !sceNetAdhocctlGetState || state() != SCANNING || !rf_hall_listed()) return;
  u8 *request = (u8 *)call->args[0];
  request[REQUEST_PHASE] = PHASE_DONE;
  request[REQUEST_STEP] = 0;
  call->handled = 1;
  scan_left = SCAN_WAIT;
}

/* Joins the group, unless a join is still under way: 1 if one has started. */
static u32 join(void) {
  return state() == DISCONNECTED && sceNetAdhocctlJoin(group) >= 0;
}

/*
 * For hall-marks.c: joins the group of `entry`, a hall's from the scan, in
 * place of the dialog about to start with `params`; `room`: the server says
 * the hall has a place. With no `entry` it only holds the dialog until the
 * scan is over. 1 if it does, and the dialog mustn't start.
 */
u32 rf_hall_join(u8 *params, const u8 *entry, u32 room) {
  u8 *net = *rf_entry_net;
  joining = 0;
  closed = 0;
  at = NO_HALL;
  filled = 0;
  if (!sceNetAdhocctlJoin || !sceNetAdhocctlGetState || !net) return 0;
  joined = 0;
  group = entry;
  if (!scanning()) {
    if (!entry || !join()) return 0;
    joined = 1;
  }
  joining = params;
  join_frames = 0;
  join_tries = 1;
  if (room) {
    at = CONNECTING;
    /*
     * The hall lists the session's members as it's entered, and they're the
     * last hall's until this one's session starts, which it never does if the
     * connect fails.
     */
    for (u32 k = 0; k < NET_MEMBERS * NET_MEMBER_BYTES; k++) rf_group_session[k] = 0;
    *(u32 *)(net + NET_ERROR) = NO_ANSWER;
    *(u32 *)(net + NET_BUSY) &= ~BUSY_CONNECT;
  }
  return 1;
}

/* For hall-marks.c, whose own scan has to wait for it: whether the list's is still under way. */
u32 rf_hall_scan_on(void) { return scanning(); }

/* For the list: a map's name, by the game's number (data/strings/en.json), or 0. */
const char *rf_hall_map_name(u32 map) {
  static const char *const names[] = {
      0, "Fortress", "Forest and Hills (Day)", "Desert (Day)", "Swamp (Day)", "Volcano (Day)", "Jungle (Day)",
      "Castle Schrade", "Battleground", "Arena (Large)", "Arena (Small)", "Snowy Mountains (Day)", "Town", "Tower 3",
      "Tower 2", "Tower 1", "Forest and Hills (Night)", "Desert (Night)", "Swamp (Night)", "Volcano (Night)",
      "Jungle (Night)", "Snowy Mountains (Night)", "Moat Arena", "Snowy Mountains Peak", 0, 0, "Old Jungle",
      "Old Desert", "Old Swamp", "Old Volcano", "Great Forest (Day)", "Great Forest (Night)",
  };
  return map < sizeof names / sizeof *names ? names[map] : 0;
}

/* For hall-marks.c, as the hall asks for its error's text: whether it is that the hall filled up meanwhile. */
u32 rf_hall_filled(void) {
  const u32 was = filled;
  filled = 0;
  return was;
}

/*
 * The dialog that isn't there closes with an error. The game asks for its
 * status as it runs, and once more as it ends the connect.
 */
static void give_up(void) {
  *(s32 *)(joining + DIALOG_RESULT) = -1;
  joining = 0;
  closed = 2;
}

/* The status of the dialog that isn't there. */
static void status(struct rf_menu *call) {
  if (closed) {
    closed--;
    call->handled = 1;
    call->result = DIALOG_CLOSED;
    return;
  }
  if (!joining) return;
  call->handled = 1;
  call->result = DIALOG_OPENING;
  if (joined && state() == CONNECTED) {
    call->result = DIALOG_CLOSED;
    joining = 0;
    return;
  }
  if (!joined) {
    if (scanning()) return;
    if (group && join()) {
      joined = 1;
      join_frames = 0;
    }
  }
  if (group && ++join_frames < JOIN_WAIT) return;
  if (at && join_tries < JOIN_TRIES) {
    join_tries++;
    join_frames = 0;
    if (join()) joined = 1;
    return;
  }
  /* No dialog over a hall that loads: the connect failed. */
  if (at || (s32)rf_call8(rf_entry_dialog, (u32)joining, 0, 0, 0, 0, 0, 0, 0) < 0) {
    give_up();
    status(call);
  }
  joining = 0;
}

/*
 * The hall's session begins, and tells nobody (announce). The hall goes on,
 * its own hunter the one member, for its list, as the session's first step
 * will do again.
 */
static void begins(u8 *net) {
  rf_call8(rf_entry_begin, begin[0], begin[1], begin[2], begin[3], 0, 0, 0, 0);
  rf_call8(rf_entry_member, (u32)rf_entry_hunter, 0, 0, 0, 0, 0, 0, 0);
  *(u32 *)(net + NET_BUSY) &= ~BUSY_SESSION;
  at = ALONE;
  alone_frames = 0;
  leaving = 0;
}

/* The hall has loaded, and asks for its session. */
static void session(struct rf_menu *call) {
  if (at == NO_HALL || at >= ALONE) {
    if (at == FAILED) call->handled = 1; /* the hall says so */
    at = NO_HALL;
    return;
  }
  u8 *net = (u8 *)call->args[0];
  for (u32 k = 0; k < 4; k++) begin[k] = call->args[k];
  macs = 0;
  call->handled = 1;
  if (!*(u32 *)(net + NET_ERROR)) {
    begins(net);
    return;
  }
  /* A begin clears the requests, the connect's with them. */
  at = ASKED;
  *(u32 *)(net + NET_BUSY) |= BUSY_SESSION;
}

/*
 * The session's first step, which tells the group of the hunter: once the
 * network lists who that is. A hunter who has left by then tells nobody, nor
 * one who finds the hall full.
 */
static void announce(struct rf_menu *call) {
  if (at != ALONE) return;
  u8 *net = *rf_entry_net;
  u32 *busy = (u32 *)(net + NET_BUSY);
  const u32 gone = leaving || net[NET_FAILED] || *busy & BUSY_LEAVE;
  u32 whole;
  const s32 others = rf_group_listed(&whole);
  if (!gone && !whole && ++alone_frames < ANNOUNCE_WAIT) {
    call->handled = 1;
    return;
  }
  /* A list that never was whole is counted as it is, as the game does. */
  if (gone || others >= ROOM) {
    if (!gone) net[NET_FAILED] = filled = 1;
    ((u8 *)call->args[0])[REQUEST_ACTIVE] = 0;
    call->handled = 1;
    at = NO_HALL;
    return;
  }
  *busy |= BUSY_SESSION;
  at = MEETING;
}

/*
 * Once a frame: what the hall itself does with its session, a step at a time,
 * for one that has let the hunter in already. The hall gets everyone in the
 * session at once from its list, as it does when it waits.
 *
 * Until the session's end gives the hunter the hall's role, the game tells the
 * others nothing: no loss, as they don't have the hunter before it.
 */
static void pad(u8 *ctrl) {
  (void)ctrl;
  if (scan_left) scan_left--;
  u8 *net = *rf_entry_net;
  if (filled && (!net || !net[NET_FAILED])) filled = 0; /* never said */
  if (!net) {
    joining = 0;
    at = NO_HALL;
    return;
  }
  if (!at || at == FAILED) return;
  volatile u32 *busy = (volatile u32 *)(net + NET_BUSY);
  if (at <= ASKED) {
    const u32 error = *(u32 *)(net + NET_ERROR);
    if (net[NET_FAILED] || (error && error != NO_ANSWER)) {
      /* The connect failed: the hall goes on with no session, says so and walks the hunter out. */
      if (joining) give_up(); /* it mustn't start over the hall's own error */
      filled = error == ROOM_FULL;
      net[NET_FAILED] = 1;
      if (at == ASKED) *busy &= ~BUSY_SESSION;
      at = at == ASKED ? NO_HALL : FAILED;
    } else if (at == ASKED && !error) {
      begins(net);
      /* The hall took its own MAC from the session before it had one, and would take its hunter for another. */
      if (macs) rf_call8(rf_entry_own, begin[0], macs, 0, 0, 0, 0, 0, 0);
    }
    return;
  }
  if (at == ALONE) return;
  if (net[NET_FAILED] || *busy & BUSY_LEAVE || (leaving && !(*busy & BUSY_SESSION))) {
    at = NO_HALL; /* the hall sees to it */
    return;
  }
  if (at == MEETING) {
    if (*busy & BUSY_SESSION) return;
    at = LISTING;
    rf_call8(rf_entry_list, (u32)net, 0, 0, 0, 0, 0, 0, 0);
    return;
  }
  if (*busy & BUSY_LIST) return;
  const u32 token[2] = {0, rf_call8(rf_entry_random, (u32)*rf_entry_seed, 1, 0, 0, 0, 0, 0, 0) & 0xffff};
  rf_call8(rf_entry_tell, (u32)net, 0, TELL_ARRIVED, (u32)token, 0, 0, 0, 0);
  at = NO_HALL;
}

/*
 * A step of the hall's load that asks for its files one at a time, one a
 * frame: again in the same frame as each comes.
 */
static void files(struct rf_menu *call) {
  call->handled = 1;
  do call->result = (s32)rf_forward(call, call->args[0], call->args[1], call->args[2], call->args[3]);
  while (!(call->result & 0xff) && rf_load_now());
}

/* The session's end makes the hunter one of the hall's. One who has posted or joined a quest meanwhile stays on it. */
static void role(struct rf_menu *call) {
  const u8 now = ((const u8 *)call->args[0])[NET_ROLE];
  if (at != MEETING || now <= ROLE_HALL) return;
  call->handled = 1;
  call->result = (s32)rf_forward(call, call->args[0], now, call->args[2], call->args[3]);
}

/* The waits before the others are counted, and for their answers: over once there's nobody more to wait for. */
static void wait(struct rf_menu *call, u32 meet) {
  /* The game's own step runs after this. One who walks in first counts them later (announce). */
  if (!meet && (at == CONNECTING || at == ASKED)) {
    rf_group_wait_over(call->args[0]);
    return;
  }
  /* The exit waits for the session, and nobody's answer matters now. */
  if (meet ? (at == MEETING && leaving) || rf_group_met() > 0 : rf_group_others() >= 0) rf_group_wait_over(call->args[0]);
}

static void hook(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled) return;
  if (call->game == rf_entry_scanning) {
    scan(call);
  } else if (call->game == rf_entry_dialog) {
    joining = 0; /* another's; a hall's comes back through rf_hall_join */
    closed = 0;
  } else if (call->game == rf_entry_status) {
    status(call);
  } else if (call->game == rf_entry_close) {
    if (!scanning()) return;
    call->handled = 1;
    call->result = 0;
  } else if (call->game == rf_entry_files || call->game == rf_entry_models) {
    if (rf_load_now) files(call);
  } else if (call->game == rf_entry_own) {
    if (at == ASKED) macs = call->args[1];
  } else if (call->game == rf_entry_goodbye) {
    if (at >= ALONE && at != FAILED) leaving = 1;
  } else if (call->game == rf_entry_role) {
    role(call);
  } else if (call->game == rf_entry_begin) {
    session(call);
  } else if (call->game == rf_entry_announce) {
    announce(call);
  } else if (call->game == rf_entry_meet || call->game == rf_entry_count) {
    wait(call, call->game == rf_entry_meet);
  }
}

void rf_hall_entry_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  joining = 0;
  closed = 0;
  scan_left = 0;
  at = NO_HALL;
  filled = 0;
  rf_on(RF_HOOK_MENU, hook);
  rf_on(RF_HOOK_PAD, pad);
}
