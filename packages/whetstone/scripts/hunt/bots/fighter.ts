import type { Bot } from "../types.js";
import { depart, Fight, nearest, settle, Tour } from "./common.js";

/** Runs at the nearest monster and swings at it, going on when an area is clear. */
export const fighter: Bot = {
  name: "fighter",
  about: "takes random quests without a pact and attacks whatever it finds",
  async play(player) {
    const fight = new Fight();
    let tour = new Tour();
    for (;;) {
      if (await depart(player)) tour = new Tour();
      await settle(player);
      if (player.world.place !== "quest") continue;
      const at = nearest(player.world);
      if (at) await fight.step(player, at);
      else {
        await tour.next(player);
        if (!nearest(player.world)) await fight.for(player, 1);
      }
    }
  },
};
