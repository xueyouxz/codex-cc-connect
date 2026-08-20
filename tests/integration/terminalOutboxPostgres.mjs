import assert from "node:assert/strict";
import { EventEmitter } from "node:events";

import { DeliveryService } from "../../src/agent_gateway/delivery/deliveryService.mjs";
import { PostgresOutboxStore } from "../../src/agent_gateway/delivery/outboxStore.mjs";
import { PostgresInboundEventStore } from "../../src/agent_gateway/persistence/inboundEventStore.mjs";
import { DurableInboundProcessor } from "../../src/agent_gateway/application/inboundProcessor.mjs";
import { PostgresJobStore } from "../../src/agent_gateway/jobs/jobStore.mjs";
import { RunManager } from "../../src/agent_gateway/application/jobCoordinator.mjs";
import { MigrationRunner } from "../../src/agent_gateway/persistence/migrator.mjs";
import { PgDatabase } from "../../src/agent_gateway/persistence/pgDatabase.mjs";

class EmptyProcessManager extends EventEmitter {
  activeCount() {
    return 0;
  }
}

const database = new PgDatabase({
  host: requiredEnvironment("REL2_DATABASE_HOST"),
  port: Number.parseInt(requiredEnvironment("REL2_DATABASE_PORT"), 10),
  name: requiredEnvironment("REL2_DATABASE_NAME"),
  user: requiredEnvironment("REL2_DATABASE_USER"),
  credential: requiredEnvironment("REL2_DATABASE_PASSWORD"),
});
await new MigrationRunner(database).migrate();
await insertOwnershipFixture();

const outboxStore = new PostgresOutboxStore(
  database,
  (() => {
    let value = 0;
    return () => `outbox-rel2-${++value}`;
  })(),
);
const jobStore = new PostgresJobStore(database, undefined, { outboxStore });

await insertJob("job-rollback", "running");
await assert.rejects(() =>
  jobStore.finish("job-rollback", "completed", {
    result: "answer",
    outbox: {
      jobId: "job-rollback",
      destinationHash: "hash-one",
      destinationRef: "ref-one",
      body: undefined,
      idempotencyKey: "job:job-rollback:final",
    },
  }),
);
assert.equal(
  await scalar("SELECT status FROM jobs WHERE id = 'job-rollback'"),
  "running",
);
assert.equal(
  await scalar(
    "SELECT count(*) FROM job_history WHERE job_id = 'job-rollback'",
  ),
  "0",
);
assert.equal(
  await scalar("SELECT count(*) FROM outbox WHERE job_id = 'job-rollback'"),
  "0",
);

await insertJob("job-complete", "running");
await jobStore.finish("job-complete", "completed", {
  result: "stored answer",
  outbox: {
    jobId: "job-complete",
    destinationHash: "hash-one",
    destinationRef: "ref-one",
    body: "delivery answer",
    idempotencyKey: "job:job-complete:final",
  },
});
assert.equal(
  await scalar("SELECT status FROM jobs WHERE id = 'job-complete'"),
  "completed",
);
assert.equal(
  await scalar(
    "SELECT count(*) FROM job_history WHERE job_id = 'job-complete' AND to_status = 'completed'",
  ),
  "1",
);
assert.equal(
  await scalar("SELECT status FROM outbox WHERE job_id = 'job-complete'"),
  "pending",
);

await insertJob("job-interrupted", "running");
const recovered = await jobStore.recoverInterrupted({
  outboxForJob: (job) => ({
    jobId: job.id,
    destinationHash: job.destinationHash,
    destinationRef: job.destinationRef,
    body: "interrupted",
    idempotencyKey: `job:${job.id}:final`,
  }),
});
assert.deepEqual(recovered.map((job) => job.id).sort(), [
  "job-interrupted",
  "job-rollback",
]);
assert.equal(
  await scalar(
    "SELECT count(*) FROM outbox WHERE idempotency_key = 'job:job-interrupted:final'",
  ),
  "1",
);

const runManager = new RunManager({
  provisioner: {},
  conversationStore: {},
  projectResolver: {},
  jobStore,
  processManager: new EmptyProcessManager(),
  maxConcurrentProcesses: 1,
  maxQueuedJobs: 1,
  outboxStore,
});
const inboundProcessor = new DurableInboundProcessor({
  inboundEventStore: new PostgresInboundEventStore(database),
  eventProcessor: (event) => runManager.submit(event),
});
const commandEvent = {
  eventKey: "command-event",
  eventType: "test.private_text",
  externalIdentityHash: "hash-rel2",
  destinationHash: "hash-one",
  destinationRef: "ref-one",
  text: "/unknown",
};
const commandResult = await inboundProcessor.submit(commandEvent);
assert.equal(commandResult.result.status, "command_rejected");
assert.equal(
  await scalar(
    "SELECT status FROM inbound_events WHERE event_key = 'command-event'",
  ),
  "processed",
);
assert.equal(
  await scalar("SELECT count(*) FROM outbox WHERE idempotency_key = $1", [
    `event:${commandResult.eventId}:command-result`,
  ]),
  "1",
);
const duplicateCommand = await inboundProcessor.submit(commandEvent);
assert.equal(duplicateCommand.accepted, false);

const sent = [];
const delivery = new DeliveryService({
  outboxStore,
  sender: {
    async send(message) {
      sent.push(message.idempotencyKey);
    },
  },
});
await delivery.recover();
await delivery.recover();
assert.deepEqual(sent.sort(), [
  `event:${commandResult.eventId}:command-result`,
  "job:job-complete:final",
  "job:job-interrupted:final",
  "job:job-rollback:final",
]);
assert.equal(
  await scalar("SELECT count(*) FROM outbox WHERE status = 'sent'"),
  "4",
);

await database.close();

process.stdout.write("REL2_POSTGRES_ACCEPTANCE=PASS\n");

async function insertOwnershipFixture() {
  await database.query(
    "INSERT INTO users (id, external_identity_hash) VALUES ('user-rel2', 'hash-rel2')",
  );
  await database.query(
    "INSERT INTO projects (id, user_id, relative_path, initialization_status) VALUES ('project-rel2', 'user-rel2', 'user-rel2/project-rel2', 'ready')",
  );
  await database.query(
    "INSERT INTO conversations (id, user_id, project_id) VALUES ('conversation-rel2', 'user-rel2', 'project-rel2')",
  );
}

async function insertJob(jobId, status) {
  await database.query(
    `
INSERT INTO jobs (
  id, conversation_id, prompt, status, project_id, timeout_seconds,
  destination_hash, destination_ref
) VALUES ($1, 'conversation-rel2', 'prompt', $2, 'project-rel2', 60, 'hash-one', 'ref-one')
`,
    [jobId, status],
  );
}

async function scalar(sql, parameters = []) {
  const result = await database.query(sql, parameters);
  return Object.values(result.rows[0])[0];
}

function requiredEnvironment(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name}_MISSING`);
  }
  return value;
}
