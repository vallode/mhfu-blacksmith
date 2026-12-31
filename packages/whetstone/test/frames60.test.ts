import assert from "node:assert/strict";
import { test } from "node:test";
import { FileSource } from "mhfu-extract/src/container/source.js";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { NIDS, SYSTEM_TIME_LOW_NID } from "../src/patches/code-loader.js";
import {
  GE_LIST_ENQUEUE_NID,
  GE_LIST_SYNC_NID,
  SHOW_SIGNATURE,
  SWAP_SIGNATURE,
  VBLANK_SIGNATURE,
  WORLD_SIGNATURE,
  findFrames60Sites,
  frames60Objects,
} from "../src/patches/frames60.js";
import { jalTo } from "../src/patches/mips.js";
import { VADDR, bootBlob, elfWith } from "./game.js";
import { realDisc, type Region } from "./real-discs.js";
import { RF, saved } from "./save-data.js";

const SWAP = 0x08859224;
const SHOW = 0x088592a8;
const CLEARS = 0x0899cd34;
const VBLANKS = 0x08a62c48;
const QUEUE = 0x0890e0e0;
const SYNC = 0x0890e0c0;
const WAIT = SWAP + 18 * 4;
const ICACHE = 0x0890e078;
const DELAY = 0x0890df48;
const FLUSH = 0x0890e070;
const CLOCK = 0x08901ba0;
/** The system dialogs' status calls: the connect's, a message's, the keyboard's. */
const DIALOGS = [0x0890e380, 0x0890e3b0, 0x0890e3d0];
const GFX = 0x08a8c500;
const WORLD = 0x0884cde4;
const LIST = 0x089cc000;
const CAMERA = 0x089cbbe4;
const CAMERA_OBJECT = 0x09a00000;
const VIEW = CAMERA_OBJECT + 0xbc0;
/** Where a call of the game's world matrix writer writes in these tests: not in a list. */
const SCRATCH = 0x09b00000;
/** A tag's mark on its no-op command. */
const TAG = 0x00800000;
/** The global with the select object, which has the save file as read at +0x94C. */
const SELECT_AT = 0x09a44c60;
const SAVE = 0x09200000;
const ARG = 0x09900000;
const OTHER_CALL = 0x08812345;
/** The clear lists' framebuffers, by buffer. */
const FRAMEBUFFERS = [0x9c000000, 0x9c044000];

const head = (buffer: number) => GFX + 8 + buffer * 0xa0;
const body = (buffer: number) => GFX + 0x198 + buffer * 0x40000;
const f24 = (op: number, value: number) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(value);
  return ((op << 24) | (b.readUInt32LE() >>> 8)) >>> 0;
};

/**
 * A draw: a model's list, called after one bone matrix that puts it at `at`,
 * turned `turn` degrees. With a `tag` it's a model of its own: the tag and a
 * world matrix at `place` come first.
 */
type Draw = {
  model: number;
  at: [number, number, number];
  turn?: number;
  tag?: number;
  place?: [number, number, number];
  /** The world matrix's scale, and its turn in degrees. */
  scale?: number;
  facing?: number;
  /** A command of its own, before the rest. */
  raw?: number;
  /** Draws with no matrix after it: this many quads, as the HUD and its text are. */
  quads?: number;
  /** How many matrices it has, all alike: 1 when left out. */
  bones?: number;
};

const LOOKING = 0x0890e200;

function world(
  o: {
    on?: boolean;
    photo?: boolean;
    /** Why the blob is started: a save's load, unless said. */
    reason?: number;
    /** The game as this one left it: the blob is read again, as at a save's load. */
    after?: { cpu: { u32(at: number): number } };
  } = {},
) {
  const g = bootBlob({
    objects: frames60Objects(),
    externs: {
      rf_frames60: o.on === false ? 1 : 2,
      rf_frames60_swap: SWAP,
      rf_frames60_clears: CLEARS,
      rf_frames60_show: SHOW,
      rf_frames60_vblanks: VBLANKS,
      rf_frames60_first: FRAMEBUFFERS[0]!,
      rf_frames60_second: FRAMEBUFFERS[1]!,
      rf_frames60_wait: WAIT,
      rf_frames60_sync: SYNC,
      rf_frames60_world: WORLD,
      rf_frames60_world_second: WORLD_SIGNATURE[1]!,
      rf_frames60_list: LIST,
      rf_frames60_camera: CAMERA,
      rf_last_played_select: SELECT_AT,
      ...(o.photo && { rf_photo_looking: LOOKING }),
      sceGeListEnQueue: QUEUE,
      scePowerSetClockFrequency: CLOCK,
      sceKernelDelayThread: DELAY,
      sceKernelDcacheWritebackAll: FLUSH,
      sceKernelIcacheInvalidateAll: ICACHE,
      rf_frames60_netconf: DIALOGS[0]!,
      rf_frames60_message: DIALOGS[1]!,
      rf_frames60_keyboard: DIALOGS[2]!,
    },
  });
  const { cpu, blob } = g;
  cpu.fill(SAVE, 0x6af40, 0);
  cpu.fill(GFX, 0x801a0, 0);
  cpu.setU32(WAIT, jalTo(SYNC));
  cpu.setU32(CLEARS, FRAMEBUFFERS[0]!);
  cpu.setU32(CLEARS + 48, FRAMEBUFFERS[1]!);
  cpu.setU32(VBLANKS, 0);
  // The world matrix writer: its first two instructions, and the rest as a stand-in.
  cpu.setU32(WORLD, WORLD_SIGNATURE[0]!);
  cpu.setU32(WORLD + 4, WORLD_SIGNATURE[1]!);
  cpu.setU32(LIST, SCRATCH);
  cpu.setU32(CAMERA, CAMERA_OBJECT);
  cpu.fill(CAMERA_OBJECT, 0xc00, 0);
  cpu.setU32(WORLD + 8, 0x08000000 | ((WORLD + 0x100) >>> 2));
  cpu.setU32(WORLD + 12, 0);
  if (o.after) {
    for (const at of [WAIT, WORLD, WORLD + 4, CLEARS, CLEARS + 48, GFX + 4]) {
      cpu.setU32(at, o.after.cpu.u32(at));
    }
  }
  cpu.native.set(WORLD + 0x100, (c) => {
    const at = cpu.u32(LIST);
    cpu.setU32(at, 0x3a000000);
    for (let k = 0; k < 12; k++) cpu.setU32(at + 4 + k * 4, 0x3b000000);
    cpu.setU32(LIST, at + 13 * 4);
    c.reg[29] = (c.reg[29]! + 0x40) | 0;
    return 0;
  });

  /** What went on screen, in turn: a buffer's framebuffer, by the game's own call or the blob's. */
  const shows: string[] = [];
  /** The lists the blob had drawn: where each was, the framebuffer of a clear, and a look at a matrix. */
  const drawn: {
    list: number;
    framebuffer?: number;
    seen?: number[];
    placed?: number[];
    /** Its first axis's first word: its scale, when it isn't turned. */
    scale?: number;
    lens?: number;
  }[] = [];
  const delays: number[] = [];
  let watch = 0;
  let see = 0;
  let lensAt = 0;
  let late = false;
  let flushes = 0;
  let looking = false;
  /** Each system dialog's status; an error, as when none of its kind is open. */
  const statuses = DIALOGS.map(() => 0x80110005 | 0);
  let refused = false;
  const matrixAt = (at: number) =>
    [9, 10, 11].map((k) =>
      Buffer.from(Uint32Array.of(cpu.u32(at + k * 4) << 8).buffer).readFloatLE(),
    );
  const wordAt = (at: number) => Buffer.from(Uint32Array.of(cpu.u32(at) << 8).buffer).readFloatLE();
  cpu.native.set(SHOW, (c) => {
    assert.equal(c.reg[4]! >>> 0, GFX);
    shows.push(`blob ${cpu.u32(GFX + 4)}`);
    return 0;
  });
  cpu.native.set(QUEUE, (c) => {
    const list = c.reg[4]! >>> 0;
    if (refused) return 0x80000021 | 0;
    if (list === CLEARS) {
      assert.equal(c.reg[6]! | 0, -1);
      drawn.push({ list, framebuffer: cpu.u32(CLEARS) });
    } else {
      // No callback: the game's flag for its own list's end stays the game's.
      assert.equal(c.reg[6]! | 0, -1);
      drawn.push({
        list,
        ...(watch && { seen: matrixAt(watch) }),
        ...(see && { placed: matrixAt(see), scale: wordAt(see) }),
        ...(lensAt && { lens: wordAt(lensAt) }),
      });
      if (late) cpu.setU32(VBLANKS, 1);
    }
    return 0x70 + drawn.length;
  });
  cpu.native.set(ICACHE, () => {
    flushes++;
    return 0;
  });
  cpu.native.set(DELAY, (c) => {
    delays.push(c.reg[4]! >>> 0);
    if (delays.length % 3 === 0) cpu.setU32(VBLANKS, cpu.u32(VBLANKS) + 1);
    return 0;
  });
  cpu.native.set(FLUSH, () => 0);
  /** The clocks asked for, in turn: the CPU's and the bus's. */
  const clocks: string[] = [];
  cpu.native.set(CLOCK, (c) => {
    assert.equal(c.reg[4], c.reg[5], "the PLL is the CPU's");
    clocks.push(`${c.reg[5]}/${c.reg[6]}`);
    return 0;
  });
  cpu.native.set(LOOKING, () => (looking ? 1 : 0));
  DIALOGS.forEach((at, k) => cpu.native.set(at, () => statuses[k]!));
  g.init(o.reason ?? 0, SAVE);
  flushes = 0;

  /** The instructions the blob's hooks ran in the last frame. */
  let spent = 0;
  const hook = (game: number) => {
    cpu.setU32(ARG, GFX);
    cpu.setU32(ARG + 28, game);
    cpu.setU32(ARG + 32, 0);
    cpu.call(blob.symbols.get("rf_hook8")!, [ARG]);
    spent += cpu.steps;
    return cpu.u32(ARG + 32) === 1;
  };
  /** A list in `buffer`, as the game chains one from its head; where each draw's matrix is. */
  const list = (buffer: number, draws: Draw[], lens?: number) => {
    const at = body(buffer);
    cpu.setU32(head(buffer), (0x10 << 24) | (((at >>> 24) & 0xf) << 16));
    cpu.setU32(head(buffer) + 4, ((0x08 << 24) | (at & 0xffffff)) >>> 0);
    const words: number[] = [];
    const matrices: number[] = [];
    const worlds: number[] = [];
    if (lens !== undefined) {
      words.push(0x3e000000);
      lensAt = at + words.length * 4;
      words.push(
        ...[lens, 0, 0, 0, 0, lens, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0].map((v) => f24(0x3f, v)),
      );
    }
    for (const d of draws) {
      if (d.raw !== undefined) words.push(d.raw);
      if (d.tag !== undefined) {
        words.push(TAG | d.tag, 0x3a000000);
        worlds.push(at + words.length * 4);
        const s = d.scale ?? 1;
        const f = ((d.facing ?? 0) * Math.PI) / 180;
        const axes = [Math.cos(f), Math.sin(f), 0, -Math.sin(f), Math.cos(f), 0, 0, 0, 1];
        words.push(
          ...[...axes.map((v) => v * s), ...(d.place ?? [0, 0, 0])].map((v) => f24(0x3b, v)),
        );
      }
      const r = ((d.turn ?? 0) * Math.PI) / 180;
      const m = [Math.cos(r), Math.sin(r), 0, -Math.sin(r), Math.cos(r), 0, 0, 0, 1, ...d.at];
      words.push(0x2a000000);
      matrices.push(at + words.length * 4);
      for (let k = 0; k < (d.bones ?? 1); k++) words.push(...m.map((v) => f24(0x2b, v)));
      words.push(0x0a000000 | d.model);
      for (let k = 0; k < (d.quads ?? 0); k++) words.push(0x04000000 | (k & 0xffff));
    }
    words.push(0x0f000000, 0x0c000000);
    words.forEach((w, k) => cpu.setU32(at + k * 4, w));
    return { matrices, worlds };
  };
  /** The game writes a world matrix from the matrix at `from`; what it wrote, from where. */
  const writeWorld = (from: number) => {
    cpu.setU32(LIST, SCRATCH);
    cpu.call(WORLD, [0, from]);
    return { words: [0, 1, 2].map((k) => cpu.u32(SCRATCH + k * 4)), next: cpu.u32(LIST) };
  };
  if (!o.after) {
    list(0, []);
    list(1, []);
  }
  /**
   * A frame of the game: `draws` is the list it built since the last one. The
   * frame start shows the frame before, sleeps until woken, and swaps the buffers.
   */
  const frame = (
    draws: Draw[],
    f: {
      overran?: boolean;
      late?: boolean;
      /** The bone matrix of this draw, as the in-between frame has it. */
      watch?: number;
      /** The world matrix of this tagged draw, likewise. */
      see?: number;
      /** Where the camera's view matrix puts the world's origin, when the game writes a world matrix this frame. */
      camera?: number;
      /** How far that camera is turned to the side, in degrees. */
      facing?: number;
      /** How far back from the world's origin that camera is, looking at it. */
      back?: number;
      /** The projection matrix's zoom, when the list sets one. */
      lens?: number;
      /** A second camera's, for a world matrix written after the first. */
      second?: number;
      /** The GE takes no list. */
      refused?: boolean;
      /** A movie plays: the game doesn't show its frame. */
      movie?: boolean;
    } = {},
  ) => {
    const buffer = cpu.u32(GFX + 4);
    lensAt = 0;
    const { matrices, worlds } = list(buffer, draws, f.lens);
    const lens = lensAt;
    watch = f.watch === undefined ? 0 : matrices[f.watch]!;
    see = f.see === undefined ? 0 : worlds[f.see]!;
    if (f.camera !== undefined) {
      const r = ((f.facing ?? 0) * Math.PI) / 180;
      const [c, n] = [Math.cos(r), Math.sin(r)];
      [c, 0, -n, 0, 0, 1, 0, 0, n, 0, c, 0, f.camera, 0, -(f.back ?? 0), 1].forEach((v, k) =>
        cpu.setU32(VIEW + k * 4, Buffer.from(Float32Array.of(v).buffer).readUInt32LE()),
      );
      writeWorld(0x09123450);
      if (f.second !== undefined) {
        cpu.setU32(VIEW + 48, Buffer.from(Float32Array.of(f.second).buffer).readUInt32LE());
        writeWorld(0x09123460);
      }
    }
    refused = f.refused ?? false;
    late = f.late ?? false;
    cpu.setU32(VBLANKS, f.overran ? 2 : 0);
    spent = 0;
    if (!f.movie && !hook(SHOW)) shows.push(`game ${buffer}`);
    cpu.setU32(VBLANKS, 0);
    assert.equal(hook(SWAP), false, "the game's swap always runs");
    cpu.setU32(GFX + 4, buffer ^ 1);
    return {
      matrices: matrices.map(matrixAt),
      worlds: worlds.map(matrixAt),
      buffer,
      steps: spent,
      ...(lens && { lens: wordAt(lens) }),
    };
  };
  const clears = () => [cpu.u32(CLEARS), cpu.u32(CLEARS + 48)];
  /** Whether the game's swap still waits for its clear list. */
  const waits = () => cpu.u32(WAIT) === jalTo(SYNC);
  return {
    cpu,
    /** As a feature that puts the camera somewhere else calls it. */
    cut: () => cpu.call(g.blob.symbols.get("rf_frames60_cut")!, []),
    hook,
    frame,
    shows,
    drawn,
    delays,
    clears,
    waits,
    writeWorld,
    flushes: () => flushes,
    clocks,
    /** The setting as the player switches it in game. */
    choose: (on: boolean) => {
      cpu.setU8(saved("frames60", SAVE), on ? 2 : 1);
    },
    /** Whether photo mode's look is to take the other framebuffer than the game's own. */
    flip: () => cpu.call(blob.symbols.get("rf_frames60_flip")!, []),
    /** Photo mode draws a look over the frame, or stops. */
    look: (on: boolean) => {
      looking = on;
    },
    /** A system dialog's status, by its kind's place in `DIALOGS`. */
    dialog: (kind: number, status: number) => {
      statuses[kind] = status;
    },
  };
}

const hunter = (x: number, turn = 0): Draw => ({ model: 0x100, at: [x, 0, -500], turn });

test("a frame is drawn halfway between two of the game's, and shown a vblank before the later", () => {
  const w = world();
  // The first has none before it to go halfway to: it's drawn twice itself.
  w.frame([hunter(10)], { watch: 0 });
  assert.deepEqual(w.shows, ["game 0", "blob 1"]);
  assert.deepEqual(w.drawn, [
    { list: CLEARS, framebuffer: FRAMEBUFFERS[1] },
    { list: head(0), seen: [10, 0, -500] },
  ]);
  // The game's goes in the framebuffer on screen, which the in-between frame is about to replace.
  assert.deepEqual(w.clears(), [FRAMEBUFFERS[0], FRAMEBUFFERS[0]]);
  assert.deepEqual(w.delays, []);

  // The game's own frame waits for the vblank the in-between one shows at.
  const second = w.frame([hunter(20)], { watch: 0 });
  assert.equal(w.delays.length, 3);
  assert.deepEqual(w.shows.slice(2), ["blob 0", "blob 1"]);
  assert.deepEqual(w.drawn.slice(2), [
    { list: CLEARS, framebuffer: FRAMEBUFFERS[1] },
    { list: head(1), seen: [15, 0, -500] },
  ]);
  assert.deepEqual(second.matrices, [[20, 0, -500]], "the list is the game's again");

  w.frame([hunter(40)], { watch: 0 });
  assert.deepEqual(w.shows.slice(4), ["blob 0", "blob 1"]);
  assert.deepEqual(w.drawn.at(-1), { list: head(0), seen: [30, 0, -500] });
});

test("the clock is raised once while it's on, and put back when it's switched off", () => {
  const w = world();
  for (let k = 0; k < 3; k++) w.frame([hunter(k)]);
  assert.deepEqual(w.clocks, ["333/166"]);
  w.choose(false);
  for (let k = 0; k < 3; k++) w.frame([hunter(k)]);
  assert.deepEqual(w.clocks, ["333/166", "222/111"]);
  w.choose(true);
  w.frame([hunter(0)]);
  assert.deepEqual(w.clocks.slice(2), ["333/166"]);
});

test("the clock is the game's own while it has never been on", () => {
  const w = world({ on: false });
  for (let k = 0; k < 3; k++) w.frame([hunter(k)]);
  assert.deepEqual(w.clocks, []);
});

test("a save loaded with it off puts back the clock the last one raised", () => {
  const first = world();
  first.frame([hunter(0)]);
  const w = world({ after: first, on: false });
  for (let k = 0; k < 3; k++) w.frame([hunter(k)]);
  assert.deepEqual(w.clocks, ["222/111"]);
});

test("a turn goes halfway too", () => {
  const w = world();
  w.frame([hunter(10, 0)]);
  w.frame([hunter(10, 30)], { watch: 0 });
  assert.deepEqual(w.drawn.at(-1)!.seen, [10, 0, -500]);
});

test("on a still screen each frame is drawn twice, so 60 doesn't drop to 30", () => {
  const w = world();
  for (let k = 0; k < 3; k++) w.frame([hunter(10)], { watch: 0 });
  assert.equal(w.drawn.length, 6);
  assert.deepEqual(w.drawn.at(-1)!.seen, [10, 0, -500]);
  assert.deepEqual(w.shows, ["game 0", "blob 1", "blob 0", "blob 1", "blob 0", "blob 1"]);
  // None of the game's is drawn in a framebuffer that stays on screen.
  assert.deepEqual(w.clears(), [FRAMEBUFFERS[0], FRAMEBUFFERS[0]]);
});

test("a cut has nothing halfway, and is drawn twice: a jump too far, or a turn past 45 degrees", () => {
  const far = world();
  far.frame([hunter(10)]);
  far.frame([hunter(900)], { watch: 0 });
  assert.equal(far.drawn.length, 4);
  assert.deepEqual(far.drawn.at(-1)!.seen, [900, 0, -500]);

  // What did move halfway is put back before the cut is drawn.
  const most = (x: number): Draw[] => [
    { model: 0x100, at: [x, 0, -500] },
    { model: 0x200, at: [x * 100, 0, -500] },
  ];
  far.frame(most(0));
  far.frame(most(10), { watch: 0 });
  assert.deepEqual(far.drawn.at(-1)!.seen, [10, 0, -500]);

  const turned = world();
  turned.frame([hunter(10, 0)]);
  turned.frame([hunter(10, 60)]);
  assert.equal(turned.drawn.length, 4);

  // One model put somewhere else among others that only moved stays where it is.
  const one = world();
  const others = (x: number) =>
    [1, 2, 3, 4].map((k) => ({ model: k * 0x100, at: [x, k, -500] }) as Draw);
  one.frame([...others(10), { model: 0x900, at: [0, 0, -500] }]);
  one.frame([...others(20), { model: 0x900, at: [900, 0, -500] }], { watch: 4 });
  assert.deepEqual(one.drawn.at(-1)!.seen, [900, 0, -500]);
  one.frame([...others(30), { model: 0x900, at: [900, 0, -500] }], { watch: 0 });
  assert.deepEqual(one.drawn.at(-1)!.seen, [25, 1, -500]);
});

/** A monster spinning on the spot as it walks, its bones past 45 degrees a frame, and scenery beside it. */
const spinning = (x: number, turn: number): Draw[] => [
  { model: 0x100, tag: 0x1000, at: [x, 0, 0], turn, place: [x, 0, -500] },
  { model: 0x200, at: [x, 1, 0], turn },
  { model: 0x300, at: [x, 2, 0] },
  { model: 0x900, tag: 0x2000, at: [0, 0, 0], place: [x, 50, -900] },
];

test("a monster that spins too fast to go halfway isn't a cut: the rest still goes halfway", () => {
  const seen = (f: { watch?: number; see?: number }) => {
    const w = world();
    w.frame(spinning(0, 0), { camera: 0 });
    w.frame(spinning(10, 60), { camera: 10 });
    const put = w.frame(spinning(20, 120), { camera: 20, ...f });
    assert.deepEqual(put.matrices[2], [20, 2, 0], "the list is the game's again");
    return w.drawn.at(-1)!;
  };
  assert.deepEqual(seen({ see: 1 }).placed, [15, 50, -900], "the scenery");
  assert.deepEqual(seen({ see: 0 }).placed, [15, 0, -500], "the monster, as one");
  // Its bones keep the later frame's pose, those that could go halfway too.
  assert.deepEqual(seen({ watch: 0 }).seen, [20, 0, 0]);
  assert.deepEqual(seen({ watch: 2 }).seen, [20, 2, 0]);
});

test("a body of several models keeps its pose whole, and one with a few fast bones doesn't", () => {
  const body = (x: number, turn: number, still: number): Draw[] => [
    { model: 0x100, tag: 0x1000, at: [x, 0, 0], turn, place: [0, 0, -500] },
    { model: 0x200, tag: 0x1000, at: [x, 1, 0], place: [0, 0, -500] },
    ...Array.from(
      { length: still },
      (_, k) => ({ model: 0x300 + k * 0x100, at: [x, 2, 0] }) as Draw,
    ),
  ];
  for (const [still, x] of [
    [0, 20],
    [6, 15],
  ] as const) {
    const w = world();
    w.frame(body(0, 0, still), { camera: 0 });
    w.frame(body(10, 60, still), { camera: 0 });
    w.frame(body(20, 120, still), { camera: 0, watch: 1 });
    assert.deepEqual(w.drawn.at(-1)!.seen, [x, 1, 0], `${still} more bones`);
  }
});

test("the camera swinging round the hunter isn't a cut, however far back it is", () => {
  const draws = (x: number): Draw[] => [
    { model: 0x100, tag: 0x1000, at: [x, 0, 0], place: [0, 0, -735] },
  ];
  for (const back of [220, 490, 735]) {
    for (const [facing, x] of [
      [44, 15],
      [46, 20],
    ] as const) {
      const w = world();
      w.frame(draws(0), { camera: 0, back });
      w.frame(draws(10), { camera: 0, back });
      w.frame(draws(20), { camera: 0, back, facing, watch: 0 });
      assert.deepEqual(w.drawn.at(-1)!.seen, [x, 0, 0], `${facing} degrees from ${back} back`);
    }
  }
});

test("a list as full as is kept goes halfway to its last model", () => {
  // 1,536 matrices and 384 world matrices beside them.
  const draws = (at: number): Draw[] =>
    Array.from({ length: 384 }, (_, k) => ({
      model: 0x100,
      tag: 0x1000 + k,
      at: [at, 0, 0],
      bones: 4,
      place: [at, 0, -500],
    }));
  const w = world();
  w.frame(draws(0), { camera: 0 });
  w.frame(draws(10), { camera: 0 });
  w.frame(draws(20), { camera: 0, watch: 383, see: 383 });
  assert.deepEqual(w.drawn.at(-1)!.seen, [15, 0, 0]);
  assert.deepEqual(w.drawn.at(-1)!.placed, [15, 0, -500]);
});

test("a copy whose bones are said to be still goes halfway in place, and fills nothing", () => {
  const draws = (at: number): Draw[] => [
    { model: 0x100, tag: 0x1000, at: [at, 0, 0], place: [at, 0, -500] },
    ...Array.from({ length: 4 }, (_, k) => ({
      ...(k === 0 && { raw: 0x00534801 }), // RF_FRAME_STILL
      model: 0x100,
      tag: 0x2000 + k,
      at: [at, 0, 0] as [number, number, number],
      bones: 500,
      place: [at, 1, -500] as [number, number, number],
    })),
    // RF_FRAME_MOVING
    { raw: 0x00534800, model: 0x100, tag: 0x3000, at: [at, 0, 0], place: [at, 2, -500] },
  ];
  const last = (watch: number) => {
    const w = world();
    for (const at of [0, 10]) w.frame(draws(at), { camera: 0 });
    w.frame(draws(20), { camera: 0, watch, see: watch });
    return w.drawn.at(-1)!;
  };
  assert.deepEqual(last(0).seen, [15, 0, 0]);
  assert.deepEqual(last(5).seen, [15, 0, 0], "one after them");
  assert.deepEqual(last(2).placed, [15, 1, -500]);
  assert.deepEqual(last(2).seen, [20, 0, 0], "its pose is the later frame's");
});

test("a feature's cut has nothing halfway, once, from the first list with its view", () => {
  const w = world();
  const draws = (x: number): Draw[] => [
    { model: 0x100, tag: 0x1000, at: [x, 0, 0], place: [x, 0, -500] },
  ];
  w.frame(draws(0), { camera: 0 });
  w.frame(draws(10), { camera: 0 });
  w.cut();
  w.frame(draws(20), { camera: 0, watch: 0 });
  assert.deepEqual(w.drawn.at(-1)!.seen, [20, 0, 0], "the cut");
  w.frame(draws(30), { camera: 0, watch: 0 });
  assert.deepEqual(w.drawn.at(-1)!.seen, [25, 0, 0], "the frame after");
});

/** What the last frame's draw `watch` was drawn with in between, as `draws` spins 60 degrees a frame. */
const inBetween = (draws: (x: number, turn: number) => Draw[], watch: number) => {
  const w = world();
  w.frame(draws(0, 0), { camera: 0 });
  w.frame(draws(10, 60), { camera: 0 });
  w.frame(draws(20, 120), { camera: 0, watch });
  return w.drawn.at(-1)!.seen;
};

test("a wound's copy of a monster's mesh keeps the pose the monster does, under its own tag", () => {
  // The copy leaves out what's drawn with another texture: here, the part that turns too fast.
  const draws = (x: number, turn: number): Draw[] => [
    { model: 0x100, tag: 0x1000, at: [x, 0, 0], turn, place: [0, 0, -500] },
    { model: 0x200, at: [x, 1, 0] },
    { model: 0x200, tag: 0x3000, at: [x, 1, 0], place: [0, 0, -500] },
  ];
  assert.deepEqual(inBetween(draws, 1), [20, 1, 0], "the monster");
  assert.deepEqual(inBetween(draws, 2), [20, 1, 0], "the wound");
});

test("a body's models keep their pose whichever of them turns too fast", () => {
  const draws = (x: number, turn: number): Draw[] => [
    { model: 0x100, tag: 0x1000, at: [x, 0, 0], place: [0, 0, -500] },
    { model: 0x200, tag: 0x1000, at: [x, 1, 0], turn, place: [0, 0, -500] },
  ];
  assert.deepEqual(inBetween(draws, 0), [20, 0, 0]);
});

test("a model isn't held to another's spin for having its tag", () => {
  const draws = (x: number, turn: number): Draw[] => [
    { model: 0x100, tag: 0x1000, at: [x, 0, 0], turn, place: [0, 0, -500] },
    { model: 0x200, tag: 0x1000, at: [x, 1, 0], place: [400, 0, -500] },
  ];
  assert.deepEqual(inBetween(draws, 1), [15, 1, 0]);
});

test("a camera that jumps or turns past 45 degrees is a cut, whatever the models did", () => {
  const models = (x: number): Draw[] => [
    { model: 0x100, tag: 0x1000, at: [x, 0, 0], place: [x, 0, -500] },
  ];
  for (const [camera, facing, x] of [
    [30, 0, 15],
    [30, 30, 15],
    [500, 0, 20],
    [30, 60, 20],
    [30, 180, 20],
  ] as const) {
    const w = world();
    w.frame(models(0), { camera: 0 });
    w.frame(models(10), { camera: 0 });
    w.frame(models(20), { camera, facing, watch: 0 });
    assert.deepEqual(w.drawn.at(-1)!.seen, [x, 0, 0], `${camera} on, turned ${facing}`);
  }
});

test("a draw that's new stays as it is, and one after a draw that's gone is still found", () => {
  const w = world();
  const a = { model: 0x100, at: [10, 0, -500] } as Draw;
  const gone = { model: 0x200, at: [50, 0, -500] } as Draw;
  const b = (x: number) => ({ model: 0x300, at: [x, 0, -500] }) as Draw;
  w.frame([a, gone, b(10)]);
  w.frame([a, b(20)], { watch: 1 });
  assert.deepEqual(w.drawn.at(-1)!.seen, [15, 0, -500]);

  const fresh = { model: 0x400, at: [70, 0, -500] } as Draw;
  w.frame([a, fresh, b(40)], { watch: 1 });
  assert.deepEqual(w.drawn.at(-1)!.seen, [70, 0, -500]);
  const last = w.frame([a, fresh, b(60)], { watch: 2 });
  assert.deepEqual(w.drawn.at(-1)!.seen, [50, 0, -500]);
  assert.deepEqual(last.matrices, [
    [10, 0, -500],
    [70, 0, -500],
    [60, 0, -500],
  ]);
});

/** `n` frames of a hunter walking on from `x`. */
const walk = (w: ReturnType<typeof world>, x: number, n: number) => {
  for (let k = 0; k < n; k++) w.frame([hunter(x + k * 10)]);
};

test("an in-between frame too late for its vblank isn't shown, and the next frame has one again", () => {
  const w = world();
  w.frame([hunter(0)]);
  w.frame([hunter(10)], { late: true });
  assert.equal(w.drawn.length, 4);
  assert.deepEqual(w.shows, ["game 0", "blob 1", "blob 0"]);
  const waited = w.delays.length;
  w.frame([hunter(20)]);
  assert.equal(w.delays.length, waited, "the game's frame doesn't wait for one that isn't coming");
  assert.equal(w.drawn.length, 6);
  assert.deepEqual(
    w.shows.slice(3),
    ["blob 1", "blob 0"],
    "the game's frame, then the next in-between one",
  );
  // Misses in a row don't stop them: that's the player's to choose, with the option.
  for (let k = 0; k < 10; k++) w.frame([hunter(30 + k * 10)], { late: true });
  assert.equal(w.drawn.length, 26);
  w.frame([hunter(200)]);
  assert.equal(w.drawn.length, 28);
});

test("a frame of the game's that runs long still gets its in-between one", () => {
  const w = world();
  walk(w, 0, 2);
  assert.equal(w.drawn.length, 4);
  for (let k = 0; k < 5; k++) w.frame([hunter(20 + k * 10)], { overran: true });
  assert.equal(w.drawn.length, 14);
});

test("the game's wait for its clear list is out while this is on, and back when it's off", () => {
  const w = world();
  assert.equal(w.waits(), true);
  walk(w, 0, 3);
  assert.equal(w.waits(), false);
  assert.equal(w.flushes(), 1);
  w.cpu.setU8(saved("frames60", SAVE), 1);
  w.frame([hunter(30)]);
  assert.equal(w.waits(), true);
  assert.equal(w.flushes(), 2);

  const off = world({ on: false });
  walk(off, 0, 3);
  assert.equal(off.waits(), true);
  assert.equal(off.flushes(), 0);
});

test("while photo mode draws a look over the frame, the frame start is the game's own", () => {
  const w = world({ photo: true });
  walk(w, 0, 2);
  assert.equal(w.drawn.length, 4);
  w.look(true);
  walk(w, 30, 4);
  assert.equal(w.drawn.length, 4);
  assert.deepEqual([...w.clears()].sort(), FRAMEBUFFERS);
  assert.equal(w.waits(), true);
  w.look(false);
  walk(w, 70, 2);
  assert.equal(w.drawn.length, 8);
});

test("while a system dialog is open, the frame start is the game's own", () => {
  // Each kind: the connect's, a message's, the keyboard's.
  for (const kind of [0, 1, 2]) {
    const w = world();
    walk(w, 0, 2);
    assert.equal(w.drawn.length, 4);
    // Shut, or none of that kind open: frames in between go on.
    w.dialog(kind, 0);
    walk(w, 30, 2);
    assert.equal(w.drawn.length, 8);
    // Started, running, finished and shutting down: none.
    for (const status of [1, 2, 3, 4]) {
      w.dialog(kind, status);
      walk(w, 50 + status * 20, 2);
      assert.equal(w.drawn.length, 8, `dialog ${kind} at status ${status}`);
    }
    assert.deepEqual([...w.clears()].sort(), FRAMEBUFFERS);
    assert.equal(w.waits(), true);
    w.dialog(kind, 0x80110005 | 0);
    walk(w, 200, 2);
    assert.equal(w.drawn.length, 12);
  }
});

test("while a movie shows its own pictures, the frame start is the game's own", () => {
  // From either order of the framebuffers: an odd and an even number of frames before it.
  for (const before of [2, 3]) {
    const w = world();
    walk(w, 0, before);
    const drawn = w.drawn.length;
    const shows = w.shows.length;
    for (let k = 0; k < 4; k++) w.frame([hunter(40)], { movie: true });
    assert.equal(w.drawn.length, drawn);
    assert.equal(w.shows.length, shows);
    assert.deepEqual(w.clears(), FRAMEBUFFERS);
    assert.equal(w.flip(), 0);
    assert.equal(w.waits(), true);
    walk(w, 50, 2);
    assert.equal(w.drawn.length, drawn + 4);
  }
});

test("before a save has loaded, the setting is that of the character last saved", () => {
  const SELECT = 0x09a06a90;
  const FILE = 0x09300000;
  /** The save file's slot `slot`, from 1, as the save's own addresses would have it. */
  const slotAsSave = (slot: number) => FILE + 0x1000 + (slot - 1) * 0x6b100 - 0x4a0;
  const w = world({ on: false, reason: RF.RF_BOOT! });
  const { cpu } = w;
  const magicAt = (slot: number) => saved("magic", slotAsSave(slot));
  walk(w, 0, 2);
  assert.equal(w.drawn.length, 0, "no file read yet: the disc's");
  cpu.setU32(SELECT_AT, SELECT);
  cpu.setU32(SELECT + 0x94c, FILE);
  cpu.setU32(FILE + 0x24, 2);
  cpu.setU8(saved("frames60", slotAsSave(2)), 2);
  walk(w, 20, 2);
  assert.equal(w.drawn.length, 0, "a slot with no Whetstone data, or not read whole");
  cpu.setU32(magicAt(2), RF.RF_SAVE_DATA_MAGIC!);
  walk(w, 40, 2);
  assert.equal(w.drawn.length, 4);
  // The file let go of: as it was.
  cpu.setU32(SELECT_AT, 0);
  walk(w, 60, 2);
  assert.equal(w.drawn.length, 8);
  // Another character saved last, with it off.
  cpu.setU32(SELECT_AT, SELECT);
  cpu.setU32(FILE + 0x24, 1);
  cpu.setU32(magicAt(1), RF.RF_SAVE_DATA_MAGIC!);
  cpu.setU8(saved("frames60", slotAsSave(1)), 1);
  walk(w, 80, 2);
  assert.equal(w.drawn.length, 8);
  // No slot saved yet, or one there isn't.
  for (const last of [0, 4]) {
    cpu.setU32(FILE + 0x24, last);
    walk(w, 100, 1);
    assert.equal(w.drawn.length, 8);
  }
});

test("off, the game's frame start is its own", () => {
  const w = world({ on: false });
  for (let k = 0; k < 4; k++) w.frame([hunter(k * 10)]);
  assert.deepEqual(w.shows, ["game 0", "game 1", "game 0", "game 1"]);
  assert.deepEqual(w.drawn, []);
  assert.deepEqual(w.clears(), FRAMEBUFFERS);
});

test("the save's setting goes before the disc's, and switching it off gives the clear lists back", () => {
  const w = world({ on: false });
  const field = saved("frames60", SAVE);
  w.frame([hunter(0)]);
  w.cpu.setU8(field, 2);
  w.frame([hunter(10)]);
  assert.equal(w.drawn.length, 2);
  assert.deepEqual(w.clears(), [FRAMEBUFFERS[1], FRAMEBUFFERS[1]]);

  // Each framebuffer is in a clear list again, in the order that keeps the game's frames off the screen.
  w.cpu.setU8(field, 1);
  w.frame([hunter(30)]);
  assert.deepEqual(w.clears(), [FRAMEBUFFERS[1], FRAMEBUFFERS[0]]);
  w.frame([hunter(40)]);
  w.frame([hunter(50)]);
  assert.equal(w.drawn.length, 2);
  assert.deepEqual(w.shows.slice(-2), ["blob 0", "blob 1"]);

  const on = world();
  on.cpu.setU8(saved("frames60", SAVE), 1);
  on.frame([hunter(0)]);
  on.frame([hunter(10)]);
  assert.deepEqual(on.drawn, []);
});

test("standing aside, the game draws into the framebuffer that isn't on screen", () => {
  const w = world();
  const field = saved("frames60", SAVE);
  // One in-between frame leaves the game's buffers and the framebuffers out of step.
  walk(w, 0, 1);
  assert.deepEqual(w.shows, ["game 0", "blob 1"]);
  w.cpu.setU8(field, 1);
  w.frame([hunter(20)]);
  // The swap goes on to buffer 0, whose framebuffer is on screen: the list goes into 1.
  assert.deepEqual(w.clears(), [FRAMEBUFFERS[1], FRAMEBUFFERS[0]]);
  assert.equal(w.flip(), 1);
  walk(w, 30, 4);
  assert.deepEqual(w.shows.slice(2), ["blob 0", "blob 1", "blob 0", "blob 1", "blob 0"]);
  assert.deepEqual(w.clears(), [FRAMEBUFFERS[1], FRAMEBUFFERS[0]]);
  assert.equal(w.drawn.length, 2);
  // On again from there, and off in step: the game's own order, and its own show.
  w.cpu.setU8(field, 2);
  walk(w, 70, 3);
  assert.equal(w.drawn.length, 8);
  w.cpu.setU8(field, 1);
  walk(w, 100, 3);
  assert.deepEqual(w.clears(), FRAMEBUFFERS);
  assert.equal(w.flip(), 0);
  assert.deepEqual(w.shows.slice(-2), ["game 0", "game 1"]);
});

test("read again at a save's load, it takes the game up as the last one left it", () => {
  const first = world();
  walk(first, 0, 3);
  assert.equal(first.waits(), false);
  const [into] = first.clears();
  // On: the writer still jumps here, and what it replaced is known from the disc.
  const w = world({ after: first });
  const tagged = w.writeWorld(0x09123450);
  assert.deepEqual(tagged.words, [TAG | ((0x09123450 >>> 2) & 0x7fffff), 0x3a000000, 0x3b000000]);
  assert.equal(w.flushes(), 0);
  // The frame being drawn is in the one framebuffer both clear lists name, and is shown from there.
  w.frame([hunter(30)]);
  assert.deepEqual(w.shows[0], `blob ${FRAMEBUFFERS.indexOf(into!)}`);
  walk(w, 40, 2);
  assert.equal(w.drawn.length, 6);
  w.cpu.setU8(saved("frames60", SAVE), 1);
  walk(w, 60, 2);
  assert.equal(w.waits(), true);
  assert.deepEqual([w.cpu.u32(WORLD), w.cpu.u32(WORLD + 4)], WORLD_SIGNATURE.slice(0, 2));
  assert.deepEqual(w.writeWorld(0x09123450).words, [0x3a000000, 0x3b000000, 0x3b000000]);
  assert.deepEqual([...w.clears()].sort(), [...FRAMEBUFFERS].sort());

  // Off and out of step: the show is still made from here.
  const aside = world();
  walk(aside, 0, 1);
  aside.cpu.setU8(saved("frames60", SAVE), 1);
  aside.frame([hunter(20)]);
  assert.deepEqual(aside.clears(), [FRAMEBUFFERS[1], FRAMEBUFFERS[0]]);
  const again = world({ after: aside, on: false });
  assert.equal(again.flip(), 1);
  walk(again, 30, 2);
  // Buffer 0's list was drawn into framebuffer 1, and the next the other way round.
  assert.deepEqual(again.shows, ["blob 1", "blob 0"]);
  assert.deepEqual(again.clears(), [FRAMEBUFFERS[1], FRAMEBUFFERS[0]]);
});

test("a list the GE doesn't take isn't shown, and the next frame has one again", () => {
  const w = world();
  w.frame([hunter(0)]);
  w.frame([hunter(10)], { refused: true });
  // Only the frame before's own show: the game's frame goes where it would with no in-between one.
  assert.deepEqual(w.shows, ["game 0", "blob 1", "blob 0"]);
  assert.deepEqual(w.clears(), [FRAMEBUFFERS[1], FRAMEBUFFERS[1]]);
  w.frame([hunter(20)]);
  assert.deepEqual(
    w.shows.slice(3),
    ["blob 1", "blob 0"],
    "the game's frame, then the next in-between one",
  );
  assert.equal(w.drawn.length, 4);
});

test("a list that sets a framebuffer of its own has no in-between frame", () => {
  const w = world();
  walk(w, 0, 2);
  assert.equal(w.drawn.length, 4);
  w.frame([{ ...hunter(20), raw: 0x9c044000 }]);
  assert.equal(w.drawn.length, 4);
  // Nor when it's past what's kept.
  const crowd = Array.from(
    { length: 300 },
    (_, k) => ({ model: 0x100 + k * 4, at: [0, k, -500] }) as Draw,
  );
  w.frame([...crowd, { ...hunter(20), raw: 0x9c044000 }]);
  assert.equal(w.drawn.length, 4);
  walk(w, 30, 1);
  assert.equal(w.drawn.length, 6);
});

test("another call through hook 8 is left to the game", () => {
  const w = world();
  assert.equal(w.hook(OTHER_CALL), false);
  assert.deepEqual(w.shows, []);
  assert.deepEqual(w.clears(), FRAMEBUFFERS);
});

// --- Tagged models ---

/** A model of its own: tagged, with a world matrix at `x` and one bone. */
const model = (tag: number, x: number, o: { mesh?: number; bone?: number } = {}): Draw => ({
  model: o.mesh ?? 0x100,
  at: [o.bone ?? 0, 0, 0],
  tag,
  place: [x, 0, -500],
});

test("on, the game's world matrix writer tags what it writes; off, it's the game's again", () => {
  const w = world();
  assert.deepEqual(w.writeWorld(0x09123450).words, [0x3a000000, 0x3b000000, 0x3b000000]);
  walk(w, 0, 2);
  assert.equal(w.cpu.u32(WORLD) >>> 26, 2, "a jump");
  assert.equal(w.cpu.u32(WORLD + 4), 0);
  const tagged = w.writeWorld(0x09123450);
  assert.deepEqual(tagged.words, [TAG | ((0x09123450 >>> 2) & 0x7fffff), 0x3a000000, 0x3b000000]);
  assert.equal(tagged.next, SCRATCH + 14 * 4);
  w.cpu.setU8(saved("frames60", SAVE), 1);
  w.frame([hunter(30)]);
  assert.deepEqual([w.cpu.u32(WORLD), w.cpu.u32(WORLD + 4)], WORLD_SIGNATURE.slice(0, 2));
  assert.deepEqual(w.writeWorld(0x09123450).words, [0x3a000000, 0x3b000000, 0x3b000000]);
});

test("a writer that doesn't start as the game's is left alone", () => {
  const w = world();
  w.cpu.setU32(WORLD, 0x08212345);
  walk(w, 0, 3);
  assert.equal(w.cpu.u32(WORLD), 0x08212345);
  assert.equal(w.drawn.length, 6, "and the frames between are drawn without tags");
});

test("a tagged model goes halfway to its own last frame, wherever that drew it", () => {
  const w = world();
  w.frame([model(1, 0, { bone: 10 }), model(2, 400, { bone: 50 })]);
  // The same mesh twice, the other way round: by its draws alone each would be the other.
  const next = w.frame([model(2, 420, { bone: 60 }), model(1, 20, { bone: 30 })], {
    see: 0,
    watch: 1,
  });
  assert.deepEqual(w.drawn.at(-1)!.placed, [410, 0, -500]);
  assert.deepEqual(w.drawn.at(-1)!.seen, [20, 0, 0]);
  assert.deepEqual(next.worlds, [
    [420, 0, -500],
    [20, 0, -500],
  ]);
});

test("models that share a tag pair by where the camera's move says each was", () => {
  // Scenery 30 apart, written from one matrix on the stack; the camera moves 20 and the first is gone.
  const scenery = (xs: number[]) => xs.map((x) => model(7, x));
  const w = world();
  walk(w, 0, 2);
  w.frame([hunter(20), ...scenery([0, 30, 60])], { camera: 0 });
  w.frame([hunter(30), ...scenery([50, 80])], { camera: 20, see: 0 });
  assert.deepEqual(w.drawn.at(-1)!.placed, [40, 0, -500]);
  w.frame([hunter(40), ...scenery([70, 100])], { camera: 40, see: 1 });
  assert.deepEqual(w.drawn.at(-1)!.placed, [90, 0, -500]);

  // With no camera to go by, it's the nearest to where each is now.
  const blind = world();
  blind.frame(scenery([0, 30, 60]));
  blind.frame(scenery([50, 80]), { see: 0 });
  assert.deepEqual(blind.drawn.at(-1)!.placed, [55, 0, -500]);
});

test("scenery coming into view as the camera turns isn't drawn halfway to another piece", () => {
  // The Volcano's lava: pieces of one mesh under one tag. The camera moves 20 between two frames.
  const scenery = (xs: number[], mesh?: number) => xs.map((x) => model(7, x, { mesh }));
  const between = (was: readonly Draw[], now: readonly Draw[], see: number) => {
    const w = world();
    walk(w, 0, 2);
    w.frame([hunter(20), ...was], { camera: 0 });
    w.frame([hunter(30), ...now], { camera: 20, see });
    return w.drawn.at(-1)!.placed;
  };
  // The piece at 0 goes out of view and one at 330 comes in, listed before the piece at 420, which was at 400.
  const turned = [scenery([0, 400]), scenery([330, 420])] as const;
  assert.deepEqual(between(...turned, 0), [320, 0, -500], "the new piece moves with the camera");
  assert.deepEqual(between(...turned, 1), [410, 0, -500], "the other keeps its own");
  // Nor one far from any piece, nor one near the piece going out: neither is the same piece.
  assert.deepEqual(between(scenery([0, 600]), scenery([330, 620]), 0), [320, 0, -500]);
  assert.deepEqual(between(scenery([0, 400]), scenery([80, 420]), 0), [70, 0, -500]);
  // Far from the camera a matrix's place is rounded by more than a few units, and still stood still.
  assert.deepEqual(between(scenery([0, 1_000_000]), scenery([330, 1_000_020]), 0), [320, 0, -500]);

  // What moves under a shared tag pairs as ever, however far, after what stood still: with nothing of its
  // mesh still, or with only another mesh still.
  assert.deepEqual(between(scenery([0, 1000]), scenery([170, 1130]), 0), [85, 0, -500]);
  assert.deepEqual(between(scenery([0, 1000]), scenery([170, 1130]), 1), [1065, 0, -500]);
  const mixed = [
    [...scenery([0], 0x200), ...scenery([400])],
    [...scenery([170], 0x200), ...scenery([420])],
  ] as const;
  assert.deepEqual(between(...mixed, 0), [85, 0, -500]);

  // With no camera to go by, nothing is known to have stood still: the nearest to where each is now.
  const blind = world();
  blind.frame(scenery([0, 400]));
  blind.frame(scenery([330, 400]), { see: 0 });
  assert.deepEqual(blind.drawn.at(-1)!.placed, [365, 0, -500]);
});

test("models that share a tag pair by where each was, not by what they draw", () => {
  // The Felyne Kitchen's chicks: one tag, scaled thousands of times, each drawing one of a few meshes as it
  // moves, and squashing. The first turns a little and takes up the mesh the second draws.
  const chick = (x: number, mesh: number, scale: number, facing: number): Draw => ({
    model: mesh,
    at: [0, 0, 0],
    tag: 9,
    place: [x, 0, -500],
    scale,
    facing,
  });
  const w = world();
  w.frame([chick(0, 0x200, 5000, 0), chick(40, 0x300, 5000, 30)]);
  const next = w.frame([chick(4, 0x300, 4500, 8), chick(42, 0x300, 5000, 30)], { see: 0 });
  assert.deepEqual(w.drawn.at(-1)!.placed, [2, 0, -500]);
  assert.deepEqual(next.worlds[0], [4, 0, -500]);
  w.frame([chick(8, 0x300, 4500, 16), chick(44, 0x300, 5000, 30)], { see: 1 });
  assert.deepEqual(w.drawn.at(-1)!.placed, [43, 0, -500]);
});

test("a model isn't drawn halfway to another mesh's that's many times its size", () => {
  // Wyvern's Fire: flames of two meshes under one tag, at one place, each mesh with a scale of its own.
  const flame = (x: number, mesh: number, scale: number): Draw => ({
    model: mesh,
    at: [0, 0, 0],
    tag: 9,
    place: [x, 0, -1277],
    scale,
  });
  const between = (was: Draw[], now: Draw[], see = 0) => {
    const w = world();
    w.frame(was);
    w.frame(now, { see });
    const { placed, scale } = w.drawn.at(-1)!;
    return [placed![0], scale];
  };
  const big = flame(0, 0x200, 22_000);
  const small = flame(40, 0x300, 2000);
  assert.deepEqual(between([big], [small]), [40, 2000], "from a bigger one");
  assert.deepEqual(between([small], [big]), [0, 22_000], "from a smaller one");
  assert.deepEqual(between([flame(0, 0x200, 2400)], [small]), [20, 2200], "one about its size");
  assert.deepEqual(between([flame(0, 0x300, 400)], [small]), [20, 1200], "its own mesh, growing");

  // Nor to the next of its own mesh, which is another flame and keeps its own halfway.
  const was = [big, flame(250, 0x300, 2000)];
  const now = [flame(5, 0x300, 2000), flame(260, 0x300, 2000)];
  assert.deepEqual(between(was, now, 0), [5, 2000]);
  assert.deepEqual(between(was, now, 1), [255, 2000]);

  // With the camera known, moving 20 between the two: the new one moves with it.
  const w = world();
  walk(w, 0, 2);
  w.frame([hunter(20), ...was], { camera: 0 });
  w.frame([hunter(30), ...now], { camera: 20, see: 0 });
  assert.deepEqual([w.drawn.at(-1)!.placed![0], w.drawn.at(-1)!.scale], [-5, 2000]);

  // Two that move past each other keep their own, whichever is listed first, with the camera known or not.
  for (const turn of [0, 1]) {
    const order = (draws: Draw[]) => (turn ? draws.reverse() : draws);
    const passing = () => order([flame(15, 0x300, 2000), flame(2, 0x200, 22_000)]);
    assert.deepEqual(between([big, small], passing(), turn), [27.5, 2000]);
    assert.deepEqual(between([big, small], passing(), 1 - turn), [1, 22_000]);
    const seen = world();
    walk(seen, 0, 2);
    seen.frame([hunter(20), big, small], { camera: 0 });
    seen.frame([hunter(30), ...order([flame(30, 0x300, 2000), flame(26, 0x200, 22_000)])], {
      camera: 20,
      see: turn,
    });
    assert.deepEqual([seen.drawn.at(-1)!.placed![0], seen.drawn.at(-1)!.scale], [35, 2000]);
  }
});

test("a model with none to pair with moves with the camera, as if it stood still", () => {
  const w = world();
  walk(w, 0, 2);
  w.frame([hunter(20), model(1, 100)], { camera: 0 });
  w.frame([hunter(30), model(1, 120), model(2, 520)], { camera: 20, see: 1 });
  assert.deepEqual(w.drawn.at(-1)!.placed, [510, 0, -500]);
  // And one put somewhere else: it isn't drawn halfway there.
  const jumped = w.frame([hunter(40), model(1, 140), model(2, 1500)], { camera: 40, see: 1 });
  assert.deepEqual(w.drawn.at(-1)!.placed, [1490, 0, -500]);
  assert.deepEqual(jumped.worlds[1], [1500, 0, -500]);

  const blind = world();
  blind.frame([model(1, 100)]);
  blind.frame([model(1, 120), model(2, 520)], { see: 1 });
  assert.deepEqual(blind.drawn.at(-1)!.placed, [520, 0, -500]);

  // Nor with two cameras in a frame: neither says where every model was.
  const two = world();
  walk(two, 0, 2);
  two.frame([hunter(20), model(1, 100)], { camera: 0 });
  two.frame([hunter(30), model(1, 120), model(2, 520)], { camera: 20, second: 300, see: 1 });
  assert.deepEqual(two.drawn.at(-1)!.placed, [520, 0, -500]);
});

test("a list built after frames that went without doesn't pass for one with a known camera", () => {
  const w = world();
  walk(w, 0, 2);
  // Three frames standing aside for a system dialog, with the camera moving on.
  w.dialog(0, 1);
  w.frame([hunter(20)], { camera: 0 });
  w.frame([hunter(30)], { camera: 20 });
  w.frame([hunter(40)], { camera: 40 });
  w.dialog(0, 0x80110005 | 0);
  // No world matrix written by the game this frame: its camera isn't the one from the rest.
  w.frame([hunter(50), model(2, 520)]);
  w.frame([hunter(60), model(2, 540), model(3, 900)], { camera: 80, see: 1 });
  assert.deepEqual(w.drawn.at(-1)!.placed, [900, 0, -500]);
});

test("a tagged model's part that calls another list keeps its bones' halfway", () => {
  const w = world();
  w.frame([model(1, 100, { bone: 10, mesh: 0x100 })]);
  w.frame([model(1, 100, { bone: 20, mesh: 0x200 })], { watch: 0 });
  assert.deepEqual(w.drawn.at(-1)!.seen, [15, 0, 0]);
  // Another mesh somewhere else under the tag is another model.
  w.frame([model(1, 400, { bone: 40, mesh: 0x300 })], { watch: 0 });
  assert.deepEqual(w.drawn.at(-1)!.seen, [40, 0, 0]);
});

test("the camera's zoom goes halfway too, with nothing else moving", () => {
  const w = world();
  w.frame([hunter(10)], { lens: 1 });
  const zoomed = w.frame([hunter(10)], { lens: 2 });
  assert.equal(w.drawn.at(-1)!.lens, 1.5);
  assert.equal(zoomed.lens, 2, "the list is the game's again");
  w.frame([hunter(10)], { lens: 2 });
  assert.equal(w.drawn.at(-1)!.lens, 2);
});

test("a list with more than is kept has nothing halfway, and is drawn twice", () => {
  const w = world();
  const crowd = (x: number, n: number) =>
    Array.from({ length: n }, (_, k) => ({ model: 0x100 + k * 4, at: [x, k, -500] }) as Draw);
  const seen = (x: number, n: number) => {
    w.frame(crowd(x, n), { watch: 0 });
    return w.drawn.at(-1)!.seen![0];
  };
  seen(0, 200);
  assert.equal(seen(10, 200), 5);
  // Past the loose draws kept, for both frames it's in.
  assert.equal(seen(20, 300), 20);
  assert.equal(seen(30, 300), 30);
  assert.equal(seen(40, 200), 40);
  assert.equal(seen(50, 200), 45);
  assert.equal(w.drawn.length, 12);
});

test("a crowd of models keeps its halfway frames", () => {
  // The Pokke Farm has up to 176 models, more in a village full of other hunters.
  const w = world();
  const crowd = (x: number, n: number) =>
    Array.from({ length: n }, (_, k) => model(k + 1, x + k * 5));
  w.frame(crowd(0, 384));
  w.frame(crowd(10, 384), { see: 383 });
  assert.deepEqual(w.drawn.at(-1)!.placed, [1920, 0, -500]);
  w.frame(crowd(20, 385), { see: 0 });
  assert.deepEqual(w.drawn.at(-1)!.placed, [20, 0, -500], "one more than is kept");
});

test("draws with no matrix don't count against what's kept: a screen full of text keeps its in-between frames", () => {
  // Seen in a player's game: 1,111 draws a frame, 749 of them with no matrix, 393 the HUD's quads.
  for (const tag of [undefined, 0x123456]) {
    const w = world();
    const scene = (x: number, quads: number): Draw[] => [
      { model: 0x100, at: [x, 0, -500], ...(tag !== undefined && { tag }), quads: 600 },
      { model: 0x104, at: [x, 5, -500], quads },
    ];
    w.frame(scene(0, 1500));
    w.frame(scene(10, 1500), { watch: 1 });
    assert.deepEqual(w.drawn.at(-1)!.seen, [5, 5, -500]);
    // The text changes from frame to frame, and the draws after it are still found.
    w.frame(scene(20, 900), { watch: 1 });
    assert.deepEqual(w.drawn.at(-1)!.seen, [15, 5, -500]);
  }
});

// --- The finder ---

const SWAP_FN = VADDR + 0x1000;
const SHOW_FN = VADDR + 0x1100;
const VBLANK_FN = VADDR + 0x1200;
const FRAME_START = VADDR + 0x1300;
const WORLD_FN = VADDR + 0x1500;
const SETUP = VADDR + 0x1400;
const INFO = VADDR + 0x2000;
const TABLE = VADDR + 0x2100;
const NID_LIST = VADDR + 0x2200;
const STUBS = VADDR + 0x2300;
/** The clear lists, inside this EBOOT's file. */
const CLEAR_LISTS = VADDR + 0x2400;
const stub = (k: number) => STUBS + k * 8;

/** A stand-in EBOOT: the four routines, a frame start and a setup that call them, and the imports. */
function eboot(
  o: {
    imports?: boolean;
    dialogs?: boolean;
    frameStart?: number[];
    swap?: number[];
    world?: number[];
    clears?: number[];
  } = {},
) {
  const swap =
    o.swap ??
    SWAP_SIGNATURE.map((w, k) =>
      k === 15
        ? jalTo(stub(0))
        : k === 18
          ? jalTo(stub(1))
          : k === 4
            ? 0x3c020000 | (CLEAR_LISTS >>> 16)
            : k === 10
              ? 0x24420000 | (CLEAR_LISTS & 0xffff)
              : w,
    );
  const entry = Buffer.alloc(20);
  entry[8] = 5;
  entry.writeUInt16LE(9, 10);
  entry.writeUInt32LE(NID_LIST, 12);
  entry.writeUInt32LE(STUBS, 16);
  return elfWith(
    [
      [SWAP_FN, swap],
      [SHOW_FN, SHOW_SIGNATURE],
      [VBLANK_FN, VBLANK_SIGNATURE],
      [WORLD_FN, o.world ?? WORLD_SIGNATURE],
      [FRAME_START, o.frameStart ?? [jalTo(SHOW_FN), 0, jalTo(stub(3)), 0, jalTo(SWAP_FN), 0]],
      // The setup's swap, before the blob is loaded: not after a cache flush.
      [SETUP, [0, 0, jalTo(SWAP_FN), 0]],
      [CLEAR_LISTS, [(o.clears ?? FRAMEBUFFERS)[0]!]],
      [CLEAR_LISTS + 48, [(o.clears ?? FRAMEBUFFERS)[1]!]],
      [INFO + 0x2c, [TABLE, TABLE + 20]],
      [TABLE, entry],
      [
        NID_LIST,
        [
          GE_LIST_ENQUEUE_NID,
          GE_LIST_SYNC_NID,
          NIDS.sceKernelDelayThread,
          o.imports === false ? 0 : NIDS.sceKernelDcacheWritebackAll,
          SYSTEM_TIME_LOW_NID,
          NIDS.sceKernelIcacheInvalidateAll,
          0x6332aa39,
          0x9a1c91d7,
          o.dialogs === false ? 0 : 0xf3f76017,
        ],
      ],
    ],
    { paddr: 0x100 + (INFO - VADDR) },
  );
}

test("the finder gives the frame start's two calls and the blob's externs", () => {
  const found = findFrames60Sites(eboot(), true);
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(found.calls, [
    { call: FRAME_START + 16, target: SWAP_FN },
    { call: FRAME_START, target: SHOW_FN },
  ]);
  assert.deepEqual(found.externs, {
    rf_frames60: 2,
    rf_frames60_swap: SWAP_FN,
    rf_frames60_clears: CLEAR_LISTS,
    rf_frames60_first: FRAMEBUFFERS[0],
    rf_frames60_second: FRAMEBUFFERS[1],
    rf_frames60_show: SHOW_FN,
    rf_frames60_vblanks: VBLANKS,
    rf_frames60_wait: SWAP_FN + 18 * 4,
    rf_frames60_sync: stub(1),
    rf_frames60_world: WORLD_FN,
    rf_frames60_world_second: WORLD_SIGNATURE[1],
    rf_frames60_list: LIST,
    rf_frames60_camera: CAMERA,
    sceGeListEnQueue: stub(0),
    sceKernelDelayThread: stub(2),
    sceKernelDcacheWritebackAll: stub(3),
    sceKernelIcacheInvalidateAll: stub(5),
    rf_frames60_netconf: stub(6),
    rf_frames60_message: stub(7),
    rf_frames60_keyboard: stub(8),
  });
  const off = findFrames60Sites(eboot(), false);
  assert.ok(typeof off !== "string");
  assert.equal(off.externs.rf_frames60, 1);
});

test("the finder says why on an EBOOT it doesn't know", () => {
  assert.match(String(findFrames60Sites(Buffer.alloc(64), true)), /isn't an ELF/);
  assert.match(String(findFrames60Sites(elfWith([]), true)), /swap doesn't match/);
  // The buffer index kept somewhere else than +4.
  const moved = SWAP_SIGNATURE.map((w, k) => (k === 3 ? 0x8c830008 : w));
  assert.match(String(findFrames60Sites(eboot({ swap: moved }), true)), /swap doesn't match/);
  assert.match(
    String(findFrames60Sites(elfWith([[SWAP_FN, SWAP_SIGNATURE]]), true)),
    /show doesn't match/,
  );
  assert.match(
    String(
      findFrames60Sites(
        elfWith([
          [SWAP_FN, SWAP_SIGNATURE],
          [SHOW_FN, SHOW_SIGNATURE],
        ]),
        true,
      ),
    ),
    /vblank handler doesn't match/,
  );
  assert.match(String(findFrames60Sites(eboot({ world: [0] }), true)), /world matrix writer/);
  // The view matrix kept somewhere else in the camera.
  const view = WORLD_SIGNATURE.map((w, k) => (k === 28 ? 0x24630bd0 : w));
  assert.match(String(findFrames60Sites(eboot({ world: view }), true)), /world matrix writer/);
  assert.match(String(findFrames60Sites(eboot({ imports: false }), true)), /doesn't import/);
  assert.match(
    String(findFrames60Sites(eboot({ dialogs: false }), true)),
    /doesn't import the system dialogs/,
  );
  // The clear lists outside the file.
  const far = SWAP_SIGNATURE.map((w, k) =>
    k === 15 ? jalTo(stub(0)) : k === 18 ? jalTo(stub(1)) : w,
  );
  assert.match(String(findFrames60Sites(eboot({ swap: far }), true)), /clear lists don't start/);
  // The swap queues its clear list with some other call.
  assert.match(
    String(findFrames60Sites(eboot({ swap: SWAP_SIGNATURE }), true)),
    /doesn't queue its clear/,
  );
  // Clear lists that start with something else, or with one framebuffer.
  assert.match(
    String(findFrames60Sites(eboot({ clears: [0x9c000000, 0x9d000200] }), true)),
    /clear lists don't start/,
  );
  assert.match(
    String(findFrames60Sites(eboot({ clears: [0x9c000000, 0x9c000000] }), true)),
    /clear lists don't start/,
  );
  // No swap after a cache flush, and no show at all.
  assert.match(
    String(
      findFrames60Sites(eboot({ frameStart: [jalTo(SHOW_FN), 0, 0, 0, jalTo(SWAP_FN), 0] }), true),
    ),
    /doesn't swap its lists/,
  );
  assert.match(
    String(
      findFrames60Sites(eboot({ frameStart: [0, 0, jalTo(stub(3)), 0, jalTo(SWAP_FN), 0] }), true),
    ),
    /doesn't show its frame/,
  );
});

const SITES: Record<Region, { swapCall: number; swap: number; showCall: number; show: number }> = {
  EU: { swapCall: 0x08859154, swap: 0x08859224, showCall: 0x08859138, show: 0x088592a8 },
  US: { swapCall: 0x08859154, swap: 0x08859224, showCall: 0x08859138, show: 0x088592a8 },
  JP: { swapCall: 0x08859074, swap: 0x08859144, showCall: 0x08859058, show: 0x088591c8 },
  FUC: { swapCall: 0x08859074, swap: 0x08859144, showCall: 0x08859058, show: 0x088591c8 },
};
for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: the frame start's swap and show are found`, { skip: disc.skip }, async () => {
    const source = new OverlaySource(new FileSource(disc.path));
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = findFrames60Sites(game.eboot!, true);
    assert.ok(typeof found !== "string", String(found));
    const want = SITES[region];
    assert.deepEqual(
      found.calls.map((c) => [c.call, c.target].map((v) => v.toString(16))),
      [
        [want.swapCall, want.swap],
        [want.showCall, want.show],
      ].map((pair) => pair.map((v) => v.toString(16))),
    );
    for (const at of Object.values(found.externs).slice(1)) assert.ok(at > 0x08804000);
  });
}

/**
 * A frame as busy as Pokke Village's (697 draws, 62 models): villagers of
 * their own, each a world matrix and fifteen bones, and scenery sharing a
 * few stack tags, nine draws a piece; the camera moving, so every matrix
 * moves with it.
 */
const busy = (x: number, turn = 0): Draw[] => {
  const draws: Draw[] = [];
  for (let v = 0; v < 22; v++) {
    for (let b = 0; b < 15; b++) {
      draws.push({
        model: 0x1000 + b * 0x10,
        at: [x + v * 40 + b, b, -500 - v * 10],
        turn: b === 1 ? turn : b,
        ...(b === 0 && {
          tag: ((0x09200000 + v * 0x40) >>> 2) & 0x7fffff,
          place: [x + v * 40, 0, -500 - v * 10],
        }),
      });
    }
  }
  for (let s = 0; s < 40; s++) {
    for (let d = 0; d < 9; d++) {
      draws.push({
        model: 0x8000 + (s % 7) * 0x100 + d * 0x10,
        at: [x + s * 60 + d, d, -900 - s * 15],
        ...(d === 0 && {
          tag: ((0x09fff4f0 + (s % 3) * 0x40) >>> 2) & 0x7fffff,
          place: [x + s * 60, 0, -900 - s * 15],
        }),
      });
    }
  }
  return draws;
};

test("a frame as busy as Pokke Village's is walked and blended in under 600,000 instructions", () => {
  // About 1.8 ms of a PSP's 333 MHz, of the frame's 33.
  const w = world();
  w.frame(busy(0), { camera: 0 });
  for (let k = 1; k < 3; k++) {
    // A villager's first bone, and the first piece of scenery under a shared tag.
    const { steps } = w.frame(busy(k * 5), { camera: k * 5, watch: 0, see: 22 });
    assert.equal(w.drawn.length, k * 2 + 2, "it has a frame in between");
    const halfway = k * 5 - 2.5;
    assert.deepEqual(w.drawn.at(-1)!.seen, [halfway, 0, -500]);
    assert.deepEqual(w.drawn.at(-1)!.placed, [halfway, 0, -900]);
    assert.ok(steps < 600_000, `${steps} instructions`);
  }
});

test("so is one with a fast bone in every villager", () => {
  const w = world();
  w.frame(busy(0), { camera: 0 });
  w.frame(busy(5, 60), { camera: 5 });
  const { steps } = w.frame(busy(10, 120), { camera: 10, watch: 0 });
  assert.deepEqual(w.drawn.at(-1)!.seen, [7.5, 0, -500]);
  assert.ok(steps < 600_000, `${steps} instructions`);
});
