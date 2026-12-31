import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FileSource } from "mhfu-extract/src/container/source.js";
import {
  HEADER,
  TOWN_FILE_ALIGN,
  TOWN_HEADER,
  TOWN_HEADER_BYTES,
  TOWN_MAGIC,
  TownRoomError,
  decodeObjects,
  hasTownSections,
  linkBlob,
  type TownBank,
} from "../src/blob/link.js";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import {
  BLOB_ISO_PATH,
  REASON,
  addCodeLoader,
  LoaderRoomError,
} from "../src/patches/code-loader.js";
import { jalTo } from "../src/patches/mips.js";
import {
  FINISH_SIGNATURE,
  READY_WORDS,
  TOWN_GUARDED,
  TOWN_OBJECTS,
  findTownSites,
  townRoom,
} from "../src/patches/town-bank.js";
import { smithyFillObjects } from "../src/patches/smithy-fill.js";
import { BLOB, SAVE, VADDR, bootBlob, elfWith, overlayWith, runtimeObjects } from "./game.js";
import { AT, CALL, IO, READY, REGION, ROOM, bootGhosts } from "./ghosts-boot.js";
import { realDisc, type Region } from "./real-discs.js";
import { saved } from "./save-data.js";
import { syntheticGame } from "./synthetic-game.js";
import { TOWN_CODE_TEST_OBJECTS } from "./town-code-test-object.js";
import { TOWN_TEST_OBJECTS } from "./town-test-object.js";

/** EU's: overlay region 1, where lobby_task ends, and game_sub's base. */
const GAME_SUB = 0x09c19000;
const OTHER = 0x0890e100; // another game function hook 8 takes
const ICACHE = 0x0890e200; // sceKernelIcacheInvalidateAll
const TABLE = Buffer.from([9, 1, 2, 3, 40, 5, 6, 7]);
const TOWN = { at: AT, room: ROOM, tables: { rf_test_table: TABLE } } satisfies TownBank;
const TOUCH_BASE = 9 + 40 + 7; // the table's first byte, the byte rf_test_ref points at, rf_test_resident

const townObjects = () => decodeObjects(TOWN_TEST_OBJECTS);
const linkTown = (town?: TownBank, objects = townObjects()) =>
  linkBlob([...runtimeObjects(), ...objects], BLOB, {}, Infinity, {}, town);

// The linker.

test("linkBlob puts the town sections and tables in the bank, the rest in the image", () => {
  const blob = linkTown(TOWN);
  const town = blob.town!;
  const at = (name: string) => blob.symbols.get(name)!;
  assert.equal(town.at, AT);
  assert.equal(at("rf_test_table"), AT + TOWN_HEADER_BYTES, "the tables first");
  assert.ok(at("rf_test_ref") >= AT + TOWN_HEADER_BYTES + TABLE.length, "then data with bytes");
  assert.ok(at("rf_test_ref") + 4 <= AT + town.stored.length, "which is stored");
  for (const name of ["rf_test_counts", "rf_test_scratch"]) {
    assert.ok(at(name) >= AT + town.stored.length, `${name} is past the stored part`);
    assert.ok(at(name) < AT + town.bytes, `${name} is in the bank`);
  }
  assert.ok(at("rf_test_scratch") + 1000 <= AT + town.bytes);
  const inImage = at("rf_test_resident") - BLOB;
  assert.ok(inImage >= 0 && inImage < blob.image.length, "plain data stays in the image");
  assert.ok(at("rf_test_touch") < BLOB + blob.image.length, "code stays in the image");

  // The bank's header, and its data relocated in the stored part.
  const s = town.stored;
  assert.equal(s.readUInt32LE(TOWN_HEADER.magic), TOWN_MAGIC);
  assert.equal(s.readUInt32LE(TOWN_HEADER.build), blob.build);
  assert.equal(s.readUInt32LE(TOWN_HEADER.stored), s.length);
  assert.equal(s.readUInt32LE(TOWN_HEADER.bytes), town.bytes);
  assert.deepEqual(s.subarray(TOWN_HEADER_BYTES, TOWN_HEADER_BYTES + TABLE.length), TABLE);
  assert.equal(s.readUInt32LE(at("rf_test_ref") - AT), at("rf_test_table") + 4);
  assert.equal(blob.image.readUInt32LE(HEADER.build), blob.build);

  // The image is padded to the file's alignment, and the bank's bytes follow it in the file.
  assert.equal(blob.image.length % TOWN_FILE_ALIGN, 0);
  assert.equal(town.offset, blob.image.length);
  assert.deepEqual(blob.file, Buffer.concat([blob.image, s]));
  assert.equal(at("rf_town_at"), AT);
  assert.equal(at("rf_town_stored"), s.length);
  assert.equal(at("rf_town_bytes"), town.bytes);
  assert.equal(at("rf_town_file"), blob.image.length);
});

test("the build id covers the bank: a different table is a different build", () => {
  const a = linkTown(TOWN);
  const b = linkTown({
    ...TOWN,
    tables: { rf_test_table: Buffer.from([8, 1, 2, 3, 40, 5, 6, 7]) },
  });
  assert.deepEqual(a.image.subarray(HEADER.build + 4), b.image.subarray(HEADER.build + 4));
  assert.notEqual(a.build, b.build);
});

test("without a bank, the town sections and tables are linked in the image as before", () => {
  const blob = linkBlob([...runtimeObjects(), ...townObjects()], BLOB, {}, Infinity, {
    rf_test_table: TABLE,
  });
  assert.equal(blob.town, undefined);
  assert.deepEqual(blob.file, blob.image);
  for (const name of ["rf_test_table", "rf_test_ref", "rf_test_counts", "rf_test_scratch"]) {
    const o = blob.symbols.get(name)! - BLOB;
    assert.ok(o >= 0 && o < blob.image.length, name);
  }
  assert.equal(blob.symbols.get("rf_town_bytes"), undefined);
});

test("a bank with nothing to go in it isn't made", () => {
  const plain = linkBlob(runtimeObjects(), BLOB, {}, Infinity, {});
  const empty = linkBlob(runtimeObjects(), BLOB, {}, Infinity, {}, { at: AT, room: ROOM });
  assert.equal(empty.town, undefined);
  assert.deepEqual(empty.image, plain.image, "nor the image padded");
});

test("a bank of tables only is made", () => {
  const blob = linkBlob(runtimeObjects(), BLOB, {}, Infinity, {}, TOWN);
  assert.equal(blob.town!.bytes, TOWN_HEADER_BYTES + TABLE.length);
  assert.equal(blob.symbols.get("rf_test_table"), AT + TOWN_HEADER_BYTES);
});

test("a table built from its address is built at its place in the bank", () => {
  const seen: number[] = [];
  const blob = linkTown({
    ...TOWN,
    tables: { rf_test_table: (at) => (seen.push(at), TABLE) },
  });
  assert.deepEqual(seen, [blob.symbols.get("rf_test_table")]);
});

test("a bank past its room throws TownRoomError; one that just fits doesn't", () => {
  const bytes = linkTown(TOWN).town!.bytes;
  assert.throws(
    () => linkTown({ ...TOWN, room: bytes - 1 }),
    (e) => e instanceof TownRoomError && /is \d+ bytes, room for \d+/.test(e.message),
  );
  assert.equal(linkTown({ ...TOWN, room: bytes }).town!.bytes, bytes);
});

test("hasTownSections finds the objects with bank sections, or that go in it whole", () => {
  assert.equal(hasTownSections(townObjects()), true);
  assert.equal(hasTownSections(codeObjects()), false);
  assert.equal(hasTownSections(codeObjects(), CODE_TOWN.objects), true);
  assert.equal(hasTownSections(runtimeObjects()), false);
});

// The blob reads the bank.

const LOBBY = Buffer.from("lobby_task.ovl\0\0");
const GAME = Buffer.from("game_task.ovl\0\0\0");
const ROUNDS = 300; // TOWN_RETRY: pads between tries

/** The blob with a bank, on a CPU whose disc has its file (`file` changes what's read). */
function bankRig(
  options: {
    objects?: ReturnType<typeof townObjects>;
    bank?: boolean;
    town?: TownBank;
    externs?: Record<string, number>;
  } = {},
) {
  const g = bootBlob({
    objects: options.objects ?? townObjects(),
    externs: {
      ...IO,
      sceKernelIcacheInvalidateAll: ICACHE,
      rf_town_region: REGION,
      rf_overlay_ready: READY,
      ...options.externs,
    },
    ...(options.bank === false ? { data: TOWN.tables } : { town: options.town ?? TOWN }),
    hooks: {
      calls: [
        { call: CALL, target: READY },
        { call: CALL + 0x100, target: OTHER },
      ],
    },
  });
  const { cpu, arg, blob } = g;
  const disc = {
    file: Buffer.from(blob.file),
    open: 0 as number,
    short: 0,
    reads: 0,
    seeks: [] as number[],
  };
  cpu.native.set(IO.sceIoOpen, (c) => (c.string(arg(0)) === "disc0:/WHTSTN.BIN" ? disc.open : -1));
  cpu.native.set(IO.rf_town_lseek, () => (disc.seeks.push(arg(2)), 0));
  cpu.native.set(IO.sceIoRead, (c) => {
    disc.reads++;
    const from = disc.seeks.at(-1) ?? 0;
    const n = Math.max(0, Math.min(arg(2), disc.file.length - from) - disc.short);
    c.write(arg(1), disc.file.subarray(from, from + n));
    return n;
  });
  cpu.native.set(IO.sceIoClose, () => 0);
  cpu.native.set(IO.sceKernelDcacheWritebackAll, () => 0);
  cpu.native.set(ICACHE, () => 0);
  cpu.native.set(READY, () => 0);
  cpu.native.set(OTHER, () => 0);
  const hooks = g.hooks!;
  const name = (n: Buffer) => cpu.write(REGION + 0x20, n);
  return {
    ...g,
    disc,
    name,
    /** The game's ready(base, size) after an overlay load at `base`, through hook 8. */
    ready: (base = REGION) => cpu.call(hooks.calls[0]!, [base, 0x1000]),
    /** Hook 8's other call. */
    other: () => cpu.call(hooks.calls[1]!, [REGION, 0x1000]),
    /** `n` frames' pad hook. */
    pads: (n: number) => {
      for (let k = 0; k < n; k++) g.hook(2, 0x08b00000);
    },
    touch: (v: number) => cpu.call(g.symbol("rf_test_touch"), [v]) >>> 0,
    readyNow: () => cpu.call(g.symbol("rf_town_ready")) >>> 0,
    bankBytes: () => cpu.bytes(AT, blob.town?.bytes ?? 0),
    calledReady: () => cpu.calls.filter((c) => c.address === READY).length,
  };
}

/** The town arrived: its name in place and the game's ready() called. */
function arrived(r: ReturnType<typeof bankRig>) {
  r.name(LOBBY);
  r.ready();
}

test("the bank is read after lobby_task's ready(), from after the image, and the town code runs", () => {
  const r = bankRig();
  r.init();
  assert.equal(r.readyNow(), 0, "not before the town loads");
  assert.equal(r.touch(5), 0, "the town code leaves the bank alone");
  r.cpu.fill(AT, r.blob.town!.bytes, 0xcc);
  arrived(r);
  assert.equal(r.calledReady(), 1, "the game's ready() ran");
  assert.equal(r.disc.reads, 1);
  assert.deepEqual(r.disc.seeks, [r.blob.image.length]);
  assert.equal(r.readyNow(), 1);
  const bank = r.bankBytes();
  const stored = r.blob.town!.stored;
  assert.deepEqual(bank.subarray(0, stored.length), stored);
  assert.ok(
    bank.subarray(stored.length).every((b) => b === 0),
    "the zeroed part is zeroed",
  );
  assert.equal(r.touch(5), 5 + TOUCH_BASE);
  assert.equal(r.touch(1), 6 + TOUCH_BASE);
  const order = r.cpu.calls.map((c) => c.address);
  const writeback = order.lastIndexOf(IO.sceKernelDcacheWritebackAll);
  const read = order.lastIndexOf(IO.sceIoRead);
  assert.ok(writeback > read, "the cache is written back after the read");
  assert.ok(order.lastIndexOf(ICACHE) > writeback, "then stale code is dropped");
});

test("another overlay's name at the region: nothing is read", () => {
  const r = bankRig();
  r.init();
  r.name(GAME);
  r.ready();
  assert.equal(r.calledReady(), 1);
  assert.equal(r.disc.reads, 0);
  assert.equal(r.readyNow(), 0);
  r.pads(ROUNDS * 2);
  assert.equal(r.disc.reads, 0, "nor tried again");
});

// Features whole in the bank (TOWN_OBJECTS): test/town-code.c, with town-code-resident.c outside.

const codeObjects = () => decodeObjects(TOWN_CODE_TEST_OBJECTS);
const CODE_TOWN = {
  at: AT,
  room: ROOM,
  objects: new Set(["town-code.o"]),
  guarded: { "town-code-resident.o": ["rf_test_town_fn"] },
} satisfies TownBank;

/** `bankRig` with the town feature, and what its callbacks noted since the last look. */
function codeRig() {
  const r = bankRig({ objects: codeObjects(), town: CODE_TOWN });
  const word = (name: string) => r.cpu.u32(r.symbol(name));
  const ran = (go: () => void) => {
    r.cpu.setU32(r.symbol("rf_test_noted"), 0);
    go();
    return Array.from({ length: word("rf_test_noted") }, (_, k) =>
      r.cpu.u32(r.symbol("rf_test_notes") + k * 4),
    );
  };
  return { ...r, word, ran, ask: () => r.cpu.call(r.symbol("rf_test_ask")) >>> 0 };
}

test("a town feature is linked whole in the bank, but what's marked RF_RESIDENT", () => {
  const { blob } = codeRig();
  const inBank = (name: string) => {
    const at = blob.symbols.get(name)!;
    return at >= AT && at < AT + blob.town!.bytes;
  };
  const stored = ["rf_improve_pips_init", "rf_test_town_fn", "rf_test_town_answer"];
  for (const name of stored) {
    assert.ok(inBank(name), name);
    assert.ok(blob.symbols.get(name)! < AT + blob.town!.stored.length, `${name} is in the file`);
  }
  assert.ok(inBank("rf_test_town_calls"));
  for (const name of ["rf_test_town_inits", "rf_test_note", "rf_camera_init"]) {
    assert.ok(!inBank(name), name);
  }
});

test("its callbacks run in their inits' order among the rest, only while the town is there", () => {
  const r = codeRig();
  assert.deepEqual(
    r.ran(() => r.init()),
    [],
  );
  assert.equal(r.word("rf_test_town_inits"), 0, "nothing of it runs before the town loads");
  assert.deepEqual(r.ran(r.other), [1, 3]);
  assert.equal(r.ask(), 0);

  r.cpu.fill(AT, r.blob.town!.bytes, 0xcc);
  arrived(r);
  assert.equal(r.word("rf_test_town_inits"), 1);
  assert.deepEqual(r.ran(r.other), [1, 2, 3, 4]);
  assert.deepEqual(
    r.ran(() => r.pads(1)),
    [11, 12],
  );
  assert.deepEqual(
    r.ran(() => r.hook(0, 0)),
    [],
    "a quest's frame isn't the town's to take",
  );
  assert.equal(r.ask(), 42);

  // Off on a quest: its code isn't there to run.
  r.name(GAME);
  r.cpu.fill(AT, r.blob.town!.bytes, 0xcc);
  assert.deepEqual(r.ran(r.other), [1, 3]);
  assert.deepEqual(
    r.ran(() => r.pads(1)),
    [11],
  );
  assert.equal(r.ask(), 0);
});

test("back in town it starts afresh, its callbacks once each and its RF_RESIDENT kept", () => {
  const r = codeRig();
  r.init();
  arrived(r);
  r.other();
  r.other();
  const calls = r.word("rf_test_town_calls");
  r.name(GAME);
  r.pads(1);
  arrived(r);
  assert.equal(r.word("rf_test_town_inits"), 2);
  assert.ok(r.word("rf_test_town_calls") < calls, "its own data is as the file has it");
  assert.deepEqual(r.ran(r.other), [1, 2, 3, 4]);
});

test("a town already there as the save loads: its features start after the rest", () => {
  const r = codeRig();
  r.name(LOBBY);
  r.init();
  assert.equal(r.word("rf_test_town_inits"), 1);
  assert.deepEqual(r.ran(r.other), [1, 2, 3, 4]);
});

test("an overlay loaded over the town under a callback: no town code runs after it", () => {
  const r = codeRig();
  r.init();
  arrived(r);
  r.cpu.setU32(r.symbol("rf_test_leave"), 1);
  assert.deepEqual(r.ran(r.other), [1, 3]);
});

test("a read that failed: the town's features are off until one doesn't", () => {
  const r = codeRig();
  r.init();
  r.disc.open = -1;
  arrived(r);
  assert.deepEqual(r.ran(r.other), [1, 3]);
  r.disc.open = 0;
  r.pads(ROUNDS);
  assert.deepEqual(r.ran(r.other), [1, 2, 3, 4]);
});

test("without a bank a town feature runs as any other", () => {
  const g = bootBlob({
    objects: codeObjects(),
    externs: { rf_town_region: REGION },
    hooks: { calls: [{ call: CALL, target: OTHER }] },
  });
  g.cpu.native.set(OTHER, () => 0);
  g.init();
  g.cpu.call(g.hooks!.calls[0]!, [0]);
  const at = (k: number) => g.cpu.u32(g.symbol("rf_test_notes") + k * 4);
  assert.deepEqual([0, 1, 2, 3].map(at), [1, 2, 3, 4]);
});

test("hook 8 asks the smithy's counts, in the bank, only while the town is there", () => {
  const SLOTS = OTHER + 0x40;
  const NONE = OTHER + 0x80;
  const r = bankRig({
    objects: smithyFillObjects(),
    town: { at: AT, room: ROOM, objects: TOWN_OBJECTS, guarded: TOWN_GUARDED },
    externs: {
      rf_fill_weapons: OTHER,
      rf_fill_armor: NONE,
      rf_fill_decorations: NONE,
      rf_fill_box_count: NONE + 4,
      rf_fill_box_room: NONE + 8,
      rf_fill_box_slots: SLOTS,
      rf_fill_items: NONE + 0x100,
    },
  });
  r.cpu.native.set(SLOTS, () => 1000);
  const called = (at: number) => r.cpu.calls.filter((c) => c.address === at).length;
  r.init();
  r.other();
  assert.deepEqual([called(OTHER), called(SLOTS)], [1, 0], "before the bank is read");
  arrived(r);
  r.other();
  assert.deepEqual([called(OTHER), called(SLOTS)], [2, 1], "in town the box is counted");
  r.name(GAME);
  r.cpu.fill(AT, r.blob.town!.bytes, 0xff);
  r.other();
  assert.deepEqual([called(OTHER), called(SLOTS)], [3, 1], "a quest's overlay over the bank");
});

test("the linker refuses a reference into the bank that isn't guarded, and a hook there", () => {
  assert.throws(
    () => linkTown({ ...CODE_TOWN, guarded: {} }, codeObjects()),
    /town-code-resident\.o refers to rf_test_town_fn in the town bank/,
  );
  assert.throws(
    () => linkTown({ ...CODE_TOWN, objects: new Set(["runtime.o"]) }, codeObjects()),
    /rf_\w+ is in the town bank/,
  );
  // The other way about, the town's code may call what's always there.
  assert.ok(linkTown(CODE_TOWN, codeObjects()).town);
});

test("the town's features are the blob's own objects, and take only the hooks the town has", () => {
  const blob = new URL("../blob/", import.meta.url);
  const read = (file: string) => readFileSync(new URL(file, blob), "utf8");
  const room = Number(/#define PER_TOWN (\d+)/.exec(read("runtime.c"))![1]);
  const counts = new Map<string, number>();
  for (const object of TOWN_OBJECTS) {
    const source = read(object.replace(/\.o$/, ".c"));
    for (const [, hook] of source.matchAll(/rf_on\((RF_HOOK_\w+)/g)) {
      assert.ok(["RF_HOOK_MENU", "RF_HOOK_PAD"].includes(hook!), `${object}: ${hook}`);
      counts.set(hook!, (counts.get(hook!) ?? 0) + 1);
    }
    // The runtime runs their inits; another way of registering isn't seen again.
    assert.doesNotMatch(source, /rf_on_hit_|rf_add_setting/, object);
  }
  // rf_on drops a callback past the room without a word.
  for (const [hook, count] of counts) assert.ok(count <= room, `${hook}: ${count} of ${room}`);
});

test("ready() for another region leaves the bank as it was", () => {
  const r = bankRig();
  r.init();
  arrived(r);
  r.ready(GAME_SUB);
  assert.equal(r.calledReady(), 2);
  assert.equal(r.disc.reads, 1);
  assert.equal(r.readyNow(), 1);
});

test("hook 8's other calls aren't the bank's", () => {
  const r = bankRig();
  r.init();
  r.name(LOBBY);
  r.other();
  assert.equal(r.cpu.calls.filter((c) => c.address === OTHER).length, 1, "the game's call ran");
  assert.equal(r.disc.reads, 0);
  assert.equal(r.readyNow(), 0);
});

test("a failed open is tried again after 300 frames, while the town is there", () => {
  const r = bankRig();
  r.init();
  r.disc.open = -1;
  arrived(r);
  assert.equal(r.readyNow(), 0);
  r.pads(ROUNDS - 1);
  assert.equal(r.cpu.calls.filter((c) => c.address === IO.sceIoOpen).length, 1, "not yet");
  r.disc.open = 3;
  r.pads(1);
  assert.equal(r.disc.reads, 1);
  assert.equal(r.readyNow(), 1);
  r.pads(ROUNDS * 2);
  assert.equal(r.disc.reads, 1, "a bank that's there isn't read again");
});

test("a short read gives up after three tries", () => {
  const r = bankRig();
  r.init();
  r.disc.short = 4;
  arrived(r);
  r.pads(ROUNDS * 5);
  assert.equal(r.disc.reads, 3);
  assert.equal(r.readyNow(), 0);
  assert.equal(r.touch(5), 0);
});

test("a bank from another build, or without its magic, isn't taken", () => {
  for (const [why, field] of [
    ["build", TOWN_HEADER.build],
    ["magic", TOWN_HEADER.magic],
  ] as const) {
    const r = bankRig();
    r.init();
    const o = r.blob.town!.offset + field;
    r.disc.file.writeUInt32LE((r.disc.file.readUInt32LE(o) ^ 1) >>> 0, o);
    arrived(r);
    assert.equal(r.readyNow(), 0, why);
    assert.equal(r.touch(5), 0, why);
  }
});

test("ready goes false once the name changes, and stays so until the next ready()", () => {
  const r = bankRig();
  r.init();
  arrived(r);
  assert.equal(r.readyNow(), 1);
  r.name(GAME);
  assert.equal(r.readyNow(), 0);
  r.name(LOBBY); // streamed back in, its ready() still to come: the bank is overwritten
  assert.equal(r.readyNow(), 0);
  r.pads(ROUNDS * 2);
  assert.equal(r.disc.reads, 1, "the pad hook doesn't read it either");
  r.ready();
  assert.equal(r.readyNow(), 1);
});

test("the pad hook sees the name go too", () => {
  const r = bankRig();
  r.init();
  arrived(r);
  r.name(GAME);
  r.pads(1);
  r.name(LOBBY);
  assert.equal(r.readyNow(), 0);
});

test("after a quest the bank is read in anew: stored bytes back, zeroed part zeroed", () => {
  const r = bankRig();
  r.init();
  arrived(r);
  r.touch(5);
  r.name(GAME);
  r.cpu.fill(AT, r.blob.town!.bytes, 0x5a); // the quest's overlay over it
  r.ready();
  assert.equal(r.readyNow(), 0);
  assert.equal(r.touch(5), 0);
  arrived(r);
  assert.equal(r.disc.reads, 2);
  assert.equal(r.touch(5), 5 + TOUCH_BASE, "the count starts again at 0");
});

test("rf_init reads the bank when the town is already there", () => {
  const r = bankRig();
  r.name(LOBBY);
  r.init(REASON.saveLoaded);
  assert.equal(r.disc.reads, 1);
  assert.equal(r.readyNow(), 1);
});

test("rf_init at boot reads nothing, and the hooks leave the bank alone until a save loads", () => {
  const r = bankRig();
  r.name(LOBBY);
  r.init(REASON.boot);
  r.ready();
  r.pads(ROUNDS * 2);
  assert.equal(r.calledReady(), 1, "the game's ready() still runs");
  assert.equal(r.disc.reads, 0);
});

test("without a bank, the town code always runs and nothing is read", () => {
  const r = bankRig({ bank: false });
  r.init();
  assert.equal(r.readyNow(), 1);
  assert.equal(r.touch(5), 5 + TOUCH_BASE);
  arrived(r);
  r.pads(ROUNDS * 2);
  assert.equal(r.calledReady(), 1);
  assert.equal(r.disc.reads, 0);
});

// The village ghosts mind the bank.

const ADD_SETTING = 0x08b0f000;
const UNIT_SLOT = 0x1e4;
const SAVED = saved("village_hunters");

/** Game memory the ghosts read. */
const G = {
  table: 0x08c00000,
  units: 0x08ca0000,
  own: 0x08ca1000,
  net: 0x08ca2000,
  queue: 0x08ca3000,
  list: 0x08ca4000,
  arena: 0x09000000,
  ext: 0x08b10000,
};
const OWN_STAGE = 0x8b;

/** The load arena as the game sets it up: its header, one block of 32 bytes and the rest free, ending at `end`. */
const HEAP = {
  global: 0x08cb0000,
  at: 0x08e0ffd0,
  first: 0x08e10000,
  end: 0x09010000,
  bytes: 0x200000,
};
const ROOM_AT = HEAP.first + 0x14;
const ALL_ROOM = (HEAP.bytes - 0x20) / 16;
const HEADROOM = 0x60000;
function setUpHeap(cpu: { setU32(at: number, value: number): void }) {
  cpu.setU32(HEAP.global, HEAP.at);
  cpu.setU32(HEAP.at, HEAP.bytes);
  cpu.setU32(HEAP.at + 4, HEAP.first);
  cpu.setU32(HEAP.at + 0x10, HEAP.first); // the first with room
  cpu.setU32(HEAP.first + 0xc, HEAP.at + 8);
  cpu.setU32(HEAP.first + 0x10, 2);
  cpu.setU32(ROOM_AT, ALL_ROOM);
}
const HEAP_CALL = { call: 0x088986f0, target: 0x08859b44 };

/** The ghosts booted with the bank's file served and an arena to give; `arrive` loads the town. */
/** The Wardrobe's dyes are on the disc: a piece in each dye is one of its own. */
const DYE_PALETTE = 0x08800f00;

function bankedGhosts(more: Record<string, number> = {}) {
  const externs: Record<string, number> = {
    ...more,
    rf_net_online: 0x10,
    rf_ghost_heap: HEAP.global,
    rf_ghost_heap_alloc: HEAP_CALL.target,
  };
  const g = bootGhosts(externs, G.ext, [HEAP_CALL]);
  const { cpu, blob } = g;
  setUpHeap(cpu);
  cpu.native.set(READY, () => 0);
  cpu.native.set(IO.sceIoOpen, (c) => (c.string(g.arg(0)).startsWith("disc0:") ? 3 : -1));
  cpu.native.set(IO.rf_town_lseek, () => 0);
  cpu.native.set(IO.sceIoRead, (c) => {
    const n = g.arg(2);
    c.write(g.arg(1), blob.file.subarray(blob.town!.offset, blob.town!.offset + n));
    return n;
  });
  for (const at of [IO.sceIoClose, IO.sceKernelDcacheWritebackAll]) cpu.native.set(at, () => 0);
  const arrive = () => {
    cpu.write(REGION + 0x20, LOBBY);
    cpu.call(g.hooks!.calls[0]!, [REGION, 0x1000]);
  };
  return { g, externs, arrive };
}

/** The village: the players table with the local hunter in it, its unit, the net offline, a free queue. */
function village(g: ReturnType<typeof bootGhosts>, externs: Record<string, number>) {
  const { cpu } = g;
  const ext = (name: string) => externs[name]!;
  cpu.setU32(ext("rf_ghost_players"), G.table);
  cpu.setU32(G.table + 0x6af14, 1);
  cpu.setU32(ext("rf_ghost_units"), G.units);
  cpu.setU32(G.units + 0xc, G.own);
  cpu.setU16(G.own + 0x29a, OWN_STAGE);
  cpu.setU32(ext("rf_net_state"), G.net);
  cpu.setU32(ext("rf_ghost_queue"), G.queue);
  cpu.setU32(ext("rf_ghost_list"), G.list);
  // The Village hunters row, once init has added it.
  const rows: number[] = [];
  cpu.native.set(ADD_SETTING, () => (rows.push(g.arg(0)), 0));
  return () => {
    const row = rows.find((at) => cpu.string(cpu.u32(at)) === "Village hunters")!;
    return {
      get: () => cpu.call(cpu.u32(row + 0x10), []),
      set: (choice: number) => cpu.call(cpu.u32(row + 0x14), [choice]),
      saved: () => cpu.u8(SAVED),
    };
  };
}

test("the village ghosts touch the bank only while it's ready", () => {
  const { g, externs, arrive } = bankedGhosts();
  const { cpu, blob, symbol } = g;
  const ext = (name: string) => externs[name]!;
  const draws: number[] = [];
  cpu.native.set(ext("rf_ghost_hunter_draw"), () => (draws.push(g.arg(0)), 0));

  village(g, externs);
  g.init();

  // A peer here, as a debugger writes one: active, in the same place, news every frame.
  const box = symbol("rf_ghost_box");
  const peer = box + 0x2c;
  cpu.setU8(peer + 4, 1);
  cpu.setU8(peer + 6, OWN_STAGE);
  const frames = (n: number) => {
    for (let k = 0; k < n; k++) {
      cpu.setU32(peer, cpu.u32(peer) + 1);
      g.hook(2, 0x08b00000);
    }
  };
  const bank = () => cpu.bytes(AT, blob.town!.bytes);
  const draw = () => cpu.call(cpu.u32(ext("rf_ghost_draw_slot")), [G.own]);
  const crowdAt = symbol("rf_ghost_crowd_at");

  // Not ready (the town's name isn't there): no templates, nothing in the bank, the game's draw only.
  cpu.fill(AT, blob.town!.bytes, 0xcc); // not 0, which the counts reset to
  const before = bank();
  frames(40);
  assert.equal(cpu.u32(G.queue), 0, "no template spawned");
  draw();
  assert.deepEqual(draws, [G.own]);
  assert.equal(cpu.u32(crowdAt), 0, "the crowd isn't drawn");
  assert.deepEqual(bank(), before, "the bank isn't touched");
  // Nor the equipment's: no arena, nothing resolved.
  cpu.call(symbol("rf_gear_frame"), [1, 0]);
  assert.equal(cpu.u32(ROOM_AT), ALL_ROOM);
  assert.equal(cpu.call(symbol("rf_gear_resolve"), [G.list, 0, 0, G.list + 0x100]), 0);

  // Ready: a template is queued, the looks made in the bank, the crowd drawn from it.
  arrive();
  const read = bank();
  frames(2);
  assert.equal(cpu.u32(G.queue), 1, "a template's spawn is queued");
  assert.notDeepEqual(bank(), read, "the looks are made, in the bank");
  draw();
  assert.equal(cpu.u32(crowdAt), G.list, "the crowd is drawn");
  cpu.call(symbol("rf_gear_frame"), [1, 0]);
  assert.equal(cpu.u32(ROOM_AT), ALL_ROOM - 0x180000 / 16, "the cache has the load arena's end");
  const set = G.list + 0x100;
  cpu.fill(set, 0x40, 0x5a);
  cpu.call(symbol("rf_gear_resolve"), [G.list + 0x200, 0, 0, set]);
  assert.notDeepEqual(cpu.bytes(set, 0x40), Buffer.alloc(0x40, 0x5a), "resolved");

  // The town goes between the pad and the draw: the draw leaves the bank alone, and so does the next frame.
  cpu.setU32(crowdAt, 0);
  cpu.write(REGION + 0x20, GAME);
  cpu.fill(AT, blob.town!.bytes, 0); // zeroed, as the bank's "made" flags read before a load
  const gone = bank();
  draws.length = 0;
  draw();
  assert.deepEqual(draws, [G.own]);
  assert.equal(cpu.u32(crowdAt), 0);
  cpu.fill(set, 0x40, 0x5a);
  assert.equal(cpu.call(symbol("rf_gear_resolve"), [G.list + 0x200, 0, 0, set]), 0);
  assert.deepEqual(cpu.bytes(set, 0x40), Buffer.alloc(0x40, 0x5a), "nothing resolved");
  cpu.setU16(G.own + 0x29a, 0x2e); // a new place too: forget() runs
  frames(40);
  assert.deepEqual(bank(), gone, "the bank isn't touched");
});

/** The village with ghosts to draw: `draw` gives the crowd's commands after the hunter's own. */
function crowdVillage(disc: number, choice: number, motions = new Map<number, Buffer>()) {
  const LISTS = 0x08d00000; // its two lists, clear of the rest
  const at = { template: 0x08c90000, model: 0x08c91000, camera: 0x08c93000, hunters: 0x08c94000 };
  const { g, externs, arrive } = bankedGhosts({
    rf_ghost_solid: disc,
    rf_add_setting: ADD_SETTING,
  });
  const { cpu, symbol } = g;
  const ext = (name: string) => externs[name]!;
  const setting = village(g, externs);
  const f32 = (to: number, value: number) => {
    const b = Buffer.alloc(4);
    b.writeFloatLE(value);
    cpu.write(to, b);
  };
  cpu.setU32(ext("rf_ghost_engine"), LISTS - 0x198);
  cpu.setU32(ext("rf_ghost_camera"), at.camera);
  const view = (k: number, value: number) => f32(at.camera + 0xbc0 + k * 4, value);
  for (let k = 0; k < 4; k++) view(k * 5, 1); // looks down -z
  cpu.setU32(at.template + 0x190, at.model);
  cpu.setU8(at.template + UNIT_SLOT, 1);
  // The hunters' class, whose motion(unit, id) has none: standing copies take the template's joints.
  cpu.setU32(G.own, at.hunters);
  cpu.setU32(at.hunters + 0x20, at.hunters + 0x100);
  // Its skeleton: a chain, each joint on the last.
  const skeleton = 0x08cb0000;
  cpu.setU32(G.own + 0x190, skeleton);
  for (let j = 0; j < 21; j++) {
    const joint = skeleton + j * 0x250;
    cpu.setU16(joint + 0x114, j < 9 ? 0 : 1);
    for (let k = 0; k < 3; k++) f32(joint + 0x120 + k * 4, 1); // its scale
    cpu.setU32(joint + 0x144, j ? joint - 0x250 : 0);
  }
  const loaded = new Map<number, number>();
  for (const [id, record] of motions) {
    const to = 0x08c98000 + loaded.size * 0x100;
    assert.ok(record.length <= 0x100);
    cpu.write(to, record);
    loaded.set(id, to);
  }
  cpu.native.set(at.hunters + 0x100, () => loaded.get(g.arg(1)) ?? 0);
  // A hunter's draw: a light, its world matrix, its alpha test, material, and the texture switch that ends it.
  cpu.native.set(ext("rf_ghost_hunter_draw"), () => {
    const from = cpu.u32(ext("rf_ghost_list"));
    const words = [0x18000001, 0x3a000000, ...Array<number>(12).fill(0x3b000000)];
    words.push(FADING_TEST, 0x557f7f7f, 0x1e000001);
    words.forEach((word, k) => cpu.setU32(from + k * 4, word));
    cpu.setU32(ext("rf_ghost_list"), from + words.length * 4);
    return 0;
  });
  arrive();
  g.init(0, SAVE);
  // Each sex's indices drawn, near and far, as the disc's meshes have about.
  for (const sex of [0, 1]) {
    cpu.setU32(symbol("rf_ghost_meshes") + (sex * 9 + 2) * 4, 3500);
    cpu.setU32(symbol("rf_ghost_meshes") + (18 + sex * 5 + 1) * 4, 900);
  }
  cpu.setU8(SAVED, choice);
  const box = symbol("rf_ghost_box");
  const peers: number[] = [];
  const place = (k: number, x: number, z: number) => {
    const peer = box + 0x2c + k * 0x20;
    if (!peers.includes(peer)) peers.push(peer);
    cpu.setU8(peer + 4, 1);
    cpu.setU8(peer + 6, OWN_STAGE);
    cpu.setU8(peer + 7, 1); // idle
    f32(peer + 8, x);
    f32(peer + 16, z);
  };
  const frames = (n: number) => {
    for (let k = 0; k < n; k++) {
      for (const peer of peers) cpu.setU32(peer, cpu.u32(peer) + 1);
      g.hook(2, 0x08b00000);
    }
  };
  const drawUnit = (unit: number) => cpu.call(cpu.u32(ext("rf_ghost_draw_slot")), [unit]);
  let begun = false;
  const walkers: number[] = [];
  const draw = () => {
    if (!begun) {
      frames(25); // the idle template is queued
      cpu.setU32(G.queue, 0);
      cpu.setU32(G.units + 0xc + 4, at.template);
    }
    begun = true;
    frames(1);
    cpu.setU32(ext("rf_ghost_list"), LISTS);
    drawUnit(at.template);
    walkers.forEach(drawUnit);
    drawUnit(G.own);
    const from = cpu.u32(symbol("rf_ghost_crowd_at"));
    const to = cpu.u32(ext("rf_ghost_list"));
    return Array.from({ length: (to - from) / 4 }, (_, k) => cpu.u32(from + k * 4) >>> 0);
  };
  /** The walking template comes, and draws with the rest. */
  const walks = () => {
    const walker = at.template + 0x800;
    cpu.setU32(walker + 0x190, at.model);
    cpu.setU8(walker + UNIT_SLOT, 2);
    cpu.setU32(G.units + 0xc + 8, walker);
    walkers.push(walker);
  };
  const drawOwn = () => {
    cpu.setU32(ext("rf_ghost_list"), LISTS);
    drawUnit(G.own);
  };
  return {
    walks,
    drawOwn,
    g,
    place,
    frames,
    draw,
    view,
    setting,
    copies: () => cpu.u32(box + 0xcf8),
  };
}
/** The game's alpha tests for an opaque hunter and for one fading in, as the local hunter here is. */
const OPAQUE_TEST = 0xdbffc007;
const FADING_TEST = 0xdbff0006;
const [GHOSTS, NORMAL] = [1, 2];
/** The last value the commands give `c`. */
const lastOf = (words: number[], c: number) =>
  words.filter((w) => w >>> 24 === c).at(-1)! & 0xffffff;

test("Village hunters: ghosts are blended at half alpha, normal ones drawn as the game draws an opaque hunter", () => {
  for (const [disc, choice, normal] of [
    [GHOSTS, 0, false],
    [NORMAL, 0, true],
    [NORMAL, GHOSTS, false],
    [GHOSTS, NORMAL, true],
    [GHOSTS, 3, false], // no choice of the window's: the disc's
  ] as const) {
    const name = `disc ${disc}, saved ${choice}`;
    const v = crowdVillage(disc, choice);
    v.place(0, 0, -300);
    const words = v.draw();
    assert.equal(v.copies(), 1, "one copy is drawn");
    const mesh = words.findIndex((w) => w >>> 24 === 0x0a);
    assert.ok(mesh > 0, "the copy's mesh is called");
    const state = (list: number[]) =>
      [0x21, 0x22, 0x58, 0x18, 0x19, 0x1a].map((c) => lastOf(list, c));
    // Blending, the alpha test, the alpha, then lights 0 to 2.
    assert.deepEqual(
      state(words.slice(0, mesh)),
      normal ? [0, 1, 0xff, 1, 1, 1] : [1, 0, 0x80, 1, 0, 0],
      name,
    );
    if (normal) assert.equal(lastOf(words.slice(0, mesh), 0xdb), OPAQUE_TEST & 0xffffff, name);
    assert.equal(lastOf(words, 0xdb), FADING_TEST & 0xffffff, `${name}: the hunter's own is back`);
    assert.deepEqual(state(words), [0, 0, 0xff, 1, 1, 1], `${name}: left as the game's draw does`);

    const setting = v.setting();
    assert.equal(setting.get(), normal ? 1 : 0, name);
    setting.set(normal ? 0 : 1);
    assert.equal(setting.saved(), normal ? GHOSTS : NORMAL, name);
    setting.set(2);
    assert.equal(setting.saved(), normal ? GHOSTS : NORMAL, "a choice past the last is ignored");
  }
});

/**
 * A motion of 21 joints' `bones` for one part. The legs' joint 1 goes forward 10
 * a frame, as a walk's does, and joint 2 up from `mark` by 1 a frame, which
 * tells whose motion a pose is of, and when.
 */
function marked(bones: number, end: number, loop: number, mark?: number): Buffer {
  const line = (bit: number, from: number, slope: number) => {
    const b = Buffer.alloc(28);
    b.writeUInt16LE(1 << bit, 0);
    b.writeUInt32LE(2, 4);
    b.writeUInt32LE(28, 8);
    [0, end].forEach((frame, k) => {
      b.writeInt16LE((from + slope * frame) * 16, 12 + k * 8);
      b.writeUInt16LE(frame, 14 + k * 8);
      b.writeInt16LE(slope * 16, 16 + k * 8);
      b.writeInt16LE(slope * 16, 18 + k * 8);
    });
    return b;
  };
  const head = Buffer.alloc(0x14);
  head.writeUInt32LE(0x80000002, 0);
  head.writeUInt32LE(bones, 4);
  head.writeUInt32LE(1, 12);
  head.writeFloatLE(loop, 16);
  const records = Array.from({ length: bones }, (_, bone) => {
    const channels: Buffer[] = [];
    if (mark !== undefined && bone === 1) channels.push(line(8, 0, 10));
    if (mark !== undefined && bone === 2) channels.push(line(7, mark, 1));
    const own = Buffer.alloc(12);
    own.writeUInt32LE(channels.length, 4);
    own.writeUInt32LE(12 + channels.length * 28, 8);
    return Buffer.concat([own, ...channels]);
  });
  return Buffer.concat([head, ...records]);
}

test("men and women stand and walk in their own sex's motions, whatever the local hunter's is", () => {
  const [END, LOOP] = [80, 20];
  const motions = new Map<number, Buffer>();
  // A man's stance and walk, a woman's: marked 100, 200, 300 and 400.
  [1, 2, 63, 64].forEach((id, k) => {
    motions.set(id, marked(9, END, LOOP, (k + 1) * 100));
    motions.set(id + 100, marked(12, END, LOOP));
  });
  const v = crowdVillage(GHOSTS, 0, motions);
  const { cpu, symbol } = v.g;
  const peer = (k: number) => symbol("rf_ghost_box") + 0x2c + k * 0x20;
  /** Joint 2's place, [forward, up], in a pose: standing's a sex, then the walk's two. */
  const joint2 = (slot: number) => {
    const at = symbol("rf_gait_joints") + (slot * 21 + 2) * 48;
    return [44, 40].map((o) => Math.round(cpu.bytes(at + o, 4).readFloatLE(0) * 100) / 100);
  };
  v.place(0, -50, -300);
  v.place(1, 50, -300);
  cpu.setU8(peer(1) + 5, 1);
  // The local hunter is a man: his kind's template stands there, and isn't what's drawn.
  for (const frame of [20, 22, 24]) {
    v.draw();
    assert.equal(v.copies(), 2);
    assert.deepEqual(
      [joint2(0), joint2(1)],
      [
        [0, 100 + frame],
        [0, 300 + frame],
      ],
    );
  }
  v.frames(28); // 80 is the last
  v.draw();
  assert.deepEqual(
    [joint2(0), joint2(1)],
    [
      [0, 120],
      [0, 320],
    ],
    "round to the loop's first frame",
  );
  cpu.setU8(peer(0) + 4, 0);
  assert.equal(v.draw().length > 0 && v.copies(), 1);

  // Walking women: peer 2 in step, peer 1 15 frames (30 of the motion's) behind.
  v.walks();
  for (const k of [1, 2]) {
    v.place(k, k * 50, -300);
    cpu.setU8(peer(k) + 5, 1);
    cpu.setU8(peer(k) + 7, 2);
    cpu.setU32(peer(k) + 28, 0x40a00000); // 5 a frame
  }
  v.draw();
  assert.equal(v.copies(), 2);
  assert.deepEqual(joint2(2), [0, 420]);
  assert.deepEqual(joint2(3), [0, 452], "the end of the lap before");
  v.frames(19);
  v.draw();
  assert.deepEqual(
    [joint2(2), joint2(3)],
    [
      [0, 460],
      [0, 430],
    ],
  );
  v.frames(9);
  v.draw();
  assert.deepEqual(
    [joint2(2), joint2(3)],
    [
      [0, 480],
      [0, 450],
    ],
  );
});

test("one who comes while a menu is open is seen: standing doesn't wait for the template it keeps away", () => {
  const motions = new Map([
    [1, marked(9, 80, 20, 100)],
    [101, marked(12, 80, 20)],
  ]);
  for (const [has, copies] of [
    [motions, 1],
    [new Map<number, Buffer>(), 0],
  ] as const) {
    const v = crowdVillage(GHOSTS, 0, has);
    v.place(0, 0, -300);
    v.frames(25);
    v.drawOwn();
    assert.equal(v.copies(), copies, "without the motion it waits for the template");
  }
});

test("normal hunters: a full crowd's nearest keep all three lights, wherever the camera looks", () => {
  const v = crowdVillage(GHOSTS, NORMAL);
  /** Each copy drawn, by the tag of whose it is: whether it's in all three lights. */
  const lights = () => {
    const words = v.draw();
    const of = new Map<number, boolean>();
    words.forEach((w, k) => {
      if (w >>> 24 === 0x3a && words[k - 2]! >>> 24 === 0x1a)
        of.set(words[k - 1]!, words[k - 2] === 0x1a000001);
    });
    return of;
  };
  const lit = (of: Map<number, boolean>) => [...of].filter(([, on]) => on).map(([tag]) => tag);

  // Up to 16 here: all of them.
  const x = (k: number) => (k % 2 ? 1 : -1) * k * 2;
  const z = (k: number) => -300 - k * 10;
  for (let k = 0; k < 16; k++) v.place(k, x(k), z(k));
  assert.equal(lit(lights()).length, 16);

  for (let k = 16; k < 63; k++) v.place(k, x(k), z(k));
  v.frames(3);
  const all = lights();
  assert.equal(v.copies(), 63, "everyone is drawn");
  // The tags go up with the peers, placed nearest first.
  const tags = [...all.keys()].sort((a, b) => a - b);
  const nearest = lit(all).sort((a, b) => a - b);
  // 12 in armor and 51 far take 97,500 of 110,000 indices: room for 7 sets' lights, 2 of them kept ones.
  assert.equal(nearest.length, 7);
  assert.deepEqual(nearest, tags.slice(0, nearest.length));

  // The camera moves over: some go out of view, and the rest are lit as they were.
  v.view(12, 520);
  const moved = lights();
  assert.ok(moved.size > 0 && moved.size < 63, `${moved.size} in view`);
  for (const [tag, on] of moved) assert.equal(on, all.get(tag));
  v.view(12, 0);

  // Two inside the edge trade places: no lights change.
  const after = () => {
    v.frames(20);
    return lit(lights()).sort((a, b) => a - b);
  };
  const last = nearest.length - 1;
  v.place(last - 1, x(last - 1), z(last) - 2);
  assert.deepEqual(after(), nearest);
  v.place(last - 1, x(last - 1), z(last - 1));
  // The last goes dark past the edge, and one place back in doesn't light it again.
  v.place(last, x(last), z(last + 1) - 2);
  assert.deepEqual(after(), nearest.slice(0, last));
  v.place(last, x(last), z(last));
  assert.deepEqual(after(), nearest.slice(0, last));
});

test("a ghost none of whose own pieces can be drawn is drawn bare, not as a name alone", () => {
  const { g, arrive } = bankedGhosts();
  const { cpu, symbol } = g;
  g.init();
  arrive();
  // Every file named, and none of them a piece: DATA.BIN reads as zeros.
  cpu.native.set(IO.sceIoRead, () => {
    cpu.fill(g.arg(1), g.arg(2), 0);
    return g.arg(2);
  });
  // The hunter's own files, 8 a sex: 1, 2 and so on, none missing.
  const table = symbol("rf_ghost_gear");
  for (let k = 0; k < 16; k++) cpu.setU16(table + 8 + k * 2, k + 1);
  for (let frame = 1; frame < 60; frame++) {
    cpu.call(symbol("rf_gear_frame"), [1, 0]);
    cpu.call(symbol("rf_gear_begin"), [frame]);
    const dressed = cpu.call(symbol("rf_gear_resolve"), [G.list + 0x200, 0, 0, G.list + 0x100]);
    assert.equal(dressed, 0, `frame ${frame}`);
  }
  const loads = cpu.u32(symbol("rf_gear_stats") + 12);
  assert.equal(loads, 7, "every piece was read: the skin, four clothes, hair, face");
});

test("a ghost's armor is each slot's own piece: legs, head, chest, arms, waist, as the game's record has them", () => {
  const { g, externs, arrive } = bankedGhosts({ rf_dye_palette: DYE_PALETTE });
  const { cpu, symbol } = g;
  g.init();
  arrive();
  // The contents: file k is sector k, and every file is read as no piece.
  cpu.native.set(IO.sceIoRead, () => {
    cpu.fill(g.arg(1), g.arg(2), 0);
    if (at === 0) for (let k = 0; k <= 256; k++) cpu.setU32(g.arg(1) + k * 4, k);
    return g.arg(2);
  });
  let at = 0;
  const read: number[] = [];
  cpu.native.set(
    externs.rf_ghost_lseek!,
    () => ((at = g.arg(2)), at > 2048 && read.push(at / 2048), 0),
  );
  const table = symbol("rf_ghost_gear");
  for (let k = 0; k < 16; k++) cpu.setU16(table + 8 + k * 2, k % 8 === 2 ? 1 : 0xffff); // a skin only
  // Plate, gauntlets, waist, leggings, helmet: piece 7 of each is file 100 + its kind.
  for (let kind = 0; kind < 5; kind++) {
    cpu.setU32(table + 40 + kind * 8, 8);
    cpu.setU32(table + 44 + kind * 8, 0x200 + kind * 32);
    cpu.setU16(table + 0x200 + kind * 32 + 7 * 4, 100 + kind);
  }
  const record = G.list + 0x200;
  cpu.fill(record, 72, 0);
  const files = (slot: number, byte: number) => {
    read.length = 0;
    cpu.fill(record + 12, 60, 0);
    cpu.load(record + 12 * (slot + 1), [(7 << 16) | (byte << 8) | 1]);
    for (let frame = 1; frame < 12; frame++) {
      cpu.call(symbol("rf_gear_frame"), [1, 0]);
      cpu.call(symbol("rf_gear_begin"), [frame]);
      cpu.call(symbol("rf_gear_resolve"), [record, 0, 0, G.list + 0x100]);
    }
    return [...read];
  };
  assert.deepEqual(files(0, 0), [103], "legs");
  assert.deepEqual(files(1, 1), [104], "head");
  assert.deepEqual(files(2, 2), [100], "chest");
  assert.deepEqual(files(3, 3), [101], "arms");
  // A look worn over an empty waist, from a disc that numbered the slots another way.
  assert.deepEqual(files(4, 2), [102], "waist");

  // Under a dyed look (rf_wardrobe_dress), a piece in each dye is one of its own; decorations are no dye.
  const chest = (...decoration: number[]) => {
    cpu.write(record + 12 * 3 + 4, Buffer.from(decoration));
    read.length = 0;
    for (let frame = 1; frame < 12; frame++) {
      cpu.call(symbol("rf_gear_frame"), [1, 0]);
      cpu.call(symbol("rf_gear_begin"), [frame]);
      cpu.call(symbol("rf_gear_resolve"), [record, 0, 0, G.list + 0x100]);
    }
    return [...read];
  };
  files(2, 2);
  assert.deepEqual(chest(0x06, 0xde), [100], "blue");
  assert.deepEqual(chest(0x16, 0xde), [100], "blue with a red trim");
  assert.deepEqual(chest(0x06, 0xde), [], "blue again: in the cache");
  assert.deepEqual(chest(0x06, 0x00), [], "a decoration: the piece as it is, in the cache");
  assert.deepEqual(chest(0xff, 0xde), [], "dyes this disc doesn't have: as it is");
});

test("the GE is done with every list before a cached piece moves, and before the memory goes back", () => {
  const { g, externs, arrive } = bankedGhosts();
  const { cpu, symbol } = g;
  g.init();
  arrive();
  const SECTOR = 2048;
  // DATA.BIN: files 1 and 2 are skins of 9 sectors, file 3 has 16 and is no piece. The contents say where.
  const starts = [0, 1, 10, 19, 35];
  const skin = (fill: number) => {
    const t = Buffer.alloc(9 * SECTOR);
    const pixels = 128 * 128;
    t.writeUInt32LE(0x484d542e, 0); // ".TMH"
    t.writeUInt32LE(1, 8);
    t.writeUInt32LE(1, 0x1c);
    t.writeUInt32LE(pixels + 0x10, 0x20);
    t.writeUInt32LE(5, 0x28);
    t.writeUInt16LE(128, 0x2c);
    t.writeUInt16LE(128, 0x2e);
    t.fill(fill, 0x30, 0x30 + pixels);
    const palette = 0x20 + pixels + 0x10;
    t.writeUInt32LE(256 * 4 + 0x10, palette);
    t.writeUInt32LE(3, palette + 8);
    t.writeUInt32LE(256, palette + 0xc);
    return t;
  };
  let at = 0;
  // sceIoLseek(fd, offset): the offset is 64 bits, in $a2 and $a3.
  cpu.native.set(externs.rf_ghost_lseek!, () => ((at = g.arg(2)), at));
  cpu.native.set(IO.sceIoRead, () => {
    const [to, n] = [g.arg(1), g.arg(2)];
    const out = Buffer.alloc(n);
    if (at === 0) starts.forEach((start, k) => out.writeUInt32LE(start, k * 4));
    else if (at === SECTOR) skin(0x11).copy(out);
    else if (at === 10 * SECTOR) skin(0x22).copy(out);
    cpu.write(to, out);
    return n;
  });
  const table = symbol("rf_ghost_gear");
  for (let k = 0; k < 16; k++) cpu.setU16(table + 8 + k * 2, 0xffff);
  const skinOf = (sex: number) => table + 8 + (sex * 8 + 2) * 2;
  cpu.setU16(skinOf(0), 1 | (8 << 12));
  cpu.setU16(skinOf(1), 2 | (8 << 12));

  const cache = () => cpu.bytes(G.arena, 0x9000);
  const evictions = () => cpu.u32(symbol("rf_gear_stats") + 16);
  let last = cache();
  const syncs: { mode: number; evictions: number; untouched: boolean }[] = [];
  cpu.native.set(externs.rf_ghost_ge_sync!, () => {
    syncs.push({ mode: g.arg(0), evictions: evictions(), untouched: cache().equals(last) });
    return 0;
  });
  let frame = 0;
  // The least the cache takes, 64 KB: two skins fit, and a file of 16 sectors no longer does.
  const pad = (live: number) => {
    last = cache();
    cpu.call(symbol("rf_gear_frame"), [live, 0x10000]);
  };
  const show = (sex: number, frames: number) => {
    for (let k = 0; k < frames; k++) {
      pad(1);
      cpu.call(symbol("rf_gear_begin"), [++frame]);
      cpu.call(symbol("rf_gear_resolve"), [G.list + 0x200, sex, 0, G.list + 0x100]);
    }
  };
  show(0, 6);
  show(1, 100); // the first hunter's skin goes unasked for
  assert.equal(cpu.bytes(G.arena, 1)[0], 0x11, "the first skin is at the bottom");
  assert.equal(evictions(), 0);
  assert.deepEqual(syncs, [], "loading alone waits for nothing");

  // The second hunter puts on hair of 16 sectors: the first skin goes, and the second moves down.
  cpu.setU16(table + 8 + 8 * 2, 3 | (15 << 12));
  show(1, 6);
  assert.equal(evictions(), 1);
  assert.equal(cpu.bytes(G.arena, 1)[0], 0x22, "the second skin moved");
  assert.deepEqual(syncs, [{ mode: 0, evictions: 0, untouched: true }]);

  // Nobody here for a while: the memory goes back, once the GE is done with it.
  assert.equal(cpu.u32(ROOM_AT), ALL_ROOM - 0x10000 / 16);
  const rooms: number[] = [];
  cpu.native.set(externs.rf_ghost_ge_sync!, () => (rooms.push(cpu.u32(ROOM_AT)), 0));
  for (let k = 0; k < 100; k++) pad(0);
  assert.deepEqual(rooms, [ALL_ROOM - 0x10000 / 16], "one wait, with the memory still the cache's");
  assert.equal(cpu.u32(ROOM_AT), ALL_ROOM);
});

test("the load arena gets the cache's memory back when an allocation finds no room", () => {
  const { g, arrive } = bankedGhosts();
  const { cpu, symbol } = g;
  g.init();
  arrive();
  const bytes = () => cpu.u32(symbol("rf_gear_stats"));
  // The game's allocator: a block from the room after the heap's only one, which it leaves out here.
  const units = (size: number) => Math.floor((size + 16 + 0x2f) / 16);
  cpu.native.set(HEAP_CALL.target, () =>
    g.arg(1) && units(g.arg(1)) <= cpu.u32(ROOM_AT) ? 0x1234 : 0,
  );
  const alloc = (size: number, heap = HEAP.at) => cpu.call(g.hooks!.calls[1]!, [heap, size, 16]);
  cpu.call(symbol("rf_gear_frame"), [1, 0]);
  assert.equal(bytes(), 0x180000);
  assert.equal(alloc(0x10000), 0x1234, "one that fits");
  assert.equal(bytes(), 0x180000, "leaves the cache be");
  assert.equal(alloc(0x180000, HEAP.at + 0x40), 0, "another heap's isn't its business");
  assert.equal(bytes(), 0x180000);
  assert.equal(alloc(0), 0, "0 bytes is always refused");
  const most = ALL_ROOM * 16 - 16 - 0x20;
  assert.equal(alloc(most + 1), 0, "and one the cache's memory isn't enough for");
  assert.equal(bytes(), 0x180000, "with the cache kept");
  assert.equal(alloc(most), 0x1234, "one it's just enough for gets it");
  assert.equal(bytes(), 0);
  assert.equal(cpu.u32(ROOM_AT), ALL_ROOM);
  cpu.call(symbol("rf_gear_frame"), [1, 0]);
  assert.equal(bytes(), 0, "it isn't asked for again at once");
});

test("the cache leaves the town room, and is given back by a blob that has forgotten it", () => {
  const { g, arrive } = bankedGhosts();
  const { cpu, symbol } = g;
  g.init();
  arrive();
  // Room for the least it takes and what it leaves the town, less a unit: nothing is taken.
  const least = (0x10000 + HEADROOM) / 16;
  const fill = (room: number) => {
    cpu.setU32(HEAP.first + 0x10, 2 + ALL_ROOM - room);
    cpu.setU32(ROOM_AT, room);
  };
  fill(least - 1);
  cpu.call(symbol("rf_gear_frame"), [1, 0]);
  assert.equal(cpu.u32(ROOM_AT), least - 1);
  fill(least);
  for (let k = 0; k < 601; k++) cpu.call(symbol("rf_gear_frame"), [1, 0]);
  assert.equal(cpu.u32(ROOM_AT), HEADROOM / 16);

  // The game takes all that's left, so its block leaves the free list; then a save is loaded.
  cpu.setU32(HEAP.first + 0x10, 2 + ALL_ROOM - 0x10000 / 16);
  cpu.setU32(ROOM_AT, 0);
  cpu.setU32(HEAP.first + 0xc, 0);
  cpu.setU32(HEAP.at + 0x10, 0);
  g.init();
  assert.equal(cpu.u32(ROOM_AT), 0x10000 / 16);
  assert.equal(cpu.u32(HEAP.at + 0x10), HEAP.first, "in the free list again");
  assert.equal(cpu.u32(HEAP.first + 0xc), HEAP.at + 8);
});

// The finder.

const FINISH = VADDR + 0x100;
const READY_AT = VADDR + 0x400;
const MODULE = VADDR + 0x800;
const LSEEK_NID = 0x27eb27b8;
const LSEEK = VADDR + 0x900;

/** An EBOOT with the overlay loader's finish() and ready(), and sceIoLseek imported. */
function finderElf(
  edit: (words: number[], ready: number[]) => void = () => {},
  { lseek = true } = {},
) {
  const words = [...FINISH_SIGNATURE];
  words[20] = jalTo(READY_AT);
  const ready = [...READY_WORDS];
  edit(words, ready);
  const library = MODULE + 0x40;
  const nids = MODULE + 0x80;
  return elfWith(
    [
      [FINISH, words],
      [READY_AT, ready],
      [MODULE + 0x2c, [library, library + 20]],
      [library, [0, 0, 5 | (1 << 16), nids, LSEEK]],
      [nids, [lseek ? LSEEK_NID : 0x12345678]],
    ],
    { paddr: 0x100 + (MODULE - VADDR) },
  );
}

test("findTownSites finds finish()'s ready() call, ready() and sceIoLseek", () => {
  assert.deepEqual(findTownSites(finderElf()), {
    call: { call: FINISH + 20 * 4, target: READY_AT },
    externs: { rf_overlay_ready: READY_AT, rf_town_lseek: LSEEK },
  });
});

test("findTownSites says why not", () => {
  assert.equal(findTownSites(Buffer.alloc(0x100)), "the EBOOT isn't an ELF");
  assert.equal(findTownSites(elfWith([])), "this EBOOT's overlay loader doesn't match");
  for (const k of [11, 16]) {
    const elf = finderElf((w) => (w[k] = (w[k]! + 4) >>> 0));
    assert.equal(findTownSites(elf), "this EBOOT's overlay loader doesn't match", `word ${k}`);
  }
  const ready = finderElf((_, r) => (r[5] = 0x8c900010));
  assert.equal(
    findTownSites(ready),
    "this EBOOT's overlay loader doesn't call ready() as expected",
  );
  assert.equal(
    findTownSites(finderElf(undefined, { lseek: false })),
    "this EBOOT doesn't import sceIoLseek",
  );
});

const SITES: Record<
  Region,
  { call: number; ready: number; lseek: number; at: number; room: number }
> = {
  EU: { call: 0x08890248, ready: 0x0890dd9c, lseek: 0x0890de98, at: 0x09b23b40, room: 1004736 },
  US: { call: 0x08890248, ready: 0x0890debc, lseek: 0x0890dfb8, at: 0x09b23c40, room: 1004736 },
  JP: { call: 0x0888ff50, ready: 0x0890b844, lseek: 0x0890b940, at: 0x09b1e7c0, room: 1006272 },
  FUC: { call: 0x0888ff50, ready: 0x0890b844, lseek: 0x0890b940, at: 0x09b1e7c0, room: 1006272 },
};
for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(
    `${region}: the town bank's call, externs and room are found`,
    { skip: disc.skip },
    async () => {
      const source = new OverlaySource(new FileSource(disc.path));
      const game = await loadGame(source, new PatchableImage(source).iso);
      const found = findTownSites(game.eboot!);
      assert.ok(typeof found !== "string", String(found));
      const want = SITES[region];
      assert.deepEqual(found, {
        call: { call: want.call, target: want.ready },
        externs: { rf_overlay_ready: want.ready, rf_town_lseek: want.lseek },
      });
      const room = townRoom(game.lobbyTask, game.gameSub);
      assert.equal(room.at, want.at);
      assert.equal(room.room, want.room);
      assert.equal(room.region, game.lobbyTask.ovl.loadBase);
    },
  );
}

// The room.

/** lobby_task at REGION with code, data and zeroed data of these sizes. */
const lobbyOf = (code: number, data: number, zeroed: number) =>
  overlayWith(REGION, [[REGION + 0x0c, [code, data, zeroed]]]);

test("townRoom: from lobby_task's end, on a cache line, to game_sub", () => {
  const room = townRoom(lobbyOf(0x1000, 0x204, 0x100), overlayWith(REGION + 0x4000));
  assert.equal(room.at, REGION + 0x1340, "0x1304 rounded up to 64");
  assert.equal(room.room, 0x4000 - 0x1340);
  assert.equal(room.region, REGION);
  assert.equal(townRoom(lobbyOf(0x1000, 0, 0), overlayWith(REGION)).room, 0, "none past game_sub");
});

// The disc's file.

test("addCodeLoader puts the bank after the image in the file, and reads only the image at load", () => {
  const g = syntheticGame();
  (g.sub as { ovl: unknown }).ovl = { loadBase: GAME_SUB };
  const report = addCodeLoader(g.elf, g.sub, g.edits, {
    objects: [...runtimeObjects(), ...townObjects()],
    town: { lobbyTask: lobbyOf(AT - REGION, 0, 0), tables: TOWN.tables },
  });
  assert.equal(report.applied, true, report.summary);
  const blob = linkTown(TOWN);
  assert.match(
    report.summary ?? "",
    new RegExp(`town bank ${blob.town!.bytes} of ${ROOM} bytes at 0x9b23b40, `),
  );
  const file = g.edits.discFiles.get(BLOB_ISO_PATH)!;
  const header = file.readUInt32LE(HEADER.size);
  assert.equal(header % TOWN_FILE_ALIGN, 0);
  assert.equal(
    file.readUInt32LE(header + TOWN_HEADER.magic),
    TOWN_MAGIC,
    "the bank follows the image",
  );
  assert.equal(file.length, header + file.readUInt32LE(header + TOWN_HEADER.stored));
  const eboot = g.edits.eboot();
  assert.equal(VADDR + eboot.readUInt32LE(0x34 + 20), BLOB + header, "the room is the image's");
});

test("addCodeLoader makes no disc with a bank too big for the town's room, and changes nothing", () => {
  const g = syntheticGame();
  (g.sub as { ovl: unknown }).ovl = { loadBase: AT + 0x20 };
  const before = Buffer.from(g.edits.eboot());
  assert.throws(
    () =>
      addCodeLoader(g.elf, g.sub, g.edits, {
        objects: [...runtimeObjects(), ...townObjects()],
        town: { lobbyTask: lobbyOf(AT - REGION, 0, 0), tables: TOWN.tables },
      }),
    (error) =>
      error instanceof LoaderRoomError &&
      /^The town bank is \d+ bytes, room for 32: no disc is made/.test(error.message),
  );
  assert.equal(g.edits.discFiles.size, 0);
  assert.ok(g.edits.eboot().equals(before));
});
