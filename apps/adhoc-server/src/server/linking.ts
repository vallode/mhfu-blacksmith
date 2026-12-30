/** Hunters linked to Discord accounts, with what hangs on them: marks, hunts and the leaderboards. */
import { HuntLog } from "../hunts.js";
import { Linker } from "../link.js";
import { Marks } from "../marks.js";
import { StatsStore } from "../stats.js";
import { SqliteStore } from "../store.js";
import type { Log } from "./context.js";
import { discordEditor, onLinked } from "./discord.js";
import type { ServerOptions } from "./options.js";

export interface Linking {
  store: SqliteStore;
  stats: StatsStore;
  linker: Linker;
  marks: Marks;
}

/** Opens the links' database; `forgetHunter` ends what the hub knows an ID as, once it's another's. */
export function openLinking(
  options: ServerOptions,
  log: Log,
  forgetHunter: (hunter: string) => void,
): Linking {
  const store = new SqliteStore(options.linkDb ?? ":memory:");
  const stats = new StatsStore(store.db);
  const edit = options.discordAppId
    ? discordEditor(options.discordAppId, options.fetcher)
    : undefined;
  const hunts = new HuntLog({ stats, known: (id) => !!store.get(id), log });
  const linker = new Linker({
    store,
    linked: onLinked(() => marks, edit),
    other: (from, payload) => hunts.packet(from, payload),
    // Unlinked or relinked: the old ID's rows move or go, and no open login is it any more.
    replaced: (from, to) => {
      stats.replace(from, to);
      forgetHunter(from);
    },
    log,
  });
  const marks = new Marks({
    links: store,
    store,
    earlyTesterUntil: options.earlyTesterUntil,
    team: new Set(options.team?.map((t) => t.discordId)),
    hallSeconds: (hunter) => stats.hallSeconds(hunter),
  });
  stats.onHallSecondsChanged = (hunters) => {
    for (const h of hunters) marks.invalidateHunter(h);
  };
  // Accounts from before marks that never asked for theirs: a relink would stamp them late.
  for (const { discordId, since } of store.accounts()) marks.linked(discordId, since);
  return { store, stats, linker, marks };
}
