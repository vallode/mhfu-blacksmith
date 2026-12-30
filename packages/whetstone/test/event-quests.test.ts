import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { decodeObjects } from "../src/blob/link.js";
import { EVENT_QUESTS_OBJECTS } from "../src/blob/event-quests-object.js";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import {
  FUC_SLOT_STUB,
  SLOT_LOOP,
  findDownloadSlots,
  type DownloadSlots,
} from "../src/patches/event-quests.js";
import {
  SAVE,
  VADDR,
  NET_EXTERNS_AT,
  SHARED_PORT,
  bootBlob,
  elfWith,
  netShareObjects,
} from "./game.js";
import { openDisc, realDisc, type Region } from "./real-discs.js";

/** `load`, its call, `title` and the slots on each disc (`blob/event-quests.c`). */
const EXPECTED: Record<Region, DownloadSlots> = {
  EU: { call: 0x088c3028, load: 0x088c022c, title: 0x088c03cc, slots: 6, stride: 0x6810 },
  US: { call: 0x088c3028, load: 0x088c022c, title: 0x088c03cc, slots: 6, stride: 0x6810 },
  JP: { call: 0x088c5970, load: 0x088c2b80, title: 0x088c2d20, slots: 6, stride: 0x6810 },
  FUC: { call: 0x088c5970, load: 0x088c2b80, title: 0x088c2d20, slots: 18, stride: 0x22b0 },
};

for (const region of Object.keys(EXPECTED) as Region[]) {
  const disc = realDisc(region);
  test(
    `the download slots' loader is found on the ${region} disc`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      assert.deepEqual(findDownloadSlots(game), EXPECTED[region]);
    },
  );
}

test("FUComplete 1.3's slots are the ones its loader makes at boot, not the disc's", () => {
  const slotsWith = (path: string) => {
    const eboot = elfWith([
      [VADDR + 0x100, [0x27bdffe0, ...SLOT_LOOP]], // load
      [VADDR + 0x400, [(0x0c000000 | ((VADDR + 0x100) >>> 2)) >>> 0, 0]], // its one call
      [VADDR + 0x500, Buffer.from(`${path}\0`)],
    ]);
    const found = findDownloadSlots({ eboot } as never);
    assert.ok(typeof found !== "string", String(found));
    return [found.slots, found.stride];
  };
  assert.deepEqual(slotsWith("disc0:/FUC/loader.bin"), [18, 0x22b0]);
  assert.deepEqual(slotsWith("disc0:/FUC/PRELOAD.BIN"), [6, 0x6810]);
});

/* --- The blob (blob/event-quests.c) on the CPU. --- */

const LOAD = 0x088c022c;
const LOAD_CALL = 0x088c3028;
const TITLE = 0x088c03cc;
const PAD_READ = 0x08868f50;
const CTRL = 0x09a40000;
const STATE = 0x09a30000;
const TASK = 0x09a06a90;
const IMAGE = 0x09000000;
const SLOTS_AT = IMAGE + 0x142300;
const STRIDE = 0x6810;
const NET = {
  rf_events_site: FIRST_CALL_SITE,
  rf_events_title: TITLE,
  rf_events_slots: 6,
  rf_events_stride: STRIDE,
  ...NET_EXTERNS_AT,
  rf_events_fuc_stub: 0,
  sceKernelDcacheWritebackAll: 0x0890e470,
  sceKernelIcacheInvalidateAll: 0x0890e480,
};
const BEACON = Buffer.from([0x3e, 0x5d, 0x1a, 0xbe, 0x7b, 0xd8]);
const LNK1 = 0x314b4e4c;
const ASK = 13;
const LIST = 14;
const GET = 15;
const PART = 16;
const PART_BYTES = 1024;

function packet(type: number, body: Buffer) {
  const out = Buffer.alloc(8 + body.length);
  out.writeUInt32LE(LNK1, 0);
  out[4] = type;
  body.copy(out, 8);
  return out;
}

/** A plain quest file of `size` bytes with this ID, its bytes after the header a pattern. */
function questFile(id: number, size: number, fill = 0x33) {
  const q = Buffer.alloc(size, fill);
  q.writeUInt32LE(0x4c, 0);
  q.writeUInt16LE(id, 100);
  return q;
}

function list(entries: { id: number; size: number; version: number }[]) {
  const body = Buffer.alloc(4 + entries.length * 8);
  body[0] = entries.length;
  entries.forEach((e, k) => {
    body.writeUInt16LE(e.id, 4 + k * 8);
    body.writeUInt16LE(e.size, 4 + k * 8 + 2);
    body.writeUInt32LE(e.version, 4 + k * 8 + 4);
  });
  return packet(LIST, body);
}

function part(id: number, n: number, version: number, data: Buffer) {
  const head = Buffer.alloc(8);
  head.writeUInt16LE(id, 0);
  head.writeUInt16LE(n, 2);
  head.writeUInt32LE(version, 4);
  return packet(PART, Buffer.concat([head, data]));
}

function eventsBlob(
  layout: { slots: number; stride: number } = { slots: 6, stride: STRIDE },
  fucStub = 0,
) {
  const g = bootBlob({
    objects: [...decodeObjects(EVENT_QUESTS_OBJECTS), ...netShareObjects()],
    externs: {
      ...NET,
      rf_events_slots: layout.slots,
      rf_events_stride: layout.stride,
      rf_events_fuc_stub: fucStub,
    },
    hooks: {
      calls: [{ call: LOAD_CALL, target: LOAD }],
      originals: [{ hook: HOOK.pad, target: PAD_READ }],
    },
    stubs: [PAD_READ],
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  g.init(0, SAVE);
  let up = true;
  const setOnline = (on: boolean) => {
    up = on;
    cpu.setU32(NET.rf_net_state, on ? STATE : 0);
    cpu.setU32(STATE + NET.rf_net_online, 1);
    cpu.setU8(NET.rf_net_link, 1);
    cpu.setU8(NET.rf_net_link + 5, 4);
  };
  setOnline(true);
  let sockets = 0;
  cpu.native.set(NET.rf_net_ether, () => (cpu.write(arg(0), Buffer.from([0, 2, 3, 4, 5, 6])), 0));
  cpu.native.set(NET.rf_net_pdp_create, () => (sockets++, 7));
  cpu.native.set(NET.rf_net_pdp_delete, () => 0);
  let flushes = 0;
  cpu.native.set(NET.sceKernelDcacheWritebackAll, () => 0);
  cpu.native.set(NET.sceKernelIcacheInvalidateAll, () => (flushes++, 0));
  const sent: Buffer[] = [];
  cpu.native.set(NET.rf_net_pdp_send, () => {
    assert.deepEqual(cpu.bytes(arg(1), 6), BEACON);
    assert.equal(arg(2), SHARED_PORT);
    sent.push(Buffer.from(cpu.bytes(arg(3), cpu.reg[8]! >>> 0)));
    return 0;
  });
  const inbox: { from: Buffer; data: Buffer }[] = [];
  cpu.native.set(NET.rf_net_pdp_recv, () => {
    const next = inbox.shift();
    if (!next) return 0x80410709;
    cpu.write(arg(1), next.from);
    cpu.write(arg(3), next.data);
    cpu.setU32(cpu.reg[8]! >>> 0, next.data.length);
    return 0;
  });
  let loaded = 1;
  cpu.native.set(LOAD, () => loaded);
  const titles: [number, number, number][] = [];
  cpu.native.set(TITLE, () => (titles.push([arg(0), arg(1), arg(2)]), 0));
  const frames = (n: number) => {
    for (let k = 0; k < n; k++) cpu.call(hooks.stubs[0]!, [CTRL]);
  };
  return {
    cpu,
    sent,
    titles,
    sockets: () => sockets,
    flushes: () => flushes,
    setOnline,
    online: () => up,
    frames,
    /** What the server sends, from the beacon (or another MAC). */
    receive: (data: Buffer, from = BEACON) => inbox.push({ from, data }),
    /** Answers every GET sent since `since` from `files`, as the server does. */
    serve: (files: Map<number, { version: number; data: Buffer }>, since: number) => {
      for (const p of sent.slice(since)) {
        if (p[4] !== GET) continue;
        const id = p.readUInt16LE(8);
        const n = p.readUInt16LE(10);
        const f = files.get(id);
        if (f)
          inbox.push({
            from: BEACON,
            data: part(id, n, f.version, f.data.subarray(n * PART_BYTES, (n + 1) * PART_BYTES)),
          });
      }
    },
    /** The save task's call to load: its result. */
    load: (noCopy = 0, result = 1) => {
      loaded = result;
      titles.length = 0;
      return cpu.call(hooks.calls[0]!, [TASK, IMAGE, noCopy, 0]);
    },
    setLoaded: (r: number) => (loaded = r),
    slot: (n: number, bytes: number) => cpu.bytes(SLOTS_AT + n * layout.stride, bytes),
    types: () => sent.map((p) => p[4]),
  };
}

/** Lists `files`, then serves their parts until the blob stops asking. */
function fetchAll(
  b: ReturnType<typeof eventsBlob>,
  files: Map<number, { version: number; data: Buffer }>,
) {
  b.frames(1); // the socket opens, and asks
  b.receive(list([...files].map(([id, f]) => ({ id, size: f.data.length, version: f.version }))));
  for (let round = 0; round < 200; round++) {
    const since = b.sent.length;
    b.frames(2);
    b.serve(files, since);
  }
  b.frames(2);
}

test("online, the blob asks the beacon for the list from the shared socket", () => {
  const b = eventsBlob();
  b.frames(1);
  assert.equal(b.sockets(), 1);
  assert.deepEqual(b.types(), [ASK]);
  b.frames(150);
  assert.deepEqual(b.types(), [ASK, ASK], "asked again until a list comes");
});

test("offline, no socket and nothing sent; going offline closes it", () => {
  const b = eventsBlob();
  b.setOnline(false);
  b.frames(100);
  assert.equal(b.sockets(), 0);
  assert.deepEqual(b.sent, []);
  b.setOnline(true);
  b.frames(1);
  assert.equal(b.sockets(), 1);
  b.setOnline(false);
  b.frames(1);
  b.setOnline(true);
  b.frames(1);
  assert.equal(b.sockets(), 2, "opened again");
});

test("a listed quest is fetched part by part and goes into the last empty slot, with its title", () => {
  const b = eventsBlob();
  const quest = questFile(60100, 2500);
  fetchAll(b, new Map([[60100, { version: 7, data: quest }]]));
  const gets = b.sent.filter((p) => p[4] === GET).map((p) => p.readUInt16LE(10));
  assert.deepEqual([...new Set(gets)].sort(), [0, 1, 2], "three parts asked for");
  // The save's own download in slot 0.
  b.cpu.write(SLOTS_AT, questFile(60038, 200, 0x11));
  assert.equal(b.load(), 1, "load's own result");
  assert.deepEqual(b.slot(5, 2500), quest);
  assert.deepEqual(
    b.slot(5, 2600).subarray(2500),
    Buffer.alloc(100),
    "the rest of the slot cleared",
  );
  assert.deepEqual(b.titles, [[TASK, SLOTS_AT + 5 * STRIDE, 5]]);
  assert.equal(b.slot(0, 4).readUInt32LE(0), 0x4c, "the save's own quest kept");
});

test("nothing is added when the slots stay encrypted or the save failed its check", () => {
  const b = eventsBlob();
  fetchAll(b, new Map([[60100, { version: 1, data: questFile(60100, 900) }]]));
  assert.equal(b.load(1), 1);
  assert.deepEqual(b.titles, [], "no_copy: slots left in QuestCipher");
  assert.equal(b.load(0, 0), 0);
  assert.deepEqual(b.titles, [], "the save failed its check");
  assert.deepEqual(b.slot(5, 4), Buffer.alloc(4));
});

test("empty slots are taken first, from the last; with none empty the last slots are", () => {
  const b = eventsBlob();
  const files = new Map([
    [60100, { version: 1, data: questFile(60100, 500, 1) }],
    [60101, { version: 1, data: questFile(60101, 500, 2) }],
  ]);
  fetchAll(b, files);
  for (const n of [0, 1, 2, 4, 5]) b.cpu.write(SLOTS_AT + n * STRIDE, questFile(60001 + n, 200));
  b.load();
  assert.deepEqual(
    b.titles.map((t) => t[2]),
    [3, 5],
    "the empty slot 3, then the last",
  );
  assert.equal(b.slot(3, 102).readUInt16LE(100), 60100);
  assert.equal(b.slot(5, 102).readUInt16LE(100), 60101);
});

test("a slot holding a quest with the same ID is the one it goes in, empty or not", () => {
  const b = eventsBlob();
  const files = new Map([
    [60100, { version: 1, data: questFile(60100, 500, 1) }],
    [60101, { version: 1, data: questFile(60101, 500, 2) }],
  ]);
  fetchAll(b, files);
  // 60101 already in slot 1 (an older copy), every slot full but 4; 60100 nowhere.
  for (const n of [0, 2, 3, 5]) b.cpu.write(SLOTS_AT + n * STRIDE, questFile(60001 + n, 200));
  b.cpu.write(SLOTS_AT + STRIDE, questFile(60101, 300, 9));
  b.load();
  assert.deepEqual(
    b.titles.map((t) => t[2]),
    [4, 1],
    "60100 in the empty slot, 60101 over its own",
  );
  assert.deepEqual(b.slot(1, 500), files.get(60101)!.data);
  assert.equal(b.slot(5, 102).readUInt16LE(100), 60006, "the last download kept");
});

test("a part that doesn't fit is dropped: wrong version, wrong length, past the end, not from the beacon", () => {
  const b = eventsBlob();
  const quest = questFile(60100, 1500);
  b.frames(1);
  b.receive(list([{ id: 60100, size: 1500, version: 3 }]));
  b.frames(1);
  b.receive(part(60100, 0, 4, quest.subarray(0, 1024))); // another version
  b.receive(part(60100, 1, 3, quest.subarray(1024, 1400))); // short
  b.receive(part(60100, 2, 3, Buffer.alloc(10))); // no part 2
  b.receive(part(60101, 0, 3, quest.subarray(0, 1024))); // not listed
  b.frames(1);
  b.receive(part(60100, 0, 3, quest.subarray(0, 1024)), Buffer.from([0, 2, 9, 9, 9, 9]));
  b.receive(Buffer.from([1, 2, 3])); // too short for a header
  b.frames(1);
  b.receive(list([{ id: 60100, size: 1500, version: 3 }])); // heard again after the other version's part
  b.load();
  assert.deepEqual(b.titles, [], "not ready");
  b.receive(part(60100, 0, 3, quest.subarray(0, 1024)));
  b.receive(part(60100, 1, 3, quest.subarray(1024)));
  b.frames(1);
  b.load();
  assert.deepEqual(
    b.titles.map((t) => t[2]),
    [5],
  );
});

test("a quest that isn't one (its magic, its ID) is never put in a slot", () => {
  const b = eventsBlob();
  const noMagic = questFile(60100, 400);
  noMagic.writeUInt32LE(0x50, 0);
  const otherId = questFile(60200, 400);
  fetchAll(
    b,
    new Map([
      [60100, { version: 1, data: noMagic }],
      [60101, { version: 1, data: otherId }],
    ]),
  );
  b.load();
  assert.deepEqual(b.titles, []);
});

test("list entries out of range are skipped: an ID outside 60000-60999, too small or too big", () => {
  const b = eventsBlob();
  b.frames(1);
  b.receive(
    list([
      { id: 1234, size: 500, version: 1 },
      { id: 60100, size: 50, version: 1 },
      { id: 60101, size: 0x22b1, version: 1 },
    ]),
  );
  b.frames(10);
  assert.deepEqual(
    b.types().filter((t) => t === GET),
    [],
    "nothing to fetch",
  );
  b.receive(packet(LIST, Buffer.from([7, 0, 0, 0]))); // seven listed: more than it keeps
  b.receive(packet(LIST, Buffer.from([2, 0, 0, 0]))); // two listed, none there
  b.frames(10);
  assert.deepEqual(
    b.types().filter((t) => t === GET),
    [],
  );
});

test("a new list keeps what's still listed; what changed goes on the boards at the next load", () => {
  const b = eventsBlob();
  const a = questFile(60100, 300, 1);
  const c = questFile(60101, 300, 2);
  fetchAll(
    b,
    new Map([
      [60100, { version: 1, data: a }],
      [60101, { version: 1, data: c }],
    ]),
  );
  // The game reads the save again for each load: its download slots empty.
  const load = () => {
    for (let n = 0; n < 6; n++) b.cpu.write(SLOTS_AT + n * STRIDE, Buffer.alloc(4));
    b.load();
  };
  load();
  assert.deepEqual(
    b.titles.map((t) => t[2]),
    [5, 4],
  );
  // 60100 unchanged, 60101 gone, 60102 new.
  const before = b.sent.length;
  const d = questFile(60102, 300, 3);
  b.receive(
    list([
      { id: 60100, size: 300, version: 1 },
      { id: 60102, size: 300, version: 1 },
    ]),
  );
  for (let k = 0; k < 4; k++) {
    const since = b.sent.length;
    b.frames(2);
    b.serve(new Map([[60102, { version: 1, data: d }]]), since);
  }
  const asked = b.sent
    .slice(before)
    .filter((p) => p[4] === GET)
    .map((p) => p.readUInt16LE(8));
  assert.deepEqual([...new Set(asked)], [60102], "only the new one is fetched");
  load();
  assert.deepEqual(
    b.titles.map((t) => [t[2], b.slot(t[2], 102).readUInt16LE(100)]),
    [
      [5, 60100],
      [4, 60102],
    ],
    "60101 gone, 60102 in an empty place of its own",
  );
  // 60100 at a new version: the old one stays until it's whole and the board is read again.
  const a2 = questFile(60100, 300, 9);
  b.receive(
    list([
      { id: 60100, size: 300, version: 2 },
      { id: 60102, size: 300, version: 1 },
    ]),
  );
  b.frames(2);
  load();
  assert.deepEqual(b.slot(5, 300), a, "the old version while the new one's parts come");
  for (let k = 0; k < 4; k++) {
    const since = b.sent.length;
    b.frames(2);
    b.serve(new Map([[60100, { version: 2, data: a2 }]]), since);
  }
  load();
  assert.deepEqual(b.slot(5, 300), a2, "the new version, once whole, at the next load");
});

test("one quest is fetched at a time, the next once it's in (on FUComplete, once one waiting is on the board)", () => {
  const b = eventsBlob();
  b.frames(1);
  b.receive(
    list([
      { id: 60100, size: 2500, version: 1 },
      { id: 60101, size: 300, version: 1 },
    ]),
  );
  b.frames(1);
  const since = b.sent.length;
  b.frames(20);
  const asked = b.sent.slice(since).filter((p) => p[4] === GET);
  assert.ok(asked.length > 3);
  assert.deepEqual([...new Set(asked.map((p) => p.readUInt16LE(8)))], [60100]);
});

test("a list that drops or changes the quest being fetched stops it; its parts are no use", () => {
  const b = eventsBlob();
  const quest = questFile(60100, 1500);
  b.frames(1);
  b.receive(list([{ id: 60100, size: 1500, version: 1 }]));
  b.frames(2);
  b.receive(part(60100, 0, 1, quest.subarray(0, PART_BYTES)));
  b.receive(list([{ id: 60100, size: 1500, version: 2 }]));
  b.frames(1);
  b.receive(part(60100, 1, 1, quest.subarray(PART_BYTES)));
  b.frames(1);
  b.load();
  assert.deepEqual(b.titles, [], "version 1's parts don't make version 2");
  b.receive(list([]));
  b.frames(1);
  const since = b.sent.length;
  b.frames(10);
  assert.deepEqual(
    b.sent.slice(since).filter((p) => p[4] === GET),
    [],
    "nothing left to fetch",
  );
});

test("a version that isn't a quest isn't fetched again, and the version shown stays", () => {
  const b = eventsBlob();
  const good = questFile(60100, 400);
  fetchAll(b, new Map([[60100, { version: 1, data: good }]]));
  b.load();
  assert.deepEqual(b.slot(5, 400), good);
  const bad = questFile(60100, 400, 0x44);
  bad.writeUInt32LE(0x50, 0);
  fetchAll(b, new Map([[60100, { version: 2, data: bad }]]));
  const since = b.sent.length;
  b.frames(20);
  assert.deepEqual(
    b.sent.slice(since).filter((p) => p[4] === GET),
    [],
    "not asked for again",
  );
  b.load();
  assert.deepEqual(b.slot(5, 400), good, "version 1 still on the board");
  b.receive(list([{ id: 60100, size: 400, version: 2 }]));
  b.frames(4);
  assert.deepEqual(
    b.sent.slice(since).filter((p) => p[4] === GET),
    [],
    "listed again as it was: still not",
  );
  b.receive(list([{ id: 60100, size: 400, version: 3 }]));
  b.frames(4); // a part is asked for every second frame
  assert.ok(
    b.sent.slice(since).some((p) => p[4] === GET),
    "a new version is fetched",
  );
});

test("a part of another version of the quest being fetched asks for the list at once, and stops the asks for parts", () => {
  const b = eventsBlob();
  const quest = questFile(60100, 1500);
  b.frames(1);
  b.receive(list([{ id: 60100, size: 1500, version: 1 }]));
  b.frames(2);
  const since = b.sent.length;
  b.receive(part(60100, 0, 2, quest.subarray(0, PART_BYTES)));
  b.frames(2); // read in the first, asked in the second
  assert.deepEqual(
    b.sent.slice(since).map((p) => p[4]),
    [ASK],
    "the list, at the next frame",
  );
  b.frames(20);
  assert.deepEqual(
    b.sent.slice(since).filter((p) => p[4] === GET),
    [],
    "no parts asked for until the list comes",
  );
  b.receive(list([{ id: 60100, size: 1500, version: 2 }]));
  const more = b.sent.length;
  for (let k = 0; k < 4; k++) {
    const at = b.sent.length;
    b.frames(2);
    b.serve(new Map([[60100, { version: 2, data: quest }]]), at);
  }
  assert.ok(b.sent.slice(more).some((p) => p[4] === GET));
  b.load();
  assert.deepEqual(b.slot(5, 1500), quest, "version 2 fetched whole");
});

test("off FUComplete, quests replacing those shown all come in before the board is read again", () => {
  const b = eventsBlob();
  const ids = [0, 1, 2, 3, 4, 5].map((k) => 60100 + k);
  fetchAll(b, new Map(ids.map((id) => [id, { version: 1, data: questFile(id, 300, id & 0xff) }])));
  b.load();
  assert.equal(b.titles.length, 6);
  const next = new Map(
    ids.map((id) => [id + 10, { version: 1, data: questFile(id + 10, 300, (id + 10) & 0xff) }]),
  );
  fetchAll(b, next);
  for (let n = 0; n < 6; n++) b.cpu.write(SLOTS_AT + n * STRIDE, Buffer.alloc(4));
  b.load();
  assert.deepEqual(
    b.titles.map((t) => b.slot(t[2], 102).readUInt16LE(100)).sort(),
    [...next.keys()],
    "all six new ones at the first load",
  );
});

test("a list that doesn't add up isn't heard: the next ask comes in seconds, not minutes", () => {
  const b = eventsBlob();
  b.frames(1);
  const asks = () => b.types().filter((t) => t === ASK).length;
  b.receive(packet(LIST, Buffer.from([7, 0, 0, 0]))); // more than it keeps
  b.frames(150);
  assert.equal(asks(), 2, "asked again after 5 s");
  b.receive(packet(LIST, Buffer.from([2, 0, 0, 0]))); // two listed, none there
  b.frames(150);
  assert.equal(asks(), 3);
  b.receive(list([]));
  b.frames(150);
  assert.equal(asks(), 3, "a good list: the next ask in five minutes");
});

test("after a list, it's asked for again every five minutes", () => {
  const b = eventsBlob();
  b.frames(1);
  b.receive(list([]));
  b.frames(1);
  const asks = () => b.types().filter((t) => t === ASK).length;
  assert.equal(asks(), 1);
  b.frames(8990);
  assert.equal(asks(), 1);
  b.frames(10);
  assert.equal(asks(), 2);
});

test("load's own result comes back as it was", () => {
  const b = eventsBlob();
  assert.equal(b.load(0, 5), 5);
});

test("FUComplete's 18 slots of 0x22B0: the last empty one is 17", () => {
  const b = eventsBlob({ slots: 18, stride: 0x22b0 });
  const quest = questFile(60100, 0x22b0);
  fetchAll(b, new Map([[60100, { version: 1, data: quest }]]));
  b.load();
  assert.deepEqual(b.titles, [[TASK, SLOTS_AT + 17 * 0x22b0, 17]]);
  assert.deepEqual(b.slot(17, 0x22b0), quest);
});

test("a disc whose slots are smaller than a quest kept, or more than 18, gets none", () => {
  for (const layout of [
    { slots: 6, stride: 0x2000 },
    { slots: 19, stride: 0x22b0 },
  ]) {
    const b = eventsBlob(layout);
    fetchAll(b, new Map([[60100, { version: 1, data: questFile(60100, 300) }]]));
    b.load();
    assert.deepEqual(b.titles, [], JSON.stringify(layout));
  }
});

/* --- FUComplete's bundled Event Quest board (fuc_board). --- */

const STUB = FUC_SLOT_STUB;
const BUNDLED_ARRAY = 0x08cd3ec0;
const FUC_LAYOUT = { slots: 18, stride: 0x22b0 };

/** FUComplete's stub as its PRELOAD.BIN leaves it: the words fuc_board checks, the rest 0. */
function writeStub(cpu: ReturnType<typeof eventsBlob>["cpu"], count = 0x26) {
  cpu.write(STUB, Buffer.alloc(0xc8));
  cpu.setU32(STUB + 0x3c, 0x3c0208cd); // lui v0, 0x08cd
  cpu.setU32(STUB + 0x40, 0x34013ec0); // ori at, zero, 0x3ec0
  cpu.setU32(STUB + 0x84, 0x2a620000 | count); // slti v0, s3, 38
  cpu.setU32(STUB + 0xbc, 0x2a220000 | count); // slti v0, s1, 38
}

const stubWords = (cpu: ReturnType<typeof eventsBlob>["cpu"]) =>
  [0x3c, 0x40, 0x84, 0xbc].map((at) => cpu.u32(STUB + at) >>> 0);

/** Quest n's address as the lobby gets it: the stub's bundled branch, then v0 + at + n * 0x22B0. */
function questAddress(b: ReturnType<typeof eventsBlob>, n: number) {
  const { cpu } = b;
  cpu.setU32(STUB + 0x44, 0x03e00008); // jr ra where the branches meet, to stop there
  cpu.setU32(STUB + 0x48, 0);
  cpu.call(STUB + 0x3c, [0, n]);
  return (cpu.reg[2]! + cpu.reg[1]! + n * 0x22b0) >>> 0;
}

test("FUComplete's bundled board counts 38 + 6, and quest 38 + k is the blob's quest k", () => {
  const b = eventsBlob(FUC_LAYOUT, STUB);
  writeStub(b.cpu);
  const quest = questFile(60100, 2500);
  const second = questFile(60200, 900, 0x44);
  fetchAll(
    b,
    new Map([
      [60100, { version: 1, data: quest }],
      [60200, { version: 2, data: second }],
    ]),
  );
  assert.deepEqual(stubWords(b.cpu).slice(2), [0x2a62002c, 0x2a22002c], "both loops count to 44");
  assert.equal(b.cpu.u32(STUB + 0x40), 0, "the branch's second word is a nop");
  assert.ok(b.flushes() > 0, "the caches are flushed after the code changes");
  // FUComplete's own 38 are where they were.
  for (const n of [0, 5, 37]) assert.equal(questAddress(b, n), BUNDLED_ARRAY + n * 0x22b0);
  assert.deepEqual(b.cpu.bytes(questAddress(b, 38), 2500), quest);
  assert.deepEqual(b.cpu.bytes(questAddress(b, 39), 900), second);
  // The rest are empty: the lobby skips a quest whose first word is 0.
  for (const n of [40, 43]) assert.equal(b.cpu.u32(questAddress(b, n)), 0);
});

test("FUComplete's board still works once a save is loaded again, which wipes the blob but not the stub", () => {
  const first = eventsBlob(FUC_LAYOUT, STUB);
  writeStub(first.cpu);
  first.frames(1);
  const changed = first.cpu.bytes(STUB, 0xc8);
  // PPSSPP before 2.0 puts a word of its own where a block it compiled starts: those branched to.
  const everyMix = Array.from({ length: 8 }, (_, mix) =>
    [0x3c, 0x84, 0xbc].filter((_, k) => mix & (1 << k)),
  );
  for (const compiled of everyMix) {
    // The same blob read in anew, its statics zero, under the stub it left.
    const again = eventsBlob(FUC_LAYOUT, STUB);
    again.cpu.write(STUB, changed);
    for (const at of compiled) again.cpu.setU32(STUB + at, 0x68000123);
    again.frames(1);
    assert.deepEqual(again.cpu.bytes(STUB, 0xc8), changed, "the stub is as it was");
    const flushes = again.flushes();
    assert.ok(flushes > 0);
    again.frames(5);
    assert.equal(again.flushes(), flushes, "written once, not every frame");
    const quest = questFile(60100, 2500);
    fetchAll(again, new Map([[60100, { version: 1, data: quest }]]));
    for (const n of [0, 37]) assert.equal(questAddress(again, n), BUNDLED_ARRAY + n * 0x22b0);
    assert.deepEqual(again.cpu.bytes(questAddress(again, 38), 2500), quest);
  }
});

test("on FUComplete's board a quest shows only whole, and changes only as the save is read again", () => {
  const b = eventsBlob(FUC_LAYOUT, STUB);
  writeStub(b.cpu);
  const quest = questFile(60100, 2500);
  b.frames(1);
  b.receive(list([{ id: 60100, size: 2500, version: 1 }]));
  b.frames(2);
  b.receive(part(60100, 0, 1, quest.subarray(0, PART_BYTES)));
  b.receive(part(60100, 1, 1, quest.subarray(PART_BYTES, 2 * PART_BYTES)));
  b.frames(1);
  const at = questAddress(b, 38);
  assert.equal(b.cpu.u32(at), 0, "two parts of three: still empty");
  b.receive(part(60100, 2, 1, quest.subarray(2 * PART_BYTES)));
  b.frames(1);
  assert.deepEqual(b.cpu.bytes(at, 2500), quest, "all three: the whole quest, at once");
  // A new version, whole, waits for the board to be read again: never half of each.
  const second = questFile(60100, 2000, 0x55);
  b.receive(list([{ id: 60100, size: 2000, version: 2 }]));
  for (let k = 0; k < 6; k++) {
    const since = b.sent.length;
    b.frames(2);
    b.serve(new Map([[60100, { version: 2, data: second }]]), since);
  }
  assert.deepEqual(b.cpu.bytes(at, 2500), quest, "the old version, untouched");
  b.load();
  assert.deepEqual(b.cpu.bytes(at, 2000), second, "the new one as the save is read");
  assert.deepEqual(b.cpu.bytes(at + 2000, 500), Buffer.alloc(500), "the old one's tail cleared");
  // No longer listed: there until the save is read again.
  b.receive(list([]));
  b.frames(1);
  assert.deepEqual(b.cpu.bytes(at, 2000), second);
  b.load();
  assert.equal(b.cpu.u32(at), 0, "then empty");
});

test("FUComplete's stub is left alone unless it's the one this knows, and on other discs", () => {
  // Another count: another FUComplete.
  const other = eventsBlob(FUC_LAYOUT, STUB);
  writeStub(other.cpu, 0x27);
  const before = stubWords(other.cpu);
  other.frames(5);
  assert.deepEqual(stubWords(other.cpu), before);
  // Not loaded yet: the stub's room still empty, then filled; changed once it's there.
  const late = eventsBlob(FUC_LAYOUT, STUB);
  late.cpu.write(STUB, Buffer.alloc(0xc8));
  late.frames(5);
  assert.deepEqual(stubWords(late.cpu), [0, 0, 0, 0]);
  writeStub(late.cpu);
  late.frames(1);
  assert.deepEqual(stubWords(late.cpu).slice(2), [0x2a62002c, 0x2a22002c]);
  // Changed already: left as it is, and the caches flushed only the once.
  const flushes = late.flushes();
  late.frames(5);
  assert.equal(late.flushes(), flushes);
  // Each word checked on its own: one of the four off and nothing changes.
  for (const at of [0x3c, 0x40, 0x84, 0xbc]) {
    const b = eventsBlob(FUC_LAYOUT, STUB);
    writeStub(b.cpu);
    b.cpu.setU32(STUB + at, (b.cpu.u32(STUB + at) ^ 1) >>> 0);
    const words = stubWords(b.cpu);
    b.frames(2);
    assert.deepEqual(stubWords(b.cpu), words, `word +0x${at.toString(16)} off`);
  }
  // Nor is one that's only partly as the blob leaves it (another jump would be an older Whetstone's).
  for (const [at, word] of [
    [0x3c, 0x3c0208cd],
    [0x40, 0x34013ec0],
    [0x84, 0x2a620026],
    [0xbc, 0x2a220026],
  ] as const) {
    const b = eventsBlob(FUC_LAYOUT, STUB);
    b.cpu.write(STUB, late.cpu.bytes(STUB, 0xc8));
    b.cpu.setU32(STUB + at, word);
    const words = stubWords(b.cpu);
    b.frames(2);
    assert.deepEqual(stubWords(b.cpu), words, `changed, but for word +0x${at.toString(16)}`);
    assert.equal(b.flushes(), 0);
  }
  // On other discs the extern is 0: those addresses are the game's, untouched.
  const eu = eventsBlob();
  writeStub(eu.cpu);
  eu.frames(5);
  assert.deepEqual(stubWords(eu.cpu), [0x3c0208cd, 0x34013ec0, 0x2a620026, 0x2a220026]);
  assert.equal(eu.flushes(), 0);
});
