/**
 * Wardrobe (`box.wardrobe`): layered armour. A Wardrobe row in the Item Box's
 * menu, after Item Sets (or Sell Item), holds 8 looks kept in Whetstone's
 * save data, each the armour worn when it was registered; the hunter is
 * drawn in the look worn while the real armour stays on (`blob/wardrobe.c`),
 * and other hunters online see it, sent in their record's spare bytes.
 *
 * Found here:
 *
 * - The look: entry hooks on the six armour-model getters, which point their
 *   first argument at a shadow record or character holding the look's IDs.
 *   From Hide helmet's finder (`helmet.ts`): model() and saved_model() are
 *   its targets; equipped has_model() is the part loader's next call (EU
 *   0x08851C3C); saved has_model() (EU 0x08851CC8) the function holding
 *   has_model()'s other call; the row byte getters (EU 0x08851DBC,
 *   0x08851E54) the functions that call those two first. Its reload(queue)
 *   rebuilds the hunter after a change. The armour model tables are
 *   model()'s `lui; addiu` pairs.
 * - The row: Item Sets' finder (`item-sets.ts`), whose patch makes room for
 *   both rows, and whose three calls of hook 8 the Wardrobe shares (the blob
 *   knows them by their targets).
 * - Online, the net manager's global (`hall-marks.ts`), whose member lists
 *   hold each player's record as sent, spare bytes and all.
 * - For looks changed during a session, the village ghosts' net code
 *   (`village-ghosts.ts`): the PDP calls, the network state's online word,
 *   the unit manager, the lobby hunter class and the lobby's spawn queue
 *   (Hide helmet's reload queue). Only with online play on: without it, or
 *   where that code isn't found, they're 0 and a look changes for the others
 *   at the next join.
 * - The armour names: the text getter's groups 7, 9, 11, 13 and 15 (head,
 *   chest, arms, waist, legs), stubs after `TEXT_GROUPS`' items.
 */
import { decodeObjects } from "../blob/link.js";
import { WARDROBE_OBJECTS } from "../blob/wardrobe-object.js";
import type { FeatureContext, LoaderFeature } from "../mods.js";
import { HOOK, type EntryHook } from "./game-hooks.js";
import { TEXT_GROUPS } from "./game-sites.js";
import { findNetManager } from "./hall-marks.js";
import { prepareHelmet } from "./helmet.js";
import { prepareItemSets } from "./item-sets.js";
import { findExtraHunter } from "./extra-hunter.js";
import { findGhostNet, findLobbyDrawSlot } from "./village-ghosts.js";
import {
  codeSegment,
  findUnique,
  jTo,
  jumpTarget,
  luiLwAddress,
  op,
  segmentWordsOr0,
} from "./mips.js";

const ADDIU_SP = 0x27bd0000;
const JR_RA = 0x03e00008;
/** The text getter's armour-name stubs, from its group 0's: `move $a2, $a1; j text; li $a1, group`. */
const NAME_STUBS = {
  head: [7, 0x7c],
  chest: [9, 0xa8],
  arms: [11, 0xd4],
  waist: [13, 0x100],
  legs: [15, 0x12c],
} as const;
/** model()'s table addresses, `lui; addiu` at these offsets into it. */
const MODEL_TABLES = { legs: 0x54, head: 0xac, chest: 0x108, arms: 0x158, waist: 0x1a8 } as const;
/**
 * The tables' rows (`part_ids` in `blob/wardrobe.c`, which keeps a look's IDs
 * under them): back to back in this order, each from the one before, and
 * the legs' last (their count is the game data's, 0 to 419).
 */
const TABLE_ROWS = [
  ["head", 436],
  ["chest", 420],
  ["arms", 411],
  ["waist", 409],
  ["legs", 420],
] as const;
const TABLE_ROW = 40;
const LUI = 0x0f;
const ADDIU = 0x09;
const LW = 0x23;
const JAL = 3;

type Game = FeatureContext["game"];

/** The six getters' entry hooks and the look's externs, or why not. */
export function findWardrobeLook(
  game: Game,
): { hooks: EntryHook[]; externs: Record<string, number> } | string {
  const eboot = game.eboot!;
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const at = segmentWordsOr0(eboot, segment);
  const helmet = prepareHelmet(eboot, game.lobbyTask, game.arcadeTask ?? null, false);
  if (typeof helmet === "string") return helmet;
  const model = helmet.calls[0]!.target;
  const loader = helmet.calls[0]!.call;
  const savedModel = helmet.calls[helmet.externs.rf_helmet_models!]!.target;
  const hasModel = helmet.calls[helmet.calls.length - 1]!.target;
  if (op(at(loader + 15 * 4)) !== JAL) return "this EBOOT's armour part loader doesn't match";
  const equippedHas = jumpTarget(at(loader + 15 * 4), loader + 15 * 4);
  // The function that holds a call: back to its `addiu $sp, $sp, -n`, or undefined.
  const start = (pc: number) => {
    while ((at(pc) & 0xffff0000) >>> 0 !== ADDIU_SP || (at(pc) & 0x8000) === 0) {
      pc -= 4;
      if (pc < segment.vaddr) return undefined;
    }
    return pc;
  };
  const callersOf = (target: number) => {
    const out: number[] = [];
    for (let pc = segment.vaddr; pc < segment.vaddr + segment.size; pc += 4)
      if (op(at(pc)) === 3 && jumpTarget(at(pc), pc) === target) out.push(pc);
    return out;
  };
  const savedHas = callersOf(hasModel)
    .map(start)
    .find((f) => f !== undefined && f !== equippedHas);
  if (savedHas === undefined) return "this EBOOT's saved has_model() wasn't found";
  // The row byte getters: the function near each has_model() wrapper that calls it.
  const near = (target: number) =>
    callersOf(target)
      .map(start)
      .filter((f) => f !== undefined && Math.abs(f - target) < 0x400)[0];
  const equippedByte = near(equippedHas);
  const savedByte = near(savedHas);
  if (equippedByte === undefined || savedByte === undefined) {
    return "this EBOOT's armour row getters weren't found";
  }
  const getters = [model, equippedHas, equippedByte, savedModel, savedHas, savedByte];
  for (const f of getters)
    if ([at(f), at(f + 4)].some((w) => w === JR_RA || (op(w) >= 1 && op(w) <= 7)))
      return `this EBOOT's armour getter at 0x${f.toString(16)} starts with a jump`;
  const hook = (site: number, n: number): EntryHook => ({
    hook: n,
    site,
    words: 2,
    regs: true,
    resume: [at(site), jTo(site + 8), at(site + 4)],
  });

  // The armour names: stubs at fixed places after the text getter's group 0.
  const [groups] = findUnique(eboot, segment, [TEXT_GROUPS.map((w) => w ?? 0x08000000)], (w) =>
    op(w) === 2 ? 0x08000000 : w,
  );
  if (groups == null) return "this EBOOT's text lookups don't match";
  const text = jumpTarget(at(groups + 4), groups + 4);
  const names: Record<string, number> = {};
  for (const [part, [group, offset]] of Object.entries(NAME_STUBS)) {
    const stub = groups + offset;
    if (
      at(stub) !== TEXT_GROUPS[0] ||
      op(at(stub + 4)) !== 2 ||
      jumpTarget(at(stub + 4), stub + 4) !== text ||
      at(stub + 8) !== (0x24050000 | group)
    ) {
      return "this EBOOT's armour names don't match";
    }
    names[`rf_wardrobe_${part}_name`] = stub;
  }
  const tables: Record<string, number> = {};
  for (const [part, k] of Object.entries(MODEL_TABLES)) {
    const [hi, lo] = [at(model + k), at(model + k + 4)];
    if (op(hi) !== LUI || op(lo) !== ADDIU || ((hi ^ lo) & 0x001f0000) !== 0) {
      return "this EBOOT's armour model tables don't match";
    }
    tables[`rf_wardrobe_${part}`] = ((hi << 16) + ((lo << 16) >> 16)) >>> 0;
  }
  for (let k = 1; k < TABLE_ROWS.length; k++) {
    const [before, rows] = TABLE_ROWS[k - 1]!;
    if (
      tables[`rf_wardrobe_${TABLE_ROWS[k]![0]}`] !==
      tables[`rf_wardrobe_${before}`]! + rows * TABLE_ROW
    )
      return "this EBOOT's armour model tables aren't laid out as the blob expects";
  }
  const [playersHi, playersLo] = [at(loader - 12), at(loader - 8)];
  if (op(playersHi) !== LUI || op(playersLo) !== LW)
    return "this EBOOT's players table doesn't match";
  const net = findNetManager(game);
  if (typeof net === "string") return net;
  return {
    hooks: [
      ...getters.slice(0, 3).map((f) => hook(f, HOOK.wardrobePlayers)),
      ...getters.slice(3).map((f) => hook(f, HOOK.wardrobeSave)),
    ],
    externs: {
      rf_wardrobe_players: luiLwAddress(playersHi, playersLo),
      rf_wardrobe_net: net,
      rf_wardrobe_reload: helmet.externs.rf_helmet_reload!,
      rf_wardrobe_queue: helmet.externs.rf_helmet_queue!,
      ...tables,
      ...names,
    },
  };
}

export const wardrobeObjects = () => decodeObjects(WARDROBE_OBJECTS);

/** findLobbyNet's why when online play is off. */
export const ONLINE_OFF = "online play is off";

/** The lobby net externs' names, without their feature's prefix (`rf_wardrobe_`, `rf_hall_sync_`). */
export const LOBBY_NET_NAMES = [
  "pdp_create",
  "pdp_delete",
  "pdp_send",
  "pdp_recv",
  "ether",
  "state",
  "online",
  "link",
  "units",
  "lobby_draw",
] as const;

/**
 * What a blob feature needs to talk on a PDP socket of its own in the
 * Gathering Hall and its quests, by `LOBBY_NET_NAMES`, or why not: the
 * village ghosts' PDP calls, the network state's online word and the net
 * code's state, the unit manager and the lobby hunter class's draw.
 */
export function findLobbyNet(game: FeatureContext["game"], online: boolean): LobbyNet | string {
  if (!online) return ONLINE_OFF;
  const net = findGhostNet(game);
  if (typeof net === "string") return net;
  const extra = findExtraHunter(game);
  if (typeof extra === "string") return extra;
  const slot = findLobbyDrawSlot(game);
  if (typeof slot === "string") return slot;
  return {
    pdp_create: net.rf_ghost_pdp_create!,
    pdp_delete: net.rf_ghost_pdp_delete!,
    pdp_send: net.rf_ghost_pdp_send!,
    pdp_recv: net.rf_ghost_pdp_recv!,
    ether: net.rf_ghost_ether!,
    state: net.rf_ghost_net!,
    online: net.rf_ghost_online!,
    link: net.rf_ghost_link!,
    units: extra.externs.rf_extra_units!,
    lobby_draw: slot,
  };
}

/** findLobbyNet's values by name. */
export type LobbyNet = Record<(typeof LOBBY_NET_NAMES)[number], number>;

/**
 * A feature's lobby net externs: `name` gives them their names (written out
 * there, so each can be found by name) from findLobbyNet's values, with
 * `more`'s found alongside; or from all 0 (the blob's weak create says it's
 * off), with why.
 */
export function lobbyNetExterns<K extends string = never>(
  game: FeatureContext["game"],
  online: boolean,
  name: (net: LobbyNet & Record<K, number>) => Record<string, number>,
  more?: { keys: readonly K[]; find: () => Record<K, number> | string },
): { externs: Record<string, number>; why?: string } {
  const net = findLobbyNet(game, online);
  const extra = typeof net === "string" ? net : (more?.find() ?? ({} as Record<K, number>));
  if (typeof net !== "string" && typeof extra !== "string")
    return { externs: name({ ...net, ...extra }) };
  const keys = [...LOBBY_NET_NAMES, ...(more?.keys ?? [])];
  const zero = Object.fromEntries(keys.map((k) => [k, 0])) as LobbyNet & Record<K, number>;
  return { externs: name(zero), why: extra as string };
}

/** The PDP calls and the rest that say a look during a session (wardrobe.c), or all 0 with why. */
export const wardrobeNetExterns = (game: FeatureContext["game"], online: boolean) =>
  lobbyNetExterns(game, online, (net) => ({
    rf_wardrobe_pdp_create: net.pdp_create,
    rf_wardrobe_pdp_delete: net.pdp_delete,
    rf_wardrobe_pdp_send: net.pdp_send,
    rf_wardrobe_pdp_recv: net.pdp_recv,
    rf_wardrobe_ether: net.ether,
    rf_wardrobe_state: net.state,
    rf_wardrobe_online: net.online,
    rf_wardrobe_link: net.link,
    rf_wardrobe_units: net.units,
    rf_wardrobe_lobby_draw: net.lobby_draw,
  }));

export const wardrobe: LoaderFeature = {
  title: "Wardrobe",
  on: (settings) => settings["box.wardrobe"],
  prepare: ({ game, box, settings }) => {
    const look = findWardrobeLook(game);
    if (typeof look === "string") return look;
    const sets = prepareItemSets(game.eboot!, game.lobbyTask, box);
    if (typeof sets === "string") return sets;
    // For the report: Item Sets goes in with the same finder, so it's in when it's on.
    const after = settings["pouch.itemSets"] ? "Item Sets" : "Sell Item";
    const [label, run, draw] = sets.calls;
    const net = wardrobeNetExterns(game, settings["online.play"]);
    return {
      objects: wardrobeObjects(),
      externs: {
        ...sets.externs,
        ...look.externs,
        ...net.externs,
        rf_wardrobe_label: label!.target,
        rf_wardrobe_run: run!.target,
        rf_wardrobe_draw: draw!.target,
      },
      // Item Sets' calls, which the loader hooks once when both rows are in.
      calls: sets.calls.map(({ site: _, ...call }) => call),
      entryHooks: look.hooks,
      // One more row, after Item Sets' if it went in: the blob's is the last.
      patch: (edits) => sets.patch(edits.overlay(game.lobbyTask)),
      report: {
        title: "Wardrobe",
        notes: [
          `The Item Box's menu has a Wardrobe row after ${after}: 8 looks of layered armour. The confirm button wears a look (the hunter is drawn in it; the real armour stays on, with its defense and skills), △ registers the armour worn as the look, □ deletes it and SELECT names it. A piece the hunter's sex can't wear shows the real one.`,
          net.why === undefined
            ? "Other hunters online see the look, also when it changes in the Gathering Hall."
            : `Other hunters online see the look worn when the hunter joined the Gathering Hall (a change there reaches them when they join again: ${net.why}).`,
        ],
        lines: [],
        summary: "Wardrobe: 8 layered armour looks at the Item Box",
      },
    };
  },
};
