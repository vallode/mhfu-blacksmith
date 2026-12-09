/**
 * Applies Whetstone's mods to loaded game data: the camera, HUD, quality of
 * life and monster behaviour patches, and the code loader their blob code
 * goes in with. Deterministic: the same game and settings give the same
 * edits. A randomizer built on Whetstone (randomfu) runs its shuffles first,
 * then this, handing it the AI scripts and quests as it left them and its own
 * blob features to link in the same loader.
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
import { dungObjects, dungReport } from "./patches/dung.js";
import { findScentSites, scentObjects, scentReport, type ScentSites } from "./patches/scent.js";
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
import { hideHelmet } from "./patches/helmet.js";
import { easyGathering } from "./patches/gather.js";
import { damageNumbers } from "./patches/damage.js";
import { patchElementMotion } from "./patches/element-motion.js";
import { eliteObjects, findEliteExterns } from "./patches/elite.js";
import {
  type EntryHook,
  FIRST_CALL_SITE,
  findHookSites,
  findPadSites,
  type HitSite,
  type HookCall,
  type HookSites,
  type MenuSites,
  type QuestLoadSites,
  NO_SITE,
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
import { findKeyQuestSites, keyQuestsObjects, keyQuestsReport } from "./patches/key-quests.js";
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
import { poogieObjects, preparePoogieLuck } from "./patches/poogie-luck.js";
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

/** A call of the game's that goes through hook 8 (`blob/rf.h`'s `rf_hook8`). */
export interface LoaderCall extends HookCall {
  /** The extern given the call's number (`rf_menu`'s `site`), for blob code that tells it by that. */
  site?: string;
}

/**
 * Hook 8's calls with `more` after `calls`: one already there (the same
 * call, in the same overlay) is shared, not hooked twice. `sites` gives
 * each of `more`'s `site` externs its call's number.
 */
export function addPartCalls(
  calls: readonly HookCall[],
  more: readonly LoaderCall[],
): { calls: HookCall[]; sites: Record<string, number> } {
  const all = [...calls];
  const sites: Record<string, number> = {};
  for (const call of more) {
    let k = all.findIndex((c) => c.call === call.call && c.overlay?.index === call.overlay?.index);
    if (k < 0) k = all.push(call) - 1;
    if (call.site) sites[call.site] = FIRST_CALL_SITE + k;
  }
  return { calls: all, sites };
}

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
  /**
   * Its calls of hook 8, for a feature of `MENU_FEATURES`, photo mode's, or one
   * listed in `features` or the pact, whose code knows them by their target
   * (they go in a lean loader too).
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
  settings: WhetstoneSettings;
  /** The game hooks' sites, or why they weren't found. */
  sites: HookSites | string;
  /** The game's pause, or why it wasn't found. */
  pause: PauseSites | string;
  /** Both START menus' calls, for a feature of `MENU_FEATURES`; none for any other. */
  menus: readonly MenuSites[];
  /** The game's list window, box() (`rf_box`), for a feature of `MENU_FEATURES`; 0 for any other. */
  box: number;
  /** For what a feature that goes in has to say before the loader's report. */
  reports: Report[];
  /** `ModsOptions.endlessTest`. */
  endlessTest: boolean;
  /** `ModsOptions.overrunTest`. */
  overrunTest: boolean;
}

/**
 * A feature with blob code, as its patch file describes it: when it's on, how
 * it's found on a disc and what it brings to the code loader. `applyMods`
 * links them, hooks them and reports on them in the order of their list:
 * `STANDALONE_FEATURES`, `MENU_FEATURES`, or a randomizer's own (randomfu's
 * Unknown Monster quests) with the Hunter's Pact (`pactFeature`). The other
 * mods are still wired up one by one there.
 */
export interface LoaderFeature {
  /** Its name in the log. */
  title: string;
  /** Whether the settings turn it on; left out, it's on wherever it's listed. */
  on?(settings: WhetstoneSettings): boolean;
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
 * The features on the START menu's hook (hook 8), which go in, and out, with
 * Whetstone's entry there. In link order, which is also their reports':
 * another order is another disc. Their calls' order is `applyMods`', and so
 * are the mods wired up there between these groups.
 */
const MENU_FEATURES = {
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

export interface ModsResult {
  reports: Report[];
  /** Testing options that changed this disc, for the log (not in the settings string). */
  testing: string[];
}

export function applyMods(
  game: GameData,
  edits: Edits,
  settings: WhetstoneSettings & Partial<ExtraModSettings>,
  options: ModsOptions = {},
): ModsResult {
  const reports: Report[] = [];
  /** Whether online play went in: village ghosts and the hall's server check, with the START menu entry. */
  let onlineIn = false;
  // Whetstone's own settings leave out the extras: Poogie's luck is in, nodes and paint are perks.
  const poogieOn = settings["poogie.enabled"] ?? true;
  const monsterName = monsterNames(game);

  const aggression = settings["monsterAi.aggression"];
  // Its odds are data; its shorter pauses go in with the blob, below, which notes them here.
  let aggressionReport: Report | null = null;
  const reach = settings["monsterAi.reach"];
  // Aggression's choices with small monsters in them, as they'd be without it.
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

  if (settings["weapons.elementMotion"]) {
    reports.push(
      patchElementMotion(game.gameTask, game.gameSub, settings["weapons.elementMotionFrom"], edits),
    );
  }

  // The faster boot: a data patch of the title screens' overlays, no blob.
  const bootSkip = settings["boot.skip"];
  if (bootSkip !== "normal") {
    const { demoTask = null, contTask = null } = game;
    const result =
      demoTask && contTask
        ? patchBoot(bootSkip, demoTask, contTask, game.eboot, edits)
        : "its title overlays couldn't be read";
    reports.push(bootReport(bootSkip, demoTask, contTask, result, game.region));
  }

  const testing: string[] = [];
  // Whether the Hunter's Pact went in, for its test note.
  let pactIn = false;
  let endlessIn = false;
  let overrunIn = false;
  let buttonIconsInGame = false;
  // Whether aggression's shorter pauses went in with the blob, or why not.
  let pausesWhy: string | null = "the code loader didn't go in";
  // Likewise whether small monsters go back to normal near a large one.
  let calmSites: CalmSites | null = null;
  let calmWhy: string | null = "the code loader didn't go in";
  // Liver of Legend! goes in at the end; this asks whether its Cephalos will.
  const liverTableAt = settings["quests.liverOfLegend"]
    ? locateMonsterChunks(game.gameTask.ovl)?.offset
    : undefined;
  const cephalos =
    liverTableAt !== undefined &&
    bringCephalosCloser(Buffer.from(edits.dataFileNow(game.gameTask.index)), liverTableAt) === null;
  // Why its quicker recoveries didn't go in where the shorter pauses did.
  let tailsWhy: string | null = null;
  // The blob's features and the code loader they go in.
  {
    // Each feature is resolved on its own first: one that doesn't match this
    // disc is left out, and the loader only goes in for the ones that do.
    // Some can be turned on in game (`inGame`), so they go in even when
    // they're off; only an option that's on reports not fitting.
    const objects = decodeObjects(RUNTIME_OBJECTS);
    // The features that are off but go in so the START menu can turn them on,
    // and the menu itself: left out if the loader doesn't fit with them.
    const optional: typeof objects = [];
    const externs: Record<string, number> = {};
    const data: Record<string, Buffer> = {};
    // The tables that are left out with `optional`.
    const optionalData = new Set<string>();
    const { ovl } = game.gameTask;
    // The features run on the game hooks, found once here.
    const sites = game.eboot
      ? findHookSites(game.eboot, ovl.reader.buf, ovl.loadBase)
      : "the EBOOT wasn't loaded";
    const pause = typeof sites === "string" ? sites : findPauseSites(game.eboot!);
    const isOn = (feature: LoaderFeature) => feature.on?.(settings) ?? true;
    /**
     * Finds a feature that's on or can be turned on in game, and adds its part
     * to what's linked, its objects to `to`, or reports why not if it's on.
     */
    const prepareFeature = (feature: LoaderFeature, menus: readonly MenuSites[] = []) =>
      feature.prepare({
        game,
        edits,
        settings,
        sites,
        pause,
        menus,
        box: externs.rf_box ?? 0,
        reports,
        endlessTest: options.endlessTest ?? false,
        overrunTest: options.overrunTest ?? false,
      });
    /** Adds a prepared part to what's linked, its objects to `to`. */
    const link = (part: LoaderPart, to: BlobObject[]): LoaderPart => {
      to.push(...part.objects);
      Object.assign(externs, part.externs);
      Object.assign(data, part.data);
      if (to === optional) for (const name in part.data) optionalData.add(name);
      return part;
    };
    const addFeature = (
      feature: LoaderFeature,
      to: BlobObject[],
      menus: readonly MenuSites[] = [],
    ): LoaderPart | null => {
      if (!isOn(feature) && !feature.inGame) return null;
      const part = prepareFeature(feature, menus);
      if (typeof part === "string") {
        if (isOn(feature)) reports.push(notApplied(feature.title, part));
        return null;
      }
      return link(part, to);
    };
    const standaloneParts = new Map<LoaderFeature, LoaderPart>();
    const addStandalone = (group: keyof typeof STANDALONE_FEATURES) => {
      for (const feature of STANDALONE_FEATURES[group]) {
        const part = addFeature(feature, isOn(feature) ? objects : optional);
        if (part) standaloneParts.set(feature, part);
      }
    };
    addStandalone("first");
    // The camera: its EBOOT patch carries the disc's field of view, with the
    // blob or without; the blob moves the camera back, and changes both in
    // game. The EBOOT is patched once it's known the blob or the option needs it.
    const cameraWanted = cameraOn(settings);
    let camera = false;
    let cameraLinked = false;
    // The HUD's shape on another screen ratio: hooks and blob code that go with the camera's.
    let ratio: RatioSites | null = null;
    let ratioWhy: string | null = null;
    // The HUD's and the minimap's sizes are the same code's, on any ratio.
    const hudSizes = hudSizesSet(settings);
    const ratioWanted = aspectFactor(settings["camera.aspect"]) !== 1 || hudSizes.length > 0;
    const cameraFound = !game.eboot
      ? "the EBOOT wasn't loaded"
      : cameraWanted || typeof sites !== "string"
        ? prepareCamera(game.eboot, settings, sites)
        : null;
    if (typeof cameraFound === "string") {
      if (cameraWanted) reports.push(notApplied("Camera", cameraFound));
    } else if (cameraFound && typeof sites !== "string") {
      (cameraWanted ? objects : optional).push(...cameraObjects());
      Object.assign(externs, cameraFound);
      camera = true;
    }
    if (typeof sites === "string") {
      for (const { title } of hudSizes) reports.push(notApplied(title, sites));
    } else {
      const found = findRatioSites(game.eboot!, sites);
      if (typeof found === "string") {
        ratioWhy = found;
        for (const { title } of hudSizes) reports.push(notApplied(title, found));
      } else {
        ratio = found;
        Object.assign(externs, found.externs);
        // The disc's choice + 1: an extern's address is never 0 (`blob/ratio.c`).
        externs.rf_ratio_edges = settings["camera.hudEdges"] ? 2 : 1;
        externs.rf_minimap_size = hudSizeChoice(settings["hud.minimapSize"]) + 1;
        externs.rf_hud_size = hudSizeChoice(settings["hud.size"]) + 1;
        (ratioWanted ? objects : optional).push(...ratioObjects());
      }
    }
    addStandalone("middle");
    // A randomizer's own blob features (`LoaderFeature`), linked with these.
    const parts: LoaderPart[] = [];
    let pactPart: LoaderPart | undefined;
    // Online play (`src/patches/online.ts`), on every disc: both parts or
    // neither, and only with the START menu entry (`optional`), whose row
    // turns the village's on.
    const onlineParts = new Map<LoaderFeature, LoaderPart>();
    if (settings["online.play"]) {
      const prepared = [villageGhosts, hallMarks].map((f) => [f, prepareFeature(f)] as const);
      const failed = prepared.find(([, part]) => typeof part === "string");
      if (failed) reports.push(notApplied("Online play", `${failed[0].title}: ${failed[1]}`));
      else for (const [f, part] of prepared) onlineParts.set(f, link(part as LoaderPart, optional));
    }
    // The Hunter's Pact goes after a randomizer's own, as it always has.
    const pact = settings["pact.enabled"]
      ? pactFeature(game, edits, { rng: options.pactRng, pause, test: options.pactTest })
      : null;
    for (const feature of [
      ...(options.features ?? []),
      ...(options.extraHunter ? [extraHunter] : []),
      ...(pact ? [pact] : []),
    ].filter(isOn)) {
      const part = addFeature(feature, objects);
      if (part) {
        if (feature === pact) {
          pactIn = true;
          pactPart = part;
        }
        parts.push(part);
      }
    }
    // Elites and aggression only need game_task's monster manager & species table, not HUD gauges.
    const monsterBase =
      settings["elites.enabled"] || aggression !== "off"
        ? typeof sites === "string"
          ? sites
          : findMonsterExterns(ovl.reader.buf, ovl)
        : null;
    let elites = false;
    // Where moves are past their last hit, for elites' and aggression's quicker recoveries.
    let motionTails = false;
    if (settings["elites.enabled"]) {
      let found: Record<string, number> | string = monsterBase!;
      if (typeof sites !== "string" && typeof found !== "string") {
        const elite = findEliteExterns(game.eboot!, sites.segment, ovl, settings["elites.chance"]);
        found = typeof elite === "string" ? elite : { ...found, ...elite };
      }
      if (typeof found === "string") reports.push(notApplied("Elite monsters", found));
      else {
        objects.push(...eliteObjects());
        Object.assign(externs, found);
        elites = true;
        const idleWhy = idleCapProblem(ovl.reader.buf);
        if (idleWhy) reports.push(notApplied("Elite monsters' shorter pauses", idleWhy));
        const tailWhy = tailSpeedProblem(ovl.reader.buf);
        if (tailWhy) reports.push(notApplied("Elite monsters' quicker recoveries", tailWhy));
        else motionTails = true;
      }
    }
    // Aggression's shorter pauses: the shared monster boosts, on the same monster list.
    let aggressionIdle = false;
    if (aggression !== "off") {
      const found =
        typeof sites === "string" ? sites : (idleCapProblem(ovl.reader.buf) ?? monsterBase!);
      if (typeof found === "string") pausesWhy = found;
      else {
        objects.push(...aggressionObjects());
        Object.assign(externs, {
          ...found,
          ...aggressionExterns(aggression),
        });
        aggressionIdle = true;
        tailsWhy = tailSpeedProblem(ovl.reader.buf);
        motionTails ||= tailsWhy === null;
      }
    }
    // Khezu's scent: one call in the monsters' update.
    let scent: ScentSites | null = null;
    if (settings["monsterAi.scent"]) {
      const found = typeof sites === "string" ? sites : findScentSites(game.gameTask);
      if (typeof found === "string") reports.push(notApplied("Khezu hunts by scent", found));
      else {
        objects.push(...scentObjects());
        Object.assign(externs, found.externs);
        scent = found;
      }
    }
    // Dung Bombs drive monsters off: scent's call, found the same way.
    let dung: ScentSites | null = null;
    if (settings["monsterAi.dung"]) {
      const found = typeof sites === "string" ? sites : findScentSites(game.gameTask);
      if (typeof found === "string")
        reports.push(notApplied("Dung Bombs drive monsters off", found));
      else {
        objects.push(...dungObjects());
        Object.assign(externs, found.externs);
        dung = found;
      }
    }
    // Small monsters near a large one, without what Aggression and Liver of Legend! added.
    if (calmChoices || cephalos) {
      const found = typeof sites === "string" ? sites : findCalmSites(game.gameTask);
      if (typeof found === "string") calmWhy = found;
      else {
        objects.push(...calmSmallsObjects());
        const linked = linkCalmSmalls(found, calmChoices, cephalos);
        Object.assign(externs, linked.externs);
        Object.assign(data, linked.data);
        calmSites = { calls: linked.calls, externs: linked.externs };
      }
    }
    if (motionTails) data.rf_motion_tails = encodeMotionTails();
    // Poogie only needs the pad hook, so it doesn't wait on the HUD and reward code matching.
    const hookSites =
      typeof sites !== "string" ? sites : game.eboot ? findPadSites(game.eboot) : sites;
    const poogie = !poogieOn
      ? null
      : typeof hookSites === "string"
        ? hookSites
        : preparePoogieLuck(game.eboot!, edits, {
            guaranteed: options.poogieTest,
            perks: settings["guild.perks"],
            bonded: options.poogieBonded,
            lobby: { buf: game.lobbyTask.ovl.reader.buf, base: game.lobbyTask.ovl.loadBase },
          });
    if (typeof poogie === "string") reports.push(notApplied("Poogie", poogie));
    else if (poogie) {
      objects.push(...poogieObjects());
      Object.assign(externs, poogie.externs);
    }
    const luck = typeof poogie === "string" ? null : poogie;
    const { ovl: lobbyOvl } = game.lobbyTask;
    const keySites = !settings["quests.keyLabel"]
      ? null
      : typeof hookSites === "string"
        ? hookSites
        : findKeyQuestSites(lobbyOvl.reader.buf, lobbyOvl.loadBase, game.eboot);
    if (typeof keySites === "string") reports.push(notApplied("Key quests", keySites));
    const keys = typeof keySites === "string" ? null : keySites;
    if (keys) {
      objects.push(...keyQuestsObjects());
      Object.assign(externs, keys.externs);
    }
    addStandalone("last");
    // Whetstone's START menu entry, where the features with settings can be changed in game.
    let menus: MenuSites[] | null = null;
    const menuNotApplied = (group: MenuGroup, why: string) => {
      for (const { title } of MENU_FEATURES[group].filter(isOn))
        reports.push(notApplied(title, why));
    };
    const perksOn = settings["guild.perks"];
    if (typeof sites === "string") menuNotApplied("first", sites);
    if (typeof sites === "string") menuNotApplied("middle", sites);
    if (perksOn && typeof sites === "string") reports.push(notApplied("Guild perks", sites));
    if (typeof sites === "string") menuNotApplied("last", sites);
    // On every disc, as Quest end is always on.
    if (typeof sites !== "string") {
      const found = prepareMenu(game.eboot!, sites);
      if (typeof found === "string") {
        reports.push(
          notApplied(
            "Whetstone's START menu entry",
            `${found}; monster health, attack hitboxes, damage numbers, the camera and photo mode keep this disc's settings`,
          ),
        );
        menuNotApplied("first", found);
        menuNotApplied("middle", found);
        if (perksOn) reports.push(notApplied("Guild perks", found));
        menuNotApplied("last", found);
      } else {
        optional.push(...menuObjects());
        Object.assign(externs, found.externs);
        Object.assign(data, found.data);
        menus = found.sites;
      }
    }
    // The features on the menu's hook, which go in (and out) with it.
    const menuParts = new Map<LoaderFeature, LoaderPart>();
    const addMenuFeatures = (group: MenuGroup) => {
      if (!menus) return;
      for (const feature of MENU_FEATURES[group]) {
        if (feature.replacedBy && menuParts.has(feature.replacedBy)) continue;
        const part = addFeature(feature, optional, menus);
        if (part) menuParts.set(feature, part);
      }
    };
    addMenuFeatures("first");
    // Reward screen categories: baked into every disc whose EBOOT matches.
    let rewardColors: RewardColors | null = null;
    if (typeof sites !== "string") {
      const found = prepareRewardColors(game.eboot!, sites, ovl);
      if (typeof found === "string") reports.push(notApplied("Reward screen categories", found));
      else {
        objects.push(...rewardColorsObjects());
        Object.assign(externs, found.externs);
        rewardColors = found;
      }
    }
    addMenuFeatures("middle");
    if (menuParts.has(overrun)) {
      externs.rf_overrun_test = options.overrunTest ? 2 : 1;
      overrunIn = true;
    }
    if (menuParts.has(endlessHunt)) {
      externs.rf_endless_test = options.endlessTest ? 2 : 1;
      endlessIn = true;
    }
    // Guild perks: calls of the menu's hook, so they go in (and out) with them.
    let perks: Perks | null = null;
    if (menus && perksOn && typeof sites !== "string") {
      // The EBOOT as the disc gets it: the stack perks put its carry limits back, randomfu's too.
      const found = preparePerks(
        game.eboot!,
        game.lobbyTask,
        game.gameTask,
        game.gameSub,
        sites,
        edits.eboot(),
      );
      if (typeof found === "string") reports.push(notApplied("Guild perks", found));
      else {
        optional.push(...perksObjects());
        if (found.comrades.length > 0) optional.push(...twoComradesObjects());
        Object.assign(externs, found.externs, { rf_perks_board: options.perksBoard ? 2 : 1 });
        Object.assign(data, found.data ?? {});
        perks = found;
      }
    }
    addMenuFeatures("last");
    // The target camera: a call of the menu's hook, so it goes in (and out) with
    // them, and the read the game makes without the blob, in the camera's patch.
    let targetCamera: TargetCamera | null = null;
    let targetPatch: TargetCamera | null = null;
    const targetOn = settings["camera.target"] !== "off";
    if (menus && camera && typeof sites !== "string") {
      const found = prepareTargetCamera(game.eboot!, ovl.reader.buf, ovl, settings);
      if (typeof found === "string") {
        if (targetOn) reports.push(notApplied("Target camera", found));
      } else {
        // Target camera goes in with the START menu hook, so it's dropped in lean mode.
        optional.push(...targetCameraObjects());
        Object.assign(externs, found.externs);
        targetCamera = found;
      }
    } else if (targetOn) {
      reports.push(
        notApplied(
          "Target camera",
          typeof sites === "string"
            ? sites
            : !camera
              ? "the camera's code isn't on this disc"
              : "it goes in with the START menu entry, which wasn't found",
        ),
      );
    }
    const hasMandatory = objects.length > RUNTIME_OBJECTS.length;
    const hasInGame = menus !== null && optional.length > 0;
    if (
      typeof hookSites !== "string" &&
      (hasMandatory || hasInGame) &&
      (standaloneParts.size > 0 ||
        parts.length > 0 ||
        elites ||
        aggressionIdle ||
        scent ||
        dung ||
        calmSites ||
        luck ||
        keys ||
        camera ||
        ratio ||
        rewardColors ||
        menuParts.size > 0 ||
        perks)
    ) {
      // Hook 8's other calls; most features' code knows its own by their sites.
      const calls: HookCall[] = [];
      const addCalls = (feature: LoaderFeature, parts = menuParts) => {
        for (const call of parts.get(feature)?.calls ?? []) {
          // Two features can take the same call (the smithy's box grid): it goes in once.
          if (calls.some((other) => other.call === call.call)) continue;
          if (call.site) externs[call.site] = FIRST_CALL_SITE + calls.length;
          calls.push(call);
        }
      };
      // In this order on every disc, which isn't the link order: Hall meals' come after the pips'.
      // Send All's is the first, which send-all.c knows it by.
      addCalls(sendAll);
      if (targetCamera) calls.push(...targetCamera.calls);
      addCalls(improvePips);
      addCalls(hallMeals);
      // hall-smithy.c knows its calls by their target: the town's frame, the point search, the
      // talk's begin, the cursor's two sounds and the exit's camera.
      addCalls(hallSmithy);
      // hall-equipment.c knows its call by its site.
      addCalls(hallEquipment);
      addCalls(stayInBed);
      // contract-fee.c knows its calls by their target and size.
      addCalls(contractFee);
      // chef-bubble.c knows its call by its target.
      addCalls(chefBubbles);
      // merchant-gear.c knows its calls by their targets.
      addCalls(merchantGear);
      // peddler-pack.c knows its call by its target.
      addCalls(peddlerPack);
      addCalls(harvestAll);
      addCalls(bulkCombine);
      // weapon-tree.c knows its calls by their target.
      addCalls(weaponTree);
      // new-gear.c takes the weapon tree's calls, before weapon-tree.c (its init is first).
      addCalls(newGear);
      addCalls(itemSets);
      addCalls(felyneRename);
      addCalls(quickEquip);
      addCalls(bestiary);
      addCalls(faceGender);
      addCalls(hideHelmet);
      addCalls(mitigation);
      // true-values.c knows its calls by their target.
      addCalls(trueValues);
      // silhouette.c knows its call by its target.
      addCalls(silhouette);
      // photo.c knows its town calls by their targets; they share the town's frame with others.
      addCalls(photoMode, standaloneParts);
      // village-night.c knows its calls (draw, town HUD, initStagePac, bed poll) by their targets.
      addCalls(villageNight);
      // area-exits.c knows it by its target too: the same call.
      addCalls(areaExits);
      addCalls(easyGathering);
      // sharpness-edge.c knows its call by its target.
      addCalls(sharpnessEdge);
      addCalls(favorites);
      // Weapon names take favorites' swap and sort and the tree's smithy calls, known by their targets.
      addCalls(weaponHistory);
      addCalls(intro);
      // menu.c knows the START menus' cursor moves by their sites.
      addCalls(menuPages);
      // endless.c knows the reward grid's calls by their target, the clock's by its site.
      addCalls(endlessHunt);
      if (perks) {
        externs.rf_perks_site = FIRST_CALL_SITE + calls.length;
        externs.rf_perks_carves_rewards_site =
          perks.carvesRewards !== undefined
            ? FIRST_CALL_SITE + calls.length + perks.carvesRewards
            : NO_SITE;
        calls.push(...perks.calls);
        // Each track's calls follow; a track with none has no site.
        const next = (track: readonly unknown[]) =>
          track.length > 0 ? FIRST_CALL_SITE + calls.length : NO_SITE;
        externs.rf_perks_monster_hud_site = next(perks.monsterHudCalls);
        calls.push(...perks.monsterHudCalls);
        if (perks.gathering) {
          if (addCueArt(game, edits)) externs.rf_gathering_cue_art = 1;
          // The cue places itself with damage numbers' projection.
          if (externs.rf_project === undefined) {
            perks.notes.push(
              "The gather cue isn't shown: this game's screen projection wasn't found.",
            );
          }
          externs.rf_perks_gathering_site = FIRST_CALL_SITE + calls.length;
          calls.push(...perks.gathering.calls);
        } else {
          externs.rf_perks_gathering_site = NO_SITE;
        }
        externs.rf_perks_tools_pouch_site = next(perks.toolsPouch);
        calls.push(...perks.toolsPouch);
        externs.rf_perks_felyne_site = next(perks.felyne);
        calls.push(...perks.felyne);
        externs.rf_perks_bare_isle_site = next(perks.bareIsle);
        calls.push(...perks.bareIsle);
        externs.rf_perks_tactician_site = next(perks.tacticianMoves);
        calls.push(...perks.tacticianMoves);
        externs.rf_perks_vitals_site = next(perks.vitals);
        calls.push(...perks.vitals);
        const items = FIRST_CALL_SITE + calls.length;
        for (const { name, index } of perks.tacticianItems.sites) externs[name] = items + index;
        calls.push(...perks.tacticianItems.calls);
        externs.rf_perks_kits_site = next(perks.kits);
        calls.push(...perks.kits);
        // The Fortune perks' carve and capture/break calls, and the Hoards'.
        externs.rf_perks_fortune_site = next(perks.fortune);
        calls.push(...perks.fortune);
        externs.rf_perks_surveys_site = next(perks.surveys);
        calls.push(...perks.surveys);
        externs.rf_perks_acclimation_site = next(perks.acclimation);
        calls.push(...perks.acclimation);
        externs.rf_perks_mithridatism_site = next(perks.mithridatism);
        calls.push(...perks.mithridatism);
        externs.rf_perks_tactician_gear_site = next(perks.tacticianGear);
        calls.push(...perks.tacticianGear);
        externs.rf_perks_motion_site = next(perks.motion);
        calls.push(...perks.motion);
        externs.rf_perks_starter_site = next(perks.starter);
        calls.push(...perks.starter);
        externs.rf_perks_apothecary_site = next(perks.apothecary);
        calls.push(...perks.apothecary);
        externs.rf_comrades_site = next(perks.comrades);
        calls.push(...perks.comrades);
      }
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
        // The START menus' calls, then the HUD's that the screen ratio pins it by,
        // then reward screen categories' calls (sharing perks.fortune's cap/break picker when present).
        const menuCalls = menus && !lean ? calls : [];
        const rewardBase =
          FIRST_CALL_SITE + menuCalls.length + (withRatio ? ratio!.calls.length : 0);
        const shareCapPick =
          !lean &&
          menus !== null &&
          perks !== null &&
          perks.fortune.length > 1 &&
          rewardColors !== null &&
          perks.fortune[1]!.call === rewardColors.calls.capPick.call;
        const rewardCalls = rewardColors
          ? [
              rewardColors.calls.roll,
              rewardColors.calls.capBreak,
              rewardColors.calls.grid,
              ...(shareCapPick ? [] : [rewardColors.calls.capPick]),
            ]
          : [];
        // scent.c and dung.c know their call, which they share, by its target.
        const ownCalls: HookCall[] = [
          ...menuCalls,
          ...(withRatio ? ratio!.calls : []),
          ...rewardCalls,
          ...((scent ?? dung)?.calls ?? []),
          // calm-smalls.c knows its call by its target.
          ...(calmSites?.calls ?? []),
          // Online play's calls, with the menu: its parts know them by their target.
          ...(lean ? [] : [...onlineParts.values()].flatMap((p) => p.calls ?? [])),
        ];
        // The pact's and a randomizer's features' calls, in a lean loader too.
        const { calls: allCalls, sites: partSites } = addPartCalls(
          ownCalls,
          parts.flatMap((p) => p.calls ?? []),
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
            ...(allCalls.length > 0 && { calls: allCalls }),
          },
          externs: {
            ...externs,
            ...partSites,
            ...(withRatio && { rf_ratio_pins: FIRST_CALL_SITE + menuCalls.length }),
            ...(rewardColors && {
              rf_reward_roll_site: rewardBase,
              rf_reward_cap_break_site: rewardBase + 1,
              rf_reward_grid_site: rewardBase + 2,
              rf_reward_cap_pick_site: shareCapPick
                ? externs.rf_perks_fortune_site! + 1
                : rewardBase + 3,
            }),
            // The HUD's calls take their sites in a lean loader.
            ...(lean &&
              perks && {
                rf_perks_site: NO_SITE,
                rf_perks_monster_hud_site: NO_SITE,
                rf_perks_carves_rewards_site: NO_SITE,
                rf_perks_gathering_site: NO_SITE,
                rf_perks_tools_pouch_site: NO_SITE,
                rf_perks_felyne_site: NO_SITE,
                rf_perks_bare_isle_site: NO_SITE,
                rf_perks_tactician_site: NO_SITE,
                rf_perks_vitals_site: NO_SITE,
                rf_perks_surveys_site: NO_SITE,
                rf_perks_motion_site: NO_SITE,
                rf_perks_starter_site: NO_SITE,
                rf_perks_apothecary_site: NO_SITE,
                rf_comrades_site: NO_SITE,
                rf_perks_tactician_items_site: NO_SITE,
                rf_perks_tactician_items_tactician_site: NO_SITE,
                rf_perks_tactician_items_bombs_site: NO_SITE,
                rf_perks_tactician_items_bombs_flag_site: NO_SITE,
                rf_perks_kits_site: NO_SITE,
                rf_perks_fortune_site: NO_SITE,
                rf_perks_acclimation_site: NO_SITE,
                rf_perks_mithridatism_site: NO_SITE,
                rf_perks_tactician_gear_site: NO_SITE,
              }),
          },
          data: lean
            ? Object.fromEntries(Object.entries(data).filter(([name]) => !optionalData.has(name)))
            : data,
        });
      };
      let loader = install(false);
      let wentLean = false;
      // A loader that doesn't fit with the in-game settings goes in without
      // them (it checks before it takes any room), keeping the options that are on.
      if (!loader.applied && optional.length && hasMandatory) {
        const leanLoader = install(true);
        if (leanLoader.applied) {
          reports.push(
            notApplied(
              "Whetstone's START menu entry",
              `${(loader.summary ?? "").replace(/^[^(]*\(|\)$/g, "")}; the options that are on keep this disc's settings`,
            ),
          );
          loader = leanLoader;
          wentLean = true;
        }
      }
      reports.push(loader);
      const inMenu = loader.applied && !wentLean && menus !== null;
      if (ratio && loader.applied && (!wentLean || ratioWanted)) ratio.patch(edits.eboot());
      if (ratio) {
        for (const part of hudSizes) {
          reports.push(
            loader.applied
              ? hudSizeReport(part, inMenu)
              : notApplied(part.title, "the code loader isn't on this disc"),
          );
        }
      }
      if (aggressionIdle && loader.applied) pausesWhy = null;
      if (calmSites && loader.applied) calmWhy = null;
      if (dung)
        reports.push(
          loader.applied
            ? dungReport()
            : notApplied("Dung Bombs drive monsters off", "the code loader didn't go in"),
        );
      if (scent)
        reports.push(
          loader.applied
            ? scentReport()
            : notApplied("Khezu hunts by scent", "the code loader didn't go in"),
        );
      // A lean loader leaves out the camera's code when its options are off.
      cameraLinked = loader.applied && camera && (cameraWanted || !wentLean);
      if (rewardColors) {
        reports.push(
          loader.applied
            ? rewardColorsReport()
            : notApplied("Reward screen categories", "the code loader isn't on this disc"),
        );
      }
      const reportMenuFeatures = (group: MenuGroup) => {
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
      };
      reportMenuFeatures("first");
      reportMenuFeatures("middle");
      reportMenuFeatures("last");
      if (perks && loader.applied && !wentLean && options.perksBoard) {
        testing.push(
          "Perks design board: the Guild Hall Felyne opens the design board, every perk is for sale and the gates are met in part. This disc is not for play.",
        );
      }
      if (perks) {
        reports.push(
          loader.applied && !wentLean
            ? perksReport(perks.notes)
            : notApplied(
                "Guild perks",
                loader.applied
                  ? "it goes in with the START menu entry, which didn't fit"
                  : "the code loader isn't on this disc",
              ),
        );
      }
      const dim = dimsPause({
        loader: loader.applied,
        lean: wentLean,
        photo: standaloneParts.has(photoMode),
        photoOn: isOn(photoMode),
        pact: pactIn,
      });
      if (dim && typeof pause !== "string") patchDim(edits.eboot(), pause);
      for (const [feature, part] of standaloneParts) {
        if (isOn(feature) && part.finish) reports.push(part.finish(loader.applied, inMenu));
      }
      if (targetCamera) {
        // Written after the camera's patch below, whose unreached words it takes.
        if (loader.applied && !wentLean) {
          targetPatch = targetCamera;
        } else if (targetOn) {
          reports.push(
            notApplied(
              "Target camera",
              loader.applied
                ? "it goes in with the START menu entry, which didn't fit"
                : "the code loader isn't on this disc",
            ),
          );
        }
      }
      for (const part of parts) if (part.finish) reports.push(part.finish(loader.applied, inMenu));
      for (const part of onlineParts.values()) reports.push(part.finish!(loader.applied, inMenu));
      // Whetstone's product code goes in with both parts (the hall's part passes it to the net code).
      onlineIn = loader.applied && inMenu && onlineParts.size === 2;
      buttonIconsInGame = loader.applied && inMenu && menuParts.has(buttonIconsFeature);
      if (keys) reports.push(keyQuestsReport(loader.applied));
      if (luck) {
        reports.push(luck.finish(loader.applied));
        if (loader.applied && options.poogieTest) {
          testing.push(
            "Poogie test: a happy Poogie always gives the rarest reward. This disc is not for play.",
          );
        }
      }
    }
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
          const hud = cameraLinked ? ratioWhy : "it's blob code, which isn't on this disc";
          reports.push(cameraReport(settings, cameraLinked, hud));
        }
        if (targetPatch) {
          targetPatch.patch(edits.eboot());
          if (targetOn) reports.push(targetCameraReport(settings));
          targetPatch = null;
        }
      }
    }
    // The call went in, but not the camera's patch: the ease's jal must go back to the game's read.
    if (targetPatch) throw new Error("The target camera's call went in without the camera's patch");
  }

  if (aggressionReport && aggression !== "off") {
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

  if (options.sixHunters) reports.push(applySixHunters(game, edits));
  // Every disc is offline, after the other patches so none of them reads it,
  // but with online play (Whetstone's server only), or for testing more than
  // four hunters online (`options.online`, six hunters), which keep it
  // whether or not they go in on this disc.
  const keptOnline = [options.online && "online", options.sixHunters && "sixHunters"].filter(
    (name): name is string => !!name,
  );
  if (onlineIn) reports.push(onlineReport());
  else if (keptOnline.length > 0)
    reports.push({
      title: "Online play (testing)",
      notes: [`The network is kept, for testing (${keptOnline.join(", ")}).`],
      lines: [],
      summary: "Online play: kept (testing)",
    });
  else
    reports.push(
      offlineReport(
        game.eboot
          ? disableOnline(game.eboot, game.region, game.dataBin.fileCount, edits)
          : "the EBOOT wasn't loaded",
      ),
    );

  // Every disc saves in a folder of its own.
  reports.push(
    saveFolderReport(
      game.eboot ? patchSaveFolder(game.eboot, game.discId, edits) : "the EBOOT wasn't loaded",
    ),
  );

  // Whetstone's own cover art, so PPSSPP's game list tells the disc apart.
  reports.push(patchCoverArt(edits));

  // Every disc has a game ID of its own, so PPSSPP keeps its cheats and states apart.
  reports.push(discIdReport(patchDiscId(game.paramSfo, game.region, edits)));

  // A randomizer's late patches (randomfu's guides), before the data patches below.
  if (options.late) reports.push(...options.late());

  if (settings["mods.nodeMap"]) {
    reports.push(addNodeMap(game, edits, settings["mods.colourBlind"]));
  }
  if (settings["paint.stays"]) reports.push(paintReport(patchPaintStays(game.gameTask, edits)));
  if (settings["pouch.rareSound"]) reports.push(addRareSound(game, edits));
  if (settings["quests.liverOfLegend"]) {
    const report = easierLiverOfLegend(game, edits);
    reports.push(report);
    if (cephalos) report.notes.push(calmCephalosNote(calmWhy));
  }
  if (settings["house.onQuest"]) {
    reports.push(houseQuestReport(patchHouseQuest(game.lobbyTask, edits)));
  }
  if (settings["village.chest"]) {
    const chest = findVillageChest(game);
    if (typeof chest === "string") {
      reports.push(notApplied("Item Box in Pokke Village", chest));
    } else {
      patchVillageChest(edits, chest, game.lobbyTask);
      reports.push(villageChestReport(chest));
    }
  }
  const buttonIcons = settings["mods.buttonIcons"];
  if (buttonIcons !== "psp")
    reports.push(addButtonIcons(game, edits, buttonIcons, buttonIconsInGame));

  if (options.endlessTest && endlessIn) {
    testing.push(
      "Endless test: the endless hunts are first on the Village Chief's 6★ board and roll their rewards four times, and every monster's once. This disc is not for play.",
    );
  }
  if (options.overrunTest && overrunIn) {
    testing.push(
      "Snappy Litter! test: the quest is first on the Village Chief's 6★ board. This disc is not for play.",
    );
  }
  if (pactIn && options.pactTest) {
    testing.push(
      "Pact test: the Hunter's Pact's marks (600), kept jackpots (10) and Guild Points (1,000,000) start high. This disc is not for play.",
    );
  }
  // Nothing FUComplete's loader writes over as the code loads (fucomplete.ts).
  if (isFuComplete(game.eboot)) {
    const clashes = fucompleteClashes(game, edits);
    if (clashes.length > 0) reports.push(fucompleteReport(clashes));
  }
  return { reports, testing };
}
