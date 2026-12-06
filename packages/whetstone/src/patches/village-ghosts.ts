/**
 * Village ghosts, the Online setting's START menu row (`online.play`): other
 * players on Whetstone's ad hoc server run around Pokke Village as
 * translucent, bare hunters. The blob code is `blob/village-ghosts.c`.
 *
 * What the game does (EU addresses):
 *
 * - The village runs the Gathering Hall's hunter machinery (`lobby_task`):
 *   a spawn queue (global EU 0x09B23690, a static FIFO of 0x84-byte entries
 *   set up by EU 0x09A7C818 and cleared on the way out), whose head the
 *   hall object works through each frame (EU 0x09A7C8C8). Type 1 spawns
 *   player `+4` from the record bytes at `+8` (the record's `+0x10` on);
 *   type 2 despawns. The players table's flags word `+0x6AF14` is 1 in the
 *   village.
 * - A spawned remote hunter is hidden (`+4` bit 2) and fades in from alpha
 *   0 (`+0x230`, 0x10 a frame); its follow code (EU 0x09AAE308) turns it
 *   to a target point (`+0x650`) and walks it (20-150 away) or runs it (past
 *   150). It doesn't move itself: the network sets its position.
 * - Online, the network state's word at `+0xF7A57C` (global EU 0x08A631A0)
 *   has bit 0 set; the hall's hunters are then real players.
 *
 * - The net code (EBOOT) the Gathering Hall goes through: a state object
 *   (EU 0x09A1DB60, `+0` phase: 0 bring-up, 1 connect, 2 down; `+8` error)
 *   stepped by a tick (EU 0x088ACB1C) that returns 1 when it's up, 2 joined,
 *   3 failed and 5 down. `begin(1, product)` (EU 0x088ACC60) starts the
 *   bring-up (sceNetInit, sceNetAdhocInit, sceNetAdhocctlInit, a handler),
 *   `join(name8)` (EU 0x088ACCE8) the connect, which runs the system's
 *   sceUtilityNetconf ad hoc dialog with that group name, and `leave()`
 *   (EU 0x088ACD38) the way down. The game only ticks it while it's online,
 *   so offline in the village the blob ticks it itself.
 * - PDP: the EBOOT imports sceNetAdhocPdpCreate/Send/Recv/Delete; the game's
 *   own sockets use ports 10000 and 20001, so ghosts take PORT 20100.
 *
 * Going online (the Gathering Hall) starts the net code over without
 * taking the ghosts' net down, so the blob takes it down itself first, with
 * the imports the net code's way down uses.
 *
 * - Before it joins, the blob scans (`sceNetAdhocctlScan`, then
 *   `sceNetAdhocctlGetScanInfo` once its own adhocctl handler hears the scan
 *   end) for Whetstone's beacon group
 *   (`docs/online-play.md`), and goes no further on a server without it.
 *
 * The network needs the game's net code, so the disc isn't made offline
 * (`src/patches/no-online.ts`) with this option.
 *
 * EU only: the addresses are checked by their words.
 */
import { decodeObjects } from "../blob/link.js";
import { VILLAGE_GHOSTS_OBJECTS } from "../blob/village-ghosts-object.js";
import type { GameData } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import { notApplied, type Report } from "../report.js";
import { findImports } from "./code-loader.js";
import { findQuestLoadSites } from "./game-hooks.js";
import { codeSegment } from "./mips.js";
import { findExtraHunter } from "./extra-hunter.js";
import { buildGhostMeshes } from "./ghost-mesh.js";

const QUEUE = 0x09b23690;
const LINK = 0x09a1db60;
const PRODUCT = 0x089b2840;
/** The net code's functions, by their first words. */
const NET_CODE = {
  rf_ghost_begin: [0x088acc60, [0x27bdfff0, 0xafbf000c, 0xafb10008]],
  rf_ghost_tick: [0x088acb1c, [0x27bdff60, 0xafbf000c, 0xafb10008]],
  rf_ghost_join: [0x088acce8, [0x27bdfff0, 0x00802821, 0xafbf000c]],
  rf_ghost_leave: [0x088acd38, [0x24040002, 0x3c0309a2, 0xa064db60]],
} as const;
/** The imports, by NID. */
const IMPORTS = {
  rf_ghost_ether: 0x0bf0a3ae, // sceNetGetLocalEtherAddr
  rf_ghost_pdp_create: 0x6f92741b,
  rf_ghost_pdp_delete: 0x7f27bb5e,
  rf_ghost_pdp_send: 0xabed3790,
  rf_ghost_pdp_recv: 0xdfe53e03,
  rf_ghost_disconnect: 0x34401d65, // sceNetAdhocctlDisconnect
  rf_ghost_del_handler: 0x6402490b, // sceNetAdhocctlDelHandler
  rf_ghost_ctl_term: 0x9d689e13, // sceNetAdhocctlTerm
  rf_ghost_adhoc_term: 0xa62c6f57, // sceNetAdhocTerm
  rf_ghost_net_term: 0x281928a9, // sceNetTerm
  rf_ghost_scan: 0x08fff7a0, // sceNetAdhocctlScan
  rf_ghost_scan_info: 0x81aee1be, // sceNetAdhocctlGetScanInfo
  rf_ghost_add_handler: 0x20b317a0, // sceNetAdhocctlAddHandler
} as const;
const NET = 0x08a631a0;
/**
 * The village's name tags (EU 0x08835560's loop over the units): each hunter's
 * name is printed by `print(text, x, y, string)` (0x088912BC, called twice,
 * $s2 the unit slot) with the players table's own hunter record + 0x4A0 for
 * everyone, offline. Hook 8 takes both calls, so a ghost's gets its own name.
 */
const PRINT = 0x088912bc;
const PRINT_WORDS = [0x27bdfff0, 0xafbf000c, 0xafb10008] as const;
/**
 * The camera's `project(camera, float out[4], const float in[4])` (EU
 * 0x08814674), which the tag loop puts a point 190 above a unit's feet through:
 * `out` is the screen x, y, the depth, and the clip w (above 0 in front of
 * the camera).
 */
const PROJECT = 0x08814674;
const PROJECT_WORDS = [0x27bdffe0, 0x3c0308a6, 0x8c672c40] as const;
/** `jal print; move $a3, $s3` (the name's pointer, $s3 = table + 0x4A0), twice. */
const TAG_CALLS = [0x08835874, 0x088359b8] as const;
const TAG_WORDS = [0x0e2244af, 0x02603821] as const;
/** The offline branch that points the tag at the own record: `addiu $s3, $v0, 0x4A0`. */
const TAG_OWN = [0x0883560c, 0x245304a0] as const;
/**
 * The crowd's drawing (`blob/village-ghosts.c`): the lobby hunter class's
 * vtable (EU 0x089BAF3C) has its draw at +0xC, the GE list's write pointer,
 * the GE engine object (its two 256 KB lists) and the camera's global (its
 * view matrix at +0xBC0).
 */
const DRAW_SLOT = 0x089baf48;
const HUNTER_DRAW = 0x088cec84;
const LIST = 0x089cc000;
/** The engine object's global (`lw $a0, 0x2C40($v0)` after `lui $v0, 0x8A6`): its lists are at +0x198, +0x40198. */
const GE_ENGINE = 0x08a62c40;
const ENGINE_LOAD = [0x0888fd4c, 0x3c0208a6, 0x0888fd54, 0x8c442c40] as const;
const LISTS_AT = [0x08859288, 0x24630198] as const;
const CAMERA = 0x089cbbe4;
/**
 * The draw layers: the hunters' queueing loop (EU 0x08866700) loads their
 * global (`lui $v0, 0x89D; lw $a0, -0x4004($v0)`) for `add(layers, layer,
 * unit, position, always)` (EU 0x0884CBD8), which the blob calls for its
 * hidden template hunters.
 */
const LAYERS = 0x089cbffc;
const LAYERS_LOAD = [0x08866758, 0x3c02089d, 0x0886675c, 0x8c44bffc] as const;
const LAYER_ADD = 0x0884cbd8;
const LAYER_ADD_WORDS = [0x30a300ff, 0x04620075, 0x00001021] as const;
/** lobby_task's queue setup: `lui $v0, 0x9B2; jal; sw $s0, 0x3690($v0)`. */
const QUEUE_SET = [
  [0x09a7c828, 0x3c0209b2],
  [0x09a7c830, 0xac503690],
] as const;

export function findVillageGhosts(game: GameData): Record<string, number> | string {
  if (game.region !== "eu") return "only the EU disc's addresses are known";
  const lobby = game.lobbyTask.ovl;
  for (const [at, w] of QUEUE_SET) {
    if (lobby.reader.buf.readUInt32LE(at - lobby.loadBase) !== w) {
      return "lobby_task's spawn queue doesn't match";
    }
  }
  const elf = game.eboot;
  const segment = codeSegment(elf);
  if (!segment) return "the EBOOT isn't an ELF";
  const off = (vaddr: number) => segment.offset + (vaddr - segment.vaddr);
  const code: Record<string, number> = {};
  for (const [name, [at, words]] of Object.entries(NET_CODE)) {
    if (!words.every((w, k) => elf.readUInt32LE(off(at) + k * 4) === w)) {
      return "the game's net code doesn't match";
    }
    code[name] = at;
  }
  if (elf.toString("latin1", off(PRODUCT), off(PRODUCT) + 9) !== "ULES01213") {
    return "the product code doesn't match";
  }
  const imports = findImports(elf, segment);
  for (const [name, nid] of Object.entries(IMPORTS)) {
    const stub = imports.get(nid);
    if (stub === undefined) return `the EBOOT doesn't import ${name}`;
    code[name] = stub;
  }
  const word = (at: number) => elf.readUInt32LE(off(at));
  if (!PRINT_WORDS.every((w, k) => word(PRINT + k * 4) === w))
    return "the text print doesn't match";
  if (!PROJECT_WORDS.every((w, k) => word(PROJECT + k * 4) === w))
    return "the camera's projection doesn't match";
  if (word(TAG_OWN[0]) !== TAG_OWN[1]) return "the name tag's own name doesn't match";
  for (const at of TAG_CALLS) {
    if (word(at) !== TAG_WORDS[0] || word(at + 4) !== TAG_WORDS[1]) {
      return "the name tag's print calls don't match";
    }
  }
  if (word(DRAW_SLOT) !== HUNTER_DRAW) return "the hunter class's draw doesn't match";
  for (const [at, w] of [
    [ENGINE_LOAD[0], ENGINE_LOAD[1]],
    [ENGINE_LOAD[2], ENGINE_LOAD[3]],
  ] as const) {
    if (word(at) !== w) return "the GE engine's code doesn't match";
  }
  if (word(LISTS_AT[0]) !== LISTS_AT[1]) return "the GE engine's list layout doesn't match";
  if (word(LAYERS_LOAD[0]) !== LAYERS_LOAD[1] || word(LAYERS_LOAD[2]) !== LAYERS_LOAD[3])
    return "the draw layers' global doesn't match";
  if (!LAYER_ADD_WORDS.every((w, k) => word(LAYER_ADD + k * 4) === w))
    return "the draw layers' add doesn't match";
  const extra = findExtraHunter(game);
  if (typeof extra === "string") return extra;
  return {
    ...code,
    rf_ghost_link: LINK,
    rf_ghost_product: PRODUCT,
    rf_ghost_players: extra.externs.rf_extra_players!,
    rf_ghost_units: extra.externs.rf_extra_units!,
    rf_ghost_queue: QUEUE,
    rf_ghost_net: NET,
    rf_ghost_print: PRINT,
    rf_ghost_project: PROJECT,
    rf_ghost_draw_slot: DRAW_SLOT,
    rf_ghost_hunter_draw: HUNTER_DRAW,
    rf_ghost_list: LIST,
    rf_ghost_engine: GE_ENGINE,
    rf_ghost_camera: CAMERA,
    rf_ghost_layers: LAYERS,
    rf_ghost_layer_add: LAYER_ADD,
  };
}

const TITLE = "Village ghosts";

/** Online play's parts go in with the START menu entry, or not at all. */
export function onlinePartReport(
  title: string,
  note: string,
  applied: boolean,
  inMenu: boolean,
): Report {
  if (!applied) return notApplied(title, "the code loader isn't on this disc");
  // Not "didn't fit": `inMenu` is also false where the START menu's sites weren't found.
  if (!inMenu)
    return notApplied(title, "it goes in with the START menu entry, which isn't on this disc");
  return { title, notes: [note], lines: [], summary: `${title}: on` };
}

export const villageGhosts: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["online.play"],
  prepare: ({ game, sites }) => {
    const externs = findVillageGhosts(game);
    if (typeof externs === "string") return externs;
    if (typeof sites === "string") return sites;
    const questLoad = findQuestLoadSites(
      game.eboot,
      sites.segment,
      game.lobbyTask.ovl.reader.buf,
      game.lobbyTask.ovl.loadBase,
      game.gameTask.ovl.reader.buf,
      game.gameTask.ovl.loadBase,
    );
    if (typeof questLoad === "string") return questLoad;
    const meshes = buildGhostMeshes(game);
    if (typeof meshes === "string") return meshes;
    return {
      objects: decodeObjects(VILLAGE_GHOSTS_OBJECTS),
      externs,
      data: { rf_ghost_meshes: meshes(0) },
      questLoad,
      // Appended to the loader's other calls, so none of their sites move: the blob knows these by their target.
      calls: TAG_CALLS.map((call) => ({ call, target: PRINT })),
      finish: (applied, inMenu) =>
        onlinePartReport(
          TITLE,
          "Online in the START menu's Whetstone window joins the other players on Whetstone's ad hoc server; they run around Pokke Village as see-through hunters.",
          applied,
          inMenu,
        ),
    };
  },
};
