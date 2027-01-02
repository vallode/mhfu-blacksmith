/**
 * Online play (`online.play`): the disc keeps the game's network, and plays
 * only with other Whetstone discs, on Whetstone's ad hoc server or a local ad
 * hoc server in the Online Gathering Hall (`docs/online-play.md`). Every disc,
 * EU, US, JP and FUC, plays with every other.
 *
 * - The net code's `begin(1, product)` gets `WHETSTONE_PRODUCT` in place of
 *   the disc's own product code (ULES01213, ULUS10391 or ULJM05500), from
 *   the Online Gathering Hall's call (`hall-marks.ts`) and the village
 *   ghosts' (`village-ghosts.ts`), so an ad hoc server keeps Whetstone discs
 *   together and apart from the game's own, whatever their region. The
 *   blob's copy is `blob/beacon.h`'s RF_ONLINE_PRODUCT.
 * - Village ghosts scan first and go on only where the scan lists Whetstone's
 *   beacon group, which only `apps/adhoc-server` lists; on a local server the
 *   Online row says LAN. The Online Gathering Hall goes on with the beacon, or
 *   without it when PPSSPP's effective ad hoc server is a local address.
 *
 * Online is kept only when both go in with the START menu entry (the row
 * that turns ghosts on); otherwise the disc is offline, as every other is.
 */
import { linkPart, prepareFeature, type LoaderPlan } from "../loader-plan.js";
import type { LoaderPart } from "../mods.js";
import { notApplied, type Report } from "../report.js";
import { hallMarks } from "./hall-marks.js";
import { villageGhosts } from "./village-ghosts.js";

/**
 * "WHST" and a version. The server keeps each version a game of its own unless
 * its `CROSSLINKS` (`apps/adhoc-server/src/protocol.ts`) joins them: version 2
 * plays with version 1.
 */
export const WHETSTONE_PRODUCT = "WHST00002";

export function onlineReport(): Report {
  return {
    title: "Online play",
    notes: [
      `The network is kept, as ${WHETSTONE_PRODUCT}: Online in the START menu's Whetstone window works on Whetstone's ad hoc server (adhoc.vallode.com), and the Online Gathering Hall works there or on a local ad hoc server, with other Whetstone discs.`,
    ],
    lines: [],
    summary: "Online play: Whetstone's server or LAN",
  };
}

/**
 * Online play (`src/patches/online.ts`), on every disc: both parts or
 * neither, and only with the START menu entry (`optional`), whose row turns
 * the village's on.
 */
export function prepareOnlinePlay(plan: LoaderPlan) {
  if (!plan.context.settings["online.play"]) return;
  const both = [villageGhosts, hallMarks].map((f) => [f, prepareFeature(plan, f)] as const);
  const failed = both.find(([, part]) => typeof part === "string");
  if (failed) {
    plan.reports.push(notApplied("Online play", `${failed[0].title}: ${failed[1]}`));
    return;
  }
  for (const [f, part] of both) {
    plan.onlineParts.set(f, linkPart(plan, f, part as LoaderPart, plan.optional));
  }
}
