import { statfs } from "node:fs/promises";
import os from "node:os";

function ratio(numerator, denominator) {
  return denominator > 0 ? Number((numerator / denominator).toFixed(4)) : 0;
}

async function diskSnapshot(targetPath) {
  try {
    const stats = await statfs(targetPath, { bigint: true });
    const totalBytes = stats.blocks * stats.bsize;
    const availableBytes = stats.bavail * stats.bsize;
    return Object.freeze({
      totalBytes: Number(totalBytes),
      availableBytes: Number(availableBytes),
      usedRatio: ratio(Number(totalBytes - availableBytes), Number(totalBytes)),
    });
  } catch {
    return Object.freeze({ errorCode: "METRICS_DISK_UNAVAILABLE" });
  }
}

export class MetricsService {
  constructor({ jobStore, inspectRuntime, bridge = null, diskPath }) {
    this.jobStore = jobStore;
    this.inspectRuntime = inspectRuntime;
    this.bridge = bridge;
    this.diskPath = diskPath;
  }

  async snapshot() {
    const jobs = await this.jobStore.metricsSnapshot();
    const terminal =
      jobs.completed + jobs.failed + jobs.canceled + jobs.uncertain;
    const memory = process.memoryUsage();
    const usage = process.resourceUsage();
    return Object.freeze({
      generatedAt: new Date().toISOString(),
      jobs: Object.freeze({
        ...jobs,
        successRate: ratio(jobs.completed, terminal),
        cancelRate: ratio(jobs.canceled, terminal),
        timeoutRate: ratio(jobs.timedOut, terminal),
      }),
      runtime: Object.freeze({
        ...this.inspectRuntime(),
        processId: process.pid,
        uptimeSeconds: Math.floor(process.uptime()),
        rssBytes: memory.rss,
        heapUsedBytes: memory.heapUsed,
        userCpuMicros: usage.userCPUTime,
        systemCpuMicros: usage.systemCPUTime,
      }),
      host: Object.freeze({
        loadAverage: Object.freeze(os.loadavg()),
        totalMemoryBytes: os.totalmem(),
        freeMemoryBytes: os.freemem(),
      }),
      disk: await diskSnapshot(this.diskPath),
      upstream: this.bridge?.metrics() ?? Object.freeze({ enabled: false }),
    });
  }
}
