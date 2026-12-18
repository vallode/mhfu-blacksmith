/**
 * Large monsters scatter small ones (`monsterAi.smallHits`): a large
 * monster's attack on a small monster does its full damage, and the small
 * monster is called to move on. Blob code (`blob/small-hits.c`), on the hit
 * hook (hook 7).
 *
 * What the game does (EU `game_sub` and `game_task`, read statically):
 *
 * - The attacks' check (EU 0x09C41E58) tests every live attack against the
 *   monsters first (manager slots, `+0x1220`), then the hunters. A monster's
 *   attack goes through the same hit on a monster (EU 0x09C43458) as a
 *   hunter's: for a monster attacker (`+0x1E9` not 0) it skips the weapon's
 *   sums (sharpness, motion value) and takes the attack's power (`+0x1E`)
 *   times `+0x77`/100, then quarters it (EU 0x09C44A00, `obj+0xF` the owner
 *   a monster) unless the target is breakable rocks (emID 29). A large
 *   monster's attack of power 45 did 11 to a Velociprey of 70.
 * - The quartered damage goes into the part's damage (`+0x3B8`) just before
 *   the status buildup call that hook 7 takes, and the target gets the
 *   attack's reaction (`+0x3CA`) and a hit to answer (`+0x285`), as from a
 *   hunter. Online, a monster another console runs skips all of it (EU
 *   0x09C44ED8, `+0x6DB`), so the hook runs only where the monster is run.
 * - A call to move on (EU 0x09AD0F70: `+0x544` 1, the reason at `+0x545`,
 *   the priority at `+0x53D`, never over a higher one, `+0x638` bit 0x10)
 *   is what limping large monsters get. Each species' class answers hits at
 *   its vtable `+0x84`; Kelbi's (EU 0x09ADAA30) first makes that call itself
 *   (reason 1, priority 0x90) when an aware large monster is in its area.
 *   The AI answers it with op `1b 00 01` (EU 0x09ABEC10, "if the call is
 *   1"), which only these species' scripts have: Kelbi, Anteka, Aptonoth,
 *   Apceros, Popo, Felyne, Melynx, Cephalos, Blango and Conga. The raptors,
 *   Mosswine, Bullfango, Vespoids, Hornetaurs, Remobra, Hermitaur,
 *   Ceanataur, Shakalakas and the Great Thunderbug never test it.
 */
import { SMALL_HITS_OBJECTS } from "../blob/small-hits-object.js";
import { decodeObjects } from "../blob/link.js";
import type { LoaderFeature } from "../mods.js";
import { findHitSite } from "./game-hooks.js";
import { findMonsterExterns } from "./monster-hp.js";

export const smallHits: LoaderFeature = {
  title: "Large monsters scatter small ones",
  on: (settings) => settings["monsterAi.smallHits"],
  prepare: ({ game }) => {
    const sub = game.gameSub.ovl;
    const hit = findHitSite(sub.reader.buf, sub.loadBase);
    if (typeof hit === "string") return hit;
    const { ovl } = game.gameTask;
    const monsters = findMonsterExterns(ovl.reader.buf, ovl);
    if (typeof monsters === "string") return monsters;
    return {
      objects: decodeObjects(SMALL_HITS_OBJECTS),
      externs: { rf_em_chunks: monsters.rf_em_chunks! },
      hit,
      report: {
        title: "Large monsters scatter small ones",
        notes: [
          "A large monster's attack on a small monster does its full damage, not a quarter, and calls it to move on: Kelbi, Anteka, Aptonoth, Apceros, Popo, Felynes, Melynx, Cephalos, Blangos and Congas run for another area.",
        ],
        lines: [],
        summary: "Large monsters scatter small ones: on",
      },
    };
  },
};
