/**
 * Vallode, the bird (`village.bird`): a small bird sits on a fence post in
 * Pokke Village and talks like
 * the village's NPCs: a red arrow over it, the confirm button, the game's own
 * message window. The blob code is `blob/village-bird.c`, on two calls of
 * hook 8 and the pad hook; this finds them, and the game's `show_message`
 * (`perks.ts`' signature) the window is made with.
 *
 * It draws as village-night.c's fireflies do, as nodes at the tail of the
 * scene's layer 5 (`prepareSilhouette`: the scene draw, the list the GE
 * commands go into and the renderer), and takes the hunter's place and the
 * pad from the town HUD's layer-11 draw (`prepareIntro`). Its bird is
 * the Hunter's House songbird, in `blob/bird-mesh.h`, made by
 * `scripts/bird-mesh.ts`.
 */
import { decodeObjects } from "../blob/link.js";
import { VILLAGE_BIRD_OBJECTS } from "../blob/village-bird-object.js";
import type { LoaderFeature } from "../mods.js";
import { prepareIntro } from "./intro.js";
import { findUnique, maskImmediates } from "./mips.js";
import { SHOW_MESSAGE_SIGNATURE } from "./perks.js";
import { findSoundExterns } from "./send-all.js";
import { prepareSilhouette } from "./silhouette.js";

export const villageBirdObjects = () => decodeObjects(VILLAGE_BIRD_OBJECTS);

/** The bird in Pokke Village. */
export const villageBird: LoaderFeature = {
  title: "Vallode, the bird",
  on: (settings) => settings["village.bird"],
  prepare: ({ game, sites, menus }) => {
    if (!game.eboot) return "no EBOOT on this disc";
    if (typeof sites === "string") return sites;
    const scene = prepareSilhouette(game.eboot, "off", false);
    if (typeof scene === "string") return scene;
    const town = prepareIntro(game.eboot, sites, menus);
    if (typeof town === "string") return town;
    const sound = findSoundExterns(game.eboot, sites.segment);
    if (typeof sound === "string") return sound;
    const [message] = findUnique(
      game.eboot,
      sites.segment,
      [SHOW_MESSAGE_SIGNATURE],
      maskImmediates,
    );
    if (message == null) return "this EBOOT's message code doesn't match";
    const townCall = town.calls[0]!;
    return {
      externs: {
        ...town.externs,
        rf_sound: sound.rf_sound!,
        rf_sound_object: sound.rf_sound_object!,
        rf_bird_list: scene.externs.rf_silhouette_list!,
        rf_bird_camera: scene.externs.rf_silhouette_camera!,
        rf_bird_draw: scene.externs.rf_silhouette_draw!,
        rf_bird_town: townCall.target,
        rf_bird_message: message,
      },
      calls: [...scene.calls, townCall],
      objects: villageBirdObjects(),
      report: {
        title: "Vallode, the bird",
        summary: "Vallode, the bird: a small bird on a fence post in Pokke Village, who talks",
        notes: [
          "A small bird sits on a fence post in Pokke Village. From close by the confirm button talks to it, in the game's own message window: it's Vallode, who makes Whetstone.",
        ],
        lines: [],
      },
    };
  },
};
