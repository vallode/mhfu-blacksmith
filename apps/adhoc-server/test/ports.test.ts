import assert from "node:assert/strict";
import { test } from "node:test";
import { gamePort, offsetOf, relayPort } from "../src/ports.js";

test("relayPort and gamePort wrap past 65535 as PPSSPP does", () => {
  assert.equal(relayPort(20100, 10000), 30100);
  assert.equal(relayPort(20100, 60000), 14564);
  assert.equal(gamePort(14564, 60000), 20100);
  assert.equal(relayPort(0, 60000), 0); // 0 stays 0, both ways
  assert.equal(gamePort(0, 60000), 0);
  assert.equal(relayPort(5536, 60000), 65535); // a sum that wraps to 0
  assert.equal(gamePort(30100, 10000), 20100);
});

test("offsetOf: no sockets, or only port 0, is no offset", () => {
  assert.equal(offsetOf([]), undefined);
  assert.equal(offsetOf([0]), undefined);
});

test("offsetOf: one socket picks the roundest offset it could be", () => {
  assert.equal(offsetOf([20102]), 0); // Wardrobe at 0, not ghosts at 2 or the hall at 102
  assert.equal(offsetOf([30100]), 10000); // PPSSPP's default
  assert.equal(offsetOf([10000]), 0); // the game's own, at 0
  assert.equal(offsetOf([relayPort(20100, 60000)]), 60000); // wrapped: 14564
  assert.equal(offsetOf([relayPort(20102, 50000)]), 50000);
});

test("offsetOf: what most sockets agree on beats a rounder offset", () => {
  // At 10000, the game's port 10000 alone reads as the hall's at 0; its other sockets settle it.
  assert.equal(offsetOf([20000]), 0);
  assert.equal(offsetOf([20000, 30000, 30001]), 10000);
  // An offset no one would call round, from the game's port and the ghosts'.
  assert.equal(offsetOf([11234, 21334]), 1234);
  // Whetstone's ports sit close together, so nearby ones alone can't tell 1234 from 1230.
  assert.equal(offsetOf([21334, 21336]), 1230);
});

test("offsetOf: a socket on no game port doesn't spoil the rest", () => {
  assert.equal(offsetOf([4000, 30100, 30102]), 10000);
  assert.equal(offsetOf([0, 30100]), 10000);
});
