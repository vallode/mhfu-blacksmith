/*
 * What blob code can rely on. The code loader reads the linked blob into
 * its room after the game's memory at boot and again after every save load and
 * new game, then calls rf_init. See ../docs/code-loader.md.
 */
#ifndef RF_H
#define RF_H

typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef signed int s32;
typedef signed short s16;
typedef signed char s8;

#include "game.h"

/*
 * Externs get their values when the blob is linked per disc (src/blob/link.ts).
 * Clang takes a plain extern's address as never 0 and may drop a test of it
 * (`(u32)x != 0`, `!(u32)x`), so an extern that can be 0, a find that failed or
 * a track left out, and is tested for it is weak:
 * `extern const u8 x[] __attribute__((weak));`.
 */

/* rf_init's reason. */
#define RF_SAVE_LOADED 0
#define RF_NEW_GAME 1
#define RF_BOOT 2 /* no save yet: only the inits runtime.c's rf_init names run */

/* Save struct offsets, shared by EU and JP. */
#define RF_SAVE_ZENNY 0x696F0
#define RF_SAVE_FLAGS 0x508 /* event flags: a bit array of u16s */

/*
 * Whetstone's own save data: the last Guild Card slot (95), at the same save
 * offset whatever features a build has and however big its blob is, so it
 * carries over to a disc from another seed or settings. It's saved with the
 * save. A new character's memset clears it; rf_init clears it on first use too (the
 * bytes may be an old Guild Card) and sets the magic. Features keep their
 * fields here: add new ones at the end, where an older save has zeros.
 *
 * Its first word stays 0: the game takes a card slot whose first halfword
 * isn't 0 as a received card, so on a disc without the loader the slot
 * reads as empty rather than as a card of garbage. (The game there can
 * still write a 96th card over it, or clear it when compacting cards.)
 * RF_SAVE_DATA must match SAVE_DATA in src/patches/guild-card-space.ts.
 */
#define RF_SAVE_DATA 0x666E0
#define RF_SAVE_DATA_BYTES 4216
#define RF_SAVE_DATA_MAGIC 0x31534652 /* "RFS1" */
/*
 * More of Whetstone's save data: the received Guild Card slot two before
 * RF_SAVE_DATA (the weapon histories have the one between), the same size.
 * rf_init clears it, with its card's summary and table entry, when its magic
 * isn't there, and the three card slots before it (RF_HUNTS_CARD on) with it:
 * with the magic there, they're Whetstone's, for the hunts kept (hunt-log.c),
 * which has a magic of its own. RF_SAVE_MORE must match SAVE_MORE in src/patches/guild-card-space.ts.
 */
#define RF_SAVE_MORE (RF_SAVE_DATA - 2 * RF_SAVE_DATA_BYTES)
#define RF_SAVE_MORE_CARD 93 /* its card's number, for the summary and table entry */
#define RF_HUNTS_CARD 90     /* hunt-log.c's first, and the first the game no longer keeps: KEPT_CARDS */
#define RF_SAVE_MORE_MAGIC 0x32534652 /* "RFS2" */
/* Guild perks' save bits past the first 256 (rf_save_data.perks_more): 32 each */
#define RF_PERKS_MORE 4
/* The Guild chart's regions past the first 16 (rf_save_data.regions_more): 32 each */
#define RF_REGIONS_MORE 1
#define RF_ITEM_SETS 16
#define RF_POUCH_SLOTS 24
#define RF_FELYNES 13     /* Comrade records */
#define RF_FELYNE_NAME 20 /* as the game's own copy of a Comrade's name */
#define RF_WARDROBE_LOOKS 8 /* the looks in rf_save_data */
#define RF_WARDROBE_MORE 24 /* and those after them, in rf_save_more */
/* The most item pouch slots (pouch-slots.c): the game's 24 and six pages of 8 more */
#define RF_POUCH_MAX 48
#define RF_POUCH_ROOM 49 /* RF_POUCH_MAX and the marker */
#define RF_WARDROBE_PARTS 5 /* legs, head, chest, arms, waist */
#define RF_SET_CHARS 20     /* the most characters in an item set's or a look's name */
#define RF_ITEM_SET_NAME 40 /* and its UTF-8, then 0: 19 letters of 2 bytes, or 13 of 3 */
#define RF_WISHLIST_MAX 32  /* wishlist entries kept in rf_save_more (wishlist.c) */
struct rf_save_data {
  u32 empty; /* always 0: an empty Guild Card slot to the game */
  u32 magic;
  /* Poogie (poogie.c) */
  u16 poogie_happy;   /* hunts after Poogie was happy to be petted */
  u16 poogie_tumbles; /* times Poogie knocked the hunter over */
  u8 poogie_counted;  /* which of the pet flags are already counted (poogie.c) */
  /* Damage numbers (damage.c): 0 for the disc's default, else the mode chosen in game + 1 */
  u8 damage_numbers;
  /* Monster health (monster-hp.c): the same, its mode chosen in game + 1 */
  u8 monster_hp;
  /* Attack hitboxes (hitboxes.c): the same, off 0 or on 1 + 1 */
  u8 hitboxes;
  /* The camera (camera.c): the same, each its choice + 1 */
  u8 camera_fov;
  u8 camera_distance;
  u8 quest_end_spare; /* the wait after a quest, when it was a setting */
  /* The camera's tilt (camera.c): its choice + 1, then the smooth tilt's pitch */
  u8 camera_tilt;
  u8 camera_pitched; /* 1 once camera_pitch is set */
  u8 camera_spare;
  s16 camera_pitch; /* the sine of the angle the camera looks down at, × 32000 */
  /* The block smooth tilt last wrote, and its presets as the game had them */
  u32 camera_block;
  u32 camera_presets[40];
  /* Photo mode (photo.c): off 0 or on 1, + 1 */
  u8 photo_mode;
  /* The target camera (target-camera.c): its mode chosen in game + 1 */
  u8 camera_target;
  u8 camera_mark; /* and its mark on screen: the same */
  /* The screen ratio (camera.c): its choice + 1 */
  u8 camera_aspect;
  /* The HUD's place on a narrower screen (ratio.c): off 0 or on 1, + 1 */
  u8 hud_edges;
  /* Item sets (item-sets.c): pouch snapshots, each slot's item (0 none) and amount */
  u16 item_set_items[RF_ITEM_SETS][RF_POUCH_SLOTS];
  u8 item_set_amounts[RF_ITEM_SETS][RF_POUCH_SLOTS];
  /* and each set's name, empty for "Set 1" and so on */
  char item_set_names[RF_ITEM_SETS][RF_ITEM_SET_NAME];
  /* Guild perks (perks.c): a bit per perk owned, by its perk_bit (perks-chart.h); bits 256 on are
   * in perks_more */
  u32 perks[8];
  /* Guild perks' gates (perks-gates.c): quest clears counted from now on */
  u16 gate_area[7];  /* by charted area, day and night together */
  u16 gate_naked;    /* quests cleared with no armor on */
  u16 gate_keyquest; /* key quests cleared */
  /* Guild perks' kit counters (perks-kits.c): tools broken and gathers done */
  u16 gate_picks;    /* pickaxes broken */
  u16 gate_nets;     /* bug nets broken */
  u16 gate_gathered; /* points gathered */
  /* Hunter's Pact's milestones (blob/pact.c), for its Guild perks (perks-pact.c) */
  u16 pact_marks;    /* pacts kept, by weight: easy 1, medium 2, hard 3, a jackpot 6 */
  u16 pact_jackpots; /* jackpots kept */
  /* Poogie's Pen (poogie.c): hunts cleared after a happy pet, the Bonded milestone */
  u16 poogie_bonded;
  u8 poogie_carry; /* Lingering Luck: 1 while a happy pet's luck covers the next cleared hunt */
  u8 poogie_seeded; /* 1 once poogie_bonded started from poogie_happy */
  u8 poogie_perks;  /* Poogie's Pen: a bit per RF_POOGIE_* perk owned (not in `perks`) */
  /* The Felyne island (perks-felyne.c): its perks are owned by their bit in felyne_perks, by
   * name in perks-felyne.c's list (append-only), not by their place in `perks` */
  u8 felyne_moved;   /* 1 once the island's first six perks' old bits in `perks` moved here */
  u8 felyne_carried; /* Leftovers: the quest ends the meal eaten has been kept through (Second Helpings: up to 2) */
  u16 gate_meals;    /* meals eaten at the Felyne Kitchen, counted from now on */
  u32 felyne_perks;
  /* Light sensitivity (light-sensitivity.c): off 0 or on 1, + 1 */
  u8 light_sensitivity;
  /* Hide helmet (helmet.c): shown 0 or hidden 1, + 1; 0 for the disc's default */
  u8 helmet;
  /* The minimap's size (ratio.c): its choice + 1 */
  u8 minimap_size;
  /* The rest of the quest HUD's size (ratio.c): the same */
  u8 hud_size;
  /* Two Comrades (two-comrades.c): the roster slot chosen last + 1, and the names of the
   * Comrades chosen, each with its record's name byte */
  u8 comrade_last;
  u8 comrade_name_ids[3];
  u8 comrade_names[3][20];
  /* Colour-blind mode (colour-blind.c): its choice + 1 */
  u8 colour_blind;
  /* Hunter silhouette (silhouette.c): its choice + 1 */
  u8 silhouette;
  /* Sharpness edge (sharpness-edge.c): off 0 or on 1, + 1 */
  u8 sharpness_edge;
  /* At Ease (perks-calm.c): 1 once owned. Its place in the chart is past `perks`' bits */
  u8 at_ease;
  /* Favorite equipment (favorites.c): a bit per slot of the equipment box */
  u8 favorites[125];
  /* The welcome window (intro.c): RF_INTRO_DUE until it's closed */
  u8 intro;
  /* The Guild perks' starter perks and Early Delivery (perks-starter.c): a bit per perk owned */
  u16 starter_perks; /* and the Apothecary's (perks-apothecary.c), from bit 9 */
  /* New gear (new-gear.c, weapon-tree.c): a bit per piece the smithy lists that the hunter has
   * looked at, and the RF_NEW_* bits once what it listed on the first visit was taken as seen */
  u8 new_seeded;
  u8 new_weapons[192]; /* by weapon-tree.c's seen_index: melee, then ranged, each with its shards */
  u8 new_armor[272];   /* by armor create entry */
  /* Area exit glow (area-exits.c): off 0 or on 1, + 1 */
  u8 area_exits;
  /* The Apothecary's gates (perks-apothecary.c): uses counted from now on, tonics, juices and
   * cures together, and heals */
  u16 gate_drinks;
  u16 gate_heals;
  /* Victory Spoils (perks-spoils.c): 1 once owned, found in the chart by name */
  u8 victory_spoils;
  /* Left-handed (silhouette.c): right 0 or left 1, + 1; 0 for the disc's default */
  u8 left_handed;
  /* True raw and element (true-values.c): off 0 or on 1, + 1 */
  u8 true_values;
  /* Renamed Felyne Comrades (felyne-rename.c): each name, empty for a free entry, and the
   * record's name byte it replaces */
  u8 felyne_ids[RF_FELYNES];
  char felyne_names[RF_FELYNES][RF_FELYNE_NAME];
  /* The Guild chart's fog (perks.c): a bit a region once its fog has lifted */
  u16 regions_seen;
  /* Button icons (button-icons.c): its choice + 1, 0 for the disc's default */
  u8 button_icons;
  /* Mithridatism (perks-mithridatism.c): 1 once owned. Its place in the chart is past perks' bits */
  u8 mithridatism;
  /* Harvest all (harvest.c): the last seed planted in each field plot, to replant from the box */
  u16 farm_seeds[3];
  /*
   * And each plot's fertiliser: the item last put on it, the level it gave,
   * and a bit a plot whose level is kept as the box ran short when replanting.
   */
  u8 farm_fert[3];
  u8 farm_levels[3];
  u8 farm_held;
  /* Iron Skull and Wyvern Skull (perks-stun.c): bit 0 and bit 1. Their places in the chart are
   * past `perks`' bits */
  u8 stun_perks;
  /* Pokke Village at night (village-night.c): 1 while the village is at night, 0 for day */
  u8 village_night;
  /* Linked to Discord (link.c): the hunter's ID and key the ad hoc server gave, zero when not */
  u8 discord_id[16];
  u8 discord_key[16];
  /* Uncharted perks (perks.c): a bit each, by its place past UNCHARTED_FIRST in the chart, once
   * the cursor has found it out at sea, and once it's owned (not in `perks`) */
  u8 uncharted_found;
  u8 uncharted_perks;
  /* Wardrobe (wardrobe.c): each look's armour IDs (legs, head, chest, arms, waist; 0 the real
   * piece), its name (as item sets'), and the look worn + 1, 0 for none */
  u16 wardrobe_looks[RF_WARDROBE_LOOKS][RF_WARDROBE_PARTS];
  char wardrobe_names[RF_WARDROBE_LOOKS][RF_ITEM_SET_NAME];
  u8 wardrobe_worn;
  /*
   * More pouch slots (pouch-slots.c): the live pouch, moved here from save +0x6AEA6 so it can
   * grow (RF_POUCH_MAX slots and the bow's marker after them). Slots 24 on are the
   * pouch's extension: the game's copies of the pouch keep 24, and this keeps the rest
   */
  u16 pouch[RF_POUCH_ROOM][2];
  /* and the town's window when the game saved: the first of `pouch`'s slots the save's pouch holds */
  u8 pouch_window;
  /* Belt Pouch, Field Satchel and Bottomless Pouch (perks-pouch.c): bit 0, 1 and 2, each 8 more
   * of the pouch's slots. Their places in the chart are past `perks`' bits */
  u8 pouch_perks;
  /* Status numbers (damage.c): off 0 or on 1, + 1; 0 for the disc's default */
  u8 damage_status;
  /* Comrade numbers (damage.c): off 0 or on 1, + 1; 0 for the disc's default */
  u8 damage_comrade;
  /* Swap × and ○ (swap-confirm.c): off 0 or on 1, + 1; 0 for the disc's default */
  u8 swap_confirm;
  /* The HUD's and menus' width on a wider screen (ratio.c): its step chosen in game + 1 */
  u8 hud_width;
  /* 1 once Bulldrome's old seven perks (perks-bulldrome.c) were refunded and cleared */
  u8 bulldrome_island;
  /* Guild perks (perks.c): 1 once `points_spent` holds what the owned perks cost */
  u8 points_counted;
  /*
   * and the Guild Points spent on perks. The game's own count
   * (RF_SAVE_GUILD_POINTS) only grows, as the Village board's elder dragon
   * quests read it; the perks' balance is that less this.
   */
  u32 points_spent;
  /*
   * Elite monsters (elite.c): the round their rolls are made in, which moves
   * on when the hunter sleeps in the House's bed or a quest ends, so the
   * quest cards show what the quests will hold until then. 0 before the first
   */
  u32 elite_round;
  /*
   * Item sets (item-sets.c): the set last loaded or registered, + 1; 0 for none (or
   * deleted since). Put all (put-all.c) loads it again rather than emptying the pouch.
   */
  u8 item_set_loaded;
  /* The camera's starting tilt (camera.c): its step chosen in game + 1; 0 for the disc's */
  u8 camera_start;
  /* The chef cook-off (chef-duel.c): 1 once the first one's quick tip has shown */
  u8 cook_off_tip;
  /* Lost stamina (lost-stamina.c): off 0 or on 1, + 1; 0 for the disc's default */
  u8 lost_stamina;
  /* Through walls (camera.c): off 0 or on 1, + 1; 0 for the disc's default */
  u8 camera_through;
  /*
   * Hunter's Pact (pact.c): the round its offers are drawn in, which moves on
   * with the village (its roll after a quest, or resting's), so taking a quest
   * again offers the same cards. 0 before the first.
   */
  u32 pact_round;
  /* Decoration names (decoration-names.c): 1 while the smithy's decoration lists show skills, not names */
  u8 deco_skills;
  /* 60 FPS (frames60.c): off 0 or on 1, + 1; 0 for the disc's default */
  u8 frames60;
  /* Guild perks (perks.c): perk_bit's bits 256 on, a bit per perk owned, as `perks` */
  u32 perks_more[RF_PERKS_MORE];
  /* Nighttime (village-night.c): 1 sometimes, 2 always night, 3 always day; 0 for the disc's */
  u8 night_when;
  /* The Guild chart's fog (perks.c): regions 16 on, a bit each, as `regions_seen` */
  u32 regions_more[RF_REGIONS_MORE];
  /* The Guild chart (perks.c): 1 once region 1, the Bestiary until 2026-12, has been forgotten */
  u8 bestiary_split;
  /* Horn songs (horn-songs.c): off 0, notes 1 or numbers 2, + 1; 0 for the disc's default */
  u8 horn_songs;
  /*
   * Early Tigrex (early-tigrex.c): 1 once Sinking Feeling was cleared with its
   * Tigrex hunted, 2 once the Village Chief has asked about it
   */
  u8 early_tigrex;
  /* Signal bars (signal-bars.c): off 0 + 1 or on 1 + 1, so 1 off and 2 on; 0 for the disc's */
  u8 signal_bars;
  /* Wardrobe (wardrobe.c): each look's weapon, its kind (5 melee, 6 ranged) << 12 | its ID; 0 none */
  u16 wardrobe_weapons[RF_WARDROBE_LOOKS];
  /* Buff timers (buff-timers.c): off 0 + 1 or on 1 + 1, so 1 off and 2 on; 0 for the disc's */
  u8 buff_timers;
  /*
   * Sharing hunts (hunt-share.c): 1 while the player has it on, 0 off, which it is until then;
   * and the number of the last hunt that's done with: sent, or from before it was turned on
   */
  u8 share_hunts;
  u32 hunts_shared;
  /* Wall transparency (see-through.c): its step, 0% to 100% in tens, + 1; 0 for the disc's */
  u8 wall_transparency;
  /* Village hunters (village-ghosts.c): ghosts 0 + 1 or normal 1 + 1; 0 for the disc's default */
  u8 village_hunters;
  /* Second Comrade (two-comrades.c): the second one's coloration in words, and its number */
  u8 comrade_color_id;
  u8 comrade_color[20];
  /* Climb by running (auto-climb.c): off 0, dash 1 or run and dash 2, + 1; 0 for the disc's default */
  u8 auto_climb;
  /* Auto-connect (village-ghosts.c): off 0 + 1 or on 1 + 1; 0 for the disc's default */
  u8 auto_connect;
  /* Combine by result (combine-list.c): 1 when Combine opens on the game's picking of ingredients */
  u8 combine_by_item;
  /* Gathering icon (perks-gathering.c): off 0 + 1 or on 1 + 1; 0 for the disc's default */
  u8 gather_icon;
  /* Emergency quests (emergency.c): the hunts cleared since the last offer */
  u8 emergency_waits;
  /* The chef cook-off (chef-duel.c): the last hunt a win has used, by its number: only later ones' parts are found */
  u32 cook_off_hunt;
  /* Shadows (monster-shadows.c): off 0, on 1 or soft 2, + 1; 0 for the disc's default */
  u8 monster_shadows;
  /*
   * When the HUD's parts show (hud-show.c): always 0, as needed 1 or while L is held 2, + 1;
   * and the item bar's place, right 0 or middle 1, + 1; 0 for the disc's
   */
  u8 show_map;
  u8 show_items;
  u8 show_items_place;
  /* Health and stamina, sharpness and ammo, names and buffs: as show_map */
  u8 show_vitals;
  u8 show_blade;
  u8 show_names;
  /* The whole HUD's: a part's 0 is as this one */
  u8 show_hud;
  /* Languages (languages.c): a bit each this player has ticked, by its number there; 0 for none said */
  u16 languages;
  u8 language_tags_hidden; /* 1: no languages over names on this screen (languages.c) */
};
_Static_assert(sizeof(struct rf_save_data) <= RF_SAVE_DATA_BYTES, "Whetstone's save data is full");
/* The Request Board's postings (requests.h names the values). */
#define RF_REQUEST_SLOTS 5
#define RF_REQUEST_KINDS 6
struct rf_request {
  u8 kind;       /* 0 empty, 1 hunt, 2 capture, 3 small_slay, 4 gather_map, 5 deliver, 6 part_break */
  u8 client;     /* 0 blacksmith, 1 apothecary, 2 granny, 3 farm, 4 guild */
  u8 rank;       /* 1 LR, 2 HR, 3 GR */
  u8 flags;      /* bit 0: done, bit 1: claimed, bit 2: underhunted, bit 3: wishlist_hit */
  u16 target;    /* emID (hunt/capture/small), (area<<4)|node_kind (gather), item_id (deliver), 0 (part_break) */
  u8 goal;       /* target count */
  u8 progress;   /* current count (0..goal) */
  u16 reward_id; /* index into rf_req_crates */
  u8 flavor;     /* flavor prose variant */
  u8 age;        /* rounds elapsed while unfinished with progress == 0 */
};
_Static_assert(sizeof(struct rf_request) == 12, "rf_request is in saves: its size is fixed");
/*
 * The second slot of it (RF_SAVE_MORE), from rf_save_more(): as rf_save_data,
 * its first word 0 and new fields at the end.
 */
struct rf_save_more {
  u32 empty;
  u32 magic;
  /* Item sets (item-sets.c): each set's slots 24 on (more pouch slots), as item_set_items/amounts */
  u16 item_set_items[RF_ITEM_SETS][RF_POUCH_MAX - RF_POUCH_SLOTS];
  u8 item_set_amounts[RF_ITEM_SETS][RF_POUCH_MAX - RF_POUCH_SLOTS];
  /* Wishlist (wishlist.c): up to RF_WISHLIST_MAX pinned weapons, armor and decorations */
  u8 wishlist_kind[RF_WISHLIST_MAX];  /* 0 empty, 1 melee, 2 ranged, 3 armor, 4 decoration */
  u8 wishlist_flags[RF_WISHLIST_MAX]; /* weapon: 0 improve/1 create; armor: box kind; deco: qty */
  u16 wishlist_id[RF_WISHLIST_MAX];   /* weapon ID, armor piece ID or decoration item ID */
  u16 wishlist_aux[RF_WISHLIST_MAX];  /* create entry index (weapon, armor or decoration) */
  /* Wardrobe (wardrobe.c): looks 9 on, as rf_save_data's wardrobe_looks, _weapons and _names */
  u16 wardrobe_looks[RF_WARDROBE_MORE][RF_WARDROBE_PARTS];
  u16 wardrobe_weapons[RF_WARDROBE_MORE];
  char wardrobe_names[RF_WARDROBE_MORE][RF_ITEM_SET_NAME];
  /* Request Board (requests.c, requests-board.c) */
  u32 request_round;
  u8 request_rerolls;
  u8 request_toast;
  u16 requests_fulfilled;
  u16 requests_by_kind[RF_REQUEST_KINDS];
  struct rf_request requests[RF_REQUEST_SLOTS];
  /* Wardrobe (wardrobe.c): every look's dyes, a part each, the body's | the trim's << 4 (dyes.h); 0 none */
  u8 wardrobe_dyes[RF_WARDROBE_LOOKS + RF_WARDROBE_MORE][RF_WARDROBE_PARTS];
  /* Meal forecast (meal-dreams.c): counts meals eaten and worn off by turns, so odd after a meal */
  u8 meal_turn;
  /* Wardrobe (wardrobe.c): every look's weapon's dye, as wardrobe_dyes', but the trim's only */
  u8 wardrobe_weapon_dyes[RF_WARDROBE_LOOKS + RF_WARDROBE_MORE];
};
_Static_assert(sizeof(struct rf_save_more) <= RF_SAVE_DATA_BYTES, "Whetstone's save data is full");
/*
 * Where each field is: a save keeps them there, so a field put anywhere but
 * the end fails here (tests read some of them at these offsets too).
 */
#define RF_SAVE_AT(field, at)                                          \
  _Static_assert(__builtin_offsetof(struct rf_save_data, field) == at, \
                 "rf_save_data." #field " moved: add new fields at the end")
RF_SAVE_AT(empty, 0);
RF_SAVE_AT(magic, 4);
RF_SAVE_AT(poogie_happy, 8);
RF_SAVE_AT(poogie_tumbles, 10);
RF_SAVE_AT(poogie_counted, 12);
RF_SAVE_AT(damage_numbers, 13);
RF_SAVE_AT(monster_hp, 14);
RF_SAVE_AT(hitboxes, 15);
RF_SAVE_AT(camera_fov, 16);
RF_SAVE_AT(camera_distance, 17);
RF_SAVE_AT(quest_end_spare, 18);
RF_SAVE_AT(camera_tilt, 19);
RF_SAVE_AT(camera_pitched, 20);
RF_SAVE_AT(camera_spare, 21);
RF_SAVE_AT(camera_pitch, 22);
RF_SAVE_AT(camera_block, 24);
RF_SAVE_AT(camera_presets, 28);
RF_SAVE_AT(photo_mode, 188);
RF_SAVE_AT(camera_target, 189);
RF_SAVE_AT(camera_mark, 190);
RF_SAVE_AT(camera_aspect, 191);
RF_SAVE_AT(hud_edges, 192);
RF_SAVE_AT(item_set_items, 194);
RF_SAVE_AT(item_set_amounts, 962);
RF_SAVE_AT(item_set_names, 1346);
RF_SAVE_AT(perks, 1988);
RF_SAVE_AT(gate_area, 2020);
RF_SAVE_AT(gate_naked, 2034);
RF_SAVE_AT(gate_keyquest, 2036);
RF_SAVE_AT(gate_picks, 2038);
RF_SAVE_AT(gate_nets, 2040);
RF_SAVE_AT(gate_gathered, 2042);
RF_SAVE_AT(pact_marks, 2044);
RF_SAVE_AT(pact_jackpots, 2046);
RF_SAVE_AT(poogie_bonded, 2048);
RF_SAVE_AT(poogie_carry, 2050);
RF_SAVE_AT(poogie_seeded, 2051);
RF_SAVE_AT(poogie_perks, 2052);
RF_SAVE_AT(felyne_moved, 2053);
RF_SAVE_AT(felyne_carried, 2054);
RF_SAVE_AT(gate_meals, 2056);
RF_SAVE_AT(felyne_perks, 2060);
RF_SAVE_AT(light_sensitivity, 2064);
RF_SAVE_AT(helmet, 2065);
RF_SAVE_AT(minimap_size, 2066);
RF_SAVE_AT(hud_size, 2067);
RF_SAVE_AT(comrade_last, 2068);
RF_SAVE_AT(comrade_name_ids, 2069);
RF_SAVE_AT(comrade_names, 2072);
RF_SAVE_AT(colour_blind, 2132);
RF_SAVE_AT(silhouette, 2133);
RF_SAVE_AT(sharpness_edge, 2134);
RF_SAVE_AT(at_ease, 2135);
RF_SAVE_AT(favorites, 2136);
RF_SAVE_AT(intro, 2261);
RF_SAVE_AT(starter_perks, 2262);
RF_SAVE_AT(new_seeded, 2264);
RF_SAVE_AT(new_weapons, 2265);
RF_SAVE_AT(new_armor, 2457);
RF_SAVE_AT(area_exits, 2729);
RF_SAVE_AT(gate_drinks, 2730);
RF_SAVE_AT(gate_heals, 2732);
RF_SAVE_AT(victory_spoils, 2734);
RF_SAVE_AT(left_handed, 2735);
RF_SAVE_AT(true_values, 2736);
RF_SAVE_AT(felyne_ids, 2737);
RF_SAVE_AT(felyne_names, 2750);
RF_SAVE_AT(regions_seen, 3010);
RF_SAVE_AT(button_icons, 3012);
RF_SAVE_AT(mithridatism, 3013);
RF_SAVE_AT(farm_seeds, 3014);
RF_SAVE_AT(farm_fert, 3020);
RF_SAVE_AT(farm_levels, 3023);
RF_SAVE_AT(farm_held, 3026);
RF_SAVE_AT(stun_perks, 3027);
RF_SAVE_AT(village_night, 3028);
RF_SAVE_AT(discord_id, 3029);
RF_SAVE_AT(discord_key, 3045);
RF_SAVE_AT(pouch, 3466);
RF_SAVE_AT(pouch_window, 3662);
RF_SAVE_AT(pouch_perks, 3663);
RF_SAVE_AT(damage_status, 3664);
RF_SAVE_AT(damage_comrade, 3665);
RF_SAVE_AT(swap_confirm, 3666);
RF_SAVE_AT(hud_width, 3667);
RF_SAVE_AT(bulldrome_island, 3668);
RF_SAVE_AT(points_counted, 3669);
RF_SAVE_AT(points_spent, 3672);
RF_SAVE_AT(elite_round, 3676);
RF_SAVE_AT(item_set_loaded, 3680);
RF_SAVE_AT(camera_start, 3681);
RF_SAVE_AT(cook_off_tip, 3682);
RF_SAVE_AT(lost_stamina, 3683);
RF_SAVE_AT(camera_through, 3684);
RF_SAVE_AT(pact_round, 3688);
RF_SAVE_AT(deco_skills, 3692);
RF_SAVE_AT(frames60, 3693);
RF_SAVE_AT(perks_more, 3696);
RF_SAVE_AT(night_when, 3712);
RF_SAVE_AT(regions_more, 3716);
RF_SAVE_AT(bestiary_split, 3720);
RF_SAVE_AT(horn_songs, 3721);
RF_SAVE_AT(early_tigrex, 3722);
RF_SAVE_AT(signal_bars, 3723);
RF_SAVE_AT(wardrobe_weapons, 3724);
RF_SAVE_AT(buff_timers, 3740);
RF_SAVE_AT(share_hunts, 3741);
RF_SAVE_AT(hunts_shared, 3744);
RF_SAVE_AT(wall_transparency, 3748);
RF_SAVE_AT(village_hunters, 3749);
RF_SAVE_AT(comrade_color_id, 3750);
RF_SAVE_AT(comrade_color, 3751);
RF_SAVE_AT(auto_climb, 3771);
RF_SAVE_AT(auto_connect, 3772);
RF_SAVE_AT(combine_by_item, 3773);
RF_SAVE_AT(gather_icon, 3774);
RF_SAVE_AT(emergency_waits, 3775);
RF_SAVE_AT(cook_off_hunt, 3776);
RF_SAVE_AT(show_map, 3781);
RF_SAVE_AT(show_items, 3782);
RF_SAVE_AT(show_items_place, 3783);
RF_SAVE_AT(show_vitals, 3784);
RF_SAVE_AT(show_blade, 3785);
RF_SAVE_AT(show_names, 3786);
RF_SAVE_AT(show_hud, 3787);
RF_SAVE_AT(languages, 3788);
RF_SAVE_AT(language_tags_hidden, 3790);
#undef RF_SAVE_AT
#define RF_MORE_AT(field, at)                                          \
  _Static_assert(__builtin_offsetof(struct rf_save_more, field) == at, \
                 "rf_save_more." #field " moved: add new fields at the end")
RF_MORE_AT(empty, 0);
RF_MORE_AT(magic, 4);
RF_MORE_AT(item_set_items, 8);
RF_MORE_AT(item_set_amounts, 776);
RF_MORE_AT(wishlist_kind, 1160);
RF_MORE_AT(wishlist_flags, 1192);
RF_MORE_AT(wishlist_id, 1224);
RF_MORE_AT(wishlist_aux, 1288);
RF_MORE_AT(wardrobe_looks, 1352);
RF_MORE_AT(wardrobe_weapons, 1592);
RF_MORE_AT(wardrobe_names, 1640);
RF_MORE_AT(request_round, 2600);
RF_MORE_AT(request_rerolls, 2604);
RF_MORE_AT(request_toast, 2605);
RF_MORE_AT(requests_fulfilled, 2606);
RF_MORE_AT(requests_by_kind, 2608);
RF_MORE_AT(requests, 2620);
RF_MORE_AT(wardrobe_dyes, 2680);
RF_MORE_AT(meal_turn, 2840);
RF_MORE_AT(wardrobe_weapon_dyes, 2841);
#undef RF_MORE_AT
/*
 * The welcome window's `intro`: due when rf_init sets the data up (a new
 * character, or a save new to Whetstone), seen once closed. 0 is a save that
 * had the data before the field, which intro.c takes as seen.
 */
#define RF_INTRO_DUE 1
#define RF_INTRO_SEEN 2

/*
 * Poogie's Pen, the Guild perks chart's Poogie island: its eight perks are
 * found in the chart by name (perks-poogie.c), and owned by their bit in
 * `poogie_perks`, not `perks`, so their place in the chart can move. poogie.c
 * reads the bits for the effects; perks.c (perks-poogie.c) sells them, and
 * asks poogie.c which it can do.
 */
enum {
  RF_POOGIE_PEN,       /* one more roll */
  RF_POOGIE_RARE,      /* Rare Scent: rare entries count double on a lucky pick */
  RF_POOGIE_TRUFFLE,   /* Truffle Hunter: one more roll */
  RF_POOGIE_BELLY,     /* Belly Rub: a tumble brings luck, one roll less */
  RF_POOGIE_GENTLE,    /* Gentle Hands: the happy timing window three times as long */
  RF_POOGIE_LINGERING, /* Lingering Luck: a happy pet's luck covers the next cleared hunt */
  RF_POOGIE_FAITHFUL,  /* Faithful Friend: a happy hunt counts twice for Bonded */
  RF_POOGIE_DEVOTION,  /* Poogie's Devotion: luck every hunt */
  RF_POOGIE_PERK_COUNT
};
/* light-sensitivity.c, when it's in the blob (weak: 0 otherwise): whether the mode is on. */
__attribute__((weak)) u32 rf_light_sensitivity_on(void);
/* frames60.c: whether 60 FPS is on, and the GE draws each of the game's lists twice. */
__attribute__((weak)) u32 rf_frames60_on(void);
/*
 * frames60.c: called as a feature puts the camera or its actors somewhere else in one go, before
 * anything is drawn there, so nothing is drawn halfway. For a cut too near to tell from a movement.
 */
__attribute__((weak)) void rf_frames60_cut(void);
/*
 * hall-rebuild.c, when it's in the blob (weak: 0 otherwise): the files of the hall's second
 * hunter, noted before a call of the game's that may free them, and given back after.
 */
__attribute__((weak)) void rf_hall_rebuild_keep(void);
__attribute__((weak)) void rf_hall_rebuild_give_back(void);
/* hall-smithy.c, when it's in the blob (weak: 0 otherwise): whether its previews wait for another hunter. */
__attribute__((weak)) u32 rf_hall_smithy_held(void);
/* swap-confirm.c, when it's in the blob (weak: 0 otherwise): whether × and ○ are swapped. */
__attribute__((weak)) u32 rf_swap_confirm_on(void);
/* button-icons.c, when it's in the blob (weak: 0 otherwise): redraws the icons for a new swap choice. */
__attribute__((weak)) void rf_button_icons_refresh(void);
/* village-night.c, when it's in the blob: roll whether Pokke Village is at night next. */
__attribute__((weak)) void rf_village_night_roll(void);
/* The same (weak: never, otherwise): whether the loaded stage is made up for night, whatever was rolled since. */
__attribute__((weak)) u32 rf_village_night_shown(void);
/* perks-felyne.c (weak: 0 otherwise): whether the Head Chef perk makes every chef's skill trigger. */
__attribute__((weak)) u32 rf_felyne_always_cook(void);
__attribute__((weak)) u32 rf_true_values_on(void);
/* harvest.c, when it's in the blob: before the farm's restock, the Seed Shed's replanting. */
__attribute__((weak)) void rf_harvest_restock(void);
/* farm-upgrades.c, when it's in the blob (weak: 0 otherwise): the sheds can be built. */
extern const u8 rf_farm_sheds[] __attribute__((weak));
/* The sheds' bits in the farm's +6, beside the game's (1 Casting Machine, 2 Mining Bomb, 4 Bug
 * Tree, 8 Trenya's Boat). */
#define RF_SEED_SHED 0x10
#define RF_FERTILISER_SHED 0x20

/*
 * colour-blind.c, when it's in the blob (weak: 0 otherwise): 0 for the game's
 * own colours, 1 for red-green and 2 for blue-yellow colour blindness.
 */
__attribute__((weak)) u32 rf_colour_blind(void);

/*
 * New gear (new-gear.c), when it's in the blob (weak: 0 otherwise). Its
 * presence turns the weapon tree's NEW marks on; rf_new_badge prints a yellow "NEW"
 * at x, y (its top left) in the printer's current layer, in RF_NEW_BADGE_W.
 * The weapon tree's, when that's in: rf_weapon_tree_new says whether the
 * smithy has a weapon new to the hunter (counting what it lists now),
 * rf_weapon_tree_open whether the tree is showing.
 */
#define RF_NEW_WEAPONS 1 /* new_seeded's bits */
#define RF_NEW_ARMOR 2
#define RF_NEW_BADGE_W 25
#define RF_NEW_BADGE_H 13
__attribute__((weak)) void rf_new_badge(u8 *hud, s32 x, s32 y);
__attribute__((weak)) u32 rf_weapon_tree_new(void);
__attribute__((weak)) u32 rf_weapon_tree_open(void);

/*
 * Wishlist (wishlist.c), when it's in the blob (weak: 0 otherwise).
 * weapon-tree.c calls the weapon hooks for START pinning, gold star marks,
 * SELECT filtering and auto-clearing on craft; reward-colors.c calls
 * rf_wishlist_draw_rewards on the reward grid's end draw.
 */
#define RF_WISHLIST_STAR_W 9
__attribute__((weak)) u32 rf_wishlist_has_weapon(u32 ranged, u32 id);
__attribute__((weak)) s32 rf_wishlist_toggle_weapon(u32 ranged, u32 id, s32 way);
__attribute__((weak)) void rf_wishlist_crafted_weapon(u32 ranged, u32 id);
__attribute__((weak)) void rf_wishlist_star(u8 *hud, s32 x, s32 y, u32 alpha);
__attribute__((weak)) u32 rf_wishlist_open(void);
__attribute__((weak)) void rf_wishlist_sort_smithy(u8 *object);
__attribute__((weak)) void rf_wishlist_draw_rewards(u8 *hud, const u16 *box, s32 hovered,
                                                    u32 alpha);
/* How many more of `item` the wishlist's entries need than the hunter has; 0 if none. */
__attribute__((weak)) u32 rf_wishlist_needs(u16 item);

/*
 * weapon-history.c, when it's in the blob (weak: 0 otherwise): around the
 * box's Sort, for what makes its call (favorites.c).
 */
__attribute__((weak)) void rf_history_tag(void);
__attribute__((weak)) void rf_history_follow(u8 *list, int apply);

/*
 * The smithy's Improve, when they're in the blob (weak: 0 otherwise):
 * favorites.c says a filter's pages on the box's page number; weapon-rite.c
 * says whether a box slot's weapon can be tempered, and whether its windows
 * are open over the box.
 */
__attribute__((weak)) void rf_favorites_filtered_pages(u32 pages);
__attribute__((weak)) u32 rf_weapon_temperable(u32 slot);
__attribute__((weak)) u32 rf_weapon_rite_open(void);

/*
 * photo.c, when it's in the blob (weak: 0 otherwise): whether photo mode is
 * on; and whether it holds the game this frame, in a quest or in town (its
 * Time lets some frames run). Known from the pad hook on, so the same to every
 * hook that frame, whichever runs first.
 */
__attribute__((weak)) u32 rf_photo_on(void);
__attribute__((weak)) u32 rf_photo_held(void);
/* Whether photo mode's Hunter is Hidden. */
__attribute__((weak)) u32 rf_photo_hides_hunter(void);
static inline int rf_photo_holds(void) { return rf_photo_held && rf_photo_held(); }
/*
 * The endless hunts (endless.c), when it's in the blob (weak: 0 otherwise).
 * rf_endless_on: whether the quest under way is an endless hunt (the Hunter's
 * Pact skips it). rf_quest_row: while it is, what the START menu's Abandon
 * Quest row is instead (quest-end.c asks, and calls `yes` on Yes; quest-end.c
 * leaves the end of the quest to it). rf_endless_pile: the merged rewards
 * while their screen shows more kinds than the game's 32 slots, `*slots`
 * pointing at them ({u16 item, s16 amount} each); 0 otherwise (send-all.c).
 * rf_endless_pile_changed: send-all.c sent from it. rf_endless_spent: the
 * ticks the clock has run in the run's hunts (each its own clock and limit),
 * for Quest Info's time spent (quest-time.c).
 */
struct rf_quest_row {
  const char *label; /* the row */
  const char *help;  /* the help bar */
  const char *title; /* the question's title, and its text */
  const char *ask;
  void (*yes)(u8 *q); /* the quest object */
};
__attribute__((weak)) u32 rf_endless_on(void);
/* overrun.c, when it's in the blob (weak: 0 otherwise): whether the quest departed on is its Snappy Litter!. */
__attribute__((weak)) u32 rf_overrun_on(void);
/* swarm.c, when it's in the blob (weak: 0 otherwise): whether the quest departed on lets a swarm out. */
__attribute__((weak)) u32 rf_swarm_on(void);
__attribute__((weak)) u32 rf_swarm_extras(void);
__attribute__((weak)) const struct rf_quest_row *rf_quest_row(void);
__attribute__((weak)) u32 rf_endless_pile(u16 **slots);
__attribute__((weak)) void rf_endless_pile_changed(void);
__attribute__((weak)) s32 rf_endless_spent(void);
/*
 * pact.c, when it's in the blob (weak: 0 otherwise): the time played when a
 * pact failed the quest by running its clock down, or -1 (quest-time.c).
 */
__attribute__((weak)) s32 rf_pact_spent(void);
/*
 * pact.c, when it's in the blob (weak: 0 otherwise): whether the Hunter's
 * Pact window is open or about to open on this quest (settling, pending,
 * open, or showing the sealed cards), so Sighting's 10 seconds wait until
 * the hunter is done choosing even when the game isn't paused.
 */
__attribute__((weak)) u32 rf_pact_open(void);
/*
 * The pacts in an emergency quest (emergency.c). They stay in force through
 * its second hunt, which starts with rf_pact_again(hud, em, count): `count`
 * of `em` to hunt. Their share of its clock is 1 / rf_pact_time_share().
 * Equipment they pay is held with the other rewards, until rf_pact_owed gives it (0: it's lost).
 */
__attribute__((weak)) void rf_pact_again(u8 *hud, u32 em, u32 count);
__attribute__((weak)) u32 rf_pact_time_share(void);
__attribute__((weak)) void rf_pact_owed(u32 give);
/*
 * What another large monster takes (pact-added.c): the KB the quest's areas
 * leave its two tracks, with `slots` model slots for small monsters (0: not
 * known, or none); a species' model or sound in KB (0xFFFFFFFF: not known)
 * and overlay group (0xFF: none); and the monsters the disc's quests put on a
 * map, RF_POOL_ENTRY bytes each: u8 emID, u8 ranks (1 Low, 2 High, 4 G), u16,
 * then the spawn record.
 */
#define RF_POOL_ENTRY 64
__attribute__((weak)) u32 rf_pact_room(const u8 *header, u32 slots);
__attribute__((weak)) u32 rf_pact_size(u32 em, u32 sound);
__attribute__((weak)) u32 rf_pact_overlay(u32 em);
__attribute__((weak)) const u8 *rf_pact_map_pool(u32 map, u32 *count);
/* swarm.c: the largest free block of the heap the units share, in bytes; roam.c: whether em could roam a map its quests never use. */
__attribute__((weak)) u32 rf_swarm_free(void);
__attribute__((weak)) u32 rf_roam_foreign(u32 em, u32 map);
/* Whether it can be brought to one: as foreign, or by its own AI, which knows the maps its quests use and their day or night twins. */
__attribute__((weak)) u32 rf_roam_reaches(u32 em, u32 map);
/*
 * Rewards added after the roll, `n` {u16 item, u16 amount} pairs tagged
 * `category`: into the reward box's free slots, and past its 32 into the
 * bigger grid. In every blob with the Guild perks, endless hunts or not. A
 * lost endless hunt gets none.
 */
__attribute__((weak)) void rf_endless_add_rewards(const u16 *items, u32 n, u8 category);
/*
 * The rolled rewards taken out of the game's hands and paid back later
 * (emergency.c): _hold copies them, up to RF_PILE kinds with their categories;
 * _pay adds them `times` over, what's tagged Pact once, to what's in the reward box then.
 */
#define RF_PILE 91
typedef struct {
  u16 item;
  s16 amount;
} rf_reward;
__attribute__((weak)) u32 rf_endless_hold(rf_reward *items, u8 *cats);
__attribute__((weak)) void rf_endless_pay(const rf_reward *items, const u8 *cats, u32 n, u32 times);

/*
 * emergency.c, when it's in the blob (weak: 0 otherwise): 1 from the moment an
 * emergency's second hunt is under way until it's lost or its rewards are
 * settled. Whether anything is paid is rf_emergency_unpaid's.
 */
__attribute__((weak)) u32 rf_emergency_on(void);
/* Whether the quest was loaded with a second hunt's monster in its first track's room. */
__attribute__((weak)) u32 rf_emergency_beside(void);
/* Whether monster `m` is its second hunt's elite. */
__attribute__((weak)) u32 rf_emergency_elite(const u8 *m);
/* 1 while it rolls the first hunt's rewards to hold them, with the same quest perhaps to go on. */
__attribute__((weak)) u32 rf_emergency_holding(void);
/* What its second hunt leaves out of the quest's own counts of a species: caught, and parts broken << 16. */
__attribute__((weak)) u32 rf_emergency_aside(u32 em);
/* 1 while a second hunt isn't won: nothing is paid if the quest is left. */
__attribute__((weak)) u32 rf_emergency_unpaid(void);
/* The species a second hunt is for, 0 outside one. */
__attribute__((weak)) u32 rf_emergency_second(void);
/* The zenny a won second hunt has of the first one's, once it's in the reward. */
__attribute__((weak)) u32 rf_emergency_stake(void);
/* perks-starter.c: the Guild Points of the clear, which wait for the held rewards to be paid. */
__attribute__((weak)) void rf_perks_village_points(const u8 *quest);
/* The quest file's own reward chances back, before a second hunt or an elite's rise: Fortune doubles them again (perks-fortune.c). */
__attribute__((weak)) void rf_perks_fortune_again(void);
/* A reward list entry's chance without Fortune's doubling, for Poogie's luck to tell the rarer by (perks-fortune.c). */
__attribute__((weak)) u32 rf_perks_fortune_undoubled(const u16 *entry);
/* The bodies so far are paid for (perks-spoils.c); and what the perks pay for the second hunt's species. */
__attribute__((weak)) void rf_perks_second_hunt(void);
__attribute__((weak)) void rf_perks_second_rewards(u8 *quest, u32 em, u32 carves);
/* Whether the quest's clock, `now` and as last seen, says a new quest: a second hunt puts it up too. */
static inline int rf_clock_restarted(s32 now, s32 before) {
  return now > before && !(rf_emergency_on && rf_emergency_on());
}

/* poogie.c, when it's in the blob (weak: 0 otherwise): a bit per Poogie perk it can do. */
__attribute__((weak)) u32 rf_poogie_can(void);

/*
 * The save's Guild Points (u32): what the quest end's tally has added up, never
 * spent by the game. Its Village board shows Kushala Daora, Lunastra,
 * Chameleos and Teostra only past 5,000, 10,000, 15,000 and 20,000 of it
 * (`lobby_task`'s board filter, EU 0x09A8A778), so Guild perks spend from
 * `points_spent` (perks.c, guild_balance), never from this.
 */
#define RF_SAVE_GUILD_POINTS 0x696EC

/*
 * Hunter's Pact's Guild perks, the island's perks in order (perks-pact.c):
 * rf_pact_perks() has bit k set for perk k owned. pact.c reads
 * it; without the Guild perks it isn't linked (weak: 0).
 */
enum {
  RF_PACT_HEAD,      /* Hunter's Pact: zenny a quarter higher, a jackpot's aside */
  RF_PACT_LUCKY,     /* Lucky Star: jackpots one window in 8 */
  RF_PACT_CLOVER,    /* Four-Leaf: jackpots one window in 6 */
  RF_PACT_WIND,      /* Second Wind: a jackpot outlasts a faint */
  RF_PACT_FATE,      /* Fate's Favour: a jackpot in every window */
  RF_PACT_HAUL,      /* Heavy Haul: items one more */
  RF_PACT_POCKETS,   /* Deep Pockets: quest rewards one more draw */
  RF_PACT_ARMORY,    /* Armory: hard pacts pay pieces more often */
  RF_PACT_DUE,       /* Master's Due: a grade up, hard pacts twice */
  RF_PACT_LOOK,      /* Second Look: a redraw a quest */
  RF_PACT_GAMBLER,   /* Gambler's Eye: a redraw can be a jackpot */
  RF_PACT_TERMS,     /* Your Terms: R changes a card's reward */
  RF_PACT_PERKS_ALL
};
__attribute__((weak)) u32 rf_pact_perks(void);

/* What a hunt's record asks of other features (hunt-stats.c; weak: 0, unknown, without them). */
/* perks.c: how many Guild perks are owned; and Hunter Rank 1-9, with the village stars << 4. */
__attribute__((weak)) u32 rf_perks_owned(void);
__attribute__((weak)) u32 rf_perks_progress(void);
/*
 * elite.c: whether a living large monster is an elite. With `roll` 0, only whether an emergency's
 * second hunt makes it one, as it can one already rolled.
 */
#define RF_ELITE_UNKNOWN 0 /* as yet: ask again */
#define RF_ELITE_NO 1
#define RF_ELITE_YES 2
__attribute__((weak)) u32 rf_elite_is(u8 *m, u32 roll);
/*
 * pact-keep.c: what took the local hunter's health to 0 last: a monster's emID or RF_FAINT_*,
 * and for a monster's attack 1 + its row << 8. 0 if it isn't known. Read as the faint is seen.
 */
enum {
  RF_FAINT_POISON = 200, /* in saves and on the server: add at the end only */
  RF_FAINT_HEAT,
  RF_FAINT_LAVA,
  RF_FAINT_CARRIED, /* a Powderstone's or a Khezu Whelp's */
  RF_FAINT_BOMB,    /* a hunter's or a Comrade's */
  RF_FAINT_SOULLINK,
  RF_FAINT_OTHER
};
__attribute__((weak)) u32 rf_faint_cause(void);

/*
 * The Hunter's Pact vote on an online quest (pact-vote.c, with online play;
 * weak: without it, online quests have no pacts). The server's word on it
 * (apps/adhoc-server/src/pacts.ts): rf_vote_begin asks, and the vote's
 * state is kept up to date in what it returns until rf_vote_end.
 * rf_vote_cast sends this hunter's cards taken (bits 0-2) and RF_VOTE_SEALED.
 * rf_vote_deal sends what the host's cards pay, which every hunter's then do.
 */
enum { RF_VOTE_ASKING, RF_VOTE_OPEN, RF_VOTE_DECIDED, RF_VOTE_NONE, RF_VOTE_LOST };
#define RF_VOTE_ELIGIBLE 1
#define RF_VOTE_SEALED 0x80
#define RF_VOTE_VOTERS 8
#define RF_VOTE_NOBODY 0xff
#define RF_VOTE_NAME 8
#define RF_VOTE_CARDS 3
/* What one of the host's cards pays, as sent: nothing in it is one disc's own (its pool, its perks). */
struct rf_vote_card {
  u8 penalty; /* pact.c's, which every disc drew alike: a card of another isn't taken */
  u8 reward;  /* its R_* */
  u8 type;    /* of the item or piece: the pool's */
  u8 amount;  /* of the item, or the quest rewards added */
  u16 id;     /* the item's or piece's; 0xffff for none */
  u16 pad;
  u32 zenny;  /* the zenny it adds */
};
struct rf_vote {
  u8 phase;  /* RF_VOTE_* */
  u8 count;  /* voters */
  u8 host;   /* the host's place among them, or RF_VOTE_NOBODY */
  u8 me;     /* this hunter's, or RF_VOTE_NOBODY */
  u8 taken;  /* decided: the cards taken */
  u8 dealt;  /* 0 until the host's cards have come (`cards`), then another number each time they change */
  u16 left;  /* frames the vote has left, counted down as they pass */
  u32 seed;  /* the penalties' draw */
  u32 kinds; /* the penalties that fit every hunter (pact.c's NEEDS_*) */
  u8 votes[RF_VOTE_VOTERS];
  u16 names[RF_VOTE_VOTERS][RF_VOTE_NAME]; /* each voter's hunter, UTF-16, zeros if not known */
  struct rf_vote_card cards[RF_VOTE_CARDS]; /* what the host's cards pay */
};
__attribute__((weak)) struct rf_vote *rf_vote_begin(u32 quest, u32 flags, u32 kinds);
__attribute__((weak)) void rf_vote_cast(u32 votes);
__attribute__((weak)) void rf_vote_deal(const struct rf_vote_card *cards);
__attribute__((weak)) void rf_vote_end(void);
/*
 * A party's pacts, for one of it who was cut off as they were voted on (hunt-rejoin.c): the vote as it was
 * decided. rf_pact_deal gives this hunter's, `taken` 0 with none sealed; rf_pact_deal_late has
 * one whose own vote was lost take them up, as one who loads late does; rf_vote_late is pact-vote.c's
 * part, 0 where they don't fit this hunter.
 */
struct rf_pact_deal {
  u32 seed, kinds;
  u8 taken, dealt; /* dealt: `cards` is what the host's pay */
  u8 part, less; /* Break's: its bit, one up, and the health taken off for it; 0 with none */
  struct rf_vote_card cards[RF_VOTE_CARDS];
};
__attribute__((weak)) void rf_pact_deal(struct rf_pact_deal *out);
__attribute__((weak)) void rf_pact_deal_late(const struct rf_pact_deal *deal);
__attribute__((weak)) u32 rf_vote_late(const struct rf_pact_deal *deal);
/* Monsters of this species that fall now were captured in another copy of the quest: no kill for Capture or nothing. */
__attribute__((weak)) void rf_pact_captured(u32 em, u32 index);
/*
 * What this hunter's pacts are doing, for the server's log (pact-share.c; hunt-stats.c sends it):
 * the cards taken (bits 0-2), those that still hold (8-10), and those whose item or piece was put in
 * the rewards (16-18); then what lost the jackpot (24-25, RF_JACKPOT_LOST_*), and RF_PACT_SAID_*.
 * 0 with no pacts sealed, but for the vote lost. rf_pact_cards_said gives what its own cards pay, and returns its Guild
 * perks owned (bit RF_PACT_*).
 */
enum { RF_JACKPOT_LOST_FAINT = 1, RF_JACKPOT_LOST_BOUNCE, RF_JACKPOT_LOST_UNPAID };
#define RF_PACT_SAID_LOST 24
#define RF_PACT_SAID_FAILED (1u << 29)  /* a pact failed the quest (run_out) */
#define RF_PACT_SAID_NO_VOTE (1u << 30) /* the vote was lost: no pacts */
#define RF_PACT_SAID_WIND (1u << 31)    /* Second Wind kept the jackpot */
__attribute__((weak)) u32 rf_pact_said(void);
__attribute__((weak)) u32 rf_pact_cards_said(struct rf_vote_card *cards);
/*
 * This quest's pacts for a hunt's record (hunt-log.h's HUNT_PACTS bits): the three cards as they were
 * sealed, by number, which of them were taken, whether one ran the quest's clock out (One cart and
 * Glass fail it by the game's own faints instead), and which of those taken still hold (a jackpot lost to
 * a faint or a bounce doesn't). 0 with none
 * offered or sealed, or the vote on them lost. The numbers are in saves, in files and on the server.
 */
#define RF_PACT_CARD_SHIFT(k) (3 + 7 * (k)) /* card k's number: 7 bits */
#define RF_PACT_TAKEN_SHIFT 24              /* a bit a card */
#define RF_PACT_RECORD_FAILED (1u << 27)    /* run_out */
#define RF_PACT_HELD_SHIFT 28               /* a bit a card */
#define RF_PACT_FIRST_JACKPOT 64            /* jackpots count from here, the other penalties from 1 */
__attribute__((weak)) u32 rf_pact_record(void);
/*
 * Soullink on an online quest (pact-vote.c, with the vote): the hunters on it
 * share one health, which the server keeps (apps/adhoc-server/src/souls.ts).
 * rf_soul_begin starts this hunter's part, for the vote's seed (the same on
 * every disc of the party, so the server knows them for one quest);
 * rf_soul_post hands it this hunter's own changes to its health since,
 * a running sum in shares of RF_SOUL_FULL (a hit down, a heal up), and its
 * faints (the server's and the game's own). What the server last said is
 * kept in what rf_soul_begin returns, until rf_soul_end.
 */
#define RF_SOUL_FULL 0x10000
struct rf_soul {
  u8 heard;    /* the server has answered, lately */
  u8 pad;
  u16 faints;  /* the times the shared health ran out on this hunter's change: theirs to faint */
  s32 pool;    /* the shared health, 0 to RF_SOUL_FULL */
  s32 counted; /* how much of this hunter's sum is in it */
};
__attribute__((weak)) struct rf_soul *rf_soul_begin(u32 seed);
__attribute__((weak)) void rf_soul_post(s32 sum, u32 faints);
__attribute__((weak)) void rf_soul_end(void);

/* The save's Whetstone data, set up by rf_init before any feature's init. */
struct rf_save_data *rf_save_data(void);
/*
 * A word that's 0 as the game starts and lasts until it closes. Every static
 * is wiped when a save loads, as the loader reads the blob in anew; this
 * one is the loader's (code-loader.ts, STATUS.kept).
 */
extern u32 *rf_kept;
#define RF_KEPT_PPSSPP_SETUP 1 /* ppsspp-setup.c wrote PPSSPP's settings, for the next start */
#define RF_KEPT_OFFLINE 2      /* village-ghosts.c: the player set Online OFF, which Auto-connect leaves so */
struct rf_save_more *rf_save_more(void);

/*
 * The town bank (runtime.c; docs/code-loader.md, "The town bank"): memory
 * the town (lobby_task.ovl) leaves free and a quest (game_task.ovl) fills.
 * Zeroed statics declared between RF_TOWN_BEGIN and RF_TOWN_END go there, as
 * do a feature's town tables (LoaderPart.town); a disc without a bank links
 * them with the rest. Each time the town loads, the runtime reads the bank's
 * tables in from the disc and zeroes its statics.
 *
 * Code may read or write them only while rf_town_ready(): the bank holds
 * this load's bytes, and the town is still loaded. Otherwise the memory is a
 * quest's (or another overlay's on its way in). It's checked each frame, as
 * it goes false at once when another overlay starts to load. Anything kept
 * outside the bank that says what's in it (a count of what was made there)
 * must go with it: put it in the bank too.
 */
#define RF_TOWN_BEGIN _Pragma("clang section bss=\".town\"")
#define RF_TOWN_END _Pragma("clang section bss=\"\"")
int rf_town_ready(void);
/*
 * As rf_town_ready(), but also while the Training School (arcade_task.ovl) is
 * loaded on a disc with the bundled quests: for data it reads too.
 */
int rf_town_held(void);

/*
 * Room in the blob for what only a quest has or only the town does, one at a time (runtime.c): the
 * Dire monsters' palettes and patches (dire.c), or what village-night.c builds. Whoever takes it finds
 * the other's bytes there: it writes its own first, each time a quest or the town loads.
 */
#define RF_STAGE_ROOM_BYTES 18432
extern u8 rf_stage_room[RF_STAGE_ROOM_BYTES];

/*
 * The features only the town has go in the bank whole, code and all: those in
 * TOWN_OBJECTS (src/patches/town-bank.ts). Their init runs again each time
 * the town loads, with everything of theirs fresh from the file, and their
 * callbacks (of the menu and pad hooks only) are skipped while it's away.
 * Nothing outside the bank may refer to them, which the linker checks. A
 * zeroed static of theirs that must outlast a quest is marked RF_RESIDENT,
 * and their init must leave it be.
 */
#define RF_RESIDENT __attribute__((section(".bss.resident")))

/*
 * The save's pause byte: 0 playing, 1 paused, 4 unpausing. 2 is Whetstone's:
 * the game takes it as paused, without the pause's dimming, which the loader
 * patches to draw for 1 only (src/patches/photo.ts).
 */
#define RF_SAVE_PAUSE 0x6af1a
#define RF_PAUSED 1
#define RF_STOPPED 2

/*
 * Whether the game is paused: the quest frame and pad hooks still run, so a
 * feature that counts play time on them skips these frames.
 */
static inline int rf_paused(const u8 *save) { return save && save[RF_SAVE_PAUSE]; }

/*
 * Whether the game played this quest frame: under photo mode, a frame its Time
 * let run (the pause byte is 0 before photo.c's quest frame hook and 2 after,
 * so it can't tell); otherwise not paused. In town, where the pause byte isn't
 * the town's, test rf_photo_holds() alone.
 */
static inline int rf_played(const u8 *save) {
  return rf_photo_on && rf_photo_on() ? !rf_photo_holds() : !rf_paused(save);
}

/* Whether event flag `n` is set in the save (the EBOOT's own test, inline). */
static inline u32 rf_flag(const u8 *save, u32 n) {
  return (*(const u16 *)(save + RF_SAVE_FLAGS + (n >> 4) * 2) >> (n & 15)) & 1;
}

/*
 * Called after every load of the blob, with the save struct (a fixed
 * address per region) and where the blob starts. Everything in the blob,
 * code and data, is fresh from the disc at this point.
 */
void rf_init(u32 reason, u8 *save, u8 *blob, u32 *kept);

/*
 * Game functions the linker provides (src/patches/code-loader.ts).
 *
 * Calling convention: blob code is compiled as O32 (clang has no MIPS EABI),
 * while PSP code passes arguments 5-8 in $t0-$t3 and aligns 64-bit ones
 * differently. Calls between the two agree only for up to four 32-bit
 * integer or pointer arguments and a 32-bit result: keep every game function
 * a blob calls, and every entry the game calls in a blob, to that.
 */
s32 sceIoOpen(const char *path, s32 flags, s32 mode);
s32 sceIoRead(s32 fd, void *data, u32 size);
s32 sceIoClose(s32 fd);

/*
 * Game hooks (runtime.c): the code loader points game calls at stubs that
 * make the call, then run rf_hookN in the blob, if it's loaded. A feature
 * registers callbacks with rf_on from its init, which runs from rf_init after
 * every load. The argument is the HUD object for the first two.
 *
 * RF_HOOK_QUEST_FRAME: every frame of a quest (game_task.ovl's call to the
 *   HUD's update), menus and pauses included.
 * RF_HOOK_HUD: just after the hunter's health and stamina gauges are drawn,
 *   which the game skips when the HUD is hidden (cutscenes, the HUD option).
 *   Draw here with the HUD's own routines to sit in the same layer.
 * RF_HOOK_PAD: once a frame in every task, inside the game's pad read, just
 *   after it reads the controller and before the task runs. The argument is
 *   the system's SceCtrlData: buttons a u32 at +4, the stick bytes at +8 and
 *   +9. The game ignores input while its pad object's +0x17 is 1 (shops,
 *   dialogues); set it to keep the buttons from the game, as they do.
 */
#define RF_HOOK_QUEST_FRAME 0
#define RF_HOOK_HUD 1
#define RF_HOOK_PAD 2
/*
 * RF_HOOK_QUEST_LOAD: around both calls to the quest loader (accepting a
 *   quest in town, departing on it), once before the call and once after.
 *   The argument is a struct rf_load; before the call, a callback may change
 *   `id`, which is what the loader is then called with. The loader is a
 *   state machine its caller runs every frame until it returns 1; the step
 *   byte (RF_QUEST_LOADER_STEP) is 0 when a new load starts.
 */
#define RF_HOOK_QUEST_LOAD 3

#define RF_LOAD_ACCEPT 0 /* lobby_task: the quest is accepted */
#define RF_LOAD_DEPART 1 /* game_task: the quest starts */
#define RF_LOAD_AFTER 2  /* either call returned; `result` is its $v0 */
struct rf_load {
  u8 *quest; /* the quest object */
  u32 id;
  u8 *buf; /* where it decrypts the quest; 0 for the default buffer */
  u32 result;
  u32 phase;
};
/* The quest object's loader state (the loader's code pins them). */
#define RF_QUEST_LOADED_FILE 0x714 /* u16: the file in the buffer; not read again */
#define RF_QUEST_LOADER_STEP 0x716 /* u8 */

/*
 * RF_HOOK_REWARDS: once a completed quest, just after its rewards are rolled
 *   into the save's reward box (save +0x390: 32 slots of item and amount,
 *   u16 each) and before the reward screen shows them.
 */
#define RF_HOOK_REWARDS 4
/*
 * RF_HOOK_QUEST_CARD: just after lobby_task draws the quest counter's card
 *   (the Village Chief's and the Guild's), every frame it shows. The
 *   argument is the counter object. Draw here with the HUD's routines and
 *   the printer: the card leaves its layers set.
 */
#define RF_HOOK_QUEST_CARD 6

/*
 * rf_hook5 isn't a callback hook: it replaces the EBOOT's weighted picker,
 * which every carve, capture, break and (Whetstone routes them through it)
 * quest reward rolls with: `u32 rf_hook5(const u16 *list, u16 *quantity)`.
 * The list is (chance, item) entries, or (chance, item, quantity) when
 * `quantity` isn't 0, ending at chance 0xFFFF; it returns the item, or
 * 0xFFFF for none, and writes the quantity (0 for none). One feature
 * defines it (poogie.c); without one, or before the blob loads, the game's
 * own picker runs.
 */
#define RF_HOOK_PICK 5

/*
 * RF_HOOK_HIT: every time a hit lands on a monster, just after the game
 *   adds its damage to the part's damage for the frame (the monster's
 *   RF_HIT_PART_DAMAGE, s16 per part, which its next update takes off its
 *   HP times its defense multiplier). The argument is a struct rf_hit. A
 *   callback may add to the part's damage. Only in quests (game_sub.ovl).
 *   A callback that shows or counts what a hit took (damage numbers, hunt
 *   statistics) registers with rf_on_hit_taken instead: it runs after all of
 *   these, with what they added in the struct's `added`.
 */
#define RF_HOOK_HIT 7
/*
 * RF_HOOK_MENU: the START menus' calls (the quest's and the village's),
 *   whose last entry the game leaves as a greyed placeholder. The argument
 *   is a struct rf_menu for one of each menu's four calls, `site`: its
 *   menu * 4 + RF_MENU_LABEL (the list draw's label getter, for every row),
 *   RF_MENU_SELECT (× in the list: `select(hud, cursor)`, 0 opens the entry),
 *   RF_MENU_RUN (each frame an entry runs: `run(hud, cursor, buttons)`, 0
 *   stays, 0x2000 goes back to the list, 8 closes the menu) or RF_MENU_DRAW
 *   (the menu's layer draw, `draw(hud)`). A callback that sets `handled`
 *   gives back `result` instead of the game's call, which it can make itself
 *   (rf_forward); otherwise the game's call runs as it was. menu.c
 *   uses it (features add settings to its window, rf_add_setting), and
 *   send-all.c, with its own call (RF_CALL_REWARD_LABEL).
 */
#define RF_HOOK_MENU 8
#define RF_HOOKS 9
/*
 * Entry hooks, not rf_on's: ratio.c's rf_hook9 and rf_hook10, which the
 * loader's stubs call with the game routine's own arguments (RF_HOOKS stays
 * the rf_on hooks' count).
 */
#define RF_HOOK_DRAW 9
#define RF_HOOK_PROJECT 10
#define RF_HOOK_FLASH 11
/* The game's item icon routine, with its registers (pact.c's rf_hook12): `rf_hook12(const u32 r[10])`, $a0-$a3, $v0, $ra, $t0-$t3. */
#define RF_HOOK_ICON 12
/* The game's health change of a hunter (`rf_hook13(u32 r[10])`, as RF_HOOK_ICON's registers: $a0 the hunter, $a1 the change), which it may rewrite. */
#define RF_HOOK_HEAL 13
/* Wardrobe (wardrobe.c): the armour model getters by player record (`rf_hook14(u32 r[10])`) and by save (`rf_hook15`), whose $a0 it may point at a shadow copy. */
#define RF_HOOK_WARDROBE_PLAYERS 14
#define RF_HOOK_WARDROBE_SAVE 15
/*
 * Online, a hit on a monster another console runs: the hit function stops
 * there before the damage, so RF_HOOK_HIT never comes. Runtime.c's
 * `rf_hook16(struct rf_hit_elsewhere *h)`, on the consoles that don't run it,
 * every hunter's hits: features read them with rf_on_hit_elsewhere, not rf_on.
 */
#define RF_HOOK_HIT_ELSEWHERE 16

/*
 * Reward screen categories (reward-colors.c): mod-added rewards (Hunter's
 * Pact, Guild perks' Elder Hoard) tag their reward box slots (0..31) here
 * after the game's sort. Weak: 0 when reward-colors.c isn't linked.
 */
#define RF_REWARD_QUEST 1
#define RF_REWARD_BONUS 2
#define RF_REWARD_CAPTURE 3
#define RF_REWARD_BREAK 4
#define RF_REWARD_PACT 5
#define RF_REWARD_ELITE 6
__attribute__((weak)) void rf_reward_tag(u32 slot, u8 category);
/*
 * Elite monsters (elite.c) tell reward-colors.c which of the main reward
 * table's draws they added: bit k for the table's kth draw (from 0). The
 * quest's reward roll tags those slots Elite, and clears it.
 */
__attribute__((weak)) void rf_reward_elite_draws(u32 draws);
/* As rf_reward_elite_draws, for the draws the Hunter's Pact added (pact.c): tagged Pact. */
__attribute__((weak)) void rf_reward_pact_draws(u32 draws);
/* elite.c: the pact took `n` draws back out of the main table, from its `at`th on. */
__attribute__((weak)) void rf_elite_undrawn(u32 at, u32 n);
/* elite.c: the elites out that pay once they're downed, a draw each: the pact leaves room for them. */
__attribute__((weak)) u32 rf_elite_owed(void);
/* elite.c: a reward list entry's chance without an elite's rise, by which Fortune tells the rare ones. */
__attribute__((weak)) u32 rf_elite_unraised(const u16 *entry);
/* The hunter slept in the House's bed (stay-in-bed.c): elites roll anew (elite.c). */
__attribute__((weak)) void rf_elite_rested(void);
/* Resting rolled the village too (house.bedCycle): the Hunter's Pact draws new offers (pact.c). */
__attribute__((weak)) void rf_pact_rested(void);
/* and the Request Board turns its round (requests.c). */
__attribute__((weak)) void rf_requests_rested(void);
/* and the kitchen has another cook-off (chef-duel.c). */
__attribute__((weak)) void rf_cook_off_rested(void);
/* The category reward-colors.c gave reward box slot `slot` (0..31) in the last roll; 0 for none. */
__attribute__((weak)) u8 rf_reward_category(u32 slot);
/* Whether Poogie's luck made the slot's reward rarer. */
__attribute__((weak)) u32 rf_reward_lucky(u32 slot);
/* A category's label as the reward screen has it ("Quest Reward", in its colour), and its swatch's colour. */
__attribute__((weak)) const char *rf_reward_label(u32 category);
__attribute__((weak)) const u8 *rf_reward_rgb(u32 category);
/*
 * Poogie's luck (poogie.c) tells reward-colors.c of every pick its picker
 * makes: `quantity` as the picker was given it (a reward box slot's amount
 * for a quest, capture or break reward), the item, and whether the luck
 * changed it to a rarer item than the first roll drew. The reward screen
 * stamps a snout on the slots the luck upgraded.
 */
__attribute__((weak)) void rf_reward_picked(const u16 *quantity, u32 item, u32 lucky);
/*
 * As rf_reward_tag, for a reward placed straight after the one pick it came
 * from, made with a quantity in no slot (Elder Hoard's): the slot takes that
 * pick's luck if it holds the pick's item. A reward made of several picks
 * (Victory Spoils' stacks) tags with rf_reward_tag, which takes no luck.
 */
__attribute__((weak)) void rf_reward_tag_pick(u32 slot, u8 category);
/*
 * rf_reward_tint (reward-colors.c): tints a reward grid's cells by their
 * categories (`cats`, one a cell; `slots` the item and amount pairs) and
 * draws the hovered cell's source label, for a grid laid out as `g` says.
 * Its own grid uses it; so do the endless hunts' bigger one.
 */
struct rf_reward_grid {
  u16 x, y, step_x, step_y, cell, cols;
};
__attribute__((weak)) void rf_reward_tint(u8 *hud, const struct rf_reward_grid *g, const u8 *cats,
                                          const u16 *slots, u32 n, s32 hovered);

/*
 * ratio.c, on a disc that has it (weak: 0 otherwise). On a screen ratio other
 * than the PSP's, what's drawn flat is squashed towards the screen's middle.
 * A feature drawing over the world says where: rf_ratio_about(x, y) squashes
 * towards that point instead, so it stays on it, and rf_ratio_hold() leaves
 * what's drawn as it is, to match the stretched scene; the game's projection
 * (rf_project) gives its point as it is while held, too. rf_ratio_done() ends
 * either. A window of our own drawn from the HUD hook wraps itself in
 * rf_ratio_middle and rf_ratio_middle_done, which keep it in the middle of a
 * screen whose HUD sits at the edges. About and hold act on what's drawn at once (sprites and fills). Text is only
 * queued, and drawn at the end of the frame: rf_ratio_out moves a point out
 * so that text printed at it lands on it. rf_ratio_set takes camera.c's
 * factor on the aspect.
 *
 * What's drawn from the HUD hook shrinks with the hunter's panel (hud.size),
 * as a gauge under it should. What sits elsewhere keeps its size inside
 * rf_ratio_about, rf_ratio_hold or rf_ratio_middle, or, where it only isn't
 * part of the panel, between rf_ratio_full and rf_ratio_middle_done. What
 * sits in the bottom left corner is placed and sized as the item bar in the
 * other one between rf_ratio_corner and rf_ratio_middle_done, and what sits
 * centred along the bottom edge between rf_ratio_bottom and
 * rf_ratio_middle_done. Text needs one of the last four.
 */
#ifdef __mips_hard_float
__attribute__((weak)) void rf_ratio_set(float factor);
#endif
__attribute__((weak)) void rf_ratio_about(s32 x, s32 y);
__attribute__((weak)) void rf_ratio_hold(void);
__attribute__((weak)) void rf_ratio_done(void);
__attribute__((weak)) void rf_ratio_out(s32 *x, s32 *y);
__attribute__((weak)) void rf_ratio_middle(void);
__attribute__((weak)) void rf_ratio_full(void);
__attribute__((weak)) void rf_ratio_corner(void);
/*
 * With a part of the hunter's panel, off the screen when that's hidden
 * (hud-show.c), until rf_ratio_middle_done: the health and stamina bars, the
 * sharpness, and the name plates.
 */
__attribute__((weak)) void rf_ratio_vitals(void);
__attribute__((weak)) void rf_ratio_blade(void);
__attribute__((weak)) void rf_ratio_names(void);
/* runtime.c, round the HUD hook: the bars are drawn, and the sharpness is next. */
__attribute__((weak)) void rf_ratio_bars_drawn(void);
__attribute__((weak)) void rf_ratio_blade_next(void);
__attribute__((weak)) void rf_ratio_bottom(void);
__attribute__((weak)) void rf_ratio_middle_done(void);
/*
 * The size what's drawn now shrinks to, 16.16 (0x10000 full size): the
 * hunter's panel's (hud.size) from its routine, as the HUD hook's draws.
 */
__attribute__((weak)) u32 rf_ratio_size(void);
/*
 * On a wider screen with HUD width, a menu's windows go out towards the
 * screen's sides, each towards the side its middle is on, found from its
 * pieces. A screen of ours whose windows touch (and so would be taken as one
 * centred window) says instead: what it draws after rf_ratio_side(side) is one
 * window going to that side (RF_RATIO_LEFT, RF_RATIO_RIGHT, or 0 for the
 * middle), until the next call; RF_RATIO_AUTO goes back to finding them.
 */
#define RF_RATIO_LEFT (-1)
#define RF_RATIO_RIGHT 1
#define RF_RATIO_AUTO 2
__attribute__((weak)) void rf_ratio_side(s32 side);

#define RF_MENU_LABEL 0
#define RF_MENU_SELECT 1
#define RF_MENU_RUN 2
#define RF_MENU_DRAW 3
#define RF_MENU_QUEST 0
#define RF_MENU_VILLAGE 1
/*
 * Other game calls go through the same stub, from site 8 on (menu.c leaves
 * them alone). RF_CALL_REWARD_LABEL: box() getting a row's label from
 * game_task's messages (its names 4), `msg(object, id)`, with the row in
 * `s2` and box()'s list of IDs in args[2] (send-all.c). The target camera's
 * call (target-camera.c), the follow camera's read of the yaw it turns to,
 * is known by its `game` instead: its site depends on which calls a disc has.
 */
#define RF_CALL_REWARD_LABEL 8
struct rf_menu {
  u32 args[4];      /* the call's $a0-$a3 */
  u8 *s0;           /* RF_MENU_LABEL: the row's colour byte (0xA greys it) */
  u32 s2;           /* RF_MENU_LABEL in the village: where the row's ID is */
  u32 site;         /* menu * 4 + RF_MENU_*, or an RF_CALL_* */
  const void *game; /* the function the game called */
  u32 handled;
  s32 result;
  u32 more[4]; /* the call's $t0-$t3: its fifth to eighth arguments */
};
#define RF_BUTTON_SELECT 0x0001
#define RF_BUTTON_START 0x0008
#define RF_BUTTON_UP 0x0010
#define RF_BUTTON_RIGHT 0x0020
#define RF_BUTTON_DOWN 0x0040
#define RF_BUTTON_LEFT 0x0080
#define RF_BUTTON_CIRCLE 0x2000 /* back, in the game's menus */
#define RF_BUTTON_CROSS 0x4000  /* choose */
#define RF_BUTTON_TRIANGLE 0x1000
#define RF_BUTTON_SQUARE 0x8000
#define RF_BUTTON_L 0x0100
#define RF_BUTTON_R 0x0200

/*
 * A menu's buttons as the player presses them: `mask` with × and ○ traded while Swap × and ○
 * is on (swap-confirm.c), as it trades the game's menus'. Tests of confirm and back go through
 * it; the hunter's actions and their icons don't. The icons stay the disc's: ~B00 and ~B01
 * draw the traded buttons while it's on (button-icons.c).
 */
u32 rf_swap_mask(u32 mask); /* runtime.c */

/*
 * A setting in Whetstone's START menu entry (menu.c): a name, its help
 * (lines of up to 28 columns, split by '\n', at most 6) and its choices,
 * which left, right and × step through, or by its `kind` a tick box or a
 * window to open. `get` and `set` keep the
 * choice, in the feature's field of rf_save_data so it lasts. A feature
 * adds its settings from its init; menu.c is only linked in when a disc has
 * the menu hook, so call it through a weak declaration and check it.
 */
struct rf_setting {
  const char *name; /* up to 20 columns */
  const char *help;
  const char *const *choices;
  u32 count;
  u32 (*get)(void);
  void (*set)(u32 choice);
  u32 group; /* its tab in the window: RF_GROUP_* */
  int (*grey)(void); /* drawn grey while it says so, though a choice can still be changed; one that opens a window shows no button then; or 0 */
  u32 kind; /* RF_ROW_*: how its value is drawn, which says what the buttons do to it */
};
#define RF_ROW_CHOICE 0 /* one of several: the arrows either side of it */
#define RF_ROW_SWITCH 1 /* off (choice 0) or on: a tick box */
#define RF_ROW_OPENS 2  /* a window, by its `set`: the confirm button's icon, and only that button does */
/* The Whetstone window's tabs, in order (menu.c names them). */
#define RF_GROUP_HUD 0
#define RF_GROUP_SHOW 1
#define RF_GROUP_NUMBERS 2
#define RF_GROUP_CAMERA 3
#define RF_GROUP_GRAPHICS 4
#define RF_GROUP_HUNTER 5
#define RF_GROUP_SOUND 6
#define RF_GROUP_ACCESS 7
#define RF_GROUP_ONLINE 8
#define RF_GROUPS 9
void rf_add_setting(const struct rf_setting *setting);

/*
 * An entry added to a START menu (menu.c), under the game's on the first page
 * while it has room (4 in the quest's, 5 in the village's), then on the
 * second; up to 8 a menu. Choosing it closes the menu and calls `run`.
 * `help` is two lines of up to 34 columns, split by '\n', in the menu's help
 * bar while the cursor's on it. A feature adds its entries from its init;
 * menu.c is only linked in when a disc has the menu hook, so call it through
 * a weak declaration and check it. `menu` is RF_MENU_QUEST or RF_MENU_VILLAGE.
 */
struct rf_entry {
  const char *name; /* up to 20 columns */
  const char *help;
  void (*run)(void);
};
void rf_add_entry(u32 menu, const struct rf_entry *entry);

/*
 * A window over the Whetstone window (menu.c), which a setting's `set` opens
 * with rf_menu_panel. While it's open, every button pressed goes to its
 * `buttons` instead of the settings, until that returns 1; it draws after the
 * settings, in the top layer, with the printer. Leaving the menu closes it
 * too. menu.c is only linked in with the menu hook: call it through a weak
 * declaration and check it.
 */
struct rf_panel {
  void (*draw)(u8 *hud, u8 *printer);
  u32 (*buttons)(u32 pressed);
};
void rf_menu_panel(const struct rf_panel *panel);

struct rf_hit {
  u8 *monster;
  u8 *attack; /* the attack record (RF_ATTACK_*) */
  u8 *hunter; /* who attacked; 0 for none (a barrel bomb's blast: rf_hit_by in rf-util.h) */
  u8 *hitbox; /* the monster's hitbox that was hit (RF_HITBOX_*) */
  u8 *zone;   /* its hitzone row: lead, cut, bash, shot, fire, water, ice, thunder, dragon, KO */
  s32 damage; /* added to the part's damage: raw and element, before defense */
  u32 element; /* the element's share of it, a float's bits */
  /*
   * The hit function's $s6. Its low byte 1, on a hit on breakable rocks
   * (RF_EM_ROCKS) by a hunter with Felyne Constructor (rf_kitchen_skill),
   * makes `damage` ten times raw and element.
   */
  u32 s6;
  /*
   * For rf_on_hit_taken's callbacks: what the RF_HOOK_HIT callbacks added to
   * the monster's part damage for this hit (a Guild perk's second helping, an
   * open wound's extra), measured by the runtime, so `damage + added` is all
   * the hit takes before defense.
   */
  s32 added;
};
/*
 * RF_HOOK_HIT_ELSEWHERE's: the hit, all but its `damage` and `added`, and what
 * the hit function has worked out towards the damage where it stops.
 */
struct rf_hit_elsewhere {
  struct rf_hit hit;
  u32 zone;   /* a float's bits: the hitzone times sharpness (a shot's: its hitzone) */
  u32 attack; /* a float's bits: the attacker's attack multiplier */
  u32 spent;  /* its low byte isn't 0 for a hit that does no damage */
};
#define RF_EM_ROCKS 0x1d                /* unit +0x1E8: breakable rocks */
#define RF_KITCHEN_CONSTRUCTOR 43       /* Felyne Constructor */
#define RF_HIT_PART_DAMAGE 0x3b8 /* s16[8], by hitbox part & 7 */
#define RF_HITBOX_JOINT 0x0      /* u16 */
#define RF_HITBOX_PART 0x6       /* u16 */
#define RF_ATTACK_STATUS 0x28    /* u16: the statuses it builds: 1 sleep, 2 poison, 4 paralysis, 8 tranquilizer */
#define RF_STATUS_BUILDS 0x07    /* those that build up */
#define RF_ATTACK_STATUS_VALUE 0x2a /* u8: how much of them */
#define RF_ATTACK_QUALITY 0x74   /* u8: melee hitzone x sharpness: 3 >= 1.0, 2 >= 0.45, 1, 0 */

typedef void (*rf_hook_fn)(u8 *arg);
void rf_on(u32 hook, rf_hook_fn fn);
/* A hit's (RF_HOOK_HIT) reader: after every rf_on callback of the hit, wherever its feature's init is. */
void rf_on_hit_taken(rf_hook_fn fn);
/*
 * A reader of the hits RF_HOOK_HIT doesn't get online: those on a monster another console runs, every
 * hunter's. It gets a `struct rf_hit` too, `damage` worked out as that console does and `added` an open
 * wound's extra (wounds.c) alone: the rest only that console knows. It only reads: the monster's damage and health are the other console's.
 */
void rf_on_hit_elsewhere(rf_hook_fn fn);

/*
 * Calls a game function that takes five to eight arguments, the fifth to
 * eighth in $t0-$t3 as the PSP's EABI passes them (see above: O32 can't).
 */
#ifdef __mips_hard_float
#define RF_CALL_FPU_CLOBBERS \
  , "$f0", "$f1", "$f2", "$f3", "$f4", "$f5", "$f6", "$f7", "$f8", "$f9", "$f10", "$f11", "$f12", \
    "$f13", "$f14", "$f15", "$f16", "$f17", "$f18", "$f19"
#else
#define RF_CALL_FPU_CLOBBERS
#endif

static inline u32 rf_call8(const void *fn, u32 a0, u32 a1, u32 a2, u32 a3, u32 a4, u32 a5,
                           u32 a6, u32 a7) {
  register u32 r4 __asm__("$4") = a0;
  register u32 r5 __asm__("$5") = a1;
  register u32 r6 __asm__("$6") = a2;
  register u32 r7 __asm__("$7") = a3;
  register u32 r8 __asm__("$8") = a4;
  register u32 r9 __asm__("$9") = a5;
  register u32 r10 __asm__("$10") = a6;
  register u32 r11 __asm__("$11") = a7;
  register u32 r25 __asm__("$25") = (u32)fn;
  register u32 r2 __asm__("$2");
  __asm__ volatile(".set push\n.set noreorder\njalr $25\nnop\n.set pop"
                   : "=r"(r2), "+r"(r4), "+r"(r5), "+r"(r6), "+r"(r7), "+r"(r8), "+r"(r9),
                     "+r"(r10), "+r"(r11), "+r"(r25)
                   :
                   : "$1", "$3", "$12", "$13", "$14", "$15", "$24", "$31", "hi", "lo",
                     "memory" RF_CALL_FPU_CLOBBERS);
  return r2;
}

/*
 * A hooked call's game function, for a callback that makes it itself (and sets
 * `handled`): the first four arguments as given, usually `m->args`, and the
 * game's fifth to eighth as they were.
 */
static inline u32 rf_forward(const struct rf_menu *m, u32 a0, u32 a1, u32 a2, u32 a3) {
  return rf_call8(m->game, a0, a1, a2, a3, m->more[0], m->more[1], m->more[2], m->more[3]);
}

/*
 * The same with a ninth argument, which the PSP passes on the stack: the
 * callee finds it at the caller's $sp + 0.
 */
static inline u32 rf_call9(const void *fn, u32 a0, u32 a1, u32 a2, u32 a3, u32 a4, u32 a5,
                           u32 a6, u32 a7, u32 a8) {
  register u32 r4 __asm__("$4") = a0;
  register u32 r5 __asm__("$5") = a1;
  register u32 r6 __asm__("$6") = a2;
  register u32 r7 __asm__("$7") = a3;
  register u32 r8 __asm__("$8") = a4;
  register u32 r9 __asm__("$9") = a5;
  register u32 r10 __asm__("$10") = a6;
  register u32 r11 __asm__("$11") = a7;
  register u32 r25 __asm__("$25") = (u32)fn;
  register u32 r2 __asm__("$2");
  __asm__ volatile(".set push\n.set noreorder\naddiu $sp, $sp, -16\nsw %[a8], 0($sp)\njalr "
                   "$25\nnop\naddiu $sp, $sp, 16\n.set pop"
                   : "=r"(r2), "+r"(r4), "+r"(r5), "+r"(r6), "+r"(r7), "+r"(r8), "+r"(r9),
                     "+r"(r10), "+r"(r11), "+r"(r25)
                   : [a8] "r"(a8)
                   : "$1", "$3", "$12", "$13", "$14", "$15", "$24", "$31", "hi", "lo",
                     "memory" RF_CALL_FPU_CLOBBERS);
  return r2;
}

/* And a tenth, at the caller's $sp + 4. */
static inline u32 rf_call10(const void *fn, u32 a0, u32 a1, u32 a2, u32 a3, u32 a4, u32 a5,
                            u32 a6, u32 a7, u32 a8, u32 a9) {
  register u32 r4 __asm__("$4") = a0;
  register u32 r5 __asm__("$5") = a1;
  register u32 r6 __asm__("$6") = a2;
  register u32 r7 __asm__("$7") = a3;
  register u32 r8 __asm__("$8") = a4;
  register u32 r9 __asm__("$9") = a5;
  register u32 r10 __asm__("$10") = a6;
  register u32 r11 __asm__("$11") = a7;
  register u32 r25 __asm__("$25") = (u32)fn;
  register u32 r2 __asm__("$2");
  __asm__ volatile(".set push\n.set noreorder\naddiu $sp, $sp, -16\nsw %[a8], 0($sp)\nsw %[a9], "
                   "4($sp)\njalr $25\nnop\naddiu $sp, $sp, 16\n.set pop"
                   : "=r"(r2), "+r"(r4), "+r"(r5), "+r"(r6), "+r"(r7), "+r"(r8), "+r"(r9),
                     "+r"(r10), "+r"(r11), "+r"(r25)
                   : [a8] "r"(a8), [a9] "r"(a9)
                   : "$1", "$3", "$12", "$13", "$14", "$15", "$24", "$31", "hi", "lo",
                     "memory" RF_CALL_FPU_CLOBBERS);
  return r2;
}

/*
 * A list window as the game's menus draw it (runtime.c): at x, y, w wide,
 * tall rows high, with `rows` names, its title, and the bar on `cursor`
 * (-1 for none). Glyphs 14, lines 16; the title is at y + 7.
 */
#define RF_LIST_GLYPH 14
#define RF_LIST_TITLE_Y 7
#define RF_LIST_WIDTH(columns) ((u32)((RF_LIST_GLYPH * (columns)) / 2 + 0x17) & 0x7ff8)
void rf_list_window(u8 *hud, u32 x, u32 y, u32 w, u32 tall, u32 rows, const char *const *names,
                    const char *title, u32 cursor);
/*
 * A button and what it does, as the game's own hints ("□Info"): the icon
 * at 16 and the word at 14, `text_x` on (18 after a round button, as the
 * game's; 22 after SELECT's wider one), both at the printer's colour
 * (runtime.c). The printer's glyph size is left at 14.
 */
#define RF_HINT_TEXT_X 18
/*
 * A page of the equipment box (100 slots of 12 bytes), for a grid's draw that
 * shows other slots in its place: kept here while it draws, and put back
 * before it returns (favorites.c, improve-pips.c). Nothing keeps it longer.
 */
#define RF_BOX_PAGE_BYTES 1200
extern u8 rf_box_page[RF_BOX_PAGE_BYTES];
/*
 * What Change Equipment's grid shows in place of the box, or 0 for the box: another
 * feature's pieces while it draws that screen (wardrobe.c). favorites.c draws them.
 */
struct rf_box_view {
  const u16 *listed; /* box slots, in the order shown */
  u32 count, at;     /* how many, and the cursor's place in them */
  const u16 *worn;   /* the six slots marked as worn, 0xFFFF for none, in SAVE_EQUIPPED's order */
  u32 busy;          /* a list is open over it: a tap of triangle marks no favorite */
};
extern const struct rf_box_view *rf_box_view;
/* A box grid's cursor after the d-pad, L or R in a list of `last` + 1 cells (runtime.c). */
u32 rf_grid_step(u32 view, u32 last, u32 buttons);
/*
 * Which of L and R turn the grid's page on Change Equipment's screen, by the
 * buttons just pressed and those held: only with triangle. Alone they turn the cards'.
 */
static inline u32 rf_change_grid_turn(u32 pressed, u32 held) {
  const u32 sides = RF_BUTTON_L | RF_BUTTON_R;
  if ((held & sides) == sides) return 0; /* as the game's grid */
  if (pressed & RF_BUTTON_TRIANGLE) return held & sides;
  return held & RF_BUTTON_TRIANGLE ? pressed & sides : 0;
}
/*
 * The smithy's Improve Weapon box (Weaponcraft's), shown with its windows
 * slid in: task 2, step 6 (its list), second menu 1, the box's flag.
 */
static inline int rf_smithy_improve_box(const u8 *smithy) {
  return smithy[SMITHY_TASK] == 2 && smithy[SMITHY_SCREEN] != 3 && smithy[SMITHY_STEP] == 6 &&
         smithy[SMITHY_MENU1] == 0 && smithy[SMITHY_MENU2] == 1 &&
         (*(const u32 *)(smithy + SMITHY_FLAGS) & SMITHY_FLAG_BOX) &&
         *(const u32 *)(smithy + SMITHY_SLIDE) == 6;
}
#define RF_HINT_TEXT_X_SELECT 22
void rf_button_hint(u8 *printer, u32 x, u32 y, const char *icon, u32 text_x, const char *text);
/*
 * What a window's buttons do ("~B01 Wear  ~B03 Take off"), a line or more:
 * white, each line ending at `right`, the last at `y` (runtime.c). Back is never
 * said: it's the same button everywhere (docs/ui.md).
 */
void rf_hints(u8 *printer, u32 right, u32 y, const char *text);
/*
 * A question's answers, as the game's own draws them, with the cursor on No
 * or on Yes, and where the cursor is after the buttons `b` (runtime.c).
 */
#define RF_ANSWER_COLUMNS 13
const char *rf_answers(u32 no);
u32 rf_answer_step(u32 no, u32 b);

/*
 * 60 FPS (frames60.c) tells one model from another, between two frames'
 * display lists, by a no-op command in front of its world matrix: this, of
 * something the model keeps from frame to frame, such as its own address. The
 * game's models get theirs from frames60.c; code that writes a world matrix
 * itself writes its own, as the word before the matrix's command.
 */
#define RF_FRAME_TAG_BIT 0x00800000u
#define RF_FRAME_TAG(of) (RF_FRAME_TAG_BIT | (((u32)(of) >> 2) & (RF_FRAME_TAG_BIT - 1)))
/*
 * Between these two, also no-ops, models go halfway in place but not in pose:
 * their bones aren't kept, so copies of a monster don't fill its tables.
 */
#define RF_FRAME_STILL 0x00534801u
#define RF_FRAME_MOVING 0x00534800u

#endif
