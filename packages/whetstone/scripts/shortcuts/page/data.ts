/** What the viewer's page is given. */
import type { End } from "../../../src/patches/shortcut-ends.js";
import type { Option } from "../options.js";

export interface PageData {
  /** From the server, which can save options and take pictures in the game. */
  served: boolean;
  ends: readonly [End, End];
  options: Option[];
  /** Area 8 and 9 by day, then by night: gzip, base64. */
  packs: string[];
}
