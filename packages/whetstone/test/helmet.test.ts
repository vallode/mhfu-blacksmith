import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import type { LoadedOverlay } from "../src/game/load.js";
import {
  FIRST_CALL_SITE,
  MENU,
  MENU_ENTRIES,
  assembleHooks,
  type MenuSites,
} from "../src/patches/game-hooks.js";
import { helmetObjects, prepareHelmet } from "../src/patches/helmet.js";
import { menuObjects, menuVersion } from "../src/patches/menu.js";
import { jalTo } from "../src/patches/mips.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
/** `struct rf_save_data`'s helmet (`blob/rf.h`). */
const SAVED = SAVE + 0x666e0 + 0x811;
const HUD = 0x09a04ba0;
const PLAYERS = 0x09a40000;
const QUEUE = 0x09b30000;
const VILLAGE_IDS = 0x09b051a0;
/** The part loader's model() call and model() (EU). */
const LOADER_CALL = { call: 0x088dbc64, target: 0x0885187c };
/** model()'s other calls that can ask for the head: the EBOOT's, then arcade_task's. */
const OTHER_CALLS = [0x088c1104, 0x088ce47c, 0x088da2f0, 0x088dd18c];
const ARCADE_CALL = 0x09a6b354;
const MODEL_CALLS = [LOADER_CALL.call, ...OTHER_CALLS, ARCADE_CALL];
/** The town builder's saved_model(save, part) calls (EU lobby_task). */
const SAVED_MODEL = 0x08851a68;
const TOWN_CALLS = [0x09a7d9f4, 0x09a7db68, 0x09a7dcec, 0x09a7de1c, 0x09a7e0bc];
/** model()'s parts: 0 the legs, 1 the face, 2 the head, 3 the chest, 4 the arms, 5 the waist. */
const HEAD = 2;
const RELOAD = 0x09a7d290;
/** has_model(players, part, ...) and its callers, for the equipped piece and the saved one (EU). */
const HAS_MODEL = 0x08851d3c;
const HAS_MODEL_CALLS = [0x08851ca8, 0x08851d1c];
/** Hunter `n`'s hairstyle in players' records, and the save's. */
const playerHair = (n: number) => PLAYERS + n * 0x8c + 0x44;
const SAVED_HAIR = SAVE + 0x4b7;
const EXTERNS = {
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
  rf_window: 0x0882fc50,
  rf_box: 0x0882f580,
  rf_arrows: 0x0882e6f0,
  rf_quest_menu_id: 0x78,
  rf_village_menu_id: VILLAGE_IDS + 13 * 2,
  rf_helmet_site: FIRST_CALL_SITE,
  rf_helmet_reload: RELOAD,
  rf_helmet_queue: 0x09b23690,
  rf_helmet_models: MODEL_CALLS.length,
  rf_helmet_calls: MODEL_CALLS.length + TOWN_CALLS.length,
};
const SITES: MenuSites[] = [
  {
    menu: MENU.quest,
    entry: MENU_ENTRIES.quest - 1,
    label: { call: 0x08818f14, target: 0x09a63198 },
    placeholder: 0x78,
    select: { call: 0x08848f58, target: 0x08849120 },
    run: { call: 0x08849024, target: 0x08849214 },
    draw: { call: 0x0883f854, target: 0x0883fad4 },
  },
  {
    menu: MENU.village,
    entry: MENU_ENTRIES.village - 1,
    label: { call: 0x08834a9c, target: 0x09a7b790 },
    placeholder: VILLAGE_IDS + 13 * 2,
    select: { call: 0x08834b84, target: 0x08834d3c },
    run: { call: 0x08834c4c, target: 0x08835098 },
    draw: { call: 0x088346c0, target: 0x08834730 },
  },
];
/** Each menu's open flag, state and cursor in the HUD object. */
const FIELDS = [
  { open: 0x52d, state: 0x57c, cursor: 0x57d },
  { open: 0x111d, state: 0x1118, cursor: 0x111c },
];
const B = { right: 0x20, cross: 0x4000 };
/** The game's model(): a distinct ID per hunter and part. */
const gameModel = (n: number, part: number) => 0x100 + n * 0x10 + part;
/** The game's saved_model(): the same for the save's hunter. */
const savedModel = (part: number) => 0x200 + part;

/** The blob with the START menu and Hide helmet, the disc's default `hidden`. */
function game(hidden = false, loaded = true) {
  const blob = linkBlob(
    [...decodeObjects(RUNTIME_OBJECTS), ...menuObjects(), ...helmetObjects()],
    BLOB,
    { ...EXTERNS, rf_helmet_mode: hidden ? 2 : 1 },
    Infinity,
    { rf_version: menuVersion() },
  );
  const cpu = new Cpu();
  if (loaded) cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(HOOKS, BLOB, [], undefined, undefined, SITES, [
    ...MODEL_CALLS.map((call) => ({ call, target: LOADER_CALL.target })),
    ...TOWN_CALLS.map((call) => ({ call, target: SAVED_MODEL })),
    ...HAS_MODEL_CALLS.map((call) => ({ call, target: HAS_MODEL })),
  ]);
  cpu.load(HOOKS, hooks.code);
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  cpu.native.set(LOADER_CALL.target, () => {
    assert.equal(arg(0), PLAYERS);
    return gameModel(arg(1), arg(2));
  });
  cpu.native.set(SAVED_MODEL, () => {
    assert.equal(arg(0), SAVE);
    return savedModel(arg(1));
  });
  cpu.native.set(HAS_MODEL, () => 1);
  cpu.setU8(playerHair(0), 7);
  cpu.setU8(playerHair(1), 9);
  cpu.setU8(SAVED_HAIR, 7);
  const reloads: number[] = [];
  cpu.native.set(RELOAD, () => (reloads.push(arg(0)), 0));
  for (const s of SITES) {
    cpu.native.set(s.label.target, () => 0x09b00000);
    cpu.native.set(s.select.target, () => 0);
    cpu.native.set(s.run.target, () => 0);
    cpu.native.set(s.draw.target, () => 0);
  }
  for (const fn of [EXTERNS.rf_print, EXTERNS.rf_box, EXTERNS.rf_arrows, EXTERNS.rf_window])
    cpu.native.set(fn, () => 0);
  cpu.setU32(EXTERNS.rf_printer, 0x08b10000);
  cpu.setU32(EXTERNS.rf_helmet_queue, QUEUE);
  if (loaded) cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);

  return {
    cpu,
    reloads,
    /** model()'s `k`th caller (the part loader first) asking for hunter `n`'s `part`. */
    model: (part: number, n = 0, k = 0) => cpu.call(hooks.calls[k]!, [PLAYERS, n, part]) >>> 0,
    /** The town builder's `k`th call asking for `part`. */
    saved: (part: number, k = 0) =>
      cpu.call(hooks.calls[MODEL_CALLS.length + k]!, [SAVE, part]) >>> 0,
    /** has_model() for `part`, from its `k`th caller. */
    hasModel: (part: number, k = 0) =>
      cpu.call(hooks.calls[MODEL_CALLS.length + TOWN_CALLS.length + k]!, [PLAYERS, part, 0, 5]) >>>
      0,
    /** In `menu`'s Whetstone window (its one setting, Helmet), a frame with `buttons`. */
    press: (menu: number, buttons: number) => {
      const stubs = hooks.menus[menu]!;
      const entry = SITES[menu]!.entry;
      cpu.call(stubs.select, [HUD, entry]);
      cpu.setU8(HUD + FIELDS[menu]!.open, 1);
      cpu.setU8(HUD + FIELDS[menu]!.state, 1);
      cpu.setU8(HUD + FIELDS[menu]!.cursor, entry);
      cpu.call(stubs.run, [HUD, entry, buttons]);
      cpu.call(stubs.draw, [HUD]);
    },
    /** A frame of `menu`'s list, as the game draws it. */
    frame: (menu: number) => {
      cpu.reg[18] = VILLAGE_IDS;
      cpu.call(hooks.menus[menu]!.label, [0x09a44000, 0x6d]);
    },
    fillQueue: () => {
      for (let k = 0; k < 8; k++) cpu.setU32(QUEUE + k * 0x84, 3);
    },
    freeQueue: () => cpu.setU32(QUEUE + 7 * 0x84, 0),
  };
}

test("shown by default: every part is the game's model, in a quest and in town", () => {
  const g = game();
  for (let part = 0; part < 6; part++) {
    for (let k = 0; k < MODEL_CALLS.length; k++)
      assert.equal(g.model(part, 0, k), gameModel(0, part));
    for (let k = 0; k < TOWN_CALLS.length; k++) assert.equal(g.saved(part, k), savedModel(part));
    for (let k = 0; k < HAS_MODEL_CALLS.length; k++) assert.equal(g.hasModel(part, k), 1);
  }
});

test("hidden: the head is the hairstyle with no model, the other parts the game's", () => {
  const g = game(true);
  for (let k = 0; k < MODEL_CALLS.length; k++) {
    assert.equal(g.model(HEAD, 0, k), 7, `model call ${k}`);
    assert.equal(g.model(HEAD, 1, k), 9, "every hunter's own");
    assert.equal(g.model(HEAD + 1, 0, k), gameModel(0, HEAD + 1));
  }
  for (let k = 0; k < TOWN_CALLS.length; k++) assert.equal(g.saved(HEAD, k), 7, `town call ${k}`);
  for (let k = 0; k < HAS_MODEL_CALLS.length; k++) {
    assert.equal(g.hasModel(HEAD, k), 0, `has_model call ${k}`);
    assert.equal(g.hasModel(HEAD + 1, k), 1);
  }
  for (let part = 0; part < 6; part++) {
    if (part === HEAD) continue;
    assert.equal(g.model(part), gameModel(0, part), `part ${part}`);
    assert.equal(g.saved(part, 3), savedModel(part), `part ${part}`);
  }
});

test("without the blob, the game's model() answers", () => {
  const g = game(true, false);
  assert.equal(g.model(HEAD), gameModel(0, HEAD));
});

test("the START menu's Helmet switches it, the save keeps it, and town rebuilds the hunter", () => {
  const g = game();
  g.press(MENU.village, B.right);
  assert.equal(g.cpu.u8(SAVED), 2, "hidden, + 1");
  assert.equal(g.model(HEAD), gameModel(0, HEAD), "not until town builds the hunter");
  assert.equal(g.hasModel(HEAD), 1);
  assert.equal(g.saved(HEAD), 7);
  assert.equal(g.model(HEAD), 7);
  assert.equal(g.hasModel(HEAD), 0);
  // The rebuild is asked for on the village menu's next call, once.
  g.frame(MENU.village);
  assert.deepEqual(g.reloads, [QUEUE]);
  g.frame(MENU.village);
  assert.deepEqual(g.reloads, [QUEUE]);
  g.press(MENU.village, B.cross);
  assert.equal(g.cpu.u8(SAVED), 1, "shown, + 1");
  assert.equal(g.saved(0), savedModel(0), "town builds the hunter");
  assert.equal(g.model(HEAD), gameModel(0, HEAD));
  g.frame(MENU.village);
  assert.equal(g.reloads.length, 2);
});

test("a saved choice wins over the disc's default", () => {
  const g = game(true);
  g.cpu.setU8(SAVED, 1);
  assert.equal(g.model(HEAD), gameModel(0, HEAD));
});

test("with the rebuild queue full, the rebuild waits for a free request", () => {
  const g = game();
  g.fillQueue();
  g.press(MENU.village, B.right);
  g.frame(MENU.village);
  assert.deepEqual(g.reloads, []);
  g.freeQueue();
  g.frame(MENU.village);
  assert.deepEqual(g.reloads, [QUEUE]);
});

test("in a quest, no rebuild: the hunter is built again back in town", () => {
  const g = game();
  g.press(MENU.quest, B.right);
  g.frame(MENU.quest);
  g.frame(MENU.village);
  assert.deepEqual(g.reloads, []);
  assert.equal(g.model(HEAD), gameModel(0, HEAD), "the quest's hunter stays as built");
  for (let k = 0; k < HAS_MODEL_CALLS.length; k++) assert.equal(g.hasModel(HEAD, k), 1);
  g.press(MENU.quest, B.cross);
  g.press(MENU.quest, B.right);
  assert.equal(g.model(HEAD), gameModel(0, HEAD), "switching back and forth too");
  g.saved(0);
  assert.equal(g.model(HEAD), 7, "town's build hides it");
});

// --- The finder, on a stand-in EBOOT and lobby_task. ---

const CODE = 0x100;
const VADDR = 0x08804000;
const LOBBY = 0x09a5f200;

function elfWith(parts: [number, readonly number[]][]): Buffer {
  const size = 0x100000;
  const elf = Buffer.alloc(CODE + size);
  elf.writeUInt32LE(0x464c457f, 0);
  elf.writeUInt32LE(0x34, 0x1c);
  elf.writeUInt16LE(1, 0x2c);
  elf.writeUInt32LE(1, 0x34);
  elf.writeUInt32LE(CODE, 0x38);
  elf.writeUInt32LE(VADDR, 0x3c);
  elf.writeUInt32LE(size, 0x44);
  for (const [at, words] of parts)
    words.forEach((w, k) => elf.writeUInt32LE(w >>> 0, CODE + at - VADDR + k * 4));
  return elf;
}

/** EU's words: the part loader's call, model()'s start. */
const LOADER = [
  0x3c02089d,
  0x8c44c438,
  0x02802821,
  jalTo(0x0885187c),
  0x02603021,
  0x3056ffff,
  0x3c02089d,
  0x8c44c438,
  jalTo(0x08851fec),
  0x02802821,
];
const MODEL = [0x000518c0, 0x00652823, 0x00051880, 0x00a31821, 0x00031880, 0x00831821, 0x2cc10006];
/** The loader's has_model question, 15 words after its model() call, and what it reaches. */
const ASKS: [number, readonly number[]] = [0x088dbca0, [jalTo(0x08851c3c)]];
const CHECKS: [number, readonly number[]][] = [
  [0x08851c74, [jalTo(0x08856d14)]],
  [HAS_MODEL_CALLS[0]!, [jalTo(HAS_MODEL)]],
  [0x08851cc0, [0x03e00008]],
  [HAS_MODEL_CALLS[1]!, [jalTo(HAS_MODEL)]],
];
/** model()'s other calls: `jal model; li $a2, 2`, and the loop's `move $a2, $s1`. */
const modelCall = (at: number, slot = 0x24060002): [number, readonly number[]] => [
  at,
  [jalTo(LOADER_CALL.target), slot],
];
const OTHERS = OTHER_CALLS.map((at, k) => modelCall(at, k === 2 ? 0x02203021 : undefined));
/** A caller of model() for the face only, which is left alone: `li $a2, 1`. */
const FACE_ONLY = modelCall(0x08852004, 0x24060001);
const ARCADE = 0x09a5f200;
function arcadeWith(parts: [number, readonly number[]][]): LoadedOverlay {
  const buf = Buffer.alloc(0x10000);
  for (const [at, words] of parts)
    words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at - ARCADE + k * 4));
  return { index: 1, ovl: { reader: { buf }, loadBase: ARCADE } } as unknown as LoadedOverlay;
}
const arcade = arcadeWith([modelCall(ARCADE_CALL)]);
/** saved_model()'s start. */
const SAVED_WORDS = [0x2ca10006, 0x248304a0, 0x10200070, 0x2402ffff];
/** A town builder call: `jal saved_model; move $a1, $s5`; the head's own: `li $a1, 2`. */
const townCall = (at: number, slot = 0x02a02821): [number, readonly number[]] => [
  at,
  [jalTo(SAVED_MODEL), slot],
];
const TOWN: [number, readonly number[]][] = [
  ...TOWN_CALLS.slice(0, -1).map((at) => townCall(at)),
  townCall(TOWN_CALLS.at(-1)!, 0x24050002),
];

function lobbyWith(parts: [number, readonly number[]][]): LoadedOverlay {
  const buf = Buffer.alloc(0x40000);
  for (const [at, words] of parts)
    words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at - LOBBY + k * 4));
  return { index: 0, ovl: { reader: { buf }, loadBase: LOBBY } } as unknown as LoadedOverlay;
}

/** reload(): its first words and its loop's limits; a caller `lui $v0; jal reload; lw $a0, queue($v0)`. */
const RELOAD_FN: [number, readonly number[]] = [
  0x09a7d290,
  [0x00003021, 0x00802821, 0x8ca30000, 0, 0x28c30008, 0x24a50084],
];
const reloadCall = (at: number): [number, readonly number[]] => [
  at,
  [0x3c0209b2, jalTo(0x09a7d290), 0x8c443690],
];

test("the finder takes the part loader's call, reload() and its queue", () => {
  const eboot = elfWith([
    [0x088dbc58, LOADER],
    [0x0885187c, MODEL],
    [SAVED_MODEL, SAVED_WORDS],
    ASKS,
    ...CHECKS,
    ...OTHERS,
    FACE_ONLY,
  ]);
  const lobby = lobbyWith([RELOAD_FN, reloadCall(0x09a61000), ...TOWN]);
  const found = prepareHelmet(eboot, lobby, arcade, true);
  assert.notEqual(typeof found, "string", String(found));
  if (typeof found === "string") return;
  assert.deepEqual(
    found.calls.map(({ call, target }) => ({ call, target })),
    [
      ...MODEL_CALLS.map((call) => ({ call, target: LOADER_CALL.target })),
      ...TOWN_CALLS.map((call) => ({ call, target: SAVED_MODEL })),
      ...HAS_MODEL_CALLS.map((call) => ({ call, target: HAS_MODEL })),
    ],
  );
  assert.ok(
    found.calls
      .slice(MODEL_CALLS.length, MODEL_CALLS.length + TOWN_CALLS.length)
      .every((c) => c.overlay),
    "the town's are lobby_task's",
  );
  assert.equal(found.calls[MODEL_CALLS.length - 1]!.overlay, arcade);
  assert.deepEqual(found.externs, {
    rf_helmet_reload: 0x09a7d290,
    rf_helmet_queue: 0x09b23690,
    rf_helmet_mode: 2,
    rf_helmet_models: 6,
    rf_helmet_calls: 11,
  });
});

test("the finder refuses a disc whose code doesn't match", () => {
  const lobby = lobbyWith([RELOAD_FN, reloadCall(0x09a61000), ...TOWN]);
  const noModel = elfWith([[0x088dbc58, LOADER]]);
  assert.equal(
    prepareHelmet(noModel, lobby, arcade, false),
    "this EBOOT's hunter model lookup doesn't match",
  );
  const twice = elfWith([
    [0x088dbc58, LOADER],
    [0x088dc000, LOADER],
    [0x0885187c, MODEL],
    [SAVED_MODEL, SAVED_WORDS],
  ]);
  assert.equal(
    prepareHelmet(twice, lobby, arcade, false),
    "this EBOOT's hunter part loader doesn't match",
  );
  const eboot = elfWith([
    [0x088dbc58, LOADER],
    [0x0885187c, MODEL],
    [SAVED_MODEL, SAVED_WORDS],
    ASKS,
    ...CHECKS,
    ...OTHERS,
  ]);
  assert.equal(
    prepareHelmet(eboot, lobbyWith([reloadCall(0x09a61000), ...TOWN]), arcade, false),
    "this game's hunter rebuild in town doesn't match",
  );
  assert.equal(
    prepareHelmet(
      eboot,
      lobbyWith([RELOAD_FN, reloadCall(0x09a61000), ...TOWN.slice(1)]),
      arcade,
      false,
    ),
    "this game's hunter builder in town doesn't match",
  );
  assert.equal(
    prepareHelmet(
      elfWith([
        [0x088dbc58, LOADER],
        [0x0885187c, MODEL],
      ]),
      lobby,
      arcade,
      false,
    ),
    "this EBOOT's saved hunter model lookup doesn't match",
  );
  const model: [number, readonly number[]][] = [
    [0x088dbc58, LOADER],
    [0x0885187c, MODEL],
    [SAVED_MODEL, SAVED_WORDS],
  ];
  assert.equal(
    prepareHelmet(elfWith([...model, ...OTHERS.slice(1)]), lobby, arcade, false),
    "this EBOOT's hunter model callers don't match",
  );
  for (const none of [null, arcadeWith([])])
    assert.equal(
      prepareHelmet(elfWith([...model, ...OTHERS]), lobby, none, false),
      "this game's arena hunter doesn't match",
    );
  assert.equal(
    prepareHelmet(elfWith([...model, ...OTHERS]), lobby, arcade, false),
    "this EBOOT's hunter part loader doesn't match",
    "no has_model question",
  );
  assert.equal(
    prepareHelmet(
      elfWith([...model, ...OTHERS, ASKS, ...CHECKS.slice(0, -1)]),
      lobby,
      arcade,
      false,
    ),
    "this EBOOT's hunter model check doesn't match",
  );
});
