import { hashExternalIdentity } from "../feishu/feishuEvents.mjs";

export class TestDeliveryTransport {
  constructor() {
    this.messages = new Map();
  }

  async send(message) {
    const messages = this.messages.get(message.destinationRef) ?? [];
    if (!messages.some((item) => item.idempotencyKey === message.idempotencyKey)) {
      messages.push(Object.freeze({
        body: message.body,
        idempotencyKey: message.idempotencyKey,
      }));
    }
    this.messages.set(message.destinationRef, messages);
  }

  async updateProgress(message) {
    return this.send(message);
  }

  list(destinationRef) {
    return Object.freeze([...(this.messages.get(destinationRef) ?? [])]);
  }
}

export class TestIngress {
  constructor({ runManager, deliveryTransport, inboundEventStore }) {
    this.runManager = runManager;
    this.deliveryTransport = deliveryTransport;
    this.inboundEventStore = inboundEventStore;
  }

  async submit(input) {
    const userKey = requiredTestValue(input.userKey, "TEST_USER_KEY_MISSING");
    const eventKey = requiredTestValue(input.eventKey, "TEST_EVENT_KEY_MISSING");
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
    const receipt = await this.inboundEventStore.receive(event);
    if (!receipt.accepted) {
      return Object.freeze({ status: "duplicate", inboundEventId: receipt.eventId });
    }
    try {
      const result = await this.runManager.submit({
        ...event,
        inboundEventId: receipt.eventId,
      });
      await this.inboundEventStore.markProcessed(receipt.eventId);
      return publicResult(result);
    } catch (error) {
      await this.inboundEventStore.markFailed(
        receipt.eventId,
        error?.errorCode ?? "TEST_INBOUND_FAILED",
      );
      throw error;
    }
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
