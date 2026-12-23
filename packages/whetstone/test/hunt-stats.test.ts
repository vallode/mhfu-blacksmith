import assert from "node:assert/strict";
import { test } from "node:test";
import { floatBits } from "../src/patches/mips.js";
import { BUTTON, HUD, HUNTER, QUEST, SAVE } from "./game.js";
import {
  hunt,
  COMRADE,
  CTRL,
  KUT_KU,
  LINK,
  NODE_LIST,
  ONE,
  OWN_ID,
  PACKET_BYTES,
  PEER_ID,
  PEER_MAC,
  QUEST_ID,
  ROCKS,
  SMALL,
  STATE,
  UNITS,
} from "./hunt-stats-harness.js";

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

test("a barrel bomb's blast, which has no attacker, counts for whoever set it", () => {
  const t = hunt();
  t.cpu.setU32(UNITS + 0x10, COMRADE);
  t.cpu.setU8(COMRADE + 0x1e8, 12);
  t.cpu.setU8(COMRADE + 0x1e9, 0);
  t.frames();
  t.strike(80, { by: 0, owner: HUNTER, crit: 0x80, quality: 2 });
  t.strike(20, { by: 0, owner: COMRADE, added: 10 }); // and Blast Paws' second helping on it
  t.strike(50, { by: 0, owner: 0x09a7f000 }); // another hunter's
  t.strike(50, { by: 0, owner: HUNTER + 2 }); // not a unit's
  t.strike(50, { by: 0 }); // no owner either: its +0x0E isn't 0xFF
  const shown = t.page();
  assert.deepEqual(t.row(shown, "Damage dealt"), ["80", "30"]);
  assert.deepEqual(t.row(shown, "Bombs and shells"), ["80", "30"]);
  assert.deepEqual(t.row(shown, "Hits landed"), ["1", "1"]);
  // A bomb is never a critical or a weak point: no rolled hits, so nothing to show.
  assert.deepEqual(t.row(shown, "Critical hits"), ["-", "-"]);
  assert.deepEqual(t.row(shown, "Weak point hits"), ["-", "-"]);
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

test("with elites on, the quest's tab and every hunt count those downed", () => {
  let downed = 0;
  const t = hunt({ elites: () => downed });
  t.frames();
  downed = 2;
  t.frames();
  t.page();
  const shown = t.press(BUTTON.l);
  assert.equal(shown[shown.indexOf("Elites slain or captured") - 1], "2");
  t.press(BUTTON.cross);
  t.home();
  t.depart();
  downed = 1;
  t.frames();
  t.home();
  t.village();
  t.press(BUTTON.triangle, t.town);
  t.press(BUTTON.l, t.town); // the Monsters tab
  const all = t.press(BUTTON.l, t.town);
  assert.equal(t.row(all, "Elites slain or captured")[0], "3");
});

test("without elites, there is no row for them", () => {
  const t = hunt();
  t.frames();
  t.page();
  assert.ok(!t.press(BUTTON.l).includes("Elites slain or captured"));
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
  assert.equal(out.toString("latin1", 0, 4), "HST2");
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
