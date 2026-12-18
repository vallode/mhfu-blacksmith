/**
 * How often someone may change their color: COLOR_CHANGES in any COLOR_WINDOW_MS.
 * Workers' rate limiting binding (SET_LIMITER) counts over a minute at most, so
 * the times of each user's changes are in a Durable Object of their own.
 */

export const COLOR_CHANGES = 3;
export const COLOR_WINDOW_MS = 60 * 60 * 1000;

/** How long the limiter may take to answer: past that, it counts as down. */
const ANSWER_MS = 2000;

/** A change to make, counted at `at`, or when the next one is allowed. */
type Taken = { at: number } | { retryAt: number };

/** What the limiter uses of a Durable Object's state. */
export interface LimiterState {
  storage: {
    get<T>(key: string): Promise<T | undefined>;
    put(key: string, value: unknown): Promise<void>;
    setAlarm(at: number): Promise<void>;
    deleteAll(): Promise<void>;
  };
}

/** The COLOR_LIMITER binding (wrangler.jsonc): a ColorLimiter per Discord user. */
export interface ColorLimiterNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(url: string, init?: RequestInit): Promise<Response> };
}

/**
 * One user's changes. Discord can send two commands at once, but a Durable
 * Object takes no other request while it waits for its storage, so both can't
 * take the last change.
 */
export class ColorLimiter {
  constructor(private readonly state: LimiterState) {}

  async fetch(request: Request): Promise<Response> {
    const { storage } = this.state;
    const { pathname, searchParams } = new URL(request.url);
    const now = Date.now();
    const all = (await storage.get<number[]>("changes")) ?? [];
    const changes = all.filter((at) => at > now - COLOR_WINDOW_MS);

    if (pathname === "/release") {
      const i = changes.indexOf(Number(searchParams.get("at")));
      if (i >= 0) changes.splice(i, 1);
      await storage.put("changes", changes);
      return new Response(null, { status: 204 });
    }
    if (changes.length >= COLOR_CHANGES)
      return Response.json({ retryAt: changes[0]! + COLOR_WINDOW_MS } satisfies Taken);
    await storage.put("changes", [...changes, now]);
    await storage.setAlarm(now + COLOR_WINDOW_MS);
    return Response.json({ at: now } satisfies Taken);
  }

  /** The last change is an hour old: keep nothing about the user. */
  async alarm(): Promise<void> {
    await this.state.storage.deleteAll();
  }
}

async function ask(limiter: ColorLimiterNamespace, user: string, path: string): Promise<Response> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The color limiter didn't answer")), ANSWER_MS);
  });
  const asked = limiter
    .get(limiter.idFromName(user))
    .fetch(`https://color-limiter${path}`, { method: "POST" });
  const res = await Promise.race([asked, late]).finally(() => clearTimeout(timer));
  if (!res.ok) throw new Error(`The color limiter answered ${res.status}`);
  return res;
}

/** Counts a change by `user`, unless they've had theirs: then when the next is allowed. */
export async function takeChange(limiter: ColorLimiterNamespace, user: string): Promise<Taken> {
  return (await (await ask(limiter, user, "/take")).json()) as Taken;
}

/** Gives back the change counted at `at`, which wasn't made. */
export async function releaseChange(
  limiter: ColorLimiterNamespace,
  user: string,
  at: number,
): Promise<void> {
  await ask(limiter, user, `/release?at=${at}`);
}
