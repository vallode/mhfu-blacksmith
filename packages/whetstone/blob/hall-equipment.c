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

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || m->site != (u32)rf_hall_box_site) return;
  u8 *hunter = ((u8 * (*)(u8 *, u32)) rf_hall_box_hunter)(*rf_hall_box_players, save[SAVE_HUNTER]);
  if (!hunter || *(u16 *)(hunter + UNIT_AREA) != AREA_HALL) return;
  m->result = (s32)rf_forward(m, m->args[0], 0, m->args[2], m->args[3]);
  m->handled = 1;
}

/*
 * Equipment changed in an online hall. The game sends a hunter's record (the
 * players table's, +0x10 to +0x8B) only when they join a Gathering Hall, and
 * a quest takes its records from the net manager's member lists, where each
 * member's record is kept as sent. A change in the hall (Change Equipment
 * here, or the hall's smithy improving what's worn) reaches the save and the
 * town's hunter, but not the hunter's own record or anybody's lists, so the
 * quest's hunter was built from the old record: an old Long Sword's class
 * (spirit gauge, sharpness) with the new Heavy Bowgun's model, and the
 * others' games kept the old weapon too.
 *
 * So while online, each frame in the hall the local hunter's record is
 * checked against the save. Its equipment (record +0x2C to +0x77) is the
 * save character's +0x1C to +0x67 byte for byte, as the game's own fill of
 * record 0 copies it (EU 0x08852A60). When they differ, the save's goes into
 * the record and into the hunter's members in the lists, and is said on a
 * PDP socket of the blob's own (as the Wardrobe says looks): broadcast,
 * NET_PORT_GEAR, the record's hunter ID and the equipment, BURST frames in a row
 * (a broadcast isn't answered, so one could be lost) and then every
 * SAY_EVERY frames for anyone who joined since. A hunter hearing it checks
 * the equipment is the game's (valid()), writes it into the sender's members
 * and the record with their hunter ID, and has the hall respawn them (the
 * lobby's spawn request, which takes the unit away first) so their new
 * weapon and armour are drawn. A quest then builds everyone from the lists.
 *
 * Members are told apart by MAC as well as hunter ID: two players from
 * copies of one save share an ID. The local hunter's members are those with
 * the local MAC, a sender's those with the MAC its packet came from.
 * src/patches/hall-equipment.ts gives these when online play is on, or 0.
 */
extern const u8 rf_hall_sync_on[] __attribute__((weak)); /* 0: nothing said or heard */
extern u8 *const rf_hall_sync_units[]; /* the unit manager's global */
extern const u8 rf_hall_sync_lobby_draw[]; /* the lobby hunter class's draw, in its vtable (+0xC) */
extern u8 *const rf_hall_sync_net[];   /* the net manager's global */
extern u8 *const rf_hall_sync_queue[]; /* the lobby's spawn queue: 8 requests of 0x84 bytes */

#define CHARACTER_GEAR 0x1c
#define GEAR 0x2c     /* a record's equipment: a word, then the weapon and the armour, 12 bytes each */
#define GEAR_BYTES 0x4c
static const u16 member_lists[] = NET_MEMBER_LISTS;

#define GEAR_MAGIC 0x31514548 /* 'HEQ1' */
#define SAY_EVERY 60 /* frames: 2 s */
#define BURST 5     /* frames a change is said in a row */
#define OPEN_EVERY 30
#define SOCKET_BUFFER 0x1000
#define READS 16

#define MAC_BYTES 6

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

static s32 gear_socket = -1;
static u32 gear_frames;
static u8 own_mac[MAC_BYTES];
static u8 burst;   /* frames left of saying a change in a row */
static u8 respawn; /* records (bit n) whose hunter waits to be respawned */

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

static void close_socket(void) {
  gear_socket = rf_net_close(gear_socket);
  respawn = burst = 0;
}

/* The equipment into every member with this MAC sent with this hunter ID. */
static void into_members(const u8 *mac, const u8 *id, const u8 *gear) {
  u8 *net = *rf_hall_sync_net;
  for (u32 l = 0; net && l < sizeof member_lists / sizeof *member_lists; l++) {
    for (u32 m = 0; m < NET_MEMBERS; m++) {
      u8 *member = net + member_lists[l] + m * NET_MEMBER_BYTES;
      u8 *record = member + NET_MEMBER_RECORD;
      if (rf_same(member, mac, MAC_BYTES) && rf_same(record + PLAYER_ID, id, PLAYER_ID_BYTES))
        put(record + GEAR, gear, GEAR_BYTES);
    }
  }
}

/*
 * A change heard from `mac`. In a quest only the members take it (its
 * hunters are built); between the local hunter's units in the hall (its own
 * respawn) the records do too, and the respawn waits.
 */
static void hear(const u8 *mac, const struct gear_packet *in) {
  if (!valid(in->gear)) return;
  into_members(mac, in->id, in->gear);
  const u32 own = save[SAVE_HUNTER];
  const u8 *me = unit(own);
  if (me && !in_lobby(me)) return;
  for (u32 n = 0; n < PLAYERS_COUNT; n++) {
    u8 *record = save + PLAYERS_FIRST + n * PLAYER_BYTES;
    if (n == own || !record[0] || !rf_same(record + PLAYER_ID, in->id, PLAYER_ID_BYTES)) continue;
    if (put(record + GEAR, in->gear, GEAR_BYTES)) respawn |= 1 << n;
  }
}

/* Respawns the hunters whose equipment changed, one request a frame while the queue is free. */
static void redraw(void) {
  u8 *queue = *rf_hall_sync_queue;
  const u8 *me = unit(save[SAVE_HUNTER]);
  if (!respawn || !me) return; /* nothing, or the local hunter between units: later */
  if (!in_lobby(me)) {
    respawn = 0; /* a quest */
    return;
  }
  for (u32 n = 0; n < PLAYERS_COUNT; n++) {
    if (!(respawn >> n & 1)) continue;
    u8 *record = save + PLAYERS_FIRST + n * PLAYER_BYTES;
    if (!record[0]) {
      respawn &= ~(1 << n);
      continue;
    }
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

static void gear_online(u8 *ctrl) {
  (void)ctrl;
  if (!save || !rf_net_up()) {
    close_socket();
    return;
  }
  gear_frames++;
  if (gear_socket < 0) {
    if (gear_frames % OPEN_EVERY) return;
    gear_socket = rf_net_open(own_mac, NET_PORT_GEAR, SOCKET_BUFFER);
    if (gear_socket < 0) return;
  }
  const u32 own = save[SAVE_HUNTER];
  u8 *record = save + PLAYERS_FIRST + own * PLAYER_BYTES;
  u32 known = 0;
  for (u32 k = 0; k < PLAYER_ID_BYTES; k++) known |= record[PLAYER_ID + k];
  if (known && in_lobby(unit(own))) {
    const u8 *gear = save + SAVE_FILE + CHARACTER_GEAR;
    if (put(record + GEAR, gear, GEAR_BYTES)) {
      into_members(own_mac, record + PLAYER_ID, gear);
      burst = BURST;
    }
    if (burst || !(gear_frames % SAY_EVERY)) {
      if (burst) burst--;
      static struct gear_packet out; /* static: the pad hook runs on the game's stack */
      out.magic = GEAR_MAGIC;
      put(out.id, record + PLAYER_ID, PLAYER_ID_BYTES);
      put(out.gear, gear, GEAR_BYTES);
      static const u8 everyone[6] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
      rf_net_send(gear_socket, everyone, NET_PORT_GEAR, &out, sizeof out);
    }
  }
  static u32 inbox[32]; /* longer than a packet, so a longer one doesn't stick in the queue */
  for (u32 n = 0; n < READS; n++) {
    u8 mac[MAC_BYTES];
    u16 port;
    s32 length = sizeof inbox;
    const s32 r = rf_net_receive(gear_socket, mac, &port, inbox, &length);
    if (r == NET_WOULD_BLOCK) break;
    if (r < 0) {
      close_socket();
      break;
    }
    const struct gear_packet *in = (const struct gear_packet *)inbox;
    if (length == sizeof *in && in->magic == GEAR_MAGIC && !rf_same(mac, own_mac, MAC_BYTES)) hear(mac, in);
  }
  redraw();
}

void rf_hall_equipment_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  rf_on(RF_HOOK_MENU, menu);
  if (rf_hall_sync_on) rf_on(RF_HOOK_PAD, gear_online);
}
