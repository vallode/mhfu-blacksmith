import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { WHETSTONE_PRODUCT } from "../src/patches/online.js";

test("the blob's product code is Whetstone's", () => {
  const beacon = readFileSync(new URL("../blob/beacon.h", import.meta.url), "utf8");
  assert.match(beacon, new RegExp(`#define RF_ONLINE_PRODUCT "${WHETSTONE_PRODUCT}"`));
});
