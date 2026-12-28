// PPSSPP's settings written by the disc (blob/ppsspp-setup.c), on a memory
// stick that's a map of its files.
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects } from "../src/blob/link.js";
import { ppssppSetupTable } from "../src/patches/ppsspp-setup.js";
import { BLOB, KEPT, bootBlob } from "./game.js";
import { PPSSPP_SETUP_TEST_OBJECTS } from "./ppsspp-setup-test-object.js";

const NAMES = [
  "rf_ghost_players",
  "rf_setup_write",
  "rf_setup_rename",
  "rf_setup_devctl",
  "rf_setup_wlan",
  "rf_menu_panel",
  "rf_link_window",
  "sceIoOpen",
  "sceIoRead",
  "sceIoClose",
];
const EXTERNS = Object.fromEntries(NAMES.map((name, k) => [name, 0x08b10000 + k * 0x40]));
const TEXT = 0x08b20000;
const SAVE = 0x08b30000;
const CROSS = 0x4000;

const SYSTEM = "ms0:/PSP/SYSTEM/";
const OWN = `${SYSTEM}WHST00001_ppsspp.ini`;
const OURS_FIRST =
  "[Network]\nEnableWlan = True\nproAdhocServer = adhoc.vallode.com\nAdhocServerRelayMode = 1\n";
const KEPT_SECTIONS =
  "\n[TouchControls.Landscape]\n[TouchControls.Portrait]\n[DisplayLayout.Landscape]\n" +
  "[DisplayLayout.Portrait]\n[GestureControls.Left]\n[GestureControls.Right]\n\n";
const NETWORK = OURS_FIRST + KEPT_SECTIONS;

function setup(files: Record<string, string>, hunter = "") {
  const g = bootBlob({
    objects: decodeObjects(PPSSPP_SETUP_TEST_OBJECTS),
    externs: { ...EXTERNS, rf_setup_text: TEXT },
  });
  const { cpu, arg } = g;
  cpu.write(TEXT, ppssppSetupTable());
  cpu.write(EXTERNS.rf_ghost_players!, Buffer.from(Uint32Array.of(SAVE).buffer));
  cpu.write(SAVE + 0x4a0, Buffer.from(`${hunter}\0`, "utf16le"));
  const stick = new Map(
    Object.entries(files).map(([name, text]) => [SYSTEM + name, Buffer.from(text)]),
  );
  const open = new Map<number, { name: string; at: number }>();
  const state = {
    full: false,
    broken: "",
    locked: "",
    room: Infinity,
    reads: 0,
    network: false,
    psp: false,
    panel: 0,
    shown: "",
  };
  let next = 3;
  const on = (name: string, call: () => number) => cpu.native.set(EXTERNS[name]!, call);
  on("sceIoOpen", () => {
    const name = cpu.string(arg(0));
    if (arg(1) & 0x200) stick.set(name, Buffer.alloc(0));
    if (name === SYSTEM + state.locked) return 0x80010010;
    if (!stick.has(name)) return 0x80010002;
    open.set(next, { name, at: 0 });
    return next++;
  });
  on("sceIoRead", () => {
    state.reads++;
    const f = open.get(arg(0))!;
    if (f.name === SYSTEM + state.broken) return -1;
    const part = stick.get(f.name)!.subarray(f.at, f.at + arg(2));
    cpu.write(arg(1), part);
    f.at += part.length;
    return part.length;
  });
  on("rf_setup_write", () => {
    if (state.full) return -1;
    const used = [...stick.values()].reduce((n, b) => n + b.length, 0);
    if (used + arg(2) > state.room) return -1;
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
  on("rf_setup_devctl", () => {
    assert.equal(cpu.string(arg(0)), "kemulator:");
    if (state.psp) return 0x80020321;
    cpu.write(arg(4), Buffer.from([1, 0, 0, 0]));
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
    used: () => [...stick.values()].reduce((n, b) => n + b.length, 0),
    size: (name: string) => stick.get(SYSTEM + name)?.length,
    open,
    files: () => [...stick.keys()].map((name) => name.slice(SYSTEM.length)).sort(),
    own: () => stick.get(OWN)?.toString(),
    put: (name: string, text: string) => stick.set(SYSTEM + name, Buffer.from(text)),
    remove: (name: string) => stick.delete(SYSTEM + name),
    /** The word that lasts until the game closes, which a savestate brings back. */
    kept: () => cpu.u32(KEPT),
    setKept: (word: number) => cpu.write(KEPT, Buffer.from(Uint32Array.of(word).buffer)),
    noNetwork: () => cpu.call(g.symbol("rf_setup_no_network"), []) !== 0,
    /** The instructions the village's look takes. */
    villageSteps: () => (cpu.call(g.symbol("rf_setup_village"), []), cpu.steps),
    village: () => cpu.call(g.symbol("rf_setup_village"), []),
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

const MAIN =
  "\ufeff[General]\r\nPath = [ControlMapping]\r\n[Network]\r\nEnableWlan = False\r\n" +
  "AdhocServerRelayMode = 0\r\n" +
  "[PostShaderSetting]\r\nCRT1 = 0.5\r\n[PostShaderList]\r\nPostShader1 = CRT\r\n[Theme]\r\nName = A\r\n";
const SHADERS = "[PostShaderSetting]\r\nCRT1 = 0.5\r\n[PostShaderList]\r\nPostShader1 = CRT\r\n";
const CONTROLS = "\ufeff[ControlMapping]\r\nUp = 1-51\r\nCross = 1-38";

test("the village writes the three settings, with the player's buttons and shaders", () => {
  const g = setup({ "ppsspp.ini": MAIN, "controls.ini": CONTROLS });
  g.village();
  assert.equal(g.own(), NETWORK + SHADERS + "[ControlMapping]\r\nUp = 1-51\r\nCross = 1-38\n");
  assert.deepEqual(g.files(), ["WHST00001_ppsspp.ini", "controls.ini", "ppsspp.ini"]);
  assert.equal(g.open.size, 0, "every file is closed");
  assert.equal(g.state.panel, 0, "with no window");
  // Online turned on before the restart says so, once each time.
  assert.match(g.offer()!, /start\nit again/);
  assert.match(g.draw(), /PPSSPP is set up/);
  assert.equal(g.press(CROSS), true);
  g.state.panel = 0;
  g.offer();
  assert.equal(g.state.panel, 0);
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
  g.village();
  assert.ok(g.own()!.endsWith(`[ControlMapping]\r\n${long}`));
});

/** The nickname the disc writes with `nick`, ppsspp.ini's lines, and the hunter's name. */
const nickname = (nick: string, hunter: string) => {
  const g = setup(
    { "ppsspp.ini": `[Network]\r\nAdhocServerRelayMode = 0\r\n[SystemParam]\r\n${nick}` },
    hunter,
  );
  g.village();
  const own = g.own()!;
  assert.ok(own.startsWith(NETWORK));
  return own.slice(NETWORK.length);
};

test("with no nickname chosen, it's the hunter's name", () => {
  const named = (name: string) => `[SystemParam]\nNickName = ${name}\n\n`;
  for (const none of [
    "",
    "NickName = \r\n",
    "NickName =\r\n",
    "NickName = PPSSPP\r\n",
    "NickName = PPSSPP",
  ])
    assert.equal(nickname(none, "Hunter"), named("Hunter"), JSON.stringify(none));
  assert.equal(nickname("", "EightLet"), named("EightLet"));
  assert.equal(nickname("", "ハンターé"), named("ハンターé"));
  assert.equal(nickname("", "A#1"), named("A\\#1"), "PPSSPP reads \\# as #");
  assert.equal(nickname("", ""), "", "no name: PPSSPP's stays");
});

test("a nickname the player chose stays", () => {
  for (const nick of ["Val", "PPSSPP2", "PPSSPP Fan", "ppsspp", "P"])
    assert.equal(nickname(`NickName = ${nick}\r\n`, "Hunter"), "", nick);
});

test("no controls.ini and no shaders: only the settings", () => {
  const g = setup({ "ppsspp.ini": "[General]\r\n[Network]\r\nAdhocServerRelayMode = 0\r\n" });
  g.village();
  assert.equal(g.own(), NETWORK);
});

test("nothing is written on a PSP, nor over settings the game has", () => {
  const cases: Record<string, string>[] = [
    {},
    { "ppsspp.ini": MAIN }, // copied from a PPSSPP's
    { "ppsspp.ini": MAIN, "WHST00001_ppsspp.ini": "[CPU]\n" },
  ];
  for (const files of cases) {
    const g = setup(files);
    g.state.psp = !("WHST00001_ppsspp.ini" in files);
    g.village();
    assert.equal(g.offer(), null);
    assert.equal(g.state.panel, 0);
    assert.equal(g.own(), files["WHST00001_ppsspp.ini"]);
    assert.equal(g.files().length, Object.keys(files).length);
    assert.equal(g.open.size, 0);
  }
});

test("a full memory stick leaves no settings file; Online tries again, and says what to do by hand", () => {
  const g = setup({ "ppsspp.ini": MAIN });
  g.state.full = true;
  g.village();
  assert.equal(g.own(), undefined);
  // What was begun can't be removed, only emptied.
  assert.equal(g.size("WHST00001_ppsspp.new"), 0);
  assert.equal(g.open.size, 0);
  assert.equal(g.offer(), null);
  assert.match(g.draw(), /couldn't be written/);
  // Each place in the village tries again, and Online each time it's turned on.
  g.again();
  g.state.full = false;
  g.offer();
  assert.equal(g.own(), NETWORK + SHADERS);
  assert.match(g.draw(), /PPSSPP is set up/);
});

test("PPSSPP's networking is the PSP's wireless switch", () => {
  const g = setup({});
  assert.equal(g.noNetwork(), true);
  g.state.network = true;
  assert.equal(g.noNetwork(), false);
});

test("once written, it still waits for a restart after another save is loaded", () => {
  const g = setup({ "ppsspp.ini": MAIN });
  g.village();
  g.loadSave();
  assert.match(g.offer()!, /start\nit again/);
  assert.match(g.draw(), /PPSSPP is set up/);
});

/** ppsspp.ini with the settings given, among others. */
const ini = (wlan: string, server: string, relay: number, listed = "") =>
  `\ufeff[Network]\r\nEnableWlan = ${wlan}\r\nproAdhocServer = ${server}\r\n` +
  `AdhocServerRelayMode = ${relay}\r\nRelayAdhocServerList = ${listed}\r\n[Log]\r\nX = 1\r\n`;
const OURS = "adhoc.vallode.com";

test("nothing is written where all three settings are right: something else is wrong", () => {
  for (const main of [ini("True", OURS, 1), ini("True", OURS, 0, `a.example, ${OURS}`)]) {
    const g = setup({ "ppsspp.ini": main });
    g.village();
    assert.equal(g.own(), undefined, main);
    assert.equal(g.offer(), null, main);
    assert.equal(g.state.panel, 0, main);
    assert.equal(g.open.size, 0);
  }
});

/** What a PPSSPP before 1.20 saves, or what's there until one updated since saves its own. */
const OLD =
  "\ufeff[General]\r\nFirstRun = False\r\n[Recent]\r\nFileName0 = a.iso\r\n[CPU]\r\nCPUSpeed = 0\r\n" +
  "[Graphics]\r\nFrameSkip = 2\r\n[Sound]\r\nEnable = True\r\n[Control]\r\nDPadX = 0.3\r\n" +
  "[SystemParam]\r\nNickName = PPSSPP\r\nLanguage = 1\r\n[Network]\r\nEnableWlan = False\r\n" +
  "ForcedFirstConnect = True\r\n[PostShaderList]\r\nPostShader1 = CRT\r\n[Log]\r\nX = 1\r\n" +
  "[VR]\r\nV = 1\r\n[Achievements]\r\nA = 1\r\n";
/** An ini as PPSSPP reads it: the first of a section, and of a setting in it, counts. */
const read = (text: string) => {
  const sections = new Map<string, Map<string, string>>();
  let at = new Map<string, string>();
  for (const line of text.replace("\ufeff", "").split(/\r?\n/)) {
    const name = /^\[(.*)\]/.exec(line)?.[1];
    if (name !== undefined) {
      at = new Map();
      if (!sections.has(name)) sections.set(name, at);
    } else if (line.includes(" = ")) {
      const [key, value] = line.split(" = ") as [string, string];
      if (!at.has(key)) at.set(key, value);
    }
  }
  return Object.fromEntries([...sections].map(([k, v]) => [k, Object.fromEntries(v)]));
};
const EMPTY = {
  "TouchControls.Landscape": {},
  "TouchControls.Portrait": {},
  "DisplayLayout.Landscape": {},
  "DisplayLayout.Portrait": {},
  "GestureControls.Left": {},
  "GestureControls.Right": {},
};
const COPIED = {
  ...EMPTY,
  Network: {
    EnableWlan: "True",
    proAdhocServer: "adhoc.vallode.com",
    AdhocServerRelayMode: "1",
    ForcedFirstConnect: "True",
  },
  General: { FirstRun: "False" },
  CPU: { CPUSpeed: "0" },
  Graphics: { FrameSkip: "2" },
  Sound: { Enable: "True" },
  Control: { DPadX: "0.3" },
  PostShaderList: { PostShader1: "CRT" },
  VR: { V: "1" },
  Achievements: { A: "1" },
};

test("with no relay setting in ppsspp.ini, the player's other settings are copied too", () => {
  // PPSSPP before 1.20 puts every setting the file leaves out back to its default.
  for (const [main, hunter, system] of [
    [OLD, "Hunter", { NickName: "Hunter", Language: "1" }],
    [OLD, "", { NickName: "PPSSPP", Language: "1" }],
    [OLD.replace("= PPSSPP", "= Val"), "Hunter", { NickName: "Val", Language: "1" }],
  ] as const) {
    const g = setup({ "ppsspp.ini": main, "controls.ini": CONTROLS }, hunter);
    g.village();
    assert.match(g.offer()!, /start\nit again/, "a PPSSPP updated since can go online");
    assert.match(g.draw(), /PPSSPP 1\.20 or later/);
    assert.deepEqual(read(g.own()!), {
      ...COPIED,
      SystemParam: system,
      ControlMapping: { Up: "1-51", Cross: "1-38" },
    });
    for (const key of ["EnableWlan", "NickName"])
      assert.equal(g.own()!.split(`${key} =`).length, 2, `${key} is there once`);
    assert.equal(g.open.size, 0);
  }
});

test("with the relay setting there, only ours: the rest stays the player's in PPSSPP", () => {
  const g = setup({ "ppsspp.ini": OLD.replace("ForcedFirst", "AdhocServerRelayMode = 0\r\nX") });
  g.village();
  assert.equal(g.own(), `${NETWORK}[PostShaderList]\r\nPostShader1 = CRT\r\n`);
});

test("PPSSPP before 1.20 used for the first time: its settings are copied once they're saved", () => {
  const g = setup({});
  g.village();
  assert.equal(g.own(), NETWORK);
  g.put("ppsspp.ini", OLD);
  g.village();
  assert.equal(read(g.own()!).Graphics!.FrameSkip, "2");
});

test("a file in use that the player added to is left alone", () => {
  const added = "[Graphics]\nInternalResolution = 4\n";
  for (const main of [OLD, MAIN]) {
    for (const before of [`${OURS_FIRST}\n`, NETWORK]) {
      const g = setup({ "ppsspp.ini": main, "WHST00001_ppsspp.ini": before + added });
      g.state.network = true;
      g.village();
      g.offer();
      assert.equal(g.own(), before + added);
    }
  }
});

test("an old ppsspp.ini beside a file PPSSPP has written: that's left alone", () => {
  const theirs = "\ufeff[Network]\nEnableWlan = True\n";
  const g = setup({ "ppsspp.ini": OLD, "WHST00001_ppsspp.ini": theirs });
  g.village();
  assert.equal(g.own(), theirs);
});

test("PPSSPP updated, and its settings saved since: the copies go", () => {
  const g = setup({ "ppsspp.ini": OLD });
  g.offer();
  g.put("ppsspp.ini", MAIN);
  g.village();
  assert.equal(g.own(), NETWORK + SHADERS);
});

test("copying a thousand lines is done within a frame", () => {
  const long = Array.from({ length: 1100 }, (_, k) => `SomeSetting${k} = ${k}\r\n`).join("");
  const g = setup({ "ppsspp.ini": OLD + long, "controls.ini": CONTROLS });
  g.offer();
  assert.ok(g.own());
  g.state.reads = 0;
  const steps = g.villageSteps();
  assert.ok(steps < 7_400_000, `${steps} instructions`);
  assert.ok(g.state.reads < 60, `${g.state.reads} reads`);
});

test("they're written where any one of them isn't", () => {
  const cases = [
    ini("False", OURS, 1),
    ini("True", "socom.cc", 1),
    ini("True", OURS, 0),
    ini("True", OURS, 0, "a.example"),
    ini("True", OURS, 2, OURS), // No, even with its relay known
  ];
  for (const main of cases) {
    const g = setup({ "ppsspp.ini": main });
    g.village();
    assert.equal(g.own(), NETWORK, main);
  }
});

test("until the restart, buttons and shaders changed in PPSSPP reach the file", () => {
  const g = setup({ "ppsspp.ini": MAIN, "controls.ini": CONTROLS });
  g.village();
  const first = g.own()!;
  g.put("controls.ini", CONTROLS.replace("1-38", "1-54"));
  g.village();
  assert.equal(g.own(), first.replace("1-38", "1-54"));
  g.loadSave();
  g.put("ppsspp.ini", MAIN.replace("CRT\r\n[Theme]", "FXAA\r\n[Theme]"));
  g.village();
  assert.equal(g.own(), first.replace("1-38", "1-54").replace("= CRT\r\n", "= FXAA\r\n"));
  assert.equal(g.open.size, 0);
});

test("a file PPSSPP has written meanwhile is left alone", () => {
  const g = setup({ "ppsspp.ini": MAIN, "controls.ini": CONTROLS });
  g.village();
  const theirs = "\ufeff[Network]\nEnableWlan = True\n[ControlMapping]\nUp = 1-1\n";
  g.put("WHST00001_ppsspp.ini", theirs);
  g.put("controls.ini", CONTROLS.replace("1-38", "1-54"));
  g.village();
  assert.equal(g.own(), theirs);
});

test("a savestate from before the settings were written: Online still says to restart", () => {
  const g = setup({ "ppsspp.ini": MAIN });
  const before = g.kept();
  g.village();
  g.setKept(before);
  assert.match(g.offer()!, /start\nit again/);
  assert.match(g.draw(), /PPSSPP is set up/);
});

test("a savestate from before the restart: with the settings in use, it's no longer asked for", () => {
  const theirs = "\ufeff[Network]\nEnableWlan = True\n";
  // Networking on with ppsspp.ini's off; or on in both, and PPSSPP has written the file.
  for (const [main, own] of [
    [MAIN, null],
    [ini("True", "socom.cc", 0), theirs],
  ] as const) {
    const g = setup({ "ppsspp.ini": main });
    g.village();
    if (own) g.put("WHST00001_ppsspp.ini", own);
    g.state.network = true;
    assert.equal(g.offer(), null);
    assert.equal(g.state.panel, 0);
  }
});

test("the game's own settings with networking off: no restart helps, and none is asked for", () => {
  const g = setup({
    "ppsspp.ini": MAIN,
    "WHST00001_ppsspp.ini": "\ufeff[Network]\nEnableWlan = False\n",
  });
  assert.equal(g.offer(), null);
  assert.equal(g.state.panel, 0);
});

test("a full memory stick leaves the file as it was, and the change goes in once there's room", () => {
  const g = setup({ "ppsspp.ini": MAIN, "controls.ini": CONTROLS });
  g.village();
  const first = g.own()!;
  g.put("controls.ini", CONTROLS.replace("1-38", "1-54"));
  g.state.full = true;
  g.village();
  assert.equal(g.own(), first);
  g.state.full = false;
  g.village();
  assert.equal(g.own(), first.replace("1-38", "1-54"));
  assert.equal(g.size("WHST00001_ppsspp.new"), 0);
  assert.equal(g.open.size, 0);
});

test("an empty file is as good as none: it's written", () => {
  const g = setup({ "ppsspp.ini": MAIN, "WHST00001_ppsspp.ini": "" });
  g.village();
  assert.equal(g.own(), NETWORK + SHADERS);
});

test("the player's own file made since, with networking off: a restart is no longer asked for", () => {
  const g = setup({ "ppsspp.ini": MAIN });
  g.village();
  g.put("WHST00001_ppsspp.ini", "\ufeff[Network]\nEnableWlan = False\n");
  assert.equal(g.offer(), null);
  assert.equal(g.state.panel, 0);
});

test("PPSSPP used for the first time has no ppsspp.ini yet: the settings are written", () => {
  const g = setup({}, "Hunter");
  g.village();
  assert.equal(g.own(), `${NETWORK}[SystemParam]\nNickName = Hunter\n\n`);
  assert.match(g.offer()!, /start\nit again/);
});

test("game settings deleted in PPSSPP are made again, from a savestate too", () => {
  const g = setup({ "ppsspp.ini": MAIN, "WHST00001_ppsspp.ini": "\ufeff[CPU]\n" });
  g.village();
  g.remove("WHST00001_ppsspp.ini");
  g.village();
  assert.equal(g.own(), NETWORK + SHADERS);
});

test("a file the player put in, with no byte order mark, is left alone", () => {
  const g = setup({ "ppsspp.ini": MAIN });
  g.village();
  const theirs = "[Graphics]\nInternalResolution = 4\n[Network]\nEnableWlan = True\n";
  g.put("WHST00001_ppsspp.ini", theirs);
  g.village();
  g.offer();
  assert.equal(g.own(), theirs);
});

test("a file that can't be read is left alone", () => {
  const g = setup({ "ppsspp.ini": MAIN, "WHST00001_ppsspp.ini": "\ufeff[CPU]\n" });
  g.state.broken = "WHST00001_ppsspp.ini";
  g.village();
  g.offer();
  assert.equal(g.own(), "\ufeff[CPU]\n");
  assert.equal(g.open.size, 0);
});

test("with PPSSPP's own settings right, they're read once, not at every place", () => {
  const g = setup({ "ppsspp.ini": ini("True", OURS, 1) });
  g.village();
  g.state.reads = 0;
  g.village();
  assert.equal(g.state.reads, 0);
});

test("a thousand lines of ppsspp.ini take a small part of a frame", () => {
  const long = Array.from({ length: 1100 }, (_, k) => `SomeSetting${k} = ${k}\r\n`).join("");
  const g = setup({ "ppsspp.ini": MAIN + long, "controls.ini": CONTROLS });
  g.village();
  const steps = g.villageSteps();
  assert.ok(steps < 1_800_000, `${steps} instructions`);
});

test("RetroArch's PPSSPP never reads the file: after a restart, it isn't asked for again", () => {
  const g = setup({ "WHST00001_ppsspp.ini": NETWORK });
  assert.equal(g.offer(), null);
  assert.equal(g.state.panel, 0);
});

test("after a savestate, the file still follows what PPSSPP has", () => {
  const changed = CONTROLS.replace("1-38", "1-54");
  const g = setup({ "ppsspp.ini": MAIN, "controls.ini": CONTROLS });
  const before = g.kept();
  g.village();
  const first = g.own()!;
  // From before the file was written.
  g.setKept(before);
  g.put("controls.ini", changed);
  g.village();
  assert.equal(g.own(), first.replace("1-38", "1-54"));
  // The file isn't what this session wrote last.
  g.put("WHST00001_ppsspp.ini", first);
  g.village();
  assert.equal(g.own(), first.replace("1-38", "1-54"));
});

test("with room for one copy only, the change still goes in whole", () => {
  const g = setup({ "ppsspp.ini": MAIN, "controls.ini": CONTROLS });
  g.village();
  const longer = `${CONTROLS}\r\nStart = 1-62,10-197,10-198\r\n`;
  g.put("controls.ini", longer);
  // The new file fits beside the old one, and not beside itself.
  g.state.room = g.used() + g.own()!.length + longer.length - CONTROLS.length;
  g.village();
  assert.ok(g.own()!.endsWith(longer.slice(1)));
  assert.equal(g.size("WHST00001_ppsspp.new"), 0);
});

test("nothing is written while one of PPSSPP's files can't be opened", () => {
  for (const locked of ["ppsspp.ini", "controls.ini"]) {
    const g = setup({ "ppsspp.ini": MAIN, "controls.ini": CONTROLS });
    g.state.locked = locked;
    g.village();
    assert.equal(g.own(), undefined, locked);
    g.state.locked = "";
    g.village();
    assert.ok(g.own()!.includes("1-38"), "and it is once it can");
  }
});
