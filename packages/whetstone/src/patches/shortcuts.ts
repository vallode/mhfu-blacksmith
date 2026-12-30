/**
 * Shortcuts (`hunter.shortcuts`): new ways between areas of a map that touch
 * but had none. The first is in the Swamp, between areas 8 and 9, by day and
 * by night: a cave mouth in 8's eastern cliff, and one beside the great root
 * in 9.
 *
 * All in the disc's own files, on every disc, with none of them longer:
 *
 * 1. `stage/stNNN.pac`: the model gets the mouth (`stage-mouth.ts`) and the
 *    collision a gap (`stage-hits.ts`). The room comes from the collision
 *    grid's empty cells, which each had an end mark of their own (about 5.5 KB
 *    a stage).
 * 2. `overlay/stageNNN.ovl`: the area's list of exit zones gets one more
 *    (`area-exits.ts` has their layout). Nothing is free after the list, so
 *    either the area's info, which follows it and is only reached by its
 *    getter, moves to the zeros before the static constructor, or the list
 *    moves back into the zeros between it and the code.
 *
 * 3. `cockpit/mapN.tmh`: the area map gets the path (`map-path.ts`), which the
 *    map in the corner of the screen shows too.
 *
 * Monsters don't take a shortcut: the areas each goes between are written in
 * its species' AI.
 */
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import type { Edits } from "../edits.js";
import type { GameData } from "../game/load.js";
import type { Report, ReportLine } from "../report.js";
import { drawPath, type MapPath } from "./map-path.js";
import { hiLo, isBranch, op } from "./mips.js";
import { addMouth, ARRIVAL_DEPTH, ZONE_DEPTH, ZONE_RADIUS, type End } from "./shortcut-ends.js";
import { mouthAxes } from "./stage-mouth.js";

const JR_RA = 0x03e00008;
const ZONE_BYTES = 0x34;
/** Its last byte, at 0x40, counts what's listed at 0x38: left behind, the game takes code for it. */
const INFO_BYTES = 0x44;
const INFO_ZONES = 0x30;
const INFO_COUNT = 0x3d;
export interface Shortcut {
  name: string;
  /** Each pair of stages it joins: by day, by night. */
  stages: readonly (readonly [number, number])[];
  ends: readonly [End, End];
  /** Its path on the area map. */
  path: MapPath;
}

export const SHORTCUTS: readonly Shortcut[] = [
  {
    name: "Swamp: areas 8 and 9",
    stages: [
      [156, 155],
      [70, 69],
    ],
    ends: [
      {
        // The eastern cliff, a little south of the dead tree.
        mouth: {
          x: 17660,
          y: -20,
          z: 10145,
          into: [0.803, -0.596],
          half: 230,
          height: 330,
          shades: [0, -0.3, -1.4, -2.4, -3.3, -4],
          ragged: 2,
          fade: true,
          grass: 140,
          boulders: [
            { s: -375, y: 35, d: -5, radius: 165 },
            { s: -560, y: 20, d: 20, radius: 120 },
            { s: 380, y: 40, d: 5, radius: 150 },
          ],
        },
        ground: -30,
      },
      {
        mouth: {
          x: 8330,
          y: 0,
          z: 6010,
          into: [-0.92, -0.39],
          half: 230,
          height: 350,
          shades: [0, 0, -1.5, -3, -4, -4.5],
          ragged: 2,
          boulders: [
            { s: -375, y: -25, d: 15, radius: 150 },
            { s: 370, y: -25, d: 15, radius: 155 },
            { s: 545, y: -20, d: 40, radius: 105 },
          ],
        },
        ground: -30,
      },
    ],
    path: {
      texture: "map4",
      edge: [97, 33],
      from: { dark: [95, 34], light: [96, 35] },
      to: { dark: [102, 34], light: [103, 33] },
      // Out of 8's tip, down beside its southern path, under 9's western one and into 9.
      corners: [
        [95, 28],
        [98, 28],
        [98, 37],
        [107, 37],
      ],
      turns: 101,
      under: [101, 104],
    },
  },
];

const ZONE_HEIGHT = 1500;

/** The exit zone at `from`'s mouth, to the stage at the other end. */
function zoneOf(from: End, to: End, stage: number): Buffer {
  const zone = Buffer.alloc(ZONE_BYTES);
  zone.writeUInt16LE(stage, 0);
  const [x, , z] = mouthAxes(from.mouth).world([0, 0, ZONE_DEPTH]);
  const [ax, , az] = mouthAxes(to.mouth).world([0, 0, ARRIVAL_DEPTH]);
  [x, from.ground - 100, z, ZONE_RADIUS, ZONE_HEIGHT].forEach((v, k) =>
    zone.writeFloatLE(v, 4 + k * 4),
  );
  [ax, to.ground, az].forEach((v, k) => zone.writeFloatLE(v, 0x24 + k * 4));
  // Out of the rock; 0 faces +z and a quarter turn +x.
  const facing = Math.atan2(-to.mouth.into[0], -to.mouth.into[1]);
  zone.writeUInt32LE(Math.round((facing / Math.PI) * 0x8000) & 0xffff, 0x30);
  return zone;
}

/** `jr` or `jalr` ("special", functions 8 and 9), `j` or `jal`, or a branch. */
const jumps = (w: number): boolean =>
  (op(w) === 0 && (w & 0x3e) === 8) || op(w) === 2 || op(w) === 3 || isBranch(w);

/** The overlay with one more exit zone, or why it can't have it. */
export function addZone(overlay: Buffer, zone: Buffer): Buffer | string {
  const ovl = Buffer.from(overlay);
  const word = (at: number) => ovl.readUInt32LE(at);
  const base = word(8);
  const end = 0x80 + word(0xc) + word(0x10);
  const clear = (from: number, to: number) => ovl.subarray(from, to).every((b) => b === 0);
  for (let at = 0x80; at + 12 <= end; at += 4) {
    // The info's getter: `lui $v0; jr $ra; addiu $v0, $v0`.
    if (word(at) >>> 16 !== 0x3c02 || word(at + 4) !== JR_RA) continue;
    if (word(at + 8) >>> 16 !== 0x2442) continue;
    const info = hiLo(word(at), word(at + 8)) - base;
    if (info < 0x80 || info + INFO_BYTES > end) continue;
    const list = word(info + INFO_ZONES) - base;
    const count = ovl[info + INFO_COUNT]!;
    const listEnd = list + count * ZONE_BYTES;
    if (!count || listEnd !== info) continue;
    const zones = Buffer.concat([ovl.subarray(list, listEnd), zone]);

    // Before the list: back over the zeros between it and the code. The list's
    // last word and the info's first are both 0, so they can be the same one.
    let free = list;
    while (free > 0x80 && word(free - 4) === 0) free -= 4;
    // A zero after a jump or a branch is its delay slot.
    if (jumps(word(free - 4))) free += 4;
    if (word(info) === 0) {
      const start = info + 4 - zones.length;
      const turned = Buffer.concat([zone, ovl.subarray(list, listEnd)]);
      if (start >= free && turned.readUInt32LE(turned.length - 4) === 0) {
        turned.copy(ovl, start);
        ovl.writeUInt32LE(base + start, info + INFO_ZONES);
        ovl[info + INFO_COUNT] = count + 1;
        return ovl;
      }
    }
    // Or the info goes to the zeros before the static constructor, on its 0x80 line.
    const constructor = word(word(0x18) - base) - base;
    const moved = constructor - INFO_BYTES;
    if (moved < info + INFO_BYTES || !clear(moved - 0x20, constructor)) {
      return "its overlay has no room for another exit";
    }
    const block = Buffer.from(ovl.subarray(info, info + INFO_BYTES));
    ovl.fill(0, info, info + INFO_BYTES);
    zones.copy(ovl, list);
    block[INFO_COUNT] = count + 1;
    block.copy(ovl, moved);
    const address = base + moved;
    ovl.writeUInt16LE((address + 0x8000) >>> 16, at);
    ovl.writeUInt16LE(address & 0xffff, at + 8);
    return ovl;
  }
  return "its overlay's exits can't be read";
}

/** Adds every shortcut that fits this disc, and says which. */
export function patchShortcuts(
  game: GameData,
  edits: Edits,
  shortcuts: readonly Shortcut[] = SHORTCUTS,
): Report {
  const files = new Map<string, number>();
  for (const [index, name] of loadFileList(game.region)) files.set(name, index);
  const lines: ReportLine[] = [];
  for (const { name, stages, ends, path } of shortcuts) {
    const made = new Map<number, Buffer>();
    let why: string | null = null;
    for (const pair of stages) {
      for (const k of [0, 1] as const) {
        const number = String(pair[k]).padStart(3, "0");
        const [pack, overlay] = [`stage/st${number}.pac`, `overlay/stage${number}.ovl`].map((f) =>
          files.get(f),
        );
        if (pack === undefined || overlay === undefined) {
          why ??= `stage ${number} isn't on this disc`;
          continue;
        }
        try {
          const mouth = addMouth(edits.dataFileNow(pack), ends[k].mouth);
          const zone = zoneOf(ends[k], ends[1 - k]!, pair[1 - k]!);
          const exits = addZone(edits.dataFileNow(overlay), zone);
          if (typeof mouth === "string") why ??= `stage ${number}: ${mouth}`;
          else made.set(pack, mouth);
          if (typeof exits === "string") why ??= `stage ${number}: ${exits}`;
          else made.set(overlay, exits);
        } catch (error) {
          why ??= `stage ${number}: ${(error as Error).message}`;
        }
      }
    }
    const map = files.get(`cockpit/${path.texture}.tmh`);
    if (map === undefined) why ??= "its map isn't on this disc";
    else {
      try {
        const drawn = Buffer.from(edits.dataFileNow(map));
        why ??= drawPath(drawn, path);
        made.set(map, drawn);
      } catch (error) {
        why ??= `its map: ${(error as Error).message}`;
      }
    }
    // All of it or none: a way out needs its way back.
    if (why) lines.push({ where: name, text: `not applied (${why})` });
    else {
      for (const [index, data] of made) data.copy(edits.dataFile(index));
      lines.push({ where: name, text: "joined" });
    }
  }
  return {
    title: "Shortcuts",
    notes: ["New ways between areas of a map. Monsters don't take them."],
    lines,
    summary: `Shortcuts: ${lines.map(({ where, text }) => `${where}: ${text}`).join("; ")}`,
  };
}
