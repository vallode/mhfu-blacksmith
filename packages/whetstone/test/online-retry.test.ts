// Village ghosts' Online (blob/village-ghosts.c): a failure to get online
// tries again by itself, waiting longer each time; only REFUSED waits for the
// player.
import assert from "node:assert/strict";
import { test } from "node:test";
import { bootGhosts } from "./ghosts-boot.js";

const TABLE = 0x08c00000;
const NET = 0x08ca2000;
const EXT = 0x08b10000;
const ADD_SETTING = 0x08b0f000;

/** village-ghosts.c's NET_* and the net code's tick results. */
const NET_OFF = 0;
const NET_SCAN = 2;
const NET_ON = 4;
const NET_DOWN = 5;
const TICK_UP = 1;
const TICK_JOINED = 2;
const TICK_DOWN = 5;
const NET_PHASE_UP = 1;
const NET_PHASE_DOWN = 2;
const RETRY_FIRST = 150;
const RETRY_MOST = 1800;
const SILENT = 240;
const WOULD_BLOCK = 0x80410709;
const HUB = [0x02, 0x57, 0x48, 0x53, 0x54, 0x00];
const BEACON = [0x3e, 0x5d, 0x1a, 0xbe, 0x7b, 0xd8];
const SCAN_BYTES = 28;

function ghosts() {
  const externs: Record<string, number> = { rf_net_online: 0x10, rf_add_setting: ADD_SETTING };
  const g = bootGhosts(externs, EXT);
  const { cpu, symbol, arg } = g;
  const ext = (name: string) => externs[name]!;

  /** The server: up (it lists the beacon), down (bring-up fails), or another one (no beacon). */
  const server = { up: false, beacon: true };
  let begins = 0;
  let handler = 0;
  const inbox: { mac: number[]; data: Buffer }[] = [];
  const box = symbol("rf_ghost_box");
  const net = () => cpu.u32(box + 0x24);
  const link = ext("rf_net_link");
  cpu.native.set(ext("rf_ghost_begin"), () => {
    begins++;
    cpu.setU8(link, server.up ? NET_PHASE_UP : NET_PHASE_DOWN);
    return 0;
  });
  cpu.native.set(ext("rf_ghost_tick"), () => {
    if (net() === NET_DOWN) return TICK_DOWN;
    if (!server.up) return 0;
    return net() === NET_SCAN + 1 ? TICK_JOINED : TICK_UP;
  });
  cpu.native.set(ext("rf_ghost_add_handler"), () => ((handler = arg(0)), 1));
  cpu.native.set(ext("rf_ghost_scan_info"), () => {
    const entry = Buffer.alloc(SCAN_BYTES);
    if (server.beacon) {
      entry.write("WHTSTN01", 8, "latin1");
      Buffer.from(BEACON).copy(entry, 16);
    }
    cpu.write(arg(1), entry);
    cpu.setU32(arg(0), SCAN_BYTES);
    return 0;
  });
  cpu.native.set(ext("rf_net_pdp_create"), () => 5);
  cpu.native.set(ext("rf_net_pdp_recv"), () => {
    const packet = inbox.shift();
    if (!packet) return WOULD_BLOCK;
    cpu.write(arg(1), Buffer.from(packet.mac));
    cpu.write(arg(3), packet.data);
    cpu.setU32(arg(4), packet.data.length);
    return 0;
  });
  const settings: number[] = [];
  cpu.native.set(ADD_SETTING, () => (settings.push(arg(0)), 0));

  // The village, with no quest taken: the players table's flags word, the net code's state offline.
  cpu.setU32(ext("rf_ghost_players"), TABLE);
  cpu.setU32(TABLE + 0x6af14, 1);
  cpu.setU32(ext("rf_net_state"), NET);
  g.init();
  const online = settings.find((at) => cpu.string(cpu.u32(at)) === "Online");
  assert.ok(online, "the Online row is added");

  const frame = () => {
    // The adhocctl handler hears the scan end, a frame after it starts.
    if (net() === NET_SCAN && handler) cpu.call(handler, [3, 0, 0]);
    g.hook(2, 0x08b00000);
  };
  const frames = (n: number) => {
    for (let k = 0; k < n; k++) frame();
  };
  /** Frames until the next bring-up begins, at most `most`. */
  const untilBegin = (most = 4000) => {
    const was = begins;
    for (let k = 1; k <= most; k++) {
      frame();
      if (begins > was) return k;
    }
    return Infinity;
  };
  /** The row: its value and whether it reads as on. */
  const row = () => {
    const on = cpu.call(cpu.u32(online + 0x10), []) !== 0;
    const values = cpu.u32(online + 8);
    return { on, value: on ? cpu.string(cpu.u32(values + 4)) : "OFF" };
  };
  /** The row's help, as `row` last left it. */
  const help = () => cpu.string(cpu.u32(online + 4));
  const noRelay = () => cpu.call(symbol("rf_ghost_no_relay"), []) !== 0;
  const set = (choice: number) => cpu.call(cpu.u32(online + 0x14), [choice]);
  const alive = () => inbox.push({ mac: HUB, data: Buffer.from("GHA2", "latin1") });
  /** The quest loader's call: 0 as a quest is accepted, 1 as it starts. */
  const load = (phase: number) => {
    cpu.setU32(0x08b00100 + 16, phase);
    g.hook(3, 0x08b00100);
  };
  /** Whether the hunter is in the village (the players table's flags word). */
  const village = (yes: boolean) => cpu.setU32(TABLE + 0x6af14, yes ? 1 : 0);
  return {
    load,
    village,
    server,
    net,
    frames,
    untilBegin,
    row,
    help,
    noRelay,
    set,
    alive,
    want: () => cpu.u32(box + 0x28),
  };
}

/** The help's window: six lines of 26 letters. */
function fits(help: string) {
  const lines = help.split("\n");
  assert.ok(lines.length <= 6, help);
  for (const line of lines) assert.ok(line.length <= 26, line);
}

test("a failure keeps Online on and tries again, waiting twice as long each time, up to a minute", () => {
  const g = ghosts();
  g.set(1);
  assert.equal(g.untilBegin(), 1, "the first try at once");
  const waits = [];
  for (let k = 0; k < 6; k++) waits.push(g.untilBegin());
  // Each wait counts from the frame the net is down again: a frame to fail, a frame to go down.
  assert.deepEqual(
    waits.map((w) => w - 3),
    [RETRY_FIRST, 2 * RETRY_FIRST, 4 * RETRY_FIRST, 8 * RETRY_FIRST, RETRY_MOST, RETRY_MOST],
  );
  assert.equal(g.want(), 1);
  assert.deepEqual(g.row(), { on: true, value: "RETRYING" });
  fits(g.help());
  assert.match(g.help(), /game closed, set\npacket relay to Yes/);
});

test("the server back, it's on; a failure after that waits the first wait again", () => {
  const g = ghosts();
  g.set(1);
  g.untilBegin();
  g.untilBegin(); // failed once
  g.untilBegin(); // and again
  g.frames(3); // failed, and down
  g.server.up = true;
  assert.equal(g.untilBegin(), 4 * RETRY_FIRST);
  g.frames(4);
  assert.equal(g.net(), NET_ON);
  assert.deepEqual(g.row(), { on: true, value: "ON" });

  // The server answers once, then goes quiet: the session is taken for lost, and joined again at once.
  g.alive();
  g.frames(1);
  g.server.up = false;
  assert.ok(g.untilBegin() <= SILENT + 4, "rejoined after the silence");
  assert.equal(g.untilBegin() - 3, RETRY_FIRST, "the waits start over");
});

test("another ad hoc server (no beacon) is REFUSED, and waits for the player", () => {
  const g = ghosts();
  g.server.up = true;
  g.server.beacon = false;
  g.set(1);
  g.frames(10);
  assert.equal(g.want(), 0);
  assert.equal(g.net(), NET_OFF);
  assert.deepEqual(g.row(), { on: true, value: "REFUSED" });
  fits(g.help());
  assert.match(g.help(), /Close\nthe game[^]*packet relay to Yes/);
  assert.equal(g.untilBegin(4 * RETRY_MOST), Infinity, "never tries again by itself");
});

test("the player turning Online off ends the retries; on again, it tries at once", () => {
  const g = ghosts();
  g.set(1);
  g.untilBegin();
  g.untilBegin();
  g.untilBegin(); // waiting 4 * RETRY_FIRST now
  g.frames(10);
  g.set(0);
  assert.deepEqual(g.row(), { on: false, value: "OFF" });
  assert.equal(g.untilBegin(2 * RETRY_MOST), Infinity);
  g.set(1);
  assert.equal(g.untilBegin(), 1);
});

test("leaving on a village quest takes the net down, for PPSSPP's fast-forward; back in the village it joins again", () => {
  const g = ghosts();
  g.server.up = true;
  g.set(1);
  g.frames(10);
  assert.equal(g.net(), NET_ON);
  g.load(0);
  g.frames(10);
  assert.equal(g.net(), NET_ON, "a quest accepted, still in the village");

  g.village(false);
  g.load(1);
  g.frames(1);
  assert.equal(g.net(), NET_DOWN);
  assert.equal(g.untilBegin(1000), Infinity, "stays down through the quest");
  assert.equal(g.net(), NET_OFF);
  assert.equal(g.want(), 1);
  assert.deepEqual(g.row(), { on: true, value: "PAUSED" });

  g.village(true);
  assert.equal(g.untilBegin(), 1, "at once, back in the village");
  assert.deepEqual(g.row(), { on: true, value: "JOINING" });
  g.frames(10);
  assert.equal(g.net(), NET_ON);
  assert.deepEqual(g.row(), { on: true, value: "ON" });
});

test("away from the village without a quest (the Training School), it stays on", () => {
  const g = ghosts();
  g.server.up = true;
  g.set(1);
  g.frames(10);
  g.village(false);
  g.frames(500);
  assert.equal(g.net(), NET_ON);
});

test("on, but the server never answers: NO RELAY, with what to set, until it does or Online is off", () => {
  const g = ghosts();
  assert.equal(g.noRelay(), false, "off");
  g.server.up = true;
  g.set(1);
  while (g.net() !== NET_ON) g.frames(1);
  g.frames(SILENT);
  assert.equal(g.noRelay(), false);
  assert.deepEqual(g.row(), { on: true, value: "ON" });
  assert.match(g.help(), /^Others online/);
  g.frames(1);
  assert.equal(g.noRelay(), true);
  assert.deepEqual(g.row(), { on: true, value: "NO RELAY" });
  fits(g.help());
  assert.match(g.help(), /packet\nrelay to Yes/);
  assert.equal(g.net(), NET_ON, "it stays on: the relay may come yet");
  g.alive();
  g.frames(1);
  assert.equal(g.noRelay(), false);
  assert.deepEqual(g.row(), { on: true, value: "ON" });

  // Off and on again with the relay off: said again, for the new session.
  g.set(0);
  g.frames(3);
  assert.deepEqual(g.row(), { on: false, value: "OFF" });
  g.set(1);
  // Each session that hears nothing is taken for lost, three times, before it's left on.
  g.frames(6 * SILENT);
  assert.deepEqual(g.row(), { on: true, value: "NO RELAY" });
  g.set(0);
  g.frames(3);
  assert.equal(g.noRelay(), false);
  assert.deepEqual(g.row(), { on: false, value: "OFF" });
});

test("the Online row's help fits its window: six lines of 26 letters", () => {
  const g = ghosts();
  g.server.up = true;
  g.set(1);
  g.frames(10 + SILENT);
  g.row();
  fits(g.help());
});
