/**
 * Monster wounds (`monsterAi.wounds`), after Monster Hunter Wilds but
 * without its stagger-lock: a large monster's part that flinches three times
 * opens a wound there, scored hide or cracked shell baked into the hide's own
 * texture on the side it was hit from; hits there do 15% more, and the
 * part's next flinch bursts it for the part's flinch threshold in bonus
 * damage. Neither brings a flinch closer. One wound a monster; it heals
 * after a minute, longer on a part slow to flinch. All of it is blob
 * code (`blob/wounds.c`) on the code loader's quest frame, hit (hook 7) and
 * scene draw (hook 8) hooks; docs/monsters.md, "Monster wounds", has the
 * rules and what they read.
 *
 * What it finds: the scene's draw and the GE list global, as the hunter's
 * silhouette does (`prepareSilhouette`), the monster manager and species
 * table (`findMonsterExterns`), and the hit hook's site, which it asks the
 * loader for (`hit`) as damage numbers do.
 */
import { decodeObjects } from "../blob/link.js";
import { WOUNDS_OBJECTS } from "../blob/wounds-object.js";
import type { LoaderFeature } from "../mods.js";
import { findBloodColours } from "./crab-blood.js";
import { direScars } from "./dire.js";
import { findHitSite } from "./game-hooks.js";
import { findMonsterExterns } from "./monster-hp.js";
import { prepareSilhouette } from "./silhouette.js";

export const woundObjects = () => decodeObjects(WOUNDS_OBJECTS);

export const monsterWounds: LoaderFeature = {
  title: "Monster wounds",
  on: (settings) => settings["monsterAi.wounds"],
  prepare: ({ game, settings }) => {
    const scene = prepareSilhouette(game.eboot!, "off");
    if (typeof scene === "string") return scene;
    const sub = game.gameSub.ovl;
    const hit = findHitSite(sub.reader.buf, sub.loadBase);
    if (typeof hit === "string") return hit;
    const { ovl } = game.gameTask;
    const monsters = findMonsterExterns(ovl.reader.buf, ovl);
    if (typeof monsters === "string") return monsters;
    // A Dire monster's scars, drawn by the same code.
    const dire = settings["elites.enabled"] ? direScars(game.eboot!) : null;
    const scars = typeof dire === "string" ? null : dire;
    return {
      objects: [...woundObjects(), ...(scars?.objects ?? [])],
      ...(scars && { data: scars.data, disc: scars.disc }),
      externs: {
        ...scars?.externs,
        // 2: a carapaceon's wound bleeds blue (crab-blood.ts); 1: red, as every other's.
        // Red too when the hits' blood stays as the game has it.
        rf_wounds_blue:
          settings["monsterAi.blueCrabBlood"] && findBloodColours(game.gameSub) !== undefined
            ? 2
            : 1,
        rf_wounds_list: scene.externs.rf_silhouette_list!,
        rf_wounds_camera: scene.externs.rf_silhouette_camera!,
        rf_wounds_draw: scene.externs.rf_silhouette_draw!,
        rf_game_task: monsters.rf_game_task!,
        rf_monsters: monsters.rf_monsters!,
        rf_em_chunks: monsters.rf_em_chunks!,
      },
      calls: scene.calls,
      hit,
      report: {
        title: "Monster wounds",
        notes: [
          "A large monster's part that flinches three times is wounded, its hide scored or its shell cracked on the side it was hit from; hits there do 15% more, and its next flinch bursts the wound for that flinch's threshold in bonus damage, with no extra flinch.",
        ],
        lines:
          typeof dire === "string" ? [{ where: "Dire monsters", text: `no scars: ${dire}` }] : [],
        summary: "Monster wounds: on",
      },
    };
  },
};
