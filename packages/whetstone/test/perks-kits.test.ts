import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const SAVE = 0x09999c60;
const HUNTER = 0x09d30000;
const MENU = 0x09d10000;
const TABLE = 0x09c00000;
const RNG = 0x09d20000;
const RNG_OBJECT = 0x09d21000;
/** The kits' first hook-8 site; the five calls follow it in the blob's order. */
const SITE = FIRST_CALL_SITE + 0x1000;
const TP_SITE = FIRST_CALL_SITE + 0x2000;
const GATHER_SITE = FIRST_CALL_SITE + 0x3000;
/** The pouch's offset in the save (EU and FUC), from pouch_slot's own constants. */
const POUCH = 0x6aea6;
/** `struct rf_save_data`'s kit counters (`blob/rf.h`), from its start. */
const GATE_PICKS = SAVE + 0x666e0 + 0x7f6;
const GATE_NETS = SAVE + 0x666e0 + 0x7f8;
const GATE_GATHERED = SAVE + 0x666e0 + 0x7fa;
const PERKS = SAVE + 0x666e0 + 0x7c4;

const NAMES = [
  ...readFileSync(new URL("../blob/perks-chart.h", import.meta.url), "utf8").matchAll(
    /^ {4}\{"([^"]+)"/gm,
  ),
].map((m) => m[1]!);
const at = (name: string) => {
  const k = NAMES.indexOf(name);
  assert.ok(k > 0, name);
  return k;
};

const EXTERNS = {
  ...PERKS_OFF,
  rf_perks_site: 0x8000,
  rf_perks_kits: 1,
  rf_perks_kits_site: SITE,
  rf_perks_kits_pouch: POUCH,
  rf_pad: 0x08a62c64,
  rf_chat_talk: 0x09a95b70,
  rf_town_hud: 0x089cbbec,
  rf_show_message: 0x0883095c,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
  rf_window: 0x0882fc50,
  rf_fill: 0x0882d8dc,
  rf_item_icon: 0x0882e2c0,
  rf_sound: 0x08883988,
  rf_sound_object: 0x08a62d8c,
  rf_reward_confirm: 0x4000,
  rf_perks_board: 1,
};

function game(extra: Record<string, number> = {}) {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...perksObjects()], BLOB, {
    ...EXTERNS,
    ...extra,
  });
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  for (let k = 0; k < 25; k++) cpu.setU16(SAVE + POUCH + k * 4, 0);
  let rngCalls = 0;
  cpu.native.set(RNG, () => {
    rngCalls++;
    return 0;
  });
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  const own = (name: string, on = true) => {
    const k = at(name);
    const word = cpu.u32(PERKS + (k >> 5) * 4);
    cpu.setU32(PERKS + (k >> 5) * 4, on ? word | (1 << (k & 31)) : word & ~(1 << (k & 31)));
  };
  /** A hook-8 call at `site`, returning what the blob did. */
  const call = (site: number, args: readonly number[] = [], s2 = 0, gameCall = 0) => {
    cpu.setU32(MENU, args[0] ?? 0);
    cpu.setU32(MENU + 4, args[1] ?? 0);
    cpu.setU32(MENU + 8, args[2] ?? 0);
    cpu.setU32(MENU + 12, args[3] ?? 0);
    cpu.setU32(MENU + 20, s2);
    cpu.setU32(MENU + 24, site);
    cpu.setU32(MENU + 28, gameCall);
    cpu.setU32(MENU + 32, 0);
    cpu.setU32(MENU + 36, 0xdead);
    cpu.call(blob.symbols.get("rf_hook8")!, [MENU]);
    return { handled: cpu.u32(MENU + 32), result: cpu.u32(MENU + 36) };
  };
  return { cpu, own, call, rngCalls: () => rngCalls };
}

test("the kits answer the use-at-spot slot with an Iron or Mega tool, only with none in the pouch", () => {
  const g = game({
    rf_perks_tools_pouch: 1,
    rf_perks_tools_pouch_site: TP_SITE,
    rf_item_table: TABLE,
  });
  for (const site of [SITE, SITE + 1]) assert.equal(g.call(site, [SAVE]).handled, 0, "unowned");
  g.own("Pickaxe Kit");
  for (const site of [SITE, SITE + 1]) {
    const call = g.call(site, [SAVE]);
    assert.equal(call.handled, 1, `owned at ${site}`);
    assert.equal(g.cpu.u16(call.result), 0x91, "Iron Pickaxe");
  }

  // A pickaxe anywhere in the pouch stops the kit.
  g.cpu.setU16(SAVE + POUCH + 3 * 4, 0x90);
  assert.equal(g.call(SITE, [SAVE]).handled, 0, "the Old Pickaxe is in the pouch");
  g.cpu.setU16(SAVE + POUCH + 3 * 4, 0);
  // Another tool doesn't.
  g.cpu.setU16(SAVE + POUCH + 3 * 4, 0x94);
  assert.equal(g.call(SITE, [SAVE]).handled, 1, "a bug net doesn't stop the pick kit");
  g.cpu.setU16(SAVE + POUCH + 3 * 4, 0);

  g.own("Mega Pickaxe Kit");
  assert.equal(g.cpu.u16(g.call(SITE, [SAVE]).result), 0x92, "Mega Pickaxe");

  // The bug net kit is the same on the bug branch.
  g.own("Bugnet Kit");
  assert.equal(g.call(SITE + 2, [SAVE]).handled, 1);
  assert.equal(g.cpu.u16(g.call(SITE + 2, [SAVE]).result), 0x95, "Iron Bugnet");
  g.cpu.setU16(SAVE + POUCH + 5 * 4, 0x92);
  assert.equal(
    g.cpu.u16(g.call(SITE + 2, [SAVE]).result),
    0x95,
    "a pickaxe doesn't stop the net kit",
  );
  g.own("Mega Bugnet Kit");
  assert.equal(g.cpu.u16(g.call(SITE + 3, [SAVE]).result), 0x96, "Mega Bugnet");
});

test("a Mega kit's break roll is answered with a success; the game's roll only without the kit", () => {
  const g = game({
    rf_perks_tools_pouch: 1,
    rf_perks_tools_pouch_site: TP_SITE,
    rf_item_table: TABLE,
  });
  const roll = (tool: number) => {
    g.cpu.setU16(HUNTER + 0x694, tool);
    return g.call(TP_SITE + 1, [RNG_OBJECT, 1], HUNTER, RNG);
  };

  assert.equal(roll(0x92).handled, 0, "unowned: the game's roll");
  g.own("Pickaxe Kit", false);
  g.own("Mega Pickaxe Kit");
  assert.deepEqual(roll(0x92), { handled: 1, result: 14 }, "the Mega kit never breaks");
  assert.equal(g.rngCalls(), 1, "the RNG still advances");
  // A real Mega Pickaxe in the pouch is the game's to break.
  g.cpu.setU16(SAVE + POUCH + 2 * 4, 0x92);
  assert.equal(roll(0x92).handled, 0, "a real Mega Pickaxe keeps its roll");
  g.cpu.setU16(SAVE + POUCH + 2 * 4, 0);
  // A plain kit's Iron tool still rolls.
  assert.equal(roll(0x91).handled, 0, "the Iron roll is the game's");

  g.own("Bugnet Kit", false);
  g.own("Mega Bugnet Kit");
  assert.deepEqual(roll(0x96), { handled: 1, result: 14 }, "the Mega bug net kit never breaks");
});

test("a real break counts its pickaxe or bug net, and saturates", () => {
  const g = game();
  const broke = (tool: number) => {
    g.cpu.setU16(HUNTER + 0x694, tool);
    return g.call(SITE + 4, [HUNTER, tool, 0xffffffff, 0]);
  };
  broke(0x90);
  assert.equal(g.cpu.u16(GATE_PICKS), 1, "an Old Pickaxe");
  broke(0x92);
  assert.equal(g.cpu.u16(GATE_PICKS), 2, "a Mega Pickaxe");
  broke(0x4c9);
  assert.equal(g.cpu.u16(GATE_PICKS), 3, "the Pickaxe Fish");
  broke(0x94);
  assert.equal(g.cpu.u16(GATE_NETS), 1, "an Old Bugnet");
  broke(0x4ca);
  assert.equal(g.cpu.u16(GATE_NETS), 2, "the Bugnet Fish");
  const before = g.cpu.u16(GATE_PICKS);
  assert.equal(broke(0x7).handled, 0, "another item is no break");
  assert.equal(g.cpu.u16(GATE_PICKS), before);

  g.cpu.setU16(GATE_PICKS, 0xffff);
  broke(0x90);
  assert.equal(g.cpu.u16(GATE_PICKS), 0xffff, "saturates");
});

test("a completed gather counts, and saturates", () => {
  const g = game({ rf_perks_gathering: 1, rf_perks_gathering_site: GATHER_SITE });
  g.call(GATHER_SITE, [0x08a62c7c, 20]);
  assert.equal(g.cpu.u16(GATE_GATHERED), 1);
  g.call(GATHER_SITE, [0x08a62c7c, 21]);
  assert.equal(g.cpu.u16(GATE_GATHERED), 2);
  // Another site isn't a gather.
  g.call(SITE + 4, [HUNTER]);
  assert.equal(g.cpu.u16(GATE_GATHERED), 2);
  g.cpu.setU16(GATE_GATHERED, 0xffff);
  g.call(GATHER_SITE, [0x08a62c7c, 22]);
  assert.equal(g.cpu.u16(GATE_GATHERED), 0xffff, "saturates");
});

test("without the track's code, nothing is substituted or counted", () => {
  const g = game({ rf_perks_kits: 0 });
  g.own("Pickaxe Kit");
  assert.equal(g.call(SITE, [SAVE]).handled, 0);
  g.cpu.setU16(HUNTER + 0x694, 0x90);
  g.call(SITE + 4, [HUNTER]);
  assert.equal(g.cpu.u16(GATE_PICKS), 0);
});

test("without the pouch's offset, the kits don't stand in", () => {
  const g = game({ rf_perks_kits_pouch: 0 });
  g.own("Pickaxe Kit");
  g.own("Bugnet Kit");
  // The broken code would read the save's start as the pouch.
  g.cpu.setU16(SAVE, 0x1234);
  assert.equal(g.call(SITE, [SAVE]).handled, 0, "no Iron Pickaxe stand-in");
  assert.equal(g.call(SITE + 2, [SAVE]).handled, 0, "no Iron Bugnet stand-in");
});
