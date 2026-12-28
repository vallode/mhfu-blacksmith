/**
 * Away hunters (`online.away`, with `online.play`): a hunter whose player has
 * pressed nothing for 3 minutes has their name at half brightness with small
 * z's after it, on their name tag in Pokke Village and the Online Gathering
 * Hall. See `blob/away.c`.
 *
 * The tag loop's second print, the name in its colour, is taken by hook 8
 * (EU 0x088359B8, JP and FUC 0x088359E0). The village ghosts take the same
 * call, known to them by its target (village-ghosts.ts, which finds it).
 */
import { decodeObjects } from "../blob/link.js";
import { AWAY_OBJECTS } from "../blob/away-object.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { findTextDraw, findTextExterns } from "./hud-text.js";
import { findWho } from "./hunter-marks.js";
import { findGhostNet, findTagName, netExterns, netShareObjects } from "./village-ghosts.js";

const TITLE = "Away hunters";

const report = (applied: boolean): Report => ({
  title: TITLE,
  notes: [
    applied
      ? "Online in Pokke Village and the Gathering Hall, a hunter whose player has pressed nothing for 3 minutes shows a dimmed name with small z's after it."
      : "Not on this disc: the code loader isn't on it.",
  ],
  lines: [],
  summary: applied ? TITLE : `${TITLE}: not applied`,
});

export const awayHunters: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["online.away"] && settings["online.play"],
  prepare: ({ game, sites }) => {
    if (typeof sites === "string") return sites;
    const tag = findTagName(game);
    if (typeof tag === "string") return tag;
    const who = findWho(game);
    if (typeof who === "string") return who;
    const text = findTextExterns(game.eboot, sites);
    if (typeof text === "string") return text;
    const draw = findTextDraw(game.eboot, sites.segment);
    if (typeof draw === "string") return draw;
    const net = findGhostNet(game);
    if (typeof net === "string") return net;
    return {
      objects: [...decodeObjects(AWAY_OBJECTS), ...netShareObjects()],
      externs: { rf_fill: text.rf_fill!, rf_text_draw: draw, ...netExterns(net), ...who.externs },
      calls: [{ ...tag, site: "rf_away_site" }],
      finish: report,
    };
  },
};
