import type { Bot } from "../types.js";
import type { World } from "../world.js";
import { exits, leave } from "../exits.js";
import { takeQuest } from "../quest.js";

/** Runs at the nearest monster in the area and swings at it. */
export const fighter: Bot = {
  name: "fighter",
  about: "takes a random quest without a pact and attacks whatever is in the area",
  async play(player) {
    await takeQuest(player);
    // The pact window's last row: hunt without a pact.
    await player.press("down");
    await player.press("cross", 1);
    for (;;) {
      const nearest = near(player.world);
      if (!nearest) {
        const ways = await exits(player);
        if (ways.length) await leave(player, player.pick(ways));
        else await player.wait(1);
      } else if (player.distance(nearest) > 230) await player.toward(nearest);
      else await player.press(player.pick(["triangle", "triangle", "circle", "cross"]), 0.2);
    }
  },
};

function near({ hunter, monsters }: World) {
  if (!hunter) return null;
  const here = monsters.filter((m) => m.area === hunter.area && m.health > 0);
  const far = (m: { x: number; z: number }) => Math.hypot(m.x - hunter.x, m.z - hunter.z);
  return here.sort((a, b) => far(a) - far(b))[0] ?? null;
}
