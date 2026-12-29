/**
 * Hall hunters on time (blob/hall-moves.c) on the CPU: the local hunter, player 0,
 * and a member, player 1, whose follow code and glide are as the game's
 * (EU 0x09AAE308 and 0x088D71B8).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { HALL_MOVES_OBJECTS } from "../src/blob/hall-moves-object.js";
import { decodeObjects } from "../src/blob/link.js";
import { PatchableImage } from "../src/disc/image.js";
import { type GameData, loadGame } from "../src/game/load.js";
import { HOOK } from "../src/patches/game-hooks.js";
import { FOLLOW_CALL_SIGNATURE, FOLLOW_WORDS, findFollow } from "../src/patches/hall-moves.js";
import {
  NET_EXTERNS_AT,
  SAVE,
  SHARED_PORT,
  bootBlob,
  netShareObjects,
  overlayWith,
} from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

const FOLLOW = 0x09aae308;
const PAD_READ = 0x08868f50;
const CTRL = 0x09a40000;
const STATE = 0x09a30000;
const PLAYERS = 0x09a50000;
const UNITS = 0x09a4f07c;
const MEMBERS = 0x09a60000;
const UNIT = (n: number) => 0x09b70000 + n * 0x1000;
const OWN_MAC = Buffer.from([0, 2, 3, 4, 5, 6]);
const THEIR_MAC = Buffer.from([0, 2, 9, 9, 9, 9]);
const EVERYONE = Buffer.alloc(6, 0xff);
const THEIR_ID = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
const HALL = 0x55;
const [STAND, WALK, RUN, STOP, OTHER] = [0, 1, 2, 4, 0xff];
const SPEED = 5.5;
const EXTERNS = {
  rf_hall_moves_follow: FOLLOW,
  rf_ghost_online_now: 0x08a80000,
  rf_who_plate_colours: 0x0893abac,
  rf_who_players: 0x08a70100,
  rf_who_units: 0x08a70104,
  rf_who_members: 0x08a70108,
  ...NET_EXTERNS_AT,
};

interface Said {
  frame: number;
  act: number;
  heading: number;
  x: number;
  z: number;
}
const packet = (s: Partial<Said>, magic = "MOV1") => {
  const out = Buffer.alloc(20);
  out.write(magic, 0, "latin1");
  out.writeUInt16LE((s.frame ?? 0) & 0xffff, 4);
  out[6] = s.act ?? STAND;
  out.writeUInt16LE(s.heading ?? 0, 8);
  out.writeFloatLE(s.x ?? 0, 12);
  out.writeFloatLE(s.z ?? 0, 16);
  return out;
};

function boot() {
  const g = bootBlob({
    objects: [...decodeObjects(HALL_MOVES_OBJECTS), ...netShareObjects()],
    externs: EXTERNS,
    hooks: {
      calls: [{ call: 0x09aaaae8, target: FOLLOW }],
      originals: [{ hook: HOOK.pad, target: PAD_READ }],
    },
    stubs: [PAD_READ],
  });
  const { cpu } = g;
  const float = (at: number) => cpu.bytes(at, 4).readFloatLE(0);
  const setFloat = (at: number, v: number) => {
    const raw = Buffer.alloc(4);
    raw.writeFloatLE(v);
    cpu.write(at, raw);
  };
  const hooks = g.hooks!;
  g.init(0, SAVE);
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  cpu.native.set(EXTERNS.rf_ghost_online_now, () => 0);
  cpu.setU32(EXTERNS.rf_net_state, STATE);
  cpu.setU32(STATE + EXTERNS.rf_net_online, 1);
  cpu.setU8(EXTERNS.rf_net_link, 1);
  cpu.setU8(EXTERNS.rf_net_link + 5, 4);
  cpu.setU32(EXTERNS.rf_who_units, UNITS);
  cpu.setU32(EXTERNS.rf_who_players, PLAYERS);
  cpu.setU32(EXTERNS.rf_who_members, MEMBERS);
  for (const n of [0, 1]) {
    cpu.setU32(UNITS + 0xc + n * 4, UNIT(n));
    cpu.setU16(UNIT(n) + 0x1e6, n);
    cpu.setU16(UNIT(n) + 0x29a, HALL);
  }
  cpu.write(PLAYERS + 0x30 + 0x8c + 0x81, THEIR_ID);
  const member = MEMBERS + 0x57c + 0xc8;
  cpu.write(member, THEIR_MAC);
  cpu.write(member + 0x10 + 0x81, THEIR_ID);
  cpu.native.set(EXTERNS.rf_net_ether, () => (cpu.write(arg(0), OWN_MAC), 0));
  cpu.native.set(EXTERNS.rf_net_pdp_create, () => 5);
  cpu.native.set(EXTERNS.rf_net_pdp_delete, () => 0);
  let frame = 0;
  const sent: (Said & { at: number })[] = [];
  cpu.native.set(EXTERNS.rf_net_pdp_send, () => {
    assert.deepEqual(cpu.bytes(arg(1), 6), EVERYONE);
    assert.equal(arg(2), SHARED_PORT);
    const p = cpu.bytes(arg(3), cpu.reg[8]! >>> 0);
    const s = {
      frame: p.readUInt16LE(4),
      act: p[6]!,
      heading: p.readUInt16LE(8),
      x: p.readFloatLE(12),
      z: p.readFloatLE(16),
    };
    assert.deepEqual(p, packet(s));
    sent.push({ at: frame, ...s });
    return 0;
  });
  const inbox: { from: Buffer; data: Buffer }[] = [];
  cpu.native.set(EXTERNS.rf_net_pdp_recv, () => {
    const next = inbox.shift();
    if (!next) return 0x80410709;
    cpu.write(arg(1), next.from);
    cpu.write(arg(3), next.data);
    cpu.setU32(cpu.reg[8]! >>> 0, next.data.length);
    return 0;
  });
  const u = (n: number) => ({
    get x() {
      return float(UNIT(n) + 0x200);
    },
    get z() {
      return float(UNIT(n) + 0x208);
    },
    get act() {
      return cpu.u8(UNIT(n) + 0x299);
    },
    put(x: number, z = 0) {
      setFloat(UNIT(n) + 0x200, x);
      setFloat(UNIT(n) + 0x208, z);
    },
    does(act: number, group = 0) {
      cpu.setU8(UNIT(n) + 0x298, group);
      cpu.setU8(UNIT(n) + 0x299, act);
    },
    turn: (heading: number) => cpu.setU16(UNIT(n) + 0x320, heading),
    get heading() {
      return cpu.u16(UNIT(n) + 0x320);
    },
  });
  const them = u(1);
  /** The game's follow code, but for the turn. */
  cpu.native.set(FOLLOW, () => {
    assert.equal(arg(0), UNIT(1));
    const far = Math.hypot(float(UNIT(1) + 0x650) - them.x, float(UNIT(1) + 0x658) - them.z);
    const act = them.act;
    if (act === RUN) {
      if (cpu.u16(UNIT(1) + 0x670) === 19 && far < 150) them.does(WALK);
      else if (far < 1) them.does(STOP);
    } else if (act === WALK) {
      if (far < 1) them.does(STAND);
      else if (far <= 150) return 0;
      else them.does(RUN);
    } else if (act === STAND || act === STOP) {
      if (far > 150) them.does(RUN);
      else if (far > 20) them.does(WALK);
    }
    return 0;
  });
  return {
    cpu,
    float,
    setFloat,
    sent,
    own: u(0),
    them,
    hear: (data: Buffer, from = THEIR_MAC) => inbox.push({ from, data }),
    /** One frame: the pad's, then the other's unit: its step (`twice` if its action has changed) and glide. */
    frame: (twice = false) => {
      cpu.call(hooks.stubs[0]!, [CTRL]);
      for (let k = 0; k < (twice ? 2 : 1); k++) cpu.call(hooks.calls[0]!, [UNIT(1), 0, 0, 0]);
      const left = cpu.u16(UNIT(1) + 0x670);
      if (left) {
        cpu.setU16(UNIT(1) + 0x670, left - 1);
        them.put(them.x + float(UNIT(1) + 0x660), them.z + float(UNIT(1) + 0x668));
      }
      frame++;
    },
  };
}

/** A walk of `frames` frames along x heard at `late(k)` frames after, then 40 more standing: x and act by frame. */
function walk(
  g: ReturnType<typeof boot>,
  frames: number,
  late: (k: number) => number,
  act = WALK,
  speed = SPEED,
) {
  const due = new Map<number, Buffer[]>();
  const say = (k: number, s: Said) =>
    due.set(k + late(k), [...(due.get(k + late(k)) ?? []), packet(s)]);
  for (let k = 0; k <= frames + 40; k++) {
    const on = k < frames;
    if (on ? k % 2 === 0 : k - frames < 6 ? (k - frames) % 2 === 0 : k % 15 === 0)
      say(k, {
        frame: 100 + k,
        act: on ? act : STAND,
        heading: 0x4000,
        x: Math.min(k, frames) * speed,
        z: 0,
      });
  }
  const seen: { x: number; act: number }[] = [];
  for (let k = 0; k <= frames + 60; k++) {
    for (const p of due.get(k) ?? []) g.hear(p);
    g.frame();
    seen.push({ x: g.them.x, act: g.them.act });
  }
  return seen;
}

test("walking is said every other frame, a start and a stop at once and three times, standing twice a second", () => {
  const g = boot();
  g.own.turn(0x5678);
  g.cpu.setU32(UNIT(0) + 0x1f4, 0x1234); // the way it has turned
  for (let k = 0; k < 40; k++) g.frame();
  assert.deepEqual(
    g.sent.map((s) => s.at),
    [1, 3, 5, 20, 35],
  );
  assert.ok(g.sent.every((s) => s.act === STAND && s.heading === 0x1234));
  g.sent.length = 0;
  g.own.does(WALK);
  for (let k = 0; k < 6; k++) {
    g.own.put(k * SPEED, 7);
    g.frame();
  }
  assert.deepEqual(
    g.sent.map((s) => [s.at - 40, s.act, s.x, s.z]),
    [
      [0, WALK, 0, 7],
      [2, WALK, 11, 7],
      [4, WALK, 22, 7],
    ],
  );
  assert.ok(
    g.sent.every((s) => s.heading === 0x5678),
    "the way it's going",
  );
  g.sent.length = 0;
  g.own.does(STOP); // coming to a halt counts as standing
  for (let k = 0; k < 22; k++) g.frame();
  assert.deepEqual(
    g.sent.map((s) => [s.at - 46, s.act]),
    [
      [0, STAND],
      [2, STAND],
      [4, STAND],
      [19, STAND],
    ],
  );
});

test("a gesture or another action is said three times and then left to the game", () => {
  for (const [act, group] of [
    [9, 0],
    [0, 6],
  ] as const) {
    const g = boot();
    for (let k = 0; k < 20; k++) g.frame();
    g.sent.length = 0;
    g.own.does(act, group);
    for (let k = 0; k < 60; k++) g.frame();
    assert.deepEqual(
      g.sent.map((s) => s.act),
      [OTHER, OTHER, OTHER],
    );
  }
});

test("setting off on a run is said as a walk", () => {
  const g = boot();
  for (let k = 0; k < 40; k++) g.frame();
  g.sent.length = 0;
  g.own.does(3);
  g.frame();
  assert.deepEqual(
    g.sent.map((s) => s.act),
    [WALK],
  );
});

test("nothing is said out of the hall or offline", () => {
  const g = boot();
  g.cpu.setU16(UNIT(0) + 0x29a, 0x8b);
  for (let k = 0; k < 20; k++) g.frame();
  assert.equal(g.sent.length, 0);
  g.cpu.setU16(UNIT(0) + 0x29a, HALL);
  g.cpu.setU32(STATE + EXTERNS.rf_net_online, 0);
  for (let k = 0; k < 20; k++) g.frame();
  assert.equal(g.sent.length, 0);
});

test("a walk is followed a few frames behind, evenly, and ends where it ended", () => {
  const g = boot();
  g.hear(packet({ frame: 99 }));
  g.frame();
  const seen = walk(g, 60, () => 1);
  assert.ok(seen.findIndex((s) => s.x > 0) <= 4, "starts within a few frames");
  for (let k = 20; k < 60; k++) {
    const behind = k * SPEED - seen[k]!.x;
    assert.ok(behind > 0 && behind < 5 * SPEED, `frame ${k}: ${behind} behind`);
    const step = seen[k]!.x - seen[k - 1]!.x;
    assert.ok(step > SPEED * 0.7 && step < SPEED * 1.3, `frame ${k}: a step of ${step}`);
    assert.equal(seen[k]!.act, WALK);
  }
  assert.ok(
    seen.every((s, k) => !k || s.x >= seen[k - 1]!.x - 1e-3),
    "never backwards",
  );
  assert.ok(
    seen.every((s) => s.x <= 60 * SPEED + 0.01),
    "never past the end",
  );
  const stopped = seen.findIndex((s) => s.x > 60 * SPEED - 0.6);
  assert.ok(stopped <= 65, `there by frame ${stopped}`);
  assert.equal(seen[stopped + 3]!.act, STAND);
  assert.equal(g.them.heading, 0x4000);
});

test("uneven packets have it follow further behind, not halt again and again", () => {
  const g = boot();
  g.hear(packet({ frame: 99 }));
  g.frame();
  // Every fourth pair of packets waits for the next.
  const seen = walk(g, 300, (k) => (k % 16 < 4 ? 6 - (k % 16) : 1));
  const halts = (from: number, to: number) =>
    seen.slice(from, to).filter((s, k) => s.x - seen[from + k - 1]!.x < 0.5).length;
  assert.ok(halts(200, 300) <= 2, `${halts(200, 300)} halts after it has settled`);
  assert.ok(seen.every((s) => s.x <= 300 * SPEED + 0.01));
});

test("a run is run, and a walk after it follows with no stop between", () => {
  const g = boot();
  g.hear(packet({ frame: 99 }));
  g.frame();
  const seen = walk(g, 40, () => 1, RUN, 9);
  assert.equal(seen[20]!.act, RUN);
  assert.equal(g.them.act, STOP); // the game's own step ends that
  g.them.does(RUN);
  g.hear(packet({ frame: 300, act: WALK, x: 40 * 9 + 5 }));
  g.frame();
  assert.equal(g.them.act, WALK);
});

test("a short step heard all at once after a long stand is walked, not slid", () => {
  const g = boot();
  for (let k = 0; k < 120; k++) {
    if (k % 15 === 0) g.hear(packet({ frame: 100 + k }));
    g.frame();
  }
  for (let k = 0; k < 10; k += 2) g.hear(packet({ frame: 220 + k, act: WALK, x: k * SPEED }));
  g.hear(packet({ frame: 230, x: 10 * SPEED }));
  g.frame();
  assert.equal(g.them.act, WALK);
  for (let k = 0; k < 20; k++) g.frame();
  assert.equal(g.them.x, 10 * SPEED);
  assert.equal(g.them.act, STAND);
});

test("a walker no longer heard walks to where it was heard last and stands", () => {
  const g = boot();
  for (let k = 0; k < 20; k += 2) {
    g.hear(packet({ frame: 100 + k, act: WALK, x: k * SPEED }));
    g.frame();
    g.frame();
  }
  assert.equal(g.them.act, WALK);
  for (let k = 0; k < 14; k++) g.frame();
  assert.equal(g.them.act, STAND);
  assert.equal(g.them.x, 18 * SPEED);
});

test("the step is the same when the game takes it twice in a frame", () => {
  const [a, b] = [boot(), boot()];
  for (const [g, twice] of [
    [a, false],
    [b, true],
  ] as const) {
    for (const k of [0, 2, 4]) {
      g.hear(packet({ frame: 100 + k, act: WALK, x: k * SPEED }));
      g.frame(twice);
    }
  }
  assert.equal(a.them.x, b.them.x);
});

test("the game has the unit when it hears nothing, does something else or its player does", () => {
  const g = boot();
  const alone = () => {
    g.cpu.setU16(UNIT(1) + 0x670, 0);
    g.setFloat(UNIT(1) + 0x650, 123);
    g.frame();
    return g.float(UNIT(1) + 0x650) === 123;
  };
  assert.ok(alone(), "an older disc's hunter");
  g.hear(packet({ frame: 100 }));
  assert.ok(!alone());
  g.them.does(0xf);
  assert.ok(alone(), "on the way to a seat");
  g.them.does(STAND);
  assert.ok(!alone());
  g.hear(packet({ frame: 102, act: OTHER }));
  assert.ok(alone(), "a gesture");
  g.hear(packet({ frame: 104 }));
  assert.ok(!alone());
  for (let k = 0; k < 45; k++) g.frame();
  assert.ok(alone(), "unheard for a second and a half");
});

test("packets overtaken, our own and others' features' change nothing", () => {
  const g = boot();
  g.hear(packet({ frame: 100, x: 10 }));
  g.frame();
  const target = () => g.float(UNIT(1) + 0x650);
  assert.equal(target(), 10);
  g.hear(packet({ frame: 98, x: 50 }));
  g.hear(packet({ frame: 102, x: 50 }), OWN_MAC);
  g.hear(packet({ frame: 102, x: 50 }, "WAY1"));
  g.hear(Buffer.concat([packet({ frame: 102, x: 50 }), Buffer.alloc(4)]));
  g.frame();
  assert.equal(target(), 10);
});

test("a standing hunter nudged is moved without walking; one who can't get there stops trying", () => {
  const g = boot();
  g.hear(packet({ frame: 100 }));
  g.frame();
  g.hear(packet({ frame: 102, x: 15 }));
  for (let k = 0; k < 6; k++) {
    g.frame();
    assert.equal(g.them.act, STAND);
  }
  assert.equal(g.them.x, 15);
  // Something in the way: it's pushed back each frame.
  g.hear(packet({ frame: 110, act: WALK, x: 60 }));
  g.frame();
  assert.equal(g.them.act, WALK);
  for (let k = 0; k < 120; k++) {
    if (k % 15 === 0) g.hear(packet({ frame: 112 + k, x: 60 }));
    g.them.put(15);
    g.frame();
    if (k === 60) assert.equal(g.them.act, WALK);
  }
  assert.equal(g.them.act, STAND);
});

test("a slow walk is evenly slow", () => {
  const g = boot();
  g.hear(packet({ frame: 99 }));
  g.frame();
  const seen = walk(g, 60, () => 1, WALK, 1);
  for (let k = 25; k < 60; k++) {
    const step = seen[k]!.x - seen[k - 1]!.x;
    assert.ok(step > 0.5 && step < 1.5, `frame ${k}: a step of ${step}`);
  }
});

test("a hunter who was in the way for long doesn't slide on, but walks when it tries again", () => {
  const g = boot();
  let last = 0;
  let frame = 100;
  const stand = (frames: number, blocked: boolean) => {
    for (let k = 0; k < frames; k++, frame++) {
      if (frame % 15 === 0) g.hear(packet({ frame, x: 60 }));
      if (blocked) g.them.put(0);
      last = g.them.x;
      g.frame();
      if (g.them.act === STAND) assert.ok(g.them.x - last < 1e-3 || 60 - last < 20, "a slide");
    }
  };
  g.hear(packet({ frame: 98, act: WALK, x: 60 }));
  stand(120, true);
  g.them.put(0);
  stand(40, false);
  assert.equal(g.them.x, 0);
  stand(100, false);
  assert.equal(g.them.x, 60);
  assert.equal(g.them.act, STAND);
});

test("a place that is none is not heard", () => {
  const g = boot();
  g.hear(packet({ frame: 100, x: 10 }));
  g.frame();
  for (const x of [Infinity, -Infinity, NaN, 1e30]) g.hear(packet({ frame: 102, x }));
  for (let k = 0; k < 5; k++) g.frame();
  assert.equal(g.them.x, 10);
});

test("a hunter across the hall is put there at once", () => {
  const g = boot();
  g.hear(packet({ frame: 100, x: 900, z: 100 }));
  g.frame();
  assert.deepEqual([g.them.x, g.them.z], [900, 100]);
});

const LOBBY = 0x09a6e000;
const END = LOBBY + 0x100;
const CODE = LOBBY + 0x400;
const jal = (to: number) => (0x0c000000 | ((to >>> 2) & 0x03ffffff)) >>> 0;
/** A town with the call to `to` and the follow code, `change`d. */
const lobby = (to = CODE, change: (words: number[]) => void = () => {}) => {
  const end = [...FOLLOW_CALL_SIGNATURE];
  end[6] = jal(to);
  const follow = [...FOLLOW_WORDS];
  change(follow);
  const lobbyTask = overlayWith(LOBBY, [
    [END, end],
    [CODE, follow],
  ]);
  return { lobbyTask } as unknown as GameData;
};

test("the follow code's call is found, and left alone where anything about it is another", () => {
  const found = findFollow(lobby());
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual([found.call, found.target], [END + 24, CODE]);
  const no = "the hall's follow code doesn't match";
  assert.equal(findFollow(lobby(CODE + 0x40)), no, "a call of something else");
  assert.equal(findFollow(lobby(CODE, (w) => (w[0] = 0))), no, "no such code");
  assert.equal(
    findFollow({
      lobbyTask: overlayWith(LOBBY, [[CODE, [...FOLLOW_WORDS]]]),
    } as unknown as GameData),
    no,
    "no call",
  );
  for (const k of [10, 11, 12])
    assert.equal(findFollow(lobby(CODE, (w) => (w[k]! += 4))), no, `another offset at ${k}`);
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: the follow code's call is found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const found = findFollow(await loadGame(source, new PatchableImage(source).iso));
    assert.ok(typeof found !== "string", String(found));
    if (region === "EU") assert.deepEqual([found.call, found.target], [0x09aaaae8, FOLLOW]);
  });
}
