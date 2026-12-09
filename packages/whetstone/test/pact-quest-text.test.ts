import assert from "node:assert/strict";
import { test } from "node:test";
import {
  QUEST,
  HEADER,
  LARGE,
  quest,
  seal,
  take,
  next,
  questOffering,
  penalty,
  reward,
  amount,
  goals,
  questText,
} from "./pact-harness.js";

test("a delivery asks for more: the quest's goal, which the game checks, and the file's target", () => {
  const { q } = questOffering(penalty(/^Deliver twice/), 1, "delivery");
  // Three delivered already: the game works out what's left from the count as set.
  q.cpu.setU16(QUEST + 0x72e, 7);
  take(q, penalty(/^Deliver twice/));
  assert.deepEqual(goals(q), [
    [
      [0x12, 300, 17],
      [0x11, LARGE, 1],
    ],
    [
      [0x12, 300, 20],
      [0x11, LARGE, 1],
    ],
  ]);
  assert.equal(q.cpu.u16(HEADER + 0x72), 20);
  const half = questOffering(penalty(/^Deliver 50%/), 1, "delivery").q;
  take(half, penalty(/^Deliver 50%/));
  assert.deepEqual(goals(half)[1]![0], [0x12, 300, 15]);
  assert.deepEqual(goals(half)[0]![0], [0x12, 300, 15]);
  assert.equal(half.cpu.u16(HEADER + 0x72), 15);
  // A delivery without a large monster never offers monster penalties.
  for (let n = 1; n < 100; n++) {
    for (const o of next(q, 5000 + n, 1, "delivery")) assert.doesNotMatch(o.penalty, /^Monsters/);
  }
});

test("the goal line says the new number, in each language's digits", () => {
  const { q } = questOffering(penalty(/^Deliver twice/), 1, "delivery");
  const lines = {
    en: "Deliver 10 Mountain\nHerbs",
    de: "10 Gebirgskräuter abliefern",
    jp: "雪山草１０本の納品",
    none: "Deliver the herbs",
    two: "Area 2: deliver 10",
  };
  const order = ["jp", "en", "de", "en", "two", "none", "en"] as const;
  const table = 0x880;
  let at = 0x900;
  const blockOf: Record<string, number> = {};
  for (const [k, line] of Object.entries(lines)) {
    const block = at;
    q.cpu.fill(HEADER + block, 0x20, 0);
    q.cpu.write(HEADER + block + 0x20, Buffer.from(line + "\0"));
    q.cpu.setU32(HEADER + block + 4, block + 0x20);
    blockOf[k] = block;
    at += 0x60;
  }
  order.forEach((k, n) => q.cpu.setU32(HEADER + table + n * 4, blockOf[k]!));
  q.cpu.setU32(HEADER + 0x60, table);
  take(q, penalty(/^Deliver twice/));
  const goal = (n: number) => {
    const block = q.cpu.u32(HEADER + table + n * 4);
    const bytes = q.cpu.bytes((HEADER + q.cpu.u32(HEADER + block + 4)) >>> 0, 200);
    return bytes.subarray(0, bytes.indexOf(0)).toString("utf8");
  };
  assert.deepEqual(
    order.map((_, n) => goal(n)),
    [
      "雪山草２０本の納品",
      "Deliver 20 Mountain\nHerbs",
      "20 Gebirgskräuter abliefern",
      "Deliver 20 Mountain\nHerbs",
      "Area 2: deliver 20",
      "Deliver the herbs",
      "Deliver 20 Mountain\nHerbs",
    ],
  );
  // The same line is made once: the English blocks share it.
  const offset = (n: number) => q.cpu.u32(HEADER + q.cpu.u32(HEADER + table + n * 4) + 4);
  assert.equal(offset(1), offset(3));
  assert.equal(offset(5), blockOf.none! + 0x20, "a line without the number stays");
});

test("the goal lines fit EU's longest, five languages; a line too long to copy stays", () => {
  const { q } = questOffering(penalty(/^Deliver twice/), 1, "delivery");
  // Five lines of 55 bytes and their ends: 280, more than 256 in all.
  const lines = ["E", "D", "F", "S", "I"].map((c) => `Deliver 10 ${c.repeat(44)}`);
  lines.push(`Deliver 10 ${"L".repeat(170)}`);
  const table = 0x880;
  lines.forEach((line, n) => {
    const block = 0x900 + n * 0x100;
    q.cpu.fill(HEADER + block, 0x20, 0);
    q.cpu.write(HEADER + block + 0x20, Buffer.from(line + "\0"));
    q.cpu.setU32(HEADER + block + 4, block + 0x20);
    q.cpu.setU32(HEADER + table + n * 4, block);
  });
  q.cpu.setU32(HEADER + table + 24, 0x900);
  q.cpu.setU32(HEADER + 0x60, table);
  take(q, penalty(/^Deliver twice/));
  const goal = (n: number) => {
    const block = q.cpu.u32(HEADER + table + n * 4);
    const bytes = q.cpu.bytes((HEADER + q.cpu.u32(HEADER + block + 4)) >>> 0, 400);
    return bytes.subarray(0, bytes.indexOf(0)).toString("utf8");
  };
  assert.deepEqual(
    [0, 1, 2, 3, 4].map(goal),
    lines.slice(0, 5).map((l) => l.replace("10", "20")),
  );
  assert.equal(goal(5), lines[5], "too long: left as it was");
});

test("a goal line after the buffer is exactly full stays", () => {
  const { q } = questOffering(penalty(/^Deliver twice/), 1, "delivery");
  // Two lines of 159 bytes and their ends fill all 320; the third is only the number.
  const lines = [`10 ${"E".repeat(156)}`, `10 ${"D".repeat(156)}`, "10"];
  const table = 0x880;
  q.cpu.fill(HEADER + table, 28, 0);
  lines.forEach((line, n) => {
    const block = 0x900 + n * 0x100;
    q.cpu.fill(HEADER + block, 0x20, 0);
    q.cpu.write(HEADER + block + 0x20, Buffer.from(line + "\0"));
    q.cpu.setU32(HEADER + block + 4, block + 0x20);
    q.cpu.setU32(HEADER + table + n * 4, block);
  });
  q.cpu.setU32(HEADER + 0x60, table);
  take(q, penalty(/^Deliver twice/));
  const offsets = lines.map((_, n) => q.cpu.u32(HEADER + 0x900 + n * 0x100 + 4));
  assert.equal(offsets[1]! - offsets[0]!, 160, "the first two are copied, end to end");
  assert.equal(offsets[2], 0xb20, "no room: left as it was");
});

test("a delivery the quest's goals don't hold changes neither the file nor its text", () => {
  const { q } = questOffering(penalty(/^Deliver twice/), 1, "delivery");
  // Another item in the goals: the game would still ask for 10.
  for (const at of [0x738, 0x728]) q.cpu.setU16(QUEST + at + 4, 301);
  take(q, penalty(/^Deliver twice/));
  assert.equal(q.cpu.u16(HEADER + 0x72), 10);
  assert.deepEqual(goals(q)[1]![0], [0x12, 301, 10]);
});

test("the quest's details list the sealed pact in every language, in place of its description", () => {
  const { q } = questOffering(reward(/^Zenny/));
  const text = questText(q);
  const rest = text.rest();
  const list = take(q, () => true);
  const pact = list.map((o) => `${o.penalty}\n★ ${o.reward}`).join("\n");
  assert.deepEqual(text.details(), Array(7).fill(pact));
  assert.deepEqual(text.rest(), rest, "the fail conditions, other strings and tables as they were");
  // The zenny it lists is what the window showed and the quest now pays on top.
  assert.equal(q.cpu.u32(QUEST + 0x14), 900 + amount(list.find(reward(/^Zenny/))!));
  assert.equal(q.cpu.u16(QUEST + 0x714), 0xffff, "the quest file is read again next time");
});

test("the details list only the pacts taken, and stay as they were without one", () => {
  const { q } = questOffering(penalty(/^One cart/));
  const text = questText(q);
  const list = take(q, penalty(/^One cart/));
  const taken = list.find(penalty(/^One cart/))!;
  assert.equal(text.details()[1], `${taken.penalty}\n★ ${taken.reward}`);
  const none = quest();
  const before = questText(none).details();
  assert.equal(before[1], "It seems that");
  none.frame();
  seal(none);
  none.frame();
  assert.deepEqual(questText(none).details(), before);
});
