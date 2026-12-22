/** Getting from the village's gate into a quest: what every bot does first. */
import type { Player } from "./player.js";

const CHIEF = { x: 10394, y: -781, z: 8577 };
const GATE = { x: 11088, y: -4, z: 12121 };

/**
 * Takes a random quest from the Village Chief and leaves for it, up to the
 * moment the hunter stands in the camp. A Hunter's Pact window may open two
 * seconds later; that's the bot's to answer.
 */
export async function takeQuest(player: Player): Promise<void> {
  for (let tries = 0; tries < 4; tries++) {
    // Whatever a failed try left open.
    for (let k = 0; k < (tries ? 5 : 0); k++) await player.press("circle", 0.6);
    await player.teleport(CHIEF);
    await player.wait(1);
    await player.press("cross", 2);
    await player.press("cross", 2);
    const stars = 1 + player.int(6);
    for (let k = 0; k < stars; k++) await player.press("up", 0.4);
    await player.press("cross", 2);
    await player.press("cross", 2);
    const along = player.int(16);
    for (let k = 0; k < along; k++) await player.press("right", 0.5);
    await player.press("cross", 1.5);
    await player.press("cross", 2);
    await player.press("cross", 1.5);
    await player.teleport(GATE);
    await player.wait(1);
    await player.press("square", 1);
    for (let k = 0; k < 40; k++) {
      if (player.world.place === "quest") {
        player.log(`departed (${stars} up, ${along} right), area ${player.world.hunter!.area}`);
        await player.wait(3);
        return;
      }
      await player.wait(0.5);
    }
    player.log(`didn't depart (${stars} up, ${along} right)`);
  }
  throw new Error("couldn't leave for a quest in four tries");
}
