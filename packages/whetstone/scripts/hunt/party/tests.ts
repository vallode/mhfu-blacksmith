/**
 * What parties are for: each test has them do something online and checks,
 * after each part, that every game draws every hunter as that hunter's save
 * says. To add one, write its steps here; `hunt party <name>` runs it.
 */
import { findBox, NET_ON, readBox, WANT } from "../online-ghosts.js";
import { AT } from "../layout.js";
import { seeded } from "../player.js";
import { questId } from "../quest.js";
import {
  CHARACTER,
  dyesAt,
  weaponDyeAt,
  HIDE_HELMET,
  HUNTER_ID,
  LANGUAGE_TAGS_HIDDEN,
  LANGUAGES,
  LOOK_WORN,
  ownUnit,
  unitOf,
  VILLAGE_HUNTERS,
} from "./game.js";
import type { DealtPact, Item, Member, Pact } from "./member.js";
import type { Party } from "./party.js";
import { crowd, rejoin, slowJoin } from "./crowd.js";
import {
  gone,
  huntRejoin,
  huntRejoinApart,
  huntRejoinFull,
  huntRejoinMixed,
  huntRejoinNext,
  huntRejoinShown,
  huntRejoinShownTwo,
  huntRejoinThird,
  huntRejoinVote,
} from "./hunt-rejoin.js";
import { hallMoves } from "./hall-moves.js";
import { hallEntry } from "./hall-entry.js";
import { hallCrowd, hallList, hallQuests } from "./hall-quests.js";
import { oneLogin, oneLoginQuest } from "./one-login.js";
import { questBoard } from "./quest-board.js";
import { elites } from "./elites.js";
import { endless } from "./endless.js";
import { herdBreaker } from "./herd-breaker.js";
import { hudDisplay } from "./hud-display.js";
import { signalBars } from "./signal-bars.js";
import { huntShare } from "./hunt-share.js";
import { joinRace } from "./races.js";
import { outOfTouch } from "./touch.js";
import { lan } from "./lan.js";
import { villageGenders } from "./village-genders.js";
import { villageJoin } from "./village-join.js";
import { villageQuest } from "./village-quest.js";

/** With `among`, only those are to be in the hall, and in each other's games. */
export type Check = (when: string, among?: Member[]) => Promise<void>;

export interface PartyTest {
  name: string;
  what: string;
  /** Hunters the test needs; 4 when left out. */
  hunters?: number;
  /** The server hands out an Event Quest (event-quest.ts), so there's one to post whatever the save has: a Bulldrome's, or a copy of the disc's quest of this ID. */
  eventQuest?: boolean | number;
  /** The server keeps its links and hunts in the run's links.db, for the test to write and read. */
  linkFile?: boolean;
  /** The server has nothing of Whetstone's, as PPSSPP's built-in one on a LAN. */
  plain?: boolean;
  /** Every disc must have what it tests: not for `--others`. */
  sameDiscs?: boolean;
  /** The setting the hunters past the first two play without. */
  without?: string;
  /** `check` waits for the games to agree, and notes what's wrong under `when`. */
  run(party: Party, check: Check, seed: number): Promise<void>;
}

/** The box every hunter gets: weapons in its first row, armor after. */
const HAMMER = 0;
const BOW = 1;
const HEAVY_BOWGUN = 2;
const DUAL_BLADES = 3;
const GREAT_SWORD = 4;
const HORN = 5;
const WEAPONS: Item[] = [
  [5, 55],
  [6, 116],
  [6, 70],
  [5, 220],
  [5, 1],
  [5, 110],
];
/** Armor IDs, from the legs to the waist. Hoods are anyone's; the rest are made for a class, but as looks show on both. */
const GUNNERS = [20, 252, 22, 22, 24];
const BLADEMASTERS = [19, 252, 21, 21, 23];
const ANYONES = [235, 252, 242, 237, 236];
const ARMOR = ANYONES.map((id, part): Item => [part, id]);
const LOOKS = [GUNNERS, BLADEMASTERS, ANYONES];
const [GUNNER_LOOK, BLADEMASTER_LOOK, ANY_LOOK] = [0, 1, 2];

/** The weapon each look keeps: drawn over one of its type only, so on and off as the weapon changes. */
const LOOK_WEAPONS: Item[] = [
  [6, 117], // a bow
  [5, 52], // a great sword
  [5, 56], // a hammer
];

/** Each look's dyes, from the legs to the waist: the trim's in the high half. */
const DYES = [
  [0x06, 0x06, 0x36, 0x36, 0x00],
  [0x1a, 0x1a, 0x1a, 0x1a, 0x1a],
  [0x00, 0x90, 0x09, 0x04, 0x74],
];

/** And each look's weapon's, its trim's only, over whichever weapon shows. */
const WEAPON_DYES = [0x30, 0x90, 0x40];

/** The boxes and looks, as if collected: before the hall, so everyone joins with them. */
async function supply(party: Party, dyes?: number[][]): Promise<void> {
  await party.each(async (m) => {
    await m.give([...WEAPONS, ...ARMOR]);
    for (const [k, look] of LOOKS.entries()) await m.plantLook(k, look, LOOK_WEAPONS[k]!);
    if (dyes)
      for (const [k, of] of dyes.entries()) {
        await m.psp.write(dyesAt(k), Buffer.from(of));
        await m.psp.write(weaponDyeAt(k), Buffer.from([WEAPON_DYES[k]!]));
      }
    // The save may wear one, which wearLook would take off.
    await m.psp.write(LOOK_WORN, Buffer.alloc(1));
  });
}

/** A different script for each hunter, all at once. */
const all = (party: Party, scripts: ((m: Member) => Promise<void>)[]) =>
  party.each((m) => scripts[m.index]!(m));

const layeredArmor: PartyTest = {
  name: "layered-armor",
  what: "looks made for either class, dyed, staying on as the weapon changes class, in a hall and a quest",
  async run(party, check) {
    await supply(party, DYES);
    await party.gather();
    await all(party, [
      async (m) => (await m.equip(BOW), m.wearLook(GUNNER_LOOK)),
      async (m) => (await m.equip(HAMMER), m.wearLook(BLADEMASTER_LOOK)),
      async (m) => (await m.equip(HAMMER), m.wearLook(ANY_LOOK)),
      async (m) => (await m.equip(BOW), m.wearLook(GUNNER_LOOK)),
    ]);
    await check("looks on");
    await all(party, [
      (m) => m.equip(HAMMER),
      (m) => m.equip(BOW),
      (m) => m.equip(BOW),
      (m) => m.equip(HEAVY_BOWGUN),
    ]);
    await check("weapons changed to the other class, David's to the same");
    // As picked in the Wardrobe, the look on all along.
    await party.members[0]!.psp.write(
      dyesAt(GUNNER_LOOK),
      Buffer.from([0x88, 0x00, 0x05, 0x50, 0xa9]),
    );
    await party.members[0]!.psp.write(weaponDyeAt(GUNNER_LOOK), Buffer.from([0x70]));
    await check("other dyes on the host's look");
    await party.hunt();
    await check("in the quest");
    await party.goHome();
    await check("back in the hall");
    await all(party, [
      (m) => m.equip(BOW),
      (m) => m.equip(HAMMER),
      (m) => m.wearLook(ANY_LOOK),
      (m) => m.wearLook(BLADEMASTER_LOOK),
    ]);
    await check("weapons back, Carla's look off, a Blademaster's on David's bowgun");
  },
};

/** A name the server keeps for itself (apps/adhoc-server/src/names.ts), so nobody's to use. */
const RESERVED = "Mossie";
/** The game's memory: where a name anywhere in it is looked for. */
const MEMORY = 0x08800000;
const MEMORY_BYTES = 0x01800000;

const names: PartyTest = {
  name: "names",
  what: "a hunter (--seed: 3 is the host) with a name they may not use, Hunter in every other game",
  hunters: 3,
  async run(party, _check, seed) {
    const faker = party.members[seed % party.members.length]!;
    const others = party.members.filter((m) => m !== faker);
    const name = Buffer.alloc(18);
    name.write(RESERVED, "utf16le");
    await faker.psp.write(CHARACTER, name);
    const id = await faker.psp.read(HUNTER_ID, 8);
    const look = async (when: string) => {
      for (const m of others) {
        const memory = await m.psp.read(MEMORY, MEMORY_BYTES);
        const at = memory.indexOf(Buffer.from(RESERVED, "utf16le"));
        if (at >= 0)
          throw new Error(
            `${when}: ${m.name}'s game has ${RESERVED} at 0x${(MEMORY + at).toString(16)}`,
          );
        const hunters = memory.indexOf(Buffer.from("Hunter\0", "utf16le"));
        if (!memory.includes(id)) throw new Error(`${when}: ${m.name}'s game lacks the hunter`);
        party.log(`ok: ${when}, ${m.name}'s game; "Hunter" ${hunters >= 0 ? "is" : "isn't"} there`);
      }
    };
    await party.gather();
    await look("in the hall");
    await party.pictures("hall");
    await party.hunt();
    await look("in the quest");
    await party.pictures("quest");
    await party.goHome();
    await look("back in the hall");
  },
};

/** Rounds of `gear` in the hall before the quest, and after it. */
const ROUNDS = 3;

const gear: PartyTest = {
  name: "gear",
  what: "everyone changing weapons, armor and looks at once at random (--seed), round a quest",
  async run(party, check, seed) {
    const random = seeded(seed);
    const pick = (below: number) => Math.floor(random() * below);
    const round = async (name: string) => {
      const scripts = party.members.map((): ((m: Member) => Promise<void>) => {
        const [weapon, armor, look, kind] = [
          pick(WEAPONS.length),
          WEAPONS.length + pick(ARMOR.length),
          pick(LOOKS.length),
          pick(4),
        ];
        if (kind === 0) return (m) => m.equip(weapon);
        if (kind === 1) return (m) => m.equip(armor);
        if (kind === 2) return (m) => m.wearLook(look);
        return async (m) => (await m.wearLook(look), m.equip(weapon));
      });
      await all(party, scripts);
      await check(name);
    };
    await supply(party);
    await party.gather();
    await check("joined");
    // From types whose motions differ the most: one kept from the last is plain to see.
    await all(party, [
      (m) => m.equip(GREAT_SWORD),
      (m) => m.equip(DUAL_BLADES),
      (m) => m.equip(HORN),
      (m) => m.equip(HEAVY_BOWGUN),
    ]);
    await check("a weapon each");
    for (let k = 1; k <= ROUNDS; k++) await round(`round ${k}`);
    await party.hunt();
    await check("in the quest");
    await party.goHome();
    await check("back in the hall");
    for (let k = 1; k <= ROUNDS; k++) await round(`round ${k} after the quest`);
  },
};

const late: PartyTest = {
  name: "late",
  what: "weapons changed with the quest already posted and joined, up to the moment it departs",
  async run(party, check) {
    const [host, ...guests] = party.members;
    const join = async () => {
      await party.each((m) => m.postQuest(), [host!]);
      await party.each((m) => m.joinQuest(), guests);
    };
    await supply(party);
    await party.gather();
    await join();
    await all(party, [
      (m) => m.equip(DUAL_BLADES),
      (m) => m.equip(HAMMER),
      (m) => m.equip(HEAVY_BOWGUN),
      (m) => m.equip(GREAT_SWORD),
    ]);
    await check("changed with the quest joined");
    // The host last, with everyone ready: a ready hunter's box is locked. No wait to agree, so
    // another game may rightly keep the old weapon for the quest (docs/village.md).
    await party.each((m) => m.ready(), guests);
    await party.each(async (m) => (await m.equip(BOW), await m.depart()), [host!]);
    await party.arrive();
    await party.coherent("in the quest, the host's changed just before");
    await party.goHome();

    await join();
    await all(party, [
      (m) => m.depart(), // waits at the gate for the others
      async (m) => (await m.equip(DUAL_BLADES), m.ready()),
      async (m) => (await m.equip(HORN), m.ready()),
      async (m) => (await m.equip(HAMMER), m.ready()),
    ]);
    await party.arrive();
    await party.coherent("in the quest, the guests' changed just before");
  },
};

const badLink: PartyTest = {
  name: "bad-link",
  what: "changes another game never hears of, and one's own socket lost: no weapon used as another",
  async run(party) {
    const [host, ...guests] = party.members;
    const [guest, third] = guests;
    await supply(party);
    await party.gather();
    await all(party, [
      (m) => m.equip(GREAT_SWORD),
      (m) => m.equip(DUAL_BLADES),
      (m) => m.equip(HAMMER),
      (m) => m.equip(BOW),
    ]);
    await party.wait(3);
    const before = await host!.weaponOf(guest!);
    // The host no longer hears Bobby, and Carla's features have no socket.
    await host!.deafTo(guest!);
    await third!.losesSocket();
    await all(party, [
      (m) => m.equip(HAMMER),
      (m) => m.equip(GREAT_SWORD),
      (m) => m.equip(DUAL_BLADES),
      (m) => m.equip(HEAVY_BOWGUN),
    ]);
    await party.each((m) => m.postQuest(), [host!]);
    await party.each((m) => m.joinQuest(), guests);
    await party.each((m) => m.ready(), guests);
    // As late as can be: had the faults mended, this would test nothing.
    const heard = await host!.weaponOf(guest!);
    if (heard !== before) throw new Error(`The host heard of Bobby's ${heard}.`);
    if (await third!.hasSocket()) throw new Error("Carla's socket opened again.");
    await party.each((m) => m.depart(), [host!]);
    await party.arrive();
    await party.coherent("in the quest");
  },
};

/** pact.c's `state` with its window open. */
const PACT_OPEN = 3;
/** Emulated seconds the others may wait: the server's 10 s of silence (CTL_LOADING_IDLE_MS), and the load. */
const HELD_UP = 25;

const dropout: PartyTest = {
  name: "dropout",
  what: "a hunter's network going as the quest loads: the others get in soon, and are offered pacts",
  /** Odd seeds lose a guest, even ones the host; each pair of seeds a second and a half later, up to 4.5 s. */
  async run(party, _check, seed) {
    const [host, ...guests] = party.members;
    await party.gather();
    await party.departs();
    await party.wait((1 + (Math.floor((seed - 1) / 2) % 3)) * 1.5);
    party.freeze(seed % 2 ? guests.at(-1)! : host!);
    await party.each((m) =>
      m.until(
        "pact window",
        async () => (await m.byte(m.variable("pact.c state"))) === PACT_OPEN,
        HELD_UP,
      ),
    );
    party.log("everyone left is offered pacts");
  },
};

const quitter: PartyTest = {
  name: "quitter",
  what: "a guest quitting as the quest departs: the others go on without them",
  hunters: 3,
  /**
   * Seed 1 as the host is out of the hall, when the others would wait a
   * minute; 2 and 3 half a second later each, and 4 to 6 before it.
   */
  async run(party, _check, seed) {
    const [host, ...guests] = party.members;
    const gone = guests.at(-1)!;
    const left = party.members.filter((m) => m !== gone);
    await party.gather();
    await party.each((m) => m.postQuest(), [host!]);
    await party.each((m) => m.joinQuest(), guests);
    await party.each((m) => m.ready(), guests);
    const step = (seed - 1) % 6;
    if (step < 3) {
      await party.each((m) => m.depart(), [host!]);
      await party.wait(step * 0.5);
      party.quits(gone);
    } else {
      await party.each(
        async (m) => (m === host ? m.depart() : (await m.wait(0.5 + step * 0.5), party.quits(m))),
        [host!, gone],
      );
    }
    const from = party.now;
    const real = Date.now();
    // Not the pact window: a save's hunters may be too new for pacts.
    await party.each((m) => m.loads(left.length, 150), left);
    const waited = party.now - from;
    const line = `in the quest ${waited.toFixed(1)} s after (${((Date.now() - real) / 1000).toFixed(1)} real)`;
    party.log(line);
    console.log(`  ${line}`);
    // The game's own wait for them is a minute.
    if (waited > 20) throw new Error(`The others waited ${waited.toFixed(1)} s for ${gone.name}.`);
  },
};

const silence: PartyTest = {
  name: "silence",
  what: "a hunter's network going quiet for 45 s in a quest and coming back, then the quest ending without them",
  hunters: 3,
  async run(party, _check, seed) {
    // The host with an even seed.
    const quiet = party.members[seed % 2 ? party.members.length - 1 : 0]!;
    const others = party.members.filter((m) => m !== quiet);
    await party.gather();
    await party.hunt();
    const before = await outOfTouch(party);
    if (before.length) throw new Error(`Out of touch from the start: ${before.join("; ")}.`);
    // Under net-patience.ts's 60 s, and well over the game's own 20.
    party.stalls(quiet);
    const from = Date.now();
    await party.wait(45);
    // The server goes by real time, and gives a hunter on a quest 90 s (CTL_QUEST_IDLE_MS).
    const real = (Date.now() - from) / 1000;
    if (real > 80) throw new Error(`This machine is too slow: 45 s took ${real.toFixed(0)}.`);
    party.clears(quiet);
    await party.wait(15);
    const lost = await outOfTouch(party);
    if (lost.length) throw new Error(`Out of touch after 45 s of silence: ${lost.join("; ")}.`);
    // One who never comes back doesn't hold up the others' way home, about 30 s.
    party.stalls(quiet);
    await party.wait(10);
    const began = party.now;
    await party.each((m) => m.runOutOfTime(), others);
    const took = party.now - began;
    party.log(`the others were home in ${took.toFixed(1)} s`);
    if (took > 60)
      throw new Error(`The quest's end took ${took.toFixed(0)} s without ${quiet.name}.`);
    party.clears(quiet);
    await party.pictures("silence");
  },
};

/** How long the relay is gone: PPSSPP finds it again in the first, and gives it up after 15 s. */
const RELAY_GONE = [8, 25];

const relayLost: PartyTest = {
  name: "relay-lost",
  what: "a hunter's game playing on in a quest with PPSSPP's relay gone but not its login",
  hunters: 2,
  async run(party, _check, seed) {
    // The host with an even seed. The third and fourth seeds lose it for longer.
    const lost = party.members[seed % 2 ? 1 : 0]!;
    const seconds = RELAY_GONE[Math.floor((seed + 3) / 2) % 2]!;
    await party.gather();
    await party.hunt();
    const clock = () => lost.psp.u32(AT.questTime);
    /** The quest's clock runs at 30 ticks a second through `span`, with no second standing still. */
    const playsOn = async (when: string, span: number) => {
      const ticks: number[] = [];
      for (let was = await clock(); ticks.length < span;) {
        await party.wait(1);
        const now = await clock();
        ticks.push(was - now);
        was = now;
      }
      const said = `${when}: ${lost.name}'s clock ran ${ticks.join(", ")} ticks a second`;
      party.log(said);
      const all = ticks.reduce((sum, n) => sum + n, 0);
      if (Math.min(...ticks) < 10 || all < span * 28) throw new Error(said);
    };
    await playsOn("before", 2);
    party.breaksRelay(lost);
    await playsOn("without the relay", seconds);
    // Or nothing was lost, and it proves nothing.
    for (const m of party.members)
      if ((await gone(m, party.members.length)) !== 1)
        throw new Error(`${m.name} still has everyone: the relay wasn't lost.`);
    party.clears(lost);
    await playsOn("after", 10);
    await party.pictures("relay-lost");
    await party.each((m) => m.runOutOfTime());
  },
};

const pact: PartyTest = {
  name: "pact",
  what: "every hunter's pact cards paying what the host's do, shown and sealed",
  async run(party, check, seed) {
    // One save, but a round each: left to themselves, their cards would pay different things.
    await party.each((m) => m.dealFrom(seed * 10 + m.index));
    await party.gather();
    await party.departs();
    await party.each((m) => m.seesPacts());
    await party.wait(2);
    const [host, ...guests] = party.members;
    // As sent: item IDs, not places in the pool, where an item has one a grade.
    const dealt = await host!.dealt();
    party.log(`the host's cards: ${JSON.stringify(dealt)}`);
    for (const m of guests) {
      const cards = await m.pacts();
      const got = await m.heard();
      party.log(`${m.name}'s cards: ${JSON.stringify(cards)}, heard ${JSON.stringify(got)}`);
      const pays = (c: Pact | DealtPact) => [c.penalty, c.reward, c.amount, c.zenny].join("/");
      if (
        JSON.stringify(got) !== JSON.stringify(dealt) ||
        !cards.every((c, k) => c.hosts && pays(c) === pays(dealt[k]!))
      )
        throw new Error(`${m.name}'s cards aren't the host's: see party.log`);
    }
    await party.pictures("pacts");
    await party.each((m) => m.sealFirstPact(), [host!]);
    await party.arrive();
    const sealed = await Promise.all(party.members.map((m) => m.pacts()));
    // Decided, the host's are read back as the others' are: one item, one place.
    // `value` is an item's place in its disc's own pool, which moves between versions:
    // --others' hunters, past the first two, hold theirs against each other's. That it's
    // the right item there, a run of that version by itself checks.
    const paid = (cards: Pact[]) => JSON.stringify(cards.map((c) => ({ ...c, value: 0 })));
    const places = (cards: Pact[]) => cards.map((c) => c.value).join("/");
    for (const [k, cards] of sealed.entries()) {
      const { name } = party.members[k]!;
      if (paid(cards) !== paid(sealed[0]!))
        throw new Error(`${name} sealed other cards than the host`);
      const first = party.options.others && k >= 2 ? 2 : 0;
      if (places(cards) !== places(sealed[first]!))
        throw new Error(`${name} sealed other items than ${party.members[first]!.name}`);
    }
    await check("in the quest, the pact sealed");
  },
};

/** Lao-Shan Lung's 4★ quest: the list goes round from its first to its last. */
const LAO_SHAN = { id: 1124, stars: 4, left: 3 };
/** Emulated seconds into the cutscene the hunters skip it at: past the vote's 20 s. */
const WATCHED = 25;

const pactCutscene: PartyTest = {
  name: "pact-cutscene",
  what: "a quest that opens on a cutscene: its pacts' vote starts after it, with all its time",
  hunters: 2,
  async run(party, check) {
    await party.gather();
    await party.departs(LAO_SHAN);
    const [host] = party.members;
    // First, as most quests have no cutscene to wait for.
    await party.each(
      (m) => m.until("quest's file", async () => (await questId(m)) !== 0, 60),
      [host!],
    );
    const quest = await questId(host!);
    if (quest !== LAO_SHAN.id) throw new Error(`they're on quest ${quest}, not ${LAO_SHAN.id}`);
    await party.each((m) => m.until("cutscene", () => m.inCutscene(), 60));
    party.log("the cutscene plays");
    for (let k = 0; k < WATCHED; k++) {
      await party.wait(1);
      for (const m of party.members) {
        if (!(await m.inCutscene())) throw new Error(`${m.name}'s cutscene ended by itself`);
        if (await m.asksForPacts())
          throw new Error(`${m.name}'s game asks for the vote ${k + 1} s into the cutscene`);
      }
    }
    // Online the game skips it once everyone has pressed.
    await party.each((m) =>
      m.pressUntil("select", "end of the cutscene", async () => !(await m.inCutscene())),
    );
    await party.each((m) => m.seesPacts());
    for (const m of party.members) {
      const left = await m.voteLeft();
      party.log(`${m.name} has ${left.toFixed(1)} s to vote`);
      if (left < 15) throw new Error(`${m.name} has only ${left.toFixed(1)} s to vote`);
    }
    await party.wait(1);
    await party.pictures("pacts");
    await party.each((m) => m.sealFirstPact(), [host!]);
    await party.arrive();
    await check("in the quest, the pact sealed");
  },
};

/** The box's helmet: ARMOR's second piece. */
const HELMET = WEAPONS.length + 1;

const hideHelmet: PartyTest = {
  name: "hide-helmet",
  what: "helmets hidden with and without a look, in any player slot: hair in one's own game, the helmet in the others'",
  async run(party, check) {
    await supply(party);
    // Bobby has no look on, and David shows his helmet.
    const hides = (m: Member) => m.index !== 3;
    for (const m of party.members) await m.psp.write(HIDE_HELMET, Buffer.from([hides(m) ? 2 : 1]));
    await party.gather();
    await party.each((m) => m.equip(HELMET));
    await all(party, [
      (m) => m.wearLook(GUNNER_LOOK),
      async () => {},
      (m) => m.wearLook(BLADEMASTER_LOOK),
      (m) => m.wearLook(GUNNER_LOOK),
    ]);
    await check("in the hall");
    await party.hunt();
    await check("in the quest");
    await party.goHome();
    await check("back in the hall");
  },
};

/** The skill tree Wide Area is and what it gives at 10 and 20 points; no skill. */
const WIDE_AREA = 0x28;
const [NO_SKILL, WIDE_1, WIDE_2] = [0, 0x5d, 0x5e];
/** What's shared, by pouch slot. */
const [MEGA_POTION, COOL_DRINK, DEMONDRUG, POTION] = [0, 1, 2, 3];
const SHARED_ITEMS = [0x08, 0x15, 0x0f, 0x07];
/** A hunter's health and red bar, Cool Drink's time, and Demondrug's attack with Armorskin's defense. */
const [HEALTH, RED, COOL_TIME, TONICS] = [0x2e4, 0x41c, 0x624, 0x38a];
const HURT = 30;
/** The HUD's line for a Cool Drink: "Heat endurance increased!". */
const HEAT_ENDURANCE = 0x10;

const wideAreaShares: PartyTest = {
  name: "wide-area",
  what: "one hunter's items reaching the others by Wide Area's level",
  async run(party) {
    await party.each((m) => m.pack(SHARED_ITEMS, 5));
    await party.gather();
    await party.hunt();
    const [user, ...others] = party.members;
    const areas = (await user!.view()).hunters.map((h) => h.area);
    if (new Set(areas).size !== 1) throw new Error(`they start apart: ${areas.join(", ")}`);

    const uses = async (what: string, skill: number, slot: number) => {
      await party.each(async (m) => {
        await m.givesSkill(user!, skill && WIDE_AREA, skill);
        for (const at of [HEALTH, RED]) await m.setOwn16(at, HURT);
        for (const at of [COOL_TIME, TONICS]) await m.setOwn16(at, 0);
      });
      await party.each(async (m) => (m === user ? m.use(slot) : m.wait(7.4)));
      const got = await Promise.all(
        party.members.map(async (m) => ({
          health: (await m.own16(HEALTH)) - HURT,
          cool: await m.own16(COOL_TIME),
          tonics: await m.own16(TONICS),
          noticed: await m.noticed(HEAT_ENDURANCE),
        })),
      );
      party.log(`${what}: ${JSON.stringify(got)}`);
      return got;
    };
    type Got = Awaited<ReturnType<typeof uses>>[number];
    const expect = async (
      what: string,
      skill: number,
      slot: number,
      own: (g: Got) => boolean,
      share: (g: Got) => boolean,
    ) => {
      const [first, ...rest] = await uses(what, skill, slot);
      if (!own(first!)) throw new Error(`${what}: it did nothing for ${user!.name}`);
      const wrong = others.filter((_, k) => !share(rest[k]!));
      if (wrong.length)
        throw new Error(`${what}: wrong for ${wrong.map((m) => m.name).join(", ")}, see party.log`);
      console.log(`  ok    ${what}`);
    };
    const healed = (n: number) => (g: Got) => Math.abs(g.health - n) <= 2;
    /** Minutes of Cool Drink, less the few seconds since. */
    const cooled = (minutes: number) => (g: Got) =>
      g.noticed && g.cool <= minutes * 1800 && g.cool > minutes * 1800 - 450;

    await expect("a Mega Potion with no skill", NO_SKILL, MEGA_POTION, healed(50), healed(0));
    await expect("a Mega Potion at +1", WIDE_1, MEGA_POTION, healed(50), healed(25));
    await expect("a Mega Potion at +2", WIDE_2, MEGA_POTION, healed(50), healed(50));
    await expect("a Potion at +2, the game's own", WIDE_2, POTION, healed(30), healed(30));
    for (const m of party.members)
      if (await m.noticed(HEAT_ENDURANCE)) throw new Error(`${m.name} has a drink's line already`);
    await expect("a Cool Drink at +1", WIDE_1, COOL_DRINK, cooled(10), cooled(5));
    const attack = (n: number) => (g: Got) => g.tonics === n;
    await expect("a Demondrug at +1", WIDE_1, DEMONDRUG, attack(3), attack(0));
    await expect("a Demondrug at +2", WIDE_2, DEMONDRUG, attack(3), attack(3));
  },
};

/** village-ghosts.c's rf_ghost_box.net: down, and joining the group. */
const NET_OFF = 0;
const NET_JOIN = 3;
const NET_SHUT = 6;
const NET_LOGIN = 7;

const villageGone: PartyTest = {
  name: "village-gone",
  what: "going online in the village as its last hunter leaves: off again if asked, else on by itself",
  async run(party) {
    const [anna, bobby] = party.members;
    const boxes = new Map<Member, number>();
    for (const m of party.members) boxes.set(m, await findBox(m.psp));
    const online = (m: Member, on: boolean) =>
      m.psp.write(boxes.get(m)! + WANT, Buffer.from([on ? 1 : 0, 0, 0, 0]));
    const reaches = (m: Member, net: number, what: string, seconds: number) =>
      party.each(
        (one) =>
          one.until(
            what,
            async () => (await readBox(one.psp, boxes.get(one)!)).net === net,
            seconds,
          ),
        [m],
      );
    /** Bobby goes online, and Anna, alone in the group, goes as he gets to `net`. */
    const race = async (net: number, what: string) => {
      await online(anna!, true);
      await reaches(anna!, NET_ON, "village for Anna", 30);
      await party.wait(3);
      await online(bobby!, true);
      await reaches(bobby!, net, what, 30);
      await online(anna!, false);
    };
    for (const m of party.members) await online(m, false);
    await party.each((m) =>
      m.until("net down", async () => (await readBox(m.psp, boxes.get(m)!)).net === NET_OFF, 10),
    );
    // Off halfway through the join.
    await race(NET_JOIN, "join");
    await online(bobby!, false);
    await reaches(bobby!, NET_OFF, "net down, the join given up on", 5);
    party.log("ok: off, the join given up on");
    // Before his join, which takes half a second, so that it finds nobody.
    await race(NET_LOGIN, "login");
    await reaches(bobby!, NET_ON, "village with nobody in it", 12);
    // Had Anna still been there for a join, this would have tested nothing.
    const joins = party.joins(bobby!.name, "POKKE");
    if (joins.at(-1) !== 1) throw new Error(`Bobby's joins found ${joins.join()} in, not 1 last.`);
    party.log("ok: on, with nobody there");
    // The dialog, which a try after a failed join has: set off with it running, it has to end first.
    await online(bobby!, false);
    await reaches(bobby!, NET_OFF, "net down", 5);
    for (const [name, value] of [
      ["group_known", 0],
      ["connect_next", 1],
    ] as const)
      await bobby!.psp.write(
        bobby!.variable(`village-ghosts.c ${name}`),
        Buffer.from([value, 0, 0, 0]),
      );
    await online(bobby!, true);
    await reaches(bobby!, NET_JOIN, "connect dialog", 30);
    await party.wait(0.5);
    await online(bobby!, false);
    await reaches(bobby!, NET_SHUT, "dialog to end", 1);
    await reaches(bobby!, NET_OFF, "net down, the dialog ended", 25);
    party.log("ok: off, with the dialog up");
  },
};

const hallSmithy: PartyTest = {
  name: "hall-smithy",
  what: "one at the hall's smithy as another arrives, stays, leaves and comes back: their model kept, previews only without them",
  hunters: 2,
  async run(party, check) {
    const [anna, bobby] = party.members as [Member, Member];
    const wrong: string[] = [];
    const expect = async (what: string, test: () => Promise<boolean>, seconds = 8) => {
      try {
        await party.each((m) => m.until(what, test, seconds), [anna]);
        party.log(`ok: ${what}`);
        console.log(`  ok    ${what}`);
      } catch (error) {
        wrong.push((error as Error).message);
        console.log(`  WRONG no ${what}`);
      }
    };
    const hidden = async () => !(await anna.previews());
    /** Bobby comes while Anna goes in and out of a list: how often she did with him half there. */
    const arrival = async (browse: () => Promise<void>) => {
      let here = false;
      let crossed = 0;
      await all(party, [
        async (m) => {
          while (!here) {
            const before = await m.arriving(1);
            await browse();
            await m.wait(0.1);
            if (before && (await m.arriving(1))) crossed++;
          }
        },
        async (m) => {
          try {
            await m.joinHall();
            await m.until(
              "sight of Bobby in Anna's game",
              async () => !!(await anna.view()).hunters[1]?.unit,
              30,
            );
          } finally {
            here = true; // or Anna would go on for ever
          }
        },
      ]);
      party.log(`${crossed} presses with Bobby on his way`);
      console.log(`  ${crossed} presses with Bobby on his way`);
      return crossed;
    };

    await party.each(async (m) => (await m.joinHall(), await m.openArmorList()), [anna]);
    await expect("a preview with nobody else there", () => anna.previews());
    await party.wait(2);
    await party.pictures("alone");
    if (!(await arrival(() => anna.crossArmorList())))
      wrong.push("Anna changed no menu while Bobby was on his way: this tested nothing.");
    await check("Bobby in, as Anna went in and out of a list");
    await expect("hidden preview with Bobby there", hidden, 1);
    for (let k = 0; k < 6; k++) {
      await party.each((m) => m.crossArmorList(), [anna]);
      await party.wait(0.8);
    }
    await party.pictures("list-with-bobby");
    await check("Anna back and forth with Bobby there");
    await party.each((m) => m.closeMenus(), [anna]);
    await check("Anna out of the smithy");
    await party.portrait("after-list");

    await party.each((m) => m.openWeaponView(), [anna]);
    await expect("hidden weapon with Bobby there", hidden, 1);
    await party.pictures("tree-with-bobby");
    await party.each((m) => m.leaveHall(), [bobby]);
    await expect("hall without Bobby", async () => !(await anna.view()).hunters[1]?.unit, 20);
    await expect("weapon shown once he's gone", () => anna.previews());
    await party.wait(2);
    await party.pictures("tree-alone");
    await arrival(async () => {});
    await expect("weapon hidden as he's back", hidden, 1);
    await check("Bobby back, Anna in the Weapon Tree");
    await party.each((m) => m.closeMenus(), [anna]);
    await check("Anna out of the Weapon Tree");
    await party.portrait("end");
    if (wrong.length) throw new Error(wrong.join("\n    "));
  },
};

/** rf_ghost_box's bytes for each peer's gesture, and the equipment cache's cap: 1 for bare ghosts. */
const GESTURES = 0x1eed;
const CACHE_CAP = 0x1ee8;
/** Where each is on the Gestures page (right, down), and its motion's place among them (blob/ghost-gesture.h). */
const GESTURE_PICKS = [
  { name: "wave", right: 0, down: 0, gesture: 1 },
  { name: "dance", right: 0, down: 1, gesture: 11 },
  { name: "despair", right: 3, down: 2, gesture: 4 },
];

const gestures: PartyTest = {
  name: "gestures",
  what: "Gestures in the village: offline too, and online each sees the other's, bare in Anna's game and in gear in Bobby's",
  hunters: 2,
  async run(party) {
    const [anna] = party.members;
    const boxes = new Map<Member, number>();
    for (const m of party.members) boxes.set(m, await findBox(m.psp));
    const net = async (m: Member) => (await readBox(m.psp, boxes.get(m)!)).net;
    const group = async (m: Member) => m.byte((await ownUnit(m.psp)) + 0x298);
    const word = (v: number) => Buffer.from([v, 0, 0, 0]);
    /** START, Gestures and its first, Wave. */
    const waves = async (m: Member) => {
      await m.press("start", 1);
      for (let k = 0; k < 3; k++) await m.press("down", 0.3);
      await m.press("cross", 0.8);
      await m.press("cross", 0.4);
    };
    for (const m of party.members) await m.psp.write(boxes.get(m)! + WANT, word(0));
    await party.each((m) => m.until("net down", async () => (await net(m)) === NET_OFF, 10));
    await party.each(waves);
    for (const m of party.members)
      if ((await group(m)) !== 6) throw new Error(`${m.name} made no gesture offline.`);
    await party.pictures("offline");
    await party.each(async (m) => {
      for (let k = 0; k < 2; k++) await m.press("circle", 0.5);
      await m.wait(1);
      await m.stick(0, -1, 0.6); // a wave goes on until they move
      await m.until("end of the wave", async () => (await group(m)) !== 6, 10);
    });

    await anna!.psp.write(boxes.get(anna!)! + CACHE_CAP, word(1));
    for (const m of party.members) await m.psp.write(boxes.get(m)! + WANT, word(1));
    await party.each((m) => m.until("village", async () => (await net(m)) === NET_ON, 30));
    await party.each(async (m) => {
      const at = await m.psp.read((await ownUnit(m.psp)) + 0x40, 12);
      const [x, y, z] = [0, 4, 8].map((k) => at.readFloatLE(k)) as [number, number, number];
      await m.stand({ x: x + m.index * 110, y, z, facing: 0 });
    });
    await party.wait(5); // for the gear

    const other = (m: Member) => party.members[1 - m.index]!;
    const sees = (gesture: number, what: string) =>
      party.each((m) =>
        m.until(
          `${other(m).name} ${what}`,
          async () => ((await m.byte(boxes.get(m)! + GESTURES)) & 0x1f) === gesture,
          3,
        ),
      );
    let at = { right: 0, down: 0 };
    // The menu opens where it was left: on Gestures.
    await party.each(async (m) => (await m.press("start", 1), await m.press("cross", 0.8)));
    await party.pictures("page");
    for (const pick of GESTURE_PICKS) {
      await party.each(async (m) => {
        for (let k = at.right; k < pick.right; k++) await m.press("right", 0.2);
        for (let k = at.down; k < pick.down; k++) await m.press("down", 0.2);
        await m.press("cross", 0);
      });
      at = pick;
      await sees(pick.gesture, `in a ${pick.name}`);
      for (let k = 1; k <= 3; k++) {
        await party.wait(0.4);
        await party.pictures(`${pick.name}-${k}`);
      }
      party.log(`ok: ${pick.name}`);
      await party.wait(2);
    }
    await party.each(async (m) => {
      for (let k = 0; k < 2; k++) await m.press("circle", 0.5); // once more and they'd crouch
    });
    // Seen anew while sitting, each is sitting already.
    for (const m of party.members) await m.psp.write(boxes.get(m)! + WANT, word(0));
    await party.each((m) => m.until("net down", async () => (await net(m)) === NET_OFF, 10));
    await party.wait(12); // until each has forgotten the other
    for (const m of party.members) await m.psp.write(boxes.get(m)! + WANT, word(1));
    await party.each((m) => m.until("village", async () => (await net(m)) === NET_ON, 30));
    await sees(4, "in a despair, again");
    await party.wait(1.2); // ghosts take a second to come; sitting down takes 1.7
    await party.pictures("again");
    // Up from Despair in two motions, then walking off.
    await party.each((m) => m.stick(0, -1, 0.6));
    await sees(22, "getting up");
    await party.pictures("up");
    await sees(0, "done");
    await party.wait(0.5);
    await party.pictures("after");
  },
};

/** Shrug's motion (blob/new-gestures.c): in the unit's +0x324 while it's made, and its place among the gestures'. */
const SHRUG = 634;
const SHRUG_GESTURE = 15;

const newGestures: PartyTest = {
  name: "new-gestures",
  what: "Shrug, from Gestures' second page, in the village, a hall and a quest: each sees the other's, and it ends by itself",
  hunters: 2,
  async run(party) {
    const boxes = new Map<Member, number>();
    for (const m of party.members) boxes.set(m, await findBox(m.psp));
    for (const m of party.members)
      await m.psp.write(boxes.get(m)! + WANT, Buffer.from([1, 0, 0, 0]));
    await party.each((m) =>
      m.until("village", async () => (await readBox(m.psp, boxes.get(m)!)).net === NET_ON, 30),
    );
    const other = (m: Member) => party.members[1 - m.index]!;
    const motion = async (m: Member, unit: number) =>
      unit ? (await m.psp.read(unit + 0x324, 2)).readUInt16LE(0) : 0;
    /** Everyone's, `row` down the START menu; `seen` is whether a game shows the other at it. */
    const shrugs = async (where: string, row: number, seen: (m: Member) => Promise<boolean>) => {
      await party.each(async (m) => {
        await m.press("start", 1);
        for (let k = 0; k < row; k++) await m.press("down", 0.3);
      });
      await party.pictures(`${where}-menu`);
      await party.each(async (m) => {
        await m.press("cross", 0.8);
        await m.press("rtrigger", 0.3);
      });
      await party.pictures(`${where}-page`);
      await party.each(async (m) => {
        await m.press("cross", 0);
        await m.until(
          "own shrug",
          async () => (await motion(m, await ownUnit(m.psp))) === SHRUG,
          2,
        );
        await m.until(`${other(m).name}'s shrug`, () => seen(m), 3);
      });
      await party.wait(0.8);
      await party.pictures(`${where}-shrug`);
      await party.each(async (m) => {
        await m.until(
          "end of the shrug",
          async () => (await motion(m, await ownUnit(m.psp))) !== SHRUG && !(await seen(m)),
          5,
        );
        for (let k = 0; k < 2; k++) await m.press("circle", 0.5);
      });
      await party.pictures(`${where}-after`);
      party.log(`ok: ${where}`);
    };
    const inGame = async (m: Member) =>
      (await motion(m, await unitOf(m.psp, await other(m).psp.read(HUNTER_ID, 8)))) === SHRUG;

    await party.each(async (m) => {
      const at = await m.psp.read((await ownUnit(m.psp)) + 0x40, 12);
      const [x, y, z] = [0, 4, 8].map((k) => at.readFloatLE(k)) as [number, number, number];
      await m.stand({ x: x + m.index * 110, y, z, facing: 0 });
    });
    await party.wait(5); // for the ghosts
    await shrugs(
      "village",
      3,
      async (m) => ((await m.byte(boxes.get(m)! + GESTURES)) & 0x1f) === SHRUG_GESTURE,
    );
    await party.gather();
    await party.portrait("hall");
    await shrugs("hall", 0, inGame); // the menu opens where it was left
    await party.hunt();
    await party.wait(2);
    await shrugs("quest", 3, inGame);
  },
};

/** The calls of a hunter's gestures the blob takes, in the town and a quest, as the game has them (EU). */
const GESTURE_CALLS = {
  town: [0x09aa9474, 0x09aa9508].map((at) => [at, 0x0e6abefc] as const),
  quest: [[0x09a67518, 0x0e6a2eec]] as const,
};

const unknownGesture: PartyTest = {
  name: "unknown-gesture",
  what: "Anna's Shrug in the game of a hunter whose disc hasn't got it, in a hall and a quest: she stands, then walks as ever",
  hunters: 2,
  async run(party) {
    const [anna, bobby] = party.members as [Member, Member];
    const shrugs = async (where: keyof typeof GESTURE_CALLS, row: number) => {
      // Before the first gesture there: PPSSPP has yet to compile them.
      for (const [at, jal] of GESTURE_CALLS[where]) {
        const word = Buffer.alloc(4);
        word.writeUInt32LE(jal);
        await bobby.psp.write(at, word);
      }
      const hers = await unitOf(bobby.psp, await anna.psp.read(HUNTER_ID, 8));
      const motion = async (m: Member, unit: number) =>
        (await m.psp.read(unit + 0x324, 2)).readUInt16LE(0);
      const before = await motion(bobby, hers);
      await party.each(
        async (m) => {
          await m.press("start", 1);
          for (let k = 0; k < row; k++) await m.press("down", 0.3);
          await m.press("cross", 0.8);
          await m.press("rtrigger", 0.3);
          await m.press("cross", 0.8);
        },
        [anna],
      );
      if ((await motion(anna, await ownUnit(anna.psp))) !== SHRUG)
        throw new Error("Anna isn't shrugging.");
      party.log(
        `${where}: in Bobby's game her action is ${await bobby.byte(hers + 0x298)}/${await bobby.byte(hers + 0x299)}, motion ${await motion(bobby, hers)} (${before} before)`,
      );
      if ((await motion(bobby, hers)) === SHRUG) throw new Error("Bobby's game knows Shrug.");
      await party.pictures(`${where}-shrug`);
      await party.wait(2.5);
      await party.each(
        async (m) => {
          for (let k = 0; k < 2; k++) await m.press("circle", 0.5);
          await m.stick(0, -1, 0.8);
        },
        [anna],
      );
      await party.each(
        (m) => m.until("Anna standing", async () => !(await m.byte(hers + 0x298)), 5),
        [bobby],
      );
      await party.pictures(`${where}-after`);
      party.log(`ok: ${where}`);
    };
    await party.gather();
    await party.portrait("hall");
    await shrugs("town", 3);
    await party.hunt();
    await party.wait(2);
    await shrugs("quest", 3);
    await party.coherent("after both");
  },
};

/** away.c's AWAY_AFTER, in frames. */
const AWAY_AFTER = 5400;

const awayHunters: PartyTest = {
  name: "away",
  what: "a hunter idle for 3 minutes shown as away in the other's game, in the village and in a hall, until they press something",
  hunters: 2,
  async run(party) {
    const [anna, bobby] = party.members as [Member, Member];
    /** Anna's last press, `left` frames short of 3 minutes ago. */
    const idles = (left: number) => {
      const frames = Buffer.alloc(4);
      frames.writeUInt32LE(AWAY_AFTER - left);
      return anna.psp.write(anna.variable("away.c idle"), frames);
    };
    /** Anna away, then back, in the `size` bytes Bobby's game keeps at `at`. */
    const seen = async (where: string, at: number, size: number) => {
      const bobbySees = (away: boolean) =>
        party.each(
          (m) =>
            m.until(
              `Anna ${away ? "away" : "back"}`,
              async () => (await m.psp.read(at, size)).some(Boolean) === away,
            ),
          [bobby],
        );
      await idles(30);
      await bobbySees(true);
      await party.wait(0.5);
      await party.pictures(`${where}-away`);
      party.log(`ok: away in ${where}`);
      await party.each((m) => m.press("ltrigger", 0.5), [anna]);
      await bobbySees(false);
      await party.wait(0.5);
      await party.pictures(`${where}-back`);
      party.log(`ok: back in ${where}`);
    };
    const boxes = new Map<Member, number>();
    for (const m of party.members) boxes.set(m, await findBox(m.psp));
    for (const m of party.members)
      await m.psp.write(boxes.get(m)! + WANT, Buffer.from([1, 0, 0, 0]));
    await party.each((m) =>
      m.until("village", async () => (await readBox(m.psp, boxes.get(m)!)).net === NET_ON, 30),
    );
    await party.each(async (m) => {
      const at = await m.psp.read((await ownUnit(m.psp)) + 0x40, 12);
      const [x, y, z] = [0, 4, 8].map((k) => at.readFloatLE(k)) as [number, number, number];
      await m.stand({ x: x + m.index * 110, y, z, facing: 0 });
    });
    await party.wait(5); // for the ghosts
    const ghost = bobby.variable("village-ghosts.c rf_ghost_away");
    await seen("the-village", ghost, 1);
    // Sitting in Despair, which goes on until a press.
    const despair = GESTURE_PICKS.find((g) => g.name === "despair")!;
    await party.each(
      async (m) => {
        await m.press("start", 1);
        for (let k = 0; k < 3; k++) await m.press("down", 0.3);
        await m.press("cross", 0.8);
        for (let k = 0; k < despair.right; k++) await m.press("right", 0.2);
        for (let k = 0; k < despair.down; k++) await m.press("down", 0.2);
        await m.press("cross", 0.4);
        for (let k = 0; k < 2; k++) await m.press("circle", 0.5);
      },
      [anna],
    );
    await party.wait(2);
    await seen("despair", ghost, 1);
    const gesture = (await bobby.byte(boxes.get(bobby)! + GESTURES)) & 0x1f;
    if (gesture !== despair.gesture) throw new Error(`Anna's gesture is ${gesture}, not Despair.`);
    await party.each((m) => m.stick(0, -1, 0.6), [anna]);
    await party.wait(2);
    await party.gather();
    await party.portrait("hall");
    // A place heard from is taken from the last one down: `left`, after the MAC.
    await seen("the-hall", bobby.variable("away.c heard") + 15 * 8 + 6, 2);
  },
};

/** languages.c's numbers, as a mask. */
const [EN, ES, PT, JA] = [1 << 0, 1 << 1, 1 << 2, 1 << 8];

const languages: PartyTest = {
  name: "languages",
  what: "the languages hunters tick, over their names in the village and a hall and on the list of halls, and ticked there with □",
  hunters: 3,
  async run(party) {
    const [anna, bobby, carol] = party.members as [Member, Member, Member];
    const speaks = (m: Member, mask: number) => {
      const bytes = Buffer.alloc(2);
      bytes.writeUInt16LE(mask);
      return m.psp.write(LANGUAGES, bytes);
    };
    const seen = (what: string, who: Member[], look: (m: Member) => Promise<boolean>) =>
      party.each((m) => m.until(what, () => look(m), 20), who);
    await speaks(anna, EN | ES);
    await speaks(bobby, EN | ES | PT | JA);
    // Carol has ticked none.
    for (const m of party.members)
      await m.psp.write((await findBox(m.psp)) + WANT, Buffer.from([1, 0, 0, 0]));
    await party.each(async (m) => {
      const box = await findBox(m.psp);
      await m.until("village", async () => (await readBox(m.psp, box)).net === NET_ON, 30);
      const at = await m.psp.read((await ownUnit(m.psp)) + 0x40, 12);
      const [x, y, z] = [0, 4, 8].map((k) => at.readFloatLE(k)) as [number, number, number];
      await m.stand({ x: x + m.index * 160, y, z, facing: 0 });
    });
    const inVillage = async (m: Member) => {
      const b = await m.psp.read(m.variable("village-ghosts.c rf_ghost_languages"), 2 * 63);
      return Array.from({ length: 63 }, (_, k) => b.readUInt16LE(k * 2));
    };
    await seen("Bobby's in the village", [anna, carol], async (m) =>
      (await inVillage(m)).includes(EN | ES | PT | JA),
    );
    await party.wait(3);
    await party.pictures("village");
    const ONLINE = 8;
    await party.each((m) => m.openSetting(ONLINE, m.variable("languages.c setting")), [anna]);
    await party.wait(0.5);
    await party.pictures("menu");
    await party.each((m) => m.press("cross", 1), [anna]);
    await party.pictures("menu-window");
    await party.each((m) => m.closeMenus(), [anna]);

    await party.each((m) => m.joinHall(), [anna]);
    await party.each((m) => m.joinHall(), [bobby]);
    await party.each((m) => m.seesAll(2), [anna, bobby]);
    const inHall = async (m: Member) => {
      const b = await m.psp.read(m.variable("languages.c heard"), 10 * 16);
      return Array.from({ length: 16 }, (_, k) => b.readUInt16LE(k * 10 + 6));
    };
    await seen("Anna's in the hall", [bobby], async (m) => (await inHall(m)).includes(EN | ES));
    await seen("Bobby's in the hall", [anna], async (m) =>
      (await inHall(m)).includes(EN | ES | PT | JA),
    );
    await party.each(
      async (m) => {
        const at = await m.psp.read((await ownUnit(m.psp)) + 0x40, 12);
        const [x, y, z] = [0, 4, 8].map((k) => at.readFloatLE(k)) as [number, number, number];
        await m.stand({ x: x - m.index * 160, y, z, facing: 0 });
      },
      [anna, bobby],
    );
    await party.wait(3);
    await party.pictures("hall");
    await anna.psp.write(LANGUAGE_TAGS_HIDDEN, Buffer.from([1]));
    await party.wait(0.5);
    await party.pictures("hall-no-tags");
    await anna.psp.write(LANGUAGE_TAGS_HIDDEN, Buffer.from([0]));

    const listed = async (m: Member) =>
      [...(await m.psp.read(m.variable("hall-marks.c spoken"), 8))].filter(Boolean).join();
    await party.each((m) => m.openHalls(), [carol]);
    await party.each((m) => m.openHallsInside(), [anna]);
    await seen(
      "the hall's on the list",
      [anna, carol],
      async (m) => (await listed(m)) === "1,2,3,9",
    );
    await party.wait(1);
    await party.pictures("list");
    await party.each(
      async (m) => {
        await m.press("square", 0.8);
        await m.press("down", 0.4);
        await m.press("cross", 0.6);
      },
      [carol],
    );
    if ((await carol.psp.read(LANGUAGES, 2)).readUInt16LE(0) !== ES)
      throw new Error("Spanish isn't ticked.");
    await party.pictures("window");
    await party.each((m) => m.press("circle", 1), [carol]);
    await party.pictures("list-after");
    // One more on the list as Bobby unticks all but Japanese, with Anna's still open.
    await speaks(bobby, JA);
    await seen("the change on the list", [anna], async (m) => (await listed(m)) === "1,2,9");
  },
};

/** `rf_ghost_box.worn`: ghosts drawn in their equipment last frame (blob/village-ghosts.c). */
const BOX_WORN = 0x1ecc;
/** `rf_gear_stats.loads` (blob/ghost-gear.h). */
const LOADS = 12;

const villageDyes: PartyTest = {
  name: "village-dyes",
  what: "a hunter in the village stepping through their look's dyes, drawn in their armor all along in the other's game",
  hunters: 2,
  async run(party) {
    await supply(party, DYES);
    const [anna, bobby] = party.members as [Member, Member];
    const box = await findBox(anna.psp);
    const dye = async (byte: number, weapon: number) => {
      await bobby.psp.write(dyesAt(ANY_LOOK), Buffer.alloc(5, byte));
      await bobby.psp.write(weaponDyeAt(ANY_LOOK), Buffer.from([weapon]));
    };
    const loads = () => anna.psp.u32(anna.variable("ghost-gear.c rf_gear_stats") + LOADS);
    const worn = async () => (await anna.psp.u32(box + BOX_WORN)) === 1;
    await anna.psp.write(VILLAGE_HUNTERS, Buffer.from([2])); // solid: see-through hides colors
    await dye(0, 0);
    await bobby.psp.write(LOOK_WORN, Buffer.from([ANY_LOOK + 1]));
    await party.each(async (m) => {
      const at = await findBox(m.psp);
      await m.psp.write(at + WANT, Buffer.from([1, 0, 0, 0]));
      await m.until("village", async () => (await readBox(m.psp, at)).net === NET_ON, 30);
      const place = await m.psp.read((await ownUnit(m.psp)) + 0x40, 12);
      const [x, y, z] = [0, 4, 8].map((k) => place.readFloatLE(k)) as [number, number, number];
      await m.stand({ x: x + m.index * 110, y, z, facing: 0 });
    });
    await party.each((m) => m.until("the ghost's armor", worn, 20), [anna]);
    await party.wait(3);
    await party.pictures("undyed");
    for (const [byte, weapon] of [
      [0x06, 0x60],
      [0x36, 0x30],
      [0x09, 0x90],
      [0x1a, 0xa0],
    ] as const) {
      const before = await loads();
      await dye(byte, weapon);
      let bare = 0;
      for (let k = 0; k < 40; k++) {
        await party.wait(0.1);
        if (!(await worn())) bare++;
      }
      if (bare)
        throw new Error(`Bobby was out of their armor ${bare} times in 40 as they dyed it.`);
      if ((await loads()) < before + 6) throw new Error("Anna's game didn't read the new dye.");
      await party.pictures(`dye-${byte.toString(16).padStart(2, "0")}`);
    }
    party.log("ok: dyed four times, in their armor all along");
  },
};

export const TESTS = [
  layeredArmor,
  names,
  gear,
  late,
  badLink,
  pact,
  pactCutscene,
  dropout,
  quitter,
  silence,
  relayLost,
  huntRejoin,
  huntRejoinApart,
  huntRejoinShown,
  huntRejoinShownTwo,
  huntRejoinNext,
  huntRejoinThird,
  huntRejoinVote,
  huntRejoinFull,
  huntRejoinMixed,
  wideAreaShares,
  villageGone,
  hideHelmet,
  hallSmithy,
  crowd(supply, WEAPONS.length + ARMOR.length),
  rejoin,
  slowJoin,
  joinRace,
  gestures,
  questBoard,
  hallMoves,
  hallEntry,
  hallQuests,
  hallList,
  hallCrowd,
  newGestures,
  unknownGesture,
  awayHunters,
  languages,
  endless,
  elites,
  hudDisplay,
  signalBars,
  herdBreaker,
  huntShare,
  villageDyes,
  villageQuest,
  villageGenders,
  villageJoin,
  oneLogin,
  oneLoginQuest,
  lan,
];
