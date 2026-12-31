// The village ghosts' gestures (blob/ghost-gesture.c): a motion in the game's
// format, sampled onto a skeleton, against the same worked out here in doubles.
// The game's own pose of Despair, from a dump, came within 0.0002 units.
import assert from "node:assert/strict";
import { test } from "node:test";
import { bootGhosts } from "./ghosts-boot.js";

const UNIT = 0x0b000000;
const VTABLE = 0x0b001000;
const MOTION_OF = 0x0b001100;
const JOINTS_AT = 0x0b010000;
const MOTIONS = 0x0b020000;
const RUN = 0x0b030000;
const BASE = 0x0b040000;
const OUT = 0x0b050000;
const STACK = 0x09fff000;
const JOINTS = 21;
const JOINT_BYTES = 0x250;
/** Legs 0 to 8, the upper body the rest, as the hunter's; each one's parent is before it. */
const LEGS = 9;
const parentOf = (j: number) => (j ? (j - 1) >> 1 : -1);
const UNIT_TURN = Math.PI / 0x2000;
const ONCE = 0xffff;

/** value, frame, slope in, slope out */
type Key = [number, number, number, number];
interface Channel {
  bit: number;
  keys: Key[];
}

function motion(bones: Channel[][], loop?: number): Buffer {
  const sized = (head: Buffer, sizeAt: number, parts: Buffer[]) => {
    const all = Buffer.concat([head, ...parts]);
    all.writeUInt32LE(all.length, sizeAt);
    return all;
  };
  const records = bones.map((channels) => {
    const head = Buffer.alloc(12);
    head.writeUInt32LE((0x80000000 | channels.reduce((m, c) => m | (1 << c.bit), 0)) >>> 0, 0);
    head.writeUInt32LE(channels.length, 4);
    const parts = channels.map(({ bit, keys }) => {
      const channel = Buffer.alloc(12);
      channel.writeUInt16LE(1 << bit, 0);
      channel.writeUInt16LE(0x8012, 2);
      channel.writeUInt32LE(keys.length, 4);
      const data = keys.map(([value, frame, into, out]) => {
        const key = Buffer.alloc(8);
        key.writeInt16LE(value, 0);
        key.writeUInt16LE(frame, 2);
        key.writeInt16LE(into, 4);
        key.writeInt16LE(out, 6);
        return key;
      });
      return sized(channel, 8, data);
    });
    return sized(head, 8, parts);
  });
  const head = Buffer.alloc(0x14);
  head.writeUInt32LE(0x80000002, 0);
  head.writeUInt32LE(bones.length, 4);
  head.writeUInt32LE(loop === undefined ? 0 : 1, 12);
  head.writeFloatLE(loop ?? 0, 16);
  return sized(head, 8, records);
}

/** Every kind of channel, a different one on each bone; the last bones rest. */
const channelsOf = (bone: number): Channel[] => {
  if (bone % 5 === 4) return [];
  const wave: Key[] = [
    [bone * 100 - 300, 4, 0, 40],
    [2500 - bone * 250, 20, -30, 15],
    [-7000, 50, 5, 0],
  ];
  return [
    { bit: 3 + (bone % 3), keys: wave },
    {
      bit: 6 + (bone % 3),
      keys: [
        [160 + bone, 0, 0, 3],
        [-320, 30, 2, 0],
      ],
    },
    ...(bone % 4 === 1 ? [{ bit: bone % 3, keys: [[24, 0, 0, 0]] as Key[] }] : []),
    // The third turn goes past half a turn either way.
    ...(bone % 3 === 2
      ? [
          {
            bit: 3,
            keys: [
              [-20000, 0, 0, 0],
              [30000, 50, 0, 0],
            ] as Key[],
          },
        ]
      : []),
  ];
};
const legs = Array.from({ length: LEGS }, (_, b) => channelsOf(b));
const upper = Array.from({ length: JOINTS - LEGS }, (_, b) => channelsOf(b + 2));
const rest = (j: number) => [1, 1, 1, 0.1 * j, -0.05 * j, 0.02 * j, j, 10 - j, j / 2];

function sample(keys: Key[], frame: number): number {
  if (frame <= keys[0]![1]) return keys[0]![0];
  for (let k = 1; k < keys.length; k++) {
    const [a, b] = [keys[k - 1]!, keys[k]!];
    if (frame > b[1]) continue;
    const span = b[1] - a[1];
    const t = (frame - a[1]) / span;
    return (
      (2 * t ** 3 - 3 * t ** 2 + 1) * a[0] +
      (t ** 3 - 2 * t ** 2 + t) * span * a[3] +
      (-2 * t ** 3 + 3 * t ** 2) * b[0] +
      (t ** 3 - t ** 2) * span * b[2]
    );
  }
  return keys.at(-1)![0];
}

type Matrix = number[][];
const times = (a: Matrix, b: Matrix) =>
  a.map((row) => b[0]!.map((_, c) => row.reduce((s, v, k) => s + v * b[k]![c]!, 0)));

/** The 21 joints' world matrices at a frame, the slow and plain way. */
function expected(frame: number): number[][] {
  const world: Matrix[] = [];
  for (let j = 0; j < JOINTS; j++) {
    const v = rest(j);
    for (const { bit, keys } of j < LEGS ? legs[j]! : upper[j - LEGS]!) {
      v[bit] = sample(keys, frame) * (bit >= 3 && bit < 6 ? UNIT_TURN : 1 / 16);
    }
    const [sx, sy, sz, rx, ry, rz, x, y, z] = v as [number, ...number[]] as number[];
    const [cos, sin] = [Math.cos, Math.sin];
    const steps: Matrix[] = [
      [
        [sx!, 0, 0, 0],
        [0, sy!, 0, 0],
        [0, 0, sz!, 0],
        [0, 0, 0, 1],
      ],
      [
        [1, 0, 0, 0],
        [0, cos(rx!), sin(rx!), 0],
        [0, -sin(rx!), cos(rx!), 0],
        [0, 0, 0, 1],
      ],
      [
        [cos(ry!), 0, -sin(ry!), 0],
        [0, 1, 0, 0],
        [sin(ry!), 0, cos(ry!), 0],
        [0, 0, 0, 1],
      ],
      [
        [cos(rz!), sin(rz!), 0, 0],
        [-sin(rz!), cos(rz!), 0, 0],
        [0, 0, 1, 0],
        [0, 0, 0, 1],
      ],
      [
        [1, 0, 0, 0],
        [0, 1, 0, 0],
        [0, 0, 1, 0],
        [x!, y!, z!, 1],
      ],
    ];
    const own = steps.reduce(times);
    world.push(j ? times(own, world[parentOf(j)]!) : own);
  }
  return world.map((m) => m.flatMap((row) => row.slice(0, 3)));
}

function gestures() {
  const g = bootGhosts({ rf_net_online: 0x10 }, 0x0b100000);
  const { cpu, symbol, arg } = g;
  const motions = new Map<number, number>();
  let next = MOTIONS;
  const has = (id: number, data: Buffer) => {
    cpu.write(next, data);
    motions.set(id, next);
    next += (data.length + 15) & ~15;
  };
  cpu.setU32(UNIT, VTABLE);
  cpu.setU32(VTABLE + 0x20, MOTION_OF);
  cpu.native.set(MOTION_OF, () => {
    assert.equal(arg(0), UNIT);
    return motions.get(arg(1)) ?? 0;
  });
  const float = (v: number) => {
    const b = Buffer.alloc(4);
    b.writeFloatLE(v);
    return b;
  };
  cpu.setU32(UNIT + 0x190, JOINTS_AT);
  for (let j = 0; j < JOINTS; j++) {
    const at = JOINTS_AT + j * JOINT_BYTES;
    cpu.setU16(at + 0x114, j < LEGS ? 0 : 1);
    cpu.write(at + 0x120, Buffer.concat(rest(j).map(float)));
    cpu.setU32(at + 0x144, j ? JOINTS_AT + parentOf(j) * JOINT_BYTES : 0);
  }
  for (let k = 0; k < JOINTS * 12; k++) cpu.write(BASE + k * 4, float(k));
  const find = (name: string) => (n: number) => {
    const found = cpu.call(symbol(name), [UNIT, n, RUN]);
    return found ? { from: cpu.u16(RUN), end: cpu.u16(RUN + 2), loop: cpu.u16(RUN + 4) } : null;
  };
  const joints = () => {
    const out = cpu.bytes(OUT, JOINTS * 48);
    return Array.from({ length: JOINTS }, (_, j) =>
      Array.from({ length: 12 }, (_, k) => out.readFloatLE(j * 48 + k * 4)),
    );
  };
  return {
    cpu,
    motions,
    has,
    find: find("rf_gesture_find"),
    findMotion: find("rf_motion_find"),
    poseMotion: (id: number, frame: number) => {
      const args = [UNIT, id, float(frame).readInt32LE(0), OUT];
      return cpu.call(symbol("rf_motion_pose"), args) ? joints() : null;
    },
    pose: (n: number, frame: number, weight = 1) => {
      // The blob's calls carry floats after a pointer in $a2 and $a3.
      cpu.reg[29] = STACK;
      cpu.setU32(STACK + 16, BASE);
      cpu.setU32(STACK + 20, OUT);
      const args = [UNIT, n, float(frame).readInt32LE(0), float(weight).readInt32LE(0)];
      if (!cpu.call(symbol("rf_gesture_pose"), args)) return null;
      return joints();
    },
  };
}

/** The buffers the bare copies are drawn from, frame after frame: idle's, two walks' and two runs' a sex. */
function lender() {
  const { cpu, symbol } = bootGhosts({ rf_net_online: 0x10 }, 0x0b100000);
  type Copy = { who: number; sex?: number; pose?: number; own?: boolean };
  return (...copies: Copy[]) => {
    copies.forEach(({ who, sex = 0, pose = 0, own = false }, k) =>
      cpu.write(RUN + k * 5, Buffer.from([who, sex * 5, pose, own ? 1 : 0, 0xff])),
    );
    cpu.call(symbol("rf_gesture_buffers"), [RUN, copies.length, 5]);
    return copies.map((_, k) => cpu.u8(RUN + k * 5 + 4));
  };
}
const dancer = (who: number, sex = 0) => ({ who, sex, own: true });

function near(got: number[][] | null, want: number[][]) {
  assert.ok(got);
  want.forEach((joint, j) =>
    joint.forEach((v, k) => {
      const off = Math.abs(got[j]![k]! - v);
      assert.ok(off < 2e-3, `joint ${j}, ${k}: ${got[j]![k]} for ${v}`);
    }),
  );
}

test("a gesture's joints, at frames before, on, between and past its keys", () => {
  const g = gestures();
  g.has(620, motion(legs));
  g.has(720, motion(upper));
  for (const frame of [0, 4, 11, 20, 33, 50, 80]) near(g.pose(1, frame), expected(frame));
});

test("part of the way in, it's that far from the pose it's blended with", () => {
  const g = gestures();
  g.has(620, motion(legs));
  g.has(720, motion(upper));
  const full = expected(11);
  const base = (j: number, k: number) => j * 12 + k;
  for (const w of [0.25, 0.75]) {
    near(
      g.pose(1, 11, w),
      full.map((joint, j) => joint.map((v, k) => base(j, k) + (v - base(j, k)) * w)),
    );
  }
});

test("how a gesture runs: to its last key, then back to where it loops, if it does", () => {
  const g = gestures();
  g.has(620, motion(legs, 24));
  g.has(621, motion(legs));
  g.has(622, motion(legs, 50));
  g.has(640, motion([[]]));
  assert.deepEqual(g.find(1), { from: 0, end: 50, loop: 24 });
  assert.deepEqual(g.find(2), { from: 0, end: 50, loop: ONCE });
  assert.deepEqual(
    g.find(3),
    { from: 0, end: 50, loop: 0 },
    "a loop from its end is from its start",
  );
  assert.deepEqual(g.find(21), { from: 0, end: 0, loop: ONCE }, "no keys");
  assert.equal(g.find(22), null);
  g.has(207, motion(legs));
  assert.deepEqual(
    g.find(22),
    { from: 60, end: 50, loop: ONCE },
    "up from Despair: the roll's end",
  );
});

test("any motion is posed by its own ID, as a walk is, and runs from its start", () => {
  const g = gestures();
  g.has(64, motion(legs, 24));
  g.has(164, motion(upper));
  assert.deepEqual(g.findMotion(64), { from: 0, end: 50, loop: 24 });
  assert.equal(g.findMotion(2), null);
  near(g.poseMotion(64, 33), expected(33));
  assert.equal(g.poseMotion(2, 33), null);
});

test("what can't be posed isn't: no such gesture, motion or skeleton", () => {
  const g = gestures();
  g.has(619, motion(legs));
  g.has(641, motion(legs));
  g.has(719, motion(upper));
  g.has(741, motion(upper));
  for (const n of [0, 23]) {
    assert.equal(g.find(n), null);
    assert.equal(g.pose(n, 0), null);
  }
  assert.equal(g.find(1), null, "no motion");
  g.has(620, motion(legs));
  assert.ok(g.find(1));
  assert.equal(g.pose(1, 0), null, "no upper body's");
  g.has(720, motion(upper.slice(1)));
  assert.equal(g.pose(1, 0), null, "a bone short");
  g.has(720, motion(upper));
  assert.ok(g.pose(1, 0));

  const at = g.motions.get(620)!;
  g.cpu.setU32(at, 0x80000003);
  assert.equal(g.find(1), null, "not a motion");
  g.cpu.setU32(at, 0x80000002);
  g.motions.set(620, at + 2);
  assert.equal(g.find(1), null, "not a pointer to one");
  g.motions.set(620, at);

  g.cpu.setU16(JOINTS_AT + 5 * JOINT_BYTES + 0x114, 2);
  assert.equal(g.pose(1, 0), null, "a joint of neither part");
  g.cpu.setU16(JOINTS_AT + 5 * JOINT_BYTES + 0x114, 0);
  g.cpu.setU32(UNIT + 0x190, 0);
  assert.equal(g.pose(1, 0), null, "no skeleton");
});

test("a gesture is lent a free buffer of its sex, and keeps it as the copies' order changes", () => {
  const frame = lender();
  const walker = { who: 9, pose: 2 };
  assert.deepEqual(frame(walker, dancer(0), dancer(1), dancer(0, 1)), [2, 1, 3, 1]);
  assert.deepEqual(frame(dancer(1), walker, dancer(0)), [3, 2, 1]);
  // A fifth has none, and takes nobody's.
  assert.deepEqual(frame(dancer(5), dancer(6), dancer(1), walker, dancer(0)), [4, 0, 3, 2, 1]);
});

test("a buffer rests a frame between one pose and another", () => {
  const frame = lender();
  const walker = { who: 9, pose: 1 };
  assert.deepEqual(frame(dancer(0)), [1]);
  // Someone walks: they stand while it rests, and the dancer has another at once.
  assert.deepEqual(frame(walker, dancer(0)), [0, 2]);
  assert.deepEqual(frame(walker, dancer(0)), [1, 2]);
  // One dancer gone, the next can't have theirs straight away, nor the walk's.
  assert.deepEqual(frame(dancer(3)), [3]);
  // A walker who dances leaves their own.
  assert.deepEqual(frame({ who: 4, pose: 1 }, dancer(3)), [1, 3]);
  assert.deepEqual(frame(dancer(4), dancer(3)), [2, 3]);
});

test("a dancer walking off in the pose of the buffer they had goes straight on in it", () => {
  const frame = lender();
  assert.deepEqual(frame(dancer(0)), [1]);
  assert.deepEqual(frame({ who: 0, pose: 1 }, { who: 2, pose: 1 }), [1, 0]);
  assert.deepEqual(frame({ who: 0, pose: 1 }, { who: 2, pose: 1 }), [1, 1]);
});

test("with every pose in use a gesture stands, in the buffer that never changes", () => {
  const frame = lender();
  const all = [1, 2, 3, 4].map((pose) => ({ who: 10 + pose, pose }));
  assert.deepEqual(frame(...all, dancer(0)), [1, 2, 3, 4, 0]);
  assert.deepEqual(frame(...all.slice(1), dancer(0)), [2, 3, 4, 0], "just drawn from");
  assert.deepEqual(frame(...all.slice(1), dancer(0)), [2, 3, 4, 1]);
});
