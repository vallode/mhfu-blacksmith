import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readData } from "game-data";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import type { FeatureContext } from "../src/mods.js";
import { findHallEntry, hallEntry, hallEntryObjects } from "../src/patches/hall-entry.js";
import { defaultWhetstoneSettings } from "../src/settings.js";
import { bootBlob } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

/** EU's. */
const COUNT = 0x088ae2c0;
const MEET = 0x088b118c;
const SCAN_END = 0x088ae074;
const ANNOUNCE = 0x088b0ff8;
const MEMBER = 0x088af848;
const HUNTER = 0x09a2887c;
const CLOSE = 0x088ac870;
const PEER_LIST = 0x0890e4c0;
const SESSION = 0x09a1fe98;
const MEMBER_BYTES = 0xc8;

/** EU's too: the connect's dialog, the session and the hall's load. */
const STATUS = 0x0890e380;
const DIALOG = 0x0890e370;
const BEGIN = 0x08899954;
const OWN = 0x0889942c;
const LIST = 0x08899bb0;
const TELL = 0x0889d8a8;
const GOODBYE = 0x08899b94;
const ROLE = 0x0889cf34;
const RANDOM = 0x088900c4;
const FILES = 0x09a78b38;
const MODELS = 0x09a78ce0;
const NET_GLOBAL = 0x09a0b544;
const SEED_GLOBAL = 0x08a631a0;
const EXTERNS = {
  rf_entry_count: COUNT,
  rf_entry_meet: MEET,
  rf_entry_scanning: SCAN_END,
  rf_entry_announce: ANNOUNCE,
  rf_entry_member: MEMBER,
  rf_entry_hunter: HUNTER,
  rf_entry_close: CLOSE,
  rf_entry_status: STATUS,
  rf_entry_dialog: DIALOG,
  rf_entry_begin: BEGIN,
  rf_entry_own: OWN,
  rf_entry_list: LIST,
  rf_entry_tell: TELL,
  rf_entry_goodbye: GOODBYE,
  rf_entry_role: ROLE,
  rf_entry_random: RANDOM,
  rf_entry_seed: SEED_GLOBAL,
  rf_entry_files: FILES,
  rf_entry_models: MODELS,
  rf_entry_net: NET_GLOBAL,
  rf_group_peer_list: PEER_LIST,
  rf_group_session: SESSION,
};
/** What the code loader adds, load-pacing.c's and hall-marks.c's. */
const JOIN = 0x0890f000;
const GET_STATE = 0x0890f008;
const LOAD_NOW = 0x08a8f000;
const LISTED = 0x08a8f008;

const REQUEST = 0x09230000;
const ARG = 0x09900000;
const WAIT = 0xc;
const PEER_BYTES = 152;
const PEER_MAC = 132;
const BEACON = Buffer.from([0x3e, 0x5d, 0x1a, 0xbe, 0x7b, 0xd8]);
const hunter = (k: number) => Buffer.from([2, 0, 0, 0, 0, k]);

/** A frame of a wait with 80 left: what's left of it after, with these peers listed and members known. */
function world() {
  const g = bootBlob({
    objects: hallEntryObjects(),
    externs: EXTERNS,
  });
  const { cpu, blob } = g;
  let peers: Buffer[] | null = null;
  cpu.native.set(PEER_LIST, (c) => {
    if (!peers) return 0x80410b01;
    c.setU32(c.reg[4]!, peers.length * PEER_BYTES);
    peers.forEach((mac, k) => c.write(c.reg[5]! + k * PEER_BYTES + PEER_MAC, mac));
    return 0;
  });
  g.init();
  return (wait: number, listed: Buffer[] | null, known: Buffer[] = [], handled = 0) => {
    peers = listed;
    for (let m = 0; m < 4; m++) cpu.write(SESSION + m * MEMBER_BYTES, known[m] ?? Buffer.alloc(6));
    cpu.setU32(REQUEST + WAIT, 80);
    cpu.setU32(ARG, REQUEST);
    cpu.setU32(ARG + 24, 0);
    cpu.setU32(ARG + 28, wait);
    cpu.setU32(ARG + 32, handled);
    cpu.call(blob.symbols.get("rf_hook8")!, [ARG]);
    assert.equal(cpu.u32(ARG + 32), handled, "the game's own step runs");
    return cpu.u32(REQUEST + WAIT);
  };
}

test("the count of who's there is made once the list is whole", () => {
  const left = world();
  assert.equal(left(COUNT, [BEACON]), 0, "an empty hall");
  assert.equal(left(COUNT, [hunter(2), hunter(3), hunter(4), hunter(5), BEACON]), 0, "a full one");
});

test("a list with no beacon, or none at all, leaves the game's waits", () => {
  const left = world();
  for (const wait of [COUNT, MEET]) {
    assert.equal(left(wait, [], [hunter(1)]), 80);
    assert.equal(left(wait, [hunter(2)], [hunter(1), hunter(2)]), 80);
    assert.equal(left(wait, null, [hunter(1)]), 80);
  }
});

test("the others' answers are waited for until each has come", () => {
  const left = world();
  assert.equal(left(MEET, [BEACON], [hunter(1)]), 0, "nobody else is there");
  assert.equal(left(MEET, [hunter(2), hunter(3), BEACON], [hunter(1)]), 80);
  assert.equal(left(MEET, [hunter(2), hunter(3), BEACON], [hunter(1), hunter(2)]), 80);
  const all = [hunter(1), hunter(2), hunter(3)];
  assert.equal(left(MEET, [hunter(2), hunter(3), BEACON], all), 0);
  assert.equal(left(MEET, [BEACON], []), 80, "this hunter isn't in the session yet");
  const one = [hunter(1), hunter(2)];
  assert.equal(left(MEET, [hunter(3), BEACON], one), 80, "one left as another joined");
});

test("the maps' names are the game's", () => {
  const g = bootBlob({ objects: hallEntryObjects(), externs: EXTERNS });
  const name = (map: number) => {
    const at = g.cpu.call(g.blob.symbols.get("rf_hall_map_name")!, [map]) >>> 0;
    return at ? g.cpu.bytes(at, 32).toString("latin1").split("\0")[0] : undefined;
  };
  const maps = readData<{ map: Record<string, string> }>(
    fileURLToPath(new URL("../../../data", import.meta.url)),
    "strings",
    "en.json",
  ).map;
  for (let map = 0; map < 40; map++) assert.equal(name(map), maps[map], String(map));
  assert.equal(name(255), undefined);
});

test("another call, or one that's been handled, is left alone", () => {
  const left = world();
  assert.equal(left(0x088ae000, [BEACON], [hunter(1)]), 80);
  assert.equal(left(COUNT, [BEACON], [hunter(1)], 1), 80);
});

const NET = 0x09a0c000;
const BUSY = NET + 0x12c0;
const ERROR = NET + 0x1af8;
const FAILED = NET + 0x1afc;
const CONNECT = 2;
const LEAVE = 4;
const SESSION_BIT = 8;
const LIST_BIT = 0x20;
const NO_ANSWER = 0xffffffff;
const FULL = 0x8052;
const PARAMS = 0x09a1db0c;
const RESULT = PARAMS + 0x1c;
const ENTRY = 0x09a28534;
const MACS = 0x08b0c810;
const SEED = 0x08b20000;
const [DISCONNECTED, CONNECTED, SCANNING] = [0, 1, 2];
const OPENING = 1;
/** The frames a join has (JOIN_WAIT). */
const JOIN_WAIT = 150;
/** ... and how often it's tried in a hall that loads meanwhile (JOIN_TRIES). */
const JOIN_TRIES = 3;
/** The frames the scan may go on behind the list (SCAN_WAIT), and a list that isn't whole is waited for (ANNOUNCE_WAIT). */
const SCAN_WAIT = 90;
const ANNOUNCE_WAIT = 90;
/** A request's, in bytes: under way, and its step. */
const [ACTIVE, PHASE, STEP] = [0x20, 0x21, 0x22];

/** The game's connect, session and load, as far as the blob sees them. */
function hall({ imports = true, paced = true, net = true, marks = true } = {}) {
  const g = bootBlob({
    objects: hallEntryObjects(),
    externs: {
      ...EXTERNS,
      ...(imports ? { sceNetAdhocctlJoin: JOIN, sceNetAdhocctlGetState: GET_STATE } : {}),
      ...(paced ? { rf_load_now: LOAD_NOW } : {}),
      ...(marks ? { rf_hall_listed: LISTED } : {}),
    },
  });
  const { cpu, blob } = g;
  const w = {
    state: DISCONNECTED,
    stateError: 0,
    join: 0,
    dialog: 0,
    listed: 1,
    calls: [] as string[],
  };
  let peers: Buffer[] | null = null;
  const loads = { left: 0, now: [] as number[] };
  const bit = (b: number, on: boolean) =>
    cpu.setU32(BUSY, on ? cpu.u32(BUSY) | b : cpu.u32(BUSY) & ~b);
  const args = (n: number) => [4, 5, 6, 7].slice(0, n).map((r) => cpu.reg[r]!.toString(16));
  cpu.native.set(JOIN, () => (w.calls.push(`join ${args(1)}`), w.join));
  cpu.native.set(GET_STATE, (c) => {
    if (w.stateError) return w.stateError;
    c.setU32(c.reg[4]!, w.state);
    return 0;
  });
  cpu.native.set(DIALOG, () => (w.calls.push(`dialog ${args(1)}`), w.dialog));
  cpu.native.set(BEGIN, () => (w.calls.push(`begin ${args(4)}`), bit(SESSION_BIT, true), 0));
  cpu.native.set(OWN, () => (w.calls.push(`own ${args(2)}`), 0));
  cpu.native.set(LIST, () => (w.calls.push(`list ${args(1)}`), bit(LIST_BIT, true), 0));
  cpu.native.set(RANDOM, () => (w.calls.push(`random ${args(2)}`), 0xabcd1234));
  cpu.native.set(TELL, (c) => {
    w.calls.push(`tell ${args(3)} ${c.u32(c.reg[7]!)} ${c.u32(c.reg[7]! + 4).toString(16)}`);
    return 0;
  });
  for (const step of [FILES, MODELS])
    cpu.native.set(step, () => (w.calls.push(`step ${args(1)}`), loads.left-- > 0 ? 0 : 1));
  cpu.native.set(LOAD_NOW, () => loads.now.shift() ?? 0);
  cpu.native.set(LISTED, () => w.listed);
  cpu.native.set(ROLE, () => (w.calls.push(`role ${args(2)}`), 0));
  cpu.native.set(MEMBER, () => (w.calls.push(`member ${args(1)}`), 2));
  cpu.native.set(PEER_LIST, (c) => {
    if (!peers) return 0x80410b01;
    c.setU32(c.reg[4]!, peers.length * PEER_BYTES);
    peers.forEach((mac, k) => c.write(c.reg[5]! + k * PEER_BYTES + PEER_MAC, mac));
    return 0;
  });
  cpu.setU32(NET_GLOBAL, net ? NET : 0);
  cpu.setU32(SEED_GLOBAL, SEED);
  g.init();
  /** A call of the game's through hook 8: its result, or null where the game's own runs. */
  const call = (game: number, args: number[] = [], handled = 0): number | null => {
    for (let k = 0; k < 4; k++) cpu.setU32(ARG + k * 4, args[k] ?? 0);
    cpu.setU32(ARG + 28, game);
    cpu.setU32(ARG + 32, handled);
    cpu.setU32(ARG + 36, 0x7777);
    cpu.call(blob.symbols.get("rf_hook8")!, [ARG]);
    return cpu.u32(ARG + 32) === 1 && !handled ? cpu.u32(ARG + 36) : null;
  };
  const said = () => w.calls.splice(0);
  return {
    ...g,
    w,
    loads,
    bit,
    call,
    said,
    /** Joins a hall with a place, or one the server didn't count. */
    join: (room = true) => {
      bit(CONNECT, true);
      const took = cpu.call(blob.symbols.get("rf_hall_join")!, [PARAMS, ENTRY, room ? 1 : 0]);
      said();
      return took;
    },
    filled: () => cpu.call(blob.symbols.get("rf_hall_filled")!, []),
    pad: () => cpu.call(blob.symbols.get("rf_hook2")!, [0x08a62c00]),
    /** The network lists these, the beacon last, or it can't be told who's there. */
    lists: (macs: Buffer[] | null) => (peers = macs && [...macs, BEACON]),
    /** ... or these so far. */
    listsPart: (macs: Buffer[]) => (peers = macs),
    /** The game's wait for the scan's end: whether it's over. */
    scans: () => {
      cpu.write(REQUEST, Buffer.alloc(0x28));
      cpu.setU8(REQUEST + ACTIVE, 1);
      cpu.setU8(REQUEST + STEP, 1);
      return call(SCAN_END, [REQUEST]) !== null;
    },
    /** The session's first step: "held", "gone" or the game's own, "said". */
    announces: () => {
      cpu.setU8(REQUEST + ACTIVE, 1);
      const held = call(ANNOUNCE, [REQUEST]) !== null;
      return !held ? "said" : cpu.u8(REQUEST + ACTIVE) ? "held" : "gone";
    },
    busy: () => cpu.u32(BUSY),
    failed: () => cpu.u8(FAILED),
    /** The hall, loaded, begins its session and takes its MAC from it. */
    begins: () => {
      const held = call(BEGIN, [NET, 0x100, 0x200, 0x7c]) !== null;
      call(OWN, [NET, MACS]);
      return held;
    },
  };
}
const begun = [`begin ${NET.toString(16)},100,200,7c`, `member ${HUNTER.toString(16)}`];
const own = `own ${NET.toString(16)},${MACS.toString(16)}`;

test("a hall is joined from the scan, and loads as it connects if it has a place", () => {
  const g = hall();
  g.bit(CONNECT, true);
  assert.equal(g.cpu.call(g.blob.symbols.get("rf_hall_join")!, [PARAMS, ENTRY, 1]), 1);
  assert.deepEqual(g.said(), [`join ${ENTRY.toString(16)}`]);
  assert.equal(g.busy(), 0, "the lobby goes on");
  assert.equal(g.cpu.u32(ERROR), NO_ANSWER);
});

test("the last hall's hunters are gone from a hall that loads, whether or not its connect fails", () => {
  const g = hall();
  const members = () => g.cpu.bytes(SESSION, 4 * MEMBER_BYTES);
  const last = Buffer.alloc(4 * MEMBER_BYTES, 0xaa);
  g.cpu.write(SESSION, last);
  g.join(false);
  assert.deepEqual(members(), last, "the game clears them");
  g.join();
  assert.deepEqual(members(), Buffer.alloc(4 * MEMBER_BYTES));
});

test("a hall that may be full is joined from the scan, and waited for", () => {
  const g = hall();
  assert.equal(g.join(false), 1);
  assert.equal(g.busy(), CONNECT);
  assert.equal(g.cpu.u32(ERROR), 0);
  assert.equal(g.begins(), false, "its session is the game's");
  assert.equal(g.announces(), "said");
});

test("without the calls, a net manager or a free network, the dialog joins", () => {
  assert.equal(hall({ imports: false }).join(), 0);
  assert.equal(hall({ net: false }).join(), 0);
  const g = hall();
  g.w.state = CONNECTED;
  assert.equal(g.join(), 0);
  g.w.state = DISCONNECTED;
  g.w.stateError = 0x80410b08;
  assert.equal(g.join(), 0);
  g.w.stateError = 0;
  g.w.join = 0x80410b10;
  assert.equal(g.join(), 0);
  assert.equal(g.busy(), CONNECT, "and nothing goes on without it");
  assert.equal(g.call(STATUS), null, "the status is the dialog's");
});

test("the dialog's status is opening until the group is joined, then closed, once", () => {
  const g = hall();
  assert.equal(g.call(STATUS), null, "no join: the game's own");
  g.join();
  assert.equal(g.call(STATUS), OPENING);
  g.w.state = CONNECTED;
  assert.equal(g.call(STATUS), 0);
  assert.equal(g.call(STATUS), null);
});

test("a join that never ends: the dialog tries while the list shows, and it failed if the hall loads", () => {
  const g = hall();
  g.join(false);
  for (let k = 1; k < JOIN_WAIT; k++) assert.equal(g.call(STATUS), OPENING);
  assert.equal(g.call(STATUS), OPENING);
  assert.deepEqual(g.said(), [`dialog ${PARAMS.toString(16)}`]);
  assert.equal(g.cpu.u32(RESULT), 0);
  assert.equal(g.call(STATUS), null, "from here on it's the dialog's");

  g.w.dialog = 0x80110001;
  g.join(false);
  for (let k = 1; k < JOIN_WAIT; k++) g.call(STATUS);
  assert.equal(g.call(STATUS), 0, "no dialog either");
  assert.equal(g.cpu.u32(RESULT), 0xffffffff);
  assert.equal(g.call(STATUS), 0, "the game asks once more, as it ends the connect");
  assert.equal(g.call(STATUS), null);

  g.cpu.setU32(RESULT, 0);
  g.said();
  g.join();
  for (let k = 1; k < JOIN_WAIT * JOIN_TRIES; k++) assert.equal(g.call(STATUS), OPENING);
  assert.equal(g.call(STATUS), 0);
  const again = `join ${ENTRY.toString(16)}`;
  assert.deepEqual(g.said(), [again, again], "tried again, with no dialog");
  assert.equal(g.cpu.u32(RESULT), 0xffffffff);
  assert.equal(g.call(DIALOG, [PARAMS]), null, "another dialog, the game's own");
  assert.equal(g.call(STATUS), null, "answers for itself");
});

test("a join tried again in a hall that loads is through as the first would be", () => {
  for (const refused of [false, true]) {
    const g = hall();
    g.join();
    for (let k = 1; k < JOIN_WAIT; k++) g.call(STATUS);
    g.w.join = refused ? 0x80410b10 : 0; // the first is still under way
    assert.equal(g.call(STATUS), OPENING);
    g.w.state = CONNECTED;
    assert.equal(g.call(STATUS), 0);
    assert.equal(g.cpu.u32(RESULT), 0);
  }
});

test("a join isn't tried again while the network is busy", () => {
  const g = hall();
  g.join();
  g.w.state = SCANNING;
  for (let k = 0; k < JOIN_WAIT; k++) g.call(STATUS);
  assert.deepEqual(g.said(), []);
});

test("a hall picked during the scan whose join only a later try starts is entered", () => {
  const g = hall();
  g.w.state = SCANNING;
  g.scans();
  g.cpu.call(g.blob.symbols.get("rf_hall_join")!, [PARAMS, ENTRY, 1]);
  g.w.state = DISCONNECTED;
  g.w.join = 0x80410b10;
  for (let k = 1; k < JOIN_WAIT * 2; k++) assert.equal(g.call(STATUS), OPENING);
  g.w.join = 0;
  assert.equal(g.call(STATUS), OPENING);
  g.w.state = CONNECTED;
  assert.equal(g.call(STATUS), 0);
});

test("another dialog that starts during a join answers for itself", () => {
  const g = hall();
  g.join();
  g.call(DIALOG, [PARAMS]);
  assert.equal(g.call(STATUS), null);
});

test("the scan's wait is over once its list is there", () => {
  const g = hall();
  g.w.state = SCANNING;
  g.w.listed = 0;
  assert.equal(g.scans(), false, "not yet");
  g.w.listed = 1;
  assert.equal(g.scans(), true);
  assert.equal(g.cpu.u8(REQUEST + PHASE), 1);
  assert.equal(g.cpu.u8(REQUEST + STEP), 0);
  assert.equal(g.cpu.u8(REQUEST + ACTIVE), 1, "the game reads the list as ever");
  g.w.state = DISCONNECTED;
  assert.equal(g.scans(), false, "a scan that's over is the game's");
  for (const without of [{ imports: false }, { marks: false }]) {
    const other = hall(without);
    other.w.state = SCANNING;
    assert.equal(other.scans(), false);
  }
});

test("a hall picked during the scan is joined after it", () => {
  const g = hall();
  g.w.state = SCANNING;
  g.scans();
  assert.equal(g.cpu.call(g.blob.symbols.get("rf_hall_join")!, [PARAMS, ENTRY, 1]), 1);
  assert.equal(g.call(STATUS), OPENING);
  assert.deepEqual(g.said(), [], "the network is busy");
  g.w.state = DISCONNECTED;
  g.w.join = 0x80410b10;
  assert.equal(g.call(STATUS), OPENING);
  assert.deepEqual(g.said(), [`join ${ENTRY.toString(16)}`]);
  g.w.join = 0;
  assert.equal(g.call(STATUS), OPENING, "refused: again");
  assert.deepEqual(g.said(), [`join ${ENTRY.toString(16)}`]);
  assert.equal(g.call(STATUS), OPENING);
  assert.deepEqual(g.said(), [], "once");
  g.w.state = CONNECTED;
  assert.equal(g.call(STATUS), 0);
});

test("a hall picked during the scan that never lets go is the dialog's", () => {
  const g = hall();
  g.w.state = SCANNING;
  g.scans();
  g.cpu.call(g.blob.symbols.get("rf_hall_join")!, [PARAMS, ENTRY, 0]);
  for (let k = 0; k < SCAN_WAIT; k++) {
    assert.equal(g.call(STATUS), OPENING);
    g.pad();
  }
  for (let k = 0; k < JOIN_WAIT; k++) assert.equal(g.call(STATUS), OPENING);
  assert.deepEqual(g.said(), [`dialog ${PARAMS.toString(16)}`]);
});

test("a hall that isn't in the scan is the dialog's, once the scan is over", () => {
  const g = hall();
  const join = () => g.cpu.call(g.blob.symbols.get("rf_hall_join")!, [PARAMS, 0, 0]);
  assert.equal(join(), 0);
  g.w.state = SCANNING;
  g.scans();
  assert.equal(join(), 1);
  assert.equal(g.call(STATUS), OPENING);
  assert.deepEqual(g.said(), []);
  g.w.state = DISCONNECTED;
  assert.equal(g.call(STATUS), OPENING);
  assert.deepEqual(g.said(), [`dialog ${PARAMS.toString(16)}`]);
  assert.equal(g.call(STATUS), null);
});

test("the list left during the scan goes offline after it", () => {
  const g = hall();
  assert.equal(g.call(CLOSE), null);
  g.w.state = SCANNING;
  assert.equal(g.call(CLOSE), null, "no list during this one");
  g.scans();
  assert.equal(g.call(CLOSE), 0, "under way");
  g.w.state = DISCONNECTED;
  assert.equal(g.call(CLOSE), null);
  g.w.state = SCANNING;
  assert.equal(g.call(CLOSE), null, "over for good");
});

test("in the group, the hunter walks in alone and the session follows, step by step", () => {
  const g = hall();
  g.join();
  g.cpu.setU32(ERROR, 0);
  assert.equal(g.begins(), true);
  assert.deepEqual(g.said(), begun);
  assert.equal(g.busy(), 0, "the hall doesn't wait");
  assert.equal(g.call(LIST, [NET]), null, "and lists its own hunter");
  g.pad();
  assert.equal(g.announces(), "held", "the group's list isn't whole");
  g.lists([hunter(2)]);
  assert.equal(g.announces(), "said");
  assert.equal(g.busy(), SESSION_BIT);
  g.pad();
  assert.deepEqual(g.said(), [], "the others are answering");
  g.bit(SESSION_BIT, false);
  g.pad();
  assert.deepEqual(g.said(), [`list ${NET.toString(16)}`]);
  g.pad();
  assert.deepEqual(g.said(), []);
  g.bit(LIST_BIT, false);
  g.pad();
  assert.deepEqual(g.said(), [
    `random ${SEED.toString(16)},1`,
    `tell ${NET.toString(16)},0,2 0 1234`,
  ]);
  g.pad();
  assert.deepEqual(g.said(), []);
  assert.equal(g.begins(), false, "the next session is the game's");
  assert.equal(g.announces(), "said");
});

test("a list that never is whole is waited for as long as the game does", () => {
  const g = hall();
  g.join();
  g.cpu.setU32(ERROR, 0);
  g.begins();
  for (let k = 1; k < ANNOUNCE_WAIT; k++) assert.equal(g.announces(), "held");
  assert.equal(g.announces(), "said");
});

test("a list that never is whole is counted as it is", () => {
  for (const [others, said] of [
    [4, "gone"],
    [3, "said"],
  ] as const) {
    const g = hall();
    g.join();
    g.cpu.setU32(ERROR, 0);
    g.begins();
    g.listsPart([2, 3, 4, 5].slice(0, others).map(hunter));
    for (let k = 1; k < ANNOUNCE_WAIT; k++) assert.equal(g.announces(), "held");
    assert.equal(g.announces(), said);
    assert.equal(g.filled(), others === 4 ? 1 : 0);
  }
});

test("a hall loaded before the connect is through waits for that", () => {
  const g = hall();
  g.join();
  assert.equal(g.begins(), true);
  assert.equal(g.busy(), SESSION_BIT);
  g.w.state = CONNECTED;
  g.pad();
  assert.equal(g.busy(), SESSION_BIT, "a begin would end the connect");
  assert.deepEqual(g.said(), []);
  g.cpu.setU32(ERROR, 0);
  g.pad();
  assert.equal(g.busy(), 0);
  assert.deepEqual(g.said(), [...begun, own], "with its own MAC, which there wasn't yet");
  assert.equal(g.announces(), "held");
});

test("the others aren't counted before the hunter walks in", () => {
  const g = hall();
  const left = () => {
    g.cpu.setU32(REQUEST + WAIT, 80);
    g.call(COUNT, [REQUEST]);
    return g.cpu.u32(REQUEST + WAIT);
  };
  assert.equal(left(), 80);
  g.join();
  assert.equal(left(), 0);
  g.begins();
  assert.equal(left(), 0);
  g.join(false);
  assert.equal(left(), 80, "one that may be full is waited for");
});

test("a hall that's full after all tells nobody, and says so", () => {
  const g = hall();
  g.join();
  g.cpu.setU32(ERROR, 0);
  g.begins();
  g.lists([2, 3, 4, 5].map(hunter));
  assert.equal(g.announces(), "gone");
  assert.equal(g.failed(), 1);
  assert.equal(g.filled(), 1);
  assert.equal(g.filled(), 0, "said once");
  assert.equal(g.busy(), 0);

  g.join();
  g.cpu.setU8(FAILED, 0);
  g.begins();
  g.cpu.setU32(ERROR, 0);
  g.pad();
  g.lists([2, 3, 4].map(hunter));
  assert.equal(g.announces(), "said", "the fourth has a place");
});

for (const [what, error, failed] of [
  ["fails", 0x8003, 0],
  ["finds the hall full", FULL, 0],
  ["is dropped", NO_ANSWER, 1],
] as const) {
  test(`a connect that ${what} is the hall's to say, with no session`, () => {
    for (const loaded of [true, false]) {
      const g = hall();
      g.join();
      if (loaded) g.begins();
      g.cpu.setU32(ERROR, error);
      g.cpu.setU8(FAILED, failed);
      g.pad();
      assert.equal(g.busy(), 0, "the hall isn't kept waiting");
      assert.equal(g.call(STATUS), 0, "the connect ends too");
      assert.equal(g.cpu.u32(RESULT), 0xffffffff);
      assert.equal(g.call(STATUS), 0);
      assert.equal(g.call(STATUS), null, "with no dialog");
      assert.equal(g.failed(), 1);
      if (!loaded) assert.equal(g.begins(), true, "nor given a session");
      assert.equal(g.busy(), 0);
      assert.equal(g.filled(), error === FULL ? 1 : 0);
      assert.equal(g.filled(), 0, "said once");
      g.said();
      g.pad();
      assert.deepEqual(g.said(), []);
      assert.equal(g.begins(), false);
    }
  });
}

test("that the hall filled up is forgotten with the failure, or the net", () => {
  for (const how of ["cleared", "net gone"]) {
    const g = hall();
    g.join();
    g.cpu.setU32(ERROR, FULL);
    g.pad();
    g.pad();
    if (how === "cleared") g.cpu.setU8(FAILED, 0);
    else g.cpu.setU32(NET_GLOBAL, 0);
    g.pad();
    assert.equal(g.filled(), 0, how);
  }
});

test("a hunter who leaves before the session is over takes it with them", () => {
  for (const at of ["alone", "meeting", "listing"]) {
    for (const how of ["leave", "failed"]) {
      const g = hall();
      g.join();
      g.cpu.setU32(ERROR, 0);
      g.begins();
      if (at !== "alone") {
        g.lists([]);
        g.announces();
      }
      if (at === "listing") {
        g.bit(SESSION_BIT, false);
        g.pad();
      }
      g.said();
      if (how === "leave") g.bit(LEAVE, true);
      else g.cpu.setU8(FAILED, 1);
      g.bit(SESSION_BIT | LIST_BIT, false);
      g.pad();
      if (at === "alone") assert.equal(g.announces(), "gone");
      assert.equal(g.filled(), 0);
      g.bit(LEAVE, false);
      g.pad();
      assert.deepEqual(g.said(), [], `${at}, ${how}`);
      assert.equal(g.announces(), "said", "the next is the game's");
    }
  }
});

test("a hunter who says goodbye before the session is over isn't announced, nor kept", () => {
  const enter = () => {
    const g = hall();
    g.join();
    g.cpu.setU32(ERROR, 0);
    g.begins();
    return g;
  };
  const meets = (g: ReturnType<typeof enter>) => {
    g.cpu.setU32(REQUEST + WAIT, 80);
    g.call(MEET, [REQUEST]);
    return g.cpu.u32(REQUEST + WAIT);
  };
  const alone = enter();
  assert.equal(alone.call(GOODBYE, [NET]), null, "the game says it");
  alone.lists([hunter(2)]);
  alone.pad();
  assert.equal(alone.announces(), "gone");
  assert.equal(alone.failed(), 0);
  assert.equal(alone.announces(), "said", "the next is the game's");

  const meeting = enter();
  meeting.lists([hunter(2)]);
  meeting.announces();
  assert.equal(meets(meeting), 80);
  meeting.call(GOODBYE, [NET]);
  meeting.pad();
  assert.equal(meets(meeting), 0, "no answer is waited for");
  meeting.said();
  meeting.bit(SESSION_BIT, false);
  meeting.pad();
  meeting.pad();
  assert.deepEqual(meeting.said(), []);

  const listing = enter();
  listing.lists([]);
  listing.announces();
  listing.bit(SESSION_BIT, false);
  listing.pad();
  listing.said();
  listing.call(GOODBYE, [NET]);
  listing.bit(LIST_BIT, false);
  listing.pad();
  assert.deepEqual(listing.said(), [], "no arrival after it");

  const again = hall();
  again.call(GOODBYE, [NET]);
  again.join();
  again.cpu.setU32(ERROR, 0);
  again.begins();
  again.lists([]);
  assert.equal(again.announces(), "said", "the last hall's goodbye");
});

test("a quest posted or joined before the session is over keeps the hunter's role", () => {
  const g = hall();
  const ends = (now: number) => {
    g.said();
    g.cpu.setU8(NET + 0x12d5, now);
    const own = g.call(ROLE, [NET, 2]) === null;
    return own ? "the hall's" : g.said().join();
  };
  assert.equal(ends(3), "the hall's", "another hall's session");
  g.join();
  g.cpu.setU32(ERROR, 0);
  g.begins();
  g.lists([hunter(2)]);
  g.announces();
  assert.equal(ends(1), "the hall's");
  assert.equal(ends(2), "the hall's");
  for (const quest of [3, 4, 5]) assert.equal(ends(quest), `role ${NET.toString(16)},${quest}`);
});

test("another session's begin while one waits for the others is the game's", () => {
  const g = hall();
  g.join();
  g.cpu.setU32(ERROR, 0);
  g.begins();
  assert.equal(g.begins(), false);
  assert.equal(g.announces(), "said");
});

test("with the net gone, nothing is done", () => {
  const g = hall();
  g.join();
  g.cpu.setU32(NET_GLOBAL, 0);
  g.pad();
  g.cpu.setU32(NET_GLOBAL, NET);
  g.cpu.setU32(ERROR, 0);
  assert.equal(g.begins(), false);
  assert.equal(g.call(STATUS), null);
});

test("the hall's files are asked for as they come, for as long as the frame has time", () => {
  for (const step of [FILES, MODELS]) {
    const g = hall();
    g.loads.left = 5;
    g.loads.now = [1, 1, 0];
    assert.equal(g.call(step, [0x55]), 0);
    assert.deepEqual(g.said(), ["step 55", "step 55", "step 55"]);
    g.loads.now = [1, 1, 1, 1];
    assert.equal(g.call(step, [0x55]), 1, "done");
    assert.equal(g.said().length, 3);
  }
  assert.equal(hall({ paced: false }).call(FILES, [0x55]), null, "without load pacing, the game's");
});

test("a call another feature handled is left alone", () => {
  const g = hall();
  g.join();
  g.call(FILES, [0x55], 1);
  assert.deepEqual(g.said(), []);
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: the hall's waits are found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const found = findHallEntry(await loadGame(source, new PatchableImage(source).iso));
    if (typeof found === "string") return assert.fail(found);
    assert.equal(found.calls.length, 16);
    assert.ok(Object.values(found.externs).every((at) => at >= 0x08800000 && at < 0x0a000000));
    if (region !== "EU") return;
    assert.deepEqual(
      found.calls.map(({ call, target }) => ({ call, target })),
      [
        { call: 0x088ae29c, target: COUNT },
        { call: 0x088b0fe4, target: MEET },
        { call: 0x088ae00c, target: SCAN_END },
        { call: 0x088b0fd4, target: ANNOUNCE },
        { call: 0x088acb80, target: CLOSE },
        { call: 0x088ac4c0, target: STATUS },
        { call: 0x088ac564, target: STATUS },
        { call: 0x09a6cb48, target: BEGIN },
        { call: 0x09a6d684, target: BEGIN },
        { call: 0x09a6d694, target: OWN },
        { call: 0x0889a300, target: ROLE },
        { call: 0x09a7000c, target: GOODBYE },
        { call: 0x09a71208, target: GOODBYE },
        { call: 0x09a78900, target: GOODBYE },
        { call: 0x09a6d3dc, target: FILES },
        { call: 0x09a6d3fc, target: MODELS },
      ],
    );
    assert.deepEqual(found.externs, EXTERNS);
  });
}

test("stays out of a disc that tests six hunters", () => {
  const context = { options: { sixHunters: true } } as unknown as FeatureContext;
  assert.equal(typeof hallEntry.prepare(context), "string");
});

test("goes with online play", () => {
  const settings = defaultWhetstoneSettings();
  assert.ok(hallEntry.on!(settings));
  assert.ok(!hallEntry.on!({ ...settings, "online.play": false }));
  assert.ok(!hallEntry.on!({ ...settings, "online.hallEntry": false }));
});
