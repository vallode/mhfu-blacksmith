/** An Event Quest for a test's server to hand out: a quest of the disc's under an Event Quest's ID. */
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FileSource } from "mhfu-extract/src/container/source.js";
import { OverlaySource, PatchableImage } from "../../../src/disc/image.js";
import { buildEventQuest } from "../../../src/event-quest.js";
import { loadGame } from "../../../src/game/load.js";

const EVENT_QUEST_ID = 60100;
/** Reckless Bulldrome Hunter. */
const BASE = 2;

export async function writeEventQuest(iso: string, dir: string): Promise<void> {
  const file = new FileSource(iso);
  try {
    const source = new OverlaySource(file);
    const { quests } = await loadGame(source, new PatchableImage(source).iso);
    const base = quests.find((q) => q.parsed.header.questId === BASE);
    if (!base) throw new Error(`No quest ${BASE} on ${iso}.`);
    const { payload } = buildEventQuest(base.file.payload, {
      id: EVENT_QUEST_ID,
      text: { title: "Weekly: Bulldrome!" },
    });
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
