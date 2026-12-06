/**
 * Six hunters online (for testing, `ModsOptions.sixHunters`): a prototype
 * of more than four hunters in a Gathering Hall room and on its quests.
 * Needs `ModsOptions.online`, or the network is cut off.
 *
 * What the game does (EBOOT, EU addresses):
 *
 * - Joining a room (an ad hoc group, "Gathering Hall 01" and on), the game
 *   lists the group's other members (`sceNetAdhocctlGetPeerList`, EU
 *   0x088B0604 counts them) and, with four or more there already, leaves
 *   with error 0x8052, "Unable to enter because the room is full" (EU
 *   0x088AE324: `sltiu $v1, $v1, 4`).
 *
 * - The session (EU 0x09A1FDE0, 0x873C bytes, cleared whole when the
 *   network starts) holds the room's members at `+0xB8`: four records of
 *   0xC8 (MAC address, hunter name, ...). Its own fields follow at once, so
 *   the table can't grow in place. Code reaches the records only through
 *   `lui`/`addiu` pairs of the session's address (`-0x220`) or the table's
 *   (`-0x168`), in loops of `slti , 4`, and one routine clears a byte of
 *   each of the four by address.
 * - The net manager (EU 0x09997048) copies the present members to `+0x57C`
 *   (four records, the count at `+0xEE3`) and keeps a second list at
 *   `+0x89C`; its fields follow those too. Its routines reach them as
 *   immediate offsets from the manager's address plus `n * 0xC8`, and loop
 *   to the count.
 *
 * - The HUD's printer (EU 0x099712C0, `*0x08A631A8`, at the same address
 *   from the title screen on) copies each frame's text into a 0x3000-byte
 *   pool at `+0x22CF8` (0x09993FB8-0x09996FB8), right below the net
 *   manager. Its two copy loops stop at 0x3000 (`slti , 0x3000`, then the
 *   offset is set to 0x2FFE).
 *
 * The patch lets in up to five others, and moves the three tables, six
 * records each, to the pool's top 4 KB, whose loops now stop at 0x2000: the
 * manager's offsets only reach 32 KB, and nothing else near it is free. The
 * session's pairs get the new table's address and their loops a bound of
 * six, and the manager's offsets the new tables' distance from it. EU only, at fixed addresses each checked
 * against its word, for now: found with memory watches in PPSSPP while
 * five hunters joined a room.
 */
import type { Edits } from "../edits.js";
import type { GameData } from "../game/load.js";
import type { Report } from "../report.js";
import { addPlayers, findExtraHunter, shareTextures, type Pool } from "./extra-hunter.js";
import { codeSegment, maskImmediates } from "./mips.js";

/** Most hunters in a room. */
export const HUNTERS = 6;

/**
 * The room-full test: `lui $v1; lw $v1, count($v1); sltiu $v1, $v1, 4;
 * bnezl $v1; lw $ra; li $v1, 3; sb $v1, 0x21($s0); sb $zero, 0x22($s0);
 * li $v1, 0x8052` (immediates masked).
 */
const ROOM_FULL = [
  0x3c030000, 0x8c630000, 0x2c630000, 0x54600000, 0x8fbf0000, 0x24030000, 0xa2030000, 0xa2000000,
  0x34030000,
] as const;
const ROOM_FULL_TEST = 2;
const ROOM_FULL_ERROR = 0x34038052;
const FOUR = 0x2c630004;

/** The net manager. */
const NET = 0x09997048;
const RECORD = 0xc8;
const MEMBERS = RECORD * HUNTERS;
/** The printer's text pool, and how much of it the printer keeps: the rest holds the three tables. */
const POOL = 0x099712c0 + 0x22cf8;
const POOL_SIZE = 0x3000;
const POOL_KEPT = 0x2000;
/** The pool's copy loops' `slti , 0x3000` and `addiu , $zero, 0x2FFE`. */
const POOL_CAPS: readonly (readonly [number, number])[] = [
  [0x08891250, 0x28c63000],
  [0x088912a0, 0x28633000],
  [0x088947f0, 0x28633000],
  [0x08894844, 0x28633000],
];
const POOL_CLAMPS: readonly (readonly [number, number])[] = [
  [0x08891234, 0x24072ffe],
  [0x088912ac, 0x24032ffe],
  [0x088947fc, 0x24032ffe],
  [0x08894850, 0x24032ffe],
];
/** The table, after room for the session's fields below it (its pairs' `-0x220` base is `0xB8` under it). */
const SESSION_MEMBERS = POOL + POOL_KEPT + 0xb8;
const NET_MEMBERS = SESSION_MEMBERS + MEMBERS + 0x50;
const NET_SECOND = NET_MEMBERS + MEMBERS;
if (NET_SECOND + MEMBERS > POOL + POOL_SIZE)
  throw new Error("the member tables don't fit in the pool's top");
/** Where the old tables are, as offsets from their bases. */
const SESSION_AT = 0xb8;
const NET_AT = 0x57c;
const SECOND_AT = 0x89c;

/** The session's `lui`/`addiu` pairs, EU: `[lui, addiu, words]`, of the session (`-0x220`) or its table (`-0x168`). */
const SESSION_PAIRS: readonly (readonly [number, number, number, number])[] = [
  [0x088af090, 0x088af0a4, 0x3c1009a2, 0x2610fde0],
  [0x088af860, 0x088af870, 0x3c1109a2, 0x2631fde0],
  [0x088af8d0, 0x088af8dc, 0x3c1409a2, 0x2694fde0],
  [0x088af98c, 0x088af998, 0x3c1109a2, 0x2631fde0],
  [0x088af9c4, 0x088af9c8, 0x3c0209a2, 0x2442fde0],
  [0x088afa48, 0x088afa58, 0x3c1209a2, 0x2652fde0],
  [0x088afae4, 0x088afaf4, 0x3c1109a2, 0x2631fde0],
  [0x088afb5c, 0x088afb68, 0x3c1009a2, 0x2610fde0],
  [0x088afbd4, 0x088afbe0, 0x3c1009a2, 0x2610fde0],
  [0x088b0e50, 0x088b0e58, 0x3c1009a2, 0x2610fde0],
  // Copies the members into the PDP peers (four, 0xA8 each); its bound stays four.
  [0x088b7a70, 0x088b7a7c, 0x3c1109a2, 0x2631fde0],
  [0x088af7f4, 0x088af7fc, 0x3c1009a2, 0x2610fe98],
  [0x088b102c, 0x088b1030, 0x3c0409a2, 0x2484fe98],
];
/** The session loops' `slti , 4`, and the bounds on a member count. */
const SESSION_BOUNDS: readonly (readonly [number, number])[] = [
  [0x088af0d0, 0x2a230004],
  [0x088af8c4, 0x2a620004],
  [0x088af92c, 0x2a620004],
  [0x088af9e8, 0x2a420004],
  [0x088afaa4, 0x2a630004],
  [0x088afb20, 0x2a430004],
  [0x088afb98, 0x2a220004],
  [0x088afc00, 0x2a420004],
  [0x088b0ea0, 0x2a220004],
  [0x088af820, 0x2a220004],
  /* The host's answer to a join request: a fifth member is refused (0x8072, "communications error"). */
  [0x088af55c, 0x28420004],
  /* The manager's adds to its two lists (count +0xEE3, +0x12D8): a member past four isn't added. */
  [0x0889c9a4, 0x29210004],
  [0x0889cb30, 0x29210004],
];
/** `addiu $a2, $zero, 0x320`: clearing four records (the session's table, the manager's). */
const CLEARS: readonly number[] = [0x088b103c, 0x0889a450];
const CLEAR_FOUR = 0x24060320;
/** The routine that clears `+0xC6` of each of the session's four records by address: `lui $v1; sb $zero` four times. */
const UNROLLED = 0x088af0dc;
const UNROLLED_WORDS = [
  0x3c0309a2, 0xa060ff5e, 0x3c0309a2, 0xa0600026, 0x3c0309a2, 0xa06000ee, 0x3c0309a2, 0xa06001b6,
] as const;
const UNROLLED_FIELD = 0xc6;

/** The net manager's offsets into its tables, EU: `[address, word]`. */
const NET_SITES: readonly (readonly [number, number])[] = [
  [0x08835654, 0x90770604],
  [0x08835658, 0x2462057c],
  [0x08835b14, 0x9084063b],
  [0x08835b84, 0x9063063a],
  [0x08835d7c, 0x9084063a],
  [0x0883b5b8, 0x9063063b],
  [0x0883b5f8, 0x9063063b],
  [0x0883b644, 0x9063063a],
  [0x0883b6dc, 0x9084063a],
  [0x0883b794, 0x2445057c],
  [0x0883b7c8, 0x2445057c],
  [0x0883b82c, 0x24470584],
  [0x08898a70, 0x9063057c],
  [0x08898ab0, 0x9242063a],
  [0x08898abc, 0x9243063b],
  [0x08898aec, 0x2527057c],
  [0x08898b5c, 0x2453057c],
  [0x08898ba4, 0x2455057c],
  [0x08898c04, 0x2527057c],
  [0x08898c74, 0x2453057c],
  [0x08898cbc, 0x2455057c],
  [0x08898cf8, 0x26450634],
  [0x08898d34, 0x9046089c],
  [0x08898d3c, 0x9042057c],
  [0x08898d7c, 0x9102095b],
  [0x08898df4, 0x9063057c],
  [0x08898e34, 0x9243063b],
  [0x08898e64, 0x2527057c],
  [0x08898ed4, 0x2453057c],
  [0x08898f1c, 0x2455057c],
  [0x08898f7c, 0x2527057c],
  [0x08898fec, 0x2453057c],
  [0x08899034, 0x2455057c],
  [0x08899070, 0x26450634],
  [0x088990ac, 0x9046089c],
  [0x088990b4, 0x9042057c],
  [0x088990f4, 0x9102095b],
  [0x08899190, 0x9063089c],
  [0x088991d0, 0x9202095a],
  [0x088991dc, 0x9203095b],
  [0x08899210, 0x9045057c],
  [0x08899218, 0x9042089c],
  [0x08899258, 0x90e2063b],
  [0x088992b8, 0x2449057c],
  [0x088992bc, 0x2448089c],
  [0x088992e4, 0x24480584],
  [0x088992e8, 0x244608a4],
  [0x08899308, 0x2449059c],
  [0x0889930c, 0x244808bc],
  [0x08899334, 0x90450640],
  [0x08899340, 0xa0450960],
  [0x08899344, 0x90450641],
  [0x08899348, 0xa0450961],
  [0x0889934c, 0x90460642],
  [0x08899350, 0x90450643],
  [0x08899354, 0xa0460962],
  [0x08899358, 0xa0450963],
  [0x08899528, 0x2506057c],
  [0x08899598, 0x2445057c],
  [0x0889965c, 0x912c063b],
  [0x088996ac, 0x24e8057c],
  [0x088996b0, 0x90e7063b],
  [0x0889a444, 0x2604057c],
  [0x0889a45c, 0x2605057c],
  [0x0889a488, 0x2527057c],
  [0x0889a4f8, 0x2463057c],
  [0x0889c368, 0x9063057c],
  [0x0889c3c4, 0x9050063b],
  [0x0889c3f8, 0x24450584],
  [0x0889c434, 0x24450584],
  [0x0889c44c, 0x2444059c],
  [0x0889c940, 0x9068057c],
  [0x0889c9cc, 0x2449057c],
  [0x0889cf64, 0x2527057c],
  [0x0889cfd4, 0x2464057c],
  [0x0889d750, 0x9063057c],
  [0x0889d7ac, 0x2444059c],
  [0x0889dfec, 0x2527057c],
  [0x0889e05c, 0x2450057c],
  [0x0889e0a4, 0x2452057c],
  [0x0889e130, 0x9044063b],
  [0x0889e17c, 0x24450634],
  [0x08837c24, 0x2465057c],
  [0x08839fd4, 0x2547057c],
  [0x0883a044, 0x2466057c],
  [0x0883a9cc, 0x2525057c],
  [0x0883aa3c, 0x2445057c],
  [0x0883b430, 0x2453057c],
  [0x0883b4ec, 0x2445057c],
  [0x0883d498, 0x2445057c],
  [0x0883d528, 0x2547057c],
  [0x0883d598, 0x2450057c],
  [0x0889e72c, 0x2547057c],
  [0x0889e79c, 0x2463057c],
  [0x088fc68c, 0x2450057c],
  [0x08901870, 0x25eb057c],
  [0x089018e0, 0x24e7057c],
];

/** The same, in `lobby_task` (the Gathering Hall's code), EU. */
const LOBBY_SITES: readonly (readonly [number, number])[] = [
  [0x09a6c48c, 0x2445057c],
  [0x09a6c58c, 0x2445057c],
  [0x09a6e08c, 0x2525057c],
  [0x09a6e104, 0x2442057c],
  [0x09aaa808, 0x2527057c],
  [0x09aaa878, 0x2442057c],
  [0x09aab4bc, 0x24a8057c],
  [0x09aab514, 0x9065063b],
  [0x09aac154, 0x2527057c],
  [0x09aac1c4, 0x2442057c],
  [0x09aad48c, 0x2546057c],
  [0x09aad504, 0x2452057c],
  [0x09aadd48, 0x90630628],
  [0x09aaf910, 0x90630628],
  [0x09aaf9a0, 0x2527057c],
  [0x09aafa10, 0x2443057c],
  [0x09ab0d0c, 0x2527057c],
  [0x09ab0d7c, 0x2451057c],
  [0x09ab0dc4, 0x2453057c],
  [0x09ab0ea4, 0x90420628],
  [0x09ab0f2c, 0x2527057c],
  [0x09ab0f9c, 0x2442057c],
];

/**
 * The hall: its object (0x78 bytes, allocated at EU 0x08895B94, its address
 * at 0x09A0FDC4) keeps which member is which player, a MAC address a player
 * (8 bytes each, four from `+0x50`, the hunter's own first). Its flags
 * follow at `+0x70`, so the table moves to `+0x78`, six long, in an object
 * of 0xA8. The table's sites: the allocation, the routine that clears it
 * (0x20 bytes) and puts the hunter's own address first, the routine that
 * gives new members a free player (four loops), the hall's handler that
 * spawns them (`lobby_task`), the packet handler's three lookups of a
 * sender's player, and two lookups of a player's member.
 */
const HALL_AT = 0x78;
const HALL_EBOOT: readonly (readonly [number, number, number])[] = [
  [0x08895b94, 0x24050078, 0x24050000 | (HALL_AT + 8 * HUNTERS)],
  [0x08895bb0, 0x24040078, 0x24040000 | (HALL_AT + 8 * HUNTERS)],
  [0x08899450, 0x24060020, 0x24060000 | (8 * HUNTERS)],
  [0x08899610, 0x2a820004, 0x2a820000 | HUNTERS],
  [0x08899758, 0x292c0004, 0x292c0000 | HUNTERS],
  [0x08899800, 0x292a0004, 0x292a0000 | HUNTERS],
  [0x08899844, 0x2a420004, 0x2a420000 | HUNTERS],
  [0x0889b74c, 0x25680050, 0x25680000 | HALL_AT],
  [0x0889b7b4, 0x28a30004, 0x28a30000 | HUNTERS],
  [0x0889b7f8, 0x25680050, 0x25680000 | HALL_AT],
  [0x0889b860, 0x28a30004, 0x28a30000 | HUNTERS],
  [0x0889b960, 0x25680050, 0x25680000 | HALL_AT],
  [0x0889b9c8, 0x28a30004, 0x28a30000 | HUNTERS],
  // A player's member (the START menu's list of hunters in the room).
  [0x0883b4cc, 0x24700050, 0x24700000 | HALL_AT],
];
const HALL_LOBBY: readonly (readonly [number, number, number])[] = [
  [0x09a6cb5c, 0x26250050, 0x26250000 | HALL_AT],
  [0x09a6d698, 0x26050050, 0x26050000 | HALL_AT],
  [0x09a6e000, 0x26650050, 0x26650000 | HALL_AT],
  // `addiu $s1, $s3, 8`: the loop reads `0x50($s1)`, from the second player.
  [0x09a6e00c, 0x26710008, 0x26710000 | (HALL_AT + 8 - 0x50)],
  [0x09a6e1a8, 0x2a420004, 0x2a420000 | HUNTERS],
  // A hunter's member, by its player.
  [0x09aad47c, 0x24690050, 0x24690000 | HALL_AT],
];

const hi = (v: number) => ((v + 0x8000) >>> 16) & 0xffff;
const lo = (v: number) => v & 0xffff;

export interface SixHuntersSites {
  /** ELF offsets of the words to change. */
  roomFull: number;
  /** An EBOOT address's ELF offset. */
  off: (vaddr: number) => number;
  /** lobby_task's equipment pool, for the fifth and sixth players' models. */
  pool: Pool;
  /** The texture address function, an ELF offset. */
  texture: number;
}

export function findSixHunters(game: GameData): SixHuntersSites | string {
  const elf = game.eboot;
  const segment = codeSegment(elf);
  if (!segment) return "the EBOOT isn't an ELF";
  const found: number[] = [];
  const end = segment.offset + segment.size - ROOM_FULL.length * 4;
  for (let at = segment.offset; at <= end; at += 4) {
    if (!ROOM_FULL.every((w, k) => maskImmediates(elf.readUInt32LE(at + k * 4)) === w)) continue;
    if (elf.readUInt32LE(at + (ROOM_FULL.length - 1) * 4) !== ROOM_FULL_ERROR) continue;
    if (elf.readUInt32LE(at + ROOM_FULL_TEST * 4) !== FOUR) continue;
    found.push(at);
  }
  if (found.length !== 1) return `${found.length} room-full tests match, not 1`;
  if (game.region !== "eu") return "only the EU disc's tables are known";
  const off = (vaddr: number) => segment.offset + (vaddr - segment.vaddr);
  const at = (vaddr: number, expected: number) => elf.readUInt32LE(off(vaddr)) === expected;
  const checks: [number, number][] = [
    ...SESSION_PAIRS.flatMap(([l, a, lw, aw]): [number, number][] => [
      [l, lw],
      [a, aw],
    ]),
    ...SESSION_BOUNDS.map(([a, w]): [number, number] => [a, w]),
    ...CLEARS.map((a): [number, number] => [a, CLEAR_FOUR]),
    ...UNROLLED_WORDS.map((w, k): [number, number] => [UNROLLED + k * 4, w]),
    ...NET_SITES.map(([a, w]): [number, number] => [a, w]),
    ...HALL_EBOOT.map(([a, w]): [number, number] => [a, w]),
    ...POOL_CAPS.map(([a, w]): [number, number] => [a, w]),
    ...POOL_CLAMPS.map(([a, w]): [number, number] => [a, w]),
  ];
  const lobby = game.lobbyTask.ovl;
  const wrong = [
    ...checks.filter(([a, w]) => !at(a, w)),
    ...[...LOBBY_SITES, ...HALL_LOBBY].filter(
      ([a, w]) => lobby.reader.buf.readUInt32LE(a - lobby.loadBase) !== w,
    ),
  ];
  if (wrong.length) return `${wrong.length} of the member tables' sites don't match`;
  const extra = findExtraHunter(game);
  if (typeof extra === "string") return extra;
  const pool = extra.pools.find((p) => p.overlay === game.lobbyTask);
  if (!pool) return "lobby_task's resource pool isn't found";
  return { roomFull: found[0]! + ROOM_FULL_TEST * 4, off, pool, texture: extra.texture };
}

export function applySixHunters(game: GameData, edits: Edits): Report {
  const found = findSixHunters(game);
  const report: Report = {
    title: "Six hunters (testing)",
    notes: [],
    lines: [],
    summary: "",
  };
  if (typeof found === "string") {
    report.notes.push(`Not on this disc: ${found}.`);
    report.summary = "Six hunters: not applied";
    return report;
  }
  const eboot = edits.eboot();
  const put = (vaddr: number, word: number) => eboot.writeUInt32LE(word >>> 0, found.off(vaddr));
  eboot.writeUInt32LE((FOUR & ~0xffff) | HUNTERS, found.roomFull);
  for (const [l, a, lw, aw] of SESSION_PAIRS) {
    // The session's address loops reach records at `+0xB8`; the table's at +0.
    const to = (aw & 0xffff) === 0xfde0 ? SESSION_MEMBERS - SESSION_AT : SESSION_MEMBERS;
    put(l, (lw & 0xffff0000) | hi(to));
    put(a, (aw & 0xffff0000) | lo(to));
  }
  for (const [a, w] of SESSION_BOUNDS) put(a, (w & 0xffff0000) | HUNTERS);
  for (const a of CLEARS) put(a, (CLEAR_FOUR & 0xffff0000) | MEMBERS);
  put(UNROLLED, (UNROLLED_WORDS[0] & 0xffff0000) | hi(SESSION_MEMBERS));
  for (let k = 0; k < HUNTERS; k++) {
    put(
      UNROLLED + (k + 1) * 4,
      (UNROLLED_WORDS[1] & 0xffff0000) | lo(SESSION_MEMBERS + k * RECORD + UNROLLED_FIELD),
    );
  }
  put(UNROLLED + (HUNTERS + 1) * 4, 0); // nop
  const moved = (w: number) => {
    const imm = w & 0xffff;
    const to =
      imm >= SECOND_AT ? imm - SECOND_AT + (NET_SECOND - NET) : imm - NET_AT + (NET_MEMBERS - NET);
    return ((w & 0xffff0000) | lo(to)) >>> 0;
  };
  for (const [a, w] of NET_SITES) put(a, moved(w));
  const lobby = edits.overlay(game.lobbyTask);
  for (const [a, w] of LOBBY_SITES) lobby.writeUInt32LE(moved(w), a - game.lobbyTask.ovl.loadBase);
  for (const [a, , w] of HALL_EBOOT) put(a, w);
  for (const [a, w] of POOL_CAPS) put(a, (w & 0xffff0000) | POOL_KEPT);
  for (const [a, w] of POOL_CLAMPS) put(a, (w & 0xffff0000) | (POOL_KEPT - 2));
  for (const [a, , w] of HALL_LOBBY) lobby.writeUInt32LE(w >>> 0, a - game.lobbyTask.ovl.loadBase);
  addPlayers(
    lobby,
    found.pool,
    Array.from({ length: HUNTERS - 4 }, (_, k) => 4 + k),
  );
  shareTextures(eboot, found.texture);
  report.notes.push(
    `A Gathering Hall room takes up to ${HUNTERS} hunters; its member tables are moved to 0x${SESSION_MEMBERS.toString(16)}, the top of the HUD's text pool, which keeps ${POOL_KEPT} of its ${POOL_SIZE} bytes.`,
    "The hall draws all of them; the fifth and sixth borrow the second's textures.",
  );
  report.summary = "Six hunters: on (testing)";
  return report;
}
