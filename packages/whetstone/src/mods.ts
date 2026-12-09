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
 * each needs something of another's: the steps share a `LoaderPlan`.
 */
import type { Edits } from "./edits.js";
import { loadEmOverlays, type GameData } from "./game/load.js";
import { monsterNames } from "./names.js";
import { decodeObjects } from "./blob/link.js";
import { RUNTIME_OBJECTS } from "./blob/runtime-object.js";
import {
  AGGRESSION_IDLE_FRAMES,
  AGGRESSION_TAIL_SPEED,
  ELITE_IDLE_FRAMES,
  ELITE_TAIL_SPEED,
  aggressionExterns,
  aggressionObjects,
  encodeMotionTails,
  idleCapProblem,
  tailSpeedProblem,
} from "./patches/aggression.js";
import { bootReport, patchBoot } from "./patches/boot.js";
import { dungBombs } from "./patches/dung.js";
import { khezuScent } from "./patches/scent.js";
import { addButtonIcons, buttonIconsFeature } from "./patches/button-icons.js";
import { addCueArt } from "./patches/gather-cue-art.js";
import {
  aspectFactor,
  cameraObjects,
  cameraOn,
  cameraReport,
  patchProjection,
  prepareCamera,
} from "./patches/camera.js";
import {
  findRatioSites,
  hudSizeChoice,
  hudSizeReport,
  hudSizesSet,
  ratioObjects,
  type RatioSites,
} from "./patches/ratio.js";
import { addCodeLoader } from "./patches/code-loader.js";
import { bulkCombine } from "./patches/combine.js";
import { itemSets } from "./patches/item-sets.js";
import { felyneRename } from "./patches/felyne-rename.js";
import { quickEquip } from "./patches/quick-equip.js";
import { faceGender } from "./patches/face-gender.js";
import { favorites } from "./patches/favorites.js";
import { twoComradesObjects } from "./patches/two-comrades.js";
import { felyneFlingObjects } from "./patches/felyne-fling.js";
import { hideHelmet } from "./patches/helmet.js";
import { easyGathering } from "./patches/gather.js";
import { damageNumbers } from "./patches/damage.js";
import { patchElementMotion } from "./patches/element-motion.js";
import { CHASE_PROBLEM, eliteObjects, findEliteExterns } from "./patches/elite.js";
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
import { type Perks, perksObjects, perksReport, preparePerks } from "./patches/perks.js";
import { hallMeals } from "./patches/hall-meals.js";
import { hallSmithy } from "./patches/hall-smithy.js";
import { menuPages } from "./patches/menu-pages.js";
import { saveAnywhere } from "./patches/save-anywhere.js";
import { contractFee } from "./patches/contract-fee.js";
import { stayInBed } from "./patches/stay-in-bed.js";
import { chefBubbles } from "./patches/chef-bubble.js";
import { merchantGear } from "./patches/merchant-gear.js";
import { extraHunter } from "./patches/extra-hunter.js";
import { weaponHistory } from "./patches/weapon-history.js";
import { villageGhosts } from "./patches/village-ghosts.js";
import { hallMarks } from "./patches/hall-marks.js";
import { applySixHunters } from "./patches/six-hunters.js";
import { attackHitboxes } from "./patches/hitboxes.js";
import { bestiary } from "./patches/bestiary.js";
import { intro } from "./patches/intro.js";
import { mitigation } from "./patches/mitigation.js";
import { trueValues } from "./patches/true-values.js";
import { improvePips } from "./patches/improve-pips.js";
import { keyQuests } from "./patches/key-quests.js";
import { weaponTree } from "./patches/weapon-tree.js";
import { newGear } from "./patches/new-gear.js";
import { menuObjects, prepareMenu } from "./patches/menu.js";
import { keepMonstersInReach, makeMonstersAggressive, readScripts } from "./patches/monster-ai.js";
import {
  calmCephalosNote,
  calmChoiceTable,
  calmSmallsObjects,
  findCalmSites,
  keepReachInCalm,
  linkCalmSmalls,
  type CalmSites,
} from "./patches/calm-smalls.js";
import { hallEquipment } from "./patches/hall-equipment.js";
import { fucompleteClashes, fucompleteReport, isFuComplete } from "./patches/fucomplete.js";
import { houseQuestReport, patchHouseQuest } from "./patches/house-quest.js";
import { findMonsterExterns, monsterHp } from "./patches/monster-hp.js";
import {
  findVillageChest,
  patchVillageChest,
  villageChestReport,
} from "./patches/village-chest.js";
import { villageNight } from "./patches/village-night.js";
import { disableOnline, offlineReport } from "./patches/no-online.js";
import { onlineReport } from "./patches/online.js";
import { patchCoverArt } from "./patches/icon.js";
import { discIdReport, patchDiscId } from "./patches/disc-id.js";
import { patchSaveFolder, saveFolderReport } from "./patches/save-folder.js";
import { addNodeMap } from "./patches/node-map.js";
import { paintReport, patchPaintStays } from "./patches/paint.js";
import { addRareSound } from "./patches/rare-sound.js";
import { locateMonsterChunks } from "mhfu-extract/src/monsters/hitzones.js";
import { bringCephalosCloser, easierLiverOfLegend } from "./patches/liver-of-legend.js";
import {
  dimsPause,
  findPauseSites,
  patchDim,
  type PauseSites,
  photoMode,
} from "./patches/photo.js";
import { lightSensitivity } from "./patches/light-sensitivity.js";
import { colourBlind } from "./patches/colour-blind.js";
import { peddlerPack } from "./patches/peddler-pack.js";
import { poogieLuck } from "./patches/poogie-luck.js";
import { questEnd } from "./patches/quest-end.js";
import { sharpnessEdge } from "./patches/sharpness-edge.js";
import { areaExits } from "./patches/area-exits.js";
import { silhouette } from "./patches/silhouette.js";
import { endlessHunt } from "./patches/endless.js";
import { overrun } from "./patches/overrun.js";
import { sendAll } from "./patches/send-all.js";
import {
  prepareRewardColors,
  type RewardColors,
  rewardColorsObjects,
  rewardColorsReport,
} from "./patches/reward-colors.js";
import {
  prepareTargetCamera,
  type TargetCamera,
  targetCameraObjects,
  targetCameraReport,
} from "./patches/target-camera.js";
import { notApplied, type Report } from "./report.js";
import { pactFeature } from "./patches/pact.js";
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
  /** Routines of the game's whose entry it hooks, for a feature of `STANDALONE_FEATURES`. */
  entryHooks?: readonly EntryHook[];
  /** The hunter's hits, for the one feature of `STANDALONE_FEATURES` that hooks them (hook 7). */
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
   * whose code knows them by their target (they go in a lean loader too).
   */
  calls?: readonly LoaderCall[];
  /** Its changes to the game's own files, made when it went in, for a feature of `MENU_FEATURES`. */
  patch?: (edits: Edits) => void;
  /** Its report when it went in, for a feature of `MENU_FEATURES`: `applyMods` says why when it didn't. */
  report?: Report;
  /**
   * Its report, for any other feature that's on, once it's known whether the
   * loader went in, and whether the START menu entry did with it.
   */
  finish?: (applied: boolean, inMenu: boolean) => Report;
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
  /**
   * What it goes in with, for its report when that didn't fit, for a feature
   * of `MENU_FEATURES`; left out, "the START menu entry".
   */
  goesWith?: string;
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
  middle: [photoMode, lightSensitivity, colourBlind],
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
  monsters: [khezuScent, dungBombs],
  /** On the pad hook alone, after calm small monsters. */
  lobby: [poogieLuck, keyQuests],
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
    overrun,
    weaponTree,
    newGear,
    improvePips,
    favorites,
    weaponHistory,
    harvestAll,
    bulkCombine,
    itemSets,
    felyneRename,
    quickEquip,
    faceGender,
    hideHelmet,
    mitigation,
    trueValues,
    silhouette,
    villageNight,
    areaExits,
    easyGathering,
    sharpnessEdge,
    intro,
  ],
  /** After them, but for the Guild perks' report, which is last. */
  last: [
    hallMeals,
    hallSmithy,
    hallEquipment,
    stayInBed,
    saveAnywhere,
    contractFee,
    chefBubbles,
    merchantGear,
    peddlerPack,
    bestiary,
    buttonIconsFeature,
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
  stayInBed,
  // contract-fee.c knows its calls by their target and size.
  contractFee,
  // chef-bubble.c knows its call by its target.
  chefBubbles,
  // merchant-gear.c knows its calls by their targets.
  merchantGear,
  // peddler-pack.c knows its call by its target.
  peddlerPack,
  harvestAll,
  bulkCombine,
  // weapon-tree.c knows its calls by their target.
  weaponTree,
  // new-gear.c takes the weapon tree's calls, before weapon-tree.c (its init is first).
  newGear,
  itemSets,
  felyneRename,
  quickEquip,
  bestiary,
  faceGender,
  hideHelmet,
  mitigation,
  // true-values.c knows its calls by their target.
  trueValues,
  // silhouette.c knows its call by its target.
  silhouette,
  // photo.c knows its town calls by their targets; they share the town's frame with others.
  photoMode,
  // village-night.c knows its calls (draw, town HUD, initStagePac, bed poll) by their targets.
  villageNight,
  // area-exits.c knows it by its target too: the same call.
  areaExits,
  easyGathering,
  // sharpness-edge.c knows its call by its target.
  sharpnessEdge,
  favorites,
  // Weapon names take favorites' swap and sort and the tree's smithy calls, known by their targets.
  weaponHistory,
  intro,
  // menu.c knows the START menus' cursor moves by their sites.
  menuPages,
  // endless.c knows the reward grid's calls by their target, the clock's by its site.
  endlessHunt,
  // No calls yet.
  questEnd,
  overrun,
  saveAnywhere,
  buttonIconsFeature,
  // A group per track (`Perks.calls`).
  "Guild perks",
] as const satisfies readonly (LoaderFeature | keyof OtherCalls)[];

/**
 * The groups of `CALL_ORDER`, from the features' parts and the other calls,
 * all of them optional (a lean loader leaves them out). A feature's call that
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
  return groups.map((group) => ({ ...group, optional: true }));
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
  /** For testing in game: a copy of the hunter goes on every quest in the fifth player slot (`src/patches/extra-hunter.ts`). */
  extraHunter?: boolean;
  /** For testing more than four hunters online: the network isn't cut off (`src/patches/no-online.ts`). */
  online?: boolean;
  /** For testing: up to six hunters in a Gathering Hall room (`src/patches/six-hunters.ts`); implies `online`. */
  sixHunters?: boolean;
  /** A randomizer's own late patches (randomfu's guides), run before the area map, paint, Monster List and button icons. */
  late?: () => Report[];
}

/** The testing options of `ModsOptions`: the ones a randomizer doesn't hand over. */
export type TestingOptions = Omit<
  ModsOptions,
  "scripts" | "quests" | "features" | "pactRng" | "late"
>;

export interface ModsResult {
  reports: Report[];
  /** Testing options that changed this disc, for the log (not in the settings string). */
  testing: string[];
}

export function applyMods(
  game: GameData,
  edits: Edits,
  settings: ModSettings,
  options: ModsOptions = {},
): ModsResult {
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
  return { reports, testing: testingNotes(options, blob) };
}

/** What a mod with no blob code is given. */
interface StaticContext {
  game: GameData;
  edits: Edits;
  settings: ModSettings;
  options: ModsOptions;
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
];

/** The patches every disc gets, after the code loader. */
const DISC_MODS: readonly StaticMod<LateContext>[] = [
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
  { apply: ({ game, edits }) => discIdReport(patchDiscId(game.paramSfo, game.region, edits)) },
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
    on: ({ settings }) => settings["house.onQuest"],
    apply: ({ game, edits }) => houseQuestReport(patchHouseQuest(game.lobbyTask, edits)),
  },
  {
    on: ({ settings }) => settings["village.chest"],
    apply: ({ game, edits }) => {
      const chest = findVillageChest(game);
      if (typeof chest === "string") return notApplied("Item Box in Pokke Village", chest);
      patchVillageChest(edits, chest, game.lobbyTask);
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

/**
 * The monster boosts' outcome: whether Aggression's shorter pauses and calm
 * small monsters went in with the blob (null), or why not; why Aggression's
 * quicker recoveries didn't where its pauses did.
 */
interface MonsterBoosts {
  pausesWhy: string | null;
  tailsWhy: string | null;
  calmWhy: string | null;
}

/** What went in with the code loader, for the patches after it. */
interface LinkedBlob {
  /** Whether the code loader went in. */
  applied: boolean;
  /** Whether it went in lean, without the START menu entry and what goes with it. */
  lean: boolean;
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
        lean: false,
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
 * What `prepareLoader` found for the code loader: what's linked, the game's
 * sites, and each mod's part. `installLoader`, `reportLoader` and
 * `patchCamera` read it.
 */
interface LoaderPlan {
  context: StaticContext;
  /** For what a mod has to say before the loader's report. */
  reports: Report[];
  /** What's linked in every loader, the runtime first. */
  objects: BlobObject[];
  /**
   * The features that are off but go in so the START menu can turn them on,
   * and the menu itself: left out if the loader doesn't fit with them.
   */
  optional: BlobObject[];
  externs: Record<string, number>;
  data: Record<string, Buffer>;
  /** The tables that are left out with `optional`. */
  optionalData: Set<string>;
  /** The game hooks' sites, found once, or why not. */
  sites: HookSites | string;
  /** The pad hook's sites at least: Poogie and key quests don't wait on the HUD and reward code matching. */
  hookSites: HookSites | PadSites | string;
  pause: PauseSites | string;
  isOn(feature: LoaderFeature): boolean;
  prepared: Set<LoaderFeature>;
  standaloneParts: Map<LoaderFeature, LoaderPart>;
  fixedParts: Map<LoaderFeature, LoaderPart>;
  onlineParts: Map<LoaderFeature, LoaderPart>;
  menuParts: Map<LoaderFeature, LoaderPart>;
  /** A randomizer's own features' parts, and the pact's. */
  parts: LoaderPart[];
  pactPart: LoaderPart | undefined;
  /** Whether the camera's code is linked. */
  camera: boolean;
  cameraWanted: boolean;
  cameraFound: Record<string, number> | string | null;
  /** The HUD's shape on another screen ratio: hooks and blob code that go with the camera's. */
  ratio: RatioSites | null;
  ratioWhy: string | null;
  ratioWanted: boolean;
  hudSizes: ReturnType<typeof hudSizesSet>;
  elites: boolean;
  aggressionIdle: boolean;
  calmSites: CalmSites | null;
  boosts: MonsterBoosts;
  /** Both START menus' calls, once Whetstone's entry there was found. */
  menus: MenuSites[] | null;
  rewardColors: RewardColors | null;
  perks: Perks | null;
  targetCamera: TargetCamera | null;
  targetOn: boolean;
}

/**
 * Finds every blob feature that's on, or can be turned on in game, and puts
 * its part in what's linked: `objects`, or `optional` for what's left out of
 * a lean loader. Each is resolved on its own: one that doesn't match this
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
  addFixed(plan, "monsters");
  prepareCalmSmalls(plan, ai, cephalos);
  if (eliteTails || aggressionTails) plan.data.rf_motion_tails = encodeMotionTails();
  addFixed(plan, "lobby");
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

/** An empty plan: the runtime's objects, and the game's sites the features run on. */
function newLoaderPlan(context: StaticContext, reports: Report[]): LoaderPlan {
  const { game, settings } = context;
  const { ovl } = game.gameTask;
  const sites = game.eboot
    ? findHookSites(game.eboot, ovl.reader.buf, ovl.loadBase)
    : "the EBOOT wasn't loaded";
  const hudSizes = hudSizesSet(settings);
  return {
    context,
    reports,
    objects: decodeObjects(RUNTIME_OBJECTS),
    optional: [],
    externs: {},
    data: {},
    optionalData: new Set(),
    sites,
    hookSites: typeof sites !== "string" ? sites : game.eboot ? findPadSites(game.eboot) : sites,
    pause: typeof sites === "string" ? sites : findPauseSites(game.eboot!),
    isOn: (feature) => feature.on?.(settings) ?? true,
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
    // The HUD's and the minimap's sizes are the same code's, on any ratio.
    ratioWanted: aspectFactor(settings["camera.aspect"]) !== 1 || hudSizes.length > 0,
    hudSizes,
    elites: false,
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

/** A feature's part, or why it can't go in. */
function prepareFeature(
  plan: LoaderPlan,
  feature: LoaderFeature,
  menus: readonly MenuSites[] = [],
): LoaderPart | string {
  const { game, edits, settings, options } = plan.context;
  return feature.prepare({
    game,
    edits,
    settings,
    sites: plan.sites,
    hookSites: plan.hookSites,
    pause: plan.pause,
    menus,
    box: plan.externs.rf_box ?? 0,
    reports: plan.reports,
    options,
    endlessTest: options.endlessTest ?? false,
    overrunTest: options.overrunTest ?? false,
  });
}

/** Adds a prepared part to what's linked, its objects to `to`. */
function linkPart(
  plan: LoaderPlan,
  feature: LoaderFeature,
  part: LoaderPart,
  to: BlobObject[],
): LoaderPart {
  plan.prepared.add(feature);
  to.push(...part.objects);
  Object.assign(plan.externs, part.externs);
  Object.assign(plan.data, part.data);
  if (to === plan.optional) for (const name in part.data) plan.optionalData.add(name);
  return part;
}

/**
 * Finds a feature that's on or can be turned on in game, and adds its part
 * to what's linked, its objects to `to`, or reports why not if it's on.
 */
function addFeature(
  plan: LoaderPlan,
  feature: LoaderFeature,
  to: BlobObject[],
  menus: readonly MenuSites[] = [],
): LoaderPart | null {
  if (!plan.isOn(feature) && !feature.inGame) return null;
  const part = prepareFeature(plan, feature, menus);
  if (typeof part === "string") {
    if (plan.isOn(feature)) plan.reports.push(notApplied(feature.title, part));
    return null;
  }
  return linkPart(plan, feature, part, to);
}

/** A group of `STANDALONE_FEATURES`: in every loader when on, else with the START menu entry. */
function addStandalone(plan: LoaderPlan, group: keyof typeof STANDALONE_FEATURES) {
  for (const feature of STANDALONE_FEATURES[group]) {
    const part = addFeature(plan, feature, plan.isOn(feature) ? plan.objects : plan.optional);
    if (part) plan.standaloneParts.set(feature, part);
  }
}

/** A group of `FIXED_FEATURES`. */
function addFixed(plan: LoaderPlan, group: keyof typeof FIXED_FEATURES) {
  for (const feature of FIXED_FEATURES[group]) {
    const part = addFeature(plan, feature, plan.objects);
    if (part) plan.fixedParts.set(feature, part);
  }
}

/** A group of `MENU_FEATURES`, which go in (and out) with the START menu entry. */
function addMenuFeatures(plan: LoaderPlan, group: MenuGroup) {
  if (!plan.menus) return;
  for (const feature of MENU_FEATURES[group]) {
    if (feature.replacedBy && plan.menuParts.has(feature.replacedBy)) continue;
    const part = addFeature(plan, feature, plan.optional, plan.menus);
    if (part) plan.menuParts.set(feature, part);
  }
}

/**
 * The camera: its EBOOT patch carries the disc's field of view, with the
 * blob or without; the blob moves the camera back, and changes both in
 * game. The EBOOT is patched once it's known the blob or the option needs it
 * (`patchCamera`).
 */
function prepareCameraCode(plan: LoaderPlan) {
  const { game, settings } = plan.context;
  const { sites, cameraWanted } = plan;
  plan.cameraFound = !game.eboot
    ? "the EBOOT wasn't loaded"
    : cameraWanted || typeof sites !== "string"
      ? prepareCamera(game.eboot, settings, sites)
      : null;
  const found = plan.cameraFound;
  if (typeof found === "string") {
    if (cameraWanted) plan.reports.push(notApplied("Camera", found));
  } else if (found && typeof sites !== "string") {
    (cameraWanted ? plan.objects : plan.optional).push(...cameraObjects());
    Object.assign(plan.externs, found);
    plan.camera = true;
  }
}

/** The screen ratio's HUD, and the HUD's and the minimap's sizes: one object's. */
function prepareScreenRatio(plan: LoaderPlan) {
  const { game, settings } = plan.context;
  const { sites, externs, reports } = plan;
  if (typeof sites === "string") {
    for (const { title } of plan.hudSizes) reports.push(notApplied(title, sites));
    return;
  }
  const found = findRatioSites(game.eboot!, sites);
  if (typeof found === "string") {
    plan.ratioWhy = found;
    for (const { title } of plan.hudSizes) reports.push(notApplied(title, found));
    return;
  }
  plan.ratio = found;
  Object.assign(externs, found.externs);
  // The disc's choice + 1: an extern's address is never 0 (`blob/ratio.c`).
  externs.rf_ratio_edges = settings["camera.hudEdges"] ? 2 : 1;
  externs.rf_minimap_size = hudSizeChoice(settings["hud.minimapSize"]) + 1;
  externs.rf_hud_size = hudSizeChoice(settings["hud.size"]) + 1;
  (plan.ratioWanted ? plan.objects : plan.optional).push(...ratioObjects());
}

/**
 * Online play (`src/patches/online.ts`), on every disc: both parts or
 * neither, and only with the START menu entry (`optional`), whose row turns
 * the village's on.
 */
function prepareOnlinePlay(plan: LoaderPlan) {
  if (!plan.context.settings["online.play"]) return;
  const both = [villageGhosts, hallMarks].map((f) => [f, prepareFeature(plan, f)] as const);
  const failed = both.find(([, part]) => typeof part === "string");
  if (failed) {
    plan.reports.push(notApplied("Online play", `${failed[0].title}: ${failed[1]}`));
    return;
  }
  for (const [f, part] of both) {
    plan.onlineParts.set(f, linkPart(plan, f, part as LoaderPart, plan.optional));
  }
}

/**
 * A randomizer's own blob features (`ModsOptions.features`), the testing
 * hunter, and the Hunter's Pact after them, as it always has been.
 */
function prepareOwnFeatures(plan: LoaderPlan) {
  const { game, edits, settings, options } = plan.context;
  const pact = settings["pact.enabled"]
    ? pactFeature(game, edits, { rng: options.pactRng, pause: plan.pause, test: options.pactTest })
    : null;
  for (const feature of [
    ...(options.features ?? []),
    ...(options.extraHunter ? [extraHunter] : []),
    ...(pact ? [pact] : []),
  ].filter(plan.isOn)) {
    const part = addFeature(plan, feature, plan.objects);
    if (part) {
      if (feature === pact) plan.pactPart = part;
      plan.parts.push(part);
    }
  }
}

/**
 * game_task's monster manager and species table, which elites and
 * Aggression's pauses need (not the HUD's gauges), or why not; null when
 * neither is on.
 */
function findMonsterBase(plan: LoaderPlan): Record<string, number> | string | null {
  const { game, settings } = plan.context;
  if (!settings["elites.enabled"] && settings["monsterAi.aggression"] === "off") return null;
  const { ovl } = game.gameTask;
  return typeof plan.sites === "string" ? plan.sites : findMonsterExterns(ovl.reader.buf, ovl);
}

/** Elite monsters. Returns whether their quicker recoveries need the motion tails' table. */
function prepareElites(plan: LoaderPlan, base: Record<string, number> | string | null): boolean {
  const { game, settings } = plan.context;
  const { sites, reports } = plan;
  if (!settings["elites.enabled"]) return false;
  const { ovl } = game.gameTask;
  let found: Record<string, number> | string = base!;
  if (typeof sites !== "string" && typeof found !== "string") {
    const elite = findEliteExterns(game.eboot!, sites.segment, ovl, settings["elites.chance"]);
    found = typeof elite === "string" ? elite : { ...found, ...elite };
  }
  if (typeof found === "string") {
    reports.push(notApplied("Elite monsters", found));
    return false;
  }
  plan.objects.push(...eliteObjects());
  Object.assign(plan.externs, found);
  plan.elites = true;
  if (found.rf_elite_chase !== 2) {
    reports.push(notApplied("Elite monsters following you", CHASE_PROBLEM));
  }
  const idleWhy = idleCapProblem(ovl.reader.buf);
  if (idleWhy) reports.push(notApplied("Elite monsters' shorter pauses", idleWhy));
  const tailWhy = tailSpeedProblem(ovl.reader.buf);
  if (tailWhy) reports.push(notApplied("Elite monsters' quicker recoveries", tailWhy));
  return !tailWhy;
}

/**
 * Aggression's shorter pauses: the shared monster boosts, on the same
 * monster list. Returns whether its quicker recoveries need the motion
 * tails' table.
 */
function prepareAggressionPauses(
  plan: LoaderPlan,
  base: Record<string, number> | string | null,
): boolean {
  const { game, settings } = plan.context;
  const aggression = settings["monsterAi.aggression"];
  if (aggression === "off") return false;
  const { ovl } = game.gameTask;
  const found =
    typeof plan.sites === "string" ? plan.sites : (idleCapProblem(ovl.reader.buf) ?? base!);
  if (typeof found === "string") {
    plan.boosts.pausesWhy = found;
    return false;
  }
  plan.objects.push(...aggressionObjects());
  Object.assign(plan.externs, {
    ...found,
    ...aggressionExterns(aggression),
  });
  plan.aggressionIdle = true;
  plan.boosts.tailsWhy = tailSpeedProblem(ovl.reader.buf);
  return plan.boosts.tailsWhy === null;
}

/** Small monsters near a large one, without what Aggression and Liver of Legend! added. */
function prepareCalmSmalls(plan: LoaderPlan, ai: MonsterAi, cephalos: boolean) {
  if (!ai.calmChoices && !cephalos) return;
  const found =
    typeof plan.sites === "string" ? plan.sites : findCalmSites(plan.context.game.gameTask);
  if (typeof found === "string") {
    plan.boosts.calmWhy = found;
    return;
  }
  plan.objects.push(...calmSmallsObjects());
  const linked = linkCalmSmalls(found, ai.calmChoices, cephalos);
  Object.assign(plan.externs, linked.externs);
  Object.assign(plan.data, linked.data);
  plan.calmSites = { calls: linked.calls, externs: linked.externs };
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

/** Reward screen categories: baked into every disc whose EBOOT matches. */
function prepareRewardScreen(plan: LoaderPlan) {
  const { game } = plan.context;
  if (typeof plan.sites === "string") return;
  const found = prepareRewardColors(game.eboot!, plan.sites, game.gameTask.ovl);
  if (typeof found === "string") {
    plan.reports.push(notApplied("Reward screen categories", found));
    return;
  }
  plan.objects.push(...rewardColorsObjects());
  Object.assign(plan.externs, found.externs);
  plan.rewardColors = found;
}

/** Guild perks: calls of the menu's hook, so they go in (and out) with them. */
function prepareGuildPerks(plan: LoaderPlan) {
  const { game, edits, settings, options } = plan.context;
  if (!plan.menus || !settings["guild.perks"] || typeof plan.sites === "string") return;
  // The EBOOT as the disc gets it: the stack perks put its carry limits back, randomfu's too.
  const found = preparePerks(
    game.eboot!,
    game.lobbyTask,
    game.gameTask,
    game.gameSub,
    plan.sites,
    edits.eboot(),
  );
  if (typeof found === "string") {
    plan.reports.push(notApplied("Guild perks", found));
    return;
  }
  plan.optional.push(...perksObjects());
  if (found.comrades) plan.optional.push(...twoComradesObjects());
  if (found.felyneFling) plan.optional.push(...felyneFlingObjects());
  Object.assign(plan.externs, found.externs, { rf_perks_board: options.perksBoard ? 2 : 1 });
  Object.assign(plan.data, found.data ?? {});
  plan.perks = found;
}

/**
 * The target camera: a call of the menu's hook, so it goes in (and out) with
 * them, and is dropped from a lean loader; and the read the game makes
 * without the blob, in the camera's patch.
 */
function prepareTargetCameraCode(plan: LoaderPlan) {
  const { game, settings } = plan.context;
  const { sites, reports, targetOn } = plan;
  if (!plan.menus || !plan.camera || typeof sites === "string") {
    if (!targetOn) return;
    reports.push(
      notApplied(
        "Target camera",
        typeof sites === "string"
          ? sites
          : !plan.camera
            ? "the camera's code isn't on this disc"
            : "it goes in with the START menu entry, which wasn't found",
      ),
    );
    return;
  }
  const { ovl } = game.gameTask;
  const found = prepareTargetCamera(game.eboot!, ovl.reader.buf, ovl, settings);
  if (typeof found === "string") {
    if (targetOn) reports.push(notApplied("Target camera", found));
    return;
  }
  plan.optional.push(...targetCameraObjects());
  Object.assign(plan.externs, found.externs);
  plan.targetCamera = found;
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

/** The loader that went in, and whether it went lean. */
interface InstalledLoader {
  loader: ReturnType<typeof addCodeLoader>;
  wentLean: boolean;
  /** The full loader's summary, when it didn't fit and the lean one went in instead. */
  fullSummary: string;
}

/**
 * Numbers hook 8's calls and installs the code loader with every prepared
 * part; when that doesn't fit, without the in-game settings (lean). Null when
 * there's nothing for it to run, or no hook to run it on.
 */
function installLoader(game: GameData, edits: Edits, plan: LoaderPlan): InstalledLoader | null {
  const {
    objects,
    optional,
    externs,
    data,
    optionalData,
    sites,
    hookSites,
    isOn,
    standaloneParts,
    fixedParts,
    onlineParts,
    menuParts,
    parts,
    pactPart,
    menus,
    perks,
    rewardColors,
    targetCamera,
    ratio,
    ratioWanted,
    calmSites,
  } = plan;
  const hasMandatory = objects.length > RUNTIME_OBJECTS.length;
  const hasInGame = menus !== null && optional.length > 0;
  if (typeof hookSites === "string" || !(hasMandatory || hasInGame) || !hasFeature(plan)) {
    return null;
  }
  const scent = fixedParts.get(khezuScent);
  const dung = fixedParts.get(dungBombs);
  const luck = fixedParts.get(poogieLuck);
  const keys = fixedParts.get(keyQuests)?.questCard;
  if (perks?.gathering) {
    if (addCueArt(game, edits)) externs.rf_gathering_cue_art = 1;
    // The cue places itself with damage numbers' projection.
    if (externs.rf_project === undefined) {
      perks.notes.push("The gather cue isn't shown: this game's screen projection wasn't found.");
    }
  }
  // Hook 8's calls of the features that go in with the START menu entry; most features'
  // code knows its own by their sites.
  const menuCalls = menus
    ? menuCallGroups(new Map([...standaloneParts, ...menuParts]), {
        ...(targetCamera && { "target camera": targetCamera.calls }),
        ...(perks && { "Guild perks": perks.calls }),
      })
    : [];
  const install = (lean: boolean) => {
    const all = lean ? objects : [...objects, ...optional];
    // The quest loader's calls: a randomizer's feature's, or the endless hunts' (with the menu).
    const questLoad =
      parts.find((p) => p.questLoad)?.questLoad ??
      (lean
        ? undefined
        : [...menuParts.values(), ...onlineParts.values()].find((p) => p.questLoad)?.questLoad);
    const withRatio = ratio !== null && (!lean || ratioWanted);
    const standalone = [...standaloneParts]
      .filter(([feature]) => !lean || isOn(feature))
      .map(([, part]) => part);
    const entryHooks = [
      ...(withRatio ? ratio!.hooks : []),
      ...standalone.flatMap((part) => part.entryHooks ?? []),
      ...(pactPart?.entryHooks ?? []),
    ];
    const hit = standalone.find((part) => part.hit)?.hit;
    // The START menus' calls, then the HUD's that the screen ratio pins it by, then reward
    // screen categories' calls: the capture/break pick is the Fortune perks' when they're in.
    const { calls, sites: callSites } = numberCalls(
      [
        ...menuCalls,
        ...(withRatio ? [callTrack("rf_ratio_pins", ratio!.calls)] : []),
        ...(rewardColors
          ? [
              {
                calls: [
                  rewardColors.calls.roll,
                  rewardColors.calls.capBreak,
                  rewardColors.calls.grid,
                ],
              },
              { calls: [rewardColors.calls.capPick], share: "file" as const },
            ]
          : []),
        // scent.c and dung.c know their call, which they share, by its target.
        { calls: (scent ?? dung)?.calls ?? [] },
        // calm-smalls.c knows its call by its target.
        { calls: calmSites?.calls ?? [] },
        // Online play's calls, with the menu: its parts know them by their target.
        { calls: [...onlineParts.values()].flatMap((p) => p.calls ?? []), optional: true },
        // The pact's and a randomizer's features' calls, in a lean loader too.
        { calls: parts.flatMap((p) => p.calls ?? []), share: "file" },
      ],
      lean,
    );
    return addCodeLoader(game.eboot, game.gameSub, edits, {
      // Elites and the pact both bring the shared monster boosts: link them once.
      objects: all.filter((o, k) => all.findIndex((x) => x.name === o.name) === k),
      hooks: {
        sites: hookSites,
        // Pad-only sites (Poogie alone) leave game_task as it is.
        ...(typeof sites !== "string" && { gameTask: game.gameTask }),
        ...(questLoad && { questLoad: { sites: questLoad, lobbyTask: game.lobbyTask } }),
        ...(luck && { pick: luck.pick }),
        ...(keys && {
          questCard: { call: keys.call, card: keys.card, lobbyTask: game.lobbyTask },
        }),
        ...(entryHooks.length > 0 && { entryHooks }),
        ...(hit && { hit }),
        ...(menus && !lean && { menus }),
        ...(calls.length > 0 && { calls }),
      },
      externs: {
        ...externs,
        ...callSites,
      },
      data: lean
        ? Object.fromEntries(Object.entries(data).filter(([name]) => !optionalData.has(name)))
        : data,
    });
  };
  let loader = install(false);
  let wentLean = false;
  let fullSummary = "";
  // A loader that doesn't fit with the in-game settings goes in without
  // them (it checks before it takes any room), keeping the options that are on.
  if (!loader.applied && optional.length && hasMandatory) {
    const leanLoader = install(true);
    if (leanLoader.applied) {
      fullSummary = loader.summary ?? "";
      loader = leanLoader;
      wentLean = true;
    }
  }
  return { loader, wentLean, fullSummary };
}

/** What `reportLoader` found out, for the camera's patch and the patches after the loader. */
interface LoaderOutcome {
  applied: boolean;
  lean: boolean;
  inMenu: boolean;
  onlineIn: boolean;
  perksIn: boolean;
  /** Whether the camera's code went in, which a lean loader leaves out when its options are off. */
  cameraLinked: boolean;
  /** The target camera's patch, which goes after the camera's, when its call went in. */
  targetPatch: TargetCamera | null;
}

/**
 * The reports once it's known whether the loader went in, in this order on
 * every disc, which isn't the link order; and the patches that wait on it.
 */
function reportLoader(
  { edits }: StaticContext,
  plan: LoaderPlan,
  { loader, wentLean, fullSummary }: InstalledLoader,
  reports: Report[],
): LoaderOutcome {
  const { isOn, menuParts, standaloneParts, fixedParts, onlineParts, perks, ratio } = plan;
  const finish = (feature: LoaderFeature) => {
    const part = fixedParts.get(feature);
    if (part?.finish) reports.push(part.finish(loader.applied, inMenu));
  };
  const leftOut = (title: string) =>
    notApplied(
      title,
      loader.applied
        ? "it goes in with the START menu entry, which didn't fit"
        : "the code loader isn't on this disc",
    );
  if (wentLean) {
    reports.push(
      notApplied(
        "Whetstone's START menu entry",
        `${fullSummary.replace(/^[^(]*\(|\)$/g, "")}; the options that are on keep this disc's settings`,
      ),
    );
  }
  reports.push(loader);
  const inMenu = loader.applied && !wentLean && plan.menus !== null;
  if (ratio && loader.applied && (!wentLean || plan.ratioWanted)) ratio.patch(edits.eboot());
  if (ratio) {
    for (const part of plan.hudSizes) {
      reports.push(
        loader.applied
          ? hudSizeReport(part, inMenu)
          : notApplied(part.title, "the code loader isn't on this disc"),
      );
    }
  }
  if (plan.aggressionIdle && loader.applied) plan.boosts.pausesWhy = null;
  if (plan.calmSites && loader.applied) plan.boosts.calmWhy = null;
  finish(dungBombs);
  finish(khezuScent);
  if (plan.rewardColors) {
    reports.push(
      loader.applied
        ? rewardColorsReport()
        : notApplied("Reward screen categories", "the code loader isn't on this disc"),
    );
  }
  for (const group of ["first", "middle", "last"] as const) {
    for (const feature of MENU_FEATURES[group]) {
      const part = menuParts.get(feature);
      if (!part) continue;
      const { title, goesWith = "the START menu entry" } = feature;
      if (loader.applied && !wentLean) {
        part.patch?.(edits);
        if (part.report) reports.push(part.report);
      } else if (isOn(feature)) {
        reports.push(
          notApplied(
            title,
            loader.applied
              ? `it goes in with ${goesWith}, which didn't fit`
              : "the code loader isn't on this disc",
          ),
        );
      }
    }
  }
  const perksIn = perks !== null && loader.applied && !wentLean;
  if (perks) reports.push(perksIn ? perksReport(perks.notes) : leftOut("Guild perks"));
  const dim = dimsPause({
    loader: loader.applied,
    lean: wentLean,
    photo: standaloneParts.has(photoMode),
    photoOn: isOn(photoMode),
    pact: plan.pactPart !== undefined,
  });
  if (dim && typeof plan.pause !== "string") patchDim(edits.eboot(), plan.pause);
  for (const [feature, part] of standaloneParts) {
    if (isOn(feature) && part.finish) reports.push(part.finish(loader.applied, inMenu));
  }
  let targetPatch: TargetCamera | null = null;
  if (plan.targetCamera) {
    // Written after the camera's patch, whose unreached words it takes.
    if (loader.applied && !wentLean) targetPatch = plan.targetCamera;
    else if (plan.targetOn) reports.push(leftOut("Target camera"));
  }
  for (const part of plan.parts) if (part.finish) reports.push(part.finish(loader.applied, inMenu));
  for (const part of onlineParts.values()) reports.push(part.finish!(loader.applied, inMenu));
  finish(keyQuests);
  finish(poogieLuck);
  return {
    applied: loader.applied,
    lean: wentLean,
    inMenu,
    // Whetstone's product code goes in with both parts (the hall's part passes it to the net code).
    onlineIn: loader.applied && inMenu && onlineParts.size === 2,
    perksIn,
    // A lean loader leaves out the camera's code when its options are off.
    cameraLinked: loader.applied && plan.camera && (plan.cameraWanted || !wentLean),
    targetPatch,
  };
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
function testingNotes(options: ModsOptions, blob: LinkedBlob): string[] {
  const notes: string[] = [];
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
  if (blob.pactIn && options.pactTest) {
    notes.push(
      "Pact test: the Hunter's Pact's marks (600), kept jackpots (10) and Guild Points (1,000,000) start high. This disc is not for play.",
    );
  }
  return notes;
}
