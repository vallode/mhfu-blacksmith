/**
 * The hand-written monster overlays against the disc (`monsters/coverage.ts`):
 * every drop list a monster gives where it is hunted has a group, every
 * break reward a body part, and every call that sets a break is cited.
 *
 * Needs the disc cache (`pnpm link:cache`, or `MHFU_CACHE`), so CI, which
 * has none, skips it; run it after changing `overlay/monsters.json`,
 * `overlay/breaks.json` or what reads them.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { BinaryReader } from "../src/binary/reader.js";
import { readQuestsFromUnpackedDir } from "../src/cli/extract.js";
import { cachePaths } from "../src/cli/paths.js";
import { parseOvl } from "../src/container/ovl.js";
import { monsterDropSlots, type MonsterTables } from "../src/emit/monsters.js";
import {
  findBreakCalls,
  huntedSlots,
  missingDropGroups,
  uncitedBreakCalls,
  unplacedBreaks,
} from "../src/monsters/coverage.js";
import { loadMonsterOverlays, OVERLAY_DIR } from "../src/monsters/overlays.js";
import { readMonsterTables } from "../src/monsters/read.js";
import { readDlcQuests, readJapanOnlyQuests } from "../src/quests/dlc.js";
import { JP_BASE_ADDRESS } from "../src/tables/offsets.js";
import { MONSTER_OVERLAY, parseDropSlot } from "../src/overlay/monsters.js";

const paths = cachePaths();
const skip = existsSync(path.join(paths.unpacked, "eboot.bin"))
  ? false
  : "no disc cache (pnpm link:cache)";

let loaded: Promise<MonsterTables> | undefined;
/** The EU disc's monster tables, with the slots each monster is hunted in. */
function discTables(): Promise<MonsterTables> {
  loaded ??= (async () => {
    const reader = new BinaryReader(await readFile(path.join(paths.unpacked, "eboot.bin")));
    const tables = readMonsterTables(await loadMonsterOverlays(paths.unpacked), {
      reader,
      baseAddress: JP_BASE_ADDRESS,
    });
    const { quests } = await readQuestsFromUnpackedDir(paths.unpacked, "eu");
    if (existsSync(paths.dlc))
      for (const read of [readDlcQuests, readJapanOnlyQuests])
        quests.push(...read(paths.dlc, "eu").quests.map((q) => q.parsed));
    return { ...tables, hunted: huntedSlots(quests) };
  })();
  return loaded;
}

test("every drop list a monster gives where it is hunted has a drop group", { skip }, async () => {
  const tables = await discTables();
  const gaps = MONSTER_OVERLAY.flatMap((entry) =>
    missingDropGroups(tables, entry.id, monsterDropSlots(tables, entry)).map(
      (gap) => `${entry.name}: ${gap.kind}/${gap.rank}`,
    ),
  );
  assert.deepEqual(gaps, [], "name these breaks in overlay/breaks.json `names`");
});

test(
  "every break reward a monster gives where it is hunted is on a known body part",
  { skip },
  async () => {
    const tables = await discTables();
    const unplaced = MONSTER_OVERLAY.flatMap((entry) =>
      unplacedBreaks(tables, entry.id).map((type) => `${entry.name}: break ${type}`),
    );
    assert.deepEqual(unplaced, []);
  },
);

test("every call that sets a break is cited in overlay/breaks.json", { skip }, async () => {
  const dir = path.join(paths.unpacked, OVERLAY_DIR);
  const files = readdirSync(dir).filter((f) => /^(em\d+|game_task)\.ovl$/.test(f));
  const overlays = await Promise.all(
    files.map(async (file) => ({ file, ovl: parseOvl(await readFile(path.join(dir, file))) })),
  );
  const calls = findBreakCalls(overlays);
  assert.ok(calls.length > 0, "found no calls: has setBroken moved?");
  assert.deepEqual(uncitedBreakCalls(calls), []);
});

test("every drop group's carve count is the disc's", { skip }, async () => {
  const tables = await discTables();
  const wrong: string[] = [];
  for (const entry of MONSTER_OVERLAY) {
    const counts = tables.carveCounts?.find((c) => c.emId === entry.id);
    for (const groups of Object.values(entry.drops ?? {}))
      for (const [label, slot] of Object.entries(groups)) {
        const { kind } = parseDropSlot(slot);
        const count = /\(x(\d+)\)/.exec(label)?.[1];
        if (!count || (kind !== "body" && kind !== "tail")) continue;
        if (Number(count) !== counts?.[kind])
          wrong.push(`${entry.name}: "${label}", disc ${counts?.[kind]}`);
      }
  }
  assert.deepEqual(wrong, []);
});
