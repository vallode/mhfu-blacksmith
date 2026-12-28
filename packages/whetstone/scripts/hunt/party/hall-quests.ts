/**
 * What the list of halls says (`blob/hall-marks.c`): of a party out on a quest,
 * which quest, for how long, and who, read from the village by a third hunter;
 * and of who's in, read from inside a hall.
 */
import type { PartyTest } from "./tests.js";

/** The game's memory, where the list's heading is looked for. */
const MEMORY = 0x08800000;
const MEMORY_BYTES = 0x01800000;

export const hallQuests: PartyTest = {
  name: "hall-quests",
  what: "the list of halls naming the quest a party is out on, and for how long",
  hunters: 3,
  async run(party) {
    const [host, guest, reader] = party.members;
    const out = [host!, guest!];
    await party.each((m) => m.joinHall(), [host!]);
    await party.each((m) => m.joinHall(), [guest!]);
    await party.each((m) => m.seesAll(2), out);
    await party.each((m) => m.postQuest(), [host!]);
    await party.each((m) => m.joinQuest(), [guest!]);
    await party.each((m) => (m === host ? m.depart() : m.ready()), out);
    await party.each((m) => m.arrives(2), out);
    // Each name after a space, or on a line of its own: the disc's lines end in a 0.
    const [a, b] = out.map((m) => `[ \\0]${m!.name}`);
    const line = new RegExp(`[^\\0\\n]{3,38} \\(\\d+ min\\):(?:${a},${b}|${b},${a})\\0`);
    await party.each(
      async (m) => {
        await m.openHalls();
        await m.until(
          "the list's heading",
          async () => {
            const said = line.exec(
              (await m.psp.read(MEMORY, MEMORY_BYTES)).toString("latin1"),
            )?.[0];
            if (!said || said.startsWith("On a quest")) return false;
            party.log(`the list says "${said.slice(0, -1).replaceAll("\0", " ")}"`);
            return true;
          },
          30,
        );
        await m.wait(1);
      },
      [reader!],
    );
    await party.pictures("list");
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
    const says = (names: string[]) =>
      party.each(
        (m) =>
          m.until(
            `${names.join(" and ")} on the list`,
            async () => (await m.hallHeading()) === `In the hall: ${names.join(", ")}`,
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
    await says([host!.name]);
    await party.pictures("next");
  },
};
