import { writeFile } from "node:fs/promises";

const TERMINAL_STATUSES = new Set([
  "completed",
  "failed",
  "canceled",
  "uncertain",
]);

function positiveInteger(value, name, minimum = 1, maximum = 100) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`${name}_INVALID`);
  }
  return parsed;
}

async function requestJson(baseUrl, pathname, options = {}) {
  const response = await fetch(new URL(pathname, baseUrl), {
    ...options,
    headers: { "content-type": "application/json", ...options.headers },
  });
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.errorCode ?? `HTTP_${response.status}`);
  }
  return body;
}

function taskText(userIndex, jobIndex) {
  if (jobIndex % 2 === 0) {
    return `Capacity short task ${userIndex}-${jobIndex}: reply with CAPACITY_SHORT_DONE.`;
  }
  return `Capacity long task ${userIndex}-${jobIndex}: inspect the current project, create capacity-${jobIndex}.txt, verify it, delete it, then reply with CAPACITY_LONG_DONE.`;
}

export async function runCapacityScenario({
  baseUrl,
  userCount,
  jobsPerUser,
  timeoutSeconds,
  outputFile,
}) {
  await requestJson(baseUrl, "/health/ready");
  const startedAt = Date.now();
  const users = [];
  for (let userIndex = 1; userIndex <= userCount; userIndex += 1) {
    const userKey = `capacity-user-${userIndex}`;
    await requestJson(baseUrl, "/test/inbound", {
      method: "POST",
      body: JSON.stringify({
        userKey,
        eventKey: `capacity-${startedAt}-${userIndex}-new`,
        text: "/new",
      }),
    });
    users.push({ userKey, jobs: [] });
  }

  for (let jobIndex = 0; jobIndex < jobsPerUser; jobIndex += 1) {
    for (let userIndex = 0; userIndex < users.length; userIndex += 1) {
      const submittedAt = Date.now();
      const result = await requestJson(baseUrl, "/test/inbound", {
        method: "POST",
        body: JSON.stringify({
          userKey: users[userIndex].userKey,
          eventKey: `capacity-${startedAt}-${userIndex + 1}-${jobIndex}`,
          text: taskText(userIndex + 1, jobIndex),
        }),
      });
      users[userIndex].jobs.push({
        id: result.jobId,
        kind: jobIndex % 2 === 0 ? "short" : "long",
        submittedAt,
        status: "queued",
        finishedAt: null,
      });
    }
  }

  const deadline = Date.now() + timeoutSeconds * 1000;
  const observed = {
    samples: 0,
    maximumQueuedJobs: 0,
    maximumActiveProcesses: 0,
    maximumRssBytes: 0,
    maximumLoadOneMinute: 0,
    minimumFreeMemoryBytes: Number.POSITIVE_INFINITY,
  };
  while (Date.now() < deadline) {
    let remaining = 0;
    for (const user of users) {
      const state = await requestJson(
        baseUrl,
        `/test/state?userKey=${encodeURIComponent(user.userKey)}`,
      );
      const statuses = new Map(state.jobs.map((job) => [job.id, job.status]));
      for (const job of user.jobs) {
        job.status = statuses.get(job.id) ?? job.status;
        if (TERMINAL_STATUSES.has(job.status)) {
          job.finishedAt ??= Date.now();
        } else {
          remaining += 1;
        }
      }
    }
    const sample = await requestJson(baseUrl, "/metrics");
    observed.samples += 1;
    observed.maximumQueuedJobs = Math.max(
      observed.maximumQueuedJobs,
      sample.jobs.queued,
    );
    observed.maximumActiveProcesses = Math.max(
      observed.maximumActiveProcesses,
      sample.runtime.activeProcessCount,
    );
    observed.maximumRssBytes = Math.max(
      observed.maximumRssBytes,
      sample.runtime.rssBytes,
    );
    observed.maximumLoadOneMinute = Math.max(
      observed.maximumLoadOneMinute,
      sample.host.loadAverage[0],
    );
    observed.minimumFreeMemoryBytes = Math.min(
      observed.minimumFreeMemoryBytes,
      sample.host.freeMemoryBytes,
    );
    if (remaining === 0) break;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  const unfinished = users
    .flatMap((user) => user.jobs)
    .filter((job) => !TERMINAL_STATUSES.has(job.status));
  if (unfinished.length > 0) {
    throw new Error("CAPACITY_TIMEOUT");
  }
  const metrics = await requestJson(baseUrl, "/metrics");
  const userResults = users.map((user, index) => {
    const completed = user.jobs.filter(
      (job) => job.status === "completed",
    ).length;
    const firstFinishedAt = Math.min(...user.jobs.map((job) => job.finishedAt));
    return Object.freeze({
      userOrdinal: index + 1,
      submitted: user.jobs.length,
      completed,
      terminal: user.jobs.length,
      firstCompletionSeconds: Number(
        ((firstFinishedAt - startedAt) / 1000).toFixed(3),
      ),
      maximumElapsedSeconds: Number(
        (
          Math.max(
            ...user.jobs.map((job) => job.finishedAt - job.submittedAt),
          ) / 1000
        ).toFixed(3),
      ),
    });
  });
  if (userResults.some((user) => user.completed === 0)) {
    throw new Error("CAPACITY_FAIRNESS_FAILED");
  }
  const report = Object.freeze({
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    userCount,
    jobsPerUser,
    totalJobs: userCount * jobsPerUser,
    elapsedSeconds: Number(((Date.now() - startedAt) / 1000).toFixed(3)),
    users: userResults,
    observed: Object.freeze(observed),
    metrics,
  });
  await writeFile(outputFile, `${JSON.stringify(report, null, 2)}\n`, {
    mode: 0o600,
  });
  return report;
}

async function main() {
  if (process.argv.includes("--dry-run")) {
    process.stdout.write(
      "CAPACITY=round-robin-users,mixed-short-long,queue-wait,resources,fairness\nSECRETS=values-not-printed\n",
    );
    return;
  }
  const report = await runCapacityScenario({
    baseUrl: process.env.CAPACITY_GATEWAY_URL ?? "http://127.0.0.1:18080",
    userCount: positiveInteger(
      process.env.CAPACITY_USER_COUNT ?? "3",
      "CAPACITY_USER_COUNT",
      2,
      20,
    ),
    jobsPerUser: positiveInteger(
      process.env.CAPACITY_JOBS_PER_USER ?? "2",
      "CAPACITY_JOBS_PER_USER",
      1,
      10,
    ),
    timeoutSeconds: positiveInteger(
      process.env.CAPACITY_TIMEOUT_SECONDS ?? "900",
      "CAPACITY_TIMEOUT_SECONDS",
      30,
      3600,
    ),
    outputFile:
      process.env.CAPACITY_REPORT_FILE ?? "/tmp/stage4-capacity-report.json",
  });
  process.stdout.write(
    `PASS stage4_capacity users=${report.userCount} jobs=${report.totalJobs} elapsed_seconds=${report.elapsedSeconds}\n`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    process.stderr.write(`FAIL ${error?.message ?? "CAPACITY_FAILED"}\n`);
    process.exit(1);
  });
}
