// The numbers hunt records keep pacts by (blob/pact-share.c, rf_pact_record): they're in saves, in
// files and on the server, so a pact's never changes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readPact } from "../scripts/editor/tables.js";

const PENALTIES =
  "ATK_UP ATK_UP2 ATK_UP3 THIRD_TIME FIFTH_TIME ONE_CART NO_SUPPLIES FRAIL WEARY DULL BRITTLE " +
  "DELIVER_MORE DELIVER_DOUBLE HUNTED UNSEEN BREAK QUOTA FUMBLE DRY FRENZY FRENZY2 NO_FLASH NO_TRAPS " +
  "NO_COMBINE LIGHT_PACK JAMMED NO_SHOTS SOLO CURSE CURSE2 CLOAKED CLOAKED2 CLOAKED3 CAPTURE_ONLY " +
  "ADDED ADDED2 SOULLINK SOULLINK2 THIRST INFESTED INSTINCT NO_MEAL";
const JACKPOTS = "GLASS EXHAUSTED BLEEDING LOST_POUCH CLEAN BRAWL";

test("a pact keeps its number in hunt records: new ones go after the others of their kind", () => {
  const pact = readPact(readFileSync(new URL("../blob/pact.c", import.meta.url), "utf8"));
  const jackpots = pact.jackpots.map((j) => j.id);
  const penalties = pact.penalties.map((p) => p.id).filter((id) => !jackpots.includes(id));
  const add = "a new one goes at the end of its list, here and in pact.c";
  assert.deepEqual(penalties, PENALTIES.split(" "), add);
  assert.deepEqual(jackpots, JACKPOTS.split(" "), add);
});
