import assert from "node:assert/strict";
import { test } from "node:test";
import { HAS_SKILL_SIGNATURE, findSkillList } from "../src/patches/pact.js";
import {
  amount,
  B,
  closeWindow,
  COMRADE_UNIT,
  EXTERNS,
  HUNTER,
  jackpot,
  Kind,
  next,
  offers,
  penalty,
  PERK,
  perked,
  Quest,
  quest,
  QUEST,
  questOffering,
  questOfferingIn,
  questText,
  seal,
  setSkillsFound,
  SKILL_LIST,
  take,
  UNIT_MANAGER,
} from "./pact-harness.js";

// ---------------------------------------------------------------------------
// Cursed: a negative armor skill, written into the hunter's active skills.

const SKILLS = HUNTER + SKILL_LIST;
const cursed = penalty(/^Cursed: /);
/** The curse pool, by weight, as blob/pact.c's `curses` names them; their activation IDs. */
const CURSES: Record<string, { weight: number; skill: number }> = {
  "Attack Down (Large)": { weight: 1, skill: 0x51 },
  "Defense -40": { weight: 1, skill: 0x57 },
  "Hunger Increase Hi": { weight: 1, skill: 0x49 },
  "Recovery Speed -2": { weight: 1, skill: 0x1a },
  "Sharpening Half": { weight: 1, skill: 0x27 },
  "Reloading Speed -3": { weight: 1, skill: 0x34 },
  Taunt: { weight: 1, skill: 0x10 },
  "Reckless Abandon -3": { weight: 2, skill: 0x25 },
  "Constitution -2": { weight: 2, skill: 0xcc },
  "Flat Footed": { weight: 2, skill: 0xa9 },
  Worry: { weight: 2, skill: 0xa5 },
  "Faint Duration x2": { weight: 2, skill: 0x09 },
};
const curseOf = (o: { penalty: string }) => CURSES[o.penalty.replace(/^Cursed: /, "")];
const skills = (q: Quest) => [0, 1, 2, 3, 4, 5].map((k) => q.cpu.u8(SKILLS + k));
/** A Felyne Comrade along, in unit slot 1 (Solo's test). */
function comrade(q: Quest) {
  q.cpu.setU32(UNIT_MANAGER + 0xc, HUNTER);
  q.cpu.setU32(UNIT_MANAGER + 0x10, COMRADE_UNIT);
  q.cpu.setU32(COMRADE_UNIT + 0x1e8, 12);
  return q;
}
/** The curses a run of quests offers, by name. */
function cursesOffered(q: Quest, quests = 600, kind: Kind = "hunt") {
  const seen = new Set<string>();
  for (let n = 1; n < quests; n++) {
    for (const o of next(q, n, 1, kind).filter(cursed))
      seen.add(o.penalty.replace(/^Cursed: /, ""));
  }
  return seen;
}

test("Cursed names a skill from its weight's pool, and pays as its weight does", () => {
  const q = comrade(quest());
  const seen = new Set<string>();
  for (let n = 1; n < 800; n++) {
    for (const o of next(q, n).filter(cursed)) {
      const curse = curseOf(o);
      assert.ok(curse, `${o.penalty} is in the pool`);
      seen.add(o.penalty);
      if (/^Zenny/.test(o.reward)) assert.equal(amount(o), [600, 1200, 2400][curse.weight - 1]);
    }
  }
  // A gunner who isn't a bowgunner: neither the whetstone's nor the reload's.
  for (const name of Object.keys(CURSES)) {
    const offered = seen.has(`Cursed: ${name}`);
    assert.equal(offered, !/Sharpening|Reloading/.test(name), name);
  }
});

test("Cursed writes its skill into a free slot of the hunter's skills, and the others stay", () => {
  const q = quest();
  q.cpu.load(SKILLS, [0x0000_4e4c]); // two skills of the hunter's own: Attack Up (Small), (Large)
  const list = take(questOfferingIn(q, penalty(/^Cursed: (?!Attack)/)).q, cursed);
  const curse = curseOf(list.find(cursed)!)!;
  assert.deepEqual(skills(q), [0x4c, 0x4e, curse.skill, 0, 0, 0]);
  q.frame();
  assert.deepEqual(skills(q), [0x4c, 0x4e, curse.skill, 0, 0, 0], "once");
});

test("Cursed is written again if the game rebuilds the hunter's skills, and taken out when the quest is over", () => {
  const { q } = questOffering(cursed);
  const curse = curseOf(take(q, cursed).find(cursed)!)!;
  assert.equal(skills(q)[0], curse.skill);
  q.cpu.load(SKILLS, [0x0000_0052]); // rebuilt from the armor: Defense +20 alone
  q.frame();
  assert.deepEqual(skills(q), [0x52, curse.skill, 0, 0, 0, 0]);
  q.cpu.setU8(QUEST, 1); // completed
  q.frame();
  assert.deepEqual(skills(q), [0x52, 0, 0, 0, 0, 0]);
  q.frame();
  assert.deepEqual(skills(q), [0x52, 0, 0, 0, 0, 0], "and stays out");
});

test("Cursed comes out of the hunter's skills when the quest is left before it's over", () => {
  const { q } = questOffering(cursed);
  const curse = curseOf(take(q, cursed).find(cursed)!)!;
  q.frame();
  assert.equal(skills(q)[0], curse.skill);
  // Abandoned: back to the village, where lobby_task loads in game_task's place.
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task"));
  q.frame(0, false);
  assert.deepEqual(skills(q), [0, 0, 0, 0, 0, 0]);
  q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
});

test("Cursed not taken leaves the hunter's skills alone", () => {
  const { q } = questOffering(cursed);
  take(q, (o) => !cursed(o));
  q.frame();
  assert.deepEqual(skills(q), [0, 0, 0, 0, 0, 0]);
});

test("the quest's details name the curse", () => {
  const { q } = questOffering(cursed);
  const text = questText(q);
  const list = take(q, cursed);
  const curse = list.find(cursed)!;
  assert.match(text.details()[0]!, new RegExp(`^${curse.penalty.replace(/[()+]/g, "\\$&")}\n★ `));
});

test("Cursed isn't offered where the hunter's skills weren't found, or none is free", () => {
  setSkillsFound(false);
  try {
    assert.deepEqual(cursesOffered(quest(), 300), new Set());
  } finally {
    setSkillsFound(true);
  }
  const full = quest();
  full.cpu.load(SKILLS, [0x3d3c_3b3a, 0x0000_3f3e]); // six of the hunter's own
  assert.deepEqual(cursesOffered(full, 300), new Set());
});

test("Cursed skips a skill whose tree the hunter's armor already gives, or that another skill the game asks first would beat", () => {
  const own = (skill: number) => {
    const q = quest();
    q.cpu.setU8(SKILLS, skill);
    return cursesOffered(q);
  };
  // Attack Up (Small): no Attack Down; the rest of its weight still come.
  const attack = own(0x4c);
  assert.ok(!attack.has("Attack Down (Large)"));
  assert.ok(attack.has("Defense -40"));
  // Attack Down of its own: the curse would cost nothing more.
  assert.ok(!own(0x4f).has("Attack Down (Large)"));
  // Stellar Hunter, which the attack code asks before Attack Down.
  assert.ok(!own(0xd1).has("Attack Down (Large)"));
  // Emboldened, which the attack and defense code ask before Worry.
  const emboldened = own(0xd3);
  assert.ok(!emboldened.has("Worry"));
  assert.ok(emboldened.has("Faint Duration x2"));
});

test("Cursed's whetstone and reload skills only for a Blademaster and a bowgunner", () => {
  const blade = quest();
  blade.cpu.setU8(HUNTER + 0x4e9, 5);
  const melee = cursesOffered(blade);
  assert.ok(melee.has("Sharpening Half"));
  assert.ok(!melee.has("Reloading Speed -3"));
  const gun = quest();
  gun.cpu.setU8(HUNTER + 0x4e9, 6);
  const bowgun = cursesOffered(gun);
  assert.ok(bowgun.has("Reloading Speed -3"));
  assert.ok(!bowgun.has("Sharpening Half"));
});

test("Cursed's Taunt and Faint Duration only with a large monster, and Taunt with a Comrade", () => {
  const delivery = cursesOffered(comrade(quest()), 600, "delivery");
  assert.ok(!delivery.has("Taunt"));
  assert.ok(!delivery.has("Faint Duration x2"));
  assert.ok(delivery.has("Worry"), [...delivery].join(", "));
  // Alone, a monster has no one else to go for.
  const alone = cursesOffered(quest());
  assert.ok(!alone.has("Taunt"));
  assert.ok(alone.has("Faint Duration x2"));
  // Nor beside Solo, which keeps the Comrade home.
  const q = comrade(quest());
  let taunts = 0;
  for (let n = 1; n < 800; n++) {
    const list = next(q, n);
    if (!list.some((o) => o.penalty === "Cursed: Taunt")) continue;
    taunts++;
    assert.ok(!list.some(penalty(/^Solo/)), `quest ${n}`);
  }
  assert.ok(taunts > 0);
});

test("Cursed's Recovery Speed never comes beside Glass or Bleeding, which leave no red health", () => {
  const q = perked(PERK.fate); // a jackpot in every hunt's window
  let beside = 0;
  for (let n = 1; n < 1500; n++) {
    const list = next(q, n);
    const jack = list.find(penalty(/^(Glass|Bleeding)/));
    if (!jack) continue;
    const curse = list.find(cursed);
    if (curse) beside++;
    assert.notEqual(curse?.penalty, "Cursed: Recovery Speed -2", `quest ${n}`);
  }
  assert.ok(beside > 0, "curses still come beside them");
});

test("Second Look draws a curse again from its weight's pool, and the seal writes the new one", () => {
  const q = perked(PERK.look);
  let again = 0;
  for (let n = 1; n < 1500 && again < 5; n++) {
    q.cpu.load(SKILLS, [0, 0]); // the game builds the hunter afresh for each quest
    const before = next(q, n);
    const k = before.findIndex(cursed);
    if (k < 0) continue;
    for (let j = 0; j < k; j++) q.press(B.right);
    q.frame(B.square);
    const after = offers(q.frame());
    if (!cursed(after[k]!)) continue;
    assert.ok(curseOf(after[k]!), after[k]!.penalty);
    if (after[k]!.penalty === before[k]!.penalty) continue;
    again++;
    q.press(B.cross);
    seal(q);
    closeWindow(q);
    assert.equal(skills(q)[0], curseOf(after[k]!)!.skill);
  }
  assert.ok(again > 0, "a curse drawn again as another");
});

test("Second Look never draws Solo beside a Taunt, nor a curse that names no skill", () => {
  // Attack Up, Defense +20, Hunger Halved and Recovery Speed +1: Taunt is the only one-star curse left.
  const own = [0x1746_524c, 0];
  const q = comrade(perked(PERK.look));
  let beside = 0;
  for (let n = 1; n < 4000 && beside < 30; n++) {
    q.cpu.load(SKILLS, own);
    const before = next(q, n);
    // Beside a Taunt, or a Solo, which leaves no one-star curse: another card drawn again.
    const at = before.findIndex((o) => o.penalty === "Cursed: Taunt" || /^Solo/.test(o.penalty));
    if (at < 0) continue;
    const k = at === 0 ? 1 : 0;
    for (let j = 0; j < k; j++) q.press(B.right);
    q.frame(B.square);
    const after = offers(q.frame());
    beside++;
    for (const o of after) {
      if (/^Cursed/.test(o.penalty)) assert.ok(curseOf(o), `quest ${n}: ${o.penalty}`);
    }
    assert.ok(
      !(after.some((o) => o.penalty === "Cursed: Taunt") && after.some(penalty(/^Solo/))),
      `quest ${n}: ${after.map((o) => o.penalty).join(", ")}`,
    );
  }
  assert.ok(beside >= 30);
});

test("Gambler's Eye doesn't draw Glass or Bleeding beside Recovery Speed", () => {
  const q = perked(PERK.fate | PERK.look | PERK.gambler);
  let beside = 0;
  for (let n = 1; n < 3000 && beside < 5; n++) {
    const before = next(q, n);
    if (!before.some(penalty(/^Cursed: Recovery/))) continue;
    beside++;
    q.press(B.left); // the last card, the jackpot
    q.frame(B.square);
    const after = offers(q.frame());
    assert.ok(jackpot(after[2]!), after[2]!.penalty);
    assert.doesNotMatch(after[2]!.penalty, /^(Glass|Bleeding)/);
  }
  assert.ok(beside > 0);
});

test("the hunter's skill list is found by has_skill's code, its offset read from it", () => {
  const segment = { offset: 0, vaddr: 0x08804000, size: 0x400 };
  const eboot = (...copies: [number, number[]][]) => {
    const buf = Buffer.alloc(segment.size);
    for (const [at, words] of copies)
      words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at + k * 4));
    return buf;
  };
  assert.equal(findSkillList(eboot([0x100, HAS_SKILL_SIGNATURE]), segment), 0x676);
  const moved = HAS_SKILL_SIGNATURE.map((w, k) => (k === 3 ? 0x90420680 : w));
  assert.equal(findSkillList(eboot([0x40, moved]), segment), 0x680, "wherever the list is");
  assert.equal(
    findSkillList(eboot([0x40, HAS_SKILL_SIGNATURE], [0x200, HAS_SKILL_SIGNATURE]), segment),
    null,
    "two",
  );
  assert.equal(findSkillList(eboot(), segment), null, "none");
  // The words the curses rest on: a byte's ID, and six slots.
  for (const [k, w] of [
    [0, 0x30a3ffff],
    [8, 0x28a20005],
  ] as const) {
    const changed = HAS_SKILL_SIGNATURE.map((x, j) => (j === k ? w : x));
    assert.equal(findSkillList(eboot([0x100, changed]), segment), null, `word ${k}`);
  }
});
