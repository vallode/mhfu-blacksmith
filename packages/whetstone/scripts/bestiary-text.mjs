// Writes src/bestiary-text.ts: the game's English monster descriptions, from
// data/mhfu/strings/en.json, for discs that carry none (JP, FUComplete).
//
//   node packages/whetstone/scripts/bestiary-text.mjs
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const strings = JSON.parse(readFileSync(path.join(root, "data/mhfu/strings/en.json"), "utf8"));
const rows = Object.entries(strings.monster_description)
  .map(([id, text]) => [
    Number(id),
    String(text)
      .replace(/\s*\n\s*/g, " ")
      .trim(),
  ])
  .sort((a, b) => a[0] - b[0]);
const out = `/**
 * The game's English monster descriptions by emID, written by
 * \`scripts/bestiary-text.mjs\` from \`data/mhfu/strings/en.json\`: don't edit. The
 * Bestiary uses them where the disc has none (JP, FUComplete).
 */
export const BESTIARY_TEXT: Readonly<Record<number, string>> = {
${rows.map(([id, text]) => `  ${id}: ${JSON.stringify(text)},`).join("\n")}
};
`;
writeFileSync(path.join(here, "../src/bestiary-text.ts"), out);
console.log(`${rows.length} descriptions`);
