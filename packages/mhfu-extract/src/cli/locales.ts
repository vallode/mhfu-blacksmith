/**
 * `locales` subcommand: writes `data/mhfu/locales/<code>.json` for every
 * language found on an `unpack`ed disc. See README, "Localized text".
 *
 * - Quest board text from every `LangPTRs` slot (locales/quests.ts): German,
 *   French, Spanish and Italian on the EU disc, Japanese on the JP disc.
 * - Award names and descriptions from the EU disc's message files
 *   (strings/awards.ts), where they differ from English.
 * - The Felyne Kitchen's text from the same files (strings/kitchen.ts):
 *   skills, their article-book descriptions, ingredients, categories, taste
 *   lines and chef names, where they differ from English.
 * - Item, equipment, decoration and skill names from the same files, where
 *   they differ from English (strings/translations.ts).
 *
 * Existing files are merged: sections this run didn't produce are kept.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { gameDataDir } from "game-data";
import { GAME } from "../game.js";
import {
  loadLocaleSchema,
  LOCALE_CODES,
  mergeLocale,
  serializeLocale,
  sourceLabel,
  validateLocale,
  type LocaleCode,
  type KitchenLocale,
  type LocaleFile,
  type ProducedLocale,
} from "../locales/file.js";
import { loadSiteKeys, nameSections } from "../locales/names.js";
import { readDlcQuests } from "../quests/dlc.js";
import {
  EU_SLOT_LOCALES,
  parseSlotMap,
  questLocales,
  type QuestSlotReport,
} from "../locales/quests.js";
import { LANGUAGE_NAMES } from "../strings/language.js";
import {
  ENGLISH_NAME_FILE,
  TRANSLATED_NAME_FILES,
  translatedNames,
  TranslationError,
  type TranslatedLanguage,
} from "../strings/translations.js";
import {
  loadAwardText,
  loadKitchenText,
  loadMessageFile,
  readQuestsFromUnpackedDir,
} from "./extract.js";
import { KITCHEN_TEXT_FILES, type KitchenLanguage, type KitchenText } from "../strings/kitchen.js";
import { AWARD_TEXT_FILES, type AwardLanguage } from "../strings/awards.js";
import { assertCurrentFileNames, type UnpackManifest } from "./unpack.js";

export interface LocalesOptions {
  unpacked: string;
  /** The repo's `data/` directory (for the site's names and the schema). */
  data: string;
  /** Where the locale files go; defaults to `<data>/mhfu/locales`. */
  out?: string;
  /** `--slots`: EU quest slot -> locale, e.g. `ger=de,fre=fr,spa=es,ita=it`. */
  slots?: string;
  /** Write a JSON report of the quest slot checks here. */
  report?: string;
  /** Print what would be written without writing. */
  dryRun?: boolean;
  /** The downloadable quests too, as `extract --dlc` takes them (src/quests/dlc.ts). */
  dlc?: string;
}

export interface LocalesResult {
  written: Partial<
    Record<
      LocaleCode,
      { quests: number; awards: number; kitchen: number; names: Record<string, number> }
    >
  >;
  slots: QuestSlotReport[];
}

function printSlots(slots: QuestSlotReport[]): void {
  console.log("\nQuest text slots:");
  for (const s of slots) {
    const g = s.guess;
    const guess = g.language
      ? `${g.language} (confidence ${g.confidence}; ${g.evidence.slice(0, 3).join(", ")})`
      : "no guess";
    const target = s.locale
      ? `-> ${s.locale}`
      : s.skipped
        ? `SKIPPED: ${s.skipped}`
        : "(English, not written)";
    console.log(
      `  ${s.slot.padEnd(5)} expected ${s.expected}, reads as ${guess}\n` +
        `        ${s.quests} quests, ${s.translated} with text that differs from English ` +
        `(${s.identicalFields} fields identical, ${s.placeholderFields} placeholders, ${s.invalidUtf8Fields} not UTF-8) ${target}`,
    );
    if (s.locale && g.language && g.language !== s.expected) {
      console.log(
        `        WARNING: expected ${LANGUAGE_NAMES[s.expected]} but the text reads more like ${LANGUAGE_NAMES[g.language]}; written anyway (low confidence). Check the samples.`,
      );
    }
  }
}

/** A language's kitchen text, where it differs from English, keyed as `data/mhfu/kitchen.json`'s ids. */
function kitchenSection(english: KitchenText, text: KitchenText): KitchenLocale {
  const differing = (en: (string | null)[], other: (string | null)[], first = 0) => {
    const out: Record<string, string> = {};
    other.forEach((t, i) => {
      if (t && t !== en[i]) out[String(i + first)] = t;
    });
    return out;
  };
  return {
    skill: differing(english.skills, text.skills, 1),
    skill_description: differing(english.descriptions, text.descriptions, 1),
    ingredient: differing(english.ingredients, text.ingredients),
    category: differing(english.categories, text.categories),
    taste: differing(english.tastes, text.tastes),
    chef_name: differing(english.chefNames, text.chefNames),
  };
}

async function readManifest(unpacked: string): Promise<UnpackManifest> {
  const manifest: UnpackManifest = JSON.parse(
    await readFile(path.join(unpacked, "manifest.json"), "utf-8"),
  );
  assertCurrentFileNames(manifest, unpacked);
  return manifest;
}

/**
 * The EU disc's item, equipment and skill names in each other language, under
 * `data/`'s English names; a language whose file isn't there or doesn't line
 * up with English is warned about and left out.
 */
async function discNames(
  options: LocalesOptions,
  region: UnpackManifest["region"],
): Promise<Partial<Record<TranslatedLanguage, ProducedLocale["names"]>>> {
  const out: Partial<Record<TranslatedLanguage, ProducedLocale["names"]>> = {};
  const english = await loadMessageFile(options.unpacked, region, ENGLISH_NAME_FILE);
  const keys = loadSiteKeys(options.data);
  for (const [code, index] of Object.entries(TRANSLATED_NAME_FILES) as [
    TranslatedLanguage,
    number,
  ][]) {
    const file = await loadMessageFile(options.unpacked, region, index);
    try {
      const sections = nameSections(translatedNames(english.tables ?? [], file.tables ?? []), keys);
      for (const c of sections.conflicts.slice(0, 10)) console.log(`  ${code} conflict: ${c}`);
      out[code] = sections.names;
    } catch (error) {
      if (!(error instanceof TranslationError)) throw error;
      console.warn(`Warning: no ${code} names in ${file.rel}. ${error.message}`);
    }
  }
  return out;
}

export async function runLocales(options: LocalesOptions): Promise<LocalesResult> {
  const manifest = await readManifest(options.unpacked);
  const outDir = options.out ?? path.join(gameDataDir(options.data, GAME), "locales");
  const source = sourceLabel(manifest.region, manifest.discId, new Date());

  console.log(`Reading quests (${manifest.region.toUpperCase()} disc ${manifest.discId})...`);
  const { quests, skipped } = await readQuestsFromUnpackedDir(options.unpacked, manifest.region);
  console.log(`Parsed ${quests.length} quests, skipped ${skipped.length}.`);
  if (options.dlc) {
    const dlc = readDlcQuests(options.dlc, manifest.region);
    quests.push(...dlc.quests.map((q) => q.parsed));
    console.log(`Read ${dlc.quests.length} downloadable quests, skipped ${dlc.skipped.length}.`);
  }
  const questResult = questLocales(
    quests,
    manifest.region,
    options.slots ? parseSlotMap(options.slots) : EU_SLOT_LOCALES,
  );
  printSlots(questResult.slots);

  const produced: Partial<Record<LocaleCode, ProducedLocale>> = {};
  for (const [code, section] of Object.entries(questResult.sections) as [
    LocaleCode,
    ProducedLocale["quest"],
  ][]) {
    produced[code] = { names: {}, quest: section };
  }

  if (manifest.region === "eu") {
    const english = await loadAwardText(options.unpacked, manifest.region, "en");
    for (const language of Object.keys(AWARD_TEXT_FILES) as AwardLanguage[]) {
      if (language === "en" || !english) continue;
      const awards = await loadAwardText(options.unpacked, manifest.region, language);
      if (!awards) continue;
      const section: NonNullable<ProducedLocale["award"]> = {};
      for (const a of awards) {
        const en = english[a.id]!;
        const text: NonNullable<ProducedLocale["award"]>[string] = {};
        if (a.name !== en.name) text.name = a.name;
        if (a.description !== en.description) text.description = a.description;
        if (Object.keys(text).length > 0) section[String(a.id)] = text;
      }
      (produced[language] ??= { names: {} }).award = section;
    }

    const kitchen = await loadKitchenText(options.unpacked, manifest.region, "en");
    for (const language of Object.keys(KITCHEN_TEXT_FILES) as KitchenLanguage[]) {
      if (language === "en" || !kitchen) continue;
      const text = await loadKitchenText(
        options.unpacked,
        manifest.region,
        language,
        kitchen.descriptionEntries,
      );
      if (text) (produced[language] ??= { names: {} }).kitchen = kitchenSection(kitchen, text);
    }

    for (const [code, names] of Object.entries(await discNames(options, manifest.region)))
      (produced[code as TranslatedLanguage] ??= { names: {} }).names = names;
  }

  const schema = await loadLocaleSchema(options.data);
  const written: LocalesResult["written"] = {};
  console.log("");
  for (const code of LOCALE_CODES) {
    const p = produced[code];
    if (!p || (!p.quest && !p.award && !p.kitchen && Object.keys(p.names).length === 0)) continue;
    const file = path.join(outDir, `${code}.json`);
    let existing: LocaleFile | null = null;
    try {
      existing = JSON.parse(await readFile(file, "utf-8")) as LocaleFile;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const merged = mergeLocale(code, existing, p, source);
    const errors = validateLocale(merged, schema);
    if (errors.length) {
      throw new Error(
        `${code}.json doesn't match locale.schema.json:\n  ${errors.slice(0, 10).join("\n  ")}`,
      );
    }
    const names = Object.fromEntries(
      Object.entries(p.names).map(([k, v]) => [k, Object.keys(v).length]),
    );
    const awards = Object.keys(p.award ?? {}).length;
    const kitchen = Object.values(p.kitchen ?? {}).reduce((n, s) => n + Object.keys(s).length, 0);
    written[code] = { quests: Object.keys(p.quest ?? {}).length, awards, kitchen, names };
    const what = [
      p.quest ? `${Object.keys(p.quest).length} quests` : null,
      p.award ? `${awards} awards` : null,
      p.kitchen ? `${kitchen} kitchen texts` : null,
      ...Object.entries(names).map(([k, n]) => `${n} ${k} names`),
    ]
      .filter(Boolean)
      .join(", ");
    if (options.dryRun) {
      console.log(`Would write ${file}: ${what}`);
      continue;
    }
    await mkdir(outDir, { recursive: true });
    await writeFile(file, serializeLocale(merged), "utf-8");
    console.log(`Wrote ${file}: ${what} (other sections kept)`);
  }
  if (Object.keys(written).length === 0) console.log("No locale text found; nothing written.");

  if (options.report) {
    const report = {
      region: manifest.region,
      discId: manifest.discId,
      source,
      slots: questResult.slots,
    };
    await writeFile(options.report, `${JSON.stringify(report, null, 2)}\n`, "utf-8");
    console.log(`Wrote ${options.report}`);
  }
  return { written, slots: questResult.slots };
}
