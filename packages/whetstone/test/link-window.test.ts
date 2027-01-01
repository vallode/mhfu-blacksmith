// Linking to Discord's window (blob/link.c): an entered sequence is sent again
// while it waits, and a late LINKED is still taken.
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects } from "../src/blob/link.js";
import { BUTTON, SAVE, bootBlob } from "./game.js";
import { DISCORD_LINK_TEST_OBJECTS } from "./discord-link-test-object.js";
import { saved } from "./save-data.js";

const MAGIC = 0x314b4e4c; // 'LNK1'
const ENTER = 6;
const LINKED = 7;
const WRONG = 8;
const HEADER = 8;
const ANSWER_WAIT = 300;
const RESEND_EVERY = 60;
/** What link.c calls of village-ghosts.c's and menu.c's, as natives. */
const NATIVES = {
  rf_ghost_online_now: 0x08900000,
  rf_ghost_to_beacon: 0x08900010,
  rf_ghost_no_relay: 0x08900070,
  rf_setup_waits: 0x089000b0,
  rf_ghost_own_mac: 0x08900020,
  rf_ghost_save_name: 0x08900030,
  rf_add_setting: 0x08900040,
  rf_menu_panel: 0x08900050,
  rf_window: 0x08900060,
};
/** hunt-log.c's, on a disc with hunt statistics: no hunts yet. */
const LOG = { rf_hunts_recent: 0x08900080, rf_hunts_now: 0x08900090, rf_hunts_id: 0x089000a0 };
const MAC = 0x09a50000;
const PACKET = 0x09a40000;
const SEQUENCE = [
  BUTTON.up,
  BUTTON.right,
  BUTTON.down,
  BUTTON.left,
  BUTTON.up,
  BUTTON.up,
  BUTTON.left,
  BUTTON.right,
];

function linkWindow({ log = false } = {}) {
  let online = true;
  let relay = true;
  let waits = false;
  let shown = "";
  const g = bootBlob({
    objects: decodeObjects(DISCORD_LINK_TEST_OBJECTS),
    externs: { ...NATIVES, ...(log && LOG) },
    data: log ? { rf_hunts_folder: Buffer.from("WHSTONE_EU\0") } : {},
  });
  const { cpu, arg } = g;
  const sent: Buffer[] = [];
  let setting = 0;
  let panel = 0;
  for (const at of Object.values(LOG)) cpu.native.set(at, () => 0);
  cpu.native.set(NATIVES.rf_ghost_online_now, () => (online ? 1 : 0));
  cpu.native.set(NATIVES.rf_ghost_no_relay, () => (online && !relay ? 1 : 0));
  cpu.native.set(NATIVES.rf_setup_waits, () => (waits ? 1 : 0));
  cpu.native.set(NATIVES.rf_window, () => {
    shown = cpu.string(arg(2));
    return 0;
  });
  cpu.native.set(NATIVES.rf_ghost_to_beacon, () => {
    sent.push(cpu.bytes(arg(0), arg(1)));
    return online ? 1 : 0;
  });
  cpu.native.set(NATIVES.rf_ghost_own_mac, () => MAC);
  cpu.native.set(NATIVES.rf_ghost_save_name, () => 0);
  cpu.native.set(NATIVES.rf_add_setting, () => {
    setting ||= arg(0); // Share Hunt Stats' comes after
    return 0;
  });
  cpu.native.set(NATIVES.rf_menu_panel, () => {
    panel = arg(0);
    return 0;
  });
  g.init(0, SAVE);
  cpu.call(g.symbol("rf_link_init"), []);
  assert.ok(setting, "the row is added");
  const frame = () => cpu.call(g.symbol("rf_link_frame"), []);
  const open = () => {
    cpu.call(cpu.u32(setting + 0x14), [1]); // the row's set
    assert.ok(panel, "the window opens");
  };
  /** Opens the window and presses the eight buttons. */
  const enter = () => {
    open();
    for (const button of SEQUENCE) cpu.call(cpu.u32(panel + 4), [button]);
  };
  const answer = (type: number, body: number[]) => {
    const packet = Buffer.alloc(HEADER + 16 + 16 + 32);
    packet.writeUInt32LE(MAGIC, 0);
    packet[4] = type;
    Buffer.from(body).copy(packet, HEADER);
    cpu.write(PACKET, packet);
    cpu.call(g.symbol("rf_link_packet"), [PACKET, packet.length]);
  };
  /** The window's buttons: whether START, the one that closes it while it checks, would close it. */
  const press = (button: number) => cpu.call(cpu.u32(panel + 4), [button]) !== 0;
  const closesOnStart = () => cpu.call(cpu.u32(panel + 4), [BUTTON.start]) !== 0;
  const id = () => [...cpu.bytes(saved("discord_id"), 16)];
  const goOffline = () => (online = false);
  const setRelay = (on: boolean) => (relay = on);
  /** What the window says. */
  const text = () => {
    cpu.call(cpu.u32(panel), [0, 0]);
    return shown;
  };
  /** The row's help. */
  const help = () => {
    cpu.call(cpu.u32(setting + 0x10), []);
    return cpu.string(cpu.u32(setting + 4));
  };
  /** Whether the row is grey: it can't be used. */
  const grey = () => cpu.call(cpu.u32(setting + 0x1c), []) !== 0;
  const share = (on: number) => cpu.write(saved("share_hunts"), Buffer.from([on]));
  const shares = () => cpu.u8(saved("share_hunts"));
  return {
    grey,
    share,
    shares,
    open,
    setRelay,
    /** PPSSPP's settings are written, and wait for the next start. */
    setWaits: (on: boolean) => (waits = on),
    text,
    help,
    frame,
    enter,
    answer,
    sent,
    id,
    closesOnStart,
    press,
    goOffline,
  };
}

test("the row is grey while pressing it opens nothing: with Online off", () => {
  const w = linkWindow();
  assert.equal(w.grey(), false);
  w.open();
  w.goOffline();
  assert.equal(w.grey(), true);
});

test("the entered sequence goes out once, then again every RESEND_EVERY frames until its answer", () => {
  const w = linkWindow();
  w.frame(); // Online on
  w.enter();
  assert.equal(w.sent.length, 1);
  const first = w.sent[0]!;
  assert.equal(first.readUInt32LE(0), MAGIC);
  assert.equal(first[4], ENTER);
  assert.deepEqual([...first.subarray(HEADER, HEADER + 8)], [4, 5, 6, 7, 4, 4, 7, 5]);
  for (let k = 1; k < RESEND_EVERY; k++) w.frame();
  assert.equal(w.sent.length, 1, "not before RESEND_EVERY frames");
  w.frame();
  assert.equal(w.sent.length, 2);
  assert.deepEqual(w.sent[1], first, "the same packet");
  w.answer(WRONG, [3]);
  for (let k = 0; k < 2 * RESEND_EVERY; k++) w.frame();
  assert.equal(w.sent.length, 2, "nothing more once it's answered");
});

test("a press too many right after the eighth doesn't close the window on its answer; a later one does", () => {
  for (const button of [BUTTON.circle, BUTTON.cross]) {
    const w = linkWindow();
    w.frame();
    w.enter();
    assert.equal(w.press(button), false, "checking");
    for (let k = 0; k < 15; k++) w.text();
    assert.equal(w.press(BUTTON.cross), false, "confirm isn't back");
    w.answer(
      LINKED,
      Array.from({ length: 16 }, (_, k) => 0x40 + k),
    );
    assert.match(w.text(), /Save your game to keep the link/);
    assert.equal(w.press(button), true);
  }
});

test("an answer that comes at once isn't closed by a press too many; after a wrong one every press counts", () => {
  const w = linkWindow();
  w.frame();
  w.enter();
  w.answer(WRONG, [3]);
  for (const button of SEQUENCE) w.press(button);
  assert.equal(w.sent.length, 2, "entered again at once, none of it dropped");
  w.answer(
    LINKED,
    Array.from({ length: 16 }, (_, k) => 0x40 + k),
  );
  assert.equal(w.press(BUTTON.circle), false);
  for (let k = 0; k < 15; k++) w.text();
  assert.equal(w.press(BUTTON.circle), true);
});

test("while it checks, the back button closes it", () => {
  const w = linkWindow();
  w.frame();
  w.enter();
  for (let k = 0; k < 15; k++) w.text();
  assert.equal(w.press(BUTTON.circle), true);
});

test("past ANSWER_WAIT it stops sending, and a LINKED that comes late is still taken", () => {
  const w = linkWindow();
  w.frame();
  w.enter();
  for (let k = 0; k <= ANSWER_WAIT; k++) w.frame();
  const copies = w.sent.length;
  assert.equal(copies, 1 + Math.floor(ANSWER_WAIT / RESEND_EVERY));
  for (let k = 0; k < 2 * RESEND_EVERY; k++) w.frame();
  assert.equal(w.sent.length, copies, "no answer: no more copies");
  const id = Array.from({ length: 16 }, (_, k) => 0x40 + k);
  w.answer(LINKED, id);
  assert.deepEqual(w.id(), id, "the save keeps the hunter's ID");
});

test("a LINKED that answers nothing this game sent is ignored", () => {
  const w = linkWindow();
  w.frame();
  w.answer(
    LINKED,
    Array.from({ length: 16 }, (_, k) => 0x40 + k),
  );
  assert.deepEqual(w.id(), new Array(16).fill(0));
});

test("a copy that can't be sent is let go; the window waits out ANSWER_WAIT all the same", () => {
  const w = linkWindow();
  w.frame();
  w.enter();
  w.goOffline();
  for (let k = 0; k < ANSWER_WAIT; k++) w.frame();
  assert.equal(w.closesOnStart(), true, "still checking: START cancels");
  w.frame();
  assert.equal(w.closesOnStart(), true, "no answer: START closes it");
  const id = Array.from({ length: 16 }, (_, k) => 0x40 + k);
  w.answer(LINKED, id);
  assert.deepEqual(w.id(), id);
});

test("with PPSSPP's relay off the window says so up front, and takes and sends no buttons", () => {
  const w = linkWindow();
  w.frame();
  assert.match(w.help(), /^Run \/link/);
  w.setRelay(false);
  assert.match(w.help(), /relay: it's off, blocked/);
  for (const line of w.help().split("\n")) assert.ok(line.length <= 26, line);
  w.enter();
  assert.match(w.text(), /Relay off or blocked, or PPSSPP older than 1\.20/);
  assert.doesNotMatch(w.text(), /Press the eight buttons|No answer/);
  assert.equal(w.sent.length, 0);
  assert.equal(w.closesOnStart(), true);
  const id = Array.from({ length: 16 }, (_, k) => 0x40 + k);
  w.answer(LINKED, id);
  assert.deepEqual(w.id(), new Array(16).fill(0), "nothing was asked for");
  w.setRelay(true);
  w.open();
  assert.match(w.text(), /Press the eight buttons/);
});

test("with the relay off until the next start, the window says to start again", () => {
  const w = linkWindow();
  w.frame();
  w.setRelay(false);
  w.setWaits(true);
  w.enter();
  assert.match(w.text(), /PPSSPP is set up[^]*start it again/);
  for (const line of w.text().split("\n")) assert.ok(line.length <= 49, line);
});

test("buttons entered before the relay is known to be off end on the same words, not No answer", () => {
  const w = linkWindow();
  w.frame();
  w.enter();
  for (let k = 0; k <= ANSWER_WAIT; k++) w.frame();
  assert.match(w.text(), /No answer from the server/);
  w.setRelay(false);
  assert.match(w.text(), /Relay off or blocked, or PPSSPP older than 1\.20/);
});

test("linked, the window names the account; without hunt statistics it points to no Share Hunt Stats", () => {
  const w = linkWindow();
  w.frame();
  w.enter();
  w.answer(LINKED, [...new Array(32).fill(1), ...Buffer.from("hunter#1")]);
  assert.match(w.text(), /Linked to hunter#1\./);
  assert.match(w.text(), /Save your game/);
  assert.doesNotMatch(w.text(), /Share Hunt Stats/, "no hunt statistics on this disc");
  assert.ok(w.text().split("\n").length <= 9);
});

test("linked, the window points to Share Hunt Stats until that's on", () => {
  const w = linkWindow({ log: true });
  w.frame();
  w.enter();
  assert.doesNotMatch(w.text(), /Share Hunt Stats/, "not before it's linked");
  w.answer(LINKED, [...new Array(32).fill(1), ...Buffer.from("a".repeat(31))]);
  assert.match(w.text(), /Share Hunt Stats, below, is now yours to turn on\./);
  const lines = w.text().split("\n");
  assert.ok(lines.length <= 9);
  for (const line of lines) assert.ok(line.replace(/~[A-Z]\d\d/g, "").length <= 49, line);
  w.share(1);
  assert.doesNotMatch(w.text(), /Share Hunt Stats/);
});

test("linking turns sharing off: an /unlink before it may never have reached the game", () => {
  const w = linkWindow({ log: true });
  w.frame();
  w.share(1);
  w.enter();
  assert.equal(w.shares(), 1, "not until the server says it's linked");
  w.answer(LINKED, new Array(32).fill(1));
  assert.equal(w.shares(), 0);
  assert.match(w.text(), /Share Hunt Stats, below/);
});
