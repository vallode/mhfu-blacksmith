/**
 * What `applyMods` (`src/mods.ts`) gathers for the code loader, and the
 * helpers its steps share. A mod that isn't a `LoaderFeature` has a
 * `prepare…` step in its own patch file, which reads and fills the plan;
 * `prepareLoader` in `src/mods.ts` runs them in link order.
 */
import type { BlobTable } from "./blob/link.js";
import type { Edits } from "./edits.js";
import type { GameData } from "./game/load.js";
import type { BlobObject, LoaderFeature, LoaderPart, ModSettings, ModsOptions } from "./mods.js";
import type { CalmSites } from "./patches/calm-smalls.js";
import type { HookSites, LoaderCall, MenuSites, PadSites } from "./patches/game-hooks.js";
import type { PauseSites } from "./patches/photo.js";
import type { Perks } from "./patches/perks.js";
import type { hudChoices, RatioSites } from "./patches/ratio.js";
import type { RewardColors } from "./patches/reward-colors.js";
import type { TargetCamera } from "./patches/target-camera.js";
import type { TownSites } from "./patches/town-bank.js";
import { notApplied, type Report } from "./report.js";

/** What a mod with no blob code is given. */
export interface StaticContext {
  game: GameData;
  edits: Edits;
  settings: ModSettings;
  options: ModsOptions;
}

/**
 * The monster boosts' outcome: whether Aggression's shorter pauses and calm
 * small monsters went in with the blob (null), or why not; why Aggression's
 * quicker recoveries didn't where its pauses did.
 */
export interface MonsterBoosts {
  pausesWhy: string | null;
  tailsWhy: string | null;
  calmWhy: string | null;
}

/**
 * What `prepareLoader` found for the code loader: what's linked, the game's
 * sites, and each mod's part. `installLoader`, `reportLoader` and
 * `patchCamera` read it.
 */
export interface LoaderPlan {
  context: StaticContext;
  /** For what a mod has to say before the loader's report. */
  reports: Report[];
  /** What's linked for the options that are on, the runtime first. */
  objects: BlobObject[];
  /**
   * The features that are off but go in so the START menu can turn them on,
   * and the menu itself, linked after `objects`.
   */
  optional: BlobObject[];
  externs: Record<string, number>;
  data: Record<string, Buffer>;
  /** The town bank's tables (`LoaderPart.town`). */
  town: Record<string, BlobTable>;
  /** The tables that stay on the disc (`LoaderPart.disc`). */
  disc: Record<string, Buffer>;
  /** The overlay loader's call the town bank is read after, or why it can't go in. */
  townSites: TownSites | string;
  /** The game hooks' sites, found once, or why not. */
  sites: HookSites | string;
  /** The pad hook's sites at least: Poogie and key quests don't wait on the HUD and reward code matching. */
  hookSites: HookSites | PadSites | string;
  pause: PauseSites | string;
  isOn(feature: LoaderFeature): boolean;
  /** Called as each feature is looked for, for `ModsOptions.progress`. */
  reached(): void;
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
  hudChoices: ReturnType<typeof hudChoices>;
  elites: boolean;
  /** The AI ops (`06` and `3F`) elites and Hunted follow by (`chase.ts`), shared with `roam.c` when on. */
  chaseCalls: LoaderCall[];
  /** The monster update's area test, where elites or the pact link the shared monster code (`monster-sight.ts`). */
  sightCalls: LoaderCall[];
  /** The Quest Board's page of a posted quest, which elites mark online. */
  boardPageCalls: LoaderCall[];
  /** The quest counter's card and its call, where elites mark it and key quests don't. */
  questCard?: { call: number; card: number };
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

/** A feature's part, or why it can't go in. */
export function prepareFeature(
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
export function linkPart(
  plan: LoaderPlan,
  feature: LoaderFeature,
  part: LoaderPart,
  to: BlobObject[],
): LoaderPart {
  plan.prepared.add(feature);
  to.push(...part.objects);
  // Every feature's externs share one namespace in the blob: a name two
  // features give different values would leave one of them calling or
  // reading the other's address.
  for (const [name, value] of Object.entries(part.externs)) {
    const had = plan.externs[name];
    if (had !== undefined && value !== undefined && had !== value) {
      throw new Error(
        `${feature.title}: extern ${name} is 0x${value.toString(16)}, but an earlier feature gave it 0x${had.toString(16)}`,
      );
    }
  }
  Object.assign(plan.externs, part.externs);
  Object.assign(plan.data, part.data);
  Object.assign(plan.town, part.town);
  Object.assign(plan.disc, part.disc);
  return part;
}

/**
 * Finds a feature that's on or can be turned on in game, and adds its part
 * to what's linked, its objects to `to`, or reports why not if it's on.
 */
export function addFeature(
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
