/** Getting from the village's gate into a quest: what every bot does first. */
import { AT } from "./layout.js";
import type { Player } from "./player.js";
import { isPointer } from "./world.js";

/** The quest object's global, its file and the ID in that. */
const QUEST = AT.quest;
const FILE = 0x50;
const ID = 0x64;

/**
 * Who gives quests, a step apart: the Village Chief 1 to 6★, Nekoht 7 to 9★.
 * Each has its Urgent row under the last star; the Chief's list opens on 6★,
 * Nekoht's on Urgent.
 */
const CHIEF = { at: { x: 10540, y: -781, z: 8577 }, top: 6, stars: [1, 2, 3, 4, 5, 6] };
const NEKOHT = { at: { x: 10394, y: -781, z: 8577 }, top: 10, stars: [7, 8, 9] };
/**
 * Whetstone's own part of the save (rf_save_data in blob/rf.h), its magic and
 * the round its pacts are dealt from. A save keeps them where they are.
 */
const SAVE_DATA = AT.save + 0x666e0;
const SAVE_MAGIC = 0x31534652;
const PACT_ROUND = 3688;

const GATE = { x: 11088, y: -4, z: 12121 };

/** The ID of the quest under way, as in data/quests; 0 when it can't be read. */
export async function questId({ psp }: Pick<Player, "psp">): Promise<number> {
  const quest = await psp.u32(QUEST);
  const file = isPointer(quest) ? await psp.u32(quest + FILE) : 0;
  return isPointer(file) ? (await psp.read(file + ID, 2)).readUInt16LE(0) : 0;
}

/** A board's row, by its presses up from where the list opens, and the quest along it. */
export interface Row {
  from: typeof CHIEF;
  up: number;
  along: number;
}

/** Where village quest `id` is posted: 10001 is 1★'s first, 11001 7★'s. */
export function rowOf(id: number): Row {
  const group = Math.floor((id - 10000) / 100);
  const stars = group >= 10 ? group - 3 : group + 1;
  const from = [CHIEF, NEKOHT].find((giver) => giver.stars.includes(stars));
  if (!from || group === 6 || id % 100 === 0) throw new Error(`${id} isn't a village quest`);
  return { from, up: from.top - stars, along: (id % 100) - 1 };
}

/** Any quest, evenly by star; an Urgent row holds one, so now and then is enough. */
function anyRow(player: Player): Row {
  const stars = 1 + player.int(9);
  const from = stars <= 6 ? CHIEF : NEKOHT;
  const urgent = from === CHIEF ? 6 : 0;
  const up = player.chance(0.05) ? urgent : from.top - stars;
  return { from, up, along: player.int(19) };
}

/**
 * Moves the pacts' round on, as a night's sleep does. A round deals a quest
 * the same three cards each time, and every hunt starts from one savestate:
 * without this, no seed would ever see a quest's other pacts.
 */
async function turnRound(player: Player): Promise<void> {
  if ((await player.psp.u32(SAVE_DATA + 4)) !== SAVE_MAGIC) return;
  const round = Buffer.alloc(4);
  round.writeUInt32LE(1 + player.int(0x7fffffff));
  await player.poke(SAVE_DATA + PACT_ROUND, round);
}

/**
 * Takes a quest, `player.quest` or a random one, and leaves for it, up to the
 * moment the hunter stands in the camp. A Hunter's Pact window may open two
 * seconds later; that's the bot's to answer.
 */
export async function takeQuest(player: Player): Promise<void> {
  await turnRound(player);
  for (let tries = 0; tries < 4; tries++) {
    // Whatever a failed try left open.
    for (let k = 0; k < (tries ? 5 : 0); k++) await player.press("circle", 0.6);
    const { from, up, along } = player.quest ? rowOf(player.quest) : anyRow(player);
    await player.teleport(from.at);
    await player.wait(1);
    await player.press("cross", 2);
    await player.press("cross", 2);
    for (let k = 0; k < up; k++) await player.press("up", 0.4);
    await player.press("cross", 2);
    await player.press("cross", 2);
    for (let k = 0; k < along; k++) await player.press("right", 0.5);
    await player.press("cross", 1.5);
    await player.press("cross", 2);
    await player.press("cross", 1.5);
    await player.teleport(GATE);
    await player.wait(1);
    await player.press("square", 1);
    const where = `${from === CHIEF ? "Chief" : "Nekoht"}, ${up} up, ${along} right`;
    for (let k = 0; k < 40; k++) {
      if (player.world.place === "quest") {
        const id = await questId(player);
        const wrong = player.quest && id !== player.quest ? `, not ${player.quest}` : "";
        player.log(`departed on quest ${id}${wrong} (${where}), area ${player.world.hunter!.area}`);
        await player.wait(3);
        return;
      }
      await player.wait(0.5);
    }
    player.log(`didn't depart (${where})`);
  }
  throw new Error("couldn't leave for a quest in four tries");
}
