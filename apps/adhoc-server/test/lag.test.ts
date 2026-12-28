import assert from "node:assert/strict";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { test } from "node:test";
import { ENOUGH, MinuteDelay } from "../src/lag.js";

test("a minute's p99 waits for enough readings, and the last minute's stands till then", () => {
  let resets = 0;
  const histogram = {
    count: ENOUGH - 1,
    value: 11e6,
    percentile(p: number) {
      assert.equal(p, 99);
      return this.value;
    },
    reset() {
      resets++;
      this.count = 0;
    },
  };
  const delay = new MinuteDelay(histogram);
  assert.equal(delay.p99(1000), undefined);
  histogram.count = ENOUGH;
  assert.equal(delay.p99(10_000), 11e6);
  assert.equal(resets, 0, "one minute's readings are kept together");

  histogram.value = 30e6;
  assert.equal(delay.p99(60_000), 11e6);
  assert.equal(resets, 1);
  histogram.count = ENOUGH;
  assert.equal(delay.p99(70_000), 30e6);
  assert.equal(resets, 1);
});

test("Node's histogram is one it can read", () => {
  const histogram = monitorEventLoopDelay({ resolution: 10 });
  assert.equal(new MinuteDelay(histogram).p99(0), undefined);
});
