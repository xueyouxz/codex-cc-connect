function threadId(params) {
  return params?.thread?.id ?? params?.threadId ?? null;
}

function turnId(params) {
  return params?.turn?.id ?? params?.turnId ?? null;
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
    return {
      type: "turn_completed",
      threadId: threadId(params),
      turnId: turnId(params),
      status: params?.turn?.status ?? "completed",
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
    };
  }
  return {
    type: "codex_event",
    method,
    threadId: params.threadId ?? null,
    turnId: params.turnId ?? null,
  };
}
