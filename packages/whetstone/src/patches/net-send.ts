/**
 * Lost relay (with `online.play`): the game no longer stands still
 * when a packet can't be sent, as with PPSSPP's packet relay gone and its login
 * not. See `blob/net-send.c`, which gives the send a limit, and
 * docs/online-play.md.
 *
 * The game sends its datagrams in one routine (EU 0x088AAFA4), for a party's
 * packets (0x088A79E4) and the hall's (0x088ADC58). Hook 8 takes its call of
 * `sceNetAdhocPdpSend`.
 */
import { decodeObjects } from "../blob/link.js";
import { NET_SEND_OBJECTS } from "../blob/net-send-object.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { findImports, SYSTEM_TIME_LOW_NID } from "./code-loader.js";
import type { LoaderCall } from "./game-hooks.js";
import { codeSegment, findUnique, jumpTarget, maskCall } from "./mips.js";

const TITLE = "Lost relay";

/** The send, to its delay slot: `li $t1, 0` (no timeout), the call, `li $t2, 0` (wait). */
export const SEND_CODE = [
  0x02602021, 0x02403021, 0x02203821, 0x27a50028, 0x02004021, 0x00004821, 0x0c000000, 0x00005021,
] as const;
export const SEND_CALL = 6 * 4;

/** The game's call of the send, or why it isn't known. */
export function findNetSend(eboot: Buffer): LoaderCall | string {
  const code = codeSegment(eboot);
  const send = code && findUnique(eboot, code, [SEND_CODE], maskCall)[0];
  if (send == null) return "the EBOOT's code for sending a packet doesn't match";
  const call = send + SEND_CALL;
  const word = eboot.readUInt32LE(call - code!.vaddr + code!.offset);
  return { call, target: jumpTarget(word, call) };
}

const REPORT: Report = {
  title: TITLE,
  notes: ["Online, the game plays on when PPSSPP loses its packet relay."],
  lines: [],
  summary: TITLE,
};

export const netSend: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["online.play"],
  prepare: ({ game }) => {
    const send = findNetSend(game.eboot);
    if (typeof send === "string") return send;
    const time = findImports(game.eboot, codeSegment(game.eboot)!).get(SYSTEM_TIME_LOW_NID);
    if (time === undefined) return "this EBOOT doesn't import sceKernelGetSystemTimeLow";
    return {
      objects: decodeObjects(NET_SEND_OBJECTS),
      externs: { rf_net_send_call: send.target, sceKernelGetSystemTimeLow: time },
      calls: [send],
      report: REPORT,
    };
  },
};
