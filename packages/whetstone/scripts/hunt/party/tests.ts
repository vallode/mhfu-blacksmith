/**
 * What parties are for: each test has them do something online and checks,
 * after each part, that every game draws every hunter as that hunter's save
 * says. To add one, write its steps here; `hunt party <name>` runs it.
 */
import { seeded } from "../player.js";
import { LOOK_WORN, SAVE } from "./game.js";
import type { DealtPact, Item, Member, Pact } from "./member.js";
import type { Party } from "./party.js";
import { joinRace } from "./races.js";

export interface PartyTest {
  name: string;
  what: string;
  /** Hunters the test needs; 4 when left out. */
  hunters?: number;
  /** `check` waits for the games to agree, and notes what's wrong under `when`. */
  run(party: Party, check: (when: string) => Promise<void>, seed: number): Promise<void>;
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

/** The boxes and looks, as if collected: before the hall, so everyone joins with them. */
async function supply(party: Party): Promise<void> {
  await party.each(async (m) => {
    await m.give([...WEAPONS, ...ARMOR]);
    for (const [k, look] of LOOKS.entries()) await m.plantLook(k, look, LOOK_WEAPONS[k]!);
    // The save may wear one, which wearLook would take off.
    await m.psp.write(LOOK_WORN, Buffer.alloc(1));
  });
}

/** A different script for each hunter, all at once. */
const all = (party: Party, scripts: ((m: Member) => Promise<void>)[]) =>
  party.each((m) => scripts[m.index]!(m));

const layeredArmor: PartyTest = {
  name: "layered-armor",
  what: "looks made for either class staying on as the weapon changes class, in a hall and a quest",
  async run(party, check) {
    await supply(party);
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
    for (const [k, cards] of sealed.entries()) {
      if (JSON.stringify(cards) !== JSON.stringify(sealed[0]))
        throw new Error(`${party.members[k]!.name} sealed other cards than the host`);
    }
    await check("in the quest, the pact sealed");
  },
};

/** rf_save_data's `helmet` (blob/rf.h): shown 0 or hidden 1, + 1. */
const HIDE_HELMET = SAVE + 0x666e0 + 2065;
/** The box's helmet: ARMOR's second piece. */
const HELMET = WEAPONS.length + 1;

const hideHelmet: PartyTest = {
  name: "hide-helmet",
  what: "helmets hidden with and without a look, in any player slot: hair in one's own game, the helmet in the others'",
  async run(party) {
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
    const hidden = async (when: string) => {
      // The judge knows nothing of the setting: an own hidden helmet is all it may complain of.
      const wrong = await party.settle();
      party.log(`${when}: ${JSON.stringify(wrong)}`);
      const own = party.members
        .filter(hides)
        .map((m) => `${m.name} in ${m.name}'s game: head drawn as file `);
      const rest = wrong.filter((line) => !own.some((o) => line.startsWith(o)));
      const shown = own.filter((o) => !wrong.some((line) => line.startsWith(o)));
      await party.pictures(when.replaceAll(" ", "-"));
      if (rest.length || shown.length)
        throw new Error(
          `${when}:\n    ${[...rest, ...shown.map((o) => `never hidden: ${o}`)].join("\n    ")}`,
        );
    };
    await hidden("in the hall");
    await party.hunt();
    await hidden("in the quest");
    await party.goHome();
    await hidden("back in the hall");
  },
};

export const TESTS = [layeredArmor, gear, late, badLink, pact, dropout, hideHelmet, joinRace];
