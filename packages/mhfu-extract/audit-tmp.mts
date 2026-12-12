import { readFile } from "node:fs/promises";
import { BinaryReader } from "./src/binary/reader.js";
import { loadMonsterOverlays } from "./src/monsters/overlays.js";
import { readMonsterTables } from "./src/monsters/read.js";
import { REWARD_RANKS } from "./src/monsters/rewards.js";
import { JP_BASE_ADDRESS } from "./src/tables/offsets.js";
import { MONSTER_OVERLAY, parseDropSlot } from "./src/overlay/monsters.js";
import { readQuestsFromUnpackedDir } from "./src/cli/extract.js";
import { isPlaceholderQuest } from "./src/emit/quests.js";
const U = ".cache/mhfu";
const t = readMonsterTables(await loadMonsterOverlays(U), {
  reader: new BinaryReader(await readFile(`${U}/eboot.bin`)),
  baseAddress: JP_BASE_ADDRESS,
});
const { quests } = await readQuestsFromUnpackedDir(U, "eu");
const items = JSON.parse(await readFile("../../data/strings/en.json", "utf8")).item;
const hunted = new Map<number, Set<string>>();
for (const q of quests) {
  if (isPlaceholderQuest(q)) continue;
  const slot = REWARD_RANKS[q.header.rank];
  if (!slot) continue;
  const ids = new Set([
    q.header.targetId,
    ...q.largeMonsters.map((m) => m.monsterId),
    ...q.smallMonsters.flatMap((s) => s.monsters.map((m) => m.monsterId)),
  ]);
  for (const id of ids) {
    if (!hunted.has(id)) hunted.set(id, new Set());
    hunted.get(id)!.add(slot);
  }
}
let total = 0;
for (const m of MONSTER_OVERLAY) {
  const slots = [...(hunted.get(m.id) ?? [])].filter((s) =>
    ["unranked", "low", "high", "g"].includes(s),
  );
  const have = new Set<string>();
  for (const g of Object.values(m.drops ?? {}))
    for (const s of Object.values(g as any)) {
      const p = parseDropSlot(s as string);
      have.add(`${p.kind === "break" ? "break:" + p.breakType : p.kind}/${p.rank}`);
    }
  const carveSlots = [...have].some((k) => k.startsWith("carve/"));
  const miss: string[] = [];
  const cv = t.carves.find((c) => c.emId === m.id) as any;
  const check = (k: string, r: string, l: any[] | undefined) => {
    if (!l?.length || l.every((e) => !items[e.itemId]) || have.has(`${k}/${r}`)) return;
    miss.push(
      `${k}/${r}[${l
        .map((e) => items[e.itemId])
        .join("+")
        .slice(0, 30)}]`,
    );
  };
  for (const r of slots) {
    for (const k of ["body", "tail", "shiny"])
      if (!(k === "body" && carveSlots)) check(k, r, cv?.[k]?.[r]);
    for (const c of t.capBreak.filter((c) => c.emId === m.id))
      check(c.type === 128 ? "capture" : `break:${c.type}`, r, (c.ranks as any)[r]);
  }
  total += miss.length;
  if (miss.length)
    console.log(m.id, m.name, `[${slots}]`, miss.length, miss.join(" ").slice(0, 400));
}
console.log("total missing groups", total);
