import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { RELOAD_LIMITS, RELOAD_WORDS } from "../src/patches/face-gender.js";
import { HOOK } from "../src/patches/game-hooks.js";
import { hallSmithyObjects, prepareHallSmithy } from "../src/patches/hall-smithy.js";
import { hi16, jalTo } from "../src/patches/mips.js";
import { BLOB, GAME_TASK, HUNTER, SAVE, bootBlob } from "./game.js";

const LOBBY = GAME_TASK;
const TICK_AT = LOBBY + 0x1000;
const CALL_AT = LOBBY + 0x1200;
const SMITHY_AT = LOBBY + 0x1400;
const BEGIN_AT = LOBBY + 0x1600;
const TALK_AT = LOBBY + 0x1a00;
const SFX = 0x09a7ba50;
const CURSOR_FN_AT = LOBBY + 0x1c00;
const UPDATE_AT = LOBBY + 0x1e00;
const CURSOR_AT = LOBBY + 0x1e40;
const SOUND = 0x088cf000;
const SOUND_OBJECT = 0x08a62c8c;
const HUNTER_FN = 0x088dcebc;
const TOWN = 0x09b0ffc0;
const OBJECT = TOWN + 0x40;
const HUNTER_OBJECT = 0x09a4a000;
const PAD_READ = 0x08868f50;
const SMITHY_STATE = 11;
const HALL_STAGE = 0x55;
const SEL_AT = LOBBY + 0x2000;
const EXIT_AT = LOBBY + 0x2400;
const CAMERA = 0x08814148;
const SEL_CALL_AT = LOBBY + 0x2200;
const RELOAD_AT = LOBBY + 0x2600;
const QUEUE_GLOBAL = 0x09b23690;
const QUEUE = 0x09a4c000;

/** A lobby_task with the shapes prepareHallSmithy reads (EU's words, made-up addresses). */
function lobbyTask(): Buffer {
  const buf = Buffer.alloc(0x3000);
  buf.write("MWo3", 0, "latin1");
  buf.writeUInt32LE(LOBBY, 0x08);
  buf.write("lobby_task.ovl", 0x20, "latin1");
  const words = (at: number, list: readonly number[]) =>
    list.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at - LOBBY + k * 4));
  // The town's frame: its prologue, reads and first compare, then the smithy's.
  words(TICK_AT, [
    0x27bdffe0,
    0xafbf001c,
    0xafb20018,
    0xafb10014,
    0xafb00010,
    0x00808021,
    0x3c02089d,
    0x0e213edb,
    0x8c44c438,
    0x3052ffff,
    0x3c02089d,
    0x8c43c438,
    0x3c0209a5,
    0x90650028,
    jalTo(HUNTER_FN),
    0x8c44f0c4,
    0x00408821,
    0x0e69f110,
    0x02002021,
    0x8e040000,
    0x2403003e,
  ]);
  words(TICK_AT + 0x80, [
    0x2405000b,
    0x50850000 | (((SMITHY_AT - 0x10 - (TICK_AT + 0x88)) >> 2) & 0xffff),
    0x26040040,
  ]);
  words(SMITHY_AT - 0x10, [jalTo(SMITHY_AT), 0]);
  words(CALL_AT - 4, [0x3c020000 | hi16(0x09b22d70), jalTo(TICK_AT), 0x8c440000 | 0x2d70]);
  // The smithy's start, then the talk's begin, whose first sound is event 12.
  words(SMITHY_AT + 0x30, [
    jalTo(BEGIN_AT),
    0,
    0xa2000027,
    0x24020002,
    0xa2020023,
    0x24020001,
    0xae020044,
    jalTo(BEGIN_AT + 0x100),
    0x02002021,
    jalTo(BEGIN_AT + 0x200),
    0x02002021,
    0x3c020000 | hi16(0x09b22d70),
    0x8e050004,
    jalTo(TALK_AT),
    0x8c440000 | 0x2d70,
  ]);
  words(BEGIN_AT, [0x8c4302f4, 0xae030004]);
  words(TALK_AT + 0x10, [jalTo(SFX), 0x2405000c]);
  // The menus' cursor function, with its two sound calls (event 1).
  words(
    CURSOR_FN_AT,
    [
      0x27bdfff0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000, 0x00809021, 0x3c02089d,
      0x8c44c438, 0x00a08821, 0x0e213edb, 0x00c08021, 0x3043ffff, 0x30620010,
    ],
  );
  words(CURSOR_FN_AT + 0x40, [jalTo(SFX), 0x24050001]);
  words(CURSOR_FN_AT + 0x60, [jalTo(SFX), 0x24050001]);
  // The Item Box menu's update: its sound (`lui; lw $a0; jal sound; move $t3, $zero`), then its cursor move.
  words(UPDATE_AT, [
    0x27bdffe0,
    0x3c020000 | hi16(SOUND_OBJECT),
    0x8c440000 | (SOUND_OBJECT & 0xffff),
    jalTo(SOUND),
    0x00005821,
  ]);
  words(CURSOR_AT, [0x26450036, jalTo(BEGIN_AT + 0x300), 0x24070006]);
  // The hunter's point search and its call.
  words(
    SEL_AT,
    [
      0x27bdfff0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000, 0x3c0309a5, 0x8c63c438,
      0x00809021, 0x948401e6, 0x90630028, 0x54830005, 0x8fbf000c, 0xae400554, 0xc6430200,
      0xc6410208,
    ],
  );
  words(SEL_CALL_AT, [jalTo(SEL_AT), 0x02002021]);
  // The smithy's state 4 and the exit's camera call.
  words(SMITHY_AT + 0x100, [
    jalTo(BEGIN_AT + 0x400),
    0x8e040000,
    jalTo(BEGIN_AT + 0x500),
    0x02002021,
    jalTo(EXIT_AT),
    0x02002021,
  ]);
  words(EXIT_AT + 0x40, [jalTo(CAMERA), 0x00002821]);
  // The town's rebuild and a call of it, with the lobby's queue.
  words(RELOAD_AT, [...RELOAD_WORDS, ...RELOAD_LIMITS]);
  words(RELOAD_AT + 0x100, [
    0x3c020000 | hi16(QUEUE_GLOBAL),
    jalTo(RELOAD_AT),
    0x8c440000 | (QUEUE_GLOBAL & 0xffff),
  ]);
  return buf;
}

const found = () => {
  const found = prepareHallSmithy({ index: 0, ovl: parseOvl(lobbyTask()) });
  assert.ok(typeof found !== "string", String(found));
  return found;
};

test("hall smithy: the finder takes the town's frame, the smithy, its sounds and the box, and says why not", () => {
  const f = found();
  assert.deepEqual(f.externs, {
    rf_smithy_tick: TICK_AT,
    rf_smithy_sel: SEL_AT,
    rf_smithy_talk: TALK_AT,
    rf_smithy_sfx: SFX,
    rf_smithy_camera: CAMERA,
    rf_smithy_hunter: HUNTER_FN,
    rf_smithy_hunter_object: 0x09a4f0c4,
    rf_smithy_save: 0x089cc438,
    rf_smithy_queue: QUEUE_GLOBAL,
    rf_smithy_sound: SOUND,
    rf_smithy_sound_object: SOUND_OBJECT,
  });
  assert.deepEqual(
    f.calls.map((c) => [c.call, c.target]),
    [
      [CALL_AT, TICK_AT],
      [SEL_CALL_AT, SEL_AT],
      [SMITHY_AT + 0x30 + 13 * 4, TALK_AT],
      [CURSOR_FN_AT + 0x40, SFX],
      [CURSOR_FN_AT + 0x60, SFX],
      [EXIT_AT + 0x40, CAMERA],
    ],
  );

  const file = lobbyTask();
  const why = (edit: (b: Buffer) => void) => {
    const broken = Buffer.from(file);
    edit(broken);
    return prepareHallSmithy({ index: 0, ovl: parseOvl(broken) });
  };
  // A smithy that doesn't start as the game's, a town frame that's gone, one cursor call short.
  assert.equal(
    why((b) => b.writeUInt32LE(0xa2200027, SMITHY_AT + 0x30 + 8 - LOBBY)),
    "this game's smithy doesn't match",
  );
  assert.equal(
    why((b) => b.writeUInt32LE(0, TICK_AT - LOBBY)),
    "this game's town code doesn't match",
  );
  assert.equal(
    why((b) => b.writeUInt32LE(0, CURSOR_FN_AT + 0x60 - LOBBY)),
    "this game's town sounds don't match",
  );
  assert.equal(
    why((b) => b.writeUInt32LE(0, SEL_CALL_AT - LOBBY)),
    "this game's interaction points don't match",
  );
});

// --- The blob. ---

const H_POINT = 0x554;
const KEEP = 0x09b64000;
const GIVE = 0x09b64010;
const f32 = (x: number) => Buffer.from(new Float32Array([x]).buffer).readUInt32LE(0);

function hall() {
  const f = found();
  const externs: Record<string, number> = {
    ...f.externs,
    rf_hall_rebuild_keep: KEEP,
    rf_hall_rebuild_give_back: GIVE,
  };
  const g = bootBlob({
    objects: hallSmithyObjects(),
    externs,
    hooks: {
      originals: [{ hook: HOOK.pad, target: PAD_READ }],
      calls: f.calls.map(({ call, target }) => ({ call, target })),
    },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  cpu.native.set(PAD_READ, () => 0);
  cpu.setU32(externs.rf_smithy_save!, SAVE);
  cpu.setU32(externs.rf_smithy_hunter_object!, HUNTER_OBJECT);
  cpu.setU8(SAVE + 0x28, 1);
  cpu.setU32(externs.rf_smithy_sound_object!, 0x09a4b000);
  cpu.native.set(externs.rf_smithy_hunter!, (c) => {
    assert.equal(c.reg[4]! >>> 0, HUNTER_OBJECT);
    assert.equal(c.reg[5]! >>> 0, 1, "the local hunter's index");
    return HUNTER;
  });
  const gamePoint = { point: 0 };
  let talks = 0;
  cpu.native.set(TALK_AT, () => (talks++, 0));
  let cameras = 0;
  cpu.native.set(CAMERA, () => (cameras++, 0));
  const game = { ticks: 0, searches: 0, sfx: [] as number[], sounds: [] as number[][] };
  /** The town's frame, and what's kept round it. */
  const order: string[] = [];
  cpu.native.set(TICK_AT, () => (order.push("tick"), game.ticks++, 0));
  cpu.native.set(KEEP, () => (order.push("keep"), 0));
  cpu.native.set(GIVE, () => (order.push("give back"), 0));
  cpu.native.set(SEL_AT, (c) => {
    // The game's search: the hunter's point is cleared, or found.
    assert.equal(c.reg[4]! >>> 0, HUNTER);
    game.searches++;
    c.setU32(HUNTER + H_POINT, gamePoint.point);
    return 0;
  });
  cpu.native.set(SFX, (c) => (game.sfx.push(c.reg[5]!), 0));
  cpu.native.set(SOUND, (c) => {
    game.sounds.push([c.reg[4]! >>> 0, c.reg[5]!, c.reg[6]!]);
    return 0;
  });
  g.init(0, SAVE);
  // The hunter: the local one, in the hall, at the crate.
  cpu.setU16(HUNTER + 0x1e6, 1);
  cpu.setU16(HUNTER + 0x29a, HALL_STAGE);
  const stand = (x: number, z: number) => {
    cpu.setU32(HUNTER + 0x200, f32(x));
    cpu.setU32(HUNTER + 0x208, f32(z));
  };
  stand(5276, 5565);
  const tick = () => cpu.call(hooks.calls[0]!, [TOWN]);
  const search = () => cpu.call(hooks.calls[1]!, [HUNTER]);
  const sfx = (site: number, event: number) => cpu.call(hooks.calls[site]!, [TOWN, event]);
  return {
    cpu,
    game,
    order,
    found: gamePoint,
    stand,
    tick,
    search,
    sfx,
    /** The talk's begin: whether the game's ran. */
    talk: () => {
      const before = talks;
      cpu.call(hooks.calls[2]!, [TOWN, HUNTER]);
      return talks > before;
    },
    /** The exit's camera call: whether the game's ran. */
    camera: () => {
      const before = cameras;
      cpu.call(hooks.calls[5]!, [0x09994a70, 0]);
      return cameras > before;
    },
    point: () => cpu.u32(HUNTER + H_POINT),
    object: (at: number) => cpu.u8(OBJECT + at),
  };
}

test("hall smithy: the crate's point, only for the local hunter in the hall within its reach", () => {
  const h = hall();
  h.search();
  const point = h.point();
  assert.ok(point >= BLOB, "a point of its own, in the blob");
  assert.equal(h.cpu.u16(point), 1);
  assert.equal(h.cpu.u16(point + 2), 7, "a box");
  assert.equal(h.game.searches, 1, "the game's search runs");

  const without = (setup: (h: ReturnType<typeof hall>) => void) => {
    const g = hall();
    setup(g);
    g.search();
    return g.point();
  };
  assert.equal(
    without((g) => g.stand(5030, 5460)),
    0,
    "by a seat of the big table",
  );
  assert.equal(
    without((g) => g.stand(5150, 4570)),
    0,
    "by the Item Box",
  );
  assert.equal(
    without((g) => g.cpu.setU16(HUNTER + 0x29a, 0x2e)),
    0,
    "not in the hall",
  );
  assert.equal(
    without((g) => g.cpu.setU16(HUNTER + 0x1e6, 2)),
    0,
    "another hunter",
  );
  // The game's own point is kept.
  const own = hall();
  own.found.point = 0x09d634d8;
  own.search();
  assert.equal(own.point(), 0x09d634d8);
});

test("hall smithy: the box's state for the crate's point starts the smithy, which skips its greeting and its farewell", () => {
  const h = hall();
  h.cpu.setU32(TOWN, 0x19);
  h.search();
  h.tick();
  assert.equal(h.cpu.u32(TOWN) | 0, SMITHY_STATE, "the farm's box state, with the crate's point");
  const other = hall();
  other.cpu.setU32(TOWN, 0x17);
  other.found.point = 0x09d634d8;
  other.search();
  other.tick();
  assert.equal(other.cpu.u32(TOWN), 0x17, "another point's box is the game's");
  const idle = hall();
  idle.search();
  idle.tick();
  assert.equal(idle.cpu.u32(TOWN), 0, "no box state, no smithy");

  const g = hall();
  g.cpu.setU32(TOWN, 0x17);
  g.cpu.setU8(OBJECT + 0x20, 4);
  g.cpu.setU8(OBJECT + 0x21, 5);
  g.search();
  g.tick();
  assert.equal(g.cpu.u32(TOWN) | 0, SMITHY_STATE);
  assert.equal(g.object(0x20), 0, "its task starts");
  assert.equal(g.object(0x21), 0);
  assert.equal(g.cpu.u32(HUNTER + 0x2f4), HUNTER, "the hunter is its talk target");
  assert.equal(g.game.ticks, 1, "the game's frame runs as always");

  // The start leaves the greeting (state 1): on to running, with the first menu to build.
  g.cpu.setU8(OBJECT + 0x20, 1);
  g.tick();
  assert.equal(g.object(0x20), 2);
  assert.equal(g.object(0x21), 0);
  // Running, a menu up: left alone.
  g.cpu.setU8(OBJECT + 0x20, 2);
  g.cpu.setU8(OBJECT + 0x21, 2);
  g.tick();
  assert.equal(g.object(0x20), 2);
  assert.equal(g.object(0x21), 2);
  assert.equal(idle.camera(), true, "outside the hall's smithy the camera call is the game's");
  // The first menu left: the farewell (state 3) goes straight to the exit (4).
  g.cpu.setU8(OBJECT + 0x20, 3);
  g.tick();
  assert.equal(g.object(0x20), 4);
  assert.equal(g.camera(), false, "the exit takes no camera back: none was taken");
  // The game's exit puts the town back; the target stays (the hunter's walk back reads it).
  g.cpu.setU32(TOWN, 0);
  g.tick();
  assert.equal(g.cpu.u32(HUNTER + 0x2f4), HUNTER);
  // Nothing of ours is left to run: the village's smithy is the game's.
  g.cpu.setU32(TOWN, SMITHY_STATE);
  g.cpu.setU8(OBJECT + 0x20, 1);
  g.tick();
  assert.equal(g.object(0x20), 1);
  g.cpu.setU8(OBJECT + 0x20, 3);
  g.tick();
  assert.equal(g.object(0x20), 3);
});

test("hall smithy: no NPC talk begins and the cursor makes the menu's sound, only in the hall", () => {
  const h = hall();
  // The village's smithy: the game's.
  assert.equal(h.talk(), true);
  h.sfx(3, 1);
  assert.deepEqual(h.game.sfx, [1]);
  assert.deepEqual(h.game.sounds, []);

  h.cpu.setU32(TOWN, 0x17);
  h.search();
  h.tick();
  h.game.sfx.length = 0;
  assert.equal(h.talk(), false, "no talk with the hunter as its NPC");
  h.sfx(3, 1);
  h.sfx(4, 1);
  assert.deepEqual(h.game.sfx, []);
  assert.deepEqual(h.game.sounds, [
    [0x09a4b000, 0, 9],
    [0x09a4b000, 0, 9],
  ]);
  // The other events (choose, back) are the game's.
  h.sfx(3, 0);
  h.sfx(4, 3);
  assert.deepEqual(h.game.sfx, [0, 3]);
  assert.equal(h.game.sounds.length, 2);
});

test("hall smithy: no preview while the hall's second hunter is there or arriving, then the lists ask again", () => {
  const h = hall();
  h.cpu.setU32(QUEUE_GLOBAL, QUEUE);
  h.cpu.setU32(TOWN, 0x19);
  h.search();
  h.tick();
  const [VIEWER, LOADING, ASKED] = [0x2b, 0x2c, 0x9e1a];
  const viewer = () => [VIEWER, LOADING, ASKED].map(h.object);
  /** As a list leaves them with a model shown, or one asked for as the cursor moves. */
  const list = (...state: number[]) =>
    [VIEWER, LOADING, ASKED].forEach((at, k) => h.cpu.setU8(OBJECT + at, state[k]!));
  // Alone, or with only a third hunter there: the game's.
  list(0, 0, 1);
  h.tick();
  h.cpu.setU32(HUNTER_OBJECT + 0xc + 2 * 4, 0x09a4d000);
  h.cpu.setU32(QUEUE, 5);
  h.tick();
  assert.deepEqual(viewer(), [0, 0, 1]);
  // The third's gear drawn again: not the preview's files.
  h.cpu.setU32(QUEUE, 1);
  h.cpu.setU32(QUEUE + 4, 2);
  h.tick();
  assert.deepEqual(viewer(), [0, 0, 1]);
  // One arriving (their files go where the model's are): hidden, and nothing asked for.
  h.cpu.setU32(QUEUE + 4, 1);
  h.order.length = 0;
  h.tick();
  assert.deepEqual(viewer(), [1, 0, 1]);
  assert.deepEqual(h.order, ["keep", "tick", "give back"]);
  // There: what a list asks for as the cursor moves is taken back before it loads.
  h.cpu.setU32(QUEUE, 0);
  h.cpu.setU32(HUNTER_OBJECT + 0xc + 1 * 4, 0x09a4e000);
  list(1, 1, 1);
  h.order.length = 0;
  h.tick();
  assert.deepEqual(viewer(), [1, 0, 1]);
  // Their files are kept through the smithy's frame, which frees them.
  assert.deepEqual(h.order, ["keep", "tick", "give back"]);
  // Gone: the lists ask once more, and it's theirs again.
  h.cpu.setU32(HUNTER_OBJECT + 0xc + 1 * 4, 0);
  h.tick();
  assert.deepEqual(viewer(), [1, 0, 0]);
  assert.deepEqual(h.order.slice(3), ["tick"]);
  list(1, 1, 1);
  h.tick();
  assert.deepEqual(viewer(), [1, 1, 1]);
});
