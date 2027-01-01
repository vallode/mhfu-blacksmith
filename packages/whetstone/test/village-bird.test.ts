import assert from "node:assert/strict";
import { test } from "node:test";
import { villageBirdObjects } from "../src/patches/village-bird.js";
import { BUTTON, HUD, HUNTER, bootBlob } from "./game.js";
import type { Cpu } from "./mips-cpu.js";
import { saved } from "./save-data.js";

const SCENE = 0x09a10000;
const BUCKETS = 0x09a11000;
const LIST = 0x09100000;
const PAD = 0x09a30000;
const CTRL = 0x09a31000;
const PRINTER = 0x09a20000;
const RENDERER = 0x09998d30;
const LIST_GLOBAL = 0x089cc000;
const CAMERA_GLOBAL = 0x089cbbe4;
const DRAW_TARGET = 0x0884bb58;
const TOWN_TARGET = 0x088346d8;
const CALL_DRAW = 0x0888fdb0;
const CALL_TOWN = 0x088343dc;
const EXTERNS = {
  rf_bird_list: LIST_GLOBAL,
  rf_bird_camera: CAMERA_GLOBAL,
  rf_bird_draw: DRAW_TARGET,
  rf_bird_town: TOWN_TARGET,
  rf_bird_message: 0x0883095c,
  rf_pad: 0x089cbbe8,
  rf_printer: 0x089cbbf0,
  rf_print: 0x08891474,
  rf_window: 0x0882e2a0,
  rf_sound: 0x08890000,
  rf_sound_object: 0x089cbbf8,
  rf_village_night_shown: 0x08891800,
  rf_photo_on: 0x08891900,
  rf_photo_held: 0x08891a00,
};
const MAGIC = saved("magic");

/** Where it sits (`blob/village-bird.c`), and Pokke Village's stage. */
const BIRD = { x: 9463.6, y: -622.4, z: 9972.3 };
const POKKE = 0x8b;
const f32 = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(v);
  return b.readUInt32LE();
};

function setup() {
  const g = bootBlob({
    objects: villageBirdObjects(),
    externs: EXTERNS,
    hooks: {
      calls: [
        { call: CALL_DRAW, target: DRAW_TARGET },
        { call: CALL_TOWN, target: TOWN_TARGET },
      ],
    },
    stubs: [DRAW_TARGET, TOWN_TARGET],
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  cpu.setU32(EXTERNS.rf_pad, PAD);
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  cpu.setU32(LIST_GLOBAL, LIST);
  cpu.setU32(CAMERA_GLOBAL, RENDERER);
  // The view is the identity.
  for (let i = 0; i < 16; i++) cpu.setU32(RENDERER + 0xb80 + i * 4, f32(i % 5 === 0 ? 1 : 0));
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU32(SCENE + 0x1bc + 5 * 4, BUCKETS);
  cpu.setU32(MAGIC, 0x31534652);

  /** What the game's message window was asked: show_message(hud, text, progress, kind). */
  const messages: { hud: number; text: string; progress: number; kind: number }[] = [];
  cpu.native.set(EXTERNS.rf_bird_message, () => {
    messages.push({ hud: reg(4), text: cpu.string(reg(5)), progress: reg(6) | 0, kind: reg(7) });
    return 0;
  });
  cpu.native.set(EXTERNS.rf_village_night_shown, () => 0);
  cpu.native.set(EXTERNS.rf_photo_on, () => 0);
  cpu.native.set(EXTERNS.rf_photo_held, () => 0);
  const sounds: number[] = [];
  cpu.native.set(EXTERNS.rf_sound, () => {
    sounds.push(reg(6));
    return 0;
  });
  g.init();

  const place = (x: number, z: number, stage = POKKE, y = BIRD.y) => {
    cpu.setU16(HUNTER + 0x29a, stage);
    cpu.setU32(HUNTER + 0x200, f32(x));
    cpu.setU32(HUNTER + 0x204, f32(y));
    cpu.setU32(HUNTER + 0x208, f32(z));
  };
  /** The scene's draw alone, as where the town's HUD doesn't draw. */
  const scene = () => {
    for (let b = 0; b < 32; b++) cpu.setU32(BUCKETS + b * 4, 0);
    cpu.call(hooks.calls[0]!, [SCENE]);
  };
  /** A frame: the pad read with `buttons` held, the town's HUD, then the scene's draw. */
  const pad = (buttons = 0) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.call(g.symbol("rf_hook2"), [CTRL]);
  };
  const frame = (buttons = 0) => {
    pad(buttons);
    cpu.call(hooks.calls[1]!, [HUD]);
    scene();
  };
  /** The GE commands the bird's node writes, or null when it wasn't added. */
  const draw = (): number[] | null => {
    const node = cpu.u32(BUCKETS + 31 * 4);
    if (!node) return null;
    cpu.setU32(LIST_GLOBAL, LIST);
    const vtable = cpu.u32(node);
    cpu.call(cpu.u32(vtable + 12), [node]);
    const words: number[] = [];
    for (let p = LIST; p < cpu.u32(LIST_GLOBAL); p += 4) words.push(cpu.u32(p));
    return words;
  };
  /** A press: the button down for a frame, then up. */
  const press = (buttons: number = BUTTON.cross) => {
    frame(buttons);
    frame(0);
  };
  return { cpu, place, pad, frame, scene, draw, press, messages, sounds };
}

/** Near enough to talk, and far. */
const NEAR = { x: BIRD.x + 60, z: BIRD.z + 40 };
const FAR = { x: BIRD.x + 300, z: BIRD.z + 250 };

const padLocked = (cpu: Cpu) => cpu.u8(PAD + 0x17);
const prims = (words: number[]) => words.filter((w) => w >>> 24 === 0x04);
/** The mesh a draw's last-but-arrow bird used: its vertex addresses, in order. */
const meshes = (words: number[]) => words.filter((w) => w >>> 24 === 0x01).map((w) => w & 0xffffff);
/** The world matrix's translation words (the bird's place), as floats. */
const places = (words: number[]) => {
  const world = words.filter((w) => w >>> 24 === 0x3b).map((w) => w & 0xffffff);
  return world.slice(9, 12).map((w) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE((w << 8) >>> 0);
    return b.readFloatLE();
  });
};

test("in Pokke Village the bird goes at the tail of layer 5", () => {
  const t = setup();
  t.place(FAR.x, FAR.z);
  t.frame();
  const words = t.draw();
  assert.ok(words, "it's in the scene");
  const p = prims(words);
  assert.equal(p.length, 1, "the bird alone, nobody in reach");
  assert.equal((p[0]! >>> 16) & 0xff, 3, "triangles");
  assert.equal((p[0]! & 0xffff) % 3, 0, "whole triangles");
  assert.equal(words.filter((w) => w >>> 24 === 0x3b).length, 12, "a matrix");
  // The list's state is put back for the draws after it.
  assert.equal(words.at(-3), 0x17000001, "lighting");
  assert.equal(words.at(-2), 0x1e000001, "texture");
  assert.equal(words.at(-1), 0x22000001, "alpha test");
});

test("it stays on its post, perched, however long it's left", () => {
  const t = setup();
  t.place(BIRD.x + 1000, BIRD.z + 900); // nobody near: it goes about its own business
  const poses = new Set<number>();
  for (let i = 0; i < 4200; i++) {
    t.frame();
    const words = t.draw()!;
    poses.add(meshes(words)[0]!);
    const at = places(words);
    assert.ok(
      Math.abs(at[0]! - BIRD.x) < 0.5 &&
        Math.abs(at[1]! - BIRD.y) < 0.5 &&
        Math.abs(at[2]! - BIRD.z) < 0.5,
      `on its post at frame ${i}, not ${at.join(", ")}`,
    );
  }
  assert.equal(poses.size, 1, "perched all the while");
});

test("it isn't drawn out of Pokke Village, or while the town hasn't a hunter", () => {
  const t = setup();
  t.place(FAR.x, FAR.z, 0x42);
  t.frame();
  assert.equal(t.draw(), null, "not in the House");
  t.place(FAR.x, FAR.z);
  t.cpu.setU32(HUD + 0x530, 0);
  t.frame();
  assert.equal(t.draw(), null, "no hunter");
});

test("it never turns after the hunter, wherever they stand", () => {
  const body = (x: number, z: number) => {
    const t = setup();
    t.place(x, z);
    let words: number[] = [];
    for (let i = 0; i < 700; i++) {
      t.frame();
      words = t.draw()!;
    }
    return words.filter((w) => w >>> 24 === 0x3b).slice(0, 9);
  };
  const east = body(BIRD.x + 400, BIRD.z);
  assert.deepEqual(body(BIRD.x - 400, BIRD.z), east, "west or east");
  assert.deepEqual(body(BIRD.x, BIRD.z - 400), east, "north");
  assert.deepEqual(body(BIRD.x + 90, BIRD.z + 90), east, "close by");
});

test("a red arrow turns over it while a hunter is in reach, as over the village's NPCs", () => {
  const t = setup();
  t.place(FAR.x, FAR.z);
  t.frame();
  assert.equal(prims(t.draw()!).length, 1, "none out of reach");
  t.place(NEAR.x, NEAR.z);
  t.frame();
  t.frame();
  const words = t.draw()!;
  assert.equal(prims(words).length, 2, "the arrow too");
  assert.equal(words.filter((w) => w >>> 24 === 0x3b).length, 24, "a matrix each");
  // The bird's origin is under its tail: the arrow goes over its middle, 36 units ahead along the way it faces.
  const world = words.filter((w) => w >>> 24 === 0x3b).map((w) => w & 0xffffff);
  const [ax, , az] = world.slice(21, 24).map((w) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE((w << 8) >>> 0);
    return b.readFloatLE();
  });
  assert.ok(
    Math.abs(ax! - (BIRD.x + 0.3 * 36)) < 0.5 && Math.abs(az! - (BIRD.z + 0.954 * 36)) < 0.5,
    `over the bird's middle, not ${ax}, ${az}`,
  );
  t.press();
  t.frame();
  assert.equal(prims(t.draw()!).length, 1, "none while it talks");
});

test("× from close by talks in the game's own message window, a page at a time", () => {
  const t = setup();
  t.place(NEAR.x, NEAR.z);
  t.frame();
  t.frame(BUTTON.cross);
  assert.equal(padLocked(t.cpu), 1, "the buttons are ours");
  assert.deepEqual(t.sounds.slice(0, 1), [0x13], "the menu's choose sound");
  for (let k = 0; k < 5; k++) t.frame(0);
  const typing = t.messages.map((m) => m.progress);
  assert.ok(typing.length >= 6);
  assert.deepEqual(typing.slice(0, 6), [0, 1, 2, 3, 4, 5], "typed out a step a frame");
  assert.match(t.messages[0]!.text, /^Tweet! Hello, hunter!/);
  assert.equal(t.messages[0]!.hud, HUD, "through the town's HUD");
  assert.equal(t.messages[0]!.kind, 0);

  // × while it types gives the page whole; with it whole the game's Next shows.
  t.press();
  t.frame();
  assert.deepEqual(
    [t.messages.at(-1)!.progress, t.messages.at(-1)!.kind],
    [-1, 2],
    "the page whole, with Next",
  );
  t.press();
  t.frame();
  assert.match(t.messages.at(-1)!.text, /^Make sure to check/, "the next page");
  assert.equal(
    t.messages.at(-1)!.progress >= 0 && t.messages.at(-1)!.progress < 3,
    true,
    "typing again",
  );

  // The last page ends the talk: the window is shut, then the lock given back with every button up.
  t.press();
  t.press();
  t.press();
  t.frame();
  assert.match(t.messages.at(-1)!.text, /^Thank you/, "the last page");
  assert.equal(t.messages.at(-1)!.kind, 0, "no Next");
  t.messages.length = 0;
  t.press();
  for (let k = 0; k < 8; k++) t.frame();
  assert.equal(t.messages.length, 4, "the window told to close, for a few frames");
  assert.ok(
    t.messages.every((m) => m.kind === 3),
    "with the game's close",
  );
  assert.equal(padLocked(t.cpu), 0, "given back");

  // Each time a different thing is said.
  t.messages.length = 0;
  t.press();
  t.frame();
  assert.match(t.messages.at(-1)!.text, /^Found a bug/, "the second talk");
});

test("a page types out at its own cost: codes nothing, a lone ~ a character", () => {
  const t = setup();
  t.place(NEAR.x, NEAR.z);
  t.frame();
  t.press(); // the talk opens, its first page typing
  t.press(); // the first page whole
  t.press(); // the second page, typing
  /** The blob's own model (`typing_cost`): 3 a character, 15 a full stop or
   * question mark, 12 over. A ~C.. colour code is nothing; any other ~ is a
   * character of the page, which costs its own text and no more. */
  const cost = (text: string) => {
    let n = 12;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === "\n") continue;
      if (text[i] === "~" && text[i + 1] === "C") i += 3;
      else n += text[i] === "." || text[i] === "?" ? 15 : 3;
    }
    return n;
  };
  /** Frames until the page shows whole (-1). The press that opened it typed
   * its first two steps (0 and 1); each frame one more. */
  const typeOut = () => {
    const text = t.messages.at(-1)!.text;
    let frames = 1;
    while (t.messages.at(-1)!.progress !== -1) {
      t.frame();
      frames++;
      assert.ok(frames < 400, "the page types out");
    }
    return { text, frames };
  };
  const web = typeOut();
  assert.match(web.text, /^Make sure/, "the page with the colour codes");
  assert.equal(web.frames, cost(web.text), "a colour code costs nothing");
  t.press(); // it's whole: this one goes on to the last page, typing
  const last = typeOut();
  assert.match(last.text, /^Thank you/, "the page ending in a lone ~");
  assert.equal(
    last.frames,
    cost(last.text),
    "the ~ costs one character, not the rodata after the page",
  );
});

test("while it talks it hops on the spot, level, and never below its post", () => {
  const t = setup();
  t.place(NEAR.x, NEAR.z);
  t.frame();
  t.frame(BUTTON.cross);
  const turned = new Set<string>();
  let highest = 0;
  for (let i = 0; i < 120; i++) {
    t.frame(0);
    const words = t.draw()!;
    const at = places(words);
    assert.ok(Math.abs(at[0]! - BIRD.x) < 0.5 && Math.abs(at[2]! - BIRD.z) < 0.5, "over its post");
    assert.ok(at[1]! >= BIRD.y - 0.5, `not below its post at frame ${i}`);
    highest = Math.max(highest, at[1]! - BIRD.y);
    turned.add(
      words
        .filter((w) => w >>> 24 === 0x3b)
        .slice(0, 9)
        .join(),
    );
  }
  assert.ok(highest > 1 && highest < 4, `a small hop, not ${highest}`);
  assert.equal(turned.size, 1, "the same level pose all the while");
});

test("○ shuts the window at once, and the button that did it doesn't reach the game", () => {
  const t = setup();
  t.place(NEAR.x, NEAR.z);
  t.frame();
  t.press();
  t.frame();
  t.frame(BUTTON.circle);
  assert.equal(padLocked(t.cpu), 1, "held until the button is up");
  t.frame(0);
  assert.equal(padLocked(t.cpu), 0, "given back");
  t.frame();
  assert.equal(t.messages.at(-1)!.kind, 3, "the window told to close");
});

test("× from out of reach, or while the game holds the buttons, doesn't talk", () => {
  const t = setup();
  t.place(FAR.x, FAR.z);
  t.frame();
  t.press();
  assert.equal(padLocked(t.cpu), 0);
  assert.deepEqual(t.messages, []);
  t.place(NEAR.x, NEAR.z);
  t.cpu.setU8(PAD + 0x17, 1); // a shop's, or a dialogue's
  t.frame();
  t.press();
  assert.deepEqual(t.messages, []);
  assert.equal(padLocked(t.cpu), 1, "still the game's");
  // Up a cliff above it, nor does it.
  t.cpu.setU8(PAD + 0x17, 0);
  t.place(NEAR.x, NEAR.z, POKKE, BIRD.y + 400);
  t.frame();
  t.press();
  assert.deepEqual(t.messages, []);
});

test("the town stopping its HUD closes the talk and gives the hunter back", () => {
  const t = setup();
  t.place(NEAR.x, NEAR.z);
  t.frame();
  t.press();
  t.frame();
  assert.equal(padLocked(t.cpu), 1);
  // A door, a load: pad reads go on, the town's HUD doesn't draw.
  for (let k = 0; k < 4; k++) t.pad();
  assert.equal(padLocked(t.cpu), 0, "the hunter is the game's again");
  t.frame();
  t.messages.length = 0;
  t.frame();
  assert.deepEqual(
    t.messages.filter((m) => m.kind !== 3),
    [],
    "and the talk doesn't come back by itself",
  );
});

test("it stays, and still, while photo mode skips the town's HUD", () => {
  const t = setup();
  t.place(FAR.x, FAR.z);
  t.frame();
  t.cpu.native.set(EXTERNS.rf_photo_on, () => 1);
  t.cpu.native.set(EXTERNS.rf_photo_held, () => 1);
  t.scene();
  const first = t.draw();
  assert.ok(first, "drawn in photo mode");
  for (let f = 0; f < 90; f++) {
    t.scene();
    assert.deepEqual(t.draw(), first, `the same pose at frame ${f}`);
  }
  t.cpu.native.set(EXTERNS.rf_photo_on, () => 0);
  t.scene();
  assert.equal(t.draw(), null, "gone where the town's HUD doesn't draw");
});

test("at night its colours are dimmer", () => {
  const read = (night: number) => {
    const t = setup();
    t.cpu.native.set(EXTERNS.rf_village_night_shown, () => night);
    t.place(FAR.x, FAR.z);
    t.frame();
    const words = t.draw()!;
    // The bird's vertex buffer: the VADDR, and the BASE before it.
    const bodyAt = words.findIndex((w) => w >>> 24 === 0x01);
    const at = (((words[bodyAt - 1]! & 0x0f0000) << 8) | (words[bodyAt]! & 0xffffff)) >>> 0;
    return t.cpu.u32((at | 0x40000000) >>> 0);
  };
  const day = read(0),
    night = read(1);
  const channel = (c: number, k: number) => (c >>> (8 * k)) & 0xff;
  assert.equal(day >>> 24, 0xff, "opaque");
  for (let k = 0; k < 3; k++) assert.ok(channel(night, k) < channel(day, k), `channel ${k}`);
});

test("every page it says fits the game's message window", () => {
  const t = setup();
  t.place(NEAR.x, NEAR.z);
  t.frame();
  const pages = new Set<string>();
  for (let talk = 0; talk < 6; talk++) {
    t.press();
    for (let k = 0; k < 8; k++) {
      t.press();
      t.frame();
      pages.add(t.messages.at(-1)!.text);
    }
    t.press(BUTTON.circle);
    t.frame();
  }
  assert.ok(pages.size >= 9, `${pages.size} pages in six talks`);
  for (const text of pages) {
    const lines = text.split("\n");
    assert.ok(lines.length <= 6, "short enough");
    for (const line of lines) {
      const columns = line.replace(/~C\d\d/g, "").length;
      assert.ok(columns <= 21, `"${line}" fits`);
    }
  }
});
