/*
 * Hunter's Pact (setting pact.enabled): at the start of every quest, a window
 * offers three pacts drawn at random, each a penalty paired with the reward
 * it pays. The player takes any of them, then seals; taking none ("Hunt
 * without a pact") changes nothing. Penalties hold for the quest; rewards
 * are paid only if it's completed. See ../docs/code-loader.md and
 * src/patches/pact.ts, which finds the game's addresses below on each disc
 * (the reward pool is pact-pool.ts's, its tables pact-tables.ts's).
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
 *
 * This file holds what the parts share (the addresses, the penalties and
 * rewards, the window's state) and the hooks; the rest is in the parts it
 * includes, in order: pact-quest.c (reading the quest), pact-offers.c (the
 * cards' draw), pact-goals.c (Deliver more), pact-text.c (the cards' and the
 * details' text), pact-share.c (the host's cards, online), pact-keep.c (sealing, the penalties, the rewards),
 * pact-hunted.c (the monster pacts), pact-cloak.c (Cloaked) and pact-window.c
 * (drawing the window).
 */
#include "monsters.h"
#include "captured.h"
#include "chase.h"
#include "rf-util.h"
#include "pad-lock.h"
#include "soft-float.h"

/* Found per disc (src/patches/pact.ts). */
/* Dry (src/patches/pact.ts, findDryHooks): 1 where its X and refusal went in, and the refused call's hook 8 site */
extern const u8 rf_pact_dry[];
extern const u8 rf_pact_dry_site[];
/* Dry: where the red bar's refill calls add_health return to, the heals it lets through (rf_hook13) */
extern const u8 rf_pact_refill[];
extern const u8 rf_pact_refill_more[];
/* Glass (src/patches/pact.ts, findDrain): the health drain (heat, poison, lava), or 0 where it isn't found */
__attribute__((weak)) extern const u8 rf_pact_drain[]; /* weak, so a 0 reads as none */
#define DRAIN_RETURN 0x54 /* where its call of add_health returns to, from its start */
/* Where the drain's four calls return to, 0 where one isn't told apart: what a faint was (rf_hook13) */
__attribute__((weak)) extern const u8 rf_pact_poison[];
__attribute__((weak)) extern const u8 rf_pact_carried[];
__attribute__((weak)) extern const u8 rf_pact_heat[];
__attribute__((weak)) extern const u8 rf_pact_lava[];
/* Winded and Exhausted (src/patches/pact-rest.ts): stamina_add, the hunter's stamina recovery's target, or 0 where it isn't found */
__attribute__((weak)) extern const u8 rf_pact_rest[]; /* weak, so a 0 reads as none */
/* Time limit (src/patches/pact.ts, findElderClock): quest_time, as an elder dragon's goal asks it for the limit, or 0 where it isn't found */
__attribute__((weak)) extern const u8 rf_pact_elder_clock[]; /* weak, so a 0 reads as none */
/*
 * The village's roll after a quest (src/patches/stay-in-bed.ts, findVillageRoll),
 * the round's turn, or 0 where it isn't found: then a quest cleared turns it.
 */
__attribute__((weak)) extern const u8 rf_pact_village_roll[];
extern const u8 rf_pact_combine_id[]; /* the quest START menu's Combine's label ID */
__attribute__((weak)) u32 rf_menu_settings(void);
#define GREYED 0xa /* a menu row's colour byte */
/* Weak: left out on a disc whose HUD sprite code isn't found, and then cards fall back to window(). */
__attribute__((weak)) extern const u8 rf_hud_sprite[];  /* sprite(hud, x, y, w, h, index): stretched 0x8001 sprite */
__attribute__((weak)) extern const u8 rf_hud_sprites[]; /* the HUD's sprite table that `sprite` indexes */
/* Made per disc (src/patches/pact-pool.ts, pactPool). */
extern const u8 rf_pact_pool[];
/* Made per disc (src/patches/pact-tables.ts, encodeCapturable): bit n, emID n can be captured. */
extern const u8 rf_pact_capturable[];
/*
 * Made per disc (src/patches/pact-tables.ts, encodeTokens): bit n, item n is a
 * Training School reward with no price (its tickets, the Expand Pickaxe), in
 * Low Rank's hardest grade of the pool. Only a training quest's jackpot pays one.
 */
extern const u8 rf_pact_tokens[];
/*
 * Made per disc (src/patches/pact-tables.ts, encodeDrops): what each large monster
 * drops at each rank, a span per rank and species, then u16 item IDs.
 */
extern const u8 rf_pact_drops[];
#define SPECIES 96
/*
 * Made per disc (src/patches/pact-tables.ts, encodePieceMaterials): all u16,
 * each rank's first piece, where each piece's list starts (in u16 from here),
 * then the lists, the last item of each marked LAST_MATERIAL (0 for none):
 * the distinctive ones its recipes take, and marked GATHERED, those a
 * gathering quest's points can give of a piece no monster's parts go into.
 */
extern const u8 rf_pact_materials[];
#define LAST_MATERIAL 0x4000 /* as src/patches/pact-pool.ts */
#define GATHERED 0x8000
/*
 * Made per disc (src/game/part-breaks.ts): the parts Break asks for, up to
 * an emID of 0: { u8 emID, u8 bit, u8 flinches, u8 all, u16 parts, u16 the
 * name's offset from the start }.
 */
extern const u8 rf_pact_breaks[] __attribute__((aligned(2)));
/* Areas on each map (src/patches/pact-tables.ts, encodeMapAreas): the length of a quest's list of gathering points. */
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
 * found (then only the clock and the hunter stand still). Then pause's sound
 * calls: the global holding the sound, mute(sound, arg) and its arg,
 * stop(sound, arg, 0) and its arg; 0s where they weren't found (then the
 * game isn't stopped online).
 */
extern const u32 rf_pact_pause_fns[];
enum { PAUSE_FN, UNPAUSE_FN, NO_PAUSE_FN, SOUND, MUTE_FN, MUTE_ARG, STOP_FN, STOP_ARG };
/*
 * Made per disc (src/patches/pact.ts, encodeOnlineState): the network state's
 * global and its online word's offset (village-ghosts.c); 0s where they weren't
 * found. An online quest's pacts are the party's, voted on (pact-vote.c); a
 * disc without that has none online.
 */
extern const u32 rf_pact_online_state[];
/*
 * Made per disc (src/patches/pact.ts, findCutscenes): the global holding the
 * quest's cutscene object; 0 where it wasn't found (then an online vote
 * doesn't wait for a cutscene).
 */
extern const u32 rf_pact_cutscenes[];
/*
 * The pact is offered once the hunter has cleared the Guild's first urgent
 * quest (Hunter Rank 2) or the Village's (2 star), whichever comes first.
 */
#define GATE_GUILD_URGENT 1104
#define GATE_VILLAGE_URGENT 10104
/*
 * Made per disc (src/patches/pact-pool.ts, pactLevels): by rank and stars, the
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
/* Cloaked's, found per disc (src/patches/pact.ts, findCloakExterns): 2 where all were found, else 1 and Cloaked isn't offered. */
extern const u8 rf_pact_cloak[];
/* Bloodthirst's: 2 where the hit hook (RF_HOOK_HIT) went in, else 1 and Bloodthirst isn't offered. */
extern const u8 rf_pact_thirst[];
extern u32 *rf_pact_ge_list[];        /* the global holding where the next GE command goes */
extern const u8 rf_pact_scene_draw[]; /* the scene's draw, draw(scene): hook 8's `game` */
extern const u8 rf_pact_map_test[];   /* the map's per-monster test, test(hud, monster): hook 8's `game` */
/*
 * Instinct's (src/patches/pact.ts, findInstinctSite): what the HUD's update calls
 * right after it sets HUD_OFF_NOW, call(hud): hook 8's `game`. Not found, a
 * 1, and holding L shows the HUD.
 */
extern const u8 rf_pact_hud_off_set[];
extern u8 *const rf_pact_stage_manager[];
/*
 * Made per disc (src/patches/pact.ts, encodeOptionalFn): the address of the
 * global holding the unit manager, whose slot 1 (+0x10) is the Felyne
 * Comrade's unit (two-comrades.c); 0 where it wasn't found (no Solo).
 */
extern const u32 rf_pact_units[];
/*
 * Made per disc (src/patches/pact.ts, encodeOptionalFn): the Comrade's
 * despawn, `despawn(units)`: Solo calls it, and the quest end's call
 * (game_task) comes through hook 8; 0 where it wasn't found (no Solo). It reads
 * slot 1's unit without testing for one, so that call is skipped once Solo
 * has emptied the slot.
 */
extern const u32 rf_pact_despawn[];
extern const u8 rf_pact_stage_lists[];
/* game_task's per-species table, 0x1D0 bytes each (monsters.c's). */
extern const u8 rf_em_chunks[] __attribute__((aligned(4)));

/* The quest state: the HUD object (the hooks' argument). */
/* The reward tables the reward roll reads: u16 kind, u8, u8 draws, u32 items; until a kind of 0xFFFF */
/*
 * The quest loader skips reading a file it loaded last (the same quest
 * again), so a pact that changed the loaded file clears that index.
 */
#define Q_LAST_FILE 0x1934
/*
 * Break: the quest object's second goal, which the game itself knows as a
 * part to break (flags 0x4004: met once bit `count` of the species' byte at
 * quest +0x5C2 + emID is set, which a break sets), and how many of the two
 * goals must be met. The goals themselves are QUEST_GOALS and _SET.
 */
#define Q_GOALS_SET (HUD_QUEST + QUEST_GOALS_SET)
#define Q_GOAL_COUNT (HUD_QUEST + QUEST_GOALS_NEEDED)
#define GOAL_USED 0x10
#define PARTS 9
#define BREAK_HP_SHARE 2   /* Break's part needs at most 1/this of the monster's health */
#define BREAK_LESS 25      /* percent of health it takes off, as far as that share allows */
#define BREAK_GRACE 15     /* frames down with the part whole before the pact says so */
#define BREAK_WAIT 90      /* and before the quest fails: the game hides the HUD, and the notice, once it does */
/* More of the quest file's header (QFILE_*; src/game/quest-fields.ts, spawns.ts). */
#define H_GATHER_AREAS 0x1c /* an offset an area: its gathering points, 24 bytes each until an x of -1.0 */
#define H_GATHER_ITEMS 0x24 /* an offset an item table: { u16 chance, u16 item }, until a chance of 0xFFFF */
#define H_TRIGGERS 0x28 /* two of { u32 kind, u16 id, u8 count, u8 slot }: what lets something out, not the goals (QFILE_GOAL) */
#define GOAL_CAPTURE 0x100 /* a goal a kill fails (quest-goals.ts) */
#define H_TARGET_NUM 0x72
/* u8 SupplyCond: non-zero where the game hands out (some of) the supplies later in the quest */
#define H_SUPPLY_COND 0x46
#define LANGUAGES 7
#define S_DETAILS 12 /* the details' offset in a StringPTRs block: title, goal, fail, details, ... */
#define QUEST_BYTES 0x6800 /* the loader's buffer: every offset in the file is below it */
#define DELIVERY 2
#define SLAY 1
#define H_SPAWN 0x45 /* where the hunter starts: 0 Base Camp (quest-fields.ts) */
#define SPAWN_BASE_CAMP 0
/* The Training School's quests (src/game/tiers.ts, questHub): repeated for their coins and tickets. */
#define TRAINING_FIRST 20000
#define TRAINING_END 23000
/* The Challenge quests (61001 on): of no rank, so their pacts pay a share of their own pay. */
#define CHALLENGE_FIRST 61000
#define CHALLENGE_END 62000

/* The quest's reward tables; the reward screen draws from the main one at most MAX_DRAWS times. */
#define MAX_TABLES 16
#define MAX_DRAWS 9
/*
 * On an arena quest (the Training School's and the Challenge quests, which
 * have arena sets) the roll draws the main table this many times, whatever
 * its draws byte says, and no more for Luck (EU 0x0886FC1C: the players
 * table's flags word +0x6AF14, bit 4). The pact makes its own draws there.
 */
#define ARENA_DRAWS 4
#define TABLE_ITEMS_MAX 64
#define QUEST_SLOTS 16   /* the reward box's slots for the quest's own rewards */

/*
 * The save: reward box (32 slots of item and amount, u16 each; the quest's
 * own go in the first 16, captures' and breaks' in the rest) and equipment box.
 */
#define REWARD_SLOTS 32
#define NO_SLOT 0xffff
/* The fewest slots a hunter's box has, and the most (the save has room for them all). */
#define SAFE_SLOTS 800
/* The most of an item in a slot of the item box or the pouch. */
#define STACK 99
/*
 * In a quest the game works from the live pouch (W, docs/pouch-slots.md),
 * u16-aligned in the save object: what is used, thrown, found or combined
 * changes there alone, and the save's own pouch follows only as the quest
 * ends. The hunter's copy (+0x568) stays as it was at departure, and is what
 * an item handed to another hunter is checked against.
 */
#define HUNTER_POUCH 0x568
/* pouch-slots.c's, where it's linked: the live pouch, moved into Whetstone's save data. */
__attribute__((weak)) u16 *rf_pouch_live(void);
/* And its slots, 24 to 48: slots 24 on are only in that pouch. */
__attribute__((weak)) u32 rf_pouch_size(void);
/*
 * Slots 24 on against what an abandoned quest gives back (pouch-slots.c): whether they still
 * hold it, and keeping them as they are now as that.
 */
__attribute__((weak)) int rf_pouch_unchanged(void);
__attribute__((weak)) void rf_pouch_keep(void);

/* lost-stamina.c's: the most health so far this quest is counted from now. */
__attribute__((weak)) void rf_lost_health_anew(void);

/* perks-starter.c's: what the pact takes back off the quest's reward and faint penalty isn't a faint (Guild Insurance). */
__attribute__((weak)) void rf_perks_zenny_cut(s32 reward, s32 penalty);
/* elite.c's: and it leaves the elites' zenny in the reward, which was `was`. */
__attribute__((weak)) void rf_elite_zenny_moved(s32 was);
/* hunt-rejoin.c's, the same: it counts the party's faints by the reward. */
__attribute__((weak)) void rf_rejoin_zenny_moved(s32 was);
/* A pact took the whole pay: no faint's cut comes back on what an emergency leaves of it. */
__attribute__((weak)) void rf_perks_zenny_lost(void);

/* Entities (monsters and the hunter). */
#define BOWGUN 6          /* the same byte for a bowgun; a bow is another */
#define CLIP 0x67d        /* u8: how many a clip holds, set from the weapon's shot table */
#define SHOT_ITEM 96      /* Normal S Lv1, HUNTER_SHOT's 0; the 32 shots follow, to Armor S (127) */
#define SHOT_ITEMS 32
#define CRAG_FIRST 9      /* Crag S Lv1..3, Clust S Lv1..3 are bits 9 to 14 */
#define CLUST_LAST 14

/*
 * The game's calls for a monster to move on to another area (limping off to
 * rest, another monster in its area, damage taken, by species), which its
 * script answers by walking off (op 1b): a call is made only above the
 * priority of the one standing, and a priority of 0x80 or more stops the
 * check altogether (EU 0x09AD0CF8, run before its AI each frame). The
 * game's own top 0x90.
 */
#define MOVE_HELD 0xff
#define HUNT_STAY 900  /* frames of area time it's kept at while it's with the hunter */
#define HUNT_SPEED 84  /* percent added to its animation speed on the way to them: 1.84x, 15% sooner than 1.6x */
#define HUNT_GIVE_UP 2700 /* quest frames apart before it stops, until the hunter moves: an area it can't get into */

/*
 * The penalties. Weight (1 to 3) is how hard each is, and picks its reward.
 * Hunt records keep them by number (rf_pact_record), so never move or remove
 * one: add a penalty just before the jackpots, and a jackpot last.
 */
enum {
  ATK_UP,
  ATK_UP2,
  ATK_UP3,
  THIRD_TIME,
  FIFTH_TIME,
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
  CLOAKED,
  CLOAKED2,
  CLOAKED3,
  CAPTURE_ONLY,
  ADDED,
  ADDED2,
  SOULLINK,
  SOULLINK2,
  THIRST,
  INFESTED,
  INSTINCT,
  NO_MEAL,
  /*
   * The jackpots: never drawn with the rest (new_quest). A penalty added above
   * moves their numbers: online beside another release's disc the cards are
   * still the same, and each hunter's own jackpot reward stands (take_hosts).
   */
  GLASS,
  EXHAUSTED,
  BLEEDING,
  LOST_POUCH,
  CLEAN,
  BRAWL,
  PENALTIES
};
#define FIRST_JACKPOT GLASS
#define JACKPOTS (PENALTIES - FIRST_JACKPOT)
/*
 * What a penalty needs of the quest to mean anything. 64 bits: a vote
 * (pact-vote.c, apps/adhoc-server) carries only the low 32, so every bit
 * from 32 up is an offline penalty's (NEEDS_OFFLINE, in ONLINE_OUT), but for
 * NEEDS_FAINTS, which the vote carries as VOTE_ONE_FAINT.
 */
typedef unsigned long long needs_t;
#define NEEDS_LARGE 1    /* a large monster */
#define NEEDS_DELIVERY 2 /* an item to deliver */
#define NEEDS_CAPTURE 8  /* a goal hunts a large monster, every one the goals name can be captured, and none asks for a capture */
#define NEEDS_BLADE 16   /* a Blademaster: the hunter's weapon has sharpness above red */
#define NEEDS_TOP 32     /* its best colour is at least 1/DULL_SHARE of the bar */
#define NEEDS_SUPPLIES 64 /* a supply box with more than the quest's key items; not a treasure hunt's or High/G Rank's */
#define NEEDS_POUCH 128   /* what Lost pouch would take (lost_pouch_fits), and the hunter's copy found (u16 from here on) */
#define NEEDS_BREAK 1024 /* one monster to hunt, with a part to break and the health for it */
#define DULL_SHARE 8
#define NEEDS_ROAM 256   /* a large monster that can follow, on a map with somewhere to follow to */
/* A quest won without a large monster, from Base Camp, on a map with ways around: Unseen. */
#define NEEDS_SNEAK 512
#define NEEDS_GATHER 2048 /* gathering points on the map: a delivery's or a gathering quest's (tie_gathered) */
#define NEEDS_BOUNCE 4096 /* a blade whose hits can bounce: NEEDS_BLADE, and no Mind's Eye */
#define NEEDS_QUOTA 8192  /* points enough for a quota of at least QUOTA_LEAST */
#define NEEDS_RAGE 16384  /* a large monster of a species that enrages */
#define NEEDS_FLASH 65536 /* a large monster, NEEDS_CLOCK, and a flash bomb in the pouch */
#define NEEDS_TRAPS 131072 /* a large monster, NEEDS_CLOCK, and a trap in the pouch */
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
 * A large monster, and the scene's draw and the map's test found
 * (pact-cloak.c): Cloaked, of the weight of the quest's hardest large
 * monster (cloak_weight). Each is one more bit up.
 */
#define NEEDS_CLOAK1 0x2000000
#define NEEDS_CLOAK2 0x4000000
#define NEEDS_CLOAK3 0x8000000
/* A clock that can fail the quest: not a gathering quest, which time over wins (a delivery of none, or of a Paw Pass). */
#define NEEDS_CLOCK 0x10000000
/* The Added monster's, by its weight: one was picked and is held as the quest loaded (pact-added.c). */
#define NEEDS_ADDED2 0x20000000
#define NEEDS_ADDED3 0x40000000
/* A large monster, and the hit hook in (rf_pact_thirst). */
#define NEEDS_HIT 0x80000000u
/*
 * Online, two hunters on the quest or more, and Soullink's talk with the
 * server linked (pact-vote.c). The server keeps this bit only where two or
 * more vote (apps/adhoc-server/src/pacts.ts, PARTY).
 */
#define NEEDS_PARTY 4
/* From here, past what a vote carries: offline penalties only, each in NEEDS_OFFLINE; and NEEDS_FAINTS. */
#define NEEDS_INFEST 0x100000000 /* small monsters somewhere, the table and the spawn found (pact-infest.c) */
#define NEEDS_MEAL 0x400000000 /* a meal eaten, that raised a stat (has_meal) */
#define NEEDS_OFFLINE (NEEDS_INFEST | NEEDS_MEAL)
#define NEEDS_FAINTS 0x200000000 /* the first faint doesn't fail the quest already (one_faint) */
/*
 * The jackpot: about one window in JACKPOT_ODDS, on a quest with a large
 * monster (every jackpot needs one: a hunt, not a gathering run), its last pact is one of the jackpots, which pay far more than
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
  needs_t needs;
} penalty[PENALTIES] = {
    {"Monsters' attack +30%", 1, 1, NEEDS_LARGE},
    {"Monsters' attack +60%", 2, 1, NEEDS_LARGE},
    {"Monsters' attack +100%", 3, 1, NEEDS_LARGE},
    {"Time limit", 2, 2, NEEDS_CLOCK}, /* put_penalty() writes the minutes in: a third */
    {"Time limit", 3, 2, NEEDS_CLOCK}, /* and a fifth */
    {"One cart: a faint fails", 3, 3, NEEDS_FAINTS},
    {"No supply box", 1, 4, NEEDS_SUPPLIES},
    {"Frail: health capped at 50", 2, 5, 0},
    {"Winded: seen, half stamina recovery", 1, 6, NEEDS_LARGE},
    {"Dull blade: a color lower", 2, 9, NEEDS_BLADE | NEEDS_TOP},
    {"Brittle blade: twice the wear", 1, 9, NEEDS_BLADE},
    {"Deliver 50% more", 2, 7, NEEDS_DELIVERY},
    {"Deliver twice as many", 3, 7, NEEDS_DELIVERY},
    {"Hunted: monsters follow you", 2, 10, NEEDS_ROAM},
    {"Unseen: being noticed fails", 2, 10, NEEDS_SNEAK},
    {"", 2, 11, NEEDS_BREAK}, /* named for its part (penalty_name) */
    {"Quota: gathers, or no pay", 3, 12, NEEDS_QUOTA}, /* put_penalty() writes the number in */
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
    {"Cloaked: monsters turn invisible", 1, 21, NEEDS_CLOAK1},
    {"Cloaked: monsters turn invisible", 2, 21, NEEDS_CLOAK2},
    {"Cloaked: monsters turn invisible", 3, 21, NEEDS_CLOAK3},
    {"Capture or nothing: no kills", 2, 22, NEEDS_CAPTURE},
    {"Added monster", 2, 23, NEEDS_ADDED2}, /* put_penalty() names it */
    {"Added monster", 3, 23, NEEDS_ADDED3},
    {"Soullink: Comrade shares health", 2, 19, NEEDS_COMRADE},
    {"Soullink: party shares health", 2, 19, NEEDS_PARTY},
    {"Bloodthirst: seen, drains, hits heal", 2, 24, NEEDS_HIT},
    {"Infested: small monsters keep coming", 2, 25, NEEDS_INFEST},
    {"Instinct: your HUD is hidden", 3, 26, 0},
    {"Empty stomach: no kitchen buffs", 1, 5, NEEDS_MEAL}, /* Frail's group: it takes a meal's health too */
    {"Glass: 1 health, a faint fails", JACKPOT_WEIGHT, 8, NEEDS_LARGE},
    {"Exhausted: seen, -80% stamina regen", JACKPOT_WEIGHT, 8, NEEDS_LARGE},
    {"Bleeding: health drains to 1", JACKPOT_WEIGHT, 8, NEEDS_LARGE},
    {"Lost pouch: items to the box", JACKPOT_WEIGHT, 8, NEEDS_LARGE | NEEDS_POUCH},
    {"Clean cuts: a bounce loses it", JACKPOT_WEIGHT, 8, NEEDS_LARGE | NEEDS_BOUNCE | NEEDS_HIT},
    {"Brawl: stay close or bleed", JACKPOT_WEIGHT, 8, NEEDS_LARGE},
};
#define BIT(p) (1u << (p))
/* A set of penalties: there are more than 32. */
typedef unsigned long long penalties_t;
#define PBIT(p) ((penalties_t)1 << (p))
/*
 * The groups a penalty keeps out of its window: its own; Unseen the
 * monsters' attack and Capture or nothing, idle or free on one never
 * fought, the Added monster, which is to be hunted, and Bloodthirst, which
 * drains only once noticed; the Added monster
 * Break, whose goal it takes, and Capture or nothing where it can't be
 * captured (added_bars, pact-added.c); No Traps Capture or nothing, which
 * it would make all but impossible. Group 0 is free: it was the monsters'
 * health, which made hunts long rather than hard.
 */
#define ADDED_GROUP 23
static u32 added_bars(void);
static u32 bars(u32 p) {
  if (p == ADDED || p == ADDED2) return BIT(ADDED_GROUP) | added_bars();
  if (p == NO_TRAPS) return BIT(penalty[p].group) | BIT(penalty[CAPTURE_ONLY].group);
  if (p == UNSEEN) {
    return BIT(penalty[p].group) | BIT(1) | BIT(penalty[CAPTURE_ONLY].group) | BIT(ADDED_GROUP) |
           BIT(penalty[THIRST].group);
  }
  return BIT(penalty[p].group);
}
/*
 * Each jackpot's zenny (a percent of the rank's pay, rank_pay), how many
 * times a hard pact's amount of its rare item it gives, the percent of the
 * time it pays a piece above the quest's stars instead of that item
 * (jackpot_piece), and the penalties a window with it leaves out.
 */
static const struct {
  u16 percent;
  u8 amount, piece;
  penalties_t leaves_out;
} jackpots[JACKPOTS] = {
    {800, 5, 50, PBIT(ONE_CART) | PBIT(FRAIL) | PBIT(NO_MEAL) | PBIT(SOULLINK) | PBIT(SOULLINK2) | PBIT(THIRST)}, /* Glass holds one cart already, and its health below Frail's, Bloodthirst's and a lost meal's; with Soullink, any hit fails */
    {400, 3, 25, PBIT(WEARY)},                  /* Exhausted is Winded, worse */
    {550, 4, 33, PBIT(FRAIL) | PBIT(NO_MEAL) | PBIT(SOULLINK) | PBIT(SOULLINK2) | PBIT(THIRST)}, /* Bleeding takes health down further than Frail or a lost meal, and drains it as Bloodthirst does; with Soullink, everyone bleeds */
    {650, 4, 40, PBIT(NO_FLASH) | PBIT(NO_TRAPS)}, /* Lost pouch leaves no bombs or traps to use */
    {550, 4, 33, 0},           /* Clean cuts: Dull and Brittle blade make more of a hunt's hits bounce, so they go with it */
    {550, 4, 33, PBIT(UNSEEN)}, /* Brawl can't be kept unseen */
};
/* Bleeding: a point of health every this many quest frames (30 a second). */
#define BLEED_FRAMES 60
/*
 * Brawl: while a large monster on the ground in the hunter's area has spotted
 * them and none of its joints is within BRAWL_REACH of them along the ground (a
 * gunner twice as far), after BRAWL_GRACE quest frames a point of health
 * every BRAWL_FRAMES.
 */
#define BRAWL_REACH 600 /* about three hunters' height */
#define BRAWL_GRACE 60
#define BRAWL_FRAMES 10
#define BRAWL_FIGHT 2 /* frames a monster on the ground keeps the fight on, as the boosters see it */
/* Clean cuts: the hit's quality (game_sub's hit function) when it bounces, and Mind's Eye, which stops it. */
#define HUNTER_HIT_QUALITY 0x397
#define QUALITY_BOUNCE 1
#define MINDS_EYE 0x1f
/*
 * Bloodthirst: a point of health every this many ticks of the quest's clock
 * while a large monster sees the hunter (30 a second; two seconds, as
 * Bleeding drains), and the hunter's hits on a large monster give back this
 * share (1/n) of the health they take off it, the rest of a point kept for
 * the next hit's.
 */
#define THIRST_FRAMES 60
#define THIRST_SHARE 8

/* The rewards. */
enum { R_ZENNY, R_DRAWS, R_ITEM, R_EQUIPMENT, R_JACKPOT, REWARDS };
/*
 * Zenny: a percent of the rank's pay, by weight. The same for every quest of
 * a rank and stars, so a gathering quest that pays 12z and a hunt that pays
 * 60000z of the same stars pay alike.
 */
static const u8 bonus_percent[4] = {0, 40, 80, 160};
/*
 * A rank's pay by the quest's stars (0 to 11; more count as 11): about what
 * its quests of those stars pay. Stars the rank has none of take its nearest.
 */
#define PAY_STARS 12
static const u32 rank_pay[3][PAY_STARS] = {
    /* Low: 1 to 6 stars */
    {1000, 1000, 1500, 2000, 3000, 4500, 6000, 6000, 6000, 6000, 6000, 6000},
    /* High: 6 to 9 stars */
    {5000, 5000, 5000, 5000, 5000, 5000, 5000, 7500, 10000, 12000, 12000, 12000},
    /* G: 9 to 11 stars */
    {12000, 12000, 12000, 12000, 12000, 12000, 12000, 12000, 12000, 12000, 16000, 24000},
};
/*
 * The reward pool, per disc: a header of spans (first entry, count), per
 * rank (Low, High, G) and kind (items of grade 1 to 3, then equipment), and
 * the rf_pool counts; the item entries, u16 each (which item << 4 | amount; with the
 * top bit, which item << 4 | few << 2 | amount, see entry());
 * the items, u16 each (its most in one reward, 0 for no limit, << 11 | ID);
 * the pieces, 3 bytes each (ID, 12 bits; rarity, 4 bits; type, BOSS_PIECE
 * set for one made from a boss's parts), a rank's in order of type and ID; the names,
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
  u8 boss; /* a piece made from a boss's parts: only a quest that gives one pays it */
  u8 few;  /* the hardest grade's items that seldom drop: the most a middling pact gives (item_amount); else 0 */
} rf_entry;
#define ITEM 0xff
#define BOSS_PIECE 0x80 /* as src/patches/pact-pool.ts */
static const rf_span *span(u32 band, u32 kind) {
  return (const rf_span *)rf_pact_pool + band * POOL_KINDS + kind;
}
typedef struct {
  u16 entries, items;    /* how many of each */
  u16 names, dictionary; /* offsets from the pool's start */
} rf_pool;
static const rf_pool *pool_head(void) { return (const rf_pool *)span(BANDS, 0); }
/* The packed piece of entry `index`: the pieces' entries come after the items'. */
#define PIECE_BYTES 3
static const u8 *piece_at(u32 index) {
  const rf_pool *h = pool_head();
  const u16 *items = (const u16 *)(h + 1) + h->entries;
  return (const u8 *)(items + h->items) + (index - h->entries) * PIECE_BYTES;
}
/* Entry `index`: the item entries come first, then the pieces. */
static rf_entry entry(u32 index) {
  const rf_pool *h = pool_head();
  const u16 *packed = (const u16 *)(h + 1), *items = packed + h->entries;
  if (index >= h->entries) {
    const u8 *p = piece_at(index);
    const u16 id = (u16)(p[0] | (p[1] & 15) << 8);
    return (rf_entry){id, p[2] & ~BOSS_PIECE, 1, (u16)(h->items + index - h->entries), p[1] >> 4, p[2] & BOSS_PIECE, 0};
  }
  const u32 w = packed[index], i = (w >> 4) & 0x7ff;
  /* With the top bit, two numbers of up to 3: `few`, then the amount. */
  const u32 few = w & 0x8000 ? (w >> 2) & 3 : 0;
  return (rf_entry){items[i] & 0x7ff, ITEM, few ? w & 3 : w & 15, (u16)i, items[i] >> 11, 0, (u8)few};
}

#define OFFERS 3
typedef struct {
  u8 penalty;
  u8 reward;
  u16 value; /* draws added, or a pool entry */
  /* The host's card, online (pact-share.c): it pays these, whatever this hunter's perks would make of it. */
  u8 hosts;
  u8 amount;
  u32 zenny;
} rf_offer;

/*
 * IDLE: no quest. SETTLING: a quest began; wait a little before reading it,
 * so its file and HUD are surely in place. PENDING: offers drawn, the window
 * opens on the next HUD frame. SKIPPED: the hunter hasn't earned the pact yet,
 * so this quest has none. VOTING: online, the quest and hunter are read, and
 * the offers wait for the vote to open (pact-vote.c).
 */
enum { IDLE, SETTLING, PENDING, OPEN, SEALED, SKIPPED, VOTING };
#define SETTLE_FRAMES 20 /* the most it waits for the hunter */
#define SETTLE_MIN 2     /* the fewest: the window opens during the quest's fade in from black */
static u8 state;
static u8 settle;
static u8 band;  /* the quest's rank: 0 Low, 1 High, 2 G */
/* The loaded quest file's time limit, in ticks (1800 a minute), for the time limit pacts' names. */
static s32 time_limit;
/* A Training School quest: its pacts pay its own zenny and rewards, its jackpots its tickets; no pieces. */
static u8 training;
/* The rank's pay for the quest's stars (rank_pay); 0 for a quest of no rank, which pays a share of its own. */
static u32 star_pay;
static u8 tokens; /* a training quest's jackpot is drawn: only tokens (rf_pact_tokens) fit */
static u8 level; /* the rarities a piece may have for the quest's stars (rf_pact_levels) */
static needs_t kinds; /* what the quest has (NEEDS_*) */
static u8 room;          /* draws the main reward table can still take */
static u8 *rewards_main; /* that table, found when the offers were made */
static u8 arena_draws;   /* more quest rewards on an arena quest, which the rewards hook draws */
static rf_offer offer[OFFERS];
static u8 stamp_age[OFFERS]; /* frames since offer[k] was stamped (0xff = idle) */
static u8 flash_age[OFFERS]; /* frames since offer[k] was redrawn / retargeted (0xff = idle) */
static u8 taken; /* bit k: offer[k] */
static u8 cursor;
static u8 card_left; /* the card the cursor last went down or up from */
static u16 held;      /* the buttons last frame */
static u8 swallow;    /* keep the buttons from the game until they're all up */
static u32 now;       /* frames, counted by the pad hook */
static u32 drawn;     /* the frame the window was last drawn on */
static s32 time_seen; /* the clock when the quest frame hook last ran */
static s32 held_time; /* the clock while the window is open */
/* The time played when a pact failed the quest (Quest Info's time spent from then on), or -1. */
static s32 failed_spent = -1;
/*
 * Online, another hunter's game took this one's clock down (see_clock in pact-keep.c): the clock and the
 * file's limit as last seen (0: not yet), and by what.
 */
static s32 clock_was, limit_was;
static u8 clock_taken;
#define TAKEN_CUT 1  /* a Time limit this hunter has no part in */
#define TAKEN_DOWN 2 /* a pact failed the quest */
static void see_clock(u8 *q);
static u8 stopped;    /* the pact paused the game */
static s32 pays;      /* the quest's reward zenny when the window opened, before any pact */
static u8 closing;    /* the pact was sealed: its cards show it, then the window closes */
static u32 since;     /* frames since it was sealed */
static u32 seed;
static u8 *save;
/*
 * Online (pact-vote.c): this quest's pacts are the party's, voted on; the
 * vote's state, kept up to date by pact-vote.c; the party's seed for the
 * penalties' draw; and this hunter's seal (ready, or the host's decision).
 */
static u8 voted;
static struct rf_vote *vote;
static u32 deal;
static u8 ready;
static u8 deal_seen;  /* the vote's `dealt` as these cards last took it */
static u8 deal_wait;  /* frames waited for the host's cards */
static u8 deal_mine;  /* this host's cards are the party's: the vote had none yet, or it used Your Terms */
static u32 hud_at;    /* the frame the HUD last showed on */
/* This hunter decides the vote: it's a voter, and the host (both are NOBODY for a hunter not in the vote). */
static int hosting(void) { return vote->me != RF_VOTE_NOBODY && vote->me == vote->host; }
/* The penalties never offered online: about one hunter alone, or (the Added monster) one disc's quest file (new_quest). */
#define ONLINE_OUT (NEEDS_ROAM | NEEDS_SNEAK | NEEDS_COMRADE | NEEDS_CURSE1 | NEEDS_CURSE2 | NEEDS_ADDED2 | NEEDS_ADDED3 | NEEDS_OFFLINE)
_Static_assert((NEEDS_OFFLINE & 0xffffffffull) == 0, "an offline-only bit is one a vote can't carry: 32 and up");
/*
 * In a vote's kinds, not NEEDS_ROAM (which is never offered online, so its bit is free): this disc
 * leaves One cart out, as a faint fails the quest already. The server keeps only the bits every disc
 * sent, and one from before this never sends it: then they all deal One cart, as that disc does.
 * So the server mustn't clear it as a penalty that's never online (apps/adhoc-server/src/pacts.ts).
 */
#define VOTE_ONE_FAINT NEEDS_ROAM
_Static_assert(ONLINE_OUT & VOTE_ONE_FAINT, "the bit is an offline penalty's, free in a vote");

/* What the sealed pact does every frame, and pays at the end. */
static u8 atk_up, frail;
static u8 hunted;
static u8 unseen;
/* Cloaked (pact-cloak.c, after the monster pacts it uses). */
static void cloak(u8 *m, u32 slot);
static void cloak_forget(void);
static u8 cloaking;
/* Frenzied: the percent of its rage meter's threshold a monster needs, and of its rage's length it keeps (0: off). */
static u8 frenzy_needs;
static u16 frenzy_longer;
static u32 frenzied;   /* per monster slot: it was enraged last frame */
static u32 frenzy_seen; /* per monster slot: frenzy() has looked at it */
/* Hunted, per monster slot: the hunter's area it's after, and the frames it's been apart from them. */
static u16 sought[MANAGER_SLOTS], apart[MANAGER_SLOTS];
/* The areas (its own, the hunter's) its AI last decided afresh for, 0 none: Base Camp is never the hunter's. */
static u32 decided[MANAGER_SLOTS];
static u8 noticed;       /* frames left of the notice of why the quest is failing */
static const char *notice;
/* Break: the part asked for, the health it takes off, and its name on the card. */
static u8 break_em, break_bit, break_less;
static u8 break_told, less_told; /* the party's (rf_pact_deal's part and less), to a hunter who takes its pacts up late */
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
static u8 no_shots; /* No rapid fire, Crag or Clust */
static u32 *rapid_at;         /* the flags of the table's entry for the hunter's weapon, zeroed, */
static u32 rapid_was;         /* and what they were */
/* Flash bombs, and traps, the pouch's ids of them (flash_items, trap_items). */
#define FLASH_ITEMS 2
#define TRAP_ITEMS 4
static u8 no_flash, no_traps;
static u8 no_pay_due;        /* no pay, once an emergency's second hunt is over */
static s16 item_seen[FLASH_ITEMS + TRAP_ITEMS]; /* each item's count last frame; -1 not yet read */
static u8 dry, *dry_hunter; /* Dry: healing items can't be used (dry_call), are marked (rf_hook12), and no heal lands on the hunter (rf_hook13) */
static u8 *glass_hunter;    /* Glass: the hunter heat (drain_call) and bombs (rf_hook13) don't hurt, else 0 */
#define COMRADE_SLOTS 3
static u16 gathers;
static u8 counts_seen[MAX_POINTS]; /* each point's gathers left, last frame */
static s16 hp_seen;               /* the hunter's health last frame; -1 not yet read */
static u8 fumble_wait;            /* frames until a hit drops another find */
#define FUMBLE_HIT 3              /* health lost in a frame that's a hit (poison and heat take less) */
#define FUMBLE_WAIT 30
/* The live pouch at the seal: a find is what it holds more of now. */
static u16 sealed_pouch[RF_POUCH_MAX * 2];
/* A small strip at the top, for what a gathering pact just did. */
enum { TOAST_COUNT = 1, TOAST_MET, TOAST_MISSED, TOAST_DROPPED, TOAST_DRY, TOAST_KILLED };
static u8 toast_kind, toast_frames;
static u16 toast_item;
static u8 tally_due; /* Quota's tally (or its "met"), held back while a drop shows: its kind */
/*
 * Winded and Exhausted: `rest` is 1/n of the hunter's stamina recovery
 * while a large monster sees them, 0 for all of it (rest_call), with what's
 * held back of a point in rest_owed. And the frames left of being seen,
 * Bloodthirst's too (boost sets it, keep counts it down).
 */
#define WINDED_SHARE 2    /* half */
#define EXHAUSTED_SHARE 5 /* a fifth, 80% less */
static u8 rest, hunter_seen, rest_owed;
#define SEEN_FRAMES 3
static u8 sealing; /* asked for by the pad hook, done on the next quest frame */
static u8 jackpot;        /* the jackpot taken (its penalty), or 0 */
static u8 jackpot_lost;   /* what lost it (RF_JACKPOT_LOST_*), or 0 */
static u8 jackpot_timed;  /* the quest ended: the speed bonus was paid, or there was none */
static u32 jackpot_zenny; /* the zenny it adds */
static s32 jackpot_penalty; /* the faint's penalty without it */
static s32 jackpot_base;    /* the reward without it */
static u32 soul_zenny;     /* what the party's Soullink added to the reward, */
static u8 soul_draws;      /* and to the quest's draws, taken back if it isn't held (soul_unpay) */
static u8 draws_before;    /* the main table's draws before the pacts' */
static u8 draws_added;     /* and how many of theirs it has (undraw) */
static s32 reward_seen;     /* the reward as of the last frame: a faint's penalty shows as a drop */
static u8 carts;            /* the drops seen in it since the seal: the game's faint penalties taken */
static s32 jackpot_time;  /* the clock when it was sealed */
static u8 bleed;          /* quest frames since Bleeding last took health */
static u8 brawl_far;   /* Brawl: quest frames out of a grounded monster's reach, held at BRAWL_GRACE once the drain starts */
static u8 brawl_fight; /* Brawl: frames left of such a monster on the ground in the hunter's area (seen by the boosters) */
static u8 thirst;         /* Bloodthirst is sealed */
static u8 instinct;          /* Instinct is sealed */
static u8 meal_due;          /* Empty stomach is sealed, and the meal not yet taken */
static s16 hud_was = -1; /* Instinct: the HUD's own off switch (HUD_OFF) before it hid the HUD; -1 while it doesn't */
static void hud_back(void);
static u8 thirst_ticks;   /* clock ticks since it last took health */
static s32 thirst_clock;  /* the quest's clock as of the last frame; -1 not yet read */
static s32 thirst_parts;  /* the hit's monster's part damage this frame, before the other hit callbacks added to it */
static const u8 *thirst_far; /* online, the last monster hit that another console runs, */
static s16 thirst_far_hp;     /* its health as last sent, */
static u32 thirst_far_took;   /* and what the hunter's hits took off it since */
static u8 thirst_owed;    /* health taken off monsters since the last point healed, under THIRST_SHARE */
static u8 capture_only;   /* Capture or nothing is sealed, and no kill yet */
static u32 spared;        /* and: it was captured in another copy of the quest (rf_pact_captured), so its fall is no kill */
static u32 seen_alive;    /* Capture or nothing: bit n, the monster in slot n was seen alive while the quest was under way */
static u8 *quest_seen;    /* the quest state the quest frame hook was last handed */
static u8 edge_capped;    /* Dull blade: sharpness held at edge_cap */
static s16 edge_cap;
static u8 brittle;        /* Brittle blade: every bit of wear taken twice */
static s16 edge_seen;     /* the sharpness last frame */
static u32 blade_due;     /* bit p: blade penalty DULL + p, sealed while the hunter couldn't be read */
static u8 paying;  /* bit k: offer[k]'s item or equipment, until the rewards hook pays it */
static u8 owed;    /* bit k: offer[k]'s equipment, at stake in an emergency quest (rf_pact_owed) */
static u8 vote_lost; /* this quest's vote was: no pacts, for the server's log */
static u8 paid;    /* bit k: it was put in the rewards */
static u8 sealed;  /* bit k: offer[k] was sealed and holds (a blade pact on no blade doesn't) */
static u8 counted; /* the kept pacts were counted, at the rewards */
static u8 drawn_mask; /* bit k: offer[k] is drawn (the others are being drawn) */
static u32 perked;    /* the pact's Guild perks owned (bit RF_PACT_*), read as the offers are drawn */
static u8 redraws;    /* Second Look: a card to draw again this quest */
static u8 winded;     /* Second Wind: the jackpot outlasted a faint, and lost its speed bonus */
static u8 down;       /* the hunter was at 0 health last frame */
/* Soullink (pact-soul.c): SOULLINK (with the Comrades) or SOULLINK2 (the party, online) sealed; 0 for none. */
static u8 souled;
static void soul_forget(void);
static void soul_seal(u32 p);
static void soul_frame(u8 *hunter);
static void soul_over(u8 *hunter);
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
#define RANK_PIECES 2048 /* as src/patches/pact-pool.ts */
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
 * (is_related), or, rarely, any that fits. A card that wants the quest's
 * own and finds none pays something else, never any piece instead. On a
 * gathering quest, the cards of the first two pay only what its gathering
 * points give and pieces made from that, never its large monsters'
 * (only_gathered).
 */
enum { FROM_ANY, FROM_REST, FROM_PARTS };
#define PARTS_WEIGHT 70
#define REST_WEIGHT 30
#define ANY_WEIGHT 5
static u8 from;
/*
 * A slaying of small monsters (Slay 15 Remobras) pays no piece of its rank's
 * top rarity, but on one card in TOP_ODDS: that's for the rank's hunts.
 */
#define TOP_ODDS 100
static u8 slaying;
static u8 top_too; /* this card may pay the rank's top rarity */
static u8 piece_roll; /* 0 to 99: the card pays a piece where it's under its penalty's piece_percent */

static u32 random(u32 n) {
  seed ^= seed << 13;
  seed ^= seed >> 17;
  seed ^= seed << 5;
  return seed % n;
}

/*
 * The offers are drawn from the round and the quest, not the moment: taking
 * a quest again deals the same cards, and Second Look and Your Terms draw the
 * same again too, while the same penalties fit (Empty stomach's meal is spent as
 * a quest is left; the pouch can change). The round (the save's pact_round) moves on as the village
 * does: when a quest's end rolls the village and restocks the farm (the
 * game's roll, hook 8: round_turn), and when the hunter sleeps in the House's
 * bed (stay-in-bed.c, which calls the roll itself). Where the roll isn't
 * found, a quest cleared (rewards) moves it on. The cards' draw keeps a
 * stream of its own (offer_seed); what the pacts roll in the quest
 * (Butterfingers, Hunted...) goes on from the frame.
 */
static struct rf_save_data *pact_data;
static u32 own_round = 1; /* without the save's data */
static u32 offer_seed;

static void next_round(void) {
  if (pact_data) pact_data->pact_round = pact_data->pact_round + 1 ? pact_data->pact_round + 1 : 1;
  else own_round++;
}

void rf_pact_rested(void) { next_round(); }

/* The village's roll at a quest's end: the round moves on with it, and the game's call goes ahead. */
static void round_turn(u8 *arg) {
  const struct rf_menu *m = (const struct rf_menu *)arg;
  if ((u32)rf_pact_village_roll && m->game == (const void *)rf_pact_village_roll) next_round();
}

static u32 mix(u32 h) {
  h ^= h >> 16;
  h *= 0x85ebca6bu;
  h ^= h >> 13;
  h *= 0xc2b2ae35u;
  h ^= h >> 16;
  return h;
}

/* The draw's seed for quest `id` this round; `salt` keeps one draw's stream from another's. */
static u32 round_seed(u32 id, u32 salt) {
  const u32 round = pact_data ? pact_data->pact_round : own_round;
  const u32 h = mix(id * 0x9e3779b1u ^ mix(round * 0x27d4eb2fu ^ salt));
  return h ? h : 0x9e3779b9u;
}

/* The cards are dealt: their stream is kept for redraws, and the quest's own rolls go on from the frame. */
static void dealt(void) {
  offer_seed = seed;
  seed ^= mix(now ^ 0x9e3779b9u);
  if (!seed) seed = 0x9e3779b9u;
}

/* A redraw (Second Look, Your Terms) from the cards' stream. */
static int from_offers(int (*change)(u32), u32 k) {
  const u32 play = seed;
  seed = offer_seed;
  const int changed = change(k);
  offer_seed = seed;
  seed = play;
  return changed;
}

#define HAS(perk) ((perked >> (perk)) & 1)
/* What a card's piece is drawn from: once a card, however many penalties it tries. */
static void roll_pieces(void) {
  had_too = !random(HAD_ODDS);
  top_too = !slaying || !random(TOP_ODDS);
  const u32 w = random(PARTS_WEIGHT + REST_WEIGHT + ANY_WEIGHT);
  from = w < PARTS_WEIGHT ? FROM_PARTS : w < PARTS_WEIGHT + REST_WEIGHT ? FROM_REST : FROM_ANY;
  piece_roll = (u8)random(100);
}

/* A penalty's reward grade: its weight, one up with Master's Due (at most 3). */
static u32 grade(u32 p) {
  const u32 g = penalty[p].weight + HAS(RF_PACT_DUE);
  return g > 3 ? 3 : g;
}
/* Master's Due: a hard pact pays its zenny and items twice (but what seldom drops, item_amount). */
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

/*
 * A card's width and a column of its text: pact-window.c draws with them,
 * and they're here because the editor reads them from this file
 * (scripts/editor/tables.ts, the columns a penalty's name wraps at).
 */
#define COLUMN 7 /* pixels a column at GLYPH */
#define CARD_W 144

#include "pact-added.c"

#include "pact-quest.c"

#include "pact-infest.c"

#include "pact-offers.c"

#include "pact-goals.c"

#include "pact-text.c"

#include "pact-share.c"

static void soul_again(const u8 *hunter); /* pact-soul.c */
#include "pact-keep.c"

#include "pact-hunted.c"

#include "pact-cloak.c"

#include "pact-soul.c"

/*
 * Online the game is stopped only while every hunter on the quest is in the
 * vote: each has the window open, so the party stops and goes on together. A
 * hunter left out of it (one who came late and can't have what was dealt, or
 * a disc without the vote) plays on, and then so do the others, as the vote's
 * window doesn't stop the game: hunters stopped beside one playing would fall
 * out of step with them. The hunters are the unit manager's slots 0-3 (online,
 * no Comrades); without the manager, the game isn't stopped online.
 */
static int party_voting(void) {
  if (vote->phase != RF_VOTE_OPEN && vote->phase != RF_VOTE_DECIDED) return 0;
  if (!rf_pact_units[0] || !rf_pact_pause_fns[SOUND]) return 0;
  u8 *units = *(u8 **)rf_pact_units[0];
  if (!rf_in_ram_words(units)) return 0;
  u32 hunters = 0;
  for (u32 k = 0; k < 4; k++) {
    if (rf_in_ram_words(((u8 **)(units + UNITS_SLOTS))[k])) hunters++;
  }
  return hunters && vote->count >= hunters;
}

/*
 * The game stopped while the window is open, by its own pause (photo.c), and
 * the sound with it. The menus' sounds still play, as in the game's pauses.
 *
 * Online the game's pause(save) refuses: it leaves the byte 0 while the net's
 * online bit is set, before it stops the sound. The pact makes pause's calls
 * itself there: the byte, and the sound's mute and stop. Paused, game_task's
 * frame skips its play update (the hunters, monsters, heat and cold) and its
 * clock, but the connection goes on: the EBOOT's own frame (EU 0x088590B0)
 * runs the session's sends and receives, online, whatever the byte. unpause
 * has no online test, so going on is the same either way.
 */
static void stop(void) {
  if (stopped || !save || !rf_pact_pause_fns[PAUSE_FN] || save[RF_SAVE_PAUSE]) return;
  if (((u32(*)(u8 *, u32))rf_pact_pause_fns[NO_PAUSE_FN])(save, 0)) return;
  if (voted) {
    if (!rf_pact_pause_fns[SOUND]) return;
    save[RF_SAVE_PAUSE] = RF_PAUSED;
    u8 *sound = *(u8 **)rf_pact_pause_fns[SOUND];
    ((void (*)(u8 *, u32))rf_pact_pause_fns[MUTE_FN])(sound, rf_pact_pause_fns[MUTE_ARG]);
    ((void (*)(u8 *, u32, u32))rf_pact_pause_fns[STOP_FN])(sound, rf_pact_pause_fns[STOP_ARG], 0);
  } else {
    ((void (*)(u8 *))rf_pact_pause_fns[PAUSE_FN])(save);
  }
  if (save[RF_SAVE_PAUSE] != RF_PAUSED) return; /* the game didn't pause */
  save[RF_SAVE_PAUSE] = RF_STOPPED;
  stopped = 1;
}

static void go_on(void) {
  if (!stopped) return;
  stopped = 0;
  if (save[RF_SAVE_PAUSE] != RF_STOPPED) return; /* the game went on by itself */
  save[RF_SAVE_PAUSE] = RF_PAUSED;
  ((void (*)(u8 *))rf_pact_pause_fns[UNPAUSE_FN])(save);
}

static void draw(u8 *q);
static void open_window(u8 *q);

/*
 * Online, until the vote opens: then the cards are drawn from its seed and
 * the penalties that fit every hunter on the quest. A vote decided before
 * this hunter saw it open draws them too, and its window seals at once with
 * what was taken. A guest's wait a little longer, for what the host's cards
 * pay (DEAL_WAIT), the game stopped with the host's. No pacts for anyone, or no word from the server: none here.
 */
static void follow_vote(void) {
  const u32 phase = vote->phase;
  if (phase == RF_VOTE_ASKING) return;
  if (phase == RF_VOTE_OPEN || (phase == RF_VOTE_DECIDED && vote->seed)) {
    if (phase == RF_VOTE_OPEN && vote->host != RF_VOTE_NOBODY && !hosting() && !vote->dealt && deal_wait < DEAL_WAIT) {
      deal_wait++;
      return;
    }
    kinds = vote->kinds & ~(needs_t)VOTE_ONE_FAINT;
    if (!(vote->kinds & VOTE_ONE_FAINT)) kinds |= NEEDS_FAINTS;
    deal = vote->seed;
    ready = 0;
    /* Break's part again, from the seed: new_quest's was this hunter's own pick. */
    break_deal = (deal ^ 0x9e3779b9u) | 1;
    if ((kinds & NEEDS_BREAK) && quest_seen) find_break(quest_seen);
    u8 *hunter = quest_seen ? *(u8 **)(quest_seen + HUD_HUNTER) : 0;
    draw_offers(rf_in_ram_words(hunter) ? hunter : 0);
    dealt();
    if (vote->dealt) take_hosts();
    state = PENDING;
    return;
  }
  vote_lost = phase == RF_VOTE_LOST;
  rf_vote_end();
  voted = 0;
  state = SKIPPED;
}

/* The pacts the party voted on, as they were decided. */
void rf_pact_deal(struct rf_pact_deal *out) {
  rf_zero(out, sizeof *out);
  if (state != SEALED || !voted || !taken) return;
  out->seed = vote->seed;
  out->kinds = vote->kinds;
  out->taken = vote->taken;
  out->dealt = vote->dealt != 0;
  if (vote->kinds & NEEDS_BREAK) out->part = break_bit + 1, out->less = break_less;
  for (u32 k = 0; k < OFFERS; k++) out->cards[k] = vote->cards[k];
}

/*
 * This hunter was cut off as the party voted, and is back with it: the vote is one decided before
 * they saw it open (follow_vote). The window shows what was taken, and seals it; the game goes on.
 */
void rf_pact_deal_late(const struct rf_pact_deal *deal) {
  if (!deal->taken || !vote_lost || !is_online() || !rf_vote_late) return;
  if (state != SKIPPED && (state != SEALED || taken)) return;
  if (!rf_vote_late(deal)) return;
  forget();
  offer[OFFERS - 1].reward = REWARDS;
  drawn_mask = 0;
  voted = 1;
  deal_seen = deal_wait = deal_mine = 0;
  break_told = deal->part;
  less_told = deal->less;
  state = VOTING;
}

void rf_pact_captured(u32 em, u32 index) {
  u8 *manager = *rf_monsters;
  if (!rf_in_ram_words(manager)) return;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    const u8 *m = ((u8 **)(manager + MANAGER_MONSTERS))[k];
    if (rf_in_ram_words(m) && m[UNIT_TYPE] == em && *(const s16 *)(m + MONSTER_RECORD) == (s16)index) spared |= BIT(k);
  }
}

u32 rf_pact_open(void) {
  return state == SETTLING || state == PENDING || state == OPEN || closing;
}

static void quest_frame(u8 *q) {
  if (!rf_game_task_loaded()) return;
  quest_seen = q;
  s32 t = *(s32 *)(q + HUD_QUEST + QUEST_TIME);
  /* An emergency's second hunt (emergency.c) has the pacts sealed on the first, and no window of its own. */
  if (rf_emergency_on && rf_emergency_on() && state != SEALED && state != SKIPPED) forget(), state = SKIPPED;
  /*
   * A new quest: none yet since the last one ended (the pad hook saw game_task
   * go), or the clock went up (it counts down, and is full at the start).
   */
  if (state == IDLE || rf_clock_restarted(t, time_seen)) {
    forget();
    faint_cause = 0; /* never an old quest's for a new faint */
    clock_was = limit_was = clock_taken = 0; /* the quest's, not its pacts': not in forget, which a late deal calls midway */
    state = SETTLING;
    settle = 0;
  }
  see_clock(q);
  /*
   * Online, asking starts the vote, whose time the server counts: not before the quest's opening
   * cutscene is over (Lao-Shan Lung's is a minute long), as no window shows during it.
   */
  const int hidden = is_online() && in_cutscene();
  if (state == SETTLING && !hidden && rf_played(save) && ++settle >= SETTLE_MIN) {
    u8 *header = header_of(q);
    /* The hunter's pouch and blade feed the offers: wait for them, up to SETTLE_FRAMES. */
    if (header && (rf_in_ram_words(*(u8 **)(q + HUD_HUNTER)) || settle >= SETTLE_FRAMES)) new_quest(q, header);
    else if (settle >= SETTLE_FRAMES) settle = SETTLE_FRAMES - 1; /* no file yet: try again next frame */
  }
  if (state == VOTING) follow_vote();
  /* The clock waits with the window; online only while the game is stopped, as others may be playing. */
  if (stopped || ((state == OPEN || closing) && !voted)) *(s32 *)(q + HUD_QUEST + QUEST_TIME) = t = held_time;
  if (state == OPEN && voted && !sealing) {
    /*
     * The host's cards, as they change (Your Terms). Decided, the host's own
     * too: what it changed too late for the server is as the others have it.
     */
    if (vote->dealt && (vote->phase == RF_VOTE_DECIDED || (!deal_mine && vote->dealt != deal_seen))) take_hosts();
    /* Decided: what the vote took is taken here too. Lost: nothing is. */
    if (vote->phase == RF_VOTE_DECIDED || vote->phase >= RF_VOTE_NONE) {
      taken = vote->phase == RF_VOTE_DECIDED ? vote->taken : 0;
      vote_lost = vote->phase == RF_VOTE_LOST;
      for (u32 k = 0; k < OFFERS; k++) {
        if ((taken >> k) & 1) stamp_age[k] = 0;
      }
      sealing = 1;
    }
  }
  if (state == OPEN && sealing) {
    sealing = 0;
    seal(q);
    t = held_time = *(s32 *)(q + HUD_QUEST + QUEST_TIME);
    /* The pacts taken show they're sealed before the window closes; the clock waits. */
    if (taken) {
      closing = 1;
      since = 0;
    }
  }
  /* Paused or under photo mode: the pacts' timers (Bleeding, Fumble, Soullink...) wait too. */
  if (state == SEALED && taken && rf_played(save)) {
    keep(q);
    keep_gathering(q);
  }
  time_seen = t;
  /* The HUD hook opened and drew the window just now; stopped, the game skips that hook. */
  if (stopped && state == PENDING) open_window(q);
  if (stopped) draw(q);
  /*
   * The host's window is open while a guest's waits for its cards: the
   * guest's game stops with it, once its HUD has shown (the fade in is over).
   */
  const int waits = state == VOTING && vote->phase == RF_VOTE_OPEN && (stopped || now - hud_at <= 2);
  /* Not stopped, the clock runs under an open window too: a stop holds it from where it is. */
  if ((waits || voted) && !stopped) held_time = t;
  if ((state == OPEN && !voted) || ((state == OPEN || waits) && party_voting())) stop();
  else if (!closing) go_on();
}

#include "pact-window.c"

/* The stick, as the d-pad. */
static u32 stick(const u8 *ctrl) {
  const u8 x = ctrl[CTRL_STICK_X], y = ctrl[CTRL_STICK_Y];
  return (y < 0x30 ? RF_BUTTON_UP : y > 0xd0 ? RF_BUTTON_DOWN : 0) |
         (x < 0x30 ? RF_BUTTON_LEFT : x > 0xd0 ? RF_BUTTON_RIGHT : 0);
}

static void pad(u8 *ctrl) {
  now++;
  /* Out of the quest (the village loads lobby_task where game_task was): the next one is new. */
  if (state != IDLE && !rf_game_task_loaded()) {
    if (voted) rf_vote_end();
    soul_forget();
    hud_back();
    voted = 0;
    home_due = 0;
    state = IDLE;
    uncurse();
    swallow = 0;
    closing = 0;
    go_on();
  }
  /* Solo's Comrades, once the game runs again (still in the quest: just above) */
  if (home_due && !rf_paused(save)) {
    home_due = 0;
    send_home();
  }
  const u16 buttons = (u16)(*(u32 *)(ctrl + CTRL_BUTTONS) | stick(ctrl));
  if (now - drawn > 2) { /* the HUD went: let go */
    if (state == OPEN) state = PENDING;
    closing = 0;
  }
  const u16 pressed = buttons & ~held;
  if (state == OPEN) {
    /* Up and down go between the cards and the foot, and back to the card left. */
    if (pressed & (RF_BUTTON_UP | RF_BUTTON_DOWN)) {
      if (cursor < OFFERS) {
        card_left = cursor;
        cursor = OFFERS;
      } else {
        cursor = card_left;
      }
      sound(SOUND_MOVE);
    }
    /* Left and right go along the cards, round from one end to the other; the foot is a row of its own. */
    if ((pressed & (RF_BUTTON_LEFT | RF_BUTTON_RIGHT)) && cursor < OFFERS) {
      if (pressed & RF_BUTTON_LEFT) cursor = cursor ? cursor - 1 : OFFERS - 1;
      if (pressed & RF_BUTTON_RIGHT) cursor = cursor < OFFERS - 1 ? cursor + 1 : 0;
      sound(SOUND_MOVE);
    }
    /* □ draws the card again (Second Look); R changes its reward (Your Terms; online the host's alone, whose cards are everyone's). */
    if ((pressed & RF_BUTTON_SQUARE) && cursor < OFFERS && redraws) {
      if (from_offers(redraw, cursor)) {
        redraws--;
        flash_age[cursor] = 0;
        stamp_age[cursor] = 0xff;
        sound(SOUND_CHOOSE);
      } else {
        sound(SOUND_REFUSED);
      }
    }
    if ((pressed & RF_BUTTON_R) && cursor < OFFERS && has_terms()) {
      if (from_offers(terms, cursor)) {
        if (voted && hosting()) deal_mine = 1;
        flash_age[cursor] = 0;
        sound(SOUND_MOVE);
      } else {
        sound(SOUND_REFUSED);
      }
    }
    /* Only confirm (the disc's, × EU and ○ JP, traded by Swap × and ○) takes, puts back and seals; the other does nothing here. */
    if (pressed & rf_swap_mask((u32)rf_reward_confirm)) {
      if (cursor < OFFERS) {
        taken ^= 1u << cursor;
        if ((taken >> cursor) & 1) stamp_age[cursor] = 0;
        sound((taken >> cursor) & 1 ? SOUND_CHOOSE : SOUND_BACK);
      } else if (voted) {
        /* A vote: the host's seal decides it (the server's word comes back); the others' say they're ready. */
        ready = !ready;
        sound(ready ? SOUND_CHOOSE : SOUND_BACK);
      } else {
        sealing = 1;
        if (!taken) sound(SOUND_CHOOSE); /* a pact's cards make their own as they're sealed */
      }
    }
    if (voted && !sealing && hosting()) deal_out();
    if (voted && !sealing) rf_vote_cast(taken | (ready ? RF_VOTE_SEALED : 0));
    swallow = 1;
  } else if (closing) {
    if (pressed) closing = 0; /* a press skips the rest of the sealing */
    swallow = 1;
  }
  if (stopped && state == VOTING) swallow = 1; /* waiting for the host's cards */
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
 * sealed, it closes the menu. Solo's skip of the quest end's despawn (skip_despawn) and the Added
 * monster's hold at the quest start's spawn and the per-frame track call (added_call) come the same way.
 */
#define MENU_COMBINE 1
/*
 * The quest START menu's Options, its entry 9 on every disc: each frame it
 * runs, `run(hud, 9, buttons)` moves its cursor (HUD +0x57F) with up and
 * down, then left or right turns its row's setting. Row 0 is the HUD's off
 * switch (HUD_OFF).
 */
#define MENU_OPTIONS 9
#define OPTIONS_CURSOR (HUD_PAGE + 1)
/*
 * Instinct, while it hides the HUD: the Options still open and work, but left
 * and right on the HUD's row are refused, with the game's buzz, as the game
 * refuses its row 1 while the HUD is off. Up or down in the same frame may
 * land on it, so they keep left and right out too.
 */
static void instinct_options(struct rf_menu *m) {
  if (hud_was < 0 || m->handled || m->site != RF_MENU_QUEST * 4 + RF_MENU_RUN || (m->args[1] & 0xff) != MENU_OPTIONS)
    return;
  const u32 b = m->args[2];
  const u32 turn = RF_BUTTON_LEFT | RF_BUTTON_RIGHT;
  if (!(b & turn)) return;
  const u8 *hud = (const u8 *)m->args[0];
  if (hud[OPTIONS_CURSOR] && !(b & (RF_BUTTON_UP | RF_BUTTON_DOWN))) return;
  sound(SOUND_REFUSED);
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], b & ~turn, m->args[3]);
  m->handled = 1;
}

/* Instinct, while it hides the HUD: off with L held too, which the game shows it for. */
static void instinct_held(const struct rf_menu *m) {
  if (hud_was >= 0 && m->game == rf_pact_hud_off_set) ((u8 *)m->args[0])[HUD_OFF_NOW] = 1;
}

static void menu_hook(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  instinct_held(m);
  skip_despawn(arg);
  added_call(arg);
  round_turn(arg);
  instinct_options(m);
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

/*
 * Online, a hit on a monster another console runs, which RF_HOOK_HIT never gets: Bloodthirst's heal, and
 * Clean cuts' bounce (the hit function grades the hit before it stops there).
 */
static void pact_hit_elsewhere(u8 *arg) {
  thirst_elsewhere(arg);
  clean_hit(arg);
}

/* Bloodthirst's heal, after the hit callbacks that add to the hit's damage (runtime.c's order), and Clean cuts' bounce. */
void rf_pact_hits_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  rf_on(RF_HOOK_HIT, thirst_hit);
  rf_on(RF_HOOK_HIT, clean_hit);
  rf_on_hit_elsewhere(pact_hit_elsewhere);
}

void rf_pact_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  if ((u32)rf_pact_test == 2) {
    struct rf_save_data *d = rf_save_data();
    if (d->pact_marks < TEST_MARKS) d->pact_marks = TEST_MARKS;
    if (d->pact_jackpots < TEST_JACKPOTS) d->pact_jackpots = TEST_JACKPOTS;
    /* The perks' balance (perks.c): the game's count less what perks cost */
    u32 *points = (u32 *)(s + RF_SAVE_GUILD_POINTS);
    if (*points < TEST_POINTS + d->points_spent) *points = TEST_POINTS + d->points_spent;
  }
  seed = (u32)s ^ 0x9e3779b9;
  pact_data = rf_save_data();
  /* A save's first round: from its zenny, so two saves seldom deal the same. */
  if (pact_data && !pact_data->pact_round) pact_data->pact_round = mix(*(u32 *)(s + RF_SAVE_ZENNY) ^ 0x2545f491u) | 1;
  state = IDLE;
  stopped = 0;
  rf_on(RF_HOOK_PAD, pad);
  rf_on(RF_HOOK_QUEST_FRAME, quest_frame);
  rf_on(RF_HOOK_HUD, hud_hook);
  rf_on(RF_HOOK_REWARDS, rewards);
  rf_on(RF_HOOK_QUEST_LOAD, added_load);
  rf_on(RF_HOOK_MENU, menu_hook);
  rf_on(RF_HOOK_MENU, keep_calls);
  rf_on(RF_HOOK_MENU, cloak_call);
  rf_on(RF_HOOK_HIT, thirst_seen);
  rf_add_booster(boost);
  rf_add_chaser(hunted_exit);
}
