/** An endless hunt online: every game has the same monsters, and the next comes for everyone. */
import { AT } from "../layout.js";
import { questId } from "../quest.js";
import { isPointer, readUnit } from "../world.js";
import type { Member } from "./member.js";
import type { PartyTest } from "./tests.js";

const RANKS = [1221, 2238, 3235];
/** The last quest of the desk's level: the board lists the endless hunts after the game's own. */
const LAST = { left: 1 };
/** `run` in blob/endless.c, by offset. */
const PHASES = ["off", "setup", "fight", "break", "load", "finished"];
const RUN = { phase: 0, first: 6, next: 7, current: 8, hunts: 9, frames: 24 };
/** Seconds the next monster has: the break's 120, and its load. */
const NEXT_WITHIN = 135;
/** Hunts looked at. After the first, the break is cut to its last 20 s, which every body outlasts. */
const HUNTS = 5;
const CUT_TO = (120 - 20) * 30;

interface Sight {
  phase: string;
  first: number;
  next: number;
  current: number;
  hunts: number;
  frames: number;
  /** The large monster out, if any: its em ID, health, and whether this game runs it. */
  monster: {
    em: number;
    health: number;
    area: number;
    action: string;
    runs: boolean;
    address: number;
    y: number;
    life: number;
  } | null;
}

async function look(m: Member): Promise<Sight> {
  const run = await m.psp.read(m.variable("endless.c run"), 40);
  const manager = await m.psp.u32(AT.monsters);
  const unit = isPointer(manager) ? await m.psp.u32(manager + 0x1220) : 0;
  const raw = isPointer(unit) ? await m.psp.read(unit, 0x700) : null;
  const u = raw && readUnit(raw, unit);
  return {
    phase: PHASES[run[RUN.phase]!]!,
    first: run[RUN.first]!,
    next: run[RUN.next]!,
    current: run[RUN.current]!,
    hunts: run[RUN.hunts]!,
    frames: run.readUInt16LE(RUN.frames),
    monster: u && {
      em: u.kind,
      health: u.health,
      area: u.area,
      action: `${u.group}/${u.action}`,
      runs: raw[0x6db] === 1,
      address: unit,
      y: Math.round(u.y),
      life: raw[0x1d4]!,
    },
  };
}

export const endless: PartyTest = {
  name: "endless",
  what: "an endless hunt: the same monsters in every game, each coming for everyone after the break",
  hunters: 2,
  async run(party) {
    await party.gather();
    await party.departs(LAST);
    await party.arrive();
    const id = await questId(party.members[0]!);
    if (!RANKS.includes(id)) throw new Error(`they're on quest ${id}, not an endless hunt`);
    const sights = async (when: string) => {
      const seen = await Promise.all(party.members.map(look));
      party.log(`${when}: ${seen.map((s) => JSON.stringify(s)).join("\n             ")}`);
      return seen;
    };
    const wrong: string[] = [];
    for (let hunt = 1; hunt <= HUNTS; hunt++) {
      const seen = await sights(`hunt ${hunt}`);
      if (new Set(seen.map((s) => `${s.monster?.em}`)).size > 1)
        wrong.push(`hunt ${hunt}: monsters ${seen.map((s) => s.monster?.em).join(" and ")}`);
      if (new Set(seen.map((s) => s.next)).size > 1)
        wrong.push(`hunt ${hunt}: next ${seen.map((s) => s.next).join(" and ")}`);
      if (hunt === HUNTS) break;
      // Killed where it's run, as a hit would.
      const at = Math.max(
        0,
        seen.findIndex((s) => s.monster?.runs),
      );
      const killer = party.members[at]!;
      await killer.psp.write(seen[at]!.monster!.address + 0x2e4, Buffer.alloc(2));
      party.log(`${killer.name}'s game kills it`);
      const end = party.now + NEXT_WITHIN;
      if (hunt > 1) {
        await party.each((m) =>
          m.until("break", async () => (await look(m)).phase === "break", 10),
        );
        const cut = Buffer.alloc(2);
        cut.writeUInt16LE(CUT_TO);
        for (const m of party.members)
          await m.psp.write(m.variable("endless.c run") + RUN.frames, cut);
      }
      for (;;) {
        await party.wait(5);
        const now = await sights("  break");
        if (now.every((s) => s.hunts === hunt + 1 && s.monster)) break;
        if (party.now < end) continue;
        await party.pictures("no-monster");
        throw new Error(
          `${[...wrong, `hunt ${hunt + 1} never came: ${now.map((s) => s.phase).join(" and ")}`].join("\n    ")}`,
        );
      }
      await party.wait(3);
    }
    if (wrong.length) throw new Error(wrong.join("\n    "));
  },
};
