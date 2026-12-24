import assert from "node:assert/strict";
import { test } from "node:test";
import { outdoors, settle } from "../scripts/hunt/bots/common.js";
import { frozen } from "../scripts/hunt/checks/frozen.js";
import type { Player } from "../scripts/hunt/player.js";
import type { Unit, World } from "../scripts/hunt/world.js";

const HOUSE = 66;
const VILLAGE = 139;

/** A player whose game is `answer`, called with each button; the frozen check looks as it plays. */
function playing(place: World["place"], area: number, answer: (button: string, p: Fake) => void) {
  const player = new Fake(place, area, answer);
  return { fake: player, player: player as unknown as Player };
}

class Fake {
  world: World;
  private movedAt = -10;
  private readonly check = frozen();

  constructor(
    place: World["place"],
    area: number,
    private readonly answer: (button: string, p: Fake) => void,
  ) {
    const hunter = { address: 1, area, health: 100, maxHealth: 100, x: 0, y: 0, z: 0 } as Unit;
    this.world = { time: 0, frames: 0, place, hunter, monsters: [], pouch: [] };
  }

  get still(): number {
    return this.world.time - this.movedAt;
  }

  log(): void {}

  move(to: Partial<Unit>): void {
    this.world = { ...this.world, hunter: { ...this.world.hunter!, ...to } };
    this.movedAt = this.world.time;
  }

  go(place: World["place"]): void {
    this.world = { ...this.world, place };
  }

  async wait(seconds: number): Promise<World> {
    for (let left = seconds; left > 1e-6; left -= 0.1) {
      const { time, frames } = this.world;
      this.world = { ...this.world, time: time + 0.1, frames: frames + 3 };
      const what = this.check.look(this.world);
      if (what) throw new Error(what);
    }
    return this.world;
  }

  press(button: string, after = 0.4): Promise<World> {
    this.answer(button, this);
    return this.wait(after);
  }

  async teleport({ x, y, z }: Unit): Promise<void> {
    this.move({ x, y, z });
  }
}

test("settle closes the supply box, whose emptied slot answers nothing but circle", async () => {
  let open = true;
  const { player } = playing("quest", 89, (button, p) => {
    if (button === "circle") open = !open;
    if (!open) p.move({ x: p.world.hunter!.x + 1 });
  });
  assert.equal((await settle(player)).place, "quest");
  assert.equal(open, false);
});

const ROWS = ["Take reward", "Send to Item Box", "Send All to Item Box", "End"];
for (const [row, name] of ROWS.entries()) {
  for (const inside of [true, false]) {
    if (inside && name === "Send All to Item Box") continue;
    test(`settle ends the rewards from ${name}, ${inside ? "in it" : "on the menu"}`, async () => {
      let at = row;
      let within = inside;
      const { player } = playing("quest", 1, (button, p) => {
        if (within) {
          // An emptied slot, or No: confirm on End's question only goes back.
          if (button === "circle" || (button === "cross" && ROWS[at] === "End")) within = false;
        } else if (button === "up") at = (at + 3) % 4;
        else if (button === "cross") {
          if (ROWS[at] === "Send All to Item Box") p.go("town");
          else within = true;
        }
      });
      assert.equal((await settle(player)).place, "town");
    });
  }
}

test("a quest's screen that no longer answers is still found frozen", async () => {
  const { player, fake } = playing("quest", 89, () => {});
  await assert.rejects(settle(player), /nothing in the quest has moved for 90 seconds/);
  assert.ok(fake.world.time < 91);
});

test("a quest where units move is left alone", async () => {
  const pressed: string[] = [];
  const { player, fake } = playing("quest", 1, (button) => void pressed.push(button));
  fake.move({ x: 1 });
  await settle(player);
  assert.deepEqual(pressed, []);
});

test("outdoors leaves the House by its door, even from the void", async () => {
  const { player, fake } = playing("town", HOUSE, (button, p) => {
    const { x, z } = p.world.hunter!;
    if (button === "square" && x === 2300 && z === 1200) p.move({ area: VILLAGE });
  });
  fake.move({ x: 10540, z: 8577 });
  await outdoors(player);
  assert.equal(fake.world.hunter!.area, VILLAGE);
});

test("outdoors does nothing in the village, and gives up on a door that stays shut", async () => {
  const pressed: string[] = [];
  const village = playing("town", VILLAGE, (button) => void pressed.push(button));
  await outdoors(village.player);
  assert.equal(pressed.length, 0);
  const shut = playing("town", HOUSE, (button) => void pressed.push(button));
  await outdoors(shut.player);
  assert.deepEqual(pressed, ["square", "square", "square"]);
});
