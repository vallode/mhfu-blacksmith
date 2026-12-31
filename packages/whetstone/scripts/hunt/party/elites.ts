/**
 * Elites in a party's quest (`blob/elite-share.c`): every game has the ones of
 * the hunter who posted it, whatever each one's own save would have rolled,
 * and so has the Quest Board's page of it the purple band, or not.
 */
import sharp from "sharp";
import { AT, GAME } from "../layout.js";
import { questId } from "../quest.js";
import { isPointer } from "../world.js";
import type { Member } from "./member.js";
import { ASKS, step } from "./quest-board.js";
import type { PartyTest } from "./tests.js";

/** Low Rank's chance in a thousand, which the quest has. */
const PERMILLE = 10;

function mix(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Whether quest `id`'s first large monster, of which one comes, is an elite in `round`, as elite.c rolls it. */
const rolls = (id: number, round: number) =>
  mix(Math.imul(id, 0x9e3779b1) ^ mix((1 << 16) ^ Math.imul(round, 0x27d4eb2f))) % 1000 < PERMILLE;

/** The first round from `from` on in which it is, or isn't. */
function roundWhere(id: number, elite: boolean, from: number): number {
  for (let round = from; ; round++) if (rolls(id, round) === elite) return round;
}

/** Whether the first large monster is an elite in this game, its health and its full health. */
async function look(
  m: Member,
): Promise<{ elite: boolean; runs: boolean; left: number; health: number }> {
  const unit = await m.psp.u32((await m.psp.u32(AT.monsters)) + 0x1220);
  if (!isPointer(unit)) throw new Error(`${m.name}: no monster in the quest`);
  return {
    elite: (await m.byte(m.variable("elite.c slots") + 4)) === 1,
    runs: (await m.byte(unit + 0x6db)) === 1,
    left: (await m.psp.read(unit + 0x2e4, 2)).readUInt16LE(0),
    health: (await m.psp.read(unit + 0x41e, 2)).readUInt16LE(0),
  };
}

/** How much purpler than grey a part of a picture is, clear of the page's text: red and blue over green. */
async function purple(file: string, top: number): Promise<number> {
  const part = sharp(file).extract({ left: 240, top, width: 40, height: 10 });
  // Made into a picture first: stats() reads the whole of the file it was given.
  const { channels } = await sharp(await part.png().toBuffer()).stats();
  const [r, g, b] = channels.map((c) => c.mean);
  return (r! + b!) / 2 - g!;
}

/** Whether the Quest Board's page in a picture has the band: its title's row against the empty one under it. */
const hasBand = async (file: string) => (await purple(file, 64)) - (await purple(file, 122)) > 8;

/** The quest a party posts (`HUNT`): EU's Tigrex, or 3★'s last. */
const QUEST = GAME === "eu" ? 1201 : 1022;

export const elites: PartyTest = {
  name: "elites",
  what: "an elite of the hunter who posted the quest (--seed: or none, when even; from 3, the second hunter) is one in every game",
  hunters: 2,
  async run(party, _check, seed) {
    // Whoever posts it, the game may give its monsters to another to run.
    const host = party.members[seed > 2 ? 1 : 0]!;
    const guests = party.members.filter((m) => m !== host);
    const elite = seed % 2 === 1;
    await host.eliteRound(roundWhere(QUEST, elite, 1000));
    for (const m of guests) await m.eliteRound(roundWhere(QUEST, !elite, 2000 + m.index * 1000));
    await party.gather();
    await party.each((m) => m.postQuest(), [host]);
    await party.each(async (m) => {
      await m.openBoard();
      await m.pressUntil("cross", "the quest's page", async () => (await step(m)) === ASKS);
      await m.wait(1);
    }, guests);
    const pages = await party.pictures("page");
    for (const m of guests) {
      const page = pages[m.index]!;
      if ((await hasBand(page)) !== elite)
        throw new Error(`${m.name}'s Quest Board has ${elite ? "no" : "a"} purple band: ${page}`);
    }
    await party.each((m) => m.takesQuest(), guests);
    await party.each((m) => (m === host ? m.depart() : m.ready()));
    await party.arrive();
    const id = await questId(host);
    if (id !== QUEST) throw new Error(`they're on quest ${id}, not ${QUEST}`);
    const seen = await Promise.all(party.members.map(look));
    const said = party.members.map((m, k) => `${m.name} ${JSON.stringify(seen[k])}`).join(", ");
    party.log(said);
    if (seen.some((s) => s.elite !== elite || s.health !== seen[0]!.health))
      throw new Error(`the host's is ${elite ? "" : "not "}an elite: ${said}`);
    // Nobody has met it: less is health sent before the host's game scaled it.
    if (seen.some((s) => s.left !== s.health)) throw new Error(`it has lost health: ${said}`);
  },
};
