/**
 * Makes an event quest for Whetstone's server (`src/event-quest.ts`):
 *
 *   pnpm --filter whetstone event-quest <spec.json> <out.mib>
 *
 * Two kinds of spec, with paths from the spec's folder:
 *
 * - A remix: `EventQuestSpec` and a `base`, the quest it's made from,
 *   either a quest on a disc image (`{ "disc": "path.iso", "quest": 3225 }`)
 *   or a plain quest file (`{ "file": "path.mib" }`).
 * - A quest from nothing (`src/quest-compose.ts`): `ComposeSpec` and the
 *   `disc` whose quests give the map's parts (`"disc": "path.iso"`).
 *
 * Put the result in the server's `EVENT_QUESTS_DIR`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { FileSource } from "mhfu-extract/src/container/source.js";
import { checkQuest, type QuestDoc } from "mhfu-extract/src/quests/document.js";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { buildEventQuest, type EventQuestSpec } from "../src/event-quest.js";
import { loadGame, type LoadedQuest } from "../src/game/load.js";
import { monsterNames } from "../src/names.js";
import { composeQuest, type ComposeSpec } from "../src/quest-compose.js";

type Base = { disc: string; quest: number } | { file: string };

/** Runs `use` with the disc's quests and monster names. */
async function withDisc<T>(
  path: string,
  use: (quests: LoadedQuest[], names: ReturnType<typeof monsterNames>) => T,
): Promise<T> {
  const file = new FileSource(path);
  try {
    const source = new OverlaySource(file);
    const game = await loadGame(source, new PatchableImage(source).iso);
    return use(game.quests, monsterNames(game));
  } finally {
    file.close();
  }
}

async function readBase(base: Base, from: string): Promise<Buffer> {
  if ("file" in base) return readFileSync(resolve(from, base.file));
  return withDisc(resolve(from, base.disc), (quests) => {
    const quest = quests.find((q) => q.parsed.header.questId === base.quest);
    if (!quest) throw new Error(`no quest ${base.quest} on ${base.disc}`);
    return quest.file.payload;
  });
}

const [specPath, outPath] = process.argv.slice(2);
if (!specPath || !outPath) {
  console.error("usage: pnpm --filter whetstone event-quest <spec.json> <out.mib>");
  process.exit(2);
}
type Spec = (EventQuestSpec & { base: Base }) | (ComposeSpec & { disc: string });
const spec = JSON.parse(readFileSync(specPath, "utf8")) as Spec;
const from = dirname(resolve(specPath));
try {
  let made: { payload: Buffer; changes: string[] };
  if ("base" in spec) {
    made = buildEventQuest(await readBase(spec.base, from), spec);
  } else if ("map" in spec) {
    if (!spec.disc) throw new Error('a spec with a "map" needs the "disc" its map comes from');
    const { disc, ...compose } = spec;
    made = await withDisc(resolve(from, disc), (quests, names) => {
      const docs = quests
        .map((q) => checkQuest(q.file.payload))
        .flatMap((c): QuestDoc[] => (c.editable && c.doc ? [c.doc] : []));
      return composeQuest(docs, compose, names);
    });
  } else {
    throw new Error(
      'the spec needs a "base" ({ "disc": "…", "quest": n } or { "file": "…" }) or a "map", "rank" and "large"',
    );
  }
  writeFileSync(outPath, made.payload);
  for (const line of made.changes) console.log(line);
  console.log(`${outPath}: ${made.payload.length} bytes`);
} catch (e) {
  console.error(process.env.DEBUG ? e : (e as Error).message);
  process.exit(1);
}
