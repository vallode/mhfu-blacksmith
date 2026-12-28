/** Gets a build ready to hunt on: its disc, and a savestate in the village. */
import {
  closeSync,
  cpSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import { buildDisc } from "./disc.js";
import type { Base } from "./hunt.js";
import { GAME, SAVE_FOLDER, SAVE_FROM } from "./layout.js";
import { locked } from "./locks.js";
import { Player } from "./player.js";
import { Psp, PspHung } from "./psp.js";
import { symbolsFor } from "./symbols.js";

/**
 * JP's game plays another disc's save here, as nobody's own is there to copy.
 * Each game salts the hash in its saves with a text of its own, in the EBOOT's
 * data: the disc hunts play gets the others'. It also gives the PSP a key,
 * which a save has only in its first 16 bytes, under an XOR: `KEYS` turns one
 * into the other (apps/blacksmith/public/javascript/save-cipher.js has both).
 */
const BORROWED = GAME === "jp" && path.basename(SAVE_FROM) !== SAVE_FOLDER;
const JP_SALT = "S)R?Bf8xW3#5h9lGU8wR";
const OTHERS_SALT = "3Nc94Hq1zOLh8d62Sb69";
const KEYS = Buffer.from("8700d30000c60090c00a8e3008ffa0b9", "hex");

function borrow({ iso, save }: Base): void {
  const file = path.join(save, "MHP2NDG.BIN");
  const data = readFileSync(file);
  KEYS.forEach((x, k) => (data[k]! ^= x));
  writeFileSync(file, data);

  const disc = openSync(iso, "r+");
  const piece = Buffer.alloc(1 << 24);
  let salts = 0;
  for (let at = 0; readSync(disc, piece, 0, piece.length, at); at += piece.length - 64) {
    const found = piece.indexOf(JP_SALT);
    if (found >= 0) salts += writeSync(disc, OTHERS_SALT, at + found) && 1;
  }
  closeSync(disc);
  if (!salts) throw new Error("This JP disc hasn't its saves' salt.");
}

/** Builds into `dir` (about 0.9 GB); a folder already prepared is used as it is. */
export async function prepare(dir: string, whetstone?: string): Promise<Base> {
  const base: Base = {
    iso: path.join(dir, "whetstone.iso"),
    state: path.join(dir, "village.ppst"),
    save: path.join(dir, SAVE_FOLDER),
  };
  if (existsSync(base.state)) return base;
  await locked(path.join(dir, "making.lock"), `Waiting: another hunt is making ${dir}.`, () =>
    // Made meanwhile, by whoever had the lock?
    existsSync(base.state) ? undefined : make(dir, base, whetstone),
  );
  return base;
}

/** Its savestate gets its name last: a folder that has it is whole, even if this is killed. */
async function make(dir: string, base: Base, whetstone?: string): Promise<void> {
  const state = path.join(dir, "village.unfinished.ppst");
  await buildDisc(base.iso, whetstone);
  cpSync(SAVE_FROM, base.save, { recursive: true });
  if (BORROWED) borrow(base);
  try {
    await toVillage({ ...base, state }, path.join(dir, "boot"));
  } catch (error) {
    // PPSSPP now and then stops answering as a disc boots, then boots it the next time.
    if (!(error instanceof PspHung)) throw error;
    await toVillage({ ...base, state }, path.join(dir, "boot"));
  }
  await symbolsFor(dir, base.iso, whetstone ?? path.resolve(import.meta.dirname, "../.."));
  renameSync(state, base.state);
}

/** Boots the disc into the village and saves the base's state there. */
async function toVillage(base: Base, boot: string): Promise<void> {
  rmSync(boot, { recursive: true, force: true });
  cpSync(base.save, path.join(boot, "memstick/PSP/SAVEDATA", SAVE_FOLDER), {
    recursive: true,
  });
  const psp = await Psp.launch({ iso: base.iso, dir: boot });
  try {
    const player = await Player.start(psp, {
      seed: 0,
      seconds: 120,
      checks: [],
      record: () => {},
    });
    while (player.world.place !== "town") await player.wait(0.5);
    // The village fades in, then a new build's welcome window opens.
    await player.wait(12);
    await player.press("cross", 3);
    await psp.saveState(base.state);
  } finally {
    await psp.close();
  }
  rmSync(boot, { recursive: true });
}
