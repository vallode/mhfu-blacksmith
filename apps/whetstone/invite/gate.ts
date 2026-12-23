/**
 * Invite gate for Whetstone's builder page and patcher scripts.
 *
 * Visitors without an invite can still read the About and FAQ pages (served as
 * free static assets). Requests for the builder (`/build`, `/build.html`) and
 * its scripts (`app.js`, `worker.js` and their source maps) go through this
 * gate:
 *
 * - Valid invite codes live in the `INVITE_CODES` Worker secret (comma- or
 *   newline-separated, matched case-insensitively). If `INVITE_CODES` isn't
 *   set, the gate fails closed so a deploy can never accidentally open the
 *   patcher. Set `INVITE_OPEN=true` to disable the gate without redeploying.
 * - Unlocking via `POST /invite` or a direct link (`/build?invite=CODE`) sets
 *   an `HttpOnly` cookie signed with an HMAC key derived from that specific
 *   invite code (plus optional `INVITE_SECRET`). Removing a code from
 *   `INVITE_CODES` immediately invalidates every session unlocked with it,
 *   while leaving other codes' sessions untouched.
 * - Uses only Web Crypto and Fetch APIs so the same code runs in Cloudflare
 *   Workers and Node.js unit tests.
 */
import type { InviteOutcome } from "../analytics/events.js";
import { allowEvent, record, type EventEnv } from "../analytics/worker.js";

export const COOKIE_NAME = "whetstone_invite";
export const INVITE_PATH = "/invite";
export const BUILDER_PATH = "/build";
export const INVITE_PARAM = "invite";
export const COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 days
export const MAX_BODY = 1024;

const TOKEN_VERSION = "v1";
const ERROR_MARKER = "<!--INVITE_ERROR-->";
const encoder = new TextEncoder();

export interface InviteEnv extends EventEnv {
  ASSETS: { fetch(request: Request | URL): Promise<Response> };
  /** Comma- or newline-separated invite codes (Cloudflare Worker secret). */
  INVITE_CODES?: string;
  /** Optional extra signing secret; changing it invalidates all existing cookies. */
  INVITE_SECRET?: string;
  /** Set to "true" to open patching to everyone without redeploying. */
  INVITE_OPEN?: string;
  /** Invite attempts per minute from one IP (wrangler.jsonc). */
  LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

export type GatedRoute = "builder" | "asset" | "invite";

export function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

export function parseInviteCodes(raw: string | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  for (const part of raw.split(/[,\r\n]+/)) {
    const code = normalizeCode(part);
    if (code) seen.add(code);
  }
  return [...seen];
}

export function classifyPath(pathname: string): GatedRoute | null {
  if (pathname === "/invite" || pathname === "/invite.html" || pathname === "/invite/") {
    return "invite";
  }
  if (pathname === "/build" || pathname === "/build.html" || pathname === "/build/") {
    return "builder";
  }
  if (
    pathname === "/app.js" ||
    pathname === "/app.js.map" ||
    pathname === "/worker.js" ||
    pathname === "/worker.js.map"
  ) {
    return "asset";
  }
  return null;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const padded =
    value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(
  rawKey: Uint8Array<ArrayBuffer>,
  usage: ("sign" | "verify")[],
): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", rawKey, { name: "HMAC", hash: "SHA-256" }, false, usage);
}

/**
 * Checks a submitted code against all configured codes using constant-time
 * HMAC comparison keyed by a per-call random secret, without short-circuiting.
 */
export async function matchInviteCode(
  submitted: string,
  codes: readonly string[],
): Promise<string | null> {
  const candidate = normalizeCode(submitted);
  if (!candidate || codes.length === 0) return null;
  const randomKey = crypto.getRandomValues(new Uint8Array(32));
  const key = await importHmacKey(randomKey, ["sign", "verify"]);
  const candidateMac = await crypto.subtle.sign("HMAC", key, encoder.encode(candidate));
  let matched: string | null = null;
  for (const code of codes) {
    if (await crypto.subtle.verify("HMAC", key, candidateMac, encoder.encode(code))) {
      matched = code;
    }
  }
  return matched;
}

function tokenKeyMaterial(code: string, secret?: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(`whetstone-invite-key:${code}:${secret ?? ""}`);
}

export async function signToken(code: string, expiresAt: number, secret?: string): Promise<string> {
  const normalized = normalizeCode(code);
  const payload = `${TOKEN_VERSION}.${expiresAt}`;
  const key = await importHmacKey(tokenKeyMaterial(normalized, secret), ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(payload)));
  return `${payload}.${toBase64Url(signature)}`;
}

export async function verifyToken(
  token: string | undefined,
  codes: readonly string[],
  nowSeconds: number,
  secret?: string,
): Promise<boolean> {
  if (!token || codes.length === 0) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [version, expStr, sigStr] = parts as [string, string, string];
  if (version !== TOKEN_VERSION || !/^\d+$/.test(expStr)) return false;
  const expiresAt = Number(expStr);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= nowSeconds) return false;
  const signature = fromBase64Url(sigStr);
  if (!signature || signature.byteLength !== 32) return false;
  const payload = encoder.encode(`${version}.${expStr}`);
  let valid = false;
  for (const code of codes) {
    const key = await importHmacKey(tokenKeyMaterial(code, secret), ["verify"]);
    if (await crypto.subtle.verify("HMAC", key, signature, payload)) {
      valid = true;
    }
  }
  return valid;
}

export function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const pair of header.split(";")) {
    const eq = pair.indexOf("=");
    if (eq === -1) continue;
    if (pair.slice(0, eq).trim() === name) return pair.slice(eq + 1).trim();
  }
  return undefined;
}

export function makeCookie(token: string, secure: boolean): string {
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}${secure ? "; Secure" : ""}`;
}

export function clearCookie(secure: boolean): string {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

function applySecurityHeaders(headers: Headers): void {
  headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
}

function applyPrivateHeaders(headers: Headers): void {
  applySecurityHeaders(headers);
  headers.set("Cache-Control", "private, no-store");
  headers.append("Vary", "Cookie");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function empty(status: number, extra?: Record<string, string>): Response {
  const headers = new Headers(extra);
  applyPrivateHeaders(headers);
  return new Response(null, { status, headers });
}

function redirect(location: string, status: 302 | 303 | 308, cookie?: string): Response {
  const headers = new Headers({ Location: location });
  applyPrivateHeaders(headers);
  if (cookie) headers.set("Set-Cookie", cookie);
  return new Response(null, { status, headers });
}

async function checkRateLimit(request: Request, env: InviteEnv): Promise<boolean> {
  const address = request.headers.get("cf-connecting-ip");
  if (!address || !env.LIMITER) return true;
  try {
    return (await env.LIMITER.limit({ key: address })).success;
  } catch (error) {
    // Same fail-open policy as randomfu's limiter: a limiter hiccup doesn't lock out valid invites.
    console.error("rate limit failed", error);
    return true;
  }
}

async function fetchInvitePage(env: InviteEnv, origin: string): Promise<Response> {
  let res = await env.ASSETS.fetch(new Request(new URL("/invite", origin)));
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get("location");
    if (location) res = await env.ASSETS.fetch(new Request(new URL(location, origin)));
  } else if (res.status === 404) {
    res = await env.ASSETS.fetch(new Request(new URL("/invite.html", origin)));
  }
  return res;
}

async function renderInvitePage(
  env: InviteEnv,
  origin: string,
  options: { status: number; error?: string; clearStaleCookie?: boolean; secure: boolean },
): Promise<Response> {
  const asset = await fetchInvitePage(env, origin);
  const headers = new Headers(asset.headers);
  headers.delete("ETag");
  headers.delete("Content-Length");
  headers.set("Content-Type", "text/html; charset=utf-8");
  applyPrivateHeaders(headers);
  if (options.clearStaleCookie) {
    headers.set("Set-Cookie", clearCookie(options.secure));
  }
  if (!asset.ok) {
    const body = options.error ?? "Invite required.";
    return new Response(body, { status: options.status, headers });
  }
  let html = await asset.text();
  const errorBlock = options.error
    ? `<p class="status err" role="alert">${escapeHtml(options.error)}</p>`
    : "";
  html = html.replace(ERROR_MARKER, errorBlock);
  return new Response(html, { status: options.status, headers });
}

async function proxyPrivateAsset(request: Request, env: InviteEnv): Promise<Response> {
  const res = await env.ASSETS.fetch(request);
  const headers = new Headers(res.headers);
  applyPrivateHeaders(headers);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function isSameOriginPost(request: Request, url: URL): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = request.headers.get("origin");
  if (origin) return origin === url.origin;
  return true;
}

/** Counts what the gate did; never the code that was tried. */
async function count(request: Request, env: InviteEnv, detail: InviteOutcome): Promise<void> {
  if (!(await allowEvent(request, env))) return;
  record(request, env, { event: "invite", session: crypto.randomUUID(), detail });
}

async function attemptUnlock(
  request: Request,
  env: InviteEnv,
  url: URL,
  submitted: string,
  codes: readonly string[],
  nowSeconds: number,
  targetLocation: string,
): Promise<Response> {
  const secure = url.protocol === "https:";
  if (!(await checkRateLimit(request, env))) {
    await count(request, env, "limited");
    return renderInvitePage(env, url.origin, {
      status: 429,
      error: "Too many tries. Wait a minute and try again.",
      secure,
    });
  }
  if (codes.length === 0) {
    await count(request, env, "closed");
    console.warn("INVITE_CODES is not set; rejecting invite attempt.");
    return renderInvitePage(env, url.origin, {
      status: 403,
      error: "Invites aren't open right now.",
      secure,
    });
  }
  const matched = await matchInviteCode(submitted, codes);
  if (!matched) {
    await count(request, env, "wrong");
    return renderInvitePage(env, url.origin, {
      status: 403,
      error: "That invite code isn't valid.",
      secure,
    });
  }
  const token = await signToken(matched, nowSeconds + COOKIE_MAX_AGE, env.INVITE_SECRET);
  await count(request, env, request.method === "POST" ? "unlocked-form" : "unlocked-link");
  return redirect(targetLocation, 303, makeCookie(token, secure));
}

export async function handleInviteRequest(
  request: Request,
  env: InviteEnv,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<Response> {
  const url = new URL(request.url);
  const route = classifyPath(url.pathname);
  if (!route) return env.ASSETS.fetch(request);

  // Open mode lets the owner disable the gate via env var without redeploying.
  if (env.INVITE_OPEN?.trim().toLowerCase() === "true") {
    if (route === "invite") return redirect(BUILDER_PATH, 302);
    const res = await env.ASSETS.fetch(request);
    const headers = new Headers(res.headers);
    applySecurityHeaders(headers);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  }

  // Keep relative paths (images/, fonts/, faq.html) resolving from root.
  if (url.pathname === "/build/") {
    return redirect(`${BUILDER_PATH}${url.search}`, 308);
  }
  if (url.pathname === "/invite/") {
    return redirect(`${INVITE_PATH}${url.search}`, 308);
  }

  const codes = parseInviteCodes(env.INVITE_CODES);
  const secure = url.protocol === "https:";
  const rawCookie = readCookie(request.headers.get("cookie"), COOKIE_NAME);
  const authorized = await verifyToken(rawCookie, codes, nowSeconds, env.INVITE_SECRET);

  if (route === "asset") {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return empty(405, { Allow: "GET, HEAD" });
    }
    if (!authorized) return empty(403);
    return proxyPrivateAsset(request, env);
  }

  if (route === "invite") {
    if (request.method === "POST") {
      if (!isSameOriginPost(request, url)) return empty(403);
      if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return empty(413);
      const text = await request.text();
      if (text.length > MAX_BODY) return empty(413);
      const submitted = new URLSearchParams(text).get("code") ?? "";
      return attemptUnlock(request, env, url, submitted, codes, nowSeconds, BUILDER_PATH);
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return empty(405, { Allow: "GET, HEAD, POST" });
    }
    if (request.method === "GET" && url.searchParams.has(INVITE_PARAM)) {
      const submitted = url.searchParams.get(INVITE_PARAM) ?? "";
      return attemptUnlock(request, env, url, submitted, codes, nowSeconds, BUILDER_PATH);
    }
    if (authorized) return redirect(BUILDER_PATH, 303);
    if (request.method === "GET") await count(request, env, "shown");
    return renderInvitePage(env, url.origin, {
      status: 200,
      clearStaleCookie: Boolean(rawCookie),
      secure,
    });
  }

  // route === "builder"
  if (request.method !== "GET" && request.method !== "HEAD") {
    return empty(405, { Allow: "GET, HEAD" });
  }
  if (request.method === "GET" && url.searchParams.has(INVITE_PARAM)) {
    const clean = new URL(BUILDER_PATH, url.origin);
    for (const [k, v] of url.searchParams) {
      if (k !== INVITE_PARAM) clean.searchParams.append(k, v);
    }
    const target = `${clean.pathname}${clean.search}`;
    const submitted = url.searchParams.get(INVITE_PARAM) ?? "";
    return attemptUnlock(request, env, url, submitted, codes, nowSeconds, target);
  }
  if (!authorized) {
    if (request.method === "GET") await count(request, env, "shown");
    return renderInvitePage(env, url.origin, {
      status: 200,
      clearStaleCookie: Boolean(rawCookie),
      secure,
    });
  }
  return proxyPrivateAsset(request, env);
}
