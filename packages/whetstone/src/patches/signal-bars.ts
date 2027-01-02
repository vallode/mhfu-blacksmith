/**
 * Signal bars (`online.signal`, with `online.play`): in an online quest, each
 * hunter's connection as three bars in place of the weapon icon on their name
 * plate: the whole way to them, and the local hunter's own to Whetstone's server, timed by each disc itself against the ad hoc server
 * (`apps/adhoc-server/src/signal.ts`). See `blob/signal-bars.c`.
 *
 * The bars are drawn from the plate's weapon icon call (EU 0x08841C30), which
 * Hunter marks takes too (hunter-marks.ts, which finds it): the call is
 * shared, and both know it by its site; the plate's hunter comes from its
 * colour in `$s0` (`blob/who.h`).
 */
import { decodeObjects } from "../blob/link.js";
import { SIGNAL_BARS_OBJECTS } from "../blob/signal-bars-object.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { findImports, SYSTEM_TIME_LOW_NID } from "./code-loader.js";
import { findTextExterns } from "./hud-text.js";
import { findWho } from "./hunter-marks.js";
import { findGhostNet, netExterns, netShareObjects } from "./village-ghosts.js";

const TITLE = "Signal bars";

const report = (applied: boolean, on: boolean): Report => ({
  title: TITLE,
  notes: applied
    ? [
        "In an online quest, how well you connect to each hunter shows as three bars in place of the weapon icon on their name plate: green good, yellow far apart, red very far or unsteady.",
        `It starts ${on ? "on" : "off"}; START → Whetstone → Signal bars switches it.`,
      ]
    : ["Not on this disc: the code loader isn't on it."],
  lines: [],
  summary: applied ? `${TITLE}: ${on ? "on" : "off"} (switch it in game)` : `${TITLE}: not applied`,
});

export const signalBars: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["online.signal"] && settings["online.play"],
  inGame: true,
  prepare: ({ game, settings, sites }) => {
    if (!settings["online.play"]) return "Online is off";
    if (typeof sites === "string") return sites;
    const who = findWho(game);
    if (typeof who === "string") return who;
    const text = findTextExterns(game.eboot, sites);
    if (typeof text === "string") return text;
    const net = findGhostNet(game);
    if (typeof net === "string") return net;
    const time = findImports(game.eboot, sites.segment).get(SYSTEM_TIME_LOW_NID);
    if (time === undefined) return "this EBOOT doesn't import sceKernelGetSystemTimeLow";
    return {
      objects: [...decodeObjects(SIGNAL_BARS_OBJECTS), ...netShareObjects()],
      externs: {
        rf_fill: text.rf_fill!,
        rf_signal_mode: Number(settings["online.signal"]) + 1,
        sceKernelGetSystemTimeLow: time,
        ...netExterns(net),
        ...who.externs,
      },
      calls: [
        {
          call: who.plate.call,
          target: who.plate.sprite,
          site: "rf_signal_site",
          siteWhenShared: true,
        },
      ],
      finish: (applied) => report(applied, settings["online.signal"]),
    };
  },
};
