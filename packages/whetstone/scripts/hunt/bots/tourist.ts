import type { Bot } from "../types.js";
import { depart, Fight, settle, Tour } from "./common.js";

/** Sees every area of each quest's map, staying a little in each. */
export const tourist: Bot = {
  name: "tourist",
  about: "goes round every area of a quest's map, again and again, without a pact",
  async play(player) {
    const fight = new Fight();
    let tour = new Tour();
    for (;;) {
      if (await depart(player)) tour = new Tour();
      if ((await settle(player)).place !== "quest") continue;
      await fight.for(player, 3 + 7 * player.random());
      await tour.next(player);
    }
  },
};
