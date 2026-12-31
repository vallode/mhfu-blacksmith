import assert from "node:assert/strict";
import { test } from "node:test";
import { MONSTER_CHUNK_SIZE, MULTIPLIER_SET_OFFSET } from "mhfu-extract/src/monsters/hitzones.js";
import { floatBits } from "../src/patches/mips.js";
import { BUTTON, HUD, HUNTER, QUEST, SAVE } from "./game.js";
import {
  hunt,
  CHUNKS,
  COMRADE,
  CREDIT_BYTES,
  CTRL,
  HEADER,
  KUT_KU,
  LINK,
  MANAGER,
  MONSTER,
  NODE_LIST,
  ONE,
  OWN_ID,
  PACKET_BYTES,
  PEER,
  PEER_ID,
  PEER_MAC,
  PLACE,
  QUEST_ID,
  ROCKS,
  VEGGIE_ELDER,
  MINER,
  SMALL,
  STATE,
  UNITS,
} from "./hunt-stats-harness.js";

/** In a packet of credits: when its count started, its number, and the four hunters' credits. */
const SINCE_AT = 20;
const NTH_AT = 24;
const CREDITS_AT = 28;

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

test("hits that don't count: no damage, a dead monster, rocks, NPCs, a hunter, and anybody else's", () => {
  const t = hunt();
  t.frames();
  t.strike(0);
  t.strike(50, { hp: 0 });
  t.strike(50, { type: ROCKS });
  t.strike(50, { type: VEGGIE_ELDER });
  t.strike(50, { type: MINER });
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

test("a Comrade's name keeps its accents, and is cut to its column", () => {
  const t = hunt();
  t.cpu.setU32(UNITS + 0x10, COMRADE);
  t.cpu.setU8(COMRADE + 0x1e8, 12);
  t.cpu.setU8(COMRADE + 0x1e9, 0);
  for (const [name, shown] of [
    ["Éléonore", "Éléonore"],
    ["Sir Whiskers Jun", "Sir Whis.."],
  ] as const) {
    t.cpu.write(SAVE + 0x6a210, Buffer.from(`${name}\0`));
    t.frames();
    const page = t.page();
    assert.ok(page.includes(shown), page.join());
    t.press(BUTTON.circle);
  }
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

test("a heal just after reaching 0, then 0 again before the cart, counts one faint", () => {
  let asked = 0;
  const t = hunt({ faintCause: () => ++asked });
  const health = (hp: number, n = 1) => {
    t.cpu.setU16(HUNTER + 0x2e4, hp);
    t.frames(n);
  };
  t.frames(5);
  health(100);
  t.frames(SETTLED);
  health(0); // the faint
  health(5); // healed just after reaching 0
  health(0); // back at 0 before the cart
  t.page();
  t.press(BUTTON.r);
  const shown = t.press(BUTTON.r);
  assert.deepEqual(t.row(shown, "Faints"), ["1"]);
  assert.equal(asked, 1, "its cause is asked for once");
});

test("a faint within two seconds of the cart is another", () => {
  const t = hunt();
  const set = (hp: number, group: number, n: number) => {
    t.cpu.setU16(HUNTER + 0x2e4, hp);
    t.cpu.setU8(HUNTER + 0x298, group);
    t.frames(n);
  };
  t.frames(SETTLED);
  set(0, 3, 30); // down
  set(150, 3, 1); // the cart gives the health back
  set(150, 0, 10);
  set(0, 3, 5);
  t.page();
  t.press(BUTTON.r);
  assert.deepEqual(t.row(t.press(BUTTON.r), "Faints"), ["2"]);
});

/** The five armor IDs and the perks owned, from a hunt_extra's gear. */
const gearOf = (extra: Buffer) => {
  const bits = BigInt(extra.readUIntLE(9, 6)) | (BigInt(extra[15]!) << 48n);
  return Array.from({ length: 6 }, (_, n) => Number((bits >> BigInt(n * 9)) & 0x1ffn));
};

/** Puts armor on the hunter: an ID a part, legs first; 0 is nothing on. */
const wear = (t: ReturnType<typeof hunt>, ids: number[]) => {
  ids.forEach((id, n) => {
    t.cpu.setU8(HUNTER + 0x4f4 + n * 12, id ? 1 : 0);
    // An empty part's record can still hold an ID.
    t.cpu.setU16(HUNTER + 0x4f4 + n * 12 + 2, id || 77);
  });
};

const skillsOn = (t: ReturnType<typeof hunt>, ids: number[]) =>
  ids.forEach((id, n) => t.cpu.setU8(HUNTER + 0x676 + n, id));

test("more of a hunt: the start's progress, defense and gear, and the skills while under way", () => {
  let progress = 0x39;
  let owned = 300;
  const t = hunt({ perks: { owned: () => owned, progress: () => progress } });
  const handed = t.handed();
  wear(t, [1, 511, 0, 256, 341]);
  skillsOn(t, [1, 2, 3, 4, 5, 6]);
  t.cpu.setU16(HUNTER + 0x422, 432);
  t.frames(5);
  [progress, owned] = [0x4a, 301];
  t.cpu.setU16(HUNTER + 0x422, 500); // a meal, an Armorskin
  skillsOn(t, [9, 8, 7, 0, 0, 0]);
  t.frames(5);
  t.cpu.setU8(QUEST, 1); // ending, as a Cursed pact's skill goes
  skillsOn(t, [0, 0, 0, 0, 0, 0]);
  t.frames(5);
  t.home();
  const [extra] = handed;
  assert.equal(handed.length, 1);
  assert.equal(extra!.readUInt16LE(0), 0, "the tag is hunt-log.c's");
  assert.equal(extra![2], 0x39);
  assert.deepEqual([...extra!.subarray(3, 9)], [9, 8, 7, 0, 0, 0]);
  assert.deepEqual(gearOf(extra!), [1, 511, 0, 256, 341, 300]);
  assert.equal(extra![15]! >> 6, 0, "two bits spare");
  assert.equal(extra!.readUInt16LE(16), 432);
  assert.deepEqual([...extra!.subarray(26)], [0, 0, 0, 0, 0, 0], "no faint");
});

test("more of a hunt without the perks or pacts: no progress, perks or causes", () => {
  const t = hunt();
  const handed = t.handed();
  wear(t, [2, 3, 4, 5, 6]);
  t.frames(SETTLED);
  t.cpu.setU16(HUNTER + 0x2e4, 0);
  t.frames(5);
  t.home(false);
  const [extra] = handed;
  assert.equal(extra![2], 0);
  assert.deepEqual(gearOf(extra!), [2, 3, 4, 5, 6, 0]);
  assert.deepEqual([...extra!.subarray(26)], [0, 0, 0, 0, 0, 0]);
});

test("the next quest's extra starts over", () => {
  const cause = 200;
  const t = hunt({ faintCause: () => cause });
  const handed = t.handed();
  wear(t, [1, 1, 1, 1, 1]);
  t.frames(SETTLED);
  t.cpu.setU16(HUNTER + 0x2e4, 0);
  t.frames();
  t.home(false);
  wear(t, [0, 0, 0, 0, 0]);
  t.cpu.setU16(HUNTER + 0x2e4, 150);
  t.depart(5);
  t.home();
  assert.equal(handed.length, 2);
  assert.deepEqual(gearOf(handed[1]!), [0, 0, 0, 0, 0, 0]);
  assert.deepEqual([...handed[1]!.subarray(26)], [0, 0, 0, 0, 0, 0]);
});

test("what caused the first three faints, and the monster's attack", () => {
  const causes = [6 | (13 << 8), 203, 89 | (255 << 8), 201];
  let asked = 0;
  const t = hunt({ faintCause: () => causes[asked++]! });
  const handed = t.handed();
  t.cpu.setU32(UNITS + 0x10, COMRADE);
  t.cpu.setU8(COMRADE + 0x1e8, 12);
  t.cpu.setU8(COMRADE + 0x1e9, 0);
  t.cpu.setU16(COMRADE + 0x2e4, 200);
  t.frames(SETTLED);
  t.cpu.setU16(COMRADE + 0x2e4, 0); // a Comrade's isn't the hunter's
  t.frames(5);
  assert.equal(asked, 0);
  for (let n = 0; n < 4; n++) {
    t.cpu.setU16(HUNTER + 0x2e4, 0);
    t.frames(30);
    t.cpu.setU16(HUNTER + 0x2e4, 150);
    t.frames(SETTLED);
  }
  assert.equal(asked, 3, "the fourth isn't kept");
  t.home(false);
  assert.deepEqual([...handed[0]!.subarray(26)], [6, 203, 89, 13, 0, 255]);
});

test("an emergency's second hunt is the same record, with the start's values", () => {
  let on = false;
  let progress = 0x11;
  const t = hunt({
    emergency: { on: () => on, aside: () => 0 },
    perks: { owned: () => 4, progress: () => progress },
  });
  const handed = t.handed();
  wear(t, [1, 2, 3, 4, 5]);
  t.cpu.setU16(HUNTER + 0x422, 100);
  t.frames(5);
  on = true;
  progress = 0x22;
  t.cpu.setU16(HUNTER + 0x422, 200);
  t.frames(5);
  t.home();
  assert.equal(handed[0]![2], 0x11);
  assert.equal(handed[0]!.readUInt16LE(16), 100);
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
  t.cpu.setU16(QUEST + 0x29c + VEGGIE_ELDER * 2, 1);
  t.cpu.setU16(QUEST + 0x29c + MINER * 2, 1);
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

test("an emergency's second hunt goes on the quest's: both hunts' time, captures and breaks", () => {
  let second = false;
  const t = hunt({
    emergency: {
      on: () => second,
      aside: (em) => (second && em === KUT_KU ? 0b100_0000_0000_0000_0001 : 0),
    },
  });
  const count = (caught: number, broken: number) => {
    t.cpu.setU16(QUEST + 0x350 + KUT_KU * 2, caught);
    t.cpu.setU8(QUEST + 0x5c2 + KUT_KU, broken);
  };
  t.frames(1 + 30 * 60);
  count(1, 0b100);
  t.frames();
  second = true;
  count(0, 0);
  t.setTime(36000);
  t.frames(1 + 30 * 30);
  count(1, 0b001);
  t.frames();
  t.page();
  const shown = t.press(BUTTON.l);
  const fact = (name: string) => shown[shown.indexOf(name) - 1];
  assert.equal(fact("Time taken"), "1:30");
  assert.equal(fact("Monsters captured"), "2");
  assert.equal(fact("Parts broken"), "2");
});

/** What `rf_elite_is` answers. */
const [UNKNOWN, NO, YES] = [0, 1, 2];

test("with elites on, the quest's tab and every hunt count those downed", () => {
  const t = hunt({ eliteIs: () => YES });
  for (const nth of [0, 1, 2]) monster(t, { nth });
  for (const nth of [0, 1]) monster(t, { nth, hp: 0 });
  t.frames();
  t.page();
  const shown = t.press(BUTTON.l);
  assert.equal(shown[shown.indexOf("Elites slain or captured") - 1], "2");
  t.press(BUTTON.cross);
  t.home();
  for (const nth of [0, 1, 2]) t.cpu.setU32(MANAGER + 0x1220 + (PLACE + nth) * 4, 0);
  t.depart();
  monster(t);
  monster(t, { hp: 0 });
  remove(t);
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
  const said = t.sent.filter((b) => magic(b) === "HST2");
  assert.equal(said.length, 2, "one a second");
  const out = said.at(-1)!;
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

test("online: hunters on releases with fewer or more counters have a column", () => {
  const OLD_BYTES = PACKET_BYTES - 4; // to 2026.12.22: HST1, without the elites
  const t = hunt({ online: true });
  t.frames();
  t.strike(60);
  t.frames(60);
  const current = t.sent.filter((b) => magic(b) === "HST2").at(-1)!;
  const old = t.sent.filter((b) => magic(b) === "HST1").at(-1)!;
  assert.equal(old.length, OLD_BYTES, "older releases take only their own length");
  assert.deepEqual(old.subarray(4), current.subarray(4, OLD_BYTES), "the same but for the mark");

  const from = (data: Buffer) => {
    const peer = Buffer.from(data);
    Buffer.from(PEER_ID).copy(peer, 6);
    peer.writeUInt16LE(1, 14);
    peer.writeUInt32LE(140, 32);
    const u = hunt({ online: true });
    u.frames();
    u.strike(60);
    u.inbox.push({ mac: PEER_MAC, data: peer });
    u.frames(31);
    return u.row(u.page(), "Damage dealt");
  };
  assert.deepEqual(from(old), ["60", "140"], "an older release's");
  assert.deepEqual(
    from(Buffer.concat([current, Buffer.alloc(8, 0x55)])),
    ["60", "140"],
    "a later one's",
  );
  assert.deepEqual(from(old.subarray(0, OLD_BYTES - 4)), ["60"], "one cut short isn't taken");
});

const magic = (b: Buffer) => b.toString("latin1", 0, 4);

/**
 * Two hunters on one quest: `host`, in place 0, whose console runs its large
 * monster, and `guest`, in place 1. `tells` false is a host from before
 * credits, whose packets of them don't exist.
 */
function pair({
  tells = true,
  eliteIs,
}: { tells?: boolean; eliteIs?: (unit: number) => number } = {}) {
  const host = hunt({ online: true, eliteIs });
  const guest = hunt({ online: true, eliteIs });
  host.cpu.setU32(UNITS + 0xc + 4, PEER);
  host.cpu.setU8(MONSTER + 0x6db, 1);
  guest.cpu.setU8(SAVE + 0x28, 1);
  guest.cpu.setU32(UNITS + 0xc, PEER);
  guest.cpu.setU32(UNITS + 0xc + 4, HUNTER);
  const talk = (seconds = 2) => {
    for (let k = 0; k < seconds; k++) {
      host.sent.length = guest.sent.length = 0;
      host.frames(30);
      guest.frames(30);
      for (const data of host.sent) {
        if (tells || magic(data) === "HST2") guest.inbox.push({ mac: PEER_MAC, data });
      }
      for (const data of guest.sent) host.inbox.push({ mac: PEER_MAC, data });
      host.frames();
      guest.frames();
    }
  };
  host.frames();
  guest.frames();
  talk();
  type Hit = NonNullable<Parameters<typeof host.strike>[1]>;
  /** The guest's hit as the guest's console sees it, and as the host's does. */
  const seen = (damage: number, o: Hit = {}) =>
    guest.strike(damage, { ...o, added: 0, elsewhere: true });
  const landed = (damage: number, o: Hit = {}) =>
    host.strike(damage + (o.element ?? 0), { ...o, by: PEER });
  return {
    host,
    guest,
    talk,
    seen,
    landed,
    strike: (damage: number, o: Hit = {}) => {
      seen(damage, o);
      landed(damage, o);
    },
  };
}

test("online, the console that runs a monster counts everyone's hits on it, and both pages agree", () => {
  const { host, guest, strike, seen, landed, talk } = pair();
  host.strike(100);
  guest.strike(100, { by: PEER, elsewhere: true }); // the host's own, as the guest sees it
  strike(60, { crit: 0x80, quality: 2, element: 20 });
  strike(20, { added: 10 }); // a feature of the host's adds to it
  strike(50, { kind: 0x0b, by: HUNTER, elsewhere: false });
  seen(500); // missed on the host's console
  landed(30); // and missed on the guest's
  talk();
  talk(5); // told over and over
  const [mine, theirs] = [guest.page(), host.page()];
  for (const [name, values] of [
    ["Hits landed", ["1", "4"]],
    ["Damage dealt", ["100", "190"]],
    ["Elemental damage", ["0", "20"]],
    ["Bombs and shells", ["0", "50"]],
    ["Biggest hit", ["100", "80"]],
    ["Critical hits", ["0%", "33%"]],
    ["Weak point hits", ["0%", "33%"]],
  ] as const) {
    assert.deepEqual(guest.row(mine, name), values, `${name}, the guest's page`);
    assert.deepEqual(host.row(theirs, name), values, `${name}, the host's`);
  }
});

test("online, a killing blow is whose the running console says, for the health that was left", () => {
  const { host, guest, strike, talk } = pair();
  strike(60);
  strike(90, { hp: 25 });
  talk();
  const shown = guest.page();
  assert.deepEqual(guest.row(shown, "Damage dealt"), ["0", "85"]);
  assert.deepEqual(guest.row(shown, "Biggest hit"), ["0", "90"]);
  assert.deepEqual(guest.row(guest.press(BUTTON.r), "Finishing blows"), ["0", "1"]);
  host.page();
  assert.deepEqual(host.row(host.press(BUTTON.r), "Finishing blows"), ["0", "1"]);
});

test("online, where the running console tells nothing the hunter's own counts the hits it saw", () => {
  const { guest, host, strike, talk } = pair({ tells: false });
  strike(60, { crit: 0x80, element: 20 });
  strike(90, { hp: 25 });
  talk();
  const shown = guest.page();
  assert.deepEqual(guest.row(shown, "Damage dealt"), ["0", "170"]);
  assert.deepEqual(guest.row(shown, "Critical hits"), ["-", "50%"]);
  assert.deepEqual(host.row(host.page(), "Damage dealt"), ["0", "170"]);
  // Its copy of the monster's health is behind, so it doesn't guess at a killing blow.
  assert.deepEqual(guest.row(guest.press(BUTTON.r), "Finishing blows"), ["0", "0"]);
});

test("online, a console not heard from for five seconds no longer counts for the others", () => {
  const { guest, seen } = pair();
  guest.frames(140);
  seen(60);
  guest.frames(20);
  seen(10);
  assert.deepEqual(guest.row(guest.page(), "Damage dealt"), ["0", "10"]);
});

test("online, a console says at once which large monsters it runs as that changes", () => {
  const { host, guest, seen } = pair();
  const runs = (b: Buffer) => b.readUInt32LE(16);
  const said = () => host.sent.filter((b) => magic(b) === "HSC1");
  assert.equal(runs(said().at(-1)!), 1 << PLACE);
  assert.equal(said().at(-1)!.length, CREDIT_BYTES);
  host.sent.length = 0;
  host.cpu.setU8(MONSTER + 0x6db, 0); // the host has left the area
  host.frames();
  assert.deepEqual(said().map(runs), [0]);
  guest.inbox.push({ mac: PEER_MAC, data: said()[0]! });
  guest.frames();
  seen(40); // on a third console now, that tells nothing
  assert.deepEqual(guest.row(guest.page(), "Damage dealt"), ["0", "40"]);
  for (const [at, off] of [
    [MONSTER + 4, 0], // gone
    [MONSTER + 0x1e8, SMALL],
  ] as const) {
    host.sent.length = 0;
    host.cpu.setU8(MONSTER + 0x6db, 1);
    host.cpu.setU8(at, off);
    host.frames();
    assert.deepEqual(said().map(runs), []);
    host.cpu.setU8(MONSTER + 4, 1);
  }
});

test("online, a small monster's hits are each console's own", () => {
  const { host, guest, landed, talk } = pair();
  landed(200, { type: SMALL, hp: 10 });
  guest.strike(30, { type: SMALL, hp: 10 });
  talk();
  assert.deepEqual(guest.row(guest.page(), "Damage dealt"), ["0", "10"]);
  assert.deepEqual(host.row(host.page(), "Damage dealt"), ["0", "10"]);
});

test("online, credits of another quest, from nobody on it, cut short or its own aren't taken; ones started over are", () => {
  const { host, guest, strike } = pair();
  strike(90);
  host.sent.length = 0;
  host.frames(30);
  const credit = host.sent.find((b) => magic(b) === "HSC1")!;
  const hear = (edit: (b: Buffer) => void, mac = PEER_MAC, bytes = CREDIT_BYTES) => {
    const data = Buffer.from(credit);
    edit(data);
    guest.inbox.push({ mac, data: data.subarray(0, bytes) });
    guest.frames();
  };
  const dealt = () => {
    guest.cpu.setU8(QUEST, 0);
    const shown = guest.page();
    guest.press(BUTTON.cross);
    return guest.row(shown, "Damage dealt")[1];
  };
  hear((b) => b.writeUInt16LE(99, 4));
  hear((b) => b.fill(0x55, 6, 14));
  hear(() => {}, PEER_MAC, 200);
  hear(() => {}, [2, 0, 0, 0, 0, 1]);
  assert.equal(dealt(), "0");
  hear(() => {});
  assert.equal(dealt(), "90");
  const mine = CREDITS_AT + (CREDIT_BYTES - CREDITS_AT) / 4;
  const again = (nth: number) => (b: Buffer) => {
    b.writeUInt32LE(0x7777, SINCE_AT);
    b.writeUInt32LE(nth, NTH_AT);
    b.fill(0, CREDITS_AT);
  };
  hear(again(1)); // the host has started over
  hear((b) => {
    again(2)(b);
    b.writeUInt32LE(7, mine); // the damage
    b.writeUInt32LE(1, mine + 16); // and the hits
  });
  assert.equal(dealt(), "97");
  hear(() => {}); // late, from before it started over
  assert.equal(dealt(), "97");
});

test("online, credits that come late or twice add nothing", () => {
  const { host, guest, strike } = pair();
  const said = () => {
    host.sent.length = 0;
    host.frames(30);
    return host.sent.find((b) => magic(b) === "HSC1")!;
  };
  const hear = (data: Buffer) => {
    guest.inbox.push({ mac: PEER_MAC, data });
    guest.frames();
  };
  strike(90);
  const first = said();
  strike(10);
  const second = said();
  for (const data of [first, second, first, second]) hear(data);
  assert.deepEqual(guest.row(guest.page(), "Damage dealt"), ["0", "100"]);
});

test("online, a console that starts over with only statuses credited counts on from 0", () => {
  const { host, guest } = pair();
  host.sent.length = 0;
  host.frames(30);
  const credit = host.sent.find((b) => magic(b) === "HSC1")!;
  const sleep = CREDITS_AT + (CREDIT_BYTES - CREDITS_AT) / 4 + 12 * 4;
  const hear = (since: number, nth: number, n: number) => {
    const data = Buffer.from(credit);
    data.writeUInt32LE(since, SINCE_AT);
    data.writeUInt32LE(nth, NTH_AT);
    data.writeUInt32LE(n, sleep);
    guest.inbox.push({ mac: PEER_MAC, data });
    guest.frames();
  };
  hear(0x7777, 1, 50);
  hear(0x8888, 1, 20); // no hits before it or after
  hear(0x8888, 2, 30);
  guest.page();
  assert.deepEqual(guest.row(guest.press(BUTTON.r), "Sleep"), ["0", "80"]);
});

/** The REPORTs a disc sent the server (apps/adhoc-server/src/quest-log.ts), past their header. */
const reports = (sent: Buffer[]) =>
  sent.filter((b) => magic(b) === "LNK1" && b[4] === 25).map((b) => b.subarray(8));

test("online, the server is told how the quest goes once a second, and at once as it ends", () => {
  const t = hunt({ online: true });
  t.cpu.setU16(QUEST + 0x29c + KUT_KU * 2, 1); // slain
  t.cpu.setU8(HUNTER + 0x1e8, 7);
  t.frames(60);
  const said = reports(t.sent);
  assert.ok(said.length >= 2 && said.length <= 4, `${said.length} in two seconds`);
  const last = said.at(-1)!;
  assert.equal(last.length, 76);
  assert.equal(last.readUInt16LE(0), QUEST_ID);
  assert.deepEqual([...last.subarray(2, 4)], [1, 3], "its version; abandoned, if it's over");
  assert.ok(last.readInt32LE(4) < 90_000 && last.readInt32LE(4) > 89_900, "the clock");
  assert.equal(last.readInt32LE(8), 1500, "the zenny");
  assert.equal(last[14], 7, "the weapon's class");
  assert.deepEqual([...last.subarray(16, 20)], [1, 0, 0, 2], "slain, captured, parts, hunters");
  assert.deepEqual([...last.subarray(20, 23)], [0, 0, 0], "under way, not failed, own gear");
  assert.equal(last.readUInt32LE(24), 20261217);
  assert.equal(last.toString("latin1", 28, 32), "EU\0\0");
  assert.deepEqual([...last.subarray(32)], Array(44).fill(0), "no pacts on this disc");
  // The rest between two seconds: nothing, until something changes.
  while (reports(t.sent).length) {
    t.sent.length = 0;
    t.frames();
  }
  t.sent.length = 0;
  t.cpu.setU8(QUEST, 1);
  t.frames();
  assert.deepEqual(
    reports(t.sent).map((r) => [r[3], r[20]]),
    [[3, 1]],
    "over",
  );
  t.sent.length = 0;
  t.cpu.setU8(QUEST, 2);
  t.over();
  t.rewarded();
  t.pad();
  assert.deepEqual(
    reports(t.sent).map((r) => [r[3], r[20]]),
    [[1, 2]],
    "cleared",
  );
});

test("the server hears of the same quest taken again by its statistics first", () => {
  const t = hunt({ online: true });
  for (let after = 0; after < 30; after += 7) {
    t.frames(40 + after);
    t.over();
    t.rewarded();
    t.pad(); // it says so
    t.home(false);
    t.sent.length = 0;
    t.depart(40);
    const kinds = t.sent
      .filter((b) => magic(b) === "HST2" || (magic(b) === "LNK1" && b[4] === 25))
      .map(magic);
    assert.deepEqual(kinds.slice(0, 2), ["HST2", "LNK1"], `${after}`);
  }
});

test("the server is told of a quest failed on faints", () => {
  const t = hunt({ online: true });
  t.frames(31);
  t.sent.length = 0;
  t.cpu.setU8(QUEST + 6, 6); // its state stays 0
  t.frames(2);
  const last = reports(t.sent).at(-1)!;
  assert.deepEqual([last[3], last[20], last[21]], [2, 0, 6]);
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

test("a cleared quest kept while the second hunt is unpaid has no zenny; otherwise it has the quest's", () => {
  const keptZenny = (t: ReturnType<typeof hunt>) => {
    t.frames();
    t.home();
    const r = t.cpu.call(t.symbol("rf_hunts_recent"), [0]) >>> 0;
    assert.ok(r, "the hunt is kept");
    return t.cpu.u32(r + 20);
  };
  const withUnpaid = (unpaid: () => boolean) =>
    hunt({ emergency: { on: () => false, aside: () => 0, unpaid } });
  assert.equal(keptZenny(withUnpaid(() => true)), 0, "unpaid: the stake isn't counted yet");
  assert.equal(keptZenny(withUnpaid(() => false)), 1500, "paid: the quest's zenny");
  assert.equal(keptZenny(hunt()), 1500, "unlinked: the quest's zenny");
});

test("a second hunt left before its end is an abandoned quest, though the first was cleared", () => {
  for (const [unpaid, faints, result] of [
    [true, false, 3], // abandoned
    [true, true, 1], // lost: the first hunt's clear stands
    [false, false, 1],
  ] as const) {
    const t = hunt({ emergency: { on: () => false, aside: () => 0, unpaid: () => unpaid } });
    t.frames();
    if (faints) t.cpu.setU8(QUEST + 6, 6); // the third faint
    t.frames();
    t.home();
    const r = t.cpu.call(t.symbol("rf_hunts_recent"), [0]) >>> 0;
    assert.equal(t.cpu.u8(r + 17), result);
  }
});

/* --- The health left on each large monster (blob/hunt-foes.h). --- */

const RATHIAN = 1;
const BEATEN = 1;
const UNMET = 31;
const ELITE_BEATEN = 0x20;
const ELITE_UNBEATEN = 0x40;
/** 1% to 100% as 2 to 30, rounded up. */
const left = (percent: number) => 1 + Math.ceil((percent * 29) / 100);
const BODIES = [MONSTER, 0x09a46000, 0x09a47000];

/** Puts a large monster in the manager's slot `PLACE + nth`, or changes its health. */
function monster(
  t: ReturnType<typeof hunt>,
  o: { nth?: number; em?: number; hp?: number; most?: number; body?: number } = {},
) {
  const { nth = 0, em = KUT_KU, hp = 1000, most = 1000, body = BODIES[nth]! } = o;
  t.cpu.setU8(CHUNKS + em * MONSTER_CHUNK_SIZE + MULTIPLIER_SET_OFFSET, 1);
  t.cpu.setU32(MANAGER + 0x1220 + (PLACE + nth) * 4, body);
  t.cpu.setU32(body + 4, 1);
  t.cpu.setU8(body + 0x1e8, em);
  t.cpu.setU16(body + 0x2e4, hp);
  t.cpu.setU16(body + 0x41e, most);
  t.frames();
}
const remove = (t: ReturnType<typeof hunt>, nth = 0) => {
  t.cpu.setU32(MANAGER + 0x1220 + (PLACE + nth) * 4, 0);
  t.frames();
};

test("health left is the share of the most, rounded up, in 29 steps", () => {
  for (const [hp, most, percent] of [
    [1000, 1000, 100],
    [999, 1000, 100],
    [150, 1000, 15],
    [151, 1000, 16],
    [1, 30000, 1],
    [30000, 30000, 100],
    [1200, 1000, 100],
  ] as const) {
    const t = hunt();
    monster(t, { hp, most });
    assert.equal(t.foes()(KUT_KU), left(percent), `${hp} of ${most}`);
  }
  assert.deepEqual([left(1), left(100)], [2, 30]);
});

test("a monster with no health, or captured, is beaten; one not on the quest has nothing", () => {
  for (const hp of [0, 0xfff0]) {
    const t = hunt();
    monster(t);
    monster(t, { hp });
    assert.equal(t.foes()(KUT_KU), BEATEN, `${hp}`);
  }
  let caught = false;
  const t = hunt({ captures: (unit) => caught && unit === MONSTER });
  monster(t, { hp: 200 });
  caught = true;
  t.frames();
  const foes = t.foes();
  assert.equal(foes(KUT_KU), BEATEN);
  assert.equal(foes(RATHIAN), 0);
  assert.equal(foes(SMALL), 0);
});

test("a monster out of the hunter's area is still read; one not set up yet isn't", () => {
  const t = hunt();
  monster(t);
  t.cpu.setU32(MONSTER + 4, 0);
  t.cpu.setU16(MONSTER + 0x2e4, 400);
  t.frames();
  monster(t, { nth: 1, em: RATHIAN, hp: 0, most: 0 });
  const foes = t.foes();
  assert.equal(foes(KUT_KU), left(40));
  assert.equal(foes(RATHIAN), 0);
});

test("a monster met, no goal and with no part broken, is in the hunt's record unbeaten", () => {
  const t = hunt();
  monster(t, { em: RATHIAN, hp: 400 });
  t.home();
  const at = t.cpu.call(t.symbol("rf_hunts_recent"), [0]) >>> 0;
  const extra = t.cpu.call(t.symbol("rf_hunts_extra"), [at]) >>> 0;
  assert.deepEqual([...t.cpu.bytes(at + 0x24, 4)], [RATHIAN, 0, 0, 0]);
  assert.equal(t.cpu.u8(extra + 18), left(40));
});

test("an emergency's monster driven off is beaten if its hunt was won, unbeaten if it was lost", () => {
  for (const won of [true, false]) {
    let unpaid = true;
    const t = hunt({
      emergency: { on: () => true, aside: () => 0, unpaid: () => unpaid, second: () => RATHIAN },
    });
    monster(t, { em: RATHIAN, hp: 600 });
    if (won) unpaid = false;
    else t.cpu.setU8(QUEST + 6, 6); // the third faint
    t.cpu.setU8(QUEST, 1); // over
    t.frames();
    t.home();
    const at = t.cpu.call(t.symbol("rf_hunts_recent"), [0]) >>> 0;
    const extra = t.cpu.call(t.symbol("rf_hunts_extra"), [at]) >>> 0;
    assert.equal(t.cpu.u8(at + 17), 1, "the first hunt's clear");
    assert.deepEqual([...t.cpu.bytes(at + 0x24, 4)], [RATHIAN, 0, 0, 0]);
    assert.equal(t.cpu.u8(extra + 18), won ? BEATEN : left(60));
  }
});

test("a slot's next monster starts afresh, in a new body or the same one", () => {
  const t = hunt();
  monster(t, { hp: 0 });
  monster(t, { em: RATHIAN, hp: 700 });
  const foes = t.foes();
  assert.deepEqual([foes(KUT_KU), foes(RATHIAN)], [BEATEN, left(70)]);

  const repeat = hunt();
  monster(repeat, { hp: 300 });
  monster(repeat, { hp: 0 });
  monster(repeat); // the same body, up again
  assert.equal(repeat.foes()(KUT_KU), left(100));

  const left30 = hunt();
  monster(left30, { hp: 300 });
  remove(left30); // driven off
  assert.equal(left30.foes()(KUT_KU), left(30));

  const back = hunt();
  monster(back, { hp: 300 });
  remove(back);
  monster(back, { hp: 800 });
  monster(back, { hp: 0 });
  assert.equal(back.foes()(KUT_KU), BEATEN, "no stale reading of the one before");

  const gone = hunt();
  monster(gone, { hp: 300 });
  gone.cpu.setU8(MONSTER + 0x1d4, 3); // taken away, its pointer left behind
  gone.cpu.setU32(MONSTER + 4, 0);
  gone.frames(3);
  assert.equal(gone.foes()(KUT_KU), left(30));
});

test("several of a kind: the least of those still up, or beaten if none is", () => {
  const swarm = () => {
    const t = hunt();
    monster(t, { hp: 900 });
    monster(t, { nth: 1, hp: 200 });
    monster(t, { nth: 2, hp: 500 });
    return t;
  };
  assert.equal(swarm().foes()(KUT_KU), left(20));
  const one = swarm();
  monster(one, { nth: 1, hp: 0 });
  assert.equal(one.foes()(KUT_KU), left(50));
  const all = swarm();
  for (const nth of [0, 1, 2]) monster(all, { nth, hp: 0 });
  remove(all, 1); // its carcass gone
  assert.equal(all.foes()(KUT_KU), BEATEN);
});

test("an emergency's second hunt has its own monster's health", () => {
  const t = hunt({ emergency: { on: () => true, aside: () => 0 } });
  monster(t, { hp: 0 });
  remove(t);
  monster(t, { hp: 600 });
  assert.equal(t.foes()(KUT_KU), left(60));
});

test("a goal never met is unmet, and one only the quest's counts know is beaten", () => {
  const goals = (t: ReturnType<typeof hunt>) => {
    t.cpu.setU32(MANAGER + 0x1220 + PLACE * 4, 0);
    t.cpu.setU8(HEADER + 0x6a, 2);
    for (const [k, em] of [KUT_KU, RATHIAN].entries()) {
      t.cpu.setU32(HEADER + 0x6c + k * 8, 1);
      t.cpu.setU16(HEADER + 0x6c + k * 8 + 4, em);
    }
    t.cpu.setU8(CHUNKS + RATHIAN * MONSTER_CHUNK_SIZE + MULTIPLIER_SET_OFFSET, 1);
  };
  const t = hunt();
  goals(t);
  t.cpu.setU16(QUEST + 0x29c + KUT_KU * 2, 1);
  t.frames();
  const foes = t.foes();
  assert.deepEqual([foes(KUT_KU), foes(RATHIAN)], [BEATEN, UNMET]);
});

test("elites: some beaten, some not, both, beside the health", () => {
  for (const [elites, beaten, bits] of [
    [[YES, NO], [0], ELITE_BEATEN],
    [[YES, NO], [1], ELITE_UNBEATEN],
    [[YES, YES], [0], ELITE_BEATEN | ELITE_UNBEATEN],
    [[NO, NO], [0], 0],
    [[YES, NO], [0, 1], ELITE_BEATEN],
  ] as const) {
    for (const carcassGone of [false, true]) {
      const t = hunt({ eliteIs: (unit) => elites[BODIES.indexOf(unit)]! });
      for (const nth of [0, 1]) monster(t, { nth, hp: 500 });
      for (const nth of beaten) {
        monster(t, { nth, hp: 0 });
        if (carcassGone) remove(t, nth);
      }
      const foes = t.foes();
      assert.equal(foes(KUT_KU), (beaten.length === 2 ? BEATEN : left(50)) | bits);
      assert.equal(foes(RATHIAN), 0);
    }
  }
});

test("an elite never met is one: asked until it's known, and one that left is unbeaten", () => {
  let asked: number[] = [];
  let answer = UNKNOWN;
  const t = hunt({ eliteIs: (_unit, roll) => (asked.push(roll), answer) });
  monster(t, { hp: 700 });
  assert.ok(asked.length && !asked.includes(0));
  answer = NO;
  t.frames();
  asked = [];
  t.frames();
  assert.ok(asked.length && !asked.includes(1), "rolled once");
  answer = YES; // an emergency's, set up anew
  t.frames();
  asked = [];
  t.frames();
  assert.equal(asked.length, 0);
  remove(t);
  assert.equal(t.foes()(KUT_KU), left(70) | ELITE_UNBEATEN);
});

test("each elite of a body is counted once, whatever its roll", () => {
  let answer = YES;
  let caught = false;
  const t = hunt({ eliteIs: () => answer, captures: () => caught });
  monster(t);
  caught = true;
  t.frames(5);
  caught = false;
  monster(t); // the next, in the same body
  monster(t, { hp: 0 });
  answer = NO;
  monster(t);
  monster(t, { hp: 0 });
  t.page();
  const shown = t.press(BUTTON.l);
  assert.equal(shown[shown.indexOf("Elites slain or captured") - 1], "2");
});

test("the next quest starts with no monster's health", () => {
  const t = hunt();
  monster(t, { hp: 0 });
  t.home();
  t.cpu.setU32(MANAGER + 0x1220 + PLACE * 4, 0);
  t.depart(3);
  assert.equal(t.foes()(KUT_KU), 0);
});

const foesSaid = (sent: Buffer[]) => sent.filter((b) => magic(b) === "HSF1");
/** In a packet of health: its count's start and number, then 20 emIDs and 20 healths. */
const FOES_EM = 24;
const FOES_LEFT = 44;

/** `pair`, with a Kut-Ku the host runs, at `hp` of 1000 there and `copy` of 800 on the guest's. */
function foePair(
  o: { tells?: boolean; hp?: number; copy?: number; eliteIs?: (unit: number) => number } = {},
) {
  const p = pair(o);
  p.host.cpu.setU16(MONSTER + 0x41e, 1000);
  p.host.cpu.setU16(MONSTER + 0x2e4, o.hp ?? 400);
  p.guest.cpu.setU16(MONSTER + 0x41e, 800);
  p.guest.cpu.setU16(MONSTER + 0x2e4, o.copy ?? 760);
  p.talk();
  return p;
}

test("online, the console that runs a monster says its health, and the others take it", () => {
  const { host, guest } = foePair();
  assert.equal(guest.foes()(KUT_KU), left(40), "not its own copy's 95%");
  assert.equal(host.foes()(KUT_KU), left(40));
});

test("online, health is said once a second, and at once as a monster is beaten", () => {
  const { host, guest } = foePair();
  host.sent.length = guest.sent.length = 0;
  host.frames(90);
  guest.frames(90);
  assert.equal(foesSaid(host.sent).length, 3);
  assert.equal(foesSaid(guest.sent).length, 0, "it runs none");
  assert.equal(foesSaid(host.sent)[0]!.length, 64);
  while (foesSaid(host.sent).length) {
    host.sent.length = 0;
    host.frames();
  }
  host.cpu.setU16(MONSTER + 0x2e4, 0);
  host.frames(2); // the pad hook, which sends, runs before the quest's frame
  const said = foesSaid(host.sent);
  assert.deepEqual(
    said.map((b) => b[FOES_LEFT + PLACE]),
    [BEATEN],
  );
  guest.inbox.push({ mac: PEER_MAC, data: said[0]! });
  guest.frames();
  assert.equal(guest.foes()(KUT_KU), BEATEN);
});

test("online, a monster another console runs and never tells of is unknown, unless the quest has it beaten", () => {
  const unknown = foePair({ tells: false }).guest.foes();
  assert.deepEqual([unknown(KUT_KU), unknown.there(KUT_KU)], [0, true]);
  assert.equal(unknown.there(RATHIAN), false, "not on the quest");
  const slain = foePair({ tells: false });
  slain.guest.cpu.setU16(QUEST + 0x29c + KUT_KU * 2, 1);
  slain.guest.frames();
  assert.equal(slain.guest.foes()(KUT_KU), BEATEN);
  const dead = foePair({ tells: false, copy: 0 });
  assert.equal(dead.guest.foes()(KUT_KU), BEATEN);
  // Two of a kind, one slain and one not: the count says nothing of the other.
  const two = foePair({ tells: false });
  monster(two.guest, { nth: 1, hp: 0 });
  two.guest.cpu.setU16(QUEST + 0x29c + KUT_KU * 2, 1);
  two.guest.frames();
  assert.equal(two.guest.foes()(KUT_KU), 0);
});

test("online, one that leaves with its end never heard is beaten if the quest says so", () => {
  const { guest } = foePair({ hp: 50 });
  remove(guest);
  guest.cpu.setU16(QUEST + 0x29c + KUT_KU * 2, 1);
  guest.frames();
  assert.equal(guest.foes()(KUT_KU), BEATEN);
  const away = foePair({ hp: 50 });
  remove(away.guest);
  assert.equal(away.guest.foes()(KUT_KU), left(5), "nobody beat it");
});

test("online, one this console ran and left unbeaten isn't covered by another's that was beaten", () => {
  const { guest } = foePair({ hp: 50 }); // the host's, last heard at 5%
  monster(guest, { nth: 1, hp: 400 });
  guest.cpu.setU8(BODIES[1]! + 0x6db, 1);
  guest.frames();
  remove(guest, 1);
  remove(guest);
  guest.cpu.setU16(QUEST + 0x29c + KUT_KU * 2, 1);
  guest.frames();
  assert.equal(guest.foes()(KUT_KU), left(40));
});

test("online, a kill nobody told of is only put down to a monster that wasn't heard up since", () => {
  const slay = (t: ReturnType<typeof hunt>, n = 1) => {
    t.cpu.setU16(QUEST + 0x29c + KUT_KU * 2, n);
    t.frames();
  };
  // The one before it in the same body, whose end was missed: this one was heard after.
  const { host, guest, talk } = foePair({ hp: 50 });
  slay(guest);
  host.cpu.setU16(MONSTER + 0x2e4, 600);
  talk();
  assert.equal(guest.foes()(KUT_KU), left(60));

  // Beside one this console runs, up or gone, the host's was slain, an elite.
  for (const gone of [false, true]) {
    const two = foePair({ hp: 50, eliteIs: (unit) => (unit === MONSTER ? YES : NO) });
    monster(two.guest, { nth: 1, hp: 400 });
    two.guest.cpu.setU8(BODIES[1]! + 0x6db, 1);
    two.guest.frames();
    if (gone) for (const nth of [0, 1]) remove(two.guest, nth);
    slay(two.guest);
    assert.equal(two.guest.foes()(KUT_KU), left(40) | ELITE_BEATEN, `gone: ${gone}`);
  }
});

test("online, health said before a monster fell, and heard after, doesn't bring it back", () => {
  for (const next of [false, true]) {
    const { host, guest } = foePair({ hp: 50, eliteIs: () => YES });
    host.sent.length = 0;
    host.frames(30);
    const packet = foesSaid(host.sent)[0]!;
    let nth = packet.readUInt32LE(20) + 10;
    const hear = (health: number) => {
      const data = Buffer.from(packet);
      data.writeUInt32LE(++nth, 20);
      data[FOES_LEFT + PLACE] = health;
      guest.inbox.push({ mac: PEER_MAC, data });
      guest.frames();
    };
    for (const health of [BEATEN, 5, BEATEN]) hear(health);
    if (next) {
      guest.frames(60);
      for (const health of [30, BEATEN]) hear(health); // another in its body
    }
    guest.page();
    const shown = guest.press(BUTTON.l);
    assert.equal(shown[shown.indexOf("Elites slain or captured") - 1], next ? "2" : "1");
  }
});

test("online, a monster passing to another console is said by that one", () => {
  const { host, guest, talk } = foePair();
  host.cpu.setU8(MONSTER + 0x6db, 0);
  guest.cpu.setU8(MONSTER + 0x6db, 1);
  guest.cpu.setU16(MONSTER + 0x2e4, 200);
  talk();
  assert.equal(host.foes()(KUT_KU), left(25), "200 of the guest's 800");
  assert.equal(guest.foes()(KUT_KU), left(25));
});

test("online, health of another quest, from nobody on it, the wrong size, late, repeated or out of range isn't taken", () => {
  const { host, guest } = foePair();
  host.sent.length = 0;
  host.frames(30);
  const packet = foesSaid(host.sent)[0]!;
  let nth: number = packet.readUInt32LE(20) + 10;
  const hear = (edit: (b: Buffer) => void, mac = PEER_MAC, bytes = packet.length) => {
    const data = Buffer.alloc(Math.max(bytes, packet.length));
    packet.copy(data);
    data.writeUInt32LE(++nth, 20);
    data[FOES_LEFT + PLACE] = 9;
    edit(data);
    guest.inbox.push({ mac, data: data.subarray(0, bytes) });
    guest.frames();
  };
  hear((b) => b.writeUInt16LE(99, 4));
  hear((b) => b.fill(0x55, 6, 14));
  hear(() => {}, [2, 0, 0, 0, 0, 1]);
  hear(() => {}, PEER_MAC, packet.length - 1);
  hear(() => {}, PEER_MAC, packet.length + 4);
  hear(() => {}, PEER_MAC, 16);
  hear((b) => (b[FOES_LEFT + PLACE] = UNMET));
  hear((b) => (b[FOES_LEFT + PLACE] = 0xff));
  hear((b) => (b[FOES_LEFT + PLACE] = 0));
  hear((b) => (b[FOES_EM + PLACE] = RATHIAN));
  hear((b) => (b[FOES_EM + PLACE] = 0xff));
  hear((b) => b.writeUInt32LE(1, 20)); // late
  hear((b) => b.writeUInt32LE(packet.readUInt32LE(20), 20)); // a copy
  hear((b) => {
    // Another slot's, which has nobody in it.
    b[FOES_LEFT + PLACE] = 0;
    b[FOES_EM + 19] = KUT_KU;
    b[FOES_LEFT + 19] = 9;
  });
  assert.equal(guest.foes()(KUT_KU), left(40));
});

test("online, a console's count started over is taken, and late ones from before it aren't", () => {
  const { host, guest } = foePair();
  host.sent.length = 0;
  host.frames(30);
  const packet = foesSaid(host.sent)[0]!;
  const hear = (since: number, nth: number, health: number) => {
    const data = Buffer.from(packet);
    data.writeUInt32LE(since, 16);
    data.writeUInt32LE(nth, 20);
    data[FOES_LEFT + PLACE] = health;
    guest.inbox.push({ mac: PEER_MAC, data });
    guest.frames();
  };
  hear(0x7777, 1, 7);
  hear(packet.readUInt32LE(16), 1000, 20);
  assert.equal(guest.foes()(KUT_KU), 7);
});

test("online, a hunter alone reads every monster", () => {
  const t = hunt({ online: true });
  t.cpu.setU8(SAVE + 0x30 + 0x8c, 0); // nobody else
  monster(t, { hp: 300 });
  assert.equal(t.foes()(KUT_KU), left(30));
});
