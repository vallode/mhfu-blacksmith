/**
 * The ways a shortcut could look (`options.json`), each as what differs from
 * the one in Whetstone (`SHORTCUTS`), in 8's end and 9's. The viewer adds to
 * them; none is in the game until it's written into `SHORTCUTS`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { Mouth } from "../../src/patches/stage-mouth.js";
import { SHORTCUTS, type Shortcut } from "../../src/patches/shortcuts.js";

const FILE = new URL("options.json", import.meta.url);

export interface Option {
  id: string;
  name: string;
  about: string;
  ends: [Partial<Mouth>, Partial<Mouth>];
}

/** The one in Whetstone, then the others. */
export function readOptions(): Option[] {
  const now: Option = {
    id: "now",
    name: "Sunken rocks",
    about: "The one built now",
    ends: [{}, {}],
  };
  return [now, ...(JSON.parse(readFileSync(FILE, "utf8")) as Option[])];
}

/** Adds an option, or replaces the one with its id. */
export function saveOption(option: Option): void {
  if (!/^[a-z0-9-]{1,40}$/.test(option.id) || option.id === "now") throw new Error("a bad id");
  const others = readOptions().slice(1);
  const place = others.findIndex((o) => o.id === option.id);
  others.splice(place < 0 ? others.length : place, 1, option);
  writeFileSync(FILE, `${JSON.stringify(others, null, 2)}\n`);
}

export function shortcutOf(option: Option): Shortcut {
  const shortcut = SHORTCUTS[0]!;
  const end = (k: 0 | 1) => {
    const own = shortcut.ends[k];
    return { ...own, mouth: { ...own.mouth, ...option.ends[k] } };
  };
  return { ...shortcut, ends: [end(0), end(1)] };
}
