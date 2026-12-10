/**
 * Writes edits into the output image, then reads every changed file back
 * through the normal decrypting path and checks it matches what was meant.
 */
import { DataBin } from "./disc/databin.js";
import type { PatchableImage } from "./disc/image.js";
import { openQuestFile } from "./disc/quest-file.js";
import type { Edits } from "./edits.js";
import { DATA_BIN_PATH, EBOOT_PATH, type GameData } from "./game/load.js";

export interface WriteSummary {
  quests: number;
  files: number;
  /** Files written outside DATA.BIN. */
  discFiles: number;
  eboot: "unchanged" | "in place" | "moved to the end of the image";
  /** Empty files that pointed past the end of the image, now at sector 0. */
  repointed: string[];
  /** Folders outside the image, left as is (PPSSPP warns about them). */
  outsideFolders: string[];
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** The log lines for `repointed` and `outsideFolders`, none when both are empty. */
export function repointedLines({ repointed, outsideFolders }: WriteSummary): string[] {
  const lines: string[] = [];
  if (repointed.length > 0) {
    lines.push(
      `Pointed ${count(repointed.length, "empty file")} inside the image: ${repointed.join(", ")}.`,
    );
  }
  if (outsideFolders.length > 0) {
    lines.push(
      `Warning: ${count(outsideFolders.length, "folder")} outside the image, left as is (PPSSPP calls the ISO corrupt): ${outsideFolders.join(", ")}.`,
    );
  }
  return lines;
}

export function writeEdits(image: PatchableImage, game: GameData, edits: Edits): WriteSummary {
  const dataBinEntry = image.stat(DATA_BIN_PATH);
  const writeFile = (index: number, plaintext: Buffer): void => {
    image.writeInFile(
      dataBinEntry,
      game.dataBin.offsetOf(index),
      game.dataBin.encode(index, plaintext),
    );
  };

  let quests = 0;
  for (const [index, { quest, payload }] of edits.quests) {
    if (payload.equals(quest.file.disc)) continue;
    writeFile(index, quest.file.seal(payload));
    quests++;
  }

  let files = 0;
  for (const [index, data] of edits.files) {
    if (data.equals(game.dataBin.read(index))) continue;
    writeFile(index, data);
    files++;
  }

  let eboot: WriteSummary["eboot"] = "unchanged";
  const changedEboot = edits.changedEboot();
  if (changedEboot) {
    eboot = image.replaceFile(EBOOT_PATH, changedEboot).moved
      ? "moved to the end of the image"
      : "in place";
  }

  for (const [path, data] of edits.discFiles) image.writeFile(path, data);
  // After the disc files: writing one rewrites its whole directory.
  const { repointed, skipped } = image.repointEmptyFilesOutside();

  verify(image, game, edits, repointed);
  return {
    quests,
    files,
    discFiles: edits.discFiles.size,
    eboot,
    repointed,
    outsideFolders: skipped,
  };
}

/** Re-reads the output image from scratch and compares every edited file. */
function verify(
  image: PatchableImage,
  game: GameData,
  edits: Edits,
  repointed: readonly string[],
): void {
  const entry = image.stat(DATA_BIN_PATH);
  const base = entry.lba * 2048;
  const written = new DataBin(
    (offset, length) => image.source.read(base + offset, length),
    entry.size,
    game.region,
  );
  for (const [index, { quest, payload }] of edits.quests) {
    const reread = openQuestFile(written.read(index), game.region).payload;
    if (!reread.equals(payload)) throw new Error(`Read-back check failed for ${quest.path}`);
  }
  for (const [index, data] of edits.files) {
    if (!written.read(index).equals(data)) {
      throw new Error(`Read-back check failed for DATA.BIN file ${index}`);
    }
  }
  const changedEboot = edits.changedEboot();
  if (changedEboot && !image.iso.readFile(EBOOT_PATH).equals(changedEboot)) {
    throw new Error("Read-back check failed for EBOOT.BIN");
  }
  for (const [path, data] of edits.discFiles) {
    if (!image.iso.readFile(path).equals(data))
      throw new Error(`Read-back check failed for ${path}`);
  }
  for (const path of repointed) {
    if (image.stat(path).lba !== 0) throw new Error(`Read-back check failed for ${path}'s record`);
  }
}
