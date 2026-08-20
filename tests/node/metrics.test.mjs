import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { PostgresJobStore } from "../../src/agent_gateway/jobs/jobStore.mjs";
import { MetricsService } from "../../src/agent_gateway/metrics/metricsService.mjs";

test("job metrics aggregate only statuses and durations", async () => {
  const database = {
    async query(sql) {
      assert.match(sql, /average_wait_seconds/);
      assert.doesNotMatch(sql, /prompt|result|destination/);
      return {
        rows: [
          {
            queued: "2",
            active: "1",
            completed: "8",
            failed: "1",
            canceled: "1",
            uncertain: "0",
            timed_out: "1",
            average_wait_seconds: "2.5",
            maximum_wait_seconds: "7",
            average_run_seconds: "12.25",
          },
        ],
      };
    },
  };
  assert.deepEqual(await new PostgresJobStore(database).metricsSnapshot(), {
    queued: 2,
    active: 1,
    completed: 8,
    failed: 1,
    canceled: 1,
    uncertain: 0,
    timedOut: 1,
    averageWaitSeconds: 2.5,
    maximumWaitSeconds: 7,
    averageRunSeconds: 12.25,
  });
});

test("metrics snapshot contains resource values without user content", async (context) => {
  const diskPath = await mkdtemp(path.join(os.tmpdir(), "gateway-metrics-"));
  context.after(() => rm(diskPath, { recursive: true, force: true }));
  const service = new MetricsService({
    jobStore: {
      async metricsSnapshot() {
        return {
          queued: 1,
          active: 2,
          completed: 8,
          failed: 1,
          canceled: 1,
          uncertain: 0,
          timedOut: 1,
          averageWaitSeconds: 3,
          maximumWaitSeconds: 9,
          averageRunSeconds: 20,
        };
      },
    },
    inspectRuntime: () => ({ activeProcessCount: 2, activeJobCount: 2 }),
    bridge: {
      metrics: () => ({ enabled: true, requests: 4, responses2xx: 4 }),
    },
    diskPath,
  });
  const snapshot = await service.snapshot();
  assert.equal(snapshot.jobs.successRate, 0.8);
  assert.equal(snapshot.jobs.cancelRate, 0.1);
  assert.equal(snapshot.jobs.timeoutRate, 0.1);
  assert.equal(snapshot.runtime.activeProcessCount, 2);
  assert.equal(snapshot.upstream.requests, 4);
  assert.equal(typeof snapshot.disk.availableBytes, "number");
  assert.equal(JSON.stringify(snapshot).includes("prompt"), false);
});
