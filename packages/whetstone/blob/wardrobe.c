/*
 * Wardrobe (box.wardrobe): layered armour. The Item Box's menu gets a
 * Wardrobe row (after Item Sets, or after Sell Item without them) with 32
 * looks, 8 a page (left and right turn them), kept in Whetstone's save data
 * (the first 8 in rf_save_data, the rest in rf_save_more). A look is the armour the hunter
 * wore when it was registered, a piece a part. Wearing one draws the hunter
 * in it while the real armour stays on, with its defense and skills. In the
 * list, the confirm button wears the highlighted look (or takes it off, if
 * it's the one worn), △ registers the armour worn as the look, □ deletes it
 * (each asks first when it would lose a look) and SELECT names it with the
 * game's keyboard, as Item Sets does. R opens the look's dyes: a color for the
 * body and one for the trim of each piece, which dyes.c puts on the hunter as
 * they're picked, and one for the weapon's trim. L opens its pieces on the game's own Change Equipment
 * screen, to change one at a time for any the hunter owns, Blademaster's and
 * Gunner's together. See src/patches/wardrobe.ts, which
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
 * Hide helmet (helmet.c) keeps a hidden helmet hidden under a look with two
 * answers: model()'s for the head, before the getter runs, and has_model()'s,
 * which the hooked getter asks with the copy's stand-in `players`. That one
 * is only good for reaching record n, so helmet.c takes the local hunter's
 * index from the real table, and needs the getter's $s0 (r[0] + 0x30 +
 * n * 0x8C) to be the copy: keep rf_hook14's r[0] so.
 *
 * A look also keeps the weapon held when it was registered, drawn over the
 * weapon held only when both are of the same type (the game takes a weapon's
 * type, and so its motions, from its model). Two getters read the hunter's
 * weapon's model: by player record, (players, n), which every hunter builder
 * asks for the hunter's model cache (+0x534), on rf_hook14 with the armour's;
 * and by equipment slot, (save, slot), which the town's rebuild asks with the
 * character's weapon slot, on rf_hook15, told from the armour's by the slot's
 * address. A third, by kind and id, isn't hooked: it's the weapon preview's
 * (the smithy's and shop's), which shows the weapon it's asked for.
 *
 * The character select screen's hunters are asked for with the first family,
 * a record a save slot, before any save has loaded: each gets the look worn, its
 * weapon and its dyes from their own slot (save-preview.h).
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
#include "dyes.h"
#include "keyboard.h"
#include "net.h"
#include "rf-util.h"
#include "save-preview.h"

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
/* Change Equipment's draw(menu), and the header its grid has (□'s hint), or 0 where they aren't in:
 * favorites.c draws the pieces, so without it a look's aren't changed one at a time. */
extern const u8 rf_wardrobe_change_draw[] __attribute__((weak));
extern const u8 rf_wardrobe_change_header[] __attribute__((weak));
extern const u8 rf_wardrobe_change_sort[] __attribute__((weak)); /* and SELECT's hint, Sort */
/* pages(hud, lower card's slot, 0x100, upper's): how many the cards have. */
extern const u8 rf_wardrobe_change_pages[] __attribute__((weak));
extern const u8 rf_grid_layouts[] __attribute__((weak));
extern const u8 rf_wardrobe_melee[];      /* the weapon tables: a row's first u16 its model */
extern const u8 rf_wardrobe_ranged[];
extern const u8 rf_wardrobe_model_type[]; /* a model's weapon type, a byte each */
extern const u8 rf_wardrobe_melee_name[]; /* name(_, id) of a melee and a ranged weapon */
extern const u8 rf_wardrobe_ranged_name[];

/* The Item Box menu's object (item-sets.c's). */
#define STATE 0x38
/* What Change Equipment's screen draws from. */
#define CARD_PAGE 0x54
#define CARD_WORN 0x4c  /* the upper card's box slot: a pointer, or 0 */
#define CARD_KNOWN 0x61 /* 1: a piece that can be put on, so the card isn't greyed */

#define SOUND_MOVED 25
#define SOUND_CARDS 0x17 /* the cards' page turned */

#define FIRST RF_WARDROBE_LOOKS /* the looks in rf_save_data: the rest are in rf_save_more */
#define LOOKS (FIRST + RF_WARDROBE_MORE)
#define PAGE 8
#define PAGES (LOOKS / PAGE)
#define PARTS RF_WARDROBE_PARTS
#define NAME_CHARS RF_SET_CHARS
#define ROW 40 /* an armour model table's row */
#define CHARACTER_BYTES 0x80
#define SAVED_SEX 0x13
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
static u8 shadow_slot[12] __attribute__((aligned(4)));

/*
 * The weapon: a look's is kept as its kind << 12 | its ID (0 for none), in
 * a look's array after the parts. An equipment slot is 12 bytes: present,
 * kind, the ID (u16), the decorations; a record's weapon slot is at +0x30,
 * the character's at +0x20.
 */
#define WEAPON PARTS
#define LOOK_WORDS (PARTS + 1)
_Static_assert(WEAPON == DYE_WEAPON && LOOK_WORDS == DYE_PIECES, "a look's pieces are the dyes'");
#define CHARACTER_WEAPON 0x20
#define KIND_MELEE 5
#define KIND_RANGED 6
#define MELEE_ROW 24
#define RANGED_ROW 28
#define MELEE_IDS 1150
#define RANGED_IDS 354
#define MODELS 553
#define NO_TYPE 0xff

/* A weapon's model; 0xffff for none. */
static u32 weapon_model(u32 kind, u32 id) {
  if (kind == KIND_MELEE && id < MELEE_IDS) return *(const u16 *)(rf_wardrobe_melee + id * MELEE_ROW);
  if (kind == KIND_RANGED && id < RANGED_IDS)
    return *(const u16 *)(rf_wardrobe_ranged + id * RANGED_ROW);
  return 0xffff;
}

/* A weapon's type, by its model; NO_TYPE for none. */
static u32 weapon_type(u32 kind, u32 id) {
  const u32 model = weapon_model(kind, id);
  return model < MODELS ? rf_wardrobe_model_type[model] : NO_TYPE;
}

/* Whether a look's weapon `w` is drawn over weapon (kind, id): one of the same type. */
static int weapon_fits(u32 w, u32 kind, u32 id) {
  const u32 type = w ? weapon_type(w >> 12, w & 0xfff) : NO_TYPE;
  return type != NO_TYPE && type == weapon_type(kind, id);
}

/* A slot's weapon (kind and ID) to a look's weapon `w`, if it fits; whether it did. */
static int arm(u8 *slot, u32 w) {
  if (!slot[0] || !weapon_fits(w, slot[1], slot[2] | slot[3] << 8)) return 0;
  slot[1] = (u8)(w >> 12);
  slot[2] = (u8)w, slot[3] = (u8)((w & 0xfff) >> 8);
  return 1;
}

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

/* Look k's parts, weapon and name in the save. */
static u16 *look_of(u32 k) {
  return k < FIRST ? rf_save_data()->wardrobe_looks[k] : rf_save_more()->wardrobe_looks[k - FIRST];
}
static u16 *weapon_of(u32 k) {
  return k < FIRST ? &rf_save_data()->wardrobe_weapons[k]
                   : &rf_save_more()->wardrobe_weapons[k - FIRST];
}
static char *look_name(u32 k) {
  return k < FIRST ? rf_save_data()->wardrobe_names[k] : rf_save_more()->wardrobe_names[k - FIRST];
}

/* Look k's dye for a part, or its weapon. */
static u8 *dye_of(u32 k, u32 p) {
  struct rf_save_more *m = rf_save_more();
  return p == WEAPON ? &m->wardrobe_weapon_dyes[k] : &m->wardrobe_dyes[k][p];
}
static void undye(u32 k) {
  for (u32 p = 0; p < LOOK_WORDS; p++) *dye_of(k, p) = 0;
}

/* Look k, its parts then its weapon, into `out`. */
static const u16 *look_at(u32 k, u16 *out) {
  for (u32 p = 0; p < PARTS; p++) out[p] = look_of(k)[p];
  out[WEAPON] = *weapon_of(k);
  return out;
}

/* The number of the look worn in Whetstone's data `d` (0: none kept), or LOOKS for none. */
static u32 worn_in(const struct rf_save_data *d) {
  return d && d->wardrobe_worn && d->wardrobe_worn <= LOOKS ? d->wardrobe_worn - 1u : LOOKS;
}

static u32 worn_look(void) { return worn_in(rf_save_data()); }

/*
 * The look worn in the save at `s`, one of the character select screen's
 * (rf_save_preview), into `out`, and its dyes into `dyes`; 0 for none.
 */
static const u16 *previewed(const u8 *s, u16 *out, u8 *dyes) {
  const struct rf_save_data *d = rf_preview_data(s);
  const struct rf_save_more *more = rf_preview_more(s);
  const u32 k = worn_in(d);
  if (k == LOOKS || (k >= FIRST && !more)) return 0;
  const u16 *look = k < FIRST ? d->wardrobe_looks[k] : more->wardrobe_looks[k - FIRST];
  for (u32 p = 0; p < PARTS; p++) out[p] = look[p];
  out[WEAPON] = k < FIRST ? d->wardrobe_weapons[k] : more->wardrobe_weapons[k - FIRST];
  for (u32 p = 0; p < LOOK_WORDS; p++)
    dyes[p] = !more ? 0 : p == WEAPON ? more->wardrobe_weapon_dyes[k] : more->wardrobe_dyes[k][p];
  return out;
}

/* The look worn (its parts, then its weapon), or 0. */
static const u16 *worn(void) {
  static u16 look[LOOK_WORDS];
  const u32 k = worn_look();
  return k < LOOKS ? look_at(k, look) : 0;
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
#define ID_BITS 9
#define LOOK_BIT 47
/* The net manager's lists (the hall's members, a second list, the quest's), 4 members of 0xC8. */
static const u16 member_lists[] = NET_MEMBER_LISTS;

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
 * the features' shared socket (net-share.c), in the hall's ad hoc group beside the
 * game's sockets (online play is Whetstone's only, so every peer has it):
 * NET_PORT_SHARED, broadcast, the record's hunter ID, the look as `stamp`
 * packs it and its weapon (which the spare bytes have no room for), when the look changes and every SAY_EVERY frames for anyone who
 * joined since. Each look heard is kept by hunter ID and wins over the
 * member lists. A change has the hall respawn that hunter with the lobby's
 * spawn request (which takes an existing unit away first), so their model
 * loads again; a quest builds its hunters from the same looks.
 * src/patches/wardrobe.ts gives these when online play is on, or 0.
 */
extern const u8 rf_wardrobe_sync_on[] __attribute__((weak)); /* 0: no looks said or heard */
extern u8 *const rf_wardrobe_units[]; /* the unit manager's global */
extern const u8 rf_wardrobe_lobby_draw[]; /* the lobby hunter class's draw, in its vtable (+0xC) */

#define LOOK_BYTES (2 * SPARE_BYTES)
#define HEARD 8 /* hunters' looks kept: three others at a time, and some who left */

static struct {
  u8 id[PLAYER_ID_BYTES];
  u8 bits[LOOK_BYTES];
  u16 weapon; /* the look's weapon, as kept in the save */
  u8 dyes[LOOK_WORDS];
  u8 used;
  u8 redraw; /* changed: their hunter waits to be respawned */
  u32 at;    /* the frame it was last heard, to forget the oldest when full */
} heard[HEARD];

static int same_id(const u8 *a, const u8 *b) { return rf_same(a, b, PLAYER_ID_BYTES); }

/* A look's 6 bytes (as `stamp` packs them) unpacked; 0 if they say there's none. */
static int unpack(const u8 *bits, u16 *look) {
  if (!(bits[LOOK_BIT / 8] >> LOOK_BIT % 8 & 1)) return 0;
  look[WEAPON] = 0; /* not in the spare bytes: said (below) */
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
    for (u32 m = 0; m < NET_MEMBERS; m++) {
      u8 *member = net + member_lists[l] + m * NET_MEMBER_BYTES;
      u32 mac = 0; /* a member there at all */
      for (u32 b = 0; b < 6; b++) mac |= member[b];
      if (mac && same_id(member + NET_MEMBER_RECORD + PLAYER_ID, id)) return member + NET_MEMBER_RECORD;
    }
  }
  return 0;
}

/* Another hunter's look: the one they last said, else their member's; 0 if there's none. */
static int their_look(u8 *record, u16 *look) {
  u32 known = 0;
  for (u32 k = 0; k < PLAYER_ID_BYTES; k++) known |= record[PLAYER_ID + k];
  if (!known) return 0;
  for (u32 h = 0; h < HEARD; h++) {
    if (!heard[h].used || !same_id(heard[h].id, record + PLAYER_ID)) continue;
    if (!unpack(heard[h].bits, look)) return 0;
    look[WEAPON] = heard[h].weapon;
    return 1;
  }
  u8 *sent = member_record(record + PLAYER_ID);
  return sent && unstamp(sent, look);
}

/* A look's byte k, all bits 0 when it says there's none: one way to say none. */
static u8 worn_bits(const u8 *bits, u32 k) {
  return bits[LOOK_BIT / 8] >> LOOK_BIT % 8 & 1 ? bits[k] : 0;
}

/* Whether two looks have the same armor, as packed. */
static int same_armor(const u8 *a, const u8 *b) {
  for (u32 k = 0; k < LOOK_BYTES; k++)
    if (worn_bits(a, k) != worn_bits(b, k)) return 0;
  return 1;
}

/*
 * The dyes hunter `record` last said their look has, or 0. While the socket is
 * closed (between a hall and its quest) the look comes from the member lists:
 * it keeps the dyes if it's still the one they were said for.
 */
static const u8 *their_dyes(const u8 *record) {
  for (u32 h = 0; h < HEARD; h++) {
    if (!same_id(heard[h].id, record + PLAYER_ID)) continue;
    if (heard[h].used) return heard[h].dyes;
    u8 *sent = member_record(record + PLAYER_ID);
    u8 bits[LOOK_BYTES];
    for (u32 k = 0; sent && k < LOOK_BYTES; k++) bits[k] = *spare(sent, k);
    return sent && same_armor(bits, heard[h].bits) ? heard[h].dyes : 0;
  }
  return 0;
}

/* The model of the weapon in an equipment slot, under a look's weapon `w` if that fits it; 0xffff for none. */
static u32 armed_model(const u8 *slot, u32 w) {
  u32 kind = slot[1], id = slot[2] | slot[3] << 8;
  if (!slot[0]) return 0xffff;
  if (weapon_fits(w, kind, id)) kind = w >> 12, id = w & 0xfff;
  return weapon_model(kind, id);
}

/*
 * What dyes.c asks: part p of hunter n (or the weapon), and which model it's drawn with. A
 * piece the look leaves as it is, or that doesn't fit, is the real one, dyed
 * all the same: the dyes are the look's, over whatever shows. The local
 * hunter is built from the record or from the save (rf_hook14, rf_hook15).
 */
int rf_wardrobe_dyed(u32 n, u32 p, struct dyed_piece *out) {
  const u8 *players = *rf_wardrobe_players;
  if (!players) return 0;
  const u8 *record = players + PLAYERS_FIRST + n * PLAYER_BYTES;
  const u8 *preview = rf_save_preview(n);
  const int own = !preview && n == players[SAVE_HUNTER];
  u16 theirs[LOOK_WORDS];
  const u16 *look;
  u32 dye;
  if (preview) {
    u8 dyes[LOOK_WORDS];
    look = previewed(preview, theirs, dyes);
    if (!look) return 0;
    dye = dyes[p];
  } else if (own) {
    look = worn();
    if (!look) return 0;
    dye = *dye_of(worn_look(), p);
  } else {
    const u8 *dyes = their_dyes(record); /* first: most hunters have none */
    if (!dyes || !dyes[p] || !their_look((u8 *)record, theirs)) return 0;
    look = theirs;
    dye = dyes[p];
  }
  if (!(out->dye = dye_known(dye))) return 0;
  const u8 *character = players + SAVE_FILE;
  if (p == WEAPON) {
    out->sex = 0;
    out->models[0] = armed_model(record + PLAYER_EQUIPMENT, look[WEAPON]);
    out->models[1] = own ? armed_model(character + CHARACTER_WEAPON, look[WEAPON]) : out->models[0];
    return 1;
  }
  const u16 real[2] = {*(const u16 *)(record + record_id[p]), *(const u16 *)(character + saved_id[p])};
  out->sex = own ? character[SAVED_SEX] != 0 : record[PLAYER_SEX] != 0;
  for (u32 k = 0; k < 2; k++) {
    const u32 id = fits(p, look[p], out->sex) ? look[p] : real[own ? k : 0];
    out->models[k] = fits(p, id, out->sex) ? *(const u16 *)(table(p) + id * ROW + out->sex * 2) : 0xffff;
  }
  return 1;
}

/* A dye's swatch: a piece takes its own shades of it. */
static const u32 dye_rgb[DYE_COUNT] = {0x3a3630, 0xb3392f, 0xb9672a, 0xb8962f, 0x5d8a3a, 0x2f8a86,
                                       0x3d6cb4, 0x7a55ad, 0xb8557f, 0xdcdad3, 0x1c1b20};

/* What photo mode's gear card lists (photo-card.c). */
void rf_wardrobe_shown(u32 p, u32 real, u32 sex, struct shown_piece *out) {
  out->id = real;
  out->colors[0] = out->colors[1] = 0;
  const u16 *look = worn();
  if (!look) return;
  if (p == WEAPON ? weapon_fits(look[p], real >> 12, real & 0xfff) : fits(p, look[p], sex)) out->id = look[p];
  const u32 dye = dye_known(*dye_of(worn_look(), p));
  if (DYE_BODY(dye)) out->colors[0] = dye_rgb[DYE_BODY(dye)];
  if (DYE_TRIM(dye)) out->colors[1] = dye_rgb[DYE_TRIM(dye)];
}

/*
 * The village's ghosts: village-ghosts.c sends the equipment of the local
 * hunter's record (its weapon and five armour slots, 12 bytes each from the
 * weapon, as the record has them) to the others, who draw the ghosts nearest
 * them in it (ghost-gear.c). `gear` is that copy, here dressed in the look
 * worn: the worn pieces go in their slots (a slot with nothing in it gets
 * the piece's kind, in the order the ghosts' gear reads them: chest, arms,
 * waist, legs, head). Pieces that don't fit `sex`, and a weapon of another
 * type, stay as they were. The look's dyes go where the slot's first
 * decoration is, which a ghost has no use for: the dye byte, then DYED, which no
 * decoration's ID reaches. A disc before them reads neither.
 */
/*
 * The dyes the village is told, and the pieces everyone online is: the
 * look's once nothing has been picked for SETTLE frames. Every new one is a
 * piece the others read from the disc, and a hunter a hall builds again, so one
 * stepping through ten would have them all do it ten times.
 */
#define SETTLE 45
static u8 told_dyes[LOOK_WORDS], last_dyes[LOOK_WORDS];
static u16 told_pieces[LOOK_WORDS], last_pieces[LOOK_WORDS];
static u32 told_look = LOOKS, settled;
static int empty(u32 k);
/* The look worn, or the one told if its last piece has just been taken off (pick): that settles too. */
static u32 told_of(void) {
  const u32 k = worn_look();
  return k == LOOKS && told_look != LOOKS && empty(told_look) ? told_look : k;
}

static void settle(void) {
  const u32 k = told_of();
  if (k == LOOKS) {
    told_look = LOOKS;
    return;
  }
  u16 look[LOOK_WORDS];
  look_at(k, look);
  if (settled < SETTLE) settled++;
  for (u32 p = 0; p < LOOK_WORDS; p++) {
    const u8 dye = *dye_of(k, p);
    if (last_pieces[p] != look[p] || last_dyes[p] != dye) settled = 0;
    last_pieces[p] = look[p];
    last_dyes[p] = dye;
  }
  if (told_look == k && settled < SETTLE) return;
  told_look = k;
  if (worn_look() == LOOKS) told_look = LOOKS; /* emptied, and left so */
  for (u32 p = 0; p < LOOK_WORDS; p++) told_pieces[p] = look[p], told_dyes[p] = last_dyes[p];
}

/* The look worn as the others are told it, or 0. */
static const u16 *told(void) {
  return told_look != LOOKS && told_look == told_of() ? told_pieces : worn();
}

static void dress_dye(u8 *slot, u32 dye) {
  if (dye_known(dye)) slot[DYE_SLOT] = (u8)dye_known(dye), slot[DYE_SLOT + 1] = DYED;
}
static const u8 part_kinds[PARTS] = {3, 4, 0, 1, 2};
void rf_wardrobe_dress(u8 *gear, u32 sex) {
  const u16 *look = told();
  if (!look) return;
  const int settled_on = told_look == told_of();
  for (u32 p = 0; p < PARTS; p++) {
    u8 *slot = gear + (record_id[p] - 2 - PLAYER_EQUIPMENT);
    if (fits(p, look[p], sex)) {
      if (!slot[0]) {
        slot[0] = 1;
        slot[1] = part_kinds[p];
      }
      *(u16 *)(slot + 2) = look[p];
    }
    dress_dye(slot, settled_on ? told_dyes[p] : *dye_of(worn_look(), p));
  }
  arm(gear, look[WEAPON]); /* gear starts at the weapon */
  dress_dye(gear, settled_on ? told_dyes[WEAPON] : *dye_of(worn_look(), WEAPON));
}

/* model(), has_model(players, n, part), the row byte getter and the weapon's model(players, n): $a0
 * players, $a1 n. */
void rf_hook14(u32 *r) {
  u8 *players = *rf_wardrobe_players;
  if (!players || (u8 *)r[0] != players) return;
  const u32 n = r[1] & 0xff;
  u8 *record = players + PLAYERS_FIRST + n * PLAYER_BYTES;
  u16 theirs[LOOK_WORDS];
  u8 dyes[LOOK_WORDS];
  const u8 *preview = rf_save_preview(n);
  const u16 *look = preview                    ? previewed(preview, theirs, dyes)
                    : n == players[SAVE_HUNTER] ? worn()
                    : their_look(record, theirs) ? theirs
                                                 : 0;
  if (!look) return;
  const u32 *from = (const u32 *)record;
  u32 *to = (u32 *)shadow_record;
  for (u32 k = 0; k < PLAYER_BYTES / 4; k++) to[k] = from[k];
  layer(shadow_record, record_id, shadow_record[PLAYER_SEX], look);
  arm(shadow_record + PLAYER_EQUIPMENT, look[WEAPON]);
  r[0] = (u32)shadow_record - PLAYERS_FIRST - n * PLAYER_BYTES;
}

/*
 * saved_model(), saved has_model(save, part) and its row byte getter: $a0 the
 * save; and the weapon's model by slot (save, slot), only for the character's
 * weapon slot.
 */
void rf_hook15(u32 *r) {
  u8 *save = *rf_wardrobe_players;
  if (!save || (u8 *)r[0] != save) return;
  const u16 *look = worn();
  if (r[1] == (u32)(save + SAVE_FILE + CHARACTER_WEAPON)) {
    const u32 *from = (const u32 *)r[1];
    u32 *to = (u32 *)shadow_slot;
    for (u32 k = 0; k < sizeof shadow_slot / 4; k++) to[k] = from[k];
    if (look && arm(shadow_slot, look[WEAPON])) r[1] = (u32)shadow_slot;
    return;
  }
  if (!save[SAVE_HUNTER]) stamp(save + PLAYERS_FIRST, look, save[SAVE_FILE + SAVED_SEX]);
  if (!look) return;
  const u32 *from = (const u32 *)(save + SAVE_FILE);
  u32 *to = (u32 *)shadow_character;
  for (u32 k = 0; k < CHARACTER_BYTES / 4; k++) to[k] = from[k];
  layer(shadow_character, saved_id, shadow_character[SAVED_SEX], look);
  r[0] = (u32)shadow_character - SAVE_FILE;
}

/* --- Saying the look, and hearing the others'. --- */

#define LOOK_MAGIC 0x31445257 /* 'WRD1' */
#define SAY_EVERY 60        /* frames (30 a second) between sayings of an unchanged look: 2 s */

struct look_packet {
  u32 magic;
  u8 id[PLAYER_ID_BYTES];
  u8 bits[LOOK_BYTES];
  u16 weapon; /* the look's weapon (0 none); 0 from discs before it, where this was padding */
};

/*
 * The look's dyes, in a packet of their own beside the look's: discs before
 * them take a look only at its own size. Said with every look worn.
 */
#define DYES_MAGIC 0x32445257 /* 'WRD2' */
struct dyes_packet {
  u32 magic;
  u8 id[PLAYER_ID_BYTES];
  u8 dyes[LOOK_WORDS]; /* the weapon's 0 from discs before it, where this was padding */
  u8 pad[2];
};
_Static_assert(sizeof(struct dyes_packet) == 20, "other hunters' discs take WRD2 at this size");

static u32 seen; /* rf_net_ready's */
static u32 look_frames;
static u8 said[LOOK_BYTES];
static u16 said_weapon;
static u8 said_dyes[LOOK_WORDS];
static u8 said_any;

static u8 *unit(u32 n) {
  u8 *units = *rf_wardrobe_units;
  return units && n < PLAYERS_COUNT ? ((u8 **)(units + UNITS_SLOTS))[n] : 0;
}

/* A town or hall hunter: its class is the lobby's (a quest's hunters are another). */
static int in_lobby(const u8 *u) {
  return u && *(const u32 *)u == (u32)rf_wardrobe_lobby_draw - LOBBY_CLASS_DRAW;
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
  const u32 own = players[SAVE_HUNTER];
  const u8 *me = unit(own);
  for (u32 h = 0; h < HEARD; h++) {
    if (!heard[h].redraw) continue;
    if (me && !in_lobby(me)) {
      heard[h].redraw = 0; /* a quest */
      continue;
    }
    u32 wait = !me;
    for (u32 n = 0; me && n < PLAYERS_COUNT; n++) {
      u8 *record = players + PLAYERS_FIRST + n * PLAYER_BYTES;
      if (n == own || !same_id(record + PLAYER_ID, heard[h].id)) continue;
      if (!in_lobby(unit(n))) {
        wait = 1;
        continue;
      }
      if (!queue || *(u32 *)(queue + LOBBY_QUEUE_TYPE)) return; /* the queue is busy: next frame */
      for (u32 b = LOBBY_RECORD_FROM; b < LOBBY_RECORD_TO; b += 4)
        *(u32 *)(queue + LOBBY_QUEUE_RECORD + b - LOBBY_RECORD_FROM) = *(const u32 *)(record + b);
      *(u32 *)(queue + LOBBY_QUEUE_PLAYER) = n;
      *(u32 *)(queue + LOBBY_QUEUE_STATE) = 0;
      *(u32 *)(queue + LOBBY_QUEUE_TYPE) = LOBBY_SPAWN;
    }
    if (!wait) heard[h].redraw = 0;
  }
}

/* The local hunter's look, said when it changes and every SAY_EVERY frames. */
static void say_look(u8 *players, const u8 *own) {
  static struct look_packet out;
  static u8 record[PLAYER_BYTES]; /* static: the pad hook runs on the game's stack */
  const u16 *look = told();
  stamp(record, look, players[SAVE_FILE + SAVED_SEX]);
  u32 changed = !said_any;
  out.magic = LOOK_MAGIC;
  for (u32 k = 0; k < PLAYER_ID_BYTES; k++) out.id[k] = own[PLAYER_ID + k];
  for (u32 k = 0; k < LOOK_BYTES; k++) {
    out.bits[k] = *spare(record, k);
    changed |= out.bits[k] != said[k];
  }
  out.weapon = look ? look[WEAPON] : 0;
  changed |= out.weapon != said_weapon;
  static struct dyes_packet dyes;
  for (u32 p = 0; p < LOOK_WORDS; p++) {
    dyes.dyes[p] = look ? *dye_of(told_of(), p) : 0;
    changed |= dyes.dyes[p] != said_dyes[p];
  }
  if (!changed && look_frames % SAY_EVERY) return;
  static const u8 everyone[6] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
  rf_net_send(rf_net_sock, everyone, NET_PORT_SHARED, &out, sizeof out);
  if (look) {
    dyes.magic = DYES_MAGIC;
    for (u32 k = 0; k < PLAYER_ID_BYTES; k++) dyes.id[k] = out.id[k];
    rf_net_send(rf_net_sock, everyone, NET_PORT_SHARED, &dyes, sizeof dyes);
  }
  for (u32 p = 0; p < LOOK_WORDS; p++) said_dyes[p] = dyes.dyes[p];
  for (u32 k = 0; k < LOOK_BYTES; k++) said[k] = out.bits[k];
  said_weapon = out.weapon;
  said_any = 1;
}

/* A look heard: kept by hunter ID (the oldest forgotten when full), marked to redraw if it changed. */
static void hear(const struct look_packet *in) {
  u32 slot = HEARD;
  for (u32 h = 0; h < HEARD && slot == HEARD; h++)
    if (same_id(heard[h].id, in->id)) slot = h;
  if (slot == HEARD) {
    /* One not in use, the longest unheard of those: it may have the dyes of a hunter who's back soon. */
    slot = 0;
    for (u32 h = 1; h < HEARD; h++) {
      if (heard[h].used != heard[slot].used ? !heard[h].used : heard[h].at < heard[slot].at) slot = h;
    }
  }
  /* What they're drawn in now: the look last heard, or the one they joined with. */
  u8 was[LOOK_BYTES] = {0};
  u32 was_weapon = 0; /* a member's record doesn't carry one */
  if (heard[slot].used && same_id(heard[slot].id, in->id)) {
    for (u32 k = 0; k < LOOK_BYTES; k++) was[k] = heard[slot].bits[k];
    was_weapon = worn_bits(was, LOOK_BIT / 8) ? heard[slot].weapon : 0;
  } else {
    u8 *sent = member_record(in->id);
    for (u32 k = 0; sent && k < LOOK_BYTES; k++) was[k] = *spare(sent, k);
  }
  u32 same = 1;
  for (u32 k = 0; k < LOOK_BYTES; k++) same &= worn_bits(was, k) == worn_bits(in->bits, k);
  same &= was_weapon == (worn_bits(in->bits, LOOK_BIT / 8) ? in->weapon : 0u);
  heard[slot].at = look_frames;
  const int known = heard[slot].used && same_id(heard[slot].id, in->id);
  if (same && known) return;
  /* The last look's dyes aren't this one's: its own come in the next packet, or with the next repeat. */
  const int kept = same_id(heard[slot].id, in->id) && same_armor(heard[slot].bits, in->bits);
  for (u32 p = 0; !kept && p < LOOK_WORDS; p++) heard[slot].dyes[p] = 0;
  for (u32 k = 0; k < PLAYER_ID_BYTES; k++) heard[slot].id[k] = in->id[k];
  for (u32 k = 0; k < LOOK_BYTES; k++) heard[slot].bits[k] = in->bits[k];
  heard[slot].weapon = in->weapon;
  heard[slot].used = 1;
  heard[slot].redraw = !same;
}

/* A look's dyes heard: dyes.c puts them on, with nobody respawned. One whose look wasn't heard is said again. */
static void hear_dyes(const struct dyes_packet *in) {
  for (u32 h = 0; h < HEARD; h++) {
    if (!heard[h].used || !same_id(heard[h].id, in->id)) continue;
    for (u32 p = 0; p < LOOK_WORDS; p++) heard[h].dyes[p] = in->dyes[p];
  }
}

static void looks_online(u8 *ctrl) {
  (void)ctrl;
  u8 *players = *rf_wardrobe_players;
  const u32 ready = players && rf_net_up() ? rf_net_ready(&seen) : 0;
  if (ready != 1) said_any = 0; /* off line, or a new socket: said again */
  if (!ready) {
    for (u32 h = 0; h < HEARD; h++) heard[h].used = heard[h].redraw = 0;
    return;
  }
  look_frames++;
  const u8 *own = players + PLAYERS_FIRST + players[SAVE_HUNTER] * PLAYER_BYTES;
  u32 known = 0;
  for (u32 k = 0; k < PLAYER_ID_BYTES; k++) known |= own[PLAYER_ID + k];
  if (known) say_look(players, own);
  for (const struct rf_net_packet *p = rf_net_next(0); p; p = rf_net_next(p)) {
    const struct look_packet *in = (const struct look_packet *)p->data;
    if (p->length == sizeof *in && in->magic == LOOK_MAGIC && !same_id(in->id, own + PLAYER_ID)) hear(in);
    const struct dyes_packet *dyes = (const struct dyes_packet *)p->data;
    if (p->length == sizeof *dyes && dyes->magic == DYES_MAGIC) hear_dyes(dyes);
  }
  redraw(players);
}

/* --- The Wardrobe row. --- */

enum { LIST, ASK_REGISTER, ASK_DELETE, NAMING, DYEING, PICKING };

static u8 *save;
static u32 view;
static u32 cursor;
static u8 pending; /* the hunter waits to be rebuilt */
static u8 leaving; /* back was pressed: the row closes once the rebuild is queued */
static const char *message;
static char message_line[RF_ITEM_SET_NAME + 40];
static u16 keyboard_title[32];
static u16 keyboard_text[NAME_CHARS + 1];
static u16 keyboard_out[NAME_CHARS + 1];

static u32 sex(void) { return save[SAVE_FILE + SAVED_SEX] ? 1 : 0; }

/* Whether a look (its parts, then its weapon) has nothing in it. */
static int none(const u16 *look) {
  for (u32 p = 0; p < LOOK_WORDS; p++)
    if (look[p]) return 0;
  return 1;
}

static int empty(u32 k) {
  u16 look[LOOK_WORDS];
  return none(look_at(k, look));
}

/* The equipment worn, as a look (0 for a part with nothing on, or no weapon held). */
static void wearing(u16 *out) {
  const u8 *c = save + SAVE_FILE;
  for (u32 p = 0; p < PARTS; p++)
    out[p] = c[saved_id[p] - 2] ? *(const u16 *)(c + saved_id[p]) : 0;
  const u8 *w = c + CHARACTER_WEAPON;
  out[WEAPON] = w[0] && (w[1] == KIND_MELEE || w[1] == KIND_RANGED)
                    ? (u16)(w[1] << 12 | ((w[2] | w[3] << 8) & 0xfff))
                    : 0;
}

static int nothing_worn(void) {
  u16 look[LOOK_WORDS];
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
  for (u32 k = 0; k < LOBBY_QUEUE_SLOTS; k++) {
    if (*(const u32 *)(queue + k * LOBBY_QUEUE_BYTES)) continue;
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
  u16 look[LOOK_WORDS];
  wearing(look);
  for (u32 p = 0; p < PARTS; p++) look_of(k)[p] = look[p];
  *weapon_of(k) = look[WEAPON];
  undye(k);
  told_look = LOOKS; /* with the new armor, not after it */
  if (rf_save_data()->wardrobe_worn == k + 1) pending = 1;
  say(k, "~C03", "Registered.");
  rf_play_sound(SOUND_MOVED);
}

static void delete_look(u32 k) {
  struct rf_save_data *d = rf_save_data();
  for (u32 p = 0; p < PARTS; p++) look_of(k)[p] = 0;
  *weapon_of(k) = 0;
  undye(k);
  say(k, "~C03", "Deleted.");
  look_name(k)[0] = 0;
  told_look = LOOKS;
  if (d->wardrobe_worn == k + 1) d->wardrobe_worn = 0, pending = 1;
  rf_play_sound(SOUND_MOVED);
}

static int start_naming(u32 k) {
  char heading[RF_ITEM_SET_NAME + 24];
  *name_of(rf_copy(heading, look_name(k)[0] ? "Rename " : "Name "), k) = 0;
  to_ucs2(keyboard_title, heading, sizeof keyboard_title / 2 - 1);
  to_ucs2(keyboard_text, look_name(k), NAME_CHARS);
  return keyboard_open(keyboard_title, keyboard_text, keyboard_out, NAME_CHARS);
}

static void naming(void) {
  if (keyboard_up()) return;
  view = LIST;
  if (!keyboard_changed()) return;
  name_from_ucs2(look_name(cursor), RF_ITEM_SET_NAME, keyboard_out, NAME_CHARS, 0);
  say(cursor, "~C03", "Named.");
  rf_play_sound(SOUND_MOVED);
}

static const char *const nothing_on = "~C02Nothing is worn.~C00";

static void refuse(const char *why) {
  message = why;
  rf_play_sound(SOUND_REFUSED);
}

static u32 no; /* its answers' cursor, when confirm opened it: on No */
/* Confirm registers only into an empty look; △ and □ open the others, answered by the buttons themselves. */
static int by_confirm(void) { return view == ASK_REGISTER && empty(cursor); }
static void ask(u32 what) {
  view = what;
  no = 1;
  message = 0;
  rf_play_sound(SOUND_CHOOSE);
}

/*
 * The dyes of the look worn: a row for everything at once, then the weapon's and one a piece,
 * each with its body's dye and its trim's. A weapon has only the trim's: its body keeps
 * its own colors. Opening them wears the look, so what's picked shows on the hunter, who
 * L and R turn.
 */
#define DYE_ROWS (LOOK_WORDS + 1)
/* The parts in the order they're listed: the weapon, then from the head down. */
static const u8 picked_parts[LOOK_WORDS] = {WEAPON, 1, 2, 3, 4, 0};
#define TURN 0x2000 /* an eighth */
static u32 dye_row, dye_side; /* side 0 the body, 1 the trim */
static u16 heading;           /* the hunter's, before L and R turned them: the game turns them to it over a few frames */
static u8 turned;

static const char *const dye_names[DYE_COUNT] = {"Original", "Red",    "Orange", "Yellow", "Green", "Teal",
                                                 "Blue",     "Purple", "Pink",   "White",  "Black"};

static u8 *own_unit(void) { return (u32)rf_wardrobe_sync_on ? unit(save[SAVE_HUNTER]) : 0; }

static int weapon_row(u32 row) { return row && picked_parts[row - 1] == WEAPON; }
/* The side picked on the row picked: a weapon's is its trim, and the next row's is again what it was. */
static u32 side_picked(void) { return weapon_row(dye_row) ? 1 : dye_side; }

static u32 side_of(u32 dye, u32 side) { return side ? DYE_TRIM(dye) : DYE_BODY(dye); }

/* A row's dye on a side, or DYE_COUNT where the first row's pieces differ. */
static u32 dye_at(u32 row, u32 side) {
  if (row) return side_of(dye_known(*dye_of(cursor, picked_parts[row - 1])), side);
  const u32 first = side_of(dye_known(*dye_of(cursor, 0)), side);
  for (u32 p = 1; p < (side ? LOOK_WORDS : PARTS); p++)
    if (side_of(dye_known(*dye_of(cursor, p)), side) != first) return DYE_COUNT;
  return first;
}

static void set_dye(u32 dye) {
  const u32 side = side_picked();
  for (u32 row = dye_row ? dye_row : 1; row < (dye_row ? dye_row + 1 : DYE_ROWS); row++) {
    u8 *at = dye_of(cursor, picked_parts[row - 1]);
    const u32 is = dye_known(*at);
    if (!weapon_row(row)) *at = (u8)(side ? DYE_BODY(is) | dye << 4 : (is & 0xf0) | dye);
    else if (side) *at = (u8)(dye << 4);
  }
  rf_play_sound(SOUND_MOVED);
}

static void open_dyes(void) {
  const struct rf_save_data *d = rf_save_data();
  if (d->wardrobe_worn != cursor + 1) wear(cursor);
  else rf_play_sound(SOUND_CHOOSE);
  view = DYEING;
  message = 0;
  turned = 0;
}

static void dyeing(u32 b, u32 confirm, u32 back) {
  u8 *me = own_unit();
  if (b & back) {
    if (turned && me) *(u16 *)(me + HUNTER_HEADING) = heading;
    view = LIST;
    rf_play_sound(SOUND_BACK);
  } else if (b & (RF_BUTTON_UP | RF_BUTTON_DOWN)) {
    dye_row = (dye_row + (b & RF_BUTTON_UP ? DYE_ROWS - 1 : 1)) % DYE_ROWS;
    rf_play_sound(SOUND_MOVE);
  } else if (b & (RF_BUTTON_LEFT | RF_BUTTON_RIGHT)) {
    if (weapon_row(dye_row)) return;
    dye_side ^= 1;
    rf_play_sound(SOUND_MOVE);
  } else if (b & (confirm | RF_BUTTON_SQUARE)) {
    /* Pieces that differ all take what's picked, from Original on. */
    const u32 is = dye_at(dye_row, side_picked());
    const u32 by = b & confirm ? 1 : DYE_COUNT - 1;
    set_dye(is == DYE_COUNT ? 0 : (is + by) % DYE_COUNT);
  } else if (b & RF_BUTTON_TRIANGLE) {
    set_dye(0);
  } else if (b & (RF_BUTTON_L | RF_BUTTON_R) && me) {
    u16 *at = (u16 *)(me + HUNTER_HEADING);
    if (!turned) heading = *at;
    turned = 1;
    *at += b & RF_BUTTON_L ? (u32)-TURN : TURN;
  }
}

/*
 * A look's pieces, changed one at a time on the game's Change Equipment
 * screen, whose draw this calls with the menu set as its own run would set
 * it. The grid has every piece of armor in the box with a model for the
 * hunter's sex, of either class: the game never lets a Blademaster's and a
 * Gunner's be worn together, so a look registered from what's worn is all of
 * one, but its getters draw any mix. As there, the pieces the look has are
 * marked worn, the confirm button puts a piece on and takes a worn one off
 * (that part is the real armour again), and the cards show the part's piece
 * now and the one under the cursor. SELECT shows one part's only.
 * The weapon is one more part, WEAPON: the grid has those of the held one's
 * type, the only ones a look can draw, and the look's own whatever its type, to
 * be taken off (and put back on, as armor can be, while the grid stays as it
 * was listed). □ takes off what the look has on the cursor's part, which may be
 * in no slot: improved since, or sold.
 */
#define ALL_PARTS 0 /* `shown`: every part's, or picked_parts[shown - 1]'s */
#define SHOWN (LOOK_WORDS + 1)
#define NO_SLOT 0xffff
static u16 picks[EQUIPMENT_SLOTS]; /* the box slots shown */
static u16 picks_worn[EQUIPPED_PIECES];
static struct rf_box_view picks_view = {picks, 0, 0, picks_worn, 0};
static u8 gone[EQUIPMENT_BYTES] __attribute__((aligned(4))); /* a box slot for a look's piece that's in none */
static u32 buttons_held;
static u32 card_pages;
static u8 shown, choosing, choice; /* SELECT's list: open, and its cursor */
static const char *const show_names[SHOWN] = {"All", "Weapon", "Head", "Chest", "Arms", "Waist", "Legs"};

static int can_pick(void) { return (u32)rf_wardrobe_change_draw != 0; }

static u8 *box_slot(u32 slot) { return save + SAVE_EQUIPMENT + slot * EQUIPMENT_BYTES; }

/* A box slot's piece as a look keeps it: armor's ID, or a weapon's with its kind. */
static u16 piece_word(const u8 *piece) {
  const u32 id = *(const u16 *)(piece + 2);
  return (u16)(piece[1] >= KIND_MELEE ? piece[1] << 12 | (id & 0xfff) : id);
}

/* Part p (or WEAPON) of look k in the save. */
static u16 *word_of(u32 k, u32 p) { return p == WEAPON ? weapon_of(k) : look_of(k) + p; }

/* Whether a look's weapon `w` is drawn over the one held. */
static int fits_held(u32 w) {
  const u8 *held = save + SAVE_FILE + CHARACTER_WEAPON;
  return held[0] && weapon_fits(w, held[1], held[2] | held[3] << 8);
}

/* The part a box slot's piece goes on, WEAPON for a weapon; NO_PART if it's armor the hunter's sex can't wear, or nothing. */
#define NO_PART LOOK_WORDS
static u32 part_of(const u8 *piece) {
  const u32 p = piece[1]; /* a slot's type: 0 to 4 for armor, in a look's order */
  if (piece[0] != 1) return NO_PART;
  if (p == KIND_MELEE || p == KIND_RANGED) return WEAPON;
  return p < PARTS && fits(p, piece_word(piece), sex()) ? p : NO_PART;
}

/* Whether the grid has a box slot's piece, showing `which` (as `shown`). */
static int offered(const u8 *piece, u32 which) {
  const u32 p = part_of(piece);
  if (p == NO_PART || (which != ALL_PARTS && picked_parts[which - 1] != p)) return 0;
  return p != WEAPON || piece_word(piece) == *weapon_of(cursor) || fits_held(piece_word(piece));
}

/* The pieces of `which` (as `shown`), in box order, the cursor kept on its piece: how many. None leaves it all as it was. */
static u32 list_picks(u32 which) {
  const u32 on = picks_view.count ? picks[picks_view.at] : NO_SLOT;
  u32 n = 0;
  for (u32 slot = 0; slot < EQUIPMENT_SLOTS && !n; slot++) n = (u32)offered(box_slot(slot), which);
  if (!n) return 0;
  n = 0;
  picks_view.at = 0;
  for (u32 slot = 0; slot < EQUIPMENT_SLOTS; slot++) {
    if (!offered(box_slot(slot), which)) continue;
    if (slot == on) picks_view.at = n;
    picks[n++] = (u16)slot;
  }
  picks_view.count = n;
  shown = (u8)which;
  return n;
}

/* A part's place in the six equipped slots: the weapon's first, then the armor's. */
static u32 place_of(u32 p) { return p == WEAPON ? 0 : 1 + p; }

/* A box slot with each of the look's pieces, where the grid marks what's worn: the cursor's if it's one, or the first. */
static void mark_worn(void) {
  for (u32 k = 0; k < EQUIPPED_PIECES; k++) picks_worn[k] = NO_SLOT;
  for (u32 slot = EQUIPMENT_SLOTS; slot-- > 0;) {
    const u32 p = part_of(box_slot(slot));
    if (p == NO_PART || *word_of(cursor, p) != piece_word(box_slot(slot))) continue;
    u16 *worn_slot = &picks_worn[place_of(p)];
    if (*worn_slot != picks[picks_view.at]) *worn_slot = (u16)slot;
  }
}

/* The menu's cursor and cards, as Change Equipment's run leaves them. */
static void set_cards(u8 *q) {
  const u32 slot = picks[picks_view.at];
  u8 *piece = box_slot(slot);
  const u32 p = part_of(piece), k = place_of(p), is = *word_of(cursor, p);
  const int on = is == piece_word(piece); /* any copy of it: a look keeps only the ID */
  u32 now = on ? slot : picks_worn[k];
  u8 *upper = 0;
  const int known = p == WEAPON ? weapon_type(is >> 12, is & 0xfff) != NO_TYPE : is && is < part_ids[p];
  if (now == NO_SLOT && known) {
    /* Sold since, made into another, or not for this sex: still the look's, for □ to take off. */
    gone[0] = 1, gone[1] = (u8)(p == WEAPON ? is >> 12 : p);
    *(u16 *)(gone + 2) = (u16)(p == WEAPON ? is & 0xfff : is);
    upper = gone;
  } else {
    /* A part the look leaves alone: what's really worn. */
    if (now == NO_SLOT) now = ((const u16 *)(save + SAVE_EQUIPPED))[k];
    if (now < EQUIPMENT_SLOTS) upper = box_slot(now);
  }
  u8 *lower = on ? 0 : piece;
  *(u16 *)(q + BOX_MENU_PIECE) = (u16)slot;
  *(u8 **)(q + CARD_WORN) = upper;
  *(u8 **)(q + BOX_MENU_CARD) = lower;
  q[BOX_MENU_CARD_KIND] = p == WEAPON, q[CARD_KNOWN] = 1;
  card_pages = ((u32(*)(u8 *, const u8 *, u32, const u8 *))rf_wardrobe_change_pages)(*rf_town_hud, lower, 0x100,
                                                                                     upper) & 0xff;
  if (q[CARD_PAGE] >= card_pages) q[CARD_PAGE] = (u8)(card_pages ? card_pages - 1 : 0);
}

static void open_pieces(u8 *q) {
  picks_view.count = 0;
  if (!can_pick() || !list_picks(ALL_PARTS)) {
    rf_play_sound(SOUND_REFUSED);
    return;
  }
  choosing = 0;
  picks_view.busy = 0;
  message = 0;
  view = PICKING;
  q[CARD_PAGE] = 0;
  if (empty(cursor)) /* the dyes of pieces since taken off */
    undye(cursor);
  mark_worn();
  set_cards(q);
  rf_play_sound(SOUND_CHOOSE);
}

/* The piece under the cursor on the look, or off it, or only `off` whatever the look has on its part; the hunter
 * wears the look, to be seen in it. */
static void pick(int off) {
  struct rf_save_data *d = rf_save_data();
  const u8 *piece = box_slot(picks[picks_view.at]);
  const u32 p = part_of(piece);
  if (p == NO_PART) return;
  u16 *is = word_of(cursor, p);
  if (off && !*is) {
    rf_play_sound(SOUND_REFUSED);
    return;
  }
  *is = off || *is == piece_word(piece) ? 0 : piece_word(piece);
  /* Its last piece taken off: no look to wear. Its dyes stay for the piece to go back on (open_pieces). */
  if (!empty(cursor)) d->wardrobe_worn = (u8)(cursor + 1);
  else if (d->wardrobe_worn == cursor + 1) d->wardrobe_worn = 0;
  mark_worn();
  pending = 1;
  rf_play_sound(SOUND_MOVED);
}

static void picking(u8 *q, u32 b, u32 confirm, u32 back) {
  if (choosing) {
    if (b & back) {
      choosing = 0;
      rf_play_sound(SOUND_BACK);
    } else if (b & (RF_BUTTON_UP | RF_BUTTON_DOWN)) {
      choice = (u8)((choice + (b & RF_BUTTON_UP ? SHOWN - 1 : 1)) % SHOWN);
      rf_play_sound(SOUND_MOVE);
    } else if (b & confirm) {
      if (list_picks(choice)) choosing = 0, rf_play_sound(SOUND_CHOOSE);
      else rf_play_sound(SOUND_REFUSED);
    }
  } else if (b & back) {
    view = LIST;
    rf_play_sound(SOUND_BACK);
    return;
  } else if (b & RF_BUTTON_SELECT) {
    choosing = 1;
    choice = shown;
    rf_play_sound(SOUND_CHOOSE);
  } else if (b & confirm) {
    pick(0);
  } else if (b & RF_BUTTON_SQUARE) {
    pick(1);
  } else {
    const u32 sides = RF_BUTTON_L | RF_BUTTON_R, turn = rf_change_grid_turn(b, buttons_held);
    if (b & sides && !(buttons_held & RF_BUTTON_TRIANGLE) && card_pages > 1) {
      q[CARD_PAGE] = (u8)((q[CARD_PAGE] + (b & RF_BUTTON_L ? card_pages - 1 : 1)) % card_pages);
      rf_play_sound(SOUND_CARDS);
    }
    const u32 to = rf_grid_step(picks_view.at, picks_view.count - 1, (b & ~sides) | turn);
    if (to != picks_view.at) rf_play_sound(turn ? SOUND_PAGE : SOUND_MOVE);
    picks_view.at = to;
  }
  picks_view.busy = choosing;
  set_cards(q);
}

static u32 run(u8 *q, u32 b) {
  u8 *hud = *rf_town_hud;
  if (hud) *(u32 *)(hud + HUD_HELP) &= ~(u32)HELP_BAR; /* the help is ours */
  if (!q[BOX_MENU_STEP]) {
    q[BOX_MENU_STEP] = 1;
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
  } else if (view == DYEING) {
    dyeing(b, confirm, back);
  } else if (view == PICKING) {
    picking(q, b, confirm, back);
  } else if (view != LIST) {
    if (by_confirm()) {
      const u32 was = no;
      no = rf_answer_step(no, b);
      if (no != was) rf_play_sound(SOUND_MOVE);
      if (no && (b & confirm)) b = back;
    }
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
  } else if (b & (RF_BUTTON_UP | RF_BUTTON_DOWN | RF_BUTTON_LEFT | RF_BUTTON_RIGHT)) {
    /* Up and down stay on the page, left and right turn it, as Item Sets'. */
    const u32 row = cursor % PAGE;
    if (b & RF_BUTTON_UP) cursor = cursor - row + (row + PAGE - 1) % PAGE;
    else if (b & RF_BUTTON_DOWN) cursor = cursor - row + (row + 1) % PAGE;
    else cursor = (cursor + (b & RF_BUTTON_LEFT ? LOOKS - PAGE : PAGE)) % LOOKS;
    message = 0;
    rf_play_sound(SOUND_MOVE);
  } else if (b & confirm) {
    if (!empty(cursor)) wear(cursor);
    else if (nothing_worn()) refuse(nothing_on);
    else ask(ASK_REGISTER);
  } else if (b & RF_BUTTON_TRIANGLE) {
    if (nothing_worn()) refuse(nothing_on);
    else if (!empty(cursor)) ask(ASK_REGISTER);
    else register_look(cursor);
  } else if (b & RF_BUTTON_SQUARE) {
    if (!empty(cursor) || look_name(cursor)[0]) ask(ASK_DELETE); /* an empty one's name too */
    else rf_play_sound(SOUND_REFUSED);
  } else if (b & RF_BUTTON_SELECT) {
    message = 0;
    if (start_naming(cursor)) view = NAMING, rf_play_sound(SOUND_CHOOSE);
    else rf_play_sound(SOUND_REFUSED);
  } else if (b & RF_BUTTON_R) {
    if (!empty(cursor)) open_dyes();
    else rf_play_sound(SOUND_REFUSED);
  } else if (b & RF_BUTTON_L) {
    open_pieces(q); /* an empty look too: made up from its pieces */
  }
  rebuild();
  return 0;
}

/* --- Drawing, as item-sets.c draws: the list of looks, the highlighted one's pieces, the help. --- */

#define GLYPH 14
#define ADVANCE 7 /* a column: half the glyph, as the game centres text */
#define LINE 16
#define ALPHA 0xff
#define LIST_X 16
#define LIST_W 160
#define HELP_Y(top) ((top) + LINE * (PAGE + 1) + 0x10 + 4)
#define PIECES_X 180
#define PIECES_W 292
#define PIECES_H (LINE * (LOOK_WORDS + 1) + 0x10)
#define PART_W (7 * ADVANCE)
#define PIECE_COLUMNS 32
#define LIST_COLUMNS ((LIST_W - 16) / ADVANCE) /* a look's name in the list */

/* Their tops follow the list's (draw). */
static rf_rect help_rect = {LIST_X, 0, LIST_W, LINE * 5 + 0x10, GLYPH, GLYPH, 0, 0, LIST_X + 8, 0,
                            LINE, {0}};
static rf_rect pieces_rect = {PIECES_X, 0, PIECES_W, PIECES_H, GLYPH, GLYPH, 0, 0, PIECES_X + 8, 0,
                              LINE, {0}};

static char shown_names[PAGE][RF_ITEM_SET_NAME + 8] __attribute__((aligned(4)));
static const char *list_names[PAGE];
static char title[32]; /* "Wardrobe 1/4" */
static char pieces_title[RF_ITEM_SET_NAME + 40]; /* ~C05, the name, " ~C03(Worn)", ~C00 */
static char piece[PIECE_COLUMNS * 3 + 16];
static char help[224];

/* The help, as a disc that confirms on × has it: rf_copy_buttons gives it the disc's own. */
static const char *const hints = "~B01 Wear  ~B02 Register\n~B03 Delete  ~B07 Name\n~B05 Dyes";
static const char *const pieces_hints = "~B01 Wear  ~B02 Register\n~B03 Delete  ~B07 Name\n~B04 Pieces  ~B05 Dyes";
static const char *const pick_hints = "~B01 Wear";
static const char *const swap_hints = "~B01 Wear  ~B03 Take off"; /* the look has another on that part */
static const char *const off_hints = "~B01 Take off";
static const char *const dye_hints = "~B01 Next  ~B03 Previous\n~B02 Original";
static const char *const turn_hint = "\n~B04~B05 Turn";
static const char *const ask_register = "Register what you\nwear as this look?";
static const char *const ask_replace = "Replace this look\nwith what you\nwear?\n~B01 Yes  ~B00 No";
static const char *const ask_delete = "Delete this look?\n\n\n~B01 Yes  ~B00 No";
static const char *const empty_look = "~C10Empty~C00";
static const char *const worn_mark = "~C03Worn~C00";
static const char text_format[] = "%s";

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

/* --- The dyes: one window at the left, clear of the hunter. --- */

#define DYES_W 176
#define SWATCH_X (LIST_X + 92)
#define SWATCH_STEP 38
#define SWATCH_W 30
#define SWATCH_H 10
static const char *const dye_rows[DYE_ROWS] = {"Everything", "Weapon", "Head", "Chest", "Arms", "Waist", "Legs"};
static rf_rect dyes_rect = {LIST_X, 0, DYES_W, LINE * 4 + 0x10, GLYPH, GLYPH, 0, 0, LIST_X + 8, 0, LINE, {0}};

static void fill(u8 *hud, u32 x, u32 y, u32 w, u32 h, u32 rgb) {
  rf_call9(rf_fill, (u32)hud, x, y, w, h, rgb >> 16, rgb >> 8 & 0xff, rgb & 0xff, 0xff);
}

static void swatch(u8 *hud, u32 x, u32 y, u32 dye, int on) {
  if (on) fill(hud, x - 2, y - 2, SWATCH_W + 4, SWATCH_H + 4, 0xffffff);
  fill(hud, x - 1, y - 1, SWATCH_W + 2, SWATCH_H + 2, 0x100e0c);
  if (dye < DYE_COUNT) fill(hud, x, y, SWATCH_W, SWATCH_H, dye_rgb[dye]);
  /* The piece's own colors, or pieces that differ: a line across nothing. */
  if (!dye || dye == DYE_COUNT) fill(hud, x + SWATCH_W / 2 - 5, y + SWATCH_H / 2 - 1, 10, 2, 0xa09a90);
}

static void draw_dyes(u8 *hud, u8 *printer) {
  const u32 top = *(const u16 *)(rf_box_template + TEMPLATE_TOP), picked = side_picked();
  *rf_copy(name_of(rf_copy(pieces_title, "~C05"), cursor), "~C00") = 0;
  rf_list_window(hud, LIST_X, top, DYES_W, DYE_ROWS + 1, DYE_ROWS, dye_rows, pieces_title, dye_row);
  for (u32 row = 0; row < DYE_ROWS; row++)
    for (u32 side = weapon_row(row); side < 2; side++)
      swatch(hud, SWATCH_X + side * SWATCH_STEP, top + 0x19 + row * LINE + 2, dye_at(row, side),
             row == dye_row && side == picked);
  const u32 is = dye_at(dye_row, picked);
  char *p = rf_copy(help, picked ? "~C05Trim:~C00 " : "~C05Body:~C00 ");
  *p++ = 0;
  print(printer, LIST_X + 8, top + 0x19 + DYE_ROWS * LINE, help);
  print(printer, SWATCH_X, top + 0x19 + DYE_ROWS * LINE, is < DYE_COUNT ? dye_names[is] : "Mixed");
  p = rf_copy_buttons(help, dye_hints, (u32)rf_box_confirm);
  *rf_copy(p, own_unit() ? turn_hint : "") = 0;
  const u32 y = top + LINE * (DYE_ROWS + 2) + 0x10 + 4;
  dyes_rect.y = (u16)y, dyes_rect.text_y = (s16)(y + 9);
  rf_draw_window(hud, &dyes_rect, "", ALPHA);
  rf_hints(printer, LIST_X + DYES_W - 8, y + 9 + 3 * LINE, help);
}

/* --- The pieces: Change Equipment's screen, its header the Wardrobe's. --- */

/* The game's own header window. */
#define HEADER_W 240
#define HEADER_H 64
#define CHANGE_LAYOUT 2 /* its grid's, of rf_grid_layouts */
static const rf_rect header_rect = {0, 0, HEADER_W, HEADER_H, GLYPH, GLYPH, 0, 0, 8, 8, LINE, {0}};

static void draw_picking(u8 *q, u8 *hud) {
  rf_box_view = &picks_view;
  ((void (*)(u8 *))rf_wardrobe_change_draw)(q);
  rf_box_view = 0;
  char *p = name_of(rf_copy(help, "~C05"), cursor);
  *rf_copy(p, "~C00") = 0;
  rf_draw_window(hud, &header_rect, help, ALPHA);
  p = rf_copy_buttons(help,
                      !*(const u32 *)(q + BOX_MENU_CARD) ? off_hints
                      : *word_of(cursor, part_of(box_slot(picks[picks_view.at]))) ? swap_hints : pick_hints,
                      (u32)rf_box_confirm);
  *rf_copy(rf_copy(p, "\n~B07 Show: "), show_names[shown]) = 0;
  rf_hints(*rf_printer, HEADER_W - 8, 8 + 2 * LINE, help);
  if (!choosing) return;
  const s16 *g = (const s16 *)(rf_grid_layouts + CHANGE_LAYOUT * BOX_GRID_LAYOUT_BYTES);
  rf_list_window(hud, (u32)(g[0] + g[4] * 2), (u32)(g[1] + g[5]), RF_LIST_WIDTH(12), SHOWN, SHOWN,
                 show_names, "~C05Show~C00", choice);
}

static void draw(u8 *q) {
  u8 *hud = *rf_town_hud, *printer = *rf_printer;
  if (!hud || !printer) return;
  if (view == DYEING) {
    draw_dyes(hud, printer);
    return;
  }
  if (view == PICKING) {
    draw_picking(q, hud);
    return;
  }
  const u32 on = rf_save_data()->wardrobe_worn;
  const u32 page = cursor / PAGE;
  char *t = rf_number(rf_copy(title, "~C05Wardrobe "), page + 1);
  *rf_copy(rf_number(rf_copy(t, "/"), PAGES), "~C00") = 0;
  for (u32 k = 0; k < PAGE; k++) {
    const u32 at = page * PAGE + k;
    const char *mark = empty(at) ? empty_look : on == at + 1 ? worn_mark : 0;
    rf_fit(shown_names[k], name_of(shown_names[k], at), mark ? LIST_COLUMNS - rf_columns(mark) - 1 : LIST_COLUMNS);
    list_names[k] = shown_names[k];
  }
  const u32 top = *(const u16 *)(rf_box_template + TEMPLATE_TOP);
  pieces_rect.y = (u16)top, pieces_rect.text_y = (s16)(top + 9);
  help_rect.y = (u16)HELP_Y(top), help_rect.text_y = (s16)(HELP_Y(top) + 9);
  rf_list_window(hud, LIST_X, top, LIST_W, PAGE, PAGE, list_names, title, cursor % PAGE);
  for (u32 k = 0; k < PAGE; k++) {
    const u32 at = page * PAGE + k;
    const u32 y = (top + 0x19 + k * LINE);
    if (empty(at)) print(printer, LIST_X + LIST_W - 8 - rf_columns(empty_look) * ADVANCE, y, empty_look);
    else if (on == at + 1) print(printer, LIST_X + LIST_W - 8 - rf_columns(worn_mark) * ADVANCE, y, worn_mark);
  }

  /* The highlighted look's weapon, then its pieces, a part a line from the head down; a weapon of
   * another type than the one held, or a piece the hunter's sex can't wear, in grey. */
  t = name_of(rf_copy(pieces_title, "~C05"), cursor);
  if (on == cursor + 1) t = rf_copy(t, " ~C03(Worn)");
  *rf_copy(t, "~C00") = 0;
  rf_draw_window(hud, &pieces_rect, pieces_title, ALPHA);
  const u16 *look = look_of(cursor);
  {
    const u32 w = *weapon_of(cursor), kind = w >> 12, id = w & 0xfff;
    const u32 y = top + 9 + LINE;
    print(printer, PIECES_X + 8, y, "Weapon");
    char *s = piece;
    if (!w) {
      s = rf_copy(s, "~C10-~C00");
    } else if (weapon_type(kind, id) == NO_TYPE) {
      s = rf_copy(s, "~C10?~C00"); /* not a weapon: a damaged save */
    } else {
      const u8 *getter = kind == KIND_MELEE ? rf_wardrobe_melee_name : rf_wardrobe_ranged_name;
      const char *n = ((const char *(*)(u8 *, u32))getter)(save, id);
      const int grey = !fits_held(w);
      if (grey) s = rf_copy(s, "~C10");
      s = cut(s, n ? n : "?", PIECE_COLUMNS);
      if (grey) s = rf_copy(s, "~C00");
    }
    *s = 0;
    print(printer, PIECES_X + 8 + PART_W, y, piece);
  }
  for (u32 line = 0; line < PARTS; line++) {
    const u32 p = shown_parts[line];
    const u32 y = top + 9 + LINE * (2 + line);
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

  const char *const buttons = can_pick() ? pieces_hints : hints;
  const char *text = buttons;
  if (view == ASK_DELETE) text = ask_delete;
  else if (view == ASK_REGISTER) text = empty(cursor) ? ask_register : ask_replace;
  rf_copy_buttons(help, text, (u32)rf_box_confirm);
  rf_draw_window(hud, &help_rect, text != buttons ? help : message ? message : "", ALPHA);
  if (text == buttons) rf_hints(printer, LIST_X + LIST_W - 8, HELP_Y(top) + 9 + 4 * LINE, help);
  if (by_confirm()) print(printer, LIST_X + 8, HELP_Y(top) + 9 + 3 * LINE, rf_answers(no));
}

static const char *const label = "Wardrobe";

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
  if (rf_box_view == &picks_view &&
      (m->game == rf_wardrobe_change_header || m->game == rf_wardrobe_change_sort)) {
    m->result = 0; /* draw_picking has its own */
    m->handled = 1;
    return;
  }
  if (m->game != rf_wardrobe_run && m->game != rf_wardrobe_draw) return;
  u8 *q = (u8 *)m->args[0];
  if (q[STATE] != 1 || q[BOX_MENU_ROW] != row) return; /* another row's */
  if (m->game == rf_wardrobe_run) m->result = (s32)run(q, m->args[1] & 0xffff);
  else draw(q), m->result = 0;
  m->handled = 1;
}

static void dyes(u8 *ctrl) {
  buttons_held = *(const u32 *)(ctrl + 4);
  settle();
  rf_dyes_frame();
}

/* Before a save has loaded, only the character select screen's hunters have dyes. */
static void preview_dyes(u8 *ctrl) {
  (void)ctrl;
  if (rf_save_preview(0)) rf_dyes_frame();
}

void rf_wardrobe_init(u32 reason, u8 *s) {
  if (reason == RF_BOOT) {
    rf_on(RF_HOOK_PAD, preview_dyes);
    return;
  }
  save = s;
  view = LIST;
  cursor = 0;
  pending = 0;
  leaving = 0;
  message = 0;
  told_look = LOOKS;
  rf_box_view = 0;
  rf_on(RF_HOOK_MENU, menu);
  rf_on(RF_HOOK_PAD, dyes);
  if ((u32)rf_wardrobe_sync_on) rf_on(RF_HOOK_PAD, looks_online);
}
