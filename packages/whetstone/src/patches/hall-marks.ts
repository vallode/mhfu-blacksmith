/**
 * The Online Gathering Hall, with the Online setting (`online.play`): it
 * opens only on Whetstone's ad hoc server or a local one; its list of halls is the blob's
 * own, with a dot for each hunter and the hunters and quests of the hall under
 * the cursor beside it, from the roster Whetstone's server adds to the scan;
 * SELECT scans again; and joining a listed hall skips the connect's search
 * (JOIN_ADHOC). `docs/online-hall.md` has the details. The blob code is
 * `blob/hall-marks.c`, on calls of hook 8.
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
 * - In state 5 `lobby_task` moves the list's cursor and takes its buttons,
 *   then draws it (`draw(object, cursor)`, EU 0x09A78F30, called at EU
 *   0x09A70DC4). Two more calls (EU 0x09A63530, 0x09A7070C) draw the same list.
 * - State 3, before the list, clears the net (`reset`, EU 0x088988EC) and
 *   starts the scan; state 4 waits for its busy bit (`+0x12C0`) to clear.
 * - Each frame `lobby_task` checks the net manager's failure byte (`+0x1AFC`,
 *   the manager at `*0x09A0B544`): set, it shows the communication error,
 *   `message(texts, id)` (EU 0x09A7B790, the id at EU 0x09B052F2), and walks
 *   the hunter out of the hall (or back to the Training School's menu). The
 *   net's teardown clears the byte, so the next try scans again.
 *
 * The blob takes the scan's `sceNetAdhocctlGetScanInfo`: a scan that doesn't
 * list Whetstone's beacon group (`docs/online-play.md`) lists no halls and
 * sets the failure byte, and the error's text says to pick Whetstone's server.
 * It draws the list in the game's place, and with SELECT makes state 3's two
 * calls itself with the list still up.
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
 * EU's words with addresses masked; the globals are read from the disc's own
 * words.
 */
import { decodeObjects } from "../blob/link.js";
import { HALL_MARKS_OBJECTS } from "../blob/hall-marks-object.js";
import type { GameData } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { HookCall, HookSites } from "./game-hooks.js";
import { findImports } from "./code-loader.js";
import { findTextExterns } from "./hud-text.js";
import {
  codeSegment,
  findUnique,
  hiLo,
  jalTo,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  op,
} from "./mips.js";
import { findSpriteExterns } from "./monster-hp.js";
import { findSoundExterns } from "./send-all.js";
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
import { FRAME_SIGNATURE, TITLE_BAR_SIGNATURE } from "./weapon-tree.js";

/** The list's draw, `draw(object, cursor)`: by its first words, and where it takes the HUD (EU 0x089CBBEC): `lui $v0, 0x89D; lw $s0, -0x4414($v0)`. */
const DRAW = site(0x09a78f30, 0x09a79030, 0x09a741b8);
const DRAW_WORDS = [0x27bdffc0, 0xafbf001c, 0xafb40018, 0xafb30014] as const;
const DRAW_HUD = 0x1c;
const DRAW_HUD_WORDS = [0x3c02089d, 0x8c50bbec] as const;
/**
 * Its calls: the hall's own, each frame its state (`+0x1C` of the object) is
 * 5, this far past the net's check (EU 0x09A70DC4), and two more of the
 * same list.
 */
const DRAW_CALLS = 3;
const LIST_CALL = 0x5f8;
/**
 * The hall's state 3, this far past the same check: `reset(net)` (EU
 * 0x088988EC, which clears the net's bits and its failure), then `scan(net,
 * 0)` (EU 0x08899874: "MHP2Q0", or "MHP2A0" with 1), which sets the net's
 * busy bit (`+0x12C0`, 1) until the scan's end.
 */
const RESET_CALL = 0x220;
const SCAN_CALL = 0x230;
/** The halls' table, as the scan's end clears it (`lui $a0, 0x9A3; addiu $a0, -0x76B0`). */
const TABLE = site(0x088b0748, 0x088b0748, 0x088b34e0);
const TABLE_WORDS = [0x3c0409a3, 0x24848950] as const;
/** A found hall: `addiu $v0, -0x7AE4` (the table's 0xC − 0x440), then `sb $a0, 0x440($v0)` four words on. */
const FOUND = site(0x088b0850, 0x088b0850, 0x088b35e8);
const FOUND_WORDS = [0x2442851c, 0, 0, 0, 0xa0440440] as const;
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
const LUI_V0 = 0x3c020000;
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
}

/** The net manager's global (EU 0x09A0B544), from `lobby_task`'s check of its failure byte, or why not. */
export function findNetManager(game: GameData): number | string {
  const { reader, loadBase } = game.lobbyTask.ovl;
  const lobby = wordsOf(reader.buf, loadBase);
  const net = NET_FAILED[game.region];
  if (!sameCode(lobby, net, NET_WORDS)) return "the hall's net check doesn't match";
  return luiLwAddress(lobby(net), lobby(net + 4));
}

export function findHallMarks(game: GameData, sites: HookSites): Found | string {
  const r = game.region;
  const at = (s: Sites) => s[r];
  const { reader, loadBase } = game.lobbyTask.ovl;
  const lobby = wordsOf(reader.buf, loadBase);
  const elf = game.eboot;
  const segment = codeSegment(elf);
  if (!segment) return "the EBOOT isn't an ELF";
  const word = wordsOf(elf.subarray(segment.offset), segment.vaddr);
  if (!sameCode(word, at(TABLE), TABLE_WORDS)) return "the halls' table doesn't match";
  const found = at(FOUND);
  if (!sameCode(word, found, [FOUND_WORDS[0]]) || word(found + 16) !== FOUND_WORDS[4])
    return "the halls' table doesn't match";
  const draw = at(DRAW);
  if (!sameCode(lobby, draw, DRAW_WORDS) || !sameCode(lobby, draw + DRAW_HUD, DRAW_HUD_WORDS))
    return "the list doesn't match";
  const drawCalls: number[] = [];
  for (let a = loadBase; a + 4 <= loadBase + reader.buf.length; a += 4)
    if (lobby(a) === jalTo(draw)) drawCalls.push(a);
  const listCall = at(NET_FAILED) + LIST_CALL;
  if (drawCalls.length !== DRAW_CALLS || !drawCalls.includes(listCall))
    return "the list's calls don't match";
  const callee = (a: number) => (op(lobby(a)) === 3 ? jumpTarget(lobby(a), a) : null);
  const reset = callee(at(NET_FAILED) + RESET_CALL);
  const scan = callee(at(NET_FAILED) + SCAN_CALL);
  if (reset === null || scan === null) return "the hall's scan doesn't match";
  const [titleBar, frame] = findUnique(
    elf,
    segment,
    [TITLE_BAR_SIGNATURE, FRAME_SIGNATURE],
    maskImmediates,
  );
  if (titleBar == null || frame == null) return "the HUD's windows don't match";
  const text = findTextExterns(elf, sites);
  if (typeof text === "string") return text;
  const sound = findSoundExterns(elf, segment);
  if (typeof sound === "string") return sound;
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
  return {
    externs: {
      rf_hall_table: luiLwAddress(word(at(TABLE)), word(at(TABLE) + 4)),
      rf_hall_scan_info: scanInfo,
      rf_hall_message: message,
      rf_hall_full_id: luiLwAddress(lobby(full - 4), lobby(full + 4)),
      rf_hall_peer_list: peerList!,
      rf_hall_netconf: netconf!,
      rf_hall_net: luiLwAddress(lobby(net), lobby(net + 4)),
      rf_hall_begin: begin,
      rf_hall_meet: meet,
      rf_hall_links: hiLo(word(links), word(links + 4)),
      rf_printer: text.rf_printer!,
      rf_print: text.rf_print!,
      rf_fill: text.rf_fill!,
      rf_town_hud: luiLwAddress(lobby(draw + DRAW_HUD), lobby(draw + DRAW_HUD + 4)),
      rf_sound: sound.rf_sound!,
      rf_sound_object: sound.rf_sound_object!,
      // Without them a quest shows no monster.
      ...findSpriteExterns(elf, segment),
      rf_hall_draw: draw,
      rf_hall_frame: frame,
      rf_hall_title_bar: titleBar,
      rf_hall_net_reset: reset,
      rf_hall_net_scan: scan,
    },
    calls: [
      ...drawCalls.map((call) => ({
        call,
        target: draw,
        overlay: game.lobbyTask,
        ...(call === listCall && { site: "rf_hall_list_site" }),
      })),
      { call: at(SCAN_INFO_CALL), target: scanInfo },
      { call: beginCall, target: begin },
      ...MESSAGE_CALLS[r].map((call) => ({ call, target: message, overlay: game.lobbyTask })),
      ...peerListCalls.map((call) => ({ call, target: peerList! })),
      { call: netconfCalls[0]!, target: netconf! },
      { call: meetCall, target: meet },
    ],
  };
}

const TITLE = "Online Gathering Hall";

export const hallMarks: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["online.play"],
  prepare: ({ game, sites }) => {
    if (typeof sites === "string") return sites;
    const found = findHallMarks(game, sites);
    if (typeof found === "string") return found;
    const net = findGhostNet(game);
    if (typeof net === "string") return net;
    return {
      objects: [...decodeObjects(HALL_MARKS_OBJECTS), ...netShareObjects()],
      externs: { ...found.externs, ...netExterns(net) },
      // Appended to the loader's other calls, so none of their sites move: the blob knows it by its target.
      calls: found.calls,
      finish: (applied, inMenu) =>
        onlinePartReport(
          TITLE,
          "The Online Gathering Hall opens only on Whetstone's ad hoc server or on a LAN. On Whetstone's, its list shows who is in each hall and who is out on a quest, and can be refreshed.",
          applied,
          inMenu,
        ),
    };
  },
};
