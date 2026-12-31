/**
 * Reads what the randomizer needs from a disc image: the region, every
 * quest, `game_sub.ovl` (monster rewards), the decrypted EBOOT (crafting
 * recipes) and, on EU, the game's monster names.
 */
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { BLOB_ISO_PATH } from "../patches/code-loader.js";
import { WHETSTONE_DISC_ID, whetstoneRegion } from "../patches/disc-id.js";
import { decryptEboot } from "mhfu-extract/src/container/eboot.js";
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import type { Iso9660Reader, DirEntry } from "mhfu-extract/src/container/iso9660.js";
import { parseOvl, type OvlFile } from "mhfu-extract/src/container/ovl.js";
import { detectRegion, parseSfo, type Region } from "mhfu-extract/src/container/sfo.js";
import type { RandomAccessSource } from "mhfu-extract/src/container/source.js";
import { MHP2G_PROFILE } from "mhfu-extract/src/games/mhp2g.js";
import { listQuestFiles } from "mhfu-extract/src/quests/discovery.js";
import { parseQuest, type ParsedQuest } from "mhfu-extract/src/quests/parser.js";
import { readMessageFile } from "mhfu-extract/src/strings/messages.js";
import {
  discMonsterNames,
  MONSTER_NAME_FILE,
  MONSTER_NAME_INDEXES,
  MONSTER_NAME_INDEXES_US,
  MonsterNameError,
} from "mhfu-extract/src/strings/monster-names.js";
import { PinnedResolver, type TableAddressResolver } from "mhfu-extract/src/tables/resolver.js";
import { DataBin } from "../disc/databin.js";
import { openQuestFile, type QuestFile } from "../disc/quest-file.js";
import { BOARD_PATHS, readBoardRecords, type BoardFile } from "./board.js";

export const DATA_BIN_PATH = "/PSP_GAME/USRDIR/DATA.BIN";
export const EBOOT_PATH = "/PSP_GAME/SYSDIR/EBOOT.BIN";
const GAME_SUB_PATH = "overlay/game_sub.ovl";
const GAME_TASK_PATH = "overlay/game_task.ovl";
const LOBBY_TASK_PATH = "overlay/lobby_task.ovl";
const EDIT_TASK_PATH = "overlay/edit_task.ovl";
const DEMO_TASK_PATH = "overlay/demo_task.ovl";
const CONT_TASK_PATH = "overlay/cont_task.ovl";
const OPTION_TASK_PATH = "overlay/option_task.ovl";
const DOWNLOAD_TASK_PATH = "overlay/download_task.ovl";
const INSTALL_TASK_PATH = "overlay/install_task.ovl";
const ARCADE_TASK_PATH = "overlay/arcade_task.ovl";

export interface LoadedQuest {
  /** DATA.BIN file index. */
  index: number;
  /** Vendored file name, e.g. `mission_jpn/m01001.mib`. */
  path: string;
  file: QuestFile;
  parsed: ParsedQuest;
}

export interface LoadedOverlay {
  index: number;
  ovl: OvlFile;
}

export interface GameData {
  region: Region;
  discId: string;
  dataBinEntry: DirEntry;
  dataBin: DataBin;
  quests: LoadedQuest[];
  skippedQuests: { path: string; reason: string }[];
  gameSub: LoadedOverlay;
  gameTask: LoadedOverlay;
  /** Town code and data, including the shops' item lists. */
  lobbyTask: LoadedOverlay;
  /**
   * Character creation, including a new hunter's equipment. Null when it
   * can't be read: only the starting equipment and the download bonuses need
   * it, so nothing else fails.
   */
  editTask: LoadedOverlay | null;
  /**
   * Boot and the title screen, and Load Game: only the faster boot needs
   * them, and the download bonuses Load Game, so null (that's all) when they
   * can't be read.
   */
  demoTask?: LoadedOverlay | null;
  contTask?: LoadedOverlay | null;
  /** The title's Options: only taking DATA INSTALL out needs it. */
  optionTask?: LoadedOverlay | null;
  /** The title's Download and Install: only Swap × and ○ needs them. */
  downloadTask?: LoadedOverlay | null;
  installTask?: LoadedOverlay | null;
  /** The arena, which builds its own hunter: only Hide helmet needs it. */
  arcadeTask?: LoadedOverlay | null;
  /** The quest board files (`level*.mib`) that are on the disc and read as boards. */
  boards: BoardFile[];
  /** The decrypted EBOOT. */
  eboot: Buffer;
  /** The disc's PARAM.SFO as it was read. */
  paramSfo?: Buffer;
  /** How EBOOT tables are found: undefined means JP's static addresses. */
  resolver: TableAddressResolver | undefined;
  /**
   * The game's English monster names by emID, as the site has them
   * (mhfu-extract `strings/monster-names.ts`); null or absent where they
   * can't be read (JP), which takes the built-in names.
   */
  monsterNames?: (string | null)[] | null;
  /** Why an EU disc's monster names couldn't be read, for the log. */
  monsterNamesProblem?: string;
}

function indexOf(region: Region, path: string): number {
  for (const [index, name] of loadFileList(region)) if (name === path) return index;
  throw new Error(`No DATA.BIN entry named ${path} for region ${region}`);
}

function readBoards(region: Region, dataBin: DataBin): BoardFile[] {
  const boards: BoardFile[] = [];
  const names = new Map([...loadFileList(region)].map(([index, name]) => [name, index]));
  for (const path of BOARD_PATHS) {
    const index = names.get(path);
    if (index === undefined || index >= dataBin.fileCount) continue;
    const data = dataBin.read(index);
    const records = readBoardRecords(data);
    if (records) boards.push({ index, path, data, records });
  }
  return boards;
}

/** Where an EU or US EBOOT has its table of monster names. */
export const monsterNameIndexes = (region: Region) =>
  region === "us" ? MONSTER_NAME_INDEXES_US : MONSTER_NAME_INDEXES;

/**
 * The EU disc's monster names (mhfu-extract `discMonsterNames`), or why
 * they can't be read: the names only label hints and the spoiler log, so
 * they shouldn't stop a run.
 */
export function readDiscMonsterNames(
  dataBin: Pick<DataBin, "fileCount" | "read">,
  eboot: Buffer,
  indexes = MONSTER_NAME_INDEXES,
  fileIndex = MONSTER_NAME_FILE,
): { names: (string | null)[] | null; problem?: string } {
  const unread = (why: string) => ({
    names: null,
    problem: `${why}; monsters take the built-in names.`,
  });
  if (fileIndex >= dataBin.fileCount) return unread(`DATA.BIN has no file ${fileIndex}`);
  try {
    const names = discMonsterNames(
      new BinaryReader(eboot),
      readMessageFile(dataBin.read(fileIndex)),
      undefined,
      indexes,
    );
    return names ? { names } : unread(`DATA.BIN file ${fileIndex} has no monster names`);
  } catch (error) {
    if (error instanceof MonsterNameError) return unread(error.message);
    throw error;
  }
}

export interface DiscCheck {
  discId: string | null;
  region: Region | null;
  /** MHP2G (JP) or MHFU (EU or US): the discs Whetstone knows. */
  supported: boolean;
  /** Already patched by Whetstone or randomfu. */
  patched: boolean;
}

/**
 * The file the code loader adds to a disc, under every name it has had.
 * Discs from before `WHETSTONE_DISC_ID` keep their retail ID, so this is
 * what tells them apart.
 */
const LOADER_BLOB_PATHS = [
  BLOB_ISO_PATH,
  "/PSP_GAME/USRDIR/WHTSTN.BIN",
  "/PSP_GAME/USRDIR/RANDOMFU.BIN",
];

/** The largest PARAM.SFO and EBOOT.BIN read: the discs' are 472 bytes and 1.9 MB. */
export const MAX_PARAM_SFO_BYTES = 256 << 10;
export const MAX_EBOOT_BYTES = 16 << 20;

/** The file at `path`; throws, reading none of it, when its record says it's over `max` bytes. */
function readAtMost(iso: Iso9660Reader, path: string, max: number): Buffer {
  const { size } = iso.stat(path);
  if (size > max) throw new Error(`${path} is too large: ${size} bytes, over ${max}`);
  return iso.readFile(path);
}

const readParamSfo = (iso: Iso9660Reader) =>
  readAtMost(iso, "/PSP_GAME/PARAM.SFO", MAX_PARAM_SFO_BYTES);

function hasFile(iso: Iso9660Reader, path: string): boolean {
  try {
    iso.stat(path);
    return true;
  } catch {
    return false;
  }
}

/** Whether the EBOOT, all of it on the disc, is encrypted, from its first four bytes alone. */
function isEncryptedEboot(iso: Iso9660Reader): boolean {
  const { isDirectory, lba, size } = iso.stat(EBOOT_PATH);
  // The reader only reads whole files, and an EBOOT is a slow read on a phone.
  const source = iso["source"];
  const start = lba * 2048;
  // One that's too large or past the disc's end is left to the whole read, which says so.
  if (isDirectory || size < 4 || size > MAX_EBOOT_BYTES || start + size > source.totalBytes) {
    return false;
  }
  return source.read(start, 4).toString("latin1") === "~PSP";
}

/**
 * Whether the EBOOT names a Whetstone save folder (`save-folder.ts`), which
 * catches a patched disc with its retail ID and no loader file. A retail
 * EBOOT is encrypted, and FUComplete's has no such name.
 */
function hasWhetstoneSaveFolder(iso: Iso9660Reader): boolean {
  if (!hasFile(iso, EBOOT_PATH)) return false;
  if (isEncryptedEboot(iso)) return false;
  const eboot = readAtMost(iso, EBOOT_PATH, MAX_EBOOT_BYTES);
  // The folder in one piece is how discs up to 2026.12.22 have it.
  return eboot.includes("WHSTONE_") || eboot.includes("WHSTONE\0_");
}

/** Which game a disc is, from its PARAM.SFO, and whether Whetstone supports it. */
export function checkDisc(iso: Iso9660Reader): DiscCheck {
  const sfo = readParamSfo(iso);
  const detected = detectRegion(parseSfo(sfo));
  const { discId } = detected;
  // A Whetstone disc's ID is the same for every region; its PARAM.SFO keeps the region.
  const region = discId === WHETSTONE_DISC_ID ? whetstoneRegion(sfo) : detected.region;
  const patched =
    discId === WHETSTONE_DISC_ID ||
    LOADER_BLOB_PATHS.some((path) => hasFile(iso, path)) ||
    hasWhetstoneSaveFolder(iso);
  return { region, discId, supported: region !== null, patched };
}

export async function loadGame(source: RandomAccessSource, iso: Iso9660Reader): Promise<GameData> {
  const { region, discId, supported } = checkDisc(iso);
  if (!supported || !region || !discId) {
    throw new Error(`Unsupported disc (DISC_ID "${discId ?? "?"}"): expected MHFU or MHP2G`);
  }

  const dataBinEntry = iso.stat(DATA_BIN_PATH);
  const base = dataBinEntry.lba * 2048;
  const dataBin = new DataBin(
    (offset, length) => source.read(base + offset, length),
    dataBinEntry.size,
    region,
  );

  const quests: LoadedQuest[] = [];
  const skippedQuests: { path: string; reason: string }[] = [];
  for (const ref of listQuestFiles(region)) {
    try {
      const file = openQuestFile(dataBin.read(ref.index), region);
      quests.push({ index: ref.index, path: ref.path, file, parsed: parseQuest(file.payload) });
    } catch (error) {
      skippedQuests.push({ path: ref.path, reason: String(error) });
    }
  }

  const overlay = (path: string): LoadedOverlay => {
    const index = indexOf(region, path);
    return { index, ovl: parseOvl(dataBin.read(index)) };
  };
  const optionalOverlay = (path: string): LoadedOverlay | null => {
    try {
      return overlay(path);
    } catch {
      return null;
    }
  };

  const eboot = await decryptEboot(readAtMost(iso, EBOOT_PATH, MAX_EBOOT_BYTES));
  let resolver: TableAddressResolver | undefined;
  if (region !== "jp") {
    const found = MHP2G_PROFILE.resolverForRegion(region);
    if (!found) throw new Error(`No EBOOT table addresses for region ${region} yet`);
    // Signatures are found in the unedited EBOOT: shuffles that run first
    // (weapons, armor) change the tables later ones (recipes) look up.
    resolver = new PinnedResolver(found, Buffer.from(eboot));
  }

  const monsterNames =
    region === "jp" ? null : readDiscMonsterNames(dataBin, eboot, monsterNameIndexes(region));
  return {
    region,
    discId,
    dataBinEntry,
    dataBin,
    quests,
    skippedQuests,
    gameSub: overlay(GAME_SUB_PATH),
    gameTask: overlay(GAME_TASK_PATH),
    lobbyTask: overlay(LOBBY_TASK_PATH),
    editTask: optionalOverlay(EDIT_TASK_PATH),
    demoTask: optionalOverlay(DEMO_TASK_PATH),
    contTask: optionalOverlay(CONT_TASK_PATH),
    optionTask: optionalOverlay(OPTION_TASK_PATH),
    downloadTask: optionalOverlay(DOWNLOAD_TASK_PATH),
    installTask: optionalOverlay(INSTALL_TASK_PATH),
    arcadeTask: optionalOverlay(ARCADE_TASK_PATH),
    boards: readBoards(region, dataBin),
    eboot,
    paramSfo: readParamSfo(iso),
    resolver,
    monsterNames: monsterNames?.names ?? null,
    ...(monsterNames?.problem && { monsterNamesProblem: monsterNames.problem }),
  };
}

/** Every `emNN.ovl` (a monster family's code and data) by emID, plaintext. */
export function loadEmOverlays(
  game: Pick<GameData, "region" | "dataBin">,
): Map<number, LoadedOverlay> {
  const out = new Map<number, LoadedOverlay>();
  for (const [index, name] of loadFileList(game.region)) {
    const m = /^overlay\/em(\d+)\.ovl$/.exec(name);
    if (!m || index >= game.dataBin.fileCount) continue;
    out.set(Number(m[1]), { index, ovl: parseOvl(game.dataBin.read(index)) });
  }
  return out;
}
