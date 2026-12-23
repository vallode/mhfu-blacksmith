import type { Player } from "../player.js";
import type { Bot } from "../types.js";
import { depart, Fight, nearest, settle, Tour } from "./common.js";

const HEALTH = 0x2e4;

async function setHealth(player: Player, to: number): Promise<void> {
  const data = Buffer.alloc(2);
  data.writeInt16LE(to);
  await player.poke(player.world.hunter!.address + HEALTH, data);
}

/**
 * Gets knocked out: stands by a monster with next to no health, three times,
 * so the quest fails, then sees the result through and takes another.
 */
export const carter: Bot = {
  name: "carter",
  about: "faints three times a quest, gets back to the village, and goes again",
  async play(player) {
    const fight = new Fight();
    let tour = new Tour();
    let faints = 0;
    let quests = 0;
    // Areas crossed after a large monster: one that can't be reached is given up.
    let hops = 0;
    // Kinds that stood by a hunter and did nothing: grazers, mostly.
    const harmless = new Set<number>();
    for (;;) {
      if (await depart(player)) {
        tour = new Tour();
        faints = 0;
        hops = 0;
        player.log(`quest ${++quests}`);
      }
      if ((await settle(player)).place !== "quest") {
        player.log(`back in the village after ${faints} faints`);
        continue;
      }
      if (faints >= 3) {
        // The failed quest's screens.
        await player.press("cross", 1);
        continue;
      }
      // A large monster hits hardest and soonest: go where one is.
      const { hunter, monsters } = player.world;
      const large = monsters.find((m) => m.maxHealth > 500 && m.health > 0);
      // A large one here is stayed by even while it flies: it comes down.
      const at =
        large?.area === hunter!.area
          ? large
          : nearest({ ...player.world, monsters: monsters.filter((m) => !harmless.has(m.kind)) });
      if (large && large.area !== hunter!.area && hops < 8) {
        hops++;
        await tour.next(player, large.area);
      } else if (!at) {
        hops = 0;
        await tour.next(player);
        // Nothing but grazers on this map: give them another go.
        if (monsters.every((m) => m.health <= 0 || harmless.has(m.kind))) harmless.clear();
      } else {
        // Straight to it, then stand and take it, after a swing to annoy it.
        if (player.distance(at) > (at.maxHealth > 500 ? 600 : 250)) {
          const y = Math.abs(at.y - hunter!.y) < 800 ? at.y : hunter!.y;
          await player.teleport({ x: at.x + 150, y: y + 20, z: at.z });
          await player.wait(0.3);
        }
        if (player.chance(0.1)) await fight.step(player, at);
        if (await takeHit(player, at.kind)) {
          faints++;
          hops = 0;
          player.log(`faint ${faints}, to em${at.kind}`);
        } else {
          const me = player.world.hunter;
          player.log(`em${at.kind} left the hunter be (health ${me?.health}, area ${me?.area})`);
          // A large one is worth another go.
          if (at.maxHealth <= 500) harmless.add(at.kind);
        }
      }
    }
  },
};

/** Stays by a kind of monster at 1 health; true if that knocked the hunter out. */
async function takeHit(player: Player, kind: number): Promise<boolean> {
  for (let k = 0; k < 30; k++) {
    const { hunter, place } = player.world;
    if (place !== "quest" || !hunter) break;
    if (hunter.health <= 0) {
      // The cart ride: until the hunter is up again, or the quest is gone.
      for (let w = 0; w < 60; w++) {
        await player.wait(0.5);
        if (player.world.place !== "quest" || (player.world.hunter?.health ?? 0) > 0) break;
      }
      return true;
    }
    // Health comes back by itself.
    if (hunter.health > 1) await setHealth(player, 1);
    const at = player.world.monsters.find(
      (m) => m.kind === kind && m.area === hunter.area && m.health > 0,
    );
    if (!at) break;
    if (player.distance(at) > 250) await player.toward(at, { seconds: 0.3 });
    else await player.wait(0.3);
  }
  return false;
}
