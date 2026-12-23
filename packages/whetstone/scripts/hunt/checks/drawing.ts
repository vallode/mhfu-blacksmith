import type { Check } from "../types.js";

/**
 * The game handing the graphics chip addresses outside memory: a model or
 * display list read from the wrong place. PPSSPP skips them and says so, even
 * drawing nothing; a PSP may stop. It's how the Added monster's freeze began.
 */
export function drawing(): Check {
  return {
    name: "drawing",
    look: ({ badDrawing }) =>
      badDrawing ? `the graphics chip was given a bad address: ${badDrawing}` : null,
  };
}
