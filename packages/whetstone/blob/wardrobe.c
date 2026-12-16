/*
 * Wardrobe (box.wardrobe): layered armour. The Item Box's menu gets a
 * Wardrobe row (after Item Sets, or after Sell Item without them) with 8
 * looks, kept in Whetstone's save data. A look is the armour the hunter
 * wore when it was registered, a piece a part. Wearing one draws the hunter
 * in it while the real armour stays on, with its defense and skills. In the
 * list, the confirm button wears the highlighted look (or takes it off, if
 * it's the one worn), △ registers the armour worn as the look, □ deletes it
 * (each asks first when it would lose a look) and SELECT names it with the
 * game's keyboard, as Item Sets does. See src/patches/wardrobe.ts, which
 * finds the game's addresses below on each disc and adds the row to the
 * menu.
 *
 * The look: every question the game asks about a hunter's armour model
 * goes through six EBOOT getters, two families:
 *
 * - by player record, (players, n, part): model() (the model ID), equipped
 *   has_model() (whether the piece has a model) and its row byte getter;
 *   record n is players + 0x30 + n * 0x8C, its armour IDs at +0x3E (legs),
 *   +0x4A (head), +0x56 (chest), +0x62 (arms), +0x6E (waist), sex at +0x10;
 * - by save, (save, part, ...): saved_model(), saved has_model() and its row
 *   byte getter; the character at save + 0x4A0, the IDs at +0x2E, +0x3A,
 *   +0x46, +0x52, +0x5E (each piece's present byte 2 before), sex at +0x13.
 *
 * Entry hooks on all six (rf_hook14 for the first family, rf_hook15 for the
 * second) point the getter's first argument at a shadow copy of the record
 * or character with the look's IDs written in (the first family reads
 * nothing of the players table but record n, and calls nothing that does,
 * so a pointer that holds only record n's copy is enough; checked on EU),
 * so every caller (the EBOOT's
 * part loader, the head ID cache's writers, lobby_task's town builder,
 * game_sub, arcade_task) sees the same look and nothing needs hooking per
 * call. A piece without a model for the hunter's sex is skipped: the real
 * piece shows. The local hunter's record (players +0x28) gets the look worn,
 * another hunter's the look they sent (below).
 * Hide helmet answers model() for the head before the getter runs, so a
 * hidden helmet stays hidden under a look.
 *
 * Wearing a look has the game rebuild the hunter from the save, with
 * lobby_task's reload(queue), as Hide helmet does.
 *
 * The row: three calls of the menu hook, which Item Sets' row takes too
 * (the loader hooks a call once, so this knows them by their targets): the
 * list window's label call (box() with message IDs) names the row, and the
 * menu's update and draw send a row past Sell Item to Sell's case, whose
 * calls run and draw the Wardrobe while its row is open.
 */
#include "keyboard.h"
#include "rf-util.h"

/* Found per disc (src/patches/wardrobe.ts). */
extern u8 *const rf_wardrobe_players[]; /* the players table's global (the save struct) */
extern const u8 rf_wardrobe_legs[];     /* armour model tables, 40-byte rows: male u16, female u16 */
extern const u8 rf_wardrobe_head[];
extern const u8 rf_wardrobe_chest[];
extern const u8 rf_wardrobe_arms[];
extern const u8 rf_wardrobe_waist[];
/* name(_, id) of each part's armour: the text getter's groups. */
extern const u8 rf_wardrobe_legs_name[];
extern const u8 rf_wardrobe_head_name[];
extern const u8 rf_wardrobe_chest_name[];
extern const u8 rf_wardrobe_arms_name[];
extern const u8 rf_wardrobe_waist_name[];
extern const u8 rf_wardrobe_label[];   /* the label call's target, box()'s message lookup */
extern const u8 rf_wardrobe_run[];     /* Sell's run, the update's call's target */
extern const u8 rf_wardrobe_draw[];    /* Sell's draw, the draw's call's target */
extern const u8 rf_wardrobe_reload[];  /* reload(queue): rebuild the hunter from the save */
extern u8 *const rf_wardrobe_queue[];  /* 8 requests of 0x84 bytes, each 0 while free */
extern const u8 rf_item_sets_names[];      /* the house box's list of row IDs */
extern const u8 rf_item_sets_farm_names[]; /* the farm box's */
extern const u8 rf_box_template[];         /* the list's template: its top at +2, rows at +0xA */
extern const u8 rf_box_confirm[];
extern const u8 rf_box_back[];
extern const u8 rf_box_exit[]; /* traded by Swap × and ○ with the menu's tests (item-sets.c) */

/* The Item Box menu's object (item-sets.c's). */
#define CURSOR 0x36
#define STATE 0x38
#define STEP 0x39
#define HELP_BAR 4

#define BUTTON_SELECT 0x0001
#define BUTTON_TRIANGLE 0x1000
#define BUTTON_SQUARE 0x8000
#define SOUND_MOVED 25

#define LOOKS RF_WARDROBE_LOOKS
#define PARTS RF_WARDROBE_PARTS
#define NAME_CHARS 12
#define ROW 40 /* an armour model table's row */
#define OWN 0x28
#define CHARACTER 0x4a0
#define CHARACTER_BYTES 0x80
#define RECORD_SEX 0x10
#define SAVED_SEX 0x13
#define QUEUE_SLOTS 8
#define QUEUE_SLOT 0x84
/* The list's template: its top, and its rows, the Wardrobe's the last (item-sets.ts). */
#define TEMPLATE_TOP 2
#define TEMPLATE_ROWS 0xa

/* Each part's armour ID in a player record and in the save's character, in a look's order. */
static const u8 record_id[PARTS] = {0x3e, 0x4a, 0x56, 0x62, 0x6e};
static const u8 saved_id[PARTS] = {0x2e, 0x3a, 0x46, 0x52, 0x5e};
static const char *const part_names[PARTS] = {"Legs", "Head", "Chest", "Arms", "Waist"};
/*
 * Each part's armour model table's rows: an ID past them isn't armour (a
 * record from another game, or garbage in its spare bytes), and model()
 * doesn't check. wardrobe.ts checks the tables are laid out this way.
 */
static const u16 part_ids[PARTS] = {420, 436, 420, 411, 409};
/* The order the pieces window lists them in, top to bottom. */
static const u8 shown_parts[PARTS] = {1, 2, 3, 4, 0};

static u8 shadow_record[PLAYER_BYTES] __attribute__((aligned(4)));
static u8 shadow_character[CHARACTER_BYTES] __attribute__((aligned(4)));

static const u8 *table(u32 p) {
  switch (p) {
  case 0: return rf_wardrobe_legs;
  case 1: return rf_wardrobe_head;
  case 2: return rf_wardrobe_chest;
  case 3: return rf_wardrobe_arms;
  }
  return rf_wardrobe_waist;
}

static const u8 *name_getter(u32 p) {
  switch (p) {
  case 0: return rf_wardrobe_legs_name;
  case 1: return rf_wardrobe_head_name;
  case 2: return rf_wardrobe_chest_name;
  case 3: return rf_wardrobe_arms_name;
  }
  return rf_wardrobe_waist_name;
}

/* Whether piece `id` of part `p` has a model for `sex` (0 male, 1 female). */
static int fits(u32 p, u32 id, u32 sex) {
  return id && id < part_ids[p] && *(const u16 *)(table(p) + id * ROW + (sex ? 2 : 0)) != 0;
}

/* The look worn, or 0. */
static const u16 *worn(void) {
  const struct rf_save_data *d = rf_save_data();
  if (!d || !d->wardrobe_worn || d->wardrobe_worn > LOOKS) return 0;
  return d->wardrobe_looks[d->wardrobe_worn - 1];
}

static void layer(u8 *to, const u8 *ids, u32 sex, const u16 *look) {
  for (u32 p = 0; p < PARTS; p++)
    if (fits(p, look[p], sex)) *(u16 *)(to + ids[p]) = look[p];
}

/*
 * Online: a player record's 6 spare bytes, +0x29..+0x2B and +0x89..+0x8B,
 * which the game never writes but sends with the rest of the record
 * (+0x10..+0x8B) when a player joins. They carry the look: each part's
 * armour ID in 9 bits (legs first), and the top bit set when there's one.
 * The game sends record 0, the local hunter's outside a session, which the
 * blob stamps whenever the town asks the save's getters (rf_hook15) and
 * the local hunter is record 0. Another hunter's look is read back from
 * the net manager's lists of members, where each one's record arrives as
 * sent (the Gathering Hall copies the record field by field, without the
 * spare bytes), told apart by the record's hunter ID (+0x81, 8 bytes). A
 * hunter not in the lists shows their real armour: a record's own spare
 * bytes aren't read, as a quest copies them whole and the hall never clears
 * them, so they could be an earlier hunter's in that slot.
 */
extern u8 *const rf_wardrobe_net[]; /* the net manager's global */
#define SPARE_LOW 0x29
#define SPARE_HIGH 0x89
#define SPARE_BYTES 3
#define HUNTER_ID 0x81
#define HUNTER_ID_BYTES 8
#define ID_BITS 9
#define LOOK_BIT 47
/* The net manager's lists (the hall's members, a second list, the quest's), 4 members of 0xC8. */
static const u16 member_lists[] = {0x57c, 0x89c, 0xbc0};
#define MEMBERS 4
#define MEMBER_BYTES 0xc8
#define MEMBER_RECORD 0x10 /* a member's record +0x10.. is at the member's +0x20 */

static u8 *spare(u8 *record, u32 k) {
  return record + (k < SPARE_BYTES ? SPARE_LOW + k : SPARE_HIGH + k - SPARE_BYTES);
}

/* A record's spare bytes: the look worn in it (only pieces that fit `sex`), or all zero for none. */
static void stamp(u8 *record, const u16 *look, u32 sex) {
  u8 bits[2 * SPARE_BYTES] = {0};
  if (look) {
    for (u32 p = 0; p < PARTS; p++) {
      const u32 id = fits(p, look[p], sex) ? look[p] : 0;
      for (u32 i = 0; i < ID_BITS; i++)
        if (id >> i & 1) bits[(p * ID_BITS + i) / 8] |= (u8)(1 << (p * ID_BITS + i) % 8);
    }
    bits[LOOK_BIT / 8] |= 1 << LOOK_BIT % 8;
  }
  for (u32 k = 0; k < 2 * SPARE_BYTES; k++) *spare(record, k) = bits[k];
}

/*
 * Changes during a session: the game sends a record only when its hunter
 * joins a Gathering Hall, so a look changed in the hall would wait for the
 * next join (and a quest takes its records from the hall's list). While the
 * game is online (a hall and its quests), each hunter also says its look on
 * a PDP socket of the blob's own, in the hall's ad hoc group beside the
 * game's sockets (online play is Whetstone's only, so every peer has it):
 * LOOK_PORT, broadcast, the record's hunter ID and the look as `stamp`
 * packs it, when the look changes and every SAY_EVERY frames for anyone who
 * joined since. Each look heard is kept by hunter ID and wins over the
 * member lists. A change has the hall respawn that hunter with the lobby's
 * spawn request (which takes an existing unit away first), so their model
 * loads again; a quest builds its hunters from the same looks.
 * src/patches/wardrobe.ts gives these the ghosts' net code (village-ghosts.ts)
 * when online play is on, or 0.
 */
extern const u8 rf_wardrobe_pdp_create[] __attribute__((weak)); /* 0: no looks said or heard */
extern const u8 rf_wardrobe_pdp_delete[];
extern const u8 rf_wardrobe_pdp_send[];
extern const u8 rf_wardrobe_pdp_recv[];
extern const u8 rf_wardrobe_ether[];  /* sceNetGetLocalEtherAddr */
extern u8 *const rf_wardrobe_state[]; /* the network state's global */
extern const u8 rf_wardrobe_link[];   /* the game's net code's state: +0 its phase, +5 how far it's up */
extern const u8 rf_wardrobe_online[]; /* its online word's offset, a number (bit 0 set online) */
extern u8 *const rf_wardrobe_units[]; /* the unit manager's global */
extern const u8 rf_wardrobe_lobby_draw[]; /* the lobby hunter class's draw, in its vtable (+0xC) */

#define LOOK_BYTES (2 * SPARE_BYTES)
#define HEARD 8 /* hunters' looks kept: three others at a time, and some who left */

static struct {
  u8 id[HUNTER_ID_BYTES];
  u8 bits[LOOK_BYTES];
  u8 used;
  u8 redraw; /* changed: their hunter waits to be respawned */
  u32 at;    /* the frame it was last heard, to forget the oldest when full */
} heard[HEARD];

static int same_id(const u8 *a, const u8 *b) {
  u32 k = 0;
  while (k < HUNTER_ID_BYTES && a[k] == b[k]) k++;
  return k == HUNTER_ID_BYTES;
}

/* A look's 6 bytes (as `stamp` packs them) unpacked; 0 if they say there's none. */
static int unpack(const u8 *bits, u16 *look) {
  if (!(bits[LOOK_BIT / 8] >> LOOK_BIT % 8 & 1)) return 0;
  for (u32 p = 0; p < PARTS; p++) {
    look[p] = 0;
    for (u32 i = 0; i < ID_BITS; i++) {
      const u32 bit = p * ID_BITS + i;
      look[p] |= (u16)((bits[bit / 8] >> bit % 8 & 1) << i);
    }
  }
  return 1;
}

/* The look in a record's spare bytes (as `stamp` writes them); 0 if there's none. */
static int unstamp(u8 *record, u16 *look) {
  u8 bits[LOOK_BYTES];
  for (u32 k = 0; k < LOOK_BYTES; k++) bits[k] = *spare(record, k);
  return unpack(bits, look);
}

/* The record a hunter with this ID was sent with, in the net manager's member lists; 0 if none. */
static u8 *member_record(const u8 *id) {
  u8 *net = *rf_wardrobe_net;
  for (u32 l = 0; net && l < sizeof member_lists / sizeof *member_lists; l++) {
    for (u32 m = 0; m < MEMBERS; m++) {
      u8 *member = net + member_lists[l] + m * MEMBER_BYTES;
      u32 mac = 0; /* a member there at all */
      for (u32 b = 0; b < 6; b++) mac |= member[b];
      if (mac && same_id(member + MEMBER_RECORD + HUNTER_ID, id)) return member + MEMBER_RECORD;
    }
  }
  return 0;
}

/* Another hunter's look: the one they last said, else their member's; 0 if there's none. */
static int their_look(u8 *record, u16 *look) {
  u32 known = 0;
  for (u32 k = 0; k < HUNTER_ID_BYTES; k++) known |= record[HUNTER_ID + k];
  if (!known) return 0;
  for (u32 h = 0; h < HEARD; h++) {
    if (heard[h].used && same_id(heard[h].id, record + HUNTER_ID)) return unpack(heard[h].bits, look);
  }
  u8 *sent = member_record(record + HUNTER_ID);
  return sent && unstamp(sent, look);
}

/*
 * The village's ghosts: village-ghosts.c sends the equipment of the local
 * hunter's record (its weapon and five armour slots, 12 bytes each from the
 * weapon, as the record has them) to the others, who draw the ghosts nearest
 * them in it (ghost-gear.c). `gear` is that copy, here dressed in the look
 * worn: the worn pieces go in their slots (a slot with nothing in it gets
 * the piece's kind, in the order the ghosts' gear reads them: chest, arms,
 * waist, legs, head). Pieces that don't fit `sex` stay as they were.
 */
#define GEAR_FROM 0x30 /* the record's weapon, where `gear` starts */
static const u8 part_kinds[PARTS] = {3, 4, 0, 1, 2};
void rf_wardrobe_dress(u8 *gear, u32 sex) {
  const u16 *look = worn();
  if (!look) return;
  for (u32 p = 0; p < PARTS; p++) {
    if (!fits(p, look[p], sex)) continue;
    u8 *slot = gear + (record_id[p] - 2 - GEAR_FROM);
    if (!slot[0]) {
      slot[0] = 1;
      slot[1] = part_kinds[p];
    }
    *(u16 *)(slot + 2) = look[p];
  }
}

/* model(), has_model(players, n, part) and the row byte getter: $a0 players, $a1 n. */
void rf_hook14(u32 *r) {
  u8 *players = *rf_wardrobe_players;
  if (!players || (u8 *)r[0] != players) return;
  const u32 n = r[1] & 0xff;
  u8 *record = players + PLAYERS_FIRST + n * PLAYER_BYTES;
  u16 theirs[PARTS];
  const u16 *look = n == players[OWN] ? worn() : their_look(record, theirs) ? theirs : 0;
  if (!look) return;
  const u32 *from = (const u32 *)record;
  u32 *to = (u32 *)shadow_record;
  for (u32 k = 0; k < PLAYER_BYTES / 4; k++) to[k] = from[k];
  layer(shadow_record, record_id, shadow_record[RECORD_SEX], look);
  r[0] = (u32)shadow_record - PLAYERS_FIRST - n * PLAYER_BYTES;
}

/* saved_model(), saved has_model(save, part) and its row byte getter: $a0 the save. */
void rf_hook15(u32 *r) {
  u8 *save = *rf_wardrobe_players;
  if (!save || (u8 *)r[0] != save) return;
  const u16 *look = worn();
  if (!save[OWN]) stamp(save + PLAYERS_FIRST, look, save[CHARACTER + SAVED_SEX]);
  if (!look) return;
  const u32 *from = (const u32 *)(save + CHARACTER);
  u32 *to = (u32 *)shadow_character;
  for (u32 k = 0; k < CHARACTER_BYTES / 4; k++) to[k] = from[k];
  layer(shadow_character, saved_id, shadow_character[SAVED_SEX], look);
  r[0] = (u32)shadow_character - CHARACTER;
}

/* --- Saying the look, and hearing the others'. --- */

#define LOOK_PORT 20102     /* the village ghosts' is 20100, the game's 10000 and 20001 */
#define LOOK_MAGIC 0x31445257 /* 'WRD1' */
#define SAY_EVERY 60        /* frames (30 a second) between sayings of an unchanged look: 2 s */
#define OPEN_EVERY 30       /* frames between tries to open the socket: 1 s */
#define WOULD_BLOCK 0x80410709 /* a receive with nothing waiting */
#define NET_UP 1               /* the net code's phase while it's up (2 going down) */
#define NET_PROGRESS 5
#define NET_ALL_UP 4           /* ... and how far: net, ad hoc, adhocctl and its handler */
#define SOCKET_BUFFER 0x1000
#define READS 16            /* packets read a frame, at most */
#define Q_TYPE 0            /* the lobby's spawn queue (village-ghosts.c's) */
#define Q_PLAYER 4
#define Q_RECORD 8
#define Q_STATE 0x420
#define Q_SPAWN 1
#define RECORD_FROM 0x10
#define RECORD_TO 0x8c /* the whole record the queue carries: +0x88, the hunter ID's last byte, too */
#define RECORDS 6
#define LOBBY_CLASS 0xc /* the vtable's draw slot from its start */

struct look_packet {
  u32 magic;
  u8 id[HUNTER_ID_BYTES];
  u8 bits[LOOK_BYTES];
  u8 pad[2];
};

static s32 look_socket = -1;
static u32 look_frames;
static u8 said[LOOK_BYTES];
static u8 said_any;

/*
 * Online, and the game's ad hoc net all up. A hall's net goes down and up
 * again while the online bit stays set (leaving a hall for the list of halls:
 * the phase goes to 2, then the game terms ad hoc and brings it up again), and
 * a socket made before that is gone; the phase leaves NET_UP before the game
 * terms anything, so the socket is closed in time.
 */
static u32 online(void) {
  const u8 *state = *rf_wardrobe_state;
  return state && (*(const u32 *)(state + (u32)rf_wardrobe_online) & 1) &&
         rf_wardrobe_link[0] == NET_UP && rf_wardrobe_link[NET_PROGRESS] == NET_ALL_UP;
}

static u8 *unit(u32 n) {
  u8 *units = *rf_wardrobe_units;
  return units && n < RECORDS ? ((u8 **)(units + UNITS_SLOTS))[n] : 0;
}

/* A town or hall hunter: its class is the lobby's (a quest's hunters are another). */
static int in_lobby(const u8 *u) {
  return u && *(const u32 *)u == (u32)rf_wardrobe_lobby_draw - LOBBY_CLASS;
}

static void close_socket(void) {
  if (look_socket >= 0) ((s32(*)(s32, u32))rf_wardrobe_pdp_delete)(look_socket, 0);
  look_socket = -1;
  said_any = 0;
}

/*
 * The hall respawns each hunter whose look changed. A look waits while the
 * local hunter or theirs is between units (a respawn of their own, a place
 * changing) and is done with once queued, or when nobody here has that ID (a
 * hunter who comes later spawns in it). In a quest nothing is respawned: its
 * hunters were built from the looks heard.
 */
static void redraw(u8 *players) {
  u8 *queue = *rf_wardrobe_queue;
  const u32 own = players[OWN];
  const u8 *me = unit(own);
  for (u32 h = 0; h < HEARD; h++) {
    if (!heard[h].redraw) continue;
    if (me && !in_lobby(me)) {
      heard[h].redraw = 0; /* a quest */
      continue;
    }
    u32 wait = !me;
    for (u32 n = 0; me && n < RECORDS; n++) {
      u8 *record = players + PLAYERS_FIRST + n * PLAYER_BYTES;
      if (n == own || !same_id(record + HUNTER_ID, heard[h].id)) continue;
      if (!in_lobby(unit(n))) {
        wait = 1;
        continue;
      }
      if (!queue || *(u32 *)(queue + Q_TYPE)) return; /* the queue is busy: next frame */
      for (u32 b = RECORD_FROM; b < RECORD_TO; b += 4)
        *(u32 *)(queue + Q_RECORD + b - RECORD_FROM) = *(const u32 *)(record + b);
      *(u32 *)(queue + Q_PLAYER) = n;
      *(u32 *)(queue + Q_STATE) = 0;
      *(u32 *)(queue + Q_TYPE) = Q_SPAWN;
    }
    if (!wait) heard[h].redraw = 0;
  }
}

/* The local hunter's look, said when it changes and every SAY_EVERY frames. */
static void say_look(u8 *players, const u8 *own) {
  static struct look_packet out;
  static u8 record[PLAYER_BYTES]; /* static: the pad hook runs on the game's stack */
  stamp(record, worn(), players[CHARACTER + SAVED_SEX]);
  u32 changed = !said_any;
  out.magic = LOOK_MAGIC;
  for (u32 k = 0; k < HUNTER_ID_BYTES; k++) out.id[k] = own[HUNTER_ID + k];
  for (u32 k = 0; k < LOOK_BYTES; k++) {
    out.bits[k] = *spare(record, k);
    changed |= out.bits[k] != said[k];
  }
  out.pad[0] = out.pad[1] = 0;
  if (!changed && look_frames % SAY_EVERY) return;
  static const u8 everyone[6] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
  rf_call8(rf_wardrobe_pdp_send, (u32)look_socket, (u32)everyone, LOOK_PORT, (u32)&out, sizeof out,
           0, 1, 0);
  for (u32 k = 0; k < LOOK_BYTES; k++) said[k] = out.bits[k];
  said_any = 1;
}

/* A look's byte k, all bits 0 when it says there's none: one way to say none. */
static u8 worn_bits(const u8 *bits, u32 k) {
  return bits[LOOK_BIT / 8] >> LOOK_BIT % 8 & 1 ? bits[k] : 0;
}

/* A look heard: kept by hunter ID (the oldest forgotten when full), marked to redraw if it changed. */
static void hear(const struct look_packet *in) {
  u32 slot = HEARD;
  for (u32 h = 0; h < HEARD && slot == HEARD; h++)
    if (heard[h].used && same_id(heard[h].id, in->id)) slot = h;
  if (slot == HEARD) {
    slot = 0;
    for (u32 h = 0; h < HEARD; h++) {
      if (!heard[h].used) {
        slot = h;
        break;
      }
      if (heard[h].at < heard[slot].at) slot = h;
    }
  }
  /* What they're drawn in now: the look last heard, or the one they joined with. */
  u8 was[LOOK_BYTES] = {0};
  if (heard[slot].used && same_id(heard[slot].id, in->id)) {
    for (u32 k = 0; k < LOOK_BYTES; k++) was[k] = heard[slot].bits[k];
  } else {
    u8 *sent = member_record(in->id);
    for (u32 k = 0; sent && k < LOOK_BYTES; k++) was[k] = *spare(sent, k);
  }
  u32 same = 1;
  for (u32 k = 0; k < LOOK_BYTES; k++) same &= worn_bits(was, k) == worn_bits(in->bits, k);
  heard[slot].at = look_frames;
  if (same && heard[slot].used && same_id(heard[slot].id, in->id)) return;
  for (u32 k = 0; k < HUNTER_ID_BYTES; k++) heard[slot].id[k] = in->id[k];
  for (u32 k = 0; k < LOOK_BYTES; k++) heard[slot].bits[k] = in->bits[k];
  heard[slot].used = 1;
  heard[slot].redraw = !same;
}

static void looks_online(u8 *ctrl) {
  (void)ctrl;
  u8 *players = *rf_wardrobe_players;
  if (!players || !online()) {
    close_socket();
    for (u32 h = 0; h < HEARD; h++) heard[h].used = heard[h].redraw = 0;
    return;
  }
  look_frames++;
  if (look_socket < 0) {
    if (look_frames % OPEN_EVERY) return;
    u8 mac[6];
    ((s32(*)(u8 *))rf_wardrobe_ether)(mac);
    look_socket =
        ((s32(*)(const u8 *, u32, u32, u32))rf_wardrobe_pdp_create)(mac, LOOK_PORT, SOCKET_BUFFER, 0);
    if (look_socket < 0) return;
  }
  const u8 *own = players + PLAYERS_FIRST + players[OWN] * PLAYER_BYTES;
  u32 known = 0;
  for (u32 k = 0; k < HUNTER_ID_BYTES; k++) known |= own[HUNTER_ID + k];
  if (known) say_look(players, own);
  /* Static: the pad hook runs on the game's stack. Longer than a packet, so a longer one doesn't stick in the queue. */
  static u32 inbox[64];
  for (u32 n = 0; n < READS; n++) {
    u8 mac[6];
    u16 port;
    s32 length = sizeof inbox;
    const u32 r = rf_call8(rf_wardrobe_pdp_recv, (u32)look_socket, (u32)mac, (u32)&port,
                           (u32)inbox, (u32)&length, 0, 1, 0);
    if (r == WOULD_BLOCK) break; /* nothing more */
    if ((s32)r < 0) {
      close_socket(); /* gone: opened again later */
      break;
    }
    const struct look_packet *in = (const struct look_packet *)inbox;
    if (length == sizeof *in && in->magic == LOOK_MAGIC && !same_id(in->id, own + HUNTER_ID)) hear(in);
  }
  redraw(players);
}

/* --- The Wardrobe row. --- */

enum { LIST, ASK_REGISTER, ASK_DELETE, NAMING };

static u8 *save;
static u32 view;
static u32 cursor;
static u8 pending; /* the hunter waits to be rebuilt */
static u8 leaving; /* back was pressed: the row closes once the rebuild is queued */
static const char *message;
static char message_line[RF_ITEM_SET_NAME + 40];
static u16 keyboard_title[24];
static u16 keyboard_text[NAME_CHARS + 1];
static u16 keyboard_out[NAME_CHARS + 1];

static u16 *look_of(u32 k) { return rf_save_data()->wardrobe_looks[k]; }
static char *look_name(u32 k) { return rf_save_data()->wardrobe_names[k]; }
static u32 sex(void) { return save[CHARACTER + SAVED_SEX] ? 1 : 0; }

static int none(const u16 *look) {
  for (u32 p = 0; p < PARTS; p++)
    if (look[p]) return 0;
  return 1;
}

/* The armour worn, as a look (0 for a part with nothing on). */
static void wearing(u16 *out) {
  const u8 *c = save + CHARACTER;
  for (u32 p = 0; p < PARTS; p++)
    out[p] = c[saved_id[p] - 2] ? *(const u16 *)(c + saved_id[p]) : 0;
}

static int nothing_worn(void) {
  u16 look[PARTS];
  wearing(look);
  return none(look);
}

static char *name_of(char *p, u32 k) {
  const char *s = look_name(k);
  if (s[0]) {
    u32 n = 0;
    while (s[n] && n < RF_ITEM_SET_NAME - 1) *p++ = s[n++];
    return p;
  }
  return rf_number(rf_copy(p, "Look "), k + 1);
}

static void say(u32 k, const char *colour, const char *text) {
  char *p = name_of(rf_copy(message_line, colour), k);
  *p++ = '\n';
  *rf_copy(rf_copy(p, text), "~C00") = 0;
  message = message_line;
}

/* Has the game rebuild the hunter, once reload() has a free request to queue it in. */
static void rebuild(void) {
  const u8 *queue = *rf_wardrobe_queue;
  if (!pending || !queue) return;
  for (u32 k = 0; k < QUEUE_SLOTS; k++) {
    if (*(const u32 *)(queue + k * QUEUE_SLOT)) continue;
    ((void (*)(const u8 *))rf_wardrobe_reload)(queue);
    pending = 0;
    return;
  }
}

static void wear(u32 k) {
  struct rf_save_data *d = rf_save_data();
  const int off = d->wardrobe_worn == k + 1;
  d->wardrobe_worn = off ? 0 : (u8)(k + 1);
  say(k, "~C03", off ? "Taken off." : "Worn.");
  pending = 1;
  rf_play_sound(SOUND_MOVED);
}

static void register_look(u32 k) {
  wearing(look_of(k));
  if (rf_save_data()->wardrobe_worn == k + 1) pending = 1;
  say(k, "~C03", "Registered.");
  rf_play_sound(SOUND_MOVED);
}

static void delete_look(u32 k) {
  struct rf_save_data *d = rf_save_data();
  for (u32 p = 0; p < PARTS; p++) look_of(k)[p] = 0;
  say(k, "~C03", "Deleted.");
  look_name(k)[0] = 0;
  if (d->wardrobe_worn == k + 1) d->wardrobe_worn = 0, pending = 1;
  rf_play_sound(SOUND_MOVED);
}

static int start_naming(u32 k) {
  char heading[RF_ITEM_SET_NAME + 8];
  *name_of(rf_copy(heading, look_name(k)[0] ? "Rename " : "Name "), k) = 0;
  to_ucs2(keyboard_title, heading, sizeof keyboard_title / 2 - 1);
  to_ucs2(keyboard_text, look_name(k), NAME_CHARS);
  return keyboard_open(keyboard_title, keyboard_text, keyboard_out, NAME_CHARS);
}

static void naming(void) {
  if (keyboard_up()) return;
  view = LIST;
  if (!keyboard_changed()) return;
  from_ucs2(look_name(cursor), RF_ITEM_SET_NAME, keyboard_out, NAME_CHARS);
  say(cursor, "~C03", "Named.");
  rf_play_sound(SOUND_MOVED);
}

static const char nothing_on[] = "~C02No armor is worn.~C00";

static void refuse(const char *why) {
  message = why;
  rf_play_sound(SOUND_REFUSED);
}

static void ask(u32 what) {
  view = what;
  message = 0;
  rf_play_sound(SOUND_CHOOSE);
}

static u32 run(u8 *q, u32 b) {
  u8 *hud = *rf_town_hud;
  if (hud) *(u32 *)(hud + HUD_HELP) &= ~(u32)HELP_BAR; /* the help is ours */
  if (!q[STEP]) {
    q[STEP] = 1;
    view = LIST;
    message = 0;
    leaving = 0;
  }
  const u32 confirm = rf_swap_mask((u32)rf_box_confirm), back = rf_swap_mask((u32)rf_box_back);
  if (leaving) {
    /* The look changed but the queue was full: wait for it, or the hunter keeps the old one. */
    rebuild();
    return pending ? 0 : rf_swap_mask((u32)rf_box_exit);
  }
  if (view == NAMING) {
    naming();
  } else if (view != LIST) {
    if (b & confirm) {
      if (view == ASK_DELETE) delete_look(cursor);
      else register_look(cursor);
      view = LIST;
    } else if (b & back) {
      rf_play_sound(SOUND_BACK);
      message = 0;
      view = LIST;
    }
  } else if (b & back) {
    rebuild();
    if (pending) {
      leaving = 1;
      return 0;
    }
    return rf_swap_mask((u32)rf_box_exit);
  } else if (b & (RF_BUTTON_UP | RF_BUTTON_DOWN)) {
    cursor = (cursor + (b & RF_BUTTON_UP ? LOOKS - 1 : 1)) % LOOKS;
    message = 0;
    rf_play_sound(SOUND_MOVE);
  } else if (b & confirm) {
    if (!none(look_of(cursor))) wear(cursor);
    else if (nothing_worn()) refuse(nothing_on);
    else ask(ASK_REGISTER);
  } else if (b & BUTTON_TRIANGLE) {
    if (nothing_worn()) refuse(nothing_on);
    else if (!none(look_of(cursor))) ask(ASK_REGISTER);
    else register_look(cursor);
  } else if (b & BUTTON_SQUARE) {
    if (!none(look_of(cursor))) ask(ASK_DELETE);
    else rf_play_sound(SOUND_REFUSED);
  } else if (b & BUTTON_SELECT) {
    message = 0;
    if (start_naming(cursor)) view = NAMING, rf_play_sound(SOUND_CHOOSE);
    else rf_play_sound(SOUND_REFUSED);
  }
  rebuild();
  return 0;
}

/* --- Drawing, as item-sets.c draws: the list of looks, the highlighted one's pieces, the help. --- */

typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h, colour, style;
  s16 text_x, text_y;
  u8 line_height, pad[3];
} rf_rect;

typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h, colour, style;
  s16 text_x, text_y;
  u16 line_height, rows;
  const char *const *names;
  u32 flags;
  u16 bar_x, bar_y, bar_w, bar_h;
  u16 title_x, title_y;
} rf_list;

#define GLYPH 14
#define ADVANCE 7 /* a column: half the glyph, as the game centres text */
#define LINE 16
#define ALPHA 0xff
#define NAMES_STRINGS 3
#define LIST_X 16
#define LIST_W 160
#define HELP_Y(top) ((top) + LINE * (LOOKS + 1) + 0x10 + 4)
#define PIECES_X 180
#define PIECES_W 292
#define PIECES_H (LINE * (PARTS + 1) + 0x10)
#define PART_W (6 * ADVANCE)
#define PIECE_COLUMNS 32

/* Their tops follow the list's (draw). */
static rf_rect help_rect = {LIST_X, 0, LIST_W, LINE * 4 + 0x10, GLYPH, GLYPH, 0, 0, LIST_X + 8, 0,
                            LINE, {0}};
static rf_rect pieces_rect = {PIECES_X, 0, PIECES_W, PIECES_H, GLYPH, GLYPH, 0, 0, PIECES_X + 8, 0,
                              LINE, {0}};

static char shown_names[LOOKS][RF_ITEM_SET_NAME + 8] __attribute__((aligned(4)));
static const char *list_names[LOOKS];
static char pieces_title[RF_ITEM_SET_NAME + 24]; /* ~C05, the name, " ~C03(Worn)", ~C00 */
static char piece[PIECE_COLUMNS * 3 + 16];
static char help[160];

/*
 * The help, with the confirm and back buttons' icons as the disc has them
 * (× and ○, or ○ and × on Japanese discs), filled in by rf_wardrobe_init.
 */
#define CONFIRM_ICON '1'
#define BACK_ICON '0'
static char hints[] = "~B01Wear  ~B02Register\n~B03Delete  ~B07Name";
static char ask_register[] = "Register the armor\nyou wear as this\nlook?\n~B01Yes  ~B00No";
static char ask_replace[] = "Replace this look\nwith the armor\nyou wear?\n~B01Yes  ~B00No";
static char ask_delete[] = "Delete this look?\n\n\n~B01Yes  ~B00No";
static const char empty_look[] = "~C10Empty~C00";
static const char worn_mark[] = "~C03Worn~C00";
static const char title[] = "~C05Wardrobe~C00";
static const char text_format[] = "%s";

static void swap_icons(char *s) {
  for (; *s; s++) {
    if (s[0] != '~' || s[1] != 'B' || s[2] != '0') continue;
    if (s[3] == CONFIRM_ICON) s[3] = BACK_ICON;
    else if (s[3] == BACK_ICON) s[3] = CONFIRM_ICON;
  }
}

/* `s`, cut to `columns` (a UTF-8 character a column), after `p`. */
static char *cut(char *p, const char *s, u32 columns) {
  u32 used = 0;
  for (; *s; s++) {
    if (((u8)*s & 0xc0) != 0x80 && used++ == columns) break;
    *p++ = *s;
  }
  return p;
}

static void print(u8 *printer, u32 x, u32 y, const char *text) {
  rf_call8(rf_print, (u32)printer, x, y, (u32)text_format, (u32)text, 0, 0, 0);
}

static void draw(void) {
  u8 *hud = *rf_town_hud, *printer = *rf_printer;
  if (!hud || !printer) return;
  const u32 on = rf_save_data()->wardrobe_worn;
  for (u32 k = 0; k < LOOKS; k++) {
    *name_of(shown_names[k], k) = 0;
    list_names[k] = shown_names[k];
  }
  const u32 top = *(const u16 *)(rf_box_template + TEMPLATE_TOP);
  pieces_rect.y = (u16)top, pieces_rect.text_y = (s16)(top + 9);
  help_rect.y = (u16)HELP_Y(top), help_rect.text_y = (s16)(HELP_Y(top) + 9);
  rf_list l;
  l.x = LIST_X, l.y = (u16)top, l.w = LIST_W;
  l.h = LINE * (LOOKS + 1) + 0x10;
  l.glyph_w = l.glyph_h = GLYPH;
  l.colour = 5, l.style = 3;
  l.text_x = LIST_X + 8, l.text_y = (s16)(top + 0x19);
  l.line_height = LINE, l.rows = LOOKS;
  l.names = list_names;
  l.flags = 0x8000c040;
  l.bar_x = LIST_X + 6, l.bar_y = (u16)(l.text_y - 2), l.bar_w = LIST_W - 12;
  l.bar_h = LINE + 1;
  l.title_x = LIST_X + 8, l.title_y = (u16)(top + 7);
  rf_call8(rf_box, (u32)hud, (u32)&l, (u32)title, cursor, ALPHA, NAMES_STRINGS, 0, 0);
  for (u32 k = 0; k < LOOKS; k++) {
    const u32 y = (u32)(l.text_y + k * LINE);
    if (none(look_of(k))) print(printer, LIST_X + LIST_W - 8 - 5 * ADVANCE, y, empty_look);
    else if (on == k + 1) print(printer, LIST_X + LIST_W - 8 - 4 * ADVANCE, y, worn_mark);
  }

  /* The highlighted look's pieces, a part a line from the head down; one the hunter's sex can't
   * wear in grey. */
  char *t = name_of(rf_copy(pieces_title, "~C05"), cursor);
  if (on == cursor + 1) t = rf_copy(t, " ~C03(Worn)");
  *rf_copy(t, "~C00") = 0;
  ((void (*)(u8 *, const rf_rect *, const char *, u32))rf_window)(hud, &pieces_rect, pieces_title,
                                                                  ALPHA);
  const u16 *look = look_of(cursor);
  for (u32 line = 0; line < PARTS; line++) {
    const u32 p = shown_parts[line];
    const u32 y = top + 9 + LINE * (1 + line);
    print(printer, PIECES_X + 8, y, part_names[p]);
    char *s = piece;
    if (!look[p]) {
      s = rf_copy(s, "~C10-~C00");
    } else if (look[p] >= part_ids[p]) {
      s = rf_copy(s, "~C10?~C00"); /* not armour: a damaged save */
    } else {
      const char *n = ((const char *(*)(u8 *, u32))name_getter(p))(save, look[p]);
      const int grey = !fits(p, look[p], sex());
      if (grey) s = rf_copy(s, "~C10");
      s = cut(s, n ? n : "?", PIECE_COLUMNS);
      if (grey) s = rf_copy(s, "~C00");
    }
    *s = 0;
    print(printer, PIECES_X + 8 + PART_W, y, piece);
  }

  const char *text = hints;
  if (view == ASK_DELETE) text = ask_delete;
  else if (view == ASK_REGISTER) text = none(look) ? ask_register : ask_replace;
  else if (message) {
    char *p = rf_copy(help, hints);
    *p++ = '\n';
    *rf_copy(p, message) = 0;
    text = help;
  }
  ((void (*)(u8 *, const rf_rect *, const char *, u32))rf_window)(hud, &help_rect, text, ALPHA);
}

static const char label[] = "Wardrobe";

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled) return;
  const u32 row = *(const u16 *)(rf_box_template + TEMPLATE_ROWS) - 1u; /* the last */
  if (m->game == rf_wardrobe_label) {
    const u32 names = m->args[2];
    if ((names != (u32)rf_item_sets_names && names != (u32)rf_item_sets_farm_names) ||
        m->s2 != row) {
      return;
    }
    m->result = (s32)label;
    m->handled = 1;
    return;
  }
  if (m->game != rf_wardrobe_run && m->game != rf_wardrobe_draw) return;
  u8 *q = (u8 *)m->args[0];
  if (q[STATE] != 1 || q[CURSOR] != row) return; /* another row's */
  if (m->game == rf_wardrobe_run) m->result = (s32)run(q, m->args[1] & 0xffff);
  else draw(), m->result = 0;
  m->handled = 1;
}

void rf_wardrobe_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  view = LIST;
  cursor = 0;
  pending = 0;
  leaving = 0;
  message = 0;
  if ((u32)rf_box_confirm == RF_BUTTON_CIRCLE && hints[3] == CONFIRM_ICON) {
    swap_icons(hints), swap_icons(ask_register), swap_icons(ask_replace), swap_icons(ask_delete);
  }
  rf_on(RF_HOOK_MENU, menu);
  if ((u32)rf_wardrobe_pdp_create) rf_on(RF_HOOK_PAD, looks_online);
}
