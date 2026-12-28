/**
 * The Request Board's window (`blob/requests-board.c`, in the town bank): the
 * Gathering Hall's quest board, which the game only opens online, posts and
 * pays out the hunter's requests, online or off. `request-data.ts` says what
 * the game does at the board; this finds that and everything the blob calls,
 * per disc.
 *
 * Two words are NOPed, the board's online gate in `lobby_task` and the same
 * one in the EBOOT's prompt for it. The blob then takes the board's call of
 * `open(town)` (hook 8): offline it shows its window (or, away from the hall,
 * nothing), online in the hall a chooser between the game's board and it, and
 * online elsewhere the game's own runs. Its drawing and input are on the town
 * HUD's layer-11 call, the welcome window's.
 */
import { decodeObjects } from "../blob/link.js";
import { REQUESTS_BOARD_OBJECTS } from "../blob/requests-board-object.js";
import { REQUESTS_OBJECTS } from "../blob/requests-object.js";
import type { Edits } from "../edits.js";
import type { GameData, LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { findHallQuestBoard } from "../request-data.js";
import { findHookSites, findMenuSites } from "./game-hooks.js";
import { findItemName } from "./game-sites.js";
import { findNetManager } from "./hall-marks.js";
import { findPromptHunter } from "./harvest.js";
import { findTextExterns } from "./hud-text.js";
import { prepareIntro } from "./intro.js";
import { NOP } from "./mips.js";
import { findSpriteExterns } from "./monster-hp.js";
import { prepareGates } from "./perks-gates.js";
import { prepareRequestsResident } from "./requests.js";
import { findBoxCalls, findSoundExterns } from "./send-all.js";

export interface RequestsBoard {
  externs: Record<string, number>;
  /** Hook 8's calls: the hall board's `open(town)` and the town HUD's layer-11 draw. */
  calls: LoaderCall[];
  /** NOPs the board's two online gates, once the loader is in. */
  patch: (edits: Edits) => void;
}

/** The board's calls, externs and gates, or why they can't be found. */
export function prepareRequestsBoard(
  game: GameData,
  vanillaEboot: Buffer,
  lobbyTask: LoadedOverlay,
  gameTask: LoadedOverlay,
): RequestsBoard | string {
  const sites = findHookSites(vanillaEboot, gameTask.ovl.reader.buf, gameTask.ovl.loadBase);
  if (typeof sites === "string") return sites;
  const { segment } = sites;
  const board = findHallQuestBoard(vanillaEboot, lobbyTask);
  if (typeof board === "string") return board;
  const menus = findMenuSites(vanillaEboot, segment);
  if (typeof menus === "string") return menus;
  const town = prepareIntro(vanillaEboot, sites, menus);
  if (typeof town === "string") return town;
  const gates = prepareGates(vanillaEboot);
  if (typeof gates === "string") return gates;
  const box = findBoxCalls(vanillaEboot, segment);
  if (typeof box === "string") return box;
  const sound = findSoundExterns(vanillaEboot, segment);
  if (typeof sound === "string") return sound;
  const itemName = findItemName(vanillaEboot, segment);
  if (itemName === null) return "this EBOOT's text lookups don't match";
  const hunter = findPromptHunter(vanillaEboot);
  if (!hunter) return "this EBOOT's local hunter doesn't match";
  const net = findNetManager(game);
  const sprites = findSpriteExterns(vanillaEboot, segment);
  const text = findTextExterns(vanillaEboot, sites);
  if (typeof text === "string") return text;

  return {
    externs: {
      // The HUD's text, window, fill and item icon routines, and the pad object's global.
      ...(text as Record<string, number>),
      ...town.externs,
      ...box,
      ...sound,
      rf_item_name: itemName,
      rf_req_open: board.openTarget,
      rf_req_net_state: board.netStateGlobal,
      rf_req_online_off: board.onlineOffset,
      // Weak in the blob: without it, the chooser starts on the Request Board.
      rf_req_net_mgr: typeof net === "number" ? net : 0,
      rf_req_cleared: gates.externs.rf_gates_cleared!,
      rf_req_hunter: hunter.hunter,
      rf_req_players: hunter.players,
      // Weak in book.h: without them the window is drawn in fills.
      rf_hud_sprite: sprites?.rf_hud_sprite ?? 0,
      rf_hud_sprites: sprites?.rf_hud_sprites ?? 0,
    },
    calls: [
      {
        call: board.openCall,
        target: board.openTarget,
        overlay: lobbyTask,
        site: "rf_req_open_site",
      },
      // The welcome window and requests.c share this call: the site is its number either way.
      { ...town.calls[0]!, site: "rf_req_board_draw_site", siteWhenShared: true },
    ],
    patch: (edits) => {
      edits.eboot().writeUInt32LE(NOP, segment.offset + (board.ebootGate - segment.vaddr));
      edits.overlay(lobbyTask).writeUInt32LE(NOP, board.lobbyGate - lobbyTask.ovl.loadBase);
    },
  };
}

export const requestBoardObjects = () => [
  ...decodeObjects(REQUESTS_OBJECTS),
  ...decodeObjects(REQUESTS_BOARD_OBJECTS),
];

export const requestBoardReport = (): Report => ({
  title: "Request Board",
  notes: [
    "The Gathering Hall's quest board opens offline as well as online (online, a chooser lets you pick Join Posted Quest or Request Board) and posts five optional village and Guild requests: under-hunted large monsters, small monster culls, map fieldwork and surplus Item Box deliveries.",
    "Progress tracks passively on cleared hunts and can be viewed from START's third page; completed slips hold their slot until claimed at the Gathering Hall board for Zenny and crates of ores, bugs and supplies, subtly biased toward materials on your Wishlist.",
  ],
  lines: [],
  summary: "Request Board: rotating village & Guild requests at the Gathering Hall quest board",
});

export const requestBoard: LoaderFeature = {
  title: "Request Board",
  on: (settings) => settings["hall.requests"],
  prepare: ({ game, sites, menus }) => {
    if (typeof sites === "string") return sites;
    const resident = prepareRequestsResident(game, game.eboot, game.gameTask, sites, menus);
    if (typeof resident === "string") return resident;
    const board = prepareRequestsBoard(game, game.eboot, game.lobbyTask, game.gameTask);
    if (typeof board === "string") return board;
    const data: Record<string, Buffer> = {};
    for (const table of resident.tables) data[table.name] = table.data;
    return {
      objects: requestBoardObjects(),
      externs: { ...resident.externs, ...board.externs },
      data,
      calls: [...resident.calls, ...board.calls],
      patch: board.patch,
      report: requestBoardReport(),
    };
  },
};
