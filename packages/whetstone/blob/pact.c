/*
 * Hunter's Pact (setting pact.enabled): at the start of every quest, a window
 * offers three pacts drawn at random, each a penalty paired with the reward
 * it pays. The player takes any of them, then seals; taking none ("Hunt
 * without a pact") changes nothing. Penalties hold for the quest; rewards
 * are paid only if it's completed. See ../docs/code-loader.md and
 * src/patches/pact.ts, which finds the game's addresses below on each disc
 * and builds the reward pool.
 *
 * Hooks: the pad hook reads the buttons and, while the window is open,
 * keeps them from the game with its input lock (as shops and dialogues do);
 * the HUD hook opens the window, three cards in the frames of the game's
 * "item received" card, above the rest of the HUD, and the sealing shows on
 * them; the quest frame hook notices a new quest, stops the game while the
 * window is open (its own pause, as photo mode's: monsters, hunter and clock)
 * and draws the window then, as the paused game skips the HUD hook, and keeps
 * the pact's penalties in force; the rewards hook adds the pact's items to
 * the reward box and its equipment to the equipment box. Sealing lists the
 * pacts taken in the quest's details, for its info screen.
 */
#include "monsters.h"

/* Found per disc (src/patches/pact.ts). */
extern const u8 rf_game_task[]; /* game_task.ovl's load address */
extern const u8 rf_window[];    /* window(hud, rect, text, alpha): the card's frame */
extern const u8 rf_fill[];      /* fill(hud, x, y, w, h, r, g, b, alpha) */
/* item_icon(hud, item, x, y, w, h, marks, alpha): the item's icon in its colour, as the pouch's */
extern const u8 rf_item_icon[];
/* Dry (src/patches/pact.ts, findDryHooks): 1 where its X and refusal went in, and the refused call's hook 8 site */
extern const u8 rf_pact_dry[];
extern const u8 rf_pact_dry_site[];
/* equipment_icon(hud, type, id, x, y, w, h, alpha, dim): a piece's icon in its rarity's colour */
extern const u8 rf_equipment_icon[];
extern u8 *const rf_pad[];      /* the global holding the game's pad object */
extern u8 *const rf_printer[];  /* the global holding the text printer */
extern const u8 rf_print[];     /* print(printer, x, y, format, ...): reads ~C and ~B codes */
extern const u8 rf_sound[];     /* sound(object, 0, id, 0, 0, 0, 0, 0, [sp] 0): the menus' sounds */
extern u8 *const rf_sound_object[];
extern const u8 rf_pact_combine_id[]; /* the quest START menu's Combine's label ID */
__attribute__((weak)) u32 rf_menu_settings(void);
#define GREYED 0xa /* a menu row's colour byte */
extern const u8 rf_reward_confirm[]; /* the button that chooses on this disc (× EU, ○ JP) */
/* Weak: left out on a disc whose HUD sprite code isn't found, and then cards fall back to window(). */
__attribute__((weak)) extern const u8 rf_hud_sprite[];  /* sprite(hud, x, y, w, h, index): stretched 0x8001 sprite */
__attribute__((weak)) extern const u8 rf_hud_sprites[]; /* the HUD's sprite table that `sprite` indexes */
/* Made per seed (src/patches/pact.ts, pactPool). */
extern const u8 rf_pact_pool[];
/* Made per disc (src/patches/pact.ts, encodeCapturable): bit n, emID n can be captured. */
extern const u8 rf_pact_capturable[];
/*
 * Made per disc (src/patches/pact.ts, encodeTokens): bit n, item n is a
 * Training School reward with no price (its tickets, the Expand Pickaxe), in
 * Low Rank's hardest grade of the pool. Only a training quest's jackpot pays one.
 */
extern const u8 rf_pact_tokens[];
/*
 * Made per seed (src/patches/pact.ts, encodeDrops): what each large monster
 * drops at each rank, a span per rank and species, then u16 item IDs.
 */
extern const u8 rf_pact_drops[];
#define SPECIES 96
/*
 * Made per seed (src/patches/pact.ts, encodePieceMaterials): each rank's
 * first piece (u16 each), then PIECE_MATERIALS u16 items a piece (0 for
 * none): the distinctive ones its recipes take, and marked GATHERED, those a
 * gathering quest's points can give of a piece no monster's parts go into.
 */
extern const u8 rf_pact_materials[];
#define PIECE_MATERIALS 4 /* as src/patches/pact.ts */
#define GATHERED 0x8000
/*
 * Made per disc (src/game/part-breaks.ts): the parts Break asks for, up to
 * an emID of 0: { u8 emID, u8 bit, u8 flinches, u8 all, u16 parts, u16 the
 * name's offset from the start }.
 */
extern const u8 rf_pact_breaks[] __attribute__((aligned(2)));
extern u8 *const rf_monsters[]; /* the global holding the monster manager */
/* Areas on each map (src/patches/pact.ts, encodeMapAreas): the length of a quest's list of gathering points. */
extern const u8 rf_pact_areas[];
#define GATHER_MAPS 32
/*
 * Made per disc (src/patches/pact.ts, findSharpnessLevel): the EBOOT's
 * level(hunter, sharpness), the colour a sharpness is on the equipped
 * weapon's bar (0 red to 6 purple; 0 for a gunner), or 0 where it wasn't
 * found (then no blade pacts).
 */
extern const u32 rf_pact_level_fn[];
/*
 * Made per disc (src/patches/pact.ts, findFreeSlot): the EBOOT's
 * freeSlot(save), the first free slot of as many as the hunter's equipment
 * box has, or 0xFFFF; 0 where it wasn't found (free_slot() then searches).
 */
extern const u32 rf_pact_free_slot_fn[];
/*
 * Made per disc (src/patches/pact.ts, findRapidFire): the address of the
 * game's rapid fire table, { u32 weapon ID, u32 flags } up to an ID of 999,
 * or 0 where it wasn't found (then No rapid fire leaves rapid fire be).
 */
extern const u32 rf_pact_rapid_fire[];
/*
 * Made per disc (src/patches/pact.ts, findSkillList): where the hunter's
 * active armor skills are, six activation IDs (0 for none) at hunter +0x676
 * on EU, which the game's has_skill(hunter, skill) searches; 0 where
 * has_skill wasn't found (then no curses).
 */
extern const u32 rf_pact_skill_list[];
#define RAPID_END 999
#define RAPID_ENTRIES 354
/*
 * Made per disc (src/patches/pact.ts, pactFeature): the EBOOT's
 * quest_cleared(save, id), 1 when the quest is cleared; 0 where it wasn't
 * found (then every quest offers pacts).
 */
extern const u32 rf_pact_cleared_fn[];
/*
 * Made per disc (src/patches/pact.ts, encodePause): the EBOOT's pause(save),
 * unpause(save) and noPause(save, 0) (see photo.c); 0s where they weren't
 * found (then only the clock and the hunter stand still).
 */
extern const u32 rf_pact_pause_fns[];
/*
 * Made per disc (src/patches/pact.ts, encodeOnlineState): the network state's
 * global and its online word's offset (village-ghosts.c); 0s where they weren't
 * found. Online quests skip pacts until multiplayer voting and shared effects
 * are implemented.
 */
extern const u32 rf_pact_online_state[];
/*
 * The pact is offered once the hunter has cleared the Guild's first urgent
 * quest (Hunter Rank 2) or the Village's (2 star), whichever comes first.
 */
#define GATE_GUILD_URGENT 1104
#define GATE_VILLAGE_URGENT 10104
/*
 * Made per disc (src/patches/pact.ts, pactLevels): by rank and stars, the
 * rarities a piece of equipment may have, the lowest in the low nibble.
 */
extern const u8 rf_pact_levels[];
#define LEVEL_STARS 16
/* 2 on a test disc (RandomizeOptions.pactTest): the pact's milestones and Guild Points start high. */
extern const u8 rf_pact_test[];

/*
 * Made per disc (src/patches/pact.ts, findHuntExterns): the stage manager's
 * global and game_sub's stage lists, by map (perks-charts.c). rf_pact_hunt
 * is 2 where they were found, else 1 and Hunted isn't offered.
 */
extern const u8 rf_pact_hunt[];
extern u8 *const rf_pact_stage_manager[];
/*
 * Made per disc (src/patches/pact.ts, encodeOptionalFn): the address of the
 * global holding the unit manager, whose slot 1 (+0x10) is the Felyne
 * Comrade's unit (two-comrades.c); 0 where it wasn't found (no Solo).
 */
extern const u32 rf_pact_units[];
/*
 * Made per disc (src/patches/pact.ts, encodeOptionalFn): the Comrade's
 * despawn, `despawn(units)`, whose call at the quest's end (game_task) comes
 * through hook 8; 0 where it wasn't found (no Solo). It reads slot 1's unit
 * without testing for one, so Solo puts the units back first.
 */
extern const u32 rf_pact_despawn[];
extern const u8 rf_pact_stage_lists[];
/* game_task's per-species table, 0x1D0 bytes each (monsters.c's). */
extern const u8 rf_em_chunks[] __attribute__((aligned(4)));
/* Weak: the capture code, where it was found (monster-hp.c): Hunted leaves a captured monster asleep. */
__attribute__((weak)) extern u8 *const rf_quest[];
__attribute__((weak)) extern const u8 rf_spawn_record[];

/* The quest state: the HUD object (the hooks' argument). */
#define Q_STATE 0x1220  /* u8: 0 under way, 1 completed or timed out (banner and wait), 2 rewards */
#define Q_TIME 0x1230   /* s32 ticks left, counting down */
#define Q_REWARD 0x1234 /* s32 reward zenny; a faint takes Q_PENALTY off it */
#define Q_PENALTY 0x1238
/* The reward tables the reward roll reads: u16 kind, u8, u8 draws, u32 items; until a kind of 0xFFFF */
#define Q_TABLES 0x127c
#define Q_HEADER 0x126c /* the quest file, loaded */
/*
 * The quest loader skips reading a file it loaded last (the same quest
 * again), so a pact that changed the loaded file clears that index.
 */
#define Q_LAST_FILE 0x1934
#define HUD_HUNTER 0x530
#define HUD_LAYER 0x534 /* the layer the HUD draws into: 9 to 14, drawn in order */
#define TOP_LAYER 14
/*
 * Break: the quest object's second goal, which the game itself knows as a
 * part to break (flags 0x4004: met once bit `count` of the species' byte at
 * quest +0x5C2 + emID is set, which a break sets), and how many of the two
 * goals must be met. The goals themselves are Q_GOALS_LEFT and _SET.
 */
#define Q_GOALS_LEFT 0x1948
#define Q_GOALS_SET 0x1958
#define Q_GOAL_COUNT 0x189c /* u8 */
#define Q_BROKEN 0x17e2     /* u8 per emID */
#define GOAL_USED 0x10
#define GOAL_HUNT 1
#define GOAL_BREAK 0x4004
#define MANAGER_SLOTS 0x1220
#define PARTS 9
#define PART_COUNTER 0x580 /* s16 per part, 8 apart: damage until it flinches */
#define BREAK_HP_SHARE 2   /* Break's part needs at most 1/this of the monster's health */
#define BREAK_LESS 25      /* percent of health it takes off, as far as that share allows */
#define BREAK_GRACE 15     /* frames down with the part whole before the pact says so */
#define BREAK_WAIT 90      /* and before the quest fails: the game hides the HUD, and the notice, once it does */
/* The quest file's header (src/game/quest-fields.ts, spawns.ts). */
#define H_SUPPLIES 0x08
#define H_REWARDS 0x0c /* the reward tables: u16, u16, u32 items; until a u16 0xFFFF */
#define H_LARGE 0x14 /* the large monster tables */
#define H_GATHER_AREAS 0x1c /* an offset an area: its gathering points, 24 bytes each until an x of -1.0 */
#define H_GATHER_ITEMS 0x24 /* an offset an item table: { u16 chance, u16 item }, until a chance of 0xFFFF */
#define H_MAP 0x68
#define H_OBJECTIVES 0x28 /* two of { u32 kind, u16 id, u8 count, u8 slot } */
#define H_RANK 0x44 /* 2 High Rank, 5 G Rank, else Low */
#define H_STARS 0x66
#define H_TYPE 0x4c /* 2: a delivery */
#define H_GOALS 0x6c /* two of { u32 flags, u16 id, u16 count } */
#define GOAL_DELIVERY_FILE 2 /* the file's flags for a delivery */
#define GOAL_CAPTURE 0x100 /* a goal a kill fails (quest-goals.ts) */
#define H_STRINGS 0x60 /* LangPTRs: 7 offsets of StringPTRs blocks (src/game/quest-text.ts) */
#define H_TARGET_ID 0x70
#define H_TARGET_NUM 0x72
/* u8 SupplyCond: non-zero where the game hands out (some of) the supplies later in the quest */
#define H_SUPPLY_COND 0x46
#define LANGUAGES 7
#define S_DETAILS 12 /* the details' offset in a StringPTRs block: title, goal, fail, details, ... */
#define QUEST_BYTES 0x6800 /* the loader's buffer: every offset in the file is below it */
#define OBJECTIVE_ITEM 2
#define DELIVERY 2
#define SLAY 1
#define OBJECTIVE_MONSTER 1
#define H_SPAWN 0x45 /* where the hunter starts: 0 Base Camp (quest-fields.ts) */
#define SPAWN_BASE_CAMP 0
#define H_QUEST_ID 0x64
/* The Training School's quests (src/game/tiers.ts, questHub): repeated for their coins and tickets. */
#define TRAINING_FIRST 20000
#define TRAINING_END 23000

/* The main reward table, which the reward screen draws from `draws` times (at most 9). */
#define TABLE_MAIN 0x8000
#define TABLE_BYTES 8
#define TABLE_DRAWS 3
#define MAX_TABLES 16
#define MAX_DRAWS 9

/* The printer: its text layer, 0 to 5 for the HUD's layers 9 to 14. */
#define PRINTER_GLYPH_W 0x12c
#define PRINTER_GLYPH_H 0x12d
#define PRINTER_LAYER 0x12f
#define TOP_TEXT_LAYER 5

/*
 * The save: reward box (32 slots of item and amount, u16 each; the quest's
 * own go in the first 16, captures' and breaks' in the rest) and equipment box.
 */
#define SAVE_REWARDS 0x390
#define REWARD_SLOTS 32
#define SAVE_EQUIPMENT 0x548
#define EQUIPMENT_SLOT 12
#define NO_SLOT 0xffff
/* The fewest slots a hunter's box has, and the most (the save has room for them all). */
#define SAFE_SLOTS 800
#define EQUIPMENT_SLOTS 1000
/* The item box and the pouch: { u16 item, u16 amount } a slot (the save file's offsets + 0x4A0). */
#define SAVE_BOX 0x3428
#define BOX_SLOTS 1000
#define SAVE_POUCH 0x43c8
#define POUCH_SLOTS 24
#define STACK 99
/*
 * In a quest the game works from the hunter's own copy of the pouch:
 * hunter +0x568 on EU, found from a savestate. The HUD object keeps another
 * (u16-aligned) just before it, at HUD -0x9A, for the item bar.
 */
#define HUNTER_POUCH 0x568
#define HUD_POUCH (-0x9a)

/* Entities (monsters and the hunter). */
#define HP 0x2e4
#define HP_RED 0x41c
#define HP_MAX 0x41e
#define STAMINA 0x55a
#define STAMINA_MAX 0x62e
#define WEAPON_KIND 0x4e9 /* u8: the equipped weapon's box type, 5 melee */
#define MELEE 5
#define BOWGUN 6          /* the same byte for a bowgun; a bow is another */
#define WEAPON_ID 0x4ea   /* u16: the equipped weapon's ID in its class (the rapid fire table's key) */
#define SHOT 0x55c        /* u8: the loaded shot, a ShotCoat bit: item SHOT_ITEM + it */
#define RESERVE 0x646     /* s16: what the game counts of that shot to reload from */
#define LOADED 0x67c      /* u8: shots in the gun */
#define CLIP 0x67d        /* u8: how many a clip holds, set from the weapon's shot table */
#define SHOT_ITEM 96      /* Normal S Lv1; the 32 shots follow, to Armor S (127) */
#define SHOT_ITEMS 32
#define CRAG_FIRST 9      /* Crag S Lv1..3, Clust S Lv1..3 are bits 9 to 14 */
#define CLUST_LAST 14
#define SHARPNESS 0x10f2     /* s16: what's left; a hit's wear takes some off (game_task's sharpen) */
#define SHARPNESS_MAX 0x60c  /* s16: the bar's length; set at the quest's start and after a cart */

/* A monster, as Hunted writes it (elite.c's chase, and the game's own noticing). */
#define EM_ID 0x1e8
#define AREA 0x29a         /* u16: its area (the hunter's is at the same place) */
#define ACTION_GROUP 0x298 /* u8: the running action's group: 1 movement, 2 posture */
#define DEST_AREA 0x2e0    /* u16: the area it's walking or flying to */
#define AWARE 0x4b9        /* u8: 1 once it has noticed hunters */
#define AWARE_TIMER 0x4be  /* s16: frames it stays aware once it isn't engaged */
#define AWARE_FLAGS 0x4c1  /* u8: a change of awareness keeps its two high bits */
#define ENGAGED 0x503      /* u8: a bit per hunter it's engaged with */
#define ROUTE_AREA 0x504   /* u16: the area the route op names */
#define ROUTE_MODE 0x506   /* u16: 2 stepping, 3 an explicit area */
#define ROUTE_AREA2 0x508  /* u16 */
#define ENGAGE_TIMER 0x514 /* s16 per hunter: frames until it gives up if it can't see them */
#define ROUTE_GOAL 0x540   /* u16: the step op's remembered goal, 0xFFFF none */
#define AREA_TIMER 0x550   /* s16: frames it stays in this area while aware; at 0 it leaves */
/*
 * The game's calls for a monster to move on to another area (limping off to
 * rest, another monster in its area, damage taken, by species), which its
 * script answers by walking off (op 1b): a call is made only above the
 * priority of the one standing, and a priority of 0x80 or more stops the
 * check altogether (EU 0x09AD0CF8, run before its AI each frame). The
 * game's own top 0x90.
 */
#define MOVE_CALL 0x544     /* u8: 1, a call standing */
#define MOVE_REASON 0x545   /* u8: the species' reason for it */
#define MOVE_PRIORITY 0x53d /* u8: the standing call's priority */
#define MOVE_HELD 0xff
#define SPEED_BONUS 0x769  /* u8: % added to its animation speed; moves set and clear it */
#define MODE_STEP 2
#define MODE_AREA 3
#define CHUNK_BYTES 0x1d0
#define CHUNK_ENGAGE 0x146 /* s16 */
#define CHUNK_AWARE 0x148  /* s16 */
#define CHUNK_RAGE 0x1ac   /* the species' rage parameters, or 0: s16 threshold first */
#define RAGE_LEFT 0x56c    /* s16: frames of rage left */
#define RAGE_NEEDED 0x570  /* s16: the rage meter's threshold */
#define FLAGS 0x638        /* u32 */
#define ENRAGED 0x20
#define HUNTER_INDEX 0x1e6
#define MAX_HUNTERS 4
#define MAX_AREA 268 /* an area at or past this isn't one (0xFFFF between areas) */
#define HUNT_STAY 900  /* frames of area time it's kept at while it's with the hunter */
#define HUNT_SPEED 84  /* percent added to its animation speed on the way to them: 1.84x, 15% sooner than 1.6x */
#define HUNT_GIVE_UP 2700 /* quest frames apart before it stops, until the hunter moves: an area it can't get into */
#define HUNT_SLOTS 20     /* the monster manager's */
#define CAPTURED 8     /* the quest record's state bit (monster-hp.c) */
#define RECORD_STATE 0x2e
/* The stage manager's quest map, and the stage lists' {count, u16 *stages} per map. */
#define STAGE_MAP 0x284
#define MAPS 64

/*
 * Input: the pad hook gets the system's SceCtrlData (buttons a u32 at +4,
 * the stick's x and y bytes at +8 and +9). The game ignores input while its pad object's
 * +0x17 is 1.
 */
#define CTRL_BUTTONS 4
#define CTRL_STICK_X 8
#define CTRL_STICK_Y 9
#define PAD_LOCK 0x17
#define B_UP 0x0010
#define B_RIGHT 0x0020
#define B_DOWN 0x0040
#define B_LEFT 0x0080
#define B_R 0x0200
#define B_SQUARE 0x8000

/* The penalties. Weight (1 to 3) is how hard each is, and picks its reward. */
enum {
  ATK_UP,
  ATK_UP2,
  ATK_UP3,
  HALF_TIME,
  ONE_CART,
  NO_SUPPLIES,
  FRAIL,
  WEARY,
  DULL,
  BRITTLE,
  DELIVER_MORE,
  DELIVER_DOUBLE,
  HUNTED,
  UNSEEN,
  BREAK,
  QUOTA,
  FUMBLE,
  DRY,
  FRENZY,
  FRENZY2,
  NO_FLASH,
  NO_TRAPS,
  NO_COMBINE,
  LIGHT_PACK,
  JAMMED,
  NO_SHOTS,
  SOLO,
  CURSE,
  CURSE2,
  /* The jackpots: never drawn with the rest (new_quest). */
  GLASS,
  EXHAUSTED,
  BLEEDING,
  CAPTURE_ONLY,
  LOST_POUCH,
  BROKEN,
  PENALTIES
};
#define FIRST_JACKPOT GLASS
#define JACKPOTS (PENALTIES - FIRST_JACKPOT)
/* What a penalty needs of the quest to mean anything. */
#define NEEDS_LARGE 1    /* a large monster */
#define NEEDS_DELIVERY 2 /* an item to deliver */
#define NEEDS_CAPTURE 8  /* large monsters, every one of which can be captured */
#define NEEDS_BLADE 16   /* a Blademaster: the hunter's weapon has sharpness above red */
#define NEEDS_TOP 32     /* its best colour is at least 1/DULL_SHARE of the bar */
#define NEEDS_SUPPLIES 64 /* a supply box with more than the quest's key items; not a treasure hunt's or High/G Rank's */
#define NEEDS_POUCH 128   /* items in the pouch, and the hunter's copy of it found (u16 from here on) */
#define NEEDS_BREAK 1024 /* one monster to hunt, with a part to break and the health for it */
#define DULL_SHARE 8
#define NEEDS_ROAM 256   /* a large monster that can follow, on a map with somewhere to follow to */
/* A quest won without a large monster, from Base Camp, on a map with ways around: Unseen. */
#define NEEDS_SNEAK 512
#define NEEDS_GATHER 2048 /* gathering points on the map: a delivery's or a gathering quest's (tie_gathered) */
#define NEEDS_FIELD 4096  /* a large monster or gathering points: what the jackpots that fit any quest need */
#define NEEDS_QUOTA 8192  /* points enough for a quota of at least QUOTA_LEAST */
#define NEEDS_RAGE 16384  /* a large monster of a species that enrages */
#define NEEDS_FLASH 65536 /* a large monster, and a flash bomb in the pouch */
#define NEEDS_TRAPS 131072 /* a large monster, and a trap in the pouch */
#define NEEDS_BAG 32768   /* a healing item is to be had, and Dry's code is in (u16 from here on) */

/* A bowgunner (u32 from here on; the hunter's weapon kind is 6). */
#define NEEDS_CLIP 0x40000  /* a clip of more than one shot loaded */
#define NEEDS_AMMO 0x80000  /* shots in the pouch, and the hunter's copy of it found, a stack of two or more */
#define NEEDS_SHOTS 0x100000 /* a weapon with rapid fire, or Crag or Clust S in the pouch */
#define NEEDS_COMRADE 0x200000 /* a Felyne Comrade along, its unit in slot 1, 2 or 3 */
#define NEEDS_MENU 0x400000    /* the START menu's calls (menu.c goes in with them): No combines */
/* A curse of weight 1 or 2 fits the hunter (curse_kinds). */
#define NEEDS_CURSE1 0x800000
#define NEEDS_CURSE2 0x1000000
/*
 * The jackpot: about one window in JACKPOT_ODDS, on a quest with a large
 * monster, its last pact is one of the jackpots, which pay far more than
 * any other. A faint while the quest is under way loses it; finishing
 * with time left pays more of its zenny (keep()). Weight 4 is theirs.
 */
#define JACKPOT_ODDS 10
#define JACKPOT_WEIGHT 4
/* The pact's Guild perks (rf.h, RF_PACT_*): Lucky Star, Four-Leaf, and Fate's Favour's every window. */
#define LUCKY_ODDS 8
#define CLOVER_ODDS 6
/* Milestones (perks-pact.c): what a kept pact adds to the marks, by weight; a kept jackpot's. */
#define JACKPOT_MARKS 6
static const struct {
  const char *name;
  u8 weight;
  u8 group; /* one penalty per group in an offer */
  u32 needs;
} penalty[PENALTIES] = {
    {"Monsters' attack +30%", 1, 1, NEEDS_LARGE},
    {"Monsters' attack +60%", 2, 1, NEEDS_LARGE},
    {"Monsters' attack +100%", 3, 1, NEEDS_LARGE},
    {"Half the time", 2, 2, 0},
    {"One cart: a faint fails", 3, 3, 0},
    {"No supply box", 1, 4, NEEDS_SUPPLIES},
    {"Frail: health capped at 50", 2, 5, 0},
    {"Weary: stamina capped at half", 1, 6, 0},
    {"Dull blade: a color lower", 2, 9, NEEDS_BLADE | NEEDS_TOP},
    {"Brittle blade: twice the wear", 1, 9, NEEDS_BLADE},
    {"Deliver 50% more", 2, 7, NEEDS_DELIVERY},
    {"Deliver twice as many", 3, 7, NEEDS_DELIVERY},
    {"Hunted: monsters follow you", 2, 10, NEEDS_ROAM},
    {"Unseen: being noticed fails", 2, 10, NEEDS_SNEAK},
    {"", 2, 11, NEEDS_BREAK}, /* named for its part (penalty_name) */
    {"Quota: gathers, or no pay", 2, 12, NEEDS_QUOTA}, /* put_penalty() writes the number in */
    {"Butterfingers: a hit drops a find", 2, 13, NEEDS_GATHER},
    {"Dry: no healing items", 3, 19, NEEDS_BAG},
    {"Frenzied: rage comes sooner", 2, 15, NEEDS_RAGE},
    {"Frenzied: rage comes at once", 3, 15, NEEDS_RAGE},
    {"No Flash: a flash bomb fails", 2, 16, NEEDS_LARGE | NEEDS_FLASH},
    {"No Traps: a trap fails", 2, 17, NEEDS_LARGE | NEEDS_TRAPS},
    {"No combines: only what's crafted", 2, 14, NEEDS_MENU},
    {"Light pack: half the ammo", 2, 18, NEEDS_AMMO},
    {"Jammed: a shot less a clip", 2, 18, NEEDS_CLIP},
    {"No rapid fire, Crag or Clust", 2, 18, NEEDS_SHOTS},
    {"Solo: your Comrade stays home", 1, 19, NEEDS_COMRADE},
    {"Cursed", 1, 20, NEEDS_CURSE1}, /* put_penalty() names its skill */
    {"Cursed", 2, 20, NEEDS_CURSE2},
    {"Glass: 1 health, a faint fails", JACKPOT_WEIGHT, 8, NEEDS_FIELD},
    {"Exhausted: a quarter stamina", JACKPOT_WEIGHT, 8, NEEDS_FIELD},
    {"Bleeding: health drains to 1", JACKPOT_WEIGHT, 8, NEEDS_LARGE},
    {"Capture or nothing: no kills", JACKPOT_WEIGHT, 8, NEEDS_CAPTURE},
    {"Lost pouch: items to the box", JACKPOT_WEIGHT, 8, NEEDS_FIELD | NEEDS_POUCH},
    {"Broken blade: red sharpness", JACKPOT_WEIGHT, 8, NEEDS_LARGE | NEEDS_BLADE},
};
#define BIT(p) (1u << (p))
/*
 * The groups a penalty keeps out of its window: its own; Unseen the
 * monsters' attack, idle on one never fought. Group 0 is free: it was the
 * monsters' health, which made hunts long rather than hard.
 */
static u32 bars(u32 p) { return BIT(penalty[p].group) | (p == UNSEEN ? BIT(1) : 0); }
/*
 * Each jackpot's zenny (a percent of what the quest pays, and of the rank's
 * jackpot floor, out of 1000), how many times a hard pact's amount of its
 * rare item it gives, and the penalties a window with it leaves out.
 */
static const struct {
  u16 percent;
  u8 amount;
  u32 leaves_out;
} jackpots[JACKPOTS] = {
    {1000, 5, BIT(ONE_CART) | BIT(FRAIL)}, /* Glass holds one cart already, and its health below Frail's */
    {500, 3, BIT(WEARY)},                  /* Exhausted is Weary, worse */
    {700, 4, BIT(FRAIL)},                  /* Bleeding takes health down further than Frail */
    {600, 3, BIT(UNSEEN)},                /* Capture or nothing costs nothing on a monster never fought */
    {800, 4, BIT(NO_FLASH) | BIT(NO_TRAPS)}, /* Lost pouch leaves no bombs or traps to use */
    {1000, 5, BIT(DULL) | BIT(BRITTLE)}, /* Broken blade is as low as sharpness goes */
};
/* Bleeding: a point of health every this many quest frames (30 a second). */
#define BLEED_FRAMES 60

/* The rewards. */
enum { R_ZENNY, R_DRAWS, R_ITEM, R_EQUIPMENT, R_JACKPOT, REWARDS };
/* The jackpot's item, when the rank has none to give. */
#define NO_ITEM 0xffff
/*
 * Zenny: a percent of what the quest pays, by weight, but at least a set
 * amount for its rank, so a quest that pays little is still worth it.
 */
static const u8 bonus_percent[4] = {0, 50, 100, 200};
/* By weight; the last is the jackpots', at 1000 (Glass's), scaled by each one's percent. */
static const u32 zenny_floor[3][4] = {
    {600, 1200, 2400, 30000}, {2000, 4000, 8000, 100000}, {4000, 8000, 15000, 200000}};
/* The most a quest pays with its pacts: six digits, as much as any disc quest shows. */
#define ZENNY_MAX 999999

/*
 * The reward pool, per seed: a header of spans (first entry, count), per
 * rank (Low, High, G) and kind (items of grade 1 to 3, then equipment), and
 * the rf_pool counts; the item entries, u16 each (which item << 4 | amount);
 * the items, u16 each (its most in one reward, 0 for no limit, << 11 | ID);
 * the pieces, 3 bytes each (ID, 12 bits; rarity, 4 bits; type); the names,
 * the items' then the pieces', in order; the names' dictionary. An item
 * comes in several grades and ranks, so it's stored once. A name's bytes
 * from 0x80 stand for the dictionary's strings, in order (put_name).
 */
#define BANDS 3
#define POOL_KINDS 4
#define EQUIPMENT_KIND 3
typedef struct {
  u16 first, count;
} rf_span;
typedef struct {
  u16 id;
  u8 type;   /* 0xFF an item; else the equipment box's type (0-4 armor, 5 melee, 6 ranged) */
  u8 amount; /* items */
  u16 name;  /* which of the names */
  u16 extra; /* an item's most in one reward (0: no limit); a piece's rarity */
} rf_entry;
#define ITEM 0xff
static const rf_span *span(u32 band, u32 kind) {
  return (const rf_span *)rf_pact_pool + band * POOL_KINDS + kind;
}
typedef struct {
  u16 entries, items;    /* how many of each */
  u16 names, dictionary; /* offsets from the pool's start */
} rf_pool;
static const rf_pool *pool_head(void) { return (const rf_pool *)span(BANDS, 0); }
/* Entry `index`: the item entries come first, then the pieces. */
static rf_entry entry(u32 index) {
  const rf_pool *h = pool_head();
  const u16 *packed = (const u16 *)(h + 1), *items = packed + h->entries;
  if (index >= h->entries) {
    index -= h->entries;
    const u8 *p = (const u8 *)(items + h->items) + index * 3;
    return (rf_entry){(u16)(p[0] | (p[1] & 15) << 8), p[2], 1, (u16)(h->items + index), p[1] >> 4};
  }
  const u32 i = packed[index] >> 4;
  return (rf_entry){items[i] & 0x7ff, ITEM, packed[index] & 15, (u16)i, items[i] >> 11};
}

#define OFFERS 3
typedef struct {
  u8 penalty;
  u8 reward;
  u16 value; /* draws added, or a pool entry */
} rf_offer;

/*
 * IDLE: no quest. SETTLING: a quest began; wait a little before reading it,
 * so its file and HUD are surely in place. PENDING: offers drawn, the window
 * opens on the next HUD frame. SKIPPED: the hunter hasn't earned the pact yet,
 * so this quest has none.
 */
enum { IDLE, SETTLING, PENDING, OPEN, SEALED, SKIPPED };
#define SETTLE_FRAMES 20 /* the most it waits for the hunter */
#define SETTLE_MIN 2     /* the fewest: the window opens during the quest's fade in from black */
static u8 state;
static u8 settle;
static u8 band;  /* the quest's rank: 0 Low, 1 High, 2 G */
/* A Training School quest: its pacts pay its own zenny and rewards, its jackpots its tickets; no pieces. */
static u8 training;
static u8 tokens; /* a training quest's jackpot is drawn: only tokens (rf_pact_tokens) fit */
static u8 level; /* the rarities a piece may have for the quest's stars (rf_pact_levels) */
static u32 kinds; /* what the quest has (NEEDS_*) */
static u8 room;          /* draws the main reward table can still take */
static u8 *rewards_main; /* that table, found when the offers were made */
static rf_offer offer[OFFERS];
static u8 stamp_age[OFFERS]; /* frames since offer[k] was stamped (0xff = idle) */
static u8 flash_age[OFFERS]; /* frames since offer[k] was redrawn / retargeted (0xff = idle) */
static u8 taken; /* bit k: offer[k] */
static u8 cursor;
static u8 card_left; /* the card the cursor last went down or up from */
static u16 held;      /* the buttons last frame */
static u8 swallow;    /* keep the buttons from the game until they're all up */
static u8 locked;     /* the pact set the game's input lock */
static u32 now;       /* frames, counted by the pad hook */
static u32 drawn;     /* the frame the window was last drawn on */
static s32 time_seen; /* the clock when the quest frame hook last ran */
static s32 held_time; /* the clock while the window is open */
static u8 stopped;    /* the pact paused the game */
static s32 pays;      /* the quest's reward zenny when the window opened, before any pact */
static u8 closing;    /* the pact was sealed: its cards show it, then the window closes */
static u32 since;     /* frames since it was sealed */
static u32 seed;
static u8 *save;

/* What the sealed pact does every frame, and pays at the end. */
static u8 atk_up, frail;
static u8 hunted;
static u8 unseen;
/* Frenzied: the percent of its rage meter's threshold a monster needs, and of its rage's length it keeps (0: off). */
static u8 frenzy_needs;
static u16 frenzy_longer;
static u32 frenzied;   /* per monster slot: it was enraged last frame */
static u32 frenzy_seen; /* per monster slot: frenzy() has looked at it */
/* Hunted, per monster slot: the hunter's area it's after, and the frames it's been apart from them. */
static u16 sought[HUNT_SLOTS], apart[HUNT_SLOTS];
static u8 noticed;       /* frames left of the notice of why the quest is failing */
static const char *notice;
/* Break: the part asked for, the health it takes off, and its name on the card. */
static u8 break_em, break_bit, break_less;
static char break_name[40];
static u8 breaking; /* sealed, the part not yet broken or the quest failed */
static u8 whole_for; /* frames its monster has been down with the part whole */
#define NOTICE_FRAMES 150
#define NOTICE_RED "~C02" /* C_SOFT_RED */
/*
 * The gathering pacts, sealed: Quota counts the gathers the points give
 * and judges them once when the quest ends; Butterfingers drops a find at
 * each hit.
 */
#define MAX_POINTS 192 /* a quest's gathering points, the most kept (tie_gathered) */
static u8 quota_on, quota_judged, fumble, no_combine;
static u8 jammed, jam_clip;   /* Jammed; the clip it set, to tell the game's own writes */
static u8 no_shots, shots_bar; /* No rapid fire, Crag or Clust; the HUD's copy of the pouch is found too */
static u32 *rapid_at;         /* the flags of the table's entry for the hunter's weapon, zeroed, */
static u32 rapid_was;         /* and what they were */
/* Flash bombs, and traps, the pouch's ids of them (flash_items, trap_items). */
#define FLASH_ITEMS 2
#define TRAP_ITEMS 4
static u8 no_flash, no_traps;
static s16 item_seen[FLASH_ITEMS + TRAP_ITEMS]; /* each item's count last frame; -1 not yet read */
static u8 dry, *dry_hunter; /* Dry: healing items can't be used (dry_call), are marked (rf_hook12), and no heal lands on the hunter (rf_hook13) */
#define COMRADE_SLOTS 3
static u8 *benched[COMRADE_SLOTS]; /* Solo: the Comrades' units, kept home (keep_home) */
static u16 gathers;
static u8 counts_seen[MAX_POINTS]; /* each point's gathers left, last frame */
static s16 hp_seen;               /* the hunter's health last frame; -1 not yet read */
static u8 fumble_wait;            /* frames until a hit drops another find */
#define FUMBLE_HIT 3              /* health lost in a frame that's a hit (poison and heat take less) */
#define FUMBLE_WAIT 30
/* The pouch at the seal: a find is what it holds more of now. */
static u16 sealed_pouch[POUCH_SLOTS * 2];
/* A small strip at the top, for what a gathering pact just did. */
enum { TOAST_COUNT = 1, TOAST_MET, TOAST_MISSED, TOAST_DROPPED, TOAST_DRY };
static u8 toast_kind, toast_frames;
static u16 toast_item;
static u8 tally_due; /* Quota's tally (or its "met"), held back while a drop shows: its kind */
static s16 weary;  /* the stamina cap, or 0 */
static u8 sealing; /* asked for by the pad hook, done on the next quest frame */
static u8 jackpot;        /* the jackpot taken (its penalty), or 0 */
static u8 jackpot_lost;   /* a faint (or a kill) lost it */
static u8 jackpot_timed;  /* the quest ended: the speed bonus was paid, or there was none */
static u32 jackpot_zenny; /* the zenny it adds */
static s32 jackpot_penalty; /* the faint's penalty without it */
static s32 jackpot_base;    /* the reward without it */
static s32 reward_seen;     /* the reward as of the last frame: a faint's penalty shows as a drop */
static u8 carts;            /* the drops seen in it since the seal: the game's faint penalties taken */
static s32 jackpot_time;  /* the clock when it was sealed */
static u8 bleed;          /* quest frames since Bleeding last took health */
static u32 seen_alive;    /* Capture or nothing: bit n, the monster in slot n was seen alive */
static u8 *quest_seen;    /* the quest state the quest frame hook was last handed */
static u8 edge_capped;    /* Dull or Broken blade: sharpness held at edge_cap */
static s16 edge_cap;
static u8 brittle;        /* Brittle blade: every bit of wear taken twice */
static s16 edge_seen;     /* the sharpness last frame */
static u32 blade_due;     /* bit p: blade penalty DULL + p, sealed while the hunter couldn't be read */
static u8 paying;  /* bit k: offer[k]'s item or equipment, until the rewards hook pays it */
static u8 sealed;  /* bit k: offer[k] was sealed and holds (a blade pact on no blade doesn't) */
static u8 counted; /* the kept pacts were counted, at the rewards */
static u8 drawn_mask; /* bit k: offer[k] is drawn (the others are being drawn) */
static u32 perked;    /* the pact's Guild perks owned (bit RF_PACT_*), read as the offers are drawn */
static u8 redraws;    /* Second Look: a card to draw again this quest */
static u8 winded;     /* Second Wind: the jackpot outlasted a faint, and lost its speed bonus */
static u8 down;       /* the hunter was at 0 health last frame */
/* Bit n: item n is the quest's (tie_quest), so its item rewards lean to it. */
#define TIED_ITEMS 2048
static u32 tied[TIED_ITEMS / 32];
/* Bit n: item n is a part of the large monsters the quest is to hunt, and of few others (rf_pact_drops' OWN). */
static u32 own[TIED_ITEMS / 32];
#define OWN 0x8000
/* Bit n: item n comes from the gathering points of this gathering quest (tie_gathered). */
static u32 gathered[TIED_ITEMS / 32];
static u8 gathering; /* it's a gathering quest, and gathered has something */
/*
 * Its gathering points, as the quest file lists them by area (24 bytes
 * each): the game counts a point's gathers down in the loaded file itself,
 * at +0x12 (perks-gathering.c), so Quota reads them there.
 */
#define NODE_COUNT 0x12 /* u16 gathers left; 0xFF and up: endless */
#define NODE_ENDLESS 0xff
static u8 *point[MAX_POINTS];
static u32 points;
/* Quota: a third of the points' gathers, in fives; only where that's QUOTA_LEAST or more. */
#define QUOTA_SHARE 33
#define QUOTA_LEAST 10
static u16 quota;
/* A hard item reward of more than this is a pile of something gathered: a gathering quest's alone, never a jackpot's. */
#define MOST_RARE 3
static u8 piles; /* this card may pay one */
/* Bit j: the rank's piece j (its place in the pool's span) is in the equipment box (find_had). */
#define RANK_PIECES 256 /* as src/patches/pact.ts */
static u32 had[RANK_PIECES / 32];
/*
 * Pieces the hunter has are in a card's draw one time in HAD_ODDS, so each
 * weighs that much less than a new one, and once all are had, cards seldom
 * pay a piece.
 */
#define HAD_ODDS 10
static u8 had_too; /* they're in this card's draw */
/*
 * Where a card's piece comes from, by weight: those made from the hunted
 * monsters' own parts, those made from the rest of what the quest gives
 * (is_related), or any that fits. On a gathering quest, the cards of the
 * first two pay only what its gathering points give and pieces made from
 * that, never its large monsters' (only_gathered).
 */
enum { FROM_ANY, FROM_REST, FROM_PARTS };
#define PARTS_WEIGHT 70
#define REST_WEIGHT 30
#define ANY_WEIGHT 10
static u8 from;
static u8 piece_roll; /* 0 to 99: the card pays a piece where it's under its penalty's piece_percent */

static u32 random(u32 n) {
  seed ^= seed << 13;
  seed ^= seed >> 17;
  seed ^= seed << 5;
  return seed % n;
}

#define HAS(perk) ((perked >> (perk)) & 1)
/* What a card's piece is drawn from: once a card, however many penalties it tries. */
static void roll_pieces(void) {
  had_too = !random(HAD_ODDS);
  const u32 w = random(PARTS_WEIGHT + REST_WEIGHT + ANY_WEIGHT);
  from = w < PARTS_WEIGHT ? FROM_PARTS : w < PARTS_WEIGHT + REST_WEIGHT ? FROM_REST : FROM_ANY;
  piece_roll = (u8)random(100);
}

/* A penalty's reward grade: its weight, one up with Master's Due (at most 3). */
static u32 grade(u32 p) {
  const u32 g = penalty[p].weight + HAS(RF_PACT_DUE);
  return g > 3 ? 3 : g;
}
/* Master's Due: a hard pact pays its zenny and items twice. */
static u32 twice(u32 p) { return HAS(RF_PACT_DUE) && penalty[p].weight == 3 ? 2 : 1; }
/* The quest rewards a pact adds: one a grade, one more with Deep Pockets. */
static u32 draws_of(u32 p) { return grade(p) + HAS(RF_PACT_POCKETS); }
/*
 * How many cards in 100 pay a piece of equipment, by the penalty's own weight
 * (not its grade: Master's Due doesn't raise it), and with Armory: a piece is
 * worth several hunts' materials.
 */
static const u8 piece_percent[2][3] = {{1, 3, 20}, {2, 8, 25}};
static int pays_piece(u32 p) { return !training && piece_roll < piece_percent[HAS(RF_PACT_ARMORY)][penalty[p].weight - 1]; }
static u32 jackpot_odds(void) {
  return HAS(RF_PACT_FATE) ? 1 : HAS(RF_PACT_CLOVER) ? CLOVER_ODDS : HAS(RF_PACT_LUCKY) ? LUCKY_ODDS : JACKPOT_ODDS;
}

/* A pointer into the PSP's user memory, aligned for its words. */
static int valid(const void *p) {
  const u32 a = (u32)p;
  return a >= 0x08800000 && a < 0x0a000000 && !(a & 3);
}

static int game_task_loaded(void) {
  const u32 *name = (const u32 *)(rf_game_task + 0x20);
  return name[0] == 0x656d6167 && name[1] == 0x7361745f; /* "game_tas" */
}

/* The loaded quest file, if it's there. */
/* An offset into the loaded quest file. */
static int in_file(u32 off) { return off >= 0x80 && off < QUEST_BYTES; }

static u8 *header_of(u8 *q) {
  u8 *header = *(u8 **)(q + Q_HEADER);
  return valid(header) ? header : 0;
}

/* The supply box's list: { u16 item, u16 amount } up to an item of 0. */
#define MAX_SUPPLIES 64
static u16 *supplies(u8 *header) {
  const u32 at = *(u32 *)(header + H_SUPPLIES);
  return at >= 0x80 && at < 0x10000 && !(at & 3) ? (u16 *)(header + at) : 0;
}

static int in_supplies(u8 *header, u32 item) {
  u16 *s = supplies(header);
  for (u32 k = 0; s && k < MAX_SUPPLIES && s[0]; k++, s += 2) {
    if (s[0] == item) return 1;
  }
  return 0;
}

/* Whether the quest has a large monster: its tables (16 bytes, until a u16 0) list them. */
static int has_large(u8 *header) {
  const u32 at = *(u32 *)(header + H_LARGE);
  if (at < 0x80 || at >= 0x10000 || (at & 3)) return 0;
  const u8 *table = header + at;
  for (u32 t = 0; t < 8 && *(const u16 *)table; t++, table += 16) {
    const u32 data = *(const u32 *)(table + 12);
    if (data < 0x80 || data >= 0x10000 || (data & 1)) continue;
    const u8 *m = header + data;
    for (u32 k = 0; k < 8 && *(const u16 *)m != 0xffff; k++, m += 60) {
      if (*(const u16 *)m) return 1;
    }
  }
  return 0;
}

/* The quest's main reward table, if it has one. */
static u8 *main_table(u8 *q) {
  u8 *t = *(u8 **)(q + Q_TABLES);
  if ((u32)t < 0x08800000 || (u32)t >= 0x0a000000 || ((u32)t & 1)) return 0;
  for (u32 k = 0; k < MAX_TABLES && *(u16 *)t != 0xffff; k++, t += TABLE_BYTES) {
    if (*(u16 *)t == TABLE_MAIN) return t;
  }
  return 0;
}

/* rf_pact_capturable: 12 bytes of bits by emID: can be captured, then a pitfall trap works, then a shock trap. */
static int capturable(u32 em) { return em < 96 && (rf_pact_capturable[em >> 3] >> (em & 7)) & 1; }
static int trap_works(u32 em, u32 kind) { return em < 96 && (rf_pact_capturable[12 * (kind + 1) + (em >> 3)] >> (em & 7)) & 1; }

/* Whether a goal asks for a capture: a kill fails the quest. */
static int capture_goal(u8 *header) {
  for (u32 k = 0; k < 2; k++) {
    if (*(u32 *)(header + H_GOALS + k * 8) & GOAL_CAPTURE) return 1;
  }
  return 0;
}

/* Whether every large monster the quest's tables list can be captured. */
static int all_capturable(u8 *header) {
  const u32 at = *(u32 *)(header + H_LARGE);
  if (at < 0x80 || at >= 0x10000 || (at & 3)) return 0;
  const u8 *table = header + at;
  for (u32 t = 0; t < 8 && *(const u16 *)table; t++, table += 16) {
    const u32 data = *(const u32 *)(table + 12);
    if (data < 0x80 || data >= 0x10000 || (data & 1)) continue;
    const u8 *m = header + data;
    for (u32 k = 0; k < 8 && *(const u16 *)m != 0xffff; k++, m += 60) {
      if (*(const u16 *)m && !capturable(*(const u16 *)m)) return 0;
    }
  }
  return 1;
}

/*
 * What a capture needs in the supply box, which a pouch lost or a supply box
 * taken away must not cost: the traps the quest's large monsters take (the
 * box's own, as a capture quest gives) and tranquilizer bombs.
 */
#define PRTBL_SHOCK_TRAP 868
#define SPLY_PITFALL_TRAP 871
#define TRANQ_BOMB 74
#define TRANQ_PER_MONSTER 2

/* Adds `amount` of `item` to the supply copy: onto its stack, else a free slot. */
static void add_supply(u32 item, u32 amount) {
  u16 *box = (u16 *)(save + SAVE_REWARDS), *free_at = 0;
  for (u32 s = 0; s < REWARD_SLOTS; s++, box += 2) {
    if (box[0] == item) {
      box[1] = (u16)(box[1] + amount > 99 ? 99 : box[1] + amount);
      return;
    }
    if (!box[0] && !free_at) free_at = box;
  }
  if (free_at) {
    free_at[0] = (u16)item;
    free_at[1] = (u16)amount;
  }
}

static void stock_capture(u8 *header) {
  const u32 at = *(u32 *)(header + H_LARGE);
  if (!save || at < 0x80 || at >= 0x10000 || (at & 3)) return;
  const u8 *table = header + at;
  u32 pit = 0, shock = 0, monsters = 0, seen[3] = {0, 0, 0}; /* a monster listed twice counts once */
  for (u32 t = 0; t < 8 && *(const u16 *)table; t++, table += 16) {
    const u32 data = *(const u32 *)(table + 12);
    if (data < 0x80 || data >= 0x10000 || (data & 1)) continue;
    const u8 *m = header + data;
    for (u32 k = 0; k < 8 && *(const u16 *)m != 0xffff; k++, m += 60) {
      const u32 em = *(const u16 *)m;
      if (!em || em >= 96 || (seen[em >> 5] >> (em & 31) & 1)) continue;
      seen[em >> 5] |= 1u << (em & 31);
      monsters++;
      pit |= trap_works(em, 0);
      shock |= trap_works(em, 1);
    }
  }
  if (!monsters) return;
  /* Neither works on a monster the table doesn't know: both. */
  if (!pit && !shock) pit = shock = 1;
  if (pit) add_supply(SPLY_PITFALL_TRAP, 1);
  if (shock) add_supply(PRTBL_SHOCK_TRAP, 1);
  add_supply(TRANQ_BOMB, TRANQ_PER_MONSTER * monsters);
}

/* The colour `sharpness` is on the hunter's weapon's bar. */
static u32 colour(u8 *hunter, s32 sharpness) {
  return ((u32(*)(u8 *, s32))rf_pact_level_fn[0])(hunter, sharpness) & 0xff;
}

/* Whether the hunter's weapon has sharpness, and the level function was found. */
static int blade(u8 *hunter) { return hunter && rf_pact_level_fn[0] && hunter[WEAPON_KIND] == MELEE; }

/* The most sharpness may be and still be below colour `below`: the top of the colour under it. */
static s16 top_below(u8 *hunter, u32 below) {
  s32 lo = 0, hi = *(s16 *)(hunter + SHARPNESS_MAX);
  if (hi < 0) hi = 0;
  while (lo < hi) { /* colour rises with sharpness; colour(lo) < below */
    const s32 mid = (lo + hi + 1) / 2;
    if (colour(hunter, mid) < below) lo = mid;
    else hi = mid - 1;
  }
  return (s16)lo;
}

/* Whether the quest's large monster tables list `em`. */
static int lists_large(u8 *header, u32 em) {
  const u32 at = *(u32 *)(header + H_LARGE);
  if (at < 0x80 || at >= 0x10000 || (at & 3)) return 0;
  const u8 *table = header + at;
  for (u32 t = 0; t < 8 && *(const u16 *)table; t++, table += 16) {
    const u32 data = *(const u32 *)(table + 12);
    if (data < 0x80 || data >= 0x10000 || (data & 1)) continue;
    const u8 *m = header + data;
    for (u32 k = 0; k < 8 && *(const u16 *)m != 0xffff; k++, m += 60) {
      if (*(const u16 *)m == em) return 1;
    }
  }
  return 0;
}

/*
 * The quest map's areas: how many it lists, and its first, the Base Camp.
 * 0 where Hunted's externs weren't found, or the map has no list.
 */
static u32 map_areas(u16 *camp) {
  if ((u32)rf_pact_hunt < 2) return 0;
  u8 *manager = *rf_pact_stage_manager;
  if (!valid(manager)) return 0;
  const u32 map = *(u32 *)(manager + STAGE_MAP);
  if (!map || map >= MAPS) return 0;
  const u8 *list = rf_pact_stage_lists + map * 8;
  const u16 *stages = *(u16 *const *)list;
  const u32 n = *(const u32 *)(list - 4);
  if ((u32)stages < 0x08800000 || (u32)stages >= 0x0a000000 || n > 32) return 0;
  *camp = stages[0];
  return n;
}

/* Whether any large monster the quest's tables list isn't a fortress siege's. */
static int has_follower(u8 *header) {
  const u32 at = *(u32 *)(header + H_LARGE);
  if (at < 0x80 || at >= 0x10000 || (at & 3)) return 0;
  const u8 *table = header + at;
  for (u32 t = 0; t < 8 && *(const u16 *)table; t++, table += 16) {
    const u32 data = *(const u32 *)(table + 12);
    if (data < 0x80 || data >= 0x10000 || (data & 1)) continue;
    const u8 *m = header + data;
    for (u32 k = 0; k < 8 && *(const u16 *)m != 0xffff; k++, m += 60) {
      const u32 em = *(const u16 *)m;
      if (em && em != 7 && em != 50 && em != 55) return 1;
    }
  }
  return 0;
}

/* Whether any large monster the quest's tables list is of a species that enrages (a rage chunk). */
static int has_enrager(u8 *header) {
  const u32 at = *(u32 *)(header + H_LARGE);
  if (at < 0x80 || at >= 0x10000 || (at & 3)) return 0;
  const u8 *table = header + at;
  for (u32 t = 0; t < 8 && *(const u16 *)table; t++, table += 16) {
    const u32 data = *(const u32 *)(table + 12);
    if (data < 0x80 || data >= 0x10000 || (data & 1)) continue;
    const u8 *m = header + data;
    for (u32 k = 0; k < 8 && *(const u16 *)m != 0xffff; k++, m += 60) {
      const u32 em = *(const u16 *)m;
      if (em && *(const u32 *)(rf_em_chunks + em * CHUNK_BYTES + CHUNK_RAGE)) return 1;
    }
  }
  return 0;
}

/*
 * Whether the quest can be won without a large monster: a delivery (but one
 * time over wins can't be failed by it), or a slaying of something none of
 * its large monsters is. Hunts name their monster in the header only.
 */
static int sneakable(u8 *header, u32 kinds) {
  if (header[H_TYPE] == DELIVERY) return (kinds & NEEDS_DELIVERY) != 0;
  if (header[H_TYPE] != SLAY || *(u32 *)(header + H_OBJECTIVES) != OBJECTIVE_MONSTER) return 0;
  for (u32 k = 0; k < 2; k++) {
    const u8 *o = header + H_OBJECTIVES + k * 8;
    if (*(const u32 *)o == OBJECTIVE_MONSTER && lists_large(header, *(const u16 *)(o + 4))) return 0;
  }
  return 1;
}
/*
 * The supply box's key items, which No supply box leaves: the quest's item
 * objectives, the Paw Passes, and the siege weapons' shot.
 */
#define PAW_PASS 927
#define LIMITED_PAW_PASS 928
#define BALLISTA_S 873
#define CANNON_S 874
static int key_item(u8 *header, u32 item) {
  if (item == PAW_PASS || item == LIMITED_PAW_PASS || item == BALLISTA_S || item == CANNON_S) return 1;
  for (u32 k = 0; k < 2; k++) {
    const u8 *o = header + H_OBJECTIVES + k * 8;
    if (*(const u32 *)o == OBJECTIVE_ITEM && *(const u16 *)(o + 4) == item) return 1;
  }
  return 0;
}

/*
 * Whether the supply box has something No supply box would take. Not where
 * the game hands out supplies later (SupplyCond) and the box has key items:
 * keeping them moves them up the list, and which part of it comes later
 * isn't known.
 */
static int has_supplies(u8 *header) {
  u16 *s = supplies(header);
  int take = 0, keep = 0;
  for (u32 k = 0; s && k < MAX_SUPPLIES && s[0]; k++, s += 2) {
    if (key_item(header, s[0])) keep = 1;
    else take = 1;
  }
  return take && !(keep && header[H_SUPPLY_COND]);
}

/*
 * The supply box's slots `{ item, amount }` up to `slots` (or, with
 * `to_end`, an item of 0), keeping key items in order at the front and
 * emptying the rest; returns how many were kept.
 */
static u32 filter_box(u8 *header, u16 *s, u32 slots, int to_end) {
  u32 kept = 0, k = 0;
  for (; k < slots && (!to_end || s[k * 2]); k++) {
    if (!s[k * 2]) continue;
    if (!key_item(header, s[k * 2])) continue;
    s[kept * 2] = s[k * 2];
    s[kept * 2 + 1] = s[k * 2 + 1];
    kept++;
  }
  for (u32 j = kept; j < k; j++) s[j * 2] = s[j * 2 + 1] = 0;
  return kept;
}

/* Strip the supply box's copy in the save and the quest's own list (preserving its end marker). */
static void strip_supplies(u8 *header) {
  if (!header) return;
  if (save) filter_box(header, (u16 *)(save + SAVE_REWARDS), REWARD_SLOTS, 0);
  /* The list ends at an item of 0, whose amount is the quest's ID. */
  u16 *s = supplies(header);
  if (!s) return;
  u16 *end = s;
  for (u32 n = 0; n < MAX_SUPPLIES && end[0]; n++) end += 2;
  if (end[0]) return;
  const u16 id = end[1];
  const u32 kept = filter_box(header, s, MAX_SUPPLIES, 1);
  s[kept * 2] = 0;
  s[kept * 2 + 1] = id;
}

/* Whether the pouch at `at` (u16-aligned) holds what the save's does. */
static int same_pouch(const u16 *at) {
  const u16 *b = (const u16 *)(save + SAVE_POUCH);
  for (u32 k = 0; k < POUCH_SLOTS * 2; k++) {
    if (at[k] != b[k]) return 0;
  }
  return 1;
}
/*
 * The pouch the game uses in the quest: the hunter's copy at +0x568, if it
 * holds what the save's does; else 0 (a disc where it's elsewhere).
 */
static u16 *live_pouch(u8 *hunter) {
  if (!save || !hunter) return 0;
  u16 *at = (u16 *)(hunter + HUNTER_POUCH);
  return same_pouch(at) ? at : 0;
}

/* How many of the pouch's slots hold something. */
static u32 pouch_items(void) {
  const u32 *p = (const u32 *)(save + SAVE_POUCH);
  u32 n = 0;
  for (u32 k = 0; k < POUCH_SLOTS; k++) n += (p[k] >> 16) != 0;
  return n;
}
/* The filled slots the HUD's copy must match for Lost pouch to change it. */
#define BAR_MATCH 3

static u32 held_in(const u16 *p, u32 item);

/* Flash bombs (and the supply box's), and traps (pitfall, shock, and theirs). */
static const u16 flash_items[] = {65, 869};
static const u16 trap_items[] = {78, 79, 868, 871};

/* How many of `items` the pouch holds. */
static u32 held_of(const u16 *pouch, const u16 *items, u32 n) {
  u32 total = 0;
  for (u32 i = 0; i < n; i++) total += held_in(pouch, items[i]);
  return total;
}

static int is_shot(u32 item) { return item >= SHOT_ITEM && item < SHOT_ITEM + SHOT_ITEMS; }
static int is_crag_clust(u32 item) { return item >= SHOT_ITEM + CRAG_FIRST && item <= SHOT_ITEM + CLUST_LAST; }
static int bowgun(u8 *hunter) { return hunter && hunter[WEAPON_KIND] == BOWGUN; }

/*
 * Cursed: a negative armor skill for the quest, named on its card. The game
 * keeps the hunter's active skills as six activation IDs (the EBOOT's
 * activation table, data/strings' skill_activation), and has_skill(hunter,
 * skill) is how every effect asks for one: the attack and defense the
 * hunter's stats are worked out from as they change (Attack Down, Defense,
 * Worry), the stamina code (Hunger, Flat Footed, Constitution), the faint,
 * the whetstone, a reload, the monsters' choice of target. So the curse is
 * its ID written into a free slot, which every one of them then finds.
 *
 * The pool, by weight: the harder and more annoying, the more it pays. A
 * skill is drawn only where it means something: none of its own tree's
 * activations is active (a skill of the tree would win, or the curse would
 * cost nothing), nor any other the game asks about first (`blocks`: Stellar
 * Hunter's attack, Emboldened's Adrenaline), a slot is free, and the hunter
 * has what it's about (a blade to sharpen, a bowgun to reload, a monster to
 * stun, a Comrade for a monster to turn from: Taunt only sways its choice of
 * target).
 */
#define SKILL_SLOTS 6
#define CURSE_BLOCKS 6
#define CURSE_LARGE 1  /* a large monster */
#define CURSE_BLADE 2  /* a Blademaster */
#define CURSE_BOWGUN 4 /* a bowgunner */
#define CURSE_COMRADE 8 /* a Felyne Comrade along, not kept home by Solo */
#define NO_CURSE 0xff
#define RECOVERY_DOWN 0x1a
#define TAUNT 0x10
static const struct {
  u8 skill;  /* its activation ID */
  u8 weight; /* the pact's */
  u8 needs;  /* CURSE_* */
  u8 blocks[CURSE_BLOCKS];
  const char *name; /* on the card, after "Cursed: " (one line of a card's 19 columns) */
} curses[] = {
    {0x51, 1, 0, {0x4c, 0x4d, 0x4e, 0x4f, 0x50, 0xd1}, "Attack Down (Large)"},
    {0x57, 1, 0, {0x52, 0x53, 0x54, 0x55, 0x56}, "Defense -40"},
    {0x49, 1, 0, {0x46, 0x47, 0x48}, "Hunger Increase Hi"},
    {RECOVERY_DOWN, 1, 0, {0x17, 0x18, 0x19}, "Recovery Speed -2"},
    {0x27, 1, CURSE_BLADE, {0x26}, "Sharpening Half"},
    {0x34, 1, CURSE_BOWGUN, {0x2f, 0x30, 0x31, 0x32, 0x33}, "Reloading Speed -3"},
    {TAUNT, 1, CURSE_LARGE | CURSE_COMRADE, {0x0f}, "Taunt"},
    {0x25, 2, 0, {0x20, 0x21, 0x22, 0x23, 0x24}, "Reckless Abandon -3"},
    {0xcc, 2, 0, {0xc9, 0xca, 0xcb}, "Constitution -2"},
    {0xa9, 2, 0, {0xa8}, "Flat Footed"},
    {0xa5, 2, 0, {0xa3, 0xa4, 0xd3}, "Worry"},
    {0x09, 2, CURSE_LARGE, {0x07, 0x08}, "Faint Duration x2"},
};
#define CURSES (sizeof curses / sizeof curses[0])
static u8 curse = NO_CURSE; /* the window's curse (one at most: they share a group), an index into curses */
static u8 cursed;           /* sealed: the skill written into the hunter's list, until the quest is over */
static u8 *cursed_list;     /* the list it was written into */
static int comrade_along(void);

static int is_curse(u32 p) { return p == CURSE || p == CURSE2; }

/* The hunter's active skills, where the list is known and the hunter can be read. */
static u8 *skill_list(u8 *hunter) {
  return rf_pact_skill_list[0] && valid(hunter) ? hunter + rf_pact_skill_list[0] : 0;
}
static int skill_slot(const u8 *list, u32 skill) {
  for (u32 k = 0; k < SKILL_SLOTS; k++) {
    if (list[k] == skill) return (int)k;
  }
  return -1;
}

/*
 * Curse c means something for this hunter and quest, and nothing else drawn
 * makes it moot: Glass and Bleeding leave no red health to recover, and Solo
 * no Comrade to turn from.
 */
static int curse_fits(u32 c, u8 *hunter, u32 k) {
  const u8 *list = skill_list(hunter);
  if (!list || skill_slot(list, 0) < 0 || skill_slot(list, curses[c].skill) >= 0) return 0;
  for (u32 b = 0; b < CURSE_BLOCKS && curses[c].blocks[b]; b++) {
    if (skill_slot(list, curses[c].blocks[b]) >= 0) return 0;
  }
  const u32 needs = curses[c].needs;
  if ((needs & CURSE_LARGE) && !(kinds & NEEDS_LARGE)) return 0;
  if ((needs & CURSE_BLADE) && hunter[WEAPON_KIND] != MELEE) return 0;
  if ((needs & CURSE_BOWGUN) && !bowgun(hunter)) return 0;
  if ((needs & CURSE_COMRADE) && !comrade_along()) return 0;
  for (u32 j = 0; j < OFFERS; j++) {
    if (j == k || !((drawn_mask >> j) & 1)) continue;
    const u32 p = offer[j].penalty;
    if (curses[c].skill == RECOVERY_DOWN && (p == GLASS || p == BLEEDING)) return 0;
    if ((needs & CURSE_COMRADE) && p == SOLO) return 0;
  }
  return 1;
}

/* NEEDS_CURSE1 and 2: a curse of each weight fits offer k. */
static u32 curse_kinds(u8 *hunter, u32 k) {
  u32 fit = 0;
  for (u32 c = 0; c < CURSES; c++) {
    if (curse_fits(c, hunter, k)) fit |= NEEDS_CURSE1 << (curses[c].weight - 1);
  }
  return fit;
}

/*
 * Penalty p can still be drawn for offer k beside the cards drawn: a curse
 * has a skill of its weight that fits, and Solo isn't beside a Taunt.
 */
static int curse_allows(u32 p, u8 *hunter, u32 k) {
  if (is_curse(p)) return (curse_kinds(hunter, k) & penalty[p].needs) != 0;
  if (p != SOLO) return 1;
  for (u32 j = 0; j < OFFERS; j++) {
    if (j != k && ((drawn_mask >> j) & 1) && is_curse(offer[j].penalty) && curse != NO_CURSE &&
        curses[curse].skill == TAUNT)
      return 0;
  }
  return 1;
}

/* Offer k is curse p: one of its weight's skills that fit, at random. */
static void draw_curse(u32 p, u8 *hunter, u32 k) {
  u8 fits[CURSES];
  u32 n = 0;
  for (u32 c = 0; c < CURSES; c++) {
    if (curses[c].weight == penalty[p].weight && curse_fits(c, hunter, k)) fits[n++] = (u8)c;
  }
  curse = n ? fits[random(n)] : NO_CURSE;
}

/*
 * The sealed curse, every quest frame: in the hunter's list while the quest
 * is under way (written again if the game rebuilt the list), and out of it
 * once the quest is over.
 */
static void curse_frame(u8 *q, u8 *hunter) {
  u8 *list = skill_list(hunter);
  if (!list) return;
  const int at = skill_slot(list, cursed);
  if (q[Q_STATE]) {
    if (at >= 0) list[at] = 0;
    cursed = 0;
    return;
  }
  const int free = skill_slot(list, 0);
  if (at < 0 && free >= 0) list[free] = cursed;
  cursed_list = list;
}

/*
 * The quest left before it was over (abandoned): the curse comes out of the
 * list it was written into, where it's still there. The armor gives nothing
 * of its tree (curse_fits), so the ID there is the curse's. The hunter is
 * the EBOOT's own object (EU 0x090B3440, below game_task), the same in the
 * village, so the list is still the hunter's once game_task is gone.
 */
static void uncurse(void) {
  if (cursed && cursed_list) {
    const int at = skill_slot(cursed_list, cursed);
    if (at >= 0) cursed_list[at] = 0;
  }
  cursed = 0;
  cursed_list = 0;
}

/* The flags of the rapid fire table's entry for the hunter's weapon, where it has one that does something. */
static u32 *rapid_flags(u8 *hunter) {
  u32 *e = (u32 *)rf_pact_rapid_fire[0];
  if (!e) return 0;
  const u32 id = *(u16 *)(hunter + WEAPON_ID);
  for (u32 k = 0; k < RAPID_ENTRIES && e[0] != RAPID_END; k++, e += 2) {
    if (e[0] == id) return e[1] ? e + 1 : 0;
  }
  return 0;
}

/* Whether the save's pouch holds shots to halve (a stack of two or more), and Crag or Clust S. */
static void pouch_shots(u32 *halvable, u32 *spread) {
  const u16 *p = (const u16 *)(save + SAVE_POUCH);
  *halvable = *spread = 0;
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) {
    if (!p[k + 1]) continue;
    *halvable |= is_shot(p[k]) && p[k + 1] > 1;
    *spread |= is_crag_clust(p[k]);
  }
}

static u32 rank_band(u8 *header);
static u32 kinds_of(u8 *header) {
  u32 k = 0;
  /* Low Rank only: later ranks bring their own loadout, and the box costs them next to nothing. */
  if (!rank_band(header) && has_supplies(header)) k |= NEEDS_SUPPLIES;
  if (has_large(header)) k |= NEEDS_LARGE;
  if ((k & NEEDS_LARGE) && all_capturable(header)) k |= NEEDS_CAPTURE;
  if ((k & NEEDS_LARGE) && has_enrager(header)) k |= NEEDS_RAGE;
  u16 camp;
  /* Two areas are a camp and an arena: nowhere to follow to. */
  if (has_follower(header) && map_areas(&camp) > 2) k |= NEEDS_ROAM;
  if (header[H_TYPE] == DELIVERY && *(u16 *)(header + H_TARGET_NUM)) k |= NEEDS_DELIVERY;
  if ((k & NEEDS_ROAM) && header[H_SPAWN] == SPAWN_BASE_CAMP && sneakable(header, k)) k |= NEEDS_SNEAK;
  /* The gathering pacts (tie_gathered has read the points). */
  if (points) {
    k |= NEEDS_GATHER;
    if (quota >= QUOTA_LEAST) k |= NEEDS_QUOTA;
  }
  if (k & (NEEDS_LARGE | NEEDS_GATHER)) k |= NEEDS_FIELD;
  return k;
}

static int find_break(u8 *q);
static int has_healing(u8 *header);
static const char *penalty_name(u32 p);

static u32 rank_band(u8 *header) {
  const u32 rank = header[H_RANK];
  return rank == 2 ? 1 : rank == 5 ? 2 : 0;
}

static void tie(u32 item) {
  if (item && item < TIED_ITEMS) tied[item >> 5] |= 1u << (item & 31);
}
static int is_tied(u32 item) { return item < TIED_ITEMS && (tied[item >> 5] >> (item & 31)) & 1; }
static int is_token(u32 item) { return item < TIED_ITEMS && (rf_pact_tokens[item >> 3] >> (item & 7)) & 1; }

static int is_gathered(u32 item) { return item < TIED_ITEMS && (gathered[item >> 5] >> (item & 31)) & 1; }

/* A gathering quest's own items: what the points on its map can give. */
static void tie_gathered(u8 *header) {
  for (u32 w = 0; w < TIED_ITEMS / 32; w++) gathered[w] = 0;
  gathering = 0;
  points = quota = 0;
  u32 total = 0;
  const u32 areas = *(u32 *)(header + H_GATHER_AREAS), tables = *(u32 *)(header + H_GATHER_ITEMS);
  if (header[H_TYPE] != DELIVERY || header[H_MAP] >= GATHER_MAPS) return;
  if (!in_file(areas) || (areas & 3) || !in_file(tables) || (tables & 3)) return;
  for (u32 a = 0; a < rf_pact_areas[header[H_MAP]]; a++) {
    u32 at = *(u32 *)(header + areas + a * 4);
    if (at & 3) continue;
    for (; in_file(at) && *(u32 *)(header + at) != 0xbf800000u; at += 24) {
      const u32 left = *(u16 *)(header + at + NODE_COUNT);
      if (points < MAX_POINTS) {
        point[points++] = header + at;
        if (left < NODE_ENDLESS) total += left;
      }
      const u32 table = tables + (*(u16 *)(header + at + 16) & 0x7fff) * 4;
      if (!in_file(table)) continue;
      u32 i = *(u32 *)(header + table);
      if (i & 1) continue;
      for (u32 j = 0; j < 64 && in_file(i) && *(u16 *)(header + i) != 0xffff; j++, i += 4) {
        const u32 item = *(u16 *)(header + i + 2);
        if (!item || item >= TIED_ITEMS) continue;
        gathered[item >> 5] |= 1u << (item & 31);
        tie(item);
        gathering = 1;
      }
    }
  }
  if (!gathering) points = 0;
  else quota = (u16)(total * QUOTA_SHARE / 100 / 5 * 5);
}

/* Whether this card pays only what the gathering quest's points give, and pieces made from it. */
static int only_gathered(void) { return gathering && from != FROM_ANY; }
/* Whether the pool's item entry `v` is the quest's to pay. */
static int item_fits(u32 v) {
  const rf_entry e = entry(v);
  if (e.amount > MOST_RARE && !piles && v >= span(band, 2)->first) return 0;
  if (is_token(e.id) != tokens) return 0;
  return only_gathered() ? is_gathered(e.id) : is_tied(e.id);
}

/*
 * What the quest is about: what its large monsters drop at its rank, and
 * what its own reward tables give, as the shuffles left them. A Tigrex hunt
 * pays Tigrex parts, where the pool has any that fit (pick()).
 */
static void tie_quest(u8 *header) {
  for (u32 w = 0; w < TIED_ITEMS / 32; w++) tied[w] = own[w] = 0;
  tie_gathered(header);
  piles = gathering;
  /* A slaying of something else isn't about the large monster that happens to be there. */
  const int hunt = header[H_TYPE] != DELIVERY && !sneakable(header, 0);
  const u32 at = *(u32 *)(header + H_LARGE);
  /* A training quest's are its rewards alone: what it's played for, not its monster's parts. */
  if (!training && in_file(at) && !(at & 3)) {
    const u8 *table = header + at;
    for (u32 t = 0; t < 8 && *(const u16 *)table; t++, table += 16) {
      const u32 data = *(const u32 *)(table + 12);
      if (!in_file(data) || (data & 1)) continue;
      const u8 *m = header + data;
      for (u32 k = 0; k < 8 && *(const u16 *)m != 0xffff; k++, m += 60) {
        const u32 em = *(const u16 *)m;
        if (!em || em >= SPECIES) continue;
        const rf_span *s = (const rf_span *)rf_pact_drops + band * SPECIES + em;
        const u16 *items = (const u16 *)(rf_pact_drops + BANDS * SPECIES * sizeof(rf_span));
        for (u32 j = 0; j < s->count; j++) {
          const u32 item = items[s->first + j] & ~OWN;
          tie(item);
          if (hunt && (items[s->first + j] & OWN)) own[item >> 5] |= 1u << (item & 31);
        }
      }
    }
  }
  const u32 rewards = *(u32 *)(header + H_REWARDS);
  if (!in_file(rewards) || (rewards & 3)) return;
  const u8 *t = header + rewards;
  for (u32 k = 0; k < MAX_TABLES && *(const u16 *)t != 0xffff; k++, t += TABLE_BYTES) {
    const u32 items = *(const u32 *)(t + 4);
    if (!in_file(items) || (items & 1)) continue;
    /* { u16 chance, u16 item, u16 amount }, until a chance of 0xFFFF */
    const u16 *i = (const u16 *)(header + items);
    for (u32 j = 0; j < 64 && in_file(items + j * 6 + 6) && i[0] != 0xffff; j++, i += 3) {
      tie(i[1]);
    }
  }
}

/* The zenny an offer adds: a percent of the quest's, at least the rank's floor. */
static u32 bonus(u8 *q, const rf_offer *o) {
  (void)q; /* its reward as the window opened (`pays`): sealing adds to it, and the window stays a moment */
  const u32 g = penalty[o->penalty].weight < JACKPOT_WEIGHT ? grade(o->penalty) : 0;
  const u32 base = pays > 0 ? (u32)pays : 0;
  const int big = o->reward == R_JACKPOT;
  const u32 percent = big ? jackpots[o->penalty - FIRST_JACKPOT].percent : bonus_percent[g] * twice(o->penalty);
  /* A training quest's is a share of its own pay: it pays little, and is quick to play again. */
  const u32 floor = training ? 0 : big ? zenny_floor[band][3] * percent / 1000 : zenny_floor[band][g - 1] * twice(o->penalty);
  const u32 n = base > 1000000 ? 0 : base * percent / 100;
  u32 b = n > floor ? n : floor;
  if (HAS(RF_PACT_HEAD)) b += b / 4; /* the island's head: a quarter more */
  /* A jackpot's would pass six digits on a quest that pays well: as much as fits. */
  if (big && base + b > ZENNY_MAX) return base < ZENNY_MAX ? ZENNY_MAX - base : 0;
  return b;
}

/* Whether an offer gives an item or piece from the pool (its icon, the rewards hook). */
static int gives_entry(const rf_offer *o) {
  return o->reward == R_ITEM || o->reward == R_EQUIPMENT ||
         (o->reward == R_JACKPOT && o->value != NO_ITEM);
}

static u8 afresh; /* offer k is to give something else: what it gives now counts as offered (terms) */
/* Whether one of the first `k` offers, or the jackpot, already gives this pool entry's item or piece. */
static int offered(u32 k, u32 value) {
  const rf_entry e_at = entry(value), *e = &e_at;
  for (u32 j = 0; j < OFFERS; j++) {
    /* The others drawn: before offer k, the jackpot (drawn first), or the rest (a card drawn again). */
    if (j == k ? !afresh : !((drawn_mask >> j) & 1)) continue;
    if (!gives_entry(&offer[j])) continue;
    const rf_entry f_at = entry(offer[j].value), *f = &f_at;
    if (f->id == e->id && f->type == e->type) return 1;
  }
  return 0;
}

/*
 * The reward for offer `k`, whose penalty is `p`: zenny and draws of a kind
 * no other offer has (`used`), and no item or piece another offer gives;
 * a reward of REWARDS when nothing is left for it.
 */
/* Whether a piece of equipment fits the quest's stars. */
static int fits_level(rf_entry e) { return e.extra >= (level & 15) && e.extra <= (level >> 4); }

/* Marks the rank's pieces the hunter already has: all are in the box, the worn ones too. */
static void find_had(void) {
  for (u32 j = 0; j < RANK_PIECES / 32; j++) had[j] = 0;
  if (!save) return;
  const rf_span *s = span(band, EQUIPMENT_KIND);
  const u8 *box = save + SAVE_EQUIPMENT;
  for (u32 i = 0; i < EQUIPMENT_SLOTS; i++, box += EQUIPMENT_SLOT) {
    if (!box[0]) continue;
    const u32 id = box[2] | (u32)box[3] << 8;
    for (u32 j = 0; j < s->count; j++) {
      const rf_entry e_at = entry(s->first + j), *e = &e_at;
      if (e->id == id && e->type == box[1]) had[j >> 5] |= 1u << (j & 31);
    }
  }
}

/*
 * Whether the rank's piece `j` is made from the quest's own materials: for a
 * gathering quest, what its points give and no monster's parts. FROM_PARTS:
 * from its hunted monsters' own parts (`own`), which a gathering quest has
 * none of; FROM_REST: from anything the quest gives, those too.
 */
static int is_related(u32 j, int how) {
  const u16 *first = (const u16 *)rf_pact_materials;
  const u16 *m = first + BANDS + (first[band] + j) * PIECE_MATERIALS;
  for (u32 i = 0; i < PIECE_MATERIALS; i++) {
    if (how == FROM_PARTS) {
      if (m[i] < TIED_ITEMS && (own[m[i] >> 5] >> (m[i] & 31)) & 1) return 1;
    } else if (gathering ? (m[i] & GATHERED) && is_gathered(m[i] & ~GATHERED) : is_tied(m[i])) return 1;
  }
  return 0;
}

/* Whether piece `j` of the rank's can be offered: it fits the quest's stars, and is new or `had_too`. */
static int piece_fits(u32 j) {
  if (!fits_level(entry(span(band, EQUIPMENT_KIND)->first + j)) || (only_gathered() && !is_related(j, FROM_REST))) return 0;
  return had_too || !((had[j >> 5] >> (j & 31)) & 1);
}

/* The first free slot of the equipment box, or NO_SLOT. */
static u32 free_slot(void) {
  if (rf_pact_free_slot_fn[0]) return ((u32(*)(u8 *))rf_pact_free_slot_fn[0])(save);
  for (u32 s = 0; s < SAFE_SLOTS; s++) {
    if (!save[SAVE_EQUIPMENT + s * EQUIPMENT_SLOT]) return s;
  }
  return NO_SLOT;
}

/* Whether offer k can be a piece: no other offer is (one a window), and the box has room. */
static int piece_room(u32 k) {
  for (u32 j = 0; j < OFFERS; j++) {
    if (j != k && ((drawn_mask >> j) & 1) && offer[j].reward == R_EQUIPMENT) return 0;
  }
  return free_slot() != NO_SLOT;
}

#define NONE 0xffffffffu
/* Whether the rank's piece `n` is one of those a card wants `where` from. */
static int is_from(u32 n, int where) {
  if (where == FROM_ANY) return 1;
  return is_related(n, where) && (where == FROM_PARTS || !is_related(n, FROM_PARTS));
}

/* Whether offer k can give entry `n` of `s`: an item tied to this quest or a piece that fits, no other offer's. */
static int can_give(u32 k, const rf_span *s, u32 n, int where) {
  const rf_entry e_at = entry(s->first + n), *e = &e_at;
  if (e->type == ITEM ? !item_fits(s->first + n) : !piece_fits(n) || !is_from(n, where)) return 0;
  return !offered(k, s->first + n);
}

/* One of the entries of `s` offer k can give, each as likely, or NONE; a piece, one from `where`. */
static u32 draw_entry(u32 k, const rf_span *s, int where) {
  u32 n = 0;
  for (u32 j = 0; j < s->count; j++) n += can_give(k, s, j, where);
  if (!n) return NONE;
  n = random(n);
  for (u32 j = 0;; j++) {
    if (can_give(k, s, j, where) && !n--) return s->first + j;
  }
}

/*
 * A piece for offer k: from where the card wants it (`from`), or where
 * there's none, the quest's others, then any that fits. NONE if there's none.
 */
static u32 choose_piece(u32 k) {
  const rf_span *s = span(band, EQUIPMENT_KIND);
  u32 v = NONE;
  if (from != FROM_ANY) {
    v = draw_entry(k, s, from);
    if (v == NONE) v = draw_entry(k, s, from == FROM_PARTS ? FROM_REST : FROM_PARTS);
  }
  return v == NONE ? draw_entry(k, s, FROM_ANY) : v;
}

/* Whether the quest has an item in `grade` that no other offer gives. */
static int items_fit(u32 k, u32 grade) {
  const rf_span *s = span(band, grade);
  for (u32 j = 0; j < s->count; j++) {
    const u32 v = s->first + j;
    if (item_fits(v) && !offered(k, v)) return 1;
  }
  return 0;
}

/*
 * The items offer k pays for penalty `p`: its grade's, or where the quest has
 * none left, the grade below's, more of them (item_amount). 0 for none.
 */
static const rf_span *items_of(u32 k, u32 p) {
  const u32 g = grade(p) - 1;
  if (items_fit(k, g)) return span(band, g);
  return g && items_fit(k, g - 1) ? span(band, g - 1) : 0;
}

/*
 * Offer k's reward of `kind` for penalty `p`: zenny and draws if no other
 * offer pays that (`used`), an item tied to the quest (items_of) or a
 * piece no other offer gives; a reward of REWARDS when it can't be had.
 */
static rf_offer pay_as(u32 k, u32 p, u32 kind, u32 used) {
  rf_offer o = {(u8)p, REWARDS, 0};
  if (kind == R_ZENNY && !(used & (1u << R_ZENNY))) o.reward = R_ZENNY;
  /* Draws only where all of them fit, so the offer pays what it says. */
  if (kind == R_DRAWS && !(used & (1u << R_DRAWS)) && draws_of(p) <= room) {
    o.reward = R_DRAWS;
    o.value = (u16)draws_of(p);
  }
  u32 v = NONE;
  if (kind == R_ITEM) {
    const rf_span *s = items_of(k, p);
    if (s) v = draw_entry(k, s, FROM_ANY);
  }
  if (kind == R_EQUIPMENT && piece_room(k)) v = choose_piece(k);
  if (v != NONE) {
    o.reward = (u8)kind;
    o.value = (u16)v;
  }
  return o;
}

/* A reward for offer k's penalty `p`: a piece at its own odds (pays_piece), else an item as often as zenny and draws. */
static rf_offer pick(u32 k, u32 p, u32 *used) {
  if (pays_piece(p)) {
    const rf_offer o = pay_as(k, p, R_EQUIPMENT, *used);
    if (o.reward != REWARDS) return o;
  }
  u32 options[4], n = 0;
  if (!(*used & (1u << R_ZENNY))) options[n++] = R_ZENNY;
  if (draws_of(p) <= room && !(*used & (1u << R_DRAWS))) options[n++] = R_DRAWS;
  /* Things to get come up twice as often as bonuses. */
  if (items_of(k, p)) options[n++] = R_ITEM, options[n++] = R_ITEM;
  while (n) {
    const u32 kind = options[random(n)];
    const rf_offer o = pay_as(k, p, kind, *used);
    if (o.reward != REWARDS) {
      *used |= 1u << o.reward;
      return o;
    }
    /* None of that kind is left (all of them are offered): another kind, then. */
    u32 m = 0;
    for (u32 i = 0; i < n; i++) {
      if (options[i] != kind) options[m++] = options[i];
    }
    n = m;
  }
  return (rf_offer){(u8)p, REWARDS, 0};
}

/* What the last quest's pact did ends with it. */
static void forget(void) {
  sealing = 0;
  closing = 0;
  taken = 0;
  for (u32 k = 0; k < OFFERS; k++) stamp_age[k] = flash_age[k] = 0xff;
  paying = 0;
  cursor = 0;
  card_left = 0;
  atk_up = frail = 0;
  hunted = 0;
  unseen = noticed = 0;
  frenzy_needs = 0;
  frenzy_longer = 0;
  frenzied = frenzy_seen = 0;
  breaking = whole_for = 0;
  for (u32 k = 0; k < HUNT_SLOTS; k++) apart[k] = 0;
  weary = 0;
  jackpot = jackpot_lost = jackpot_timed = 0;
  jackpot_zenny = 0;
  jackpot_penalty = jackpot_base = reward_seen = carts = 0;
  bleed = 0;
  seen_alive = 0;
  edge_capped = brittle = 0;
  blade_due = 0;
  sealed = counted = 0;
  winded = down = 0;
  quota_on = quota_judged = fumble = no_combine = 0;
  jammed = jam_clip = no_shots = shots_bar = 0;
  if (rapid_at) *rapid_at = rapid_was; /* the game's table is its own again */
  rapid_at = 0;
  no_flash = no_traps = 0;
  for (u32 k = 0; k < FLASH_ITEMS + TRAP_ITEMS; k++) item_seen[k] = -1;
  dry = 0;
  dry_hunter = 0;
  curse = NO_CURSE;
  uncurse();
  for (u32 k = 0; k < COMRADE_SLOTS; k++) benched[k] = 0;
  gathers = 0;
  hp_seen = -1;
  fumble_wait = 0;
  toast_frames = tally_due = 0;
}

/*
 * The jackpot `p`, offer `k` (the last): a rare item no other offer gives,
 * from the rank's hardest grade (a gathering quest's own, from the one below
 * where it has none there), and many times the quest's zenny (bonus()).
 */
static rf_offer draw_jackpot(u32 k, u32 p) {
  rf_offer o = {(u8)p, R_JACKPOT, NO_ITEM};
  if (training) {
    /* A training quest's: one of the tickets or pickaxes it gives, else zenny alone. */
    tokens = 1;
    const u32 v = draw_entry(k, span(band, 2), FROM_ANY);
    tokens = 0;
    if (v != NONE) o.value = (u16)v;
    return o;
  }
  from = FROM_PARTS;
  piles = 0;
  u32 v = draw_entry(k, span(band, 2), FROM_ANY);
  if (v == NONE && gathering) v = draw_entry(k, span(band, 1), FROM_ANY);
  from = FROM_ANY;
  if (v == NONE) v = draw_entry(k, span(band, 2), FROM_ANY);
  piles = gathering;
  if (v != NONE) o.value = (u16)v;
  return o;
}

/* Whether the hunter has cleared the Guild's or the Village's first urgent quest. */
static int unlocked(void) {
  if ((u32)rf_pact_test == 2 || !rf_pact_cleared_fn[0] || !save) return 1;
  u32 (*cleared)(u8 *, u32) = (u32(*)(u8 *, u32))rf_pact_cleared_fn[0];
  return cleared(save, GATE_GUILD_URGENT) || cleared(save, GATE_VILLAGE_URGENT);
}

/* Whether the game is in an online Gathering Hall / multiplayer session. */
static int is_online(void) {
  if (!valid((const void *)rf_pact_online_state[0])) return 0;
  u8 *net = *(u8 **)rf_pact_online_state[0];
  return valid(net) && (*(u32 *)(net + rf_pact_online_state[1]) & 1) != 0;
}

/*
 * Solo: a Comrade's unit is in the unit manager's slot 1, or 2 too with the
 * Second Comrade perk (slots 0 to 3 are the hunters', online). The game
 * updates and draws its units from a list of its own, so emptying the slot
 * only hides the Comrade from the monsters' choice of target, and it goes on
 * following the hunter. So the units are kept far off the map, each frame
 * (home, where the quest can't reach), out of the slots too. Nothing else of
 * the quest changes, the Comrade's bit in the save included, so the quest's
 * end still counts the roster's Comrade (its award and name). The units go
 * with the quest.
 */
#define UNITS_SLOTS 0x0c
#define FIRST_COMRADE_SLOT 1 /* slot 2 is the Second Comrade perk's; 3 is free offline */
#define UNIT_TYPE 0x1e8
#define TYPE_COMRADE 12
#define HOME 30000.0f
static const u16 unit_positions[] = {0x40, 0x200, 0x210}; /* each an x, y, z of floats */
/* Slot `i` (from 1) if it holds a Comrade's unit, else 0. */
static u8 **comrade_slot(u32 i) {
  if (!rf_pact_units[0] || !rf_pact_despawn[0]) return 0;
  u8 *units = *(u8 **)rf_pact_units[0];
  if (!valid(units)) return 0;
  u8 **slot = (u8 **)(units + UNITS_SLOTS) + i;
  return valid(*slot) && (*slot)[UNIT_TYPE] == TYPE_COMRADE ? slot : 0;
}
static int comrade_along(void) {
  for (u32 i = FIRST_COMRADE_SLOT; i < FIRST_COMRADE_SLOT + COMRADE_SLOTS; i++) {
    if (comrade_slot(i)) return 1;
  }
  return 0;
}
static void bench(void) {
  for (u32 i = 0; i < COMRADE_SLOTS; i++) {
    u8 **slot = comrade_slot(FIRST_COMRADE_SLOT + i);
    if (!slot) continue;
    benched[i] = *slot;
    *slot = 0;
  }
}
/*
 * The game's despawn at the quest's end (hook 8): the benched units go back
 * in their slots, still far off, so it takes them out as it would have.
 */
static void unbench(u8 *arg) {
  const struct rf_menu *c = (const struct rf_menu *)arg;
  if (!rf_pact_despawn[0] || c->game != (const void *)rf_pact_despawn[0]) return;
  u8 *units = rf_pact_units[0] ? *(u8 **)rf_pact_units[0] : 0;
  for (u32 i = 0; i < COMRADE_SLOTS; i++) {
    if (!valid(benched[i])) continue;
    if (valid(units)) {
      u8 **slot = (u8 **)(units + UNITS_SLOTS) + FIRST_COMRADE_SLOT + i;
      if (!*slot) *slot = benched[i];
    }
    benched[i] = 0;
  }
}
/* Each frame, while the quest lasts. */
static void keep_home(void) {
  for (u32 i = 0; i < COMRADE_SLOTS; i++) {
    if (!valid(benched[i])) continue;
    for (u32 k = 0; k < 3; k++) {
      float *at = (float *)(benched[i] + unit_positions[k]);
      at[0] = HOME;
      at[1] = -HOME;
      at[2] = HOME;
    }
  }
}

/*
 * A delivery of what the supply box holds (the gathering quests' Paw Pass
 * Ticket, Treasure Hunting's Limited Paw Pass): turned in at once, it would
 * pay a pact for nothing.
 */
static int has_ticket(u8 *header) {
  const u32 target = *(u16 *)(header + H_TARGET_ID);
  return *(u32 *)(header + H_GOALS) == GOAL_DELIVERY_FILE && in_supplies(header, target);
}

static void new_quest(u8 *q, u8 *header) {
  /* An endless hunt's pay is its own (endless.c), and multiplayer has no shared pacts yet. */
  if (!unlocked() || is_online() || (rf_endless_on && rf_endless_on()) || has_ticket(header)) {
    state = SKIPPED;
    return;
  }
  seed ^= now;
  state = PENDING;
  offer[OFFERS - 1].reward = REWARDS; /* no jackpot, until one's drawn */
  drawn_mask = 0;
  perked = rf_pact_perks ? rf_pact_perks() : 0;
  redraws = HAS(RF_PACT_LOOK);
  band = (u8)rank_band(header);
  const u32 id = *(u16 *)(header + H_QUEST_ID);
  training = id >= TRAINING_FIRST && id < TRAINING_END;
  const u32 stars = header[H_STARS] < LEVEL_STARS ? header[H_STARS] : LEVEL_STARS - 1;
  level = rf_pact_levels[band * LEVEL_STARS + stars];
  tie_quest(header);
  find_had();
  kinds = kinds_of(header);
  u8 *hunter = *(u8 **)(q + HUD_HUNTER);
  /* Not where the hunter can't be read yet: sealed, it would pay with the pouch kept. */
  if (valid(hunter) && save && pouch_items() && live_pouch(hunter)) kinds |= NEEDS_POUCH;
  /* No Flash and No Traps watch the hunter's copy, so only where it's found, and holds one to give up. */
  if (valid(hunter) && (kinds & NEEDS_LARGE) && live_pouch(hunter)) {
    if (held_of((const u16 *)(hunter + HUNTER_POUCH), flash_items, FLASH_ITEMS)) kinds |= NEEDS_FLASH;
    if (held_of((const u16 *)(hunter + HUNTER_POUCH), trap_items, TRAP_ITEMS)) kinds |= NEEDS_TRAPS;
  }
  if (valid(hunter) && blade(hunter)) {
    const s32 max = *(s16 *)(hunter + SHARPNESS_MAX);
    const u32 best = colour(hunter, max);
    /* An all-red bar has nothing for a blade pact to take. */
    if (best) kinds |= NEEDS_BLADE;
    /* Dull blade only where the best colour is a fair share of the bar, so it costs something. */
    if (best && (max - top_below(hunter, best)) * DULL_SHARE >= max) kinds |= NEEDS_TOP;
  }
  /* A healing item in the pouch or the supplies, for Dry to bar, and the code that bars it. */
  if ((u32)rf_pact_dry && save && has_healing(header)) kinds |= NEEDS_BAG;
  if (valid(hunter) && bowgun(hunter)) {
    if (hunter[CLIP] > 1) kinds |= NEEDS_CLIP;
    u32 halvable = 0, spread = 0;
    if (save && live_pouch(hunter)) pouch_shots(&halvable, &spread);
    if (halvable) kinds |= NEEDS_AMMO;
    if (spread || rapid_flags(hunter)) kinds |= NEEDS_SHOTS;
  }
  if (find_break(q)) kinds |= NEEDS_BREAK;
  if (comrade_along()) kinds |= NEEDS_COMRADE;
  if (rf_menu_settings) kinds |= NEEDS_MENU;
  /* Lost pouch, Dry and Light pack put the pouch's items in the box: on a training quest, the School's loadout. */
  if (training) kinds &= ~(NEEDS_POUCH | NEEDS_BAG | NEEDS_AMMO);
  rewards_main = main_table(q);
  const u32 draws = rewards_main ? rewards_main[TABLE_DRAWS] : MAX_DRAWS;
  /* None on a gathering quest, which pays for what was gathered. */
  room = !gathering && draws < MAX_DRAWS ? (u8)(MAX_DRAWS - draws) : 0;
  /* Rarely, a jackpot that fits the quest: then nothing it holds already or overrides. */
  u32 rare = 0, leaves_out = 0;
  if ((kinds & NEEDS_FIELD) && !random(jackpot_odds())) {
    u8 fits[JACKPOTS];
    u32 m = 0;
    for (u32 p = FIRST_JACKPOT; p < PENALTIES; p++) {
      if ((penalty[p].needs & kinds) == penalty[p].needs) fits[m++] = (u8)p;
    }
    const u32 p = fits[random(m)]; /* Glass, at least: it needs only a large monster or points */
    leaves_out = jackpots[p - FIRST_JACKPOT].leaves_out;
    offer[OFFERS - 1] = draw_jackpot(0, p);
    drawn_mask = 1u << (OFFERS - 1);
    rare = 1;
  }
  /* The curses that fit the hunter, beside the jackpot. */
  kinds |= curse_kinds(hunter, OFFERS);
  /* Three penalties from different groups that fit the quest, each with its reward. */
  u8 can[PENALTIES];
  u32 n = 0, used = 0, fit = 0, groups = 0;
  for (u32 p = 0; p < FIRST_JACKPOT; p++) {
    if (leaves_out & BIT(p)) continue;
    if ((penalty[p].needs & kinds) == penalty[p].needs) can[n++] = (u8)p, fit |= BIT(p);
  }
  for (u32 k = 0; k < OFFERS - rare; k++) {
    /* A penalty with nothing left to pay gives way to another; with none left, one no card has. */
    u32 p = 0;
    while (!n && p < WEARY && (!(fit & BIT(p)) || (groups & bars(p)))) p++;
    rf_offer o = {(u8)p, REWARDS, 0};
    roll_pieces();
    while (n && o.reward == REWARDS) {
      const u32 j = random(n);
      p = can[j];
      o = pick(k, p, &used);
      if (o.reward == REWARDS) can[j] = can[--n];
    }
    /* Every penalty left has nothing to pay (an empty pool): zenny, if again. */
    if (o.reward == REWARDS) o = (rf_offer){(u8)p, R_ZENNY, 0};
    offer[k] = o;
    if (is_curse(o.penalty)) draw_curse(o.penalty, hunter, k);
    drawn_mask |= (u8)(1u << k);
    groups |= bars(p);
    u32 m = 0;
    for (u32 j = 0; j < n; j++) {
      if (!(bars(can[j]) & bars(p)) && curse_allows(can[j], hunter, OFFERS)) can[m++] = can[j];
    }
    n = m;
  }
}

/* The zenny and draws the other offers pay (pick()'s `used`), and their groups and jackpot. */
static u32 others(u32 k, u32 *groups, u32 *leaves_out, u32 *jack) {
  u32 used = 0;
  *groups = *leaves_out = *jack = 0;
  for (u32 j = 0; j < OFFERS; j++) {
    if (j == k || !((drawn_mask >> j) & 1)) continue;
    const rf_offer *o = &offer[j];
    if (o->reward == R_ZENNY || o->reward == R_DRAWS) used |= 1u << o->reward;
    *groups |= bars(o->penalty);
    if (o->reward == R_JACKPOT) {
      *jack = 1;
      *leaves_out |= jackpots[o->penalty - FIRST_JACKPOT].leaves_out;
    }
  }
  return used;
}

static int terms(u32 k);

/*
 * Second Look: offer k drawn again, another penalty from a group
 * no other offer has and its reward; where no other penalty fits (a gunner's
 * gathering quest has three in all), its own with another reward. With
 * Gambler's Eye, at the window's jackpot odds (and no jackpot in it yet), a
 * jackpot that fits the quest and the other offers. Untaken. Returns 0,
 * leaving it, when nothing fits.
 */
static int redraw(u32 k) {
  const rf_offer old = offer[k];
  u32 groups, leaves_out, jack;
  u32 used = others(k, &groups, &leaves_out, &jack);
  drawn_mask &= (u8) ~(1u << k);
  if (HAS(RF_PACT_GAMBLER) && !jack && (kinds & NEEDS_LARGE) && !random(jackpot_odds())) {
    u8 fits[JACKPOTS];
    u32 m = 0;
    for (u32 p = FIRST_JACKPOT; p < PENALTIES; p++) {
      if (p == old.penalty || (penalty[p].needs & kinds) != penalty[p].needs) continue;
      u32 clash = 0;
      for (u32 j = 0; j < OFFERS; j++) {
        if (j != k && ((drawn_mask >> j) & 1)) clash |= jackpots[p - FIRST_JACKPOT].leaves_out & BIT(offer[j].penalty);
        /* A curse of Recovery Speed means nothing beside Glass or Bleeding. */
        if (j != k && ((drawn_mask >> j) & 1) && is_curse(offer[j].penalty) && curse != NO_CURSE &&
            curses[curse].skill == RECOVERY_DOWN && (p == GLASS || p == BLEEDING))
          clash = 1;
      }
      if (!clash) fits[m++] = (u8)p;
    }
    if (m) {
      offer[k] = draw_jackpot(k, fits[random(m)]);
      drawn_mask |= (u8)(1u << k);
      taken &= (u8) ~(1u << k);
      return 1;
    }
  }
  u8 can[PENALTIES];
  u32 n = 0;
  u8 *hunter = quest_seen ? *(u8 **)(quest_seen + HUD_HUNTER) : 0;
  for (u32 p = 0; p < FIRST_JACKPOT; p++) {
    if (p == old.penalty || (leaves_out & BIT(p)) || (groups & bars(p))) continue;
    if ((penalty[p].needs & kinds) == penalty[p].needs && curse_allows(p, hunter, k)) can[n++] = (u8)p;
  }
  roll_pieces();
  while (n) {
    const u32 j = random(n);
    const rf_offer o = pick(k, can[j], &used);
    if (o.reward != REWARDS) {
      if (is_curse(o.penalty)) draw_curse(o.penalty, hunter, k); /* one fits: curse_allows */
      offer[k] = o;
      drawn_mask |= (u8)(1u << k);
      taken &= (u8) ~(1u << k);
      return 1;
    }
    can[j] = can[--n];
  }
  drawn_mask |= (u8)(1u << k);
  if (!terms(k)) return 0;
  taken &= (u8) ~(1u << k);
  return 1;
}

/*
 * Your Terms: offer k pays the next kind of reward it could (zenny, more
 * quest rewards, an item, round again), drawn fresh; the penalty stays.
 * Never a piece, which only comes at its odds, and not a jackpot's. Returns
 * 0 when nothing else fits.
 */
static int terms(u32 k) {
  if (offer[k].reward >= R_JACKPOT) return 0;
  u32 groups, leaves_out, jack;
  const u32 used = others(k, &groups, &leaves_out, &jack);
  roll_pieces();
  afresh = 1;
  for (u32 i = 1; i <= R_JACKPOT && afresh; i++) {
    const u32 kind = (offer[k].reward + i) % R_JACKPOT;
    if (kind == R_EQUIPMENT) continue;
    const rf_offer o = pay_as(k, offer[k].penalty, kind, used);
    /* Its own kind last: another item, if there is one; zenny and draws would be the same again. */
    if (o.reward != REWARDS && (o.reward != offer[k].reward || o.reward == R_ITEM)) {
      offer[k] = o;
      afresh = 0;
    }
  }
  const int changed = !afresh;
  afresh = 0;
  return changed;
}

/* n times (100 + percent) / 100, rounded up. */
static u32 more(u32 n, u32 percent) { return (n * (100 + percent) + 99) / 100; }

/*
 * The quest's goals, which the game copies from the file's (header +0x6C,
 * the delivery's target at +0x70) into the quest object when the quest
 * starts: two of { u32 flags, u16 id, s16 count }, at quest +0x728 with
 * what's left of each, and at +0x738 as set. Every frame (EU 0x0886E36C,
 * FUC 0x0886E364) a delivery's left is worked out again as its count as set
 * less what's been delivered, and the goal is met at 0; the quest's
 * progress shows both. So the count as set is what a delivery asks for.
 */
#define GOALS 2
#define GOAL_DELIVERY 0x12 /* in use (0x10), and a delivery (2) */
#define S_GOAL 4 /* the goal line's offset in a StringPTRs block */

/*
 * The goal lines with the new number, which each language's block is
 * pointed at (the sum wraps, as for the details); blocks with the same line
 * share one.
 */
static char goals[320]; /* EU's largest delivery takes 279 bytes in all */
static u32 goals_at;

/* n's digits into `out` (at most `room`), ASCII or full width (UTF-8 EF BC 90+d); their length, 0 if they don't fit. */
static u32 put_digits(char *out, u32 room, u32 n, int wide) {
  char d[10];
  u32 k = 0, len = 0;
  do d[k++] = (char)(n % 10);
  while (n /= 10);
  if (k * (wide ? 3 : 1) > room) return 0;
  while (k--) {
    if (wide) out[len++] = (char)0xef, out[len++] = (char)0xbc, out[len++] = (char)(0x90 + d[k]);
    else out[len++] = (char)('0' + d[k]);
  }
  return len;
}

/* A digit at s: 1 for ASCII, 3 for full width, else 0. */
static u32 digit_at(const u8 *s, int wide) {
  if (!wide) return s[0] >= '0' && s[0] <= '9';
  return s[0] == 0xef && s[1] == 0xbc && s[2] >= 0x90 && s[2] <= 0x99 ? 3 : 0;
}

/*
 * `line` into `goals` with its first number that reads `was` written as
 * `now`, in the same digits; its address, or 0 where it has no such number
 * or there's no room.
 */
static char *renumber(const u8 *line, u32 was, u32 now) {
  const u32 start = goals_at;
  if (start >= sizeof goals - 1) return 0; /* full */
  u32 out = start, found = 0, i = 0;
  while (line[i] && i < 160) {
    int wide = line[i] == 0xef;
    u32 step = digit_at(line + i, wide), j = i, n = 0;
    while (step && j < 160) {
      n = n * 10 + (wide ? line[j + 2] - 0x90 : line[j] - '0');
      j += step;
      step = digit_at(line + j, wide);
    }
    if (j > i && n == was && !found) {
      const u32 len = put_digits(goals + out, sizeof goals - 1 - out, now, wide);
      if (!len) return 0;
      out += len, i = j, found = 1;
      continue;
    }
    if (j == i) j = i + 1;
    for (; i < j; i++) {
      if (out >= sizeof goals - 1) return 0;
      goals[out++] = (char)line[i];
    }
  }
  if (!found || line[i]) return 0; /* no such number, or a line too long to copy whole */
  goals[out++] = 0;
  goals_at = out;
  return goals + start;
}

static int same_line(const u8 *a, const u8 *b) {
  for (u32 k = 0; k < 160; k++) {
    if (a[k] != b[k]) return 0;
    if (!a[k]) return 1;
  }
  return 0;
}

/* Each language's goal line says the new number. */
static void goal_lines(u8 *header, u32 was, u32 now) {
  const u32 table = *(u32 *)(header + H_STRINGS);
  if (!in_file(table) || (table & 3)) return;
  const u8 *from[LANGUAGES];
  char *to[LANGUAGES];
  goals_at = 0;
  for (u32 lang = 0; lang < LANGUAGES; lang++) {
    from[lang] = 0;
    const u32 block = *(u32 *)(header + table + lang * 4);
    if (!in_file(block) || (block & 3)) continue;
    const u32 at = *(u32 *)(header + block + S_GOAL);
    if (!in_file(at)) continue;
    const u8 *line = header + at;
    char *made = 0;
    for (u32 k = 0; k < lang && !made; k++) {
      if (from[k] && same_line(from[k], line)) made = to[k];
    }
    if (!made) made = renumber(line, was, now);
    if (!made) continue;
    from[lang] = line, to[lang] = made;
    *(u32 *)(header + block + S_GOAL) = (u32)made - (u32)header;
  }
}

/* The delivery asks for more: its target, in the file and the quest's goals, and its goal line. */
static void deliver_more(u8 *q, u8 *header, u32 percent) {
  u16 *num = (u16 *)(header + H_TARGET_NUM);
  const u32 item = *(u16 *)(header + H_TARGET_ID), was = *num;
  u32 raised = 0;
  for (u32 k = 0; k < GOALS; k++) {
    u8 *set = q + Q_GOALS_SET + k * 8;
    if ((*(u32 *)set & GOAL_DELIVERY) != GOAL_DELIVERY || *(u16 *)(set + 4) != item) continue;
    s16 *target = (s16 *)(set + 6), *left = (s16 *)(q + Q_GOALS_LEFT + k * 8 + 6);
    if (*target <= 0) continue;
    const s16 extra = (s16)(more((u32)*target, percent) - (u32)*target);
    *target = (s16)(*target + extra);
    *left = (s16)(*left + extra);
    raised++;
  }
  /* The file and its text say so only where the game asks for more. */
  if (!raised) return;
  *num = (u16)more(was, percent);
  goal_lines(header, was, *num);
}

/*
 * Text: a small string builder. `line` is printed with the game's "%s"
 * (~Cnn colours, ~Bnn button icons); `listed` is the sealed pact, for the
 * quest's text.
 */
static char line[96];
static u32 at;
static void put(const char *s) {
  while (*s && at < sizeof line - 1) line[at++] = *s++;
  line[at] = 0;
}
/* The `n`th of the strings at `offset` in the pool. */
static const char *pool_string(u32 offset, u32 n) {
  const char *s = (const char *)rf_pact_pool + offset;
  while (n) n -= !*s++;
  return s;
}
/* A pool entry's name, its bytes from 0x80 written out from the dictionary. */
static void put_name(const rf_entry *e) {
  for (const u8 *s = (const u8 *)pool_string(pool_head()->names, e->name); *s; s++) {
    const char one[2] = {(char)*s, 0};
    put(*s & 0x80 ? pool_string(pool_head()->dictionary, *s & 0x7f) : one);
  }
}
static void put_number(u32 n) {
  char digits[10];
  int k = 0;
  do digits[k++] = (char)('0' + n % 10);
  while ((n /= 10) && k < 10);
  while (k && at < sizeof line - 1) line[at++] = digits[--k];
  line[at] = 0;
}

/* A penalty's name: Quota's with its number. */
static void put_penalty(u32 p) {
  if (is_curse(p) && curse != NO_CURSE) {
    put("Cursed: ");
    put(curses[curse].name);
    return;
  }
  if (p != QUOTA) {
    put(penalty_name(p));
    return;
  }
  put("Quota: ");
  put_number(quota);
  put(" gathers, or no pay");
}

/* `n` of an item, no more than its share of what the recipes need (pactPool's demand), nor less than its entry's own. */
static u32 within_share(u32 n, const rf_entry *e) {
  const u32 most = e->extra;
  return !most || n <= most ? n : most > e->amount ? most : e->amount;
}
/* How many of its item a jackpot gives. */
static u32 jackpot_amount(const rf_offer *o, const rf_entry *e) {
  const u32 n = within_share(e->amount * jackpots[o->penalty - FIRST_JACKPOT].amount, e) + HAS(RF_PACT_HAUL);
  return n > STACK ? STACK : n;
}
/*
 * How many of its item an item pact gives: twice with Master's Due on a hard
 * pact, and twice where the quest had none of its grade and it's the grade
 * below's (items_of); one more with Heavy Haul.
 */
static u32 item_amount(const rf_offer *o, const rf_entry *e) {
  u32 n = e->amount * twice(o->penalty);
  if (o->value < span(band, grade(o->penalty) - 1)->first) n *= 2;
  n = within_share(n, e) + HAS(RF_PACT_HAUL);
  return n > STACK ? STACK : n;
}

/*
 * The damage a part's break takes: its flinches, each the counter's worth
 * (refills can be bigger, which BREAK_HP_SHARE allows for). 0 if unknown.
 */
static u32 break_damage(const u8 *m, const u8 *b) {
  const u32 parts = *(const u16 *)(b + 4), all = b[3];
  u32 need = 0;
  for (u32 p = 0; p < PARTS; p++) {
    if (!((parts >> p) & 1)) continue;
    const s32 c = *(const s16 *)(m + PART_COUNTER + p * 8);
    if (c <= 0) {
      if (all) return 0;
      continue;
    }
    const u32 d = (u32)c * b[2];
    if (all) need += d;
    else if (!need || d < need) need = d;
  }
  return need;
}

/*
 * Break: on a hunt of one monster with a goal to spare, one of its parts at
 * random, of those its health leaves ample room for as it spawned. Sets the
 * part, the health taken off and the penalty's name; 0 if there's none.
 */
static int find_break(u8 *q) {
  const u32 flags = *(u32 *)(q + Q_GOALS_LEFT);
  if ((flags & (GOAL_USED | 3)) != (GOAL_USED | GOAL_HUNT) || *(s16 *)(q + Q_GOALS_LEFT + 6) != 1) return 0;
  if (*(u32 *)(q + Q_GOALS_LEFT + 8) || q[Q_GOAL_COUNT] != 1) return 0;
  const u32 em = *(u16 *)(q + Q_GOALS_LEFT + 4);
  u8 *manager = *rf_monsters;
  if (!valid(manager)) return 0;
  const u8 *m = 0;
  for (u32 s = 0; s < HUNT_SLOTS && !m; s++) {
    const u8 *e = *(u8 **)(manager + MANAGER_SLOTS + s * 4);
    if (valid(e) && (e[4] & 1) && e[EM_ID] == em && *(const s16 *)(e + HP) > 0) m = e;
  }
  if (!m || rf_monster_is_siege(m)) return 0;
  const u32 hp = (u32) * (const s16 *)(m + HP_MAX);
  const u8 *pick = 0;
  u32 found = 0, less = 0;
  for (const u8 *b = rf_pact_breaks; b[0]; b += 8) {
    if (b[0] != em) continue;
    const u32 need = break_damage(m, b);
    if (!need || need * BREAK_HP_SHARE > hp || random(++found)) continue;
    pick = b;
    const u32 floor = (need * BREAK_HP_SHARE * 100 + hp - 1) / hp; /* percent of health it must keep */
    less = 100 - floor < BREAK_LESS ? 100 - floor : BREAK_LESS;
  }
  if (!pick) return 0;
  break_em = (u8)em;
  break_bit = pick[1];
  break_less = (u8)less;
  at = 0;
  put("Break ");
  put((const char *)rf_pact_breaks + *(const u16 *)(pick + 6));
  put(" or fail");
  if (less) {
    put(", -");
    put_number(less);
    put("% HP");
  }
  u32 n = 0;
  while (n < at && n < sizeof break_name - 1) break_name[n] = line[n], n++;
  break_name[n] = 0;
  at = 0;
  line[0] = 0;
  return 1;
}

static const char *penalty_name(u32 p) { return p == BREAK ? break_name : penalty[p].name; }

static void put_reward(u8 *q, const rf_offer *o) {
  switch (o->reward) {
  case R_ZENNY:
    put("Zenny +");
    put_number(bonus(q, o));
    put("z");
    break;
  case R_DRAWS:
    put("Quest rewards +");
    put_number(o->value);
    break;
  case R_JACKPOT:
    if (o->value != NO_ITEM) {
      const rf_entry e_at = entry(o->value), *e = &e_at;
      put_name(e);
      put(" x");
      put_number(jackpot_amount(o, e));
      put(" +");
    } else {
      put("Zenny +");
    }
    put_number(bonus(q, o));
    put("z");
    break;
  default: {
    const rf_entry e_at = entry(o->value), *e = &e_at;
    put_name(e);
    if (e->type == ITEM) {
      put(" x");
      put_number(item_amount(o, e));
    }
  }
  }
}

/* A symbol the game's font has (packages/randomfu/src/hints/style.ts). */
#define STAR "\xe2\x98\x85" /* ★ */

static char listed[OFFERS * 2 * sizeof line];
static u32 listed_at;
static void list_line(void) {
  for (u32 k = 0; k < at && listed_at < sizeof listed - 1; k++) listed[listed_at++] = line[k];
  if (listed_at < sizeof listed - 1) listed[listed_at++] = '\n';
  listed[listed_at] = 0;
  at = 0;
}

/*
 * The offer, as lines of `listed`: its penalty, then its reward after a
 * star (the window draws its icon there; text can't).
 * Before seal() pays it: bonus() reads what the quest pays.
 */
static void list_offer(u8 *q, const rf_offer *o) {
  put_penalty(o->penalty);
  list_line();
  put(STAR " ");
  put_reward(q, o);
  list_line();
}

/*
 * The quest's details (page 4 of its info, "Quest Details:", about seven
 * lines) list the sealed pact in place of the description, in every
 * language: the quest's text is its file's, which the game reads by offset
 * from the file's start each time it shows it, so each block's details
 * offset is pointed at `listed` (the sum wraps). The fail conditions (page
 * 3) have one spare line, too few. The file is read again for the next
 * quest (seal() clears the loader's cache).
 */
static void list_in_text(u8 *header) {
  const u32 table = *(u32 *)(header + H_STRINGS);
  if (!in_file(table) || (table & 3) || !listed_at) return;
  listed[--listed_at] = 0; /* the last line's break */
  for (u32 lang = 0; lang < LANGUAGES; lang++) {
    const u32 block = *(u32 *)(header + table + lang * 4);
    if (in_file(block) && !(block & 3)) {
      *(u32 *)(header + block + S_DETAILS) = (u32)listed - (u32)header;
    }
  }
}

/* One pouch slot into the item box: onto stacks of it first, then a free slot; what doesn't fit stays. */
static void stash(u16 *slot) {
  u16 *box = (u16 *)(save + SAVE_BOX);
  for (u32 pass = 0; pass < 2; pass++) {
    for (u32 s = 0; s < BOX_SLOTS && slot[1]; s++) {
      u16 *b = box + s * 2;
      if (pass == 0 ? b[0] != slot[0] || b[1] >= STACK : b[0] != 0) continue;
      if (!b[0]) b[1] = 0;
      b[0] = slot[0];
      const u32 n = STACK - b[1] < slot[1] ? STACK - b[1] : slot[1];
      b[1] = (u16)(b[1] + n);
      slot[1] = (u16)(slot[1] - n);
    }
  }
  if (!slot[1]) slot[0] = 0;
}

/*
 * Lost pouch: everything in it goes to the item box, as if left at home,
 * from the save's pouch, the hunter's copy, which the game uses in the
 * quest, and the HUD's, where it holds the same; what doesn't fit stays in
 * all three. Only where the hunter's copy is found (new_quest).
 */
static void lose_pouch(u8 *q, u8 *hunter) {
  u16 *live = live_pouch(hunter); /* there: seal() checked */
  /* The HUD's copy is found only on EU: trusted where enough slots match that it isn't chance. */
  u16 *bar = (u16 *)(q + HUD_POUCH);
  if (pouch_items() < BAR_MATCH || !same_pouch(bar)) bar = 0;
  u16 *pouch = (u16 *)(save + SAVE_POUCH);
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) {
    if (!pouch[k] || !pouch[k + 1]) pouch[k] = pouch[k + 1] = 0;
    else stash(pouch + k);
    live[k] = pouch[k], live[k + 1] = pouch[k + 1];
    if (bar) bar[k] = pouch[k], bar[k + 1] = pouch[k + 1];
  }
}

/* How many of `item` the pouch `p` holds. */
static u32 held_in(const u16 *p, u32 item) {
  u32 n = 0;
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) n += p[k] == item ? p[k + 1] : 0;
  return n;
}

#define TALLY_FRAMES 90
static void toast(u32 kind, u32 item, u32 frames) {
  const int tally = kind == TOAST_COUNT || kind == TOAST_MET;
  /* The tally waits for a drop to have shown; a drop puts off one showing. */
  if (tally && toast_frames && toast_kind == TOAST_DROPPED) {
    tally_due = (u8)kind;
    return;
  }
  if (!tally && toast_frames && (toast_kind == TOAST_COUNT || toast_kind == TOAST_MET)) tally_due = toast_kind;
  toast_kind = (u8)kind;
  toast_item = (u16)item;
  toast_frames = (u8)frames;
}

/*
 * Dry: Potions of every kind, Herbal Medicine, Lifepowder, Health Flute, Herbs,
 * and First-Aid Meds can't be used. They stay where they are: the game's item
 * use asks for the slot in hand (item_use's `pouch_slot` call, hook 8), and
 * is answered with an empty one, so it refuses as it does an empty slot, and
 * the blob puts a notice up. Every icon of one is crossed out (rf_hook12).
 */
static const u16 healing[] = {7, 8, 30, 31, 32, 37, 157, 163, 864, 870};
static int is_healing(u32 item) {
  for (u32 k = 0; k < sizeof healing / sizeof healing[0]; k++) {
    if (healing[k] == item) return 1;
  }
  return 0;
}
static u16 dry_empty[2]; /* the empty slot the refused item is answered with */
#define HUNTER_HEALTH 0x2e4 /* s16 */
/*
 * Entry hook on the hunter's health change (EU 0x088D6594, `add_health(hunter,
 * delta)`; `r` is the routine's saved registers, which it is run with again):
 * under Dry no positive change lands on the hunter, so neither does a Hunting
 * Horn's song, a Comrade's heal or another hunter's Health Flute. A hunter at
 * 0 health (a faint's own refill) and every loss are the game's.
 */
void rf_hook13(u32 *r) {
  if (!dry || !dry_hunter || r[0] != (u32)dry_hunter || (s16)r[1] <= 0) return;
  if (*(s16 *)(dry_hunter + HUNTER_HEALTH) <= 0) return;
  r[1] = 0;
  toast(TOAST_DRY, 7, 60);
}
/* Hook 8: item_use's look at the slot in hand. */
static void dry_call(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || !dry || !save || m->site != (u32)rf_pact_dry_site) return;
  const u32 slot = m->args[1] & 0xffff;
  const u16 *pouch = (const u16 *)(save + SAVE_POUCH) + (slot < POUCH_SLOTS ? slot : 0) * 2;
  if (!pouch[1] || !is_healing(pouch[0])) return;
  dry_empty[0] = pouch[0];
  dry_empty[1] = 0;
  m->result = (s32)(u32)dry_empty;
  m->handled = 1;
  toast(TOAST_DRY, pouch[0], 60);
}

/* Whether the pouch, or the quest's supply box, has a healing item (Dry's cost). */
static int has_healing(u8 *header) {
  const u16 *pouch = (const u16 *)(save + SAVE_POUCH);
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) {
    if (pouch[k + 1] && is_healing(pouch[k])) return 1;
  }
  u16 *sup = supplies(header);
  for (u32 k = 0; sup && k < MAX_SUPPLIES && sup[0]; k++, sup += 2) {
    if (is_healing(sup[0])) return 1;
  }
  return 0;
}

/*
 * One of the pouch's slot `s` gone: from the save's pouch, the hunter's
 * copy where it holds the same item, and the item bar's where it holds the
 * same slot (as lose_pouch).
 */
static void take_one(u8 *q, u8 *hunter, u32 s) {
  u16 *pouch = (u16 *)(save + SAVE_POUCH) + s * 2, *bar = (u16 *)(q + HUD_POUCH) + s * 2;
  u16 *live = hunter ? (u16 *)(hunter + HUNTER_POUCH) + s * 2 : 0;
  const u16 item = pouch[0], n = pouch[1];
  if (!item || !n) return;
  u16 *copies[3] = {pouch, live, bar[0] == item && bar[1] == n ? bar : 0};
  for (u32 c = 0; c < 3; c++) {
    u16 *at = copies[c];
    if (!at || at[0] != item || !at[1]) continue;
    if (!--at[1]) at[0] = 0;
  }
}

/* How many points' counts went down since last frame: a gather each (a refill, going up, isn't). */
static u32 see_points(void) {
  u32 took = 0;
  for (u32 k = 0; k < points; k++) {
    const u16 left = *(u16 *)(point[k] + NODE_COUNT);
    const u8 now = (u8)(left < NODE_ENDLESS ? left : NODE_ENDLESS);
    took += now < counts_seen[k];
    counts_seen[k] = now;
  }
  return took;
}

/*
 * Quota: a gather is a point's count going down, by one or (a mining or bug
 * point that runs dry, which the game empties at once) more.
 */
static void count_gathers(u32 took) {
  const u32 before = gathers;
  gathers = (u16)(gathers + took);
  if (gathers == before) return;
  if (before < quota && gathers >= quota) toast(TOAST_MET, 0, NOTICE_FRAMES);
  else if (gathers < quota) toast(TOAST_COUNT, 0, TALLY_FRAMES);
}

/*
 * The quest ended (completed, or time over), short of the quota: no pay.
 * Neither the quest's zenny nor any pact's reward, and no marks.
 */
static void judge_quota(u8 *q) {
  quota_judged = 1;
  if (gathers >= quota) return;
  *(s32 *)(q + Q_REWARD) = 0;
  *(s32 *)(q + Q_PENALTY) = 0;
  paying = 0;
  sealed = 0;
  jackpot_lost = 1;
  toast(TOAST_MISSED, 0, 0xff);
}

/*
 * Butterfingers: a hit (health down FUMBLE_HIT or more in a frame) drops a
 * find: the delivery's item where there's more of it than at the seal, else
 * one of the others gathered here that there's more of.
 */
static void fumbles(u8 *q, u8 *hunter) {
  const s16 hp = *(s16 *)(hunter + HP);
  if (fumble_wait) fumble_wait--;
  const int hit = hp_seen >= 0 && hp_seen - hp >= FUMBLE_HIT;
  hp_seen = hp;
  if (!hit || fumble_wait) return;
  u8 *header = header_of(q);
  const u32 target = header ? *(u16 *)(header + H_TARGET_ID) : 0;
  const u16 *pouch = (const u16 *)(save + SAVE_POUCH);
  u32 pick = POUCH_SLOTS, n = 0;
  for (u32 k = 0; k < POUCH_SLOTS; k++) {
    const u32 item = pouch[k * 2];
    if (!item || !pouch[k * 2 + 1] || !is_gathered(item)) continue;
    if (held_in(pouch, item) <= held_in(sealed_pouch, item)) continue;
    if (item == target) {
      pick = k;
      break;
    }
    if (!random(++n)) pick = k;
  }
  if (pick == POUCH_SLOTS) return;
  fumble_wait = FUMBLE_WAIT;
  toast(TOAST_DROPPED, pouch[pick * 2], 60);
  take_one(q, hunter, pick);
}

static void watch_items(u8 *q, u8 *hunter);

/* The gathering pacts and the item pacts, every quest frame once the others have had their say (Glass's and Frail's caps). */
static void keep_gathering(u8 *q) {
  u8 *hunter = *(u8 **)(q + HUD_HUNTER);
  if (!valid(hunter)) hunter = 0;
  const int under_way = !q[Q_STATE];
  const u32 took = under_way ? see_points() : 0;
  if (quota_on && under_way) count_gathers(took);
  if (quota_on && !under_way && !quota_judged) judge_quota(q);
  if (!save || !hunter || !under_way) return;
  if (fumble) fumbles(q, hunter);
  if (no_flash || no_traps) watch_items(q, hunter);
}

/* Sharpness held at the top of the colour under `below` (Dull and Broken blade). */
static void cap_edge(u8 *hunter, u32 below) {
  if (!blade(hunter) || !below) return;
  edge_cap = top_below(hunter, below);
  edge_capped = 1;
}

/*
 * The gunner pacts. A bowgun's shots are items in the pouch (SHOT_ITEM on),
 * read from the hunter's copy of it (HUNTER_POUCH), and its clip is the
 * hunter's CLIP, which the game sets from the weapon's shot table whenever
 * the shot changes or the gun reloads.
 */

/* The HUD's copy of the pouch where it holds what the save's does (Lost pouch's rule), else 0. */
static u16 *bar_copy(u8 *q) {
  u16 *bar = (u16 *)(q + HUD_POUCH);
  return pouch_items() >= BAR_MATCH && same_pouch(bar) ? bar : 0;
}

/*
 * Light pack: each stack of shots keeps its upper half; the lower half goes
 * to the item box (what the box has no room for stays). The save's pouch,
 * the hunter's copy and the HUD's all hold the result.
 */
static void light_pack(u8 *q, u8 *hunter) {
  u16 *live = live_pouch(hunter); /* there: seal() checked */
  u16 *bar = bar_copy(q);
  u16 *pouch = (u16 *)(save + SAVE_POUCH);
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) {
    if (!is_shot(pouch[k]) || pouch[k + 1] < 2) continue;
    const u16 half = (u16)(pouch[k + 1] / 2);
    u16 away[2] = {pouch[k], half};
    stash(away);
    pouch[k + 1] = (u16)(pouch[k + 1] - (half - away[1]));
    live[k] = pouch[k], live[k + 1] = pouch[k + 1];
    if (bar) bar[k] = pouch[k], bar[k + 1] = pouch[k + 1];
  }
}

/* The pouch `p`'s Crag and Clust S, gone. */
static void drop_spread(u16 *p) {
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) {
    if (is_crag_clust(p[k])) p[k] = p[k + 1] = 0;
  }
}

/* No rapid fire, Crag or Clust: the weapon's rapid fire off, and those shots to the item box. */
static void no_shots_seal(u8 *q, u8 *hunter) {
  u16 *live = live_pouch(hunter);
  u16 *bar = bar_copy(q);
  shots_bar = bar != 0;
  u16 *pouch = (u16 *)(save + SAVE_POUCH);
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) {
    if (!is_crag_clust(pouch[k])) continue;
    if (pouch[k + 1]) stash(pouch + k);
    else pouch[k] = 0;
    live[k] = pouch[k], live[k + 1] = pouch[k + 1];
    if (bar) bar[k] = pouch[k], bar[k + 1] = pouch[k + 1];
  }
  u32 *flags = rapid_at ? 0 : rapid_flags(hunter);
  if (flags) {
    rapid_at = flags;
    rapid_was = *flags;
    *flags = 0;
  }
  no_shots = 1;
}

/* Each frame: what's picked up or handed out is gone, and so is a loaded Crag or Clust S. */
static void no_shots_frame(u8 *q, u8 *hunter) {
  if (!bowgun(hunter)) return;
  drop_spread((u16 *)(save + SAVE_POUCH));
  drop_spread((u16 *)(hunter + HUNTER_POUCH));
  if (shots_bar) drop_spread((u16 *)(q + HUD_POUCH));
  if (hunter[SHOT] >= CRAG_FIRST && hunter[SHOT] <= CLUST_LAST) {
    hunter[LOADED] = 0;
    *(s16 *)(hunter + RESERVE) = 0;
  }
}

/*
 * Jammed: the clip one shot short, down to one. The game sets the clip when
 * the shot changes and at a reload, so a value other than the one set here
 * is the game's, and loses a shot in its turn.
 */
static void jam_frame(u8 *hunter) {
  if (!bowgun(hunter)) return;
  if (hunter[CLIP] != jam_clip) {
    jam_clip = hunter[CLIP] > 1 ? (u8)(hunter[CLIP] - 1) : 1;
    hunter[CLIP] = jam_clip;
  }
  if (hunter[LOADED] > hunter[CLIP]) hunter[LOADED] = hunter[CLIP];
}

/* A blade pact's penalty, on a hunter that can be read. */
static void blade_penalty(u8 *hunter, u32 p) {
  if (!blade(hunter)) return;
  if (p == DULL) cap_edge(hunter, colour(hunter, *(s16 *)(hunter + SHARPNESS_MAX)));
  if (p == BROKEN) cap_edge(hunter, 1); /* red */
  if (p == BRITTLE) {
    brittle = 1;
    edge_seen = *(s16 *)(hunter + SHARPNESS);
  }
}

/* a * b / c, without the product passing 32 bits (the ratio keeps to within a part in 2^16). */
static u32 scale(u32 a, u32 b, u32 c) {
  while (b && a > 0xFFFFFFFFu / b) {
    a >>= 1;
    c >>= 1;
  }
  return c ? a * b / c : 0;
}

static void seal(u8 *q) {
  state = SEALED;
  if (!taken) return; /* no pact: nothing changes */
  u8 *header = header_of(q);
  u8 *hunter = *(u8 **)(q + HUD_HUNTER);
  if (!valid(hunter)) hunter = 0;
  u32 zenny = 0, draws = 0, one_cart = 0, stock = 0;
  at = listed_at = 0;
  for (u32 k = 0; k < OFFERS; k++) {
    if (!(taken & (1u << k))) continue;
    /*
     * A blade pact on a hunter without a blade: neither its penalty nor its
     * reward. One the hunter can't be read for yet (it was a blade when
     * offered) holds, and its penalty waits for the hunter (keep).
     */
    if ((penalty[offer[k].penalty].needs & NEEDS_BLADE) && hunter && !blade(hunter)) continue;
    /* Nor Lost pouch's, where the pouch the game uses isn't the one that was offered for. */
    if (offer[k].penalty == LOST_POUCH && !live_pouch(hunter)) continue;
    /* The gunner pacts on a hunter who isn't a bowgunner: neither. Light pack and No rapid fire need the hunter's pouch. */
    if (offer[k].penalty == LIGHT_PACK || offer[k].penalty == JAMMED || offer[k].penalty == NO_SHOTS) {
      if (hunter && !bowgun(hunter)) continue;
      if (offer[k].penalty != JAMMED && !live_pouch(hunter)) continue;
    }
    /* Nor Break's, where the goal it would take is no longer free. */
    if (offer[k].penalty == BREAK && *(u32 *)(q + Q_GOALS_LEFT + 8)) continue;
    /* Nor a curse that names no skill. */
    if (is_curse(offer[k].penalty) && curse == NO_CURSE) continue;
    sealed |= (u8)(1u << k);
    list_offer(q, &offer[k]);
    switch (offer[k].penalty) {
    case ATK_UP: atk_up = 30; break;
    case ATK_UP2: atk_up = 60; break;
    case ATK_UP3: atk_up = 100; break;
    case HALF_TIME: *(s32 *)(q + Q_TIME) /= 2; break;
    case ONE_CART: one_cart = 1; break;
    case NO_SUPPLIES: strip_supplies(header); break;
    case DELIVER_MORE:
      if (header) deliver_more(q, header, 50);
      break;
    case DELIVER_DOUBLE:
      if (header) deliver_more(q, header, 100);
      break;
    case FRAIL: frail = 1; break;
    case HUNTED: hunted = 1; break;
    case UNSEEN: unseen = 1; break;
    case FRENZY: frenzy_needs = 50; frenzy_longer = 150; break;
    case FRENZY2: frenzy_needs = 25; frenzy_longer = 200; break;
    case BREAK:
      for (u32 g = Q_GOALS_LEFT; g <= Q_GOALS_SET; g += Q_GOALS_SET - Q_GOALS_LEFT) {
        *(u32 *)(q + g + 8) = GOAL_USED | GOAL_BREAK;
        *(u16 *)(q + g + 12) = break_em;
        *(s16 *)(q + g + 14) = break_bit;
      }
      q[Q_GOAL_COUNT] = 2;
      breaking = 1;
      break;
    case QUOTA:
      quota_on = 1;
      toast(TOAST_COUNT, 0, 120);
      break;
    case FUMBLE: fumble = 1; break;
    case DRY:
      dry = 1;
      break;
    case NO_FLASH: no_flash = 1; break;
    case NO_TRAPS: no_traps = 1; break;
    case NO_COMBINE: no_combine = 1; break;
    case LIGHT_PACK: light_pack(q, hunter); break;
    case JAMMED: jammed = 1; break;
    case NO_SHOTS: no_shots_seal(q, hunter); break;
    case SOLO: bench(); break;
    case CURSE:
    case CURSE2: cursed = curse != NO_CURSE ? curses[curse].skill : 0; break;
    case GLASS: one_cart = 1; break;
    case EXHAUSTED: {
      if (!hunter) break;
      s16 a = *(s16 *)(hunter + STAMINA), b = *(s16 *)(hunter + STAMINA_MAX);
      weary = (s16)((a > b ? a : b) / 4);
      break;
    }
    case LOST_POUCH:
      lose_pouch(q, hunter);
      if (header && capture_goal(header)) stock = 1;
      break;
    case CAPTURE_ONLY: stock = 1; break;
    case DULL:
    case BROKEN:
    case BRITTLE:
      if (hunter) blade_penalty(hunter, offer[k].penalty);
      else blade_due |= BIT(offer[k].penalty - DULL);
      break;
    case WEARY: {
      if (!hunter) break;
      s16 a = *(s16 *)(hunter + STAMINA), b = *(s16 *)(hunter + STAMINA_MAX);
      weary = (s16)((a > b ? a : b) / 2);
      break;
    }
    }
    switch (offer[k].reward) {
    case R_ZENNY: zenny += bonus(q, &offer[k]); break;
    case R_DRAWS: draws += offer[k].value; break;
    case R_JACKPOT:
      jackpot = offer[k].penalty;
      jackpot_zenny = bonus(q, &offer[k]);
      zenny += jackpot_zenny;
      if (offer[k].value != NO_ITEM) paying |= (u8)(1u << k);
      break;
    default: paying |= (u8)(1u << k); break;
    }
  }
  /* After No supply box: a capture still has its traps. */
  if (stock && header) stock_capture(header);
  /*
   * The game pays the reward zenny only for a completed quest. A
   * faint costs the same share of the new reward as of the old.
   */
  const s32 reward = *(s32 *)(q + Q_REWARD);
  /* Six digits at most, with the jackpot's and another zenny pact's together. */
  if (reward >= 0 && (u32)reward + zenny > ZENNY_MAX) {
    zenny = (u32)reward < ZENNY_MAX ? ZENNY_MAX - (u32)reward : 0;
  }
  /* What a faint costs without the jackpot, for when it's lost. */
  if (jackpot_zenny > zenny) jackpot_zenny = zenny; /* the cap above took some of it */
  const s32 plain = reward + (s32)(zenny - jackpot_zenny);
  jackpot_base = plain;
  jackpot_penalty = one_cart ? plain : reward > 0 ? (s32)scale((u32) * (s32 *)(q + Q_PENALTY), (u32)plain, (u32)reward) : 0;
  if (zenny && reward > 0) {
    *(s32 *)(q + Q_PENALTY) = (s32)((u32) * (s32 *)(q + Q_PENALTY) * (reward + zenny) / reward);
  }
  *(s32 *)(q + Q_REWARD) = reward + (s32)zenny;
  reward_seen = *(s32 *)(q + Q_REWARD);
  if (one_cart) *(s32 *)(q + Q_PENALTY) = *(s32 *)(q + Q_REWARD);
  /* More draws from the main reward table (offered only where they fit). */
  u8 *main = draws ? rewards_main : 0;
  if (main) {
    const u32 n = main[TABLE_DRAWS] + draws;
    main[TABLE_DRAWS] = (u8)(n > MAX_DRAWS ? MAX_DRAWS : n);
  }
  jackpot_time = *(s32 *)(q + Q_TIME); /* after Half the time */
  /* What the gathering pacts measure from: the points' counts, the pouch (after Lost pouch). */
  see_points();
  if (save) {
    const u16 *pouch = (const u16 *)(save + SAVE_POUCH);
    for (u32 k = 0; k < POUCH_SLOTS * 2; k++) sealed_pouch[k] = pouch[k];
  }
  if (header) list_in_text(header);
  /* The quest file changed: have the loader read it again next time. */
  if (header || main) *(u16 *)(q + Q_LAST_FILE) = 0xffff;
}

/*
 * The quest was completed: its pacts are kept. Each adds its weight to the
 * marks the pact's Guild perks are gated by (perks-pact.c); a jackpot not
 * lost adds JACKPOT_MARKS and one to the jackpots kept.
 */
static void count_kept(void) {
  counted = 1;
  struct rf_save_data *d = rf_save_data();
  u32 marks = d->pact_marks, jackpots = d->pact_jackpots;
  for (u32 k = 0; k < OFFERS; k++) {
    if (!((sealed >> k) & 1)) continue;
    if (offer[k].reward != R_JACKPOT) marks += penalty[offer[k].penalty].weight;
    else if (!jackpot_lost) marks += JACKPOT_MARKS, jackpots++;
  }
  d->pact_marks = (u16)(marks > 0xffff ? 0xffff : marks);
  d->pact_jackpots = (u16)(jackpots > 0xffff ? 0xffff : jackpots);
}

/* The completed quest's rewards are in the box: add the pact's. */
static void rewards(u8 *arg) {
  (void)arg;
  if (state != SEALED) return;
  if (!counted) count_kept();
  if (!paying || !save) return;
  for (u32 k = 0; k < OFFERS; k++) {
    if (!(paying & (1u << k))) continue;
    const rf_entry e_at = entry(offer[k].value), *e = &e_at;
    if (e->type == ITEM) {
      u16 *box = (u16 *)(save + SAVE_REWARDS);
      for (u32 s = 0; s < REWARD_SLOTS; s++, box += 2) {
        if (box[0]) continue;
        box[0] = e->id;
        box[1] = (u16)(offer[k].reward == R_JACKPOT ? jackpot_amount(&offer[k], e) : item_amount(&offer[k], e));
        if (rf_reward_tag) rf_reward_tag(s, RF_REWARD_PACT);
        break;
      }
    } else {
      const u32 s = free_slot();
      if (s == NO_SLOT) continue;
      u8 *box = save + SAVE_EQUIPMENT + s * EQUIPMENT_SLOT;
      for (u32 b = 0; b < EQUIPMENT_SLOT; b++) box[b] = 0;
      box[0] = 1;
      box[1] = e->type;
      box[2] = (u8)e->id;
      box[3] = (u8)(e->id >> 8);
    }
  }
  paying = 0;
}

/*
 * The jackpot is lost: its item isn't paid and its zenny comes off the
 * reward. The faint's penalty falls back to what it is without the jackpot
 * (it was a third of the reward with it), and the reward is rebuilt from
 * what the quest paid without it, less one such penalty for each the game
 * has taken so far (the reward's drops), so a cart doesn't cost the
 * jackpot's share of it too.
 */
static void lose_jackpot(u8 *q) {
  if (!jackpot || jackpot_lost) return;
  jackpot_lost = 1;
  for (u32 k = 0; k < OFFERS; k++) {
    if (offer[k].reward == R_JACKPOT) paying &= (u8) ~(1u << k);
  }
  s32 left = jackpot_base;
  for (u32 n = 0; n < carts && left > 0; n++) left = left > jackpot_penalty ? left - jackpot_penalty : 0;
  *(s32 *)(q + Q_REWARD) = left;
  *(s32 *)(q + Q_PENALTY) = jackpot_penalty;
}

static void clamp(u8 *e, u32 field, s16 cap) {
  if (*(s16 *)(e + field) > cap) *(s16 *)(e + field) = cap;
}

/* The sealed pact, every quest frame. */
static void keep(u8 *q) {
  u8 *hunter = *(u8 **)(q + HUD_HUNTER);
  if (!valid(hunter)) return;
  dry_hunter = dry ? hunter : 0;
  if (frail) {
    clamp(hunter, HP_MAX, 50);
    clamp(hunter, HP, 50);
    clamp(hunter, HP_RED, 50);
  }
  if (jammed) jam_frame(hunter);
  if (no_shots && save && !q[Q_STATE]) no_shots_frame(q, hunter);
  if (weary) {
    clamp(hunter, STAMINA_MAX, weary);
    clamp(hunter, STAMINA, weary);
  }
  for (u32 p = 0; blade_due; p++) {
    if (blade_due & BIT(p)) blade_penalty(hunter, DULL + p);
    blade_due &= ~BIT(p);
  }
  /*
   * Brittle blade: what the hits took since last frame, taken again (a
   * whetstone's sharpening, and the cart's refill, aren't). Then the cap:
   * the bar ends at it, so a whetstone sharpens up to it and no further.
   */
  s16 *edge = (s16 *)(hunter + SHARPNESS);
  if (brittle && *edge < edge_seen) {
    const s32 v = 2 * *edge - edge_seen;
    *edge = (s16)(v > 0 ? v : 0);
  }
  if (edge_capped) {
    clamp(hunter, SHARPNESS_MAX, edge_cap);
    clamp(hunter, SHARPNESS, edge_cap);
  }
  edge_seen = *edge;
  if (cursed) curse_frame(q, hunter);
  if (!jackpot) return;
  const int under_way = !q[Q_STATE];
  if (jackpot == GLASS) {
    clamp(hunter, HP_MAX, 1);
    clamp(hunter, HP, 1);
    clamp(hunter, HP_RED, 1);
  }
  if (jackpot == BLEEDING && under_way) {
    /* Down to 1, never to a faint: and wounds don't heal by themselves (no red health). */
    s16 *hp = (s16 *)(hunter + HP);
    if (++bleed >= BLEED_FRAMES) {
      bleed = 0;
      if (*hp > 1) --*hp;
    }
    clamp(hunter, HP_RED, *hp);
  }
  /*
   * A faint (health at 0) while the quest is under way loses the jackpot,
   * whether or not one cart fails the quest. Once the quest is completed, a
   * faint costs nothing.
   */
  const int out = *(s16 *)(hunter + HP) <= 0;
  if (under_way && *(s32 *)(q + Q_REWARD) < reward_seen && carts < 255) ++carts;
  if (under_way && out && !down) {
    /* Second Wind: the first faint costs the speed bonus, not the jackpot. */
    if (HAS(RF_PACT_WIND) && !winded) winded = 1;
    else lose_jackpot(q);
  }
  down = (u8)out;
  reward_seen = *(s32 *)(q + Q_REWARD);
  /*
   * The quest ended (completed, or timed out with no time left): the speed
   * bonus, its zenny again times the share of the time that's left.
   */
  if (!under_way && !jackpot_timed) {
    jackpot_timed = 1;
    const s32 t = *(s32 *)(q + Q_TIME);
    if (jackpot_lost || winded || t <= 0 || jackpot_time <= 0) return;
    const u32 share = (u32)(t < jackpot_time ? t : jackpot_time) * 100u / (u32)jackpot_time;
    u32 extra = jackpot_zenny / 100 * share;
    s32 *reward = (s32 *)(q + Q_REWARD);
    if (*reward < 0) return;
    if ((u32)*reward + extra > ZENNY_MAX) extra = (u32)*reward < ZENNY_MAX ? ZENNY_MAX - (u32)*reward : 0;
    *reward += (s32)extra;
  }
}

static int captured(u8 *m) {
  if (!rf_quest || !rf_spawn_record) return 0;
  u8 *q = *rf_quest;
  if (!q) return 0;
  u8 *record = ((u8 * (*)(u8 *, u8 *)) rf_spawn_record)(q, m);
  return record && (*(s16 *)(record + RECORD_STATE) & CAPTURED);
}

/*
 * Hunted: the monster always knows where the hunter is. It's kept aware and
 * engaged, as the game leaves one that has seen them; in another area, its
 * area time is run out so it leaves, and where its script then names an area
 * to walk to (route mode 3) the hunter's is named (elite.c's chase); once
 * with them, its area time is held up so it stays. The game's calls to move
 * on (MOVE_CALL) are held off all the while, or a monster in an area its
 * species doesn't fight in (Bulldrome, out of its three), or limping, walks
 * off as soon as it arrives, is sent back, and walks off again. Base Camp is
 * safe: no monster is sent there. One that hasn't got to them in
 * HUNT_GIVE_UP frames (an area its species can't enter) is left to itself
 * until they move. Returns 0 where the calls to move on are to be given
 * back.
 */
static int pursue(u8 *m, u32 slot) {
  if (slot >= HUNT_SLOTS) return 0;
  /* A new monster in the slot starts afresh, not with the last one's time apart. */
  if (rf_monster_is_new(slot)) {
    sought[slot] = 0xffff;
    apart[slot] = 0;
  }
  u8 *h = *(u8 **)(quest_seen + HUD_HUNTER);
  if (!valid(h) || *(s16 *)(m + HP) <= 0 || rf_monster_is_siege(m) || captured(m)) return 0;
  const u16 goal = *(u16 *)(h + AREA);
  /* The hunter between areas: as it was, held or not, until they're in the next. */
  if (goal >= MAX_AREA) return 1;
  u16 camp;
  if (!map_areas(&camp) || goal == camp) return 0;
  if (sought[slot] != goal || *(u16 *)(m + AREA) == goal) {
    sought[slot] = goal;
    apart[slot] = 0;
  }
  if (apart[slot] >= HUNT_GIVE_UP) return 0;
  m[MOVE_CALL] = 0;
  m[MOVE_REASON] = 0;
  m[MOVE_PRIORITY] = MOVE_HELD;
  if (*(u16 *)(m + AREA) != goal) apart[slot]++;
  const u32 hi = *(u16 *)(h + HUNTER_INDEX) & (MAX_HUNTERS - 1);
  const u8 *chunk = rf_em_chunks + m[EM_ID] * CHUNK_BYTES;
  if (m[AWARE] != 1) {
    *(s16 *)(m + AWARE_TIMER) = *(const s16 *)(chunk + CHUNK_AWARE);
    m[AWARE] = 1;
    m[AWARE_FLAGS] &= 0xc0;
  }
  m[ENGAGED] |= (u8)(1u << hi);
  *(s16 *)(m + ENGAGE_TIMER + hi * 2) = *(const s16 *)(chunk + CHUNK_ENGAGE);
  s16 *stay = (s16 *)(m + AREA_TIMER);
  if (*(u16 *)(m + AREA) == goal) {
    if (*stay < HUNT_STAY) *stay = HUNT_STAY;
    rf_monster_to_floor(m, h);
    return 1;
  }
  if (*stay > 0) *stay = 0;
  const u16 mode = *(u16 *)(m + ROUTE_MODE);
  const u8 group = m[ACTION_GROUP];
  /* Only on the way: moves with a speed of their own (attacks, flinches) keep it. */
  if ((mode == MODE_STEP || mode == MODE_AREA) && (group == 1 || group == 2) &&
      m[SPEED_BONUS] < HUNT_SPEED) {
    m[SPEED_BONUS] = HUNT_SPEED;
  }
  if (mode == MODE_AREA && *(u16 *)(m + ROUTE_AREA) != goal) {
    *(u16 *)(m + ROUTE_AREA) = goal;
    *(u16 *)(m + ROUTE_AREA2) = goal;
    *(u16 *)(m + DEST_AREA) = goal;
    *(u16 *)(m + ROUTE_GOAL) = 0xffff;
  }
  return 1;
}

/* The calls to move on given back to the game (its own never reach MOVE_HELD). */
static void let_go(u8 *m) {
  if (m[MOVE_PRIORITY] == MOVE_HELD) m[MOVE_PRIORITY] = 0;
}

/* Hunted, each frame: after the hunter, or the calls to move on given back. */
static void hunt(u8 *m, u32 slot) {
  if (!pursue(m, slot)) let_go(m);
}

/*
 * Frenzied: the rage meter fills sooner and the rage lasts longer, as an
 * elite's does (elite.c): the species' threshold (from its game_task entry)
 * is cut once, where the monster still holds the original, and the frames
 * of rage left are stretched when it starts.
 */
static void frenzy(u8 *m, u32 slot) {
  if (slot >= 32 || *(s16 *)(m + HP) <= 0) return;
  if (rf_monster_is_new(slot)) frenzy_seen &= ~BIT(slot);
  const u8 *rage = *(const u8 *const *)(rf_em_chunks + m[EM_ID] * CHUNK_BYTES + CHUNK_RAGE);
  if (!rage) return;
  /*
   * Only ever lower it, from a value at most the species': an elite's cut
   * (elite.c) may have come first, and the lower of the two stands.
   */
  const s16 needed = *(const s16 *)rage;
  const s16 now = *(s16 *)(m + RAGE_NEEDED);
  const s16 goal = (s16)(needed * frenzy_needs / 100);
  if (needed > 0 && now <= needed && now > goal) *(s16 *)(m + RAGE_NEEDED) = goal;
  const u32 on = (*(u32 *)(m + FLAGS) & ENRAGED) != 0;
  /* A rage already under way when first seen isn't stretched: its start is unknown. */
  if (on && (frenzy_seen & BIT(slot)) && !(frenzied & BIT(slot))) {
    const s32 left = *(s16 *)(m + RAGE_LEFT);
    if (left > 0) {
      const s32 more = left * frenzy_longer / 100;
      *(s16 *)(m + RAGE_LEFT) = (s16)(more > 0x7fff ? 0x7fff : more);
    }
  }
  frenzy_seen |= BIT(slot);
  if (on) frenzied |= BIT(slot);
  else frenzied &= ~BIT(slot);
}

/* Why the quest is failing, on the notice strip. */
static void say(const char *why) {
  notice = why;
  noticed = NOTICE_FRAMES;
}

/* Ends the quest: its clock is run down to its last tick, so it fails as time over does. */
static void run_out(void) {
  if (*(s32 *)(quest_seen + Q_TIME) > 1) *(s32 *)(quest_seen + Q_TIME) = 1;
}

/*
 * Break: its monster is down, slain or captured, and the part still whole.
 * The game can't complete the quest without it (the second goal), so it
 * fails.
 */
static void watch_break(u8 *m) {
  if (m[EM_ID] != break_em || (*(s16 *)(m + HP) > 0 && !captured(m))) return;
  if ((quest_seen[Q_BROKEN + break_em] >> break_bit) & 1) {
    breaking = 0;
    return;
  }
  /* A moment first, for a break the last hit brings; then the notice, while there's a HUD to show it. */
  if (++whole_for == BREAK_GRACE) say(NOTICE_RED "It fell unbroken: the pact fails the quest");
  if (whole_for >= BREAK_WAIT) {
    breaking = 0;
    run_out();
  }
}

/*
 * Unseen: a large monster engaged with the hunter (it has seen them, or
 * been hit) ends the quest: its clock is run down to its last tick, so it
 * fails as time over does.
 */
static void watch(u8 *m) {
  u8 *h = *(u8 **)(quest_seen + HUD_HUNTER);
  if (!valid(h) || *(s16 *)(m + HP) <= 0 || captured(m)) return;
  if (!(m[ENGAGED] & (1u << (*(u16 *)(h + HUNTER_INDEX) & (MAX_HUNTERS - 1))))) return;
  unseen = 0;
  say(NOTICE_RED "You were noticed: the pact fails the quest");
  run_out();
}

/*
 * No Flash and No Traps: one fewer of them in the hunter's pouch than the
 * frame before is one thrown or set, and ends the quest as Unseen does.
 */
static void watch_items(u8 *q, u8 *hunter) {
  /* The game uses up the hunter's copy alone: it matches the save's only until the first item goes. */
  const u16 *live = item_seen[0] < 0 ? live_pouch(hunter) : (const u16 *)(hunter + HUNTER_POUCH);
  if (!live) return;
  int flashed = 0, trapped = 0;
  for (u32 k = 0; k < FLASH_ITEMS + TRAP_ITEMS; k++) {
    const u32 id = k < FLASH_ITEMS ? flash_items[k] : trap_items[k - FLASH_ITEMS];
    const s32 now = (s32)held_in(live, id);
    /* Each item on its own: one gained the same frame doesn't hide one used. */
    if (item_seen[k] >= 0 && now < item_seen[k]) {
      if (k < FLASH_ITEMS) flashed = no_flash;
      else trapped = no_traps;
    }
    item_seen[k] = (s16)now;
  }
  if (!flashed && !trapped) return;
  no_flash = no_traps = 0;
  say(flashed ? NOTICE_RED "A flash bomb was used: the pact fails the quest"
              : NOTICE_RED "A trap was set: the pact fails the quest");
  run_out();
}

/* Whether Hunted keeps monsters out of `area`, Base Camp: elite.c's chase asks. */
int rf_pact_safe_area(u32 area) {
  u16 camp;
  return hunted && map_areas(&camp) && area == camp;
}

/* The pact's share of the monster boosts (monsters.c). */
static void boost(u8 *m, u32 slot, rf_boost *b) {
  rf_boost_by(&b->attack, atk_up);
  if (state == SEALED && quest_seen) {
    /* Break's health, taken off its monster for the whole quest. */
    for (u32 k = 0; k < OFFERS; k++) {
      if (((sealed >> k) & 1) && offer[k].penalty == BREAK && m[EM_ID] == break_em) b->less = break_less;
    }
    if (breaking && !closing && !quest_seen[Q_STATE]) watch_break(m);
  }
  if (hunted && state == SEALED && quest_seen && !quest_seen[Q_STATE]) hunt(m, slot);
  else let_go(m); /* the quest over, or no Hunted: none held */
  if (frenzy_needs && state == SEALED && quest_seen && !quest_seen[Q_STATE]) frenzy(m, slot);
  /* Not while the sealing shows: the clock is held then, and would be put back. */
  if (unseen && state == SEALED && !closing && quest_seen && !quest_seen[Q_STATE]) watch(m);
  /*
   * Capture or nothing: a large monster that was alive and is dead (a
   * captured one keeps its health) loses the jackpot, while the quest is
   * under way.
   */
  if (jackpot != CAPTURE_ONLY || state != SEALED || !quest_seen || slot >= 32) return;
  if (rf_monster_is_new(slot)) seen_alive &= ~BIT(slot);
  if (*(s16 *)(m + HP) > 0) seen_alive |= BIT(slot);
  else if ((seen_alive & BIT(slot)) && !quest_seen[Q_STATE]) lose_jackpot(quest_seen);
}

/*
 * The game stopped while the window is open, by its own pause (photo.c), and
 * the sound with it. The menus' sounds still play, as in the game's pauses.
 */
static void stop(void) {
  if (stopped || !save || !rf_pact_pause_fns[0] || save[RF_SAVE_PAUSE]) return;
  if (((u32(*)(u8 *, u32))rf_pact_pause_fns[2])(save, 0)) return;
  ((void (*)(u8 *))rf_pact_pause_fns[0])(save);
  if (save[RF_SAVE_PAUSE] != RF_PAUSED) return; /* the game didn't pause */
  save[RF_SAVE_PAUSE] = RF_STOPPED;
  stopped = 1;
}

static void go_on(void) {
  if (!stopped) return;
  stopped = 0;
  if (save[RF_SAVE_PAUSE] != RF_STOPPED) return; /* the game went on by itself */
  save[RF_SAVE_PAUSE] = RF_PAUSED;
  ((void (*)(u8 *))rf_pact_pause_fns[1])(save);
}

static void draw(u8 *q);

static void quest_frame(u8 *q) {
  if (!game_task_loaded()) return;
  quest_seen = q;
  s32 t = *(s32 *)(q + Q_TIME);
  /*
   * A new quest: none yet since the last one ended (the pad hook saw game_task
   * go), or the clock went up (it counts down, and is full at the start).
   */
  if (state == IDLE || t > time_seen) {
    forget();
    state = SETTLING;
    settle = 0;
  }
  if (state == SETTLING && ++settle >= SETTLE_MIN) {
    u8 *header = header_of(q);
    /* The hunter's pouch and blade feed the offers: wait for them, up to SETTLE_FRAMES. */
    if (header && (valid(*(u8 **)(q + HUD_HUNTER)) || settle >= SETTLE_FRAMES)) new_quest(q, header);
    else if (settle >= SETTLE_FRAMES) settle = SETTLE_FRAMES - 1; /* no file yet: try again next frame */
  }
  if (state == OPEN || closing) *(s32 *)(q + Q_TIME) = t = held_time;
  if (state == OPEN && sealing) {
    sealing = 0;
    seal(q);
    t = held_time = *(s32 *)(q + Q_TIME);
    /* The pacts taken show they're sealed before the window closes; the clock waits. */
    if (taken) {
      closing = 1;
      since = 0;
    }
  }
  if (state == SEALED && taken) {
    keep_home();
    keep(q);
    keep_gathering(q);
  }
  time_seen = t;
  /* The HUD hook opened and drew the window just now; stopped, the game skips that hook. */
  if (stopped) draw(q);
  if (state == OPEN) stop();
  else if (!closing) go_on();
}

static const char percent_s[] = "%s";

/*
 * The window: three parchment warrants (native 0x8001 quest parchment with
 * quest-sheet border motifs, or dark weathered hide edged in gold for a
 * jackpot) under a floating title/payout row and above a notched foot strip.
 * Each card shows its tier at the top (1 to 3 gold stars, or the gold crown
 * for a jackpot), its reward's icon directly on the parchment, the reward's
 * name, a rule, and the penalty in shadowed red. Taking a pact slams the
 * game's crimson paw stamp onto its top-right corner; the cursor lifts its
 * card in a pulsing yellow frame. Sealing drops untaken cards away, lifts the
 * taken ones and sweeps a gleam across each in turn, then fades out.
 */
#define SCREEN_W 480
#define SCREEN_H 272
#define GLYPH 14
#define COLUMN 7 /* pixels a column at GLYPH */
#define ROW 16
#define LINE 14 /* between a card's two lines */
#define PX 12   /* the pact's left edge */
#define PW 456
#define HEAD_Y 34 /* under the hunter's gauges */
#define HEAD_H 24
#define CARD_Y (HEAD_Y + HEAD_H + 6)
#define CARD_W 144
#define CARD_H 144
#define CARD_GAP 12
#define CARD_COLUMNS ((CARD_W - 10) / COLUMN)
#define STAR_Y 9
#define STAR_W 10
#define STAR_H 11
#define STAR_GAP 2
#define CROWN_W 16
#define CROWN_H 12
#define ICON 32 /* the item's icon, drawn twice the pouch's size, directly on the parchment */
#define ICON_Y 25
#define NAME_Y 63 /* the reward's name: two lines' room */
#define RULE_Y 95
#define PENALTY_Y 103 /* the penalty: two lines' room */
#define PAW_SIZE 30
#define PAW_X_PAD 22
#define PAW_Y_PAD 24
#define LIFT 5 /* the card under the cursor */
#define FOOT_Y (CARD_Y + CARD_H + 6)
#define FOOT_H 28
#define TEXT_PAD 5 /* a strip's text, centred in it */

/* Native 0x8001 HUD texture sprites (system/resides.tmh), matching monster-hp.c's 12-byte table format. */
typedef struct {
  s16 u, v, w, h;
  u16 texture, set;
} rf_sprite;
#define HUD_TEX 0x8001
#define GOLD_CROWN_SPRITE 32
static const rf_sprite spr_parchment __attribute__((aligned(4))) = {89, 97, 130, 126, HUD_TEX, 0};
static const rf_sprite spr_dark_hide __attribute__((aligned(4))) = {140, 224, 80, 32, HUD_TEX, 0};
static const rf_sprite spr_paw __attribute__((aligned(4))) = {0, 94, 58, 57, HUD_TEX, 0};
static const rf_sprite spr_star __attribute__((aligned(4))) = {122, 1, 13, 14, HUD_TEX, 0};

static int has_sprites(void) { return rf_hud_sprite && rf_hud_sprites; }
static u32 sprite_index(const void *record) {
  return (((u32)record - (u32)rf_hud_sprites) >> 2) * 0xaaaaaaabu;
}
static void hud_sprite(u8 *q, s32 x, s32 y, s32 w, s32 h, u32 index) {
  if (w > 0 && h > 0) rf_call8(rf_hud_sprite, (u32)q, (u32)x, (u32)y, (u32)w, (u32)h, index, 0, 0);
}
static int calm_ui(void) { return rf_light_sensitivity_on && rf_light_sensitivity_on(); }

/* The HUD's colours (packages/randomfu/src/hints/style.ts). */
#define C_WHITE "~C00"
#define C_BLACK "~C01"
#define C_SOFT_RED "~C02"
#define C_YELLOW "~C05"
#define C_PEACH "~C06"
#define C_GREY "~C10"
#define C_BRIGHT "~C18"
#define C_RED "~C19"
#define I_DPAD "~B09"
#define I_SQUARE "~B03"
#define I_R "~B05"
#define SHADE 0x70
#define WARM 0x4a1a10 /* fallback tint when sprites aren't present */
#define MOTIF_LIGHT 0x2d4a18  /* MHFU gathering olive-green Ψ */
#define MOTIF_MEDIUM 0x6c2c4e /* MHFU hunt maroon-plum ▲ */
#define MOTIF_HARD 0x7a1a1a   /* MHFU slaying crimson ▼ */
#define MOTIF_JACKPOT 0xd8a838
#define RULE_SEPIA 0x3b2c1e
#define BRONZE 0xc27c32
#define BOX_EDGE 0x8a7a5a
#define TICK_RED 0xb8281c
#define TICK_EDGE 0xf0a090
#define CURSOR 0xf0d040
#define GOLD_EDGE 0xf0c040
#define GOLD_OUTER 0x8a6010
#define GLEAM 0xffe9a0
#define SHINE 0xfff4c0

/* The menus' sounds (as the item sets and the perks use them). */
#define SOUND_MOVE 9
#define SOUND_CHOOSE 0x13
#define SOUND_BACK 0x14
#define SOUND_SEAL 25
#define SOUND_REFUSED 21

/*
 * Sealing, in frames: a gleam crosses a taken card every STAGGER, each taking
 * SWEEP; the rest fall away over DROP. HOLD after the last, then FADE.
 */
#define STAGGER 8
#define SWEEP 16
#define DROP 10
#define RISE 6
#define HOLD 12
#define FADE 8

static void sound(u32 id) {
  u8 *o = *rf_sound_object;
  if (valid(o)) rf_call9(rf_sound, (u32)o, 0, id, 0, 0, 0, 0, 0, 0);
}

static const char *confirm_icon(void) {
  return (u32)rf_reward_confirm == RF_BUTTON_CROSS ? "~B01" : "~B00";
}

/* Text's width in columns: codes take none, a button icon and a symbol (UTF-8) two. */
static u32 columns_of(const char *s, u32 n) {
  u32 w = 0;
  for (u32 k = 0; k < n; k++) {
    const u8 c = (u8)s[k];
    if (c == '~' && k + 3 < n) {
      w += s[k + 1] == 'B' ? 2 : 0;
      k += 3;
    } else if (c >= 0x80) {
      w += (c & 0xc0) == 0xc0 ? 2 : 0;
    } else {
      w++;
    }
  }
  return w;
}
static u32 columns(void) { return columns_of(line, at); }

static void text(s32 x, s32 y) {
  put(C_WHITE); /* the coloured run's end */
  rf_call8(rf_print, (u32)*rf_printer, (u32)x, (u32)y, (u32)percent_s, (u32)line, 0, 0, 0);
  at = 0;
  line[0] = 0;
}
static void text_right(s32 right, s32 y) { text(right - (s32)(columns() * COLUMN), y); }
static void text_centre(s32 cx, s32 y) { text(cx - (s32)(columns() * COLUMN) / 2, y); }

/*
 * Where a card's text breaks into two lines: after a comma or colon, else
 * before a value (+60%, x5, 30), else as late as fits. `n` if it fits on one.
 */
static u32 split(const char *s, u32 n, u32 most) {
  if (columns_of(s, n) <= most) return n;
  u32 best = n, best_score = 3, late = n;
  for (u32 k = 1; k + 1 < n; k++) {
    if (s[k] != ' ' || columns_of(s, k) > most) continue;
    late = k;
    if (columns_of(s + k + 1, n - k - 1) > most) continue;
    const char a = s[k - 1], b = s[k + 1];
    const u32 score = a == ',' || a == ':' ? 0 : b == '+' || b == 'x' || (b >= '0' && b <= '9') ? 1 : 2;
    if (score <= best_score) {
      best_score = score;
      best = k;
    }
  }
  return best < n ? best : late; /* no break fits both: the first line as full as it goes */
}

/* The text built in `line`, centred on cx in two lines' room from `top`, in `colour` (with 1px drop shadow on parchment). */
static char src[sizeof line];
static void block(s32 cx, s32 top, const char *colour, int shadow) {
  const u32 n = at;
  for (u32 k = 0; k <= n; k++) src[k] = line[k];
  const u32 cut = split(src, n, CARD_COLUMNS);
  at = 0;
  for (u32 part = 0, from = 0; from < n; part++) {
    const u32 to = part ? n : cut;
    const s32 ly = top + (cut < n ? (s32)part * LINE : LINE / 2);
    if (shadow) {
      put(C_BLACK);
      for (u32 i = from; i < to && at < sizeof line - 1; i++) line[at++] = src[i];
      line[at] = 0;
      text_centre(cx + 1, ly + 1);
    }
    put(colour);
    while (from < to && at < sizeof line - 1) line[at++] = src[from++];
    line[at] = 0;
    text_centre(cx, ly);
    from = to + 1;
  }
}

/* Fills this frame: the HUD takes about 3,600 (docs/guild-perks.md), its own included. */
#define FILL_BUDGET 2500
static u32 fills;
static void fill(u8 *hud, s32 x, s32 y, s32 w, s32 h, u32 rgb, u32 alpha) {
  if (w <= 0 || h <= 0 || ++fills > FILL_BUDGET) return;
  rf_call9(rf_fill, (u32)hud, (u32)x, (u32)y, (u32)w, (u32)h, rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff,
           alpha);
}
/*
 * Entry hook on the game's item icon routine (EU 0x0882E0D0; `icon(hud, item,
 * x, y, w, h, ..)`, which the item bar and the START menu's pouch draw with):
 * under Dry a healing item's icon is crossed out. `r` is the routine's saved
 * registers: $a0-$a3, $v0, $ra, $t0-$t3. It's drawn in the HUD's top layer,
 * over what the icon's own layer draws after it, and in the call, so the
 * item bar's size and place carry to it.
 */
#define DRY_RED 0xe83030
#define DRY_MIN 8
#define DRY_MAX 40
void rf_hook12(const u32 *r) {
  if (!dry || !is_healing(r[1] & 0xffff)) return;
  u8 *hud = (u8 *)r[0];
  const s32 x = (s32)r[2], y = (s32)r[3], w = (s32)r[6], h = (s32)r[7];
  if (!valid(hud) || w < DRY_MIN || h < DRY_MIN || w > DRY_MAX || h > DRY_MAX) return;
  const u8 layer = hud[HUD_LAYER];
  const u32 used = fills;
  const s32 n = w < h ? w : h;
  hud[HUD_LAYER] = TOP_LAYER;
  fills = 0;
  /* A dark edge under the red, so it shows on a pale icon. */
  for (s32 i = 0; i < n; i++) {
    fill(hud, x + i - 1, y + i - 1, 4, 4, 0x000000, 0xc0);
    fill(hud, x + n - 1 - i - 1, y + i - 1, 4, 4, 0x000000, 0xc0);
  }
  for (s32 i = 0; i < n; i++) {
    fill(hud, x + i, y + i, 2, 2, DRY_RED, 0xff);
    fill(hud, x + n - 1 - i, y + i, 2, 2, DRY_RED, 0xff);
  }
  fills = used;
  hud[HUD_LAYER] = layer;
}

/* A frame `t` pixels thick inside the box. */
static void frame(u8 *hud, s32 x, s32 y, s32 w, s32 h, s32 t, u32 rgb, u32 alpha) {
  fill(hud, x, y, w, t, rgb, alpha);
  fill(hud, x, y + h - t, w, t, rgb, alpha);
  fill(hud, x, y + t, t, h - 2 * t, rgb, alpha);
  fill(hud, x + w - t, y + t, t, h - 2 * t, rgb, alpha);
}
/*
 * An offer's reward as a picture: the item's or piece's own icon; zenny the
 * game's coin icon (Tigrex Coin's, in its gold), more quest rewards its "?"
 * (Khezu Whelp Ice Cream's, in white). The item IDs are the same on every disc.
 */
#define COIN_ITEM 890
#define UNKNOWN_ITEM 883
static void reward_icon(u8 *q, const rf_offer *o, s32 x, s32 y, s32 s) {
  u32 item = o->reward == R_DRAWS ? UNKNOWN_ITEM : COIN_ITEM;
  if (gives_entry(o)) {
    const rf_entry e_at = entry(o->value), *e = &e_at;
    if (e->type != ITEM) {
      rf_call9(rf_equipment_icon, (u32)q, e->type, e->id, (u32)x, (u32)y, (u32)s, (u32)s, 0xff, 0);
      return;
    }
    item = e->id;
  }
  rf_call8(rf_item_icon, (u32)q, item, (u32)x, (u32)y, (u32)s, (u32)s, 0, 0xff);
}

/* The rect window() reads, as the card fills it in. */
typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h; /* the printer's glyph size: 14 x 14 */
  u8 colour;           /* the printer's colour */
  u8 style;            /* the frame: 0 is the item card's */
  s16 text_x, text_y;  /* where window() prints its text (none here) */
  u8 line_height, pad[3];
} rf_rect;

/* The game's window, style 0: a dark pane in the stitched frame. */
static void window(u8 *q, s32 x, s32 y, s32 w, s32 h, u32 alpha) {
  rf_rect r;
  r.x = (u16)x, r.y = (u16)y, r.w = (u16)w, r.h = (u16)h;
  r.glyph_w = r.glyph_h = GLYPH;
  r.colour = 0, r.style = 0;
  r.text_x = r.text_y = 0;
  r.line_height = ROW;
  ((void (*)(u8 *, rf_rect *, const char *, u32))rf_window)(q, &r, 0, alpha);
}

/* The game's input lock, as shops and dialogues use it; left alone if the game holds it. */
static void lock(int on) {
  u8 *p = *rf_pad;
  if (!valid(p)) return;
  if (on && !locked && !p[PAD_LOCK]) {
    p[PAD_LOCK] = 1;
    locked = 1;
  } else if (!on && locked) {
    p[PAD_LOCK] = 0;
    locked = 0;
  }
}

/* The pacts taken before offer[k]: its place in the sealing. */
static u32 taken_before(u32 k) {
  u32 n = 0;
  for (u32 j = 0; j < k; j++) n += (taken >> j) & 1;
  return n;
}
static u32 close_frames(void) { return (taken_before(OFFERS) - 1) * STAGGER + SWEEP + HOLD + FADE; }

/* The cursor: a yellow frame round the box, pulsing. */
static void cursor_frame(u8 *q, s32 x, s32 y, s32 w, s32 h) {
  const u32 p = now & 15, tri = p < 8 ? p : 15 - p;
  frame(q, x - 2, y - 2, w + 4, h + 4, 2, CURSOR, 0x96 + tri * 0x0d);
}

/* A tick box: an empty frame, or red with a white tick; `flash` whitens it as it's sealed. */
static void tick(u8 *q, s32 x, s32 y, u32 on, u32 flash) {
  fill(q, x, y, 11, 11, 0x000000, 0xa0);
  frame(q, x, y, 11, 11, 1, on ? TICK_EDGE : BOX_EDGE, 0xff);
  if (!on) return;
  fill(q, x + 1, y + 1, 9, 9, TICK_RED, 0xff);
  static const s8 marks[][4] = {{2, 5, 2, 2}, {3, 6, 2, 2}, {4, 7, 2, 1}, {5, 5, 2, 2},
                                {6, 4, 2, 2}, {7, 3, 2, 2}, {8, 2, 1, 2}};
  for (u32 k = 0; k < sizeof marks / sizeof *marks; k++) {
    fill(q, x + marks[k][0], y + marks[k][1], marks[k][2], marks[k][3], 0xffffff, 0xff);
  }
  if (flash) fill(q, x - 2, y - 2, 15, 15, 0xffffff, flash);
}

/* A band of light, 24 pixels wide, its left edge at `gx`, kept inside the box. */
static void gleam(u8 *q, s32 gx, s32 x, s32 y, s32 w, s32 h, u32 rgb, u32 strength) {
  for (s32 j = 0; j < 6; j++) {
    const s32 xx = gx + j * 4;
    if (xx > x && xx < x + w - 4) fill(q, xx, y, 4, h, rgb, 10 + (u32)(j < 3 ? j : 5 - j) * strength);
  }
}

/* One MHFU quest-sheet border motif (10x10) at (mx, my), translucent so the parchment grain shows through. */
static void motif(u8 *q, s32 mx, s32 my, u32 weight, u32 jack) {
  const u32 a = jack ? 0xa0 : 0x96;
  if (jack || weight >= 3) {
    /* Slaying / Jackpot bold V-chevron (▼) */
    const u32 rgb = jack ? MOTIF_JACKPOT : MOTIF_HARD;
    fill(q, mx, my, 3, 3, rgb, a);
    fill(q, mx + 7, my, 3, 3, rgb, a);
    fill(q, mx + 1, my + 3, 3, 3, rgb, a);
    fill(q, mx + 6, my + 3, 3, 3, rgb, a);
    fill(q, mx + 3, my + 6, 4, 3, rgb, a);
  } else if (weight == 2) {
    /* Medium hunt stepped A-chevron (▲) */
    const u32 rgb = MOTIF_MEDIUM;
    fill(q, mx + 3, my, 4, 3, rgb, a);
    fill(q, mx + 1, my + 3, 3, 3, rgb, a);
    fill(q, mx + 6, my + 3, 3, 3, rgb, a);
    fill(q, mx, my + 6, 10, 3, rgb, a);
  } else {
    /* Light gathering olive-green trident (Ψ) */
    const u32 rgb = MOTIF_LIGHT;
    fill(q, mx, my, 2, 6, rgb, a);
    fill(q, mx + 4, my, 2, 9, rgb, a);
    fill(q, mx + 8, my, 2, 6, rgb, a);
    fill(q, mx, my + 5, 10, 2, rgb, a);
  }
}

/* MHFU quest-sheet motifs flanking the top stars/crown and running along the bottom edge. */
static void card_motifs(u8 *q, s32 x, s32 y, u32 weight, u32 jack) {
  /* Top row: 2 motifs on each side, leaving a clean bay in the middle for stars / crown. */
  motif(q, x + 10, y + 6, weight, jack);
  motif(q, x + 26, y + 6, weight, jack);
  motif(q, x + CARD_W - 36, y + 6, weight, jack);
  motif(q, x + CARD_W - 20, y + 6, weight, jack);
  /* Bottom row: full rhythmic border across the foot of the parchment. */
  for (s32 mx = x + 10; mx <= x + CARD_W - 20; mx += 19) {
    motif(q, mx, y + CARD_H - 14, weight, jack);
  }
}

static void card(u8 *q, u32 k, u32 fading, u32 alpha) {
  const rf_offer *o = &offer[k];
  const u32 on = (taken >> k) & 1, jack = o->reward == R_JACKPOT;
  const int sprites = has_sprites();
  s32 x = PX + (s32)k * (CARD_W + CARD_GAP);
  s32 y = CARD_Y;
  if (!closing) {
    if (cursor == k) y -= LIFT;
    else if (on) y -= 2;
    if (stamp_age[k] < 4 && !calm_ui()) {
      const s32 amp = (s32)(4 - stamp_age[k]) / 2;
      x += (stamp_age[k] & 1) ? amp : -amp;
    }
  } else if (on) {
    y -= since < RISE ? (s32)since : RISE;
  } else {
    /* Falling away: dropped cleanly off-screen. */
    if (since >= DROP) return;
    if (sprites) {
      const s32 dy = CARD_Y + (s32)since * 6;
      hud_sprite(q, x, dy, CARD_W, CARD_H, sprite_index(jack ? &spr_dark_hide : &spr_parchment));
    } else {
      window(q, x, CARD_Y + (s32)since * 3, CARD_W, CARD_H, 0xff - since * 0xff / DROP);
    }
    return;
  }
  const s32 cx = x + CARD_W / 2;
  if (fading) {
    /* Sprites can't fade with alpha: drop them with the text while the notched strips fade out. */
    if (!sprites) window(q, x, y, CARD_W, CARD_H, alpha);
    return;
  }
  if (sprites) {
    /* Soft drop shadow under the parchment warrant; no full-card red tint when taken. */
    fill(q, x + 4, y + 5, CARD_W - 2, CARD_H - 2, 0x000000, 0x60);
    hud_sprite(q, x, y, CARD_W, CARD_H, sprite_index(jack ? &spr_dark_hide : &spr_parchment));
    card_motifs(q, x, y, penalty[o->penalty].weight, jack);
  } else {
    window(q, x, y, CARD_W, CARD_H, alpha);
    if (on) fill(q, x + 3, y + 3, CARD_W - 6, CARD_H - 6, WARM, 0xa0);
  }
  if (jack) {
    frame(q, x + 2, y + 2, CARD_W - 4, CARD_H - 4, 1, GOLD_OUTER, 0xff);
    frame(q, x + 3, y + 3, CARD_W - 6, CARD_H - 6, 1, GOLD_EDGE, 0xff);
    gleam(q, (s32)((now * 5) % (CARD_W + 160)) - 80 + x, x + 4, y + 5, CARD_W - 8, CARD_H - 10, GLEAM, 10);
  }
  /* Tier indicator at the top: MHFU gold crown for jackpots, 1 to 3 gold stars by penalty weight. */
  if (sprites) {
    if (jack) {
      hud_sprite(q, cx - CROWN_W / 2, y + STAR_Y, CROWN_W, CROWN_H, GOLD_CROWN_SPRITE);
    } else {
      const u32 w = penalty[o->penalty].weight;
      const s32 total_w = (s32)(w * STAR_W + (w > 1 ? (w - 1) * STAR_GAP : 0));
      for (u32 s = 0; s < w; s++) {
        hud_sprite(q, cx - total_w / 2 + (s32)(s * (STAR_W + STAR_GAP)), y + STAR_Y, STAR_W, STAR_H,
                   sprite_index(&spr_star));
      }
    }
  }
  /* While sealing, its turn: the stamp flashes and a gleam crosses it. */
  const s32 turn = closing ? (s32)since - (s32)(taken_before(k) * STAGGER) : -1;
  const s32 icon_pop = flash_age[k] < 6 ? -(s32)(6 - flash_age[k]) / 2 : 0;
  reward_icon(q, o, cx - ICON / 2, y + ICON_Y + icon_pop, ICON);
  put_reward(q, o);
  block(cx, y + NAME_Y, on ? C_YELLOW : C_WHITE, sprites);
  fill(q, x + 16, y + RULE_Y, CARD_W - 32, 1, jack ? GOLD_EDGE : sprites ? RULE_SEPIA : BRONZE,
       jack ? 0x90 : 0x70);
  put_penalty(o->penalty);
  block(cx, y + PENALTY_Y, jack ? C_BRIGHT : sprites ? C_RED : C_SOFT_RED, sprites);
  /* Taken mark: slam the game's crimson paw stamp onto the top-right corner, clear of the penalty text. */
  u32 card_flash = flash_age[k] < 5 ? (5 - flash_age[k]) * 20 : 0;
  if (sprites) {
    if (on) {
      const u32 sa = stamp_age[k] < 5 ? stamp_age[k] : 5;
      const s32 sz = PAW_SIZE + (s32)(5 - sa) * 3;
      const s32 px = x + CARD_W - PAW_X_PAD - sz / 2, py = y + PAW_Y_PAD - sz / 2;
      hud_sprite(q, px, py, sz, sz, sprite_index(&spr_paw));
      const u32 sf = turn >= 0 && turn < 6 ? (6 - (u32)turn) * 20 : sa < 4 ? (4 - sa) * 24 : 0;
      if (sf > card_flash) card_flash = sf;
    }
  } else {
    tick(q, x + CARD_W - 18, y + 7, on, turn >= 0 && turn < 6 ? 200 - (u32)turn * 30 : 0);
  }
  if (card_flash && !calm_ui()) fill(q, x + 3, y + 3, CARD_W - 6, CARD_H - 6, SHINE, card_flash);
  if (closing && on) {
    frame(q, x + 2, y + 2, CARD_W - 4, CARD_H - 4, 1, GOLD_EDGE, 0xff);
    if (turn == 0) sound(SOUND_SEAL);
    if (turn >= 0 && turn <= SWEEP) {
      gleam(q, x - 24 + (CARD_W + 24) * turn / SWEEP, x, y + 2, CARD_W, CARD_H - 4, SHINE, 25);
    }
  }
  if (cursor == k && !closing) cursor_frame(q, x, y, CARD_W, CARD_H);
}

/* Why the quest is failing, a strip across the top for a few seconds. */
static void broken_notice(u8 *q, u8 *printer) {
  noticed--;
  if (rf_ratio_middle) rf_ratio_middle();
  const u8 hud_layer = q[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  const u8 glyph_w = printer[PRINTER_GLYPH_W], glyph_h = printer[PRINTER_GLYPH_H];
  q[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = GLYPH;
  window(q, PX, HEAD_Y, PW, HEAD_H, 0xff);
  put(notice);
  text_centre(PX + PW / 2, HEAD_Y + TEXT_PAD);
  put(C_WHITE);
  q[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
  printer[PRINTER_GLYPH_W] = glyph_w;
  printer[PRINTER_GLYPH_H] = glyph_h;
  if (rf_ratio_middle_done) rf_ratio_middle_done();
}

/* What a gathering pact just did: a small strip at the top, with the item's icon where it's about one. */
#define TOAST_ICON 16
static void toast_strip(u8 *q, u8 *printer) {
  if (!--toast_frames && tally_due) {
    toast_kind = tally_due;
    toast_frames = tally_due == TOAST_MET ? NOTICE_FRAMES : TALLY_FRAMES;
    tally_due = 0;
  }
  at = 0;
  switch (toast_kind) {
  case TOAST_COUNT:
    put(C_PEACH "Quota " C_WHITE);
    put_number(gathers);
    put("/");
    put_number(quota);
    break;
  case TOAST_MET: put(C_YELLOW "Quota met"); break;
  case TOAST_MISSED: put(C_SOFT_RED "Quota missed: no pay"); break;
  case TOAST_DRY: put(C_SOFT_RED "Dry: no healing items"); break;
  default: put(C_SOFT_RED "Butterfingers: dropped"); break;
  }
  const int icon = toast_kind == TOAST_DROPPED || toast_kind == TOAST_DRY;
  const s32 tw = (s32)(columns() * COLUMN), w = tw + 24 + (icon ? TOAST_ICON + 4 : 0);
  const s32 x = SCREEN_W / 2 - w / 2;
  if (rf_ratio_middle) rf_ratio_middle();
  const u8 hud_layer = q[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  const u8 glyph_w = printer[PRINTER_GLYPH_W], glyph_h = printer[PRINTER_GLYPH_H];
  q[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = GLYPH;
  window(q, x, HEAD_Y, w, HEAD_H, 0xff);
  if (icon) {
    rf_call8(rf_item_icon, (u32)q, toast_item, (u32)(x + 12), (u32)(HEAD_Y + (HEAD_H - TOAST_ICON) / 2),
             TOAST_ICON, TOAST_ICON, 0, 0xff);
  }
  text(x + 12 + (icon ? TOAST_ICON + 4 : 0), HEAD_Y + TEXT_PAD);
  q[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
  printer[PRINTER_GLYPH_W] = glyph_w;
  printer[PRINTER_GLYPH_H] = glyph_h;
  if (rf_ratio_middle_done) rf_ratio_middle_done();
}

static void draw(u8 *q) {
  u8 *printer = *rf_printer;
  if (!valid(printer) || (state != OPEN && !closing)) return;
  drawn = now;
  fills = 0;
  /* In the middle, whichever edge the HUD's routine around this is drawn to. */
  if (rf_ratio_middle) rf_ratio_middle();
  /* Above the rest of the HUD: its last layer, for the shapes and the text. */
  const u8 hud_layer = q[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  const u8 glyph_w = printer[PRINTER_GLYPH_W], glyph_h = printer[PRINTER_GLYPH_H];
  q[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = GLYPH;

  /* The last frames of the sealing fade the windows; print can't fade, so the text goes first. */
  const u32 end = closing ? close_frames() : 0, fading = closing && since + FADE >= end;
  const u32 alpha = fading ? 0xff * (end - since) / FADE : 0xff;
  fill(q, 0, 0, SCREEN_W, SCREEN_H, 0x000000, SHADE * alpha / 0xff);

  /* Floating header (no box): drop-shadowed title on the left, live payout on the right. */
  if (!fading) {
    put(C_BLACK "Hunter's Pact");
    text(PX + 13, HEAD_Y + TEXT_PAD + 1);
    put(C_YELLOW "Hunter's Pact");
    text(PX + 12, HEAD_Y + TEXT_PAD);
    u32 extra = 0, marks = 0;
    for (u32 k = 0; k < OFFERS; k++) {
      if (!((taken >> k) & 1)) continue;
      if (offer[k].reward == R_ZENNY || offer[k].reward == R_JACKPOT) extra += bonus(q, &offer[k]);
      marks += offer[k].reward == R_JACKPOT ? JACKPOT_MARKS : penalty[offer[k].penalty].weight;
    }
    const u32 base = pays > 0 ? (u32)pays : 0;
    if (base + extra > ZENNY_MAX) extra = base < ZENNY_MAX ? ZENNY_MAX - base : 0;
    if (marks && has_sprites()) {
      hud_sprite(q, PX + 114, HEAD_Y + 6, STAR_W, STAR_H, sprite_index(&spr_star));
      put(C_BLACK "+");
      put_number(marks);
      text(PX + 127, HEAD_Y + TEXT_PAD + 1);
      put(C_YELLOW "+");
      put_number(marks);
      text(PX + 126, HEAD_Y + TEXT_PAD);
    }
    if (extra) {
      put(C_BLACK "Quest pays ");
      put_number(base + extra);
      put("z (+");
      put_number(extra);
      put("z)");
      text_right(PX + PW - 11, HEAD_Y + TEXT_PAD + 1);
      put(C_PEACH "Quest pays " C_YELLOW);
      put_number(base + extra);
      put("z (+");
      put_number(extra);
      put("z)");
    } else {
      put(C_BLACK "Quest pays ");
      put_number(base);
      put("z");
      text_right(PX + PW - 11, HEAD_Y + TEXT_PAD + 1);
      put(C_PEACH "Quest pays " C_WHITE);
      put_number(base);
      put("z");
    }
    text_right(PX + PW - 12, HEAD_Y + TEXT_PAD);
  }

  for (u32 k = 0; k < OFFERS; k++) {
    card(q, k, fading, alpha);
    if (stamp_age[k] < 0xff) stamp_age[k]++;
    if (flash_age[k] < 0xff) flash_age[k]++;
  }

  window(q, PX, FOOT_Y, PW, FOOT_H, alpha);
  if (!fading) {
    put(closing || taken ? C_YELLOW : C_WHITE);
    put(closing ? "Pact sealed" : taken ? "Seal the pact" : "Hunt without a pact");
    const s32 w = (s32)(columns() * COLUMN);
    text(PX + 16, FOOT_Y + 7);
    if (cursor == OFFERS && !closing) cursor_frame(q, PX + 8, FOOT_Y + TEXT_PAD, w + 16, 18);
  }
  if (!closing) {
    /* The Guild perks' buttons in place of the D-pad's, where they're owned. */
    const int terms_here = HAS(RF_PACT_TERMS) && cursor < OFFERS && offer[cursor].reward < R_JACKPOT;
    if (terms_here) put(I_R C_GREY " Terms  ");
    if (redraws && cursor < OFFERS) {
      put(I_SQUARE C_GREY " Redraw ");
      put_number(redraws);
      put("  ");
    }
    if (!terms_here && !(redraws && cursor < OFFERS)) put(I_DPAD C_GREY " Choose  ");
    put(confirm_icon());
    put(C_WHITE);
    put(cursor < OFFERS ? ((taken >> cursor) & 1 ? " Undo" : " Take") : taken ? " Seal" : " Hunt");
    text_right(PX + PW - 12, FOOT_Y + 7);
  }

  q[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
  printer[PRINTER_GLYPH_W] = glyph_w;
  printer[PRINTER_GLYPH_H] = glyph_h;
  if (rf_ratio_middle_done) rf_ratio_middle_done();
  if (closing && ++since >= end) closing = 0;
}

/* The HUD shows: the window opens, and is drawn from here unless the game is stopped. */
static void hud_hook(u8 *q) {
  if (!game_task_loaded()) return;
  u8 *printer = *rf_printer;
  if (!valid(printer)) return;
  if (noticed) broken_notice(q, printer);
  else if (toast_frames && state == SEALED && !closing) toast_strip(q, printer);
  if (state == PENDING) {
    state = OPEN;
    held_time = *(s32 *)(q + Q_TIME);
    pays = *(s32 *)(q + Q_REWARD);
    swallow = 1;
    lock(1); /* from the next pad read on */
  }
  if (!stopped) draw(q);
}

/* The stick, as the d-pad. */
static u32 stick(const u8 *ctrl) {
  const u8 x = ctrl[CTRL_STICK_X], y = ctrl[CTRL_STICK_Y];
  return (y < 0x30 ? B_UP : y > 0xd0 ? B_DOWN : 0) | (x < 0x30 ? B_LEFT : x > 0xd0 ? B_RIGHT : 0);
}

static void pad(u8 *ctrl) {
  now++;
  /* Out of the quest (the village loads lobby_task where game_task was): the next one is new. */
  if (state != IDLE && !game_task_loaded()) {
    state = IDLE;
    uncurse();
    swallow = 0;
    closing = 0;
    go_on();
  }
  const u16 buttons = (u16)(*(u32 *)(ctrl + CTRL_BUTTONS) | stick(ctrl));
  if (now - drawn > 2) { /* the HUD went: let go */
    if (state == OPEN) state = PENDING;
    closing = 0;
  }
  const u16 pressed = buttons & ~held;
  if (state == OPEN) {
    /* Up and down go between the cards and the foot, and back to the card left. */
    if (pressed & (B_UP | B_DOWN)) {
      if (cursor < OFFERS) {
        card_left = cursor;
        cursor = OFFERS;
      } else {
        cursor = card_left;
      }
      sound(SOUND_MOVE);
    }
    /* Left and right go along the cards, round from one end to the other; the foot is a row of its own. */
    if ((pressed & (B_LEFT | B_RIGHT)) && cursor < OFFERS) {
      if (pressed & B_LEFT) cursor = cursor ? cursor - 1 : OFFERS - 1;
      if (pressed & B_RIGHT) cursor = cursor < OFFERS - 1 ? cursor + 1 : 0;
      sound(SOUND_MOVE);
    }
    /* □ draws the card again (Second Look); R changes its reward (Your Terms). */
    if ((pressed & B_SQUARE) && cursor < OFFERS && redraws) {
      if (redraw(cursor)) {
        redraws--;
        flash_age[cursor] = 0;
        stamp_age[cursor] = 0xff;
        sound(SOUND_CHOOSE);
      } else {
        sound(SOUND_REFUSED);
      }
    }
    if ((pressed & B_R) && cursor < OFFERS && HAS(RF_PACT_TERMS)) {
      if (terms(cursor)) {
        flash_age[cursor] = 0;
        sound(SOUND_MOVE);
      } else {
        sound(SOUND_REFUSED);
      }
    }
    /* Only the disc's confirm button (× EU, ○ JP) takes, puts back and seals; the other does nothing here. */
    if (pressed & (u32)rf_reward_confirm) {
      if (cursor < OFFERS) {
        taken ^= 1u << cursor;
        if ((taken >> cursor) & 1) stamp_age[cursor] = 0;
        sound((taken >> cursor) & 1 ? SOUND_CHOOSE : SOUND_BACK);
      } else {
        sealing = 1;
        if (!taken) sound(SOUND_CHOOSE); /* a pact's cards make their own as they're sealed */
      }
    }
    swallow = 1;
  } else if (closing) {
    if (pressed) closing = 0; /* a press skips the rest of the sealing */
    swallow = 1;
  }
  held = buttons;
  /* Held until every button is up, so the one that sealed doesn't reach the hunter. */
  if (swallow && !buttons && state != OPEN && !closing) swallow = 0;
  lock(swallow);
}

/* A test disc: enough marks, jackpots and Guild Points for every pact perk. */
#define TEST_MARKS 600
#define TEST_JACKPOTS 10
#define TEST_POINTS 1000000

/*
 * No combines: the quest START menu's Combine, the only way to combine in a
 * quest, is greyed, and the game refuses it. Open already when the pact is
 * sealed, it closes the menu. Solo's put back (unbench) comes the same way.
 */
#define MENU_COMBINE 1
static void menu_hook(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  unbench(arg);
  if (!no_combine || m->handled) return;
  if (m->site == RF_MENU_QUEST * 4 + RF_MENU_LABEL) {
    if (m->args[1] == (u32)rf_pact_combine_id) *m->s0 = GREYED;
  } else if (m->site == RF_MENU_QUEST * 4 + RF_MENU_SELECT && (m->args[1] & 0xff) == MENU_COMBINE) {
    m->result = 1; /* refused, with the game's buzz */
    m->handled = 1;
  } else if (m->site == RF_MENU_QUEST * 4 + RF_MENU_RUN && (m->args[1] & 0xff) == MENU_COMBINE) {
    sound(SOUND_REFUSED);
    m->result = RF_BUTTON_START; /* closes the menu */
    m->handled = 1;
  }
}

void rf_pact_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  if ((u32)rf_pact_test == 2) {
    struct rf_save_data *d = rf_save_data();
    if (d->pact_marks < TEST_MARKS) d->pact_marks = TEST_MARKS;
    if (d->pact_jackpots < TEST_JACKPOTS) d->pact_jackpots = TEST_JACKPOTS;
    u32 *points = (u32 *)(s + RF_SAVE_GUILD_POINTS);
    if (*points < TEST_POINTS) *points = TEST_POINTS;
  }
  seed = (u32)s ^ 0x9e3779b9;
  state = IDLE;
  stopped = 0;
  rf_on(RF_HOOK_PAD, pad);
  rf_on(RF_HOOK_QUEST_FRAME, quest_frame);
  rf_on(RF_HOOK_HUD, hud_hook);
  rf_on(RF_HOOK_REWARDS, rewards);
  rf_on(RF_HOOK_MENU, menu_hook);
  rf_on(RF_HOOK_MENU, dry_call);
  rf_add_booster(boost);
}
