import assert from "node:assert/strict";
import { test } from "node:test";
import type { Base, HuntResult } from "../scripts/hunt/hunt.js";
import { findings, renderReport, signature } from "../scripts/hunt/report.js";
import type { Failure } from "../scripts/hunt/types.js";

const base: Base = { iso: "disc.iso", state: "village.ppst", save: "save" };

function failure(
  fields: Pick<Failure, "check" | "what" | "time"> & Partial<Pick<Failure, "pc" | "ra">>,
): Failure {
  return { ...fields };
}

function hunt(overrides: Partial<HuntResult> = {}): HuntResult {
  return {
    bot: "fighter",
    seed: 1,
    seconds: 120,
    base,
    played: 120,
    areas: [1],
    failure: null,
    botError: null,
    ...overrides,
  };
}

test("a crash signature uses the pc and ra as eight hex, or ? when either is missing", () => {
  assert.equal(
    signature(
      failure({ check: "crash", what: "Invalid jump", time: 2, pc: 0x08801234, ra: 0x09a06a54 }),
      "fighter",
    ),
    "crash pc=08801234 ra=09a06a54",
  );
  assert.equal(
    signature(failure({ check: "crash", what: "zero", time: 2, pc: 0, ra: 0 }), "fighter"),
    "crash pc=00000000 ra=00000000",
  );
  assert.equal(
    signature(failure({ check: "crash", what: "null", time: 2, pc: null, ra: null }), "fighter"),
    "crash pc=? ra=?",
  );
  assert.equal(
    signature(
      failure({ check: "crash", what: "undefined", time: 2, pc: undefined, ra: undefined }),
      "fighter",
    ),
    "crash pc=? ra=?",
  );
  assert.equal(
    signature(failure({ check: "crash", what: "omitted", time: 2 }), "fighter"),
    "crash pc=? ra=?",
  );
  // Neither the log line nor the bot changes which crash it is.
  assert.equal(
    signature(
      failure({ check: "crash", what: "SIGSEGV at 1", time: 9, pc: 0x1234, ra: null }),
      "alpha",
    ),
    signature(
      failure({ check: "crash", what: "another line", time: 1, pc: 0x1234, ra: null }),
      "beta",
    ),
  );
});

test("a hang signature names only the bot; what and time do not matter", () => {
  const a = signature(failure({ check: "hang", what: "no answer in 30 s", time: 1 }), "fighter");
  assert.equal(a, "hang fighter");
  assert.equal(
    signature(failure({ check: "hang", what: "no answer in 30 s", time: 50 }), "fighter"),
    a,
  );
  assert.notEqual(
    signature(failure({ check: "hang", what: "no answer in 30 s", time: 1 }), "hunter"),
    a,
  );
});

test("any other signature normalizes every kind of number and ignores the bot", () => {
  const what = "slot -3 has 12 of 1.5 (0x1F) and .25 left";
  assert.equal(
    signature(failure({ check: "items", what, time: 4 }), "fighter"),
    "items: slot # has # of # (#) and # left",
  );
  // Different numbers and bots give the same signature.
  const a = signature(failure({ check: "items", what: "slot 1 empty, 0 left", time: 1 }), "alpha");
  const b = signature(
    failure({ check: "items", what: "slot 999 empty, -0x10 left", time: 9 }),
    "beta",
  );
  assert.equal(a, "items: slot # empty, # left");
  assert.equal(a, b);
  // The check's name is part of it.
  assert.notEqual(
    signature(failure({ check: "areas", what: "slot 1 empty", time: 1 }), "fighter"),
    signature(failure({ check: "items", what: "slot 1 empty", time: 1 }), "fighter"),
  );
});

test("findings skip hunts without failures, group signatures, sort hunts by time and use the soonest what", () => {
  assert.deepEqual(findings([]), []);
  assert.deepEqual(
    findings([hunt({ botError: "only the bot broke" }), hunt({ failure: null })]),
    [],
  );
  const later = hunt({
    bot: "b",
    seed: 2,
    failure: failure({ check: "items", what: "slot 5 empty", time: 20 }),
  });
  const sooner = hunt({
    bot: "a",
    seed: 1,
    failure: failure({ check: "items", what: "slot 9 empty", time: 10 }),
  });
  const middle = hunt({
    bot: "c",
    seed: 3,
    failure: failure({ check: "items", what: "slot 4 empty", time: 15 }),
  });
  const skipped = hunt({ failure: null, bot: "d" });
  const grouped = findings([later, skipped, sooner, middle]);
  assert.equal(grouped.length, 1);
  const only = grouped[0]!;
  assert.equal(only.signature, "items: slot # empty");
  assert.equal(only.check, "items");
  assert.equal(only.what, "slot 9 empty", "the soonest hunt's what");
  assert.deepEqual(only.hunts, [sooner, middle, later]);
});

test("findings put the most hunts first, then break ties by signature", () => {
  const crash = (pc: number, ra: number, time: number) =>
    hunt({
      seed: time,
      failure: failure({ check: "crash", what: "crash", time, pc, ra }),
    });
  const results = [
    hunt({ seed: 1, failure: failure({ check: "z", what: "x 1", time: 1 }) }),
    hunt({ seed: 2, failure: failure({ check: "b", what: "x 1", time: 2 }) }),
    crash(0x100, 0x200, 3),
    crash(0x100, 0x200, 4),
    crash(0x200, 0x200, 5),
    hunt({ seed: 6, failure: failure({ check: "hang", what: "x", time: 6 }), bot: "alpha" }),
    hunt({ seed: 7, failure: failure({ check: "hang", what: "x", time: 7 }), bot: "beta" }),
  ];
  const grouped = findings(results);
  assert.deepEqual(
    grouped.map((finding) => [finding.signature, finding.hunts.length]),
    [
      ["crash pc=00000100 ra=00000200", 2],
      ["b: x #", 1],
      ["crash pc=00000200 ra=00000200", 1],
      ["hang alpha", 1],
      ["hang beta", 1],
      ["z: x #", 1],
    ],
  );
});

test("renderReport has a title with the build and a totals line", () => {
  const report = renderReport({
    build: "build-abc",
    results: [
      hunt({ bot: "fighter", played: 1800, areas: [1, 2, 2] }),
      hunt({ bot: "hunter", played: 1800, areas: [2, 3] }),
      hunt({ bot: "fighter", played: 0, areas: [] }),
    ],
    known: new Set(),
    folder: () => "unused",
  });
  const [title, , totals] = report.split("\n");
  assert.match(title!, /^# .*build-abc/);
  assert.ok(totals!.includes("3 hunts"), totals);
  assert.ok(totals!.includes("1.0 emulated hours"), totals);
  assert.ok(totals!.includes("2 bots"), totals);
  assert.ok(totals!.includes("3 areas visited"), totals);
  assert.ok(totals!.includes("0 failures"), totals);
  assert.ok(report.includes("No failures in any hunt."));
  assert.ok(!report.includes("## New"));
  assert.ok(!report.includes("## Seen before"));
  assert.ok(!report.includes("## Bot errors"));
});

test("emulated hours round to one decimal on both sides of the threshold", () => {
  const report = (played: number) =>
    renderReport({
      build: "b",
      results: [hunt({ played })],
      known: new Set(),
      folder: () => "f",
    });
  assert.ok(report(3418).includes("0.9 emulated hours"));
  assert.ok(report(3422).includes("1.0 emulated hours"));
  assert.ok(report(0).includes("0.0 emulated hours"));
});

test("an empty run still has totals and says there were no failures", () => {
  const report = renderReport({
    build: "empty",
    results: [],
    known: new Set(),
    folder: () => "unused",
  });
  assert.ok(report.includes("# Hunt report: empty"));
  assert.ok(report.includes("0 hunts"));
  assert.ok(report.includes("0.0 emulated hours"));
  assert.ok(report.includes("0 bots"));
  assert.ok(report.includes("0 areas visited"));
  assert.ok(report.includes("0 failures"));
  assert.ok(report.includes("No failures in any hunt."));
  assert.ok(!report.includes("## "));
});

test("renderReport splits new and seen-before findings, showing details and the replay command", () => {
  const alpha = hunt({
    bot: "alpha",
    seed: 1,
    failure: failure({ check: "items", what: "slot 8 empty", time: 10 }),
  });
  const alphaAgain = hunt({
    bot: "alpha",
    seed: 4,
    failure: failure({ check: "items", what: "slot 7 empty", time: 15 }),
  });
  const zeta = hunt({
    bot: "zeta",
    seed: 2,
    failure: failure({ check: "items", what: "slot 7 empty", time: 30 }),
  });
  const seenHunt = hunt({
    bot: "fighter",
    seed: 9,
    failure: failure({ check: "crash", what: "Invalid jump", time: 4.5, pc: 0x1234, ra: null }),
  });
  const known = new Set(["crash pc=00001234 ra=?"]);
  const calledWith: HuntResult[] = [];
  const report = renderReport({
    build: "abc",
    results: [zeta, seenHunt, alphaAgain, alpha],
    known,
    folder: (result) => {
      calledWith.push(result);
      return `hunts/${result.bot}-${result.seed}`;
    },
  });
  assert.deepEqual(calledWith, [alpha, seenHunt], "the folder is asked for each soonest hunt");
  const newAt = report.indexOf("## New");
  const seenAt = report.indexOf("## Seen before");
  assert.ok(newAt >= 0 && seenAt > newAt, "New comes before Seen before");
  const freshPart = report.slice(newAt, seenAt);
  assert.ok(freshPart.includes("items: slot 8 empty"), freshPart);
  assert.ok(freshPart.includes("3 hunts by alpha, zeta"), freshPart);
  assert.ok(freshPart.includes("alpha, seed 1, 10.0s"), freshPart);
  assert.ok(
    freshPart.includes("pnpm --filter whetstone hunt replay hunts/alpha-1 --pictures"),
    freshPart,
  );
  const seenPart = report.slice(seenAt);
  assert.ok(seenPart.includes("crash: Invalid jump"), seenPart);
  assert.ok(seenPart.includes("1 hunt by fighter"), seenPart);
  assert.ok(seenPart.includes("fighter, seed 9, 4.5s"), seenPart);
  assert.ok(
    seenPart.includes("pnpm --filter whetstone hunt replay hunts/fighter-9 --pictures"),
    seenPart,
  );
});

test("a normalized signature already in known counts as seen before", () => {
  const first = failure({ check: "items", what: "slot 1 empty", time: 1 });
  const report = renderReport({
    build: "b",
    results: [hunt({ failure: failure({ check: "items", what: "slot 99 empty", time: 4 }) })],
    known: new Set([signature(first, "someone-else")]),
    folder: () => "f",
  });
  assert.ok(!report.includes("## New"));
  assert.ok(report.includes("## Seen before"));
  assert.ok(report.includes("slot 99 empty"));
});

test("empty New or Seen before sections are left out", () => {
  const onlyNew = renderReport({
    build: "b",
    results: [hunt({ failure: failure({ check: "items", what: "slot 1 empty", time: 1 }) })],
    known: new Set(),
    folder: () => "f",
  });
  assert.ok(onlyNew.includes("## New"));
  assert.ok(!onlyNew.includes("## Seen before"));

  const onlySeen = renderReport({
    build: "b",
    results: [hunt({ failure: failure({ check: "items", what: "slot 1 empty", time: 1 }) })],
    known: new Set(["items: slot # empty"]),
    folder: () => "f",
  });
  assert.ok(!onlySeen.includes("## New"));
  assert.ok(onlySeen.includes("## Seen before"));
});

test("bot errors are listed with their first line only and do not count as failures", () => {
  const report = renderReport({
    build: "b",
    results: [
      hunt({ bot: "alpha", seed: 3, botError: "TypeError: x\n    at file.ts:1\nmore" }),
      hunt({ bot: "beta", seed: 4, botError: "single line\r\nsecond line" }),
      hunt({ bot: "gamma", seed: 5, botError: null }),
    ],
    known: new Set(),
    folder: () => "unused",
  });
  assert.ok(report.includes("0 failures"));
  assert.ok(report.includes("No failures in any hunt."));
  assert.ok(!report.includes("## New"));
  assert.ok(!report.includes("## Seen before"));
  assert.ok(report.includes("## Bot errors"));
  assert.ok(report.includes("alpha, seed 3: TypeError: x"));
  assert.ok(!report.includes("at file.ts"));
  assert.ok(report.includes("beta, seed 4: single line"));
  assert.ok(!report.includes("second line"));
  assert.ok(!report.includes("gamma"));
});

test("a hunt with both a failure and a bot error appears in both places", () => {
  const report = renderReport({
    build: "b",
    results: [
      hunt({
        bot: "alpha",
        seed: 8,
        failure: failure({ check: "items", what: "slot 1 empty", time: 2 }),
        botError: "RangeError: bad\nstack",
      }),
    ],
    known: new Set(),
    folder: () => "hunts/alpha-8",
  });
  assert.ok(report.includes("1 failures"));
  assert.ok(!report.includes("No failures in any hunt."));
  assert.ok(report.includes("## New"));
  assert.ok(report.includes("## Bot errors"));
  assert.ok(report.includes("alpha, seed 8: RangeError: bad"));
  assert.ok(!report.includes("stack"));
});
