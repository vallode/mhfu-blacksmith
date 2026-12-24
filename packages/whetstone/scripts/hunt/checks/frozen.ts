import type { Check } from "../types.js";
import { pose, type World } from "../world.js";

const STILL_TOWN_QUEST = 5;
const STILL_LOADING = 20;
const LONG_LOADING = 90;
/**
 * How long a quest's every unit may stand still. Bots get past a
 * screen once nothing has moved for four seconds (`settle` in bots/common.ts),
 * so only one that no longer answers lasts.
 */
const STILL_WORLD = 90;
/** Lets a threshold reached in steps of a tenth of a second pass. */
const EPSILON = 1e-9;

/** The game's frame count has stopped or a load never ends. */
export function frozen(): Check {
  let began = false;
  let time = 0;
  let frames = 0;
  let place: World["place"] = "loading";
  /** Emulated seconds frames has stayed at its last value. */
  let still = 0;
  /** Emulated seconds place has stayed "loading". */
  let loading = 0;
  let posed = "";
  let posedAt = 0;

  return {
    name: "frozen",
    look(world) {
      const now = pose(world);
      if (now !== posed || world.place !== "quest") [posed, posedAt] = [now, world.time];
      else if (world.time - posedAt >= STILL_WORLD - EPSILON) {
        return `nothing in the quest has moved for ${STILL_WORLD} seconds, hunter area ${world.hunter?.area}`;
      }
      if (!began) {
        began = true;
        time = world.time;
        frames = world.frames;
        place = world.place;
        return null;
      }
      const dt = Math.max(0, world.time - time);
      time = Math.max(time, world.time);
      // A place change lets the load settle; don't time across it.
      if (world.place !== place) {
        frames = world.frames;
        place = world.place;
        still = 0;
        loading = 0;
        return null;
      }
      if (world.frames !== frames) {
        frames = world.frames;
        still = 0;
      } else {
        still += dt;
      }
      if (world.place === "loading") loading += dt;
      else loading = 0;

      const area = world.hunter ? `, hunter area ${world.hunter.area}` : "";
      const limit = world.place === "loading" ? STILL_LOADING : STILL_TOWN_QUEST;
      if (still >= limit - EPSILON) {
        return `frames have not changed for ${still.toFixed(1)} seconds in ${world.place}${area}`;
      }
      if (world.place === "loading" && loading >= LONG_LOADING - EPSILON) {
        return `place has stayed loading for ${loading.toFixed(1)} seconds${area}`;
      }
      return null;
    },
  };
}
