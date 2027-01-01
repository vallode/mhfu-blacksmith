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
 * Every disc: the same code is at its own address on each build (US is EU's
 * build with its data 0x120 later, FUC is JP's), found once by its words with
 * the addresses masked. Each site is checked by EU's words, addresses masked,
 * and the globals are read from the disc's own words at those sites.
 */
import type { Region } from "mhfu-extract/src/container/sfo.js";
import { decodeObjects } from "../blob/link.js";
import { NET_SHARE_OBJECTS } from "../blob/net-share-object.js";
import { VILLAGE_GHOSTS_OBJECTS } from "../blob/village-ghosts-object.js";
import type { GameData } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import { notApplied, type Report } from "../report.js";
import { findTitleGlobals } from "./boot.js";
import { findImports } from "./code-loader.js";
import { findQuestTown } from "./contract-fee.js";
import { findQuestLoadSites, type HookCall } from "./game-hooks.js";
import { ADHOC_JOIN } from "./more-imports.js";
import { ppssppSetupTable } from "./ppsspp-setup.js";
import {
  codeSegment,
  jalTo,
  jalsTo,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  type Segment,
  segmentWords,
} from "./mips.js";
import { findExtraHunter } from "./extra-hunter.js";
import { buildGhostGear } from "./ghost-gear.js";
import { buildGhostMeshes } from "./ghost-mesh.js";
import { findHeapAlloc } from "./hall-rebuild.js";

/** A site's address on each build: EU's (the addresses in the comments), US's and JP's (FUC's too). */
export type Sites = Readonly<Record<Region, number>>;
export const site = (eu: number, us: number, jp: number): Sites => ({ eu, us, jp });

/** A reader of `buf`'s words at addresses from `base`: all ones outside it, which no check matches. */
export const wordsOf =
  (buf: Buffer, base: number) =>
  (at: number): number =>
    at >= base && at + 4 <= base + buf.length ? buf.readUInt32LE(at - base) : 0xffffffff;

/** The disc's words from `at`, read by `word`, match EU's with their addresses and offsets masked. */
export const sameCode = (
  word: (at: number) => number,
  at: number,
  eu: readonly number[],
): boolean => eu.every((w, k) => maskImmediates(word(at + k * 4)) === maskImmediates(w));

/** The net code's functions, by their first words. */
export const NET_CODE = {
  rf_ghost_begin: [site(0x088acc60, 0x088acc60, 0x088af9dc), [0x27bdfff0, 0xafbf000c, 0xafb10008]],
  rf_ghost_tick: [site(0x088acb1c, 0x088acb1c, 0x088af898), [0x27bdff60, 0xafbf000c, 0xafb10008]],
  rf_ghost_join: [site(0x088acce8, 0x088acce8, 0x088afa64), [0x27bdfff0, 0x00802821, 0xafbf000c]],
  // `addiu $a0, $zero, 2; lui $v1, hi; sb $a0, lo($v1)`: the net state (EU 0x09A1DB60)'s phase.
  rf_ghost_leave: [site(0x088acd38, 0x088acd38, 0x088afab4), [0x24040002, 0x3c0309a2, 0xa064db60]],
} as const;
/** The imports, by NID. */
const IMPORTS = {
  rf_net_ether: 0x0bf0a3ae, // sceNetGetLocalEtherAddr
  rf_net_pdp_create: 0x6f92741b,
  rf_net_pdp_delete: 0x7f27bb5e,
  rf_net_pdp_send: 0xabed3790,
  rf_net_pdp_recv: 0xdfe53e03,
  rf_ghost_disconnect: 0x34401d65, // sceNetAdhocctlDisconnect
  rf_ghost_del_handler: 0x6402490b, // sceNetAdhocctlDelHandler
  rf_ghost_ctl_term: 0x9d689e13, // sceNetAdhocctlTerm
  rf_ghost_adhoc_term: 0xa62c6f57, // sceNetAdhocTerm
  rf_ghost_net_term: 0x281928a9, // sceNetTerm
  // What starts each of those, which net-keep.c answers on a login that was kept.
  rf_keep_net_init: 0x39af39a6, // sceNetInit
  rf_keep_adhoc_init: 0xe1d621d7, // sceNetAdhocInit
  rf_keep_ctl_init: 0xe26f226e, // sceNetAdhocctlInit
  rf_ghost_scan: 0x08fff7a0, // sceNetAdhocctlScan
  rf_ghost_scan_info: 0x81aee1be, // sceNetAdhocctlGetScanInfo
  rf_ghost_add_handler: 0x20b317a0, // sceNetAdhocctlAddHandler
  // join's dialog, which the blob turns into JOIN_ADHOC for a listed group (`netconfCall`).
  rf_ghost_netconf: 0x4db1e739, // sceUtilityNetconfInitStart
  rf_ghost_netconf_status: 0x6332aa39, // sceUtilityNetconfGetStatus: whether join's dialog is still open
  rf_ghost_netconf_update: 0x91e70e35, // sceUtilityNetconfUpdate: a join given up on runs its dialog to its end
  rf_ghost_netconf_shut: 0xf88155f6, // sceUtilityNetconfShutdownStart
  // The equipment's cache (blob/ghost-gear.c): DATA.BIN's reads.
  rf_ghost_lseek: 0x27eb27b8, // sceIoLseek
  rf_ghost_ge_sync: 0xb287bd61, // sceGeDrawSync: no piece moves while a list that draws it waits
  // PPSSPP's settings for this disc (blob/ppsspp-setup.c).
  rf_setup_write: 0x42ec03ac, // sceIoWrite
  rf_setup_rename: 0x779103a0, // sceIoRename
  rf_setup_devctl: 0x54f5fb11, // sceIoDevctl
  rf_setup_wlan: 0xd7763699, // sceWlanGetSwitchState
} as const;
/** System utility dialogs whose calls are checked or deferred around Netconf (`blob/village-ghosts.c`). */
const DIALOG_IMPORTS = {
  rf_ghost_savedata_init: 0x50c4cd57, // sceUtilitySavedataInitStart
  rf_ghost_savedata_status: 0x8874dbe0, // sceUtilitySavedataGetStatus
  rf_ghost_msg_init: 0x2ad8e239, // sceUtilityMsgDialogInitStart
  rf_ghost_msg_status: 0x9a1c91d7, // sceUtilityMsgDialogGetStatus
  rf_ghost_osk_status: 0xf3f76017, // sceUtilityOskGetStatus
} as const;
/**
 * The network state's global (EU 0x08A631A0) and its online word's offset
 * (EU and US 0xF7A57C, JP 0xF7A3BC), as a check of it loads them: `lui $v0,
 * hi; lw $a0, lo($v0); addiu $v1, $zero, 1; lui $v0, hi; addu $v0, $a0, $v0;
 * lw $v0, lo($v0)`.
 */
const STATE_LOAD = site(0x08818e8c, 0x08818e8c, 0x0881996c);
const STATE_WORDS = [0x3c0208a6, 0x8c4431a0, 0x24030001, 0x3c0200f8, 0x00821021, 0x8c42a57c];
/**
 * The village's name tags (EU 0x08835560's loop over the units): each hunter's
 * name is printed by `print(text, x, y, string)` (EU 0x088912BC, called twice,
 * $s2 the unit slot) with the players table's own hunter record + 0x4A0 for
 * everyone, offline. Hook 8 takes both calls, so a ghost's gets its own name.
 */
const PRINT = site(0x088912bc, 0x088912bc, 0x08890d7c);
const PRINT_WORDS = [0x27bdfff0, 0xafbf000c, 0xafb10008] as const;
/**
 * The camera's `project(camera, float out[4], const float in[4])` (EU
 * 0x08814674), which the tag loop puts a point 190 above a unit's feet through:
 * `out` is the screen x, y, the depth, and the clip w (above 0 in front of
 * the camera).
 */
const PROJECT = site(0x08814674, 0x08814674, 0x08815434);
const PROJECT_WORDS = [0x27bdffe0, 0x3c0308a6, 0x8c672c40] as const;
/** `jal print; move $a3, $s3` (the name's pointer, $s3 = table + 0x4A0), twice. */
const TAG_CALLS = {
  eu: [0x08835874, 0x088359b8],
  us: [0x08835874, 0x088359b8],
  jp: [0x0883589c, 0x088359e0],
} as const;
const MOVE_NAME = 0x02603821;
/** Before the second print: `subu $v0, $v0, $s0`, the name's x less half its width. */
const TAG_HALF_WORD = 0x00501023;
const TAG_HALF_BEFORE = 0x4c;
/** The offline branch that points the tag at the own record: `addiu $s3, $v0, 0x4A0`. */
const TAG_OWN = site(0x0883560c, 0x0883560c, 0x08835634);
const TAG_OWN_WORD = 0x245304a0;
/**
 * The crowd's drawing (`blob/village-ghosts.c`): the lobby hunter class's
 * vtable (EU 0x089BAF3C) has its draw (EU 0x088CEC84) at +0xC, the GE list's
 * write pointer, the GE engine object (its two 256 KB lists) and the camera's
 * global (its view matrix at +0xBC0).
 */
const DRAW_SLOT = site(0x089baf48, 0x089bb068, 0x089b6014);
const HUNTER_DRAW = site(0x088cec84, 0x088cec84, 0x088d15cc);
/** The GE list's write pointer (EU 0x089CC000), as the list's reset clears it: `lui $v0, hi; sw $zero, lo($v0)`. */
const LIST_LOAD = site(0x0884b21c, 0x0884b21c, 0x0884b120);
const LIST_WORDS = [0x3c02089d, 0xac40c000] as const;
/** The engine object's global (EU 0x08A62C40), `lui $v0, hi` then `lw $a0, lo($v0)` two words on: its lists are at +0x198, +0x40198. */
const ENGINE_LOAD = site(0x0888fd4c, 0x0888fd4c, 0x0888fa50);
const ENGINE_WORDS = [0x3c0208a6, 0, 0x8c442c40] as const;
const LISTS_AT = site(0x08859288, 0x08859288, 0x088591a8);
const LISTS_AT_WORD = 0x24630198;
/** The camera's global (EU 0x089CBBE4), as the camera's setup stores it: `lui $v0, hi; lui; lui; sw $s0, lo($v0)`. */
const CAMERA_SET = site(0x08812948, 0x08812948, 0x08813708);
const CAMERA_WORDS = [0x3c02089d, 0x3c050881, 0x3c060881, 0xac50bbe4] as const;
/**
 * The draw layers: the hunters' queueing loop (EU 0x08866700) loads their
 * global (EU 0x089CBFFC, `lui $v0, hi; lw $a0, lo($v0)`) for `add(layers,
 * layer, unit, position, always)` (EU 0x0884CBD8), which the blob calls for
 * its hidden template hunters.
 */
const LAYERS_LOAD = site(0x08866758, 0x08866758, 0x08866750);
const LAYERS_WORDS = [0x3c02089d, 0x8c44bffc] as const;
const LAYER_ADD = site(0x0884cbd8, 0x0884cbd8, 0x0884cadc);
const LAYER_ADD_WORDS = [0x30a300ff, 0x04620075, 0x00001021] as const;
/** lobby_task's spawn queue (EU 0x09B23690), as its setup stores it: `lui $v0, hi; jal; sw $s0, lo($v0)`. */
const QUEUE_SET = site(0x09a7c828, 0x09a7c928, 0x09a77a98);
const QUEUE_WORDS = [0x3c0209b2, 0, 0xac503690] as const;

/**
 * The game's net code and the PDP calls, with the net code's state
 * (`rf_net_link`) and the network state's online word: what a part that only
 * talks over ad hoc needs (the Wardrobe's looks), without the ghosts' drawing.
 */
export function findGhostNet(game: GameData): Record<string, number> | string {
  const r = game.region;
  const elf = game.eboot;
  const segment = codeSegment(elf);
  if (!segment) return "the EBOOT isn't an ELF";
  const word = wordsOf(elf.subarray(segment.offset), segment.vaddr);
  const code: Record<string, number> = {};
  for (const [name, [at, words]] of Object.entries(NET_CODE)) {
    if (!sameCode(word, at[r], words)) return "the game's net code doesn't match";
    code[name] = at[r];
  }
  const leave = NET_CODE.rf_ghost_leave[0][r];
  const imports = findImports(elf, segment);
  for (const [name, nid] of Object.entries(IMPORTS)) {
    const stub = imports.get(nid);
    if (stub === undefined) return `the EBOOT doesn't import ${name}`;
    code[name] = stub;
  }
  const state = STATE_LOAD[r];
  if (!sameCode(word, state, STATE_WORDS)) return "the network state's online word doesn't match";
  return {
    ...code,
    rf_net_link: luiLwAddress(word(leave + 4), word(leave + 8)),
    rf_net_state: luiLwAddress(word(state), word(state + 4)),
    // An offset, not an address: the blob reads it as a number.
    rf_net_online: luiLwAddress(word(state + 12), word(state + 20)),
  };
}

/** `blob/net.h`'s externs, which every feature with a socket of its own shares. */
const NET_EXTERNS = [
  "rf_net_state",
  "rf_net_online",
  "rf_net_link",
  "rf_net_ether",
  "rf_net_pdp_create",
  "rf_net_pdp_delete",
  "rf_net_pdp_send",
  "rf_net_pdp_recv",
] as const;

/**
 * `blob/net.h`'s externs for a feature that links it, from `findGhostNet`'s
 * answer; all 0 from a reason there's no net. A disc's features all give these
 * names and the last one's values are linked, so they say nothing of the
 * feature: one that goes in without its net says so in an extern of its own.
 */
/**
 * The online features' shared socket (blob/net-share.c, net.h's rf_net_sock):
 * each feature that talks on it lists this object too, and the link keeps one.
 */
export const netShareObjects = () => decodeObjects(NET_SHARE_OBJECTS);

export function netExterns(net: Record<string, number> | string): Record<string, number> {
  return Object.fromEntries(
    NET_EXTERNS.map((name) => [name, typeof net === "string" ? 0 : net[name]!]),
  );
}

/** The lobby hunter class's draw slot, checked to hold the hunter's draw. */
export function findLobbyDrawSlot(game: GameData): number | string {
  const r = game.region;
  const segment = codeSegment(game.eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const word = wordsOf(game.eboot.subarray(segment.offset), segment.vaddr);
  if (word(DRAW_SLOT[r]) !== HUNTER_DRAW[r]) return "the hunter class's draw doesn't match";
  return DRAW_SLOT[r];
}

export function findVillageGhosts(game: GameData): Record<string, number> | string {
  const r = game.region;
  const lobby = game.lobbyTask.ovl;
  const lobbyWord = wordsOf(lobby.reader.buf, lobby.loadBase);
  const queueAt = QUEUE_SET[r];
  if (
    !sameCode(lobbyWord, queueAt, [QUEUE_WORDS[0]]) ||
    !sameCode(lobbyWord, queueAt + 8, [QUEUE_WORDS[2]])
  )
    return "lobby_task's spawn queue doesn't match";
  const net = findGhostNet(game);
  if (typeof net === "string") return net;
  const elf = game.eboot;
  const segment = codeSegment(elf)!;
  const word = wordsOf(elf.subarray(segment.offset), segment.vaddr);
  if (!sameCode(word, PRINT[r], PRINT_WORDS)) return "the text print doesn't match";
  if (!sameCode(word, PROJECT[r], PROJECT_WORDS)) return "the camera's projection doesn't match";
  if (word(TAG_OWN[r]) !== TAG_OWN_WORD) return "the name tag's own name doesn't match";
  for (const at of TAG_CALLS[r]) {
    if (word(at) !== jalTo(PRINT[r]) || word(at + 4) !== MOVE_NAME) {
      return "the name tag's print calls don't match";
    }
  }
  const slot = findLobbyDrawSlot(game);
  if (typeof slot === "string") return slot;
  const engine = ENGINE_LOAD[r];
  if (!sameCode(word, engine, [ENGINE_WORDS[0]]) || !sameCode(word, engine + 8, [ENGINE_WORDS[2]]))
    return "the GE engine's code doesn't match";
  if (word(LISTS_AT[r]) !== LISTS_AT_WORD) return "the GE engine's list layout doesn't match";
  if (!sameCode(word, LIST_LOAD[r], LIST_WORDS)) return "the GE list's pointer doesn't match";
  const camera = CAMERA_SET[r];
  if (!sameCode(word, camera, CAMERA_WORDS)) return "the camera's global doesn't match";
  if (!sameCode(word, LAYERS_LOAD[r], LAYERS_WORDS)) return "the draw layers' global doesn't match";
  if (!sameCode(word, LAYER_ADD[r], LAYER_ADD_WORDS)) return "the draw layers' add doesn't match";
  const extra = findExtraHunter(game);
  if (typeof extra === "string") return extra;
  // Join's dialog waits for the village with no quest taken (blob/village-ghosts.c).
  const town = findQuestTown(game.lobbyTask);
  if (typeof town === "string") return town;
  const imports = findImports(elf, segment);
  const dialogs: Record<string, number> = {};
  for (const [name, nid] of Object.entries(DIALOG_IMPORTS)) {
    const stub = imports.get(nid);
    if (stub === undefined) return `the EBOOT doesn't import ${name}`;
    dialogs[name] = stub;
  }
  const title = findTitleGlobals(elf);
  if (typeof title === "string") return title;
  return {
    ...net,
    ...dialogs,
    rf_ghost_save_task: title.saveDialogs,
    rf_ghost_town: town,
    rf_ghost_players: extra.externs.rf_extra_players!,
    rf_ghost_units: extra.externs.rf_extra_units!,
    rf_ghost_queue: luiLwAddress(lobbyWord(queueAt), lobbyWord(queueAt + 8)),
    rf_ghost_print: PRINT[r],
    rf_ghost_project: PROJECT[r],
    rf_ghost_draw_slot: DRAW_SLOT[r],
    rf_ghost_hunter_draw: HUNTER_DRAW[r],
    rf_ghost_list: luiLwAddress(word(LIST_LOAD[r]), word(LIST_LOAD[r] + 4)),
    rf_ghost_engine: luiLwAddress(word(engine), word(engine + 8)),
    rf_ghost_camera: luiLwAddress(word(camera), word(camera + 12)),
    rf_ghost_layers: luiLwAddress(word(LAYERS_LOAD[r]), word(LAYERS_LOAD[r] + 4)),
    rf_ghost_layer_add: LAYER_ADD[r],
  };
}

/**
 * The net code's one call of `sceUtilityNetconfInitStart` (EU 0x088AC494),
 * which join's dialog starts from: hooked so the blob can make it JOIN_ADHOC.
 * The Online Gathering Hall's part hooks it too (`hall-marks.ts`); the
 * loader hooks it once.
 */
export function netconfCall(game: GameData): { call: number; target: number } | string {
  const segment = codeSegment(game.eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const word = wordsOf(game.eboot.subarray(segment.offset), segment.vaddr);
  const target = findImports(game.eboot, segment).get(IMPORTS.rf_ghost_netconf);
  if (target === undefined) return "the EBOOT doesn't import sceUtilityNetconfInitStart";
  const jal = jalTo(target);
  const calls: number[] = [];
  for (let a = segment.vaddr; a < segment.vaddr + segment.size; a += 4)
    if (word(a) === jal) calls.push(a);
  if (calls.length !== 1) return "the connect's dialog call doesn't match";
  return { call: calls[0]!, target };
}

/** The net code's call of its bring-up's step (EU 0x088ACB60), from its tick. */
const UP_STEP = 0x44;

/**
 * The net code's one call of each library's start and end, and of the
 * bring-up's step, all hooked to keep a login from place to place
 * (`blob/net-keep.c`), and that step.
 */
function keepCalls(
  eboot: Buffer,
  segment: Segment,
  externs: Record<string, number>,
): { calls: HookCall[]; up: number } | string {
  const words = segmentWords(eboot, segment);
  const at = externs.rf_ghost_tick! + UP_STEP;
  const up = jumpTarget(words(at), at);
  const calls: HookCall[] = [];
  for (const target of [
    up,
    externs.rf_keep_net_init!,
    externs.rf_keep_adhoc_init!,
    externs.rf_keep_ctl_init!,
    externs.rf_ghost_ctl_term!,
    externs.rf_ghost_adhoc_term!,
    externs.rf_ghost_net_term!,
  ]) {
    const [call, ...more] = jalsTo(eboot, segment, target);
    if (call === undefined || more.length) return "the net code's start and end don't match";
    calls.push({ call, target });
  }
  return calls[0]!.call === at ? { calls, up } : "the net code's bring-up doesn't match";
}

/** Every EBOOT call to the game's save and message dialog init and status functions. */
function dialogCalls(
  eboot: Buffer,
  segment: Segment,
  externs: Record<string, number>,
): HookCall[] | string {
  const targets = [
    externs.rf_ghost_savedata_init!,
    externs.rf_ghost_savedata_status!,
    externs.rf_ghost_msg_init!,
    externs.rf_ghost_msg_status!,
  ];
  const calls: HookCall[] = [];
  for (const target of targets) {
    const sites = jalsTo(eboot, segment, target);
    if (!sites.length) return "the EBOOT's save dialogs don't match";
    for (const call of sites) calls.push({ call, target });
  }
  return calls;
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

/** The tag loop's print of a hunter's name in its colour (the second of the two), and `print`; or why not. */
export function findTagName(game: GameData): { call: number; target: number } | string {
  const segment = codeSegment(game.eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const word = wordsOf(game.eboot.subarray(segment.offset), segment.vaddr);
  const target = PRINT[game.region];
  const call = TAG_CALLS[game.region][1];
  if (
    word(call) !== jalTo(target) ||
    word(call + 4) !== MOVE_NAME ||
    word(call - TAG_HALF_BEFORE) !== TAG_HALF_WORD
  ) {
    return "the name tag's print of the name doesn't match";
  }
  return { call, target };
}

export const villageGhosts: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["online.play"],
  prepare: ({ game, settings, edits, sites }) => {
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
    const gear = buildGhostGear(game, game.dataBin.encrypted && !edits.plainDataBin);
    if (typeof gear === "string") return gear;
    const netconf = netconfCall(game);
    if (typeof netconf === "string") return netconf;
    const dialogs = dialogCalls(game.eboot, sites.segment, externs);
    if (typeof dialogs === "string") return dialogs;
    const keep = keepCalls(game.eboot, sites.segment, externs);
    if (typeof keep === "string") return keep;
    // The equipment's cache is the end of the load arena, given back when the game runs out of it.
    const heap = findHeapAlloc(game.eboot, game.lobbyTask);
    if (typeof heap === "string") return heap;
    return {
      objects: decodeObjects(VILLAGE_GHOSTS_OBJECTS),
      externs: {
        ...externs,
        ...heap.externs,
        rf_keep_up: keep.up,
        rf_ghost_solid: settings["online.villageHunters"] === "normal" ? 2 : 1,
        rf_ghost_auto: settings["online.autoConnect"] ? 2 : 1,
      },
      // The join with no dialog (join_direct).
      imports: ADHOC_JOIN,
      // Only the town draws them: in the town bank, where it goes in.
      town: { rf_ghost_meshes: meshes, rf_ghost_gear: gear, rf_setup_text: ppssppSetupTable() },
      questLoad,
      // Appended to the loader's other calls, so none of their sites move: the blob knows these by their target.
      calls: [
        ...TAG_CALLS[game.region].map((call) => ({ call, target: PRINT[game.region] })),
        netconf,
        ...dialogs,
        heap.call,
        ...keep.calls,
      ],
      finish: (applied, inMenu) =>
        onlinePartReport(
          TITLE,
          "Online in the START menu's Whetstone window joins the other players on Whetstone's ad hoc server; they run around Pokke Village, see-through or solid (Village hunters in the same window).",
          applied,
          inMenu,
        ),
    };
  },
};
