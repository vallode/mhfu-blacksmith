/**
 * Running Whetstone end to end over a disc image: load, apply the mods,
 * write, check, and format the log of what went in. Every write is kept in
 * memory over the user's image (`OverlaySource`), and the finished image
 * comes back as ranges of the original plus the changed bytes, so nothing is
 * copied and the original is never touched. The web app's worker runs this.
 * What it's doing goes to `log`, and how far it is to `progress`.
 */
import type { RandomAccessSource } from "mhfu-extract/src/container/source.js";
import { Iso9660Reader } from "mhfu-extract/src/container/iso9660.js";
import { OverlaySource, PatchableImage, type ImageSegment } from "./disc/image.js";
import {
  openForPatching,
  UndoError,
  writeUndo,
  type OpenedDisc,
  type UndoMeta,
} from "./disc/undo.js";
import { checkDisc, loadGame, type DiscCheck, type GameData } from "./game/load.js";
import { LOCALE_INFO } from "./locale.js";
import { applyMods, type ModsResult, type TestingOptions } from "./mods.js";
import { isFuComplete } from "./patches/fucomplete.js";
import { checkPlainData } from "./patches/plain-data.js";
import { reportLogLine } from "./report.js";
import {
  describeWhetstoneSettings,
  encodeWhetstoneSettings,
  type WhetstoneSettings,
} from "./settings.js";
import { WHETSTONE_VERSION } from "./version.js";
import { Edits } from "./edits.js";
import { repointedLines, writeEdits } from "./write.js";

export type Log = (line: string) => void;

/** Told how much of making the disc is done, 0 to 1, and never less than before. */
export type Progress = (done: number) => void;

/**
 * How much of the work before the segments are read is done once the game is
 * loaded, the mods are in and the disc is written. By the clock, on a
 * computer; the undo record is the rest.
 */
const LOADED = 0.03;
const MODS_IN = 0.86;
const WRITTEN = 0.88;
/**
 * How much of the whole is done by then when DATA.BIN is still to be taken
 * off its cipher (or put back on it), as the segments are read: discs with
 * that to do took players about twice as long as FUComplete's, with none
 * (December 2026).
 */
const BEFORE_CIPHER = 0.5;

/** The testing options `applyMods` takes (`ModsOptions`), and a dry run. */
export interface RunOptions extends TestingOptions {
  /** The log only: nothing is written. */
  dryRun?: boolean;
}

export interface RunResult {
  /** What went in, as a text file: the settings, then each mod's notes. */
  report: string;
  /** The finished image; null for a dry run. */
  segments: ImageSegment[] | null;
  /** The Whetstone that made the disc, when it was one of its own. */
  previous: UndoMeta | null;
  /** Why the image has no undo record, so can't be updated later; null if it has one. */
  noUndo: string | null;
}

/** The log of what went in: settings, then each mod's notes and changes. */
export function formatReport(
  game: GameData,
  settings: WhetstoneSettings,
  result: ModsResult,
): string {
  const out: string[] = [
    "Whetstone log",
    "",
    `Settings: ${encodeWhetstoneSettings(settings)}`,
    `Disc:     ${game.discId} (${game.region})`,
    `Version:  ${WHETSTONE_VERSION}`,
    "",
    ...describeWhetstoneSettings(settings).map((line) => `  ${line}`),
    "",
  ];
  for (const report of result.reports) {
    out.push(`== ${report.title} ==`, "");
    for (const note of report.notes) out.push(`  ${note}`);
    out.push("");
    let where = "";
    for (const line of report.lines) {
      if (line.where !== where) {
        where = line.where;
        out.push(where);
      }
      out.push(`  ${line.text}`);
    }
    out.push("");
  }
  return out.join("\n");
}

/**
 * Opens a disc to patch: an original as it is, a disc Whetstone made as the
 * original it came from (`openForPatching`), which must read as a supported,
 * unpatched disc. Throws `UndoError` for a Whetstone disc that can't be
 * updated; the web app's check calls this too, so it and the run agree.
 */
export function openDisc(source: RandomAccessSource): OpenedDisc {
  const opened = openForPatching(source, new Iso9660Reader(source));
  if (!opened.previous) return opened;
  let check: DiscCheck;
  try {
    check = checkDisc(new Iso9660Reader(opened.source));
  } catch (error) {
    throw new UndoError(
      `its undo record gives back a disc that can't be read: ${(error as Error).message}`,
    );
  }
  if (!check.supported || check.patched) {
    throw new UndoError("its undo record doesn't give back an unpatched disc");
  }
  return opened;
}

/**
 * Whether DATA.BIN goes through its cipher as the finished segments are read:
 * the disc given has it stored plain and the one made won't, or the reverse.
 */
function changesCipher(game: GameData, opened: OpenedDisc, settings: WhetstoneSettings): boolean {
  const { eboot, region, dataBin } = game;
  if (!dataBin.encrypted) return false;
  const madePlain =
    !!settings["boot.fastLoads"] &&
    checkPlainData(eboot, region, isFuComplete(eboot), dataBin.encrypted).applied;
  return madePlain !== (opened.restored?.storedPlain ?? false);
}

export async function runWhetstone(
  source: RandomAccessSource,
  settings: WhetstoneSettings,
  options: RunOptions,
  log: Log,
  progress: Progress = () => {},
): Promise<RunResult> {
  log("Reading the disc...");
  const opened = openDisc(source);
  if (opened.previous) {
    log(`A Whetstone ${opened.previous.version} disc: made again from the disc it came from.`);
  }
  const overlay = new OverlaySource(opened.source);
  const image = new PatchableImage(overlay);
  const game = await loadGame(overlay, image.iso);
  log(`${game.discId} (${game.region}).`);
  if (game.monsterNamesProblem) log(`Warning: ${game.monsterNamesProblem}`);
  log(`Settings string: ${encodeWhetstoneSettings(settings)}`);
  for (const line of describeWhetstoneSettings(settings)) log(`  ${line}`);

  const { dryRun, ...testing } = options;
  const whole = !dryRun && changesCipher(game, opened, settings) ? BEFORE_CIPHER : 1;
  progress(whole * LOADED);

  const edits = new Edits(game);
  const language = settings["mods.language"];
  if (language !== "en") {
    log(`Language: ${LOCALE_INFO[language].nativeName} (${language}).`);
  }
  const result = applyMods(game, edits, settings, {
    ...testing,
    progress: (done) => progress(whole * (LOADED + (MODS_IN - LOADED) * done)),
  });
  progress(whole * MODS_IN);
  // Testing options that only show once applied (the loader can be skipped).
  for (const line of result.testing) log(line);
  for (const report of result.reports) log(reportLogLine(report));

  let segments: ImageSegment[] | null = null;
  let noUndo: string | null = null;
  if (!dryRun) {
    const summary = writeEdits(image, game, edits);
    log(
      `Changed ${summary.files} DATA.BIN files${summary.discFiles ? `, added ${summary.discFiles} disc file${summary.discFiles === 1 ? "" : "s"}` : ""}; EBOOT ${summary.eboot}. Read-back check passed.`,
    );
    for (const line of repointedLines(summary)) log(line);
    progress(whole * WRITTEN);
    noUndo = writeUndo(
      image,
      { version: WHETSTONE_VERSION, settings: encodeWhetstoneSettings(settings) },
      game.region,
    );
    if (noUndo) log(`Warning: ${noUndo}`);
    segments = overlay.segments();
    if (opened.restored) segments = opened.restored.resolveSegments(segments);
  }
  progress(whole);
  const report = [...result.testing, formatReport(game, settings, result)].join("\n");
  return { report, segments, previous: opened.previous, noUndo };
}
