/** What `blob/hall-group.h` reads, for a feature that asks who else is in the hall. */
import { findImports } from "./code-loader.js";
import { findSessionMembers } from "./hall-equipment.js";
import { PEER_LIST_NID } from "./hall-marks.js";
import { codeSegment } from "./mips.js";

/** Its externs on this disc, or why not. */
export function findHallGroup(eboot: Buffer): Record<string, number> | string {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const peerList = findImports(eboot, segment).get(PEER_LIST_NID);
  if (peerList === undefined) return "this EBOOT's peer list doesn't match";
  const members = findSessionMembers(eboot);
  if (typeof members === "string") return members;
  return { rf_group_peer_list: peerList, rf_group_session: members.session };
}
