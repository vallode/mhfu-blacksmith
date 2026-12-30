/**
 * Hunted from the start of the quest: a monster's AI made to decide afresh,
 * the calls that send off species that only leave by exits, and the exit they
 * take (`blob/pact-hunted.c`, `blob/chase.c`). The rest of Hunted is in
 * `pact-perks.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CAMP, EXTERNS, HUNTER, LARGE, quest, type Quest, take } from "./pact-harness.js";
import { penalty, questOffering } from "./pact-helpers.js";

const HUNTED = /^Hunted/;
const OP_ROUTE = 0x09ab8d48;
const OP_MOVE = 0x09abbc90;
const TWINS = 0x09ce5220;
const CHUNK = EXTERNS.rf_em_chunks + LARGE * 0x1d0;
/** Free memory for the species' tables, the AI root and op operands. */
const DATA = 0x09f40000;
const MOVES = DATA + 0x100;
const WALKS = DATA + 0x800;
const ROOT = DATA + 0x1000;
const STATE0 = DATA + 0x1100;
const RUNNING = DATA + 0x1200;
const OPERAND = DATA + 0x1300;
const MENU = DATA + 0x1400;
/** Where `dung.c`'s answer is stubbed: whether a Dung Bomb drives a monster out. */
const DUNG = DATA + 0x1500;
/** The monster's area and its neighbours: HOME leads to NEAR, NEAR on to FAR. */
const [HOME, NEAR, FAR] = [CAMP + 1, CAMP + 2, CAMP + 3];
/** NEAR at the other time of day. */
const NEAR_TWIN = CAMP + 40;

const AREA = 0x29a;
const X = 0x200;
const EM_ID = 0x1e8;
const POSTURE = 0x280;
const FLOOR = 0x292;
const NO_FLOOR = 0x8000;
const GROUP = 0x298;
const DEST = 0x2e0;
const THINK = 0x4b5;
const RESUME_FLAGS = 0x4c1;
const RESUME = 0x4cc;
const EXIT_RESUME = 0x4fc;
const STATE = 0x500;
const MODE = 0x506;
const PRIORITY = 0x53d;
const CALL = 0x544;
const REASON = 0x545;
const LIMP = 0x546;
const AILMENT = 0x521;
const RUNS = 0x6db;
const CALL_WAIT = 0x54e;
const FOLLOWS = 0x747;

/** Op 3F's exits of the species: from each area, the ones it can go to. */
function exits(q: Quest, graph: Record<number, number[]>) {
  q.cpu.setU32(CHUNK + 0x158, DATA);
  q.cpu.setU32(DATA + 0x18, MOVES);
  let entry = MOVES + 0x100;
  Object.entries(graph).forEach(([area, to], k) => {
    q.cpu.setU16(MOVES + k * 8, Number(area));
    q.cpu.setU16(MOVES + k * 8 + 2, to.length);
    q.cpu.setU32(MOVES + k * 8 + 4, entry);
    for (const next of to) {
      q.cpu.setU16(entry, next);
      entry += 24;
    }
  });
  q.cpu.setU16(MOVES + Object.keys(graph).length * 8, 0xffff);
}

/** The species' walks: from HOME straight to FAR, on any variant of the quest's map. */
function walksTo(q: Quest) {
  const [list, areas, next] = [WALKS + 0x100, WALKS + 0x120, WALKS + 0x140];
  q.cpu.setU32(CHUNK + 0x15c, WALKS);
  q.cpu.setU32(WALKS + 2 * 4, list);
  q.cpu.load(list, [0xffffffff, areas]);
  q.cpu.load(areas, [HOME, next, 0xffff]);
  q.cpu.load(next, [(0xffff << 16) | FAR]);
}

/** A quest with Hunted taken, its monster roaming in HOME and the hunter in `goal`. */
function hunted({
  goal = NEAR,
  set = 4,
  walks = false,
  found = true,
  far = true,
  party = {},
} = {}) {
  const chase = {
    rf_chase_op_route: OP_ROUTE,
    rf_chase_op_move: OP_MOVE,
    rf_chase_stage_twins: TWINS,
    rf_chase_stage_manager: EXTERNS.rf_pact_stage_manager,
    rf_chase_stage_lists: EXTERNS.rf_pact_stage_lists,
    rf_dung_drives: DUNG,
    ...party,
  };
  const none = undefined;
  const externs = found ? { ...EXTERNS, ...chase } : EXTERNS;
  const q = quest(none, none, none, none, none, none, none, externs);
  q.cpu.native.set(DUNG, () => 0);
  q.roam();
  questOffering(penalty(HUNTED), 1, "hunt", q);
  exits(q, { [HOME]: [NEAR], [NEAR]: far ? [HOME, FAR] : [HOME], [FAR]: [NEAR] });
  q.cpu.setU8(CHUNK + 0x152, set);
  q.cpu.setU32(CHUNK + 0x15c, walks ? WALKS : 0);
  const m = q.monster(0, 3000, 1.5);
  q.cpu.setU32(ROOT, ROOT + 0x10);
  q.cpu.setU32(ROOT + 0x10, STATE0);
  q.cpu.setU32(m + 0x4c8, ROOT);
  q.cpu.setU16(m + AREA, HOME);
  q.cpu.setU16(HUNTER + AREA, goal);
  const roaming = () => {
    q.cpu.setU32(m + RESUME, RUNNING);
    q.cpu.setU16(m + STATE, 2);
    q.cpu.setU16(m + MODE, 2);
    q.cpu.setU8(m + GROUP, 1);
    q.cpu.setU8(m + POSTURE, 0);
    q.cpu.setU8(m + THINK, 0);
  };
  roaming();
  const afresh = () => q.cpu.u32(m + RESUME) === STATE0 && q.cpu.u16(m + STATE) === 0;
  take(q, penalty(HUNTED));
  // Whatever the frames before the first of the hunt left.
  const go = () => q.frame();
  return { q, m, roaming, afresh, go };
}

test("Hunted makes a monster decide afresh once for each pair of areas", () => {
  const { q, m, roaming, afresh, go } = hunted();
  go();
  assert.ok(afresh(), "roaming when the hunter came out of camp");
  roaming();
  go();
  assert.ok(!afresh(), "once");
  q.cpu.setU16(HUNTER + AREA, FAR);
  go();
  assert.ok(afresh(), "the hunter in another area");
  roaming();
  q.cpu.setU16(m + AREA, NEAR);
  go();
  assert.ok(afresh(), "it in another");
  roaming();
  q.cpu.setU16(m + AREA, FAR);
  go();
  assert.ok(afresh(), "with the hunter: into the fight");
});

/** One already decided for HOME and NEAR, about to for HOME and FAR with `change` made. */
function decides(change: (q: Quest, m: number) => void) {
  const { q, m, roaming, afresh, go } = hunted();
  go();
  roaming();
  q.cpu.setU16(HUNTER + AREA, FAR);
  change(q, m);
  go();
  return { q, m, afresh, go };
}

test("Hunted lets a flyer finish what it's at in the air, taking off and landing", () => {
  for (const [posture, group, why] of [
    [2, 2, "in the air"],
    [2, 1, "in the air, on another group's move"],
    [0, 2, "taking off or landing"],
  ] as const) {
    const { q, m, afresh, go } = decides((c, at) => {
      c.cpu.setU8(at + POSTURE, posture);
      c.cpu.setU8(at + GROUP, group);
    });
    assert.ok(!afresh(), why);
    q.cpu.setU8(m + POSTURE, 0);
    q.cpu.setU8(m + GROUP, 1);
    go();
    assert.ok(afresh(), `${why}, then down`);
  }
  // Cephadrome swims by the same group, under the sand.
  const under = decides((c, at) => {
    c.cpu.setU8(at + POSTURE, 4);
    c.cpu.setU8(at + GROUP, 2);
  });
  assert.ok(under.afresh(), "under the ground");
});

test("Hunted waits for a monster's reaction to end", () => {
  const { q, m, afresh, go } = decides((c, at) => c.cpu.setU8(at + RESUME_FLAGS, 0xff));
  assert.ok(!afresh());
  q.cpu.setU8(m + RESUME_FLAGS, 0);
  go();
  assert.ok(afresh());
});

test("Hunted cuts short a monster standing about, on the ground alone", () => {
  const thinks = (posture: number, group: number, limp = 0) => {
    const { q, m } = decides((c, at) => {
      c.cpu.setU8(at + LIMP, limp);
      c.cpu.setU8(at + POSTURE, posture);
      c.cpu.setU8(at + GROUP, group);
    });
    return q.cpu.u8(m + THINK);
  };
  assert.equal(thinks(0, 0), 1, "idle");
  assert.equal(thinks(0, 1), 0, "walking");
  assert.equal(thinks(4, 0), 0, "under the ground");
  assert.equal(thinks(0, 0, 1), 0, "limping, so maybe asleep in its nest");
});

test("Hunted leaves a monster already on its way to the hunter be", () => {
  const leaving = (mode: number, dest: number, way = true) =>
    decides((c, at) => {
      // Its walks get it there, its exits don't.
      if (!way) exits(c, { [HOME]: [CAMP] });
      if (!way) walksTo(c);
      c.cpu.setU16(TWINS + NEAR * 2, NEAR_TWIN);
      c.cpu.setU16(TWINS + NEAR_TWIN * 2, NEAR);
      c.cpu.setU16(at + MODE, mode);
      c.cpu.setU16(at + DEST, dest);
      c.cpu.setU32(at + EXIT_RESUME, mode === 9 ? RUNNING : 0);
    }).afresh();
  assert.ok(!leaving(9, NEAR), "by the exit on the way");
  assert.ok(leaving(9, CAMP), "by another exit");
  assert.ok(leaving(9, 0xffff, false), "by one to nowhere named, with none on the way");
  assert.ok(!leaving(9, NEAR_TWIN), "by the exit's stage at the other time of day");
  assert.ok(!leaving(3, NEAR), "a named area, changed on the way");
});

/** With the hunter in its area again, on its way out by `mode`; `change` made last. */
function comesBack(
  mode: number,
  change: (q: Quest, m: number) => void = () => {},
  party: Record<string, number> = {},
) {
  const h = hunted({ party });
  const { q, m, roaming, go } = h;
  q.cpu.setU16(HUNTER + AREA, HOME);
  go(); // decided for the two of them here: only being turned back is left
  const leave = () => {
    roaming();
    q.cpu.setU16(m + MODE, mode);
    for (const area of [0x504, 0x508, DEST, 0x540]) q.cpu.setU16(m + area, NEAR);
    q.cpu.setU32(m + EXIT_RESUME, mode === 9 ? RUNNING : 0);
    q.cpu.setU8(m + GROUP, 2);
    change(q, m);
    go();
  };
  leave();
  return { ...h, leave };
}

test("Hunted turns back a monster walking out as the hunter comes in, each time", () => {
  const { q, m, roaming, afresh, go, leave } = comesBack(9);
  assert.ok(afresh(), "by the group flyers fly by");
  assert.equal(q.cpu.u32(m + EXIT_RESUME), 0);
  assert.equal(q.cpu.u16(m + DEST), HOME);
  leave();
  assert.ok(afresh(), "again");
  // Its first move back in the fight isn't cut short by another.
  roaming();
  q.cpu.setU16(HUNTER + AREA, NEAR);
  go();
  q.cpu.setU16(HUNTER + AREA, HOME);
  leave();
  assert.ok(afresh(), "the hunter out and in");
  roaming();
  go();
  assert.ok(!afresh(), "once");
  assert.ok(comesBack(9, (c, at) => c.cpu.setU8(at + POSTURE, 4)).afresh(), "under the ground");
  assert.ok(comesBack(3, (c, at) => c.cpu.setU8(at + GROUP, 1)).afresh(), "on foot, by its route");
});

test("Hunted turns back a monster flying out by its route, which it lands by", () => {
  for (const posture of [0, 2]) {
    const { q, m, afresh } = comesBack(3, (c, at) => c.cpu.setU8(at + POSTURE, posture));
    assert.ok(!afresh(), "its script goes on");
    assert.equal(q.cpu.u16(m + MODE), 3);
    for (const area of [0x504, 0x508, DEST]) assert.equal(q.cpu.u16(m + area), HOME);
    assert.equal(q.cpu.u16(m + 0x540), HOME);
  }
});

test("Hunted doesn't slide a monster it has turned back to the hunter before it has turned", () => {
  const { q, m, leave } = comesBack(3, (c, at) => {
    c.cpu.setU8(at + POSTURE, 2);
    c.cpu.setU16(at + FLOOR, NO_FLOOR);
  });
  const f32 = (x: number) => new Uint32Array(new Float32Array([x]).buffer)[0]!;
  q.cpu.setU32(HUNTER + X, f32(5000));
  q.cpu.setU32(m + X, 0);
  leave();
  q.frame();
  assert.equal(q.cpu.u32(m + X), 0, "flying out");
  const moves = (mode: number, goal: number, runs = 1) => {
    const at = q.cpu.u32(m + X);
    q.cpu.setU8(m + RUNS, runs);
    q.cpu.setU16(m + MODE, mode);
    q.cpu.setU16(m + 0x540, goal);
    q.frame();
    return q.cpu.u32(m + X) !== at;
  };
  assert.ok(moves(2, 0xffff), "come in, over no floor");
  assert.ok(moves(2, HOME), "taken to the fight on the way, its goal kept");
  assert.ok(!moves(3, 0xffff, 0), "another console's, flying by its route");
  assert.ok(moves(2, 0xffff, 0), "another console's, come in");
  for (const runs of [0, 1]) {
    q.cpu.setU16(m + DEST, NEAR);
    assert.ok(moves(0, 0xffff, runs), `last bound for another area, runs ${runs}`);
    assert.ok(!moves(9, 0xffff, runs), `leaping to an exit, runs ${runs}`);
  }
});

test("Hunted leaves a swimmer where it leaps, over no floor, but slides the rest", () => {
  const f32 = (x: number) => new Uint32Array(new Float32Array([x]).buffer)[0]!;
  const slid = (emId: number) => {
    const { q, m } = comesBack(2, (c, at) => {
      c.cpu.setU8(at + POSTURE, 2);
      c.cpu.setU16(at + FLOOR, NO_FLOOR);
    });
    q.cpu.setU8(m + EM_ID, emId);
    // A large monster's stat set.
    q.cpu.setU8(EXTERNS.rf_em_chunks + emId * 0x1d0 + 0x14f, 1);
    q.cpu.setU32(HUNTER + X, f32(5000));
    q.cpu.setU32(m + X, 0);
    q.frame();
    return q.cpu.u32(m + X) !== 0;
  };
  for (const emId of [21, 46, 83]) assert.ok(!slid(emId), `swimmer ${emId}`);
  // Yian Kut-Ku, then species with no walks: Gravios, Basarios, Black Gravios, Rajang.
  for (const emId of [6, 17, 22, 47, 53]) assert.ok(slid(emId), `species ${emId}`);
});

test("Hunted slides a monster towards the same hunter on every console", () => {
  const [PLAYERS, UNIT, party] = [DATA + 0x1600, DATA + 0x1610, DATA + 0x1700];
  const { q, m } = comesBack(
    2,
    (c, at) => {
      c.cpu.setU8(at + POSTURE, 2);
      c.cpu.setU16(at + FLOOR, NO_FLOOR);
    },
    { rf_party_players: PLAYERS, rf_party_unit: UNIT },
  );
  const f32 = (x: number) => new Uint32Array(new Float32Array([x]).buffer)[0]!;
  const float = (x: number) => new Float32Array(new Uint32Array([x]).buffer)[0]!;
  q.cpu.setU32(PLAYERS, party);
  let units = [0, party, HUNTER];
  q.cpu.native.set(UNIT, (cpu) => units[cpu.reg[5]!] ?? 0);
  q.cpu.setU32(HUNTER + X, f32(5000));
  q.cpu.setU32(party + X, f32(-5000));
  q.cpu.setU8(party + 4, 1);
  q.cpu.setU8(HUNTER + 4, 1);
  const slid = (area: number) => {
    q.cpu.setU16(party + AREA, area);
    q.cpu.setU16(m + DEST, HOME);
    q.cpu.setU32(m + X, 0);
    q.frame();
    return Math.sign(float(q.cpu.u32(m + X)));
  };
  assert.equal(slid(HOME), -1, "the first hunter's");
  assert.equal(slid(NEAR), 1, "who is elsewhere: the next one's");
  q.cpu.setU8(party + 4, 0);
  assert.equal(slid(HOME), 1, "who isn't in play");
  units = [];
  assert.equal(slid(HOME), 1, "nobody found: this console's");
  q.cpu.setU32(PLAYERS, 0);
  assert.equal(slid(HOME), 1, "no party");
});

test("Hunted lets a Dung Bomb drive a monster off", () => {
  const { q, m, roaming, afresh, go, leave } = comesBack(9);
  const bomb = (has: number) =>
    q.cpu.native.set(DUNG, (cpu) => Number(cpu.reg[4]! >>> 0 === m && has));
  for (const mode of [3, 9]) {
    bomb(1);
    leave();
    q.cpu.setU16(m + MODE, mode);
    go();
    assert.ok(!afresh() && q.cpu.u16(m + DEST) === NEAR, `mode ${mode}`);
  }
  // The hunter out and in again.
  roaming();
  q.cpu.setU16(HUNTER + AREA, NEAR);
  go();
  q.cpu.setU16(HUNTER + AREA, HOME);
  roaming();
  go();
  assert.ok(!afresh(), "nor made to decide with them there");
  bomb(0);
  go();
  assert.ok(afresh(), "over: back into the fight");
});

test("Hunted sends a monster on its way by a named area after the hunter, on the console that runs it", () => {
  for (const runs of [0, 1]) {
    const { q, m, go } = hunted({ goal: FAR });
    q.cpu.setU16(m + MODE, 3);
    q.cpu.setU8(m + POSTURE, 2);
    for (const area of [0x504, 0x508, DEST]) q.cpu.setU16(m + area, NEAR);
    q.cpu.setU8(m + RUNS, runs);
    go();
    assert.equal(q.cpu.u16(m + DEST), runs ? FAR : NEAR);
  }
});

test("Hunted has a monster brought down before it had turned decide afresh", () => {
  const { q, m, afresh, go } = comesBack(3, (c, at) => c.cpu.setU8(at + POSTURE, 2));
  q.cpu.setU8(m + POSTURE, 0);
  q.cpu.setU8(m + GROUP, 3);
  go();
  assert.ok(afresh());
  assert.equal(q.cpu.u16(m + 0x540), 0xffff);
});

test("Hunted doesn't turn back a monster that can't be, or that another console runs", () => {
  const stays = (mode: number, at: number, value: number) => {
    const { q, m, afresh } = comesBack(mode, (c, unit) => c.cpu.setU8(unit + at, value));
    return !afresh() && q.cpu.u16(m + DEST) === NEAR;
  };
  for (const mode of [3, 9]) {
    assert.ok(stays(mode, AILMENT, 1), "asleep or paralysed");
    assert.ok(stays(mode, 0x5f0, 1), "in a pit");
    assert.ok(stays(mode, 0x5f2, 1), "in a shock trap");
  }
  assert.ok(stays(9, RUNS, 0), "another console's");
  assert.ok(stays(9, POSTURE, 2), "leaping to an exit");
  assert.ok(stays(9, RESUME_FLAGS, 0xff), "in a reaction");
});

test("Hunted gives another console's flying monster this area to fly to, without turning it", () => {
  const copy = (mode: number, change: (q: Quest, m: number) => void = () => {}) => {
    const { q, m, afresh } = comesBack(mode, (c, unit) => {
      c.cpu.setU8(unit + RUNS, 0);
      c.cpu.setU8(unit + POSTURE, 2);
      change(c, unit);
    });
    assert.ok(!afresh(), "its AI is the other console's");
    return [q.cpu.u16(m + DEST), q.cpu.u16(m + 0x540)];
  };
  assert.deepEqual(copy(3), [HOME, 0xffff], "by its route");
  const left = [NEAR, NEAR];
  assert.deepEqual(copy(2), left, "in the fight");
  assert.deepEqual(copy(1), left, "at neither");
  assert.deepEqual(
    copy(3, (c, m) => c.cpu.setU8(m + AILMENT, 1)),
    left,
    "held down",
  );
  assert.deepEqual(
    copy(3, (c) => c.cpu.native.set(DUNG, () => 1)),
    left,
    "driven off",
  );
  const walks = copy(3, (c, m) => {
    c.cpu.setU8(m + POSTURE, 0);
    c.cpu.setU8(m + GROUP, 1);
  });
  assert.deepEqual(walks, left, "on foot");
  const nowhere = copy(3, (c, m) => c.cpu.setU16(m + DEST, 0xffff));
  assert.deepEqual(nowhere, [0xffff, NEAR], "bound nowhere");
});

test("Hunted turns back a flight whose stored route alone leads away, as after a handover", () => {
  const { q, m, go } = comesBack(3, (c, unit) => {
    c.cpu.setU8(unit + POSTURE, 2);
    c.cpu.setU16(unit + DEST, HOME);
    c.cpu.setU16(unit + 0x540, 0xffff);
  });
  const route = () => [0x504, 0x508, DEST, 0x540].map((at) => q.cpu.u16(m + at));
  assert.deepEqual(route(), [HOME, HOME, HOME, HOME]);
  // Not a place in this area, by the same field.
  q.cpu.setU16(m + MODE, 2);
  q.cpu.setU16(m + 0x504, 3);
  q.cpu.setU16(m + 0x540, 0xffff);
  go();
  assert.deepEqual(route(), [3, HOME, HOME, 0xffff]);
});

test("Hunted has a monster with no place to fly to in an area go on to the last one", () => {
  const { q, m } = hunted({ goal: HOME });
  const aim = (at?: number[]) => {
    if (at) at.forEach((x, k) => q.cpu.setU32(m + 0x5d0 + k * 4, bits(x)));
    q.frame();
    return [0, 4, 8].map((k) => q.cpu.u32(m + 0x5d0 + k));
  };
  const bits = (x: number) => new Uint32Array(new Float32Array([x]).buffer)[0]!;
  const place = [16000, 3000, 4000];
  const corner = [1000, 0, 1000];
  assert.deepEqual(aim(place), place.map(bits));
  assert.deepEqual(aim(corner), place.map(bits), "the last");
  assert.deepEqual(aim(), place.map(bits), "and it stays");
  assert.deepEqual(aim([1000, 0, 4000]), [1000, 0, 4000].map(bits), "one that is a place");
  aim(place);
  q.cpu.setU16(m + AREA, NEAR);
  q.cpu.setU16(HUNTER + AREA, NEAR);
  assert.deepEqual(aim(), place.map(bits), "walked in");
  assert.deepEqual(aim(corner), corner.map(bits), "with only another area's");
  aim(place);
  q.cpu.setU16(m + AREA, HOME);
  q.cpu.setU16(HUNTER + AREA, HOME);
  const there = [4000, 2000, 4000];
  assert.deepEqual(aim(there), there.map(bits));
  assert.deepEqual(aim(corner), there.map(bits), "the one it flew in by");
});

test("Hunted calls a monster that only leaves when called", () => {
  const { q, m, go } = hunted();
  q.cpu.setU16(m + CALL_WAIT, 600);
  go();
  const call = () => [CALL, REASON, PRIORITY].map((at) => q.cpu.u8(m + at));
  assert.deepEqual(call(), [1, 1, 0xff]);
  assert.equal(q.cpu.u16(m + CALL_WAIT), 0, "answered at once");
  q.cpu.setU16(m + AREA, NEAR);
  q.cpu.setU16(m + CALL_WAIT, 600);
  go();
  assert.deepEqual(call(), [0, 0, 0xff], "with the hunter: no call");
  assert.equal(q.cpu.u16(m + CALL_WAIT), 600);
});

test("Hunted doesn't call a monster that sets off by itself", () => {
  const called = (options: Parameters<typeof hunted>[0]) => {
    const { q, m, go } = hunted(options);
    go();
    assert.equal(q.cpu.u8(m + PRIORITY), 0xff, "after the hunter all the same");
    return q.cpu.u8(m + CALL);
  };
  assert.equal(called({ walks: true, set: 7 }), 0, "Congalala leaves on its area time");
  assert.equal(called({ set: 9 }), 0, "and Daimyo Hermitaur, by exits alone");
  assert.equal(called({ walks: true, set: 4 }), 1, "the dromes' script needs it, walks or not");
  assert.equal(called({ set: 0 }), 0, "a script that answers none");
  assert.equal(called({ found: false }), 0, "nothing to send it the right way with");
});

test("Hunted leaves a monster be while its species has no way to the hunter", () => {
  for (const walks of [false, true]) {
    const { q, m, go } = hunted({ goal: FAR, far: false, walks });
    go();
    assert.deepEqual(
      [PRIORITY, CALL, FOLLOWS].map((at) => q.cpu.u8(m + at)),
      [0, 0, 0],
      "left to the game",
    );
    q.cpu.setU16(HUNTER + AREA, NEAR);
    go();
    assert.deepEqual(
      [PRIORITY, FOLLOWS].map((at) => q.cpu.u8(m + at)),
      [0xff, 2],
    );
  }
});

test("Hunted doesn't send a species with an exit table by the walks it borrows from Rathian", () => {
  const { q, m, go } = hunted({ goal: FAR, far: false, walks: true });
  const rathian = EXTERNS.rf_em_chunks + 0x1d0;
  // Her walks get from HOME to FAR: {map -1, areas}, {area, neighbours}, neighbours.
  const [list, areas, next] = [WALKS + 0x100, WALKS + 0x120, WALKS + 0x140];
  q.cpu.setU32(WALKS + 2 * 4, list);
  q.cpu.load(list, [0xffffffff, areas]);
  q.cpu.load(areas, [HOME, next, 0xffff]);
  q.cpu.load(next, [(0xffff << 16) | FAR]);
  go();
  assert.equal(q.cpu.u8(m + PRIORITY), 0xff, "its own walks: it can get there");
  q.cpu.setU32(rathian + 0x15c, WALKS);
  go();
  assert.equal(q.cpu.u8(m + PRIORITY), 0, "hers: left to the game");
  // One with no exit table does fly by them, as Rathalos.
  q.cpu.setU16(MOVES, 0xffff);
  go();
  assert.equal(q.cpu.u8(m + PRIORITY), 0xff);
});

test("Hunted leaves one with Rathian's walks to the game on a map its exits don't list", () => {
  const { q, m, go } = hunted({ goal: FAR, walks: true });
  exits(q, { 98: [97], 97: [98] });
  go();
  assert.equal(q.cpu.u8(m + PRIORITY), 0xff, "its own walks: taken by roam's paths");
  q.cpu.setU32(EXTERNS.rf_em_chunks + 0x1d0 + 0x15c, WALKS);
  go();
  assert.equal(q.cpu.u8(m + PRIORITY), 0, "hers: roam has none for it");
});

test("Hunted lets an unaware monster's reaction end before it notices the hunter", () => {
  const { q, m, roaming, afresh, go } = hunted();
  // Taking the pact decided for HOME and NEAR.
  roaming();
  q.cpu.setU16(HUNTER + AREA, FAR);
  q.cpu.setU8(m + 0x4b9, 0);
  q.cpu.setU8(m + RESUME_FLAGS, 0x30);
  go();
  assert.deepEqual([q.cpu.u8(m + 0x4b9), q.cpu.u8(m + RESUME_FLAGS)], [0, 0x30]);
  assert.ok(!afresh());
  q.cpu.setU8(m + RESUME_FLAGS, 0);
  go();
  assert.equal(q.cpu.u8(m + 0x4b9), 1);
  assert.ok(afresh());
});

test("Hunted lets a monster asleep, paralysed or in a trap be until it's over", () => {
  for (const [at, value] of [
    [AILMENT, 2],
    [AILMENT, 4],
    [AILMENT, 5],
    [0x5f0, 1],
    [0x5f2, 1],
  ] as const) {
    const { q, m, afresh, go } = decides((c, monster) => c.cpu.setU8(monster + at, value));
    assert.ok(!afresh(), `+0x${at.toString(16)} ${value}`);
    assert.equal(q.cpu.u8(m + THINK), 0);
    q.cpu.setU8(m + at, 0);
    go();
    assert.ok(afresh());
  }
});

test("Hunted sends off no monster another console runs, until this one does", () => {
  const { q, m, afresh, go } = decides((c, at) => c.cpu.setU8(at + RUNS, 0));
  assert.ok(!afresh());
  assert.equal(q.cpu.u8(m + CALL), 0);
  q.cpu.setU8(m + RUNS, 1);
  go();
  assert.ok(afresh());
  assert.equal(q.cpu.u8(m + CALL), 1);
});

test("Hunted leaves Yama Tsukami, whose script waits on its quest, be", () => {
  const { q, m, afresh, go } = decides((c, at) => {
    c.cpu.setU8(EXTERNS.rf_em_chunks + 58 * 0x1d0 + 0x14f, 1);
    c.cpu.setU8(at + 0x1e8, 58);
  });
  go();
  assert.ok(!afresh());
  assert.equal(q.cpu.u8(m + PRIORITY), 0);
});

test("a Hunted monster that has answered its call isn't held once it's let go", () => {
  const { q, m, go } = hunted();
  go();
  // As its script does, as it takes its exit.
  for (const at of [CALL, REASON, PRIORITY]) q.cpu.setU8(m + at, 0);
  q.cpu.setU16(HUNTER + AREA, CAMP);
  go();
  assert.equal(q.cpu.u8(m + FOLLOWS), 3);
});

test("a Hunted monster isn't held where it stands, until it's let go", () => {
  const { q, m, go } = hunted();
  go();
  assert.equal(q.cpu.u8(m + FOLLOWS), 2);
  q.cpu.setU16(HUNTER + AREA, CAMP);
  go();
  assert.equal(q.cpu.u8(m + FOLLOWS), 3, "the hunter in Base Camp: loose while it's aware");
  go();
  assert.equal(q.cpu.u8(m + FOLLOWS), 3);
  q.cpu.setU8(m + 0x4b9, 0);
  go();
  assert.equal(q.cpu.u8(m + FOLLOWS), 0, "it has lost them: the game's");
  q.cpu.setU8(m + 0x4b9, 1);
  go();
  assert.equal(q.cpu.u8(m + FOLLOWS), 0, "aware by itself later: the game's");
});

test("a Hunted monster takes the exit on the way to the hunter", () => {
  const { q, m, go } = hunted({ goal: FAR });
  go();
  let asked = -1;
  q.cpu.native.set(OP_MOVE, () => {
    asked = (q.cpu.u8(q.cpu.reg[5]! >>> 0) << 8) | q.cpu.u8((q.cpu.reg[5]! >>> 0) + 1);
    return RUNNING;
  });
  /** The AI's op 3F for the nearest exit: the one the game was asked for, -1 where the call is the game's. */
  const exit = () => {
    asked = -1;
    q.cpu.load(OPERAND, [0x0a_ff_ff]);
    q.cpu.load(MENU, [m, OPERAND, 0, 0, 0, 0, 0, OP_MOVE, 0, 0]);
    q.cpu.call(q.symbol("rf_hook8"), [MENU]);
    return asked;
  };
  assert.equal(exit(), NEAR, "two areas off: the first on the way");
  // The script clears the call it answers (EU 0x09ABF008) before it takes an exit.
  for (const at of [CALL, REASON, PRIORITY]) q.cpu.setU8(m + at, 0);
  assert.equal(exit(), NEAR, "the call answered");
  q.cpu.setU16(m + AREA, NEAR);
  assert.equal(exit(), FAR);
  // An area whose only exit names no other (Khezu's nest): as the script has it.
  exits(q, { [NEAR]: [0xffff] });
  assert.equal(exit(), -1, "an exit to nowhere named");
  exits(q, {});
  assert.equal(exit(), FAR, "a map the table hasn't: roam.c finds the path");
  q.cpu.setU16(HUNTER + AREA, 0xffff);
  assert.equal(exit(), -1, "the hunter between areas");
  q.cpu.setU16(HUNTER + AREA, CAMP);
  assert.equal(exit(), -1, "just stepped into Base Camp");
  go();
  assert.equal(exit(), -1, "let go");
});

test("Hunted decides afresh again once the hunter has been back to Base Camp", () => {
  const { q, m, roaming, afresh, go } = hunted();
  go();
  assert.ok(afresh());
  q.cpu.setU16(HUNTER + AREA, CAMP);
  roaming();
  go();
  assert.ok(!afresh(), "let go");
  q.cpu.setU16(HUNTER + AREA, NEAR);
  go();
  assert.ok(afresh(), "the same areas as before");
  assert.equal(q.cpu.u8(m + PRIORITY), 0xff);
});

test("Hunted takes its own call back as it lets a monster go", () => {
  const { q, m, go } = hunted();
  go();
  assert.equal(q.cpu.u8(m + CALL), 1);
  q.cpu.setU16(HUNTER + AREA, CAMP);
  go();
  assert.deepEqual(
    [CALL, REASON, PRIORITY].map((at) => q.cpu.u8(m + at)),
    [0, 0, 0],
  );
});

test("Hunted's time apart starts over once the hunter has been back to Base Camp", () => {
  const { q, m, go } = hunted();
  for (let k = 0; k <= 2700; k++) q.frame(0, false);
  go();
  assert.equal(q.cpu.u8(m + PRIORITY), 0, "given up");
  q.cpu.setU16(HUNTER + AREA, CAMP);
  go();
  q.cpu.setU16(HUNTER + AREA, NEAR);
  go();
  assert.equal(q.cpu.u8(m + PRIORITY), 0xff, "after them again");
});
