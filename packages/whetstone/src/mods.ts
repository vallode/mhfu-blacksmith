/**
 * Applies Whetstone's mods to loaded game data: the camera, HUD, quality of
 * life and monster behaviour patches, and the code loader their blob code
 * goes in with. Deterministic: the same game and settings give the same
 * edits. A randomizer built on Whetstone (randomfu) runs its shuffles first,
 * then this, handing it the AI scripts and quests as it left them and its own
 * blob features to link in the same loader.
 */
import type { Edits } from "./edits.js";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { loadEmOverlays, type GameData } from "./game/load.js";
import { monsterNames } from "./names.js";
import { DEMO_OBJECTS } from "./blob/demo-object.js";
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
import { buildTigrexCombos, combosObjects, combosReport } from "./patches/combos.js";
import { findScentSites, scentObjects, scentReport, type ScentSites } from "./patches/scent.js";
import { addButtonIcons } from "./patches/button-icons.js";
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
  minimapChoice,
  minimapReport,
  ratioObjects,
  type RatioSites,
} from "./patches/ratio.js";
import { addCodeLoader } from "./patches/code-loader.js";
import { bulkCombine } from "./patches/combine.js";
import {
  type ItemSets,
  itemSetsObjects,
  itemSetsReport,
  prepareItemSets,
} from "./patches/item-sets.js";
import {
  type FaceGender,
  faceGenderObjects,
  faceGenderReport,
  prepareFaceGender,
} from "./patches/face-gender.js";
import { type Helmet, helmetObjects, helmetReport, prepareHelmet } from "./patches/helmet.js";
import { damageObjects, findDamageExterns } from "./patches/damage.js";
import { patchElementMotion } from "./patches/element-motion.js";
import { eliteObjects, findEliteExterns } from "./patches/elite.js";
import {
  findHitSite,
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
import {
  type HallMeals,
  hallMealsObjects,
  hallMealsReport,
  prepareHallMeals,
} from "./patches/hall-meals.js";
import { findHitboxExterns, hitboxObjects } from "./patches/hitboxes.js";
import {
  type Bestiary,
  bestiaryObjects,
  bestiaryReport,
  prepareBestiary,
} from "./patches/bestiary.js";
import { improvePips } from "./patches/improve-pips.js";
import { findKeyQuestSites, keyQuestsObjects, keyQuestsReport } from "./patches/key-quests.js";
import { menuObjects, prepareMenu } from "./patches/menu.js";
import { keepMonstersInReach, makeMonstersAggressive, readScripts } from "./patches/monster-ai.js";
import { hallEquipmentReport, patchHallEquipment } from "./patches/hall-equipment.js";
import { houseQuestReport, patchHouseQuest } from "./patches/house-quest.js";
import {
  findMonsterExterns,
  findMonsterHpExterns,
  monsterHpObjects,
} from "./patches/monster-hp.js";
import {
  findVillageChest,
  patchVillageChest,
  villageChestReport,
} from "./patches/village-chest.js";
import { disableOnline, offlineReport } from "./patches/no-online.js";
import { patchSaveFolder, saveFolderReport } from "./patches/save-folder.js";
import { addNodeMap } from "./patches/node-map.js";
import { paintReport, patchPaintStays } from "./patches/paint.js";
import {
  findPauseSites,
  findPhotoExterns,
  findPhotoSites,
  patchDim,
  pauseUses,
  photoObjects,
  photoReport,
  type PhotoSites,
} from "./patches/photo.js";
import {
  findLightSensitivitySites,
  lightSensitivityObjects,
  lightSensitivityReport,
  type LightSensitivitySites,
} from "./patches/light-sensitivity.js";
import { poogieObjects, preparePoogieLuck } from "./patches/poogie-luck.js";
import {
  findQuestEndWord,
  patchQuestEnd,
  questEndExterns,
  questEndObjects,
  questEndReport,
} from "./patches/quest-end.js";
import { prepareSendAll, type SendAll, sendAllObjects, sendAllReport } from "./patches/send-all.js";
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

/** What a feature's blob code brings to the code loader, found on this disc. */
export interface LoaderPart {
  objects: readonly BlobObject[];
  externs: Record<string, number>;
  /** Tables built per disc, linked after the code (`linkBlob`). */
  data?: Record<string, Buffer>;
  /** The quest loader's calls, for a feature that hooks them (hook 3). */
  questLoad?: QuestLoadSites;
  /** Its calls of hook 8, for a feature of `MENU_FEATURES`. */
  calls?: readonly LoaderCall[];
  /** Its changes to the game's own files, made when it went in, for a feature of `MENU_FEATURES`. */
  patch?: (edits: Edits) => void;
  /** Its report when it went in, for a feature of `MENU_FEATURES`: `applyMods` says why when it didn't. */
  report?: Report;
  /** Its report, for any other feature, once it's known whether the loader went in. */
  finish?: (applied: boolean) => Report;
}

/** What `applyMods` has found on the disc when it prepares a feature. */
export interface FeatureContext {
  game: GameData;
  /** The game hooks' sites, or why they weren't found. */
  sites: HookSites | string;
  /** Both START menus' calls, for a feature of `MENU_FEATURES`; none for any other. */
  menus: readonly MenuSites[];
  /** For what a feature that goes in has to say before the loader's report. */
  reports: Report[];
}

/**
 * A feature with blob code, as its patch file describes it: when it's on, how
 * it's found on a disc and what it brings to the code loader. `applyMods`
 * links them, hooks them and reports on them in the order of their list:
 * `MENU_FEATURES`, or a randomizer's own (randomfu's Unknown Monster quests)
 * with the Hunter's Pact (`pactFeature`). The other mods are still wired up
 * one by one there.
 */
export interface LoaderFeature {
  /** Its name in the log. */
  title: string;
  /** Whether the settings turn it on; left out, it's on wherever it's listed. */
  on?(settings: WhetstoneSettings): boolean;
  /** Its part for the loader, or why it can't go in. */
  prepare(context: FeatureContext): LoaderPart | string;
}

/**
 * The features on the START menu's hook (hook 8), which go in, and out, with
 * Whetstone's entry there. In link order, which is also their reports':
 * another order is another disc. Their calls' order is `applyMods`'.
 */
const MENU_FEATURES: readonly LoaderFeature[] = [improvePips, harvestAll, bulkCombine];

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
  /** Prototype: the code loader with its demo blob (see `docs/code-loader.md`). */
  loaderDemo?: boolean;
  /**
   * Prototype: the blob in memory the loader allocates, not in Guild Card slots (`docs/code-loader.md`, "Memory").
   * Not with `loaderDemo`, whose blob has no runtime to clear an old blob from the cards.
   */
  loaderMemory?: boolean;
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
  // Whetstone's own settings leave out the extras: Poogie's luck is in, nodes and paint are perks.
  const poogieOn = settings["poogie.enabled"] ?? true;
  const monsterName = monsterNames(game);

  const aggression = settings["monsterAi.aggression"];
  // Its odds are data; its shorter pauses go in with the blob, below, which notes them here.
  let aggressionReport: Report | null = null;
  const reach = settings["monsterAi.reach"];
  if (aggression !== "off" || reach !== "off") {
    const scripts = options.scripts ?? readScripts(game.gameTask, loadEmOverlays(game));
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
  // The wait after a quest: an EBOOT patch whose data word is the disc's
  // choice, so it works with no blob; the blob changes the word in game.
  // The EBOOT is patched before the blob is linked, so the blob only goes in
  // to write a word that's there.
  const questEndOn = settings["quest.endWait"] !== "normal";
  let questEndAt: number | string | null = null;
  const patchQuestEndNow = (): number | string =>
    (questEndAt = !game.eboot
      ? "the EBOOT wasn't loaded"
      : patchQuestEnd(edits.eboot(), settings["quest.endWait"]));
  let questEndInGame = false;
  // Whether aggression's shorter pauses went in with the blob, or why not.
  let pausesWhy: string | null = "the loader demo's blob replaces its code";
  // Why its quicker recoveries didn't go in where the shorter pauses did.
  let tailsWhy: string | null = null;
  if (options.loaderDemo) {
    const loader = addCodeLoader(game.eboot, game.gameSub, edits, {
      objects: decodeObjects(DEMO_OBJECTS),
    });
    reports.push(loader);
    if (loader.applied) {
      testing.push(
        `Code loader demo: Guild Cards are capped at ${loader.kept} and every save load adds 1000z. This disc is not for play.`,
      );
    }
    if (poogieOn) {
      const why = "the loader demo's blob replaces its code";
      reports.push({
        title: "Poogie",
        notes: [`Poogie's luck isn't in this image: ${why}.`],
        lines: [],
        summary: `Poogie: not applied (${why})`,
      });
    }
    if (cameraOn(settings)) {
      const why = "the loader demo's blob replaces its code";
      reports.push({
        title: "Camera",
        notes: [`The camera isn't in this image: ${why}.`],
        lines: [],
        summary: `Camera: not applied (${why})`,
      });
    }
    if (settings["camera.photoMode"]) {
      const why = "the loader demo's blob replaces its code";
      reports.push({
        title: "Photo mode",
        notes: [`Photo mode isn't in this image: ${why}.`],
        lines: [],
        summary: `Photo mode: not applied (${why})`,
      });
    }
    if (questEndOn) patchQuestEndNow();
  } else {
    // Each feature is resolved on its own first: one that doesn't match this
    // disc is left out, and the loader (which caps Guild Cards) only goes in
    // for the ones that do. Monster health, attack hitboxes and damage numbers
    // can be turned on in game (the START menu's Whetstone entry), so they go
    // in even when they're off; only an option that's on reports not fitting.
    const objects = decodeObjects(RUNTIME_OBJECTS);
    // The features that are off but go in so the START menu can turn them on,
    // and the menu itself: left out if the loader doesn't fit with them.
    const optional: typeof objects = [];
    const externs: Record<string, number> = {};
    const data: Record<string, Buffer> = {};
    const { ovl } = game.gameTask;
    // The features run on the game hooks, found once here.
    const sites = game.eboot
      ? findHookSites(game.eboot, ovl.reader.buf, ovl.loadBase)
      : "the EBOOT wasn't loaded";
    const isOn = (feature: LoaderFeature) => feature.on?.(settings) ?? true;
    /** Finds a feature and adds its part to what's linked, its objects to `to`; or reports why not. */
    const addFeature = (
      feature: LoaderFeature,
      to: BlobObject[],
      menus: readonly MenuSites[] = [],
    ): LoaderPart | null => {
      const part = feature.prepare({ game, sites, menus, reports });
      if (typeof part === "string") {
        reports.push(notApplied(feature.title, part));
        return null;
      }
      to.push(...part.objects);
      Object.assign(externs, part.externs);
      Object.assign(data, part.data);
      return part;
    };
    const mode = settings["hud.monsterHp"];
    let monsterHp = false;
    {
      const found =
        typeof sites === "string"
          ? sites
          : findMonsterHpExterns(
              game.eboot!,
              sites.segment,
              sites.gauges,
              ovl.reader.buf,
              ovl,
              mode,
            );
      if (typeof found === "string") {
        if (mode !== "off") reports.push(notApplied("Monster health", found));
      } else {
        (mode === "off" ? optional : objects).push(...monsterHpObjects());
        Object.assign(externs, found);
        monsterHp = true;
      }
    }
    let hitboxes = false;
    {
      const found =
        typeof sites === "string"
          ? sites
          : findHitboxExterns(
              game.eboot!,
              sites.segment,
              ovl.reader.buf,
              ovl,
              game.gameSub.ovl.reader.buf,
              settings["hud.attackHitboxes"],
            );
      if (typeof found === "string") {
        if (settings["hud.attackHitboxes"]) reports.push(notApplied("Attack hitboxes", found));
      } else {
        (settings["hud.attackHitboxes"] ? objects : optional).push(...hitboxObjects());
        Object.assign(externs, found);
        hitboxes = true;
      }
    }
    // The camera: its EBOOT patch carries the disc's field of view, with the
    // blob or without; the blob moves the camera back, and changes both in
    // game. The EBOOT is patched once it's known the blob or the option needs it.
    const cameraWanted = cameraOn(settings);
    let camera = false;
    let cameraLinked = false;
    // The HUD's shape on another screen ratio: hooks and blob code that go with the camera's.
    let ratio: RatioSites | null = null;
    let ratioWhy: string | null = null;
    // The minimap's size is the same code's, on any ratio.
    const minimapOn = settings["hud.minimapSize"] !== "100";
    const ratioWanted = aspectFactor(settings["camera.aspect"]) !== 1 || minimapOn;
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
      if (minimapOn) reports.push(notApplied("Minimap size", sites));
    } else {
      const found = findRatioSites(game.eboot!, sites);
      if (typeof found === "string") {
        ratioWhy = found;
        if (minimapOn) reports.push(notApplied("Minimap size", found));
      } else {
        ratio = found;
        Object.assign(externs, found.externs);
        // The disc's choice + 1: an extern's address is never 0 (`blob/ratio.c`).
        externs.rf_ratio_edges = settings["camera.hudEdges"] ? 2 : 1;
        externs.rf_minimap_size = minimapChoice(settings["hud.minimapSize"]) + 1;
        (ratioWanted ? objects : optional).push(...ratioObjects());
      }
    }
    // Photo mode: blob code on the pad and quest frame hooks, and the pause's dimming patched.
    const photoOn = settings["camera.photoMode"];
    let photo: PhotoSites | null = null;
    const pause = typeof sites === "string" ? sites : findPauseSites(game.eboot!);
    {
      const found = typeof pause === "string" ? pause : findPhotoSites(game.eboot!, pause);
      const photoExterns =
        typeof found === "string" || typeof sites === "string"
          ? found
          : findPhotoExterns(game.eboot!, sites, found, photoOn);
      if (typeof photoExterns === "string") {
        if (photoOn) reports.push(notApplied("Photo mode", photoExterns));
      } else {
        (photoOn ? objects : optional).push(...photoObjects());
        Object.assign(externs, photoExterns);
        photo = found as PhotoSites;
      }
    }
    // Light sensitivity mode: entry hook on the stage flashbang draw routine.
    const lightSensitivityOn = settings["mods.lightSensitivity"];
    let lightSensitivity: LightSensitivitySites | null = null;
    {
      const found =
        typeof sites === "string"
          ? sites
          : findLightSensitivitySites(game.eboot!, sites.segment, lightSensitivityOn);
      if (typeof found === "string") {
        if (lightSensitivityOn) reports.push(notApplied("Light sensitivity", found));
      } else {
        (lightSensitivityOn ? objects : optional).push(...lightSensitivityObjects());
        Object.assign(externs, found.externs);
        lightSensitivity = found;
      }
    }
    let questEnd = false;
    if (questEndOn || typeof sites !== "string") {
      const word = !game.eboot ? "the EBOOT wasn't loaded" : findQuestEndWord(game.eboot);
      questEndAt = word;
      if (typeof word !== "string" && typeof sites !== "string") {
        optional.push(...questEndObjects());
        Object.assign(externs, questEndExterns(word, settings));
        questEnd = true;
      }
    }
    // A randomizer's own blob features (`LoaderFeature`), linked with these.
    const parts: LoaderPart[] = [];
    // The Hunter's Pact goes after a randomizer's own, as it always has.
    const pact = settings["pact.enabled"]
      ? pactFeature(game, edits, { rng: options.pactRng, pause, test: options.pactTest })
      : null;
    for (const feature of [...(options.features ?? []), ...(pact ? [pact] : [])].filter(isOn)) {
      const part = addFeature(feature, objects);
      if (part) {
        if (feature === pact) pactIn = true;
        parts.push(part);
      }
    }
    const questLoad = parts.find((p) => p.questLoad)?.questLoad;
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
    pausesWhy = "the code loader didn't go in";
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
    // Combos: Tigrex's new scripts, on the same monster list; cancels need the AI gate the idle cap uses.
    let combos = false;
    let combosData: Buffer | null = null;
    if (settings["monsterAi.combos"]) {
      // The scripts as the shuffles so far left them (a randomizer's reroll).
      const emNow = new Map(
        [...loadEmOverlays(game)].map(([id, f]) => [
          id,
          { index: f.index, ovl: parseOvl(edits.dataFileNow(f.index)) },
        ]),
      );
      const built = buildTigrexCombos(game.gameTask, emNow);
      const found =
        typeof sites === "string"
          ? sites
          : typeof built === "string"
            ? built
            : (idleCapProblem(ovl.reader.buf) ??
              findMonsterHpExterns(
                game.eboot!,
                sites.segment,
                sites.gauges,
                ovl.reader.buf,
                ovl,
                mode === "off" ? "always" : mode,
              ));
      if (typeof found === "string") reports.push(notApplied("Monster combos", found));
      else if (typeof built !== "string") {
        const { rf_game_task, rf_monsters, rf_em_chunks } = found;
        objects.push(...combosObjects());
        Object.assign(externs, {
          rf_game_task: rf_game_task!,
          rf_monsters: rf_monsters!,
          rf_em_chunks: rf_em_chunks!,
        });
        combosData = built.data;
        combos = true;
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
    if (combosData) data.rf_combo_data = combosData;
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
    // Damage numbers are on the hit hook in game_sub.
    let hit: HitSite | null = null;
    const numbers = settings["hud.damageNumbers"];
    {
      const sub = game.gameSub.ovl;
      const site = typeof sites === "string" ? sites : findHitSite(sub.reader.buf, sub.loadBase);
      const found =
        typeof sites === "string"
          ? sites
          : typeof site === "string"
            ? site
            : findDamageExterns(game.eboot!, sites, ovl.reader.buf, ovl, numbers);
      if (typeof found === "string") {
        if (numbers !== "off") reports.push(notApplied("Damage numbers", found));
      } else {
        (numbers === "off" ? optional : objects).push(...damageObjects());
        Object.assign(externs, found);
        hit = site as HitSite;
      }
    }
    // Whetstone's START menu entry, where the features with settings can be changed in game.
    let menus: MenuSites[] | null = null;
    const sendAllOn = settings["rewards.sendAll"];
    const menuFeatures = MENU_FEATURES.filter(isOn);
    const itemSetsOn = settings["pouch.itemSets"];
    const lookOn = settings["house.look"];
    const helmetOn = settings["hunter.hideHelmet"];
    const perksOn = settings["guild.perks"];
    const hallMealsOn = settings["hall.meals"];
    const bestiaryOn = settings["monsterList.bestiary"];
    if (sendAllOn && typeof sites === "string")
      reports.push(notApplied("Send All to Item Box", sites));
    if (typeof sites === "string")
      for (const { title } of menuFeatures) reports.push(notApplied(title, sites));
    if (itemSetsOn && typeof sites === "string") reports.push(notApplied("Item sets", sites));
    if (lookOn && typeof sites === "string")
      reports.push(notApplied("Face, gender and voice", sites));
    if (helmetOn && typeof sites === "string") reports.push(notApplied("Hide helmet", sites));
    if (perksOn && typeof sites === "string") reports.push(notApplied("Guild perks", sites));
    if (hallMealsOn && typeof sites === "string") reports.push(notApplied("Hall meals", sites));
    if (bestiaryOn && typeof sites === "string") reports.push(notApplied("Bestiary", sites));
    if (
      (hit ||
        monsterHp ||
        hitboxes ||
        camera ||
        ratio ||
        questEnd ||
        photo ||
        lightSensitivity ||
        sendAllOn ||
        menuFeatures.length > 0 ||
        itemSetsOn ||
        lookOn ||
        helmetOn ||
        perksOn ||
        hallMealsOn ||
        bestiaryOn) &&
      typeof sites !== "string"
    ) {
      const found = prepareMenu(game.eboot!, sites);
      if (typeof found === "string") {
        reports.push(
          notApplied(
            "Whetstone's START menu entry",
            `${found}; monster health, attack hitboxes, damage numbers, the camera, photo mode and the wait after a quest keep this disc's settings`,
          ),
        );
        if (sendAllOn) reports.push(notApplied("Send All to Item Box", found));
        for (const { title } of menuFeatures) reports.push(notApplied(title, found));
        if (itemSetsOn) reports.push(notApplied("Item sets", found));
        if (lookOn) reports.push(notApplied("Face, gender and voice", found));
        if (helmetOn) reports.push(notApplied("Hide helmet", found));
        if (perksOn) reports.push(notApplied("Guild perks", found));
        if (hallMealsOn) reports.push(notApplied("Hall meals", found));
        if (bestiaryOn) reports.push(notApplied("Bestiary", found));
      } else {
        optional.push(...menuObjects());
        Object.assign(externs, found.externs);
        Object.assign(data, found.data);
        menus = found.sites;
      }
    }
    // Send All to Item Box: on the menu's hooks, so it goes in (and out) with them.
    let sendAll: SendAll | null = null;
    if (menus && sendAllOn && typeof sites !== "string") {
      // The overlays the game runs, for calls to the reward screen's draw from them.
      const overlays = [ovl, game.lobbyTask.ovl].map(({ reader }) => ({
        code: reader.buf,
        offset: 0,
        size: reader.buf.length,
      }));
      const found = prepareSendAll(game.eboot!, sites, overlays);
      if (typeof found === "string") reports.push(notApplied("Send All to Item Box", found));
      else {
        optional.push(...sendAllObjects());
        Object.assign(externs, found.externs);
        sendAll = found;
      }
    }
    // Reward screen categories: baked into every disc whose EBOOT matches (zero cave cost).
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
    // The features on the menu's hook, which go in (and out) with it.
    const menuParts = new Map<LoaderFeature, LoaderPart>();
    if (menus) {
      for (const feature of menuFeatures) {
        const part = addFeature(feature, optional, menus);
        if (part) menuParts.set(feature, part);
      }
    }
    // Item sets: three calls of the menu's hook and the Item Box menu's new row, so they go in (and out) with them.
    let itemSets: ItemSets | null = null;
    if (menus && itemSetsOn) {
      const found = prepareItemSets(game.eboot!, game.lobbyTask, externs.rf_box!);
      if (typeof found === "string") reports.push(notApplied("Item sets", found));
      else {
        optional.push(...itemSetsObjects());
        Object.assign(externs, found.externs);
        itemSets = found;
      }
    }
    // Face, gender and voice: four calls of the menu's hook and Hair & Clothes' new rows, so they go in (and out) with them.
    let faceGender: FaceGender | null = null;
    if (menus && lookOn) {
      const found = prepareFaceGender(game.eboot!, game.lobbyTask, externs.rf_box!);
      if (typeof found === "string") reports.push(notApplied("Face, gender and voice", found));
      else {
        optional.push(...faceGenderObjects());
        Object.assign(externs, found.externs);
        faceGender = found;
      }
    }
    // Hide helmet: a call of the menu's hook (the part loader's), so it goes in (and out) with
    // them, on or off: the START menu's window switches it.
    let helmet: Helmet | null = null;
    if (menus) {
      const found = prepareHelmet(game.eboot!, game.lobbyTask, helmetOn);
      if (typeof found === "string") {
        if (helmetOn) reports.push(notApplied("Hide helmet", found));
      } else {
        optional.push(...helmetObjects());
        Object.assign(externs, found.externs);
        helmet = found;
      }
    }
    // Guild perks: calls of the menu's hook, so they go in (and out) with them.
    let perks: Perks | null = null;
    if (menus && perksOn && typeof sites !== "string") {
      const found = preparePerks(game.eboot!, game.lobbyTask, game.gameTask, game.gameSub, sites);
      if (typeof found === "string") reports.push(notApplied("Guild perks", found));
      else {
        optional.push(...perksObjects());
        Object.assign(externs, found.externs, { rf_perks_board: options.perksBoard ? 2 : 1 });
        Object.assign(data, found.data ?? {});
        perks = found;
      }
    }
    // Hall meals: calls of the menu's hook (the table, the drink and the town HUD's name plates),
    // so they go in (and out) with them.
    let hallMeals: HallMeals | null = null;
    if (menus && hallMealsOn) {
      const found = prepareHallMeals(game.eboot!, game.lobbyTask, game.gameSub);
      if (typeof found === "string") reports.push(notApplied("Hall meals", found));
      else {
        optional.push(...hallMealsObjects());
        Object.assign(externs, found.externs);
        hallMeals = found;
      }
    }
    // The Bestiary: calls of the menu's hook, so it goes in (and out) with it.
    let bestiary: Bestiary | null = null;
    if (menus && bestiaryOn) {
      const found = prepareBestiary(game);
      if (typeof found === "string") reports.push(notApplied("Bestiary", found));
      else {
        optional.push(...bestiaryObjects());
        data.rf_bestiary = found.data;
        bestiary = found;
      }
    }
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
      (monsterHp ||
        hitboxes ||
        parts.length > 0 ||
        elites ||
        aggressionIdle ||
        combos ||
        scent ||
        luck ||
        keys ||
        hit ||
        camera ||
        ratio ||
        questEnd ||
        photo ||
        lightSensitivity ||
        sendAll ||
        rewardColors ||
        menuParts.size > 0 ||
        itemSets ||
        faceGender ||
        helmet ||
        perks ||
        hallMeals ||
        bestiary)
    ) {
      // Hook 8's other calls; most features' code knows its own by their sites.
      const calls = [...(sendAll?.calls ?? []), ...(targetCamera?.calls ?? [])];
      const addCalls = (feature: LoaderFeature) => {
        for (const call of menuParts.get(feature)?.calls ?? []) {
          if (call.site) externs[call.site] = FIRST_CALL_SITE + calls.length;
          calls.push(call);
        }
      };
      // In this order on every disc, which isn't the link order: Hall meals' come after the pips'.
      addCalls(improvePips);
      // hall-meals.c knows its calls by their target.
      if (hallMeals) calls.push(...hallMeals.calls);
      addCalls(harvestAll);
      addCalls(bulkCombine);
      if (itemSets) {
        externs.rf_item_sets_label_site = FIRST_CALL_SITE + calls.length;
        externs.rf_item_sets_run_site = FIRST_CALL_SITE + calls.length + 1;
        externs.rf_item_sets_draw_site = FIRST_CALL_SITE + calls.length + 2;
        calls.push(...itemSets.calls);
      }
      if (bestiary) {
        externs.rf_bestiary_site = FIRST_CALL_SITE + calls.length;
        calls.push(...bestiary.calls);
      }
      if (faceGender) {
        externs.rf_look_label_site = FIRST_CALL_SITE + calls.length;
        externs.rf_look_caption_site = FIRST_CALL_SITE + calls.length + 1;
        externs.rf_look_run_site = FIRST_CALL_SITE + calls.length + 2;
        externs.rf_look_draw_site = FIRST_CALL_SITE + calls.length + 3;
        calls.push(...faceGender.calls);
      }
      if (helmet) {
        externs.rf_helmet_site = FIRST_CALL_SITE + calls.length;
        calls.push(...helmet.calls);
      }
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
        externs.rf_perks_tactician_gear_site = next(perks.tacticianGear);
        calls.push(...perks.tacticianGear);
        externs.rf_perks_motion_site = next(perks.motion);
        calls.push(...perks.motion);
      }
      const install = (lean: boolean) => {
        const all = lean ? objects : [...objects, ...optional];
        const withRatio = ratio !== null && (!lean || ratioWanted);
        const withLightSensitivity = lightSensitivity !== null && (!lean || lightSensitivityOn);
        const entryHooks = [
          ...(withRatio ? ratio!.hooks : []),
          ...(withLightSensitivity ? lightSensitivity!.hooks : []),
        ];
        // The START menus' calls, then the HUD's that the screen ratio pins it by,
        // then reward screen categories' afterSave calls (sharing perks.fortune's cap/break picker when present).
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
        // scent.c knows its call by its target.
        const allCalls = [
          ...menuCalls,
          ...(withRatio ? ratio!.calls : []),
          ...rewardCalls,
          ...(scent?.calls ?? []),
        ];
        return addCodeLoader(game.eboot, game.gameSub, edits, {
          memory: options.loaderMemory,
          // Elites and the pact both bring the shared monster boosts: link them once.
          objects: all.filter((o, k) => all.findIndex((x) => x.name === o.name) === k),
          hooks: {
            sites: hookSites,
            // Pad-only sites (Poogie alone) leave game_task as it is.
            ...(typeof sites !== "string" && { gameTask: game.gameTask }),
            lobbyTask: game.lobbyTask,
            ...(questLoad && { questLoad: { sites: questLoad, lobbyTask: game.lobbyTask } }),
            ...(luck && { pick: luck.pick }),
            ...(keys && {
              questCard: { call: keys.call, card: keys.card, lobbyTask: game.lobbyTask },
            }),
            ...(entryHooks.length > 0 && { entryHooks }),
            // The hit hook is damage numbers' alone.
            ...(hit && !(lean && numbers === "off") && { hit }),
            ...(menus && !lean && { menus }),
            ...(allCalls.length > 0 && { calls: allCalls }),
          },
          externs: {
            ...externs,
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
                rf_perks_tactician_items_site: NO_SITE,
                rf_perks_tactician_items_tactician_site: NO_SITE,
                rf_perks_tactician_items_bombs_site: NO_SITE,
                rf_perks_tactician_items_bombs_flag_site: NO_SITE,
                rf_perks_kits_site: NO_SITE,
                rf_perks_fortune_site: NO_SITE,
                rf_perks_acclimation_site: NO_SITE,
                rf_perks_tactician_gear_site: NO_SITE,
              }),
          },
          // The Bestiary's table goes out with its code.
          data: lean
            ? Object.fromEntries(Object.entries(data).filter(([name]) => name !== "rf_bestiary"))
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
      if (ratio && loader.applied && (!wentLean || ratioWanted)) ratio.patch(edits.eboot());
      if (ratio && minimapOn) {
        reports.push(
          loader.applied
            ? minimapReport(settings["hud.minimapSize"], !wentLean && menus !== null)
            : notApplied("Minimap size", "the code loader isn't on this disc"),
        );
      }
      if (aggressionIdle && loader.applied) pausesWhy = null;
      if (combos)
        reports.push(
          loader.applied
            ? combosReport()
            : notApplied("Monster combos", "the code loader didn't go in"),
        );
      if (scent)
        reports.push(
          loader.applied
            ? scentReport()
            : notApplied("Khezu hunts by scent", "the code loader didn't go in"),
        );
      // A lean loader leaves out the camera's code when its options are off.
      cameraLinked = loader.applied && camera && (cameraWanted || !wentLean);
      // Its code is always optional: the EBOOT patch alone carries the disc's
      // choice. It's a setting only when the START menu entry went in too.
      questEndInGame = loader.applied && questEnd && !wentLean && menus !== null;
      if (questEndInGame && typeof questEndAt !== "string") patchQuestEndNow();
      if (rewardColors) {
        reports.push(
          loader.applied
            ? rewardColorsReport()
            : notApplied("Reward screen categories", "the code loader isn't on this disc"),
        );
      }
      if (sendAll) {
        if (loader.applied && !wentLean) {
          sendAll.patch(edits.eboot());
          reports.push(sendAllReport());
        } else if (loader.applied) {
          reports.push(
            notApplied(
              "Send All to Item Box",
              "it goes in with the START menu entry, which didn't fit",
            ),
          );
        } else {
          reports.push(notApplied("Send All to Item Box", "the code loader isn't on this disc"));
        }
      }
      for (const [{ title }, { patch, report }] of menuParts) {
        if (!loader.applied) {
          reports.push(notApplied(title, "the code loader isn't on this disc"));
        } else if (wentLean) {
          reports.push(notApplied(title, "it goes in with the START menu entry, which didn't fit"));
        } else {
          patch?.(edits);
          if (report) reports.push(report);
        }
      }
      if (itemSets) {
        if (loader.applied && !wentLean) {
          itemSets.patch(edits.overlay(game.lobbyTask));
          reports.push(itemSetsReport());
        } else {
          reports.push(
            notApplied(
              "Item sets",
              loader.applied
                ? "it goes in with the START menu entry, which didn't fit"
                : "the code loader isn't on this disc",
            ),
          );
        }
      }
      if (faceGender) {
        if (loader.applied && !wentLean) {
          faceGender.patch(edits.overlay(game.lobbyTask));
          reports.push(faceGenderReport());
        } else {
          reports.push(
            notApplied(
              "Face, gender and voice",
              loader.applied
                ? "it goes in with the START menu entry, which didn't fit"
                : "the code loader isn't on this disc",
            ),
          );
        }
      }
      if (helmet && ((loader.applied && !wentLean) || helmetOn)) {
        reports.push(
          loader.applied && !wentLean
            ? helmetReport(helmetOn)
            : notApplied(
                "Hide helmet",
                loader.applied
                  ? "it goes in with the START menu entry, which didn't fit"
                  : "the code loader isn't on this disc",
              ),
        );
      }
      if (hallMeals) {
        reports.push(
          loader.applied && !wentLean
            ? hallMealsReport()
            : notApplied(
                "Hall meals",
                loader.applied
                  ? "it goes in with the START menu entry, which didn't fit"
                  : "the code loader isn't on this disc",
              ),
        );
      }
      if (bestiary) {
        reports.push(
          loader.applied && !wentLean
            ? bestiaryReport(bestiary)
            : notApplied(
                "Bestiary",
                loader.applied
                  ? "it goes in with the START menu's hook calls, which didn't fit"
                  : "the code loader isn't on this disc",
              ),
        );
      }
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
      const { photoLinked, dim } = pauseUses({
        loader: loader.applied,
        lean: wentLean,
        photo: photo !== null,
        photoOn,
        pact: pactIn,
      });
      if (dim && typeof pause !== "string") patchDim(edits.eboot(), pause);
      if (photoOn && photo) reports.push(photoReport(photoLinked, !wentLean && menus !== null));
      if (lightSensitivityOn && lightSensitivity) {
        reports.push(
          loader.applied
            ? lightSensitivityReport(!wentLean && menus !== null)
            : notApplied("Light sensitivity", "the code loader isn't on this disc"),
        );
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
      for (const part of parts) if (part.finish) reports.push(part.finish(loader.applied));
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

  if (questEndOn) {
    if (!questEndInGame) patchQuestEndNow();
    const why = typeof questEndAt === "string" ? questEndAt : null;
    reports.push(
      why === null
        ? questEndReport(settings, questEndInGame)
        : {
            title: "Quest end",
            notes: [`The wait after a quest isn't in this image: ${why}.`],
            lines: [],
            summary: `Quest end: not applied (${why})`,
          },
    );
  }

  // Every disc is offline, after the other patches so none of them reads it.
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

  // A randomizer's late patches (randomfu's guides), before the data patches below.
  if (options.late) reports.push(...options.late());

  if (settings["mods.nodeMap"]) reports.push(addNodeMap(game, edits));
  if (settings["paint.stays"]) reports.push(paintReport(patchPaintStays(game.gameTask, edits)));
  if (settings["hall.equipment"]) {
    reports.push(hallEquipmentReport(patchHallEquipment(game.lobbyTask, edits)));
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
  if (buttonIcons !== "psp") reports.push(addButtonIcons(game, edits, buttonIcons));

  if (pactIn && options.pactTest) {
    testing.push(
      "Pact test: the Hunter's Pact's marks (600), kept jackpots (10) and Guild Points (1,000,000) start high. This disc is not for play.",
    );
  }
  return { reports, testing };
}
