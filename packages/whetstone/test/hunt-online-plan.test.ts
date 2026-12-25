// The online hunt's plan and its judgement of one look, both pure: no
// emulator, no server.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  GONE,
  judge,
  MARGIN,
  netState,
  plan,
  SETTLE,
  SETTLE_SERVER,
  type Event,
  type Seen,
} from "../scripts/hunt/online-plan.js";

/** Enough seeds that a rare shape turns up in one of them. */
const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

/** A hunter as one look sees it: set Online, net up, seeing no one, unless `over`. */
function seen(name: string, over: Partial<Seen> = {}): Seen {
  return {
    name,
    joined: true,
    goneSince: null,
    backAt: 0,
    view: { net: 4, netOn: true, names: [] },
    ...over,
  };
}

/** What each hunter and the server are left as, once every event has played. */
function endsCalm(events: Event[], hunters: number): boolean {
  const state = Array.from({ length: hunters }, () => ({
    online: false,
    running: true,
    stalled: false,
  }));
  let server = true; // online.ts starts it before the hunt's first tick
  for (const event of events) {
    if (!("hunter" in event)) {
      server = event.do === "server-start";
      continue;
    }
    const hunter = state[event.hunter]!;
    if (event.do === "online") hunter.online = true;
    else if (event.do === "offline") hunter.online = false;
    else if (event.do === "drop") hunter.running = false;
    else if (event.do === "relaunch") hunter.running = true;
    else hunter.stalled = event.do === "stall";
  }
  return server && state.every((h) => h.online && h.running && !h.stalled);
}

/** The promises the timeline keeps, whatever the seed drew. */
function checkPlan(events: Event[], hunters: number, seconds: number): void {
  assert.deepEqual(
    events,
    [...events].sort((a, b) => a.at - b.at),
    "events in time order",
  );
  assert.ok(endsCalm(events, hunters), "everyone back and the server up at the end");
  const stops = events.filter((e) => e.do === "server-stop");
  const starts = events.filter((e) => e.do === "server-start");
  assert.ok(stops.length <= 1, "at most one restart");
  assert.equal(stops.length, starts.length, "every stop has its start");
  stops.forEach((stop, i) => {
    const start = starts[i]!;
    assert.ok(start.at > stop.at, "the start follows the stop");
    assert.ok(
      start.at + SETTLE_SERVER + MARGIN <= seconds,
      "the restart's settle and a look past it fit in the hunt",
    );
    // Trouble keeps out of the window while the server is down.
    for (const event of events) {
      if (!("hunter" in event)) continue;
      assert.ok(
        event.at + SETTLE + MARGIN <= stop.at || event.at >= start.at + SETTLE_SERVER,
        "trouble is checked before the stop, and none starts until the restart has settled",
      );
    }
  });
  // Every event of a turn leaves its calm and the margin inside the hunt; the
  // opening "online"s are the only events allowed to run past settling.
  const opened = new Set<number>();
  for (const event of events) {
    if (!("hunter" in event)) continue;
    if (event.do === "online" && !opened.has(event.hunter)) {
      opened.add(event.hunter);
      continue;
    }
    assert.ok(event.at + SETTLE + MARGIN <= seconds, "a turn keeps its calm inside the hunt");
  }
}

test("the margin outlasts the looks a problem must last", () => {
  assert.ok(MARGIN >= 5, "at least 5 s of looks past the calm");
});

test("net states are named as the blob's enum names them", () => {
  const ghosts = readFileSync(new URL("../blob/village-ghosts.c", import.meta.url), "utf8");
  const states = ghosts.match(/enum \{ (NET_OFF[^}]*) \}/);
  assert.ok(states, "village-ghosts.c still holds the net state enum");
  const names = states[1]!.split(",").map((name) => name.trim());
  assert.equal(names.length, 7);
  names.forEach((name, net) => assert.equal(netState(net), name, `net ${net}`));
});

test("a net number the blob doesn't name says itself", () => {
  assert.equal(netState(7), "7");
  assert.equal(netState(-1), "-1");
});

test("the same seed plans the same hunt", () => {
  assert.deepEqual(plan(9, 3, 420), plan(9, 3, 420));
});

test("trouble is finished and its calm fits, at 300, 420 and 600 s", () => {
  for (const seconds of [300, 420, 600]) {
    for (const hunters of [2, 3]) {
      for (const seed of SEEDS) {
        const events = plan(seed, hunters, seconds);
        const where = `seed ${seed}, ${hunters} hunters, ${seconds} s`;
        assert.ok(
          events.some((e) => "hunter" in e && e.at > 6),
          `trouble happens (${where})`,
        );
        checkPlan(events, hunters, seconds);
      }
    }
  }
});

test("hunts of 300 s and more still get their one server restart", () => {
  for (const seconds of [300, 420, 600]) {
    for (const hunters of [2, 3]) {
      for (const seed of SEEDS) {
        const events = plan(seed, hunters, seconds);
        const where = `seed ${seed}, ${hunters} hunters, ${seconds} s`;
        assert.equal(events.filter((e) => e.do === "server-stop").length, 1, where);
        assert.equal(events.filter((e) => e.do === "server-start").length, 1, where);
      }
    }
  }
});

test("a very short hunt has only the opening online events", () => {
  for (const hunters of [2, 3]) {
    for (const seed of SEEDS) {
      const events = plan(seed, hunters, 45);
      const where = `seed ${seed}, ${hunters} hunters`;
      assert.equal(events.length, hunters, where);
      assert.ok(
        events.every((e) => e.do === "online"),
        where,
      );
      checkPlan(events, hunters, 45);
    }
  }
});

test("nothing wrong when everyone sees everyone", () => {
  const hunters = [
    seen("HUNT1", { view: { net: 4, netOn: true, names: ["HUNT2"] } }),
    seen("HUNT2", { view: { net: 4, netOn: true, names: ["HUNT1"] } }),
  ];
  assert.deepEqual(judge(hunters, 100, true), []);
});

test("the hunter whose net is down is told, not who fails to see it", () => {
  // HUNT2 is set Online but its net never came up; HUNT1, seeing no one, is
  // only a symptom of that.
  const hunters = [
    seen("HUNT1", { view: { net: 4, netOn: true, names: [] } }),
    seen("HUNT2", { view: { net: 5, netOn: false, names: [] } }),
  ];
  assert.deepEqual(judge(hunters, 100, true), [
    ["offline", "HUNT2 is set Online but its net state is NET_DOWN"],
  ]);
});

test("the same, with the stuck hunter first in the list", () => {
  const hunters = [
    seen("HUNT2", { view: { net: 5, netOn: false, names: [] } }),
    seen("HUNT1", { view: { net: 4, netOn: true, names: [] } }),
  ];
  assert.deepEqual(judge(hunters, 100, true), [
    ["offline", "HUNT2 is set Online but its net state is NET_DOWN"],
  ]);
});

test("a missing of a hunter whose net is on is still told", () => {
  const hunters = [
    seen("HUNT1", { view: { net: 4, netOn: true, names: [] } }),
    seen("HUNT2", { view: { net: 4, netOn: true, names: ["HUNT1"] } }),
  ];
  assert.deepEqual(judge(hunters, 100, true), [["missing", "HUNT1 doesn't see HUNT2; it sees []"]]);
});

test("a missing naming a stuck hunter too is still told, after it", () => {
  const hunters = [
    seen("HUNT1", { view: { net: 4, netOn: true, names: [] } }),
    seen("HUNT2", { view: { net: 4, netOn: true, names: ["HUNT1"] } }),
    seen("HUNT3", { view: { net: 5, netOn: false, names: [] } }),
  ];
  assert.deepEqual(judge(hunters, 100, true), [
    ["offline", "HUNT3 is set Online but its net state is NET_DOWN"],
    ["missing", "HUNT1 doesn't see HUNT2,HUNT3; it sees []"],
  ]);
});

test("a missing naming only stuck hunters is left out", () => {
  const hunters = [
    seen("HUNT1", { view: { net: 4, netOn: true, names: ["HUNT2", "HUNT3"] } }),
    seen("HUNT2", { view: { net: 4, netOn: true, names: ["HUNT1"] } }),
    seen("HUNT3", { view: { net: 2, netOn: false, names: [] } }),
  ];
  assert.deepEqual(judge(hunters, 100, true), [
    ["offline", "HUNT3 is set Online but its net state is NET_SCAN"],
  ]);
});

test("ghosts are still told when the missing is left out", () => {
  const hunters = [
    seen("HUNT1", { view: { net: 4, netOn: true, names: ["SPECTRE", "WRAITH"] } }),
    seen("HUNT2", { view: { net: 5, netOn: false, names: [] } }),
  ];
  assert.deepEqual(judge(hunters, 100, true), [
    ["offline", "HUNT2 is set Online but its net state is NET_DOWN"],
    ["phantom", "HUNT1 sees [SPECTRE,WRAITH], with [HUNT2] online"],
  ]);
});

test("someone gone a while and still counted is a stale ghost", () => {
  const hunters = [
    seen("HUNT1", { view: { net: 4, netOn: true, names: ["HUNT2"] } }),
    seen("HUNT2", { joined: false, goneSince: 100 - GONE }),
  ];
  assert.deepEqual(judge(hunters, 100, false), [
    ["stale-ghost", "HUNT1 still counts HUNT2, gone 15 s"],
  ]);
});

test("someone gone only just now may still be counted", () => {
  const hunters = [
    seen("HUNT1", { view: { net: 4, netOn: true, names: ["HUNT2"] } }),
    seen("HUNT2", { joined: false, goneSince: 100 - GONE + 0.1 }),
  ];
  assert.deepEqual(judge(hunters, 100, false), []);
});

test("a hunter only just back may count old news", () => {
  const hunters = [
    seen("HUNT1", { backAt: 100 - GONE + 0.1, view: { net: 4, netOn: true, names: ["HUNT2"] } }),
    seen("HUNT2", { joined: false, goneSince: 100 - 20 }),
  ];
  assert.deepEqual(judge(hunters, 100, false), []);
});

test("someone never in is not a stale ghost", () => {
  const hunters = [
    seen("HUNT1", { view: { net: 4, netOn: true, names: ["HUNT2"] } }),
    seen("HUNT2", { joined: false, goneSince: null }),
  ];
  assert.deepEqual(judge(hunters, 100, true), [["phantom", "HUNT1 sees [HUNT2], with [] online"]]);
});

test("before settling, only stale ghosts are told", () => {
  const hunters = [
    seen("HUNT1", { view: { net: 4, netOn: true, names: ["HUNT2"] } }),
    seen("HUNT2", { joined: false, goneSince: 80 }),
    seen("HUNT3", { view: { net: 5, netOn: false, names: [] } }),
  ];
  assert.deepEqual(judge(hunters, 100, false), [
    ["stale-ghost", "HUNT1 still counts HUNT2, gone 20 s"],
  ]);
});

test("a hunter not set Online is not told offline, whatever its net", () => {
  const hunters = [
    seen("HUNT1", { view: { net: 4, netOn: true, names: [] } }),
    seen("HUNT2", { joined: false, view: { net: 5, netOn: false, names: [] } }),
  ];
  assert.deepEqual(judge(hunters, 100, true), []);
});

test("a hunter whose net cannot be asked is passed over", () => {
  const hunters = [
    seen("HUNT1", { view: null }),
    seen("HUNT2", { view: { net: 4, netOn: true, names: ["HUNT1"] } }),
  ];
  assert.deepEqual(judge(hunters, 100, true), []);
});
