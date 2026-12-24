import type { Player } from "../player.js";
import type { Button } from "../psp.js";
import type { Bot } from "../types.js";
import { depart, Fight, outdoors, settle, Tour, unstick } from "./common.js";

const MENU: Button[] = [
  "up",
  "down",
  "down",
  "down",
  "left",
  "right",
  "cross",
  "cross",
  "circle",
  "ltrigger",
  "rtrigger",
];

/** Village places with people about, walked to from the Chief. */
const PEOPLE = [
  { x: 10394, z: 8577 },
  { x: 10960, z: 9208 },
  { x: 11500, z: 9614 },
  { x: 11600, z: 9240 },
  { x: 8880, z: 9080 },
  { x: 10120, z: 11450 },
];

/** Opens START and moves about in it, then backs out. */
async function startMenu(player: Player): Promise<void> {
  player.log(`START menu (${player.world.place})`);
  await player.press("start", 0.8);
  const presses = 3 + player.int(20);
  const done: Button[] = [];
  for (let k = 0; k < presses; k++) {
    const button = player.pick(MENU);
    done.push(button);
    await player.press(button, 0.2 + 0.5 * player.random());
    // START pressed again closes it, and reopens it on another row.
    if (player.chance(0.05)) await player.press("start", 0.6);
    if (!player.world.hunter) break;
  }
  player.log(`  pressed ${done.join(" ")}`);
  await unstick(player);
}

/** One thing a hunter does with the buttons outside menus. */
async function fiddle(player: Player): Promise<void> {
  const what = player.pick(["use", "scroll", "select", "sheathe", "crouch", "camera"] as const);
  player.log(what);
  if (what === "use") await player.press("square", 2);
  else if (what === "scroll") {
    // L held: square and circle change the item.
    await player.hold(0.3, ["ltrigger"]);
    for (let k = 1 + player.int(8); k > 0; k--) {
      await player.hold(0.1, ["ltrigger", player.pick(["square", "circle"] as const)]);
      await player.hold(0.2, ["ltrigger"]);
    }
    if (player.chance(0.5)) await player.press("square", 2);
    else await player.wait(0.5);
  } else if (what === "select") {
    await player.press("select", 1);
    if (player.chance(0.5)) await player.press("select", 1);
  } else if (what === "sheathe") {
    await player.press("triangle", 1);
    await player.press("square", 1);
  } else if (what === "crouch") {
    await player.press("cross", 1);
    await player.press("cross", 1);
  } else await player.press(player.pick(["ltrigger", "left", "right", "up", "down"] as const), 0.5);
}

/** In the village: walks to someone, talks, and looks in the menu. */
async function villageRound(player: Player): Promise<void> {
  await outdoors(player);
  const to = player.pick(PEOPLE);
  for (let k = 0; k < 24 && player.world.place === "town" && player.distance(to) > 150; k++) {
    await player.toward(to, { seconds: 0.3, buttons: ["rtrigger"] });
  }
  if (player.chance(0.6)) {
    player.log("talking");
    for (let k = 1 + player.int(5); k > 0; k--) {
      await player.press(player.pick(["cross", "cross", "cross", "down"] as const), 0.8);
    }
    for (let k = 0; k < 5; k++) await player.press("circle", 0.5);
  }
  if (player.chance(0.6)) await startMenu(player);
  if (player.chance(0.3)) await fiddle(player);
}

/** Presses the menus and item buttons at bad moments, in quests and in the village. */
export const menus: Bot = {
  name: "menus",
  about: "opens menus and uses items mid-fight, mid-tour and in the village",
  async play(player) {
    const fight = new Fight();
    let tour = new Tour();
    for (;;) {
      if ((await settle(player)).place === "town") {
        for (let k = 1 + player.int(2); k > 0; k--) await villageRound(player);
      }
      if (await depart(player)) tour = new Tour();
      if ((await settle(player)).place !== "quest") continue;
      await fight.for(player, 1 + 5 * player.random());
      const what = player.int(10);
      if (what < 4) await startMenu(player);
      else if (what < 8) await fiddle(player);
      else await tour.next(player);
    }
  },
};
