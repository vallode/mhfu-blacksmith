/**
 * Writes edits into the output image, then reads every changed file back
 * through the normal decrypting path and checks it matches what was meant.
 */
import { DataBin } from "./disc/databin.js";
import { SECTOR_SIZE, type PatchableImage } from "./disc/image.js";
import { openQuestFile } from "./disc/quest-file.js";
import { RESTORED_CIPHER } from "./disc/undo.js";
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
  /** DATA.BIN was taken off its cipher (it was encrypted, and `edits.plainDataBin`). */
  decrypted: boolean;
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
  const plain = edits.plainDataBin;
  const writeFile = (index: number, plaintext: Buffer): void => {
    image.writeInFile(
      dataBinEntry,
      game.dataBin.offsetOf(index),
      game.dataBin.encode(index, plaintext, plain),
    );
  };

  const writtenQuests: number[] = [];
  for (const [index, { quest, payload }] of edits.quests) {
    if (payload.equals(quest.file.disc)) continue;
    writeFile(index, quest.file.seal(payload));
    writtenQuests.push(index);
  }

  const writtenFiles: number[] = [];
  for (const [index, data] of edits.files) {
    if (data.equals(game.dataBin.read(index))) continue;
    writeFile(index, data);
    writtenFiles.push(index);
  }

  // The rest of DATA.BIN, taken off its cipher as the image is read: after
  // the edited files, which are written whole sectors, so none of them
  // reads the original's sectors.
  let decrypted = false;
  const cipher = plain ? game.dataBin.cipher() : null;
  if (cipher) {
    const start = dataBinEntry.lba * SECTOR_SIZE;
    image.source.transformOriginal({
      start,
      end: start + dataBinEntry.size,
      transform: (bytes, offset) => cipher.decrypt(bytes, offset - start),
      transformInPlace: (bytes, offset) => cipher.decryptInPlace(bytes, offset - start),
      id: "DATA.BIN cipher taken off",
      // Over a Whetstone disc stored plain, read as its original: its own bytes.
      cancels: RESTORED_CIPHER,
    });
    game.dataBin.readAsPlain();
    decrypted = true;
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

  verify(image, game, edits, { writtenQuests, writtenFiles, repointed, decrypted });
  return {
    quests: writtenQuests.length,
    files: writtenFiles.length,
    discFiles: edits.discFiles.size,
    eboot,
    repointed,
    outsideFolders: skipped,
    decrypted,
  };
}

/** What `writeEdits` wrote, for `verify`: DATA.BIN files by index. */
interface Written {
  writtenQuests: readonly number[];
  writtenFiles: readonly number[];
  repointed: readonly string[];
  decrypted: boolean;
}

/** Re-reads the output image from scratch and compares every file written. */
function verify(
  image: PatchableImage,
  game: GameData,
  edits: Edits,
  { writtenQuests, writtenFiles, repointed, decrypted }: Written,
): void {
  const entry = image.stat(DATA_BIN_PATH);
  const base = entry.lba * 2048;
  const written = new DataBin(
    (offset, length) => image.source.read(base + offset, length),
    entry.size,
    game.region,
  );
  if (decrypted && (written.encrypted || written.fileCount !== game.dataBin.fileCount)) {
    throw new Error("Read-back check failed for DATA.BIN's table of contents, stored plain");
  }
  for (const index of writtenQuests) {
    const { quest, payload } = edits.quests.get(index)!;
    const reread = openQuestFile(written.read(index), game.region).payload;
    if (!reread.equals(payload)) throw new Error(`Read-back check failed for ${quest.path}`);
  }
  for (const index of writtenFiles) {
    if (!written.read(index).equals(edits.files.get(index)!)) {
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
