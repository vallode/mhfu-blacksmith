/**
 * Hunt rejoin (blob/hunt-rejoin.c) on the CPU: Anna's game (player 0) in the
 * middle of a quest with Bobby (1) and Carla (2). What's shown of a lost
 * connection, and its signing in again; the party tests (scripts/hunt) have
 * the rest, with whole games.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects } from "../src/blob/link.js";
import { HUNT_REJOIN_OBJECTS } from "../src/blob/hunt-rejoin-object.js";
import { HOOK } from "../src/patches/game-hooks.js";
import { HUD, NET_EXTERNS_AT, bootBlob, netShareObjects, stubAll } from "./game.js";

const CODE = 0x08a80000;
/** The game's functions it calls here, and those it only names. */
const FUNCTIONS = [
  ...["rf_rejoin_meet", "rf_rejoin_close", "rf_rejoin_gossip_site", "rf_rejoin_unload"],
  ...["rf_rejoin_gear", "rf_rejoin_motions", "rf_rejoin_unmotion", "rf_rejoin_pending"],
  ...["rf_rejoin_destroy", "rf_rejoin_create", "rf_rejoin_monster", "rf_rejoin_hear"],
  ...["rf_rejoin_plate", "rf_hall_netconf", "rf_hall_peer_list", "rf_ghost_disconnect"],
  ...["sceNetAdhocctlJoin", "sceNetAdhocctlGetState", "rf_fill", "rf_window", "rf_print"],
  ...["rf_spawn_record", "rf_rejoin_adhoc_term", "rf_rejoin_adhoc_init"],
  ...[
    "sceNetAdhocGetPdpStat",
    "rf_rejoin_packet_site",
    "rf_rejoin_settle_site",
    "rf_rejoin_news_site",
  ],
] as const;
type Name = (typeof FUNCTIONS)[number];
const AT = Object.fromEntries(FUNCTIONS.map((n, k) => [n, CODE + k * 0x10])) as Record<
  Name,
  number
>;
/** Globals holding pointers, then what they point at. */
const [SESSION, STORES, LINKS, FILES] = [0x09100000, 0x09101000, 0x09102000, 0x09103000];
const [WHO, PLAYERS, UNITS, MEMBERS] = [0x09104000, 0x09110000, 0x09120000, 0x09130000];
const [QUEST, HEADER, MONSTERS, PRINTER] = [0x09140000, 0x09150000, 0x09160000, 0x09170000];
const [TASK, STATE, CTRL, MENU] = [0x09180000, 0x09190000, 0x091a0000, 0x091b0000];
const EXTERNS = {
  ...NET_EXTERNS_AT,
  ...AT,
  ...{ rf_rejoin_session: SESSION, rf_rejoin_stores: STORES, rf_rejoin_links: LINKS },
  ...{ rf_rejoin_files: FILES, rf_game_task: TASK, rf_who_plate_colours: WHO + 0x40 },
  ...{ rf_who_players: WHO, rf_who_units: WHO + 4, rf_who_members: WHO + 8 },
  ...{ rf_quest: WHO + 12, rf_monsters: WHO + 16, rf_printer: WHO + 20 },
};
const [HERE, GONE] = [3, 6];
const [WHOLE, APART, LINKING, READY, BACK, LEFT] = [0, 1, 2, 4, 5, 6];
const VERSION = 1;
const GOAL_MET = 0x20;
const HRJ0 = 0x304a5248;
const HRJ1 = 0x314a5248;
const HRJ2 = 0x324a5248;
/** Whetstone's server, whose PINGS these stand for. */
const SERVER = Buffer.from([0x3e, 0x5d, 0x1a, 0xbe, 0x7b, 0xd8]);
const UNIT = 0x09200000;
const ENDLESS = CODE + 0x1000;
/** pact.c's part in it. */
const PACTS = {
  rf_pact_deal: CODE + 0x1010,
  rf_pact_deal_late: CODE + 0x1020,
  rf_pact_captured: CODE + 0x1030,
};
/** perks-starter.c's word that Early Delivery brought the supplies. */
const EARLY = 0x091c0000;
/** The quest's reward, what a faint costs, and its first goal: 5 of monster 7 to slay. */
const [REWARD, PENALTY, GOAL] = [QUEST + 0x14, QUEST + 0x18, QUEST + 0x728];
const mac = (n: number) => Buffer.from([0, 2, 3, 4, 5, n]);
const NAMES = ["Anna", "Bobby", "Carla"];
/** The net state's word of a disconnect heard. */
const EVENTS = NET_EXTERNS_AT.rf_net_link + 0x10;
const HEARD_DISCONNECT = 4;

/** The game of who's at `own`; `bobby` is who's at `him`. */
function hunt({
  own = 0,
  him = 1,
  endless = false,
  early = false,
  pacts = false,
  old = [] as number[],
} = {}) {
  const both = (1 << own) | (1 << him);
  const g = bootBlob({
    objects: [...decodeObjects(HUNT_REJOIN_OBJECTS), ...netShareObjects()],
    externs: {
      ...{ ...EXTERNS, rf_supplies_early: EARLY },
      ...(endless && { rf_endless_on: ENDLESS }),
      ...(pacts && PACTS),
    },
  });
  const { cpu, arg } = g;
  stubAll(cpu, FUNCTIONS.map((n) => AT[n])); // prettier-ignore
  [PLAYERS, UNITS, MEMBERS, QUEST, MONSTERS, PRINTER].forEach((at, k) =>
    cpu.setU32(WHO + k * 4, at),
  );
  cpu.setU32(NET_EXTERNS_AT.rf_net_state, STATE);
  cpu.setU32(STATE + NET_EXTERNS_AT.rf_net_online, 1);
  cpu.setU8(NET_EXTERNS_AT.rf_net_link, 1);
  cpu.setU8(NET_EXTERNS_AT.rf_net_link + 5, 4);
  cpu.write(TASK + 0x20, Buffer.from("game_task\0"));
  cpu.setU32(QUEST + 0x4c, HEADER);
  cpu.setU32(SESSION + 0x1c, 1);
  cpu.setU8(SESSION + 0x21, 4);
  cpu.setU8(SESSION + 0x22, 3);
  cpu.setU8(SESSION + 0x23, own);
  const state = (n: number, is: number) => cpu.setU8(SESSION + 0x68 + n, is);
  NAMES.forEach((name, n) => {
    cpu.write(SESSION + 0x24 + n * 16, mac(n));
    cpu.write(MEMBERS + 0xbc8 + n * 0xc8, Buffer.from(`${name}\0`, "utf16le"));
    state(n, HERE);
  });

  cpu.setU32(EARLY, Number(early));
  if (endless) cpu.native.set(ENDLESS, () => 1);
  /** The seeds of the pacts it was handed, and the monsters it was told were captured. */
  const pact = { late: [] as number[], captured: [] as number[] };
  cpu.native.set(PACTS.rf_pact_deal, () => 0);
  cpu.native.set(PACTS.rf_pact_deal_late, () => (pact.late.push(cpu.u32(arg(0))), 0));
  cpu.native.set(PACTS.rf_pact_captured, () => (pact.captured.push(arg(0)), 0));
  cpu.native.set(EXTERNS.rf_net_ether, () => 0);
  cpu.native.set(AT.sceNetAdhocGetPdpStat, () => (cpu.setU32(arg(0), 0), 0));
  const net = { down: false };
  cpu.native.set(EXTERNS.rf_net_pdp_create, () => (net.down ? 0x80410001 : 1));
  cpu.native.set(EXTERNS.rf_net_pdp_delete, () => 0);
  let hunt = 0;
  const said: number[] = [];
  /** The versions it said it has the rejoin in. */
  const able: number[] = [];
  let [tells, faints, gone, late] = [0, 0, 0, 0];
  cpu.native.set(EXTERNS.rf_net_pdp_send, () => {
    if (cpu.u32(arg(3)) === HRJ0) (able.push(cpu.u8(arg(3) + 9)), (hunt = cpu.u32(arg(3) + 4)));
    else if (cpu.u32(arg(3)) === HRJ1)
      (said.push(cpu.u8(arg(3) + 15)), (gone = cpu.u8(arg(3) + 16)), (hunt = cpu.u32(arg(3) + 4)));
    else if (cpu.u32(arg(3)) === HRJ2)
      (tells++, (faints = cpu.u8(arg(3) + 12)), (late = cpu.u8(arg(3) + 10)));
    return 0;
  });
  const inbox: { from: Buffer; data: Buffer }[] = [];
  cpu.native.set(EXTERNS.rf_net_pdp_recv, () => {
    if (net.down) return 0x80410001;
    const next = inbox.shift();
    if (!next) return 0x80410709;
    cpu.write(arg(1), next.from);
    cpu.write(arg(3), next.data);
    cpu.setU32(arg(4), next.data.length);
    return 0;
  });
  const lines: string[] = [];
  cpu.native.set(AT.rf_print, () => (lines.push(cpu.string(arg(4))), 0));
  g.init();

  /** Whether it's still on the loading screen, though the party has met. */
  const loading = { on: false };
  let heard = 0;
  /** One second at a time: what comes in, then the frames. */
  const seconds = (count: number, comes: () => void) => {
    for (let k = 0; k < count * 2; k++) {
      comes();
      for (let f = 0; f < 15; f++) {
        g.hook(HOOK.pad, CTRL);
        if (!loading.on) g.hook(HOOK.questFrame, HUD);
      }
    }
  };
  return {
    ...{ cpu, state, seconds, said, able, net, pact, loading },
    tells: () => tells,
    hooks: (args: number) => g.hook(8, args),
    /** The features' shared socket's number. */
    shares: (id: number) => cpu.setU32(g.symbol("rf_net_sock"), id),
    /** The features' shared socket, as they count it: another number is a new one to them. */
    opened: () => cpu.u32(g.symbol("rf_net_opened")),
    reopens: () => cpu.setU32(g.symbol("rf_net_opened"), cpu.u32(g.symbol("rf_net_opened")) + 1),
    /** The game itself hears another, whose disc may say nothing. */
    hears: (n: number) => cpu.setU32(SESSION + 0xe0 + n * 4, ++heard),
    /** Those it last said have left. */
    gone: () => gone,
    /** Whether Anna's copy last said the supplies are still to come. */
    late: () => !!late,
    /** The faints Anna's copy last said it had. */
    faints: () => faints,
    /** A pact or an elite moves the reward and what a faint costs, as they say it. */
    moves: (reward: number, penalty: number) => {
      const was = cpu.u32(REWARD);
      cpu.setU32(REWARD, reward);
      cpu.setU32(PENALTY, penalty);
      cpu.call(g.symbol("rf_rejoin_zenny_moved"), [was]);
    },
    /** The server's PINGS, and that the others' discs have this too, but for those of `old`. */
    ping: () => {
      inbox.push({ from: SERVER, data: Buffer.alloc(16) });
      for (const n of [0, 1, 2]) {
        if (n === own || old.includes(n)) continue;
        const data = Buffer.alloc(12);
        data.writeUInt32LE(HRJ0, 0);
        data.writeUInt32LE(hunt, 4);
        data.set([n, VERSION], 8);
        inbox.push({ from: mac(n), data });
      }
    },
    /** Bobby's word, as he has Anna and himself or not, and that the game heard him. */
    bobby: (stage = APART, have = both, who = him, left = 0, hears = both, version = VERSION) => {
      const data = Buffer.alloc(20);
      data.writeUInt32LE(HRJ1, 0);
      data.writeUInt32LE(hunt, 4);
      data.set([who, have, hears, stage, left, version], 12);
      inbox.push({ from: mac(who), data });
      cpu.setU32(SESSION + 0xe0 + who * 4, ++heard);
    },
    /** What Bobby's copy came to: its faints, and what's left of the goal. */
    told: (
      faints: number,
      left: number,
      captured = false,
      back = 0,
      over = 0,
      at = 0x7f,
      {
        who = him,
        slain = 0,
        version = VERSION,
        broken = -1,
        deal = 0,
        track = -1,
        state = 8,
        age = 9000,
        runs = false,
        fallen = false,
      } = {},
    ) => {
      const data = Buffer.alloc(captured ? 132 : 124);
      if (captured) {
        data[15] = 1;
        data.writeInt16LE(20, 124);
        data[130] = slain;
        data[131] = state;
      }
      data.writeUInt32LE(HRJ2, 0);
      data.writeUInt32LE(hunt, 4);
      data.set([who, 0, 1, 0, faints, 0xff, 0xff], 8);
      data.set([0xff, 0xff], 24);
      data.fill(0x7f, 26, 32);
      data[26] = at;
      data.writeUInt32LE(over, 32);
      data.set([0xff, 0xff, back, version], 36);
      data.writeUInt32LE(0x11, 44);
      data.writeUInt16LE(7, 48);
      data.writeInt16LE(left, 50);
      if (broken >= 0) {
        // Its second goal is a part of monster 7 to break, and it's broken there.
        data.writeUInt32LE(0x4014 | GOAL_MET, 52);
        data.writeUInt16LE(7, 56);
        data.writeInt16LE(broken, 58);
      }
      data.writeUInt32LE(deal, 76);
      // How far it is with the monsters that come one after another, the record of who's out, for how long, and whether it runs it.
      if (track >= 0) {
        data[13] = data[24] = data[36] = track;
        data.writeUInt16LE(age | (runs ? 0x8000 : 0) | (fallen ? 0x4000 : 0), 40);
      }
      inbox.push({ from: mac(who), data });
    },
    /** The game's connects and loaders, all done at once, and a quest under way. */
    meets: () => {
      cpu.native.set(AT.rf_rejoin_meet, () => (cpu.setU32(LINKS + him * 0x20, 6), 1));
      cpu.native.set(AT.rf_rejoin_gear, () => 1);
      cpu.native.set(AT.rf_rejoin_create, () => (cpu.setU32(UNITS + 0xc + him * 4, UNIT), UNIT));
      cpu.setU32(UNIT, UNIT + 0x2000);
      cpu.setU32(UNITS + 0xc + own * 4, UNIT + 0x4000);
      for (const at of [0x40, 0x44]) cpu.setU32(UNIT + 0x2000 + at, AT.rf_rejoin_plate);
      cpu.setU32(SESSION + 0x154, UNIT + 0x3000);
      cpu.setU32(REWARD, 3000);
      cpu.setU32(PENALTY, 1000);
      cpu.setU32(GOAL, 0x11);
      cpu.setU16(GOAL + 4, 7);
      cpu.setU16(GOAL + 6, 5);
    },
    shown: () => {
      lines.length = 0;
      g.hook(HOOK.hud, HUD);
      return [...lines];
    },
    /** The hall's group, as the game connects to it, then a call with no parameters. */
    inHall: () => {
      const [params, name] = [MENU + 0x100, MENU + 0x200];
      cpu.write(name, Buffer.from("MHP2Q001"));
      cpu.setU32(params + 0x30, 2);
      cpu.setU32(params + 0x34, name);
      cpu.setU32(MENU, params);
      cpu.setU32(MENU + 6 * 4, 99);
      cpu.setU32(MENU + 7 * 4, AT.rf_hall_netconf);
      g.hook(8, MENU);
      cpu.setU32(MENU, 0);
      cpu.setU32(0x30, 2);
      cpu.setU32(0x34, MENU + 0x300);
      g.hook(8, MENU);
    },
    /** Whether a packet of `who`'s about the monster in the first slot gets to it. */
    packet: (who: number) => {
      const [args, data] = [MENU + 0x400, MENU + 0x500];
      cpu.setU8(data + 4, 0);
      [UNIT + 0x8000, who, data].forEach((is, k) => cpu.setU32(args + k * 4, is));
      cpu.setU32(args + 24, AT.rf_rejoin_packet_site);
      cpu.setU32(args + 32, 0);
      g.hook(8, args);
      return cpu.u32(args + 32) === 0;
    },
    quests: (over: boolean) => cpu.setU8(QUEST + 6, over ? 3 : 0),
  };
}

test("a short outage with another hunter gone for good: the strip goes once it's over", () => {
  const h = hunt();
  const all = () => (h.ping(), h.bobby());
  h.cpu.native.set(AT.rf_hall_peer_list, () => (h.cpu.setU32(h.cpu.reg[4]! >>> 0, 1), 0));
  h.seconds(2, h.ping);
  h.state(2, GONE);
  h.seconds(20, all);
  assert.deepEqual(h.shown(), []);
  h.seconds(6, () => {});
  assert.deepEqual(h.shown(), ["~C05You lost connection", "Reconnecting"]);
  h.seconds(1, all);
  assert.deepEqual(h.shown(), ["You're back with the party"]);
  h.seconds(10, all);
  assert.deepEqual(h.shown(), []);
});

test("signing in again clears the disconnect it caused, a hunter heard first or the quest over", () => {
  for (const over of [false, true]) {
    const h = hunt();
    const { cpu } = h;
    let [listed, control, joins] = [true, 1, 0];
    cpu.native.set(AT.rf_hall_peer_list, () => {
      cpu.setU32(cpu.reg[4]! >>> 0, listed ? 0x98 : 0);
      return 0;
    });
    cpu.native.set(AT.sceNetAdhocctlGetState, () => (cpu.setU32(cpu.reg[4]! >>> 0, control), 0));
    cpu.native.set(AT.rf_ghost_disconnect, () => {
      control = 0;
      cpu.setU32(EVENTS, cpu.u32(EVENTS) | HEARD_DISCONNECT);
      return 0;
    });
    cpu.native.set(AT.sceNetAdhocctlJoin, () => (joins++, (control = 1), 0));
    h.inHall();
    h.seconds(2, h.ping);
    h.state(1, GONE);
    h.state(2, GONE);
    listed = false;
    for (let k = 0; k < 40 && !joins; k++) h.seconds(0.5, () => {});
    assert.equal(joins, 1);
    assert.equal(cpu.u32(EVENTS), HEARD_DISCONNECT);
    listed = true;
    if (over) h.quests(true);
    h.seconds(2, h.bobby);
    assert.equal(cpu.u32(EVENTS), 0, over ? "the quest over" : "Bobby heard first");
  }
});

test("a sign-in still on its way as the quest ends clears its disconnect once it's done", () => {
  const h = hunt();
  const { cpu } = h;
  let listed = true;
  cpu.native.set(AT.rf_hall_peer_list, () => (cpu.setU32(cpu.reg[4]! >>> 0, listed ? 0x98 : 0), 0));
  let joins = 0;
  cpu.native.set(AT.sceNetAdhocctlJoin, () => (joins++, 0));
  h.inHall();
  h.seconds(2, h.ping);
  h.state(1, GONE);
  h.state(2, GONE);
  listed = false;
  for (let k = 0; k < 40 && !joins; k++) h.seconds(0.5, () => {});
  cpu.setU32(EVENTS, HEARD_DISCONNECT);
  h.quests(true);
  h.seconds(5, () => {});
  assert.equal(cpu.u32(EVENTS), HEARD_DISCONNECT);
  listed = true;
  h.seconds(1, h.ping);
  assert.equal(cpu.u32(EVENTS), 0);
});

test("without Whetstone's server nobody is told it's their connection, nor signed in again", () => {
  const h = hunt();
  let joins = 0;
  h.cpu.native.set(AT.sceNetAdhocctlJoin, () => (joins++, 0));
  h.inHall();
  h.seconds(5, h.bobby);
  h.seconds(6, () => {});
  assert.deepEqual(h.shown(), ["Bobby, Carla lost connection"]);
  h.state(1, GONE);
  h.state(2, GONE);
  h.seconds(30, () => {});
  assert.deepEqual(h.shown(), []);
  assert.equal(joins, 0);
});

/**
 * Anna and Bobby lost each other, and are back in one party; both say so every half second. Carla
 * isn't in it, or is gone for good.
 */
function met(faints: number, left: number, carla = false, early = false, track = 0, options = {}) {
  const h = hunt({ early, ...options });
  // Anna's copy is at this one of three monsters that come one after another.
  if (track) h.cpu.setU16(QUEST + 0x768 + 0x1e, 3 | (track << 8));
  if (carla) h.state(2, GONE);
  else h.cpu.setU8(SESSION + 0x22, 2);
  h.meets();
  h.seconds(2, h.ping);
  h.state(1, GONE);
  let at = APART;
  const theirs = { faints, left, captured: false, over: 0, more: {} };
  const both = () => {
    h.ping();
    h.bobby(at, at === APART ? 0b010 : 0b011);
    if (at >= READY)
      h.told(
        ...([theirs.faints, theirs.left, theirs.captured] as const),
        ...([Number(at !== READY), theirs.over, undefined, theirs.more] as const),
      );
  };
  h.seconds(3, both);
  at = READY;
  h.seconds(1, both);
  assert.equal(h.cpu.u8(SESSION + 0x69), HERE, "let in");
  at = BACK;
  return {
    ...{ ...h, both, theirs },
    says: (stage: number) => (at = stage),
    reward: () => h.cpu.u32(REWARD),
    left: () => h.cpu.u16(GOAL + 6),
  };
}

test("what the other copy was further on with is taken in, once", () => {
  const h = met(1, 3);
  h.seconds(11, h.both);
  assert.deepEqual([h.reward(), h.left()], [2000, 3]);
  h.seconds(11, h.both);
  assert.deepEqual([h.reward(), h.left()], [2000, 3]);
});

test("a faint and a kill heard of before the game's own word of them count once", () => {
  const h = met(0, 5);
  h.seconds(8, h.both);
  Object.assign(h.theirs, { faints: 1, left: 4 });
  h.seconds(1, h.both);
  assert.deepEqual([h.reward(), h.left()], [3000, 5]);
  // The game's own, a second late.
  h.cpu.setU32(REWARD, 2000);
  h.cpu.setU16(GOAL + 6, 4);
  h.seconds(10, h.both);
  assert.deepEqual([h.reward(), h.left()], [2000, 4]);
});

test("a party that's whole again says nothing, but to one who isn't yet", () => {
  const h = met(0, 5);
  h.seconds(14, h.both);
  assert.equal(h.said.at(-1), WHOLE);
  h.says(WHOLE);
  h.seconds(1, h.both);
  h.said.length = 0;
  h.seconds(5, h.both);
  assert.deepEqual(h.said, []);
});

test("with another gone for good, what the copies differ in is evened out to the end too", () => {
  const h = met(0, 5, true);
  // It goes on changing there, so it isn't told apart from the game's own word of it until it stops.
  for (let k = 0; k < 7; k++) {
    h.theirs.left = k % 2 ? 4 : 3;
    h.seconds(2, h.both);
  }
  assert.equal(h.left(), 5);
  h.seconds(5, h.both);
  assert.equal(h.left(), 3);
});

test("one who missed another's coming back is told what the quest came to, even so", () => {
  const h = met(0, 5, true);
  h.seconds(14, h.both);
  assert.equal(h.said.at(-1), APART);
  h.says(WHOLE);
  h.seconds(1, h.both);
  const was = h.tells();
  h.seconds(3, h.both);
  assert.equal(h.tells(), was);
  h.says(READY);
  h.seconds(1, h.both);
  assert.ok(h.tells() > was);
});

test("one whose party has left the quest is signed in again too, and told of no party", () => {
  const h = hunt();
  h.cpu.setU8(SESSION + 0x22, 2);
  let joins = 0;
  h.cpu.native.set(AT.sceNetAdhocctlJoin, () => (joins++, 0));
  let listed = 0x98;
  h.cpu.native.set(AT.rf_hall_peer_list, () => (h.cpu.setU32(h.cpu.reg[4]! >>> 0, listed), 0));
  h.cpu.native.set(AT.sceNetAdhocctlGetState, () => (h.cpu.setU32(h.cpu.reg[4]! >>> 0, 0), 0));
  h.inHall();
  h.seconds(3, h.ping);
  h.state(1, GONE);
  h.seconds(1, () => (h.ping(), h.bobby()));
  h.seconds(1, () => (h.ping(), h.bobby(LEFT)));
  h.seconds(5, h.ping);
  assert.equal(joins, 0);
  listed = 0;
  h.seconds(15, () => {});
  assert.equal(joins, 1);
  listed = 0x98;
  h.seconds(1, h.ping);
  assert.deepEqual(h.shown(), []);
});

test("one captured once the party is whole isn't taken for slain while its own game says so", () => {
  const h = met(0, 5);
  const { cpu } = h;
  const heard: number[] = [];
  cpu.native.set(AT.rf_rejoin_hear, () => (heard.push(cpu.u8(cpu.reg[6]! >>> 0)), 0));
  const SLAIN = 7;
  h.seconds(9, h.both);
  const [list, file] = [UNIT + 0x5000, UNIT + 0x6000];
  cpu.setU32(QUEST + 0x71c, list);
  cpu.setU32(QUEST + 0x50, file);
  cpu.setU32(list + 8, 1);
  cpu.setU32(list + 12, 0x10);
  cpu.setU16(file + 0x10, 20);
  cpu.setU8(file + 0x14, 1);
  cpu.setU16(file + 0x10 + 0x2e, 2);
  cpu.setU16(file + 0x10 + 0x3c, 0xffff);
  h.theirs.captured = true;
  // A count that goes on changing keeps them from being done.
  const goesOn = (seconds: number) => {
    for (let k = 0; k < seconds; k += 2) {
      h.theirs.left = h.theirs.left === 3 ? 4 : 3;
      h.seconds(2, h.both);
    }
  };
  goesOn(8);
  assert.equal(heard.length, 0);
  goesOn(2);
  assert.ok(heard.includes(SLAIN), "its own game never did");
});

test("one captured is taken in though two others say how many are left differently", () => {
  const h = met(0, 5, true);
  h.state(2, HERE);
  const { cpu } = h;
  const from: number[] = [];
  cpu.native.set(AT.rf_rejoin_hear, () => {
    if (cpu.u8(cpu.reg[6]! >>> 0) === 7) from.push(cpu.reg[5]!);
    return 0;
  });
  const [list, file] = [UNIT + 0x5000, UNIT + 0x6000];
  cpu.setU32(QUEST + 0x71c, list);
  cpu.setU32(QUEST + 0x50, file);
  cpu.setU32(list + 8, 1);
  cpu.setU32(list + 12, 0x10);
  cpu.setU16(file + 0x10, 20);
  cpu.setU8(file + 0x14, 2);
  cpu.setU16(file + 0x10 + 0x2e, 2);
  cpu.setU16(file + 0x10 + 0x3c, 0xffff);
  h.theirs.captured = true;
  h.seconds(11, () => {
    h.both();
    h.told(0, 5, true, 1, 0, 0x7f, { who: 2, slain: 1 });
  });
  assert.ok(from.includes(1) && from.includes(2));
});

test("a monster of a track slain in the other copy as this one gets to it: neither is done until it falls here", () => {
  const h = met(0, 5, false, false, 1);
  const { cpu } = h;
  const monster = UNIT + 0x8000;
  cpu.setU32(MONSTERS + 0x1220, monster);
  cpu.setU32(monster + 0x638, 2);
  cpu.setU16(monster + 0x2e4, 500);
  cpu.setU16(monster + 0x4ac, 1);
  h.theirs.more = { track: 1, runs: true, fallen: true };
  h.seconds(30, h.both);
  assert.equal(h.said.at(-1), BACK, "it's alive here");
  cpu.setU16(monster + 0x2e4, 0);
  h.seconds(1, h.both);
  assert.equal(h.said.at(-1), WHOLE);
});

test("the game's word that a monster was slain waits for it to be out, of one that comes after another", () => {
  const h = met(0, 5, false, false, 1);
  const { cpu } = h;
  const record = UNIT + 0x6010;
  const news = MENU + 0x700;
  cpu.setU16(record + 0x2c, 2);
  cpu.setU16(record + 0x2e, 2);
  cpu.setU32(QUEST + 0x768 + 8, record);
  for (const k of [0, 1]) cpu.setU32(QUEST + 0x768 + k * 4, UNIT + 0x7000);
  /** Whether the game is let hear of this kind about this monster. */
  const hears = (kind: number, index: number) => {
    const args = MENU + 0x600;
    cpu.setU8(news, kind);
    cpu.setU16(news + 4, index);
    cpu.setU32(args + 8, news);
    cpu.setU32(args + 24, AT.rf_rejoin_news_site);
    cpu.setU32(args + 32, 0);
    h.hooks(args);
    return cpu.u32(args + 32) === 0;
  };
  h.seconds(1, h.both);
  cpu.setU8(record + 0x34, 0xff);
  assert.deepEqual([hears(7, 2), hears(7, 5), hears(9, 2)], [false, true, true]);
  cpu.setU8(record + 0x34, 0);
  assert.equal(hears(7, 2), true, "it's out");
});

test("a monster of a track slain in the other copy falls once it's out, not before", () => {
  const h = met(0, 5, false, false, 1);
  const { cpu } = h;
  let slain = 0;
  cpu.native.set(AT.rf_rejoin_hear, () => {
    if (cpu.u8(cpu.reg[6]! >>> 0) === 7) slain++;
    return 0;
  });
  const [list, file] = [UNIT + 0x5000, UNIT + 0x6000];
  const record = file + 0x10;
  cpu.setU32(QUEST + 0x71c, list);
  cpu.setU32(QUEST + 0x50, file);
  cpu.setU32(list + 8, 1);
  cpu.setU32(list + 12, 0x10);
  cpu.setU16(record, 20);
  cpu.setU8(record + 4, 1);
  cpu.setU16(record + 0x2e, 2);
  cpu.setU16(record + 0x3c, 0xffff);
  // It's the third of the first track; `captured` is what gives the other copy's word of it.
  cpu.setU32(QUEST + 0x768 + 8, record);
  cpu.setU8(record + 0x34, 0xff);
  Object.assign(h.theirs, { captured: true, more: { track: 2, state: 1 } });
  h.seconds(11, h.both);
  assert.equal(slain, 0);
  cpu.setU8(record + 0x34, 0);
  h.seconds(1, h.both);
  assert.ok(slain > 0);
});

test("two faints in one frame are two, and taken from no other copy again", () => {
  const h = met(2, 5);
  h.cpu.setU32(REWARD, 9000);
  h.seconds(1, h.both);
  h.cpu.setU32(REWARD, 7000);
  h.seconds(10, h.both);
  assert.equal(h.reward(), 7000);
});

test("who runs a monster goes by where each was as it let the others in", () => {
  // Bobby's fell after his last word before that.
  // One who has left since runs nothing.
  for (const [over, gone] of [
    [0, false],
    [1, false],
    [1, true],
  ] as const) {
    const h = met(0, 5);
    const [monster, CONTROLLED] = [UNIT + 0x8000, 0x6db];
    h.cpu.setU32(MONSTERS + 0x1220, monster);
    h.cpu.setU32(monster + 0x638, 2);
    h.cpu.setU16(monster + 0x2e4, 500);
    h.cpu.setU8(monster + CONTROLLED, 1);
    h.theirs.over = over;
    if (gone) {
      h.both();
      h.bobby(LEFT);
    }
    h.seconds(2, gone ? h.ping : h.both);
    assert.equal(h.cpu.u8(monster + CONTROLLED), over && !gone ? 0 : 1);
  }
});

test("a ~ in a name isn't read as a code", () => {
  const h = hunt();
  h.cpu.write(MEMBERS + 0xbc8 + 0xc8, Buffer.from("A~B01\0", "utf16le"));
  h.seconds(3, () => (h.ping(), h.bobby()));
  h.seconds(6.5, h.ping);
  assert.deepEqual(h.shown(), ["A-B01, Carla lost connection"]);
});

test("a hunter who left the quest is neither waited for nor left to answer for the supplies", () => {
  // Bobby's game, with Anna, who leaves; Carla comes back.
  const h = hunt({ own: 1, him: 2 });
  h.meets();
  h.seconds(2, h.ping);
  h.state(2, GONE);
  h.cpu.setU8(PLAYERS + 0x420, 0);
  let at = APART;
  const all = () => {
    h.ping();
    h.bobby(LEFT, 0, 0);
    h.bobby(at, at === APART ? 0b100 : 0b110);
    if (at >= READY) h.told(0, 5);
  };
  h.seconds(3, all);
  at = READY;
  h.seconds(1, all);
  assert.equal(h.cpu.u8(SESSION + 0x6a), HERE, "Carla is let in with Anna still listed");
  assert.equal(h.cpu.u8(PLAYERS + 0x420), 1);
});

test("one who goes home as they're about to be let in isn't", () => {
  const h = hunt();
  h.cpu.setU8(SESSION + 0x22, 2);
  h.meets();
  h.seconds(2, h.ping);
  h.state(1, GONE);
  h.seconds(3, () => (h.ping(), h.bobby(APART, 0b010)));
  h.seconds(1, () => (h.ping(), h.bobby(LINKING, 0b010)));
  assert.equal(h.said.at(-1), READY);
  h.seconds(1, () => (h.ping(), h.bobby(LEFT, 0)));
  assert.equal(h.cpu.u8(SESSION + 0x69), GONE);
  assert.equal(h.cpu.u8(PLAYERS + 0x4), 0, "no record of theirs");
});

test("one who left while this game was cut off is known to have, once another says so", () => {
  for (const tells of [true, false]) {
    const h = met(0, 5, true);
    h.seconds(30, () => (h.ping(), h.bobby(BACK, 0b011, 1, tells ? 0b100 : 0)));
    assert.equal(h.said.at(-1), tells ? WHOLE : APART);
  }
  // And this game says so of one it heard go.
  const heard = met(0, 5, true);
  heard.seconds(3, () => (heard.both(), heard.bobby(LEFT, 0, 2)));
  assert.equal(heard.gone(), 0b100);
  // Not of one this game has.
  const h = hunt();
  h.meets();
  h.seconds(2, h.ping);
  h.state(1, GONE);
  h.seconds(5, () => (h.ping(), h.bobby(APART, 0b010, 1, 0b100)));
  assert.equal(h.said.at(-1), APART, "Carla is waited for");
});

test("a new login is one to the other features too, once something comes in on it", () => {
  const h = cutOff();
  const was = h.opened();
  h.login.back = true;
  h.seconds(12, () => {});
  assert.deepEqual([h.login.joins, h.opened()], [2, was]);
  h.seconds(5, h.ping);
  assert.equal(h.opened(), was + 1, "once");
});

test("one whose quest ends while they're cut off says so once they're signed in again", () => {
  const h = cutOff();
  const left = () => h.said.filter((stage) => stage === LEFT).length;
  h.quests(true);
  h.login.back = true;
  h.seconds(12, () => {});
  assert.equal(left(), 0);
  h.seconds(8, h.ping);
  assert.equal(left(), 10);
});

test("the wait before the next try to sign in goes on as the quest ends", () => {
  const h = cutOff();
  h.seconds(6, () => {});
  assert.equal(h.login.joins, 2);
  h.seconds(9, () => {});
  h.quests(true);
  h.seconds(3, () => {});
  assert.equal(h.login.joins, 2);
  h.seconds(9, () => {});
  assert.equal(h.login.joins, 3);
});

test("a machine another is at is taken, and free once they say it is, or for a late word near the end", () => {
  const h = met(0, 5);
  const MACHINE = QUEST + 0x75c;
  h.cpu.setU8(MACHINE, 0x7f);
  const at = (machine: number) => () => (h.both(), h.told(0, 5, false, 1, 0, machine));
  h.seconds(2, at(0x81));
  assert.equal(h.cpu.u8(MACHINE), 0x81);
  h.seconds(1, at(0x7f));
  assert.equal(h.cpu.u8(MACHINE), 0x7f);
  h.seconds(7.5, h.both);
  h.seconds(1, at(0x81));
  assert.equal(h.cpu.u8(MACHINE), 0x7f, "too late to be put right");
});

test("a try isn't made on a connection that came back in the second before it", () => {
  const h = cutOff();
  h.login.back = true;
  h.seconds(12, () => {});
  assert.equal(h.login.joins, 2);
  let peers = 0;
  // A login with no relay: a word comes in between the last look and the try, at any half second.
  for (let k = 0; k < 40 && h.login.joins === 2; k++) {
    h.seconds(0.5, () => {});
    peers++;
  }
  const again = cutOff();
  again.login.back = true;
  again.seconds(12, () => {});
  again.seconds((peers - 1) / 2, () => {});
  again.seconds(20, again.ping);
  assert.equal(again.login.joins, 2);
});

test("one still in the group isn't taken out of it when they couldn't get back in", () => {
  const h = cutOff(true);
  let leaves = 0;
  h.cpu.native.set(AT.sceNetAdhocctlGetState, () => (h.cpu.setU32(h.cpu.reg[4]! >>> 0, 1), 0));
  h.cpu.native.set(AT.rf_ghost_disconnect, () => (leaves++, 0));
  h.cpu.native.set(AT.sceNetAdhocGetPdpStat, () => 0x80410706);
  h.seconds(30, () => {});
  assert.equal(leaves, 0);
});

test("sockets more than it can list are left as they are", () => {
  const h = cutOff();
  let terms = 0;
  h.cpu.native.set(AT.rf_rejoin_adhoc_term, () => (terms++, 0));
  // As PPSSPP: as many as fit, and no word of the rest.
  h.cpu.native.set(AT.sceNetAdhocGetPdpStat, () => 0);
  h.seconds(12, () => {});
  assert.equal(terms, 0);
});

test("signing in waits while the sockets that are open can't be told", () => {
  const h = cutOff();
  let terms = 0;
  h.cpu.native.set(AT.rf_rejoin_adhoc_term, () => (terms++, 0));
  let stat = 0x80410706;
  h.cpu.native.set(AT.sceNetAdhocGetPdpStat, () => (h.cpu.setU32(h.cpu.reg[4]! >>> 0, 0), stat));
  h.seconds(12, () => {});
  assert.deepEqual([terms, h.login.joins], [0, 1]);
  stat = 0;
  h.seconds(1, () => {});
  assert.equal(terms, 1);
});

for (const net of [false, true])
  test(`${net ? "a network" : "a quest"} that ends in the middle of a try leaves nobody half made`, () => {
    const h = hunt();
    h.cpu.setU8(SESSION + 0x22, 2);
    h.meets();
    h.seconds(2, h.ping);
    h.state(1, GONE);
    h.seconds(3, () => (h.ping(), h.bobby(APART, 0b010)));
    h.seconds(1, () => (h.ping(), h.bobby(LINKING, 0b010)));
    assert.equal(h.said.at(-1), READY);
    h.cpu.setU32(UNIT + 4, h.cpu.u32(UNIT + 4) | 1);
    let unloads = 0;
    h.cpu.native.set(AT.rf_rejoin_unload, () => (unloads++, 0));
    if (net) h.cpu.setU8(NET_EXTERNS_AT.rf_net_link + 5, 0);
    else h.quests(true);
    h.seconds(1, h.ping);
    assert.equal(unloads, 1);
    assert.equal(h.cpu.u32(UNIT + 4) & 1, 0);
  });

test("one who left the quest since the try began isn't who answers for the supplies", () => {
  const h = hunt({ own: 1, him: 2 });
  h.meets();
  h.seconds(2, h.ping);
  h.state(2, GONE);
  const says = (stage: number) => () => {
    h.ping();
    h.bobby(stage, 0b011, 0, 0, 0b111);
    h.bobby(stage, 0b100, 2, 0, 0b111);
  };
  h.seconds(2.5, says(APART));
  assert.ok(h.said.includes(LINKING), "Anna and Bobby bring Carla back");
  // Anna leaves; the game has Bobby answer.
  h.state(0, GONE);
  h.cpu.setU8(PLAYERS + 0x420, 1);
  h.bobby(LEFT, 0b011, 0);
  h.seconds(3, () => {
    h.ping();
    h.bobby(READY, 0b100, 2, 0b001, 0b110);
    h.told(0, 5, false, 0, 0, 0x7f, { who: 2 });
  });
  assert.equal(h.cpu.u8(SESSION + 0x6a), HERE, "Carla is let in");
  assert.equal(h.cpu.u8(PLAYERS + 0x420), 1);
});

test("a word that comes after the monsters were shared out has them shared again", () => {
  const h = met(0, 5);
  const [monster, CONTROLLED] = [UNIT + 0x8000, 0x6db];
  h.cpu.setU32(MONSTERS + 0x1220, monster);
  h.cpu.setU32(monster + 0x638, 2);
  h.cpu.setU16(monster + 0x2e4, 500);
  h.cpu.setU8(monster + CONTROLLED, 1);
  h.theirs.over = 1;
  h.seconds(6, () => (h.ping(), h.bobby(BACK, 0b011)));
  assert.equal(h.cpu.u8(monster + CONTROLLED), 1, "none said it lies there");
  h.seconds(2, h.both);
  assert.equal(h.cpu.u8(monster + CONTROLLED), 0);
});

test("a quest that ends as they're signed in again: the game leaves the group, if they're in it", () => {
  for (const back of [false, true]) {
    const h = cutOff();
    h.login.listed = back;
    h.cpu.setU32(EVENTS, HEARD_DISCONNECT);
    h.cpu.setU8(NET_EXTERNS_AT.rf_net_link + 5, 0);
    h.seconds(0.5, () => {});
    assert.equal(h.cpu.u32(EVENTS), back ? 0 : HEARD_DISCONNECT);
  }
});

test("one let in who leaves the quest at once is waited for no more", () => {
  // Before their first word from the party, or a monster behind on the quest's track.
  for (const track of [0, 1]) {
    const h = met(0, 5, false, false, track);
    if (track) h.seconds(1, h.both);
    h.bobby(LEFT);
    h.seconds(13, h.ping);
    h.said.length = 0;
    h.seconds(2, h.ping);
    assert.deepEqual(h.said, [], String(track));
  }
});

test("a monster behind with another as far behind: it's the one ahead who is waited for", () => {
  const h = hunt();
  const { cpu } = h;
  const at = (n: number) => cpu.setU16(QUEST + 0x768 + 0x1e, 2 | (n << 8));
  const monster = UNIT + 0x8000;
  const RECORD = 0x4ac;
  cpu.setU32(MONSTERS + 0x1220, monster);
  cpu.setU32(monster + 0x638, 2);
  cpu.setU16(monster + 0x2e4, 500);
  const CONTROLLED = 0x6db;
  cpu.setU8(monster + CONTROLLED, 1);
  at(0);
  h.meets();
  h.seconds(2, h.ping);
  h.state(1, GONE);
  let stage = APART;
  // Bobby is at the second monster; Carla, with Anna all along, at the first.
  const all = (carla = 0) => {
    h.ping();
    h.bobby(stage, stage === APART ? 0b010 : 0b111, 1, 0, 0b111);
    h.bobby(stage, stage === APART ? 0b101 : 0b111, 2, 0, 0b111);
    if (stage < READY) return;
    const back = Number(stage !== READY);
    h.told(0, 5, false, back, 0, undefined, { who: 1, track: 1, runs: true });
    h.told(0, 5, false, back, 0, undefined, { who: 2, track: carla });
  };
  h.seconds(3, all);
  stage = READY;
  h.seconds(1, all);
  assert.equal(cpu.u8(SESSION + 0x69), HERE, "let in");
  stage = BACK;
  h.seconds(30, all);
  assert.equal(h.said.at(-1), BACK, "it waits for the next");
  // Bobby's are of the second, which isn't here yet: the first would get up as it.
  assert.deepEqual([h.packet(1), h.packet(2)], [false, true]);
  assert.equal(cpu.u8(monster + CONTROLLED), 1, "its body goes only where it's run");
  at(1);
  cpu.setU16(monster + RECORD, 1);
  h.seconds(5, () => all(1));
  assert.equal(h.said.at(-1), WHOLE);
  assert.deepEqual([h.packet(1), h.packet(2)], [true, true]);
  assert.deepEqual([cpu.u8(monster + CONTROLLED), cpu.u8(monster + CONTROLLED + 1)], [0, 1]);
});

test("all lost or back at once are named", () => {
  const h = hunt();
  h.seconds(2, h.ping);
  h.state(1, GONE);
  h.seconds(1, h.ping);
  h.state(2, GONE);
  h.seconds(4, h.ping);
  assert.deepEqual(h.shown(), ["Bobby, Carla lost connection"]);
  h.state(1, HERE);
  h.state(2, HERE);
  h.seconds(1, h.ping);
  assert.deepEqual(h.shown(), ["Bobby, Carla are back"]);
  // Names too long for the screen together: the first, and how many more.
  const wide = hunt();
  for (const n of [1, 2])
    wide.cpu.write(MEMBERS + 0xbc8 + n * 0xc8, Buffer.from("ハンターハンター\0", "utf16le"));
  wide.cpu.setU8(SESSION + 0x22, 4);
  wide.cpu.write(MEMBERS + 0xbc8 + 3 * 0xc8, Buffer.from("ハンターハンター\0", "utf16le"));
  wide.state(3, HERE);
  wide.seconds(2, wide.ping);
  for (const n of [1, 2, 3]) wide.state(n, GONE);
  wide.seconds(4, wide.ping);
  const shown = wide.shown().map((line) => Buffer.from(line, "latin1").toString());
  assert.deepEqual(shown, ["ハンターハンター +2 lost connection"]);
});

test("one alone on the quest with their connection up looks at who's there once a second", () => {
  const h = hunt();
  let looks = 0;
  h.cpu.native.set(AT.rf_hall_peer_list, () => {
    looks++;
    h.cpu.setU32(h.cpu.reg[4]! >>> 0, 0x98);
    return 0;
  });
  h.inHall();
  h.seconds(3, h.ping);
  h.state(1, GONE);
  h.state(2, GONE);
  h.seconds(10, h.ping);
  assert.ok(looks >= 8 && looks <= 11, String(looks));
});

test("one who quit as the quest loaded isn't said to be lost, now or later", () => {
  for (const quit of [true, false]) {
    const h = hunt();
    let plates = 0;
    h.cpu.native.set(AT.rf_rejoin_plate, () => (plates++, 0));
    h.cpu.setU32(UNITS + 0xc + 2 * 4, UNIT);
    if (!quit) h.seconds(1, h.ping);
    h.state(2, GONE);
    h.seconds(4, () => (h.ping(), h.bobby()));
    assert.deepEqual(h.shown(), quit ? [] : ["Carla lost connection"]);
    assert.equal(plates, Number(!quit));
  }
});

test("one whose own network is silent for a moment is still told who's lost, and who's back", () => {
  const all = (h: ReturnType<typeof hunt>) => () => (h.ping(), h.bobby());
  const two = () => {
    const h = hunt();
    h.cpu.setU8(SESSION + 0x22, 2);
    return h;
  };
  const back = two();
  back.seconds(2, all(back));
  back.seconds(7, back.ping);
  assert.deepEqual(back.shown(), ["Bobby lost connection"]);
  back.seconds(4, () => {});
  back.seconds(1, all(back));
  assert.deepEqual(back.shown(), ["Bobby is back"]);

  const lost = two();
  lost.seconds(2, all(lost));
  lost.seconds(2, lost.ping);
  lost.state(1, GONE);
  lost.seconds(4, () => {});
  lost.seconds(1, lost.ping);
  assert.deepEqual(lost.shown(), []);
  lost.seconds(2, lost.ping);
  assert.deepEqual(lost.shown(), ["Bobby lost connection"]);

  // Silent to this game as it's cut off, they aren't lost once it hears again.
  const mine = two();
  mine.seconds(2, all(mine));
  mine.seconds(4, () => {});
  mine.seconds(2.5, mine.ping);
  assert.deepEqual(mine.shown(), []);
});

test("supplies a hunter's own perk brought aren't said to have come", () => {
  for (const early of [false, true]) {
    const h = met(1, 5, false, early);
    h.seconds(1, h.both);
    assert.equal(h.late(), early);
  }
});

test("what was heard on the last quest starts no try on the next", () => {
  const h = hunt();
  h.cpu.setU8(SESSION + 0x22, 2);
  h.seconds(1, h.ping);
  h.state(1, GONE);
  h.seconds(1, h.ping);
  h.state(1, HERE);
  h.seconds(1, () => (h.ping(), h.bobby(APART, 0b010)));
  h.cpu.setU32(SESSION + 0x1c, 0);
  h.seconds(5, h.ping);
  h.cpu.setU32(SESSION + 0x1c, 1);
  h.state(1, GONE);
  h.said.length = 0;
  h.seconds(3, h.ping);
  assert.ok(h.said.length && h.said.every((stage) => stage === APART), String(h.said));
});

test("what was heard before the network was away for long starts no try", () => {
  const h = hunt();
  h.cpu.setU8(SESSION + 0x22, 2);
  h.meets();
  h.seconds(2, h.ping);
  h.state(1, GONE);
  h.seconds(1, () => (h.ping(), h.bobby(APART, 0b010)));
  h.net.down = true;
  h.seconds(20, () => {});
  h.net.down = false;
  h.said.length = 0;
  h.seconds(5, h.ping);
  assert.ok(h.said.length && h.said.every((stage) => stage === APART), String(h.said));
});

test("what a pact or an elite takes off the reward is no faint; one just before it is", () => {
  const h = met(0, 5);
  h.moves(2400, 800);
  h.seconds(1, h.both);
  assert.equal(h.faints(), 0);
  // A faint loses the jackpot, in the same frame.
  h.cpu.setU32(REWARD, 1600);
  h.moves(1200, 600);
  h.seconds(1, h.both);
  assert.equal(h.faints(), 1);
  // All of it: no pay.
  h.moves(0, 0);
  h.seconds(1, h.both);
  assert.equal(h.faints(), 1);
});

test("an endless hunt's halves aren't put together: each may be at another monster", () => {
  for (const endless of [false, true]) {
    const h = hunt({ endless });
    h.cpu.setU8(SESSION + 0x22, 2);
    h.meets();
    h.seconds(2, h.ping);
    h.state(1, GONE);
    h.seconds(5, () => (h.ping(), h.bobby(APART, 0b010)));
    assert.equal(h.said.length > 0, !endless);
  }
});

/** Anna's login goes with her connection: `joins` counts the tries, `net.back` lets one in. */
function cutOff(listed = false) {
  const h = hunt();
  const { cpu } = h;
  const net = { back: false, listed: true, joins: 0 };
  cpu.native.set(AT.rf_hall_peer_list, () => {
    cpu.setU32(cpu.reg[4]! >>> 0, net.listed ? 0x98 : 0);
    return 0;
  });
  cpu.native.set(AT.sceNetAdhocctlGetState, () => (cpu.setU32(cpu.reg[4]! >>> 0, 0), 0));
  cpu.native.set(AT.sceNetAdhocctlJoin, () => (net.joins++, (net.listed = net.back), 0));
  h.inHall();
  h.seconds(2, h.ping);
  h.state(1, GONE);
  h.state(2, GONE);
  net.listed = listed;
  h.seconds(12, () => {});
  assert.equal(net.joins, Number(!listed));
  return { ...h, login: net };
}

test("one whose quest ends before they're signed in again is signed in on the way to the hall", () => {
  const h = cutOff();
  h.quests(true);
  h.login.back = true;
  h.seconds(12, () => {});
  h.cpu.setU32(SESSION + 0x1c, 0);
  h.seconds(1, () => {});
  assert.equal(h.login.joins, 2);
  assert.ok(h.login.listed);
});

test("each try to sign in starts ad hoc over, with every socket under its number again", () => {
  // PPSSPP calls the join busy while its last login is on its way, and still opens sockets.
  for (const busy of [false, true])
    // Numbers count up, or the lowest free one is next, as before PPSSPP 2.0.
    for (const counts of [true, false]) {
      const h = hunt();
      const { cpu } = h;
      const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
      const calls: string[] = [];
      let [listed, joined, last] = [true, true, 7];
      /** The game's and the features' own, by number: their ports. */
      const open = new Map([[7, 20109], [3, 10000]]); // prettier-ignore
      const was = new Map(open);
      cpu.native.set(AT.rf_hall_peer_list, () => (cpu.setU32(arg(0), listed ? 0x98 : 0), 0));
      cpu.native.set(AT.sceNetAdhocctlGetState, () => (cpu.setU32(arg(0), 0), 0));
      cpu.native.set(AT.sceNetAdhocGetPdpStat, () => {
        [...open].forEach(([id, port], k) => {
          cpu.setU32(arg(1) + k * 20 + 4, id);
          cpu.write(arg(1) + k * 20 + 8, mac(0));
          cpu.setU16(arg(1) + k * 20 + 14, port);
        });
        cpu.setU32(arg(0), open.size * 20);
        return 0;
      });
      cpu.native.set(NET_EXTERNS_AT.rf_net_ether, () => (cpu.write(arg(0), mac(0)), 0));
      cpu.native.set(AT.rf_rejoin_adhoc_term, () => {
        calls.push("term");
        open.clear();
        last = 0;
        joined = false;
        return 0;
      });
      cpu.native.set(AT.rf_rejoin_adhoc_init, () => (calls.push("init"), 0));
      cpu.native.set(AT.sceNetAdhocctlJoin, () => {
        calls.push("join");
        joined = true;
        return busy ? 0x80410b10 : 0;
      });
      cpu.native.set(NET_EXTERNS_AT.rf_net_pdp_create, () => {
        if (counts) last++;
        else for (last = 1; open.has(last);) last++;
        if (!joined || !cpu.u32(arg(0))) return 0x80410706;
        open.set(last, arg(1));
        return last;
      });
      cpu.native.set(NET_EXTERNS_AT.rf_net_pdp_delete, () => (open.delete(arg(0)), 0));
      h.inHall();
      h.seconds(2, h.ping);
      // The shared socket's own opening.
      open.clear();
      for (const [id, port] of was) open.set(id, port);
      h.shares(7);
      h.state(1, GONE);
      listed = false;
      h.seconds(12, () => {});
      assert.deepEqual(calls, [], "not with a link that's still there");
      h.state(2, GONE);
      h.seconds(6, () => {});
      assert.deepEqual(calls, ["term", "init", "join"]);
      assert.deepEqual([...open].sort(), [...was].sort());
      h.seconds(10, () => {});
      assert.equal(calls.length, 6);
      assert.deepEqual([...open].sort(), [...was].sort());
      listed = true;
      h.seconds(30, h.ping);
      assert.equal(calls.length, 6);
    }
});

test("one still signed in that nothing comes in for is signed in again, once PPSSPP has given its relay up", () => {
  for (const over of [false, true]) {
    const h = cutOff();
    h.login.back = true;
    // The next try signs in, with no relay.
    h.seconds(12, () => {});
    assert.equal(h.login.joins, 2);
    if (over) h.quests(true);
    h.seconds(8, () => {});
    assert.equal(h.login.joins, 2, "PPSSPP may still find its relay by itself");
    h.seconds(12, () => {});
    assert.equal(h.login.joins, 3);
    h.seconds(60, h.ping);
    assert.equal(h.login.joins, 3, "something came in");
  }
  // Nor was the login ever lost.
  const h = cutOff(true);
  assert.equal(h.login.joins, 0);
  h.login.back = true;
  h.seconds(20, () => {});
  assert.equal(h.login.joins, 1);
});

test("each disc says it has this every few seconds of a quest, and at once on a new login", () => {
  const h = hunt();
  h.seconds(1, h.ping);
  assert.deepEqual(h.able, [VERSION, VERSION]);
  h.seconds(10, h.ping);
  assert.equal(h.able.length, 4);
  // The server knows nothing of a new login yet.
  h.reopens();
  h.seconds(1, h.ping);
  assert.equal(h.able.length, 5);
  h.quests(true);
  h.seconds(10, h.ping);
  assert.equal(h.able.length, 5);
});

test("a disc says nothing of it on the loading screen, where the server lets a silent hunter go", () => {
  const h = hunt();
  h.loading.on = true;
  h.seconds(10, h.ping);
  assert.deepEqual(h.able, []);
  h.loading.on = false;
  h.seconds(1, h.ping);
  assert.deepEqual(h.able, [VERSION, VERSION]); // and once more, to those it hears from
});

test("a disc answers one it hears from for the first time: the last to load missed what was said", () => {
  const h = hunt();
  h.seconds(1, () => {});
  assert.equal(h.able.length, 1);
  h.seconds(1, h.ping);
  assert.equal(h.able.length, 2);
  h.seconds(3, h.ping);
  assert.equal(h.able.length, 2);
});

/**
 * A party split three ways, each at one of three monsters that come one after another, and back
 * in one: the game of who's at `own`. `run` is whether it runs the monster out, and who does.
 */
function threeWays(own: number, tracks: number[]) {
  const others = [0, 1, 2].filter((n) => n !== own);
  const h = hunt({ own, him: others[0]! });
  const { cpu } = h;
  const monster = UNIT + 0x8000;
  /** Who was at each monster first: it's run there. A game that gets to the next makes it anew. */
  const first: (number | undefined)[] = [];
  tracks.forEach((at, n) => (first[at] ??= n));
  const since = [0, 0, 0];
  let now = 0;
  const moves = (n: number, to: number) => {
    tracks[n] = to;
    first[to] ??= n;
    since[n] = now;
    if (n !== own) return;
    cpu.setU16(monster + 0x4ac, to);
    cpu.setU16(QUEST + 0x768 + 0x1e, 3 | (to << 8));
    // It comes out as the first player's.
    cpu.setU8(monster + 0x6db, Number(own === 0 || !now));
    cpu.setU8(monster + 0x6dc, now ? 0 : own);
  };
  cpu.setU32(MONSTERS + 0x1220, monster);
  cpu.setU32(monster + 0x638, 2);
  cpu.setU16(monster + 0x2e4, 500);
  moves(own, tracks[own]!);
  h.meets();
  cpu.native.set(AT.rf_rejoin_meet, () => {
    for (const n of others) cpu.setU32(LINKS + n * 0x20, 6);
    return 1;
  });
  cpu.native.set(AT.rf_rejoin_create, () => {
    cpu.setU32(UNITS + 0xc + cpu.reg[5]! * 4, UNIT);
    return UNIT;
  });
  h.seconds(2, h.ping);
  for (const n of others) h.state(n, GONE);
  let stage = APART;
  let silent = -1;
  const all = () => {
    h.ping();
    now += 15;
    for (const who of others) {
      if (who === silent) continue;
      h.bobby(stage, stage === APART ? 1 << who : 7, who, 0, 7);
      if (stage >= READY)
        h.told(0, 5, false, Number(stage !== READY), 0, undefined, {
          ...{ who, track: tracks[who]!, age: now - since[who]! },
          runs: first[tracks[who]!] === who,
        });
    }
  };
  h.seconds(3, all);
  stage = READY;
  h.seconds(1, all);
  assert.deepEqual(others.map((n) => cpu.u8(SESSION + 0x68 + n)), [HERE, HERE]); // prettier-ignore
  stage = BACK;
  return {
    ...{ ...h, all, moves },
    loses: (n: number) => ((silent = n), h.state(n, GONE)),
    run: () => [cpu.u8(monster + 0x6db), cpu.u8(monster + 0x6dc)],
    /** The game's own settling of who runs it, as it has the players' records then: null if it isn't asked to do so by itself. */
    settles: (with_: (present: number[]) => void) => {
      const args = MENU + 0x600;
      const present = () => [0, 1, 2].filter((n) => cpu.u8(PLAYERS + 0x30 + n * 0x8c));
      let asked: number[] | null = null;
      for (const n of [0, 1, 2]) cpu.setU8(PLAYERS + 0x30 + n * 0x8c, 1);
      cpu.native.set(AT.rf_rejoin_settle_site, () => (with_((asked = present())), 0));
      cpu.setU32(args, monster);
      cpu.setU32(args + 24, AT.rf_rejoin_settle_site);
      cpu.setU32(args + 28, AT.rf_rejoin_settle_site);
      cpu.setU32(args + 32, 0);
      h.hooks(args);
      assert.deepEqual(present(), [0, 1, 2]);
      return asked;
    },
    /** Another now runs the one a player is at. */
    runs: (n: number) => (first[tracks[n]!] = n),
    gives: (to: number) => {
      cpu.setU8(monster + 0x6db, 0);
      cpu.setU8(monster + 0x6dc, to);
    },
  };
}

test("split three ways, each at another monster: one who gets to the next is given whose it is there", () => {
  const h = threeWays(0, [0, 1, 2]);
  h.seconds(20, h.all);
  assert.equal(h.run()[0], 1, "nobody else is at the first");
  h.moves(0, 1);
  h.seconds(2, h.all);
  assert.deepEqual(h.run(), [0, 1], "Bobby's, not Carla's, who's past it");
  assert.equal(h.said.at(-1), BACK, "it waits for Carla's yet");
  assert.deepEqual([h.packet(1), h.packet(2)], [true, false]);
  h.moves(1, 2);
  h.moves(0, 2);
  h.seconds(2, h.all);
  assert.deepEqual(h.run(), [0, 2]);
  assert.equal(h.said.at(-1), WHOLE);
});

test("the game hands a monster only to those who are at it, and lets those claim it", () => {
  const h = threeWays(0, [0, 1, 0]);
  h.seconds(5, h.all);
  assert.deepEqual(h.settles(() => {}), [0, 2]); // prettier-ignore
  h.moves(2, 1);
  h.seconds(1, h.all);
  assert.deepEqual(h.settles(() => {}), [0]); // prettier-ignore
  h.moves(0, 1);
  h.seconds(3, h.all);
  assert.equal(
    h.settles(() => {}),
    null,
    "together, it's the game's alone",
  );
});

test("a monster that nobody at it runs is taken up, by who's had it the longest", () => {
  // Carla gets to the second, which comes out as Anna's, who's past it.
  const h = threeWays(2, [2, 2, 0]);
  h.seconds(5, h.all);
  h.moves(2, 1);
  assert.deepEqual(h.run(), [0, 0]);
  h.seconds(3, h.all);
  assert.deepEqual(h.run(), [1, 2]);
  // Given to one who isn't there, before this knew.
  h.gives(0);
  h.seconds(1, h.all);
  assert.equal(h.run()[0], 0, "a handover may be on its way");
  h.seconds(2, h.all);
  assert.deepEqual(h.run(), [1, 2]);
});

test("two who both take themselves for the first at a monster: it's the first player's", () => {
  for (const own of [0, 1]) {
    // Each has the other's as some frames newer than its own.
    const h = threeWays(own, [1, 1, 0]);
    h.cpu.setU8(UNIT + 0x8000 + 0x6db, 1);
    h.runs(1 - own);
    h.seconds(3, h.all);
    h.cpu.setU8(UNIT + 0x8000 + 0x6db, 1);
    h.seconds(5, h.all);
    assert.equal(h.run()[0], Number(own === 0));
  }
});

test("the last monster's body, there until the next is out, is nobody's to run nor to hear of", () => {
  const h = threeWays(1, [2, 1, 0]);
  const { cpu } = h;
  for (const n of [0, 1, 2]) {
    cpu.setU32(QUEST + 0x768 + n * 4, UNIT + 0x6000 + n * 0x40);
    cpu.setU16(UNIT + 0x6000 + n * 0x40 + 0x2c, n);
  }
  let sent = 0;
  cpu.native.set(AT.rf_rejoin_monster, () => (sent++, 0));
  h.seconds(5, h.all);
  h.moves(1, 2);
  cpu.setU16(UNIT + 0x8000 + 0x4ac, 1); // the second's yet
  h.gives(0);
  sent = 0;
  h.seconds(5, h.all);
  assert.deepEqual([h.run()[0], sent, h.packet(0)], [0, 0, false]);
  cpu.setU16(UNIT + 0x8000 + 0x4ac, 2);
  h.seconds(1, h.all);
  assert.equal(h.packet(0), true);
});

test("one who gets to a monster doesn't claim it from who runs it as it comes out", () => {
  const h = threeWays(1, [2, 0, 1]);
  h.seconds(5, h.all);
  h.moves(1, 1);
  h.seconds(0.5, h.all);
  h.cpu.setU8(UNIT + 0x8000 + 0x6dc, 0);
  assert.deepEqual(h.settles(() => {}), [1, 2]); // prettier-ignore
  assert.deepEqual(h.run(), [0, 2], "Carla's, who's there");
});

test("a handover between two who are at a monster is left as it is", () => {
  const h = threeWays(0, [1, 2, 1]);
  h.seconds(5, h.all);
  h.gives(2);
  h.seconds(1, h.all); // Carla's last words may be from before it
  h.runs(2);
  h.seconds(10, h.all);
  assert.deepEqual(h.run(), [0, 2]);
});

test("a monster isn't touched by one behind it, whoever of those at it runs it", () => {
  const h = threeWays(1, [1, 1, 0]);
  h.seconds(20, h.all);
  assert.deepEqual(h.run(), [0, 0], "Anna's");
  assert.deepEqual([h.packet(0), h.packet(2)], [true, false]);
});

test("another lost again: the two left still see to the monsters they aren't both at", () => {
  const h = threeWays(0, [0, 1, 0]);
  h.seconds(15, h.all);
  h.loses(2);
  h.seconds(5, h.all);
  assert.equal(h.said.at(-1), BACK);
  assert.equal(h.packet(1), false);
  h.moves(0, 1);
  h.seconds(2, h.all);
  assert.equal(h.said.at(-1), APART);
  assert.deepEqual([h.packet(1), ...h.run()], [true, 0, 1]);
});

test("a hunter cut off isn't signed in again for a disc without this that their game dropped first", () => {
  for (const order of [
    [1, 2],
    [2, 1],
  ]) {
    // prettier-ignore
    const h = hunt({ old: [2] });
    let joins = 0;
    h.cpu.native.set(AT.sceNetAdhocctlJoin, () => (joins++, 0));
    h.cpu.native.set(AT.sceNetAdhocctlGetState, () => (h.cpu.setU32(h.cpu.reg[4]! >>> 0, 0), 0));
    h.cpu.native.set(AT.rf_hall_peer_list, () => (h.cpu.setU32(h.cpu.reg[4]! >>> 0, 0), 0));
    h.inHall();
    h.seconds(2, () => (h.ping(), h.hears(1), h.hears(2)));
    h.seconds(6, () => {});
    for (const n of order) {
      h.state(n, GONE);
      h.seconds(1, () => {});
    }
    h.seconds(30, () => {});
    assert.deepEqual([joins, h.shown()], [0, []], String(order));
  }
});

test("with a disc without this in the party nobody is told to wait, nor signed in again", () => {
  for (const old of [[], [2]]) {
    const h = hunt({ old });
    let [joins, plates, listed] = [0, 0, true];
    h.cpu.native.set(AT.sceNetAdhocctlJoin, () => (joins++, 0));
    h.cpu.native.set(AT.rf_rejoin_plate, () => (plates++, 0));
    h.cpu.native.set(AT.sceNetAdhocctlGetState, () => (h.cpu.setU32(h.cpu.reg[4]! >>> 0, 0), 0));
    h.cpu.native.set(AT.rf_hall_peer_list, () => {
      h.cpu.setU32(h.cpu.reg[4]! >>> 0, listed ? 0x98 : 0);
      return 0;
    });
    h.cpu.setU32(UNITS + 0xc + 1 * 4, UNIT);
    h.inHall();
    h.seconds(2, () => (h.ping(), h.hears(1), h.hears(2)));
    // Bobby's is lost: said, but his place isn't kept on the screen.
    h.state(1, GONE);
    h.seconds(4, () => (h.ping(), h.hears(2)));
    assert.deepEqual(h.shown(), ["Bobby lost connection"]);
    assert.equal(plates, Number(!old.length));
    // Then this one's.
    h.state(2, GONE);
    listed = false;
    h.seconds(6, () => {});
    assert.deepEqual(
      h.shown(),
      old.length ? ["You lost connection"] : ["~C05You lost connection", "Reconnecting"],
    );
    h.seconds(20, () => {});
    assert.equal(h.shown().length, Number(!old.length));
    assert.equal(joins > 0, !old.length);
  }
});

test("once the one whose disc is without this has quit, the others can be put together", () => {
  const h = hunt({ old: [2] });
  let plates = 0;
  h.cpu.native.set(AT.rf_rejoin_plate, () => (plates++, 0));
  h.cpu.setU32(UNITS + 0xc + 1 * 4, UNIT);
  h.seconds(2, () => (h.ping(), h.bobby()));
  h.state(2, GONE);
  h.seconds(4, () => (h.ping(), h.bobby()));
  h.seconds(4, () => (h.ping(), h.hears(1)));
  h.said.length = 0;
  h.seconds(3, () => (h.ping(), h.hears(1)));
  assert.deepEqual(h.said, [], "the party is whole without them");
  h.state(1, GONE);
  h.seconds(4, h.ping);
  h.shown();
  assert.equal(plates, 1);
});

test("another version's words are heard only as they say one has left", () => {
  const h = hunt({ old: [1] });
  h.cpu.setU8(SESSION + 0x22, 2);
  h.meets();
  h.seconds(2, h.ping);
  h.state(1, GONE);
  h.seconds(3, () => (h.ping(), h.bobby(APART, 0b010, 1, 0, 0b011, VERSION + 1)));
  h.seconds(3, () => (h.ping(), h.bobby(READY, 0b011, 1, 0, 0b011, VERSION + 1)));
  assert.equal(h.cpu.u8(SESSION + 0x69), GONE, "not let in");
  assert.ok(!h.said.includes(LINKING));
  assert.deepEqual(h.shown(), ["Bobby lost connection"]);
  h.said.length = 0;
  h.seconds(1, () => (h.ping(), h.bobby(LEFT, 0, 1, 0, 0, VERSION + 1)));
  h.seconds(10, h.ping);
  h.said.length = 0;
  h.seconds(3, h.ping);
  assert.deepEqual(h.said, [], "nobody is waited for");
});

test("a part broken in the other copy is here before its monster falls, and a captured one is no kill", () => {
  const h = met(0, 5, false, false, 0, { pacts: true });
  const { cpu } = h;
  const BROKEN = QUEST + 0x5c2 + 7;
  let fell: number[] | null = null;
  let [frame, spared, falls] = [0, 0, 0];
  cpu.native.set(
    PACTS.rf_pact_captured,
    () => (h.pact.captured.push(cpu.reg[4]!), (spared ||= frame), 0),
  );
  cpu.native.set(AT.rf_rejoin_hear, () => {
    if (cpu.u8(cpu.reg[6]! >>> 0) === 7) falls ||= frame;
    if (cpu.u8(cpu.reg[6]! >>> 0) === 7) fell ??= [cpu.u8(BROKEN), ...h.pact.captured.slice(0, 1)];
    return 0;
  });
  const [list, file] = [UNIT + 0x5000, UNIT + 0x6000];
  cpu.setU32(QUEST + 0x71c, list);
  cpu.setU32(QUEST + 0x50, file);
  cpu.setU32(list + 8, 1);
  cpu.setU32(list + 12, 0x10);
  cpu.setU16(file + 0x10, 20);
  cpu.setU8(file + 0x14, 1);
  cpu.setU16(file + 0x10 + 0x2e, 2);
  cpu.setU16(file + 0x10 + 0x3c, 0xffff);
  Object.assign(h.theirs, { captured: true, more: { broken: 1, deal: 0xabcd } });
  h.seconds(11, () => (frame++, h.both()));
  assert.deepEqual(fell, [0b10, 20]);
  assert.ok(spared && falls - spared >= 12, "known at once: it may fall in another's game first");
  assert.ok(h.pact.late.includes(0xabcd), "and its pacts are");
});
