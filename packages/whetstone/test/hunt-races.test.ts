import assert from "node:assert/strict";
import { test } from "node:test";
import type { Box } from "../scripts/hunt/online-ghosts.js";
import { heardSince, netName, raceFailure, type RaceResult } from "../scripts/hunt/party/races.js";

/** A box read whose peer slots are `peers`, the rest empty. */
const box = (peers: { seq: number; name: string }[]): Box => ({
  net: 4,
  want: 1,
  peers: [...peers, ...Array.from({ length: 63 - peers.length }, () => ({ seq: 0, name: "" }))],
});

test("a peer is heard once a slot with its name has a seq that moved", () => {
  const before = box([{ seq: 7, name: "Bobby" }]);
  assert.equal(heardSince(before, box([{ seq: 8, name: "Bobby" }]), "Bobby"), true);
});

test("a peer whose seq stands still, or that isn't there, isn't heard", () => {
  const before = box([{ seq: 7, name: "Bobby" }]);
  assert.equal(heardSince(before, box([{ seq: 7, name: "Bobby" }]), "Bobby"), false);
  assert.equal(heardSince(before, box([{ seq: 9, name: "Carla" }]), "Bobby"), false);
});

test("a peer just arrived is heard: its slot was empty before", () => {
  assert.equal(heardSince(box([]), box([{ seq: 1, name: "Bobby" }]), "Bobby"), true);
});

test("one talking slot among several with the name is enough", () => {
  const before = box([
    { seq: 1, name: "Bobby" },
    { seq: 2, name: "Bobby" },
  ]);
  const still = box([
    { seq: 1, name: "Bobby" },
    { seq: 2, name: "Bobby" },
  ]);
  const talking = box([
    { seq: 1, name: "Bobby" },
    { seq: 3, name: "Bobby" },
  ]);
  assert.equal(heardSince(before, talking, "Bobby"), true);
  assert.equal(heardSince(before, still, "Bobby"), false);
});

test("net states are named, and one past the blob's last isn't", () => {
  assert.equal(netName(0), "off");
  assert.equal(netName(4), "on");
  assert.equal(netName(6), "shut");
  assert.equal(netName(7), "login");
  assert.equal(netName(8), "?");
});

const ran = (name: string, wrong: string | null): RaceResult => ({
  name,
  wrong,
  nets: [
    ["Anna", [4, 5, 0]],
    ["Bobby", [1, 2, 3, 6]],
  ],
});

test("cases that all passed are no error", () => {
  assert.equal(raceFailure([ran("net scan, Anna away 30 s", null)]), null);
  assert.equal(raceFailure([]), null);
});

test("every failed case is named, with the net states seen", () => {
  const error = raceFailure([
    ran("net scan, Anna away 30 s", null),
    ran("net join, Anna away 30 s", "Bobby never reached net 4 by himself"),
  ])!;
  assert.equal(
    error.message,
    [
      "1 of 2 cases failed:",
      "  net join, Anna away 30 s: Bobby never reached net 4 by himself (Anna on,down,off; Bobby up,scan,join,shut)",
    ].join("\n"),
  );
});
