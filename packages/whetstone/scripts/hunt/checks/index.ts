import type { Check } from "../types.js";
import { drawing } from "./drawing.js";
import { frozen } from "./frozen.js";
import { memory } from "./memory.js";
import { monsters } from "./monsters.js";
import { ranges } from "./ranges.js";

/** Every check, made anew for one hunt. */
export const makeChecks = (): Check[] => [frozen(), ranges(), monsters(), memory(), drawing()];
