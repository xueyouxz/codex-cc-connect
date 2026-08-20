import assert from "node:assert/strict";
import test from "node:test";

import {
  FeishuAdapter,
  FeishuLongConnection,
} from "../../src/agent_gateway/integrations/lark/feishuAdapter.mjs";
import { normalizePrivateTextEvent } from "../../src/agent_gateway/integrations/lark/feishuEvents.mjs";
import { createFeishuRuntime } from "../../src/agent_gateway/integrations/lark/feishuRuntime.mjs";
import { PostgresInboundEventStore } from "../../src/agent_gateway/persistence/inboundEventStore.mjs";
import {
  createFeishuSdkClient,
  createFeishuSdkConnector,
} from "../../src/agent_gateway/integrations/lark/sdkConnector.mjs";

function envelope(overrides = {}) {
  return {
    header: {
      event_id: "event-one",
      event_type: "im.message.receive_v1",
    },
    event: {
      sender: {
        sender_id: { open_id: "external-user-one" },
        sender_type: "user",
        sender_name: "Test User",
      },
      message: {
        message_id: "message-one",
        chat_type: "p2p",
        message_type: "text",
        content: JSON.stringify({ text: "hello" }),
      },
    },
    ...overrides,
  };
}

test("private text events normalize without exposing external identifiers", () => {
  const event = normalizePrivateTextEvent(envelope());
  assert.equal(event.eventKey, "event-one");
  assert.equal(event.text, "hello");
  assert.notEqual(event.externalIdentityHash, "external-user-one");
  assert.equal(JSON.stringify(event).includes("external-user-one"), false);
});

test("SDK-flattened private text events normalize", () => {
  const rawEnvelope = envelope();
  const flattened = {
    ...rawEnvelope.header,
    ...rawEnvelope.event,
  };
  const event = normalizePrivateTextEvent(flattened);
  assert.equal(event.eventKey, "event-one");
  assert.equal(event.eventType, "im.message.receive_v1");
  assert.equal(event.text, "hello");
  assert.equal(JSON.stringify(event).includes("external-user-one"), false);
});

test("non-private and non-text events are ignored", () => {
  const group = envelope();
  group.event.message.chat_type = "group";
  assert.equal(normalizePrivateTextEvent(group), null);
  const image = envelope();
  image.event.message.message_type = "image";
  assert.equal(normalizePrivateTextEvent(image), null);
});

test("adapter persists before acknowledgement and suppresses retries", async () => {
  const events = new Map();
  const processed = [];
  const marks = [];
  const store = {
    async receive(event) {
      if (events.has(event.eventKey)) {
        return { accepted: false, eventId: events.get(event.eventKey) };
      }
      events.set(event.eventKey, "1");
      return { accepted: true, eventId: "1" };
    },
    async markProcessed(eventId) {
      marks.push(["processed", eventId]);
    },
    async markFailed(eventId, errorCode) {
      marks.push(["failed", eventId, errorCode]);
    },
  };
  const scheduled = [];
  const adapter = new FeishuAdapter({
    inboundEventStore: store,
    eventProcessor: async (event) => processed.push(event),
    schedule: (operation) => scheduled.push(operation),
  });

  assert.deepEqual(await adapter.handleEnvelope(envelope()), {
    status: "accepted",
    eventId: "1",
  });
  assert.equal(processed.length, 0);
  assert.deepEqual(await adapter.handleEnvelope(envelope()), {
    status: "duplicate",
    eventId: "1",
  });
  scheduled[0]();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(processed.length, 1);
  assert.deepEqual(marks, [["processed", "1"]]);
});

test("PostgreSQL inbound store uses conflict-safe insertion", async () => {
  const queries = [];
  const connection = {
    async query(sql, parameters = []) {
      queries.push({ sql, parameters });
      if (sql.includes("INSERT INTO inbound_events")) {
        return { rows: [{ id: "7" }] };
      }
      if (sql.includes("attempts = attempts + 1")) {
        return {
          rows: [
            {
              id: "7",
              status: "processing",
              attempts: "1",
              payload: normalizePrivateTextEvent(envelope()),
            },
          ],
        };
      }
      return { rows: [] };
    },
  };
  const store = new PostgresInboundEventStore({
    withConnection: (operation) => operation(connection),
  });
  const result = await store.receive(normalizePrivateTextEvent(envelope()));
  assert.equal(result.accepted, true);
  assert.equal(result.status, "processing");
  assert.equal(result.attempts, 1);
  assert.match(queries[1].sql, /ON CONFLICT \(event_key\) DO UPDATE/);
  assert.match(queries[3].sql, /status = 'processing'/);
  assert.equal(queries.at(-1).sql, "COMMIT");
});

test("PostgreSQL inbound store uses lease claims, backoff and dead-letter", async () => {
  const queries = [];
  const database = {
    async query(sql, parameters = []) {
      queries.push({ sql, parameters });
      return { rows: [] };
    },
  };
  const store = new PostgresInboundEventStore(database, {
    maxAttempts: 3,
    initialRetryDelaySeconds: 2,
    maxRetryDelaySeconds: 30,
    leaseSeconds: 60,
  });

  await store.claimNext();
  await store.recoverInterrupted();
  await store.markFailed("7", "INBOUND_TEMPORARY_FAILURE", {
    attempts: 2,
    retryable: true,
  });
  await store.markFailed("7", "INBOUND_EVENT_INVALID", {
    attempts: 1,
    retryable: false,
  });

  assert.match(queries[0].sql, /FOR UPDATE SKIP LOCKED/);
  assert.match(queries[0].sql, /SET status = 'dead_letter'/);
  assert.match(queries[0].sql, /claimed_at <= now\(\) - make_interval/);
  assert.match(queries[1].sql, /INBOUND_PROCESS_INTERRUPTED/);
  assert.match(queries[2].sql, /power\(2, GREATEST/);
  assert.deepEqual(queries[2].parameters, [
    "7",
    "INBOUND_TEMPORARY_FAILURE",
    true,
    3,
    2,
    30,
    2,
  ]);
  assert.equal(queries[3].parameters[2], false);
});

test("long connection and SDK connector remain injectable", async () => {
  const received = [];
  let closed = false;
  const connection = new FeishuLongConnection({
    adapter: { handleEnvelope: async (value) => received.push(value) },
    connector: {
      async start(handler) {
        await handler({ test: true });
        return {
          close: async () => {
            closed = true;
          },
        };
      },
    },
  });
  await connection.start();
  await connection.stop();
  assert.deepEqual(received, [{ test: true }]);
  assert.equal(closed, true);

  const registered = {};
  const sdkConnector = createFeishuSdkConnector({
    appId: "app-id",
    appSecret: "app-secret",
    loadSdk: async () => ({
      EventDispatcher: class {
        register(handlers) {
          Object.assign(registered, handlers);
          return this;
        }
      },
      WSClient: class {
        async start({ eventDispatcher }) {
          assert.ok(eventDispatcher);
        }
      },
    }),
  });
  await sdkConnector.start(() => undefined);
  assert.equal(typeof registered["im.message.receive_v1"], "function");
});

test("production Feishu runtime wires inbound, sender and shutdown", async () => {
  const registered = {};
  const submissions = [];
  const sent = [];
  let connectionClosed = false;
  const sdk = {
    Client: class {
      im = {
        message: {
          create: async (message) => {
            sent.push(message);
            return { code: 0 };
          },
        },
      };
    },
    EventDispatcher: class {
      register(handlers) {
        Object.assign(registered, handlers);
        return this;
      }
    },
    WSClient: class {
      async start() {}
      close() {
        connectionClosed = true;
      }
    },
  };
  const runtime = await createFeishuRuntime({
    config: {
      appId: "app-id",
      appSecret: "app-secret",
      routingKey: Buffer.alloc(32, 9).toString("base64"),
    },
    inboundEventStore: {
      receive: async () => ({ accepted: true, eventId: "inbound-one" }),
      markProcessed: async () => undefined,
      markFailed: async () => undefined,
      recoverInterrupted: async () => undefined,
      claimNext: async () => null,
    },
    eventProcessor: async (event) => submissions.push(event),
    loadSdk: async () => sdk,
  });

  await runtime.start();
  const accepted = await registered["im.message.receive_v1"](envelope());
  assert.equal(accepted.status, "accepted");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(submissions[0].inboundEventId, "inbound-one");
  assert.notEqual(submissions[0].destinationRef, "external-user-one");

  await runtime.sender.send({
    destinationRef: submissions[0].destinationRef,
    body: "done",
    idempotencyKey: "event:one:final",
  });
  assert.equal(sent[0].data.receive_id, "external-user-one");
  assert.deepEqual(await runtime.recover(), { processed: 0, failed: 0 });
  await runtime.stop();
  assert.equal(connectionClosed, true);
});

test("official SDK dispatcher output is accepted by the adapter", async () => {
  const sdk = await import("@larksuiteoapi/node-sdk");
  const submissions = [];
  const marks = [];
  const adapter = new FeishuAdapter({
    inboundEventStore: {
      receive: async () => ({ accepted: true, eventId: "inbound-sdk" }),
      markProcessed: async (eventId) => marks.push(["processed", eventId]),
      markFailed: async (eventId, errorCode) =>
        marks.push(["failed", eventId, errorCode]),
    },
    eventProcessor: async (event) => submissions.push(event),
  });
  const dispatcher = new sdk.EventDispatcher({}).register({
    "im.message.receive_v1": (event) => adapter.handleEnvelope(event),
  });
  const sdkEnvelope = {
    schema: "2.0",
    ...envelope(),
  };

  const result = await dispatcher.invoke(sdkEnvelope, { needCheck: false });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(result.status, "accepted");
  assert.equal(submissions[0].inboundEventId, "inbound-sdk");
  assert.equal(submissions[0].text, "hello");
  assert.deepEqual(marks, [["processed", "inbound-sdk"]]);
});

test("SDK factories expose stable failures", async () => {
  await assert.rejects(
    () => createFeishuSdkClient({ loadSdk: async () => ({}) }),
    (error) => error.errorCode === "FEISHU_SDK_INVALID",
  );
  await assert.rejects(
    () =>
      createFeishuSdkConnector({
        appId: "app-id",
        appSecret: "app-secret",
        loadSdk: async () => ({
          EventDispatcher: class {
            register() {
              return this;
            }
          },
          WSClient: class {
            async start() {
              throw new Error("failed");
            }
          },
        }),
      }).start(() => undefined),
    (error) => error.errorCode === "FEISHU_CONNECTION_START_FAILED",
  );
});
