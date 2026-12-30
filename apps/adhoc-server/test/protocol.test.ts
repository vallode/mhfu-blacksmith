import assert from "node:assert/strict";
import test from "node:test";
import * as p from "../src/protocol.js";

test("CTL_S2C_SIZE has the size of each packet the server makes", () => {
  const name = new Uint8Array(p.NICKNAME_LEN);
  const mac = new Uint8Array(6);
  for (const packet of [
    p.connectPacket(name, mac, 1),
    p.disconnectPacket(1),
    p.bssidPacket(mac),
    p.scanPacket(new Uint8Array(p.GROUP_LEN), mac),
    p.chatPacket(new Uint8Array(64), name),
    Uint8Array.of(p.OPCODE_SCAN_COMPLETE),
  ])
    assert.equal(packet.length, p.CTL_S2C_SIZE[packet[0]!], `opcode ${packet[0]}`);
});
