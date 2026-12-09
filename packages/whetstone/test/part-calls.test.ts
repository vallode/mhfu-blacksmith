import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoadedOverlay } from "../src/game/load.js";
import { addPartCalls } from "../src/mods.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";

const task = { index: 3 } as LoadedOverlay;
const sub = { index: 4 } as LoadedOverlay;
const own = [
  { call: 0x08800100, target: 0x08900000 },
  { call: 0x09a00100, target: 0x08900100, overlay: task },
];

test("a feature's new calls follow, each site its call's number", () => {
  const more = [
    { call: 0x09a00200, target: 0x08900200, overlay: task, site: "rf_a_site" },
    { call: 0x08800300, target: 0x08900300 },
  ];
  const { calls, sites } = addPartCalls(own, more);
  assert.deepEqual(calls, [...own, ...more]);
  assert.deepEqual(sites, { rf_a_site: FIRST_CALL_SITE + 2 });
});

test("a call already taken is shared, with the site it has", () => {
  const { calls, sites } = addPartCalls(own, [
    { call: 0x09a00100, target: 0x08900100, overlay: task, site: "rf_b_site" },
    { call: 0x08800100, target: 0x08900000 },
  ]);
  assert.deepEqual(calls, own);
  assert.deepEqual(sites, { rf_b_site: FIRST_CALL_SITE + 1 });
});

test("two features' same call goes in once; the same address in another file is its own", () => {
  const twice = { call: 0x09a00400, target: 0x08900400, overlay: task };
  const { calls, sites } = addPartCalls(own, [
    { ...twice, site: "rf_c_site" },
    { ...twice, site: "rf_d_site" },
    { call: 0x09a00100, target: 0x08900100, overlay: sub },
    { call: 0x09a00100, target: 0x08900100 },
  ]);
  assert.equal(calls.length, 5);
  assert.deepEqual(sites, { rf_c_site: FIRST_CALL_SITE + 2, rf_d_site: FIRST_CALL_SITE + 2 });
  assert.equal(calls[3]!.overlay, sub);
  assert.equal(calls[4]!.overlay, undefined);
});

test("with no more calls, the calls are as they were", () => {
  assert.deepEqual(addPartCalls(own, []), { calls: own, sites: {} });
  assert.deepEqual(addPartCalls([], []), { calls: [], sites: {} });
});
