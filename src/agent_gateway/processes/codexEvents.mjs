function threadId(params) {
  return params?.thread?.id ?? params?.threadId ?? null;
}

function turnId(params) {
  return params?.turn?.id ?? params?.turnId ?? null;
}

function errorDetails(params) {
  const info = params?.error?.codexErrorInfo;
  if (typeof info === "string") {
    return { errorCategory: info, httpStatusCode: null };
  }
  if (!info || typeof info !== "object" || Array.isArray(info)) {
    return { errorCategory: "unknown", httpStatusCode: null };
  }
  const category = Object.keys(info)[0];
  const allowedCategories = new Set([
    "httpConnectionFailed",
    "responseStreamConnectionFailed",
    "responseStreamDisconnected",
    "responseTooManyFailedAttempts",
    "activeTurnNotSteerable",
  ]);
  if (!allowedCategories.has(category)) {
    return { errorCategory: "unknown", httpStatusCode: null };
  }
  const status = info[category]?.httpStatusCode;
  return {
    errorCategory: category,
    httpStatusCode: Number.isInteger(status) ? status : null,
  };
}

export function normalizeCodexNotification(notification) {
  const { method, params = {} } = notification;
  if (method === "thread/started") {
    return { type: "thread_started", threadId: threadId(params) };
  }
  if (method === "turn/started") {
    return {
      type: "turn_started",
      threadId: threadId(params),
      turnId: turnId(params),
    };
  }
  if (method === "turn/completed") {
    const status = params?.turn?.status ?? "completed";
    return {
      type: "turn_completed",
      threadId: threadId(params),
      turnId: turnId(params),
      status,
      ...(status === "completed"
        ? {}
        : errorDetails({ error: params?.turn?.error ?? params?.error })),
    };
  }
  if (method === "item/agentMessage/delta") {
    return {
      type: "agent_message_delta",
      threadId: params.threadId ?? null,
      turnId: params.turnId ?? null,
      delta: params.delta ?? "",
    };
  }
  if (method === "item/completed") {
    return {
      type: "item_completed",
      threadId: params.threadId ?? null,
      turnId: params.turnId ?? null,
      itemType: params?.item?.type ?? "unknown",
    };
  }
  if (method === "error") {
    return {
      type: "error",
      threadId: params.threadId ?? null,
      turnId: params.turnId ?? null,
      errorCode: "CODEX_NOTIFICATION_ERROR",
      ...errorDetails(params),
    };
  }
  return {
    type: "codex_event",
    method,
    threadId: params.threadId ?? null,
    turnId: params.turnId ?? null,
  };
}
