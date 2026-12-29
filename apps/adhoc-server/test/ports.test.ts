import assert from "node:assert/strict";
import { test } from "node:test";
import { SHARED_PORT, bridgedPort, gamePort, offsetOf, relayPort } from "../src/ports.js";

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

const word = (text: string, more = 4) => {
  const out = new Uint8Array(4 + more);
  out.set(new TextEncoder().encode(text));
  return out;
};

test("bridgedPort: a feature's own port goes to the shared socket, whatever it holds", () => {
  for (const port of [20102, 20106, 20107])
    assert.equal(bridgedPort(port, word("JUNK")), SHARED_PORT);
});

test("bridgedPort: the shared socket's packets go to their feature's own port, by their first word", () => {
  assert.equal(bridgedPort(SHARED_PORT, word("WRD1")), 20102);
  assert.equal(bridgedPort(SHARED_PORT, word("HEQ1")), 20106);
  assert.equal(bridgedPort(SHARED_PORT, word("HEQA")), 20106);
  assert.equal(bridgedPort(SHARED_PORT, word("HST1")), 20107);
});

test("bridgedPort: nothing for another word, a packet too short, or another port", () => {
  assert.equal(bridgedPort(SHARED_PORT, word("LNK1")), undefined);
  assert.equal(bridgedPort(SHARED_PORT, Uint8Array.of(0x57, 0x52, 0x44)), undefined);
  for (const port of [20100, 20103, 20104, 20105, 20108, 10000])
    assert.equal(bridgedPort(port, word("WRD1")), undefined);
});

test("offsetOf: the shared socket alone reads as offset 0, or PPSSPP's default", () => {
  assert.equal(offsetOf([SHARED_PORT]), 0);
  assert.equal(offsetOf([SHARED_PORT + 10000, 30100]), 10000);
});

test("offsetOf: in the village the ghosts' port wins a tie, but not over a far rounder offset", () => {
  for (const offset of [0, 100, 500, 1234, 10000, 10500, 60000]) {
    const port = relayPort(20100, offset);
    assert.equal(offsetOf([port], undefined, true), offset);
    assert.equal(offsetOf([port], offsetOf([port]), true), offset, "over an earlier guess");
  }
  // An older disc's feature socket, alone: at 0, not the ghosts' at 9.
  assert.equal(offsetOf([20109], undefined, true), 0);
  assert.equal(offsetOf([30103], undefined, true), 10000);
});
