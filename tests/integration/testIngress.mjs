import { hashExternalIdentity } from "../../src/agent_gateway/integrations/lark/feishuEvents.mjs";
import { DurableInboundProcessor } from "../../src/agent_gateway/application/inboundProcessor.mjs";

export class TestDeliveryTransport {
  constructor() {
    this.messages = new Map();
    this.remainingFailures = 0;
  }

  async send(message) {
    if (
      this.remainingFailures > 0 &&
      message.idempotencyKey?.endsWith(":final")
    ) {
      this.remainingFailures -= 1;
      throw Object.assign(new Error("TEST_DELIVERY_FAILED"), {
        errorCode: "TEST_DELIVERY_FAILED",
      });
    }
    const messages = this.messages.get(message.destinationRef) ?? [];
    if (
      !messages.some((item) => item.idempotencyKey === message.idempotencyKey)
    ) {
      messages.push(
        Object.freeze({
          body: message.body,
          idempotencyKey: message.idempotencyKey,
        }),
      );
    }
    this.messages.set(message.destinationRef, messages);
  }

  async updateProgress(message) {
    return this.send(message);
  }

  list(destinationRef) {
    return Object.freeze([...(this.messages.get(destinationRef) ?? [])]);
  }

  failNext(count) {
    if (!Number.isInteger(count) || count < 1 || count > 100) {
      throw Object.assign(new Error("TEST_FAILURE_COUNT_INVALID"), {
        errorCode: "TEST_FAILURE_COUNT_INVALID",
      });
    }
    this.remainingFailures = count;
  }
}

export class TestIngress {
  constructor({
    runManager,
    deliveryTransport,
    inboundProcessor = null,
    inboundEventStore,
    stateStore = null,
    projectResolver = null,
  }) {
    this.runManager = runManager;
    this.deliveryTransport = deliveryTransport;
    this.inboundProcessor =
      inboundProcessor ??
      new DurableInboundProcessor({
        inboundEventStore,
        eventProcessor: (event) => runManager.submit(event),
      });
    this.stateStore = stateStore;
    this.projectResolver = projectResolver;
  }

  async submit(input) {
    const userKey = requiredTestValue(input.userKey, "TEST_USER_KEY_MISSING");
    const eventKey = requiredTestValue(
      input.eventKey,
      "TEST_EVENT_KEY_MISSING",
    );
    const text = requiredTestValue(input.text, "TEST_TEXT_MISSING");
    const externalIdentityHash = hashExternalIdentity(userKey);
    const event = {
      eventKey,
      eventType: "test.private_text",
      externalIdentityHash,
      destinationHash: externalIdentityHash,
      destinationRef: `test:${externalIdentityHash}`,
      displayName: input.displayName?.trim() || null,
      messageIdHash: hashExternalIdentity(eventKey),
      text,
    };
    const receipt = await this.inboundProcessor.submit(event);
    if (!receipt.accepted) {
      return Object.freeze({
        status: "duplicate",
        inboundEventId: receipt.eventId,
      });
    }
    return publicResult(receipt.result);
  }

  async cancel(input) {
    return this.runManager.cancel(
      requiredTestValue(input.conversationId, "TEST_CONVERSATION_ID_MISSING"),
    );
  }

  deliveries(userKey) {
    const externalIdentityHash = hashExternalIdentity(
      requiredTestValue(userKey, "TEST_USER_KEY_MISSING"),
    );
    return this.deliveryTransport.list(`test:${externalIdentityHash}`);
  }

  async state(userKey) {
    if (!this.stateStore) {
      throw Object.assign(new Error("TEST_STATE_UNAVAILABLE"), {
        errorCode: "TEST_STATE_UNAVAILABLE",
      });
    }
    const externalIdentityHash = hashExternalIdentity(
      requiredTestValue(userKey, "TEST_USER_KEY_MISSING"),
    );
    return Object.freeze({
      ...(await this.stateStore.snapshot(externalIdentityHash)),
      runtime: this.runManager.inspectState(),
    });
  }

  async projectAccess(input) {
    if (!this.stateStore || !this.projectResolver) {
      throw Object.assign(new Error("TEST_PROJECT_ACCESS_UNAVAILABLE"), {
        errorCode: "TEST_PROJECT_ACCESS_UNAVAILABLE",
      });
    }
    const externalIdentityHash = hashExternalIdentity(
      requiredTestValue(input.userKey, "TEST_USER_KEY_MISSING"),
    );
    const projectId = requiredTestValue(
      input.projectId,
      "TEST_PROJECT_ID_MISSING",
    );
    const userId = await this.stateStore.userId(externalIdentityHash);
    if (!userId) {
      return Object.freeze({
        available: false,
        errorCode: "PROJECT_UNAVAILABLE",
      });
    }
    try {
      await this.projectResolver.resolve(userId, projectId);
      return Object.freeze({ available: true });
    } catch {
      return Object.freeze({
        available: false,
        errorCode: "PROJECT_UNAVAILABLE",
      });
    }
  }

  failDeliveries(input) {
    this.deliveryTransport.failNext(Number.parseInt(input.count, 10));
    return Object.freeze({ configured: true });
  }
}

function publicResult(result) {
  if (result.status === "conversation_created") {
    return Object.freeze({
      status: result.status,
      userId: result.user.id,
      projectId: result.project.id,
      conversationId: result.conversation.id,
    });
  }
  if (
    result.status === "command_completed" ||
    result.status === "command_rejected"
  ) {
    return Object.freeze({ status: result.status, body: result.body });
  }
  return Object.freeze({
    status: result.status,
    jobId: result.job?.id ?? null,
    conversationId: result.job?.conversationId ?? null,
    projectId: result.job?.projectId ?? null,
  });
}

function requiredTestValue(value, errorCode) {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (!normalized) {
    throw Object.assign(new Error(errorCode), { errorCode });
  }
  return normalized;
}
