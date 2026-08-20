import assert from "node:assert/strict";
import test from "node:test";

import { DurableInboundProcessor } from "../../src/agent_gateway/application/inboundProcessor.mjs";

class MemoryInboundStore {
  constructor({ maxAttempts = 2 } = {}) {
    this.maxAttempts = maxAttempts;
    this.records = new Map();
    this.nextId = 1;
  }

  persistOnly(event) {
    const record = {
      id: String(this.nextId++),
      event,
      status: "received",
      attempts: 0,
      errorCode: null,
    };
    this.records.set(event.eventKey, record);
    return record;
  }

  async receive(event) {
    const record = this.records.get(event.eventKey) ?? this.persistOnly(event);
    if (!["received", "failed"].includes(record.status)) {
      return { accepted: false, eventId: record.id, status: record.status };
    }
    if (record.attempts >= this.maxAttempts) {
      record.status = "dead_letter";
      return { accepted: false, eventId: record.id, status: record.status };
    }
    record.status = "processing";
    record.attempts += 1;
    return {
      accepted: true,
      eventId: record.id,
      status: record.status,
      attempts: record.attempts,
      event: record.event,
    };
  }

  async markProcessed(eventId) {
    const record = this.findById(eventId);
    record.status = "processed";
    record.errorCode = null;
  }

  async markFailed(eventId, errorCode, { retryable = true } = {}) {
    const record = this.findById(eventId);
    record.errorCode = errorCode;
    record.status =
      !retryable || record.attempts >= this.maxAttempts
        ? "dead_letter"
        : "failed";
  }

  async recoverInterrupted() {
    for (const record of this.records.values()) {
      if (record.status === "processing") {
        record.status =
          record.attempts >= this.maxAttempts ? "dead_letter" : "failed";
      }
    }
  }

  async claimNext() {
    const record = [...this.records.values()].find(
      (candidate) =>
        ["received", "failed"].includes(candidate.status) &&
        candidate.attempts < this.maxAttempts,
    );
    if (!record) return null;
    record.status = "processing";
    record.attempts += 1;
    return {
      accepted: true,
      eventId: record.id,
      status: record.status,
      attempts: record.attempts,
      event: record.event,
    };
  }

  findById(eventId) {
    return [...this.records.values()].find((record) => record.id === eventId);
  }
}

function inboundEvent(eventKey = "event-one") {
  return Object.freeze({
    eventKey,
    eventType: "test.private_text",
    text: "hello",
    destinationHash: "hash-one",
    destinationRef: "ref-one",
  });
}

test("startup recovery processes an event persisted before dispatch", async () => {
  const store = new MemoryInboundStore();
  store.persistOnly(inboundEvent());
  const handled = [];
  const processor = new DurableInboundProcessor({
    inboundEventStore: store,
    eventProcessor: async (event) => handled.push(event),
  });

  const result = await processor.recover();

  assert.deepEqual(result, { processed: 1, failed: 0 });
  assert.equal(handled.length, 1);
  assert.equal(handled[0].inboundEventId, "1");
  assert.equal(store.findById("1").status, "processed");
});

test("duplicate delivery retries a failed unfinished event", async () => {
  const store = new MemoryInboundStore();
  let attempts = 0;
  const processor = new DurableInboundProcessor({
    inboundEventStore: store,
    eventProcessor: async () => {
      attempts += 1;
      if (attempts === 1) {
        throw Object.assign(new Error("temporary"), {
          errorCode: "INBOUND_TEMPORARY_FAILURE",
        });
      }
      return "ok";
    },
  });

  await assert.rejects(() => processor.submit(inboundEvent()));
  const retried = await processor.submit(inboundEvent());

  assert.equal(retried.accepted, true);
  assert.equal(retried.result, "ok");
  assert.equal(attempts, 2);
  assert.equal(store.findById("1").status, "processed");
});

test("maximum attempts move an event to dead-letter", async () => {
  const store = new MemoryInboundStore({ maxAttempts: 2 });
  const processor = new DurableInboundProcessor({
    inboundEventStore: store,
    eventProcessor: async () => {
      throw Object.assign(new Error("temporary"), {
        errorCode: "INBOUND_TEMPORARY_FAILURE",
      });
    },
  });

  await assert.rejects(() => processor.submit(inboundEvent()));
  await assert.rejects(() => processor.submit(inboundEvent()));
  const duplicate = await processor.submit(inboundEvent());

  assert.equal(duplicate.accepted, false);
  assert.equal(duplicate.status, "dead_letter");
  assert.equal(store.findById("1").status, "dead_letter");
});

test("explicit non-retryable failures move directly to dead-letter", async () => {
  const store = new MemoryInboundStore({ maxAttempts: 5 });
  const processor = new DurableInboundProcessor({
    inboundEventStore: store,
    eventProcessor: async () => {
      throw Object.assign(new Error("invalid"), {
        errorCode: "INBOUND_EVENT_INVALID",
        retryable: false,
      });
    },
  });

  await assert.rejects(() => processor.submit(inboundEvent()));

  assert.equal(store.findById("1").status, "dead_letter");
  assert.equal(store.findById("1").attempts, 1);
});
