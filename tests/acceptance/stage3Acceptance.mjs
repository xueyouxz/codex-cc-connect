import { recordCleanupFailure } from "../../src/agent_gateway/errors/errorCodes.mjs";

const baseUrl = process.env.STAGE3_GATEWAY_URL ?? "http://127.0.0.1:18080";

async function request(path, { method = "GET", body = null } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : null,
  });
  const payload = await response.json();
  if (!response.ok)
    throw new Error(payload.errorCode ?? `HTTP_${response.status}`);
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

async function waitFor(check, errorCode, timeoutMs = 180000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(errorCode);
}

async function main() {
  const suffix = Date.now().toString(36);
  const userKey = `stage3-accept-${suffix}`;
  const first = await submit(userKey, `${suffix}-new-1`, "/new");
  const second = await submit(userKey, `${suffix}-new-2`, "/new");
  const reused = await submit(
    userKey,
    `${suffix}-new-existing`,
    `/new ${first.projectId}`,
  );
  const projects = await submit(userKey, `${suffix}-projects`, "/projects");
  if (
    first.projectId === second.projectId ||
    reused.projectId !== first.projectId ||
    !projects.body.includes(first.projectId) ||
    !projects.body.includes(second.projectId)
  ) {
    throw new Error("STAGE3_MULTI_PROJECT_FAILED");
  }
  process.stdout.write("PASS multi_project_and_existing_binding\n");

  const original = await submit(
    userKey,
    `${suffix}-original`,
    "Run the shell command sleep 30, then reply with exactly STAGE3_RETRY_DONE.",
  );
  await waitFor(async () => {
    const snapshot = await state(userKey);
    return snapshot.jobs.some(
      (job) => job.id === original.jobId && job.status === "running",
    );
  }, "STAGE3_ORIGINAL_NOT_RUNNING");
  const canceled = await submit(userKey, `${suffix}-cancel`, "/cancel");
  if (canceled.status !== "command_completed") {
    throw new Error("STAGE3_CANCEL_FAILED");
  }
  const retried = await submit(userKey, `${suffix}-retry`, "/retry");
  await waitFor(async () => {
    const snapshot = await state(userKey);
    const retryJob = snapshot.jobs.find((job) => job.id === retried.jobId);
    return retryJob?.parentJobId === original.jobId ? retryJob : null;
  }, "STAGE3_RETRY_PARENT_MISSING");
  await request("/test/cancel", {
    method: "POST",
    body: { conversationId: retried.conversationId },
  }).catch((error) =>
    recordCleanupFailure("contract.stage3.cancel_cleanup", error),
  );
  process.stdout.write("PASS cancel_and_linked_retry\n");

  const snapshot = await state(userKey);
  const latestConversation = snapshot.conversations.at(-1);
  if (latestConversation.projectId !== first.projectId) {
    throw new Error("STAGE3_CONVERSATION_BINDING_CHANGED");
  }
  process.stdout.write("PASS conversation_project_binding\n");
  process.stdout.write("PASS stage3_runtime_acceptance\n");
}

main().catch((error) => {
  process.stderr.write(
    `FAIL ${error?.message ?? "STAGE3_ACCEPTANCE_FAILED"}\n`,
  );
  process.exit(1);
});
