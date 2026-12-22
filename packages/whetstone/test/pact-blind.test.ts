/** The Hunter's Pact's Blind (blob/pact-keep.c): the HUD is off from the window's close until the quest is over. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { findBlindSite, HUD_OFF_WORDS } from "../src/patches/pact.js";
import { elfWith, VADDR } from "./game.js";
import { B, EXTERNS, HUD, QUEST, next, offers, quest, seal, take } from "./pact-harness.js";
import { JACKPOT, penalty, questOffering, weightOf } from "./pact-helpers.js";
import { type Region, openDisc, realDisc } from "./real-discs.js";

const BLIND = /^Blind/;
/** The HUD's own off switch (blob/game.h HUD_OFF). */
const HUD_OFF = HUD + 0x5dc;
/** Its copy for the frame, which the game leaves 0 (the HUD on) while L is held. */
const HUD_OFF_NOW = HUD + 0x5db;

/** A quest with Blind sealed (and nothing else), the HUD's switch at `was` before the seal. */
function blinded(was = 0) {
  const { q } = questOffering(penalty(BLIND));
  q.cpu.setU8(HUD_OFF, was);
  take(q, penalty(BLIND));
  return q;
}

test("Blind: a weight-3 pact, never a jackpot, offered on any quest", () => {
  const { q } = questOffering(penalty(BLIND));
  const card = offers(q.frame()).find(penalty(BLIND))!;
  assert.equal(card.penalty, "Blind: your HUD is hidden");
  assert.equal(weightOf(card), 3);
  assert.ok(!JACKPOT.test(card.penalty));
  questOffering(penalty(BLIND), 1, "delivery", quest());
});

test("Blind turns the HUD off once the window has closed, every frame, so the game's Options can't turn it on", () => {
  const { q } = questOffering(penalty(BLIND));
  const list = offers(q.frame());
  list.forEach((o, k) => {
    if (k > 0) q.press(B.right);
    if (penalty(BLIND)(o)) q.press(B.cross);
  });
  q.frame();
  assert.equal(q.cpu.u8(HUD_OFF), 0, "not while the window is open");
  seal(q);
  assert.equal(q.cpu.u8(HUD_OFF), 0, "not while the sealing shows");
  for (let k = 0; k < 100 && !q.cpu.u8(HUD_OFF); k++) q.frame();
  assert.equal(q.cpu.u8(HUD_OFF), 1, "off once it closes");
  q.cpu.setU8(HUD_OFF, 0); // the player turns it back on
  q.frame();
  assert.equal(q.cpu.u8(HUD_OFF), 1);
});

test("Blind gives the HUD back once the quest is over, as it was", () => {
  for (const was of [0, 1]) {
    const q = blinded(was);
    q.frame();
    assert.equal(q.cpu.u8(HUD_OFF), 1);
    q.cpu.setU8(QUEST, 1); // completed, or timed out
    q.frame();
    assert.equal(q.cpu.u8(HUD_OFF), was, `was ${was}`);
    q.frame();
    assert.equal(q.cpu.u8(HUD_OFF), was, `stays ${was}`);
  }
});

test("Blind gives the HUD back when the quest is left before it's over", () => {
  const q = blinded();
  q.frame();
  assert.equal(q.cpu.u8(HUD_OFF), 1);
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task"));
  q.frame(0, false);
  assert.equal(q.cpu.u8(HUD_OFF), 0);
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  // The next quest, without Blind, leaves the switch alone.
  next(q, 7);
  seal(q);
  for (let k = 0; k < 100; k++) q.frame();
  q.cpu.setU8(HUD_OFF, 1);
  q.frame();
  assert.equal(q.cpu.u8(HUD_OFF), 1);
});

test("without Blind, the HUD's switch is the game's", () => {
  const { q } = questOffering(penalty(/^Monsters'/));
  take(q, penalty(/^Monsters'/));
  for (const v of [0, 1, 0]) {
    q.cpu.setU8(HUD_OFF, v);
    q.frame();
    assert.equal(q.cpu.u8(HUD_OFF), v);
  }
});

const OPTIONS = 9;
const OPTIONS_CURSOR = HUD + 0x57f;
const REFUSED = 0x15;

test("while Blind hides the HUD, the START menu's Options work, but not on the HUD's row", () => {
  const q = blinded();
  q.frame();
  q.cpu.setU8(OPTIONS_CURSOR, 0);
  for (const b of [B.left, B.right]) {
    q.menuRun(OPTIONS, b);
    assert.equal(q.ranWith(), 0, "left and right kept from the HUD's row");
    assert.deepEqual(q.sounds(), [REFUSED]);
  }
  q.menuRun(OPTIONS, B.down);
  assert.equal(q.ranWith(), B.down, "up and down still move");
  assert.deepEqual(q.sounds(), []);
  q.menuRun(OPTIONS, B.cross);
  assert.equal(q.ranWith(), B.cross);
  // Another row: its setting turns.
  q.cpu.setU8(OPTIONS_CURSOR, 2);
  q.menuRun(OPTIONS, B.right);
  assert.equal(q.ranWith(), B.right);
  assert.deepEqual(q.sounds(), []);
  // Moving onto the HUD's row as it turns: kept out too.
  q.cpu.setU8(OPTIONS_CURSOR, 1);
  q.menuRun(OPTIONS, B.up | B.left);
  assert.equal(q.ranWith(), B.up);
  // Another entry with left or right: the game's.
  q.cpu.setU8(OPTIONS_CURSOR, 0);
  q.menuRun(0, B.left);
  assert.equal(q.ranWith(), B.left);
});

test("the HUD's row turns again once the quest is over, and without Blind", () => {
  const q = blinded();
  q.frame();
  q.cpu.setU8(OPTIONS_CURSOR, 0);
  q.cpu.setU8(QUEST, 1);
  q.frame();
  q.menuRun(OPTIONS, B.right);
  assert.equal(q.ranWith(), B.right, "quest over");
  const { q: other } = questOffering(penalty(/^Monsters'/));
  take(other, penalty(/^Monsters'/));
  other.cpu.setU8(OPTIONS_CURSOR, 0);
  other.menuRun(OPTIONS, B.left);
  assert.equal(other.ranWith(), B.left, "no Blind");
  assert.deepEqual(other.sounds(), []);
});

/** The HUD update's call right after it sets `HUD_OFF_NOW`, as with L held: what the draws after it see. */
function heldL(q: ReturnType<typeof blinded>): number {
  q.cpu.setU8(HUD_OFF_NOW, 0);
  assert.ok(!q.call(EXTERNS.rf_pact_hud_off_set, HUD), "the game's own still runs");
  return q.cpu.u8(HUD_OFF_NOW);
}

test("Blind keeps the HUD off while L is held, until the quest is over", () => {
  const q = blinded();
  q.frame();
  assert.equal(heldL(q), 1);
  q.cpu.setU8(HUD_OFF_NOW, 0);
  q.call(EXTERNS.rf_pact_map_test, HUD, 0);
  assert.equal(q.cpu.u8(HUD_OFF_NOW), 0, "only that call");
  q.cpu.setU8(QUEST, 1);
  q.frame();
  assert.equal(heldL(q), 0, "quest over");
});

test("without Blind, L shows the HUD as the game has it", () => {
  const { q } = questOffering(penalty(/^Monsters'/));
  take(q, penalty(/^Monsters'/));
  q.frame();
  assert.equal(heldL(q), 0);
});

test("the HUD update's call isn't found where its code differs, or is there twice", () => {
  const words: number[] = [...HUD_OFF_WORDS];
  const at = VADDR + 0x100;
  const found = findBlindSite(elfWith([[at, words]]));
  assert.ok(typeof found !== "string", String(found));
  assert.equal(found.call, at + 14 * 4);
  const copy = [at + 0x100, words] as [number, number[]];
  assert.match(String(findBlindSite(elfWith([[at, words], copy]))), /doesn't match/);
  words[6] = 0;
  assert.match(String(findBlindSite(elfWith([[at, words]]))), /doesn't match/);
  assert.match(String(findBlindSite(Buffer.alloc(0x100))), /isn't an ELF/);
});

for (const name of ["EU", "US", "JP", "FUC"] as Region[]) {
  const disc = realDisc(name);
  test(`${name}: the HUD update's call is found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = findBlindSite(game.eboot!);
    assert.ok(typeof found !== "string", String(found));
    if (name === "EU") {
      assert.deepEqual(found, { call: 0x0883f5b8, target: EXTERNS.rf_pact_hud_off_set });
    }
  });
}
