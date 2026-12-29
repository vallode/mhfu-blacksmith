/**
 * Hall hunters on time (`online.hallMoves`, with `online.play`): in an Online
 * Gathering Hall the others are seen to start, walk and stop about when they
 * do. See `docs/hall-moves.md`; the blob is
 * `blob/hall-moves.c`.
 *
 * What the game does (EU, `lobby_task`):
 *
 * - The local hunter's unit sends its place, facing and action every 20 frames
 *   (0x09AB0A58, packet 10), and its action by itself when it starts one that
 *   isn't standing or walking (packet 9, 0x09AB07E8).
 * - Packet 10's handler (0x09AB0B10) puts the place in the unit's target
 *   (+0x650) and starts a glide there of 20 frames (0x088D64E0): the step at
 *   +0x660, the frames left at +0x670. Each frame's glide is 0x088D71B8's.
 * - Another's unit has no stick, so once its action's own step is done the
 *   follow code (0x09AAE308, its one call at 0x09AAAAE8) picks stand, walk,
 *   run or stop by how far the target is, and turns it that way.
 *
 * Hook 8 takes that call.
 */
import { decodeObjects } from "../blob/link.js";
import { HALL_MOVES_OBJECTS } from "../blob/hall-moves-object.js";
import type { GameData } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import type { LoaderCall } from "./game-hooks.js";
import { findWho } from "./hunter-marks.js";
import { findUnique, jumpTarget, maskWord } from "./mips.js";
import { findGhostNet, netExterns, netShareObjects } from "./village-ghosts.js";

const TITLE = "Hall hunters on time";

/**
 * The end of a standing or walking unit's step (EU 0x09AAAAD0), masked: past
 * the local hunter's, by its player number, `follow(unit)`.
 */
export const FOLLOW_CALL_SIGNATURE = [
  0x3c03089d, 0x8c63c438, 0x966401e6, 0x90630028, 0x50830004, 0x8fbf001c, 0x0e6ab8c2, 0x02602021,
].map(maskWord);
const FOLLOW_CALL = 6 * 4;

/**
 * The follow code's start (EU 0x09AAE308): its target at +0x650 and the
 * unit's place at +0x200, which the blob has too.
 */
export const FOLLOW_WORDS = [
  0x27bdffa0, 0xafbf000c, 0xafb00008, 0x0e6abeda, 0x00808021, 0x92030280, 0x24060001, 0x50660276,
  0x8fbf000c, 0xc6000204, 0x26030200, 0x26020650, 0xe6000654,
];
const FOLLOW_OFFSETS = [10, 11, 12];

/** The call of the follow code on this disc, or why not. */
export function findFollow(game: GameData): LoaderCall | string {
  const { reader, loadBase } = game.lobbyTask.ovl;
  const code = reader.buf;
  const lobby = { offset: 0, vaddr: loadBase, size: code.length };
  const [end, follow] = findUnique(code, lobby, [
    FOLLOW_CALL_SIGNATURE,
    FOLLOW_WORDS.map(maskWord),
  ]);
  const word = (at: number) => code.readUInt32LE(at - loadBase);
  if (
    end == null ||
    follow == null ||
    jumpTarget(word(end + FOLLOW_CALL), end + FOLLOW_CALL) !== follow ||
    FOLLOW_OFFSETS.some((k) => word(follow + k * 4) !== FOLLOW_WORDS[k])
  )
    return "the hall's follow code doesn't match";
  return { call: end + FOLLOW_CALL, target: follow, overlay: game.lobbyTask };
}

const report = (applied: boolean): Report => ({
  title: TITLE,
  notes: [
    applied
      ? "In the Online Gathering Hall, other hunters are seen starting, walking and stopping about when they do."
      : "Not on this disc: the code loader isn't on it.",
  ],
  lines: [],
  summary: applied ? TITLE : `${TITLE}: not applied`,
});

export const hallMoves: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["online.hallMoves"] && settings["online.play"],
  prepare: ({ game }) => {
    const follow = findFollow(game);
    if (typeof follow === "string") return follow;
    const who = findWho(game);
    if (typeof who === "string") return who;
    const net = findGhostNet(game);
    if (typeof net === "string") return net;
    return {
      objects: [...decodeObjects(HALL_MOVES_OBJECTS), ...netShareObjects()],
      externs: { rf_hall_moves_follow: follow.target, ...netExterns(net), ...who.externs },
      calls: [follow],
      finish: report,
    };
  },
};
