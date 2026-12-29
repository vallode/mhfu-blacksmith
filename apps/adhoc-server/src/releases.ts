/**
 * Telling a disc that a newer Whetstone is out, so its player can update it
 * (packages/whetstone/blob/release-notice.c, part of the Online setting).
 *
 * The releases are the Whetstone site's: its build writes `releases.json`
 * (apps/whetstone/build.mjs), each release's version, and the server reads
 * it again every few minutes (`releasesReader`, RELEASES_URL). So a disc hears of a release only once
 * the site can make it.
 *
 * When Online comes on, the disc asks the beacon from the village ghosts'
 * socket, with link.ts's header, naming its own version; no link is needed.
 * The hub answers from the beacon, and only when a newer release is out:
 *
 *   RELEASE_ASK  game    its version, ASCII [16], 0-padded
 *   RELEASE      server  the newest version, ASCII [16], 0-padded
 */

import { HEADER, LINK_MAGIC, packet } from "./link.js";

export const RELEASE_ASK = 21;
export const RELEASE = 22;
/** A version as the packets carry it: "2026.12.16.2" and room to spare, 0-padded. */
export const VERSION_LEN = 16;
export const RELEASE_SIZE = HEADER + VERSION_LEN;

/** Where the Whetstone site's build puts the releases. */
export const DEFAULT_RELEASES_URL = "https://whetstone.vallode.com/releases.json";
/** How often the server reads them again. */
export const RELEASES_EVERY_MS = 10 * 60_000;
const FETCH_TIMEOUT_MS = 10_000;

const VERSION = /^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/;
const ENCODER = new TextEncoder();
const LATIN1 = new TextDecoder("latin1");

/**
 * Orders two date versions: negative when `a` is older. Parts compare as
 * numbers, a missing one as 0, so "2026.12.09" < "2026.12.09.2" (as
 * apps/whetstone/update.ts does).
 */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** The newest version the site's `releases.json` lists, or why it isn't one. */
export function parseNewest(json: unknown): { newest: string } | { why: string } {
  const list = (json as { releases?: unknown } | null)?.releases;
  if (!Array.isArray(list) || !list.length) return { why: "no releases listed" };
  let newest = "";
  for (const version of list) {
    if (typeof version !== "string" || !VERSION.test(version) || version.length > VERSION_LEN)
      return { why: `not a version: ${JSON.stringify(version)}` };
    if (!newest || compareVersions(version, newest) > 0) newest = version;
  }
  return { newest };
}

/** Whether a beacon packet is a RELEASE_ASK: the link magic, its type and room for a version. */
export function isReleaseAsk(payload: Uint8Array): boolean {
  return (
    payload.length >= RELEASE_SIZE &&
    payload[4] === RELEASE_ASK &&
    new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0, true) === LINK_MAGIC
  );
}

/** What Releases.handOver gives. */
export interface ReleasesState {
  newest?: string;
}

export class Releases {
  private latest?: string;
  /** The RELEASE naming it, built once. */
  private reply?: Uint8Array;

  /** The newest release the site lists. */
  set(newest: string): void {
    if (newest === this.latest) return;
    this.latest = newest;
    const { out } = packet(RELEASE, RELEASE_SIZE);
    out.set(ENCODER.encode(newest), HEADER);
    this.reply = out;
  }

  get newest(): string | undefined {
    return this.latest;
  }

  /** The newest one, for the process that takes over (handover.ts), until it has read it itself. */
  handOver(): ReleasesState {
    return { newest: this.latest };
  }

  takeOver({ newest }: ReleasesState): void {
    if (newest && !this.latest) this.set(newest);
  }

  /** The RELEASE for a RELEASE_ASK (`isReleaseAsk`), or undefined: no newer release, or not a version. */
  answer(ask: Uint8Array): Uint8Array | undefined {
    const field = ask.subarray(HEADER, RELEASE_SIZE);
    const end = field.indexOf(0);
    const theirs = LATIN1.decode(end < 0 ? field : field.subarray(0, end));
    if (!this.latest || !VERSION.test(theirs) || compareVersions(theirs, this.latest) >= 0)
      return undefined;
    return this.reply;
  }
}

/**
 * Reads the site's releases into `releases`; logs the newest when it
 * changes, and why it couldn't when that changes. A failed reading keeps
 * the last good one.
 */
export function releasesReader(
  url: string,
  releases: Releases,
  log?: (line: string) => void,
  fetcher: typeof fetch = fetch,
): () => Promise<void> {
  let said = "";
  const say = (line: string) => {
    if (line !== said) log?.(line);
    said = line;
  };
  return async () => {
    try {
      const response = await fetcher(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!response.ok) return say(`releases: ${url} answered ${response.status}`);
      const read = parseNewest(await response.json());
      if ("why" in read) return say(`releases: ${url}: ${read.why}`);
      releases.set(read.newest);
      say(`releases: newest Whetstone ${read.newest}`);
    } catch (error) {
      say(`releases: ${url}: ${(error as Error).message}`);
    }
  };
}
