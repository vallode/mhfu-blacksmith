import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COOKIE_MAX_AGE,
  COOKIE_NAME,
  classifyPath,
  handleInviteRequest,
  matchInviteCode,
  parseInviteCodes,
  readCookie,
  signToken,
  verifyToken,
  type InviteEnv,
} from "../invite/gate.js";
import { BLOBS } from "../analytics/events.js";

const ORIGIN = "https://whetstone.vallode.com";
const NOW = 1_800_000_000;

const INVITE_TEMPLATE = `<!doctype html><html><body><form method="POST" action="/invite"><!--INVITE_ERROR--></form></body></html>`;

function mockAssets(): InviteEnv["ASSETS"] {
  const files: Record<string, { body: string; type: string }> = {
    "/": { body: "<h1>About</h1>", type: "text/html; charset=utf-8" },
    "/faq": { body: "<h1>FAQ</h1>", type: "text/html; charset=utf-8" },
    "/build": { body: "<h1>Builder</h1>", type: "text/html; charset=utf-8" },
    "/invite": { body: INVITE_TEMPLATE, type: "text/html; charset=utf-8" },
    "/app.js": { body: "console.log('app');", type: "application/javascript" },
    "/app.js.map": { body: '{"version":3}', type: "application/json" },
    "/worker.js": { body: "console.log('worker');", type: "application/javascript" },
    "/worker.js.map": { body: '{"version":3}', type: "application/json" },
    "/images/bg.webp": { body: "WEBP", type: "image/webp" },
  };
  return {
    async fetch(input: Request | URL): Promise<Response> {
      const url = input instanceof URL ? input : new URL(input.url);
      // Mirror Cloudflare Static Assets' default auto-trailing-slash redirects for .html files.
      if (url.pathname === "/build.html") {
        return new Response(null, { status: 307, headers: { Location: "/build" } });
      }
      if (url.pathname === "/invite.html") {
        return new Response(null, { status: 307, headers: { Location: "/invite" } });
      }
      const file = files[url.pathname];
      if (!file) return new Response("Not found", { status: 404 });
      return new Response(file.body, {
        status: 200,
        headers: { "Content-Type": file.type, ETag: '"static-etag"' },
      });
    },
  };
}

function makeEnv(overrides: Partial<InviteEnv> = {}): InviteEnv {
  return {
    ASSETS: mockAssets(),
    INVITE_CODES: "POKKE-ALPHA, TIGREX-BETA",
    ...overrides,
  };
}

function extractCookiePair(res: Response): string {
  const setCookie = res.headers.get("set-cookie");
  assert.ok(setCookie, "expected Set-Cookie header");
  return setCookie.split(";")[0]!;
}

test("parseInviteCodes handles commas, newlines, spaces, case and duplicates", () => {
  assert.deepEqual(parseInviteCodes(undefined), []);
  assert.deepEqual(parseInviteCodes("   "), []);
  assert.deepEqual(parseInviteCodes("  pokke-1, TIGREX-2 \n pokke-1\r\n, , felyne-3  "), [
    "POKKE-1",
    "TIGREX-2",
    "FELYNE-3",
  ]);
});

test("classifyPath separates gated routes from public static assets", () => {
  for (const p of ["/build", "/build.html", "/build/"]) {
    assert.equal(classifyPath(p), "builder", p);
  }
  for (const p of ["/app.js", "/app.js.map", "/worker.js", "/worker.js.map"]) {
    assert.equal(classifyPath(p), "asset", p);
  }
  for (const p of ["/invite", "/invite.html", "/invite/"]) {
    assert.equal(classifyPath(p), "invite", p);
  }
  for (const p of ["/", "/index.html", "/faq", "/faq.html", "/images/bg.webp", "/LICENSE.txt"]) {
    assert.equal(classifyPath(p), null, p);
  }
});

test("matchInviteCode matches trimmed case-insensitively and rejects bad codes", async () => {
  const codes = parseInviteCodes("POKKE-ALPHA, TIGREX-BETA");
  assert.equal(await matchInviteCode("  pokke-alpha ", codes), "POKKE-ALPHA");
  assert.equal(await matchInviteCode("TIGREX-BETA", codes), "TIGREX-BETA");
  assert.equal(await matchInviteCode("POKKE-ALPH", codes), null);
  assert.equal(await matchInviteCode("", codes), null);
  assert.equal(await matchInviteCode("POKKE-ALPHA", []), null);
});

test("tokens verify until expiry, revoke per code, and rotate with INVITE_SECRET", async () => {
  const codes = parseInviteCodes("POKKE-ALPHA, TIGREX-BETA");
  const tokenA = await signToken("POKKE-ALPHA", NOW + 3600);
  const tokenB = await signToken("TIGREX-BETA", NOW + 3600);

  assert.equal(await verifyToken(tokenA, codes, NOW), true);
  assert.equal(await verifyToken(tokenB, codes, NOW), true);
  assert.equal(await verifyToken(tokenA, codes, NOW + 3600), false, "expired at boundary");
  assert.equal(await verifyToken(tokenA, codes, NOW + 3601), false, "expired");
  assert.equal(await verifyToken(`${tokenA}x`, codes, NOW), false, "tampered signature");
  assert.equal(
    await verifyToken(`v1.${NOW + 9999}.${tokenA.split(".")[2]}`, codes, NOW),
    false,
    "tampered expiry",
  );
  assert.equal(await verifyToken("not-a-token", codes, NOW), false);

  // Revoking POKKE-ALPHA invalidates tokenA immediately without touching tokenB.
  const remaining = parseInviteCodes("TIGREX-BETA");
  assert.equal(await verifyToken(tokenA, remaining, NOW), false);
  assert.equal(await verifyToken(tokenB, remaining, NOW), true);

  // Optional INVITE_SECRET binds tokens to that secret too.
  const secretToken = await signToken("POKKE-ALPHA", NOW + 3600, "secret-1");
  assert.equal(await verifyToken(secretToken, codes, NOW, "secret-1"), true);
  assert.equal(await verifyToken(secretToken, codes, NOW, "secret-2"), false);
  assert.equal(await verifyToken(secretToken, codes, NOW), false);
});

test("unauthenticated visitors can view public pages but are gated from builder and scripts", async () => {
  const env = makeEnv();

  const about = await handleInviteRequest(new Request(`${ORIGIN}/`), env, NOW);
  assert.equal(about.status, 200);
  assert.equal(await about.text(), "<h1>About</h1>");

  for (const path of ["/build", "/build.html"]) {
    const res = await handleInviteRequest(new Request(`${ORIGIN}${path}`), env, NOW);
    assert.equal(res.status, 200, path);
    assert.match(await res.text(), /action="\/invite"/, path);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    assert.match(res.headers.get("vary") ?? "", /Cookie/i);
    assert.equal(res.headers.get("etag"), null);
    assert.equal(res.headers.get("content-security-policy"), "frame-ancestors 'none'");
  }

  for (const asset of ["/app.js", "/app.js.map", "/worker.js", "/worker.js.map"]) {
    const res = await handleInviteRequest(new Request(`${ORIGIN}${asset}`), env, NOW);
    assert.equal(res.status, 403, asset);
    assert.equal(await res.text(), "", asset);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
  }
});

test("POST /invite unlocks the builder and scripts, and revoking a code locks them again", async () => {
  const env = makeEnv();

  const bad = await handleInviteRequest(
    new Request(`${ORIGIN}/invite`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "sec-fetch-site": "same-origin",
      },
      body: "code=WRONG",
    }),
    env,
    NOW,
  );
  assert.equal(bad.status, 403);
  assert.match(
    await bad.text(),
    /That invite code isn&#39;t valid\.|That invite code isn't valid\./,
  );
  assert.equal(bad.headers.get("set-cookie"), null);

  const ok = await handleInviteRequest(
    new Request(`${ORIGIN}/invite`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "sec-fetch-site": "same-origin",
      },
      body: "code=pokke-alpha",
    }),
    env,
    NOW,
  );
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get("location"), "/build");
  const setCookie = ok.headers.get("set-cookie") ?? "";
  assert.match(setCookie, new RegExp(`^${COOKIE_NAME}=v1\\.${NOW + COOKIE_MAX_AGE}\\.`));
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Secure/);
  assert.ok(!setCookie.includes("POKKE-ALPHA"), "raw invite code is never placed in cookie");

  const cookie = extractCookiePair(ok);
  assert.ok(readCookie(cookie, COOKIE_NAME));

  const builder = await handleInviteRequest(
    new Request(`${ORIGIN}/build`, { headers: { Cookie: cookie } }),
    env,
    NOW,
  );
  assert.equal(builder.status, 200);
  assert.equal(await builder.text(), "<h1>Builder</h1>");
  assert.equal(builder.headers.get("cache-control"), "private, no-store");

  const worker = await handleInviteRequest(
    new Request(`${ORIGIN}/worker.js`, { headers: { Cookie: cookie } }),
    env,
    NOW,
  );
  assert.equal(worker.status, 200);
  assert.equal(await worker.text(), "console.log('worker');");

  // Already unlocked visitors hitting /invite are sent straight to /build.
  const inviteWhenUnlocked = await handleInviteRequest(
    new Request(`${ORIGIN}/invite`, { headers: { Cookie: cookie } }),
    env,
    NOW,
  );
  assert.equal(inviteWhenUnlocked.status, 303);
  assert.equal(inviteWhenUnlocked.headers.get("location"), "/build");

  // Revoke POKKE-ALPHA while keeping TIGREX-BETA.
  const revokedEnv = makeEnv({ INVITE_CODES: "TIGREX-BETA" });
  const blockedWorker = await handleInviteRequest(
    new Request(`${ORIGIN}/worker.js`, { headers: { Cookie: cookie } }),
    revokedEnv,
    NOW,
  );
  assert.equal(blockedWorker.status, 403);

  const blockedBuilder = await handleInviteRequest(
    new Request(`${ORIGIN}/build`, { headers: { Cookie: cookie } }),
    revokedEnv,
    NOW,
  );
  assert.equal(blockedBuilder.status, 200);
  assert.match(await blockedBuilder.text(), /action="\/invite"/);
  assert.match(blockedBuilder.headers.get("set-cookie") ?? "", /Max-Age=0/);
});

test("direct invite link strips ?invite= while preserving other query parameters", async () => {
  const env = makeEnv();
  const res = await handleInviteRequest(
    new Request(`${ORIGIN}/build.html?invite=tigrex-beta&poogie-test`),
    env,
    NOW,
  );
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "/build?poogie-test=");
  const cookie = extractCookiePair(res);

  const unlocked = await handleInviteRequest(
    new Request(`${ORIGIN}/build?poogie-test`, { headers: { Cookie: cookie } }),
    env,
    NOW,
  );
  assert.equal(unlocked.status, 200);
  assert.equal(await unlocked.text(), "<h1>Builder</h1>");
});

test("POST /invite rejects cross-origin requests, oversized bodies, rate-limited IPs, and unset INVITE_CODES", async () => {
  const env = makeEnv();

  const csrf = await handleInviteRequest(
    new Request(`${ORIGIN}/invite`, {
      method: "POST",
      headers: { "sec-fetch-site": "cross-site" },
      body: "code=POKKE-ALPHA",
    }),
    env,
    NOW,
  );
  assert.equal(csrf.status, 403);

  const big = await handleInviteRequest(
    new Request(`${ORIGIN}/invite`, {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin" },
      body: `code=${"A".repeat(2000)}`,
    }),
    env,
    NOW,
  );
  assert.equal(big.status, 413);

  const limitedEnv = makeEnv({
    LIMITER: {
      async limit() {
        return { success: false };
      },
    },
  });
  const limited = await handleInviteRequest(
    new Request(`${ORIGIN}/invite`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "sec-fetch-site": "same-origin",
        "cf-connecting-ip": "203.0.113.10",
      },
      body: "code=POKKE-ALPHA",
    }),
    limitedEnv,
    NOW,
  );
  assert.equal(limited.status, 429);
  assert.match(await limited.text(), /Too many tries/);

  // Fail closed when INVITE_CODES is not configured.
  const emptyEnv = makeEnv({ INVITE_CODES: undefined });
  const closed = await handleInviteRequest(
    new Request(`${ORIGIN}/invite`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "sec-fetch-site": "same-origin",
      },
      body: "code=POKKE-ALPHA",
    }),
    emptyEnv,
    NOW,
  );
  assert.equal(closed.status, 403);
  assert.match(await closed.text(), /Invites aren't open right now\./);
  assert.equal(
    (await handleInviteRequest(new Request(`${ORIGIN}/worker.js`), emptyEnv, NOW)).status,
    403,
  );
});

test("local HTTP omits Secure cookie flag, trailing slashes canonicalize, and INVITE_OPEN disables the gate", async () => {
  const env = makeEnv();

  const localUnlock = await handleInviteRequest(
    new Request("http://127.0.0.1:3461/invite?invite=POKKE-ALPHA"),
    env,
    NOW,
  );
  assert.equal(localUnlock.status, 303);
  assert.doesNotMatch(localUnlock.headers.get("set-cookie") ?? "", /;\s*Secure/);

  const slash = await handleInviteRequest(
    new Request(`${ORIGIN}/build/?invite=POKKE-ALPHA`),
    env,
    NOW,
  );
  assert.equal(slash.status, 308);
  assert.equal(slash.headers.get("location"), "/build?invite=POKKE-ALPHA");

  const openEnv = makeEnv({ INVITE_CODES: undefined, INVITE_OPEN: "true" });
  const openBuilder = await handleInviteRequest(new Request(`${ORIGIN}/build`), openEnv, NOW);
  assert.equal(openBuilder.status, 200);
  assert.equal(await openBuilder.text(), "<h1>Builder</h1>");
  const openWorker = await handleInviteRequest(new Request(`${ORIGIN}/worker.js`), openEnv, NOW);
  assert.equal(openWorker.status, 200);
  const openInvite = await handleInviteRequest(new Request(`${ORIGIN}/invite`), openEnv, NOW);
  assert.equal(openInvite.status, 302);
  assert.equal(openInvite.headers.get("location"), "/build");
});

test("the gate counts what it did, without the code", async () => {
  const points: { blobs: string[] }[] = [];
  const env = makeEnv({ EVENTS: { writeDataPoint: (point) => points.push(point) } });
  const headers = { "user-agent": "Mozilla/5.0 Chrome/140.0" };
  const get = (path: string) => new Request(`${ORIGIN}${path}`, { headers });
  await handleInviteRequest(get("/build"), env, NOW);
  await handleInviteRequest(get("/build?invite=nope"), env, NOW);
  await handleInviteRequest(get("/build?invite=pokke-alpha"), env, NOW);
  const detail = BLOBS.indexOf("detail");
  assert.deepEqual(
    points.map((p) => p.blobs[detail]),
    ["shown", "wrong", "unlocked-link"],
  );
  assert.doesNotMatch(JSON.stringify(points.map((p) => p.blobs)), /alpha|nope/i);
  // Past the limit the gate still answers, and writes nothing.
  env.EVENT_LIMITER = { limit: async () => ({ success: false }) };
  const limited = new Request(`${ORIGIN}/build`, {
    headers: { ...headers, "cf-connecting-ip": "192.0.2.1" },
  });
  assert.equal((await handleInviteRequest(limited, env, NOW)).status, 200);
  assert.equal(points.length, 3);
});
