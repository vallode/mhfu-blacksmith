/**
 * Token buckets: how much of something may be done, and how fast that comes back.
 */

/** A token bucket's size and how fast it fills again (Bucket). */
export interface Rate {
  perSecond: number;
  burst: number;
}

/** What's left of a Rate, as of `at` (hub clock); below 0 when the last thing taken cost more than there was. */
export interface Bucket {
  left: number;
  at: number;
}

/** A bucket with all of its burst, `share` times the rate's. */
export function full({ burst }: Rate, now: number, share = 1): Bucket {
  return { left: burst * share, at: now };
}

/** Brings a bucket up to date; nothing for a clock set back. */
export function fill(bucket: Bucket, { perSecond, burst }: Rate, now: number, share = 1): void {
  const more = (Math.max(0, now - bucket.at) * perSecond * share) / 1000;
  bucket.left = Math.min(burst * share, bucket.left + more);
  bucket.at = now;
}

/** Takes one from a bucket; whether there was one. */
export function take(bucket: Bucket, rate: Rate, now: number, share = 1): boolean {
  fill(bucket, rate, now, share);
  if (bucket.left < 1) return false;
  bucket.left--;
  return true;
}
