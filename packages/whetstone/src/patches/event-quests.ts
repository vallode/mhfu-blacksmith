/**
 * Event quests from the server (`online.eventQuests`, with `online.play`):
 * the quests Whetstone's server hands out (`apps/adhoc-server/src/events.ts`)
 * on the Gathering Hall's Event Quest board, as if downloaded. See
 * `blob/event-quests.c`.
 *
 * What the game does (EU addresses; US the same, JP and FUC 0x2954 on): the
 * save's download slots are read by `load(task, image, noCopy)` (EU
 * 0x088C022C), which the save task calls once (EU 0x088C3028). After the
 * save's own check, it loops over the slots, `image + 0x142300 + n * stride`
 * (EU 0x088C031C): `decrypt(task, buffer, slot)` (EU 0x088C2BE0), then
 * `title(task, buffer, n)` (EU 0x088C03CC) and, unless `noCopy`,
 * `memcpy(slot, buffer, size)`. There are 6 slots of 0x6810 bytes;
 * FUComplete's EBOOT makes it 18 of 0x22B0, in the same room, which the
 * loop's `slti` and `addiu` say. Hook 8 takes the save task's call.
 */
import { decodeObjects } from "../blob/link.js";
import { EVENT_QUESTS_OBJECTS } from "../blob/event-quests-object.js";
import type { GameData } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import {
  codeSegment,
  findUnique,
  functionStart,
  jalsTo,
  jumpTarget,
  masked,
  maskImmediates,
} from "./mips.js";
import { isFuComplete } from "./fucomplete.js";
import { findGhostNet, wordsOf } from "./village-ghosts.js";

const TITLE = "Event quests from the server";

/**
 * FUComplete's slot stub, which its PRELOAD.BIN loads at boot, so it isn't on
 * the disc: the blob checks its words before it changes any (`fuc_board`).
 */
export const FUC_SLOT_STUB = 0x08a35ff0;

/** The slot loop in `load`, from its read of the image (EU 0x088C031C) to the stride's `addiu`. */
export const SLOT_LOOP = [
  0x8ea2094c, 0x3c010014, 0x34212300, 0x00501021, 0x00419021, 0x8e420000, 0x50400013, 0x26730001,
  0x02a02021, 0x02802821, 0x0e230af8, 0x02403021, 0x00408821, 0x1220000b, 0x00000000, 0x02a02021,
  0x02802821, 0x0e2300f3, 0x02603021, 0x16c00005, 0x00000000, 0x02402021, 0x02203021, 0x0e203021,
  0x02802821, 0x26730001, 0x2a620006, 0x1440ffe4, 0x26106810,
] as const;
const TITLE_CALL = 0x44;
const SLOT_COUNT = 0x68;
const SLOT_STRIDE = 0x70;
/** `slti $v0, $s3, n` and `addiu $s0, $s0, stride`, less their immediates. */
const SLTI = 0x2a620000;
const ADDIU = 0x26100000;

export interface DownloadSlots {
  /** The save task's call to `load`, which hook 8 takes. */
  call: number;
  load: number;
  title: number;
  slots: number;
  stride: number;
}

/** `load`, its one call, `title` and the slots' count and size, or why not. */
export function findDownloadSlots(game: GameData): DownloadSlots | string {
  const segment = codeSegment(game.eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [loop] = findUnique(game.eboot, segment, [masked(SLOT_LOOP)], maskImmediates);
  if (loop == null) return "the download slots' loop wasn't found";
  const word = wordsOf(game.eboot.subarray(segment.offset), segment.vaddr);
  const count = word(loop + SLOT_COUNT);
  const stride = word(loop + SLOT_STRIDE);
  if ((count & 0xffff0000) >>> 0 !== SLTI || (stride & 0xffff0000) >>> 0 !== ADDIU) {
    return "the download slots' loop doesn't match";
  }
  const load = functionStart(game.eboot, segment, loop);
  if (load == null) return "the download slots' loader has no start";
  const calls = jalsTo(game.eboot, segment, load);
  if (calls.length !== 1) return `the download slots' loader has ${calls.length} calls, not 1`;
  return {
    call: calls[0]!,
    load,
    title: jumpTarget(word(loop + TITLE_CALL), loop + TITLE_CALL),
    slots: count & 0xffff,
    stride: stride & 0xffff,
  };
}

const report = (applied: boolean, why?: string): Report => ({
  title: TITLE,
  notes: [
    applied
      ? "Online, the Event Quest board in the Gathering Hall also lists the quests Whetstone's server hands out."
      : `Not on this disc: ${why ?? "the code loader isn't on it"}.`,
  ],
  lines: [],
  summary: applied ? "Event quests from the server" : "Event quests from the server: not applied",
});

export const eventQuests: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["online.eventQuests"] && settings["online.play"],
  prepare: ({ game }) => {
    const slots = findDownloadSlots(game);
    if (typeof slots === "string") return slots;
    const net = findGhostNet(game);
    if (typeof net === "string") return net;
    return {
      objects: decodeObjects(EVENT_QUESTS_OBJECTS),
      externs: {
        rf_events_title: slots.title,
        rf_events_slots: slots.slots,
        rf_events_stride: slots.stride,
        rf_events_fuc_stub: isFuComplete(game.eboot) ? FUC_SLOT_STUB : 0,
        rf_events_state: net.rf_ghost_net!,
        rf_events_online: net.rf_ghost_online!,
        rf_events_link: net.rf_ghost_link!,
        rf_events_pdp_create: net.rf_ghost_pdp_create!,
        rf_events_pdp_delete: net.rf_ghost_pdp_delete!,
        rf_events_pdp_send: net.rf_ghost_pdp_send!,
        rf_events_pdp_recv: net.rf_ghost_pdp_recv!,
        rf_events_ether: net.rf_ghost_ether!,
      },
      calls: [{ call: slots.call, target: slots.load, site: "rf_events_site" }],
      finish: (applied) => report(applied),
    };
  },
};
