import assert from "node:assert/strict";
import test from "node:test";

import {
  TestDeliveryTransport,
  TestIngress,
} from "../integration/testIngress.mjs";

test("test ingress creates stable isolated identities and exposes deliveries", async () => {
  const submissions = [];
  const transport = new TestDeliveryTransport();
  const received = new Map();
  const ingress = new TestIngress({
    deliveryTransport: transport,
    inboundEventStore: {
      async receive(event) {
        if (received.has(event.eventKey)) {
          return { accepted: false, eventId: received.get(event.eventKey) };
        }
        received.set(event.eventKey, "1");
        return { accepted: true, eventId: "1" };
      },
      markProcessed: async () => undefined,
      markFailed: async () => undefined,
    },
    runManager: {
      submit: async (event) => {
        submissions.push(event);
        return { status: "queued" };
      },
      cancel: async () => true,
    },
  });
  await ingress.submit({
    userKey: "test-user-one",
    eventKey: "event-one",
    text: "hello",
  });
  assert.equal(submissions[0].destinationRef.startsWith("test:"), true);
  assert.equal(JSON.stringify(submissions[0]).includes("test-user-one"), false);
  await transport.send({
    destinationRef: submissions[0].destinationRef,
    body: "done",
    idempotencyKey: "job-one",
  });
  assert.deepEqual(ingress.deliveries("test-user-one"), [
    { body: "done", idempotencyKey: "job-one" },
  ]);
  assert.equal(
    await ingress.cancel({ conversationId: "conversation-one" }),
    true,
  );
});
