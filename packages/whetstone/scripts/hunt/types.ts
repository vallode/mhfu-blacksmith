/** What a check, a bot and a finished hunt are. */
import type { Player } from "./player.js";
import type { World } from "./world.js";

/**
 * Looks at the world after every step (a tenth of a second or less) and says
 * what's wrong, if anything. Made anew for each hunt, so it may keep state.
 */
export interface Check {
  name: string;
  /** A sentence on what's wrong, for the report; null when all is well. */
  look(world: World): string | null;
}

export interface Bot {
  name: string;
  /** One line, for `hunt list`. */
  about: string;
  /**
   * Plays until it's done or the hunt's time is up, starting beside the
   * village's gate. Every choice comes from `player.random`, never from the
   * clock or Math.random, so a seed plays the same hunt each time.
   */
  play(player: Player): Promise<void>;
}

/** Something a check found, or the emulator going away. */
export interface Failure {
  /** The check's name, `crash` or `hang`. */
  check: string;
  what: string;
  /** Emulated seconds into the hunt. */
  time: number;
  pc?: number | null;
  ra?: number | null;
  /** Where the hunter was last seen: the town's code and a quest's share their addresses. */
  place?: World["place"];
  /** The function a crash was in, or last called from: the same in every build. */
  where?: string;
}
