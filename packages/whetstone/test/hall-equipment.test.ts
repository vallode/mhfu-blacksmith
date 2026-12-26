import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import {
  findHallBoxInit,
  findQuestDeparture,
  HALL_STAGE,
  hallEquipmentObjects,
  hallEquipmentReport,
  HUNTER_STAGE,
  hallSyncExterns,
} from "../src/patches/hall-equipment.js";
import { hi16, jalTo, jTo } from "../src/patches/mips.js";
import { BLOB, GAME_TASK, HUNTER, SAVE, NET_EXTERNS_AT, SHARED_PORT, bootBlob } from "./game.js";
import type { Cpu } from "./mips-cpu.js";
import { openDisc, realDisc } from "./real-discs.js";

const LOBBY = GAME_TASK;
const SWITCH = LOBBY + 0x400;
const TABLE = LOBBY + 0x800;
const HOUSE = LOBBY + 0x900;
const OTHER = LOBBY + 0x940;
const OUT = LOBBY + 0xa00;
const INIT = 0x09adc998;
const POINT = 0x09d634d8;
/** The hall closing for an online quest: its call, and what puts the models in the quest's order. */
const CLOSING = LOBBY + 0xb00;
const QUEST_ORDER = LOBBY + 0xb40;
const TOWN = 0x09b30000;
const FARM_STAGE = 0x2e;
const STACK = 0x09fff000;
/** EU's (src/patches/harvest.ts's prompt hunter on the EU disc). */
const SYNC_OFF = hallSyncExterns({} as never, false).externs;
const EXTERNS = {
  rf_hall_box_site: FIRST_CALL_SITE,
  rf_hall_box_hunter: 0x088dcebc,
  rf_hall_box_players: 0x09a4f0c4,
  ...SYNC_OFF,
};
/** The sync's externs on EU (the Wardrobe's net, the net manager, the spawn queue). */
const SYNC = {
  ...NET_EXTERNS_AT,
  rf_hall_sync_on: 0x0890e3f8,
  rf_hall_sync_units: 0x09a4f0c4,
  rf_hall_sync_lobby_draw: 0x089baf48,
  rf_hall_sync_net: 0x09a0b544,
  rf_hall_sync_queue: 0x09b23690,
  rf_hall_sync_session: 0x09a1fe98,
  rf_hall_sync_add: 0x0889c914,
};
const PLAYERS = 0x09a20000;
const PAD_READ = 0x08868f50;
/** FUComplete's two checks, put where its code goes. */
const FUC_CHECK = 0x09e00000;
const FUC_ROTATION = 0x09e00100;

const branch = (from: number, to: number) =>
  (0x10000000 | (((to - (from + 4)) >> 2) & 0xffff)) >>> 0;

/** A box case as the game has it (EU's words): init(town + 0xA888, farm), then the town's state. */
const boxCase = (at: number, farm: number, state: number) => [
  0x26042890,
  0x24847ff8,
  jalTo(INIT),
  farm ? 0x24050001 : 0x00002821,
  0x24030000 | state,
  0xae030000,
  0x24030001,
  branch(at + 7 * 4, OUT),
  0xa2030008,
];

/** A synthetic `lobby_task` with the interaction switch and its two Item Box cases. */
function lobbyTask(): Buffer {
  const buf = Buffer.alloc(0xc00);
  buf.write("MWo3", 0, "latin1");
  buf.writeUInt32LE(LOBBY, 0x08);
  buf.write("lobby_task.ovl", 0x20, "latin1");
  const words = (at: number, list: readonly number[]) =>
    list.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at - LOBBY + k * 4));
  // lw $s2, 0x554($s1); lhu $v1, 2($s2); sltiu $at, $v1, 0x16; beqz $at, out; nop;
  // lui $a0, hi; sll $v1, $v1, 2; addiu $a0, $a0, lo; addu $v1, $v1, $a0; lw $v1, 0($v1); jr $v1; nop.
  words(SWITCH, [
    0x8e320554,
    0x96430002,
    0x2c610016,
    0x10200000 | ((OUT - (SWITCH + 0x10)) >> 2),
    0,
    0x3c040000 | hi16(TABLE),
    0x00031880,
    0x24840000 | (TABLE & 0xffff),
    0x00641821,
    0x8c630000,
    0x00600008,
    0,
  ]);
  for (let k = 0; k < 0x16; k++) words(TABLE + k * 4, [OUT]);
  words(TABLE + 6 * 4, [HOUSE]);
  words(TABLE + 7 * 4, [OTHER]);
  words(HOUSE, boxCase(HOUSE, 0, 0x17));
  words(OTHER, boxCase(OTHER, 1, 0x19));
  // The function's way out: `lw $ra, 0($sp); jr $ra` (init's jal took $ra).
  words(OUT, [0x8fbf0000, 0x03e00008, 0]);
  return buf;
}

/**
 * FUComplete's "Full chest guildhall (offline)" as its loader writes it over
 * the type 7 case when `lobby_task` loads (FUComplete/Patch, modloader/fileops.asm
 * and mods/guildhall.asm), offline: in the hall `farm` 0 and the house's state.
 */
function fucChests(cpu: Cpu) {
  const word = (at: number, w: number) => cpu.setU32(at, w >>> 0);
  word(OTHER + 4, cpu.u32(OTHER));
  word(OTHER, jTo(FUC_CHECK));
  word(OTHER + 0xc, 0);
  word(OTHER + 0x10, jTo(FUC_ROTATION));
  word(OTHER + 0x14, 0);
  // addiu $a0, $a0, 0x7ff8; li $a1, 0x55; lb $a2, 0x29a($s1); bne $a1, $a2, +2; li $a1, 1;
  // li $a1, 0; j init's call; nop.
  [
    0x24847ff8,
    0x24050055,
    0x8226029a,
    0x14a60002,
    0x24050001,
    0x24050000,
    jTo(OTHER + 8),
    0,
  ].forEach((w, k) => word(FUC_CHECK + k * 4, w));
  // li $a0, 0x55; lb $a1, 0x29a($s1); bne $a0, $a1, +2; li $v1, 0x19; li $v1, 0x17;
  // sw $v1, 0($s0); j the case's sixth word; nop.
  [
    0x24040055,
    0x8225029a,
    0x14850002,
    0x24030019,
    0x24030017,
    0xae030000,
    jTo(OTHER + 0x18),
    0,
  ].forEach((w, k) => word(FUC_ROTATION + k * 4, w));
}

/**
 * The lobby with the blob's hook on the type 7 case's `init` (and, with
 * `house`, the house case's under another site), as the loader puts it in.
 */
function town({
  house = false,
  hunter = HUNTER as number | 0,
  quest = false,
  externs = EXTERNS as Record<string, number>,
} = {}) {
  const calls = [{ call: OTHER + 8, target: INIT }];
  if (house) calls.push({ call: HOUSE + 8, target: INIT });
  if (quest) calls.push({ call: CLOSING, target: QUEST_ORDER });
  const g = bootBlob({
    objects: hallEquipmentObjects(),
    externs,
    hooks: { calls, originals: [{ hook: HOOK.pad, target: PAD_READ }] },
    stubs: [PAD_READ],
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const file = lobbyTask();
  cpu.write(LOBBY, file);
  hooks.calls.forEach((stub, k) => cpu.setU32(calls[k]!.call, jalTo(stub)));
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  cpu.setU32(EXTERNS.rf_hall_box_players, PLAYERS);
  cpu.setU8(SAVE + 0x28, 1);
  cpu.native.set(EXTERNS.rf_hall_box_hunter, () => {
    assert.deepEqual([reg(4), reg(5)], [PLAYERS, 1]);
    return hunter;
  });
  g.init();

  /** Opens a point of `type` with the hunter on `stage`: init's `farm`, then the town's state and its byte. */
  const open = (type: number, stage: number) => {
    let farm = -1;
    cpu.native.set(INIT, (c) => {
      assert.equal(c.reg[4]! >>> 0, TOWN + 0xa888);
      farm = c.reg[5]!;
      return 0;
    });
    cpu.setU32(TOWN, 0);
    cpu.setU8(TOWN + 8, 0);
    cpu.setU32(HUNTER + 0x554, POINT);
    cpu.setU16(POINT + 2, type);
    cpu.setU16(HUNTER + HUNTER_STAGE, stage);
    cpu.reg[16] = TOWN;
    cpu.reg[17] = HUNTER;
    cpu.reg[29] = STACK;
    cpu.setU32(STACK, 0x0bad0000); // Cpu.call's return address
    cpu.call(SWITCH);
    return { farm, state: cpu.u32(TOWN), started: cpu.u8(TOWN + 8) };
  };
  /** A frame of the pad hook. */
  const pad = () => cpu.call(hooks.stubs[0]!, [0x09a40000]);
  /** The hall closes for an online quest: the game's call, through the hook's stub. */
  const closing = () => cpu.call(hooks.calls.at(-1)!, [TOWN]);
  return { cpu, file, open, pad, closing, blob: g.blob };
}

test("hall equipment: the Gathering Hall's box opens as the house's, the farm's as before", () => {
  const { open } = town();
  assert.deepEqual(open(7, HALL_STAGE), { farm: 0, state: 0x19, started: 1 });
  assert.deepEqual(open(7, FARM_STAGE), { farm: 1, state: 0x19, started: 1 });
  // The house's box is as it was.
  assert.deepEqual(open(6, 0), { farm: 0, state: 0x17, started: 1 });
});

test("hall equipment: with FUComplete's chest jumps over the case, every box still opens", () => {
  const { cpu, open } = town();
  fucChests(cpu);
  // init is made either way: it's FUComplete's jumps' way back.
  assert.deepEqual(open(7, HALL_STAGE), { farm: 0, state: 0x17, started: 1 });
  assert.deepEqual(open(7, FARM_STAGE), { farm: 1, state: 0x19, started: 1 });
  assert.deepEqual(open(6, 0), { farm: 0, state: 0x17, started: 1 });
});

test("hall equipment: another call of init, or no hunter, is the game's", () => {
  // The house case's call, hooked under another site, keeps the game's `farm` (made 1 here so
  // the blob's 0 would show), while the type 7 case's call is still the blob's.
  const { cpu, open } = town({ house: true });
  cpu.setU32(HOUSE + 12, 0x24050001);
  assert.deepEqual(open(6, HALL_STAGE), { farm: 1, state: 0x17, started: 1 });
  assert.deepEqual(open(7, HALL_STAGE), { farm: 0, state: 0x19, started: 1 });
  // hunter() finds none: the game's call.
  assert.deepEqual(town({ hunter: 0 }).open(7, HALL_STAGE), { farm: 1, state: 0x19, started: 1 });
});

test("hall equipment: a call an earlier callback handled is left to it", () => {
  const { cpu, open, blob } = town();
  // A callback that handles every call, registered after rf_init's, then moved before it.
  const EARLIER = 0x09e10000;
  cpu.native.set(EARLIER, (c) => {
    const menu = c.reg[4]! >>> 0;
    c.setU32(menu + 32, 1); // handled
    c.setU32(menu + 36, 0); // result
    return 0;
  });
  cpu.call(blob.symbols.get("rf_on")!, [8, EARLIER]);
  let at = BLOB;
  while (cpu.u32(at) !== EARLIER) at += 4;
  cpu.setU32(at, cpu.u32(at - 4));
  cpu.setU32(at - 4, EARLIER);
  // init isn't made, by the blob or the game: the earlier callback took the call.
  assert.deepEqual(open(7, HALL_STAGE), { farm: -1, state: 0x19, started: 1 });
});

test("hall equipment: finds the type 7 case's init call, or says why not", () => {
  const file = lobbyTask();
  const found = findHallBoxInit({ index: 0, ovl: parseOvl(file) });
  assert.ok(typeof found !== "string");
  assert.deepEqual([found.call, found.target, found.site], [OTHER + 8, INIT, "rf_hall_box_site"]);
  // The house's case with another state.
  file.writeUInt32LE(0x24030018, HOUSE - LOBBY + 4 * 4);
  assert.equal(
    findHallBoxInit({ index: 0, ovl: parseOvl(file) }),
    "this game's Item Box opening doesn't match",
  );
});

test("hall sync: finds the hall closing for a quest, or says why not", () => {
  const why = "this game's hall closing for a quest doesn't match";
  // addiu $sp, $sp, -0x20; lbu $a3, 0xbbd($v1); lb $s0, 0x50($t0).
  const words = { [QUEST_ORDER]: 0x27bdffe0, [QUEST_ORDER + 4]: 0x90670bbd };
  const found = (extra: Record<number, number>) => {
    const file = lobbyTask();
    for (const [at, w] of Object.entries({ ...words, ...extra }))
      file.writeUInt32LE(w >>> 0, Number(at) - LOBBY);
    return findQuestDeparture({ index: 0, ovl: parseOvl(file) });
  };
  const macs = { [QUEST_ORDER + 8]: 0x81100050 };
  const call = { [CLOSING]: jalTo(QUEST_ORDER) };
  const quest = found({ ...macs, ...call });
  assert.ok(typeof quest !== "string");
  assert.deepEqual(
    [quest.call, quest.target, quest.site],
    [CLOSING, QUEST_ORDER, "rf_hall_quest_site"],
  );
  assert.equal(found(call), why, "without the town's MACs");
  assert.equal(found(macs), why, "never called");
  assert.equal(found({ ...macs, ...call, [CLOSING + 8]: jalTo(QUEST_ORDER) }), why, "called twice");
  assert.equal(found({ ...macs, ...call, [OUT + 0x20]: 0x90670bbd }), why, "read twice");
  assert.equal(found({ ...macs, ...call, [QUEST_ORDER]: 0 }), why, "no start");
});

/* --- Equipment changed in an online hall. --- */

const NET = 0x09a30000; /* the net manager */
const STATE = 0x09a38000;
const UNITS = 0x09a3c000;
const UNIT = (n: number) => 0x09a3d000 + n * 0x100;
const LOBBY_CLASS = SYNC.rf_hall_sync_lobby_draw - 0xc;
const QUEST_CLASS = 0x089bb2ac;
const QUEUE = 0x09a48000;
const SOCKET = 7;
const RECORD = (n: number) => SAVE + 0x30 + n * 0x8c;
const GEAR = 0x2c;
const GEAR_BYTES = 0x4c;
const CHARACTER_GEAR = SAVE + 0x4a0 + 0x1c;
const MEMBER = (list: number, m: number) => NET + list + m * 0xc8;
/** The record the local hunter joined with, as the net manager keeps it (its +0x10 on at +0x38). */
const JOINED_WITH = NET + 0x28;
const OWN_ID = [1, 2, 3, 4, 5, 6, 7, 8];
const THEIR_ID = [9, 10, 11, 12, 13, 14, 15, 16];
const OWN_MAC = [0, 2, 3, 4, 5, 6];
const THEIR_MAC = [0, 9, 9, 9, 9, 9];
const MAGIC = 0x31514548;
const ACK = 0x41514548;
const THEIR_HEX = Buffer.from(THEIR_MAC).toString("hex");

/** Equipment as a record holds it: a word, the weapon (present, box type, ID), five armour pieces. */
function gear(type: number, weapon: number, armour = [402, 362, 401, 340, 393]): Buffer {
  const out = Buffer.alloc(GEAR_BYTES);
  out.writeUInt32LE(0x12345678, 0);
  out.set([1, type], 4);
  out.writeUInt16LE(weapon, 6);
  armour.forEach((id, p) => {
    out.set([1, p], 0x10 + p * 12);
    out.writeUInt16LE(id, 0x12 + p * 12);
  });
  return out;
}
const OLD = gear(5, 1002); // a Long Sword's ID in the Blademasters'
const NEW = gear(6, 182); // a Heavy Bowgun's in the Gunners'

const packet = (id: number[], g: Buffer, magic = MAGIC) => {
  const out = Buffer.alloc(12 + GEAR_BYTES);
  out.writeUInt32LE(magic, 0);
  Buffer.from(id).copy(out, 4);
  g.copy(out, 12);
  return out;
};

/**
 * The hall online: the local hunter is player 1, with player 2; each a member of two lists.
 * The console has no MAC to give the first `noMac` times it's asked: its group isn't joined yet.
 */
function hall({ theirId = THEIR_ID, noMac = 0 } = {}) {
  const t = town({
    quest: true,
    externs: { ...EXTERNS, ...SYNC, rf_hall_quest_site: FIRST_CALL_SITE + 1 },
  });
  const { cpu } = t;
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  cpu.setU32(SYNC.rf_net_state, STATE);
  const setOnline = (on: boolean) => cpu.setU32(STATE + SYNC.rf_net_online, on ? 3 : 2);
  setOnline(true);
  const setLink = (phase: number, progress: number) => {
    cpu.setU8(SYNC.rf_net_link, phase);
    cpu.setU8(SYNC.rf_net_link + 5, progress);
  };
  setLink(1, 4);
  cpu.setU32(SYNC.rf_hall_sync_units, UNITS);
  cpu.setU32(SYNC.rf_hall_sync_net, NET);
  cpu.setU32(SYNC.rf_hall_sync_queue, QUEUE);
  /** Player n's unit: a lobby hunter, a quest's (QUEST_CLASS) or none (0). */
  const setUnit = (n: number, cls: number) => {
    cpu.setU32(UNITS + 0xc + n * 4, cls ? UNIT(n) : 0);
    cpu.setU32(UNIT(n), cls);
  };
  for (const n of [1, 2]) {
    setUnit(n, LOBBY_CLASS);
    cpu.setU8(RECORD(n), 1);
    cpu.write(RECORD(n) + GEAR, OLD);
  }
  cpu.write(CHARACTER_GEAR, OLD);
  OWN_ID.forEach((v, k) => cpu.setU8(RECORD(1) + 0x81 + k, v));
  theirId.forEach((v, k) => cpu.setU8(RECORD(2) + 0x81 + k, v));
  // Each hunter a member of the hall's list (+0x57C) and the second (+0x89C): MAC, then the record from +0x10.
  for (const list of [0x57c, 0x89c]) {
    [
      [OWN_MAC, OWN_ID],
      [THEIR_MAC, theirId],
    ].forEach(([mac, id], m) => {
      cpu.write(MEMBER(list, m), Buffer.from(mac!));
      id!.forEach((v, k) => cpu.setU8(MEMBER(list, m) + 0x10 + 0x81 + k, v));
      cpu.write(MEMBER(list, m) + 0x10 + GEAR, OLD);
    });
  }
  OWN_ID.forEach((v, k) => cpu.setU8(JOINED_WITH + 0x81 + k, v));
  cpu.write(JOINED_WITH + GEAR, OLD);
  const created: number[][] = [];
  cpu.native.set(SYNC.rf_net_ether, () => {
    if (noMac-- > 0) return 0x80410180;
    cpu.write(arg(0), Buffer.from(OWN_MAC));
    return 0;
  });
  cpu.native.set(SYNC.rf_net_pdp_create, () => {
    created.push([...cpu.bytes(arg(0), 6)], [arg(1), arg(2)]);
    return SOCKET;
  });
  const deleted: number[] = [];
  cpu.native.set(SYNC.rf_net_pdp_delete, () => (deleted.push(arg(0)), 0));
  const sent: { to: string; port: number; data: Buffer }[] = [];
  cpu.native.set(SYNC.rf_net_pdp_send, () => {
    assert.equal(arg(0), SOCKET);
    sent.push({
      to: cpu.bytes(arg(1), 6).toString("hex"),
      port: arg(2),
      data: cpu.bytes(arg(3), cpu.reg[8]! >>> 0),
    });
    return 0;
  });
  /** Packets waiting, each from a MAC (THEIR_MAC unless given), or a receive error. */
  const inbox: ({ data: Buffer; from?: number[] } | number)[] = [];
  cpu.native.set(SYNC.rf_net_pdp_recv, () => {
    const next = inbox.shift();
    if (next === undefined) return 0x80410709;
    if (typeof next === "number") return next >>> 0;
    assert.ok(cpu.u32(cpu.reg[8]! >>> 0) >= next.data.length);
    cpu.write(arg(1), Buffer.from(next.from ?? THEIR_MAC));
    cpu.write(arg(3), next.data);
    cpu.setU32(cpu.reg[8]! >>> 0, next.data.length);
    return 0;
  });
  const frames = (n: number) => {
    for (let k = 0; k < n; k++) t.pad();
  };
  const gearAt = (at: number) => cpu.bytes(at + GEAR, GEAR_BYTES);
  const member = (list: number, m: number) => gearAt(MEMBER(list, m) + 0x10);
  const request = () => ({
    type: cpu.u32(QUEUE),
    player: cpu.u32(QUEUE + 4),
    record: cpu.bytes(QUEUE + 8, 0x7c),
  });
  /** The spawn asked for is done: the queue is free again. */
  const spawned = () => cpu.setU32(QUEUE, 0);
  /**
   * The quest departs with these members (MAC, hunter ID, equipment) in its
   * list: the units go for a while, then the hall closes. Their equipment after it.
   */
  const depart = (list: { mac: number[]; id: number[]; gear: Buffer }[], count = list.length) => {
    for (const n of [1, 2]) setUnit(n, 0);
    frames(3);
    cpu.setU8(NET + 0xbbd, count);
    list.forEach(({ mac, id, gear: g }, m) => {
      cpu.write(MEMBER(0xbc0, m), Buffer.from(mac));
      cpu.write(MEMBER(0xbc0, m) + 0x10 + 0x81, Buffer.from(id));
      cpu.write(MEMBER(0xbc0, m) + 0x10 + GEAR, g);
    });
    let ordered = 0;
    cpu.native.set(QUEST_ORDER, (c) => {
      assert.equal(c.reg[4]! >>> 0, TOWN);
      ordered++;
      return 0;
    });
    t.closing();
    assert.equal(ordered, 1, "the game's own call runs");
    return list.map((_, m) => member(0xbc0, m));
  };
  cpu.write(TOWN + 0x50 + 8, Buffer.from(OWN_MAC));
  cpu.write(TOWN + 0x50 + 16, Buffer.from(THEIR_MAC));
  frames(30); // the socket opens on the first frame
  sent.length = 0;
  return {
    ...t,
    setOnline,
    setLink,
    setUnit,
    created,
    deleted,
    sent,
    inbox,
    frames,
    gearAt,
    member,
    request,
    spawned,
    depart,
  };
}

test("hall sync: without the net's externs (online play off) nothing runs on the pad", () => {
  const t = town();
  t.cpu.write(CHARACTER_GEAR, NEW);
  t.cpu.setU8(RECORD(1), 1);
  t.cpu.write(RECORD(1) + GEAR, OLD);
  for (let k = 0; k < 60; k++) t.pad(); // strict: a call to 0 would throw
  assert.deepEqual(t.cpu.bytes(RECORD(1) + GEAR, GEAR_BYTES), OLD);
});

test("hall sync: the shared socket opens on its port; going offline or the net going down closes it", () => {
  const h = hall();
  assert.deepEqual(h.created, [OWN_MAC, [SHARED_PORT, 0x4000]]);
  h.setOnline(false);
  h.frames(1);
  assert.deepEqual(h.deleted, [SOCKET]);
  h.setOnline(true);
  h.frames(30);
  assert.equal(h.created.length, 4);
  h.setLink(2, 4); // going down
  h.frames(1);
  assert.deepEqual(h.deleted, [SOCKET, SOCKET]);
  h.setLink(1, 3); // not all up
  h.frames(30);
  assert.equal(h.created.length, 4);
});

test("hall sync: a change in the hall goes into the own record and members, said 5 frames in a row", () => {
  const h = hall();
  h.frames(1);
  assert.equal(h.sent.length, 0, "unchanged: said only while a hunter hasn't answered");
  h.cpu.write(CHARACTER_GEAR, NEW);
  h.frames(1);
  assert.deepEqual(h.gearAt(RECORD(1)), NEW);
  assert.deepEqual([h.member(0x57c, 0), h.member(0x89c, 0)], [NEW, NEW]);
  assert.deepEqual([h.member(0x57c, 1), h.gearAt(RECORD(2))], [OLD, OLD], "the other's are theirs");
  assert.deepEqual(h.sent, [{ to: "ffffffffffff", port: SHARED_PORT, data: packet(OWN_ID, NEW) }]);
  h.frames(4);
  assert.equal(h.sent.length, 5, "a burst, in case one is lost");
  h.frames(15);
  assert.equal(h.sent.length, 6, "said again every 15 frames until answered");
  h.frames(15);
  assert.equal(h.sent.length, 7);
});

test("hall sync: a change the game has already put into the record still reaches the members and is said", () => {
  // Quick equipment change: the rebuild's fill of the record is done before the pad hook's next frame.
  const h = hall();
  h.cpu.write(CHARACTER_GEAR, NEW);
  h.cpu.write(RECORD(1) + GEAR, NEW);
  h.frames(1);
  assert.deepEqual([h.member(0x57c, 0), h.member(0x89c, 0)], [NEW, NEW]);
  assert.deepEqual(h.member(0x57c, 1), OLD, "the other's are theirs");
  assert.deepEqual(h.sent, [{ to: "ffffffffffff", port: SHARED_PORT, data: packet(OWN_ID, NEW) }]);
  h.frames(4);
  assert.equal(h.sent.length, 5, "the burst");
  // Unchanged after that: only until it's answered.
  h.inbox.push({ data: packet(THEIR_ID, NEW, ACK) });
  h.frames(1);
  h.sent.length = 0;
  h.frames(60);
  assert.equal(h.sent.length, 0);
});

test("hall sync: the game's copy of the record joined with doesn't bring the old equipment back", () => {
  const h = hall();
  h.cpu.write(CHARACTER_GEAR, NEW);
  h.frames(1);
  // The game's refill of the list: the own member from the record joined with.
  assert.deepEqual(h.gearAt(JOINED_WITH), NEW);
  h.cpu.write(MEMBER(0x57c, 0) + 0x20, h.cpu.bytes(JOINED_WITH + 0x10, 0x7c));
  assert.deepEqual(h.member(0x57c, 0), NEW);
  // A member that's old again with the record already new is put right the next frame.
  h.cpu.write(MEMBER(0x57c, 0) + 0x10 + GEAR, OLD);
  h.frames(1);
  assert.deepEqual([h.member(0x57c, 0), h.member(0x57c, 1)], [NEW, OLD]);
});

test("hall sync: a joined-with record under another hunter ID, or no net manager, is left alone", () => {
  const h = hall();
  h.cpu.setU8(JOINED_WITH + 0x81, 0x77);
  h.cpu.write(CHARACTER_GEAR, NEW);
  h.frames(1);
  assert.deepEqual([h.gearAt(JOINED_WITH), h.member(0x57c, 0)], [OLD, NEW]);
  h.cpu.setU32(SYNC.rf_hall_sync_net, 0);
  h.cpu.write(CHARACTER_GEAR, OLD);
  h.frames(1); // strict: a write through 0 would throw
  assert.deepEqual([h.gearAt(RECORD(1)), h.member(0x57c, 0)], [OLD, NEW]);
});

test("hall sync: said until every hunter in the hall answers for the equipment as it is", () => {
  const h = hall();
  h.cpu.write(CHARACTER_GEAR, NEW);
  h.frames(5);
  // An answer for the old equipment, or from a hunter ID that isn't in the hall, isn't one.
  h.inbox.push(
    { data: packet(THEIR_ID, OLD, ACK) },
    { data: packet([7, 7, 7, 7, 7, 7, 7, 7], NEW, ACK) },
  );
  h.sent.length = 0;
  h.frames(30);
  assert.equal(h.sent.length, 2);
  h.inbox.push({ data: packet(THEIR_ID, NEW, ACK) });
  h.sent.length = 0;
  h.frames(120);
  assert.equal(h.sent.length, 0, "answered: quiet");
  // A hunter joins: a record with a hunter ID that hasn't answered.
  const JOINED = [21, 22, 23, 24, 25, 26, 27, 28];
  h.cpu.setU8(RECORD(3), 1);
  JOINED.forEach((v, k) => h.cpu.setU8(RECORD(3) + 0x81 + k, v));
  h.frames(15);
  assert.deepEqual(h.sent, [{ to: "ffffffffffff", port: SHARED_PORT, data: packet(OWN_ID, NEW) }]);
  h.inbox.push({ data: packet(JOINED, NEW, ACK) });
  h.frames(1);
  h.sent.length = 0;
  h.frames(60);
  assert.equal(h.sent.length, 0);
  // They leave and another takes their record: told again. Then that record empties: quiet.
  JOINED.forEach((v, k) => h.cpu.setU8(RECORD(3) + 0x81 + k, v + 10));
  h.frames(15);
  assert.equal(h.sent.length, 1);
  h.cpu.setU8(RECORD(3), 0);
  h.frames(60);
  assert.equal(h.sent.length, 1);
  // Another change: everyone answers again.
  h.cpu.write(CHARACTER_GEAR, OLD);
  h.frames(5);
  h.sent.length = 0;
  h.frames(15);
  assert.equal(h.sent.length, 1, "their answer was for the equipment before");
});

test("hall sync: nothing is said outside the hall; back in it, a change still unanswered is said again", () => {
  const h = hall();
  h.cpu.write(CHARACTER_GEAR, NEW);
  h.frames(1);
  h.setUnit(1, QUEST_CLASS); // departed within the burst
  h.sent.length = 0;
  h.frames(60);
  assert.equal(h.sent.length, 0);
  h.setUnit(1, LOBBY_CLASS); // back in the hall: the burst's rest, then every 15 frames
  h.frames(4);
  assert.equal(h.sent.length, 4);
  assert.ok(h.sent.every((s) => s.data.equals(packet(OWN_ID, NEW))));
  h.frames(15);
  assert.equal(h.sent.length, 5);
});

test("hall sync: a change heard is answered to its sender once their members hold it", () => {
  const h = hall();
  h.inbox.push({ data: packet(THEIR_ID, NEW) });
  h.frames(1);
  assert.deepEqual(h.sent, [{ to: THEIR_HEX, port: SHARED_PORT, data: packet(OWN_ID, NEW, ACK) }]);
  // Heard again once they're drawn in it: answered again (the last answer may have been lost).
  h.spawned();
  h.inbox.push({ data: packet(THEIR_ID, NEW) });
  h.frames(1);
  assert.equal(h.sent.length, 2);
  // In a quest the members take it: answered too.
  h.setUnit(1, QUEST_CLASS);
  h.inbox.push({ data: packet(THEIR_ID, OLD) });
  h.frames(1);
  assert.deepEqual(h.sent[2], { to: THEIR_HEX, port: SHARED_PORT, data: packet(OWN_ID, OLD, ACK) });
});

test("hall sync: no answer without a member to hold it, for equipment not the game's, or before the own hunter ID", () => {
  const h = hall();
  // No member with that MAC and hunter ID: not taken, so not answered.
  h.inbox.push({ data: packet(THEIR_ID, NEW), from: [0, 7, 7, 7, 7, 7] });
  h.inbox.push({ data: packet([7, 7, 7, 7, 7, 7, 7, 7], NEW) });
  h.inbox.push({ data: packet(THEIR_ID, gear(5, 1150)) });
  h.frames(1);
  assert.equal(h.sent.length, 0);
  h.spawned();
  for (let k = 0; k < 8; k++) h.cpu.setU8(RECORD(1) + 0x81 + k, 0);
  h.inbox.push({ data: packet(THEIR_ID, NEW) });
  h.frames(1);
  assert.equal(h.member(0x57c, 1).equals(NEW), true, "taken");
  assert.equal(h.sent.length, 0, "but not answered without a hunter ID to answer with");
});

test("hall sync: an answer heard from the own MAC is dropped", () => {
  const h = hall();
  h.cpu.write(CHARACTER_GEAR, NEW);
  h.frames(5);
  h.inbox.push({ data: packet(THEIR_ID, NEW, ACK), from: OWN_MAC });
  h.sent.length = 0;
  h.frames(30);
  assert.equal(h.sent.length, 2);
});

test("hall sync: in a quest, between units, or before the record has a hunter ID, nothing is said or changed", () => {
  const h = hall();
  h.cpu.write(CHARACTER_GEAR, NEW);
  for (const cls of [QUEST_CLASS, 0]) {
    h.setUnit(1, cls);
    h.frames(60);
    assert.deepEqual([h.gearAt(RECORD(1)), h.member(0x57c, 0)], [OLD, OLD]);
    assert.equal(h.sent.length, 0);
  }
  h.setUnit(1, LOBBY_CLASS);
  for (let k = 0; k < 8; k++) h.cpu.setU8(RECORD(1) + 0x81 + k, 0);
  h.frames(60);
  assert.deepEqual(h.gearAt(RECORD(1)), OLD);
  assert.equal(h.sent.length, 0);
});

test("hall sync: another hunter's change goes into their members and record, and respawns them", () => {
  const h = hall();
  h.inbox.push({ data: packet(THEIR_ID, NEW) });
  h.frames(1);
  assert.deepEqual([h.member(0x57c, 1), h.member(0x89c, 1), h.gearAt(RECORD(2))], [NEW, NEW, NEW]);
  assert.deepEqual([h.member(0x57c, 0), h.gearAt(RECORD(1))], [OLD, OLD], "the own are left");
  const r = h.request();
  assert.deepEqual([r.type, r.player], [1, 2]);
  assert.deepEqual(r.record, h.cpu.bytes(RECORD(2) + 0x10, 0x7c));
  // Heard again unchanged (the burst, then every 2 s): no respawn.
  h.cpu.setU32(QUEUE, 0);
  h.inbox.push({ data: packet(THEIR_ID, NEW) });
  h.frames(1);
  assert.equal(h.request().type, 0);
});

test("hall sync: a respawn waits for a busy queue, their hunter between units and the local one's", () => {
  const h = hall();
  h.cpu.setU32(QUEUE, 3); // busy
  h.setUnit(2, 0);
  h.inbox.push({ data: packet(THEIR_ID, NEW) });
  h.frames(2);
  assert.equal(h.request().type, 3);
  h.setUnit(2, LOBBY_CLASS);
  h.frames(1);
  assert.equal(h.request().type, 3, "still busy");
  h.setUnit(1, 0); // the local hunter respawned meanwhile
  h.cpu.setU32(QUEUE, 0);
  h.frames(3);
  assert.equal(h.request().type, 0, "waits for the local hunter");
  h.setUnit(1, LOBBY_CLASS);
  h.frames(1);
  assert.deepEqual([h.request().type, h.request().player], [1, 2]);
});

test("hall sync: heard with no local hunter (their respawn, or a quest's load), it's left to be said again", () => {
  const h = hall();
  h.setUnit(1, 0);
  h.inbox.push({ data: packet(THEIR_ID, NEW) });
  h.frames(1);
  // A quest loading builds its hunters from the records, with the hall's models.
  assert.deepEqual([h.member(0x57c, 1), h.gearAt(RECORD(2)), h.request().type], [OLD, OLD, 0]);
  assert.equal(h.sent.length, 0, "not answered, so the sender says it again");
  h.setUnit(1, LOBBY_CLASS);
  h.inbox.push({ data: packet(THEIR_ID, NEW) });
  h.frames(1);
  assert.deepEqual([h.member(0x57c, 1), h.gearAt(RECORD(2))], [NEW, NEW]);
  assert.deepEqual([h.request().type, h.request().player], [1, 2]);
});

const THEM = (g: Buffer) => ({ mac: THEIR_MAC, id: THEIR_ID, gear: g });
const ME = (g: Buffer) => ({ mac: OWN_MAC, id: OWN_ID, gear: g });

test("hall sync: a quest takes the equipment the hall drew, over an old member sent again", () => {
  // Their game (a disc before 2026.12.23) said NEW, and sends its own member, OLD, every second.
  const h = hall();
  h.inbox.push({ data: packet(THEIR_ID, NEW) });
  h.frames(1);
  h.spawned();
  h.frames(1);
  assert.deepEqual(h.depart([THEM(OLD), ME(OLD)]), [NEW, OLD], "found by MAC, in any order");
});

test("hall sync: a change whose respawn still waits as the quest departs isn't in it", () => {
  // The queue is busy with another request, then the hall closes: the model is OLD's.
  const h = hall();
  h.cpu.setU32(QUEUE, 3);
  h.inbox.push({ data: packet(THEIR_ID, NEW) });
  h.frames(5);
  assert.deepEqual(h.gearAt(RECORD(2)), NEW);
  assert.deepEqual(h.depart([ME(OLD), THEM(NEW)]), [OLD, OLD]);
});

test("hall sync: a respawn asked for counts once it loads, not while it's queued", () => {
  for (const [state, drawn] of [
    [0, OLD],
    [1, NEW],
  ] as const) {
    const h = hall();
    h.inbox.push({ data: packet(THEIR_ID, NEW) });
    h.frames(1);
    assert.equal(h.request().type, 1);
    h.setUnit(2, 0); // the spawn takes the unit away
    h.cpu.setU32(QUEUE + 0x420, state);
    h.frames(1);
    assert.deepEqual(h.depart([THEM(NEW)]), [drawn], `state ${state}`);
  }
  // Second in the queue, behind another hunter's that's loading.
  const h = hall();
  h.cpu.setU32(QUEUE, 1);
  h.cpu.setU32(QUEUE + 4, 3);
  h.cpu.setU32(QUEUE + 0x420, 1);
  h.cpu.setU32(QUEUE + 0x84, 1);
  h.cpu.setU32(QUEUE + 0x84 + 4, 2);
  h.cpu.write(RECORD(2) + GEAR, NEW);
  h.frames(1);
  assert.deepEqual(h.depart([THEM(NEW)]), [OLD]);
});

test("hall sync: a change heard while its hunter is being spawned is left to be said again", () => {
  const h = hall();
  h.inbox.push({ data: packet(THEIR_ID, NEW) });
  h.frames(1);
  h.sent.length = 0;
  const later = gear(5, 20);
  h.inbox.push({ data: packet(THEIR_ID, later) });
  h.frames(1);
  assert.deepEqual([h.gearAt(RECORD(2)), h.member(0x57c, 1), h.sent.length], [NEW, NEW, 0]);
  h.spawned();
  h.inbox.push({ data: packet(THEIR_ID, later) });
  h.frames(1);
  assert.deepEqual([h.gearAt(RECORD(2)), h.sent.length, h.request().type], [later, 1, 1]);
});

test("hall sync: the socket opening again keeps a respawn waiting, and what's drawn", () => {
  const h = hall();
  h.cpu.setU32(QUEUE, 3);
  h.inbox.push({ data: packet(THEIR_ID, NEW) });
  h.frames(1);
  h.inbox.push(0x80410001); // the socket fails, and closes
  h.frames(2);
  assert.equal(h.deleted.length, 1);
  h.spawned();
  h.frames(60);
  assert.deepEqual([h.request().type, h.request().player], [1, 2], "respawned after it");
  // The same, departing before that.
  const g = hall();
  g.cpu.setU32(QUEUE, 3);
  g.inbox.push({ data: packet(THEIR_ID, NEW) });
  g.frames(1);
  g.inbox.push(0x80410001);
  g.frames(2);
  assert.deepEqual(g.depart([THEM(NEW)]), [OLD]);
});

test("hall sync: a respawn that waits goes with its hunter", () => {
  const h = hall();
  h.cpu.setU32(QUEUE, 3);
  h.inbox.push({ data: packet(THEIR_ID, NEW) });
  h.frames(1);
  h.cpu.setU8(RECORD(2), 0); // left
  h.frames(1);
  h.cpu.setU8(RECORD(2), 1); // another in their place
  h.spawned();
  h.frames(3);
  assert.equal(h.request().type, 0);
});

test("hall sync: two hunters with one ID (a copied save) each take what they were drawn in", () => {
  const h = hall();
  const THIRD_MAC = [0, 8, 8, 8, 8, 8];
  const theirs = gear(5, 20);
  h.setUnit(3, LOBBY_CLASS);
  h.cpu.setU8(RECORD(3), 1);
  h.cpu.write(RECORD(3) + 0x81, Buffer.from(THEIR_ID));
  h.cpu.write(RECORD(3) + GEAR, theirs);
  h.cpu.write(TOWN + 0x50 + 24, Buffer.from(THIRD_MAC));
  h.frames(1);
  h.setUnit(3, 0);
  const third = { mac: THIRD_MAC, id: THEIR_ID, gear: NEW };
  assert.deepEqual(h.depart([third, THEM(NEW)]), [theirs, OLD]);
});

test("hall sync: a quest's members the hall didn't draw, or drew as another hunter, are left alone", () => {
  const other = [9, 9, 9, 9, 9, 9, 9, 9];
  const h = hall();
  assert.deepEqual(
    h.depart([
      { mac: THEIR_MAC, id: other, gear: NEW }, // rejoined as another hunter
      { mac: [0, 7, 7, 7, 7, 7], id: THEIR_ID, gear: NEW }, // not in the town
      ME(NEW), // the own: the save's
    ]),
    [NEW, NEW, OLD],
  );
  assert.deepEqual(hall().depart([THEM(NEW)], 0), [NEW], "past the quest's count");
  // Their record is empty: nothing is known of them.
  const g = hall();
  g.cpu.setU8(RECORD(2), 0);
  g.frames(1);
  assert.deepEqual(g.depart([THEM(NEW)]), [NEW]);
  // No net manager: the game's call alone.
  const none = hall();
  none.cpu.setU32(SYNC.rf_hall_sync_net, 0);
  assert.deepEqual(none.depart([THEM(NEW)]), [NEW]);
});

test("hall sync: a piece of the same kind keeps the member's decorations", () => {
  const h = hall();
  const jewels = Buffer.from(OLD);
  jewels.fill(0x21, 4 + 4, 4 + 12); // the weapon's
  const boots = Buffer.from(jewels);
  boots.writeUInt16LE(5, 0x12); // and other legs than drawn
  assert.deepEqual(h.depart([THEM(boots)]), [jewels]);
});

test("hall sync: in a quest a change heard goes into the members only, and no respawn waits", () => {
  const h = hall();
  h.setUnit(1, QUEST_CLASS);
  h.inbox.push({ data: packet(THEIR_ID, NEW) });
  h.frames(1);
  assert.deepEqual([h.member(0x57c, 1), h.gearAt(RECORD(2)), h.request().type], [NEW, OLD, 0]);
});

test("hall sync: own, odd or short packets, and equipment that isn't the game's, are dropped", () => {
  const h = hall();
  const bad = [
    gear(7, 10), // no such box type
    gear(5, 1150), // past the Blademasters'
    gear(6, 354), // past the Gunners'
    gear(5, 10, [402, 362, 401, 340, 409]), // waist ID past its table
  ];
  const wrongPart = gear(5, 10);
  wrongPart[0x10 + 12] = 3; // the head slot holding arms
  const absent = gear(5, 10);
  absent[4] = 2; // "present" neither 0 nor 1
  h.inbox.push(
    { data: packet(THEIR_ID, NEW), from: OWN_MAC }, // our own broadcast, heard back
    { data: packet(THEIR_ID, NEW, 0x31445257) },
    { data: packet(THEIR_ID, NEW).subarray(0, 40) },
    ...[...bad, wrongPart, absent].map((g) => ({ data: packet(THEIR_ID, g) })),
  );
  h.frames(1);
  assert.deepEqual([h.member(0x57c, 1), h.gearAt(RECORD(2)), h.request().type], [OLD, OLD, 0]);
  // An absent piece may be anything; the largest IDs pass.
  const edge = gear(5, 1149, [419, 435, 419, 410, 408]);
  edge.fill(0xee, 0x10, 0x10 + 12); // no legs
  edge[0x10] = 0;
  h.inbox.push({ data: packet(THEIR_ID, edge) });
  h.frames(1);
  assert.deepEqual(h.gearAt(RECORD(2)), edge);
});

test("hall sync: two players with one hunter ID (a copied save) are told apart by MAC", () => {
  const h = hall({ theirId: OWN_ID });
  // Their change, with our ID, is heard: it isn't ours, by its MAC.
  h.inbox.push({ data: packet(OWN_ID, NEW) });
  h.frames(1);
  assert.deepEqual([h.member(0x57c, 1), h.gearAt(RECORD(2))], [NEW, NEW]);
  assert.deepEqual([h.member(0x57c, 0), h.gearAt(RECORD(1))], [OLD, OLD]);
  // Our change goes only into our members.
  h.cpu.write(CHARACTER_GEAR, gear(5, 20));
  h.frames(1);
  assert.deepEqual([h.member(0x57c, 0), h.member(0x57c, 1)], [gear(5, 20), NEW]);
});

test("hall sync: a receive error closes the socket, opened again later", () => {
  const h = hall();
  h.inbox.push(0x80410001);
  h.frames(1);
  assert.deepEqual(h.deleted, [SOCKET]);
  h.frames(30);
  assert.equal(h.created.length, 4);
});

test("hall sync: with no socket, the own change still reaches the own record and members", () => {
  const h = hall();
  h.cpu.native.set(SYNC.rf_net_pdp_create, () => 0x80410715); // the port is taken: it never opens
  h.inbox.push(0x80410001);
  h.frames(1);
  assert.deepEqual(h.deleted, [SOCKET]);
  h.cpu.write(CHARACTER_GEAR, NEW);
  h.frames(40);
  assert.deepEqual(h.gearAt(RECORD(1)), NEW);
  assert.deepEqual([h.member(0x57c, 0), h.member(0x89c, 0)], [NEW, NEW]);
  assert.deepEqual([h.member(0x57c, 1), h.gearAt(RECORD(2))], [OLD, OLD], "the other's are theirs");
  assert.equal(h.sent.length, 0, "nothing to say it on");
  h.cpu.native.set(SYNC.rf_net_pdp_create, () => SOCKET);
  h.frames(30);
  assert.ok(h.sent.length >= 5, "said once it opens");
  assert.deepEqual(h.sent[0]!.data, packet(OWN_ID, NEW));
});

test("hall sync: the net up before its group is joined, the own members still take a change", () => {
  const h = hall({ noMac: 10 });
  h.cpu.write(CHARACTER_GEAR, NEW);
  h.frames(1);
  assert.deepEqual([h.member(0x57c, 0), h.member(0x89c, 0)], [NEW, NEW]);
  assert.deepEqual(h.sent[0]?.data, packet(OWN_ID, NEW));
});

test("hall sync: a quest takes the own equipment from the save, whatever the member lists have", () => {
  // The net was down from the change to the departure: nothing went into the lists.
  const h = hall();
  h.setLink(2, 4);
  h.cpu.write(CHARACTER_GEAR, NEW);
  h.frames(3);
  assert.deepEqual(h.member(0x57c, 0), OLD);
  assert.deepEqual(h.depart([THEM(OLD), ME(OLD)]), [OLD, NEW]);
});

test("hall sync: another hunter with the local MAC doesn't leave with the local equipment", () => {
  const h = hall();
  h.cpu.write(CHARACTER_GEAR, NEW);
  h.frames(1);
  const twin = { mac: OWN_MAC, id: THEIR_ID, gear: OLD };
  assert.deepEqual(h.depart([twin, ME(OLD)]), [OLD, NEW]);
});

test("hall sync: with online play off, its externs are all 0 and the game isn't searched", () => {
  const off = hallSyncExterns({} as never, false);
  assert.equal(off.why, "online play is off");
  assert.deepEqual(off.externs, Object.fromEntries(Object.keys(SYNC).map((name) => [name, 0])));
  assert.deepEqual(off.calls, []);
  // The report says nothing about online then; with a finder missing online, it says why.
  assert.equal(hallEquipmentReport(off.why).notes.length, 1);
  assert.match(hallEquipmentReport("x").notes[1]!, /isn't sent to the game's records \(x\)/);
  assert.match(hallEquipmentReport().notes[1]!, /reaches the hunter's quests/);
});

/** hall(), with the session's own members to fill and the game's add recorded. */
function session() {
  const h = hall();
  const { cpu } = h;
  const added: number[][] = [];
  cpu.native.set(SYNC.rf_hall_sync_add, (c) => {
    assert.equal(c.reg[4]! >>> 0, NET);
    const member = c.reg[5]! >>> 0;
    added.push([...cpu.bytes(member, 6)]);
    cpu.write(MEMBER(0x57c, 2 + ((added.length - 1) % 2)), cpu.bytes(member, 0xc8));
    return 0;
  });
  const has = (m: number, mac: number[], id = [7]) => {
    cpu.write(SYNC.rf_hall_sync_session + m * 0xc8, Buffer.from(mac));
    cpu.write(SYNC.rf_hall_sync_session + m * 0xc8 + 0x10 + 0x81, Buffer.from(id));
  };
  has(0, OWN_MAC);
  has(1, THEIR_MAC);
  return { ...h, added, has };
}
const LATE_MACS = [
  [0, 7, 7, 7, 7, 7],
  [0, 8, 8, 8, 8, 8],
];

test("hall list: hunters the session has had for two seconds are added, once", () => {
  const h = session();
  h.frames(200);
  assert.deepEqual(h.added, [], "everyone's in the list");
  LATE_MACS.forEach((mac, k) => h.has(2 + k, mac));
  h.frames(59);
  assert.deepEqual(h.added, []);
  h.frames(1);
  assert.deepEqual(h.added, LATE_MACS);
  h.frames(200);
  assert.equal(h.added.length, 2);
});

test("hall list: an arrival or a leave under way isn't a hunter left out", () => {
  const h = session();
  h.has(2, LATE_MACS[0]!);
  h.frames(59);
  h.has(2, [0, 0, 0, 0, 0, 0], [0]); // gone from the session too
  h.frames(1);
  h.has(2, LATE_MACS[0]!);
  h.frames(59);
  assert.deepEqual(h.added, [], "counted from the start again");
});

test("hall list: nobody is added while joining, without a record, out of the hall or offline", () => {
  const h = session();
  h.has(2, LATE_MACS[0]!, [0]); // no hunter ID yet
  h.frames(100);
  h.has(2, LATE_MACS[0]!);
  h.cpu.setU32(NET + 0x12c0, 8); // joining
  h.frames(100);
  h.cpu.setU32(NET + 0x12c0, 0);
  h.setUnit(1, QUEST_CLASS);
  h.frames(100);
  h.setUnit(1, LOBBY_CLASS);
  h.setOnline(false);
  h.frames(100);
  h.setOnline(true);
  h.cpu.setU32(SYNC.rf_hall_sync_net, 0);
  h.frames(100);
  assert.deepEqual(h.added, []);
  h.cpu.setU32(SYNC.rf_hall_sync_net, NET);
  h.frames(60);
  assert.deepEqual(h.added, [LATE_MACS[0]]);
});

for (const name of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(name);
  test(
    `${name}: with online play on, the hall sync's externs are found`,
    { skip: disc.skip },
    async (t) => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const { externs, calls, why } = hallSyncExterns(game, true);
      assert.equal(why, undefined);
      const [quest] = calls;
      assert.equal(calls.length, 1);
      assert.equal(quest!.site, "rf_hall_quest_site");
      if (name === "EU") assert.deepEqual([quest!.call, quest!.target], [0x09a787a8, 0x09a79338]);
      for (const [k, v] of Object.entries(externs)) assert.notEqual(v, 0, k);
      t.diagnostic(externs.rf_hall_sync_session!.toString(16));
      if (name === "EU") assert.deepEqual(externs, { ...SYNC, rf_net_online: 0xf7a57c });
    },
  );
}
