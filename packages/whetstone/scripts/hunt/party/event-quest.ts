/** An Event Quest for a test's server to hand out: a quest of the disc's under an Event Quest's ID. */
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FileSource } from "mhfu-extract/src/container/source.js";
import { OverlaySource, PatchableImage } from "../../../src/disc/image.js";
import { buildEventQuest } from "../../../src/event-quest.js";
import { loadGame } from "../../../src/game/load.js";

export const EVENT_QUEST_ID = 60100;
/** Reckless Bulldrome Hunter. */
export const BULLDROME = 2;
/** Who may take it (u8, "HR 4 Or Above Only"): 0 for anyone, as the saves' ranks differ by disc. */
const CONDITION = 0x69;

export async function writeEventQuest(iso: string, dir: string, quest = BULLDROME): Promise<void> {
  const file = new FileSource(iso);
  try {
    const source = new OverlaySource(file);
    const { quests } = await loadGame(source, new PatchableImage(source).iso);
    const base = quests.find((q) => q.parsed.header.questId === quest);
    if (!base) throw new Error(`No quest ${quest} on ${iso}.`);
    const { payload } = buildEventQuest(base.file.payload, {
      id: EVENT_QUEST_ID,
      text: { title: quest === BULLDROME ? "Weekly: Bulldrome!" : "Weekly" },
    });
    payload.writeUInt8(0, CONDITION);
    mkdirSync(dir, { recursive: true });
    const out = path.join(dir, "weekly.mib");
    writeFileSync(out, payload);
    // The server leaves a file alone that has only just changed: it may be half copied.
    const before = Date.now() / 1000 - 60;
    utimesSync(out, before, before);
  } finally {
    file.close();
  }
}
