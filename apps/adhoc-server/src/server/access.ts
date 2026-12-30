/**
 * The dashboard's second lock. Cloudflare Access asks for a login before the tunnel passes anything
 * on; this checks the token it adds, so a mistake in its settings doesn't open the players'
 * addresses to everyone. Requests made on the machine itself (curl, an SSH tunnel) need none.
 */
import { createPublicKey, verify, type KeyObject, type webcrypto } from "node:crypto";
import type http from "node:http";

export interface AccessOptions {
  /** The Access team's domain: <team>.cloudflareaccess.com. */
  team: string;
  /** The Access application's audience tag. */
  audience: string;
  fetcher?: typeof fetch;
  now?: () => number;
  log?: (line: string) => void;
}

export const ACCESS_HEADER = "cf-access-jwt-assertion";
/** Access changes its keys every six weeks, and has the next one out well before. */
export const KEYS_MS = 60 * 60 * 1000;
/** How often a token with an unknown key may have them read again. */
export const KEYS_AGAIN_MS = 60 * 1000;
/** How far the clocks may be apart. */
const SKEW_S = 60;

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/** Whether a request came through Cloudflare rather than from the machine itself. */
export function fromOutside(req: Pick<http.IncomingMessage, "headers">): boolean {
  const { host = "" } = req.headers;
  return !LOOPBACK.test(host) || "cf-ray" in req.headers || "cf-connecting-ip" in req.headers;
}

const json = (part: string) =>
  JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;

export class Access {
  private keys = new Map<string, KeyObject>();
  private readAt = -Infinity;
  private reading?: Promise<void>;
  private readonly now: () => number;

  constructor(private readonly options: AccessOptions) {
    this.now = options.now ?? Date.now;
  }

  /** Whether a request may see the dashboard. */
  async allows(req: Pick<http.IncomingMessage, "headers">): Promise<boolean> {
    if (!fromOutside(req)) return true;
    const token = req.headers[ACCESS_HEADER];
    return typeof token === "string" && (await this.valid(token));
  }

  private async valid(token: string): Promise<boolean> {
    try {
      const [head, body, signature, more] = token.split(".");
      if (!head || !body || !signature || more !== undefined) return false;
      const { alg, kid } = json(head);
      if (alg !== "RS256" || typeof kid !== "string") return false;
      const key = await this.key(kid);
      const signed = Buffer.from(`${head}.${body}`);
      if (!key || !verify("RSA-SHA256", signed, key, Buffer.from(signature, "base64url")))
        return false;
      const { aud, iss, exp, nbf } = json(body);
      const at = this.now() / 1000;
      return (
        (Array.isArray(aud) ? aud : [aud]).includes(this.options.audience) &&
        iss === `https://${this.options.team}` &&
        typeof exp === "number" &&
        at < exp + SKEW_S &&
        (nbf === undefined || (typeof nbf === "number" && at > nbf - SKEW_S))
      );
    } catch {
      return false; // not a token
    }
  }

  private async key(kid: string): Promise<KeyObject | undefined> {
    const age = this.now() - this.readAt;
    if (age >= KEYS_MS || (!this.keys.has(kid) && age >= KEYS_AGAIN_MS))
      await (this.reading ??= this.read().finally(() => (this.reading = undefined)));
    return this.keys.get(kid);
  }

  /** Reads Access's public keys. Those from before stay if that fails. */
  private async read(): Promise<void> {
    this.readAt = this.now();
    try {
      const url = `https://${this.options.team}/cdn-cgi/access/certs`;
      const res = await (this.options.fetcher ?? fetch)(url, {
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { keys } = (await res.json()) as { keys: (webcrypto.JsonWebKey & { kid: string })[] };
      this.keys = new Map(keys.map((k) => [k.kid, createPublicKey({ key: k, format: "jwk" })]));
    } catch (error) {
      this.options.log?.(`dashboard: couldn't read Access's keys: ${(error as Error).message}`);
    }
  }
}
