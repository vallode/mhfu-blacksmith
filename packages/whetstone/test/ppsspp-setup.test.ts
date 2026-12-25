// PPSSPP's settings written by the disc (blob/ppsspp-setup.c), on a memory
// stick that's a map of its files.
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects } from "../src/blob/link.js";
import { ppssppSetupTable } from "../src/patches/ppsspp-setup.js";
import { BLOB, bootBlob } from "./game.js";
import { PPSSPP_SETUP_TEST_OBJECTS } from "./ppsspp-setup-test-object.js";

const NAMES = [
  "rf_setup_write",
  "rf_setup_rename",
  "rf_setup_wlan",
  "rf_menu_panel",
  "rf_link_window",
  "sceIoOpen",
  "sceIoRead",
  "sceIoClose",
];
const EXTERNS = Object.fromEntries(NAMES.map((name, k) => [name, 0x08b10000 + k * 0x40]));
const TEXT = 0x08b20000;
const CROSS = 0x4000;
const CIRCLE = 0x2000;

const SYSTEM = "ms0:/PSP/SYSTEM/";
const OWN = `${SYSTEM}WHST00001_ppsspp.ini`;
const NETWORK =
  "[Network]\nEnableWlan = True\nproAdhocServer = adhoc.vallode.com\nAdhocServerRelayMode = 1\n\n";

function setup(files: Record<string, string>) {
  const g = bootBlob({
    objects: decodeObjects(PPSSPP_SETUP_TEST_OBJECTS),
    externs: { ...EXTERNS, rf_setup_text: TEXT },
  });
  const { cpu, arg } = g;
  cpu.write(TEXT, ppssppSetupTable());
  const stick = new Map(
    Object.entries(files).map(([name, text]) => [SYSTEM + name, Buffer.from(text)]),
  );
  const open = new Map<number, { name: string; at: number }>();
  const state = { full: false, network: false, panel: 0, shown: "" };
  let next = 3;
  const on = (name: string, call: () => number) => cpu.native.set(EXTERNS[name]!, call);
  on("sceIoOpen", () => {
    const name = cpu.string(arg(0));
    if (arg(1) & 0x200) stick.set(name, Buffer.alloc(0));
    if (!stick.has(name)) return -1;
    open.set(next, { name, at: 0 });
    return next++;
  });
  on("sceIoRead", () => {
    const f = open.get(arg(0))!;
    const part = stick.get(f.name)!.subarray(f.at, f.at + arg(2));
    cpu.write(arg(1), part);
    f.at += part.length;
    return part.length;
  });
  on("rf_setup_write", () => {
    if (state.full) return -1;
    const { name } = open.get(arg(0))!;
    stick.set(name, Buffer.concat([stick.get(name)!, Buffer.from(cpu.bytes(arg(1), arg(2)))]));
    return arg(2);
  });
  on("sceIoClose", () => (open.delete(arg(0)) ? 0 : -1));
  on("rf_setup_rename", () => {
    const [from, to] = [cpu.string(arg(0)), cpu.string(arg(1))];
    stick.set(to, stick.get(from)!);
    stick.delete(from);
    return 0;
  });
  on("rf_setup_wlan", () => (state.network ? 1 : 0));
  on("rf_menu_panel", () => ((state.panel = arg(0)), 0));
  on("rf_link_window", () => ((state.shown = cpu.string(arg(1))), 0));
  g.init();
  cpu.call(g.symbol("rf_setup_init"), []);
  return {
    state,
    /** A save loads: the loader reads the blob in anew, wiping its statics. */
    loadSave: () => {
      cpu.write(BLOB, g.blob.image);
      g.init();
      cpu.call(g.symbol("rf_setup_init"), []);
      state.panel = 0;
    },
    size: (name: string) => stick.get(SYSTEM + name)?.length,
    open,
    files: () => [...stick.keys()].map((name) => name.slice(SYSTEM.length)).sort(),
    own: () => stick.get(OWN)?.toString(),
    noNetwork: () => cpu.call(g.symbol("rf_setup_no_network"), []) !== 0,
    again: () => cpu.call(g.symbol("rf_setup_again"), []),
    /** The Online row drawn with a setting missing: its help once they're written, else null. */
    offer: () => {
      const help = cpu.call(g.symbol("rf_setup_offer"), []);
      return help ? cpu.string(help) : null;
    },
    draw: () => (cpu.call(cpu.u32(state.panel), [0, 0]), state.shown),
    press: (button: number) => cpu.call(cpu.u32(state.panel + 4), [button]) !== 0,
  };
}

/** Every button that confirms on some disc or other closes or confirms; the test disc's is found. */
function confirm(g: ReturnType<typeof setup>) {
  return g.draw().includes("~B01 Set it up") ? CROSS : CIRCLE;
}

const MAIN =
  "\ufeff[General]\r\nPath = [ControlMapping]\r\n[Network]\r\nEnableWlan = False\r\n" +
  "[PostShaderSetting]\r\nCRT1 = 0.5\r\n[PostShaderList]\r\nPostShader1 = CRT\r\n[Theme]\r\nName = A\r\n";
const CONTROLS = "\ufeff[ControlMapping]\r\nUp = 1-51\r\nCross = 1-38";

test("Yes writes the three settings, with the player's buttons and shaders", () => {
  const g = setup({ "ppsspp.ini": MAIN, "controls.ini": CONTROLS });
  assert.equal(g.offer(), null);
  assert.match(g.draw(), /Set up PPSSPP/);
  assert.equal(g.press(confirm(g)), false, "the window stays, to say so");
  assert.equal(
    g.own(),
    NETWORK +
      "[PostShaderSetting]\r\nCRT1 = 0.5\r\n[PostShaderList]\r\nPostShader1 = CRT\r\n" +
      "[ControlMapping]\r\nUp = 1-51\r\nCross = 1-38\n",
  );
  assert.deepEqual(g.files(), ["WHST00001_ppsspp.ini", "controls.ini", "ppsspp.ini"]);
  assert.equal(g.open.size, 0, "every file is closed");
  assert.match(g.draw(), /PPSSPP is set up/);
  assert.equal(g.press(CROSS), true);
  assert.match(g.offer()!, /start\nit again/);
  // Set again before the restart, it says so again.
  g.state.panel = 0;
  g.again();
  g.offer();
  assert.match(g.draw(), /PPSSPP is set up/);
});

test("a long file is copied whole, across the reads", () => {
  const long = Array.from({ length: 200 }, (_, k) => `Key${k} = 1-${k}\r\n`).join("");
  const g = setup({
    "ppsspp.ini": MAIN,
    "controls.ini": `[ControlMapping]\r\n${long}[Other]\r\nX = 1\r\n`,
  });
  g.offer();
  g.press(confirm(g));
  assert.ok(g.own()!.endsWith(`[ControlMapping]\r\n${long}`));
});

test("no controls.ini and no shaders: only the settings", () => {
  const g = setup({ "ppsspp.ini": "[General]\r\n" });
  g.offer();
  g.press(confirm(g));
  assert.equal(g.own(), NETWORK);
});

test("Not now writes nothing, and it asks once each time Online is turned on", () => {
  const g = setup({ "ppsspp.ini": MAIN });
  g.offer();
  assert.equal(g.press(confirm(g) === CROSS ? CIRCLE : CROSS), true);
  assert.deepEqual(g.files(), ["ppsspp.ini"]);
  g.state.panel = 0;
  assert.equal(g.offer(), null);
  assert.equal(g.state.panel, 0);
  g.again();
  g.offer();
  assert.notEqual(g.state.panel, 0);
});

test("nothing is asked on a PSP, nor where the game has settings of its own", () => {
  const cases: Record<string, string>[] = [
    {},
    { "ppsspp.ini": MAIN, "WHST00001_ppsspp.ini": "[CPU]\n" },
  ];
  for (const files of cases) {
    const g = setup(files);
    assert.equal(g.offer(), null);
    assert.equal(g.state.panel, 0);
    assert.equal(g.open.size, 0);
  }
});

test("a full memory stick leaves no settings file, and says what to do by hand", () => {
  const g = setup({ "ppsspp.ini": MAIN });
  g.offer();
  g.state.full = true;
  g.press(confirm(g));
  assert.equal(g.own(), undefined);
  // What was begun can't be removed, only emptied.
  assert.equal(g.size("WHST00001_ppsspp.new"), 0);
  assert.equal(g.open.size, 0);
  assert.match(g.draw(), /couldn't be written/);
  assert.equal(g.offer(), null);
});

test("PPSSPP's networking is the PSP's wireless switch", () => {
  const g = setup({});
  assert.equal(g.noNetwork(), true);
  g.state.network = true;
  assert.equal(g.noNetwork(), false);
});

test("once written, it still waits for a restart after another save is loaded", () => {
  const g = setup({ "ppsspp.ini": MAIN });
  g.offer();
  g.press(confirm(g));
  g.loadSave();
  assert.match(g.offer()!, /start\nit again/);
  assert.match(g.draw(), /PPSSPP is set up/);
});

/** ppsspp.ini with the settings given, among others. */
const ini = (wlan: string, server: string, relay: number, listed = "") =>
  `\ufeff[Network]\r\nEnableWlan = ${wlan}\r\nproAdhocServer = ${server}\r\n` +
  `AdhocServerRelayMode = ${relay}\r\nRelayAdhocServerList = ${listed}\r\n[Log]\r\nX = 1\r\n`;
const OURS = "adhoc.vallode.com";

test("nothing is asked where all three settings are right: something else is wrong", () => {
  for (const main of [ini("True", OURS, 1), ini("True", OURS, 0, `a.example, ${OURS}`)]) {
    const g = setup({ "ppsspp.ini": main });
    assert.equal(g.offer(), null, main);
    assert.equal(g.state.panel, 0, main);
    assert.equal(g.open.size, 0);
  }
});

test("it's asked where any one of them isn't", () => {
  const cases = [
    ini("False", OURS, 1),
    ini("True", "socom.cc", 1),
    ini("True", OURS, 0),
    ini("True", OURS, 0, "a.example"),
    ini("True", OURS, 2, OURS), // No, even with its relay known
  ];
  for (const main of cases) {
    const g = setup({ "ppsspp.ini": main });
    g.offer();
    assert.notEqual(g.state.panel, 0, main);
  }
});
