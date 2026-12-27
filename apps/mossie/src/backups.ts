/**
 * The ad hoc server's backups, kept in the R2 bucket bound as BACKUPS, away
 * from the server's machine and its host. The server sends one an hour
 * (apps/adhoc-server/src/backup.ts has the request), signed with the secret
 * the two share, over the body's SHA-256: R2 checks the body against it, so
 * nothing here reads the whole file.
 *
 * Every copy is kept for KEEP_ALL_MS, then each day's first for KEEP_DAILY_MS,
 * so a hunter someone unlinks is gone from them by then. The cron deletes the
 * rest, whether new ones come or not, but never the newest.
 *
 * They only go in here. One comes out through the Cloudflare dashboard or
 * wrangler (docs/adhoc-recovery.md).
 */
import { timingSafeEqual } from "node:crypto";
import { signature } from "./link.js";

export const BACKUP_PATH = "/backup/";
const HOUR_MS = 3_600_000;
export const KEEP_ALL_MS = 48 * HOUR_MS;
export const KEEP_DAILY_MS = 30 * 24 * HOUR_MS;
/** How far a request's signed time may be from now. */
const MAX_SKEW_S = 60;
const MAX_BYTES = 90 * 1024 * 1024;

/** What this uses of an R2 bucket. */
export interface BackupBucket {
  put(
    key: string,
    value: ReadableStream | null,
    options: { sha256: string; onlyIf: { etagDoesNotMatch: string } },
  ): Promise<unknown>;
  list(options: { prefix: string }): Promise<{ objects: { key: string }[] }>;
  delete(keys: string[]): Promise<void>;
}

export interface BackupEnv {
  BACKUPS?: BackupBucket;
  ADHOC_API_SECRET?: string;
}

const PREFIX = "links-";
const NAME = /^links-(\d{4}-\d{2}-\d{2})T(\d{2})(\d{2})Z\.db\.gz$/;

/** When a backup was made (ms), from its name; undefined for any other. */
export function backupTime(name: string): number | undefined {
  const m = NAME.exec(name);
  const at = m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}Z`) : NaN;
  return Number.isNaN(at) ? undefined : at;
}

/** The minute of each hour the cron deletes at. */
export const PRUNE_MINUTE = 15;

/** The backups to delete: all but those the rules above keep. */
export function expired(names: string[], now: number): string[] {
  const days = new Set<string>();
  // By name is by age, so a day's first comes first.
  // One from the future is kept: the clock here may be the wrong one.
  const backups = names.filter((name) => backupTime(name) !== undefined).sort();
  const newest = backups.filter((name) => backupTime(name)! <= now).at(-1);
  return backups.filter((name) => {
    if (name === newest) return false;
    const at = backupTime(name)!;
    const day = name.slice(0, PREFIX.length + 10);
    const first = !days.has(day);
    days.add(day);
    const age = now - at;
    return !(age <= KEEP_ALL_MS || (first && age <= KEEP_DAILY_MS));
  });
}

// At most about 80 are kept, and a list gives 1000.
const names = async (bucket: BackupBucket) =>
  (await bucket.list({ prefix: PREFIX })).objects.map((o) => o.key);

/** The cron's job: deletes what's expired. */
export async function pruneBackups(bucket: BackupBucket, now: number): Promise<void> {
  if (new Date(now).getUTCMinutes() !== PRUNE_MINUTE) return;
  const old = expired(await names(bucket), now);
  if (old.length) await bucket.delete(old);
}

/** When the newest backup was made (ms); undefined with none. One from the future (a wrong clock) doesn't count. */
export async function newestBackup(bucket: BackupBucket, now: number): Promise<number | undefined> {
  const times = (await names(bucket))
    .flatMap((name) => backupTime(name) ?? [])
    .filter((at) => at <= now);
  return times.length ? Math.max(...times) : undefined;
}

/** The server's `PUT /backup/<name>`. */
export async function takeBackup(
  request: Request,
  env: BackupEnv,
  now = Date.now(),
): Promise<Response> {
  const { BACKUPS: bucket, ADHOC_API_SECRET: secret } = env;
  if (!bucket || !secret) return new Response("Backups aren't set up", { status: 503 });
  const path = new URL(request.url).pathname;
  const name = path.slice(BACKUP_PATH.length);
  if (backupTime(name) === undefined) return new Response("Not a backup's name", { status: 404 });

  const hash = request.headers.get("x-content-sha256") ?? "";
  const given = request.headers.get("x-link-signature") ?? "";
  const t = Number(/^t=(\d+),/.exec(given)?.[1] ?? NaN);
  const want = Buffer.from(await signature(secret, t, "PUT", path, hash));
  const got = Buffer.from(given);
  const signed = got.length === want.length && timingSafeEqual(got, want);
  if (!signed || !(Math.abs(now / 1000 - t) <= MAX_SKEW_S))
    return new Response("Bad signature", { status: 401 });
  // R2 takes a stream only of a known length.
  const length = Number(request.headers.get("content-length") ?? NaN);
  if (!(length > 0)) return new Response("No length", { status: 411 });
  if (length > MAX_BYTES) return new Response("Too large", { status: 413 });

  // One that's there stays as it is: it's this one, sent again as the answer was lost.
  await bucket.put(name, request.body, { sha256: hash, onlyIf: { etagDoesNotMatch: "*" } });
  return new Response("Kept");
}
