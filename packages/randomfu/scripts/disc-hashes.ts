/**
 * Hashes the discs (and logs) a fixed set of settings make from one disc
 * image, as JSON on stdout: Whetstone's defaults, the disc players get, or with
 * `--all` every case below (each mod alone, everything on and off, randomfu's
 * presets). `scripts/check-discs.mjs` runs it in two
 * checkouts and compares; it may run in an older one, so it imports only the
 * two packages' entry points. Nothing is written.
 *
 * A disc that leaves out something it shouldn't also has its log's lines on it
 * in `dropped`: anything on a disc with Whetstone's defaults, and on any disc
 * whatever didn't fit in the blob's room or the cave, or changed a word
 * FUComplete's loader rewrites. The defaults disc is also made again from
 * itself, as the web app updates a disc from an earlier release, and must come
 * out the same, or it's an error.
 *
 * `--fit` makes only the discs with the defaults and, with `--all`, with
 * everything on. `--shard k/n` makes every nth of the discs it would, from the
 * kth, so n processes share the work between them and the cores.
 *
 *   tsx scripts/disc-hashes.ts <disc.iso> [--only <text>] [--fit] [--all] [--shard k/n]
 */
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { FileSource } from "mhfu-extract/src/container/source.js";
import type { RandomAccessSource } from "mhfu-extract/src/container/source.js";
import { readSegment, segmentLength, type ImageSegment } from "whetstone/src/disc/image.js";
import type { OptionDef, OptionValue } from "whetstone/src/options.js";
import { runWhetstone, type RunOptions } from "whetstone/src/run.js";
import {
  applyWhetstoneSettings,
  defaultWhetstoneSettings,
  EXTRA_MOD_OPTIONS,
  WHETSTONE_OPTIONS,
  type WhetstoneSettings,
} from "whetstone/src/settings.js";
import { runRandomizer } from "../src/run.js";
import { applySettings, defaultSettings, OPTIONS, PRESETS } from "../src/settings.js";

type Changes = Record<string, OptionValue>;
type Case = [name: string, run: () => Promise<{ log: string; segments: ImageSegment[] | null }>];

const SECTOR = 2048;
/** The disc players get, and the one case without `--all`: it must have everything in it. */
const DEFAULTS = "whetstone: defaults";
/** How the logs word a feature, or a part of one, that was left out. */
const LEFT_OUT =
  /(isn't|aren't) (in(:| this image| on this image)|shown:|shortened:|quicker:|marked:|counted:)|cue doesn't show|^\s*(Left out|Not on this disc|Left as the game has them, as their code doesn't match): |The quest card keeps |: not (applied|turned off)\b|^\s*Resting moves the village on is not applied|^\s*Cephalos still come at you while|^\s*The Item Box's Combine makes one at a time/;
/** A FUComplete disc's words that its loader rewrites as the code loads (whetstone's fucomplete.ts). */
const FUC_CLASH = /FUComplete rewrites words this disc changed/;
/** The cases `--fit` makes: the defaults, and with `--all` the fullest discs. */
const FIT = /^(whetstone: (defaults$|everything on,)|randomfu: everything on,)/;

const {
  values: { only, fit, all, shard },
  positionals: [iso],
} = parseArgs({
  allowPositionals: true,
  options: {
    only: { type: "string", default: "" },
    fit: { type: "boolean", default: false },
    all: { type: "boolean", default: false },
    shard: { type: "string", default: "0/1" },
  },
});
const [shardIndex = 0, shardCount = 1] = shard.split("/").map(Number);
if (!iso || !(shardIndex >= 0 && shardIndex < shardCount)) {
  console.error(
    "usage: tsx scripts/disc-hashes.ts <disc.iso> [--only <text>] [--fit] [--all] [--shard k/n]",
  );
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
    if (segment.kind === "transformed") {
      // DATA.BIN taken off its cipher: the same original and transform make
      // the same bytes, so where it is and which transform stand for them.
      if (segment.start !== at) throw new Error("A transformed range isn't where it was");
      hash.update(`~${segment.start}-${segment.end}:${segment.id ?? "?"}`);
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

/** A finished image as a source, read through its segments without copying the original. */
function imageSource(segments: ImageSegment[]): RandomAccessSource {
  const parts: { at: number; segment: ImageSegment }[] = [];
  let size = 0;
  for (const segment of segments) {
    parts.push({ at: size, segment });
    size += segmentLength(segment);
  }
  return {
    totalBytes: size,
    read(offset, length) {
      const out = Buffer.alloc(length);
      for (const { at, segment } of parts) {
        const len = segmentLength(segment);
        const from = Math.max(offset, at);
        const to = Math.min(offset + length, at + len);
        if (from >= to) continue;
        readSegment(segment, source, from - at, to - from).copy(out, from - offset);
      }
      return out;
    },
    close() {},
  };
}

/**
 * Whether a disc Whetstone made comes out the same when it's made again from
 * itself, as the web app updates a disc from an earlier release (its undo
 * record, whetstone's `src/disc/undo.ts`).
 */
async function sameMadeAgain(segments: ImageSegment[], settings: WhetstoneSettings): Promise<void> {
  const made = imageSource(segments);
  const again = await runWhetstone(made, settings, {}, () => {});
  let at = 0;
  for (const segment of again.segments!) {
    if (segment.kind === "original") {
      if (segment.start !== at) throw new Error("made again, a range of it moved");
      at = segment.end;
      continue;
    }
    // A transformed range is read through, over what `made` was made from.
    const length = segmentLength(segment);
    const kept = Math.max(0, Math.min(length, made.totalBytes - at));
    const bytes = readSegment(segment, made, 0, length);
    if (kept < length || !bytes.equals(made.read(at, kept))) {
      throw new Error(`made again from itself, it differs at byte ${at}`);
    }
    at += length;
  }
  if (at !== made.totalBytes) throw new Error("made again from itself, its size differs");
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
      if (`whetstone: ${name}` === DEFAULTS) await sameMadeAgain(segments!, settings);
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
  ...PRESETS.flatMap((preset) =>
    ["ANJANATH", "BARIOTH"].map((seed) => randomfu(preset.name, seed, preset.changes as Changes)),
  ),
  ...EXTRA_MOD_OPTIONS.map((o) =>
    randomfu(`${o.key} flipped`, "ANJANATH", { [o.key]: !o.default }),
  ),
  // The randomizers without every mod on, so a difference shows which half it's in.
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

const out: Record<string, { disc: string; log: string; dropped?: string[] }> = {};
const wanted = cases.filter(
  ([name]) => name.includes(only) && (all || name === DEFAULTS) && (!fit || FIT.test(name)),
);
for (const [name, run] of wanted.filter((_, k) => k % shardCount === shardIndex)) {
  try {
    const { log, segments } = await run();
    // A blob too big for its room throws (Whetstone's `LoaderRoomError`), so has no log.
    const dropped = log
      .split("\n")
      .filter((line) => (name === DEFAULTS && LEFT_OUT.test(line)) || FUC_CLASH.test(line));
    out[name] = {
      disc: hashImage(segments!),
      log: createHash("sha256").update(log).digest("hex"),
      ...(dropped.length > 0 && { dropped: dropped.map((line) => line.trim()) }),
    };
  } catch (error) {
    // Settings that can't be made into a disc must keep failing the same way.
    out[name] = { disc: `error: ${(error as Error).message}`, log: "" };
  }
  process.stderr.write(".");
}
source.close();
console.log(JSON.stringify(out));
