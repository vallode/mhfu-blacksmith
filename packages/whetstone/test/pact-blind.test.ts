/** The Hunter's Pact's Blind (blob/pact-keep.c): the HUD is off from the window's close until the quest is over. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { B, EXTERNS, HUD, QUEST, next, offers, quest, seal, take } from "./pact-harness.js";
import { JACKPOT, penalty, questOffering, weightOf } from "./pact-helpers.js";

const BLIND = /^Blind/;
/** The HUD's own off switch (blob/game.h HUD_OFF). */
const HUD_OFF = HUD + 0x5dc;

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
