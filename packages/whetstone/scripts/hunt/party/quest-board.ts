/**
 * How long the hall's Quest Board keeps a hunter waiting ("Processing..."):
 * as it opens, for the hall to say who has a quest, and
 * between picking a posted quest and being asked whether to join it, for a
 * quest of the Guild's and for an Event Quest, whose file the host's game
 * sends. `--servers 2 --apart 174` puts the two an ocean apart.
 */
import { FIRST_ID } from "../../../src/event-quest.js";
import { townObject } from "./game.js";
import { type Member, Stuck } from "./member.js";
import type { PartyTest } from "./tests.js";

/** The board's own object in the town's (EU `lobby_task` 0x09A8E188): its step, and the quest it last fetched whole. */
const BOARD = 0xa780;
const LIST = 4;
export const ASKS = 7;
/** It couldn't fetch the quest. */
const FAILED = 0x13;
/** What a player waits at most. */
const SECONDS = 30;

/** The quest picked: its ID. */
const PICKED = 4;

/** The board's step, -1 with no town. */
export async function step(m: Member): Promise<number> {
  const town = await townObject(m.psp);
  return town ? (await m.psp.read(town + BOARD, 1))[0]! : -1;
}

/** Opens the board: the seconds until it has the posted quests. */
async function opens(m: Member, none = false): Promise<number> {
  await m.openBoard({ none });
  const began = m.now;
  await m.until("the posted quests", async () => (await step(m)) >= 2, 20);
  return m.now - began;
}

/** The guest opens the board and picks its first quest: the seconds until it has the quests, those until it asks, and each step on the way (5 and 6, an Event Quest's 21 and 22 first). */
async function picks(
  m: Member,
): Promise<{ listed: number; seconds: number; steps: string; quest: number }> {
  const listed = await opens(m);
  await m.pressUntil("cross", "the board's list", async () => (await step(m)) === LIST);
  await m.wait(1);
  const began = m.now;
  const steps: string[] = [];
  let last = LIST;
  await m.press("cross", 0);
  for (;;) {
    const now = await step(m);
    if (now !== last) steps.push(`${now} at ${(m.now - began).toFixed(1)}`);
    last = now;
    if (now === ASKS || now === ASKS + 1) {
      const seconds = m.now - began;
      const at = (await townObject(m.psp))! + BOARD + PICKED;
      const quest = (await m.psp.read(at, 2)).readUInt16LE(0);
      return { listed, seconds, steps: steps.join(", "), quest };
    }
    if (now === FAILED) throw new Stuck(`${m.name}: the board couldn't fetch the quest`);
    if (m.now - began > SECONDS)
      throw new Stuck(`${m.name}: the board never asked (${steps.join(", ")})`);
    await m.wait(0);
  }
}

export const questBoard: PartyTest = {
  name: "quest-board",
  what: "how long the Quest Board takes to open, and over a posted quest, one of the Guild's and an Event Quest",
  hunters: 3,
  eventQuest: true,
  async run(party, check) {
    // The third has no quest as the guest opens the board, and must be waited for no longer than the host.
    const [host, guest, third] = party.members;
    await party.each(
      async (m) => {
        await m.joinHall();
        await m.wait(3); // or the board takes no press yet
        const line = `Empty hall: opens in ${(await opens(m, true)).toFixed(1)} s`;
        console.log(`  ${line}`);
        party.log(line);
        await m.closeMenus();
        await m.leaveHall();
      },
      [host!],
    );
    await party.gather();
    for (const event of [false, true]) {
      const kind = event ? "Event Quest" : "Guild quest";
      await party.each((m) => m.postQuest(event ? { event: true } : undefined), [host!]);
      await party.each(
        async (m) => {
          const { listed, seconds, steps, quest } = await picks(m);
          if (quest >= FIRST_ID !== event)
            throw new Stuck(`${m.name}: the board has quest ${quest}, not the ${kind}`);
          const line = `${kind}: listed ${listed.toFixed(1)} s after opening the board, asks ${seconds.toFixed(1)} s after the pick (${steps})`;
          console.log(`  ${line}`);
          party.log(line);
          await m.takesQuest();
        },
        [guest!],
      );
      if (!event) {
        await party.each((m) => m.dropsQuest(), [host!]);
        await party.each(
          async (m) => {
            await m.until("no quest", async () => !(await m.onQuest()));
            // "Quest Party Dissolved", over the hall.
            await m.pressUntil("cross", "end of the notice", () => m.walking());
          },
          [guest!, third!],
        );
      }
    }
    await party.each((m) => m.joinQuest(), [third!]);
    // The file came whole: the quest it holds loads for all.
    await party.each(async (m) => (m === host ? m.depart() : m.ready()));
    await party.arrive();
    await check("in the Event Quest");
  },
};
