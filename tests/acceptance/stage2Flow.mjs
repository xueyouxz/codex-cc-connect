const baseUrl = process.env.STAGE2_GATEWAY_URL ?? "http://127.0.0.1:18080";

async function request(path, { method = "GET", body = null } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : null,
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.errorCode ?? `HTTP_${response.status}`);
  }
  return payload;
}

async function submit(userKey, eventKey, text) {
  return request("/test/inbound", {
    method: "POST",
    body: { userKey, eventKey, text },
  });
}

async function waitForDelivery(userKey, idempotencyKey, timeoutMs = 180000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await request(
      `/test/deliveries?userKey=${encodeURIComponent(userKey)}`,
    );
    const message = result.messages.find(
      (candidate) => candidate.idempotencyKey === idempotencyKey,
    );
    if (message) return message;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("STAGE2_DELIVERY_TIMEOUT");
}

async function run() {
  const suffix = Date.now().toString(36);
  const users = ["stage2-user-a", "stage2-user-b", "stage2-user-c"];
  const created = [];
  for (const [index, userKey] of users.entries()) {
    created.push(await submit(userKey, `${suffix}-new-${index}`, "/new"));
  }
  if (new Set(created.map((item) => item.projectId)).size !== users.length) {
    throw new Error("STAGE2_PROJECT_ROUTING_FAILED");
  }
  process.stdout.write("PASS multi_user_project_routing\n");

  const first = await submit(
    users[0],
    `${suffix}-run-a`,
    "Reply with exactly STAGE2_USER_A_OK.",
  );
  const third = await submit(
    users[2],
    `${suffix}-run-c`,
    "Reply with exactly STAGE2_USER_C_OK.",
  );
  const [firstDelivery, thirdDelivery] = await Promise.all([
    waitForDelivery(users[0], `job:${first.jobId}:final`),
    waitForDelivery(users[2], `job:${third.jobId}:final`),
  ]);
  if (!firstDelivery.body.includes("STAGE2_USER_A_OK")) {
    throw new Error("STAGE2_USER_A_RESULT_INVALID");
  }
  if (!thirdDelivery.body.includes("STAGE2_USER_C_OK")) {
    throw new Error("STAGE2_USER_C_RESULT_INVALID");
  }
  process.stdout.write("PASS multi_user_execution_delivery\n");

  const cancelJob = await submit(
    users[1],
    `${suffix}-cancel-b`,
    "Perform a long analysis and do not finish immediately.",
  );
  const canceled = await request("/test/cancel", {
    method: "POST",
    body: { conversationId: cancelJob.conversationId },
  });
  if (!canceled.canceled) {
    throw new Error("STAGE2_CANCEL_NOT_ACCEPTED");
  }
  const canceledDelivery = await waitForDelivery(
    users[1],
    `job:${cancelJob.jobId}:final`,
  );
  if (canceledDelivery.body !== "任务已取消。") {
    throw new Error("STAGE2_CANCEL_RESULT_INVALID");
  }
  process.stdout.write("PASS cancellation_delivery\n");
}

if (process.argv.includes("--dry-run")) {
  process.stdout.write("CHECK multi_user_project_routing\n");
  process.stdout.write("CHECK multi_user_execution_delivery\n");
  process.stdout.write("CHECK cancellation_delivery\n");
} else {
  run().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  });
}
