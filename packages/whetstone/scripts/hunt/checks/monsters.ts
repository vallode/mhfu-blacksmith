/** Watches large monsters for being stuck, falling out of the map or getting far away. */
import type { Check } from "../types.js";
import type { Unit, World } from "../world.js";

/** Rocks to break, a unit like any monster with 4,000 health: they never move (RF_EM_ROCKS in blob/rf.h). */
const ROCKS = 29;
/** Basarios holds this action, disguised as a rock, until it's woken. */
const DISGUISED = { kind: 22, group: 0, action: 22 };
/** Large monsters only: their health pool is at least this. */
const LARGE_HEALTH = 300;
/** How far a monster may drift and still count as motionless. */
const STILL_RADIUS = 1;
/** Seconds a monster must hold perfectly still to count as stuck. */
const STUCK_SECONDS = 120;
/** Seconds the hunter may stand still while a monster's time counts. */
const HUNTER_STILL = 10;
/** How far a monster must fall below both its first height and the hunter: some fly in from this high. */
const FALL_DEPTH = 6000;
/** How far from the hunter, on the ground, a monster counts as off the map. */
const MAP_DISTANCE = 60000;
/** Seconds a fall or an off-map position must last. */
const LAST_SECONDS = 3;

interface Watched {
  kind: number;
  area: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  group: number;
  action: number;
  step: number;
  /** When the current pose began, or null after a gap in looking. */
  stillSince: number | null;
  /** Height first seen in this area. */
  startY: number;
  /** When the fall below startY began, or null. */
  fellSince: number | null;
  /** When the distance past MAP_DISTANCE began, or null. */
  farSince: number | null;
}

/** Says which monster and where, for a failure sentence. */
function name(monster: Unit): string {
  const { kind, area, action, x, y, z } = monster;
  return `monster em ${kind} in area ${area}, action ${action} at (${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)})`;
}

function disguised({ kind, group, action }: Unit): boolean {
  return kind === DISGUISED.kind && group === DISGUISED.group && action === DISGUISED.action;
}

function sound(value: number): boolean {
  return Number.isFinite(value);
}

export function monsters(): Check {
  const watched = new Map<number, Watched>();

  /** Resets the timers of everything watched, so a gap in looking can't make one fire. */
  const pause = () => {
    for (const w of watched.values()) {
      w.stillSince = null;
      w.fellSince = null;
      w.farSince = null;
    }
  };

  /** The hunter's last pose, and when it was taken. */
  let hunterPose = "";
  let hunterAt = 0;

  return {
    name: "monsters",
    look(world: World): string | null {
      if (world.place !== "quest") {
        watched.clear();
        return null;
      }
      if (!sound(world.time)) {
        pause();
        return null;
      }
      const hunter = world.hunter;
      const units = world.monsters.filter((m) => m.kind !== ROCKS);
      // A missing or garbled hunter and monster means the memory may be mid-load.
      const garbled = (m: Unit) => !sound(m.x) || !sound(m.y) || !sound(m.z) || !sound(m.yaw);
      if (
        !hunter ||
        !sound(hunter.x) ||
        !sound(hunter.z) ||
        units.some(
          (m) =>
            m.health > 0 && m.maxHealth >= LARGE_HEALTH && m.area === hunter.area && garbled(m),
        )
      ) {
        pause();
        return null;
      }

      // The hunter still too: a results screen or a menu holds everything (`frozen` has those).
      const { x, y, z, yaw, action, step } = hunter;
      const now = [x, y, z, yaw, action, step].join();
      if (now !== hunterPose) [hunterPose, hunterAt] = [now, world.time];
      else if (world.time - hunterAt > HUNTER_STILL) {
        pause();
        return null;
      }

      const present = new Set<number>();
      for (const m of units) {
        present.add(m.address);
        const known = watched.get(m.address);
        if (known && (known.kind !== m.kind || known.area !== m.area)) {
          watched.delete(m.address);
        }
        if (m.health <= 0) watched.delete(m.address);
      }
      for (const address of watched.keys()) {
        if (!present.has(address)) watched.delete(address);
      }

      let failure: string | null = null;
      for (const m of units) {
        if (m.health <= 0) continue;
        if (m.maxHealth < LARGE_HEALTH) {
          watched.delete(m.address);
          continue;
        }
        if (m.area !== hunter.area) {
          // Not watched while the hunter is elsewhere; don't count that time.
          const known = watched.get(m.address);
          if (known) {
            known.stillSince = null;
            known.fellSince = null;
            known.farSince = null;
          }
          continue;
        }

        let w = watched.get(m.address);
        if (!w) {
          w = {
            kind: m.kind,
            area: m.area,
            x: m.x,
            y: m.y,
            z: m.z,
            yaw: m.yaw,
            group: m.group,
            action: m.action,
            step: m.step,
            stillSince: world.time,
            startY: m.y,
            fellSince: null,
            farSince: null,
          };
          watched.set(m.address, w);
        } else {
          const moved = Math.hypot(m.x - w.x, m.y - w.y, m.z - w.z) > STILL_RADIUS;
          if (
            w.stillSince === null ||
            disguised(m) ||
            moved ||
            m.yaw !== w.yaw ||
            m.group !== w.group ||
            m.action !== w.action ||
            m.step !== w.step
          ) {
            w.x = m.x;
            w.y = m.y;
            w.z = m.z;
            w.yaw = m.yaw;
            w.group = m.group;
            w.action = m.action;
            w.step = m.step;
            w.stillSince = world.time;
          }
        }

        const fallen = Math.min(w.startY, hunter.y) - m.y;
        if (fallen > FALL_DEPTH) {
          if (w.fellSince === null) w.fellSince = world.time;
        } else {
          w.fellSince = null;
        }

        const away = Math.hypot(m.x - hunter.x, m.z - hunter.z);
        if (away > MAP_DISTANCE) {
          if (w.farSince === null) w.farSince = world.time;
        } else {
          w.farSince = null;
        }

        if (failure === null) {
          if (w.stillSince !== null && world.time - w.stillSince >= STUCK_SECONDS) {
            failure = `${name(m)} has been stuck for ${(world.time - w.stillSince).toFixed(1)} seconds`;
          } else if (w.fellSince !== null && world.time - w.fellSince >= LAST_SECONDS) {
            failure = `${name(m)} fell ${fallen.toFixed(1)} below the hunter and where it was first seen`;
          } else if (w.farSince !== null && world.time - w.farSince >= LAST_SECONDS) {
            failure = `${name(m)} is ${away.toFixed(1)} from the hunter, off the map`;
          }
        }
      }
      return failure;
    },
  };
}
