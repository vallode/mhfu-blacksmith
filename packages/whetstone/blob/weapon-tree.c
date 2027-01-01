/*
 * The weapon tree (setting smithy.weaponTree): Create Weapon, under the
 * smithy's Weaponcraft, opens a tree of a class's weapons in place of the
 * game's Create screen (Improve Weapon stays the game's box), laid out as the Blacksmith site's weapon trees (each weapon under
 * the one it improves from), with only the weapons revealed to the hunter, and
 * drawn as the game's Create screen: its
 * title bar and zenny box, the list window with the class as its title and
 * the green cursor bar, each weapon's icon in its rarity's colour, and its
 * name white when the hunter can make it now, green when it's in the box,
 * grey otherwise. The window on the left has the chosen weapon as the
 * game's weapon card does, and at its bottom what × would take: the zenny,
 * and the materials with which the hunter has enough of (pouch and Item Box
 * together).
 *
 * Up and down move, left and right fold and unfold a branch (or go to its
 * parent and first child), L and R change the class. □ shows the weapon
 * itself in place of the window on the left, turning, as the Create screen
 * does; SELECT there shows its info: the game's own info window, whose
 * pages left and right turn (description, shots, coatings), and under it what
 * × would take, its materials by name with what the hunter has. × makes the
 * weapon: the smithy's own steps run from its "make this?" on, set up as if
 * the weapon had been picked from its menus, so the game takes the zenny and
 * materials and gives the weapon; after Yes or No the tree is back. A weapon
 * that can be made in more than one way (improved or created, or created of
 * other materials) goes to the next with △. ○ goes back to Weaponcraft's
 * menu. (JP discs swap × and ○, as their menus do.)
 *
 * Create also polishes the Ancient and Rusted shards into a weapon the game
 * draws by lot: those are at the end of their class, each by its shard's name.
 *
 * It runs on hook 8's call of the smithy's task (rf_tree_smithy), which the
 * town makes every frame the smithy is open. While the tree is open the
 * task isn't run: nothing of the smithy's menus runs or draws, and the tree
 * reads the pad itself with the menus' own `trigger(pad)` (the buttons newly
 * pressed this frame, the d-pad repeating while held). The tree is built
 * from the EBOOT's own tables (the weapons' records, what each improves into,
 * the create table) and its names from the game's text, when a class is
 * shown; src/patches/weapon-tree.ts finds them per disc.
 */
/* @small: a screen of its own */
#include "rf.h"
#include "rf-util.h"
#include "smithy-check.h"

/* Found per disc (src/patches/weapon-tree.ts, menu.ts). */
extern const u8 rf_tree_smithy[];  /* smithy(object): the smithy's task */
extern const u8 rf_tree_trigger[]; /* trigger(pad): the buttons newly pressed */
extern u8 *const rf_tree_pad[];    /* the global holding the pad */
extern const u8 rf_tree_sfx[];     /* sfx(town, event): the town's menu sounds */
extern u8 *const rf_tree_hud[];    /* the global holding the town's HUD */
/* What the smithy's steps call to make a weapon (src/patches/weapon-tree.ts). */
extern const u8 rf_tree_list[];      /* list(object): fills Create's or Improve's list */
extern const u8 rf_tree_viewer[];    /* viewer(object): puts the weapon viewer's model away */
extern const u8 rf_tree_view[];      /* view(object): the viewer's frame: loads the list's weapon, or turns it */
/* What shows its model: queue(drawer, layer, model, 1). */
extern const u8 rf_tree_queue[];
extern u8 *const rf_tree_drawer[];
extern const u8 rf_tree_choose[];    /* choose(object): × on the list's weapon */
extern const u8 rf_tree_target[];    /* target(object): × on what one improves into */
extern const u8 rf_tree_class[];     /* class(_, kind, id): its class, a shard's entry's too */
/* What the steps draw with at the end of their frame: draw(object, layer), and what goes over it. */
extern const u8 rf_tree_draw[];
extern const u8 rf_tree_draw_over[];
/* The EBOOT's own tables, which the game keeps in memory. */
extern const u8 rf_tree_create[];         /* create entries: the melee sections', then the ranged */
extern const u8 rf_tree_melee_upgrade[];  /* upgrade rows by melee ID: what improving into it takes, what it improves into */
extern const u8 rf_tree_ranged_upgrade[]; /* and by ranged ID */
extern const u8 rf_tree_melee_values[];   /* the weapons' records, by ID */
extern const u8 rf_tree_ranged_values[];
extern const u8 rf_tree_model_type[];     /* a model's weapon class (WepTypeID), a byte each */
extern const u8 rf_tree_class_mods[];     /* each class's attack multiplier, in percent (u32) */
extern const u8 rf_tree_dual[];           /* the dual-element weapons: u16 ID, two (u16 flag, u16 value) */
extern const u8 rf_tree_melee_name[];     /* name(_, id): a weapon's name, in the game's text */
extern const u8 rf_tree_ranged_name[];
extern const u8 rf_tree_item_name[];
extern const u8 rf_tree_title_bar[]; /* title_bar(hud, x, y, w, h): the screen's title bar */
extern const u8 rf_tree_frame[];     /* frame(hud, x, y, w, h, alpha): a window's frame */
extern const u8 rf_tree_zenny[];     /* zenny(hud): the zenny box, top right */
extern const u8 rf_tree_pages[];     /* pages(hud, x, y, page, pages): "1/11" between arrows */
/* What its weapon card draws with; a piece is a box slot's 12 bytes. */
extern const u8 rf_tree_gauge[];         /* gauge(hud, hunter, piece, x, y): the sharpness gauge, for that hunter's skills */
extern const u8 rf_tree_slots[];         /* slots(hud, piece, x, y, plain): its slots, right of a "Slots:" at x, y */
extern const u8 rf_tree_rarity_colour[]; /* rarity_colour(_, rarity - 1): the text colour */
/* card_window(hud, piece, x, y, flags, other, size): the info window; flags is the page. */
extern const u8 rf_tree_card[];
extern const u8 rf_tree_card_pages[]; /* card_pages(hud, piece, flags, other): how many pages it has */
extern const u8 rf_tree_material[];   /* material(hud, x, y, item, amount): "icon name : pouch (box) / amount" */
/* What its attribute lines call: the hunter holds the piece while their skills are counted. */
extern const u8 rf_tree_keep[];    /* keep(hud, hunter): their equipment */
extern const u8 rf_tree_hold[];    /* hold(hud, hunter, piece) */
extern const u8 rf_tree_read[];    /* read(hud, hunter, piece, value, code, defence): three s16, the code -1 for none */
extern const u8 rf_tree_scale[];   /* scale(hunter, flag, value): a dual-element weapon's value, with their skills */
extern const u8 rf_tree_keen[];    /* keen(hud, hunter): whether what they hold has an affinity to show */
extern const u8 rf_tree_special[]; /* special(hunter, which): with their skills, 8 the affinity */
extern const u8 rf_tree_restore[]; /* restore(hud, hunter): their equipment, put back */

/* The smithy's object (the town's +0x40). */
#define S_MESSAGE 0x08   /* where the menus' fields start */
#define S_SLOT 0x1c      /* the box slot Improve is on */
#define S_PAGE 0x22      /* the info window's page */
#define S_CLASS_ROW 0x26 /* Create's class list's cursor */
#define S_NO 0x28        /* "make this?" is on No */
#define S_FLAGS 0x4c
#define S_END 0x52   /* where they end */
#define S_MODEL 0x9e0c /* the viewer's model */
#define FLAG_BOX 4 /* Improve's box */
#define FLAG_ASKING 8
#define FLAG_SKILLS 16
#define STEP_TARGETS 7
#define STEP_ASK 8
/* A list's weapon. */
#define L_BYTES 16
#define L_GREY 8 /* s16: 0 when it can be picked */
#define L_KIND 10
#define L_ID 12
#define L_ENTRY 14
#define LIST_ROWS 8

/* The town's sounds. */
#define SFX_CONFIRM 0
#define SFX_CURSOR 1
#define SFX_BACK 3
#define SFX_REFUSE 7

/* An equipment box slot: used, kind, u16 ID, then: */
#define EQUIPMENT_DECORATIONS 6 /* three u16 items */

/* --- The EBOOT's tables: their sizes must match src/patches/weapon-tree.ts. --- */
#define MELEE_WEAPONS 1150
#define RANGED_WEAPONS 354
#define MAX_WEAPONS 1152 /* the larger, rounded up to whole bytes of bits */
#define MELEE_CREATES 511 /* the melee create sections' entries; the ranged follow */
#define RANGED_CREATES 305
#define MAX_CREATED 1536 /* past the IDs the entries make, the shards' too */
#define CREATE_BYTES 26
#define CREATE_ID 2
#define CREATE_MATERIALS 4
#define UPGRADE_BYTES 28
#define UPGRADE_TARGETS 16 /* UPGRADE_SLOTS u16 IDs, 0 for none */
#define UPGRADE_SLOTS 5
#define MODELS 553
#define DUALS 15
#define DUAL_BYTES 10
/* A melee record (24 bytes) and a ranged one (28). */
#define R_MODEL 0
#define R_RARITY 2
#define R_PRICE 4
#define M_ATTACK 10
#define G_ATTACK 8

/* The classes (WepTypeID, game.h). */
#define NO_CLASS 0xff
#define CLASSES 11
/* The tree's classes in the site's order, and the class whose weapons improve into each. */
static const u8 class_type[CLASSES] = {GS, LS, SNS, DB, HAMMER, HH, LANCE, GL, LBG, HBG, BOW};
static const u8 sibling[CLASSES] = {
    [GS] = LS,  [LS] = GS,     [SNS] = DB,      [DB] = SNS,      [HAMMER] = HH, [HH] = HAMMER,
    [LANCE] = GL, [GL] = LANCE, [LBG] = NO_CLASS, [HBG] = NO_CLASS, [BOW] = NO_CLASS};
static const char *const class_names[CLASSES] = {
    "Great Sword", "Long Sword", "Sword and Shield", "Dual Blades", "Hammer",       "Hunting Horn",
    "Lance",       "Gunlance",   "Light Bowgun",     "Heavy Bowgun", "Bow"};
static u32 ranged_class(u32 type) { return type == LBG || type == HBG || type == BOW; }

/* The game's routines of three arguments or fewer. */
static u32 call(const void *fn, u32 a, u32 b, u32 c) {
  return rf_call8(fn, a, b, c, 0, 0, 0, 0, 0);
}

typedef const char *(*name_fn)(u8 *, u32);
static u8 *save;

/* A class's tree, made when the tree opens. */
#define MAX_ROWS 384
struct row {
  u16 id;
  u8 depth, flags;
};
static struct {
  struct row rows[MAX_ROWS];
  u16 shown[MAX_ROWS]; /* the rows not inside a folded branch, in order */
  u16 roots[MAX_ROWS]; /* while it's built: the weapons at the top */
  u8 counts[ITEM_IDS];    /* pouch and box, up to 255: no weapon takes a hundred of anything */
  /* By weapon ID: */
  u8 folded[MAX_WEAPONS / 8]; /* its branch is folded */
  u8 below[MAX_WEAPONS / 8];  /* a revealed weapon is somewhere above it */
  u8 owned_bits[MAX_WEAPONS / 8];
  u8 has_parent[MAX_WEAPONS / 8]; /* some weapon improves into it */
  u8 under[MAX_WEAPONS / 8];      /* and one of the tree's classes does */
  u8 from_owned[MAX_WEAPONS / 8]; /* a weapon in the box improves into it */
  u8 placed[MAX_WEAPONS / 8];
  /* The create table's entries of the class's table, plus 1, 0 for none: */
  u16 first_create[MAX_CREATED]; /* a weapon's or shard's first, by ID */
  u16 next_create[MELEE_CREATES]; /* the same one's next, by entry from the table's first */
} tree;

/* A weapon of the class's table (melee or ranged), by ID. */
static u32 ranged; /* the table of the class shown */
static u32 weapons(void) { return ranged ? RANGED_WEAPONS : MELEE_WEAPONS; }
static const u8 *record(u32 id) {
  return ranged ? rf_tree_ranged_values + id * 28 : rf_tree_melee_values + id * 24;
}
static const u8 *upgrade_row(u32 id) {
  return (ranged ? rf_tree_ranged_upgrade : rf_tree_melee_upgrade) + id * UPGRADE_BYTES;
}
static const u16 *improve_materials(u32 id) { return (const u16 *)upgrade_row(id); }
static u32 type_of(u32 id) {
  if (!id || id >= weapons()) return NO_CLASS;
  const u32 model = *(const u16 *)(record(id) + R_MODEL);
  return model < MODELS ? rf_tree_model_type[model] : NO_CLASS;
}
/*
 * What a weapon improves into. Of the ranged weapons only bows have a row: the
 * game never reads a bowgun's (its check, JP 0x09AA1590, wants class 10), so what's
 * there may be anything, and its items' names a crash.
 */
static const u16 *targets(u32 id) {
  static const u16 none[UPGRADE_SLOTS];
  if (ranged && type_of(id) != BOW) return none;
  return (const u16 *)(upgrade_row(id) + UPGRADE_TARGETS);
}
static u32 rarity(u32 id) { return record(id)[R_RARITY] + 1u; }
/*
 * A create entry of a shard's has an ID past the tables', of no weapon: the
 * game gives one of three by lot, for 1,000z, and shows it as rarity 5.
 */
static u32 is_shard(u32 id) { return id >= weapons(); }
#define SHARD_COST 1000
#define SHARD_RARITY 5
#define SHARD_NAME "??????"
/* The shards of the entries from the first's ID on, as the disc has them: a randomfu disc's may take other things. */
#define FIRST_SHARD 1501
#define SHARDS 10
static const u16 shard_items[SHARDS] = {820, 823, 822, 821, 825, 828, 827, 826, 819, 824};
static u32 cost(u32 id) {
  return is_shard(id) ? SHARD_COST : (*(const u32 *)(record(id) + R_PRICE) + 1) >> 1;
}
/* Its name in the game's text, or 0 for a weapon this disc has none of ("dummy"). */
static const char *name_of(u32 id) {
  const char *n = ((name_fn)(ranged ? rf_tree_ranged_name : rf_tree_melee_name))(save, id);
  if (!n || !n[0]) return 0;
  static const char dummy[] = "dummy";
  u32 k = 0;
  while (dummy[k] && n[k] == dummy[k]) k++;
  return (!dummy[k] && !n[k]) ? 0 : n;
}
static u32 exists(u32 id) { return type_of(id) != NO_CLASS && name_of(id); }
static const u16 *create_materials(s32 entry) {
  return (const u16 *)(rf_tree_create + entry * CREATE_BYTES + CREATE_MATERIALS);
}

/* --- What the hunter has, counted when the tree opens. --- */

static u32 bit(const u8 *bits, u32 id) { return id < MAX_WEAPONS && ((bits[id >> 3] >> (id & 7)) & 1); }
static void set_bit(u8 *bits, u32 id) {
  if (id < MAX_WEAPONS) bits[id >> 3] |= (u8)(1 << (id & 7));
}
static void clear(u8 *bytes, u32 n) {
  for (u32 k = 0; k < n; k++) bytes[k] = 0;
}

/*
 * More pouch slots (pouch-slots.c, where linked): the live pouch, whose slots from 24 on are
 * the pouch's past the save's 24, with the town's window at 0 so the save's are its first 24.
 */
__attribute__((weak)) u16 *rf_pouch_live(void);
__attribute__((weak)) u32 rf_pouch_size(void);
__attribute__((weak)) void rf_pouch_home(void);
static void count_slots(const u16 *slot, u32 n) {
  for (; n--; slot += 2) {
    const u32 item = slot[0];
    const s32 amount = (s16)slot[1];
    if (!item || item >= ITEM_IDS || amount <= 0) continue;
    const u32 sum = tree.counts[item] + (u32)amount;
    tree.counts[item] = (u8)(sum < 0xff ? sum : 0xff);
  }
}
static void count_items(void) {
  clear(tree.counts, sizeof tree.counts);
  count_slots((const u16 *)(save + SAVE_ITEM_BOX), ITEM_BOX_SLOTS);
  count_slots((const u16 *)(save + SAVE_POUCH), POUCH_SLOTS);
  /* The pouch's slots past the save's 24, with the town's window at 0 (the smithy counts them too). */
  if (rf_pouch_live && rf_pouch_size && rf_pouch_home && rf_pouch_size() > POUCH_SLOTS) {
    rf_pouch_home();
    const u16 *w = rf_pouch_live();
    if (w) count_slots(w + POUCH_SLOTS * 2, rf_pouch_size() - POUCH_SLOTS);
  }
}
/* The weapons of the shown class's table in the box. */
static void count_owned(void) {
  clear(tree.owned_bits, sizeof tree.owned_bits);
  const u32 kind = ranged ? EQUIPMENT_RANGED : EQUIPMENT_MELEE;
  const u8 *slot = save + SAVE_EQUIPMENT;
  for (u32 k = 0; k < EQUIPMENT_SLOTS; k++, slot += EQUIPMENT_BYTES) {
    if (slot[0] && slot[1] == kind) set_bit(tree.owned_bits, *(const u16 *)(slot + 2));
  }
}

static u32 have(u32 item) { return item < ITEM_IDS ? tree.counts[item] : 0; }
static u32 zenny(void) { return *(const u32 *)(save + RF_SAVE_ZENNY); }
static u32 enough(const u16 *materials) {
  for (u32 k = 0; k < 4; k++) {
    if (materials[k * 2] && have(materials[k * 2]) < materials[k * 2 + 1]) return 0;
  }
  return 1;
}

/* Whether the game lets the hunter create an entry now (it has rules of its own: the rank). */
static u32 creatable(s32 entry) {
  return entry >= 0 && enough(create_materials(entry)) &&
         smithy_check(rf_tree_create + entry * CREATE_BYTES, 1) == CHECK_CAN_MAKE;
}
/* The create entries of the class's table: its first, and the one past its last. */
static s32 creates_from(void) { return ranged ? MELEE_CREATES : 0; }
static s32 creates_end(void) { return creates_from() + (ranged ? RANGED_CREATES : MELEE_CREATES); }
static u32 created(s32 entry) {
  return *(const u16 *)(rf_tree_create + entry * CREATE_BYTES + CREATE_ID);
}
/* Finds each weapon's entries, for next_entry. */
static void index_creates(void) {
  clear((u8 *)tree.first_create, sizeof tree.first_create);
  const s32 from = creates_from();
  for (s32 k = creates_end() - 1; k >= from; k--) {
    const u32 id = created(k);
    if (id >= MAX_CREATED) continue;
    tree.next_create[k - from] = tree.first_create[id];
    tree.first_create[id] = (u16)(k + 1);
  }
}
/* The next create entry of a weapon after `after` (-1 for the first), or -1. */
static s32 next_entry(u32 id, s32 after) {
  if (id >= MAX_CREATED) return -1;
  return (after < 0 ? tree.first_create[id] : tree.next_create[after - creates_from()]) - 1;
}
/*
 * Its create entry, or -1 if the smithy doesn't make it. Some have two, of
 * different materials: the first the hunter can make, else the first.
 */
static s32 create_entry(u32 id) {
  for (s32 k = next_entry(id, -1); k >= 0; k = next_entry(id, k)) {
    if (creatable(k)) return k;
  }
  return next_entry(id, -1);
}

/*
 * --- What's revealed: a weapon the smithy lists, to create or to improve
 * from one in the box, or has been seen: had, or listed once. The game lists a
 * create entry once the hunter has found each of its key materials (or
 * always, for some). A bit per weapon in the save says it's been seen. The
 * tree has only these.
 *
 * With new gear (new-gear.c), a weapon listed now that isn't in the box and
 * isn't seen is new, and is seen once the cursor's been on it; on the first
 * visit everything listed then is taken as seen. Without it, all that's
 * listed is seen at once.
 * ---
 */
#define SEEN_MELEE (MELEE_WEAPONS + SHARDS) /* the melee weapons', then their shards' */
#define SEEN_ALL (SEEN_MELEE + RANGED_WEAPONS + SHARDS)
_Static_assert(SEEN_ALL <= sizeof(((struct rf_save_data *)0)->new_weapons) * 8, "new_weapons is too small");
static u8 available[(SEEN_ALL + 7) / 8]; /* by seen_index: listed now */
static u16 new_classes;                 /* a bit per class (class_type's order) with a new weapon */
static u16 wl_classes;                  /* a bit per class with a wishlisted weapon */
static u32 new_on(void) { return rf_new_badge != 0; }
static u32 wl_on(void) { return rf_wishlist_has_weapon != 0; }
static u8 *seen_bits(void) { return ((struct rf_save_data *)(save + RF_SAVE_DATA))->new_weapons; }
/* Its bit, in the class's table: SEEN_ALL for none. */
static u32 seen_index(u32 id) {
  const u32 n = weapons();
  if (id >= FIRST_SHARD && id < FIRST_SHARD + SHARDS) id = n + id - FIRST_SHARD;
  else if (id >= n) return SEEN_ALL;
  return (ranged ? SEEN_MELEE : 0) + id;
}
static u32 bit_at(const u8 *bits, u32 k) { return k < SEEN_ALL && ((bits[k >> 3] >> (k & 7)) & 1); }
static void set_at(u8 *bits, u32 k) {
  if (k < SEEN_ALL) bits[k >> 3] |= (u8)(1 << (k & 7));
}
static void see(u32 id) { set_at(seen_bits(), seen_index(id)); }
static u32 revealed(u32 id) {
  const u32 k = seen_index(id);
  return bit_at(available, k) || bit_at(seen_bits(), k);
}
static u32 is_new(u32 id) {
  const u32 k = seen_index(id);
  return bit_at(available, k) && !bit_at(seen_bits(), k) && !bit(tree.owned_bits, id);
}
/* Whether the game lists a create entry. */
static u32 listed(s32 entry) {
  return smithy_check(rf_tree_create + entry * CREATE_BYTES, enough(create_materials(entry))) != 0;
}
static u32 class_index(u32 type) {
  u32 k = 0;
  while (k < CLASSES && class_type[k] != type) k++;
  return k;
}
/*
 * What's listed now, in both tables, and with new gear which classes have
 * something new; on its first visit, all of it taken as seen. Leaves the owned
 * bits the shown class's table's.
 */
static void scan(void) {
  u8 *seen = seen_bits();
  struct rf_save_data *data = (struct rf_save_data *)(save + RF_SAVE_DATA);
  const u32 seeding = !new_on() || !(data->new_seeded & RF_NEW_WEAPONS);
  const u32 was = ranged;
  clear(available, sizeof available);
  new_classes = 0;
  wl_classes = 0;
  for (ranged = 0; ranged < 2; ranged++) {
    const u32 n = weapons();
    count_owned();
    for (s32 k = creates_from(); k < creates_end(); k++) {
      if (listed(k)) set_at(available, seen_index(created(k)));
    }
    for (u32 id = 1; id < n; id++) {
      if (wl_on() && rf_wishlist_has_weapon(ranged, id)) {
        const u32 type = exists(id) ? type_of(id) : NO_CLASS;
        if (type < CLASSES) wl_classes |= (u16)(1 << class_index(type));
      }
      if (!bit(tree.owned_bits, id)) continue;
      set_at(seen, seen_index(id)); /* had: not new again if it's sold or improved away */
      const u16 *t = targets(id);
      for (u32 k = 0; k < 5; k++) {
        if (t[k]) set_at(available, seen_index(t[k]));
      }
    }
    for (u32 id = 1; id < n + SHARDS; id++) {
      const u32 weapon = id < n ? id : FIRST_SHARD + id - n;
      const u32 k = seen_index(weapon);
      if (!bit_at(available, k) || bit_at(seen, k)) continue;
      if (seeding) {
        set_at(seen, k);
        continue;
      }
      if (bit(tree.owned_bits, weapon)) continue;
      const u32 type =
          id < n ? (exists(id) ? type_of(id) : NO_CLASS)
                 : call(rf_tree_class, 0, ranged ? EQUIPMENT_RANGED : EQUIPMENT_MELEE, weapon) & 0xff;
      if (type < CLASSES) new_classes |= (u16)(1 << class_index(type));
    }
  }
  ranged = was;
  count_owned(); /* the shown class's table's again, for what reads them before it's built */
  if (new_on()) data->new_seeded |= RF_NEW_WEAPONS;
}

/* --- The class's tree, built when it's shown. --- */
#define ROW_CHILDREN 1 /* it has rows under it */
#define ROW_LAST 2     /* the last under its parent */
#define ROW_ALIAS 4    /* a weapon under its second parent: placed under its first */
#define ROW_OWNED 8    /* in the box */
#define ROW_IMPROVE 16 /* it improves from a weapon in the box */
#define ROW_CAN_IMPROVE 32 /* the hunter can make it now, by improving */
#define ROW_CAN_CREATE 64  /* or by creating it */
#define ROW_MAKE (ROW_CAN_IMPROVE | ROW_CAN_CREATE)
#define ROW_NEW 128 /* new to the hunter when the tree was built */
#define MAX_DEPTH 24
static u32 row_count;
static u32 shown_type, shown_sibling;

static u32 kind(void) { return ranged ? EQUIPMENT_RANGED : EQUIPMENT_MELEE; }
static u32 in_tree(u32 id) {
  const u32 t = type_of(id);
  return t != NO_CLASS && (t == shown_type || t == shown_sibling) && name_of(id);
}
/* The weapons it improves into of the tree's classes, as the game lists them. */
static u32 children_of(u32 id, u16 *out) {
  const u16 *t = targets(id);
  u32 n = 0;
  for (u32 k = 0; k < 5; k++) {
    if (t[k] && in_tree(t[k])) out[n++] = t[k];
  }
  return n;
}
static u32 improves_into(u32 id, u32 type) {
  const u16 *t = targets(id);
  for (u32 k = 0; k < 5; k++) {
    if (t[k] && type_of(t[k]) == type && name_of(t[k])) return 1;
  }
  return 0;
}
/* Whether it improves into that weapon itself, not through others. */
static u32 parents(u32 id, u32 child) {
  const u16 *t = targets(id);
  return t[0] == child || t[1] == child || t[2] == child || t[3] == child || t[4] == child;
}
static u32 leads_anywhere(u32 id) {
  const u16 *t = targets(id);
  for (u32 k = 0; k < 5; k++) {
    if (t[k] && exists(t[k])) return 1;
  }
  return 0;
}
/* A root's place: the class's own that lead nowhere last, then by rarity. */
static u32 root_key(u32 id) {
  return (type_of(id) == shown_type && !leads_anywhere(id)) * 16 + rarity(id);
}

static u32 flags_of(u32 id) {
  u32 f = 0;
  if (new_on() && is_new(id)) f |= ROW_NEW;
  if (bit(tree.owned_bits, id)) f |= ROW_OWNED;
  if (bit(tree.from_owned, id)) f |= ROW_IMPROVE;
  if (zenny() < cost(id)) return f;
  if ((f & ROW_IMPROVE) && enough(improve_materials(id))) f |= ROW_CAN_IMPROVE;
  if (creatable(create_entry(id))) f |= ROW_CAN_CREATE;
  return f;
}

/* Whether a revealed weapon can be at the top: the class's, or the sibling's that improves into one. */
static u32 can_head(u32 id) {
  return revealed(id) && (type_of(id) == shown_type || improves_into(id, shown_type));
}
static void mark_below(u32 id) {
  u16 children[5];
  const u32 n = children_of(id, children);
  for (u32 k = 0; k < n; k++) {
    if (bit(tree.below, children[k])) continue;
    set_bit(tree.below, children[k]);
    mark_below(children[k]);
  }
}

/*
 * Adds a weapon and what it improves into. One that isn't revealed has no row:
 * what's revealed past it goes under the nearest revealed weapon above, or at
 * the top with none, unless it's under one elsewhere.
 */
#define AT_ROOT 0  /* one of the tree's roots */
#define PAST_ROOT 1 /* reached from one through weapons with no row */
#define UNDER 2    /* under a row */
static void visit(u32 id, u32 depth, u32 from) {
  const u32 under = from == UNDER;
  if (!under && (bit(tree.placed, id) || (bit(tree.below, id) && !(from == AT_ROOT && can_head(id))))) return;
  u16 children[5];
  const u32 n = children_of(id, children);
  if (under ? !revealed(id) : !can_head(id)) {
    if (bit(tree.placed, id)) return; /* walked once: some improve back into each other */
    set_bit(tree.placed, id);
    for (u32 k = 0; k < n; k++) visit(children[k], depth, under ? UNDER : PAST_ROOT);
    return;
  }
  if (row_count >= MAX_ROWS) return;
  struct row *row = &tree.rows[row_count++];
  row->id = (u16)id;
  row->depth = (u8)(depth < MAX_DEPTH ? depth : MAX_DEPTH - 1);
  row->flags = (u8)flags_of(id);
  if (bit(tree.placed, id)) {
    row->flags = (u8)((row->flags & ~ROW_NEW) | ROW_ALIAS);
    return;
  }
  set_bit(tree.placed, id);
  for (u32 k = 0; k < n; k++) visit(children[k], depth + 1, UNDER);
}

/* Which rows have rows under them, and which are the last under their parent. */
static void join_rows(void) {
  for (u32 r = 0; r < row_count; r++) {
    struct row *row = &tree.rows[r];
    if (r + 1 < row_count && tree.rows[r + 1].depth > row->depth) row->flags |= ROW_CHILDREN;
    u32 k = r + 1;
    while (k < row_count && tree.rows[k].depth > row->depth) k++;
    if (k == row_count || tree.rows[k].depth < row->depth) row->flags |= ROW_LAST;
  }
}

/* The class's shards, at its end. */
static void list_shards(void) {
  for (s32 k = creates_from(); k < creates_end() && row_count < MAX_ROWS; k++) {
    const u32 id = created(k);
    if (!is_shard(id) || !revealed(id) || (call(rf_tree_class, 0, kind(), id) & 0xff) != shown_type) continue;
    struct row *row = &tree.rows[row_count++];
    row->id = (u16)id;
    row->depth = 0;
    row->flags = (u8)flags_of(id);
  }
}

/*
 * The site's tree (apps/blacksmith lib/trees.ts): the class's weapons that
 * improve from nothing and the sibling class's that improve into one, by
 * rarity, those that improve into nothing at all last; under each what it
 * improves into of either class. A weapon with two parents is under the
 * first it's met under; under the other it's an alias, with nothing under it.
 * One that only improves from another class's (a randomfu disc's) is a root
 * of its own class's, so every weapon has a place in its class's tree. Only
 * the revealed ones are in it.
 */
static void build(u32 klass) {
  shown_type = class_type[klass];
  shown_sibling = sibling[shown_type];
  ranged = ranged_class(shown_type);
  index_creates();
  count_owned();
  clear(tree.has_parent, sizeof tree.has_parent);
  clear(tree.under, sizeof tree.under);
  clear(tree.from_owned, sizeof tree.from_owned);
  clear(tree.placed, sizeof tree.placed);
  clear(tree.below, sizeof tree.below);
  const u32 n = weapons();
  for (u32 id = 1; id < n; id++) {
    if (!exists(id)) continue;
    const u16 *t = targets(id);
    const u32 above = in_tree(id);
    for (u32 k = 0; k < 5; k++) {
      if (!t[k]) continue;
      set_bit(tree.has_parent, t[k]);
      if (above) set_bit(tree.under, t[k]);
      if (bit(tree.owned_bits, id)) set_bit(tree.from_owned, t[k]);
    }
  }
  for (u32 id = 1; id < n; id++) {
    if (in_tree(id) && can_head(id)) mark_below(id);
  }
  /* The roots, sorted (stably) by whether they lead anywhere, then rarity. */
  u32 count = 0;
  for (u32 pass = 0; pass < 2; pass++) {
    for (u32 id = 1; id < n && count < MAX_ROWS; id++) {
      const u32 t = type_of(id);
      if (pass == 0 ? t != shown_type || bit(tree.under, id)
                    : shown_sibling == NO_CLASS || t != shown_sibling || !improves_into(id, shown_type)) {
        continue;
      }
      if (!name_of(id)) continue;
      const u32 key = root_key(id);
      u32 at = count++;
      while (at) {
        if (root_key(tree.roots[at - 1]) <= key) break;
        tree.roots[at] = tree.roots[at - 1];
        at--;
      }
      tree.roots[at] = (u16)id;
    }
  }
  row_count = 0;
  for (u32 k = 0; k < count; k++) {
    visit(tree.roots[k], 0, AT_ROOT);
  }
  list_shards();
  join_rows();
}

/* --- The tree's state. --- */
static u8 open;
static u32 klass;  /* the class shown, in class_type's order */
static u32 cursor; /* into shown */
static u32 top;    /* the first of shown drawn */
static u8 info;    /* its info is shown, in place of the card on the left */
static u32 page;   /* the info window's page */
static u32 shown_count;
enum { FILTER_ALL, FILTER_NEW, FILTER_WISHLIST };
static u8 filter; /* SELECT's view: all, new only, or wishlisted only */
static u8 before_owned; /* box count of the weapon being crafted, to clear wishlist on craft */

/* A row's branch, folded by its weapon: the rows change when more is revealed. */
static u32 is_folded(u32 r) { return bit(tree.folded, tree.rows[r].id); }
static void set_folded(u32 r, u32 on) {
  const u32 id = tree.rows[r].id;
  if (id >= MAX_WEAPONS) return;
  if (on) tree.folded[id >> 3] |= (u8)(1 << (id & 7));
  else tree.folded[id >> 3] &= (u8) ~(1 << (id & 7));
}

static void list_rows(void) {
  shown_count = 0;
  u32 hide_below = 0xff; /* rows deeper than this are inside a folded branch */
  for (u32 r = 0; r < row_count; r++) {
    const struct row *row = &tree.rows[r];
    if (filter == FILTER_NEW) {
      /* The class's own: the sibling class's at the top have their own view. */
      if ((row->flags & ROW_NEW) && (is_shard(row->id) || type_of(row->id) == shown_type)) {
        tree.shown[shown_count++] = (u16)r;
      }
      continue;
    }
    if (filter == FILTER_WISHLIST) {
      if (!(row->flags & ROW_ALIAS) && !is_shard(row->id) && type_of(row->id) == shown_type &&
          wl_on() && rf_wishlist_has_weapon(ranged, row->id)) {
        tree.shown[shown_count++] = (u16)r;
      }
      continue;
    }
    if (row->depth > hide_below) continue;
    hide_below = 0xff;
    tree.shown[shown_count++] = (u16)r;
    if ((row->flags & ROW_CHILDREN) && is_folded(r)) hide_below = row->depth;
  }
  if (cursor >= shown_count) cursor = shown_count ? shown_count - 1 : 0;
}

static void show_class(u32 k) {
  klass = k;
  cursor = top = 0;
  clear(tree.folded, sizeof tree.folded);
  build(klass);
  list_rows();
}

static u8 *town;
static void sound(u32 event) {
  if (town) call(rf_tree_sfx, (u32)town, event, 0);
}

/* --- Input. --- */
static u32 buttons(void) {
  return call(rf_tree_trigger, (u32)*rf_tree_pad, 0, 0) & 0xffff;
}

/*
 * How × makes a weapon: a create entry, or one of these. What can be done now
 * comes first, improving before creating, until △ picks another.
 */
#define IMPROVE (-1)
#define NO_WAY (-2)
#define UPGRADE (-3) /* a bowgun in the box: the smithy's own Improve, which levels it up and fits its parts */
static s32 picked;    /* △'s, for the row the cursor's on */
static u32 picked_id; /* and its weapon: the list can change under the cursor */
static u32 gunner_owned(u32 id) {
  const u32 type = type_of(id);
  return ranged && (type == LBG || type == HBG) && bit(tree.owned_bits, id);
}
static s32 way_of(const struct row *row) {
  if (picked != NO_WAY && row->id == picked_id) return picked;
  if (row->flags & ROW_CAN_IMPROVE) return IMPROVE;
  if (row->flags & ROW_CAN_CREATE) return create_entry(row->id);
  /* Another of a bowgun in the box is made before its own Improve list, which Improve Weapon has too. */
  if (gunner_owned(row->id)) return UPGRADE;
  if (row->flags & ROW_IMPROVE) return IMPROVE;
  const s32 entry = next_entry(row->id, -1);
  if (entry >= 0) return entry;
  return bit(tree.has_parent, row->id) ? IMPROVE : NO_WAY;
}
/* The one after it, round: itself when there's no other. */
static s32 next_way(const struct row *row) {
  const s32 way = way_of(row);
  if (way == NO_WAY) return way;
  const s32 entry = next_entry(row->id, way == IMPROVE || way == UPGRADE ? -1 : way);
  if (entry >= 0) return entry;
  if (gunner_owned(row->id)) return UPGRADE;
  return bit(tree.has_parent, row->id) ? IMPROVE : next_entry(row->id, -1);
}
static const u16 *materials_of(u32 id, s32 way) {
  static const u16 none[8];
  if (way == UPGRADE) return none;
  return way == IMPROVE ? improve_materials(id) : create_materials(way);
}
/* Whether the hunter can make it that way now. */
static u32 can(const struct row *row, s32 way) {
  if (way == IMPROVE) return (row->flags & ROW_CAN_IMPROVE) != 0;
  if (way == UPGRADE) return 1;
  return way >= 0 && zenny() >= cost(row->id) && creatable(way);
}

/*
 * What a row improves from: the weapon it's under when that's in the box,
 * else the first in the box that improves into it, else the one it's under,
 * or the first at all. The one it's under only counts if it improves into it
 * itself: with one between them that isn't revealed, it doesn't.
 */
static u32 parent_of(u32 r) {
  const struct row *row = &tree.rows[r];
  const u32 id = row->id;
  u32 under = 0;
  if (row->depth) {
    u32 at = r;
    while (at && tree.rows[at].depth >= row->depth) at--;
    under = tree.rows[at].id;
    if (!parents(under, id)) under = 0;
    if (under && bit(tree.owned_bits, under)) return under;
  }
  const u32 n = weapons();
  for (u32 p = 1; p < n; p++) {
    if (!parents(p, id) || !exists(p)) continue;
    if (bit(tree.owned_bits, p)) return p;
    if (!under) under = p;
  }
  return under;
}

/*
 * The box slot a weapon's in, or -1. Improving uses that copy up: one with no
 * decorations if there is one (they'd go to the Item Box, which must have
 * room), and the equipped one only when there's no other.
 */
static s32 slot_of(u32 id) {
  const u32 kind = ranged ? EQUIPMENT_RANGED : EQUIPMENT_MELEE;
  const u32 equipped = *(const u16 *)(save + SAVE_EQUIPPED);
  s32 found = -1;
  u32 best = 0;
  const u8 *slot = save + SAVE_EQUIPMENT;
  for (u32 k = 0; k < EQUIPMENT_SLOTS; k++, slot += EQUIPMENT_BYTES) {
    if (!slot[0] || slot[1] != kind || *(const u16 *)(slot + 2) != id) continue;
    const u16 *set = (const u16 *)(slot + EQUIPMENT_DECORATIONS);
    const u32 worth = k == equipped ? 1 : (set[0] || set[1] || set[2]) ? 2 : 3;
    if (worth <= best) continue;
    best = worth;
    found = (s32)k;
  }
  return found;
}

/*
 * --- Making a weapon: the smithy's own steps, from "make this?" on, set up as
 * × on the weapon in its lists does. Its menus' fields are put back when it's
 * done, for the menu under the tree. ---
 */
static u8 making, upgrading;
static u8 menu[S_END - S_MESSAGE];
static const char *note; /* why × did nothing, until a button's pressed */
static u16 note_weapon;  /* and the weapon named after it, if any */

/* Keeps the menus' fields, or puts them back: all but the task's state and the viewer's. */
static void copy_menu(u8 *object, u32 put_back) {
  for (u32 k = S_MESSAGE; k < S_END; k++) {
    if (k == SMITHY_TASK || k == S_VIEWER || k == S_LOADING) continue;
    if (put_back) object[k] = menu[k - S_MESSAGE];
    else menu[k - S_MESSAGE] = object[k];
  }
}
static void step(const u8 *what, u8 *object) { call(what, (u32)object, 0, 0); }

/*
 * --- The weapon itself, which the info opens on (SELECT turns it to the stats
 * and back): the smithy's own viewer, from its Create screen. It works on the weapon its list's cursor is on,
 * so each frame it's given a list of the one. A weapon's model loads over a few
 * frames, and what's loading can't be left: the smithy takes no buttons until
 * it's there. The tree goes on, but keeps × and ○ until then. Only a model the
 * tree asked for (`viewed`) counts: S_LOADING set with none asked for would
 * never clear, and the tree would keep every button for good. ---
 */
#define VIEW_AFTER 8 /* frames on a weapon before it loads: not each one passed */
static u8 preview;     /* it's shown, while the info is: the player's choice until the tree closes */
static u32 viewed;     /* what's loaded or loading: its kind << 16 | its ID, 0 for none */
static u32 view_next;  /* and what the cursor's on */
static u32 view_wait;
static u8 view_used;   /* the viewer has a model to put away */
static u32 held;       /* the buttons kept till it's loaded */

/*
 * Whether the weapon the cursor's on can be shown: not a shard, whose weapon is drawn by lot, nor
 * while another hunter in the hall has the files a model loads into (hall-smithy.c).
 */
static u32 can_preview(void) {
  return shown_count && !is_shard(tree.rows[tree.shown[cursor]].id) &&
         !(rf_hall_smithy_held && rf_hall_smithy_held());
}
/* Whether □ shows the weapon, not its stats: the player's choice, where it can. */
static u32 previewing(void) {
  return preview && can_preview();
}

static void put_viewer_away(u8 *object) {
  if (view_used) step(rf_tree_viewer, object);
  viewed = view_next = view_used = 0;
}
static void run_viewer(u8 *object) {
  u32 want = 0;
  if (info && previewing()) want = kind() << 16 | tree.rows[tree.shown[cursor]].id;
  if (want != view_next) view_next = want, view_wait = 0;
  if (!viewed) object[S_LOADING] = 0;
  if (!object[S_LOADING] && viewed != want) {
    object[S_VIEWER] = 1;
    viewed = 0;
    if (!want || ++view_wait < VIEW_AFTER) return;
    viewed = want;
    view_used = 1;
    object[S_LOADING] = 1;
  }
  if (!viewed) return;
  static u16 entry[L_BYTES / 2];
  entry[L_KIND / 2] = (u16)(viewed >> 16);
  entry[L_ID / 2] = (u16)viewed;
  u32 *list = (u32 *)(object + SMITHY_LIST), *at = (u32 *)(object + SMITHY_CURSOR);
  u32 *flags = (u32 *)(object + S_FLAGS);
  const u32 was_list = *list, was_at = *at, was_flags = *flags;
  *list = (u32)entry, *at = 0, *flags = was_flags & ~(u32)FLAG_SKILLS;
  step(rf_tree_view, object);
  *list = was_list, *at = was_at, *flags = was_flags;
}
/* The buttons, but for those that would leave a model loading: they wait for it. */
static u32 take_buttons(const u8 *object) {
  const u32 b = buttons(), loading = viewed && object[S_LOADING];
  if (!held && !(loading && (b & (rf_confirm_button() | rf_back_button())))) return b;
  if (!held) held = b;
  if (loading) return 0;
  const u32 kept = held;
  held = 0;
  return kept;
}

/* Puts the list's cursor on a weapon (of a create entry, if that's 0 or more); 0 if it can't be picked. */
static u32 point_at(u8 *object, u32 id, s32 entry) {
  const u32 kind = ranged ? EQUIPMENT_RANGED : EQUIPMENT_MELEE;
  const u8 *l = *(const u8 **)(object + SMITHY_LIST);
  const s32 n = *(const s32 *)(object + SMITHY_COUNT);
  for (s32 k = 0; k < n; k++, l += L_BYTES) {
    if (*(const u16 *)(l + L_KIND) != kind || *(const u16 *)(l + L_ID) != id) continue;
    if (entry >= 0 && *(const u16 *)(l + L_ENTRY) != entry) continue;
    if (*(const s16 *)(l + L_GREY)) return 0;
    *(s32 *)(object + SMITHY_CURSOR) = k;
    *(s16 *)(object + SMITHY_LIST_ROW) = (s16)(k % LIST_ROWS);
    *(s16 *)(object + SMITHY_LIST_PAGE) = (s16)(k / LIST_ROWS);
    return 1;
  }
  return 0;
}

/* Create's class list: two classes a row, then every ranged weapon. */
static u32 class_row(u32 type) {
  if (type == GS || type == LS) return 0;
  if (type == SNS || type == DB) return 1;
  if (type == HAMMER || type == HH) return 2;
  if (type == LANCE || type == GL) return 3;
  return 4;
}

/* How many copies of a weapon are in the equipment box. */
static u32 owned_count(u32 id) {
  const u32 k = kind();
  const u8 *slot = save + SAVE_EQUIPMENT;
  u32 n = 0;
  for (u32 i = 0; i < EQUIPMENT_SLOTS; i++, slot += EQUIPMENT_BYTES) {
    if (slot[0] && slot[1] == k && *(const u16 *)(slot + 2) == id) n++;
  }
  return n;
}

/* Has the smithy ask whether to make a row's weapon that way; 0, with nothing changed, if it wouldn't. */
static u32 ask(u8 *object, u32 r, s32 way) {
  const u32 id = tree.rows[r].id;
  before_owned = (u8)owned_count(id);
  const u32 improve = way == IMPROVE, upgrade = way == UPGRADE;
  const s32 slot = improve ? slot_of(parent_of(r)) : upgrade ? slot_of(id) : 0;
  if (slot < 0) return 0;
  copy_menu(object, 0);
  u32 *flags = (u32 *)(object + S_FLAGS);
  object[SMITHY_MENU2] = (u8)(improve | upgrade);
  object[S_CLASS_ROW] = (u8)class_row(is_shard(id) ? shown_type : type_of(id));
  object[S_PAGE] = object[S_NO] = 0;
  object[SMITHY_QUIET] = 1;
  *(s32 *)(object + S_SLOT) = slot;
  *(s32 *)(object + SMITHY_CURSOR) = 0;
  *(s16 *)(object + SMITHY_LIST_PAGE) = 0;
  /* The flags' 1, the second menu's, stays on: the title is Create or Improve Weapon. */
  *flags &= ~(u32)FLAG_SKILLS;
  step(rf_tree_list, object);
  step(rf_tree_viewer, object);
  viewed = view_next = view_used = 0;
  *(u32 *)(object + SMITHY_SLIDE) = 6;
  if (improve || upgrade) {
    /* The list is the box, its cursor on the slot; then what its weapon improves into. */
    step(rf_tree_choose, object);
    *flags &= ~(u32)FLAG_BOX;
    step(rf_tree_viewer, object);
  }
  if (upgrade) {
    /* What × on the bowgun in Improve's box shows: its own list of upgrades. */
    object[SMITHY_STEP] = STEP_TARGETS;
    making = upgrading = 1;
    return 1;
  }
  if (!point_at(object, id, way)) {
    copy_menu(object, 1);
    return 0;
  }
  step(improve ? rf_tree_target : rf_tree_choose, object);
  *flags |= FLAG_ASKING;
  object[S_NO] = 0;
  object[SMITHY_STEP] = STEP_ASK;
  making = 1;
  return 1;
}

/* The smithy's done with it (made, No, or no room for its decorations): back to the tree. */
static void made(u8 *object) {
  making = upgrading = 0;
  copy_menu(object, 1);
  const struct row *was = &tree.rows[tree.shown[cursor]];
  const u32 id = was->id, alias = was->flags & ROW_ALIAS;
  if (!is_shard(id) && rf_wishlist_crafted_weapon && owned_count(id) > before_owned) {
    rf_wishlist_crafted_weapon(ranged, id);
  }
  count_items();
  scan();
  build(klass);
  list_rows();
  /* The cursor stays on its weapon: more may be revealed above it. */
  for (u32 k = 0; k < shown_count; k++) {
    const struct row *row = &tree.rows[tree.shown[k]];
    if (row->id == id && (u32)(row->flags & ROW_ALIAS) == alias) cursor = k;
  }
}

/* A weapon of the class's table as a box slot has it, with nothing in its slots. */
static const u8 *piece_of(u32 id) {
  static u16 piece[EQUIPMENT_BYTES / 2];
  piece[0] = (u16)(1 | (kind() << 8));
  piece[1] = (u16)id;
  return (const u8 *)piece;
}
/* How many pages its info has: two, and four for a Bowgun's shots or a Bow's charges and coatings. */
static u32 info_pages(u32 id) {
  if (is_shard(id)) return 1;
  const u32 n = call(rf_tree_card_pages, (u32)*rf_tree_hud, (u32)piece_of(id), 0) & 0xff;
  return n ? n : 1;
}

/* Whether the game doesn't have a weapon for the hunter yet (G rank's), though they have what it takes. */
static u32 locked(const struct row *row, s32 way) {
  return way >= 0 && zenny() >= cost(row->id) && enough(create_materials(way));
}

static void open_tree(void) {
  open = 1;
  info = 0;
  preview = 1;
  viewed = view_next = view_used = held = 0;
  note = 0;
  note_weapon = 0;
  picked = NO_WAY;
  filter = FILTER_ALL;
  count_items();
  scan();
  show_class(klass < CLASSES ? klass : 0);
}

/* The next class from k in a direction (1 or CLASSES - 1) matching `mask`, or k. */
static u32 next_class_in(u32 mask, u32 k, u32 step) {
  for (u32 n = 1; n < CLASSES; n++) {
    const u32 c = (k + n * step) % CLASSES;
    if ((mask >> c) & 1) return c;
  }
  return k;
}
/* Restores the full tree, keeping the cursor on its row. */
static void show_all_rows(void) {
  const u32 r = shown_count ? tree.shown[cursor] : 0;
  filter = FILTER_ALL;
  list_rows();
  for (u32 k = 0; k < shown_count; k++) {
    if (tree.shown[k] == r) cursor = k;
  }
}
/* Switches into a filtered view (`FILTER_NEW` or `FILTER_WISHLIST`). */
static void enter_filter(u8 next, u32 mask) {
  filter = next;
  if ((mask >> klass) & 1) {
    cursor = top = 0;
    list_rows();
  } else {
    show_class(next_class_in(mask, klass, 1));
  }
}
/* SELECT: cycles All -> New (if on) -> Wishlist (if on) -> All. */
static void toggle_filter(void) {
  scan();
  if (filter == FILTER_ALL) {
    if (new_on() && new_classes) {
      enter_filter(FILTER_NEW, new_classes);
      sound(SFX_CONFIRM);
      return;
    }
    if (wl_on() && wl_classes) {
      enter_filter(FILTER_WISHLIST, wl_classes);
      sound(SFX_CONFIRM);
      return;
    }
    note = new_on() ? "Nothing new" : "Wishlist is empty";
    sound(SFX_REFUSE);
    return;
  }
  if (filter == FILTER_NEW && wl_on() && wl_classes) {
    enter_filter(FILTER_WISHLIST, wl_classes);
    sound(SFX_CONFIRM);
    return;
  }
  show_all_rows();
  sound(SFX_BACK);
}

/* For new-gear.c: whether the smithy lists a weapon new to the hunter now, and whether the tree's showing. */
u32 rf_weapon_tree_new(void) {
  if (!save || !new_on()) return 0;
  count_items();
  scan();
  return new_classes != 0;
}
u32 rf_weapon_tree_open(void) { return open; }
/* Back to Weaponcraft's menu, which the tree was opened from. */
static void close_tree(u8 *object) {
  put_viewer_away(object);
  open = 0;
}

static void press(u8 *object, u32 b) {
  if (info && (b & (rf_back_button() | RF_BUTTON_SQUARE))) {
    sound(SFX_BACK);
    info = 0;
    return;
  }
  if (b & rf_back_button()) {
    sound(SFX_BACK);
    close_tree(object);
    return;
  }
  if (info && (b & RF_BUTTON_SELECT)) {
    if (!can_preview()) return;
    preview = !preview;
    sound(preview ? SFX_BACK : SFX_CONFIRM);
    return;
  }
  if ((new_on() || wl_on()) && (b & RF_BUTTON_SELECT)) {
    toggle_filter();
    return;
  }
  if (b & (RF_BUTTON_L | RF_BUTTON_R)) {
    const u32 step = (b & RF_BUTTON_R) ? 1 : CLASSES - 1;
    scan();
    const u32 next = filter == FILTER_NEW       ? next_class_in(new_classes, klass, step)
                     : filter == FILTER_WISHLIST ? next_class_in(wl_classes, klass, step)
                                                : (klass + step) % CLASSES;
    show_class(next);
    sound(SFX_CURSOR);
    return;
  }
  if (!shown_count) return;
  const u32 r = tree.shown[cursor];
  const struct row *row = &tree.rows[r];
  if (rf_wishlist_toggle_weapon && (b & RF_BUTTON_START)) {
    if (is_shard(row->id)) {
      note = "Shards can't be wishlisted";
      sound(SFX_REFUSE);
      return;
    }
    s32 way = way_of(row);
    if (way == UPGRADE) {
      way = next_entry(row->id, -1);
      if (way < 0) way = NO_WAY;
    }
    if (way == NO_WAY && !(wl_on() && rf_wishlist_has_weapon(ranged, row->id))) {
      note = "Not made at the smithy";
      sound(SFX_REFUSE);
      return;
    }
    const s32 res = rf_wishlist_toggle_weapon(ranged, row->id, way);
    if (res < 0) {
      note = "Wishlist is full";
      sound(SFX_REFUSE);
    } else {
      scan();
      if (filter == FILTER_WISHLIST && !res) {
        list_rows();
        if (!shown_count) show_all_rows();
      }
      sound(res ? SFX_CONFIRM : SFX_BACK);
    }
    return;
  }
  if (b & rf_confirm_button()) {
    const s32 way = way_of(row);
    if (!can(row, way)) {
      if (locked(row, way)) {
        note = "Not available yet";
      } else if (way == IMPROVE && !(row->flags & ROW_IMPROVE)) {
        /* What it improves from isn't in the box: its materials alone don't make it. */
        note_weapon = (u16)parent_of(r);
        if (note_weapon) note = "Needs ";
      }
      sound(SFX_REFUSE);
    } else if (ask(object, r, way)) {
      sound(SFX_CONFIRM);
    } else {
      /* The hunter has what it takes: a weapon's only refused for want of a free slot. */
      if (way >= 0) note = "Your box is full";
      sound(SFX_REFUSE);
    }
    return;
  }
  if (b & RF_BUTTON_SQUARE) {
    info = 1;
    page = 0;
    sound(SFX_CONFIRM);
    return;
  }
  if (b & RF_BUTTON_TRIANGLE) {
    const s32 way = next_way(row);
    if (way == way_of(row)) return;
    picked = way;
    picked_id = row->id;
    sound(SFX_CURSOR);
    return;
  }
  if (info && (b & (RF_BUTTON_LEFT | RF_BUTTON_RIGHT))) {
    if (previewing()) return;
    const u32 n = info_pages(row->id);
    if (n < 2) return;
    page = (b & RF_BUTTON_RIGHT) ? (page + 1) % n : (page + n - 1) % n;
    sound(SFX_CURSOR);
    return;
  }
  if (b & RF_BUTTON_UP) {
    cursor = cursor ? cursor - 1 : shown_count - 1;
    sound(SFX_CURSOR);
  } else if (b & RF_BUTTON_DOWN) {
    cursor = cursor + 1 < shown_count ? cursor + 1 : 0;
    sound(SFX_CURSOR);
  } else if (filter != FILTER_ALL) {
    /* A flat list: nothing to fold. */
  } else if (b & RF_BUTTON_LEFT) {
    if ((row->flags & ROW_CHILDREN) && !is_folded(r)) {
      set_folded(r, 1);
      list_rows();
    } else if (row->depth) {
      /* Up to its parent: the nearest row above that's a level up. */
      u32 at = cursor;
      while (at && tree.rows[tree.shown[at]].depth >= row->depth) at--;
      cursor = at;
    }
    sound(SFX_CURSOR);
  } else if (b & RF_BUTTON_RIGHT) {
    if ((row->flags & ROW_CHILDREN) && is_folded(r)) {
      set_folded(r, 0);
      list_rows();
    } else if ((row->flags & ROW_CHILDREN) && cursor + 1 < shown_count) {
      cursor++;
    }
    sound(SFX_CURSOR);
  }
}
static void run(u8 *object, u32 b) {
  const u32 was_class = klass, was = cursor;
  if (b) {
    note = 0;
    note_weapon = 0;
  }
  press(object, b);
  if (klass != was_class || cursor != was) picked = NO_WAY;
}

/* --- A weapon's attack, from its record. --- */
static u32 attack_of(u32 id) {
  const u32 type = type_of(id);
  const u32 mod = type < CLASSES ? ((const u32 *)rf_tree_class_mods)[type] : 100;
  return (*(const u16 *)(record(id) + (ranged ? G_ATTACK : M_ATTACK)) * mod + 50) / 100;
}

/*
 * --- Drawing, as the game's Create screen: its title bar and zenny box at
 * the top, the list window on the right (the class its title, the page
 * indicator for the class, the green cursor bar), the chosen weapon in the
 * windows on the left. The game's own routines draw the frames, bar, icons,
 * text, slots and sharpness gauge; the tree's lines and the pips are fills.
 * ---
 */
static u8 *hud;
static void fill(s32 x, s32 y, s32 w, s32 h, u32 rgb) {
  if (w <= 0 || h <= 0) return;
  rf_call9(rf_fill, (u32)hud, (u32)x, (u32)y, (u32)w, (u32)h, rgb >> 16, (rgb >> 8) & 0xff,
           rgb & 0xff, 0xff);
}

/*
 * Text, as bestiary.c prints it: a line built, then printed with the
 * code-reading print, its first colour set on the printer (a leading code
 * would cost an empty run of the printer's 128 a layer a frame).
 */
#define GLYPH 14
#define ADVANCE 7 /* a column of the 14-point font */
#define SMALL 12
static char line[128];
static u32 used;
static const char percent_s[] = "%s";
static void put(const char *s) {
  while (*s && used < sizeof line - 1) line[used++] = *s++;
  line[used] = 0;
}
/*
 * At most `room` columns of `s`, whole characters of its UTF-8: one of three
 * bytes or more (the JP discs' names) is two columns wide.
 */
static void put_cut(const char *s, s32 room) {
  while (s && *s) {
    const u8 c = (u8)*s;
    u32 bytes = c < 0x80 ? 1 : c < 0xe0 ? 2 : c < 0xf0 ? 3 : 4;
    room -= bytes < 3 ? 1 : 2;
    if (room < 0 || used + bytes > sizeof line - 1) break;
    while (bytes-- && *s) line[used++] = *s++;
  }
  line[used] = 0;
}
static void number(u32 n) {
  char digits[10];
  u32 k = 0;
  do digits[k++] = (char)('0' + n % 10), n /= 10;
  while (n && k < sizeof digits);
  while (k && used < sizeof line - 1) line[used++] = digits[--k];
  line[used] = 0;
}
static void print_in(s32 x, s32 y, u32 colour, u32 size) {
  for (u32 k = 0; k + 1 < used; k++) {
    if (line[k] == '~' && line[k + 1] == 'C') {
      put("~C00");
      break;
    }
  }
  u8 *printer = *rf_printer;
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = (u8)size;
  printer[PRINTER_COLOUR] = (u8)colour;
  rf_call8(rf_print, (u32)printer, (u32)x, (u32)y, (u32)percent_s, (u32)line, 0, 0, 0);
  used = 0;
  line[0] = 0;
}
static void print(s32 x, s32 y, u32 colour) { print_in(x, y, colour, GLYPH); }
/* The line, ending at `right`. */
static void print_right(s32 right, s32 y, u32 colour) {
  print(right - (s32)used * ADVANCE, y, colour);
}

/* Text colours (packages/randomfu/src/hints/style.ts); the game's lists use white and grey. */
#define WHITE 0
#define ATTRIBUTE 3 /* the game's green for a weapon's element */
#define YELLOW 5
#define GREY 10
#define RED 19
#define GREEN 20

/* The game's order of elements and statuses (read's code), and the dual-element table's flag for each. */
#define ELEMENTS 8
static const char *const element_names[ELEMENTS] = {"Fire", "Water",  "Thunder",   "Dragon",
                                                     "Ice",  "Poison", "Paralysis", "Sleep"};
static const u16 element_flags[ELEMENTS] = {0x10, 0x20, 0x40, 0x100, 0x80, 0x2, 0x4, 0x1};
#define SPECIAL_AFFINITY 8 /* special's code for it, after the elements' */
#define LINE 0x8a7c60 /* the tree's lines */
#define THUMB 0xe8e0d0 /* the scroll bar's */
#define TRACK 0x302c26

/*
 * The layout (480 x 272), the Create screen's: its list window (x 232, 240
 * wide) is wider here for the tree, and the window on the left narrower; with
 * the info shown they're nearly the other way round, as its lines need 240.
 * Twelve rows end at y 240, clear of the window's bottom edge (248 on).
 */
#define TITLE_X 220 /* the title bar */
#define TITLE_W 140
#define TITLE_H 24
static s32 list_x; /* the list's left edge: 216, or 248 right of the info */
#define LIST_RIGHT 472
#define LIST_Y 24
#define LIST_W (LIST_RIGHT - list_x)
#define LIST_H 232
#define PAGES_X 410 /* the page indicator, as the Create list's, on its title row */
#define ROWS_Y 48
#define ROW_H 16
#define ROWS 12
#define TREE_X (list_x + 10) /* a root's icon */
#define INDENT 10
#define ICON 16
#define NAME_GAP 18 /* from a row's icon to its name */
#define NAME_RIGHT (LIST_RIGHT - 12)
#define INFO_X 8
#define INFO_W 208
#define INFO_IN (INFO_X + 8)
#define INFO_RIGHT (INFO_X + INFO_W - 8)
#define COST_Y (LIST_Y + LIST_H - 26) /* what × takes, in the window's bottom corners */
#define HELP_Y 258
#define HELP_RIGHT 472 /* the windows' right edge */
#define HELP_COLUMNS 75 /* from there to the left one's */
#define ALPHA 0xff

static void weapon_icon(u32 id, s32 x, s32 y, u32 size, u32 dim) {
  rf_call9(rf_equipment_icon, (u32)hud, kind(), id, (u32)x, (u32)y, size, size, ALPHA, dim);
}
static void item_icon(u32 item, s32 x, s32 y) {
  rf_call8(rf_item_icon, (u32)hud, item, (u32)x, (u32)y, ICON, ICON, 0, ALPHA);
}
/* A title bar or a window's frame. */
static void panel(const u8 *what, u32 x, u32 y, u32 w, u32 h) {
  rf_call8(what, (u32)hud, x, y, w, h, ALPHA, 0, 0);
}
static void draw_top(void) {
  panel(rf_tree_title_bar, TITLE_X, 0, TITLE_W, TITLE_H);
  put("Weapon Tree");
  print(TITLE_X + (TITLE_W - (s32)used * ADVANCE) / 2, 5, WHITE);
  call(rf_tree_zenny, (u32)hud, 0, 0);
}

/*
 * Which of a row's ancestors' lines run on past it: bit j for the one at
 * level j (the ancestor at depth j + 1), when a later row of the class at
 * that depth comes before any shallower one (a later sibling of it).
 */
static u32 lines_of(u32 r) {
  u32 lowest = tree.rows[r].depth, lines = 0;
  for (u32 k = r + 1; k < row_count && lowest > 1; k++) {
    const u32 d = tree.rows[k].depth;
    if (d >= lowest) continue;
    if (d >= 1) lines |= 1u << (d - 1);
    lowest = d;
  }
  return lines;
}

/* A row's lines, as the site draws its tree's: down from each parent's icon, across to the row's. */
static void connectors(u32 r, const struct row *row, s32 y) {
  const u32 lines = row->depth > 1 ? lines_of(r) : 0;
  for (u32 j = 0; j + 1 < row->depth; j++) {
    if ((lines >> j) & 1) fill(TREE_X + (s32)j * INDENT + 5, y - 1, 1, ROW_H, LINE);
  }
  if (!row->depth) return;
  const s32 x = TREE_X + (s32)(row->depth - 1) * INDENT + 5;
  fill(x, y - 1, 1, (row->flags & ROW_LAST) ? 8 : ROW_H, LINE);
  fill(x + 1, y + 7, INDENT - 2, 1, LINE);
}

/* A row's colour: green owned, white makeable now, grey otherwise (as the game greys its list). */
static u32 row_colour(const struct row *row) {
  if (row->flags & ROW_ALIAS) return GREY;
  if (row->flags & ROW_OWNED) return GREEN;
  return (row->flags & ROW_MAKE) ? WHITE : GREY;
}

/* A shard's is its item's. */
static const char *row_name(u32 id) {
  if (!is_shard(id)) return name_of(id);
  const u32 k = id - FIRST_SHARD;
  return k < SHARDS ? ((name_fn)rf_tree_item_name)(save, shard_items[k]) : SHARD_NAME;
}

static void draw_list(void) {
  if (cursor < top) top = cursor;
  if (cursor >= top + ROWS) top = cursor - ROWS + 1;
  if (shown_count <= ROWS) top = 0;
  rf_list l;
  l.x = (u16)list_x, l.y = LIST_Y, l.w = (u16)LIST_W, l.h = LIST_H;
  l.glyph_w = l.glyph_h = GLYPH;
  l.colour = 0, l.style = 6;
  l.text_x = (s16)(list_x + 32), l.text_y = ROWS_Y;
  l.line_height = ROW_H, l.rows = 8;
  l.names = 0;
  l.flags = 0xcc00c040;
  l.bar_x = (u16)(list_x + 8), l.bar_y = ROWS_Y - 2, l.bar_w = (u16)(LIST_W - 16), l.bar_h = ROW_H + 2;
  l.title_x = (u16)(list_x + 8), l.title_y = LIST_Y + 8;
  rf_call8(rf_box, (u32)hud, (u32)&l, 0, shown_count ? cursor - top : (u32)-1, ALPHA, 0, 0, 0);
  put(class_names[klass]);
  /* The cursor's on it: seen, though its badge stays until the tree's built again. */
  if (shown_count) {
    const struct row *at = &tree.rows[tree.shown[cursor]];
    if ((at->flags & ROW_NEW) && !bit_at(seen_bits(), seen_index(at->id))) {
      see(at->id);
      scan(); /* the class's title loses its mark with its last new weapon */
    }
  }
  const s32 title_end = l.title_x + (s32)used * ADVANCE;
  print(l.title_x, l.title_y, YELLOW);
  s32 mark_x = title_end + 6;
  if (new_on() && ((new_classes >> klass) & 1)) {
    rf_new_badge(hud, mark_x, l.title_y + 1);
    mark_x += RF_NEW_BADGE_W + 4;
  }
  if (filter == FILTER_WISHLIST && rf_wishlist_star) {
    rf_wishlist_star(hud, mark_x, l.title_y + 3, ALPHA);
  }
  rf_call8(rf_tree_pages, (u32)hud, PAGES_X, l.title_y, klass, CLASSES, 0, 0, 0);
  if (!shown_count) {
    put(filter == FILTER_NEW ? "Nothing new" : filter == FILTER_WISHLIST ? "No wishlisted" : "No weapons");
    print(TREE_X, ROWS_Y, GREY);
    return;
  }
  for (u32 n = 0; n < ROWS && top + n < shown_count; n++) {
    const u32 r = tree.shown[top + n];
    const struct row *row = &tree.rows[r];
    const s32 y = ROWS_Y + (s32)n * ROW_H;
    const u32 flat = filter != FILTER_ALL;
    if (!flat) connectors(r, row, y);
    const s32 x = TREE_X + (flat ? 0 : (s32)row->depth * INDENT);
    weapon_icon(row->id, x, y - 1, ICON, (row->flags & ROW_ALIAS) != 0);
    const u32 colour = row_colour(row);
    const u32 more = !flat && (row->flags & ROW_CHILDREN) && is_folded(r);
    const u32 badge = (row->flags & ROW_NEW) != 0;
    const u32 starred = !is_shard(row->id) && wl_on() && rf_wishlist_has_weapon(ranged, row->id);
    s32 right = NAME_RIGHT;
    if (badge) right -= RF_NEW_BADGE_W + 4;
    if (starred) right -= RF_WISHLIST_STAR_W + 2;
    s32 room = (right - (x + NAME_GAP)) / ADVANCE - (more ? 2 : 0);
    if (room < 1) room = 1;
    put_cut(row_name(row->id), room);
    /* A folded branch: a yellow + after its name. */
    if (more) put(" ~C05+");
    print(x + NAME_GAP, y, colour);
    if (badge) rf_new_badge(hud, NAME_RIGHT - RF_NEW_BADGE_W, y);
    if (starred && rf_wishlist_star) {
      rf_wishlist_star(hud, (badge ? NAME_RIGHT - RF_NEW_BADGE_W - 4 : NAME_RIGHT) - RF_WISHLIST_STAR_W,
                       y + 3, ALPHA);
    }
  }
  /* The scroll bar, inside the list's right edge. */
  if (shown_count > ROWS) {
    const s32 track = ROWS * ROW_H, x = LIST_RIGHT - 7;
    s32 thumb = track * ROWS / (s32)shown_count;
    if (thumb < 8) thumb = 8;
    fill(x, ROWS_Y - 2, 2, track, TRACK);
    fill(x, ROWS_Y - 2 + (track - thumb) * (s32)top / (s32)(shown_count - ROWS), 2, thumb, THUMB);
  }
}

static void put_colour(u32 n) {
  put("~C");
  if (n < 10) put("0");
  number(n);
}
/* Its rarity's text colour. */
static u32 tint_of(u32 id) {
  const u32 r = is_shard(id) ? SHARD_RARITY : rarity(id);
  return call(rf_tree_rarity_colour, (u32)hud, r - 1, 0) & 0xff;
}

/*
 * Materials, as a row of their icons, each with a pip in its top left corner
 * as Improve pips marks the box's weapons: green when the pouch and box hold
 * enough, red when short, in colour-blind mode's green and red of the items'
 * icons when that's on. draw_more has their names and counts.
 */
#define PIP 3
static const u32 pip_colours[3][2] = {
    /* enough, short: the game's own colours, red-green, blue-yellow */
    {0x3cc83c, 0xd23c3c},
    {0xb3e2ae, 0xec4c23},
    {0x5ecf8d, 0xff4c4d},
};
#define MATERIAL_STEP 22
static void draw_materials(const u16 *materials, s32 right, s32 y) {
  const u32 mode = rf_colour_blind ? rf_colour_blind() : 0;
  const u32 *colours = pip_colours[mode < 3 ? mode : 0];
  s32 x = right - ICON;
  for (u32 k = 4; k--;) {
    const u32 item = materials[k * 2], amount = materials[k * 2 + 1];
    if (!item) continue;
    item_icon(item, x, y - 1);
    fill(x, y - 1, PIP + 2, PIP + 2, 0x101010);
    fill(x + 1, y, PIP, PIP, colours[have(item) < amount]);
    x -= MATERIAL_STEP;
  }
}

/* What × takes besides materials; says so when the smithy doesn't make it. */
static void draw_cost(u32 id, s32 way, s32 y) {
  if (way == NO_WAY) {
    put("Not made at the smithy");
    print(INFO_IN, y, GREY);
    return;
  }
  if (way == UPGRADE) {
    put("Upgrade at the smithy");
    print(INFO_IN, y, WHITE);
    return;
  }
  number(cost(id));
  put("z");
  print(INFO_IN, y, zenny() >= cost(id) ? WHITE : RED);
}
/* Why × did nothing, across the window to `right`: the longest names the game has fit whole. */
static void draw_note(s32 right, s32 y) {
  put(note);
  if (note_weapon) put_cut(name_of(note_weapon), (right - INFO_IN) / ADVANCE - (s32)used);
  print(INFO_IN, y, RED);
}
static void draw_owned(const struct row *row, s32 right, s32 y) {
  if (!(row->flags & ROW_OWNED)) return;
  put("In your box");
  print_right(right, y, GREEN);
}

/*
 * The weapon card, as the game's (EU 0x0881EE84): a 24-pixel icon, a yellow
 * colon and the name in its rarity's colour; under them the labels in yellow
 * with a colon, 16 apart, their values from the ninth column; the elements
 * green, in lines of their own.
 */
#define CARD_ICON 24
#define CARD_NAME 28 /* from the icon to the name */
#define CARD_ROWS 32 /* and down to the first line */
#define CARD_VALUE (8 * ADVANCE)
#define GAUGE_W 98 /* with "+1" after it when the hunter's skills change the weapon's */
#define GAUGE_X (INFO_RIGHT - 2 * ADVANCE - GAUGE_W)
static s32 card_y;
static void label(const char *s) {
  put(s);
  print(INFO_IN, card_y, YELLOW);
}
/* Its icon, name and attack: all there is to a shard's. */
static void draw_head(u32 id, s32 right) {
  card_y = LIST_Y + 8;
  weapon_icon(id, INFO_IN, card_y, CARD_ICON, 0);
  put(": ");
  put_colour(tint_of(id));
  put_cut(is_shard(id) ? SHARD_NAME : name_of(id), (right - INFO_IN - CARD_NAME) / ADVANCE - 2);
  print(INFO_IN + CARD_NAME, card_y + 4, YELLOW);
  card_y += CARD_ROWS;
  label("Attack:");
  if (is_shard(id)) put("???");
  else number(attack_of(id));
  print_right(INFO_IN + CARD_VALUE + 4 * ADVANCE, card_y, WHITE);
  card_y += ROW_H;
}

/*
 * A weapon's info, in place of its card: the game's info window on top, and
 * the Create screen's window of what it takes under it, the zenny where that
 * has the weapon's name.
 */
#define CARD_SIZE 2 /* 240 x 126 */
#define MORE_W 240
#define CARD_H 126
#define TAKES_H 104
#define TAKES_Y (LIST_Y + LIST_H - TAKES_H)
static void draw_more(void) {
  const struct row *row = &tree.rows[tree.shown[cursor]];
  const u32 id = row->id;
  if (is_shard(id)) {
    panel(rf_tree_frame, INFO_X, LIST_Y, MORE_W, CARD_H);
    draw_head(id, INFO_X + MORE_W - 8);
  } else if (*(const u32 *)(hud + HUD_HUNTER)) {
    const u32 n = info_pages(id);
    if (page >= n) page = n - 1;
    rf_call8(rf_tree_card, (u32)hud, (u32)piece_of(id), INFO_X, LIST_Y, page, 0, CARD_SIZE, 0);
  }
  panel(rf_tree_frame, INFO_X, TAKES_Y, MORE_W, TAKES_H);
  const s32 way = way_of(row);
  s32 y = TAKES_Y + 10;
  if (note) {
    draw_note(INFO_X + MORE_W - 8, y); /* in the zenny's place */
  } else {
    draw_cost(id, way, y);
    draw_owned(row, INFO_X + MORE_W - 12, y);
  }
  if (way == NO_WAY) return;
  const u16 *materials = materials_of(id, way);
  y += ROW_H + 6;
  for (u32 k = 0; k < 4; k++) {
    if (!materials[k * 2]) continue;
    u8 *printer = *rf_printer;
    printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = GLYPH;
    printer[PRINTER_COLOUR] = WHITE;
    rf_call8(rf_tree_material, (u32)hud, INFO_IN, (u32)y, materials[k * 2], materials[k * 2 + 1], 0, 0, 0);
    y += ROW_H;
  }
}

/*
 * The weapon itself, as the Create screen shows it: the game draws it at a
 * place of its own, inside that screen's lower window. Its name, attack and what × takes
 * are in the window above.
 */
#define VIEW_W 224
#define HEAD_H 80
#define VIEW_Y (LIST_Y + HEAD_H)
#define VIEW_H (LIST_H - HEAD_H)
#define VIEW_LAYER 16 /* of the 3D drawing's, over the HUD's windows */
static void draw_preview(const u8 *object) {
  const struct row *row = &tree.rows[tree.shown[cursor]];
  const u32 id = row->id;
  const s32 right = INFO_X + VIEW_W - 8;
  panel(rf_tree_frame, INFO_X, LIST_Y, VIEW_W, HEAD_H);
  draw_head(id, right);
  const s32 way = way_of(row);
  if (note) draw_note(right, card_y);
  else draw_cost(id, way, card_y);
  if (!note && way != NO_WAY) draw_materials(materials_of(id, way), right, card_y);
  panel(rf_tree_frame, INFO_X, VIEW_Y, VIEW_W, VIEW_H);
  if (viewed && viewed == view_next && !object[S_VIEWER] && !object[S_LOADING]) {
    rf_call8(rf_tree_queue, (u32)*rf_tree_drawer, VIEW_LAYER, *(const u32 *)(object + S_MODEL), 1, 0, 0, 0, 0);
  }
}

static void attribute(u32 code, s32 value) {
  if (code >= ELEMENTS || value <= 0) return;
  put(element_names[code]);
  put(" Attrib: ");
  number((u32)value * (rf_true_values_on && rf_true_values_on() ? 1 : 10));
  print(INFO_IN, card_y, ATTRIBUTE);
  card_y += ROW_H;
}
/* Its elements, defence and affinity, with the hunter's skills, as the card works them out. */
static void draw_attributes(u32 id, u32 hunter) {
  const u32 piece = (u32)piece_of(id);
  s16 value = 0, code = -1, defence = 0;
  s32 values[2] = {0, 0};
  u32 codes[2] = {ELEMENTS, ELEMENTS};
  call(rf_tree_keep, (u32)hud, hunter, 0);
  call(rf_tree_hold, (u32)hud, hunter, piece);
  rf_call8(rf_tree_read, (u32)hud, hunter, piece, (u32)&value, (u32)&code, (u32)&defence, 0, 0);
  if (code >= 0) codes[0] = (u32)code, values[0] = value;
  const u16 *dual = (const u16 *)rf_tree_dual;
  for (u32 k = 0; !ranged && k < DUALS; k++, dual += DUAL_BYTES / 2) {
    if (dual[0] != id || !dual[1]) continue;
    for (u32 n = 0; n < 2; n++) {
      const u32 flag = dual[1 + n * 2];
      for (codes[n] = 0; codes[n] < ELEMENTS && element_flags[codes[n]] != flag;) codes[n]++;
      values[n] = (s16)call(rf_tree_scale, hunter, flag, dual[2 + n * 2]);
    }
  }
  s32 affinity = 0;
  if ((call(rf_tree_keen, (u32)hud, hunter, 0) & 0xff) == 1) {
    affinity = (s16)call(rf_tree_special, hunter, SPECIAL_AFFINITY, 0);
  }
  call(rf_tree_restore, (u32)hud, hunter, 0);
  attribute(codes[0], values[0]);
  attribute(codes[1], values[1]);
  if (defence) {
    put(defence < 0 ? "Defense-" : "Defense+");
    number((u32)(defence < 0 ? -defence : defence));
    print(INFO_IN, card_y, WHITE);
    card_y += ROW_H;
  }
  label("Affinity:");
  if (affinity < 0) put("-");
  number((u32)(affinity < 0 ? -affinity : affinity));
  put("%");
  print(INFO_IN + CARD_VALUE + 2 * ADVANCE, card_y, WHITE);
  card_y += ROW_H;
}

/* The rest of a weapon's card. */
static void draw_stats(const struct row *row, u32 hunter) {
  const u32 id = row->id;
  if (!ranged && hunter) {
    label("Sharpness:");
    rf_call8(rf_tree_gauge, (u32)hud, hunter, (u32)piece_of(id), GAUGE_X, (u32)(card_y - 1), 0, 0, 0);
    card_y += ROW_H;
  }
  if (hunter) draw_attributes(id, hunter);
  label("Rarity:");
  number(rarity(id));
  print(INFO_IN + CARD_VALUE, card_y, tint_of(id));
  draw_owned(row, INFO_RIGHT, card_y);
  card_y += ROW_H;
  /* The game draws them right of its own six columns of "Slots:"; a longer word moves them on. */
  const char *slots = "Slots:";
  const s32 wide = (s32)rf_columns(slots) - 6;
  label(slots);
  rf_call8(rf_tree_slots, (u32)hud, (u32)piece_of(id), (u32)(INFO_IN + (wide > 0 ? wide * ADVANCE : 0)),
           (u32)card_y, 0, 0, 0, 0);
}

static void draw_info(void) {
  panel(rf_tree_frame, INFO_X, LIST_Y, INFO_W, LIST_H);
  if (!shown_count) return;
  const struct row *row = &tree.rows[tree.shown[cursor]];
  const u32 id = row->id;
  const u32 hunter = *(const u32 *)(hud + HUD_HUNTER);
  draw_head(id, INFO_RIGHT);
  if (!is_shard(id)) draw_stats(row, hunter);

  /* What × takes, to improve it or else to create it. */
  const s32 way = way_of(row);
  draw_cost(id, way, COST_Y);
  if (way == NO_WAY) return;
  draw_materials(materials_of(id, way), INFO_RIGHT, COST_Y);
  if (note) draw_note(INFO_RIGHT, COST_Y - ROW_H - 2);
}

static void draw_help(void) {
  const u32 pages = info && shown_count ? info_pages(tree.rows[tree.shown[cursor]].id) : 0;
  put(!info ? "~B09 Move" : pages > 1 && !previewing() ? "~B09 Page" : "~B09 Weapon");
  put("  ~B04~B05 Class");
  put(rf_confirm_is_cross() ? "  ~B01 Make" : "  ~B00 Make");
  /* Where × has another way to make it: what △ goes to. */
  if (shown_count) {
    const struct row *row = &tree.rows[tree.shown[cursor]];
    const s32 way = way_of(row), next = next_way(row);
    if (next != way) put(next == IMPROVE ? "  ~B02 Improve" : next == UPGRADE ? "  ~B02 Upgrade" : way == IMPROVE || way == UPGRADE ? "  ~B02 Create" : "  ~B02 Materials");
  }
  if (!info) put(previewing() ? "  ~B03 View" : "  ~B03 Stats"); /* what □ opens on */
  if (info) {
    if (can_preview()) put(preview ? "  ~B07 Stats" : "  ~B07 View");
  } else if (new_on() || wl_on()) {
    if (filter == FILTER_WISHLIST) put("  ~B07 All");
    else if (filter == FILTER_NEW) put(wl_on() && wl_classes ? "  ~B07 Wishlist" : "  ~B07 All");
    else put(new_on() ? "  ~B07 New" : "  ~B07 Wishlist");
  }
  if (rf_wishlist_toggle_weapon && shown_count && !is_shard(tree.rows[tree.shown[cursor]].id)) {
    put("  ~B06 Favorite"); /* on or off: the star by its name says which */
  }
  /* All of them at once are wider than the screen: the first go, the D-pad's before the rest. */
  const char *from = line;
  while (rf_columns(from) > HELP_COLUMNS) {
    while (*from && *from != ' ') from++; /* past the icon, and its word */
    while (*from == ' ') from++;
    while (*from && *from != '~') from++;
  }
  for (used = 0; (line[used] = from[used]); used++) {}
  /* Bottom right, on a dark strip: the scene behind may be bright. */
  const s32 x = HELP_RIGHT - 4 - (s32)rf_columns(line) * (SMALL / 2);
  fill(x - 6, HELP_Y - 2, HELP_RIGHT - x + 6, SMALL + 4, 0x253912);
  print_in(x, HELP_Y, WHITE, SMALL);
}

/*
 * The HUD's layers (bestiary.c's): the tree goes over everything the smithy
 * draws, and under the game's cards ("Equipment sent to the Item Box"), which
 * are on the top one.
 */
#define TREE_LAYER 13
#define TREE_TEXT_LAYER 4

/* On a wider screen with HUD width (ratio.c): its windows touch, so it says which side each goes to. */
static void side(s32 to) {
  if (rf_ratio_side) rf_ratio_side(to);
}

static void draw_windows(void) {
  const u32 more = info && shown_count, view = more && previewing();
  list_x = INFO_X + (view ? VIEW_W : more ? MORE_W : INFO_W);
  /* The model's place on the screen is the game's own: its windows stay in the middle with it. */
  side(view ? 0 : RF_RATIO_RIGHT);
  draw_top();
  draw_list();
  side(view ? 0 : RF_RATIO_LEFT);
  if (view) draw_preview(town + TOWN_SMITHY);
  else if (more) draw_more();
  else draw_info();
  side(view ? 0 : RF_RATIO_RIGHT);
  draw_help();
  side(RF_RATIO_AUTO);
}
/* Draws the tree on its layer of the HUD and the printer's, their state as it was after. */
static void draw_tree(void) {
  u8 *printer = *rf_printer;
  u8 *q = *rf_tree_hud;
  if (!printer || !q) return;
  hud = q;
  const u8 gw = printer[PRINTER_GLYPH_W], gh = printer[PRINTER_GLYPH_H], colour = printer[PRINTER_COLOUR];
  const u8 hud_layer = q[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  q[HUD_LAYER] = TREE_LAYER;
  printer[PRINTER_LAYER] = TREE_TEXT_LAYER;
  draw_windows();
  printer[PRINTER_GLYPH_W] = gw, printer[PRINTER_GLYPH_H] = gh, printer[PRINTER_COLOUR] = colour;
  q[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
}

/* Where the second menu of Weaponcraft would be: the tree's place. */
static u32 weaponcraft(const u8 *object) {
  return object[SMITHY_TASK] == SMITHY_TASK_RUNNING && object[SMITHY_SCREEN] != SMITHY_DECORATIONS &&
         object[SMITHY_STEP] == SMITHY_STEP_MENU2 && object[SMITHY_MENU1] == 0;
}

/* The smithy's steps, making a weapon, have gone back to a list (or an upgrade, to the box or the menu). */
static u32 back_at_list(const u8 *object) {
  if (upgrading) {
    return object[SMITHY_TASK] == SMITHY_TASK_RUNNING &&
           (object[SMITHY_STEP] == SMITHY_STEP_LIST || object[SMITHY_STEP] == SMITHY_STEP_MENU2);
  }
  return object[SMITHY_TASK] == SMITHY_TASK_RUNNING &&
         (object[SMITHY_STEP] == SMITHY_STEP_LIST || object[SMITHY_STEP] == STEP_TARGETS);
}

static void hook(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled) return;
  u8 *object = (u8 *)m->args[0];
  if (!object || !save) return;
  if (m->game == rf_tree_draw || m->game == rf_tree_draw_over) {
    /* The steps' drawing: not of that menu, nor of the list they've gone back to from making a weapon. */
    if (open && (!making || back_at_list(object))) {
      m->handled = 1;
      m->result = 0;
    }
    return;
  }
  if (m->game != rf_tree_smithy) return;
  town = object - TOWN_SMITHY;
  m->handled = 1;
  m->result = 0;
  if (open && making) {
    /* The smithy's own steps, until they'd go back to a list. */
    m->result = (s32)call(m->game, m->args[0], 0, 0);
    if (object[SMITHY_TASK] != SMITHY_TASK_RUNNING) {
      open = making = upgrading = 0;
    } else if (back_at_list(object)) {
      made(object);
      draw_tree();
    }
    return;
  }
  /* Create Weapon, on Weaponcraft's menu, opens the tree; Improve Weapon is the game's. */
  if (!open && weaponcraft(object) && object[SMITHY_MENU2] == 0 && buttons() & rf_confirm_button()) {
    sound(SFX_CONFIRM);
    open_tree();
    draw_tree();
    return;
  }
  if (open && weaponcraft(object)) {
    /* In place of the smithy's task: the tree, on the frame it closes too (the menu's is the next). */
    run(object, take_buttons(object));
    if (open && !making) run_viewer(object);
    draw_tree();
    return;
  }
  open = 0;
  m->result = (s32)call(m->game, m->args[0], 0, 0);
}

void rf_weapon_tree_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  open = making = upgrading = info = 0;
  preview = 1;
  viewed = view_next = view_used = held = 0;
  note = 0;
  note_weapon = 0;
  picked = NO_WAY;
  town = 0;
  rf_on(RF_HOOK_MENU, hook);
}
