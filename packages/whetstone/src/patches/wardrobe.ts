/**
 * Wardrobe spike (testing only, `ModsOptions.wardrobeSpike`): the local
 * hunter is drawn in a fixed layered look (`blob/wardrobe.c`). Entry hooks
 * on the six armour-model getters point their first argument at a shadow
 * record or character with the layered IDs.
 *
 * Found from Hide helmet's finder (`helmet.ts`): model() and saved_model()
 * are its targets; equipped has_model() is the part loader's next call
 * (`HAS_MODEL_AFTER` - 1 words after model()'s, EU 0x08851C3C); saved
 * has_model() (EU 0x08851CC8) the function holding has_model()'s other call;
 * the row byte getters (EU 0x08851DBC, 0x08851E54) the functions that call
 * those two first.
 */
import { decodeObjects } from "../blob/link.js";
import { WARDROBE_OBJECTS } from "../blob/wardrobe-object.js";
import type { LoaderFeature } from "../mods.js";
import { HOOK, type EntryHook } from "./game-hooks.js";
import { prepareHelmet } from "./helmet.js";
import { codeSegment, jTo, jumpTarget, luiLwAddress, op, segmentWordsOr0 } from "./mips.js";

const ADDIU_SP = 0x27bd0000;
const JR_RA = 0x03e00008;

export function findWardrobe(
  game: Parameters<LoaderFeature["prepare"]>[0]["game"],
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
  const equippedHas = jumpTarget(at(loader + 15 * 4), loader + 15 * 4);
  // The function that holds a call to `target`: back to its `addiu $sp, $sp, -n`.
  const start = (pc: number) => {
    while ((at(pc) & 0xffff0000) >>> 0 !== ADDIU_SP || (at(pc) & 0x8000) === 0) pc -= 4;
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
    .find((f) => f !== equippedHas);
  if (savedHas === undefined) return "no saved has_model";
  // The row byte getters: the function right after each has_model() wrapper's caller chain.
  const near = (target: number) =>
    callersOf(target)
      .map(start)
      .filter((f) => Math.abs(f - target) < 0x400)[0];
  const equippedByte = near(equippedHas);
  const savedByte = near(savedHas);
  if (equippedByte === undefined || savedByte === undefined) return "no row byte getters";
  const hook = (site: number, n: number): EntryHook => ({
    hook: n,
    site,
    words: 2,
    regs: true,
    resume: [at(site), jTo(site + 8), at(site + 4)],
  });
  for (const f of [model, savedModel, equippedHas, savedHas, equippedByte, savedByte])
    if ([at(f), at(f + 4)].some((w) => w === JR_RA || (op(w) >= 1 && op(w) <= 7)))
      return `0x${f.toString(16)} starts with a jump`;
  return {
    hooks: [
      hook(model, HOOK.wardrobePlayers),
      hook(equippedHas, HOOK.wardrobePlayers),
      hook(equippedByte, HOOK.wardrobePlayers),
      hook(savedModel, HOOK.wardrobeSave),
      hook(savedHas, HOOK.wardrobeSave),
      hook(savedByte, HOOK.wardrobeSave),
    ],
    externs: {
      rf_wardrobe_players: luiLwAddress(at(loader - 12), at(loader - 8)),
      // model()'s tables, `lui; addiu` at these offsets into it.
      ...Object.fromEntries(
        (
          [
            ["legs", 0x54],
            ["head", 0xac],
            ["chest", 0x108],
            ["arms", 0x158],
            ["waist", 0x1a8],
          ] as const
        ).map(([name, k]) => [
          `rf_wardrobe_${name}`,
          ((at(model + k) << 16) + ((at(model + k + 4) << 16) >> 16)) >>> 0,
        ]),
      ),
    },
  };
}

export const wardrobeSpike: LoaderFeature = {
  title: "Wardrobe (spike)",
  prepare: ({ game }) => {
    const found = findWardrobe(game);
    if (typeof found === "string") return found;
    return {
      objects: decodeObjects(WARDROBE_OBJECTS),
      externs: found.externs,
      entryHooks: found.hooks,
      finish: (applied) => ({
        title: "Wardrobe (spike)",
        notes: [
          `Hooks: ${found.hooks.map((h) => `${h.hook}@0x${h.site.toString(16)}`).join(" ")}`,
        ],
        lines: [],
        summary: applied ? "Wardrobe spike: on" : "Wardrobe spike: not applied",
      }),
    };
  },
};
