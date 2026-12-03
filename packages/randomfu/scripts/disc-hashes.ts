/**
 * Hashes the discs (and logs) a fixed set of settings make from one disc
 * image, as JSON on stdout. `scripts/check-discs.mjs` runs it in two
 * checkouts and compares; it may run in an older one, so it imports only the
 * two packages' entry points. Nothing is written.
 *
 *   tsx scripts/disc-hashes.ts <disc.iso> [--only <text>]
 */
import { createHash } from "node:crypto";
import { FileSource } from "mhfu-extract/src/container/source.js";
import type { ImageSegment } from "whetstone/src/disc/image.js";
import type { OptionDef, OptionValue } from "whetstone/src/options.js";
import { runWhetstone, type RunOptions } from "whetstone/src/run.js";
import {
  applyWhetstoneSettings,
  defaultWhetstoneSettings,
  EXTRA_MOD_OPTIONS,
  WHETSTONE_OPTIONS,
} from "whetstone/src/settings.js";
import { runRandomizer } from "../src/run.js";
import { applySettings, defaultSettings, OPTIONS, PRESETS } from "../src/settings.js";

type Changes = Record<string, OptionValue>;
type Case = [name: string, run: () => Promise<{ log: string; segments: ImageSegment[] | null }>];

const SECTOR = 2048;

const [iso, flag, only = ""] = process.argv.slice(2);
if (!iso || (flag !== undefined && flag !== "--only")) {
  console.error("usage: tsx scripts/disc-hashes.ts <disc.iso> [--only <text>]");
  process.exit(2);
}
const source = new FileSource(iso);

/**
 * A hash of the finished image: its size, and every sector that isn't the
 * original's, with where it is. From the same original, two images have the
 * same hash only if they're the same, and the rest of the gigabyte needn't be read.
 */
function hashImage(segments: ImageSegment[]): string {
  const hash = createHash("sha256");
  let at = 0;
  for (const segment of segments) {
    if (segment.kind === "original") {
      if (segment.start !== at) throw new Error("An original range isn't where it was");
      at = segment.end;
      continue;
    }
    const { data } = segment;
    const kept = Math.max(0, Math.min(data.length, source.totalBytes - at));
    const original = source.read(at, kept);
    for (let i = 0; i < data.length; i += SECTOR) {
      const sector = data.subarray(i, i + SECTOR);
      if (!sector.equals(original.subarray(i, i + SECTOR)))
        hash.update(`@${at + i}:`).update(sector);
    }
    at += data.length;
  }
  return hash.update(`=${at}`).digest("hex");
}

/** Every switch on, every number at its top, and every choice at its `nth`. */
function allOn(options: readonly OptionDef[], nth: number): Changes {
  return Object.fromEntries(
    options.map(({ key, type }) => {
      if (type.kind === "boolean") return [key, true];
      if (type.kind === "number") return [key, type.max];
      return [key, type.choices[nth % type.choices.length]!.value];
    }),
  );
}

/** Every switch off, every number at its bottom, and every choice at its first. */
function allOff(options: readonly OptionDef[]): Changes {
  return Object.fromEntries(
    options.map(({ key, type }) => {
      if (type.kind === "boolean") return [key, false];
      if (type.kind === "number") return [key, type.min];
      return [key, type.choices[0]!.value];
    }),
  );
}

/** What turns `option` on by itself, with the options it needs. One per value. */
function alone(options: readonly OptionDef[], option: OptionDef): [label: string, Changes][] {
  const needs: Changes = {};
  for (let o = option; o.enabledBy;) {
    const parent = options.find((p) => p.key === o.enabledBy)!;
    needs[parent.key] = o.enabledWhen?.[0] ?? true;
    o = parent;
  }
  const { key, type } = option;
  if (type.kind === "boolean") return [[key, { ...needs, [key]: true }]];
  if (type.kind === "number") return [[`${key}=${type.max}`, { ...needs, [key]: type.max }]];
  return type.choices
    .slice(1)
    .map(({ value }) => [`${key}=${value}`, { ...needs, [key]: value }] as [string, Changes]);
}

function whetstone(name: string, changes: Changes, options: RunOptions = {}): Case {
  return [
    `whetstone: ${name}`,
    async () => {
      const settings = applyWhetstoneSettings(defaultWhetstoneSettings(), changes);
      const { report, segments } = await runWhetstone(source, settings, options, () => {});
      return { log: report, segments };
    },
  ];
}

function randomfu(name: string, seed: string, changes: Changes): Case {
  return [
    `randomfu: ${name}, seed ${seed}`,
    async () => {
      const settings = applySettings(defaultSettings(seed), changes);
      const { spoiler, segments } = await runRandomizer(source, settings, {}, () => {});
      return { log: spoiler, segments };
    },
  ];
}

const mods: readonly OptionDef[] = WHETSTONE_OPTIONS;
const modKeys = new Set<string>([...mods, ...EXTRA_MOD_OPTIONS].map((o) => o.key));
const randomizers = (OPTIONS as readonly OptionDef[]).filter((o) => !modKeys.has(o.key));
/** The most choices any of `options` has. */
const mostChoices = (options: readonly OptionDef[]) =>
  Math.max(...options.map(({ type }) => (type.kind === "choice" ? type.choices.length : 1)));
const off = allOff(mods);

const cases: Case[] = [
  whetstone("defaults", {}),
  whetstone("everything off", off),
  ...Array.from({ length: mostChoices(mods) }, (_, n) =>
    whetstone(`everything on, choice ${n + 1}`, allOn(mods, n)),
  ),
  ...mods.flatMap((option) =>
    alone(mods, option).map(([label, changes]) =>
      whetstone(`only ${label}`, { ...off, ...changes }),
    ),
  ),
  // The testing options mods.ts takes, which no setting turns on.
  whetstone("poogieTest", {}, { poogieTest: true }),
  whetstone("poogieBonded", {}, { poogieBonded: 500 }),
  whetstone("perksBoard", {}, { perksBoard: true }),
  whetstone("pactTest", { "pact.enabled": true }, { pactTest: true }),
  whetstone("loaderDemo", {}, { loaderDemo: true }),
  whetstone("loaderMemory", {}, { loaderMemory: true }),
  ...PRESETS.flatMap((preset) =>
    ["ANJANATH", "BARIOTH"].map((seed) => randomfu(preset.name, seed, preset.changes as Changes)),
  ),
  ...EXTRA_MOD_OPTIONS.map((o) =>
    randomfu(`${o.key} flipped`, "ANJANATH", { [o.key]: !o.default }),
  ),
  // With every mod on too, the loader's code doesn't fit, so each half has its own.
  ...Array.from({ length: mostChoices(randomizers) }, (_, n) =>
    randomfu(`every randomizer on, choice ${n + 1}`, "ANJANATH", allOn(randomizers, n)),
  ),
  randomfu("everything on", "ANJANATH", allOn(OPTIONS, 1)),
];

// A disc that can't be read would fail every case the same way in both checkouts.
try {
  await runWhetstone(
    source,
    applyWhetstoneSettings(defaultWhetstoneSettings(), off),
    { dryRun: true },
    () => {},
  );
} catch (error) {
  console.error(`Can't read ${iso}: ${(error as Error).message}`);
  process.exit(1);
}

const out: Record<string, { disc: string; log: string }> = {};
for (const [name, run] of cases) {
  if (!name.includes(only)) continue;
  try {
    const { log, segments } = await run();
    out[name] = { disc: hashImage(segments!), log: createHash("sha256").update(log).digest("hex") };
  } catch (error) {
    // Settings that can't be made into a disc must keep failing the same way.
    out[name] = { disc: `error: ${(error as Error).message}`, log: "" };
  }
  process.stderr.write(".");
}
source.close();
console.log(JSON.stringify(out));
