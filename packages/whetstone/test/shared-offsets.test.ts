// The blob's rule that an offset two features need is defined once, in
// blob/game.h ("Shared blob code" in CLAUDE.md). A number alone says little
// (0x10 is in many structs), so a name's first word tells which struct it's of,
// and the same hex number in the same struct under two files is one defined
// twice. An offset whose name doesn't start with its struct isn't seen.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const blobDir = fileURLToPath(new URL("../blob", import.meta.url));

/** The struct a name's first word is of. */
const STRUCTS: Record<string, string> = {
  UNIT: "unit",
  HUNTER: "hunter",
  H: "hunter",
  MONSTER: "monster",
  NPC: "npc",
  PERSON: "npc",
  QUEST: "quest",
  Q: "quest",
  GOAL: "goal",
  TRACK: "track",
  T: "track",
  HUD: "hud",
  PRINTER: "printer",
  MANAGER: "manager",
  VIEW: "view",
  GFX: "gfx",
  SAVE: "save",
  SESSION: "session",
  LINK: "link",
  NET: "net",
};
/** What a hunter, a monster and a villager have in common is a unit's. */
const UNITS = ["hunter", "monster", "npc"];

interface Offset {
  file: string;
  name: string;
  value: number;
}

function offsetsIn(file: string, text: string): Offset[] {
  // Hex only: the blob writes counts and choices in decimal.
  const defines = text.matchAll(
    /^[ \t]*#define[ \t]+(\w+)[ \t]+(0x[\da-f]+)[ \t]*(?:\/[*/].*)?$/gim,
  );
  return [...defines].map(([, name, value]) => ({ file, name: name!, value: Number(value) }));
}

function sameStruct(a: string, b: string): boolean {
  const [first, second] = [a, b].map((name) => name.split("_")[0]!);
  // S_ is the session's in one file and a screen's in others: only SESSION_ tells.
  if ([first, second].sort().join() === "S,SESSION") return true;
  const [one, two] = [STRUCTS[first!], STRUCTS[second!]];
  if (!one || !two) return false;
  return (
    one === two ||
    (one === "unit" && UNITS.includes(two)) ||
    (two === "unit" && UNITS.includes(one))
  );
}

/** Each pair defined twice, as "file NAME = file NAME". */
function definedTwice(offsets: Offset[]): string[] {
  return offsets.flatMap((a, k) =>
    offsets
      .slice(k + 1)
      .filter((b) => a.value === b.value && a.file !== b.file && sameStruct(a.name, b.name))
      .map((b) =>
        [a, b]
          .map((o) => `${o.file} ${o.name}`)
          .sort()
          .join(" = "),
      ),
  );
}

/** Not one offset, though the names look it. */
const DIFFERENT = new Set<string>([
  // The quest file's first word, and where the file is in the quest object.
  "event-quests.c QUEST_MAGIC = game.h QUEST_HEADER",
  // A member's, and the net code's state.
  "game.h NET_MEMBER_RECORD = hunt-rejoin.c NET_EVENTS",
  // The party session's, and the info window's page.
  "game.h SESSION_HUNTERS = weapon-tree.c S_PAGE",
  // A villager has these where a fighter has others.
  "game.h UNIT_HIT_BY = poogie-follow.c NPC_NEXT",
  "game.h UNIT_TYPE = peddler-pack.c NPC_MODEL",
]);

/** From before this test. Take a line out as its offset moves to game.h; add none. */
const OLD = new Set<string>([
  "book.h HUD_TEX = pact-window.c HUD_TEX",
  "book.h HUD_TEX = perks.c HUD_TEX",
  "pact-window.c HUD_TEX = perks.c HUD_TEX",
  "chef-duel.c TRACK_ID = village-night.c TRACK_ID",
  "chef-duel.c VIEW_EYE = photo.c VIEW_EYE",
  "chef-duel.c VIEW_EYE = see-through.c VIEW_EYE",
  "photo.c VIEW_EYE = see-through.c VIEW_EYE",
  "chef-duel.c VIEW_TARGET = photo.c VIEW_TARGET",
  "chef-duel.c VIEW_TARGET = see-through.c VIEW_LOOK",
  "photo.c VIEW_TARGET = see-through.c VIEW_LOOK",
  "endless.c HUD_TIME = hunt-stats.c HUD_REWARD_TIME",
  "frames60.c GFX_END = game.h GFX_LIST_END",
  "frames60.c VIEW_AT = village-ghosts.c VIEW",
  "game.h GOAL_SET = pact.c GOAL_USED",
  "game.h HUNTER_STEP = new-gestures.c UNIT_STEP",
  "game.h NPC_ROLE = poogie-follow.c NPC_ID",
  "game.h NPC_ROLE = town-felyne.h PERSON",
  "poogie-follow.c NPC_ID = town-felyne.h PERSON",
  "overrun.c Q_GOAL_LEFT = swarm.c Q_GOAL_LEFT",
  "overrun.c Q_GOAL_SET = swarm.c Q_GOAL_SET",
]);

test("no offset of a game struct is defined in two files of the blob", () => {
  const files = readdirSync(blobDir, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.[ch]$/.test(file))
    .sort();
  const found = definedTwice(
    files.flatMap((file) => offsetsIn(file, readFileSync(path.join(blobDir, file), "utf8"))),
  );
  assert.deepEqual(
    found.filter((pair) => !DIFFERENT.has(pair) && !OLD.has(pair)),
    [],
    "defined twice: keep one, in blob/game.h, and use its name in both files. If they're of " +
      "different structs, name one by its own, or list the pair in DIFFERENT with the reason",
  );
  const gone = [...DIFFERENT, ...OLD].filter((pair) => !found.includes(pair));
  assert.deepEqual(gone, [], "no longer defined twice: take it off this test's list");
});

test("the offsets hunt rejoin's reviews found defined twice are caught", () => {
  const twice = (ours: string, theirs: string) =>
    definedTwice([
      ...offsetsIn("a.c", `#define ${ours}`),
      ...offsetsIn("game.h", `#define ${theirs}`),
    ]).length;
  assert.equal(twice("TRACK_COUNT 0x1e", "T_COUNT 0x1e /* u8 */"), 1);
  assert.equal(twice("Q_ENDS 0x110", "Q_READY 0x110"), 1);
  assert.equal(twice("MONSTER_RECORD 0x4ac", "MONSTER_ID 0x4AC"), 1);
  assert.equal(twice("S_OWN 0x23", "SESSION_OWN 0x23"), 1);
  assert.equal(twice("Q_PHASE 0x20", "Q_SMALL_SET 0x20"), 1);
  assert.equal(twice("HUNTER_STEP 0x1d5", "UNIT_STEP 0x1d5"), 1);
  // Other structs, a hunter's own part and a monster's, and a count.
  assert.equal(twice("GOAL_SET 0x10", "QUEST_TIME 0x10"), 0);
  assert.equal(twice("HUNTER_PRESSED 0x484", "MONSTER_HITS 0x484"), 0);
  assert.equal(twice("HUNTER_MOST 16", "UNIT_FLAGS 0x10"), 0);
});
