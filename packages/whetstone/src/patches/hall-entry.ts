/**
 * Faster hall entry (`online.hallEntry`): the list of Online Gathering Halls
 * opens as soon as the server has answered, and a hall is joined straight
 * from it, loads meanwhile, and is walked into before its session with the
 * others is over, whose two waits of 3 seconds end once everyone has
 * answered. See `docs/hall-entry.md`; the blob is `blob/hall-entry.c`, its
 * join called by `blob/hall-marks.c`.
 */
import { decodeObjects } from "../blob/link.js";
import { HALL_ENTRY_OBJECTS } from "../blob/hall-entry-object.js";
import type { GameData } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { LoaderCall } from "./game-hooks.js";
import { findImports } from "./code-loader.js";
import { findNetManager } from "./hall-marks.js";
import type { MoreImports } from "./more-imports.js";
import { findHallGroup } from "./hall-group.js";
import { wordsOf } from "./village-ghosts.js";
import {
  codeSegment,
  findUnique,
  jalsTo,
  jumpTarget,
  luiLwAddress,
  LUI,
  maskCall,
  masked,
  maskImmediates,
  maskWord,
  op,
  segmentWords,
} from "./mips.js";

/** The wait for the scan's end (EU 0x088AE074), to its end. */
export const SCAN_SIGNATURE = [
  0x3c0309a2, 0x9063fde8, 0x50600005, 0x3c0309a2, 0x24030001, 0xa0830021, 0x10000009, 0xa0800022,
  0x8c63fde4, 0x10600006, 0x00000000, 0x24030002, 0xa0830021, 0xa0800022, 0x34038003, 0xa4830026,
];
/** The session's first step, which tells the group of its hunter (EU 0x088B0FF8), to the members' clearing. */
export const ANNOUNCE_SIGNATURE = [
  0x27bdff10, 0xafbf000c, 0xafb00008, 0x90860022, 0x3c0309a2, 0x00808021, 0x24c60001, 0xa0860022,
  0x9063fde0, 0x3c0509a3, 0x24040001, 0x14640051, 0xa0a08875, 0x3c0409a2, 0x2484fe98, 0x00002821,
];
/** A step of going offline (EU 0x088AC870), to its switch. */
export const CLOSE_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x00808021, 0x90840002, 0x24020018, 0x508200a0, 0x24020005,
  0x24020017, 0x5082008d, 0x92020005, 0x24020016, 0x50820071, 0x92020005, 0x24020015, 0x50820054,
];
/** The wait before the others are counted (EU 0x088AE2C0), to its count. */
export const COUNT_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x8c83000c, 0x00808021, 0x2463ffff, 0x0461001a, 0xac83000c,
  0x92020022, 0x3c0409a2, 0x2484fe08, 0x24420001, 0x00002821, 0xa2020022, 0x0e203119, 0x24060090,
];
/** The wait for the others' answers (EU 0x088B118C), to its end. */
export const MEET_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0x3c0309a3, 0x90638875, 0x50600007, 0x8c83000c, 0x24030002, 0xa0830021,
  0xa0800022, 0x34038072, 0x1000000a, 0xa4830026, 0x2463ffff, 0x04610007, 0xac83000c, 0x24030001,
];
const lui = (word: number) => op(word) === LUI;
/** The low half of an address comes within this many words of its high half. */
const HALVES = 5;
const BEQL = 0x14;
/** Whether a word is the signature's: exactly, but for a call's or a likely branch's target and an address's two halves. */
const same = (word: number, k: number, signature: readonly number[]) =>
  op(signature[k]!) === BEQL || signature.slice(Math.max(0, k - HALVES), k + 1).some(lui)
    ? maskImmediates(word) === maskImmediates(signature[k]!)
    : maskCall(word) === maskCall(signature[k]!);

/** The start of the hall's session (EU 0x08899954), called by the lobby as the hall is loaded. */
export const BEGIN_SIGNATURE = [
  0x27bdffe0, 0xafbf001c, 0xafb30018, 0xafb20014, 0xafb10010, 0xafb0000c, 0x00a09821, 0x00c09021,
  0xa08012d6, 0x00808021, 0x00e08821, 0x26040020, 0x00002821, 0x0e203119, 0x240600bc,
];
/** What sets the hunter's role (EU 0x0889CF34). */
export const ROLE_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0xa08512d5, 0x0e227146, 0x00808021, 0x82080ee3,
];
/** The session's end, by its call of that (EU 0x0889A300): the role is a hall's, and it has cleared bit 8 of the requests. */
const SESSION_END = { role: 0x24050002, bit: -0x44, clears: 0x2405fff7 };
/** The hall's load of its files (EU 0x09A78B38), a step a frame, and of its models (0x09A78CE0). */
export const FILES_SIGNATURE = [
  0x27bdff90, 0xafbf001c, 0xafb30018, 0xafb20014, 0xafb10010, 0x00809821, 0x3c0609b0, 0xafb0000c,
  0x24c63d18, 0x27a50028, 0x24040009, 0x8cc30000, 0x8cc20004, 0x2484ffff, 0xaca30000, 0xaca20004,
  0x24c60008, 0x1c80fff9, 0x24a50008, 0x3c0208a6, 0x0e22065c, 0x8c442d8c, 0x304200ff,
];
export const MODELS_SIGNATURE = [
  0x27bdffc0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x3c0209b0, 0xc4413e40, 0x00808021, 0x00002821,
  0x3c0209b0, 0xc4403e44, 0xe7a10010, 0x00003021, 0x3c0209b0, 0xc4413e48, 0xe7a00014, 0x3c0209b0,
  0xc4403e4c, 0xe7a10018,
];
/**
 * What the hall does once its session has begun, in bytes from that call (EU
 * 0x09A6D684): copies the members into its list, and tells the others.
 */
const AFTER_BEGIN = { own: 0x10, list: 0x50, seed: 0xa8, random: 0xd4, kind: 0xf0, tell: 0xf4 };
/**
 * ... in that first step, which puts this hunter into the session's members
 * before it tells the group: where they're taken from, and the call.
 */
const ANNOUNCE_HUNTER = 0x48;
const ANNOUNCE_MEMBER = 0x138;
/** goodbye(net) comes right before what copies the members, and has a bit of its own (`ori $v0, $v0, 0x10`). */
const GOODBYE = { beforeList: 0x1c, bit: 0x8, word: 0x34420010, calls: 3 };
const TELL_ARRIVED = 0x24060002; // addiu $a2, $zero, 2
const NETCONF_STATUS_NID = 0x6332aa39;
const NETCONF_START_NID = 0x4db1e739;
/** The connect's status calls: as it runs, and as it ends with an error (EU 0x088AC4C0, 0x088AC564). */
const STATUS_CALLS = 2;

/** What joins a group from the scan's list, and says when that's through: the game has the system's dialog do both. */
export const ADHOC_JOIN: MoreImports = {
  library: "sceNetAdhocctl",
  beside: 0xe26f226e, // sceNetAdhocctlInit
  add: { sceNetAdhocctlJoin: 0x5e7f79c9, sceNetAdhocctlGetState: 0x75ecd386 },
};

export interface HallEntrySites {
  calls: LoaderCall[];
  externs: Record<string, number>;
}

/** The connect's, the load's and the session's calls on this disc, or why not. */
export function findHallEntry(game: GameData): HallEntrySites | string {
  const { eboot } = game;
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const words = segmentWords(eboot, segment);
  const calls: LoaderCall[] = [];
  const waits = [
    COUNT_SIGNATURE,
    MEET_SIGNATURE,
    SCAN_SIGNATURE,
    ANNOUNCE_SIGNATURE,
    CLOSE_SIGNATURE,
  ];
  for (const [w, target] of findUnique(
    eboot,
    segment,
    waits.map(masked),
    maskImmediates,
  ).entries()) {
    const signature = waits[w]!;
    if (target === null || !signature.every((_, k) => same(words(target + k * 4), k, signature)))
      return "the hall's waits don't match";
    const [call, ...more] = jalsTo(eboot, segment, target);
    if (call === undefined || more.length) return "the hall's waits don't match";
    calls.push({ call, target });
  }
  const [count, meet, scanning, announce, close] = calls.map((c) => c.target);
  const memberCall = announce! + ANNOUNCE_MEMBER;
  const hunter = announce! + ANNOUNCE_HUNTER;
  if (op(words(memberCall)) !== 3 || op(words(hunter)) !== LUI)
    return "the session's first step doesn't match";
  const group = findHallGroup(eboot);
  if (typeof group === "string") return group;
  const imports = findImports(eboot, segment);
  const status = imports.get(NETCONF_STATUS_NID);
  const dialog = imports.get(NETCONF_START_NID);
  const statusCalls = status === undefined ? [] : jalsTo(eboot, segment, status);
  if (dialog === undefined || statusCalls.length !== STATUS_CALLS)
    return "the connect's dialog calls don't match";
  const [begin] = findUnique(eboot, segment, [BEGIN_SIGNATURE.map(maskWord)]);
  const { reader, loadBase } = game.lobbyTask.ovl;
  const lobby = { offset: 0, vaddr: loadBase, size: reader.buf.length };
  const beginCalls = begin == null ? [] : jalsTo(reader.buf, lobby, begin);
  const at = wordsOf(reader.buf, loadBase);
  const entered = beginCalls.find((call) => at(call + AFTER_BEGIN.kind) === TELL_ARRIVED);
  if (entered === undefined) return "the start of the hall's session doesn't match";
  const after = (what: number) => {
    const word = at(entered + what);
    return op(word) === 3 ? jumpTarget(word, entered + what) : null;
  };
  const own = after(AFTER_BEGIN.own);
  const list = after(AFTER_BEGIN.list);
  const random = after(AFTER_BEGIN.random);
  const tell = after(AFTER_BEGIN.tell);
  const seed = entered + AFTER_BEGIN.seed;
  if (own === null || list === null || random === null || tell === null || op(at(seed)) !== LUI)
    return "the rest of the hall's session doesn't match";
  const goodbye = list - GOODBYE.beforeList;
  const goodbyes = jalsTo(reader.buf, lobby, goodbye);
  if (words(goodbye + GOODBYE.bit) !== GOODBYE.word || goodbyes.length !== GOODBYE.calls)
    return "the hall's goodbye doesn't match";
  const [role] = findUnique(eboot, segment, [ROLE_SIGNATURE.map(maskWord)]);
  const ends = (role == null ? [] : jalsTo(eboot, segment, role)).filter(
    (call) =>
      words(call + 4) === SESSION_END.role && words(call + SESSION_END.bit) === SESSION_END.clears,
  );
  if (role == null || ends.length !== 1) return "the end of the hall's session doesn't match";
  const steps = findUnique(
    reader.buf,
    lobby,
    [FILES_SIGNATURE, MODELS_SIGNATURE].map(masked),
    maskImmediates,
  );
  const [files, models] = steps;
  const stepCalls = steps.map((step) => (step == null ? [] : jalsTo(reader.buf, lobby, step)));
  if (files == null || models == null || stepCalls.some((c) => c.length !== 1))
    return "the hall's load doesn't match";
  const net = findNetManager(game);
  if (typeof net === "string") return net;
  return {
    calls: [
      ...calls,
      ...statusCalls.map((call) => ({ call, target: status! })),
      ...beginCalls.map((call) => ({ call, target: begin!, overlay: game.lobbyTask })),
      { call: entered + AFTER_BEGIN.own, target: own, overlay: game.lobbyTask },
      { call: ends[0]!, target: role },
      ...goodbyes.map((call) => ({ call, target: goodbye, overlay: game.lobbyTask })),
      { call: stepCalls[0]![0]!, target: files, overlay: game.lobbyTask },
      { call: stepCalls[1]![0]!, target: models, overlay: game.lobbyTask },
    ],
    externs: {
      rf_entry_count: count!,
      rf_entry_meet: meet!,
      rf_entry_scanning: scanning!,
      rf_entry_announce: announce!,
      rf_entry_member: jumpTarget(words(memberCall), memberCall),
      rf_entry_hunter: luiLwAddress(words(hunter), words(hunter + 4)),
      rf_entry_close: close!,
      rf_entry_status: status!,
      rf_entry_dialog: dialog,
      rf_entry_begin: begin!,
      rf_entry_net: net,
      rf_entry_own: own,
      rf_entry_list: list,
      rf_entry_random: random,
      rf_entry_seed: luiLwAddress(at(seed), at(seed + 8)),
      rf_entry_tell: tell,
      rf_entry_goodbye: goodbye,
      rf_entry_role: role,
      rf_entry_files: files,
      rf_entry_models: models,
      ...group,
    },
  };
}

export const hallEntryObjects = () => decodeObjects(HALL_ENTRY_OBJECTS);

export const hallEntry: LoaderFeature = {
  title: "Faster hall entry",
  on: (settings) => settings["online.hallEntry"] && settings["online.play"],
  prepare: ({ game, options }) => {
    // Their members are in a table of their own, and a hall is full later.
    if (options.sixHunters) return "it only knows halls of four, and six hunters are being tested";
    const found = findHallEntry(game);
    if (typeof found === "string") return found;
    return {
      objects: hallEntryObjects(),
      externs: found.externs,
      calls: found.calls,
      imports: ADHOC_JOIN,
      report: {
        title: "Faster hall entry",
        summary: "Faster hall entry: on",
        notes: [
          "An Online Gathering Hall is entered in under a second on a good connection, instead of ten.",
        ],
        lines: [],
      },
    };
  },
};
