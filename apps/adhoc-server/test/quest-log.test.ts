import assert from "node:assert/strict";
import { test } from "node:test";

import { ABANDONED, CLEARED, COUNTERS, FAILED } from "../src/hunts.js";
import { hallGroup } from "../src/hall.js";
import { Hub, type Link } from "../src/hub.js";
import { gameLabels, pactNames, questLabel, weaponLabel } from "../src/labels.js";
import { HEADER, LINK_MAGIC } from "../src/link.js";
import { BEACON_BSSID, INIT_PDP, OPCODE_CONNECT, OPCODE_LOGIN } from "../src/protocol.js";
import {
  HST1,
  HST2,
  LINES_PER_MINUTE,
  PACT_FAILED,
  QuestLog,
  REPORT,
  REPORT_SIZE,
  REPORT_VERSION,
  SECOND_WIND,
  SILENT_MS,
  VOTE_LOST,
  heldWeapon,
  isQuestPacket,
  readReport,
  readStats,
} from "../src/quest-log.js";
import { Clock, World } from "./linked.js";

const A = "020000000001";
const WHO = `${A} "Garussy"`;
const HALL = "MHP2Q001";
/** A Dream Within a Dream's like: quest 3103, which has a name. */
const QUEST = 3103;
const NARGA_SCALE = 611;
const pacts = gameLabels().pacts;
const EXHAUSTED = pacts.findIndex((name) => name.startsWith("Exhausted"));

const STATS = ["damage", "element", "small", "fixed", ...COUNTERS];

/** A disc's hunt statistics (hunt-stats.c's `struct packet`), with these counters. */
function stats(of: Record<string, number>, { magic = HST2, quest = QUEST } = {}): Uint8Array {
  const n = magic === HST1 ? STATS.indexOf("elites") : STATS.length;
  const out = new Uint8Array(32 + n * 4);
  const view = new DataView(out.buffer);
  view.setUint32(0, magic, true);
  view.setUint16(4, quest, true);
  STATS.slice(0, n).forEach((name, k) => view.setUint32(32 + k * 4, of[name] ?? 0, true));
  return out;
}

type Card = [
  penalty: number,
  reward: number,
  type: number,
  amount: number,
  id: number,
  zenny: number,
];
const JACKPOT_CARD: Card = [EXHAUSTED, 4, 0xff, 6, NARGA_SCALE, 4000];
const ZENNY_CARD: Card = [0, 0, 0, 0, 0xffff, 800];
const DRAWS_CARD: Card = [1, 1, 0, 2, 0xffff, 0];
const CARDS = [ZENNY_CARD, DRAWS_CARD, JACKPOT_CARD];

function report(
  o: Partial<
    Record<
      | "quest"
      | "result"
      | "left"
      | "state"
      | "failed"
      | "taken"
      | "holding"
      | "paid"
      | "flags"
      | "lent"
      | "version",
      number
    >
  > & { cards?: Card[] } = {},
): Uint8Array {
  const out = new Uint8Array(REPORT_SIZE);
  const all = new DataView(out.buffer);
  all.setUint32(0, LINK_MAGIC, true);
  out[4] = REPORT;
  const view = new DataView(out.buffer, HEADER);
  view.setUint16(0, o.quest ?? QUEST, true);
  out.set([o.version ?? REPORT_VERSION, o.result ?? ABANDONED], HEADER + 2);
  view.setInt32(4, o.left ?? 90_000 - 432 * 30, true);
  view.setInt32(8, 12_000, true);
  view.setUint16(12, 1, true);
  out.set([7, 3, 1, 0, 2, 3, o.state ?? 0, o.failed ?? 0, o.lent ?? 0], HEADER + 14);
  view.setUint32(24, 20261227, true);
  out.set(Buffer.from("EU"), HEADER + 28);
  out.set([o.taken ?? 0, o.holding ?? o.taken ?? 0, o.paid ?? 0, o.flags ?? 0], HEADER + 32);
  view.setUint32(36, 0x15, true);
  (o.cards ?? CARDS).forEach(([penalty, reward, type, amount, id, zenny], k) => {
    const at = 40 + 12 * k;
    out.set([penalty, reward, type, amount], HEADER + at);
    view.setUint16(at + 4, id, true);
    view.setUint32(at + 8, zenny, true);
  });
  return out;
}

function setup() {
  const lines: string[] = [];
  let now = 1_000_000;
  const quests = new QuestLog({ log: (line) => lines.push(line), now: () => now });
  return {
    quests,
    say: (payload: Uint8Array, hall = HALL) => quests.packet(A, WHO, hall, payload),
    tick: (ms: number) => void (now += ms),
    /** The lines since, without the quest and hunter they all start with. */
    took: () =>
      lines.splice(0).map((line) => {
        const start = /^quest \S+ \d+( "[^"]*")?: \S+ "[^"]*" /.exec(line);
        assert.ok(start, line);
        return line.slice(start[0].length);
      }),
    lines,
  };
}

test("only a hunt statistics packet or a REPORT is one", () => {
  assert.ok(isQuestPacket(stats({})) && isQuestPacket(stats({}, { magic: HST1 })));
  assert.ok(isQuestPacket(report()));
  const other = report();
  other[4] = 17;
  assert.ok(!isQuestPacket(other), "a PACT");
  assert.ok(!isQuestPacket(new Uint8Array(3)));
  assert.equal(readStats(stats({}).subarray(0, 60)), undefined, "cut short");
  assert.equal(readReport(report().subarray(0, REPORT_SIZE - 1)), undefined, "cut short");
  assert.equal(readReport(report({ version: REPORT_VERSION + 1 })), undefined, "another version");
  assert.equal(readStats(stats({ elites: 2 }))!.stats.elites, 2);
  assert.equal(readStats(stats({}, { magic: HST1 }))!.stats.elites, 0, "an older disc's has none");
});

test("a faint is logged as it comes, once, with the quest and the hunter", () => {
  const s = setup();
  s.say(stats({ time: 300 }));
  s.say(stats({ time: 3000, faints: 1 }));
  s.say(stats({ time: 3030, faints: 1 }));
  assert.deepEqual(s.lines, [
    `quest ${HALL} ${questLabel(QUEST)}: ${WHO} fainted 1:40 in (1 so far)`,
  ]);
  s.took();
  s.say(stats({ time: 6000, faints: 2 }));
  assert.deepEqual(s.took(), ["fainted 3:20 in (2 so far)"]);
});

test("faints from before the server heard of the quest aren't told as new, but count at its end", () => {
  const s = setup();
  s.say(stats({ time: 3000, faints: 2 }));
  assert.deepEqual(s.took(), []);
  s.quests.end(A);
  assert.match(s.took()[0]!, /^done after 1:40: faints 2; damage 0 /);
});

test("a disc that sends both statistics packets is counted by the newer; an older one by its own", () => {
  const s = setup();
  s.say(stats({ time: 30, elites: 1 }));
  s.say(stats({ time: 30 }, { magic: HST1 }));
  s.quests.end(A);
  assert.match(s.took()[0]!, /elites 1/);
  s.say(stats({ time: 30 }, { magic: HST1 }));
  s.say(stats({ time: 60, faints: 1 }, { magic: HST1 }));
  assert.deepEqual(s.took(), ["fainted 0:02 in (1 so far)"]);
});

test("a quest is over with another one, the same one from the start, another hall, or silence", () => {
  const s = setup();
  const done = () => s.took().filter((line) => line.startsWith("done")).length;
  s.say(stats({ time: 300 }));
  s.say(stats({ time: 30 }));
  assert.equal(done(), 1, "the same quest again");
  s.say(stats({ time: 60 }, { quest: 1 }));
  assert.equal(done(), 1, "another");
  s.say(stats({ time: 90 }, { quest: 1 }), "MHP2Q002");
  assert.equal(done(), 1, "another hall");
  s.tick(SILENT_MS - 1);
  s.quests.sweep();
  assert.equal(done(), 0);
  s.tick(1);
  s.quests.sweep();
  assert.equal(done(), 1, "silence");
  s.quests.end(A);
  assert.equal(done(), 0, "nothing left to end");
  s.say(stats({ time: 90 }, { quest: 0 }));
  s.say(report({ quest: 0 }));
  assert.equal(s.quests.size, 0, "the quest's file isn't read yet");
});

test("a REPORT says what they went out with, what they sealed, and what the pacts paid", () => {
  const s = setup();
  s.say(report());
  const weapon = weaponLabel(7, 1);
  assert.match(weapon, /^Long Sword /);
  assert.deepEqual(s.took(), [`out with ${weapon}, Whetstone 20261227 EU`]);
  assert.deepEqual(heldWeapon(report()), { kind: 7, name: weapon });
  assert.equal(heldWeapon(stats({})), undefined);
  s.say(report({ taken: 0b101 }));
  s.say(report({ taken: 0b101 }));
  assert.deepEqual(s.took(), [
    `sealed #0 ${pacts[0]} for 800z; #${EXHAUSTED} ${pacts[EXHAUSTED]} for HvnlyNargaScale x6 and 4000z; pact perks 0x15`,
  ]);
  s.say(report({ taken: 0b101, paid: 0b100, state: 2, result: CLEARED }));
  s.quests.end(A);
  assert.deepEqual(s.took(), [
    "done: cleared, 42:48 left; 12000z; the party of 3 slew 1, captured 0, broke 2 parts; " +
      "pacts paid 800z, HvnlyNargaScale x6, 4000z",
  ]);
});

test("a lost jackpot is logged with why, and its reward as not paid", () => {
  for (const [flags, why] of [
    [1, "lost the jackpot to a faint"],
    [2, "lost the jackpot to a bounce"],
    [3, "gets no pay: a pact wasn't met"],
  ] as const) {
    const s = setup();
    s.say(report({ taken: 0b110 }));
    s.took();
    s.say(report({ taken: 0b110, flags }));
    s.say(report({ taken: 0b110, flags }));
    assert.deepEqual(s.took(), [why]);
    s.say(report({ taken: 0b110, flags, state: 2, result: CLEARED }));
    s.quests.end(A);
    assert.match(s.took()[0]!, /; pacts paid 2 more quest rewards, not HvnlyNargaScale x6, 4000z$/);
  }
});

test("no pay after the jackpot was lost is logged too", () => {
  const s = setup();
  s.say(report({ taken: 0b110, flags: 1 }));
  s.took();
  s.say(report({ taken: 0b110, flags: 3 }));
  assert.deepEqual(s.took(), ["gets no pay: a pact wasn't met"]);
});

test("a zenny jackpot that's lost, and pacts no longer held, aren't paid", () => {
  const s = setup();
  const cards: Card[] = [ZENNY_CARD, DRAWS_CARD, [EXHAUSTED, 4, 0, 0, 0xffff, 40_000]];
  s.say(report({ cards, taken: 0b111, holding: 0b110, flags: 1, state: 2, result: CLEARED }));
  s.quests.end(A);
  assert.match(s.took().at(-1)!, /; pacts paid 2 more quest rewards, not 800z, 40000z$/);
});

test("Second Wind and a lost vote are logged once", () => {
  const s = setup();
  s.say(report({ taken: 0b100 }));
  s.took();
  s.say(report({ taken: 0b100, flags: SECOND_WIND }));
  s.say(report({ taken: 0b100, flags: SECOND_WIND }));
  assert.deepEqual(s.took(), ["kept the jackpot with Second Wind"]);
  s.say(report({ taken: 0b100, flags: SECOND_WIND | 1 }));
  assert.deepEqual(s.took(), ["lost the jackpot to a faint"], "the second faint");
  const lost = setup();
  lost.say(report());
  lost.say(report({ flags: VOTE_LOST }));
  lost.say(report({ flags: VOTE_LOST }));
  assert.deepEqual(lost.took().slice(1), ["lost the pact vote: no pacts"]);
});

test("a kept jackpot's zenny is paid, though its item found no room", () => {
  const s = setup();
  s.say(report({ taken: 0b100, state: 2, result: CLEARED }));
  s.quests.end(A);
  assert.match(s.took().at(-1)!, /; pacts paid 4000z, not HvnlyNargaScale x6$/);
});

test("a quest a pact failed says so, not that time was up", () => {
  const s = setup();
  s.say(report({ taken: 1 }));
  s.took();
  s.say(report({ taken: 1, result: FAILED, failed: 5, left: 0, flags: PACT_FAILED }));
  s.quests.end(A);
  const [failed, done] = s.took();
  assert.equal(failed, "a pact failed the quest");
  assert.match(done!, /^done: failed by a pact, 0:00 left/);
});

test("what a quest first heard of part way had lost is said as earlier", () => {
  const s = setup();
  s.say(report({ taken: 0b100, flags: 1 }));
  assert.equal(s.took().at(-1), "earlier: lost the jackpot to a faint");
});

test("how a quest ended", () => {
  const how = (o: Parameters<typeof report>[0]) => {
    const s = setup();
    s.say(report({ taken: 1, ...o }));
    s.quests.end(A);
    return /^done: (.*?), \d+:\d\d left/.exec(s.took().at(-1)!)![1];
  };
  assert.equal(how({}), "left while it was under way (abandoned, or cut off)");
  assert.equal(how({ state: 2, result: CLEARED }), "cleared");
  assert.equal(how({ state: 1, result: ABANDONED }), "completed, gone before the rewards");
  assert.equal(how({ state: 2, result: ABANDONED }), "completed, gone before the rewards");
  // A failed quest's state stays 0.
  assert.equal(how({ result: FAILED, failed: 6 }), "failed on faints");
  assert.equal(how({ result: FAILED, failed: 5, left: 0 }), "failed out of time");
  assert.equal(how({ result: FAILED, left: 0 }), "failed out of time");
  assert.equal(how({ result: ABANDONED, failed: 3 }), "failed (the game's reason 3)");
});

test("the zenny is said only of a cleared quest: another pays none", () => {
  const s = setup();
  s.say(report({ state: 2, result: CLEARED }));
  s.quests.end(A);
  assert.match(s.took().at(-1)!, / left; 12000z; /);
  s.say(report({ result: FAILED, failed: 6 }));
  s.quests.end(A);
  assert.doesNotMatch(s.took().at(-1)!, /12000z/);
});

test("a player's packets log at most LINES_PER_MINUTE lines a minute", () => {
  const s = setup();
  for (let k = 0; k < 100; k++) s.say(stats({ time: 30 + k, faints: k }));
  assert.equal(s.took().length, LINES_PER_MINUTE);
  s.quests.end(A);
  assert.match(s.took()[0]!, /^done after /, "how it went isn't left out");
  for (let k = 0; k < 100; k++) {
    s.say(stats({ time: 30 }));
    s.quests.end(A);
  }
  assert.equal(s.took().length, LINES_PER_MINUTE - 1);
  s.tick(60_000);
  s.say(stats({ time: 30 }));
  s.say(stats({ time: 200, faints: 200 }));
  assert.equal(s.took().length, 1);
});

test("hunts under way go on in the process that takes over; an older one hands none over", () => {
  const old = setup();
  old.say(stats({ time: 30 }));
  const next = setup();
  next.quests.takeOver(undefined);
  next.quests.takeOver(structuredClone(old.quests.handOver()));
  next.say(stats({ time: 60, faints: 1 }));
  assert.deepEqual(next.took(), ["fainted 0:02 in (1 so far)"]);
});

test("the pacts' names come from pact.c, numbered as its enum", () => {
  assert.equal(new Set(pacts).size, pacts.length, "each apart from the rest");
  assert.ok(pacts.every((name) => name));
  assert.ok(EXHAUSTED > 0);
  assert.throws(() => pactNames("enum { A, PENALTIES };"), /0 penalties/);
});

class Sink implements Link {
  constructor(readonly ip?: string) {}
  send() {}
  close() {}
}
const mac = Buffer.from(A, "hex");

function loginBytes() {
  const login = new Uint8Array(144);
  login[0] = OPCODE_LOGIN;
  login.set(mac, 1);
  login.set(Buffer.from("Garussy"), 7);
  login.set(Buffer.from("WHST00002"), 135);
  return login;
}

function connectBytes(group: string) {
  const connect = new Uint8Array(9);
  connect[0] = OPCODE_CONNECT;
  connect.set(Buffer.from(group), 1);
  return connect;
}

/** A hub with a quest log, and a player in `group` with a relay socket, saying `payload` to the beacon. */
function inHub(group: string, { relay = "10.0.0.1", older = "" } = {}) {
  const lines: string[] = [];
  const log = (line: string) => void lines.push(line);
  const hub = new Hub({ flushMs: 0, log, quests: new QuestLog({ log }) });
  const login = loginBytes();
  // Another player's PPSSPP on the same MAC, logged in before.
  const other = new Sink(older);
  if (older) {
    hub.open("ctl", other);
    hub.data(other, login);
  }
  const ctl = new Sink("10.0.0.1");
  hub.open("ctl", ctl);
  hub.data(ctl, login);
  const connect = connectBytes(group);
  hub.data(ctl, connect);
  if (older) hub.data(other, connect);
  const po = new Sink(relay);
  hub.open("po", po);
  const init = new Uint8Array(24);
  new DataView(init.buffer).setInt32(0, INIT_PDP, true);
  init.set(mac, 4);
  new DataView(init.buffer).setUint16(12, 20109, true);
  hub.data(po, init);
  const say = (payload: Uint8Array) => {
    const out = new Uint8Array(14 + payload.length);
    out.set(BEACON_BSSID, 0);
    new DataView(out.buffer).setUint16(8, 20109, true);
    new DataView(out.buffer).setUint32(10, payload.length, true);
    out.set(payload, 14);
    hub.data(po, out);
  };
  return { hub, ctl, other, say, quests: () => lines.filter((line) => line.startsWith("quest ")) };
}

test("the hub logs a hall's quests under the hunter's name, and ends them as they leave", () => {
  const h = inHub(hallGroup(1));
  h.say(stats({ time: 30 }));
  h.say(stats({ time: 60, faints: 1 }));
  assert.match(h.quests()[0]!, /^quest MHP2Q001 3103 .*: 020000000001 "Garussy" fainted 0:02 in/);
  h.hub.closed(h.ctl);
  assert.match(h.quests()[1]!, / done after 0:02: faints 1;/);
});

test("on a shared MAC, another login's quest isn't logged as this one's", () => {
  const faints = (relay: string) => {
    const h = inHub(hallGroup(1), { relay, older: "10.0.0.2" });
    h.say(stats({ time: 30 }));
    h.say(stats({ time: 60, faints: 1 }));
    return h.quests().length;
  };
  assert.equal(faints("10.0.0.1"), 1);
  assert.equal(faints("10.0.0.2"), 0);
});

test("an older login on the MAC that ends leaves the newer one's quest under way", () => {
  const h = inHub(hallGroup(1), { older: "10.0.0.2" });
  h.say(stats({ time: 30 }));
  h.hub.closed(h.other);
  assert.deepEqual(h.quests(), []);
  h.say(stats({ time: 60, faints: 1 }));
  assert.match(h.quests()[0]!, / fainted 0:02 in/);
});

test("a quest on another server goes on over a break of the link to it", () => {
  const lines: string[] = [];
  const quests = new QuestLog({ log: (line) => lines.push(line) });
  const world = new World(2, new Clock(), (server) => (server ? {} : { quests }));
  const ctl = world.open("ctl", 1);
  world.data(ctl, loginBytes());
  world.data(ctl, connectBytes(hallGroup(1)));
  const say = (o: Record<string, number>) => quests.packet(A, WHO, hallGroup(1), stats(o));
  say({ time: 30 });
  world.part(0, 1);
  assert.deepEqual(lines, []);
  world.join(0, 1);
  say({ time: 90, faints: 1 });
  assert.match(lines[0]!, / fainted 0:03 in/);
  // Leaving the hall there still ends it.
  world.closed(ctl);
  world.settle();
  assert.match(lines[1]!, / done after 0:03/);
});

test("the hub logs no quests from the village", () => {
  const h = inHub("POKKE");
  h.say(stats({ time: 30 }));
  h.say(stats({ time: 60, faints: 1 }));
  h.hub.closed(h.ctl);
  assert.deepEqual(h.quests(), []);
});

test("a hunter lost in the middle of a quest is said to be, and to be back; it's the hub that ends it", () => {
  const s = setup();
  s.quests.lost(A, WHO, "lost their connection");
  assert.deepEqual(s.took(), [], "on no quest");
  s.say(stats({ time: 30 }));
  s.took();
  s.quests.lost(A, WHO, "lost their connection");
  s.quests.lost(A, WHO, "lost their connection");
  assert.deepEqual(s.took(), ["lost their connection"]);
  s.tick(SILENT_MS + 5000);
  s.quests.sweep();
  assert.deepEqual(s.took(), []);
  s.say(stats({ time: 60 }));
  s.say(stats({ time: 90 }));
  assert.deepEqual(s.took(), ["back after 1:45"]);
  s.tick(SILENT_MS);
  s.quests.sweep();
  assert.match(s.took()[0]!, /^done after 0:03/, "as for any other from then on");
});

test("another player on a lost hunter's MAC isn't them back, nor is their quest over with the lost one's", () => {
  const s = setup();
  s.say(stats({ time: 30 }));
  s.quests.lost(A, WHO, "lost their connection");
  s.took();
  s.quests.packet(A, `${A} "Somebody"`, HALL, stats({ time: 30 }));
  const [done, ...rest] = s.took();
  assert.match(done!, /^done/, "the lost one's");
  assert.ok(!rest.some((line) => line.startsWith("back")));
  s.quests.gone(A, WHO);
  assert.deepEqual(s.took(), []);
});

test("one gone once their quest is over is done, not lost", () => {
  for (const [how, r] of [
    ["cleared", report({ state: 2, result: CLEARED })],
    ["failed", report({ failed: 6 })],
  ] as const) {
    const s = setup();
    s.say(r);
    s.took();
    s.quests.lost(A, WHO, "lost their connection");
    const lines = s.took();
    assert.equal(lines.length, 1);
    assert.match(lines[0]!, new RegExp(`^done.*${how}`));
  }
});
