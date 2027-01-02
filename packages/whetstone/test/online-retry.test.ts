// Village ghosts' Online (blob/village-ghosts.c): a failure to get online
// tries again by itself, waiting longer each time; only REFUSED waits for the
// player. And what it says of the hunter once it is: its gesture.
import { KEPT } from "./game.js";
import { ppssppSetupTable } from "../src/patches/ppsspp-setup.js";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { bootGhosts, IO } from "./ghosts-boot.js";

const TABLE = 0x08c00000;
const TOWN = 0x08c80000;
const SAVE_TASK = 0x08c90000;
const NET = 0x08ca2000;
const UNITS = 0x08ca4000;
const HUNTER = 0x08ca5000;
const QUEUE = 0x08ca8000;
const HUD = 0x08ca9000;
const POKKE = 0x8b;
const VTABLE = 0x08cac000;
const MOTION_OF = 0x08cac100;
const ANY_MOTION = 0x08cad000;
/** Where the village menu's last row, 13, has its label's ID; two bytes a row. */
const LAST_ROW = 0x08caa01a;
const EXT = 0x08b10000;
const AWAY_NOW = 0x08b0fff0;
const LANGUAGES_OWN = 0x08b0ffe0;
const ADD_SETTING = 0x08b0f000;
const SAVEDATA_INIT = 0x08b0e000;
const SAVEDATA_STATUS = 0x08b0e040;
const MSG_INIT = 0x08b0e080;
const MSG_STATUS = 0x08b0e0c0;
const OSK_STATUS = 0x08b0e100;
const JOIN = 0x08b0e140;

/** village-ghosts.c's NET_* and the net code's tick results. */
const NET_OFF = 0;
const NET_SCAN = 2;
const NET_JOIN = 3;
const NET_ON = 4;
const NET_DOWN = 5;
const NET_SHUT = 6;
const TICK_UP = 1;
const TICK_JOINED = 2;
const TICK_DOWN = 5;
const NET_PHASE_UP = 1;
const NET_PHASE_DOWN = 2;
/** Frames from the bring-up to on, with a scan: LOGIN_WAIT and a few steps. */
const COMES_ON = 12;
const RETRY_FIRST = 150;
const RETRY_MOST = 1800;
const SILENT = 240;
const WOULD_BLOCK = 0x80410709;
const HUB = [0x02, 0x57, 0x48, 0x53, 0x54, 0x00];
const BEACON = [0x3e, 0x5d, 0x1a, 0xbe, 0x7b, 0xd8];
const SCAN_BYTES = 28;

function ghosts({ direct = false, auto = false } = {}) {
  const externs: Record<string, number> = {
    rf_net_online: 0x10,
    rf_add_setting: ADD_SETTING,
    rf_ghost_auto: auto ? 2 : 1,
    ...(direct && { sceNetAdhocctlJoin: JOIN }),
    rf_ghost_savedata_init: SAVEDATA_INIT,
    rf_ghost_savedata_status: SAVEDATA_STATUS,
    rf_ghost_msg_init: MSG_INIT,
    rf_ghost_msg_status: MSG_STATUS,
    rf_ghost_osk_status: OSK_STATUS,
    rf_village_menu_id: LAST_ROW,
  };
  externs.rf_away_now = AWAY_NOW;
  externs.rf_languages_own = LANGUAGES_OWN;
  const g = bootGhosts(externs, EXT, [
    { call: 0x088bfa38, target: SAVEDATA_INIT },
    { call: 0x088c009c, target: SAVEDATA_STATUS },
    { call: 0x088bfec8, target: MSG_INIT },
    { call: 0x088c0118, target: MSG_STATUS },
  ]);
  const { cpu, symbol, arg } = g;
  const ext = (name: string) => externs[name]!;

  /** The server: up (it lists the beacon), down (bring-up fails), or another one (no beacon). */
  const server = { up: false, beacon: true, slow: false, pokke: true };
  /** The joins with no dialog: how many, the group's name in each, and what the handler hears next. */
  const direct_ = { joins: [] as string[], event: 1 as number | null, dialogs: 0, scans: 0 };
  let away = 0;
  cpu.native.set(AWAY_NOW, () => away);
  let languages = 0;
  cpu.native.set(LANGUAGES_OWN, () => languages);
  let begins = 0;
  let leaves = 0;
  let handler = 0;
  let netconfStatus = 0;
  let savedataStatus = 0;
  let msgStatus = 0;
  let oskStatus = 0;
  const dialogInits: { kind: "savedata" | "msg"; param: number; netconfWas: number }[] = [];
  const inbox: { mac: number[]; data: Buffer }[] = [];
  const box = symbol("rf_ghost_box");
  const net = () => cpu.u32(box + 0x24);
  const link = ext("rf_net_link");
  cpu.native.set(ext("rf_ghost_begin"), () => {
    begins++;
    cpu.setU8(link, server.up || server.slow ? NET_PHASE_UP : NET_PHASE_DOWN);
    return 0;
  });
  cpu.native.set(ext("rf_ghost_leave"), () => (leaves++, 0));
  cpu.native.set(JOIN, () => {
    direct_.joins.push(
      cpu
        .bytes(arg(0) + 8, 8)
        .toString("latin1")
        .replace(/\0+$/, ""),
    );
    return 0;
  });
  cpu.native.set(ext("rf_ghost_scan"), () => (direct_.scans++, 0));
  cpu.native.set(ext("rf_ghost_join"), () => {
    direct_.dialogs++;
    netconfStatus = 2; // DIALOG_RUNNING
    return 0;
  });
  cpu.native.set(ext("rf_ghost_netconf_status"), () => netconfStatus);
  cpu.native.set(ext("rf_ghost_netconf_shut"), () => ((netconfStatus = 0), 0));
  cpu.native.set(SAVEDATA_INIT, () => {
    dialogInits.push({ kind: "savedata", param: arg(0), netconfWas: netconfStatus });
    if (netconfStatus > 0) return 0x80110002; // SCE_ERROR_UTILITY_INVALID_STATUS
    savedataStatus = 2;
    return 0;
  });
  cpu.native.set(SAVEDATA_STATUS, () => (netconfStatus > 0 ? 0x80110003 : savedataStatus));
  cpu.native.set(MSG_INIT, () => {
    dialogInits.push({ kind: "msg", param: arg(0), netconfWas: netconfStatus });
    if (netconfStatus > 0) return 0x80110002;
    msgStatus = 2;
    return 0;
  });
  cpu.native.set(MSG_STATUS, () => (netconfStatus > 0 ? 0x80110003 : msgStatus));
  cpu.native.set(OSK_STATUS, () => oskStatus);
  cpu.native.set(ext("rf_ghost_tick"), () => {
    if (net() === NET_DOWN) return TICK_DOWN;
    if (!server.up) return 0;
    if (net() === NET_JOIN) {
      netconfStatus = 0;
      return TICK_JOINED;
    }
    return TICK_UP;
  });
  cpu.native.set(ext("rf_ghost_add_handler"), () => ((handler = arg(0)), 1));
  cpu.native.set(ext("rf_ghost_scan_info"), () => {
    const entries = Buffer.alloc(2 * SCAN_BYTES);
    if (server.beacon) {
      entries.write("WHTSTN01", 8, "latin1");
      Buffer.from(BEACON).copy(entries, 16);
    }
    if (direct && server.pokke) entries.write("POKKE", SCAN_BYTES + 8, "latin1");
    cpu.write(arg(1), entries);
    cpu.setU32(arg(0), entries.length);
    return 0;
  });
  /** Sockets opened and closed, with the net's state as each opened. */
  const sockets = { opened: [] as number[], closed: 0 };
  cpu.native.set(ext("rf_net_pdp_create"), () => (sockets.opened.push(net()), 5));
  cpu.native.set(ext("rf_net_pdp_delete"), () => (sockets.closed++, 0));
  cpu.native.set(ext("rf_net_pdp_recv"), () => {
    const packet = inbox.shift();
    if (!packet) return WOULD_BLOCK;
    cpu.write(arg(1), Buffer.from(packet.mac));
    cpu.write(arg(3), packet.data);
    cpu.setU32(arg(4), packet.data.length);
    return 0;
  });
  /** What the disc sent the beacon. */
  const toBeacon: Buffer[] = [];
  /** And the hub, for the others. */
  const toHub: Buffer[] = [];
  cpu.native.set(ext("rf_net_pdp_send"), () => {
    const [mac, data, bytes] = [arg(1), arg(3), arg(4)];
    const read = (at: number, n: number) => Array.from({ length: n }, (_, k) => cpu.u8(at + k));
    if (read(mac, 6).join() === BEACON.join()) toBeacon.push(Buffer.from(read(data, bytes)));
    else toHub.push(Buffer.from(read(data, bytes)));
    return 0;
  });
  const settings: number[] = [];
  cpu.native.set(ADD_SETTING, () => (settings.push(arg(0)), 0));

  // The village, with no quest taken: the players table's flags word, the net code's state offline.
  cpu.setU32(ext("rf_ghost_players"), TABLE);
  cpu.setU32(TABLE + 0x6af14, 1);
  cpu.setU32(ext("rf_net_state"), NET);
  cpu.setU32(ext("rf_ghost_town"), TOWN);
  cpu.setU32(ext("rf_ghost_save_task"), SAVE_TASK);
  g.init();
  const online = settings.find((at) => cpu.string(cpu.u32(at)) === "Online");
  assert.ok(online, "the Online row is added");

  const frame = () => {
    // The adhocctl handler hears the scan end, a frame after it starts.
    if (net() === NET_SCAN && handler) cpu.call(handler, [3, 0, 0]);
    // And a join with no dialog end.
    else if (net() === NET_JOIN && direct && direct_.event !== null && !netconfStatus && handler)
      cpu.call(handler, [direct_.event, 0, 0]);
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
  const townState = (state: number) => cpu.setU32(TOWN, state);
  const callSavedataInit = (param: number) => cpu.call(g.hooks!.calls[1]!, [param]);
  const callSavedataStatus = () => cpu.call(g.hooks!.calls[2]!, []);
  const callMsgInit = (param: number) => cpu.call(g.hooks!.calls[3]!, [param]);
  const callMsgStatus = () => cpu.call(g.hooks!.calls[4]!, []);
  const auto_ = settings.find((at) => cpu.string(cpu.u32(at)) === "Auto-connect");
  assert.ok(auto_, "the Auto-connect row is added");
  return {
    direct: direct_,
    sockets,
    auto: {
      get: () => cpu.call(cpu.u32(auto_ + 0x10), []),
      set: (choice: number) => cpu.call(cpu.u32(auto_ + 0x14), [choice]),
      help: () => cpu.string(cpu.u32(auto_ + 4)),
    },
    /** "Exit game" at the bed, and a save loaded: how far up the net was left, and whether going down. */
    reload: (progress: number, phase = NET_PHASE_UP) => {
      cpu.setU8(link, phase);
      cpu.setU8(link + 5, progress);
      g.init();
      cpu.setU8(link + 5, 0);
    },
    leaves: () => leaves,
    /** The game's network online (the hall), and its net code's phase and how far up it is. */
    hall: (on: boolean, phase = NET_PHASE_UP, progress = 4) => {
      cpu.setU32(NET + 0x10, on ? 1 : 0);
      cpu.setU8(link, phase);
      cpu.setU8(link + 5, progress);
    },
    load,
    village,
    townState,
    setSaveRunning: (savedata: boolean, msg = false) => {
      cpu.setU8(SAVE_TASK + 0x970, savedata ? 1 : 0);
      cpu.setU8(SAVE_TASK + 0x971, msg ? 1 : 0);
    },
    setDialogStatus: (opts: {
      netconf?: number;
      savedata?: number;
      msg?: number;
      osk?: number;
    }) => {
      if (opts.netconf !== undefined) netconfStatus = opts.netconf;
      if (opts.savedata !== undefined) savedataStatus = opts.savedata;
      if (opts.msg !== undefined) msgStatus = opts.msg;
      if (opts.osk !== undefined) oskStatus = opts.osk;
    },
    callSavedataInit,
    callSavedataStatus,
    callMsgInit,
    callMsgStatus,
    dialogInits,
    server,
    fail: () => cpu.setU8(link, NET_PHASE_DOWN),
    /** The town bank is in, as in the village: another server waits for it to be told from a LAN. */
    townBank: () => cpu.native.set(symbol("rf_town_ready"), () => 1),
    /** PPSSPP's networking is on, and ppsspp-setup.c has written its settings for the next start. */
    settingsWait: () => {
      cpu.native.set(ext("rf_setup_wlan"), () => 1);
      cpu.native.set(symbol("rf_town_ready"), () => 1);
      cpu.setU32(KEPT, 1);
    },
    net,
    frames,
    untilBegin,
    row,
    help,
    noRelay,
    set,
    alive,
    toBeacon,
    toHub,
    /** What the player ticked, and what each peer has, by slot; a packet from a peer. */
    speaks: (mask: number) => (languages = mask),
    spoken: (slot: number) => cpu.u16(symbol("rf_ghost_languages") + slot * 2),
    hear: (mac: number[], data: Buffer) => inbox.push({ mac, data }),
    /** The hunter in the village, in this action of this group, its legs in this motion. */
    acts: (group: number, action: number, motion: number) => {
      cpu.setU32(ext("rf_ghost_units"), UNITS);
      cpu.setU32(UNITS + 0xc, HUNTER);
      cpu.setU16(HUNTER + 0x29a, POKKE);
      cpu.setU8(HUNTER + 0x298, group);
      cpu.setU8(HUNTER + 0x299, action);
      cpu.setU16(HUNTER + 0x324, motion);
      cpu.setU32(ext("rf_ghost_queue"), QUEUE);
    },
    /** The hunter stands in this place of the village, or with none is between two. */
    place: (stage: number | null) => {
      cpu.setU32(ext("rf_ghost_units"), UNITS);
      cpu.setU32(UNITS + 0xc, stage === null ? 0 : HUNTER);
      cpu.setU16(HUNTER + 0x29a, stage ?? 0);
      cpu.setU32(ext("rf_ghost_queue"), QUEUE);
    },
    /** How often PPSSPP's settings were looked at (ppsspp-setup.c), which reads files. */
    looks: () => {
      const seen = { count: 0 };
      cpu.native.set(symbol("rf_setup_village"), () => (seen.count++, 0));
      return seen;
    },
    /** The hunter class's motion lookup, finding one with nothing in it: how often each was asked for. */
    motions: () => {
      const asked: number[] = [];
      cpu.setU32(HUNTER, VTABLE);
      cpu.setU32(VTABLE + 0x20, MOTION_OF);
      cpu.setU32(ANY_MOTION, 0x80000002);
      cpu.native.set(MOTION_OF, () => (asked.push(arg(1)), ANY_MOTION));
      return asked;
    },
    /** The PSP is on its way to sleep: the game's power callback flags it two bytes past the hunter's index. */
    goesToSleep: () => cpu.setU8(TABLE + 0x2a, 1),
    /** Where rf_ghost_self has the hunter: whether it's in the village, and the place. */
    self: () => ({ inVillage: cpu.u8(box + 8), stage: cpu.u8(box + 0xa) }),
    away: (now: number) => (away = now),
    awayOf: (slot: number) => cpu.u8(symbol("rf_ghost_away") + slot),
    gestureOf: (slot: number) => cpu.u8(box + 0x1eed + slot),
    /** Hook 8's call for a START menu, as `struct rf_menu`; gives what the blob left in it. */
    menu: (site: number, cursor: number, s2 = 0, handled = 0) => {
      const [m, colour] = [0x08b00200, 0x08b00300];
      cpu.fill(m, 64, 0);
      cpu.fill(HUD + 0x570, 0xa0, 0xee);
      cpu.setU32(m, HUD);
      cpu.setU32(m + 4, cursor);
      cpu.setU8(colour, 0xa);
      cpu.setU32(m + 16, colour);
      cpu.setU32(m + 20, s2);
      cpu.setU32(m + 24, site);
      cpu.setU32(m + 32, handled);
      cpu.setU32(m + 36, -1);
      g.hook(8, m);
      return {
        colour: cpu.u8(colour),
        handled: cpu.u32(m + 32),
        result: cpu.u32(m + 36) | 0,
        help: cpu.u16(HUD + 0x5fc),
        pick: [...cpu.bytes(HUD + 0x57e, 3)],
      };
    },
    hears: (mac: number[], data: Buffer) => void inbox.push({ mac, data }),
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
  assert.match(g.help(), /game\nclosed[^]*packet relay \(1\.20\+\) Yes/);
});

test("a failure with PPSSPP's settings written for the next start says to restart, not RETRYING", () => {
  const g = ghosts();
  g.set(1);
  g.untilBegin();
  g.untilBegin();
  assert.deepEqual(g.row(), { on: true, value: "RETRYING" });
  g.settingsWait();
  assert.deepEqual(g.row(), { on: true, value: "RESTART" });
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
  g.frames(COMES_ON);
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
  g.townBank();
  g.set(1);
  g.frames(10);
  assert.equal(g.want(), 0);
  assert.equal(g.net(), NET_OFF);
  assert.deepEqual(g.row(), { on: true, value: "REFUSED" });
  fits(g.help());
  assert.match(g.help(), /Close\nthe game[^]*packet relay \(1\.20\+\) Yes/);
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

test("turned off while it's connecting, it stays off when that fails", () => {
  const g = ghosts();
  g.server.slow = true;
  g.set(1);
  g.frames(30);
  g.set(0);
  g.frames(5);
  g.fail();
  g.frames(5);
  assert.deepEqual(g.row(), { on: false, value: "OFF" });
  assert.equal(g.untilBegin(2 * RETRY_MOST), Infinity);
});

test("leaving on a village quest takes the net down, for PPSSPP's fast-forward; back in the village it joins again", () => {
  const g = ghosts();
  g.server.up = true;
  g.set(1);
  g.frames(COMES_ON);
  assert.equal(g.net(), NET_ON);
  g.load(0);
  g.frames(COMES_ON);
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
  g.frames(COMES_ON);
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
  assert.match(g.help(), /^In the village: 0\n\nHunters/);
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

test("doesn't start joining at the bed or while saving, but still joins from the START menu", () => {
  const g = ghosts();
  g.server.up = true;
  g.townState(15); // at the House's bed
  g.set(1);
  g.frames(20);
  assert.equal(g.net(), NET_OFF);

  g.townState(0);
  g.setSaveRunning(true);
  g.frames(20);
  assert.equal(g.net(), NET_OFF);

  g.setSaveRunning(false);
  g.setDialogStatus({ osk: 2 });
  g.frames(20);
  assert.equal(g.net(), NET_OFF);

  // Back in the START menu (state 12): joins right away.
  g.setDialogStatus({ osk: 0 });
  g.townState(12);
  g.frames(COMES_ON);
  assert.equal(g.net(), NET_ON);
});

test("a save or message dialog started during NET_JOIN waits for Netconf to shut down, then runs cleanly", () => {
  const g = ghosts();
  g.server.up = true;
  g.set(1);
  while (g.net() !== NET_JOIN) g.frames(1);
  // Netconf is running (status 2) as the player initiates a save.
  assert.equal(g.callSavedataInit(0x08c90018), 0);
  assert.equal(g.net(), NET_SHUT);
  assert.deepEqual(g.dialogInits, [], "real SavedataInitStart hasn't fired while Netconf is open");
  assert.equal(g.callSavedataStatus(), 1, "game waits on DIALOG_INIT instead of WRONG_TYPE");

  // Netconf finishes and shuts down on the next pad ticks.
  g.setDialogStatus({ netconf: 3 });
  g.frames(2);
  assert.equal(g.net(), NET_DOWN);
  assert.equal(g.callSavedataStatus(), 2, "real SavedataInitStart ran once Netconf closed");
  assert.deepEqual(g.dialogInits, [{ kind: "savedata", param: 0x08c90018, netconfWas: 0 }]);
  g.frames(1);
  assert.equal(g.net(), NET_OFF);

  // While the save dialog runs, Online stays down; once it finishes, Online joins again.
  g.frames(10);
  assert.equal(g.net(), NET_OFF);
  g.setDialogStatus({ savedata: 0 });
  g.frames(COMES_ON);
  assert.equal(g.net(), NET_ON);

  // Same for MsgDialog during NET_JOIN.
  g.set(0);
  g.frames(3);
  g.set(1);
  while (g.net() !== NET_JOIN) g.frames(1);
  assert.equal(g.callMsgInit(0x08c90688), 0);
  assert.equal(g.net(), NET_SHUT);
  assert.equal(g.callMsgStatus(), 1);
  g.setDialogStatus({ netconf: 3 });
  g.frames(2);
  assert.equal(g.callMsgStatus(), 2);
  assert.deepEqual(g.dialogInits.at(-1), { kind: "msg", param: 0x08c90688, netconfWas: 0 });
});

/** The server's PINGS: `there` is 1 when it says how many are in the halls (0 from an older one). */
function pings(there: number, halls: number) {
  const out = Buffer.alloc(16);
  out.write("LNK1", 0, "latin1");
  out[4] = 24;
  out[13] = there;
  out.writeUInt16LE(halls, 14);
  return out;
}

/** A state from a peer: a GHS2 in the village. */
function peerState() {
  const out = Buffer.alloc(24);
  out.write("GHS2", 0, "latin1");
  return out;
}

test("the row's help counts the village's hunters, and the halls' once the server says", () => {
  const g = ghosts();
  g.server.up = true;
  g.set(1);
  while (g.net() !== NET_ON) g.frames(1);
  g.alive();
  const asks = () => g.toBeacon.filter((p) => p[4] === 23);
  const help = () => (g.row(), g.help());
  g.frames(1);
  assert.equal(asks().length, 1, "asked as Online comes on");
  assert.equal(asks()[0]!.toString("latin1", 0, 4), "LNK1");
  assert.equal(asks()[0]!.length, 16);
  assert.equal(asks()[0]!.readUInt16LE(12), 0xffff, "tells no round trip");
  g.frames(149);
  assert.equal(asks().length, 1);
  g.frames(1);
  assert.equal(asks().length, 2, "and every 5 seconds");

  const without = "In the village: 0\n\nHunters in the school or\non a quest are hidden.";
  assert.equal(help(), without, "nothing heard");
  g.hears(BEACON, pings(0, 0));
  g.frames(1);
  assert.equal(help(), without, "a server that doesn't say");
  g.hears(BEACON, pings(1, 5).subarray(0, 15));
  g.frames(1);
  assert.equal(help(), without, "cut short");
  g.hears([2, 0, 0, 0, 0, 9], pings(1, 5));
  g.frames(1);
  assert.equal(help(), without, "not from the server");

  for (const [halls, shown] of [
    [0, "0"],
    [14, "14"],
    [105, "105"],
    [5000, "999"],
  ] as const) {
    g.hears(BEACON, pings(1, halls));
    g.frames(1);
    assert.match(help(), new RegExp(`^In the village: 0\nIn the halls: ${shown}\n\nHunters`));
    fits(help());
  }
  g.hears([2, 0, 0, 0, 0, 9], peerState());
  g.frames(1);
  assert.match(help(), /^In the village: 1\nIn the halls: 999\n/);

  g.hears(BEACON, pings(0, 0));
  g.frames(1);
  assert.match(help(), /^In the village: 1\n\n/, "gone back to an older server");

  // Off and on: what was said before isn't kept, and it asks again at once.
  g.hears(BEACON, pings(1, 14));
  g.frames(1);
  g.set(0);
  g.frames(3);
  g.set(1);
  const was = asks().length;
  while (g.net() !== NET_ON) g.frames(1);
  g.frames(1);
  assert.equal(help(), without);
  assert.equal(asks().length, was + 1);
});

/** The states sent since `from`: flags and move. */
const states = (g: ReturnType<typeof ghosts>, from = 0) =>
  g.toHub
    .slice(from)
    .filter((p) => p.length === 24 && p.toString("latin1", 0, 4) === "GHS2")
    .map((p) => ({
      gesture: (p[6]! >> 2) & 31,
      turn: p[6]! >> 7,
      inVillage: p[6]! & 1,
      move: p[8]!,
    }));

function online() {
  const g = ghosts();
  g.server.up = true;
  g.acts(0, 0, 0);
  g.set(1);
  g.frames(COMES_ON);
  assert.equal(g.net(), NET_ON);
  return g;
}

test("a gesture is said at once, in the state's spare flags, and isn't a run or a walk", () => {
  const g = online();
  const said = (group: number, action: number, motion: number) => {
    // Its first frames are away from the half second's own state.
    const from = g.toHub.length;
    g.acts(group, action, motion);
    g.frames(1);
    const sent = states(g, from);
    assert.equal(sent.length, 1, "at once");
    const { turn: _, ...rest } = sent[0]!;
    return rest;
  };
  g.frames(3);
  // Wave is action 2, a run's number in the walking group.
  assert.deepEqual(said(6, 2, 620), { gesture: 1, inVillage: 1, move: 1 });
  assert.deepEqual(said(6, 16, 640), { gesture: 21, inVillage: 1, move: 1 });
  assert.deepEqual(said(6, 4, 207), { gesture: 22, inVillage: 1, move: 1 }, "up from Despair");
  assert.deepEqual(said(0, 2, 620), { gesture: 0, inVillage: 1, move: 3 }, "running");
  assert.deepEqual(said(0, 1, 620), { gesture: 0, inVillage: 1, move: 2 }, "walking");
  // The gestures' group before its motion starts, and motions either side of theirs.
  for (const motion of [1, 206, 208, 619, 641]) {
    g.acts(6, 2, motion);
    g.frames(1);
    assert.equal(states(g).at(-1)!.gesture, 0, `motion ${motion}`);
  }
});

const LANGUAGES_AT = 4 + 9 * 2;

test("the languages ticked go out in the identity's last word, again as they change, and a slot's go with its peer", () => {
  const g = online();
  g.frames(60);
  const told = () =>
    g.toHub.filter((p) => p.length === 96).map((p) => p.readUInt16LE(LANGUAGES_AT));
  assert.deepEqual([...new Set(told())], [0]);
  g.speaks(0x101);
  g.frames(60);
  assert.equal(told().at(-1), 0x101);

  const state = Buffer.alloc(24);
  state.write("GHS2");
  state[6] = 1; // in the village
  const gone = Buffer.from(state);
  gone[6] = 0;
  gone[8] = 4; // MOVE_GONE
  const identity = Buffer.alloc(96);
  identity.write("GHI2");
  identity.write("Anna", 4, "utf16le");
  identity.writeUInt16LE(0x102, LANGUAGES_AT);
  const [anna, bobby] = [1, 2].map((n) => [2, 0, 0, 0, 0, n]) as [number[], number[]];
  g.hear(anna, state);
  g.hear(anna, identity);
  g.frames(1);
  assert.equal(g.spoken(0), 0x102);
  g.hear(anna, gone);
  g.hear(bobby, state);
  g.frames(1);
  assert.equal(g.spoken(0), 0, "Bobby's now, who hasn't said");
});

test("an away player's state has its heading at half length at once, whatever the gesture", () => {
  const g = online();
  g.frames(3);
  const said = () => {
    const p = g.toHub.filter((q) => q.readUInt32LE(0) === 0x32534847).at(-1)!;
    return [(p[6]! >> 2) & 0x1f, Math.round(Math.hypot(p.readInt8(9), p.readInt8(10)))];
  };
  assert.deepEqual(said(), [0, 127]);
  g.away(1);
  g.frames(1);
  assert.deepEqual(said(), [0, 64]);
  g.acts(6, 4, 623);
  g.frames(1);
  assert.deepEqual(said(), [4, 64], "still sitting in Despair");
  g.away(0);
  g.frames(1);
  assert.deepEqual(said(), [4, 127]);
});

/** A peer's state, standing in the village. */
const state = (gesture: number, seq: number, [dx, dz] = [0, 127]) => {
  const p = Buffer.alloc(24);
  p.write("GHS2", "latin1");
  p.writeUInt16LE(seq, 4);
  p[6] = 1 | (gesture << 2);
  p[7] = POKKE;
  p[8] = 1;
  p.writeInt8(dx!, 9);
  p.writeInt8(dz!, 10);
  return p;
};

test("a peer's gesture is kept with its slot; one this disc doesn't know is none", () => {
  const g = online();
  const mac = [2, 0, 0, 0, 0, 7];
  for (const [k, [sent, kept]] of [
    [21, 21],
    [22, 22],
    [23, 0],
    [1, 1],
    [32 + 22, 32 + 22],
    [32 + 23, 0],
    [32, 0],
    [63, 0],
    [0, 0],
  ].entries()) {
    g.hears(mac, state(sent!, k));
    g.frames(1);
    assert.equal(g.gestureOf(0), kept, `gesture ${sent}`);
  }
});

test("a peer whose heading comes at half length is away, at a gesture or not", () => {
  const g = online();
  const mac = [2, 0, 0, 0, 0, 7];
  for (const [k, [gesture, dx, dz, away]] of [
    [0, 0, 64, 1],
    [4, -45, 45, 1],
    [4, -90, 90, 0],
    [0, 127, 0, 0],
    [0, 0, -64, 1],
    [0, 0, 0, 0],
  ].entries()) {
    g.hears(mac, state(gesture!, k, [dx!, dz!]));
    g.frames(1);
    assert.deepEqual([g.awayOf(0), g.gestureOf(0)], [away, gesture], `${dx} ${dz}`);
  }
});

test("each start of a gesture changes its turn, which holds until it's over", () => {
  const g = online();
  const turns: number[] = [];
  for (let k = 0; k < 3; k++) {
    const from = g.toHub.length;
    g.acts(6, 9, 621);
    g.frames(20);
    const now = states(g, from);
    assert.ok(now.length > 1 && now.every((s) => s.gesture === 2 && s.turn === now[0]!.turn));
    turns.push(now[0]!.turn);
    g.acts(0, 0, 1);
    g.frames(1);
  }
  assert.deepEqual(turns, [turns[0], 1 - turns[0]!, turns[0]]);
});

test("a peer's gesture starts over with a new turn, even if the stop between went unheard", () => {
  const g = online();
  const asked = g.motions();
  g.frames(30); // ghosts wait for a new place to settle
  const mac = [2, 0, 0, 0, 0, 7];
  let seq = 0;
  const hears = (...gestures: number[]) => {
    for (const n of gestures) g.hears(mac, state(n, seq++));
    g.frames(3);
  };
  hears(2);
  assert.deepEqual(asked, [621]);
  hears(2);
  assert.deepEqual(asked, [621], "still the same one");
  hears(0, 32 + 2);
  assert.deepEqual(asked, [621, 621], "again, all in a frame");
  hears(32 + 4);
  hears(32 + 5);
  assert.deepEqual(asked, [621, 621, 623, 624], "one straight into another");
});

test("the village's Gestures is never greyed and opens, Online on or off", () => {
  const [LABEL, SELECT, QUEST_SELECT] = [4, 5, 1];
  const row = (n: number) => LAST_ROW - (13 - n) * 2;
  const left = { colour: 0xa, handled: 0, result: -1, help: 0xeeee, pick: [0xee, 0xee, 0xee] };
  const opened = { ...left, handled: 1, result: 0, help: 12, pick: [0, 0, 0] };
  const g = online();
  for (const one of [ghosts(), g]) {
    assert.deepEqual(one.menu(LABEL, 0, row(3)), { ...left, colour: 0 });
    assert.deepEqual(one.menu(SELECT, 3), opened);
  }
  assert.deepEqual(g.menu(LABEL, 0, row(4)), left, "another row");
  assert.deepEqual(g.menu(SELECT, 4), left, "another entry");
  assert.deepEqual(g.menu(QUEST_SELECT, 3), left, "the quest's menu");
  assert.deepEqual(g.menu(SELECT, 3, 0, 1), { ...left, handled: 1 }, "another feature's already");
});

test("going to sleep, the PSP doesn't lose the local hunter, Online on or off", () => {
  for (const g of [ghosts(), online()]) {
    g.acts(0, 0, 1);
    g.frames(1);
    assert.deepEqual(g.self(), { inVillage: 1, stage: POKKE });
    g.goesToSleep();
    g.frames(1);
    assert.deepEqual(g.self(), { inVillage: 1, stage: POKKE });
  }
});

test("going to sleep, the PSP still has the other hunters about", () => {
  const g = online();
  const asked = g.motions();
  g.frames(30);
  g.goesToSleep();
  g.hears([2, 0, 0, 0, 0, 7], state(2, 0));
  g.frames(3);
  assert.deepEqual(asked, [621]);
});

test("the local hunter's index is only ever read as the byte it is", () => {
  const blob = path.join(import.meta.dirname, "../blob");
  const wide = readdirSync(blob)
    .filter((f) => /\.[ch]$/.test(f))
    .filter((f) =>
      /\*\s*\([^()]*\b[us](?:16|32)\s*\*\)\s*\([^()]*\bSAVE_HUNTER\b/.test(
        readFileSync(path.join(blob, f), "utf8"),
      ),
    );
  assert.deepEqual(wide, []);
});

/** On, joined with no dialog. */
function joined() {
  const g = ghosts({ direct: true });
  g.server.up = true;
  g.set(1);
  g.frames(COMES_ON);
  assert.equal(g.net(), NET_ON);
  return g;
}

test("a listed group is joined from the scan, with no dialog, its one socket opened as it does", () => {
  const g = joined();
  assert.deepEqual(g.direct, { joins: ["POKKE"], event: 1, dialogs: 0, scans: 1 });
  assert.deepEqual(g.sockets, { opened: [NET_JOIN], closed: 0 });
});

test("a group the scan doesn't list is left to the dialog, which makes it", () => {
  const g = ghosts({ direct: true });
  g.server.up = true;
  g.server.pokke = false;
  g.set(1);
  g.frames(COMES_ON);
  assert.equal(g.net(), NET_ON);
  assert.deepEqual([g.direct.joins.length, g.direct.dialogs], [0, 1]);
});

test("another server's group isn't joined, listed or not", () => {
  const g = ghosts({ direct: true });
  g.server.up = true;
  g.server.beacon = false;
  g.townBank();
  g.set(1);
  g.frames(COMES_ON);
  assert.deepEqual(g.row(), { on: true, value: "REFUSED" });
  assert.deepEqual([g.direct.joins.length, g.direct.dialogs], [0, 0]);
  assert.equal(g.sockets.opened.length, 0, "nor a socket opened, which may stop the game");
});

test("back from a village quest it joins without a scan; after a silence, or set by hand, it scans first", () => {
  const g = joined();
  const trip = () => {
    g.village(false);
    g.load(1);
    g.frames(3);
    assert.equal(g.net(), NET_OFF);
    g.village(true);
    g.frames(COMES_ON);
  };
  trip();
  assert.deepEqual([g.direct.joins.length, g.direct.scans], [2, 2], "the server never answered");
  g.alive();
  g.frames(1);
  g.village(false);
  g.load(1);
  g.frames(3);
  assert.equal(g.net(), NET_OFF);
  assert.equal(g.sockets.closed, 2);
  g.village(true);
  g.frames(COMES_ON);
  assert.equal(g.net(), NET_ON);
  assert.deepEqual([g.direct.joins.length, g.direct.scans], [3, 2]);
  assert.deepEqual(g.sockets.opened.length, 3);
  g.alive();
  g.frames(SILENT + 3 + COMES_ON);
  assert.equal(g.net(), NET_ON);
  assert.deepEqual([g.direct.joins.length, g.direct.scans], [4, 3]);
  g.set(0);
  g.frames(3);
  g.server.beacon = false;
  g.townBank();
  g.set(1);
  g.frames(COMES_ON);
  assert.deepEqual(g.row(), { on: true, value: "REFUSED" });
  assert.equal(g.direct.joins.length, 4, "another server now: nothing joined");
});

for (const [what, event] of [
  ["fails", 0],
  ["never ends", null],
] as const) {
  test(`a join from the scan that ${what} goes on to the dialog`, () => {
    const g = ghosts({ direct: true });
    g.server.up = true;
    g.direct.event = event;
    g.set(1);
    g.frames(2 * COMES_ON + 160);
    assert.equal(g.net(), NET_ON);
    assert.deepEqual(g.direct, { joins: ["POKKE"], event, dialogs: 1, scans: 2 });
    assert.equal(g.sockets.opened.length - g.sockets.closed, 1);
  });
}

test("a save started while it joins from the scan opens at once, and the join goes on", () => {
  const g = ghosts({ direct: true });
  g.server.up = true;
  g.direct.event = null;
  g.set(1);
  while (g.net() !== NET_JOIN) g.frames(1);
  g.callSavedataInit(0x08c90018);
  assert.deepEqual(g.dialogInits, [{ kind: "savedata", param: 0x08c90018, netconfWas: 0 }]);
  assert.equal(g.net(), NET_JOIN);
  g.direct.event = 1;
  g.frames(1);
  assert.equal(g.net(), NET_ON);
});

test("off, or away on a quest, halfway through a join from the scan: down, its socket closed", () => {
  for (const stop of [
    (g: ReturnType<typeof ghosts>) => g.set(0),
    (g: ReturnType<typeof ghosts>) => (g.village(false), g.load(1)),
  ]) {
    const g = ghosts({ direct: true });
    g.server.up = true;
    g.direct.event = null;
    g.set(1);
    while (g.net() !== NET_JOIN) g.frames(1);
    stop(g);
    g.frames(3);
    assert.equal(g.net(), NET_OFF);
    assert.equal(g.sockets.opened.length, g.sockets.closed);
  }
});

test("after the hall it comes up again once the game's net is down, or after 4 s", () => {
  const g = joined();
  const after = (phase: number, progress: number) => {
    g.hall(true);
    g.frames(10);
    assert.equal(g.net(), NET_OFF);
    g.hall(false, phase, progress);
    return g.untilBegin();
  };
  assert.equal(after(NET_PHASE_DOWN, 0), 5);
  g.frames(COMES_ON);
  assert.equal(after(NET_PHASE_DOWN, 1), 120, "still going down");
  g.frames(COMES_ON);
  assert.equal(after(NET_PHASE_UP, 0), 120, "coming up");
});

test("Auto-connect is off by default, and on turns Online on once in the village, not again once it's set off", () => {
  const g = ghosts();
  g.server.up = true;
  g.frames(30);
  assert.equal(g.auto.get(), 0);
  assert.equal(g.want(), 0);
  g.auto.set(1);
  assert.equal(g.auto.get(), 1);
  g.village(false);
  g.frames(5);
  assert.equal(g.want(), 0, "not out of the village");
  g.village(true);
  g.frames(COMES_ON + 1);
  assert.equal(g.net(), NET_ON);
  g.set(0);
  g.frames(300);
  assert.equal(g.want(), 0, "the player's word");
  g.auto.set(1);
  g.frames(1);
  assert.equal(g.want(), 1, "asked for again");
  g.auto.set(0);
  g.frames(5);
  assert.equal(g.want(), 1, "off leaves Online as it is");
  assert.equal(g.auto.get(), 0);
});

test("Auto-connect on this disc by default: on by itself; on another server it's refused once", () => {
  const g = ghosts({ auto: true });
  assert.equal(g.auto.get(), 1);
  fits(g.auto.help());
  g.server.up = true;
  g.server.beacon = false;
  g.townBank();
  g.frames(COMES_ON + 1);
  assert.deepEqual(g.row(), { on: true, value: "REFUSED" });
  assert.equal(g.untilBegin(4 * RETRY_MOST), Infinity);
});

test("Online set OFF stays off when a save is loaded again; ON, Auto-connect brings it back", () => {
  const g = ghosts({ auto: true });
  g.server.up = true;
  g.frames(COMES_ON + 1);
  assert.equal(g.net(), NET_ON);
  g.set(0);
  g.frames(3);
  g.reload(0, NET_PHASE_DOWN);
  g.frames(300);
  assert.equal(g.want(), 0, "the player's word, over the load");
  g.set(1);
  g.frames(COMES_ON);
  g.reload(4);
  g.frames(COMES_ON + 2);
  assert.equal(g.net(), NET_ON);
  // Setting Auto-connect ON asks for it again too.
  g.set(0);
  g.auto.set(1);
  g.reload(4);
  g.frames(COMES_ON + 2);
  assert.equal(g.net(), NET_ON);
});

test("a net left up at the title goes down as a save loads, before another comes up", () => {
  const g = ghosts();
  g.server.up = true;
  g.reload(4);
  assert.equal(g.leaves(), 1);
  assert.equal(g.net(), NET_DOWN);
  g.frames(2);
  assert.equal(g.net(), NET_OFF, "and stays so with Auto-connect off");
  g.reload(2, NET_PHASE_DOWN);
  assert.equal(g.leaves(), 1, "going down already: only seen to its end");
  assert.equal(g.net(), NET_DOWN);
  g.frames(2);
  g.reload(0, NET_PHASE_DOWN);
  assert.equal(g.net(), NET_OFF);
  assert.equal(g.leaves(), 1);
});

test("with no scan to say the server's there, no socket is opened before the hunter is in", () => {
  const g = joined();
  g.alive();
  g.frames(1);
  g.village(false);
  g.load(1);
  g.frames(3);
  const opened = g.sockets.opened.length;
  g.direct.event = null; // the server went down meanwhile
  g.village(true);
  g.frames(100);
  assert.equal(g.net(), NET_JOIN);
  assert.equal(g.sockets.opened.length, opened);
  g.direct.event = 1;
  g.frames(1);
  assert.equal(g.net(), NET_ON);
  assert.equal(g.sockets.opened.length, opened + 1);
});

test("PPSSPP's settings are looked at on the hunter's first frame in a place, still black, and not again there", () => {
  const g = ghosts();
  const looks = g.looks();
  const HOUSE = 0x42;
  for (const [k, stage] of [POKKE, HOUSE, POKKE].entries()) {
    g.place(null);
    g.frames(10);
    assert.equal(looks.count, k, "not between places");
    g.place(stage);
    g.frames(1);
    assert.equal(looks.count, k + 1, "at once: later, it's a hitch on screen");
    g.frames(100);
    assert.equal(looks.count, k + 1, "once a place");
  }
});

test("walking out of an online hall, PPSSPP's settings are looked at in the village, not in the hall", () => {
  const g = ghosts();
  const looks = g.looks();
  g.place(POKKE);
  g.frames(30);
  g.hall(true);
  g.frames(10);
  g.place(0x55);
  g.frames(30);
  assert.equal(looks.count, 1);
  g.hall(false); // the game goes offline with the hunter still in the hall
  g.frames(5);
  assert.equal(looks.count, 1, "the hall is still on screen");
  g.place(null);
  g.frames(10);
  g.place(POKKE);
  g.frames(1);
  assert.equal(looks.count, 2);
});

test("on a local ad hoc server without the beacon, the village Online row says LAN and stops retrying", () => {
  const externs: Record<string, number> = {
    rf_net_online: 0x10,
    rf_add_setting: ADD_SETTING,
    rf_ghost_auto: 1,
    rf_ghost_savedata_init: SAVEDATA_INIT,
    rf_ghost_savedata_status: SAVEDATA_STATUS,
    rf_ghost_msg_init: MSG_INIT,
    rf_ghost_msg_status: MSG_STATUS,
    rf_ghost_osk_status: OSK_STATUS,
    rf_village_menu_id: LAST_ROW,
    rf_online_lan: 0x08b0ffd0,
    rf_online_judged: 0x08b0ffc0,
  };
  const g = bootGhosts(externs, EXT, [
    { call: 0x088bfa38, target: SAVEDATA_INIT },
    { call: 0x088c009c, target: SAVEDATA_STATUS },
    { call: 0x088bfec8, target: MSG_INIT },
    { call: 0x088c0118, target: MSG_STATUS },
  ]);
  const { cpu, symbol, arg } = g;
  const ext = (name: string) => externs[name]!;
  cpu.write(ext("rf_setup_text"), ppssppSetupTable());
  let bank = 0;
  cpu.native.set(symbol("rf_town_ready"), () => bank);
  cpu.native.set(symbol("rf_town_held"), () => bank);
  cpu.native.set(ext("rf_setup_devctl"), () => (cpu.setU32(arg(4), 1), 0));
  cpu.native.set(ext("rf_setup_wlan"), () => 1);

  const iniText = Buffer.from(
    "\ufeff[Network]\r\nEnableWlan = True\r\nproAdhocServer = 192.168.1.42\r\nAdhocServerRelayMode = 0\r\n",
  );
  let at = 0;
  cpu.native.set(IO.sceIoOpen, () => {
    const name = cpu.string(arg(0));
    if (name.endsWith("/ppsspp.ini")) return ((at = 0), 3);
    return 0x80010002;
  });
  cpu.native.set(IO.sceIoRead, () => {
    if (arg(0) !== 3) return -1;
    const part = iniText.subarray(at, at + arg(2));
    cpu.write(arg(1), part);
    at += part.length;
    return part.length;
  });
  cpu.native.set(IO.sceIoClose, () => 0);

  let begins = 0;
  let handler = 0;
  let hallLan = 0;
  cpu.native.set(ext("rf_online_lan"), () => hallLan);
  let judged = 0;
  cpu.native.set(ext("rf_online_judged"), () => judged);
  const box = symbol("rf_ghost_box");
  const net = () => cpu.u32(box + 0x24);
  const link = ext("rf_net_link");
  cpu.native.set(ext("rf_ghost_begin"), () => (begins++, cpu.setU8(link, NET_PHASE_UP), 0));
  cpu.native.set(ext("rf_ghost_tick"), () => (net() === NET_DOWN ? TICK_DOWN : TICK_UP));
  cpu.native.set(ext("rf_ghost_add_handler"), () => ((handler = arg(0)), 1));
  cpu.native.set(ext("rf_ghost_scan_info"), () => (cpu.setU32(arg(0), 0), 0));

  const settings: number[] = [];
  cpu.native.set(ADD_SETTING, () => (settings.push(arg(0)), 0));
  cpu.setU32(ext("rf_ghost_players"), TABLE);
  cpu.setU32(TABLE + 0x6af14, 1);
  cpu.setU32(ext("rf_net_state"), NET);
  cpu.setU32(ext("rf_ghost_town"), TOWN);
  cpu.setU32(ext("rf_ghost_save_task"), SAVE_TASK);
  g.init();
  const online = settings.find((s) => cpu.string(cpu.u32(s)) === "Online")!;

  const row = () => {
    const on = cpu.call(cpu.u32(online + 0x10), []) !== 0;
    const values = cpu.u32(online + 8);
    return {
      on,
      value: on ? cpu.string(cpu.u32(values + 4)) : "OFF",
      help: cpu.string(cpu.u32(online + 4)),
    };
  };
  const set = (choice: number) => cpu.call(cpu.u32(online + 0x14), [choice]);
  const frames = (n: number) => {
    for (let k = 0; k < n; k++) {
      if (net() === NET_SCAN && handler) cpu.call(handler, [3, 0, 0]);
      g.hook(2, 0x08b00000);
    }
  };

  // Auto-connect scans behind the loading screen, before PPSSPP's settings can be read.
  set(1);
  frames(COMES_ON + 5);
  assert.equal(net(), NET_SCAN, "waits for the town bank to say which server it is");
  assert.equal(row().value, "JOINING");
  bank = 1;
  cpu.write(g.blob.town!.at, g.blob.town!.stored); // with its code, which wasn't there until now
  frames(COMES_ON + 5);
  assert.equal(net(), NET_OFF, "the village net goes down again");
  assert.equal(begins, 1);
  const shown = row();
  assert.equal(shown.on, true);
  assert.equal(shown.value, "LAN");
  const lines = shown.help.split("\n");
  assert.ok(lines.length <= 6, `${lines.length} lines`);
  for (const line of lines) assert.ok(line.length <= 26, `${line.length} columns: ${line}`);
  assert.match(shown.help, /Online\nGathering Hall/);
  assert.match(shown.help, /Not on LAN\?/);
  assert.match(shown.help, /packet relay No for all/);

  // Does not retry on its own, and stays LAN across a LAN hall trip.
  frames(RETRY_MOST + 100);
  assert.equal(begins, 1);
  cpu.setU32(NET + 0x10, 1);
  frames(5);
  assert.equal(row().value, "LAN", "online, and the hall hasn't scanned yet");
  judged = hallLan = 1;
  frames(5);
  cpu.setU32(NET + 0x10, 0);
  frames(5);
  assert.equal(row().value, "LAN");

  // A hall on another server: no longer LAN.
  hallLan = 0;
  cpu.setU32(NET + 0x10, 1);
  frames(5);
  assert.equal(row().value, "OFF");
  cpu.setU32(NET + 0x10, 0);
  frames(5);
  hallLan = 1;

  // Pressing turns it OFF cleanly.
  set(0);
  assert.equal(row().value, "OFF");

  // Turned on again inside the hall: LAN there too, not a promise of the village.
  cpu.setU32(NET + 0x10, 1);
  frames(5);
  assert.equal(row().value, "OFF");
  set(1);
  assert.equal(row().value, "LAN");
  assert.match(row().help, /^On LAN only/);

  // Nothing answers at the local server: the help names it, as it may be left from another game.
  set(0);
  cpu.setU32(NET + 0x10, 0);
  frames(700);
  cpu.native.set(ext("rf_ghost_begin"), () => (cpu.setU8(link, NET_PHASE_DOWN), 0));
  cpu.native.set(ext("rf_ghost_tick"), () => TICK_DOWN);
  set(1);
  frames(60);
  assert.equal(row().value, "RETRYING");
  assert.match(row().help, /local network/);
  cpu.native.set(ext("rf_setup_wlan"), () => 0);
  assert.match(row().help, /Networking: on/, "networking off is what's wrong");
  cpu.native.set(ext("rf_setup_wlan"), () => 1);
  for (const line of row().help.split("\n")) assert.ok(line.length <= 26, line);
});
