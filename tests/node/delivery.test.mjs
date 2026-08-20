import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { DeliveryService } from "../../src/agent_gateway/delivery/deliveryService.mjs";
import { PostgresOutboxStore } from "../../src/agent_gateway/delivery/outboxStore.mjs";
import { createFeishuSender } from "../../src/agent_gateway/integrations/lark/feishuSender.mjs";
import { createRoutingCodec } from "../../src/agent_gateway/integrations/lark/routingCodec.mjs";

class MemoryOutboxStore {
  constructor() {
    this.messages = [];
  }
  async enqueue(message) {
    let existing = this.messages.find(
      (item) => item.idempotencyKey === message.idempotencyKey,
    );
    if (!existing) {
      existing = {
        id: `outbox-${this.messages.length + 1}`,
        attempts: 0,
        status: "pending",
        ...message,
      };
      this.messages.push(existing);
    }
    return existing;
  }
  async claimNext() {
    const message = this.messages.find((item) =>
      ["pending", "failed"].includes(item.status),
    );
    if (!message) return null;
    message.status = "sending";
    message.attempts += 1;
    return message;
  }
  async markSent(id) {
    this.messages.find((item) => item.id === id).status = "sent";
  }
  async markFailed(id, errorCode) {
    Object.assign(
      this.messages.find((item) => item.id === id),
      { status: "failed", errorCode },
    );
  }
  async recoverInterrupted() {}
}

test("routing references encrypt Feishu identifiers", () => {
  const codec = createRoutingCodec(Buffer.alloc(32, 7).toString("base64"));
  const reference = codec.encode("open-id-one");
  assert.equal(reference.includes("open-id-one"), false);
  assert.equal(codec.decode(reference), "open-id-one");
});

test("final delivery is durable and idempotent", async () => {
  const outboxStore = new MemoryOutboxStore();
  const sent = [];
  const delivery = new DeliveryService({
    outboxStore,
    sender: { send: async (message) => sent.push(message) },
  });
  const message = {
    jobId: "job-one",
    destinationHash: "hash-one",
    destinationRef: "ref-one",
    body: "done",
    idempotencyKey: "job:job-one:final",
  };
  await delivery.queueFinal(message);
  await delivery.queueFinal(message);
  assert.equal(outboxStore.messages.length, 1);
  assert.equal(sent.length, 1);
  assert.equal(outboxStore.messages[0].status, "sent");
});

test("failed final delivery remains retryable", async () => {
  const outboxStore = new MemoryOutboxStore();
  let attempts = 0;
  const delivery = new DeliveryService({
    outboxStore,
    sender: {
      async send() {
        attempts += 1;
        if (attempts === 1)
          throw Object.assign(new Error("failed"), {
            errorCode: "TEST_SEND_FAILED",
          });
      },
    },
  });
  await delivery.queueFinal({
    jobId: "job-one",
    destinationHash: "hash-one",
    destinationRef: "ref-one",
    body: "done",
    idempotencyKey: "job:job-one:final",
  });
  assert.equal(outboxStore.messages[0].status, "failed");
  await delivery.flush();
  assert.equal(outboxStore.messages[0].status, "sent");
  assert.equal(attempts, 2);
});

test("startup recovery immediately releases every unsent outbox message", async () => {
  const queries = [];
  const store = new PostgresOutboxStore({
    async query(sql) {
      queries.push(sql);
      return { rows: [] };
    },
  });

  await store.recoverInterrupted();

  assert.equal(queries.length, 1);
  assert.match(
    queries[0],
    /WHERE status IN \('pending', 'failed', 'sending'\)/,
  );
  assert.match(queries[0], /available_at = now\(\)/);
  assert.match(queries[0], /WHEN status = 'sending' THEN 'failed'/);
  assert.match(
    queries[0],
    /WHEN status = 'sending' THEN 'DELIVERY_INTERRUPTED'/,
  );
  assert.match(queries[0], /ELSE last_error_code/);
});

test("delivery flushes job and command outbox after durable commit", async () => {
  const manager = new EventEmitter();
  const outboxStore = new MemoryOutboxStore();
  const delivery = new DeliveryService({
    outboxStore,
    sender: { send: async () => undefined },
    progressIntervalMs: 1,
  });
  delivery.attach(manager);
  await outboxStore.enqueue({
    jobId: "job-one",
    destinationHash: "hash-one",
    destinationRef: "ref-one",
    body: "answer",
    idempotencyKey: "job:job-one:final",
  });
  await outboxStore.enqueue({
    destinationHash: "hash-one",
    destinationRef: "ref-one",
    body: "command answer",
    idempotencyKey: "event:event-one:command-result",
  });
  manager.emit("outbox_ready", { jobId: "job-one" });
  manager.emit("outbox_ready", { inboundEventId: "event-one" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(outboxStore.messages.length, 2);
  assert.deepEqual(
    outboxStore.messages.map((message) => message.status),
    ["sent", "sent"],
  );
});

test("legacy terminal events do not create non-durable outbox messages", async () => {
  const manager = new EventEmitter();
  const outboxStore = new MemoryOutboxStore();
  const delivery = new DeliveryService({
    outboxStore,
    sender: { send: async () => undefined },
  });
  delivery.attach(manager);
  manager.emit("accepted", {
    type: "command_result",
    inboundEventId: "event-command",
    destinationHash: "hash-one",
    destinationRef: "ref-one",
    body: "命令已完成。",
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(outboxStore.messages.length, 0);
});

test("Feishu sender decodes routing reference only at send time", async () => {
  const codec = createRoutingCodec(Buffer.alloc(32, 9).toString("base64"));
  const calls = [];
  const sender = createFeishuSender({
    routingCodec: codec,
    client: {
      im: { message: { create: async (request) => calls.push(request) } },
    },
  });
  await sender.send({
    destinationRef: codec.encode("open-id-one"),
    body: "hello",
    idempotencyKey: "message-one",
  });
  assert.equal(calls[0].data.receive_id, "open-id-one");
  assert.equal(calls[0].data.uuid, "message-one");
});
