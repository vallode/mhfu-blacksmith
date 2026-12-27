import assert from "node:assert/strict";
import { test } from "node:test";
import { dungObjects } from "../src/patches/dung.js";
import { scentObjects } from "../src/patches/scent.js";
import { bootBlob } from "./game.js";

const ARG = 0x09900000;
const SAVE = 0x09a00000;
const MANAGER = 0x09c10f20;
const HUNTERS = 0x09980000;
const CLOUD = 0x09990000;
const EXTERNS = {
  rf_game_task: 0x09a5f200,
  rf_monsters: 0x09c121b0,
  rf_em_chunks: 0x09bb89b0,
  rf_scent_merge: 0x09ac9b08,
  rf_scent_hunters: 0x09a4f0c4,
  rf_scent_hunter: 0x088dcebc,
};
const ROOT = 0x09d2c930;
const STATES = 0x09d2b3c0;
const DECIDE = 0x09d2b470;
const FIGHT = 0x09d2b4b0;
const RATHIAN = 1;
const KHEZU = 15;
const AKANTOR = 76;
const AREA = 0x9a;
const FOREST = 2;
const ARENA = 9;

const f32 = (x: number) => new Uint32Array(new Float32Array([x]).buffer)[0]!;

/** A quest with one monster fighting one hunter. */
function quest({ em = RATHIAN, map = FOREST, scent = false } = {}) {
  const g = bootBlob({
    objects: [...dungObjects(), ...(scent ? scentObjects() : [])],
    externs: EXTERNS,
    stubs: [EXTERNS.rf_scent_hunter],
  });
  const { cpu } = g;
  cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  cpu.setU32(EXTERNS.rf_monsters, MANAGER);
  cpu.setU32(EXTERNS.rf_scent_hunters, HUNTERS);
  cpu.setU8(SAVE + 0x6af10, map);

  const m = 0x090bd2e0;
  cpu.setU32(MANAGER + 0x1220, m);
  cpu.setU32(m + 4, 1);
  cpu.setU8(m + 0x1e8, em);
  cpu.setU16(m + 0x29a, AREA);
  cpu.setU16(m + 0x2e4, 3000);
  cpu.setU32(m + 0x4c8, ROOT);
  cpu.setU32(ROOT, STATES);
  cpu.setU32(STATES + 2 * 4, DECIDE);
  cpu.setU16(m + 0x500, 3);
  cpu.setU32(m + 0x4cc, FIGHT);
  cpu.setU16(m + 0x550, 9000);
  g.init(0, SAVE);

  /** One frame of its senses, with hunter 0 in sight; whom it still sees. */
  const frame = () => {
    cpu.setU8(m + 0x513, 1);
    cpu.setU32(ARG, m);
    cpu.setU32(ARG + 28, EXTERNS.rf_scent_merge);
    cpu.setU32(ARG + 32, 0);
    g.hook(8, ARG);
    assert.equal(cpu.u32(ARG + 32), 0, "the game's own call still runs");
    return cpu.u8(m + 0x513);
  };
  const cloud = (place = 3, { kind = 2, x = 0 } = {}) => {
    const c = CLOUD + place * 0x40;
    cpu.setU32(c, f32(x));
    cpu.setU32(c + 0x10, f32(3000));
    cpu.setU8(c + 0x16, kind);
    cpu.setU16(c + 0x18, AREA);
    cpu.setU32(MANAGER + 0x108 + place * 4, c);
  };
  /** Whether the bomb is driving it out, for `chase.c`, its time run out. */
  const drives = () => cpu.call(g.symbol("rf_dung_drives"), [m]);
  return { cpu, m, frame, cloud, drives };
}

test("a Dung Bomb sends a fighting monster to decide with no time left in the area", () => {
  const q = quest();
  q.cpu.setU8(q.m + 0x503, 1);
  q.cpu.setU32(q.m + 0x554, 9500);
  q.cloud();
  assert.equal(q.frame(), 0);
  assert.equal(q.cpu.u8(q.m + 0x503), 0);
  assert.equal(q.cpu.u32(q.m + 0x554), 0);
  assert.equal(q.cpu.u16(q.m + 0x550), 0);
  assert.equal(q.cpu.u16(q.m + 0x500), 2);
  assert.equal(q.cpu.u32(q.m + 0x4cc), DECIDE);
  // Its AI goes on from there: it isn't sent back each frame.
  q.cpu.setU16(q.m + 0x500, 3);
  q.cpu.setU32(q.m + 0x4cc, FIGHT + 8);
  q.frame();
  assert.equal(q.cpu.u32(q.m + 0x4cc), FIGHT + 8);
});

test("smoke, or a cloud out of reach, does nothing", () => {
  const q = quest();
  q.cloud(3, { kind: 1 });
  q.cloud(4, { x: 3001 });
  assert.equal(q.frame(), 1);
  assert.equal(q.cpu.u16(q.m + 0x550), 9000);
});

test("a reaction is waited out before its AI is sent off", () => {
  const q = quest();
  q.cpu.setU8(q.m + 0x4c1, 0x20);
  q.cloud();
  assert.equal(q.frame(), 0);
  assert.equal(q.cpu.u32(q.m + 0x4cc), FIGHT);
  q.cpu.setU8(q.m + 0x4c1, 0);
  q.frame();
  assert.equal(q.cpu.u32(q.m + 0x4cc), DECIDE);
});

test("it's over once the monster is in another area, or after 45 seconds", () => {
  const left = quest();
  left.cloud();
  assert.equal(left.frame(), 0);
  left.cpu.setU16(left.m + 0x29a, AREA + 1);
  assert.equal(left.frame(), 1);

  const stuck = quest();
  stuck.cloud();
  let n = 0;
  while (!stuck.frame()) assert.ok(++n < 2000);
  assert.equal(n, 1350, "frames lost, the burst's included");
});

test("hitting it gets its attention back", () => {
  const q = quest();
  q.cloud();
  assert.equal(q.frame(), 0);
  q.cpu.setU16(q.m + 0x482, 1);
  assert.equal(q.frame(), 1);
});

test("it tells the chases which monster is being driven out", () => {
  const q = quest();
  assert.equal(q.drives(), 0, "no bomb");
  q.cloud();
  q.frame();
  assert.equal(q.drives(), 1);
  q.cpu.setU16(q.m + 0x482, 1);
  q.frame();
  assert.equal(q.drives(), 1, "hit since");
  assert.equal(q.cpu.u16(q.m + 0x550), 0, "but with no time left all the same");
  q.cpu.setU16(q.m + 0x29a, AREA + 1);
  assert.equal(q.drives(), 0, "out");
});

test("arenas, monsters that never leave, and Khezu hunting by scent are left to the game", () => {
  for (const options of [{ map: ARENA }, { em: AKANTOR }, { em: KHEZU, scent: true }]) {
    const q = quest(options);
    // Scent's own hook needs more of a game than this: only dung's work shows.
    if (!options.scent) {
      q.cloud();
      assert.equal(q.frame(), 1);
    } else {
      q.cpu.setU32(q.m + 0x644, EXTERNS.rf_em_chunks);
      q.cloud();
      q.frame();
    }
    assert.equal(q.cpu.u16(q.m + 0x550), 9000);
  }
  const khezu = quest({ em: KHEZU });
  khezu.cloud();
  assert.equal(khezu.frame(), 0, "without scent, Khezu flees like the rest");
});
