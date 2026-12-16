/** What the model viewer loads (lib/model-viewer/plan.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { HUNTER_BARE_FEMALE_MODEL, HUNTER_BARE_MODEL, HUNTER_MODEL } from "../src/lib/hunter";
import { bodyModelUrl, lookPieces, motionSource, wornPieces } from "../src/lib/model-viewer/plan";

test("bodyModelUrl: armor goes on the bare hunter of its sex", () => {
  assert.equal(bodyModelUrl({ sex: "male" }, undefined), HUNTER_BARE_MODEL);
  assert.equal(bodyModelUrl({ sex: "female" }, undefined), HUNTER_BARE_FEMALE_MODEL);
});

test("bodyModelUrl: a weapon is held by the hunter in the default set", () => {
  assert.equal(bodyModelUrl(undefined, "Great Sword"), HUNTER_MODEL);
});

test("bodyModelUrl: anything else shows alone", () => {
  assert.equal(bodyModelUrl(undefined, undefined), null);
  assert.equal(bodyModelUrl(undefined, ""), null);
});

const helmet = "/models/armor/helmet/m_hair065.glb";
const plate = "/models/armor/m_body012.glb";
const legs = "/models/armor/leggings/m_reg003.glb";

test("wornPieces: the page's piece goes in its file's slot", () => {
  assert.deepEqual(wornPieces(helmet, "plate", "own", [], []), [
    { slot: "helmet", model: "own", url: helmet },
  ]);
});

test("wornPieces: a piece whose file names no slot takes the outfit's", () => {
  assert.deepEqual(wornPieces("/x/odd.glb", "waist", "own", [], []), [
    { slot: "waist", model: "own", url: "/x/odd.glb" },
  ]);
});

test("wornPieces: the set's parts go in their own slots, one a slot", () => {
  const worn = wornPieces(helmet, "helmet", "own", [plate, helmet, legs], ["p", "h", "l"]);
  assert.deepEqual(worn, [
    { slot: "helmet", model: "own", url: helmet },
    { slot: "plate", model: "p", url: plate },
    { slot: "leggings", model: "l", url: legs },
  ]);
});

test("wornPieces: a part that didn't load is left out", () => {
  assert.deepEqual(
    wornPieces(helmet, "helmet", "own", [plate], [null]).map((piece) => piece.slot),
    ["helmet"],
  );
});

test("wornPieces: a part whose file names no slot, or that has no URL, is left out", () => {
  assert.deepEqual(
    wornPieces(helmet, "helmet", "own", ["/x/odd.glb"], ["odd", "no-url"]).map((p) => p.slot),
    ["helmet"],
  );
});

const options = {
  clothing: {
    plate: [[1, 2], [3]],
    gauntlets: [[4, 5], [6]],
    leggings: [[7, 8], [9]],
  },
};
const look = { face: 2, hair: 3, hairColor: 0, clothing: 0 };

test("lookPieces: face, hairstyle and clothes on a hunter wearing nothing else", () => {
  assert.deepEqual(lookPieces("m", look, options, 1, new Set()), [
    ["face", "/models/hunter/look/m_face002.glb"],
    ["helmet", "/models/hunter/look/m_head003.glb"],
    ["plate", "/models/armor/m_body002.glb"],
    ["gauntlets", "/models/armor/m_arm005.glb"],
    ["leggings", "/models/armor/m_reg008.glb"],
  ]);
});

test("lookPieces: no hairstyle under a helmet, and no clothes under armor", () => {
  assert.deepEqual(
    lookPieces("f", look, options, 0, new Set(["helmet", "plate", "gauntlets"])).map(
      ([slot]) => slot,
    ),
    ["face", "leggings"],
  );
});

test("lookPieces: clothing with no model for the tone takes model 0", () => {
  const pieces = lookPieces("m", { ...look, clothing: 1 }, options, 1, new Set());
  assert.equal(pieces.find(([slot]) => slot === "plate")?.[1], "/models/armor/m_body000.glb");
});

const base = "https://example.test/monsters/large/rathian/";
const plain = { holding: undefined, wearing: false, pair: false, base };

test("motionSource: the hunter holding a weapon plays its type's motions", () => {
  assert.deepEqual(
    motionSource({ ...plain, holding: "Lance", motionsFile: "x.bin", src: "/w.glb" }),
    { kind: "weapon", type: "Lance" },
  );
});

test("motionSource: the hunter wearing armor stands idle", () => {
  assert.deepEqual(
    motionSource({ ...plain, wearing: true, motionsFile: undefined, src: "/a.glb" }),
    { kind: "idle" },
  );
});

test("motionSource: a model naming no motions file has none", () => {
  assert.deepEqual(motionSource({ ...plain, motionsFile: undefined, src: "/m.glb" }), {
    kind: "none",
  });
  assert.deepEqual(motionSource({ ...plain, motionsFile: 3, src: "/m.glb" }), { kind: "none" });
});

test("motionSource: a pair has none", () => {
  assert.deepEqual(motionSource({ ...plain, pair: true, motionsFile: "x.bin", src: "/m.glb" }), {
    kind: "none",
  });
});

test("motionSource: a monster's motions and turns, beside its model", () => {
  assert.deepEqual(
    motionSource({ ...plain, motionsFile: "em11.motions.bin", src: "/models/monsters/em11.glb" }),
    {
      kind: "monster",
      motions: "https://example.test/models/monsters/em11.motions.bin",
      turns: "https://example.test/models/monsters/em11.turns.json",
    },
  );
});
