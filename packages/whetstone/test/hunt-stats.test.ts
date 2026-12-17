import assert from "node:assert/strict";
import { test } from "node:test";
import { MONSTER_CHUNK_SIZE, MULTIPLIER_SET_OFFSET } from "mhfu-extract/src/monsters/hitzones.js";
import { huntStatsObjects } from "../src/patches/hunt-stats.js";
import { floatBits } from "../src/patches/mips.js";
import { BUTTON, GAME_TASK, HUD, HUNTER, QUEST, SAVE, bootBlob } from "./game.js";

const REWARD_DRAW = 0x08824b14;
const TOWN_DRAW = 0x088346d8;
const CARVE = 0x08871000;
const GATHER = 0x08870ac4;
const EVADE = 0x09a8b618;
const NODES = 0x08869570;
const CALLS = {
  reward: 0x088753a4,
  town: 0x088343dc,
  carve: 0x09aa0000,
  gather: 0x09aaab28,
  evade: 0x09aa1000,
};
const QUEST_GLOBAL = 0x08a62c7c;
const UNITS_GLOBAL = 0x08a62c80;
const PAD_GLOBAL = 0x089cbbe8;
const PRINTER_GLOBAL = 0x089cbbf0;
const STATE_GLOBAL = 0x08a62c84;
const PRINTER = 0x09a20000;
const PAD = 0x09a30000;
const CTRL = 0x09a31000;
const UNITS = 0x09a32000;
const CHUNKS = 0x09b00000;
const HEADER = 0x09a40000;
const NODE_LIST = 0x09a41000;
const HIT = 0x09a42000;
const ATTACK = 0x09a43000;
const ZONE = 0x09a44000;
const MONSTER = 0x09a45000;
const COMRADE = 0x09a50000;
const STATE = 0x09a60000;
const LINK = 0x08a70000;
const PRINT = 0x08891474;
const WINDOW = 0x0882e2a0;
const FILL = 0x0882e000;
const NET = {
  create: 0x08900000,
  delete: 0x08900008,
  send: 0x08900010,
  recv: 0x08900018,
  ether: 0x08900020,
};
const WOULD_BLOCK = 0x80410709;
const PACKET_BYTES = 164;

const ONE = 0x3f800000;
const KUT_KU = 6;
const SMALL = 23;
const ROCKS = 0x1d;
const QUEST_ID = 1234;
const OWN_ID = [1, 2, 3, 4, 5, 6, 7, 8];
const PEER_ID = [9, 9, 9, 9, 1, 1, 1, 1];
const PEER_MAC = [2, 0, 0, 0, 0, 7];

/** A quest under way, with the local hunter in slot 0. */
function hunt({ online = false } = {}) {
  const g = bootBlob({
    objects: huntStatsObjects(),
    externs: {
      rf_stats_reward_draw: REWARD_DRAW,
      rf_stats_town_draw: TOWN_DRAW,
      rf_stats_carve: CARVE,
      rf_stats_gather: GATHER,
      rf_stats_evade: EVADE,
      rf_stats_nodes: NODES,
      rf_stats_quest: QUEST_GLOBAL,
      rf_stats_units: UNITS_GLOBAL,
      rf_net_state: STATE_GLOBAL,
      rf_net_online: 0x100,
      rf_net_link: LINK,
      rf_net_pdp_create: NET.create,
      rf_stats_sync_on: online ? 1 : 0,
      rf_net_pdp_delete: NET.delete,
      rf_net_pdp_send: NET.send,
      rf_net_pdp_recv: NET.recv,
      rf_net_ether: NET.ether,
      rf_game_task: GAME_TASK,
      rf_em_chunks: CHUNKS,
      rf_printer: PRINTER_GLOBAL,
      rf_print: PRINT,
      rf_window: WINDOW,
      rf_fill: FILL,
      rf_pad: PAD_GLOBAL,
    },
    hooks: {
      calls: [
        { call: CALLS.reward, target: REWARD_DRAW },
        { call: CALLS.town, target: TOWN_DRAW },
        { call: CALLS.carve, target: CARVE },
        { call: CALLS.gather, target: GATHER },
        { call: CALLS.evade, target: EVADE },
      ],
    },
    stubs: [REWARD_DRAW, TOWN_DRAW, CARVE, GATHER, EVADE, WINDOW, FILL],
  });
  const { cpu } = g;
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  cpu.native.set(NODES, () => NODE_LIST);
  const prints: string[] = [];
  cpu.native.set(PRINT, () => {
    const text = cpu.string(reg(7)).replace("%s", cpu.string(reg(8)));
    prints.push(Buffer.from(text, "latin1").toString("utf8"));
    return 0;
  });
  const sent: Buffer[] = [];
  const inbox: { mac: number[]; data: Buffer }[] = [];
  cpu.native.set(NET.create, () => 5);
  cpu.native.set(NET.delete, () => 0);
  cpu.native.set(NET.ether, () => {
    cpu.write(reg(4), Buffer.from([2, 0, 0, 0, 0, 1]));
    return 0;
  });
  cpu.native.set(NET.send, () => {
    sent.push(cpu.bytes(reg(7), reg(8)));
    return 0;
  });
  cpu.native.set(NET.recv, () => {
    const next = inbox.shift();
    if (!next) return WOULD_BLOCK | 0;
    cpu.write(reg(5), Buffer.from(next.mac));
    cpu.write(reg(7), next.data);
    cpu.setU32(reg(8), next.data.length);
    return 0;
  });
  const loaded = (on: boolean) => {
    cpu.setU32(GAME_TASK + 0x20, on ? 0x656d6167 : 0);
    cpu.setU32(GAME_TASK + 0x24, on ? 0x7361745f : 0);
  };
  loaded(true);
  cpu.setU32(QUEST_GLOBAL, 0x09a70000);
  cpu.setU32(UNITS_GLOBAL, UNITS);
  cpu.setU32(PAD_GLOBAL, PAD);
  cpu.setU32(PRINTER_GLOBAL, PRINTER);
  cpu.setU32(STATE_GLOBAL, STATE);
  cpu.setU32(STATE + 0x100, 1);
  cpu.setU8(LINK, 1);
  cpu.setU8(LINK + 5, 4);
  cpu.setU32(NODE_LIST, 0xbf800000);
  // A large monster has a stat set in the species table.
  cpu.setU8(CHUNKS + KUT_KU * MONSTER_CHUNK_SIZE + MULTIPLIER_SET_OFFSET, 1);
  cpu.write(SAVE + 0x4a0, Buffer.from("Ellis\0\0\0", "utf16le"));
  const record = (n: number) => SAVE + 0x30 + n * 0x8c;
  cpu.setU8(record(0), 1);
  cpu.write(record(0) + 0x81, Buffer.from(OWN_ID));
  cpu.setU8(record(1), 1);
  cpu.write(record(1) + 0x81, Buffer.from(PEER_ID));
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU32(UNITS + 0xc, HUNTER);
  cpu.setU16(HUNTER + 0x2e4, 150);
  cpu.setU8(HUNTER + 0x4e9, 5);
  cpu.setU32(QUEST + 0x10, 90_000);
  cpu.setU32(QUEST + 0x14, 1500);
  cpu.setU32(QUEST + 0x4c, HEADER);
  cpu.setU16(HEADER + 0x64, QUEST_ID);
  cpu.setU32(HUD + 0x1214, 3600);
  g.init();
  let time = 90_000;
  /** `n` quest frames, with no button held. */
  const frames = (n = 1) => {
    for (let k = 0; k < n; k++) {
      cpu.setU32(CTRL + 4, 0);
      g.hook(2, CTRL);
      g.hook(0, HUD);
      cpu.setU32(QUEST + 0x10, --time);
    }
  };
  const strike = (
    damage: number,
    o: {
      by?: number;
      crit?: number;
      quality?: number;
      kind?: number;
      element?: number;
      type?: number;
      hp?: number;
      shot?: number;
      defense?: number;
      monster?: number;
    } = {},
  ) => {
    const m = o.monster ?? MONSTER;
    cpu.setU8(m + 0x1e9, o.monster ? 0 : 1);
    cpu.setU8(m + 0x1e8, o.type ?? KUT_KU);
    cpu.setU16(m + 0x2e4, o.hp ?? 5000);
    cpu.setU32(m + 0x384, floatBits(o.defense ?? 1));
    cpu.setU8(ATTACK + 0x2b, o.crit ?? 0);
    cpu.setU8(ATTACK + 0x74, o.quality ?? 0);
    cpu.setU8(ATTACK + 0x1f, o.kind ?? 0);
    cpu.setU8(ZONE + 3, o.shot ?? 0);
    [m, ATTACK, o.by ?? HUNTER, 0, ZONE, damage, floatBits(o.element ?? 0), 0].forEach((v, k) =>
      cpu.setU32(HIT + k * 4, v),
    );
    g.hook(7, HIT);
  };
  const pad = (buttons = 0) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.setU8(CTRL + 8, 0x10);
    g.hook(2, CTRL);
    return cpu.u32(CTRL + 4) & 0xffff;
  };
  const rewards = () => {
    prints.length = 0;
    cpu.call(g.hooks!.calls[0]!, [HUD, 0]);
    return [...prints];
  };
  /** A press of `buttons` on the reward screen, and what's drawn after it. */
  const press = (buttons: number) => {
    pad(buttons);
    rewards();
    pad(0);
    return rewards();
  };
  const over = () => cpu.setU8(QUEST, 2);
  /** The page as SELECT opens it over the rewards. */
  const page = () => {
    over();
    pad(0);
    rewards();
    return press(BUTTON.select);
  };
  /** The values in `row` of what was printed. */
  const row = (shown: string[], name: string) => {
    const at = shown.indexOf(name);
    assert.notEqual(at, -1, `no "${name}" in ${shown.join(" | ")}`);
    const rest = shown.slice(at + 1);
    const end = rest.findIndex((text) => !/^(-|[\d:]+[%m]?)$/.test(text));
    return end < 0 ? rest : rest.slice(0, end);
  };
  return {
    cpu,
    frames,
    strike,
    pad,
    rewards,
    press,
    page,
    row,
    over,
    sent,
    inbox,
    loaded,
    carve: () => cpu.call(g.hooks!.calls[2]!, []),
    gather: () => cpu.call(g.hooks!.calls[3]!, []),
    evade: (hunter = HUNTER) => cpu.call(g.hooks!.calls[4]!, [hunter, 6]),
    town: () => {
      prints.length = 0;
      cpu.call(g.hooks!.calls[1]!, [HUD]);
      return [...prints];
    },
  };
}

/** Past the first two seconds, whose health changes aren't counted. */
const SETTLED = 62;

test("damage is what each hit takes, with criticals, weak points and the element's share", () => {
  const t = hunt();
  t.frames();
  t.strike(100, { crit: 0x80, quality: 2, element: 40, defense: 0.5 });
  t.strike(60, { crit: 0x40 });
  t.strike(50, { kind: 0x0b, crit: 0x80, quality: 2 });
  t.strike(90, { type: SMALL, hp: 30 });
  const shown = t.page();
  assert.deepEqual(t.row(shown, "Damage dealt"), ["190"], "50 + 60 + 50, and the 30 left");
  assert.deepEqual(t.row(shown, "Share of the damage"), ["100%"]);
  assert.deepEqual(t.row(shown, "Elemental damage"), ["20"]);
  assert.deepEqual(t.row(shown, "Bombs and shells"), ["50"]);
  assert.deepEqual(t.row(shown, "Hits landed"), ["4"]);
  assert.deepEqual(t.row(shown, "Average hit"), ["47"]);
  assert.deepEqual(t.row(shown, "Biggest hit"), ["90"]);
  assert.deepEqual(t.row(shown, "Critical hits"), ["33%"], "a bomb can't be one");
  assert.deepEqual(t.row(shown, "Negative hits"), ["33%"]);
  assert.deepEqual(t.row(shown, "Weak point hits"), ["33%"]);
  const effects = t.press(BUTTON.r);
  assert.deepEqual(t.row(effects, "Small monsters slain"), ["1"]);
  assert.deepEqual(t.row(effects, "Finishing blows"), ["0"]);
  assert.deepEqual(t.row(effects, "Damage to small ones"), ["30"]);
});

test("a gunner's shot is on a weak point by its hitzone; a blade's isn't", () => {
  for (const [weapon, shot, weak] of [
    [6, 45, "100%"],
    [6, 44, "0%"],
    [5, 45, "0%"],
  ] as const) {
    const t = hunt();
    t.cpu.setU8(HUNTER + 0x4e9, weapon);
    t.frames();
    t.strike(10, { shot });
    assert.deepEqual(t.row(t.page(), "Weak point hits"), [weak], `${weapon} at ${shot}`);
  }
});

test("hits that don't count: no damage, a dead monster, rocks, a hunter, and anybody else's", () => {
  const t = hunt();
  t.frames();
  t.strike(0);
  t.strike(50, { hp: 0 });
  t.strike(50, { type: ROCKS });
  t.strike(50, { monster: COMRADE });
  t.strike(50, { by: 0x09a7f000 });
  assert.deepEqual(t.row(t.page(), "Hits landed"), ["0"]);
});

test("a Comrade has a column, with nothing in the rows a Comrade can't have", () => {
  const t = hunt();
  t.cpu.setU32(UNITS + 0x10, COMRADE);
  t.cpu.setU8(COMRADE + 0x1e8, 12);
  t.cpu.setU8(COMRADE + 0x1e9, 0);
  t.cpu.setU16(COMRADE + 0x2e4, 200);
  t.cpu.write(SAVE + 0x6a210, Buffer.from("Wanamaker\0"));
  t.frames();
  t.strike(75);
  t.strike(25, { by: COMRADE });
  const shown = t.page();
  assert.ok(shown.includes("Ellis") && shown.includes("Wanamaker"));
  assert.deepEqual(t.row(shown, "Damage dealt"), ["75", "25"]);
  assert.deepEqual(t.row(shown, "Share of the damage"), ["75%", "25%"]);
  assert.deepEqual(t.row(shown, "Critical hits"), ["0%", "-"]);
});

test("health lost is a blow or a drain, won back is recovery, and none left is a faint", () => {
  const t = hunt();
  const health = (hp: number, n = 1) => {
    t.cpu.setU16(HUNTER + 0x2e4, hp);
    t.frames(n);
  };
  t.frames(5);
  health(100); // the quest's start: a smaller most, not a blow
  t.frames(SETTLED);
  health(99); // poison
  health(60); // a blow
  health(80); // a drink
  t.cpu.setU16(HUNTER + 0x3b8, 2);
  health(78); // a blow in strong armour
  t.frames(90);
  health(0, 30); // a faint
  health(100, SETTLED); // back from it
  t.page();
  t.press(BUTTON.r);
  const shown = t.press(BUTTON.r);
  assert.deepEqual(t.row(shown, "Damage taken"), [String(1 + 39 + 2 + 78)]);
  assert.deepEqual(t.row(shown, "Times hit"), ["3"]);
  assert.deepEqual(t.row(shown, "Hardest hit taken"), ["78"]);
  assert.deepEqual(t.row(shown, "Health recovered"), ["20"]);
  assert.deepEqual(t.row(shown, "Closest call"), ["60"]);
  assert.deepEqual(t.row(shown, "Longest without a hit"), ["0:03"]);
  assert.deepEqual(t.row(shown, "Faints"), ["1"]);
});

test("the field: rolls of the carve and gather, swings, actions as they start, steps and areas", () => {
  const t = hunt();
  t.carve();
  t.frames();
  t.carve();
  t.carve();
  t.gather();
  const act = (action: number, n = 3, group = 0) => {
    t.cpu.setU8(HUNTER + 0x298, group);
    t.cpu.setU8(HUNTER + 0x299, action);
    t.frames(n);
  };
  t.cpu.setU32(NODE_LIST, ONE);
  t.cpu.setU32(NODE_LIST + 24, 0xbf800000);
  t.cpu.setU16(NODE_LIST + 0x12, 5);
  act(81);
  t.cpu.setU16(NODE_LIST + 0x12, 4);
  act(81);
  act(0);
  t.cpu.setU16(NODE_LIST + 0x12, 3); // not swinging: somebody else's
  act(0);
  act(0x58);
  act(0);
  act(0x58);
  act(0x58, 2, 1); // another group's
  act(0x71);
  act(97);
  t.evade();
  t.evade();
  t.evade(COMRADE); // another hunter's, online
  t.cpu.setU16(HUNTER + 0x29a, 1);
  t.frames();
  t.cpu.setU32(HUNTER + 0x200, floatBits(300));
  t.cpu.setU32(HUNTER + 0x208, floatBits(-399));
  t.frames(); // 499
  t.cpu.setU32(HUNTER + 0x200, floatBits(5000));
  t.frames(); // too far for a step
  t.cpu.setU16(HUNTER + 0x29a, 2);
  t.frames();
  t.page();
  t.press(BUTTON.r);
  const defense = t.press(BUTTON.right);
  assert.deepEqual(t.row(defense, "Evades"), ["2"]);
  const shown = t.press(BUTTON.r);
  assert.deepEqual(t.row(shown, "Carves"), ["2"], "not the one before the quest");
  assert.deepEqual(t.row(shown, "Gathers"), ["2"]);
  assert.deepEqual(t.row(shown, "Drinks"), ["2"]);
  assert.deepEqual(t.row(shown, "Food eaten"), ["1"]);
  assert.deepEqual(t.row(shown, "Times sharpened"), ["1"]);
  assert.deepEqual(t.row(shown, "Distance covered"), ["4m"]);
  assert.deepEqual(t.row(shown, "Area changes"), ["1"]);
});

test("the quest's tab: its clock, monsters, parts and reward", () => {
  const t = hunt();
  t.frames(1 + 30 * 75);
  t.cpu.setU16(QUEST + 0x29c + KUT_KU * 2, 2);
  t.cpu.setU16(QUEST + 0x29c + SMALL * 2, 7);
  t.cpu.setU16(QUEST + 0x29c + ROCKS * 2, 4);
  t.cpu.setU16(QUEST + 0x350 + KUT_KU * 2, 1);
  t.cpu.setU8(QUEST + 0x5c2 + KUT_KU, 0b101);
  t.frames();
  t.page();
  const shown = t.press(BUTTON.l); // round to the last
  const fact = (name: string) => shown[shown.indexOf(name) - 1];
  assert.equal(fact("Time taken"), "1:15");
  assert.equal(fact("Large monsters slain"), "2");
  assert.equal(fact("Small monsters slain"), "7");
  assert.equal(fact("Monsters captured"), "1");
  assert.equal(fact("Parts broken"), "2");
  assert.equal(fact("Reward"), "1500z");
});

test("the rewards come up without it, saying SELECT opens it, with the buttons the game's", () => {
  const t = hunt();
  t.frames();
  t.over();
  t.pad(0);
  for (let k = 0; k < 60; k++) {
    const shown = t.rewards();
    assert.ok(!shown.includes("Damage dealt"), "never by itself");
    assert.ok(shown.includes("Statistics"), "says how");
    assert.equal(t.pad(k & 1 ? BUTTON.cross : 0), k & 1 ? BUTTON.cross : 0);
  }
});

test("SELECT opens it over the rewards, and it keeps the buttons until they're up", () => {
  const t = hunt();
  t.frames();
  t.over();
  t.pad(0);
  t.rewards();
  assert.equal(t.pad(BUTTON.select | BUTTON.cross), 0, "the opening press never reaches the menu");
  assert.equal(t.cpu.u8(CTRL + 8), 0x80, "nor the stick");
  const shown = t.rewards();
  assert.ok(shown.includes("Damage dealt") && shown.includes("Time left 2:00"));
  assert.ok(!shown.includes("Ellis"), "alone, the column needs no name");
  assert.equal(t.pad(BUTTON.cross), 0, "held from before: no press");
  assert.ok(t.rewards().includes("Damage dealt"));
  t.pad(0);
  t.rewards();
  assert.equal(t.pad(BUTTON.cross), 0);
  assert.ok(!t.rewards().includes("Damage dealt"), "closed");
  assert.equal(t.pad(BUTTON.cross), 0, "the closing press never reaches the menu");
  t.pad(0);
  const after = t.rewards();
  assert.ok(!after.includes("Damage dealt") && after.includes("Statistics"), "says how");
  assert.equal(t.pad(BUTTON.cross), BUTTON.cross, "the menu has its buttons again");
  t.rewards();
  t.pad(0);
  t.rewards();
  t.pad(BUTTON.select);
  assert.ok(t.rewards().includes("Damage dealt"), "and again");
});

test("not over the Comrade's items, nor for a quest it didn't count", () => {
  const t = hunt();
  t.over();
  t.pad();
  assert.deepEqual(t.rewards(), [], "the save loaded on the reward screen");
  assert.deepEqual(t.press(BUTTON.select), []);
  const u = hunt();
  u.frames();
  u.over();
  u.pad();
  u.cpu.setU8(HUD + 0x1218, 1);
  assert.deepEqual(u.rewards(), []);
  assert.deepEqual(u.press(BUTTON.select), []);
});

test("a new quest starts over; the last one's is kept until then", () => {
  const t = hunt();
  t.frames();
  t.strike(50);
  t.page();
  t.press(BUTTON.r);
  t.press(BUTTON.cross);
  assert.ok(t.press(BUTTON.select).includes("Finishing blows"), "on the tab it was left on");
  t.press(BUTTON.cross);
  t.loaded(false);
  t.pad();
  t.carve(); // the farm's and the like
  t.loaded(true);
  t.cpu.setU8(QUEST, 0);
  t.frames();
  t.strike(7);
  const shown = t.page();
  assert.deepEqual(t.row(shown, "Damage dealt"), ["7"]);
});

test("online: says its own totals once a second, and shows what the quest's others say", () => {
  const t = hunt({ online: true });
  t.frames();
  t.strike(60);
  t.frames(60);
  assert.equal(t.sent.length, 2, "one a second");
  const out = t.sent.at(-1)!;
  assert.equal(out.length, PACKET_BYTES);
  assert.equal(out.toString("latin1", 0, 4), "HST1");
  assert.equal(out.readUInt16LE(4), QUEST_ID);
  assert.deepEqual([...out.subarray(6, 14)], OWN_ID);
  assert.equal(out.readUInt32LE(32), 60, "the damage is first");

  const peer = Buffer.from(out);
  Buffer.from(PEER_ID).copy(peer, 6);
  peer.writeUInt16LE(1, 14);
  Buffer.from("~C0Öka\0\0", "utf16le").copy(peer, 16);
  peer.writeUInt32LE(140, 32);
  const heard = (data: Buffer, mac = PEER_MAC) => {
    t.inbox.push({ mac, data });
    t.frames();
  };
  const edited = (edit: (b: Buffer) => void) => {
    const b = Buffer.from(peer);
    edit(b);
    return b;
  };
  heard(edited((b) => b.writeUInt16LE(99, 4))); // another quest's
  heard(edited((b) => b.writeUInt32LE(0, 0))); // not ours
  heard(edited((b) => b.fill(0x55, 6, 14))); // nobody on this quest
  heard(peer.subarray(0, 100)); // another version's
  heard(peer, [2, 0, 0, 0, 0, 1]); // our own, back
  assert.equal(t.row(t.page(), "Damage dealt").length, 1, "none of those has a column");

  const u = hunt({ online: true });
  u.frames();
  u.strike(60);
  u.inbox.push({ mac: PEER_MAC, data: peer });
  u.frames(31); // its socket opens within a second
  const shown = u.page();
  assert.deepEqual(u.row(shown, "Damage dealt"), ["60", "140"]);
  assert.deepEqual(u.row(shown, "Share of the damage"), ["30%", "70%"]);
  assert.ok(shown.includes("C0Öka"), "a name can't change the text's colour");
});

test("offline nothing is sent, nor while the network isn't up", () => {
  const t = hunt();
  t.frames(70);
  assert.equal(t.sent.length, 0);
  const u = hunt({ online: true });
  u.cpu.setU8(LINK + 5, 3);
  u.frames(70);
  assert.equal(u.sent.length, 0);
  u.cpu.setU8(LINK + 5, 4);
  u.cpu.setU32(STATE + 0x100, 0);
  u.frames(70);
  assert.equal(u.sent.length, 0);
});
