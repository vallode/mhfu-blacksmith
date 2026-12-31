/**
 * Languages (`online.languages`, with `online.play`): each player ticks the
 * languages they speak, and the other hunters online see them as short codes
 * over the name on their name tag and on the list of halls. See
 * `blob/languages.c`; the village's go in `blob/village-ghosts.c`'s packets,
 * and the list of halls is `blob/hall-marks.c`'s.
 *
 * The tag loop's second print, the name in its colour, is taken by hook 8:
 * Away hunters' call (`away.ts`), and the village ghosts'.
 */
import { decodeObjects } from "../blob/link.js";
import { LANGUAGES_OBJECTS } from "../blob/languages-object.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { findTextDraw, findTextExterns } from "./hud-text.js";
import { findWho } from "./hunter-marks.js";
import { findSoundExterns } from "./send-all.js";
import { findGhostNet, findTagName, netExterns, netShareObjects } from "./village-ghosts.js";

const TITLE = "Languages";

const report = (applied: boolean): Report => ({
  title: TITLE,
  notes: applied
    ? [
        "Hunters online show the languages they speak over their name, and the list of halls those spoken in each, the ones you speak too in yellow.",
        "Tick yours in START → Whetstone → Online → Languages, or with □ on the list of halls. Language tags there hides those over names.",
      ]
    : ["Not on this disc: the code loader isn't on it."],
  lines: [],
  summary: applied ? TITLE : `${TITLE}: not applied`,
});

export const languages: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["online.languages"] && settings["online.play"],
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
    const sound = findSoundExterns(game.eboot, sites.segment);
    if (typeof sound === "string") return sound;
    const net = findGhostNet(game);
    if (typeof net === "string") return net;
    return {
      objects: [...decodeObjects(LANGUAGES_OBJECTS), ...netShareObjects()],
      externs: {
        rf_printer: text.rf_printer!,
        rf_print: text.rf_print!,
        rf_window: text.rf_window!,
        rf_fill: text.rf_fill!,
        rf_text_draw: draw,
        ...sound,
        ...netExterns(net),
        ...who.externs,
      },
      calls: [{ ...tag, site: "rf_languages_site", siteWhenShared: true }],
      finish: report,
    };
  },
};
