import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FIRST_CALL_SITE,
  MENU,
  type HookSites,
  type MenuSites,
} from "../src/patches/game-hooks.js";
import { decodeObjects } from "../src/blob/link.js";
import { introObjects, prepareIntro } from "../src/patches/intro.js";
import { jalTo } from "../src/patches/mips.js";
import { BUTTON, HUD, VADDR, bootBlob } from "./game.js";
import { saved } from "./save-data.js";
import { RELEASE_NOTICE_TEST_OBJECTS } from "./release-notice-test-object.js";

/** `struct rf_save_data`'s magic and intro (`blob/rf.h`). */
const MAGIC = saved("magic");
const INTRO = saved("intro");
const DUE = 1;
const SEEN = 2;
const PRINTER = 0x09a20000;
const PAD = 0x09a30000;
const CTRL = 0x09a31000;
const VERSION = 0x08a00000;
/** The town HUD's layer 11 (EU). */
const LAYER_11 = 0x088346d8;
const CALL = 0x088343dc;
const EXTERNS = {
  rf_intro_site: FIRST_CALL_SITE,
  rf_pad: 0x089cbbe8,
  rf_printer: 0x089cbbf0,
  rf_print: 0x08891474,
  rf_window: 0x0882e2a0,
  rf_version: VERSION,
};
/** village-ghosts.c's send to the beacon, which release-notice.c asks through. */
const TO_BEACON = 0x08900000;
const CROSS = BUTTON.cross;
const CALM = 3;

/** A town drawing its HUD, over a save with (`magic`) or without Whetstone's data. */
function town({ magic = false, intro = 0, notices = false } = {}) {
  const g = bootBlob({
    objects: notices
      ? [...introObjects(), ...decodeObjects(RELEASE_NOTICE_TEST_OBJECTS)]
      : introObjects(),
    externs: notices ? { ...EXTERNS, rf_ghost_to_beacon: TO_BEACON } : EXTERNS,
    hooks: { calls: [{ call: CALL, target: LAYER_11 }] },
  });
  const { cpu, blob } = g;
  const hooks = g.hooks!;
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  cpu.write(VERSION, Buffer.from("2026.12.04\0", "latin1"));
  cpu.setU32(EXTERNS.rf_pad, PAD);
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  if (magic) cpu.setU32(MAGIC, 0x31534652);
  cpu.setU8(INTRO, intro);
  let layers = 0;
  cpu.native.set(LAYER_11, () => {
    assert.equal(reg(4), HUD);
    layers++;
    return 0x11;
  });
  const windows: { x: number; y: number; w: number; h: number; text: string; layer: number }[] = [];
  cpu.native.set(EXTERNS.rf_window, () => {
    assert.equal(reg(4), HUD);
    const rect = reg(5);
    windows.push({
      x: cpu.u16(rect),
      y: cpu.u16(rect + 2),
      w: cpu.u16(rect + 4),
      h: cpu.u16(rect + 6),
      text: cpu.string(reg(6)),
      layer: cpu.u8(HUD + 0x534),
    });
    return 0;
  });
  const prints: string[] = [];
  cpu.native.set(EXTERNS.rf_print, () => {
    assert.equal(reg(4), PRINTER);
    prints.push(cpu.string(reg(7)).replace("%s", cpu.string(reg(8))));
    return 0;
  });
  const asks: Buffer[] = [];
  if (notices) {
    cpu.native.set(TO_BEACON, () => {
      const at = reg(4);
      asks.push(Buffer.from(Array.from({ length: reg(5) }, (_, k) => cpu.u8(at + k))));
      return 1;
    });
  }
  g.init();
  const sym = (name: string) => blob.symbols.get(name)!;
  /** The village ghosts' frame while Online is on, with a packet from the beacon if any. */
  const online = (packet?: Buffer) => {
    cpu.call(sym("rf_release_frame"), []);
    if (packet) {
      const at = 0x09a40000;
      cpu.write(at, packet);
      cpu.call(sym("rf_release_packet"), [at, packet.length]);
    }
  };
  const offline = () => cpu.call(sym("rf_release_off"), []);
  /** A frame: the pad read with `buttons` held, then the town's HUD. */
  const frame = (buttons = 0, drawn = true) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.call(blob.symbols.get("rf_hook2")!, [CTRL]);
    return drawn ? cpu.call(hooks.calls[0]!, [HUD]) >>> 0 : 0;
  };
  const frames = (n: number) => {
    for (let k = 0; k < n; k++) frame();
  };
  const hook8 = (call: number) => cpu.call(sym("rf_hook8"), [call]);
  return {
    cpu,
    frame,
    frames,
    hook8,
    windows,
    prints,
    asks,
    online,
    offline,
    layers: () => layers,
  };
}

test("a save new to Whetstone gets the window once the town is calm, over the rest", () => {
  const t = town();
  assert.equal(t.cpu.u8(INTRO), DUE);
  t.frames(CALM - 1);
  assert.equal(t.windows.length, 0, "not while the town fades in");
  assert.equal(t.frame(), 0x11, "the game's call is made, and its result kept");
  assert.equal(t.layers(), CALM);
  assert.equal(t.windows.length, 1);
  const [w] = t.windows;
  assert.equal(w!.layer, 14, "in the top layer");
  assert.equal(t.cpu.u8(HUD + 0x534), 0, "the HUD's layer is put back");
  assert.match(w!.text, /^~C05Welcome to Whetstone~C00\n/);
  assert.match(w!.text, /Press ~B06 and choose ~C05Whetstone~C00/);
  assert.ok(w!.y + w!.h <= 272 && w!.x + w!.w <= 480, "on screen");
  for (const line of w!.text.split("\n")) {
    const columns = line.replace(/~C\d\d/g, "").replace(/~B\d\d/g, "  ").length;
    assert.ok(columns <= 60, `"${line}" fits`);
  }
  assert.deepEqual(t.prints, ["~C10Whetstone 2026.12.04~C00", "~B01 :Close"]);
  assert.equal(t.cpu.u8(PAD + 0x17), 1, "the hunter keeps still");
});

test("the confirm button closes it for good, and the hunter moves once it's let go", () => {
  const t = town();
  t.frames(CALM);
  t.frame(CROSS);
  assert.equal(t.cpu.u8(INTRO), SEEN);
  const shown = t.windows.length;
  t.frame(CROSS);
  assert.equal(t.cpu.u8(PAD + 0x17), 1, "the button that closed it stays the window's");
  t.frame(0);
  assert.equal(t.cpu.u8(PAD + 0x17), 0);
  t.frames(3 * CALM);
  assert.equal(t.windows.length, shown, "not again");
});

test("it waits for the game's dialogues and menus", () => {
  const t = town();
  t.cpu.setU8(PAD + 0x17, 1);
  t.frames(3 * CALM);
  assert.equal(t.windows.length, 0, "the pad is locked: a dialogue");
  t.cpu.setU8(PAD + 0x17, 0);
  t.cpu.setU8(HUD + 0x111d, 1);
  t.frames(3 * CALM);
  assert.equal(t.windows.length, 0, "the START menu is open");
  t.cpu.setU8(HUD + 0x111d, 0);
  t.frames(CALM);
  assert.equal(t.windows.length, 1);
});

test("frames without the town's HUD start the wait again", () => {
  const t = town();
  t.frames(CALM - 1);
  for (let k = 0; k < 10; k++) t.frame(0, false);
  t.frames(CALM);
  assert.equal(t.windows.length, 0);
  t.frame();
  assert.equal(t.windows.length, 1);
});

test("a save that had Whetstone's data before is taken as having seen it", () => {
  const t = town({ magic: true });
  assert.equal(t.cpu.u8(INTRO), SEEN);
  t.frames(3 * CALM);
  assert.equal(t.windows.length, 0);
  assert.equal(t.layers(), 3 * CALM, "the game's call is still made");
  const due = town({ magic: true, intro: DUE });
  due.frames(CALM);
  assert.equal(due.windows.length, 1, "one that hasn't closed it yet gets it");
});

/** An ELF of one code segment with the town HUD's update and layers 10 and 11. */
function eboot(edit: (words: Map<number, number>) => void = () => {}) {
  const UPDATE = 0x100;
  const L10 = 0x300;
  const L11 = 0x400;
  const PAD_CALL = 0x600;
  const words = new Map<number, number>();
  words.set(UPDATE, jalTo(VADDR + L10));
  words.set(UPDATE + 4, 0x02202021);
  words.set(UPDATE + 8, jalTo(VADDR + L11));
  words.set(UPDATE + 12, 0x02202021);
  words.set(L10, 0x27bdfff0);
  words.set(L10 + 0x5c, jalTo(0x08834730)); // the village menu's draw
  words.set(L11, 0x27bdfff0);
  words.set(L11 + 0x0c, 0x2402000b);
  words.set(L11 + 0x10, 0xa0820534);
  words.set(PAD_CALL - 4, 0x3c0208a6); // lui $v0, 0x08a6
  words.set(PAD_CALL + 4, 0x8c4431a8); // lw $a0, 0x31a8($v0)
  edit(words);
  const code = 0x800;
  const elf = Buffer.alloc(0x60 + code);
  elf.write("\x7fELF", 0, "latin1");
  elf.writeUInt32LE(0x34, 0x1c);
  elf.writeUInt16LE(0x20, 0x2a);
  elf.writeUInt16LE(1, 0x2c);
  [1, 0x60, VADDR, VADDR, code, code, 5, 0x10].forEach((v, k) =>
    elf.writeUInt32LE(v, 0x34 + k * 4),
  );
  for (const [at, w] of words) elf.writeUInt32LE(w >>> 0, 0x60 + at);
  const sites = { segment: { offset: 0x60, vaddr: VADDR, size: code }, pad: VADDR + PAD_CALL };
  const menus = [
    { menu: MENU.village, draw: { call: VADDR + L10 + 0x5c, target: 0x08834730 } },
  ] as unknown as MenuSites[];
  return {
    elf,
    sites: sites as unknown as HookSites,
    menus,
    call: VADDR + UPDATE + 8,
    layer11: VADDR + L11,
  };
}

test("the call is the town HUD's layer 11, after layer 10's", () => {
  const e = eboot();
  assert.deepEqual(prepareIntro(e.elf, e.sites, e.menus), {
    externs: { rf_pad: 0x08a631a8 },
    calls: [{ call: e.call, target: e.layer11, site: "rf_intro_site" }],
  });
});

test("a town HUD that isn't the one known is left alone", () => {
  const why = "this EBOOT's town HUD doesn't match";
  const changed = (edit: (w: Map<number, number>) => void) => {
    const e = eboot(edit);
    return prepareIntro(e.elf, e.sites, e.menus);
  };
  assert.equal(
    changed((w) => w.set(0x10c, 0x02002021)),
    why,
    "another argument",
  );
  assert.equal(
    changed((w) => w.set(0x410, 0xa0820535)),
    why,
    "another layer",
  );
  assert.equal(
    changed((w) => w.set(0x200, jalTo(VADDR + 0x300))),
    why,
    "layer 10 called twice",
  );
  const e = eboot();
  assert.equal(prepareIntro(e.elf, e.sites, []), why, "no village menu");
});

/** The server's RELEASE (apps/adhoc-server/src/releases.ts). */
function release(version: string, type = 22) {
  const out = Buffer.alloc(8 + 16);
  out.writeUInt32LE(0x314b4e4c, 0);
  out[4] = type;
  out.write(version, 8, "latin1");
  return out;
}

test("Online asks the beacon for newer releases with the disc's version, after it hears one too", () => {
  const t = town({ magic: true, notices: true });
  for (let k = 0; k < 89; k++) t.online();
  assert.equal(t.asks.length, 0, "not until the beacon's peer entry is in");
  t.online();
  assert.equal(t.asks.length, 1);
  const ask = t.asks[0]!;
  assert.equal(ask.length, 24);
  assert.equal(ask.readUInt32LE(0), 0x314b4e4c);
  assert.equal(ask[4], 21, "RELEASE_ASK");
  assert.equal(ask.subarray(8).toString("latin1"), "2026.12.04\0\0\0\0\0\0");
  for (let k = 0; k < 2000; k++) t.online();
  assert.equal(t.asks.length, 3, "a few times at first");
  t.offline();
  for (let k = 0; k < 90; k++) t.online();
  assert.equal(t.asks.length, 4, "and again when Online comes on again");
  t.online(release("2026.12.20"));
  t.offline();
  for (let k = 0; k < 9000; k++) t.online();
  assert.equal(t.asks.length, 8, "the marks and the next, for a later release");
});

test("a newer release gets the window once a session, after the welcome", () => {
  const t = town({ magic: true, notices: true });
  t.frames(3 * CALM);
  assert.equal(t.windows.length, 0, "nothing heard: no window");
  const fresh = town({ intro: DUE, notices: true });
  fresh.online(release("2026.12.20"));
  fresh.frames(CALM);
  assert.match(fresh.windows.at(-1)!.text, /^~C05Welcome to Whetstone/, "the welcome first");
  fresh.frame(CROSS);
  fresh.frame(0);
  fresh.frames(CALM);
  assert.match(
    fresh.windows.at(-1)!.text,
    /^~C05Whetstone 2026.12.20 is out~C00\n/,
    "then the notice",
  );

  const s = town({ magic: true, notices: true });
  s.online(release("2026.12.20"));
  s.frames(CALM);
  assert.equal(s.windows.length, 1);
  const w = s.windows[0]!;
  assert.equal(
    w.text,
    "~C05Whetstone 2026.12.20 is out~C00\nUpdate this disc at ~C05whetstone.vallode.com~C00",
  );
  for (const line of w.text.split("\n")) {
    assert.ok(line.replace(/~C\d\d/g, "").length <= 60, `"${line}" fits`);
  }
  assert.ok(w.y + w.h <= 272, "on screen");
  s.frame(CROSS);
  s.frame(0);
  s.frames(3 * CALM);
  assert.equal(s.windows.length, 1, "closed: not again for that release");
  assert.equal(s.cpu.u8(INTRO), SEEN, "the welcome's byte is left alone");
  s.online(release("2026.12.21"));
  s.frames(CALM);
  assert.equal(s.windows.length, 2, "a newer one shows again");
  assert.match(s.windows[1]!.text, /^~C05Whetstone 2026\.12\.21 is out~C00\n/);
});

test("the notice takes only a RELEASE of digits and dots", () => {
  const t = town({ magic: true, notices: true });
  t.online(release("2026.12.~C05"));
  t.online(release("2026.12.20", 23));
  t.online(release(""));
  t.online(release("2026.12.20").subarray(0, 23));
  t.frames(3 * CALM);
  assert.equal(t.windows.length, 0, "none of them taken");
  t.online(release("2026.12.16.2"));
  t.frames(CALM);
  assert.match(t.windows[0]!.text, /^~C05Whetstone 2026\.12\.16\.2 is out/);
});

test("Online left on keeps asking, for a release that goes out mid-session", () => {
  const t = town({ notices: true });
  const run = (n: number) => {
    for (let k = 0; k < n; k++) t.online();
  };
  run(8999);
  assert.equal(t.asks.length, 3, "the first marks");
  run(1);
  assert.equal(t.asks.length, 4);
  run(9000);
  assert.equal(t.asks.length, 5);
});

test("the window opens over a call another feature already made", () => {
  const t = town();
  /* The town's call as hook 8 hands it on after Hunt statistics' callback: made, and marked handled. */
  const call = 0x09a50000;
  t.cpu.setU32(call, HUD);
  t.cpu.setU32(call + 0x18, FIRST_CALL_SITE);
  t.cpu.setU32(call + 0x20, 1);
  for (let k = 0; k < CALM; k++) {
    t.frame(0, false);
    t.hook8(call);
  }
  assert.equal(t.windows.length, 1);
  assert.equal(t.layers(), 0, "not made a second time");
});
