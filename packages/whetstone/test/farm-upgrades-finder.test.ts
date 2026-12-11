import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { type GameData, type LoadedOverlay, loadGame } from "../src/game/load.js";
import { prepareFarmUpgrades } from "../src/patches/farm-upgrades.js";
import { memorySource } from "./fixtures.js";
import { RENOVATE } from "./farm-harness.js";
import { type Region, realDisc } from "./real-discs.js";

function load(region: Region) {
  const overlay = new OverlaySource(memorySource(readFileSync(realDisc(region).path)));
  return loadGame(overlay, new PatchableImage(overlay).iso);
}
/** EU's, kept for the tests that edit it; the other discs are let go after their test. */
let eu: Promise<GameData> | undefined;
const game = (region: Region) => (region === "EU" ? (eu ??= load("EU")) : load(region));

/** The finder's refusal, or "found" (its result holds the overlays, too big for a failure's message). */
const why = (found: ReturnType<typeof prepareFarmUpgrades>) =>
  typeof found === "string" ? found : "found";

/** `lobby` with its code replaced by `edit(copy)`. */
function edited(lobby: LoadedOverlay, edit: (code: Buffer, base: number) => void): LoadedOverlay {
  const code = Buffer.from(lobby.ovl.reader.buf);
  edit(code, lobby.ovl.loadBase);
  const reader: typeof lobby.ovl.reader = Object.assign(Object.create(lobby.ovl.reader), {
    buf: code,
  });
  const ovl: typeof lobby.ovl = Object.assign(Object.create(lobby.ovl), { reader });
  return { ...lobby, ovl };
}

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: the Renovate menu is found`, { skip: disc.skip }, async () => {
    const g = await game(region);
    const found = prepareFarmUpgrades(g.lobbyTask, g.gameTask);
    assert.notEqual(typeof found, "string", String(found));
    if (typeof found === "string") return;
    if (region === "EU") {
      for (const [name, at] of Object.entries(RENOVATE)) {
        assert.equal(found.externs[name], at, name);
      }
    }
    assert.equal(found.externs.rf_renovate_about, found.externs.rf_renovate_name! + 16);
  });
}

const EU = realDisc("EU");

test("EU: a second pair of text wrappers is refused", { skip: EU.skip }, async () => {
  const g = await game("EU");
  const found = prepareFarmUpgrades(g.lobbyTask, g.gameTask);
  if (typeof found === "string") return assert.fail(found);
  const name = found.externs.rf_renovate_name!;
  const lobby = edited(g.lobbyTask, (code, base) => {
    // The pair again, its jumps pointed at the same text, over the code's last 8 words.
    const from = name - base;
    const to = (code.length & ~3) - 32;
    code.copy(code, to, from, from + 32);
  });
  assert.equal(
    why(prepareFarmUpgrades(lobby, g.gameTask)),
    "this game's Renovate menu doesn't match",
  );
});

test(
  "EU: text wrappers that jump to different functions are refused",
  { skip: EU.skip },
  async () => {
    const g = await game("EU");
    const found = prepareFarmUpgrades(g.lobbyTask, g.gameTask);
    if (typeof found === "string") return assert.fail(found);
    const name = found.externs.rf_renovate_name!;
    const lobby = edited(g.lobbyTask, (code, base) => {
      const j = name - base + 20; // the description wrapper's `j text`
      code.writeUInt32LE(code.readUInt32LE(j) + 1, j);
    });
    assert.equal(
      why(prepareFarmUpgrades(lobby, g.gameTask)),
      "this game's Renovate menu doesn't match",
    );
  },
);
