import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoadedOverlay } from "../src/game/load.js";
import {
  CALL_ORDER,
  type LoaderFeature,
  type LoaderPart,
  MENU_FEATURES,
  menuCallGroups,
} from "../src/mods.js";
import { callTrack, FIRST_CALL_SITE, NO_SITE, numberCalls } from "../src/patches/game-hooks.js";
import { photoMode } from "../src/patches/photo.js";

const task = { index: 3 } as LoadedOverlay;
const sub = { index: 4 } as LoadedOverlay;
const own = [
  { call: 0x08800100, target: 0x08900000 },
  { call: 0x09a00100, target: 0x08900100, overlay: task },
];

test("calls are numbered in their groups' order, each site its call's number", () => {
  const more = [
    { call: 0x09a00200, target: 0x08900200, overlay: task, site: "rf_a_site" },
    { call: 0x08800300, target: 0x08900300 },
  ];
  const { calls, sites } = numberCalls([{ calls: own }, { calls: more }]);
  assert.deepEqual(calls, [...own, ...more]);
  assert.deepEqual(sites, { rf_a_site: FIRST_CALL_SITE + 2 });
});

test("a group's site is its first call's number, or NO_SITE when it has none", () => {
  const { sites } = numberCalls([
    callTrack("rf_own_site", own),
    callTrack("rf_empty_site", []),
    callTrack("rf_next_site", [{ call: 0x08800500, target: 0x08900500 }]),
  ]);
  assert.deepEqual(sites, {
    rf_own_site: FIRST_CALL_SITE,
    rf_empty_site: NO_SITE,
    rf_next_site: FIRST_CALL_SITE + 2,
  });
});

test("without share, a call already taken is hooked again", () => {
  const { calls, sites } = numberCalls([{ calls: own }, { calls: [{ ...own[0]!, site: "rf_s" }] }]);
  assert.equal(calls.length, 3);
  assert.deepEqual(sites, { rf_s: FIRST_CALL_SITE + 2 });
});

test("share by file: the same call in the same file is shared, with the site it has", () => {
  const { calls, sites } = numberCalls([
    { calls: own },
    {
      calls: [
        { call: 0x09a00100, target: 0x08900100, overlay: task, site: "rf_b_site" },
        { call: 0x08800100, target: 0x08900000 },
      ],
      share: "file",
    },
  ]);
  assert.deepEqual(calls, own);
  assert.deepEqual(sites, { rf_b_site: FIRST_CALL_SITE + 1 });
});

test("share by file: within a group too, and the same address in another file is its own", () => {
  const twice = { call: 0x09a00400, target: 0x08900400, overlay: task };
  const { calls, sites } = numberCalls([
    { calls: own },
    {
      calls: [
        { ...twice, site: "rf_c_site" },
        { ...twice, site: "rf_d_site" },
        { call: 0x09a00100, target: 0x08900100, overlay: sub },
        { call: 0x09a00100, target: 0x08900100 },
      ],
      share: "file",
    },
  ]);
  assert.equal(calls.length, 5);
  assert.deepEqual(sites, { rf_c_site: FIRST_CALL_SITE + 2, rf_d_site: FIRST_CALL_SITE + 2 });
});

test("share by address: the same address is shared whatever its file, its site left unset", () => {
  const fresh = { call: 0x08800900, target: 0x08900900, site: "rf_f" };
  const { calls, sites } = numberCalls([
    { calls: own },
    {
      calls: [{ call: 0x09a00100, target: 0x08900100, overlay: sub, site: "rf_e" }, fresh],
      share: "address",
    },
  ]);
  assert.deepEqual(calls, [...own, fresh]);
  assert.deepEqual(sites, { rf_f: FIRST_CALL_SITE + 2 });
});

test("a group whose first call is shared by address has no site", () => {
  const { sites } = numberCalls([
    { calls: own },
    { calls: [own[0]!], site: "rf_g_site", share: "address" },
  ]);
  assert.deepEqual(sites, { rf_g_site: NO_SITE });
});

test("a lean loader leaves optional groups out, their sites NO_SITE", () => {
  const groups = [
    { ...callTrack("rf_menu_site", own), optional: true },
    { calls: [{ call: 0x08800600, target: 0x08900600, site: "rf_kept_site" }] },
  ];
  const lean = numberCalls(groups, true);
  assert.deepEqual(lean.calls, [groups[1]!.calls[0]]);
  assert.deepEqual(lean.sites, { rf_menu_site: NO_SITE, rf_kept_site: FIRST_CALL_SITE });
  const full = numberCalls(groups);
  assert.deepEqual(full.sites, {
    rf_menu_site: FIRST_CALL_SITE,
    rf_kept_site: FIRST_CALL_SITE + 2,
  });
});

test("no groups, no calls", () => {
  assert.deepEqual(numberCalls([]), { calls: [], sites: {} });
});

test("every START menu feature, and photo mode, has one place in CALL_ORDER", () => {
  const order: readonly unknown[] = CALL_ORDER;
  for (const feature of [...Object.values(MENU_FEATURES).flat(), photoMode]) {
    const places = order.filter((owner) => owner === feature).length;
    assert.equal(
      places,
      1,
      `${feature.title} has ${places} places in CALL_ORDER (mods.ts): give it one, where its calls go on the disc`,
    );
  }
});

const feature = (title: string): LoaderFeature => ({ title, prepare: () => "unused" });
const part = (calls: LoaderPart["calls"]): LoaderPart => ({ objects: [], externs: {}, calls });

test("menuCallGroups refuses a feature with calls but no place in the order", () => {
  const lost = feature("Lost");
  assert.throws(
    () => menuCallGroups(new Map([[lost, part(own)]]), {}, []),
    /Lost has calls of hook 8 but no place in CALL_ORDER/,
  );
});

test("menuCallGroups lets a feature without calls go unplaced", () => {
  const quiet = feature("Quiet");
  assert.deepEqual(menuCallGroups(new Map([[quiet, part(undefined)]]), {}, []), []);
  assert.deepEqual(menuCallGroups(new Map([[quiet, part([])]]), {}, []), []);
});

test("menuCallGroups follows the order: features share, the others' groups as they are", () => {
  const a = feature("A");
  const b = feature("B");
  const perks = [callTrack("rf_perks_site", [{ call: 0x08800700, target: 0x08900700 }])];
  const camera = [{ call: 0x08800800, target: 0x08900800 }];
  const groups = menuCallGroups(
    new Map([
      [b, part([own[1]!])],
      [a, part([own[0]!])],
    ]),
    { "target camera": camera, "Guild perks": perks },
    [a, "target camera", b, feature("Absent"), "Guild perks"],
  );
  assert.deepEqual(groups, [
    { calls: [own[0]], share: "address", optional: true },
    { calls: camera, optional: true },
    { calls: [own[1]], share: "address", optional: true },
    { calls: [], share: "address", optional: true },
    { ...perks[0], optional: true },
  ]);
  // Neither other given: the camera's group is empty and the perks have none.
  assert.deepEqual(menuCallGroups(new Map(), {}, ["target camera", "Guild perks"]), [
    { calls: [], optional: true },
  ]);
});
