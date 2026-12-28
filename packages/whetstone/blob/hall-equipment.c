/*
 * Hall equipment (hall.equipment): the Gathering Hall's Item Box opens as
 * the house's does, with Change Equipment. See src/patches/hall-equipment.ts,
 * which finds the game's addresses below on each disc and the call this takes.
 *
 * Hook: the menu hook's call of the Item Box menu's init(menu, farm) in the
 * case for a box without Change Equipment (type 7), which the farm's box and
 * the hall's share (rf_hall_box_site). With the hunter in the hall this makes
 * the call with `farm` 0, as the house's box does; elsewhere it's the game's.
 *
 * A hook rather than new words in the case: FUComplete's "Full chest
 * guildhall (offline)" writes jumps over that case's words each time the
 * village's code loads, and comes back to this call, so the case keeps the
 * game's own words.
 */
#include "net.h"
#include "rf-util.h"

/* Found per disc (src/patches/hall-equipment.ts). */
extern const u8 rf_hall_box_site[];    /* the init call's site */
extern const u8 rf_hall_box_hunter[];  /* hunter(players, index): the local hunter */
extern u8 *const rf_hall_box_players[];

static u8 *save; /* from rf_init, which registers the hook once a save is loaded */

/*
 * Equipment changed in an online hall. The game puts a hunter's record (the
 * players table's, +0x10 to +0x8B) into the net manager's member lists only
 * when they join a Gathering Hall, and what it sends the others is that
 * member's record, so a quest, which takes its records from the lists, has
 * everyone's as they joined. A change in the hall (Change Equipment here, or
 * the hall's smithy improving what's worn) reaches the save, the town's hunter
 * and, as the town's rebuild of them ends, the hunter's own record, but
 * nobody's lists: the quest's hunter was built with an old Long Sword's class
 * (spirit gauge, sharpness) with the new Heavy Bowgun's model, and the
 * others' games kept the old weapon too.
 *
 * So while online, each frame in the hall the save's equipment (the
 * character's +0x1C to +0x67, which a record has at +0x2C to +0x77 byte for
 * byte, as the game's own fill of record 0 copies it, EU 0x08852A60) goes
 * into the local hunter's record, their members in the lists, and the net
 * manager's copy of the record they joined with (NET_JOIN_RECORD), which the
 * game puts over their member when a join's member list arrives (EU
 * 0x0889A444). When any of them had other equipment, it's a change: the
 * record alone can't tell, as the rebuild often fills it before this sees the
 * save's change. The other hunters' members in that arriving list aren't old
 * either: once a second the game sends its own member's record again (EU
 * 0x0889D6EC), and a list is made from the last one sent. A change is said on
 * the features' shared socket (net-share.c), as the Wardrobe says looks: broadcast,
 * NET_PORT_SHARED, the record's hunter ID and the equipment, BURST frames in a
 * row and then every RETRY_EVERY frames until every hunter in the hall has
 * answered that it has it. A hunter hearing it checks the equipment is the
 * game's (valid()), writes it into the sender's members and the record with
 * their hunter ID, and has the hall respawn them (the lobby's spawn request,
 * which takes the unit away first) so their new weapon and armour are drawn.
 * Once the sender's members hold it, it answers the sender alone, ACK_MAGIC,
 * its own hunter ID and the equipment it took. A quest then builds everyone
 * from the lists.
 *
 * The answers make it heal itself: a lost packet is said again, a hunter who
 * joins (a record with a hunter ID that hasn't answered) is told, and one who
 * hasn't heard it before a quest departs is told back in the hall, before
 * the next. A disc from before the answers never answers, so it's told every
 * RETRY_EVERY frames for as long as both are in the hall; it takes the same
 * equipment again without a respawn.
 *
 * A quest keeps the weapon's model the hall loaded to draw a hunter, and takes
 * their weapon's class from its list's member, so the two have to agree: dual
 * blades' class on a hammer's model has no second blade, and the game crashes
 * drawing it. They can differ as the quest departs: a change heard here waits
 * for its respawn, and a disc from before 2026.12.23 can say a change its own
 * members don't have, whose game sends that old member again every second. So
 * the equipment each hunter's model was loaded with is kept (drawn), and as
 * the hall closes the quest's members take it (depart()). The local hunter's
 * takes the save's, which the game has finished drawing by then: it closes the
 * hall only once its rebuild queue is empty.
 *
 * None of what's done to the own records and members needs the shared socket,
 * only the telling: with no socket (it can't be opened, or was just lost) a
 * change still has to reach the hunter's own quest, or they'd use a Great
 * Sword as the Sword & Shield they joined with.
 *
 * Members are told apart by MAC as well as hunter ID: two players from
 * copies of one save share an ID. The local hunter's members are those with
 * the local MAC, a sender's those with the MAC its packet came from.
 * src/patches/hall-equipment.ts gives these when online play is on, or 0.
 */
extern const u8 rf_hall_quest_site[] __attribute__((weak)); /* the hall closing for an online quest: its call's site */
extern const u8 rf_hall_sync_on[] __attribute__((weak)); /* 0: nothing said or heard */
extern u8 *const rf_hall_sync_units[]; /* the unit manager's global */
extern const u8 rf_hall_sync_lobby_draw[]; /* the lobby hunter class's draw, in its vtable (+0xC) */
extern u8 *const rf_hall_sync_net[];   /* the net manager's global */
extern u8 *const rf_hall_sync_queue[]; /* the lobby's spawn queue: 8 requests of 0x84 bytes */
extern const u8 rf_hall_sync_session[]; /* the network session's own members, NET_MEMBERS as in the lists */
extern void rf_hall_sync_add(u8 *net, const u8 *member); /* the game's: into the hall's list, if it isn't there */

#define CHARACTER_GEAR 0x1c
#define GEAR 0x2c     /* a record's equipment: a word, then the weapon and the armour, 12 bytes each */
#define GEAR_BYTES 0x4c
static const u16 member_lists[] = NET_MEMBER_LISTS;

#define GEAR_MAGIC 0x31514548 /* 'HEQ1' */
#define ACK_MAGIC 0x41514548  /* 'HEQA': an answer, the same size */
#define RETRY_EVERY 15 /* frames: half a second, while a hunter hasn't answered */
#define BURST 5     /* frames a change is said in a row */

#define MAC_BYTES 6

/* The quest's own list of members (the last of NET_MEMBER_LISTS), and how many it has (a byte). */
#define QUEST_LIST 0xbc0
#define QUEST_COUNT 0xbbd
/* The town's object: the MAC of each unit's hunter in the hall, 8 bytes apart. */
#define TOWN_MACS 0x50
#define TOWN_MAC_BYTES 8
#define TOWN_HUNTERS 4
/* What tells a piece: present, its box type and its ID; the rest is its slots and decorations. */
#define PIECE_KIND 4

/* The equipment's parts, from GEAR: a word, the weapon, then the armour (legs, head, chest, arms, waist). */
#define G_WEAPON 4
#define G_ARMOUR 0x10
#define PARTS 5
/* IDs past the last of each (data/weapons, data/armor): the game's tables' rows. */
#define MELEE_IDS 1150
#define RANGED_IDS 354
static const u16 armour_ids[PARTS] = {420, 436, 420, 411, 409};

/* Each piece absent, or present with its part's box type and an ID inside the game's tables. */
static int valid(const u8 *gear) {
  const u8 *w = gear + G_WEAPON;
  const u32 weapon = *(const u16 *)(w + 2);
  if (w[0] > 1) return 0;
  if (w[0] && !(w[1] == EQUIPMENT_MELEE ? weapon < MELEE_IDS
                                        : w[1] == EQUIPMENT_RANGED && weapon < RANGED_IDS)) return 0;
  for (u32 p = 0; p < PARTS; p++) {
    const u8 *a = gear + G_ARMOUR + p * EQUIPMENT_BYTES;
    if (a[0] > 1 || (a[0] && (a[1] != p || *(const u16 *)(a + 2) >= armour_ids[p]))) return 0;
  }
  return 1;
}

struct gear_packet {
  u32 magic;
  u8 id[PLAYER_ID_BYTES];
  u8 gear[GEAR_BYTES];
};

/*
 * This console's MAC: rf_net_own_mac is the socket's, from its opening. The
 * game's net is up a little before a hall's group is joined, and until then
 * the console has none to give (0x80410180), so it's asked for until it does.
 */
static u8 own_mac[MAC_BYTES];
static u8 have_mac; /* own_mac is this net's */
static u32 gear_frames;
static u8 burst;   /* frames left of saying a change in a row */
/* The hunter ID that answered for the own equipment as it is, by record; zero for none. */
static u8 answered[PLAYERS_COUNT][PLAYER_ID_BYTES];
static u8 respawn; /* records (bit n) whose hunter waits to be respawned */

/* The equipment the hall's model of each record's hunter was loaded with. */
static struct {
  u8 on;
  u8 id[PLAYER_ID_BYTES];
  u8 gear[GEAR_BYTES];
} drawn[PLAYERS_COUNT];

/* Copies n bytes; whether any changed. */
static int put(u8 *to, const u8 *from, u32 n) {
  u32 changed = 0;
  for (u32 k = 0; k < n; k++) {
    changed |= to[k] != from[k];
    to[k] = from[k];
  }
  return changed;
}

static u8 *unit(u32 n) {
  u8 *units = *rf_hall_sync_units;
  return units && n < PLAYERS_COUNT ? ((u8 **)(units + UNITS_SLOTS))[n] : 0;
}

static int in_lobby(const u8 *u) {
  return u && *(const u32 *)u == (u32)rf_hall_sync_lobby_draw - LOBBY_CLASS_DRAW;
}

/* The queued request that spawns hunter n, or 0. Only in the lobby: the queue is in its overlay. */
static u8 *spawning(u32 n) {
  u8 *queue = *rf_hall_sync_queue;
  for (u32 k = 0; queue && k < LOBBY_QUEUE_SLOTS; k++) {
    u8 *request = queue + k * LOBBY_QUEUE_BYTES;
    if (*(u32 *)(request + LOBBY_QUEUE_TYPE) == LOBBY_SPAWN && *(u32 *)(request + LOBBY_QUEUE_PLAYER) == n)
      return request;
  }
  return 0;
}

/*
 * Each frame in the hall, on line or not: what each hunter's model was loaded
 * with. That's their record, but for one whose respawn waits; a spawn loads
 * the request's equipment, from its second step on. With no local hunter, as
 * the hall closes, it stays as it was.
 */
static void look(void) {
  const u8 *me = unit(save[SAVE_HUNTER]);
  if (!me) return;
  if (!in_lobby(me)) {
    respawn = 0; /* a quest */
    return;
  }
  u8 *queue = *rf_hall_sync_queue;
  for (u32 n = 0; n < PLAYERS_COUNT; n++) {
    const u8 *from = save + PLAYERS_FIRST + n * PLAYER_BYTES;
    if (!from[0]) {
      respawn &= ~(1 << n);
      drawn[n].on = 0;
      continue;
    }
    const u8 *request = spawning(n);
    if (request) {
      if (request != queue || !*(u32 *)(queue + LOBBY_QUEUE_STATE)) continue;
      from = request + LOBBY_QUEUE_RECORD - LOBBY_RECORD_FROM;
    } else if (respawn >> n & 1 || !in_lobby(unit(n))) {
      continue;
    }
    put(drawn[n].id, from + PLAYER_ID, PLAYER_ID_BYTES);
    put(drawn[n].gear, from + GEAR, GEAR_BYTES);
    drawn[n].on = 1;
  }
}

/* A piece of the quest's member as the hall drew it, if it's another. */
static void redress(u8 *piece, const u8 *was) {
  if (!rf_same(piece, was, PIECE_KIND)) put(piece, was, EQUIPMENT_BYTES);
}

/*
 * The hall closes for an online quest (`town` is its object): the hunters'
 * models go into the quest's order, and its hunters are then built from its
 * list. Each other hunter's member there takes the equipment their model was
 * loaded with, and the local hunter's the save's. The game finds a member's
 * model by MAC, and so does this.
 */
static void depart(const u8 *town) {
  u8 *net = *rf_hall_sync_net;
  if (!net) return;
  const u32 own = save[SAVE_HUNTER];
  for (u32 m = 0; m < NET_MEMBERS && m < net[QUEST_COUNT]; m++) {
    u8 *member = net + QUEST_LIST + m * NET_MEMBER_BYTES;
    u8 *record = member + NET_MEMBER_RECORD;
    u32 n = 0;
    while (n < TOWN_HUNTERS && !rf_same(town + TOWN_MACS + n * TOWN_MAC_BYTES, member, MAC_BYTES)) n++;
    /* By hunter ID too: consoles sharing a MAC are all found as the first of them. */
    if (n == TOWN_HUNTERS || !drawn[n].on || !rf_same(record + PLAYER_ID, drawn[n].id, PLAYER_ID_BYTES))
      continue;
    if (n == own) {
      put(record + GEAR, save + SAVE_FILE + CHARACTER_GEAR, GEAR_BYTES);
      continue;
    }
    redress(record + GEAR + G_WEAPON, drawn[n].gear + G_WEAPON);
    for (u32 p = 0; p < PARTS; p++) {
      const u32 at = G_ARMOUR + p * EQUIPMENT_BYTES;
      redress(record + GEAR + at, drawn[n].gear + at);
    }
  }
}

/*
 * The equipment into every member with this MAC sent with this hunter ID; how
 * many there are. `*changed` is set if one had other equipment.
 */
static u32 into_members(const u8 *mac, const u8 *id, const u8 *gear, int *changed) {
  u8 *net = *rf_hall_sync_net;
  u32 found = 0;
  for (u32 l = 0; net && l < sizeof member_lists / sizeof *member_lists; l++) {
    for (u32 m = 0; m < NET_MEMBERS; m++) {
      u8 *member = net + member_lists[l] + m * NET_MEMBER_BYTES;
      u8 *record = member + NET_MEMBER_RECORD;
      if (rf_same(member, mac, MAC_BYTES) && rf_same(record + PLAYER_ID, id, PLAYER_ID_BYTES)) {
        *changed |= put(record + GEAR, gear, GEAR_BYTES);
        found++;
      }
    }
  }
  return found;
}

/* The own equipment into the record, the members and the join's copy; whether any had other equipment. */
static int into_own(u8 *record, const u8 *gear) {
  u8 *net = *rf_hall_sync_net;
  int changed = put(record + GEAR, gear, GEAR_BYTES);
  into_members(own_mac, record + PLAYER_ID, gear, &changed);
  if (net && rf_same(net + NET_JOIN_RECORD + PLAYER_ID, record + PLAYER_ID, PLAYER_ID_BYTES))
    changed |= put(net + NET_JOIN_RECORD + GEAR, gear, GEAR_BYTES);
  return changed;
}

/* Whether some other hunter in the hall hasn't answered for the own equipment as it is. */
static int unanswered(u32 own) {
  for (u32 n = 0; n < PLAYERS_COUNT; n++) {
    const u8 *record = save + PLAYERS_FIRST + n * PLAYER_BYTES;
    if (n != own && record[0] && !rf_same(answered[n], record + PLAYER_ID, PLAYER_ID_BYTES)) return 1;
  }
  return 0;
}

/* An answer: the records with its hunter ID have the own equipment, if it's the equipment as it is. */
static void heard_answer(const struct gear_packet *in) {
  const u32 own = save[SAVE_HUNTER];
  if (!rf_same(in->gear, save + SAVE_FILE + CHARACTER_GEAR, GEAR_BYTES)) return;
  for (u32 n = 0; n < PLAYERS_COUNT; n++) {
    const u8 *record = save + PLAYERS_FIRST + n * PLAYER_BYTES;
    if (n != own && rf_same(record + PLAYER_ID, in->id, PLAYER_ID_BYTES))
      put(answered[n], in->id, PLAYER_ID_BYTES);
  }
}

/* Tells `mac` its equipment is in the members, under the own hunter ID, once that's known. */
static void answer(const u8 *mac, u32 own, const u8 *gear) {
  const u8 *id = save + PLAYERS_FIRST + own * PLAYER_BYTES + PLAYER_ID;
  u32 known = 0;
  for (u32 k = 0; k < PLAYER_ID_BYTES; k++) known |= id[k];
  if (!known) return;
  static struct gear_packet out; /* static: the pad hook runs on the game's stack */
  static u8 to[MAC_BYTES];
  out.magic = ACK_MAGIC;
  put(out.id, id, PLAYER_ID_BYTES);
  put(out.gear, gear, GEAR_BYTES);
  put(to, mac, MAC_BYTES);
  rf_net_send(rf_net_sock, to, NET_PORT_SHARED, &out, sizeof out);
}

/*
 * A change heard from `mac`. In a quest only the members take it (its
 * hunters are built). With no local hunter it isn't taken or answered, so
 * it's said again: that's their own respawn in the hall, but also a quest's
 * load, whose hunters are built from the records with the models the hall
 * loaded. Nor is it while the sender is being spawned, as the record is what
 * that loads.
 */
static void hear(const u8 *mac, const struct gear_packet *in) {
  if (!valid(in->gear)) return;
  const u32 own = save[SAVE_HUNTER];
  const u8 *me = unit(own);
  if (!me) return;
  u32 theirs = 0; /* the records with their hunter ID (bit n) */
  if (in_lobby(me)) {
    for (u32 n = 0; n < PLAYERS_COUNT; n++) {
      const u8 *record = save + PLAYERS_FIRST + n * PLAYER_BYTES;
      if (n == own || !record[0] || !rf_same(record + PLAYER_ID, in->id, PLAYER_ID_BYTES)) continue;
      if (spawning(n)) return;
      theirs |= 1 << n;
    }
  }
  int changed = 0;
  if (into_members(mac, in->id, in->gear, &changed)) answer(mac, own, in->gear);
  for (u32 n = 0; n < PLAYERS_COUNT; n++)
    if (theirs >> n & 1 && put(save + PLAYERS_FIRST + n * PLAYER_BYTES + GEAR, in->gear, GEAR_BYTES))
      respawn |= 1 << n;
}

/* Respawns the hunters whose equipment changed, one request a frame while the queue is free. */
static void redraw(void) {
  u8 *queue = *rf_hall_sync_queue;
  const u8 *me = unit(save[SAVE_HUNTER]);
  if (!respawn || !in_lobby(me)) return; /* nothing, or the local hunter between units: later */
  for (u32 n = 0; n < PLAYERS_COUNT; n++) {
    if (!(respawn >> n & 1)) continue;
    const u8 *record = save + PLAYERS_FIRST + n * PLAYER_BYTES;
    if (!in_lobby(unit(n))) continue; /* between units: later */
    if (!queue || *(u32 *)(queue + LOBBY_QUEUE_TYPE)) return;
    for (u32 b = LOBBY_RECORD_FROM; b < LOBBY_RECORD_TO; b += 4)
      *(u32 *)(queue + LOBBY_QUEUE_RECORD + b - LOBBY_RECORD_FROM) = *(const u32 *)(record + b);
    *(u32 *)(queue + LOBBY_QUEUE_PLAYER) = n;
    *(u32 *)(queue + LOBBY_QUEUE_STATE) = 0;
    *(u32 *)(queue + LOBBY_QUEUE_TYPE) = LOBBY_SPAWN;
    respawn &= ~(1 << n);
  }
}

/*
 * Hunters the hall's list never got. The game copies the session's members
 * into it once, about 3 seconds after joining (EU 0x0889A3D8), and from then
 * on adds only who joins later. With the connection stalled for those seconds
 * the session knows only the local hunter yet, so the hall looked empty until
 * they left and came back. The session does learn of the others once the
 * connection is back, so one it has had for LATE frames that the list still
 * hasn't is added as the game adds who joins. An arrival or a leave is in one
 * a moment before the other, hence the wait.
 */
#define NET_BUSY 0x12c0 /* the net manager's word: requests under way, joining among them */
#define HALL_LIST 0x57c /* the first of NET_MEMBER_LISTS */
#define LATE 60
static u8 late;

static int unlisted(const u8 *net, const u8 *member) {
  u32 known = 0;
  for (u32 k = 0; k < PLAYER_ID_BYTES; k++) known |= member[NET_MEMBER_RECORD + PLAYER_ID + k];
  if (!known) return 0; /* nobody, or their record isn't here yet */
  for (u32 m = 0; m < NET_MEMBERS; m++)
    if (rf_same(net + HALL_LIST + m * NET_MEMBER_BYTES, member, MAC_BYTES)) return 0;
  return 1;
}

static void list_everyone(void) {
  u8 *net = *rf_hall_sync_net;
  u32 missing = 0; /* bit m */
  for (u32 m = 0; net && !*(u32 *)(net + NET_BUSY) && m < NET_MEMBERS; m++)
    missing |= unlisted(net, rf_hall_sync_session + m * NET_MEMBER_BYTES) << m;
  if (!missing) late = 0;
  else if (++late >= LATE) {
    late = 0;
    for (u32 m = 0; m < NET_MEMBERS; m++)
      if (missing >> m & 1) rf_hall_sync_add(net, rf_hall_sync_session + m * NET_MEMBER_BYTES);
  }
}

static void gear_online(u8 *ctrl) {
  (void)ctrl;
  if (!save) return;
  look();
  if (!rf_net_up()) {
    have_mac = burst = 0; /* off line: a respawn still waits */
    return;
  }
  if (!have_mac) have_mac = ((s32(*)(u8 *))rf_net_ether)(own_mac) >= 0;
  gear_frames++;
  const u32 own = save[SAVE_HUNTER];
  u8 *record = save + PLAYERS_FIRST + own * PLAYER_BYTES;
  u32 known = 0;
  for (u32 k = 0; k < PLAYER_ID_BYTES; k++) known |= record[PLAYER_ID + k];
  if (known && in_lobby(unit(own))) {
    list_everyone();
    const u8 *gear = save + SAVE_FILE + CHARACTER_GEAR;
    if (into_own(record, gear)) {
      rf_zero(answered, sizeof answered);
      burst = BURST;
    }
    /* With no socket, said once it opens. */
    if (rf_net_sock >= 0 && (burst || (!(gear_frames % RETRY_EVERY) && unanswered(own)))) {
      if (burst) burst--;
      static struct gear_packet out; /* static: the pad hook runs on the game's stack */
      out.magic = GEAR_MAGIC;
      put(out.id, record + PLAYER_ID, PLAYER_ID_BYTES);
      put(out.gear, gear, GEAR_BYTES);
      static const u8 everyone[6] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
      rf_net_send(rf_net_sock, everyone, NET_PORT_SHARED, &out, sizeof out);
    }
  }
  for (const struct rf_net_packet *p = rf_net_next(0); p; p = rf_net_next(p)) {
    const struct gear_packet *in = (const struct gear_packet *)p->data;
    if (p->length != sizeof *in || rf_same(p->mac, rf_net_own_mac, MAC_BYTES)) continue;
    if (in->magic == GEAR_MAGIC) hear(p->mac, in);
    else if (in->magic == ACK_MAGIC) heard_answer(in);
  }
  redraw();
}

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled) return;
  if (rf_hall_sync_on && m->site == (u32)rf_hall_quest_site) depart((const u8 *)m->args[0]); /* the game's call goes on */
  if (m->site != (u32)rf_hall_box_site) return;
  u8 *hunter = ((u8 * (*)(u8 *, u32)) rf_hall_box_hunter)(*rf_hall_box_players, save[SAVE_HUNTER]);
  if (!hunter || *(u16 *)(hunter + UNIT_AREA) != AREA_HALL) return;
  m->result = (s32)rf_forward(m, m->args[0], 0, m->args[2], m->args[3]);
  m->handled = 1;
}

void rf_hall_equipment_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  rf_on(RF_HOOK_MENU, menu);
  if (rf_hall_sync_on) rf_on(RF_HOOK_PAD, gear_online);
}
