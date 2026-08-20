import assert from "node:assert/strict";

import { PostgresInboundEventStore } from "../../src/agent_gateway/persistence/inboundEventStore.mjs";
import { DurableInboundProcessor } from "../../src/agent_gateway/application/inboundProcessor.mjs";
import { MigrationRunner } from "../../src/agent_gateway/persistence/migrator.mjs";
import { PgDatabase } from "../../src/agent_gateway/persistence/pgDatabase.mjs";

const database = new PgDatabase({
  host: requiredEnvironment("REL1_DATABASE_HOST"),
  port: Number.parseInt(requiredEnvironment("REL1_DATABASE_PORT"), 10),
  name: requiredEnvironment("REL1_DATABASE_NAME"),
  user: requiredEnvironment("REL1_DATABASE_USER"),
  credential: requiredEnvironment("REL1_DATABASE_PASSWORD"),
});

const firstMigration = await new MigrationRunner(database).migrate();
assert.equal(firstMigration.revision, "005");
assert.deepEqual(firstMigration.applied, ["001", "002", "003", "004", "005"]);
const repeatedMigration = await new MigrationRunner(database).migrate();
assert.equal(repeatedMigration.revision, "005");
assert.deepEqual(repeatedMigration.applied, []);

const attempts = new Map();
const effects = [];
const store = new PostgresInboundEventStore(database, {
  maxAttempts: 2,
  initialRetryDelaySeconds: 1,
  maxRetryDelaySeconds: 2,
  leaseSeconds: 1,
});
const processor = new DurableInboundProcessor({
  inboundEventStore: store,
  eventProcessor: async (event) => {
    const count = (attempts.get(event.eventKey) ?? 0) + 1;
    attempts.set(event.eventKey, count);
    if (event.eventKey === "retry-event" && count === 1) {
      throw retryableFailure();
    }
    if (event.eventKey === "dead-event") {
      throw retryableFailure();
    }
    effects.push(event.eventKey);
    return `handled:${event.eventKey}`;
  },
});

const interruptedReceipt = await store.receive(inboundEvent("crash-event"));
assert.equal(interruptedReceipt.accepted, true);
assert.equal(interruptedReceipt.status, "processing");
assert.deepEqual(await processor.recover(), { processed: 1, failed: 0 });
assert.deepEqual(await eventState("crash-event"), {
  status: "processed",
  attempts: 2,
});

await assert.rejects(
  () => processor.submit(inboundEvent("retry-event")),
  (error) => error.errorCode === "INBOUND_TEMPORARY_FAILURE",
);
const earlyDuplicate = await processor.submit(inboundEvent("retry-event"));
assert.equal(earlyDuplicate.accepted, false);
assert.equal(earlyDuplicate.status, "failed");
await delay(1100);
const retried = await processor.submit(inboundEvent("retry-event"));
assert.equal(retried.accepted, true);
assert.equal(retried.result, "handled:retry-event");
assert.deepEqual(await eventState("retry-event"), {
  status: "processed",
  attempts: 2,
});

await assert.rejects(() => processor.submit(inboundEvent("dead-event")));
await delay(1100);
await assert.rejects(() => processor.submit(inboundEvent("dead-event")));
const deadDuplicate = await processor.submit(inboundEvent("dead-event"));
assert.equal(deadDuplicate.accepted, false);
assert.equal(deadDuplicate.status, "dead_letter");
assert.deepEqual(await eventState("dead-event"), {
  status: "dead_letter",
  attempts: 2,
});

const concurrent = await Promise.all([
  store.receive(inboundEvent("concurrent-event")),
  store.receive(inboundEvent("concurrent-event")),
]);
assert.equal(concurrent.filter((receipt) => receipt.accepted).length, 1);
await processor.process(
  concurrent.find((receipt) => receipt.accepted),
  inboundEvent("concurrent-event"),
);
assert.equal(
  effects.filter((eventKey) => eventKey === "concurrent-event").length,
  1,
);

assert.deepEqual(effects.sort(), [
  "concurrent-event",
  "crash-event",
  "retry-event",
]);

await database.close();

process.stdout.write("REL1_POSTGRES_ACCEPTANCE=PASS\n");

async function eventState(eventKey) {
  const result = await database.query(
    "SELECT status, attempts FROM inbound_events WHERE event_key = $1",
    [eventKey],
  );
  return result.rows[0];
}

function inboundEvent(eventKey) {
  return Object.freeze({
    eventKey,
    eventType: "test.private_text",
    text: "hello",
    destinationHash: "hash-one",
    destinationRef: "ref-one",
  });
}

function retryableFailure() {
  return Object.assign(new Error("temporary"), {
    errorCode: "INBOUND_TEMPORARY_FAILURE",
  });
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function requiredEnvironment(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name}_MISSING`);
  }
  return value;
}
