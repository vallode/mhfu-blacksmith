import type { Player } from "../player.js";
import type { Bot } from "../types.js";
import { depart, Fight, paused, settle, Tour, type Pacts } from "./common.js";

const CARDS = 3;

/**
 * Takes one to three cards at random and seals them. The cursor starts on the
 * first card; left and right go round the cards, down to the seal strip.
 */
const takeCards: Pacts = async (player: Player) => {
  let cursor = 0;
  const go = async (card: number) => {
    const right = (card - cursor + CARDS) % CARDS;
    const left = CARDS - right;
    const back = right !== 0 && (player.chance(0.5) ? right > left : false);
    for (let k = 0; k < (back ? left : right); k++) {
      await player.press(back ? "left" : "right", 0.3);
    }
    cursor = card;
  };
  const cards = [0, 1, 2];
  for (let k = cards.length - 1; k > 0; k--) {
    const other = player.int(k + 1);
    [cards[k], cards[other]] = [cards[other]!, cards[k]!];
  }
  const taken = cards.slice(0, 1 + player.int(CARDS));
  player.log(`pact window: taking cards ${taken.map((c) => c + 1).join(", ")}`);
  for (const card of taken) {
    await go(card);
    // What a player fiddles with: a redraw or another reward (where the perks
    // are owned), a look at the strip and back, a card taken and put back.
    if (player.chance(0.2)) await player.press(player.pick(["square", "rtrigger"]), 0.3);
    if (player.chance(0.15)) {
      await player.press(player.pick(["up", "down"]), 0.3);
      await player.press(player.pick(["up", "down"]), 0.3);
    }
    await player.press("cross", 0.4);
    if (player.chance(0.15)) {
      await player.press("cross", 0.4);
      await player.press("cross", 0.4);
    }
  }
  await player.press("down", 0.4);
  await player.press("cross", 0.5);
  // The sealing plays out, then the game goes on.
  for (let k = 0; k < 20 && (await paused(player)); k++) await player.wait(0.5);
  player.log((await paused(player)) ? "pact window still holds the game" : "pacts sealed");
};

/** Hunts under pacts: seals some, then fights and tours until the quest ends. */
export const pactTaker: Bot = {
  name: "pactTaker",
  about: "seals one to three random pacts on random quests, then fights and tours",
  async play(player) {
    const fight = new Fight();
    let tour = new Tour();
    for (;;) {
      if (await depart(player, takeCards)) tour = new Tour();
      if ((await settle(player)).place !== "quest") continue;
      await fight.for(player, 5 + 15 * player.random());
      await tour.hunt(player);
    }
  },
};
