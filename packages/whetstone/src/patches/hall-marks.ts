/**
 * The Online Gathering Hall, with the Online setting (`online.play`): it
 * opens only on Whetstone's ad hoc server, and its list of halls marks each
 * hall that has hunters in it with a "●" and how many, with a line under
 * the list saying what it means; the heading names the cursor's hall's
 * hunters, in the hall and out on a quest, from the roster Whetstone's
 * server adds to the scan; and joining a listed hall skips the connect's
 * search (JOIN_ADHOC). `docs/online-hall.md` has the details. The blob code
 * is `blob/hall-marks.c`, on calls of hook 8.
 *
 * What the game does (EU addresses):
 *
 * - Choosing Online Gathering Hall runs a state machine (`lobby_task`, EU
 *   0x09A70730, its state at `+0x1C`): the net's bring-up, then a scan
 *   (`sceNetAdhocctlScan`, as an op of the net manager EU 0x09997048 started
 *   by EU 0x08899874), and only once that's done the list (state 5).
 * - The scan's end (EU 0x088B0724) builds the table of the 24 halls (EU
 *   0x09A28950, 16 bytes each): each one's group name, "MHP2Q0" and its
 *   number from 00 ("MHP2Q000"), then sets `+0xC` of each hall whose group
 *   `sceNetAdhocctlGetScanInfo` lists. A group exists while anyone is in it.
 *   The scan's entries hold a group's name and a BSSID, but no count of its
 *   players, on PPSSPP's ad hoc server as on a PSP.
 * - The list's draw (EU 0x09A78F30, every frame of state 5) puts a window up
 *   (EU 0x0882DCA8, x 0x4D, width 0x146), then for each row gets its name
 *   with `name(hud, row, text)` (EU 0x08832884: "%s %s" of the label and the
 *   row's number + 1, "%02d") into a 32-byte buffer on its stack, and prints
 *   it with `print(printer, x, y, "%s", text)` (EU 0x08891474, the printer at
 *   `*0x08A631A8`). Rows 0-11 are the left column, 12-23 the right; the
 *   cursor's arrow and both columns' x are halfwords at EU 0x09B03E74 (text,
 *   left), 0x09B03E7A (arrow, left), 0x09B03E7C (text, right) and 0x09B03E7E
 *   (arrow, right), which only this draw reads.
 *
 * - Each frame `lobby_task` checks the net manager's failure byte (`+0x1AFC`,
 *   the manager at `*0x09A0B544`): set, it shows the communication error,
 *   `message(texts, id)` (EU 0x09A7B790, the id at EU 0x09B052F2), and walks
 *   the hunter out of the hall (or back to the Training School's menu). The
 *   net's teardown clears the byte, so the next try scans again.
 *
 * The blob takes the scan's `sceNetAdhocctlGetScanInfo`: a scan that doesn't
 * list Whetstone's beacon group (`docs/online-play.md`) lists no halls and
 * sets the failure byte, and the error's text says to pick Whetstone's server.
 * It takes the name call and adds the mark to the name of a hall whose
 * group was found. The list is too tight for it (the left column's names end
 * just short of the right column's arrow), so the window grows to 64-416 and
 * the columns move 8 apart each way.
 *
 * The game asks its net code for the network with `begin(1, product)` (EU
 * 0x088ACC60, the call at EU 0x088ADD98), with the disc's own product code;
 * the blob passes Whetstone's instead, so the ad hoc server keeps every
 * Whetstone disc, EU, US, JP or FUC, apart from the game's own.
 *
 * As a quest departs, `meet(session)` (EU 0x088A748C) connects the party's
 * hunters to each other, trying each for a minute. The blob goes before it
 * and has the link to a hunter who has left the group fail after about 4 seconds
 * (`docs/online-play.md`, "A hunter who leaves as the quest departs").
 *
 * Every disc, at its own addresses (`village-ghosts.ts`'s `site`), checked by
 * EU's words with addresses masked; the globals, the window and the columns
 * are read from the disc's own words, so the list widens from its own size
 * (JP's list is narrower than EU's).
 */
import { decodeObjects } from "../blob/link.js";
import { HALL_MARKS_OBJECTS } from "../blob/hall-marks-object.js";
import type { GameData } from "../game/load.js";
import type { Edits } from "../edits.js";
import type { LoaderFeature } from "../mods.js";
import type { HookCall } from "./game-hooks.js";
import { findImports } from "./code-loader.js";
import { codeSegment, hiLo, jalTo, luiLwAddress } from "./mips.js";
import {
  findGhostNet,
  NET_CODE,
  netExterns,
  netShareObjects,
  onlinePartReport,
  sameCode,
  site,
  wordsOf,
  type Sites,
} from "./village-ghosts.js";

/** `name(hud, row, text)`, by its first words. */
const NAME = site(0x08832884, 0x08832884, 0x088329ac);
const NAME_WORDS = [0x27bdffe0, 0xafbf000c, 0xafb10008, 0xafb00004] as const;
/** The list draw's call of it, in `lobby_task`. */
const NAME_CALL = site(0x09a79054, 0x09a79154, 0x09a742d8);
/** `print(printer, x, y, format, ...)`, by its first words. */
const PRINT = site(0x08891474, 0x08891474, 0x08890f34);
const PRINT_WORDS = [0x27bdfca0, 0xafbf000c, 0xafb20008] as const;
/**
 * The list's draw, where it loads the columns' x and then the printer (EU
 * 0x08A631A8): `lui $v0, 0x9B0; lh $v0, 0x3E76($v0)` (the left arrow's x,
 * 2 into the columns), then the printer's `lui $v0, 0x8A6; lw $a0,
 * 0x31A8($v0)` 0x14 on.
 */
const PRINTER_LOAD = site(0x09a790b8, 0x09a791b8, 0x09a7433c);
const PRINTER_WORDS = [0x3c0208a6, 0x8c4431a8] as const;
const COLUMNS_LOAD = -0x14;
const COLUMNS_WORDS = [0x3c0209b0, 0x84423e76] as const;
/**
 * The columns' halfwords, from the loaded one − 2: [offset, how far ours
 * moves]. The left text and arrow go 8 left, the right's 8 right.
 */
const COLUMNS = [
  [0, -8], // left text
  [6, -8], // left arrow
  [8, 8], // right text
  [10, 8], // right arrow
] as const;
/** The halls' table, as the scan's end clears it (`lui $a0, 0x9A3; addiu $a0, -0x76B0`). */
const TABLE = site(0x088b0748, 0x088b0748, 0x088b34e0);
const TABLE_WORDS = [0x3c0409a3, 0x24848950] as const;
/** A found hall: `addiu $v0, -0x7AE4` (the table's 0xC − 0x440), then `sb $a0, 0x440($v0)` four words on. */
const FOUND = site(0x088b0850, 0x088b0850, 0x088b35e8);
const FOUND_WORDS = [0x2442851c, 0, 0, 0, 0xa0440440] as const;
/**
 * The list's window: `addiu $a1, $zero, x; addiu $a2, $zero, y; addiu $a3,
 * $zero, width; addiu $t0, $zero, height` (EU 0x4D, 6, 0x146, 0x104). Ours
 * is 13 further left and 26 wider.
 */
const WINDOW = site(0x09a78f80, 0x09a79080, 0x09a74208);
const WINDOW_WORDS = [0x2405004d, 0x24060006, 0x24070146, 0x24080104] as const;
const WIDER = 13;
/** The legend's place: 136 left of the window's right edge, 17 above its bottom (EU 280, 249). */
const LEGEND_LEFT = 136;
const LEGEND_UP = 17;

/**
 * The list's heading, `message(texts, id)` with the id's `lui $v0, hi` before
 * and `lhu $a1, lo($v0)` in its slot, this far past the window's words (EU
 * 0x09A78FD4, the id at EU 0x09B052F6). Its text goes to a centred,
 * two-line print (EU 0x08827918).
 */
const HEADING_CALL = 0x54;
const LUI_V0 = 0x3c020000;
const LHU_A1_V0 = 0x94450000;
/** `sceNetAdhocctlGetPeerList`: the game reads the peer list at two calls (EU 0x088B0628, 0x088B0674), for the size and then the list. */
export const PEER_LIST_NID = 0xe162cb14;
const PEER_LIST_CALLS = 2;
/** `sceUtilityNetconfInitStart`: the net code's one call (EU 0x088AC494) starts the dialog that connects. */
const NETCONF_NID = 0x4db1e739;

/** The scan's end's `jal sceNetAdhocctlGetScanInfo`. */
const SCAN_INFO_CALL = site(0x088b07f8, 0x088b07f8, 0x088b3590);
const SCAN_INFO_NID = 0x81aee1be;
/** The hall's `jal begin` with its product code: `lui $a1, hi; addiu $a0, $zero, 1; jal begin; addiu $a1, lo`. */
const BEGIN_CALL = site(0x088add98, 0x088add98, 0x088b0b30);
/** The net manager's global (EU 0x09A0B544), as `lobby_task` reads its failure byte: `lui $v0, 0x9A1; lw $a0, -0x4ABC($v0); lbu $v0, 0x1AFC($a0)`. */
const NET_FAILED = site(0x09a707cc, 0x09a708cc, 0x09a6ba54);
const NET_WORDS = [0x3c0209a1, 0x8c44b544, 0x90821afc] as const;
/**
 * `message(texts, id)`, and `lobby_task`'s calls of it for the communication
 * error, each with `lhu $a1, 0x52F2($v0)` in its slot: the Online Gathering
 * Hall's (EU 0x09A70814, 0x09A70A30) and two others of `lobby_task`'s. The
 * Training School's Group Training shows its error another way, so it keeps
 * the game's own text (`docs/village-ghosts.md`).
 */
const MESSAGE = site(0x09a7b790, 0x09a7b890, 0x09a769c8);
const MESSAGE_CALLS = {
  eu: [0x09a6def0, 0x09a6febc, 0x09a70814, 0x09a70a30],
  us: [0x09a6dff0, 0x09a6ffbc, 0x09a70914, 0x09a70b30],
  jp: [0x09a69178, 0x09a6b144, 0x09a6ba9c, 0x09a6bcb8],
} as const;
const MESSAGE_ID = 0x944552f2;
/** From the third of those calls to the one for a hall that's full, and its id's load. */
const FULL_CALL = 0x63c;
const FULL_ID = 0x944552f4;

/**
 * `meet(session)`, a step of the party's connects to each other as it leaves on a quest, its one
 * call, and where it takes the links' table (EU 0x09A11EF0): `lui $s0, 0x9A1; addiu $s0, 0x1EF0`.
 */
const MEET = site(0x088a748c, 0x088a748c, 0x088aa310);
const MEET_WORDS = [0x27bdffc0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000] as const;
const MEET_CALL = 0x318;
const LINKS_LOAD = 0x3c;
const LINKS_WORDS = [0x3c1009a1, 0x26101ef0] as const;
/** The minute a link is tried for: `lwc1 $f2, 8($s0); lwc1 $f1, 0x134($s2)`, from its start. */
const LINK_WAIT = 0xf4;
const LINK_WAIT_WORDS = [0xc6020008, 0xc6410134] as const;

interface Found {
  externs: Record<string, number>;
  calls: HookCall[];
  /** The edits that widen the list: [lobby address, word or halfword, bytes]. */
  widen: [number, number, 2 | 4][];
}

/** The net manager's global (EU 0x09A0B544), from `lobby_task`'s check of its failure byte, or why not. */
export function findNetManager(game: GameData): number | string {
  const { reader, loadBase } = game.lobbyTask.ovl;
  const lobby = wordsOf(reader.buf, loadBase);
  const net = NET_FAILED[game.region];
  if (!sameCode(lobby, net, NET_WORDS)) return "the hall's net check doesn't match";
  return luiLwAddress(lobby(net), lobby(net + 4));
}

export function findHallMarks(game: GameData): Found | string {
  const r = game.region;
  const at = (s: Sites) => s[r];
  const { reader, loadBase } = game.lobbyTask.ovl;
  const lobby = wordsOf(reader.buf, loadBase);
  const elf = game.eboot;
  const segment = codeSegment(elf);
  if (!segment) return "the EBOOT isn't an ELF";
  const word = wordsOf(elf.subarray(segment.offset), segment.vaddr);
  if (!sameCode(word, at(NAME), NAME_WORDS)) return "the hall's name doesn't match";
  if (!sameCode(word, at(PRINT), PRINT_WORDS)) return "the text print doesn't match";
  if (!sameCode(word, at(TABLE), TABLE_WORDS)) return "the halls' table doesn't match";
  const found = at(FOUND);
  if (!sameCode(word, found, [FOUND_WORDS[0]]) || word(found + 16) !== FOUND_WORDS[4])
    return "the halls' table doesn't match";
  if (lobby(at(NAME_CALL)) !== jalTo(at(NAME))) return "the list's name call doesn't match";
  const printer = at(PRINTER_LOAD);
  if (!sameCode(lobby, printer, PRINTER_WORDS)) return "the list's printer doesn't match";
  const columnsLoad = printer + COLUMNS_LOAD;
  if (!sameCode(lobby, columnsLoad, COLUMNS_WORDS)) return "the list's columns don't match";
  const columns = luiLwAddress(lobby(columnsLoad), lobby(columnsLoad + 4)) - 2;
  if (columns < loadBase || columns + 12 > loadBase + reader.buf.length)
    return "the list's columns don't match";
  const column = (offset: number) => reader.buf.readInt16LE(columns + offset - loadBase);
  // Each arrow a little left of its text, the right column right of the left.
  for (const [text, arrow] of [
    [0, 6],
    [8, 10],
  ] as const) {
    const gap = column(text) - column(arrow);
    if (gap < 8 || gap > 24) return "the list's columns don't match";
  }
  if (column(8) - column(0) < 0x40) return "the list's columns don't match";
  const window = at(WINDOW);
  if (!sameCode(lobby, window, WINDOW_WORDS)) return "the list's window doesn't match";
  const imm = (a: number) => lobby(a) & 0xffff;
  const [x, y, width, height] = [0, 4, 8, 12].map((k) => imm(window + k)) as [
    number,
    number,
    number,
    number,
  ];
  const imports = findImports(elf, segment);
  const scanInfo = imports.get(SCAN_INFO_NID);
  if (scanInfo === undefined || word(at(SCAN_INFO_CALL)) !== jalTo(scanInfo))
    return "the scan's list call doesn't match";
  const callsOf = (target: number) => {
    const jal = jalTo(target);
    const out: number[] = [];
    for (let a = segment.vaddr; a < segment.vaddr + segment.size; a += 4)
      if (word(a) === jal) out.push(a);
    return out;
  };
  const peerList = imports.get(PEER_LIST_NID);
  const peerListCalls = peerList === undefined ? [] : callsOf(peerList);
  if (peerListCalls.length !== PEER_LIST_CALLS) return "the hall's peer list calls don't match";
  const netconf = imports.get(NETCONF_NID);
  const netconfCalls = netconf === undefined ? [] : callsOf(netconf);
  if (netconfCalls.length !== 1) return "the connect's dialog call doesn't match";
  const begin = NET_CODE.rf_ghost_begin[0][r];
  const beginCall = at(BEGIN_CALL);
  if (
    word(beginCall) !== jalTo(begin) ||
    word(beginCall - 4) !== 0x24040001 ||
    !sameCode(word, beginCall - 8, [0x3c05089b]) ||
    !sameCode(word, beginCall + 4, [0x24a52840])
  )
    return "the net's product code doesn't match";
  const net = at(NET_FAILED);
  if (!sameCode(lobby, net, NET_WORDS)) return "the hall's net check doesn't match";
  const message = at(MESSAGE);
  if (
    !MESSAGE_CALLS[r].every(
      (a) => lobby(a) === jalTo(message) && sameCode(lobby, a + 4, [MESSAGE_ID]),
    )
  )
    return "the hall's error message doesn't match";
  const full = MESSAGE_CALLS[r][2] + FULL_CALL;
  if (
    lobby(full) !== jalTo(message) ||
    !sameCode(lobby, full + 4, [FULL_ID]) ||
    (lobby(full - 4) & 0xffff0000) >>> 0 !== LUI_V0
  )
    return "the full hall's message doesn't match";
  const meet = at(MEET);
  const meetCall = meet + MEET_CALL;
  const links = meet + LINKS_LOAD;
  if (
    !sameCode(word, meet, MEET_WORDS) ||
    !sameCode(word, links, LINKS_WORDS) ||
    !LINK_WAIT_WORDS.every((w, k) => word(meet + LINK_WAIT + k * 4) === w) ||
    word(meetCall) !== jalTo(meet)
  )
    return "the party's connects don't match";
  const heading = window + HEADING_CALL;
  if (
    lobby(heading) !== jalTo(message) ||
    (lobby(heading - 4) & 0xffff0000) >>> 0 !== LUI_V0 ||
    (lobby(heading + 4) & 0xffff0000) >>> 0 !== LHU_A1_V0
  )
    return "the list's heading doesn't match";
  const left = x - WIDER;
  const wide = width + 2 * WIDER;
  return {
    externs: {
      rf_hall_name: at(NAME),
      rf_hall_table: luiLwAddress(word(at(TABLE)), word(at(TABLE) + 4)),
      rf_hall_print: at(PRINT),
      rf_hall_printer: luiLwAddress(lobby(printer), lobby(printer + 4)),
      rf_hall_scan_info: scanInfo,
      rf_hall_message: message,
      rf_hall_heading_id: luiLwAddress(lobby(heading - 4), lobby(heading + 4)),
      rf_hall_full_id: luiLwAddress(lobby(full - 4), lobby(full + 4)),
      rf_hall_peer_list: peerList!,
      rf_hall_netconf: netconf!,
      rf_hall_net: luiLwAddress(lobby(net), lobby(net + 4)),
      rf_hall_begin: begin,
      rf_hall_meet: meet,
      rf_hall_links: hiLo(word(links), word(links + 4)),
      // Numbers, not addresses: the blob reads them as such.
      rf_hall_legend_x: left + wide - LEGEND_LEFT,
      rf_hall_legend_y: y + height - LEGEND_UP,
    },
    calls: [
      { call: at(NAME_CALL), target: at(NAME), overlay: game.lobbyTask },
      { call: at(SCAN_INFO_CALL), target: scanInfo },
      { call: beginCall, target: begin },
      ...MESSAGE_CALLS[r].map((call) => ({ call, target: message, overlay: game.lobbyTask })),
      { call: heading, target: message, overlay: game.lobbyTask },
      ...peerListCalls.map((call) => ({ call, target: peerList! })),
      { call: netconfCalls[0]!, target: netconf! },
      { call: meetCall, target: meet },
    ],
    widen: [
      [window, ((lobby(window) & 0xffff0000) | left) >>> 0, 4],
      [window + 8, ((lobby(window + 8) & 0xffff0000) | wide) >>> 0, 4],
      ...COLUMNS.map(([offset, move]): [number, number, 2] => [
        columns + offset,
        column(offset) + move,
        2,
      ]),
    ],
  };
}

/** Widens the list's window and moves its columns apart, for the marks. */
function widen(game: GameData, edits: Edits, found: Found): void {
  const lobby = edits.overlay(game.lobbyTask);
  const base = game.lobbyTask.ovl.loadBase;
  for (const [at, value, bytes] of found.widen) {
    if (bytes === 4) lobby.writeUInt32LE(value, at - base);
    else lobby.writeInt16LE(value, at - base);
  }
}

const TITLE = "Online Gathering Hall";

export const hallMarks: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["online.play"],
  prepare: ({ game, edits }) => {
    const found = findHallMarks(game);
    if (typeof found === "string") return found;
    const net = findGhostNet(game);
    if (typeof net === "string") return net;
    return {
      objects: [...decodeObjects(HALL_MARKS_OBJECTS), ...netShareObjects()],
      externs: { ...found.externs, ...netExterns(net) },
      // Appended to the loader's other calls, so none of their sites move: the blob knows it by its target.
      calls: found.calls,
      finish: (applied, inMenu) => {
        if (applied && inMenu) widen(game, edits, found);
        return onlinePartReport(
          TITLE,
          "The Online Gathering Hall opens only on Whetstone's ad hoc server, and its list shows who is in each hall and who is out on a quest.",
          applied,
          inMenu,
        );
      },
    };
  },
};
