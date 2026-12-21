/**
 * The Hunter's Pact vote on an online quest (`pact.enabled` with
 * `online.play`): the hunters on the quest are offered the same pacts and
 * vote on them through Whetstone's server (`apps/adhoc-server/src/pacts.ts`),
 * and the host's decision holds for all of them. See `blob/pact-vote.c` and
 * `docs/pact-online.md`. Without it (or where the village ghosts'
 * net code isn't found) an online quest has no pacts, as before.
 */
import { decodeObjects } from "../blob/link.js";
import { PACT_VOTE_OBJECTS } from "../blob/pact-vote-object.js";
import type { LoaderFeature } from "../mods.js";
import { findGhostNet, netExterns, netShareObjects } from "./village-ghosts.js";

const TITLE = "Hunter's Pact votes";

export const pactVote: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["pact.enabled"] && settings["online.play"],
  prepare: ({ game }) => {
    const net = findGhostNet(game);
    if (typeof net === "string") return net;
    return {
      objects: [...decodeObjects(PACT_VOTE_OBJECTS), ...netShareObjects()],
      externs: netExterns(net),
      finish: (applied) => ({
        title: TITLE,
        notes: [
          applied
            ? "On an online quest, the hunters on it vote on one set of pacts, and the host decides."
            : "Not on this disc: the code loader isn't on it; online quests have no pacts.",
        ],
        lines: [],
        summary: applied ? TITLE : `${TITLE}: not applied`,
      }),
    };
  },
};
