/**
 * `build-data`'s `skills` target: writes each skill tree's name, skills and
 * thresholds from the disc (`emit/skills.ts`) into `data/mhfu/skills.json`,
 * pairing by `SkillID`. Trees stay in the committed order, with new ones at
 * the end; a renamed tree keeps its old name as an alias.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  clearStringsCache,
  gameDataDir,
  readData,
  readRawData,
  readStringsDoc,
  serializeData,
  serializeStrings,
  stringsPath,
} from "game-data";
import type { EmittedSkill, EmittedSkillTree } from "../emit/skills.js";
import { GAME } from "../game.js";

interface CommittedTree {
  id: number;
  tree: string;
  aliases?: string[];
  skills: EmittedSkill[];
}

/** One tree's name or skill the disc changed; `before` or `after` is absent for an added or removed one. */
export interface SkillChange {
  tree: string;
  /** The skill's points, or null for the tree's own name. */
  points: number | null;
  before?: string;
  after?: string;
}

export interface SkillsMerge {
  content: { skills: CommittedTree[] } & Record<string, unknown>;
  changes: SkillChange[];
  /** Committed trees the disc has none of, left as they were. */
  missing: { id: number; name: string }[];
}

function skillChanges(
  tree: string,
  before: readonly EmittedSkill[],
  after: readonly EmittedSkill[],
): SkillChange[] {
  const old = new Map(before.map((s) => [s.points, s.name]));
  const now = new Map(after.map((s) => [s.points, s.name]));
  return [...new Set([...old.keys(), ...now.keys()])]
    .sort((a, b) => b - a)
    .filter((points) => old.get(points) !== now.get(points))
    .map((points) => ({ tree, points, before: old.get(points), after: now.get(points) }));
}

export function mergeSkills(committed: unknown, disc: readonly EmittedSkillTree[]): SkillsMerge {
  const doc = committed as SkillsMerge["content"];
  if (!Array.isArray(doc?.skills)) throw new Error("data/mhfu/skills.json has no skills array");
  const byId = new Map(disc.map((tree) => [tree.id, tree]));
  const changes: SkillChange[] = [];
  const missing: SkillsMerge["missing"] = [];

  const merged = doc.skills.map((tree) => {
    const found = byId.get(tree.id);
    if (!found) {
      missing.push({ id: tree.id, name: tree.tree });
      return tree;
    }
    byId.delete(tree.id);
    const out: CommittedTree = { ...tree, tree: found.tree, skills: found.skills };
    if (tree.tree !== found.tree) {
      changes.push({ tree: found.tree, points: null, before: tree.tree, after: found.tree });
      // Appended: records refer to aliases by position.
      out.aliases = [...new Set([...(tree.aliases ?? []), tree.tree])];
    }
    changes.push(...skillChanges(found.tree, tree.skills, found.skills));
    return out;
  });
  for (const tree of byId.values()) {
    changes.push({ tree: tree.tree, points: null, after: tree.tree });
    changes.push(...skillChanges(tree.tree, [], tree.skills));
    merged.push({ ...tree });
  }
  return { content: { ...doc, skills: merged }, changes, missing };
}

/** `data/mhfu/skills.json`'s trees with their IDs, which `readData`'s named view leaves out. */
export function readSkillTrees(dataDir: string): { skills: CommittedTree[] } {
  const raw = readRawData<{ skills: { id: number }[] }>(dataDir, GAME, "skills.json");
  const named = readData<{ skills: Omit<CommittedTree, "id">[] }>(dataDir, GAME, "skills.json");
  return { ...named, skills: named.skills.map((t, i) => ({ id: raw.skills[i]!.id, ...t })) };
}

/**
 * Writes merged trees as IDs and points into `data/mhfu/skills.json`, and their
 * names into `data/mhfu/strings/en.json`, dropping those of skills no tree has
 * any more. By ID, not `writeData`, which can't rename or add a tree.
 * Returns the files that changed.
 */
export function writeSkillTrees(
  dataDir: string,
  content: SkillsMerge["content"],
  dryRun = false,
): string[] {
  const strings = structuredClone(readStringsDoc(dataDir, GAME));
  const names: Record<string, string> = {};
  const trees = (strings.skill ??= {});
  for (const tree of content.skills) {
    trees[tree.id] = tree.tree;
    if (tree.aliases) ((strings.aliases ??= {}).skill ??= {})[tree.id] = tree.aliases;
    for (const skill of tree.skills) names[`${tree.id}:${skill.points}`] = skill.name;
  }
  strings.skill_activation = names;
  const raw = {
    ...content,
    skills: content.skills.map(({ tree: _, aliases: __, skills, ...rest }) => ({
      ...rest,
      skills: skills.map(({ name: _, ...skill }) => skill),
    })),
  };
  const files: [string, string][] = [
    [path.join(gameDataDir(dataDir, GAME), "skills.json"), serializeData(raw)],
    [stringsPath(dataDir, GAME), serializeStrings(strings)],
  ];
  const changed = files.filter(([file, text]) => readFileSync(file, "utf-8") !== text);
  if (!dryRun) {
    for (const [file, text] of changed) writeFileSync(file, text);
    clearStringsCache();
  }
  return changed.map(([file]) =>
    path.relative(gameDataDir(dataDir, GAME), file).split(path.sep).join("/"),
  );
}
