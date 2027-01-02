/**
 * Loaded before src/server.ts (`--import ./test/plain.ts`; Whetstone's `hunt party lan`), for a server with
 * nothing of Whetstone's, as PPSSPP's built-in one is to a game: a scan lists only the groups
 * somebody is in, no beacon, roster or empty village, and neither the beacon nor the hub is a
 * peer or answers. The relay stays: several PPSSPPs on one machine have one
 * address between them, which PPSSPP's direct connections can't tell apart.
 */
import { Control } from "../src/hub/control.js";
import type { Conn } from "../src/hub/conn.js";
import { Outbox } from "../src/hub/outbox.js";
import {
  BEACON_BSSID,
  gameKey,
  HUB_MAC,
  OPCODE_SCAN_COMPLETE,
  scanPacket,
} from "../src/protocol.js";

const OURS = [BEACON_BSSID, HUB_MAC].map((mac) => Buffer.from(mac));

Control.prototype.scan = function (this: Control, conn: Conn) {
  const { hub } = this as unknown as { hub: Control["hub"] };
  conn.scanOwed = false;
  for (const group of hub.groups.groups.values())
    if (group.game === gameKey(conn.product!) && group.members.size)
      hub.outbox.queue(conn, scanPacket(group.name, group.bssid));
  hub.outbox.queue(conn, Uint8Array.of(OPCODE_SCAN_COMPLETE));
};

const { queue, datagram } = Outbox.prototype;
Outbox.prototype.queue = function (conn, ...parts) {
  const theirs = parts.filter((p) => !OURS.some((mac) => Buffer.from(p).includes(mac)));
  if (theirs.length) queue.call(this, conn, ...theirs);
};
Outbox.prototype.datagram = function (mac, port, to, payload) {
  if (!OURS.some((own) => own.equals(mac))) datagram.call(this, mac, port, to, payload);
};
console.log("plain: nothing of Whetstone's");
