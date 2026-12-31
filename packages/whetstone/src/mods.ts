/**
 * Applies Whetstone's mods to loaded game data: the camera, HUD, quality of
 * life and monster behaviour patches, and the code loader their blob code
 * goes in with. Deterministic: the same game and settings give the same
 * edits. A randomizer built on Whetstone (randomfu) runs its shuffles first,
 * then this, handing it the AI scripts and quests as it left them and its own
 * blob features to link in the same loader.
 *
 * `applyMods` runs in phases: the monster AI's data patches, the early data
 * patches (`EARLY_MODS`), the blob's features and the code loader they go in
 * (`addBlobMods`: prepare, install, report), the notes those leave on the AI
 * patches, the patches every disc gets (`DISC_MODS`), a randomizer's late
 * patches, then the data patches that go last (`DATA_MODS`). A mod is a
 * `LoaderFeature` in one of the feature lists, or a `StaticMod` in one of
 * those: adding one means adding it to its list. The camera, the screen
 * ratio, the target camera, the monster boosts (elites, Aggression's pauses,
 * calm small monsters), online play, reward screen categories, the START
 * menu entry and the Guild perks each have a step of their own in
 * `prepareLoader` (`prepareCameraCode`, `prepareElites` and the like), as
 * each needs something of another's. A step is in its mod's patch file, and
 * they share a `LoaderPlan` (`src/loader-plan.ts`).
 */
import type { Edits } from "./edits.js";
import { loadEmOverlays, type GameData } from "./game/load.js";
import { patchShortcuts } from "./patches/shortcuts.js";
import { patchJapanNames } from "./patches/japan-names.js";
import { patchJapanRewards } from "./patches/japan-rewards.js";
import { makeBlobStrings, type LocaleBundle } from "./locale.js";
import { monsterNames } from "./names.js";
import { type BlobTable, decodeObjects, hasTownSections } from "./blob/link.js";
import { RUNTIME_OBJECTS } from "./blob/runtime-object.js";
import {
  AGGRESSION_IDLE_FRAMES,
  AGGRESSION_TAIL_SPEED,
  ELITE_IDLE_FRAMES,
  ELITE_TAIL_SPEED,
  encodeMotionTails,
  prepareAggressionPauses,
} from "./patches/aggression.js";
import { bootReport, patchBoot } from "./patches/boot.js";
import { dungBombs } from "./patches/dung.js";
import { roamAnyMap } from "./patches/roam.js";
import { khezuScent } from "./patches/scent.js";
import type { MoreImports } from "./patches/more-imports.js";
import { hallEntry } from "./patches/hall-entry.js";
import { questBoard } from "./patches/quest-board.js";
import { loadPacing } from "./patches/load-pacing.js";
import { frames60 } from "./patches/frames60.js";
import { seeThrough } from "./patches/see-through.js";
import { addButtonIcons, buttonIconsFeature } from "./patches/button-icons.js";
import { addCueArt } from "./patches/gather-cue-art.js";
import {
  aspectFactor,
  cameraOn,
  cameraReport,
  patchProjection,
  prepareCameraCode,
} from "./patches/camera.js";
import {
  hudChoiceReport,
  hudChoices,
  prepareScreenRatio,
  type RatioSites,
} from "./patches/ratio.js";
import { addCodeLoader, type CodeLoaderOptions } from "./patches/code-loader.js";
import { dataInstallReport, patchDataInstall } from "./patches/data-install.js";
import { equipmentPreviewsReport, patchEquipmentPreviews } from "./patches/equipment-previews.js";
import { patchSpareCpu } from "./patches/spare-cpu.js";
import { findTownSites, TOWN_OBJECTS } from "./patches/town-bank.js";
import { combineList } from "./patches/combine-list.js";
import { bulkCombine } from "./patches/combine.js";
import { itemSets } from "./patches/item-sets.js";
import { supplyMark } from "./patches/supply-mark.js";
import { felyneRename } from "./patches/felyne-rename.js";
import { quickEquip } from "./patches/quick-equip.js";
import { faceGender } from "./patches/face-gender.js";
import { favorites } from "./patches/favorites.js";
import { itemFilters } from "./patches/item-filters.js";
import { hideHelmet } from "./patches/helmet.js";
import { easyGathering } from "./patches/gather.js";
import { damageNumbers } from "./patches/damage.js";
import { patchElementMotion } from "./patches/element-motion.js";
import { findChase, patchHold } from "./patches/chase.js";
import { CHASE_PROBLEM, findMonsterBase, prepareElites } from "./patches/elite.js";
import { findSightGate } from "./patches/monster-sight.js";
import {
  type CallGroup,
  callTrack,
  type EntryHook,
  findHookSites,
  findPadSites,
  type HitSite,
  type HookSites,
  type LoaderCall,
  type MenuSites,
  numberCalls,
  type PadSites,
  type PickSite,
  type QuestLoadSites,
} from "./patches/game-hooks.js";
import { harvestAll } from "./patches/harvest.js";
import { farmUpgrades } from "./patches/farm-upgrades.js";
import { CARVE_RESCUE, perksReport, prepareGuildPerks } from "./patches/perks.js";
import { hallMeals } from "./patches/hall-meals.js";
import { hallSmithy } from "./patches/hall-smithy.js";
import { requestBoard } from "./patches/requests-board.js";
import { menuPages } from "./patches/menu-pages.js";
import { saveAnywhere } from "./patches/save-anywhere.js";
import { contractFee } from "./patches/contract-fee.js";
import { saveCheck } from "./patches/save-check.js";
import { sharedUrgents } from "./patches/shared-urgents.js";
import { earlyTigrex } from "./patches/early-tigrex.js";
import { emptyComrade } from "./patches/empty-comrade.js";
import { poogieFollow } from "./patches/poogie-follow.js";
import { stayInBed } from "./patches/stay-in-bed.js";
import { chefBubbles } from "./patches/chef-bubble.js";
import { chefDuel } from "./patches/chef-duel.js";
import { merchantGear } from "./patches/merchant-gear.js";
import { extraHunter } from "./patches/extra-hunter.js";
import { huntRejoin } from "./patches/hunt-rejoin.js";
import { pouchSlots } from "./patches/pouch-slots.js";
import { huntStats } from "./patches/hunt-stats.js";
import { hunterMarks } from "./patches/hunter-marks.js";
import { signalBars } from "./patches/signal-bars.js";
import { awayHunters } from "./patches/away.js";
import { hallMoves } from "./patches/hall-moves.js";
import { newGestures } from "./patches/new-gestures.js";
import { downloadBonusesReport, patchDownloadBonuses } from "./patches/download-bonuses.js";
import { dlcQuests } from "./patches/dlc-quests.js";
import { eventQuests } from "./patches/event-quests.js";
import { swarm } from "./patches/swarm.js";
import { wardrobe } from "./patches/wardrobe.js";
import { putAll } from "./patches/put-all.js";
import { fluteCalls } from "./patches/flute.js";
import { wideArea } from "./patches/wide-area.js";
import { weaponHistory } from "./patches/weapon-history.js";
import { applySixHunters } from "./patches/six-hunters.js";
import { attackHitboxes } from "./patches/hitboxes.js";
import { bestiary } from "./patches/bestiary.js";
import { itemList } from "./patches/item-list.js";
import { intro } from "./patches/intro.js";
import { lastPlayed } from "./patches/last-played.js";
import { mitigation } from "./patches/mitigation.js";
import { questTime } from "./patches/quest-time.js";
import { trueValues } from "./patches/true-values.js";
import { improvePips } from "./patches/improve-pips.js";
import { keyQuests } from "./patches/key-quests.js";
import { weaponTree } from "./patches/weapon-tree.js";
import { wishlist } from "./patches/wishlist.js";
import { newGear } from "./patches/new-gear.js";
import { smithyFill } from "./patches/smithy-fill.js";
import { decorationNames } from "./patches/decoration-names.js";
import { menuObjects, prepareMenu } from "./patches/menu.js";
import { keepMonstersInReach, makeMonstersAggressive, readScripts } from "./patches/monster-ai.js";
import {
  calmCephalosNote,
  calmChoiceTable,
  keepReachInCalm,
  prepareCalmSmalls,
} from "./patches/calm-smalls.js";
import { hallEquipment } from "./patches/hall-equipment.js";
import { hallRebuild } from "./patches/hall-rebuild.js";
import { fucompleteClashes, fucompleteReport, isFuComplete } from "./patches/fucomplete.js";
import { houseQuestReport, patchHouseQuest } from "./patches/house-quest.js";
import {
  patchFastRepeat,
  patchInstantText,
  patchQuickPutIn,
  patchQuickSupply,
} from "./patches/menu-speed.js";
import { monsterHp } from "./patches/monster-hp.js";
import {
  findVillageChest,
  patchVillageChest,
  villageChestReport,
} from "./patches/village-chest.js";
import { villageNight } from "./patches/village-night.js";
import { villageBird } from "./patches/village-bird.js";
import { disableOnline, offlineReport } from "./patches/no-online.js";
import { netPatienceReport, patchNetPatience } from "./patches/net-patience.js";
import { netSend } from "./patches/net-send.js";
import { onlineReport, prepareOnlinePlay } from "./patches/online.js";
import { patchCoverArt } from "./patches/icon.js";
import { discIdReport, patchDiscId } from "./patches/disc-id.js";
import { patchPlainData, plainDataReport } from "./patches/plain-data.js";
import { patchSaveFolder, saveFolderReport } from "./patches/save-folder.js";
import { addNodeMap } from "./patches/node-map.js";
import { paintReport, patchPaintStays } from "./patches/paint.js";
import { climbReport, patchClimbSpeed } from "./patches/climb.js";
import { loadedGunlanceReport, patchLoadedGunlance } from "./patches/loaded-gunlance.js";
import { patchSmallBodies, smallBodiesReport } from "./patches/small-bodies.js";
import { addRareSound } from "./patches/rare-sound.js";
import { patchCrabBlood } from "./patches/crab-blood.js";
import { locateMonsterChunks } from "mhfu-extract/src/monsters/hitzones.js";
import { addAlternativeGoals } from "./patches/alternative-goals.js";
import { bringCephalosCloser, easierLiverOfLegend } from "./patches/liver-of-legend.js";
import {
  dimsPause,
  findPauseSites,
  patchDim,
  type PauseSites,
  photoMode,
} from "./patches/photo.js";
import { lightSensitivity } from "./patches/light-sensitivity.js";
import { swapConfirm } from "./patches/swap-confirm.js";
import { colourBlind } from "./patches/colour-blind.js";
import { peddlerPack } from "./patches/peddler-pack.js";
import { peddlerStock } from "./patches/peddler-stock.js";
import { poogieLuck } from "./patches/poogie-luck.js";
import { emergencyQuests } from "./patches/emergency.js";
import { questEnd } from "./patches/quest-end.js";
import { sharpnessEdge } from "./patches/sharpness-edge.js";
import { lostStamina } from "./patches/lost-stamina.js";
import { buffTimers } from "./patches/buff-timers.js";
import { hornSongs } from "./patches/horn-songs.js";
import { areaExits } from "./patches/area-exits.js";
import { monsterWounds } from "./patches/wounds.js";
import { paintPrimer } from "./patches/primer.js";
import { sleepGrace } from "./patches/sleep-grace.js";
import { patchSiegeCap, siegeCapReport } from "./patches/siege-cap.js";
import { siegeMarch } from "./patches/siege-march.js";
import { smallHits } from "./patches/small-hits.js";
import { soundLevels } from "./patches/sound-levels.js";
import { autoClimb } from "./patches/auto-climb.js";
import { sharpenStrokes } from "./patches/sharpen-strokes.js";
import { huntingHorn } from "./patches/horn.js";
import { monsterShadows } from "./patches/monster-shadows.js";
import { silhouette } from "./patches/silhouette.js";
import { endlessHunt } from "./patches/endless.js";
import { overrun } from "./patches/overrun.js";
import { sendAll } from "./patches/send-all.js";
import {
  prepareRewardScreen,
  type RewardColors,
  rewardColorsReport,
} from "./patches/reward-colors.js";
import {
  type TargetCamera,
  targetCameraReport,
  prepareTargetCameraCode,
} from "./patches/target-camera.js";
import { notApplied, type Report } from "./report.js";
import {
  addFeature,
  type LoaderPlan,
  type MonsterBoosts,
  type StaticContext,
} from "./loader-plan.js";
import { pactFeature } from "./patches/pact.js";
import { pactVote } from "./patches/pact-vote.js";
import type { Rng } from "./rng.js";
import type { ExtraModSettings, WhetstoneSettings } from "./settings.js";

/** Relocatable blob objects, as `decodeObjects` gives them. */
export type BlobObject = { name: string; data: Buffer };

/** The settings `applyMods` takes: Whetstone's, and the extras a randomizer may set. */
export type ModSettings = WhetstoneSettings & Partial<ExtraModSettings>;

export type { CallGroup, LoaderCall } from "./patches/game-hooks.js";

/** What a feature's blob code brings to the code loader, found on this disc. */
export interface LoaderPart {
  objects: readonly BlobObject[];
  externs: Record<string, number>;
  /** Tables built per disc, linked after the code (`linkBlob`) and left out when it is. */
  data?: Record<string, Buffer>;
  /**
   * Tables only the town reads, for the town bank (`town-bank.ts`): linked
   * with `data` where the bank can't go in. Its code must not read them
   * unless `rf_town_ready()`.
   */
  town?: Record<string, BlobTable>;
  /**
   * Tables that stay on the disc, for code that reads them a page at a time
   * (`disc-page.ts`): its extern for one is where it starts in the blob's file.
   */
  disc?: Record<string, Buffer>;
  /** Routines of the game's whose entry it hooks, for a feature of `STANDALONE_FEATURES`. */
  entryHooks?: readonly EntryHook[];
  /** The hunter's hits (hook 7), for damage numbers, monster wounds and the pact: the same site. */
  hit?: HitSite;
  /** The quest loader's calls, for a feature that hooks them (hook 3). */
  questLoad?: QuestLoadSites;
  /** The game's picker, for the one feature that hooks it (hook 5, Poogie's luck). */
  pick?: PickSite;
  /** `lobby_task`'s call to the quest card, for the one feature that hooks it (hook 6, key quests). */
  questCard?: { call: number; card: number };
  /**
   * Its calls of hook 8, for a feature of `CALL_ORDER` (every one of
   * `MENU_FEATURES`, and photo mode), the monsters' update call Khezu's
   * scent and Dung Bombs share, or one listed in `features` or the pact,
   * whose code knows them by their target.
   */
  calls?: readonly LoaderCall[];
  /** System calls the game doesn't import that it uses, where they can be added: its externs for them are weak. */
  imports?: MoreImports;
  /** Its changes to the game's own files, made when it went in, for a feature of `MENU_FEATURES` or a testing option's. */
  patch?: (edits: Edits) => void;
  /** Its report when it went in, for a feature of `MENU_FEATURES`: `applyMods` says why when it didn't. */
  report?: Report;
  /**
   * Its report, for any other feature that's on, once it's known whether the
   * loader went in, and whether the START menu entry did with it. A standalone
   * feature also gets the features prepared, to tell which others went in with it.
   */
  finish?: (applied: boolean, inMenu: boolean, prepared: ReadonlySet<LoaderFeature>) => Report;
}

/** What `applyMods` has found on the disc when it prepares a feature. */
export interface FeatureContext {
  game: GameData;
  /** The disc's files as the shuffles and the mods so far left them. */
  edits: Edits;
  settings: ModSettings;
  /** The game hooks' sites, or why they weren't found. */
  sites: HookSites | string;
  /** The pad hook's sites at least (all of `sites` when they were found), or why not. */
  hookSites: HookSites | PadSites | string;
  /** The game's pause, or why it wasn't found. */
  pause: PauseSites | string;
  /** Both START menus' calls, for a feature of `MENU_FEATURES`; none for any other. */
  menus: readonly MenuSites[];
  /** The game's list window, box() (`rf_box`), for a feature of `MENU_FEATURES`; 0 for any other. */
  box: number;
  /** For what a feature that goes in has to say before the loader's report. */
  reports: Report[];
  /** The testing options. */
  options: ModsOptions;
  /** `ModsOptions.endlessTest`. */
  endlessTest: boolean;
  /** `ModsOptions.overrunTest`. */
  overrunTest: boolean;
}

/**
 * A feature with blob code, as its patch file describes it: when it's on, how
 * it's found on a disc and what it brings to the code loader. `applyMods`
 * links them, hooks them and reports on them in the order of their list:
 * `STANDALONE_FEATURES`, `FIXED_FEATURES`, `MENU_FEATURES`, or a randomizer's
 * own (randomfu's Unknown Monster quests) with the Hunter's Pact
 * (`pactFeature`). The mods that aren't one have a step of their own in
 * `prepareLoader`.
 */
export interface LoaderFeature {
  /** Its name in the log. */
  title: string;
  /** Whether the settings turn it on; left out, it's on wherever it's listed. */
  on?(settings: ModSettings): boolean;
  /**
   * Whether the START menu's window switches it: it goes in even when it's
   * off, and then says nothing if it can't.
   */
  inGame?: boolean;
  /** One listed before it that leaves it nothing to do, when that goes in, for a feature of `MENU_FEATURES`. */
  replacedBy?: LoaderFeature;
  /** Its part for the loader, or why it can't go in. */
  prepare(context: FeatureContext): LoaderPart | string;
}

/**
 * The features that go in without the START menu entry when they're on. The
 * window there switches them, so they go in when they're off too, unless the
 * loader doesn't fit with them. In link order, which is also their reports'.
 */
const STANDALONE_FEATURES = {
  /** Before the camera. */
  first: [monsterHp, attackHitboxes],
  /** After it and the screen ratio. */
  middle: [photoMode, lightSensitivity, swapConfirm, colourBlind, seeThrough, frames60],
  /** Last before the START menu entry. */
  last: [damageNumbers],
} satisfies Record<string, readonly LoaderFeature[]>;

/**
 * The features the START menu doesn't switch: each goes in when it's on, and
 * only then, in a lean loader too. In link order; their reports' is
 * `reportLoader`'s.
 */
const FIXED_FEATURES = {
  /** On the monsters' update, after Aggression's pauses and before calm small monsters. */
  monsters: [khezuScent, dungBombs, roamAnyMap, siegeMarch],
  /** On the pad hook alone, after calm small monsters. */
  lobby: [poogieLuck, keyQuests],
  /** On the load step's call and the pad hook. */
  loading: [loadPacing],
} satisfies Record<string, readonly LoaderFeature[]>;

/**
 * The features on the START menu's hook (hook 8), which go in, and out, with
 * Whetstone's entry there. In link order, which is also their reports':
 * another order is another disc. Their calls' order is `CALL_ORDER`'s, and
 * the steps between these groups are in `prepareLoader`'s order.
 */
export const MENU_FEATURES = {
  /** Before Reward screen categories. */
  first: [sendAll],
  /** Before the Guild perks. */
  middle: [
    menuPages,
    questEnd,
    endlessHunt,
    emergencyQuests,
    overrun,
    weaponTree,
    wishlist,
    newGear,
    smithyFill,
    decorationNames,
    improvePips,
    favorites,
    itemFilters,
    weaponHistory,
    harvestAll,
    farmUpgrades,
    bulkCombine,
    combineList,
    supplyMark,
    itemSets,
    wardrobe,
    putAll,
    felyneRename,
    quickEquip,
    faceGender,
    hideHelmet,
    mitigation,
    questTime,
    trueValues,
    silhouette,
    villageNight,
    villageBird,
    areaExits,
    monsterShadows,
    monsterWounds,
    smallHits,
    sleepGrace,
    paintPrimer,
    huntingHorn,
    fluteCalls,
    wideArea,
    autoClimb,
    sharpenStrokes,
    easyGathering,
    sharpnessEdge,
    lostStamina,
    hornSongs,
    buffTimers,
    intro,
    huntStats,
  ],
  /** After them, but for the Guild perks' report, which is last. */
  last: [
    hallMeals,
    hallSmithy,
    hallEquipment,
    hallRebuild,
    stayInBed,
    poogieFollow,
    saveAnywhere,
    contractFee,
    saveCheck,
    sharedUrgents,
    earlyTigrex,
    chefBubbles,
    chefDuel,
    merchantGear,
    peddlerPack,
    peddlerStock,
    bestiary,
    itemList,
    hunterMarks,
    signalBars,
    awayHunters,
    hallMoves,
    netSend,
    newGestures,
    eventQuests,
    dlcQuests,
    requestBoard,
    swarm,
    buttonIconsFeature,
    lastPlayed,
    emptyComrade,
    soundLevels,
    questBoard,
    hallEntry,
  ],
} satisfies Record<string, readonly LoaderFeature[]>;
type MenuGroup = keyof typeof MENU_FEATURES;

/** Hook 8's calls that aren't a feature's, by whose they are. */
type OtherCalls = { "target camera"?: readonly LoaderCall[]; "Guild perks"?: readonly CallGroup[] };

/**
 * Whose calls of hook 8 come first, in their order on every disc, which
 * isn't the link order (Hall meals' come after the pips'). Each call's
 * number is its place, `FIRST_CALL_SITE` on, and blob code that knows a
 * call by its site depends on it: send-all.c knows Send All's as the first.
 * Every feature of `MENU_FEATURES` has a place, as does photo mode (a
 * feature with calls and none is refused), and they all go in (and out) with
 * the START menu entry. After them come the calls `installLoader`
 * adds: the screen ratio's, Reward screen categories', and the rest.
 */
export const CALL_ORDER = [
  sendAll,
  "target camera",
  improvePips,
  hallMeals,
  // hall-smithy.c knows its calls by their target: the town's frame, the point search, the
  // talk's begin, the cursor's two sounds and the exit's camera.
  hallSmithy,
  // hall-equipment.c knows its call by its site.
  hallEquipment,
  // hall-rebuild.c knows its calls by their target, the queue's frame.
  hallRebuild,
  stayInBed,
  // poogie-follow.c knows its calls by their targets.
  poogieFollow,
  // contract-fee.c knows its calls by their target and size.
  contractFee,
  // save-check.c knows its call by its target.
  saveCheck,
  // shared-urgents.c knows its call by its site.
  sharedUrgents,
  // early-tigrex.c knows its call by its site.
  earlyTigrex,
  // chef-bubble.c knows its call by its target.
  chefBubbles,
  // merchant-gear.c knows its calls by their targets.
  merchantGear,
  // peddler-pack.c knows its call by its target.
  peddlerPack,
  // peddler-stock.c knows its calls by their targets.
  peddlerStock,
  harvestAll,
  // farm-upgrades.c knows its calls by their targets.
  farmUpgrades,
  bulkCombine,
  supplyMark,
  // weapon-tree.c knows its calls by their target.
  weaponTree,
  // wishlist.c takes the smithy's calls and the town HUD's layer-11 draw, known by their targets.
  wishlist,
  // new-gear.c takes the weapon tree's calls, before weapon-tree.c (its init is first).
  newGear,
  // smithy-fill.c knows its calls by their targets; runtime.c gives it them ahead of the callbacks.
  smithyFill,
  // decoration-names.c takes the weapon tree's calls too, likewise.
  decorationNames,
  itemSets,
  // wardrobe.c knows Item Sets' calls, which it shares, by their targets.
  wardrobe,
  // put-all.c knows its call by its site.
  putAll,
  quickEquip,
  bestiary,
  // item-list.c knows its calls by their sites.
  itemList,
  faceGender,
  hideHelmet,
  mitigation,
  // quest-time.c knows its call by its target.
  questTime,
  // true-values.c knows its calls by their target.
  trueValues,
  // silhouette.c knows its calls (the scene's draw, the skeleton update) by their targets.
  silhouette,
  // photo.c knows its town calls by their targets; they share the town's frame with others.
  photoMode,
  // village-night.c knows its calls (draw, town HUD, initStagePac, bed poll) by their targets.
  villageNight,
  // village-bird.c knows its calls (the scene draw, the town HUD) by their targets: the same calls.
  villageBird,
  // area-exits.c knows it by its target too: the same call.
  areaExits,
  // wounds.c knows it by its target too: the same call.
  monsterWounds,
  // monster-shadows.c knows its calls (the scene's draw, the lists' swap) by their targets, shared too.
  monsterShadows,
  // hitboxes.c knows it by its target too: the same call.
  attackHitboxes,
  // No calls.
  smallHits,
  // No calls.
  sleepGrace,
  // primer.c knows its calls by their sites.
  paintPrimer,
  // horn.c knows its calls by their target.
  huntingHorn,
  // flute.c knows its call by its site.
  fluteCalls,
  // wide-area.c knows its call by its site.
  wideArea,
  // auto-climb.c knows its call by its site.
  autoClimb,
  // sharpen-strokes.c knows its calls by their sites.
  sharpenStrokes,
  easyGathering,
  // sharpness-edge.c knows its call by its target.
  sharpnessEdge,
  // lost-stamina.c draws on the HUD hook: no calls.
  lostStamina,
  // horn-songs.c draws on the HUD hook: no calls.
  hornSongs,
  favorites,
  // item-filters.c knows its calls by their targets: Bulk combine's and favorites' are among them.
  itemFilters,
  // combine-list.c knows its calls by their targets: Bulk combine's are among them, whose sites are in a row.
  combineList,
  // Weapon names take favorites' swap and sort and the tree's smithy calls, known by their targets.
  weaponHistory,
  intro,
  // chef-duel.c knows the board's calls by their sites, the rest by their targets.
  chefDuel,
  // menu.c knows the START menus' cursor moves and their lists' box() by their sites.
  menuPages,
  // endless.c knows the reward grid's calls by their target, the clock's by its site.
  endlessHunt,
  // No calls yet.
  emergencyQuests,
  // No calls yet.
  questEnd,
  overrun,
  saveAnywhere,
  // hunter-marks.c knows its call by its site.
  hunterMarks,
  // signal-bars.c knows its call by its site; it shares Hunter marks' plate icon call.
  signalBars,
  // event-quests.c knows its call by its site.
  eventQuests,
  // No calls.
  swarm,
  buttonIconsFeature,
  // A group per track (`Perks.calls`).
  "Guild perks",
  // felyne-rename.c knows its calls by their sites; it shares Second Comrade's name plate print.
  felyneRename,
  // After the welcome window and the perks, whose town and gathering calls it shares; hunt-stats.c
  // knows its calls by their targets.
  huntStats,
  // see-through.c knows its call, the swap (60 FPS's too), by its target.
  seeThrough,
  // frames60.c knows its calls by their targets.
  frames60,
  // last-played.c knows its call by its site.
  lastPlayed,
  // empty-comrade.c knows its calls by their sites.
  emptyComrade,
  // sound-levels.c knows its call by its target.
  soundLevels,
  // buff-timers.c knows its calls by their sites.
  buffTimers,
  // dlc-quests.c knows its calls by their sites.
  dlcQuests,
  // requests.c & requests-board.c: gather, village roll, hall board open and shared town HUD draw.
  requestBoard,
  // quest-board.c knows the board's, the transfer's and the hall's ask's steps by their targets, the copy and an answer by their sites.
  questBoard,
  // hall-entry.c knows its calls by their targets.
  hallEntry,
  // away.c knows its call, the village ghosts' too, by its site.
  awayHunters,
  // new-gestures.c knows its calls by their targets, the look-up of a name by its site.
  newGestures,
  // hall-moves.c knows its call by its target.
  hallMoves,
  // net-send.c knows its call by its target.
  netSend,
] as const satisfies readonly (LoaderFeature | keyof OtherCalls)[];

/**
 * The groups of `CALL_ORDER`, from the features' parts and the other calls,
 * which go in with the START menu entry. A feature's call that
 * an earlier one took (the smithy's box grid) is shared. Throws for a part
 * with calls whose feature has no place in `order`, which would lose them.
 */
export function menuCallGroups(
  parts: ReadonlyMap<LoaderFeature, LoaderPart>,
  others: OtherCalls,
  order: readonly (LoaderFeature | keyof OtherCalls)[] = CALL_ORDER,
): CallGroup[] {
  for (const [feature, part] of parts) {
    if (part.calls?.length && !order.includes(feature)) {
      throw new Error(
        `${feature.title} has calls of hook 8 but no place in CALL_ORDER (mods.ts), which numbers them`,
      );
    }
  }
  const groups = order.flatMap((owner): CallGroup[] =>
    owner === "Guild perks"
      ? [...(others[owner] ?? [])]
      : owner === "target camera"
        ? [{ calls: others[owner] ?? [] }]
        : [{ calls: parts.get(owner)?.calls ?? [], share: "address" }],
  );
  return groups;
}

/**
 * The options for testing, which no setting turns on, and what a randomizer
 * hands over. `RunOptions` (`src/run.ts`) passes the testing ones on.
 */
export interface ModsOptions {
  /** For testing in game: a happy Poogie always gives the rarest reward. */
  poogieTest?: boolean;
  /**
   * For testing in game: Poogie's Pen's Bonded (hunts cleared after a happy
   * pet) starts at least this high.
   */
  poogieBonded?: number;
  /**
   * For testing in game: the Guild Hall Felyne's "See the perks" opens the
   * Guild perks' design board, where every perk is for sale and the gates' progress is made up.
   */
  perksBoard?: boolean;
  /** The AI scripts as a randomizer left them (`readScripts`); read from the disc otherwise. */
  scripts?: ReturnType<typeof readScripts>;
  /** The quests as a randomizer left them, for whose large monsters reach leans; the disc's otherwise. */
  quests?: readonly { largeMonsters: readonly { monsterId: number }[] }[];
  /** A randomizer's blob features, linked with the mods'. */
  features?: readonly LoaderFeature[];
  /** The Hunter's Pact's reward pool's draw: a randomizer's seed; one fixed draw otherwise. */
  pactRng?: Rng;
  /** For testing in game: the Hunter's Pact's milestones and Guild Points start high. */
  pactTest?: boolean;
  /** For testing in game: the endless hunts are first on the Village Chief's 6★ board (easier to reach than the Guild's), roll their rewards four times and every monster's once. */
  endlessTest?: boolean;
  /** For testing in game: Snappy Litter! is first on the Village Chief's 6★ board. */
  overrunTest?: boolean;
  /**
   * For testing in game: the Kitchen Board's Cook-off row is open from the start, without the
   * Village's 3★ urgent quest; "kitchen" also starts a cook-off on entering the kitchen.
   */
  duelTest?: boolean | "kitchen";
  /** For testing in game: a copy of the hunter goes on every quest in the fifth player slot (`src/patches/extra-hunter.ts`). */
  extraHunter?: boolean;
  /** For testing online: a party split by a lost connection is put back together in its quest (`src/patches/hunt-rejoin.ts`). */
  huntRejoin?: boolean;
  /**
   * For testing in game: the item pouch has this many slots (a multiple of 8, 24 to 48) on every
   * save (`src/patches/pouch-slots.ts`), not the Guild perks' (Belt Pouch and on).
   */
  pouchSlots?: number;
  /** For testing more than four hunters online: the network isn't cut off (`src/patches/no-online.ts`). */
  online?: boolean;
  /** For testing: up to six hunters in a Gathering Hall room (`src/patches/six-hunters.ts`); implies `online`. */
  sixHunters?: boolean;
  /** Localized strings baked into the disc when `mods.language` isn't `"en"`. */
  localeBundle?: LocaleBundle;
  /** A randomizer's own late patches (randomfu's guides), run before the area map, paint, Monster List and button icons. */
  late?: () => Report[];
  /** Told how much of the mods' work is done, 0 to 1, as each blob feature is looked for. */
  progress?: (done: number) => void;
}

/** The testing options of `ModsOptions`: the ones a randomizer doesn't hand over. */
export type TestingOptions = Omit<
  ModsOptions,
  "scripts" | "quests" | "features" | "pactRng" | "late" | "progress"
>;

export interface ModsResult {
  reports: Report[];
  /** Testing options that changed this disc, for the log (not in the settings string). */
  testing: string[];
}

export function applyMods(
  game: GameData,
  edits: Edits,
  given: ModSettings,
  options: ModsOptions = {},
): ModsResult {
  // Its code doesn't fit beside every feature (BLOB_ROOM): the Item List's table makes the room.
  const settings =
    options.huntRejoin && given["online.play"] ? { ...given, "monsterList.items": false } : given;
  const reports: Report[] = [];
  const context: StaticContext = { game, edits, settings, options };
  const ai = patchMonsterAi(context, reports);
  runMods(EARLY_MODS, context, reports);
  const blob = addBlobMods(context, ai, reports);
  noteMonsterBoosts(settings, ai, blob);
  const late = { ...context, blob };
  runMods(DISC_MODS, late, reports);
  // A randomizer's late patches (randomfu's guides), before the data patches below.
  if (options.late) reports.push(...options.late());
  runMods(DATA_MODS, late, reports);
  // Nothing FUComplete's loader writes over as the code loads (fucomplete.ts).
  if (isFuComplete(game.eboot)) {
    const clashes = fucompleteClashes(game, edits);
    if (clashes.length > 0) reports.push(fucompleteReport(clashes));
  }
  return { reports, testing: testingNotes(options, blob, settings !== given) };
}

/** What one that goes after the code loader is given: also what went in with it. */
interface LateContext extends StaticContext {
  blob: LinkedBlob;
}

/** A mod with no blob code: a patch of the game's files, and its report. */
interface StaticMod<C extends StaticContext = StaticContext> {
  /** Whether it goes in; left out, on every disc. */
  on?(context: C): boolean;
  apply(context: C): Report;
}

function runMods<C extends StaticContext>(
  mods: readonly StaticMod<C>[],
  context: C,
  reports: Report[],
) {
  for (const mod of mods) if (mod.on?.(context) ?? true) reports.push(mod.apply(context));
}

/** The data patches before the blob's features. */
const EARLY_MODS: readonly StaticMod[] = [
  // Before the area exit glow, which reads every area's exits.
  {
    on: ({ settings }) => settings["hunter.shortcuts"],
    apply: ({ game, edits }) => patchShortcuts(game, edits),
  },
  {
    on: ({ settings }) => settings["weapons.elementMotion"],
    apply: ({ game, edits, settings }) =>
      patchElementMotion(game.gameTask, game.gameSub, settings["weapons.elementMotionFrom"], edits),
  },
  // The faster boot: a data patch of the title screens' overlays, no blob.
  {
    on: ({ settings }) => settings["boot.skip"] !== "normal",
    apply: ({ game, edits, settings }) => {
      const bootSkip = settings["boot.skip"];
      const { demoTask = null, contTask = null } = game;
      const result =
        demoTask && contTask
          ? patchBoot(bootSkip, demoTask, contTask, game.eboot, edits)
          : "its title overlays couldn't be read";
      return bootReport(bootSkip, demoTask, contTask, result, game.region);
    },
  },
  // Every disc reads its files from the disc, never from a data install, and
  // the title loses DOWNLOAD and DATA INSTALL. Before the code loader: the
  // download's EBOOT code this frees is room for its cave.
  {
    apply: ({ game, edits }) =>
      dataInstallReport(
        game.eboot
          ? patchDataInstall({ ...game, eboot: game.eboot }, edits)
          : "the EBOOT wasn't loaded",
      ),
  },
  // DATA.BIN stored plain, read without its cipher: before the blob's features, as the village
  // ghosts' table tells the blob whether to decipher what it reads (`Edits.plainDataBin`).
  {
    on: ({ settings }) => !!settings["boot.fastLoads"],
    apply: ({ game, edits }) =>
      plainDataReport(
        game.eboot
          ? patchPlainData(
              game.eboot,
              game.region,
              isFuComplete(game.eboot),
              game.dataBin.encrypted,
              edits,
            )
          : { applied: false, why: "the EBOOT wasn't loaded" },
      ),
  },
];

/** The patches every disc gets, after the code loader. */
const DISC_MODS: readonly StaticMod<LateContext>[] = [
  // The smithy and shop load their previews by themselves, as the game does with an install.
  {
    apply: ({ game, edits }) => equipmentPreviewsReport(patchEquipmentPreviews(game, edits)),
  },
  // EU and US discs call the Japanese collaborations' gear and items "dummy".
  {
    on: ({ game }) => game.region !== "jp",
    apply: ({ game, edits }) => patchJapanNames(game, edits),
  },
  // … and leave some of what it's made from out of the quests that pay it in Japan.
  {
    on: ({ game }) => game.region !== "jp",
    apply: ({ game, edits }) => patchJapanRewards(game, edits),
  },
  // The EBOOT's busy wait for the graphics chip and its slow search for a quest's ID.
  {
    apply: ({ game, edits }) => patchSpareCpu(game.eboot, edits),
  },
  {
    on: ({ options }) => !!options.sixHunters,
    apply: ({ game, edits }) => applySixHunters(game, edits),
  },
  // Every disc is offline, after the other patches so none of them reads it,
  // but with online play (Whetstone's server only), or for testing more than
  // four hunters online (`options.online`, six hunters), which keep it
  // whether or not they go in on this disc.
  {
    apply: ({ game, edits, options, blob }) => {
      const keptOnline = [options.online && "online", options.sixHunters && "sixHunters"].filter(
        (name): name is string => !!name,
      );
      if (blob.onlineIn) return onlineReport();
      if (keptOnline.length > 0) {
        return {
          title: "Online play (testing)",
          notes: [`The network is kept, for testing (${keptOnline.join(", ")}).`],
          lines: [],
          summary: "Online play: kept (testing)",
        };
      }
      return offlineReport(
        game.eboot
          ? disableOnline(game.eboot, game.region, game.dataBin.fileCount, edits)
          : "the EBOOT wasn't loaded",
      );
    },
  },
  // With online play, a hunter whose connection goes quiet stays in the party longer.
  {
    on: ({ blob }) => blob.onlineIn,
    apply: ({ game, edits }) =>
      netPatienceReport(
        game.eboot ? patchNetPatience(game.eboot, edits) : "the EBOOT wasn't loaded",
      ),
  },
  // Every disc's siege monsters can be slain before the Fortress's last area.
  { apply: ({ game, edits }) => siegeCapReport(patchSiegeCap(game.gameTask, edits)) },
  // Every disc saves in a folder of its own.
  {
    apply: ({ game, edits }) =>
      saveFolderReport(
        game.eboot ? patchSaveFolder(game.eboot, game.discId, edits) : "the EBOOT wasn't loaded",
      ),
  },
  // Whetstone's own cover art, so PPSSPP's game list tells the disc apart.
  { apply: ({ edits }) => patchCoverArt(edits) },
  // Every disc has a game ID of its own, so PPSSPP keeps its cheats and states apart.
  {
    apply: ({ game, edits }) =>
      discIdReport(
        patchDiscId(
          game.paramSfo,
          game.region,
          game.eboot ? isFuComplete(game.eboot) : false,
          edits,
        ),
      ),
  },
];

/** The data patches that go last, after a randomizer's late patches. */
const DATA_MODS: readonly StaticMod<LateContext>[] = [
  {
    on: ({ settings }) => !!settings["mods.nodeMap"],
    apply: ({ game, edits, settings }) => addNodeMap(game, edits, settings["mods.colourBlind"]),
  },
  {
    on: ({ settings }) => !!settings["paint.stays"],
    apply: ({ game, edits }) => paintReport(patchPaintStays(game.gameTask, edits)),
  },
  {
    on: ({ settings }) => settings["monsterAi.smallBodies"],
    apply: ({ game, edits }) => smallBodiesReport(patchSmallBodies(game.gameTask, edits)),
  },
  {
    on: ({ settings }) => settings["hunter.climbSpeed"],
    apply: ({ game, edits }) => climbReport(patchClimbSpeed(game.gameTask, edits)),
  },
  {
    on: ({ settings }) => settings["weapons.loadedGunlance"],
    apply: ({ game, edits }) => loadedGunlanceReport(patchLoadedGunlance(game.gameTask, edits)),
  },
  {
    on: ({ settings }) => settings["village.downloadBonuses"],
    apply: ({ game, edits }) => downloadBonusesReport(patchDownloadBonuses(game, edits)),
  },
  {
    on: ({ settings }) => settings["monsterAi.blueCrabBlood"],
    apply: ({ game, edits }) => patchCrabBlood(game.gameSub, edits),
  },
  {
    on: ({ settings }) => settings["pouch.rareSound"],
    apply: ({ game, edits }) => addRareSound(game, edits),
  },
  {
    on: ({ settings }) => settings["quests.liverOfLegend"],
    apply: ({ game, edits, blob }) => {
      const report = easierLiverOfLegend(game, edits);
      if (blob.cephalos) report.notes.push(calmCephalosNote(blob.boosts.calmWhy));
      return report;
    },
  },
  {
    on: ({ settings }) => settings["quests.alternativeGoals"],
    apply: ({ game, edits }) => addAlternativeGoals(game, edits),
  },
  {
    on: ({ settings }) => settings["house.onQuest"],
    apply: ({ game, edits }) => houseQuestReport(patchHouseQuest(game.lobbyTask, edits)),
  },
  // Faster menus: code words in the EBOOT and lobby_task (menu-speed.ts).
  {
    on: ({ settings }) => settings["mods.fastRepeat"],
    apply: ({ game, edits }) => patchFastRepeat(game.eboot, edits),
  },
  {
    on: ({ settings }) => settings["mods.instantText"],
    apply: ({ game, edits }) => patchInstantText(game.eboot, edits),
  },
  {
    on: ({ settings }) => settings["box.quickItems"],
    apply: ({ game, edits }) => patchQuickPutIn(game.lobbyTask, edits),
  },
  {
    on: ({ settings }) => settings["box.quickItems"],
    apply: ({ game, edits }) => patchQuickSupply(game.eboot, edits),
  },
  {
    on: ({ settings }) => settings["village.chest"],
    apply: ({ game, edits }) => {
      const chest = findVillageChest(game);
      if (typeof chest === "string") return notApplied("Item Box in Pokke Village", chest);
      patchVillageChest(edits, chest);
      return villageChestReport(chest);
    },
  },
  {
    on: ({ settings }) => settings["mods.buttonIcons"] !== "psp",
    apply: ({ game, edits, settings, blob }) => {
      const icons = settings["mods.buttonIcons"];
      if (icons === "psp") throw new Error("PSP button icons need no patch");
      const inGame = blob.applied && blob.inMenu && blob.prepared.has(buttonIconsFeature);
      return addButtonIcons(game, edits, icons, inGame);
    },
  },
];

/** What the monster AI's data patches leave for the blob's monster boosts and their notes. */
interface MonsterAi {
  /** Aggression's report, which the blob's shorter pauses and calm small monsters add notes to. */
  aggressionReport: Report | null;
  /** Aggression's choices with small monsters in them, as they'd be without it. */
  calmChoices: Buffer | null;
}

/** Aggression and reach: data patches of the AI scripts, before any blob code. */
function patchMonsterAi(
  { game, edits, settings, options }: StaticContext,
  reports: Report[],
): MonsterAi {
  const monsterName = monsterNames(game);
  const aggression = settings["monsterAi.aggression"];
  // Its odds are data; its shorter pauses go in with the blob, which notes them here.
  let aggressionReport: Report | null = null;
  const reach = settings["monsterAi.reach"];
  let calmChoices: Buffer | null = null;
  if (aggression !== "off" || reach !== "off") {
    const scripts = options.scripts ?? readScripts(game.gameTask, loadEmOverlays(game));
    // game_task before Aggression: what its small monsters go back to near a large one.
    const calm = Buffer.from(edits.dataFileNow(game.gameTask.index));
    // After a randomizer's reroll, so it leans whatever odds the choices have by then.
    if (aggression !== "off") {
      aggressionReport = makeMonstersAggressive(aggression, edits, scripts, monsterName);
      reports.push(aggressionReport);
    }
    // Last, so it leans the odds the others left.
    if (reach !== "off") {
      const quests = options.quests ?? game.quests.map((q) => q.parsed);
      const large = quests.flatMap((q) => q.largeMonsters.map((m) => m.monsterId));
      reports.push(keepMonstersInReach(reach, edits, scripts, game.gameTask, large, monsterName));
    }
    const tableAt = locateMonsterChunks(game.gameTask.ovl)?.offset;
    if (aggression !== "off" && tableAt !== undefined) {
      // Reach stays in them: only Aggression's part is undone.
      keepReachInCalm(scripts.files, game.gameTask, calm, reach);
      const raised = edits.dataFileNow(game.gameTask.index);
      calmChoices = calmChoiceTable(scripts.files, game.gameTask, tableAt, calm, raised);
    }
  }
  return { aggressionReport, calmChoices };
}

/** What went in with the code loader, for the patches after it. */
interface LinkedBlob {
  /** Whether the code loader went in. */
  applied: boolean;
  /** Whether the START menu entry went in with it. */
  inMenu: boolean;
  /** The features prepared for it, whether or not it went in. */
  prepared: ReadonlySet<LoaderFeature>;
  /** Whether the Hunter's Pact was prepared. */
  pactIn: boolean;
  /** Whether the Guild perks went in. */
  perksIn: boolean;
  /** Whether online play went in: village ghosts and the hall's server check, with the START menu entry. */
  onlineIn: boolean;
  /** Whether Liver of Legend!'s Cephalos go back to normal near a large monster (calm small monsters). */
  cephalos: boolean;
  boosts: MonsterBoosts;
}

/** The blob's features and the code loader they go in: prepared, installed, then reported on. */
function addBlobMods(context: StaticContext, ai: MonsterAi, reports: Report[]): LinkedBlob {
  const { game, edits, settings } = context;
  // Liver of Legend! goes in at the end; this asks whether its Cephalos will.
  const liverTableAt = settings["quests.liverOfLegend"]
    ? locateMonsterChunks(game.gameTask.ovl)?.offset
    : undefined;
  const cephalos =
    liverTableAt !== undefined &&
    bringCephalosCloser(Buffer.from(edits.dataFileNow(game.gameTask.index)), liverTableAt) === null;
  const plan = prepareLoader(context, ai, cephalos, reports);
  const installed = installLoader(game, edits, plan);
  const outcome = installed
    ? reportLoader(context, plan, installed, reports)
    : {
        applied: false,
        inMenu: false,
        onlineIn: false,
        perksIn: false,
        cameraLinked: false,
        targetPatch: null,
      };
  patchCamera(context, plan, outcome, reports);
  return {
    ...outcome,
    prepared: plan.prepared,
    pactIn: plan.pactPart !== undefined,
    cephalos,
    boosts: plan.boosts,
  };
}

/**
 * Finds every blob feature that's on, or can be turned on in game, and puts
 * its part in what's linked: `objects`, or `optional` for what's in only for
 * the START menu to turn on. Each is resolved on its own: one that doesn't match this
 * disc is left out, and only an option that's on reports not fitting. The
 * steps are in link order, which is part of the disc, and their reports of
 * what doesn't fit come out in this order too.
 */
function prepareLoader(
  context: StaticContext,
  ai: MonsterAi,
  cephalos: boolean,
  reports: Report[],
): LoaderPlan {
  const plan = newLoaderPlan(context, reports);
  addStandalone(plan, "first");
  prepareCameraCode(plan);
  prepareScreenRatio(plan);
  addStandalone(plan, "middle");
  prepareOnlinePlay(plan);
  prepareOwnFeatures(plan);
  // The monster boosts: elites and Aggression's pauses share the monster
  // list and the quicker recoveries' table, and calm small monsters follow
  // from Aggression's and Liver of Legend!'s data patches.
  const base = findMonsterBase(plan);
  const eliteTails = prepareElites(plan, base);
  const aggressionTails = prepareAggressionPauses(plan, base);
  prepareSightGate(plan);
  prepareChase(plan);
  addFixed(plan, "monsters");
  prepareCalmSmalls(plan, ai.calmChoices, cephalos);
  if (eliteTails || aggressionTails) plan.data.rf_motion_tails = encodeMotionTails();
  addFixed(plan, "lobby");
  addFixed(plan, "loading");
  addStandalone(plan, "last");
  // The START menu entry, and what goes in (and out) with it.
  prepareStartMenu(plan);
  addMenuFeatures(plan, "first");
  prepareRewardScreen(plan);
  addMenuFeatures(plan, "middle");
  prepareGuildPerks(plan);
  addMenuFeatures(plan, "last");
  prepareTargetCameraCode(plan);
  return plan;
}

/**
 * Where elites or the pact link the shared monster code: Flash Bombs on a
 * monster they bring to an area its species only passes through
 * (`monster-sight.ts`).
 */
function prepareSightGate(plan: LoaderPlan) {
  if (!plan.objects.some((o) => o.name === "monsters.o")) return;
  const found = findSightGate(plan.context.game.gameTask);
  if (typeof found === "string") {
    plan.reports.push(notApplied("Flash Bombs on chased monsters", found));
    return;
  }
  Object.assign(plan.externs, found.externs);
  plan.sightCalls = [found.call];
}

/** Elites and the pact's Hunted following the hunter into other areas (`chase.ts`). */
function prepareChase(plan: LoaderPlan) {
  if (!plan.objects.some((o) => o.name === "chase.o")) return;
  const { game, edits } = plan.context;
  const found =
    typeof plan.sites === "string"
      ? plan.sites
      : findChase(game.eboot!, plan.sites.segment, game.gameTask);
  const missing = typeof found === "string";
  if (plan.elites && (missing || plan.externs.rf_elite_chase !== 2)) {
    plan.reports.push(notApplied("Elite monsters following you", CHASE_PROBLEM));
  }
  if (missing && plan.objects.some((o) => o.name === "pact.o")) {
    plan.reports.push(notApplied("Hunted monsters following you", CHASE_PROBLEM));
  }
  if (typeof found === "string") return;
  Object.assign(plan.externs, found.externs);
  plan.chaseCalls = found.calls;
  patchHold(edits.overlay(game.gameTask), game.gameTask, found.hold);
}

/** An empty plan: the runtime's objects, and the game's sites the features run on. */
function newLoaderPlan(context: StaticContext, reports: Report[]): LoaderPlan {
  const { game, settings } = context;
  const { ovl } = game.gameTask;
  const sites = game.eboot
    ? findHookSites(game.eboot, ovl.reader.buf, ovl.loadBase)
    : "the EBOOT wasn't loaded";
  const hudChanges = hudChoices(settings);
  return {
    context,
    reports,
    objects: decodeObjects(RUNTIME_OBJECTS),
    optional: [],
    externs: {},
    data: {},
    town: {},
    disc: {},
    townSites: game.eboot ? findTownSites(game.eboot) : "the EBOOT wasn't loaded",
    sites,
    hookSites: typeof sites !== "string" ? sites : game.eboot ? findPadSites(game.eboot) : sites,
    pause: typeof sites === "string" ? sites : findPauseSites(game.eboot!),
    isOn: (feature) => feature.on?.(settings) ?? true,
    reached: featureProgress(context.options),
    prepared: new Set(),
    standaloneParts: new Map(),
    fixedParts: new Map(),
    onlineParts: new Map(),
    menuParts: new Map(),
    parts: [],
    pactPart: undefined,
    camera: false,
    cameraWanted: cameraOn(settings),
    cameraFound: null,
    ratio: null,
    ratioWhy: null,
    // The HUD's sizes and when its parts show are the same code's, on any ratio.
    ratioWanted: aspectFactor(settings["camera.aspect"]) !== 1 || hudChanges.length > 0,
    hudChoices: hudChanges,
    elites: false,
    chaseCalls: [],
    sightCalls: [],
    boardPageCalls: [],
    aggressionIdle: false,
    calmSites: null,
    boosts: {
      pausesWhy: "the code loader didn't go in",
      tailsWhy: null,
      calmWhy: "the code loader didn't go in",
    },
    menus: null,
    rewardColors: null,
    perks: null,
    targetCamera: null,
    targetOn: settings["camera.target"] !== "off",
  };
}

/** Tells `ModsOptions.progress` as each feature of the groups below is reached: finding their sites is most of a run. */
function featureProgress({ progress }: ModsOptions): () => void {
  const total = [STANDALONE_FEATURES, FIXED_FEATURES, MENU_FEATURES]
    .flatMap((groups) => Object.values<readonly LoaderFeature[]>(groups))
    .reduce((sum, group) => sum + group.length, 0);
  let reached = 0;
  return () => progress?.(++reached / (total + 1));
}

/** A group of `STANDALONE_FEATURES`: in every loader when on, else with the START menu entry. */
function addStandalone(plan: LoaderPlan, group: keyof typeof STANDALONE_FEATURES) {
  for (const feature of STANDALONE_FEATURES[group]) {
    plan.reached();
    const part = addFeature(plan, feature, plan.isOn(feature) ? plan.objects : plan.optional);
    if (part) plan.standaloneParts.set(feature, part);
  }
}

/** A group of `FIXED_FEATURES`. */
function addFixed(plan: LoaderPlan, group: keyof typeof FIXED_FEATURES) {
  for (const feature of FIXED_FEATURES[group]) {
    plan.reached();
    const part = addFeature(plan, feature, plan.objects);
    if (part) plan.fixedParts.set(feature, part);
  }
}

/** A group of `MENU_FEATURES`, which go in (and out) with the START menu entry. */
function addMenuFeatures(plan: LoaderPlan, group: MenuGroup) {
  if (!plan.menus) return;
  for (const feature of MENU_FEATURES[group]) {
    plan.reached();
    if (feature.replacedBy && plan.menuParts.has(feature.replacedBy)) continue;
    const part = addFeature(plan, feature, plan.optional, plan.menus);
    if (part) plan.menuParts.set(feature, part);
  }
}

/**
 * A randomizer's own blob features (`ModsOptions.features`), the testing
 * hunter and pouch slots, and the Hunter's Pact after them, as it always has been.
 */
function prepareOwnFeatures(plan: LoaderPlan) {
  const { game, edits, settings, options } = plan.context;
  const pact = settings["pact.enabled"]
    ? pactFeature(game, edits, { rng: options.pactRng, pause: plan.pause, test: options.pactTest })
    : null;
  for (const feature of [
    ...(options.features ?? []),
    ...(options.extraHunter ? [extraHunter] : []),
    ...(options.huntRejoin ? [huntRejoin] : []),
    // The pouch's slots: the Guild perks' (perks-pouch.c), or for testing a number for every save.
    ...(options.pouchSlots || settings["guild.perks"] ? [pouchSlots(options.pouchSlots ?? 0)] : []),
    ...(pact ? [pact] : []),
    // Online quests' votes on the pact (its `on`: with online play).
    ...(pact ? [pactVote] : []),
  ].filter(plan.isOn)) {
    const part = addFeature(plan, feature, plan.objects);
    if (part) {
      if (feature === pact) plan.pactPart = part;
      plan.parts.push(part);
    }
  }
}

/**
 * Whetstone's START menu entry, where the features with settings can be
 * changed in game: on every disc, as Quest end is always on. Without it,
 * says so for everything that goes in with it.
 */
function prepareStartMenu(plan: LoaderPlan) {
  const { game, settings } = plan.context;
  const { sites, reports } = plan;
  const without = (why: string) => {
    const group = (name: MenuGroup) => {
      for (const { title } of MENU_FEATURES[name].filter(plan.isOn)) {
        reports.push(notApplied(title, why));
      }
    };
    group("first");
    group("middle");
    if (settings["guild.perks"]) reports.push(notApplied("Guild perks", why));
    group("last");
  };
  if (typeof sites === "string") {
    without(sites);
    return;
  }
  const found = prepareMenu(game.eboot!, sites);
  if (typeof found === "string") {
    reports.push(
      notApplied(
        "Whetstone's START menu entry",
        `${found}; monster health, attack hitboxes, damage numbers, the camera and photo mode keep this disc's settings`,
      ),
    );
    without(found);
    return;
  }
  plan.optional.push(...menuObjects());
  Object.assign(plan.externs, found.externs);
  Object.assign(plan.data, found.data);
  plan.menus = found.sites;
}

/**
 * Whether there's anything for the loader to run: the START menu entry and
 * online play alone don't make it worth going in.
 */
function hasFeature(plan: LoaderPlan): boolean {
  return (
    plan.standaloneParts.size > 0 ||
    plan.parts.length > 0 ||
    plan.elites ||
    plan.aggressionIdle ||
    plan.fixedParts.size > 0 ||
    plan.calmSites !== null ||
    plan.camera ||
    plan.ratio !== null ||
    plan.rewardColors !== null ||
    plan.menuParts.size > 0 ||
    plan.perks !== null
  );
}

type InstalledLoader = ReturnType<typeof addCodeLoader>;

/**
 * Numbers hook 8's calls and installs the code loader with every prepared
 * part. Null when there's nothing for it to run, or no hook to run it on. A
 * blob too big for its room throws (`LoaderRoomError`): nothing is left out
 * to make it fit.
 */
function installLoader(game: GameData, edits: Edits, plan: LoaderPlan): InstalledLoader | null {
  const { hookSites } = plan;
  if (typeof hookSites === "string" || !worthInstalling(plan)) return null;
  addGatheringCue(game, edits, plan);
  return addCodeLoader(
    game.eboot,
    game.gameSub,
    edits,
    loaderOptions(game, plan, hookSites, startMenuCalls(plan)),
  );
}

/** Whether a feature that's on brings blob code of its own, beyond the runtime's. */
function hasMandatory(plan: LoaderPlan): boolean {
  return plan.objects.length > RUNTIME_OBJECTS.length;
}

/**
 * Whether there's code for the loader to link, always or with the START
 * menu entry, and a feature to run it.
 */
function worthInstalling(plan: LoaderPlan): boolean {
  const hasInGame = plan.menus !== null && plan.optional.length > 0;
  return (hasMandatory(plan) || hasInGame) && hasFeature(plan);
}

/**
 * The Guild perks' gathering cue: its art goes in the HUD's sheet, and it
 * places itself with damage numbers' projection.
 */
function addGatheringCue(game: GameData, edits: Edits, { perks, externs }: LoaderPlan) {
  if (!perks?.gathering) return;
  if (addCueArt(game, edits)) externs.rf_gathering_cue_art = 1;
  if (externs.rf_project === undefined) {
    perks.notes.push("The Gathering icon isn't shown: this game's screen projection wasn't found.");
  }
}

/**
 * Hook 8's calls of the features that go in with the START menu entry, in
 * `CALL_ORDER`; most features' code knows its own by their sites.
 */
function startMenuCalls(plan: LoaderPlan): CallGroup[] {
  const { menus, standaloneParts, menuParts, targetCamera, perks } = plan;
  if (!menus) return [];
  return menuCallGroups(new Map([...standaloneParts, ...menuParts]), {
    ...(targetCamera && { "target camera": targetCamera.calls }),
    ...(perks && { "Guild perks": perks.calls }),
  });
}

/** The parts whose hooks the loader goes in on. */
interface LoaderCut {
  standalone: LoaderPart[];
  menu: LoaderPart[];
  ratio: RatioSites | null;
}

function loaderCut({ standaloneParts, menuParts, ratio }: LoaderPlan): LoaderCut {
  return { standalone: [...standaloneParts.values()], menu: [...menuParts.values()], ratio };
}

/** What `addCodeLoader` is given. */
function loaderOptions(
  game: GameData,
  plan: LoaderPlan,
  hookSites: HookSites | PadSites,
  menuCalls: readonly CallGroup[],
): CodeLoaderOptions {
  const { objects, optional, externs, data, town, disc, townSites } = plan;
  const cut = loaderCut(plan);
  const all = [...objects, ...optional];
  // Elites and the pact both bring the shared monster boosts: link them once.
  const linked = all.filter((o, k) => all.findIndex((x) => x.name === o.name) === k);
  // The bank, where anything goes in it and its call was found; else its tables go with the rest.
  const bank =
    typeof townSites !== "string" &&
    (Object.keys(town).length > 0 || hasTownSections(linked, TOWN_OBJECTS))
      ? townSites
      : null;
  const { calls, sites: callSites } = numberCalls(
    hookEightCalls(plan, menuCalls, cut, bank?.call ?? null),
  );
  return {
    objects: linked,
    hooks: loaderHooks(game, plan, hookSites, cut, calls),
    externs: {
      ...externs,
      ...callSites,
      ...bank?.externs,
    },
    data: bank ? data : { ...data, ...town },
    disc,
    strings: makeBlobStrings(plan.context.options.localeBundle),
    imports: [
      ...plan.standaloneParts.values(),
      ...plan.menuParts.values(),
      ...plan.parts, // a testing option's
    ].flatMap((part) => part.imports ?? []),
    ...(bank && { town: { lobbyTask: game.lobbyTask, tables: town } }),
  };
}

/** The game hooks the loader goes in on, for the features in `cut`. */
function loaderHooks(
  game: GameData,
  plan: LoaderPlan,
  hookSites: HookSites | PadSites,
  cut: LoaderCut,
  calls: readonly LoaderCall[],
): NonNullable<CodeLoaderOptions["hooks"]> {
  const luck = plan.fixedParts.get(poogieLuck);
  const keys = plan.fixedParts.get(keyQuests)?.questCard ?? plan.questCard;
  const questLoad = questLoadSites(plan);
  const entryHooks = loaderEntryHooks(plan, cut);
  const hit = hitSite(plan, cut);
  return {
    sites: hookSites,
    // Pad-only sites (Poogie alone) leave game_task as it is.
    ...(typeof plan.sites !== "string" && { gameTask: game.gameTask }),
    ...(questLoad && { questLoad: { sites: questLoad, lobbyTask: game.lobbyTask } }),
    ...(luck && { pick: luck.pick }),
    ...(keys && {
      questCard: { call: keys.call, card: keys.card, lobbyTask: game.lobbyTask },
    }),
    ...(entryHooks.length > 0 && { entryHooks }),
    ...(hit && { hit }),
    ...(plan.menus && { menus: plan.menus }),
    ...(calls.length > 0 && { calls }),
  };
}

/** The quest loader's calls: a randomizer's feature's, or the endless hunts' (with the menu). */
function questLoadSites({ parts, menuParts, onlineParts }: LoaderPlan): QuestLoadSites | undefined {
  return (
    parts.find((p) => p.questLoad)?.questLoad ??
    [...menuParts.values(), ...onlineParts.values()].find((p) => p.questLoad)?.questLoad
  );
}

/**
 * The routines whose entry is hooked, in the order their hooks go in: the
 * screen ratio's, the standalone features', the pact's, the menu features'.
 */
function loaderEntryHooks({ pactPart }: LoaderPlan, cut: LoaderCut): EntryHook[] {
  return [
    ...(cut.ratio?.hooks ?? []),
    ...cut.standalone.flatMap((part) => part.entryHooks ?? []),
    ...(pactPart?.entryHooks ?? []),
    // The Wardrobe's getters, with the START menu entry.
    ...cut.menu.flatMap((part) => part.entryHooks ?? []),
  ];
}

/**
 * Damage numbers' hits, else monster wounds' (with the START menu entry), else
 * the pact's (Bloodthirst): the same site.
 */
function hitSite({ pactPart }: LoaderPlan, cut: LoaderCut): HitSite | undefined {
  return [...cut.standalone, ...cut.menu, ...(pactPart ? [pactPart] : [])].find((part) => part.hit)
    ?.hit;
}

/** Hook 8's calls in the order they're numbered, which is part of the disc. */
function hookEightCalls(
  {
    fixedParts,
    calmSites,
    chaseCalls,
    sightCalls,
    boardPageCalls,
    onlineParts,
    parts,
    rewardColors,
  }: LoaderPlan,
  menuCalls: readonly CallGroup[],
  cut: LoaderCut,
  town: LoaderCall | null,
): CallGroup[] {
  const scent = fixedParts.get(khezuScent);
  const dung = fixedParts.get(dungBombs);
  const roam = fixedParts.get(roamAnyMap);
  const loads = fixedParts.get(loadPacing);
  // The START menus' calls, then the HUD's that the screen ratio pins it by, then reward
  // screen categories' calls.
  return [
    ...menuCalls,
    ...(cut.ratio ? [callTrack("rf_ratio_pins", cut.ratio.calls)] : []),
    ...(rewardColors ? rewardScreenCalls(rewardColors) : []),
    // scent.c and dung.c know their call, which they share, by its target.
    { calls: (scent ?? dung)?.calls ?? [] },
    // calm-smalls.c knows its call by its target.
    { calls: calmSites?.calls ?? [] },
    // roam.c knows its calls by their targets; chase.c shares op 06 and op 3F with it.
    { calls: roam?.calls ?? [] },
    { calls: chaseCalls, share: "file" },
    // load-pacing.c knows its call by its target.
    { calls: loads?.calls ?? [] },
    // monsters.c knows its call by its target.
    { calls: sightCalls },
    // Online play's calls, with the menu: its parts know them by their target, and both
    // take the connect's dialog call, hooked once.
    {
      calls: [...onlineParts.values()].flatMap((p) => p.calls ?? []),
      share: "address",
    },
    // The pact's and a randomizer's features' calls.
    { calls: parts.flatMap((p) => p.calls ?? []), share: "file" },
    // elite-share.c knows its call by its target.
    { calls: boardPageCalls },
    // The town bank's read, after the overlay loader's (runtime.c knows it by its target): last,
    // so a disc with a bank moves no other call's site.
    { calls: town ? [town] : [] },
  ];
}

/** Reward screen categories' calls: the capture/break pick is the Fortune perks' when they're in. */
function rewardScreenCalls({ calls }: RewardColors): CallGroup[] {
  return [
    { calls: [calls.roll, calls.capBreak, calls.grid, calls.gridEnd] },
    { calls: [calls.capPick], share: "file" },
  ];
}

/** What `reportLoader` found out, for the camera's patch and the patches after the loader. */
interface LoaderOutcome {
  applied: boolean;
  inMenu: boolean;
  onlineIn: boolean;
  perksIn: boolean;
  /** Whether the camera's code went in. */
  cameraLinked: boolean;
  /** The target camera's patch, which goes after the camera's, when its call went in. */
  targetPatch: TargetCamera | null;
}

/**
 * Once it's known whether the loader went in: what went in with it, the
 * patches that wait on it, then the reports, in this order on every disc,
 * which isn't the link order.
 */
function reportLoader(
  { edits }: StaticContext,
  plan: LoaderPlan,
  installed: InstalledLoader,
  reports: Report[],
): LoaderOutcome {
  const outcome = loaderOutcome(plan, installed);
  if (plan.aggressionIdle && outcome.applied) plan.boosts.pausesWhy = null;
  if (plan.calmSites && outcome.applied) plan.boosts.calmWhy = null;
  patchWithLoader(edits, plan, outcome);
  pushLoaderReports(plan, installed, outcome, reports);
  return outcome;
}

function loaderOutcome(plan: LoaderPlan, { applied }: InstalledLoader): LoaderOutcome {
  const inMenu = applied && plan.menus !== null;
  return {
    applied,
    inMenu,
    // Whetstone's product code goes in with both parts (the hall's part passes it to the net code).
    onlineIn: applied && inMenu && plan.onlineParts.size === 2,
    perksIn: plan.perks !== null && applied,
    cameraLinked: applied && plan.camera,
    // Written after the camera's patch, whose unreached words it takes.
    targetPatch: applied ? plan.targetCamera : null,
  };
}

/**
 * The game's own code that changes only with the loader, in this order: the
 * screen ratio's, each START menu feature's (`LoaderPart.patch`), and the
 * pause's dimming.
 */
function patchWithLoader(edits: Edits, plan: LoaderPlan, { applied }: LoaderOutcome) {
  const { ratio, pause } = plan;
  if (ratio && applied) ratio.patch(edits.eboot());
  if (applied) for (const part of [...plan.menuParts.values(), ...plan.parts]) part.patch?.(edits);
  const dim = dimsPause({
    loader: applied,
    photo: plan.standaloneParts.has(photoMode),
    pact: plan.pactPart !== undefined,
    emergency: plan.menuParts.has(emergencyQuests),
  });
  if (dim && typeof pause !== "string") patchDim(edits.eboot(), pause);
}

/** Why a part didn't go in when the loader isn't on the disc. */
const NO_LOADER = "the code loader isn't on this disc";

/**
 * The loader's report and every feature's after it. A part's `finish` gives
 * its report and may patch the game's files too (the pouch slots): their
 * order is the reports'.
 */
function pushLoaderReports(
  plan: LoaderPlan,
  loader: InstalledLoader,
  { applied, inMenu, perksIn }: LoaderOutcome,
  reports: Report[],
) {
  const { isOn, menuParts, standaloneParts, fixedParts, onlineParts, perks } = plan;
  const finish = (part: LoaderPart | undefined) => {
    if (part?.finish) reports.push(part.finish(applied, inMenu, plan.prepared));
  };
  const leftOut = (title: string) => notApplied(title, NO_LOADER);

  reports.push(loader);
  if (plan.ratio) {
    for (const part of plan.hudChoices) {
      reports.push(applied ? hudChoiceReport(part, inMenu) : notApplied(part.title, NO_LOADER));
    }
  }
  finish(fixedParts.get(dungBombs));
  finish(fixedParts.get(roamAnyMap));
  finish(fixedParts.get(khezuScent));
  finish(fixedParts.get(siegeMarch));
  if (plan.rewardColors) {
    reports.push(
      applied ? rewardColorsReport() : notApplied("Reward screen categories", NO_LOADER),
    );
  }
  // In `MENU_FEATURES`' order, which is the parts'.
  for (const [feature, part] of menuParts) {
    if (applied) {
      if (part.report) reports.push(part.report);
    } else if (isOn(feature)) {
      reports.push(leftOut(feature.title));
    }
  }
  if (perks) reports.push(perksIn ? perksReport(perks.notes) : leftOut("Guild perks"));
  if (perks?.carveRescue && !perksIn) reports.push(leftOut(CARVE_RESCUE));
  for (const [feature, part] of standaloneParts) if (isOn(feature)) finish(part);
  if (plan.targetCamera && !applied && plan.targetOn) reports.push(leftOut("Target camera"));
  for (const part of plan.parts) finish(part);
  for (const part of onlineParts.values()) {
    reports.push(part.finish!(applied, inMenu, plan.prepared));
  }
  finish(fixedParts.get(keyQuests));
  finish(fixedParts.get(poogieLuck));
  finish(fixedParts.get(loadPacing));
}

/** The camera's EBOOT patch, with the blob or without, and the target camera's after it. */
function patchCamera(
  { edits, settings }: StaticContext,
  plan: LoaderPlan,
  { cameraLinked, targetPatch }: LoaderOutcome,
  reports: Report[],
) {
  const { cameraFound, cameraWanted } = plan;
  let target = targetPatch;
  if (cameraFound && typeof cameraFound !== "string" && (cameraWanted || cameraLinked)) {
    const patched = patchProjection(
      edits.eboot(),
      settings["camera.fov"],
      settings["camera.aspect"],
    );
    if (typeof patched === "string") {
      if (cameraWanted) reports.push(notApplied("Camera", patched));
    } else {
      if (cameraWanted) {
        const hud = cameraLinked ? plan.ratioWhy : "it's blob code, which isn't on this disc";
        reports.push(cameraReport(settings, cameraLinked, hud));
      }
      if (target) {
        target.patch(edits.eboot());
        if (plan.targetOn) reports.push(targetCameraReport(settings));
        target = null;
      }
    }
  }
  // The call went in, but not the camera's patch: the ease's jal must go back to the game's read.
  if (target) throw new Error("The target camera's call went in without the camera's patch");
}

/** Aggression's notes on its shorter pauses and calm small monsters, once the blob's outcome is known. */
function noteMonsterBoosts(settings: ModSettings, ai: MonsterAi, { boosts }: LinkedBlob) {
  const { aggressionReport, calmChoices } = ai;
  const aggression = settings["monsterAi.aggression"];
  if (!aggressionReport || aggression === "off") return;
  const { pausesWhy, tailsWhy, calmWhy } = boosts;
  if (calmChoices) {
    aggressionReport.notes.push(
      calmWhy === null
        ? "While a large monster is in their area, small monsters that share a large monster's AI choose as without this."
        : `Small monsters that share a large monster's AI stay this way near one: ${calmWhy}.`,
    );
  }
  const frames = AGGRESSION_IDLE_FRAMES[aggression];
  const speed = AGGRESSION_TAIL_SPEED[aggression];
  // Where an elite's own is better, it says so.
  const elitesOn = settings["elites.enabled"];
  const eliteIdle =
    elitesOn && ELITE_IDLE_FRAMES < frames ? `; an elite's is ${ELITE_IDLE_FRAMES} frames` : "";
  const eliteSpeed =
    elitesOn && ELITE_TAIL_SPEED > speed ? ` (an elite's ${ELITE_TAIL_SPEED}%)` : "";
  aggressionReport.notes.push(
    pausesWhy === null
      ? `Between moves, a large monster stands in its idle at most ${frames} frames (${Math.round((frames / 30) * 100) / 100} s${eliteIdle}).`
      : `Pauses between moves aren't shortened: ${pausesWhy}.`,
  );
  if (pausesWhy === null) {
    aggressionReport.notes.push(
      tailsWhy === null
        ? `Once a move is past its last hit, a large monster recovers ${speed}% faster${eliteSpeed}, and turns ${Math.floor(speed / 2)}% faster.`
        : `Recoveries after a move aren't quicker: ${tailsWhy}.`,
    );
  }
  if (pausesWhy !== null) aggressionReport.summary += `; pauses not shortened (${pausesWhy})`;
}

/** The testing options that changed this disc, for the log, in this order. */
function testingNotes(options: ModsOptions, blob: LinkedBlob, noItemList: boolean): string[] {
  const notes: string[] = [];
  if (noItemList) notes.push("Hunt rejoin: the Item List is left out, to make room.");
  if (blob.perksIn && options.perksBoard) {
    notes.push(
      "Perks design board: the Guild Hall Felyne opens the design board, every perk is for sale and the gates are met in part. This disc is not for play.",
    );
  }
  if (blob.applied && blob.prepared.has(poogieLuck) && options.poogieTest) {
    notes.push(
      "Poogie test: a happy Poogie always gives the rarest reward. This disc is not for play.",
    );
  }
  if (options.endlessTest && blob.prepared.has(endlessHunt)) {
    notes.push(
      "Endless test: the endless hunts are first on the Village Chief's 6★ board and roll their rewards four times, and every monster's once. This disc is not for play.",
    );
  }
  if (options.overrunTest && blob.prepared.has(overrun)) {
    notes.push(
      "Snappy Litter! test: the quest is first on the Village Chief's 6★ board. This disc is not for play.",
    );
  }
  if (options.duelTest && blob.prepared.has(chefDuel)) {
    notes.push(
      "Cook-off test: the Kitchen Board's Cook-off row is open from the start. This disc is not for play.",
    );
  }
  if (blob.pactIn && options.pactTest) {
    notes.push(
      "Pact test: the Hunter's Pact's marks (600), kept jackpots (10) and Guild Points (1,000,000) start high. This disc is not for play.",
    );
  }
  if (options.huntRejoin && blob.prepared.has(huntRejoin)) {
    notes.push(
      "Hunt rejoin: a hunter whose connection was lost in a quest gets back into it. This disc is not for play.",
    );
  }
  return notes;
}
