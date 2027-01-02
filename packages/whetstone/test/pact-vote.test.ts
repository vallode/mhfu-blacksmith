// The Hunter's Pact vote on an online quest: blob/pact-vote.c with blob/pact.c,
// against a stand-in for Whetstone's server (apps/adhoc-server/src/pacts.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects } from "../src/blob/link.js";
import { PACT_VOTE_OBJECTS } from "../src/blob/pact-vote-object.js";
import { pactObjects } from "../src/patches/pact.js";
import { readFileSync } from "node:fs";
import { apart, channels, seen } from "./colour-vision.js";
import { saved } from "./save-data.js";
import { SHARED_PORT, netShareObjects } from "./game.js";
import {
  ANY_LEVEL,
  B,
  CUTSCENES,
  DEFAULT_DROPS,
  EQUIPMENT_BOX,
  EXTERNS,
  FREE_SLOT_FN,
  HEADER,
  HUNTER,
  LARGE,
  PAUSE,
  UNIT_MANAGER,
  LEVEL_FN,
  POOL,
  FOOT_Y,
  PRINTED,
  QUEST,
  REWARD_BOX,
  TABLES,
  setPartBreaks,
  closeWindow,
  offers,
  quest,
  type Quest,
} from "./pact-harness.js";

const BEACON = [0x3e, 0x5d, 0x1a, 0xbe, 0x7b, 0xd8];
const OWN_MAC = [0x02, 0, 0, 0, 0, 0x01];
const OTHER_MAC = [0x02, 0, 0, 0, 0, 0x02];
const THIRD_MAC = [0x02, 0, 0, 0, 0, 0x03];
const MAGIC = 0x314b4e4c;
const PACT = 17;
const PACT_STATE = 18;
const SOUL = 19;
const SOUL_STATE = 20;
const FULL = 0x10000;
const PARTY = 4;
/** The host's three cards, 12 bytes each, as `struct rf_vote_card`. */
const CARDS = 36;
const WOULD_BLOCK = 0x80410709;
const PORT = SHARED_PORT;
enum Phase {
  Gathering,
  Voting,
  Decided,
  None,
}
const SEALED = 0x80;

/** The net's state, as the pact's online test and the vote read it (the harness's network global). */
const NET_GLOBAL = 0x08a631a0;
const LINK = 0x08a70300;
const FNS = {
  create: 0x08a80000,
  remove: 0x08a80010,
  send: 0x08a80020,
  recv: 0x08a80030,
  ether: 0x08a80040,
  lan: 0x08a80050,
};
const VOTE_EXTERNS = {
  ...EXTERNS,
  rf_net_state: NET_GLOBAL,
  rf_net_online: 0x100,
  rf_net_link: LINK,
  rf_net_pdp_create: FNS.create,
  rf_net_pdp_delete: FNS.remove,
  rf_net_pdp_send: FNS.send,
  rf_net_pdp_recv: FNS.recv,
  rf_net_ether: FNS.ether,
  rf_online_lan: FNS.lan,
};

interface Pact {
  quest: number;
  flags: number;
  kinds: number;
  votes: number;
  departure: number;
  /** What the cards pay, from the host. */
  cards?: Buffer;
}

/** A disc with the vote linked, online, and its socket's traffic. */
function online(
  options: {
    mac?: number[];
    cleared?: (id: number) => number;
    noSound?: boolean;
    lan?: boolean;
  } = {},
) {
  const q = quest(
    POOL,
    [LARGE],
    ANY_LEVEL,
    DEFAULT_DROPS,
    LEVEL_FN,
    800,
    FREE_SLOT_FN,
    VOTE_EXTERNS as typeof EXTERNS,
    options.cleared ?? null,
    { online: true, noSound: options.noSound },
    [...pactObjects(), ...decodeObjects(PACT_VOTE_OBJECTS), ...netShareObjects()],
  );
  const { cpu } = q;
  hunters(q, 2);
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  const bytes = (at: number, n: number) =>
    Buffer.from(Array.from({ length: n }, (_, k) => cpu.u8(at + k)));
  const sent: Pact[] = [];
  const souls: { seed: number; sum: number; faints: number }[] = [];
  let lastSeed = 0x1234567;
  const inbox: Buffer[] = [];
  let sockets = 0;
  let closed = 0;
  cpu.native.set(FNS.ether, () => {
    cpu.write(arg(0), Buffer.from(options.mac ?? OWN_MAC));
    return 0;
  });
  cpu.native.set(FNS.lan, () => (options.lan ? 1 : 0));
  cpu.native.set(FNS.create, () => {
    assert.equal(arg(1), PORT);
    sockets++;
    return 1;
  });
  cpu.native.set(FNS.remove, () => {
    closed++;
    return 0;
  });
  cpu.native.set(FNS.send, () => {
    assert.deepEqual([...bytes(arg(1), 6)], BEACON);
    assert.equal(arg(2), PORT);
    const p = bytes(arg(3), arg(4));
    assert.equal(p.readUInt32LE(0), MAGIC);
    if (p[4] === SOUL) {
      assert.equal(p.length, 20);
      assert.equal(p[16], 1, "version");
      souls.push({ seed: p.readUInt32LE(8), sum: p.readInt32LE(12), faints: p.readUInt16LE(18) });
      return 0;
    }
    assert.equal(p[4], PACT);
    assert.ok(p.length === 20 || p.length === 20 + CARDS);
    assert.equal(p[11], 1, "version");
    sent.push({
      quest: p.readUInt16LE(8),
      flags: p[10]!,
      kinds: p.readUInt32LE(12),
      votes: p[16]!,
      departure: p[17]! | (p[18]! << 8) | (p[19]! << 16),
      ...(p.length > 20 && { cards: Buffer.from(p.subarray(20)) }),
    });
    return 0;
  });
  cpu.native.set(FNS.recv, () => {
    const p = inbox.shift();
    if (!p) return WOULD_BLOCK;
    cpu.write(arg(1), Buffer.from(BEACON));
    cpu.write(arg(3), p);
    cpu.setU32(arg(4), p.length);
    return 0;
  });
  const goOnline = (on: boolean) => {
    q.setOnline(on);
    cpu.setU8(LINK, on ? 1 : 0);
    cpu.setU8(LINK + 5, on ? 4 : 0);
  };
  goOnline(true);
  return {
    q,
    sent,
    souls,
    seed: () => lastSeed,
    /** The server's SOUL_STATE. */
    soul: (pool: number, counted: number, faints = 0, seed = lastSeed) => {
      const p = Buffer.alloc(24);
      p.writeUInt32LE(MAGIC, 0);
      p[4] = SOUL_STATE;
      p.writeUInt32LE(seed, 8);
      p.writeInt32LE(pool, 12);
      p.writeInt32LE(counted, 16);
      p.writeUInt16LE(faints, 20);
      inbox.push(p);
    },
    goOnline,
    sockets: () => sockets,
    closed: () => closed,
    /** The server's PACT_STATE, for the quest the disc last asked about. */
    state: (
      phase: Phase,
      o: {
        seed?: number;
        kinds?: number;
        left?: number;
        taken?: number;
        host?: number;
        voters?: [number[], number, string?][];
        quest?: number;
        /** The host's; null for none yet. Left out, ones that say nothing here: the disc's own stay. */
        cards?: Buffer | null;
      } = {},
    ) => {
      const voters = o.voters ?? [
        [OWN_MAC, 0],
        [OTHER_MAC, 0],
      ];
      const p = Buffer.alloc(8 + 16 + voters.length * 24);
      p.writeUInt32LE(MAGIC, 0);
      p[4] = PACT_STATE;
      p.writeUInt16LE(o.quest ?? sent.at(-1)!.quest, 8);
      p[10] = phase;
      p[11] = voters.length;
      if (o.seed) lastSeed = o.seed;
      p.writeUInt32LE(o.seed ?? lastSeed, 12);
      p.writeUInt32LE((o.kinds ?? sent.at(-1)!.kinds) >>> 0, 16);
      p.writeUInt16LE(o.left ?? 200, 20);
      p[22] = o.taken ?? 0;
      p[23] = o.host ?? 0;
      voters.forEach(([mac, votes, name], k) => {
        Buffer.from(mac).copy(p, 24 + k * 24);
        p[24 + k * 24 + 6] = votes;
        Buffer.from(name ?? "", "utf16le").copy(p, 24 + k * 24 + 8, 0, 16);
      });
      const cards = o.cards === undefined ? Buffer.alloc(CARDS, 0xff) : o.cards;
      inbox.push(cards ? Buffer.concat([p, cards]) : p);
    },
  };
}

/** The unit manager's hunter slots: `n` hunters on the quest, this one first. */
function hunters(q: Quest, n: number) {
  for (let k = 0; k < 4; k++)
    q.cpu.setU32(UNIT_MANAGER + 0xc + k * 4, k < n ? HUNTER + k * 0x2000 : 0);
}

/** Starts a quest and runs frames until the disc has asked. */
function begin(d: ReturnType<typeof online>, n = 1) {
  d.q.setUpQuest(90000 + n);
  d.q.cpu.setU16(HEADER + 0x64, 1000 + n); // its quest ID
  d.q.settle();
  for (let k = 0; k < 4 && d.sent.length === 0; k++) d.q.frame();
}

/** The card pacts' penalties, in order, once the window shows. */
const penalties = (q: Quest) => offers(q.frame()).map((o) => o.penalty);

/** In a PACT's kinds: "a faint fails this quest, so One cart is left out" (pact.c, VOTE_ONE_FAINT). */
const ONE_FAINT = 0x100;

test("online, One cart is left out where a faint fails the quest, only if every disc in the vote says so", () => {
  /** Starts a quest that pays `reward`, less `faint` a faint; what it asked. */
  const start = (d: ReturnType<typeof online>, n: number, reward: number, faint: number) => {
    d.q.setUpQuest(90000 + n);
    d.q.cpu.setU16(HEADER + 0x64, 21000 + n);
    d.q.cpu.setU32(QUEST + 0x14, reward);
    d.q.cpu.setU32(QUEST + 0x18, faint);
    d.q.settle();
    for (let k = 0; k < 4 && d.sent.length === 0; k++) d.q.frame();
    return d.sent[0]!.kinds;
  };
  const dealt = (d: ReturnType<typeof online>, seed: number, kinds: number) => {
    d.state(Phase.Voting, { seed, kinds });
    for (let k = 0; k < 3; k++) d.q.frame();
    return penalties(d.q);
  };
  let carts = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const one = online();
    const kinds = start(one, 1, 1000, 1000);
    assert.ok(kinds & ONE_FAINT, "it says so");
    const cards = dealt(one, seed * 7919, kinds);
    assert.equal(cards.length, 3);
    assert.ok(!cards.some((p) => /^(One cart|Hunted)/.test(p)), cards.join(", "));

    // A release from before it is in the party: the bit is gone, and the cards are what that disc
    // deals, as on a quest of three faints.
    const three = online();
    const plain = start(three, 1, 900, 300);
    assert.equal(plain, kinds & ~ONE_FAINT);
    const old = dealt(three, seed * 7919, plain);
    const mixed = online();
    start(mixed, 1, 1000, 1000);
    assert.deepEqual(dealt(mixed, seed * 7919, kinds & ~ONE_FAINT), old, `seed ${seed}`);
    if (old.some((p) => /^One cart/.test(p))) carts++;

    // One whose reward is down to its last faint as the cards come deals what the others do.
    const late = online();
    start(late, 1, 900, 300);
    late.q.cpu.setU32(QUEST + 0x14, 300);
    assert.deepEqual(dealt(late, seed * 7919, plain), old, `seed ${seed}, late`);
  }
  assert.ok(carts > 0);
});

test("online, the quest waits for the vote: a PACT for the quest, eligible and fresh, and no window yet", () => {
  const d = online();
  begin(d);
  assert.ok(d.sent.length >= 1);
  const ask = d.sent[0]!;
  assert.equal(ask.quest, 1001);
  assert.equal(ask.flags, 1 | 2);
  assert.equal(ask.votes, 0);
  // No penalty about one hunter alone: Hunted, Unseen, Solo, the curses.
  const ONLINE_OUT = 0x100 | 0x200 | 0x200000 | 0x800000 | 0x1000000;
  assert.equal(ask.kinds & ONLINE_OUT, 0);
  assert.ok(ask.kinds & 1, "a large monster");
  assert.deepEqual(offers(d.q.frame()), []);
  assert.deepEqual(d.q.windows(), []);
  // Asked again every second while it waits, not every frame.
  const gaps: number[] = [];
  let last = d.sent.length;
  let since = 0;
  for (let k = 0; k < 95; k++) {
    d.q.frame();
    since++;
    if (d.sent.length === last) continue;
    gaps.push(since);
    last = d.sent.length;
    since = 0;
  }
  assert.deepEqual(gaps.slice(1), [30, 30]);
  // Still waiting: told it's gathering, nothing shows.
  d.state(Phase.Gathering, { seed: 0, voters: [[OWN_MAC, 0]] });
  d.q.frame();
  d.q.frame();
  assert.deepEqual(d.q.windows(), []);
  for (let k = 0; k < 30; k++) d.q.frame();
  assert.equal(d.sent.at(-1)!.flags, 1, "no longer fresh once the server's answered");
});

/** Sets the quest's cutscene object, with a cutscene playing in it or not. */
function cutscene({ cpu }: Quest, playing: boolean) {
  const object = 0x09d00000;
  cpu.setU32(CUTSCENES, object);
  cpu.setU32(object + 0x88, playing ? 1 : 0);
}

test("the vote isn't asked for while the quest's opening cutscene plays, which hides the window", () => {
  const d = online();
  cutscene(d.q, true);
  begin(d);
  for (let k = 0; k < 2000; k++) d.q.frame(); // over a minute: Lao-Shan Lung's
  assert.equal(d.sent.length, 0);
  cutscene(d.q, false);
  for (let k = 0; k < 4; k++) d.q.frame();
  assert.equal(d.sent[0]?.flags, 1 | 2, "asked as the cutscene ends, as at any quest's start");
  d.state(Phase.Voting, { seed: 0x1234, host: 0 });
  d.q.frame();
  assert.equal(offers(d.q.frame()).length, 3);
});

test("offline, a cutscene doesn't hold the pacts back: their window waits for the HUD by itself", () => {
  const d = online();
  d.goOnline(false);
  cutscene(d.q, true);
  d.q.setUpQuest(90001);
  d.q.settle();
  assert.equal(offers(d.q.frame()).length, 3);
  assert.equal(d.sent.length, 0);
});

test("two discs given one seed and the same kinds draw the same penalties, whatever their own seeds", () => {
  for (const seed of [1, 0xdeadbeef, 77777, 0x13572468]) {
    const a = online();
    const b = online({ mac: OTHER_MAC });
    // Different frames before the quest: their own seeds differ.
    for (let k = 0; k < 7; k++) b.q.frame();
    begin(a);
    begin(b);
    const kinds = a.sent[0]!.kinds & b.sent[0]!.kinds;
    a.state(Phase.Voting, { seed, kinds });
    b.state(Phase.Voting, { seed, kinds });
    a.q.frame();
    b.q.frame();
    const pa = penalties(a.q);
    assert.equal(pa.length, 3);
    assert.deepEqual(penalties(b.q), pa, `seed ${seed}`);
  }
});

test("online the window stops the game too, with the pause byte, as the game's own pause refuses there", () => {
  const d = online();
  begin(d);
  assert.equal(d.q.cpu.u8(PAUSE), 0, "not while it waits for the vote");
  d.q.cpu.setU32(QUEST + 0x10, 80000);
  d.state(Phase.Voting, { host: 1 });
  d.q.frame();
  d.q.frame();
  assert.equal(offers(d.q.frame()).length, 3, "drawn from the quest frame, the HUD hook skipped");
  assert.equal(d.q.cpu.u8(PAUSE), 2, "paused: no play update, so no monsters, heat or cold");
  // The clock waits, as offline (paused, the game doesn't tick it; held even where it did).
  d.q.cpu.setU32(QUEST + 0x10, 79990);
  d.q.frame();
  assert.equal(d.q.cpu.u32(QUEST + 0x10), 80000);
  // Decided: the cards show it, still paused, then the game goes on.
  d.state(Phase.Decided, { taken: 0b001, host: 1 });
  d.q.frame();
  assert.equal(d.q.cpu.u8(PAUSE), 2, "still paused while the sealing shows");
  closeWindow(d.q);
  d.q.frame();
  assert.equal(d.q.cpu.u8(PAUSE), 0, "going on, by the game's unpause, as offline");
  assert.deepEqual(
    d.q.pauses,
    ["mute", "stop", "unpause"],
    "the sound stopped as pause stops it (its own call refuses online), then unpause",
  );
});

test("online, the game isn't stopped while a hunter on the quest is out of the vote", () => {
  const d = online();
  const pactOpen = () => d.q.cpu.call(d.q.symbol("rf_pact_open"), []) >>> 0;
  hunters(d.q, 3);
  begin(d);
  assert.equal(pactOpen(), 0, "waiting for the vote: window not open yet");
  d.q.cpu.setU32(QUEST + 0x10, 80000);
  d.state(Phase.Voting, { host: 1 }); // two voters, three hunters
  d.q.frame();
  d.q.frame();
  assert.equal(offers(d.q.frame()).length, 3);
  assert.equal(d.q.cpu.u8(PAUSE), 0, "the third plays on, so the others do too");
  assert.equal(pactOpen(), 1, "rf_pact_open is still 1 while choosing pacts unpaused");
  // Not stopped, the clock runs: the others play.
  d.q.cpu.setU32(QUEST + 0x10, 79990);
  d.q.frame();
  assert.equal(d.q.cpu.u32(QUEST + 0x10), 79990);
  assert.deepEqual(d.q.pauses, []);
  d.q.cpu.setU32(QUEST + 0x10, 79600);
  // The third joins the vote: now the party stops.
  d.state(Phase.Voting, {
    host: 1,
    voters: [
      [OWN_MAC, 0],
      [OTHER_MAC, 0],
      [THIRD_MAC, 0],
    ],
  });
  d.q.frame();
  d.q.frame();
  assert.equal(d.q.cpu.u8(PAUSE), 2);
  // A fourth hunter turns up, out of the vote: the game goes on again.
  hunters(d.q, 4);
  d.q.frame();
  assert.equal(d.q.cpu.u8(PAUSE), 0);
  assert.equal(offers(d.q.frame()).length, 3, "the window stays");
  assert.equal(pactOpen(), 1);
  // Decided with a pact taken: rf_pact_open stays 1 until the sealing finishes closing.
  d.state(Phase.Decided, { taken: 0b001, host: 1 });
  d.q.frame();
  assert.equal(pactOpen(), 1, "still 1 while the sealed cards show");
  closeWindow(d.q);
  assert.equal(pactOpen(), 0, "0 once the pact window has closed");
});

test("online, without pause's sound calls the game isn't stopped", () => {
  const d = online({ noSound: true });
  begin(d);
  d.state(Phase.Voting, { host: 1 });
  d.q.frame();
  d.q.frame();
  assert.equal(offers(d.q.frame()).length, 3);
  assert.equal(d.q.cpu.u8(PAUSE), 0);
  assert.deepEqual(d.q.pauses, []);
});

test("leaving the quest with the window open online lets the game go on", () => {
  const d = online();
  begin(d);
  d.state(Phase.Voting, { host: 1 });
  d.q.frame();
  d.q.frame();
  assert.equal(d.q.cpu.u8(PAUSE), 2);
  d.q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task\0")); // the village's task where game_task was
  d.q.frame();
  assert.equal(d.q.cpu.u8(PAUSE), 0);
});

test("votes go to the server; the host's decision seals what it took", () => {
  const d = online();
  begin(d);
  d.state(Phase.Voting, { host: 1 });
  d.q.frame();
  d.q.frame();
  assert.equal(offers(d.q.frame()).length, 3);
  // Take the first card: sent at once.
  d.q.press(B.cross);
  assert.equal(d.sent.at(-1)!.votes, 0b001);
  // Ready, at the foot: sent with SEALED, and the window stays open.
  d.q.press(B.down);
  d.q.press(B.cross);
  assert.equal(d.sent.at(-1)!.votes, 0b001 | SEALED);
  assert.ok(d.q.frame().some((l) => l.includes("Ready")));
  assert.ok(d.q.frame().some((l) => l.includes("Host decides")));
  assert.equal(offers(d.q.frame()).length, 3);
  // Pressed again: not ready.
  d.q.press(B.cross);
  assert.equal(d.sent.at(-1)!.votes, 0b001);
  // The host takes the second card and seals: that, and not ours, is sealed (the others fall away).
  const cards = offers(d.q.frame());
  d.state(Phase.Decided, { taken: 0b010, host: 1 });
  d.q.frame();
  const sealed = offers(d.q.frame());
  assert.deepEqual(
    sealed.map((o) => [o.penalty, o.taken]),
    [[cards[1]!.penalty, true]],
  );
  closeWindow(d.q);
  const sends = d.sent.length;
  for (let k = 0; k < 100; k++) d.q.frame();
  assert.equal(d.sent.length, sends, "decided: no more asking");
  assert.equal(d.closed(), 0, "the shared socket stays open for the other features");
});

test("the host is told it decides, and the others' votes show as paw prints on the cards", () => {
  const d = online();
  begin(d);
  d.state(Phase.Voting, {
    host: 0,
    voters: [
      [OWN_MAC, 0b001, "Ann"],
      [OTHER_MAC, 0b100],
      [THIRD_MAC, 0b100, "Cy"],
    ],
  });
  d.q.frame();
  const lines = d.q.frame();
  const printed = PRINTED.get(lines)!;
  assert.ok(lines.some((l) => l.includes("You decide")));
  assert.ok(lines.some((l) => l.includes("0/3 ready")));
  assert.ok(
    lines.some((l) => l.includes(" 20s")),
    "200 tenths",
  );
  for (let k = 0; k < 30; k++) d.q.frame();
  assert.ok(
    d.q.frame().some((l) => l.includes(" 19s")),
    "counting down between answers",
  );
  const fills = d.q.fills();
  const coloured = (rgb: number) =>
    fills.filter(
      (f) => f[4] === rgb >> 16 && f[5] === ((rgb >> 8) & 0xff) && f[6] === (rgb & 0xff),
    );
  const box = (runs: number[][]) => ({
    x: Math.min(...runs.map((f) => f[0]!)),
    y: Math.min(...runs.map((f) => f[1]!)),
    right: Math.max(...runs.map((f) => f[0]! + f[2]!)),
    bottom: Math.max(...runs.map((f) => f[1]! + f[3]!)),
  });
  // Each other hunter's print, in its colour, in the third card's top left; none for this hunter's own vote.
  const third = 12 + 2 * 156;
  const prints = [coloured(0xf0e442), coloured(0x0072b2)].map((runs) => ({
    card: box(runs.filter((f) => f[1]! < FOOT_Y)),
    legend: box(runs.filter((f) => f[1]! > FOOT_Y)),
  }));
  for (const { card, legend } of prints) {
    assert.ok(card.x >= third && card.right <= third + 144 / 2 - 16, "left of the reward's icon");
    assert.ok(card.bottom - card.y <= 14 && legend.bottom - legend.y <= 14, "a small print");
  }
  assert.equal(prints[0]!.card.y, prints[1]!.card.y, "side by side");
  assert.ok(prints[1]!.card.x >= prints[0]!.card.right, "not over each other");
  assert.equal(coloured(0x56b4e9).length, 0, "this hunter's own vote is its stamp");
  // Each with a shadow: the black runs under them.
  const shadows = fills.filter((f) => f[4] === 0 && f[5] === 0 && f[6] === 0 && f[7] === 0x90);
  assert.equal(shadows.length, coloured(0xf0e442).length + coloured(0x0072b2).length);
  // The legend names the others, a name the server sent, else "Hunter" and their place.
  const names = printed.filter((p) => p.y > FOOT_Y + 28 && !p.raw.startsWith("~C01"));
  assert.deepEqual(
    names.map((p) => p.text),
    ["Hunter 2", "Cy"],
  );

  // A guest's legend says which of the others is the host.
  const guest = online();
  begin(guest);
  guest.state(Phase.Voting, {
    host: 1,
    voters: [
      [OWN_MAC, 0],
      [OTHER_MAC, 0, "Bo"],
    ],
  });
  guest.q.frame();
  const legend = PRINTED.get(guest.q.frame())!.filter(
    (p) => p.y > FOOT_Y + 28 && !p.raw.startsWith("~C01"),
  );
  assert.deepEqual(
    legend.map((p) => p.text),
    ["Bo host"],
  );
});

test("no pacts for the party, or no word from the server: no window", () => {
  const none = online();
  begin(none);
  none.state(Phase.None, { seed: 0 });
  for (let k = 0; k < 5; k++) none.q.frame();
  assert.deepEqual(none.q.windows(), []);

  const lost = online();
  begin(lost);
  for (let k = 0; k < 310; k++) lost.q.frame();
  assert.deepEqual(lost.q.windows(), []);
  const sends = lost.sent.length;
  for (let k = 0; k < 60; k++) lost.q.frame();
  assert.equal(lost.sent.length, sends, "lost: it stops asking");

  // The net going down while it waits loses the vote too.
  const down = online();
  begin(down);
  down.goOnline(false);
  down.q.setOnline(true); // the pact still takes the quest for online; the vote's net is gone
  for (let k = 0; k < 5; k++) down.q.frame();
  assert.deepEqual(down.q.windows(), []);
  const said = down.q.cpu.call(down.q.symbol("rf_pact_said"), []) >>> 0;
  assert.equal(said, 2 ** 30, "the server's log hears the vote was lost");
});

test("once a state has come, the vote waits 20 s of silence for the next (a relay reopening, a server restart)", () => {
  /** A disc that has heard a gathering state. */
  const heard = () => {
    const disc = online();
    begin(disc);
    disc.state(Phase.Gathering, { seed: 0, voters: [[OWN_MAC, 0]] });
    disc.q.frame();
    return disc;
  };
  const d = heard();
  // 15 s with no answer: past the 10 s that a disc with no word at all gives up after.
  for (let k = 0; k < 450; k++) d.q.frame();
  const asks = d.sent.length;
  for (let k = 0; k < 31; k++) d.q.frame();
  assert.ok(d.sent.length > asks, "still asking, once a second");
  d.state(Phase.Voting, { left: 200 });
  d.q.frame();
  d.q.frame();
  assert.equal(offers(d.q.frame()).length, 3, "the vote goes on");

  const gone = heard();
  for (let k = 0; k < 610; k++) gone.q.frame();
  const sends = gone.sent.length;
  for (let k = 0; k < 60; k++) gone.q.frame();
  assert.equal(gone.sent.length, sends, "20 s: lost, it stops asking");
  gone.state(Phase.Voting, { left: 200 });
  for (let k = 0; k < 5; k++) gone.q.frame();
  assert.deepEqual(gone.q.windows(), []);
});

test("a slow link: late states that never decide don't hold the hunter past 30 seconds from the quest's start", () => {
  const d = online();
  begin(d);
  const start = d.sent.length;
  // A state every second, each as old as the link: the vote always 20 s from its end.
  d.state(Phase.Voting, { left: 200 });
  d.q.frame();
  d.q.frame();
  assert.equal(offers(d.q.frame()).length, 3);
  d.q.press(B.cross);
  d.q.press(B.down);
  d.q.press(B.cross);
  assert.ok(d.sent.length > start);
  let frames = 0;
  let shown = 99;
  while (d.q.windows().length && frames < 2000) {
    if (frames % 30 === 0) d.state(Phase.Voting, { left: 200 });
    const lines = d.q.frame();
    const seconds = lines.map((l) => /(\d+)s /.exec(l)).find(Boolean);
    if (seconds) shown = Math.min(shown, Number(seconds[1]));
    frames++;
  }
  assert.ok(frames < 900, `let go by the deadline: ${frames} frames`);
  assert.ok(
    shown <= 1,
    `the countdown runs down to the deadline, not the late states' 20 s: ${shown}`,
  );
  // Lost: nothing sealed, nothing more asked.
  const sends = d.sent.length;
  for (let k = 0; k < 60; k++) d.q.frame();
  assert.equal(d.sent.length, sends);
  assert.deepEqual(d.q.windows(), []);
});

test("the deadline runs from the first open vote, not the quest's start: a slow gathering still votes and seals", () => {
  const d = online();
  begin(d);
  // 25 s of gathering (late answers), then the vote opens with its 20 s.
  for (let k = 0; k < 750; k++) {
    if (k % 30 === 0) d.state(Phase.Gathering, { seed: 0, voters: [[OWN_MAC, 0]] });
    d.q.frame();
  }
  d.state(Phase.Voting, { left: 200, host: 1 });
  d.q.frame();
  d.q.frame();
  // The decision comes 27 s later, past the vote's 20 s but within its 10 s of grace.
  for (let k = 0; k < 810; k++) {
    if (k % 30 === 0) d.state(Phase.Voting, { left: 0, host: 1 });
    d.q.frame();
  }
  const cards = offers(d.q.frame());
  assert.equal(cards.length, 3, "still open");
  d.state(Phase.Decided, { taken: 0b001, host: 1 });
  d.q.frame();
  assert.deepEqual(
    offers(d.q.frame()).map((o) => [o.penalty, o.taken]),
    [[cards[0]!.penalty, true]],
  );
});

test("each PACT names its departure: the same through one quest, another on the next", () => {
  const d = online();
  begin(d, 1);
  for (let k = 0; k < 70; k++) d.q.frame();
  const first = d.sent.map((p) => p.departure);
  assert.ok(first.length >= 3);
  assert.ok(first[0]! > 0 && first[0]! < 1 << 24);
  assert.ok(first.every((n) => n === first[0]));
  // Back to the village, and out on the same quest again.
  d.q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task\0"));
  for (let k = 0; k < 10; k++) d.q.frame();
  d.q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  const sends = d.sent.length;
  begin(d, 1);
  for (let k = 0; k < 40 && d.sent.length === sends; k++) d.q.frame();
  assert.ok(d.sent.length > sends, "asked about the next quest");
  assert.notEqual(d.sent.at(-1)!.departure, first[0]);
});

test("a vote decided before this hunter saw it open shows the cards and seals them at once", () => {
  const d = online();
  begin(d);
  d.state(Phase.Decided, { taken: 0b101 });
  d.q.frame();
  d.q.frame();
  const list = offers(d.q.frame());
  assert.equal(list.length, 2, "the first and third; the second falls away");
  assert.ok(list.every((o) => o.taken));
  closeWindow(d.q);
});

test("a PACT_STATE for another quest, or with more voters than it can hold, changes nothing", () => {
  const d = online();
  begin(d);
  d.state(Phase.Voting, { quest: 4 });
  d.state(Phase.Voting, {
    voters: Array.from({ length: 9 }, () => [OWN_MAC, 0] as [number[], number]),
  });
  for (let k = 0; k < 3; k++) d.q.frame();
  assert.deepEqual(d.q.windows(), []);
});

test("a hunter who hasn't earned pacts still asks, not eligible, so the party has none", () => {
  const d = online({ cleared: () => 0 });
  begin(d);
  assert.equal(d.sent[0]!.flags & 1, 0);
});

test("Second Look's redraw is off online: the cards are the party's", () => {
  const d = online();
  d.q.perks(1 << 9); // RF_PACT_LOOK
  begin(d);
  d.state(Phase.Voting);
  d.q.frame();
  const before = penalties(d.q);
  d.q.press(B.square);
  assert.deepEqual(penalties(d.q), before);
});

test("leaving the quest ends the vote: nothing more is sent", () => {
  const d = online();
  begin(d);
  d.q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task\0")); // the village's task where game_task was
  d.q.frame();
  const sends = d.sent.length;
  for (let k = 0; k < 40; k++) d.q.frame();
  assert.equal(d.sent.length, sends);
});

test("the paw prints' colours: a party of four told apart with any colour blindness, all clear of the parchment", () => {
  const source = readFileSync(new URL("../blob/pact-window.c", import.meta.url), "utf8");
  const list = /track_colours\[RF_VOTE_VOTERS\] = \{([^}]*)\}/.exec(source)![1]!;
  const colours = [...list.matchAll(/0x([0-9a-f]{6})/g)].map((m) => parseInt(m[1]!, 16));
  assert.equal(colours.length, 8);
  const PARCHMENT = 0xd8c49a;
  for (const vision of ["normal", "protan", "deutan", "tritan"]) {
    const at = (c: number) => seen(channels(c), vision);
    for (let i = 0; i < 4; i++) {
      for (let j = i + 1; j < 4; j++) {
        const d = apart(at(colours[i]!), at(colours[j]!));
        assert.ok(d >= 12, `${vision}: prints ${i + 1} and ${j + 1} ${d.toFixed(1)} apart`);
      }
    }
    // Past four (six hunters in a room), the numbers tell them apart; each still stands out on the card.
    for (const [k, c] of colours.entries()) {
      const d = apart(at(c), at(PARCHMENT));
      assert.ok(d >= 7, `${vision}: print ${k + 1} ${d.toFixed(1)} from the parchment`);
    }
  }
});

test("online, Break's part is the party's: drawn from the seed, the same on every disc", () => {
  // A monster with two parts Break could name; each disc's own random would pick either.
  setPartBreaks([
    { emId: LARGE, bit: 1, flinches: 2, all: false, parts: [6], name: "head" },
    { emId: LARGE, bit: 2, flinches: 2, all: false, parts: [7], name: "tail" },
  ]);
  const discs = [online(), online()];
  setPartBreaks([]);
  for (let k = 0; k < 37; k++) discs[1]!.q.frame(); // another moment, so another own seed
  const named = new Set<string>();
  let breaks = 0;
  for (let n = 1; n <= 24; n++) {
    const parts = discs.map((d) => {
      const { q } = d;
      q.setUpQuest(90000 + n);
      q.cpu.setU16(HEADER + 0x64, 1000 + n);
      for (const at of [0x728, 0x738]) q.cpu.load(QUEST + at, [0x11, LARGE | (1 << 16), 0, 0]);
      q.cpu.setU8(QUEST + 0x67c, 1);
      q.cpu.setU8(QUEST + 0x5c2 + LARGE, 0);
      const m = q.monster(0, 3000, 1.5);
      q.cpu.setU16(m + 0x580 + 6 * 8, 300);
      q.cpu.setU16(m + 0x580 + 7 * 8, 300);
      q.settle();
      const before = d.sent.length;
      for (let k = 0; k < 4 && d.sent.length === before; k++) q.frame();
      d.state(Phase.Voting, { seed: 0x9e000 + n * 7919, kinds: 1 | 1024 });
      q.frame();
      return offers(q.frame()).find((o) => /^Break/.test(o.penalty))?.penalty;
    });
    assert.equal(parts[0], parts[1], `quest ${n}: the same on both discs`);
    if (parts[0]) {
      named.add(parts[0].split(" ")[1]!);
      breaks++;
    }
  }
  assert.ok(breaks >= 6, `Break dealt on ${breaks} quests`);
  assert.deepEqual([...named].sort(), ["head", "tail"], "either part, by the seed");
});

test("a hunter not in the vote isn't its host, even with nobody hosting", () => {
  for (const voters of [[], [[OTHER_MAC, 0]]] as [number[], number][][]) {
    const d = online();
    begin(d);
    d.state(Phase.Voting, { host: 0xff, voters });
    d.q.frame();
    const lines = d.q.frame();
    assert.ok(
      lines.some((l) => l.includes("Host decides")),
      `${voters.length} voters`,
    );
    assert.ok(!lines.some((l) => l.includes("You decide") || l.includes("Seal the pact")));
  }
  // Its own place as the host: it decides.
  const d = online();
  begin(d);
  d.state(Phase.Voting, {
    host: 1,
    voters: [
      [OTHER_MAC, 0],
      [OWN_MAC, 0],
    ],
  });
  d.q.frame();
  assert.ok(d.q.frame().some((l) => l.includes("You decide")));
});

// ---------------------------------------------------------------------------
// Soullink online: the party's health, kept by the server (apps/adhoc-server/src/souls.ts).

const HP = 0x2e4;
const RED = 0x41c;
const MOST = 0x41e;
const HIT = 0x285;
const soullink = (o: { penalty: string }) => o.penalty === "Soullink: party shares health";

/** Online with Soullink decided: the hunter at 100 health, its socket's SOULs from the seal on. */
function souled(from = 1) {
  for (let n = from; n < 400; n++) {
    const d = online();
    begin(d, n);
    assert.ok(d.sent[0]!.kinds & PARTY, "a disc with Soullink's talk says so");
    const seed = Math.imul(n, 0x9e3779b1) >>> 0 || 1;
    d.state(Phase.Voting, { kinds: d.sent[0]!.kinds, seed });
    d.q.frame();
    const list = offers(d.q.frame());
    const k = list.findIndex(soullink);
    if (k < 0) continue;
    d.q.cpu.setU16(HUNTER + MOST, 100);
    d.q.cpu.setU16(HUNTER + HP, 100);
    d.q.cpu.setU16(HUNTER + RED, 100);
    d.state(Phase.Decided, { kinds: d.sent[0]!.kinds, taken: 1 << k });
    d.q.frame();
    closeWindow(d.q);
    return { ...d, n, card: list[k]! };
  }
  throw new Error("Soullink never offered");
}
const hp = (d: { q: Quest }) => (d.q.cpu.u16(HUNTER + HP) << 16) >> 16;

test("Soullink for the party only where the server keeps PARTY: a party of two or more", () => {
  for (let n = 1; n < 200; n++) {
    const d = online();
    begin(d, n);
    d.state(Phase.Voting, {
      kinds: d.sent[0]!.kinds & ~PARTY,
      seed: Math.imul(n, 0x9e3779b1) >>> 0 || 1,
    });
    d.q.frame();
    assert.ok(!offers(d.q.frame()).some(soullink));
  }
  souled();
});

test("Soullink online: the hunter's changes go to the server, and their health is the server's whole", () => {
  const d = souled();
  for (let k = 0; k < 20; k++) d.q.frame();
  assert.equal(d.souls.at(-1)!.seed, d.seed(), "the vote's seed");
  assert.equal(d.souls.at(-1)!.sum, 0);
  // Nothing heard yet: their health is their own.
  d.q.cpu.setU16(HUNTER + HP, 75);
  d.q.frame();
  assert.equal(hp(d), 75);
  const quarter = d.souls.length;
  for (let k = 0; k < 4; k++) d.q.frame();
  assert.equal(d.souls.at(-1)!.sum, -FULL / 4, "sent soon after the change");
  assert.ok(d.souls.length > quarter);
  // The server counted it, and another hunter's quarter too.
  d.soul(FULL / 2, -FULL / 4);
  d.q.frame();
  d.q.frame();
  assert.equal(hp(d), 50);
  assert.equal(
    d.q.cpu.u16(HUNTER + RED),
    75,
    "their own hit's red stays; another's isn't red to win back",
  );
  // A hit the server hasn't counted yet shows at once.
  d.q.cpu.setU16(HUNTER + HP, 40);
  d.q.frame();
  assert.equal(hp(d), 40);
  // Its counting changes nothing more.
  d.soul(FULL * 0.4, (-FULL * 0.35) | 0);
  d.q.frame();
  d.q.frame();
  assert.equal(hp(d), 40);
  // A heal past full: at most full.
  d.q.cpu.setU16(HUNTER + HP, 100);
  d.soul(FULL, 0);
  d.q.frame();
  d.q.frame();
  assert.equal(hp(d), 100);
  // Every half second with nothing new.
  const before = d.souls.length;
  for (let k = 0; k < 31; k++) d.q.frame();
  assert.ok(d.souls.length - before >= 2 && d.souls.length - before <= 3);
});

test("Soullink online: the whole run out on this hunter's change is their faint; on another's, it's full", () => {
  const d = souled();
  d.soul(FULL, 0);
  d.q.frame();
  // Another hunter's change ran it out: full again, no faint here.
  d.soul(FULL, 0, 0);
  d.q.cpu.setU16(HUNTER + HP, 90);
  d.q.frame();
  d.soul(FULL, -FULL / 10, 0);
  d.q.frame();
  d.q.frame();
  assert.equal(hp(d), 100);
  // This hunter's: the game's faint, asked for once.
  d.soul(FULL, -FULL / 10, 1);
  d.q.frame();
  d.q.frame();
  assert.equal(hp(d), 0);
  assert.equal(d.q.cpu.u8(HUNTER + HIT), 2);
  assert.equal(d.q.cpu.u16(HUNTER + 0x3ca), 0xe, "one that no weapon blocks");
  // The hit lost, the hunter standing: asked for again.
  d.q.cpu.setU8(HUNTER + HIT, 0);
  for (let k = 0; k < 5; k++) d.q.frame();
  assert.equal(d.q.cpu.u8(HUNTER + HIT), 2);
  // A heal before the faint is taken back: it isn't the cart's.
  d.q.cpu.setU16(HUNTER + HP, 30);
  d.q.frame();
  assert.equal(hp(d), 0);
  // Answered (fainted): no more.
  d.q.cpu.setU8(HUNTER + HIT, 0);
  d.q.cpu.setU8(HUNTER + 0x298, 3);
  for (let k = 0; k < 5; k++) d.q.frame();
  assert.equal(d.q.cpu.u8(HUNTER + HIT), 0);
  // Back from the cart: the refill isn't a heal, and isn't sent.
  d.q.cpu.setU8(HUNTER + 0x298, 4);
  const sum = d.souls.at(-1)!.sum;
  d.q.cpu.setU16(HUNTER + HP, 100);
  d.soul(FULL, sum, 1);
  for (let k = 0; k < 20; k++) d.q.frame();
  assert.equal(d.souls.at(-1)!.sum, sum);
  assert.equal(hp(d), 100);
});

test("Soullink online: the game's own faint is one more of this hunter's, sent, and counted once", () => {
  const d = souled();
  assert.equal(d.closed(), 0, "the shared socket stays open");
  d.soul(FULL, 0);
  d.q.frame();
  d.q.cpu.setU16(HUNTER + HP, 0);
  d.q.cpu.setU8(HUNTER + 0x298, 3); // the action group the game's faint sets with it
  for (let k = 0; k < 5; k++) d.q.frame();
  assert.deepEqual(
    { sum: d.souls.at(-1)!.sum, faints: d.souls.at(-1)!.faints },
    { sum: 0, faints: 1 },
    "the faint said, not a hit to the whole",
  );
  assert.equal(d.q.cpu.u8(HUNTER + HIT), 0, "no hit added to the game's own");
  // Back before the server's caught up: their health is their own, and no faint.
  d.q.cpu.setU8(HUNTER + 0x298, 4);
  d.q.cpu.setU16(HUNTER + HP, 100);
  d.soul(FULL / 2, 0, 0);
  for (let k = 0; k < 5; k++) d.q.frame();
  assert.equal(hp(d), 100);
  // Caught up: no second faint.
  d.soul(FULL, 0, 1);
  for (let k = 0; k < 5; k++) d.q.frame();
  assert.equal(d.q.cpu.u8(HUNTER + HIT), 0);
  assert.equal(hp(d), 100);
  assert.equal(d.souls.at(-1)!.faints, 1);
});

test("Soullink online: the server counting the faint first, then the game's own, is one faint", () => {
  const d = souled();
  d.soul(FULL, 0, 1);
  d.q.cpu.setU16(HUNTER + HP, 0); // the same hit, fainting them in the game
  d.q.cpu.setU8(HUNTER + 0x298, 3); // the action group the game's faint sets with it
  for (let k = 0; k < 5; k++) d.q.frame();
  assert.equal(d.souls.at(-1)!.faints, 1);
  d.q.cpu.setU16(HUNTER + HP, 100);
  d.q.cpu.setU8(HUNTER + 0x298, 4);
  for (let k = 0; k < 5; k++) d.q.frame();
  assert.equal(d.q.cpu.u8(HUNTER + HIT), 0);
  assert.equal(hp(d), 100);
});

test("Soullink online: no word from the server for long, and the pact isn't held", () => {
  const d = souled();
  for (let k = 0; k < 300 + 600 + 5; k++) d.q.frame();
  const sends = d.souls.length;
  for (let k = 0; k < 40; k++) d.q.frame();
  assert.equal(d.souls.length, sends, "no more SOULs");
  // An answer now changes nothing.
  d.soul(FULL / 2, 0);
  d.q.frame();
  d.q.frame();
  assert.equal(hp(d), 100);
  d.q.complete();
  d.q.frame();
  assert.equal(d.q.cpu.u16(saved("pact_marks")), 0, "no marks for a pact not held");
});

test("Soullink online: a pact not held takes back the zenny or the draws it paid, and a faint's share", () => {
  const seen = { zenny: 0, draws: 0 };
  for (let from = 1; from < 400 && (!seen.zenny || !seen.draws); from++) {
    const d = souled(from);
    from = d.n;
    if (/^Zenny/.test(d.card.reward)) {
      assert.ok(d.q.cpu.u32(QUEST + 0x14) > 900, "paid at the seal");
      if (!seen.zenny++) {
        // One faint meanwhile: the reward down by its penalty.
        d.q.cpu.setU32(QUEST + 0x14, d.q.cpu.u32(QUEST + 0x14) - d.q.cpu.u32(QUEST + 0x18));
      }
    } else if (/^Quest rewards/.test(d.card.reward)) {
      assert.ok(d.q.cpu.u8(TABLES + 3) > 3, "added at the seal");
      seen.draws++;
    } else continue;
    for (let k = 0; k < 300 + 600 + 5; k++) d.q.frame();
    const near = (a: number, b: number) => assert.ok(Math.abs(a - b) <= 1, `${a}z, not ${b}z`);
    near(d.q.cpu.u32(QUEST + 0x18), 300);
    assert.ok(d.q.cpu.u32(QUEST + 0x18) >= 300, "three faints still take all of it");
    near(d.q.cpu.u32(QUEST + 0x14), /^Zenny/.test(d.card.reward) && seen.zenny === 1 ? 600 : 900);
    assert.equal(d.q.cpu.u8(TABLES + 3), 3);
  }
  assert.ok(seen.zenny && seen.draws);
});

test("Soullink online: an elite after two faints keeps its zenny when the pact isn't held", () => {
  let d = souled();
  while (!/^Zenny/.test(d.card.reward)) d = souled(d.n + 1);
  const { cpu } = d.q;
  for (let k = 0; k < 2; k++) {
    cpu.setU32(QUEST + 0x14, cpu.u32(QUEST + 0x14) - cpu.u32(QUEST + 0x18));
    d.q.frame();
  }
  // As elite.c's move_zenny() does.
  const was = cpu.u32(QUEST + 0x14);
  const now = was + 450;
  cpu.setU32(QUEST + 0x14, now);
  cpu.setU32(QUEST + 0x18, Math.ceil((cpu.u32(QUEST + 0x18) * now) / was));
  cpu.call(d.q.symbol("rf_pact_reward_moved"), [was, now]);
  for (let k = 0; k < 300 + 600 + 5; k++) d.q.frame();
  // A third of the quest's own 900z is left, and the pact's share of what was there is off.
  const paid = cpu.u32(QUEST + 0x14);
  assert.ok(Math.abs(paid - 750) <= 2, `${paid}z, not 750z`);
  assert.equal(Math.ceil(paid / cpu.u32(QUEST + 0x18)), 1, "one faint left");
});

test("Soullink online: a big quest's zenny keeps its faints when the pact isn't held", () => {
  let first = souled();
  while (!/^Zenny/.test(first.card.reward)) first = souled(first.n + 1);
  // Past 32 bits multiplied, where a zenny too many was left.
  for (const now of [220_716, 220_812, 220_908, 221_004]) {
    const d = souled(first.n);
    const { cpu } = d.q;
    // Raised as a whole, with elites and Connections.
    const was = cpu.u32(QUEST + 0x14);
    cpu.setU32(QUEST + 0x14, now);
    cpu.setU32(QUEST + 0x18, Math.ceil(now / 3));
    cpu.call(d.q.symbol("rf_pact_reward_raised"), [was, now]);
    d.q.frame();
    const left = now - Math.ceil(now / 3); // a faint
    cpu.setU32(QUEST + 0x14, left);
    for (let k = 0; k < 300 + 600 + 5; k++) d.q.frame();
    const paid = cpu.u32(QUEST + 0x14);
    assert.ok(paid < left, "taken back");
    assert.ok(Math.abs(paid - (left * 900) / was) < 9, `${paid}z of ${left}z`);
    assert.equal(Math.ceil(paid / cpu.u32(QUEST + 0x18)), 2, `${now}z`);
  }
});

test("online, a Time limit sealed after another hunter's isn't cut from their cut clock again", () => {
  const TIME = QUEST + 0x10;
  for (let n = 1; ; n++) {
    assert.ok(n < 400, "Time limit never offered");
    const d = online();
    begin(d, n);
    d.q.cpu.setU32(HEADER + 0x5c, 90_000); // 50 minutes, 30 ticks a second
    const kinds = d.sent[0]!.kinds;
    const seed = Math.imul(n, 0x9e3779b1) >>> 0 || 1;
    d.state(Phase.Voting, { kinds, seed });
    d.q.frame();
    const k = offers(d.q.frame()).findIndex((o) => /^Time limit: 1[67]/.test(o.penalty));
    if (k < 0) continue;
    // This hunter isn't stopped (one on the quest is out of the vote): the host's cut clock comes in first.
    hunters(d.q, 3);
    d.q.frame();
    d.q.cpu.setU32(TIME, 29_900);
    d.q.frame();
    d.state(Phase.Decided, { kinds, taken: 1 << k });
    d.q.frame();
    closeWindow(d.q);
    assert.ok(d.q.cpu.u32(TIME) > 29_000, `${d.q.cpu.u32(TIME)} ticks left`);
    assert.equal(d.q.cpu.u32(HEADER + 0x5c), 30_000, "and the limit is the third");
    return;
  }
});

test("Soullink online: a lost faint is asked for again though the server goes quiet", () => {
  const d = souled();
  const frames = (n: number) => {
    for (let k = 0; k < n; k++) d.q.frame();
  };
  // Quiet for almost as long as the pact is held for, then the last health goes.
  frames(550);
  d.q.cpu.setU16(HUNTER + HP, 0);
  frames(100);
  assert.equal(d.q.cpu.u8(HUNTER + HIT), 2);
  // Back from the cart, still not a word: then it's let go.
  d.q.cpu.setU8(HUNTER + HIT, 0);
  d.q.cpu.setU8(HUNTER + 0x298, 3);
  d.q.frame();
  d.q.cpu.setU8(HUNTER + 0x298, 4);
  d.q.cpu.setU16(HUNTER + HP, 100);
  frames(100);
  assert.equal(hp(d), 100);
  const sends = d.souls.length;
  frames(40);
  assert.equal(d.souls.length, sends, "no more SOULs");
});

test("Soullink online: a pact held to the end pays its marks", () => {
  const d = souled();
  for (let k = 0; k < 20; k++) d.q.frame();
  d.soul(FULL, 0);
  d.q.frame();
  d.q.complete();
  d.q.frame();
  assert.ok(d.q.cpu.u16(saved("pact_marks")) >= 2);
});

test("Soullink online: a state for another seed, or a whole out of range, changes nothing; no word lately leaves the health its own", () => {
  const d = souled();
  d.soul(FULL / 2, 0, 0, 0x7654321);
  d.soul(FULL + 1, 0);
  d.soul(-1, 0);
  d.q.frame();
  d.q.frame();
  assert.equal(hp(d), 100);
  d.soul(FULL / 2, 0);
  d.q.frame();
  d.q.frame();
  assert.equal(hp(d), 50);
  for (let k = 0; k < 310; k++) d.q.frame();
  d.q.cpu.setU16(HUNTER + HP, 45);
  d.q.frame();
  assert.equal(hp(d), 45, "the server's gone quiet: their own");
});

test("Soullink online: leaving the quest stops the SOULs; offline closes the shared socket", () => {
  const d = souled();
  for (let k = 0; k < 20; k++) d.q.frame();
  d.q.cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("lobby_task\0"));
  d.q.frame();
  const sends = d.souls.length;
  for (let k = 0; k < 40; k++) d.q.frame();
  assert.equal(d.souls.length, sends);
  const e = souled();
  for (let k = 0; k < 20; k++) e.q.frame();
  const before = e.closed();
  e.goOnline(false);
  e.q.frame();
  assert.equal(e.closed(), before + 1);
  const sends2 = e.souls.length;
  for (let k = 0; k < 20; k++) e.q.frame();
  assert.equal(e.souls.length, sends2, "nothing sent offline");
});

const HOST_FIRST: [number[], number][] = [
  [OWN_MAC, 0],
  [OTHER_MAC, 0],
];

/** A host with these Guild perks, its window open on `seed`, and the cards it sent. */
function hostOf(seed: number, perks = 0) {
  const host = online();
  host.q.perks(perks);
  begin(host);
  host.state(Phase.Voting, { seed, host: 0, voters: HOST_FIRST, cards: null });
  for (let k = 0; k < 4; k++) host.q.frame();
  return host;
}

/** A guest, its frames before the quest (so its own draw) another's, told of the vote with no cards yet. */
function guestOf(seed: number, kinds: number, perks = 0) {
  const guest = online({ mac: OTHER_MAC });
  guest.q.perks(perks);
  begin(guest);
  guest.state(Phase.Voting, { seed, kinds, host: 0, voters: HOST_FIRST, cards: null });
  return guest;
}

test("a guest's cards pay what the host's do, the host's perks and all, and that's what it's paid", () => {
  const ALL = 0xffffffff & ~(1 << 9);
  let differed = 0;
  for (const seed of [1, 0xdeadbeef, 77777, 0x13572468, 5, 6, 7, 8, 9, 10]) {
    const host = hostOf(seed, ALL);
    const kinds = host.sent[0]!.kinds;
    const cards = host.sent.at(-1)!.cards!;
    assert.equal(cards.length, CARDS);
    const own = guestOf(seed, kinds);
    for (let k = 0; k < 60; k++) own.q.frame();
    const guest = guestOf(seed, kinds);
    for (let k = 0; k < 5; k++) guest.q.frame();
    assert.deepEqual(guest.q.windows(), [], "waits for the host's cards");
    guest.state(Phase.Voting, { seed, kinds, host: 0, voters: HOST_FIRST, cards });
    for (let k = 0; k < 3; k++) guest.q.frame();
    const want = offers(host.q.frame());
    assert.equal(want.length, 3);
    assert.deepEqual(offers(guest.q.frame()), want, `seed ${seed}`);
    if (JSON.stringify(offers(own.q.frame())) !== JSON.stringify(want)) differed++;
    // Decided, all three: both are paid the same.
    const paid = [host, guest].map((d) => {
      d.state(Phase.Decided, { seed, kinds, taken: 0b111, host: 0, voters: HOST_FIRST, cards });
      d.q.frame();
      closeWindow(d.q);
      d.q.complete();
      return {
        zenny: d.q.cpu.u32(QUEST + 0x14),
        box: d.q.cpu.bytes(REWARD_BOX, 32 * 4).toString("hex"),
        gear: d.q.cpu.bytes(EQUIPMENT_BOX, 12 * 20).toString("hex"),
      };
    });
    assert.deepEqual(paid[1], paid[0], `seed ${seed}`);
  }
  assert.ok(differed > 0, "left to itself, the guest's cards pay something else");
});

test("a host that never says what its cards pay: the guest's window opens with its own", () => {
  const guest = guestOf(5, 0xffff & ~(0x100 | 0x200));
  for (let k = 0; k < 30; k++) guest.q.frame();
  assert.deepEqual(guest.q.windows(), []);
  for (let k = 0; k < 25; k++) guest.q.frame();
  assert.equal(offers(guest.q.frame()).length, 3);
  assert.ok(
    guest.sent.every((p) => !p.cards),
    "a guest sends no cards",
  );
});

test("Your Terms online is the host's: its change reaches the guests, who have none of their own", () => {
  const TERMS = 1 << 11; // RF_PACT_TERMS
  const host = hostOf(5, TERMS);
  const kinds = host.sent[0]!.kinds;
  const guest = guestOf(5, kinds, TERMS);
  guest.state(Phase.Voting, { host: 0, kinds, cards: host.sent.at(-1)!.cards! });
  for (let k = 0; k < 4; k++) guest.q.frame();
  const before = offers(guest.q.frame());
  assert.deepEqual(before, offers(host.q.frame()));
  guest.q.press(B.r);
  assert.deepEqual(offers(guest.q.frame()), before);
  const first = host.sent.at(-1)!.cards!;
  host.q.press(B.r);
  const changed = host.sent.at(-1)!.cards!;
  assert.ok(!changed.equals(first), "sent at once");
  guest.state(Phase.Voting, { host: 0, kinds, cards: changed });
  guest.q.frame();
  const after = offers(guest.q.frame());
  assert.notDeepEqual(after, before);
  assert.deepEqual(after, offers(host.q.frame()));
  // Decided with the cards from before a change that came too late: the host has those too.
  host.state(Phase.Decided, { host: 0, kinds, taken: 0b111, cards: first });
  host.q.frame();
  assert.deepEqual(
    offers(host.q.frame()).map((o) => o.reward),
    before.map((o) => o.reward),
  );
});

test("a host's card that makes no sense here leaves the guest's own", () => {
  const kinds = hostOf(5).sent[0]!.kinds;
  const good = hostOf(5).sent.at(-1)!.cards!;
  const own = guestOf(5, kinds);
  for (let k = 0; k < 60; k++) own.q.frame();
  const want = offers(own.q.frame());
  const spoil: Record<string, (c: Buffer, at: number) => void> = {
    penalty: (c, at) => c.writeUInt8(c[at]! ^ 1, at),
    reward: (c, at) => c.writeUInt8(9, at + 1),
    zenny: (c, at) => c.writeUInt32LE(1_000_000, at + 8),
    "draws, none": (c, at) => c.set([1, 0, 0], at + 1),
    "draws, too many": (c, at) => c.set([1, 0, 200], at + 1),
    "an unknown item": (c, at) => (c.set([2, 0xff, 1], at + 1), c.writeUInt16LE(1999, at + 4)),
    "an unknown piece": (c, at) => (c.set([3, 5, 1], at + 1), c.writeUInt16LE(3999, at + 4)),
    "no items": (c, at) => (c.set([2, 0xff, 0], at + 1), c.writeUInt16LE(202, at + 4)),
    "too many items": (c, at) => (c.set([2, 0xff, 100], at + 1), c.writeUInt16LE(202, at + 4)),
    "a piece as an item": (c, at) => (c.set([2, 5, 1], at + 1), c.writeUInt16LE(40, at + 4)),
    "a jackpot": (c, at) => (c.set([4, 0, 0], at + 1), c.writeUInt16LE(0xffff, at + 4)),
  };
  for (const [what, change] of Object.entries(spoil)) {
    const cards = Buffer.from(good);
    for (let k = 0; k < 3; k++) change(cards, k * 12);
    const guest = guestOf(5, kinds);
    guest.state(Phase.Voting, { host: 0, kinds, seed: 5, cards });
    for (let k = 0; k < 4; k++) guest.q.frame();
    assert.deepEqual(offers(guest.q.frame()), want, what);
  }
});

test("a guest's game stops with the host's while it waits for the host's cards, and its window still opens", () => {
  const TIME = QUEST + 0x10;
  const guest = guestOf(5, 0xffff & ~(0x100 | 0x200));
  guest.q.cpu.setU32(TIME, 80000);
  for (let k = 0; k < 3; k++) guest.q.frame();
  assert.deepEqual(guest.q.windows(), []);
  assert.equal(guest.q.cpu.u8(PAUSE), 2, "stopped, with no window yet");
  guest.q.cpu.setU32(TIME, 79990);
  guest.q.frame();
  assert.equal(guest.q.cpu.u32(TIME), 80000, "the clock waits");
  for (let k = 0; k < 50; k++) guest.q.frame();
  assert.equal(offers(guest.q.frame()).length, 3);
  assert.equal(guest.q.cpu.u8(PAUSE), 2);
  guest.state(Phase.Decided, { seed: 5, taken: 0, host: 0, voters: HOST_FIRST, cards: null });
  for (let k = 0; k < 3; k++) guest.q.frame();
  assert.equal(guest.q.cpu.u8(PAUSE), 0);
  // The vote lost while it waits: the game goes on.
  const lost = guestOf(5, 0xffff & ~(0x100 | 0x200));
  for (let k = 0; k < 3; k++) lost.q.frame();
  assert.equal(lost.q.cpu.u8(PAUSE), 2);
  lost.state(Phase.None, { seed: 0 });
  for (let k = 0; k < 3; k++) lost.q.frame();
  assert.equal(lost.q.cpu.u8(PAUSE), 0);
});

test("Your Terms is a guest's own where the host's cards never came", () => {
  const kinds = hostOf(5).sent[0]!.kinds;
  const guest = guestOf(5, kinds, 1 << 11);
  for (let k = 0; k < 60; k++) guest.q.frame();
  const before = offers(guest.q.frame());
  guest.q.press(B.r);
  assert.notDeepEqual(offers(guest.q.frame()), before);
});

test("a guest the vote passes to keeps the party's cards, and sends its own only with Your Terms", () => {
  const TERMS = 1 << 11;
  const host = hostOf(5, 0xffffffff & ~(1 << 9));
  const kinds = host.sent[0]!.kinds;
  const cards = host.sent.at(-1)!.cards!;
  const next = online({ mac: OTHER_MAC });
  next.q.perks(TERMS);
  begin(next);
  // The first host left before this one's window opened.
  const voters: [number[], number][] = [[OTHER_MAC, 0]];
  const alone = { seed: 5, kinds, host: 0, voters, cards };
  next.state(Phase.Voting, alone);
  for (let k = 0; k < 40; k++) next.q.frame();
  assert.deepEqual(offers(next.q.frame()), offers(host.q.frame()));
  assert.ok(next.sent.every((p) => !p.cards));
  next.q.press(B.r);
  const sent = next.sent.at(-1)!.cards;
  assert.ok(sent && !sent.equals(cards));
  const changed = offers(next.q.frame());
  next.state(Phase.Voting, alone); // an answer from before the change
  for (let k = 0; k < 3; k++) next.q.frame();
  assert.deepEqual(offers(next.q.frame()), changed);
});

test("a guest with a full equipment box keeps its own reward in place of a piece it couldn't get", () => {
  const host = hostOf(5);
  const kinds = host.sent[0]!.kinds;
  const cards = Buffer.from(host.sent.at(-1)!.cards!);
  cards.set([3, 5, 1], 1); // the first card pays the Bone Kris
  cards.writeUInt16LE(40, 4);
  cards.writeUInt32LE(0, 8);
  const reward = (full: boolean) => {
    const guest = online({ mac: OTHER_MAC });
    if (full) for (let s = 0; s < 1000; s++) guest.q.cpu.setU8(EQUIPMENT_BOX + s * 12, 1);
    begin(guest);
    guest.state(Phase.Voting, { seed: 5, kinds, host: 0, voters: HOST_FIRST, cards });
    for (let k = 0; k < 4; k++) guest.q.frame();
    return offers(guest.q.frame())[0]!.reward;
  };
  assert.match(reward(false), /Bone Kris/);
  assert.doesNotMatch(reward(true), /Bone Kris/);
});

/** `struct rf_pact_deal`, as a hunter of the party hands it to one who's back with it. */
function deal(taken: number, kinds: number, seed = 0x1234567) {
  const p = Buffer.alloc(48, 0xff);
  p.writeUInt32LE(seed, 0);
  p.writeUInt32LE(kinds, 4);
  p.set([taken, 0], 8);
  return p;
}
const DEAL = 0x09f00000;

test("a hunter cut off as the party voted takes its pacts up once they're back with it", () => {
  const party = online();
  begin(party);
  party.state(Phase.Decided, { taken: 0b101 });
  for (let k = 0; k < 3; k++) party.q.frame();
  const sealed = penalties(party.q);
  assert.equal(sealed.length, 2);
  closeWindow(party.q);
  party.q.cpu.call(party.q.symbol("rf_pact_deal"), [DEAL]);
  const theirs = Buffer.from(Array.from({ length: 48 }, (_, k) => party.q.cpu.u8(DEAL + k)));
  assert.equal(theirs.readUInt32LE(0), party.seed());
  assert.equal(theirs[8], 0b101);

  const hand = (d: ReturnType<typeof online>, bytes: Buffer) => {
    d.q.cpu.write(DEAL, bytes);
    d.q.cpu.call(d.q.symbol("rf_pact_deal_late"), [DEAL]);
    for (let k = 0; k < 3; k++) d.q.frame();
  };
  const lost = () => {
    const d = online();
    begin(d);
    for (let k = 0; k < 310; k++) d.q.frame();
    d.q.cpu.call(d.q.symbol("rf_pact_deal"), [DEAL]);
    assert.equal(d.q.cpu.u8(DEAL + 8), 0, "it has none to hand on");
    return d;
  };
  const back = lost();
  hand(back, theirs);
  assert.deepEqual(penalties(back.q), sealed, "the same two");
  closeWindow(back.q);
  const said = back.q.cpu.call(back.q.symbol("rf_pact_said"), []) >>> 0;
  assert.equal(said & (2 ** 30), 0, "no lost vote for the log any more");
  // Past half the quest, the time gone isn't taken for another's Time limit (see_clock).
  const late = lost();
  for (const left of [60000, 40000]) {
    late.q.cpu.setU32(QUEST + 0x10, left);
    late.q.frame();
  }
  hand(late, theirs);
  closeWindow(late.q);
  const share = late.q.cpu.call(late.q.symbol("rf_pact_time_share"), []);
  assert.equal(share, 1, "no Time limit among them");
  assert.equal(late.q.call(EXTERNS.rf_pact_elder_clock, QUEST, 1), false);
  // It's handed on every second: once is enough.
  hand(back, theirs);
  assert.deepEqual(back.q.windows(), []);
  // None sealed there, or one this hunter couldn't take: none here.
  for (const other of [deal(0, theirs.readUInt32LE(4)), deal(1, 0xffffffff)]) {
    const none = lost();
    hand(none, other);
    assert.deepEqual(none.q.windows(), []);
  }
});

test("pacts of its own vote, or a vote the party had none in, are left as they are", () => {
  const own = online();
  begin(own);
  own.state(Phase.Decided, { taken: 0b001 });
  for (let k = 0; k < 3; k++) own.q.frame();
  closeWindow(own.q);
  const none = online();
  begin(none);
  none.state(Phase.None, { seed: 0 });
  for (const d of [own, none]) {
    for (let k = 0; k < 5; k++) d.q.frame();
    d.q.cpu.write(DEAL, deal(0b101, d.sent.at(-1)!.kinds));
    d.q.cpu.call(d.q.symbol("rf_pact_deal_late"), [DEAL]);
    for (let k = 0; k < 5; k++) d.q.frame();
    assert.deepEqual(d.q.windows(), []);
  }
});

test("a hunter who takes the pacts up late has the party's part to break, whatever they've fought since", () => {
  setPartBreaks([
    { emId: LARGE, bit: 1, flinches: 2, all: false, parts: [6], name: "head" },
    { emId: LARGE, bit: 2, flinches: 2, all: false, parts: [7], name: "tail" },
  ]);
  const discs = [online(), online()] as const;
  setPartBreaks([]);
  let breaks = 0;
  for (let n = 1; n <= 24; n++) {
    const [party, lost] = discs;
    const goal = (d: ReturnType<typeof online>) => d.q.cpu.u32(QUEST + 0x728 + 12);
    for (const d of discs) {
      const { q } = d;
      q.setUpQuest(91000 + n);
      q.cpu.setU16(HEADER + 0x64, 1000 + n);
      for (const at of [0x728, 0x738]) q.cpu.load(QUEST + at, [0x11, LARGE | (1 << 16), 0, 0]);
      q.cpu.setU8(QUEST + 0x67c, 1);
      q.cpu.setU8(QUEST + 0x5c2 + LARGE, 0);
      const m = q.monster(0, 3000, 1.5);
      q.cpu.setU16(m + 0x580 + 6 * 8, 300);
      q.cpu.setU16(m + 0x580 + 7 * 8, 3000); // too tough, but for one who has fought it
      q.settle();
      const before = d.sent.length;
      for (let k = 0; k < 4 && d.sent.length === before; k++) q.frame();
      if (d === lost) {
        for (let k = 0; k < 310; k++) q.frame();
        q.cpu.setU16(m + 0x580 + 6 * 8, 3000);
        q.cpu.setU16(m + 0x580 + 7 * 8, 300);
      }
    }
    party.state(Phase.Decided, { seed: 0x9e000 + n * 7919, kinds: 1 | 1024, taken: 0b111 });
    for (let k = 0; k < 3; k++) party.q.frame();
    const sealed = penalties(party.q).filter((p) => p.startsWith("Break"));
    party.q.cpu.call(party.q.symbol("rf_pact_deal"), [DEAL]);
    const theirs = Buffer.from(Array.from({ length: 48 }, (_, k) => party.q.cpu.u8(DEAL + k)));
    lost.q.cpu.write(DEAL, theirs);
    lost.q.cpu.call(lost.q.symbol("rf_pact_deal_late"), [DEAL]);
    for (let k = 0; k < 3; k++) lost.q.frame();
    assert.deepEqual(penalties(lost.q).filter((p) => p.startsWith("Break")), sealed, `quest ${n}`); // prettier-ignore
    for (const d of discs) closeWindow(d.q);
    assert.equal(goal(lost), goal(party));
    breaks += sealed.length;
  }
  assert.ok(breaks >= 3, `Break dealt on ${breaks} quests`);
});

test("on LAN, a party quest has no pact vote and no 10-second wait", () => {
  const d = online({ lan: true });
  d.q.setUpQuest(90001); // not the clock the harness began with: a new quest
  d.q.cpu.setU16(HEADER + 0x64, 1001);
  d.q.settle();
  for (let k = 0; k < 5; k++) {
    d.q.frame();
    assert.equal(d.q.cpu.u8(PAUSE), 0, `not paused on frame ${k}`);
    assert.deepEqual(d.q.windows(), []);
  }
  assert.deepEqual(d.q.pauses, []);
  assert.deepEqual(d.sent, []);
  assert.equal(d.q.cpu.call(d.q.symbol("rf_pact_said"), []), 0, "not marked as a lost vote");
});
