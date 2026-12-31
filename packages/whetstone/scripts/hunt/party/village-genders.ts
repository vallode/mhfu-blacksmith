/**
 * A man between two women online in the village: each stands and walks as their
 * own sex does in the others' games too, and goes on so right after a save,
 * which takes away and brings back the hunter idle ones were copied from. Every
 * pose blob/village-ghosts.c samples is held against the real hunters the games
 * keep to copy, each of its own player's sex.
 */
import { AT } from "../layout.js";
import { findBox, NET_ON, readBox, WANT } from "../online-ghosts.js";
import { CHARACTER, CHARACTER_SEX, ownUnit, units } from "./game.js";
import type { Member } from "./member.js";
import type { Party } from "./party.js";
import type { PartyTest } from "./tests.js";

const RECORD_SEX = AT.save + 0x30 + 0x10;
const UNIT_SEX = 0x4e0;
const MOTION = 0x324;
/** The lower body's motions, a man's and a woman's: standing and walking (`gaits`). */
const MOTIONS = [
  [1, 63],
  [2, 64],
] as const;
const JOINTS = 21;
const JOINT_BYTES = 0x250;
const JOINT_AT = 0x90;
/** Of a joint kept as three axes and a place, in floats: the place. */
const PLACE = 9;
/** The two sexes' skeletons differ by 2 units, and a look a tick apart by a little more. */
const CLOSE = 6;
const LOOKS = 40;
/** Save game's row in the START menu. */
const SAVE_ROW = 7;

/** Each joint's place, the skeleton's root first. */
type Pose = number[][];

/** How the hunter copied for `gait` stands in this game, once it's at that gait's motion. */
async function posed(m: Member, gait: number, sex: number): Promise<Pose | null> {
  const unit = (await units(m.psp))[gait + 1];
  if (!unit) return null;
  const motion = (await m.psp.read(unit + MOTION, 2)).readUInt16LE(0);
  if (motion !== MOTIONS[gait]![sex]) return null;
  const raw = await m.psp.read(await m.psp.u32(unit + 0x190), JOINTS * JOINT_BYTES);
  return Array.from({ length: JOINTS }, (_, j) =>
    [0, 1, 2].map((k) => raw.readFloatLE(j * JOINT_BYTES + JOINT_AT + 48 + k * 4)),
  );
}

/** The poses in rf_gait_joints (GAIT_AT), by gait and sex: a walk's two are of the sex the game's own hunter isn't. */
const SLOTS = 4;
const POSE_BYTES = JOINTS * 48;

/** What this game has sampled since the last look: [slot, pose]. */
async function sampled(m: Member): Promise<[number, Pose][]> {
  const at = m.variable("village-ghosts.c rf_gait_joints");
  const raw = await m.psp.read(at, SLOTS * POSE_BYTES);
  // Wiped, so an old pose is never taken for one that's drawn.
  await m.psp.write(at, Buffer.alloc(SLOTS * POSE_BYTES));
  const poses: [number, Pose][] = [];
  for (let slot = 0; slot < SLOTS; slot++) {
    const own = raw.subarray(slot * POSE_BYTES, (slot + 1) * POSE_BYTES);
    if (own.every((b) => !b)) continue;
    const pose = Array.from({ length: JOINTS }, (_, j) =>
      [0, 1, 2].map((k) => own.readFloatLE(j * 48 + (PLACE + k) * 4)),
    );
    poses.push([slot, pose]);
  }
  return poses;
}

/** The furthest any joint is from where the other pose has it. */
const apart = (a: Pose, b: Pose) =>
  Math.max(...a.map((p, j) => Math.hypot(...p.map((v, k) => v - b[j]![k]!))));

/** The furthest of `poses` from the nearest of `among`. */
const furthest = (poses: Pose[], among: Pose[]) =>
  Math.max(...poses.map((p) => Math.min(...among.map((q) => apart(p, q)))));

/** A man between two women. */
const sexOf = (m: Member) => (m.index === 1 ? 0 : 1);
const SEXES = ["a man", "a woman"];

/** The real hunters' poses, by gait and sex: every look's, as a save takes the standing ones away. */
type Real = [Pose[], Pose[]][];

async function compare(party: Party, when: string, gaits: readonly number[], real: Real) {
  const wrong: string[] = [];
  for (const gait of gaits) {
    const drawn = party.members.map(() => [[], []] as [Pose[], Pose[]]);
    await party.each(async (m) => {
      if (gait) {
        await m.psp.stick(0, 1);
        await m.wait(1);
      }
      await sampled(m);
      for (let k = 0; k < LOOKS; k++) {
        // To and fro, side by side: in each other's sight.
        if (gait && k % 10 === 0) await m.psp.stick(0, k % 20 ? 1 : -1);
        await m.wait(0.1);
        for (const [slot, pose] of await sampled(m)) {
          if (gait ? slot > 1 : slot < 2) drawn[m.index]![gait ? 1 - sexOf(m) : slot]!.push(pose);
        }
        const pose = await posed(m, gait, sexOf(m));
        if (pose) real[gait]![sexOf(m)]!.push(pose);
      }
      await m.psp.stick(0, 0);
    });
    for (const m of party.members) {
      for (const sex of [0, 1]) {
        // Who's here for it to draw; a walk of the player's own sex is copied, not sampled.
        if (!party.members.some((o) => o !== m && sexOf(o) === sex)) continue;
        if (gait && sex === sexOf(m)) continue;
        const poses = drawn[m.index]![sex]!;
        const what = `${SEXES[sex]} ${gait ? "walking" : "standing"} in ${m.name}'s game ${when}`;
        if (poses.length < LOOKS / 2) {
          wrong.push(`${what}: drawn as their own sex in ${poses.length} looks of ${LOOKS}`);
          continue;
        }
        const [theirs, others] = [real[gait]![sex]!, real[gait]![1 - sex]!];
        if (!theirs.length || !others.length) throw new Error(`No real hunters ${when}.`);
        const off = furthest(poses, theirs);
        const line = `${what}: ${off.toFixed(1)} from the real one, ${furthest(poses, others).toFixed(1)} from the other sex's`;
        party.log(line);
        if (off > CLOSE) wrong.push(line);
      }
    }
  }
  if (wrong.length) throw new Error(wrong.join("; "));
}

export const villageGenders: PartyTest = {
  name: "village-genders",
  what: "a man and two women in the village: each stands and walks as their own sex in the others' games, right after a save too",
  hunters: 3,
  async run(party) {
    const real: Real = [
      [[], []],
      [[], []],
    ];
    await party.each(async (m) => {
      // Whatever the save has.
      const sex = Buffer.from([sexOf(m)]);
      await m.psp.write(CHARACTER + CHARACTER_SEX, sex);
      await m.psp.write(RECORD_SEX, sex);
      const unit = await ownUnit(m.psp);
      await m.psp.write(unit + UNIT_SEX, sex);
      const at = await m.psp.read(unit + 0x40, 12);
      const [x, y, z] = [0, 4, 8].map((k) => at.readFloatLE(k)) as [number, number, number];
      await m.stand({ x: x + m.index * 110, y, z, facing: 0 });
      const box = await findBox(m.psp);
      await m.psp.write(box + WANT, Buffer.from([1, 0, 0, 0]));
      await m.until("village", async () => (await readBox(m.psp, box)).net === NET_ON, 30);
    });
    await party.wait(14); // a woman goes over to her own way to stand after 8 s
    await party.pictures("standing");
    await compare(party, "before the save", [0, 1], real);
    await party.each(async (m) => {
      await m.press("start", 1);
      for (let k = 0; k < SAVE_ROW; k++) await m.press("down", 0.3);
      await m.press("cross", 7);
      await m.press("circle", 1); // not to exit the game
      await m.until("walk again", () => m.walking(), 10);
    });
    await compare(party, "right after the save", [0], real);
    await party.pictures("saved");
    await compare(party, "after the save", [1], real);
  },
};
