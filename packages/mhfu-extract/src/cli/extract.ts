/**
 * `extract` subcommand — reads an `unpack`-produced directory and writes
 * the full `data/*.json`-shaped output plus an `EXTRACTION.json` provenance
 * manifest. See README's "Usage" section.
 */
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withDiscItemNames, type EmittedItem } from "../emit/items.js";
import { emitSkills } from "../emit/skills.js";
import { equipmentNames, ITEM_NAME_TABLE, SKILL_NAME_TABLE } from "../strings/skill-item-names.js";
import { readSkillTable, SkillTableError } from "../tables/skills.js";
import { BinaryReader } from "../binary/reader.js";
import type { Region } from "../container/sfo.js";
import { emitAll, writeEmitOutput, type EmitOutput } from "../emit/index.js";
import { emitCombinations } from "../emit/combinations.js";
import { emitMonsters } from "../emit/monsters.js";
import { emitGathering, type GatheringQuestInput } from "../emit/gathering.js";
import { loadMapLayouts, readMapGeometry } from "../tables/map-layout.js";
import { emitQuestsFile, type MultiplierLookup } from "../emit/quests.js";
import { loadFishingTables, readFishTables, type FishTables } from "../quests/fishing.js";
import { emitShops } from "../emit/shops.js";
import { emitVeggieTrades } from "../emit/veggie-trades.js";
import { emitMotionValues } from "../emit/motion-values.js";
import { emitGunlanceShells } from "../emit/shells.js";
import { emitShots } from "../emit/shots.js";
import { weaponMoves } from "../overlay/weapon-moves.js";
import { emitFarm } from "../emit/farm.js";
import { emitGifts } from "../emit/gifts.js";
import { emitKitchen } from "../emit/kitchen.js";
import { dumpQuestRaw, type QuestRawEntry } from "../emit/quests-raw.js";
import { dumpGunnerRaw } from "../emit/gunner-raw.js";
import { dumpSharpnessRaw } from "../emit/sharpness-raw.js";
import { dumpWeaponsRaw } from "../emit/weapons-raw.js";
import { dumpArmorRaw } from "../emit/armor-raw.js";
import { writeCollisionRaw } from "./collision-raw.js";
import { writeBreakCodeRaw } from "./break-code-raw.js";
import {
  committedMelodyCombos,
  dumpMelodyRaw,
  hornNotesFromCommitted,
} from "../emit/melody-raw.js";
import { MHP2G_EMIT_TABLES, MHP2G_PROFILE } from "../games/mhp2g.js";
import { parseOvl } from "../container/ovl.js";
import { isElf } from "../container/eboot.js";
import { MONSTER_OVERLAY } from "../overlay/monsters.js";
import { isPac, readPac } from "../models/pac.js";
import { bodyMotionSlots } from "../models/rig.js";
import { ebootImage, ovlImage } from "../monsters/attacks.js";
import { findEffectsForMonsters, type SiteEffects } from "../monsters/effects.js";
import { findItemEffects, type ItemEffects } from "../monsters/item-effects.js";
import {
  loadEmOverlays,
  loadMonsterOverlays,
  OVERLAY_DIR,
  type MonsterOverlays,
} from "../monsters/overlays.js";
import { multiplierRow } from "../monsters/multipliers.js";
import { readMonsterTables } from "../monsters/read.js";
import { SPECIES_SCALED } from "../monsters/species-scales.js";
import { huntedSlots } from "../monsters/coverage.js";
import { readSizeTables, type SizeTables } from "../monsters/sizes.js";
import {
  BESTIARY_MESSAGE_TABLE,
  BestiaryError,
  readBestiary,
  type BestiaryEntry,
} from "../monsters/bestiary.js";
import { loadFileList } from "../container/filelist.js";
import { readMessageFile, type MessageTable } from "../strings/messages.js";
import {
  AWARD_TEXT_FILES,
  AwardTextError,
  readAwardText,
  type AwardLanguage,
  type AwardText,
} from "../strings/awards.js";
import {
  discMonsterNames,
  MONSTER_NAME_FILE,
  MONSTER_NAME_OVERLAY,
  MONSTER_NAME_TABLE,
} from "../strings/monster-names.js";
import { useMonsterNames } from "../strings/names.js";
import { listQuestFiles } from "../quests/discovery.js";
import { decryptQuest, isQuestMagic, QuestCipherError } from "../quests/mib.js";
import { parseQuest, type ParsedQuest } from "../quests/parser.js";
import { readDlcQuests, readJapanOnlyQuests } from "../quests/dlc.js";
import { findShops, ITEM_COUNT } from "../shops/shops.js";
import {
  JP_BASE_ADDRESS,
  verifyOffsets,
  type OffsetVerificationResult,
} from "../tables/offsets.js";
import { readCombinations } from "../tables/combinations.js";
import { readVeggieTrades } from "../tables/veggie-trades.js";
import {
  MotionTableError,
  readHitzoneWeights,
  readMotionTable,
  type HitzoneWeightTables,
  type MotionTable,
} from "../tables/motion-values.js";
import { readShots, type ShotTables } from "../tables/shots.js";
import { readShells, type ShellTables } from "../tables/shells.js";
import { FARM_STAGE_ID, readFarmTables, readFishCaster } from "../tables/farm.js";
import { checkComradeTickets, readGifts, readMhf2Items } from "../tables/gifts.js";
import { readKitchenTables } from "../tables/kitchen.js";
import {
  KITCHEN_TEXT_FILES,
  KitchenTextError,
  readKitchenText,
  type KitchenLanguage,
  type KitchenText,
} from "../strings/kitchen.js";
import {
  verifyResolverCoverage,
  type ResolverCoverageResult,
  type TableAddressResolver,
} from "../tables/resolver.js";
import { assertMhfuUnpack, type UnpackManifest } from "./unpack.js";

export interface ExtractOptions {
  unpacked: string;
  out: string;
  /** Also write numbers-only table dumps to `<out>/raw/` (see emit/sharpness-raw.ts, emit/weapons-raw.ts, emit/gunner-raw.ts, emit/armor-raw.ts, emit/quests-raw.ts), `raw/monsters.json` (the decoded monster tables) and the hitbox candidates in `raw/collision.json`, `raw/emmodel.json` and `raw/emmodel/` (emit/collision-raw.ts), and the break reward code references in `raw/break-code.json` with the overlays in `raw/overlays/` (emit/break-code-raw.ts). */
  raw?: boolean;
  /**
   * The downloadable quests (src/quests/dlc.ts): a CWCheat file or a
   * directory of `.mib` files. Without it, no Event or Challenge Quests are
   * emitted, and `build-data` leaves theirs in `data/` as they are.
   */
  dlc?: string;
}

export interface SkippedQuest {
  path: string;
  reason: string;
}

export interface ExtractionManifest {
  region: Region;
  discId: string;
  isoPath: string;
  toolVersion: string;
  extractedAt: string;
  offsetChecks: OffsetVerificationResult["checks"];
  questsParsed: number;
  questsSkipped: SkippedQuest[];
}

/**
 * Reads every real quest file straight off an unpacked directory's
 * `data-bin/mission_jpn/*.mib` tree (already DataCipher-decrypted by
 * `unpack`) and applies the second QuestCipher layer + struct parsing —
 * the same logic as `quests/discovery.ts`'s `readAllQuests`, but reading
 * files individually from disk instead of requiring the full in-memory
 * `DataBinFile[]` (extract doesn't need the other ~6000 non-quest entries).
 *
 * The paths come from the region's own file list, the same names `unpack`
 * wrote (an EU unpack made before region-aware naming is rejected by
 * `assertMhfuUnpack` first: its `mission_jpn/` names were off by 32).
 */
export async function readQuestsFromUnpackedDir(
  unpackedDir: string,
  region: Region,
): Promise<{
  quests: ParsedQuest[];
  skipped: SkippedQuest[];
  raw: QuestRawEntry[];
  payloads: GatheringQuestInput[];
}> {
  const quests: ParsedQuest[] = [];
  const payloads: GatheringQuestInput[] = [];
  const skipped: SkippedQuest[] = [];
  const raw: QuestRawEntry[] = [];

  for (const ref of listQuestFiles(region)) {
    const filePath = path.join(unpackedDir, "data-bin", ref.path);
    try {
      const file = await readFile(filePath);
      const payload = decryptQuest(file, region);
      if (!isQuestMagic(payload)) {
        skipped.push({ path: ref.path, reason: "decrypted payload is missing the quest magic" });
        continue;
      }
      const parsed = parseQuest(payload);
      quests.push(parsed);
      payloads.push({ parsed, payload });
      raw.push(dumpQuestRaw(ref.path, payload, parsed, file.length));
    } catch (error) {
      const reason = error instanceof QuestCipherError ? error.message : String(error);
      skipped.push({ path: ref.path, reason });
    }
  }
  return { quests, skipped, raw, payloads };
}

/** Written before emitting, so the dump survives an emit error. */
async function writeRawDumps(
  outDir: string,
  reader: BinaryReader,
  resolver?: TableAddressResolver,
): Promise<void> {
  const rawDir = path.join(outDir, "raw");
  await mkdir(rawDir, { recursive: true });
  const dumps = {
    "sharpness.json": dumpSharpnessRaw(reader, resolver),
    "weapons.json": dumpWeaponsRaw(reader, resolver),
    "gunner.json": dumpGunnerRaw(reader, resolver),
    "armor.json": dumpArmorRaw(reader, resolver),
  };
  for (const [file, dump] of Object.entries(dumps)) {
    const rawPath = path.join(rawDir, file);
    await writeFile(rawPath, `${JSON.stringify(dump)}\n`, "utf-8");
    console.log(`Wrote ${rawPath}`);
  }
}

/**
 * A message file (`strings/messages.ts`) by DATA.BIN index, with its path
 * inside `data-bin`; `tables` is null if the unpack doesn't have the file.
 */
export async function loadMessageFile(
  unpacked: string,
  region: Region,
  index: number,
): Promise<{ rel: string; tables: MessageTable[] | null }> {
  const rel = loadFileList(region).get(index) ?? path.join("_unindexed", `${index}.bin`);
  const file = path.join(unpacked, "data-bin", rel);
  const found = await access(file).then(
    () => true,
    () => false,
  );
  return { rel, tables: found ? readMessageFile(await readFile(file)) : null };
}

/** The EU disc's English message file 19, which names the monsters and describes them. */
async function loadEnglishMessages(
  unpacked: string,
  region: Region,
): Promise<{ rel: string; tables: MessageTable[] | null }> {
  return loadMessageFile(unpacked, region, MONSTER_NAME_FILE);
}

/**
 * The awards' text in one EU language (`strings/awards.ts`), or null with a
 * warning if its files aren't there or don't hold it.
 */
export async function loadAwardText(
  unpacked: string,
  region: Region,
  language: AwardLanguage,
): Promise<AwardText[] | null> {
  const files = AWARD_TEXT_FILES[language];
  const names = await loadMessageFile(unpacked, region, files.names);
  const descriptions = await loadMessageFile(unpacked, region, files.descriptions);
  try {
    return readAwardText(names.tables, descriptions.tables, language);
  } catch (error) {
    if (!(error instanceof AwardTextError)) throw error;
    console.warn(
      `Warning: no ${language} award text in ${names.rel} and ${descriptions.rel}. ${error.message}`,
    );
    return null;
  }
}

/**
 * The Felyne Kitchen's text in one EU language (`strings/kitchen.ts`), or
 * null with a warning if its files don't hold it. Languages other than
 * English take English's `descriptionEntries`.
 */
export async function loadKitchenText(
  unpacked: string,
  region: Region,
  language: KitchenLanguage,
  descriptionEntries?: (number | null)[],
): Promise<KitchenText | null> {
  const files = KITCHEN_TEXT_FILES[language];
  const skills = await loadMessageFile(unpacked, region, files.skills);
  const text = await loadMessageFile(unpacked, region, files.text);
  try {
    return readKitchenText(skills.tables, text.tables, language, descriptionEntries);
  } catch (error) {
    if (!(error instanceof KitchenTextError)) throw error;
    console.warn(
      `Warning: no ${language} kitchen text in ${skills.rel} and ${text.rel}. ${error.message}`,
    );
    return null;
  }
}

/**
 * Monster names from the disc (`strings/monster-names.ts`), or null with a
 * warning if the message file or its name table isn't there. A disc whose
 * EBOOT table doesn't read, or an overlay entry that no longer fits it,
 * stops the extract.
 */
function loadMonsterNames(
  messages: { rel: string; tables: MessageTable[] | null },
  eboot: BinaryReader,
): (string | null)[] | null {
  const names = discMonsterNames(eboot, messages.tables);
  if (!names)
    console.warn(
      `Warning: ${messages.rel} is missing or has no table ${MONSTER_NAME_TABLE}; no monster names.`,
    );
  return names;
}

/** The monster list and its descriptions (`monsters/bestiary.ts`), or null with a warning. */
function loadBestiary(
  messages: { rel: string; tables: MessageTable[] | null },
  eboot: BinaryReader,
): BestiaryEntry[] | null {
  const table = messages.tables?.[BESTIARY_MESSAGE_TABLE];
  try {
    if (!table) throw new BestiaryError(`${messages.rel} has no table ${BESTIARY_MESSAGE_TABLE}`);
    const entries = readBestiary(eboot, JP_BASE_ADDRESS, table);
    console.log(`Monster list: ${entries.length} descriptions.`);
    return entries;
  } catch (error) {
    if (!(error instanceof BestiaryError)) throw error;
    console.warn(`Warning: no monster descriptions. ${error.message}`);
    return null;
  }
}

/** The motion slots each monster's own motion bank (emmodel/emNN.pac) has, by emID. */
async function loadMotionSlots(
  unpacked: string,
  ids: readonly number[],
): Promise<Map<number, Set<number>>> {
  const out = new Map<number, Set<number>>();
  for (const id of ids) {
    const file = path.join(unpacked, "data-bin", "emmodel", `em${String(id).padStart(2, "0")}.pac`);
    let buf: Buffer;
    try {
      buf = await readFile(file);
    } catch {
      continue;
    }
    if (!isPac(buf)) continue;
    try {
      const slots = bodyMotionSlots(readPac(buf));
      if (slots) out.set(id, new Set(slots));
    } catch {
      // A bank that doesn't parse: its spawns aren't checked against it.
    }
  }
  return out;
}

/**
 * Each monster's roars, wind and tremors (`monsters/effects.ts`), found by
 * running its code: EU only, as the addresses are the EU disc's.
 */
async function loadMonsterEffects(
  unpacked: string,
  region: Region,
  eboot: Buffer,
  overlays: MonsterOverlays,
): Promise<Map<number, SiteEffects> | null> {
  if (region !== "eu") {
    console.warn(`Warning: region "${region}" has no roar, wind or tremor data.`);
    return null;
  }
  if (!isElf(eboot)) {
    console.warn("Warning: eboot.bin isn't decrypted, so monsters get no roar, wind or tremor.");
    return null;
  }
  const image = [...ebootImage(eboot), ovlImage(overlays.gameTask), ovlImage(overlays.gameSub)];
  const emOverlays = new Map(
    [...(await loadEmOverlays(unpacked))].map(([id, ovl]) => [id, ovlImage(ovl)]),
  );
  const ids = MONSTER_OVERLAY.map((m) => m.id);
  // The same note (a shared helper not followed) comes up for most monsters: once each.
  const notes = new Map<string, number[]>();
  const effects = findEffectsForMonsters(
    image,
    emOverlays,
    ids,
    await loadMotionSlots(unpacked, ids),
    (id, reason) => console.warn(`Warning: no roar, wind or tremor for emID ${id}: ${reason}`),
    (id, note) => notes.set(note, [...(notes.get(note) ?? []), id]),
  );
  for (const [note, of] of notes)
    console.warn(
      `Warning: roar, wind or tremor may be incomplete for ${of.length > 8 ? `${of.length} monsters` : `emID ${of.join(", ")}`}: ${note}`,
    );
  const count = [...effects.values()].filter((e) => Object.keys(e).length).length;
  console.log(`Roars, wind and tremors: ${count} of ${ids.length} monsters have some.`);
  return effects;
}

/**
 * What Pitfall Traps, Shock Traps, Flash Bombs, Sonic Bombs and meat do to each monster
 * (`monsters/item-effects.ts`): EU only, as the addresses are the EU disc's.
 * `chunks` is the address of the monster chunk array.
 */
async function loadMonsterItemEffects(
  unpacked: string,
  region: Region,
  eboot: Buffer,
  overlays: MonsterOverlays,
  chunks: number,
): Promise<Map<number, ItemEffects> | null> {
  if (region !== "eu") {
    console.warn(`Warning: region "${region}" has no trap, bomb or meat data.`);
    return null;
  }
  if (!isElf(eboot)) {
    console.warn("Warning: eboot.bin isn't decrypted, so monsters get no trap, bomb or meat data.");
    return null;
  }
  const image = [...ebootImage(eboot), ovlImage(overlays.gameTask), ovlImage(overlays.gameSub)];
  const emOverlays = new Map(
    [...(await loadEmOverlays(unpacked))].map(([id, ovl]) => [id, ovlImage(ovl)]),
  );
  const effects = findItemEffects(
    image,
    emOverlays,
    chunks,
    MONSTER_OVERLAY.map((m) => m.id),
    (id, reason) => console.warn(`Warning: item effects of emID ${id}: ${reason}`),
  );
  console.log(`Traps, bombs and meat: read for ${effects.size} monsters.`);
  return effects;
}

export async function runExtract(options: ExtractOptions): Promise<ExtractionManifest> {
  const manifestPath = path.join(options.unpacked, "manifest.json");
  const manifest: UnpackManifest = JSON.parse(await readFile(manifestPath, "utf-8"));
  assertMhfuUnpack(manifest, options.unpacked);
  if (manifest.eboot === false) {
    throw new Error(
      `${options.unpacked} was unpacked with --skip-eboot, so it has no eboot.bin; rerun unpack with pspdecrypt on PATH or --eboot <path>.`,
    );
  }

  console.log("Reading EBOOT.BIN...");
  const ebootBuf = await readFile(path.join(options.unpacked, "eboot.bin"));
  const reader = new BinaryReader(ebootBuf);

  // Only the EU disc's English text is known: its monster names and
  // descriptions. Names go in before anything is emitted, so every file
  // names monsters alike; elsewhere they are the built-in ones.
  const messages =
    manifest.region === "eu" ? await loadEnglishMessages(options.unpacked, manifest.region) : null;
  const monsterNames = messages ? loadMonsterNames(messages, reader) : null;
  useMonsterNames(monsterNames);
  if (monsterNames)
    console.log(
      `Monster names: ${monsterNames.filter((n) => n !== null).length - MONSTER_NAME_OVERLAY.length} from the disc, ${MONSTER_NAME_OVERLAY.length} from overlay/monster-names.json.`,
    );
  else console.warn(`Warning: region "${manifest.region}" takes the built-in monster names.`);

  // JP keeps its original, unchanged fast path: static addresses +
  // JP-specific structural self-checks (verifyOffsets(), offsets.ts).
  // Every other region MHP2G_PROFILE knows about goes through its
  // TableAddressResolver instead — see README's "Region support" section
  // for exactly which tables that covers per region. A region the profile
  // has no resolver for at all (e.g. "us" — no disc to derive one from)
  // fails fast here rather than emitting partial/garbage equipment data.
  // Loaded first: hunting horn melodies are in game_task.ovl.
  const overlays = await loadMonsterOverlays(options.unpacked);

  let offsetResult: OffsetVerificationResult | ResolverCoverageResult;
  let output: EmitOutput;
  let resolver: TableAddressResolver | undefined;
  if (manifest.region === "jp") {
    offsetResult = verifyOffsets(reader);
    if (!offsetResult.ok) {
      const failed = offsetResult.checks
        .filter((c) => !c.ok)
        .map((c) => `  - ${c.name}: ${c.detail}`);
      throw new Error(
        `EBOOT offset verification failed — this EBOOT doesn't look like a real JP MHP2G dump:\n${failed.join("\n")}`,
      );
    }
    console.log(`Offset verification passed (${offsetResult.checks.length} checks).`);
    if (options.raw) await writeRawDumps(options.out, reader);
    output = emitAll(reader, undefined, overlays.gameTask.reader);
  } else {
    // The US disc's tables resolve, but its text, farm, size and award tables
    // aren't read: refuse it rather than write a partial data/.
    if (manifest.region === "us")
      throw new Error(`extract doesn't support the US disc yet: only JP and EU are extracted.`);
    resolver = MHP2G_PROFILE.resolverForRegion(manifest.region) ?? undefined;
    if (!resolver) {
      throw new Error(
        `extract has no table address resolver for region "${manifest.region}" yet — see README's "Region support" section.`,
      );
    }
    offsetResult = verifyResolverCoverage(resolver, MHP2G_EMIT_TABLES, ebootBuf);
    if (!offsetResult.ok) {
      const failed = offsetResult.checks
        .filter((c) => !c.ok)
        .map((c) => `  - ${c.name}: ${c.detail}`);
      throw new Error(
        `Table resolution failed for region "${manifest.region}" — this EBOOT doesn't look like a real "${manifest.region}" MHP2G/MHFU dump, or that region's resolver coverage has a gap:\n${failed.join("\n")}`,
      );
    }
    console.log(
      `Table resolution passed (${offsetResult.checks.length} checks) for region "${manifest.region}".`,
    );
    if (options.raw) await writeRawDumps(options.out, reader, resolver);
    output = emitAll(reader, resolver, overlays.gameTask.reader);
  }

  // Item and skill names, and the skill table, from the same message file.
  if (messages) {
    const items = messages.tables?.[ITEM_NAME_TABLE];
    const skills = messages.tables?.[SKILL_NAME_TABLE];
    if (items && skills) {
      const file = output["items.json"] as { items: EmittedItem[] };
      output["items.json"] = { ...file, items: withDiscItemNames(file.items, items) };
      try {
        output["skills.json"] = { skills: emitSkills(readSkillTable(ebootBuf), skills) };
      } catch (error) {
        if (!(error instanceof SkillTableError)) throw error;
        console.warn(`Warning: skipping skills.json. ${error.message}`);
      }
    } else console.warn(`Warning: ${messages.rel} has no item or skill names.`);
    try {
      output["equipment-names.json"] = equipmentNames(messages.tables ?? []);
    } catch (error) {
      console.warn(
        `Warning: skipping equipment-names.json. ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // Found by shape, not address, so this is the same for every region. A
  // disc they can't be found on still gets everything else.
  try {
    const combinations = readCombinations(ebootBuf, JP_BASE_ADDRESS);
    console.log(
      `Combination List at 0x${combinations.offsets.list.toString(16)} (${combinations.recipes.length} combinations), recipes at 0x${combinations.offsets.records.toString(16)}.`,
    );
    output["combinations.json"] = emitCombinations(combinations);
  } catch (error) {
    console.warn(
      `Warning: skipping combinations.json. ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  console.log("Reading and parsing quest files...");
  const { quests, skipped, raw, payloads } = await readQuestsFromUnpackedDir(
    options.unpacked,
    manifest.region,
  );
  console.log(`Parsed ${quests.length} quests, skipped ${skipped.length}.`);
  if (options.dlc) {
    const dlc = readDlcQuests(options.dlc, manifest.region);
    const japanOnly = readJapanOnlyQuests(options.dlc, manifest.region);
    for (const q of [...dlc.quests, ...japanOnly.quests]) {
      quests.push(q.parsed);
      payloads.push({ parsed: q.parsed, payload: q.payload });
      raw.push(dumpQuestRaw(`dlc/${q.source}`, q.payload, q.parsed, q.size));
    }
    for (const s of [...dlc.skipped, ...japanOnly.skipped])
      skipped.push({ path: `dlc/${s.source}`, reason: s.reason });
    console.log(
      `Read ${dlc.quests.length} downloadable quests and ${japanOnly.quests.length} Japan-only ones from ${options.dlc}, skipped ${dlc.skipped.length + japanOnly.skipped.length}.`,
    );
  }
  if (options.raw) {
    const rawPath = path.join(options.out, "raw", "quests.json");
    await mkdir(path.dirname(rawPath), { recursive: true });
    await writeFile(rawPath, `${JSON.stringify(raw)}\n`, "utf-8");
    console.log(`Wrote ${rawPath}`);
  }
  // Read before the quests: their large monsters take stat multipliers from them.
  console.log("Reading monster tables from game_task.ovl and game_sub.ovl...");
  // The EBOOT's species table maps subspecies to their base species' breaks;
  // EU and JP load it at the same address.
  const monsters = readMonsterTables(overlays, { reader, baseAddress: JP_BASE_ADDRESS });
  console.log(
    monsters.locations.breaks === null
      ? "Break table not found; monsters get no breaks."
      : `Break table at 0x${monsters.locations.breaks.toString(16)} (${monsters.breaks!.length} records), species table ${monsters.species ? "found" : "not found"}.`,
  );
  console.log(
    `Monster chunks at 0x${monsters.locations.chunks.offset.toString(16)}, reward tables at 0x${monsters.locations.rewards.carves.pointers.toString(16)} / 0x${monsters.locations.rewards.capBreak.pointers.toString(16)}.`,
  );
  const missingScales = SPECIES_SCALED.filter((id) => !monsters.speciesScales?.has(id));
  if (missingScales.length > 0)
    console.warn(
      `Warning: species scale setup not found for emID ${missingScales.join(", ")}; they take their chunk's base_scale.`,
    );
  const multipliers = monsters.multipliers;
  if (!multipliers)
    console.warn("Warning: quest stat multiplier tables not found; quests get none.");
  const multiplierLookup: MultiplierLookup | undefined = multipliers
    ? (emId, statTable, power) => {
        const chunk = monsters.chunks[emId];
        return chunk ? multiplierRow(multipliers, chunk.multiplierSet, statTable, power) : null;
      }
    : undefined;
  // Only the EU disc's size tables are known; elsewhere there are no sizes or crowns.
  let sizes: SizeTables | null = null;
  if (manifest.region === "eu") {
    try {
      sizes = readSizeTables(reader, JP_BASE_ADDRESS);
      console.log(
        `Size tables: ${sizes.crowns.length} crown entries, ${sizes.fixedSizeQuests.size} fixed-size quests.`,
      );
    } catch (error) {
      console.warn(
        `Warning: no monster sizes or crowns. ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } else {
    console.warn(`Warning: region "${manifest.region}" has no size tables, so no sizes or crowns.`);
  }
  monsters.sizes = sizes;
  monsters.effects = await loadMonsterEffects(
    options.unpacked,
    manifest.region,
    ebootBuf,
    overlays,
  );
  monsters.itemEffects = await loadMonsterItemEffects(
    options.unpacked,
    manifest.region,
    ebootBuf,
    overlays,
    overlays.gameTask.loadBase + monsters.locations.chunks.offset,
  );
  // Only the EU disc's monster list and English descriptions are known.
  monsters.bestiary = messages ? loadBestiary(messages, reader) : null;
  if (monsterNames)
    output["monster-names.json"] = {
      names: Object.fromEntries(
        monsterNames.flatMap((name, id) => (name === null ? [] : [[String(id), name]])),
      ),
    };
  if (!monsters.bestiary)
    console.warn(`Warning: region "${manifest.region}" has no monster descriptions.`);

  // Only EU data gets positions: the JP tables (readMapGeometry) are known, but
  // JP's textures and positions haven't been checked against the site. The
  // geometry still gives every map's stages, which fishing needs even where
  // the map has no texture (the Tower).
  const geometry = manifest.region === "eu" ? readMapGeometry(reader, overlays.gameSub) : undefined;
  const maps = geometry
    ? await loadMapLayouts(options.unpacked, reader, overlays.gameSub)
    : undefined;
  if (!maps) {
    console.warn(`Warning: region "${manifest.region}" has no map tables, so no map positions.`);
  }
  Object.assign(output, emitQuestsFile(quests, multiplierLookup, sizes ?? undefined, maps));

  const fishing = geometry ? await loadFishingTables(options.unpacked, geometry) : undefined;
  const gathering = emitGathering(payloads, maps, fishing);
  for (const { questId, problem } of gathering.problems) {
    console.log(`Quest ${questId}: gathering points skipped (${problem}).`);
  }
  console.log(`Gathering: ${gathering.layouts.length} distinct sets of points.`);
  output["gathering.json"] = { layouts: gathering.layouts };

  console.log("Reading shop stock from lobby_task.ovl...");
  const lobbyTask = parseOvl(
    await readFile(path.join(options.unpacked, OVERLAY_DIR, "lobby_task.ovl")),
  );
  const shops = emitShops(findShops(lobbyTask), reader, resolver);
  console.log(`Shops: ${shops.map((s) => `${s.name} (${s.items.length} items)`).join(", ")}.`);
  output["shops.json"] = { shops };

  const trades = readVeggieTrades(overlays.gameTask);
  if (trades) {
    console.log(
      `Veggie Elder trades at 0x${trades.offset.toString(16)}: ${trades.tables.map((t) => t.length).join(", ")} rows.`,
    );
    output["veggie-trades.json"] = emitVeggieTrades(trades);
  } else {
    console.warn(
      "Warning: the Veggie Elder's trade tables weren't found; skipping veggie-trades.json.",
    );
  }

  // A disc whose code doesn't match skips the file; a bad overlay row fails the run.
  let motionTables: [MotionTable, HitzoneWeightTables, ShotTables, ShellTables] | null = null;
  try {
    motionTables = [
      readMotionTable(overlays.gameTask),
      readHitzoneWeights(overlays.gameTask),
      readShots(overlays.gameTask),
      readShells(overlays.gameTask),
    ];
  } catch (error) {
    if (!(error instanceof MotionTableError)) throw error;
    console.warn(`Warning: ${error.message}; skipping motion-values.json.`);
  }
  if (motionTables) {
    const [motions, weights, shots, shells] = motionTables;
    if (shots.explosionError)
      console.warn(`Warning: ${shots.explosionError}; leaving out Crag and Clust S's shots.`);
    console.log(`Motion values at 0x${motions.offset.toString(16)}: ${motions.rows.length} rows.`);
    output["motion-values.json"] = {
      ...emitMotionValues(motions, weaponMoves(), weights),
      ...emitShots(shots.shots),
      ...emitGunlanceShells(shells),
    };
  }

  // Only the EU disc's farm tables are known; elsewhere there's no farm.json.
  const farm = manifest.region === "eu" ? readFarmTables(reader) : null;
  if (manifest.region !== "eu") {
    console.warn(`Warning: region "${manifest.region}" has no farm tables, so no farm.json.`);
  } else if (farm) {
    console.log(
      `Pokke Farm tables at 0x${farm.offset.toString(16)}: ${farm.tables.length} points.`,
    );
    let pier: FishTables | null = null;
    try {
      const stage = parseOvl(
        await readFile(
          path.join(
            options.unpacked,
            OVERLAY_DIR,
            `stage${String(FARM_STAGE_ID).padStart(3, "0")}.ovl`,
          ),
        ),
      );
      pier = readFishTables(stage);
    } catch (error) {
      console.warn(
        `Warning: the Fishing Pier's tables weren't read: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const caster = readFishCaster(overlays.gameSub.reader);
    if (!caster) console.warn("Warning: the Casting Machine's rewards weren't found.");
    output["farm.json"] = emitFarm(farm, { pier, caster });
  } else {
    console.warn("Warning: Pokke Farm's gathering tables weren't found; skipping farm.json.");
  }

  // The awards' names and descriptions, from the EU disc's message files.
  const awards =
    manifest.region === "eu" ? await loadAwardText(options.unpacked, manifest.region, "en") : null;
  if (manifest.region !== "eu") {
    console.warn(`Warning: region "${manifest.region}" has no award text, so no awards.json.`);
  } else if (awards) {
    console.log(`Guild Card awards: ${awards.length} names and descriptions.`);
    output["awards.json"] = { awards };
  }

  // The Felyne Kitchen: tables from game_sub.ovl, text from the EU message files.
  if (manifest.region !== "eu") {
    console.warn(`Warning: region "${manifest.region}" has no kitchen text, so no kitchen.json.`);
  } else {
    const kitchen = readKitchenTables(overlays.gameSub.reader);
    const text = await loadKitchenText(options.unpacked, manifest.region, "en");
    if (!kitchen) console.warn("Warning: the Felyne Kitchen's tables weren't found.");
    if (kitchen && text) {
      console.log(
        `Felyne Kitchen tables at 0x${kitchen.offset.toString(16)}: ${kitchen.categories.length} ingredients, ${text.skills.length} skills.`,
      );
      output["kitchen.json"] = emitKitchen(kitchen, text);
    } else {
      console.warn("Warning: skipping kitchen.json.");
    }
  }

  // Gifts, Comrade Tickets and the Freedom 2 transfer, all read from EU code.
  if (manifest.region !== "eu") {
    console.warn(`Warning: region "${manifest.region}" has no known gift code, so no gifts.json.`);
  } else {
    const editTask = parseOvl(
      await readFile(path.join(options.unpacked, OVERLAY_DIR, "edit_task.ovl")),
    );
    const gifts = readGifts(lobbyTask, overlays.gameSub);
    const mhf2Items = readMhf2Items(editTask, ITEM_COUNT);
    const comrades = checkComradeTickets(lobbyTask, (vaddr) => reader.u32(vaddr - JP_BASE_ADDRESS));
    if (gifts.length > 0 && mhf2Items && comrades) {
      console.log(
        `Gifts: ${gifts.length}; items carried over from Freedom 2: ${mhf2Items.filter((id) => id > 0).length}.`,
      );
      output["gifts.json"] = emitGifts(gifts, mhf2Items);
    } else {
      console.warn("Warning: the gift code wasn't as expected; skipping gifts.json.");
    }
  }

  if (options.raw) {
    const rawPath = path.join(options.out, "raw", "monsters.json");
    await mkdir(path.dirname(rawPath), { recursive: true });
    // Maps (the size tables' fixed-size quests) would serialize as `{}`.
    const json = JSON.stringify(monsters, (_, v: unknown) =>
      v instanceof Map ? Object.fromEntries(v) : v,
    );
    await writeFile(rawPath, `${json}\n`, "utf-8");
    console.log(`Wrote ${rawPath}`);

    // Hunting horn note-set/melody table candidates (#14): searched in the
    // EBOOT and both overlays against the committed horn notes.
    console.log("Searching for hunting horn note-set tables...");
    const melodyRaw = dumpMelodyRaw(
      [
        { name: "eboot.bin", reader },
        { name: "game_task.ovl", reader: overlays.gameTask.reader },
        { name: "game_sub.ovl", reader: overlays.gameSub.reader },
      ],
      hornNotesFromCommitted(reader, resolver),
      committedMelodyCombos(),
    );
    const melodyPath = path.join(options.out, "raw", "melodies.json");
    await writeFile(melodyPath, `${JSON.stringify(melodyRaw)}\n`, "utf-8");
    console.log(`Wrote ${melodyPath} (${melodyRaw.hits.length} candidate table(s)).`);

    // Monster hitbox candidates: CollisionPTR targets and the model packages' unknown entries.
    await writeCollisionRaw(
      options.unpacked,
      options.out,
      overlays,
      monsters.locations.chunks.offset,
    );
    // Breakable parts: code that reads the break reward tables, and the overlays.
    await writeBreakCodeRaw(
      options.unpacked,
      options.out,
      ebootBuf,
      overlays,
      monsters.locations.rewards,
      monsters.capBreak.length,
    );
  }
  monsters.hunted = huntedSlots(quests);
  Object.assign(output, emitMonsters(monsters));

  await writeEmitOutput(options.out, output);

  const pkgPath = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "package.json",
  );
  const pkg: { version: string } = JSON.parse(await readFile(pkgPath, "utf-8"));

  const extractionManifest: ExtractionManifest = {
    region: manifest.region,
    discId: manifest.discId,
    isoPath: manifest.isoPath,
    toolVersion: pkg.version,
    extractedAt: new Date().toISOString(),
    offsetChecks: offsetResult.checks,
    questsParsed: quests.length,
    questsSkipped: skipped,
  };
  const extractionManifestPath = path.join(options.out, "EXTRACTION.json");
  await writeFile(
    extractionManifestPath,
    `${JSON.stringify(extractionManifest, null, 2)}\n`,
    "utf-8",
  );

  console.log(`Wrote ${Object.keys(output).length} data file(s) + ${extractionManifestPath}`);
  return extractionManifest;
}
