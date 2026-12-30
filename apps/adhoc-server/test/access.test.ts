import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { ACCESS_HEADER, Access, KEYS_AGAIN_MS } from "../src/server/access.js";

const TEAM = "team.cloudflareaccess.com";
const NOW = 1_800_000_000_000;
const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

function token(claims: object = {}, head: object = {}, key = pair.privateKey): string {
  const body = { aud: ["ours"], iss: `https://${TEAM}`, exp: NOW / 1000 + 600, ...claims };
  const text = `${part({ alg: "RS256", kid: "k1", ...head })}.${part(body)}`;
  return `${text}.${sign("RSA-SHA256", Buffer.from(text), key).toString("base64url")}`;
}

function setup() {
  const world = { now: NOW, reads: 0, up: true };
  const fetcher = (async () => {
    world.reads++;
    if (!world.up) throw new Error("down");
    const jwk = { ...pair.publicKey.export({ format: "jwk" }), kid: "k1" };
    return new Response(JSON.stringify({ keys: [jwk] }));
  }) as unknown as typeof fetch;
  const access = new Access({ team: TEAM, audience: "ours", fetcher, now: () => world.now });
  const ask = (jwt?: string, headers: Record<string, string> = {}) =>
    access.allows({
      headers: { host: "dash.example.com", ...(jwt && { [ACCESS_HEADER]: jwt }), ...headers },
    });
  return { world, ask };
}

test("access: the machine itself needs no token; the same host name through Cloudflare does", async () => {
  const { ask } = setup();
  for (const host of ["localhost:8888", "127.0.0.1:8888", "[::1]:8888"]) {
    assert.equal(await ask(undefined, { host }), true, host);
    assert.equal(await ask(undefined, { host, "cf-ray": "1" }), false, host);
  }
  assert.equal(await ask(), false);
});

test("access: only a token Access signed for this application, in its time", async () => {
  const { ask } = setup();
  assert.equal(await ask(token()), true);
  assert.equal(await ask(token({ aud: "ours" })), true);
  const wrong = {
    "another application's": token({ aud: ["theirs"] }),
    "another team's": token({ iss: "https://evil.cloudflareaccess.com" }),
    expired: token({ exp: NOW / 1000 - 61 }),
    "with no end": token({ exp: undefined }),
    "not yet good": token({ nbf: NOW / 1000 + 61 }),
    "signed by another": token({}, {}, other.privateKey),
    unsigned: `${part({ alg: "none", kid: "k1" })}.${part({ aud: ["ours"] })}.`,
    "of another kind": token({}, { alg: "HS256" }),
    "not one": "nonsense",
  };
  for (const [what, jwt] of Object.entries(wrong)) assert.equal(await ask(jwt), false, what);
});

test("access: an unknown key reads them again, but not each time; keys that can't be read keep it shut", async () => {
  const { world, ask } = setup();
  await ask(token());
  for (let k = 0; k < 5; k++) await ask(token({}, { kid: "k2" }));
  assert.equal(world.reads, 1);
  world.now += KEYS_AGAIN_MS;
  await ask(token({}, { kid: "k2" }));
  assert.equal(world.reads, 2);

  const down = setup();
  down.world.up = false;
  assert.equal(await down.ask(token()), false);
});
