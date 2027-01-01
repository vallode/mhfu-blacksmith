import assert from "node:assert/strict";
import { test } from "node:test";
import { Alerts } from "../src/alerts.js";
import { Hub } from "../src/hub.js";
import { MEMORY_GUIDE } from "../src/memory.js";
import type { Context } from "../src/server/context.js";
import { Monitoring } from "../src/server/monitoring.js";
import { PortChecks } from "../src/server/self-check.js";
import { DEFAULT_SERVER_NAMES, parseServerNames, Servers } from "../src/servers.js";

test("this server's memory and a linked one's reach the alerts, under their names, and their deaf ports", (t) => {
  let now = 1_800_000_000_000;
  let rss = MEMORY_GUIDE + 10e6;
  t.mock.method(process.memoryUsage, "rss", () => rss);
  const posted: string[] = [];
  const names = parseServerNames(DEFAULT_SERVER_NAMES);
  const ports = new PortChecks();
  const servers = new Servers({ self: 0, names, now: () => now });
  const monitoring = new Monitoring({
    ...{ options: {}, heir: false, onHistoryError: assert.fail, servers },
    alerts: new Alerts({ post: (text) => posted.push(text), now: () => now }),
    hub: new Hub({ flushMs: 0, now: () => now }),
    pings: { now: () => undefined },
    peers: { stats: () => [], sendFigures: () => {} },
    ports,
  } as unknown as Context);
  t.after(() => monitoring.stop());
  const run = (seconds: number, sg: number) => {
    for (let k = 0; k < seconds; k++) {
      now += 1000;
      monitoring.monitor.tick();
      const sample = monitoring.monitor.history().recent.at(-1)!;
      servers.take(1, { startedAt: 0, links: [], sample: { ...sample, at: now, rss: sg } });
    }
  };
  run(70, 100e6);
  assert.equal(posted.length, 1);
  assert.match(posted[0]!, /^memory: EU is at 310 MB/);
  rss = 100e6;
  run(70, MEMORY_GUIDE + 20e6);
  assert.equal(posted.length, 2);
  assert.match(posted[1]!, /^memory: SG is at 320 MB/);
  ports.add("control", false);
  ports.add("control", false);
  run(1, 100e6);
  assert.match(posted[2]!, /^deaf: EU's control port/);
  const sample = monitoring.monitor.history().recent.at(-1)!;
  const figures = { startedAt: 0, links: [], sample: { ...sample, at: now + 1000 } };
  servers.take(1, { ...figures, ports: { relay: false, control: "?" } });
  assert.equal(posted.length, 4);
  assert.match(posted[3]!, /^deaf: SG's relay port/);
});
