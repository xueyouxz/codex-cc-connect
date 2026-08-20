import { chmod, writeFile } from "node:fs/promises";

const baseUrl = process.env.STAGE2_GATEWAY_URL ?? "http://127.0.0.1:18080";
const stateFile =
  process.env.STAGE2_ACCEPTANCE_STATE ?? "/tmp/stage2-acceptance-state.json";

async function request(
  path,
  { method = "GET", body = null, expectedStatus = null } = {},
) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : null,
  });
  const payload = await response.json();
  if (expectedStatus !== null) {
    if (response.status !== expectedStatus) {
      throw new Error(payload.errorCode ?? `HTTP_${response.status}`);
    }
    return payload;
  }
  if (!response.ok) {
    throw new Error(payload.errorCode ?? `HTTP_${response.status}`);
  }
  return payload;
}

function submit(userKey, eventKey, text) {
  return request("/test/inbound", {
    method: "POST",
    body: { userKey, eventKey, text },
  });
}

function state(userKey) {
  return request(`/test/state?userKey=${encodeURIComponent(userKey)}`);
}

function deliveries(userKey) {
  return request(`/test/deliveries?userKey=${encodeURIComponent(userKey)}`);
}

async function waitFor(check, errorCode, timeoutMs = 180000, intervalMs = 200) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(errorCode);
}

function job(snapshot, jobId) {
  return snapshot.jobs.find((candidate) => candidate.id === jobId) ?? null;
}

async function cancel(conversationId) {
  return request("/test/cancel", {
    method: "POST",
    body: { conversationId },
  });
}

async function waitForJob(userKey, jobId, statuses, timeoutMs = 180000) {
  return waitFor(
    async () => {
      const snapshot = await state(userKey);
      const current = job(snapshot, jobId);
      if (
        current &&
        ["completed", "failed", "canceled", "uncertain"].includes(
          current.status,
        ) &&
        !statuses.includes(current.status)
      ) {
        throw new Error(
          `STAGE2_ACCEPTANCE_UNEXPECTED_TERMINAL_${current.status}_${current.errorCode ?? "NONE"}`,
        );
      }
      return current && statuses.includes(current.status)
        ? { snapshot, current }
        : null;
    },
    "STAGE2_ACCEPTANCE_JOB_TIMEOUT",
    timeoutMs,
  );
}

async function waitForFinal(
  userKey,
  jobId,
  errorCode = "STAGE2_ACCEPTANCE_DELIVERY_TIMEOUT",
  timeoutMs = 180000,
) {
  const idempotencyKey = `job:${jobId}:final`;
  return waitFor(
    async () => {
      const result = await deliveries(userKey);
      const matching = result.messages.filter(
        (message) => message.idempotencyKey === idempotencyKey,
      );
      return matching.length > 0 ? matching : null;
    },
    errorCode,
    timeoutMs,
  );
}

async function createConversation(userKey, eventKey) {
  const result = await submit(userKey, eventKey, "/new");
  if (result.status !== "conversation_created") {
    throw new Error("STAGE2_ACCEPTANCE_CONVERSATION_CREATE_FAILED");
  }
  return result;
}

async function prepare() {
  const suffix = Date.now().toString(36);
  const ownershipA = `stage2-accept-owner-a-${suffix}`;
  const ownershipB = `stage2-accept-owner-b-${suffix}`;
  const ownerA = await createConversation(ownershipA, `${suffix}-owner-a-new`);
  await createConversation(ownershipB, `${suffix}-owner-b-new`);
  const denied = await request("/test/project-access", {
    method: "POST",
    body: { userKey: ownershipB, projectId: ownerA.projectId },
  });
  const missing = await request("/test/project-access", {
    method: "POST",
    body: { userKey: ownershipB, projectId: "project-missing" },
  });
  if (
    denied.available ||
    missing.available ||
    denied.errorCode !== "PROJECT_UNAVAILABLE" ||
    missing.errorCode !== "PROJECT_UNAVAILABLE"
  ) {
    throw new Error("STAGE2_PROJECT_OWNERSHIP_FAILED");
  }
  process.stdout.write("PASS project_ownership_non_disclosure\n");

  const duplicateUser = `stage2-accept-duplicate-${suffix}`;
  const duplicateEvent = `${suffix}-duplicate`;
  const duplicatePrompt =
    "Run the shell command sleep 30, then reply with exactly DUPLICATE_DONE.";
  const firstDuplicate = await submit(
    duplicateUser,
    duplicateEvent,
    duplicatePrompt,
  );
  const secondDuplicate = await submit(
    duplicateUser,
    duplicateEvent,
    duplicatePrompt,
  );
  if (secondDuplicate.status !== "duplicate") {
    throw new Error("STAGE2_INBOUND_IDEMPOTENCY_FAILED");
  }
  const duplicateState = await state(duplicateUser);
  if (duplicateState.jobs.length !== 1) {
    throw new Error("STAGE2_DUPLICATE_JOB_CREATED");
  }
  await waitForJob(duplicateUser, firstDuplicate.jobId, ["running"]);
  await cancel(firstDuplicate.conversationId);
  await waitForJob(duplicateUser, firstDuplicate.jobId, ["canceled"]);
  process.stdout.write("PASS inbound_event_idempotency\n");

  const singleUser = `stage2-accept-single-${suffix}`;
  await createConversation(singleUser, `${suffix}-single-new`);
  const firstSingle = await submit(
    singleUser,
    `${suffix}-single-one`,
    "Run the shell command sleep 30, then reply with exactly SINGLE_ONE_DONE.",
  );
  await waitForJob(singleUser, firstSingle.jobId, ["running"]);
  const secondSingle = await submit(
    singleUser,
    `${suffix}-single-two`,
    "Reply with exactly SINGLE_TWO_DONE.",
  );
  const singleState = await waitFor(async () => {
    const snapshot = await state(singleUser);
    const first = job(snapshot, firstSingle.jobId);
    const second = job(snapshot, secondSingle.jobId);
    return first?.status === "running" && second?.status === "queued"
      ? snapshot
      : null;
  }, "STAGE2_SINGLE_PROCESS_STATE_TIMEOUT");
  if (
    singleState.runtime.activeProcessCount !== 1 ||
    singleState.runtime.activeJobCount !== 1
  ) {
    throw new Error("STAGE2_SINGLE_PROCESS_LIMIT_FAILED");
  }
  await cancel(firstSingle.conversationId);
  await waitForJob(singleUser, secondSingle.jobId, ["running", "completed"]);
  const secondCurrent = job(await state(singleUser), secondSingle.jobId);
  if (secondCurrent?.status === "running") {
    await cancel(secondSingle.conversationId);
  }
  await waitForJob(singleUser, secondSingle.jobId, ["completed", "canceled"]);
  process.stdout.write("PASS single_conversation_process\n");

  const outboxUser = `stage2-accept-outbox-${suffix}`;
  await request("/test/fail-deliveries", {
    method: "POST",
    body: { count: 1 },
  });
  const outboxJob = await submit(
    outboxUser,
    `${suffix}-outbox`,
    "Reply with exactly STAGE2_OUTBOX_RECOVERED.",
  );
  await waitForJob(outboxUser, outboxJob.jobId, ["completed"]);
  await waitFor(
    async () => {
      const snapshot = await state(outboxUser);
      const record = snapshot.outbox.find(
        (candidate) => candidate.jobId === outboxJob.jobId,
      );
      return record?.status === "failed" ? record : null;
    },
    "STAGE2_OUTBOX_FAILURE_NOT_RECORDED",
    10000,
    50,
  );
  const beforeRestartDeliveries = await deliveries(outboxUser);
  if (
    beforeRestartDeliveries.messages.some(
      (message) => message.idempotencyKey === `job:${outboxJob.jobId}:final`,
    )
  ) {
    throw new Error("STAGE2_OUTBOX_FAILED_MESSAGE_SENT");
  }
  process.stdout.write("PASS outbox_failure_persisted\n");

  const runningUsers = [
    `stage2-accept-running-a-${suffix}`,
    `stage2-accept-running-b-${suffix}`,
  ];
  const runningJobs = [];
  for (const [index, userKey] of runningUsers.entries()) {
    runningJobs.push(
      await submit(
        userKey,
        `${suffix}-running-${index}`,
        `Run the shell command sleep 30, then reply with exactly RUNNING_${index}_DONE.`,
      ),
    );
  }
  for (const [index, runningJob] of runningJobs.entries()) {
    await waitForJob(runningUsers[index], runningJob.jobId, ["running"]);
  }
  const runningState = await state(runningUsers[0]);
  if (
    runningState.runtime.activeProcessCount !== 2 ||
    runningState.runtime.activeJobCount !== 2
  ) {
    throw new Error("STAGE2_GLOBAL_PROCESS_LIMIT_FAILED");
  }

  const queuedUser = `stage2-accept-queued-${suffix}`;
  const queuedJobs = [];
  for (let index = 0; index < 3; index += 1) {
    queuedJobs.push(
      await submit(
        queuedUser,
        `${suffix}-queued-${index}`,
        `Reply with exactly STAGE2_QUEUED_${index}_OK.`,
      ),
    );
  }
  const rejected = await request("/test/inbound", {
    method: "POST",
    body: {
      userKey: queuedUser,
      eventKey: `${suffix}-queued-overflow`,
      text: "Reply with exactly QUEUE_OVERFLOW_SHOULD_NOT_RUN.",
    },
    expectedStatus: 400,
  });
  if (rejected.errorCode !== "MAX_QUEUED_JOBS_REACHED") {
    throw new Error("STAGE2_QUEUE_LIMIT_FAILED");
  }
  const queuedState = await state(queuedUser);
  if (
    queuedState.jobs.filter((candidate) => candidate.status === "queued")
      .length !== 3
  ) {
    throw new Error("STAGE2_QUEUED_STATE_INVALID");
  }
  process.stdout.write("PASS global_process_and_queue_limits\n");

  const acceptanceState = {
    suffix,
    outbox: { userKey: outboxUser, jobId: outboxJob.jobId },
    running: runningJobs.map((runningJob, index) => ({
      userKey: runningUsers[index],
      jobId: runningJob.jobId,
    })),
    queued: queuedJobs.map((queuedJob, index) => ({
      userKey: queuedUser,
      jobId: queuedJob.jobId,
      marker: `STAGE2_QUEUED_${index}_OK`,
    })),
  };
  await writeFile(stateFile, `${JSON.stringify(acceptanceState)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  await chmod(stateFile, 0o600);
  process.stdout.write("READY restart_recovery\n");
}

async function verify() {
  const acceptanceState = JSON.parse(
    await import("node:fs/promises").then(({ readFile }) =>
      readFile(stateFile, "utf8"),
    ),
  );

  const recoveredOutbox = await waitForFinal(
    acceptanceState.outbox.userKey,
    acceptanceState.outbox.jobId,
    "STAGE2_OUTBOX_RECOVERY_DELIVERY_TIMEOUT",
  );
  if (
    recoveredOutbox.length !== 1 ||
    !String(recoveredOutbox[0].body).includes("STAGE2_OUTBOX_RECOVERED")
  ) {
    throw new Error("STAGE2_OUTBOX_RECOVERY_FAILED");
  }
  const outboxState = await state(acceptanceState.outbox.userKey);
  const outboxRecord = outboxState.outbox.find(
    (candidate) => candidate.jobId === acceptanceState.outbox.jobId,
  );
  if (outboxRecord?.status !== "sent" || outboxRecord.attempts < 2) {
    throw new Error("STAGE2_OUTBOX_RETRY_STATE_INVALID");
  }
  process.stdout.write("PASS outbox_restart_recovery\n");

  for (const running of acceptanceState.running) {
    const recovered = await waitForJob(running.userKey, running.jobId, [
      "uncertain",
    ]);
    if (recovered.current.errorCode !== "JOB_INTERRUPTED") {
      throw new Error("STAGE2_RUNNING_RECOVERY_STATE_INVALID");
    }
    const final = await waitForFinal(
      running.userKey,
      running.jobId,
      "STAGE2_RUNNING_RECOVERY_DELIVERY_TIMEOUT",
    );
    if (
      final.length !== 1 ||
      final[0].body !==
        "任务因服务中断而处于不确定状态。任务可能已经修改项目文件，请检查项目后使用 /retry。"
    ) {
      throw new Error("STAGE2_RUNNING_RECOVERY_DELIVERY_INVALID");
    }
  }
  process.stdout.write("PASS running_jobs_marked_uncertain\n");

  for (const queued of acceptanceState.queued) {
    const completed = await waitForJob(queued.userKey, queued.jobId, [
      "completed",
    ]);
    if (completed.current.errorCode) {
      throw new Error("STAGE2_QUEUED_RECOVERY_STATE_INVALID");
    }
    const final = await waitForFinal(
      queued.userKey,
      queued.jobId,
      "STAGE2_QUEUED_RECOVERY_DELIVERY_TIMEOUT",
    );
    if (final.length !== 1 || !String(final[0].body).includes(queued.marker)) {
      throw new Error("STAGE2_QUEUED_RECOVERY_DELIVERY_INVALID");
    }
  }
  process.stdout.write("PASS queued_jobs_continue_after_restart\n");
  process.stdout.write("PASS unique_final_deliveries\n");
}

if (process.argv.includes("--prepare")) {
  prepare().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  });
} else if (process.argv.includes("--verify")) {
  verify().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  });
} else if (process.argv.includes("--dry-run")) {
  process.stdout.write(
    "CHECK ownership,idempotency,single_process,limits,outbox,restart\n",
  );
} else {
  process.stderr.write(
    "usage: stage2Acceptance.mjs --prepare|--verify|--dry-run\n",
  );
  process.exit(2);
}
