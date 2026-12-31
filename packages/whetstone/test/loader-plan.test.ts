import assert from "node:assert/strict";
import { test } from "node:test";
import { linkPart, type LoaderPlan } from "../src/loader-plan.js";
import type { LoaderFeature, LoaderPart } from "../src/mods.js";

const plan = () =>
  ({ prepared: new Set(), externs: {}, data: {}, town: {}, disc: {} }) as unknown as LoaderPlan;
const feature = (title: string) => ({ title }) as LoaderFeature;
const part = (externs: Record<string, number | undefined>) =>
  ({ objects: [], externs }) as unknown as LoaderPart;

test("linkPart: features may give an extern the same value", () => {
  const p = plan();
  linkPart(p, feature("A"), part({ rf_fill: 0x0882d8dc }), []);
  linkPart(p, feature("B"), part({ rf_fill: 0x0882d8dc, rf_b: 1 }), []);
  assert.deepEqual(p.externs, { rf_fill: 0x0882d8dc, rf_b: 1 });
});

test("linkPart: a name two features give different values throws", () => {
  const p = plan();
  linkPart(p, feature("A"), part({ rf_players: 0x09999c60 }), []);
  assert.throws(
    () => linkPart(p, feature("B"), part({ rf_players: 0x09a0b544 }), []),
    /B: extern rf_players is 0x9a0b544, but an earlier feature gave it 0x9999c60/,
  );
});

test("linkPart: an extern left undefined (weak, not found) clashes with nothing", () => {
  const p = plan();
  linkPart(p, feature("A"), part({ rf_x: undefined }), []);
  linkPart(p, feature("B"), part({ rf_x: 5 }), []);
  assert.equal(p.externs.rf_x, 5);
});
