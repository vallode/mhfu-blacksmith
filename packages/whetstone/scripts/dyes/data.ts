/**
 * `src/dye-data.ts`: which side of each armor and weapon model's palette is body, and
 * each hue's colors (`learnRamps`), as `blob/dyes.c` reads them (`struct dye_data`).
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { maskBytes, type Armor, type ModelFile } from "./armor.js";
import { HUE_NAMES } from "./color.js";

/** The game's order of a hunter's parts, by folder, and of the sexes in its file table. */
const PARTS = ["reg", "hair", "body", "arm", "wst"] as const;
const SEXES = ["m", "f"] as const;
/** A model with no split: no armor or weapon uses it. */
export const NO_SPLIT = 0xffff;

/**
 * Little-endian:
 *
 *   f32 ramps[8 hues][11 lightnesses][a, b]
 *   u16 ranges[male's legs, head, chest, arms, waist, female's, weapons][first model's index, models]
 *   u16 splits[a model each]: its split, or NO_SPLIT
 *   u8 split[32] each
 */
export function encode({ models, ramps }: Pick<Armor, "models" | "ramps">): Buffer {
  const ramp = Buffer.from(new Float32Array(HUE_NAMES.flatMap((hue) => ramps[hue].flat())).buffer);
  const known = new Map<string, number>();
  const splits: Buffer[] = [];
  const index: number[] = [];
  const ranges: number[] = [];
  const prefixes = SEXES.flatMap((sex) => PARTS.map((part) => `${sex}/${part}/${sex}_${part}`));
  for (const prefix of [...prefixes, "weapon/we"]) {
    const ids = [...models.keys()]
      .filter((file: ModelFile) => file.startsWith(prefix))
      .map((file) => Number(file.slice(-3)));
    const count = Math.max(...ids) + 1;
    ranges.push(index.length, count);
    for (let id = 0; id < count; id++) {
      const judged = models.get(`${prefix}${String(id).padStart(3, "0")}`);
      if (!judged) {
        index.push(NO_SPLIT);
        continue;
      }
      const bytes = maskBytes(judged.split.mask);
      const key = bytes.toString("hex");
      let at = known.get(key);
      if (at === undefined) {
        at = splits.length;
        known.set(key, at);
        splits.push(bytes);
      }
      index.push(at);
    }
  }
  if (index.length % 2) index.push(NO_SPLIT);
  const words = Buffer.alloc((ranges.length + index.length) * 2);
  [...ranges, ...index].forEach((v, i) => words.writeUInt16LE(v, i * 2));
  return Buffer.concat([ramp, words, ...splits]);
}

const DATA_FILE = fileURLToPath(new URL("../../src/dye-data.ts", import.meta.url));
export function writeDyeData(data: Buffer) {
  const lines = data.toString("base64").match(/.{1,96}/g)!;
  writeFileSync(
    DATA_FILE,
    `// Written by \`pnpm --filter whetstone dyes build\` (docs/dyes.md); don't edit.
/** \`struct dye_data\` (blob/dyes.c), base64. */
export const DYE_DATA = [
${lines.map((l) => `  "${l}",`).join("\n")}
].join("");
`,
  );
}
