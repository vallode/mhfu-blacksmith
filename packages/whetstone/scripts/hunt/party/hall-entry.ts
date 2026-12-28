/**
 * How long the list of Online Gathering Halls takes to open, and a hall to
 * enter, from picking it in the list to walking about: an empty one, one with
 * hunters in it, and two at once. A hall is picked as soon as it's listed, or
 * the list left, with the network still at its scan.
 * Everyone must then see everyone. `--servers 2 --apart 174` puts them an ocean apart.
 */
import type { PartyTest } from "./tests.js";
import { type Member, Stuck } from "./member.js";

/** It takes under one; the game's own takes ten. */
const SECONDS = 2;
/** The list takes a few tenths; the game's own, over one. */
const LIST_SECONDS = 1;

export const hallEntry: PartyTest = {
  name: "hall-entry",
  what: "how long the list of halls takes to open, and a hall to enter, empty and with hunters in it",
  async run(party, check) {
    const [first, second, ...rest] = party.members;
    const slow: string[] = [];
    const enter = (what: string, who: Member[]) =>
      party.each(async (m) => {
        const listed = await m.listsHalls();
        if (listed > LIST_SECONDS) slow.push(`${m.name}'s list in ${listed.toFixed(1)} s`);
        const seconds = await m.entersHall();
        const line = `${m.name} enters ${what} in ${seconds.toFixed(1)} s, listed in ${listed.toFixed(1)}`;
        console.log(`  ${line}`);
        party.log(line);
        if (seconds > SECONDS) slow.push(line);
      }, who);
    await party.each(
      async (m) => {
        for (const wait of [0, 0.5, 2]) {
          await m.listsHalls();
          await m.wait(wait);
          await m.closesHalls();
        }
      },
      [first!],
    );
    await enter("an empty hall", [first!]);
    await enter("a hall with one in it", [second!]);
    await enter("a hall with two in it, at once with another", rest);
    await check("all in the hall");
    // The hunter walks in before the game has met the others: out again before that, and back.
    for (const who of [[second!], [first!, ...rest]]) {
      await party.each((m) => m.leaveHall(), who);
      await enter("it to leave at once", who);
      await party.each((m) => m.leaveHall(), who);
      await enter("it again", who);
      await check(`${who.map((m) => m.name).join(", ")} out at once and back`);
    }
    if (slow.length) throw new Stuck(`too long: ${slow.join("; ")}`);
  },
};
