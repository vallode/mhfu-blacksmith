/** Plays the tour: a picture and a savestate of every scene, parents first. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Base } from "../hunt.js";
import { SCENES, type Scene } from "./scenes.js";
import { shoot } from "./shoot.js";

export const pictureOf = (dir: string, name: string) => path.join(dir, "scenes", `${name}.png`);
export const stateOf = (dir: string, name: string) => path.join(dir, "scenes", `${name}.ppst`);

/** Whether a scene is asked for: by name, or `smithy-` for the smithy and all under it. */
export const asked = (names: string[], { name }: Scene) =>
  !names.length || names.some((n) => n === name || (n.endsWith("-") && `${name}-`.startsWith(n)));

/** The scenes `names` ask for, with those they go on from. */
export function chosen(names: string[], scenes: Scene[] = SCENES): Scene[] {
  const byName = new Map(scenes.map((s) => [s.name, s]));
  const wanted = new Set<string>();
  for (const name of names.length ? names : [""]) {
    const found = scenes.filter((s) => asked(name ? [name] : [], s));
    if (!found.length) throw new Error(`There's no scene called ${name}; hunt scenes lists them.`);
    for (const one of found) {
      let scene: Scene | undefined = one;
      for (; scene && !wanted.has(scene.name); scene = byName.get(scene.from ?? "")) {
        wanted.add(scene.name);
      }
    }
  }
  return scenes.filter((s) => wanted.has(s.name));
}

/** Every step from the village on: a picture is only good for the ones it was taken with. */
export function route(scene: Scene, scenes: Scene[]): string {
  const from = scenes.find((s) => s.name === scene.from);
  return `${from ? route(from, scenes) : ""}${scene.steps}\n`;
}

export interface TourOptions {
  base: Base;
  dir: string;
  scenes: Scene[];
  jobs: number;
  onScene?: (name: string, error?: Error) => void;
}

/** Gives each scene that couldn't be taken, and why. */
export async function tour(options: TourOptions): Promise<Map<string, Error>> {
  const { base, dir, scenes, jobs } = options;
  mkdirSync(path.join(dir, "scenes"), { recursive: true });
  const failed = new Map<string, Error>();
  const done = new Set<string>();
  const waiting = [...scenes];
  const running = new Set<Promise<void>>();
  const take = async (scene: Scene) => {
    const { name, from, steps } = scene;
    const taken = path.join(dir, "scenes", `${name}.steps`);
    const now = route(scene, scenes);
    const png = pictureOf(dir, name);
    const save = stateOf(dir, name);
    let error: Error | undefined;
    try {
      if (from && failed.has(from)) throw new Error(`${from}, which it goes on from, failed`);
      const kept = existsSync(png) && existsSync(save) && existsSync(taken);
      if (!kept || readFileSync(taken, "utf8") !== now) {
        await shoot({ base, state: from && stateOf(dir, from), steps, png, save });
        writeFileSync(taken, now);
      }
    } catch (thrown) {
      error = thrown as Error;
      failed.set(name, error);
    }
    done.add(name);
    options.onScene?.(name, error);
  };
  while (waiting.length || running.size) {
    const ready = waiting.findIndex(({ from }) => !from || done.has(from));
    if (ready >= 0 && running.size < jobs) {
      const one = take(waiting.splice(ready, 1)[0]!).then(() => void running.delete(one));
      running.add(one);
    } else if (running.size) await Promise.race(running);
    else throw new Error(`${waiting[0]!.name} goes on from a scene that isn't there.`);
  }
  return failed;
}
