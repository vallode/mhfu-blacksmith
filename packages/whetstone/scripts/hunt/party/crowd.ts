/**
 * A busy Gathering Hall: four hunters who come, go, come straight back, change
 * gear and browse the smithy, all at once and at random (--seed). Someone
 * always stays, so the hall does too, but not always who opened it.
 */
import { AT } from "../layout.js";
import { seeded } from "../player.js";
import { MEMBER } from "./game.js";
import type { Member } from "./member.js";
import type { Party } from "./party.js";
import type { PartyTest } from "./tests.js";

const ROUNDS = 8;
/** The longest anyone waits before their part of a round, so that no two rounds overlap alike. */
const STAGGER = 5;
/** How long a hunter goes in and out of the armor list for, in a round. */
const BROWSE = 12;

type Place = "out" | "hall" | "list" | "tree";
type Act = "stay" | "come" | "go" | "blink" | "equip" | "list" | "tree" | "close";
const FROM: Record<Place, Act[]> = {
  out: ["come", "come", "come", "stay"],
  hall: ["go", "blink", "equip", "equip", "list", "tree"],
  list: ["list", "list", "close", "go", "blink"],
  tree: ["stay", "stay", "close", "go", "blink"],
};
const LEAVES = new Set<Act>(["go", "blink"]);

/** What everyone does next, one of those inside staying there. */
export function plan(places: readonly Place[], random: () => number): Act[] {
  const pick = <T>(from: readonly T[]) => from[Math.floor(random() * from.length)]!;
  const inside = places.flatMap((p, k) => (p === "out" ? [] : [k]));
  const host = pick(inside);
  return places.map((place, k) =>
    pick(k === host ? FROM[place].filter((act) => !LEAVES.has(act)) : FROM[place]),
  );
}

/** Everyone but one leaving and coming back at once, over and over: joins with nothing else going on. */
export const rejoin: PartyTest = {
  name: "rejoin",
  what: "all but one hunter leaving the hall and coming straight back, at once, over and over",
  async run(party, check, seed) {
    const random = seeded(seed);
    await party.gather();
    for (let round = 1; round <= ROUNDS; round++) {
      const stays = Math.floor(random() * party.members.length);
      const after = party.members.map(() => random() * STAGGER);
      await party.each(async (m) => {
        if (m.index === stays) return;
        await m.wait(after[m.index]!);
        await m.leaveHall();
        await m.wait(after[(m.index + 1) % after.length]!);
        await m.joinHall();
      });
      await check(`round ${round}: all back but ${party.members[stays]!.name}, who stayed`);
    }
  },
};

/** The net manager's requests under way, and the one of a hall being joined. */
const NET_BUSY = 0x12c0;
const JOINING = 8;
/** How long the network of who's joining stalls for, by round: the game lists who's there after about 3 s. */
const STALLS = [1.5, 4, 4, 6, 6];

/**
 * Rejoins with the hunter's own network stalling just as they join, longer
 * than the game waits to list who's there: they used to be alone in the hall
 * until they left it again.
 */
export const slowJoin: PartyTest = {
  name: "slow-join",
  what: "one hunter coming back to a full hall over and over, their network stalling for a moment as they do",
  async run(party, check, seed) {
    const random = seeded(seed);
    await party.gather();
    for (const [k, seconds] of STALLS.entries()) {
      const who = party.members[1 + Math.floor(random() * (party.members.length - 1))]!;
      const watcher = party.members[0]!;
      const others = () =>
        who.psp
          .read(AT.session, 4 * MEMBER)
          .then(
            (b) =>
              [0, 1, 2, 3].filter((m) => b.subarray(m * MEMBER, m * MEMBER + 6).some(Boolean))
                .length - 1,
          );
      await party.each(async (m) => {
        if (m === who) {
          await m.leaveHall();
          await m.wait(1);
          await m.joinHall();
        } else if (m === watcher) {
          await m.until("way out", async () => !(await who.inHall()), 30);
          await m.until(
            "join",
            async () =>
              ((await who.psp.u32((await who.psp.u32(AT.net)) + NET_BUSY)) & JOINING) !== 0,
            60,
          );
          party.stalls(who);
          party.log(`${who.name} has met ${await others()} as it stalls`);
          await m.wait(seconds);
          party.clears(who);
        }
      });
      await check(`round ${k + 1}: ${who.name} back, their network stalling ${seconds} s`);
    }
  },
};

/** `supply` fills everyone's box, whose first `gear` slots are to be put on. */
export const crowd = (supply: (party: Party) => Promise<void>, gear: number): PartyTest => ({
  name: "crowd",
  what: "four hunters in and out of one hall at random (--seed), changing gear and browsing the smithy",
  async run(party, check, seed) {
    const random = seeded(seed);
    const { members } = party;
    const places: Place[] = members.map(() => "hall");
    const wrong: string[] = [];
    await supply(party);
    await party.gather();

    const act = async (m: Member, what: Act, slot: number) => {
      const at = places[m.index]!;
      if (LEAVES.has(what)) {
        if (at !== "hall") await m.closeMenus();
        await m.leaveHall();
        places[m.index] = "out";
      }
      if (what === "come" || what === "blink") {
        await m.joinHall();
        places[m.index] = "hall";
      }
      if (what === "close") {
        await m.closeMenus();
        places[m.index] = "hall";
      }
      if (what === "equip") await m.equip(slot);
      if (what === "tree") {
        await m.openWeaponView();
        places[m.index] = "tree";
      }
      if (what === "list") {
        if (at !== "list") await m.openArmorList();
        places[m.index] = "list";
        const end = party.now + BROWSE;
        while (party.now < end) {
          await m.crossArmorList();
          await m.wait(0.3 + (m.index + 1) * 0.1);
        }
        if (!(await m.smithyAt("list"))) await m.crossArmorList();
      }
    };

    for (let round = 1; round <= ROUNDS; round++) {
      const acts = plan(places, random);
      const parts = members.map((m, k) => ({
        m,
        what: acts[k]!,
        slot: Math.floor(random() * gear),
        after: random() * STAGGER,
      }));
      const said = `round ${round}: ${parts.map(({ m, what }) => `${m.name} ${what}`).join(", ")}`;
      party.log(said);
      await party.each(async (m) => {
        const { what, slot, after } = parts[m.index]!;
        await m.wait(after);
        await act(m, what, slot);
      });
      const inside = members.filter((m) => places[m.index] !== "out");
      await check(said, inside);
      // A preview shows in the smithy unless the hall's second hunter is there: its files are theirs.
      for (const m of inside) {
        const at = places[m.index]!;
        if (at !== "list" && at !== "tree") continue;
        const { hunters } = await m.view();
        const second = await m.hasSecond();
        const shown = await m.previews();
        party.log(`${m.name}'s ${at}: ${shown ? "a" : "no"} preview, ${hunters.length} here`);
        if (shown !== !second)
          wrong.push(`round ${round}: ${m.name}'s ${at} has ${shown ? "a" : "no"} preview`);
      }
    }
    await party.each(async (m) => {
      if (places[m.index] === "out") await m.joinHall();
      else if (places[m.index] !== "hall") await m.closeMenus();
    });
    await party.each((m) => m.seesAll(members.length));
    await check("everyone in at the end");
    await party.portrait("end");
    if (wrong.length) throw new Error(wrong.join("\n    "));
  },
});
