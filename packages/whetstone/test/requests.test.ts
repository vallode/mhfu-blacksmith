/**
 * The Request Board (`hall.requests`): `blob/requests.c` (progress, the round,
 * the town's notice and START's Requests page) and `blob/requests-board.c`
 * (posting, the Hall board's window and payouts), linked into one blob and run
 * on the test CPU.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { HOOK } from "../src/patches/game-hooks.js";
import { requestBoardObjects } from "../src/patches/requests-board.js";
import { BUTTON, GAME_TASK, HUD, HUNTER, QUEST, SAVE, bootBlob } from "./game.js";
import { RF } from "./save-data.js";

/* struct rf_save_more (rf.h's RF_MORE_AT). */
const SAVE_MORE = SAVE + RF.RF_SAVE_DATA! - 2 * RF.RF_SAVE_DATA_BYTES!;
const ROUND = SAVE_MORE + 2600;
const REROLLS = SAVE_MORE + 2604;
const TOAST = SAVE_MORE + 2605;
const FULFILLED = SAVE_MORE + 2606;
const BY_KIND = SAVE_MORE + 2608;
const SLIPS = SAVE_MORE + 2620;

/* Save struct (game.h, rf.h). */
const ITEM_BOX = SAVE + 0x3428;
const BOX_SLOTS = 1000;
const ZENNY = SAVE + RF.RF_SAVE_ZENNY!;
const GUILD_POINTS = SAVE + RF.RF_SAVE_GUILD_POINTS!;
const STAGE = SAVE + 0x6af0e;
const MAP = SAVE + 0x6af10;
const PAUSE = SAVE + 0x6af1a;
const SLAIN = SAVE + 0x46e8;
const CAPTURED = SAVE + 0x44cc;

const [EMPTY, HUNT, CAPTURE, SMALL, GATHER, DELIVER, BREAK] = [0, 1, 2, 3, 4, 5, 6];
const [DONE, CLAIMED, UNDERHUNTED, WISHLIST] = [1, 2, 4, 8];
const [BLACKSMITH, FARM, GUILD] = [0, 3, 4];
const [NODE_HAND, NODE_MINE, NODE_BUG] = [0, 3, 4];
const [AREA_POKKE, AREA_HALL] = [0x8b, 0x55];
const [SOUND_MOVE, SOUND_CHOOSE, SOUND_BACK, SOUND_REFUSED] = [9, 0x13, 0x14, 0x15];

/* Scratch memory. */
const ARG = 0x08b00000;
const PRINTER = 0x08b10000;
const PAD = 0x08b20000;
const CTRL = 0x08b21000;
const TOWN = 0x08b22000;
const TOWN_HUD = 0x08b24000;
const LOAD = 0x08b26000;
const NET_STATE = 0x08b28000;
const NET_MGR = 0x08b30000;
const PLAYERS = 0x08b40000;
const NODES = 0x08b42000;
const RECORDS = 0x08b44000;
const STRINGS = 0x08ce0000;
const QFILE = 0x08d00000;
const DISC_TABLE = 0x08d10000;
const ONLINE_OFF = 0x100;

/* Globals. */
const PRINTER_GLOBAL = 0x08a63000;
const PAD_GLOBAL = 0x08a63004;
const SOUND_GLOBAL = 0x08a63008;
const STORE_GLOBAL = 0x08a6300c;
const QUEST_GLOBAL = 0x08a63010;
const NET_STATE_GLOBAL = 0x08a63014;
const NET_MGR_GLOBAL = 0x08a63018;
const PLAYERS_GLOBAL = 0x08a6301c;

/* Game functions. */
const G = {
  print: 0x08892000,
  window: 0x0882fc50,
  fill: 0x0882d8dc,
  sound: 0x08883988,
  itemIcon: 0x0882e500,
  itemName: 0x08851528,
  canStore: 0x08860000,
  addToBox: 0x08860100,
  itemSeen: 0x08860200,
  cleared: 0x08860300,
  hunter: 0x08860400,
  nodes: 0x08860500,
  gather: 0x08860600,
  roll: 0x08860700,
  open: 0x08860800,
  townDraw: 0x08860900,
  addEntry: 0x08860a00,
  wishlist: 0x08860b00,
  recent: 0x08860c00,
  hudUpdate: 0x0883f270,
  gauges: 0x088405e4,
  ctrlRead: 0x0890e120,
};
/* Hook 8's site numbers: the town draw's is shared. */
const OPEN_SITE = 40;
const DRAW_SITE = 41;

type Slip = {
  kind: number;
  client?: number;
  rank?: number;
  flags?: number;
  target?: number;
  goal?: number;
  progress?: number;
  reward?: number;
  age?: number;
};

const gatherTarget = (area: number, node: number) => (area << 4) | node;

function boot(o: { wishlist?: boolean; recent?: boolean } = {}) {
  const prints: string[] = [];
  const sounds: number[] = [];
  const added: [number, number][] = [];
  const seen: number[] = [];
  const opened: number[] = [];
  const entries: [number, number][] = [];
  const cleared = new Set<number>();
  const wanted = new Set<number>();
  const storeRefused = new Set<number>();
  const hunts: number[][] = [];

  const externs: Record<string, number> = {
    rf_req_nodes: G.nodes,
    rf_req_quest_global: QUEST_GLOBAL,
    rf_req_gather: G.gather,
    rf_req_village_roll: G.roll,
    rf_req_town_draw_site: DRAW_SITE,
    rf_req_item_name: G.itemName,
    rf_req_disc_table: DISC_TABLE,
    rf_game_task: GAME_TASK,
    rf_printer: PRINTER_GLOBAL,
    rf_print: G.print,
    rf_window: G.window,
    rf_fill: G.fill,
    rf_pad: PAD_GLOBAL,
    rf_add_entry: G.addEntry,
    rf_sound: G.sound,
    rf_sound_object: SOUND_GLOBAL,
    rf_item_icon: G.itemIcon,
    rf_item_name: G.itemName,
    rf_add_to_box: G.addToBox,
    rf_can_store: G.canStore,
    rf_can_store_object: STORE_GLOBAL,
    rf_item_seen: G.itemSeen,
    rf_req_open: G.open,
    rf_req_open_site: OPEN_SITE,
    rf_req_board_draw_site: DRAW_SITE,
    rf_req_net_state: NET_STATE_GLOBAL,
    rf_req_online_off: ONLINE_OFF,
    rf_req_net_mgr: NET_MGR_GLOBAL,
    rf_req_cleared: G.cleared,
    rf_req_hunter: G.hunter,
    rf_req_players: PLAYERS_GLOBAL,
    ...(o.wishlist ? { rf_wishlist_needs: G.wishlist } : {}),
    ...(o.recent ? { rf_hunts_recent: G.recent } : {}),
  };
  const g = bootBlob({
    objects: requestBoardObjects(),
    externs,
    hooks: {
      originals: [
        { hook: HOOK.questFrame, target: G.hudUpdate },
        { hook: HOOK.hud, target: G.gauges },
        { hook: HOOK.pad, target: G.ctrlRead },
      ],
    },
    stubs: [G.window, G.fill, G.itemIcon, G.townDraw, G.hudUpdate, G.gauges, G.ctrlRead],
  });
  const { cpu } = g;

  let nextString = STRINGS;
  const strings = new Map<string, number>();
  const intern = (s: string) => {
    let at = strings.get(s);
    if (at === undefined) {
      at = nextString;
      cpu.write(at, Buffer.from(`${s}\0`));
      nextString += s.length + 1;
      strings.set(s, at);
    }
    return at;
  };
  // Monster names in the disc table, "Em<id>".
  let tail = 90 * 8;
  for (let em = 1; em < 90; em++) {
    cpu.setU32(DISC_TABLE + em * 8, tail);
    cpu.write(DISC_TABLE + tail, Buffer.from(`Em${em}\0`));
    tail += `Em${em}\0`.length;
  }

  cpu.native.set(G.print, (c) => {
    prints.push(c.string(c.reg[8]! >>> 0));
    return 0;
  });
  cpu.native.set(G.sound, (c) => {
    sounds.push(c.reg[6]!);
    return 0;
  });
  cpu.native.set(G.itemName, (c) => intern(`Item${c.reg[5]}`));
  cpu.native.set(G.canStore, (c) => (storeRefused.has(c.reg[5]!) ? 0 : 1));
  cpu.native.set(G.addToBox, (c) => {
    added.push([c.reg[5]!, c.reg[6]!]);
    return 0;
  });
  cpu.native.set(G.itemSeen, (c) => {
    seen.push(c.reg[5]!);
    return 0;
  });
  cpu.native.set(G.cleared, (c) => (cleared.has(c.reg[5]!) ? 1 : 0));
  cpu.native.set(G.hunter, () => HUNTER);
  cpu.native.set(G.nodes, () => NODES);
  cpu.native.set(G.gather, () => 0);
  cpu.native.set(G.roll, () => 0);
  cpu.native.set(G.open, (c) => {
    opened.push(c.reg[4]! >>> 0);
    return 0;
  });
  cpu.native.set(G.addEntry, (c) => {
    entries.push([c.reg[4]!, c.reg[5]! >>> 0]);
    return 0;
  });
  cpu.native.set(G.wishlist, (c) => (wanted.has(c.reg[4]!) ? 1 : 0));
  cpu.native.set(G.recent, (c) => {
    const ems = hunts[c.reg[4]!];
    if (!ems) return 0;
    const at = RECORDS + c.reg[4]! * 128;
    cpu.fill(at, 128, 0);
    // The hunt failed (result 0), so only what was slain in it counts; a minus is one left unbeaten.
    ems.forEach((em, k) => {
      cpu.setU8(at + 36 + k * 2, Math.abs(em));
      cpu.setU8(at + 37 + k * 2, em > 0 ? 1 : 0);
    });
    return at;
  });

  cpu.setU32(PRINTER_GLOBAL, PRINTER);
  cpu.setU32(PAD_GLOBAL, PAD);
  cpu.setU32(SOUND_GLOBAL, 0x08b50000);
  cpu.setU32(STORE_GLOBAL, 0x08b51000);
  cpu.setU32(QUEST_GLOBAL, QUEST);
  cpu.setU32(NET_STATE_GLOBAL, NET_STATE);
  cpu.setU32(NET_MGR_GLOBAL, NET_MGR);
  cpu.setU32(PLAYERS_GLOBAL, PLAYERS);
  cpu.setU32(NODES, 0xbf800000);
  cpu.setU32(QUEST + 0x4c, QFILE);
  g.init();

  const slip = (k: number) => {
    const at = SLIPS + k * 12;
    return {
      kind: cpu.u8(at),
      client: cpu.u8(at + 1),
      rank: cpu.u8(at + 2),
      flags: cpu.u8(at + 3),
      target: cpu.u16(at + 4),
      goal: cpu.u8(at + 6),
      progress: cpu.u8(at + 7),
      reward: cpu.u16(at + 8),
      age: cpu.u8(at + 11),
    };
  };
  const slips = () => [0, 1, 2, 3, 4].map(slip);
  const setSlip = (k: number, s: Slip) => {
    const at = SLIPS + k * 12;
    cpu.fill(at, 12, 0);
    cpu.setU8(at, s.kind);
    cpu.setU8(at + 1, s.client ?? BLACKSMITH);
    cpu.setU8(at + 2, s.rank ?? 1);
    cpu.setU8(at + 3, s.flags ?? 0);
    cpu.setU16(at + 4, s.target ?? 0);
    cpu.setU8(at + 6, s.goal ?? 1);
    cpu.setU8(at + 7, s.progress ?? 0);
    cpu.setU16(at + 8, s.reward ?? 0);
    cpu.setU8(at + 11, s.age ?? 0);
  };
  const clearSlips = () => cpu.fill(SLIPS, 60, 0);

  const menu = (site: number, game: number, a0: number) => {
    cpu.fill(ARG, 56, 0);
    cpu.setU32(ARG, a0);
    cpu.setU32(ARG + 24, site);
    cpu.setU32(ARG + 28, game);
    g.hook(8, ARG);
    return { handled: cpu.u32(ARG + 32), result: cpu.u32(ARG + 36) };
  };
  const draw = () => menu(DRAW_SITE, G.townDraw, TOWN_HUD);
  const pad = (buttons = 0) => {
    cpu.setU32(CTRL + 4, buttons);
    g.hook(2, CTRL);
    return cpu.u32(CTRL + 4);
  };
  /** A frame with the buttons down, then one with them up. */
  const press = (buttons: number) => {
    prints.length = 0;
    pad(buttons);
    draw();
    pad(0);
    draw();
  };

  const setHall = (stage = AREA_HALL) => {
    cpu.setU16(HUNTER + 0x29a, stage);
    cpu.setU16(STAGE, stage);
  };
  const setOnline = (on: boolean) => cpu.setU32(NET_STATE + ONLINE_OFF, on ? 1 : 0);
  /** The Hall board's interaction: the game's case marks town[8] before the call. */
  const open = (town = TOWN) => {
    if (town) cpu.setU8(town + 8, 1);
    return menu(OPEN_SITE, G.open, town);
  };
  const openBoard = () => {
    setHall();
    draw();
    prints.length = 0;
    open();
    draw();
  };

  const loadQuest = (phase = 1) => {
    cpu.setU32(LOAD + 16, phase);
    g.hook(3, LOAD);
  };
  const quest = (rank = 0, arena = 0) => {
    cpu.setU8(QFILE + 0x44, rank);
    cpu.setU32(QFILE + 0x7c, arena);
    cpu.fill(QUEST + 0x29c, 0x400, 0);
    loadQuest();
  };
  const slain = (em: number, n: number) => cpu.setU16(QUEST + 0x29c + em * 2, n);
  const captured = (em: number, n: number) => cpu.setU16(QUEST + 0x350 + em * 2, n);
  const broken = (em: number, bits: number) => cpu.setU8(QUEST + 0x5c2 + em, bits);
  const clear = () => g.hook(4, QUEST);

  const gameTask = (on: boolean) =>
    cpu.write(GAME_TASK + 0x20, Buffer.from(on ? "game_tas" : "\0".repeat(8)));
  const frame = () => {
    gameTask(true);
    cpu.setU32(HUD + 0x530, HUNTER);
    g.hook(0, HUD);
  };
  const handGather = () => menu(0, G.gather, 0);
  const node = (k: number, kind: number, count: number) => {
    cpu.setU32(NODES + k * 24, 0);
    cpu.setU16(NODES + k * 24 + 0x12, count);
    cpu.setU8(NODES + k * 24 + 0x14, kind);
    cpu.setU32(NODES + (k + 1) * 24, 0xbf800000);
  };
  const swing = (action: number) => {
    cpu.setU8(HUNTER + 0x298, 0);
    cpu.setU8(HUNTER + 0x299, action);
  };

  const box = (k: number) => [cpu.u16(ITEM_BOX + k * 4), cpu.u16(ITEM_BOX + k * 4 + 2)];
  const setBox = (k: number, item: number, n: number) => {
    cpu.setU16(ITEM_BOX + k * 4, item);
    cpu.setU16(ITEM_BOX + k * 4 + 2, n);
  };
  const printed = (re: RegExp) => prints.some((p) => re.test(p));

  return {
    ...g,
    prints,
    sounds,
    added,
    seen,
    opened,
    entries,
    cleared,
    wanted,
    storeRefused,
    hunts,
    slip,
    slips,
    setSlip,
    clearSlips,
    menu,
    draw,
    pad,
    press,
    setHall,
    setOnline,
    open,
    openBoard,
    loadQuest,
    quest,
    slain,
    captured,
    broken,
    clear,
    gameTask,
    frame,
    handGather,
    node,
    swing,
    box,
    setBox,
    printed,
  };
}
type Harness = ReturnType<typeof boot>;

/** Empties the slips and posts round `round`'s. */
function post(h: Harness, round: number) {
  h.clearSlips();
  h.cpu.setU32(ROUND, round);
  h.cpu.setU8(REROLLS, 1);
  h.draw();
  return h.slips();
}
/** The slips of `rounds` rounds. */
const postMany = (h: Harness, rounds: number) =>
  Array.from({ length: rounds }, (_, k) => post(h, Math.imul(k + 1, 0x2545f491) >>> 0)).flat();
const larges = <T extends { kind: number }>(all: T[]) =>
  all.filter((s) => s.kind === HUNT || s.kind === CAPTURE);

const GR_ONLY = [83, 84, 85, 86, 87];
const HR1_ONLY = [82];
const HR2_ONLY = [81, 41, 42, 53];
const HR_UP = [...HR1_ONLY, ...HR2_ONLY];
const NOT_GR = [77, 68, 27, 28, 31, 8, 26, 44, 64];
const LR1_LARGE = [77, 68, 27, 6];
const LR2_LARGE = [...LR1_LARGE, 28, 31, 8, 52, 48, 20, 15, 51, 21, 22, 67];
const ELDERS = [54, 59, 65, 64, 33];

/* ---- Quest progress (requests.c) ---- */

const hunt: Slip = { kind: HUNT, target: 11, rank: 2 };

test("a hunt counts a slay or a capture on a quest of its rank or above", () => {
  for (const [rank, how] of [
    [2, "slain"],
    [2, "captured"],
    [5, "slain"],
  ] as const) {
    const h = boot();
    h.setSlip(0, hunt);
    h.quest(rank);
    h[how](11, 1);
    h.clear();
    assert.equal(h.slip(0).progress, 1, `rank ${rank} ${how}`);
    assert.equal(h.slip(0).flags, DONE);
    assert.equal(h.cpu.u8(TOAST), 1);
  }
});

test("a monster driven off counts as one hunt, only once the quest it was needed for is cleared", () => {
  const TEOSTRA = 65;
  const REPEL = 0x18004;
  const kept = (
    flags: number,
    { needed = 1, slot = 0, kind = HUNT, rank = 5, slain = 0, id = TEOSTRA } = {},
  ) => {
    const h = boot();
    h.setSlip(0, { kind, target: TEOSTRA, goal: 3, rank: 3 });
    h.quest(rank);
    h.cpu.setU8(QFILE + 0x6a, needed);
    h.cpu.setU32(QFILE + 0x6c + slot * 8, flags);
    h.cpu.setU16(QFILE + 0x70 + slot * 8, id);
    h.slain(TEOSTRA, slain);
    h.clear();
    return h.slip(0).progress;
  };
  assert.equal(kept(REPEL), 1);
  assert.equal(kept(REPEL, { needed: 2, slot: 1 }), 1, "the second of two goals");
  assert.equal(kept(REPEL, { slain: 2 }), 2, "slain: no more than those");
  assert.equal(kept(REPEL, { needed: 3 }), 0, "either goal clears");
  assert.equal(kept(REPEL, { slot: 1 }), 0, "a goal not needed");
  assert.equal(kept(REPEL, { id: 54 }), 0, "another monster");
  assert.equal(kept(REPEL, { id: 0x7fff }), 0, "past the last species");
  assert.equal(kept(2), 0, "an item with its number");
  assert.equal(kept(0), 0, "no goal");
  assert.equal(kept(REPEL, { rank: 2 }), 0, "a lower rank");
  assert.equal(kept(REPEL, { kind: CAPTURE }), 0, "a capture request");
  assert.equal(kept(REPEL, { kind: SMALL }), 0, "a cull");
});

test("a hunt counts nothing on a lower rank, lent gear, no quest file or another monster", () => {
  const cases: [string, (h: Harness) => void][] = [
    ["low rank", (h) => h.quest(0)],
    ["lent gear", (h) => h.quest(2, 1)],
    ["no file", (h) => (h.quest(2), h.cpu.setU32(QUEST + 0x4c, 0))],
    ["another monster", (h) => (h.quest(2), h.slain(11, 0), h.slain(12, 1))],
  ];
  for (const [what, set] of cases) {
    const h = boot();
    h.setSlip(0, hunt);
    set(h);
    if (what !== "another monster") h.slain(11, 1);
    h.clear();
    assert.equal(h.slip(0).progress, 0, what);
    assert.equal(h.slip(0).flags, 0, what);
    assert.equal(h.cpu.u8(TOAST), 0, what);
  }
});

test("a G Rank slip needs G, and a Low Rank one takes any", () => {
  const h = boot();
  h.setSlip(0, { ...hunt, rank: 3 });
  h.setSlip(1, { ...hunt, target: 6, rank: 1 });
  h.quest(2);
  h.slain(11, 1);
  h.slain(6, 1);
  h.clear();
  assert.equal(h.slip(0).progress, 0);
  assert.equal(h.slip(1).progress, 1);
});

test("a capture request counts a capture and not a slay, and ranks as a hunt", () => {
  const h = boot();
  h.setSlip(0, { kind: CAPTURE, target: 6 });
  h.quest();
  h.slain(6, 1);
  h.clear();
  assert.equal(h.slip(0).progress, 0);
  h.quest();
  h.captured(6, 1);
  h.clear();
  assert.equal(h.slip(0).flags, DONE);

  h.setSlip(0, { kind: CAPTURE, target: 6, rank: 2 });
  h.quest();
  h.captured(6, 1);
  h.clear();
  assert.equal(h.slip(0).progress, 0);
});

test("a cull adds up over quests at rank or above, ignores captures and lower ranks, and stops at its goal", () => {
  const h = boot();
  h.setSlip(2, { kind: SMALL, target: 5, goal: 8, rank: 3 });
  h.quest(0); // Low Rank quest does not count for a G-Rank cull
  h.slain(5, 5);
  h.clear();
  assert.equal(h.slip(2).progress, 0);
  h.quest(5);
  h.slain(5, 3);
  h.captured(5, 4);
  h.clear();
  assert.equal(h.slip(2).progress, 3);
  assert.equal(h.slip(2).flags, 0);
  assert.equal(h.cpu.u8(TOAST), 0);
  h.quest(5);
  h.slain(5, 20);
  h.clear();
  assert.equal(h.slip(2).progress, 8);
  assert.equal(h.slip(2).flags, DONE);
  assert.equal(h.cpu.u8(TOAST), 1);
});

test("gathers and part breaks also require quests of the slip's rank or above", () => {
  const h = boot();
  h.setSlip(3, { kind: GATHER, target: gatherTarget(0, NODE_HAND), goal: 4, rank: 2 });
  h.setSlip(4, { kind: BREAK, goal: 2, rank: 3 });
  h.cpu.setU8(MAP, 2);
  h.quest(0);
  h.frame();
  h.menu(0, G.gather, 0);
  h.menu(0, G.gather, 0);
  h.broken(6, 0b11);
  h.clear();
  assert.equal(h.slip(3).progress, 0);
  assert.equal(h.slip(4).progress, 0);
  h.quest(2);
  h.frame();
  h.menu(0, G.gather, 0);
  h.menu(0, G.gather, 0);
  h.broken(6, 0b11);
  h.clear();
  assert.equal(h.slip(3).progress, 2);
  assert.equal(h.slip(4).progress, 0);
  h.quest(5);
  h.broken(6, 0b11);
  h.clear();
  assert.equal(h.slip(4).progress, 2);
  assert.equal(h.slip(4).flags, DONE);
});

test("a quest is counted once, and again only after departing anew", () => {
  const h = boot();
  h.setSlip(0, { kind: SMALL, target: 5, goal: 8 });
  h.quest();
  h.slain(5, 2);
  h.clear();
  h.clear();
  assert.equal(h.slip(0).progress, 2);
  h.loadQuest(0); // accepting in town resets nothing
  h.clear();
  assert.equal(h.slip(0).progress, 2);
  h.loadQuest(1);
  h.clear();
  assert.equal(h.slip(0).progress, 4);
});

test("done, claimed, empty, delivery and out-of-range slips gain nothing", () => {
  const h = boot();
  h.setSlip(0, { kind: SMALL, target: 5, goal: 8, flags: DONE });
  h.setSlip(1, { kind: SMALL, target: 5, goal: 8, flags: CLAIMED });
  h.setSlip(2, { kind: EMPTY, target: 5, goal: 8 });
  h.setSlip(3, { kind: DELIVER, target: 5, goal: 8 });
  h.setSlip(4, { kind: 7, target: 5, goal: 8 });
  h.quest();
  h.slain(5, 5);
  h.captured(5, 5);
  h.clear();
  assert.deepEqual(
    h.slips().map((s) => s.progress),
    [0, 0, 0, 0, 0],
  );
  h.setSlip(4, { kind: SMALL, target: 90, goal: 8 });
  h.quest();
  h.slain(90, 5);
  h.clear();
  assert.equal(h.slip(4).progress, 0);
});

test("part breaks count each break bit but not rocks' or emID 0's", () => {
  const h = boot();
  h.setSlip(4, { kind: BREAK, goal: 4 });
  h.quest();
  h.broken(0, 0xff);
  h.broken(0x1d, 0xff);
  h.broken(1, 0b101);
  h.clear();
  assert.equal(h.slip(4).progress, 2);
  assert.equal(h.slip(4).flags, 0);
  h.quest();
  h.broken(89, 0b111);
  h.clear();
  assert.equal(h.slip(4).progress, 4);
  assert.equal(h.slip(4).flags, DONE);
});

test("the completion notice count stops at 99", () => {
  const h = boot();
  h.cpu.setU8(TOAST, 99);
  h.setSlip(0, { kind: SMALL, target: 5, goal: 1 });
  h.quest();
  h.slain(5, 1);
  h.clear();
  assert.equal(h.cpu.u8(TOAST), 99);
});

/* Gathering. */

const AREA_MAPS = [
  [2, 16],
  [3, 17, 27],
  [4, 18, 28],
  [5, 19, 29],
  [6, 20, 26],
  [11, 21, 23],
  [30, 31],
];

test("hand gathers count on every map of the slip's area, day and night", () => {
  const h = boot();
  for (const [area, maps] of AREA_MAPS.entries()) {
    for (const map of maps) {
      h.setSlip(3, { kind: GATHER, target: gatherTarget(area, NODE_HAND), goal: 10 });
      h.quest();
      h.frame();
      h.handGather();
      h.handGather();
      h.cpu.setU8(MAP, map);
      h.clear();
      assert.equal(h.slip(3).progress, 2, `area ${area}, map ${map}`);
    }
  }
});

test("gathers on another area's map, or one with none, count nothing", () => {
  const h = boot();
  for (const map of [3, 0, 1, 7, 99]) {
    h.setSlip(3, { kind: GATHER, target: gatherTarget(0, NODE_HAND), goal: 10 });
    h.quest();
    h.frame();
    h.handGather();
    h.cpu.setU8(MAP, map);
    h.clear();
    assert.equal(h.slip(3).progress, 0, `map ${map}`);
  }
});

test("a hand gather isn't counted before a quest frame, out of game_task or on lent gear", () => {
  const cases: [string, (h: Harness) => void][] = [
    ["no frame", () => {}],
    ["not game_task", (h) => (h.frame(), h.gameTask(false))],
    ["lent", (h) => (h.frame(), h.cpu.setU32(QFILE + 0x7c, 1))],
    ["town since", (h) => (h.frame(), h.gameTask(false), h.pad(), h.gameTask(true))],
  ];
  for (const [what, set] of cases) {
    const h = boot();
    h.setSlip(3, { kind: GATHER, target: gatherTarget(0, NODE_HAND), goal: 10 });
    h.cpu.setU8(MAP, 2);
    h.quest();
    set(h);
    h.handGather();
    h.cpu.setU32(QFILE + 0x7c, 0);
    h.clear();
    assert.equal(h.slip(3).progress, 0, what);
  }
});

test("departing forgets the last quest's gathers", () => {
  const h = boot();
  h.setSlip(3, { kind: GATHER, target: gatherTarget(0, NODE_HAND), goal: 10 });
  h.cpu.setU8(MAP, 2);
  h.quest();
  h.frame();
  h.handGather();
  h.quest();
  h.clear();
  assert.equal(h.slip(3).progress, 0);
});

test("mining and bug netting count what leaves their points, each only for its own kind", () => {
  for (const [kind, action] of [
    [NODE_MINE, 0x51],
    [NODE_BUG, 0x52],
  ] as const) {
    const h = boot();
    h.setSlip(0, { kind: GATHER, target: gatherTarget(1, kind), goal: 10 });
    const other = kind === NODE_MINE ? NODE_BUG : NODE_MINE;
    h.setSlip(1, { kind: GATHER, target: gatherTarget(1, other), goal: 10 });
    h.setSlip(2, { kind: GATHER, target: gatherTarget(1, NODE_HAND), goal: 10 });
    h.cpu.setU8(MAP, 3);
    h.quest();
    h.node(0, kind, 5);
    h.node(1, NODE_HAND, 5);
    h.swing(action);
    h.frame(); // the list is first seen: nothing to compare with
    h.node(0, kind, 3);
    h.node(1, NODE_HAND, 2);
    h.frame();
    h.clear();
    assert.deepEqual(
      h
        .slips()
        .slice(0, 3)
        .map((s) => s.progress),
      [2, 0, 0],
      `kind ${kind}`,
    );
  }
});

test("a point's count falling without a swing, or with a weapon out, counts nothing", () => {
  for (const [group, action] of [
    [0, 0],
    [1, 0x51],
  ] as const) {
    const h = boot();
    h.setSlip(0, { kind: GATHER, target: gatherTarget(1, NODE_MINE), goal: 10 });
    h.cpu.setU8(MAP, 3);
    h.quest();
    h.node(0, NODE_MINE, 5);
    h.frame();
    h.cpu.setU8(HUNTER + 0x298, group);
    h.cpu.setU8(HUNTER + 0x299, action);
    h.node(0, NODE_MINE, 3);
    h.frame();
    h.clear();
    assert.equal(h.slip(0).progress, 0);
  }
});

test("paused frames and a bad hunter pointer are skipped", () => {
  for (const what of ["paused", "hunter"]) {
    const h = boot();
    h.setSlip(0, { kind: GATHER, target: gatherTarget(1, NODE_MINE), goal: 10 });
    h.cpu.setU8(MAP, 3);
    h.quest();
    h.node(0, NODE_MINE, 5);
    h.swing(0x51);
    h.frame();
    h.node(0, NODE_MINE, 3);
    if (what === "paused") {
      h.cpu.setU8(PAUSE, 1);
      h.frame();
    } else {
      h.gameTask(true);
      h.cpu.setU32(HUD + 0x530, 0);
      h.hook(0, HUD);
    }
    h.clear();
    assert.equal(h.slip(0).progress, 0, what);
  }
});

/* ---- The round ---- */

for (const [name, turn] of [
  ["the village's roll", (h: Harness) => void h.menu(0, G.roll, 0)],
  ["resting", (h: Harness) => void h.cpu.call(h.symbol("rf_requests_rested"), [])],
] as const) {
  test(`${name} turns the round: claimed go, done and started stay, untouched age out`, () => {
    const h = boot();
    h.cpu.setU32(ROUND, 7);
    h.cpu.setU8(REROLLS, 0);
    h.setSlip(0, { kind: HUNT, flags: CLAIMED });
    h.setSlip(1, { kind: HUNT, flags: DONE, age: 2 });
    h.setSlip(2, { kind: SMALL, goal: 8, progress: 1, age: 2 });
    h.setSlip(3, { kind: HUNT });
    h.setSlip(4, { kind: HUNT, age: 2 });
    turn(h);
    assert.equal(h.cpu.u32(ROUND), 8);
    assert.equal(h.cpu.u8(REROLLS), 1);
    assert.deepEqual(
      h.slips().map((s) => [s.kind, s.age]),
      [
        [EMPTY, 0],
        [HUNT, 2],
        [SMALL, 2],
        [HUNT, 1],
        [EMPTY, 3],
      ],
    );
    turn(h);
    turn(h);
    assert.equal(h.slip(3).kind, EMPTY, "the third round clears it");
    assert.equal(h.slip(1).kind, HUNT);
    assert.equal(h.slip(2).kind, SMALL);
  });
}

test("the round skips 0 as it wraps", () => {
  const h = boot();
  h.cpu.setU32(ROUND, 0xffffffff);
  h.menu(0, G.roll, 0);
  assert.equal(h.cpu.u32(ROUND), 1);
});

test("the resident hook leaves the game's gather and roll calls to run", () => {
  const h = boot();
  for (const game of [G.gather, G.roll]) assert.equal(h.menu(0, game, 0).handled, 0);
});

/* ---- Posting ---- */

test("the first post seeds a round from the zenny and fills all five slots", () => {
  const h = boot();
  h.cpu.setU32(ZENNY, 1234);
  h.draw();
  assert.notEqual(h.cpu.u32(ROUND), 0);
  assert.equal(h.cpu.u8(REROLLS), 1);
  const s = h.slips();
  assert.ok([HUNT, CAPTURE].includes(s[0]!.kind) && [HUNT, CAPTURE].includes(s[1]!.kind));
  assert.deepEqual(
    s.slice(2).map((x) => x.kind),
    [SMALL, GATHER, BREAK],
  );
  assert.notEqual(s[0]!.target, s[1]!.target);
});

test("a round posts the same slips again", () => {
  const h = boot();
  assert.deepEqual(post(h, 99), post(h, 99));
  assert.notDeepEqual(post(h, 99), post(h, 100));
});

test("a fresh hunter gets LR1 only, with early monsters, areas, no captures and effort-banded crates", () => {
  const all = postMany(boot(), 150);
  assert.ok(all.every((s) => s.rank === 1));
  assert.ok(all.every((s) => s.kind !== CAPTURE));
  assert.ok(larges(all).every((s) => LR1_LARGE.includes(s.target)));
  assert.ok(
    all
      .filter((s) => s.kind === SMALL)
      .every((s) => ![30, 66, 73, 63, 62, 61, 57, 34].includes(s.target)),
  );
  assert.ok(
    all.filter((s) => s.kind === GATHER).every((s) => ![1, 2, 3, 6].includes(s.target >> 4)),
  );
  assert.ok(all.filter((s) => s.kind === BREAK).every((s) => s.goal === 2));
  // Hunt crates: client * 12 + ctier(0) * 3 + 0..2; Field crates: 66 + client * 8 + ctier(0) * 2 + 0..1.
  assert.ok(larges(all).every((s) => s.reward < 60 && s.reward % 12 < 3));
  assert.ok(
    all
      .filter((s) => s.kind === SMALL || s.kind === GATHER || s.kind === BREAK)
      .every((s) => s.reward >= 66 && s.reward < 106 && (s.reward - 66) % 8 < 2),
  );
});

for (const quest of [10104, 1104]) {
  test(`urgent ${quest} opens LR2 (mid Low Rank), still without Tigrex or Elders`, () => {
    const h = boot();
    h.cleared.add(quest);
    const all = postMany(h, 150);
    assert.ok(all.every((s) => s.rank === 1));
    assert.ok(larges(all).some((s) => s.kind === CAPTURE));
    assert.ok(larges(all).every((s) => LR2_LARGE.includes(s.target)));
    assert.ok(larges(all).every((s) => !ELDERS.includes(s.target)));
  });
}

for (const quest of [10302, 1201]) {
  test(`urgent ${quest} opens LR3 (late Low Rank); Elders wait for 5,000 Guild Points and max one per board`, () => {
    const h = boot();
    h.cleared.add(quest);
    const noGp = postMany(h, 150);
    assert.ok(noGp.every((s) => s.rank === 1));
    assert.ok(larges(noGp).some((s) => s.target === 75));
    assert.ok(larges(noGp).every((s) => !ELDERS.includes(s.target)));
    assert.ok(larges(noGp).every((s) => ![...HR_UP, ...GR_ONLY].includes(s.target)));
    // With 5,000 Guild Points, Elders can appear (never captured, Elder crate 60..61, at most 1 per board).
    h.cpu.setU32(GUILD_POINTS, 5000);
    let sawElder = false;
    for (let k = 1; k <= 200; k++) {
      const board = post(h, k);
      const elders = larges(board).filter((s) => ELDERS.includes(s.target));
      assert.ok(elders.length <= 1, `two elders on board ${k}`);
      for (const e of elders) {
        sawElder = true;
        assert.equal(e.kind, HUNT);
        assert.equal(e.client, GUILD);
        assert.ok(e.reward === 60 || e.reward === 61, `elder crate ${e.reward}`);
      }
    }
    assert.ok(sawElder, "expected at least one Elder sighting with 5,000 GP");
  });
}

for (const quest of [1218, 10501, 10509]) {
  test(`urgent ${quest} opens HR1 (Hypnocatrice, not HR2 apexes or G)`, () => {
    const h = boot();
    h.cleared.add(quest);
    const all = postMany(h, 150);
    assert.ok(all.every((s) => s.rank === 2));
    assert.ok(larges(all).some((s) => HR1_ONLY.includes(s.target)));
    assert.ok(larges(all).every((s) => ![...HR2_ONLY, ...GR_ONLY].includes(s.target)));
    assert.ok(all.filter((s) => s.kind === BREAK).every((s) => s.goal === 3));
  });
}

for (const quest of [11005, 2120, 2201]) {
  test(`urgent ${quest} opens HR2 (Nargacuga, Rajang, metal Raths, not G)`, () => {
    const h = boot();
    h.cleared.add(quest);
    const all = postMany(h, 150);
    assert.ok(all.every((s) => s.rank === 2));
    assert.ok(larges(all).some((s) => HR2_ONLY.includes(s.target)));
    assert.ok(larges(all).every((s) => !GR_ONLY.includes(s.target)));
  });
}

for (const quest of [3009, 3103, 3228]) {
  test(`urgent ${quest} opens G Rank`, () => {
    const h = boot();
    h.cleared.add(quest);
    const all = postMany(h, 100);
    assert.ok(all.every((s) => s.rank === 3));
    assert.ok(larges(all).some((s) => GR_ONLY.includes(s.target)));
    assert.ok(larges(all).every((s) => !NOT_GR.includes(s.target)));
  });
}

test("the first two slips are of different monsters, families and clients", () => {
  const h = boot();
  for (let k = 1; k < 100; k++) {
    const [a, b] = post(h, k);
    assert.notEqual(a!.target, b!.target);
    assert.notEqual(a!.client, b!.client);
  }
});

const share = (h: Harness, rounds: number, em: number) =>
  larges(postMany(h, rounds)).filter((s) => s.target === em).length;

test("a monster hunted often and lately is posted far less than one that isn't", () => {
  const h = boot({ recent: true });
  h.cpu.setU16(SLAIN + 77 * 2, 60);
  h.cpu.setU16(CAPTURED + 77 * 2, 40);
  h.hunts.push([77]);
  const all = larges(postMany(h, 300));
  const hunted = all.filter((s) => s.target === 77);
  const fresh = all.filter((s) => s.target === 68);
  assert.ok(
    fresh.length > 30 && fresh.length > hunted.length * 8,
    `${fresh.length} ${hunted.length}`,
  );
  assert.ok(fresh.every((s) => s.flags & UNDERHUNTED));
  assert.ok(hunted.every((s) => !(s.flags & UNDERHUNTED)));
});

test("a hunt in the last five weighs less than one five further back", () => {
  const counts = [0, 5].map((back) => {
    const h = boot({ recent: true });
    for (let k = 0; k < back; k++) h.hunts.push([11]);
    h.hunts.push([77]);
    return share(h, 500, 77);
  });
  const h = boot({ recent: true });
  for (let k = 0; k < 10; k++) h.hunts.push([11]);
  h.hunts.push([77]); // past the last ten: forgotten
  assert.ok(counts[0]! < counts[1]!, `${counts}`);
  assert.ok(counts[1]! < share(h, 500, 77));
});

test("a monster left unbeaten in the last hunt is posted as often as one never met", () => {
  const posted = [[], [-77], [77]].map((hunt) => {
    const h = boot({ recent: true });
    h.hunts.push(hunt);
    return share(h, 300, 77);
  });
  assert.equal(posted[1], posted[0]);
  assert.ok(posted[2]! < posted[0]!, `${posted}`);
});

test("without Hunt Statistics only the kill count marks a monster under-hunted", () => {
  const h = boot();
  h.cpu.setU16(SLAIN + 77 * 2, 3);
  h.cpu.setU16(SLAIN + 68 * 2, 2);
  const all = larges(postMany(h, 200));
  assert.ok(all.filter((s) => s.target === 77).every((s) => !(s.flags & UNDERHUNTED)));
  assert.ok(all.filter((s) => s.target === 68).every((s) => s.flags & UNDERHUNTED));
});

test("a box surplus of 12 brings a barter delivery of 5 items of the hunter's rank", () => {
  const h = boot();
  h.setBox(0, 520, 11);
  assert.equal(post(h, 1)[4]!.kind, BREAK);
  h.setBox(1, 520, 1);
  h.setBox(2, 521, 50); // a High Rank drop: not for a fresh hunter
  for (let k = 1; k < 20; k++) {
    const s = post(h, k)[4]!;
    assert.deepEqual([s.kind, s.target, s.goal, s.rank], [DELIVER, 520, 5, 1]);
    assert.ok(s.client === FARM || s.client === BLACKSMITH);
    assert.ok(s.reward >= 106 && s.reward < 118, `barter crate ${s.reward}`);
  }
  h.cleared.add(1218);
  const targets = new Set(Array.from({ length: 60 }, (_, k) => post(h, k + 1)[4]!.target));
  assert.deepEqual([...targets].sort(), [520, 521]);
});

test("a wishlisted crate is posted about twice as often, and marked", () => {
  const h = boot({ wishlist: true });
  h.cleared.add(10104); // LR2 has Blacksmith large monsters (Daimyo Hermitaur, Basarios, Shogun)
  const tally = () => {
    // Blacksmith's Early LR Hunt crates are 0 to 2.
    const all = larges(postMany(h, 400)).filter((s) => s.reward < 3);
    return { all, first: all.filter((s) => s.reward === 0).length / all.length };
  };
  const before = tally();
  assert.ok(before.all.length > 40, `too few Blacksmith hunt slips: ${before.all.length}`);
  assert.ok(before.first < 0.45, `${before.first}`);
  assert.ok(before.all.every((s) => !(s.flags & WISHLIST)));
  h.wanted.add(202); // crate 0's alone
  const after = tally();
  assert.ok(
    after.first > before.first + 0.1 && after.first < 0.65,
    `${before.first} -> ${after.first}`,
  );
  assert.ok(after.all.every((s) => !!(s.flags & WISHLIST) === (s.reward === 0)));
});

/* ---- Claiming ---- */

/* Crate 0: items 202, 203, 223 ×6, 5, 1 and 700z. */
const CRATE0 = [
  [202, 6],
  [203, 5],
  [223, 1],
];
const done: Slip = { kind: HUNT, flags: DONE, target: 6, progress: 1 };

test("claiming a done slip pays its crate and zenny and counts it", () => {
  const h = boot();
  h.cpu.setU32(ZENNY, 100);
  h.setSlip(3, done);
  h.openBoard();
  h.sounds.length = 0;
  h.press(BUTTON.cross);
  assert.deepEqual(h.added, CRATE0);
  assert.deepEqual(h.seen, [202, 203, 223]);
  assert.equal(h.cpu.u32(ZENNY), 800);
  assert.equal(h.cpu.u16(FULFILLED), 1);
  assert.equal(h.cpu.u16(BY_KIND + (HUNT - 1) * 2), 1);
  assert.equal(h.slip(3).flags, DONE | CLAIMED);
  assert.deepEqual(h.sounds, [SOUND_CHOOSE]);
  assert.ok(h.printed(/Request fulfilled!/));
  // The payout window closes, and the slip can't pay twice.
  h.press(BUTTON.cross);
  h.press(BUTTON.cross);
  assert.equal(h.added.length, 3);
  assert.ok(h.printed(/CLAIMED/));
});

test("the payout window closes on back too, leaving the board open", () => {
  const h = boot();
  h.setSlip(0, done);
  h.openBoard();
  h.press(BUTTON.cross);
  h.press(BUTTON.circle);
  assert.ok(h.printed(/REWARD/));
  assert.ok(!h.printed(/Request fulfilled!/));
});

test("zenny stops at 9,999,999 and the counts at 65,535", () => {
  const h = boot();
  h.cpu.setU32(ZENNY, 9999900);
  h.cpu.setU16(FULFILLED, 0xffff);
  h.cpu.setU16(BY_KIND, 0xffff);
  h.setSlip(0, done);
  h.openBoard();
  h.press(BUTTON.cross);
  assert.equal(h.cpu.u32(ZENNY), 9999999);
  assert.equal(h.cpu.u16(FULFILLED), 0xffff);
  assert.equal(h.cpu.u16(BY_KIND), 0xffff);
});

/** Every slot taken by other items. */
const fillBox = (h: Harness) => {
  for (let k = 0; k < BOX_SLOTS; k++) h.setBox(k, 1, 1);
};

for (const [what, set] of [
  ["a full box", fillBox],
  ["one free slot for three items", (h: Harness) => (fillBox(h), h.setBox(500, 0, 0))],
  [
    "stacks with too little room",
    (h: Harness) => (fillBox(h), h.setBox(0, 202, 94), h.setBox(1, 203, 1), h.setBox(2, 223, 1)),
  ],
  ["an item the box can't take", (h: Harness) => void h.storeRefused.add(223)],
] as const) {
  test(`claiming refuses ${what}, paying nothing`, () => {
    const h = boot();
    set(h);
    h.cpu.setU32(ZENNY, 100);
    h.setSlip(0, done);
    h.openBoard();
    h.sounds.length = 0;
    h.press(BUTTON.cross);
    assert.deepEqual(h.sounds, [SOUND_REFUSED]);
    assert.ok(h.printed(/Not enough room/));
    assert.deepEqual([h.added.length, h.seen.length, h.cpu.u32(ZENNY)], [0, 0, 100]);
    assert.equal(h.slip(0).flags, DONE);
    assert.equal(h.cpu.u16(FULFILLED), 0);
  });
}

test("the refusal line goes after 90 frames or on moving", () => {
  const h = boot();
  fillBox(h);
  h.setSlip(0, done);
  h.openBoard();
  h.press(BUTTON.cross);
  h.press(BUTTON.down);
  h.press(BUTTON.up);
  assert.ok(!h.printed(/Not enough room/));
  h.press(BUTTON.cross);
  for (let k = 0; k < 100; k++) h.draw();
  h.prints.length = 0;
  h.draw();
  assert.ok(!h.printed(/Not enough room/));
  assert.ok(h.printed(/Claim Reward/));
});

test("claiming fits a crate into its stacks with no free slot", () => {
  const h = boot();
  fillBox(h);
  h.setBox(0, 202, 91);
  h.setBox(1, 203, 93);
  h.setBox(2, 223, 97);
  h.setSlip(0, done);
  h.openBoard();
  h.press(BUTTON.cross);
  assert.deepEqual(h.added, CRATE0);
});

/* ---- Delivering ---- */

const delivery: Slip = { kind: DELIVER, target: 520, goal: 3, rank: 1 };

test("a delivery takes exactly its count across stacks, then pays", () => {
  const h = boot();
  h.setSlip(0, delivery);
  h.setBox(0, 520, 2);
  h.setBox(1, 7, 4);
  h.setBox(2, 520, 5);
  h.openBoard();
  assert.ok(h.printed(/Deliver from Box/));
  h.press(BUTTON.cross);
  assert.ok(h.printed(/Deliver from Item Box\?/));
  assert.equal(h.added.length, 0, "asked first");
  h.press(BUTTON.cross);
  assert.equal(h.added.length, 0, "on No: pressed twice, nothing goes");
  assert.ok(h.printed(/Deliver from Box/));
  h.press(BUTTON.cross);
  h.press(BUTTON.left);
  h.press(BUTTON.cross);
  assert.deepEqual(
    [h.box(0), h.box(1), h.box(2)],
    [
      [0, 0],
      [7, 4],
      [520, 4],
    ],
  );
  assert.deepEqual(h.added, CRATE0);
  assert.equal(h.cpu.u32(ZENNY), 700);
  assert.equal(h.cpu.u16(BY_KIND + (DELIVER - 1) * 2), 1);
  assert.equal(h.slip(0).flags, DONE | CLAIMED);
  assert.equal(h.slip(0).progress, 3);
});

test("saying no, or the box running short, delivers nothing", () => {
  const h = boot();
  h.setSlip(0, delivery);
  h.setBox(0, 520, 3);
  h.openBoard();
  h.press(BUTTON.cross);
  h.press(BUTTON.circle);
  assert.ok(h.printed(/Deliver from Box/));
  h.press(BUTTON.cross);
  h.setBox(0, 520, 2);
  h.press(BUTTON.left);
  h.press(BUTTON.cross);
  assert.deepEqual(h.box(0), [520, 2]);
  assert.equal(h.added.length, 0);
  assert.equal(h.slip(0).flags, 0);
});

test("a delivery the box is short for can't be started", () => {
  const h = boot();
  h.setSlip(0, delivery);
  h.setBox(0, 520, 2);
  h.openBoard();
  assert.ok(h.printed(/In progress/));
  h.sounds.length = 0;
  h.press(BUTTON.cross);
  assert.deepEqual(h.sounds, []);
  assert.ok(!h.printed(/Deliver from Item Box/));
});

test("a delivery whose crate fits only after taking the delivered stack succeeds on a full box", () => {
  const h = boot();
  fillBox(h);
  // Crate 109 (Blacksmith HR barter #2): single item 206 (Carbalite Ore) x2, 850z.
  h.setSlip(0, { ...delivery, reward: 109 });
  h.setBox(0, 520, 3); // exact stack: taking 3 frees slot 0 for the crate
  h.openBoard();
  h.press(BUTTON.cross);
  h.press(BUTTON.left);
  h.press(BUTTON.cross);
  assert.deepEqual(h.box(0), [0, 0]);
  assert.deepEqual(h.added, [[206, 2]]);
  assert.equal(h.slip(0).flags, DONE | CLAIMED);
});

test("a delivery whose crate won't fit keeps the items", () => {
  const h = boot();
  fillBox(h);
  h.setSlip(0, delivery);
  h.setBox(0, 520, 9);
  h.openBoard();
  h.press(BUTTON.cross);
  h.press(BUTTON.left);
  h.press(BUTTON.cross);
  assert.deepEqual(h.box(0), [520, 9]);
  assert.equal(h.added.length, 0);
  assert.equal(h.slip(0).flags, 0);
  assert.ok(h.printed(/Not enough room/));
});

test("a claimed delivery can't be made again, and a bad crate number pays crate 0", () => {
  const h = boot();
  h.setSlip(0, { ...delivery, flags: DONE | CLAIMED, progress: 3 });
  h.setSlip(1, { ...done, reward: 999 });
  h.setBox(0, 520, 9);
  h.openBoard();
  h.press(BUTTON.cross); // the cursor is on the done slip
  assert.deepEqual(h.added, CRATE0);
  h.press(BUTTON.cross);
  h.press(BUTTON.left);
  h.press(BUTTON.cross);
  assert.ok(!h.printed(/Deliver from Item Box|Deliver from Box/));
  assert.deepEqual(h.box(0), [520, 9]);
});

/* ---- Refreshing ---- */

test("square refreshes only untouched slips, once a round", () => {
  const h = boot();
  h.cpu.setU32(ROUND, 5);
  h.cpu.setU8(REROLLS, 1);
  h.setSlip(0, { kind: HUNT, target: 77, flags: DONE });
  h.setSlip(1, { kind: HUNT, target: 68, flags: DONE | CLAIMED });
  h.setSlip(2, { kind: SMALL, target: 5, goal: 8, progress: 2 });
  h.setSlip(3, { kind: GATHER, target: gatherTarget(0, NODE_HAND), goal: 10 });
  h.setSlip(4, { kind: BREAK, goal: 2 });
  h.openBoard();
  const before = h.slips();
  h.press(BUTTON.square);
  assert.ok(h.printed(/Post fresh requests\?/));
  h.press(BUTTON.circle);
  assert.equal(h.cpu.u8(REROLLS), 1);
  h.press(BUTTON.square);
  h.press(BUTTON.cross);
  const after = h.slips();
  assert.equal(h.cpu.u8(REROLLS), 0);
  assert.deepEqual(after.slice(0, 3), before.slice(0, 3));
  assert.equal(after[3]!.kind, GATHER);
  assert.notEqual(after[3]!.target, before[3]!.target, "not the same again");
  assert.equal(after[4]!.kind, BREAK);
  h.sounds.length = 0;
  h.press(BUTTON.square);
  assert.deepEqual(h.sounds, [SOUND_REFUSED]);
  assert.ok(!h.printed(/Post fresh/));
});

test("square is refused with nothing to refresh", () => {
  const h = boot();
  h.cpu.setU32(ROUND, 5);
  h.cpu.setU8(REROLLS, 1);
  for (let k = 0; k < 5; k++) h.setSlip(k, { kind: HUNT, flags: DONE | CLAIMED });
  h.openBoard();
  h.sounds.length = 0;
  h.press(BUTTON.square);
  assert.deepEqual(h.sounds, [SOUND_REFUSED]);
  assert.equal(h.cpu.u8(REROLLS), 1);
});

test("a refresh never posts a slot's monster, cull or delivery again", () => {
  const h = boot();
  h.setBox(0, 520, 20);
  h.draw();
  for (let round = 1; round <= 40; round++) {
    const before = post(h, round);
    assert.equal(before[4]!.target, 520);
    h.openBoard();
    h.press(BUTTON.square);
    h.press(BUTTON.cross);
    const after = h.slips();
    for (let k = 0; k < 4; k++)
      assert.notEqual(after[k]!.target, before[k]!.target, `${round}/${k}`);
    assert.equal(after[4]!.kind, BREAK, "520 was the only surplus");
    h.press(BUTTON.circle);
  }
});

/* ---- The board's window ---- */

test("offline in the Hall the board opens in place of the game's", () => {
  const h = boot();
  h.setHall();
  h.draw();
  const r = h.open();
  assert.deepEqual(r, { handled: 1, result: 0 });
  assert.equal(h.cpu.u8(TOWN + 8), 0);
  assert.equal(h.cpu.u8(PAD + 0x17), 1);
  h.prints.length = 0;
  h.draw();
  assert.ok(h.printed(/REWARD/));
  assert.ok(!h.printed(/Join Posted Quest/));
  assert.equal(h.opened.length, 0);
});

test("offline away from the Hall nothing opens, the game's board included", () => {
  const h = boot();
  h.setHall(AREA_POKKE);
  h.draw();
  assert.equal(h.open().handled, 1);
  assert.equal(h.cpu.u8(TOWN + 8), 0);
  h.draw();
  assert.ok(!h.printed(/REWARD/));
  assert.equal(h.cpu.u8(PAD + 0x17), 0);
});

test("online away from the Hall, or with no town object, the game's own runs", () => {
  const h = boot();
  h.setHall(AREA_POKKE);
  h.setOnline(true);
  assert.equal(h.open().handled, 0);
  assert.equal(h.cpu.u8(TOWN + 8), 1);
  h.setHall();
  h.setOnline(false);
  assert.equal(h.open(0).handled, 0);
});

test("a second open while the board shows is swallowed", () => {
  const h = boot();
  h.openBoard();
  h.sounds.length = 0;
  assert.equal(h.open().handled, 1);
  assert.deepEqual(h.sounds, []);
});

test("the board keeps the buttons, and closing returns them once they're up", () => {
  const h = boot();
  h.openBoard();
  h.cpu.setU32(TOWN, 1);
  assert.equal(h.pad(BUTTON.circle) & 0xffff, 0);
  h.draw();
  assert.equal(h.cpu.u32(TOWN), 0);
  assert.equal(h.pad(BUTTON.circle) & 0xffff, 0, "still held");
  h.draw();
  h.pad(0);
  h.draw();
  assert.equal(h.cpu.u8(PAD + 0x17), 0);
  assert.equal(h.pad(BUTTON.circle), BUTTON.circle);
  assert.ok(h.sounds.includes(SOUND_BACK));
});

test("the cursor starts on a done slip and wraps both ways", () => {
  const h = boot();
  for (let k = 0; k < 5; k++) h.setSlip(k, { kind: HUNT, target: 70 + k });
  h.openBoard();
  const shown = () => h.prints.find((p) => /^Hunt: /.test(p));
  assert.equal(shown(), "Hunt: Em70 (0/1)");
  h.sounds.length = 0;
  h.press(BUTTON.up);
  assert.equal(shown(), "Hunt: Em74 (0/1)");
  h.press(BUTTON.down);
  assert.equal(shown(), "Hunt: Em70 (0/1)");
  assert.deepEqual(h.sounds, [SOUND_MOVE, SOUND_MOVE]);
});

test("every kind of slip draws its details", () => {
  const h = boot();
  h.setSlip(0, { kind: CAPTURE, target: 6, rank: 3, flags: UNDERHUNTED });
  h.setSlip(1, { kind: SMALL, target: 5, goal: 8, rank: 2 });
  h.setSlip(2, { kind: GATHER, target: gatherTarget(1, NODE_MINE), goal: 6 });
  h.setSlip(3, delivery);
  h.setSlip(4, { kind: BREAK, goal: 2, client: GUILD });
  h.openBoard();
  const steps: [number, number | null, RegExp[]][] = [
    [0, null, [/^Capture: Em6 \(0\/1\)/, /^G Rank$/, /Population rising/]],
    [1, BUTTON.right, [/^Cull: Em5 \(0\/8\)/, /^High Rank$/]],
    [3, BUTTON.down, [/^Deliver: Item520 x3/, /Box: 0/]],
    [2, BUTTON.left, [/Mine Desert \(0\/6\)/, /^Low Rank$/]],
    [4, BUTTON.down, [/Break parts \(0\/2\)/, /study: horns/]],
  ];
  for (const [k, btn, res] of steps) {
    if (btn != null) h.press(btn);
    for (const re of res) assert.ok(h.printed(re), `slot ${k}: ${re}`);
  }
});

test("elder dragons and rare apexes never show Population rising", () => {
  const h = boot();
  h.setSlip(0, { kind: HUNT, target: 33, rank: 3, client: GUILD, flags: UNDERHUNTED }); // Kirin
  h.setSlip(1, { kind: HUNT, target: 53, rank: 3, client: GUILD, flags: UNDERHUNTED }); // Rajang
  h.openBoard();
  assert.ok(h.printed(/Elder Sighting/));
  assert.ok(!h.printed(/Elder sighting/));
  assert.ok(!h.printed(/Population rising/));
  h.press(BUTTON.right);
  assert.ok(h.printed(/Unchecked threat/));
  assert.ok(!h.printed(/Population rising/));
});

test("the board closes if the town stops drawing", () => {
  const h = boot();
  h.openBoard();
  for (let k = 0; k < 4; k++) h.pad(0);
  assert.equal(h.cpu.u8(PAD + 0x17), 0);
  h.prints.length = 0;
  h.draw();
  assert.ok(!h.printed(/REWARD/));
});

/* Online: the chooser. */

function chooser(
  net: { posted?: number; members?: number; padPosted?: number; padMembers?: number } = {},
) {
  const h = boot();
  h.setOnline(true);
  h.cpu.setU8(NET_MGR + 0x12d6, net.posted ?? 0);
  h.cpu.setU8(NET_MGR + 0x12d7, net.padPosted ?? 0);
  h.cpu.setU8(NET_MGR + 0x12d8, (net.members ?? 0) & 0xff);
  h.cpu.setU8(NET_MGR + 0x12d9, net.padMembers ?? 0);
  h.openBoard();
  return h;
}
test("online in the Hall a chooser asks, starting on the board with no quest posted", () => {
  const h = chooser({ padPosted: 0xff, padMembers: 0xff, members: -1 });
  assert.ok(h.printed(/Join Posted Quest/) && h.printed(/Request Board/));
  assert.ok(!h.printed(/REWARD/));
  h.press(BUTTON.cross);
  assert.ok(h.printed(/REWARD/));
  assert.equal(h.opened.length, 0);
});

for (const net of [{ posted: 1 }, { members: 2 }]) {
  test(`with ${Object.keys(net)[0]} in the hall the chooser starts on Join, which opens the game's`, () => {
    const h = chooser(net);
    h.pad(BUTTON.cross);
    h.draw();
    h.draw();
    assert.equal(h.opened.length, 0, "not while the button's down");
    h.pad(0);
    h.draw();
    assert.deepEqual(h.opened, [TOWN]);
    assert.equal(h.cpu.u8(TOWN + 8), 1);
    h.draw();
    assert.equal(h.opened.length, 1);
  });
}

test("the chooser moves between its rows, and back closes it", () => {
  const h = chooser();
  h.press(BUTTON.up);
  h.press(BUTTON.down);
  h.press(BUTTON.down);
  h.press(BUTTON.cross);
  h.pad(0);
  h.draw();
  assert.deepEqual(h.opened, [TOWN], "Join");

  const b = chooser();
  b.press(BUTTON.circle);
  assert.ok(!b.printed(/Join Posted Quest/));
  assert.equal(b.cpu.u8(PAD + 0x17), 0);
  assert.equal(b.opened.length, 0);
});

test("no hunter or players table counts as away from the Hall", () => {
  const h = boot();
  h.setHall();
  h.draw();
  h.cpu.setU32(PLAYERS_GLOBAL, 0);
  assert.equal(h.open().handled, 1);
  assert.equal(h.cpu.u8(PAD + 0x17), 0);
  h.setOnline(true);
  assert.equal(h.open().handled, 0);
});

test("no net state counts as offline, and no net manager as no quest posted", () => {
  const h = boot();
  h.setOnline(true);
  h.cpu.setU32(NET_STATE_GLOBAL, 0);
  h.openBoard();
  assert.ok(h.printed(/REWARD/));

  const b = boot();
  b.setOnline(true);
  b.cpu.setU32(NET_MGR_GLOBAL, 0);
  b.openBoard();
  b.press(BUTTON.cross);
  assert.ok(b.printed(/REWARD/));
});

test("a Join waiting on the buttons, or the chooser, is dropped if the town stops drawing", () => {
  const h = chooser({ posted: 1 });
  h.pad(BUTTON.cross);
  h.draw();
  for (let k = 0; k < 4; k++) h.pad(0);
  h.draw();
  assert.equal(h.opened.length, 0);

  const b = chooser();
  for (let k = 0; k < 4; k++) b.pad(0);
  b.prints.length = 0;
  b.draw();
  assert.ok(!b.printed(/Join Posted Quest/));
  assert.equal(b.cpu.u8(PAD + 0x17), 0);
});

/* The Hall's badge. */

test("the Hall shows how many rewards wait, not the village or over menus", () => {
  const h = boot();
  h.setSlip(0, done);
  h.setSlip(1, done);
  h.setSlip(2, { ...done, flags: DONE | CLAIMED });
  const badge = () => {
    h.prints.length = 0;
    h.draw();
    return h.prints.find((p) => /^Request Board: /.test(p));
  };
  h.setHall();
  assert.equal(badge(), "Request Board: 2 ready");
  h.cpu.setU8(TOWN_HUD + 0x111d, 1);
  assert.equal(badge(), undefined);
  h.cpu.setU8(TOWN_HUD + 0x111d, 0);
  h.cpu.setU8(PAD + 0x17, 1);
  assert.equal(badge(), undefined);
  h.cpu.setU8(PAD + 0x17, 0);
  h.setHall(AREA_POKKE);
  assert.equal(badge(), undefined);
  h.setHall();
  h.setSlip(0, { kind: HUNT });
  h.setSlip(1, { kind: HUNT });
  assert.equal(badge(), undefined);
});

/* ---- The town's notice (requests.c) ---- */

test("the town says a request is complete, for 150 frames", () => {
  for (const [n, text] of [
    [1, /^Request complete$/],
    [3, /^3 requests complete$/],
  ] as const) {
    const h = boot();
    h.setHall(AREA_POKKE);
    h.cpu.setU8(TOAST, n);
    h.draw();
    assert.ok(h.printed(text));
    assert.ok(!h.printed(/Claim at|Hall Board/i));
    assert.equal(h.cpu.u8(TOAST), 0);
    for (let k = 0; k < 149; k++) h.pad();
    h.prints.length = 0;
    h.draw();
    assert.ok(h.printed(text));
    h.pad();
    h.prints.length = 0;
    h.draw();
    assert.ok(!h.printed(text));
  }
});

test("the notice waits out of town and while the board is open", () => {
  const h = boot();
  h.setHall(2);
  h.cpu.setU8(TOAST, 1);
  h.draw();
  assert.equal(h.cpu.u8(TOAST), 1);
  h.openBoard();
  h.cpu.setU8(TOAST, 1); // completed with the board already up
  h.prints.length = 0;
  h.draw();
  assert.ok(!h.printed(/Request complete/));
  assert.equal(h.cpu.u8(TOAST), 1);
  h.press(BUTTON.circle);
  h.draw();
  assert.equal(h.cpu.u8(TOAST), 0);
});

/* ---- START's Requests page ---- */

function page(where: "town" | "quest", h = boot()) {
  const [, entry] = h.entries[0]!;
  h.setHall(AREA_POKKE);
  const render = () => {
    h.prints.length = 0;
    if (where === "town") h.draw();
    else {
      h.gameTask(true);
      h.hook(1, HUD);
    }
  };
  const run = () => h.cpu.call(h.cpu.u32(entry + 8), []);
  const press = (b: number) => {
    h.pad(b);
    render();
    h.pad(0);
    render();
  };
  return { h, run, render, press };
}

test("Requests is on the quest's and the village's START menu", () => {
  const h = boot();
  assert.deepEqual(
    h.entries.map(([m]) => m),
    [0, 1],
  );
  assert.equal(h.cpu.string(h.cpu.u32(h.entries[0]![1])), "Requests");
});

for (const where of ["town", "quest"] as const) {
  for (const button of ["circle", "start"] as const) {
    test(`the ${where}'s page opens from the menu and closes on ${button}`, () => {
      const h = boot();
      h.setSlip(0, { kind: HUNT, target: 11, rank: 1, client: GUILD });
      const { run, render } = page(where, h);
      run();
      render();
      assert.ok(h.printed(/^REWARD$/));
      assert.ok(!h.printed(/Claim at|Gathering Hall|:Close/i));
      // Cross does not close the view.
      h.pad(BUTTON.cross);
      render();
      h.pad(0);
      render();
      assert.ok(h.printed(/^REWARD$/));
      assert.equal(h.pad(BUTTON[button]) & 0xffff, 0, "the game doesn't get it");
      render();
      render();
      assert.ok(!h.printed(/^REWARD$/));
      h.pad(0);
      assert.equal(h.pad(BUTTON[button]), BUTTON[button]);
      assert.equal(h.cpu.u8(PAD + 0x17), 0);
    });
  }
}

test("the page pins every slip and navigates their details: progress, done, claimed, empty, box counts and rewards", () => {
  const h = boot({ wishlist: true });
  h.wanted.add(202);
  h.setSlip(0, { kind: HUNT, target: 11, rank: 2, client: GUILD });
  h.setSlip(1, { ...done, kind: CAPTURE });
  h.setSlip(2, { ...done, flags: DONE | CLAIMED, kind: SMALL });
  h.setSlip(3, delivery);
  h.setSlip(4, { kind: EMPTY });
  h.setBox(0, 520, 2);
  const { run, render, press } = page("quest", h);
  run();
  render();
  // Starts focused on slot 1 (first DONE & unclaimed slip), while all 5 pinned notes draw.
  for (const re of [
    /^0\/1$/,
    /^DONE$/,
    /^CLAIMED$/,
    /^Empty$/,
    /^Live Specimen$/,
    /^Capture: Em6 \(1\/1\)$/,
    /^Ready$/,
    /^REWARD$/,
    /^Item202 x6$/,
    /^700z$/,
  ]) {
    assert.ok(h.printed(re), `slot 1: ${re}`);
  }
  // Left -> slot 0 (Hunt Rathalos HR).
  press(BUTTON.left);
  for (const re of [
    /^Guild Master$/,
    /^High Rank$/,
    /^Guild Warrant$/,
    /^Hunt: Em11 \(0\/1\)$/,
    /^In progress \(0\/1\)$/,
  ]) {
    assert.ok(h.printed(re), `slot 0: ${re}`);
  }
  // Down -> slot 2 (Claimed small cull).
  press(BUTTON.down);
  assert.ok(h.printed(/^Fulfilled$/));
  // Right -> slot 3 (Delivery with 2/3 in box).
  press(BUTTON.right);
  for (const re of [
    /^Smithy Stock$/,
    /^Deliver: Item520 x3$/,
    /^Box: 2$/,
    /^In progress \(0\/3\)$/,
  ]) {
    assert.ok(h.printed(re), `slot 3: ${re}`);
  }
  // Down -> slot 4 (Empty).
  press(BUTTON.down);
  assert.ok(h.printed(/^Come back later\.$/));
  assert.ok(!h.printed(/^REWARD$/));
});

test("the page starts on the first ready slip when several are done", () => {
  const h = boot();
  h.setSlip(0, { ...done, kind: HUNT, target: 11 });
  h.setSlip(2, { ...done, kind: HUNT, target: 6 });
  const { run, render } = page("town", h);
  run();
  render();
  assert.ok(h.printed(/^Hunt: Em11 \(1\/1\)$/));
});

test("the page names gathers, culls and breaks, and survives a bad kind or crate", () => {
  const h = boot();
  h.setSlip(0, { kind: GATHER, target: gatherTarget(0, NODE_HAND), goal: 10 });
  h.setSlip(1, { kind: GATHER, target: gatherTarget(5, NODE_MINE), goal: 6 });
  h.setSlip(2, { kind: GATHER, target: gatherTarget(6, NODE_BUG), goal: 8 });
  h.setSlip(3, { kind: BREAK, goal: 2, reward: 999 });
  h.setSlip(4, { kind: 7 });
  const { run, render, press } = page("quest", h);
  run();
  render();
  assert.ok(h.printed(/^Forage Forest & Hills \(0\/10\)$/));
  press(BUTTON.right);
  assert.ok(h.printed(/^Mine Snowy Mts \(0\/6\)$/));
  press(BUTTON.down);
  assert.ok(h.printed(/^Break parts \(0\/2\)$/));
  press(BUTTON.left);
  assert.ok(h.printed(/^Bugs: Great Forest \(0\/8\)$/));
  press(BUTTON.down);
  assert.ok(h.printed(/^Come back later\.$/));
  assert.ok(!h.printed(/^REWARD$/));
});

test("on the quest the page adds what's been done until it's counted", () => {
  const h = boot();
  h.setSlip(0, { kind: SMALL, target: 5, goal: 8, progress: 2 });
  h.quest();
  h.slain(5, 3);
  const { run, render } = page("quest", h);
  run();
  render();
  assert.ok(h.prints.includes("5/8"));
  assert.ok(h.prints.includes("In progress (5/8)"));
  h.clear();
  render();
  assert.ok(h.prints.includes("5/8"), "not counted twice");
  assert.ok(h.prints.includes("In progress (5/8)"));
  assert.equal(h.slip(0).progress, 5);
});

test("on the quest the page says nothing of driving a monster off until it's cleared", () => {
  const h = boot();
  h.setSlip(0, { kind: HUNT, target: 65, goal: 2 });
  h.quest();
  h.cpu.setU8(QFILE + 0x6a, 1);
  h.cpu.setU32(QFILE + 0x6c, 0x18004);
  h.cpu.setU16(QFILE + 0x70, 65);
  const { run, render } = page("quest", h);
  run();
  render();
  assert.ok(h.prints.includes("0/2"));
  h.clear();
  render();
  assert.ok(h.prints.includes("1/2"));
});

test("the town's page waits for no one else's pad lock, and closes if not drawn", () => {
  const locked = page("town");
  locked.h.setSlip(0, { kind: HUNT, target: 11, rank: 1 });
  locked.h.cpu.setU8(PAD + 0x17, 1);
  locked.run();
  locked.render();
  assert.ok(!locked.h.printed(/^REWARD$/));
  locked.h.cpu.setU8(PAD + 0x17, 0);
  locked.render();
  assert.ok(!locked.h.printed(/^REWARD$/), "the request is dropped");

  const gone = page("town");
  gone.h.setSlip(0, { kind: HUNT, target: 11, rank: 1 });
  gone.run();
  gone.render();
  for (let k = 0; k < 4; k++) gone.h.pad(0);
  gone.render();
  assert.ok(!gone.h.printed(/^REWARD$/));
});

test("the START page in the Hall locks the pad immediately, skips sound on slot 4 left/right, and resets on reload", () => {
  const h = boot();
  h.setSlip(0, done);
  h.setSlip(4, { kind: HUNT, target: 11 });
  const { run, render, press } = page("town", h);
  h.setHall();
  run();
  render();
  assert.equal(h.cpu.u8(PAD + 0x17), 1, "locked immediately so Hall ready badge doesn't flash");
  assert.ok(!h.printed(/^Request Board: /));
  // Move to slot 4 and press Left/Right: no move sound.
  press(BUTTON.up);
  assert.ok(h.printed(/^Hunt: Em11 \(0\/1\)$/));
  h.sounds.length = 0;
  press(BUTTON.left);
  press(BUTTON.right);
  assert.deepEqual(h.sounds, []);
  // Reloading a save clears open page and active toast state.
  h.cpu.setU8(TOAST, 2);
  h.press(BUTTON.circle);
  h.draw();
  assert.ok(h.printed(/^2 requests complete$/));
  h.init();
  h.prints.length = 0;
  h.draw();
  assert.ok(!h.printed(/requests complete/));
});

test("the town draw makes the game's call once", () => {
  const h = boot();
  h.cpu.calls.length = 0;
  assert.equal(h.draw().handled, 1);
  assert.equal(h.cpu.calls.filter((c) => c.address === G.townDraw).length, 1);
});
