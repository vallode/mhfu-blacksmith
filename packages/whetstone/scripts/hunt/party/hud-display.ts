/**
 * The quest HUD's settings with a party: a hunter on each of them, and what a
 * partner's health does to the names on every game.
 */
import { SAVE } from "./game.js";
import type { Member } from "./member.js";
import type { Party } from "./party.js";
import type { PartyTest } from "./tests.js";

/** rf_save_data's fields (blob/rf.h), each its choice + 1. */
const DATA = SAVE + 0x666e0;
const ITEMS_PLACE = DATA + 3783;
const WHOLE_HUD = DATA + 3787;
const [ALWAYS, AUTO, HOLD_L] = [1, 2, 3];
const MIDDLE = 2;

/** hud-show.c's parts: how far out each is, 0 in place to OUT gone, 4 bytes apart. */
const PARTS = ["minimap", "item bar", "health", "sharpness", "names"] as const;
type Part = (typeof PARTS)[number];
const OUT = 6;

const HEALTH = 0x2e4;
const HEALTH_MOST = 0x41e;

/** Everyone's settings, from the first hunter. */
const MODES = [AUTO, ALWAYS, HOLD_L, AUTO];

/** The bowgun's slot in the box this test packs, and what else is in it. */
const BOWGUN = 0;
const BOX = [[6, 70]] as const;

async function parts(m: Member): Promise<Record<Part, number>> {
  const raw = await m.psp.read(m.variable("hud-show.c parts"), PARTS.length * 4);
  return Object.fromEntries(PARTS.map((p, k) => [p, raw[k * 4]!])) as Record<Part, number>;
}

/** Waits until exactly `shown` are on `m`'s screen, and the rest off it. */
async function shows(m: Member, when: string, shown: readonly Part[]): Promise<void> {
  await m.until(
    `${shown.join(", ") || "clear screen"} (${when})`,
    async () => {
      const now = await parts(m);
      return PARTS.every((p) => now[p] === (shown.includes(p) ? 0 : OUT));
    },
    20,
  );
  m.log(`ok: ${when}, shows ${shown.join(", ") || "nothing"}`);
}

/** `onAuto`: what those on AUTO show then, by whether they're the one it's about, the first hunter. */
function everyone(
  party: Party,
  when: string,
  onAuto: { own?: readonly Part[]; others?: readonly Part[] } = {},
): Promise<void> {
  return party.each((m) => {
    const mode = MODES[m.index];
    const needed = (m.index ? onAuto.others : onAuto.own) ?? [];
    return shows(m, when, mode === ALWAYS ? PARTS : mode === AUTO ? needed : []);
  });
}

export const hudDisplay: PartyTest = {
  name: "hud-display",
  what: "the quest HUD on ALWAYS, AUTO and HOLD L in one party: a hurt partner brings the names back",
  async run(party, check) {
    await party.each((m) => m.give(BOX));
    await party.gather();
    const host = party.members[0]!;
    const gunner = party.members[3]!;
    await party.each((m) => (m === gunner ? m.equip(BOWGUN) : Promise.resolve()));
    await party.each(async (m) => {
      await m.psp.write(WHOLE_HUD, Buffer.from([MODES[m.index]!]));
      await m.psp.write(ITEMS_PLACE, Buffer.from([MIDDLE]));
    });
    await party.hunt();
    await check("in the quest");
    await everyone(party, "at rest");
    await party.pictures("rest");

    const most = await host.own16(HEALTH_MOST);
    await host.setOwn16(HEALTH, Math.floor(most * 0.6));
    // Its own bars show; a partner over half health is nobody else's news.
    await everyone(party, "one at 60% health", { own: ["health"] });
    await party.wait(5);
    await everyone(party, "one at 60% for a while", { own: ["health"] });
    await host.setOwn16(HEALTH, Math.floor(most * 0.3));
    await everyone(party, "one at 30% health", { own: ["health"], others: ["names"] });
    await party.pictures("hurt");
    await host.setOwn16(HEALTH, most);
    await everyone(party, "healed");

    await party.each((m) => m.psp.hold("ltrigger"));
    await party.each((m) => shows(m, "with L held", PARTS));
    await party.pictures("held");
    await party.each((m) => m.psp.hold());
    await everyone(party, "with L let go");
    await party.goHome();
    await check("back in the hall");
  },
};
