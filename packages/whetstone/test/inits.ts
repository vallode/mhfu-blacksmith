import { readFileSync } from "node:fs";

/** The inits `rf_init` calls, in order: `blob/inits.h`'s lines, as `rf_<name>_init`. */
export function readInits(): string[] {
  const text = readFileSync(new URL("../blob/inits.h", import.meta.url), "utf8");
  return [...text.matchAll(/^INIT\((\w+)\)$/gm)].map(([, name]) => `rf_${name}_init`);
}
