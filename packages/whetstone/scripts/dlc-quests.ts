// Writes src/dlc-quests-data.ts: the Event and Challenge Quests the game once
// let players download, which `quests.dlc` puts on the disc (blob/dlc-quests.c).
// From the archive mhfu-extract's `extract --dlc` reads (its README,
// "Downloadable quests"):
//
//   pnpm --filter whetstone exec tsx scripts/dlc-quests.ts [<cheat .ini>]
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { readDlcQuests, readJapanOnlyQuests, type DlcQuest } from "mhfu-extract/src/quests/dlc.js";
import { readQuestHeader, STRING_FIELDS } from "mhfu-extract/src/quests/parser.js";
import { writeQuestText } from "../src/event-quest.js";

const here = dirname(fileURLToPath(import.meta.url));
const source = process.argv[2] ?? resolve(here, "../../mhfu-extract/.cache/dlc/ULES01213.ini");

/** The order FUComplete lists them in, easiest first. */
const EVENT_ORDER = [
  60023, 60024, 60025, 60033, 60026, 60027, 60028, 60036, 60029, 60011, 60012, 60013, 60014, 60015,
  60016, 60020, 60021, 60022, 60037, 60038, 60001, 60004, 60008, 60017, 60018, 60035, 60009, 60007,
  60003, 60005, 60010, 60034, 60002, 60006, 60030, 60031, 60032, 60019,
];
const CHALLENGE_ORDER = Array.from({ length: 14 }, (_, k) => 61001 + k);

const id = (q: DlcQuest) => q.parsed.header.questId;

/** `quests` in the boards' order, one of each, all there. */
function ordered(quests: readonly DlcQuest[]): Buffer[] {
  return [...EVENT_ORDER, ...CHALLENGE_ORDER].map((want) => {
    const found = quests.find((q) => id(q) === want);
    if (!found) throw new Error(`quest ${want} isn't in ${source}`);
    const padded = Buffer.alloc(Math.ceil(found.payload.length / 4) * 4);
    found.payload.copy(padded);
    return padded;
  });
}

/**
 * The Challenge Quests whose gear, items or points differ in the Japanese
 * set. FUComplete has the English set's, so JP gets those too: every disc
 * then plays the same challenge.
 */
const EVENED = new Set([61001, 61003, 61004, 61009, 61014]);

/** A quest with `from`'s text, its own unless given, in every language's place. */
function withText(q: DlcQuest, from = q): DlcQuest {
  const header = readQuestHeader(new BinaryReader(q.payload));
  const texts = STRING_FIELDS.map((f) => from.parsed.strings![f]);
  return { ...q, payload: writeQuestText(q.payload, header, texts) };
}

const read = (region: "eu" | "jp") => {
  const { quests, skipped } = readDlcQuests(source, region);
  if (skipped.length) throw new Error(skipped.map((s) => `${s.source}: ${s.reason}`).join("; "));
  return quests;
};
const english = read("eu");
const japanese = read("jp").map((q) =>
  EVENED.has(id(q))
    ? withText(
        english.find((e) => id(e) === id(q))!,
        q,
      )
    : q,
);
const sets = {
  // The US game has the EU's build of them.
  en: ordered([...english, ...readJapanOnlyQuests(source, "eu").quests.map((q) => withText(q))]),
  jp: ordered(japanese),
};

const render = (quests: Buffer[]) => quests.map((q) => `    "${q.toString("base64")}",`).join("\n");
writeFileSync(
  resolve(here, "../src/dlc-quests-data.ts"),
  `/**
 * The downloadable quests, written by \`scripts/dlc-quests.ts\`: don't edit.
 * Plain quest files: the ${EVENT_ORDER.length} Event Quests, then the ${CHALLENGE_ORDER.length} Challenge Quests, in the
 * boards' order.
 */
export const DLC_EVENT_QUESTS = ${EVENT_ORDER.length};
export const DLC_QUESTS: Readonly<Record<"en" | "jp", readonly string[]>> = {
  en: [
${render(sets.en)}
  ],
  jp: [
${render(sets.jp)}
  ],
};
`,
);
for (const [name, quests] of Object.entries(sets)) {
  const bytes = quests.reduce((sum, q) => sum + q.length, 0);
  console.log(
    `${name}: ${quests.length} quests, ${bytes} bytes, largest ${Math.max(...quests.map((q) => q.length))}`,
  );
}
