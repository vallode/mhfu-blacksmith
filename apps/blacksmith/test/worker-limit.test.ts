/** The Worker's limit on drawing set cards (src/cloudflare/limit.ts). */
import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import { mayDraw, tooManyCards, type RateLimiter } from "../src/cloudflare/limit";

const from = (address?: string) =>
  new Request("https://mhfu.example/set-builder/card.png?s=AQID", {
    headers: address ? { "cf-connecting-ip": address } : {},
  });

describe("mayDraw", () => {
  it("asks the limiter, counting by address", async () => {
    const keys: string[] = [];
    const limiter: RateLimiter = {
      limit: async ({ key }) => {
        keys.push(key);
        return { success: key !== "203.0.113.9" };
      },
    };
    assert.equal(await mayDraw(from("203.0.113.1"), limiter), true);
    assert.equal(await mayDraw(from("203.0.113.9"), limiter), false);
    assert.deepEqual(keys, ["203.0.113.1", "203.0.113.9"]);
  });

  it("counts an IPv6 address by its /64", async () => {
    const keys: string[] = [];
    const limiter: RateLimiter = {
      limit: async ({ key }) => {
        keys.push(key);
        return { success: true };
      },
    };
    for (const address of [
      "2001:db8:1:2:aaaa:bbbb:cccc:dddd",
      "2001:0DB8:0001:0002::1",
      "2001:db8::1",
      "::1",
      "::ffff:203.0.113.1",
    ]) {
      await mayDraw(from(address), limiter);
    }
    assert.deepEqual(keys, [
      "2001:db8:1:2::/64",
      "2001:db8:1:2::/64",
      "2001:db8:0:0::/64",
      "0:0:0:0::/64",
      "::ffff:203.0.113.1",
    ]);
  });

  it("stays open without a binding or an address", async () => {
    const closed: RateLimiter = { limit: async () => ({ success: false }) };
    assert.equal(await mayDraw(from("203.0.113.1")), true);
    assert.equal(await mayDraw(from(), closed), true);
  });

  it("stays open when the limiter fails", async () => {
    const error = mock.method(console, "error", () => {});
    const broken: RateLimiter = { limit: () => Promise.reject(new Error("down")) };
    assert.equal(await mayDraw(from("203.0.113.1"), broken), true);
    assert.equal(error.mock.callCount(), 1);
    error.mock.restore();
  });
});

describe("tooManyCards", () => {
  it("is a 429 that isn't cached", () => {
    const res = tooManyCards();
    assert.equal(res.status, 429);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.equal(res.headers.get("Retry-After"), "60");
  });
});
