/**
 * What the list of halls says of a hall (`blob/hall-marks.c`): who's in it, and
 * once SELECT has scanned again, which quest a party is out on, for how long
 * and its monster. Two hunters go out; the third has the list up all along,
 * and then still joins the hall from it. And who's in, read from inside a hall.
 */
import type { Member } from "./member.js";
import type { PartyTest } from "./tests.js";

/** The first hall's first party, as the server lists it: a bit a hunter, minutes, the quest's name, 0, its monster, stars, map, time limit and who posted it. */
async function firstParty(m: Member) {
  const bytes = await m.psp.read(m.variable("hall-marks.c parties"), 46);
  const end = bytes.indexOf(0, 2);
  return {
    hunters: bytes[0]!,
    minutes: bytes[1]!,
    quest: bytes.toString("utf8", 2, end),
    monster: bytes[end + 1] ?? 0,
    stars: bytes[end + 2] ?? 0,
    map: bytes[end + 3] ?? 0,
    limit: bytes[end + 4] ?? 0,
    poster: bytes[end + 5] ?? 0,
    whole: (await m.byte(m.variable("hall-marks.c party_parts"))) === 0,
  };
}

export const hallQuests: PartyTest = {
  name: "hall-quests",
  what: "the list of halls: who's in one, and after SELECT the quest they're out on",
  hunters: 3,
  async run(party) {
    const [host, guest, reader] = party.members;
    const out = [host!, guest!];
    await party.each((m) => m.joinHall(), [host!]);
    await party.each((m) => m.joinHall(), [guest!]);
    await party.each((m) => m.seesAll(2), out);
    const inFirst = (m: Member) => m.byte(m.variable("hall-marks.c count"));
    await party.each(
      async (m) => {
        await m.openHalls();
        await m.until("two hunters in Hall 01", async () => (await inFirst(m)) === 2, 40);
        await m.wait(1);
        if ((await firstParty(m)).whole) throw new Error("the list has a party before any left");
      },
      [reader!],
    );
    await party.pictures("in-the-hall");
    await party.each((m) => m.postQuest(), [host!]);
    await party.each((m) => m.joinQuest(), [guest!]);
    await party.each((m) => (m === host ? m.depart() : m.ready()), out);
    await party.each((m) => m.arrives(2), out);
    await party.each(
      async (m) => {
        await m.pressUntil(
          "select",
          "quest on the list",
          async () => {
            const { hunters, minutes, quest, monster, stars, map, limit, poster, whole } =
              await firstParty(m);
            if (
              !whole ||
              hunters !== 3 ||
              !quest ||
              !monster ||
              !stars ||
              !map ||
              !limit ||
              poster !== 1
            )
              return false;
            party.log(
              `the list says "${quest}", ${stars & 0x10 ? "G" : ""}${stars & 15} stars, monster ${monster}, map ${map}, ${minutes}/${limit} min, posted by hunter ${poster}`,
            );
            return true;
          },
          { seconds: 40, every: 8 },
        );
        await m.until(
          "end of the scan",
          async () => !(await m.byte(m.variable("hall-marks.c scanning"))),
        );
        await m.wait(1);
      },
      [reader!],
    );
    await party.pictures("list");
    await party.each(
      async (m) => {
        await m.press("down");
        await m.wait(0.5);
      },
      [reader!],
    );
    await party.pictures("empty");
    // The list still takes its buttons: up, and into the hall.
    await party.each(
      async (m) => {
        await m.press("up");
        await m.pressUntil("cross", "hall", async () => (await m.inHall()) && (await m.walking()), {
          seconds: 40,
          every: 5,
        });
        m.log("in the hall, from the refreshed list");
      },
      [reader!],
    );
  },
};

export const hallList: PartyTest = {
  name: "hall-list",
  what: "the list of halls opened from inside a hall, naming who's in it now",
  hunters: 2,
  async run(party) {
    const [host, guest] = party.members;
    await party.each((m) => m.joinHall(), [host!]);
    await party.each((m) => m.joinHall(), [guest!]);
    await party.each((m) => m.seesAll(2));
    // Its own scan was before either was in, and it can't scan again from inside.
    const says = (names: string[], hall = 0) =>
      party.each(
        (m) =>
          m.until(
            `${names.join(" and ")} on the list`,
            async () => (await m.hallHunters(hall)).join() === names.join(),
            10,
          ),
        [host!],
      );
    await party.each((m) => m.openHallsInside(), [host!]);
    await says([host!.name, guest!.name]);
    await party.pictures("both");
    // With the list still open.
    await party.each((m) => m.leaveHall(), [guest!]);
    await says([host!.name]);
    await party.pictures("one");
    // The next hall's list isn't what the scan on the way there said: nobody was in it yet.
    await party.each((m) => m.toNextHall(), [host!]);
    await party.each((m) => m.openHallsInside(), [host!]);
    await says([host!.name], 1);
    await party.pictures("next");
  },
};

export const hallCrowd: PartyTest = {
  name: "hall-crowd",
  what: "the list of halls with more hunters than the server can name: how many are in each, still",
  hunters: 2,
  async run(party) {
    const [reader, inside] = party.members;
    // Hall 01 is left to the one who goes in. 91 more in the others: 64 is all a list can name.
    const halls = [0, ...Array<number>(22).fill(4), 3];
    party.fillHalls(halls);
    const says = (m: Member, first: number) =>
      m.until(
        "how many are in every hall",
        async () => {
          const at = (name: string) => m.psp.read(m.variable(`hall-marks.c ${name}`), 24);
          const [named, totals] = [await at("count"), await at("totals")];
          const shown = halls.map((_, h) => named[h] || totals[h]);
          if (shown.join() !== [first, ...halls.slice(1)].join()) return false;
          const unnamed = [...named].filter((n, h) => !n && halls[h]).length;
          if (!unnamed) throw new Error("the server named everyone, so this shows nothing");
          if (!named[0] || !named[1]) throw new Error("nobody is named");
          m.log(`${unnamed} halls' hunters not named, but counted`);
          return true;
        },
        20,
      );
    await party.each((m) => m.joinHall(), [inside!]);
    await party.each(
      async (m) => {
        await m.openHalls();
        await says(m, 1);
        // To Hall 21, past those named.
        await m.press("right");
        for (let k = 0; k < 8; k++) await m.press("down");
        await m.wait(1);
      },
      [reader!],
    );
    // The same by the server's answer, as a disc in a hall can't scan.
    await party.each(
      async (m) => {
        await m.openHallsInside();
        await says(m, 1);
        await m.wait(1);
      },
      [inside!],
    );
    await party.pictures("crowd");
  },
};
