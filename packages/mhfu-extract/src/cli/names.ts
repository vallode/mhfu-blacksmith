/**
 * `names` subcommand: writes `src/strings/names-en.json` from an `unpack`ed
 * EU disc and `data/`'s English strings (`strings/build-names.ts`).
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { readStringsDoc } from "game-data";
import { BinaryReader } from "../binary/reader.js";
import { buildNames, serializeNames } from "../strings/build-names.js";
import { discMonsterNames, MONSTER_NAME_FILE } from "../strings/monster-names.js";
import { NAMES_PATH, type NameTables } from "../strings/names.js";
import { loadMessageFile } from "./extract.js";
import { assertMhfuUnpack, type UnpackManifest } from "./unpack.js";

export interface NamesOptions {
  unpacked: string;
  data: string;
  /** Defaults to the committed file. */
  out?: string;
}

export async function runNames(options: NamesOptions): Promise<NameTables> {
  const manifest: UnpackManifest = JSON.parse(
    await readFile(path.join(options.unpacked, "manifest.json"), "utf-8"),
  );
  // An EU MHF2 unpack would otherwise pass, and its names overwrite MHFU's.
  assertMhfuUnpack(manifest, options.unpacked);
  if (manifest.region !== "eu")
    throw new Error(`names are read from an EU disc, not a "${manifest.region}" one`);
  const messages = await loadMessageFile(options.unpacked, manifest.region, MONSTER_NAME_FILE);
  const eboot = new BinaryReader(await readFile(path.join(options.unpacked, "eboot.bin")));
  const monsters = discMonsterNames(eboot, messages.tables);
  if (!messages.tables || !monsters) throw new Error(`${messages.rel} has no name tables`);
  const names = buildNames(messages.tables, monsters, readStringsDoc(options.data));
  await writeFile(options.out ?? NAMES_PATH, serializeNames(names), "utf-8");
  return names;
}
