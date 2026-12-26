/**
 * How a scene is reached, as a line of text: `tp:10270,-200,11420 square:4`.
 *
 *   cross            presses it, then waits half a second; `cross:2` waits two
 *   down*3           three presses
 *   ltrigger+cross   held together
 *   wait:2           lets the game run
 *   hold:rtrigger:2  held for two seconds
 *   walk:0,1:0.5     the stick (x, y; y 1 is away from the camera) for that long
 *   tp:x,y,z         puts the hunter there; a fourth number is the way to face, in degrees
 *   save:3712=02     bytes in Whetstone's own part of the save (rf_save_data, blob/rf.h);
 *                    before 0, in the parts before it (rf_save_more is at -8432)
 *   hunter:982=1815  bytes in the hunter's own object, two hex digits each (blob/game.h)
 *   area:111         out of the quest's area by its exit to that one
 *   monster:300      beside the nearest large monster there, that far off, facing it
 *   strike           attacks the nearest large monster until it loses health
 *   weaken           leaves every monster one point of health
 *   until:quest      waits for the hunter to stand in `town` or a `quest`
 */
import { AT } from "../layout.js";
import type { Player } from "../player.js";
import { exits, leave } from "../exits.js";
import type { Button } from "../psp.js";
import type { Unit } from "../world.js";

const BUTTONS = new Set<string>([
  "cross",
  "circle",
  "triangle",
  "square",
  "up",
  "down",
  "left",
  "right",
  "start",
  "select",
  "ltrigger",
  "rtrigger",
]);
/** rf_save_data in the game's memory (EU): RF_SAVE_DATA in blob/rf.h. */
const SAVE_DATA = AT.save + 0x666e0;
const YAW = 0x1f4;
const HEALTH = 0x2e4;
/** A large monster has at least this much health at most. */
const LARGE = 300;

export type Step =
  | { do: "press"; buttons: Button[]; times: number; after: number }
  | { do: "hold"; buttons: Button[]; stick: [number, number]; seconds: number }
  | { do: "tp"; x: number; y: number; z: number; degrees: number | null }
  | { do: "save"; at: number; data: Buffer }
  | { do: "hunter"; at: number; data: Buffer }
  | { do: "area"; to: number }
  | { do: "monster"; away: number }
  | { do: "strike" }
  | { do: "weaken" }
  | { do: "until"; place: "town" | "quest" };

function buttonsOf(text: string): Button[] | null {
  const names = text.split("+");
  return names.every((n) => BUTTONS.has(n)) ? (names as Button[]) : null;
}

export function parseSteps(text: string): Step[] {
  return text.split(/\s+/).filter(Boolean).map(parseStep);
}

function parseStep(word: string): Step {
  const bad = () => new Error(`"${word}" isn't a step (scripts/hunt/tour/steps.ts lists them).`);
  const numbers = (list: string | undefined, ...counts: number[]) => {
    const values = (list ?? "").split(",").map((v) => (v.trim() ? Number(v) : NaN));
    if (!counts.includes(values.length) || !values.every(Number.isFinite)) throw bad();
    return values;
  };
  const [name, ...rest] = word.split(":");
  if (rest.length > 2) throw bad();
  const [first, second] = rest;
  const none: [number, number] = [0, 0];
  switch (name) {
    case "wait":
      return { do: "hold", buttons: [], stick: none, seconds: numbers(first, 1)[0]! };
    case "hold": {
      const buttons = buttonsOf(first ?? "");
      if (!buttons) throw bad();
      return { do: "hold", buttons, stick: none, seconds: numbers(second, 1)[0]! };
    }
    case "walk": {
      const [x, y] = numbers(first, 2);
      return { do: "hold", buttons: [], stick: [x!, y!], seconds: numbers(second, 1)[0]! };
    }
    case "tp": {
      const [x, y, z, degrees] = numbers(first, 3, 4);
      return { do: "tp", x: x!, y: y!, z: z!, degrees: degrees ?? null };
    }
    case "save":
    case "hunter": {
      const [, at, hex] = /^(-?\d+)=((?:[0-9a-f]{2})+)$/i.exec(first ?? "") ?? [];
      if (!hex) throw bad();
      return { do: name, at: Number(at), data: Buffer.from(hex, "hex") };
    }
    case "area":
      return { do: "area", to: numbers(first, 1)[0]! };
    case "monster":
      return { do: "monster", away: numbers(first, 1)[0]! };
    case "strike":
    case "weaken":
      if (first !== undefined) throw bad();
      return { do: name };
    case "until":
      if (first !== "town" && first !== "quest") throw bad();
      return { do: "until", place: first };
  }
  const [, held, times] = /^([a-z+]+)(?:\*(\d+))?$/.exec(name ?? "") ?? [];
  const buttons = held ? buttonsOf(held) : null;
  if (!buttons || second !== undefined || times === "0") throw bad();
  const after = first === undefined ? 0.5 : numbers(first, 1)[0]!;
  return { do: "press", buttons, times: Number(times ?? 1), after };
}

/** The longest `until` and `strike` go on, in emulated seconds. */
const UNTIL = 30;

async function face(player: Player, degrees: number): Promise<void> {
  const yaw = Buffer.alloc(2);
  yaw.writeUInt16LE(Math.round((degrees / 360) * 0x10000) & 0xffff);
  await player.poke(player.world.hunter!.address + YAW, yaw);
}

/** Puts the hunter `away` in front of the nearest large monster, facing it. */
async function meet(player: Player, away: number): Promise<Unit> {
  const { hunter, monsters } = player.world;
  const near = monsters
    .filter((m) => m.maxHealth >= LARGE && m.health > 0 && m.area === hunter?.area)
    .sort((a, b) => player.distance(a) - player.distance(b))[0];
  if (!near) throw new Error(`no large monster in area ${hunter?.area}`);
  const [x, z] = [Math.sin(near.yaw), Math.cos(near.yaw)];
  await player.teleport({ x: near.x + x * away, y: near.y, z: near.z + z * away });
  await face(player, (near.yaw / Math.PI) * 180 + 180);
  return near;
}

async function takeStep(player: Player, step: Step): Promise<void> {
  switch (step.do) {
    case "press":
      for (let k = 0; k < step.times; k++) {
        await player.hold(0.1, step.buttons);
        await player.wait(step.after);
      }
      return;
    case "hold":
      return void (await player.hold(step.seconds, step.buttons, step.stick));
    case "tp":
      await player.teleport(step);
      if (step.degrees !== null) await face(player, step.degrees);
      return void (await player.wait(0.3));
    case "save":
      return player.poke(SAVE_DATA + step.at, step.data);
    case "hunter": {
      const { hunter } = player.world;
      if (!hunter) throw new Error("no hunter to change");
      return player.poke(hunter.address + step.at, step.data);
    }
    case "area": {
      const exit = (await exits(player)).find((e) => e.to === step.to);
      if (!exit) throw new Error(`no exit to area ${step.to} from ${player.world.hunter?.area}`);
      return void (await leave(player, exit));
    }
    case "monster":
      await meet(player, step.away);
      return void (await player.wait(0.3));
    case "strike": {
      // It walks and turns, on every build at other moments: one swing may miss.
      const end = player.world.time + UNTIL;
      while (player.world.time < end) {
        const { address, health } = await meet(player, 300);
        for (let k = 0; k < 10; k++) {
          await player.hold(0.1, k % 4 ? [] : ["triangle"]);
          const now = player.world.monsters.find((m) => m.address === address);
          if (!now || now.health < health) return;
        }
      }
      throw new Error("never hit the monster");
    }
    case "weaken":
      for (const { address, health } of player.world.monsters) {
        if (health > 1) await player.poke(address + HEALTH, Buffer.from([1, 0]));
      }
      // So the world the next step looks at has it.
      return void (await player.wait(0.1));
    case "until": {
      const end = player.world.time + UNTIL;
      while (player.world.place !== step.place) {
        if (player.world.time > end) throw new Error(`never got to a ${step.place}`);
        await player.wait(0.5);
      }
    }
  }
}

export async function takeSteps(player: Player, steps: Step[]): Promise<void> {
  for (const step of steps) await takeStep(player, step);
}
