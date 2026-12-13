import assert from "node:assert/strict";
import { test } from "node:test";
import { bestElement, isElementColumn } from "../src/lib/hitzone-best";

test("isElementColumn is true for the five elements only", () => {
  for (const col of ["fir", "wtr", "thn", "ice", "drg"]) assert.equal(isElementColumn(col), true);
  for (const col of ["cut", "bash", "shot", "ko"]) assert.equal(isElementColumn(col), false);
});

test("bestElement is the highest element value in the row", () => {
  assert.equal(
    bestElement({ cut: "80", fir: "0", wtr: "30", thn: "15", ice: "40", drg: "30" }),
    40,
  );
});

test("bestElement ignores the non-element columns", () => {
  assert.equal(
    bestElement({ cut: "90", bash: "90", shot: "90", ko: "100", fir: "10", ice: "5" }),
    10,
  );
});

test("bestElement returns a tied value once, for every tied cell to match", () => {
  assert.equal(bestElement({ fir: "0", wtr: "10", thn: "5", ice: "20", drg: "20" }), 20);
});

test("bestElement marks nothing when every element is 0", () => {
  assert.equal(bestElement({ fir: "0", wtr: "0", thn: "0", ice: "0", drg: "0" }), undefined);
  assert.equal(bestElement({}), undefined);
});

test("bestElement marks nothing when every element is equal", () => {
  assert.equal(bestElement({ fir: "20", wtr: "20", thn: "20", ice: "20", drg: "20" }), undefined);
});

test("bestElement marks a single non-zero element", () => {
  assert.equal(bestElement({ fir: "25" }), 25);
});

test("bestElement treats a missing or non-numeric value as 0", () => {
  assert.equal(bestElement({ fir: "-", wtr: "", thn: "15", ice: "10" }), 15);
  assert.equal(bestElement({ fir: "x", wtr: "x", thn: "x", ice: "x", drg: "x" }), undefined);
});
