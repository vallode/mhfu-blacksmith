/**
 * A village quest taken while online, with someone else in the village: the
 * hunters blob/village-ghosts.c copies others from are players 1 to 3 to the
 * game, which takes every player whose record is there on the quest. Only the
 * local hunter may stand in it.
 */
import { findBox, NET_ON, readBox, WANT } from "../online-ghosts.js";
import { AT } from "../layout.js";
import { arriving, units } from "./game.js";
import type { Member } from "./member.js";
import type { PartyTest } from "./tests.js";

const CHIEF = { x: 10540, y: -781, z: 8577 };
const GATE = { x: 11088, y: -4, z: 12121 };
const RECORDS = AT.save + 0x30;
const RECORD = 0x8c;
const PLAYERS = 4;
/** A template in village-ghosts.c (`struct template`): the frames waited for its unit, and whether it's up. */
const TEMPLATE = 8;
const SPAWNED = 4;
/** Past SPAWN_WAIT. */
const LATE = 1000;
/**
 * Seconds between the quest taken and the gate, and what befalls the copied
 * hunters first. "late": each has waited past SPAWN_WAIT while it still loads,
 * as on a slow phone; it's to be waited for. "forgotten": they stand there
 * with the blob taking them for gone; it's to find them again before the quest.
 */
const CASES: { wait: number; copies: "well" | "late" | "forgotten" }[] = [
  { wait: 0, copies: "well" },
  { wait: 5, copies: "late" },
  { wait: 5, copies: "forgotten" },
];

/** The players whose record is there, and those with a unit. */
async function players(m: Member): Promise<{ records: number[]; units: number[] }> {
  const raw = await m.psp.read(RECORDS, PLAYERS * RECORD);
  const all = await units(m.psp);
  const slots = Array.from({ length: PLAYERS }, (_, k) => k);
  return { records: slots.filter((k) => raw[k * RECORD]), units: slots.filter((k) => all[k]) };
}

const inQuest = async (m: Member) => (await m.psp.u32(AT.scene + 0x18)) === 1;

/** Until all three copied hunters stand in the village, as the case has them. */
async function copied(m: Member, copies: (typeof CASES)[number]["copies"]): Promise<void> {
  const template = (p: number) => m.variable("village-ghosts.c templates") + (p - 1) * TEMPLATE;
  const waited = Buffer.alloc(4);
  waited.writeUInt32LE(LATE);
  const late = new Set<number>();
  await m.until(
    "copied hunters",
    async () => {
      const { units: up } = await players(m);
      for (let p = 1; copies === "late" && p < PLAYERS; p++) {
        if (!(await arriving(m.psp, p))) continue;
        await m.psp.write(template(p), waited);
        late.add(p);
      }
      return up.length === PLAYERS;
    },
    30,
  );
  if (copies === "late" && late.size < PLAYERS - 1) {
    throw new Error(`${m.name} only had copied hunters ${[...late].join()} late.`);
  }
  const spawned = () =>
    Promise.all([1, 2, 3].map((p) => m.byte(template(p) + SPAWNED))).then((up) =>
      up.every(Boolean),
    );
  if (!(await spawned()))
    throw new Error(`${m.name}'s ${copies} copied hunters aren't known to be up.`);
  for (let p = 1; copies === "forgotten" && p < PLAYERS; p++) {
    await m.psp.write(template(p) + SPAWNED, Buffer.alloc(1));
  }
  // Found again, or their poses would never be drawn from.
  if (copies === "forgotten") await m.until("copied hunters found again", spawned, 2);
}

async function departs(m: Member, wait: number, trace: () => Promise<unknown>): Promise<void> {
  await m.stand(CHIEF);
  await m.wait(1);
  for (let k = 0; k < 2; k++) await m.press("cross", 2);
  // The first quest of the stars his list opens on, whatever the save has reached.
  for (let k = 0; k < 3; k++) await m.press("cross", 2);
  await m.press("cross", 2);
  await m.press("cross", 1.5);
  await trace();
  await m.stand(GATE);
  await m.wait(wait);
  await trace();
  await m.pressUntil(
    "square",
    "departure",
    async () => (await trace(), (await m.area()) === 0xffff),
    {
      seconds: 20,
    },
  );
}

export const villageQuest: PartyTest = {
  name: "village-quest",
  what: "village quests taken with another hunter online in the village: nobody else on them",
  hunters: 1 + CASES.length,
  async run(party) {
    const [host, ...others] = party.members as [Member, ...Member[]];
    await party.each(async (m) => {
      const box = await findBox(m.psp);
      await m.psp.write(box + WANT, Buffer.from([1, 0, 0, 0]));
      await m.until("village", async () => (await readBox(m.psp, box)).net === NET_ON, 30);
      if (m !== host) await copied(m, CASES[m.index - 1]!.copies);
    });
    host.log("stays in the village");
    const wrong: string[] = [];
    await party.each(async (m) => {
      const { wait, copies } = CASES[m.index - 1]!;
      let last = "";
      const trace = async () => {
        const now = await players(m);
        const text = `records ${now.records.join()}, units ${now.units.join()}`;
        if (text !== last) m.log((last = text));
        return now;
      };
      await trace();
      await departs(m, wait, trace);
      await m.until("quest", async () => (await trace(), await inQuest(m)), 60);
      await m.wait(4);
      const on = await trace();
      // A Felyne Comrade is a unit too, the second, with no record; copies would be the third and fourth as well.
      if (on.records.join() !== "0" || on.units.some((k) => k > 1)) {
        wrong.push(
          `${m.name}, ${wait} s after taking it, copies ${copies}: records ${on.records}, units ${on.units}`,
        );
      }
    }, others);
    // Without a pact, whose window covers the name plates.
    await party.each(async (m) => {
      await m.press("down", 0.5);
      await m.press("cross", 3);
    }, others);
    await party.pictures("quest");
    if (wrong.length) throw new Error(`Others on a village quest: ${wrong.join("; ")}`);
    party.log("ok: alone on every quest");
  },
};
