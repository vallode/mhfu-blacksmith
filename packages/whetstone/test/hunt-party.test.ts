import assert from "node:assert/strict";
import { test } from "node:test";
import type { Armory, Piece } from "../scripts/hunt/party/armory.js";
import { Clock } from "../scripts/hunt/party/clock.js";
import { plan } from "../scripts/hunt/party/crowd.js";
import type { GameView, Sight } from "../scripts/hunt/party/game.js";

import { incoherent, judge, summary } from "../scripts/hunt/party/judge.js";

/** IDs: 1 to 3 anyone's, 4 a woman's; model is ID × 10. */
const pieces: Piece[] = [
  [0, 0],
  [10, 10],
  [20, 20],
  [30, 30],
  [0, 40],
].map(([man, woman]) => ({
  models: [man!, woman!],
}));
const armory: Armory = {
  armor: { legs: pieces, head: pieces, chest: pieces, arms: pieces, waist: pieces },
  weapons: {
    5: [0, 6, 0].map((type, id) => ({ type, model: id })), // 1 Dual Blades, 2 a Great Sword
    6: [10, 10, 10].map((type, id) => ({ type, model: id + 5 })),
  },
};
const MEN = [1735, 2079, 2420, 2762, 3100]; // PARTS' order

/** A hunter's files, by armor IDs from the legs to the waist and the weapon's model. */
const files = (ids: number[], model: number) => {
  const [legs, head, chest, arms, waist] = ids.map((id, p) => MEN[p]! + id * 10);
  return [legs!, 2047, head!, chest!, arms!, waist!, 3408 + model, 3945];
};

/** Anna and Bobby, each as both see them: Anna as given, Bobby always the same and right. */
function party(anna: Partial<GameView>, seen: Partial<Sight> = {}, bobbys = seen): GameView[] {
  const worn = anna.worn ?? ["5:1", "0:1", "1:3", "2:1", "3:1", "4:1"];
  const sight = (id: string, own: boolean, more: Partial<Sight>): Sight => ({
    id,
    own,
    record: worn,
    unit: worn,
    members: [worn],
    status: 2,
    sex: 0,
    weaponClass: 6,
    area: 0x55,
    files: files([1, 3, 1, 1, 1], 1),
    dyes: [0, 0, 0, 0, 0, 0, 0, 0],
    ...more,
  });
  const other = ["5:1", "0:1", "1:3", "2:1", "3:1", "4:1"];
  const bobby = { record: other, unit: other, members: [other] };
  const none = {
    sex: 0,
    look: null,
    dyes: [0, 0, 0, 0, 0, 0],
    lookWeapon: "-",
    hidesHelmet: false,
  };
  return [
    {
      name: "Anna",
      ...none,
      worn,
      hunters: [sight("a", true, seen), sight("b", false, bobby)],
      ...anna,
    },
    {
      name: "Bobby",
      ...none,
      worn: other,
      hunters: [sight("b", true, bobby), sight("a", false, bobbys)],
    },
  ];
}

test("nothing is wrong when every game draws what each save says", () => {
  assert.deepEqual(judge(party({}), armory), []);
});

test("a look must show over what's worn, in every game", () => {
  const look = [2, 3, 2, 2, 2];
  assert.deepEqual(judge(party({ look }, { files: files(look, 1) }), armory), []);
  const wrong = judge(party({ look }, { files: files([1, 3, 1, 1, 1], 1) }), armory);
  assert.equal(wrong.length, 8);
  assert.equal(wrong[0], "Anna in Anna's game: legs drawn as armor 1; expected armor 2");
  assert.match(wrong[4]!, /^Anna in Bobby's game: legs/);
});

test("a look's dyes must be on each piece, in every game", () => {
  const look = [2, 3, 2, 2, 2];
  const right = { files: files(look, 1), dyes: [0x06, 0, 0x36, 0, 0x90, 0, 0, 0] };
  const anna = { look, dyes: [0x06, 0x36, 0, 0x90, 0, 0] };
  assert.deepEqual(judge(party(anna, right), armory), []);
  assert.deepEqual(
    judge(party(anna, right, { ...right, dyes: [0x06, 0, 0x36, 0x01, 0, 0, 0, 0] }), armory),
    [
      "Anna in Bobby's game: chest dyed 01; expected 00",
      "Anna in Bobby's game: arms dyed 00; expected 90",
    ],
  );
});

test("a look's piece with no model for the sex isn't expected", () => {
  assert.deepEqual(judge(party({ look: [4, 4, 4, 4, 4] }), armory), []);
});

test("a hunter seen as the other sex is wrong, though the models agree with that", () => {
  const anna = { ...files([1, 3, 1, 1, 1], 1) };
  const women = [82 + 10, 2047, 426 + 30, 766 + 10, 1106 + 10, 1439 + 10, anna[6]!, anna[7]!];
  const wrong = judge(party({}, {}, { sex: 1, files: women }), armory);
  assert.equal(wrong[0], "Anna in Bobby's game: is a woman, not a man");
  assert.equal(wrong.length, 6); // and each part's file
});

test("a hunter in none of a game's member lists is said", () => {
  assert.deepEqual(judge(party({}, {}, { members: [] }), armory), [
    "Anna in Bobby's game: in no member list",
  ]);
});

test("a bare part is any skin, but no armor", () => {
  const worn = ["5:1", "0:1", "-", "2:1", "3:1", "4:1"];
  const hair = files([1, 0, 1, 1, 1], 1).map((f, k) => (k === 2 ? 2393 : f));
  assert.deepEqual(judge(party({ worn }, { files: hair }), armory), []);
  assert.match(judge(party({ worn }), armory)[0]!, /head drawn as armor 3; expected none/);
});

test("a Great Sword held as Dual Blades is wrong where it's seen", () => {
  const worn = ["5:2", "0:1", "1:3", "2:1", "3:1", "4:1"];
  const right = { weaponClass: 0, files: files([1, 3, 1, 1, 1], 2) };
  assert.deepEqual(judge(party({ worn }, right), armory), []);
  assert.deepEqual(judge(party({ worn }, right, { ...right, weaponClass: 6 }), armory), [
    "Anna in Bobby's game: holds a Great Sword as a Dual Blades",
  ]);
  const old = { ...right, files: files([1, 3, 1, 1, 1], 1) };
  assert.match(
    judge(party({ worn }, right, old), armory)[0]!,
    /Great Sword drawn as a Dual Blades/,
  );
});

test("for games out of touch, any weapon will do that's used as its model's type", () => {
  assert.deepEqual(incoherent(party({}), armory), []);
  // Bobby's game never heard of Anna's change to a Great Sword: her Dual Blades are whole there.
  const worn = ["5:2", "0:1", "1:3", "2:1", "3:1", "4:1"];
  const right = { weaponClass: 0, files: files([1, 3, 1, 1, 1], 2) };
  const old = { unit: ["5:1", ...worn.slice(1)] };
  assert.deepEqual(incoherent(party({ worn }, right, old), armory), []);
  assert.deepEqual(incoherent(party({ worn }, right, { ...old, weaponClass: 0 }), armory), [
    "Anna in Bobby's game: a Dual Blades used as a Great Sword",
  ]);
  assert.deepEqual(incoherent(party({ worn }, old, right), armory), [
    "Anna in Anna's game: the hunter has weapon 5:1, not 5:2",
  ]);
});

test("for games out of touch, a hunter missing, not drawn or not loaded is still said", () => {
  const loading = files([1, 3, 1, 1, 1], 1).map((f, k) => (k === 6 ? null : f));
  assert.deepEqual(incoherent(party({}, {}, { files: loading }), armory), [
    "Anna in Bobby's game: weapon not loaded",
  ]);
  const unknown = files([1, 3, 1, 1, 1], 90);
  assert.deepEqual(incoherent(party({}, {}, { files: unknown }), armory), [
    "Anna in Bobby's game: a weapon (file 3498) used as a Dual Blades",
  ]);
  assert.deepEqual(incoherent(party({}, {}, { unit: null }), armory), [
    "Anna in Bobby's game: not drawn at all",
  ]);
  const views = party({});
  views[1]!.hunters.pop();
  assert.deepEqual(incoherent(views, armory), ["Anna isn't in Bobby's game"]);
  views[0]!.hunters.shift();
  assert.deepEqual(incoherent(views, armory), ["Anna: no hunter of its own"]);
});

test("gear one game never heard of, a hunter not drawn and one not there are each said", () => {
  const old = ["5:2", "0:1", "1:3", "2:1", "3:1", "4:1"];
  assert.deepEqual(judge(party({}, {}, { record: old, members: [old] }), armory), [
    "Anna in Bobby's game: the record has weapon 5:2, not 5:1",
    "Anna in Bobby's game: the member list has weapon 5:2, not 5:1",
  ]);
  assert.deepEqual(judge(party({}, {}, { unit: null }), armory), [
    "Anna in Bobby's game: not drawn at all",
  ]);
  const views = party({});
  views[1]!.hunters.pop();
  assert.deepEqual(judge(views, armory), ["Anna isn't in Bobby's game"]);
  const loading = files([1, 3, 1, 1, 1], 1).map((f, k) => (k === 3 ? null : f));
  assert.deepEqual(judge(party({}, {}, { files: loading }), armory), [
    "Anna in Bobby's game: chest not loaded",
  ]);
});

test("the clock runs scripts side by side, and the games only while all of them wait", async () => {
  const said: string[] = [];
  let busy = 0;
  const clock = new Clock(async () => assert.equal(busy, 0));
  const script = (name: string, waits: number[]) => async () => {
    for (const seconds of waits) {
      busy++;
      await new Promise((r) => setTimeout(r, 2));
      busy--;
      await clock.wait(seconds);
      said.push(`${name} ${clock.now.toFixed(1)}`);
    }
  };
  await clock.together([script("a", [0.2, 0.2]), script("b", [0.3])]);
  assert.deepEqual(said, ["a 0.2", "b 0.3", "a 0.4"]);
});

test("a script that fails lets the others finish, and a dead game ends them all", async () => {
  let dead = false;
  const clock = new Clock(async () => {
    if (dead) throw new Error("gone");
  });
  let done = false;
  const fails = async () => {
    await clock.wait(0.1);
    throw new Error("stuck");
  };
  const goesOn = async () => {
    await clock.wait(1);
    done = true;
  };
  await assert.rejects(clock.together([fails, goesOn]), /stuck/);
  assert.ok(done);
  dead = true;
  await assert.rejects(clock.together([goesOn, goesOn]), /gone/);
  dead = false;
  await clock.together([goesOn]);
});

test("what's wrong in several games is told once", () => {
  assert.deepEqual(
    summary(["A in A's game: x", "A in B's game: x", "A in B's game: y", "B isn't in A's game"], 2),
    ["A in every game: x", "A in B's game: y", "B isn't in A's game"],
  );
  assert.deepEqual(summary(["A in A's game: x", "A in B's game: x", "A in B's game: x"], 3), [
    "A in the games of A, B: x",
  ]);
});

test("a wait nobody runs the games for is an error, not a hang", async () => {
  const clock = new Clock(async () => {});
  assert.throws(() => clock.wait(1), /outside/);
  await clock.together([() => clock.wait(1)]);
  assert.throws(() => clock.wait(1), /outside/);
});

test("a hunter who left but is still drawn is said, by whose game", () => {
  const [anna] = party({});
  assert.ok(judge([anna!], armory).includes("Anna's game still draws 1 who left"));
  anna!.hunters[1]!.unit = null;
  assert.deepEqual(judge([anna!], armory), []);
});

test("a crowd's round always leaves someone inside who doesn't go, and only the outside come", () => {
  const places = ["out", "hall", "list", "tree"] as const;
  for (let k = 0; k < 200; k++) {
    let n = k;
    const acts = plan(places, () => ((n = (n * 7919 + 13) % 1009), n / 1009));
    assert.ok(acts.slice(1).some((act) => act !== "go" && act !== "blink"));
    assert.ok(["come", "stay"].includes(acts[0]!));
    assert.ok(!acts.slice(1).includes("come"));
  }
  assert.ok(!["go", "blink"].includes(plan(["hall", "out", "out", "out"], () => 0)[0]!));
});

test("a hidden helmet is hair in its hunter's own game, and the helmet in the others'", () => {
  const hair = files([1, 3, 1, 1, 1], 1);
  hair[2] = 2373;
  const views = party({ hidesHelmet: true });
  assert.match(
    judge(views, armory).join(),
    /^Anna in Anna's game: head drawn as armor 3; expected none$/,
  );
  views[0]!.hunters[0]!.files = hair;
  assert.deepEqual(judge(views, armory), []);
  views[1]!.hunters.find((h) => h.id === "a")!.files = hair;
  assert.match(judge(views, armory).join(), /^Anna in Bobby's game: head drawn as file 2373/);
});
