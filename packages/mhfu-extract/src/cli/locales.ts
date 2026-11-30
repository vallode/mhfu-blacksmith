/**
 * `locales` subcommand: writes `data/locales/<code>.json` for every
 * language found on an `unpack`ed disc. See README, "Localized text".
 *
 * - Quest board text from every `LangPTRs` slot (locales/quests.ts): German,
 *   French, Spanish and Italian on the EU disc, Japanese on the JP disc.
 * - Award names and descriptions from the EU disc's message files
 *   (strings/awards.ts), where they differ from English.
 * - The Felyne Kitchen's text from the same files (strings/kitchen.ts):
 *   skills, their article-book descriptions, ingredients, categories, taste
 *   lines and chef names, where they differ from English.
 * - The Felyne Comrades' text from the same files (strings/comrades.ts):
 *   skills, their lines, training regimens, temperaments and attack
 *   preferences, where they differ from English.
 * - Names from the name table search (strings/name-search.ts), only for
 *   tables and languages that pass its confidence checks; `find-names`
 *   shows the rest.
 *
 * Existing files are merged: sections this run didn't produce are kept.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  loadLocaleSchema,
  LOCALE_CODES,
  mergeLocale,
  serializeLocale,
  sourceLabel,
  validateLocale,
  type LocaleCode,
  type ComradeLocale,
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
import { translatedNames, type NameTableResult } from "../strings/name-search.js";
import type { NameTable } from "../strings/names.js";
import {
  loadAwardText,
  loadComradeText,
  loadKitchenText,
  readQuestsFromUnpackedDir,
} from "./extract.js";
import type { ComradeText } from "../strings/comrades.js";
import { KITCHEN_TEXT_FILES, type KitchenLanguage, type KitchenText } from "../strings/kitchen.js";
import { AWARD_TEXT_FILES, type AwardLanguage } from "../strings/awards.js";
import {
  loadScanFiles,
  parseTables,
  printNameSummary,
  readManifest,
  resultJson,
  searchAll,
} from "./find-names.js";

export interface LocalesOptions {
  unpacked: string;
  /** The repo's `data/` directory (for the site's names and the schema). */
  data: string;
  /** Where the locale files go; defaults to `<data>/locales`. */
  out?: string;
  /** Don't search for name tables (quest text only). */
  skipNames?: boolean;
  /** Scan every DATA.BIN file for name tables (see `find-names --all`). */
  all?: boolean;
  /** `--slots`: EU quest slot -> locale, e.g. `ger=de,fre=fr,spa=es,ita=it`. */
  slots?: string;
  /** Write a JSON report (slot checks and the name search) here. */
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

/** A language's Comrade text, where it differs from English, keyed as `data/comrades.json`'s ids. */
function comradeSection(english: ComradeText, text: ComradeText): ComradeLocale {
  const differing = (en: string[], other: string[]) => {
    const out: Record<string, string> = {};
    other.forEach((t, i) => {
      if (t && t !== en[i]) out[String(i)] = t;
    });
    return out;
  };
  return {
    skill: differing(english.skills, text.skills),
    skill_description: differing(english.skillDescriptions, text.skillDescriptions),
    training: differing(english.trainings, text.trainings),
    training_description: differing(english.trainingDescriptions, text.trainingDescriptions),
    temperament: differing(english.temperaments, text.temperaments),
    attack_pref: differing(english.attackPrefs, text.attackPrefs),
  };
}

/** A language's kitchen text, where it differs from English, keyed as `data/kitchen.json`'s ids. */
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

export async function runLocales(options: LocalesOptions): Promise<LocalesResult> {
  const manifest = await readManifest(options.unpacked);
  const outDir = options.out ?? path.join(options.data, "locales");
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

    const comrades = await loadComradeText(options.unpacked, manifest.region, "en");
    for (const language of Object.keys(KITCHEN_TEXT_FILES) as KitchenLanguage[]) {
      if (language === "en" || !comrades) continue;
      const text = await loadComradeText(options.unpacked, manifest.region, language, comrades);
      if (text) (produced[language] ??= { names: {} }).comrade = comradeSection(comrades, text);
    }
  }

  let nameResults: NameTableResult[] = [];
  if (options.skipNames) {
    console.log("\nSkipping the name table search (--skip-names).");
  } else if (manifest.eboot === false) {
    console.log("\nSkipping the name table search: unpacked with --skip-eboot.");
  } else {
    const files = await loadScanFiles(options.unpacked, manifest, options.all);
    console.log(`\nSearching ${files.length} files for name tables...`);
    nameResults = searchAll(files, parseTables(undefined));
    printNameSummary(nameResults);
    const keys = loadSiteKeys(options.data);
    for (const code of LOCALE_CODES) {
      const translations: Partial<Record<NameTable, (string | null)[]>> = {};
      for (const r of nameResults) {
        const texts = translatedNames(r, code);
        if (texts) translations[r.table] = texts;
      }
      if (Object.keys(translations).length === 0) continue;
      const sections = nameSections(translations, keys);
      for (const c of sections.conflicts.slice(0, 10)) console.log(`  ${code} conflict: ${c}`);
      (produced[code] ??= { names: {} }).names = sections.names;
    }
  }

  const schema = await loadLocaleSchema(options.data);
  const written: LocalesResult["written"] = {};
  console.log("");
  for (const code of LOCALE_CODES) {
    const p = produced[code];
    if (
      !p ||
      (!p.quest && !p.award && !p.kitchen && !p.comrade && Object.keys(p.names).length === 0)
    )
      continue;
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
      p.comrade
        ? `${Object.values(p.comrade).reduce((n, s) => n + Object.keys(s).length, 0)} Comrade texts`
        : null,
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
      names: nameResults.map(resultJson),
    };
    await writeFile(options.report, `${JSON.stringify(report, null, 2)}\n`, "utf-8");
    console.log(`Wrote ${options.report}`);
  }
  return { written, slots: questResult.slots };
}
