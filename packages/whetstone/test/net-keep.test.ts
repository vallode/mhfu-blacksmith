// One login from place to place (blob/net-keep.c): which ends and starts of
// the game's ad hoc net are answered and which are made, and when a login
// that was kept ends.
import assert from "node:assert/strict";
import { test } from "node:test";
import { bootGhosts } from "./ghosts-boot.js";

const EXT = 0x08b10000;
const TABLE = 0x08c00000;
const TOWN = 0x08c80000;
const SAVE_TASK = 0x08c90000;
const NET = 0x08ca2000;
const GET_STATE = 0x08b0e180;
const [NET_INIT, ADHOC_INIT, CTL_INIT] = [0x08b0e200, 0x08b0e240, 0x08b0e280];
const [CTL_TERM, ADHOC_TERM, NET_TERM] = [0x08b0e2c0, 0x08b0e300, 0x08b0e340];
const UP = 0x08b0e380;
const LIBRARIES = {
  rf_keep_net_init: NET_INIT,
  rf_keep_adhoc_init: ADHOC_INIT,
  rf_keep_ctl_init: CTL_INIT,
  rf_ghost_ctl_term: CTL_TERM,
  rf_ghost_adhoc_term: ADHOC_TERM,
  rf_ghost_net_term: NET_TERM,
  rf_keep_up: UP,
};
const HOLD = 600;
const LEAVE_WAIT = 60;
const MOST = 40;
const DISCONNECTED = 0;
const CONNECTED = 1;
const INITS = ["net init", "adhoc init", "ctl init"];
const TERMS = ["ctl term", "adhoc term", "net term"];

function game({ getState = true } = {}) {
  const externs: Record<string, number> = {
    rf_net_online: 0x10,
    ...LIBRARIES,
    ...(getState && { sceNetAdhocctlGetState: GET_STATE }),
  };
  const targets = Object.values(LIBRARIES);
  const g = bootGhosts(
    externs,
    EXT,
    targets.map((target, k) => ({ call: 0x088ac000 + k * 0x40, target })),
  );
  const { cpu, arg } = g;
  const link = externs.rf_net_link!;
  /** What reached the system, in order. */
  const made: string[] = [];
  let up = false;
  let state = DISCONNECTED;
  for (const [name, at] of [
    ...INITS.map((n, k) => [n, [NET_INIT, ADHOC_INIT, CTL_INIT][k]!] as const),
    ...TERMS.map((n, k) => [n, [CTL_TERM, ADHOC_TERM, NET_TERM][k]!] as const),
  ])
    cpu.native.set(at, () => {
      made.push(name);
      if (name === "ctl init") up = true;
      if (name === "ctl term") [up, state] = [false, DISCONNECTED];
      return 0;
    });
  cpu.native.set(UP, () => (made.push("step"), 7));
  cpu.native.set(GET_STATE, () => {
    if (!up) return 0x80410b08;
    cpu.setU32(arg(0), state);
    return 0;
  });
  cpu.setU32(externs.rf_ghost_players!, TABLE);
  cpu.setU32(externs.rf_net_state!, NET);
  cpu.setU32(externs.rf_ghost_town!, TOWN);
  cpu.setU32(externs.rf_ghost_save_task!, SAVE_TASK);
  g.init();
  const call = (target: number) => cpu.call(g.hooks!.calls[1 + targets.indexOf(target)]!, [0]) | 0;
  const frames = (n = 1) => {
    for (let k = 0; k < n; k++) g.hook(2, 0x08b00000);
  };
  const phase = (at: number, progress: number) => {
    cpu.setU8(link, at);
    cpu.setU8(link + 5, progress);
  };
  return {
    init: () => g.init(),
    made: () => made.splice(0),
    call,
    frames,
    /** In the halls, as the game's network state has it. */
    hall: (on: boolean) => cpu.setU32(NET + 0x10, on ? 1 : 0),
    state: (s: number) => (state = s),
    error: (code: number) => cpu.setU32(link + 8, code),
    type: (t: number) => cpu.setU8(link + 4, t),
    /** The net code's bring-up, its group joined. */
    comesUp: () => {
      cpu.setU8(link + 4, 1);
      cpu.setU32(link + 8, 0);
      const step = call(UP);
      if (step === 7) {
        for (const at of [NET_INIT, ADHOC_INIT, CTL_INIT]) assert.equal(call(at), 0);
        phase(1, 4);
        state = CONNECTED;
        frames();
      }
      return step;
    },
    /** ... and its way down, its group left first. */
    goesDown: () => {
      state = DISCONNECTED;
      for (const at of [CTL_TERM, ADHOC_TERM, NET_TERM]) assert.equal(call(at), 0);
      phase(0, 0);
    },
  };
}

/** Online in a hall, on the first login. */
function inHall(options = {}) {
  const g = game(options);
  g.hall(true);
  g.comesUp();
  assert.deepEqual(g.made(), ["step", ...INITS]);
  return g;
}

test("from hall to hall it's one login: neither the ends nor the starts are made", () => {
  const g = inHall();
  for (let k = 0; k < 3; k++) {
    g.goesDown();
    g.frames(30);
    g.comesUp();
    assert.deepEqual(g.made(), ["step"]);
  }
});

test("a login kept with no net on it ends after 20 seconds, and the next is a new one", () => {
  const g = inHall();
  g.goesDown();
  g.frames(HOLD - 1);
  assert.deepEqual(g.made(), []);
  g.frames();
  assert.deepEqual(g.made(), TERMS);
  g.comesUp();
  assert.deepEqual(g.made(), ["step", ...INITS]);
});

test("out of the halls with Online off, it ends at once", () => {
  const g = inHall();
  g.goesDown();
  g.hall(false);
  g.frames();
  assert.deepEqual(g.made(), TERMS);
  g.frames(5);
  assert.deepEqual(g.made(), []);
});

test("the next net waits for the last group to be left, and for 2 seconds at most", () => {
  const g = inHall();
  g.goesDown();
  g.state(CONNECTED);
  assert.equal(g.comesUp(), 0);
  assert.equal(g.comesUp(), 0);
  assert.deepEqual(g.made(), []);
  g.state(DISCONNECTED);
  assert.equal(g.comesUp(), 7);
  assert.deepEqual(g.made(), ["step"]);

  g.goesDown();
  g.state(CONNECTED);
  let waits = 0;
  while (g.comesUp() === 0) waits++;
  assert.equal(waits, LEAVE_WAIT);
  assert.deepEqual(g.made(), [...TERMS, "step", ...INITS]);
});

test("a net that went wrong isn't kept: an error, a group not left, or one that never got through", () => {
  const failed = inHall();
  failed.error(0x80410b01);
  failed.goesDown();
  assert.deepEqual(failed.made(), TERMS);

  const still = inHall();
  still.state(CONNECTED);
  still.call(CTL_TERM);
  assert.deepEqual(still.made(), ["ctl term"]);

  const never = game();
  never.hall(true);
  for (const at of [NET_INIT, ADHOC_INIT, CTL_INIT]) never.call(at);
  never.type(1);
  never.made();
  never.goesDown();
  assert.deepEqual(never.made(), TERMS);
});

test("a bring-up that turns back halfway keeps the login, and nothing ends it in between", () => {
  const g = inHall();
  g.goesDown();
  g.call(UP);
  g.call(NET_INIT);
  g.frames(HOLD * 2);
  assert.deepEqual(g.made(), ["step"], "its libraries are there for the rest of it");
  g.call(NET_TERM);
  g.frames(HOLD);
  assert.deepEqual(g.made(), TERMS);
});

test("one login takes 40 nets after its first, then ends", () => {
  const g = inHall();
  for (let k = 0; k < MOST; k++) {
    g.goesDown();
    g.comesUp();
  }
  assert.ok(g.made().every((what) => what === "step"));
  g.goesDown();
  assert.deepEqual(g.made(), TERMS);
});

test("a save loaded while a login is kept ends it, and one with nothing kept makes no calls", () => {
  const g = inHall();
  g.goesDown();
  g.init();
  assert.deepEqual(g.made(), TERMS);
  g.init();
  assert.deepEqual(g.made(), []);
});

test("infrastructure never comes up on a kept login, and without the added call nothing is kept", () => {
  const g = inHall();
  g.goesDown();
  g.type(2);
  assert.equal(g.call(UP), 7);
  assert.deepEqual(g.made(), [...TERMS, "step"]);

  const without = inHall({ getState: false });
  without.goesDown();
  assert.deepEqual(without.made(), TERMS);
});
