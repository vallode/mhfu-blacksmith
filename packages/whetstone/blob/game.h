/*
 * The game's own structs, as the blob reads them: offsets that more than
 * one feature uses, each defined once. A feature keeps its own offsets of
 * these structs, and of others, when it's the only one to use them.
 * Included by rf.h.
 */
#ifndef RF_GAME_H
#define RF_GAME_H

/* The table of texture files that stay loaded (its base in a global): {u32 set, file, bytes} each. */
#define RESIDENT_SETS_AT 0x83c030u
#define RESIDENT_SETS 512u

/* The text printer (the HUD's print routines take it). */
#define PRINTER_GLYPH_W 0x12c
#define PRINTER_GLYPH_H 0x12d
#define PRINTER_COLOUR 0x12e   /* u8: the current colour, the ~C code's number */
#define PRINTER_LAYER 0x12f    /* 0 to 5: the HUD's layers 9 to 14 */
#define PRINTER_LINE_H 0x15f
#define PRINTER_COLOURS 0x168  /* u32 each, red first, no alpha: the colours by number, up to 47 drawn */

/* The HUD object (the global rf_hud and the like; the hooks' argument). */
#define HUD_HUNTER 0x530        /* the hunter the HUD shows */
#define HUD_LAYER 0x534         /* the layer the HUD draws into: 9 to 14, drawn in order */
#define HUD_LAYER_FIRST 9       /* the HUD's first layer, the printer's layer 0 */
#define HUD_MENU_OPEN 0x52d
/*
 * u8: 1 turns the HUD off, as the quest START menu's Options do (their first
 * setting); the HUD's update copies it to +0x5db every frame, which its gauges,
 * map and item bar layers test. Zeroed as a quest's HUD is set up.
 */
#define HUD_OFF 0x5dc
/* u8: the HUD is off this frame: HUD_OFF's copy, but 0 while the hunter holds L to pick an item (+0x614 bit 0). */
#define HUD_OFF_NOW 0x5db
#define HUD_HELP 0x5e8          /* flags of what's under the menu */
#define HELP_BAR 4              /* its help bar shows */
#define HUD_HELP_MESSAGE 0x5fc  /* the help bar's message: the game sets it to the cursor's */
#define HUD_HELP_FROM 0x5fe     /* u8: whose messages the help bar's are */
/* The page a START menu entry opened: three bytes, each page's own (whether a row is open, its cursor ...). */
#define HUD_PAGE 0x57e
/* u32: 2 hides the gauges (the gauge routine checks it too), 0x10 the sharpness */
#define HUD_FLAGS 0x1194
#define HUD_STATE 0x120a        /* the reward screen's state */
#define HUD_CURSOR 0x120c       /* the reward screen's cursor */
/* u8: how Quest Info lists the goals; bit 0: one number, of no goal's (a Paw Pass hunt's) */
#define HUD_INFO_FLAGS 0x5e6
#define INFO_ONE_NUMBER 1
#define INFO_DRAGONS 2 /* the elder dragons' goals only */
#define INFO_EACH 4    /* the quest's own monsters (track 0's) one by one */
#define INFO_LAYOUT 0x584 /* the HUD's u8: how Quest Info lists the goals */
#define LAYOUT_HUNT 0     /* "Monsters Hunted:" */
#define LAYOUT_SLAY 1
#define LAYOUT_DELIVERY 2
#define HUD_COMRADE 0x1218      /* the reward screen's Comrade */
#define HUD_QUEST 0x1220        /* the quest object, QUEST_* */

/* The quest object, at HUD + HUD_QUEST (a hook's `q` is often the HUD: q + HUD_QUEST + QUEST_*). */
/* u8: 0 under way, 1 over (completed or timed out: the banner and wait), 2 to the rewards */
#define QUEST_STATE 0x0
#define QUEST_OVER 1 /* its state from the hunt's end to the rewards */
#define QUEST_STEP 0x1
#define QUEST_WAIT 2 /* that state's step that waits for the rewards */
#define QUEST_FAILED 0x6       /* u8: 0 under way, 3 cleared, 5 and 6 failed (6 by faints) */
#define QUEST_TIME 0x10        /* s32: ticks left, counting down, 30 a second */
/* s32: the zenny reward, and what's paid; a faint takes QUEST_PENALTY off it */
#define QUEST_REWARD 0x14
#define ZENNY_MAX 999999 /* the most a mod puts its reward up to: the screens' six digits */
#define QUEST_PENALTY 0x18     /* s32 */
#define QUEST_FLAGS 0x28       /* what kind of quest it is */
#define QUEST_HEADER 0x4c      /* the quest file, loaded */
#define QUEST_FILE 0x50        /* the quest file */
/*
 * the reward tables the reward roll reads, inside the file: u16 kind, u8, u8 draws, u32 items;
 * until a kind of 0xFFFF
 */
#define QUEST_REWARDS 0x5c
#define QUEST_LATE 0x12d       /* s8: the supplies' SupplyCond while they wait */
#define QUEST_SLAIN 0x29c      /* u16 per emID */
#define QUEST_CAPTURED 0x350   /* u16 per emID */
#define QUEST_BROKEN 0x5c2     /* u8 per emID: its break bits */
#define QUEST_COUNTDOWN 0x710  /* s32: frames, 30 a second */
/* {u32 1, u32 0, u32 small records, u32 large records}, offsets from the file; to +8 == 0 */
#define QUEST_LOAD_LIST 0x71c
#define QUEST_LOAD_WORDS 4
#define QUEST_GOALS 0x728      /* four: left, then as set; {u32 flags, u16 id, s16 count} */
#define QUEST_GOALS_SET 0x738  /* the two as set */
#define QUEST_GOALS_NEEDED 0x67c /* u8: the file's QFILE_GOALS_NEEDED */
#define QUEST_TRACK 0x768      /* track 0: T_* */
#define QUEST_TRACK_BYTES 0x2c /* and track 1 after it */
#define Q_PHASE 0x20    /* s8: which of the quest's monsters are out, the set of small ones too */
#define Q_WARNINGS 0x83 /* the time warnings left (at 10 and 5 minutes) */
#define WARNING_TICKS 9000
/* What the game has it at for a clock of `ticks`. */
static inline u8 rf_warnings_left(s32 ticks) {
  const s32 w = (ticks - 1) / WARNING_TICKS;
  return (u8)(w > 2 ? 2 : w < 0 ? 0 : w);
}
#define Q_GIVEN 0x61c    /* break rewards given, per emID */
/* u32: the hunters there by place, the first round in bits 0-3 and the second in 4-7 */
#define Q_READY 0x110

/* A track (44 bytes): record pointers, emIDs, quantities, count, current, ..., load requested. */
#define T_RECORD 0x0
#define T_EM 0x14
#define T_QUANTITY 0x19
#define T_COUNT 0x1e
#define T_CURRENT 0x1f
#define T_REQUESTED 0x25
#define WAVES 5

/* A reward table (QUEST_REWARDS): REWARDS_BYTES each. */
#define REWARDS_BYTES 8
#define REWARDS_MAIN 0x8000  /* the main table's kind */
#define REWARDS_END 0xffff   /* the kind after the last */
#define REWARDS_DRAWS 3      /* u8 */
/*
 * u32: its items, an offset in the quest file: { u16 chance, u16 item, u16 amount } until a
 * chance of 0xFFFF
 */
#define REWARDS_ITEMS 4

/* The quest file (QUEST_FILE), and its spawn records. */
#define QFILE_SUPPLIES 0x08 /* the supply list's offset: { u16 item, u16 amount } until an item of 0 */
#define QFILE_TABLES 0x0c   /* the reward tables' offset: REWARDS_BYTES each, until a kind of 0xFFFF */
#define QFILE_LARGE 0x14    /* the large monster tables */
#define QFILE_SMALL 0x18    /* the small monsters' */
#define QFILE_POINTS 0x3c   /* the points a clear earns */
#define QFILE_RANK 0x44     /* u8: 2 High Rank, 5 G Rank, else Low */
#define RANK_HIGH 2
#define RANK_G 5
#define QFILE_TYPE 0x4c     /* u32: 2 a delivery; QFILE_TYPE_STORY */
#define QFILE_TYPE_STORY ((1u << 25) | (1u << 26))
#define QFILE_FEE 0x50
#define QFILE_REWARD 0x54   /* zenny */
#define QFILE_PENALTY 0x58
/* s32: the time limit in ticks, which the game's clock and Quest Info's time spent measure from */
#define QFILE_TIME 0x5c
#define QFILE_STRINGS 0x60  /* LangPTRs: 7 offsets of StringPTRs blocks (src/game/quest-text.ts) */
#define QFILE_ID 0x64       /* u16: the quest's ID */
#define QFILE_STARS 0x66
#define QFILE_MAP 0x68
#define QFILE_GOAL 0x6c     /* two of, as the game reads them: {u32 flags, u16 id, s16 count} */
#define GOALS 2             /* how many: the file's and the quest object's */
#define GOAL_HUNT 1          /* a goal's flags: a monster's, by kill or capture */
#define GOAL_BREAK 0x4004    /* ... and a part to break: `id` the species, its count the bit of QUEST_BROKEN */
#define GOAL_SET 0x10        /* in the quest object's: the goal is there */
#define GOAL_DELIVERY_FILE 2 /* the file's flags for a delivery */
#define QFILE_GOALS_NEEDED 0x6a /* u8: 1 the first, 2 both; 3 either (src/patches/alternative-goals.ts) */
#define QFILE_TARGET 0x70   /* the first goal's ID */
/* the arena sets (the School's own gear): an offset, 0 on a quest the hunter brings their own to */
#define QFILE_ARENA 0x7c
#define SPAWN_LEFT 0x4    /* s8: how many of it are to come, the one out included: a kill or capture takes one */
#define SPAWN_PLACE 0x1c  /* rotation, then x, y, z */
#define SPAWN_LEVEL 0x5  /* u8 */
#define SPAWN_STAGE 0x8  /* u16 */
#define SPAWN_INDEX 0x2c /* u16: its number in the quest */
#define SPAWN_STATE 0x2e  /* s16: 2 to come, 1 or 4 slain, SPAWN_CAPTURED */
#define SPAWN_CAPTURED 8  /* set by a capture */
#define SPAWN_HP 0x32
#define SPAWN_SLOT 0x34   /* the unit slot it's out in, 0xff before */
#define SPAWN_BYTES 0x3c

/* The monster manager: up to 20 monsters in the hunter's area, large and small, and the clouds. */
#define MANAGER_SLOTS 20
#define MANAGER_MONSTERS 0x1220  /* u8 *[MANAGER_SLOTS] */
#define MANAGER_CLOUD_SLOTS 32
#define MANAGER_CLOUDS 0x108
#define CLOUD_RADIUS 0x10        /* f32, after its x, y, z */
#define CLOUD_KIND 0x16          /* u8 */
#define CLOUD_DUNG 2             /* the kind a Dung Bomb leaves */
#define CLOUD_AREA 0x18          /* u16 */

/* Areas, by stage ID. */
#define AREA_KITCHEN 0x0d
#define AREA_FARM 0x2e
#define AREA_HOUSE 0x42
#define AREA_HALL 0x55   /* the Gathering Hall */
#define AREA_POKKE 0x8b  /* Pokke Village */
/*
 * An area at or past this isn't one (0xFFFF between areas): game_task's per-stage table (EU
 * 0x09CE5008) has this many entries.
 */
#define MAX_AREA 268

/* The town object's state, an s32 at its start, with the hunter free (12: its START menu). */
#define TOWN_FREE 0

/* The unit manager. */
#define UNITS_SLOTS 0xc  /* 6 unit pointers, by place in the party: the player's own is SAVE_HUNTER's, 0 offline */

/* A unit: monsters, hunters and Comrades share the layout. */
#define UNIT_FLAGS 0x4           /* bit 0: active in the hunter's area (the map's test checks it) */
#define UNIT_HIDDEN 0x4          /* of them: not drawn */
#define UNIT_WORLD (UNIT_PLACE - 0x30) /* its world matrix, 4 x 4, row vectors: its last row is the place */
#define UNIT_PLACE 0x40          /* f32 x, y, z: where code puts it */
#define UNIT_MATERIALS 0x58      /* its model's materials, its own copy: MATERIAL_BYTES each */
#define MATERIAL_BYTES 16
#define UNIT_JOINTS 0x190        /* its joints' array, JOINT_BYTES each */
#define UNIT_JOINT_COUNT 0x1a4   /* u32: how many (rf_monster_joints, monsters.h) */
#define UNIT_POSITION 0x200      /* f32 x, y, z: UNIT_X, UNIT_Y, UNIT_Z */
#define UNIT_X 0x200             /* f32 */
#define UNIT_Y 0x204             /* f32 */
#define UNIT_Z 0x208             /* f32 */
#define UNIT_TARGET 0x650        /* f32 x, y, z: where another player's hunter, or a ghost, is to go */
#define UNIT_FACING 0x1f4        /* u32: 0x10000 a turn, 0 along +z, 0x4000 +x; its low half is the angle */
#define HUNTER_HEADING 0x320     /* u16, a hunter's: the way the stick sends them, which UNIT_FACING turns to */
#define UNIT_SLOT 0x1e4          /* u8: its slot */
/* A unit's life: set to UNIT_GONE, as its own death does at its end, the game takes it away. */
#define U_LIFE 0x1d4
#define UNIT_GONE 3
#define UNIT_TYPE 0x1e8          /* u8: a monster's emID, TYPE_COMRADE, or a hunter's weapon class */
#define TYPE_COMRADE 12
/* The weapon classes (WepTypeID). */
#define GS 0
#define HBG 1
#define HAMMER 2
#define LANCE 3
#define SNS 4
#define LBG 5
#define DB 6
#define LS 7
#define HH 8
#define GL 9
#define BOW 10
#define UNIT_KIND 0x1e9          /* u8: 0 for hunters and Comrades */
#define MONSTER_STATUS_PAUSE 0x4c0 /* s8: frames until statuses build again */
/*
 * u8, online: 1 on the one console that runs a large monster (the first hunter's in its area),
 * which takes every hunter's hits off it; 0 on the others. 1 offline, and on small monsters,
 * which each console runs itself.
 */
#define MONSTER_CONTROLLED 0x6db
#define UNIT_SCALE 0x220         /* f32: the model's size */
/*
 * u8: a hit waiting for its reaction, which the unit's next step answers (and a hunter or
 * Comrade at 0 health answers with a faint); UNIT_HIT_BY the unit whose attack it was (0 for a bomb's blast),
 * UNIT_HIT_ATTACK the attack object, and UNIT_REACTION the attack's reaction
 */
#define UNIT_HIT 0x285
#define UNIT_HIT_ATTACK 0x2f0
#define UNIT_HIT_BY 0x2f4
#define UNIT_REACTION 0x3ca      /* u16 */
/*
 * u8: the running action's group: 0 standing (turning in place and the like), 1 movement, 2
 * posture (take-off, landing)
 */
#define UNIT_ACTION_GROUP 0x298
#define GROUP_FLIGHT 2           /* a monster's moves in the air, taking off and landing among them */
#define GROUP_DOWN 3             /* a hunter fainted, until the cart has given the health back */
#define GROUP_GESTURE 6          /* a hunter's Wave, Bow and the rest */
#define UNIT_ACTION 0x299        /* u8: the action's ID */
#define UNIT_STEP 0x1d5          /* u8: the running action's step: 0 until its first frame, which starts its motion */
#define UNIT_AREA 0x29a          /* u16: its area, the stage ID: AREA_* out of a quest */
#define UNIT_HP 0x2e4            /* s16: health */
#define UNIT_ROLL 0x322          /* u16: its action's or move's random number, sent with it online */
#define UNIT_MOTION_FRAME 0x90   /* f32: its first animation channel's frame, two a game frame as a rule */
#define UNIT_MOTION_SPEED 0x94   /* f32: how far that channel goes a frame */
#define UNIT_MOTION_STATE 0xbc   /* u16, that channel's: */
#define UNIT_MOTION_PLAYING 1    /* of it: the animator is playing a motion */
#define UNIT_MOTION_LOOPS 2      /* of it: the motion loops */
#define UNIT_MOTION_BLENDING 0xbe /* s8: not 0 while the last motion blends into it, at its first frame */
/* u16: the motion record + 1000; a hunter's lower body, then upper */
#define UNIT_MOTION 0x324
/* A hunter's motion, as the game's motion call (EU 0x088D5C34) sets it: the upper body's ID is
 * the lower's + 100, then u16 start frames and blends, lower then upper, and clearing the flags'
 * load bits has the animator load it. */
#define UNIT_MOTION_UPPER 100
#define UNIT_MOTION_START 0x32c
#define UNIT_MOTION_BLEND 0x334
#define UNIT_MOTION_FLAGS 0x614
#define UNIT_MOTION_LOAD 0x180
#define ITEM_BARRED 1 /* one of a hunter's: L held to pick an item, when only the stick and R get through */
/* f32: the animator step (EU 0x088D5C7C) multiplies most motions' 2.0 rate by it; the action
 * change sets it back to 1.0. */
#define HUNTER_MOTION_SPEED 0x69c
#define UNIT_HP_RED 0x41c        /* s16: the red bar, which a heal raises with the health */
#define UNIT_HP_MAX 0x41e        /* s16: the most health */
#define UNIT_STATUSES 0x424      /* u16: a bit each (buff-timers.c); a quest's name plate reads a u32 */
#define UNIT_SONGS 0x6cc         /* u32: a bit a horn song (buff-timers.c) */
#define UNIT_HP_MAX_OWN 0x1142   /* s16: the most without a horn's song, put back as one ends (EU 0x09A69DF0) */
#define PERSON_FLAGS 0x111c      /* u32, a hunter's and a Comrade's (not UNIT_FLAGS) */
#define PERSON_UNDERGROUND 0x400 /* a Comrade's: burrowed away, to rest or beaten; no flute reaches it */
/* u16, frames left of a flute's or a seed's attack and defense */
#define PERSON_ATTACK_TIME 0x3d6
#define PERSON_DEFENSE_TIME 0x3da

/*
 * A Felyne Comrade's unit. The moves it has learned are bits of a u32, set as it spawns (game_task
 * EU 0x09A743CC). Its move picker (EU 0x09A76D30 to 0x09A7700C, the same on US, JP and FUC) tests
 * the horns' bits and starts the horn as UNIT_ACTION 4 to 7. The horns reach the owner wherever
 * it stands: the healing horns call its health change, and the Demon and Armor horns write its
 * attack and defense up (+0x3D4, +0x3D8).
 */
#define CM_SKILLS 0x11e0
#define CM_OWNER 0x1214 /* its hunter */
#define CM_STATE 0x120c /* u8: its action's step. A horn's is 1 as it plays, 2 once its song has sounded */
/* The Comrade's skills, by bit (CS_FAINT: faster heal ticks while down or resting). */
enum {
  CS_HEAL_HORN = 1, CS_DEMON_HORN, CS_ARMOR_HORN, CS_BARREL, CS_FAINT, CS_ROB = 7, CS_HYPERDRIVE = 9,
  CS_FIRE = 10, CS_WATER, CS_THUNDER, CS_ICE, CS_DRAGON, CS_PARALYSIS, CS_POISON, CS_SLEEP,
  CS_ELEMENT_UP, CS_STATUS_UP, CS_BIG_HEAL_HORN, CS_HEALTH_UP, CS_AFFINITY = 24, CS_BOMB_UP = 25
};

/* A carve spot's record: the carves left (u16; 0xFF never runs out). */
#define CARVE_SPOT_COUNT 0x12

/* A hunter unit. */
#define MAX_HUNTERS 4               /* in a quest */
#define HUNTER_STEP 0x1d5
#define HUNTER_INDEX 0x1e6          /* u16: the hunter's player slot */
#define HUNTER_TARGET 0x2f4         /* the monster attacking it */
#define HUNTER_IFRAMES 0x35e        /* u16: roll/evade invincibility frames */
#define HUNTER_TIMER 0x414          /* u32 */
#define HUNTER_STATE 0x48c          /* u32: with HUNTER_NO_GATHER, ○ neither gathers by hand nor carves */
#define HUNTER_NO_GATHER 0x100
#define HUNTER_PRESSED 0x484        /* u32: the buttons pressed this frame */
#define HUNTER_ARMOR 0x4f4          /* five records: legs, head, chest, arms, waist; first byte 0 with none on */
#define HUNTER_ARMOR_BYTES 12
#define HUNTER_ARMOR_ID 2           /* u16, in a record */
#define HUNTER_DEFENSE 0x422        /* u16: what Status shows, skills, items and meals included */
#define HUNTER_SKILLS 0x676         /* the active armor skills: six activation IDs, 0 for none */
#define HUNTER_STICK 0x49e          /* u16: how far the stick is tilted, which a run needs */
/* u8: the equipped weapon's box type, EQUIPMENT_MELEE or EQUIPMENT_RANGED */
#define HUNTER_WEAPON_KIND 0x4e9
#define HUNTER_WEAPON_ID 0x4ea      /* u16: the equipped weapon's ID in its class */
#define HUNTER_POINT 0x554          /* the interaction point it's at, in town */
#define HUNTER_CONTROL 0x410        /* u32 */
#define HUNTER_STAMINA 0x55a        /* s16 */
/* s16: the bar's length; set at the quest's start and after a cart */
#define HUNTER_SHARPNESS_MAX 0x60c
#define HUNTER_STAMINA_MAX 0x62e    /* s16 */
/* s8: attack and defense until a faint, the meal's at the quest's start, then the most a drink gives */
#define HUNTER_DEMONDRUG 0x38a
#define HUNTER_ARMORSKIN 0x38b
#define HUNTER_SHOT 0x55c           /* u8: the ammo or coating, a ShotCoat bit: a bow's is the chosen one's, loaded or not */
#define HUNTER_SHOT_CHOSEN 0x686    /* u16: its pouch slot chosen, 0xFF for none; the game's sort keeps both */
#define HUNTER_SHOT_LOADED 0x5f6    /* u8: and the one loaded, 0xFF for none */
#define HUNTER_SHOTS_LEFT 0x646     /* s16: what the game counts of that shot to reload from */
#define HUNTER_SHOTS_IN 0x67c       /* u8: shots in the gun */
#define HUNTER_POUCH_SLOT 0x648     /* u16: the pouch slot in hand */
#define HUNTER_TOOL 0x694           /* u16: the item in use */
/* u16, quest frames left of each drink */
#define HUNTER_COOL_TIME 0x624
#define HUNTER_HOT_TIME 0x626
#define HUNTER_IMMUNIZER_TIME 0x628
#define HUNTER_DEFENSE_DOWN 0x110e  /* s16: its frames left */
/* s16: what's left; a hit's wear takes some off (game_task's sharpen) */
#define HUNTER_SHARPNESS 0x10f2

/* A monster unit. "By hunter": an array, a hunter's index into it. */
/*
 * u16: size in percent, rolled from the quest (src/game/spawns.ts); read by kill/capture for
 * Guild Card crowns
 */
#define MONSTER_SIZE 0x274
/*
 * u8: 0 on the ground, 2 in the air, 4 under the surface (game_task's Cephadrome and Cephalos, em14,
 * em21, em75 and em83: in sand, water, lava or the ground). Other species burrow without it.
 */
#define MONSTER_POSTURE 0x280
#define POSTURE_AIR 2
#define POSTURE_UNDER 4
#define MONSTER_SURFACE 0x2a0       /* f32: the height of the floor over or under it */
#define MONSTER_DEST_AREA 0x2e0     /* u16: the area it's walking or flying to */
#define MONSTER_DEFENSE 0x384       /* f32: the part damage's multiplier */
#define MONSTER_PAINTED 0x3d0
#define MONSTER_PAINT_TIME 0x3d2
#define MONSTER_ZONES 0x481         /* s8 */
#define MONSTER_HITS 0x482          /* s16 by hunter: changes with each hit */
/*
 * s8: frames, 30 as it's put to sleep (sleep-grace.c holds it up for longer). Above 0 its statuses
 * don't build, no hit wakes it or gets a reaction, and it can't be killed
 */
#define MONSTER_STATUS_PAUSE 0x4c0
#define MONSTER_RECORD 0x4ac        /* s16: its record's SPAWN_INDEX */
/* s16: what a frame's hits built of each status, and how much it takes for it (below 1: immune) */
#define MONSTER_SLEEP 0x38c
#define MONSTER_POISON 0x390
#define MONSTER_PARALYSIS 0x392
#define MONSTER_SLEEP_MOST 0x444
#define MONSTER_POISON_MOST 0x450
#define MONSTER_PARALYSIS_MOST 0x456
#define MONSTER_STATUSES_IN 0x522   /* u8: the statuses it's in */
#define STATUS_ASLEEP 0x02
#define STATUS_PARALYSED 0x08
#define STATUS_KNOCKED_OUT 0x10
#define MONSTER_THINK 0x4b5         /* u8: the AI picks its next move the next frame */
#define MONSTER_AWARE 0x4b9         /* u8: 1 once it has noticed hunters */
#define MONSTER_AWARE_TIMER 0x4be   /* s16: frames it stays aware once it isn't engaged */
#define MONSTER_RESUME_FLAGS 0x4c1  /* u8: a change of awareness keeps its two high bits */
#define MONSTER_RATE 0x4b0          /* f32: its animations' speed, 1.0 as made; rage raises it */
#define MONSTER_AI_ROOT 0x4c8
#define MONSTER_RESUME 0x4cc        /* where its AI goes on after this move */
#define MONSTER_3F_RESUME 0x4fc     /* where its AI goes on after an op 3F exit path */
#define MONSTER_AI_STATE 0x500      /* u16: its AI's state */
#define MONSTER_ENGAGED 0x503       /* u8: a bit per hunter it's engaged with */
#define MONSTER_ROUTE_AREA 0x504    /* u16: the area the route op names, in mode 3 only: else an index in MONSTER_ROUTE_AREA2's list, or a unit */
#define MONSTER_ROUTE_MODE 0x506    /* u16: the route op's mode: 2 a place in the area, 3 an area (chase.h) */
#define MONSTER_ROUTE_AREA2 0x508   /* u16: the same, kept for the step op: else which of the species' lists, read with no check */
#define MONSTER_SEEN 0x513          /* u8: a bit per hunter */
/* s16 by hunter: frames until it gives up if it can't see them */
#define MONSTER_ENGAGE_TIMER 0x514
#define MONSTER_MOVE_PRIORITY 0x53d /* u8: the standing call to move on's priority */
#define MONSTER_CAME_FROM 0x53e     /* u16: the area it came from */
#define MONSTER_ROUTE_GOAL 0x540    /* u16: the step op's remembered goal, 0xFFFF none */
#define MONSTER_MOVE_CALL 0x544     /* u8: 1, a call to move on standing */
#define MONSTER_MOVE_REASON 0x545   /* u8: the species' reason for it */
#define MONSTER_LIMP 0x546          /* u8: limping, which the game sends off to rest */
#define MONSTER_AILMENT 0x521       /* u8: AILMENT_*; a monster resting by itself has none */
#define AILMENT_ASLEEP 2            /* 1 is tranquilized */
#define AILMENT_PARALYSED 4
#define AILMENT_OUT 5
/* s16: frames in an area before it answers a call to move on (op 29) */
#define MONSTER_CALL_WAIT 0x54e
#define MONSTER_ROW 0x4bc           /* s8: its difficulty row */
/* s16: frames it stays in this area while aware; at 0 it leaves */
#define MONSTER_AREA_TIMER 0x550
/* s32 by hunter: at 9000 it stays engaged */
#define MONSTER_AGGRO 0x554
#define MONSTER_RAGE_LEFT 0x56c     /* s16: frames of rage left */
#define MONSTER_RAGE_NEEDED 0x570   /* s16: the rage meter's threshold */
#define MONSTER_FLINCH 0x580        /* s16 a part, 8 apart: damage until it flinches */
/*
 * s8: in a trap. Being held sets them to 5 each frame (falling in a pitfall,
 * 50 once), and they count down by themselves after. The game's own "already
 * in a trap" test (EU 0x09AD8588) is either.
 */
#define MONSTER_IN_PIT 0x5f0
#define MONSTER_IN_SHOCK 0x5f2      /* a capture's collapse too */
#define MONSTER_FLAGS 0x638         /* u32: MONSTER_ENRAGED */
#define MONSTER_ENRAGED 0x20
#define MONSTER_SUSPICION 0x688     /* s32 by hunter: a hunter near it, while unaware */
#define MONSTER_NEAR 0x6d8          /* u8: a bit per hunter */
/*
 * u8: Whetstone's own, no code of the game reads or writes it: FOLLOWS while it follows a hunter
 * into another area, so the game doesn't pin it where it stands (src/patches/chase.ts, chase.h).
 * FOLLOWS_NONE lifts that alone: aware of a hunter it can't follow, it goes about its own business.
 */
#define MONSTER_FOLLOWS 0x747
#define FOLLOWS 2 /* neither is 1: the patched test compares it with MONSTER_AWARE ^ 1 */
#define FOLLOWS_NONE 3
#define MONSTER_SPEED_BONUS 0x769   /* u8: % added to its animation speed; moves set and clear it */

/* game_task's species table (rf_em_chunks): EM_CHUNK_BYTES a species, by emID. */
#define EM_CHUNK_BYTES 0x1d0
#define EM_CHUNK_ZONES 0x10c   /* its hitzone tables */
#define EM_CHUNK_ENGAGE 0x146  /* s16: frames it stays engaged without seeing the hunter */
#define EM_CHUNK_AWARE 0x148   /* s16: frames it stays aware once it isn't engaged */
#define EM_CHUNK_SET 0x14f     /* the species' stat set: 0 for small monsters */
#define EM_CHUNK_DATA 0x158    /* the species' data in its overlay (movement table at +0x18) */
/* In the species' data: op 3F's movement table, {s16 area, s16 count, entries} each, 0xFFFF last. */
#define DATA_MOVES 0x18
#define EM_CHUNK_WALKS 0x15c   /* its walks between areas, per map; 0 for one that only uses op 3F */
#define EM_CHUNK_RAGE 0x1ac    /* the species' rage parameters, or 0: s16 threshold first */

/* A joint, in UNIT_JOINTS. */
#define JOINT_BYTES 0x250
#define JOINT_MATRIX 0xd0  /* the joint's world matrix, row vectors: its place at [12..14] */

/* The camera's renderer (the global rf_camera and the like). */
#define CAMERA_SUBJECT 0xa84     /* the entity the camera follows: the hunter */
#define CAMERA_VIEW 0xb80        /* the view matrix, 4 × 4, row vectors */
#define PROJECTION_DEPTH 0xc38 /* f32: its projection's term a point's depth comes from, with the point's own */
#define CAMERA_PROJECTION 0xc00

/* The scene (a draw hook's first argument). */
#define SCENE_BUCKETS 0x1bc

/* The pad object. */
#define PAD_LOCK 0x17  /* 1 while shops and dialogues have the buttons */

/* The stage manager. */
#define STAGE_MAP 0x284  /* u32: the quest's map ID */

/* A gathering point: NODE_BYTES each, until an x of -1.0. */
#define NODE_BYTES 24
#define NODE_END 0xbf800000u  /* -1.0 */
#define NODE_COUNT 0x12       /* u16: gathers left; NODE_ENDLESS and up never drops */
#define NODE_ENDLESS 0xff
#define NODE_KIND 0x14
#define NODE_HAND 0
#define NODE_MINE 3
#define NODE_BUG 4
#define ZONE_FISHING 0x17

/* The players table, at the start of the save (SAVE_HUNTER is the local hunter's place in it). */
#define PLAYERS_COUNT 6
#define PLAYERS_FIRST 0x30  /* the first record; its +0 (u8) is "present" */
#define PLAYER_BYTES 0x8c
#define PLAYER_SEX 0x10     /* u8: 0 male, 1 female */
/* EQUIPPED_PIECES of EQUIPMENT_BYTES: the weapon, then the armor, legs, head, chest, arms, waist */
#define PLAYER_EQUIPMENT 0x30
#define PLAYER_ID 0x81      /* the hunter ID, PLAYER_ID_BYTES */
#define PLAYER_ID_BYTES 8

/*
 * The net manager's lists of the hunters in a lobby (NET_MEMBER_LISTS):
 * NET_MEMBERS each. A member's +0x20 is its player record's +0x10, so the
 * record's +0 would be at NET_MEMBER_RECORD. NET_JOIN_RECORD is where the
 * local hunter's record's +0 would be as they joined with it: the game puts
 * that copy over their member in the first list when a join's list arrives.
 */
#define NET_MEMBER_LISTS {0x57c, 0x89c, 0xbc0}
#define NET_MEMBERS 4
#define NET_MEMBER_BYTES 0xc8
/* The game's session with its party on an online quest. */
#define SESSION_HUNTERS 0x22 /* u8: as it began */
#define SESSION_OWN 0x23     /* u8: this game's place */
#define SESSION_NOW 0x78     /* f32: seconds */
/* A quest departing: the table of the connects to its hunters, one each. */
#define LINK_BYTES 0x20
#define LINK_BEGAN 8 /* f32 */
#define LINK_MAC 0xc
#define LINK_UP 6 /* its state, the first word */
#define NET_MEMBER_RECORD 0x10
#define NET_JOIN_RECORD 0x28
/* The net manager's word of requests under way, one of them joining; and its byte that the net failed: the hall says so and walks the hunter out. */
#define NET_BUSY 0x12c0
#define NET_FAILED 0x1afc

/* A peer (SceNetAdhocctlPeerInfo): next, nickname[128], MAC, 2, flags, u64 last heard. */
#define PEER_BYTES 152
#define PEER_MAC 132

/* The lobby's queue of hunters to draw: LOBBY_QUEUE_BYTES a slot. */
#define LOBBY_QUEUE_SLOTS 8
#define LOBBY_QUEUE_BYTES 0x84
#define LOBBY_QUEUE_TYPE 0
#define LOBBY_QUEUE_PLAYER 4
#define LOBBY_QUEUE_RECORD 8
#define LOBBY_QUEUE_STATE 0x420
#define LOBBY_SPAWN 1           /* a type: spawn the hunter */
#define LOBBY_RECORD_FROM 0x10  /* the part of the player record the queue carries */
#define LOBBY_RECORD_TO 0x8c    /* past the hunter ID's last byte, +0x88 */
#define LOBBY_CLASS_DRAW 0xc    /* the lobby hunter's vtable: its draw slot */

/* sceNetAdhocctlGetState's. */
#define CTL_DISCONNECTED 0
#define CTL_CONNECTED 1

/* The netconf dialog's parameters (pspUtilityNetconfData). */
#define NETCONF_ACTION 0x30
#define NETCONF_CONNECT 2
#define NETCONF_JOIN 5
#define NETCONF_ADHOC 0x34  /* pspUtilityNetconfAdhoc *: the group's name, 8 bytes */

/* The town, and the smithy's object in it. */
#define TOWN_SMITHY 0x40
#define S_VIEWER 0x2b    /* the viewer's state: 0 while its model shows, 1 while it's hidden */
#define S_LOADING 0x2c   /* and 0, or while its model loads: 1 to ask for it, 2 until it's there */
#define S_ASKED 0x9e1a   /* u8: a list has asked for the model of what its cursor is on */
#define TOWN_QUEST_TAKEN 0x12d91  /* u8: a quest is taken */
#define SMITHY_LIST 0x10       /* the list shown: 16 bytes a weapon */
#define SMITHY_SLIDE 0x18      /* the list's windows' slide, in frames: 6 when they're in */
#define SMITHY_TASK 0x20       /* 0 start, 1 greeting, 2 running (its menus), 3 farewell, 4 exit */
#define SMITHY_TASK_RUNNING 2
/* the running task's screen: 0 builds the first menu, 1 runs it, 2 the second, 6 the list */
#define SMITHY_STEP 0x21
#define SMITHY_STEP_MENU1 1
#define SMITHY_STEP_MENU2 2
#define SMITHY_STEP_LIST 6
#define SMITHY_INFO 0x22        /* □'s info window over the list or box: 1 shown, 2 on its way out */
#define SMITHY_SCREEN 0x23
#define SMITHY_DECORATIONS 3   /* a SMITHY_SCREEN */
#define SMITHY_MENU1 0x24      /* the first menu's cursor: 0 Weaponcraft, 1 Armorcraft */
#define SMITHY_MENU2 0x25      /* the second's: 0 Create, 1 Improve */
#define SMITHY_ROWS 0x27       /* a menu's rows */
#define SMITHY_FLAGS 0x4c      /* u32: 4 Improve's box shows, not its list */
#define SMITHY_FLAG_BOX 4
#define SMITHY_LIST_PAGE 0x32
#define SMITHY_LIST_ROW 0x3c
#define SMITHY_CURSOR 0x40     /* into the list */
#define SMITHY_COUNT 0x48
#define SMITHY_QUIET 0x50      /* no "box full" card */

/* The save (rf_save and the like; RF_SAVE_* in rf.h are more of it). */
/*
 * u8: the local hunter's index. Never read it as a u32, which the game doesn't: as the
 * PSP goes to sleep its power callback sets bit 0 of +0x2A (EU 0x088DE560), until it wakes.
 */
#define SAVE_HUNTER 0x28
/* the reward box; during a quest, the supply box's copy: BOX_SLOTS of { u16 item, u16 amount } */
#define BOX_SLOTS 32
#define SAVE_REWARDS 0x390
#define SAVE_SUPPLIES 0x410 /* u32[2]: a bit a slot taken from the supply box, which keeps its item */
/* where what a save file holds starts: the character (its sex, voice and face) */
#define SAVE_FILE 0x4a0
#define SAVE_FILE_BYTES 0x6a938     /* and how much of the save from there is in its file */
#define SAVE_EQUIPMENT 0x548       /* the equipment box: EQUIPMENT_SLOTS of EQUIPMENT_BYTES */
#define SAVE_ITEM_BOX 0x3428       /* the item box: ITEM_BOX_SLOTS of { u16 item, u16 amount } */
#define SAVE_POUCH 0x43c8
/* the pouch a quest uses, copied from SAVE_POUCH and back; with pouch-slots.c in, rf_pouch_live's instead */
#define SAVE_LIVE_POUCH 0x6aea6
/* EQUIPPED_PIECES equipment box slots, the weapon's first; 0xFFFF for none */
#define SAVE_EQUIPPED 0x44c0
#define SAVE_CAPTURED 0x44cc
#define SAVE_SLAIN 0x46e8
/* u16 by emID: the Guild Card's record sizes, in percent (0 for none) */
#define SAVE_LARGEST 0x4580
#define SAVE_SMALLEST 0x4634
/* u8[8]: the hunter's Guild Card ID: made with the hunter, from the console, the time and a count. */
#define SAVE_HUNTER_ID 0x679a0
#define HUNTER_ID_BYTES 8
#define SAVE_CARD_NAME 0x67758     /* their Guild Card's copy of the name at SAVE_FILE, UTF-16, 9 with its 0 */
#define SAVE_CHEFS 0x696fc         /* the Felyne Kitchen's five chefs, FELYNE_BYTES each */
/*
 * The meal eaten, until the quest's end clears it: whether there is one, then its stats (stamina an
 * s16, the rest s8; the resistances fire, water, thunder, dragon, ice) and the Felyne skills it
 * gave, a byte a chef (0 for none), which the game's kitchen_skill searches.
 */
#define SAVE_EATEN 0x69936
#define SAVE_MEAL_STAMINA 0x69938
#define SAVE_MEAL_ATTACK 0x6993a
#define SAVE_MEAL_DEFENSE 0x6993b
#define SAVE_MEAL_HEALTH 0x6993c
#define SAVE_MEAL_RESISTS 0x6993d
#define SAVE_MEAL_SKILLS 0x69942
#define SAVE_COMRADES 0x69bec      /* the Felyne Comrades' records, FELYNE_BYTES each */
#define SAVE_COMRADE_NAME 0x6a210  /* the last chosen Comrade's name */
#define SAVE_STAGE 0x6af0e         /* u16: the area the hunter is in */
#define SAVE_MAP 0x6af10           /* u8: the quest's map */
#define SAVE_PLAYERS 0x6af14       /* u32: the players table's flags: 1 in the village, IN_SCHOOL */
#define IN_SCHOOL 4                /* in the Training School and its quests */
#define FELYNE_BYTES 0x70          /* a chef's or a Comrade's record */
#define CHEF_COUNT 5
/* A chef's record: */
#define CHEF_STATE 0
#define CHEF_HIRED 3
#define CHEF_NAME 1
#define CHEF_LEVEL 3 /* 1 to 9 */
#define CHEF_TYPE 6

/* The equipment box (SAVE_EQUIPMENT); a slot's type is 0 to 4 for armor by part, then the weapons. */
#define EQUIPMENT_SLOTS 1000
#define EQUIPMENT_BYTES 12
#define EQUIPMENT_MELEE 5
#define EQUIPMENT_RANGED 6
#define EQUIPPED_PIECES 6
#define ITEM_BOX_SLOTS 1000

/* The EBOOT's item table: a record an ID. */
#define ITEM_IDS 1280      /* its 1,261 IDs, rounded up */
#define ITEM_RECORD 24
#define ITEM_CARRY 3       /* u8 in it: the most the pouch takes */
#define ITEM_NO_LIMIT 0xff /* no limit */
#define NO_ITEM 0xffff     /* none: an ingredient not picked, a jackpot its rank has none for */

/* The Item Box's menu object (lobby_task's). */
#define BOX_MENU_ROW 0x36     /* the menu's row: Put In 0, Take Out, Combine, Change Equipment, Arrange, Sell 5 */
#define BOX_MENU_SUB_ROW 0x37 /* Arrange and Sell: 1 for equipment */
#define BOX_MENU_STEP 0x39    /* the open row's step, 0 as it opens (Arrange and Sell: 1 once the above is chosen) */
#define BOX_MENU_PICK 0x3a    /* Change, Arrange and Sell: 0 while a slot is being picked */
#define BOX_MENU_PIECE 0x42   /* u16: the cursor's equipment box slot */
#define BOX_MENU_CARD_KIND 0x35 /* what the slot under the cursor is: 0 armor, 1 a weapon, 2 one of another kind than the one worn */
#define BOX_MENU_CARD 0x50    /* the lower card's box slot, a pointer: the cursor's, 0 when that takes off what's worn */
#define BOX_MENU_SELLING 0x5c /* Sell: -1 but while it asks or answers */
#define BOX_MENU_SORTING 0x5f /* 1 while Sort asks */
#define BOX_MENU_INFO 0x5d    /* 1 with the slot's info over the grid */
/* In its Combine, whose steps 1 and 2 pick the ingredients. */
#define BOX_COMBINE_ASKING 3   /* the step: "Combine?" */
#define BOX_COMBINE_SLOT1 0x88 /* the ingredients' box slots, u16 */
#define BOX_COMBINE_ITEM1 0x8a /* and items, u16 */
#define BOX_COMBINE_SLOT2 0x8c
#define BOX_COMBINE_ITEM2 0x8e
#define BOX_COMBINE_RECIPE 0x90
#define BOX_COMBINE_BY_RECIPE 0x94 /* 1: picked from the recipes, so there are no slots */
#define BOX_COMBINE_PROBLEM 0x9f   /* nonzero: an ingredient gone, the box full */

/* START's Combine, in the HUD. */
#define COMBINE_STATE 0x5b8  /* 0 and 1 pick an ingredient, then COMBINE_ASKING */
#define COMBINE_ASKING 2     /* "Combine?" */
#define COMBINE_RECIPE 0x5a8 /* u8 *: RECIPE_RESULT and the rest */
#define COMBINE_ITEM1 0x5ac  /* the ingredients, u16 */
#define COMBINE_ITEM2 0x5ae
#define COMBINE_SLOT1 0x5b0 /* and their pouch slots */
#define COMBINE_SLOT2 0x5b1
#define COMBINE_PROBLEM 0x5ba /* nonzero: the pouch full, an ingredient gone */

#define RECIPE_RESULT 2 /* s16, in a recipe's 10 bytes */

/* Its grid, `grid(menu, cursor, flags, layout)`: flags, cells a row and a page, and a layout's size. */
#define BOX_GRID_EQUIPMENT 0x10
#define BOX_GRID_SORTED 0x100 /* the sort's buffer, not the box */
#define BOX_GRID_COLUMNS 10
#define BOX_GRID_CELLS 100
#define BOX_GRID_LAYOUT_BYTES 24

/* The save's pouch (SAVE_POUCH) and the hunter's copy of it in a quest: { u16 item, u16 amount } a slot. */
#define POUCH_SLOTS 24

/* Monster IDs (emIDs) are below this: game_task's species table has EM_CHUNK_BYTES for each. */
#define EM_SPECIES 90
#define EM_KHEZU 15
#define EM_RED_KHEZU 45
/* Great Thunderbug: its species has a stat set, as large monsters' do (base HP 40), but it is a small monster. */
#define EM_GREAT_THUNDERBUG 56
/*
 * The NPCs met on hunts, neither large nor small monsters, though attacks land on them. The miner Wyverian's
 * species has a stat set too (base HP 3000); the Veggie Elder's has none.
 */
#define EM_VEGGIE_ELDER 10
#define EM_MINER 74
static inline int rf_em_is_npc(u32 em) { return em == EM_VEGGIE_ELDER || em == EM_MINER; }

/* Gives hunter `h` motion `m` from frame `start`, blended over `blend` frames, as the motion call does. */
static inline void rf_set_motion(u8 *h, u16 m, u16 start, u16 blend) {
  u16 *motion = (u16 *)(h + UNIT_MOTION);
  u16 *from = (u16 *)(h + UNIT_MOTION_START);
  u16 *over = (u16 *)(h + UNIT_MOTION_BLEND);
  motion[0] = m;
  motion[1] = (u16)(m + UNIT_MOTION_UPPER);
  from[0] = from[1] = start;
  over[0] = over[1] = blend;
  *(u32 *)(h + UNIT_MOTION_FLAGS) &= ~(u32)UNIT_MOTION_LOAD;
}

/* A large monster's species: one with a stat set in game_task's species table (`chunks`), but Great Thunderbug and NPCs. */
static inline int rf_em_is_large(const u8 *chunks, u32 em) {
  return em > 0 && em < EM_SPECIES && em != EM_GREAT_THUNDERBUG && !rf_em_is_npc(em) &&
         (s8)chunks[em * EM_CHUNK_BYTES + EM_CHUNK_SET] > 0;
}

/*
 * The Guild Card's crown table (rf_crowns, EBOOT EU 0x08930BDC): 14-byte
 * entries, u8 at +3 the emID whose group (rf_crown_groups: by emID, its
 * group's emIDs ending CROWN_GROUP_END) the entry covers, then s16 silver,
 * gold and mini thresholds in percent (all 0 without crowns). Its check is
 * EBOOT EU 0x08853F84: at most mini is a mini crown, at least gold a gold
 * one, at least silver a silver one. The HUD texture draws them as sprites
 * 31 (silver) and 32 (gold), 16x12, and has no mini crown.
 */
#define CROWN_ENTRIES 62
#define CROWN_BYTES 14
#define CROWN_GROUP 3
#define CROWN_SILVER 4
#define CROWN_GOLD 6
#define CROWN_MINI 8
#define CROWN_GROUP_END 0xff
#define SILVER_CROWN_SPRITE 31
#define GOLD_CROWN_SPRITE 32

/* The raw SceCtrlData (the pad hook's): its buttons and the stick. */
#define CTRL_BUTTONS 4
#define CTRL_STICK_X 8  /* u8 */
#define CTRL_STICK_Y 9  /* u8 */

/*
 * The last HUD layer and the printer's (HUD_LAYER, PRINTER_LAYER), which a
 * window of ours draws into to go over the game's own.
 */
#define TOP_LAYER 14
#define TOP_TEXT_LAYER 5

/*
 * A town's talk (its object, as the smith's and the Village Chief's greetings
 * use it): a message is pages of {kind, offset of the text from the first}.
 */
#define TALK_MESSAGE 0x2c /* a header whose second word is the pages, from the bank */
#define TALK_CHARS 0x34   /* characters shown */
#define TALK_CHOICE 0x38  /* a question's answer, 0 Yes */
#define TALK_PAGE 0x3c    /* u16 */
#define TALK_PAGES 0x3e
#define TALK_BANK 0x12d8c
/* A page's kind: one more after it, the last, or a question. */
#define PAGE_MORE 2
#define PAGE_LAST 0
#define PAGE_QUESTION 1

/* A person in town, and the Peddling Granny's stocks (the save's byte says which she has). */
#define NPC_ROLE 0x480     /* u8: who they are */
#define NPC_ROLE_PEDDLER 4 /* the Felyne Granny is 5 */
#define PEDDLER_STOCKS 5

/* The game's menu sounds (rf_play_sound). */
#define SOUND_MOVE 9          /* a list's cursor */
#define SOUND_PAGE 0x11       /* the Item Box's page turned with L or R */
#define SOUND_CHOOSE 0x13
#define SOUND_BACK 0x14
#define SOUND_REFUSED 0x15
#define SOUND_MENU_MOVE 0x17  /* the START menu's cursor */

/*
 * The graphics object's frame lists (the swap's first argument): +4 names the
 * buffer being built, each buffer's twenty layers have a head of two words
 * (BASE, JUMP), and the two lists follow, one after the other.
 */
#define GFX_INDEX 4
#define GFX_HEADS 8
#define GFX_HEAD_BYTES 0xA0
#define GFX_LISTS 0x198
#define GFX_LIST_BYTES 0x40000
/* Where the list just built ends: its write pointer, until the swap. */
#define GFX_LIST_END 0x80198

#endif
