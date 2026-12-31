/**
 * Hunt rejoin (for testing in game, `ModsOptions.huntRejoin`): a party that a
 * lost connection split in two is put back together in the middle of its
 * quest. The blob code is `blob/hunt-rejoin.c`; `docs/hunt-rejoin.md` has the
 * design, and what's left before players can have it.
 *
 * What the game does (EU addresses; the EBOOT's code is the same on every
 * disc but for where it is):
 *
 * - A party's session (0x09A1D5D0) is set up as a quest departs (0x088A9914)
 *   with each member's MAC, and connects each to each (`meet`, 0x088A748C, a
 *   step at a time over the table at 0x09A11EF0). Member n has a socket at
 *   `+0x8` and a state at `+0x68`: 3 there, 4 between areas, 6 gone.
 * - A member goes to 6 when their link breaks or they've been silent too long
 *   (0x088A920C), or when another member says so: everyone sends their view of
 *   all the states every second or two, and a 6 in it is taken over (0x088A8570, called at
 *   0x088A8958). Nothing sets a 6 back.
 * - The quest then empties that player's record (its first byte alone: their
 *   gear stays), frees their files and puts their unit away (0x088ABE58),
 *   at once or after it has faded out.
 * - The Gathering Hall makes a unit for a hunter who comes in: it loads their
 *   files, then `create`s it (`lobby_task`, 0x09A7D598). Those routines are the
 *   EBOOT's, shared with quests, which make every unit with them at the start
 *   (`game_task`, 0x09A62878).
 * - Everything a quest counts is said to the others in messages of 12 bytes,
 *   which one routine reads (`hear`, 0x088702F0). Each only moves a count on:
 *   the clock down, a monster to slain, a goal to met.
 */
import { decodeObjects } from "../blob/link.js";
import { HUNT_REJOIN_OBJECTS } from "../blob/hunt-rejoin-object.js";
import type { GameData } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { findImports } from "./code-loader.js";
import type { LoaderCall } from "./game-hooks.js";
import { findTextExterns } from "./hud-text.js";
import { findWho } from "./hunter-marks.js";
import {
  codeSegment,
  findUnique,
  hiLo,
  jalTo,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  masked,
  segmentWords,
} from "./mips.js";
import { findNetSend } from "./net-send.js";
import { ADHOC_STAT } from "./more-imports.js";
import { findCaptureExterns, findMonsterExterns } from "./monster-hp.js";
import {
  findGhostNet,
  netExterns,
  netShareObjects,
  sameCode,
  site,
  wordsOf,
} from "./village-ghosts.js";

const TITLE = "Hunt rejoin (testing)";

/** The session's setup, where it clears it and what each member has sent: `lui $a0; addiu $a0` each. */
const SETUP = site(0x088a9914, 0x088a9914, 0x088ac798);
const SETUP_SESSION = 0x38;
const SETUP_SESSION_WORDS = [0x3c0409a2, 0x2484d5d0, 0x00002821, 0, 0x24060158] as const;
const SETUP_STORES = 0x4c;
const SETUP_STORES_WORDS = [0x3c0409a2, 0x2484d59c, 0x00002821, 0, 0x24060030] as const;
/** `meet` and its table, as in hall-marks.ts. */
const MEET = site(0x088a748c, 0x088a748c, 0x088aa310);
const MEET_LINKS = 0x3c;
const MEET_LINKS_WORDS = [0x3c1009a1, 0x26101ef0] as const;
const GOSSIP = site(0x088a8570, 0x088a8570, 0x088ab3f4);
const GOSSIP_CALL = site(0x088a8958, 0x088a8958, 0x088ab7dc);

/** The unit manager's freeing of a player's motions: `lui $v0; lw $a0; j free; addiu $a1, $a1, 1`. */
const UNMOTION = site(0x088dbe70, 0x088dbe70, 0x088de7b8);
const UNMOTION_WORDS = [0x3c0209a5, 0x8c44f0d0, 0, 0x24a50001] as const;

/** Those the blob calls, by their first words. */
const ROUTINES = {
  rf_rejoin_meet: [MEET, [0x27bdffc0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000]],
  rf_rejoin_close: [
    site(0x088aae10, 0x088aae10, 0x088adc94),
    [0x27bdfff0, 0xafbf000c, 0xafb00008, 0x3c0209a2, 0x8c43d728, 0x24020001],
  ],
  rf_rejoin_unload: [
    site(0x088db534, 0x088db534, 0x088dde7c),
    [
      0x27bdfff0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000, 0x00808821, 0x00a08021,
      0x00009021,
    ],
  ],
  rf_rejoin_motions: [
    site(0x088dbd98, 0x088dbd98, 0x088de6e0),
    [0x27bdfff0, 0xafbf000c, 0xafb00008, 0x3c03089d, 0x8c64c438, 0x00a08021, 0x001018c0],
  ],
  rf_rejoin_pending: [
    site(0x088ddf10, 0x088ddf10, 0x088e11f8),
    [0x00051840, 0x00651821, 0x00031880, 0x00831821, 0x94640000, 0x30830001],
  ],
  rf_rejoin_hear: [
    site(0x088702f0, 0x088702f0, 0x088702e8),
    [
      0x27bdffe0, 0xafbf001c, 0xafb10018, 0xafb00014, 0x90c30000, 0x00808821, 0x2c610016,
      0x1020012c,
    ],
  ],
  rf_rejoin_gear: [
    site(0x088dbbbc, 0x088dbbbc, 0x088de504),
    [
      0x27bdffd0, 0xafbf002c, 0xafb70028, 0xafb60024, 0xafb50020, 0xafb4001c, 0xafb30018,
      0xafb20014, 0xafb10010, 0xafb0000c, 0x3c02089d, 0x8c52c438,
    ],
  ],
  rf_rejoin_destroy: [
    site(0x088dba0c, 0x088dba0c, 0x088de354),
    [
      0x27bdfff0, 0xafbf000c, 0xafb10008, 0x00051080, 0x00441021, 0xafb00004, 0x8c50000c,
      0x2451000c,
    ],
  ],
  rf_rejoin_create: [
    site(0x088db608, 0x088db608, 0x088ddf50),
    [
      0x27bdffe0, 0xafbf001c, 0xafb40018, 0xafb30014, 0xafb20010, 0xafb1000c, 0x00a08821,
      0x2402ffff, 0xafb00008, 0x16220008, 0x00809021,
    ],
  ],
} as const;

/** Starting ad hoc again (PPSSPP's relay), by NID. */
const IMPORTS = {
  rf_rejoin_adhoc_init: 0xe1d621d7, // sceNetAdhocInit
  rf_rejoin_adhoc_term: 0xa62c6f57, // sceNetAdhocTerm
} as const;

/** A monster's settling of who runs it (`game_task`, EU 0x09AC6EF8), to its claim: `li $a1, 4`, and the send. */
const SETTLE = [
  0x27bdffe0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000, 0x8c830638, 0x30630002, 0x0003182b,
  0x106000c8, 0x00809021, 0x924306db, 0x14600037, 0x00000000, 0x3c03089d, 0x8c65c438, 0x924406dc,
] as const;
/** A monster's packet to the monster in its slot (`game_task`, EU 0x09AB3540), to its call: `apply(m, player, packet)`. */
const RECEIVE = [
  0x27bdffe0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000, 0x00809021, 0x00a08821, 0x00c08021,
  0x27a4001e, 0x0e22ad40, 0x27a5001f, 0x92040004, 0x04820009, 0x00002021, 0x28830014, 0x54600004,
  0x00041880, 0x00002021, 0x10000003, 0x00000000, 0x00721821, 0x8c641220, 0x50800006, 0x93a4001f,
  0x02202821,
] as const;
const SETTLE_CLAIM = 46;
const SETTLE_SEND = 52;

export interface HuntRejoinSites {
  externs: Record<string, number>;
  calls: LoaderCall[];
}

export function findHuntRejoin(game: GameData): HuntRejoinSites | string {
  const r = game.region;
  const segment = codeSegment(game.eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const word = wordsOf(game.eboot.subarray(segment.offset), segment.vaddr);
  const externs: Record<string, number> = {};
  for (const [name, [at, words]] of Object.entries(ROUTINES)) {
    if (!sameCode(word, at[r], words)) return `${name} doesn't match`;
    externs[name] = at[r];
  }
  const imports = findImports(game.eboot, segment);
  for (const [name, nid] of Object.entries(IMPORTS)) {
    const stub = imports.get(nid);
    if (stub === undefined) return `the EBOOT doesn't import ${name}`;
    externs[name] = stub;
  }
  const setup = SETUP[r];
  const session = setup + SETUP_SESSION;
  const stores = setup + SETUP_STORES;
  const links = MEET[r] + MEET_LINKS;
  const free = UNMOTION[r];
  if (
    ![0, 1, 2, 4].every((k) => sameCode(word, session + k * 4, [SETUP_SESSION_WORDS[k]!])) ||
    ![0, 1, 2, 4].every((k) => sameCode(word, stores + k * 4, [SETUP_STORES_WORDS[k]!])) ||
    !sameCode(word, links, MEET_LINKS_WORDS)
  )
    return "the game's session with its party doesn't match";
  if (![0, 1, 3].every((k) => sameCode(word, free + k * 4, [UNMOTION_WORDS[k]!])))
    return "the hunters' motions don't match";
  const gossip = GOSSIP[r];
  const gossipCall = GOSSIP_CALL[r];
  if (word(gossipCall) !== jalTo(gossip)) return "the session's word of who's gone doesn't match";

  // A game that stands still without the relay can't be put back (net-send.ts has it play on).
  const waits = findNetSend(game.eboot);
  if (typeof waits === "string") return waits;

  const { reader, loadBase } = game.gameTask.ovl;
  const task = { offset: 0, vaddr: loadBase, size: reader.buf.length };
  const [settle] = findUnique(reader.buf, task, [masked(SETTLE)], maskImmediates);
  if (settle == null) return "this game's monster packets don't match";
  const at = segmentWords(reader.buf, task);
  const send = settle + SETTLE_SEND * 4;
  if (at(settle + SETTLE_CLAIM * 4) !== 0x24050004 || at(send) >>> 26 !== 3)
    return "this game's monster packets don't match";

  /** The one call of a function, between two addresses. */
  const callOf = (word: (at: number) => number, from: number, bytes: number, target: number) => {
    const calls: number[] = [];
    for (let a = from; a < from + bytes - 3; a += 4) if (word(a) === jalTo(target)) calls.push(a);
    return calls.length === 1 ? calls[0]! : undefined;
  };
  // A monster's every frame, and each message about the quest.
  const settles = callOf(at, loadBase, reader.buf.length, settle);
  if (settles === undefined) return "this game's monsters don't settle who runs them as expected";
  const hear = externs.rf_rejoin_hear!;
  const heard = callOf(word, segment.vaddr, segment.size, hear);
  if (heard === undefined) return "this game doesn't hear of its quest as expected";

  const [receive] = findUnique(reader.buf, task, [masked(RECEIVE)], maskImmediates);
  if (receive == null) return "this game's monster packets don't match";
  const apply = receive + RECEIVE.length * 4;
  if (at(apply) >>> 26 !== 3) return "this game's monster packets don't match";

  return {
    externs: {
      ...externs,
      rf_rejoin_session: hiLo(word(session), word(session + 4)),
      rf_rejoin_stores: hiLo(word(stores), word(stores + 4)),
      rf_rejoin_links: hiLo(word(links), word(links + 4)),
      rf_rejoin_unmotion: free,
      rf_rejoin_files: luiLwAddress(word(free), word(free + 4)),
      rf_rejoin_monster: jumpTarget(at(send), send),
    },
    calls: [
      { call: gossipCall, target: gossip, site: "rf_rejoin_gossip_site" },
      {
        call: apply,
        target: jumpTarget(at(apply), apply),
        site: "rf_rejoin_packet_site",
        overlay: game.gameTask,
      },
      {
        call: settles,
        target: settle,
        site: "rf_rejoin_settle_site",
        overlay: game.gameTask,
      },
      { call: heard, target: hear, site: "rf_rejoin_news_site" },
    ],
  };
}

const report = (applied: boolean): Report => ({
  title: TITLE,
  notes: [
    applied
      ? "Online, a party split by a lost connection is put back together in its quest once everyone can be reached again."
      : "Not on this disc: the code loader isn't on it.",
  ],
  lines: [],
  summary: applied ? "Hunt rejoin: on (testing)" : "Hunt rejoin: not applied",
});

export const huntRejoin: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["online.play"],
  prepare: ({ game, sites }) => {
    if (typeof sites === "string") return sites;
    const found = findHuntRejoin(game);
    if (typeof found === "string") return found;
    const who = findWho(game);
    if (typeof who === "string") return who;
    const text = findTextExterns(game.eboot, sites);
    if (typeof text === "string") return text;
    const net = findGhostNet(game);
    if (typeof net === "string") return net;
    const { ovl } = game.gameTask;
    const monsters = findMonsterExterns(ovl.reader.buf, ovl);
    if (typeof monsters === "string") return monsters;
    const quest = findCaptureExterns(game.eboot, codeSegment(game.eboot)!, ovl.reader.buf, ovl);
    if (quest.rf_quest === undefined || quest.rf_spawn_record === undefined)
      return "this game's quest object doesn't match";
    return {
      objects: [...decodeObjects(HUNT_REJOIN_OBJECTS), ...netShareObjects()],
      externs: {
        ...found.externs,
        ...who.externs,
        rf_rejoin_plate: who.plate.start,
        rf_fill: text.rf_fill!,
        rf_window: text.rf_window!,
        rf_print: text.rf_print!,
        rf_printer: text.rf_printer!,
        ...netExterns(net),
        ...quest,
        rf_monsters: monsters.rf_monsters!,
        rf_game_task: monsters.rf_game_task!,
      },
      calls: found.calls,
      imports: ADHOC_STAT,
      finish: report,
    };
  },
};
