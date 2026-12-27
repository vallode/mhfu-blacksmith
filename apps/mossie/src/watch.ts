/**
 * The ad hoc servers watched from outside their machines: what their own
 * alerts (apps/adhoc-server/src/alerts.ts) can't say is that the machine is
 * gone. The minute cron asks each server's public /status, and once an hour
 * when the newest backup is from (backups.ts), and posts to the alerts'
 * Discord channel when one has been down for SURE_AFTER checks or the backups have
 * stopped, then again when it's over. Off without ALERT_WEBHOOK.
 */
import { fetchCounts, type StatusNamespace } from "./adhoc-status.js";
import { newestBackup, type BackupEnv } from "./backups.js";

export interface WatchEnv extends BackupEnv {
  /** The Discord webhook the servers' own alerts go to, a secret. */
  ALERT_WEBHOOK?: string;
  /** The servers: `EU Germany=http://…/status,SG Singapore=http://…/status`. */
  ADHOC_WATCH?: string;
  STATUS_MESSAGE?: StatusNamespace;
}

/** Checks in a row before trouble is said (a restart takes seconds), and before its end is. */
export const SURE_AFTER = 3;
/** The server makes one an hour. */
export const BACKUP_LATE_MS = 3 * 3_600_000;
/** The minute of the hour the backups are looked at, while all is well. */
export const BACKUP_MINUTE = 30;
const GUIDE = "<https://github.com/vallode/mhfu-blacksmith/blob/main/docs/adhoc-recovery.md>";

/**
 * What's wrong now, by server's name or BACKUPS: checks missed, since when, whether it's been
 * said, and once it answers again, how many times and since when.
 */
type Trouble = Record<
  string,
  { missed: number; since: number; said?: boolean; good?: number; upAt?: number }
>;
const BACKUPS = "backups";

export function parseServers(text = ""): { name: string; url: string }[] {
  return text.split(",").flatMap((entry) => {
    const at = entry.indexOf("=");
    const name = entry.slice(0, at).trim();
    const url = entry.slice(at + 1).trim();
    return at > 0 && name && url ? [{ name, url }] : [];
  });
}

const minutes = (ms: number) => {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

/** One run of the cron, `now` the minute it's for. */
export async function watch(
  env: WatchEnv,
  now: number,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const { ALERT_WEBHOOK: webhook, STATUS_MESSAGE: namespace } = env;
  if (!webhook || !namespace) return;
  const object = namespace.get(namespace.idFromName("watch"));
  const saved = await (await object.fetch("https://status/watch")).text();
  const trouble: Trouble = saved ? (JSON.parse(saved) as Trouble) : {};

  const post = async (content: string) => {
    const res = await fetcher(webhook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "Mossie", content, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Posting an alert: ${res.status}`);
  };
  /** Takes in a check. What couldn't be posted isn't remembered as said, so the next run tries again. */
  const note = async (key: string, ok: boolean, bad: string, good: (ms: number) => string) => {
    const was = trouble[key];
    if (ok) {
      if (was?.said) {
        was.good = (was.good ?? 0) + 1;
        was.upAt ??= now;
        if (was.good < SURE_AFTER) return;
        await post(good(was.upAt - was.since));
      }
      delete trouble[key];
      return;
    }
    const is = (trouble[key] = {
      since: was?.since ?? now,
      said: was?.said,
      missed: (was?.missed ?? 0) + 1,
    });
    if (is.said || is.missed < SURE_AFTER) return;
    await post(bad);
    is.said = true;
  };

  const servers = parseServers(env.ADHOC_WATCH);
  // One no longer watched, whose trouble would be told as if it had gone on until it was again.
  for (const key of Object.keys(trouble))
    if (key !== BACKUPS && !servers.some((s) => s.name === key)) delete trouble[key];
  const answers = await Promise.all(servers.map(({ url }) => fetchCounts(url, fetcher)));
  const jobs = servers.map(({ name }, k) =>
    note(
      name,
      answers[k] !== undefined,
      `**${name} is down**: it hasn't answered ${SURE_AFTER} checks in a row, a minute apart. What to do: ${GUIDE}`,
      (ms) => `**${name} is back**, after ${minutes(ms)}`,
    ),
  );
  const { BACKUPS: bucket } = env;
  // Every minute while something is wrong, to be sure of it and for an alert Discord didn't take.
  if (bucket && (trouble[BACKUPS] || new Date(now).getUTCMinutes() === BACKUP_MINUTE))
    jobs.push(
      newestBackup(bucket, now)
        .then(
          (at) => ({
            at,
            why: at === undefined ? "there are none" : `the newest is from <t:${at / 1000}:f>`,
          }),
          (error: Error) => ({ at: undefined, why: `the bucket can't be read (${error.message})` }),
        )
        .then(({ at, why }) =>
          note(
            BACKUPS,
            at !== undefined && now - at < BACKUP_LATE_MS,
            `**No backups**: ${why}. What to do: ${GUIDE}`,
            () => "**Backups are coming in again**",
          ),
        ),
    );
  const results = await Promise.allSettled(jobs);
  const text = JSON.stringify(trouble);
  if (text !== (saved || "{}"))
    await object.fetch("https://status/watch", { method: "PUT", body: text });
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
}
